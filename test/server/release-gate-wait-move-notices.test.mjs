import assert from "node:assert/strict";
import test from "node:test";
import { control, hello, project, stateFolder } from "./fixtures/personal-server.mjs";
import { startAppFrom, textItems } from "./fixtures/plugin-release.mjs";
import { harnessHome } from "./fixtures/installed-releases.mjs";
import { settled } from "./fixtures/wait.mjs";

// A gate wait that a move ends gets exactly the wait-again sentence, also in a session of another release than the server's whose
// first tool result it is, which would otherwise carry the release notice. Contract: the keep-sessions-current scope, clause 22.

const OLDER = "0.0.0";
const START = "0.0.1";
const NEWER = "0.0.2";
const MOVED = (gates) => `Prism moved your personal Prism server from release ${START} to release ${NEWER} during this wait, which ended it; your gates ${gates.join(", ")} and any answers to them are kept, so call wait_for_user_gate again with the same gate ids.`;

const toolCall = (id, name, args, meta) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, ...(meta ? { _meta: meta } : {}) } });
const message = (discovery, session, value) => control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: value } });
const waitingEnv = (root) => ({ cwd: root, projectDir: root, environment: { CLAUDE_PROJECT_DIR: root, PRISM_TOOL_TIMEOUT_MS: "100000000", PRISM_GATE_WAIT_HEARTBEAT_MS: "200" } });
const CLIENT = { client: { name: "claude-code", version: "2.1.331" } };
const open = async (discovery, context, fields) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello(context, fields) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};

test("22 a moved wait of another release's session carries only the wait-again sentence", async (context) => {
  const folder = await stateFolder(context);
  const { root } = await project(context, { store: true });
  const home = await harnessHome(context, "claude-code");
  const own = await home.install(START);
  const discovery = await startAppFrom(own, folder, home.env);
  const asker = await open(discovery, waitingEnv(root), { release: START, ...CLIENT });
  assert.equal((await message(discovery, asker, toolCall(1, "update_initiative", { initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["r.md#1"] }] }))).status, 200);
  const state = (await message(discovery, asker, toolCall(2, "get_coordination_state", { initiative: "reports" }))).body.message.result.structuredContent;
  const asked = await message(discovery, asker, toolCall(3, "update_coordination_state", { initiative: "reports", expectedRevision: state.revision, changes: { gateOperations: [{ op: "ask", kind: "visual-review", question: "Review the layout.", artifacts: [] }] } }));
  const gate = asked.body.message.result.structuredContent.openedGates[0].id;
  const older = await open(discovery, waitingEnv(root), { release: OLDER, ...CLIENT });
  const waiting = message(discovery, older, toolCall(1, "wait_for_user_gate", { initiative: "reports", gateIds: [gate] }, { progressToken: "w" }));
  await settled(async () => (await control(discovery, `/control/sessions/${older}/notifications?after=0`)).body.notifications, (list) => list?.length >= 1);
  await home.install(NEWER);
  const other = await open(discovery, { cwd: root, projectDir: root }, { release: START });
  await message(discovery, other, toolCall(1, "list_reviewable_artifacts", { projectRoot: root }));
  const waited = await waiting;
  assert.equal(waited.status, 200, waited.raw);
  assert.deepEqual(waited.body.message.result.structuredContent, { status: "server_moved", gateIds: [gate], from: START, to: NEWER });
  assert.deepEqual(textItems(waited.body.message), [MOVED([gate])], waited.raw);
});
