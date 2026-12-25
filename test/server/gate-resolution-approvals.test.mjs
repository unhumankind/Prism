import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { browserRequest, checkout, eventually, isolateGit, ok, requirementFile, reviewBrowser, server, workspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { CLAUDE_CLIENT, CLAUDE_SESSION } from "./fixtures/gate-askers.mjs";
import { answeredApproval, FILE } from "./fixtures/approval-askers.mjs";
import { askingOf } from "./fixtures/gate-resolutions.mjs";

// Requirements: docs/requirements/gate-resolution.md §1, §10, §19, §20, §22, §23.
// Contract: docs/plans/shared-gate-resolution/slice.md clauses 23 and 24.
// A requirement's or ADR's approval gate ends in the same resolution form as every other gate, recorded beside the gate in the
// store, and get_artifact and an artifact wait report it.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));
const ASKER = { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } };
const MACHINE = os.hostname().split(".")[0] || "an unnamed host";
// Each asking of an approval gate keeps its resolution in a file of its own, named by the asking, in the gate's folder.
const stored = (place, gate) => path.join(place.store, "approval-resolutions", gate);
function readStored(place, gate) {
  if (!existsSync(stored(place, gate))) return null;
  const names = readdirSync(stored(place, gate));
  assert.equal(names.length, 1, "one asking of the gate has a resolution");
  const record = JSON.parse(readFileSync(path.join(stored(place, gate), names[0]), "utf8"));
  assert.equal(names[0], `${askingOf(record.askedAt)}.json`, "the record lies at the path of the asking it names");
  return record;
}

test("clauses 23, 24: an answer in the review app records a review app resolution, which get_artifact reports with the answer", { skip: posixOnly }, async (t) => {
  const { gate, place, prism } = await answeredApproval(t, ASKER);
  const record = readStored(place, gate);
  assert.ok(record, "the approval's resolution sits in the store beside the gate");
  assert.deepEqual([record.gate, record.target, record.kind, record.outcome, record.resolver, record.choice, record.note, record.strength], [gate, `approval:${gate}`, "approval", "answered", "review-app", "request-changes", "Billing must cover refunds; continue the ideation.", "recorder-word"]);
  assert.equal(record.recordedBy.machine, MACHINE);
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  assert.equal(read.latestAnswer.resolution.resolver, "review-app");
  assert.equal(read.latestAnswer.resolution.evidence.entry, read.latestAnswer.entry, "the resolution names the history entry that applied the answer");
  assert.equal(read.latestAnswer.resolution.evidence.by.name, "Ada Reviewer");
  assert.equal(read.latestAnswer.resolution.words.resolver, `Ada Reviewer answered in the review app on ${MACHINE}.`);
  assert.equal(read.latestAnswer.resolution.recorded, true);
});

test("clause 24: a wait on the artifact returns the answered approval with its resolution", { skip: posixOnly }, async (t) => {
  const { gate, prism } = await answeredApproval(t, ASKER);
  const waited = ok(await prism.call("wait_for_user_gate", { artifact: FILE, gateId: gate, maxWaitMinutes: 1 }));
  assert.equal(waited.status, "answered");
  const returned = waited.answered.find((item) => item.id === gate);
  assert.deepEqual([returned.resolution.resolver, returned.resolution.choice], ["review-app", "request-changes"]);
});

test("clause 23: a newer approval supersedes an open one, which ends as an agent's closing naming the newer gate", { skip: posixOnly }, async (t) => {
  const place = await workspace(t);
  const api = await checkout(place, "api");
  const prism = await server(t, place, api, ASKER);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const first = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, question: "Approve billing?", context: "Billing." }] })).artifacts[0].gate;
  const second = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, question: "Approve billing now?", context: "Billing, again." }] })).artifacts[0].gate;
  const record = readStored(place, first);
  assert.deepEqual([record.resolver, record.outcome, record.evidence], ["agent", "closed", { reason: `A newer approval ${second} replaced this question.` }]);
  assert.equal(readStored(place, second), null, "the open approval has no resolution yet");
});

test("clause 23: withdrawing an approval in the review app records a closed review app resolution", { skip: posixOnly }, async (t) => {
  const { gate, place, review } = await answeredApproval(t, { ...ASKER, answer: false });
  const target = `approval:${gate}`;
  let action;
  await eventually(async () => (action = (await browserRequest(review, `/api/actions?target=${encodeURIComponent(target)}`)).body.actions?.find((item) => item.id === "gate.withdraw")) !== undefined, 30000, "the approval lists Withdraw");
  const applied = await browserRequest(review, "/api/actions/apply", { method: "POST", body: { action: "gate.withdraw", target, input: {}, revision: action.revision } });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const record = readStored(place, gate);
  assert.deepEqual([record.resolver, record.outcome, record.choice], ["review-app", "closed", null]);
  assert.match(record.evidence.entry, /^[0-9a-f]{32}$/);
});

test("clauses 20, 23: an approval answered before resolutions existed reads in the shared form from its status record", { skip: posixOnly }, async (t) => {
  const { gate, place, prism } = await answeredApproval(t, ASKER);
  // A gate answered by an earlier release has its answer in the status record and no resolution beside it.
  await rm(stored(place, gate), { recursive: true, force: true });
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  const resolution = read.latestAnswer.resolution;
  assert.deepEqual([resolution.resolver, resolution.outcome, resolution.choice, resolution.strength, resolution.recorded], ["review-app", "answered", "request-changes", "recorder-word", false]);
  assert.equal(resolution.evidence.entry, read.latestAnswer.entry);
  assert.equal(existsSync(stored(place, gate)), false, "reading the earlier answer writes nothing");
});
