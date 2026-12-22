import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { git, isolateGit, ok, refused, server, workspace } from "./fixtures/workspace-artifacts.mjs";

// Requirements: docs/requirements/project-settings.md §1, §2, §17.
// Contract: docs/plans/workspace-management/slice.md clauses 1 to 8, 10 to 12, and 16; each test names the clauses it checks at the start of its title.
// A repository's configuration can be YAML with a schema, read beside the Markdown file, and agents read every setting through get_project_settings.

await isolateGit();

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CODEX_LAUNCHER = path.join(ROOT, "dist/server/mcp.mjs");
const NATIVE_MANIFEST = fileURLToPath(new URL("./fixtures/native-manifest-unavailable.json", import.meta.url));
const revision = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

const KEYS = [
  "repository", "store", "storeSync",
  "paths.requirements", "paths.adrs", "paths.plans", "paths.features", "paths.roadmap", "paths.glossary", "paths.userGuide", "paths.productStrategy",
  "stack.languages", "stack.testCommand", "stack.bddHarness", "stack.typecheck", "stack.lint",
  "repositoryIntelligence.codenibCommand", "verification", "components", "sharedPaths", "runtimeDependencies",
  "project.product.name", "project.product.description", "project.tracker.kind", "project.tracker.address", "project.tracker.labels",
  "project.commits.scopes", "project.commits.notes", "project.constraints", "project.runStatistics.collection"
];
const PROJECT_KEYS = KEYS.filter((key) => key.startsWith("project."));

const YAML_CONFIG = `# Prism configuration, written by hand.
schemaVersion: 1
repository: api
store: ../store
paths:
  plans: docs/plans
  productStrategy: docs/strategy.md
stack:
  languages: TypeScript
  testCommand: node check.mjs   # the whole suite
verification: |
  Run the API against the fixtures.
  Compare the responses with the recorded ones.
components:
  billing:
    folder: packages/billing
    testCommand: npm test
    dependsOn: [shared]
  shared:
    folder: packages/shared
sharedPaths: [package-lock.json]
interaction:
  reviewBrowser: external
notes:
  - section: Deployment
    text: Deploys go out on Tuesdays.
releaseTrain: weekly
`;

const MARKDOWN_CONFIG = `# Workflow config

## Paths
- Plans: docs/plans/
- Product strategy: docs/strategy.md

## Stack
- Languages: TypeScript
- Test command: node check.mjs
- Typecheck: n/a

## Verification
- Run the API against the fixtures.
- Compare the responses with the recorded ones.

## Workspace
- Store: ../store
- Repository: api

## Components
- billing: packages/billing
  - Test command: npm test
  - Depends on: shared
- shared: packages/shared
- Shared paths: package-lock.json

## Interaction
- Review browser: external
`;

/** A committed checkout named name beside the workspace's store, holding the given files under .prism/. */
async function checkout(machine, name, files) {
  const root = path.join(machine.parent, name);
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, "check.mjs"), "process.exit(0);\n");
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(root, ".prism", file), content);
  git(root, "init", "-q", "-b", "main");
  git(root, "remote", "add", "origin", `https://github.com/acme/${name}.git`);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "configure Prism");
  return realpath(root);
}

async function settingsOf(context, machine, root) {
  const prism = await server(context, machine, root);
  return { prism, answer: ok(await prism.call("get_project_settings", {})) };
}

const byKey = (answer) => Object.fromEntries(answer.settings.map((setting) => [setting.key, setting]));

test("clauses 1, 4, 10, 11: a YAML configuration is read with every setting in order, its value, where it is kept, and where the value came from", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", { "workflow.yaml": YAML_CONFIG });
  const { answer } = await settingsOf(context, machine, root);
  assert.equal(answer.format, "yaml");
  assert.equal(answer.file, ".prism/workflow.yaml");
  assert.equal(answer.branch, "main");
  assert.equal(answer.revision.repository, revision(YAML_CONFIG));
  assert.deepEqual(answer.settings.map((setting) => setting.key), KEYS);
  for (const setting of answer.settings) {
    assert.deepEqual(Object.keys(setting).sort(), ["description", "kept", "key", "label", "source", "value"], `${setting.key} has exactly its fields`);
    assert.equal(setting.kept, PROJECT_KEYS.includes(setting.key) ? "store" : "repository", `${setting.key} is kept where clause 4 says`);
  }
  const settings = byKey(answer);
  assert.equal(settings["stack.testCommand"].value, "node check.mjs", "a trailing comment is not part of the value");
  assert.equal(settings["stack.testCommand"].label, "Test command");
  assert.equal(settings["stack.testCommand"].source, "file");
  assert.equal(settings["stack.typecheck"].value, null);
  assert.equal(settings["stack.typecheck"].source, "default");
  assert.equal(settings["paths.requirements"].value, "docs/requirements", "an unset path has its default");
  assert.equal(settings["paths.productStrategy"].value, "docs/strategy.md");
  assert.equal(settings.repository.value, "api");
  assert.equal(settings.storeSync.value, "off", "a store named by a folder does not sync by default");
  assert.equal(settings.verification.value, "Run the API against the fixtures.\nCompare the responses with the recorded ones.");
  assert.deepEqual(settings.components.value, [
    { name: "billing", folder: "packages/billing", testCommand: "npm test" },
    { name: "shared", folder: "packages/shared", testCommand: null }
  ]);
  assert.deepEqual(settings.sharedPaths.value, ["package-lock.json"]);
  assert.equal(settings["project.runStatistics.collection"].value, "on", "run statistics default to on");
});

