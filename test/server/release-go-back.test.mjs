import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { control, hello, project, readDiscovery, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { startAppFrom } from "./fixtures/plugin-release.mjs";
import { harnessHome } from "./fixtures/installed-releases.mjs";
import { CATALOG_REF, POSIX, RELEASE, harnessMachine, pageRequest, readmeInstall, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, published, readUpdate, releaseSource, writeCheck, writeUpdate } from "./fixtures/release-source.mjs";
import { settled } from "./fixtures/wait.mjs";

// After an update, the person can go back to the release they ran before, after one native confirmation, while both releases write the
// same store format; across a raise of the store format Prism offers no way back and says that the older release could only read the
// store. Going back holds the newer release off until a later one appears, and the personal server moves back with its harness. While
// the desktop app started the personal server, which runs the release bundled with the app, Prism offers no way back.
// Contract: the keep-sessions-current scope, clauses 19 to 21.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const PREVIOUS = "0.0.1";
const NEXT = nextRelease(RELEASE);
const updated = (fields = {}) => ({ from: PREVIOUS, to: RELEASE, fromStoreFormat: 1, harnesses: ["claude-code"], at: "2026-12-08T10:00:00.000Z", declined: null, ...fields });

async function served(context, machine, { record = updated(), answer = published(RELEASE), env = {} } = {}) {
  const source = await releaseSource(context, answer);
  const folder = await stateFolder(context);
  if (record) await writeUpdate(folder.directory, record);
  const discovery = await startApp(folder, { ...machine.env, ...source.env, ...env });
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const read = () => pageRequest(discovery, "api/release-updates", { headers });
  const back = (body) => pageRequest(discovery, "api/release-updates/back", { method: "POST", headers, body });
  return { folder, discovery, source, read, back };
}

test("19 after an update of the same store format the app offers to go back to the previous release", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const { read } = await served(context, machine);
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.back, { release: PREVIOUS, offered: true, reason: null });
});

test("20 across a raise of the store format the app offers no way back and says the older release could only read the store", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const { read, back } = await served(context, machine, { record: updated({ fromStoreFormat: 0 }) });
  const reason = `Release ${PREVIOUS} could only read your record store, which release ${RELEASE} raised to a newer format, so Prism offers no way back.`;
  assert.deepEqual((await read()).body.back, { release: PREVIOUS, offered: false, reason });
  const refused = await back({ release: PREVIOUS });
  assert.deepEqual([refused.status, refused.body?.code, refused.body?.message], [409, "back_not_offered", reason]);
  assert.deepEqual(machine.dialogs(), []);
});

test("19 no update to this release, no way back", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const none = await served(context, machine, { record: null });
  assert.equal((await none.read()).body.back, null);
  const other = await served(context, machine, { record: updated({ to: "0.0.2" }) });
  assert.equal((await other.read()).body.back, null, "an update to another release than this one");
});

test("19 a server the desktop app started offers no way back, says why, and refuses going back", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const desktop = await served(context, machine, { env: { PRISM_STARTED_BY: "desktop" } });
  const reason = "The Prism desktop app started your personal Prism server and keeps its own release, so Prism offers no way back.";
  assert.deepEqual((await desktop.read()).body.back, { release: PREVIOUS, offered: false, reason });
  const refused = await desktop.back({ release: PREVIOUS });
  assert.deepEqual([refused.status, refused.body?.code, refused.body?.message], [409, "back_not_offered", reason]);
  assert.deepEqual(machine.dialogs(), []);
  assert.equal(machine.state("claude").plugin.release, RELEASE);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
  assert.equal((await readUpdate(desktop.folder.directory)).declined, null);
});

test("19 going back asks once, installs the previous release into each harness the update changed, and holds this release off", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, back, read } = await served(context, machine);
  const stale = await back({ release: "0.0.7" });
  assert.deepEqual([stale.status, stale.body?.code], [409, "release_changed"]);
  const answer = await back({ release: PREVIOUS });
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results.map((result) => [result.id, result.outcome, result.release]), [["claude-code", "updated", PREVIOUS]]);
  const dialogs = machine.dialogs();
  assert.equal(dialogs.length, 1);
  assert.ok(dialogs[0].text.startsWith(`Go back to the Prism plugin of release ${PREVIOUS} in these harnesses?`), dialogs[0].text);
  assert.equal(machine.state("claude").plugin.release, PREVIOUS);
  assert.equal(machine.state("codex").plugin.release, RELEASE, "a harness the update did not change stays");
  const catalog = JSON.parse(await readFile(path.join(folder.directory, "harness-catalog", "claude-code", ".claude-plugin", "marketplace.json"), "utf8"));
  assert.equal(catalog.plugins[0].source.ref, CATALOG_REF(PREVIOUS));
  assert.equal((await readUpdate(folder.directory)).declined, RELEASE);
  assert.equal((await read()).body.back, null, "once gone back, no further way back is offered");
});

test("19 a release the person went back from is no newer release until a later one appears", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const { source, read, folder } = await served(context, machine, { record: updated({ from: RELEASE, to: NEXT, declined: NEXT }), answer: published(NEXT) });
  assert.equal((await read()).body.newer, null);
  const later = nextRelease(NEXT);
  source.set(published(later));
  await writeUpdate(folder.directory, updated({ from: RELEASE, to: NEXT, declined: NEXT }));
  await writeCheck(folder.directory, { checkedAt: "2000-01-01T00:00:00.000Z", latest: null, failure: null });
  assert.equal((await read()).body.newer, later);
});

test("21 after going back the personal server moves to the previous release once its harness has it", { skip, timeout: 120000 }, async (context) => {
  const NEWER = "0.0.2";
  const machine = await harnessMachine(context);
  const home = await harnessHome(context, "claude-code");
  await home.install(PREVIOUS);
  const own = await home.install(NEWER);
  await machine.setState("claude", readmeInstall(NEWER));
  const source = await releaseSource(context, published(NEWER));
  const folder = await stateFolder(context);
  await writeUpdate(folder.directory, updated({ to: NEWER }));
  const env = { ...machine.env, ...home.env, PATH: machine.env.PATH, ...source.env };
  const discovery = await startAppFrom(own, folder, env);
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const answer = await pageRequest(discovery, "api/release-updates/back", { method: "POST", headers, body: { release: PREVIOUS } });
  assert.equal(answer.status, 200, answer.raw);
  await home.install(PREVIOUS);
  const { root } = await project(context);
  const opened = await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: root, projectDir: root }, { release: NEWER }) });
  assert.equal(opened.status, 200, opened.raw);
  await control(discovery, `/control/sessions/${opened.body.session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_reviewable_artifacts", arguments: { projectRoot: root } } } } });
  const next = await settled(() => readDiscovery(folder.directory), (value) => value !== null && value.pid !== discovery.pid && value.handoff !== true);
  assert.equal(next?.pluginVersion, PREVIOUS);
});
