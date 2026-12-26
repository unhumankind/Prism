import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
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
import { serverEnvironment } from "../machine-environment.mjs";

const REQUEST_TIMEOUT_MS = 2000;
// A running app that misses the usual deadline is busy, not gone, so a request to it waits this much longer before the session gives up on it.
const BUSY_TIMEOUT_MS = 30 * 1000;
const RESPONSE_LIMIT = 4 * 1024 * 1024;
const START_TIMEOUT_MS = 5000;
const POLL_MS = 50;
const LEASE_RENEW_MS = 60 * 1000;
// Tabs of a replaced app reconnect within a few seconds, so a start that replaced one waits before it decides whether a tab is open.
const RECONNECT_GRACE_MS = 5000;

const sleep = (milliseconds: number) => new Promise<any>((resolve) => setTimeout(resolve, milliseconds));

function failure(message: any, reachable: any, fields: any = {}) {
  return Object.assign(new Error(message), { reachable, ...fields });
}

// A request the app did not prove it answered counts as unreachable, so the client never acts on another listener's reply.
// The whole exchange has one deadline and a size limit, so a listener that trickles or floods bytes cannot hold a tool call.
// With `alive`, a request past its deadline asks whether the app is still running, and waits up to busyMs more for a running one.
// A null timeout sets no deadline, for a relayed tool call that runs as long as the call does, and `limit` raises the size limit for its answer.
export function controlRequest(discovery: any, method: string, route: string, body?: any, timeoutMs: number | null = REQUEST_TIMEOUT_MS, { alive = null, busyMs = BUSY_TIMEOUT_MS, limit = RESPONSE_LIMIT }: any = {}) {
  return new Promise<any>((settle, fail) => {
    let deadline: any = null, done = false;
    const resolve = (value: any) => { done = true; clearTimeout(deadline); settle(value); };
    const reject = (error: any) => { done = true; clearTimeout(deadline); fail(error); };
    const text = body === undefined ? "" : JSON.stringify(body);
    const signed = signRequest(discovery.controlToken, method, route, text);
    const request = http.request({
      host: "127.0.0.1",
      port: discovery.port,
      method,
      path: route,
      headers: { "X-Prism-Control": signed.header, ...(text ? { "Content-Type": "application/json" } : {}) }
    }, (response) => {
      response.once("error", (error) => reject(Object.assign(error, { reachable: false })));
      const chunks: any[] = [];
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
        if (response!.statusCode! >= 200 && response!.statusCode! < 300) resolve(value);
        else reject(Object.assign(failure(value.message ?? `The review app answered ${response.statusCode}.`, true), { status: response.statusCode }));
      });
    });
    // Destroying a request whose response already started does not always surface an error, so the promise settles first.
    function abandon(message: any, fields: any = {}) {
      reject(Object.assign(failure(message, false), fields));
      request.destroy();
    }
    const late = () => {
      if (!alive) { abandon("The review app did not answer."); return; }
      Promise.resolve(alive()).catch(() => false).then((running) => {
        if (done) return;
        if (!running) abandon("The review app did not answer, and it is no longer running.");
        else deadline = setTimeout(() => abandon(`The review app is running but did not answer within ${Math.round(((timeoutMs ?? 0) + busyMs) / 1000)} seconds.`, { busy: true }), Math.max(0, busyMs));
      });
    };
    if (timeoutMs !== null) deadline = setTimeout(late, Math.max(0, timeoutMs));
    request.once("error", (error) => reject(Object.assign(error, { reachable: false })));
    request.end(text || undefined);
  });
}

/**
 * The coding agents' settings that a run's host reads and that are a session's own, never a credential: the agents' config folders and
 * Claude Code's provider switches. The app keeps none of them from the session that started it; a session context sends the ones its own
 * session has with each run it asks the app to launch, and a run without one uses the agent's default, ~/.claude or ~/.codex.
 * A launched run signs in through the agent's own stored sign-in, since no credential reaches the app or a context.
 */
