import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { exists, readDiscovery } from "./fixtures/personal-server.mjs";
import { harnessMachine, POSIX, pageRequest } from "./fixtures/harness-tools.mjs";
import { makeLookupDue, published, readCheck, updatable } from "./fixtures/release-host.mjs";
import { PACKAGE_FILE, facts, homeFolder, installed, readHome, releaseFolder, releasePackage, runsFromHome } from "./fixtures/server-home.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// The person updates Prism's server with one press, or lets Prism do it: Prism looks up the published release, downloads the one commit
// its catalog pins, takes it only whole and unchanged, and moves the server. Contract: docs/plans/server-home/slice.md clauses 22 to 28.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const options = { skip, timeout: 240000 };
const [ONE, TWO, THREE] = ["1.1.0", "1.2.0", "1.3.0"];
const failure = (release) => new RegExp(`^Prism could not install release ${release.replaceAll(".", "\\.")}: .+\\.$`);

/** Every file below a folder with its bytes in base64, except Git's own. */
async function filesOf(folder) {
  const names = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name))).sort();
  return Promise.all(names.map(async (name) => [name, (await readFile(path.join(folder, name))).toString("base64")]));
}

test("§22 §26 the page finds the published release once an hour and reads what the server home holds", options, async (context) => {
  const { host, folder, listing } = await updatable(context, ONE);
  await host.publish(TWO, await releasePackage(context, TWO));
  const answer = await listing();
  assert.deepEqual(Object.keys(answer).sort(), ["activity", "back", "checkedAt", "failed", "failure", "home", "newer", "plugins", "release", "setting"]);
  assert.deepEqual([answer.release, answer.setting, answer.failure, answer.activity, answer.failed, answer.back], [ONE, "tell-me", null, null, null, null]);
  assert.deepEqual(answer.home, { state: "in-use", reason: null });
  assert.deepEqual(answer.newer, { release: TWO, offered: true, reason: null, steps: [] });
  const record = await readCheck(folder);
  assert.deepEqual([record.schemaVersion, record.latest, record.failure, record.checkedAt], [1, TWO, null, answer.checkedAt]);
  await listing();
  assert.equal(host.state.counts.latest, 1, "one lookup an hour");
  assert.equal(host.state.counts.repository, 0, "a lookup downloads nothing under Tell me");
  assert.deepEqual(await installed(folder), [ONE]);
  await makeLookupDue(folder);
  await listing();
  assert.equal(host.state.counts.latest, 2);
});

test("§22 a draft, a prerelease, another tag form, or a release that is not later is no newer release, and a failed lookup says why", options, async (context) => {
  const { host, folder, listing } = await updatable(context, TWO);
  const sha = await host.publish(THREE, await releasePackage(context, THREE));
  for (const body of [published(THREE, { draft: true }), published(THREE, { prerelease: true }), published(THREE, { tag_name: `v${THREE}-rc.1` }), published(TWO), published(ONE)]) {
    host.state.latest = { status: 200, body };
    host.pin(body.tag_name.slice(1), sha);
    await makeLookupDue(folder);
    assert.equal((await listing()).newer, null, JSON.stringify(body));
  }
  host.state.latest = { status: 500, body: {} };
  await makeLookupDue(folder);
  const answer = await listing();
  assert.equal(answer.newer, null);
  assert.match(answer.failure, /^Prism could not look up the newest release: .+\.$/);
});

test("§22 with the setting off nothing is looked up, by a page or by a hook", options, async (context) => {
  const { host, listing, hook, root } = await updatable(context, ONE, { settings: { releaseUpdates: "off" } });
  await host.publish(TWO, await releasePackage(context, TWO));
  const answer = await listing();
  assert.deepEqual([answer.setting, answer.newer], ["off", null]);
  assert.equal((await hook(ONE, root)).status, 200);
  await pause(1500, "nothing can be awaited for a lookup that must not start");
  assert.equal(host.state.counts.latest, 0);
});

test("§23 a release that the catalog does not pin yet is not offered", options, async (context) => {
  const { host, listing, folder } = await updatable(context, ONE);
  const sha = await host.publish(TWO, await releasePackage(context, TWO));
  host.pin(ONE, sha);
  assert.equal((await listing()).newer, null);
  host.pin(TWO, "main");
  await makeLookupDue(folder);
  assert.equal((await listing()).newer, null, "a pin that is no whole commit is no pin");
  host.pin(TWO, sha);
  await makeLookupDue(folder);
  assert.equal((await listing()).newer?.release, TWO);
});

