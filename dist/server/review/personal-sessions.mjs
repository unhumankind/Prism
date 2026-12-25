// Generated from src/server/review/personal-sessions.mts by scripts/native-build/compile.mjs.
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
const SESSION_IDLE_MS = 180 * 1e3;
const CLI_SESSION_IDLE_MS = 30 * 60 * 1e3;
const NOTIFICATION_WAIT_MS = 25 * 1e3;
const NOTIFICATION_LIMIT = 1e3;
const SWEEP_MS = 10 * 1e3;
const CHILD_STOP_MS = 10 * 1e3;
const ENDED_AT_STOP = /* @__PURE__ */ new Set(["wait_for_user_gate"]);
const HOOK_LIMIT_MS = 60 * 60 * 1e3;
const SESSION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HOOK_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SERVER_VARIABLE = /^(?:PRISM_REVIEW_APP|PRISM_REVIEW_APP_DIR|PRISM_APART_DIR|PRISM_STARTED_BY|PRISM_PERSONAL_CONTEXT|PRISM_STORE_GIT_ENV|PRISM_RELEASE_NOTICE|PRISM_MCP_TOOLS)$/;
const PROCESS_SETTING = /^(?:PRISM_LOG_LEVEL|PRISM_LOG_DIR|PRISM_STORE_HANDOFF|PRISM_NATIVE_ASSET_MANIFEST|PRISM_REVIEW_BROWSER_ON_START)$/;
const CONNECTION_LOST = "Prism lost its connection to the personal server during this call, so it cannot tell whether the call finished. Read the records before you repeat it.";
const SERVER_RESTARTED = "Prism's personal server restarted during this call and ended it before it applied anything. Repeat the call.";
const STOPPING = "This Prism server is stopping.";
function statusError(status, message) {
  return Object.assign(new Error(message), { status });
}
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const stringOrNull = (value) => value === null || typeof value === "string";
function parseHello(value) {
  const refuse = (field) => {
    throw statusError(400, `The hello's ${field} is missing or of another type.`);
  };
  if (!isObject(value)) refuse("body");
  const hello = value;
  if (typeof hello.release !== "string") refuse("release");
  if (!Number.isSafeInteger(hello.protocol)) refuse("protocol");
  const { client, context } = hello;
  if (!(client === null || isObject(client) && typeof client.name === "string" && typeof client.version === "string")) refuse("client");
  if (!isObject(context)) refuse("context");
  if (typeof context.cwd !== "string") refuse("context.cwd");
  for (const field of ["projectDir", "pluginData", "hostSession"]) if (!stringOrNull(context[field])) refuse(`context.${field}`);
  if (!isObject(context.environment) || !Object.values(context.environment).every((entry) => typeof entry === "string")) refuse("context.environment");
  if (!Array.isArray(context.arguments) || !context.arguments.every((entry) => typeof entry === "string")) refuse("context.arguments");
  if (context.commandEnvironment !== void 0 && !(context.commandEnvironment === null || isObject(context.commandEnvironment) && Object.values(context.commandEnvironment).every((entry) => typeof entry === "string"))) refuse("context.commandEnvironment");
  if (hello.pluginRoot !== void 0 && !stringOrNull(hello.pluginRoot)) throw statusError(400, "The hello's pluginRoot is of another type.");
  return {
    release: hello.release,
    protocol: hello.protocol,
    pluginRoot: hello.pluginRoot ?? null,
    client: client === null ? null : { name: client.name, version: client.version },
    context: {
      cwd: context.cwd,
      projectDir: context.projectDir,
      pluginData: context.pluginData,
      hostSession: context.hostSession,
      environment: context.environment,
      arguments: context.arguments,
      commandEnvironment: context.commandEnvironment ?? null
    }
  };
}
function contextEnvironment(context, directory, base = process.env) {
  const environment = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === void 0) continue;
    if (MACHINE_VARIABLE.test(name) || PROCESS_SETTING.test(name)) environment[name] = value;
  }
  for (const [name, value] of Object.entries(context.environment)) {
    if (helloVariable(name) && !SERVER_VARIABLE.test(name)) environment[name] = value;
  }
  if (context.projectDir !== null && environment.CLAUDE_PROJECT_DIR === void 0) environment.CLAUDE_PROJECT_DIR = context.projectDir;
  if (context.pluginData !== null && environment.CLAUDE_PLUGIN_DATA === void 0 && environment.PLUGIN_DATA === void 0) environment.PLUGIN_DATA = context.pluginData;
  environment.PRISM_REVIEW_APP_DIR = stableFolder(directory);
  environment[PERSONAL_CONTEXT_VARIABLE] = "1";
  const storeGit = storeGitValue(base);
  if (storeGit) environment[STORE_GIT_VARIABLE] = storeGit;
  return environment;
}
const CHILD_OPTIONS = { cwd: homedir(), detached: process.platform !== "win32" };
const lostConnection = (id) => ({ jsonrpc: "2.0", id, error: { code: -32603, message: CONNECTION_LOST, data: { code: "server_connection_lost" } } });
const restarted = (id) => ({ jsonrpc: "2.0", id, error: { code: -32603, message: SERVER_RESTARTED, data: { code: "server_restarted" } } });
function createPersonalSessions({ directory, release, protocol, startedBy, root = null, onMove = null, skip = /* @__PURE__ */ new Set(), startNote = null, onLive = () => {
}, onEnded = () => {
} }) {
  const sessions = /* @__PURE__ */ new Map();
  const cliSessions = /* @__PURE__ */ new Map();
  const contexts = /* @__PURE__ */ new Map();
  const endingContexts = /* @__PURE__ */ new Set();
  const hooks = /* @__PURE__ */ new Map();
  const told = /* @__PURE__ */ new Map();
  const pendingNotes = /* @__PURE__ */ new Map();
  const heard = /* @__PURE__ */ new Map();
  let notRun = null;
  const startedAt = Date.now();
  let closing = false;
  const stopping = () => statusError(503, STOPPING);
  const mcpPath = pluginPath("dist", "server", "mcp.mjs");
  const releasesOf = (hello) => release === null || hello.release === release ? null : { plugin: hello.release, server: release, startedBy, pluginRoot: hello.pluginRoot };
  function toolNames(context) {
    if (!context.tools) {
      context.tools = new Promise((resolve) => {
        const id = context.next++;
        context.pending.set(id, { id, resolve: (value) => resolve(Array.isArray(value?.result?.tools) ? new Set(value.result.tools.map((tool) => tool?.name)) : null) });
        context.write({ jsonrpc: "2.0", id, method: "tools/list", params: {} });
      });
    }
    return context.tools;
  }
  function startContext(key, hello) {
    const child = spawn(process.execPath, [mcpPath, ...hello.context.arguments], { ...CHILD_OPTIONS, env: contextEnvironment(hello.context, directory), stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const context = { key, child, sessions: /* @__PURE__ */ new Set(), pending: /* @__PURE__ */ new Map(), tokens: /* @__PURE__ */ new Map(), next: 0, ended: false };
    const exited = new Promise((resolve) => child.once("close", () => resolve()));
    context.exited = exited;
    child.once("error", (error) => log.warn("session_context_failed", errorFields(error)));
    child.stdin.on("error", () => {
    });
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let value;
      try {
        value = parseStoreJson(line);
      } catch {
        return;
      }
      if (value?.id !== void 0 && context.pending.has(value.id)) {
        const call = context.pending.get(value.id);
        context.pending.delete(value.id);
        call.resolve({ ...value, id: call.id });
        return;
      }
      if (typeof value?.method === "string" && value.id === void 0) deliver(context, value);
    });
    void exited.then(() => {
      context.ended = true;
      if (contexts.get(key) === context) contexts.delete(key);
      for (const call of context.pending.values()) call.resolve(lostConnection(call.id));
      context.pending.clear();
    });
    const write = (value) => {
      if (!context.ended) child.stdin.write(`${JSON.stringify(value)}
`);
    };
    context.write = write;
    context.ready = new Promise((resolve) => {
      const id = context.next++;
      context.pending.set(id, { id, resolve: () => {
        write({ jsonrpc: "2.0", method: "notifications/initialized" });
        resolve();
      } });
      write({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, ...hello.client ? { clientInfo: hello.client } : {} } });
    });
    if (hello.context.commandEnvironment) write({ jsonrpc: "2.0", method: COMMAND_ENVIRONMENT_METHOD, params: { environment: hello.context.commandEnvironment } });
    contexts.set(key, context);
    return context;
  }
  function deliver(context, value) {
    const token = value.params?.progressToken;
    const owner = token === void 0 ? void 0 : context.tokens.get(JSON.stringify(token));
    const targets = owner !== void 0 ? [owner] : token === void 0 ? [...context.sessions] : [];
    for (const id of targets) {
      const session = sessions.get(id);
      if (!session) continue;
      session.notifications.push({ seq: ++session.seq, message: value });
      if (session.notifications.length > NOTIFICATION_LIMIT) session.notifications.splice(0, session.notifications.length - NOTIFICATION_LIMIT);
      for (const wake of [...session.waiters]) wake();
    }
  }
  async function contextOf(session) {
    let live = contexts.get(session.contextKey);
    if (!live || live.ended) {
      if (!sessions.has(session.id)) throw statusError(404, `No Prism session ${session.id}.`);
      if (closing) throw stopping();
      live = startContext(session.contextKey, session.hello);
    }
    const context = live;
    context.sessions.add(session.id);
    await context.ready;
    return context;
  }
  async function open(body) {
    if (closing) throw stopping();
    const hello = parseHello(body);
    let id = randomBytes(12).toString("base64url");
    while (sessions.has(id)) id = randomBytes(12).toString("base64url");
    const contextKey = hello.context.hostSession === null ? `session:${id}` : `host:${hello.context.hostSession}`;
    const opens = ![...sessions.values()].some((other) => other.contextKey === contextKey);
    if (opens && startNote && Date.now() - startedAt <= MOVE_NOTICE_MS && (!startNote.otherReleaseOnly || hello.release !== release)) pendingNotes.set(contextKey, [startNote.text(hello.release)]);
    const session = { id, hello, contextKey, hostSession: hello.context.hostSession, release: hello.release, client: hello.client, projectDir: hello.context.projectDir, expiresAt: Date.now() + SESSION_IDLE_MS, notifications: [], seq: 0, waiters: /* @__PURE__ */ new Set(), calls: /* @__PURE__ */ new Map() };
    sessions.set(id, session);
    void contextOf(session).catch(() => {
    });
    if (session.projectDir !== null) onLive(id, session.projectDir, session.expiresAt, () => sessions.get(id) === session);
    log.info("session_opened", { release: hello.release, client: hello.client?.name ?? null });
    return { session: id, release, protocol, startedBy };
  }
  function sessionOf(id) {
    const session = SESSION_ID.test(id) ? sessions.get(id) : void 0;
    if (!session) throw statusError(404, `No Prism session ${id}.`);
    return session;
  }
  async function end(id) {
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
  function stopContext(context) {
    if (contexts.get(context.key) === context) contexts.delete(context.key);
    context.stopping ??= (async () => {
      if (!context.ended) context.child.stdin.end();
      const running = () => context.child.exitCode === null && context.child.signalCode === null;
      let after;
      const forced = new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!context.ended && running()) killGroup(context.child, "SIGKILL");
          after = setTimeout(resolve, CHILD_STOP_MS);
        }, CHILD_STOP_MS);
        void context.exited.finally(() => clearTimeout(timer));
      });
      try {
        await Promise.race([context.exited, forced]);
      } finally {
        clearTimeout(after);
      }
    })();
    const stopping2 = context.stopping;
    endingContexts.add(stopping2);
    void stopping2.finally(() => endingContexts.delete(stopping2));
    return stopping2;
  }
  async function message(id, body) {
    const session = sessionOf(id);
    if (closing) throw stopping();
    const value = body?.message;
    if (!isObject(value) || typeof value.method !== "string") throw statusError(400, "The body's message must be one JSON-RPC message with a method.");
    if (value.method === "notifications/cancelled") {
      const key2 = JSON.stringify(value.params?.requestId ?? null);
      const call2 = session.calls.get(key2);
      if (call2) {
        session.calls.delete(key2);
        if (call2.internal !== null) {
          const context2 = contexts.get(session.contextKey);
          context2?.pending.delete(call2.internal);
          context2?.write({ ...value, params: { ...value.params, requestId: call2.internal } });
        }
        call2.resolve(null);
      }
      return {};
    }
    if (value.method !== "tools/call" || value.id === void 0 || value.id === null) {
      if (value.id === void 0) return { message: null };
      return { message: { jsonrpc: "2.0", id: value.id, error: { code: -32601, message: `Method not found: ${value.method}` } } };
    }
    await lookForNewer();
    if (closing) throw stopping();
    const key = JSON.stringify(value.id);
    const call = { id: value.id, tool: value.params?.name, internal: null, resolve: null, cancelled: false, answered: null };
    const answered = new Promise((resolve) => {
      call.resolve = (answer3) => {
        if (answer3 === null) call.cancelled = true;
        resolve(answer3);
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
    const releases2 = releasesOf(session.hello);
    if (releases2 && typeof call.tool === "string") {
      const listed = await toolNames(context);
      if (call.cancelled) return { message: await answered };
      if (closing || !sessions.has(id)) {
        if (session.calls.get(key) === call) session.calls.delete(key);
        call.resolve(null);
        throw closing ? stopping() : statusError(404, `No Prism session ${id}.`);
      }
      if (listed && !listed.has(call.tool)) {
        if (session.calls.get(key) === call) session.calls.delete(key);
        return { message: toolUnavailable(value.id, call.tool, releases2) };
      }
    }
    call.internal = context.next++;
    const token = value.params?._meta?.progressToken;
    if (token !== void 0) context.tokens.set(JSON.stringify(token), id);
    context.pending.set(call.internal, call);
    context.write({ ...value, id: call.internal });
    let answer2 = await answered;
    if (session.calls.get(key) === call) session.calls.delete(key);
    if (token !== void 0 && context.tokens.get(JSON.stringify(token)) === id) context.tokens.delete(JSON.stringify(token));
    if (releases2 && answer2?.result !== void 0 && answer2.error === void 0) {
      const releasesTold = told.get(session.contextKey) ?? /* @__PURE__ */ new Set();
      if (!releasesTold.has(releases2.plugin)) {
        releasesTold.add(releases2.plugin);
        told.set(session.contextKey, releasesTold);
        answer2 = { ...answer2, result: withNotice(answer2.result, releaseNotice(releases2)) };
      }
    }
    if (answer2?.result !== void 0 && answer2.error === void 0) {
      const notes = pendingNotes.get(session.contextKey) ?? [];
      pendingNotes.delete(session.contextKey);
      const heardHere = heard.get(session.contextKey) ?? /* @__PURE__ */ new Set();
      if (notRun && !heardHere.has(notRun.text)) notes.push(notRun.text);
      for (const text of notes) {
        heardHere.add(text);
        answer2 = { ...answer2, result: withNotice(answer2.result, text) };
      }
      if (notes.length > 0 && sessions.has(id)) heard.set(session.contextKey, heardHere);
    }
    return { message: answer2 };
  }
  const callsInProgress = () => [...sessions.values()].flatMap((session) => [...session.calls.values()]);
  const busy = () => hooks.size > 0 || callsInProgress().some((call) => !ENDED_AT_STOP.has(call.tool));
  const waiting = () => callsInProgress().some((call) => ENDED_AT_STOP.has(call.tool));
  async function lookForNewer() {
    if (startedBy !== "plugin" || release === null || root === null || onMove === null || closing || busy()) return;
    if (waiting()) {
      if (await readServerMove({ directory }) === "when-idle") return;
      if (closing || busy()) return;
    }
    let newer;
    try {
      newer = newerInstalledRelease({ root, answering: { folder: root, release }, projectDir: null, skip });
    } catch (error) {
      log.warn("server_move_unchecked", errorFields(error));
      return;
    }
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
  async function notifications(id, after, wait = true) {
    const session = sessionOf(id);
    session.notifications = session.notifications.filter((entry) => entry.seq > after);
    if (!session.notifications.length && wait) {
      await new Promise((resolve) => {
        const timer = setTimeout(wake, NOTIFICATION_WAIT_MS);
        function wake() {
          clearTimeout(timer);
          session.waiters.delete(wake);
          resolve();
        }
        session.waiters.add(wake);
      });
    }
    return { notifications: session.notifications.filter((entry) => entry.seq > after) };
  }
  function renew(id) {
    const session = sessionOf(id);
    session.expiresAt = Date.now() + SESSION_IDLE_MS;
    if (session.projectDir !== null) onLive(id, session.projectDir, session.expiresAt, () => sessions.get(id) === session);
    return {};
  }
  function list() {
    return { sessions: [...sessions.values()].map((session) => ({ session: session.id, hostSession: session.hostSession, release: session.release, client: session.client, projectDir: session.projectDir, live: true })) };
  }
  function releases() {
    const others = [...sessions.values()].flatMap((session) => {
      const releases2 = releasesOf(session.hello);
      return releases2 ? [{ client: session.client, projectDir: session.projectDir, release: session.release, alignment: alignmentSentence(releases2) }] : [];
    });
    return { release, startedBy, sessions: others };
  }
  async function hook(body) {
    if (closing) throw stopping();
    await lookForNewer();
    if (closing) throw stopping();
    const entry = { child: null, broken: false };
    const tracked = runHook(body, entry).finally(() => hooks.delete(tracked));
    hooks.set(tracked, entry);
    return tracked;
  }
  async function runHook(body, entry) {
    if (!isObject(body)) throw statusError(400, "The body must be an object with hello, hook, and input.");
    const hello = parseHello(body.hello);
    if (typeof body.hook !== "string") throw statusError(400, "The body's hook is missing or of another type.");
    if (typeof body.input !== "string") throw statusError(400, "The body's input is missing or of another type.");
    const file = pluginPath("dist", "hooks", `${body.hook}.mjs`);
    if (!HOOK_NAME.test(body.hook) || !await stat(file).then((info) => info.isFile(), () => false)) throw statusError(404, `This Prism server has no hook ${body.hook}.`);
    if (closing) throw stopping();
    return new Promise((resolve, reject) => {
      const env = contextEnvironment(hello.context, directory);
      const releases2 = releasesOf(hello);
      const facts = body.hook === "record-session-facts" || body.hook === "run-hooks" && hello.context.arguments.includes("record-session-facts");
      if (releases2 && facts) env[RELEASE_NOTICE_VARIABLE] = releaseNotice(releases2);
      const child = entry.child = spawn(process.execPath, [file, ...hello.context.arguments], { ...CHILD_OPTIONS, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let stdout = "", stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        stderr += chunk;
      });
      child.stdin.on("error", () => {
      });
      const timer = setTimeout(() => killGroup(child, "SIGTERM"), HOOK_LIMIT_MS);
      child.once("error", (error) => {
        stderr += error.message;
      });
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
  async function cliCall(body) {
    if (closing) throw stopping();
    if (!isObject(body) || !isObject(body.hello) || !isObject(body.message)) {
      throw statusError(400, "The body must be an object with hello and message.");
    }
    const hello = parseHello(body.hello);
    const cliKey = hello.context.hostSession !== null ? `host:${hello.context.hostSession}` : `cwd:${hello.context.projectDir ?? hello.context.cwd}`;
    let id = cliSessions.get(cliKey);
    let session = id ? sessions.get(id) : void 0;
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
        notifications: [],
        seq: 0,
        waiters: /* @__PURE__ */ new Set(),
        calls: /* @__PURE__ */ new Map()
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
  async function endCliHost(body) {
    if (!isObject(body) || typeof body.hostSession !== "string" || !body.hostSession.trim()) {
      throw statusError(400, "The body's hostSession must be a non-empty string.");
    }
    const id = cliSessions.get(`host:${body.hostSession.trim()}`);
    if (!id) return { ended: false };
    await end(id);
    return { ended: true };
  }
  async function answer(method, route, query, body) {
    if (route === "/control/sessions" && method === "POST") return open(body());
    if (route === "/control/sessions" && method === "GET") return list();
    if (route === "/control/hooks" && method === "POST") return hook(body());
    if (route === "/control/cli/call" && method === "POST") return cliCall(body());
    if (route === "/control/cli/end" && method === "POST") return endCliHost(body());
    const one = /^\/control\/sessions\/([^/]+)(\/messages|\/notifications)?$/.exec(route);
    if (!one) return void 0;
    const [, id, rest] = one;
    if (rest === "/messages" && method === "POST") return message(id, body());
    if (rest === "/notifications" && method === "GET") {
      const after = Number(query.get("after") ?? 0);
      return notifications(id, Number.isFinite(after) ? after : 0, query.get("wait") !== "0");
    }
    if (rest === void 0 && method === "PUT") return renew(id);
    if (rest === void 0 && method === "DELETE") {
      sessionOf(id);
      await end(id);
      return {};
    }
    return void 0;
  }
  async function close({ drainMs = null } = {}) {
    closing = true;
    clearInterval(sweep);
    const calls = () => [...sessions.values()].flatMap((session) => [...session.calls.values()]);
    for (const session of sessions.values()) {
      const context = contexts.get(session.contextKey);
      for (const [key, call] of [...session.calls]) {
        if (!ENDED_AT_STOP.has(call.tool)) continue;
        session.calls.delete(key);
        call.cancelled = true;
        if (call.internal !== null) {
          context?.pending.delete(call.internal);
          context?.write({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: call.internal, reason: "The personal server is restarting." } });
        }
        call.resolve(restarted(call.id));
      }
    }
    const drainFor = drainMs ?? (await readServerSettings({ directory })).drainSeconds * 1e3;
    let drained = () => {
    };
    const timer = setTimeout(() => drained(), drainFor);
    await Promise.race([
      Promise.allSettled([...calls().map((call) => call.answered), ...hooks.keys()]),
      new Promise((resolve) => {
        drained = resolve;
      })
    ]);
    clearTimeout(timer);
    for (const call of calls()) call.resolve(lostConnection(call.id));
    for (const entry of hooks.values()) {
      entry.broken = true;
      if (entry.child && entry.child.exitCode === null && entry.child.signalCode === null) killGroup(entry.child, "SIGKILL");
    }
    await Promise.allSettled([...[...sessions.keys()].map(end), ...[...contexts.values()].map(stopContext), ...hooks.keys()]);
    await Promise.allSettled([...endingContexts]);
  }
  return { answer, close, releases, count: () => sessions.size };
}
export {
  CLI_SESSION_IDLE_MS,
  CONNECTION_LOST,
  PROCESS_SETTING,
  SERVER_RESTARTED,
  SESSION_IDLE_MS,
  STOPPING,
  contextEnvironment,
  createPersonalSessions,
  parseHello
};
