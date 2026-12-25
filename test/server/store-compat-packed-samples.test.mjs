import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Replaces store-compat-samples.test.mjs, the frozen test of an earlier slice, for the packed sample layout of the sample-paths fix.
// Requirements: docs/requirements/store-compatibility-check.md §3, §4, §8.
// Contract: docs/plans/pull-request-previews/store-compatibility-check/slice.md §1 to §8,
// with the samples packed one file per record kind as docs/plans/pull-request-previews/sample-paths/slice.md §1 to §3 say.
// `node scripts/store-compat.mjs check-samples` reads every saved record sample with a build and writes it back, and fails on a field lost or changed,
// on a record kind of the build that no sample holds, and on a store format raise that the pull request does not mark.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/store-compat.mjs");
const SAMPLES = path.join(ROOT, "test/store-samples");

const KINDS = [
  "store-format", "housekeeping", "roadmap", "project-settings", "repository",
  "initiative", "state", "work-item", "claim", "asker", "continuation", "resolution", "setting",
  "review", "change-map", "design-view", "frozen-tests", "test-command", "run",
  "approval-asker", "approval-continuation", "approval-resolution", "test-commands", "computer",
  "format-migration", "format-finding", "migration", "artifact-migration",
  "artifact", "artifact-status", "artifact-accepted", "artifact-comment", "artifact-note", "artifact-identity"
];

const EXAMPLES = {
  "store-format": "store-format.json", housekeeping: ".gitattributes", roadmap: "roadmap.json", "project-settings": "project-settings.json",
  repository: "repositories/prism.json", initiative: "initiatives/a/initiative.json", state: "initiatives/a/state.json", "work-item": "initiatives/a/work-item.json",
  claim: "initiatives/a/claims/s.json", asker: "initiatives/a/askers/gate-0123456789ab.json", continuation: "initiatives/a/continuations/gate-0123456789ab.json",
  resolution: "initiatives/a/resolutions/gate-0123456789ab/asking-0123456789abcdef.json", setting: "initiatives/a/settings/autonomy.json",
  review: "initiatives/a/slices/s/review.json", "change-map": "initiatives/a/slices/s/change-map.json", "design-view": "initiatives/a/slices/s/design-view.json",
  "frozen-tests": "initiatives/a/slices/s/frozen-tests.json", "test-command": "initiatives/a/slices/s/test-command.json", run: "initiatives/a/slices/s/runs/r1.json",
  "approval-asker": "approval-askers/approval-0123456789ab.json", "approval-continuation": "approval-continuations/approval-0123456789ab.json",
  "approval-resolution": "approval-resolutions/approval-0123456789ab/asking-0123456789abcdef.json", "test-commands": "test-commands/prism/prism.json",
  computer: "computers/machine-0123456789abcdef.json", "format-migration": "format-migrations/run-0123456789abcdef.json", "format-finding": "format-findings/finding-0123456789abcdef.json",
  migration: "migrations/2026-12-01T10-00-00-000Z-0123abcd.json", "artifact-migration": "artifact-migrations/2026-12-01T10-00-00-000Z-0123abcd.json",
  artifact: "artifacts/repositories/prism/requirements/a.md", "artifact-status": "artifact-status/repositories/prism/requirements/a.md/status.json",
  "artifact-accepted": `artifact-accepted/${"a".repeat(64)}`, "artifact-comment": "artifact-comments/repositories/prism/requirements/a.md/2026-12-01T10-00-00-000Z-0123abcd.json",
  "artifact-note": "artifact-notes/repositories/prism/requirements/a.md/n-0123456789abcdef/2026-12-01T10-00-00-000Z-0123abcd.json",
  "artifact-identity": "artifact-identity/repositories/prism/requirements/a.md"
};

function run(args, options = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { cwd: ROOT, timeout: 120000, maxBuffer: 16 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, stdout, stderr });
    });
  });
}

async function folder(context) {
  const made = await mkdtemp(path.join(os.tmpdir(), "prism-store-compat-"));
  context.after(() => rm(made, { recursive: true, force: true }));
  return made;
}

async function put(base, relative, contents) {
  await mkdir(path.dirname(path.join(base, relative)), { recursive: true });
  await writeFile(path.join(base, relative), typeof contents === "string" ? contents : `${JSON.stringify(contents)}\n`);
}

/**
 * A build folder as the check reads one: a plugin manifest with its version, the store format of store-format.mjs, and the record-kinds.mjs boundary.
 * kinds maps each kind to a test on a store-relative path; roundTrip is the body of an async (relative, bytes) function that returns the bytes written back.
 */
