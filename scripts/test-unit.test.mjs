import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { TIMING_FILES, browserFiles } from "./test-shard.mjs";
import { unitTestFiles } from "./test-unit.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/test-unit.mjs");
const run = promisify(execFile);

async function write(root, relative, content) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

test("unitTestFiles includes pure in-memory tests and excludes heavy, browser, and timing tests", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "prism-unit-files-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  await write(root, "dist/server/pure.mjs", "export const value = 42;\n");
  await write(root, "test/server/fixtures/pure-helper.mjs", "import '../../dist/server/pure.mjs';\nexport const twice = (n) => n * 2;\n");
  await write(root, "test/server/fixtures/temp-helper.mjs", "import { mkdtemp } from 'node:fs/promises';\nexport { mkdtemp };\n");
  await write(root, "test/server/fixtures/proc-helper.mjs", "import { spawn } from 'node:child_process';\nexport { spawn };\n");
  await write(root, "test/server/fixtures/kit-browser.mjs", "export const browser = true;\n");

  await write(root, "test/server/pure.test.mjs", "import { twice } from './fixtures/pure-helper.mjs';\nimport assert from 'node:assert/strict';\nassert.equal(twice(2), 4);\n");
  await write(root, "test/server/uses-temp.test.mjs", "import { mkdtemp } from './fixtures/temp-helper.mjs';\nvoid mkdtemp;\n");
  await write(root, "test/server/uses-proc.test.mjs", "import { spawn } from './fixtures/proc-helper.mjs';\nvoid spawn;\n");
  await write(root, "test/server/uses-browser.test.mjs", "import './fixtures/kit-browser.mjs';\n");
  await write(root, `test/server/${TIMING_FILES[0]}`, "export const timing = true;\n");

  assert.deepEqual(unitTestFiles(root), ["pure.test.mjs"]);

  const { stdout } = await run(process.execPath, [SCRIPT, "--root", root, "--list"]);
  assert.equal(stdout, "pure.test.mjs\n");
});

test("repository unitTestFiles returns sorted in-memory tests disjoint from browser and timing files", async () => {
  const unit = unitTestFiles();
  assert.ok(unit.length > 0, "finds pure unit tests in the repository");
  assert.deepEqual(unit, [...unit].sort());

  const excluded = new Set([...browserFiles(), ...TIMING_FILES]);
  for (const file of unit) {
    assert.ok(!excluded.has(file), `${file} must not overlap browser or timing files`);
  }

  const { stdout } = await run(process.execPath, [SCRIPT, "--list"]);
  assert.equal(stdout, `${unit.join("\n")}\n`);
});