test("clauses 2, 12: notes and unknown top-level keys are kept and listed, and the schema is shipped and served", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", { "workflow.yaml": YAML_CONFIG });
  const { answer } = await settingsOf(context, machine, root);
  assert.deepEqual(answer.notes, [{ section: "Deployment", text: "Deploys go out on Tuesdays." }]);
  assert.deepEqual(answer.unknownKeys, ["releaseTrain"]);
  const shipped = JSON.parse(await readFile(path.join(ROOT, "dist/server/workflow/workflow-config.schema.json"), "utf8"));
  assert.equal(shipped.title, "Prism repository configuration");
  assert.equal(shipped.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(shipped.properties.schemaVersion.const, 1);
  assert.notEqual(shipped.additionalProperties, false, "keys the schema does not name are accepted");
  const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
  const review = await startReviewServer({ projectRoot: root, openBrowser: async () => true });
  context.after(() => review.close());
  const served = await fetch(`${review.baseUrl.replace(/\/$/, "")}/schemas/workflow-config.schema.json`);
  assert.equal(served.status, 200, "the schema needs no write session");
  assert.deepEqual(await served.json(), shipped);
});

test("clauses 4, 5, 17: a Markdown configuration is still read as before, with n/a as null, paths without a trailing slash, and text settings as written", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", { "workflow.md": MARKDOWN_CONFIG });
  const { answer } = await settingsOf(context, machine, root);
  assert.equal(answer.format, "markdown");
  assert.equal(answer.file, ".prism/workflow.md");
  assert.equal(answer.revision.repository, revision(MARKDOWN_CONFIG));
  const settings = byKey(answer);
  assert.equal(settings["paths.plans"].value, "docs/plans");
  assert.equal(settings["stack.typecheck"].value, null);
  assert.equal(settings["stack.testCommand"].value, "node check.mjs");
  assert.equal(settings.verification.value, "- Run the API against the fixtures.\n- Compare the responses with the recorded ones.");
  assert.equal(settings.verification.source, "file");
  assert.equal(settings.components.value.length, 2);
  assert.notEqual(answer.conversion, null, "a Markdown configuration is offered a conversion");
  assert.equal(answer.conversion.offered, true);
});

test("clause 5: with both files only the YAML file is read and the Markdown file is reported as ignored, and without either the defaults apply", async (context) => {
  const machine = await workspace(context);
  const both = await checkout(machine, "api", { "workflow.yaml": YAML_CONFIG, "workflow.md": MARKDOWN_CONFIG.replace("node check.mjs", "node other.mjs") });
  const { answer } = await settingsOf(context, machine, both);
  assert.equal(answer.format, "yaml");
  assert.equal(byKey(answer)["stack.testCommand"].value, "node check.mjs");
  assert.ok(answer.diagnostics.some((item) => item.code === "config_markdown_ignored"), JSON.stringify(answer.diagnostics));
  assert.equal(answer.conversion, null);
  const none = await checkout(machine, "web", {});
  const empty = (await settingsOf(context, machine, none)).answer;
  assert.equal(empty.format, "none");
  assert.equal(empty.file, null);
  assert.deepEqual(empty.revision, { repository: null, store: null });
  assert.ok(empty.settings.every((setting) => setting.source === "default"), "every value is a default");
  assert.equal(byKey(empty)["paths.plans"].value, "docs/plans");
});

test("clause 6: a YAML configuration gives get_roadmap the same components and get_personal_settings the same recorded value as the Markdown file with the same values", async (context) => {
  const machine = await workspace(context);
  const markdown = await checkout(machine, "api", { "workflow.md": MARKDOWN_CONFIG });
  const fromMarkdown = ok(await (await server(context, machine, markdown)).call("get_roadmap", {})).components;
  const yamlMachine = await workspace(context);
  const yaml = await checkout(yamlMachine, "api", { "workflow.yaml": YAML_CONFIG });
  const prism = await server(context, yamlMachine, yaml);
  const fromYaml = ok(await prism.call("get_roadmap", {})).components;
  assert.equal(fromYaml.problem ?? null, null, JSON.stringify(fromYaml.problem));
  assert.deepEqual({ ...fromYaml, proposal: undefined }, { ...fromMarkdown, proposal: undefined });
  const personal = ok(await prism.call("get_personal_settings", { projectRoot: yaml }));
  assert.equal(personal.settings.reviewBrowser, "external", "the repository's interaction value is adopted from YAML");
});

