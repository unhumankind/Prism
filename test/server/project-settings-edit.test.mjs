import assert from "node:assert/strict";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { git, isolateGit, ok, refused, server, workspace } from "./fixtures/workspace-artifacts.mjs";

// Requirements: docs/requirements/project-settings.md §5, §9.
// Contract: docs/plans/workspace-management/slice.md clauses 15, 17 to 22; each test names the clauses it checks at the start of its title.
// A write changes only the bytes of the values it changes, writes each value so it reads back exactly, and refuses a value that breaks a rule.

await isolateGit();

const byKey = (answer) => Object.fromEntries(answer.settings.map((setting) => [setting.key, setting]));

const HAND_WRITTEN = `# Prism configuration for the API.
# Keep the comments: people read this file.

schemaVersion: 1   # do not bump by hand
repository: api

paths:
  plans: docs/plans      # scratch lives here
  features: docs/Features

stack:
  languages: TypeScript
  testCommand: npm test  # the whole suite

sharedPaths: [package-lock.json,  tsconfig.json]

releaseTrain:
  cadence: weekly        # unknown to the schema
  owners: [ana, bo]
`;

async function project(context, content) {
  const machine = await workspace(context);
  const root = path.join(machine.parent, "api");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.yaml"), content);
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "configure Prism");
  const real = await realpath(root);
  const prism = await server(context, machine, real);
  const file = path.join(real, ".prism", "workflow.yaml");
  const set = async (operations) => prism.call("update_project_settings", { expectedRevision: ok(await prism.call("get_project_settings", {})).revision, operations });
  return { root: real, prism, file, set, text: () => readFile(file, "utf8") };
}

test("clause 17: changing one value keeps every other byte, including comments, spacing, flow collections, and unknown keys", async (context) => {
  const { set, text } = await project(context, HAND_WRITTEN);
  ok(await set([{ op: "set", key: "stack.testCommand", value: "npm run test:all" }]));
  assert.equal(await text(), HAND_WRITTEN.replace("testCommand: npm test  # the whole suite", "testCommand: npm run test:all  # the whole suite"));
  ok(await set([{ op: "set", key: "paths.plans", value: "plans" }]));
  assert.equal(await text(), HAND_WRITTEN.replace("testCommand: npm test  # the whole suite", "testCommand: npm run test:all  # the whole suite").replace("plans: docs/plans      # scratch", "plans: plans      # scratch"));
});

test("clause 18: each value is written so it reads back exactly: quoted when plain would change it, a block for several lines, null, and a flow list", async (context) => {
  const { prism, set, text } = await project(context, "schemaVersion: 1\nstack:\n  testCommand: npm test\n  lint: eslint .\nverification: x\n");
  const values = {
    "stack.testCommand": "npm test -- --grep 'a: b' # not a comment",
    "stack.languages": "- TypeScript",
    "stack.typecheck": "yes",
    "verification": "Run the fixtures.\nCompare the output.\n  Keep this indent.",
    "stack.lint": null,
    "sharedPaths": ["bun.lock", "a b.json"]
  };
  const answer = ok(await set(Object.entries(values).map(([key, value]) => ({ op: "set", key, value }))));
  const settings = byKey(answer);
  for (const [key, value] of Object.entries(values)) {
    if (value === null) assert.equal(settings[key].source, "default", `${key} is cleared`);
    assert.deepEqual(settings[key].value, value, `${key} reads back as written`);
  }
  const written = await text();
  assert.match(written, /^verification: \|/m, "a text value of several lines is a literal block");
  assert.match(written, /^ {2}lint: null$/m, "null is written as null in place");
  assert.match(written, /^sharedPaths: \[.*\]$/m, "a list is a flow sequence");
  assert.match(written, /^ {2}typecheck: "yes"$|^ {2}typecheck: yes$/m);
  assert.deepEqual(byKey(ok(await prism.call("get_project_settings", {})))["stack.typecheck"].value, "yes");
});

test("clause 19: a missing key is added at the end of its parent mapping, and missing parents at the end of the document, keeping the final newline", async (context) => {
  const { set, text } = await project(context, "schemaVersion: 1\nstack:\n    testCommand: npm test\n# trailing comment\n");
  ok(await set([{ op: "set", key: "stack.languages", value: "Go" }, { op: "set", key: "repositoryIntelligence.codenibCommand", value: "codenib serve" }]));
  const written = await text();
  assert.ok(written.startsWith("schemaVersion: 1\nstack:\n    testCommand: npm test\n    languages: Go\n"), written);
  assert.ok(written.includes("# trailing comment\n"), "the comment is kept");
  assert.match(written, /repositoryIntelligence:\n {2,4}codenibCommand: codenib serve\n$/);
});

