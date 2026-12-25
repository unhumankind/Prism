import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { browserFiles, collectDurations, DESKTOP_FILES, DURATIONS, durationsFile, durationTable, parseKeep, parseShard, parseSkip, readDurations, shardedFiles, shardFiles, testFiles, TIMING_FILES, UI_SWEEP_FILES, withoutSkipped } from "./test-shard.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const run = promisify(execFile);

test("every server test file runs in exactly one shard, whatever the shard count", async () => {
  const files = testFiles();
  const durations = JSON.parse(await readFile(path.join(ROOT, DURATIONS), "utf8"));
  for (const parts of [1, 2, 3, 4, 7]) {
    const listed = shardFiles(files, durations, parts).flatMap((shard) => shard.files);
    assert.deepEqual([...listed].sort(), files, `${parts} shards list each file once`);
  }
});

test("every server test file runs once, in one shard, the timing run, or the desktop run, and each timing or desktop file is a test file", async () => {
  const files = testFiles();
  for (const file of [...TIMING_FILES, ...DESKTOP_FILES]) assert.ok(files.includes(file), `${file} is a server test file`);
  const durations = JSON.parse(await readFile(path.join(ROOT, DURATIONS), "utf8"));
  const sharded = shardFiles(shardedFiles(), durations, 4).flatMap((shard) => shard.files);
  assert.ok(!sharded.some((file) => TIMING_FILES.includes(file)), "no shard runs a timing file");
  assert.ok(!sharded.some((file) => DESKTOP_FILES.includes(file)), "no shard runs a desktop file");
  assert.ok(!TIMING_FILES.some((file) => DESKTOP_FILES.includes(file)), "the timing run holds no desktop file");
  assert.deepEqual([...sharded, ...TIMING_FILES, ...DESKTOP_FILES].sort(), files);
});

test("--desktop lists the desktop files, which --keep brings into no shard or timing run", async () => {
  const list = async (...args) => (await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), ...args, "--list"])).stdout.split("\n").filter(Boolean);
  assert.deepEqual(await list("--desktop"), [...DESKTOP_FILES]);
  const keep = ["--skip", "browser,ui-sweep", "--keep", DESKTOP_FILES.join(",")];
  for (const args of [["--shard", "1/1", ...keep], ["--timing", ...keep]]) {
    const listed = await list(...args);
    assert.ok(!listed.some((file) => DESKTOP_FILES.includes(file)), `${args[0]} lists no desktop file that a pull request edits`);
  }
});

test("--timing lists the timing files and runs nothing else", async () => {
  const { stdout } = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--timing", "--list"]);
  assert.deepEqual(stdout.trim().split("\n"), [...TIMING_FILES]);
});

test("shards are balanced by duration, so the heavy files go to different shards", () => {
  const durations = { "a.test.mjs": 300, "b.test.mjs": 200, "c.test.mjs": 100, "d.test.mjs": 100, "e.test.mjs": 100 };
  const shards = shardFiles(Object.keys(durations), durations, 2);
  assert.deepEqual(shards.map((shard) => shard.files), [["a.test.mjs", "d.test.mjs"], ["b.test.mjs", "c.test.mjs", "e.test.mjs"]]);
  assert.deepEqual(shards.map((shard) => shard.seconds), [400, 400]);
});

test("a file without a recorded duration counts as the median file, and a recorded file that is gone is ignored", () => {
  const durations = { "a.test.mjs": 10, "b.test.mjs": 20, "c.test.mjs": 30, "gone.test.mjs": 1000 };
  const shards = shardFiles(["a.test.mjs", "b.test.mjs", "c.test.mjs", "new.test.mjs"], durations, 2);
  assert.deepEqual(shards.map((shard) => shard.seconds), [40, 40]);
  assert.ok(shards[1].files.includes("new.test.mjs") || shards[0].files.includes("new.test.mjs"));
  assert.ok(!shards.flatMap((shard) => shard.files).includes("gone.test.mjs"));
});

test("the same files and durations always give the same shards", () => {
  const files = ["x.test.mjs", "y.test.mjs", "z.test.mjs", "w.test.mjs"];
  assert.deepEqual(shardFiles(files, {}, 3), shardFiles([...files].reverse(), {}, 3));
});

