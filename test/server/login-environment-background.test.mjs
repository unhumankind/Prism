import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readLoginEnvironment } from "../../dist/server/login-environment.mjs";

// A login shell whose profile leaves a background job running still gives its environment once it has exited.

const skip = process.platform === "win32" ? "a login shell is read on macOS and Linux only" : false;

test("a profile's background job that keeps standard output open does not hold back the login environment", { skip }, async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-login-shell-"));
  const file = path.join(folder, "shell");
  await writeFile(file, '#!/bin/sh\nsleep 5 &\nexec /bin/sh -c "$4"\n');
  await chmod(file, 0o755);
  const login = await readLoginEnvironment({ env: { ...process.env, SHELL: file }, timeoutMs: 2000 });
  assert.equal(login.source, "login-shell");
});
