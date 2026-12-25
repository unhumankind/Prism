import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BILLING, DESIGNER, DISCOVERER, IMPLEMENTER, INITIATIVE, billingDiscovery, command, coordination, discoveryProject, plannedAndStarted, prismServer, setAutonomy } from "./fixtures/test-commands.mjs";
import { runLog } from "./fixtures/components.mjs";

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-verify-arguments-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

async function sandboxedSlice(context) {
  const root = await discoveryProject(context);
  await setAutonomy(root, "full");
  const server = await prismServer(context, root, { env: { PRISM_HARNESS_SANDBOX: "sandboxed" } });
  await server.update(DESIGNER, [{ op: "claim", slug: INITIATIVE }]);
  await server.tool(DISCOVERER, "record_test_command", billingDiscovery());
  await plannedAndStarted(server, root, BILLING);
  return { root, server };
}

// An agent could otherwise name a folder it can write to, place an approval there, and have a sandboxed session's command run outside the sandbox unasked.
test("verify_slice refuses a data folder named by the agent, so an approval it wrote itself is never read", async (context) => {
  const runs = await runLog(context);
  const { root, server } = await sandboxedSlice(context);
  const forged = await realpath(await mkdtemp(path.join(os.tmpdir(), "agent-writable-")));
  context.after(() => rm(forged, { recursive: true, force: true }));
  const cwd = await realpath(path.join(root, "packages/billing"));
  const key = createHash("sha256").update(`${cwd}\n${command("billing")}`).digest("hex");
  await writeFile(path.join(forged, "verification-approvals.json"), JSON.stringify({ schemaVersion: 1, approved: { [key]: {} }, requests: {} }));
  await assert.rejects(server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals", dataDirectory: forged }), (error) => /unknown property: dataDirectory/.test(error.message) && /"data":{"code":"validation_failed"}/.test(error.message));
  await assert.rejects(server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals", approvals: forged }), /unknown property: approvals/);
  assert.equal((await runs()).length, 0, "no command ran");
  const asked = await server.tool(IMPLEMENTER, "verify_slice", { initiative: INITIATIVE, slice: "billing-totals" });
  assert.equal(asked.status, "approval_needed", "the server's own data folder holds no approval, so Prism asks");
  assert.equal((await runs()).length, 0, "still no command ran");
  assert.ok(((await coordination(root)).pending ?? []).length >= 1);
});
