// The writes and reads of one turn of a Prism build on a made-up record store, all through Prism's MCP tools over stdio.
// A turn's records are named <side>-<turn>, such as release-1 or build-2, so a check tells each side's own records from the other side's.
// Used by scripts/store-compat.mjs for cross-release, and by save-samples, which runs the same writes as sample-1.
import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";

const STOP_MS = 30000;
const CALL_MS = 120000;

/** The text of a made-up requirement file of two requirements, in the requirement format, as a Draft. */
export function requirementText(name) {
  const section = (number, title, statement) => [`<a id="${number}"></a>`, `## ${number}. ${title}`, "", "Pattern: Event-driven", "", "Disposition: Active", "", `Requirement: ${statement}`, "", "Rationale: A made-up reason.", "", "Related: n/a", ""];
  return [
    `# Records of ${name}`, "", "Status: Draft", "Created: 2026-01-02", "Approved: n/a", "",
    "## Problem", "", "A made-up problem.", "", "## Goals", "", "- A made-up goal.", "", "## Non-goals", "", "- n/a", "", "## Design questions", "", "- n/a", "",
    ...section(1, "Answer", "When asked, the system shall answer."),
    ...section(2, "Record", "When it answers, the system shall record the answer.")
  ].join("\n");
}

/** The text of a made-up Proposed ADR, in the ADR format, that cites the requirement file of the same name. */
export function adrText(name) {
  return [
    `# Decide ${name}`, "", "Status: Proposed", "Created: 2026-01-02", "",
    "## Requirements", "", `- [${name}.md§1](../requirements/${name}.md#1)`, "",
    "## Problem", "", "A made-up problem.", "", "## Decision", "", "The system MUST answer.", "", "## Rationale", "", "A made-up reason.", "",
    "## Alternatives", "", "None was considered.", "", "## Consequences", "", "None.", "", "## Mechanism", "", "A made-up mechanism.", "", "## Decision Log", "", "n/a", ""
  ].join("\n");
}

const ASSUMPTION = "whether the answer is quick.";

/** The text of a made-up contract slice.md that declares one sequence view, flow.puml, and holds an Unprobed assumption that a split settles. */
export function planText(name) {
  return [`# ${name}`, "", "## Contract", "", "1. The system answers.", "", "## Assumptions", "", `- Unprobed: ${ASSUMPTION}`, "", "## Views", "- `flow.puml` sequence (§1): Who answers?", ""].join("\n");
}

export const VIEW_TEXT = "@startuml\nparticipant Asker\nparticipant System\nAsker -> System : ask\nSystem --> Asker : answer\n@enduml\n";

/** The project-relative paths of a turn's artifacts and the folder of its component. */
export const turnPaths = (name) => ({
  requirement: `docs/requirements/${name}.md`,
  adr: `docs/adr/${name}.md`,
  plan: `docs/plans/${name}/slice.md`,
  view: `docs/plans/${name}/flow.puml`,
  component: name,
  manifest: `${name}/package.json`
});

/**
 * Start a build's dist/server/mcp.mjs over stdio in a project, with exactly the environment given, and initialize it.
 * Returns { call(tool, args) → { ok, data, code, message }, stop() }, where a refusal carries its code and message.
 */
export async function startPrism({ build, root, env }) {
  const child = spawn(process.execPath, [path.join(build, "dist/server/mcp.mjs")], { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-8000); });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const waiting = new Map();
  let ended = false;
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id === undefined || !waiting.has(message.id)) return;
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  });
  exited.then(() => {
    ended = true;
    for (const resolve of waiting.values()) resolve({ error: { message: `the server exited${stderr ? `: ${stderr.trim().split("\n").at(-1)}` : ""}`, data: { code: "server_exited" } } });
    waiting.clear();
  });
  let id = 0;
  const send = (method, params) => new Promise((resolve) => {
    if (ended) return resolve({ error: { message: "the server exited", data: { code: "server_exited" } } });
    id += 1;
    const own = id;
    const timer = setTimeout(() => { waiting.delete(own); resolve({ error: { message: `${method} did not answer within ${CALL_MS / 1000} seconds`, data: { code: "timeout" } } }); }, CALL_MS);
    waiting.set(own, (message) => { clearTimeout(timer); resolve(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: own, method, params })}\n`);
  });
  const initialized = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "store-compat", version: "1" } });
  if (initialized.error) throw new Error(`the server did not start: ${initialized.error.message}`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`);

  const call = async (tool, args) => {
    const answer = await send("tools/call", { name: tool, arguments: { projectRoot: root, ...args } });
    const refused = answer.error ?? (answer.result?.isError ? { message: answer.result?.content?.[0]?.text ?? "", data: answer.result.structuredContent } : null);
    if (!refused) return { ok: true, data: answer.result?.structuredContent ?? null };
    return { ok: false, data: refused.data ?? null, code: refused.data?.code ?? null, message: String(refused.message ?? "").split("\n")[0] };
  };
  const stop = async () => {
    if (!ended) {
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
      await exited;
      clearTimeout(timer);
    }
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
  };
  // The last lines the server wrote to stderr, which a check names when the server did not do what it waited for.
  const log = () => stderr;
  return { call, stop, log };
}

