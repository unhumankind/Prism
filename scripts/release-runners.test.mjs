import test from "node:test";
import assert from "node:assert/strict";
import { judgeJobs, retryStrandedRun, verifyVerdict } from "./release-runners.mjs";

const context = { repo: { owner: "example", repo: "prism" } };
const sleep = async () => {};
const job = (label, conclusion, stranded = false) => ({ name: `Verify (public, ${label})`, conclusion, stranded });
const lost = label => job(label, "cancelled", true);

// `attempts` holds each attempt's jobs. A stranded job is served as GitHub reports one: cancelled, on no runner, with the annotation.
function fixture(attempts, { newest = 1 } = {}) {
  const state = { attempt: 1, reruns: 0 };
  const jobs = attempt => attempts[attempt - 1].map((entry, index) => ({
    id: attempt * 100 + index, name: entry.name, status: "completed", conclusion: entry.conclusion, runner_id: entry.stranded || entry.unstarted ? 0 : 5
  }));
  const actions = {
    listJobsForWorkflowRunAttempt: ({ attempt_number }) => jobs(attempt_number),
    getWorkflowRun: async () => ({ data: {
      id: 1, workflow_id: 9, head_branch: "main", run_attempt: state.attempt, status: "completed",
      conclusion: attempts[state.attempt - 1].every(entry => entry.conclusion === "success") ? "success" : "failure"
    } }),
    listWorkflowRuns: async () => ({ data: { workflow_runs: [{ id: newest }] } }),
    reRunWorkflowFailedJobs: async () => { state.reruns++; state.attempt++; }
  };
  const checks = {
    listAnnotations: ({ check_run_id }) => attempts[Math.floor(check_run_id / 100) - 1][check_run_id % 100].stranded
      ? [{ message: "The job was not acquired by Runner of type hosted even after multiple attempts" }]
      : [{ message: "The run was canceled by @someone." }]
  };
  return { state, github: { rest: { actions, checks }, paginate: async (method, options) => method(options) } };
}
const verdict = jobs => verifyVerdict(fixture([jobs]).github, context, { phase: "public", result: "failure", runId: 1, attempt: 1, sleep });

test("a version that got no runner is made up for only by the same platform on another version", () => {
  assert.deepEqual(judgeJobs([job("macOS 15 arm64", "success"), lost("macOS 26 arm64")]).waiting, []);
  assert.deepEqual(judgeJobs([lost("macOS 15 arm64"), job("macOS 26 arm64", "success")]).waiting, []);
  assert.deepEqual(judgeJobs([lost("macOS 15 arm64"), job("macOS 15 x64", "success")]).waiting, ["Verify (public, macOS 15 arm64)"]);
});

test("the verdict passes with one macOS arm64 version, waits with none, and never passes a failure", async () => {
  assert.equal((await verdict([job("Linux x64", "success"), job("macOS 15 arm64", "success"), lost("macOS 26 arm64")])).passed, true);

  const waiting = await verdict([job("Linux x64", "success"), lost("macOS 15 arm64"), lost("macOS 26 arm64")]);
  assert.equal(waiting.passed, false);
  assert.deepEqual(waiting.failed, []);
  assert.equal(waiting.waiting.length, 2);

  for (const conclusion of ["failure", "timed_out", "cancelled"]) {
    const failed = await verdict([job("macOS 15 arm64", "success"), job("macOS 26 arm64", conclusion)]);
    assert.equal(failed.passed, false);
    assert.deepEqual(failed.failed, ["Verify (public, macOS 26 arm64)"]);
  }
});

test("a job that a person cancelled while it waited counts as a failure, not as a missing runner", async () => {
  const result = await verdict([job("macOS 15 arm64", "success"), { ...job("macOS 26 arm64", "cancelled"), unstarted: true }]);
  assert.equal(result.passed, false);
  assert.deepEqual(result.failed, ["Verify (public, macOS 26 arm64)"]);
});

test("checks that ended without success never pass when no job explains it", async () => {
  assert.equal((await verdict([job("Linux x64", "success")])).passed, false);
  assert.equal((await verdict([])).passed, false);
});

test("a run is retried until a runner picks its job up", async () => {
  const { github, state } = fixture([[lost("macOS 15 arm64")], [lost("macOS 15 arm64")], [job("macOS 15 arm64", "success")]]);
  assert.match(await retryStrandedRun(github, context, { runId: 1, sleep }), /passed/);
  assert.equal(state.reruns, 2);
});

test("a run is not retried after a failure, a published release, a newer run, or its last attempt", async () => {
  const none = [lost("macOS 15 arm64"), lost("macOS 26 arm64")];
  for (const [attempts, options, reason] of [
    [[[...none, job("Windows x64", "failure")]], {}, /failed or were cancelled: Verify \(public, Windows x64\)/],
    [[[lost("macOS 15 arm64"), job("macOS 26 arm64", "success")]], {}, /no platform is waiting/],
    [[none], { newest: 2 }, /run 2 is newer/]
  ]) {
    const { github, state } = fixture(attempts, options);
    assert.match(await retryStrandedRun(github, context, { runId: 1, sleep }), reason);
    assert.equal(state.reruns, 0);
  }
  const { github, state } = fixture([none, none, none]);
  assert.match(await retryStrandedRun(github, context, { runId: 1, maxAttempts: 3, sleep }), /attempt 3 is the last/);
  assert.equal(state.reruns, 2);
});
