#!/usr/bin/env node
// Run one shard of the server tests, so CI can spread them over several runners that finish at about the same time.
// Usage: node scripts/test-shard.mjs --shard k/n [--list] [-- any node --test option ...]
//        node scripts/test-shard.mjs --record [-- any node --test option ...]
// Shards are balanced by recorded file durations, not by file order, since a few browser files take most of the time.
// Each system reads its own table, test/server/durations.<platform>.json, when there is one, since Windows spends far more of its time in Git and browser files than Linux does; any other system reads test/server/durations.json.
// A file without a recorded duration counts as the median one, so a new test file needs no update to run; --record runs every file and rewrites the durations.
// CI keeps the tables current without a commit: each shard writes its files' durations to PRISM_TEST_DURATIONS_OUT,
// --collect <recorded folder> <table folder> turns the files of main's latest run into one table per system,
// and a shard reads the table for its system from PRISM_TEST_DURATIONS_DIR over the committed one.
//        node scripts/test-shard.mjs --collect <recorded folder> <table folder>
// The files that time the app against a wall-clock bound run in no shard: --timing runs them one at a time with no other test beside them,
// since a bound such as a file opening within 500 milliseconds on the person's machine says nothing on a runner that other test files keep busy.
//        node scripts/test-shard.mjs --timing [--list] [-- any node --test option ...]
// The files that need the desktop app's toolchain, such as Playwright's WebKit, run in no shard and not in the timing run: --desktop runs only them,
// on the one CI job that installs it.
//        node scripts/test-shard.mjs --desktop [--list] [-- any node --test option ...]
// --skip leaves categories of files out of a shard or the timing run, for a pull request that cannot affect them; scripts/test-selection.mjs chooses them, and main and the nightly run test everything.
//        node scripts/test-shard.mjs --shard k/n --skip browser,ui-sweep [--keep a.test.mjs,b.test.mjs] [-- any node --test option ...]
// --keep names test files that stay in whatever --skip leaves out, the files that the pull request adds or edits.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolvePlaywrightPath } from "./review-demo/layout-audit.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const TEST_DIRECTORY = "test/server";
export const DURATIONS = path.join(TEST_DIRECTORY, "durations.json");

// The table a system records into and balances by: its own table, or the shared one where the system has none.
export function durationsFile(platform = process.platform, root = ROOT) {
  const own = path.join(TEST_DIRECTORY, `durations.${platform}.json`);
  return existsSync(path.join(root, own)) ? own : DURATIONS;
}

export function testFiles(root = ROOT) {
  return readdirSync(path.join(root, TEST_DIRECTORY)).filter((name) => name.endsWith(".test.mjs")).sort();
}

// The test files whose tests assert a wall-clock bound of the app, which --timing runs alone; a file listed here that is gone fails the timing run.
export const TIMING_FILES = Object.freeze(["code-place-branch-bounds.test.mjs", "code-place-file-reads.test.mjs", "code-place-file-view-browser.test.mjs", "component-index-preparation-timing.test.mjs", "note-records-bounds.test.mjs", "personal-server-relay-timing.test.mjs", "taken-revision-timing.test.mjs"]);

// The test files that need the desktop app's toolchain, which --desktop runs in CI's desktop-tests job alone; a file listed here that is gone fails that run.
export const DESKTOP_FILES = Object.freeze(["desktop-build.test.mjs", "desktop-shell-core.test.mjs", "desktop-webkit-browser.test.mjs"]);

/** The test files that the shards split: every test file but the timing files and the desktop files. */
export function shardedFiles(root = ROOT) {
  return testFiles(root).filter((file) => !TIMING_FILES.includes(file) && !DESKTOP_FILES.includes(file));
}

// The files that check the whole review app at once: the layout check of every page and the comparisons of the app with its approved mockups.
// They are the longest browser files, and a change outside the review app's code rarely moves what they check.
export const UI_SWEEP_FILES = Object.freeze([
  "code-place-compare.test.mjs",
  "desktop-mockup-compare.test.mjs",
  "review-kit-everywhere-browser.test.mjs",
  "review-layout-check.test.mjs",
  "review-layout-pages-browser.test.mjs",
  "review-places-compare-marks.test.mjs",
  "review-places-compare.test.mjs"
]);

