import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";

// A claim records the harness its agent runs in only from facts that Prism checks about the calling session: Prism's own Claude Code
// hook that saw the tool use, Prism's session-facts hook that saw the Codex session, or the launch record of a session Prism launched.
// The name the agent's MCP client gives itself is recorded apart, as written, and never read as the harness. Each test drives a real
// MCP server and the real hooks, and reads the stored claim record and the views of it.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVER = path.join(ROOT, "dist/server/mcp.mjs");
const FACTS_HOOK = path.join(ROOT, "dist/hooks/record-session-facts.mjs");
const AGENT_HOOK = path.join(ROOT, "dist/hooks/record-call-agent.mjs");
const CLAUDE_SESSION = "5cca0f5d-7a36-4df7-8a88-0380835affa8";
const CODEX_SESSION = "019a-codex-root";
const CLAUDE_CODE = { name: "claude-code", title: "Claude Code", version: "2.1.327" };
const CODEX = { name: "codex-mcp-client", version: "0.147.0" };
const LAUNCH = "launch-0123456789abcdef";
const FIELD_ORDER = ["schemaVersion", "slug", "holder", "label", "harness", "client", "model", "session", "activity", "claimedAt", "renewedAt", "expiresAt", "nonce"];

async function temporary(context, prefix) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  removeLast(context, directory);
  return directory;
}

