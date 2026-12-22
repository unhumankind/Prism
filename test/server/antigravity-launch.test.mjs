import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { launchFixture, writeStub } from "./fixtures/launched-sessions.mjs";
import { INITIATIVE, actionOf, apply, get, listing, pageSession, startActionReview } from "./fixtures/review-actions.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";
import { OWN_INTEGRATION_IDS, OWN_INTEGRATION_REASON } from "../../dist/server/session/acp-agents.mjs";
import { askerState } from "../../dist/server/session/asker-sessions.mjs";
import { prismToolAllow } from "../../dist/server/session/host-adapters/acp.mjs";
import {
  HOSTS,
  LAUNCH_NOTE,
  STRIPPED_VARIABLES,
  hostArguments,
  hostAvailability,
  hostConversation,
  hostEnvironment,
  resumeCommandOf
} from "../../dist/server/session/launch-hosts.mjs";
import {
  listLaunches,
  startAskerResume,
  startLaunch,
  startMigrationLaunch,
  withdrawSessionQuestions
} from "../../dist/server/session/launched-sessions.mjs";
import { forgetRunOptions, readRunOptions } from "../../dist/server/session/run-options.mjs";
import { readCoordinationState } from "../../dist/server/workflow/state.mjs";
import { migrationRunHost } from "../../dist/server/workflow/migration-runs.mjs";

const posixOnly = process.platform === "win32" ? "the fake agy executable runs through a shebang" : false;
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const AGENT_HOOK = path.join(ROOT, "dist/hooks/record-call-agent.mjs");
const MCP_SERVER = path.join(ROOT, "dist/server/mcp.mjs");
const AGENT_SESSION_ID = "11111111-2222-4333-8444-555555555555";

const DEFAULT_CONFIG_OPTIONS = [
  {
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: "ask",
    options: [
      { value: "ask", name: "Ask" },
      { value: "auto", name: "Auto", description: "Automatically approve routine tool calls" },
      { value: "bypassPermissions", name: "Bypass", description: "Bypass all checks" }
    ]
  },
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "gemini-3-pro",
    options: [
      { value: "gemini-3-pro", name: "Gemini 3 Pro", description: "Default balanced flagship" },
      { value: "gemini-3-flash", name: "Gemini 3 Flash", description: "Fast coordinator tier" }
    ]
  },
  {
    id: "effort",
    name: "Thinking level",
    category: "thought_level",
    type: "select",
    currentValue: "medium",
    options: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" }
    ]
  }
];

