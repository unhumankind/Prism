import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { settled, WAIT_MS } from "./fixtures/wait.mjs";
import {
  formatAntigravityOutput,
  isAntigravityHookInput,
  normalizeHookInput
} from "../../dist/server/hook-relay.mjs";
import { harnessSandbox } from "../../dist/server/session/harness-sandbox.mjs";
import {
  createLaunchFolder,
  newLaunchId,
  writeLaunchRecord
} from "../../dist/server/session/launch-records.mjs";
import { reviewAppReach } from "../../dist/server/session/review-app-reach.mjs";
import { rememberAskedGates, noticeDirectory } from "../../dist/server/workflow/change-notices.mjs";
import { readGateAsker } from "../../dist/server/workflow/gate-askers.mjs";
import { sessionHolder } from "../../dist/server/workflow/slice-claims.mjs";
import { answerUserGate, readCoordinationState, updateCoordinationState } from "../../dist/server/workflow/state.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVER_PATH = path.join(ROOT, "dist/server/mcp.mjs");
const RUN_HOOKS = path.join(ROOT, "dist/hooks/run-hooks.mjs");
const ROLE_HOOK = path.join(ROOT, "dist/hooks/keep-orchestrator-role.mjs");
const QUESTIONS_HOOK = path.join(ROOT, "dist/hooks/keep-questions-in-gates.mjs");
const DELIVER_HOOK = path.join(ROOT, "dist/hooks/deliver-gate-answers.mjs");
const RUN_CHECK_HOOK = path.join(ROOT, "dist/hooks/keep-runs-to-a-result.mjs");
const INITIATIVE = "reports";

async function createProject(context) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-agy-hooks-")));
  removeLast(context, root);
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism/workflow.md"), "## Paths\n- Plans (scratch): docs/plans/\n");
  await mkdir(path.join(root, "docs/plans/reports"), { recursive: true });
  const appDir = path.join(root, ".app");
  await mkdir(appDir, { recursive: true });
  return { root, appDir };
}

function runHookProcess(script, args, payload, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: ROOT,
      env: isolatedEnv({ PRISM_REVIEW_APP: "off", ...env }),
      stdio: ["pipe", "pipe", "pipe"]
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8")
      });
    });
    child.stdin.end(typeof payload === "string" ? payload : JSON.stringify(payload));
  });
}

function startMcpServer(context, root, appDir, clientName, extraEnv = {}) {
  const env = isolatedEnv({
    PRISM_REVIEW_APP_DIR: appDir,
    PRISM_REVIEW_APP: "off",
    PRISM_NATIVE_ASSET_MANIFEST: fileURLToPath(new URL("./fixtures/native-manifest-unavailable.json", import.meta.url)),
    PRISM_GATE_WAIT_HEARTBEAT_MS: "200",
    PRISM_GATE_WAIT_SETTLE_MS: "400",
    CLAUDE_PROJECT_DIR: root,
    ...extraEnv
  });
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
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: clientName, version: "2.0.0" } } });
  return { send, response, messages, ready: response(1) };
}

