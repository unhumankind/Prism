import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { control, hello, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { startAppFrom, textItems } from "./fixtures/plugin-release.mjs";
import { harnessHome } from "./fixtures/installed-releases.mjs";
import { settled } from "./fixtures/wait.mjs";

// When the personal server moves to another installed release, a gate wait in progress ends at once with a result that says the server
// moved and to wait again, while the gate and its answers stay; any other call or hook holds the move until it ends and answers on the
// release that started it; the next call is answered by the newer release and told what moved. A stop that is no move still ends a wait
// as a restart. Contract: the keep-sessions-current scope, clauses 22 to 25.

const START = "0.0.1";
const NEWER = "0.0.2";
const STOPPING = "This Prism server is stopping.";
const MOVED = (gates) => `Prism moved your personal Prism server from release ${START} to release ${NEWER} during this wait, which ended it; your gates ${gates.join(", ")} and any answers to them are kept, so call wait_for_user_gate again with the same gate ids.`;
const serverMoved = (folder) => `Prism moved your personal Prism server from release ${START} to release ${NEWER}, which answers this session's tool calls and runs its hooks from now on, while the skills this session loaded at its start stay of release ${START}. Before you follow a skill of this session, read its newer text in ${path.join(folder, "skills", "<skill>", "SKILL.md")}, and if a tool that the newer text names is not among this session's tools, start a new session to use it.`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

const SLOW_HOOK = `import { readFileSync, writeFileSync } from "node:fs";
writeFileSync(process.env.PRISM_TEST_MARK, "started");
const until = Date.now() + 60000;
while (Date.now() < until && readFileSync(process.env.PRISM_TEST_MARK, "utf8") !== "finish") await new Promise((resolve) => setTimeout(resolve, 50));
process.stdout.write("finished\\n");
`;

async function served(context, { hooks = {} } = {}) {
  const folder = await stateFolder(context);
  const { root } = await project(context, { store: true });
  const home = await harnessHome(context, "claude-code");
  const own = await home.install(START, { hooks });
  const discovery = await startAppFrom(own, folder, home.env);
  return { folder, root, home, own, discovery };
}
const toolCall = (id, name, args, meta) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } });
const message = (discovery, session, value) => control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: value } });
const open = async (discovery, context, fields = {}) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello(context, { release: START, ...fields }) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};
const waitingEnv = (root) => ({ cwd: root, projectDir: root, environment: { CLAUDE_PROJECT_DIR: root, PRISM_TOOL_TIMEOUT_MS: "100000000", PRISM_GATE_WAIT_HEARTBEAT_MS: "200" } });
const CLIENT = { client: { name: "claude-code", version: "2.1.331" } };

// A session that asked a gate of a new initiative and waits on it; resolves with the gate and the wait's pending answer.
async function waitingSession(discovery, root) {
  const session = await open(discovery, waitingEnv(root), CLIENT);
  assert.equal((await message(discovery, session, toolCall(1, "update_initiative", { initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["r.md#1"] }] }))).status, 200);
  const state = (await message(discovery, session, toolCall(2, "get_coordination_state", { initiative: "reports" }))).body.message.result.structuredContent;
  const asked = await message(discovery, session, toolCall(3, "update_coordination_state", { initiative: "reports", expectedRevision: state.revision, changes: { gateOperations: [{ op: "ask", kind: "visual-review", question: "Review the layout.", artifacts: [] }] } }));
  const gate = asked.body.message.result.structuredContent.openedGates[0].id;
  const waiting = message(discovery, session, toolCall(4, "wait_for_user_gate", { initiative: "reports", gateIds: [gate] }, { progressToken: "w" }));
  await settled(async () => (await control(discovery, `/control/sessions/${session}/notifications?after=0`)).body.notifications, (list) => list?.length >= 1);
  return { session, gate, waiting };
}
const nextServer = (folder, pid) => settled(() => readDiscovery(folder.directory), (value) => value !== null && value.pid !== pid && value.handoff !== true && alive(value.pid));

