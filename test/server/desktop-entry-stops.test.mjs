import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { chmod, link, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { POSIX, control, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, startEntry, writeToken } from "./fixtures/desktop-entry.mjs";
import { defer } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";

// How the server's desktop entry keeps its environment, its present answers, and its one stop when the shell or the server goes away
// first. Clauses are those of the local-alpha contract.

test("§15 a credential or unlisted variable of the entry's environment reaches neither the server nor a program it runs", { skip: POSIX ? false : "the fake harness program is a shell script" }, async (context) => {
  const folder = await stateFolder(context);
  const bin = path.join(folder.parent, "harness-bin");
  const seen = path.join(folder.parent, "claude-saw.env");
  await mkdir(bin, { recursive: true });
  await writeFile(path.join(bin, "claude"), `#!/bin/sh\nenv > "${seen}"\necho '[]'\n`);
  await chmod(path.join(bin, "claude"), 0o755);
  const entry = await readyEntry(context, folder, { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, GITHUB_TOKEN: "ghp_entry", MY_SECRET: "hunter2", NODE_OPTIONS: "--no-warnings", UNLISTED_ENTRY_VARIABLE: "1" });
  entry.send({ type: "open", place: null });
  const { url } = await entry.next("open");
  const token = await writeToken(url);
  const answer = await fetch(new URL("api/harnesses", entry.ready.url), { headers: { "X-Prism-Write": token } });
  assert.equal(answer.status, 200, await answer.clone().text());
  const text = await settled(() => readFile(seen, "utf8").catch(() => ""), (value) => value.includes("PATH="));
  const names = new Set(text.split("\n").filter(Boolean).map((line) => line.slice(0, line.indexOf("="))));
  assert.ok(names.has("PATH"), "the program ran with the machine's variables");
  for (const name of ["GITHUB_TOKEN", "MY_SECRET", "NODE_OPTIONS", "UNLISTED_ENTRY_VARIABLE"]) assert.equal(names.has(name), false, `${name} did not reach the program`);
});

test("§12 a present that a plugin of this protocol makes on a desktop server is answered open false and shown, so a client that reads only open opens nothing", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const discovery = await readDiscovery(folder.directory);
  const answer = await control(discovery, "/control/present", { method: "POST", body: { open: true, acceptsGrant: true } });
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.open, false, "a client that reads only open opens no browser");
  assert.equal(answer.body.shown, true);
  assert.equal(Object.hasOwn(answer.body, "writeGrant"), false);
  const shown = await entry.next("show");
  assert.equal(shown.url.split("#")[0], entry.ready.url);
  assert.ok(await writeToken(shown.url), "the shown URL carries its own write grant");
});

test("§11 a shell that closed the entry's output and then its input still gets a clean stop: the server closes and the entry exits 0", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.child.stdout.destroy();
  // The answer to this message is written to the closed output.
  entry.send({ type: "sessions" });
  entry.child.stdin.end();
  assert.deepEqual(await entry.exited, { code: 0, signal: null }, entry.stderr());
  assert.doesNotMatch(entry.stderr(), /EPIPE|Unhandled 'error'/);
  assert.equal(await readDiscovery(folder.directory), null, "the server closed");
});

test("§11 a server that closes by itself sends one stopped and exits 1, whatever stop or end of input follows", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const discovery = await readDiscovery(folder.directory);
  const answer = await control(discovery, "/control/shutdown", { method: "POST", body: { handoff: false } });
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "the server closed" });
  // The entry may already have exited, so a write to its input can fail.
  entry.child.stdin.on("error", () => {});
  entry.send({ type: "stop" });
  entry.child.stdin.end();
  assert.deepEqual(await entry.exited, { code: 1, signal: null });
  assert.deepEqual(entry.messages.filter((message) => message.type === "stopped"), [{ type: "stopped", reason: "the server closed" }]);
});

test("§21 a quit that a tab sends while the entry still starts closes the server and exits 0 once the entry can stop", { skip: POSIX ? false : "a named pipe holds the start" }, async (context) => {
  const folder = await stateFolder(context);
  const first = await readyEntry(context, folder);
  first.send({ type: "open", place: null });
  const token = await writeToken((await first.next("open")).url);
  assert.equal((await control(await readDiscovery(folder.directory), "/control/shutdown", { method: "POST", body: { handoff: true } })).status, 200);
  await first.exited;
  // The next entry listens on the same port with the tab's write session, and then waits at the list of projects, a pipe, until the test
  // writes to it.
  const projects = path.join(folder.directory, "review-app-projects.json");
  const gate = path.join(folder.parent, "gate");
  execFileSync("mkfifo", ["-m", "600", gate]);
  await rm(projects, { force: true });
  await link(gate, projects);
  const go = async () => {
    // The entry can answer the quit before it reads the list, and until it has the pipe open, opening it to write fails with ENXIO.
    const pipe = await settled(() => open(gate, constants.O_WRONLY | constants.O_NONBLOCK));
    // The entry's later reads of the list find a file, not the pipe.
    await writeFile(`${projects}.next`, "{}\n", { mode: 0o600 });
    await rename(`${projects}.next`, projects);
    await pipe.writeFile("{}\n");
    await pipe.close();
  };
  const entry = startEntry(context, folder);
  let held = true;
  defer(context, () => held ? go().catch(() => {}) : null);
  const target = new URL("api/desktop/quit", first.ready.url);
  const status = await settled(() => fetch(target, { method: "POST", headers: { "X-Prism-Write": token, "Content-Type": "application/json", Origin: target.origin }, body: "{}" }).then((answer) => answer.status, () => null), 202);
  assert.equal(status, 202, entry.stderr());
  assert.equal(entry.messages.some(({ type }) => type === "ready"), false, "the quit came while the entry still started");
  held = false;
  await go();
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "quit" });
  assert.deepEqual(await entry.exited, { code: 0, signal: null }, entry.stderr());
  assert.equal(await readDiscovery(folder.directory), null, "the server closed");
});