const AGY_STUB = String.raw`#!${process.execPath}
const fs = require("node:fs");
const argv = process.argv.slice(2);
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const plan = readJson(process.env.PRISM_AGY_PLAN, {});
const plugins = readJson(process.env.PRISM_AGY_PLUGINS, []);
const logFile = process.env.PRISM_AGY_LOG;
const log = (entry) => { if (logFile) fs.appendFileSync(logFile, JSON.stringify({ pid: process.pid, ...entry }) + "\n"); };
const watchedVars = ${JSON.stringify([...STRIPPED_VARIABLES, "GIT_CONFIG_PARAMETERS", "ANTIGRAVITY_CONFIG_DIR", "PRISM_LAUNCH"])};
const envSnapshot = Object.fromEntries(watchedVars.map((name) => [name, process.env[name] ?? null]));
log({ kind: "run", argv, cwd: process.cwd(), env: envSnapshot });

if (argv[0] === "plugin" && argv[1] === "list") {
  if (plan.pluginStderr) process.stderr.write(plan.pluginStderr + "\n");
  if (plan.pluginCode && plan.pluginCode !== 0) process.exit(plan.pluginCode);
  process.stdout.write(plan.pluginRaw !== undefined ? plan.pluginRaw : JSON.stringify(plugins) + "\n");
  process.exit(0);
}

if (argv[0] !== "acp") {
  process.stderr.write("Unsupported subcommand: " + argv.join(" ") + "\n");
  process.exit(2);
}

const out = (message) => process.stdout.write(JSON.stringify(message) + "\n");
let options = Array.isArray(plan.configOptions) ? JSON.parse(JSON.stringify(plan.configOptions)) : ${JSON.stringify(DEFAULT_CONFIG_OPTIONS)};
let heldPromptId = null;
let permissionQueue = Array.isArray(plan.permissions) ? [...plan.permissions] : [];
let activePermission = null;

function askNextOrFinish(promptId) {
  if (permissionQueue.length > 0) {
    const next = permissionQueue.shift();
    const askId = next.id ?? ("ask-" + (10 - permissionQueue.length));
    activePermission = { askId, promptId, permission: next };
    out({
      jsonrpc: "2.0",
      id: askId,
      method: "session/request_permission",
      params: {
        sessionId: plan.sessionId ?? ${JSON.stringify(AGENT_SESSION_ID)},
        toolCall: {
          toolCallId: next.toolCallId ?? "tc-1",
          title: next.title,
          kind: next.kind ?? "other",
          ...(next.rawInput === undefined ? {} : { rawInput: next.rawInput })
        },
        options: next.options ?? [
          { optionId: "yes", name: "Allow once", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "no", name: "Reject", kind: "reject_once" }
        ]
      }
    });
    return;
  }
  if (!plan.hold) {
    out({
      jsonrpc: "2.0",
      id: promptId,
      result: { stopReason: plan.stopReason ?? "end_turn", usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 } }
    });
  } else {
    heldPromptId = promptId;
  }
}

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    log({ kind: "input", message });
    const { id, method, params } = message;
    if (method === undefined) {
      if (activePermission && id === activePermission.askId) {
        log({ kind: "permission-answer", title: activePermission.permission.title, outcome: message.result?.outcome ?? null });
        const promptId = activePermission.promptId;
        activePermission = null;
        askNextOrFinish(promptId);
      }
      continue;
    }
    if (method === "initialize") {
      out({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: plan.protocolVersion ?? 1,
          agentInfo: { name: "Antigravity", version: plan.version ?? "1.2.3" },
          agentCapabilities: {
            loadSession: plan.load === true,
            promptCapabilities: { embeddedContext: true },
            sessionCapabilities: { close: {}, ...(plan.resume === false ? {} : { resume: {} }) }
          },
          authMethods: plan.authMethods ?? [{ id: "google", name: "Google sign-in", description: "Sign in with Google" }]
        }
      });
    } else if (method === "session/new") {
      if (plan.authRequired) {
        out({ jsonrpc: "2.0", id, error: { code: -32000, message: "Authentication required" } });
      } else {
        out({ jsonrpc: "2.0", id, result: { sessionId: plan.sessionId ?? ${JSON.stringify(AGENT_SESSION_ID)}, configOptions: options } });
      }
    } else if (method === "session/resume" || method === "session/load") {
      if (plan.authRequired) {
        out({ jsonrpc: "2.0", id, error: { code: -32000, message: "Authentication required" } });
      } else {
        out({ jsonrpc: "2.0", id, result: { configOptions: options } });
      }
    } else if (method === "session/set_config_option") {
      options = options.map((entry) => (entry.id === params.configId ? { ...entry, currentValue: params.value } : entry));
      out({ jsonrpc: "2.0", id, result: { configOptions: options } });
    } else if (method === "session/close") {
      out({ jsonrpc: "2.0", id, result: {} });
    } else if (method === "session/prompt") {
      askNextOrFinish(id);
    } else if (method === "session/cancel") {
      if (heldPromptId !== null) {
        out({ jsonrpc: "2.0", id: heldPromptId, result: { stopReason: "cancelled" } });
        heldPromptId = null;
      }
    } else if (id !== undefined) {
      out({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
    }
  }
});
process.stdin.on("end", () => {
  log({ kind: "closed" });
  process.exit(0);
});
process.stdin.on("error", () => {});
`;

