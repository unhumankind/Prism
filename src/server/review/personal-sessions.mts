import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import readline from "node:readline";
import { pluginPath } from "../plugin-root.mjs";
import { stableFolder } from "../channel.mjs";
import { errorFields, log } from "../log.mjs";
import { newerInstalledRelease, releaseKey } from "../installed-releases.mjs";
import { readServerMove, readServerSettings } from "../workflow/personal-settings.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
import { killGroup } from "../workflow/verification.mjs";
import { COMMAND_ENVIRONMENT_METHOD, MACHINE_VARIABLE, PERSONAL_CONTEXT_VARIABLE, RELEASE_NOTICE_VARIABLE, STORE_GIT_VARIABLE, helloVariable, storeGitValue } from "../machine-environment.mjs";
import { alignmentSentence, releaseNotice, serverNotRunNotice, toolUnavailable, withNotice } from "./plugin-releases.mjs";
import { MOVE_NOTICE_MS } from "./release-move.mjs";

// The personal server's sessions: each relay of any release opens one with a hello, and every call and hook of a session runs in that
// session's own context, so no two contexts share a project folder, a claim holder, a gate wait, or a once-per-session note.
// A context is a Prism MCP server of this release in a child process of its own, started with the context's environment, folders, client,
// and arguments in place of this process's; a process boundary is what keeps two contexts' module state, claim holders, and notes apart.
// Two relays of one host session share one context, and a context ends once no open session holds it.

export const SESSION_IDLE_MS = 180 * 1000;
export const CLI_SESSION_IDLE_MS = 30 * 60 * 1000;
const NOTIFICATION_WAIT_MS = 25 * 1000;
const NOTIFICATION_LIMIT = 1000;
const SWEEP_MS = 10 * 1000;
const CHILD_STOP_MS = 10 * 1000;
// The one call that a stop ends at once: a gate wait applies nothing, and would otherwise hold the restart for as long as nobody answers.
const ENDED_AT_STOP = new Set(["wait_for_user_gate"]);
// The longest time a host gives a Prism hook, the Stop hook's hour in which it waits for a gate's answer, so a relayed hook keeps it too.
const HOOK_LIMIT_MS = 60 * 60 * 1000;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HOOK_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

// The variables Prism reads from a session, SESSION_VARIABLE, come to a context from its hello and never from this process's environment.
// Variables that place the server's own state, which only the server sets for a context.
// No credential travels either, whatever the hello sends: helloVariable refuses one by its name in any letter case.
const SERVER_VARIABLE = /^(?:PRISM_REVIEW_APP|PRISM_REVIEW_APP_DIR|PRISM_APART_DIR|PRISM_STARTED_BY|PRISM_PERSONAL_CONTEXT|PRISM_STORE_GIT_ENV|PRISM_RELEASE_NOTICE|PRISM_MCP_TOOLS)$/;
// Settings of the server process itself, rather than of any one session, which a context keeps unless its hello names its own.
export const PROCESS_SETTING = /^(?:PRISM_LOG_LEVEL|PRISM_LOG_DIR|PRISM_STORE_HANDOFF|PRISM_NATIVE_ASSET_MANIFEST|PRISM_REVIEW_BROWSER_ON_START)$/;

export const CONNECTION_LOST = "Prism lost its connection to the personal server during this call, so it cannot tell whether the call finished. Read the records before you repeat it.";
export const SERVER_RESTARTED = "Prism's personal server restarted during this call and ended it before it applied anything. Repeat the call.";
export const STOPPING = "This Prism server is stopping.";

function statusError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);
const stringOrNull = (value: unknown) => value === null || typeof value === "string";

