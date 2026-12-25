import assert from "node:assert/strict";
import { appendFile, chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { POSIX, RELEASE, exists, hostEnv, stateFolder } from "./fixtures/personal-server.mjs";
import { CHECKOUT, pluginCopy, runFrom } from "./fixtures/plugin-release.mjs";
import { harnessHome, hostOf } from "./fixtures/installed-releases.mjs";
import { PACKAGE_FILE, anotherNode, facts, health, homeFolder, installed, launch, nodesOf, readHome, releaseFolder, releasePackage, runsFromHome, serving, startFrom, stopServer, texts } from "./fixtures/server-home.mjs";
import { removeLast } from "./fixtures/teardown.mjs";

// Whichever copy of Prism starts the personal server, it runs from the server home: a release package installs itself there when it is
// newer, a development copy and a preview stay out of it, and a server home that Prism cannot use never stops the person.
// Contract: docs/plans/server-home/slice.md clauses 1 to 11 and 17.

const [ONE, TWO, THREE] = ["1.1.0", "1.2.0", "1.3.0"];
const list = (relay, folder) => relay.call("list_reviewable_artifacts", { projectRoot: folder.parent });

test("§1 the package build states the release, its store format, and what it needs", async (context) => {
  const { buildPackage, serverRelease } = await import("../../scripts/release-package.mjs");
  assert.equal(typeof serverRelease, "function", "the package build writes the facts");
  const built = await serverRelease(CHECKOUT, RELEASE);
  assert.deepEqual(Object.keys(built).sort(), Object.keys(facts(ONE)).sort());
  assert.deepEqual([built.schemaVersion, built.release], [1, RELEASE]);
  for (const name of ["storeFormat", "minimumNode", "desktopProtocol", "minimumDesktopProtocol"]) assert.ok(Number.isSafeInteger(built[name]) && built[name] > 0, name);
  await assert.rejects(async () => serverRelease(CHECKOUT, "999.0.0"), "a release that the plugin manifests do not have is refused");
  const parent = await mkdtemp(path.join(os.tmpdir(), "prism-package-"));
  removeLast(context, parent);
  const out = path.join(parent, "package");
  await buildPackage({ checkout: CHECKOUT, out, repository: "example/prism", tag: `v${RELEASE}`, metadata: null });
  assert.deepEqual(JSON.parse(await readFile(path.join(out, PACKAGE_FILE), "utf8")), built, "the package holds the facts");
  for (const manifest of [".claude-plugin", ".codex-plugin", ".antigravity-plugin"]) assert.equal(JSON.parse(await readFile(path.join(out, manifest, "plugin.json"), "utf8")).version, built.release, manifest);
});

test("§3 §4 §5 the first plugin fills the server home, and the server runs from it", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE);
  await mkdir(path.join(root, ".in_use"));
  await writeFile(path.join(root, ".in_use", "4242"), "");
  const started = await startFrom(root, folder);
  const answer = await runsFromHome(folder, ONE);
  assert.equal(await started.ended, 0, "the start ends once the server answers");
  assert.notEqual(answer.pid, started.child.pid, "the server is a process of its own");
  assert.equal(await exists(path.join(releaseFolder(folder, ONE), ".in_use")), false, "nothing a harness added is installed");
  const home = await readHome(folder);
  assert.deepEqual([home.schemaVersion, home.current, home.previous, home.left, home.failed], [1, ONE, null, null, null]);
  const { source, commit, digest, installedAt } = home.releases[ONE];
  assert.deepEqual([source, commit], ["plugin", null]);
  assert.ok(typeof digest === "string" && digest && Number.isFinite(Date.parse(installedAt)));
  if (POSIX) assert.equal((await stat(path.join(homeFolder(folder), "home.json"))).mode & 0o777, 0o600);
});

test("§5 a session's MCP server starts the server from the server home and gets its answers", async (context) => {
  const harness = await harnessHome(context, "codex");
  const folder = await stateFolder(context);
  const relay = await hostOf(context, await releasePackage(context, ONE), { cwd: folder.parent, env: hostEnv(folder, harness.env) });
  assert.equal((await list(relay, folder)).error, undefined);
  await runsFromHome(folder, ONE);
});

