import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { keptFiles, skippedCategories } from "./test-selection.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const run = promisify(execFile);

test("a push, a nightly run, or a release run leaves out nothing on either system", () => {
  for (const os of ["linux", "windows"]) assert.deepEqual(skippedCategories({ os, pullRequest: false, changed: ["skills/x/SKILL.md"] }), []);
});

test("a pull request runs no browser file on Windows, whatever it changes", () => {
  for (const changed of [null, [], ["src/server/review/public/app.js"]]) assert.deepEqual(skippedCategories({ os: "windows", pullRequest: true, changed }), ["browser", "ui-sweep"]);
});

test("on Linux a pull request runs the whole-app checks only when it changes a path they read", () => {
  const skips = (changed) => skippedCategories({ os: "linux", pullRequest: true, changed });
  assert.deepEqual(skips(["skills/design/SKILL.md", "src/server/session/runs.mts"]), ["ui-sweep"]);
  for (const file of ["src/server/review/public/kit/button.js", "src/server/review/workspace-sync.mts", "scripts/review-demo/mockups/places/mock.html", "test/server/fixtures/kit-browser.mjs", "package-lock.json", ".github/workflows/validate.yml", "scripts/test-selection.mjs", "test/server/review-layout-check.test.mjs"]) {
    assert.deepEqual(skips(["skills/design/SKILL.md", file]), [], `${file} runs the whole-app checks`);
  }
  assert.deepEqual(skips(null), [], "an unknown list of changes runs them");
});

test("on Linux a pull request skips browser files only when every changed path is non-runtime documentation or skill content", () => {
  const skips = (changed) => skippedCategories({ os: "linux", pullRequest: true, changed });
  assert.deepEqual(skips([
    "skills/design/SKILL.md",
    "docs/skill-language.md",
    "README.md",
    "CONTRIBUTING.md",
    "AGENTS.md",
    "CHANGELOG.md",
    "LICENSE",
    ".github/pull_request_template.md",
    ".github/ISSUE_TEMPLATE/bug_report.md"
  ]), ["browser", "ui-sweep"]);
  assert.deepEqual(skips([]), ["ui-sweep"], "an empty list keeps browser checks running");
  assert.deepEqual(skippedCategories({ os: "linux", pullRequest: false, changed: ["skills/design/SKILL.md", "README.md"] }), []);
  for (const file of [
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
    ".antigravity-plugin/plugin.json",
    ".agents/plugins/marketplace.json",
    "assets/icon.png",
    "src/server/session/runs.mts",
    "src/server/review/public/app.js"
  ]) {
    const result = skips(["skills/design/SKILL.md", file]);
    assert.ok(!result.includes("browser"), `${file} keeps browser tests enabled`);
  }
});

test("a pull request keeps each server test file it adds or edits, and nothing else or outside a pull request", () => {
  const changed = ["test/server/new-page-browser.test.mjs", "test/server/fixtures/kit-browser.mjs", "scripts/test-shard.test.mjs", "src/server/review/app.mts", "test/server/a-browser.test.mjs", "test/server/new-page-browser.test.mjs"];
  assert.deepEqual(keptFiles({ pullRequest: true, changed }), ["a-browser.test.mjs", "new-page-browser.test.mjs"]);
  assert.deepEqual(keptFiles({ pullRequest: false, changed }), []);
  assert.deepEqual(keptFiles({ pullRequest: true, changed: null }), [], "an unknown list keeps nothing, and the Linux shards run every file then");
});

test("the command prints the categories as one --skip value, and with --kept the kept files as one --keep value", async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-test-selection-"));
  try {
    const changed = path.join(folder, "changed");
    await writeFile(changed, "skills/design/SKILL.md\r\nsrc/server/session/runs.mts\n");
    const script = path.join(ROOT, "scripts/test-selection.mjs");
    assert.equal((await run(process.execPath, [script, "--os", "linux", "--pull-request", "--changed", changed])).stdout, "ui-sweep\n");
    await writeFile(changed, "skills/design/SKILL.md\r\ndocs/contributing/index.md\r\nREADME.md\n");
    assert.equal((await run(process.execPath, [script, "--os", "linux", "--pull-request", "--changed", changed])).stdout, "browser,ui-sweep\n");
    assert.equal((await run(process.execPath, [script, "--os", "windows", "--pull-request"])).stdout, "browser,ui-sweep\n");
    assert.equal((await run(process.execPath, [script, "--os", "linux"])).stdout, "\n");
    await writeFile(changed, "test/server/one-browser.test.mjs\nskills/design/SKILL.md\ntest/server/two.test.mjs\n");
    assert.equal((await run(process.execPath, [script, "--kept", "--pull-request", "--changed", changed])).stdout, "one-browser.test.mjs,two.test.mjs\n");
    assert.equal((await run(process.execPath, [script, "--kept", "--changed", changed])).stdout, "\n");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
