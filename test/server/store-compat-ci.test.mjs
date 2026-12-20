import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirements: docs/requirements/store-compatibility-check.md §1, §3, §6.
// Contract: docs/plans/pull-request-previews/store-compatibility-check/slice.md §19.
// The CI workflow runs the store compatibility check on every run against the release that main's catalog pins, and the CI gate, which every pull request needs, waits for it.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

async function job(name) {
  const text = await readFile(path.join(ROOT, ".github/workflows/validate.yml"), "utf8");
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.ok(start >= 0, `validate.yml has a ${name} job`);
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  return lines.slice(start, end < 0 ? lines.length : end).join("\n");
}

test("§19 the store-compat job is named Store compatibility and runs on every CI run, never skipped by a condition", async () => {
  const text = await job("store-compat");
  assert.match(text, /^ {4}name: Store compatibility$/m);
  assert.doesNotMatch(text, /^ {4}if:/m, "the job has no condition that could skip it");
  assert.match(text, /^ {4}needs: \[[^\]]*\bbuild-dist\b[^\]]*\]$/m, "the job uses the run's built dist");
  assert.match(text, /actions\/download-artifact@v\d+[\s\S]*?name: built-dist/, "the job downloads the built-dist artifact");
});

test("§19 the job checks the pull request's build against the release that the catalog pins, from that release's package tag", async () => {
  const text = await job("store-compat");
  assert.match(text, /\.claude-plugin\/marketplace\.json/, "the release is the one the Claude catalog entry pins");
  assert.match(text, /git fetch[^\n]*refs\/tags\//, "the job fetches the pinned package tag");
  assert.match(text, /git archive[^\n]*\|\s*tar -x/, "the job extracts the package tag's tree");
  assert.match(text, /node scripts\/store-compat\.mjs check-samples\b/);
  assert.match(text, /node scripts\/store-compat\.mjs cross-release --release "\$RUNNER_TEMP\/release"/);
});

test("§19 the store-format label is read from GitHub when the job runs, so a re-run sees a label added after the push", async () => {
  const text = await job("store-compat");
  assert.match(text, /gh api[^\n]*issues\/[^\n]*\/labels/, "the job asks GitHub for the pull request's labels as it runs");
  assert.match(text, /store-format/);
  assert.match(text, /--store-format-change/);
  assert.doesNotMatch(text, /github\.event\.pull_request\.labels/, "the event's labels are those of the push, not of a re-run");
});

test("§19 the CI gate waits for the store compatibility check", async () => {
  const text = await job("ci-gate");
  assert.match(text, /^ {4}needs: \[[^\]]*\bstore-compat\b[^\]]*\]$/m);
});
