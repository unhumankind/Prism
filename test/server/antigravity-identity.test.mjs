import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { plannedSlices, slicePlan } from "./fixtures/components.mjs";
import { BILLING, INITIATIVE, billingDiscovery, command, commitAll, discoveryProject, setAutonomy, write } from "./fixtures/test-commands.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { readAskerSessions } from "../../dist/server/session/asker-sessions.mjs";
import { readAgentModel } from "../../dist/server/session/agent-models.mjs";
import { agreedHarness, harnessLabel, isHarness } from "../../dist/server/session/agent-harnesses.mjs";
import {
  antigravityCallDigest,
  ANTIGRAVITY_TICKET_TTL_MS,
  callAgent,
  callAgentRole,
  canonicalJson,
  claimAntigravityCallTicket,
  extractSpawnedSubagentIdsFromTranscript,
  issueAntigravityCallTicket,
  MAIN_AGENT,
  recordAntigravityLink,
  resolveAntigravityRoot,
  resolvePendingAntigravitySpawn,
  unwrapAntigravityPrismTool
} from "../../dist/server/workflow/call-agent.mjs";
import { readGateAsker } from "../../dist/server/workflow/gate-askers.mjs";
import { holderOf } from "../../dist/server/workflow/slice-claims.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVER_PATH = path.join(ROOT, "dist/server/mcp.mjs");
const AGENT_HOOK = path.join(ROOT, "dist/hooks/record-call-agent.mjs");
const FACTS_HOOK = path.join(ROOT, "dist/hooks/record-session-facts.mjs");
const OFFER_HOOK = path.join(ROOT, "dist/hooks/offer-prism.mjs");
const QUESTIONS_HOOK = path.join(ROOT, "dist/hooks/keep-questions-in-gates.mjs");
const RUN_HOOKS = path.join(ROOT, "dist/hooks/run-hooks.mjs");

async function tempDir(context, prefix) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  removeLast(context, dir);
  return dir;
}

async function createWorkspace(context, { withoutProjectEnv = false } = {}) {
  const root = await tempDir(context, "prism-agy-id-proj-");
  const app = await tempDir(context, "prism-agy-id-app-");
  const data = await tempDir(context, "prism-agy-id-data-");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism/workflow.md"), "## Paths\n- Plans: docs/plans\n\n## Stack\n- Test command: npm test\n");
  await mkdir(path.join(root, "docs/plans"), { recursive: true });
  await writeFile(path.join(root, "docs/plans/req.md"), "# Requirements\n\n- R1: Keep session identity checked.\n");
  const env = (extra = {}) => isolatedEnv({
    PRISM_REVIEW_APP: "off",
    PRISM_REVIEW_APP_DIR: app,
    PLUGIN_DATA: data,
    PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"),
    ...(withoutProjectEnv ? {} : { CLAUDE_PROJECT_DIR: root }),
    ...extra
  });
  return { root, app, data, env };
}

function runHook(space, script, payload, args = [], extraEnv = {}) {
  return execFileSync(process.execPath, [script, ...args], {
    cwd: space.root,
    env: space.env(extraEnv),
    input: JSON.stringify(payload),
    encoding: "utf8"
  });
}

