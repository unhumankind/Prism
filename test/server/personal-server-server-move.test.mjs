import assert from "node:assert/strict";
import { chmod, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { POSIX, control, hello, hostEnv, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { gone, startAppFrom, textItems } from "./fixtures/plugin-release.mjs";
import { harnessHome, hostOf } from "./fixtures/installed-releases.mjs";
import { settled } from "./fixtures/wait.mjs";

// A personal server that a plugin started moves itself, between calls, to a newer release of the Prism plugin that its harness installs:
// it refuses the call that finds it before anything of it runs, hands over to the newer release's server, and that server tells each
// session that reconnects what moved and where the newer skill text is; a move that cannot be made leaves the server on its release.
// By default a gate wait in progress does not hold the move and ends with a result that says the server moved; the person's setting can make it wait.

const START = "0.0.1";
const STOPPING = "This Prism server is stopping.";
const MISMATCH = /^This session's Prism plugin is release /;
const serverMoved = (from, to, plugin, folder) => `Prism moved your personal Prism server from release ${from} to release ${to}, which answers this session's tool calls and runs its hooks from now on, while the skills this session loaded at its start stay of release ${plugin}. Before you follow a skill of this session, read its newer text in ${path.join(folder, "skills", "<skill>", "SKILL.md")}, and if a tool that the newer text names is not among this session's tools, start a new session to use it.`;
const MOVED = /^Prism (moved|could not move) your personal Prism server /;
const movedNote = (message) => textItems(message).find((text) => MOVED.test(text)) ?? null;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

// A slow hook marks its start in the file PRISM_TEST_MARK names, then answers once the test writes "finish" there, or after a minute.
// It waits for the test rather than for a fixed time, which a loaded runner can spend before the test's call arrives.
const SLOW_HOOK = `import { readFileSync, writeFileSync } from "node:fs";
writeFileSync(process.env.PRISM_TEST_MARK, "started");
const until = Date.now() + 60000;
while (Date.now() < until && readFileSync(process.env.PRISM_TEST_MARK, "utf8") !== "finish") await new Promise((resolve) => setTimeout(resolve, 50));
process.stdout.write("finished\\n");
`;

// A personal server started from the plugin of release START in a Claude Code cache, and a project for its sessions.
async function served(context, { env = {}, hooks = {}, store = false } = {}) {
  const folder = await stateFolder(context);
  const { root } = await project(context, { store });
  const home = await harnessHome(context, "claude-code");
  const own = await home.install(START, { hooks });
  const discovery = await startAppFrom(own, folder, { ...home.env, ...env });
  return { folder, root, home, own, discovery };
}
const open = async (discovery, context, fields = {}) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello(context, { release: START, ...fields }) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};
const call = (discovery, session, id, name, args) => control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } } } });
// The person's settings file in the server's state folder, with the server's own settings under `server`.
const writeServerSettings = (folder, server) => writeFile(path.join(folder.directory, "personal-settings.json"), `${JSON.stringify({ schemaVersion: 1, settings: {}, server })}\n`, { mode: 0o600 });
const toolCall = (id, name, args, meta) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } });
const message = (discovery, session, value) => control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: value } });

// A session that waits on an open gate of a new initiative, as a gate wait in progress; resolves with the wait's pending answer.
async function waitingSession(discovery, root) {
  const session = await open(discovery, { cwd: root, projectDir: root, environment: { CLAUDE_PROJECT_DIR: root, PRISM_TOOL_TIMEOUT_MS: "100000000", PRISM_GATE_WAIT_HEARTBEAT_MS: "200" } }, { client: { name: "claude-code", version: "2.1.331" } });
  assert.equal((await message(discovery, session, toolCall(1, "update_initiative", { initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["r.md#1"] }] }))).status, 200);
  const state = (await message(discovery, session, toolCall(2, "get_coordination_state", { initiative: "reports" }))).body.message.result.structuredContent;
  const asked = await message(discovery, session, toolCall(3, "update_coordination_state", { initiative: "reports", expectedRevision: state.revision, changes: { gateOperations: [{ op: "ask", kind: "visual-review", question: "Review the layout.", artifacts: [] }] } }));
  const gate = asked.body.message.result.structuredContent.openedGates[0].id;
  const waiting = message(discovery, session, toolCall(4, "wait_for_user_gate", { initiative: "reports", gateIds: [gate] }, { progressToken: "w" }));
  await settled(async () => (await control(discovery, `/control/sessions/${session}/notifications?after=0`)).body.notifications, (list) => list?.length >= 1);
  return { session, gate, waiting };
}
const nextServer = (folder, pid) => settled(() => readDiscovery(folder.directory), (value) => value !== null && value.pid !== pid && value.handoff !== true && alive(value.pid));

