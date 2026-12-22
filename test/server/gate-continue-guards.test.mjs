import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { appendFile, mkdir, realpath, rm } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { CLOUD_ENV, INITIATIVE, apply, askGate, askedGate, askerFixture, askerServer, card, claudeConfig, continueAction, continuationRecord, target } from "./fixtures/answer-continues.mjs";
import { CLAUDE_CLIENT, CLAUDE_SESSION } from "./fixtures/gate-askers.mjs";
import { answeredApproval } from "./fixtures/approval-askers.mjs";
import { archiveProject } from "./fixtures/archived-launches.mjs";
import { actionOf, listing, pageSession, startActionReview } from "./fixtures/review-actions.mjs";
import { answerGate, browserRequest, eventually, isolateGit } from "./fixtures/workspace-artifacts.mjs";
import { settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §25, §26, §32, §33.
// Contract: docs/plans/answer-continues-work/slice.md clauses 1, 10, 11, 13, and 15.
// The guards around continuing an answer without a confirmation: one continuation of a gate at a time on this computer, also from
// two checkouts that share one record store, a refused
// answer that never puts back a claim over a later record, a launched session's own gate left to that session, an approval without
// a recorded asker that still shows its continuation, and the site check on the session route.

const posixOnly = process.platform === "win32" ? "the stub hosts and dialogs are POSIX scripts" : false;
const LAUNCHED_ASKER = "Prism launched the session that asked, so answering resumes it from its launched session.";
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

test("two presses of Try again on one gate send one wake, and the record keeps the first continuation", { skip: posixOnly }, async (t) => {
  const { s, id, review } = await askedGate(t, { env: CLOUD_ENV });
  await s.setWake({ code: 1, stderr: "Error: not signed in" });
  const answered = await apply(review.base, { action: "gate.answer", target: target(id), input: { choice: "drop" }, revision: actionOf(await listing(review.base, target(id), review.headers), "gate.answer").revision }, review.headers);
  assert.equal(answered.json.continuation.state, "failed", answered.text);
  await s.setWake({ code: 0 });
  // Both presses read the same listing, as a double click or a second tab does.
  // Identical action requests in flight apply once and both get its result (store-read-performance.md §13).
  const { revision } = await continueAction(review, id);
  const press = () => apply(review.base, { action: "gate.continue", target: target(id), input: {}, revision }, review.headers);
  const results = await Promise.all([press(), press()]);
  const statuses = results.map((result) => result.status).sort();
  assert.ok(JSON.stringify(statuses) === "[200,409]" || (JSON.stringify(statuses) === "[200,200]" && results[0].text === results[1].text), results.map((result) => result.text).join("\n"));
  assert.equal((await settled(() => s.wakes(), (list) => list.length >= 2)).length, 2, "the answer's failed wake and one more");
  const record = continuationRecord(s.root, id);
  assert.deepEqual([record.kind, record.state], ["wake", "delivered"]);
});

// The continuation records of a gate anywhere below a folder, such as a record store.
function continuationFiles(folder, gate) {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name === `${gate}.json` && path.basename(entry.parentPath ?? entry.path) === "continuations")
    .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name));
}

test("two checkouts that share a record store press Continue on one failed gate at once and send one wake", { skip: posixOnly }, async (t) => {
  const s = await askerFixture(t, { dialog: { code: 1 } });
  s.env.CLAUDE_CONFIG_DIR = await claudeConfig(path.dirname(s.app));
  // The fixture's checkout keeps its records in a record store, and a second worktree of the same repository shares that store.
  const store = path.join(path.dirname(s.app), "store");
  await mkdir(store, { recursive: true });
  await appendFile(path.join(s.root, ".prism", "workflow.md"), `\n## Workspace\n- Store: ${await realpath(store)}\n- Repository: project\n`);
  const git = (...args) => execFileSync("git", args, { cwd: s.root, stdio: "pipe" });
  git("add", "-A", "--", ".", ":!.prism");
  git("add", "-f", ".prism/workflow.md");
  git("commit", "-q", "-m", "configure Prism");
  const other = path.join(path.dirname(s.app), "other");
  git("worktree", "add", "-q", "-b", "other", other);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: CLOUD_ENV });
  const id = await askGate(server);
  const first = await s.page();
  await settled(async () => (await card(first, id))?.asker, Boolean);
  const started = await startActionReview(t, await realpath(other));
  const second = { ...started, headers: await pageSession(started.review, started.opened) };
  await s.setWake({ code: 1, stderr: "Error: not signed in" });
  const answered = await apply(first.base, { action: "gate.answer", target: target(id), input: { choice: "drop" }, revision: actionOf(await listing(first.base, target(id), first.headers), "gate.answer").revision }, first.headers);
  assert.equal(answered.json.continuation.state, "failed", answered.text);
  const [record] = continuationFiles(store, id);
  assert.ok(record, "the continuation record is in the shared store");
  // The wake takes a moment, so the two presses overlap unless the second waits for the first.
  await s.setWake({ code: 0, hold: 300 });
  const actions = await Promise.all([continueAction(first, id), continueAction(second, id)]);
  assert.deepEqual(actions.map((action) => action.available), [true, true], "both checkouts offer Try again on the failed continuation");
  const results = await Promise.all([first, second].map((review, index) => apply(review.base, { action: "gate.continue", target: target(id), input: {}, revision: actions[index].revision }, review.headers)));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409], results.map((result) => result.text).join("\n"));
  const winner = results.find((result) => result.status === 200).json.continuation;
  assert.equal((await settled(() => s.wakes(), (list) => list.length >= 2)).length, 2, "the answer's failed wake and one more");
  const kept = JSON.parse(readFileSync(record, "utf8"));
  assert.deepEqual([kept.kind, kept.state, kept.at], ["wake", "delivered", winner.at]);
});