test("§24 §26 §28 one press downloads the pinned commit, and the server moves to exactly its files", options, async (context) => {
  const { host, folder, listing, post, serving } = await updatable(context, ONE);
  const root = await releasePackage(context, TWO);
  const sha = await host.publish(TWO, root);
  await listing();
  host.hold();
  const pressed = await post("api/updates/update", { release: TWO });
  assert.equal(pressed.status, 202, pressed.raw);
  assert.equal(pressed.body.release, ONE);
  assert.deepEqual((await settled(listing, (value) => value.activity?.state === "installing")).activity, { state: "installing", release: TWO });
  const again = await post("api/updates/update", { release: TWO });
  assert.deepEqual([again.status, again.body.code], [409, "update_running"]);
  host.free();
  await serving(TWO);
  await runsFromHome(folder, TWO);
  const home = await readHome(folder);
  assert.deepEqual([home.previous, home.releases[TWO].source, home.releases[TWO].commit], [ONE, "download", sha]);
  assert.deepEqual(await filesOf(releaseFolder(folder, TWO)), await filesOf(root));
  const after = await listing();
  assert.deepEqual([after.release, after.newer, after.activity, after.failure], [TWO, null, null, null]);
  assert.equal(host.state.authorized, 0, "no credential is sent");
});

test("§24 a download that is cut off, changed, or no release package of its number leaves the server as it was, and a later press works", options, async (context) => {
  const { host, folder, listing, post, until } = await updatable(context, ONE);
  const root = await releasePackage(context, TWO);
  const good = await host.publish(TWO, root);
  const before = await listing();
  assert.equal(before.newer.release, TWO);
  const cases = [
    ["a commit that the repository does not have", async () => host.pin(TWO, "1".repeat(40))],
    ["a link among the files", async () => host.publish(TWO, root, { change: (work) => symlink("/etc/hostname", path.join(work, "skills", "linked")) })],
    ["a package without its facts", async () => host.publish(TWO, root, { change: (work) => rm(path.join(work, PACKAGE_FILE)) })],
    ["a package of another release", async () => host.publish(TWO, root, { change: (work) => writeFile(path.join(work, PACKAGE_FILE), JSON.stringify(facts(THREE))) })],
    ["a repository that ends the connection", async () => { host.pin(TWO, good); host.drop(true); }]
  ];
  for (const [name, prepare] of cases) {
    await prepare();
    await makeLookupDue(folder);
    await listing();
    const pressed = await post("api/updates/update", { release: TWO });
    assert.equal(pressed.status, 202, `${name}: ${pressed.raw}`);
    const answer = await until((value) => value.activity === null && value.failure !== null);
    assert.match(answer.failure, failure(TWO), name);
    assert.equal(answer.release, ONE, name);
    assert.deepEqual(await installed(folder), [ONE], name);
    assert.deepEqual((await readdir(path.join(homeFolder(folder), "releases"))).filter((entry) => entry !== ONE), [], `${name}: nothing half downloaded stays`);
  }
  assert.equal(await exists(releaseFolder(folder, TWO)), false);
  host.drop(false);
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  await runsFromHome(folder, TWO);
  assert.equal((await listing()).failure, null);
});

test("§24 a download with one byte that differs from the commit is refused with the reason, and the same release installs once its files match", options, async (context) => {
  const file = path.join("skills", "workflow", "SKILL.md");
  const { host, git, folder, listing, post, until } = await updatable(context, ONE, { changes: file });
  const root = await releasePackage(context, TWO);
  await host.publish(TWO, root);
  await listing();
  await git.change(true);
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  const answer = await until((value) => value.release === TWO || (value.activity === null && value.failure !== null));
  assert.equal(answer.release, ONE, "changed code does not run");
  assert.match(answer.failure, failure(TWO));
  assert.ok((await git.changed()).length > 0, "Git delivered a changed file into the server home");
  assert.deepEqual(await readdir(path.join(homeFolder(folder), "releases")), [ONE], "the download is discarded");
  assert.equal((await readHome(folder)).releases[TWO], undefined);
  await git.change(false);
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  await runsFromHome(folder, TWO);
  assert.deepEqual(await filesOf(releaseFolder(folder, TWO)), await filesOf(root));
});

test("§24 a person's Git settings that convert line endings change no byte of the installed release", options, async (context) => {
  const machine = await harnessMachine(context);
  const [config, attributes] = [path.join(machine.home, ".gitconfig"), path.join(machine.home, "attributes")];
  await writeFile(attributes, "*.md text eol=crlf\n");
  await writeFile(config, `[core]\n\tautocrlf = true\n\tattributesFile = ${attributes}\n`);
  const { host, folder, listing, post } = await updatable(context, ONE, { machine, env: { GIT_CONFIG_GLOBAL: config } });
  const root = await releasePackage(context, TWO);
  await host.publish(TWO, root);
  await listing();
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  await runsFromHome(folder, TWO);
  assert.deepEqual(await filesOf(releaseFolder(folder, TWO)), await filesOf(root));
});

