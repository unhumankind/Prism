import { spawn, type ChildProcess } from "node:child_process";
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

// The plugin's MCP server as a relay: it answers initialize and tools/list itself, with its own release and its own release's tools, and
// sends every other message of its host to the person's personal server, which runs it in this session's context with the server's
// release. It runs no Prism tool, reads no store, and writes no store clone. When it can neither reach nor start the personal server, it
// serves its session apart: the server code runs in a child process with a private folder and store clones of its own, and says so once.
// Between the calls of a session apart, that child moves to a newer release that the session's harness installed, and says so once too.

const REACH_MS = 5000;
// A start under way, one this relay made or another relay's claimed start, gets this long before the relay serves its session apart, since
// a busy machine's session start, with the host and a Node process for each of its hooks, can take several seconds.
const STARTING_MS = 30 * 1000;
const POLL_MS = 50;
const HEALTH_TIMEOUT_MS = 2000;
const SESSION_TIMEOUT_MS = 10 * 1000;
const NOTIFICATION_TIMEOUT_MS = 40 * 1000;
const RENEW_MS = 60 * 1000;
const CLOSE_MS = 2000;
// A stopping server ends its calls in progress for up to the person's drain time, and their contexts take a little more, before the next
// one can start, so a relay that saw it stopping waits the drain time and this much more for the next.
const STOPPING_MARGIN_MS = 15 * 1000;
// A relay whose session ended or whose server is gone opens a session on a server that answers at most this often, starting none.
const BACKGROUND_MS = 5 * 1000;
const REFUSED_POLL_MS = 250;
// A host sends initialize first; one that sends none still gets its session opened, naming no client, once this passes or its first call arrives.
const INITIALIZE_GRACE_MS = 2000;
const ANSWER_LIMIT = 256 * 1024 * 1024;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;

const TIMEOUT_REASON = timeoutReason(REACH_MS);
const CONNECTION_LOST = "Prism lost its connection to the personal server during this call, so it cannot tell whether the call finished. Read the records before you repeat it.";
const notReconnected = (reason: string) => `Prism lost its connection to the personal server and could not connect again, because ${reason}, so this call was not applied. Try it again once the personal server runs.`;
// The hint for a state folder that is not private, chosen when the folder is checked.
let folderHint: string | null = null;

const release = pluginVersion();
// The plugin folder may vanish while the relay runs, as Codex removes a release folder when it installs the next, so the relay finds its
// harness from the real path it had at its start and holds every module it needs from then on.
const ownRoot = (() => {
  try {
    return realpathSync.native(path.resolve(PLUGIN_ROOT));
  } catch {
    return path.resolve(PLUGIN_ROOT);
  }
})();
const toolList = import("./mcp-tools.mjs");
toolList.catch(() => {});
const directory = reviewAppDirectory();
// The options-read marker goes where the reading process waits for it, whatever folder a session apart later runs in.
const markerEnv = { ...process.env };
startProcessLog("mcp-relay", { version: release, cwd: process.cwd() }, { mirror: true });

const write = (value: unknown) => new Promise<boolean>((resolve) => {
  try {
    process.stdout.write(jsonLine(value), (error) => resolve(!error));
  } catch {
    resolve(false);
  }
});
const failure = (id: unknown, message: string, code: string) => write({ jsonrpc: "2.0", id, error: { code: -32603, message, data: { code } } });

let client: { name: string; version: string } | null = null;
let hostInitialized: () => void;
const initialized = new Promise<void>((resolve) => { hostInitialized = resolve; });
let initializeRequest: any = null;
setTimeout(() => hostInitialized(), INITIALIZE_GRACE_MS).unref();

const hello = () => relayHello({ release, client, hostSession: process.env.CLAUDE_CODE_SESSION_ID || null, commands: true });

type Session = { discovery: any; id: string; seq: number };

const hellos = new Set<Promise<void>>();
const TIMED_OUT = Symbol("timed out");
const remaining = (until: () => number) => Math.max(0, until() - Date.now());
const endSession = (discovery: any, id: string) => controlRequest(discovery, "DELETE", `/control/sessions/${id}`, undefined, CLOSE_MS).then(() => {}, () => {});