test("normalizes Antigravity camelCase payloads and leaves non-Antigravity payloads intact", () => {
  const claudePayload = { hook_event_name: "PreToolUse", session_id: "claude-1", tool_name: "Skill", tool_input: { skill: "prism:design" } };
  assert.equal(isAntigravityHookInput(claudePayload), false);
  assert.strictEqual(normalizeHookInput(claudePayload), claudePayload);

  // Explicit invocationNum === 0 maps PreInvocation -> UserPromptSubmit with invocation_num = 0.
  const firstInvocation = normalizeHookInput({
    hookEventName: "PreInvocation",
    invocationNum: 0,
    conversationId: "conv-1",
    workspacePaths: ["/tmp/project"],
    lastUserInput: "/orchestrate reports",
    modelName: "gemini-2.5-pro",
    transcriptPath: "/tmp/transcript.jsonl"
  });
  assert.equal(firstInvocation.antigravity, true);
  assert.equal(firstInvocation.hook_event_name, "UserPromptSubmit");
  assert.equal(firstInvocation.invocation_num, 0);
  assert.equal(firstInvocation.session_id, "conv-1");
  assert.equal(firstInvocation.cwd, "/tmp/project");
  assert.equal(firstInvocation.prompt, "/orchestrate reports");
  assert.equal(firstInvocation.model, "gemini-2.5-pro");
  assert.equal(firstInvocation.transcript_path, "/tmp/transcript.jsonl");

  // Omitted, null, string "0", negative, or > 0 invocationNum stay PreInvocation (never turn-start).
  for (const rawNum of [undefined, null, "0", -1, 1, 2]) {
    const payload = {
      hookEventName: "PreInvocation",
      ...(rawNum === undefined ? {} : { invocationNum: rawNum }),
      conversationId: "conv-1",
      workspacePaths: ["/tmp/project"]
    };
    const nonTurnStart = normalizeHookInput(payload);
    assert.equal(nonTurnStart.hook_event_name, "PreInvocation", `invocationNum=${String(rawNum)} must stay PreInvocation`);
    assert.equal(nonTurnStart.invocation_num, typeof rawNum === "number" ? rawNum : null);
  }

  // SessionStart defaults source to startup when omitted.
  const start = normalizeHookInput({ hookEventName: "SessionStart", conversationId: "conv-1", workspacePaths: ["/tmp/project"] });
  assert.equal(start.source, "startup");

  // PreToolUse maps toolCall and Stop maps continuationActive.
  const toolUse = normalizeHookInput({
    hookEventName: "PreToolUse",
    conversationId: "conv-1",
    toolCall: { id: "tc-1", name: "ask_question", args: { questions: [] } }
  });
  assert.equal(toolUse.tool_name, "ask_question");
  assert.deepEqual(toolUse.tool_input, { questions: [] });
  assert.equal(toolUse.tool_use_id, "tc-1");

  const stop = normalizeHookInput({ hookEventName: "Stop", conversationId: "conv-1", continuationActive: true, fullyIdle: false });
  assert.equal(stop.stop_hook_active, true);
  assert.equal(stop.fullyIdle, false);
});

