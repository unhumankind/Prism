import assert from "node:assert/strict";
import test from "node:test";
import { askRound, itemProject, question } from "./fixtures/work-items.mjs";

// Open work keeps an initiative from shipping but is not a problem with its records, so the roadmap page does not report it as one (issue #671).

test("an emerging item with an open shaping question has no record problem on the roadmap page, while get_roadmap still says why it cannot ship", async (context) => {
  const { root, call } = await itemProject(context, { browser: false });
  const [gate] = await askRound(call, "sync", [question("Do offline clients sync?")]);
  const derived = (await call("get_roadmap")).value.derived.find((item) => item.id === "sync");
  const diagnostic = derived.diagnostics.find((item) => item.code === "open_work");
  assert.ok(diagnostic, "get_roadmap still explains that open work keeps the item from shipping");
  assert.deepEqual(diagnostic.gates.map((item) => [item.id, item.answered]), [[gate, false]], "the open question is not answered yet");
  const { loadRoadmapView } = await import("../../dist/server/review/workspace-model.mjs");
  const item = (await loadRoadmapView(root)).items.find((entry) => entry.id === "sync");
  assert.equal(item.state, "emerging");
  assert.deepEqual(item.diagnostics, [], "open work is not a record problem");
  assert.deepEqual(item.shipBlockers.map((entry) => entry.code), ["open_work"], "the page keeps what keeps it from shipping apart from record problems");
});
