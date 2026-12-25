import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DESIGNER, DISCOVERER, INITIATIVE, answer, billingDiscovery, command, coordination, discoveryProject, prismServer, readJson, setAutonomy } from "./fixtures/test-commands.mjs";
import { workflow } from "./fixtures/components.mjs";

// Requirements: docs/requirements/test-discovery.md §1, §2, §3, §4, §7, §12, §13.
// Contract: docs/plans/slice-test-selection/slice.md clauses 1-9 and 12-17.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-test-command-records-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const RECORD = ".prism/test-commands/root/billing.json";

async function started(context, { autonomy = null } = {}) {
  const root = await discoveryProject(context);
  if (autonomy) await setAutonomy(root, autonomy);
  const server = await prismServer(context, root);
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  return { root, server };
}

const item = async (server, component = "billing") => (await server.tool(DESIGNER, "get_test_commands", { components: [component] })).components[0];

test("clauses 2-4: get_test_commands lists every component, root first, and reads configured lines as before", async (context) => {
  const configured = workflow({ components: "## Components\n- billing: packages/billing\n  - Test command: npm run check\n- web: apps/web\n- docs: handbook\n  - Test command: none yet\n", stack: "npm test" });
  const root = await discoveryProject(context, { config: configured });
  const server = await prismServer(context, root);
  const all = await server.tool(DESIGNER, "get_test_commands", {});
  assert.equal(all.repository, "root");
  assert.deepEqual(all.components.map((entry) => entry.component), ["root/root", "root/billing", "root/web", "root/docs"]);
  const [rootItem, billing, web, docs] = all.components;
  for (const key of ["component", "folder", "state", "command", "chosenBy", "sources", "reason", "needs", "missing", "gate", "note", "stale", "changedManifests", "recordedAt"]) assert.ok(Object.hasOwn(billing, key), key);
  assert.deepEqual([rootItem.state, rootItem.command, rootItem.folder, rootItem.chosenBy], ["configured", "npm test", "", "configuration"]);
  assert.deepEqual([billing.state, billing.command, billing.folder], ["configured", "npm run check", "packages/billing"]);
  assert.deepEqual([web.state, web.command, web.folder], ["configured", "npm test", ""], "a component without its own line runs the repository's command in the project root, as before");
  assert.deepEqual([docs.state, docs.command, docs.chosenBy], ["no-tests", null, null]);
  assert.equal(billing.stale, false, "a configured component has no entry to be stale against");

  const bare = await prismServer(context, await discoveryProject(context));
  const none = await item(bare, "root/billing");
  assert.deepEqual([none.state, none.command, none.chosenBy, none.gate], ["none", null, null, null]);
  const unknown = await bare.refused(DESIGNER, "get_test_commands", { components: ["billing", "payments"] }, "component_unknown");
  assert.ok(unknown.components.includes("root/billing"));
});

test("clauses 1, 8, 14, 17: a discovered command waits for the person under conservative autonomy and is kept in a shared record", async (context) => {
  const { root, server } = await started(context);
  const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  assert.equal(recorded.component, "root/billing");
  assert.equal(recorded.state, "pending");
  assert.equal(recorded.command, command("billing"));
  assert.match(recorded.entry, /^test-command-[0-9a-f]+$/);
  assert.match(recorded.gate, /^gate-[0-9a-f]+$/);
  assert.deepEqual(recorded.missing, []);
  const gate = (await coordination(root)).pending.find((pending) => pending.id === recorded.gate);
  assert.equal(gate.kind, "decision");
  assert.equal(gate.slice, INITIATIVE);
  assert.ok(gate.question.includes(command("billing")) && gate.question.includes("root/billing") && gate.question.includes("packages/billing"), gate.question);
  assert.ok(gate.context.includes("packages/billing/package.json"), "the context lists each source (§2)");
  assert.ok(gate.context.includes("The package's test script runs check.mjs"), "the context gives the agent's reason (§2)");
  assert.deepEqual(gate.options.map((option) => option.id), ["confirm", "reject"]);
  assert.equal(gate.recommended.option, "confirm");

  const pending = await item(server);
  assert.deepEqual([pending.state, pending.command, pending.chosenBy, pending.gate], ["pending", command("billing"), null, recorded.gate]);
  assert.deepEqual(pending.sources, ["packages/billing/package.json"]);
  const stored = await readJson(root, RECORD);
  assert.equal(stored.component, "root/billing");
  assert.equal(stored.entries.length, 1);
  assert.equal(stored.entries[0].id, recorded.entry);

  await answer(root, recorded.gate, "confirm");
  const confirmed = await item(server);
  assert.deepEqual([confirmed.state, confirmed.chosenBy], ["confirmed", "person"]);
  assert.equal((await coordination(root)).pending.some((pending) => pending.id === recorded.gate), false, "Prism closes the answered gate");
});

test("clause 17: a rejection keeps the person's note, and an answer with only a note leaves the command pending", async (context) => {
  const { root, server } = await started(context);
  const first = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await answer(root, first.gate, "reject", "Run the integration suite too: npm run test:all.");
  const rejected = await item(server);
  assert.deepEqual([rejected.state, rejected.note, rejected.command], ["rejected", "Run the integration suite too: npm run test:all.", command("billing")]);
  const second = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ command: `${command("billing")} --all` }));
  await answer(root, second.gate, null, "Which folder does it run in?");
  const unclear = await item(server);
  assert.deepEqual([unclear.state, unclear.note], ["pending", "Which folder does it run in?"]);
});