test("a refused answer puts back the record its claim replaced only while the record still holds that claim", { skip: posixOnly }, async (t) => {
  const { s, id } = await askedGate(t, { env: CLOUD_ENV });
  const { claimContinuation, finishContinuation, readContinuation, restoreContinuation } = await import("../../dist/server/workflow/gate-continuations.mjs");
  const key = { initiative: INITIATIVE, gate: id };
  const env = { ...process.env, PRISM_REVIEW_APP_DIR: s.app };
  // The winner claims and finishes after the loser claimed, so the loser's refusal must leave the winner's record.
  const first = await claimContinuation(s.root, key, "a".repeat(32), env);
  const second = await claimContinuation(s.root, key, "b".repeat(32), env);
  await finishContinuation(s.root, key, first.record, { state: "started", kind: "new-session", reason: null });
  await restoreContinuation(s.root, key, second.record, second.previous);
  assert.deepEqual([(await readContinuation(s.root, key)).state, (await readContinuation(s.root, key)).nonce], ["started", first.record.nonce]);
  // A claim that is still the record is put back to what it replaced.
  const third = await claimContinuation(s.root, key, "c".repeat(32), env);
  await restoreContinuation(s.root, key, third.record, third.previous);
  assert.equal((await readContinuation(s.root, key)).nonce, first.record.nonce);
});

test("a gate that a running launched session marked continues from that session, and Continue says so", { skip: posixOnly }, async (t) => {
  const s = await archiveProject(t);
  const launch = await s.launch("running");
  await s.markGate(launch, s.gateIds.decision);
  const reference = `gate:${INITIATIVE}/${s.gateIds.decision}`;
  const answer = actionOf(await listing(s.base, reference, s.headers), "gate.answer");
  const answered = await apply(s.base, { action: "gate.answer", target: reference, input: { choice: "drop" }, revision: answer.revision }, s.headers);
  assert.equal(answered.status, 200, answered.text);
  assert.equal(answered.json.continuation, null, "the launched session reads the answer, so nothing else continues it");
  const action = actionOf(await listing(s.base, reference, s.headers), "gate.continue");
  assert.deepEqual([action.available, action.reason], [false, LAUNCHED_ASKER]);
});

// The shared asker record of an approval gate in the store, as an earlier release or a lost record leaves none.
function askerFiles(folder, gate) {
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name === `${gate}.json` && path.basename(entry.parentPath ?? entry.path) === "approval-askers") found.push(path.join(entry.parentPath ?? entry.path, entry.name));
  }
  return found;
}

test("an answered approval without a recorded asker lists in Attention with its continuation, and its Continue says why", { skip: posixOnly }, async (t) => {
  const { gate, review, place } = await answeredApproval(t, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION }, initiative: null, answer: false });
  const files = askerFiles(place.store, gate);
  assert.equal(files.length, 1, "the ask recorded its asker in the store");
  await rm(files[0]);
  const answered = await answerGate(review, { id: gate, choice: "approve" });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.deepEqual([answered.body.continuation.kind, answered.body.continuation.state], [null, "none"]);
  const item = await eventually(async () => (await browserRequest(review, "/api/entity?ref=attention")).body.data.answered.find((entry) => entry.id === gate), 30000, "the approval lists under Answered");
  assert.equal(item.continuation.state, "none");
  const listed = await browserRequest(review, `/api/actions?target=${encodeURIComponent(`approval:${gate}`)}`);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const action = listed.body.actions.find((entry) => entry.id === "gate.continue");
  assert.equal(action.available, false);
  assert.match(action.reason, /^Nothing continues the work from this computer: /);
});

function putSession(base, headers) {
  const url = new URL(`${base.replace(/\/$/, "")}/api/session`);
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method: "PUT", headers }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, text }));
    });
    request.on("error", reject);
    request.end(JSON.stringify({ openTabs: ["roadmap"], activeTab: "roadmap" }));
  });
}

test("the session route refuses a request that is not the review page's own before it changes the session", { skip: posixOnly }, async (t) => {
  const { review } = await askedGate(t, { env: null });
  const own = new URL(review.base).origin;
  for (const headers of [
    { "Content-Type": "text/plain" },
    { "Content-Type": "application/json", Origin: "http://127.0.0.1:1" },
    { "Content-Type": "application/json", "Sec-Fetch-Site": "same-site", Origin: own },
    { "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" }
  ]) {
    const refused = await putSession(review.base, headers);
    assert.equal(refused.status, 403, `${JSON.stringify(headers)}: ${refused.text}`);
    assert.equal(JSON.parse(refused.text).code, "origin_refused");
  }
  assert.equal((await putSession(review.base, { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", Origin: own })).status, 200);
});