// The hello is bounded by the relay's deadline; a session that opens after the relay stopped waiting for it, or after its host closed
// its input, is ended once it answers, so the server keeps no session and no live project for it.
async function openSession(discovery: any, until: () => number): Promise<Session> {
  await Promise.race([initialized, sleep(remaining(until))]);
  let abandoned = false;
  const pending = controlRequest(discovery, "POST", "/control/sessions", hello(), SESSION_TIMEOUT_MS);
  const settled = pending.then(async (opened: any) => {
    if ((abandoned || closing) && typeof opened?.session === "string" && SESSION_ID.test(opened.session)) await endSession(discovery, opened.session);
  }, () => {});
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

// Until this time, a server was seen stopping, so the relay waits for the next server rather than giving up after REACH_MS.
// The wait counts from the first refusal, so the 503s that the same stop answers meanwhile do not move it. It starts at the default drain
// time and becomes the drain time of this relay's state folder once that is read, still counted from the first refusal.
let stoppingUntil = 0;
const stoppingFor = (drainSeconds: number) => drainSeconds * 1000 + STOPPING_MARGIN_MS;
const sawStopping = () => {
  const now = Date.now();
  if (now < stoppingUntil) return;
  const until = now + stoppingFor(DEFAULT_DRAIN_SECONDS);
  stoppingUntil = until;
  void readServerSettings({ directory }).then(({ drainSeconds }) => {
    if (stoppingUntil === until) stoppingUntil = now + stoppingFor(drainSeconds);
  }, () => {});
};
const refusedByStopping = (error: any) => error?.reachable === true && error.status === 503;

// Reaches a server and opens a session there before the deadline, the later deadline of a server seen stopping, or the later one of a
// start under way, or answers why not.
async function connect(until: () => number): Promise<{ session: Session } | { apart: string } | null> {
  const limit = () => Math.max(until(), stoppingUntil);
  const from = Date.now();
  const startingUntil = () => Math.max(limit(), from + STARTING_MS);
  // Once a start under way kept the relay past its deadline, the hello to the server it reached has until the later deadline too.
  let starting = false;
  const deadline = () => (starting ? startingUntil() : limit());
  while (Date.now() < deadline()) {
    const waited = { starting: false };
    const reached = await reach(directory, deadline, { onStopping: sawStopping, startingUntil, waited });
    if (!reached) return starting || waited.starting ? { apart: timeoutReason(STARTING_MS) } : null;
    // A server reached after the relay's own deadline was reached through a start under way.
    starting ||= Date.now() >= limit();
    if ("apart" in reached) return reached;
    try {
      return { session: await openSession(reached.discovery, deadline) };
    } catch (error) {
      // A stopping server refuses the hello until it exits, so the relay asks again until the next server answers.
      if (refusedByStopping(error)) sawStopping();
      else log.info("relay_hello_failed", errorFields(error));
      await sleep(refusedByStopping(error) ? REFUSED_POLL_MS : POLL_MS);
    }
  }
  return starting ? { apart: timeoutReason(STARTING_MS) } : null;
}

// The relay's state: undecided until the first connection settles, then relaying for the rest of the process, or served apart.
type Mode = { kind: "relay" } | { kind: "apart"; apart: Apart } | { kind: "refuse"; message: string };
let mode: Mode | null = null;
const held: any[] = [];
let session: Session | null = null;
let sessionWake: (() => void) | null = null;
let reconnecting: Promise<Session> | null = null;
let reopening: Promise<void> | null = null;
let closing = false;

const started = Date.now();
let deadline = started + REACH_MS;
let firstCall: () => void;
const calledFirst = new Promise<void>((resolve) => { firstCall = resolve; });
let called = false;

function setSession(next: Session | null) {
  session = next;
  if (next) { sessionWake?.(); sessionWake = null; }
}

function decide(next: Mode) {
  mode = next;
  for (const entry of held.splice(0)) route(entry);
}

async function decideAtStart() {
  const problem = await folderProblem(directory);
  if (problem) {
    folderHint = problem.hint;
    return apart(problem.reason);
  }
  // A read of an ACP agent's run options only needs the tools listed, so it reaches the server only when a call needs it.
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

// Serves the session apart: the server code of the release that answers runs in a child process with the apart folder as its state folder
// and its own review server, reading the host's messages through this relay, which adds the notices to the session's tool results.
async function apart(reason: string) {
  const folder = apartFolder();
  log.info("relay_apart", { reason });
  if (!(await prepareApartFolder(folder))) {
    decide({ kind: "refuse", message: untrustedApartMessage(directory, reason, folder) });
    return;
  }
  await initialized;
  const hint = folderHint;
  if (hint) process.stderr.write(`${hint}\n`);
  const state: Apart = {
    folder,
    answering: { folder: ownRoot, release: release ?? "" },
    child: null,
    children: new Set(),
    queue: [],
    busy: false,
    inFlight: new Map(),
    notes: [...(hint ? [{ text: hint, moved: false }] : []), { text: apartNotice(reason), moved: false }],
    moved: false,
    tools: null,
    unavailable: null,
    skip: new Set(),
    told: new Set()
  };
  decide({ kind: "apart", apart: state });
}

const STOP_MS = 10 * 1000;
const START_MS = 30 * 1000;
const CHILD_LOST = "Prism's server for this session stopped during this call, so it cannot tell whether the call finished. Read the records before you repeat it.";
// After a child exits, its last lines may still be on their way, so its calls in progress are answered as lost once they arrived or this passed.
const EXIT_LINES_MS = 1000;

type Release = { folder: string; release: string };
type ServerChild = { process: ChildProcess; ending: boolean; exited: Promise<{ code: number | null; signal: string | null }>; answers: Map<string, (value: any) => void> };
// A call the host cancelled still runs in its child, which writes no answer for it, so it counts as running until that child answers it or exits.
type InFlight = { id: unknown; method: string; child: ServerChild; cancelled: boolean };
type Apart = {
  folder: string;
  answering: Release;
  child: ServerChild | null;
  // Every child that has not exited, also one that a move or a stop is ending, so the relay exits only once each is gone.
  children: Set<ServerChild>;
  queue: { request: any; line: string }[];
  busy: boolean;
  inFlight: Map<string, InFlight>;
  notes: { text: string; moved: boolean }[];
  moved: boolean;
  tools: Set<string> | null;
  unavailable: ((id: unknown) => unknown) | null;
  skip: Set<string>;
  told: Set<string>;
};

const callRunning = (state: Apart) => [...state.inFlight.values()].some((entry) => entry.method === "tools/call");

// Starts the server code of a release folder as the relay's child and gives it the host's handshake; answers null once it answered the
// handshake, or why it did not. Once the host ended the session, it starts none.
async function startChild(state: Apart, target: Release): Promise<string | null> {
  if (closing) return "the session ended";
  const child = spawn(process.execPath, [path.join(target.folder, "dist", "server", "mcp.mjs"), ...process.argv.slice(2)], {
    cwd: process.cwd(),
    env: { ...process.env, PRISM_REVIEW_APP: "off", PRISM_REVIEW_APP_DIR: state.folder },
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true
  });
  let outputEnded: () => void;
  const ended = new Promise<void>((resolve) => { outputEnded = resolve; });
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", () => resolve({ code: null, signal: null }));
  });
  const server: ServerChild = { process: child, ending: false, exited, answers: new Map() };
  state.child = server;
  state.children.add(server);
  child.stdin!.on("error", () => {});
  const output = readJsonLines(child.stdout!);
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
  child.stdin!.write(jsonLine({ jsonrpc: "2.0", method: "notifications/initialized" }));
  let timer: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([
    answer.then(() => null),
    exited.then(({ code, signal }) => signal ? `it ended by signal ${signal} before it answered` : `it exited with code ${code} before it answered`),
    new Promise<string>((resolve) => { timer = setTimeout(() => resolve("TIMEOUT"), START_MS); })
  ]);
  clearTimeout(timer);
  if (outcome === "TIMEOUT") {
    await endChild(state, server);
    return `it did not answer within ${START_MS / 1000} seconds`;
  }
  if (outcome !== null && state.child === server) state.child = null;
  return outcome;
}

