import { createHash } from "node:crypto";
import { lstat, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { assertInput, describeErrors } from "./artifact-schema.mjs";
import { withArtifactLock, withFileLock } from "./artifact-store.mjs";
import { SLUG_PATTERN } from "./initiative-graph.mjs";
import { fitScopes, normalizeRequirementReference, readInitiative, scopeLeaves, unfinishedFixes, unfinishedFixesMessage, withInitiativeWriteLocks } from "./initiative.mjs";
import { generatedNotice, writeProjection } from "./projection.mjs";
import { closeShipGate, readCoordinationState } from "./state.mjs";
import { readWorkflowConfig, roadmapPaths } from "./workflow-config.mjs";
import { resolveProjectFile } from "./project-file-path.mjs";
import { conservationStore } from "../conservation/conservation-store.mjs";
import { revisionMismatch } from "./revision.mjs";
import { objectsAt } from "./git-objects.mjs";
import { repositoryOf } from "./verification.mjs";
import { inArtifactStore, listRecordEntries, locateRecord, moveLegacyRecords, oversizedRevision, readRecord, readStoreFileBytes, writeRecord } from "./record-store.mjs";
import { mergeHistory, mergeKeyed, mergeOrder, mergeScalars, MergeConflict, parseVersions } from "./record-merge.mjs";
import { ComponentError, listComponents, listsComponents, readComponents } from "./components.mjs";
import { dependencyNotice } from "./dependency-notices.mjs";
import { latestDependentsRun, verifiedAt } from "./slice-design.mjs";
import { initiativePlan } from "./ship-standing.mjs";
import { acceptLinkedAdrs, linkedAdrProblems, unlinkedAdrs } from "./store-artifacts.mjs";
import { proposeComponents } from "./workspace-manifests.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { storeFileOf } from "./store-reads.mjs";
import { checkCitations } from "./artifact-citations.mjs";
import { documentDigests, entryShippedDecision, hasOpenWork, openWork, openWorkMessage, readSliceDocuments, recordEarlierShips, ShippedHistoryError, writeHistoryMarks } from "./shipped-history.mjs";
import { execGitAsync } from "../git.mjs";

export const BANDS = Object.freeze(["Now", "Next", "Later", "Parked"]);
export const DISPLAY_BANDS = Object.freeze([...BANDS, "Shipped"]);
/** The states an initiative derives: envisioned, planned, and in progress from its records and coordination state, shipped, superseded, killed, merged, and split from a recorded decision. */
export const ROADMAP_STATES = Object.freeze(["envisioned", "planned", "in-progress", "shipped", "superseded", "killed", "merged", "split"]);

/** The decisions that a person's answer to a work item gate records, each taking its entry out of every band. */
export const WORK_ITEM_DECISIONS = Object.freeze(["killed", "merged", "split"]);
const DECISION_KINDS = Object.freeze(["shipped", "superseded", ...WORK_ITEM_DECISIONS]);
const workItemDecision = (item: any) => WORK_ITEM_DECISIONS.includes(item?.decision?.kind);
const RECORD_MAX_BYTES = 1024 * 1024;
const HISTORY_LIMIT = 500;

export class RoadmapError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "RoadmapError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: string, message: string, details?: Record<string, unknown>) => new RoadmapError(code, message, details);
const text = { type: "string", minLength: 1, maxLength: 4000 };
const id = { type: "string", minLength: 1, maxLength: 120 };
const ids = { type: "array", maxItems: 200, items: id };
const references = { type: "array", maxItems: 200, items: text };
const object = (properties: any, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, properties, required });
const band = { enum: BANDS };
const position = { type: "integer", minimum: 0, maximum: 10000 };
// A fix to shipped work names the shipped initiative and the slices whose work it corrects.
const corrects = object({ initiative: id, slices: { type: "array", maxItems: 200, items: id } });

// A workspace name is a short label for people, so it stays on one line; an empty name clears it.
export const WORKSPACE_NAME_MAX = 64;

export function workspaceNameProblem(value: any) {
  if (typeof value !== "string") return "workspaceName must be a string.";
  if (value !== value.trim() || !value) return "workspaceName must be non-empty and have no leading or trailing spaces.";
  if (value.length > WORKSPACE_NAME_MAX) return `workspaceName must have at most ${WORKSPACE_NAME_MAX} characters.`;
  if (/[\u0000-\u001f\u007f]/.test(value)) return "workspaceName must be one line without control characters.";
  return null;
}

