import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MOVE_RECORD_MS, moveAwaits, writeMoveRecord } from "../../dist/server/review/release-move.mjs";
import { changedInHome, hungServer } from "./fixtures/hung-release.mjs";
import { POSIX, exists, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { gone, pluginCopy } from "./fixtures/plugin-release.mjs";
import { homeFolder, launch, nodesOf, readHome, releaseFolder, releasePackage, runsFromHome, serving, startFrom, stopServer } from "./fixtures/server-home.mjs";
import { defer } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";

// What a start guarantees before it hands over: the application folder is there and private before anything uses it, a server home that
// cannot be used leaves the person with a server, and no server that the start launched outlives it unanswered.
// Contract: docs/plans/server-home/slice.md clauses 5, 8, and 9.

const [ONE, TWO] = ["1.1.0", "1.2.0"];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };
const pidIn = async (file) => Number(await settled(() => readFile(file, "utf8"), (text) => text !== "", { timeout: 20000 }));

// A release package that hangs in the server home, and where its hung server names itself; whatever a failed test leaves of it is ended.
async function hangingRelease(context, folder) {
  const root = await pluginCopy(context, ONE);
  const pidFile = path.join(folder.parent, "hung.pid");
  await changedInHome(root, ONE, hungServer(pidFile));
  defer(context, async () => {
    const pid = Number(await readFile(pidFile, "utf8").catch(() => ""));
    if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
  });
  return { root, pidFile };
}

test("the first start below a linked parent, before the application folder exists, runs from the server home", { skip: POSIX ? false : "a link needs a privilege on Windows" }, async (context) => {
  const folder = await stateFolder(context);
  const linked = path.join(folder.parent, "linked");
  await mkdir(path.join(folder.parent, "real"));
  await symlink(path.join(folder.parent, "real"), linked);
  const below = { ...folder, directory: path.join(linked, "prism") };
  defer(context, async () => { if (await readDiscovery(below.directory)) await stopServer(below); });
  await startFrom(await releasePackage(context, ONE), below);
  const answer = await serving(below, ONE);
  assert.deepEqual(answer.home, { state: "in-use", reason: null });
  assert.equal(answer.root, releaseFolder({ directory: path.join(folder.parent, "real", "prism") }, ONE));
});

test("a development copy starts no code of a server home in an application folder that others can write", { skip: POSIX ? false : "owner and mode are POSIX" }, async (context) => {
  const folder = await stateFolder(context);
  const nodeLog = path.join(folder.parent, "nodes");
  await startFrom(await releasePackage(context, TWO, { nodeLog }), folder);
  await runsFromHome(folder, TWO);
  await stopServer(folder);
  await rm(nodeLog);
  const copy = await pluginCopy(context, ONE);
  await chmod(folder.directory, 0o777);
  await launch(copy, folder).ended;
  assert.deepEqual(await nodesOf(nodeLog, TWO), [], "no code of the server home ran");
  await chmod(folder.directory, 0o700);
  await startFrom(copy, folder);
  await runsFromHome(folder, TWO);
  assert.equal((await nodesOf(nodeLog, TWO)).length, 1, "the same start runs it once the folder is private");
});

for (const [name, spoil, reason] of [
  ["a folder", (lock) => mkdir(lock), "is not a file"],
  ["a link", (lock, folder) => symlink(path.join(folder.parent, "elsewhere"), lock), "is a link"]
]) {
  test(`a server home lock that is ${name} leaves the server on the plugin that starts it, with a reason that names the lock`, { skip: !POSIX && name === "a link" && "a link needs a privilege on Windows" }, async (context) => {
    const folder = await stateFolder(context);
    const lock = `${homeFolder(folder)}.lock`;
    await mkdir(folder.directory, { mode: 0o700 });
    await spoil(lock, folder);
    const root = await releasePackage(context, ONE);
    await startFrom(root, folder);
    const answer = await serving(folder, ONE);
    assert.deepEqual([answer.root, answer.home], [root, { state: "unusable", reason: `${lock} ${reason}` }]);
    assert.equal(await readHome(folder), null, "nothing is installed without the lock");
    await stopServer(folder);
    await rm(lock, { recursive: true });
    await startFrom(root, folder);
    await runsFromHome(folder, ONE);
  });
}

