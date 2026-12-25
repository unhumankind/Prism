import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseLoginOutput, readLoginEnvironment } from "../../dist/server/login-environment.mjs";

// How the desktop entry reads the person's login environment, and falls back to its own when the login shell gives none.

const skip = process.platform === "win32" ? "a login shell is read on macOS and Linux only" : false;

async function shell(body) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-login-shell-"));
  const file = path.join(folder, "shell");
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

test("the login shell's environment is read between the markers, whatever its profile prints around them", { skip }, async () => {
  const file = await shell('echo "welcome back"\nexport LOGIN_ONLY="two\nlines"\nexec /bin/sh -c "$4"');
  const login = await readLoginEnvironment({ env: { ...process.env, SHELL: file } });
  assert.equal(login.source, "login-shell");
  assert.equal(login.environment.LOGIN_ONLY, "two\nlines");
});

test("a shell that prints no environment leaves the entry's own environment", { skip }, async () => {
  const env = { ...process.env, SHELL: await shell("echo nothing here") };
  assert.deepEqual(await readLoginEnvironment({ env }), { source: "inherited", environment: env });
});

test("a shell that has not finished within the bound leaves the entry's own environment", { skip }, async () => {
  const env = { ...process.env, SHELL: await shell("sleep 30") };
  const started = Date.now();
  const login = await readLoginEnvironment({ env, timeoutMs: 300 });
  assert.equal(login.source, "inherited");
  assert.ok(Date.now() - started < 5000);
});

test("Windows always keeps the entry's own environment", async () => {
  const env = { SHELL: "/nonexistent" };
  assert.deepEqual(await readLoginEnvironment({ env, platform: "win32" }), { source: "inherited", environment: env });
});

test("output without both markers, or with a value that is not an object, is no environment", () => {
  assert.equal(parseLoginOutput("no markers"), null);
  assert.equal(parseLoginOutput("__PRISM_LOGIN_ENVIRONMENT_START__[1]__PRISM_LOGIN_ENVIRONMENT_END__"), null);
  assert.deepEqual(parseLoginOutput("x__PRISM_LOGIN_ENVIRONMENT_START__{\"A\":\"1\",\"B\":2}__PRISM_LOGIN_ENVIRONMENT_END__y"), { A: "1" });
});
