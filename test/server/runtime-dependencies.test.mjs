import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { commitAll, derivedProject, edges, finish, oneSlice, runDependents, tested, write } from "./fixtures/derived-dependencies.mjs";
import { prismServer } from "./fixtures/repository-checkouts.mjs";

// Requirements: docs/requirements/component-dependencies.md §4, §5, §6.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 25-27; each test names the clauses it checks at the start of its title.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-runtime-dependencies-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
test.after(() => rm(privateData, { recursive: true, force: true }));

const COMPONENTS = tested({ payments: "services/payments", orders: "services/orders", mail: "services/mail", docs: "handbook" });
const FILES = {
  "services/payments/routes.ts": 'route("POST", "/payments/charge");\n',
  "services/orders/client.ts": 'await fetch(`${base}/payments/charge`, { method: "POST" });\n',
  "services/mail/listen.ts": 'subscribe("payments.refunded");\n'
};
const CHARGE = { component: "orders", dependsOn: "payments", file: "services/orders/client.ts", evidence: "/payments/charge" };
const structured = (response) => {
  assert.equal(response.error, undefined, response.error?.message);
  return response.result.structuredContent ?? JSON.parse(response.result.content[0].text);
};

async function finished(context, runtimeDependencies) {
  const root = await derivedProject(context, { components: COMPONENTS, files: FILES, runtimeDependencies });
  await oneSlice(root, { component: "payments", change: "services/payments/routes.ts", test: "services/payments/test/payments.test.mjs" });
  await finish(root);
  return root;
}

test("clause 26: a recorded runtime dependency whose file holds its evidence counts, with that evidence", async (context) => {
  const root = await finished(context, [CHARGE]);
  const result = await runDependents(root);
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  assert.deepEqual(result.components.map((item) => item.name), ["shop/orders"]);
  assert.deepEqual(edges(result), [["shop/orders", "shop/payments", [["runtime", "services/orders/client.ts", "/payments/charge"]]]]);
  assert.deepEqual(result.droppedRuntime, []);
});

test("clause 27: a runtime dependency whose evidence, file, or component is gone at the tested commit is dropped and named, and stays in the configuration", async (context) => {
  const entries = [
    CHARGE,
    { component: "mail", dependsOn: "payments", file: "services/mail/listen.ts", evidence: "payments.captured" },
    { component: "docs", dependsOn: "payments", file: "handbook/payments.md", evidence: "/payments/charge" },
    { component: "ghost", dependsOn: "payments", file: "services/ghost/x.ts", evidence: "/payments" }
  ];
  const root = await finished(context, entries);
  // An uncommitted edit is not the tested commit, so the charge evidence still counts.
  await write(root, { "services/orders/client.ts": "// moved\n" });
  const result = await runDependents(root);
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  assert.deepEqual(result.components.map((item) => item.name), ["shop/orders"]);
  assert.deepEqual(result.droppedRuntime.map((item) => [item.component, item.dependsOn, item.file, item.evidence, item.reason]), [
    ["mail", "payments", "services/mail/listen.ts", "payments.captured", "evidence_missing"],
    ["docs", "payments", "handbook/payments.md", "/payments/charge", "file_missing"],
    ["ghost", "payments", "services/ghost/x.ts", "/payments", "component_unknown"]
  ]);
  commitAll(root, "move the charge call");
  const after = await runDependents(root);
  assert.equal(after.status, "no_dependents");
  assert.equal(after.droppedRuntime[0].reason, "evidence_missing");
  assert.match(await readFile(path.join(root, ".prism/workflow.yaml"), "utf8"), /payments\.captured/, "a dropped entry stays where it was recorded");
});

test("clause 25: agents record runtime dependencies through the settings, which check each entry", async (context) => {
  const root = await derivedProject(context, { components: COMPONENTS, files: FILES });
  const prism = await prismServer(context, root);
  let current = structured(await prism.call("get_project_settings"));
  const setting = current.settings.find((item) => item.key === "runtimeDependencies");
  assert.deepEqual([setting?.label, setting?.value, setting?.kept], ["Runtime dependencies", [], "repository"]);
  const invalid = [
    { ...CHARGE, component: "ghost" },
    { ...CHARGE, dependsOn: "shop/ghost" },
    { ...CHARGE, dependsOn: "orders" },
    { ...CHARGE, file: "services/payments/routes.ts" },
    { ...CHARGE, file: "/etc/passwd" },
    { ...CHARGE, evidence: "" },
    { ...CHARGE, evidence: "two\nlines" },
    { ...CHARGE, evidence: "x".repeat(201) }
  ];
  for (const entry of invalid) {
    const response = await prism.call("update_project_settings", { expectedRevision: current.revision, operations: [{ op: "set", key: "runtimeDependencies", value: [entry] }] });
    assert.ok(response.error, JSON.stringify(entry));
    assert.equal(response.error.data?.code, "setting_invalid");
    assert.deepEqual([response.error.data.key, response.error.data.rule], ["runtimeDependencies", "runtime_dependency"], JSON.stringify(entry));
  }
  const value = [CHARGE, { component: "shop/mail", dependsOn: "payments", file: "services/mail/listen.ts", evidence: "payments.refunded" }];
  const answer = structured(await prism.call("update_project_settings", { expectedRevision: current.revision, operations: [{ op: "set", key: "runtimeDependencies", value }] }));
  assert.deepEqual(answer.settings.find((item) => item.key === "runtimeDependencies").value, value);
  const text = await readFile(path.join(root, ".prism/workflow.yaml"), "utf8");
  assert.match(text, /runtimeDependencies:/);
  assert.match(text, /payments\.refunded/);
  current = structured(await prism.call("get_project_settings"));
  assert.deepEqual(current.settings.find((item) => item.key === "runtimeDependencies").value, value);
});