test("clause 8: without a store, project-wide settings are read from the file's project key and kept in the repository", async (context) => {
  const machine = await workspace(context);
  const config = `schemaVersion: 1\nstack:\n  testCommand: node check.mjs\nproject:\n  product:\n    name: Exports\n  tracker:\n    system: GitHub issues\n  constraints: |\n    - Never log customer data.\n    - Keep one sentence per line.\n  runStatistics:\n    collection: off\n`;
  const root = await checkout(machine, "api", { "workflow.yaml": config });
  const { answer } = await settingsOf(context, machine, root);
  const settings = byKey(answer);
  assert.equal(settings["project.product.name"].value, "Exports");
  assert.equal(settings["project.product.name"].kept, "repository", "without a store a project-wide setting is kept in the repository");
  assert.equal(settings["project.product.name"].source, "file");
  assert.equal(settings["project.tracker.kind"].value, "github", "a legacy system reads as its kind");
  assert.equal(settings["project.constraints"].value, "- Never log customer data.\n- Keep one sentence per line.");
  assert.equal(settings["project.runStatistics.collection"].value, "off");
  assert.equal(answer.revision.store, null);
});

test("clause 3: an unreadable, unknown-version, or schema-breaking YAML file is refused by every tool that reads the configuration, naming where", async (context) => {
  const cases = [
    ["schemaVersion: 1\nstack: [unclosed\n", "config_invalid", 2],
    ["stack:\n  testCommand: node check.mjs\n", "config_invalid", null],
    ["schemaVersion: 2\n", "config_unsupported", null],
    ["schemaVersion: 1\nstack:\n  testCommand: [1, 2]\n", "config_invalid", 3],
    ["- not\n- a mapping\n", "config_invalid", null]
  ];
  for (const [content, code, line] of cases) {
    const machine = await workspace(context);
    const root = await checkout(machine, "api", { "workflow.yaml": content });
    const prism = await server(context, machine, root);
    for (const tool of ["get_project_settings", "get_roadmap"]) {
      const error = refused(await prism.call(tool, {}), code);
      assert.equal(error.data.file, ".prism/workflow.yaml", `${tool} names the file for ${JSON.stringify(content)}`);
      if (line !== null) assert.equal(error.data.line, line, `${tool} names line ${line} for ${JSON.stringify(content)}`);
      assert.ok(Object.hasOwn(error.data, "column"), "the refusal carries a column, which may be null");
      if (code === "config_unsupported") assert.match(error.message, /\b2\b/, "the refusal names the version");
    }
  }
});

test("clause 16: get_project_settings answers the same through the Codex launcher with only the forwarded variables, and names no path but the file", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", { "workflow.yaml": YAML_CONFIG });
  const { answer } = await settingsOf(context, machine, root);
  const env = { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT ?? "", HOME: process.env.HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: "1", PLUGIN_DATA: process.env.PLUGIN_DATA, CODEX_VERSION: "0.147.0", PRISM_REVIEW_APP: "off", PRISM_REVIEW_BROWSER_ON_START: "off", PRISM_LOG_LEVEL: "off", PRISM_STORE_HANDOFF: "off", PRISM_NATIVE_ASSET_MANIFEST: NATIVE_MANIFEST, PRISM_REVIEW_APP_DIR: machine.app };
  // The person's application folders reach the server as they do from Codex, so it finds the same personal server the test's other servers use.
  for (const name of ["USERPROFILE", "LOCALAPPDATA", "XDG_STATE_HOME"]) if (process.env[name]) env[name] = process.env[name];
  // Codex starts a plugin's server in the plugin's folder, so the server holds no handle on the checkout that the test removes afterwards.
  const child = spawn(process.execPath, [CODEX_LAUNCHER], { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe"] });
  context.after(() => new Promise((resolve) => { if (child.exitCode !== null) resolve(); else { child.once("exit", resolve); child.stdin.end(); } }));
  const responses = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => { try { const message = JSON.parse(line); responses.get(message.id)?.(message); } catch { /* not a message */ } });
  const rpc = (id, method, params) => new Promise((resolve) => { responses.set(id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  await rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "project-config-yaml-test", version: "1" } });
  const codex = ok(await rpc(2, "tools/call", { name: "get_project_settings", arguments: { projectRoot: root } }));
  assert.deepEqual(codex, answer);
  const text = JSON.stringify(answer);
  assert.equal(text.includes(root), false, "the answer names no absolute path");
  assert.equal(text.includes(machine.store), false, "the answer names no store folder");
});
