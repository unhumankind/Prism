import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execGitAsync } from "../git.mjs";
import { componentPath, configuredCommand, findComponent, readComponents, type Component, type ComponentDeclaration } from "./components.mjs";
import { fitScopes, readInitiative, requireClaimedWork } from "./initiative.mjs";
import { currentCallAgent } from "./call-agent.mjs";
import { listInitiatives, listRecordEntries, listSliceRecords, readRecord, RECORD_DIRECTORY, withRecordLock, writeRecord } from "./record-store.mjs";
import { claimHolder } from "./slice-claims.mjs";
import { refuseShipped } from "./shipped-history.mjs";
import { effectiveSettings, readCoordinationState, updateCoordinationState } from "./state.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { readWorkflowConfig } from "./workflow-config.mjs";

// Each component's test command record: the commands that agents discovered for it, oldest first, which the person confirms or autonomy decides.
// The record is shared like the other records, in the record store when .prism/workflow.md names one and under .prism/test-commands/ otherwise.
// An entry's id, command, folder, sources, reason, needs, and manifests never change once written; its state, note, and answer follow the person's answer to its gate.


export class TestCommandError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "TestCommandError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: string, message: string, details?: Record<string, unknown>) => new TestCommandError(code, message, details);

export const TEST_COMMAND_STATES = Object.freeze(["pending", "confirmed", "decided", "rejected", "no-tests", "needs-missing"]);
export const NEED_KINDS = Object.freeze(["service", "container", "secret", "tool"]);
/** The states whose command verification may run. */
export const USABLE_STATES = Object.freeze(["confirmed", "decided"]);
const ENTRY_ID = /^test-command-[0-9a-f]{16}$/;
const ENTRIES_MAX = 500;
const COMMAND_MAX = 2000;
const SOURCES_MAX = 50;
const REASON_MAX = 1000;
const NEEDS_MAX = 20;
const NEED_NAME_MAX = 200;
const RECOMMENDATION_MAX = 500;
const CONTEXT_MAX = 8000;
export const SUPERSEDED_REASON = "A newer discovery replaced this test command.";
const APPLIED_REASON = "Prism applied the person's answer to the component's test command record.";
const REWRITTEN_REASON = "This question no longer showed the discovered test command, so Prism asked it again as it was recorded.";