async function stubBuild(base, { version = "9.9.9", format = 1, kinds = { initiative: "/^initiatives\\/[^/]+\\/initiative\\.json$/", "store-format": "/^store-format\\.json$/" }, roundTrip = "return bytes;" } = {}) {
  await put(base, ".claude-plugin/plugin.json", { name: "prism", version });
  await put(base, "dist/server/workflow/store-format.mjs", `export const STORE_FORMAT = ${format};\n`);
  const tests = Object.entries(kinds).map(([kind, pattern]) => `[${JSON.stringify(kind)}, ${pattern}]`).join(", ");
  await put(base, "dist/server/workflow/record-kinds.mjs", [
    `const KINDS = [${tests}];`,
    "export const STORE_RECORD_KINDS = Object.freeze(KINDS.map(([kind]) => kind));",
    "export function storeRecordKind(relative) { const found = KINDS.find(([, pattern]) => pattern.test(relative)); return found ? found[0] : null; }",
    `export async function roundTripRecord(relative, bytes) { ${roundTrip} }`,
    ""
  ].join("\n"));
  return base;
}

const FORMAT_1 = { schemaVersion: 1, format: 1, release: "0.47.3" };
const INITIATIVE = "0.47.3/initiatives/sample-1/initiative.json";

// The packed file a store path's sample goes in: the kind its path has in the stub builds below, else the path's first segment.
const packedKind = (relative) => (relative === "store-format.json" ? "store-format" : /^initiatives\/[^/]+\/initiative\.json$/.test(relative) ? "initiative" : relative.split("/")[0].replace(/[^a-z0-9-]/g, ""));

/** Saved samples, given as "<folder>/<store path>": contents, packed into <folder>/<kind>.json files as save-samples writes them. */
async function samples(base, files) {
  const packed = new Map();
  for (const [name, contents] of Object.entries(files)) {
    const [folder, ...rest] = name.split("/");
    const relative = rest.join("/");
    const file = `${folder}/${packedKind(relative)}.json`;
    if (!packed.has(file)) packed.set(file, { kind: packedKind(relative), samples: [] });
    packed.get(file).samples.push({ path: relative, content: typeof contents === "string" ? contents : `${JSON.stringify(contents)}\n` });
  }
  for (const [file, value] of packed) await put(base, file, `${JSON.stringify(value, null, 2)}\n`);
  return base;
}

const failures = (stdout) => stdout.split(/\r?\n/).filter((line) => line.startsWith("fail: "));

test("§1 the build's record kinds are the fixed list, and each store path of a kind reads as that kind", async () => {
  const { STORE_RECORD_KINDS, storeRecordKind } = await import(pathToFileURL(path.join(ROOT, "dist/server/workflow/record-kinds.mjs")).href);
  assert.deepEqual([...STORE_RECORD_KINDS], KINDS);
  for (const [kind, relative] of Object.entries(EXAMPLES)) assert.equal(storeRecordKind(relative), kind, relative);
  assert.equal(storeRecordKind(".gitignore"), "housekeeping");
  for (const relative of [".prism-sync/status.json", "initiatives/a/initiative.json.lock", "README.md", "initiatives/a/.initiative.json.tmp", "unknown/thing.json"]) {
    assert.equal(storeRecordKind(relative), null, relative);
  }
});

test("§1 every file the store shares has a record kind, and no other file has one", async () => {
  const { storeRecordKind } = await import(pathToFileURL(path.join(ROOT, "dist/server/workflow/record-kinds.mjs")).href);
  const { isStoreFile } = await import(pathToFileURL(path.join(ROOT, "dist/server/workflow/record-store.mjs")).href);
  for (const relative of [...Object.values(EXAMPLES), ".gitignore", ".prism-sync/status.json", "README.md", "initiatives/a/initiative.json.lock", "migrations/x.json"]) {
    assert.equal(storeRecordKind(relative) !== null, isStoreFile(relative), relative);
  }
});

test("§2 the repository's saved samples hold every record kind of this build and round-trip through it", async () => {
  // A build that raises the store format on purpose is checked as its pull request's store-format label checks it, and only that one failure is waived.
  const first = await run(["check-samples"]);
  const raise = failures(first.stdout).length === 1 && /^fail: store format raised from \d+ to \d+ without the store-format label$/.test(failures(first.stdout)[0]);
  const result = raise ? await run(["check-samples", "--store-format-change"]) : first;
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), []);
  const held = new Set();
  const { storeRecordKind } = await import(pathToFileURL(path.join(ROOT, "dist/server/workflow/record-kinds.mjs")).href);
  for (const release of await readdir(SAMPLES)) {
    for (const file of await readdir(path.join(SAMPLES, release))) {
      for (const sample of JSON.parse(await readFile(path.join(SAMPLES, release, file), "utf8")).samples) held.add(storeRecordKind(sample.path));
    }
  }
  for (const kind of KINDS) assert.ok(held.has(kind), `a saved sample holds a ${kind} record`);
});

test("§3 a field that the build loses on its way back fails the check, naming the sample and the field", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { roundTrip: "const value = JSON.parse(bytes); if (value.b) delete value.b.c; return Buffer.from(JSON.stringify(value));" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1, b: { c: 2, d: 3 } } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), [`fail: sample ${INITIATIVE}: field /b/c lost`]);
});

test("§3 a field whose value the build changes fails the check, and a field the build adds does not", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { roundTrip: "const value = JSON.parse(bytes); value.a = 'one'; value.added = true; return Buffer.from(JSON.stringify(value));" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1, list: [1, 2] } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), [`fail: sample ${INITIATIVE}: field /a changed`]);
});

