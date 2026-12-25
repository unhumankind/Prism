import assert from "node:assert/strict";
import test from "node:test";
import { control, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry } from "./fixtures/desktop-entry.mjs";

// The desktop app leaves its open window alone when a session starts, so the page that the session presents right after must still reach
// that window, also when the window shows a page without a viewer stream, as the component catalog.

test("a page that a session presents right after its start reaches the app's window", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const { root } = await project(context);
  const discovery = await readDiscovery(folder.directory);
  const present = (body) => control(discovery, "/control/present", { method: "POST", body: { projectRoot: root, open: true, acceptsGrant: true, ...body } });
  assert.equal((await present({ start: true })).body.shown, true);
  assert.equal((await entry.next("show")).sessionStart, true);
  const presented = await present({ tabs: [] });
  assert.equal(presented.status, 200, presented.raw);
  assert.equal(presented.body.shown, true);
  assert.equal(Object.hasOwn(await entry.next("show"), "sessionStart"), false);
  assert.equal((await present({ tabs: [] })).body.open, false, "a second page within the lease opens no other window");
});