test("§7 a start from an older release runs the newer one, and a newer one takes its place", async (context) => {
  const folder = await stateFolder(context);
  await startFrom(await releasePackage(context, TWO), folder);
  await runsFromHome(folder, TWO);
  await stopServer(folder);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, TWO);
  assert.deepEqual(await installed(folder), [TWO], "the older release is not installed");
  await stopServer(folder);
  await startFrom(await releasePackage(context, THREE), folder);
  await runsFromHome(folder, THREE);
  assert.equal((await readHome(folder)).previous, TWO);
});

test("§4 a writer keeps the fields of home.json that it does not know", async (context) => {
  const folder = await stateFolder(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  await stopServer(folder);
  const file = path.join(homeFolder(folder), "home.json");
  await writeFile(file, JSON.stringify({ ...await readHome(folder), later: { kept: true } }));
  await startFrom(await releasePackage(context, TWO), folder);
  await runsFromHome(folder, TWO);
  assert.deepEqual((await readHome(folder)).later, { kept: true });
});

test("§6 two starts at once leave one whole release and one server", async (context) => {
  const folder = await stateFolder(context);
  const roots = [await releasePackage(context, ONE), await releasePackage(context, ONE)];
  const starts = roots.map((root) => launch(root, folder));
  await runsFromHome(folder, ONE);
  assert.deepEqual(await Promise.all(starts.map((start) => start.ended)), [0, 0]);
  assert.deepEqual(await installed(folder), [ONE]);
});

test("§6 a release folder that no install recorded is replaced", async (context) => {
  const folder = await stateFolder(context);
  await mkdir(releaseFolder(folder, ONE), { recursive: true, mode: 0o700 });
  await chmod(folder.directory, 0o700);
  await writeFile(path.join(releaseFolder(folder, ONE), "half"), "written");
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  assert.equal(await exists(path.join(releaseFolder(folder, ONE), "half")), false);
});

test("§8 a changed release folder is installed again from the same release", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE);
  await startFrom(root, folder);
  await runsFromHome(folder, ONE);
  await stopServer(folder);
  const changed = path.join(releaseFolder(folder, ONE), "dist", "server", "cli.mjs");
  const whole = await readFile(path.join(root, "dist", "server", "cli.mjs"), "utf8");
  await appendFile(changed, "\n// changed\n");
  await startFrom(root, folder);
  await runsFromHome(folder, ONE);
  assert.equal(await readFile(changed, "utf8"), whole);
});

test("§9 a home.json that is no JSON counts as an empty server home", async (context) => {
  const folder = await stateFolder(context);
  await mkdir(homeFolder(folder), { recursive: true, mode: 0o700 });
  await chmod(folder.directory, 0o700);
  await writeFile(path.join(homeFolder(folder), "home.json"), "{", { mode: 0o600 });
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
});

for (const [name, spoil, reason] of [
  ["a link", async (home, folder) => { const target = path.join(folder.parent, "elsewhere"); await mkdir(target); await symlink(target, home); }, /is a link/],
  ["writable by others", async (home) => { await mkdir(home); await chmod(home, 0o777); }, /other users can write to/],
  ["a file", async (home) => writeFile(home, ""), /is not a folder/]
]) {
  test(`§9 a server home that is ${name} leaves the server on the plugin that starts it, says why once, and is tried again`, { skip: POSIX ? false : "owner and mode are POSIX" }, async (context) => {
    const harness = await harnessHome(context, "codex");
    const folder = await stateFolder(context);
    const home = homeFolder(folder);
    await mkdir(folder.directory, { mode: 0o700 });
    await spoil(home, folder);
    const root = await releasePackage(context, ONE);
    const relay = await hostOf(context, root, { cwd: folder.parent, env: hostEnv(folder, harness.env) });
    const first = await list(relay, folder);
    const answer = await serving(folder, ONE);
    assert.equal(answer.root, root);
    assert.equal(answer.home.state, "unusable");
    assert.match(answer.home.reason, reason);
    const sentence = `Prism runs your personal Prism server from ${root} instead of its server home ${home}, because ${answer.home.reason}.`;
    assert.deepEqual(texts(first).filter((text) => text === sentence), [sentence]);
    assert.ok(!texts(await list(relay, folder)).includes(sentence), "it is said once");
    await relay.close();
    await stopServer(folder);
    await rm(home, { recursive: true, force: true });
    await startFrom(root, folder);
    await runsFromHome(folder, ONE);
  });
}

