import assert from "node:assert/strict";
import test from "node:test";
import { failedTests, flakeReport, flakyTests, testIssueTitle } from "./flake-log.mjs";

const log = [
  "2026-12-02T19:00:00.0000000Z ok 1 - passes",
  "2026-12-02T19:00:02.0000000Z not ok 2 - clause 4: a file opens within 500 milliseconds",
  "2026-12-02T19:00:02.0000000Z   ---",
  "2026-12-02T19:00:02.0000000Z   duration_ms: 1200.5",
  "2026-12-02T19:00:02.0000000Z   location: 'D:\\\\a\\\\Prism\\\\Prism\\\\test\\\\server\\\\code-place-file-view-browser.test.mjs:40:1'",
  "2026-12-02T19:00:02.0000000Z   failureType: 'testCodeFailure'",
  "2026-12-02T19:00:02.0000000Z   error: 'the fastest of three opens took 587 ms: 888, 741, 587'",
  "2026-12-02T19:00:02.0000000Z   code: 'ERR_ASSERTION'",
  "2026-12-02T19:00:02.0000000Z   ...",
  "2026-12-02T19:00:03.0000000Z     not ok 1 - the note keeps its focus",
  "2026-12-02T19:00:03.0000000Z       ---",
  "2026-12-02T19:00:03.0000000Z       location: '/home/runner/work/Prism/Prism/test/server/review-notes-browser.test.mjs:12:3'",
  "2026-12-02T19:00:03.0000000Z       error: |-",
  "2026-12-02T19:00:03.0000000Z         the note keeps its text, its focus, and its cursor",
  "2026-12-02T19:00:03.0000000Z       ...",
  "2026-12-02T19:00:03.0000000Z not ok 3 - answers keep their notes",
  "2026-12-02T19:00:03.0000000Z   ---",
  "2026-12-02T19:00:03.0000000Z   location: '/home/runner/work/Prism/Prism/test/server/review-notes-browser.test.mjs:10:1'",
  "2026-12-02T19:00:03.0000000Z   failureType: 'subtestsFailed'",
  "2026-12-02T19:00:03.0000000Z   error: '1 subtest failed'",
  "2026-12-02T19:00:03.0000000Z   ...",
  "2026-12-02T19:00:04.0000000Z not ok 4 - test\\server\\a.test.mjs",
  "2026-12-02T19:00:05.0000000Z ##[error]Process completed with exit code 1."
].join("\r\n");

test("a job's failed tests are the tests whose own check failed, with their file and first error line", () => {
  assert.deepEqual(failedTests(log), [
    { name: "clause 4: a file opens within 500 milliseconds", file: "code-place-file-view-browser.test.mjs", error: "the fastest of three opens took 587 ms: 888, 741, 587" },
    { name: "the note keeps its focus", file: "review-notes-browser.test.mjs", error: "the note keeps its text, its focus, and its cursor" }
  ]);
});

test("only a failure on a commit that later passed counts as a flake, and tests sort by how often they flaked", () => {
  const record = (name, sha, at, os = "Windows") => ({ name, file: "a.test.mjs", error: "boom", os, at, sha, url: `https://example.invalid/${at}` });
  const flaky = flakyTests(
    [record("once", "good", "2026-12-01T00:00:00Z"), record("twice", "good", "2026-12-01T00:00:00Z"), record("twice", "other", "2026-12-02T00:00:00Z", "Linux"), record("broken", "bad", "2026-12-02T00:00:00Z")],
    new Set(["good", "other"])
  );
  assert.deepEqual(flaky.map((entry) => [entry.name, entry.count, [...entry.systems].sort()]), [["twice", 2, ["Linux", "Windows"]], ["once", 1, ["Windows"]]]);
  assert.equal(flaky[0].last.at, "2026-12-02T00:00:00Z", "the last failure links the latest job");
});

test("the report names its window, the failed attempts, and one row per flaky test", () => {
  const flaky = flakyTests([{ name: "a | b", file: "a.test.mjs", error: "line one\nline two", os: "Linux", at: "2026-12-02T10:00:00Z", sha: "s", url: "https://example.invalid/job" }], new Set(["s"]));
  const report = flakeReport({ flaky, days: 7, since: "2026-11-26T00:00:00Z", attempts: 40, failedAttempts: 12, now: "2026-12-03T01:00:00Z" });
  assert.match(report, /last 7 days, since 2026-11-26/);
  assert.match(report, /12 of 40 CI attempts in the window failed/);
  assert.match(report, /\| 1 \| a \\\| b \| a\.test\.mjs \| Linux \| \[2026-12-02\]\(https:\/\/example\.invalid\/job\) \| line one line two \|/);
  assert.match(flakeReport({ flaky: [], days: 7, since: "2026-11-26T00:00:00Z", attempts: 3, failedAttempts: 0, now: "2026-12-03T01:00:00Z" }), /No test flaked in this window\./);
});

test("a flaky test's own issue is titled by its name and stays within GitHub's title length", () => {
  assert.equal(testIssueTitle({ name: "clause 4: opens fast" }), "Flaky test: clause 4: opens fast");
  assert.ok(testIssueTitle({ name: "x".repeat(400) }).length <= 240);
});

test("the report names the failed jobs whose logs could not be read", () => {
  const report = flakeReport({ flaky: [], days: 7, since: "2026-11-26T00:00:00Z", attempts: 3, failedAttempts: 1, now: "2026-12-03T01:00:00Z", unread: ["https://github.com/o/r/actions/runs/1/job/2"] });
  assert.match(report, /The logs of 1 failed jobs could not be read, so their tests are missing: https:\/\/github\.com\/o\/r\/actions\/runs\/1\/job\/2/);
});
