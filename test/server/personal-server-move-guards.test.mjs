import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { DIST, control, hello, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { gone, startAppFrom, textItems } from "./fixtures/plugin-release.mjs";
import { harnessHome } from "./fixtures/installed-releases.mjs";
import { changedInHome } from "./fixtures/hung-release.mjs";
import { settled } from "./fixtures/wait.mjs";
import { readArrival, writeMoveRecord } from "../../dist/server/review/release-move.mjs";

// The guards of a personal server's move to a newer installed release: a newer server that takes the lock but never answers does not
// count as arrived, a started server that runs on past the watch is ended, a failed move holds only the servers that start soon after it,
// and a release that is no longer installed is no longer named.

const START = "0.0.1";
const NEWER = "0.0.2";
const STOPPING = "This Prism server is stopping.";
const MOVED = /^Prism (moved|could not move) your personal Prism server /;
const NOT_RUN = /^Prism found release .* but does not run it/;
const notMoved = (reason) => `Prism could not move your personal Prism server to release ${NEWER}, because ${reason}, so it stays on release ${START}.`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

// A server of the newer release that takes the app lock, marks the move arrived as a server that took the lock could, and then exits
// with `exitCode`, or with null runs on without ever answering; it writes its process id to `pidFile`.
const lockTaker = ({ exitCode, pidFile }) => `import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { withFileLock } from "./workflow/artifact-store.mjs";
import { lockBase, reviewAppDirectory } from "./review/review-app-discovery.mjs";
const directory = reviewAppDirectory();
await writeFile(${JSON.stringify(pidFile)}, String(process.pid));
await withFileLock(lockBase(directory), async () => {
  const file = path.join(directory, "release-move.json");
  const record = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...record, arrived: true }));
  ${exitCode === null ? "setInterval(() => {}, 1000);\n  await new Promise(() => {});" : `process.exit(${exitCode});`}
}, undefined, { renew: true, abandonWhenUnrenewed: true, heartbeatMs: 5000, staleMs: 30000, timeoutMs: 1000 });
`;

async function served(context) {
  const folder = await stateFolder(context);
  const { root } = await project(context);
  const home = await harnessHome(context, "claude-code");
  const own = await home.install(START);
  const discovery = await startAppFrom(own, folder, home.env);
  return { folder, root, home, own, discovery };
}
const open = async (discovery, root) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: root, projectDir: root }, { release: START }) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};
const call = (discovery, session, id, root) => control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id, method: "tools/call", params: { name: "list_reviewable_artifacts", arguments: { projectRoot: root } } } } });
const nextServer = (folder, pid, options) => settled(() => readDiscovery(folder.directory), (value) => value !== null && value.pid !== pid && value.handoff !== true && alive(value.pid), options);
const moveRecord = async (folder) => JSON.parse(await readFile(path.join(folder.directory, "release-move.json"), "utf8"));

// Starts a move to the installed newer release from a session's idle call, and answers the server that answers next.
async function moved(discovery, folder, root) {
  const session = await open(discovery, root);
  const refused = await call(discovery, session, 1, root);
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  return nextServer(folder, discovery.pid, { timeout: 60000 });
}

// Asserts that a server of START answers each session's first result with the failed move once, and moves no more.
async function staysAfterFailure(next, root, reason) {
  assert.equal(next?.pluginVersion, START);
  const session = await open(next, root);
  const first = await call(next, session, 1, root);
  assert.equal(first.status, 200, first.raw);
  assert.equal(textItems(first.body.message).at(-1), notMoved(reason));
  const second = await call(next, session, 2, root);
  assert.equal(second.status, 200, second.raw);
  assert.equal(textItems(second.body.message).find((text) => MOVED.test(text)), undefined);
}

test("§3 §4 a newer server that takes the lock and exits before it answers has not arrived, and the release of the stop does not move to it again", async (context) => {
  const { folder, root, home, discovery } = await served(context);
  const newer = await home.install(NEWER);
  await writeFile(path.join(newer, "dist", "server", "review-app.mjs"), lockTaker({ exitCode: 5, pidFile: path.join(folder.parent, "taker.pid") }));
  const next = await moved(discovery, folder, root);
  const record = await moveRecord(folder);
  assert.deepEqual({ arrived: record.arrived, reason: record.reason }, { arrived: false, reason: "it exited with code 5 before it answered" });
  await staysAfterFailure(next, root, "it exited with code 5 before it answered");
  assert.equal((await readDiscovery(folder.directory)).pid, next.pid, "no second move follows");
});