export const GET_ROADMAP_SCHEMA = object({ projectRoot: text, initiative: { type: "string", minLength: 1, maxLength: 120 } }, ["projectRoot"]);
export const UPDATE_ROADMAP_SCHEMA = object({
  projectRoot: text,
  expectedRevision: { oneOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
  actor: text,
  operations: { type: "array", minItems: 1, maxItems: 100, items: { oneOf: [
    object({ op: { const: "set_serves" }, serves: text }),
    object({ op: { const: "set_workspace_name" }, name: { type: "string", maxLength: WORKSPACE_NAME_MAX } }, ["op", "name"]),
    object({ op: { const: "add_initiative" }, id, title: text, intent: text, pillar: text, band, position, requirements: references, requires: ids, rationale: text, corrects }, ["op", "id", "title", "intent", "band"]),
    object({ op: { const: "update_initiative" }, id, title: text, intent: text, pillar: text, requirements: references, rationale: text, corrects }, ["op", "id"]),
    object({ op: { const: "place" }, id, band, position }, ["op", "id", "band"]),
    object({ op: { const: "set_requires" }, id, requires: ids }),
    object({ op: { const: "ship" }, id, afterGate: id }, ["op", "id"]),
    object({ op: { const: "record_legacy_ship" }, id }, ["op", "id"]),
    object({ op: { const: "supersede" }, id, by: id, reason: text }),
    object({ op: { const: "set_open_questions" }, questions: { type: "array", maxItems: 100, items: text } }),
    object({ op: { const: "replace_hand_written_projection" } }),
    object({ op: { const: "regenerate_markdown" } })
  ] } }
}, ["projectRoot", "expectedRevision", "operations"]);

function validateInput(schema: any, input: any) {
  try {
    assertInput(schema, input);
  } catch (error) {
    throw fail("validation_failed", `The roadmap arguments are invalid: ${describeErrors(error.errors)}`, { errors: error.errors });
  }
}

async function resolveRoadmap(projectRoot: string, createParent = false) {
  const config = await readWorkflowConfig(projectRoot);
  const paths = roadmapPaths(config);
  if (!paths) throw fail("invalid_config", "The workflow config disables the roadmap path.");
  const record = await locateRecord(projectRoot, { kind: "roadmap" });
  // With a store the roadmap view is a store artifact, so the checkout gets no folder for it.
  const inStore = await inArtifactStore(projectRoot, paths.projection);
  const projection = inStore ? { relative: paths.projection } : await resolveProjectFile(projectRoot, paths.projection, createParent, path.posix.basename(paths.projection));
  return { root: record.root, config, recordPath: record.path, target: record.target, projectionPath: projection.relative, inStore, recordName: path.posix.basename(paths.record) };
}

// The requirement references each roadmap entry holds, by entry id, read before the update's locks for its citation check; an unreadable roadmap holds none, and its update is refused later.
async function heldRequirements(projectRoot: any) {
  const loaded = await resolveRoadmap(projectRoot).then(loadRoadmap).catch(() => null);
  const entries = loaded?.valid ? loaded.record?.initiatives ?? [] : [];
  return new Map(entries.map((entry: any) => [entry.id, new Set(entry.requirements ?? [])]));
}

function emptyRoadmap() {
  return { schemaVersion: 1, serves: "", initiatives: [], openQuestions: [], history: [] };
}

function validateRoadmap(raw: any) {
  const errors = [];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return ["The roadmap record must be a JSON object."];
  if (raw.schemaVersion !== 1) errors.push("schemaVersion must be 1.");
  if (typeof raw.serves !== "string") errors.push("serves must be a string.");
  if (raw.workspaceName !== undefined && workspaceNameProblem(raw.workspaceName)) errors.push(workspaceNameProblem(raw.workspaceName));
  if (!Array.isArray(raw.openQuestions) || raw.openQuestions.some((item: any) => typeof item !== "string")) errors.push("openQuestions must be an array of strings.");
  if (!Array.isArray(raw.history)) errors.push("history must be an array.");
  if (!Array.isArray(raw.initiatives)) return [...errors, "initiatives must be an array."];
  const known = new Set();
  for (const [index, item] of raw.initiatives.entries()) {
    const field = `initiatives[${index}]`;
    if (!item || typeof item !== "object") { errors.push(`${field} must be an object.`); continue; }
    if (typeof item.id !== "string" || !SLUG_PATTERN.test(item.id)) errors.push(`${field}.id must use letters, digits, hyphens, or underscores.`);
    else if (known.has(item.id)) errors.push(`${field}.id duplicates ${item.id}.`);
    known.add(item.id);
    if (typeof item.title !== "string" || !item.title.trim()) errors.push(`${field}.title must be a non-empty string.`);
    if (typeof item.intent !== "string" || !item.intent.trim()) errors.push(`${field}.intent must be a non-empty string.`);
    if (!BANDS.includes(item.band)) errors.push(`${field}.band must be one of ${BANDS.join(", ")}.`);
    for (const key of ["requirements", "requires"]) if (!Array.isArray(item[key]) || item[key].some((value) => typeof value !== "string")) errors.push(`${field}.${key} must be an array of strings.`);
    if (item.decision !== null && !DECISION_KINDS.includes(item.decision?.kind)) errors.push(`${field}.decision must be null, ${DECISION_KINDS.slice(0, -1).join(", ")}, or ${DECISION_KINDS.at(-1)}.`);
    else if (item.decision?.kind === "shipped") errors.push(...shippedDocumentErrors(item.decision, `${field}.decision`));
    else if (item.decision?.kind === "killed" && (typeof item.decision.reason !== "string" || !item.decision.reason.trim() || typeof item.decision.gate !== "string" || typeof item.decision.at !== "string")) errors.push(`${field}.decision must give the reason it was killed, its gate, and its time.`);
    else if (item.decision?.kind === "merged" && (typeof item.decision.into !== "string" || typeof item.decision.gate !== "string" || typeof item.decision.at !== "string")) errors.push(`${field}.decision must name the entry it merged into, its gate, and its time.`);
    else if (item.decision?.kind === "split" && (!Array.isArray(item.decision.into) || item.decision.into.length < 2 || item.decision.into.some((part: any) => typeof part !== "string") || typeof item.decision.gate !== "string" || typeof item.decision.at !== "string")) errors.push(`${field}.decision must name the two or more entries it split into, its gate, and its time.`);
    if (item.corrects !== undefined && (!item.corrects || typeof item.corrects !== "object" || typeof item.corrects.initiative !== "string" || !Array.isArray(item.corrects.slices) || !item.corrects.slices.length || item.corrects.slices.some((value: any) => typeof value !== "string"))) errors.push(`${field}.corrects must be { initiative, slices } with at least one slice.`);
  }
  for (const item of raw.initiatives) {
    for (const target of item.requires ?? []) {
      if (target === item.id) errors.push(`${item.id} cannot require itself.`);
      else if (!known.has(target)) errors.push(`${item.id} requires unknown initiative ${target}.`);
    }
    if (item.corrects && typeof item.corrects.initiative === "string") {
      if (item.corrects.initiative === item.id) errors.push(`${item.id} cannot correct itself.`);
      else if (!known.has(item.corrects.initiative)) errors.push(`${item.id} corrects unknown initiative ${item.corrects.initiative}.`);
    }
    if (item.decision?.kind === "superseded" && !known.has(item.decision.by)) errors.push(`${item.id} is superseded by unknown initiative ${item.decision.by}.`);
    if (item.decision?.kind === "merged" && typeof item.decision.into === "string" && (item.decision.into === item.id || !known.has(item.decision.into))) errors.push(`${item.id} is merged into unknown entry ${item.decision.into}.`);
    if (item.decision?.kind === "split" && Array.isArray(item.decision.into)) for (const part of item.decision.into) if (part === item.id || !known.has(part)) errors.push(`${item.id} is split into unknown entry ${part}.`);
  }
  if (errors.length === 0) {
    const graph = new Map<string, any>(raw.initiatives.map((item: any) => [item.id, item.requires]));
    const visiting = new Set();
    const done = new Set();
    const visit = (node: any) => {
      if (done.has(node)) return;
      if (visiting.has(node)) throw fail("invalid_roadmap", `Initiative requirements form a cycle through ${node}.`);
      visiting.add(node);
      graph.get(node).forEach(visit);
      visiting.delete(node);
      done.add(node);
    };
    try { graph.forEach((_, node) => visit(node)); } catch (error) { errors.push(error.message); }
  }
  return errors;
}

// A shipped decision records its slice documents once: documents with each path and SHA-256, when they were recorded, and whether at ship or at a first read.
function shippedDocumentErrors(decision: any, field: string) {
  const errors = [];
  if (decision.documents !== undefined && (!Array.isArray(decision.documents) || decision.documents.some((item: any) => typeof item?.path !== "string" || !/^[0-9a-f]{64}$/.test(item?.sha256 ?? "")))) errors.push(`${field}.documents must be an array of { path, sha256 }.`);
  if (decision.documentsRecordedAt !== undefined && typeof decision.documentsRecordedAt !== "string") errors.push(`${field}.documentsRecordedAt must be a string.`);
  if (decision.documentsFrom !== undefined && !["ship", "first-read"].includes(decision.documentsFrom)) errors.push(`${field}.documentsFrom must be ship or first-read.`);
  return errors;
}

export function serializeRoadmap(record: any) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** The bytes of a new workspace's first roadmap record, empty but for its workspace name, which the caller has checked with workspaceNameProblem. */
export function firstRoadmapBytes(workspaceName: string) {
  return serializeRoadmap({ ...emptyRoadmap(), workspaceName });
}

/**
 * Merge three versions of the roadmap record by structure for store sync: each initiative entry by id, their order, open questions, and each scalar.
 * Returns { contents } with the canonical bytes of a valid merged record, or { conflict } when a unit changed differently on both sides or the result is invalid.
 */
export function mergeRoadmapRecord(versions: any) {
  try {
    const { base, local, upstream } = parseVersions(versions, emptyRoadmap);
    if ([base, local, upstream].some((record) => !record || typeof record !== "object" || Array.isArray(record) || !Array.isArray(record.initiatives) || !Array.isArray(record.history))) throw new MergeConflict("A version of the roadmap record has no initiatives or history list.");
    const byId = (record: any) => Object.fromEntries(record.initiatives.map((item: any) => [item?.id, item]));
    const ids = (record: any) => record.initiatives.map((item: any) => item?.id);
    const entries = mergeKeyed("Initiative", byId(base), byId(local), byId(upstream));
    const order = mergeOrder("The initiative order", ids(base), ids(local), ids(upstream), new Set(Object.keys(entries)));
    // The open questions are one unit, like a scalar, and the merged record keeps the upstream's key order, as a tool write would.
    const scalars = mergeScalars(base, local, upstream, ["initiatives", "history"]);
    const merged: Record<string, any> = {};
    for (const key of new Set([...Object.keys(upstream), ...Object.keys(local), ...Object.keys(base)])) {
      if (key === "initiatives") merged.initiatives = order.map((id) => entries[id]);
      else if (key === "history") merged.history = mergeHistory(base.history, local.history, upstream.history, HISTORY_LIMIT);
      else if (Object.hasOwn(scalars, key)) merged[key] = scalars[key];
    }
    const errors = validateRoadmap(merged);
    if (errors.length) return { conflict: `The merged roadmap record is invalid: ${errors[0]}`, invalid: true };
    const contents = serializeRoadmap(merged);
    if (Buffer.byteLength(contents) > RECORD_MAX_BYTES) return { conflict: "The merged roadmap record exceeds 1 MiB.", invalid: true };
    return { contents };
  } catch (error) {
    return error instanceof MergeConflict ? { conflict: error.message } : { conflict: `The roadmap record versions could not be merged: ${error.message}`, invalid: true };
  }
}

async function loadRoadmap(resolved: any) {
  let contents;
  try {
    // The record is read without following a link and only within its 1 MiB bound, so a larger file reads as a damaged record, unread.
    contents = await readStoreFileBytes(resolved.target, RECORD_MAX_BYTES);
  } catch (error) {
    if (error.tooLarge) return { exists: true, revision: oversizedRevision(error), record: null, valid: false, errors: [error.message] };
    throw error;
  }
  if (contents === null) return { exists: false, revision: null, record: null, valid: true, errors: [] };
  const revision = createHash("sha256").update(contents).digest("hex");
  // In a record store the parse and its check are a value derived once per store revision and file version, and each read gets its own copy, since an update changes the record it reads.
  const kept = storeFileOf(resolved.target);
  if (kept) return structuredClone(await kept.layer.derived(`roadmap-record\0${kept.relative}\0${revision}`, () => parseRoadmap(contents, revision)));
  return parseRoadmap(contents, revision);
}

/** The roadmap record that bytes hold, read as get_roadmap reads it; throws an Error naming the first problem when it is no valid record. */
export function readRoadmapBytes(bytes: Buffer) {
  const parsed = parseRoadmap(bytes, "");
  if (!parsed.valid) throw new Error(parsed.errors[0]);
  return parsed.record;
}

function parseRoadmap(contents: Buffer, revision: string) {
  let raw;
  try {
    raw = parseStoreJson(contents.toString("utf8"));
  } catch {
    return { exists: true, revision, record: null, valid: false, errors: ["The roadmap record must contain valid JSON."] };
  }
  const errors = validateRoadmap(raw);
  return { exists: true, revision, record: raw, valid: errors.length === 0, errors };
}

/**
 * What keeps a finished initiative from shipping by its components: { problem } with the refusal of an invalid ## Components declaration,
 * or { scopes }, each fit scope { scope, blocked, reason } whose leaves record a component and whose latest recorded dependents' run does not let it ship:
 * not_run with blocked [] when no dependents' run is recorded, stale with blocked the run's dependents and run naming its record path when the run started before a leaf of the scope last passed verification,
 * and failed with blocked the dependents that run blocked.
 * It reads only the recorded runs and derives nothing, and a repository that declares no components ships without a dependents' run.
 */
export async function dependentsBlockers(projectRoot: string, config: any, initiative: string, record: any) {
  let declaration;
  try {
    declaration = readComponents(config);
  } catch (error) {
    if (error instanceof ComponentError) return { problem: error, scopes: [] };
    throw error;
  }
  if (!declaration.declared.length) return { scopes: [] };
  const scopes = [];
  for (const scope of fitScopes(record)) {
    const recorded = scopeLeaves(record, scope).some((leaf) => typeof record.slices[leaf]?.component === "string");
    if (!recorded) continue;
    const latest = await latestDependentsRun(projectRoot, initiative, scope).catch(() => null);
    if (!latest) {
      scopes.push({ scope, blocked: [], reason: "not_run" });
      continue;
    }
    const ran = (Array.isArray(latest.entry?.components) ? latest.entry.components : []).map((component: any) => component?.name).filter((name: unknown) => typeof name === "string");
    // A run that started before a leaf of the scope last passed verification tested the scope's earlier content, so none of its results count.
    const started = Date.parse(latest.entry?.startedAt ?? "");
    const verified = Number.isNaN(started) ? [] : await Promise.all(scopeLeaves(record, scope).map((leaf) => verifiedAt(projectRoot, initiative, leaf).catch(() => null)));
    if (Number.isNaN(started) || verified.some((finished) => finished !== null && finished >= started)) {
      scopes.push({ scope, blocked: ran, reason: "stale", run: latest.path });
      continue;
    }
    // A run passed when it passed and blocked no dependent, as a no_tests dependent that ran nothing is never blocked.
    const blocked = Array.isArray(latest.entry?.blocked) ? latest.entry.blocked : [];
    if (latest.entry?.passed !== true || blocked.length) scopes.push({ scope, blocked: blocked.length ? blocked : ran, reason: "failed" });
  }
  return { scopes };
}

// A ship looks for each slice's squash commit among this many of the newest first-parent commits of the default branch.
const SHIP_HISTORY_MAX = 1000;
const SHIP_FETCH_TIMEOUT_MS = 120000;
const gitEnv = () => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" });

// Git's answer to a question about the shipping checkout, or null when Git cannot answer it.
async function gitOutput(root: string, args: string[], options = {}) {
  try { return (await execGitAsync(args, { cwd: root, env: gitEnv(), maxBuffer: 64 * 1024 * 1024, ...options })).stdout; }
  catch { return null; }
}

/**
 * The newest first-parent commits of the default branch of the checkout's origin, newest first and at most SHIP_HISTORY_MAX, after a fetch of origin whose failure is ignored:
 * the branch is refs/remotes/origin/HEAD, else origin/main, else origin/master, and [] when the checkout has none of them.
 */
async function defaultBranchHistory(root: string) {
  await gitOutput(root, ["fetch", "--quiet", "origin"], { timeout: SHIP_FETCH_TIMEOUT_MS });
  for (const ref of ["refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master"]) {
    const commit = (await gitOutput(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`]))?.trim();
    if (!commit) continue;
    return ((await gitOutput(root, ["rev-list", "--first-parent", `--max-count=${SHIP_HISTORY_MAX}`, "--end-of-options", commit])) ?? "").split("\n").filter(Boolean);
  }
  return [];
}

const COMMIT_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * The changes to the paths that each of the commits makes, as a Map from commit to [{ path, blob }], blob null for a removed path, or null when Git cannot answer:
 * with firstParent each commit is compared with its first parent only, else with each of its parents, so a merge names the files as it leaves them.
 */
async function changesOf(root: string, commits: any, paths: string[], firstParent: any) {
  const changes = new Map();
  if (!commits.length || !paths.length) return changes;
  const running = execGitAsync(["--literal-pathspecs", "diff-tree", "--stdin", "-r", "-m", ...(firstParent ? ["--first-parent"] : []), "--raw", "-z", "--no-abbrev", "--no-renames", "--relative", "--", ...paths], { cwd: root, env: gitEnv(), maxBuffer: 256 * 1024 * 1024, input: `${commits.join("\n")}\n` });
  let output;
  try { output = (await running).stdout; }
  catch { return null; }
  // The output names each commit that changes one of the files, followed by its changes, each a raw line and a path; a merge names its commit once for each parent.
  let current = null;
  const fields = output.split("\0");
  for (let at = 0; at < fields.length; at += 1) {
    const field = fields[at];
    if (!field) continue;
    if (field.startsWith(":")) {
      const object = field.split(" ")[3];
      changes.get(current)?.push({ path: fields[at + 1], blob: /^0+$/.test(object ?? "") ? null : object });
      at += 1;
    } else {
      current = field.trim().split(" ")[0];
      if (!changes.has(current)) changes.set(current, []);
    }
  }
  return changes;
}

/**
 * The oldest of the commits, given newest first along the first-parent history, whose tree holds each recorded path at a blob that accepted allows for it, or null when none does.
 * It reads the files of the oldest commit and then only the first-parent changes to those files of each newer commit, so one Git command answers for all of them.
 */
async function shipCommit(root: string, commits: any, accepted: any) {
  const paths = [...accepted.keys()];
  if (!commits.length || !paths.length) return null;
  const oldest = commits.at(-1);
  const held = await objectsAt(root, oldest, paths);
  if (held === null) return null;
  const matches = () => paths.every((file) => accepted.get(file).has(held.get(file)));
  if (matches()) return oldest;
  const newer = commits.slice(0, -1).reverse();
  if (!newer.length) return null;
  const changes = await changesOf(root, newer, paths, true);
  if (changes === null) return null;
  for (const commit of newer) {
    for (const change of changes.get(commit) ?? []) if (held.has(change.path)) held.set(change.path, change.blob);
    if (matches()) return commit;
  }
  return null;
}

/**
 * The blobs that each path takes in the commits that descend from the verified commit and that a ref of the checkout holds, such as later commits of the branch it was verified on,
 * blob null where such a commit removes the path, so a squash of that branch, which holds its latest files, counts as holding the verified work.
 */
async function descendantBlobs(root: string, verified: any, paths: string[]) {
  const found = new Map(paths.map((file: string) => [file, new Set()]));
  const tips = [...new Set(((await gitOutput(root, ["for-each-ref", "--contains", verified, "--format=%(objectname)"])) ?? "").split("\n").filter((line) => COMMIT_PATTERN.test(line)))];
  if (!tips.length) return found;
  const commits = ((await gitOutput(root, ["rev-list", "--ancestry-path", `--max-count=${SHIP_HISTORY_MAX}`, ...tips, "--not", verified])) ?? "").split("\n").filter(Boolean);
  const changes = await changesOf(root, commits, paths, false);
  for (const list of changes?.values() ?? []) for (const change of list) found.get(change.path)?.add(change.blob);
  return found;
}

/**
 * The newest commits of the default branch history, given newest first, that the verified commit does not already contain, the verified commit itself included,
 * or all of them when Git cannot tell, so the commit a slice ships in is never one it was built on.
 */
async function commitsAfter(root: string, commits: any, verified: any) {
  if (!commits.length) return commits;
  const output = await gitOutput(root, ["rev-list", "--first-parent", `--max-count=${commits.length}`, commits[0], "--not", `${verified}^@`]);
  if (output === null) return commits;
  const count = output.split("\n").filter(Boolean).length;
  return commits.slice(0, count);
}

/**
 * What a ship records about each done leaf slice with a passing verification run: { <slug>: { repository, verified, shipped } },
 * verified the latest passing run's checkout head and shipped the oldest commit of the default branch, after those the verified commit contains, that holds the slice's verified work,
 * or null when the run's repository is not the shipping checkout's, the run recorded no files, or no commit qualifies.
 * A commit holds the work when it holds each file the run recorded at the recorded blob or at a later one that a commit descending from the verified commit gives the file,
 * as later slices and fixes on a squash-merged branch do, so the ship needs a ref of the checkout, such as that branch, to still hold the verified commit.
 */
async function shippedSlices(root: string, initiative: string) {
  let loaded;
  try { ({ loaded } = await readInitiative(root, initiative)); }
  catch { return {}; }
  if (!loaded.valid || !loaded.analysis) return {};
  const slices: Record<string, any> = {};
  const runs: Record<string, any> = {};
  for (const slug of loaded.analysis.leaves) {
    if (loaded.analysis.slices[slug]?.status !== "done") continue;
    const entries = await listRecordEntries(root, { kind: "runs", initiative, slice: slug }).catch(() => []);
    const run = entries.filter((item) => item.entry?.kind === "verification" && item.entry.passed === true).at(-1)?.entry;
    if (!run) continue;
    runs[slug] = run;
    slices[slug] = { repository: run.checkout?.repository ?? null, verified: run.checkout?.head ?? null, shipped: null };
  }
  const own = Object.keys(slices).length ? await repositoryOf(root).catch(() => null) : null;
  const filesOf = (run: any) => Array.isArray(run.files) ? run.files.filter((file: any) => typeof file?.path === "string" && (file.blob === null || typeof file.blob === "string")) : [];
  const looked = Object.keys(slices).filter((slug) => own && slices[slug].repository === own && COMMIT_PATTERN.test(slices[slug].verified ?? "") && filesOf(runs[slug]).length);
  if (!looked.length) return slices;
  const commits = await defaultBranchHistory(root);
  for (const slug of looked) {
    const files = filesOf(runs[slug]);
    const paths = files.map((file: any) => file.path);
    const accepted = new Map<string, Set<any>>(files.map((file: any) => [file.path, new Set([file.blob])]));
    for (const [file, blobs] of await descendantBlobs(root, slices[slug].verified, paths)) for (const blob of blobs) accepted.get(file)!.add(blob);
    slices[slug].shipped = await shipCommit(root, await commitsAfter(root, commits, slices[slug].verified), accepted);
  }
  return slices;
}

const dependentsMessage = (scopes: any) => `The initiative cannot ship while the dependents of a finished scope are red or have not run: ${scopes.map((item: any) => `${item.scope} (${item.reason === "stale" ? `the run ${item.run} predates the scope's latest verified change` : item.reason === "failed" ? "failed or declined" : "no dependents' run recorded"}${item.blocked.length ? `: ${item.blocked.join(", ")}` : ""})`).join("; ")}. Run verify_slice with dependents for each scope, and fix or allow what it reports.`;

const unlinkedMessage = (adrs: any) => `The initiative cannot ship while a Proposed ADR cites its requirements and no slice.md links it, since the ship would leave that ADR Proposed: ${adrs.map((adr: any) => `${adr.path} in scope ${adr.scope} (cites ${adr.requirements.join(", ")})`).join("; ")}. Link each ADR that the initiative's contract relies on from the slice.md that relies on it with update_artifact, so the person sees it at the correctness gate and the ship accepts it, then ask a new correctness gate and ship; an ADR of another initiative is linked from that initiative's slice.md.`;

const ambiguousMessage = (adrs: any, outcome: any) => `A link in a slice.md could name ADRs at the same path in two or more scopes, none of them the scope of that slice.md, so the ship cannot tell which one it accepts${outcome}: ${adrs.map((adr: any) => `${adr.path} in scopes ${adr.scopes.join(", ")}`).join("; ")}. Keep the ADR in one of those scopes, or keep the slice.md in the scope of the one it means, then ask a new correctness gate and ship.`;

/**
 * The codes of the diagnostics that name work keeping an initiative from shipping, such as an open gate or an unfinished fix, rather than a problem with its records.
 * Every other diagnostic of a derived entry says that a record cannot be read or breaks its format.
 */
export const SHIP_BLOCKER_CODES: ReadonlySet<string> = new Set(["open_work", "fixes_unfinished", "dependents_blocked", "adr_unlinked"]);

const withoutGates = (work: any, exempt: any) => exempt.size ? { ...work, gates: work.gates.filter((gate: any) => !exempt.has(gate.id)) } : work;

// Open work refuses ship before any leaf check, so it is reported whether or not the leaves are done or the initiative record is readable.
// exempt names the pending gates that are not open work, as the correctness gate that confirms a ship with a record store.
async function withOpenWork(projectRoot: string, item: any, result: any, options = {}, exempt = new Set()) {
  const found = await openWork(projectRoot, item.id, options).catch(() => null);
  const work = found && withoutGates(found, exempt);
  if (!work || !hasOpenWork(work)) return null;
  const { derived } = result;
  const diagnostic = { code: "open_work", message: openWorkMessage(item.id, work), ...work };
  return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, diagnostic] }, blocker: derived.readyToShip ? { open: work } : result.blocker };
}

// The pending gates that a ship does not count as open work: the gate it names in afterGate, which confirms it and closes with it.
// Read for readyToShip, where no ship names one yet, that is the newest pending correctness gate in a project with a record store, which a ship then names,
// so an older pending gate, such as an unanswered correctness gate asked before it, stays open work for both.
function confirmingGates(config: any, state: any, ship: any) {
  if (ship) return new Set(ship.afterGate === undefined ? [] : [ship.afterGate]);
  if (!hasStore(config) || !Array.isArray(state?.pending)) return new Set();
  const newest = state.pending.filter((gate: any) => isGate(gate) && gate.kind === "correctness")
    .reduce((latest: any, gate: any) => latest && String(latest.askedAt ?? "") > String(gate.askedAt ?? "") ? latest : gate, null);
  return new Set(newest ? [newest.id] : []);
}

// The facts of an initiative and what keeps it from shipping: blocker is null, { leaves: true } while a leaf is not done, { open } for open work, { fixes } for unfinished fixes, { problem } for an invalid declaration, { scopes } for blocked dependents, { unlinked } for Proposed ADRs that cite its requirements and that no slice.md links, or, read for readyToShip only, { ambiguous } or { linkProblem } for linked ADRs that the ship would refuse.
// ship is { afterGate } when a ship asks, so the gate it names is the one pending gate that is not open work, with or without a record store.
async function deriveItem(projectRoot: string, config: any, item: any, ship: any = null) {
  const base: Record<string, any> = { id: item.id, band: item.band, state: "envisioned", readyToShip: false, progress: null, active: [], diagnostics: [] };
  const leaves = { leaves: true };
  if (item.decision?.kind === "shipped") return { derived: { ...base, band: "Shipped", state: "shipped" }, blocker: null };
  if (item.decision?.kind === "superseded") return { derived: { ...base, state: "superseded", supersededBy: item.decision.by }, blocker: leaves };
  // A killed, merged, or split work item is out of every band: its entry stays as history, with the reason it was killed or the entries that carry its shaping on.
  if (item.decision?.kind === "killed") return { derived: { ...base, band: null, state: "killed", reason: item.decision.reason }, blocker: leaves };
  if (item.decision?.kind === "merged") return { derived: { ...base, band: null, state: "merged", mergedInto: item.decision.into }, blocker: leaves };
  if (item.decision?.kind === "split") return { derived: { ...base, band: null, state: "split", splitInto: [...item.decision.into] }, blocker: leaves };
  let initiative;
  try {
    initiative = await readInitiative(projectRoot, item.id);
  } catch (error) {
    const result = { derived: { ...base, diagnostics: [{ code: error.code ?? "initiative_unreadable", message: error.message }] }, blocker: leaves };
    return await withOpenWork(projectRoot, item, result) ?? result;
  }
  const { loaded } = initiative;
  if (!loaded.exists) {
    const result = { derived: base, blocker: leaves };
    return await withOpenWork(projectRoot, item, result) ?? result;
  }
  if (!loaded.valid) {
    const result = { derived: { ...base, state: "planned", diagnostics: loaded.errors.map((message: any) => ({ code: "invalid_initiative", message })) }, blocker: leaves };
    return await withOpenWork(projectRoot, item, result) ?? result;
  }
  const analysis = loaded.analysis!;
  const progress = { leaves: analysis.leaves.length, ...analysis.counts };
  let active = [];
  let state;
  try {
    state = await readCoordinationState({ projectRoot, initiative: item.id });
    active = state.state?.active ?? [];
  } catch (error) {
    base.diagnostics.push({ code: error.code ?? "state_unreadable", message: error.message });
  }
  const started = analysis.leaves.some((slug: string) => analysis.slices[slug].status !== "not-started") || active.length > 0;
  const derived: Record<string, any> = { ...base, state: started ? "in-progress" : "planned", readyToShip: analysis.complete[analysis.root] === true, progress, active, root: analysis.root };
  if (state) {
    // With a record store, a ship waits on a correctness gate, so the newest pending one leaves the initiative ready to ship with that gate as afterGate.
    const open = await withOpenWork(projectRoot, item, { derived, blocker: leaves }, { record: loaded.record, state }, confirmingGates(config, state.state, ship));
    if (open) return open;
  }
  // Unfinished fixes to done work refuse ship after open work and before the leaf check, since an unfinished fix slice is also a leaf that is not done.
  const fixes = unfinishedFixes(loaded.record);
  if (fixes.length) return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, { code: "fixes_unfinished", message: unfinishedFixesMessage(item.id, fixes), fixes }] }, blocker: { fixes } };
  if (!derived.readyToShip) return { derived, blocker: leaves };
  // A finished initiative is ready to ship only once ship would succeed: its declaration is valid and every finished scope's dependents passed.
  const found = await dependentsBlockers(projectRoot, config, item.id, loaded.record);
  if (found.problem) return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, { code: found.problem.code, message: found.problem.message }] }, blocker: { problem: found.problem } };
  if (found.scopes.length) return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, { code: "dependents_blocked", message: dependentsMessage(found.scopes), scopes: found.scopes }] }, blocker: { scopes: found.scopes } };
  // With a store, a ship accepts only the ADRs its slice.md files link, so a Proposed ADR that cites the initiative's requirements and that no slice.md links would stay Proposed unseen.
  if (hasStore(config)) {
    const { plan } = await initiativePlan(projectRoot, item.id);
    const adrs = await unlinkedAdrs(projectRoot, plan, Array.isArray(item.requirements) ? item.requirements : []);
    if (adrs.length) return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, { code: "adr_unlinked", message: unlinkedMessage(adrs), adrs }] }, blocker: { unlinked: adrs } };
    // A ship then reads the ADRs that its slice.md files link, refusing a link it cannot resolve to one scope or a slice.md it cannot read, so readyToShip reads them as it does.
    // A ship makes this read itself after it checks its gate, so its own refusals keep their order.
    if (!ship && plan !== null) {
      let ambiguous;
      try {
        ({ ambiguous } = await linkedAdrProblems(projectRoot, plan));
      } catch (error) {
        if (error?.code !== "artifact_too_large") throw error;
        const problem = { code: error.code, message: error.message, ...(typeof error.path === "string" ? { path: error.path, scope: error.scope?.label ?? null } : {}) };
        return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, problem] }, blocker: { linkProblem: problem } };
      }
      if (ambiguous.length) return { derived: { ...derived, readyToShip: false, diagnostics: [...derived.diagnostics, { code: "adr_ambiguous", message: ambiguousMessage(ambiguous, ""), adrs: ambiguous }] }, blocker: { ambiguous } };
    }
  }
  return { derived, blocker: null };
}

