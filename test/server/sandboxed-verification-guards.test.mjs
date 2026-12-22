import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { removeLast } from "./fixtures/teardown.mjs";
import { BILLING, CLAUDE_CODE, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, billingDiscovery, commitAll, discoveryProject, node, plannedAndStarted, prismServer, setAutonomy } from "./fixtures/test-commands.mjs";

// Verification reads Claude Code's settings where the harness reads them, so a session whose own folder turns its sandbox on is
// never read as one without a sandbox.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-guards-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

async function temporary(context, prefix) {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  removeLast(context, folder);
  return folder;
}

// A project whose billing command runs probe.mjs, verified by a server that Claude Code started with the given sandbox setting.
async function run(context, { sandbox, env = {} }) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const config = await temporary(context, "prism-sandbox-guards-config-");
  await mkdir(path.join(root, ".claude"), { recursive: true });
  await writeFile(path.join(root, ".claude/settings.json"), JSON.stringify({ sandbox: { enabled: sandbox } }));
  await writeFile(path.join(root, "probe.mjs"), "");
  commitAll(root, "add probe");
  const server = await prismServer(context, root, { clientInfo: CLAUDE_CODE, env: { CLAUDE_CONFIG_DIR: config, ...env } });
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery({ command: `${node} ../../probe.mjs` }));
  await plannedAndStarted(server, root, BILLING);
  return server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" });
}

test("a Claude Code session whose own project folder turns its sandbox on never runs unsandboxed for another projectRoot", async (context) => {
  const start = await temporary(context, "prism-sandbox-guards-start-");
  await mkdir(path.join(start, ".claude"), { recursive: true });
  await writeFile(path.join(start, ".claude/settings.json"), JSON.stringify({ sandbox: { enabled: true } }));
  // The checkout lies below the session's start folder, as Claude Code allows, with settings of its own that leave the sandbox off.
  // os.tmpdir() reads TMPDIR on POSIX and TEMP or TMP on Windows.
  const names = ["TMPDIR", "TEMP", "TMP"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = start;
  let result;
  try { result = await run(context, { sandbox: false, env: { CLAUDE_PROJECT_DIR: start } }); }
  finally { for (const name of names) if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; }
  assert.equal(result.status, "approval_needed", JSON.stringify(result.sandbox));
  assert.deepEqual(result.sandbox, { state: "unknown", harness: "Claude Code", source: "settings", kept: null, reason: "unknown" });
});
