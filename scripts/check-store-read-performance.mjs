#!/usr/bin/env node
// Measures the personal server's store read budgets on a generated synced store, apart from the tests, on its own schedule.
// It generates a store of --files files, --run-records of them run records, on one machine's clone of a bare remote, gives the personal server a second clone,
// and runs the server in a child process that counts the store files it opens while the first clone changes the store and both sync every --sync-seconds.
// It measures the server's CPU over an idle window in which a review page polls as an open tab does, the time of an item page and of an action
// before and first after a sync that changed records, each the median of --runs runs, and the store files that a page right after a sync opens beyond those the sync changed.
// Usage: node scripts/check-store-read-performance.mjs [--files <n>] [--run-records <n>] [--idle-seconds <s>] [--sync-seconds <s>] [--runs <n>] [--budgets <file or JSON>] [--print-defaults]
// It prints `<name> measured <value> budget <limit> ok|over` per budget, then `over budget: <names>` and exits 1 when a value is above its budget,
// appends a table of the budgets and of every run to the file that GITHUB_STEP_SUMMARY names, and exits 2 when it cannot measure.
import { execFileSync, fork } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(import.meta.url);
const DIST = path.resolve(path.dirname(SCRIPT), "../dist/server");
const dist = (relative) => pathToFileURL(path.join(DIST, relative)).href;

const DEFAULTS = {
  files: 5000, runRecords: 2000, idleSeconds: 60, syncSeconds: 30, runs: 5,
  budgets: { "idle-cpu-percent": 5, "warm-page-ms": 1000, "synced-page-ms": 3000, "warm-action-ms": 1000, "synced-action-ms": 3000, "sync-file-reads": 0 }
};
const OPTIONS = { "--files": "files", "--run-records": "runRecords", "--idle-seconds": "idleSeconds", "--sync-seconds": "syncSeconds", "--runs": "runs" };
// An open review tab whose event stream is joined reads the project's index, then its open page, every 5 s, and the waiting questions on their own schedule.
const POLL_MS = 5000;
const INITIATIVE = "perf";

function fail(message) {
  console.error(`check-store-read-performance: ${message}`);
  process.exit(2);
}

function parse(args) {
  const settings = { ...DEFAULTS, budgets: { ...DEFAULTS.budgets } };
  let printDefaults = false;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at];
    if (arg === "--print-defaults") { printDefaults = true; continue; }
    if (arg === "--budgets") {
      const value = args[++at];
      if (value === undefined) fail("--budgets takes a JSON object or a file that holds one.");
      let given;
      try { given = JSON.parse(value.trimStart().startsWith("{") ? value : readFileSync(value, "utf8")); }
      catch (error) { fail(`--budgets ${value} is not a JSON object: ${error.message}`); }
      if (given === null || typeof given !== "object" || Array.isArray(given)) fail("--budgets is a JSON object of budgets by name.");
      for (const [name, limit] of Object.entries(given)) {
        if (!Object.hasOwn(DEFAULTS.budgets, name)) fail(`--budgets names ${name}, which is not one of ${Object.keys(DEFAULTS.budgets).join(", ")}.`);
        if (typeof limit !== "number" || !Number.isFinite(limit) || limit < 0) fail(`The budget ${name} is a number of at least 0.`);
        settings.budgets[name] = limit;
      }
      continue;
    }
    const key = OPTIONS[arg];
    if (!key) fail(`Unknown option ${arg}.`);
    const value = Number(args[++at]);
    if (!Number.isSafeInteger(value) || value < (key === "idleSeconds" ? 0 : 1)) fail(`${arg} takes a whole number${key === "idleSeconds" ? "" : " of at least 1"}.`);
    settings[key] = value;
  }
  if (settings.runRecords >= settings.files) fail("--run-records must be below --files, since run records are files of the store.");
  return { settings, printDefaults };
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value, places) => Number(value.toFixed(places));
const hex = (text) => createHash("sha256").update(text).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A run record as a session's hooks record it, with one delivery segment.
function runRecord(runId, slice, index) {
  const start = Date.parse("2026-11-01T09:00:00.000Z") + index * 60000;
  const exact = (value) => ({ value, coverage: "exact" });
  return {
    schemaVersion: 1, runId, host: "claude-code", initiative: INITIATIVE, slice,
    startedAt: new Date(start).toISOString(), endedAt: new Date(start + 45000).toISOString(), idleThresholdMs: 300000,
    segments: [{
      kind: "slice", role: "delivery", attribution: "exact",
      wallTimeMs: exact(45000), activeTimeMs: exact(40000), inputTokens: exact(1200 + index), cacheWriteTokens: exact(300), cacheReadTokens: exact(9000), outputTokens: exact(800), toolCalls: exact(12),
      activeIntervals: exact([[start, start + 40000]])
    }]
  };
}

