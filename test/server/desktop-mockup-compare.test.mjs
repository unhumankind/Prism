import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { skip } from "./fixtures/kit-browser.mjs";

// The desktop app's screens of the review app, put beside their approved mockups in scripts/review-demo/mockups/desktop-app/ by the
// mockup comparison, so the person who changes them reads every pair. Clauses are those of the local-alpha contract.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCENES = ["desktop-settings", "desktop-notify", "desktop-quit"];

test("§24 the mockup comparison puts each desktop scene beside its approved picture", { skip, timeout: 600000 }, async (context) => {
  const out = await mkdtemp(path.join(os.tmpdir(), "prism-desktop-mockups-"));
  context.after(() => rm(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const result = await new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, "scripts/review-demo/mockup-compare.mjs"), "--out", out, "--scenes", SCENES.join(","), "--widths", "1440,390", "--themes", "light,dark"], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr })));
  assert.equal(result.code, 0, result.stderr);
  const written = await readdir(out);
  for (const scene of SCENES) {
    for (const width of [1440, 390]) {
      const pair = written.find((name) => name.startsWith(`${scene}-${width}-light`) && name.endsWith(".png"));
      assert.ok(pair, `the comparison wrote ${scene} at ${width} pixels in the light theme: ${written.join(", ")}`);
      assert.ok((await stat(path.join(out, pair))).size > 0);
    }
    const approved = await readdir(path.join(ROOT, "scripts/review-demo/mockups/desktop-app"));
    assert.ok(approved.some((name) => name.startsWith(`${scene}-1440-light`)), `an approved picture of ${scene} exists`);
  }
});