export const BROWSER_FIXTURE = path.join(TEST_DIRECTORY, "fixtures/kit-browser.mjs");
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+\.m?js)["']/g;

function relativeImports(file, importsCache) {
  if (importsCache.has(file)) return importsCache.get(file);
  let source;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      importsCache.set(file, []);
      return [];
    }
    throw error;
  }
  const deps = [];
  for (const match of source.matchAll(RELATIVE_IMPORT)) deps.push(path.resolve(path.dirname(file), match[1]));
  importsCache.set(file, deps);
  return deps;
}

// Whether a module reaches the target module through its relative imports, static or dynamic.
function reaches(file, target, seen, memo, importsCache) {
  if (file === target) return true;
  if (memo.has(file)) return memo.get(file);
  if (seen.has(file)) return false;
  seen.add(file);
  for (const dep of relativeImports(file, importsCache)) {
    if (reaches(dep, target, seen, memo, importsCache)) {
      memo.set(file, true);
      return true;
    }
  }
  return false;
}

/** The test files that drive a browser: each one that reaches the Playwright fixture through its imports. */
export function browserFiles(root = ROOT, files = testFiles(root)) {
  const target = path.resolve(root, BROWSER_FIXTURE);
  const memo = new Map();
  const importsCache = new Map();
  return files.filter((file) => {
    const entry = path.resolve(root, TEST_DIRECTORY, file);
    const seen = new Set();
    const found = reaches(entry, target, seen, memo, importsCache);
    if (!found) for (const visited of seen) memo.set(visited, false);
    return found;
  });
}

export const SKIPPABLE = Object.freeze(["browser", "ui-sweep"]);

export function parseSkip(text) {
  const names = (text ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = names.filter((name) => !SKIPPABLE.includes(name));
  if (unknown.length) throw new Error(`--skip takes ${SKIPPABLE.join(", ")}, not ${unknown.join(", ")}`);
  return [...new Set(names)];
}

/** The files left once the skipped categories are taken out, except the kept files, which stay. */
export function withoutSkipped(files, skip, root = ROOT, keep = []) {
  const left = new Set(files);
  if (skip.includes("ui-sweep")) for (const file of UI_SWEEP_FILES) left.delete(file);
  if (skip.includes("browser")) for (const file of browserFiles(root, files)) left.delete(file);
  return files.filter((file) => left.has(file) || keep.includes(file));
}

/** The file names of a --keep value. */
export function parseKeep(text) {
  return [...new Set((text ?? "").split(",").map((name) => name.trim()).filter(Boolean))];
}

export function parseShard(text) {
  const match = /^(\d+)\/(\d+)$/.exec(text ?? "");
  const [part, parts] = match ? [Number(match[1]), Number(match[2])] : [];
  if (!(parts >= 1 && part >= 1 && part <= parts)) throw new Error(`--shard takes k/n with 1 <= k <= n, not ${text}`);
  return { part, parts };
}

// Longest file first onto the shard with the least time so far; ties go to the lower shard and the earlier name, so every runner computes the same split.
export function shardFiles(files, durations, parts) {
  const known = files.map((file) => durations[file]).filter((seconds) => Number.isFinite(seconds)).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  const weight = (file) => (Number.isFinite(durations[file]) ? durations[file] : median);
  const shards = Array.from({ length: parts }, () => ({ files: [], seconds: 0 }));
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const lightest = shards.reduce((best, shard) => (shard.seconds < best.seconds ? shard : best));
    lightest.files.push(file);
    lightest.seconds += weight(file);
  }
  return shards;
}

