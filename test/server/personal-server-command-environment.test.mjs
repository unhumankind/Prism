import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { DIST, hello } from "./fixtures/personal-server.mjs";

// What the test command of a session's run sees under the personal server: the whole environment of the session that asked for the run,
// handed to that session's own context alone, as it would see in the session's shell (#637).

const { relayHello } = await import(pathToFileURL(path.join(DIST, "server", "relay-connection.mjs")).href);
const { parseHello } = await import(pathToFileURL(path.join(DIST, "server", "review", "personal-sessions.mjs")).href);

test("a relay's hello carries the session's whole environment for its commands, and its context environment still holds no credential", () => {
  const env = { PATH: "/bin", PLAYWRIGHT_BROWSERS_PATH: "/opt/pw-browsers", JAVA_HOME: "/jdk", GITHUB_TOKEN: "own-token", CLAUDE_PROJECT_DIR: "/projects/own" };
  const { context } = relayHello({ release: "1.0.0", hostSession: "own", env, commands: true });
  assert.equal(Object.hasOwn(relayHello({ release: "1.0.0", hostSession: "own", env }).context, "commandEnvironment"), false, "a hook's hello runs no command and carries none");
  assert.deepEqual(context.commandEnvironment, env);
  assert.equal(context.environment.GITHUB_TOKEN, undefined, "the context's own environment keeps its credential filter");
  assert.equal(context.environment.PLAYWRIGHT_BROWSERS_PATH, undefined);
  assert.deepEqual(parseHello({ release: "1.0.0", protocol: 2, client: null, context }).context.commandEnvironment, env);
});

test("a hello of an earlier relay carries no command environment, and one of another shape is refused", () => {
  assert.equal(parseHello(hello()).context.commandEnvironment, null);
  assert.equal(parseHello(hello({ commandEnvironment: null })).context.commandEnvironment, null);
  for (const commandEnvironment of [[], "PATH=/bin", { PATH: 1 }]) assert.throws(() => parseHello(hello({ commandEnvironment })), /context\.commandEnvironment/);
});

const probe = (marker) => {
  const script = `
    const { setSessionCommandEnvironment } = await import(${JSON.stringify(pathToFileURL(path.join(DIST, "server", "machine-environment.mjs")).href)});
    const { commandEnvironment } = await import(${JSON.stringify(pathToFileURL(path.join(DIST, "server", "workflow", "verification.mjs")).href)});
    const before = commandEnvironment();
    const taken = setSessionCommandEnvironment({ PATH: process.env.PATH, PLAYWRIGHT_BROWSERS_PATH: "/opt/pw-browsers", CLAUDE_PLUGIN_ROOT: "/plugin", PRISM_STORE_GIT_ENV: "{}", NODE_USE_ENV_PROXY: "1", PRISM_MCP_TOOLS: "verify_slice", COUNT: 2 });
    const after = commandEnvironment();
    process.stdout.write(JSON.stringify({ taken, before: before.CONTEXT_ONLY ?? null, browsers: after.PLAYWRIGHT_BROWSERS_PATH ?? null, contextOnly: after.CONTEXT_ONLY ?? null, serverOnly: ["CLAUDE_PLUGIN_ROOT", "PRISM_STORE_GIT_ENV", "NODE_USE_ENV_PROXY", "COUNT"].filter((name) => name in after) }));
  `;
  const env = { ...process.env, CONTEXT_ONLY: "context" };
  delete env.PRISM_PERSONAL_CONTEXT;
  delete env.PLAYWRIGHT_BROWSERS_PATH;
  if (marker) env.PRISM_PERSONAL_CONTEXT = "1";
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8" }));
};

test("a personal server's context runs a test command with the session's environment in place of its own, without the server's own variables", () => {
  assert.deepEqual(probe(true), { taken: true, before: "context", browsers: "/opt/pw-browsers", contextOnly: null, serverOnly: [] });
});

test("a process that serves its session directly takes no handed environment and runs a test command with its own", () => {
  assert.deepEqual(probe(false), { taken: false, before: "context", browsers: null, contextOnly: "context", serverOnly: [] });
});

test("a test command gets no PRISM_MCP_TOOLS, from the server's own environment or the session's, so a Prism server that a project's tests start lists every tool", () => {
  // The test guard takes the variable out of this process, so the child that reads it is given it by name.
  const script = `
    const { setSessionCommandEnvironment } = await import(${JSON.stringify(pathToFileURL(path.join(DIST, "server", "machine-environment.mjs")).href)});
    const { commandEnvironment } = await import(${JSON.stringify(pathToFileURL(path.join(DIST, "server", "workflow", "verification.mjs")).href)});
    const own = commandEnvironment();
    const session = { PATH: process.env.PATH, KEPT: "1", PRISM_MCP_TOOLS: process.env.PRISM_MCP_TOOLS };
    const taken = setSessionCommandEnvironment(session);
    const handed = commandEnvironment();
    const read = (env) => ({ kept: env.KEPT ?? null, tools: env.PRISM_MCP_TOOLS ?? null });
    process.stdout.write(JSON.stringify({ given: read(process.env), taken, own: read(own), handed: read(handed) }));
  `;
  const env = { ...process.env, PRISM_PERSONAL_CONTEXT: "1", KEPT: "1", PRISM_MCP_TOOLS: "wait_for_user_gate,verify_slice" };
  const seen = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8" }));
  assert.deepEqual(seen, { given: { kept: "1", tools: "wait_for_user_gate,verify_slice" }, taken: true, own: { kept: "1", tools: null }, handed: { kept: "1", tools: null } });
});