test("22 23 a move ends a gate wait at once with a result to wait again, and the gate is still open on the newer release", async (context) => {
  const { folder, root, home, discovery } = await served(context);
  const { gate, waiting } = await waitingSession(discovery, root);
  await home.install(NEWER);
  const other = await open(discovery, { cwd: root, projectDir: root });
  const refused = await message(discovery, other, toolCall(1, "list_reviewable_artifacts", { projectRoot: root }));
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  const waited = await waiting;
  assert.equal(waited.status, 200, waited.raw);
  const result = waited.body.message.result;
  assert.equal(waited.body.message.error, undefined, waited.raw);
  assert.notEqual(result.isError, true);
  assert.deepEqual(result.structuredContent, { status: "server_moved", gateIds: [gate], from: START, to: NEWER });
  assert.equal(textItems(waited.body.message)[0], MOVED([gate]));
  const next = await nextServer(folder, discovery.pid);
  assert.equal(next?.pluginVersion, NEWER);
  const again = await open(next, waitingEnv(root), CLIENT);
  const state = await message(next, again, toolCall(1, "get_coordination_state", { initiative: "reports" }));
  const gates = state.body.message.result.structuredContent.gates ?? state.body.message.result.structuredContent.userGates ?? [];
  assert.ok(JSON.stringify(gates).includes(gate), `the gate is kept: ${state.raw}`);
  const rewait = await message(next, again, toolCall(2, "wait_for_user_gate", { initiative: "reports", gateIds: [gate], maxWaitMinutes: 0.01 }));
  assert.equal(rewait.body.message.result.structuredContent.status, "timeout", "the repeated wait knows the gate");
});

test("24 a hook in progress holds the move until it ends, and its answer comes from the release that started it", async (context) => {
  const { folder, root, home, discovery } = await served(context, { hooks: { "slow-for-test": SLOW_HOOK } });
  const session = await open(discovery, { cwd: root, projectDir: root });
  const mark = path.join(folder.parent, "hook-started");
  const running = control(discovery, "/control/hooks", { method: "POST", body: { hello: hello({ environment: { PRISM_TEST_MARK: mark } }, { release: START }), hook: "slow-for-test", input: "{}" } });
  assert.equal(await settled(() => readFile(mark, "utf8").catch(() => null), "started"), "started");
  await home.install(NEWER);
  const during = await message(discovery, session, toolCall(1, "list_reviewable_artifacts", { projectRoot: root }));
  assert.equal(during.status, 200, during.raw);
  assert.equal((await readDiscovery(folder.directory)).pid, discovery.pid, "no move while the hook runs");
  await writeFile(mark, "finish");
  const finished = await running;
  assert.equal(finished.status, 200, finished.raw);
  assert.equal(finished.body?.exitCode ?? 0, 0, finished.raw);
  const after = await message(discovery, session, toolCall(2, "list_reviewable_artifacts", { projectRoot: root }));
  assert.deepEqual([after.status, after.body], [503, { message: STOPPING }], "the first call after the hook finds the newer release and the move follows");
  assert.equal((await nextServer(folder, discovery.pid))?.pluginVersion, NEWER);
});

test("25 the session's next call after a move is answered by the newer release and told what moved", async (context) => {
  const { folder, root, home, discovery } = await served(context);
  const { session, waiting } = await waitingSession(discovery, root);
  const newer = await home.install(NEWER);
  const other = await open(discovery, { cwd: root, projectDir: root });
  await message(discovery, other, toolCall(1, "list_reviewable_artifacts", { projectRoot: root }));
  await waiting;
  const next = await nextServer(folder, discovery.pid);
  const reopened = await open(next, waitingEnv(root), CLIENT);
  const answer = await message(next, reopened, toolCall(1, "list_reviewable_artifacts", { projectRoot: root }));
  assert.equal(answer.status, 200, answer.raw);
  assert.ok(textItems(answer.body.message).includes(serverMoved(newer)), answer.raw);
  void session;
});

test("22 a stop that is no move still ends a gate wait as a restart", async (context) => {
  const { root, discovery } = await served(context);
  const { waiting } = await waitingSession(discovery, root);
  await control(discovery, "/control/shutdown", { method: "POST", body: { handoff: false } });
  const waited = await waiting;
  assert.equal(waited.body.message.error?.data?.code, "server_restarted", waited.raw);
});
