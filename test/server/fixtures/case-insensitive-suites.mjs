// Helper for running record store sync test suites under a case-insensitive filesystem preload on POSIX.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_TESTS = fileURLToPath(new URL("..", import.meta.url));
const PRELOAD = new URL("./case-insensitive-store.mjs", import.meta.url).href;
const exists = (target) => access(target).then(() => true, () => false);

export async function runCaseInsensitiveSuites(context, suites) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-case-suites-")));
  context.after(() => rm(root, { recursive: true, force: true }));
  const marker = path.join(root, "case-insensitive.loaded");
  const { NODE_TEST_CONTEXT: _, ...inherited } = process.env;
  const output = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--test", "--test-concurrency=2", "--test-reporter=tap", ...suites.map((suite) => path.join(SERVER_TESTS, suite))], {
      env: { ...inherited, TMPDIR: root, NODE_OPTIONS: `--import=${PRELOAD}`, PRISM_TEST_CASE_INSENSITIVE: root, PRISM_TEST_CASE_INSENSITIVE_MARKER: marker },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.stderr.on("data", (chunk) => { text += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, text }));
  });
  assert.ok(await exists(marker), "the suites ran with letter case ignored");
  const failed = output.text.split("\n").filter((line) => /^\s*not ok /.test(line));
  assert.equal(output.code, 0, failed.join("\n") || output.text.slice(-4000));
}