test("a shard is named k/n with 1 <= k <= n", async () => {
  assert.deepEqual(parseShard("2/3"), { part: 2, parts: 3 });
  for (const text of ["0/3", "4/3", "1/0", "3", "a/b", undefined]) assert.throws(() => parseShard(text), /--shard takes k\/n/);
  const listed = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--shard", "1/1", "--list"], { cwd: ROOT });
  assert.deepEqual(listed.stdout.trim().split("\n").sort(), shardedFiles(), "one shard of one lists every file but the timing and desktop files");
  const refused = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--shard", "5/4"], { cwd: ROOT }).then(() => null, (error) => error);
  assert.ok(refused, "an out-of-range shard fails");
});

test("a system balances by its own durations table when there is one, and by the shared one otherwise", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "prism-test-shard-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "test/server"), { recursive: true });
  await writeFile(path.join(root, "test/server/durations.win32.json"), "{}\n");
  assert.equal(durationsFile("win32", root), path.join("test/server", "durations.win32.json"));
  assert.equal(durationsFile("linux", root), DURATIONS);
  assert.equal(durationsFile("darwin", root), DURATIONS);
});

function folder(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "prism-test-shard-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("a recorded table rounds each file's seconds up to one at least and skips lines it cannot read", () => {
  const lines = ['{"file":"b.test.mjs","seconds":12.6}', "not json", '{"file":"a.test.mjs","seconds":0.2}', '{"seconds":3}', ""];
  assert.deepEqual(durationTable(lines), { "a.test.mjs": 1, "b.test.mjs": 13 });
});

test("collecting a run's shard files gives one table per system", (t) => {
  const recorded = folder(t);
  mkdirSync(path.join(recorded, "test-durations-linux-1"));
  mkdirSync(path.join(recorded, "test-durations-win32-1"));
  writeFileSync(path.join(recorded, "test-durations-linux-1", "durations-linux-1.jsonl"), '{"file":"a.test.mjs","seconds":4}\n');
  writeFileSync(path.join(recorded, "durations-linux-2.jsonl"), '{"file":"b.test.mjs","seconds":9}\n');
  writeFileSync(path.join(recorded, "test-durations-win32-1", "durations-win32-1.jsonl"), '{"file":"a.test.mjs","seconds":30}\n');
  writeFileSync(path.join(recorded, "notes.txt"), "not a table");
  assert.deepEqual(collectDurations(recorded), { linux: { "a.test.mjs": 4, "b.test.mjs": 9 }, win32: { "a.test.mjs": 30 } });
});

test("a recent table replaces the committed durations it names and keeps the others", (t) => {
  const root = folder(t);
  mkdirSync(path.join(root, "test/server"), { recursive: true });
  writeFileSync(path.join(root, "test/server/durations.json"), JSON.stringify({ "a.test.mjs": 5, "b.test.mjs": 7 }));
  mkdirSync(path.join(root, "recent"));
  writeFileSync(path.join(root, "recent/durations.linux.json"), JSON.stringify({ "b.test.mjs": 70, "c.test.mjs": 3, "d.test.mjs": -1 }));
  assert.deepEqual(readDurations(root, "recent", "linux"), { "a.test.mjs": 5, "b.test.mjs": 70, "c.test.mjs": 3 });
  assert.deepEqual(readDurations(root, undefined, "linux"), { "a.test.mjs": 5, "b.test.mjs": 7 }, "without a recent table the committed one decides");
  assert.deepEqual(readDurations(root, "missing", "linux"), { "a.test.mjs": 5, "b.test.mjs": 7 }, "a recent folder without this system's table changes nothing");
  writeFileSync(path.join(root, "recent/durations.linux.json"), "{ broken");
  assert.deepEqual(readDurations(root, "recent", "linux"), { "a.test.mjs": 5, "b.test.mjs": 7 }, "a table that cannot be read changes nothing");
});

test("each whole-app check file is a browser test file, and the browser files are those that reach the Playwright fixture", () => {
  const files = testFiles();
  const browser = browserFiles();
  for (const file of UI_SWEEP_FILES) assert.ok(files.includes(file), `${file} is a server test file`);
  assert.ok(browser.includes("review-kit-everywhere-browser.test.mjs"), "a file that imports the fixture is a browser file");
  assert.ok(browser.includes("review-places-shell-browser.test.mjs"), "a file that reaches the fixture through another fixture is a browser file");
  assert.ok(!browser.includes("shipped-history-browser.test.mjs"), "a file that only calls the app over HTTP is no browser file, whatever its name");
});

