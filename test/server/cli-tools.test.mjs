import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { control, hostEnv, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";
import {
  CliUsageError,
  applyDefaultProjectRoot,
  parseBatchInvocation,
  parseToolInvocation,
  resolveTool
} from "../../dist/server/cli-tools.mjs";
import {
  cliCallsDirectory,
  cliTargetsDirectory,
  isPrismShellCommand,
  readActiveCliCallById
} from "../../dist/server/workflow/cli-call-context.mjs";
import { recordCallAgentHook } from "../../dist/hooks/record-call-agent.mjs";
import { recordSessionTrace } from "../../dist/hooks/record-session-trace.mjs";
import { recordSessionFacts } from "../../dist/hooks/record-session-facts.mjs";
import { toPosixShellPath } from "../../dist/server/hook-relay.mjs";
import { helloVariable } from "../../dist/server/machine-environment.mjs";
import { appEnvironment } from "../../dist/server/review/review-app-client.mjs";
import { contextEnvironment } from "../../dist/server/review/personal-sessions.mjs";
import { newCredential, prepareDirectory, proveResponse, verifyRequest, writeDiscovery } from "../../dist/server/review/review-app-discovery.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PRISM_BIN = path.join(ROOT, "dist/server/bin/prism");
const PRISM_CMD = path.join(ROOT, "dist/server/bin/prism.cmd");
const CLI_SCRIPT = path.join(ROOT, "dist/server/cli.mjs");
const MCP_SCRIPT = path.join(ROOT, "dist/server/mcp.mjs");
const FACTS_HOOK = path.join(ROOT, "dist/hooks/record-session-facts.mjs");

async function tempDir(context, prefix) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  removeLast(context, dir);
  return dir;
}

async function createSampleProject(context, { withRunStats = false } = {}) {
  const root = await tempDir(context, "prism-cli-proj-");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  const lines = ["# Workflow", "", "## Paths", "- Plans (scratch): docs/plans/"];
  if (withRunStats) {
    lines.push("", "## Run statistics", "- Collection: on");
  }
  await writeFile(path.join(root, ".prism/workflow.md"), `${lines.join("\n")}\n`, "utf8");
  return root;
}

function execCommand(cmd, args, { cwd = ROOT, env = {}, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: isolatedEnv(env), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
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
    if (input !== undefined) {
      child.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
    } else {
      child.stdin.end();
    }
  });
}

function execPrism(args, options = {}) {
  return process.platform === "win32"
    ? execCommand(process.execPath, [CLI_SCRIPT, ...args], options)
    : execCommand(PRISM_BIN, args, options);
}

