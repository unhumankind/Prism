import assert from "node:assert/strict";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { pause, settled, WAIT_MS } from "./fixtures/wait.mjs";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { answerUserGate, readCoordinationState, updateCoordinationState } from "../../dist/server/workflow/state.mjs";
import { MAX_WAIT_MINUTES } from "../../dist/server/workflow/gate-wait.mjs";
import { waitForGateAnswers } from "../../dist/hooks/wait-for-gate-answers.mjs";
import { Readable } from "node:stream";
import { readdir } from "node:fs/promises";
import { defer, removeLast } from "./fixtures/teardown.mjs";

const SERVER_PATH = fileURLToPath(new URL("../../dist/server/mcp.mjs", import.meta.url));
const INITIATIVE = "reports";

async function project(context) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-gate-wait-")));
  removeLast(context, root);
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism/workflow.md"), "## Paths\n- Plans (scratch): docs/plans/\n");
  await mkdir(path.join(root, "docs/plans/reports"), { recursive: true });
  const created = await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: null, changes: { gateOperations: [
    { op: "ask", kind: "decision", question: "Fresh login or active session?", context: "The run reached a choice that needs the person, for example which behavior to keep.", artifacts: [], options: [{ id: "fresh-login", label: "Require a fresh login", consequence: "The run continues with this choice." }], recommended: { option: "fresh-login", reason: "It keeps the current behavior." } },
    { op: "ask", kind: "visual-review", question: "Review the design.", artifacts: [] },
    { op: "ask", kind: "correctness", question: "Is it correct?", artifacts: [] }
  ] } });
  return { root, gateId: created.openedGates[0].id, gateIds: created.openedGates.map((gate) => gate.id) };
}

function server(context, root, clientName, { version = "2.1.296", environment = {} } = {}) {
  const env = isolatedEnv({ PRISM_REVIEW_APP_DIR: path.join(root, ".app"), PRISM_REVIEW_APP: "off", PRISM_NATIVE_ASSET_MANIFEST: fileURLToPath(new URL("./fixtures/native-manifest-unavailable.json", import.meta.url)), PRISM_GATE_WAIT_HEARTBEAT_MS: "200", PRISM_GATE_WAIT_SETTLE_MS: "600", CLAUDE_PROJECT_DIR: root });
  for (const name of ["MCP_TOOL_TIMEOUT", "PRISM_TOOL_TIMEOUT_MS", "CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS", "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS"]) delete env[name];
  Object.assign(env, environment);
  const child = spawn(process.execPath, [SERVER_PATH], { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
  const messages = [];
  const listeners = new Set();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    messages.push(message);
    for (const listener of listeners) listener();
  });
  defer(context, async () => {
    if (child.exitCode === null) {
      child.stdin.end();
      await new Promise((resolve) => child.once("exit", resolve));
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  // A response is awaited up to the shared ceiling: a busy Windows runner can take seconds to start a server and answer even a call that returns at once.
  const response = (id, timeout = WAIT_MS) => new Promise((resolve, reject) => {
    const check = () => {
      const found = messages.find((message) => message.id === id);
      if (found) {
        listeners.delete(check);
        clearTimeout(timer);
        resolve(found);
      }
    };
    const timer = setTimeout(() => {
      listeners.delete(check);
      reject(new Error(`No response to request ${id}`));
    }, timeout);
    listeners.add(check);
    check();
  });
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: clientName, version } } });
  return { send, response, messages, ready: response(1) };
}

function wait(mcp, id, root, gateId, extra = {}, meta = { progressToken: `wait-${id}` }) {
  mcp.send({ id, method: "tools/call", params: { name: "wait_for_user_gate", arguments: { projectRoot: root, initiative: INITIATIVE, gateId, ...extra }, _meta: meta } });
}

// The ids of the waits, other than those named, that hold a gate in the session's notice record, once there is one: a wait holds its gates from its first read until it ends.
async function waitsHolding(root, gateId, others) {
  const folder = path.join(root, ".app", "person-change-notices");
  const holding = await settled(async () => {
    const files = await readdir(folder).catch(() => []);
    const records = await Promise.all(files.filter((name) => name.endsWith(".json")).map((name) => readFile(path.join(folder, name), "utf8").then(JSON.parse, () => ({}))));
    return records.flatMap((record) => record.waits ?? []).filter((item) => item.gates?.includes(gateId) && !others.includes(item.id)).map((item) => item.id);
  }, (ids) => ids.length > 0, { every: 20 });
  if (!holding.length) throw new Error(`No wait held ${gateId} within ${WAIT_MS} ms.`);
  return holding;
}