// Progress states come from the initiative record and coordination state; shipped, superseded, killed, merged, and split are recorded decisions.
export async function deriveInitiative(projectRoot: string, config: any, item: any) {
  return (await deriveItem(projectRoot, config, item)).derived;
}

function publicResult(resolved: any, loaded: any, derivedItems: any = null) {
  return {
    recordPath: resolved.recordPath,
    projectionPath: resolved.projectionPath,
    exists: loaded.exists,
    revision: loaded.revision,
    valid: loaded.valid,
    errors: loaded.errors,
    record: loaded.record,
    // Each initiative's recorded decision beside its id, so a shipped one's slices and their commits read without the whole record.
    initiatives: (loaded.valid && Array.isArray(loaded.record?.initiatives) ? loaded.record.initiatives : []).map((item: any) => ({ id: item.id, decision: item.decision })),
    ...(derivedItems ? { derived: derivedItems } : {})
  };
}

/**
 * A roadmap result narrowed to some initiatives: their record entries, decisions, and derived state, without the other entries or the record's history.
 * A read that names one initiative refuses an id the roadmap does not hold, so a typo does not read as an empty roadmap.
 */
function onlyInitiatives(result: any, ids: string[], refuseUnknown = false) {
  const wanted = new Set(ids);
  const entries = Array.isArray(result.record?.initiatives) ? result.record.initiatives.filter((item: any) => wanted.has(item.id)) : [];
  if (refuseUnknown && result.record && result.valid && entries.length !== wanted.size) throw fail("unknown_initiative", `The roadmap has no initiative ${ids.filter((id) => !entries.some((item: any) => item.id === id)).join(", ")}.`);
  const { history, initiatives, ...record } = result.record ?? {};
  return {
    ...result,
    ...(result.record ? { record: { ...record, initiatives: entries } } : {}),
    initiatives: (result.initiatives ?? []).filter((item: any) => wanted.has(item.id)),
    ...(result.derived ? { derived: result.derived.filter((item: any) => wanted.has(item.id)) } : {})
  };
}