function readTable(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

// The committed table of this system, with each duration that a recent run recorded in its place.
export function readDurations(root = ROOT, recent = process.env.PRISM_TEST_DURATIONS_DIR, platform = process.platform) {
  const committed = readTable(path.join(root, durationsFile(platform, root)));
  if (!recent) return committed;
  let fresh;
  try {
    fresh = readTable(path.join(path.resolve(root, recent), `durations.${platform}.json`));
  } catch {
    // A table that cannot be read balances nothing, so the committed one decides.
    return committed;
  }
  const valid = Object.entries(fresh ?? {}).filter(([file, seconds]) => typeof file === "string" && Number.isFinite(seconds) && seconds > 0);
  return { ...committed, ...Object.fromEntries(valid) };
}

// Durations as the reporter writes them, one { file, seconds } JSON line per file, rounded up to whole seconds and sorted by file.
export function durationTable(lines) {
  const durations = {};
  for (const line of lines.filter(Boolean)) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof entry?.file !== "string" || !Number.isFinite(entry.seconds)) continue;
    durations[entry.file] = Math.max(1, Math.round(entry.seconds));
  }
  return Object.fromEntries(Object.entries(durations).sort(([a], [b]) => a.localeCompare(b)));
}

// Every durations-<platform>*.jsonl file below a folder, such as the downloaded artifacts of each shard, as one table per system.
export function collectDurations(folder) {
  const lines = new Map();
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(full);
      const match = entry.isFile() && /^durations-([a-z0-9]+)\b.*\.jsonl$/.exec(entry.name);
      if (match) lines.set(match[1], [...(lines.get(match[1]) ?? []), ...readFileSync(full, "utf8").split("\n")]);
    }
  };
  visit(folder);
  return Object.fromEntries([...lines].map(([platform, all]) => [platform, durationTable(all)]));
}

// Every test process first takes the real Claude Code and Codex off PATH, so no test can start a real session.
export const NO_HOST_PATH = pathToFileURL(path.join(ROOT, "test/server/fixtures/no-host-path.mjs")).href;

// The reporters of a shard that records its durations: the usual output on stdout, and one JSON line per file into the given file.
function recordingReporters(output) {
  const reporter = pathToFileURL(path.join(ROOT, "scripts/test-durations-reporter.mjs")).href;
  return [`--test-reporter=${process.stdout.isTTY ? "spec" : "tap"}`, "--test-reporter-destination=stdout", `--test-reporter=${reporter}`, `--test-reporter-destination=${output}`];
}

