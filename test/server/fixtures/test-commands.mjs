import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { INITIATIVE, PLANS, command, commitAll, componentProject, node, plannedSlices, slicePlan, workflow, write } from "./components.mjs";
import { isolatedEnv } from "./isolated-env.mjs";
import { defer } from "./teardown.mjs";

// Projects and a real Prism MCP server for the acceptance tests of docs/requirements/test-discovery.md.
// Each test drives the server through its tools, as an agent does, and tells agents apart by the Codex turn metadata of each call,
// which names one host session and the thread of its main agent or of a sub-agent.
// Prism modules load only inside helpers, after a test file has set PLUGIN_DATA.

export { INITIATIVE, PLANS, command, commitAll, node, write };
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const SERVER = path.join(ROOT, "dist/server/mcp.mjs");
export const CODEX = { name: "codex-mcp-client", version: "0.147.0" };
export const CLAUDE_CODE = { name: "claude-code", title: "Claude Code", version: "2.1.331" };
export const SESSION = "019a-test-commands-root";

/** The _meta of a tool call by one agent of the test's host session: the main agent for the root thread, else a sub-agent thread. */
export const agent = (thread) => ({
  sessionId: SESSION,
  threadId: thread,
  "x-codex-turn-metadata": { session_id: SESSION, thread_id: thread, ...(thread === SESSION ? { thread_source: "user" } : { parent_thread_id: SESSION, thread_source: "subagent" }) }
});
export const ORCHESTRATOR = agent(SESSION);
export const DESIGNER = agent("019a-design");
export const IMPLEMENTER = agent("019a-implement");
export const DISCOVERER = agent("019a-discover");

/** A declaration like the components fixture's, with no Test command lines, so every command comes from discovery; web depends on billing through its package.json. */
export const UNCONFIGURED = [
  "## Components",
  "- billing: packages/billing",
  "- shared: packages/shared/",
  "- web: apps/web",
  "- docs: handbook",
  "- shared paths: package-lock.json, config/shared/",
  ""
].join("\n");

export const BILLING_MANIFEST = `${JSON.stringify({ name: "billing", private: true, scripts: { test: "node ../../check.mjs billing" } }, null, 2)}\n`;
export const WEB_MANIFEST = `${JSON.stringify({ name: "web", private: true, scripts: { test: "node ../../check.mjs web" }, dependencies: { billing: "*" } }, null, 2)}\n`;

/** A Git project whose components carry no test command, with package manifests in billing and web, and the root slice of the work initiative. */
export async function discoveryProject(context, { config = workflow({ components: UNCONFIGURED, stack: null }), files = {} } = {}) {
  return componentProject(context, { config, requirements: ["r.md#1"], files: { "packages/billing/package.json": BILLING_MANIFEST, "packages/billing/test/refunds.test.mjs": "// frozen refunds test\n", "apps/web/package.json": WEB_MANIFEST, ...files } });
}

/** The plan of one slice in billing, which freezes billing's test. */
export const BILLING = [{ slug: "billing-totals", component: "billing", requirement: "r.md#1", changes: ["change `packages/billing/index.mjs`: `total` (§1)"], tests: ["packages/billing/test/billing.test.mjs"] }];
/** Two slices in billing, so the second can reuse the first's command. */
export const TWO_BILLING = [
  ...BILLING,
  { slug: "billing-refunds", component: "billing", requirement: "r.md#1", changes: ["change `packages/billing/index.mjs`: `refund` (§2)"], tests: ["packages/billing/test/refunds.test.mjs"] }
];

