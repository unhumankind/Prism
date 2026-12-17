import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { control, hostEnv, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { removeLast } from "./fixtures/teardown.mjs";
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

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PRISM_BIN = path.join(ROOT, "dist/server/bin/prism");
const CLI_SCRIPT = path.join(ROOT, "dist/server/cli.mjs");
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
    const child = spawn(cmd, args, { cwd, env: isolatedEnv(env), stdio: ["pipe", "pipe", "pipe"] });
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

  const toolsOut = await execCommand(PRISM_BIN, ["tools"], { cwd });
  assert.equal(toolsOut.code, 0, toolsOut.stderr);
  assert.match(toolsOut.stdout, /Roadmap & Initiatives:/);
  assert.match(toolsOut.stdout, /get_roadmap/);

  const filtered = await execCommand(PRISM_BIN, ["tools", "roadmap"], { cwd });
  assert.equal(filtered.code, 0);
  assert.match(filtered.stdout, /get_roadmap/);
  assert.doesNotMatch(filtered.stdout, /get_personal_settings/);

  const toolHelp = await execCommand(PRISM_BIN, ["help", "get-roadmap"], { cwd });
  assert.equal(toolHelp.code, 0);
  assert.match(toolHelp.stdout, /get_roadmap \(alias: get-roadmap\)/);

  const schemaOut = await execCommand(PRISM_BIN, ["help", "get_roadmap", "--schema"], { cwd });
  assert.equal(schemaOut.code, 0);
  const schema = JSON.parse(schemaOut.stdout);
  assert.equal(schema.name, "get_roadmap");
  assert.equal(schema.inputSchema.type, "object");

  const unknown = await execCommand(PRISM_BIN, ["definitely_not_a_tool"], { cwd });
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown command/);
  assert.doesNotMatch(unknown.stderr, /\n\s+at /);

  const missingReq = await execCommand(PRISM_BIN, ["get_coordination_state"], { cwd });
  assert.equal(missingReq.code, 2);
  assert.match(missingReq.stderr, /Missing required parameter/);
});

test("executes direct CLI calls, output formats, multi-call bash scripts, and prism batch", async (context) => {
  const root = await createSampleProject(context);
  const env = { PRISM_REVIEW_APP: "off", PRISM_NATIVE_ASSET_MANIFEST: path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json") };

  const compact = await execCommand(PRISM_BIN, ["get_roadmap"], { cwd: root, env });
  assert.equal(compact.code, 0, compact.stderr);
  const roadmap = JSON.parse(compact.stdout);
  assert.equal(typeof roadmap.exists, "boolean");
  assert.equal(typeof roadmap.valid, "boolean");

  const pretty = await execCommand(PRISM_BIN, ["get-roadmap", "--pretty"], { cwd: root, env });
  assert.equal(pretty.code, 0, pretty.stderr);
  assert.ok(pretty.stdout.includes("\n  "));

  const text = await execCommand(PRISM_BIN, ["get_roadmap", "--text"], { cwd: root, env });
  assert.equal(text.code, 0, text.stderr);
  assert.ok(text.stdout.trim().length > 0);

  const raw = await execCommand(PRISM_BIN, ["get_roadmap", "--raw"], { cwd: root, env });
  assert.equal(raw.code, 0, raw.stderr);
  const rawEnvelope = JSON.parse(raw.stdout);
  assert.ok(rawEnvelope.structuredContent);

  // Single bash invocation running two Prism commands in sequence.
  const bashOut = await execCommand("bash", [
    "-c",
    `"$PRISM_BIN" get_roadmap && "$PRISM_BIN" list_reviewable_artifacts`
  ], { cwd: root, env: { ...env, PRISM_BIN } });
  assert.equal(bashOut.code, 0, bashOut.stderr);
  const lines = bashOut.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.ok("exists" in lines[0]);
  assert.ok(Array.isArray(lines[1].artifacts));

  // Batch execution via stdin JSON array.
  const batchOk = await execCommand(PRISM_BIN, ["batch"], {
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
  const failAndContinue = await execCommand(PRISM_BIN, ["batch"], {
    cwd: root,
    env,
    input: JSON.stringify([failingCall, { tool: "get_roadmap" }])
  });
  assert.equal(failAndContinue.code, 1);
  const contPayload = JSON.parse(failAndContinue.stdout);
  assert.equal(contPayload.failed, 1);
  assert.equal(contPayload.succeeded, 1);
  assert.equal(contPayload.results.length, 2);

  const failFast = await execCommand(PRISM_BIN, ["batch", "--stop-on-error"], {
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

  const first = await execCommand(PRISM_BIN, ["get_roadmap"], { cwd: root, env });
  assert.equal(first.code, 0, first.stderr);
  const second = await execCommand(PRISM_BIN, ["list_reviewable_artifacts"], { cwd: root, env });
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
  assert.match(startOut.hookSpecificOutput.additionalContext, /Prism tools run as CLI commands/);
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
    const cliRun = await execCommand(PRISM_BIN, ["get_initiative", "--initiative", "demo"], {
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