test("formats strict Antigravity protojson output with zero unknown keys", () => {
  const startOut = JSON.parse(formatAntigravityOutput("SessionStart", JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Hello Prism" } })));
  assert.deepEqual(startOut, { injectSteps: [{ systemMessage: { systemMessage: "Hello Prism" } }] });
  assert.deepEqual(JSON.parse(formatAntigravityOutput("SessionStart", "")), {});

  const preInvOut = JSON.parse(formatAntigravityOutput("PreInvocation", JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Gate answer" } })));
  assert.deepEqual(preInvOut, { injectSteps: [{ systemMessage: { systemMessage: "Gate answer" } }] });
  assert.deepEqual(JSON.parse(formatAntigravityOutput("PreInvocation", "")), {});

  const allowOut = JSON.parse(formatAntigravityOutput("PreToolUse", ""));
  assert.deepEqual(allowOut, { decision: "allow" });
  const denyOut = JSON.parse(formatAntigravityOutput("PreToolUse", JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "Denied" } })));
  assert.deepEqual(denyOut, { decision: "deny", reason: "Denied" });

  assert.deepEqual(JSON.parse(formatAntigravityOutput("PostToolUse", JSON.stringify({ extra: 1 }))), {});

  const continueOut = JSON.parse(formatAntigravityOutput("Stop", JSON.stringify({ decision: "block", reason: "Keep going" })));
  assert.deepEqual(continueOut, { decision: "continue", reason: "Keep going" });
  assert.deepEqual(JSON.parse(formatAntigravityOutput("Stop", "")), {});
});

test("keep-orchestrator-role tracks /orchestrate, enforces lookup_skill and lookup_skills, and ignores mid-turn invocations", async (context) => {
  const { root, appDir } = await createProject(context);
  const convId = "conv-role-1";
  // Leave PLUGIN_DATA unset to exercise the reviewAppDirectory fallback.
  const env = { PRISM_REVIEW_APP_DIR: appDir };

  // Start orchestrating via /orchestrate when invocationNum is 0.
  const startTurn = await runHookProcess(
    RUN_HOOKS,
    ["keep-orchestrator-role"],
    { hookEventName: "PreInvocation", invocationNum: 0, conversationId: convId, workspacePaths: [root], lastUserInput: "/orchestrate reports" },
    env
  );
  assert.equal(startTurn.code, 0);
  assert.deepEqual(JSON.parse(startTurn.stdout), {});

  // Mid-turn invocationNum=1 with /implement must not reset orchestrator state.
  const midTurn = await runHookProcess(
    RUN_HOOKS,
    ["keep-orchestrator-role"],
    { hookEventName: "PreInvocation", invocationNum: 1, conversationId: convId, workspacePaths: [root], lastUserInput: "/implement" },
    env
  );
  assert.equal(midTurn.code, 0);
  assert.deepEqual(JSON.parse(midTurn.stdout), {});

  // lookup_skill for a Prism child skill is denied.
  const deniedSingle = await runHookProcess(
    ROLE_HOOK,
    [],
    { hookEventName: "PreToolUse", conversationId: convId, workspacePaths: [root], toolCall: { id: "t1", name: "lookup_skill", args: { skill_name: "design" } } },
    env
  );
  assert.equal(deniedSingle.code, 0);
  const deniedSingleJson = JSON.parse(deniedSingle.stdout);
  assert.deepEqual(Object.keys(deniedSingleJson).sort(), ["decision", "reason"]);
  assert.equal(deniedSingleJson.decision, "deny");
  assert.match(deniedSingleJson.reason, /never runs design itself/);

  // lookup_skills containing a child skill alongside a local skill is denied.
  const deniedBatch = await runHookProcess(
    ROLE_HOOK,
    [],
    { hookEventName: "PreToolUse", conversationId: convId, workspacePaths: [root], toolCall: { id: "t2", name: "lookup_skills", args: { skill_names: ["project-helper", "prism:implement"] } } },
    env
  );
  assert.equal(deniedBatch.code, 0);
  assert.equal(JSON.parse(deniedBatch.stdout).decision, "deny");

  // Unrelated local skills are allowed even while orchestrating.
  const allowedLocal = await runHookProcess(
    ROLE_HOOK,
    [],
    { hookEventName: "PreToolUse", conversationId: convId, workspacePaths: [root], toolCall: { id: "t3", name: "lookup_skill", args: { skill_name: "my-local-skill" } } },
    env
  );
  assert.equal(allowedLocal.code, 0);
  assert.deepEqual(JSON.parse(allowedLocal.stdout), { decision: "allow" });
});

test("keep-questions-in-gates denies ask_question while the Antigravity session holds an open gate", async (context) => {
  const { root, appDir } = await createProject(context);
  const convId = "conv-ask-1";
  const created = await updateCoordinationState({
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: null,
    changes: {
      gateOperations: [{ op: "ask", kind: "decision", question: "Keep cache enabled?", context: "Need decision.", artifacts: [], options: [{ id: "yes", label: "Yes", consequence: "Keeps cache." }], recommended: { option: "yes", reason: "Default." } }]
    }
  });
  const gateId = created.openedGates[0].id;
  await rememberAskedGates({
    projectRoot: root,
    initiative: INITIATIVE,
    gateIds: [gateId],
    session: sessionHolder({ CLAUDE_CODE_SESSION_ID: convId }),
    directory: noticeDirectory({ PRISM_REVIEW_APP_DIR: appDir })
  });

  const denied = await runHookProcess(
    QUESTIONS_HOOK,
    [],
    {
      hookEventName: "PreToolUse",
      conversationId: convId,
      workspacePaths: [root],
      toolCall: { id: "q1", name: "ask_question", args: { questions: [{ question: "Keep cache enabled?" }] } }
    },
    { PRISM_REVIEW_APP_DIR: appDir }
  );
  assert.equal(denied.code, 0);
  const parsed = JSON.parse(denied.stdout);
  assert.deepEqual(Object.keys(parsed).sort(), ["decision", "reason"]);
  assert.equal(parsed.decision, "deny");
  assert.match(parsed.reason, new RegExp(gateId));

  // Without an open gate for another conversation, ask_question is allowed.
  const allowed = await runHookProcess(
    QUESTIONS_HOOK,
    [],
    {
      hookEventName: "PreToolUse",
      conversationId: "conv-other",
      workspacePaths: [root],
      toolCall: { id: "q2", name: "ask_question", args: { questions: [{ question: "Other?" }] } }
    },
    { PRISM_REVIEW_APP_DIR: appDir }
  );
  assert.equal(allowed.code, 0);
  assert.deepEqual(JSON.parse(allowed.stdout), { decision: "allow" });
});

test("deliver-gate-answers skips mid-turn PreInvocation and delivers on invocationNum 0 and SessionStart with Antigravity taker", async (context) => {
  const { root, appDir } = await createProject(context);
  const convId = "conv-deliver-1";
  const created = await updateCoordinationState({
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: null,
    changes: {
      gateOperations: [{ op: "ask", kind: "decision", question: "Use polling or events?", context: "Delivery choice.", artifacts: [], options: [{ id: "events", label: "Events", consequence: "Uses events." }], recommended: { option: "events", reason: "Lower latency." } }]
    }
  });
  const gateId = created.openedGates[0].id;
  await rememberAskedGates({
    projectRoot: root,
    initiative: INITIATIVE,
    gateIds: [gateId],
    session: sessionHolder({ CLAUDE_CODE_SESSION_ID: convId }),
    directory: noticeDirectory({ PRISM_REVIEW_APP_DIR: appDir })
  });
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateId, choice: "events", note: "Use reactive wakeup." });

  // Omitted or non-zero invocationNum must emit {} and NOT consume the gate.
  for (const rawNum of [undefined, null, "0", -1, 1]) {
    const midTurn = await runHookProcess(
      DELIVER_HOOK,
      [],
      { hookEventName: "PreInvocation", ...(rawNum === undefined ? {} : { invocationNum: rawNum }), conversationId: convId, workspacePaths: [root], lastUserInput: "continue" },
      { PRISM_REVIEW_APP_DIR: appDir }
    );
    assert.equal(midTurn.code, 0);
    assert.deepEqual(JSON.parse(midTurn.stdout), {});
  }

  // Explicit invocationNum === 0 on PreInvocation delivers via injectSteps and records Antigravity as taker.
  const turnStart = await runHookProcess(
    DELIVER_HOOK,
    [],
    { hookEventName: "PreInvocation", invocationNum: 0, conversationId: convId, workspacePaths: [root], lastUserInput: "proceed" },
    { PRISM_REVIEW_APP_DIR: appDir }
  );
  assert.equal(turnStart.code, 0);
  const delivered = JSON.parse(turnStart.stdout);
  assert.deepEqual(Object.keys(delivered), ["injectSteps"]);
  assert.match(delivered.injectSteps[0].systemMessage.systemMessage, /Use reactive wakeup/);

  const asker = await readGateAsker(root, { initiative: INITIATIVE, gate: gateId });
  assert.equal(asker.taken?.harness, "Antigravity");
  assert.equal(asker.taken?.via, "hook");

  // SessionStart catch-up for an unanswered gate on Antigravity sees own open gate for the conversation.
  const { revision } = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  const second = await updateCoordinationState({
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: revision,
    changes: {
      gateOperations: [{ op: "ask", kind: "decision", question: "Second question?", context: "Need answer.", artifacts: [], options: [{ id: "opt", label: "Opt", consequence: "Takes opt." }], recommended: { option: "opt", reason: "Default." } }]
    }
  });
  const gate2 = second.openedGates[0].id;
  await rememberAskedGates({
    projectRoot: root,
    initiative: INITIATIVE,
    gateIds: [gate2],
    session: sessionHolder({ CLAUDE_CODE_SESSION_ID: "conv-deliver-2" }),
    directory: noticeDirectory({ PRISM_REVIEW_APP_DIR: appDir })
  });
  const resumed = await runHookProcess(
    DELIVER_HOOK,
    [],
    { hookEventName: "SessionStart", conversationId: "conv-deliver-2", workspacePaths: [root] },
    { PRISM_REVIEW_APP_DIR: appDir }
  );
  assert.equal(resumed.code, 0);
  const resumedJson = JSON.parse(resumed.stdout);
  assert.deepEqual(Object.keys(resumedJson), ["injectSteps"]);
  assert.match(resumedJson.injectSteps[0].systemMessage.systemMessage, new RegExp(gate2));
});

