import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, commitAll, derivedProject, tested, verify, write } from "./fixtures/derived-dependencies.mjs";
import { git, read, refusal, update } from "./fixtures/components.mjs";
import { writePlanFile } from "./fixtures/plan-files.mjs";

// Requirements: docs/requirements/component-dependencies.md §14, §15, §16.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 32-38; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-component-changes-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
test.after(() => rm(privateData, { recursive: true, force: true }));

const COMPONENTS = tested({ shared: "packages/shared" });
const ADD_CART = "- add `cart` `packages/cart` for `work`: the slice creates the cart package, which tests on its own.";

// Write the root slice's slice.md with the given Changes lines and Component changes lines, then propose it as one slice of the given component.
async function propose(root, { changes, componentChanges = null, component, test = `${component === "cart" ? "packages/cart" : "packages/shared"}/test/frozen.test.mjs` }) {
  const section = componentChanges === null ? "" : `\n## Component changes\n${componentChanges.join("\n")}\n`;
  await writePlanFile(root, `docs/plans/${INITIATIVE}/slice.md`, `# Work\n\n## Contract\n1. The change.\n\n## Changes\n${changes.map((line) => `- ${line}`).join("\n")}\n${section}`);
  await write(root, { [test]: "// frozen test\n" });
  commitAll(root, "plan");
  return update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: [test], review: "none", component }] }]);
}

test("clause 33: a slice that adds or removes a package manifest outside a component change is refused before the gate", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS });
  const added = await refusal(propose(root, { changes: ["add `packages/cart/package.json`, `packages/cart/index.mjs`: the cart package (§1)"], component: "shared", test: "packages/shared/test/frozen.test.mjs" }), "component_change_missing");
  assert.deepEqual(added.missing, [{ slice: INITIATIVE, path: "packages/cart/package.json", change: "add" }]);
  const removed = await refusal(propose(root, { changes: ["remove `packages/shared/package.json`: no package any more (§1)"], component: "shared" }), "component_change_missing");
  assert.deepEqual(removed.missing, [{ slice: INITIATIVE, path: "packages/shared/package.json", change: "remove" }]);
  // A manifest inside a declared component's folder that is not its own top manifest is a nested package, and still needs a change.
  const nested = await refusal(propose(root, { changes: ["add `packages/shared/tools/Cargo.toml`: a nested crate (§1)"], component: "shared" }), "component_change_missing");
  assert.deepEqual(nested.missing.map((item) => item.path), ["packages/shared/tools/Cargo.toml"]);
  // Changing an existing manifest changes no component.
  const plain = await derivedProject(context, { components: COMPONENTS, files: { "packages/shared/package.json": "{\"name\":\"shared\"}\n" } });
  await propose(plain, { changes: ["change `packages/shared/package.json`: a new script (§1)"], component: "shared" });
});

test("clauses 32, 34, 35: a stated component change lets the slice plan in the new component, and the proposal and the record show each change with its reason", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS });
  for (const line of ["- add `Cart` `packages/cart` for `work`: bad name.", "- add `cart` for `work`: no folder.", "- add `cart` `packages/cart` for `work`", "- move `cart` for `work`: unknown change.", "- add `cart` `packages/cart` for `elsewhere`: no such slice."]) {
    const error = await refusal(propose(root, { changes: ["add `packages/cart/package.json`: the cart package (§1)"], componentChanges: [line], component: "cart" }), "component_changes_invalid");
    assert.equal(error.line, line);
  }
  await propose(root, { changes: ["add `packages/cart/package.json`, `packages/cart/index.mjs`: the cart package (§1)"], componentChanges: [ADD_CART], component: "cart" });
  const expected = [{ change: "add", component: "cart", folder: "packages/cart", from: null, slice: INITIATIVE, reason: "the slice creates the cart package, which tests on its own." }];
  assert.deepEqual((await read(root)).record.proposals?.[INITIATIVE]?.componentChanges, expected);
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  const record = (await read(root)).record;
  assert.equal(record.slices[INITIATIVE].component, "shop/cart");
  assert.deepEqual(record.slices[INITIATIVE].componentChanges, expected);
  const renamed = await derivedProject(context, { components: COMPONENTS });
  await propose(renamed, { changes: ["change `packages/shared/index.mjs`: the code (§1)"], componentChanges: ["- rename `shared` to `common` for `work`: the package is now called common."], component: "common", test: "packages/shared/test/frozen.test.mjs" });
  assert.deepEqual((await read(renamed)).record.proposals[INITIATIVE].componentChanges, [{ change: "rename", component: "common", folder: "packages/shared", from: "shared", slice: INITIATIVE, reason: "the package is now called common." }]);
});

test("clauses 36 and 37: starting the slice writes the change into the checkout's configuration, and verification refuses until a commit holds it", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS });
  await propose(root, { changes: ["add `packages/cart/package.json`, `packages/cart/index.mjs`: the cart package (§1)"], componentChanges: [ADD_CART], component: "cart" });
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  await update(root, [{ op: "set_status", slug: INITIATIVE, status: "in-progress" }]);
  const config = await readFile(path.join(root, ".prism/workflow.yaml"), "utf8");
  assert.match(config, /cart:\n\s+folder: packages\/cart/);
  assert.match(git(root, "status", "--porcelain"), /\.prism\/workflow\.yaml/, "the change is left for the slice's commits");
  await write(root, { "packages/cart/package.json": "{\"name\":\"cart\"}\n", "packages/cart/index.mjs": "export const cart = 1;\n" });
  git(root, "add", "packages/cart");
  git(root, "-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "the cart package");
  const refused = await verify(root, INITIATIVE);
  assert.equal(refused.status, "failed", JSON.stringify(refused).slice(0, 2000));
  assert.equal(refused.reason, "component_change_uncommitted");
  commitAll(root, "declare the cart component");
  let passed = await verify(root, INITIATIVE);
  if (passed.status === "approval_needed") {
    const { answerUserGate } = await import("../../dist/server/workflow/state.mjs");
    await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: passed.gateId, choice: "allow", note: null });
    passed = await verify(root, INITIATIVE, { approvalGate: passed.gateId });
  }
  assert.equal(passed.status, "passed", JSON.stringify(passed).slice(0, 2000));
});

test("clause 38: the skills tell design how to judge a folder without a manifest, and the gate to show each component change", async () => {
  const design = await readFile(new URL("../../skills/design/SKILL.md", import.meta.url), "utf8");
  assert.match(design, /## Component changes/);
  assert.match(design, /separately testable/);
  assert.match(design, /runtimeDependencies/);
  const orchestrate = await readFile(new URL("../../skills/orchestrate/SKILL.md", import.meta.url), "utf8");
  assert.match(orchestrate, /componentChanges/);
  const implement = await readFile(new URL("../../skills/implement/SKILL.md", import.meta.url), "utf8");
  assert.match(implement, /component_change_uncommitted/);
});
