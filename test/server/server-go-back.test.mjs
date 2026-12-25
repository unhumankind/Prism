import assert from "node:assert/strict";
import test from "node:test";
import { POSIX, pageRequest } from "./fixtures/harness-tools.mjs";
import { readDiscovery } from "./fixtures/personal-server.mjs";
import { makeLookupDue, updatable } from "./fixtures/release-host.mjs";
import { installed, launch, readHome, releasePackage, runsFromHome, stopServer } from "./fixtures/server-home.mjs";
import { pause } from "./fixtures/wait.mjs";

// The person returns to the release their server left, without a download, and stays there until they press Update or a release newer
// than the one they left arrives. Contract: docs/plans/server-home/slice.md clauses 29 and 30.

const options = { skip: POSIX ? false : "the stub harnesses and dialogs are POSIX scripts", timeout: 240000 };
const [ONE, TWO, THREE] = ["1.1.0", "1.2.0", "1.3.0"];

/** A server that a session's plugin moved from release one to release two, with `fields` as facts of release two. */
async function moved(context, { fields = {}, ...rest } = {}) {
  const served = await updatable(context, ONE, rest);
  await runsFromHome(served.folder, ONE);
  const two = await releasePackage(context, TWO, { fields });
  assert.equal((await served.connect(TWO, two)).status, 200);
  await runsFromHome(served.folder, TWO);
  return { ...served, two };
}

test("§29 one press goes back to the release that the server left, without a download", options, async (context) => {
  const { host, folder, listing, post } = await moved(context);
  assert.deepEqual((await listing()).back, { release: ONE, offered: true, reason: null });
  const pressed = await post("api/updates/back", { release: ONE });
  assert.equal(pressed.status, 202, pressed.raw);
  await runsFromHome(folder, ONE);
  const home = await readHome(folder);
  assert.deepEqual([home.current, home.previous, home.left], [ONE, TWO, TWO]);
  assert.equal((await listing()).back, null, "the release that was left is no way back");
  assert.equal(host.state.counts.repository, 0);
});

test("§29 a server that left no release offers no way back, and the request is checked as an update is", options, async (context) => {
  const { folder, listing, post } = await updatable(context, ONE);
  assert.equal((await listing()).back, null);
  const none = await post("api/updates/back", { release: ONE });
  assert.deepEqual([none.status, none.body.code], [409, "back_not_offered"]);
  const read = await pageRequest(await readDiscovery(folder.directory), "api/updates/back", { method: "POST", body: { release: ONE } });
  assert.deepEqual([read.status, read.body.code], [403, "write_forbidden"]);
  const invalid = await post("api/updates/back", { release: ["1.1.0"] });
  assert.deepEqual([invalid.status, invalid.body.code], [400, "invalid_request"]);
});

test("§28 §29 a page that names another release than the one offered goes nowhere", options, async (context) => {
  const { folder, post } = await moved(context);
  const other = await post("api/updates/back", { release: THREE });
  assert.deepEqual([other.status, other.body.code], [409, "release_changed"]);
  await runsFromHome(folder, TWO);
});

test("§29 a previous release of an older store format is not offered, and the page says why", options, async (context) => {
  const { folder, listing, post } = await moved(context, { fields: { storeFormat: 2 } });
  const reason = `Release ${ONE} could only read your record store, which release ${TWO} writes in a newer format, so Prism offers no way back.`;
  assert.deepEqual((await listing()).back, { release: ONE, offered: false, reason });
  const refused = await post("api/updates/back", { release: ONE });
  assert.deepEqual([refused.status, refused.body.code, refused.body.message], [409, "back_not_offered", reason]);
  await runsFromHome(folder, TWO);
});

test("§30 neither the plugin of the release that was left, nor a restart, nor the automatic setting moves the server forward again", options, async (context) => {
  const { host, folder, listing, post, connect, two } = await moved(context, { settings: { releaseUpdates: "automatic" } });
  await host.publish(TWO, two);
  assert.equal((await post("api/updates/back", { release: ONE })).status, 202);
  await runsFromHome(folder, ONE);
  assert.equal((await connect(TWO, two)).status, 200);
  await makeLookupDue(folder);
  assert.equal((await listing()).newer?.release, TWO);
  await pause(3000, "nothing can be awaited for a move that must not start");
  await runsFromHome(folder, ONE);
  await stopServer(folder);
  await launch(two, folder, host.env).ended;
  await runsFromHome(folder, ONE);
  assert.equal((await readHome(folder)).left, TWO);
});

test("§30 a release newer than the one that was left moves the server forward", options, async (context) => {
  const { folder, post, connect } = await moved(context);
  await post("api/updates/back", { release: ONE });
  await runsFromHome(folder, ONE);
  assert.equal((await connect(THREE, await releasePackage(context, THREE))).status, 200);
  await runsFromHome(folder, THREE);
  const home = await readHome(folder);
  assert.deepEqual([home.previous, home.left], [ONE, null]);
});

test("§28 §30 Update returns to the release that was left, from the server home", options, async (context) => {
  const { host, folder, listing, post, two } = await moved(context);
  await post("api/updates/back", { release: ONE });
  await runsFromHome(folder, ONE);
  await host.publish(TWO, two);
  await makeLookupDue(folder);
  assert.deepEqual((await listing()).newer, { release: TWO, offered: true, reason: null, steps: [] });
  assert.deepEqual(await installed(folder), [ONE, TWO]);
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  await runsFromHome(folder, TWO);
  assert.equal(host.state.counts.repository, 0, "a release that is still in the server home is not downloaded again");
  assert.equal((await readHome(folder)).left, null);
});