test("resolves snake_case and kebab-case tools and parses schema flags, JSON, arrays, nested keys, and projectRoot", async (context) => {
  const projectRoot = await tempDir(context, "prism-cli-parse-");
  const jsonFile = path.join(projectRoot, "input.json");
  await writeFile(jsonFile, JSON.stringify({ initiative: "from-file", expectedRevision: "rev-0" }), "utf8");

  const toolSnake = resolveTool("get_coordination_state");
  const toolKebab = resolveTool("get-coordination-state");
  assert.ok(toolSnake);
  assert.equal(toolKebab, toolSnake);

  const basic = parseToolInvocation(toolKebab, ["--initiative", "billing"], { cwd: projectRoot });
  assert.equal(basic.kind, "call");
  assert.deepEqual(basic.args, { projectRoot, initiative: "billing" });

  // Boolean flags, repeated arrays, nested dotted flags, and JSON overrides.
  const capTool = resolveTool("resolve_session_capacity");
  assert.ok(capTool);
  const nested = parseToolInvocation(
    capTool,
    ["--session.mode", "active", "--session.correlation-key", "abc", "--session.data-directory", "/tmp/data"],
    { cwd: projectRoot }
  );
  assert.equal(nested.kind, "call");
  assert.deepEqual(nested.args, {
    projectRoot,
    session: { mode: "active", correlationKey: "abc", dataDirectory: "/tmp/data" }
  });

  const checkTool = resolveTool("check_artifacts");
  assert.ok(checkTool);
  const repeatedArr = parseToolInvocation(checkTool, ["--paths", "docs/a.md", "--paths", "docs/b.md"], { cwd: projectRoot });
  assert.deepEqual(repeatedArr.args.paths, ["docs/a.md", "docs/b.md"]);

  const jsonArr = parseToolInvocation(checkTool, ["--paths", '["docs/c.md","docs/d.md"]'], { cwd: projectRoot });
  assert.deepEqual(jsonArr.args, { projectRoot, paths: ["docs/c.md", "docs/d.md"] });

  const noRoot = parseToolInvocation(
    capTool,
    ["--no-project-root", "--session.mode", "active", "--session.correlation-key", "abc", "--session.data-directory", "/tmp/data"],
    { cwd: projectRoot }
  );
  assert.deepEqual(noRoot.args, {
    session: { mode: "active", correlationKey: "abc", dataDirectory: "/tmp/data" }
  });

  const fileMerged = parseToolInvocation(
    toolSnake,
    ["--input", jsonFile, "--initiative", "override-init", "--pretty", "--no-wait"],
    { cwd: projectRoot }
  );
  assert.equal(fileMerged.args.initiative, "override-init");
  assert.equal(fileMerged.pretty, true);
  assert.equal(fileMerged.wait, false);
  assert.equal(fileMerged.explicitWait, true);

  // get_personal_settings never auto-injects projectRoot.
  const personalTool = resolveTool("get_personal_settings");
  assert.ok(personalTool);
  assert.deepEqual(applyDefaultProjectRoot(personalTool, {}, projectRoot), {});

  // Help flag takes precedence even when required parameters are omitted.
  const helpParsed = parseToolInvocation(toolSnake, ["--help", "--schema"], { cwd: projectRoot });
  assert.deepEqual(helpParsed, { kind: "help", schemaOnly: true });

  const scopedHelpParsed = parseToolInvocation(
    toolSnake,
    ["--help", "--field", "changes.gateOperations", "--op", "ask"],
    { cwd: projectRoot }
  );
  assert.deepEqual(scopedHelpParsed, {
    kind: "help",
    schemaOnly: false,
    field: "changes.gateOperations",
    op: "ask"
  });

  const scopedSchemaParsed = parseToolInvocation(
    toolSnake,
    ["--schema", "--field", "changes.gateOperations", "--pretty"],
    { cwd: projectRoot }
  );
  assert.deepEqual(scopedSchemaParsed, {
    kind: "help",
    schemaOnly: true,
    field: "changes.gateOperations",
    pretty: true
  });

  // Missing required parameters throw CliUsageError (exit code 2).
  assert.throws(() => parseToolInvocation(toolSnake, [], { cwd: projectRoot }), CliUsageError);

  const batch = parseBatchInvocation(["--stop-on-error"], {
    stdinText: JSON.stringify([{ tool: "get-roadmap" }, { name: "get_initiative", args: { initiative: "alpha" } }]),
    cwd: projectRoot
  });
  assert.equal(batch.kind, "batch");
  assert.equal(batch.stopOnError, true);
  assert.equal(batch.calls.length, 2);
  assert.equal(batch.calls[0].tool.name, "get_roadmap");
  assert.equal(batch.calls[0].args.projectRoot, projectRoot);
});

