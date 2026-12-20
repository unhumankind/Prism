import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Requirements: docs/requirements/store-compatibility-check.md §5, §7.
// Contract: docs/plans/pull-request-previews/store-compatibility-check/slice.md §17, §18.
// `node scripts/store-compat.mjs save-samples` saves one made-up record of each kind a release writes, in the form that release writes it,
// and the release's pin commit carries them to main.

// The check runs on Linux in CI, so these runs of real builds skip on Windows.
const LINUX_ONLY = { skip: process.platform === "win32" && "the store compatibility check runs on Linux" };
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/store-compat.mjs");
const VERSION = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8")).version;
const { STORE_RECORD_KINDS, storeRecordKind } = await import(pathToFileURL(path.join(ROOT, "dist/server/workflow/record-kinds.mjs")).href).catch(() => ({ STORE_RECORD_KINDS: [], storeRecordKind: () => null }));

function run(args, options = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { cwd: ROOT, timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, stdout, stderr });
    });
  });
}

async function folder(context) {
  const made = await mkdtemp(path.join(os.tmpdir(), "prism-store-samples-"));
  context.after(() => rm(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return made;
}

async function files(base) {
  const found = [];
  const walk = async (relative) => {
    let entries = [];
    try { entries = await readdir(path.join(base, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(child);
      else found.push(child);
    }
  };
  await walk("");
  return found.sort();
}

test("§17 a release's samples hold one made-up record of each kind it writes, under its version, and each kind it does not write is named", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const samples = path.join(work, "samples");
  const result = await run(["save-samples", "--release", ROOT, "--samples", samples]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const saved = await files(path.join(samples, VERSION));
  assert.ok(saved.includes("store-format.json"), "the release's store format is saved");
  const kinds = new Map();
  for (const file of saved) {
    const kind = storeRecordKind(file);
    assert.ok(kind, `${file} is of a record kind`);
    assert.ok(!kinds.has(kind), `one sample of ${kind}, not also ${file}`);
    kinds.set(kind, file);
    assert.match(result.stdout, new RegExp(`^saved ${kind} ${VERSION.replaceAll(".", "\\.")}/${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
  }
  for (const kind of STORE_RECORD_KINDS) {
    if (!kinds.has(kind)) assert.match(result.stdout, new RegExp(`^not written by ${VERSION.replaceAll(".", "\\.")}: ${kind}$`, "m"));
  }
  assert.ok(kinds.has("initiative") && kinds.has("roadmap") && kinds.has("artifact"), "the scenario writes at least an initiative, the roadmap, and an artifact");
  for (const file of saved) assert.doesNotMatch(await readFile(path.join(samples, VERSION, file), "utf8").catch(() => ""), /\/home\/|\/Users\/|[A-Z]:\\\\Users/, `${file} names no folder of the machine that saved it`);
});

test("§17 saving the same release again adds no sample, since every kind's form is already saved", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const samples = path.join(work, "samples");
  const first = await run(["save-samples", "--release", ROOT, "--samples", samples]);
  assert.equal(first.code, 0, first.stdout + first.stderr);
  const before = await files(samples);
  const twice = await run(["save-samples", "--release", ROOT, "--samples", samples]);
  assert.equal(twice.code, 0, twice.stdout + twice.stderr);
  assert.deepEqual(await files(samples), before, "the second save of one release adds nothing");
  assert.doesNotMatch(twice.stdout, /^saved /m);
  assert.match(twice.stdout, /^unchanged initiative$/m);
});

test("§17 a hand-made sample under unreleased is replaced by the release's own sample of that kind", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const samples = path.join(work, "samples");
  await mkdir(path.join(samples, "unreleased/initiatives/hand-1"), { recursive: true });
  await writeFile(path.join(samples, "unreleased/initiatives/hand-1/initiative.json"), `${JSON.stringify({ handMade: true })}\n`);
  const result = await run(["save-samples", "--release", ROOT, "--samples", samples]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.deepEqual(await files(path.join(samples, "unreleased")), []);
  assert.match(result.stdout, /^replaced initiative unreleased\/initiatives\/hand-1\/initiative\.json$/m);
});

test("§17 a release folder without a runnable build is a setup error, exit 2", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const result = await run(["save-samples", "--release", path.join(work, "nothing"), "--samples", path.join(work, "samples")]);
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /^error: /m);
});

// The publish job of release.yml, read from the workflow's indentation.
async function releaseJob(name) {
  const text = await readFile(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.ok(start >= 0, `release.yml has a ${name} job`);
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  return lines.slice(start, end < 0 ? lines.length : end).join("\n");
}

test("§18 the release's pin commit adds the release's samples, saved from the package it pins", LINUX_ONLY, async () => {
  const job = await releaseJob("release-publish");
  const save = job.search(/node scripts\/store-compat\.mjs save-samples --release "\$RUNNER_TEMP\/package"/);
  const add = job.search(/git add test\/store-samples/);
  const commit = job.search(/git commit -q -a -m "chore: install \$VERSION"/);
  assert.ok(save >= 0, "the publish job saves the samples from the built package");
  assert.ok(add > save, "the saved samples are staged after they are saved");
  assert.ok(commit > add, "the pin commit carries them");
});
