import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { removeLast } from "./fixtures/teardown.mjs";
import { pluginCopy } from "./fixtures/plugin-release.mjs";
import { PLATFORMS } from "../../scripts/native-build/published-manifest.mjs";
import { buildPackage, PACKAGE_ENTRIES } from "../../scripts/release-package.mjs";
import { writeDevMarketplace } from "../../scripts/dev-marketplace.mjs";

async function json(relativePath) {
  return JSON.parse(await readFile(new URL(`../../${relativePath}`, import.meta.url), "utf8"));
}

test("exposes hybrid CLI and MCP entry points with wait/verify scoped on Claude and Antigravity and full MCP on Codex", async () => {
  const claudeManifest = await json(".claude-plugin/plugin.json");
  const codexManifest = await json(".codex-plugin/plugin.json");
  const claudeMcp = await json(".claude-mcp.json");
  const codexMcp = await json(".codex-mcp.json");
  const antigravityMcp = await json("mcp_config.json");

  assert.equal(claudeManifest.mcpServers, "./.claude-mcp.json");
  assert.equal(codexManifest.mcpServers, "./.codex-mcp.json");
  assert.equal(claudeMcp.mcpServers["prism-review"].env.PRISM_MCP_TOOLS, "wait_for_user_gate,verify_slice");
  assert.equal(Object.hasOwn(codexMcp.mcpServers["prism-review"].env ?? {}, "PRISM_MCP_TOOLS"), false);
  assert.ok(Array.isArray(codexMcp.mcpServers["prism-review"].env_vars));
  assert.ok(codexMcp.mcpServers["prism-review"].env_vars.includes("PRISM_LAUNCH"));
  assert.equal(antigravityMcp.mcpServers["prism-review"].env.PRISM_MCP_TOOLS, "wait_for_user_gate,verify_slice");
  assert.equal(antigravityMcp.mcpServers["prism-review"].tools.wait_for_user_gate.background, "always");
  assert.ok(PACKAGE_ENTRIES.includes(".claude-mcp.json"));
  assert.ok(PACKAGE_ENTRIES.includes(".codex-mcp.json"));
  assert.ok(PACKAGE_ENTRIES.includes("mcp_config.json"));

  await access(new URL("../../dist/server/cli.mjs", import.meta.url));
  await access(new URL("../../dist/server/bin/prism.cmd", import.meta.url));
  const prismStat = await stat(new URL("../../dist/server/bin/prism", import.meta.url));
  if (process.platform !== "win32") {
    assert.ok((prismStat.mode & 0o111) !== 0, "dist/server/bin/prism must be executable");
  }
});

test("keeps the plugin MCP definition out of project MCP config", async () => {
  await assert.rejects(access(new URL("../../.mcp.json", import.meta.url)), { code: "ENOENT" });
  await assert.rejects(access(new URL("../../bin", import.meta.url)), { code: "ENOENT" });
  assert.deepEqual((await readdir(new URL("../../.claude-plugin", import.meta.url))).sort(), ["icon.png", "marketplace.json", "plugin.json"]);
  assert.deepEqual((await readdir(new URL("../../.antigravity-plugin", import.meta.url))).sort(), ["plugin.json"]);
});

test("gives Claude's plugin directory the shared icon and a privacy policy", async () => {
  const claudeManifest = await json(".claude-plugin/plugin.json");
  assert.equal(claudeManifest.icon, "./.claude-plugin/icon.png");
  assert.deepEqual(await readFile(new URL("../../.claude-plugin/icon.png", import.meta.url)), await readFile(new URL("../../assets/icon.png", import.meta.url)));
  assert.equal(claudeManifest.privacyPolicyUrl, "https://github.com/unhumankind/Prism/blob/main/PRIVACY.md");
  await access(new URL("../../PRIVACY.md", import.meta.url));
});

test("describes frozen-contract design in all host manifests", async () => {
  const claudeManifest = await json(".claude-plugin/plugin.json");
  const codexManifest = await json(".codex-plugin/plugin.json");
  const antigravityManifest = await json(".antigravity-plugin/plugin.json");

  assert.match(claudeManifest.description, /frozen contract/);
  assert.match(codexManifest.description, /frozen contracts/);
  assert.match(antigravityManifest.description, /frozen contract/);
  assert.doesNotMatch(`${claudeManifest.description} ${codexManifest.description} ${antigravityManifest.description}`, /design audit/i);
  assert.ok(codexManifest.interface.capabilities.includes("Frozen acceptance tests"));
  assert.ok(codexManifest.interface.defaultPrompt.some((prompt) => /failing acceptance tests/i.test(prompt)));
  assert.ok(antigravityManifest.suggestedPrompts.some((prompt) => /failing acceptance tests/i.test(prompt)));
});