/**
 * What an agent needs back from update_roadmap: the new revision and the entries its operations named, not the whole roadmap, which get_roadmap reads.
 * An update without named entries, such as set_serves or set_open_questions, keeps the record's own fields beside them.
 */
export function roadmapAcknowledgement(result: any, operations: any[]) {
  const ids = [...new Set(operations.map((operation: any) => operation.id).filter((id: any) => typeof id === "string"))] as string[];
  return { ...onlyInitiatives(result, ids), touched: ids };
}

/** The roadmap record as stored, without deriving any entry: { revision, exists, valid, errors, record }. */
export async function readRoadmapRecord(projectRoot: string) {
  const { revision, exists, valid, errors, record } = await loadRoadmap(await resolveRoadmap(projectRoot));
  return { revision, exists, valid, errors, record };
}

export async function readRoadmap(projectRoot: string) {
  const resolved = await resolveRoadmap(projectRoot);
  const loaded = await loadRoadmap(resolved);
  const derivedItems = loaded.valid && loaded.record
    ? await Promise.all(loaded.record.initiatives.map((item: any) => deriveInitiative(resolved.root, resolved.config, item)))
    : [];
  return { resolved, loaded, derived: derivedItems };
}

// The repository's component declaration, or null for an invalid one, which the components answer reports as its problem.
function declarationOrNull(config: any) {
  try { return readComponents(config); } catch (error) { if (error instanceof ComponentError) return null; throw error; }
}

/**
 * The repository's components as get_roadmap reports them, never refusing an invalid declaration: { repository, declared, problem?, proposal? },
 * where proposal is a ## Components block built from the workspace manifests when the configuration lists no component, which Prism never writes.
 */
export async function roadmapComponents(projectRoot: string, config: any) {
  const listed = listComponents(config);
  if (listsComponents(config)) return listed;
  const proposed = await proposeComponents(projectRoot, { rootName: listed.repository ?? "root" });
  if (proposed === null) return listed;
  // The proposed block is checked as the declaration it would become, in place of whatever ## Components holds now.
  const block = proposed.markdown.split("\n").slice(1, -1);
  let problem;
  try {
    readComponents({ ...config, lines: { ...config?.lines, Components: block } });
  } catch (error) {
    if (!(error instanceof ComponentError)) throw error;
    problem = { code: error.code, message: error.message };
  }
  return { ...listed, proposal: { ...proposed, ...(problem ? { problem } : {}) } };
}

/** The workspace name kept in the roadmap record of the project's record store, or null when none is set or the record cannot be read. */
export async function readWorkspaceName(projectRoot: string) {
  try {
    const { bytes } = await readRecord(projectRoot, { kind: "roadmap" });
    if (!bytes) return null;
    const name = parseStoreJson(bytes.toString("utf8"))?.workspaceName;
    return typeof name === "string" && !workspaceNameProblem(name) ? name : null;
  } catch {
    return null;
  }
}

