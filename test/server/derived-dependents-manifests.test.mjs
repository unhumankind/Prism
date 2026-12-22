import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INITIATIVE, commitAll, derivedProject, edges, finish, oneSlice, packageJson, runDependents, tested, write } from "./fixtures/derived-dependencies.mjs";
import { git } from "./fixtures/components.mjs";

// Requirements: docs/requirements/component-dependencies.md §1, §2, §6, §7.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 7-15; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-derived-manifests-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
test.after(() => rm(privateData, { recursive: true, force: true }));

const { getInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const names = (result) => result.components.map((item) => item.name);

// shared is used by billing in its dependencies, billing by web in its devDependencies, and nothing uses docs; lodash is a library of no component.
const NPM = tested({ shared: "packages/shared", billing: "packages/billing", web: "apps/web", docs: "handbook" });
const NPM_FILES = {
  "packages/shared/package.json": packageJson("@shop/shared"),
  "packages/billing/package.json": packageJson("@shop/billing", { dependencies: ["@shop/shared", "lodash"] }),
  "apps/web/package.json": packageJson("web", { devDependencies: ["@shop/billing"] }),
  "handbook/package.json": packageJson("handbook")
};

async function sharedScope(context, { components = NPM, files = NPM_FILES, scope = { component: "shared", change: "packages/shared/index.mjs", test: "packages/shared/test/shared.test.mjs" } } = {}) {
  const root = await derivedProject(context, { components, files });
  await oneSlice(root, scope);
  await finish(root);
  return root;
}

test("clauses 7, 8, 14: package.json dependencies of any field make the transitive users run, each with the manifest that proves it, and hand-written dependencies count nothing", async (context) => {
  const components = { ...NPM, docs: { ...NPM.docs, extra: { dependsOn: ["shared"] } } };
  const root = await sharedScope(context, { components });
  const result = await runDependents(root);
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  assert.deepEqual(names(result), ["shop/billing", "shop/web"], "docs lists shared only in the configuration, which counts nothing");
  assert.deepEqual(edges(result), [
    ["shop/billing", "shop/shared", [["manifest", "packages/billing/package.json", "@shop/shared"]]],
    ["shop/web", "shop/billing", [["manifest", "apps/web/package.json", "@shop/billing"]]]
  ]);
  for (const key of ["dependencies", "skipped", "unreadCode", "droppedRuntime"]) assert.ok(Array.isArray(result[key]), `${key} is listed`);
  assert.deepEqual(result.skipped, []);
});

test("clause 7: each run derives the dependencies afresh from the commit it tests, so a manifest committed since the last run counts, a removed one does not, and an uncommitted one is not read", async (context) => {
  const root = await sharedScope(context);
  const first = await runDependents(root);
  assert.deepEqual(names(first), ["shop/billing", "shop/web"]);
  assert.equal(first.commit, git(root, "rev-parse", "HEAD"), "the run names the commit it derived from");
  await write(root, { "handbook/package.json": packageJson("handbook", { peerDependencies: ["@shop/shared"] }), "apps/web/package.json": packageJson("web") });
  commitAll(root, "change the manifests");
  // Only the commit counts, so a checkout on another machine derives the same dependencies from the same commit.
  await write(root, { "apps/web/package.json": packageJson("web", { dependencies: ["@shop/shared"] }) });
  const again = await runDependents(root);
  assert.equal(again.status, "passed");
  assert.equal(again.commit, git(root, "rev-parse", "HEAD"));
  assert.deepEqual(names(again), ["shop/billing", "shop/docs"]);
  assert.deepEqual(edges(again).map(([component, dependsOn]) => [component, dependsOn]), [["shop/billing", "shop/shared"], ["shop/docs", "shop/shared"]]);
});

test("clause 9: a Cargo dependency counts by its path and by the crate name, in normal, dev, and build dependencies", async (context) => {
  const components = tested({ core: "crates/core", admin: "apps/admin", tools: "crates/tools", lone: "crates/lone" });
  const files = {
    "crates/core/Cargo.toml": "[package]\nname = \"shared-core\"\nversion = \"0.1.0\"\n",
    "apps/admin/Cargo.toml": "[package]\nname = \"admin\"\nversion = \"0.1.0\"\n\n[dependencies]\ncore = { path = \"../../crates/core\", package = \"shared-core\" }\nserde = \"1\"\n",
    "crates/tools/Cargo.toml": "[package]\nname = \"tools\"\nversion = \"0.1.0\"\n\n[dev-dependencies]\nshared-core = { workspace = true }\n",
    "crates/lone/Cargo.toml": "[package]\nname = \"lone\"\nversion = \"0.1.0\"\n\n[build-dependencies]\ncc = \"1\"\n"
  };
  const root = await sharedScope(context, { components, files, scope: { component: "core", change: "crates/core/src/lib.rs", test: "crates/core/test/core.test.mjs" } });
  const result = await runDependents(root);
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  assert.deepEqual(names(result), ["shop/admin", "shop/tools"]);
  assert.deepEqual(edges(result), [
    ["shop/admin", "shop/core", [["manifest", "apps/admin/Cargo.toml", "core"]]],
    ["shop/tools", "shop/core", [["manifest", "crates/tools/Cargo.toml", "shared-core"]]]
  ]);
});

test("clause 10: a go.mod require of a module whose go.mod another component owns counts", async (context) => {
  const components = tested({ lib: "libs/go", api: "services/api", cli: "tools/cli" });
  const files = {
    "libs/go/go.mod": "module example.com/shop/lib\n\ngo 1.22\n",
    "services/api/go.mod": "module example.com/shop/api\n\ngo 1.22\n\nrequire (\n\texample.com/shop/lib v0.0.0\n\tgithub.com/pkg/errors v0.9.1\n)\n",
    "tools/cli/go.mod": "module example.com/shop/cli\n\ngo 1.22\n\nrequire github.com/pkg/errors v0.9.1\n"
  };
  const root = await sharedScope(context, { components, files, scope: { component: "lib", change: "libs/go/lib.go", test: "libs/go/test/lib.test.mjs" } });
  const result = await runDependents(root);
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  assert.deepEqual(names(result), ["shop/api"]);
  assert.deepEqual(edges(result), [["shop/api", "shop/lib", [["manifest", "services/api/go.mod", "example.com/shop/lib"]]]]);
});

test("clause 11: a manifest Prism cannot read is listed under skipped with its reason and gives no dependency, and the run goes on", async (context) => {
  const root = await sharedScope(context, { files: { ...NPM_FILES, "apps/web/package.json": "{ \"name\": \"web\", \n" } });
  const result = await runDependents(root);
  assert.equal(result.status, "passed");
  assert.deepEqual(names(result), ["shop/billing"]);
  assert.deepEqual(result.skipped.map((item) => item.path), ["apps/web/package.json"]);
  assert.equal(typeof result.skipped[0].reason, "string");
  assert.ok(result.skipped[0].reason.length > 0);
});

test("clauses 12 and 13: the members of a cycle depend on each other, and dependents run after what they depend on, a cycle's members in declaration order", async (context) => {
  // Declared c, b, a: a and b use each other, and c uses a.
  const components = tested({ c: "pkgs/c", b: "pkgs/b", a: "pkgs/a" });
  const files = {
    "pkgs/a/package.json": packageJson("a", { devDependencies: ["b"] }),
    "pkgs/b/package.json": packageJson("b", { dependencies: ["a"] }),
    "pkgs/c/package.json": packageJson("c", { dependencies: ["a"] })
  };
  const root = await sharedScope(context, { components, files, scope: { component: "a", change: "pkgs/a/index.mjs", test: "pkgs/a/test/a.test.mjs" } });
  const result = await runDependents(root);
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  assert.deepEqual(names(result), ["shop/b", "shop/c"], "nothing refuses the cycle, and b runs before c, which uses the cycle");
  assert.deepEqual(edges(result).map(([component, dependsOn]) => [component, dependsOn]), [["shop/a", "shop/b"], ["shop/b", "shop/a"], ["shop/c", "shop/a"]]);
});

test("clause 15: a run that finds no dependents is recorded as passed and answers its run and derived dependencies", async (context) => {
  const root = await sharedScope(context, { scope: { component: "docs", change: "handbook/guide.md", test: "handbook/test/guide.test.mjs" } });
  const result = await runDependents(root);
  assert.equal(result.status, "no_dependents");
  assert.deepEqual(result.components, []);
  assert.equal(typeof result.run, "string");
  assert.deepEqual(edges(result).map(([component, dependsOn]) => [component, dependsOn]), [["shop/billing", "shop/shared"], ["shop/web", "shop/billing"]]);
  const read = await getInitiative({ projectRoot: root, initiative: INITIATIVE });
  assert.equal(read.dependents?.[INITIATIVE]?.status, "passed");
  assert.deepEqual(read.dependents[INITIATIVE].blocked, []);
});
