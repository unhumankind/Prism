import assert from "node:assert/strict";
import { chmod, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { POSIX, control, fakeServer, hello, hostEnv, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { pluginCopy, runFrom, startAppFrom } from "./fixtures/plugin-release.mjs";
import { harnessHome, hostOf } from "./fixtures/installed-releases.mjs";
import { PACKAGE_FILE, anotherNode, facts, health, installed, nodesOf, readHome, releaseFolder, releasePackage, runsFromHome, serving, startFrom, texts } from "./fixtures/server-home.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// The running server follows the newest release that a session brings, between calls, and never an older one, and plugins and servers
// from before the server home keep working beside it. Contract: docs/plans/server-home/slice.md clauses 12, 13, and 17.

const [ONE, TWO, THREE] = ["1.1.0", "1.2.0", "1.3.0"];
const MOVED = /^Prism moved your personal Prism server from release/;
// Prism's own slow call: it waits for its session's hook, which a test's plugin copy adds under this name.
const HOLD = { "hold-open": 'process.stdin.resume(); await new Promise((resolve) => setTimeout(resolve, 4000)); process.stdout.write("held");\n' };

async function machine(context) {
  const harness = await harnessHome(context, "codex");
  const folder = await stateFolder(context);
  const env = hostEnv(folder, harness.env);
  const session = (root) => hostOf(context, root, { cwd: folder.parent, env });
  const list = (relay) => relay.call("list_reviewable_artifacts", { projectRoot: folder.parent });
  return { folder, env, session, list };
}

test("§12 §13 a newer plugin's session moves the server forward, and an open session follows without restarting", async (context) => {
  const { folder, session, list } = await machine(context);
  const first = await session(await releasePackage(context, ONE));
  assert.equal((await list(first)).error, undefined);
  await runsFromHome(folder, ONE);
  const second = await session(await releasePackage(context, TWO));
  await list(second);
  await runsFromHome(folder, TWO);
  assert.equal((await readHome(folder)).previous, ONE);
  const answer = await list(first);
  assert.equal(answer.error, undefined, "the open session's call is answered");
  const notice = texts(answer).filter((text) => MOVED.test(text));
  assert.equal(notice.length, 1);
  assert.ok(notice[0].includes(path.join(releaseFolder(folder, TWO), "skills", "<skill>", "SKILL.md")), notice[0]);
});

test("§12 a hook of a newer plugin brings its release too", async (context) => {
  const { folder, env } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  const root = await releasePackage(context, TWO, { hooks: { probe: 'process.stdout.write("ran");\n' } });
  const discovery = await readDiscovery(folder.directory);
  const answer = await control(discovery, "/control/hooks", { method: "POST", body: { hello: hello({}, { release: TWO, pluginRoot: root }), hook: "record-session-facts", input: "{}" } });
  assert.equal(answer.status, 200, answer.raw);
  await runsFromHome(folder, TWO);
  assert.ok(env.PRISM_REVIEW_APP_DIR);
});

test("§13 the server moves only once no hook runs, and the hook ends on the release that started it", async (context) => {
  const { folder } = await machine(context);
  await startFrom(await releasePackage(context, ONE, { hooks: HOLD }), folder);
  await runsFromHome(folder, ONE);
  const discovery = await readDiscovery(folder.directory);
  const held = control(discovery, "/control/hooks", { method: "POST", body: { hello: hello({}, { release: ONE }), hook: "hold-open", input: "{}" } });
  await pause(500, "the hook is under way once its process runs, which nothing reports");
  await control(discovery, "/control/sessions", { method: "POST", body: hello({}, { release: TWO, pluginRoot: await releasePackage(context, TWO) }) });
  assert.equal(await settled(async () => (await readHome(folder))?.current, TWO), TWO, "the release is installed meanwhile");
  assert.equal((await health(folder))?.pluginVersion, ONE, "the server waits for the hook");
  const ended = await held;
  assert.equal(ended.body?.stdout, "held", ended.raw);
  await runsFromHome(folder, TWO);
});

test("§17 a move keeps the Node.js that the server runs on", async (context) => {
  const { folder } = await machine(context);
  const nodeLog = path.join(folder.parent, "nodes");
  const node = await anotherNode(context);
  await startFrom(await releasePackage(context, ONE, { nodeLog }), folder, {}, node);
  await runsFromHome(folder, ONE);
  // The connection comes from this test, whose own Node.js is another one.
  const root = await releasePackage(context, TWO, { nodeLog });
  assert.equal((await control(await readDiscovery(folder.directory), "/control/sessions", { method: "POST", body: hello({}, { release: TWO, pluginRoot: root }) })).status, 200);
  await runsFromHome(folder, TWO);
  assert.deepEqual([await nodesOf(nodeLog, ONE), await nodesOf(nodeLog, TWO)], [[node], [node]]);
});

test("§7 §13 an older or equal plugin leaves the server where it is and hears nothing about the difference", async (context) => {
  const { folder, session, list } = await machine(context);
  await startFrom(await releasePackage(context, TWO), folder);
  const { pid } = await runsFromHome(folder, TWO);
  for (const release of [ONE, TWO]) {
    const answer = await list(await session(await releasePackage(context, release)));
    assert.equal(answer.error, undefined);
    assert.deepEqual(texts(answer).filter((text) => /release \d/.test(text)), [], "no notice names a release");
  }
  assert.equal((await serving(folder, TWO)).pid, pid, "the same server runs");
  assert.deepEqual(await installed(folder), [TWO]);
});

test("§12 a plugin folder that others can write is not installed, and its session hears why once", { skip: POSIX ? false : "owner and mode are POSIX" }, async (context) => {
  const { folder, session, list } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  const root = await releasePackage(context, TWO);
  await chmod(path.join(root, "skills"), 0o777);
  const relay = await session(root);
  const start = `Prism found release ${TWO} of its plugin installed in ${root} but does not run it, because `;
  let heard = [];
  await settled(async () => { heard = heard.concat(texts(await list(relay)).filter((text) => text.startsWith(start))); return heard.length; }, 1);
  assert.equal(heard.length, 1);
  assert.ok(heard[0].endsWith(`, so your personal Prism server stays on release ${ONE}.`), heard[0]);
  assert.deepEqual(texts(await list(relay)).filter((text) => text.startsWith(start)), [], "it is said once");
  await runsFromHome(folder, ONE);
  assert.deepEqual(await installed(folder), [ONE]);
});

test("§10 §12 a development copy's session brings nothing", async (context) => {
  const { folder, session, list } = await machine(context);
  await startFrom(await releasePackage(context, ONE), folder);
  await runsFromHome(folder, ONE);
  await list(await session(await pluginCopy(context, TWO)));
  await runsFromHome(folder, ONE);
  assert.deepEqual(await installed(folder), [ONE]);
});

test("§10 a server that restart-server moved to a development copy returns when a newer release is installed", async (context) => {
  const { folder, env, session, list } = await machine(context);
  await startFrom(await releasePackage(context, TWO), folder);
  await runsFromHome(folder, TWO);
  const copy = await pluginCopy(context, ONE);
  assert.equal((await runFrom(copy, { args: ["restart-server"], env })).code, 0);
  assert.equal((await serving(folder, ONE)).root, copy);
  await list(await session(await releasePackage(context, TWO)));
  assert.equal((await serving(folder, ONE)).root, copy, "a release that was there before does not end the trial");
  await list(await session(await releasePackage(context, THREE)));
  await runsFromHome(folder, THREE);
});

// A server of before the server home answers health without the fields of §3.
test("§13 a session hands an idle server from before the server home over to it", async (context) => {
  const { folder, session, list } = await machine(context);
  const before = await fakeServer(context, folder, { pluginVersion: "0.0.1", answer: ({ method, route }) => (method === "GET" && route === "/control/sessions" ? { status: 200, body: { sessions: [] } } : null) });
  assert.equal((await list(await session(await releasePackage(context, ONE)))).error, undefined);
  await runsFromHome(folder, ONE);
  assert.equal(before.posted("/control/shutdown").length, 1);
});

for (const [name, fields, sessions] of [
  ["with an open session", {}, [{ session: "s", hostSession: null, release: "0.0.1", client: null, projectDir: null, live: true }]],
  ["that the desktop app started", { startedBy: "desktop" }, []]
]) {
  test(`§13 a server from before the server home ${name} keeps running and answers the session`, async (context) => {
    const { folder, session, list } = await machine(context);
    const before = await fakeServer(context, folder, { pluginVersion: "0.0.1", ...fields, answer: ({ method, route, body }) => {
      if (method === "GET" && route === "/control/sessions") return { status: 200, body: { sessions } };
      if (route.endsWith("/messages")) return { status: 200, body: { message: { jsonrpc: "2.0", id: body.message.id, result: { content: [{ type: "text", text: "from before" }] } } } };
      return null;
    } });
    const relay = await session(await releasePackage(context, ONE));
    assert.deepEqual(texts(await list(relay)), ["from before"]);
    assert.equal(before.posted("/control/shutdown").length, 0);
    await relay.close();
  });
}

// The code of a release from before the server home cannot run here, so today's code in a harness's copy without server-release.json stands
// for it: both move to the newer copy of their own harness, and that copy's start installs it.
test("§10 §13 a server of a harness's copy without server-release.json moves into the server home when that harness installs a newer release", async (context) => {
  const harness = await harnessHome(context, "claude-code");
  const folder = await stateFolder(context);
  const old = await harness.install("0.0.1");
  await startAppFrom(old, folder, harness.env);
  const relay = await hostOf(context, old, { cwd: folder.parent, env: hostEnv(folder, harness.env) });
  await writeFile(path.join(await harness.install(ONE), PACKAGE_FILE), JSON.stringify(facts(ONE)));
  assert.equal((await relay.call("list_reviewable_artifacts", { projectRoot: folder.parent })).error, undefined);
  await runsFromHome(folder, ONE);
  await rm(old, { recursive: true, force: true });
});