/** The workspace name that the roadmap record of a store folder holds, read from the folder itself for a store that no checkout here names, or null. */
export async function readStoreWorkspaceName(folder: string) {
  try {
    const file = path.join(folder, "roadmap.json");
    const info = await lstat(file);
    if (!info.isFile() || info.size > RECORD_MAX_BYTES) return null;
    const name = parseStoreJson(await readFile(file, "utf8"))?.workspaceName;
    return typeof name === "string" && !workspaceNameProblem(name) ? name : null;
  } catch {
    return null;
  }
}

/**
 * Read the roadmap; a shipped entry whose decision has no recorded slice documents has them recorded and marked by this read,
 * and markedHistory lists { initiative, marked } for each entry whose documents it marked.
 */
export async function getRoadmap(input: any) {
  validateInput(GET_ROADMAP_SCHEMA, input);
  let { resolved, loaded, derived } = await readRoadmap(input.projectRoot);
  const recorded = loaded.valid && loaded.record ? await recordEarlierShips(resolved.root, loaded.record.initiatives) : [];
  if (recorded.length) ({ resolved, loaded, derived } = await readRoadmap(input.projectRoot));
  const markedHistory = recorded.filter((item) => item.marked.length);
  if (loaded.valid && loaded.record) derived = await withWorkItems(resolved.root, resolved.config, loaded.record.initiatives, derived);
  const notices = dependencyNotice("get_roadmap", resolved.root, declarationOrNull(resolved.config));
  const result = { ...publicResult(resolved, loaded, derived), components: await roadmapComponents(resolved.root, resolved.config), ...(markedHistory.length ? { markedHistory } : {}), ...(notices.length ? { notices } : {}) };
  return input.initiative === undefined ? result : onlyInitiatives(result, [input.initiative], true);
}

/**
 * Each derived entry with workItem { stage, unmet }, its work item's stage and unmet readiness conditions, and an emerging entry that derives as envisioned, without an initiative record, as emerging.
 * The work item module reads the roadmap, so it is imported when a read needs it.
 */
export async function withWorkItems(root: string, config: any, entries: any[], derived: any[]) {
  const { workItemStages } = await import("./work-items.mjs");
  const stages = await workItemStages(root, config, entries);
  return derived.map((item: any) => {
    const workItem = stages.get(item.id) ?? { stage: null, unmet: [] };
    return { ...item, ...(workItem.stage === "emerging" && item.state === "envisioned" ? { state: "emerging" } : {}), workItem };
  });
}

/**
 * The roadmap view generated from the bytes of a stored roadmap record, exactly as update_roadmap writes it, or null when the record is not one that get_roadmap reports valid.
 * The move of a checkout's artifacts writes it into the store before it compares the checkout's view with it.
 */
export function roadmapViewOf(bytes: any, recordName: any) {
  if (!bytes || bytes.length > RECORD_MAX_BYTES) return null;
  let raw;
  try { raw = parseStoreJson(bytes.toString("utf8")); }
  catch { return null; }
  return validateRoadmap(raw).length ? null : markdown(raw, recordName);
}

function markdown(record: any, recordName: any) {
  const lines = ["# Roadmap", "", generatedNotice(recordName), "Current progress is derived from initiative records, so read it through `get_roadmap` or the review browser.", ""];
  if (record.workspaceName) lines.push(`Workspace: ${record.workspaceName}`, "");
  if (record.serves) lines.push(`Serves: ${record.serves}`, "");
  const titles = new Map(record.initiatives.map((item: any) => [item.id, item.title]));
  const entry = (item: any) => {
    const parts = [`- **${item.title}** (\`${item.id}\`): ${item.intent}`];
    if (item.requires.length) parts.push(`Requires ${item.requires.map((target: string) => `\`${target}\``).join(", ")}.`);
    if (item.corrects) parts.push(`Corrects \`${item.corrects.initiative}\`: ${item.corrects.slices.map((slug: string) => `\`${slug}\``).join(", ")}.`);
    return parts.join(" ");
  };
  lines.push("## Initiative index", "");
  const open = record.initiatives.filter((item: any) => !item.decision);
  for (const name of BANDS) {
    const members = open.filter((item: any) => item.band === name);
    if (members.length) lines.push(`### ${name}`, "", ...members.map(entry), "");
  }
  const shipped = record.initiatives.filter((item: any) => item.decision?.kind === "shipped");
  const shippedOn = (decision: any) => decision.legacy === true ? `Shipped before Prism, recorded ${decision.at.slice(0, 10)}.` : `Shipped ${decision.at.slice(0, 10)}.`;
  if (shipped.length) lines.push("### Shipped", "", ...shipped.map((item: any) => `${entry(item)} ${shippedOn(item.decision)}`), "");
  const rationale = open.filter((item: any) => item.rationale && item.band !== "Parked");
  lines.push("## Sequencing rationale", "", ...(rationale.length ? rationale.map((item: any) => `- **${item.title}**: ${item.rationale}`) : ["No sequencing rationale is recorded."]), "");
  const parked = open.filter((item: any) => item.band === "Parked");
  if (parked.length) lines.push("## Parked context", "", ...parked.map((item: any) => `- **${item.title}**: ${item.rationale ?? "No reason is recorded."}`), "");
  const superseded = record.initiatives.filter((item: any) => item.decision?.kind === "superseded");
  if (superseded.length) lines.push("## Superseded context", "", ...superseded.map((item: any) => `- **${item.title}** was superseded by **${titles.get(item.decision.by)}**: ${item.decision.reason}`), "");
  const killed = record.initiatives.filter((item: any) => item.decision?.kind === "killed");
  if (killed.length) lines.push("## Killed context", "", ...killed.map((item: any) => `- **${item.title}** (\`${item.id}\`) was killed on ${item.decision.at.slice(0, 10)}: ${item.decision.reason}`), "");
  const merged = record.initiatives.filter((item: any) => item.decision?.kind === "merged");
  if (merged.length) lines.push("## Merged context", "", ...merged.map((item: any) => `- **${item.title}** (\`${item.id}\`) was merged into **${titles.get(item.decision.into)}** (\`${item.decision.into}\`) on ${item.decision.at.slice(0, 10)}.`), "");
  const split = record.initiatives.filter((item: any) => item.decision?.kind === "split");
  if (split.length) lines.push("## Split context", "", ...split.map((item: any) => `- **${item.title}** (\`${item.id}\`) was split into ${item.decision.into.map((part: string) => `**${titles.get(part)}** (\`${part}\`)`).join(", ")} on ${item.decision.at.slice(0, 10)}.`), "");
  lines.push("## Open questions", "", ...(record.openQuestions.length ? record.openQuestions.map((question: any) => `- ${question}`) : ["No open questions are recorded."]), "");
  lines.push("## Lifecycle", "", "`envisioned`, `planned`, and `in-progress` are derived from initiative records and coordination state.", "`shipped`, `superseded`, `killed`, `merged`, and `split` are recorded decisions.", "");
  return `${lines.join("\n")}`;
}

function findInitiative(record: any, value: any) {
  const item = record.initiatives.find((candidate: any) => candidate.id === value);
  if (!item) throw fail("validation_failed", `The roadmap has no initiative ${value}.`);
  return item;
}

function insertInBand(record: any, item: any, targetBand: any, positionValue: any) {
  record.initiatives = record.initiatives.filter((candidate: any) => candidate !== item);
  item.band = targetBand;
  const members = record.initiatives.filter((candidate: any) => candidate.band === targetBand && !candidate.decision);
  const anchor = positionValue === undefined || positionValue >= members.length ? null : members[positionValue];
  const index = anchor ? record.initiatives.indexOf(anchor) : (() => {
    const last = members.at(-1);
    return last ? record.initiatives.indexOf(last) + 1 : record.initiatives.length;
  })();
  record.initiatives.splice(index, 0, item);
}

// Only references an operation adds or changes are checked, so a roadmap written before this check still loads and updates:
// a reference the entry already holds is carried over as recorded, even one written before reference paths had to be normalized.
function roadmapRequirements(resolved: any, references: any, kept: any[] = []) {
  return references.map((reference: any) => {
    if (kept.includes(reference)) return reference;
    const normalized = normalizeRequirementReference(resolved.config.paths.requirements, reference);
    if (normalized.problem) throw fail("validation_failed", normalized.problem);
    return normalized.reference;
  });
}

const hasStore = (config: any) => (config.workspace?.store ?? null) !== null;

const isGate = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);

const HOW_TO_CONFIRM = "Ask the person with an update_coordination_state gateOperations ask of kind correctness, wait for the answer with wait_for_user_gate, and ship with afterGate set to that gate's id once the person approves it in the review browser.";
const unconfirmed = (reason: string, details: any) => fail("ship_unconfirmed", `${reason} ${HOW_TO_CONFIRM}`, details);

// What changed since a correctness gate was asked, in words: the leaves verified again, the slice.md files that changed, the slices whose links resolve in other repositories, and the ADRs that the ship would accept.
function changesText(changed: any) {
  const names = (repositories: any) => repositories.length ? repositories.join(", ") : "no repository";
  const adr: Record<string, string> = { added: "the ship would now also accept the ADR", changed: "the ADR", removed: "the ship would no longer accept the ADR" };
  const parts = changed.slice(0, 10).map((item: any) => item.slice !== undefined
    ? `${item.slice} ${item.run === null ? "has no passing verification run" : `passed verification again in run ${item.run}`}`
    : item.folder !== undefined
      ? `the links of the slice in ${item.folder} resolve in ${names(item.repositories)} rather than ${names(item.before)}`
      : item.kind === "adrs"
        ? `${adr[item.change]} ${item.path} in scope ${item.scope}${item.change === "changed" ? " was changed" : ""}`
        : `${item.path} in scope ${item.scope} was ${item.change}`);
  return `${parts.join("; ")}${changed.length > 10 ? `; and ${changed.length - 10} more` : ""}`;
}

/**
 * Refuse a ship with ship_unconfirmed unless afterGate names a correctness gate of the initiative that the person answered approve in the review browser,
 * which is the only writer of a gate's answer, so no agent confirms a ship on the person's behalf.
 * With a record store the gate must also have been asked after each leaf's latest passing verification run, which runs, from initiativePlan, gives: returns the gate.
 */
async function confirmShip(projectRoot: string, initiative: string, afterGate: any, runs: any = null) {
  const refuse = (reason: string, details = {}) => unconfirmed(reason, { ...(afterGate === undefined ? {} : { afterGate }), ...details });
  if (afterGate === undefined) throw refuse(`With a record store, ship needs afterGate, a correctness gate of ${initiative} that the person approved in the review browser, since shipping accepts the initiative's Proposed ADRs.`);
  let state = null;
  try { state = (await readCoordinationState({ projectRoot, initiative })).state; }
  catch { state = null; }
  const gate = [...(Array.isArray(state?.pending) ? state.pending : []), ...(Array.isArray(state?.closed) ? state.closed : [])].find((candidate) => isGate(candidate) && candidate.id === afterGate);
  if (!gate) throw refuse(`${afterGate} is no gate of the initiative ${initiative}, so nothing confirms the ship.`);
  if (gate.kind !== "correctness") throw refuse(`${afterGate} is a ${gate.kind} gate, and only a correctness gate confirms a ship.`);
  if (!isGate(gate.answer)) throw refuse(`The correctness gate ${afterGate} has no answer yet, so the initiative does not ship until the person approves it.`);
  if (gate.answer.via !== "browser" || gate.answer.choice !== "approve") {
    const note = typeof gate.answer.note === "string" && gate.answer.note ? `: ${gate.answer.note}` : "";
    throw refuse(`The person answered the correctness gate ${afterGate} with ${gate.answer.choice ?? "no choice"}${note}, so the initiative does not ship; address the answer and ask again.`);
  }
  if (runs === null) return gate;
  // The gate confirms the initiative as it stood when it was asked, which it recorded then, so a gate asked before Prism recorded that confirms no ship.
  if (!isGate(gate.standing) || !["runs", "slices", "repositories", "adrs"].every((key) => Array.isArray(gate.standing[key]))) {
    throw refuse(`The correctness gate ${afterGate} records nothing of what the initiative stood at when it was asked, so it cannot confirm what the ship accepts; ask a new one.`);
  }
  const asked = new Map(gate.standing.runs.map((item: any) => [item.slice, item.run]));
  const changed = runs.filter((item: any) => !asked.has(item.slice) || asked.get(item.slice) !== item.run).map((item: any) => ({ slice: item.slice, run: item.run }));
  if (changed.length) throw refuse(`The correctness gate ${afterGate} was asked before what the ship accepts: since then ${changesText(changed)}, so the person has not confirmed the initiative as it stands; ask a new one.`, { changed });
  return gate;
}