// A Stop hook takes its session's recorded wait from the folder before it reads the gates, so an empty folder marks every started hook as waiting.
const hooksWaiting = async (directory) => assert.deepEqual(await settled(() => readdir(directory), [], { every: 20 }), [], "each Stop hook took its recorded wait");

test("returns the browser answer and sends progress while it waits", async (context) => {
  const { root, gateId } = await project(context);
  const mcp = server(context, root, "claude-code");
  await mcp.ready;
  wait(mcp, 2, root, gateId);
  // The heartbeat is 200 ms, but a busy Windows runner can take far longer to reach the first one, so the test waits for two beats rather than for a fixed time.
  const beats = () => mcp.messages.filter((message) => message.method === "notifications/progress" && message.params.progressToken === "wait-2").length;
  await settled(beats, (count) => count >= 2);
  assert.ok(beats() >= 2, `the wait sent ${beats()} progress notifications`);
  assert.equal(mcp.messages.some((message) => message.id === 2), false);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateId, choice: "fresh-login", note: "Downloads are sensitive." });
  const answered = await mcp.response(2);
  assert.equal(answered.result.structuredContent.status, "answered");
  assert.equal(answered.result.structuredContent.answered[0].answer.choice, "fresh-login");
  assert.match(answered.result.content[0].text, /Answer: Require a fresh login\. Note: Downloads are sensitive\./);
});

test("ends when the gate is resolved, missing, timed out, or cancelled", async (context) => {
  const { root, gateId } = await project(context);
  const mcp = server(context, root, "claude-code");
  await mcp.ready;
  wait(mcp, 2, root, "gate-000000000000");
  assert.equal((await mcp.response(2)).result.structuredContent.status, "unknown_gate");
  wait(mcp, 3, root, gateId, { maxWaitMinutes: 0.005 });
  assert.equal((await mcp.response(3)).result.structuredContent.status, "timeout");
  // Each wait is resolved or cancelled only once its first read holds the gate: a wait whose first read finds the gate gone reports it unknown, however late the server reads.
  wait(mcp, 4, root, gateId, {}, undefined);
  const [cancelled] = await waitsHolding(root, gateId, []);
  mcp.send({ method: "notifications/cancelled", params: { requestId: 4, reason: "user pressed Esc" } });
  wait(mcp, 5, root, gateId);
  await waitsHolding(root, gateId, [cancelled]);
  const { revision } = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: revision, changes: { gateOperations: [{ op: "resolve", id: gateId, reason: "Answered in the conversation." }] } });
  assert.equal((await mcp.response(5)).result.structuredContent.status, "resolved");
  await pause(1200, "the other wait must not answer, and a response that does not come leaves nothing to wait for");
  assert.equal(mcp.messages.some((message) => message.id === 4), false);
});

test("returns at once on hosts that cannot wait in the background", async (context) => {
  const { root, gateId } = await project(context);
  const mcp = server(context, root, "codex-mcp-client");
  await mcp.ready;
  wait(mcp, 2, root, gateId);
  const response = await mcp.response(2);
  assert.deepEqual([response.result.structuredContent.status, response.result.structuredContent.client], ["unsupported_host", "codex-mcp-client"]);
});