test("§1 §2 §3 §5 a relayed session's server moves to the newer release between calls, the call runs once there, and the session is told what moved", async (context) => {
  const { folder, root, home, own, discovery } = await served(context);
  const host = await hostOf(context, own, { cwd: root, env: hostEnv(folder, { CLAUDE_PROJECT_DIR: root, ...home.env }) });
  const first = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.deepEqual(first.result.structuredContent.artifacts, ["docs/notes.md"]);
  const newer = await home.install("0.0.2");
  const answer = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
  assert.deepEqual(answer.result.structuredContent.artifacts, ["docs/notes.md"], "the refused call ran once, on the next server");
  assert.equal(textItems(answer).at(-1), serverMoved(START, "0.0.2", START, newer));
  assert.match(textItems(answer).at(-2), MISMATCH, "the notice of another release comes first");
  const next = await readDiscovery(folder.directory);
  assert.equal(next.pluginVersion, "0.0.2");
  assert.notEqual(next.pid, discovery.pid);
  assert.equal(alive(discovery.pid), false, "the server it left is gone");
  assert.equal(movedNote(await host.call("list_reviewable_artifacts", { projectRoot: root })), null, "the notice is said once");
});

test("§1 §8 by default a gate wait in progress does not hold the move: it ends with a result to wait again, and the call that found the release is refused", async (context) => {
  const { folder, root, home, discovery } = await served(context, { store: true });
  const { gate, waiting } = await waitingSession(discovery, root);
  await home.install("0.0.2");
  const other = await open(discovery, { cwd: root, projectDir: root });
  const refused = await call(discovery, other, 1, "list_reviewable_artifacts", { projectRoot: root });
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  const waited = await waiting;
  assert.equal(waited.status, 200, waited.raw);
  assert.equal(waited.body.message.error, undefined, waited.raw);
  assert.deepEqual(waited.body.message.result.structuredContent, { status: "server_moved", gateIds: [gate], from: START, to: "0.0.2" }, "the agent is told to wait again");
  assert.equal((await nextServer(folder, discovery.pid))?.pluginVersion, "0.0.2");
});

test("§1 §8 with the person's setting when-idle a gate wait in progress holds the move until it ends", async (context) => {
  const { folder, root, home, discovery } = await served(context, { store: true });
  await writeServerSettings(folder, { move: "when-idle" });
  const { waiting } = await waitingSession(discovery, root);
  await home.install("0.0.2");
  const other = await open(discovery, { cwd: root, projectDir: root });
  for (let id = 1; id <= 2; id += 1) {
    const answer = await call(discovery, other, id, "list_reviewable_artifacts", { projectRoot: root });
    assert.equal(answer.status, 200, answer.raw);
    assert.ok(answer.body.message.result.structuredContent.artifacts.includes("docs/notes.md"), answer.raw);
  }
  assert.equal((await readDiscovery(folder.directory)).pid, discovery.pid, "the server stays while the wait runs");
  void waiting.catch(() => {});
});

test("§8 a setting of another value counts as the default, so a gate wait does not hold the move", async (context) => {
  const { folder, root, home, discovery } = await served(context, { store: true });
  await writeServerSettings(folder, { move: "sometimes" });
  const { waiting } = await waitingSession(discovery, root);
  await home.install("0.0.2");
  const other = await open(discovery, { cwd: root, projectDir: root });
  const refused = await call(discovery, other, 1, "list_reviewable_artifacts", { projectRoot: root });
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  assert.equal((await waiting).body.message.result.structuredContent.status, "server_moved");
});

test("§1 §2 §3 a server moves only while it runs no call or hook, refuses the call that finds the newer release, and starts that release itself", async (context) => {
  const { folder, root, home, discovery } = await served(context, { hooks: { "slow-for-test": SLOW_HOOK } });
  const session = await open(discovery, { cwd: root, projectDir: root });
  const mark = path.join(folder.parent, "hook-started");
  const running = control(discovery, "/control/hooks", { method: "POST", body: { hello: hello({ environment: { PRISM_TEST_MARK: mark } }, { release: START }), hook: "slow-for-test", input: "{}" } });
  assert.equal(await settled(() => readFile(mark, "utf8").catch(() => null), "started"), "started");
  await home.install("0.0.2");
  const during = await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root });
  assert.equal(during.status, 200, during.raw);
  assert.deepEqual(during.body.message.result.structuredContent.artifacts, ["docs/notes.md"]);
  await writeFile(mark, "finish");
  assert.equal((await running).status, 200);
  const refused = await call(discovery, session, 2, "list_reviewable_artifacts", { projectRoot: root });
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  const next = await nextServer(folder, discovery.pid);
  assert.equal(next?.pluginVersion, "0.0.2", "the moving server started the newer release with no relay to start it");
  await gone(discovery.pid);
});

