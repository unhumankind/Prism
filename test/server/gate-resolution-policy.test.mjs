import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { INITIATIVE, MACHINE, actionOf, apply, autonomyPath, change, coordination, listing, readJson, refusal, resolutionPath, resolutionProject, result } from "./fixtures/gate-resolutions.mjs";
import { authorOf } from "./fixtures/review-actions.mjs";

// Requirements: docs/requirements/gate-resolution.md §3, §15, §16.
// Contract: docs/plans/shared-gate-resolution/slice.md clauses 17, 21, 22, 31, and 34.
// Autonomy settles only the gates that it covers, each policy resolution names the autonomy entry that put it in force,
// and every change of autonomy records who set it, an agent named as the setter when no person's answer stands behind it.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const skill = (name) => readFileSync(fileURLToPath(new URL(`../../skills/${name}/SKILL.md`, import.meta.url)), "utf8");
const DECISION = {
  op: "decide",
  question: "Park the roadmap entry chore-work-items or leave it in Later?",
  context: "The run found that chore-work-items overlaps this initiative. Parking it can be undone with one roadmap operation.",
  options: [{ id: "park", label: "Park it", consequence: "The entry moves to Parked." }, { id: "keep", label: "Leave it", consequence: "The entry stays in Later." }],
  recommended: { option: "park", reason: "The overlap is complete." },
  choice: "park",
  reason: "The overlap is complete, and a roadmap move can be undone."
};
const DESIGN = { op: "decide", kind: "visual-review", slice: INITIATIVE, question: "Accept the design of Export reports?", artifacts: ["docs/plans/reports/slice.md"], choice: "approve", reason: "The design changes no requirement, adds no ADR, and reports no open question." };
const entries = (root) => readJson(autonomyPath(root))?.entries ?? [];

test("clause 21: an agent's change of autonomy records an agent entry, and an unchanged value records none", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  result(await change(server, { settings: { autonomy: "full" } }));
  const file = readJson(autonomyPath(root));
  assert.deepEqual([file.schemaVersion, file.setting, file.entries.length], [1, "autonomy", 1]);
  const [entry] = file.entries;
  assert.match(entry.id, /^setting-[0-9a-f]{16}$/);
  assert.deepEqual([entry.value, entry.resolver, entry.evidence, entry.strength, entry.identity], ["full", "agent", { reason: null }, "recorder-word", null]);
  assert.deepEqual([entry.recordedBy.machine, entry.recordedBy.harness], [MACHINE, "Claude Code"]);
  result(await change(server, { settings: { autonomy: "full" } }));
  assert.equal(entries(root).length, 1, "writing the same value records no new entry");
  const read = await coordination(server);
  assert.equal(read.settingResolutions.autonomy.id, entry.id);
  assert.equal(read.settingResolutions.autonomy.recorded, true);
});

test("clause 21: the review app's autonomy action records a review app entry, and Prism keeps the person's value over an agent's", { skip: posixOnly }, async (t) => {
  const { server, review, root } = await resolutionProject(t);
  result(await change(server, { settings: { autonomy: "conservative" } }));
  const target = `initiative:${INITIATIVE}`;
  const action = actionOf(await listing(review.base, target, review.headers), "initiative.autonomy");
  const applied = await apply(review.base, { action: "initiative.autonomy", target, input: { value: "broad" }, revision: action.revision }, review.headers);
  assert.equal(applied.status, 200, applied.text);
  const history = (await coordination(server)).state.history.find((item) => item.action === "initiative.autonomy");
  const latest = entries(root).at(-1);
  assert.deepEqual([latest.value, latest.resolver, latest.evidence], ["broad", "review-app", { entry: history.id, by: authorOf(root) }]);
  const count = entries(root).length;
  const kept = result(await change(server, { settings: { autonomy: "full" } }));
  assert.ok(kept.keptSettings?.some((item) => item.setting === "autonomy"), "Prism keeps the person's value");
  assert.equal(entries(root).length, count, "a kept value records no entry");
});

test("clauses 14, 21: the person's quoted words set autonomy only where no review app is reachable", { skip: posixOnly }, async (t) => {
  const cloud = await resolutionProject(t, { env: { CLAUDE_CODE_REMOTE: "true" }, page: false });
  result(await change(cloud.server, { settings: { autonomy: "full" }, settingQuote: "Run it with full autonomy." }));
  assert.deepEqual([entries(cloud.root).at(-1).resolver, entries(cloud.root).at(-1).evidence], ["quoted-answer", { quote: "Run it with full autonomy." }]);
  const local = await resolutionProject(t, { page: false });
  const refused = refusal(await change(local.server, { settings: { autonomy: "full" }, settingQuote: "Run it with full autonomy." }));
  assert.equal(refused.code, "quote_refused");
  assert.equal(existsSync(autonomyPath(local.root)), false, "the refused change records nothing");
});