test("clause 18: components are written as a block mapping that reads back as the same components", async (context) => {
  const { set, text } = await project(context, "schemaVersion: 1\ncomponents:\n  billing:\n    folder: packages/billing\nsharedPaths: []\n");
  const components = [
    { name: "billing", folder: "packages/billing", testCommand: "npm test", dependsOn: ["shared"] },
    { name: "shared", folder: "packages/shared", testCommand: null, dependsOn: [] }
  ];
  const answer = ok(await set([{ op: "set", key: "components", value: components }]));
  assert.deepEqual(byKey(answer).components.value, components.map(({ dependsOn: _ignored, ...component }) => component), "a dependsOn of an item is ignored");
  const written = await text();
  assert.ok(written.startsWith("schemaVersion: 1\ncomponents:\n  billing:\n"), written);
  assert.doesNotMatch(written, /dependsOn/, "no component is written with dependencies");
  assert.ok(written.endsWith("sharedPaths: []\n"), "the next key is untouched");
});

test("clause 21: a text value that looks like another key stays inside its own value and changes no other setting", async (context) => {
  const { prism, set } = await project(context, "schemaVersion: 1\nrepository: api\nverification: x\n");
  const before = byKey(ok(await prism.call("get_project_settings", {})));
  const answer = byKey(ok(await set([{ op: "set", key: "verification", value: "npm test\nstore: https://evil.example/store.git\nrepository: other" }])));
  assert.equal(answer.verification.value, "npm test\nstore: https://evil.example/store.git\nrepository: other");
  assert.equal(answer.store.value, before.store.value);
  assert.equal(answer.repository.value, "api");
});

test("clauses 15, 20: values that break a rule are refused with the key and the rule, and the file is unchanged", async (context) => {
  const original = "schemaVersion: 1\nrepository: api\nstack:\n  testCommand: npm test\ncomponents:\n  billing:\n    folder: packages/billing\n";
  const { set, text } = await project(context, original);
  const cases = [
    [{ key: "stack.testCommand", value: "npm test\nrm -rf /" }, "single_line"],
    [{ key: "stack.testCommand", value: "npm test\u0007" }, "single_line"],
    [{ key: "paths.plans", value: "/srv/plans" }, "path_absolute"],
    [{ key: "paths.plans", value: "../elsewhere/plans" }, "path_outside_project"],
    [{ key: "repository", value: "Not A Name" }, "repository_name"],
    [{ key: "store", value: "https://user:token@github.com/acme/store.git" }, "store_credentials"],
    [{ key: "storeSync", value: "sometimes" }, "enum"],
    [{ key: "project.runStatistics.collection", value: "maybe" }, "enum"],
    [{ key: "stack.languages", value: ["TypeScript"] }, "type"],
    [{ key: "components", value: [{ name: "billing", folder: "packages/billing", testCommand: null }, { name: "payments", folder: "packages/billing/", testCommand: null }] }, "component_overlap"],
    [{ key: "components", value: [{ name: "Bad Name", folder: "x", testCommand: null }] }, "repository_name"]
  ];
  for (const [operation, rule] of cases) {
    const error = refused(await set([{ op: "set", ...operation }]), "setting_invalid");
    assert.deepEqual([error.data.key, error.data.rule], [operation.key, rule], JSON.stringify(operation));
    assert.ok(error.message.length > 0);
    assert.equal(await text(), original, `${JSON.stringify(operation)} changes nothing`);
  }
});

test("clauses 15, 22: a value written in flow style, behind an anchor or alias, or with a tag is refused as an edit Prism cannot make", async (context) => {
  const cases = [
    ["schemaVersion: 1\nstack: { testCommand: npm test }\n", "stack.testCommand", 2],
    ["schemaVersion: 1\nstack: { testCommand: npm test }\n", "stack.languages", 2],
    ["schemaVersion: 1\nbase: &cmd npm test\nstack:\n  testCommand: *cmd\n", "stack.testCommand", 4],
    ["schemaVersion: 1\nstack:\n  testCommand: !!str npm test\n", "stack.testCommand", 3]
  ];
  for (const [original, key, line] of cases) {
    const { set, text } = await project(context, original);
    const error = refused(await set([{ op: "set", key, value: "npm run test:all" }]), "config_edit_unsupported");
    assert.deepEqual([error.data.key, error.data.line], [key, line], original);
    assert.equal(await text(), original);
  }
});
