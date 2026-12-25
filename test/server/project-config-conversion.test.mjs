import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { exists, git, isolateGit, ok, refused, server, workspace } from "./fixtures/workspace-artifacts.mjs";

// Requirements: docs/requirements/project-settings.md §16, §17.
// Contract: docs/plans/workspace-management/slice.md clauses 12, 23 to 27; each test names the clauses it checks at the start of its title.
// A Markdown configuration converts to the YAML file, the store, and the person's own settings, and no hand-written line is lost.

await isolateGit();

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const byKey = (answer) => Object.fromEntries(answer.settings.map((setting) => [setting.key, setting]));
const values = (answer) => Object.fromEntries(answer.settings.map((setting) => [setting.key, setting.value]));

// The section and line labels that clause 4 maps, and the sections whose every line is one text setting.
const MAPPED = {
  Product: ["Name", "One-line description"],
  Paths: ["Requirements", "ADRs", "Plans", "Feature files", "Roadmap", "Glossary", "User guide", "Product strategy"],
  Workspace: ["Store", "Repository", "Store sync"],
  Stack: ["Languages", "Test command", "BDD harness", "Typecheck", "Lint/format"],
  "Repository intelligence": ["CodeNib command"],
  Tracker: ["System", "Address", "Labels"],
  Commits: ["Scopes", "Notes"],
  "Run statistics": ["Collection"],
  Interaction: ["Interaction style", "Review browser", "Review browser on start", "Session offer"]
};
const TEXT_SECTIONS = { Verification: "verification", Constraints: "project.constraints" };

const CUSTOM = `# Workflow config
<!-- Read by the workflow skills. -->
Some prose before any section.

## Product
- Name: Exports
- One-line description: Signed CSV exports.
- Owner: payments team

## Paths
- Requirements: docs/requirements/
- Plans: docs/plans/
- Product strategy: n/a

## Stack
- Languages: TypeScript
- Test command: node check.mjs
- Typecheck: n/a
- Deploy command: make deploy

## Verification
- Run the exporter against the fixtures.

  Then compare the signatures.

## Tracker
- System: GitHub issues
- Labels: type:bug, area:exports

## Constraints
- Never log customer data.

## Interaction
- Review browser: external

## Release
- Train: weekly
Freeze on the last Friday.
`;

/** A committed checkout named name beside the workspace's store, holding the given Markdown configuration. */
async function checkout(machine, name, markdown) {
  const root = path.join(machine.parent, name);
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, "check.mjs"), "process.exit(0);\n");
  await writeFile(path.join(root, ".prism", "workflow.md"), markdown);
  git(root, "init", "-q", "-b", "main");
  git(root, "remote", "add", "origin", `https://github.com/acme/${name}.git`);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "configure Prism");
  return realpath(root);
}

const withStore = (markdown, name) => `${markdown}\n## Workspace\n- Store: ../store\n- Repository: ${name}\n`;

async function convert(prism) {
  const before = ok(await prism.call("get_project_settings", {}));
  const after = ok(await prism.call("update_project_settings", { expectedRevision: before.revision, operations: [{ op: "convert" }] }));
  return { before, after };
}

/** Every non-blank Markdown line is a heading, a line clause 4 maps, a line of a text setting, or a line kept verbatim in notes under its section. */
function assertLossless(markdown, after, { renamed = {} } = {}) {
  const settings = values(after);
  let section = null;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) { section = heading[1]; continue; }
    if (line.trim() === "") continue;
    if (TEXT_SECTIONS[section]) {
      assert.ok(String(settings[TEXT_SECTIONS[section]]).split("\n").includes(line), `the ${section} line ${JSON.stringify(line)} is in its text setting`);
      continue;
    }
    const entry = /^\s*-\s+([^:]+):/.exec(line);
    if (section === "Components" || (entry && MAPPED[section]?.includes(entry[1].trim()) && !renamed[line])) continue;
    const kept = renamed[line] ?? section;
    assert.ok(after.notes.some((note) => note.section === kept && note.text.split("\n").includes(line)), `${JSON.stringify(line)} is kept in notes under ${JSON.stringify(kept)}: ${JSON.stringify(after.notes)}`);
  }
}

test("clauses 23, 25, 26: a convert writes the YAML file, removes the Markdown file, keeps every unmapped line in notes, and every setting keeps its value", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", withStore(CUSTOM, "api"));
  const prism = await server(context, machine, root);
  const { before, after } = await convert(prism);
  assert.equal(after.format, "yaml");
  assert.deepEqual(after.written, { repository: true, store: true });
  assert.deepEqual(values(after), values(before), "every setting keeps its effective value");
  assert.equal(await exists(path.join(root, ".prism", "workflow.md")), false);
  assert.match(await readFile(path.join(root, ".prism", "workflow.yaml"), "utf8"), /^schemaVersion: 1$/m);
  // Read the status untrimmed: its first column says a change is staged, so trimming the whole output would cut it.
  const status = execFileSync("git", ["status", "--porcelain"], { cwd: root }).toString().split("\n").filter((line) => line !== "").sort();
  assert.deepEqual(status, [" D .prism/workflow.md", "?? .prism/workflow.yaml"], "both changes stay uncommitted");
  assertLossless(withStore(CUSTOM, "api"), after);
  assert.deepEqual(after.notes.find((note) => note.section === null), { section: null, text: "# Workflow config\n<!-- Read by the workflow skills. -->\nSome prose before any section." });
  assert.deepEqual(after.notes.find((note) => note.section === "Release"), { section: "Release", text: "- Train: weekly\nFreeze on the last Friday." });
  assert.equal(after.notes.length, before.conversion.notes, "the preview counted the notes the convert wrote");
  assert.equal(byKey(after)["project.product.name"].source, "store", "a project-wide value moved to the store");
  assert.equal((await readFile(path.join(root, ".prism", "workflow.yaml"), "utf8")).includes("Signed CSV exports."), false);
});

