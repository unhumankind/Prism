import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, writeToken } from "./fixtures/desktop-entry.mjs";
import { settled } from "./fixtures/wait.mjs";

// The desktop entry reads the person's login environment, so harnesses that a terminal finds are found however the app was opened,
// and passes it through Prism's one environment allowlist, so no credential reaches the server or anything it runs.
// Clauses are those of the local-alpha contract.

const POSIX = process.platform !== "win32";
const skip = POSIX ? false : "a login shell is read on macOS and Linux only";

/**
 * A fake login shell, as SHELL names it: invoked as `<shell> -l -i -c <command>`, it adds what a person's shell profile adds, a folder
 * on PATH with a fake `claude`, a token, a Node preload, and a variable no list names, and runs the command with them.
 */
async function loginShell(folder, { fails = false } = {}) {
  const bin = path.join(folder.parent, "login-bin");
  await mkdir(bin, { recursive: true });
  const seen = path.join(folder.parent, "claude-saw.env");
  const args = path.join(folder.parent, "shell-args.txt");
  await writeFile(path.join(bin, "claude"), `#!/bin/sh\nenv > "${seen}"\necho '[]'\n`);
  await chmod(path.join(bin, "claude"), 0o755);
  const shell = path.join(folder.parent, "login-shell");
  await writeFile(shell, fails
    ? "#!/bin/sh\nexit 3\n"
    : `#!/bin/sh\nprintf '%s\\n' "$@" > "${args}"\nexport PATH="${bin}:$PATH" GITHUB_TOKEN=ghp_login MY_SERVICE_SECRET=hunter2 NODE_OPTIONS=--require=/tmp/preload.js UNLISTED_LOGIN_VARIABLE=1 LANG=en_GB.UTF-8\nexec /bin/sh -c "$4"\n`);
  await chmod(shell, 0o755);
  return { shell, bin, seen, args };
}

async function harnesses(entry) {
  entry.send({ type: "open", place: null });
  const { url } = await entry.next("open");
  const token = await writeToken(url);
  const answer = await fetch(new URL("api/harnesses", entry.ready.url), { headers: { "X-Prism-Write": token } });
  assert.equal(answer.status, 200, await answer.clone().text());
  return answer.json();
}

test("§14 the entry reads the login shell named by SHELL as <shell> -l -i -c <command> and says so", { skip }, async (context) => {
  const folder = await stateFolder(context);
  const fake = await loginShell(folder);
  const entry = await readyEntry(context, folder, { SHELL: fake.shell });
  assert.deepEqual(entry.messages[0], { type: "environment", source: "login-shell" });
  const args = (await readFile(fake.args, "utf8")).split("\n").slice(0, 3);
  assert.deepEqual(args, ["-l", "-i", "-c"]);
});

test("§14 a login shell that fails leaves the entry on its own environment, and it says so", { skip }, async (context) => {
  const folder = await stateFolder(context);
  const fake = await loginShell(folder, { fails: true });
  const entry = await readyEntry(context, folder, { SHELL: fake.shell });
  assert.deepEqual(entry.messages[0], { type: "environment", source: "inherited" });
});

test("§15 a program that the server runs sees the login shell's PATH and locale but no credential, Node preload, or unlisted variable", { skip }, async (context) => {
  const folder = await stateFolder(context);
  const fake = await loginShell(folder);
  const entry = await readyEntry(context, folder, { SHELL: fake.shell, OWN_API_KEY: "sk-own", OWN_UNLISTED: "1" });
  await harnesses(entry);
  const text = await settled(() => readFile(fake.seen, "utf8").catch(() => ""), (value) => value.includes("PATH="));
  const seen = Object.fromEntries(text.split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  assert.ok(seen.PATH.split(path.delimiter).includes(fake.bin), "the login shell's PATH reached the program");
  assert.equal(seen.LANG, "en_GB.UTF-8");
  for (const name of ["GITHUB_TOKEN", "MY_SERVICE_SECRET", "NODE_OPTIONS", "UNLISTED_LOGIN_VARIABLE", "OWN_API_KEY", "OWN_UNLISTED", "PRISM_STARTED_BY"]) {
    assert.equal(Object.hasOwn(seen, name), false, `${name} did not reach the program`);
  }
});

test("§15 the one allowlist lives in machine-environment and the plugin's server start uses it too", async () => {
  const environment = await import("../../dist/server/machine-environment.mjs");
  assert.equal(typeof environment.serverEnvironment, "function");
  const built = environment.serverEnvironment({ PATH: "/bin", HOME: "/home/a", GITHUB_TOKEN: "x", NODE_OPTIONS: "--require=y", PRISM_STARTED_BY: "desktop", PRISM_LOG_LEVEL: "info", GIT_SSH_COMMAND: "ssh -i k", UNLISTED: "1", PLUGIN_DATA: "/p" });
  assert.deepEqual(Object.keys(built).sort(), ["GIT_SSH_COMMAND", "HOME", "PATH", "PLUGIN_DATA", "PRISM_LOG_LEVEL"]);
  const client = await readFile(new URL("../../src/server/review/review-app-client.mts", import.meta.url), "utf8");
  assert.match(client, /serverEnvironment\(/, "the plugin's start of the server builds its environment with the same function");
  assert.doesNotMatch(client, /MACHINE_VARIABLE\.test\(/, "no second copy of the allowlist test remains in the client");
});

test("§16 Settings' harness listing finds a harness that only the login shell's PATH holds", { skip }, async (context) => {
  const folder = await stateFolder(context);
  const fake = await loginShell(folder);
  const entry = await readyEntry(context, folder, { SHELL: fake.shell });
  const listing = await harnesses(entry);
  const claude = (listing.harnesses ?? listing).find((harness) => harness.id === "claude-code");
  assert.ok(claude, JSON.stringify(listing));
  assert.notEqual(claude.state, "unavailable", JSON.stringify(claude));
});