test("declares a valid Antigravity plugin manifest in version lockstep with Claude and Codex", async () => {
  const claudeManifest = await json(".claude-plugin/plugin.json");
  const codexManifest = await json(".codex-plugin/plugin.json");
  const antigravityManifest = await json(".antigravity-plugin/plugin.json");
  const claudeMarketplace = await json(".claude-plugin/marketplace.json");
  const codexMarketplace = await json(".agents/plugins/marketplace.json");
  const releasePlease = await json("release-please-config.json");

  assert.match(antigravityManifest.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);
  assert.equal(antigravityManifest.version, claudeManifest.version);
  assert.equal(codexManifest.version, claudeManifest.version);

  for (const marketplace of [claudeMarketplace, codexMarketplace]) {
    assert.equal(Object.hasOwn(marketplace, "version"), false);
    assert.equal(marketplace.plugins.some((entry) => Object.hasOwn(entry, "version")), false);
  }

  const allowedKeys = new Set([
    "$schema", "name", "displayName", "version", "description", "logo",
    "author", "homepage", "repository", "license", "keywords", "suggestedPrompts"
  ]);
  for (const key of Object.keys(antigravityManifest)) {
    assert.ok(allowedKeys.has(key), `unrecognized key in .antigravity-plugin/plugin.json: ${key}`);
  }
  assert.equal(antigravityManifest.$schema, "https://antigravity.google/schemas/v1/plugin.json");
  assert.equal(antigravityManifest.name, "prism");
  assert.equal(antigravityManifest.displayName, "Prism");
  assert.equal(antigravityManifest.license, "Apache-2.0");
  assert.equal(antigravityManifest.logo, "./assets/icon.png");
  assert.equal((await stat(new URL(`../../${antigravityManifest.logo}`, import.meta.url))).isFile(), true);
  assert.equal(typeof antigravityManifest.author?.name, "string");
  assert.ok(antigravityManifest.author.name.trim().length > 0);
  assert.ok(antigravityManifest.author.url.startsWith("https://"));
  assert.ok(antigravityManifest.homepage.startsWith("https://"));
  assert.ok(antigravityManifest.repository.startsWith("https://"));
  assert.ok(Array.isArray(antigravityManifest.keywords) && antigravityManifest.keywords.length > 0);
  assert.ok(antigravityManifest.keywords.every((entry) => typeof entry === "string" && entry.trim().length > 0));
  assert.ok(Array.isArray(antigravityManifest.suggestedPrompts) && antigravityManifest.suggestedPrompts.length > 0);
  assert.ok(antigravityManifest.suggestedPrompts.every((entry) => typeof entry === "string" && entry.trim().length > 0));

  const extraFiles = releasePlease.packages["."]["extra-files"];
  for (const manifestPath of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", ".antigravity-plugin/plugin.json"]) {
    assert.ok(
      extraFiles.some((entry) => entry.type === "json" && entry.path === manifestPath && entry.jsonpath === "$.version"),
      `release-please-config.json must track $.version in ${manifestPath}`
    );
  }
});

