import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { checkDistFresh } from "./check-dist-fresh.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/check-dist-fresh.mjs");
const run = promisify(execFile);

async function write(root, relative, content = "// file\n", seconds = 1_700_000_000) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  const when = new Date(seconds * 1000);
  await utimes(file, when, when);
  return file;
}

async function freshFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "prism-dist-fresh-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await write(root, "src/server/app.mts", "", 1_700_000_000);
  await write(root, "dist/server/app.mjs", "", 1_700_000_001);
  await write(root, "src/server/public/view.ts", "", 1_700_000_000);
  await write(root, "dist/server/public/view.js", "", 1_700_000_001);
  await write(root, "src/server/public/view.html", "", 1_700_000_000);
  await write(root, "dist/server/public/view.html", "", 1_700_000_001);
  await write(root, "src/native-runtime/worker.mts", "", 1_700_000_000);
  await write(root, "dist/native-runtime/worker.mjs", "", 1_700_000_001);
  await write(root, "src/hooks/offer.mts", "", 1_700_000_000);
  await write(root, "dist/hooks/offer.mjs", "", 1_700_000_001);
  // Ignored source and dependency files.
  await write(root, "src/server/foo-types.mts", "", 1_700_000_500);
  await write(root, "src/server/ambient.d.ts", "", 1_700_000_500);
  await write(root, "src/server/test/helper.mts", "", 1_700_000_500);
  await write(root, "src/native-runtime/package.json", "{}", 1_700_000_500);
  await write(root, "src/native-runtime/stubs/a.mjs", "", 1_700_000_500);
  await write(root, "dist/native-runtime/node_modules/dep/index.js", "", 1_700_000_000);
  return root;
}

test("reports fresh when all dist outputs exist, match ignores, and are at least as new as src", async (t) => {
  const root = await freshFixture(t);
  assert.deepEqual(await checkDistFresh(root), { fresh: true, missing: [], stale: [], obsolete: [] });
});

test("reports missing, stale, and obsolete runtime outputs", async (t) => {
  const root = await freshFixture(t);
  await rm(path.join(root, "dist/hooks/offer.mjs"));
  const newer = new Date(1_700_000_010 * 1000);
  await utimes(path.join(root, "src/server/app.mts"), newer, newer);
  await write(root, "dist/server/old/obsolete.mjs", "", 1_700_000_001);

  assert.deepEqual(await checkDistFresh(root), {
    fresh: false,
    missing: ["dist/hooks/offer.mjs"],
    stale: ["dist/server/app.mjs"],
    obsolete: ["dist/server/old/obsolete.mjs"]
  });
});

test("CLI exits 0 when fresh, exits 1 with rebuild instructions when stale, and honors PRISM_SKIP_DIST_CHECK=1", async (t) => {
  const root = await freshFixture(t);
  await run(process.execPath, [SCRIPT, "--root", root]);

  const newer = new Date(1_700_000_010 * 1000);
  await utimes(path.join(root, "src/server/app.mts"), newer, newer);

  await assert.rejects(
    run(process.execPath, [SCRIPT, "--root", root]),
    (error) => error.code === 1 && /npm run build:native/.test(error.stderr) && /dist\/server\/app\.mjs/.test(error.stderr)
  );

  await run(process.execPath, [SCRIPT, "--root", root], {
    env: { ...process.env, PRISM_SKIP_DIST_CHECK: "1" }
  });
});

test("the built dist directory in this repository is fresh", async () => {
  assert.deepEqual(await checkDistFresh(), { fresh: true, missing: [], stale: [], obsolete: [] });
});