/**
 * Write one turn's records through Prism's tools: a requirement with an approval asked, an ADR, a plan with a view, an initiative split in two parts
 * with a claim, coordination state, a roadmap entry with its work item, a note, and a test command, all named name.
 * Returns each write as { tool, target, ok, code, message }, in order; a write after a refused one still runs, so every refusal is seen.
 */
export async function writeRecords(prism, name) {
  const paths = turnPaths(name);
  const writes = [];
  const write = async (tool, target, args) => {
    const result = await prism.call(tool, typeof args === "function" ? await args() : args);
    writes.push({ tool, target, ok: result.ok, code: result.code ?? null, message: result.message ?? "" });
    return result;
  };
  const revision = async (tool, args) => (await prism.call(tool, args)).data?.revision ?? null;
  const references = [`${name}.md§1`, `${name}.md§2`];

  await write("update_artifact", paths.requirement, { operations: [
    { op: "write", path: paths.requirement, content: requirementText(name), expectedVersion: null },
    { op: "write", path: paths.adr, content: adrText(name), expectedVersion: null },
    { op: "write", path: paths.plan, content: planText(name), expectedVersion: null },
    { op: "write", path: paths.view, content: VIEW_TEXT, expectedVersion: null }
  ] });
  await write("update_initiative", name, { initiative: name, expectedRevision: null, operations: [{ op: "create", slug: name, title: `Records of ${name}`, requirements: references }] });
  await write("update_initiative", name, async () => ({ initiative: name, expectedRevision: await revision("get_initiative", { initiative: name }), operations: [{ op: "claim", slug: name }] }));
  await write("update_initiative", name, async () => ({
    initiative: name,
    expectedRevision: await revision("get_initiative", { initiative: name }),
    operations: [{
      op: "split",
      parent: name,
      children: [{ slug: `${name}-answer`, title: "Answer", requirements: [references[0]] }, { slug: `${name}-record`, title: "Record", requirements: [references[1]] }],
      evidence: { kind: "unfrozen", assumption: ASSUMPTION, settledBy: `${name}-answer` }
    }]
  }));
  await write("update_coordination_state", name, async () => ({ initiative: name, expectedRevision: await revision("get_coordination_state", { initiative: name }), changes: { settings: { autonomy: "full" } } }));
  await write("update_roadmap", "roadmap", async () => ({ expectedRevision: await revision("get_roadmap", {}), operations: [{ op: "add_initiative", id: name, title: `Records of ${name}`, intent: "Exercise every record kind.", band: "Now" }] }));
  await write("update_work_item", name, async () => ({ item: name, expectedRevision: await revision("get_work_item", { item: name }), operations: [{ op: "add_input", link: paths.requirement, note: "The requirement this item shapes." }] }));
  await write("update_notes", paths.requirement, async () => ({ path: paths.requirement, initiative: name, operations: [{ op: "write", version: (await prism.call("get_artifact", { path: paths.requirement })).data?.version ?? "unknown", line: 1, text: "A made-up note." }] }));
  await write("record_test_command", name, { initiative: name, slice: name, component: name, command: "npm test", sources: [paths.manifest], reason: "The package's test script runs the tests." });
  await write("update_artifact", paths.requirement, { operations: [{ op: "ask_approval", path: paths.requirement, initiative: name, context: "A made-up requirement asks for approval." }] });
  return writes;
}

/**
 * Read through Prism's tools the records that the turn named name wrote: its initiative, coordination state, work item, artifacts, and test command.
 * Returns each refused read as { tool, target, code, message }.
 */
export async function readRecords(prism, name) {
  const paths = turnPaths(name);
  const reads = [
    ["get_initiative", name, { initiative: name }],
    ["get_coordination_state", name, { initiative: name }],
    ["get_work_item", name, { item: name }],
    ["get_roadmap", "roadmap", {}],
    ["get_artifact", paths.requirement, { path: paths.requirement }],
    ["get_artifact", paths.adr, { path: paths.adr }],
    ["get_artifact", paths.plan, { path: paths.plan }],
    ["get_artifact", paths.view, { path: paths.view }],
    ["get_test_commands", name, { components: [name] }]
  ];
  const refused = [];
  for (const [tool, target, args] of reads) {
    const result = await prism.call(tool, args);
    const invalid = result.ok && result.data && result.data.valid === false;
    if (!result.ok || invalid) refused.push({ tool, target, code: result.code ?? null, message: result.ok ? (result.data.errors ?? []).join("; ") || "the record is invalid" : result.message });
  }
  return refused;
}