for (const inHome of [false, true]) test(`§3 a newer server ${inHome ? "of a release package that, only in the server home," : "that"} holds the lock and never answers is ended after the watch, and the release of the stop starts again`, async (context) => {
  const { folder, root, home, discovery } = await served(context);
  const newer = await home.install(NEWER);
  const pidFile = path.join(folder.parent, "taker.pid");
  const hung = lockTaker({ exitCode: null, pidFile });
  if (inHome) await changedInHome(newer, NEWER, hung);
  else await writeFile(path.join(newer, "dist", "server", "review-app.mjs"), hung);
  const next = await moved(discovery, folder, root);
  const record = await moveRecord(folder);
  assert.deepEqual({ arrived: record.arrived, reason: record.reason }, { arrived: false, reason: "it did not answer within 30 seconds" });
  await gone(Number(await readFile(pidFile, "utf8")));
  await staysAfterFailure(next, root, "it did not answer within 30 seconds");
  assert.equal((await readDiscovery(folder.directory)).pid, next.pid, "no second move follows");
});

test("§3 a newer server that exits while a server of another release takes the lock is recorded with its exit code, not as silent", async (context) => {
  const { folder, root, home, own, discovery } = await served(context);
  const newer = await home.install(NEWER);
  // The newer release's server starts the server of the stop's release itself, which takes the lock, and exits.
  await writeFile(path.join(newer, "dist", "server", "review-app.mjs"), `import { spawn } from "node:child_process";
spawn(process.execPath, [${JSON.stringify(path.join(own, "dist", "server", "review-app.mjs"))}], { detached: true, stdio: "ignore", env: process.env }).unref();
await new Promise((resolve) => setTimeout(resolve, 1000));
process.exit(6);
`);
  const began = Date.now();
  const next = await moved(discovery, folder, root);
  assert.equal(next?.pluginVersion, START);
  const record = await settled(() => moveRecord(folder), (value) => value.reason !== null);
  assert.equal(record.reason, "it exited with code 6 before it answered");
  assert.ok(Date.now() - began < 30000, "the watch ended once a server of another release answered");
});

test("§4 a failed move holds only a server of an older release that starts soon after it, and a later start moves again", async (context) => {
  const { folder, root, home, own, discovery } = await served(context);
  const newer = await home.install(NEWER, { failingServer: true });
  const fallback = await moved(discovery, folder, root);
  await staysAfterFailure(fallback, root, "it exited with code 4 before it answered");
  // Once the record's time passed, a deliberate start of the old release tries the newer release again, which now starts.
  const record = await moveRecord(folder);
  await writeFile(path.join(folder.directory, "release-move.json"), JSON.stringify({ ...record, at: new Date(Date.now() - 10 * 60 * 1000).toISOString() }), { mode: 0o600 });
  await copyFile(path.join(DIST, "server", "review-app.mjs"), path.join(newer, "dist", "server", "review-app.mjs"));
  assert.equal((await control(fallback, "/control/shutdown", { method: "POST", body: {} })).status, 200);
  await gone(fallback.pid);
  const later = await startAppFrom(own, folder, home.env);
  const session = await open(later, root);
  const refused = await call(later, session, 1, root);
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  assert.equal((await nextServer(folder, later.pid))?.pluginVersion, NEWER);
});

test("§4 only a server older than the release of a failed move names it, and only while the record is recent", async (context) => {
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  const at = new Date().toISOString();
  await writeMoveRecord(folder.directory, { from: START, to: NEWER, folder: "/plugins/0.0.2", at, arrived: false, reason: "it did not start" });
  assert.equal((await readArrival(folder.directory, START)).notMoved?.to, NEWER);
  assert.deepEqual(await readArrival(folder.directory, "0.0.3"), { moved: null, notMoved: null }, "a newer server says nothing of it");
  assert.equal((await readArrival(folder.directory, NEWER)).moved?.to, NEWER);
  assert.deepEqual(await readArrival(folder.directory, START, Date.parse(at) + 2 * 60 * 1000), { moved: null, notMoved: null }, "a later start is not held");
});

test("§6 a release that is no longer installed is no longer named to a context opened after a look that finds none", { skip: process.platform === "win32" && "Windows guards the folder by its ACL" }, async (context) => {
  const { folder, root, home, own, discovery } = await served(context);
  const { chmod } = await import("node:fs/promises");
  const newer = await home.install(NEWER);
  await chmod(newer, 0o757);
  const first = await open(discovery, root);
  const named = await call(discovery, first, 1, root);
  assert.match(textItems(named.body.message).at(-1), NOT_RUN);
  // The harness's record names the running release for the user again, as an uninstall of the newer release leaves it.
  const recordFile = path.join(home.folder, "plugins", "installed_plugins.json");
  const installed = JSON.parse(await readFile(recordFile, "utf8"));
  installed.plugins["prism@prism"] = installed.plugins["prism@prism"].map((entry) => entry.scope === "user" ? { ...entry, installPath: own, version: START } : entry);
  await writeFile(recordFile, JSON.stringify(installed));
  const look = await call(discovery, first, 2, root);
  assert.equal(look.status, 200, look.raw);
  const later = await open(discovery, root);
  const answer = await call(discovery, later, 1, root);
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(textItems(answer.body.message), ["docs/notes.md"]);
  assert.equal((await readDiscovery(folder.directory)).pid, discovery.pid);
});
