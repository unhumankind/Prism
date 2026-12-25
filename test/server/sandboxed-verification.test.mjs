import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, CLAUDE_CODE, CODEX, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, ORCHESTRATOR, TWO_BILLING, answer, billingDiscovery, command, commitAll, coordination, discoveryProject, node, plannedAndStarted, prismServer, setAutonomy } from "./fixtures/test-commands.mjs";
import { runLog } from "./fixtures/components.mjs";

// Requirements: docs/requirements/test-discovery.md §9, §16.
// Contract: docs/plans/slice-test-selection/slice.md clauses 26-31.
// A person answers an approval gate only in the review page that Prism opened for them; an answer written anywhere the agent can write allows nothing.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandboxed-verification-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

/** A Claude Code user settings folder and, when given, the project's .claude/settings.json, for a server that Claude Code started. */
async function claudeSettings(context, root, project) {
  const config = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-claude-config-")));
  context.after(() => rm(config, { recursive: true, force: true }));
  if (project !== undefined) {
    await mkdir(path.join(root, ".claude"), { recursive: true });
    await writeFile(path.join(root, ".claude/settings.json"), `${JSON.stringify(project)}\n`);
  }
  return { CLAUDE_CONFIG_DIR: config };
}

// A project whose billing command autonomy decided, the billing slice started, and a server that the given harness started.
async function ready(context, { clientInfo = CODEX, env = {}, project, plan = BILLING, capabilities, argv, beforeServer } = {}) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const settings = clientInfo === CLAUDE_CODE ? await claudeSettings(context, root, project) : {};
  if (beforeServer) await beforeServer(root);
  const server = await prismServer(context, root, { clientInfo, env: { ...settings, ...env }, capabilities, argv });
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery(beforeServer ? { command: `${node} ../../probe.mjs` } : {}));
  await plannedAndStarted(server, root, plan);
  return { root, server };
}

const verify = (server, slice = "billing-totals", extra = {}) => server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice, ...extra });

const POSIX_ONLY = process.platform === "win32" ? "acts as the person through a browser opener stub, which needs a POSIX shell" : false;

/**
 * Browser openers that record each URL Prism opens, and the server environment that puts them first, so a test can act as the person
 * in the review page that Prism opened for them, through the page's write session, the one way a person answers a gate.
 */