test("keep-runs-to-a-result supports Antigravity Stop contract including fullyIdle and terminationReason", async (context) => {
  const { root, appDir } = await createProject(context);
  const env = { PRISM_REVIEW_APP_DIR: appDir };
  const launchId = newLaunchId();
  const folder = await createLaunchFolder(env, launchId);
  const convId = "conv-stop-1";
  await writeLaunchRecord(folder, {
    id: launchId,
    host: "antigravity",
    checkout: root,
    initiative: INITIATIVE,
    subject: { initiative: INITIATIVE, migrationRun: null },
    access: "full",
    hostSessionId: convId,
    coordinator: { model: null, effort: null },
    pid: process.pid,
    startedAt: new Date(Date.now() - 1000).toISOString(),
    runs: [{ token: "run-1", pid: process.pid, startedAt: new Date(Date.now() - 1000).toISOString(), trigger: "initial" }]
  });
  const hookEnv = { ...env, PRISM_LAUNCH: launchId };

  // Clean NO_TOOL_CALL while idle emits continue + reason.
  const keepGoing = await runHookProcess(
    RUN_CHECK_HOOK,
    [],
    { hookEventName: "Stop", conversationId: convId, workspacePaths: [root], continuationActive: false, fullyIdle: true, terminationReason: "NO_TOOL_CALL" },
    hookEnv
  );
  assert.equal(keepGoing.code, 0);
  const keepGoingJson = JSON.parse(keepGoing.stdout);
  assert.deepEqual(Object.keys(keepGoingJson).sort(), ["decision", "reason"]);
  assert.equal(keepGoingJson.decision, "continue");

  // Background task still running (fullyIdle: false), terminal terminationReason, and continuationActive: true allow stop ({}).
  for (const stopExtra of [
    { fullyIdle: false, continuationActive: false, terminationReason: "NO_TOOL_CALL" },
    { fullyIdle: true, continuationActive: false, terminationReason: "ERROR" },
    { fullyIdle: true, continuationActive: false, terminationReason: "USER_CANCELED" },
    { fullyIdle: true, continuationActive: true, terminationReason: "NO_TOOL_CALL" }
  ]) {
    const allowed = await runHookProcess(
      RUN_CHECK_HOOK,
      [],
      { hookEventName: "Stop", conversationId: convId, workspacePaths: [root], ...stopExtra },
      hookEnv
    );
    assert.equal(allowed.code, 0);
    assert.deepEqual(JSON.parse(allowed.stdout), {});
  }
});

