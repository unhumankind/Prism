import assert from "node:assert/strict";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { copyAt, installRelease, readHome as homeRecord, releaseFinding, serverHomeOf, takesRelease } from "../../dist/server/server-home.mjs";
import { POSIX, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { homeFolder, installed, readHome, releaseFolder, releasePackage, serving, startFrom, stopServer } from "./fixtures/server-home.mjs";
import { settled } from "./fixtures/wait.mjs";

// What the server home must never do: name a release that was not written whole, lose what it held when an install fails, or start a second
// server when the one that a start made was stopped at once. Contract: docs/plans/server-home/slice.md clauses 2 and 4 to 9.

const [ONE, TWO] = ["1.1.0", "1.2.0"];
const record = (fields) => ({ current: null, previous: null, left: null, failed: null, releases: new Map(), raw: {}, ...fields });
const releasesDir = (folder) => path.join(homeFolder(folder), "releases");

test("a brought release is taken only when it is newer than every release that home.json names, and not the failed one", () => {
  assert.equal(takesRelease(record({}), ONE), true);
  assert.equal(takesRelease(record({ current: ONE }), ONE), false);
  assert.equal(takesRelease(record({ current: ONE }), TWO), true);
  assert.equal(takesRelease(record({ current: ONE, left: "1.10.0" }), TWO), false, "the release that the person went back from counts, by number");
  assert.equal(takesRelease(record({ current: ONE, releases: new Map([["1.3.0", {}]]) }), TWO), false, "so does one that is installed but does not run");
  assert.equal(takesRelease(record({ current: ONE, failed: { release: TWO, reason: "it ended", at: "" } }), TWO), false);
  assert.equal(takesRelease(record({ current: ONE, failed: { release: "1.3.0", reason: "it ended", at: "" } }), TWO), true, "another release than the failed one is taken");
});

test("a copy is a release package only by its own statement of a stable release", async (context) => {
  const root = await releasePackage(context, ONE);
  assert.deepEqual(copyAt(root), { kind: "release", release: ONE });
  for (const text of ["{", JSON.stringify({ release: TWO }), JSON.stringify({ release: "1.1.0-rc.1" }), JSON.stringify({ release: "../1.1.0" })]) {
    await writeFile(path.join(root, "server-release.json"), text);
    assert.deepEqual(copyAt(root), { kind: "development", release: ONE }, text);
  }
  await writeFile(path.join(root, "channel.json"), "{");
  assert.equal(copyAt(root).kind, "preview", "a channel file that cannot be read is still a preview's");
});

test("an install that fails leaves the record and the installed release as they were, and the next one removes what an ended install left", { skip: POSIX ? false : "a link needs a privilege on Windows" }, async (context) => {
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { mode: 0o700 });
  const home = serverHomeOf(folder.directory);
  const install = (root, release) => installRelease({ home, root, release, source: "plugin" });
  await install(await releasePackage(context, ONE), ONE);
  const before = await readFile(path.join(home, "home.json"), "utf8");
  const linked = await releasePackage(context, TWO);
  await symlink("/etc/hosts", path.join(linked, "skills", "linked"));
  await assert.rejects(install(linked, TWO), /linked is a link/);
  const mislabeled = await releasePackage(context, ONE);
  await assert.rejects(install(mislabeled, TWO), /was not written whole/);
  assert.equal(await readFile(path.join(home, "home.json"), "utf8"), before);
  assert.deepEqual(await readdir(releasesDir(folder)), [ONE]);
  assert.equal(releaseFinding(home, homeRecord(home), ONE), null);
  await mkdir(path.join(releasesDir(folder), ".install-1-ended"));
  await install(await releasePackage(context, TWO), TWO);
  assert.deepEqual((await readdir(releasesDir(folder))).sort(), [ONE, TWO]);
  assert.deepEqual([(await readHome(folder)).current, (await readHome(folder)).previous], [TWO, ONE]);
});

test("a file added to or removed from a release folder is found before its code starts", async (context) => {
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { mode: 0o700 });
  const home = serverHomeOf(folder.directory);
  const installedNow = await installRelease({ home, root: await releasePackage(context, ONE), release: ONE, source: "plugin" });
  assert.equal(releaseFinding(home, installedNow, ONE), null);
  await writeFile(path.join(releaseFolder(folder, ONE), "dist", "server", "added.mjs"), "");
  assert.match(releaseFinding(home, installedNow, ONE), /are not those that Prism installed/);
});

test("a server that is stopped as soon as it answers is not taken for one that did not start", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE);
  const { child } = await startFrom(root, folder);
  await stopServer(folder);
  // A start that took the stop for a failure would serve from the plugin's own folder and not end.
  assert.equal(await settled(() => child.exitCode, 0), 0, "the start ended");
  assert.equal(await readDiscovery(folder.directory), null, "no server was started in its place");
});

test("a start from a release of the server home itself runs the release that the home names", async (context) => {
  const folder = await stateFolder(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await stopServer(folder);
  await startFrom(await releasePackage(context, TWO), folder);
  await serving(folder, TWO);
  await stopServer(folder);
  await startFrom(releaseFolder(folder, ONE), folder);
  assert.equal((await serving(folder, TWO)).root, releaseFolder(folder, TWO));
  assert.deepEqual(await installed(folder), [ONE, TWO]);
});
