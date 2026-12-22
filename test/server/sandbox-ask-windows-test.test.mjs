import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/gate-resolution.md §11, §24.
// Contract: docs/plans/shared-gate-resolution/sandbox-ask-windows-test/slice.md clause 1.
// This machine's kept ask names the project root as verification stores it, which a reader finds by the parsed value:
// JSON text escapes each backslash of a folder path, as every Windows path holds and as a folder name may hold elsewhere.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-root-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
delete process.env.CLAUDE_CODE_REMOTE;
delete process.env.CLAUDE_CODE_REMOTE_SESSION_ID;
delete process.env.PRISM_REVIEW_APP_REACHABLE;
test.after(() => rm(privateData, { recursive: true, force: true }));
const { getInitiative, updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { verifySlice } = await import("../../dist/server/workflow/verification.mjs");

const INITIATIVE = "reports";
const COMMAND = `${process.execPath} check.mjs`;

test("clause 1: the kept ask names the project root as verification stores it, also where JSON text escapes the root's backslashes", async (context) => {
  const app = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-root-app-")));
  const saved = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = app;
  context.after(async () => {
    if (saved === undefined) delete process.env.PRISM_REVIEW_APP_DIR;
    else process.env.PRISM_REVIEW_APP_DIR = saved;
    await rm(app, { recursive: true, force: true });
  });
  // On Windows every root holds backslashes; elsewhere the folder's own name holds one.
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sandbox-root-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, process.platform === "win32" ? "project" : "back\\slash");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await mkdir(path.join(root, "test"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), `## Paths\n- Plans: docs/plans\n\n## Stack\n- Test command: ${COMMAND}\n`);
  await writeFile(path.join(root, "check.mjs"), "process.exit(0);\n");
  await writeFile(path.join(root, "test", "download.test.mjs"), "// frozen acceptance test\n");
  execFileSync("git", ["init", "-q"], { cwd: root });
  await updateInitiative({ projectRoot: root, initiative: INITIATIVE, expectedRevision: null, operations: [{ op: "create", slug: INITIATIVE, title: "Signed reports", requirements: ["req.md#R1"] }] });
  const current = await getInitiative({ projectRoot: root, initiative: INITIATIVE });
  await updateInitiative({ projectRoot: root, initiative: INITIATIVE, expectedRevision: current.revision, operations: [{ op: "set_status", slug: INITIATIVE, status: "in-progress" }, { op: "accept_design", slug: INITIATIVE, frozenTests: ["test/download.test.mjs"], review: "none" }] });
  const stored = await realpath(root);

  const asked = await verifySlice({ projectRoot: root, initiative: INITIATIVE, slice: INITIATIVE });
  assert.equal(asked.status, "approval_needed");
  const text = readFileSync(path.join(app, "sandbox-asks.json"), "utf8");
  assert.equal(text.includes(stored), false, "JSON text escapes the root's backslashes, so the raw root does not occur in it");
  const kept = JSON.parse(text);
  assert.ok(kept.asks.some((ask) => ask.gate === asked.gateId && ask.root === stored && ask.commands.some((item) => item.command === COMMAND)), text);
});