/** The manifest files that a component's folder holds at its top level by name, and the name patterns that count as manifests there. */
export const MANIFEST_NAMES = Object.freeze(["package.json", "deno.json", "deno.jsonc", "bunfig.toml", "Cargo.toml", "go.mod", "pyproject.toml", "setup.py", "setup.cfg", "tox.ini", "pytest.ini", "noxfile.py", "Gemfile", "Rakefile", "mix.exs", "composer.json", "pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "build.sbt", "CMakeLists.txt", "Makefile", "justfile", "Justfile", "Taskfile.yml", "Taskfile.yaml", "Package.swift", "pubspec.yaml"]);
const MANIFEST_PATTERNS = [/\.csproj$/, /\.fsproj$/, /\.sln$/, /^jest\.config\./, /^vitest\.config\./, /^playwright\.config\./, /^karma\.conf\./];
export const isManifestName = (name: string) => MANIFEST_NAMES.includes(name) || MANIFEST_PATTERNS.some((pattern) => pattern.test(name));

const recordKey = (declaration: ComponentDeclaration, component: Component) => ({ kind: "test-commands", repository: declaration.repository, component: component.name });
const joined = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);
const where = (folder: string) => (folder === "" ? "the project root" : folder);
const isRecord = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

async function declarationOf(projectRoot: string) {
  return readComponents(await readWorkflowConfig(projectRoot));
}

function unknownComponent(declaration: ComponentDeclaration, given: string) {
  const components = declaration.components.map((component) => component.identity);
  return fail("component_unknown", `${JSON.stringify(given)} is not a component of the repository ${declaration.repository}; its components are ${components.join(", ")}.`, { component: given, components });
}

// The component's record as stored, or an empty one; a damaged record reads as empty, so a new discovery replaces it.
async function readComponentRecord(projectRoot: string, declaration: ComponentDeclaration, component: Component) {
  let value: any = null;
  try {
    const { bytes } = await readRecord(projectRoot, recordKey(declaration, component));
    value = bytes ? parseStoreJson(bytes.toString("utf8")) : null;
  } catch (error: any) {
    if (!error?.tooLarge && !(error instanceof SyntaxError)) throw error;
    value = null;
  }
  return componentRecordOf(component.identity, value);
}

// A component's record as a reader keeps it: the entries of a state Prism knows, under the component's identity.
const componentRecordOf = (identity: string, value: any) => ({ component: identity, entries: isRecord(value) && Array.isArray(value.entries) ? value.entries.filter((entry: any) => isRecord(entry) && typeof entry.id === "string" && TEST_COMMAND_STATES.includes(entry.state)) : [] });

/** The test command record of the component whose identity is <repository>/<component> that bytes hold, as a reader keeps it; throws an Error for bytes that are no JSON. */
export const readComponentRecordBytes = (identity: string, bytes: Buffer | string) => componentRecordOf(identity, parseStoreJson(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : bytes));

/** The bytes that a component's test command record is written as. */
export const recordContents = (record: any) => `${JSON.stringify({ component: record.component, entries: record.entries.slice(-ENTRIES_MAX) }, null, 2)}\n`;

/** The Git blob id of each project-relative file in the work tree, or null for a file that is absent or no regular file. */
export async function blobIds(projectRoot: string, files: string[]) {
  const ids = new Map<string, string | null>();
  const present: string[] = [];
  for (const file of files) {
    const info = await lstat(path.join(projectRoot, file)).catch(() => null);
    if (info?.isFile()) present.push(file);
    else ids.set(file, null);
  }
  if (present.length) {
    let hashed: string[] | null = null;
    try {
      const { stdout } = await execGitAsync(["hash-object", "--stdin-paths"], { cwd: projectRoot, maxBuffer: 16 * 1024 * 1024, input: `${present.join("\n")}\n` });
      hashed = stdout.trim().split("\n");
      if (hashed.length !== present.length) hashed = null;
    } catch {
      hashed = null;
    }
    for (const [index, file] of present.entries()) {
      if (hashed) { ids.set(file, hashed[index]); continue; }
      // Without Git the blob id is computed as Git computes it for a file without filters.
      const bytes = await readFile(path.join(projectRoot, file)).catch(() => null);
      ids.set(file, bytes === null ? null : createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"));
    }
  }
  return ids;
}

// The manifest files at the top level of a folder now: each listed name, present or not, and each present file whose name matches a pattern.
async function folderManifests(projectRoot: string, folder: string) {
  const files = new Set(MANIFEST_NAMES.map((name) => joined(folder, name)));
  let names: any[] = [];
  try { names = await readdir(path.join(projectRoot, folder), { withFileTypes: true }); }
  catch { names = []; }
  for (const entry of names) if (entry.isFile() && isManifestName(entry.name)) files.add(joined(folder, entry.name));
  return files;
}

/**
 * The manifest files of a component's command and their Git blob ids now, sorted by path: each source, each manifest file at the top level of folder,
 * and, for a configured command, .prism/workflow.md; a listed name that is absent maps to null.
 */
export async function manifestDigests(projectRoot: string, folder: string, sources: string[] = [], { configured = false } = {}) {
  const files = new Set([...sources, ...await folderManifests(projectRoot, folder), ...(configured ? [".prism/workflow.md"] : [])]);
  const ids = await blobIds(projectRoot, [...files]);
  return Object.fromEntries([...files].sort().map((file) => [file, ids.get(file) ?? null]));
}

/** The manifest files that changed since manifests was recorded, sorted: a file that appeared, disappeared, or changed in the work tree. */
export async function changedManifests(projectRoot: string, folder: string, manifests: Record<string, string | null>, { sources = [] as string[], configured = false } = {}) {
  const now = await manifestDigests(projectRoot, folder, sources, { configured });
  const files = new Set([...Object.keys(manifests ?? {}), ...Object.keys(now)]);
  const extra = [...files].filter((file) => !Object.hasOwn(now, file));
  const ids = extra.length ? await blobIds(projectRoot, extra) : new Map();
  const current = (file: string) => (Object.hasOwn(now, file) ? now[file] : ids.get(file) ?? null);
  return [...files].filter((file) => (manifests?.[file] ?? null) !== current(file)).sort();
}

const missingNeeds = (needs: any[]) => (Array.isArray(needs) ? needs : []).filter((need) => need?.available === false);

/** The view of a component's state that get_test_commands returns, from its record as read. */
async function itemOf(projectRoot: string, declaration: ComponentDeclaration, component: Component, record: any) {
  const latest = record.entries.at(-1) ?? null;
  if (latest === null) {
    const configured = configuredCommand(declaration, component);
    const placeholder = configured.command !== null && /^none yet$/i.test(configured.command.trim());
    const state = configured.command === null ? "none" : placeholder ? "no-tests" : "configured";
    return {
      component: component.identity,
      folder: state === "configured" ? configured.folder : component.folder,
      state,
      command: state === "configured" ? configured.command : null,
      chosenBy: state === "configured" ? "configuration" : null,
      sources: [], reason: null, needs: [], missing: [], gate: null, note: null, stale: false, changedManifests: [], recordedAt: null
    };
  }
  const usable = USABLE_STATES.includes(latest.state);
  const changed = usable ? await changedManifests(projectRoot, latest.folder ?? component.folder, latest.manifests ?? {}, { sources: latest.sources ?? [] }) : [];
  return {
    component: component.identity,
    folder: latest.folder ?? component.folder,
    state: latest.state,
    command: ["no-tests", "needs-missing"].includes(latest.state) ? null : latest.command ?? null,
    chosenBy: latest.state === "confirmed" ? "person" : latest.state === "decided" ? "autonomy" : null,
    sources: [...(latest.sources ?? [])],
    reason: latest.reason ?? null,
    needs: [...(latest.needs ?? [])],
    missing: missingNeeds(latest.needs),
    gate: latest.gate ?? null,
    note: latest.note ?? null,
    stale: changed.length > 0,
    changedManifests: changed,
    recordedAt: latest.recordedAt ?? null
  };
}

async function gateChange(projectRoot: string, initiative: string, changes: any) {
  for (let attempt = 0; ; attempt += 1) {
    const current = await readCoordinationState({ projectRoot, initiative });
    try {
      return await updateCoordinationState({ projectRoot, initiative, expectedRevision: current.revision ?? null, changes, prism: true });
    } catch (error: any) {
      if (error?.code !== "revision_conflict" || attempt >= 3) throw error;
    }
  }
}

// The gate with id, from the pending gates or the closed ones, with whether it is pending, or null.
function gateOf(state: any, id: string) {
  const pending = (state?.pending ?? []).find((item: any) => isRecord(item) && item.id === id);
  if (pending) return { gate: pending, pending: true };
  const closed = (state?.closed ?? []).find((item: any) => isRecord(item) && item.id === id);
  return closed ? { gate: closed, pending: false } : null;
}

// What the person is shown of a decision gate, which an agent may rewrite on an unanswered gate through update_coordination_state.
const shown = (gate: any) => JSON.stringify([gate?.kind, gate?.slice ?? null, gate?.question, gate?.context ?? null, gate?.artifacts ?? [], gate?.options ?? null, gate?.recommended ?? null]);

// The decision gate that record_test_command asks for a pending entry, from the entry's fields, which never change.
const entryGate = (entry: any, identity: string) => decisionGate(entry.slice, identity, entry.command, entry.folder, entry.sources ?? [], entry.reason);

// Ask a pending entry's decision gate again, as record_test_command asked it, closing the gate that no longer shows it; returns the new gate's id, or null when it cannot be asked.
async function askAgain(projectRoot: string, entry: any, identity: string, pending: boolean) {
  const operations: any[] = [];
  if (pending) operations.push({ op: "resolve", id: entry.gate, reason: REWRITTEN_REASON });
  operations.push({ op: "ask", ...entryGate(entry, identity) });
  const result = await gateChange(projectRoot, entry.initiative, { gateOperations: operations }).catch(() => null);
  return result?.openedGates?.at(-1)?.id ?? null;
}

/**
 * Apply the person's answer to the gate of a component's pending entry, under the record's lock: confirm makes it confirmed, reject makes it rejected with the note,
 * and Prism then closes the gate, while an answer with only a note keeps it pending with that note.
 * A gate that no longer shows what record_test_command asked, answered or not, decides nothing: Prism closes it and asks the entry's question again.
 * A gate that left the coordination state, or closed without a confirm or reject choice, cannot be answered any more, so Prism asks the entry's question again.
 * With reask false, as when a new entry is about to supersede the pending one, Prism asks nothing again and only applies a faithful gate's answer.
 * Returns the record, written when it changed.
 */
async function applyAnswers(projectRoot: string, declaration: ComponentDeclaration, component: Component, record: any, reask = true) {
  const latest = record.entries.at(-1);
  if (!latest || latest.state !== "pending" || typeof latest.gate !== "string" || typeof latest.initiative !== "string") return { record, close: null };
  const state = await readCoordinationState({ projectRoot, initiative: latest.initiative }).then((read: any) => read.state, () => null);
  if (!state) return { record, close: null };
  const found = gateOf(state, latest.gate);
  const updated = { ...latest };
  let close = null;
  const decisive = (answer: any) => answer?.choice === "confirm" || answer?.choice === "reject";
  if (!found || (!found.pending && !decisive(found.gate.answer))) {
    // The gate left the state, or closed without the person's choice, so nothing can settle it: ask the entry's question again, keeping a note-only answer's note.
    const note = found?.gate.answer?.note;
    if (typeof note === "string" && shown(found!.gate) === shown(entryGate(latest, component.identity))) updated.note = note;
    const gate = reask ? await askAgain(projectRoot, latest, component.identity, false) : null;
    if (gate !== null) updated.gate = gate;
  } else if (shown(found.gate) !== shown(entryGate(latest, component.identity))) {
    // A rewritten gate decides nothing; a superseding entry closes it, so it is asked again only when the entry stays latest.
    const gate = reask ? await askAgain(projectRoot, latest, component.identity, found.pending) : null;
    if (gate !== null) Object.assign(updated, { gate, note: null });
  } else if (found.gate.answer) {
    const { choice, note } = found.gate.answer;
    const answeredAt = found.gate.answer.answeredAt ?? new Date().toISOString();
    if (choice === "confirm") Object.assign(updated, { state: "confirmed", note: null, answeredAt });
    else if (choice === "reject") Object.assign(updated, { state: "rejected", note: note ?? null, answeredAt });
    else if (typeof note === "string") updated.note = note;
    if ((choice === "confirm" || choice === "reject") && found.pending) close = { initiative: latest.initiative, gate: latest.gate };
  }
  const changed = JSON.stringify(updated) !== JSON.stringify(latest);
  const next = changed ? { ...record, entries: [...record.entries.slice(0, -1), updated] } : record;
  if (changed) await writeRecord(projectRoot, recordKey(declaration, component), recordContents(next));
  return { record: next, close };
}

// Close a gate whose answer Prism applied; a gate that is gone or an initiative that cannot change any more leaves the record as it is.
async function closeAnswered(projectRoot: string, close: { initiative: string; gate: string } | null) {
  if (!close) return;
  await gateChange(projectRoot, close.initiative, { gateOperations: [{ op: "resolve", id: close.gate, reason: APPLIED_REASON }] }).catch(() => {});
}

/** A component's record after Prism applied the person's answers to it, read under its lock. */
export async function readTestCommandRecord(projectRoot: string, declaration: ComponentDeclaration, component: Component) {
  const { record, close } = await withRecordLock(projectRoot, recordKey(declaration, component), async () => applyAnswers(projectRoot, declaration, component, await readComponentRecord(projectRoot, declaration, component)));
  await closeAnswered(projectRoot, close);
  return record;
}

/** The state of one component's test command, as an item of get_test_commands, with its latest entry. */
export async function testCommandState(projectRoot: string, declaration: ComponentDeclaration, component: Component) {
  const record = await readTestCommandRecord(projectRoot, declaration, component);
  return { ...await itemOf(projectRoot, declaration, component, record), latest: record.entries.at(-1) ?? null };
}

/** get_test_commands: { repository, components }, one item per named component, or per component with the root component first and then in ## Components order. */
export async function getTestCommands({ projectRoot, components }: { projectRoot: string; components?: unknown }) {
  if (components !== undefined && (!Array.isArray(components) || components.length > 200 || components.some((name) => typeof name !== "string" || name === "" || name.length > 200))) {
    throw fail("validation_failed", "components must be a list of at most 200 component names, bare or as <repository>/<component>.");
  }
  const declaration = await declarationOf(projectRoot);
  let named: Component[];
  if (components === undefined) named = declaration.components;
  else {
    named = [];
    for (const given of components as string[]) {
      const component = findComponent(declaration, given);
      if (component === null) throw unknownComponent(declaration, given);
      if (!named.includes(component)) named.push(component);
    }
  }
  const items = [];
  for (const component of named) {
    const { latest, ...item } = await testCommandState(projectRoot, declaration, component);
    items.push(item);
  }
  return { repository: declaration.repository, components: items };
}

const RECORD_KEYS = new Set(["projectRoot", "initiative", "slice", "component", "command", "noTests", "sources", "reason", "needs"]);
const NEED_KEYS = new Set(["kind", "name", "available"]);
const bounded = (value: unknown, max: number) => typeof value === "string" && value.trim() !== "" && value.length <= max;

function validateRecordInput(input: any) {
  const problems: string[] = [];
  for (const key of Object.keys(input ?? {})) if (!RECORD_KEYS.has(key)) problems.push(`${key} is not an argument of record_test_command`);
  if (typeof input?.initiative !== "string" || input.initiative === "") problems.push("initiative must name an initiative");
  if (typeof input?.slice !== "string" || input.slice === "") problems.push("slice must name the slice or scope the command serves");
  if (typeof input?.component !== "string" || input.component === "") problems.push("component must name a component, bare or as <repository>/<component>");
  const hasCommand = input?.command !== undefined;
  const noTests = input?.noTests !== undefined;
  if (hasCommand === noTests) problems.push("give exactly one of command and noTests: true");
  if (noTests && input.noTests !== true) problems.push("noTests must be true when given");
  if (hasCommand && (typeof input.command !== "string" || input.command.trim() === "" || input.command.length > COMMAND_MAX || /[\r\n]/.test(input.command))) problems.push(`command must hold 1 to ${COMMAND_MAX} characters and no line break`);
  if (!Array.isArray(input?.sources) || input.sources.length === 0 || input.sources.length > SOURCES_MAX) problems.push(`sources must list 1 to ${SOURCES_MAX} project-relative paths`);
  else input.sources.forEach((source: any, index: number) => {
    if (typeof source !== "string" || /[\u0000-\u001f]/.test(source) || componentPath(source) !== source) problems.push(`sources[${index}] must be a normalized project-relative path`);
  });
  if (!bounded(input?.reason, REASON_MAX)) problems.push(`reason must hold 1 to ${REASON_MAX} characters`);
  if (input?.needs !== undefined) {
    if (!Array.isArray(input.needs) || input.needs.length > NEEDS_MAX) problems.push(`needs must list at most ${NEEDS_MAX} items`);
    else input.needs.forEach((need: any, index: number) => {
      if (!isRecord(need) || Object.keys(need).some((key) => !NEED_KEYS.has(key)) || !NEED_KINDS.includes(need.kind) || !bounded(need.name, NEED_NAME_MAX) || typeof need.available !== "boolean") {
        problems.push(`needs[${index}] must be { kind, name, available } with kind one of ${NEED_KINDS.join(", ")}, a name of 1 to ${NEED_NAME_MAX} characters, and available true or false`);
      }
    });
  }
  if (problems.length) throw fail("validation_failed", `record_test_command was refused: ${problems.join("; ")}.`, { problems });
}

const sourceList = (sources: string[]) => sources.map((source) => `- \`${source}\``).join("\n");
const clipped = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const needName = (need: any) => `${need.kind} ${need.name}`;
const listed = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

function decisionGate(slice: string, identity: string, command: string, folder: string, sources: string[], reason: string) {
  return {
    kind: "decision",
    slice,
    question: `Should Prism run \`${command}\` in ${where(folder)} as the test command of the component ${identity}?`,
    context: clipped(`An agent discovered this command for the component ${identity}, to run all of its tests from ${where(folder)}.\n\nIt read the command from:\n${sourceList(sources)}\n\nIts reason: ${reason}\n\nConfirming it lets verification run it for the slices of this component; rejecting it, with a note on what is wrong, makes Prism discover the command again.`, CONTEXT_MAX),
    artifacts: sources,
    options: [
      { id: "confirm", label: "Confirm this command", consequence: "Verification of this component's slices runs this command in this folder." },
      { id: "reject", label: "Reject this command", consequence: "No slice of this component verifies with it, and an agent discovers the command again with your note." }
    ],
    recommended: { option: "confirm", reason: clipped(reason, RECOMMENDATION_MAX) }
  };
}

function assistanceGate(slice: string, identity: string, missing: any[], sources: string[]) {
  const names = listed(missing.map(needName));
  return {
    kind: "assistance",
    slice,
    question: `The tests of the component ${identity} need ${names}, which this machine does not have. Make ${missing.length === 1 ? "it" : "them"} available, then answer done.`,
    context: clipped(`An agent that looked for the test command of the component ${identity} found that its tests need ${names}, and could not reach ${missing.length === 1 ? "it" : "them"} here.\n\nIt read the tests' needs from:\n${sourceList(sources)}\n\nUntil ${missing.length === 1 ? "it is" : "they are"} available, no slice of this component can verify, so Prism discovers the command again once you answer.`, CONTEXT_MAX),
    artifacts: sources
  };
}

/**
 * record_test_command: write a new entry of a component's discovered test command and return { component, entry, state, command, gate, missing, message }.
 * Under conservative autonomy a command waits for the person's decision gate; under broad or full autonomy it is decided, kept as a closed decision gate;
 * a need that is not available asks an assistance gate, and noTests records that the component has no tests.
 */
export async function recordTestCommand(input: any) {
  validateRecordInput(input);
  const { projectRoot, initiative, slice } = input;
  await refuseShipped(projectRoot, initiative);
  const { loaded } = await readInitiative(projectRoot, initiative).catch(() => ({ loaded: null }));
  const record = loaded?.record;
  const sliceRecord = record?.slices?.[slice];
  if (!isRecord(sliceRecord)) throw fail("validation_failed", `The initiative ${initiative} holds no slice ${slice}.`, { slice });
  const declaration = await declarationOf(projectRoot);
  const component = findComponent(declaration, input.component);
  if (component === null) throw unknownComponent(declaration, input.component);
  const sources = [...new Set<string>(input.sources)];
  const absent = [];
  for (const source of sources) {
    const info = await lstat(path.join(projectRoot, source)).catch(() => null);
    if (!info?.isFile()) absent.push(source);
  }
  if (absent.length) throw fail("test_source_missing", `Each source of a test command must be a file in the work tree; ${absent.join(", ")} ${absent.length === 1 ? "is" : "are"} not.`, { paths: absent });
  if (sliceRecord.status === "done" && !fitScopes(record).includes(slice)) throw fail("slice_done", `The slice ${slice} is done and is not a fit scope, so no command is recorded for it.`, { slice });
  await requireClaimedWork({ projectRoot, initiative, tool: "record_test_command", work: [{ slug: slice, own: false }] });
  // The agent that verifies a slice never chooses the command that proves it, and a started slice's command changes only after its verification asked for a new one.
  if (await verifiedBySameAgent(projectRoot, initiative, slice, record.slices)) throw fail("test_command_implementer", `This agent called verify_slice for ${slice} or a slice below it, so it cannot record the test command that proves its own work. Return BLOCKED and let an agent other than the implementer discover the command.`, { slice });
  const needed = STARTED.has(sliceRecord.status) ? await neededSince(projectRoot, initiative, slice, declaration, component) : null;
  if (STARTED.has(sliceRecord.status) && needed === null) throw fail("test_command_fixed", `The slice ${slice} is ${sliceRecord.status}, so its test command stays the one it started with. A new command is recorded for it only after its verification returns test_command_needed.`, { slice });

  const needs = (input.needs ?? []).map((need: any) => ({ kind: need.kind, name: need.name.trim(), available: need.available }));
  const missing = missingNeeds(needs);
  const command = input.noTests ? null : input.command.trim();
  const reason = input.reason.trim();
  const folder = component.folder;
  const state = command === null ? "no-tests" : missing.length ? "needs-missing" : null;
  const autonomy = effectiveSettings((await readCoordinationState({ projectRoot, initiative })).state).autonomy;
  const key = recordKey(declaration, component);
  const { written, close, superseded } = await withRecordLock(projectRoot, key, async () => {
    // The pending entry is superseded below, so its question is never asked again here.
    const answered = await applyAnswers(projectRoot, declaration, component, await readComponentRecord(projectRoot, declaration, component), false);
    const current = answered.record;
    const earlier = current.entries.at(-1);
    const replaced = earlier?.state === "pending" && typeof earlier.gate === "string" && typeof earlier.initiative === "string" ? earlier : null;
    let entryState = state;
    let gate: string | null = null;
    const operations: any[] = [];
    if (replaced && replaced.initiative === initiative) operations.push({ op: "resolve", id: replaced.gate, reason: SUPERSEDED_REASON });
    let opened: any = null;
    if (entryState === "needs-missing") {
      opened = { op: "ask", ...assistanceGate(slice, component.identity, missing, sources) };
    } else if (entryState === null) {
      const decided = autonomy === "broad" || autonomy === "full";
      entryState = decided ? "decided" : "pending";
      const asked = decisionGate(slice, component.identity, command!, folder, sources, reason);
      const { kind, ...decision } = asked;
      opened = decided ? { op: "decide", ...decision, choice: "confirm", reason } : { op: "ask", ...asked };
    }
    if (opened) {
      const before = await readCoordinationState({ projectRoot, initiative });
      const known = new Set([...(before.state?.closed ?? [])].map((item: any) => item?.id));
      let result: any;
      try {
        result = await gateChange(projectRoot, initiative, { gateOperations: [...operations.filter((operation) => isPendingIn(before.state, operation.id)), opened] });
      } catch (error: any) {
        if (error?.code !== "unknown_gate") throw error;
        result = await gateChange(projectRoot, initiative, { gateOperations: [opened] });
      }
      if (opened.op === "ask") gate = result.openedGates?.at(-1)?.id ?? null;
      else gate = [...(result.state?.closed ?? [])].reverse().find((item: any) => item?.kind === "decision" && item.question === opened.question && !known.has(item.id))?.id ?? null;
    } else if (operations.length) {
      await gateChange(projectRoot, initiative, { gateOperations: operations }).catch(() => {});
    }
    const now = new Date().toISOString();
    const entry = {
      id: `test-command-${randomBytes(8).toString("hex")}`,
      state: entryState,
      command,
      folder,
      sources,
      reason,
      needs,
      manifests: await manifestDigests(projectRoot, folder, sources),
      initiative,
      slice,
      gate,
      note: null,
      recordedAt: now,
      recordedBy: agentKey()
    };
    const entries = [...current.entries];
    if (replaced) entries[entries.length - 1] = { ...replaced, supersededBy: entry.id };
    entries.push(entry);
    const next = { ...current, entries };
    await writeRecord(projectRoot, key, recordContents(next));
    return { written: entry, close: answered.close, superseded: replaced && replaced.initiative !== initiative ? replaced : null };
  });
  await closeAnswered(projectRoot, close);
  // A decided command for a slice that asked for one takes its place at once; a confirmed one does when the person's answer is applied.
  if (needed !== null && USABLE_STATES.includes(written.state!)) await sliceTestCommand(projectRoot, initiative, slice, declaration, component).catch(() => null);
  if (superseded) await gateChange(projectRoot, superseded.initiative, { gateOperations: [{ op: "resolve", id: superseded.gate, reason: SUPERSEDED_REASON }] }).catch(() => {});
  const place = where(folder);
  const message = written.state === "needs-missing"
    ? `The tests of ${component.identity} need ${listed(missing.map(needName))}, which ${missing.length === 1 ? "is" : "are"} not available; Prism asked the person to make ${missing.length === 1 ? "it" : "them"} available with the gate ${written.gate}.`
    : written.state === "no-tests" ? `Prism recorded that the component ${component.identity} has no tests.`
      : written.state === "decided" ? `Prism decided under ${autonomy} autonomy to run \`${command}\` in ${place} for ${component.identity}, and kept the decision as the closed gate ${written.gate}.`
        : `Prism asked the person to confirm \`${command}\` in ${place} for ${component.identity} with the gate ${written.gate}; verification runs it only once the person confirms it.`;
  return {
    component: component.identity,
    entry: written.id,
    state: written.state,
    command: ["no-tests", "needs-missing"].includes(written.state!) ? null : command,
    gate: written.gate,
    missing,
    message
  };
}

const STARTED = new Set(["in-progress", "blocked"]);
const chosenByOf = (state: string | null) => (state === "confirmed" ? "person" : state === "decided" ? "autonomy" : null);

// The agents that called verify_slice for a slice, kept in local plugin data by project, initiative, and slice, so the implementer never records the command that proves its work.
// An agent is named within its host session, so the session's main agent and each of its sub-agents are told apart.
function implementerFolder(projectRoot: string) {
  const data = process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), RECORD_DIRECTORY);
  return path.join(data, "test-command-implementers", createHash("sha256").update(projectRoot).digest("hex").slice(0, 16));
}
const agentKey = () => createHash("sha256").update(`${claimHolder()}\0${currentCallAgent()}`).digest("hex").slice(0, 32);
const implementerFile = (projectRoot: string, initiative: string, slice: string, key: string) => path.join(implementerFolder(projectRoot), createHash("sha256").update(`${initiative}\0${slice}`).digest("hex").slice(0, 32), `${key}.json`);

