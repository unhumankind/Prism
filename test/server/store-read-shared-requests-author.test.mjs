import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirement: docs/requirements/store-read-performance.md §13.
// The shared action request tests answer a gate in a checkout that names its own Git author, so they pass on a runner whose global Git configuration names no user.

const SHARED_REQUESTS = fileURLToPath(new URL("./store-read-shared-requests.test.mjs", import.meta.url));

test("clause 1: the shared request tests pass on a runner without a global Git identity", async (context) => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-shared-requests-author-")));
  context.after(() => rm(home, { recursive: true, force: true }));
  const gitconfig = path.join(home, "gitconfig");
  await writeFile(gitconfig, "");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_TEST_CONTEXT$|XDG_CONFIG_HOME$|HOME$|USERPROFILE$)/i.test(key)));
  Object.assign(env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1" });
  const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", SHARED_REQUESTS], { cwd: path.dirname(SHARED_REQUESTS), env, encoding: "utf8", timeout: 600_000 });
  const output = `${run.stdout}\n${run.stderr}`;
  assert.doesNotMatch(output, /author_unknown/, output);
  assert.match(output, /^# fail 0$/m, output);
  assert.match(output, /^# pass [1-9]\d*$/m, output);
  assert.equal(run.status, 0, output);
});