test("--skip takes the browser and ui-sweep categories and refuses any other", () => {
  assert.deepEqual(parseSkip(""), []);
  assert.deepEqual(parseSkip(undefined), []);
  assert.deepEqual(parseSkip("browser, ui-sweep,browser"), ["browser", "ui-sweep"]);
  assert.throws(() => parseSkip("browser,docs"), /not docs/);
});

test("a skipped category leaves its files out of the shards and the timing run, and the rest still run once", async () => {
  const files = shardedFiles();
  const browser = new Set(browserFiles());
  const kept = withoutSkipped(files, ["browser"]);
  assert.deepEqual(kept, files.filter((file) => !browser.has(file)));
  assert.deepEqual(withoutSkipped(files, ["ui-sweep"]), files.filter((file) => !UI_SWEEP_FILES.includes(file)));
  const durations = JSON.parse(await readFile(path.join(ROOT, DURATIONS), "utf8"));
  assert.deepEqual(shardFiles(kept, durations, 8).flatMap((shard) => shard.files).sort(), kept);
  const { stdout } = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--timing", "--skip", "browser", "--list"]);
  assert.deepEqual(stdout.trim().split("\n"), TIMING_FILES.filter((file) => !browser.has(file)));
});

test("a kept file runs although its category is left out, and a name that is no test file adds nothing", async () => {
  const files = shardedFiles();
  const browser = browserFiles();
  const [changed] = browser;
  assert.deepEqual(parseKeep(" a.test.mjs,,a.test.mjs ,b.test.mjs"), ["a.test.mjs", "b.test.mjs"]);
  assert.deepEqual(parseKeep(""), []);
  const kept = withoutSkipped(files, ["browser", "ui-sweep"], undefined, [changed, "gone.test.mjs"]);
  assert.deepEqual(kept, files.filter((file) => file === changed || (!browser.includes(file) && !UI_SWEEP_FILES.includes(file))));
  const listed = [];
  for (let part = 1; part <= 8; part += 1) {
    const { stdout } = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--shard", `${part}/8`, "--skip", "browser,ui-sweep", "--keep", changed, "--list"]);
    listed.push(...stdout.split("\n").filter(Boolean));
  }
  assert.deepEqual(listed.filter((file) => browser.includes(file)), [changed], "the one kept browser file runs in exactly one shard");
});

test("a run left with no file starts no test process, since node --test given no file runs every test it finds", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-empty-shard-"));
  try {
    const { stdout } = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--shard", "1000/1000", "--skip", "browser"], { cwd: folder });
    assert.match(stdout, /Shard 1000 of 1000: 0 files/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("non-browser tests that reuse review demo helpers are not classified as browser files", () => {
  const browser = new Set(browserFiles());
  for (const file of ["review-places-touched.test.mjs", "review-places-attention.test.mjs", "review-places-knowledge.test.mjs", "agent-archive-routes.test.mjs", "agents-list.test.mjs"]) {
    assert.equal(browser.has(file), false, `${file} is not a browser file`);
  }
});

test("--has-browser reports whether a shard or timing selection contains any browser test file", async () => {
  const [keptBrowser] = browserFiles();
  const skipAll = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--shard", "1/8", "--skip", "browser,ui-sweep", "--has-browser"], { cwd: ROOT });
  assert.equal(skipAll.stdout, "false\n");
  const timingSkipAll = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--timing", "--skip", "browser,ui-sweep", "--has-browser"], { cwd: ROOT });
  assert.equal(timingSkipAll.stdout, "false\n");
  const timingAll = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--timing", "--has-browser"], { cwd: ROOT });
  assert.equal(timingAll.stdout, "true\n");
  const keptResults = [];
  for (let part = 1; part <= 8; part += 1) {
    const { stdout } = await run(process.execPath, [path.join(ROOT, "scripts/test-shard.mjs"), "--shard", `${part}/8`, "--skip", "browser,ui-sweep", "--keep", keptBrowser, "--has-browser"], { cwd: ROOT });
    keptResults.push(stdout.trim());
  }
  assert.equal(keptResults.filter((value) => value === "true").length, 1, "exactly one shard carries the kept browser file");
});
