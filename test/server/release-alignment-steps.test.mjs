import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { RELEASE, control, hello, project, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { textItems } from "./fixtures/plugin-release.mjs";

// A session of an older plugin release than the personal server is told steps that work however its harness installs Prism: for a
// harness that Settings > Harnesses lists, its alignment there, which re-points even a catalog pinned by an earlier alignment, and for a
// harness Prism does not know, that harness's own plugin commands; never a marketplace command that fails once Prism's catalog serves
// the prism marketplace. Contract: the keep-sessions-current scope, clause 13.

const OLDER = "0.0.1";
const notice = (align) => `This session's Prism plugin is release ${OLDER}, and your personal Prism server runs release ${RELEASE}, which answers this session's tool calls and runs its hooks, while the skills this session loaded are of release ${OLDER}. ${align}`;
const inSettings = `To align them, open Settings > Harnesses in Prism's review app, align the Prism plugin of this harness to release ${RELEASE}, and start a new session.`;
const ownCommands = `To align them, update the Prism plugin of this harness to release ${RELEASE} with this harness's own plugin commands, and start a new session.`;
const FAILING = [/marketplace upgrade/, /\/plugin marketplace update/];

const open = async (discovery, context, fields) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello(context, fields) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};
const call = async (discovery, session, id, name, args) => (await control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } } } })).body.message;

test("13 a session of an older plugin in a harness that Settings lists is told to align it there", async (context) => {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context));
  for (const folder of [".claude", ".codex"]) {
    const pluginRoot = path.join(root, "home", folder, "plugins", "cache", "prism", "prism", OLDER);
    const session = await open(discovery, { cwd: root, projectDir: root, environment: { HOME: path.join(root, "home") } }, { release: OLDER, pluginRoot });
    const answer = await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root });
    const text = textItems(answer).at(-1);
    assert.equal(text, notice(inSettings), folder);
    for (const pattern of FAILING) assert.doesNotMatch(text, pattern);
  }
});

test("13 a session of an older plugin that Prism cannot place in a harness is told to use that harness's own commands", async (context) => {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context));
  for (const pluginRoot of [null, path.join(root, "plugins", "prism")]) {
    const session = await open(discovery, { cwd: root, projectDir: root }, { release: OLDER, pluginRoot });
    const answer = await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root });
    const text = textItems(answer).at(-1);
    assert.equal(text, notice(ownCommands), String(pluginRoot));
    for (const pattern of FAILING) assert.doesNotMatch(text, pattern);
  }
});

test("13 a tool the server lacks is refused with the same working steps", async (context) => {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context));
  const pluginRoot = path.join(root, "home", ".claude", "plugins", "cache", "prism", "prism", OLDER);
  const session = await open(discovery, { cwd: root, projectDir: root, environment: { HOME: path.join(root, "home") } }, { release: OLDER, pluginRoot });
  const refused = await call(discovery, session, 1, "a_tool_no_release_has", {});
  assert.equal(refused.error?.data?.code, "tool_unavailable", JSON.stringify(refused));
  assert.ok(refused.error.message.endsWith(inSettings), refused.error.message);
});