test("returns at once when the host would cancel the wait before backgrounding it", async (context) => {
  const { root, gateId } = await project(context);
  for (const [options, reason] of [
    [{ environment: { MCP_TOOL_TIMEOUT: "60000" } }, /MCP_TOOL_TIMEOUT \(60000 ms\) ends the call before Claude Code moves it to the background \(120000 ms\)/],
    [{ environment: { MCP_TOOL_TIMEOUT: "60000", CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "30000" } }, null],
    [{ environment: { MCP_TOOL_TIMEOUT: "60000", PRISM_TOOL_TIMEOUT_MS: "100000000" } }, null],
    [{ environment: { PRISM_TOOL_TIMEOUT_MS: "60000" } }, /The prism-review server timeout \(60000 ms\) ends the call before Claude Code moves it to the background/],
    [{ environment: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" } }, /disabled/],
    [{ version: "2.1.100" }, /predates background tool calls/]
  ]) {
    const mcp = server(context, root, "claude-code", options);
    await mcp.ready;
    wait(mcp, 2, root, gateId, reason ? {} : { maxWaitMinutes: 0.005 });
    const response = await mcp.response(2);
    if (reason) {
      assert.equal(response.result.structuredContent.status, "unsupported_host", JSON.stringify(options));
      assert.match(response.result.structuredContent.reason, reason);
    } else {
      assert.equal(response.result.structuredContent.status, "timeout", JSON.stringify(options));
    }
  }
});

// CLI tool waits defer by default unless --wait sets prism/cliWait=block, so shell commands never hang on long human gates.
test("CLI gate waits defer by default on Claude Code and Codex, honor --no-wait, and block only when --wait is requested", async (context) => {
  const { root, gateId } = await project(context);

  const claudeCli = server(context, root, "Claude Code (prism-cli)", { environment: { MCP_TOOL_TIMEOUT: "1000" } });
  await claudeCli.ready;
  wait(claudeCli, 2, root, gateId, {}, { "prism/cli": true, "prism/cliSessionId": "claude-cli-session" });
  assert.equal((await claudeCli.response(2)).result.structuredContent.status, "deferred");

  wait(claudeCli, 3, root, gateId, { maxWaitMinutes: 0.005 }, { "prism/cli": true });
  const unsupported = (await claudeCli.response(3)).result.structuredContent;
  assert.equal(unsupported.status, "unsupported_host");
  assert.match(unsupported.reason, /MCP wait_for_user_gate/);

  wait(claudeCli, 4, root, gateId, { maxWaitMinutes: 0.005 }, { "prism/cli": true, "prism/cliWait": "block" });
  assert.equal((await claudeCli.response(4)).result.structuredContent.status, "timeout");

  wait(claudeCli, 5, root, gateId, { maxWaitMinutes: 0.005 }, { "prism/cli": true, "prism/cliWait": "defer" });
  const deferred = (await claudeCli.response(5)).result.structuredContent;
  assert.equal(deferred.status, "unsupported_host");
  assert.match(deferred.reason, /--no-wait/);

  const codexCli = server(context, root, "Codex (prism-cli)");
  await codexCli.ready;
  wait(codexCli, 6, root, gateId, {}, { "prism/cli": true, "prism/cliSessionId": "codex-cli-session" });
  assert.equal((await codexCli.response(6)).result.structuredContent.status, "deferred");

  wait(codexCli, 7, root, gateId, { maxWaitMinutes: 0.005 }, { "prism/cli": true, "prism/cliWait": "block" });
  assert.equal((await codexCli.response(7)).result.structuredContent.status, "timeout");
});

test("waits on several gates and collects answers given in one visit", async (context) => {
  const { root, gateIds } = await project(context);
  // The second answer must land within the settle time after the wait sees the first; three seconds holds that on a busy runner.
  const mcp = server(context, root, "claude-code", { environment: { PRISM_GATE_WAIT_SETTLE_MS: "3000" } });
  await mcp.ready;
  mcp.send({ id: 2, method: "tools/call", params: { name: "wait_for_user_gate", arguments: { projectRoot: root, initiative: INITIATIVE, gateIds } } });
  await waitsHolding(root, gateIds[0], []);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateIds[0], choice: "fresh-login" });
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateIds[1], choice: "approve" });
  const response = await mcp.response(2);
  const value = response.result.structuredContent;
  assert.equal(value.status, "answered");
  assert.deepEqual(value.answered.map((gate) => gate.id), gateIds.slice(0, 2));
  assert.deepEqual(value.waiting, [gateIds[2]]);
  assert.match(response.result.content[0].text, new RegExp(`Still waiting on: ${gateIds[2]}\\.`));
  mcp.send({ id: 3, method: "tools/call", params: { name: "wait_for_user_gate", arguments: { projectRoot: root, initiative: INITIATIVE } } });
  assert.match((await mcp.response(3)).error.message, /Pass the recorded gate ids in gateIds/);
});

