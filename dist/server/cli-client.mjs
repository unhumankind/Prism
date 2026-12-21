// Generated from src/server/cli-client.mts by scripts/native-build/compile.mjs.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import readline from "node:readline";
import path from "node:path";
import {
  CliUsageError
} from "./cli-tools.mjs";
import { pluginPath, pluginVersion } from "./plugin-root.mjs";
import {
  apartNotice,
  reach,
  relayHello,
  sleep
} from "./relay-connection.mjs";
import { controlRequest } from "./review/review-app-client.mjs";
import {
  reviewAppDirectory,
  reviewAppDisabled
} from "./review/review-app-discovery.mjs";
import {
  findActiveCliCall,
  recordCliCallTarget
} from "./workflow/cli-call-context.mjs";
const CONTROL_CALL_LIMIT = 16 * 1024 * 1024;
const REACH_TIMEOUT_MS = 15e3;
const RESTART_WAIT_MS = 3e4;
const MAX_RESTART_RETRIES = 6;
const CHILD_CLOSE_GRACE_MS = 1500;
let requestSequence = 0;
function nonempty(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function nextRequestId() {
  requestSequence += 1;
  return `cli-${process.pid}-${randomBytes(6).toString("hex")}-${requestSequence}`;
}
function normalizeHarness(raw) {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === "claude" || lower === "claude-code" || lower === "claudecode") return "claude-code";
  if (lower === "codex" || lower === "codex-cli") return "codex";
  if (lower === "antigravity" || lower === "agy") return "antigravity";
  return null;
}
function inferHarnessFromEnv(env) {
  const explicit = normalizeHarness(nonempty(env.PRISM_CLI_HOST) ?? nonempty(env.PRISM_HARNESS));
  if (explicit) return explicit;
  if (nonempty(env.ANTIGRAVITY_CONVERSATION_ID) || nonempty(env.ANTIGRAVITY_ROOT_CONVERSATION_ID) || nonempty(env.ANTIGRAVITY_AGENT)) {
    return "antigravity";
  }
  if (nonempty(env.CODEX_THREAD_ID) || nonempty(env.CODEX_CI) || nonempty(env.CODEX_SANDBOX)) {
    return "codex";
  }
  if (nonempty(env.CLAUDECODE) || nonempty(env.CLAUDE_CODE_ENTRYPOINT) || nonempty(env.CLAUDE_ENV_FILE) || nonempty(env.CLAUDE_CODE_SESSION_ID)) {
    return "claude-code";
  }
  return null;
}
function inferSessionFromEnv(env) {
  return nonempty(env.PRISM_SESSION_ID) ?? nonempty(env.CLAUDE_CODE_SESSION_ID) ?? nonempty(env.CODEX_THREAD_ID) ?? nonempty(env.ANTIGRAVITY_ROOT_CONVERSATION_ID) ?? nonempty(env.ANTIGRAVITY_CONVERSATION_ID);
}
function clientDisplayName(harness) {
  if (harness === "claude-code" || harness === "claude") return "Claude Code (prism-cli)";
  if (harness === "codex") return "Codex (prism-cli)";
  if (harness === "antigravity") return "Antigravity (prism-cli)";
  return "prism-cli";
}
async function resolveCliContext(cwd, env) {
  const directory = reviewAppDirectory(env);
  const envSession = inferSessionFromEnv(env);
  const match = await findActiveCliCall({
    sessionId: envSession,
    cwd,
    directory: path.join(directory, "cli-calls")
  }).catch(() => null);
  let harness = null;
  let hostSession = envSession;
  let sessionId = envSession;
  let toolUseId = null;
  if (match?.kind === "exact") {
    harness = match.record.harness ?? inferHarnessFromEnv(env);
    sessionId = match.record.sessionId ?? match.record.rootConversationId ?? envSession;
    hostSession = match.record.rootConversationId ?? match.record.conversationId ?? match.record.sessionId ?? envSession;
    toolUseId = match.record.id;
  } else if (match?.kind === "shared") {
    harness = match.harness ?? inferHarnessFromEnv(env);
    sessionId = match.sessionId ?? envSession;
    hostSession = match.sessionId ?? envSession;
  } else {
    harness = inferHarnessFromEnv(env);
  }
  return {
    match,
    harness,
    hostSession,
    sessionId,
    toolUseId,
    directory
  };
}
function buildRpcRequest(tool, args, context, options) {
  const meta = {
    "prism/cli": true
  };
  if (context.match?.kind === "exact") {
    meta["prism/cliCallId"] = context.match.record.id;
  }
  if (context.sessionId) {
    meta["prism/cliSessionId"] = context.sessionId;
  }
  if (options.explicitWait) {
    meta["prism/cliWait"] = options.wait ? "block" : "defer";
  }
  return {
    jsonrpc: "2.0",
    id: nextRequestId(),
    method: "tools/call",
    params: {
      name: tool.name,
      arguments: args,
      _meta: meta
    }
  };
}
async function maybeRecordTarget(tool, args, context, cwd) {
  if (!context.sessionId || !context.toolUseId) return;
  const projectRoot = typeof args.projectRoot === "string" && args.projectRoot.trim() ? args.projectRoot : cwd;
  await recordCliCallTarget({
    sessionId: context.sessionId,
    toolUseId: context.toolUseId,
    toolName: tool.name,
    argumentsValue: args,
    projectRoot,
    directory: path.join(context.directory, "cli-targets")
  }).catch(() => false);
}
function unwrapRpcMessage(raw) {
  if (raw && typeof raw === "object" && "message" in raw) {
    const inner = raw.message;
    if (inner === null) {
      return { result: { structuredContent: { status: "cancelled" } } };
    }
    if (inner && typeof inner === "object") return inner;
  }
  return raw && typeof raw === "object" ? raw : {};
}
function extractTextBlocks(result) {
  if (!Array.isArray(result?.content)) return [];
  return result.content.filter((item) => item && item.type === "text" && typeof item.text === "string").map((item) => item.text);
}
function extractToolPayload(result) {
  if (!result || typeof result !== "object") return result;
  if (result.structuredContent !== void 0) return result.structuredContent;
  const texts = extractTextBlocks(result);
  if (texts.length === 1) {
    try {
      return JSON.parse(texts[0]);
    } catch {
      return { text: texts[0] };
    }
  }
  if (texts.length > 1) {
    return { text: texts.join("\n") };
  }
  return result;
}
function extractErrorObject(toolName, response) {
  if (response.error) {
    return {
      tool: toolName,
      error: response.error.message ?? "Tool execution failed.",
      ...response.error.code !== void 0 ? { code: response.error.code } : {},
      ...response.error.data !== void 0 ? { data: response.error.data } : {}
    };
  }
  const result = response.result ?? {};
  const payload = extractToolPayload(result);
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return { tool: toolName, ...payload };
  }
  return { tool: toolName, error: typeof payload === "string" ? payload : JSON.stringify(payload) };
}
function stringifyJson(value, pretty) {
  return JSON.stringify(value, null, pretty ? 2 : void 0);
}
function renderSuccessOutput(result, format, pretty) {
  const stderrNotes = [];
  if (format === "raw") {
    return { stdout: `${stringifyJson(result ?? {}, pretty)}
`, stderrNotes };
  }
  const texts = extractTextBlocks(result);
  if (format === "text") {
    if (texts.length > 0) {
      return { stdout: `${texts.join("\n")}
`, stderrNotes };
    }
    return { stdout: `${JSON.stringify(extractToolPayload(result), null, 2)}
`, stderrNotes };
  }
  if (result?.structuredContent !== void 0 && texts.length > 1) {
    const structuredNotes = new Set(
      Array.isArray(result.structuredContent?.notes) ? result.structuredContent.notes.filter((entry) => typeof entry === "string") : []
    );
    for (let i = 1; i < texts.length; i++) {
      const text = texts[i].trim();
      if (text && !structuredNotes.has(text)) stderrNotes.push(text);
    }
  }
  return { stdout: `${stringifyJson(extractToolPayload(result), pretty)}
`, stderrNotes };
}
function renderErrorOutput(toolName, response, format, pretty) {
  if (format === "raw") {
    return `${stringifyJson(response, pretty)}
`;
  }
  if (format === "text") {
    if (response.error) return `${response.error.message ?? "Tool failed"}
`;
    const texts = extractTextBlocks(response.result);
    if (texts.length > 0) return `${texts.join("\n")}
`;
  }
  return `${stringifyJson(extractErrorObject(toolName, response), pretty)}
`;
}
async function runViaDirectServer(calls, context, env, options) {
  const mcpEntry = pluginPath("dist", "server", "mcp.mjs");
  const childEnv = {
    ...env,
    ...options.apartEnv ? { PRISM_REVIEW_APP: "off" } : {}
  };
  const release = pluginVersion();
  const child = spawn(process.execPath, [mcpEntry], {
    stdio: ["pipe", "pipe", "pipe"],
    env: childEnv,
    windowsHide: true
  });
  const pending = /* @__PURE__ */ new Map();
  let stderrBuffer = "";
  let exited = false;
  let exitError = null;
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderrBuffer += chunk;
  });
  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (msg.id === void 0 || msg.id === null) return;
    const key = String(msg.id);
    const waiter = pending.get(key);
    if (waiter) {
      pending.delete(key);
      waiter.resolve(msg);
    }
  });
  const failPending = (error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  };
  child.once("error", (error) => {
    exited = true;
    exitError = error;
    failPending(error);
  });
  child.once("close", (code, signal) => {
    exited = true;
    const detail = stderrBuffer.trim();
    const message = detail ? `Prism server exited unexpectedly (${code ?? signal}): ${detail}` : `Prism server exited unexpectedly (${code ?? signal}).`;
    exitError = new Error(message);
    failPending(exitError);
  });
  const send = (payload) => {
    if (exited || child.stdin.destroyed) {
      throw exitError ?? new Error("Prism server is closed.");
    }
    child.stdin.write(`${JSON.stringify(payload)}
`);
  };
  const rpc = (payload) => {
    return new Promise((resolve, reject) => {
      if (exited) {
        reject(exitError ?? new Error("Prism server is closed."));
        return;
      }
      pending.set(payload.id, { resolve, reject });
      try {
        send(payload);
      } catch (error) {
        pending.delete(payload.id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  };
  let activeRequestId = null;
  const onSignal = () => {
    if (activeRequestId && !exited) {
      try {
        send({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: activeRequestId, reason: "CLI process interrupted." }
        });
      } catch {
      }
    }
    child.kill("SIGTERM");
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    const initId = nextRequestId();
    const initResponse = await rpc({
      jsonrpc: "2.0",
      id: initId,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: clientDisplayName(context.harness), version: release }
      }
    });
    if (initResponse.error) {
      throw new Error(initResponse.error.message ?? "Failed to initialize Prism server.");
    }
    send({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
    const responses = [];
    for (const item of calls) {
      activeRequestId = item.request.id;
      const response = await rpc(item.request);
      activeRequestId = null;
      responses.push(response);
      if (options.stopOnError && (response.error || response.result?.isError)) {
        break;
      }
    }
    return responses;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    rl.close();
    if (!exited) {
      try {
        child.stdin.end();
      } catch {
      }
      const killTimer = setTimeout(() => {
        if (!exited) child.kill("SIGTERM");
      }, CHILD_CLOSE_GRACE_MS);
      killTimer.unref();
      await new Promise((resolve) => {
        if (exited) {
          resolve();
          return;
        }
        child.once("close", () => resolve());
      });
      clearTimeout(killTimer);
    }
  }
}
const LEGACY_SESSION_TIMEOUT_MS = 1e4;
const LEGACY_CLOSE_TIMEOUT_MS = 2e3;
async function sendViaLegacySession(discovery, hello, rpcRequest, setCancel) {
  const opened = await controlRequest(discovery, "POST", "/control/sessions", hello, LEGACY_SESSION_TIMEOUT_MS);
  const sessionId = typeof opened?.session === "string" ? opened.session.trim() : "";
  if (!sessionId) {
    throw Object.assign(new Error("The personal Prism server opened a legacy session without a session id."), { reachable: false });
  }
  setCancel(() => {
    void controlRequest(
      discovery,
      "POST",
      `/control/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        message: {
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: rpcRequest.id, reason: "CLI process interrupted." }
        }
      },
      1e3
    ).catch(() => {
    });
  });
  try {
    const raw = await controlRequest(
      discovery,
      "POST",
      `/control/sessions/${encodeURIComponent(sessionId)}/messages`,
      { message: rpcRequest },
      null,
      { limit: CONTROL_CALL_LIMIT }
    );
    return unwrapRpcMessage(raw);
  } finally {
    void controlRequest(
      discovery,
      "DELETE",
      `/control/sessions/${encodeURIComponent(sessionId)}`,
      void 0,
      LEGACY_CLOSE_TIMEOUT_MS
    ).catch(() => {
    });
  }
}
async function sendToPersonalServer(discovery, hello, rpcRequest, options) {
  let currentDiscovery = discovery;
  const deadline = Date.now() + RESTART_WAIT_MS;
  for (let attempt = 0; attempt <= MAX_RESTART_RETRIES; attempt++) {
    let cancelActive = () => {
      void controlRequest(
        currentDiscovery,
        "POST",
        "/control/cli/call",
        {
          hello,
          message: {
            jsonrpc: "2.0",
            method: "notifications/cancelled",
            params: { requestId: rpcRequest.id, reason: "CLI process interrupted." }
          }
        },
        1e3
      ).catch(() => {
      });
    };
    const cancelSignal = () => cancelActive();
    process.once("SIGINT", cancelSignal);
    process.once("SIGTERM", cancelSignal);
    try {
      try {
        const raw = await controlRequest(
          currentDiscovery,
          "POST",
          "/control/cli/call",
          { hello, message: rpcRequest },
          null,
          { limit: CONTROL_CALL_LIMIT }
        );
        return unwrapRpcMessage(raw);
      } catch (cliError) {
        if (cliError?.reachable === true && cliError?.status === 404) {
          return await sendViaLegacySession(currentDiscovery, hello, rpcRequest, (fn) => {
            cancelActive = fn;
          });
        }
        throw cliError;
      }
    } catch (error) {
      const retryable = error?.status === 503 || error?.reachable === false;
      const shouldRetry = retryable && attempt < MAX_RESTART_RETRIES && !(options.explicitWait && !options.wait) && Date.now() < deadline;
      if (!shouldRetry) throw error;
      await sleep(150);
      const reached = await reach(options.directory, () => Math.min(deadline, Date.now() + REACH_TIMEOUT_MS), {
        startingUntil: () => deadline
      });
      if (!reached || !("discovery" in reached) || !reached.discovery) {
        throw error;
      }
      currentDiscovery = reached.discovery;
    } finally {
      process.off("SIGINT", cancelSignal);
      process.off("SIGTERM", cancelSignal);
    }
  }
  throw new Error("Failed to complete request on the personal Prism server.");
}
async function resolveExecutionBackend(context, env, options) {
  if (reviewAppDisabled(env)) {
    return { mode: "direct", apartEnv: false };
  }
  const now = Date.now();
  const until = now + REACH_TIMEOUT_MS;
  const startingUntil = now + RESTART_WAIT_MS;
  let stoppingErr = null;
  const reached = await reach(context.directory, () => until, {
    startingUntil: () => startingUntil,
    onStopping: () => {
      if (options.explicitWait && !options.wait) {
        stoppingErr = new Error("The personal Prism server is restarting.");
        return false;
      }
      return true;
    }
  });
  if (stoppingErr) throw stoppingErr;
  if (reached?.discovery) {
    return { mode: "personal", discovery: reached.discovery };
  }
  if (reached?.apart) {
    options.stderr.write(`${apartNotice(reached.apart)}
`);
  }
  return { mode: "direct", apartEnv: true };
}
async function runCliTool(tool, args, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const format = options.format ?? "json";
  const pretty = options.pretty ?? false;
  const wait = options.wait ?? true;
  const explicitWait = options.explicitWait ?? false;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const context = await resolveCliContext(cwd, env);
  await maybeRecordTarget(tool, args, context, cwd);
  const rpcRequest = buildRpcRequest(tool, args, context, { wait, explicitWait });
  let response;
  try {
    const backend = await resolveExecutionBackend(context, env, { wait, explicitWait, stderr });
    if (backend.mode === "personal") {
      const release = pluginVersion();
      const hello = relayHello({
        release,
        client: { name: clientDisplayName(context.harness), version: release ?? "0.0.0" },
        hostSession: context.hostSession,
        env
      });
      response = await sendToPersonalServer(backend.discovery, hello, rpcRequest, {
        directory: context.directory,
        wait,
        explicitWait
      });
    } else {
      const responses = await runViaDirectServer([{ tool, args, request: rpcRequest }], context, env, {
        apartEnv: backend.apartEnv
      });
      response = responses[0] ?? {};
    }
  } catch (error) {
    const code = error instanceof CliUsageError ? 2 : 1;
    stderr.write(
      `${stringifyJson(
        {
          tool: tool.name,
          error: error instanceof Error ? error.message : String(error),
          ...typeof error?.code === "string" ? { code: error.code } : {}
        },
        pretty
      )}
`
    );
    return code;
  }
  if (response.error || response.result?.isError) {
    stderr.write(renderErrorOutput(tool.name, response, format, pretty));
    return 1;
  }
  const rendered = renderSuccessOutput(response.result, format, pretty);
  for (const note of rendered.stderrNotes) {
    stderr.write(`${note}
`);
  }
  stdout.write(rendered.stdout);
  return 0;
}
async function runCliBatch(calls, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const format = options.format ?? "json";
  const pretty = options.pretty ?? false;
  const wait = options.wait ?? true;
  const explicitWait = options.explicitWait ?? false;
  const stopOnError = options.stopOnError ?? false;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const context = await resolveCliContext(cwd, env);
  const prepared = calls.map((item) => ({
    ...item,
    request: buildRpcRequest(item.tool, item.args, context, { wait, explicitWait })
  }));
  for (const item of prepared) {
    await maybeRecordTarget(item.tool, item.args, context, cwd);
  }
  const responses = [];
  try {
    const backend = await resolveExecutionBackend(context, env, { wait, explicitWait, stderr });
    if (backend.mode === "personal") {
      const release = pluginVersion();
      const hello = relayHello({
        release,
        client: { name: clientDisplayName(context.harness), version: release ?? "0.0.0" },
        hostSession: context.hostSession,
        env
      });
      for (const item of prepared) {
        const res = await sendToPersonalServer(backend.discovery, hello, item.request, {
          directory: context.directory,
          wait,
          explicitWait
        });
        responses.push(res);
        if (stopOnError && (res.error || res.result?.isError)) {
          break;
        }
      }
    } else {
      const directResponses = await runViaDirectServer(prepared, context, env, {
        stopOnError,
        apartEnv: backend.apartEnv
      });
      responses.push(...directResponses);
    }
  } catch (error) {
    const code = error instanceof CliUsageError ? 2 : 1;
    stderr.write(
      `${stringifyJson(
        {
          tool: "batch",
          error: error instanceof Error ? error.message : String(error),
          ...typeof error?.code === "string" ? { code: error.code } : {}
        },
        pretty
      )}
`
    );
    return code;
  }
  const results = responses.map((response, index) => {
    const tool = prepared[index]?.tool;
    const toolName = tool?.name ?? "unknown";
    const isErr = Boolean(response.error || response.result?.isError);
    if (isErr) {
      return {
        index,
        tool: toolName,
        ok: false,
        error: extractErrorObject(toolName, response)
      };
    }
    return {
      index,
      tool: toolName,
      ok: true,
      result: format === "raw" ? response.result : extractToolPayload(response.result)
    };
  });
  const failed = results.filter((entry) => !entry.ok).length;
  const succeeded = results.length - failed;
  if (format === "text") {
    const lines = results.map(
      (entry) => entry.ok ? `[${entry.index}] ${entry.tool}: OK
${JSON.stringify(entry.result, null, 2)}` : `[${entry.index}] ${entry.tool}: ERROR
${JSON.stringify(entry.error, null, 2)}`
    );
    stdout.write(`${lines.join("\n\n")}
`);
  } else {
    stdout.write(
      `${stringifyJson(
        {
          ok: failed === 0,
          succeeded,
          failed,
          results
        },
        pretty
      )}
`
    );
  }
  return failed > 0 ? 1 : 0;
}
export {
  runCliBatch,
  runCliTool
};