async function antigravityFixture(context, { plan = {}, plugins = [{ name: "prism", version: "0.0.1", enabled: true }], dialog = { code: 0 } } = {}) {
  forgetRunOptions();
  const base = await launchFixture(context, { hosts: [], dialog });
  await writeStub(base.bin, "agy", AGY_STUB);
  const scratch = path.dirname(base.app);
  const agyConfig = path.join(scratch, "agy-config");
  const agyAppData = path.join(scratch, "agy-appdata");
  await mkdir(agyConfig, { recursive: true });
  await mkdir(agyAppData, { recursive: true });
  const planFile = path.join(scratch, "agy-plan.json");
  const pluginsFile = path.join(scratch, "agy-plugins.json");
  const logFile = path.join(scratch, "agy-log.jsonl");
  const setPlan = (value) => writeFile(planFile, JSON.stringify(value));
  const setPlugins = (value) => writeFile(pluginsFile, JSON.stringify(value));
  await setPlan(plan);
  await setPlugins(plugins);
  const env = {
    ...base.env,
    ANTIGRAVITY_CONFIG_DIR: agyConfig,
    ANTIGRAVITY_APP_DATA_DIR: agyAppData,
    ANTIGRAVITY_CONVERSATION_ID: "foreign-conv",
    ANTIGRAVITY_SESSION_ID: "foreign-session",
    ANTIGRAVITY_PLUGIN_ROOT: "/tmp/foreign-plugin",
    ANTIGRAVITY_PLUGIN_DATA: "/tmp/foreign-plugin-data",
    ANTIGRAVITY_REMOTE: "true",
    JETSKI_REMOTE_AGENT: "1",
    JULES_SESSION_ID: "foreign-jules",
    PLUGIN_ROOT: "/tmp/foreign-root",
    PLUGIN_DATA: "/tmp/foreign-data",
    PRISM_AGY_PLAN: planFile,
    PRISM_AGY_PLUGINS: pluginsFile,
    PRISM_AGY_LOG: logFile
  };
  const entries = () => (existsSync(logFile) ? readFileSync(logFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  let review = null;
  const startReview = async () => {
    if (review) return review;
    const saved = { ...process.env };
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, env, saved.PLUGIN_DATA ? { PLUGIN_DATA: saved.PLUGIN_DATA } : {});
    context.after(() => {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, saved);
    });
    const started = await startActionReview(context, base.root);
    const headers = await pageSession(started.review, started.opened);
    review = { ...started, headers };
    return review;
  };
  return { ...base, env, agyConfig, agyAppData, setPlan, setPlugins, entries, startReview };
}

test("HOSTS, availability, ACP dedup, and resumeCommandOf register Antigravity cleanly", { skip: posixOnly }, async (t) => {
  assert.ok(HOSTS.some((entry) => entry.host === "antigravity" && entry.label === "Antigravity" && entry.executable === "agy"));
  assert.equal(OWN_INTEGRATION_IDS.has("antigravity-acp"), true);
  assert.match(OWN_INTEGRATION_REASON, /Antigravity/);
  assert.equal(resumeCommandOf("antigravity", AGENT_SESSION_ID), `agy --conversation ${AGENT_SESSION_ID}`);
  assert.equal(resumeCommandOf("antigravity", "bad session id"), null);

  const s = await antigravityFixture(t);
  const available = await hostAvailability({ env: s.env, acp: false });
  assert.equal(available.find((entry) => entry.host === "antigravity")?.available, true);

  const without = await launchFixture(t, { hosts: [] });
  const unavailable = await hostAvailability({ env: without.env, acp: false });
  assert.deepEqual(unavailable.find((entry) => entry.host === "antigravity"), {
    host: "antigravity",
    label: "Antigravity",
    available: false,
    executable: null,
    reason: "Antigravity was not found: no agy executable on PATH."
  });
});

