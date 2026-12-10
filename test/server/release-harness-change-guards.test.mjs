import assert from "node:assert/strict";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { control, hello, project, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { startAppFrom } from "./fixtures/plugin-release.mjs";
import { POSIX, RELEASE, harnessMachine, pageRequest, readmeInstall, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { cachedPlugin, nextRelease, published, readUpdate, releaseSource } from "./fixtures/release-source.mjs";
import { settled } from "./fixtures/wait.mjs";

// A page's harness change, an alignment or an update, never runs beside a background install, holds a move of the personal server until
// it ends, records each harness as soon as it updated, and leaves a harness that already has the newer release, or a later one, unchanged.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const NEXT = nextRelease(RELEASE);
const LATER = nextRelease(NEXT);

async function served(context, machine) {
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  const env = { ...machine.env, ...source.env };
  const discovery = await startApp(folder, env);
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const post = (route, body) => pageRequest(discovery, route, { method: "POST", headers, body });
  return { folder, discovery, post, update: (body) => post("api/release-updates/update", body) };
}

test("an alignment while a lookup or background install holds the release lock is refused before it asks or changes anything", { skip }, async (context) => {
  const machine = await harnessMachine(context, { harnesses: ["claude"] });
  await machine.setState("claude", readmeInstall(NEXT));
  const { folder, post } = await served(context, machine);
  const lock = path.join(folder.directory, "release-update.lock");
  await writeFile(lock, JSON.stringify({ pid: process.pid, token: "held-by-the-test" }), { mode: 0o600 });
  const refused = await post("api/harnesses/align", { harnesses: ["claude-code"], release: RELEASE });
  assert.deepEqual([refused.status, refused.body?.code], [409, "harness_change_running"], refused.raw);
  assert.deepEqual(machine.dialogs(), []);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
  await rm(lock);
  const aligned = await post("api/harnesses/align", { harnesses: ["claude-code"], release: RELEASE });
  assert.equal(aligned.status, 200, aligned.raw);
  assert.equal(machine.state("claude").plugin.release, RELEASE);
  assert.equal(existsSync(lock), false, "the alignment gives the lock back");
});

test("an update leaves a harness on a later release out of its confirmation and unchanged", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(LATER));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine);
  const answer = await update({ release: NEXT });
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results[0], { id: "claude-code", name: "Claude Code", outcome: "unchanged", release: LATER, message: `Claude Code has the Prism plugin of release ${LATER}, later than release ${NEXT}, which Prism leaves unchanged.`, steps: [] });
  assert.deepEqual(answer.body.results.slice(1).map((result) => [result.id, result.outcome]), [["codex", "updated"]]);
  assert.equal(machine.state("claude").plugin.release, LATER);
  assert.equal(machine.commands().filter((line) => line.startsWith("claude") && !line.includes(" list")).length, 0);
  const [dialog] = machine.dialogs();
  assert.ok(!dialog.text.includes(machine.folders["claude-code"]), dialog.text);
  assert.deepEqual((await readUpdate(folder.directory)).harnesses, ["codex"]);
});

test("an update reports a harness that already has the newer release as unchanged and does not record it", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(NEXT));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine);
  const answer = await update({ release: NEXT });
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results[0], { id: "claude-code", name: "Claude Code", outcome: "unchanged", release: NEXT, message: `Claude Code already has the Prism plugin of release ${NEXT}, which Prism leaves unchanged.`, steps: [] });
  assert.equal(answer.body.results[1].outcome, "updated");
  assert.deepEqual((await readUpdate(folder.directory)).harnesses, ["codex"]);
});

// Codex's stub, wrapped so that each of its change commands first marks that it was reached and then waits for the test to let it go.
const heldCodex = (reached, go) => `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
if (!argv.includes("list")) {
  fs.writeFileSync(${JSON.stringify(reached)}, "reached");
  const until = Date.now() + 120000;
  while (!fs.existsSync(${JSON.stringify(go)}) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
}
const result = require("node:child_process").spawnSync(path.join(__dirname, "real", "codex"), argv, { stdio: "inherit" });
process.exit(result.status ?? 1);
`;

test("a server whose own harness updated first does not move while the update changes the next harness, and records each harness at once", { skip }, async (context) => {
  const START = "1.0.0";
  const NEWER = "1.1.0";
  const machine = await harnessMachine(context, { claudeFolder: "claude-config" });
  await machine.setState("claude", readmeInstall(START));
  await machine.setState("codex", readmeInstall(START));
  const bin = path.join(machine.parent, "bin");
  await mkdir(path.join(bin, "real"));
  await rename(path.join(bin, "codex"), path.join(bin, "real", "codex"));
  const reached = path.join(machine.parent, "codex-reached");
  const go = path.join(machine.parent, "codex-go");
  await writeFile(path.join(bin, "codex"), heldCodex(reached, go));
  await chmod(path.join(bin, "codex"), 0o755);
  const source = await releaseSource(context, published(NEWER));
  const folder = await stateFolder(context);
  const root = await cachedPlugin(context, machine.folders["claude-code"], START);
  const discovery = await startAppFrom(root, folder, { ...machine.env, ...source.env });
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const updating = pageRequest(discovery, "api/release-updates/update", { method: "POST", headers, body: { release: NEWER } });
  await settled(() => existsSync(reached), true, { timeout: 60000 });
  assert.equal(machine.state("claude").plugin.release, NEWER, "the server's own harness updated first");
  assert.deepEqual((await readUpdate(folder.directory))?.harnesses, ["claude-code"], "the harness that updated is recorded at once");
  // The server's own harness now holds the newer release, which a session's call would otherwise move the server to.
  await cachedPlugin(context, machine.folders["claude-code"], NEWER);
  const { root: projectRoot } = await project(context);
  const opened = await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: projectRoot, projectDir: projectRoot }, { release: START }) });
  assert.equal(opened.status, 200, opened.raw);
  const call = await control(discovery, `/control/sessions/${opened.body.session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_reviewable_artifacts", arguments: { projectRoot } } } } });
  assert.equal(call.status, 200, `the server answers instead of moving: ${call.raw}`);
  await writeFile(go, "go");
  const answer = await updating;
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results.map((result) => [result.id, result.outcome]), [["claude-code", "updated"], ["codex", "updated"]]);
  assert.deepEqual((await readUpdate(folder.directory)).harnesses, ["claude-code", "codex"]);
});