test("§2 §10 a development copy runs its own code beside the same release and enters no server home", async (context) => {
  const folder = await stateFolder(context);
  const copy = await pluginCopy(context, ONE);
  await startFrom(copy, folder);
  const alone = await serving(folder, ONE);
  assert.deepEqual([alone.root, alone.home], [copy, { state: "none", reason: null }]);
  assert.equal(await readHome(folder), null);
  await stopServer(folder);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  await stopServer(folder);
  await startFrom(copy, folder);
  assert.equal((await serving(folder, ONE)).root, copy, "the same number does not stand for the same code");
});

test("§10 a development copy of an older number starts the server home's release, and its restart-server runs the copy", async (context) => {
  const folder = await stateFolder(context);
  const copy = await pluginCopy(context, ONE);
  await startFrom(await releasePackage(context, TWO), folder);
  await runsFromHome(folder, TWO);
  await stopServer(folder);
  await startFrom(copy, folder);
  await runsFromHome(folder, TWO);
  const restarted = await runFrom(copy, { args: ["restart-server"], env: hostEnv(folder) });
  assert.equal(restarted.code, 0, restarted.stderr);
  assert.equal((await serving(folder, ONE)).root, copy);
  assert.equal((await readHome(folder)).current, TWO, "the server home keeps its release");
});

test("§2 a copy whose stated release differs from its manifest is a development copy", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE, { fields: { release: TWO } });
  await startFrom(root, folder);
  assert.deepEqual((await serving(folder, ONE)).home, { state: "none", reason: null });
  assert.equal(await readHome(folder), null);
});

test("§10 a preview reads and writes no server home", async (context) => {
  const folder = await stateFolder(context);
  const root = await releasePackage(context, ONE);
  await writeFile(path.join(root, "channel.json"), JSON.stringify({ channel: "preview", pullRequest: 7 }));
  const preview = { ...folder, directory: `${folder.directory}-preview` };
  const start = launch(root, folder);
  const answer = await serving(preview, ONE);
  assert.deepEqual([answer.root, answer.home], [root, { state: "none", reason: null }]);
  for (const one of [folder, preview]) assert.equal(await exists(homeFolder(one)), false);
  await stopServer(preview);
  await start.ended;
});

test("§11 restart-server of a release package runs the newest release of the server home", async (context) => {
  const folder = await stateFolder(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  const newer = await runFrom(await releasePackage(context, TWO), { args: ["restart-server"], env: hostEnv(folder) });
  assert.equal(newer.stdout.trim(), `Restarted your personal Prism server at release ${TWO}; it ran release ${ONE}.`, newer.stderr);
  await runsFromHome(folder, TWO);
  const older = await runFrom(await releasePackage(context, ONE), { args: ["restart-server"], env: hostEnv(folder) });
  assert.equal(older.stdout.trim(), `Restarted your personal Prism server at release ${TWO}; it ran release ${TWO}.`, older.stderr);
  assert.ok(await health(folder));
});

test("§17 the server runs on the Node.js of the process that starts it", async (context) => {
  const folder = await stateFolder(context);
  const nodeLog = path.join(folder.parent, "nodes");
  const root = await releasePackage(context, ONE, { nodeLog });
  const node = await anotherNode(context);
  await startFrom(root, folder, {}, node);
  await runsFromHome(folder, ONE);
  assert.deepEqual(await nodesOf(nodeLog, ONE), [node]);
  await stopServer(folder);
  await rm(nodeLog);
  await startFrom(root, folder);
  await runsFromHome(folder, ONE);
  assert.deepEqual(await nodesOf(nodeLog, ONE), [process.execPath], "a later start brings its own Node.js");
});