test("supports tools catalog, per-tool help/schema, usage errors, and existing CLI usage text", async (context) => {
  const cwd = await createSampleProject(context);

  const helpOut = await execCommand(process.execPath, [CLI_SCRIPT, "--help"], { cwd });
  assert.equal(helpOut.code, 0);
  assert.match(helpOut.stdout, /^Usage: prism review \[artifact-path\]/);
  assert.match(helpOut.stdout, /^       prism restart-server$/m);

  const toolsOut = await execPrism(["tools"], { cwd });
  assert.equal(toolsOut.code, 0, toolsOut.stderr);
  assert.match(toolsOut.stdout, /Roadmap & Initiatives:/);
  assert.match(toolsOut.stdout, /get_roadmap/);

  const filtered = await execPrism(["tools", "roadmap"], { cwd });
  assert.equal(filtered.code, 0);
  assert.match(filtered.stdout, /get_roadmap/);
  assert.doesNotMatch(filtered.stdout, /get_personal_settings/);

  const toolHelp = await execPrism(["help", "get-roadmap"], { cwd });
  assert.equal(toolHelp.code, 0);
  assert.match(toolHelp.stdout, /get_roadmap \(alias: get-roadmap\)/);

  const schemaOut = await execPrism(["help", "get_roadmap", "--schema"], { cwd });
  assert.equal(schemaOut.code, 0);
  assert.ok(!schemaOut.stdout.includes("\n  "));
  const schema = JSON.parse(schemaOut.stdout);
  assert.equal(schema.name, "get_roadmap");
  assert.equal(schema.inputSchema.type, "object");
  assert.equal(schema.description, undefined);

  const prettySchemaOut = await execPrism(["help", "get_roadmap", "--schema", "--pretty"], { cwd });
  assert.equal(prettySchemaOut.code, 0);
  assert.ok(prettySchemaOut.stdout.includes("\n  "));
  assert.equal(JSON.parse(prettySchemaOut.stdout).name, "get_roadmap");

  const initSchema = await execPrism(["help", "update_initiative", "--schema"], { cwd });
  assert.equal(initSchema.code, 0, initSchema.stderr);
  assert.ok(Buffer.byteLength(initSchema.stdout, "utf8") < 15_000);
  assert.equal(JSON.parse(initSchema.stdout).name, "update_initiative");

  const coordSchema = await execPrism(["help", "update_coordination_state", "--schema"], { cwd });
  assert.equal(coordSchema.code, 0, coordSchema.stderr);
  assert.ok(Buffer.byteLength(coordSchema.stdout, "utf8") < 16_000);
  assert.equal(JSON.parse(coordSchema.stdout).name, "update_coordination_state");

  const askSchemaOut = await execPrism(
    ["help", "update_coordination_state", "--field", "changes.gateOperations", "--op", "ask", "--schema"],
    { cwd }
  );
  assert.equal(askSchemaOut.code, 0, askSchemaOut.stderr);
  assert.ok(Buffer.byteLength(askSchemaOut.stdout, "utf8") < 4_000);
  const askSchema = JSON.parse(askSchemaOut.stdout);
  assert.equal(askSchema.field, "changes.gateOperations");
  assert.equal(askSchema.op, "ask");
  assert.equal(askSchema.schema.properties.op.const, "ask");

  const coordHelp = await execPrism(["help", "update_coordination_state"], { cwd });
  assert.equal(coordHelp.code, 0, coordHelp.stderr);
  assert.match(coordHelp.stdout, /changes\.activeOperations: start, update, finish, release/);
  assert.match(coordHelp.stdout, /changes\.gateOperations: ask, decide, resolve/);

  const initHelp = await execPrism(["help", "update_initiative"], { cwd });
  assert.equal(initHelp.code, 0, initHelp.stderr);
  assert.match(initHelp.stdout, /Operations \(inspect with --op <name>\): create, split,/);

  const gateOpsHelp = await execPrism(
    ["help", "update_coordination_state", "--field", "changes.gateOperations"],
    { cwd }
  );
  assert.equal(gateOpsHelp.code, 0, gateOpsHelp.stderr);
  assert.match(gateOpsHelp.stdout, /op="ask"/);
  assert.match(gateOpsHelp.stdout, /op="decide"/);
  assert.match(gateOpsHelp.stdout, /op="resolve"/);

  const opOnlyAsk = await execPrism(["help", "update_coordination_state", "--op", "ask"], { cwd });
  assert.equal(opOnlyAsk.code, 0, opOnlyAsk.stderr);
  assert.match(opOnlyAsk.stdout, /kind </);
  assert.match(opOnlyAsk.stdout, /question </);
  assert.match(opOnlyAsk.stdout, /artifacts </);

  const kebabFieldAsk = await execPrism(
    ["help", "update_coordination_state", "--field", "changes.gate-operations", "--op", "ask"],
    { cwd }
  );
  assert.equal(kebabFieldAsk.code, 0, kebabFieldAsk.stderr);
  assert.match(kebabFieldAsk.stdout, /changes\.gateOperations \(op: ask\)/);
  assert.match(kebabFieldAsk.stdout, /question </);

  const enumOpFinish = await execPrism(["help", "update_coordination_state", "--op", "finish"], { cwd });
  assert.equal(enumOpFinish.code, 0, enumOpFinish.stderr);
  assert.match(enumOpFinish.stdout, /changes\.activeOperations \(op: finish\)/);

  const normalizedOp = await execPrism(["help", "update_initiative", "--op", "add-fix"], { cwd });
  assert.equal(normalizedOp.code, 0, normalizedOp.stderr);
  assert.match(normalizedOp.stdout, /operations \(op: add_fix\)/);

  const toolFlagScoped = await execPrism(
    ["update_coordination_state", "--schema", "--op", "ask"],
    { cwd }
  );
  assert.equal(toolFlagScoped.code, 0, toolFlagScoped.stderr);
  assert.equal(JSON.parse(toolFlagScoped.stdout).op, "ask");

  const badField = await execPrism(
    ["help", "update_coordination_state", "--field", "changes.nonexistent"],
    { cwd }
  );
  assert.equal(badField.code, 2);
  assert.match(badField.stderr, /gateOperations/);
  assert.doesNotMatch(badField.stderr, /\n\s+at /);

  const badOp = await execPrism(
    ["help", "update_coordination_state", "--field", "changes.gateOperations", "--op", "open"],
    { cwd }
  );
  assert.equal(badOp.code, 2);
  assert.match(badOp.stderr, /ask, decide, resolve/);
  assert.doesNotMatch(badOp.stderr, /\n\s+at /);

  const noOpsTool = await execPrism(["help", "get_roadmap", "--op", "read"], { cwd });
  assert.equal(noOpsTool.code, 2);
  assert.match(noOpsTool.stderr, /no operation variants/);

  const unknownHelpFlag = await execPrism(["help", "get_roadmap", "--bogus"], { cwd });
  assert.equal(unknownHelpFlag.code, 2);
  assert.match(unknownHelpFlag.stderr, /Unknown option "--bogus"/);

  const missingFieldValue = await execPrism(["help", "update_coordination_state", "--field"], { cwd });
  assert.equal(missingFieldValue.code, 2);
  assert.match(missingFieldValue.stderr, /Flag --field requires a non-empty value/);

  const missingOpValue = await execPrism(["help", "update_coordination_state", "--op"], { cwd });
  assert.equal(missingOpValue.code, 2);
  assert.match(missingOpValue.stderr, /Flag --op requires a non-empty value/);

  const unknown = await execPrism(["definitely_not_a_tool"], { cwd });
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown command/);
  assert.doesNotMatch(unknown.stderr, /\n\s+at /);

  const missingReq = await execPrism(["get_coordination_state"], { cwd });
  assert.equal(missingReq.code, 2);
  assert.match(missingReq.stderr, /Missing required parameter/);
});

