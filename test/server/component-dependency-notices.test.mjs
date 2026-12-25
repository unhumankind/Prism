import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { commitAll, derivedProject, write, yamlConfig } from "./fixtures/derived-dependencies.mjs";
import { prismServer } from "./fixtures/repository-checkouts.mjs";

// Requirements: docs/requirements/component-dependencies.md §8, §17.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 1-3; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-dependency-notices-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const COMPONENTS = {
  billing: { folder: "packages/billing", testCommand: "npm test", extra: { dependsOn: ["shared", "web/ui"] } },
  shared: { folder: "packages/shared" }
};
const structured = (response) => {
  assert.equal(response.error, undefined, response.error?.message);
  return response.result.structuredContent ?? JSON.parse(response.result.content[0].text);
};
const noticeOf = (answer) => (answer.notices ?? []).filter((item) => item.code === "dependencies_ignored");

test("clause 1: components read without dependencies in every answer that lists them", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS });
  const prism = await prismServer(context, root);
  const settings = structured(await prism.call("get_project_settings"));
  const value = settings.settings.find((setting) => setting.key === "components").value;
  assert.deepEqual(value, [{ name: "billing", folder: "packages/billing", testCommand: "npm test" }, { name: "shared", folder: "packages/shared", testCommand: null }]);
  const roadmap = structured(await prism.call("get_roadmap"));
  assert.deepEqual(roadmap.components.declared, [
    { component: "shop/shop", folder: "", testCommand: roadmap.components.declared[0].testCommand },
    { component: "shop/billing", folder: "packages/billing", testCommand: "npm test" },
    { component: "shop/shared", folder: "packages/shared", testCommand: null }
  ]);
});

test("clause 1: a component proposal from workspace manifests lists no dependencies", async (context) => {
  const files = {
    "package.json": `${JSON.stringify({ name: "shop", private: true, workspaces: ["packages/*"] })}\n`,
    "packages/a/package.json": `${JSON.stringify({ name: "a", dependencies: { b: "*" }, scripts: { test: "node --test" } })}\n`,
    "packages/b/package.json": `${JSON.stringify({ name: "b" })}\n`
  };
  const root = await derivedProject(context, { components: {}, files });
  const proposal = structured(await (await prismServer(context, root)).call("get_roadmap")).components.proposal;
  assert.ok(proposal, "a repository without components gets a proposal");
  for (const component of proposal.components) assert.equal(Object.hasOwn(component, "dependsOn"), false, JSON.stringify(component));
  assert.doesNotMatch(proposal.markdown, /Depends on/i);
});

test("clause 2: each tool's first answer names the ignored dependencies and the file once, and again after they change", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS });
  const prism = await prismServer(context, root);
  const expected = [{ component: "shop/billing", dependsOn: ["shared", "web/ui"] }];
  for (const tool of ["get_roadmap", "get_project_settings"]) {
    const first = noticeOf(structured(await prism.call(tool)));
    assert.equal(first.length, 1, `${tool} names them once`);
    assert.equal(first[0].file, ".prism/workflow.yaml");
    assert.deepEqual(first[0].components, expected);
    assert.equal(typeof first[0].message, "string");
    assert.match(first[0].message, /\.prism\/workflow\.yaml/);
    assert.deepEqual(noticeOf(structured(await prism.call(tool))), [], `${tool} does not repeat them`);
  }
  await write(root, { ".prism/workflow.yaml": yamlConfig({ components: { ...COMPONENTS, shared: { folder: "packages/shared", extra: { dependsOn: ["billing"] } } } }) });
  commitAll(root, "another dependency");
  const changed = noticeOf(structured(await prism.call("get_roadmap")));
  assert.deepEqual(changed[0]?.components, [...expected, { component: "shop/shared", dependsOn: ["billing"] }]);
  const plain = await derivedProject(context, { components: { shared: { folder: "packages/shared" } } });
  assert.deepEqual(noticeOf(structured(await (await prismServer(context, plain)).call("get_roadmap"))), [], "nothing to name, nothing named");
});

test("clause 3: a set of components never writes dependencies and removes those the file held", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS });
  const prism = await prismServer(context, root);
  const current = structured(await prism.call("get_project_settings"));
  const value = [{ name: "billing", folder: "packages/billing", testCommand: "npm test", dependsOn: ["shared"] }, { name: "shared", folder: "packages/shared", testCommand: null }];
  const answer = structured(await prism.call("update_project_settings", { expectedRevision: current.revision, operations: [{ op: "set", key: "components", value }] }));
  assert.deepEqual(answer.settings.find((setting) => setting.key === "components").value, value.map(({ dependsOn: _dropped, ...rest }) => rest));
  const text = await readFile(path.join(root, ".prism/workflow.yaml"), "utf8");
  assert.doesNotMatch(text, /dependsOn/);
  assert.match(text, /billing:\n\s+folder: packages\/billing/);
});