test("clause 22: without entries, who set autonomy reads from the person's mark, an agent's stored value, or the default", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  const folder = path.join(root, ".prism/initiatives", INITIATIVE);
  await mkdir(folder, { recursive: true });
  const at = "2026-11-01T10:00:00.000Z";
  const by = { name: "Grace Hopper", email: "grace@example.com", checkout: "reports/main on far" };
  const base = { schemaVersion: 1, active: [], pending: [], next: [], evidence: [], closed: [] };
  const write = (state) => writeFile(path.join(folder, "state.json"), `${JSON.stringify({ ...base, ...state }, null, 2)}\n`);
  await write({ settings: { autonomy: "full" }, personSettings: { autonomy: { at, entry: "d".repeat(32) } }, history: [{ id: "d".repeat(32), action: "initiative.autonomy", target: `initiative:${INITIATIVE}`, before: "conservative", after: "full", at, by }] });
  let setter = (await coordination(server)).settingResolutions.autonomy;
  assert.deepEqual([setter.resolver, setter.evidence, setter.value, setter.at, setter.recorded], ["review-app", { entry: "d".repeat(32), by }, "full", at, false]);
  await write({ settings: { autonomy: "full" }, history: [] });
  setter = (await coordination(server)).settingResolutions.autonomy;
  assert.deepEqual([setter.resolver, setter.evidence, setter.recorded], ["agent", { reason: null }, false]);
  await write({ settings: {}, history: [] });
  assert.equal((await coordination(server)).settingResolutions.autonomy, null);
  assert.equal(existsSync(autonomyPath(root)), false, "reading writes no entry");
});

test("clauses 17, 22: an entry that is not the autonomy in force never names who set it, and a policy resolution never names it", { skip: posixOnly }, async (t) => {
  const mark = "e".repeat(32);
  const by = { name: "Grace Hopper", email: "grace@example.com", checkout: "reports/main on far" };
  const base = { schemaVersion: 1, active: [], pending: [], next: [], evidence: [], closed: [] };
  const personBroad = { settings: { autonomy: "broad" }, personSettings: { autonomy: { at: "2026-11-01T10:00:00.000Z", entry: mark } }, history: [{ id: mark, action: "initiative.autonomy", target: `initiative:${INITIATIVE}`, before: "conservative", after: "broad", at: "2026-11-01T10:00:00.000Z", by, via: "review-app" }] };
  const recorder = { machine: "near", harness: "Claude Code", checkout: null };
  const agentFull = { id: "setting-00000000000000a1", value: "full", resolver: "agent", evidence: { reason: null }, strength: "recorder-word", identity: null, recordedBy: recorder, at: "2026-11-01T10:05:00.000Z" };
  const agentEarlierBroad = { ...agentFull, id: "setting-00000000000000a0", value: "broad", at: "2026-11-01T09:00:00.000Z" };
  const personEntry = { id: "setting-00000000000000b1", value: "broad", resolver: "review-app", evidence: { entry: mark, by }, strength: "recorder-word", identity: null, recordedBy: { machine: "far", harness: null, checkout: "reports/main" }, at: "2026-11-01T10:00:00.000Z" };
  const cases = [
    // The person's broad is in force, while the only entry is an agent's full that a failed entry write or an earlier release left last.
    ["a failed entry write", personBroad, [agentFull], { id: null, resolver: "review-app", evidence: { entry: mark, by }, recorded: false }],
    // A store sync kept the person's broad and left an agent's full entry after the person's own entry.
    ["a store sync", personBroad, [personEntry, agentFull], { id: personEntry.id, resolver: "review-app", evidence: personEntry.evidence, recorded: true }],
    // No person's mark: an earlier release changed autonomy to broad without an entry after an agent's full, so no entry is in force, not even an older broad.
    ["an earlier release", { settings: { autonomy: "broad" }, history: [] }, [agentEarlierBroad, agentFull], { id: null, resolver: "agent", evidence: { reason: null }, recorded: false }]
  ];
  for (const [situation, state, recorded, expected] of cases) {
    const { server, root } = await resolutionProject(t, { page: false });
    const folder = path.join(root, ".prism/initiatives", INITIATIVE);
    await mkdir(path.join(folder, "settings"), { recursive: true });
    await writeFile(path.join(folder, "state.json"), `${JSON.stringify({ ...base, ...state }, null, 2)}\n`);
    await writeFile(autonomyPath(root), `${JSON.stringify({ schemaVersion: 1, setting: "autonomy", entries: recorded }, null, 2)}\n`);
    const setter = (await coordination(server)).settingResolutions.autonomy;
    assert.deepEqual({ id: setter.id, value: setter.value, resolver: setter.resolver, evidence: setter.evidence, recorded: setter.recorded }, { ...expected, value: "broad" }, situation);
    result(await change(server, { gateOperations: [DESIGN] }));
    const record = readJson(resolutionPath(root, (await coordination(server)).state.closed.at(-1).id));
    assert.deepEqual(record.evidence, { policy: "autonomy", value: "broad", setting: expected.id }, situation);
  }
});