/** Checks a relay's hello and returns it, or throws a 400 that names the first field that is missing or of another type. */
export function parseHello(value: unknown) {
  const refuse = (field: string) => { throw statusError(400, `The hello's ${field} is missing or of another type.`); };
  if (!isObject(value)) refuse("body");
  const hello = value as Record<string, any>;
  if (typeof hello.release !== "string") refuse("release");
  if (!Number.isSafeInteger(hello.protocol)) refuse("protocol");
  const { client, context } = hello;
  if (!(client === null || (isObject(client) && typeof client.name === "string" && typeof client.version === "string"))) refuse("client");
  if (!isObject(context)) refuse("context");
  if (typeof context.cwd !== "string") refuse("context.cwd");
  for (const field of ["projectDir", "pluginData", "hostSession"]) if (!stringOrNull(context[field])) refuse(`context.${field}`);
  if (!isObject(context.environment) || !Object.values(context.environment).every((entry) => typeof entry === "string")) refuse("context.environment");
  if (!Array.isArray(context.arguments) || !context.arguments.every((entry: unknown) => typeof entry === "string")) refuse("context.arguments");
  // A relay of an earlier release carries no command environment, and its test commands then run with the context's own environment.
  if (context.commandEnvironment !== undefined && !(context.commandEnvironment === null || (isObject(context.commandEnvironment) && Object.values(context.commandEnvironment).every((entry) => typeof entry === "string")))) refuse("context.commandEnvironment");
  // A relay of an earlier release names no plugin folder; the folder is only ever quoted back to its own session, never run or read.
  if (hello.pluginRoot !== undefined && !stringOrNull(hello.pluginRoot)) throw statusError(400, "The hello's pluginRoot is of another type.");
  return {
    release: hello.release as string,
    protocol: hello.protocol as number,
    pluginRoot: (hello.pluginRoot ?? null) as string | null,
    client: client === null ? null : { name: client.name as string, version: client.version as string },
    context: {
      cwd: context.cwd as string,
      projectDir: context.projectDir as string | null,
      pluginData: context.pluginData as string | null,
      hostSession: context.hostSession as string | null,
      environment: context.environment as Record<string, string>,
      arguments: context.arguments as string[],
      commandEnvironment: (context.commandEnvironment ?? null) as Record<string, string> | null
    }
  };
}

type Hello = ReturnType<typeof parseHello>;
// A hook request from its arrival, with its process once it has one, and whether a stop ended it.
type HookEntry = { child: ReturnType<typeof spawn> | null; broken: boolean };

// This process inherited the environment of whichever session started it, so a context takes from it only the machine's variables of
// MACHINE_VARIABLE and the process-wide settings above: never a credential, a Node preload, a host's own session variable, or Git settings
// that can carry a credential or an SSH key.
/** The environment a context runs with: this process's machine variables and process-wide Prism settings only, then the hello's own session variables, with the server's folder. */
export function contextEnvironment(context: Hello["context"], directory: string, base: NodeJS.ProcessEnv = process.env) {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (MACHINE_VARIABLE.test(name) || PROCESS_SETTING.test(name)) environment[name] = value;
  }
  for (const [name, value] of Object.entries(context.environment)) {
    if (helloVariable(name) && !SERVER_VARIABLE.test(name)) environment[name] = value;
  }
  if (context.projectDir !== null && environment.CLAUDE_PROJECT_DIR === undefined) environment.CLAUDE_PROJECT_DIR = context.projectDir;
  if (context.pluginData !== null && environment.CLAUDE_PLUGIN_DATA === undefined && environment.PLUGIN_DATA === undefined) environment.PLUGIN_DATA = context.pluginData;
  // The stable folder each plugin derives its own folder from, so a stable plugin that a preview server starts never reaches the preview server.
  environment.PRISM_REVIEW_APP_DIR = stableFolder(directory);
  // A context and a hook know they run under the personal server, so a context asks the server to launch an agent run rather than launching one itself.
  environment[PERSONAL_CONTEXT_VARIABLE] = "1";
  // The store clones are this server's, so its own Git settings reach a context for the store's Git commands alone, in one variable that
  // the context takes out of its environment as it starts; the context's own environment holds no Git setting.
  const storeGit = storeGitValue(base);
  if (storeGit) environment[STORE_GIT_VARIABLE] = storeGit;
  return environment;
}

// A context and a hook start in the home folder, as the app itself does, never in the session's folder: a context outlives the host session
// that named the folder, and Windows refuses to remove or rename a folder that a running process works in, so the person could not delete
// or move their project while the server runs. Neither reads its working folder, since the hello names the project.
// On POSIX each leads a process group of its own, so a forced end also ends what it started; on Windows killGroup ends the whole tree.
const CHILD_OPTIONS = { cwd: homedir(), detached: process.platform !== "win32" } as const;

const lostConnection = (id: unknown) => ({ jsonrpc: "2.0", id, error: { code: -32603, message: CONNECTION_LOST, data: { code: "server_connection_lost" } } });
const restarted = (id: unknown) => ({ jsonrpc: "2.0", id, error: { code: -32603, message: SERVER_RESTARTED, data: { code: "server_restarted" } } });

/** What a server says of a move once its start found one: the sentence for a session's release, and whether only a context of another release than its own hears it. */
export type StartNote = { text: (plugin: string) => string; otherReleaseOnly: boolean };
/** A newer installed release that a personal server moves to, in its folder. */
export type Move = { release: string; folder: string };