test("readRunOptions checks Antigravity plugin readiness, sign-in errors, mcpServers: [], coordinator options, and subagent tiers", { skip: posixOnly }, async (t) => {
  const s = await antigravityFixture(t);

  await s.setPlugins([]);
  const missing = await readRunOptions({ host: "antigravity", purpose: "coordinator", checkout: s.root, env: s.env });
  assert.equal(missing.state, "failed");
  assert.match(missing.reason, /Settings -> Harnesses/);

  await s.setPlugins([{ name: "prism", version: "0.0.1", enabled: false }]);
  const disabled = await readRunOptions({ host: "antigravity", purpose: "coordinator", checkout: s.root, env: s.env });
  assert.equal(disabled.state, "failed");
  assert.match(disabled.reason, /disabled/i);

  await s.setPlugins([{ name: "prism", version: "0.0.1", enabled: true }]);
  await s.setPlan({ authRequired: true });
  const signIn = await readRunOptions({ host: "antigravity", purpose: "coordinator", checkout: s.root, env: s.env });
  assert.equal(signIn.state, "sign-in");
  assert.match(signIn.reason, /Google sign-in/);

  await s.setPlan({});
  forgetRunOptions();
  const coordinator = await readRunOptions({ host: "antigravity", purpose: "coordinator", model: "gemini-3-flash", effort: "high", checkout: s.root, env: s.env });
  assert.equal(coordinator.state, "ready", coordinator.reason);
  assert.deepEqual(coordinator.source.version, "1.2.3");
  assert.deepEqual(coordinator.options.find((opt) => opt.id === "model").values.map((v) => v.value), [null, "gemini-3-pro", "gemini-3-flash"]);
  assert.deepEqual(coordinator.options.find((opt) => opt.id === "effort").values.map((v) => v.value), [null, "low", "medium", "high"]);

  const acpNewCalls = s.entries().filter((entry) => entry.kind === "input" && entry.message.method === "session/new");
  assert.ok(acpNewCalls.length >= 1);
  assert.deepEqual(acpNewCalls.at(-1).message.params.mcpServers, [], "Antigravity coordinator probe sends mcpServers: []");

  const acpCallsBeforeAgents = s.entries().filter((entry) => entry.kind === "run" && entry.argv[0] === "acp").length;
  const agents = await readRunOptions({ host: "antigravity", purpose: "agents", model: "flash", checkout: s.root, env: s.env });
  assert.equal(agents.state, "ready");
  assert.deepEqual(agents.options.find((opt) => opt.id === "model").values.map((v) => v.value), [null, "flash_lite", "flash", "pro"]);
  assert.equal(agents.options.find((opt) => opt.id === "model").chosen.state, "offered");
  assert.equal(agents.options.find((opt) => opt.id === "effort").chosen.state, "offered");
  assert.equal(s.entries().filter((entry) => entry.kind === "run" && entry.argv[0] === "acp").length, acpCallsBeforeAgents, "purpose agents does not spawn agy acp");

  const badEffort = await readRunOptions({ host: "antigravity", purpose: "agents", model: "pro", effort: "high", checkout: s.root, env: s.env });
  assert.equal(badEffort.options.find((opt) => opt.id === "effort").chosen.state, "not-offered");
  assert.match(badEffort.options.find((opt) => opt.id === "effort").chosen.reason, /chooses the effort/);
  assert.equal(s.entries().filter((entry) => entry.kind === "run" && entry.argv[0] === "acp").length, acpCallsBeforeAgents, "bad agent effort check only verifies plugin readiness, not agy acp");
});

test("read-only format migrations refuse antigravity everywhere", { skip: posixOnly }, async (t) => {
  const s = await antigravityFixture(t);
  assert.throws(() => hostArguments({ host: "antigravity", hostSessionId: null, resume: false, access: "read-only" }), /read-only format migration/);
  assert.throws(() => hostConversation("antigravity", { checkout: s.root, access: "read-only", send: () => {}, closeInput: () => {} }), /read-only format migration/);
  await assert.rejects(startMigrationLaunch({ projectRoot: s.root, migrationRun: "run-0123456789abcdef", host: "antigravity", access: "read-only", env: s.env }), /read-only format migration/);
  const picked = await migrationRunHost(s.env);
  assert.equal(picked.host, null, "migrationRunHost never falls back to antigravity");
});