// One project, one private review app folder, and one plugin data folder that the hooks and servers of a test share.
async function workspace(context) {
  const root = await temporary(context, "prism-checked-harness-");
  const app = await temporary(context, "prism-checked-harness-app-");
  const data = await temporary(context, "prism-checked-harness-data-");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), "## Paths\n- Plans: docs/plans\n\n## Stack\n- Test command: npm test\n");
  const env = (extra = {}) => isolatedEnv({ PRISM_REVIEW_APP: "off", PRISM_REVIEW_APP_DIR: app, PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: "", PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"), ...extra });
  return { root, app, data, env };
}

/** A real Prism MCP server that a client named by clientInfo initialized; `session` is the Claude Code session in its environment. */
async function server(context, space, { clientInfo, session = "", extraEnv = {} } = {}) {
  const env = space.env({ CLAUDE_CODE_SESSION_ID: session, ...extraEnv });
  env.CLAUDE_PROJECT_DIR = space.root;
  const child = spawn(process.execPath, [SERVER], { cwd: space.root, env, stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.resume();
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  defer(context, () => new Promise((resolve) => { child.once("exit", resolve); child.stdin.end(); }));
  let id = 0;
  const send = (method, params) => new Promise((resolve) => {
    id += 1;
    waiting.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, ...(clientInfo ? { clientInfo } : {}) });
  const call = (meta, name, args) => send("tools/call", { name, arguments: { projectRoot: space.root, initiative: "reports", ...args }, ...(meta ? { _meta: meta } : {}) });
  const update = async (meta, operations, initiative = "reports") => {
    const revision = (await call(meta, "get_initiative", { initiative })).result.structuredContent.revision;
    const answer = await call(meta, "update_initiative", { initiative, expectedRevision: revision, operations });
    assert.equal(answer.error, undefined, JSON.stringify(answer.error));
    return answer;
  };
  return { call, update };
}

const claimFile = (root, initiative = "reports") => path.join(root, ".prism", "initiatives", initiative, "claims", `${initiative}.json`);
const storedClaim = async (root, initiative = "reports") => JSON.parse(await readFile(claimFile(root, initiative), "utf8"));
const createInitiative = (tools, meta, initiative = "reports") => tools.call(meta, "update_initiative", { initiative, expectedRevision: null, operations: [{ op: "create", slug: initiative, title: `Signed ${initiative}`, requirements: ["req.md#R1"] }] });

function hook(space, script, input, extra = {}) {
  execFileSync(process.execPath, [script], { cwd: space.root, env: space.env(extra), input: JSON.stringify(input), stdio: ["pipe", "ignore", "ignore"] });
}

/** Claude Code's PreToolUse hook for one Prism tool use, which names agent_id only for a sub-agent's tool use. */
function claudeToolUse(space, toolUseId, { agentId = null, session = CLAUDE_SESSION } = {}) {
  hook(space, AGENT_HOOK, { session_id: session, hook_event_name: "PreToolUse", tool_name: "mcp__plugin_prism_prism-review__update_initiative", tool_use_id: toolUseId, ...(agentId ? { agent_id: agentId, agent_type: "general-purpose" } : {}) });
}

/** The Codex session-facts hook of the root thread of `session`. */
async function codexFacts(space, session = CODEX_SESSION) {
  const file = path.join(space.root, `rollout-${session}.jsonl`);
  await writeFile(file, `${JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: session, session_id: session, cli_version: "0.147.0", model_provider: "openai", cwd: space.root, source: "cli" } })}\n`);
  hook(space, FACTS_HOOK, { session_id: session, cwd: space.root, transcript_path: file, turn_id: "turn-1", hook_event_name: "UserPromptSubmit", model: "gpt-5.5" }, { CODEX_VERSION: "0.147.0" });
}

const claudeCall = (toolUseId) => ({ "claudecode/toolUseId": toolUseId, progressToken: 1 });
const codexCall = ({ session = CODEX_SESSION, subagent = false } = {}) => ({
  sessionId: session,
  threadId: subagent ? "019a-codex-child" : session,
  "x-codex-turn-metadata": { session_id: session, thread_id: subagent ? "019a-codex-child" : session, ...(subagent ? { parent_thread_id: session, thread_source: "subagent" } : { thread_source: "user" }) }
});

/** A launch record on this machine, as Prism's supervisor writes it, for the initiative in the workspace's record store. */
async function launchRecord(space, { host, initiative = "reports" }) {
  const records = await import("../../dist/server/session/launch-records.mjs");
  const env = { ...process.env, PRISM_REVIEW_APP_DIR: space.app };
  const folder = await records.createLaunchFolder(env, LAUNCH);
  const at = new Date().toISOString();
  const run = { number: 1, cause: "launch", token: "0123456789abcdef0123456789abcdef", supervisorPid: 0, hostPid: 0, startedAt: at, heartbeatAt: at, outputAt: at, model: null, endedAt: null, exit: null, refusals: [], refusalCount: 0, hostError: null, stderr: null, stopGraceMs: 10000, stopRequestedAt: null };
  await records.writeLaunchRecord(folder, { id: LAUNCH, initiative, host, checkout: space.root, store: await records.storeLocation(space.root), createdAt: at, hostSessionId: "8d0c1f9e-3b2a-4c5d-8e7f-0a1b2c3d4e5f", runs: [run] });
}

/** A claim record written as another release or another machine left it. */
async function plantClaim(space, initiative, fields) {
  const now = Date.now();
  const at = (minutes) => new Date(now + minutes * 60000).toISOString();
  await mkdir(path.dirname(claimFile(space.root, initiative)), { recursive: true });
  await writeFile(claimFile(space.root, initiative), `${JSON.stringify({ schemaVersion: 1, slug: initiative, holder: `session-${"0".repeat(15)}${initiative.slice(0, 1)}`, label: "Dana on studio-mac", ...fields, activity: "design", claimedAt: at(-5), renewedAt: at(-5), expiresAt: at(25), nonce: "0123456789abcdef01234567" }, null, 2)}\n`);
}

async function views(context, space, tools, initiative = "reports") {
  const read = (await tools.call(null, "get_initiative", { initiative })).result.structuredContent;
  const { serveProject } = await import("./fixtures/review-demo.mjs");
  const { base } = await serveProject(context, space.root);
  const claims = await (await fetch(`${base}/api/claims`)).json();
  const agents = await (await fetch(`${base}/api/agents`)).json();
  return {
    record: read.record.slices[initiative].claim,
    live: read.claims[initiative],
    listed: claims.claims.find((item) => item.ref === `slice:${initiative}/${initiative}`),
    agent: agents.agents.find((item) => item.id === `claim:${initiative}/${initiative}`)
  };
}

test("§1 a Claude Code call whose tool use Prism's hook recorded records the harness claude-code, from the main agent or a sub-agent", async (context) => {
  const space = await workspace(context);
  const tools = await server(context, space, { clientInfo: CLAUDE_CODE, session: CLAUDE_SESSION });
  await createInitiative(tools, null, "reports");
  await createInitiative(tools, null, "audit");
  claudeToolUse(space, "toolu_read_main");
  claudeToolUse(space, "toolu_main");
  const revision = (await tools.call(claudeCall("toolu_read_main"), "get_initiative", {})).result.structuredContent.revision;
  const claimed = await tools.call(claudeCall("toolu_main"), "update_initiative", { expectedRevision: revision, operations: [{ op: "claim", slug: "reports" }] });
  assert.equal(claimed.error, undefined, JSON.stringify(claimed.error));
  assert.equal((await storedClaim(space.root)).harness, "claude-code");
  claudeToolUse(space, "toolu_read_sub", { agentId: "a36908f3a203b2a99" });
  claudeToolUse(space, "toolu_sub", { agentId: "a36908f3a203b2a99" });
  const auditRevision = (await tools.call(claudeCall("toolu_read_sub"), "get_initiative", { initiative: "audit" })).result.structuredContent.revision;
  const bySubagent = await tools.call(claudeCall("toolu_sub"), "update_initiative", { initiative: "audit", expectedRevision: auditRevision, operations: [{ op: "claim", slug: "audit" }] });
  assert.equal(bySubagent.error, undefined, JSON.stringify(bySubagent.error));
  assert.equal((await storedClaim(space.root, "audit")).harness, "claude-code", "a sub-agent runs in its session's harness");
});

test("§1 a Codex call records the harness codex only when Prism's session-facts hook saw that same Codex session", async (context) => {
  const space = await workspace(context);
  await codexFacts(space);
  const tools = await server(context, space, { clientInfo: CODEX });
  await createInitiative(tools, codexCall());
  await tools.update(codexCall(), [{ op: "claim", slug: "reports" }]);
  assert.equal((await storedClaim(space.root)).harness, "codex");
  await tools.update(codexCall(), [{ op: "release_claim", slug: "reports" }]);
  await tools.update(codexCall({ subagent: true }), [{ op: "claim", slug: "reports" }]);
  assert.equal((await storedClaim(space.root)).harness, "codex", "a sub-agent thread runs in its session's harness");
  await tools.update(codexCall(), [{ op: "release_claim", slug: "reports" }]);
  await tools.update(codexCall({ session: "019a-unseen-session" }), [{ op: "claim", slug: "reports" }]);
  assert.equal(Object.hasOwn(await storedClaim(space.root), "harness"), false, "metadata of a session no hook saw names no harness");
});

test("§1 a Codex call records the harness codex when its turn metadata arrives as JSON text", async (context) => {
  const space = await workspace(context);
  await codexFacts(space);
  const tools = await server(context, space, { clientInfo: CODEX });
  // Without sessionId, as releases before that field send it, so the session comes only from the turn metadata.
  const textCall = (options) => {
    const { sessionId, ...meta } = codexCall(options);
    return { ...meta, "x-codex-turn-metadata": JSON.stringify(meta["x-codex-turn-metadata"]) };
  };
  await createInitiative(tools, textCall());
  await tools.update(textCall(), [{ op: "claim", slug: "reports" }]);
  assert.equal((await storedClaim(space.root)).harness, "codex");
  await tools.update(textCall(), [{ op: "release_claim", slug: "reports" }]);
  await tools.update(textCall({ subagent: true }), [{ op: "claim", slug: "reports" }]);
  assert.equal((await storedClaim(space.root)).harness, "codex", "a sub-agent thread runs in its session's harness");
});

test("§1 a session Prism launched records the host of its launch record as the harness", async (context) => {
  const space = await workspace(context);
  await launchRecord(space, { host: "acp-gemini" });
  const tools = await server(context, space, { clientInfo: { name: "gemini-cli-mcp-client" }, extraEnv: { PRISM_LAUNCH: LAUNCH } });
  await createInitiative(tools, null);
  await tools.update(null, [{ op: "claim", slug: "reports" }]);
  assert.equal((await storedClaim(space.root)).harness, "acp-gemini");
  const other = await workspace(context);
  await launchRecord(other, { host: "codex", initiative: "another" });
  const elsewhere = await server(context, other, { clientInfo: CODEX, extraEnv: { PRISM_LAUNCH: LAUNCH } });
  await createInitiative(elsewhere, null);
  await elsewhere.update(null, [{ op: "claim", slug: "reports" }]);
  assert.equal(Object.hasOwn(await storedClaim(other.root), "harness"), false, "a launch of another initiative names no harness for this claim");
});

test("§2 a client's own name never supplies the harness, as for the scripts that named themselves Claude Code, claude-code, and cli", async (context) => {
  for (const clientInfo of [CLAUDE_CODE, { name: "claude-code" }, { name: "cli" }, CODEX, null]) {
    const space = await workspace(context);
    const tools = await server(context, space, { clientInfo, session: CLAUDE_SESSION });
    await createInitiative(tools, null);
    // The call names a tool use that no hook recorded, as a script's own Prism server does.
    await tools.update(claudeCall("toolu_from_a_script"), [{ op: "claim", slug: "reports" }]);
    const claim = await storedClaim(space.root);
    assert.equal(Object.hasOwn(claim, "harness"), false, `client ${JSON.stringify(clientInfo)}`);
    assert.equal(Object.hasOwn(claim, "host"), false, "no claim is written with host");
  }
});

test("§2 two facts that name different harnesses record none", async (context) => {
  const space = await workspace(context);
  await launchRecord(space, { host: "codex" });
  const tools = await server(context, space, { clientInfo: CLAUDE_CODE, session: CLAUDE_SESSION, extraEnv: { PRISM_LAUNCH: LAUNCH } });
  await createInitiative(tools, null);
  claudeToolUse(space, "toolu_read");
  claudeToolUse(space, "toolu_claim");
  const revision = (await tools.call(claudeCall("toolu_read"), "get_initiative", {})).result.structuredContent.revision;
  const claimed = await tools.call(claudeCall("toolu_claim"), "update_initiative", { expectedRevision: revision, operations: [{ op: "claim", slug: "reports" }] });
  assert.equal(claimed.error, undefined, JSON.stringify(claimed.error));
  assert.equal(Object.hasOwn(await storedClaim(space.root), "harness"), false);
  const read = (await tools.call(null, "get_initiative", {})).result.structuredContent;
  assert.equal(Object.hasOwn(read.record.slices.reports.claim, "host"), false, "no view shows a harness");
  assert.equal(read.record.slices.reports.claim.client, "Claude Code", "the client's own name still shows apart");
});

test("§3 a claim records the client's own name, its title or else its name, exactly as written, and none it cannot keep whole", async (context) => {
  const cases = [
    [CLAUDE_CODE, "Claude Code"],
    [{ name: "cli" }, "cli"],
    [{ name: "my-orchestrator", title: "   " }, "my-orchestrator"],
    [{ name: "x", title: "  Night  shift  agent " }, "  Night  shift  agent "],
    [{ name: "x", title: "n".repeat(128) }, "n".repeat(128)],
    [{ name: "x", title: "n".repeat(129) }, undefined],
    [{ name: "bad\u0007name" }, undefined],
    [{ name: "   " }, undefined],
    [null, undefined]
  ];
  for (const [clientInfo, expected] of cases) {
    const space = await workspace(context);
    const tools = await server(context, space, { clientInfo });
    await createInitiative(tools, null);
    await tools.update(null, [{ op: "claim", slug: "reports" }]);
    const claim = await storedClaim(space.root);
    assert.equal(claim.client, expected, `client ${JSON.stringify(clientInfo)}`);
    assert.equal(Object.hasOwn(claim, "client"), expected !== undefined);
    assert.equal(Object.hasOwn(claim, "harness"), false, "a client's name is never its harness");
  }
});

test("§4 a claim is written in the fixed field order without host, and a renewal keeps its harness and its client name", async (context) => {
  const space = await workspace(context);
  await codexFacts(space);
  const tools = await server(context, space, { clientInfo: { name: "night-shift" }, extraEnv: { PRISM_CLAIM_RENEW_MS: "200" } });
  await createInitiative(tools, codexCall());
  await tools.update(codexCall(), [{ op: "claim", slug: "reports" }]);
  const taken = await storedClaim(space.root);
  assert.deepEqual(Object.keys(taken), FIELD_ORDER.filter((key) => Object.hasOwn(taken, key)));
  assert.equal(taken.harness, "codex");
  assert.equal(taken.client, "night-shift");
  const renewed = await settled(() => storedClaim(space.root), (claim) => Date.parse(claim.renewedAt) > Date.parse(taken.renewedAt));
  assert.ok(Date.parse(renewed.renewedAt) > Date.parse(taken.renewedAt), "the claim was renewed");
  assert.equal(renewed.harness, "codex");
  assert.equal(renewed.client, "night-shift");
  assert.equal(Object.hasOwn(renewed, "host"), false);
});

test("§5 a malformed harness or client name reads as none and never refuses the claim, and an earlier release's host reads as the client's name", async (context) => {
  const space = await workspace(context);
  const tools = await server(context, space, { clientInfo: CODEX });
  for (const initiative of ["a", "b", "c", "d"]) await createInitiative(tools, null, initiative);
  await plantClaim(space, "a", { harness: "Claude Code", client: "c".repeat(129) });
  await plantClaim(space, "b", { harness: 7, client: "tab\u0009 is a control" });
  await plantClaim(space, "c", { host: "claude-code" });
  await plantClaim(space, "d", { host: "cli", harness: "codex", client: "night-shift" });
  for (const slug of ["a", "b"]) {
    const read = (await tools.call(null, "get_initiative", { initiative: slug })).result.structuredContent;
    assert.equal(read.valid, true, JSON.stringify(read.errors));
    const claim = read.record.slices[slug].claim;
    assert.equal(claim?.label, "Dana on studio-mac", `the claim on ${slug} still holds the slice`);
    assert.equal(Object.hasOwn(claim, "host"), false, `${slug} shows no harness`);
    assert.equal(Object.hasOwn(claim, "client"), false, `${slug} shows no client name`);
  }
  const legacy = (await tools.call(null, "get_initiative", { initiative: "c" })).result.structuredContent.record.slices.c.claim;
  assert.equal(Object.hasOwn(legacy, "host"), false, "an earlier release's host is never shown as the harness");
  assert.equal(legacy.client, "claude-code");
  const both = (await tools.call(null, "get_initiative", { initiative: "d" })).result.structuredContent.record.slices.d.claim;
  assert.equal(both.host, "Codex");
  assert.equal(both.client, "night-shift", "a recorded client name wins over an earlier release's host");
  const read = (await tools.call(null, "get_initiative", { initiative: "a" })).result.structuredContent;
  const refused = await tools.call(null, "update_initiative", { initiative: "a", expectedRevision: read.revision, operations: [{ op: "claim", slug: "a" }] });
  assert.equal(refused.error.data.code, "slice_claimed", "the claim with a malformed harness still blocks another holder");
});

test("§6 every view names a recorded harness by its label in Prism's list of hosts, and shows the client's own name apart", async (context) => {
  const space = await workspace(context);
  await codexFacts(space);
  const tools = await server(context, space, { clientInfo: { name: "night-shift" } });
  await createInitiative(tools, codexCall());
  await tools.update(codexCall(), [{ op: "claim", slug: "reports" }]);
  const seen = await views(context, space, tools);
  for (const [where, view] of Object.entries(seen)) {
    const harness = where === "agent" ? view.harness : view.host;
    assert.equal(harness, "Codex", `${where} names the harness by its label`);
    assert.equal(view.client, "night-shift", `${where} shows the client's own name`);
  }
  assert.equal(seen.agent.label, seen.record.label, "an agents entry of a claim carries the claim's label");
});

test("§6 an identifier that Prism's list of hosts does not name on this machine shows as itself, and no harness shows as none", async (context) => {
  const space = await workspace(context);
  const tools = await server(context, space, { clientInfo: CODEX });
  for (const initiative of ["unknown", "none"]) await createInitiative(tools, null, initiative);
  await plantClaim(space, "unknown", { harness: "acp-some-agent" });
  await plantClaim(space, "none", { client: "cli" });
  const unknown = await views(context, space, tools, "unknown");
  assert.equal(unknown.record.host, "acp-some-agent");
  assert.equal(unknown.listed.host, "acp-some-agent");
  assert.equal(unknown.agent.harness, "acp-some-agent");
  const none = await views(context, space, tools, "none");
  assert.equal(Object.hasOwn(none.record, "host"), false, "an MCP view leaves out a harness it does not have");
  assert.equal(none.listed.host, null, "api/claims gives null");
  assert.equal(none.agent.harness, null, "api/agents gives null");
  assert.equal(none.agent.client, "cli");
});

test("§7 a presented tab group names the opener's checked harness, never the client's own name", { skip: process.platform === "win32" && "it stands in for the browser opener through open and xdg-open stubs on PATH" }, async (context) => {
  const stub = await temporary(context, "prism-checked-harness-browser-");
  for (const command of ["open", "xdg-open"]) {
    await writeFile(path.join(stub, command), "#!/bin/sh\nexit 0\n");
    await chmod(path.join(stub, command), 0o755);
  }
  const PATH = `${stub}${path.delimiter}${process.env.PATH}`;
  for (const [recorded, expected] of [[true, { agent: true, host: "Claude Code" }], [false, { agent: true }]]) {
    const space = await workspace(context);
    await mkdir(path.join(space.root, "docs"), { recursive: true });
    await writeFile(path.join(space.root, "docs", "artifact.md"), "# Artifact\n");
    const tools = await server(context, space, { clientInfo: { name: "cli", title: "Claude Code" }, session: CLAUDE_SESSION, extraEnv: { PATH } });
    if (recorded) claudeToolUse(space, "toolu_present");
    const presented = await tools.call(claudeCall("toolu_present"), "present_review", { artifact: "docs/artifact.md", group: "Retry requests" });
    assert.equal(presented.error, undefined, JSON.stringify(presented.error));
    assert.deepEqual(presented.result.structuredContent.groups[0].opener, expected, recorded ? "a recorded tool use" : "a call no hook recorded");
  }
});

test("§8 an agents entry carries the client's own name and the claim's label, for a claim and for a launch that holds one", async (context) => {
  const space = await workspace(context);
  const tools = await server(context, space, { clientInfo: { name: "x", title: "<img src=x onerror=alert(1)>" } });
  await createInitiative(tools, null);
  await tools.update(null, [{ op: "claim", slug: "reports" }]);
  const { agent, record } = await views(context, space, tools);
  assert.equal(agent.client, "<img src=x onerror=alert(1)>", "the name is kept as written; the page escapes it");
  assert.equal(agent.label, record.label);
  assert.equal(agent.name, record.label, "a claim entry's name keeps its meaning");
  assert.equal(agent.harness, null);

  const launched = await workspace(context);
  await launchRecord(launched, { host: "claude-code" });
  const { sessionHolder } = await import("../../dist/server/workflow/slice-claims.mjs");
  const holder = sessionHolder({ CLAUDE_CODE_SESSION_ID: "8d0c1f9e-3b2a-4c5d-8e7f-0a1b2c3d4e5f" });
  const own = await server(context, launched, { clientInfo: CODEX });
  await createInitiative(own, null);
  await plantClaim(launched, "reports", { harness: "claude-code", client: "night-shift" });
  const planted = await storedClaim(launched.root);
  await writeFile(claimFile(launched.root), `${JSON.stringify({ ...planted, holder }, null, 2)}\n`);
  const { serveProject } = await import("./fixtures/review-demo.mjs");
  const saved = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = launched.app;
  context.after(() => {
    if (saved === undefined) delete process.env.PRISM_REVIEW_APP_DIR;
    else process.env.PRISM_REVIEW_APP_DIR = saved;
  });
  const { base } = await serveProject(context, launched.root);
  const body = await (await fetch(`${base}/api/agents`)).json();
  const entry = body.agents.find((item) => item.id === `launch:${LAUNCH}`);
  assert.ok(entry, JSON.stringify(body.agents.map((item) => item.id)));
  assert.equal(body.agents.some((item) => item.id === "claim:reports/reports"), false, "the launch holds the claim");
  assert.equal(entry.client, "night-shift");
  assert.equal(entry.label, "Dana on studio-mac");
  assert.equal(entry.harness, "Claude Code");
  assert.equal(entry.name, entry.initiative.title, "a launch entry's name is still its initiative's title");
});
