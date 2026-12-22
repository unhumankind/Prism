import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { RELEASE, control, hello, hostEnv, project, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { pluginCopy, relayFrom, runFrom, textItems } from "./fixtures/plugin-release.mjs";

// A session whose plugin release differs from the personal server's keeps working: the server answers with its own release, says so once with both
// releases and how to align them, and refuses a tool it does not have with the same fix.

const OLDER = "0.0.1";
const NEWER = "999.0.0";
const notice = (plugin, align, server = RELEASE) => `This session's Prism plugin is release ${plugin}, and your personal Prism server runs release ${server}, which answers this session's tool calls and runs its hooks, while the skills this session loaded are of release ${plugin}. ${align}`;
const updatePlugin = (server = RELEASE) => `To align them, update the Prism plugin of this harness to release ${server} and start a new session: in Claude Code run /plugin marketplace update prism and then /plugin update prism@prism, in Codex run codex plugin marketplace upgrade prism, and in Antigravity update Prism from Settings -> Harnesses or run agy plugin install <path>.`;
const restartAt = (plugin, root) => `To align them, run ${root === null ? `the restart-server command of dist/server/cli.mjs in the Prism plugin of release ${plugin}` : `node "${path.join(root, "dist", "server", "cli.mjs")}" restart-server`}, which restarts your personal Prism server at release ${plugin} once its calls in progress end, and update the Prism plugin of your other harnesses to release ${plugin}.`;
const updateDesktop = (plugin) => `To align them, update the Prism desktop app, which started your personal Prism server, to release ${plugin}.`;

const open = async (discovery, context = {}, fields = {}) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello(context, fields) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};
const call = async (discovery, session, id, name, args) => (await control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } } } })).body.message;

async function served(context, env = {}) {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context), env);
  return { root, discovery };
}

test("§1 §4 a session of an older plugin release is answered by the server and told once, in text and notes, to update its plugin", async (context) => {
  const { root, discovery } = await served(context);
  const session = await open(discovery, { cwd: root, projectDir: root }, { release: OLDER, pluginRoot: null });
  const first = await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root });
  assert.equal(textItems(first).at(-1), notice(OLDER, updatePlugin()));
  assert.equal(first.result.structuredContent.notes.at(-1), notice(OLDER, updatePlugin()));
  assert.deepEqual(first.result.structuredContent.artifacts, ["docs/notes.md"]);
  const second = await call(discovery, session, 2, "list_reviewable_artifacts", { projectRoot: root });
  assert.ok(!textItems(second).some((text) => text.startsWith("This session's Prism plugin is release")), "no later result repeats it");
});

test("§1 §3 a session of a newer or unordered release is told how to restart the server at its release", async (context) => {
  const { root, discovery } = await served(context);
  const pluginRoot = path.join(root, "plugins", "prism");
  const newer = await open(discovery, { cwd: root, projectDir: root }, { release: NEWER, pluginRoot });
  assert.equal(textItems(await call(discovery, newer, 1, "list_reviewable_artifacts", { projectRoot: root })).at(-1), notice(NEWER, restartAt(NEWER, pluginRoot)));
  const unordered = await open(discovery, { cwd: root, projectDir: root }, { release: "dev-build" });
  assert.equal(textItems(await call(discovery, unordered, 1, "list_reviewable_artifacts", { projectRoot: root })).at(-1), notice("dev-build", restartAt("dev-build", null)));
});

test("§3 a newer session under a server that the desktop app started is told to update the desktop app", async (context) => {
  const { root, discovery } = await served(context, { PRISM_STARTED_BY: "desktop" });
  const session = await open(discovery, { cwd: root, projectDir: root }, { release: NEWER, pluginRoot: root });
  assert.equal(textItems(await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root })).at(-1), notice(NEWER, updateDesktop(NEWER)));
});

test("§1 a session of the server's own release gets no notice", async (context) => {
  const { root, discovery } = await served(context);
  const session = await open(discovery, { cwd: root, projectDir: root }, { pluginRoot: root });
  const answer = await call(discovery, session, 1, "list_reviewable_artifacts", { projectRoot: root });
  assert.deepEqual(textItems(answer), ["docs/notes.md"]);
});