// A request of the relay's own to a child, under an id that no host message uses; its answer never reaches the host.
function ask(server: ServerChild, method: string, params: unknown) {
  const id = `prism-relay-${randomBytes(8).toString("hex")}`;
  const answer = new Promise<any>((resolve) => server.answers.set(id, resolve));
  server.process.stdin!.write(jsonLine({ jsonrpc: "2.0", id, method, params }));
  return answer;
}

function childLine(state: Apart, server: ServerChild, line: string) {
  if (!line.trim()) return;
  let value: any;
  try { value = JSON.parse(line); } catch { process.stdout.write(`${line}\n`); return; }
  if (typeof value?.id === "string" && server.answers.has(value.id) && value.method === undefined) {
    server.answers.get(value.id)!(value);
    server.answers.delete(value.id);
    return;
  }
  const key = value?.id === undefined || value.method !== undefined ? null : JSON.stringify(value.id);
  const entry = key === null ? undefined : state.inFlight.get(key);
  if (entry && (value.result !== undefined || value.error !== undefined)) {
    state.inFlight.delete(key!);
    if (entry.method === "tools/list" && Array.isArray(value.result?.tools)) {
      if (entry.child === state.child) {
        state.tools = new Set(value.result.tools.map((tool: any) => tool?.name).filter((name: unknown) => typeof name === "string"));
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
  process.stdout.write(`${line}\n`);
}

// Closes the child's input, which ends its server code, and ends it by force once STOP_MS pass; the child stays among the relay's
// children until it exited, so a stop meanwhile waits for it too.
async function endChild(state: Apart, server = state.child) {
  if (!server) return;
  server.ending = true;
  if (state.child === server) state.child = null;
  try { server.process.stdin!.end(); } catch {}
  const timer = setTimeout(() => { try { server.process.kill("SIGKILL"); } catch {} }, STOP_MS);
  await server.exited;
  clearTimeout(timer);
}

// A tool call that arrives while the child runs no call first moves the session to a newer release that its harness installed.
async function lookForNewer(state: Apart) {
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
  // The folder is checked again right before its code starts, as the old release's end may have taken up to STOP_MS.
  const finding = releaseProblem(ownRoot, target.folder);
  const reason = finding === null ? await startChild(state, target) : finding;
  if (closing) return;
  if (reason === null) {
    state.answering = target;
    state.moved = true;
    // The tools of the release that answers are known once the host lists them, which it does after it hears that they changed.
    state.tools = null;
    state.notes = state.notes.filter((note) => !note.moved);
    state.notes.push({ text: movedNotice({ plugin: release, release: target.release, folder: target.folder }), moved: true });
    log.info("relay_moved", { from: previous.release, to: target.release });
    await write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    return;
  }
  // A release that did not start is never tried again in this process, a folder that failed its check again is said so once, and the
  // release that answered before it starts again.
  if (finding === null) state.skip.add(releaseKey(target));
  else state.told.add(releaseKey(target));
  log.warn("relay_move_failed", { to: target.release, reason });
  const again = await startChild(state, previous);
  if (closing) return;
  if (again === null) {
    const text = finding === null
      ? notMovedNotice({ release: target.release, reason, answering: previous.release })
      : notRunNotice({ release: target.release, folder: target.folder, reason: finding, answering: previous.release });
    state.notes.push({ text, moved: false });
    return;
  }
  log.warn("relay_release_unavailable", { release: previous.release, reason: again });
  state.unavailable = (id) => releaseUnavailable(id, { plugin: release, release: target.release, reason, answering: previous.release, folder: previous.folder });
}

// The host's messages reach the child one at a time and in order, held while a child starts or a session moves.
async function pump(state: Apart) {
  if (state.busy) return;
  state.busy = true;
  try {
    while (state.queue.length > 0 && !closing) await deliver(state, state.queue.shift()!);
  } catch (error) {
    log.warn("relay_apart_failed", errorFields(error));
  } finally {
    state.busy = false;
  }
}

async function deliver(state: Apart, { request, line }: { request: any; line: string }) {
  const call = request.method === "tools/call" && request.id !== undefined;
  if (call && !state.unavailable && !callRunning(state)) await lookForNewer(state);
  if (closing) return;
  if (state.unavailable) {
    if (request.id !== undefined) await write(state.unavailable(request.id));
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
  // A child that exited is started again from the same release folder, which is no move.
  if (!state.child) {
    const reason = await startChild(state, state.answering);
    if (closing) return;
    if (reason !== null) {
      log.warn("relay_child_failed", { release: state.answering.release, reason });
      if (request.id !== undefined) await failure(request.id, CHILD_LOST, "server_connection_lost");
      return;
    }
  }
  const server = state.child!;
  if (request.id !== undefined) state.inFlight.set(JSON.stringify(request.id), { id: request.id, method: request.method, child: server, cancelled: false });
  server.process.stdin!.write(`${line}\n`);
}

function route(entry: any) {
  if (!mode) { held.push(entry); return; }
  const { request, line } = entry;
  if (mode.kind === "apart") {
    mode.apart.queue.push({ request, line });
    void pump(mode.apart);
    return;
  }
  if (mode.kind === "refuse") {
    if (request.id === undefined) return;
    if (request.method === "tools/call") void failure(request.id, mode.message, "state_folder_untrusted");
    else void write({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } });
    return;
  }
  if (request.method === "notifications/cancelled") cancelled.add(JSON.stringify(request.params?.requestId ?? null));
  void relay(request);
}

// The requests that the host cancelled, which get no answer.
const cancelled = new Set<string>();

// A session that a lost connection, an ended session, or a stopping server left behind is opened again, starting a server when none answers.
function currentSession(): Promise<Session> {
  if (session) return Promise.resolve(session);
  reconnecting ??= (async () => {
    // A session that the relay is opening in the background serves this call when it opens, so the call opens no second one.
    if (reopening) await reopening;
    if (session) return session;
    const until = Date.now() + REACH_MS;
    const connected = await connect(() => until);
    if (!connected || !("session" in connected)) throw new Error(connected?.apart ?? TIMEOUT_REASON);
    setSession(connected.session);
    return connected.session;
  })().finally(() => { reconnecting = null; });
  return reconnecting;
}

function drop(target: Session) {
  if (session === target) session = null;
}

// Opens a session on a server that answers now, starting and replacing none, so the relay's project is live on the next server before
// its next call; a call that arrives meanwhile waits for this rather than opening a second session.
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
  })().finally(() => { reopening = null; });
  return reopening;
}