/**
 * Accept the Proposed ADRs that the slice.md files of shipped initiatives link, each with its correctness gate and the commits of each leaf slice's latest passing verification run,
 * under one hold of the store's artifact lock, refusing every ship before anything changes when a slice.md, the repositories its links resolve in, or an ADR it would accept changed since its gate was asked,
 * when a link could name ADRs in two scopes, or when a linked ADR waits on an approval:
 * returns the accepted ADRs as { path, scope, verifiedBy }.
 */
async function acceptShippedAdrs(resolved: any, shipped: any, at: any) {
  const ships = shipped.filter((ship: any) => ship.plan !== null).map((ship: any) => {
    const verifiedBy = ship.runs.filter((item: any) => item.checkout?.head).map((item: any) => ({ slice: item.slice, repository: item.checkout.repository ?? null, commit: item.checkout.head }));
    return { plan: ship.plan, standing: ship.standing, ship: { gate: ship.gate, initiative: ship.initiative, at, verifiedBy } };
  });
  if (!ships.length) return [];
  const outcome = await acceptLinkedAdrs(resolved.root, ships);
  if (outcome.refused === "ship_unconfirmed") {
    throw unconfirmed(`The correctness gate ${outcome.gate} was asked before what the ship accepts: since then ${changesText(outcome.changed)}, so the person has not confirmed the initiative as it stands; ask a new one.`, { afterGate: outcome.gate, changed: outcome.changed });
  }
  if (outcome.refused === "adr_ambiguous") {
    throw fail("adr_ambiguous", ambiguousMessage(outcome.adrs, " and nothing changed"), { adrs: outcome.adrs });
  }
  if (outcome.refused === "adr_pending") {
    const named = outcome.adrs.map((adr: any) => `${adr.path} in scope ${adr.scope.label} (${adr.gates.join(", ")})`).join("; ");
    throw fail("adr_pending", `The ship would accept ADRs that wait on the person's answer to an approval, so nothing changed: ${named}. Wait for the person to answer each approval in the review browser, or withdraw it by asking again, then ship.`, { adrs: outcome.adrs });
  }
  return outcome.accepted;
}

/**
 * The corrects field of an add_initiative or update_initiative operation, checked: the named initiative is another roadmap entry that has shipped,
 * and every named slice is a slice of its initiative record, so a record that is missing or unreadable holds none.
 */
async function checkedCorrects(resolved: any, record: any, operation: any) {
  const { initiative, slices } = operation.corrects;
  if (initiative === operation.id) throw fail("validation_failed", `Initiative ${operation.id} cannot correct itself.`);
  const target = record.initiatives.find((candidate: any) => candidate.id === initiative);
  if (!target) throw fail("validation_failed", `The roadmap has no initiative ${initiative} to correct.`);
  if (!entryShippedDecision(target)) throw fail("validation_failed", `Initiative ${initiative} has not shipped, so a fix to its done work is not a new initiative: report the defect on the done slice with update_initiative report_defect and design a fix slice inside ${initiative}.`);
  if (!slices.length) throw fail("validation_failed", `The corrects field must name at least one slice of ${initiative}.`);
  let held = {};
  try {
    const { loaded } = await readInitiative(resolved.root, initiative);
    if (loaded.exists && loaded.valid && loaded.record?.slices && typeof loaded.record.slices === "object") held = loaded.record.slices;
  } catch {
    held = {};
  }
  const unknown = slices.filter((slug: string) => !Object.hasOwn(held, slug));
  if (unknown.length) throw fail("validation_failed", `The shipped initiative ${initiative} has no recorded slice ${unknown.join(", ")}.`, { initiative, slices: unknown });
  return { initiative, slices: [...new Set(slices)] };
}

async function applyOperation(resolved: any, record: any, operation: any, actor: any, at: any, marks: any, shipped: any, notes: any) {
  // A shipped entry keeps its content as history, so a change to it is refused before its arguments are normalized.
  if (operation.op === "update_initiative" || operation.op === "set_requires") {
    const shipped = entryShippedDecision(record.initiatives.find((candidate: any) => candidate.id === operation.id));
    if (shipped) throw new ShippedHistoryError(operation.id, shipped.at);
    const closed = record.initiatives.find((candidate: any) => candidate.id === operation.id);
    if (workItemDecision(closed)) throw fail("item_closed", `${closed.id} has a ${closed.decision.kind} decision, so its entry keeps its content as history and nothing changed.`, { item: closed.id, decision: closed.decision.kind });
  }
  if (operation.requirements !== undefined && (operation.op === "add_initiative" || operation.op === "update_initiative")) {
    const kept = operation.op === "update_initiative" ? record.initiatives.find((candidate: any) => candidate.id === operation.id)?.requirements ?? [] : [];
    operation = { ...operation, requirements: roadmapRequirements(resolved, operation.requirements, kept) };
  }
  if (operation.corrects !== undefined && (operation.op === "add_initiative" || operation.op === "update_initiative")) {
    if (operation.op === "update_initiative") findInitiative(record, operation.id);
    operation = { ...operation, corrects: await checkedCorrects(resolved, record, operation) };
  }
  switch (operation.op) {
    case "set_serves":
      record.serves = operation.serves;
      break;
    case "set_workspace_name": {
      const name = operation.name.trim().replace(/\s+/g, " ");
      if (!name) {
        delete record.workspaceName;
        break;
      }
      const problem = workspaceNameProblem(name);
      if (problem) throw fail("validation_failed", problem.replace("workspaceName", "The workspace name"));
      record.workspaceName = name;
      break;
    }
    case "add_initiative": {
      if (!SLUG_PATTERN.test(operation.id)) throw fail("validation_failed", "Initiative identifiers use letters, digits, hyphens, or underscores.");
      if (record.initiatives.some((item: any) => item.id === operation.id)) throw fail("validation_failed", `The roadmap already has initiative ${operation.id}.`);
      const item = { id: operation.id, title: operation.title, intent: operation.intent, ...(operation.pillar ? { pillar: operation.pillar } : {}), band: operation.band, requirements: operation.requirements ?? [], requires: operation.requires ?? [], ...(operation.rationale ? { rationale: operation.rationale } : {}), ...(operation.corrects ? { corrects: operation.corrects } : {}), decision: null };
      insertInBand(record, item, operation.band, operation.position);
      break;
    }
    case "update_initiative": {
      const item = findInitiative(record, operation.id);
      for (const key of ["title", "intent", "pillar", "requirements", "rationale", "corrects"]) if (operation[key] !== undefined) item[key] = operation[key];
      break;
    }
    case "place": {
      const item = findInitiative(record, operation.id);
      if (item.decision) throw fail("validation_failed", `A ${item.decision.kind} initiative keeps its place in history.`);
      insertInBand(record, item, operation.band, operation.position);
      break;
    }
    case "set_requires":
      findInitiative(record, operation.id).requires = [...operation.requires];
      break;
    case "ship": {
      const item = findInitiative(record, operation.id);
      if (item.decision) throw fail("validation_failed", `Initiative ${item.id} already has a ${item.decision.kind} decision.`);
      // Work still open when an initiative ships could never be finished, because its state is then history.
      // The correctness gate that the ship names confirms this ship and closes with it, so it is the one pending gate that is not open work,
      // and a named gate that the person did not approve as a correctness gate refuses the ship first; what it confirms is checked below.
      if (operation.afterGate !== undefined) await confirmShip(resolved.root, item.id, operation.afterGate);
      const work = withoutGates(await openWork(resolved.root, item.id), confirmingGates(resolved.config, null, operation));
      if (hasOpenWork(work)) throw fail("open_work", openWorkMessage(item.id, work), work);
      const { derived, blocker } = await deriveItem(resolved.root, resolved.config, item, operation);
      if (blocker?.open) throw fail("open_work", openWorkMessage(item.id, blocker.open), blocker.open);
      if (blocker?.fixes) throw fail("fixes_unfinished", unfinishedFixesMessage(item.id, blocker.fixes), { fixes: blocker.fixes });
      if (blocker?.leaves) throw fail("gate_blocked", "Every leaf slice in the initiative record must be done before the initiative ships.", { state: derived.state, progress: derived.progress, diagnostics: derived.diagnostics });
      // Shipping reads the components after the leaf check: an invalid declaration refuses with its own code and fields, and a red or unproven dependent blocks it.
      if (blocker?.problem) throw blocker.problem;
      if (blocker?.scopes) throw fail("dependents_blocked", dependentsMessage(blocker.scopes), { scopes: blocker.scopes });
      if (blocker?.unlinked) throw fail("adr_unlinked", unlinkedMessage(blocker.unlinked), { adrs: blocker.unlinked });
      // With a store, a ship accepts ADRs, so it waits for a person's approval of a correctness gate; a given gate is checked without a store too.
      if (hasStore(resolved.config)) {
        const { plan, runs } = await initiativePlan(resolved.root, item.id);
        const gate = await confirmShip(resolved.root, item.id, operation.afterGate, runs);
        shipped.push({ initiative: item.id, gate: operation.afterGate, plan, runs, standing: gate.standing });
      } else if (operation.afterGate !== undefined) await confirmShip(resolved.root, item.id, operation.afterGate);
      // Ship records each slice document's content without the mark; the marks are written once the record is.
      const { documents, problems } = await readSliceDocuments(resolved.root, item.id);
      // The decision also names, for each slice, the commit it was verified at and the default-branch commit that holds its verified files, as a squash merge or a force push leaves it.
      const slices = await shippedSlices(resolved.root, item.id);
      item.decision = { kind: "shipped", at, actor, slices, ...(operation.afterGate === undefined ? {} : { gate: operation.afterGate }), documents: documentDigests(documents), documentsRecordedAt: at, documentsFrom: "ship" };
      notes.noShipCommit.push(...Object.keys(slices).filter((slug) => slices[slug].shipped === null));
      marks.push({ initiative: item.id, decision: item.decision, documents, problems });
      break;
    }
    case "record_legacy_ship": {
      // History that predates Prism's records has no slices, verification runs, or gates, so the ship gate has nothing to check and the migration records it as it stands.
      // Only the call that creates the roadmap record records it, so once the record exists every ship goes through the gate.
      const item = findInitiative(record, operation.id);
      if (!notes.creating) throw fail("validation_failed", `record_legacy_ship records shipped history only in the call that creates the roadmap record from a legacy roadmap; ship ${item.id} with ship instead.`);
      if (item.decision) throw fail("validation_failed", `Initiative ${item.id} already has a ${item.decision.kind} decision.`);
      let held = false;
      try { held = (await readInitiative(resolved.root, item.id)).loaded.exists; }
      catch { held = true; }
      if (held) throw fail("validation_failed", `Initiative ${item.id} has an initiative record, so its work is Prism's own and ships through ship and its gate, not as legacy history.`);
      // The legacy plan documents stay as they are, so the decision records none and no read marks them later.
      item.decision = { kind: "shipped", at, actor, legacy: true, slices: {}, documents: [] };
      notes.legacyShips.push(item.id);
      break;
    }
    case "supersede": {
      const item = findInitiative(record, operation.id);
      if (item.decision) throw fail("validation_failed", `Initiative ${item.id} already has a ${item.decision.kind} decision.`);
      if (operation.by === operation.id) throw fail("validation_failed", "An initiative cannot supersede itself.");
      findInitiative(record, operation.by);
      item.decision = { kind: "superseded", by: operation.by, reason: operation.reason, at, actor };
      break;
    }
    case "set_open_questions":
      record.openQuestions = [...operation.questions];
      break;
    case "replace_hand_written_projection":
    case "regenerate_markdown":
      break;
    default:
      throw fail("validation_failed", `Unsupported operation ${operation.op}.`);
  }
}