test("reviewAppReach detects antigravity-remote markers without misclassifying launched sessions or generic DEVBOX/DEBOX shells", () => {
  for (const unknownEnv of [
    { ANTIGRAVITY_APP_DATA_DIR: "/opt/antigravity" },
    { DEBOX: "1" },
    { DEVBOX: "1" }
  ]) {
    assert.deepEqual(reviewAppReach(unknownEnv), { reachable: "unknown", source: "none" }, JSON.stringify(unknownEnv));
  }
  for (const launchedEnv of [
    { PRISM_LAUNCH: "launch-0123456789abcdef", DEVBOX: "1" },
    { PRISM_LAUNCH: "launch-0123456789abcdef", ANTIGRAVITY_APP_DATA_DIR: "/opt/antigravity", DEVBOX: "1" },
    { PRISM_LAUNCH: "launch-0123456789abcdef", JULES_SESSION_ID: "remote-123" }
  ]) {
    assert.deepEqual(reviewAppReach(launchedEnv), { reachable: "reachable", source: "launched" }, JSON.stringify(launchedEnv));
  }
  for (const remoteEnv of [
    { ANTIGRAVITY_REMOTE: "true" },
    { JETSKI_REMOTE_AGENT: "1" },
    { ANTIGRAVITY_APP_DATA_DIR: "/opt/antigravity", DEBOX: "1" },
    { ANTIGRAVITY_APP_DATA_DIR: "/opt/antigravity", DEVBOX: "1" },
    { JULES_SESSION_ID: "remote-123" },
    { ANTIGRAVITY_CONVERSATION_ID: "v1/default/jetski_remote_agents_3p/abc" }
  ]) {
    assert.deepEqual(reviewAppReach(remoteEnv), { reachable: "unreachable", source: "antigravity-remote" }, JSON.stringify(remoteEnv));
  }
});