test("executes direct CLI calls, output formats, multi-call bash scripts, and prism batch", async (context) => {
  const root = await createSampleProject(context);
  const env = { PRISM_REVIEW_APP: "off", PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json") };

  const compact = await execPrism(["get_roadmap"], { cwd: root, env });
  assert.equal(compact.code, 0, compact.stderr);
  const roadmap = JSON.parse(compact.stdout);
  assert.equal(typeof roadmap.exists, "boolean");
  assert.equal(typeof roadmap.valid, "boolean");

  const pretty = await execPrism(["get-roadmap", "--pretty"], { cwd: root, env });
  assert.equal(pretty.code, 0, pretty.stderr);
  assert.ok(pretty.stdout.includes("\n  "));

  const text = await execPrism(["get_roadmap", "--text"], { cwd: root, env });
  assert.equal(text.code, 0, text.stderr);
  assert.ok(text.stdout.trim().length > 0);

  const raw = await execPrism(["get_roadmap", "--raw"], { cwd: root, env });
  assert.equal(raw.code, 0, raw.stderr);
  const rawEnvelope = JSON.parse(raw.stdout);
  assert.ok(rawEnvelope.structuredContent);

  // Single shell invocation running two Prism commands in sequence (bash + bin/prism on POSIX, cmd + bin/prism.cmd on Windows).
  let shellOut;
  if (process.platform === "win32") {
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";
    shellOut = await execCommand(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/c", "call", "prism", "get_roadmap", "&&", "call", "prism", "list_reviewable_artifacts"],
      {
        cwd: root,
        env: {
          ...env,
          [pathKey]: `${path.dirname(PRISM_CMD)}${path.delimiter}${process.env[pathKey] ?? ""}`
        }
      }
    );
  } else {
    shellOut = await execCommand("bash", [
      "-c",
      `"$PRISM_BIN" get_roadmap && "$PRISM_BIN" list_reviewable_artifacts`
    ], { cwd: root, env: { ...env, PRISM_BIN } });
  }
  assert.equal(shellOut.code, 0, shellOut.stderr);
  const lines = shellOut.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.ok("exists" in lines[0]);
  assert.ok(Array.isArray(lines[1].artifacts));

  // Batch execution via stdin JSON array.
  const batchOk = await execPrism(["batch"], {
    cwd: root,
    env,
    input: JSON.stringify([{ tool: "get_roadmap" }, { tool: "list-reviewable-artifacts" }])
  });
  assert.equal(batchOk.code, 0, batchOk.stderr);
  const batchPayload = JSON.parse(batchOk.stdout);
  assert.equal(batchPayload.ok, true);
  assert.equal(batchPayload.succeeded, 2);
  assert.equal(batchPayload.failed, 0);

  // Partial failure with continue-on-error (default) vs --stop-on-error.
  const failingCall = {
    tool: "update_coordination_state",
    args: { initiative: "demo", expectedRevision: "wrong-rev", changes: { next: ["step-1"] } }
  };
  const failAndContinue = await execPrism(["batch"], {
    cwd: root,
    env,
    input: JSON.stringify([failingCall, { tool: "get_roadmap" }])
  });
  assert.equal(failAndContinue.code, 1);
  const contPayload = JSON.parse(failAndContinue.stdout);
  assert.equal(contPayload.failed, 1);
  assert.equal(contPayload.succeeded, 1);
  assert.equal(contPayload.results.length, 2);

  const failFast = await execPrism(["batch", "--stop-on-error"], {
    cwd: root,
    env,
    input: JSON.stringify([failingCall, { tool: "get_roadmap" }])
  });
  assert.equal(failFast.code, 1);
  const fastPayload = JSON.parse(failFast.stdout);
  assert.equal(fastPayload.failed, 1);
  assert.equal(fastPayload.results.length, 1);
});

test("reuses warm personal server CLI session across calls and closes on /control/cli/end", async (context) => {
  const folder = await stateFolder(context);
  const discovery = await startApp(folder);
  const root = await createSampleProject(context);
  const sessionId = "warm-cli-session-1";
  const env = {
    ...hostEnv(folder),
    PRISM_SESSION_ID: sessionId,
    PRISM_CLI_HOST: "claude-code",
    PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json")
  };

  const first = await execPrism(["get_roadmap"], { cwd: root, env });
  assert.equal(first.code, 0, first.stderr);
  const second = await execPrism(["list_reviewable_artifacts"], { cwd: root, env });
  assert.equal(second.code, 0, second.stderr);

  const sessions = await control(discovery, "/control/sessions", { method: "GET" });
  const cliSessions = sessions.body.sessions.filter((entry) => entry.hostSession === sessionId);
  assert.equal(cliSessions.length, 1, JSON.stringify(sessions.body.sessions));

  const ended = await control(discovery, "/control/cli/end", {
    method: "POST",
    body: { hostSession: sessionId }
  });
  assert.equal(ended.body.ended, true);
  await settled(async () => {
    const after = await control(discovery, "/control/sessions", { method: "GET" });
    return after.body.sessions.filter((entry) => entry.hostSession === sessionId).length;
  }, 0);
});

test("writes CLAUDE_ENV_FILE idempotently on SessionStart and attributes Bash & Antigravity shell calls through post-tool trace", async (context) => {
  assert.equal(isPrismShellCommand("prism get_roadmap"), true);
  assert.equal(isPrismShellCommand("/opt/prism/dist/server/bin/prism tools"), true);
  assert.equal(isPrismShellCommand("git status"), false);

  const root = await createSampleProject(context, { withRunStats: true });
  const appDir = await tempDir(context, "prism-cli-app-");
  const dataDir = await tempDir(context, "prism-cli-data-");
  const envFile = path.join(appDir, "claude.env");

  await mkdir(path.join(root, ".prism/initiatives/demo/slices/alpha"), { recursive: true });
  await writeFile(
    path.join(root, ".prism/initiatives/demo/state.json"),
    JSON.stringify({ schemaVersion: 1, settings: {}, active: [{ slice: "alpha", activity: "implementation", label: "alpha", workers: ["worker"] }], pending: [], next: [], evidence: [] }),
    "utf8"
  );

  const sessionId = "cli-attribution-session";
  const hookEnv = {
    PRISM_REVIEW_APP: "off",
    PRISM_REVIEW_APP_DIR: appDir,
    PLUGIN_DATA: dataDir,
    CLAUDE_PROJECT_DIR: root,
    CLAUDE_ENV_FILE: envFile,
    PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json")
  };

  // SessionStart writes CLAUDE_ENV_FILE once and announces CLI hint.
  const startPayload = { session_id: sessionId, hook_event_name: "SessionStart", source: "startup", cwd: root };
  const start1 = await execCommand(process.execPath, [FACTS_HOOK], { cwd: root, env: hookEnv, input: startPayload });
  assert.equal(start1.code, 0, start1.stderr);
  const startOut = JSON.parse(start1.stdout);
  assert.match(startOut.hookSpecificOutput.additionalContext, /Prism workflow tools run as CLI commands/);
  assert.match(startOut.hookSpecificOutput.additionalContext, /wait_for_user_gate and verify_slice/);
  const envContent1 = await readFile(envFile, "utf8");
  assert.match(envContent1, /export PATH=/);
  assert.match(envContent1, /export PRISM_CLI_BIN=/);
  assert.match(envContent1, /export PRISM_CLI_HOST='claude-code'/);
  assert.match(envContent1, new RegExp(`export PRISM_SESSION_ID='${sessionId}'`));

  const start2 = await execCommand(process.execPath, [FACTS_HOOK], { cwd: root, env: hookEnv, input: startPayload });
  assert.equal(start2.code, 0);
  const envContent2 = await readFile(envFile, "utf8");
  assert.equal(envContent2, envContent1, "CLAUDE_ENV_FILE export should be idempotent");

  // PreToolUse record-call-agent records active CLI call for Claude Bash running prism.
  const prevAppDir = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = appDir;
  try {
    const toolUseId = "toolu_bash_prism_1";
    const callDir = cliCallsDirectory({ PRISM_REVIEW_APP_DIR: appDir });
    const targetDir = cliTargetsDirectory({ PRISM_REVIEW_APP_DIR: appDir });
    const recorded = await recordCallAgentHook({
      input: Readable.from([JSON.stringify({
        session_id: sessionId,
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_use_id: toolUseId,
        agent_id: "subagent-1",
        cwd: root,
        tool_input: { command: `${PRISM_BIN} get_initiative --initiative demo` }
      })]),
      cliCallDirectory: callDir
    });
    assert.equal(recorded, true);
    const activeBefore = await readActiveCliCallById({ id: toolUseId, directory: callDir });
    assert.equal(activeBefore?.harness, "claude-code");
    assert.equal(activeBefore?.isSubagent, true);

    // Execute CLI tool as Bash subprocess in that active session.
    const cliRun = await execPrism(["get_initiative", "--initiative", "demo"], {
      cwd: root,
      env: { ...hookEnv, CLAUDE_CODE_SESSION_ID: sessionId }
    });
    assert.equal(cliRun.code, 0, cliRun.stderr);
    const targetFiles = await readdir(targetDir);
    assert.equal(targetFiles.length, 1, "CLI execution should record a cli-targets breadcrumb");

    // PostToolUse trace consumes cli-targets and clears active cli-calls record.
    const traceEvents = [];
    const postResult = await recordSessionTrace({
      input: Readable.from([JSON.stringify({
        session_id: sessionId,
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
        tool_use_id: toolUseId,
        agent_id: "subagent-1",
        cwd: root,
        tool_input: { command: `${PRISM_BIN} get_initiative --initiative demo` }
      })]),
      environment: hookEnv,
      storeEvent: async (event) => {
        traceEvents.push(event);
        return { status: "appended", appendedEventTypes: [event.eventType] };
      },
      readCollection: async () => "on"
    });
    assert.equal(postResult.status, "processed");
    assert.equal(await readActiveCliCallById({ id: toolUseId, directory: callDir }), null);
    assert.deepEqual(await readdir(targetDir), []);
    const prismEvent = traceEvents.find((event) => event.eventType === "prism_call");
    assert.ok(prismEvent, JSON.stringify(traceEvents));
    assert.equal(prismEvent.prismCall?.initiative, "demo");

    // Antigravity run_command PreToolUse also records cli-calls and PostToolUse clears it.
    const agyToolId = "agy_cmd_1";
    const agyRecorded = await recordCallAgentHook({
      input: Readable.from([JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: "agy-conv-1",
        workspacePaths: [root],
        modelName: "gemini-2.5-pro",
        toolCall: { id: agyToolId, name: "run_command", args: { CommandLine: `${PRISM_BIN} get_roadmap` } }
      })]),
      cliCallDirectory: callDir
    });
    assert.equal(agyRecorded, true);
    const agyActive = await readActiveCliCallById({ id: agyToolId, directory: callDir });
    assert.equal(agyActive?.harness, "antigravity");
    assert.equal(agyActive?.rootConversationId, "agy-conv-1");

    await recordSessionTrace({
      input: Readable.from([JSON.stringify({
        hookEventName: "PostToolUse",
        conversationId: "agy-conv-1",
        workspacePaths: [root],
        toolCall: { id: agyToolId, name: "run_command", args: { CommandLine: `${PRISM_BIN} get_roadmap` } }
      })]),
      environment: hookEnv
    });
    assert.equal(await readActiveCliCallById({ id: agyToolId, directory: callDir }), null);
    await access(callDir);
  } finally {
    if (prevAppDir === undefined) delete process.env.PRISM_REVIEW_APP_DIR;
    else process.env.PRISM_REVIEW_APP_DIR = prevAppDir;
  }
});

