import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

async function json(relativePath) {
  return JSON.parse(await readFile(new URL(`../../${relativePath}`, import.meta.url), "utf8"));
}

test("uses host-specific portable MCP launch paths", async () => {
  const claudeManifest = await json(".claude-plugin/plugin.json");
  const claudeMcp = await json(".claude-mcp.json");
  const codexManifest = await json(".codex-plugin/plugin.json");
  const codexMcp = await json(".codex-mcp.json");

  assert.equal(claudeManifest.mcpServers, "./.claude-mcp.json");
  assert.deepEqual(claudeMcp.mcpServers["prism-review"], {
    command: "node",
    args: ["${CLAUDE_PLUGIN_ROOT}/dist/server/mcp.mjs"],
    // Its own tool timeout overrides a short MCP_TOOL_TIMEOUT, such as a cloud session's, so a gate wait reaches the background handoff.
    timeout: 100000000,
    env: { NODE_USE_ENV_PROXY: "1", PRISM_TOOL_TIMEOUT_MS: "100000000" }
  });
  assert.equal(codexManifest.mcpServers, "./.codex-mcp.json");
  assert.deepEqual(codexMcp.mcpServers["prism-review"], {
    // Windows cannot run a script by its #! line, so Codex starts the launcher through Node on every platform.
    command: "node",
    args: ["./dist/server/mcp.mjs"],
    cwd: ".",
    env: { NODE_USE_ENV_PROXY: "1" },
    // Codex passes a plugin's MCP server only basic variables, so the app folder settings, the launch, and a migration run's scope must be forwarded by name.
    env_vars: ["PRISM_REVIEW_APP_DIR", "XDG_STATE_HOME", "LOCALAPPDATA", "PRISM_LAUNCH", "PRISM_MIGRATION_RUN", "PRISM_MIGRATION_PROJECT"]
  });
});

test("keeps the plugin MCP definition out of project MCP config", async () => {
  await assert.rejects(access(new URL("../../.mcp.json", import.meta.url)), { code: "ENOENT" });
});

test("describes frozen-contract design in both host manifests", async () => {
  const claudeManifest = await json(".claude-plugin/plugin.json");
  const codexManifest = await json(".codex-plugin/plugin.json");

  assert.match(claudeManifest.description, /frozen contract/);
  assert.match(codexManifest.description, /frozen contracts/);
  assert.doesNotMatch(`${claudeManifest.description} ${codexManifest.description}`, /design audit/i);
  assert.ok(codexManifest.interface.capabilities.includes("Frozen acceptance tests"));
  assert.ok(codexManifest.interface.defaultPrompt.some((prompt) => /failing acceptance tests/i.test(prompt)));
});

