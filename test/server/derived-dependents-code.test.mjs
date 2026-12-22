import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { derivedProject, edges, finish, oneSlice, packageJson, runDependents, tested, write } from "./fixtures/derived-dependencies.mjs";
import { manifestPath } from "./fixtures/component-indexes.mjs";
import { importRuntime } from "./fixtures/import-runtime.mjs";

// Requirements: docs/requirements/component-dependencies.md §1, §3, §6, §9.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 14 and 17-24; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-derived-code-data-")));
process.env.PLUGIN_DATA = privateData;
process.env.PRISM_NATIVE_ASSET_MANIFEST = manifestPath;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
test.after(() => rm(privateData, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const COMPONENTS = tested({
  shared: "packages/shared", billing: "packages/billing", web: "apps/web", golib: "libs/b", gosvc: "services/api",
  rcore: "crates/core", rapp: "crates/app", pylib: "py/lib", pyapp: "py/app", docs: "handbook"
});
const toBilling = 'import { total } from "../../packages/billing/index";\nexport const page = total;\n';
const FILES = {
  "packages/shared/package.json": packageJson("@shop/shared"),
  "packages/shared/index.ts": "export const shared = 1;\n",
  "packages/billing/index.ts": 'import { shared } from "@shop/shared/values";\nimport chunk from "lodash/chunk";\nexport const total = shared;\n',
  "apps/web/index.ts": toBilling,
  ...Object.fromEntries([1, 2, 3, 4, 5].map((number) => [`apps/web/page${number}.ts`, toBilling])),
  "go.mod": "module example.com/mono\n\ngo 1.22\n",
  "libs/b/b.go": "package b\n\nfunc Hello() {}\n",
  "services/api/main.go": 'package main\n\nimport (\n\t"fmt"\n\t"example.com/mono/libs/b"\n)\n\nfunc main() { fmt.Println(); b.Hello() }\n',
  "crates/core/Cargo.toml": "[package]\nname = \"shared-core\"\nversion = \"0.1.0\"\n",
  "crates/core/src/lib.rs": "pub fn thing() {}\n",
  "crates/app/src/main.rs": "use shared_core::thing;\nuse std::fmt;\nfn main() { thing(); }\n",
  "py/pyproject.toml": "[project]\nname = \"py\"\n",
  "py/lib/__init__.py": "",
  "py/lib/util.py": "def x():\n    return 1\n",
  "py/app/main.py": "from lib.util import x\nimport os\n",
  "py/app/sub/deep.py": "from ...lib import util\n",
  "handbook/guide.ts": 'import fs from "node:fs";\n'
};

async function project(context, files = FILES) {
  const root = await derivedProject(context, { components: COMPONENTS, files });
  const storage = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-derived-code-storage-")));
  context.after(() => rm(storage, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const native = await importRuntime(storage);
  await oneSlice(root, { component: "shared", change: "packages/shared/index.ts", test: "packages/shared/test/shared.test.mjs" });
  await finish(root);
  return { root, ...native };
}

test("clauses 14, 17-23: code references in TypeScript, Go, Rust, and Python make dependencies with their evidence, and library imports count nothing", async (context) => {
  const { root, runtime } = await project(context);
  const result = await runDependents(root, undefined, { runtime, graphWaitMs: 60000 });
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 3000));
  assert.deepEqual(result.unreadCode, []);
  assert.deepEqual(result.components.map((item) => item.name), ["shop/billing", "shop/web"]);
  const found = Object.fromEntries(result.dependencies.map((item) => [`${item.component} ${item.dependsOn}`, item]));
  assert.deepEqual(Object.keys(found).sort(), ["shop/billing shop/shared", "shop/gosvc shop/golib", "shop/pyapp shop/pylib", "shop/rapp shop/rcore", "shop/web shop/billing"]);
  const evidence = (key) => found[key].evidence.map((item) => [item.kind, item.file, item.detail]);
  assert.deepEqual(evidence("shop/billing shop/shared"), [["code", "packages/billing/index.ts", "@shop/shared/values"]]);
  assert.deepEqual(evidence("shop/gosvc shop/golib"), [["code", "services/api/main.go", "example.com/mono/libs/b"]]);
  assert.deepEqual(evidence("shop/rapp shop/rcore"), [["code", "crates/app/src/main.rs", "shared_core"]]);
  assert.deepEqual(evidence("shop/pyapp shop/pylib"), [["code", "py/app/main.py", "lib.util"], ["code", "py/app/sub/deep.py", "...lib"]]);
  // Six files of web import billing, so the first five in path order are shown and one is left out.
  assert.deepEqual(evidence("shop/web shop/billing"), ["apps/web/index.ts", "apps/web/page1.ts", "apps/web/page2.ts", "apps/web/page3.ts", "apps/web/page4.ts"].map((file) => ["code", file, "../../packages/billing/index"]));
  assert.equal(found["shop/web shop/billing"].omitted, 1);
  assert.equal(found["shop/billing shop/shared"].omitted, 0);
});

test("clause 17: the code graph is read from the commit the run tests, so an uncommitted import counts nothing", async (context) => {
  const { root, runtime } = await project(context);
  await write(root, { "handbook/guide.ts": 'import { shared } from "../packages/shared/index";\n' });
  const result = await runDependents(root, undefined, { runtime, graphWaitMs: 60000 });
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 3000));
  assert.equal(result.dependencies.some((item) => item.component === "shop/docs"), false);
});

test("clause 24: a component whose code graph fails is named with why, and the run goes on with the dependencies it could derive", async (context) => {
  const { root, runtime, failing } = await project(context);
  failing("packages/billing/index.ts");
  const result = await runDependents(root, undefined, { runtime, graphWaitMs: 60000 });
  assert.deepEqual(result.unreadCode.map((item) => item.component), ["shop/billing"]);
  assert.match(result.unreadCode[0].reason, /file limit/);
  assert.equal(result.dependencies.some((item) => item.component === "shop/billing"), false);
  assert.ok(result.dependencies.some((item) => item.component === "shop/web" && item.dependsOn === "shop/billing"), "other components' references still count");
  // Billing's own imports are not read, so nothing derived links web to the scope's shared through billing, and no dependent runs.
  assert.equal(result.status, "no_dependents", JSON.stringify(result).slice(0, 3000));
  assert.deepEqual(result.components, []);
  assert.match(result.message, /shop\/billing/, "the message names the component whose code was not read");
});

test("clause 24: a code graph that is not ready within the wait is named, and the run does not wait longer", async (context) => {
  const { root, runtime, control } = await project(context);
  control.hold("apps/web/index.ts", "structure");
  context.after(() => control.release("apps/web/index.ts"));
  const started = Date.now();
  const result = await runDependents(root, undefined, { runtime, graphWaitMs: 5000 });
  assert.ok(Date.now() - started < 60000);
  // Builds run one at a time, the declared components in declaration order and the root component last, so every build queued behind web's waits with it.
  const unread = result.unreadCode.map((item) => item.component);
  assert.ok(unread.includes("shop/web"), JSON.stringify(result.unreadCode));
  assert.equal(unread.includes("shop/shared") || unread.includes("shop/billing"), false, "builds queued before web are read");
  for (const item of result.unreadCode) assert.match(item.reason, /not ready/i);
  assert.deepEqual(result.components.map((item) => item.name), ["shop/billing"]);
});