// A session's server is gone once another server holds the discovery file, or its process and lock are gone, not when it is only slow.
async function serverGone(target: Session) {
  const discovery = await readDiscovery(directory);
  if (discovery?.controlToken !== target.discovery.controlToken) return true;
  return !(await appAlive(directory, target.discovery));
}

async function relay(request: any) {
  try {
    await relayOnce(request);
  } finally {
    if (request.id !== undefined) cancelled.delete(JSON.stringify(request.id));
  }
}

async function relayOnce(request: any) {
  for (let attempt = 0; ; attempt += 1) {
    let target: Session;
    try {
      target = await currentSession();
    } catch (error) {
      log.info("relay_unreachable", errorFields(error));
      if (request.id !== undefined) await failure(request.id, notReconnected(error.message), "server_connection_lost");
      return;
    }
    const key = request.id === undefined ? null : JSON.stringify(request.id);
    try {
      const answer = await controlRequest(target.discovery, "POST", `/control/sessions/${target.id}/messages`, { message: request }, null, { limit: ANSWER_LIMIT });
      if (answer?.message !== null && answer?.message !== undefined) {
        // The call's notifications go to the host before its result, which ends the request.
        await drainNotifications(target);
        await write(answer.message);
      } else if (key !== null && !cancelled.has(key)) {
        // The server ended the session while the call ran, and no host cancel explains the missing answer.
        drop(target);
        await failure(request.id, CONNECTION_LOST, "server_connection_lost");
      }
      return;
    } catch (error) {
      // An ended session, a stopping server, and a refused connection mean the call never ran, so it is sent once more to a new session,
      // which waits for the next server when this one is stopping; a notification for the stopping server's calls is not sent on.
      const refused = (error.reachable && (error.status === 404 || error.status === 503)) || (!error.reachable && error.code === "ECONNREFUSED");
      if (refused) {
        if (refusedByStopping(error)) sawStopping();
        drop(target);
        if (request.id === undefined && refusedByStopping(error)) return;
        if (attempt === 0 && !(key !== null && cancelled.has(key))) continue;
        if (request.id !== undefined) await failure(request.id, notReconnected(error.message), "server_connection_lost");
        return;
      }
      if (error.reachable && typeof error.status === "number") {
        if (request.id !== undefined) await write({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: error.message } });
        return;
      }
      log.warn("relay_connection_lost", { method: request.method, ...errorFields(error) });
      drop(target);
      if (request.id !== undefined) await failure(request.id, CONNECTION_LOST, "server_connection_lost");
      return;
    }
  }
}

