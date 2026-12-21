// Generated from src/server/mcp-relay.mts by scripts/native-build/compile.mjs.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import path from "node:path";
import { newerInstalledRelease, releaseKey, releaseProblem } from "./installed-releases.mjs";
import { jsonLine, readJsonLines } from "./json-lines.mjs";
import { errorFields, log, startProcessLog } from "./log.mjs";
import { PLUGIN_ROOT, pluginVersion } from "./plugin-root.mjs";
import { apartFolder, apartNotice, folderProblem, prepareApartFolder, reach, relayHello, running, sleep, timeoutReason, untrustedApartMessage } from "./relay-connection.mjs";
import { appAlive, readDiscovery, reviewAppDirectory } from "./review/review-app-discovery.mjs";
import { controlRequest } from "./review/review-app-client.mjs";
import { movedNotice, movedToolUnavailable, notMovedNotice, notRunNotice, releaseUnavailable, withNotice } from "./review/plugin-releases.mjs";
import { acpToken, markToolsListed, unmarkToolsListed } from "./session/options-read-marker.mjs";
import { listedMcpTools } from "./workflow/migration-scope.mjs";
import { DEFAULT_DRAIN_SECONDS, readServerSettings } from "./workflow/personal-settings.mjs";
const REACH_MS = 5e3;
const STARTING_MS = 30 * 1e3;
const POLL_MS = 50;
const HEALTH_TIMEOUT_MS = 2e3;
const SESSION_TIMEOUT_MS = 10 * 1e3;
const NOTIFICATION_TIMEOUT_MS = 40 * 1e3;
const RENEW_MS = 60 * 1e3;
const CLOSE_MS = 2e3;
const STOPPING_MARGIN_MS = 15 * 1e3;
const BACKGROUND_MS = 5 * 1e3;
const REFUSED_POLL_MS = 250;
const INITIALIZE_GRACE_MS = 2e3;
const ANSWER_LIMIT = 256 * 1024 * 1024;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TIMEOUT_REASON = timeoutReason(REACH_MS);
const CONNECTION_LOST = "Prism lost its connection to the personal server during this call, so it cannot tell whether the call finished. Read the records before you repeat it.";
const notReconnected = (reason) => `Prism lost its connection to the personal server and could not connect again, because ${reason}, so this call was not applied. Try it again once the personal server runs.`;
let folderHint = null;
const release = pluginVersion();
const ownRoot = (() => {
  try {
    return realpathSync.native(path.resolve(PLUGIN_ROOT));
  } catch {
    return path.resolve(PLUGIN_ROOT);
  }
})();
const toolList = import("./mcp-tools.mjs");
toolList.catch(() => {
});
const directory = reviewAppDirectory();
const markerEnv = { ...process.env };
startProcessLog("mcp-relay", { version: release, cwd: process.cwd() }, { mirror: true });
const write = (value) => new Promise((resolve) => {
  try {
    process.stdout.write(jsonLine(value), (error) => resolve(!error));
  } catch {
    resolve(false);
  }
});
const failure = (id, message, code) => write({ jsonrpc: "2.0", id, error: { code: -32603, message, data: { code } } });
let client = null;
let hostInitialized;
const initialized = new Promise((resolve) => {
  hostInitialized = resolve;
});
let initializeRequest = null;
setTimeout(() => hostInitialized(), INITIALIZE_GRACE_MS).unref();
const hello = () => relayHello({ release, client, hostSession: process.env.CLAUDE_CODE_SESSION_ID || null, commands: true });
const hellos = /* @__PURE__ */ new Set();
const TIMED_OUT = Symbol("timed out");
const remaining = (until) => Math.max(0, until() - Date.now());
const endSession = (discovery, id) => controlRequest(discovery, "DELETE", `/control/sessions/${id}`, void 0, CLOSE_MS).then(() => {
}, () => {
});
async function openSession(discovery, until) {
  await Promise.race([initialized, sleep(remaining(until))]);
  let abandoned = false;
  const pending = controlRequest(discovery, "POST", "/control/sessions", hello(), SESSION_TIMEOUT_MS);
  const settled = pending.then(async (opened) => {
    if ((abandoned || closing) && typeof opened?.session === "string" && SESSION_ID.test(opened.session)) await endSession(discovery, opened.session);
  }, () => {
  });
  hellos.add(settled);
  void settled.finally(() => hellos.delete(settled));
  const answer = await Promise.race([pending, sleep(remaining(until)).then(() => TIMED_OUT)]);
  if (answer === TIMED_OUT || closing) {
    abandoned = true;
    throw Object.assign(new Error("The personal server did not answer the hello in time."), { reachable: false });
  }
  if (typeof answer?.session !== "string" || !SESSION_ID.test(answer.session)) throw Object.assign(new Error("The personal server answered the hello without a session."), { reachable: false });
  log.info("relay_session_opened", { release: answer.release ?? null, protocol: answer.protocol ?? null, startedBy: answer.startedBy ?? null });
  return { discovery, id: answer.session, seq: 0 };
}
let stoppingUntil = 0;
const stoppingFor = (drainSeconds) => drainSeconds * 1e3 + STOPPING_MARGIN_MS;
const sawStopping = () => {
  const now = Date.now();
  if (now < stoppingUntil) return;
  const until = now + stoppingFor(DEFAULT_DRAIN_SECONDS);
  stoppingUntil = until;
  void readServerSettings({ directory }).then(({ drainSeconds }) => {
    if (stoppingUntil === until) stoppingUntil = now + stoppingFor(drainSeconds);
  }, () => {
  });
};
const refusedByStopping = (error) => error?.reachable === true && error.status === 503;
async function connect(until) {
  const limit = () => Math.max(until(), stoppingUntil);
  const from = Date.now();
  const startingUntil = () => Math.max(limit(), from + STARTING_MS);
  let starting = false;
  const deadline2 = () => starting ? startingUntil() : limit();
  while (Date.now() < deadline2()) {
    const waited = { starting: false };
    const reached = await reach(directory, deadline2, { onStopping: sawStopping, startingUntil, waited });
    if (!reached) return starting || waited.starting ? { apart: timeoutReason(STARTING_MS) } : null;
    starting ||= Date.now() >= limit();
    if ("apart" in reached) return reached;
    try {
      return { session: await openSession(reached.discovery, deadline2) };
    } catch (error) {
      if (refusedByStopping(error)) sawStopping();
      else log.info("relay_hello_failed", errorFields(error));
      await sleep(refusedByStopping(error) ? REFUSED_POLL_MS : POLL_MS);
    }
  }
  return starting ? { apart: timeoutReason(STARTING_MS) } : null;
}
let mode = null;
const held = [];
let session = null;
let sessionWake = null;
let reconnecting = null;
let reopening = null;
let closing = false;
const started = Date.now();
let deadline = started + REACH_MS;
let firstCall;
const calledFirst = new Promise((resolve) => {
  firstCall = resolve;
});
let called = false;
function setSession(next) {
  session = next;
  if (next) {
    sessionWake?.();
    sessionWake = null;
  }
}
function decide(next) {
  mode = next;
  for (const entry of held.splice(0)) route(entry);
}
async function decideAtStart() {
  const problem = await folderProblem(directory);
  if (problem) {
    folderHint = problem.hint;
    return apart(problem.reason);
  }
  if (process.env.PRISM_OPTIONS_READ === "1" || acpToken()) await calledFirst;
  const connected = await connect(() => deadline);
  if (connected && "session" in connected) {
    setSession(connected.session);
    decide({ kind: "relay" });
    startSessionUpkeep();
    return;
  }
  return apart(connected?.apart ?? TIMEOUT_REASON);
}
async function apart(reason) {
  const folder = apartFolder();
  log.info("relay_apart", { reason });
  if (!await prepareApartFolder(folder)) {
    decide({ kind: "refuse", message: untrustedApartMessage(directory, reason, folder) });
    return;
  }
  await initialized;
  const hint = folderHint;
  if (hint) process.stderr.write(`${hint}
`);
  const state = {
    folder,
    answering: { folder: ownRoot, release: release ?? "" },
    child: null,
    children: /* @__PURE__ */ new Set(),
    queue: [],
    busy: false,
    inFlight: /* @__PURE__ */ new Map(),
    notes: [...hint ? [{ text: hint, moved: false }] : [], { text: apartNotice(reason), moved: false }],
    moved: false,
    tools: null,
    unavailable: null,
    skip: /* @__PURE__ */ new Set(),
    told: /* @__PURE__ */ new Set()
  };
  decide({ kind: "apart", apart: state });
}
const STOP_MS = 10 * 1e3;
const START_MS = 30 * 1e3;
const CHILD_LOST = "Prism's server for this session stopped during this call, so it cannot tell whether the call finished. Read the records before you repeat it.";
const EXIT_LINES_MS = 1e3;
const callRunning = (state) => [...state.inFlight.values()].some((entry) => entry.method === "tools/call");
async function startChild(state, target) {
  if (closing) return "the session ended";
  const child = spawn(process.execPath, [path.join(target.folder, "dist", "server", "mcp.mjs"), ...process.argv.slice(2)], {
    cwd: process.cwd(),
    env: { ...process.env, PRISM_REVIEW_APP: "off", PRISM_REVIEW_APP_DIR: state.folder },
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true
  });
  let outputEnded;
  const ended = new Promise((resolve) => {
    outputEnded = resolve;
  });
  const exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", () => resolve({ code: null, signal: null }));
  });
  const server = { process: child, ending: false, exited, answers: /* @__PURE__ */ new Map() };
  state.child = server;
  state.children.add(server);
  child.stdin.on("error", () => {
  });
  const output = readJsonLines(child.stdout);
  output.on("line", (line) => childLine(state, server, line));
  output.on("close", () => outputEnded());
  void exited.then(async () => {
    if (state.child === server) state.child = null;
    state.children.delete(server);
    await Promise.race([ended, sleep(EXIT_LINES_MS)]);
    for (const [key, entry] of state.inFlight) {
      if (entry.child !== server) continue;
      state.inFlight.delete(key);
      if (!closing && !entry.cancelled) void failure(entry.id, CHILD_LOST, "server_connection_lost");
    }
  });
  const answer = ask(server, "initialize", initializeRequest?.params ?? {});
  child.stdin.write(jsonLine({ jsonrpc: "2.0", method: "notifications/initialized" }));
  let timer;
  const outcome = await Promise.race([
    answer.then(() => null),
    exited.then(({ code, signal }) => signal ? `it ended by signal ${signal} before it answered` : `it exited with code ${code} before it answered`),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve("TIMEOUT"), START_MS);
    })
  ]);
  clearTimeout(timer);
  if (outcome === "TIMEOUT") {
    await endChild(state, server);
    return `it did not answer within ${START_MS / 1e3} seconds`;
  }
  if (outcome !== null && state.child === server) state.child = null;
  return outcome;
}
function ask(server, method, params) {
  const id = `prism-relay-${randomBytes(8).toString("hex")}`;
  const answer = new Promise((resolve) => server.answers.set(id, resolve));
  server.process.stdin.write(jsonLine({ jsonrpc: "2.0", id, method, params }));
  return answer;
}
function childLine(state, server, line) {
  if (!line.trim()) return;
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    process.stdout.write(`${line}
`);
    return;
  }
  if (typeof value?.id === "string" && server.answers.has(value.id) && value.method === void 0) {
    server.answers.get(value.id)(value);
    server.answers.delete(value.id);
    return;
  }
  const key = value?.id === void 0 || value.method !== void 0 ? null : JSON.stringify(value.id);
  const entry = key === null ? void 0 : state.inFlight.get(key);
  if (entry && (value.result !== void 0 || value.error !== void 0)) {
    state.inFlight.delete(key);
    if (entry.method === "tools/list" && Array.isArray(value.result?.tools)) {
      if (entry.child === state.child) {
        state.tools = new Set(value.result.tools.map((tool) => tool?.name).filter((name) => typeof name === "string"));
      }
      const listed = listedMcpTools(value.result.tools, process.env);
      if (listed.length !== value.result.tools.length) {
        void write({ ...value, result: { ...value.result, tools: listed } });
        return;
      }
    }
    if (entry.method === "tools/call" && !entry.cancelled && state.notes.length > 0 && value.result && Array.isArray(value.result.content)) {
      for (const note of state.notes.splice(0)) value.result = withNotice(value.result, note.text);
      void write(value);
      return;
    }
  }
  process.stdout.write(`${line}
`);
}
async function endChild(state, server = state.child) {
  if (!server) return;
  server.ending = true;
  if (state.child === server) state.child = null;
  try {
    server.process.stdin.end();
  } catch {
  }
  const timer = setTimeout(() => {
    try {
      server.process.kill("SIGKILL");
    } catch {
    }
  }, STOP_MS);
  await server.exited;
  clearTimeout(timer);
}
async function lookForNewer(state) {
  if (!release || !state.answering.release) return;
  const newer = newerInstalledRelease({ root: ownRoot, answering: state.answering, projectDir: process.env.CLAUDE_PROJECT_DIR || process.cwd(), skip: state.skip });
  if (!newer) return;
  if (newer.finding !== null) {
    const key = releaseKey(newer);
    if (state.told.has(key)) return;
    state.told.add(key);
    log.info("relay_release_not_run", { release: newer.release, folder: newer.folder, reason: newer.finding });
    state.notes.push({ text: notRunNotice({ release: newer.release, folder: newer.folder, reason: newer.finding, answering: state.answering.release }), moved: false });
    return;
  }
  const previous = state.answering;
  const target = { folder: newer.folder, release: newer.release };
  log.info("relay_moving", { from: previous.release, to: target.release, folder: target.folder });
  await endChild(state);
  if (closing) return;
  const finding = releaseProblem(ownRoot, target.folder);
  const reason = finding === null ? await startChild(state, target) : finding;
  if (closing) return;
  if (reason === null) {
    state.answering = target;
    state.moved = true;
    state.tools = null;
    state.notes = state.notes.filter((note) => !note.moved);
    state.notes.push({ text: movedNotice({ plugin: release, release: target.release, folder: target.folder }), moved: true });
    log.info("relay_moved", { from: previous.release, to: target.release });
    await write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    return;
  }
  if (finding === null) state.skip.add(releaseKey(target));
  else state.told.add(releaseKey(target));
  log.warn("relay_move_failed", { to: target.release, reason });
  const again = await startChild(state, previous);
  if (closing) return;
  if (again === null) {
    const text = finding === null ? notMovedNotice({ release: target.release, reason, answering: previous.release }) : notRunNotice({ release: target.release, folder: target.folder, reason: finding, answering: previous.release });
    state.notes.push({ text, moved: false });
    return;
  }
  log.warn("relay_release_unavailable", { release: previous.release, reason: again });
  state.unavailable = (id) => releaseUnavailable(id, { plugin: release, release: target.release, reason, answering: previous.release, folder: previous.folder });
}
async function pump(state) {
  if (state.busy) return;
  state.busy = true;
  try {
    while (state.queue.length > 0 && !closing) await deliver(state, state.queue.shift());
  } catch (error) {
    log.warn("relay_apart_failed", errorFields(error));
  } finally {
    state.busy = false;
  }
}
async function deliver(state, { request, line }) {
  const call = request.method === "tools/call" && request.id !== void 0;
  if (call && !state.unavailable && !callRunning(state)) await lookForNewer(state);
  if (closing) return;
  if (state.unavailable) {
    if (request.id !== void 0) await write(state.unavailable(request.id));
    return;
  }
  if (request.method === "notifications/cancelled") {
    const entry = state.inFlight.get(JSON.stringify(request.params?.requestId ?? null));
    if (entry) entry.cancelled = true;
  }
  if (call && state.moved && state.tools && !state.tools.has(request.params?.name)) {
    await write(movedToolUnavailable(request.id, String(request.params?.name), { plugin: release ?? "", server: state.answering.release }));
    return;
  }
  if (!state.child) {
    const reason = await startChild(state, state.answering);
    if (closing) return;
    if (reason !== null) {
      log.warn("relay_child_failed", { release: state.answering.release, reason });
      if (request.id !== void 0) await failure(request.id, CHILD_LOST, "server_connection_lost");
      return;
    }
  }
  const server = state.child;
  if (request.id !== void 0) state.inFlight.set(JSON.stringify(request.id), { id: request.id, method: request.method, child: server, cancelled: false });
  server.process.stdin.write(`${line}
`);
}
function route(entry) {
  if (!mode) {
    held.push(entry);
    return;
  }
  const { request, line } = entry;
  if (mode.kind === "apart") {
    mode.apart.queue.push({ request, line });
    void pump(mode.apart);
    return;
  }
  if (mode.kind === "refuse") {
    if (request.id === void 0) return;
    if (request.method === "tools/call") void failure(request.id, mode.message, "state_folder_untrusted");
    else void write({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } });
    return;
  }
  if (request.method === "notifications/cancelled") cancelled.add(JSON.stringify(request.params?.requestId ?? null));
  void relay(request);
}
const cancelled = /* @__PURE__ */ new Set();
function currentSession() {
  if (session) return Promise.resolve(session);
  reconnecting ??= (async () => {
    if (reopening) await reopening;
    if (session) return session;
    const until = Date.now() + REACH_MS;
    const connected = await connect(() => until);
    if (!connected || !("session" in connected)) throw new Error(connected?.apart ?? TIMEOUT_REASON);
    setSession(connected.session);
    return connected.session;
  })().finally(() => {
    reconnecting = null;
  });
  return reconnecting;
}
function drop(target) {
  if (session === target) session = null;
}
function reopenInBackground() {
  reopening ??= (async () => {
    if (session || reconnecting || closing) return;
    const found = await running(directory);
    if (!found || session || reconnecting || closing) return;
    try {
      const opened = await openSession(found.discovery, () => Date.now() + SESSION_TIMEOUT_MS);
      if (session || closing) await endSession(opened.discovery, opened.id);
      else setSession(opened);
    } catch (error) {
      if (refusedByStopping(error)) sawStopping();
      else log.info("relay_reopen_failed", errorFields(error));
    }
  })().finally(() => {
    reopening = null;
  });
  return reopening;
}
async function serverGone(target) {
  const discovery = await readDiscovery(directory);
  if (discovery?.controlToken !== target.discovery.controlToken) return true;
  return !await appAlive(directory, target.discovery);
}
async function relay(request) {
  try {
    await relayOnce(request);
  } finally {
    if (request.id !== void 0) cancelled.delete(JSON.stringify(request.id));
  }
}
async function relayOnce(request) {
  for (let attempt = 0; ; attempt += 1) {
    let target;
    try {
      target = await currentSession();
    } catch (error) {
      log.info("relay_unreachable", errorFields(error));
      if (request.id !== void 0) await failure(request.id, notReconnected(error.message), "server_connection_lost");
      return;
    }
    const key = request.id === void 0 ? null : JSON.stringify(request.id);
    try {
      const answer = await controlRequest(target.discovery, "POST", `/control/sessions/${target.id}/messages`, { message: request }, null, { limit: ANSWER_LIMIT });
      if (answer?.message !== null && answer?.message !== void 0) {
        await drainNotifications(target);
        await write(answer.message);
      } else if (key !== null && !cancelled.has(key)) {
        drop(target);
        await failure(request.id, CONNECTION_LOST, "server_connection_lost");
      }
      return;
    } catch (error) {
      const refused = error.reachable && (error.status === 404 || error.status === 503) || !error.reachable && error.code === "ECONNREFUSED";
      if (refused) {
        if (refusedByStopping(error)) sawStopping();
        drop(target);
        if (request.id === void 0 && refusedByStopping(error)) return;
        if (attempt === 0 && !(key !== null && cancelled.has(key))) continue;
        if (request.id !== void 0) await failure(request.id, notReconnected(error.message), "server_connection_lost");
        return;
      }
      if (error.reachable && typeof error.status === "number") {
        if (request.id !== void 0) await write({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: error.message } });
        return;
      }
      log.warn("relay_connection_lost", { method: request.method, ...errorFields(error) });
      drop(target);
      if (request.id !== void 0) await failure(request.id, CONNECTION_LOST, "server_connection_lost");
      return;
    }
  }
}
async function writeNotifications(target, answer) {
  for (const entry of Array.isArray(answer?.notifications) ? answer.notifications : []) {
    if (!Number.isSafeInteger(entry?.seq) || entry.seq <= target.seq) continue;
    target.seq = entry.seq;
    if (!closing && session === target) await write(entry.message);
  }
}
async function drainNotifications(target) {
  try {
    await writeNotifications(target, await controlRequest(target.discovery, "GET", `/control/sessions/${target.id}/notifications?after=${target.seq}&wait=0`, void 0, HEALTH_TIMEOUT_MS, { limit: ANSWER_LIMIT }));
  } catch {
  }
}
function startSessionUpkeep() {
  void (async () => {
    let reopened = -Infinity;
    while (!closing) {
      const target = session;
      if (!target) {
        const wait = reopened + BACKGROUND_MS - Date.now();
        if (wait <= 0) {
          reopened = Date.now();
          await reopenInBackground();
          continue;
        }
        await new Promise((resolve) => {
          const timer = setTimeout(wake, wait);
          function wake() {
            clearTimeout(timer);
            if (sessionWake === wake) sessionWake = null;
            resolve();
          }
          sessionWake = wake;
        });
        continue;
      }
      try {
        const answer = await controlRequest(target.discovery, "GET", `/control/sessions/${target.id}/notifications?after=${target.seq}`, void 0, NOTIFICATION_TIMEOUT_MS, { limit: ANSWER_LIMIT });
        await writeNotifications(target, answer);
      } catch (error) {
        if (error.reachable && error.status === 404 || !error.reachable && await serverGone(target)) drop(target);
        if (!closing && session === target) await sleep(1e3);
      }
    }
  })();
  const renew = setInterval(() => {
    const target = session;
    if (!target || closing) return;
    void controlRequest(target.discovery, "PUT", `/control/sessions/${target.id}`, {}, SESSION_TIMEOUT_MS).catch((error) => {
      if (error.reachable && error.status === 404) drop(target);
    });
  }, RENEW_MS);
  renew.unref();
}
process.on("exit", () => unmarkToolsListed(markerEnv));
async function stop(reason) {
  if (closing) return;
  closing = true;
  log.info("process_stopping", { reason });
  if (mode?.kind === "apart") {
    const state = mode.apart;
    await Promise.all([...state.children].map((server) => endChild(state, server)));
    await log.flush();
    process.exit(0);
  }
  const timer = setTimeout(() => process.exit(0), CLOSE_MS + 1e3);
  timer.unref();
  await Promise.race([Promise.allSettled([...hellos]), sleep(CLOSE_MS)]);
  const target = session;
  if (target) await endSession(target.discovery, target.id);
  await log.flush();
  process.exit(0);
}
const input = readJsonLines(process.stdin);
input.on("line", (line) => {
  if (!line.trim()) return;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return;
  }
  if (!request || typeof request !== "object" || typeof request.method !== "string") return;
  if (request.method === "initialize") {
    const info = request.params?.clientInfo;
    client = typeof info?.name === "string" && typeof info?.version === "string" ? { name: info.name, version: info.version } : null;
    initializeRequest = request;
    void write({ jsonrpc: "2.0", id: request.id, result: { protocolVersion: request.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: { listChanged: true }, experimental: { "codex/sandbox-state": { version: "1.0.0" } } }, serverInfo: { name: "prism-review", version: release } } });
    hostInitialized();
    return;
  }
  if (request.method === "notifications/initialized") return;
  if (request.method === "tools/list" && mode?.kind === "apart" && mode.apart.moved) {
    route({ request, line });
    return;
  }
  if (request.method === "tools/list") {
    void toolList.then(async ({ tools }) => {
      const listed = listedMcpTools(tools, process.env);
      if (await write({ jsonrpc: "2.0", id: request.id, result: { tools: listed } })) markToolsListed(markerEnv, process.argv, listed.map((tool) => tool.name));
    });
    return;
  }
  if (initializeRequest === null && request.method !== "tools/call" && request.method !== "notifications/cancelled") {
    if (request.id !== void 0) void write({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } });
    return;
  }
  if (request.method === "tools/call" && !called) {
    called = true;
    hostInitialized();
    deadline = Math.max(deadline, Date.now() + REACH_MS);
    firstCall();
  }
  route({ request, line });
});
input.on("close", () => void stop("input closed"));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void stop(signal));
void decideAtStart().catch((error) => {
  log.warn("relay_start_failed", errorFields(error));
  return apart(TIMEOUT_REASON);
});
