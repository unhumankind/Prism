// Generated from src/hooks/record-session-facts.mts by scripts/native-build/compile.mjs.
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
const CONTEXT_EVENTS = /* @__PURE__ */ new Set(["SessionStart", "UserPromptSubmit"]);
async function readHookInput(input = process.stdin) {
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
async function recordSessionFacts({
  input = process.stdin,
  environment = process.env,
  adapter = null
} = {}) {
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
  if (!adapter && !capture.record && (capture.reasonCode === HOST_FACT_REASON.HOST_METADATA_UNAVAILABLE || capture.reasonCode === HOST_FACT_REASON.NO_PROJECT_ROOT && !Object.hasOwn(hookInput, "cwd")) && typeof environment.CLAUDE_PROJECT_DIR === "string" && environment.CLAUDE_PROJECT_DIR.trim() && !environment.CODEX_VERSION && !Object.hasOwn(hookInput, "turn_id") && !Object.hasOwn(hookInput, "subagent") && !hookInput.antigravity) {
    capture = await createClaudeCodeHostAdapter().capture({ hookInput, environment });
    if (typeof hookInput.session_id === "string" && hookInput.session_id.trim() && !hookInput.agent_id) {
      claudeCodeSessionDigest = createSessionCorrelationKey(hookInput.session_id);
    }
  }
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
    await writeAgentModel({ holder: holderOf(hookInput.session_id), model, directory: agentModelDirectory({ ...process.env, ...environment }) }).catch(() => {
    });
  }
  if (capture.record?.host?.harness === "codex-cli" && typeof hookInput.session_id === "string") {
    await writeCodexSession({ holder: holderOf(hookInput.session_id), directory: codexSessionDirectory({ ...process.env, ...environment }) }).catch(() => {
    });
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
  let cliHint = null;
  if (hookEventName === "SessionStart" && !hookInput.agent_id && !antigravitySubagent && !hookInput.subagent) {
    const prismCommand = pluginPath("dist", "server", "bin", "prism");
    const isCodex = capture.record?.host?.harness === "codex-cli" || Boolean(environment.CODEX_VERSION || environment.CODEX_THREAD_ID);
    if (!isCodex) {
      cliHint = hookInput.antigravity ? `Prism workflow tools run as CLI commands via ${prismCommand} (use MCP for wait_for_user_gate and verify_slice): run "${prismCommand} tools" to list tools, "${prismCommand} help <tool> [--field <path>] [--op <name>]" for parameters, and chain multiple calls in one shell script or "${prismCommand} batch".` : `Prism workflow tools run as CLI commands via prism (or ${prismCommand}; use MCP for wait_for_user_gate and verify_slice): run "prism tools" to list tools, "prism help <tool> [--field <path>] [--op <name>]" for parameters, and chain multiple Prism calls in one shell script or "prism batch".`;
    }
  }
  return { ...capture, hookOutput, cliHint };
}
function withStartLines(hookOutput, event, cliHint = null) {
  const lines = event === "SessionStart" ? [...cliHint ? [cliHint] : [], ...apartLines(), ...releaseNotice ? [releaseNotice] : []] : [];
  if (!lines.length) return hookOutput;
  const added = hookOutput?.hookSpecificOutput?.additionalContext;
  return { ...hookOutput, hookSpecificOutput: { ...hookOutput?.hookSpecificOutput, hookEventName: "SessionStart", additionalContext: [...added ? [added] : [], ...lines].join("\n") } };
}
async function hookText(input) {
  const written = [];
  let event = null;
  let hookOutput = null;
  let cliHint = null;
  try {
    const text = await readHookInput(input);
    try {
      event = normalizeHookInput(JSON.parse(text))?.hook_event_name;
    } catch {
    }
    const captured = await recordSessionFacts({ input: Readable.from([text]) });
    hookOutput = captured.hookOutput;
    cliHint = captured.cliHint ?? null;
  } catch {
  }
  const output = withStartLines(hookOutput, event, cliHint);
  if (output) written.push(`${JSON.stringify(output)}
`);
  return written.join("");
}
async function main(input) {
  const text = await hookText(input);
  if (text) process.stdout.write(text);
}
const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] && modulePath === path.resolve(process.argv[1])) {
  await runHookCommand("record-session-facts", main, hookText);
}
export {
  hookText,
  recordSessionFacts
};
