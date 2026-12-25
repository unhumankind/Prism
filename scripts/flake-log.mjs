#!/usr/bin/env node
// Keeps one rolling issue, labelled ci-flaky-tests, that lists every test that failed in a CI attempt during the last days
// on a commit that later passed CI, so a flake is recorded even when a re-run makes the check green.
// A test that flaked at least twice in that window gets its own bug issue, unless one with its title is open.
// Usage: node scripts/flake-log.mjs [--days 7] [--dry-run]  (needs the gh CLI and GH_TOKEN; GITHUB_REPOSITORY names the repository)
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LABEL = "ci-flaky-tests";
export const TEST_LABEL = "ci-flaky-test";
export const OWN_ISSUE_AT = 2;
const MAX_ROWS = 60;

const strip = (line) => line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/, "").replace(/\u001b\[[\d;]*m/g, "").trimEnd();

/**
 * The tests that failed in one job's TAP log, each { name, file, error }: a test whose own assertion or wait failed,
 * not a parent that failed only because a subtest did, and not a whole file's summary line.
 */
export function failedTests(log) {
  const lines = log.split(/\r?\n/).map(strip);
  const found = new Map();
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^\s*not ok \d+ - (.+)$/.exec(lines[index]);
    if (!match || /^(?:[A-Za-z]:)?[\\/\w.-]*test[\\/][\w\\/.-]+\.test\.mjs$/.test(match[1])) continue;
    let file = null;
    let error = "";
    let parent = false;
    for (let next = index + 1; next < lines.length && !/^\s*\.\.\.$/.test(lines[next]) && !/^\s*(?:not )?ok \d+ /.test(lines[next]); next += 1) {
      const text = lines[next].trim();
      if (/^failureType: '?subtestsFailed'?/.test(text)) parent = true;
      const location = /^location: '(.+):\d+:\d+'$/.exec(text);
      if (location) file = path.basename(location[1].replace(/\\\\/g, "/").replace(/\\/g, "/"));
      if (!error && /^error:/.test(text)) {
        const inline = text.replace(/^error:\s*(\|-)?\s*/, "").replace(/^'|'$/g, "");
        error = inline || (lines[next + 1] ?? "").trim();
      }
    }
    if (parent) continue;
    const name = match[1].replace(/ # (?:TODO|SKIP).*$/, "").trim();
    const key = `${file ?? ""}\u0000${name}`;
    if (!found.has(key)) found.set(key, { name, file, error: error.slice(0, 200) });
  }
  return [...found.values()];
}

/**
 * The flaky tests among failure records, each { name, file, error, os, at, sha, url }, given the commits that passed CI:
 * one entry per test with its count, the systems it failed on, its last time, error, and job link, most flakes first.
 */
export function flakyTests(records, passedCommits) {
  const tests = new Map();
  for (const record of records) {
    if (!passedCommits.has(record.sha)) continue;
    const key = `${record.file ?? ""}\u0000${record.name}`;
    const entry = tests.get(key) ?? { name: record.name, file: record.file, count: 0, systems: new Set(), last: record, commits: new Set() };
    entry.count += 1;
    entry.systems.add(record.os);
    entry.commits.add(record.sha);
    if (record.at > entry.last.at) entry.last = record;
    tests.set(key, entry);
  }
  return [...tests.values()].sort((a, b) => b.count - a.count || (b.last.at > a.last.at ? 1 : -1) || a.name.localeCompare(b.name));
}

const cell = (text) => String(text ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

export function flakeReport({ flaky, days, since, attempts, failedAttempts, now, unread = [] }) {
  const rows = flaky.slice(0, MAX_ROWS).map((entry) =>
    `| ${entry.count} | ${cell(entry.name)} | ${cell(entry.file ?? "")} | ${[...entry.systems].sort().join(", ")} | [${entry.last.at.slice(0, 10)}](${entry.last.url}) | ${cell(entry.last.error)} |`
  );
  return [
    `Tests that failed in a CI attempt during the last ${days} days, since ${since.slice(0, 10)}, on a commit that later passed CI. Updated ${now.slice(0, 16).replace("T", " ")} UTC; this body is rewritten on each update.`,
    `${failedAttempts} of ${attempts} CI attempts in the window failed. A test that flaked ${OWN_ISSUE_AT} or more times gets its own issue labelled \`${TEST_LABEL}\`.`,
    rows.length
      ? ["| Flakes | Test | File | Systems | Last | Last error |", "| --- | --- | --- | --- | --- | --- |", ...rows].join("\n")
      : "No test flaked in this window.",
    ...(flaky.length > MAX_ROWS ? [`${flaky.length - MAX_ROWS} more flaky tests are left out.`] : []),
    ...(unread.length ? [`The logs of ${unread.length} failed jobs could not be read, so their tests are missing: ${unread.join(" ")}`] : [])
  ].join("\n\n");
}

export function testIssueTitle(entry) {
  const title = `Flaky test: ${entry.name}`;
  return title.length > 240 ? `${title.slice(0, 237)}...` : title;
}

function gh(args, input) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      if (attempt === 3) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 2000);
    }
  }
}