test("includes Antigravity manifest, MCP config, and hooks.json in release packages, dev marketplaces, and plugin copies", async (context) => {
  assert.ok(PACKAGE_ENTRIES.includes(".antigravity-plugin"));
  assert.ok(PACKAGE_ENTRIES.includes("mcp_config.json"));
  assert.ok(PACKAGE_ENTRIES.includes("hooks.json"));

  const scratch = await mkdtemp(path.join(os.tmpdir(), "prism-antigravity-pkg-"));
  removeLast(context, scratch);

  const checkout = path.join(scratch, "checkout");
  const write = async (file, content) => {
    await mkdir(path.dirname(path.join(checkout, file)), { recursive: true });
    await writeFile(path.join(checkout, file), content);
  };
  for (const file of [
    ".antigravity-plugin/plugin.json",
    "mcp_config.json",
    "hooks.json",
    ".claude-plugin/plugin.json",
    ".claude-plugin/marketplace.json",
    ".codex-plugin/plugin.json",
    ".agents/plugins/marketplace.json",
    "vendor/native-runtime/manifest.json"
  ]) {
    await write(file, await readFile(new URL(`../../${file}`, import.meta.url), "utf8"));
  }
  await write(".gitignore", "/dist/\n");
  await write("dist/server/mcp.mjs", "export {};\n");

  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: checkout, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "init");

  const metadata = path.join(scratch, "metadata");
  await mkdir(metadata, { recursive: true });
  for (const platform of PLATFORMS) {
    await writeFile(path.join(metadata, `${platform}.json`), JSON.stringify({
      [platform]: {
        url: `https://github.com/example/prism/releases/download/v1.2.3/prism-native-${platform}.tar.gz`,
        bytes: 10,
        sha256: "a".repeat(64),
        unpackedBytes: 20
      }
    }));
  }

  const pkgOut = path.join(scratch, "package");
  await buildPackage({ checkout, out: pkgOut, repository: "example/prism", tag: "v1.2.3", metadata });
  const repoManifest = await json(".antigravity-plugin/plugin.json");
  const repoMcp = await json("mcp_config.json");
  const repoHooks = await json("hooks.json");
  assert.deepEqual(JSON.parse(await readFile(path.join(pkgOut, ".antigravity-plugin/plugin.json"), "utf8")), repoManifest);
  assert.deepEqual(JSON.parse(await readFile(path.join(pkgOut, "mcp_config.json"), "utf8")), repoMcp);
  assert.deepEqual(JSON.parse(await readFile(path.join(pkgOut, "hooks.json"), "utf8")), repoHooks);
  await assert.rejects(access(path.join(pkgOut, ".mcp.json")), { code: "ENOENT" });
  await assert.rejects(access(path.join(pkgOut, "bin")), { code: "ENOENT" });

  const devMarketplace = await writeDevMarketplace(path.join(scratch, "dev-marketplace"), checkout);
  assert.deepEqual(JSON.parse(await readFile(path.join(devMarketplace, "prism/.antigravity-plugin/plugin.json"), "utf8")), repoManifest);
  assert.deepEqual(JSON.parse(await readFile(path.join(devMarketplace, "prism/mcp_config.json"), "utf8")), repoMcp);
  assert.deepEqual(JSON.parse(await readFile(path.join(devMarketplace, "prism/hooks.json"), "utf8")), repoHooks);

  const copied = await pluginCopy(context, "9.9.9");
  assert.equal(JSON.parse(await readFile(path.join(copied, ".antigravity-plugin/plugin.json"), "utf8")).version, "9.9.9");
  assert.deepEqual(JSON.parse(await readFile(path.join(copied, "mcp_config.json"), "utf8")), repoMcp);
  assert.deepEqual(JSON.parse(await readFile(path.join(copied, "hooks.json"), "utf8")), repoHooks);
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
  assert.deepEqual(names("UserPromptSubmit"), ["record-session-facts", "deliver-gate-answers", "keep-orchestrator-role"]);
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
  const agentMatchers = hooksOf("PreToolUse").filter((hook) => hook.name === "record-call-agent").map((hook) => hook.entry.matcher);
  assert.equal(agentMatchers.length, 1);
  assert.match(agentMatchers[0], /\bBash\b/);
  assert.match(agentMatchers[0], /\bexec_command\b/);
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

test("packages valid native Antigravity hooks.json at plugin root", async () => {
  const manifest = await json("hooks.json");
  assert.deepEqual(Object.keys(manifest), ["prism"]);
  const prism = manifest.prism;
  assert.deepEqual(Object.keys(prism).sort(), ["PostToolUse", "PreInvocation", "PreToolUse", "SessionStart", "Stop"]);
  const flatEvents = ["SessionStart", "PreInvocation", "Stop"];
  const groupedEvents = ["PreToolUse", "PostToolUse"];
  const knownRunHooks = new Set(
    (await readFile(new URL("../../src/hooks/run-hooks.mts", import.meta.url), "utf8"))
      .match(/new Set\(\[([^\]]*)\]\)/)[1]
      .match(/"[a-z-]+"/g)
      .map((name) => JSON.parse(name))
  );
  const checkHandler = async (handler, event) => {
    for (const key of Object.keys(handler)) assert.ok(["type", "command", "timeout"].includes(key), `${event}: unexpected ${key}`);
    assert.equal(handler.type, "command");
    assert.equal(Object.hasOwn(handler, "statusMessage"), false);
    assert.equal(Object.hasOwn(handler, "additionalContextLimit"), false);
    const group = /^node \.\/dist\/hooks\/run-hooks\.mjs((?: [a-z-]+)+)$/.exec(handler.command);
    if (group) {
      for (const hook of group[1].trim().split(" ")) assert.ok(knownRunHooks.has(hook), `${event}: unknown ${hook}`);
      await access(new URL("../../src/hooks/run-hooks.mts", import.meta.url));
      return;
    }
    const single = /^node \.\/dist\/hooks\/([a-z-]+)\.mjs$/.exec(handler.command);
    assert.ok(single, `${event}: command must use relative ./dist/hooks/... path: ${handler.command}`);
    await access(new URL(`../../src/hooks/${single[1]}.mts`, import.meta.url));
  };
  for (const event of flatEvents) {
    assert.ok(Array.isArray(prism[event]) && prism[event].length > 0, event);
    for (const handler of prism[event]) await checkHandler(handler, event);
  }
  for (const event of groupedEvents) {
    assert.ok(Array.isArray(prism[event]) && prism[event].length > 0, event);
    for (const group of prism[event]) {
      assert.deepEqual(Object.keys(group).sort(), ["hooks", "matcher"]);
      assert.equal(typeof group.matcher, "string");
      assert.doesNotThrow(() => new RegExp(group.matcher), `${event}: invalid regex matcher ${group.matcher}`);
      assert.ok(Array.isArray(group.hooks) && group.hooks.length > 0);
      for (const handler of group.hooks) await checkHandler(handler, event);
    }
  }
});