test("§28 an update needs the write session, a valid body, and the release that is offered", options, async (context) => {
  const { host, folder, listing, post } = await updatable(context, ONE);
  const none = await post("api/updates/update", { release: TWO });
  assert.deepEqual([none.status, none.body.code], [409, "update_not_offered"]);
  await host.publish(TWO, await releasePackage(context, TWO));
  await makeLookupDue(folder);
  await listing();
  const discovery = await readDiscovery(folder.directory);
  const read = await pageRequest(discovery, "api/updates/update", { method: "POST", body: { release: TWO } });
  assert.deepEqual([read.status, read.body.code], [403, "write_forbidden"]);
  for (const body of [{}, { release: "../../x" }, { release: 2 }, []]) {
    const invalid = await post("api/updates/update", body);
    assert.deepEqual([invalid.status, invalid.body.code], [400, "invalid_request"], JSON.stringify(body));
  }
  const other = await post("api/updates/update", { release: THREE });
  assert.deepEqual([other.status, other.body.code], [409, "release_changed"]);
  assert.equal(host.state.counts.repository, 0);
});

test("§22 §25 with the setting automatic a hook finds the release, waits for nothing, and the server moves on its own", options, async (context) => {
  const { host, folder, hook, root } = await updatable(context, ONE, { settings: { releaseUpdates: "automatic" } });
  await host.publish(TWO, await releasePackage(context, TWO));
  host.hold();
  assert.equal((await hook(ONE, root)).status, 200, "the hook ends while the download waits");
  assert.ok(await settled(() => host.state.counts.repository > 0, true), "the download started");
  await runsFromHome(folder, ONE);
  host.free();
  await runsFromHome(folder, TWO);
});

test("§14 §25 §26 §28 a downloaded release that does not start is named, not installed again on its own, and tried again on Update", options, async (context) => {
  const { host, folder, listing, post, until } = await updatable(context, ONE, { settings: { releaseUpdates: "automatic" } });
  await host.publish(TWO, await releasePackage(context, TWO, { failsInHome: true }));
  await listing();
  const failed = await until((value) => value.failed !== null);
  assert.equal(failed.failed.release, TWO);
  assert.ok(failed.failed.reason.length > 0);
  await runsFromHome(folder, ONE);
  const requests = host.state.counts.repository;
  await host.publish(TWO, await releasePackage(context, TWO));
  await makeLookupDue(folder);
  assert.equal((await listing()).newer.offered, true);
  await pause(2000, "nothing can be awaited for an install that must not start");
  assert.equal(host.state.counts.repository, requests);
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  await runsFromHome(folder, TWO);
  assert.equal((await listing()).failed, null);
});

test("§21 §27 a release that needs a newer desktop app is kept, and the page names the steps", options, async (context) => {
  const { host, folder, listing, post, until } = await updatable(context, ONE);
  const app = path.join(folder.parent, "app");
  await mkdir(app);
  await writeFile(path.join(folder.directory, "desktop-app.json"), JSON.stringify({ schemaVersion: 1, release: ONE, desktopProtocol: 1, root: app, at: new Date().toISOString() }), { mode: 0o600 });
  await host.publish(TWO, await releasePackage(context, TWO, { fields: { desktopProtocol: 2, minimumDesktopProtocol: 2 } }));
  await listing();
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  const held = await until((value) => value.activity === null && value.newer?.offered === false);
  const reason = `Prism ${TWO} needs a newer version of the Prism desktop app.`;
  assert.deepEqual(held.newer, { release: TWO, offered: false, reason, steps: ["Quit Prism.", `Install the desktop app of release ${TWO} as https://github.com/unhumankind/Prism/blob/v${TWO}/docs/user-guide/desktop-app.md describes.`, "Open Prism."] });
  assert.equal(held.failure, null);
  await runsFromHome(folder, ONE);
  assert.deepEqual(await installed(folder), [ONE, TWO]);
  const refused = await post("api/updates/update", { release: TWO });
  assert.deepEqual([refused.status, refused.body.code, refused.body.message], [409, "update_not_offered", reason]);
});

test("§22 §26 a cloud session's server updates on its own and offers no button", options, async (context) => {
  const { host, folder, listing } = await updatable(context, ONE, { env: { CLAUDE_CODE_REMOTE: "true" } });
  await host.publish(TWO, await releasePackage(context, TWO));
  host.hold();
  const answer = await listing();
  assert.deepEqual([answer.setting, answer.newer.release, answer.newer.offered], ["automatic", TWO, false]);
  assert.ok(answer.newer.reason.length > 0);
  host.free();
  await runsFromHome(folder, TWO);
});
