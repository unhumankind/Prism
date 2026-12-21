import path from "node:path";
import { realpath } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createClaudeCodeHostAdapter } from "../server/session/host-adapters/claude-code.mjs";
import { createCodexHostAdapter } from "../server/session/host-adapters/codex.mjs";
import {
  HOST_FACT_REASON,
  createSessionCorrelationKey,
  writeHostSessionFacts
} from "../server/session/host-session-facts.mjs";
import { agentModelDirectory, writeAgentModel } from "../server/session/agent-models.mjs";
import { codexSessionDirectory, writeCodexSession } from "../server/session/agent-harnesses.mjs";
import { holderOf } from "../server/workflow/slice-claims.mjs";
import { apartLines, normalizeHookInput, runHookCommand } from "../server/hook-relay.mjs";
import { releaseNotice } from "../server/machine-environment.mjs";
import { pluginPath } from "../server/plugin-root.mjs";

const MAX_HOOK_INPUT_BYTES = 4 * 1024 * 1024;
const CONTEXT_EVENTS = new Set(["SessionStart", "UserPromptSubmit"]);

async function readHookInput(input: AsyncIterable<any> = process.stdin) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    const value = Buffer.from(chunk);
    size += value.byteLength;
    if (size > MAX_HOOK_INPUT_BYTES) {
      throw new Error("The hook input is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function recordSessionFacts({
  input = process.stdin,
  environment = process.env,
  adapter = null
}: any = {}) {
  const inputText = await readHookInput(input);
  const parsedInput = JSON.parse(inputText);
  const hookInput = normalizeHookInput({ ...parsedInput });
  if (typeof hookInput.cwd === "string" && path.isAbsolute(hookInput.cwd)) {
    try {
      hookInput.cwd = await realpath(hookInput.cwd);
    } catch {
    }
  }
  let capture = await (adapter || createCodexHostAdapter()).capture({ hookInput, environment });
  let claudeCodeSessionDigest = null;
  if (
    !adapter
    && !capture.record
    // A Claude Code input that names no cwd, which Codex always names, is refused by the Codex adapter for its project root rather than its metadata.
    && (capture.reasonCode === HOST_FACT_REASON.HOST_METADATA_UNAVAILABLE || (capture.reasonCode === HOST_FACT_REASON.NO_PROJECT_ROOT && !Object.hasOwn(hookInput, "cwd")))
    && typeof environment.CLAUDE_PROJECT_DIR === "string"
    && environment.CLAUDE_PROJECT_DIR.trim()
    && !environment.CODEX_VERSION
    && !Object.hasOwn(hookInput, "turn_id")
    && !Object.hasOwn(hookInput, "subagent")
    && !hookInput.antigravity
  ) {
    capture = await createClaudeCodeHostAdapter().capture({ hookInput, environment });
    // A new Claude Code session has no transcript until its first model call, and the PreToolUse refresh
    // before each Prism tool call records the facts, so the key is announced before any record exists.
    if (typeof hookInput.session_id === "string" && hookInput.session_id.trim() && !hookInput.agent_id) {
      claudeCodeSessionDigest = createSessionCorrelationKey(hookInput.session_id);
    }
  }
  // A capture of the session's main agent that names a model notes it for the claims that agent takes; a sub-agent's input is refused above and records no capture.
  const model = capture.record?.host?.model ?? (hookInput.antigravity && typeof hookInput.model === "string" ? hookInput.model : null);
  let antigravitySubagent = false;
  if (hookInput.antigravity) {
    const { antigravityLinkDirectory, resolvePendingAntigravitySpawn } = await import("../server/workflow/call-agent.mjs");
    const link = await resolvePendingAntigravitySpawn({
      childConversationId: hookInput.conversationId,
      workspacePaths: hookInput.workspacePaths,
      directory: antigravityLinkDirectory({ ...process.env, ...environment })
    }).catch(() => null);
    antigravitySubagent = link?.isSubagent === true;
  }
  if (model && !hookInput.agent_id && !antigravitySubagent && typeof hookInput.session_id === "string" && hookInput.session_id.trim()) {
    await writeAgentModel({ holder: holderOf(hookInput.session_id), model, directory: agentModelDirectory({ ...process.env, ...environment }) }).catch(() => {});
  }
  // A Codex hook input that the Codex adapter captured notes its session, so a call whose metadata names that session records the harness codex.
  if (capture.record?.host?.harness === "codex-cli" && typeof hookInput.session_id === "string") {
    await writeCodexSession({ holder: holderOf(hookInput.session_id), directory: codexSessionDirectory({ ...process.env, ...environment }) }).catch(() => {});
  }
  const dataDirectory = environment.PLUGIN_DATA || environment.CLAUDE_PLUGIN_DATA;
  const hookEventName = typeof hookInput.hook_event_name === "string" ? hookInput.hook_event_name : null;
  let hookOutput = null;
  if (dataDirectory && (capture.record || claudeCodeSessionDigest)) {
    if (capture.record) await writeHostSessionFacts(capture.record, { dataDirectory });
    const sessionDigest = capture.record?.sessionDigest ?? claudeCodeSessionDigest;
    if (CONTEXT_EVENTS.has(hookEventName)) {
      hookOutput = {
        hookSpecificOutput: {
          hookEventName,
          additionalContext: `Prism session correlation key: ${sessionDigest}. Prism plugin data directory: ${dataDirectory}. Pass both exact values to Prism active-session capacity and consumption tools.`
        }
      };
    }
  }
  let cliHint: string | null = null;
  if (hookEventName === "SessionStart" && !hookInput.agent_id && !antigravitySubagent && !hookInput.subagent) {
    const prismCommand = pluginPath("dist", "server", "bin", "prism");
    const isCodex = capture.record?.host?.harness === "codex-cli" || Boolean(environment.CODEX_VERSION || environment.CODEX_THREAD_ID);
    if (!isCodex) {
      cliHint = hookInput.antigravity
        ? `Prism workflow tools run as CLI commands via ${prismCommand} (use MCP for wait_for_user_gate and verify_slice): run "${prismCommand} tools" to list tools, "${prismCommand} help <tool> [--field <path>] [--op <name>]" for parameters, and chain multiple calls in one shell script or "${prismCommand} batch".`
        : `Prism workflow tools run as CLI commands via prism (or ${prismCommand}; use MCP for wait_for_user_gate and verify_slice): run "prism tools" to list tools, "prism help <tool> [--field <path>] [--op <name>]" for parameters, and chain multiple Prism calls in one shell script or "prism batch".`;
    }
  }
  return { ...capture, hookOutput, cliHint };
}