async function personBrowser(context) {
  const stubs = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-person-")));
  context.after(() => rm(stubs, { recursive: true, force: true }));
  const opened = path.join(stubs, "opened.txt");
  for (const name of ["xdg-open", "open"]) {
    await writeFile(path.join(stubs, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`);
    await chmod(path.join(stubs, name), 0o755);
  }
  return { opened, env: { PATH: `${stubs}${path.delimiter}${process.env.PATH}`, DISPLAY: ":0" } };
}

async function eventually(check, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check().catch(() => null);
    if (value) return value;
    if (Date.now() > deadline) throw new Error("The condition did not hold in time.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function page(url, route, body, headers = {}) {
  const response = await fetch(`${url.replace(/\/$/, "")}/${route}`, body === undefined ? { headers } : { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: response.status, json: await response.json().catch(() => null) };
}

/** Answer a gate as the person does: open the review page that Prism presents, take its write session, and apply the gate's answer action there. */
async function answerInReviewApp(server, browser, id, choice) {
  await server.tool(IMPLEMENTER, "present_review", {});
  const url = (await eventually(async () => (await readFile(browser.opened, "utf8")).trim())).split("\n").at(-1);
  const base = /^(.*\/session\/[^/#?]+)/.exec(url)?.[1] ?? new URL(".", url).href;
  const grant = new URLSearchParams(new URL(url).hash.slice(1)).get("write");
  assert.ok(grant, "the page Prism opened for the person carries a write grant");
  const session = await page(base, "api/write-session", { grant });
  assert.equal(session.status, 200, JSON.stringify(session.json));
  const headers = { "X-Prism-Write": session.json.token };
  const target = `gate:${INITIATIVE}/${id}`;
  const listed = await page(base, `api/actions?target=${encodeURIComponent(target)}`, undefined, headers);
  const action = listed.json?.actions?.find((item) => item.id === "gate.answer");
  assert.ok(action?.available, `the review page offers to answer ${id}: ${JSON.stringify(listed.json)}`);
  const applied = await page(base, "api/actions/apply", { action: "gate.answer", target, input: { choice }, revision: action.revision }, headers);
  assert.equal(applied.status, 200, JSON.stringify(applied.json));
}

test("clauses 26, 27: a Claude Code session without its sandbox runs the recorded command without asking", async (context) => {
  const runs = await runLog(context);
  const { root, server } = await ready(context, { clientInfo: CLAUDE_CODE, project: { sandbox: { enabled: false } } });
  const passed = await verify(server);
  assert.equal(passed.status, "passed", passed.outputTail ?? passed.message);
  assert.deepEqual(passed.sandbox, { state: "none", harness: "Claude Code", source: "settings", kept: "none" });
  assert.deepEqual((await coordination(root)).pending ?? [], [], "nothing was asked");
  assert.deepEqual((await runs()).map((entry) => entry.name), ["billing"]);
  const run = JSON.parse(await readFile(path.join(root, passed.run), "utf8"));
  assert.deepEqual(run.sandbox, passed.sandbox);
});

test("clause 26: Claude Code without any sandbox setting runs without its sandbox", async (context) => {
  const { server } = await ready(context, { clientInfo: CLAUDE_CODE });
  const passed = await verify(server);
  assert.equal(passed.status, "passed", passed.message);
  assert.equal(passed.sandbox.state, "none");
});

test("clauses 26, 28: a server that runs inside the harness's sandbox runs the command as it is", async (context) => {
  for (const env of [{ SANDBOX_RUNTIME: "1" }, { CODEX_SANDBOX: "seatbelt" }]) {
    const { server } = await ready(context, { env });
    const passed = await verify(server);
    assert.equal(passed.status, "passed", passed.message);
    assert.deepEqual(passed.sandbox, { state: "sandboxed", harness: "codex-mcp-client", source: "inherited", kept: "inherited" });
  }
});

test("clause 26: PRISM_HARNESS_SANDBOX in the server's environment states the sandbox for any harness", async (context) => {
  const other = { name: "another-harness", version: "1.0.0" };
  const none = await ready(context, { clientInfo: other, env: { PRISM_HARNESS_SANDBOX: "none" } });
  const ran = await verify(none.server);
  assert.equal(ran.status, "passed", ran.message);
  assert.deepEqual(ran.sandbox, { state: "none", harness: "another-harness", source: "environment", kept: "none" });
  const inherited = await ready(context, { clientInfo: other, env: { PRISM_HARNESS_SANDBOX: "inherited" } });
  assert.deepEqual((await verify(inherited.server)).sandbox, { state: "sandboxed", harness: "another-harness", source: "environment", kept: "inherited" });
  const sandboxed = await ready(context, { clientInfo: other, env: { PRISM_HARNESS_SANDBOX: "sandboxed" } });
  const asked = await verify(sandboxed.server);
  assert.equal(asked.status, "approval_needed", asked.message);
  assert.deepEqual(asked.sandbox, { state: "sandboxed", harness: "another-harness", source: "environment", kept: null, reason: "sandboxed" });
});

test("clauses 26, 30, 31: a harness whose sandbox Prism cannot tell asks once for each command and folder on this machine", { skip: POSIX_ONLY }, async (context) => {
  const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-ask-data-")));
  context.after(() => rm(data, { recursive: true, force: true }));
  const browser = await personBrowser(context);
  const { root, server } = await ready(context, { env: { PLUGIN_DATA: data, ...browser.env }, plan: TWO_BILLING });
  const asked = await verify(server);
  assert.equal(asked.status, "approval_needed");
  assert.deepEqual(asked.sandbox, { state: "unknown", harness: "codex-mcp-client", source: "none", kept: null, reason: "unknown" });
  const gate = (await coordination(root)).pending.find((pending) => pending.id === asked.gateId);
  assert.ok(gate.question.includes(command("billing")) && gate.question.includes("packages/billing"));
  assert.match(gate.context, /sandbox/i);
  await answerInReviewApp(server, browser, asked.gateId, "allow");
  const passed = await verify(server, "billing-totals", { approvalGate: asked.gateId });
  assert.equal(passed.status, "passed", passed.message);
  assert.equal(passed.sandbox.kept, "approved");
  await server.update(ORCHESTRATOR, [{ op: "set_status", slug: "billing-refunds", status: "in-progress" }]);
  const again = await verify(server, "billing-refunds");
  assert.equal(again.status, "passed", "the same command in the same folder runs without asking again on this machine");
  assert.equal(again.sandbox.kept, "approved");
});

test("clause 30: a declined command does not run", async (context) => {
  const runs = await runLog(context);
  const { root, server } = await ready(context);
  const asked = await verify(server);
  await answer(root, asked.gateId, "decline");
  const declined = await verify(server, "billing-totals", { approvalGate: asked.gateId });
  assert.equal(declined.status, "declined");
  assert.deepEqual(await runs(), []);
});

test("clauses 29, 30, 31: a Claude Code session with its sandbox on asks once for each command and folder, whatever its limits, and the allowed command runs outside any sandbox", { skip: POSIX_ONLY }, async (context) => {
  const outside = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-outside-")));
  context.after(() => rm(outside, { recursive: true, force: true }));
  // The probe passes only when it can write outside the project, which no sandbox of Prism's own would allow.
  const probe = [
    'import { writeFileSync } from "node:fs";',
    `try { writeFileSync(${JSON.stringify(path.join(outside, "written"))}, "x"); } catch { process.exit(1); }`,
    ""
  ].join("\n");
  for (const sandbox of [{ enabled: true }, { enabled: true, network: { allowedDomains: ["registry.npmjs.org"] } }]) {
    const browser = await personBrowser(context);
    const { root, server } = await ready(context, { clientInfo: CLAUDE_CODE, project: { sandbox }, env: browser.env, beforeServer: async (root) => { await writeFile(path.join(root, "probe.mjs"), probe); commitAll(root, "add the probe"); } });
    const asked = await verify(server);
    assert.equal(asked.status, "approval_needed", asked.message);
    assert.deepEqual(asked.sandbox, { state: "sandboxed", harness: "Claude Code", source: "settings", kept: null, reason: "sandboxed" });
    const gate = (await coordination(root)).pending.find((pending) => pending.id === asked.gateId);
    assert.match(gate.context, /sandbox/i);
    assert.match(gate.context, /outside/i);
    await answerInReviewApp(server, browser, asked.gateId, "allow");
    const passed = await verify(server, "billing-totals", { approvalGate: asked.gateId });
    assert.equal(passed.status, "passed", passed.outputTail ?? passed.message);
    assert.deepEqual(passed.sandbox, { state: "sandboxed", harness: "Claude Code", source: "settings", kept: "approved" });
    const run = JSON.parse(await readFile(path.join(root, passed.run), "utf8"));
    assert.deepEqual(run.sandbox, passed.sandbox);
    await rm(path.join(outside, "written"), { force: true });
  }
});

test("clause 26: a Claude Code process started with --settings has settings Prism cannot read, so Prism asks", { skip: process.platform === "win32" ? "reads the parent's command line on Linux and macOS" : false }, async (context) => {
  const { server } = await ready(context, { clientInfo: CLAUDE_CODE, project: { sandbox: { enabled: false } }, argv: ["--settings", "{\"sandbox\":{\"enabled\":true}}"] });
  const asked = await verify(server);
  assert.equal(asked.status, "approval_needed");
  assert.deepEqual(asked.sandbox, { state: "unknown", harness: "Claude Code", source: "settings", kept: null, reason: "unknown" });
});

test("clause 26: a harness that reports its sandbox policy over MCP decides the state", async (context) => {
  for (const [policy, expected] of [[{ type: "danger-full-access" }, { status: "passed", state: "none" }], [{ type: "workspace-write" }, { status: "approval_needed", state: "sandboxed", reason: "sandboxed" }], [{ type: "read-only" }, { status: "approval_needed", state: "sandboxed", reason: "sandboxed" }]]) {
    const root = await discoveryProject(context);
    await setAutonomy(root, "full");
    const server = await prismServer(context, root);
    assert.ok(server.initialized.result.capabilities.experimental?.["codex/sandbox-state"], "Prism offers to receive the harness's sandbox state");
    const reported = await server.send("codex/sandbox-state/update", { sandboxPolicy: policy, sandboxCwd: root });
    assert.equal(reported.error, undefined);
    await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
    await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
    await plannedAndStarted(server, root, BILLING);
    const result = await verify(server);
    assert.equal(result.status, expected.status, result.message);
    assert.equal(result.sandbox.state, expected.state);
    assert.equal(result.sandbox.source, "harness");
    if (expected.reason) assert.equal(result.sandbox.reason, expected.reason);
  }
});

test("clause 30: without a record store, an answer written into the project's coordination state allows nothing, while the person's answer in the review app does", { skip: POSIX_ONLY }, async (context) => {
  const runs = await runLog(context);
  const browser = await personBrowser(context);
  const { root, server } = await ready(context, { env: { PRISM_HARNESS_SANDBOX: "sandboxed", ...browser.env } });
  const asked = await verify(server);
  assert.equal(asked.status, "approval_needed", asked.message);
  // The sandboxed agent may write in the project, where the coordination state lives without a record store, so it writes the review app's answer itself.
  const file = path.join(root, ".prism/initiatives", INITIATIVE, "state.json");
  const state = JSON.parse(await readFile(file, "utf8"));
  const forged = state.pending.find((item) => item.id === asked.gateId);
  assert.ok(forged, "the approval gate is in the project's coordination state");
  forged.answer = { choice: "allow", note: null, via: "browser", answeredAt: new Date().toISOString() };
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`);
  const refused = await verify(server, "billing-totals", { approvalGate: asked.gateId });
  assert.equal(refused.status, "approval_needed", `an answer the agent wrote allowed the command: ${JSON.stringify(refused.sandbox ?? refused.message)}`);
  assert.deepEqual(refused.sandbox, { state: "sandboxed", harness: "codex-mcp-client", source: "environment", kept: null, reason: "sandboxed" });
  assert.notEqual(refused.gateId, asked.gateId, "Prism asks the person again with a new gate");
  const pending = (await coordination(root)).pending ?? [];
  assert.ok(!pending.some((item) => item.id === asked.gateId), "the gate with the written answer no longer waits");
  assert.ok(pending.some((item) => item.id === refused.gateId && !item.answer), "the new gate waits for the person");
  assert.deepEqual(await runs(), [], "no command ran on an answer the agent wrote");
  await answerInReviewApp(server, browser, refused.gateId, "allow");
  const passed = await verify(server, "billing-totals", { approvalGate: refused.gateId });
  assert.equal(passed.status, "passed", passed.outputTail ?? passed.message);
  assert.deepEqual(passed.sandbox, { state: "sandboxed", harness: "codex-mcp-client", source: "environment", kept: "approved" });
  assert.deepEqual((await runs()).map((entry) => entry.name), ["billing"]);
});