async function listMcpTools(extraEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_SCRIPT], {
      cwd: ROOT,
      env: isolatedEnv({
        PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"),
        ...extraEnv
      }),
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settledResult = null;
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      for (const line of stdout.split("\n")) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2 && !settledResult) {
            settledResult = msg;
            child.stdin.end();
          }
        } catch {}
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`mcp.mjs exited ${code}: ${stderr}`));
        return;
      }
      if (!Array.isArray(settledResult?.result?.tools)) {
        reject(new Error(`missing tools/list result: ${stdout.slice(0, 500)}`));
        return;
      }
      resolve(settledResult.result.tools.map((tool) => tool.name).sort());
    });
    child.stdin.write(
      [
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "test", version: "1.0.0" }, capabilities: {} } }),
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }),
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
      ].join("\n") + "\n"
    );
  });
}

test("PRISM_MCP_TOOLS filters standalone MCP tools/list, preserves full list for personal contexts, and yields to migration scope", async (context) => {
  const dir = await tempDir(context, "prism-mcp-filter-");

  const hybrid = await listMcpTools({
    PRISM_REVIEW_APP: "off",
    PRISM_REVIEW_APP_DIR: dir,
    PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice"
  });
  assert.deepEqual(hybrid, ["verify_slice", "wait_for_user_gate"]);

  const personal = await listMcpTools({
    PRISM_PERSONAL_CONTEXT: "1",
    PRISM_REVIEW_APP_DIR: dir,
    PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice"
  });
  assert.ok(personal.length > 50, `expected full tool list in personal context, got ${personal.length}`);

  const scoped = await listMcpTools({
    PRISM_REVIEW_APP: "off",
    PRISM_REVIEW_APP_DIR: dir,
    PRISM_MIGRATION_RUN: "run-0123456789abcdef",
    PRISM_MIGRATION_PROJECT: dir,
    PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice"
  });
  assert.deepEqual(scoped, ["fail_migration_run", "finish_migration_run", "get_artifact", "get_migration_run", "propose_migration"]);
});

