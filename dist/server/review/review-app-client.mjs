// Generated from src/server/review/review-app-client.mts by scripts/native-build/compile.mjs.
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { access } from "node:fs/promises";
import http from "node:http";
import { EventEmitter } from "node:events";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pluginPath } from "../plugin-root.mjs";
import { REVIEW_APP_PROTOCOL, appAlive, lockPath, readDiscovery, reviewAppDirectory, signRequest, tightenDirectory, trustedDirectory, verifyResponse } from "./review-app-discovery.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
import { handedOffEntry } from "./successor.mjs";
import { CREDENTIAL_VARIABLE, GIT_SETTING, MACHINE_VARIABLE, PLUGIN_DATA_VARIABLE } from "../machine-environment.mjs";
const REQUEST_TIMEOUT_MS = 2e3;
const BUSY_TIMEOUT_MS = 30 * 1e3;
const RESPONSE_LIMIT = 4 * 1024 * 1024;
const START_TIMEOUT_MS = 5e3;
const POLL_MS = 50;
const LEASE_RENEW_MS = 60 * 1e3;
const RECONNECT_GRACE_MS = 5e3;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
function failure(message, reachable, fields = {}) {
  return Object.assign(new Error(message), { reachable, ...fields });
}
function controlRequest(discovery, method, route, body, timeoutMs = REQUEST_TIMEOUT_MS, { alive = null, busyMs = BUSY_TIMEOUT_MS, limit = RESPONSE_LIMIT } = {}) {
  return new Promise((settle, fail) => {
    let deadline = null, done = false;
    const resolve = (value) => {
      done = true;
      clearTimeout(deadline);
      settle(value);
    };
    const reject = (error) => {
      done = true;
      clearTimeout(deadline);
      fail(error);
    };
    const text = body === void 0 ? "" : JSON.stringify(body);
    const signed = signRequest(discovery.controlToken, method, route, text);
    const request = http.request({
      host: "127.0.0.1",
      port: discovery.port,
      method,
      path: route,
      headers: { "X-Prism-Control": signed.header, ...text ? { "Content-Type": "application/json" } : {} }
    }, (response) => {
      response.once("error", (error) => reject(Object.assign(error, { reachable: false })));
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > limit) abandon("The review app answer is too large.");
        else chunks.push(chunk);
      });
      response.on("end", () => {
        const answer = Buffer.concat(chunks).toString("utf8");
        if (!verifyResponse(discovery.controlToken, signed.nonce, answer, response.headers["x-prism-proof"])) {
          reject(failure("The listener did not prove it is the review app.", false));
          return;
        }
        let value;
        try {
          value = answer ? parseStoreJson(answer) : {};
        } catch {
          reject(failure("The review app returned an invalid response.", true));
          return;
        }
        if (response.statusCode >= 200 && response.statusCode < 300) resolve(value);
        else reject(Object.assign(failure(value.message ?? `The review app answered ${response.statusCode}.`, true), { status: response.statusCode }));
      });
    });
    function abandon(message, fields = {}) {
      reject(Object.assign(failure(message, false), fields));
      request.destroy();
    }
    const late = () => {
      if (!alive) {
        abandon("The review app did not answer.");
        return;
      }
      Promise.resolve(alive()).catch(() => false).then((running) => {
        if (done) return;
        if (!running) abandon("The review app did not answer, and it is no longer running.");
        else deadline = setTimeout(() => abandon(`The review app is running but did not answer within ${Math.round(((timeoutMs ?? 0) + busyMs) / 1e3)} seconds.`, { busy: true }), Math.max(0, busyMs));
      });
    };
    if (timeoutMs !== null) deadline = setTimeout(late, Math.max(0, timeoutMs));
    request.once("error", (error) => reject(Object.assign(error, { reachable: false })));
    request.end(text || void 0);
  });
}
const NOT_PASSED = /^(?:PRISM_STARTED_BY|PRISM_PERSONAL_CONTEXT|PRISM_REVIEW_APP_DIR|PRISM_STORE_GIT_ENV|PRISM_MCP_TOOLS|PRISM_LAUNCH_\w+)$/i;
const AGENT_HOST_SETTINGS = Object.freeze(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"]);
function agentHostSettings(env = process.env) {
  return Object.fromEntries(AGENT_HOST_SETTINGS.flatMap((name) => typeof env[name] === "string" ? [[name, env[name]]] : []));
}
function appEnvironment(directory, base = process.env) {
  const environment = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === void 0 || NOT_PASSED.test(name) || CREDENTIAL_VARIABLE.test(name)) continue;
    if (MACHINE_VARIABLE.test(name) || GIT_SETTING.test(name) || PLUGIN_DATA_VARIABLE.test(name) || /^PRISM_\w+$/.test(name)) environment[name] = value;
  }
  environment.PRISM_REVIEW_APP_DIR = directory;
  return environment;
}
const PID_POLL_MS = 50;
const PID_WAIT_MS = 10 * 1e3;
const STALE_LAUNCH_MS = 24 * 60 * 60 * 1e3;
function removeStaleLaunchFiles() {
  try {
    const now = Date.now();
    for (const name of readdirSync(tmpdir())) {
      if (!/^prism-launch-[0-9a-f-]{36}\.pid(\.exit|\.starter)?$/.test(name)) continue;
      const file = path.join(tmpdir(), name);
      try {
        if (now - statSync(file).mtimeMs > STALE_LAUNCH_MS) rmSync(file, { force: true });
      } catch {
      }
    }
  } catch {
  }
}
const EXIT_POLL_MS = 500;
const STARTER_WAIT_MS = 10 * 1e3;
function scriptHostLaunch({ node, starter, entry, pidFile }) {
  return {
    PRISM_LAUNCH_COMMAND: '"%PRISM_LAUNCH_NODE%" "%PRISM_LAUNCH_STARTER%"',
    PRISM_LAUNCH_NODE: node,
    PRISM_LAUNCH_STARTER: starter,
    PRISM_LAUNCH_ENTRY: entry,
    PRISM_LAUNCH_PID_FILE: pidFile
  };
}
function launchWithoutHandles(entry, env, direct) {
  const app = new EventEmitter();
  app.pid = void 0;
  app.exitCode = null;
  app.signalCode = null;
  let exited = false;
  const timers = [];
  const exit = (code, signal) => {
    if (exited) return;
    exited = true;
    for (const timer of timers) clearInterval(timer);
    app.exitCode = code;
    app.signalCode = signal;
    app.emit("exit", code, signal);
  };
  app.kill = (signal = "SIGTERM") => {
    if (app.pid === void 0 || exited) return false;
    try {
      process.kill(app.pid, signal);
      return true;
    } catch {
      return false;
    }
  };
  app.unref = () => {
  };
  const fallBack = () => {
    if (exited) return;
    let child;
    try {
      child = direct();
    } catch {
      exit(1, null);
      return;
    }
    app.pid = child.pid;
    child.once("exit", (code, signal) => exit(code, signal));
    child.once("error", () => exit(1, null));
  };
  removeStaleLaunchFiles();
  const pidFile = path.join(tmpdir(), `prism-launch-${randomUUID()}.pid`);
  const host = path.join(env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? "C:\\Windows", "System32", "cscript.exe");
  let starter;
  try {
    starter = spawn(host, ["//nologo", "//B", "//E:jscript", pluginPath("dist", "server", "review", "start-hidden.jscript")], {
      cwd: homedir(),
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...env, ...scriptHostLaunch({ node: process.execPath, starter: pluginPath("dist", "server", "review", "start-detached.mjs"), entry, pidFile }) }
    });
  } catch {
    fallBack();
    return app;
  }
  let failed = false;
  starter.once("error", () => {
    failed = true;
  });
  starter.once("close", (code) => {
    if (failed || code !== 0) {
      fallBack();
      return;
    }
    const waitUntil = Date.now() + PID_WAIT_MS;
    const read = setInterval(() => {
      let pid = NaN;
      try {
        pid = Number(readFileSync(pidFile, "utf8"));
      } catch {
      }
      if (!(Number.isSafeInteger(pid) && pid > 0) && (existsSync(`${pidFile}.exit`) || Date.now() > waitUntil)) {
        clearInterval(read);
        for (const file of [pidFile, `${pidFile}.exit`, `${pidFile}.starter`]) rmSync(file, { force: true });
        fallBack();
        return;
      }
      if (Number.isSafeInteger(pid) && pid > 0) {
        clearInterval(read);
        app.pid = pid;
        let missing = 0;
        let goneAt = null;
        const ended = setInterval(() => {
          let result = null;
          try {
            result = parseStoreJson(readFileSync(`${pidFile}.exit`, "utf8"));
          } catch {
          }
          if (result) {
            for (const file of [pidFile, `${pidFile}.exit`, `${pidFile}.starter`]) rmSync(file, { force: true });
            exit(Number.isSafeInteger(result.code) ? result.code : null, typeof result.signal === "string" ? result.signal : null);
            return;
          }
          const alive = (id) => {
            if (!(Number.isSafeInteger(id) && id > 0)) return false;
            try {
              process.kill(id, 0);
              return true;
            } catch {
              return false;
            }
          };
          if (alive(pid)) {
            goneAt = null;
            missing = 0;
            return;
          }
          goneAt ??= Date.now();
          let starterPid = NaN;
          try {
            starterPid = Number(readFileSync(`${pidFile}.starter`, "utf8"));
          } catch {
          }
          missing = alive(starterPid) && Date.now() - goneAt < STARTER_WAIT_MS ? 0 : missing + 1;
          if (missing >= 2) {
            for (const file of [pidFile, `${pidFile}.starter`]) rmSync(file, { force: true });
            exit(null, null);
          }
        }, EXIT_POLL_MS);
        ended.unref();
        timers.push(ended);
      }
    }, PID_POLL_MS);
    read.unref();
    timers.push(read);
  });
  starter.unref();
  return app;
}
function launchReviewApp({ directory, entry = handedOffEntry(directory) ?? pluginPath("dist", "server", "review-app.mjs") }) {
  try {
    const direct = () => {
      const child = spawn(process.execPath, [entry], {
        cwd: homedir(),
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: appEnvironment(directory)
      });
      child.on("error", () => {
      });
      child.unref();
      return child;
    };
    return process.platform === "win32" ? launchWithoutHandles(entry, appEnvironment(directory), direct) : direct();
  } catch {
    return null;
  }
}
async function lockCleared(directory, deadline) {
  while (Date.now() < deadline) {
    try {
      await access(lockPath(directory));
    } catch {
      return true;
    }
    await sleep(POLL_MS);
  }
  return false;
}
function createReviewAppClient({ directory = reviewAppDirectory(), launch = launchReviewApp, startTimeoutMs = START_TIMEOUT_MS, busyTimeoutMs = BUSY_TIMEOUT_MS, reconnectGraceMs = RECONNECT_GRACE_MS, evidenceDirectory, intelligenceDirectory, recordStoreDirectory } = {}) {
  const storage = Object.fromEntries(Object.entries({ evidenceDirectory, intelligenceDirectory, recordStoreDirectory }).filter(([, value]) => value !== void 0));
  let current = null;
  let connecting = null;
  let replaced = false;
  const leases = /* @__PURE__ */ new Map();
  const remaining = (deadline) => Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now());
  const alive = (discovery) => () => appAlive(directory, discovery);
  async function proven(candidate, deadline, { patient = false } = {}) {
    if (!candidate || remaining(deadline) <= 0) return null;
    try {
      const health = await controlRequest(candidate, "GET", "/control/health", void 0, remaining(deadline), patient ? { alive: alive(candidate), busyMs: busyTimeoutMs } : {});
      if (!Number.isSafeInteger(health.protocol)) return null;
      const startedBy = typeof health.startedBy === "string" ? health.startedBy : typeof candidate.startedBy === "string" ? candidate.startedBy : null;
      return { ...candidate, protocol: health.protocol, pluginVersion: typeof health.pluginVersion === "string" ? health.pluginVersion : null, startedBy };
    } catch {
      return null;
    }
  }
  async function connect() {
    await tightenDirectory(directory);
    if (!await trustedDirectory(directory)) throw failure("The review app state directory is not private to this user.", false);
    const deadline = Date.now() + startTimeoutMs;
    const discovery = await readDiscovery(directory);
    const found = await proven(discovery, deadline, { patient: true });
    if (found && found.protocol >= REVIEW_APP_PROTOCOL) return found;
    if (found?.startedBy === "desktop") throw failure("The review app that the desktop app started is of an older protocol.", false);
    if (!found && await appAlive(directory, discovery)) throw failure("The review app is running but too busy to answer.", false, { busy: true });
    if (found) {
      replaced = true;
      await controlRequest(found, "POST", "/control/shutdown", { handoff: true }, remaining(deadline)).catch(() => {
      });
      await lockCleared(directory, deadline);
    }
    const child = launch({ directory });
    let exited = null;
    child?.once?.("exit", (code, signal) => {
      exited = signal ? `on ${signal}` : `with code ${code}`;
    });
    while (Date.now() < deadline) {
      await sleep(POLL_MS);
      const started = await proven(await readDiscovery(directory), deadline);
      if (started && started.controlToken !== found?.controlToken && started.protocol >= REVIEW_APP_PROTOCOL) return started;
    }
    throw failure(`The review app did not start within ${startTimeoutMs / 1e3} seconds${child ? exited ? `, and its process exited ${exited}` : "" : ", because its process could not be launched"}.`, false);
  }
  async function app() {
    if (current) return current;
    connecting ??= connect().finally(() => {
      connecting = null;
    });
    current = await connecting;
    return current;
  }
  async function call(method, route, body) {
    const target = await app();
    try {
      return await controlRequest(target, method, route, body, REQUEST_TIMEOUT_MS, { alive: alive(target), busyMs: busyTimeoutMs });
    } catch (error) {
      if (error.busy || error.reachable && error.status !== 403) throw error;
      current = null;
      return controlRequest(await app(), method, route, body);
    }
  }
  async function renew(projectRoot) {
    const lease = leases.get(projectRoot);
    const sent = call("PUT", `/control/projects/${lease.id}`, { projectRoot, ...storage });
    lease.sent = sent.catch(() => {
    });
    return sent;
  }
  async function releaseLease(lease) {
    await lease.sent;
    if (current) await controlRequest(current, "DELETE", `/control/projects/${lease.id}`);
  }
  async function register(projectRoot) {
    if (leases.has(projectRoot)) return renew(projectRoot);
    const lease = { id: randomUUID(), timer: null };
    leases.set(projectRoot, lease);
    try {
      const answer = await renew(projectRoot);
      if (leases.get(projectRoot) === lease) {
        lease.timer = setInterval(() => void renew(projectRoot).catch(() => {
        }), LEASE_RENEW_MS);
        lease.timer.unref();
      }
      return answer;
    } catch (error) {
      if (leases.get(projectRoot) === lease) leases.delete(projectRoot);
      throw error;
    }
  }
  function release(projectRoot) {
    const lease = leases.get(projectRoot);
    if (!lease) return;
    leases.delete(projectRoot);
    clearInterval(lease.timer);
    void releaseLease(lease).catch(() => {
    });
  }
  function present(projectRoot, { tabs, group, by, open }) {
    return call("POST", "/control/present", { projectRoot, ...tabs === void 0 ? {} : { tabs }, ...group === void 0 ? {} : { group }, ...by ? { by } : {}, open, acceptsGrant: true, ...storage });
  }
  async function openAtStart(projectRoot) {
    await register(projectRoot);
    if (replaced) await sleep(reconnectGraceMs);
    return call("POST", "/control/present", { projectRoot, open: true, start: true, acceptsGrant: true, ...storage });
  }
  function presentRoot() {
    return call("POST", "/control/present", { open: true, acceptsGrant: true });
  }
  async function start() {
    await app();
  }
  async function close() {
    const released = [...leases.values()];
    leases.clear();
    for (const lease of released) clearInterval(lease.timer);
    await Promise.allSettled(released.map(releaseLease));
  }
  function launchRun(projectRoot, run, settings = {}) {
    return call("POST", "/control/runs", { projectRoot, run, settings });
  }
  return { directory, register, release, present, presentRoot, openAtStart, start, close, launchRun };
}
export {
  AGENT_HOST_SETTINGS,
  agentHostSettings,
  appEnvironment,
  controlRequest,
  createReviewAppClient,
  launchReviewApp,
  lockCleared,
  scriptHostLaunch
};