// A session served apart from the personal server learns it once, at its start, as its own line of the context this hook adds, and so
// does a session of another plugin release than the personal server's, whose sentence is the last line.
function withStartLines(hookOutput: any, event: unknown, cliHint: string | null = null) {
  const lines = event === "SessionStart" ? [...(cliHint ? [cliHint] : []), ...apartLines(), ...(releaseNotice ? [releaseNotice] : [])] : [];
  if (!lines.length) return hookOutput;
  const added = hookOutput?.hookSpecificOutput?.additionalContext;
  return { ...hookOutput, hookSpecificOutput: { ...hookOutput?.hookSpecificOutput, hookEventName: "SessionStart", additionalContext: [...(added ? [added] : []), ...lines].join("\n") } };
}

// What the hook writes for one input, returned rather than written, so a run of an event's hooks in one process can join their answers.
export async function hookText(input: NodeJS.ReadableStream) {
  const written: string[] = [];
  let event: unknown = null;
  let hookOutput = null;
  let cliHint: string | null = null;
  try {
    const text = await readHookInput(input);
    try { event = normalizeHookInput(JSON.parse(text))?.hook_event_name; } catch {}
    const captured = await recordSessionFacts({ input: Readable.from([text]) });
    hookOutput = captured.hookOutput;
    cliHint = captured.cliHint ?? null;
  } catch {
  }
  const output = withStartLines(hookOutput, event, cliHint);
  if (output) written.push(`${JSON.stringify(output)}\n`);
  return written.join("");
}

async function main(input: NodeJS.ReadableStream) {
  const text = await hookText(input);
  if (text) process.stdout.write(text);
}

const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] && modulePath === path.resolve(process.argv[1])) {
  await runHookCommand("record-session-facts", main, hookText);
}