const requirement = (n) => `# Report ${n}\n\nStatus: Draft\nCreated: 2026-11-07\nApproved: n/a\n\n## Problem\n\nReport ${n} is missing.\n\n## Goals\n\n- Show report ${n}.\n\n## Non-goals\n\n- n/a\n\n## Design questions\n\n- n/a\n\n<a id="1"></a>\n## 1. Show report ${n}\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The system shall show report ${n}.\n\nRationale: Report ${n} is needed.\n\nRelated: n/a\n`;
// A plan document that links two others and a requirement, as plans do, so link and note scans have work.
const plan = (n, total) => `# Plan ${n}\n\nThis plan builds part ${n} of the performance store.\nIt follows [plan ${(n + 1) % total}](../area-${Math.floor(((n + 1) % total) / 50)}/plan-${(n + 1) % total}.md) and [plan ${(n + 7) % total}](../area-${Math.floor(((n + 7) % total) / 50)}/plan-${(n + 7) % total}.md).\nIt serves [report 0](../../../requirements/report-0.md).\n\n## Changes\n\n- change part ${n}.\n`;

async function main(args) {
  const { settings, printDefaults } = parse(args);
  if (printDefaults) {
    process.stdout.write(`${JSON.stringify(DEFAULTS)}\n`);
    return;
  }
  const scratch = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-store-read-performance-")));
  let server = null;
  let syncs = null;
  try {
    const environment = await isolate(scratch);
    Object.assign(process.env, environment, { PLUGIN_DATA: path.join(scratch, "data-a") });
    delete process.env.CLAUDE_PLUGIN_DATA;
    syncs = await import(dist("workflow/record-store-sync.mjs"));
    syncs.configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15, pullOnRead: false });
    const store = await generate(scratch, settings, syncs);
    server = await start(scratch, environment, store);
    const result = await measure(settings, store, server, syncs);
    report(settings, result);
  } finally {
    if (server) await server.stop();
    syncs?.cancelRecordSyncs();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}

