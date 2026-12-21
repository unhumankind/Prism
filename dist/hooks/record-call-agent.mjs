// Generated from src/hooks/record-call-agent.mts by scripts/native-build/compile.mjs.
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  antigravityLinkDirectory,
  extractSpawnedSubagentIdsFromTranscript,
  issueAntigravityCallTicket,
  recordAntigravityLink,
  recordCallAgent,
  recordPendingAntigravitySpawn,
  resolvePendingAntigravitySpawn,
  unwrapAntigravityPrismTool
} from "../server/workflow/call-agent.mjs";
import { isPrismShellCommand, recordActiveCliCall } from "../server/workflow/cli-call-context.mjs";
import { sessionHolder } from "../server/workflow/slice-claims.mjs";
import { normalizeHookInput, runHookCommand } from "../server/hook-relay.mjs";
const MAX_HOOK_INPUT_BYTES = 4 * 1024 * 1024;
const SHELL_TOOLS = /* @__PURE__ */ new Set(["Bash", "bash", "shell", "exec_command", "exec", "run_command"]);
function shellCommandOf(toolInput) {
  if (!toolInput || typeof toolInput !== "object" || Array.isArray(toolInput)) return null;
  const input = toolInput;
  for (const key of ["command", "CommandLine", "cmd"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}
async function readHookInput(input) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    const value = Buffer.from(chunk);
    size += value.byteLength;
    if (size > MAX_HOOK_INPUT_BYTES) throw new Error("The hook input is too large.");
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
async function recordCallAgentHook({ input = process.stdin, directory, linkDirectory, cliCallDirectory } = {}) {
  const hookInput = normalizeHookInput(JSON.parse(await readHookInput(input)));
  if (hookInput.antigravity) {
    if (hookInput.hook_event_name === "PreToolUse") {
      if (hookInput.tool_name === "run_command") {
        const command = shellCommandOf(hookInput.tool_input);
        if (!isPrismShellCommand(command)) return false;
        const convId = typeof hookInput.conversationId === "string" ? hookInput.conversationId.trim() : "";
        const link = convId ? await resolvePendingAntigravitySpawn({
          childConversationId: convId,
          workspacePaths: hookInput.workspacePaths,
          directory: linkDirectory ?? antigravityLinkDirectory()
        }).catch(() => null) : null;
        const rootConversationId = link?.rootConversationId || convId || null;
        const isSubagent = link ? link.isSubagent === true : Boolean(rootConversationId && convId && rootConversationId !== convId);
        return recordActiveCliCall({
          toolUseId: hookInput.tool_use_id,
          sessionId: rootConversationId ?? hookInput.session_id,
          conversationId: convId || null,
          rootConversationId,
          isSubagent,
          harness: "antigravity",
          modelName: hookInput.model,
          cwd: hookInput.cwd,
          ...cliCallDirectory ? { directory: cliCallDirectory } : {}
        });
      }
      const unwrapped = unwrapAntigravityPrismTool(hookInput.tool_name, hookInput.tool_input);
      if (!unwrapped) return false;
      const issued = await issueAntigravityCallTicket({
        conversationId: hookInput.conversationId,
        toolName: unwrapped.toolName,
        args: unwrapped.args,
        modelName: hookInput.model,
        cwd: hookInput.cwd,
        workspacePaths: hookInput.workspacePaths,
        ...directory ? { callDirectory: directory } : {},
        ...linkDirectory ? { linkDirectory } : {}
      });
      return Boolean(issued);
    }
    if (hookInput.hook_event_name === "PostToolUse" && hookInput.tool_name === "invoke_subagent") {
      const parentId = typeof hookInput.conversationId === "string" ? hookInput.conversationId.trim() : "";
      if (!parentId) return false;
      const spawned = (await extractSpawnedSubagentIdsFromTranscript(hookInput.transcript_path, hookInput.tool_use_id)).filter((id) => id && id !== parentId);
      if (spawned.length) {
        for (const childId of spawned) {
          await recordAntigravityLink({
            childConversationId: childId,
            parentConversationId: parentId,
            ...linkDirectory ? { directory: linkDirectory } : {}
          });
        }
        return true;
      }
      return recordPendingAntigravitySpawn({
        parentConversationId: parentId,
        workspacePaths: hookInput.workspacePaths,
        ...linkDirectory ? { directory: linkDirectory } : {}
      });
    }
    return false;
  }
  if (hookInput.hook_event_name && hookInput.hook_event_name !== "PreToolUse") return false;
  if (SHELL_TOOLS.has(hookInput.tool_name)) {
    const command = shellCommandOf(hookInput.tool_input);
    if (!isPrismShellCommand(command)) return false;
    const isCodex = Boolean(hookInput.codex) || Boolean(process.env.CODEX_THREAD_ID) || hookInput.tool_name === "exec_command" && !process.env.CLAUDE_CODE_SESSION_ID && !process.env.CLAUDECODE || typeof hookInput.transcript_path === "string" && hookInput.transcript_path.includes(".codex");
    const harness = isCodex ? "codex" : "claude-code";
    const recordedCli = await recordActiveCliCall({
      toolUseId: hookInput.tool_use_id,
      sessionId: hookInput.session_id,
      agentId: hookInput.agent_id,
      threadId: hookInput.thread_id,
      isSubagent: Boolean(hookInput.agent_id || hookInput.subagent),
      harness,
      modelName: hookInput.model,
      cwd: hookInput.cwd,
      ...cliCallDirectory ? { directory: cliCallDirectory } : {}
    });
    if (harness === "claude-code") {
      const session2 = sessionHolder({ CLAUDE_CODE_SESSION_ID: hookInput.session_id });
      if (session2) {
        await recordCallAgent({ session: session2, toolUseId: hookInput.tool_use_id, agentId: hookInput.agent_id, ...directory ? { directory } : {} });
      }
    }
    return recordedCli;
  }
  const session = sessionHolder({ CLAUDE_CODE_SESSION_ID: hookInput.session_id });
  if (!session) return false;
  return recordCallAgent({ session, toolUseId: hookInput.tool_use_id, agentId: hookInput.agent_id, ...directory ? { directory } : {} });
}
async function hookText(input) {
  const written = [];
  try {
    await recordCallAgentHook({ input });
  } catch {
  }
  return written.join("");
}
async function main(input) {
  const text = await hookText(input);
  if (text) process.stdout.write(text);
}
const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] && modulePath === path.resolve(process.argv[1])) {
  await runHookCommand("record-call-agent", main, hookText);
}
export {
  hookText,
  recordCallAgentHook
};