test("isolates PRISM_MCP_TOOLS from helloVariable, appEnvironment, and contextEnvironment", async (context) => {
  const dir = await tempDir(context, "prism-env-iso-");
  assert.equal(helloVariable("PRISM_MCP_TOOLS"), false);
  const appEnv = appEnvironment(dir, { ...process.env, PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice" });
  assert.equal(Object.hasOwn(appEnv, "PRISM_MCP_TOOLS"), false);
  const ctxEnv = contextEnvironment(
    {
      cwd: dir,
      projectDir: dir,
      pluginData: null,
      hostSession: null,
      environment: { PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice" },
      arguments: [],
      commandEnvironment: null
    },
    dir,
    { ...process.env, PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice" }
  );
  assert.equal(Object.hasOwn(ctxEnv, "PRISM_MCP_TOOLS"), false);
});

async function startSignedMockServer(context, handler) {
  const appDir = await tempDir(context, "prism-legacy-app-");
  await prepareDirectory(appDir);
  const controlToken = newCredential();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "/";
    const nonce = verifyRequest(controlToken, req.headers["x-prism-control"], req.method, url, bodyText);
    if (!nonce) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "bad signature" }));
      return;
    }
    const answer = handler(req.method, url, bodyText ? JSON.parse(bodyText) : undefined);
    const responseText = JSON.stringify(answer.body ?? {});
    res.writeHead(answer.status ?? 200, {
      "content-type": "application/json",
      "x-prism-proof": proveResponse(controlToken, nonce, responseText)
    });
    res.end(responseText);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  defer(context, () => new Promise((resolve) => server.close(() => resolve())));
  await writeDiscovery(appDir, {
    protocol: 2,
    port: server.address().port,
    controlToken,
    viewerToken: newCredential(),
    pid: process.pid
  });
  return appDir;
}