test("§1 a server that the desktop app started, or that only another project's entry would move, stays on its release", async (context) => {
  const desktop = await served(context, { env: { PRISM_STARTED_BY: "desktop" } });
  await desktop.home.install("0.0.2");
  const session = await open(desktop.discovery, { cwd: desktop.root, projectDir: desktop.root });
  for (let id = 1; id <= 2; id += 1) assert.equal((await call(desktop.discovery, session, id, "list_reviewable_artifacts", { projectRoot: desktop.root })).status, 200);
  assert.equal((await readDiscovery(desktop.folder.directory)).pid, desktop.discovery.pid);
  const scoped = await served(context);
  await scoped.home.install("0.0.2", { scope: "project", projectPath: scoped.root });
  const other = await open(scoped.discovery, { cwd: scoped.root, projectDir: scoped.root });
  for (let id = 1; id <= 2; id += 1) assert.equal((await call(scoped.discovery, other, id, "list_reviewable_artifacts", { projectRoot: scoped.root })).status, 200);
  assert.equal((await readDiscovery(scoped.folder.directory)).pid, scoped.discovery.pid, "a server serves no one project, so only the user entry moves it");
});

test("§6 a newer release whose folder others can write is not run, and each session is told so once", { skip: !POSIX && "Windows guards the folder by its ACL" }, async (context) => {
  const { root, home, folder, discovery } = await served(context);
  const newer = await home.install("0.0.2");
  await chmod(newer, 0o757);
  const session = await open(discovery, { cwd: root, projectDir: root });
  const first = await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root });
  assert.equal(first.status, 200, first.raw);
  assert.equal(textItems(first.body.message).at(-1), `Prism found release 0.0.2 of its plugin installed in ${newer} but does not run it, because other users can write to ${newer}, so your personal Prism server stays on release ${START}.`);
  assert.deepEqual(textItems((await call(discovery, session, 2, "list_reviewable_artifacts", { projectRoot: root })).body.message), ["docs/notes.md"]);
  assert.equal((await readDiscovery(folder.directory)).pid, discovery.pid);
});

test("§3 §4 a newer release whose server fails to start leaves the person on the release they ran, which says why and does not try it again", async (context) => {
  const { folder, root, home, own, discovery } = await served(context);
  const host = await hostOf(context, own, { cwd: root, env: hostEnv(folder, { CLAUDE_PROJECT_DIR: root, ...home.env }) });
  await host.call("list_reviewable_artifacts", { projectRoot: root });
  await home.install("0.0.2", { failingServer: true });
  const answer = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.equal(answer.error, undefined, JSON.stringify(answer.error));
  assert.deepEqual(answer.result.structuredContent.artifacts, ["docs/notes.md"]);
  assert.equal(textItems(answer).at(-1), `Prism could not move your personal Prism server to release 0.0.2, because it exited with code 4 before it answered, so it stays on release ${START}.`);
  const fallback = await readDiscovery(folder.directory);
  assert.equal(fallback.pluginVersion, START);
  assert.notEqual(fallback.pid, discovery.pid);
  assert.ok((await home.stubLog("0.0.2", { server: true })).length >= 1, "the newer release's server was started");
  const record = JSON.parse(await readFile(path.join(folder.directory, "release-move.json"), "utf8"));
  assert.deepEqual({ from: record.from, to: record.to, folder: record.folder, arrived: record.arrived, reason: record.reason }, { from: START, to: "0.0.2", folder: path.join(home.cache, "0.0.2"), arrived: false, reason: "it exited with code 4 before it answered" });
  if (POSIX) assert.equal((await stat(path.join(folder.directory, "release-move.json"))).mode & 0o077, 0, "the record is private to the person");
  assert.equal(movedNote(await host.call("list_reviewable_artifacts", { projectRoot: root })), null);
  assert.equal((await readDiscovery(folder.directory)).pid, fallback.pid, "the server does not try that release again");
});
