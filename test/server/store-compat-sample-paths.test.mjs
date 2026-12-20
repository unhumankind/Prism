import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Requirements: docs/requirements/store-compatibility-check.md §3, §4, §7, §8.
// Contract: docs/plans/pull-request-previews/sample-paths/slice.md §1 to §7.
// Saved record samples are packed one file per record kind, test/store-samples/<folder>/<kind>.json, so every tracked sample path stays within
// the repository's path limit, which Codex's plain clone on Windows needs, while check-samples, cross-release, and save-samples read and write
// each sample as the store record it is, byte for byte.

const LINUX_ONLY = { skip: process.platform === "win32" && "the store compatibility check runs on Linux" };
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/store-compat.mjs");
const SAMPLES = path.join(ROOT, "test/store-samples");
const VERSION = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8")).version;
const { MAX_PATH_LENGTH } = await import(pathToFileURL(path.join(ROOT, "scripts/check-path-lengths.mjs")).href);
const { storeRecordKind } = await import(pathToFileURL(path.join(ROOT, "dist/server/workflow/record-kinds.mjs")).href).catch(() => ({ storeRecordKind: () => null }));
const PACKED_FILE = /^(?:\d+\.\d+\.\d+|unreleased)\/[a-z0-9-]+\.json$/;

function run(args, options = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { cwd: ROOT, timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, stdout, stderr });
    });
  });
}

