import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SMOKE_SCRIPT = path.join(ROOT, "scripts/host-smoke.mjs");

const FAKE_AGY = String.raw`const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const logFile = process.env.SMOKE_TEST_AGY_LOG;
const mode = process.env.SMOKE_TEST_AGY_MODE || "ok";
fs.appendFileSync(logFile, JSON.stringify({
  argv,
  home: process.env.HOME || null,
  configDir: process.env.ANTIGRAVITY_CONFIG_DIR || null,
  foreignConv: process.env.ANTIGRAVITY_CONVERSATION_ID || null,
  outerPrism: process.env.PRISM_OUTER_VAR || null
}) + "\n");

if (argv[0] === "plugin" && argv[1] === "validate") {
  const target = argv.find((entry) => !entry.startsWith("-") && entry !== "plugin" && entry !== "validate");
  if (!target || !fs.existsSync(path.join(target, ".antigravity-plugin", "plugin.json"))) {
    process.stderr.write("missing .antigravity-plugin/plugin.json\n");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ valid: true, errors: [] }) + "\n");
  process.exit(0);
}
if (argv[0] === "plugin" && argv[1] === "install") {
  const target = argv[2];
  if (!target || !fs.existsSync(path.join(target, "mcp_config.json"))) {
    process.stderr.write("missing mcp_config.json\n");
    process.exit(1);
  }
  process.exit(0);
}
if (argv[0] === "plugin" && argv[1] === "list") {
  const list = mode === "disabled"
    ? [{ name: "prism", version: "0.0.1", enabled: false }]
    : mode === "missing"
      ? []
      : [{ name: "prism", version: "0.0.1", enabled: true }];
  process.stdout.write(JSON.stringify(list) + "\n");
  process.exit(0);
}
if (argv[0] === "acp") {
  let buffer = "";
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.method === "initialize") {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }) + "\n");
      }
    }
  });
  process.stdin.on("end", () => process.exit(0));
  return;
}
process.stderr.write("unknown command\n");
process.exit(2);
`;

async function setupFakeAgy(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "prism-smoke-agy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "fake-agy.cjs");
  const log = path.join(dir, "calls.jsonl");
  await writeFile(bin, FAKE_AGY, "utf8");
  chmodSync(bin, 0o755);
  return { bin, log };
}

test("host-smoke antigravity validates plugin, installs, checks plugin list --json, and initializes agy acp in isolated env", async (t) => {
  const { bin, log } = await setupFakeAgy(t);
  const { stdout } = await execFileAsync(process.execPath, [SMOKE_SCRIPT, "antigravity"], {
    cwd: ROOT,
    env: { ...process.env, AGY_BIN: bin, SMOKE_TEST_AGY_LOG: log, ANTIGRAVITY_CONVERSATION_ID: "outer-conv", PRISM_OUTER_VAR: "stripped" }
  });
  assert.match(stdout, /^ok - antigravity /m);
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.argv.slice(0, 2)), [
    ["plugin", "validate"],
    ["plugin", "install"],
    ["plugin", "list"],
    ["acp"]
  ]);
  for (const call of calls) {
    assert.equal(typeof call.configDir, "string");
    assert.equal(path.basename(call.home), "home");
    assert.equal(path.dirname(call.configDir), path.dirname(call.home), "ANTIGRAVITY_CONFIG_DIR stays inside isolated smoke directory");
    assert.equal(call.foreignConv, null, "ANTIGRAVITY_CONVERSATION_ID is stripped from isolated smoke env");
    assert.equal(call.outerPrism, null, "PRISM_* outer env is stripped from isolated smoke env");
    assert.notEqual(call.home, os.homedir());
  }
});

test("host-smoke antigravity fails clearly when installed plugin is disabled", async (t) => {
  const { bin, log } = await setupFakeAgy(t);
  await assert.rejects(
    execFileAsync(process.execPath, [SMOKE_SCRIPT, "antigravity"], {
      cwd: ROOT,
      env: { ...process.env, AGY_BIN: bin, SMOKE_TEST_AGY_LOG: log, SMOKE_TEST_AGY_MODE: "disabled" }
    }),
    (error) => {
      assert.match(error.stdout, /^not ok - antigravity:.*disabled/m);
      return true;
    }
  );
});