test("startLaunch enforces plugin readiness, isolates env, sends mcpServers: [], auto-allows Prism tools, and forwards external permissions", { skip: posixOnly }, async (t) => {
  const s = await antigravityFixture(t, {
    plan: {
      permissions: [
        { id: "p-prism-1", title: "mcp_prism-review_get_initiative", kind: "other", rawInput: { initiative: INITIATIVE } },
        { id: "p-prism-2", title: "prism_prism-review/get_skill", kind: "other", rawInput: { name: "orchestrate" } },
        { id: "p-ext", title: "Write probe.txt", kind: "edit", rawInput: { path: "probe.txt" } }
      ]
    }
  });

  await s.setPlugins([]);
  await assert.rejects(
    startLaunch({ projectRoot: s.root, initiative: INITIATIVE, host: "antigravity", env: s.env }),
    (error) => error.code === "host_unavailable" && /Settings -> Harnesses/.test(error.message)
  );

  await s.setPlugins([{ name: "prism", version: "0.0.1", enabled: true }]);
  const { updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const current = await readCoordinationState({ projectRoot: s.root, initiative: INITIATIVE });
  await updateCoordinationState({
    projectRoot: s.root,
    initiative: INITIATIVE,
    expectedRevision: current.revision,
    changes: { settings: { host: "antigravity", models: { antigravity: { coordinator: { model: "gemini-3-flash", effort: "high" } } } } }
  });
  const review = await s.startReview();
  const launched = await apply(review.base, { action: "launch.run", target: `initiative:${INITIATIVE}`, input: {}, revision: null }, review.headers);
  assert.equal(launched.status, 200, launched.text);
  const id = launched.json.launch.id;
  assert.equal(launched.json.launch.host, "antigravity");

  const pendingPermissions = await settled(async () => (await get(review.base, "api/entity?ref=attention")).json.data.permissions ?? [], (list) => list.length > 0);
  assert.equal(pendingPermissions.length, 1, "the two Prism tool permissions were auto-allowed before reaching Attention");
  assert.match(pendingPermissions[0].action, /Write probe\.txt/);

  const approved = await apply(review.base, {
    action: "launch.permission",
    target: `launch:${id}`,
    input: { request: pendingPermissions[0].id, decision: "approve" },
    revision: null
  }, review.headers);
  assert.equal(approved.status, 200, approved.text);

  const view = await settled(async () => (await get(review.base, "api/launches")).json.launches.find((item) => item.id === id), (item) => item && !["running", "waiting"].includes(item.state));
  assert.equal(view.host, "antigravity");
  assert.deepEqual(view.resumeCommand, { command: `agy --conversation ${AGENT_SESSION_ID}`, cwd: s.root });

  const record = JSON.parse(await readFile(path.join(s.app, "launches", id, "launch.json"), "utf8"));
  assert.equal(record.hostSessionId, AGENT_SESSION_ID);
  assert.equal(record.runs.at(-1).ownToolAllows, 2);

  const acpRuns = s.entries().filter((entry) => entry.kind === "run" && entry.argv[0] === "acp" && entry.env.PRISM_LAUNCH === id);
  assert.equal(acpRuns.length, 1);
  for (const name of STRIPPED_VARIABLES) assert.equal(acpRuns[0].env[name], null, `${name} is stripped before launching agy acp`);
  assert.equal(acpRuns[0].env.ANTIGRAVITY_CONFIG_DIR, s.agyConfig, "ANTIGRAVITY_CONFIG_DIR is preserved");

  const acpPid = acpRuns[0].pid;
  const inputs = s.entries().filter((entry) => entry.kind === "input" && entry.pid === acpPid && entry.message.method);
  const opened = inputs.find((entry) => entry.message.method === "session/new");
  assert.deepEqual(opened.message.params.mcpServers, [], "launched agy acp uses plugin MCP server instead of injecting duplicate mcpServers");
  const configSets = inputs.filter((entry) => entry.message.method === "session/set_config_option").map((entry) => [entry.message.params.configId, entry.message.params.value]);
  assert.deepEqual(configSets, [["mode", "auto"], ["model", "gemini-3-flash"], ["effort", "high"]]);
  const prompt = inputs.find((entry) => entry.message.method === "session/prompt");
  assert.equal(prompt.message.params.prompt[0].text, `/orchestrate ${INITIATIVE}`);
  assert.equal(prompt.message.params.prompt[1].text, LAUNCH_NOTE);

  const answers = s.entries().filter((entry) => entry.kind === "permission-answer");
  assert.deepEqual(answers.map((a) => [a.title, a.outcome]), [
    ["mcp_prism-review_get_initiative", { outcome: "selected", optionId: "yes" }],
    ["prism_prism-review/get_skill", { outcome: "selected", optionId: "yes" }],
    ["Write probe.txt", { outcome: "selected", optionId: "yes" }]
  ]);
});

test("askerState detects Antigravity brain .lock, startAskerResume uses session/resume with mcpServers: [], and withdrawSessionQuestions closes no-result gates", { skip: posixOnly }, async (t) => {
  const s = await antigravityFixture(t, { dialog: { code: 0 } });
  const convId = "conv-asker-1";
  const brainDir = path.join(s.agyAppData, "brain", convId);
  await mkdir(brainDir, { recursive: true });
  const lockFile = path.join(brainDir, ".lock");

  const kept = { host: "antigravity", sessionId: convId, launch: null, checkout: s.root, initiative: INITIATIVE, askedAt: new Date().toISOString() };
  const askerInfo = { known: true, harness: "Antigravity", machine: "devbox", cloud: false, launched: false, held: false };

  await writeFile(lockFile, "locked");
  assert.deepEqual(await askerState(askerInfo, kept, s.env), { state: "open", reason: null });
  await rm(lockFile);
  assert.deepEqual(await askerState(askerInfo, kept, s.env), { state: "not-running", reason: null });

  const resumed = await startAskerResume({
    checkout: s.root,
    host: "antigravity",
    hostSessionId: convId,
    resume: { gate: "gate-0123456789abcdef", initiative: INITIATIVE, artifact: null },
    env: s.env
  });
  const resumeId = resumed.launch.id;
  await settled(async () => {
    const record = JSON.parse(await readFile(path.join(s.app, "launches", resumeId, "launch.json"), "utf8").catch(() => "null"));
    return record?.runs?.at(-1)?.endedAt ?? null;
  }, Boolean);

  const resumeInputs = s.entries().filter((entry) => entry.kind === "input" && entry.message.method);
  const resumeCall = resumeInputs.find((entry) => entry.message.method === "session/resume");
  assert.ok(resumeCall, "startAskerResume called session/resume");
  assert.equal(resumeCall.message.params.sessionId, convId);
  assert.deepEqual(resumeCall.message.params.mcpServers, []);
  const resumePrompt = resumeInputs.find((entry) => entry.message.method === "session/prompt");
  assert.match(resumePrompt.message.params.prompt[0].text, /gate-0123456789abcdef/);

  // A normal launch ending without a Prism result opens a no-result gate; wait until settled in listLaunches before withdrawSessionQuestions.
  forgetRunOptions();
  const launchEnv = { ...s.env };
  const { launch } = await startLaunch({ projectRoot: s.root, initiative: INITIATIVE, host: "antigravity", env: launchEnv });
  const ended = await settled(async () => {
    const view = (await listLaunches({ projectRoot: s.root, env: launchEnv })).launches.find((item) => item.id === launch.id);
    return view && !["running", "waiting"].includes(view.state) ? view : null;
  }, Boolean, { timeout: 20000 });
  assert.equal(ended.state, "ended-without-result");
  assert.ok(ended.questionGate, "launch ending without a result recorded a no-result gate");
  assert.equal(launch.host, "antigravity");

  const withdrew = await withdrawSessionQuestions({ sessionId: AGENT_SESSION_ID, env: launchEnv });
  assert.equal(withdrew, true);
  const after = await readCoordinationState({ projectRoot: s.root, initiative: INITIATIVE });
  assert.equal((after.state?.pending ?? []).some((g) => g.id === ended.questionGate), false, "no-result gate was withdrawn when Antigravity session started again");
});

test("get_coordination_state returns childAgents with Antigravity host and configured model tiers when called via Antigravity ticket", { skip: posixOnly }, async (t) => {
  const s = await antigravityFixture(t);
  const convId = "agy-child-agents-root";
  const env = { ...s.env, PRISM_REVIEW_APP: "off", PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"), CLAUDE_PROJECT_DIR: s.root };
  delete env.JULES_SESSION_ID;
  delete env.JETSKI_REMOTE_AGENT;
  delete env.ANTIGRAVITY_REMOTE;

  const { execFileSync } = await import("node:child_process");
  const { updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const before = await readCoordinationState({ projectRoot: s.root, initiative: INITIATIVE });
  await updateCoordinationState({
    projectRoot: s.root,
    initiative: INITIATIVE,
    expectedRevision: before.revision,
    changes: {
      settings: {
        host: "antigravity",
        models: {
          antigravity: {
            designImplementation: { model: "flash" },
            codeReview: { model: "pro" },
            securityReview: { model: "pro" },
            gateSummary: { model: "flash_lite" }
          }
        }
      }
    }
  });

  const child = spawn(process.execPath, [MCP_SERVER], { cwd: s.root, env, stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.resume();
  const pending = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  });
  defer(t, () => new Promise((resolve) => { child.once("exit", resolve); child.stdin.end(); }));
  let nextId = 0;
  const send = (method, params) => new Promise((resolve) => {
    nextId += 1;
    pending.set(nextId, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: nextId, method, params })}\n`);
  });
  await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "other-client", version: "1.0.0" } });

  const args = { projectRoot: s.root, initiative: INITIATIVE };
  execFileSync(process.execPath, [AGENT_HOOK], {
    cwd: s.root,
    env,
    input: JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: convId,
      workspacePaths: [s.root],
      toolCall: { id: "tc-coord", name: "call_mcp_tool", args: { ServerName: "prism_prism-review", ToolName: "get_coordination_state", Arguments: args } }
    }),
    encoding: "utf8"
  });

  const result = await send("tools/call", { name: "get_coordination_state", arguments: args });
  assert.equal(result.result.isError ?? false, false, JSON.stringify(result));
  assert.deepEqual(result.result.structuredContent.childAgents, {
    host: "antigravity",
    kinds: {
      designImplementation: { model: "flash", effort: null },
      codeReview: { model: "pro", effort: null },
      securityReview: { model: "pro", effort: null },
      gateSummary: { model: "flash_lite", effort: null }
    }
  });
});

test("prismToolAllow accepts mcp_prism_prism-review_* and rejects spoofed names while hostEnvironment strips GIT_CONFIG_PARAMETERS", () => {
  const tools = new Set(["get_roadmap", "get_coordination_state"]);
  const opts = [
    { optionId: "yes", name: "Allow once", kind: "allow_once" },
    { optionId: "always", name: "Always allow", kind: "allow_always" }
  ];
  assert.deepEqual(
    prismToolAllow({ toolCall: { title: "mcp_prism_prism-review_get_coordination_state", rawInput: {} }, options: opts }, tools),
    { outcome: { outcome: "selected", optionId: "yes" } }
  );
  assert.deepEqual(
    prismToolAllow({ toolCall: { title: "prism_prism-review/get_roadmap", rawInput: { projectRoot: "/tmp/p" } }, options: opts }, tools),
    { outcome: { outcome: "selected", optionId: "yes" } }
  );
  for (const title of ["prism_prism-review_evil/get_roadmap", "prism_prism-review/get_roadmap; rm -rf /", "other/get_roadmap"]) {
    assert.equal(prismToolAllow({ toolCall: { title, rawInput: {} }, options: opts }, tools), null);
  }
  assert.equal(prismToolAllow({ toolCall: { title: "prism_prism-review/get_roadmap", rawInput: "bad" }, options: opts }, tools), null);
  assert.equal(prismToolAllow({ toolCall: { title: "prism_prism-review/get_roadmap", rawInput: {} }, options: [opts[1]] }, tools), null);

  const stripped = hostEnvironment({
    PATH: process.env.PATH,
    GIT_CONFIG_PARAMETERS: "'core.sshCommand=evil'",
    ANTIGRAVITY_SESSION_ID: "secret"
  }, "launch-0123456789abcdef");
  assert.equal(Object.hasOwn(stripped, "GIT_CONFIG_PARAMETERS"), false);
  assert.equal(Object.hasOwn(stripped, "ANTIGRAVITY_SESSION_ID"), false);
  assert.equal(stripped.PRISM_LAUNCH, "launch-0123456789abcdef");
});

test("askerState honors env.HOME brain root while rejecting traversal and review-server uses passed env", { skip: posixOnly }, async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "prism-agy-home-"));
  defer(t, () => rm(home, { recursive: true, force: true }));
  const openDir = path.join(home, ".gemini", "antigravity", "brain", "conv-open-1");
  await mkdir(openDir, { recursive: true });
  await writeFile(path.join(openDir, ".lock"), `${process.pid}\n`);
  const asker = { known: true, held: false, cloud: false, launched: false, harness: "Antigravity", machine: "devbox" };
  const baseKept = { host: "antigravity", launch: null, checkout: home, initiative: null, askedAt: new Date().toISOString() };
  assert.equal((await askerState(asker, { ...baseKept, sessionId: "conv-open-1" }, { HOME: home })).state, "open");
  for (const badId of ["../../etc", "../brain", "/etc", "a/b", ".", ".."]) {
    assert.notEqual((await askerState(asker, { ...baseKept, sessionId: badId }, { HOME: home })).state, "open");
  }

  const s = await antigravityFixture(t, { plan: { authRequired: true, authMethods: [{ id: "google", name: "Google" }] } });
  const { review, base, opened } = await startActionReview(t, s.root, { env: s.env });
  const headers = await pageSession(review, opened, base);
  const res = await get(base, "api/run-options?host=antigravity&for=coordinator", headers);
  assert.equal(res.status, 200);
  assert.equal(res.json.state, "sign-in");
});