// A Git and Prism environment of its own, so neither the person's Git settings nor their Prism data take part.
async function isolate(scratch) {
  await mkdir(path.join(scratch, "home"));
  await writeFile(path.join(scratch, "gitconfig"), "[user]\n\tname = Prism Performance\n\temail = performance@example.invalid\n");
  return {
    HOME: path.join(scratch, "home"), USERPROFILE: path.join(scratch, "home"), GIT_CONFIG_GLOBAL: path.join(scratch, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Prism Performance", GIT_AUTHOR_EMAIL: "performance@example.invalid", GIT_COMMITTER_NAME: "Prism Performance", GIT_COMMITTER_EMAIL: "performance@example.invalid"
  };
}

// Machine a's project generates the store through Prism's own writes and syncs it to the remote; machine b's clone is the personal server's.
async function generate(scratch, settings, syncs) {
  const { updateArtifact } = await import(dist("workflow/store-artifacts.mjs"));
  const { updateInitiative } = await import(dist("workflow/initiative.mjs"));
  const { appendRecord } = await import(dist("workflow/record-store.mjs"));
  git(scratch, "init", "-q", "--bare", "-b", "main", "remote.git");
  git(scratch, "clone", "-q", "remote.git", "store-a");
  const storeA = path.join(scratch, "store-a");
  git(storeA, "checkout", "-q", "-b", "main");
  await writeFile(path.join(storeA, "README.md"), "Prism records\n");
  git(storeA, "add", ".");
  git(storeA, "commit", "-q", "-m", "init");
  git(storeA, "push", "-q", "-u", "origin", "main");
  const project = async (name, clone) => {
    const root = path.join(scratch, name);
    await mkdir(path.join(root, ".prism"), { recursive: true });
    await writeFile(path.join(root, ".prism/workflow.md"), `## Paths\n- Requirements: docs/requirements\n- Plans: docs/plans\n- Roadmap: docs/roadmap.md\n\n## Workspace\n- Store: ../${clone}\n- Repository: project\n- Store sync: on\n`);
    return root;
  };
  const a = await project("project-a", "store-a");
  const write = (operations) => updateArtifact({ projectRoot: a, operations });
  const gates = [];
  const gated = settings.runs * 2;
  for (let n = 0; n < gated + 1; n++) await write([{ op: "write", path: `docs/requirements/report-${n}.md`, content: requirement(n), expectedVersion: null }]);
  for (let n = 1; n <= gated; n++) {
    const asked = await write([{ op: "ask_approval", path: `docs/requirements/report-${n}.md`, question: `Approve report ${n}?`, context: `Report ${n}.` }]);
    gates.push(asked.artifacts[0].gate);
  }
  await updateInitiative({ projectRoot: a, initiative: INITIATIVE, expectedRevision: null, operations: [{ op: "create", slug: INITIATIVE, title: "Performance", requirements: Array.from({ length: gated + 1 }, (_, n) => `docs/requirements/report-${n}.md#1`) }] });
  await write([{ op: "write", path: `docs/plans/${INITIATIVE}/slice.md`, content: `# Performance\n\nSee [report 0](../../requirements/report-0.md) and [the first plan](../store/area-0/plan-0.md).\n`, expectedVersion: null }]);
  for (let n = 0; n < settings.runRecords; n++) {
    const runId = hex(`run-${n}`);
    await appendRecord(a, { kind: "runs", initiative: INITIATIVE, slice: INITIATIVE }, runId, runRecord(runId, INITIATIVE, n));
  }
  await synced(syncs, storeA);
  // The plans fill the store up to its size, counted from the files the remote holds, leaving room for the one file each change adds.
  const held = git(storeA, "ls-files").split("\n").filter(Boolean).length;
  const plans = Math.max(0, settings.files - held);
  for (let from = 0; from < plans; from += 50) {
    await write(Array.from({ length: Math.min(50, plans - from) }, (_, offset) => {
      const n = from + offset;
      return { op: "write", path: `docs/plans/store/area-${Math.floor(n / 50)}/plan-${n}.md`, content: plan(n, plans), expectedVersion: null };
    }));
  }
  await synced(syncs, storeA);
  const files = git(storeA, "ls-files").split("\n").filter(Boolean);
  git(scratch, "clone", "-q", "remote.git", "store-b");
  const b = await project("project-b", "store-b");
  let churn = null;
  let changes = 0;
  // Machine a changes a slice document and records a run, then syncs, as another computer's session does.
  const change = async () => {
    changes += 1;
    const written = await write([{ op: "write", path: `docs/plans/${INITIATIVE}/churn/slice.md`, content: `# Churn\n\nChange ${changes}.\n`, expectedVersion: churn }]);
    churn = written.artifacts[0].version;
    const runId = hex(`churn-${changes}`);
    await appendRecord(a, { kind: "runs", initiative: INITIATIVE, slice: INITIATIVE }, runId, runRecord(runId, INITIATIVE, settings.runRecords + changes));
    await synced(syncs, storeA);
  };
  return { a, b, storeA, storeB: path.join(scratch, "store-b"), gates, files: files.length, runRecords: files.filter((file) => file.includes("/runs/")).length, change };
}

async function synced(syncs, base) {
  const outcome = await syncs.syncRecordStore(base);
  if (outcome.state !== "ok") throw new Error(`The store at ${base} did not sync: ${outcome.state} ${outcome.message ?? ""}`.trim());
  return outcome;
}

// The personal server of machine b in a child process, with a write session as the browser's tab holds one.
async function start(scratch, environment, store) {
  const env = { ...process.env, ...environment, PLUGIN_DATA: path.join(scratch, "data-b") };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_OPTIONS;
  const child = fork(SCRIPT, ["--serve", store.b, store.storeB], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const waiting = new Map();
  let next = 0;
  let ready;
  const started = new Promise((resolve, reject) => {
    ready = resolve;
    child.once("exit", (code) => reject(new Error(`The personal server ended with status ${code} before it answered.`)));
  });
  child.on("message", (message) => {
    if (message.ready) return ready(message);
    const pending = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) pending?.reject(new Error(message.error));
    else pending?.resolve(message.value);
  });
  const ask = (command) => new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, { resolve, reject });
    child.send({ id, command });
  });
  const { baseUrl, grant } = await started;
  const server = { baseUrl, ask, headers: {} };
  const session = await request(server, "/api/write-session", { method: "POST", body: { grant } });
  if (session.status !== 200 || !session.body?.token) throw new Error(`The personal server gave no write session: ${session.status} ${JSON.stringify(session.body)}`);
  server.headers = { "X-Prism-Write": session.body.token, Origin: new URL(baseUrl).origin };
  server.stop = async () => {
    if (child.exitCode !== null) return;
    const ended = new Promise((resolve) => child.once("exit", resolve));
    await ask("stop").catch(() => {});
    await Promise.race([ended, sleep(10000)]);
    if (child.exitCode === null) child.kill();
  };
  return server;
}

