import assert from "node:assert/strict";
import { appendFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { control, exists, hello, hostEnv, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { harnessHome, hostOf } from "./fixtures/installed-releases.mjs";
import { homeFolder, installed, readHome, releaseFolder, releasePackage, runsFromHome, serving, startFrom, stopServer, texts } from "./fixtures/server-home.mjs";
import { settled } from "./fixtures/wait.mjs";

// A release that does not start gives way to the one that ran before and is not tried again by itself, the server home keeps two
// releases and whatever still runs, and a server home that is gone fills again. Contract: docs/plans/server-home/slice.md clauses 14 to 16.

const [ONE, TWO, THREE, FOUR] = ["1.1.0", "1.2.0", "1.3.0", "1.4.0"];
const failedNote = (failed, current) => new RegExp(`^Prism could not move your personal Prism server to release ${failed.replaceAll(".", "\\.")}, because .+, so it stays on release ${current.replaceAll(".", "\\.")}\\.$`);

async function machine(context) {
  const harness = await harnessHome(context, "codex");
  const folder = await stateFolder(context);
  const session = (root) => hostOf(context, root, { cwd: folder.parent, env: hostEnv(folder, harness.env) });
  const list = (relay) => relay.call("list_reviewable_artifacts", { projectRoot: folder.parent });
  const bring = async (release, options) => control(await readDiscovery(folder.directory), "/control/sessions", { method: "POST", body: hello({}, { release, pluginRoot: await releasePackage(context, release, options) }) });
  return { folder, session, list, bring };
}

test("§14 a move to a release that does not start returns to the one that ran, says why, and is not tried again", async (context) => {
  const { folder, session, list, bring } = await machine(context);
  const relay = await session(await releasePackage(context, ONE));
  await list(relay);
  const before = await runsFromHome(folder, ONE);
  const broken = await releasePackage(context, TWO, { failsInHome: true });
  const second = await session(broken);
  await list(second);
  const home = await settled(() => readHome(folder), (value) => value?.failed != null && value.current === ONE, { timeout: 60000 });
  assert.equal(home?.failed?.release, TWO);
  assert.ok(home.failed.reason && Number.isFinite(Date.parse(home.failed.at)));
  const after = await runsFromHome(folder, ONE);
  assert.notEqual(after.pid, before.pid);
  assert.equal(texts(await list(relay)).filter((text) => failedNote(TWO, ONE).test(text)).length, 1);
  assert.deepEqual(await installed(folder), [ONE], "the failed release's folder is gone");
  await list(await session(broken));
  assert.equal((await serving(folder, ONE)).pid, after.pid, "the same release is not tried again");
  await bring(THREE);
  await runsFromHome(folder, THREE);
});

test("§14 a start without a running server falls back to the release before", async (context) => {
  const { folder } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  await stopServer(folder);
  await startFrom(await releasePackage(context, TWO, { failsInHome: true }), folder);
  await runsFromHome(folder, ONE);
  assert.equal((await readHome(folder)).failed.release, TWO);
});

test("§8 §14 a changed release that the starting copy cannot repair gives way too", async (context) => {
  const { folder, bring } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  await bring(TWO);
  await runsFromHome(folder, TWO);
  await stopServer(folder);
  await appendFile(path.join(releaseFolder(folder, TWO), "dist", "server", "review-app.mjs"), "\n// changed\n");
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  assert.equal((await readHome(folder)).failed.release, TWO);
});

test("§14 when no release of the server home starts, the starting copy's own server runs", async (context) => {
  const { folder } = await machine(context);
  const root = await releasePackage(context, ONE, { failsInHome: true });
  await startFrom(root, folder);
  assert.equal((await serving(folder, ONE)).root, root);
  assert.equal((await readHome(folder)).failed.release, ONE);
});

test("§14 a release that needs a newer Node.js did not start, with that reason", async (context) => {
  const { folder } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  await stopServer(folder);
  await startFrom(await releasePackage(context, TWO, { fields: { minimumNode: 999 } }), folder);
  await runsFromHome(folder, ONE);
  assert.match((await readHome(folder)).failed.reason, /Node\.js 999/);
});

test("§15 the server home keeps the running release and the one before", async (context) => {
  const { folder, bring } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  for (const [release, kept] of [[TWO, [ONE, TWO]], [THREE, [TWO, THREE]]]) {
    await bring(release);
    await runsFromHome(folder, release);
    assert.deepEqual(await settled(() => installed(folder), kept), kept);
    assert.deepEqual(Object.keys((await readHome(folder)).releases).sort(), kept);
  }
});

test("§15 a release that a Prism process still runs stays until a later move or start", async (context) => {
  const { folder, session, bring } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  // A relay that runs from the release folder stands for any Prism process of that release, such as a launched session's supervisor.
  const held = await session(releaseFolder(folder, ONE));
  await bring(TWO);
  await runsFromHome(folder, TWO);
  await bring(THREE);
  await runsFromHome(folder, THREE);
  assert.ok(await exists(path.join(releaseFolder(folder, ONE), "dist", "server", "mcp.mjs")), "the release in use stays whole");
  await held.close();
  await bring(FOUR);
  await runsFromHome(folder, FOUR);
  assert.deepEqual(await settled(() => installed(folder), [THREE, FOUR]), [THREE, FOUR]);
});

test("§16 a server whose release folder is gone gives way, and the session that asked fills the server home again", async (context) => {
  const { folder, session, list } = await machine(context);
  const relay = await session(await releasePackage(context, ONE));
  await list(relay);
  const { pid } = await runsFromHome(folder, ONE);
  await rm(homeFolder(folder), { recursive: true, force: true });
  assert.equal((await list(relay)).error, undefined);
  assert.notEqual((await runsFromHome(folder, ONE)).pid, pid);
});