// Each notification is written once, in increasing seq, whichever request brought it.
async function writeNotifications(target: Session, answer: any) {
  for (const entry of Array.isArray(answer?.notifications) ? answer.notifications : []) {
    if (!Number.isSafeInteger(entry?.seq) || entry.seq <= target.seq) continue;
    target.seq = entry.seq;
    if (!closing && session === target) await write(entry.message);
  }
}

// The notifications that a call sent before its result are pending on the server once the result arrives, so asking without waiting brings them all.
async function drainNotifications(target: Session) {
  try {
    await writeNotifications(target, await controlRequest(target.discovery, "GET", `/control/sessions/${target.id}/notifications?after=${target.seq}&wait=0`, undefined, HEALTH_TIMEOUT_MS, { limit: ANSWER_LIMIT }));
  } catch {}
}

// Each notification that the session's calls send reaches the host once and in order, and the session is renewed while the relay runs.
// A session that ended, or whose server is gone, is opened again in the background on the server that answers next.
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
        await new Promise<void>((resolve) => {
          const timer = setTimeout(wake, wait);
          function wake() { clearTimeout(timer); if (sessionWake === wake) sessionWake = null; resolve(); }
          sessionWake = wake;
        });
        continue;
      }
      try {
        const answer = await controlRequest(target.discovery, "GET", `/control/sessions/${target.id}/notifications?after=${target.seq}`, undefined, NOTIFICATION_TIMEOUT_MS, { limit: ANSWER_LIMIT });
        await writeNotifications(target, answer);
      } catch (error) {
        if ((error.reachable && error.status === 404) || (!error.reachable && await serverGone(target))) drop(target);
        if (!closing && session === target) await sleep(1000);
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

// The host ends the session by closing input or by a signal: a relay ends its session on the server, and a session apart ends as the server code ends it.
async function stop(reason: string) {
  if (closing) return;
  closing = true;
  log.info("process_stopping", { reason });
  if (mode?.kind === "apart") {
    const state = mode.apart;
    await Promise.all([...state.children].map((server) => endChild(state, server)));
    await log.flush();
    process.exit(0);
  }
  const timer = setTimeout(() => process.exit(0), CLOSE_MS + 1000);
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
  let request: any;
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
  // After a move the release that answers lists its own tools.
  if (request.method === "tools/list" && mode?.kind === "apart" && mode.apart.moved) {
    route({ request, line });
    return;
  }
  if (request.method === "tools/list") {
    // The marker tells a read of run options that the agent has its tools, so it is written only once the list reached the output,
    // because a read that finds it closes the agent, which would otherwise never read the list.
    void toolList.then(async ({ tools }) => {
      const listed = listedMcpTools(tools, process.env);
      if (await write({ jsonrpc: "2.0", id: request.id, result: { tools: listed } })) markToolsListed(markerEnv, process.argv, listed.map((tool: any) => tool.name));
    });
    return;
  }
  // The handshake is the relay's own, so a request before it other than a tool call, such as Claude Code's server/discover, is answered
  // here as the server answers it, without waiting for a session that waits for the handshake; a cancel still reaches its call.
  if (initializeRequest === null && request.method !== "tools/call" && request.method !== "notifications/cancelled") {
    if (request.id !== undefined) void write({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } });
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