function request(server, route, { method = "GET", body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const began = performance.now();
  return new Promise((resolve, reject) => {
    const sent = http.request(new URL(`${server.baseUrl}${route}`), { method, headers: { ...(payload === undefined ? {} : { "Content-Type": "application/json" }), ...server.headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const ms = performance.now() - began;
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = text;
        try { parsed = JSON.parse(text); } catch { /* A plain-text answer stays text. */ }
        resolve({ status: response.statusCode, body: parsed, ms });
      });
    });
    sent.on("error", reject);
    if (payload !== undefined) sent.write(payload);
    sent.end();
  });
}

const PAGE = `/api/entity?ref=${encodeURIComponent(`initiative:${INITIATIVE}`)}`;

async function page(server) {
  const answer = await request(server, PAGE);
  if (answer.status !== 200) throw new Error(`The item page answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 500)}`);
  return answer.ms;
}

async function poll(server) {
  for (const route of ["/api/index", PAGE, "/api/attention"]) await request(server, route);
}

async function measure(settings, store, server, syncs) {
  await request(server, "/api/index");
  await page(server);
  // Each answer applies to a gate of its own, listed before any measured run, whose revision no other gate's answer or sync moves.
  const actions = [];
  for (const gate of store.gates) {
    const listed = await request(server, `/api/actions?target=${encodeURIComponent(`approval:${gate}`)}`);
    const action = listed.body?.actions?.find((item) => item.id === "gate.answer");
    if (!action?.available) throw new Error(`The gate ${gate} offers no answer: ${JSON.stringify(listed.body).slice(0, 500)}`);
    actions.push({ action: "gate.answer", target: `approval:${gate}`, input: { choice: "approve" }, revision: action.revision });
  }
  const apply = async (body) => {
    const answer = await request(server, "/api/actions/apply", { method: "POST", body });
    if (answer.status !== 200 || !answer.body?.applied) throw new Error(`The action on ${body.target} answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 500)}`);
    return answer.ms;
  };
  // A sync that changed records: machine a changes the store and syncs, then the personal server's clone syncs, and the store files the server opens from then on are counted.
  const changingSync = async () => {
    await store.change();
    const changed = await server.ask("sync");
    if (!changed.length) throw new Error("The personal server's sync changed no store file.");
    return new Set(changed);
  };

  const idle = { cpu: 0, seconds: settings.idleSeconds, syncs: 0 };
  if (settings.idleSeconds > 0) {
    await server.ask("cpu-start");
    const began = performance.now();
    const end = began + settings.idleSeconds * 1000;
    let nextPoll = began + POLL_MS, nextSync = began + settings.syncSeconds * 1000;
    while (performance.now() < end) {
      const now = performance.now();
      if (now >= nextSync) { await changingSync(); idle.syncs += 1; nextSync += settings.syncSeconds * 1000; }
      else if (now >= nextPoll) { await poll(server); nextPoll += POLL_MS; }
      else await sleep(Math.max(1, Math.min(nextPoll, nextSync, end) - now));
    }
    idle.cpu = await server.ask("cpu-stop");
  }

  const runs = [];
  for (let at = 0; at < settings.runs; at++) {
    const run = {};
    await page(server);
    run.warmPage = await page(server);
    run.warmAction = await apply(actions[at * 2]);
    // The page after the server's own write reads what that write changed, before the sync whose reads are counted.
    await page(server);
    const changed = await changingSync();
    run.syncedPage = await page(server);
    const opened = await server.ask("reads");
    run.syncFileReads = opened.filter((relative) => !changed.has(relative)).length;
    await page(server);
    await changingSync();
    run.syncedAction = await apply(actions[at * 2 + 1]);
    runs.push(run);
  }
  return {
    store, idle, runs,
    measured: {
      "idle-cpu-percent": round(idle.cpu, 2),
      "warm-page-ms": round(median(runs.map((run) => run.warmPage)), 1),
      "synced-page-ms": round(median(runs.map((run) => run.syncedPage)), 1),
      "warm-action-ms": round(median(runs.map((run) => run.warmAction)), 1),
      "synced-action-ms": round(median(runs.map((run) => run.syncedAction)), 1),
      "sync-file-reads": Math.max(...runs.map((run) => run.syncFileReads))
    }
  };
}