test("packages compatible capacity and trace hooks at the default plugin path", async () => {
  const hookManifest = await json("hooks/hooks.json");
  const traceBehaviorRegistry = await json("dist/server/session/session-trace-behavior-registry.json");
  const entries = (event) => hookManifest.hooks[event].flatMap((group) => group.hooks.map((hook) => ({ ...hook, matcher: group.matcher })));
  // The hooks that the event runs, in order, each with the entry that runs it: an entry of run-hooks runs each hook it names in one process.
  const GROUP = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/dist\/hooks\/run-hooks\.mjs"((?: [a-z-]+)+)$/;
  const SINGLE = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/dist\/hooks\/([a-z-]+)\.mjs"$/;
  const hooksOf = (event) => entries(event).flatMap((entry) => {
    const group = GROUP.exec(entry.command);
    if (group) return group[1].trim().split(" ").map((name) => ({ name, entry }));
    const single = SINGLE.exec(entry.command);
    assert.ok(single, entry.command);
    return [{ name: single[1], entry }];
  });
  const names = (event) => hooksOf(event).map((hook) => hook.name);
  const entryOf = (event, name, matcher) => hooksOf(event).find((hook) => hook.name === name && hook.entry.matcher === matcher)?.entry;

  // Each event whose hooks the host would start at once runs them as one command, so a slow machine starts one Node process for the event.
  assert.deepEqual(names("SessionStart"), ["record-session-facts", "record-session-trace", "deliver-gate-answers", "keep-orchestrator-role", "withdraw-launch-questions", "offer-prism"]);
  assert.deepEqual(names("UserPromptSubmit"), ["record-session-facts", "deliver-gate-answers", "keep-orchestrator-role", "keep-release-current"]);
  assert.deepEqual(entries("SessionStart").length, 1);
  assert.deepEqual(entries("UserPromptSubmit").length, 1);
  assert.ok(names("PreToolUse").indexOf("record-session-facts") < names("PreToolUse").indexOf("record-session-trace"));
  assert.deepEqual(entryOf("PreToolUse", "record-session-facts"), entryOf("PreToolUse", "record-session-trace"));
  // A tool call's fact hook reads Codex's settings within 4 s, so its budget leaves a slow runner's Node start and transcript read room on top.
  assert.equal(entryOf("PreToolUse", "record-session-facts").timeout, 10);
  // A command's context limit holds each of its hooks' contexts: the facts hook's (1500 at a session's start, which may also say that it runs
  // apart from the personal server and how to repair its state folder, else 512), the answers hook's 4000, and the offer hook's 1500.
  assert.equal(entryOf("SessionStart", "offer-prism").additionalContextLimit, 1500 + 4000 + 1500);
  assert.equal(entryOf("UserPromptSubmit", "deliver-gate-answers").additionalContextLimit, 512 + 4000);
  // A session-start hook waits up to 10 seconds for a personal server start under way, so its host time limit leaves Node's start and the hook's run room on top.
  assert.deepEqual([...new Set(entries("SessionStart").map((hook) => hook.timeout))], [15]);
  assert.equal(entryOf("UserPromptSubmit", "deliver-gate-answers").timeout, 5);
  assert.deepEqual(hookManifest.hooks.Stop.flatMap((group) => group.hooks), [{ type: "command", command: "node \"${CLAUDE_PLUGIN_ROOT}/dist/hooks/wait-for-gate-answers.mjs\"", statusMessage: "Prism: waiting for answers to open questions", timeout: 3600 }, { type: "command", command: "node \"${CLAUDE_PLUGIN_ROOT}/dist/hooks/keep-runs-to-a-result.mjs\"", statusMessage: "Prism: checking that the launched run has a result", timeout: 10 }]);
  // Codex continues a sub-agent's deferred gate wait from SubagentStop, as it continues the root agent's from Stop.
  assert.deepEqual(hookManifest.hooks.SubagentStop.flatMap((group) => group.hooks)[0], { type: "command", command: "node \"${CLAUDE_PLUGIN_ROOT}/dist/hooks/wait-for-gate-answers.mjs\"", statusMessage: "Prism: waiting for answers to open questions", timeout: 3600 });
  // Each hook carries a short name of what it does, which Claude Code and Codex show instead of its command line.
  for (const hook of Object.values(hookManifest.hooks).flat().flatMap((group) => group.hooks)) assert.match(hook.statusMessage ?? "", /^Prism: [a-z]/, hook.command);
  for (const event of ["SessionStart", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PreCompact", "SubagentStart", "SubagentStop", "SessionEnd"]) {
    assert.ok(names(event).includes("record-session-trace"), event);
  }
  for (const event of ["SessionStart", "UserPromptSubmit", "SessionEnd"]) {
    assert.ok(names(event).includes("keep-orchestrator-role"), event);
  }
  assert.deepEqual(hooksOf("PreToolUse").filter((hook) => hook.name === "keep-orchestrator-role").map((hook) => hook.entry.matcher), ["Skill"]);
  // The host question tools of Claude Code and Codex are refused while the asking session has an unanswered Prism gate.
  assert.deepEqual(hooksOf("PreToolUse").filter((hook) => hook.name === "keep-questions-in-gates").map((hook) => hook.entry.matcher), ["^(AskUserQuestion|request_user_input)$"]);
  // Codex clamps a SessionEnd hook to 3 seconds and warns about any longer timeout.
  assert.deepEqual(entries("SessionEnd").map((hook) => hook.timeout), [3]);
  // Only the hooks that run-hooks knows are grouped, so a hook named in a group is never skipped.
  const known = (await readFile(new URL("../../src/hooks/run-hooks.mts", import.meta.url), "utf8")).match(/new Set\(\[([^\]]*)\]\)/)[1].match(/"[a-z-]+"/g).map((name) => JSON.parse(name));
  for (const event of Object.keys(hookManifest.hooks)) {
    for (const entry of entries(event)) {
      const group = GROUP.exec(entry.command);
      if (group) for (const name of group[1].trim().split(" ")) assert.ok(known.includes(name), `${event} ${name}`);
    }
  }
  assert.equal(Object.hasOwn(hookManifest.hooks, "PostModelSwitch"), false);
  assert.equal(Object.hasOwn(hookManifest.hooks, "PostCompact"), false);
  assert.deepEqual(traceBehaviorRegistry.profiles.map((profile) => profile.match.harnessVersion), [
    "0.147.0",
    "0.163.0",
    "0.155.0-alpha.9.2"
  ]);
});