test("harnessSandbox fails closed to unknown for Antigravity unless PRISM_HARNESS_SANDBOX overrides", async (context) => {
  const { root } = await createProject(context);
  assert.deepEqual(await harnessSandbox({ root, facts: { host: "antigravity", name: "Antigravity" }, env: {} }), {
    state: "unknown",
    harness: "Antigravity",
    source: "none",
    inherited: false
  });
  assert.deepEqual(await harnessSandbox({ root, facts: { host: "antigravity", name: "Antigravity" }, env: { PRISM_HARNESS_SANDBOX: "none" } }), {
    state: "none",
    harness: "Antigravity",
    source: "environment",
    inherited: false
  });
});

test("wait_for_user_gate supports backgrounded waits for Antigravity when PRISM_TOOL_TIMEOUT_MS >= 60000", async (context) => {
  const { root, appDir } = await createProject(context);
  const created = await updateCoordinationState({
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: null,
    changes: {
      gateOperations: [{ op: "ask", kind: "decision", question: "Proceed with release?", context: "Need decision.", artifacts: [], options: [{ id: "go", label: "Go", consequence: "Ships release." }], recommended: { option: "go", reason: "Tests passed." } }]
    }
  });
  const gateId = created.openedGates[0].id;

  // Missing or short PRISM_TOOL_TIMEOUT_MS refuses immediately as unsupported_host.
  const shortWait = startMcpServer(context, root, appDir, "antigravity", { PRISM_TOOL_TIMEOUT_MS: "30000" });
  await shortWait.ready;
  shortWait.send({ id: 2, method: "tools/call", params: { name: "wait_for_user_gate", arguments: { projectRoot: root, initiative: INITIATIVE, gateId } } });
  const shortReply = await shortWait.response(2);
  assert.equal(shortReply.result.structuredContent.status, "unsupported_host");
  assert.match(shortReply.result.structuredContent.reason, /PRISM_TOOL_TIMEOUT_MS >= 60000/);

  // PRISM_TOOL_TIMEOUT_MS=3600000 blocks and returns the browser answer once given.
  const bgWait = startMcpServer(context, root, appDir, "antigravity", { PRISM_TOOL_TIMEOUT_MS: "3600000" });
  await bgWait.ready;
  bgWait.send({ id: 2, method: "tools/call", params: { name: "wait_for_user_gate", arguments: { projectRoot: root, initiative: INITIATIVE, gateId }, _meta: { progressToken: "agy-wait-2" } } });
  const beats = () => bgWait.messages.filter((m) => m.method === "notifications/progress" && m.params?.progressToken === "agy-wait-2").length;
  await settled(beats, (count) => count >= 2);
  await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id: gateId, choice: "go", note: "Approved in review app." });
  const answered = await bgWait.response(2);
  assert.equal(answered.result.structuredContent.status, "answered");
  assert.equal(answered.result.structuredContent.answered[0].answer.choice, "go");
});

test("offer-prism emits SessionStart injectSteps cleanly for Antigravity", async (context) => {
  const { root, appDir } = await createProject(context);
  const start = await runHookProcess(
    RUN_HOOKS,
    ["offer-prism"],
    { hookEventName: "SessionStart", conversationId: "conv-offer-1", workspacePaths: [root] },
    { PRISM_REVIEW_APP_DIR: appDir }
  );
  assert.equal(start.code, 0);
  const json = JSON.parse(start.stdout);
  assert.deepEqual(Object.keys(json), ["injectSteps"]);
  assert.match(json.injectSteps[0].systemMessage.systemMessage, /Prism is set up in this project/);
});