async function runTests(files, options, env = process.env) {
  const childEnv = { ...env };
  let ownedSeedCache = null;
  if (!childEnv.PRISM_TEST_SEED_CACHE) {
    ownedSeedCache = await mkdtemp(path.join(os.tmpdir(), "prism-seed-cache-"));
    childEnv.PRISM_TEST_SEED_CACHE = ownedSeedCache;
  }
  if (!childEnv.PRISM_PLAYWRIGHT_PATH && browserFiles(ROOT, files).length > 0) {
    const resolved = resolvePlaywrightPath();
    if (resolved) childEnv.PRISM_PLAYWRIGHT_PATH = resolved;
  }
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--test", "--import", NO_HOST_PATH, ...options, ...files.map((file) => path.join(TEST_DIRECTORY, file))], { cwd: ROOT, stdio: "inherit", env: childEnv });
      child.on("exit", (code, signal) => resolve(signal ? 1 : code ?? 1));
    });
  } finally {
    if (ownedSeedCache) await rm(ownedSeedCache, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

async function record(options) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "prism-test-durations-"));
  const output = path.join(directory, "durations.jsonl");
  try {
    const reporter = pathToFileURL(path.join(ROOT, "scripts/test-durations-reporter.mjs")).href;
    const code = await runTests(testFiles(), ["--test-reporter=spec", "--test-reporter-destination=stdout", `--test-reporter=${reporter}`, `--test-reporter-destination=${output}`, ...options]);
    const sorted = durationTable((await readFile(output, "utf8")).split("\n"));
    const table = durationsFile();
    writeFileSync(path.join(ROOT, table), `${JSON.stringify(sorted, null, 2)}\n`);
    process.stdout.write(`Recorded the durations of ${Object.keys(sorted).length} files in ${table}.\n`);
    return code;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const split = args.indexOf("--");
  const own = split >= 0 ? args.slice(0, split) : args;
  const options = split >= 0 ? args.slice(split + 1) : [];
  if (own.includes("--record")) process.exit(await record(options));
  const collecting = own.indexOf("--collect");
  if (collecting >= 0) {
    const [from, to] = own.slice(collecting + 1, collecting + 3);
    if (!from || !to) throw new Error("--collect takes the folder of recorded durations and the folder to write the tables into.");
    mkdirSync(to, { recursive: true });
    for (const [platform, table] of Object.entries(collectDurations(from))) {
      writeFileSync(path.join(to, `durations.${platform}.json`), `${JSON.stringify(table, null, 2)}\n`);
      process.stdout.write(`Collected the durations of ${Object.keys(table).length} files for ${platform}.\n`);
    }
    process.exit(0);
  }
  const skipping = own.findIndex((arg) => arg === "--skip" || arg.startsWith("--skip="));
  const skip = skipping < 0 ? [] : parseSkip(own[skipping].includes("=") ? own[skipping].slice("--skip=".length) : own[skipping + 1]);
  const keeping = own.findIndex((arg) => arg === "--keep" || arg.startsWith("--keep="));
  const keep = keeping < 0 ? [] : parseKeep(own[keeping].includes("=") ? own[keeping].slice("--keep=".length) : own[keeping + 1]);
  const skipped = skip.length ? ` (${skip.join(" and ")} files left out${keep.length ? `, except ${keep.length} that this change adds or edits` : ""})` : "";
  if (own.includes("--timing")) {
    const missing = TIMING_FILES.filter((file) => !testFiles().includes(file));
    if (missing.length) throw new Error(`The timing files ${missing.join(", ")} are gone; update TIMING_FILES in scripts/test-shard.mjs.`);
    const timing = withoutSkipped([...TIMING_FILES], skip, ROOT, keep);
    if (own.includes("--has-browser")) {
      process.stdout.write(`${browserFiles(ROOT, timing).length > 0}\n`);
      process.exit(0);
    }
    if (own.includes("--list")) {
      process.stdout.write(timing.length ? `${timing.join("\n")}\n` : "");
      process.exit(0);
    }
    process.stdout.write(`Timing run: ${timing.length} files, one at a time${skipped}.\n`);
    // node --test given no file runs every test it finds, so an empty run starts no test process.
    if (!timing.length) process.exit(0);
    process.exit(await runTests(timing, [...options.filter((option) => !option.startsWith("--test-concurrency")), "--test-concurrency=1"]));
  }
  if (own.includes("--desktop")) {
    const missing = DESKTOP_FILES.filter((file) => !testFiles().includes(file));
    if (missing.length) throw new Error(`The desktop files ${missing.join(", ")} are gone; update DESKTOP_FILES in scripts/test-shard.mjs.`);
    if (own.includes("--list")) {
      process.stdout.write(`${DESKTOP_FILES.join("\n")}\n`);
      process.exit(0);
    }
    process.stdout.write(`Desktop run: ${DESKTOP_FILES.length} ${DESKTOP_FILES.length === 1 ? "file" : "files"}.\n`);
    process.exit(await runTests([...DESKTOP_FILES], options));
  }
  const at = own.findIndex((arg) => arg === "--shard" || arg.startsWith("--shard="));
  const { part, parts } = parseShard(at < 0 ? undefined : own[at].includes("=") ? own[at].slice("--shard=".length) : own[at + 1]);
  const shard = shardFiles(withoutSkipped(shardedFiles(), skip, ROOT, keep), readDurations(), parts)[part - 1];
  if (own.includes("--has-browser")) {
    process.stdout.write(`${browserFiles(ROOT, shard.files).length > 0}\n`);
    process.exit(0);
  }
  if (own.includes("--list")) {
    process.stdout.write(shard.files.length ? `${shard.files.join("\n")}\n` : "");
    process.exit(0);
  }
  process.stdout.write(`Shard ${part} of ${parts}: ${shard.files.length} files, about ${Math.round(shard.seconds)} s of recorded test time${skipped}.\n`);
  if (!shard.files.length) process.exit(0);
  const output = process.env.PRISM_TEST_DURATIONS_OUT;
  const reporting = output && !options.some((option) => option.startsWith("--test-reporter")) ? recordingReporters(output) : [];
  process.exit(await runTests(shard.files, [...reporting, ...options]));
}