// Windows ends a process without a word to it, so no signal is sent here: the start has to be done with its server by itself.
test("in a move, a start ends its hung server before the mover's watch is over, and serves itself only once the mover is gone", async (context) => {
  const folder = await stateFolder(context);
  const { root, pidFile } = await hangingRelease(context, folder);
  await mkdir(folder.directory, { mode: 0o700 });
  await writeMoveRecord(folder.directory, { from: "1.0.0", to: ONE, folder: root, at: new Date().toISOString(), arrived: false, reason: null });
  const began = Date.now();
  const { child } = launch(root, folder);
  const hung = await pidIn(pidFile);
  assert.equal(await settled(() => alive(hung), false, { timeout: 28000 - (Date.now() - began) }), false, "the hung server ended within the mover's 30 seconds");
  assert.equal(child.exitCode, null, "the start leaves the next server to the mover");
  assert.equal(await readDiscovery(folder.directory), null);
  const answer = await serving(folder, ONE);
  assert.ok(Date.now() - began > 30000, "the start served only after the mover's watch");
  assert.deepEqual([answer.pid, answer.root, answer.home.state], [child.pid, root, "unusable"]);
});

// A start takes its shorter time, and waits for the mover, only when moveAwaits says that one waits.
test("only a recent move that neither arrived nor failed has a mover that waits for the start", async (context) => {
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  const now = Date.now();
  const awaits = async (age, change = {}, release = ONE) => {
    await writeMoveRecord(folder.directory, { from: "1.0.0", to: ONE, folder: "/plugins/1.1.0", at: new Date(now - age).toISOString(), arrived: false, reason: null, ...change });
    return moveAwaits(folder.directory, release, now);
  };
  assert.equal(await awaits(0), true, "a move that was just recorded");
  assert.equal(await awaits(MOVE_RECORD_MS), true, "a move as old as a record counts");
  assert.equal(await awaits(MOVE_RECORD_MS + 1), false, "a move that was interrupted before");
  assert.equal(await awaits(-60 * 1000), false, "a move dated in the future");
  assert.equal(await awaits(0, { at: "yesterday" }), false, "a move without a readable date");
  assert.equal(await awaits(0, { arrived: true }), false, "a move that arrived");
  assert.equal(await awaits(0, { reason: "it did not answer" }), false, "a move that failed");
  assert.equal(await awaits(0, {}, TWO), false, "a move to another release");
});

test("a start that is asked to stop ends the server that it launched and that has not answered", { skip: POSIX ? false : "Windows ends a process without asking it" }, async (context) => {
  const folder = await stateFolder(context);
  const { root, pidFile } = await hangingRelease(context, folder);
  const { child, ended } = launch(root, folder);
  const hung = await pidIn(pidFile);
  child.kill("SIGTERM");
  await ended;
  assert.equal(child.signalCode, "SIGTERM");
  await gone(hung);
  assert.equal(await exists(path.join(folder.directory, "review-app.json")), false, "the start served nothing itself");
});

// Windows' script host names the server's process only after a while, here a stand-in for it on another system.
test("a server that is to be ended before the script host has named its process is ended once it is named", { skip: POSIX ? false : "the stand-in for the script host is a shell script" }, async (context) => {
  const folder = await stateFolder(context);
  const system = path.join(folder.parent, "System32");
  await mkdir(system);
  const host = path.join(system, "cscript.exe");
  await writeFile(host, `#!/bin/sh\nsleep 1\n"$PRISM_LAUNCH_NODE" "$PRISM_LAUNCH_STARTER" </dev/null >/dev/null 2>&1 &\n`);
  await chmod(host, 0o755);
  const entry = path.join(folder.parent, "entry.mjs");
  await writeFile(entry, "setTimeout(() => {}, 60000);\n");
  const client = fileURLToPath(new URL("../../dist/server/review/review-app-client.mjs", import.meta.url));
  const script = `Object.defineProperty(process, "platform", { value: "win32" });
const { launchReviewApp } = await import(${JSON.stringify(client)});
const app = launchReviewApp({ directory: ${JSON.stringify(folder.directory)}, entry: ${JSON.stringify(entry)}, environment: { SystemRoot: ${JSON.stringify(folder.parent)} } });
const early = app.pid === undefined && app.kill("SIGTERM");
const keep = setInterval(() => {}, 1000);
app.once("exit", (code, signal) => { clearInterval(keep); console.log(JSON.stringify({ early, pid: app.pid, code, signal })); });
`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: folder.parent, env: { ...process.env, TMPDIR: folder.parent }, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { out += chunk; });
  await new Promise((resolve) => child.once("close", resolve));
  const { early, pid, code, signal } = JSON.parse(out);
  defer(context, () => { if (alive(pid)) process.kill(pid, "SIGKILL"); });
  assert.equal(early, true);
  assert.deepEqual([code, signal], [null, "SIGTERM"]);
  assert.equal(alive(pid), false);
});
