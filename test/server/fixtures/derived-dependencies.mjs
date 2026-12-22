import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import path from "node:path";
import { INITIATIVE, command, commitAll, componentProject, update, write } from "./components.mjs";
import { writePlanFile } from "./plan-files.mjs";

// Projects whose component dependencies Prism derives from the repository, for the acceptance tests of component-dependencies.md.
// A test file sets PLUGIN_DATA before it uses these helpers, because Prism modules read their data folder when they load,
// so every Prism module is imported here only inside a helper, never when this file loads.

export { INITIATIVE, command, commitAll, write };

/** A YAML configuration with Plans, the root test command, the given components ({ name: { folder, testCommand } }), and optional runtime dependencies. */
export function yamlConfig({ components = {}, runtimeDependencies = null, sharedPaths = [], extra = "" } = {}) {
  const lines = ["schemaVersion: 1", "repository: shop", "paths:", "  plans: docs/plans", "stack:", `  testCommand: ${JSON.stringify(command("root", 0))}`];
  if (Object.keys(components).length) {
    lines.push("components:");
    for (const [name, spec] of Object.entries(components)) {
      lines.push(`  ${name}:`, `    folder: ${spec.folder}`);
      if (spec.testCommand) lines.push(`    testCommand: ${JSON.stringify(spec.testCommand)}`);
      for (const [key, value] of Object.entries(spec.extra ?? {})) lines.push(`    ${key}: ${JSON.stringify(value)}`);
    }
  }
  if (sharedPaths.length) lines.push("sharedPaths:", ...sharedPaths.map((item) => `  - ${item}`));
  if (runtimeDependencies) {
    lines.push("runtimeDependencies:");
    for (const entry of runtimeDependencies) lines.push(`  - component: ${entry.component}`, `    dependsOn: ${entry.dependsOn}`, `    file: ${entry.file}`, `    evidence: ${JSON.stringify(entry.evidence)}`);
  }
  return `${lines.join("\n")}\n${extra}`;
}

/** Each component name with its own test command, which logs the component's name, two folders below the project root. */
export const tested = (folders) => Object.fromEntries(Object.entries(folders).map(([name, folder]) => [name, { folder, testCommand: command(name, folder.split("/").length) }]));

/** A package.json text with a name and dependencies of the given fields. */
export const packageJson = (name, fields = {}) => `${JSON.stringify({ name, version: "1.0.0", ...Object.fromEntries(Object.entries(fields).map(([field, names]) => [field, Object.fromEntries(names.map((item) => [item, "*"]))])) }, null, 2)}\n`;

/**
 * A Git project configured by .prism/workflow.yaml with the given components and files, committed, whose root slice holds one requirement and a one-clause contract.
 * Returns its real path.
 */
export async function derivedProject(context, { components, files = {}, runtimeDependencies = null, sharedPaths = [], extra = "" }) {
  const root = await componentProject(context, { files: { ...files, ".prism/workflow.yaml": yamlConfig({ components, runtimeDependencies, sharedPaths, extra }) }, requirements: ["r.md#1"] });
  await rm(path.join(root, ".prism/workflow.md"));
  commitAll(root, "configure");
  return root;
}

/** Give the root slice its own one-slice design for a component, changing the given file and freezing the given test, and accept it. */
export async function oneSlice(root, { component, change, test }) {
  await writePlanFile(root, `docs/plans/${INITIATIVE}/slice.md`, `# Work\n\n## Contract\n1. The change.\n\n## Changes\n- change \`${change}\`: the change (§1)\n`);
  await write(root, { [test]: "// frozen test\n" });
  commitAll(root, "plan");
  await update(root, [{ op: "propose_design", slug: INITIATIVE, operations: [{ op: "accept_design", slug: INITIATIVE, frozenTests: [test], review: "none", ...(component ? { component } : {}) }] }]);
  await update(root, [{ op: "accept_proposal", slug: INITIATIVE, reviewRequired: [] }]);
}

/** verify_slice's internal entry point for the work initiative. */
export async function verify(root, slice, extra = {}) {
  const { verifySlice } = await import("../../../dist/server/workflow/verification.mjs");
  return verifySlice({ projectRoot: root, initiative: INITIATIVE, slice, ...extra });
}

async function allow(root, id) {
  const { answerUserGate } = await import("../../../dist/server/workflow/state.mjs");
  return answerUserGate({ projectRoot: root, initiative: INITIATIVE, id, choice: "allow", note: null });
}

/** Start a slice and verify it, allowing its command when Prism asks, so a slice marked review none is done. */
export async function finish(root, slug = INITIATIVE) {
  await update(root, [{ op: "set_status", slug, status: "in-progress" }]);
  let result = await verify(root, slug);
  if (result.status === "approval_needed") {
    await allow(root, result.gateId);
    result = await verify(root, slug, { approvalGate: result.gateId });
  }
  assert.equal(result.status, "passed", JSON.stringify(result).slice(0, 2000));
  return result;
}

/** Run a scope's dependents, allowing every listed pair when Prism asks, and wait for the run's result. */
export async function runDependents(root, scope = INITIATIVE, extra = {}) {
  let result = await verify(root, scope, { dependents: true, ...extra });
  if (result.status === "approval_needed") {
    await allow(root, result.gateId);
    result = await verify(root, scope, { dependents: true, approvalGate: result.gateId, ...extra });
  }
  while (result.status === "running") result = await verify(root, scope, { dependents: true, ...extra });
  return result;
}

/** The derived dependencies of a finished run as [component, dependsOn, [kind, file, detail] of each evidence item]. */
export const edges = (result) => result.dependencies.map((item) => [item.component, item.dependsOn, item.evidence.map((evidence) => [evidence.kind, evidence.file, evidence.detail])]);

/** Ship the work initiative through the roadmap, adding its entry first. */
export async function ship(root) {
  const { getRoadmap, updateRoadmap } = await import("../../../dist/server/workflow/roadmap.mjs");
  let current = await getRoadmap({ projectRoot: root });
  if (!current.record?.initiatives?.some((item) => item.id === INITIATIVE)) {
    await updateRoadmap({ projectRoot: root, expectedRevision: current.revision ?? null, operations: [{ op: "add_initiative", id: INITIATIVE, title: "Work", intent: "Ship the work.", band: "Now" }] });
    current = await getRoadmap({ projectRoot: root });
  }
  return updateRoadmap({ projectRoot: root, expectedRevision: current.revision, operations: [{ op: "ship", id: INITIATIVE }] });
}