export const AGENT_HOST_SETTINGS = Object.freeze(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"]);

/** The agent host settings that an environment holds, by name. */
export function agentHostSettings(env: NodeJS.ProcessEnv = process.env) {
  return Object.fromEntries(AGENT_HOST_SETTINGS.flatMap((name) => typeof env[name] === "string" ? [[name, env[name] as string]] : []));
}

// The app answers every session's calls and hooks and launches runs, so it starts from no session's environment: it keeps the machine's
// variables, Prism's own settings, the plugin's data folder, and Git's settings for its own store syncs, and nothing else, so no credential
// of the starting session, whatever its name, reaches it or a run it launches.
// Who started the server is the starter's own claim, so an app that a session starts, also one launched by a desktop-started server, never inherits it.
/** The environment the app starts with: only the machine's variables, Git's settings, the plugin's data folder, and Prism's settings of this session's, naming the app's folder. */
export function appEnvironment(directory: string, base: NodeJS.ProcessEnv = process.env) {
  return { ...serverEnvironment(base), PRISM_REVIEW_APP_DIR: directory };
}

// Windows gives a started process every inheritable handle of the process that starts it, not only the standard streams it names, and
// Node always lets it inherit. A host such as Codex starts each hook and MCP server with its own output among those handles, so an app
// started directly would hold the host's output open for as long as the app runs, and whatever reads that output to its end, such as a
// script that runs `codex exec`, would wait forever. Windows Script Host's Run starts a small starter with none of this process's handles,
// and the starter starts the app, names the app's pid in a file, since Run does not, and writes how the app exited beside it. Where the
// script host cannot run, the app starts directly, as before.
const PID_POLL_MS = 50;
// A starter that names no pid this long after it exited, as when a policy blocks what the script host runs, is taken for one that started
// nothing, and the app starts directly instead; should both start after all, the app's lock lets one run and the other exits quietly.
const PID_WAIT_MS = 10 * 1000;
// The starter's files outlive a start whose session exits before the app does, so a start removes those of starts this old.
const STALE_LAUNCH_MS = 24 * 60 * 60 * 1000;

function removeStaleLaunchFiles() {
  try {
    const now = Date.now();
    for (const name of readdirSync(tmpdir())) {
      if (!/^prism-launch-[0-9a-f-]{36}\.pid(\.exit|\.starter)?$/.test(name)) continue;
      const file = path.join(tmpdir(), name);
      try { if (now - statSync(file).mtimeMs > STALE_LAUNCH_MS) rmSync(file, { force: true }); } catch {}
    }
  } catch {}
}
const EXIT_POLL_MS = 500;
// How long a gone app's exit waits for its starter, still running, to write it.
const STARTER_WAIT_MS = 10 * 1000;

/**
 * The variables that have the script host start the starter. Run expands %NAME% in the command it is given, so a path holding %X%, with
 * X defined, would be rewritten; the command therefore names only these variables, which Run expands once, leaving each path as it is,
 * and the entry and pid file reach the starter as variables alone, which it removes before it starts the app.
 */
export function scriptHostLaunch({ node, starter, entry, pidFile }: { node: string; starter: string; entry: string; pidFile: string }) {
  return {
    PRISM_LAUNCH_COMMAND: '"%PRISM_LAUNCH_NODE%" "%PRISM_LAUNCH_STARTER%"',
    PRISM_LAUNCH_NODE: node,
    PRISM_LAUNCH_STARTER: starter,
    PRISM_LAUNCH_ENTRY: entry,
    PRISM_LAUNCH_PID_FILE: pidFile
  };
}

// The app started through the script host, as a stand-in for its child process: it has the app's pid once the starter names it, ends the
// app on kill, also one asked for before the pid is known, and emits exit with the app's code once the starter writes it, or when the app
// is gone without one.
function launchWithoutHandles(entry: string, env: Record<string, string>, direct: () => ChildProcess): ChildProcess {
  const app: any = new EventEmitter();
  app.pid = undefined;
  app.exitCode = null;
  app.signalCode = null;
  // An app whose exit is unknown keeps a null code, so nothing reads it as a success.
  let exited = false;
  let asked: NodeJS.Signals | null = null;
  const timers: NodeJS.Timeout[] = [];
  const exit = (code: number | null, signal: NodeJS.Signals | null) => {
    if (exited) return;
    exited = true;
    for (const timer of timers) clearInterval(timer);
    app.exitCode = code;
    app.signalCode = signal;
    app.emit("exit", code, signal);
  };
  // An app that has exited is never signalled, since its pid may already name another process.
  app.kill = (signal: NodeJS.Signals = "SIGTERM") => {
    if (exited) return false;
    if (app.pid === undefined) { asked = signal; return true; }
    try { process.kill(app.pid, signal); return true; } catch { return false; }
  };
  const started = (pid: number | undefined) => {
    app.pid = pid;
    if (asked !== null && pid !== undefined) app.kill(asked);
  };
  app.unref = () => {};
  // A starter that cannot run, such as a script host that the machine's policy turns off, starts the app directly instead.
  const fallBack = () => {
    if (exited) return;
    if (asked !== null) { exit(null, asked); return; }
    let child: ChildProcess;
    try { child = direct(); } catch { exit(1, null); return; }
    app.pid = child.pid;
    child.once("exit", (code, signal) => exit(code, signal));
    child.once("error", () => exit(1, null));
  };
  removeStaleLaunchFiles();
  const pidFile = path.join(tmpdir(), `prism-launch-${randomUUID()}.pid`);
  const host = path.join(env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? "C:\\Windows", "System32", "cscript.exe");
  let starter: ChildProcess;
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
    return app as ChildProcess;
  }
  let failed = false;
  starter.once("error", () => { failed = true; });
  starter.once("close", (code) => {
    if (failed || code !== 0) { fallBack(); return; }
    const waitUntil = Date.now() + PID_WAIT_MS;
    const read = setInterval(() => {
      let pid = NaN;
      try { pid = Number(readFileSync(pidFile, "utf8")); } catch {}
      // A starter that could not start the app writes its exit without a pid, and one that names no pid in time started nothing.
      if (!(Number.isSafeInteger(pid) && pid > 0) && (existsSync(`${pidFile}.exit`) || Date.now() > waitUntil)) {
        clearInterval(read);
        for (const file of [pidFile, `${pidFile}.exit`, `${pidFile}.starter`]) rmSync(file, { force: true });
        fallBack();
        return;
      }
      if (Number.isSafeInteger(pid) && pid > 0) {
        clearInterval(read);
        started(pid);
        let missing = 0;
        let goneAt: number | null = null;
        const ended = setInterval(() => {
          let result: any = null;
          try { result = parseStoreJson(readFileSync(`${pidFile}.exit`, "utf8")); } catch {}
          if (result) {
            for (const file of [pidFile, `${pidFile}.exit`, `${pidFile}.starter`]) rmSync(file, { force: true });
            exit(Number.isSafeInteger(result.code) ? result.code : null, typeof result.signal === "string" ? result.signal : null);
            return;
          }
          // The starter writes the app's exit once it sees it, which a loaded machine can delay, so a gone app counts as ended without a code
          // only once its starter is gone too, or after STARTER_WAIT_MS, in case Windows gave the starter's pid to another process:
          // a starter that was ended with the app writes nothing, and then both are gone twice in a row.
          const alive = (id: number) => {
            if (!(Number.isSafeInteger(id) && id > 0)) return false;
            try { process.kill(id, 0); return true; } catch { return false; }
          };
          if (alive(pid)) { goneAt = null; missing = 0; return; }
          goneAt ??= Date.now();
          let starterPid = NaN;
          try { starterPid = Number(readFileSync(`${pidFile}.starter`, "utf8")); } catch {}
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
  return app as ChildProcess;
}

/**
 * The mark by which a process that chose a copy's own server, such as the start that chose a release of the server home, tells that copy's
 * entry to serve in its own process rather than choose again; the entry takes it out of its environment at once.
 */
export const START_HERE_VARIABLE = "PRISM_START_HERE";

// Starts the detached app outside any project, so it holds no project directory open and outlives this session.
// Shortly after a server handed off to a successor plugin, the successor's app starts in place of this release's.
// `environment` adds what this one start tells the entry to the variables that the app takes from its starter.
export function launchReviewApp({ directory, entry = handedOffEntry(directory) ?? pluginPath("dist", "server", "review-app.mjs"), environment = {} }: { directory: string; entry?: string; environment?: Record<string, string> }) {
  try {
    const env = { ...appEnvironment(directory), ...environment };
    const direct = () => {
      const child = spawn(process.execPath, [entry], {
        cwd: homedir(),
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env
      });
      child.on("error", () => {});
      child.unref();
      return child;
    };
    return process.platform === "win32" ? launchWithoutHandles(entry, env, direct) : direct();
  } catch {
    return null;
  }
}

export async function lockCleared(directory: string, deadline: any) {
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

// A client finds the user's review app, starts it when none proves itself, and replaces an app of an older protocol that the desktop app did not start.
// It never replaces an app because its release alone differs, so sessions of two installed releases share the app that runs, which keeps
// other sessions' runs and gate waits, and it never replaces an app that the desktop app started, which the desktop app keeps running.
// Every registration and presentation names the evidence store, index storage, and managed record-store clones this process uses, so the app reads each project's
// evidence, indexing state, and remote record store from them.
export function createReviewAppClient({ directory = reviewAppDirectory(), launch = launchReviewApp, startTimeoutMs = START_TIMEOUT_MS, busyTimeoutMs = BUSY_TIMEOUT_MS, reconnectGraceMs = RECONNECT_GRACE_MS, evidenceDirectory, intelligenceDirectory, recordStoreDirectory }: any = {}) {
  const storage = Object.fromEntries(Object.entries<any>({ evidenceDirectory, intelligenceDirectory, recordStoreDirectory }).filter(([, value]) => value !== undefined));
  let current: any = null;
  let connecting = null;
  let replaced = false;
  const leases = new Map();

  const remaining = (deadline: any) => Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now());

  const alive = (discovery: any) => () => appAlive(directory, discovery);

  // With patience, a running app that answers late is still found, instead of being taken for a missing one.
  async function proven(candidate: any, deadline: any, { patient = false }: any = {}) {
    if (!candidate || remaining(deadline) <= 0) return null;
    try {
      const health = await controlRequest(candidate, "GET", "/control/health", undefined, remaining(deadline), patient ? { alive: alive(candidate), busyMs: busyTimeoutMs } : {});
      if (!Number.isSafeInteger(health.protocol)) return null;
      const startedBy = typeof health.startedBy === "string" ? health.startedBy : typeof candidate.startedBy === "string" ? candidate.startedBy : null;
      return { ...candidate, protocol: health.protocol, pluginVersion: typeof health.pluginVersion === "string" ? health.pluginVersion : null, startedBy };
    } catch {
      return null;
    }
  }

  async function connect() {
    await tightenDirectory(directory);
    if (!(await trustedDirectory(directory))) throw failure("The review app state directory is not private to this user.", false);
    const deadline = Date.now() + startTimeoutMs;
    const discovery = await readDiscovery(directory);
    const found = await proven(discovery, deadline, { patient: true });
    if (found && found.protocol >= REVIEW_APP_PROTOCOL) return found;
    if (found?.startedBy === "desktop") throw failure("The review app that the desktop app started is of an older protocol.", false);
    // A running app that did not answer is busy; another app would only lose the start race to it and add load.
    if (!found && await appAlive(directory, discovery)) throw failure("The review app is running but too busy to answer.", false, { busy: true });
    if (found) {
      replaced = true;
      await controlRequest(found, "POST", "/control/shutdown", { handoff: true }, remaining(deadline)).catch(() => {});
      await lockCleared(directory, deadline);
    }
    const child = launch({ directory });
    // An app that loses the start race to another session's app exits on purpose, so an exit only explains a start that never answers.
    let exited = null;
    child?.once?.("exit", (code: any, signal: any) => { exited = signal ? `on ${signal}` : `with code ${code}`; });
    while (Date.now() < deadline) {
      await sleep(POLL_MS);
      const started = await proven(await readDiscovery(directory), deadline);
      if (started && started.controlToken !== found?.controlToken && started.protocol >= REVIEW_APP_PROTOCOL) return started;
    }
    throw failure(`The review app did not start within ${startTimeoutMs / 1000} seconds${child ? exited ? `, and its process exited ${exited}` : "" : ", because its process could not be launched"}.`, false);
  }

  async function app() {
    if (current) return current;
    connecting ??= connect().finally(() => { connecting = null; });
    current = await connecting;
    return current;
  }

  // One retry covers an app that exited or was replaced since this client last reached it; a reachable app's refusal is final,
  // and so is a running app that stayed busy past the longer wait, which a new connection would only wait for again.
  async function call(method: string, route: string, body: any) {
    const target = await app();
    try {
      return await controlRequest(target, method, route, body, REQUEST_TIMEOUT_MS, { alive: alive(target), busyMs: busyTimeoutMs });
    } catch (error) {
      if (error.busy || (error.reachable && error.status !== 403)) throw error;
      current = null;
      return controlRequest(await app(), method, route, body);
    }
  }

  // Each lease keeps its latest registration in flight, so its release follows it: a release sent alongside would race it, and an app
  // that took the registration last would keep the project live for a whole lease.
  async function renew(projectRoot: string) {
    const lease = leases.get(projectRoot);
    const sent = call("PUT", `/control/projects/${lease.id}`, { projectRoot, ...storage });
    lease.sent = sent.catch(() => {});
    return sent;
  }

  async function releaseLease(lease: any) {
    await lease.sent;
    if (current) await controlRequest(current, "DELETE", `/control/projects/${lease.id}`);
  }

  // Each renewal names the project, so a replacement app learns every live project at the next renewal.
  // A lease whose first registration fails is dropped, so a session that fell back never keeps launching apps.
  async function register(projectRoot: string) {
    if (leases.has(projectRoot)) return renew(projectRoot);
    const lease: any = { id: randomUUID(), timer: null };
    leases.set(projectRoot, lease);
    try {
      const answer = await renew(projectRoot);
      if (leases.get(projectRoot) === lease) {
        lease.timer = setInterval(() => void renew(projectRoot).catch(() => {}), LEASE_RENEW_MS);
        lease!.timer.unref();
      }
      return answer;
    } catch (error) {
      if (leases.get(projectRoot) === lease) leases.delete(projectRoot);
      throw error;
    }
  }

  // A project that falls back to its own server stops renewing, so the app never lists it live and is never relaunched for it.
  function release(projectRoot: string) {
    const lease = leases.get(projectRoot);
    if (!lease) return;
    leases.delete(projectRoot);
    clearInterval(lease.timer);
    void releaseLease(lease).catch(() => {});
  }

  function present(projectRoot: string, { tabs, group, by, open }: { tabs: any; group: any; by: any; open: any }) {
    return call("POST", "/control/present", { projectRoot, ...(tabs === undefined ? {} : { tabs }), ...(group === undefined ? {} : { group }), ...(by ? { by } : {}), open, acceptsGrant: true, ...storage });
  }

  // Opens a browser at session start only while no tab of any project is connected, so many sessions open at most one window.
  async function openAtStart(projectRoot: string) {
    await register(projectRoot);
    if (replaced) await sleep(reconnectGraceMs);
    return call("POST", "/control/present", { projectRoot, open: true, start: true, acceptsGrant: true, ...storage });
  }

  // Opens the app's root, which lists every workspace, without naming a checkout.
  function presentRoot() {
    return call("POST", "/control/present", { open: true, acceptsGrant: true });
  }

  // Starts the app without a project, for a host that names its project only with its first tool call.
  async function start() {
    await app();
  }

  async function close() {
    const released = [...leases.values()];
    leases.clear();
    for (const lease of released) clearInterval(lease.timer);
    await Promise.allSettled(released.map(releaseLease));
  }

  // A session's context launches no agent run itself: the app launches it, so every run starts from the one process that launches runs.
  // It sends the agent host settings of its own session, which the run's host then reads, and nothing else of its environment.
  function launchRun(projectRoot: string, run: string, settings: Record<string, string> = {}) {
    return call("POST", "/control/runs", { projectRoot, run, settings });
  }

  return { directory, register, release, present, presentRoot, openAtStart, start, close, launchRun };
}