test("on Codex, defers the wait to the Stop hook of the same session, which continues the turn with the answer", async (context) => {
  const { root, gateIds } = await project(context);
  const directory = path.join(root, ".app", "gate-waits");
  const stop = (sessionId) => waitForGateAnswers({ input: Readable.from([JSON.stringify({ hook_event_name: "Stop", session_id: sessionId, turn_id: "turn-1", stop_hook_active: false })]), directory, pollMs: 20, settleMs: 0 });
  const mcp = server(context, root, "codex-mcp-client");
  await mcp.ready;
  wait(mcp, 2, root, undefined, { gateIds: gateIds.slice(0, 2) }, { sessionId: "codex-session-1", threadId: "thread-1" });
  const deferred = await mcp.response(2);
  assert.deepEqual([deferred.result.structuredContent.status, deferred.result.structuredContent.maxWaitMinutes], ["deferred", 55]);
  assert.match(deferred.result.content[0].text, /end your turn now/);
  assert.equal((await readdir(directory)).length, 1);
  assert.equal(await stop("another-session"), null);
  const waiting = stop("codex-session-1");
  await hooksWaiting(directory);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateIds[0], choice: "fresh-login" });
  const output = await waiting;
  assert.equal(output.decision, "block");
  assert.match(output.reason, /Answer: Require a fresh login\./);
  assert.match(output.reason, new RegExp(`Still waiting on: ${gateIds[1]}\\.`));
  assert.deepEqual(await readdir(directory), []);
  assert.equal(await stop("codex-session-1"), null);
  wait(mcp, 3, root, gateIds[0], {}, { sessionId: "codex-session-1" });
  assert.equal((await mcp.response(3)).result.structuredContent.status, "answered");
  assert.deepEqual(await readdir(directory), []);
});

test("on Codex, a sub-agent's deferred wait keeps the orchestrator's, and each agent's stop hook continues it with its own answer", async (context) => {
  const { root, gateIds } = await project(context);
  const directory = path.join(root, ".app", "gate-waits");
  const hook = (input) => waitForGateAnswers({ input: Readable.from([JSON.stringify({ session_id: "codex-session-3", turn_id: "turn-1", stop_hook_active: false, ...input })]), directory, pollMs: 20, settleMs: 0 });
  // Codex names the calling thread in each call's turn metadata; a sub-agent shares the root session and names its parent thread.
  const turn = (thread, parent) => ({ sessionId: "codex-session-3", threadId: thread, "x-codex-turn-metadata": { session_id: "codex-session-3", thread_id: thread, ...(parent ? { parent_thread_id: parent, thread_source: "subagent" } : { thread_source: "user" }) } });
  const mcp = server(context, root, "codex-mcp-client");
  await mcp.ready;
  wait(mcp, 2, root, gateIds[0], {}, turn("codex-session-3"));
  assert.equal((await mcp.response(2)).result.structuredContent.status, "deferred");
  wait(mcp, 3, root, gateIds[1], {}, turn("019a-child", "codex-session-3"));
  assert.equal((await mcp.response(3)).result.structuredContent.status, "deferred");
  assert.equal((await readdir(directory)).length, 2);
  // Codex runs SubagentStop, naming the sub-agent's thread as agent_id, when a sub-agent's turn ends, and Stop when the root's does.
  const child = hook({ hook_event_name: "SubagentStop", agent_id: "019a-child", agent_type: "default" });
  const orchestrator = hook({ hook_event_name: "Stop" });
  await hooksWaiting(directory);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateIds[1], choice: "approve" });
  const childOutput = await child;
  assert.equal(childOutput.decision, "block");
  assert.match(childOutput.reason, new RegExp(gateIds[1]));
  assert.doesNotMatch(childOutput.reason, new RegExp(gateIds[0]));
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateIds[0], choice: "fresh-login" });
  const orchestratorOutput = await orchestrator;
  assert.equal(orchestratorOutput.decision, "block");
  assert.match(orchestratorOutput.reason, /Answer: Require a fresh login\./);
  assert.doesNotMatch(orchestratorOutput.reason, new RegExp(gateIds[1]));
  assert.deepEqual(await readdir(directory), []);
});

test("the Stop hook lets the turn stop when the gate is resolved without a browser answer", async (context) => {
  const { root, gateId } = await project(context);
  const directory = path.join(root, ".app", "gate-waits");
  const mcp = server(context, root, "codex-mcp-client");
  await mcp.ready;
  wait(mcp, 2, root, gateId, {}, { sessionId: "codex-session-2" });
  assert.equal((await mcp.response(2)).result.structuredContent.status, "deferred");
  const waiting = waitForGateAnswers({ input: Readable.from([JSON.stringify({ hook_event_name: "Stop", session_id: "codex-session-2" })]), directory, pollMs: 20 });
  await hooksWaiting(directory);
  const { revision } = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: revision, changes: { gateOperations: [{ op: "resolve", id: gateId, reason: "Answered in the conversation." }] } });
  assert.equal(await waiting, null);
});