// A personal server that a plugin started, of the real plugin folder `root`, moves between calls to a newer release that its harness
// installs: `onMove` starts the stop that hands over to it, `skip` holds the releases it never takes, and `startNote` is what each context
// it opens soon after its start hears of a move, while each context hears `standingNote` once for as long as the server runs.
export function createPersonalSessions({ directory, release, protocol, startedBy, root = null, onMove = null, skip = new Set(), startNote = null, standingNote = null, onLive = () => {}, onEnded = () => {} }: { directory: string; release: string | null; protocol: number; startedBy: string; root?: string | null; onMove?: ((move: Move) => void) | null; skip?: Set<string>; startNote?: StartNote | null; standingNote?: string | null; onLive?: (session: string, projectDir: string, expiresAt: number, open: () => boolean) => void; onEnded?: (session: string, projectDir: string | null) => void }) {
  const sessions = new Map<string, any>();
  const cliSessions = new Map<string, string>();
  const contexts = new Map<string, any>();
  // Contexts whose stop began, as an ended session's does, until their processes have exited, which the server's own stop waits for too.
  const endingContexts = new Set<Promise<void>>();
  // Each hook request from its arrival, with its process once it has one, so a closing server waits for every hook and ends each one it waited too long for.
  const hooks = new Map<Promise<unknown>, HookEntry>();
  // The releases other than this server's that each context's sessions were already told about, so each is told once per context.
  const told = new Map<string, Set<string>>();
  // The notes of a move that each context still has to hear, and those it heard, so each is told once per context.
  const pendingNotes = new Map<string, string[]>();
  const heard = new Map<string, Set<string>>();
  // The newer installed release that this server found and does not run, as the sentence each context hears once.
  let notRun: { key: string; text: string } | null = null;
  const startedAt = Date.now();
  let closing = false;
  const stopping = () => statusError(503, STOPPING);
  const mcpPath = pluginPath("dist", "server", "mcp.mjs");

  // How a hello of another release than this server's is told and refused, or null for a hello of this release.
  const releasesOf = (hello: Hello) => release === null || hello.release === release ? null : { plugin: hello.release, server: release, startedBy, pluginRoot: hello.pluginRoot };

  // The names of the tools that this release lists, asked of a context once, or null when the context ended before it answered.
  function toolNames(context: any): Promise<Set<string> | null> {
    if (!context.tools) {
      context.tools = new Promise((resolve) => {
        const id = context.next++;
        context.pending.set(id, { id, resolve: (value: any) => resolve(Array.isArray(value?.result?.tools) ? new Set(value.result.tools.map((tool: any) => tool?.name)) : null) });
        context.write({ jsonrpc: "2.0", id, method: "tools/list", params: {} });
      });
    }
    return context.tools;
  }

  function startContext(key: string, hello: Hello) {
    const child = spawn(process.execPath, [mcpPath, ...hello.context.arguments], { ...CHILD_OPTIONS, env: contextEnvironment(hello.context, directory), stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const context: any = { key, child, sessions: new Set<string>(), pending: new Map<number, any>(), tokens: new Map<string, string>(), next: 0, ended: false };
    const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
    context.exited = exited;
    child.once("error", (error) => log.warn("session_context_failed", errorFields(error)));
    child.stdin.on("error", () => {});
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let value: any;
      try { value = parseStoreJson(line); } catch { return; }
      if (value?.id !== undefined && context.pending.has(value.id)) {
        const call = context.pending.get(value.id);
        context.pending.delete(value.id);
        call.resolve({ ...value, id: call.id });
        return;
      }
      if (typeof value?.method === "string" && value.id === undefined) deliver(context, value);
    });
    // A context whose process ended answers each call in progress as lost, and the next call of its sessions starts a new one.
    void exited.then(() => {
      context.ended = true;
      if (contexts.get(key) === context) contexts.delete(key);
      for (const call of context.pending.values()) call.resolve(lostConnection(call.id));
      context.pending.clear();
    });
    const write = (value: any) => { if (!context.ended) child.stdin.write(`${JSON.stringify(value)}\n`); };
    context.write = write;
    context.ready = new Promise<void>((resolve) => {
      const id = context.next++;
      context.pending.set(id, { id, resolve: () => { write({ jsonrpc: "2.0", method: "notifications/initialized" }); resolve(); } });
      write({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, ...(hello.client ? { clientInfo: hello.client } : {}) } });
    });
    // The session's whole environment reaches its own context alone, over the context's input and never in its process environment, ahead of any call.
    if (hello.context.commandEnvironment) write({ jsonrpc: "2.0", method: COMMAND_ENVIRONMENT_METHOD, params: { environment: hello.context.commandEnvironment } });
    contexts.set(key, context);
    return context;
  }

  // A progress notification goes to the session whose call named its token, and any other notification to every session of the context.
  function deliver(context: any, value: any) {
    const token = value.params?.progressToken;
    const owner = token === undefined ? undefined : context.tokens.get(JSON.stringify(token));
    const targets = owner !== undefined ? [owner] : token === undefined ? [...context.sessions] : [];
    for (const id of targets) {
      const session = sessions.get(id);
      if (!session) continue;
      session.notifications.push({ seq: ++session.seq, message: value });
      if (session.notifications.length > NOTIFICATION_LIMIT) session.notifications.splice(0, session.notifications.length - NOTIFICATION_LIMIT);
      for (const wake of [...session.waiters]) wake();
    }
  }

  async function contextOf(session: any) {
    let live = contexts.get(session.contextKey);
    if (!live || live.ended) {
      // An ended session starts no context that nothing would end.
      if (!sessions.has(session.id)) throw statusError(404, `No Prism session ${session.id}.`);
      if (closing) throw stopping();
      live = startContext(session.contextKey, session.hello);
    }
    const context = live;
    context.sessions.add(session.id);
    await context.ready;
    return context;
  }

  async function open(body: unknown) {
    if (closing) throw stopping();
    const hello = parseHello(body);
    let id = randomBytes(12).toString("base64url");
    while (sessions.has(id)) id = randomBytes(12).toString("base64url");
    const contextKey = hello.context.hostSession === null ? `session:${id}` : `host:${hello.context.hostSession}`;
    // A context opens with its first session, and one that opens soon after the server's start hears what moved.
    const opens = ![...sessions.values()].some((other) => other.contextKey === contextKey);
    if (opens && startNote && Date.now() - startedAt <= MOVE_NOTICE_MS && (!startNote.otherReleaseOnly || hello.release !== release)) pendingNotes.set(contextKey, [startNote.text(hello.release)]);
    const session = { id, hello, contextKey, hostSession: hello.context.hostSession, release: hello.release, client: hello.client, projectDir: hello.context.projectDir, expiresAt: Date.now() + SESSION_IDLE_MS, notifications: [] as any[], seq: 0, waiters: new Set<() => void>(), calls: new Map<string, any>() };
    sessions.set(id, session);
    // The context starts at once, so a context that names its project lists it and opens the review browser as an MCP server's start does.
    void contextOf(session).catch(() => {});
    if (session.projectDir !== null) onLive(id, session.projectDir, session.expiresAt, () => sessions.get(id) === session);
    log.info("session_opened", { release: hello.release, client: hello.client?.name ?? null });
    return { session: id, release, protocol, startedBy };
  }

  function sessionOf(id: string) {
    const session = SESSION_ID.test(id) ? sessions.get(id) : undefined;
    if (!session) throw statusError(404, `No Prism session ${id}.`);
    return session;
  }

  // Ends a session, and settles once its context's process has exited when no other session holds that context.
  async function end(id: string): Promise<void> {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    if (session.cliKey && cliSessions.get(session.cliKey) === id) cliSessions.delete(session.cliKey);
    if (![...sessions.values()].some((other) => other.contextKey === session.contextKey)) {
      told.delete(session.contextKey);
      pendingNotes.delete(session.contextKey);
      heard.delete(session.contextKey);
    }
    const context = contexts.get(session.contextKey);
    for (const [key, call] of session.calls) {
      if (call.internal !== null) {
        context?.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: call.internal, reason: "The session ended." } });
        context?.pending.delete(call.internal);
      }
      call.resolve(null);
      session.calls.delete(key);
    }
    for (const wake of [...session.waiters]) wake();
    onEnded(id, session.projectDir);
    if (!context) return;
    context.sessions.delete(id);
    if (context.sessions.size === 0) return stopContext(context);
  }

  // A context's process finishes its own cleanup, such as a store write in progress, once its input closes; one that has not exited
  // within CHILD_STOP_MS is ended with every process it started, so nothing it started still writes the server's folder once this settles.
  function stopContext(context: any): Promise<void> {
    if (contexts.get(context.key) === context) contexts.delete(context.key);
    context.stopping ??= (async () => {
      if (!context.ended) context.child.stdin.end();
      // A process that has exited is never signalled, since its pid may already name another process, and the wait after a forced end is
      // bounded, since a descendant that still holds the process's output open would otherwise hold this stop for as long as it runs.
      const running = () => context.child.exitCode === null && context.child.signalCode === null;
      let after: NodeJS.Timeout | undefined;
      const forced = new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (!context.ended && running()) killGroup(context.child, "SIGKILL");
          after = setTimeout(resolve, CHILD_STOP_MS);
        }, CHILD_STOP_MS);
        void context.exited.finally(() => clearTimeout(timer));
      });
      try { await Promise.race([context.exited, forced]); } finally { clearTimeout(after); }
    })();
    const stopping: Promise<void> = context.stopping;
    endingContexts.add(stopping);
    void stopping.finally(() => endingContexts.delete(stopping));
    return stopping;
  }

  async function message(id: string, body: any) {
    const session = sessionOf(id);
    // A stopping server runs nothing more of a session, so the relay may send the message again to the next server.
    if (closing) throw stopping();
    const value = body?.message;
    if (!isObject(value) || typeof value.method !== "string") throw statusError(400, "The body's message must be one JSON-RPC message with a method.");
    if (value.method === "notifications/cancelled") {
      const key = JSON.stringify(value.params?.requestId ?? null);
      const call = session.calls.get(key);
      if (call) {
        session.calls.delete(key);
        if (call.internal !== null) {
          const context = contexts.get(session.contextKey);
          context?.pending.delete(call.internal);
          context?.write({ ...value, params: { ...value.params, requestId: call.internal } });
        }
        call.resolve(null);
      }
      return {};
    }
    if (value.method !== "tools/call" || value.id === undefined || value.id === null) {
      // A notification gets no response, and any other request is one this server does not answer.
      if (value.id === undefined) return { message: null };
      return { message: { jsonrpc: "2.0", id: value.id, error: { code: -32601, message: `Method not found: ${value.method}` } } };
    }
    // A call that finds a newer release this server moves to is refused before anything of it runs, so the relay sends it to the next server.
    await lookForNewer();
    if (closing) throw stopping();
    const key = JSON.stringify(value.id);
    // The call is the session's from its arrival, so a cancel or an end while its context still starts stops it before it runs.
    const call: any = { id: value.id, tool: value.params?.name, internal: null, resolve: null, cancelled: false, answered: null };
    const answered = new Promise<any>((resolve) => {
      call.resolve = (answer: any) => {
        if (answer === null) call.cancelled = true;
        resolve(answer);
      };
    });
    call.answered = answered;
    session.calls.set(key, call);
    let context;
    try {
      context = await contextOf(session);
    } catch (error) {
      if (session.calls.get(key) === call) session.calls.delete(key);
      throw error;
    }
    if (call.cancelled) return { message: await answered };
    if (!sessions.has(id)) throw statusError(404, `No Prism session ${id}.`);
    if (context.ended) {
      session.calls.delete(key);
      return { message: lostConnection(value.id) };
    }
    const releases = releasesOf(session.hello);
    if (releases && typeof call.tool === "string") {
      const listed = await toolNames(context);
      if (call.cancelled) return { message: await answered };
      // A stop that came while the list was asked for finds the call not yet run, so the relay may send it to the next server.
      if (closing || !sessions.has(id)) {
        if (session.calls.get(key) === call) session.calls.delete(key);
        call.resolve(null);
        throw closing ? stopping() : statusError(404, `No Prism session ${id}.`);
      }
      if (listed && !listed.has(call.tool)) {
        if (session.calls.get(key) === call) session.calls.delete(key);
        return { message: toolUnavailable(value.id, call.tool, releases) };
      }
    }
    call.internal = context.next++;
    const token = value.params?._meta?.progressToken;
    if (token !== undefined) context.tokens.set(JSON.stringify(token), id);
    context.pending.set(call.internal, call);
    context.write({ ...value, id: call.internal });
    let answer = await answered;
    if (session.calls.get(key) === call) session.calls.delete(key);
    if (token !== undefined && context.tokens.get(JSON.stringify(token)) === id) context.tokens.delete(JSON.stringify(token));
    // The first tool result of each other release in a context tells its session both releases and how to align them.
    if (releases && answer?.result !== undefined && answer.error === undefined) {
      const releasesTold = told.get(session.contextKey) ?? new Set<string>();
      if (!releasesTold.has(releases.plugin)) {
        releasesTold.add(releases.plugin);
        told.set(session.contextKey, releasesTold);
        answer = { ...answer, result: withNotice(answer.result, releaseNotice(releases)) };
      }
    }
    // A context's first tool result after a move, or after the server found a release it does not run, says so last.
    if (answer?.result !== undefined && answer.error === undefined) {
      const notes = pendingNotes.get(session.contextKey) ?? [];
      pendingNotes.delete(session.contextKey);
      const heardHere = heard.get(session.contextKey) ?? new Set<string>();
      if (standingNote !== null && !heardHere.has(standingNote)) notes.push(standingNote);
      if (notRun && !heardHere.has(notRun.text)) notes.push(notRun.text);
      for (const text of notes) {
        heardHere.add(text);
        answer = { ...answer, result: withNotice(answer.result, text) };
      }
      if (notes.length > 0 && sessions.has(id)) heard.set(session.contextKey, heardHere);
    }
    return { message: answer };
  }

  // Every call of every session in progress, gate waits among them.
  const callsInProgress = () => [...sessions.values()].flatMap((session) => [...session.calls.values()]);
  // Whether a hook or a call other than a gate wait runs, which always holds a move.
  const busy = () => hooks.size > 0 || callsInProgress().some((call) => !ENDED_AT_STOP.has(call.tool));
  const waiting = () => callsInProgress().some((call) => ENDED_AT_STOP.has(call.tool));

  // A server that a plugin started looks for a newer installed release of its own plugin folder while it runs no hook and no call but
  // gate waits; the person's server.move of when-idle makes a gate wait hold the move too. A newer release whose folder fails the check
  // is not run, and each context hears so once; one that passes it starts the stop that hands over to it.
  async function lookForNewer() {
    if (startedBy !== "plugin" || release === null || root === null || onMove === null || closing || busy()) return;
    if (waiting()) {
      if ((await readServerMove({ directory })) === "when-idle") return;
      // Other messages may have arrived while the setting was read, so the server is asked again whether it is idle.
      if (closing || busy()) return;
    }
    let newer;
    try {
      newer = newerInstalledRelease({ root, answering: { folder: root, release }, projectDir: null, skip });
    } catch (error) {
      log.warn("server_move_unchecked", errorFields(error));
      return;
    }
    // A look that finds no newer release, or one it runs, ends the sentence of a release that it does not run.
    if (!newer || newer.finding === null) notRun = null;
    if (!newer) return;
    if (newer.finding !== null) {
      const key = releaseKey(newer);
      if (notRun?.key !== key) log.info("server_release_not_run", { release: newer.release, folder: newer.folder, reason: newer.finding });
      notRun = { key, text: serverNotRunNotice({ release: newer.release, folder: newer.folder, reason: newer.finding, answering: release }) };
      return;
    }
    log.info("server_moving", { from: release, to: newer.release });
    onMove({ release: newer.release, folder: newer.folder });
  }

  // With wait false, it answers at once, so a relay can take a call's notifications before it writes the call's result.
  async function notifications(id: string, after: number, wait = true) {
    const session = sessionOf(id);
    // The relay has every notification up to `after`, so those are dropped.
    session.notifications = session.notifications.filter((entry: any) => entry.seq > after);
    if (!session.notifications.length && wait) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(wake, NOTIFICATION_WAIT_MS);
        function wake() { clearTimeout(timer); session.waiters.delete(wake); resolve(); }
        session.waiters.add(wake);
      });
    }
    return { notifications: session.notifications.filter((entry: any) => entry.seq > after) };
  }

  function renew(id: string) {
    const session = sessionOf(id);
    session.expiresAt = Date.now() + SESSION_IDLE_MS;
    if (session.projectDir !== null) onLive(id, session.projectDir, session.expiresAt, () => sessions.get(id) === session);
    return {};
  }

  function list() {
    return { sessions: [...sessions.values()].map((session) => ({ session: session.id, hostSession: session.hostSession, release: session.release, client: session.client, projectDir: session.projectDir, live: true })) };
  }

  // The server's release and starter, and each open session of another release with how the person aligns it, in the order the sessions opened.
  function releases() {
    const others = [...sessions.values()].flatMap((session) => {
      const releases = releasesOf(session.hello);
      return releases ? [{ client: session.client, projectDir: session.projectDir, release: session.release, alignment: alignmentSentence(releases) }] : [];
    });
    return { release, startedBy, sessions: others };
  }

  // A hook runs as its own command of this release, in the hello's context, with the host's input on its standard input.
  // A hook that finds a newer release this server moves to is refused before it runs, as a call is, so the relay sends it to the next
  // server: a harness that installs a release may remove the folder of this one, and this server then has no hook left to run.
  async function hook(body: any) {
    if (closing) throw stopping();
    await lookForNewer();
    if (closing) throw stopping();
    const entry: HookEntry = { child: null, broken: false };
    const tracked: Promise<unknown> = runHook(body, entry).finally(() => hooks.delete(tracked));
    hooks.set(tracked, entry);
    return tracked;
  }

  async function runHook(body: any, entry: HookEntry) {
    if (!isObject(body)) throw statusError(400, "The body must be an object with hello, hook, and input.");
    const hello = parseHello(body.hello);
    if (typeof body.hook !== "string") throw statusError(400, "The body's hook is missing or of another type.");
    if (typeof body.input !== "string") throw statusError(400, "The body's input is missing or of another type.");
    const file = pluginPath("dist", "hooks", `${body.hook}.mjs`);
    if (!HOOK_NAME.test(body.hook) || !(await stat(file).then((info) => info.isFile(), () => false))) throw statusError(404, `This Prism server has no hook ${body.hook}.`);
    if (closing) throw stopping();
    return new Promise((resolve, reject) => {
      const env = contextEnvironment(hello.context, directory);
      // Only the session-start facts hook tells a session of another release, as its own line of the context it adds, run alone or among its event's hooks.
      const releases = releasesOf(hello);
      const facts = body.hook === "record-session-facts" || (body.hook === "run-hooks" && hello.context.arguments.includes("record-session-facts"));
      if (releases && facts) env[RELEASE_NOTICE_VARIABLE] = releaseNotice(releases);
      const child = entry.child = spawn(process.execPath, [file, ...hello.context.arguments], { ...CHILD_OPTIONS, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
      child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
      child.stdin.on("error", () => {});
      const timer = setTimeout(() => killGroup(child, "SIGTERM"), HOOK_LIMIT_MS);
      child.once("error", (error) => { stderr += error.message; });
      // A hook that a stop ended answers nothing, so its relay sees the broken connection it would see from a crash.
      child.once("close", (code) => {
        clearTimeout(timer);
        if (entry.broken) reject(Object.assign(new Error("The hook was ended by the server's stop."), { broken: true }));
        else resolve({ stdout, stderr, exitCode: code ?? 1 });
      });
      child.stdin.end(body.input);
    });
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const session of [...sessions.values()]) if (session.expiresAt <= now) void end(session.id);
  }, SWEEP_MS);
  sweep.unref();

  async function cliCall(body: any) {
    if (closing) throw stopping();
    if (!isObject(body) || !isObject(body.hello) || !isObject(body.message)) {
      throw statusError(400, "The body must be an object with hello and message.");
    }
    const hello = parseHello(body.hello);
    const cliKey = hello.context.hostSession !== null
      ? `host:${hello.context.hostSession}`
      : `cwd:${hello.context.projectDir ?? hello.context.cwd}`;
    let id = cliSessions.get(cliKey);
    let session = id ? sessions.get(id) : undefined;
    if (!session) {
      let createdId = randomBytes(12).toString("base64url");
      while (sessions.has(createdId)) createdId = randomBytes(12).toString("base64url");
      id = createdId;
      const contextKey = hello.context.hostSession === null ? `cli:${cliKey}` : `host:${hello.context.hostSession}`;
      const opens = ![...sessions.values()].some((other) => other.contextKey === contextKey);
      if (opens && startNote && Date.now() - startedAt <= MOVE_NOTICE_MS && (!startNote.otherReleaseOnly || hello.release !== release)) {
        pendingNotes.set(contextKey, [startNote.text(hello.release)]);
      }
      session = {
        id: createdId,
        hello,
        contextKey,
        cli: true,
        cliKey,
        hostSession: hello.context.hostSession,
        release: hello.release,
        client: hello.client,
        projectDir: hello.context.projectDir,
        expiresAt: Date.now() + CLI_SESSION_IDLE_MS,
        notifications: [] as any[],
        seq: 0,
        waiters: new Set<() => void>(),
        calls: new Map<string, any>()
      };
      sessions.set(createdId, session);
      cliSessions.set(cliKey, createdId);
      if (session.projectDir !== null) onLive(createdId, session.projectDir, session.expiresAt, () => sessions.get(createdId) === session);
      log.info("session_opened", { release: hello.release, client: hello.client?.name ?? null, cli: true });
    } else {
      session.hello = hello;
      session.release = hello.release;
      session.client = hello.client;
      if (session.projectDir === null && hello.context.projectDir !== null) session.projectDir = hello.context.projectDir;
      session.expiresAt = Date.now() + CLI_SESSION_IDLE_MS;
      if (session.projectDir !== null) onLive(session.id, session.projectDir, session.expiresAt, () => sessions.get(session.id) === session);
      const live = contexts.get(session.contextKey);
      if (live && !live.ended && hello.context.commandEnvironment) {
        live.write({ jsonrpc: "2.0", method: COMMAND_ENVIRONMENT_METHOD, params: { environment: hello.context.commandEnvironment } });
      }
    }
    return message(session.id, { message: body.message });
  }

  async function endCliHost(body: any) {
    if (!isObject(body) || typeof body.hostSession !== "string" || !body.hostSession.trim()) {
      throw statusError(400, "The body's hostSession must be a non-empty string.");
    }
    const id = cliSessions.get(`host:${body.hostSession.trim()}`);
    if (!id) return { ended: false };
    await end(id);
    return { ended: true };
  }

  /** Answers a session route, or returns undefined for a route that is not one. */
  async function answer(method: string, route: string, query: URLSearchParams, body: () => any) {
    if (route === "/control/sessions" && method === "POST") return open(body());
    if (route === "/control/sessions" && method === "GET") return list();
    if (route === "/control/hooks" && method === "POST") return hook(body());
    if (route === "/control/cli/call" && method === "POST") return cliCall(body());
    if (route === "/control/cli/end" && method === "POST") return endCliHost(body());
    const one = /^\/control\/sessions\/([^/]+)(\/messages|\/notifications)?$/.exec(route);
    if (!one) return undefined;
    const [, id, rest] = one;
    if (rest === "/messages" && method === "POST") return message(id, body());
    if (rest === "/notifications" && method === "GET") {
      const after = Number(query.get("after") ?? 0);
      return notifications(id, Number.isFinite(after) ? after : 0, query.get("wait") !== "0");
    }
    if (rest === undefined && method === "PUT") return renew(id);
    if (rest === undefined && method === "DELETE") {
      sessionOf(id);
      await end(id);
      return {};
    }
    return undefined;
  }

  // A stop is a restart for every open session: from here on the server takes no new work, each gate wait in progress ends at once as
  // not applied, and every other call and hook gets the person's drain time, read as the stop begins, to end with its own answer; a call
  // still running then answers that the connection was lost, as a crash would, because what it already wrote cannot be told, and its
  // context ends with the sessions.
  // Settles once every context's process has exited, with the server's listener still open for the answers.
  async function close({ drainMs = null }: { drainMs?: number | null } = {}) {
    closing = true;
    clearInterval(sweep);
    const calls = () => [...sessions.values()].flatMap((session) => [...session.calls.values()]);
    for (const session of sessions.values()) {
      const context = contexts.get(session.contextKey);
      for (const [key, call] of [...session.calls]) {
        if (!ENDED_AT_STOP.has(call.tool)) continue;
        session.calls.delete(key);
        // A wait whose context still starts is never sent to it, as an ended session's call is not.
        call.cancelled = true;
        if (call.internal !== null) {
          context?.pending.delete(call.internal);
          context?.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: call.internal, reason: "The personal server is restarting." } });
        }
        call.resolve(restarted(call.id));
      }
    }
    // The drain time is read once the gate waits have ended, so they never wait for the person's settings file.
    const drainFor = drainMs ?? (await readServerSettings({ directory })).drainSeconds * 1000;
    let drained: () => void = () => {};
    const timer = setTimeout(() => drained(), drainFor);
    await Promise.race([
      Promise.allSettled([...calls().map((call) => call.answered), ...hooks.keys()]),
      new Promise<void>((resolve) => { drained = resolve; })
    ]);
    clearTimeout(timer);
    for (const call of calls()) call.resolve(lostConnection(call.id));
    for (const entry of hooks.values()) {
      entry.broken = true;
      if (entry.child && entry.child.exitCode === null && entry.child.signalCode === null) killGroup(entry.child, "SIGKILL");
    }
    await Promise.allSettled([...[...sessions.keys()].map(end), ...[...contexts.values()].map(stopContext), ...hooks.keys()]);
    // A context that an ended session began to stop before this stop is no longer listed, so the stop waits for it here.
    await Promise.allSettled([...endingContexts]);
  }

  return { answer, close, releases, count: () => sessions.size };
}
