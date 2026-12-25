import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { closeTakenGate, updateCoordinationState } from "../../dist/server/workflow/state.mjs";

// Requirements: docs/requirements/late-gate-answers.md §53.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clause 7.
// A change made at a revision that only take closings moved past applies, and telling so costs one look at the state, never a search
// over the states that the takes could have come from, so a stale change against a state near 1 MiB is answered at once.

const stateFile = (target) => path.join(target.projectRoot, ".prism/initiatives", target.initiative, "state.json");
const ask = (index) => ({ op: "ask", kind: "decision", question: `Question ${index}?`, context: `${index} `.padEnd(7900, "c"), artifacts: [], options: [{ id: "yes", label: "Yes", consequence: "Do it." }, { id: "no", label: "No", consequence: "Hold it." }], recommended: { option: "yes", reason: "It helps." } });

test("clause 7: a stale change against a state near 1 MiB after five takes is answered within 500 ms", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "prism-taken-timing-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const target = { projectRoot: root, initiative: "demo" };
  let revision = null;
  const ids = [];
  for (let batch = 0; batch < 12; batch += 1) {
    const changed = await updateCoordinationState({ ...target, expectedRevision: revision, changes: { gateOperations: Array.from({ length: 10 }, (_, index) => ask(batch * 10 + index)) } });
    revision = changed.revision;
    ids.push(...changed.openedGates.map((gate) => gate.id));
  }
  assert.ok(Buffer.byteLength(await readFile(stateFile(target), "utf8")) > 900 * 1024, "the state is near its 1 MiB bound");
  const stale = revision;
  for (const id of ids.slice(0, 5)) assert.equal(await closeTakenGate(root, "demo", id, new Date().toISOString()), true);

  const started = performance.now();
  await assert.rejects(
    updateCoordinationState({ ...target, expectedRevision: "f".repeat(64), changes: { gateOperations: [{ op: "resolve", id: ids[0], reason: "Acted on it." }], next: ["Go on."] } }),
    (caught) => caught.code === "revision_conflict"
  );
  assert.ok(performance.now() - started < 500, "a revision that no take moved past conflicts at once");
  const applied = await updateCoordinationState({ ...target, expectedRevision: stale, changes: { gateOperations: [{ op: "resolve", id: ids[0], reason: "Acted on it." }], next: ["Go on."] } });
  assert.deepEqual([applied.alreadyClosed.map((gate) => gate.id), applied.state.next], [[ids[0]], ["Go on."]]);
});