/**
 * Apply update_roadmap operations; options.shapingRecords maps an item to the shaping record its round check reads in place of the stored one,
 * as update_work_item passes the record its own operations leave.
 */
export async function updateRoadmap(input: any, options: { shapingRecords?: Map<string, any> } = {}) {
  validateInput(UPDATE_ROADMAP_SCHEMA, input);
  // An entry that cites a requirement file breaking its format is refused before every other check, so nothing changes.
  // update_initiative replaces an entry's list, so it cites only the references the entry does not already hold, and an entry that already cites a nonconforming file keeps it.
  const citing = input.operations.filter((operation: any) => (operation.op === "add_initiative" || operation.op === "update_initiative") && operation.requirements !== undefined);
  if (citing.length) {
    const requirements = (await readWorkflowConfig(input.projectRoot)).paths.requirements;
    const held = citing.some((operation: any) => operation.op === "update_initiative") ? await heldRequirements(input.projectRoot) : new Map();
    const cited = citing.flatMap((operation: any) => operation.requirements
      .map((reference: any) => normalizeRequirementReference(requirements, reference).reference)
      .filter((reference: any) => reference !== undefined && !(operation.op === "update_initiative" && held.get(operation.id)?.has(reference))));
    await checkCitations(input.projectRoot, { references: cited });
  }
  await moveLegacyRecords(input.projectRoot);
  const resolved = await resolveRoadmap(input.projectRoot, true);
  const managed = [resolved.projectionPath].filter((file) => !resolved.inStore && path.posix.basename(file) === "roadmap.md");
  if (managed.length) await conservationStore.registerCoordinationOutputs(resolved.root, managed);
  await mkdir(path.dirname(resolved.target), { recursive: true });
  // A ship holds the write locks of each initiative it ships, in id order and before the roadmap lock, from its open-work read until its decision is written,
  // so a gate, claim, or proposal added meanwhile is either seen as open work or refused by its writer's re-check under the same lock.
  const shipping: string[] = [...new Set<string>(input.operations.filter((operation: any) => operation.op === "ship" && SLUG_PATTERN.test(operation.id ?? "")).map((operation: any) => operation.id))].sort();
  const holdShipLocks = (index: number, action: any) => index === shipping.length ? action() : withInitiativeWriteLocks(resolved.root, shipping[index], () => holdShipLocks(index + 1, action));
  return holdShipLocks(0, () => withArtifactLock(resolved.target, () => withFileLock(resolved.target, async () => {
    const current = await loadRoadmap(resolved);
    if (current.revision !== input.expectedRevision) {
      throw fail(input.expectedRevision === "null" ? "invalid_revision" : "revision_conflict", revisionMismatch("roadmap record", input.expectedRevision, current.revision), { currentRevision: current.revision });
    }
    if (current.exists && !current.valid) throw fail("invalid_roadmap", "The existing roadmap record is invalid and was not changed.", { errors: current.errors });
    const record = current.record ? structuredClone(current.record) : emptyRoadmap();
    const at = new Date().toISOString();
    const actor = input.actor ?? "agent";
    const notes = { noShipCommit: [], legacyShips: [], creating: !current.exists };
    const marks: any[] = [];
    const shipped: any[] = [];
    for (const operation of input.operations) await applyOperation(resolved, record, operation, actor, at, marks, shipped, notes);
    const errors = validateRoadmap(record);
    if (errors.length) throw fail("invalid_roadmap", `The proposed roadmap is invalid and was not written: ${errors[0]}`, { errors });
    await refuseUnansweredRounds(resolved, current.record?.initiatives ?? [], record.initiatives, input.operations, options.shapingRecords ?? new Map());
    // The ADRs are accepted before the ship is recorded, so a store that refuses the acceptance leaves the initiative unshipped and a later ship tries again.
    const acceptedAdrs = await acceptShippedAdrs(resolved, shipped, at);
    // The ship holds each shipped initiative's state lock, so it closes the gate that confirmed it before the decision is written, and a shipped initiative keeps no pending gate.
    for (const operation of input.operations.filter((candidate: any) => candidate.op === "ship" && candidate.afterGate !== undefined)) await closeShipGate(resolved.root, operation.id, operation.afterGate);
    const mutating = input.operations.filter((operation: any) => !["regenerate_markdown", "replace_hand_written_projection"].includes(operation.op));
    for (const operation of mutating) record.history.push({ actor, operation: operation.op, ...(operation.id ? { id: operation.id } : {}), at });
    record.history = record.history.slice(-HISTORY_LIMIT);
    const contents = serializeRoadmap(record);
    if (mutating.length && contents !== ((await readStoreFileBytes(resolved.target, RECORD_MAX_BYTES).catch(() => null))?.toString("utf8") ?? null)) {
      await writeRecord(resolved.root, { kind: "roadmap" }, contents);
    }
    const projection = markdown(record, resolved.recordName);
    let projectionStale = false;
    try {
      const replace = input.operations.some((operation: any) => operation.op === "replace_hand_written_projection");
      projectionStale = !(await writeProjection(resolved.root, resolved.projectionPath, projection, resolved.recordName, { replace })).written;
    } catch {
      projectionStale = true;
    }
    const history = await markShipped(resolved.root, marks);
    const { loaded, derived } = await readRoadmap(input.projectRoot);
    const shipNotes = input.operations.some((operation: any) => operation.op === "ship") ? { noShipCommit: notes.noShipCommit } : {};
    const legacyNotes = notes.legacyShips.length ? { legacyShips: notes.legacyShips } : {};
    return { ...publicResult(resolved, loaded, derived), created: !current.exists, previousRevision: current.revision, projectionStale, ...(shipped.length ? { acceptedAdrs } : {}), ...history, ...shipNotes, ...legacyNotes };
  }, fail)));
}

/**
 * Apply a person's answer to a work item gate to the roadmap record under its lock, as the review app action that records the answer does:
 * change(record, at) changes a copy of the record and may throw to refuse, the history records operation for each of ids, and the roadmap view is regenerated.
 * No revision is checked, because the answer applies to the record as it is when the answer lands, and change re-checks what it relies on.
 * Returns { revision }; a later step that fails puts the entries back with another call whose change reverses only what this one changed.
 */
export async function applyWorkItemDecision(projectRoot: string, { actor, operation, ids, change }: { actor: string; operation: string; ids: string[]; change: (record: any, at: string) => void }) {
  const resolved = await resolveRoadmap(projectRoot, true);
  const managed = [resolved.projectionPath].filter((file) => !resolved.inStore && path.posix.basename(file) === "roadmap.md");
  if (managed.length) await conservationStore.registerCoordinationOutputs(resolved.root, managed);
  return withArtifactLock(resolved.target, () => withFileLock(resolved.target, async () => {
    const current = await loadRoadmap(resolved);
    if (!current.exists || !current.valid) throw fail("invalid_roadmap", "The roadmap record is missing or invalid, so the work item decision was not recorded.", { errors: current.errors });
    const record = structuredClone(current.record);
    const at = new Date().toISOString();
    change(record, at);
    const errors = validateRoadmap(record);
    if (errors.length) throw fail("invalid_roadmap", `The work item decision would leave the roadmap invalid, so it was not recorded: ${errors[0]}`, { errors });
    for (const id of ids) record.history.push({ actor, operation, id, at });
    record.history = record.history.slice(-HISTORY_LIMIT);
    const contents = serializeRoadmap(record);
    await writeRecord(resolved.root, { kind: "roadmap" }, contents);
    await writeProjection(resolved.root, resolved.projectionPath, markdown(record, resolved.recordName), resolved.recordName, { replace: false }).catch(() => null);
    return { revision: createHash("sha256").update(contents).digest("hex") };
  }, fail));
}