test("clause 16: a newer discovery replaces a pending one and closes its question", async (context) => {
  const { root, server } = await started(context);
  const first = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  const second = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ command: `${command("billing")} --ci` }));
  const state = await coordination(root);
  assert.equal(state.pending.some((gate) => gate.id === first.gate), false);
  assert.equal(state.closed.find((gate) => gate.id === first.gate)?.reason, "A newer discovery replaced this test command.");
  const latest = await item(server);
  assert.deepEqual([latest.state, latest.command, latest.gate], ["pending", `${command("billing")} --ci`, second.gate]);
  assert.equal((await readJson(root, RECORD)).entries.length, 2, "earlier entries stay in the record");
});

for (const autonomy of ["broad", "full"]) {
  test(`clause 15: under ${autonomy} autonomy the command is decided and the decision is kept as a closed gate`, async (context) => {
    const { root, server } = await started(context, { autonomy });
    const recorded = await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
    assert.equal(recorded.state, "decided");
    const state = await coordination(root);
    assert.deepEqual(state.pending ?? [], [], "no question opens");
    const closed = state.closed.find((gate) => gate.id === recorded.gate);
    assert.equal(closed.kind, "decision");
    assert.equal(closed.slice, INITIATIVE);
    assert.equal(closed.choice, "confirm");
    assert.equal(closed.reason, billingDiscovery().reason);
    assert.ok(closed.context.includes("packages/billing/package.json"));
    const decided = await item(server);
    assert.deepEqual([decided.state, decided.chosenBy, decided.reason], ["decided", "autonomy", billingDiscovery().reason]);
  });
}

test("clauses 12, 13: missing needs and a component without tests record no usable command", async (context) => {
  const { root, server } = await started(context);
  const needs = [{ kind: "service", name: "postgres", available: false }, { kind: "secret", name: "STRIPE_KEY", available: false }, { kind: "tool", name: "node", available: true }];
  const missing = await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ needs }));
  assert.equal(missing.state, "needs-missing");
  assert.deepEqual(missing.missing.map((need) => need.name), ["postgres", "STRIPE_KEY"]);
  assert.match(missing.message, /service postgres/);
  assert.match(missing.message, /secret STRIPE_KEY/);
  const assistance = (await coordination(root)).pending.find((gate) => gate.id === missing.gate);
  assert.equal(assistance.kind, "assistance");
  assert.ok(assistance.question.includes("postgres") && assistance.question.includes("STRIPE_KEY"));
  const read = await item(server);
  assert.deepEqual([read.state, read.command, read.chosenBy], ["needs-missing", null, null]);
  assert.deepEqual(read.missing.map((need) => need.name), ["postgres", "STRIPE_KEY"]);

  const empty = await server.tool(DISCOVERER, "record_test_command", { initiative: INITIATIVE, slice: INITIATIVE, component: "web", noTests: true, sources: ["apps/web/package.json"], reason: "The package has no test script and no test files." });
  assert.deepEqual([empty.state, empty.command, empty.gate], ["no-tests", null, null]);
  assert.equal((await item(server, "web")).state, "no-tests");
});

test("clause 9: invalid arguments, missing sources, and work Prism does not hold are refused and change nothing", async (context) => {
  const { root, server } = await started(context);
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ noTests: true }), "validation_failed");
  const neither = billingDiscovery();
  delete neither.command;
  await server.refused(DISCOVERER, "record_test_command", neither, "validation_failed");
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ command: "npm test\nrm -rf ." }), "validation_failed");
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ sources: ["../outside.json"] }), "validation_failed");
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ reason: "" }), "validation_failed");
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ slice: "no-such-slice" }), "validation_failed");
  const absent = await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ sources: ["packages/billing/package.json", "packages/billing/vitest.config.ts"] }), "test_source_missing");
  assert.deepEqual(absent.paths, ["packages/billing/vitest.config.ts"]);
  await server.refused(DISCOVERER, "record_test_command", billingDiscovery({ component: "payments" }), "component_unknown");
  const other = await prismServer(context, root);
  await other.refused({ ...DISCOVERER, sessionId: "019a-another-session", "x-codex-turn-metadata": { ...DISCOVERER["x-codex-turn-metadata"], session_id: "019a-another-session" } }, "record_test_command", billingDiscovery(), "slice_claimed");
  assert.equal(await readJson(root, RECORD), null, "no refused call wrote a record");
  assert.deepEqual((await coordination(root)).pending ?? [], [], "no refused call asked anything");
});

test("clause 6: get_test_commands marks a decided command stale when a manifest file of its component changes, appears, or disappears", async (context) => {
  const { root, server } = await started(context, { autonomy: "full" });
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ sources: ["packages/billing/package.json", "packages/billing/test/billing.test.mjs"] }));
  assert.equal((await item(server)).stale, false);
  await writeFile(path.join(root, "packages/billing/index.mjs"), "export const total = 2;\n");
  assert.equal((await item(server)).stale, false, "a file that is no manifest changes nothing");
  await writeFile(path.join(root, "packages/billing/vitest.config.mjs"), "export default {};\n");
  const appeared = await item(server);
  assert.equal(appeared.stale, true);
  assert.deepEqual(appeared.changedManifests, ["packages/billing/vitest.config.mjs"]);
  await rm(path.join(root, "packages/billing/vitest.config.mjs"));
  await writeFile(path.join(root, "packages/billing/test/billing.test.mjs"), "// changed\n");
  await writeFile(path.join(root, "packages/billing/Makefile"), "test:\n\tnode ../../check.mjs billing\n");
  const changed = await item(server);
  assert.deepEqual(changed.changedManifests, ["packages/billing/Makefile", "packages/billing/test/billing.test.mjs"], "a named source and a listed name both count, sorted");
});
