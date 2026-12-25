import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { control, exists, hello, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { pluginCopy } from "./fixtures/plugin-release.mjs";
import { desktopFrom, health, installed, launch, readHome, releasePackage, runsFromHome, serving, startFrom } from "./fixtures/server-home.mjs";
import { settled } from "./fixtures/wait.mjs";

// The desktop app runs the server from the server home, stays while the server changes its release, and is asked for an update only by a
// release that needs one. The entry of a package stands for the one bundled with the app. Contract: docs/plans/server-home/slice.md
// clauses 18 to 21.

const [ONE, TWO, THREE] = ["1.1.0", "1.2.0", "1.3.0"];
const readApp = (folder) => readFile(path.join(folder.directory, "desktop-app.json"), "utf8").then(JSON.parse, () => null);
const bring = async (context, folder, release, options) => control(await readDiscovery(folder.directory), "/control/sessions", { method: "POST", body: hello({}, { release, pluginRoot: await releasePackage(context, release, options) }) });

test("§18 §19 the app fills the server home on a machine without a harness and records itself", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE);
  const app = desktopFrom(context, root, folder);
  assert.equal((await app.next("ready")).release, ONE);
  await runsFromHome(folder, ONE);
  assert.equal((await readDiscovery(folder.directory)).startedBy, "desktop");
  assert.equal((await readHome(folder)).releases[ONE].source, "desktop");
  const recorded = await readApp(folder);
  assert.deepEqual([recorded?.schemaVersion, recorded?.release, recorded?.desktopProtocol, recorded?.root], [1, ONE, 1, root]);
});

test("§18 an app older than the server home runs the newer server, passes its messages on, and quits it", async (context) => {
  const folder = await stateFolder(context);
  await startFrom(await releasePackage(context, TWO), folder);
  await runsFromHome(folder, TWO);
  const app = desktopFrom(context, await releasePackage(context, ONE), folder);
  const ready = await app.next("ready");
  assert.equal(ready.release, TWO);
  const { pid } = await runsFromHome(folder, TWO);
  app.send({ type: "open", place: "?artifact=attention" });
  assert.ok((await app.next("open")).url.startsWith(ready.url));
  app.send({ type: "nonsense" });
  await app.next("error");
  app.send({ type: "quit" });
  await app.next("stopped");
  assert.equal(app.of("stopped").length, 1);
  assert.equal(await app.exited, 0);
  assert.throws(() => process.kill(pid, 0), "the server ended with the app");
});

test("§20 the server moves under the running app, whose page keeps its address", async (context) => {
  const folder = await stateFolder(context);
  const app = desktopFrom(context, await releasePackage(context, ONE), folder);
  const first = await app.next("ready");
  await bring(context, folder, TWO);
  const second = await app.next("ready", 2);
  assert.equal(second.release, TWO);
  assert.equal(second.url, first.url);
  await runsFromHome(folder, TWO);
  assert.equal((await readDiscovery(folder.directory)).startedBy, "desktop");
  assert.deepEqual(app.of("stopped"), []);
  app.send({ type: "sessions" });
  assert.deepEqual((await app.next("sessions")).running, [], "the app's messages reach the new server");
});

test("§14 §20 a release that does not start leaves the app on the server that ran", async (context) => {
  const folder = await stateFolder(context);
  const app = desktopFrom(context, await releasePackage(context, ONE), folder);
  await app.next("ready");
  await bring(context, folder, TWO, { failsInHome: true });
  assert.equal(await settled(async () => (await readHome(folder))?.failed?.release, TWO, { timeout: 60000 }), TWO);
  await runsFromHome(folder, ONE);
  assert.deepEqual(app.of("stopped"), []);
  assert.equal(app.child.exitCode, null, "the app's entry stays");
});

test("§21 a release that needs a newer app is installed but does not run while that app is installed", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE);
  const app = desktopFrom(context, root, folder);
  await app.next("ready");
  await bring(context, folder, TWO, { fields: { minimumDesktopProtocol: 2, desktopProtocol: 2 } });
  assert.deepEqual(await settled(() => installed(folder), [ONE, TWO]), [ONE, TWO]);
  await runsFromHome(folder, ONE);
  app.send({ type: "stop" });
  await app.exited;
  const start = await releasePackage(context, ONE);
  await launch(start, folder).ended;
  await runsFromHome(folder, ONE);
  await rm(root, { recursive: true, force: true });
  await control(await readDiscovery(folder.directory), "/control/sessions", { method: "POST", body: hello({}, { release: ONE, pluginRoot: start }) });
  await runsFromHome(folder, TWO);
});

test("§21 an app that is too old for the server that a harness moved ahead still opens and quits it", async (context) => {
  const folder = await stateFolder(context);
  await startFrom(await releasePackage(context, TWO, { fields: { minimumDesktopProtocol: 2, desktopProtocol: 2 } }), folder);
  await runsFromHome(folder, TWO);
  const app = desktopFrom(context, await releasePackage(context, ONE), folder);
  assert.equal((await app.next("ready")).release, TWO);
  await runsFromHome(folder, TWO);
  app.send({ type: "open", place: null });
  await app.next("open");
  await bring(context, folder, THREE, { fields: { minimumDesktopProtocol: 2, desktopProtocol: 2 } });
  assert.deepEqual(await settled(() => installed(folder), (names) => names.includes(THREE)), [TWO, THREE]);
  assert.equal((await serving(folder, TWO)).pluginVersion, TWO, "the next release that needs a newer app waits");
  app.send({ type: "quit" });
  await app.next("stopped");
});

test("§10 §18 a development build of the app runs its own code and enters no server home", async (context) => {
  const folder = await stateFolder(context);
  const root = await pluginCopy(context, ONE);
  const app = desktopFrom(context, root, folder);
  assert.equal((await app.next("ready")).release, ONE);
  assert.deepEqual((await health(folder)).root, root);
  assert.equal(await exists(path.join(folder.directory, "server-home")), false);
});