test("clauses 12, 25: get_project_settings previews a Markdown configuration's conversion without writing anything", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", withStore(CUSTOM, "api"));
  const prism = await server(context, machine, root);
  const answer = ok(await prism.call("get_project_settings", {}));
  assert.equal(answer.conversion.offered, true);
  for (const key of ["stack.testCommand", "stack.languages", "paths.plans", "verification", "store", "repository"]) assert.ok(answer.conversion.repository.includes(key), `${key} goes to the file`);
  for (const key of ["project.product.name", "project.tracker.kind", "project.tracker.labels", "project.constraints"]) assert.ok(answer.conversion.store.includes(key), `${key} goes to the store`);
  assert.deepEqual(answer.conversion.personal, ["reviewBrowser"]);
  assert.equal(typeof answer.conversion.notes, "number");
  assert.equal(await exists(path.join(root, ".prism", "workflow.yaml")), false, "a preview writes nothing");
  assert.equal(git(root, "status", "--porcelain"), "");
});

test("clause 24: the store keeps a value it already holds, the repository's different line is kept in notes, and Interaction is copied and adopted", async (context) => {
  const machine = await workspace(context);
  const other = path.join(machine.parent, "web");
  await mkdir(path.join(other, ".prism"), { recursive: true });
  await writeFile(path.join(other, ".prism", "workflow.yaml"), "schemaVersion: 1\nrepository: web\nstore: ../store\n");
  git(other, "init", "-q", "-b", "main");
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "configure Prism");
  const web = await server(context, machine, await realpath(other));
  const current = ok(await web.call("get_project_settings", {}));
  ok(await web.call("update_project_settings", { expectedRevision: current.revision, operations: [{ op: "set", key: "project.tracker.kind", value: "jira" }] }));
  const root = await checkout(machine, "api", withStore(CUSTOM, "api"));
  const prism = await server(context, machine, root);
  const { before, after } = await convert(prism);
  assert.equal(byKey(after)["project.tracker.kind"].value, "jira", "the store's value is kept");
  assert.ok(before.conversion.store.includes("project.tracker.kind") === false, "the preview does not count a key the store already holds");
  assertLossless(withStore(CUSTOM, "api"), after, { renamed: { "- System: GitHub issues": "Tracker (this repository's value before conversion)" } });
  const yaml = await readFile(path.join(root, ".prism", "workflow.yaml"), "utf8");
  assert.match(yaml, /^interaction:\n {2}reviewBrowser: external$/m, "the repository's interaction value stays in the file");
  const personal = ok(await prism.call("get_personal_settings", {}));
  assert.equal(personal.settings.reviewBrowser, "external", "the converting person adopted it as their own");
  assert.equal(personal.sources.reviewBrowser, "adopted");
});

test("clauses 24, 26: without a store the project-wide settings are written under project in the file", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", CUSTOM);
  const prism = await server(context, machine, root);
  const { before, after } = await convert(prism);
  assert.deepEqual(after.written, { repository: true, store: false });
  assert.deepEqual(values(after), values(before));
  assert.equal(byKey(after)["project.product.name"].kept, "repository");
  const yaml = await readFile(path.join(root, ".prism", "workflow.yaml"), "utf8");
  assert.match(yaml, /^project:$/m);
  assert.ok(yaml.includes("Signed CSV exports."));
  assertLossless(CUSTOM, after);
});

test("clause 26: a copy of Prism's own .prism/workflow.md converts without losing a line or changing a setting", async (context) => {
  // Prism's own checkout now holds the converted workflow.yaml, so the test keeps the Markdown configuration it had before as a fixture.
  const own = await readFile(path.join(ROOT, "test", "server", "fixtures", "prism-workflow-markdown.md"), "utf8");
  // The copy names a store folder beside it rather than Prism's own remote store, so the test reaches no network.
  const copy = own.replace(/^- Store: .*$/m, "- Store: ../store");
  assert.notEqual(copy, own, "Prism's own configuration names a store");
  const machine = await workspace(context);
  const root = await checkout(machine, "prism", copy);
  const prism = await server(context, machine, root);
  const { before, after } = await convert(prism);
  assert.deepEqual(values(after), values(before));
  assertLossless(copy, after);
});

test("clause 27: a Markdown configuration with invalid components is refused and nothing is written", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", `${CUSTOM}\n## Components\n- billing: packages/billing\n- payments: packages/billing/\n`);
  const prism = await server(context, machine, root);
  const before = ok(await prism.call("get_project_settings", {}));
  refused(await prism.call("update_project_settings", { expectedRevision: before.revision, operations: [{ op: "convert" }] }), "component_overlap");
  assert.equal(await exists(path.join(root, ".prism", "workflow.yaml")), false);
  assert.equal(git(root, "status", "--porcelain"), "");
});
