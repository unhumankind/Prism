import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { harnessSandbox, keptSandbox, sandboxReasonText } from "../../dist/server/session/harness-sandbox.mjs";

const root = "/work/project";
const policy = (sandboxPolicy, sandboxCwd = root) => harnessSandbox({ root, env: {}, facts: { name: "codex-mcp-client", host: "codex", policy: { sandboxPolicy, sandboxCwd } } });

test("every sandbox policy but full access asks with reason sandboxed, whatever its limits", async () => {
  for (const sandboxPolicy of [{ type: "workspace-write" }, { type: "workspace-write", writable_roots: ["/work/other"] }, { type: "read-only" }, { type: "external-sandbox" }]) {
    const sandbox = await policy(sandboxPolicy);
    assert.deepEqual([sandbox.state, sandbox.source], ["sandboxed", "harness"]);
    assert.deepEqual(keptSandbox(sandbox), { kept: null, reason: "sandboxed" });
  }
  assert.deepEqual(keptSandbox(await policy({ type: "danger_full_access" })), { kept: "none" });
});

test("a server inside the harness's sandbox keeps it, and an unknown sandbox asks with reason unknown", async () => {
  assert.deepEqual(keptSandbox(await harnessSandbox({ root, env: { SANDBOX_RUNTIME: "1" }, facts: { name: "x" } })), { kept: "inherited" });
  assert.deepEqual(keptSandbox(await harnessSandbox({ root, env: { PRISM_HARNESS_SANDBOX: "inherited" }, facts: { name: "x" } })), { kept: "inherited" });
  assert.deepEqual(keptSandbox(await harnessSandbox({ root, env: {}, facts: { name: "x" } })), { kept: null, reason: "unknown" });
});

test("each reason's text says the command would run outside the sandbox and that Prism runs none of its own", () => {
  for (const reason of ["sandboxed", "unknown"]) {
    const text = sandboxReasonText(reason, "Some Harness");
    assert.match(text, /Some Harness/);
    assert.match(text, /outside/);
    assert.match(text, /no sandbox of its own/);
  }
});

test("an unknown PRISM_HARNESS_SANDBOX value falls through to the next source", async () => {
  const sandbox = await harnessSandbox({ root, env: { PRISM_HARNESS_SANDBOX: "maybe" }, facts: { name: "x" } });
  assert.deepEqual([sandbox.state, sandbox.source], ["unknown", "none"]);
});