// An entry that gains a reference to a requirement file that is not Approved while it is an emerging work item waits for an answered question round, refused with round_unanswered.
async function refuseUnansweredRounds(resolved: any, before: any[], after: any[], operations: any[], shapingRecords: Map<string, any>) {
  const ids = [...new Set<string>(operations.filter((operation: any) => (operation.op === "add_initiative" || operation.op === "update_initiative") && operation.requirements !== undefined).map((operation: any) => operation.id))];
  const changes = [];
  for (const id of ids) {
    const earlier = before.find((entry: any) => entry.id === id) ?? null;
    const later = after.find((entry: any) => entry.id === id);
    if (!later) continue;
    const added = (later.requirements ?? []).filter((reference: string) => !(earlier?.requirements ?? []).includes(reference));
    if (added.length) changes.push({ id, earlier, later, added });
  }
  if (!changes.length) return;
  const workItems = await import("./work-items.mjs");
  const context = workItems.citationContext(resolved.root, resolved.config, after);
  const checked = [];
  for (const change of changes) {
    const record = shapingRecords.has(change.id) ? shapingRecords.get(change.id) : (await workItems.readShapingRecord(resolved.root, change.id)).record;
    checked.push({ item: change.id, before: change.earlier, after: change.later, recordBefore: record, recordAfter: record, added: change.added });
  }
  await workItems.refuseUnansweredRounds(context, checked);
}

// After a ship is written, each slice document it recorded takes the history mark; one it could not read or write is a problem, never a refusal.
async function markShipped(root: string, marks: any) {
  if (!marks.length) return {};
  const historyMarks = [];
  const historyMarkProblems = [];
  for (const { initiative, decision, documents, problems } of marks) {
    const written = await writeHistoryMarks(root, initiative, decision, documents);
    historyMarks.push(...written.marked);
    historyMarkProblems.push(...problems, ...written.problems);
  }
  historyMarkProblems.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  return { historyMarks: historyMarks.sort(), historyMarkProblems };
}

export const ROADMAP_TOOLS = [
  {
    name: "get_roadmap",
    description: "Read the MCP-managed roadmap record; with initiative, read only that entry, its decision, and its derived state, without the other entries or the record history, refusing an id the roadmap does not hold with unknown_initiative. The record holds initiatives with each id and its recorded decision, each initiative's derived lifecycle state, band (null, with state killed and reason, state merged and mergedInto, or state split and splitInto, for an entry that a work item kill, merge, or split took out of every band), slice progress, active work, and readiness to ship, and the repository's components: its repository name, the declared components by identity <repository>/<component> with their folder and test command, the declaration's problem when it is invalid, and, when the configuration lists no component and a root workspace manifest (package.json, pnpm-workspace.yaml, Cargo.toml, or go.work) gives workspace patterns, a proposal of a ## Components block with its components, shared paths, skipped manifests, and problem. A component's folder may lie inside another's, each file belonging to the innermost; Prism ignores a component's Depends on line or dependsOn key, and the first answer since the server started, or since those entries changed, adds notices [{ code: \"dependencies_ignored\", file, components: [{ component, dependsOn }], message }] naming them. Reads never create files, and the proposal is never written; offer it to the person to commit. The one exception is a shipped entry whose decision has not recorded its slice documents: the read records them with documentsFrom first-read, writes the history mark into each, and lists them under markedHistory ({ initiative, marked }); a document in the checkout is to be committed apart from the task's changes, while one in the record store is shared by its sync and needs no commit. With a record store, recordStore names the store without credentials, its folder on this machine, sync (on or off), and lastSync ({ state, at } or null), since the record then lives in the store, not at recordPath in the checkout.",
    inputSchema: GET_ROADMAP_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_roadmap",
    description: "Apply revision-checked roadmap operations: set what the roadmap serves, set the workspace name that every checkout sharing the record store shows (one line of at most 64 characters, an empty name clears it), add or update initiatives, place them in Now, Next, Later, or Parked, set required initiatives, record ship or supersede decisions, and set open questions. A killed, merged, or split entry, which only a person's answer to a work item gate records, is out of every band: place refuses it as it refuses a shipped or superseded entry, and update_initiative and set_requires naming it refuse with item_closed, naming the item and its decision. add_initiative and update_initiative take corrects ({ initiative, slices }) for a fix to shipped work: the entry names the shipped initiative and each of its recorded slices whose work it corrects, the roadmap Markdown shows it, and the shipped initiative's shippedHistory lists the entry under laterFixes; corrects refuses with validation_failed an initiative that has not shipped (fix its done work inside it with update_initiative report_defect), an unknown initiative, the entry's own id, an empty slices list, and a slice the shipped initiative's record does not hold. A shipped initiative's entry keeps its title, intent, requirements, and required initiatives: update_initiative and set_requires naming it refuse with initiative_shipped, with its initiative and shippedAt. Ship refuses an existing decision with validation_failed, then refuses with ship_unconfirmed an afterGate that is not a correctness gate of the initiative that the person answered approve in the review browser, then refuses with open_work, listing gates ({ id, slice, question, answered }), claims ({ slice, label, activity, expiresAt }), and proposals (scope slugs), while the initiative has a pending user gate, answered or not, other than the correctness gate that the ship names in afterGate, a live slice claim, or a pending design proposal. Ship then refuses with fixes_unfinished, listing fixes ({ slice, defect, fix, status }), while a defect reported on a done slice has no fix slice or its fix slice is not done. Ship then requires every leaf slice to be done, refusing with gate_blocked first; it then reads the ## Components declaration, refusing an invalid one with its own code, and in a repository that declares at least one component, refuses with dependents_blocked, listing each scope with blocked and reason, while a finished fit scope whose leaves record a component has no dependents' run (reason not_run, blocked []), its latest run blocked a dependent (reason failed, blocked those dependents), or its latest run started before a leaf of the scope last passed verification (reason stale, blocked the run's dependents, with run naming the run's record path), as when a fix slice changed the scope after it; ship reads only the recorded runs and derives no dependencies, and a repository without declared components ships without a dependents' run. With a record store, ship then refuses with adr_unlinked, listing adrs ({ path, scope, requirements }), while a Proposed ADR of the workspace scope or of a repository of the initiative names one of the initiative's requirement files in a Markdown link and no slice.md of the initiative, nor of any other plan, links it, since the ship would leave it Proposed. With a record store, ship takes afterGate, the id of a correctness gate of the initiative that the person answered approve in the review browser and that was asked after each leaf slice's latest passing verification run and while every slice.md of the initiative, the repositories its links resolve in, and every ADR that ship would accept read as they do at ship, and is refused with ship_unconfirmed without one, naming what changed after an earlier gate was asked; it is refused with adr_ambiguous, naming the path and the scopes and changing nothing, where a link could name ADRs at the same path in two or more scopes none of which holds its slice.md, and with adr_pending, naming each ADR and its gate and changing nothing, while a linked Proposed ADR has an open approval; it then sets each ADR whose recorded status is Proposed and that a Markdown link in any slice.md of the initiative names, as CommonMark reads it, to Accepted, a link in a slice's slice.md naming an ADR of the workspace scope or of that slice's own repository and its components, whichever checkout ships, rewriting its Status: line and recording acceptance with the gate and verifiedBy, the slice, repository, and commit of each leaf slice's latest passing verification run, which get_artifact returns, and the result lists them under acceptedAdrs with path, scope, and verifiedBy, while a cited ADR with another recorded status stays as it is, and the ship closes the correctness gate it names. readyToShip in get_roadmap is true only when ship would succeed, except that with a record store the newest pending correctness gate, which the ship then names in afterGate, and an open approval of a linked ADR leave it true, while every other pending gate, an older correctness gate included, is open work, with a diagnostic saying why otherwise; asking a correctness gate closes each earlier one that the person answered. Ship records each slice document of the initiative in its decision as documents ({ path, sha256 } of its content without the history mark), with documentsRecordedAt and documentsFrom ship, writes the history mark into each, and lists the marked paths under historyMarks and each document it could not read or write under historyMarkProblems ({ path, reason }) without failing; with a record store the marked documents are store artifacts that its sync shares, so they need no commit. A ship fetches origin and records in the decision slices, { <slug>: { repository, verified, shipped } } for each done leaf slice with a passing verification run, verified that run's head commit and shipped the oldest of the 1000 newest first-parent commits of origin's default branch, after those the verified commit was built on, whose tree holds every file the run recorded at its blob or at a later blob that a commit of a checkout ref descending from the verified commit gives it, as a squash merge of a branch whose later commits changed the file leaves it, or null, and the result lists the slugs whose shipped is null under noShipCommit. record_legacy_ship records an initiative that shipped before Prism kept records as shipped without the ship gate, only in the call that creates the roadmap record, as a migration from a legacy roadmap does, and refuses with validation_failed in any later call, for an initiative with an initiative record, and for one that already has a decision: its decision has legacy true, no slices, no gate, and no documents, so no slice document is marked, the roadmap Markdown says it shipped before Prism, and the result lists its id under legacyShips. add_initiative, for each of its requirements, and update_initiative, for each requirement the entry does not already hold, refuse a requirement that cites a requirement file breaking its format with artifact_nonconforming, before every other check except argument validation and changing nothing, as an error whose artifacts lists { path, scope, type, findings, migration }, with migration { run, status, reason } of the file's format migration run as check_artifacts reports it, or null, and whose text names each file, with its scope label for a store artifact, its broken rule ids, and the state of its format migration, and offers no migration; a requirements.unknown finding, an unknown value in a requirement file that is not a Draft, refuses like any other finding, while a file that does not exist refuses nothing, and entries that already cite one still load and keep it through update_initiative. Every write regenerates the roadmap Markdown without overwriting a hand-written file. A ship checks each ADR it accepts against the ADR format as check_artifacts would, so an ADR that would break it once Accepted, including a required value written as unknown, which only a Proposed ADR may hold, refuses the ship with artifact_nonconforming, naming each ADR in its scope and its rule ids, and changes nothing. The result is brief: the new revision, touched with the ids its operations named, and only those entries with their decisions and derived state, beside the ship results; get_roadmap reads the whole roadmap.",
    inputSchema: UPDATE_ROADMAP_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
];
