import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirements: docs/requirements/store-read-guards.md §2 to §7, docs/requirements/store-read-performance.md §1 to §5.
// Contract: docs/plans/store-read-hardening/slice.md clauses 17 to 23.
// The store read performance check runs on its own schedule, apart from every test and pull request, and fails a passed budget by name.
// These tests run the check on a small generated store, so they check its outcome and report, not the budgets of a large one.

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(repository, "scripts/check-store-read-performance.mjs");
const WORKFLOW = path.join(repository, ".github/workflows/store-read-performance.yml");
const BUDGETS = ["idle-cpu-percent", "warm-page-ms", "synced-page-ms", "warm-action-ms", "synced-action-ms", "sync-file-reads"];
const SMALL = ["--files", "80", "--run-records", "20", "--idle-seconds", "3", "--sync-seconds", "1", "--runs", "1"];

function check(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: repository, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, stdout, stderr }));
  });
}

async function scratch(context) {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-read-performance-")));
  context.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test("clause 17: the check has its own clearly named npm script, outside the test command", async () => {
  const { scripts } = JSON.parse(await readFile(path.join(repository, "package.json"), "utf8"));
  assert.equal(scripts["check:store-read-performance"], "node scripts/check-store-read-performance.mjs");
  assert.doesNotMatch(scripts.test, /store-read-performance/);
});

test("clause 18: a workflow named for the check runs it daily and on demand, and no push or pull request runs it", async () => {
  const workflow = await readFile(WORKFLOW, "utf8");
  assert.match(workflow, /^name: Store read performance$/m);
  const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\njobs:"));
  assert.match(triggers, /\n {2}schedule:\n {4}- cron: '[^']+'/);
  assert.match(triggers, /\n {2}workflow_dispatch:/);
  assert.doesNotMatch(triggers, /push:|pull_request|workflow_call/);
  assert.match(workflow, /run: npm run check:store-read-performance/);
  for (const name of await readdir(path.dirname(WORKFLOW))) {
    if (name === path.basename(WORKFLOW)) continue;
    assert.doesNotMatch(await readFile(path.join(path.dirname(WORKFLOW), name), "utf8"), /store-read-performance/, `${name} does not run the check`);
  }
});

test("clause 19: a failed scheduled run opens or updates one issue that names the passed budgets and links the run", async () => {
  const workflow = await readFile(WORKFLOW, "utf8");
  const step = workflow.slice(workflow.indexOf("- name: Report a failed scheduled run"));
  assert.notEqual(workflow.indexOf("- name: Report a failed scheduled run"), -1);
  assert.match(step, /if: failure\(\) && github\.event_name == 'schedule'/);
  assert.match(step, /store-read-performance/, "the issue carries the store-read-performance label");
  assert.match(step, /github\.run_id/, "the issue links the run");
  assert.match(workflow, /issues: write/);
});

test("clause 20, 22, 23: within its budgets the check passes, a sync makes a page open no unchanged store file, and the run's summary reports every measurement", async (context) => {
  const folder = await scratch(context);
  const summary = path.join(folder, "summary.md");
  const generous = path.join(folder, "budgets.json");
  // Every time and CPU budget is generous, since a small run cannot meet them, while sync-file-reads keeps its default of 0.
  const TIMED = BUDGETS.filter((name) => name !== "sync-file-reads");
  await writeFile(generous, JSON.stringify(Object.fromEntries(TIMED.map((name) => [name, 1e9]))));
  const result = await check([...SMALL, "--budgets", generous], { GITHUB_STEP_SUMMARY: summary });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const name of TIMED) assert.match(result.stdout, new RegExp(`^${name} measured \\d+(\\.\\d+)? budget 1000000000 ok$`, "m"));
  assert.match(result.stdout, /^sync-file-reads measured 0 budget 0 ok$/m, "a page after a sync opens no store file the sync left unchanged");
  const report = await readFile(summary, "utf8");
  for (const name of BUDGETS) assert.match(report, new RegExp(`\\| ${name} \\| \\d`));
});

test("clause 21: a measured value above a budget fails the check and names each passed budget with its value", async (context) => {
  const folder = await scratch(context);
  const strict = path.join(folder, "budgets.json");
  await writeFile(strict, JSON.stringify({ "warm-page-ms": 0, "synced-action-ms": 0 }));
  const result = await check([...SMALL, "--budgets", strict]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^warm-page-ms measured \d+(\.\d+)? budget 0 over$/m);
  assert.match(result.stdout, /^synced-action-ms measured \d+(\.\d+)? budget 0 over$/m);
  assert.match(result.stdout, /^idle-cpu-percent measured \d+(\.\d+)? budget 5 (ok|over)$/m, "a budget the file leaves out keeps its default");
  // A small run may also pass a budget it leaves at its default, such as idle-cpu-percent, so the line names exactly the budgets reported over, in budget order.
  const over = BUDGETS.filter((name) => new RegExp(`^${name} measured \\d+(\\.\\d+)? budget \\d+(\\.\\d+)? over$`, "m").test(result.stdout));
  assert.ok(over.includes("warm-page-ms") && over.includes("synced-action-ms"), result.stdout);
  assert.match(result.stdout, new RegExp(`^over budget: ${over.join(", ")}$`, "m"));
});

test("clause 20: the defaults are the requirements' budgets on a store of 5,000 files and 2,000 run records", async () => {
  const result = await check(["--print-defaults"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    files: 5000, runRecords: 2000, idleSeconds: 60, syncSeconds: 30, runs: 5,
    budgets: { "idle-cpu-percent": 5, "warm-page-ms": 1000, "synced-page-ms": 3000, "warm-action-ms": 1000, "synced-action-ms": 3000, "sync-file-reads": 0 }
  });
});