test("clauses 17, 31: a decision under full autonomy records a policy resolution that names the autonomy entry in force", { skip: posixOnly }, async (t) => {
  const { server, root } = await resolutionProject(t, { page: false });
  result(await change(server, { settings: { autonomy: "full" } }));
  const setting = entries(root).at(-1).id;
  const decided = result(await change(server, { gateOperations: [DECISION] }));
  const id = (await coordination(server)).state.closed.at(-1).id;
  const record = readJson(resolutionPath(root, id));
  assert.deepEqual([record.resolver, record.outcome, record.choice, record.evidence], ["policy", "answered", "park", { policy: "autonomy", value: "full", setting }]);
  assert.deepEqual(decided.resolutions[id].words, {
    resolver: "Full autonomy settled this without asking.",
    evidence: `An agent on ${MACHINE} set autonomy to full.`,
    strength: `Not proven: this rests on the word of the agent on ${MACHINE}.`
  });
});

test("clause 17: autonomy settles a design gate under broad or full autonomy, without a choice on the closed gate", { skip: posixOnly }, async (t) => {
  for (const autonomy of ["broad", "full"]) {
    const { server, root } = await resolutionProject(t, { page: false });
    result(await change(server, { settings: { autonomy } }));
    result(await change(server, { gateOperations: [DESIGN] }));
    const gate = (await coordination(server)).state.closed.at(-1);
    assert.deepEqual([gate.kind, gate.slice, gate.choice, gate.answer], ["visual-review", INITIATIVE, undefined, undefined]);
    assert.equal(gate.reason, `${autonomy === "full" ? "Full" : "Broad"} autonomy accepted this design without asking.`);
    const record = readJson(resolutionPath(root, gate.id));
    assert.deepEqual([record.resolver, record.choice, record.evidence.value], ["policy", "approve", autonomy]);
  }
});

test("clauses 15, 17: a policy that is not in force, or a gate kind it does not cover, is refused and nothing changes", { skip: posixOnly }, async (t) => {
  const cases = [
    ["conservative", DESIGN, "policy_not_in_force"],
    ["broad", DECISION, "autonomy_not_full"],
    ["full", { ...DESIGN, kind: "correctness", choice: undefined }, "policy_not_covering"],
    ["full", { ...DESIGN, kind: "assistance", choice: undefined }, "policy_not_covering"]
  ];
  for (const [autonomy, operation, code] of cases) {
    const { server, root } = await resolutionProject(t, { page: false });
    result(await change(server, { settings: { autonomy } }));
    const before = await coordination(server);
    const refused = refusal(await change(server, { gateOperations: [JSON.parse(JSON.stringify(operation))] }));
    assert.equal(refused.code, code, `${autonomy} ${operation.kind ?? "decision"}`);
    const after = await coordination(server);
    assert.equal(after.revision, before.revision);
    assert.equal(existsSync(path.join(root, ".prism/initiatives", INITIATIVE, "resolutions")), false);
  }
});

test("clause 34: orchestration records design gates that autonomy accepts and quotes the person's autonomy words only where unreachable", () => {
  const orchestrate = skill("orchestrate");
  assert.match(orchestrate, /`decide`[^\n]*`visual-review`/);
  assert.match(orchestrate, /`settingQuote`/);
  const workflow = skill("workflow");
  assert.match(workflow, /\| Undoable step \|[^\n]*policy/);
});