test("§4 two releases in one host session's context are each told once", async (context) => {
  const { root, discovery } = await served(context);
  const shared = { cwd: root, projectDir: root, hostSession: "host-session-1" };
  const older = await open(discovery, shared, { release: OLDER });
  const other = await open(discovery, shared, { release: "0.0.2" });
  assert.equal(textItems(await call(discovery, older, 1, "list_reviewable_artifacts", { projectRoot: root })).at(-1), notice(OLDER, updatePlugin()));
  assert.equal(textItems(await call(discovery, other, 1, "list_reviewable_artifacts", { projectRoot: root })).at(-1), notice("0.0.2", updatePlugin()));
  assert.deepEqual(textItems(await call(discovery, older, 2, "list_reviewable_artifacts", { projectRoot: root })), ["docs/notes.md"]);
});

test("§2 a hello whose pluginRoot is of another type opens no session", async (context) => {
  const { discovery } = await served(context);
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello({}, { pluginRoot: 7 }) });
  assert.deepEqual([answer.status, answer.body], [400, { message: "The hello's pluginRoot is of another type." }]);
});

test("§5 the session-start hook of an older session adds the notice as its own line of the added context", async (context) => {
  const { root, discovery } = await served(context);
  const input = JSON.stringify({ session_id: "hook-session-1", cwd: root, hook_event_name: "SessionStart", source: "startup" });
  const answer = await control(discovery, "/control/hooks", { method: "POST", body: { hello: hello({ cwd: root, projectDir: root, hostSession: "hook-session-1" }, { release: OLDER }), hook: "record-session-facts", input } });
  assert.equal(answer.status, 200, answer.raw);
  const added = JSON.parse(answer.body.stdout).hookSpecificOutput.additionalContext.split("\n");
  assert.equal(added.at(-1), notice(OLDER, updatePlugin()));
  const same = await control(discovery, "/control/hooks", { method: "POST", body: { hello: hello({ cwd: root, projectDir: root, hostSession: "hook-session-2" }), hook: "record-session-facts", input: input.replace("hook-session-1", "hook-session-2") } });
  assert.ok(!same.body.stdout.includes("This session's Prism plugin is release"), "a session of the server's release gets no line");
});

test("§1 §2 §4 §5 the relays of another release send their release and plugin folder, and their session is told through both channels", async (context) => {
  const folder = await stateFolder(context);
  const { root } = await project(context);
  await startApp(folder);
  const copy = await pluginCopy(context, NEWER);
  const env = hostEnv(folder, { CLAUDE_PROJECT_DIR: root });
  const host = await relayFrom(context, copy, { cwd: root, env });
  const first = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.equal(textItems(first).at(-1), notice(NEWER, restartAt(NEWER, copy)));
  const hook = await runFrom(copy, { hook: "record-session-facts", input: { session_id: "relay-session-1", cwd: root, hook_event_name: "SessionStart", source: "startup" }, env, cwd: root });
  assert.equal(hook.code, 0, hook.stderr);
  assert.equal(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext.split("\n").at(-1), notice(NEWER, restartAt(NEWER, copy)));
});

test("§6 a call for a tool the server lacks is refused with both releases and how to align them, and runs nothing", async (context) => {
  const { root, discovery } = await served(context);
  const pluginRoot = path.join(root, "plugins", "prism");
  const session = await open(discovery, { cwd: root, projectDir: root }, { release: NEWER, pluginRoot });
  const refused = await call(discovery, session, 1, "summarize_future_work", { projectRoot: root });
  assert.deepEqual(refused.error, {
    code: -32603,
    message: `This session's Prism plugin is release ${NEWER}, and your personal Prism server runs release ${RELEASE}, which has no tool summarize_future_work. ${restartAt(NEWER, pluginRoot)}`,
    data: { code: "tool_unavailable", tool: "summarize_future_work", pluginRelease: NEWER, serverRelease: RELEASE }
  });
  const older = await open(discovery, { cwd: root, projectDir: root }, { release: OLDER });
  assert.equal((await call(discovery, older, 1, "summarize_future_work", {})).error.data.code, "tool_unavailable");
});

test("§6 a call for an unknown tool from a session of the server's release keeps today's answer", async (context) => {
  const { root, discovery } = await served(context);
  const session = await open(discovery, { cwd: root, projectDir: root });
  const refused = await call(discovery, session, 1, "summarize_future_work", {});
  assert.equal(refused.error.code, -32603);
  assert.equal(refused.error.message, "Unknown tool: summarize_future_work");
  assert.notEqual(refused.error.data?.code, "tool_unavailable");
});