test("§3 an array element the build drops is named by its index", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { roundTrip: "const value = JSON.parse(bytes); if (value.list) value.list.pop(); return Buffer.from(JSON.stringify(value));" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { list: [1, 2, 3] } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), [`fail: sample ${INITIATIVE}: field /list/2 lost`]);
});

test("§3 a sample the build cannot read fails the check with the build's reason", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { roundTrip: "throw new Error('slices is missing');" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1 } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(failures(result.stdout).includes(`fail: sample ${INITIATIVE}: unreadable: slices is missing`), result.stdout);
});

test("§3 a sample that is not JSON fails only when its bytes come back changed", async (context) => {
  const work = await folder(context);
  const kinds = { "store-format": "/^store-format\\.json$/", artifact: "/^artifacts\\//" };
  const same = await stubBuild(path.join(work, "same"), { kinds });
  const changed = await stubBuild(path.join(work, "changed"), { kinds, roundTrip: "return Buffer.concat([bytes, Buffer.from('x')]);" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, "0.47.3/artifacts/plans/sample-1/slice.md": "# Slice\n" });
  const kept = await run(["check-samples", "--build", same, "--samples", saved]);
  assert.equal(kept.code, 0, kept.stdout + kept.stderr);
  const result = await run(["check-samples", "--build", changed, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), ["fail: sample 0.47.3/artifacts/plans/sample-1/slice.md: content changed"]);
});

test("§4 a sample whose path this build reads as no record kind fails the check", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"));
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1 }, "0.47.3/widgets/w-1.json": { w: 1 } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), ["fail: sample 0.47.3/widgets/w-1.json: no record kind in this build"]);
});

test("§5 a record kind of the build that no saved sample holds fails the check, naming the kind", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { kinds: { "store-format": "/^store-format\\.json$/", initiative: "/^initiatives\\/[^/]+\\/initiative\\.json$/", widget: "/^widgets\\//" } });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1 } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), ["fail: record kind widget has no saved sample"]);
});

test("§5 a hand-made sample under unreleased covers a new record kind and is round-tripped too", async (context) => {
  const work = await folder(context);
  const kinds = { "store-format": "/^store-format\\.json$/", initiative: "/^initiatives\\/[^/]+\\/initiative\\.json$/", widget: "/^widgets\\//" };
  const build = await stubBuild(path.join(work, "build"), { kinds, roundTrip: "const value = JSON.parse(bytes); delete value.lost; return Buffer.from(JSON.stringify(value));" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1 }, "unreleased/widgets/w-1.json": { w: 1, lost: true } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), ["fail: sample unreleased/widgets/w-1.json: field /lost lost"]);
});

test("§6 a raised store format without the mark fails the check and skips the round trip", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { format: 2, roundTrip: "throw new Error('a raised format reads otherwise');" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1 } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), ["fail: store format raised from 1 to 2 without the store-format label"]);
});

test("§6 a raised store format with the mark passes and skips the round trip of the older format's samples", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { format: 2, roundTrip: "throw new Error('a raised format reads otherwise');" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1 } });
  const result = await run(["check-samples", "--build", build, "--samples", saved, "--store-format-change"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), []);
  assert.match(result.stdout, /^store format raised from 1 to 2$/m);
});

test("§7 the newest release's store-format sample gives the released format, and samples of an older format are not round-tripped", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { roundTrip: "if (relative.includes('old-1')) throw new Error('format 0 record'); return bytes;" });
  const saved = await samples(path.join(work, "samples"), {
    "0.10.0/initiatives/old-1/initiative.json": { a: 1 },
    "0.47.3/store-format.json": FORMAT_1,
    [INITIATIVE]: { a: 1 }
  });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), []);
  assert.doesNotMatch(result.stdout, /store format raised/);
});

test("§8 every failure of one run is reported, one line each, before the check exits 1", async (context) => {
  const work = await folder(context);
  const kinds = { "store-format": "/^store-format\\.json$/", initiative: "/^initiatives\\/[^/]+\\/initiative\\.json$/", widget: "/^widgets\\//" };
  const build = await stubBuild(path.join(work, "build"), { kinds, roundTrip: "const value = JSON.parse(bytes); delete value.a; delete value.b; return Buffer.from(JSON.stringify(value));" });
  const saved = await samples(path.join(work, "samples"), { "0.47.3/store-format.json": FORMAT_1, [INITIATIVE]: { a: 1, b: 2 } });
  const result = await run(["check-samples", "--build", build, "--samples", saved]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout).sort(), [
    "fail: record kind widget has no saved sample",
    `fail: sample ${INITIATIVE}: field /a lost`,
    `fail: sample ${INITIATIVE}: field /b lost`
  ].sort());
});

test("§8 a build folder without the record kinds module is a setup error, exit 2", async (context) => {
  const work = await folder(context);
  const result = await run(["check-samples", "--build", path.join(work, "missing"), "--samples", SAMPLES]);
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /^error: /m);
  const unknown = await run(["check-samples", "--no-such-option"]);
  assert.equal(unknown.code, 2, unknown.stdout + unknown.stderr);
});