/**
 * Mark the calling agent as an implementer of a slice, as verify_slice without dependents does for every call before anything else.
 * A mark that cannot be written refuses with implementer_mark_failed, so no verification runs without its mark.
 */
export async function markImplementer(projectRoot: string, initiative: string, slice: string) {
  const file = implementerFile(projectRoot, initiative, slice, agentKey());
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify({ initiative, slice, at: new Date().toISOString() })}\n`, { mode: 0o600 });
  } catch (error: any) {
    throw fail("implementer_mark_failed", `Prism could not record this agent as the implementer of ${slice} (${error?.code ?? error?.message ?? "unknown error"}), so verification ran nothing. Make the plugin data folder writable and verify again.`, { slice });
  }
}

// Whether the calling agent called verify_slice for the slice or a slice below it.
async function verifiedBySameAgent(projectRoot: string, initiative: string, slice: string, slices: any) {
  const key = agentKey();
  const below = (candidate: string) => {
    for (let current: any = candidate, depth = 0; current !== null && current !== undefined && depth < 1000; current = slices?.[current]?.parent, depth += 1) if (current === slice) return true;
    return false;
  };
  for (const candidate of Object.keys(slices ?? {}).filter(below)) {
    if (await lstat(implementerFile(projectRoot, initiative, candidate, key)).then((info) => info.isFile(), () => false)) return true;
  }
  return false;
}

// A slice's verification runs, oldest first.
async function verificationRuns(projectRoot: string, initiative: string, slice: string) {
  const runs = await listRecordEntries(projectRoot, { kind: "runs", initiative, slice }).catch(() => []);
  return runs.map((item: any) => item.entry).filter((entry: any) => entry?.kind === "verification");
}

const finishedAt = (run: any) => Date.parse(run?.finishedAt ?? run?.startedAt ?? "");

// The slices whose implementer marks count for a slice: the slice itself and each slice above it.
async function sliceAndAncestors(projectRoot: string, initiative: string, slice: string) {
  const { loaded } = await readInitiative(projectRoot, initiative).catch(() => ({ loaded: null }));
  const slices = loaded?.record?.slices ?? {};
  const chain: string[] = [];
  for (let current: any = slice, depth = 0; typeof current === "string" && depth < 1000 && !chain.includes(current); current = slices?.[current]?.parent, depth += 1) chain.push(current);
  return chain;
}

// Whether an agent marked as an implementer of the slice, or of a slice above it, recorded the entry; such an entry never becomes the slice's command (test-discovery.md §7).
async function recordedByImplementer(projectRoot: string, initiative: string, slice: string, entry: any) {
  if (typeof entry?.recordedBy !== "string" || !/^[0-9a-f]{32}$/.test(entry.recordedBy)) return false;
  for (const candidate of await sliceAndAncestors(projectRoot, initiative, slice)) {
    if (await lstat(implementerFile(projectRoot, initiative, candidate, entry.recordedBy)).then((info) => info.isFile(), () => false)) return true;
  }
  return false;
}

/**
 * The entry that replaces a started slice's command by clause 24, or null: the component's latest entry when it is usable, recorded for this slice by an agent
 * that is not its implementer, not the one the slice holds, not stale, and recorded while the slice's latest verification before it had returned test_command_needed,
 * so later verifications while it waited for the person do not lose it.
 */
async function replacementEntry(projectRoot: string, initiative: string, slice: string, component: Component, record: any, held: any, runs: any[]) {
  const latest = record.entries.at(-1) ?? null;
  if (!latest || latest.slice !== slice || latest.initiative !== initiative || !USABLE_STATES.includes(latest.state) || latest.id === held?.entry) return null;
  const recorded = Date.parse(latest.recordedAt ?? "");
  const asked = runs.filter((run) => finishedAt(run) < recorded).at(-1);
  if (asked?.reason !== "test_command_needed") return null;
  if (await recordedByImplementer(projectRoot, initiative, slice, latest)) return null;
  const stale = await changedManifests(projectRoot, latest.folder ?? component.folder, latest.manifests ?? {}, { sources: latest.sources ?? [] });
  return stale.length ? null : latest;
}

/**
 * The latest verification of a started slice when it returned test_command_needed and no usable entry answered it, else null.
 * A usable entry recorded for the slice after a verification that asked for one answers it from when it took effect, when the slice took it or else when it became usable,
 * until a later verification asks again, so a verification while it waited for the person does not open the slice to another discovery.
 */
async function neededSince(projectRoot: string, initiative: string, slice: string, declaration: ComponentDeclaration, component: Component) {
  const runs = await verificationRuns(projectRoot, initiative, slice);
  const latest = runs.at(-1);
  if (latest?.reason !== "test_command_needed") return null;
  const record = await readTestCommandRecord(projectRoot, declaration, component);
  const held = await readSliceTestCommand(projectRoot, initiative, slice);
  for (const entry of record.entries) {
    if (entry.slice !== slice || entry.initiative !== initiative || !USABLE_STATES.includes(entry.state)) continue;
    const recorded = Date.parse(entry.recordedAt ?? "");
    if (runs.filter((item: any) => finishedAt(item) < recorded).at(-1)?.reason !== "test_command_needed") continue;
    const effective = Date.parse((held?.entry === entry.id ? held.recordedAt : entry.answeredAt ?? entry.recordedAt) ?? "");
    if (effective > finishedAt(latest) && !await recordedByImplementer(projectRoot, initiative, slice, entry)) return null;
  }
  return latest;
}

const sliceKey = (initiative: string, slice: string) => ({ kind: "test-command", initiative, slice });

// A slice's own test command record as { state, value }: absent when no record file exists, damaged when it cannot be read or lacks its fields, else held.
async function sliceRecordOf(projectRoot: string, initiative: string, slice: string): Promise<{ state: "absent" | "damaged" | "held"; value: any }> {
  try {
    const { bytes } = await readRecord(projectRoot, sliceKey(initiative, slice));
    if (bytes === null) return { state: "absent", value: null };
    const value = parseStoreJson(bytes.toString("utf8"));
    return validSliceRecord(value) ? { state: "held", value } : { state: "damaged", value: null };
  } catch {
    return { state: "damaged", value: null };
  }
}

/** A slice's own test command record, or null for a slice accepted before slices recorded their command, or one whose record is damaged. */
export async function readSliceTestCommand(projectRoot: string, initiative: string, slice: string) {
  const { state, value } = await sliceRecordOf(projectRoot, initiative, slice);
  return state === "held" ? value : null;
}

const validSliceRecord = (value: any) => isRecord(value) && typeof value.component === "string" && isRecord(value.manifests) && typeof value.folder === "string" && (value.entry === null || typeof value.entry === "string") && (value.command === null || typeof value.command === "string");

/** A slice's own test command record that bytes hold; throws an Error for bytes that a reader takes as damaged. */
export function readSliceTestCommandBytes(bytes: Buffer | string) {
  const value = parseStoreJson(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : bytes);
  if (!validSliceRecord(value)) throw new Error("The slice's test command record lacks its component, manifests, folder, entry, or command.");
  return value;
}

/** The bytes that a slice's own test command record is written as. */
export const sliceContents = (value: any) => `${JSON.stringify({ component: value.component, entry: value.entry, command: value.command, folder: value.folder, chosenBy: value.chosenBy, from: value.from, manifests: value.manifests, recordedAt: value.recordedAt }, null, 2)}\n`;

// The earliest other slice of any initiative whose record holds the same entry, or the slice that one reuses its command from, else null, since a component's record is shared across initiatives.
export async function reusedFrom(projectRoot: string, initiative: string, slice: string, entry: string | null, slices: string[]) {
  if (entry === null) return null;
  const initiatives = new Set([initiative, ...await listInitiatives(projectRoot).catch(() => [])]);
  let earliest: any = null;
  for (const owner of [...initiatives].sort()) {
    const candidates = new Set([...(owner === initiative ? slices : []), ...await listSliceRecords(projectRoot, owner).catch(() => [])]);
    for (const other of [...candidates].sort()) {
      if (owner === initiative && other === slice) continue;
      const held = await readSliceTestCommand(projectRoot, owner, other);
      if (held?.entry !== entry) continue;
      if (!earliest || Date.parse(held.recordedAt) < Date.parse(earliest.held.recordedAt)) earliest = { owner, other, held };
    }
  }
  if (!earliest) return null;
  return isRecord(earliest.held.from) ? earliest.held.from : { initiative: earliest.owner, slice: earliest.other };
}

// Write a slice's record of the given entry, or for a component without entries of its configured command, and return it.
// Every path that copies an entry into a slice's record comes through here, so an entry recorded by an agent marked as the slice's implementer is never written: the record stays as it is, or null when there is none.
async function writeSliceRecord(projectRoot: string, initiative: string, slice: string, declaration: ComponentDeclaration, component: Component, latest: any, { fresh = false, slices = [] as string[] } = {}) {
  if (latest !== null && await recordedByImplementer(projectRoot, initiative, slice, latest)) return readSliceTestCommand(projectRoot, initiative, slice);
  let value: any;
  if (latest === null) {
    const configured = configuredCommand(declaration, component);
    const usable = configured.command !== null && !/^none yet$/i.test(configured.command.trim());
    const folder = usable ? configured.folder : component.folder;
    value = { component: component.identity, entry: null, command: usable ? configured.command : null, folder, chosenBy: usable ? "configuration" : null, from: null, manifests: await manifestDigests(projectRoot, folder, [], { configured: true }) };
  } else {
    const usable = USABLE_STATES.includes(latest.state);
    const folder = latest.folder ?? component.folder;
    const manifests = fresh || !isRecord(latest.manifests) ? await manifestDigests(projectRoot, folder, latest.sources ?? []) : latest.manifests;
    value = { component: component.identity, entry: latest.id, command: usable ? latest.command : null, folder, chosenBy: chosenByOf(latest.state), from: await reusedFrom(projectRoot, initiative, slice, latest.id, slices), manifests };
  }
  value.recordedAt = new Date().toISOString();
  await writeRecord(projectRoot, sliceKey(initiative, slice), sliceContents(value));
  return value;
}

/** The item of an accepted slice whose component's command is not settled, as propose_design and accept_design list it under testCommands, or null when it is settled. */
export async function unsettledCommand(projectRoot: string, slice: string, declaration: ComponentDeclaration, component: Component) {
  const { latest, ...item } = await testCommandState(projectRoot, declaration, component);
  if (!["none", "pending", "rejected", "needs-missing"].includes(item.state) && !item.stale) return null;
  return { slice, component: item.component, state: item.state, gate: item.gate, changedManifests: item.changedManifests, missing: item.missing };
}

/**
 * Record, on acceptance of a slice's design, the command the slice verifies with: its component's latest entry, or its configured command.
 * A started slice that holds a record keeps it, since its command changes only after its verification asks for a new one (clause 24).
 * An entry recorded by the slice's own implementer is passed over for the latest one that is not, or the configured command when there is none.
 */
export async function recordAcceptedCommand(projectRoot: string, initiative: string, slice: string, declaration: ComponentDeclaration, component: Component, slices: string[], { status = null as string | null } = {}) {
  const held = await readSliceTestCommand(projectRoot, initiative, slice);
  if (held && status !== null && STARTED.has(status)) return held;
  const record = await readTestCommandRecord(projectRoot, declaration, component);
  let latest = null;
  for (const entry of [...record.entries].reverse()) {
    if (await recordedByImplementer(projectRoot, initiative, slice, entry)) continue;
    latest = entry;
    break;
  }
  return writeSliceRecord(projectRoot, initiative, slice, declaration, component, latest, { slices });
}

/**
 * The refusal of a start while the entry a slice would record waits for the person, as { gate }, or null.
 * A slice without its own record verifies with the configured command as before, so it is never refused.
 */
export async function startRefusal(projectRoot: string, initiative: string, slice: string, declaration: ComponentDeclaration, component: Component) {
  if (!await readSliceTestCommand(projectRoot, initiative, slice)) return null;
  const latest = (await readTestCommandRecord(projectRoot, declaration, component)).entries.at(-1);
  return latest?.state === "pending" ? { gate: latest.gate ?? null } : null;
}

/** On a slice's start, record the component's latest entry for it when that entry is settled, not stale, and differs from what the slice holds. */
export async function recordStartedCommand(projectRoot: string, initiative: string, slice: string, declaration: ComponentDeclaration, component: Component, slices: string[]) {
  const held = await readSliceTestCommand(projectRoot, initiative, slice);
  if (!held) return null;
  const { latest, ...item } = await testCommandState(projectRoot, declaration, component);
  if (!latest || !["confirmed", "decided", "no-tests"].includes(latest.state) || item.stale) return held;
  const usable = USABLE_STATES.includes(latest.state);
  if (held.entry === latest.id && held.chosenBy === chosenByOf(latest.state) && held.command === (usable ? latest.command : null)) return held;
  return writeSliceRecord(projectRoot, initiative, slice, declaration, component, latest, { slices });
}

/**
 * What verification of a slice with its own record runs: { ready, command, folder, testCommand } with the provenance that results name,
 * or { needed } with what test_command_needed returns, or { none } for a component recorded as having no tests whose manifests are unchanged; null for a slice accepted before slices recorded their command.
 * A usable entry recorded for the slice after its verification returned test_command_needed takes the record's place first, with fresh manifests.
 * A slice without a record whose component had entries when its design was accepted, given as acceptedAt, recorded one then, so a missing record, like a damaged one, needs a new command and never falls back to the configuration.
 * The command and folder that run are always the entry's, or for a record of the configuration the configured ones, and a record that holds others is damaged.
 */
export async function sliceTestCommand(projectRoot: string, initiative: string, slice: string, declaration: ComponentDeclaration, component: Component, slices: string[] = [], { acceptedAt = null as string | null } = {}) {
  const read = await sliceRecordOf(projectRoot, initiative, slice);
  const record = await readTestCommandRecord(projectRoot, declaration, component);
  const accepted = acceptedAt === null ? Number.NaN : Date.parse(acceptedAt);
  if (read.state === "absent" && !Number.isNaN(accepted) && !record.entries.some((item: any) => Date.parse(item.recordedAt) <= accepted)) return null;
  let held: any = read.value;
  const latest = record.entries.at(-1) ?? null;
  // Only an entry recorded for this slice after its verification asked for one replaces its command (clause 24); an entry recorded for another slice, or by its implementer, never does.
  const replacement = await replacementEntry(projectRoot, initiative, slice, component, record, held, await verificationRuns(projectRoot, initiative, slice));
  if (replacement) held = await writeSliceRecord(projectRoot, initiative, slice, declaration, component, replacement, { fresh: true, slices }) ?? held;
  const damaged = (state: string) => ({ needed: { slice, component: component.identity, state, stale: false, changedManifests: [], missing: [], gate: null, message: `Verification of ${slice} did not run anything: its own test command record is missing or damaged, so Prism cannot tell which command proves it. Return BLOCKED naming test_command_needed; an agent other than the implementer discovers the command, and the next verification runs it.` } });
  if (!held) return damaged((await itemOf(projectRoot, declaration, component, record)).state);
  // A record of the configuration, entry null, holds the configured command or none, and .prism/workflow.md among its manifests.
  const configured = held.entry === null;
  const entry = configured ? null : record.entries.find((item: any) => item.id === held.entry) ?? null;
  // An entry recorded by an agent now marked as the slice's implementer never proves its work, however it reached the record, so the slice needs a command recorded by another agent.
  if (entry !== null && await recordedByImplementer(projectRoot, initiative, slice, entry)) {
    return { needed: { slice, component: component.identity, state: entry.state, stale: false, changedManifests: [], missing: [], gate: entry.gate ?? null, message: `Verification of ${slice} did not run anything: its test command was recorded by an agent that implements ${slice}, and the implementer never chooses the command that proves its own work. Return BLOCKED naming test_command_needed; an agent other than the implementer discovers the command, and the next verification runs it.` } };
  }
  const settled = configured || (entry !== null && [...USABLE_STATES, "no-tests"].includes(entry.state));
  const changed = settled ? await changedManifests(projectRoot, held.folder, held.manifests, { sources: entry?.sources ?? [], configured }) : [];
  const state = configured ? (typeof held.command === "string" ? "configured" : (await itemOf(projectRoot, declaration, component, record)).state) : entry?.state ?? "none";
  // What the record may hold: the entry's command and folder, or the configuration's while .prism/workflow.md is unchanged.
  const setting = configured ? configuredCommand(declaration, component) : null;
  const settingUsable = setting !== null && setting.command !== null && !/^none yet$/i.test(setting.command.trim());
  const expected = configured
    ? { command: settingUsable ? setting!.command : null, folder: settingUsable ? setting!.folder : component.folder }
    : entry ? { command: USABLE_STATES.includes(entry.state) ? entry.command : null, folder: entry.folder ?? component.folder } : null;
  // An entry's record written while the entry was not yet usable holds no command and takes the entry's once it is.
  const heldCommand = configured || held.command !== null ? held.command : expected?.command ?? null;
  if (expected && !changed.length && (heldCommand !== expected.command || held.folder !== expected.folder)) return damaged(state);
  const command = expected && !changed.length ? expected.command : null;
  const noTests = !changed.length && (configured ? command === null && state === "no-tests" : entry?.state === "no-tests");
  const asking = configured && command === null ? latest : entry;
  const gate = asking?.gate ?? null;
  const missing = missingNeeds(asking?.needs ?? []);
  if (noTests) return { none: { slice, component: component.identity, gate } };
  if (command === null || changed.length) {
    const reason = changed.length ? `its manifest files ${listed(changed)} changed since the command was recorded` : state === "pending" ? "its component's test command waits for the person's confirmation" : state === "rejected" ? "the person rejected its component's test command" : state === "needs-missing" ? `its component's tests need ${listed(missing.map(needName))}, which ${missing.length === 1 ? "is" : "are"} not available` : "its component has no test command yet";
    return { needed: { slice, component: component.identity, state, stale: changed.length > 0, changedManifests: changed, missing, gate, message: `Verification of ${slice} did not run anything: ${reason}. Return BLOCKED naming test_command_needed${changed.length ? ` and the changed manifests ${listed(changed)}` : ""}; an agent other than the implementer discovers the command, and the next verification runs it.` } };
  }
  return { ready: true, command, folder: expected!.folder, testCommand: { command, folder: expected!.folder, component: component.identity, chosenBy: configured ? "configuration" : chosenByOf(entry!.state), gate: configured ? null : entry!.gate ?? null, from: isRecord(held.from) ? held.from : null } };
}