async function startMcpServer(context, space, { clientInfo, omitProjectEnv = false } = {}) {
  const env = space.env();
  if (omitProjectEnv) delete env.CLAUDE_PROJECT_DIR;
  const child = spawn(process.execPath, [SERVER_PATH], { cwd: space.root, env, stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.resume();
  const pending = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  });
  defer(context, () => new Promise((resolve) => {
    child.once("exit", resolve);
    child.stdin.end();
  }));
  let nextId = 0;
  const send = (method, params) => new Promise((resolve) => {
    nextId += 1;
    pending.set(nextId, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: nextId, method, params })}\n`);
  });
  await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, ...(clientInfo ? { clientInfo } : {}) });
  return {
    call: (name, args, meta) => send("tools/call", { name, arguments: args, ...(meta ? { _meta: meta } : {}) })
  };
}

test("agent-harnesses accepts antigravity and rejects unverified names", () => {
  assert.equal(isHarness("antigravity"), true);
  assert.equal(harnessLabel("antigravity"), "Antigravity");
  assert.equal(agreedHarness([null, "antigravity", null]), "antigravity");
  assert.equal(agreedHarness(["claude-code", "antigravity"]), null);
});

test("unwrapAntigravityPrismTool handles lazy call_mcp_tool and eager MCP names while rejecting malformed and non-Prism tools", async (context) => {
  assert.deepEqual(
    unwrapAntigravityPrismTool("call_mcp_tool", { ServerName: "prism_prism-review", ToolName: "update_coordination_state", Arguments: { initiative: "reports" } }),
    { toolName: "update_coordination_state", args: { initiative: "reports" } }
  );
  assert.deepEqual(
    unwrapAntigravityPrismTool("call_mcp_tool", { ServerName: "custom_prism-review", ToolName: "get_artifact", Arguments: "{\"path\":\"docs/a.md\"}" }),
    { toolName: "get_artifact", args: { path: "docs/a.md" } }
  );
  assert.deepEqual(
    unwrapAntigravityPrismTool("mcp_prism-review_record_test_command", { component: "billing", command: "npm test" }),
    { toolName: "record_test_command", args: { component: "billing", command: "npm test" } }
  );
  assert.equal(unwrapAntigravityPrismTool("call_mcp_tool", { ServerName: "github", ToolName: "create_issue", Arguments: {} }), null);
  assert.equal(unwrapAntigravityPrismTool("run_command", { CommandLine: "npm test" }), null);

  // Malformed payloads must return null and issue zero tickets through PreToolUse.
  const space = await createWorkspace(context, { withoutProjectEnv: true });
  const malformed = [
    { ServerName: "prism_prism-review", Arguments: {} },
    { ServerName: "prism_prism-review", ToolName: 42, Arguments: {} },
    { ServerName: "prism_prism-review", ToolName: "get_roadmap", Arguments: "not-json" },
    { ServerName: "prism_prism-review", ToolName: "get_roadmap", Arguments: ["array"] },
    { ServerName: "prism_prism-review", ToolName: "get_roadmap", Arguments: 123 }
  ];
  for (const args of malformed) {
    assert.equal(unwrapAntigravityPrismTool("call_mcp_tool", args), null);
    runHook(space, AGENT_HOOK, {
      hookEventName: "PreToolUse",
      conversationId: "conv-malformed",
      workspacePaths: [space.root],
      toolCall: { id: "tc-bad", name: "call_mcp_tool", args }
    });
  }
  assert.equal(unwrapAntigravityPrismTool("mcp_prism-review_get_roadmap", "not-an-object"), null);
  const callsDir = path.join(space.app, "antigravity-calls");
  assert.deepEqual(await readdir(callsDir).catch(() => []), []);
});

test("canonicalJson and antigravityCallDigest are deterministic (64-hex SHA-256) regardless of key order and undefined properties", () => {
  const a = { b: 2, a: { z: 1, x: undefined, y: [1, undefined, { d: 4, c: 3 }] }, skip: undefined };
  const b = { a: { y: [1, undefined, { c: 3, d: 4 }], z: 1 }, b: 2 };
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(canonicalJson(a), '{"a":{"y":[1,null,{"c":3,"d":4}],"z":1},"b":2}');
  const digest = antigravityCallDigest("update_initiative", a);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(digest, antigravityCallDigest("update_initiative", b));
});

test("FIFO tickets dequeue strictly oldest-first under concurrency and prune expired 30s tickets", async (context) => {
  const calls = await tempDir(context, "prism-agy-fifo-calls-");
  const links = await tempDir(context, "prism-agy-fifo-links-");
  const baseNow = 1_700_000_000_000;

  await issueAntigravityCallTicket({
    conversationId: "conv-first",
    toolName: "get_initiative",
    args: { b: 2, a: 1 },
    cwd: "/tmp/one",
    callDirectory: calls,
    linkDirectory: links,
    now: baseNow
  });
  await issueAntigravityCallTicket({
    conversationId: "conv-second",
    toolName: "get_initiative",
    args: { a: 1, b: 2 },
    cwd: "/tmp/two",
    callDirectory: calls,
    linkDirectory: links,
    now: baseNow + 5
  });

  // Concurrent claims for identical args take the tickets in the order they were made, each ticket once, and a claim past the last gets none.
  const claim = () => claimAntigravityCallTicket({ toolName: "get_initiative", args: { a: 1, b: 2 }, callDirectory: calls, now: baseNow + 100 });
  const [firstClaim, secondClaim, thirdClaim] = await Promise.all([claim(), claim(), claim()]);
  assert.equal(firstClaim?.conversationId, "conv-first");
  assert.equal(secondClaim?.conversationId, "conv-second");
  assert.equal(thirdClaim, null);

  // Many claims at once, so claims that race each other for the files show up here on any machine.
  const many = Array.from({ length: 30 }, (_, index) => `conv-${index}`);
  for (const [index, conversationId] of many.entries()) {
    await issueAntigravityCallTicket({ conversationId, toolName: "get_initiative", args: { a: 1, b: 2 }, callDirectory: calls, linkDirectory: links, now: baseNow + index });
  }
  const claims = await Promise.all([...many, null].map(claim));
  assert.deepEqual(claims.map((ticket) => ticket?.conversationId ?? null), [...many, null]);

  // Sequential FIFO check: oldest first.
  await issueAntigravityCallTicket({ conversationId: "oldest", toolName: "ping", args: {}, callDirectory: calls, linkDirectory: links, now: baseNow + 1000 });
  await issueAntigravityCallTicket({ conversationId: "newer", toolName: "ping", args: {}, callDirectory: calls, linkDirectory: links, now: baseNow + 1001 });
  assert.equal((await claimAntigravityCallTicket({ toolName: "ping", args: {}, callDirectory: calls, now: baseNow + 1500 }))?.conversationId, "oldest");
  assert.equal((await claimAntigravityCallTicket({ toolName: "ping", args: {}, callDirectory: calls, now: baseNow + 1500 }))?.conversationId, "newer");

  // Expired (>30s) ticket is skipped and dropped.
  await issueAntigravityCallTicket({ conversationId: "stale", toolName: "ping", args: {}, callDirectory: calls, linkDirectory: links, now: baseNow });
  assert.equal(await claimAntigravityCallTicket({ toolName: "ping", args: {}, callDirectory: calls, now: baseNow + ANTIGRAVITY_TICKET_TTL_MS + 1 }), null);
});

test("extractSpawnedSubagentIdsFromTranscript reads bounded 64KiB tail and resolves transitive + workspace pending links", async (context) => {
  const space = await createWorkspace(context);
  const links = path.join(space.app, "antigravity-links");
  const transcript = path.join(space.root, "parent-transcript.jsonl");

  // Place a stale entry beyond the 64 KiB tail boundary, plus padding chatter, plus another subagent call without matching toolCallId inside the tail.
  const staleHead = `${JSON.stringify({ toolName: "invoke_subagent", result: { conversationId: "stale-outside-tail" } })}\n`;
  const fillerLine = `${JSON.stringify({ type: "assistant", message: "Working through implementation step." })}\n`;
  const fillerCount = Math.ceil((72 * 1024) / Buffer.byteLength(fillerLine));
  const otherTailCall = `${JSON.stringify({ id: "call-other", toolName: "invoke_subagent", result: { conversationId: "other-sub-conv" } })}\n`;
  const tailLine = `${JSON.stringify({ id: "call-sub-1", toolName: "invoke_subagent", result: { conversationId: "child-conv-1" } })}\n`;
  await writeFile(transcript, `${staleHead}${fillerLine.repeat(fillerCount)}${otherTailCall}${tailLine}`);

  const extracted = await extractSpawnedSubagentIdsFromTranscript(transcript, "call-sub-1");
  assert.deepEqual(extracted, ["child-conv-1"]);

  // Transitive linking: grandchild -> child-conv-1 -> root-conv-1.
  await recordAntigravityLink({ childConversationId: "child-conv-1", parentConversationId: "root-conv-1", directory: links });
  await recordAntigravityLink({ childConversationId: "grandchild-conv-2", parentConversationId: "child-conv-1", directory: links });
  assert.deepEqual(await resolveAntigravityRoot("root-conv-1", { directory: links }), { rootConversationId: "root-conv-1", isSubagent: false });
  assert.deepEqual(await resolveAntigravityRoot("child-conv-1", { directory: links }), { rootConversationId: "root-conv-1", isSubagent: true });
  assert.deepEqual(await resolveAntigravityRoot("grandchild-conv-2", { directory: links }), { rootConversationId: "root-conv-1", isSubagent: true });

  // Pending workspace fallback when transcript hasn't flushed on PostToolUse invoke_subagent:
  // concurrent SessionStart hooks for the child conversation both agree isSubagent === true without letting a second unrelated conversation hijack the same pending spawn.
  const unlinkedTranscript = path.join(space.root, "empty-transcript.jsonl");
  await writeFile(unlinkedTranscript, "");
  runHook(space, AGENT_HOOK, {
    hookEventName: "PostToolUse",
    conversationId: "root-pending",
    workspacePaths: [space.root],
    transcriptPath: unlinkedTranscript,
    toolCall: { id: "call-sub-2", name: "invoke_subagent", args: { Role: "Implementer" } }
  });

  const [firstJoin, secondJoin] = await Promise.all([
    resolvePendingAntigravitySpawn({ childConversationId: "child-pending-1", workspacePaths: [space.root], directory: links }),
    resolvePendingAntigravitySpawn({ childConversationId: "child-pending-1", workspacePaths: [space.root], directory: links })
  ]);
  assert.deepEqual(firstJoin, { rootConversationId: "root-pending", isSubagent: true });
  assert.deepEqual(secondJoin, { rootConversationId: "root-pending", isSubagent: true });

  const unrelatedJoin = await resolvePendingAntigravitySpawn({ childConversationId: "other-session-1", workspacePaths: [space.root], directory: links });
  assert.deepEqual(unrelatedJoin, { rootConversationId: "other-session-1", isSubagent: false });
});

test("MCP rejects forged Antigravity clientInfo and attributes verified tickets, root model, cwd fallback, gates, and child subagents", async (context) => {
  // Omit CLAUDE_PROJECT_DIR in the MCP server so cwd fallback from PreToolUse tickets is exercised end-to-end.
  const space = await createWorkspace(context, { withoutProjectEnv: true });
  const mcp = await startMcpServer(context, space, { clientInfo: { name: "antigravity", version: "2.0.0" }, omitProjectEnv: true });

  // 1. Forged Antigravity call without a PreToolUse ticket receives claim.harness === null.
  const created = await mcp.call("update_initiative", {
    projectRoot: space.root,
    initiative: "reports",
    expectedRevision: null,
    operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["req.md#R1"] }]
  });
  assert.equal(created.error, undefined, JSON.stringify(created.error));
  const rev1 = created.result.structuredContent.revision;

  const forgedClaim = await mcp.call("update_initiative", {
    projectRoot: space.root,
    initiative: "reports",
    expectedRevision: rev1,
    operations: [{ op: "claim", slug: "reports" }]
  });
  assert.equal(forgedClaim.error, undefined, JSON.stringify(forgedClaim.error));
  const storedForged = JSON.parse(await readFile(path.join(space.root, ".prism/initiatives/reports/claims/reports.json"), "utf8"));
  assert.equal(storedForged.harness ?? null, null);
  assert.equal(storedForged.client, "antigravity");

  // Release claim so root Antigravity session can claim cleanly.
  const releaseRev = forgedClaim.result.structuredContent.revision;
  const released = await mcp.call("update_initiative", {
    projectRoot: space.root,
    initiative: "reports",
    expectedRevision: releaseRev,
    operations: [{ op: "release_claim", slug: "reports" }]
  });
  assert.equal(released.error, undefined, JSON.stringify(released.error));
  let revision = released.result.structuredContent.revision;

  // 2. Verified root Antigravity session binds claim.harness = "antigravity", root model, and requestedProjectRoot cwd fallback.
  const rootConv = "agy-root-session-1";
  const childConv = "agy-child-session-1";
  const claimArgs = { initiative: "reports", expectedRevision: revision, operations: [{ op: "claim", slug: "reports" }] };
  runHook(space, AGENT_HOOK, {
    hookEventName: "PreToolUse",
    conversationId: rootConv,
    workspacePaths: [space.root],
    modelName: "gemini-2.5-pro",
    toolCall: { id: "tc-claim", name: "call_mcp_tool", args: { ServerName: "prism_prism-review", ToolName: "update_initiative", Arguments: claimArgs } }
  });
  const verifiedClaim = await mcp.call("update_initiative", claimArgs);
  assert.equal(verifiedClaim.error, undefined, JSON.stringify(verifiedClaim.error));
  const storedVerified = JSON.parse(await readFile(path.join(space.root, ".prism/initiatives/reports/claims/reports.json"), "utf8"));
  assert.equal(storedVerified.harness, "antigravity");
  assert.equal(storedVerified.model, "gemini-2.5-pro");
  assert.equal(storedVerified.holder, holderOf(rootConv));
  const readInit = await mcp.call("get_initiative", { projectRoot: space.root, initiative: "reports" });
  assert.equal(readInit.result.structuredContent.record.slices.reports.claim.host, "Antigravity");
  assert.equal(readInit.result.structuredContent.claims.reports.host, "Antigravity");
  revision = verifiedClaim.result.structuredContent.revision;

  // 3. Root opens a gate using eager mcp_prism-review_update_coordination_state without passing projectRoot -> ticket cwd supplies root and gateAsker records host=antigravity, sessionId=rootConv.
  const askArgs = {
    initiative: "reports",
    expectedRevision: null,
    changes: {
      gateOperations: [{ op: "ask", kind: "decision", question: "Ship slice 3?", context: "Need decision.", artifacts: [], options: [{ id: "yes", label: "Yes", consequence: "Proceeds." }], recommended: { option: "yes", reason: "Tests pass." } }]
    }
  };
  runHook(space, AGENT_HOOK, {
    hookEventName: "PreToolUse",
    conversationId: rootConv,
    cwd: space.root,
    workspacePaths: [space.root],
    modelName: "gemini-2.5-pro",
    toolCall: { id: "tc-gate", name: "mcp_prism-review_update_coordination_state", args: askArgs }
  });
  const asked = await mcp.call("update_coordination_state", askArgs);
  assert.equal(asked.error, undefined, JSON.stringify(asked.error));
  const gateId = asked.result.structuredContent.openedGates[0].id;
  const asker = await readGateAsker(space.root, { initiative: "reports", gate: gateId });
  assert.equal(asker.harness, "Antigravity");
  const askerSessions = await readAskerSessions({ PRISM_REVIEW_APP_DIR: space.app });
  assert.deepEqual(
    { host: askerSessions[`gate:reports/${gateId}`]?.host, sessionId: askerSessions[`gate:reports/${gateId}`]?.sessionId },
    { host: "antigravity", sessionId: rootConv }
  );

  // 4. Parent links spawned child subagent via PostToolUse invoke_subagent; child SessionStart suppresses offer-prism and preserves root model.
  const transcript = path.join(space.root, "agy-transcript.jsonl");
  await writeFile(transcript, `${JSON.stringify({ id: "tc-sub", toolName: "invoke_subagent", result: { conversationId: childConv } })}\n`);
  runHook(space, AGENT_HOOK, {
    hookEventName: "PostToolUse",
    conversationId: rootConv,
    transcriptPath: transcript,
    workspacePaths: [space.root],
    toolCall: { id: "tc-sub", name: "invoke_subagent", args: { Role: "Implementer", TypeName: "self" } }
  });

  // Child SessionStart via run-hooks must not overwrite root model and must not inject offer-prism.
  const childStartOut = runHook(space, RUN_HOOKS, {
    hookEventName: "SessionStart",
    conversationId: childConv,
    workspacePaths: [space.root],
    modelName: "gemini-2.5-flash"
  }, ["record-session-facts", "offer-prism"]);
  assert.deepEqual(JSON.parse(childStartOut), {});
  assert.equal(await readAgentModel(holderOf(rootConv), { directory: path.join(space.app, "agent-models") }), "gemini-2.5-pro");

  // Child inherits root gate checks in keep-questions-in-gates.
  const childQuestionOut = runHook(space, QUESTIONS_HOOK, {
    hookEventName: "PreToolUse",
    conversationId: childConv,
    workspacePaths: [space.root],
    toolCall: { id: "tc-q", name: "ask_question", args: { questions: [{ question: "Ship slice 3?" }] } }
  });
  assert.equal(JSON.parse(childQuestionOut).decision, "deny");

  // Child calls Prism under shared root claimHolder without passing projectRoot, succeeds on requireClaimedWork, and does NOT overwrite root model.
  const statusArgs = {
    initiative: "reports",
    expectedRevision: revision,
    operations: [{ op: "set_status", slug: "reports", status: "in-progress" }]
  };
  runHook(space, AGENT_HOOK, {
    hookEventName: "PreToolUse",
    conversationId: childConv,
    workspacePaths: [space.root],
    modelName: "gemini-2.5-flash",
    toolCall: { id: "tc-child-status", name: "call_mcp_tool", args: { ServerName: "prism_prism-review", ToolName: "update_initiative", Arguments: statusArgs } }
  });
  const childStatus = await mcp.call("update_initiative", statusArgs);
  assert.equal(childStatus.error, undefined, JSON.stringify(childStatus.error));
  assert.equal(childStatus.result.isError ?? false, false, JSON.stringify(childStatus.result));
  assert.equal(await readAgentModel(holderOf(rootConv), { directory: path.join(space.app, "agent-models") }), "gemini-2.5-pro");

  // An unlinked conversation does NOT share root's claim and is refused.
  const otherStatusArgs = {
    initiative: "reports",
    expectedRevision: childStatus.result.structuredContent.revision,
    operations: [{ op: "set_status", slug: "reports", status: "blocked" }]
  };
  runHook(space, AGENT_HOOK, {
    hookEventName: "PreToolUse",
    conversationId: "unrelated-conv",
    workspacePaths: [space.root],
    toolCall: { id: "tc-other-status", name: "call_mcp_tool", args: { ServerName: "prism_prism-review", ToolName: "update_initiative", Arguments: otherStatusArgs } }
  });
  const otherRefused = await mcp.call("update_initiative", otherStatusArgs);
  const otherData = otherRefused.error?.data ?? (otherRefused.result?.isError ? otherRefused.result.structuredContent : null);
  assert.equal(otherData?.code, "slice_claimed", JSON.stringify(otherRefused));

  // Verify callAgent and callAgentRole distinguish root vs child conversation tickets cleanly.
  const rootTicket = { conversationId: rootConv, rootConversationId: rootConv, isSubagent: false, modelName: "gemini-2.5-pro", cwd: space.root, issuedAt: Date.now() };
  const childTicket = { conversationId: childConv, rootConversationId: rootConv, isSubagent: true, modelName: "gemini-2.5-flash", cwd: space.root, issuedAt: Date.now() };
  assert.equal(await callAgent({}, { ticket: rootTicket }), MAIN_AGENT);
  assert.equal(await callAgentRole({}, { ticket: rootTicket }), "main");
  assert.equal(await callAgent({}, { ticket: childTicket }), `agent:${childConv}`);
  assert.equal(await callAgentRole({}, { ticket: childTicket }), "subagent");
});

test("record_test_command enforces implementer separation between Antigravity root and linked child subagent", async (context) => {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  await plannedSlices(root, BILLING);
  const app = await tempDir(context, "prism-agy-cmd-app-");
  const data = await tempDir(context, "prism-agy-cmd-data-");
  const space = {
    root,
    app,
    data,
    env: (extra = {}) => isolatedEnv({
      PRISM_REVIEW_APP: "off",
      PRISM_REVIEW_APP_DIR: app,
      PLUGIN_DATA: data,
      PRISM_HARNESS_SANDBOX: "none",
      PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"),
      CLAUDE_PROJECT_DIR: root,
      ...extra
    })
  };
  const mcp = await startMcpServer(context, space, { clientInfo: { name: "antigravity", version: "2.0.0" } });
  const rootConv = "agy-cmd-root";
  const childConv = "agy-cmd-child";

  // Link child conversation to root conversation.
  const transcript = path.join(root, "cmd-transcript.jsonl");
  await writeFile(transcript, `${JSON.stringify({ id: "tc-sub-cmd", toolName: "invoke_subagent", result: { conversationId: childConv } })}\n`);
  runHook(space, AGENT_HOOK, {
    hookEventName: "PostToolUse",
    conversationId: rootConv,
    transcriptPath: transcript,
    workspacePaths: [root],
    toolCall: { id: "tc-sub-cmd", name: "invoke_subagent", args: { Role: "Discoverer" } }
  });

  const callAs = async (convId, name, args) => {
    runHook(space, AGENT_HOOK, {
      hookEventName: "PreToolUse",
      conversationId: convId,
      workspacePaths: [root],
      toolCall: { id: `tc-${name}`, name: "call_mcp_tool", args: { ServerName: "prism_prism-review", ToolName: name, Arguments: args } }
    });
    return mcp.call(name, args);
  };

  // Root claims INITIATIVE, discovers initial billing command, proposes & accepts design, and starts billing-totals.
  let { revision } = (await mcp.call("get_initiative", { projectRoot: root, initiative: INITIATIVE })).result.structuredContent;
  const claimRes = await callAs(rootConv, "update_initiative", { projectRoot: root, initiative: INITIATIVE, expectedRevision: revision, operations: [{ op: "claim", slug: INITIATIVE }] });
  assert.equal(claimRes.result.isError ?? false, false, JSON.stringify(claimRes.result));
  revision = claimRes.result.structuredContent.revision;

  const initDiscover = await callAs(rootConv, "record_test_command", billingDiscovery({ projectRoot: root }));
  assert.equal(initDiscover.result.structuredContent.state, "decided");

  const proposed = await callAs(rootConv, "update_initiative", {
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: revision,
    operations: [{ op: "propose_design", slug: INITIATIVE, operations: slicePlan(BILLING) }]
  });
  revision = proposed.result.structuredContent.revision;

  const accepted = await callAs(rootConv, "update_initiative", {
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: revision,
    operations: [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]
  });
  revision = accepted.result.structuredContent.revision;

  const started = await callAs(rootConv, "update_initiative", {
    projectRoot: root,
    initiative: INITIATIVE,
    expectedRevision: revision,
    operations: [{ op: "claim", slug: "billing-totals" }, { op: "set_status", slug: "billing-totals", status: "in-progress" }]
  });
  assert.equal(started.result.isError ?? false, false, JSON.stringify(started.result));

  // Mutate billing manifest so billing-totals needs fresh test command discovery from a distinct non-implementer agent.
  await write(root, { "packages/billing/package.json": `${JSON.stringify({ name: "billing", scripts: { test: `${command("billing")} --quick` } })}\n` });
  commitAll(root, "change billing's test script");
  const verifyRes = await callAs(rootConv, "verify_slice", { projectRoot: root, initiative: INITIATIVE, slice: "billing-totals" });
  assert.equal(verifyRes.result.structuredContent.status, "test_command_needed");

  // Root (implementer) must be refused from recording the refreshed test command itself.
  const sliceDiscoverArgs = billingDiscovery({ projectRoot: root, slice: "billing-totals", command: `${command("billing")} --quick` });
  const refusedSelf = await callAs(rootConv, "record_test_command", sliceDiscoverArgs);
  const refusalData = refusedSelf.error?.data ?? (refusedSelf.result?.isError ? refusedSelf.result.structuredContent : null);
  assert.equal(refusalData?.code, "test_command_implementer", JSON.stringify(refusedSelf));

  // Linked child subagent shares claimHolder (passes requireClaimedWork) and succeeds as a distinct agent!
  const acceptedChild = await callAs(childConv, "record_test_command", sliceDiscoverArgs);
  assert.equal(acceptedChild.result.isError ?? false, false, JSON.stringify(acceptedChild.result));
  assert.equal(acceptedChild.result.structuredContent.state, "decided");
});
