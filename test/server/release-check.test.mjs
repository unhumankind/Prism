import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { RELEASE, hostEnv, runHook, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { pageRequest, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, promptInput, published, readCheck, releaseSource, writeCheck } from "./fixtures/release-source.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// Prism looks up the newest published release when a session's turn starts or the review app opens, at most once an hour, counts only a
// stable release later than the one it runs, and keeps a personal setting that turns the lookup off. Contract: the keep-sessions-current
// scope, clauses 1 to 7.

const NEXT = nextRelease(RELEASE);
const LONG_AGO = "2000-01-01T00:00:00.000Z";
const FAILURE = /^Prism could not look up the newest release: .+\.$/;

async function served(context, { env = {}, source = null, settings = null } = {}) {
  const folder = await stateFolder(context);
  if (settings) await writeSettings(folder, settings);
  const discovery = await startApp(folder, { ...(source?.env ?? {}), ...env });
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const read = () => pageRequest(discovery, "api/release-updates", { headers });
  return { folder, discovery, headers, read };
}

async function writeSettings(folder, settings) {
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(folder.directory, "personal-settings.json"), `${JSON.stringify({ schemaVersion: 1, settings })}\n`, { mode: 0o600 });
}

const turn = (folder, env, session = "release-check") => runHook("keep-release-current", { input: promptInput(session, folder.parent), env: hostEnv(folder, { PRISM_REVIEW_APP: "off", ...env }), cwd: folder.parent });

test("1 release updates default to tell-me on a computer and to automatic in a cloud session", async (context) => {
  const computer = await served(context);
  const here = await computer.read();
  assert.equal(here.status, 200, here.raw);
  assert.deepEqual([here.body.setting, here.body.settingSource], ["tell-me", "default"]);
  for (const env of [{ CLAUDE_CODE_REMOTE: "true" }, { CLAUDE_CODE_REMOTE_SESSION_ID: "session_01" }]) {
    const cloud = await served(context, { env });
    const answer = await cloud.read();
    assert.equal(answer.status, 200, answer.raw);
    assert.deepEqual([answer.body.setting, answer.body.settingSource], ["automatic", "default"], JSON.stringify(env));
  }
});

test("1 a personal value of release updates replaces the default", async (context) => {
  const { read } = await served(context, { settings: { releaseUpdates: { value: "automatic", source: "chosen" } } });
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual([answer.body.setting, answer.body.settingSource], ["automatic", "chosen"]);
});

test("2 3 4 6 opening the app looks up the newest release once, records the lookup, and answers the newer release", async (context) => {
  const source = await releaseSource(context, published(NEXT));
  const { folder, read } = await served(context, { source });
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.release, RELEASE);
  assert.equal(answer.body.newer, NEXT);
  assert.equal(answer.body.failure, null);
  assert.equal(typeof answer.body.checkedAt, "string");
  assert.equal(source.requests(), 1);
  const record = await readCheck(folder.directory);
  assert.equal(record.schemaVersion, 1);
  assert.equal(record.latest, NEXT);
  assert.equal(record.failure, null);
  assert.equal(record.checkedAt, answer.body.checkedAt);
});

test("3 a draft, a prerelease, a tag of another form, or a release that is not later gives no newer release", async (context) => {
  const source = await releaseSource(context, published(NEXT, { draft: true }));
  const { folder, read } = await served(context, { source });
  const answers = [published(NEXT, { draft: true }), published(NEXT, { prerelease: true }), { ...published(NEXT), tag_name: `v${NEXT}-rc.1` }, { ...published(NEXT), tag_name: NEXT }, published(RELEASE), published("0.0.1")];
  for (const body of answers) {
    source.set(body);
    await writeCheck(folder.directory, { checkedAt: LONG_AGO, latest: null, failure: null });
    const answer = await read();
    assert.equal(answer.status, 200, answer.raw);
    assert.equal(answer.body.newer, null, JSON.stringify(body));
  }
  assert.equal(source.requests(), answers.length, "each due open looked up once");
});

test("3 a release host that fails records why, and the app answers no newer release", async (context) => {
  const source = await releaseSource(context, { status: 500, body: { message: "Server Error" } });
  const { folder, read } = await served(context, { source });
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.newer, null);
  assert.match(answer.body.failure, FAILURE);
  const record = await readCheck(folder.directory);
  assert.match(record.failure, FAILURE);
  assert.equal(record.latest, null);
  assert.equal(typeof record.checkedAt, "string", "a failed lookup counts as a lookup");
});

test("4 a second open within the hour looks up nothing, and one after the hour or after a record from the future looks up again", async (context) => {
  const source = await releaseSource(context, published(NEXT));
  const { folder, read } = await served(context, { source });
  await read();
  await read();
  assert.equal(source.requests(), 1);
  await writeCheck(folder.directory, { checkedAt: new Date(Date.now() - 61 * 60 * 1000).toISOString(), latest: null, failure: null });
  assert.equal((await read()).body.newer, NEXT);
  assert.equal(source.requests(), 2);
  await writeCheck(folder.directory, { checkedAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), latest: null, failure: null });
  await read();
  assert.equal(source.requests(), 3);
});

test("5 a turn start with a lookup due starts the lookup and returns without waiting for it", async (context) => {
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  source.hold();
  const hook = await turn(folder, source.env);
  assert.equal(hook.code, 0, hook.stderr);
  assert.equal(await settled(() => source.requests(), 1), 1, "the lookup started");
  assert.equal(await readCheck(folder.directory).then((record) => record?.latest ?? null), null, "the hook returned while the lookup still waited");
  source.free();
  const record = await settled(() => readCheck(folder.directory), (value) => value?.latest === NEXT);
  assert.equal(record?.latest, NEXT);
});

test("5 a turn start within the hour of a lookup starts none", async (context) => {
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  await writeCheck(folder.directory, { checkedAt: new Date().toISOString(), latest: null, failure: null });
  const hook = await turn(folder, source.env);
  assert.equal(hook.code, 0, hook.stderr);
  await pause(1500, "nothing can be awaited for a lookup that must not start");
  assert.equal(source.requests(), 0);
});

test("7 with release updates off, neither a turn start nor opening the app looks up a release", async (context) => {
  const source = await releaseSource(context, published(NEXT));
  const { folder, read } = await served(context, { source, settings: { releaseUpdates: { value: "off", source: "chosen" } } });
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.setting, "off");
  assert.equal(answer.body.newer, null);
  const hook = await turn(folder, source.env);
  assert.equal(hook.code, 0, hook.stderr);
  await pause(1500, "nothing can be awaited for a lookup that must not start");
  assert.equal(source.requests(), 0);
  assert.equal(await readCheck(folder.directory), null);
});