const isPendingIn = (state: any, id: string) => (state?.pending ?? []).some((item: any) => isRecord(item) && item.id === id);

/** Whether a string is an entry id that record_test_command writes. */
export const isTestCommandEntryId = (value: unknown) => typeof value === "string" && ENTRY_ID.test(value);

const componentName = { type: "string", minLength: 1, maxLength: 200 };
const projectRootSchema = { type: "string", minLength: 1, maxLength: 2000 };
const slugSchema = { type: "string", minLength: 1, maxLength: 120 };

export const TEST_COMMAND_TOOLS = Object.freeze([
  {
    name: "get_test_commands",
    description: "Read the test command record of this repository's components: each component's command as agents discovered it and the person confirmed it or autonomy decided it, kept in the record store when .prism/workflow.md names one and otherwise in the checkout at .prism/test-commands/<repository>/<component>.json. components lists identities <repository>/<component> or bare names; without it every component is listed, the root component first and then in ## Components order, and a name that is no component of this repository is refused with component_unknown, whose components lists the identities. It returns { repository, components }, each item { component, folder, state, command, chosenBy, sources, reason, needs, missing, gate, note, stale, changedManifests, recordedAt }: state is the latest entry's pending, confirmed, decided, rejected, no-tests, or needs-missing, or for a component without entries configured when .prism/workflow.md gives it a command (its own Test command run in its folder, else the repository's under ## Stack run in the project root), no-tests when that command is none yet, and none otherwise; chosenBy is person, autonomy, configuration, or null; folder is project-relative and \"\" for the project root; stale is true when a confirmed or decided command's manifest files (its sources and the package manifests, build files, and test runner configurations at the top level of its folder) appeared, disappeared, or changed in the work tree since it was recorded, and changedManifests lists them. Each read applies the person's answer to a pending command's gate first: confirm makes it confirmed, reject makes it rejected with the note, and Prism closes the gate, while an answer with only a note keeps it pending with that note; a gate whose question, context, or options no longer show the recorded command decides nothing, and Prism closes it and asks the question again.",
    inputSchema: { type: "object", additionalProperties: false, required: ["projectRoot"], properties: { projectRoot: projectRootSchema, components: { type: "array", maxItems: 200, items: componentName } } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "record_test_command",
    description: "Record the test command that an agent discovered for a component, as a new entry of the component's test command record, for the slice or scope it serves. Give exactly one of command (1 to 2000 characters, no line break, run from the component's folder and running all of its tests) and noTests: true for a component without tests, with sources (1 to 50 project-relative files in the work tree it read the command from), reason (1 to 1000 characters), and optional needs, at most 20 items { kind, name, available } with kind service, container, secret, or tool. Under conservative autonomy the entry is pending and Prism asks the person a decision gate on the slice, confirm or reject, which only the person's answer in the review app answers; under broad or full autonomy it is decided and Prism keeps the decision as a closed decision gate with the agent's reason, so no question opens. A need that is not available makes it needs-missing and asks an assistance gate naming each missing need; noTests makes it no-tests and asks nothing. A new entry supersedes the component's earlier pending one and closes its unanswered gate. It returns { component, entry, state, command, gate, missing, message }. Prism refuses, writing nothing and asking nothing, other arguments or a slice the initiative does not hold with validation_failed, a source that is not a file in the work tree with test_source_missing and paths, an unknown component with component_unknown, a shipped initiative with initiative_shipped, a done slice that is not a fit scope with slice_done, and a slice that another holder's live claim covers with slice_claimed. It refuses with test_command_implementer, naming the slice, a call by an agent that called verify_slice without dependents for that slice or a slice below it, and with test_command_fixed a call for a slice that is in-progress or blocked unless its latest verification returned test_command_needed and no usable entry was recorded for it since; a usable entry recorded for such a slice takes the place of its command, and its next verification runs it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["projectRoot", "initiative", "slice", "component", "sources", "reason"],
      properties: {
        projectRoot: projectRootSchema,
        initiative: slugSchema,
        slice: slugSchema,
        component: componentName,
        command: { type: "string", minLength: 1, maxLength: COMMAND_MAX },
        noTests: { type: "boolean", const: true },
        sources: { type: "array", minItems: 1, maxItems: SOURCES_MAX, items: { type: "string", minLength: 1, maxLength: 1000 } },
        reason: { type: "string", minLength: 1, maxLength: REASON_MAX },
        needs: { type: "array", maxItems: NEEDS_MAX, items: { type: "object", additionalProperties: false, required: ["kind", "name", "available"], properties: { kind: { enum: [...NEED_KINDS] }, name: { type: "string", minLength: 1, maxLength: NEED_NAME_MAX }, available: { type: "boolean" } } } }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]);
