import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, commitAll, derivedProject, oneSlice, tested, verify, write } from "./fixtures/derived-dependencies.mjs";
import { refusal, update, workflow } from "./fixtures/components.mjs";
import { writePlanFile } from "./fixtures/plan-files.mjs";

// Requirements: docs/requirements/component-dependencies.md §12, §13, §17.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 4-6; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-component-nesting-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
test.after(() => rm(privateData, { recursive: true, force: true }));

const { getRoadmap } = await import("../../dist/server/workflow/roadmap.mjs");

// app holds apps/app, and ui, nested inside it, holds apps/app/packages/ui.
const NESTED = tested({ app: "apps/app", ui: "apps/app/packages/ui" });

async function propose(root, { component, change, test }) {
  await writePlanFile(root, `docs/plans/${INITIATIVE}/slice.md`, `# Work\n\n## Contract\n1. The change.\n\n## Changes\n- change \`${change}\`: the change (§1)\n`);
  await write(root, { [test]: "// frozen test\n" });
  commitAll(root, "plan");
  return update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: [test], review: "none", component }] }]);
}

test("clause 4: a component may nest inside another, and each file belongs to the innermost component whose folder holds it", async (context) => {
  const root = await derivedProject(context, { components: NESTED });
  const listed = (await getRoadmap({ projectRoot: root })).components;
  assert.equal(listed.problem, undefined, JSON.stringify(listed.problem));
  assert.deepEqual(listed.declared.map((item) => [item.component, item.folder]), [["shop/shop", ""], ["shop/app", "apps/app"], ["shop/ui", "apps/app/packages/ui"]]);
  // A file of the nested folder is ui's, so a slice of app may not plan it, and one of ui may.
  const crossing = await refusal(propose(root, { component: "app", change: "apps/app/packages/ui/button.mjs", test: "apps/app/test/app.test.mjs" }), "component_boundary");
  assert.match(crossing.message, /apps\/app\/packages\/ui\/button\.mjs/);
  const inner = await derivedProject(context, { components: NESTED });
  await oneSlice(inner, { component: "ui", change: "apps/app/packages/ui/button.mjs", test: "apps/app/packages/ui/test/ui.test.mjs" });
  const outer = await derivedProject(context, { components: NESTED });
  await oneSlice(outer, { component: "app", change: "apps/app/main.mjs", test: "apps/app/test/app.test.mjs" });
});

test("clause 4: verification counts a change inside a nested component as leaving the outer one", async (context) => {
  const root = await derivedProject(context, { components: NESTED });
  await oneSlice(root, { component: "app", change: "apps/app/main.mjs", test: "apps/app/test/app.test.mjs" });
  await update(root, [{ op: "set_status", slug: INITIATIVE, status: "in-progress" }]);
  await write(root, { "apps/app/packages/ui/button.mjs": "export const button = 1;\n" });
  commitAll(root, "stray change");
  const result = await verify(root, INITIATIVE);
  assert.equal(result.status, "failed", JSON.stringify(result).slice(0, 2000));
  assert.equal(result.reason, "component_boundary");
  assert.deepEqual(result.crossing, ["apps/app/packages/ui/button.mjs"]);
});

test("clause 5: two components that name the same folder are refused with both names and the folder", async (context) => {
  const root = await derivedProject(context, { components: tested({ app: "apps/app", web: "apps/app/" }) });
  const listed = (await getRoadmap({ projectRoot: root })).components;
  assert.equal(listed.problem?.code, "component_overlap");
  assert.match(listed.problem.message, /\bapp\b/);
  assert.match(listed.problem.message, /\bweb\b/);
  assert.match(listed.problem.message, /same folder apps\/app/);
  const error = await refusal(propose(root, { component: "app", change: "apps/app/main.mjs", test: "apps/app/test/app.test.mjs" }), "component_overlap");
  assert.deepEqual(error.components, [{ name: "app", folder: "apps/app" }, { name: "web", folder: "apps/app" }]);
});

test("clause 6: dependencies a configuration lists never refuse it, whether they name unknown components, form a cycle, or have no valid form", async (context) => {
  const components = {
    a: { folder: "pkgs/a", extra: { dependsOn: ["b", "ghost", "other/thing"] } },
    b: { folder: "pkgs/b", extra: { dependsOn: ["a"] } },
    c: { folder: "pkgs/c", extra: { dependsOn: ["Not A Name/x/y"] } }
  };
  const root = await derivedProject(context, { components });
  const listed = (await getRoadmap({ projectRoot: root })).components;
  assert.equal(listed.problem, undefined, JSON.stringify(listed.problem));
  await oneSlice(root, { component: "a", change: "pkgs/a/index.mjs", test: "pkgs/a/test/a.test.mjs" });
  // A Markdown configuration's Depends on lines are ignored the same way.
  const markdown = await derivedProject(context, { components: tested({ a: "pkgs/a" }) });
  await rm(path.join(markdown, ".prism/workflow.yaml"));
  await write(markdown, { ".prism/workflow.md": workflow({ components: ["## Components", "- a: pkgs/a", "  - Depends on: a, nowhere, x/y/z", "- b: pkgs/b", "  - Depends on: a", "- c: pkgs/c", "  - Depends on: b, a", ""].join("\n") }) });
  commitAll(markdown, "markdown dependencies");
  const read = (await getRoadmap({ projectRoot: markdown })).components;
  assert.equal(read.problem, undefined, JSON.stringify(read.problem));
  assert.deepEqual(read.declared.map((item) => item.component), ["root/root", "root/a", "root/b", "root/c"]);
});