async function temporary(context, prefix) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  defer(context, () => rm(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * A real Prism MCP server for the project, initialized by a client named by clientInfo, with its own review app folder and plugin data.
 * env adds to or replaces the server's environment; capabilities are the client's initialize capabilities;
 * argv runs the server through a wrapper process whose command line holds these arguments, as a harness started with them would.
 */
// The application folder of the server that prismServer last started for each project, where Prism keeps the record of a person's answer.
const applicationFolders = new Map();

export async function prismServer(context, root, { clientInfo = CODEX, env = {}, capabilities = {}, argv = null } = {}) {
  const app = await temporary(context, "prism-test-commands-app-");
  applicationFolders.set(path.resolve(root), env.PRISM_REVIEW_APP_DIR ?? app);
  const data = env.PLUGIN_DATA ?? await temporary(context, "prism-test-commands-data-");
  const environment = isolatedEnv({ PRISM_REVIEW_APP: "off", PRISM_REVIEW_APP_DIR: app, PLUGIN_DATA: data, CLAUDE_CODE_SESSION_ID: "", PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"), CLAUDE_PROJECT_DIR: root, ...env });
  for (const [name, value] of Object.entries(environment)) if (value === undefined) delete environment[name];
  let child;
  if (argv) {
    const wrapper = path.join(app, "harness.mjs");
    await writeFile(wrapper, `import { spawn } from "node:child_process";\nconst child = spawn(process.execPath, [${JSON.stringify(SERVER)}], { stdio: "inherit" });\nchild.on("exit", (code) => process.exit(code ?? 0));\n`);
    child = spawn(process.execPath, [wrapper, ...argv], { cwd: root, env: environment, stdio: ["pipe", "pipe", "pipe"] });
  } else {
    child = spawn(process.execPath, [SERVER], { cwd: root, env: environment, stdio: ["pipe", "pipe", "pipe"] });
  }
  const waiting = new Map();
  const requests = [];
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method && message.id !== undefined) requests.push(message);
    if (message.id === undefined || !waiting.has(message.id)) return;
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  });
  // A process that the server started and that outlives it may still hold the server's output pipes, which would keep this test process
  // running until its file times out; so once the server exited, or failed to within 30 s and was killed, its pipes are closed here.
  defer(context, async () => {
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      const timer = setTimeout(() => child.kill(), 30000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      child.stdin.end();
    });
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
  });
  let id = 0;
  const send = (method, params) => new Promise((resolve) => {
    id += 1;
    waiting.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const notify = (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  const initialized = await send("initialize", { protocolVersion: "2025-06-18", capabilities, ...(clientInfo ? { clientInfo } : {}) });
  notify("notifications/initialized", {});
  /** The raw JSON-RPC answer of one tool call made by the agent that meta names. */
  const call = (meta, name, args) => send("tools/call", { name, arguments: { projectRoot: root, ...args }, ...(meta ? { _meta: meta } : {}) });
  /** The structured result of a tool call that must succeed. */
  const tool = async (meta, name, args) => {
    const answer = await call(meta, name, args);
    assert.equal(answer.error, undefined, `${name}: ${JSON.stringify(answer.error)}`);
    assert.notEqual(answer.result?.isError, true, `${name}: ${JSON.stringify(answer.result?.structuredContent ?? answer.result)}`);
    return answer.result.structuredContent;
  };
  /** The refusal data of a tool call that must be refused with code. */
  const refused = async (meta, name, args, code) => {
    const answer = await call(meta, name, args);
    const data = answer.error?.data ?? (answer.result?.isError ? answer.result.structuredContent : null);
    assert.ok(data, `${name} was expected to refuse with ${code}, but answered ${JSON.stringify(answer.result?.structuredContent)}`);
    assert.equal(data.code, code, `${name}: ${answer.error?.message ?? JSON.stringify(data)}`);
    return { ...data, message: answer.error?.message ?? data.message ?? "" };
  };
  /** Apply update_initiative operations at the current revision as the agent that meta names. */
  const update = async (meta, operations) => {
    const { revision } = await tool(meta, "get_initiative", { initiative: INITIATIVE });
    return tool(meta, "update_initiative", { initiative: INITIATIVE, expectedRevision: revision, operations });
  };
  /** Answer the client's own requests, such as a harness that reports its sandbox, with the given result. */
  const respond = (request, result) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, result })}\n`);
  return { call, tool, refused, update, send, notify, respond, requests, initialized, data, app };
}

/** Write each planned slice's slice.md, and the overview for several. */
export const writePlan = (root, slices) => plannedSlices(root, slices);

/** The propose_design operation of a slice plan for the root scope. */
export const proposal = (slices) => ({ op: "propose_design", slug: INITIATIVE, operations: slicePlan(slices) });

/** Claim the root scope for design, write the plan, and propose it, as design does; returns the proposal's result. */
export async function propose(server, root, slices, meta = DESIGNER) {
  await writePlan(root, slices);
  await server.update(meta, [{ op: "claim", slug: INITIATIVE }]);
  return server.update(meta, [proposal(slices)]);
}

/** Propose and accept a plan, then start the named slice as the orchestrator. */
export async function plannedAndStarted(server, root, slices, slug = slices[0].slug) {
  await propose(server, root, slices);
  await server.update(ORCHESTRATOR, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
  if (slug) await server.update(ORCHESTRATOR, [{ op: "set_status", slug, status: "in-progress" }]);
}

/** Set the initiative's autonomy before any other coordination change. */
export async function setAutonomy(root, autonomy) {
  const { readCoordinationState, updateCoordinationState } = await import("../../../dist/server/workflow/state.mjs");
  const current = await readCoordinationState({ projectRoot: root, initiative: INITIATIVE });
  await updateCoordinationState({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision ?? null, changes: { settings: { autonomy } } });
}

/** The coordination state, with its pending and closed gates. */
export async function coordination(root) {
  const { readCoordinationState } = await import("../../../dist/server/workflow/state.mjs");
  return (await readCoordinationState({ projectRoot: root, initiative: INITIATIVE })).state ?? {};
}

/** Answer a gate as the person does in the review app. */
export async function answer(root, id, choice, note = null) {
  const { answerUserGate } = await import("../../../dist/server/workflow/state.mjs");
  // The person answers on the machine of the server that asked, so what the review page showed is kept in that server's application folder.
  const folder = applicationFolders.get(path.resolve(root));
  if (!folder) return answerUserGate({ projectRoot: root, initiative: INITIATIVE, id, choice, note });
  const before = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = folder;
  try { return await answerUserGate({ projectRoot: root, initiative: INITIATIVE, id, choice, note }); }
  finally { if (before === undefined) delete process.env.PRISM_REVIEW_APP_DIR; else process.env.PRISM_REVIEW_APP_DIR = before; }
}

/** The arguments of a discovery of billing's command, citing its package manifest. */
export const billingDiscovery = (extra = {}) => ({
  initiative: INITIATIVE,
  slice: INITIATIVE,
  component: "billing",
  command: command("billing"),
  sources: ["packages/billing/package.json"],
  reason: "The package's test script runs check.mjs for billing from the package folder.",
  ...extra
});

/** The JSON of a record file in the checkout, or null. */
export const readJson = async (root, relative) => JSON.parse(await readFile(path.join(root, relative), "utf8").catch(() => "null"));

/** A plain project with one root component, no components declared, and no test command, for root-only cases. */
export async function rootProject(context) {
  return componentProject(context, { config: workflow({ components: null, stack: null }), files: { "package.json": `${JSON.stringify({ scripts: { test: `${node} check.mjs root` } })}\n` }, requirements: ["r.md#1"] });
}


/**
 * verify_slice as the agent that meta names, allowing the command in the review app when Prism asks, as the person would,
 * so a test of what a run records holds whether or not this machine's harness sandbox makes Prism ask.
 */
export async function verifyAllowed(server, root, meta, slice, extra = {}) {
  const first = await server.tool(meta, "verify_slice", { initiative: INITIATIVE, slice, ...extra });
  if (first.status !== "approval_needed") return first;
  await answer(root, first.gateId, "allow");
  return server.tool(meta, "verify_slice", { initiative: INITIATIVE, slice, approvalGate: first.gateId, ...extra });
}

/** Set FAIL_<name> for the servers this test starts afterwards, so that component's check exits 1. */
export function failingFor(context, name) {
  process.env[`FAIL_${name}`] = "1";
  defer(context, () => { delete process.env[`FAIL_${name}`]; });
}