test("falls back from 404 /control/cli/call to legacy /control/sessions and retries after 503", async (context) => {
  const root = await createSampleProject(context);

  const legacyCalls = [];
  const legacyDir = await startSignedMockServer(context, (method, url, body) => {
    legacyCalls.push(`${method} ${url}`);
    if (method === "GET" && url === "/control/health") {
      return { body: { ok: true, protocol: 2, startedBy: "plugin" } };
    }
    if (method === "POST" && url === "/control/cli/call") {
      return { status: 404, body: { message: "Not found" } };
    }
    if (method === "POST" && url === "/control/sessions") {
      return { body: { session: "legacy-sess-1", release: "0.49.0", protocol: 2, startedBy: "plugin" } };
    }
    if (method === "POST" && url === "/control/sessions/legacy-sess-1/messages") {
      return {
        body: {
          message: {
            jsonrpc: "2.0",
            id: body?.message?.id,
            result: { content: [{ type: "text", text: "{}" }], structuredContent: { exists: false, valid: true, via: "legacy" } }
          }
        }
      };
    }
    if (method === "DELETE" && url === "/control/sessions/legacy-sess-1") {
      return { body: {} };
    }
    return { status: 404, body: { message: `Unexpected ${method} ${url}` } };
  });

  const legacyOut = await execPrism(["get_roadmap"], {
    cwd: root,
    env: { PRISM_REVIEW_APP_DIR: legacyDir, PRISM_REVIEW_BROWSER_ON_START: "off" }
  });
  assert.equal(legacyOut.code, 0, legacyOut.stderr);
  assert.equal(JSON.parse(legacyOut.stdout).via, "legacy");
  assert.ok(legacyCalls.includes("POST /control/cli/call"));
  assert.ok(legacyCalls.includes("POST /control/sessions"));
  assert.ok(legacyCalls.includes("POST /control/sessions/legacy-sess-1/messages"));
  await settled(() => legacyCalls.includes("DELETE /control/sessions/legacy-sess-1"), true);

  let cliAttempts = 0;
  const upgradeDir = await startSignedMockServer(context, (method, url, body) => {
    if (method === "GET" && url === "/control/health") {
      return { body: { ok: true, protocol: 2, startedBy: "plugin" } };
    }
    if (method === "POST" && url === "/control/cli/call") {
      cliAttempts += 1;
      if (cliAttempts === 1) {
        return { status: 503, body: { message: "This Prism server is stopping." } };
      }
      return {
        body: {
          message: {
            jsonrpc: "2.0",
            id: body?.message?.id,
            result: { content: [{ type: "text", text: "{}" }], structuredContent: { exists: false, valid: true, via: "upgraded" } }
          }
        }
      };
    }
    return { status: 404, body: { message: `Unexpected ${method} ${url}` } };
  });

  const upgradeOut = await execPrism(["get_roadmap"], {
    cwd: root,
    env: { PRISM_REVIEW_APP_DIR: upgradeDir, PRISM_REVIEW_BROWSER_ON_START: "off" }
  });
  assert.equal(upgradeOut.code, 0, upgradeOut.stderr);
  assert.equal(JSON.parse(upgradeOut.stdout).via, "upgraded");
  assert.equal(cliAttempts, 2);
});