function report(settings, { store, idle, runs, measured }) {
  const rows = Object.entries(settings.budgets).map(([name, limit]) => ({ name, value: measured[name], limit, over: measured[name] > limit }));
  for (const row of rows) console.log(`${row.name} measured ${row.value} budget ${row.limit} ${row.over ? "over" : "ok"}`);
  const over = rows.filter((row) => row.over).map((row) => row.name);
  if (over.length) console.log(`over budget: ${over.join(", ")}`);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const lines = [
      "## Store read performance", "",
      `A store of ${store.files} files with ${store.runRecords} run records, ${idle.syncs} changing syncs over an idle window of ${idle.seconds} s, and ${runs.length} measured runs.`, "",
      "| Budget | Measured | Limit | Result |", "| --- | --- | --- | --- |",
      ...rows.map((row) => `| ${row.name} | ${row.value} | ${row.limit} | ${row.over ? "over" : "ok"} |`), "",
      "| Run | warm-page-ms | synced-page-ms | warm-action-ms | synced-action-ms | sync-file-reads |", "| --- | --- | --- | --- | --- | --- |",
      ...runs.map((run, at) => `| ${at + 1} | ${round(run.warmPage, 1)} | ${round(run.syncedPage, 1)} | ${round(run.warmAction, 1)} | ${round(run.syncedAction, 1)} | ${run.syncFileReads} |`), ""
    ];
    appendFileSync(summary, `${lines.join("\n")}\n`);
  }
  if (over.length) process.exitCode = 1;
}

// The child process: the personal server over the store at base, which counts each store file it opens and syncs when the parent says.
async function serve(projectRoot, base) {
  const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  let opened = [];
  // A file counts once its open or read succeeded, so a look for a file the store does not hold is no read.
  const named = (target) => typeof target === "string" ? target : target instanceof URL ? fileURLToPath(target) : null;
  for (const name of ["open", "readFile"]) {
    const original = fs.promises[name];
    fs.promises[name] = function (target, ...rest) {
      return original.call(this, target, ...rest).then((result) => { const file = named(target); if (file) opened.push(file); return result; });
    };
  }
  for (const name of ["openSync", "readFileSync"]) {
    const original = fs[name];
    fs[name] = function (target, ...rest) {
      const result = original.call(this, target, ...rest);
      const file = named(target);
      if (file) opened.push(file);
      return result;
    };
  }
  syncBuiltinESMExports();
  const syncs = await import(dist("workflow/record-store-sync.mjs"));
  syncs.configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15, pullOnRead: false });
  const { startReviewServer } = await import(dist("review/review-server.mjs"));
  let grantUrl = null;
  const review = await startReviewServer({ projectRoot, openBrowser: async (url) => { grantUrl = url; return true; } });
  await review.open([]);
  const grant = grantUrl ? new URLSearchParams(new URL(grantUrl).hash.slice(1)).get("write") : null;
  // The store files opened since the last sync, relative to the store, leaving out Git's own data, the sync's state, and locks.
  const storeFiles = () => opened.filter((target) => target.startsWith(base + path.sep)).map((target) => path.relative(base, target).split(path.sep).join("/"))
    .filter((relative) => !relative.startsWith(".git/") && !relative.startsWith(".prism-sync/") && !relative.endsWith(".lock"));
  let cpu = null;
  const commands = {
    "cpu-start": () => { cpu = { usage: process.cpuUsage(), at: process.hrtime.bigint() }; return null; },
    "cpu-stop": () => {
      const used = process.cpuUsage(cpu.usage);
      const wall = Number(process.hrtime.bigint() - cpu.at) / 1000;
      return wall > 0 ? ((used.user + used.system) / wall) * 100 : 0;
    },
    sync: async () => {
      const before = git(base, "rev-parse", "HEAD");
      const outcome = await syncs.syncRecordStore(base);
      if (outcome.state !== "ok") throw new Error(`The personal server's store did not sync: ${outcome.state}`);
      const changed = git(base, "diff", "--name-only", before, "HEAD").split("\n").filter(Boolean);
      opened = [];
      return changed;
    },
    reads: () => storeFiles(),
    stop: async () => {
      await review.close();
      syncs.cancelRecordSyncs();
      setImmediate(() => process.exit(0));
      return null;
    }
  };
  process.on("message", async ({ id, command }) => {
    try { process.send({ id, value: await commands[command]() }); }
    catch (error) { process.send({ id, error: error?.stack ?? String(error) }); }
  });
  process.on("disconnect", () => process.exit(0));
  process.send({ ready: true, baseUrl: review.baseUrl, grant });
}

if (process.argv[2] === "--serve") await serve(process.argv[3], process.argv[4]);
else await main(process.argv.slice(2)).catch((error) => fail(error?.stack ?? String(error)));