// A job log holds terminal colour codes, which newer gh releases refuse to print, so the log is fetched directly with GH_TOKEN when there is one.
async function jobLog(repository, id) {
  if (!process.env.GH_TOKEN) return gh(["api", `repos/${repository}/actions/jobs/${id}/logs`]).replace(/\x1b\[[0-9;]*m/g, "");
  // The log host sometimes closes the connection mid-download, so a dropped connection is retried like an error status.
  for (let attempt = 1; ; attempt += 1) {
    let failure;
    try {
      const response = await fetch(`https://api.github.com/repos/${repository}/actions/jobs/${id}/logs`, {
        headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: "application/vnd.github+json" }
      });
      if (response.ok) return (await response.text()).replace(/\x1b\[[0-9;]*m/g, "");
      if (response.status === 404 || response.status === 410) return "";
      failure = new Error(`The log of job ${id} answered ${response.status}.`);
    } catch (error) {
      failure = new Error(`The log of job ${id} could not be read: ${error.cause?.message ?? error.message}.`);
    }
    if (attempt === 4) throw failure;
    await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--days");
  const days = at >= 0 ? Number(args[at + 1]) : 7;
  if (!(days >= 1 && days <= 30)) throw new Error("--days takes 1 to 30.");
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) throw new Error("GITHUB_REPOSITORY must name the repository.");
  const api = (route) => JSON.parse(gh(["api", `repos/${repository}/${route}`]));
  const now = new Date().toISOString();
  const since = new Date(Date.now() - days * 86400000).toISOString();

  const runs = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = api(`actions/workflows/validate.yml/runs?per_page=100&page=${page}&created=%3E%3D${since.slice(0, 10)}`).workflow_runs;
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  const passedCommits = new Set(runs.filter((run) => run.conclusion === "success").map((run) => run.head_sha));
  const records = [];
  const unread = [];
  let attempts = 0;
  let failedAttempts = 0;
  for (const run of runs.filter((item) => item.status === "completed")) {
    for (let attempt = 1; attempt <= run.run_attempt; attempt += 1) {
      attempts += 1;
      const jobs = api(`actions/runs/${run.id}/attempts/${attempt}/jobs?per_page=100`).jobs;
      const failed = jobs.filter((job) => job.conclusion === "failure");
      if (failed.length) failedAttempts += 1;
      // Only a commit that passed can have flaked, so the logs of other failures are not read.
      if (!passedCommits.has(run.head_sha)) continue;
      for (const job of failed) {
        let log;
        try {
          log = await jobLog(repository, job.id);
        } catch (error) {
          // One unreadable log must not cost the whole week's report, so the report names it instead.
          unread.push(job.html_url);
          process.stderr.write(`${error.message}\n`);
          continue;
        }
        for (const test of failedTests(log)) {
          records.push({ ...test, os: /windows/i.test(job.name) ? "Windows" : /macos/i.test(job.name) ? "macOS" : "Linux", at: job.completed_at ?? run.updated_at, sha: run.head_sha, url: job.html_url });
        }
      }
    }
  }
  const flaky = flakyTests(records, passedCommits);
  const report = flakeReport({ flaky, days, since, attempts, failedAttempts, now, unread });
  if (args.includes("--dry-run")) {
    process.stdout.write(`${report}\n`);
    return;
  }

  for (const [name, description] of [[LABEL, "Rolling list of flaky tests"], [TEST_LABEL, "A test that flaked in CI"]]) {
    try {
      api(`labels/${encodeURIComponent(name)}`);
    } catch {
      gh(["api", `repos/${repository}/labels`, "-f", `name=${name}`, "-f", "color=FBCA04", "-f", `description=${description}`]);
    }
  }
  const open = api(`issues?labels=${LABEL}&state=open&per_page=1`);
  if (open.length) gh(["api", "-X", "PATCH", `repos/${repository}/issues/${open[0].number}`, "-F", "body=@-"], report);
  else gh(["api", `repos/${repository}/issues`, "-f", "title=Flaky tests in CI", "-f", `labels[]=${LABEL}`, "-F", "body=@-"], report);

  const listed = new Set();
  for (let page = 1; page <= 10; page += 1) {
    const batch = api(`issues?labels=${TEST_LABEL}&state=open&per_page=100&page=${page}`);
    for (const issue of batch) listed.add(issue.title);
    if (batch.length < 100) break;
  }
  for (const entry of flaky.filter((item) => item.count >= OWN_ISSUE_AT)) {
    const title = testIssueTitle(entry);
    if (listed.has(title)) continue;
    const body = [
      `\`${entry.name}\`${entry.file ? ` in \`test/server/${entry.file}\`` : ""} failed ${entry.count} times in the last ${days} days on commits that later passed CI, on ${[...entry.systems].sort().join(" and ")}.`,
      `Last failure: ${entry.last.url}`,
      entry.last.error ? `\`\`\`\n${entry.last.error}\n\`\`\`` : "",
      "Find what the test waits for or assumes about time, and make it wait for the event that ends the work, as CONTRIBUTING's \"Waiting in tests\" describes."
    ].filter(Boolean).join("\n\n");
    gh(["api", `repos/${repository}/issues`, "-f", `title=${title}`, "-f", `labels[]=${TEST_LABEL}`, "-f", "labels[]=bug", "-f", "labels[]=area:ci", "-F", "body=@-"], body);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