test("toPosixShellPath converts Windows drive paths for Git Bash CLAUDE_ENV_FILE", () => {
  assert.equal(toPosixShellPath("C:\\Users\\me\\bin"), "/c/Users/me/bin");
  assert.equal(toPosixShellPath("d:/work/bin"), "/d/work/bin");
  assert.equal(toPosixShellPath("/usr/local/bin"), "/usr/local/bin");
});

test("recordSessionFacts emits hybrid CLI hints for Claude and Antigravity and omits CLI hint for Codex", async (context) => {
  const root = await createSampleProject(context);

  const claude = await recordSessionFacts({
    input: Readable.from([JSON.stringify({ session_id: "claude-s1", hook_event_name: "SessionStart", source: "startup", cwd: root })]),
    environment: { CLAUDE_PROJECT_DIR: root }
  });
  assert.match(claude.cliHint ?? "", /Prism workflow tools run as CLI commands/);
  assert.match(claude.cliHint ?? "", /wait_for_user_gate and verify_slice/);

  const agy = await recordSessionFacts({
    input: Readable.from([JSON.stringify({ hookEventName: "SessionStart", conversationId: "agy-s1", workspacePaths: [root] })]),
    environment: { PRISM_REVIEW_APP_DIR: path.join(root, ".app") }
  });
  assert.match(agy.cliHint ?? "", /Prism workflow tools run as CLI commands/);
  assert.match(agy.cliHint ?? "", /wait_for_user_gate and verify_slice/);

  const codex = await recordSessionFacts({
    input: Readable.from([JSON.stringify({ session_id: "codex-s1", hook_event_name: "SessionStart", source: "startup", cwd: root })]),
    environment: { CODEX_VERSION: "0.147.0", CODEX_THREAD_ID: "codex-s1" }
  });
  assert.equal(codex.cliHint, null);
});