async function folder(context) {
  const made = await mkdtemp(path.join(os.tmpdir(), "prism-sample-paths-"));
  context.after(() => rm(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return made;
}

async function put(base, relative, contents) {
  await mkdir(path.dirname(path.join(base, relative)), { recursive: true });
  await writeFile(path.join(base, relative), typeof contents === "string" || Buffer.isBuffer(contents) ? contents : `${JSON.stringify(contents, null, 2)}\n`);
}

// Every file below a folder, as forward-slash paths relative to it, sorted.
async function filesBelow(base, relative = "") {
  const found = [];
  let entries = [];
  try { entries = await readdir(path.join(base, relative), { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...(await filesBelow(base, child)));
    else found.push(child);
  }
  return found.sort();
}

// The bytes a packed sample stands for: its content as UTF-8, or its base64 decoded.
function sampleBytes(sample) {
  if (typeof sample.content === "string") return Buffer.from(sample.content, "utf8");
  return Buffer.from(sample.base64, "base64");
}

// A build folder as check-samples reads one, whose round trip gives back the bytes it read unless the body says otherwise.
async function stubBuild(base, { kinds, roundTrip = "return bytes;" }) {
  await put(base, ".claude-plugin/plugin.json", { name: "prism", version: "9.9.9" });
  await put(base, "dist/server/workflow/store-format.mjs", "export const STORE_FORMAT = 1;\n");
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

const KINDS = { "store-format": "/^store-format\\.json$/", initiative: "/^initiatives\\/[^/]+\\/initiative\\.json$/", artifact: "/^artifacts\\//" };
const FORMAT_SAMPLE = { path: "store-format.json", content: `${JSON.stringify({ schemaVersion: 1, format: 1, release: "0.47.3" })}\n` };
const INITIATIVE_SAMPLE = { path: "initiatives/sample-1/initiative.json", content: `${JSON.stringify({ a: 1 })}\n` };

test("§1 §6 every tracked sample path is a packed file of a release or unreleased, within the repository's path limit", () => {
  const tracked = execFileSync("git", ["ls-files", "-z", "test/store-samples"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  assert.ok(tracked.length > 0, "the repository tracks saved samples");
  for (const file of tracked) {
    assert.ok(file.length <= MAX_PATH_LENGTH, `${file} is ${file.length} characters, over ${MAX_PATH_LENGTH}`);
    assert.match(file.slice("test/store-samples/".length), PACKED_FILE, `${file} is a packed sample file`);
  }
});

test("§1 §7 the repository's packed samples name their kind and hold store paths of that kind, one sample per path in each folder", async () => {
  for (const name of await readdir(SAMPLES)) {
    const paths = new Set();
    for (const file of await readdir(path.join(SAMPLES, name))) {
      const value = JSON.parse(await readFile(path.join(SAMPLES, name, file), "utf8"));
      assert.equal(`${value.kind}.json`, file, `${name}/${file} names its kind`);
      assert.ok(Array.isArray(value.samples) && value.samples.length > 0, `${name}/${file} holds samples`);
      for (const sample of value.samples) {
        assert.equal(typeof sample.path, "string");
        assert.equal(storeRecordKind(sample.path), value.kind, `${name}/${file}: ${sample.path} is a ${value.kind} record`);
        assert.ok(!paths.has(sample.path), `${name}: one sample of ${sample.path}`);
        paths.add(sample.path);
        assert.ok(typeof sample.content === "string" || typeof sample.base64 === "string", `${name}/${file}: ${sample.path} holds content or base64`);
      }
    }
  }
});

test("§1 §3 check-samples hands the build each packed sample's exact bytes, from content or base64", async (context) => {
  const work = await folder(context);
  const text = "# Slice\r\nCRLF line, a tab\there, trailing space \nunicode: é ✓ 𝄞\nno final newline";
  const binary = Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x00, 0x0a]);
  const expected = { "artifacts/plans/sample-1/slice.md": Buffer.from(text, "utf8").toString("base64"), "artifacts/plans/sample-1/raw.md": binary.toString("base64") };
  const roundTrip = `const expected = ${JSON.stringify(expected)}; if (expected[relative] !== undefined && !Buffer.from(expected[relative], "base64").equals(Buffer.from(bytes))) throw new Error("bytes differ"); return bytes;`;
  const build = await stubBuild(path.join(work, "build"), { kinds: KINDS, roundTrip });
  const samples = path.join(work, "samples");
  await put(samples, "0.47.3/store-format.json", { kind: "store-format", samples: [FORMAT_SAMPLE] });
  await put(samples, "0.47.3/initiative.json", { kind: "initiative", samples: [INITIATIVE_SAMPLE] });
  await put(samples, "0.47.3/artifact.json", { kind: "artifact", samples: [{ path: "artifacts/plans/sample-1/slice.md", content: text }, { path: "artifacts/plans/sample-1/raw.md", base64: binary.toString("base64") }] });
  const result = await run(["check-samples", "--build", build, "--samples", samples]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /^fail: /m);

  const changed = await stubBuild(path.join(work, "changed"), { kinds: KINDS, roundTrip: "return relative.endsWith('slice.md') ? Buffer.concat([Buffer.from(bytes), Buffer.from('x')]) : bytes;" });
  const failed = await run(["check-samples", "--build", changed, "--samples", samples]);
  assert.equal(failed.code, 1, failed.stdout + failed.stderr);
  assert.deepEqual(failed.stdout.split(/\r?\n/).filter((line) => line.startsWith("fail: ")), ["fail: sample 0.47.3/artifacts/plans/sample-1/slice.md: content changed"]);
});

test("§2 a sample's kind comes from its path, whatever its packed file is named", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { kinds: KINDS });
  const samples = path.join(work, "samples");
  await put(samples, "0.47.3/store-format.json", { kind: "store-format", samples: [FORMAT_SAMPLE] });
  await put(samples, "0.47.3/old-kind-name.json", { kind: "old-kind-name", samples: [INITIATIVE_SAMPLE, { path: "artifacts/plans/a/slice.md", content: "# A\n" }] });
  const result = await run(["check-samples", "--build", build, "--samples", samples]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /^fail: /m);
});

test("§3 a sample folder in the old tree layout, or a packed file that breaks the form, is a setup error naming the file", async (context) => {
  const work = await folder(context);
  const build = await stubBuild(path.join(work, "build"), { kinds: KINDS });
  const cases = {
    tree: { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiatives/sample-1/initiative.json": { a: 1 } },
    "not json": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": "{ not json" },
    "other name": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.txt": { kind: "initiative", samples: [INITIATIVE_SAMPLE] } },
    "no samples": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [] } },
    "escaping path": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [{ path: "../initiatives/x/initiative.json", content: "{}\n" }] } },
    "absolute path": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [{ path: "/initiatives/x/initiative.json", content: "{}\n" }] } },
    "backslash path": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [{ path: "initiatives\\x\\initiative.json", content: "{}\n" }] } },
    "empty segment": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [{ path: "initiatives//initiative.json", content: "{}\n" }] } },
    "no content": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [{ path: "initiatives/x/initiative.json" }] } },
    "same path twice": { "0.47.3/store-format.json": { kind: "store-format", samples: [FORMAT_SAMPLE] }, "0.47.3/initiative.json": { kind: "initiative", samples: [INITIATIVE_SAMPLE] }, "0.47.3/other.json": { kind: "other", samples: [INITIATIVE_SAMPLE] } }
  };
  for (const [name, files] of Object.entries(cases)) {
    const samples = path.join(work, name.replaceAll(" ", "-"));
    for (const [relative, contents] of Object.entries(files)) await put(samples, relative, contents);
    const result = await run(["check-samples", "--build", build, "--samples", samples]);
    assert.equal(result.code, 2, `${name}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /^error: 0\.47\.3\//m, `${name}: the error names the folder and file`);
  }
});

test("§4 §5 §6 save-samples writes one packed file per kind under short names, each sample byte for byte the store's record", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const samples = path.join(work, "samples");
  const kept = path.join(work, "kept");
  const result = await run(["save-samples", "--release", ROOT, "--samples", samples, "--work", kept]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const written = await filesBelow(samples);
  assert.ok(written.length > 0, "the release saved samples");
  const machine = [kept, await realpath(kept), os.homedir()].filter((name) => name && name !== path.parse(name).root);
  let compared = 0;
  for (const file of written) {
    const repositoryPath = `test/store-samples/${file}`;
    assert.ok(repositoryPath.length <= MAX_PATH_LENGTH, `${repositoryPath} is ${repositoryPath.length} characters, over ${MAX_PATH_LENGTH}`);
    assert.match(file, new RegExp(`^${VERSION.replaceAll(".", "\\.")}/[a-z0-9-]+\\.json$`), `${file} is a packed file of the release`);
    const text = await readFile(path.join(samples, file), "utf8");
    const value = JSON.parse(text);
    assert.equal(text, `${JSON.stringify(value, null, 2)}\n`, `${file} is JSON indented by two spaces with a final newline`);
    assert.equal(`${VERSION}/${value.kind}.json`, file);
    assert.equal(value.samples.length, 1, `${file} holds one sample`);
    const [sample] = value.samples;
    assert.equal(storeRecordKind(sample.path), value.kind);
    assert.match(result.stdout, new RegExp(`^saved ${value.kind} ${VERSION.replaceAll(".", "\\.")}/${sample.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    const bytes = sampleBytes(sample);
    if (typeof sample.content === "string") assert.ok(Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes));
    const remote = execFileSync("git", ["-C", path.join(kept, "remote.git"), "show", `main:${sample.path}`], { maxBuffer: 64 * 1024 * 1024 });
    if (machine.some((name) => remote.toString("utf8").includes(name))) continue;
    assert.ok(bytes.equals(remote), `${sample.path} is saved byte for byte as the store holds it`);
    compared += 1;
  }
  assert.ok(compared > 0, "at least one saved sample was compared with the store's bytes");
});

test("§5 save-samples refuses a work folder that is not empty", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  await put(work, "kept/left.txt", "left\n");
  const result = await run(["save-samples", "--release", ROOT, "--samples", path.join(work, "samples"), "--work", path.join(work, "kept")]);
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /^error: /m);
});
