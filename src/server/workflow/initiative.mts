import { createHash } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { assertInput, describeErrors } from "./artifact-schema.mjs";
import { withArtifactLock, withFileLock } from "./artifact-store.mjs";
import { analyzeInitiative, type CoverageGap, InitiativeGraphError, LEAF_STATUSES, parseLegacyMap, SLUG_PATTERN } from "./initiative-graph.mjs";
import { artifactKinds, initiativeDirectory, readWorkflowConfig, roadmapPaths } from "./workflow-config.mjs";
import { componentOf, findComponent, readComponents, underSharedPath } from "./components.mjs";
import { dependentsOf } from "./component-dependencies.mjs";
import type { DerivedDependencies } from "./component-dependencies.mjs";
import { dependencyNotice } from "./dependency-notices.mjs";
import type { Component } from "./components.mjs";
import { resolveProjectFile } from "./project-file-path.mjs";
import { conservationStore } from "../conservation/conservation-store.mjs";
import { generatedNotice, writeProjection } from "./projection.mjs";
import { revisionMismatch } from "./revision.mjs";
import { inArtifactStore, listClaimRecords, listInitiatives, listStoreArtifacts, locateRecord, moveLegacyRecords, oversizedRevision, readArtifactText, readRecord, readStoreFileBytes, recordStoreOf, removeInitiativeRecords, removeRecord, storeWritesRefused, withRecordLock, writeRecord } from "./record-store.mjs";
import { ARTIFACT_LOCATION_BYTES_MAX, ARTIFACT_NAME_FORM, artifactAddress as artifactAddressOf, collideInLetterCase, locationExcess, locationLimits, STORE_NAME_BYTES_MAX, wellFormedName } from "./artifact-paths.mjs";
import { acceptArtifactVersions, ArtifactError, storeArtifactLocation } from "./store-artifacts.mjs";
import { syncRecordStoreNow } from "./record-store-sync.mjs";
import { readAgentModel } from "../session/agent-models.mjs";
import { blockingClaim, callHarness, callIsMainAgent, claimClient, claimedMessage, claimHolder, claimSession, claimLabel, claimView, dropClaim, holdClaim, isLive, newClaim, parseClaim, pendClaim, renewal, serializeClaim, settleClaim, takeLostClaims, adoptClaims, shownClaimFacts } from "./slice-claims.mjs";
import { mergeHistory, mergeKeyed, mergeUnit, MergeConflict, parseVersions } from "./record-merge.mjs";
import { CONTRACT_TOKEN_BUDGET, designProblems, digestFrozenTests, installFrozenTests, latestDependentsRun, measureContract, restageFrozenTests, REVIEW_MARKS, stageFrozenTests, verifiedCode, withdrawFrozenTests } from "./slice-design.mjs";
import { effectiveSettings, readCoordinationState } from "./state.mjs";
import { checkFolderViews, listedViews, uncheckedViews, viewProblems } from "./diagram-check.mjs";
import { drawnKind, readSplitAssessment, readViews } from "./view-declarations.mjs";
import { denseCounts, isDense } from "./view-limits.mjs";
import { refuseShipped, shippedHistory } from "./shipped-history.mjs";
import { contractClauses, plannedChanges } from "./design-view.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { deferredFindings, loadReview } from "../review/review-ledger.mjs";
import { checkCitations } from "./artifact-citations.mjs";
import { sessionFields } from "../session/session-links.mjs";

const RECORD_NAME = "initiative.json";
const PROJECTION_NAME = "initiative.md";
const RECORD_MAX_BYTES = 1024 * 1024;
const HISTORY_LIMIT = 500;

export class InitiativeError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "InitiativeError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: string, message: string, details?: Record<string, unknown>) => new InitiativeError(code, message, details);
const text = { type: "string", minLength: 1, maxLength: 2000 };
const slug = { type: "string", minLength: 1, maxLength: 120 };
const strings = { type: "array", maxItems: 200, items: text };
const object = (properties: any, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, properties, required });
const childSchema = object({ slug, title: text, outcome: text, requirements: strings }, ["slug", "title", "requirements"]);
export const SPLIT_EVIDENCE_KINDS = Object.freeze(["contract_size", "unfrozen", "user_gate"]);
const evidenceSchema = { oneOf: [
  object({ kind: { const: "contract_size" }, files: { type: "array", minItems: 1, maxItems: 400, items: text } }),
  object({ kind: { const: "unfrozen" }, assumption: text, settledBy: slug }),
  object({ kind: { const: "user_gate" }, gate: text }, ["kind"])
] };

const splitOperation = object({ op: { const: "split" }, parent: slug, children: { type: "array", minItems: 1, maxItems: 50, items: childSchema }, evidence: evidenceSchema }, ["op", "parent", "children"]);
const dependenciesOperation = object({ op: { const: "set_dependencies" }, slug, dependencies: { type: "array", maxItems: 200, items: slug } });
const updateSliceOperation = object({ op: { const: "update_slice" }, slug, title: text, outcome: text }, ["op", "slug"]);
const acceptDesignOperation = object({ op: { const: "accept_design" }, slug, frozenTests: { type: "array", minItems: 1, maxItems: 200, items: text }, review: { enum: REVIEW_MARKS }, component: { type: "string", minLength: 1, maxLength: 200 } }, ["op", "slug", "frozenTests", "review"]);
const requirementsList = { type: "array", minItems: 1, maxItems: 200, items: text };
const setRequirementsOperation = object({ op: { const: "set_requirements" }, slug, requirements: requirementsList });
const addFixOperation = object({ op: { const: "add_fix" }, slug, defects: { type: "array", minItems: 1, maxItems: 50, items: slug }, fix: object({ slug, title: text, outcome: text, requirements: requirementsList }) });
const STANDALONE = new Set(["remove_records", "propose_design", "accept_proposal"]);
// Sync outcomes that mean nothing else shares the record, so a claim is confirmed locally.
const LOCAL_SYNC = new Set(["no_upstream", "not_a_repository"]);

export const GET_INITIATIVE_SCHEMA = object({ projectRoot: text, initiative: slug }, ["projectRoot", "initiative"]);
export const UPDATE_INITIATIVE_SCHEMA = object({
  projectRoot: text,
  initiative: slug,
  expectedRevision: { oneOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
  actor: text,
  operations: { type: "array", minItems: 1, maxItems: 50, items: { oneOf: [
    object({ op: { const: "create" }, slug, title: text, outcome: text, requirements: strings }, ["op", "slug", "title", "requirements"]),
    splitOperation,
    object({ op: { const: "set_status" }, slug, status: { enum: LEAF_STATUSES } }),
    dependenciesOperation,
    updateSliceOperation,
    acceptDesignOperation,
    object({ op: { const: "propose_design" }, slug, operations: { type: "array", minItems: 1, maxItems: 50, items: { oneOf: [splitOperation, dependenciesOperation, updateSliceOperation, acceptDesignOperation, addFixOperation, setRequirementsOperation] } } }),
    addFixOperation,
    setRequirementsOperation,
    object({ op: { const: "report_defect" }, slug, requirements: requirementsList, summary: text }),
    object({ op: { const: "accept_proposal" }, slug, reviewRequired: { type: "array", maxItems: 200, items: slug }, gate: text }, ["op", "slug", "reviewRequired"]),
    object({ op: { const: "restore_tests" }, slug }),
    object({ op: { const: "report_contract_defects" }, slug, defects: { type: "array", minItems: 1, maxItems: 50, items: object({ clause: text, reason: text }) } }),
    object({ op: { const: "claim" }, slug }),
    object({ op: { const: "release_claim" }, slug }),
    object({ op: { const: "import_map" }, path: text }),
    object({ op: { const: "regenerate_markdown" } }),
    object({ op: { const: "remove_records" } })
  ] } }
}, ["projectRoot", "initiative", "expectedRevision", "operations"]);

function validateInput(schema: any, input: any) {
  try {
    assertInput(schema, input);
  } catch (error) {
    throw fail("validation_failed", `The initiative arguments are invalid: ${describeErrors(error.errors)}`, { errors: error.errors });
  }
}

export async function resolveInitiative(projectRoot: string, initiative: string, createParent = false) {
  if (!SLUG_PATTERN.test(initiative ?? "")) {
    throw fail("invalid_path", "The initiative identifier must use letters, digits, hyphens, or underscores.");
  }
  const config = await readWorkflowConfig(projectRoot);
  const directory = initiativeDirectory(config, initiative);
  if (directory === null) {
    throw fail("invalid_config", "The workflow config disables the plans path, so initiatives have no location.");
  }
  const record = await locateRecord(projectRoot, { kind: "initiative", initiative });
  // With a store the plan files and the initiative view are store artifacts, so the checkout gets no plans folder.
  const store = (config.workspace?.store ?? null) !== null;
  const projectionPath = `${directory}/${PROJECTION_NAME}`;
  const inStore = store && await inArtifactStore(projectRoot, projectionPath);
  const projection = inStore ? { relative: projectionPath } : await resolveProjectFile(projectRoot, projectionPath, createParent, PROJECTION_NAME);
  return { root: record.root, initiative, directory, config, store, requirementsDirectory: config.paths.requirements, recordPath: record.path, target: record.target, projectionPath: projection.relative, projectionInStore: inStore };
}

function revisionOf(contents: any) {
  return createHash("sha256").update(contents).digest("hex");
}

function canonicalRecord(record: any): any {
  const slices: Record<string, any> = {};
  for (const key of Object.keys(record.slices).sort()) {
    const slice = record.slices[key];
    slices[key] = {
      title: slice.title,
      ...(slice.outcome ? { outcome: slice.outcome } : {}),
      status: slice.status,
      parent: slice.parent,
      ...(slice.fixes ? { fixes: { slice: slice.fixes.slice, defects: [...slice.fixes.defects] } } : {}),
      requirements: [...slice.requirements].sort(),
      dependencies: [...slice.dependencies].sort(),
      ...(slice.component ? { component: slice.component } : {}),
      ...(slice.design ? { design: { acceptedAt: slice.design.acceptedAt, frozenTests: [...slice.design.frozenTests].sort((left, right) => left.path.localeCompare(right.path)), review: slice.design.review, ...(slice.design.views ? { views: slice.design.views.map(({ path: file, kind, elements, relations, dense }: { path: any; kind: any; elements: any; relations: any; dense: any }) => ({ path: file, kind, elements, relations, dense })) } : {}), ...(slice.design.baselineId ? { baselineId: slice.design.baselineId } : {}), ...(slice.design.staged ? { staged: true } : {}), ...startOf(slice.design) } } : {}),
      ...(slice.splitEvidence ? { splitEvidence: slice.splitEvidence } : {}),
      ...(slice.contractDefects ? { contractDefects: slice.contractDefects } : {}),
      ...(slice.componentChanges?.length ? { componentChanges: slice.componentChanges } : {}),
      ...(slice.defects?.length ? { defects: slice.defects.map((item: any) => ({ id: item.id, requirements: [...item.requirements], summary: item.summary, reportedAt: item.reportedAt })) } : {})
    };
  }
  const proposals = Object.fromEntries(Object.keys(record.proposals ?? {}).sort().map((key) => [key, record.proposals[key]]));
  return { schemaVersion: 1, id: record.id, slices, ...(Object.keys(proposals).length ? { proposals } : {}), history: record.history.slice(-HISTORY_LIMIT) };
}

function serialize(record: any) {
  return `${JSON.stringify(canonicalRecord(record), null, 2)}\n`;
}

/** The initiative record that bytes hold, read as get_initiative reads it, for the initiative its folder names; throws an Error naming the first problem when it is no valid record. */
export function readInitiativeRecordBytes(initiative: string, bytes: Buffer | string) {
  let raw;
  try { raw = parseStoreJson(Buffer.isBuffer(bytes) ? bytes.toString("utf8") : bytes); }
  catch { throw new Error("The initiative record must contain valid JSON."); }
  const { errors } = validateRecord(raw, initiative);
  if (errors.length) throw new Error(errors[0]);
  return raw;
}

/** The bytes that an initiative record is written as. */
export const initiativeRecordContents = (record: any) => serialize(record);

const COMPONENT_IDENTITY = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?\/[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

function validateRecord(raw: any, initiative: string) {
  const errors = [];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { errors: ["The initiative record must be a JSON object."] };
  }
  if (raw.schemaVersion !== 1) errors.push("schemaVersion must be 1.");
  if (raw.id !== initiative) errors.push(`id must equal the initiative folder name ${initiative}.`);
  if (!Array.isArray(raw.history)) errors.push("history must be an array.");
  for (const [key, slice] of Object.entries<any>(raw.slices ?? {})) {
    for (const problem of designProblems(slice?.design)) errors.push(`${key}: ${problem}`);
    if (slice?.contractDefects !== undefined && (!Array.isArray(slice.contractDefects) || slice.contractDefects.some((item: any) => typeof item?.clause !== "string" || typeof item?.reason !== "string"))) errors.push(`${key}: contractDefects must list { clause, reason } entries.`);
    if (slice?.component !== undefined && (typeof slice.component !== "string" || !COMPONENT_IDENTITY.test(slice.component) || slice.status === "split")) errors.push(`${key}: component must be a <repository>/<component> identity on a slice that is not split.`);
    if (slice?.splitEvidence !== undefined && (slice.status !== "split" || !SPLIT_EVIDENCE_KINDS.includes(slice.splitEvidence?.kind))) errors.push(`${key}: splitEvidence belongs to a split slice and names its kind.`);
    errors.push(...defectProblems(raw.slices, key));
  }
  if (raw.proposals !== undefined) {
    if (raw.proposals === null || typeof raw.proposals !== "object" || Array.isArray(raw.proposals)) errors.push("proposals must be an object keyed by scope.");
    else for (const [key, proposal] of Object.entries<any>(raw.proposals)) if (!Object.hasOwn(raw.slices ?? {}, key) || !Array.isArray(proposal?.operations)) errors.push(`proposals.${key} must name a slice and list its operations.`);
  }
  let analysis = null;
  try {
    analysis = analyzeInitiative(raw.slices);
  } catch (error) {
    errors.push(error.message);
  }
  return { errors, analysis };
}

const DEFECT_ID = /^d[1-9][0-9]*$/;

// A done slice keeps the defects reported on it, and each of its fix slices names defects it holds that no other fix slice names.
function defectProblems(slices: any, key: any) {
  const slice = slices?.[key];
  const problems = [];
  if (slice?.defects !== undefined) {
    const valid = Array.isArray(slice.defects) && slice.defects.every((item: any) => DEFECT_ID.test(item?.id ?? "") && Array.isArray(item.requirements) && item.requirements.length > 0 && item.requirements.every((reference: any) => typeof reference === "string") && typeof item.summary === "string" && item.summary.length > 0 && typeof item.reportedAt === "string");
    if (!valid || new Set(slice.defects.map((item: any) => item.id)).size !== slice.defects.length) problems.push(`${key}: defects must list { id, requirements, summary, reportedAt } entries with distinct d<n> ids.`);
    if (slice.status !== "done") problems.push(`${key}: defects belong to a done slice.`);
  }
  if (slice?.fixes !== undefined) {
    const fixed = slices?.[slice.fixes?.slice];
    const held = new Set(Array.isArray(fixed?.defects) ? fixed.defects.map((item: any) => item?.id) : []);
    const defects = Array.isArray(slice.fixes?.defects) ? slice.fixes.defects : [];
    if (!defects.length || defects.some((id: string) => !held.has(id))) problems.push(`${key}: fixes must name defects that ${slice.fixes?.slice} holds.`);
    const shared = defects.filter((id: string) => Object.entries<any>(slices).some(([other, value]) => other !== key && value?.fixes?.slice === slice.fixes.slice && Array.isArray(value.fixes.defects) && value.fixes.defects.includes(id)));
    if (shared.length) problems.push(`${key}: another fix slice of ${slice.fixes.slice} already fixes ${shared.join(", ")}.`);
  }
  return problems;
}

/**
 * Each defect reported on a done slice whose fix is unfinished, in slice then defect order: { slice, defect, fix, status },
 * where fix is the fix slice that names the defect and status its status, or null and not-designed while no fix slice names it.
 */
export function unfinishedFixes(record: any) {
  const slices = record?.slices && typeof record.slices === "object" ? record.slices : {};
  const number = (id: string) => Number(String(id).slice(1));
  const found = [];
  for (const key of Object.keys(slices).sort()) {
    const defects = Array.isArray(slices[key]?.defects) ? [...slices[key].defects].sort((left, right) => number(left.id) - number(right.id)) : [];
    for (const defect of defects) {
      const fix = Object.keys(slices).sort().find((other) => slices[other]?.fixes?.slice === key && Array.isArray(slices[other].fixes.defects) && slices[other].fixes.defects.includes(defect.id));
      if (!fix) found.push({ slice: key, defect: defect.id, fix: null, status: "not-designed" });
      else if (slices[fix].status !== "done") found.push({ slice: key, defect: defect.id, fix, status: slices[fix].status });
    }
  }
  return found;
}

/** The refusal message of a ship that waits for fixes, naming each unfinished one. */
export function unfinishedFixesMessage(initiative: string, fixes: any) {
  const named = fixes.map((item: any) => item.fix === null ? `${item.slice} ${item.defect} (no fix slice designed)` : `${item.slice} ${item.defect} (fix ${item.fix} is ${item.status})`);
  return `The initiative ${initiative} cannot ship while fixes to its done work are unfinished: ${named.join("; ")}. Design a fix slice for each defect and finish it before shipping.`;
}

/**
 * Merge three versions of an initiative record by structure for store sync: each slice by slug, each proposal by scope, and each scalar.
 * Returns { contents } with the canonical bytes of a merged record that passes validation and graph analysis, or { conflict } otherwise.
 */
export function mergeInitiativeRecord(versions: any) {
  const initiative = versions.path.split("/")[1];
  try {
    const { base, local, upstream } = parseVersions(versions, () => ({ schemaVersion: 1, id: initiative, slices: {}, history: [] }));
    if ([base, local, upstream].some((record) => !record || typeof record !== "object" || Array.isArray(record) || !record.slices || typeof record.slices !== "object" || !Array.isArray(record.history))) throw new MergeConflict("A version of the initiative record has no slices or history.");
    // Slices compare in their canonical form, so a reordered requirement or dependency list is no change.
    const [b, l, u] = [base, local, upstream].map((record: any) => ({ ...canonicalRecord(record), schemaVersion: record.schemaVersion, proposals: record.proposals ?? {} }));
    const merged = {
      schemaVersion: mergeUnit("schemaVersion", b.schemaVersion, l.schemaVersion, u.schemaVersion),
      id: mergeUnit("id", b.id, l.id, u.id),
      slices: mergeKeyed("Slice", b.slices, l.slices, u.slices),
      proposals: mergeKeyed("Proposal", b.proposals, l.proposals, u.proposals),
      history: mergeHistory(base.history, local.history, upstream.history, HISTORY_LIMIT)
    };
    const contents = serialize(merged);
    if (Buffer.byteLength(contents) > RECORD_MAX_BYTES) return { conflict: "The merged initiative record exceeds 1 MiB.", invalid: true };
    const raw = parseStoreJson(contents);
    const { errors } = validateRecord(raw, initiative);
    if (merged.schemaVersion !== 1) errors.unshift("schemaVersion must be 1.");
    if (errors.length) return { conflict: `The merged initiative record is invalid: ${errors[0]}`, invalid: true };
    return { contents };
  } catch (error) {
    return error instanceof MergeConflict ? { conflict: error.message } : { conflict: `The initiative record versions could not be merged: ${error.message}`, invalid: true };
  }
}

async function loadRecord(resolved: any) {
  let contents;
  try {
    // The record is read without following a link and only within its 1 MiB bound, so a larger file reads as a damaged record, unread.
    contents = await readStoreFileBytes(resolved.target, RECORD_MAX_BYTES);
  } catch (error) {
    if (error.tooLarge) return { exists: true, revision: oversizedRevision(error), text: "", record: null, valid: false, errors: [error.message], analysis: null };
    throw error;
  }
  if (contents === null) return { exists: false, revision: null, record: null, valid: true, errors: [], analysis: null };
  const spelledAs = await recordSpelling(resolved);
  if (spelledAs !== null) return { exists: false, revision: null, record: null, valid: true, errors: [], analysis: null, spelledAs };
  const revision = revisionOf(contents);
  const text = contents.toString("utf8");
  let raw;
  try {
    raw = parseStoreJson(text);
  } catch {
    return { exists: true, revision, text, record: null, valid: false, errors: ["The initiative record must contain valid JSON."], analysis: null };
  }
  const { errors, analysis } = validateRecord(raw, resolved.initiative);
  return { exists: true, revision, text, record: raw, valid: errors.length === 0, errors, analysis };
}

/**
 * The identifier of another initiative whose record folder a file system that ignores letter case, as macOS and Windows do by default, opens for this one,
 * or null when the folder carries this identifier's spelling or lies elsewhere, as a legacy location does.
 */
async function recordSpelling(resolved: any) {
  const folder = path.dirname(resolved.target);
  if (path.basename(folder) !== resolved.initiative) return null;
  const names = await readdir(path.dirname(folder)).catch(() => null);
  if (names === null || names.includes(resolved.initiative)) return null;
  return names.find((name) => name.toLowerCase() === resolved.initiative.toLowerCase()) ?? null;
}

function derived(analysis: any, record: any) {
  if (!analysis) return null;
  const { slices, ...rest } = analysis;
  const fixes = unfinishedFixes(record);
  return { ...rest, unfinishedFixes: fixes, readyToShip: analysis.complete[analysis.root] === true && fixes.length === 0 };
}

function publicResult(resolved: any, loaded: any) {
  return {
    initiative: resolved.initiative,
    recordPath: resolved.recordPath,
    projectionPath: resolved.projectionPath,
    exists: loaded.exists,
    revision: loaded.revision,
    valid: loaded.valid,
    errors: loaded.errors,
    record: loaded.record,
    derived: derived(loaded.analysis, loaded.record)
  };
}

export async function readInitiative(projectRoot: string, initiative: string): Promise<any> {
  const resolved = await resolveInitiative(projectRoot, initiative);
  return { resolved, loaded: await loadRecord(resolved) };
}

export async function getInitiative(input: any) {
  validateInput(GET_INITIATIVE_SCHEMA, input);
  const { resolved, loaded } = await readInitiative(input.projectRoot, input.initiative);
  // Each slice with a passing run names the checkout it was verified in, since records in a shared store do not travel with a branch.
  const code: Record<string, any> = {};
  for (const slug of Object.keys(loaded.record?.slices ?? {})) {
    const checkout = await verifiedCode(resolved.root, resolved.initiative, slug).catch(() => null);
    if (checkout) code[slug] = checkout;
  }
  // Each fit scope with a recorded dependents' run shows its latest one, read from the run records alone, never from the components.
  const dependents: Record<string, any> = {};
  for (const scope of fitScopes(loaded.record)) {
    const latest = await latestDependentsRun(resolved.root, resolved.initiative, scope).catch(() => null);
    if (latest) dependents[scope] = { status: latest.entry.passed === true ? "passed" : "blocked", run: latest.path, finishedAt: latest.entry.finishedAt ?? null, blocked: Array.isArray(latest.entry.blocked) ? latest.entry.blocked : [] };
  }
  const view = await claimsView(resolved, loaded);
  const result = publicResult(resolved, view.loaded);
  // Each slice whose review deferred findings lists them, so a reader sees them apart from the unresolved ones; an unreadable review is left out.
  if (result.derived) {
    const deferred: Record<string, any> = {};
    for (const slug of Object.keys(view.loaded.record?.slices ?? {})) {
      const review = await loadReview(resolved.root, resolved.initiative, slug).catch(() => null);
      const entries = review?.document ? deferredFindings(review.document) : [];
      if (entries.length) deferred[slug] = entries;
    }
    result.derived.deferredFindings = deferred;
  }
  // A shipped initiative's read says that its state is history, also when it has no initiative record.
  const history = await shippedHistory(resolved.root, resolved.initiative);
  return { ...result, ...(Object.keys(code).length ? { code } : {}), ...(Object.keys(dependents).length ? { dependents } : {}), ...view.fields, ...(history ? { shippedHistory: history } : {}) };
}

/**
 * The fit scopes of an initiative record, in slug order: each split slice without split evidence, whose design accepted a slice plan,
 * and each leaf whose parent is null or has split evidence, which is a scope of its own.
 */
export function fitScopes(record: any) {
  const slices = record?.slices && typeof record.slices === "object" ? record.slices : {};
  return Object.keys(slices).filter((slug) => {
    const slice = slices[slug];
    if (slice?.status === "split") return !slice.splitEvidence;
    return slice?.parent == null || Boolean(slices[slice.parent]?.splitEvidence);
  }).sort();
}

/** The leaves of a scope in slug order: the leaves below its planned slices, which are the planned slices themselves unless one was split, or the leaf itself. */
export function scopeLeaves(record: any, scope: any): string[] {
  const slices = record?.slices && typeof record.slices === "object" ? record.slices : {};
  // A fix slice is a leaf beside the done slice it fixes, so the done slice stays a leaf of its scope too.
  const children = (slug: string, fixes: any) => Object.keys(slices).filter((key) => slices[key]?.parent === slug && Boolean(slices[key]?.fixes) === fixes);
  const leaves = (slug: string, seen = new Set<string>()): string[] => {
    if (seen.has(slug)) return [];
    seen.add(slug);
    const own = children(slug, false);
    return [...(own.length ? own.flatMap((child) => leaves(child, seen)) : [slug]), ...children(slug, true).flatMap((child) => leaves(child, seen))];
  };
  return Object.hasOwn(slices, scope) ? [...new Set(leaves(scope))].sort() : [];
}

/**
 * The dependents of a scope by the dependencies derived from a commit, in run order: every component that depends on a component its leaves record.
 * A leaf without a component, or with one the commit's declaration does not hold, adds none.
 */
export function scopeDependents(record: any, scope: any, derived: Pick<DerivedDependencies, "declaration" | "dependencies">) {
  const recorded = scopeLeaves(record, scope).map((leaf) => record.slices[leaf]?.component).filter((identity) => typeof identity === "string");
  return dependentsOf(derived, recorded.map((identity) => findComponent(derived.declaration, identity)).filter(Boolean as unknown as (component: Component | null) => component is Component));
}

/** The claim records of an initiative by slice, with the problems of any that cannot be read. */
async function readClaims(resolved: any) {
  const claims = new Map();
  const problems = [];
  for (const { slice, bytes } of await listClaimRecords(resolved.root, resolved.initiative)) {
    const parsed = parseClaim(slice, bytes);
    if (parsed.claim) claims.set(slice, parsed.claim);
    else problems.push(parsed.problem);
  }
  return { claims, problems };
}

/**
 * Show the live claims with an initiative read: the record view gives each claimed slice its claim, and claims lists each live claim's label, activity, and expiry,
 * where heldHere marks this server's claims; claims this server lost since its last report for the initiative are listed once under lostClaims.
 */
async function claimsView(resolved: any, loaded: any, { report = true } = {}) {
  const { claims, problems } = await readClaims(resolved);
  const now = Date.now();
  const holder = claimHolder();
  const listed: Record<string, any> = {};
  let record = loaded.record;
  if (record?.slices && typeof record.slices === "object") {
    record = { ...record, slices: { ...record.slices } };
    for (const [slug, claim] of claims) {
      if (!isLive(claim, now) || !Object.hasOwn(record.slices, slug)) continue;
      record.slices[slug] = { ...record.slices[slug], claim: { holder: claim.holder, label: claim.label, ...shownClaimFacts(claim), ...(claim.model ? { model: claim.model } : {}), ...sessionFields(claim), activity: claim.activity, claimedAt: claim.claimedAt, renewedAt: claim.renewedAt, expiresAt: claim.expiresAt } };
      listed[slug] = { label: claim.label, ...shownClaimFacts(claim), ...(claim.model ? { model: claim.model } : {}), activity: claim.activity, expiresAt: claim.expiresAt, heldHere: claim.holder === holder };
    }
  }
  if (report) adoptClaims(resolved.root, resolved.initiative, claims, now);
  const lost = report ? takeLostClaims(resolved.root, resolved.initiative, claims, now) : [];
  return { loaded: { ...loaded, record }, claims, fields: { ...(Object.keys(listed).length ? { claims: listed } : {}), ...(lost.length ? { lostClaims: lost } : {}), ...(problems.length ? { claimProblems: problems } : {}) } };
}

/** An initiative read with each slice's live claim in the record view, for readers such as the review browser. */
export async function readInitiativeWithClaims(projectRoot: string, initiative: string) {
  const { resolved, loaded } = await readInitiative(projectRoot, initiative);
  return { resolved, loaded: (await claimsView(resolved, loaded, { report: false })).loaded };
}

// Work on a slice belongs to the holder whose live claim covers it, so an agent that never claimed the slice, or whose claim lapsed, was released, or was replaced, is refused before it changes anything.
// These operations are such work; set_status is too when it moves a slice out of in-progress, and every other operation that changes a slice is refused only while another holder's claim covers it.
const CLAIMED_WORK = new Set(["propose_design", "accept_proposal", "restore_tests", "report_contract_defects"]);
// These operations change no slice's work, or take the claim themselves.
const UNCLAIMED_OPERATIONS = new Set(["create", "claim", "release_claim", "import_map", "regenerate_markdown", "remove_records"]);

const claimCovers = (slices: any, claim: any, slug: string) => {
  for (let current = slug, depth = 0; current !== null && current !== undefined && depth < 1000; current = slices[current]?.parent, depth += 1) if (current === claim.slug) return true;
  return false;
};

// A slug that only a pending proposal creates belongs to the scope that proposed it, such as a part that a design view describes before its proposal is accepted.
function workSlug(record: any, slug: string) {
  if (Object.hasOwn(record.slices, slug)) return slug;
  for (const [scope, proposal] of Object.entries<any>(record.proposals ?? {})) {
    const created = (proposal?.operations ?? []).flatMap((operation: any) => operation.op === "split" ? (operation.children ?? []).map((child: any) => child.slug) : operation.op === "add_fix" ? [operation.fix?.slug] : []);
    if (created.includes(slug) && Object.hasOwn(record.slices, scope)) return scope;
  }
  return null;
}

/** The work a tool call does on an initiative's slices: { slug, own } for each slice it changes, where own means the caller must hold a live claim that covers the slice. */
export function initiativeWork(operations: any, record: any) {
  const work = [];
  for (const operation of Array.isArray(operations) ? operations : []) {
    if (!operation || UNCLAIMED_OPERATIONS.has(operation.op)) continue;
    const slug = operation.op === "split" ? operation.parent : operation.slug;
    if (typeof slug !== "string") continue;
    const status = record?.slices?.[slug]?.status;
    const own = CLAIMED_WORK.has(operation.op) || (operation.op === "set_status" && operation.status !== "in-progress" && status === "in-progress");
    work.push({ slug, op: operation.op, own });
  }
  return work;
}

/**
 * Refuse a tool call that works on slices without the caller's claim: slice_claimed while another holder's live claim covers a slice it changes,
 * and claim_required while a slice it works on has no live claim of the caller on the slice or an ancestor.
 * work lists { slug, own, op }, and claimedHere the slugs the same call claims or starts first, which count as the caller's.
 * Records that cannot be read, a shipped initiative, and a slug the record does not hold are left to the tool, which refuses them with its own error.
 */
export async function requireClaimedWork({ projectRoot, initiative, tool, work, claimedHere = [] }: { projectRoot: string; initiative: string; tool: any; work: any; claimedHere?: any }) {
  if (!work.length) return;
  try {
    await refuseShipped(projectRoot, initiative);
  } catch {
    return;
  }
  let resolved, loaded;
  try {
    ({ resolved, loaded } = await readInitiative(projectRoot, initiative));
  } catch {
    return;
  }
  const record = loaded?.record;
  if (!record?.slices || typeof record.slices !== "object") return;
  const { claims } = await readClaims(resolved);
  const holder = claimHolder();
  const now = Date.now();
  for (const item of work) {
    const slug = workSlug(record, item.slug);
    if (slug === null) continue;
    if (claimedHere.some((claimed: any) => claimCovers(record.slices, { slug: claimed }, slug))) continue;
    const blocking = blockingClaim(record.slices, claims, slug, holder, now);
    if (blocking) throw fail("slice_claimed", claimedMessage(slug, blocking), { claim: claimView(blocking) });
    if (!item.own) continue;
    const covering = [...claims.values()].filter((claim) => claim.holder === holder && claimCovers(record.slices, claim, slug));
    if (covering.some((claim) => isLive(claim, now))) continue;
    const lapsed = covering.sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt))[0];
    const why = lapsed ? `This session's claim on ${lapsed.slug} expired at ${lapsed.expiresAt}` : `No live claim of this session covers ${slug}`;
    throw fail("claim_required", `${why}, so ${tool}${item.op ? ` ${item.op}` : ""} was not applied: work on a slice needs its holder's live claim. Call update_initiative with a claim operation for ${slug}, or for the scope that contains it, then call again; Prism refuses the claim with slice_claimed when another agent took the slice meanwhile.`, { slice: slug, ...(lapsed ? { claim: claimView(lapsed) } : {}) });
  }
}

/** The slugs an update claims or starts itself, which its other operations may work on. */
export const claimedByUpdate = (operations: any) => (Array.isArray(operations) ? operations : [])
  .filter((operation) => operation?.op === "claim" || (operation?.op === "set_status" && operation.status === "in-progress"))
  .map((operation) => operation.slug)
  .filter((slug) => typeof slug === "string");

function markdown(record: any) {
  const analysis = analyzeInitiative(record.slices);
  const lines = [`# Initiative: ${record.id}`, "", generatedNotice(RECORD_NAME), ""];
  const visit = (slugValue: any, depth: number) => {
    const slice = analysis.slices[slugValue];
    const indent = "  ".repeat(depth);
    lines.push(`${indent}- **${slice.title}** (\`${slugValue}\`): ${slice.status}`);
    if (slice.outcome) lines.push(`${indent}  - Outcome: ${slice.outcome}`);
    lines.push(`${indent}  - Requirements: ${slice.requirements.join(", ")}`);
    if (slice.dependencies.length) lines.push(`${indent}  - Depends on: ${slice.dependencies.map((item) => `\`${item}\``).join(", ")}`);
    if (slice.fixes) lines.push(`${indent}  - Fixes \`${slice.fixes.slice}\`: ${slice.fixes.defects!.join(", ")}`);
    for (const defect of record.slices[slugValue].defects ?? []) lines.push(`${indent}  - Defect ${defect.id} reported ${defect.reportedAt.slice(0, 10)} (${defect.requirements.join(", ")}): ${defect.summary}`);
    const design = record.slices[slugValue].design;
    if (design) lines.push(`${indent}  - Design accepted ${design.acceptedAt.slice(0, 10)}: ${design.frozenTests.length} frozen test files${design.staged ? " staged until the slice starts" : ""}, review ${design.review === "required" ? "required" : "not required"}`);
    for (const child of analysis.children[slugValue]) visit(child, depth + 1);
  };
  visit(analysis.root, 0);
  return `${lines.join("\n")}\n`;
}

// Requirement files cite obligations as <file>.md§<n>, so that form is accepted and stored as <requirements dir>/<file>.md#<n>.
// The roadmap validates the references it adds the same way, so an initiative created from those references never refuses them;
// a roadmap entry keeps a reference recorded before paths had to be normalized, while an initiative takes it only once it is written normalized.
// The path of a reference is a normalized project-relative path, as a frozen test path is, so a reference names its file in exactly one way and every check of the file finds it.
export function normalizeRequirementReference(requirementsDirectory: any, reference: any) {
  const cited = /^([^\s/#§]+\.md)§([^\s#§]+)$/.exec(reference);
  if (cited && requirementsDirectory) return { reference: `${requirementsDirectory}/${cited[1]}#${cited[2]}` };
  if (!/^[^\s#]+#[^\s#]+$/.test(reference)) {
    return { problem: `Invalid requirement reference ${JSON.stringify(reference)}: use <requirements path>.md#<number>, such as ${requirementsDirectory ?? "docs/requirements"}/capability.md#1, or <file>.md§<number>.` };
  }
  const file = reference.split("#")[0];
  if (!normalizedRelative(file)) {
    return { problem: `Invalid requirement reference ${JSON.stringify(reference)}: its path must be a normalized project-relative path, such as ${requirementsDirectory ?? "docs/requirements"}/capability.md#1, without ./, .., or repeated slashes.` };
  }
  return { reference };
}

const normalizedRelative = (file: string) => !file.includes("\\") && !path.posix.isAbsolute(file) && !/^[A-Za-z]:/.test(file)
  && path.posix.normalize(file) === file && file !== ".." && !file.startsWith("../");

function normalizeRequirements(resolved: any, references: any) {
  return references.map((reference: any) => {
    const normalized = normalizeRequirementReference(resolved.requirementsDirectory, reference);
    if (normalized.problem) throw fail("validation_failed", normalized.problem);
    return normalized.reference;
  });
}

// The initiative directory is the root slice's folder; every other slice folder sits directly under it.
export function sliceFolder(directory: string, slices: any, slugValue: any) {
  return slices?.[slugValue]?.parent === null ? directory : `${directory}/${slugValue}`;
}

// A plan folder's location stays within the limits that let every machine share each file Prism keeps for it, and initiative.md is the longest name Prism writes in a plan folder.
const LONGEST_PLAN_FILE = PROJECTION_NAME;

/**
 * With a store, an initiative identifier or slice slug names a plan folder there, so it is refused before any record names it, and before its design is proposed or accepted,
 * when that folder would break the artifact name form, collide in letter case with another initiative's or slice's plan folder or a stored plan artifact, or hold too long a location.
 * slug null checks the initiative's own folder; names lists further slugs that the operation records, and siblings the other plan folders the same operation creates.
 */
async function checkPlanFolders(resolved: any, slices: any, slug: string | null, { names = [], siblings = [], initiative = true }: { names?: string[]; siblings?: string[]; initiative?: boolean } = {}) {
  if (!resolved.store) return;
  const root = slug === null || slices?.[slug]?.parent === null;
  if (!root && initiative) await checkPlanFolders(resolved, slices, null);
  const folder = root ? resolved.directory : sliceFolder(resolved.directory, slices, slug);
  const own = root ? [resolved.initiative] : [slug];
  const invalid = [...own, ...names].find((name) => !wellFormedName(name));
  if (invalid !== undefined) {
    throw new ArtifactError("artifact_name_invalid", `The ${own.includes(invalid) && root ? "initiative identifier" : "slice slug"} ${JSON.stringify(invalid)} names a plan folder in the record store, which does not accept that name: ${ARTIFACT_NAME_FORM}. Choose an identifier of that form; nothing changed.`, { invalidName: invalid, path: folder });
  }
  const others: string[] = root
    ? (await listInitiatives(resolved.root)).filter((id) => id !== resolved.initiative).map((id) => initiativeDirectory(resolved.config, id)!)
    : [...Object.keys(slices ?? {}).filter((key) => key !== slug && slices[key]?.parent !== null).map((key) => `${resolved.directory}/${key}`), ...siblings];
  let other = others.find((candidate) => collideInLetterCase(folder!, candidate));
  if (other === undefined) {
    const stored = (await listStoreArtifacts(resolved.root, resolved.config.paths.plans)) ?? [];
    other = stored.filter((entry: any) => entry.kind === "plans").map((entry: any) => entry.path).find((file: string) => collideInLetterCase(folder, file));
  }
  if (other !== undefined) {
    throw new ArtifactError("artifact_name_conflict", `The plan folder ${folder} differs only in letter case from ${other}, and the two would be one folder on a file system that ignores letter case, as macOS and Windows do by default; nothing changed. Choose another ${root ? "initiative identifier" : "slice slug"}.`, { path: other });
  }
  const { location } = await storeArtifactLocation(resolved.root, `${folder}/${LONGEST_PLAN_FILE}`);
  const excess = locationExcess(location);
  if (excess !== null) {
    throw new ArtifactError("artifact_path_too_long", `${location}, the location of ${folder}/${LONGEST_PLAN_FILE} in the record store, ${excess}, so some machine could not write it or its comments; nothing changed. Choose a shorter ${root ? "initiative identifier" : "slice slug"}.`, locationLimits(location));
  }
}

// With a store, a path under the configured artifact paths lives in the store, where no test command runs it, so it is never a frozen test.
function checkFrozenTestPaths(resolved: any, slug: string, files: string[]) {
  if (!resolved.store) return;
  const kinds = artifactKinds(resolved.config);
  const stored = files.filter((file: string) => {
    const normalized = path.posix.normalize(String(file).replaceAll("\\", "/")).replace(/\/+$/, "");
    return artifactAddressOf(kinds, normalized) !== null;
  });
  if (stored.length) throw fail("frozen_test_in_store", `The design of ${slug} was not accepted: ${stored.join(", ")} ${stored.length === 1 ? "is a descriptive artifact path" : "are descriptive artifact paths"}, which live in the record store, where verification never runs them. Keep each frozen test in the checkout, outside the configured Requirements, ADRs, and Plans folders and the Glossary and Roadmap files.`, { slice: slug, paths: stored });
}

async function sliceOutcome(resolved: any, slices: any, slugValue: any) {
  try {
    const source = await readArtifactText(resolved.root, `${sliceFolder(resolved.directory, slices, slugValue)}/slice.md`) ?? "";
    const section = source.split(/^## Outcome\s*$/m)[1]?.split(/^#{1,2} /m)[0] ?? "";
    const sentence = section.split(/\r?\n/).map((line: string) => line.trim()).find(Boolean);
    return sentence || undefined;
  } catch {
    return undefined;
  }
}

// A started slice's start content: its content tree, when Prism recorded it, and the ## Components declaration in force then.
const START_FIELDS = ["startTree", "startRecordedAt", "startDeclaration"];
const startOf = (design: any) => Object.fromEntries(START_FIELDS.filter((key) => design?.[key] !== undefined).map((key) => [key, design[key]]));

/**
 * The start content of a slice, hashed as a verification run hashes the project so the two trees compare path by path, with its time and the declaration in force, or null when Git cannot hash the work tree.
 * Starting a slice reads no components for a refusal, so an invalid declaration, or one without the slice's component, records the content without a declaration.
 */
async function startContent(root: string, identity: string) {
  const { contentTree, startDeclaration } = await import("./slice-gate.mjs");
  let config;
  try { config = await readWorkflowConfig(root); }
  catch { return null; }
  const startTree = await contentTree(root, config).catch(() => null);
  if (!startTree) return null;
  let declared = null;
  try {
    const declaration = readComponents(config);
    if (findComponent(declaration, identity)) declared = startDeclaration(declaration);
  } catch { declared = null; }
  return { startTree, startRecordedAt: new Date().toISOString(), ...(declared ? { startDeclaration: declared } : {}) };
}

async function completionGate(resolved: any, slugValue: any) {
  const { checkSliceGate } = await import("./slice-gate.mjs");
  try {
    return await checkSliceGate({ projectRoot: resolved.root, initiative: resolved.initiative, slice: slugValue, gate: "completion" });
  } catch (error) {
    return { ready: false, problems: [{ code: error.code ?? "evidence_missing", message: error.message }] };
  }
}

const STARTED = new Set(["in-progress", "blocked"]);

// A frozen test file belongs to one unfinished slice, because each slice's tests go in place only when that slice starts.
// A staged slice owns its files outright, since staging takes them out of the work tree, so it never shares one even with a done slice.
function claimedTests(slices: any, slugValue: any, frozenTests: any, staging: any) {
  return frozenTests.map((item: any) => item.path).filter((file: string) => Object.entries<any>(slices).some(([key, other]) => key !== slugValue && (staging || other.status !== "done") && other.design?.frozenTests.some((test: any) => test.path === file)));
}

const normalized = (value: any) => value.toLowerCase().replace(/[`*_]/g, "").replace(/\s+/g, " ").trim();

// Models judging a scope's size split it long before one contract stopped working, so a split into parts
// that each get their own contract needs evidence that the server can check.
async function splitEvidence(resolved: any, slices: any, operation: any, effects: any) {
  const refuse = (reason: string) => fail("split_unjustified", `The split of ${operation.parent} was not recorded: ${reason}`);
  const evidence = operation.evidence;
  if (!evidence) throw refuse("design it as one contract first. A split into parts needs evidence: contract files measured above the contract budget, an Unprobed assumption that one part settles, or a user gate where the person asked for the split. A split whose every part takes accept_design in the same update is a slice plan and needs none.");
  if (evidence.kind === "contract_size") {
    const { tokens, missing } = await measureContract(resolved.root, evidence.files);
    if (missing.length) throw refuse(`${missing.join(", ")} does not exist.`);
    if (tokens <= CONTRACT_TOKEN_BUDGET) throw refuse(`the named files hold about ${tokens} tokens, within the contract budget of ${CONTRACT_TOKEN_BUDGET}, so design the scope as one contract.`);
    return { kind: evidence.kind, tokens, files: [...new Set(evidence.files)].sort() };
  }
  if (evidence.kind === "unfrozen") {
    if (!operation.children.some((child: any) => child.slug === evidence.settledBy)) throw refuse(`${evidence.settledBy} is not one of its parts.`);
    const quoted = normalized(evidence.assumption);
    if (quoted.length < 12) throw refuse("quote the Unprobed assumption from the scope's slice.md.");
    const source = await readArtifactText(resolved.root, `${sliceFolder(resolved.directory, slices, operation.parent)}/slice.md`).catch(() => null) ?? "";
    const section = source.split(/^## Assumptions\s*$/m)[1]?.split(/^#{1,2} /m)[0] ?? "";
    if (!section.split(/\r?\n/).some((line: string) => /unprobed/i.test(line) && normalized(line).includes(quoted))) throw refuse(`the Assumptions of its slice.md list no Unprobed assumption that contains ${JSON.stringify(evidence.assumption)}.`);
    return { kind: evidence.kind, assumption: evidence.assumption, settledBy: evidence.settledBy };
  }
  // Only the review browser records a gate answer, so an answered gate is the person's own call.
  // A proposed split waits for that answer: accept_proposal names the gate where the person approved it.
  const gateId = evidence.gate ?? effects.gate;
  if (!gateId) {
    if (effects.dryRun) return { kind: evidence.kind };
    throw refuse("name the user gate where the person approved the split.");
  }
  const { state } = await readCoordinationState({ projectRoot: resolved.root, initiative: resolved.initiative });
  const gate = (Array.isArray(state?.pending) ? state.pending : []).find((item: any) => item?.id === gateId);
  if (!gate?.answer) throw refuse(`the user gate ${gateId} is not pending with an answer from the person.`);
  if (gate.answer.choice === "request-changes") throw refuse(`the person requested changes at ${gateId}.`);
  if (gate.slice !== undefined && gate.slice !== operation.parent) throw refuse(`the user gate ${gateId} is about ${gate.slice}.`);
  return { kind: evidence.kind, gate: gateId };
}

// One implementer reads the contract and the frozen tests of its slices, so a fit design above the budget splits instead.
// The contract is the slice.md of the scope that this update splits into its slice plan, or of the accepted slice itself.
async function checkContractBudget(resolved: any, slices: any, operations: any) {
  const planOf = new Map(operations.filter((operation: any) => operation.op === "split").flatMap((operation: any) => operation.children.map((child: any) => [child.slug, operation.parent])));
  const contracts = new Map();
  for (const operation of operations.filter((item: any) => item.op === "accept_design")) {
    const scope = planOf.get(operation.slug) ?? operation.slug;
    if (!contracts.has(scope)) contracts.set(scope, new Set([`${sliceFolder(resolved.directory, slices, scope)}/slice.md`]));
    for (const file of operation.frozenTests) contracts.get(scope).add(file);
  }
  for (const [scope, files] of contracts) {
    const { tokens, missing } = await measureContract(resolved.root, [...files]);
    if (tokens > CONTRACT_TOKEN_BUDGET) {
      const measured = [...files].filter((file) => !missing.includes(file)).sort();
      throw fail("contract_too_large", `The design of ${scope} was not accepted: its contract and frozen tests hold about ${tokens} tokens, more than the contract budget of ${CONTRACT_TOKEN_BUDGET} that one implementer reads. Split ${scope} into parts, citing these files as contract_size evidence.`, { scope, tokens, budget: CONTRACT_TOKEN_BUDGET, files: measured });
    }
  }
}

// The slugs a proposal changes outside its scope: it may split and change only the scope, the slices inside it, and the parts it creates.
function proposalOutside(slices: any, scope: any, operations: any) {
  const created = new Set(operations.flatMap((item: any) => item.op === "split" ? item.children.map((child: any) => child.slug) : item.op === "add_fix" ? [item.fix.slug] : []));
  const inside = (key: any) => {
    if (created.has(key)) return true;
    for (let current = key, depth = 0; current !== null && current !== undefined && depth < 1000; current = slices[current]?.parent, depth += 1) if (current === scope) return true;
    return false;
  };
  return [...new Set(operations.flatMap((item: any) => item.op === "split" ? (inside(item.parent) ? [] : [item.parent]) : inside(item.slug) ? [] : [item.slug]))];
}

// Claim operations read and change the claim records, never the initiative record.
// While an update is planned, a claim is checked against every live claim of another holder on the slice, its ancestors, and its descendants, and an expired claim of
// another holder is replaced and named; when the update is applied, its claims are already in place and only the claims it ends are noted.
function takeClaim(record: any, slugValue: any, activity: any, effects: any, operation: any) {
  const claims = effects.claims;
  if (claims.mode !== "plan") return;
  const blocking = blockingClaim(record.slices, claims.files, slugValue, claims.holder, claims.now);
  if (blocking) throw fail("slice_claimed", claimedMessage(slugValue, blocking), { claim: claimView(blocking) });
  const previous = claims.files.get(slugValue);
  if (previous && previous.holder !== claims.holder) {
    claims.expired.push(claimView(previous));
    effects.notes.set(operation, { replacedClaim: { holder: previous.holder, label: previous.label, activity: previous.activity, expiresAt: previous.expiresAt } });
  }
  claims.files.set(slugValue, newClaim(previous, { slug: slugValue, holder: claims.holder, label: claims.label, harness: claims.harness, client: claims.client, model: claims.model, session: claims.session, activity, now: claims.now }));
}

function endClaim(slugValue: any, effects: any) {
  const claims = effects.claims;
  if (!claims?.files.has(slugValue)) return;
  if (claims.mode === "plan") claims.files.delete(slugValue);
  else claims.ended.add(slugValue);
}

// The test command module and a slice's component in the repository's declaration, or null when the declaration no longer holds it.
async function sliceCommandParts(resolved: any, identity: string, effects: any) {
  const commands = await import("./test-commands.mjs");
  const { declaration } = await declarationOf(resolved, effects).catch(() => ({ declaration: null }));
  const component = declaration ? findComponent(declaration, identity) : null;
  return component ? { commands, declaration, component } : null;
}

/**
 * After the initiative record is written: each accepted leaf slice records the command it verifies with, each started slice takes its component's command settled since,
 * and the result lists the accepted or proposed slices whose component's command is not settled, as { slice, component, state, gate, changedManifests, missing }.
 */
async function sliceCommands(resolved: any, record: any, effects: any) {
  const slugs = Object.keys(record.slices);
  const unsettled = [];
  for (const slug of effects.commandSlices) {
    const slice = record.slices[slug];
    const parts = slice?.design && slice.component ? await sliceCommandParts(resolved, slice.component, effects) : null;
    if (!parts) continue;
    await parts.commands.recordAcceptedCommand(resolved.root, resolved.initiative, slug, parts.declaration, parts.component, slugs, { status: slice.status });
    const item = await parts.commands.unsettledCommand(resolved.root, slug, parts.declaration, parts.component);
    if (item) unsettled.push(item);
  }
  for (const slug of effects.commandStarts) {
    const slice = record.slices[slug];
    const parts = slice?.component ? await sliceCommandParts(resolved, slice.component, effects) : null;
    if (parts) await parts.commands.recordStartedCommand(resolved.root, resolved.initiative, slug, parts.declaration, parts.component, slugs);
  }
  for (const { slice: slug, component } of effects.proposedCommands) {
    const parts = component ? await sliceCommandParts(resolved, component, effects) : null;
    const item = parts ? await parts.commands.unsettledCommand(resolved.root, slug, parts.declaration, parts.component) : null;
    if (item) unsettled.push(item);
  }
  return unsettled;
}

// An accepted design records the component that holds the slice, so every accept_design of an update reads the repository's declaration once, refusing an invalid one.
async function declarationOf(resolved: any, effects: any) {
  effects.components ??= readWorkflowConfig(resolved.root).then((config) => ({ config, declaration: readComponents(config) }));
  return effects.components;
}

// A repository that declares no components is one root component, which a design may leave unnamed; otherwise each design names a component of this repository, bare or qualified.
async function designComponent(resolved: any, operation: any, effects: any) {
  const { config, declaration } = await declarationOf(resolved, effects);
  const given = operation.component;
  const found = given === undefined ? (declaration.declared.length ? null : declaration.root) : findComponent(declaration, given);
  if (found === null || (!declaration.declared.length && found !== declaration.root)) {
    const identities = declaration.components.map((item: any) => item.identity);
    throw fail("component_unknown", `The design of ${operation.slug} was not accepted: ${given === undefined ? "it names no component" : `${given} is not a component of this repository`}. Name one of ${identities.join(", ")} as its component.`, { slice: operation.slug, component: given ?? null, components: identities });
  }
  return { component: found, declaration, config };
}

// A changed declaration refuses a change that does not fit it with component_changes_invalid, naming its line when it has one.
function changesApplied(apply: any, declaration: any, changes: any[]) {
  try { return apply(declaration, changes); }
  catch (error) {
    if (error?.code === "component_changes_invalid") throw fail("component_changes_invalid", error.message, { line: error.line });
    throw error;
  }
}

/**
 * The component changes that a scope's slice.md states under ## Component changes, checked before its designs are: { changes, components }, where changes are recorded as the proposal holds them
 * and components is the declaration they leave, which the proposal's designs are accepted against. An item of another form, or one whose slice the proposal does not plan,
 * refuses with component_changes_invalid naming its line, and a planned slice whose Changes add or remove a manifest that no change accounts for refuses with component_change_missing.
 */
async function proposedComponentChanges(resolved: any, slices: any, scope: string, planned: Set<string>, effects: any) {
  const { applyComponentChanges, missingComponentChanges, parseComponentChanges } = await import("./component-changes.mjs");
  const designOf = (slug: string) => readArtifactText(resolved.root, `${sliceFolder(resolved.directory, slices, slug)}/slice.md`).catch((error) => { if (resolved.store && error?.name === "ArtifactError") throw error; return null; });
  let stated;
  try { stated = parseComponentChanges(await designOf(scope) ?? ""); }
  catch (error) {
    if (error?.code === "component_changes_invalid") throw fail("component_changes_invalid", `The design proposal of ${scope} was not recorded: ${error.message}`, { line: error.line });
    throw error;
  }
  const unplanned = stated.find((item) => !planned.has(item.slice));
  if (unplanned) throw fail("component_changes_invalid", `The design proposal of ${scope} was not recorded: the Component changes line ${JSON.stringify(unplanned.line)} names ${unplanned.slice}, which the proposal does not plan.`, { line: unplanned.line });
  const base = await declarationOf(resolved, effects);
  const plan = [];
  for (const slug of planned) {
    const text = await designOf(slug);
    plan.push({ slug, changes: text === null ? [] : plannedChanges(text).changes });
  }
  const missing = missingComponentChanges({ slices: plan, changes: stated }, base.declaration);
  if (missing.length) {
    const named = missing.map((item) => `${item.slice} ${item.change === "add" ? "adds" : "removes"} ${item.path}`).join("; ");
    throw fail("component_change_missing", `The design proposal of ${scope} was not recorded: ${named}, which adds or removes a component that its slice.md does not state. Add a ## Component changes item for each, such as - add \`<name>\` \`<folder>\` for \`<slice>\`: <reason>.`, { missing });
  }
  if (!stated.length) return { changes: [], components: effects.components };
  const applied = changesApplied(applyComponentChanges, base.declaration, stated);
  return { changes: applied.changes, components: Promise.resolve({ config: base.config, declaration: applied.declaration }) };
}

// A started slice's component changes go into the checkout's .prism/workflow.yaml; a Markdown configuration refuses the start with conversion_required before anything is written.
async function writeStartedChanges(resolved: any, slug: string, changes: any[], effects: any) {
  const { loadWorkflowConfig } = await import("./workflow-config.mjs");
  const { config } = await loadWorkflowConfig(resolved.root);
  if (config.format === "markdown") throw fail("conversion_required", `The slice ${slug} changes the components, which Prism writes into .prism/workflow.yaml when it starts, and the configuration is .prism/workflow.md, which Prism does not edit. Convert it with update_project_settings { op: "convert" }, then start the slice again.`, { slice: slug });
  if (effects.dryRun) return;
  const { writeComponentChanges } = await import("./settings-writes.mjs");
  try { await writeComponentChanges(resolved.root, slug, changes); }
  catch (error) {
    if (typeof error?.code === "string") throw fail(error.code, error.message, { slice: slug, ...(error.data ?? {}) });
    throw error;
  }
}

// Prism's own files belong to no component: .prism, the plans folder, and the roadmap record and projection.
function prismOwned(config: any, file: string) {
  const within = (folder: string) => folder !== null && folder !== "" && (file === folder || file.startsWith(`${folder}/`));
  const roadmap = roadmapPaths(config);
  return within(".prism") || within(config.paths.plans) || (roadmap !== null && (file === roadmap.record || file === roadmap.projection));
}

function checkBoundary({ component, declaration, config }: { component: any; declaration: any; config: any }, slug: string, files: string[]) {
  const crossing = [...new Set(files.map((file: string) => file.replace(/\/$/, "")))].filter((file) => !prismOwned(config, file) && componentOf(declaration, file) !== component && !underSharedPath(declaration, file)).sort();
  if (crossing.length) throw fail("component_boundary", `The design of ${slug} was not accepted: its planned changes and frozen tests leave its component ${component.identity} at ${crossing.join(", ")}. Keep each slice inside one component or under a shared path.`, { slice: slug, component: component.identity, paths: crossing });
}

// Design starts only on a ready work item, so creating an initiative record, or claiming a slice for design, is refused while its roadmap entry is emerging;
// an initiative without a roadmap entry is no work item and is not refused. The answer is read once per update.
async function refuseEmerging(resolved: any, effects: any) {
  const { emergingRefusal } = await import("./work-items.mjs");
  effects.emerging ??= emergingRefusal(resolved.root, resolved.initiative);
  const refusal = await effects.emerging;
  if (refusal) throw fail("item_emerging", refusal.message, { item: refusal.item, unmet: refusal.unmet });
}

// A link in a design's Markdown as the project path it names, or null for a link with a scheme, a root path, or one that climbs above the project.
function linkedPath(folder: string, href: string) {
  const bare = href.split("#")[0].split("?")[0];
  if (!bare) return null;
  let decoded = bare;
  try { decoded = decodeURIComponent(bare); } catch {}
  const normalized = path.posix.normalize(path.posix.join(folder, decoded));
  return normalized === "." || normalized === ".." || normalized.startsWith("../") ? null : normalized;
}

/**
 * Refuse with adr_draft a design whose slice.md, or the slice.md of a scope that contains it, links an ADR whose status is Draft,
 * since design decides each Draft ADR before it proposes; adrs lists { path, scope } per Draft copy of each linked ADR.
 */
async function refuseDraftAdrs(resolved: any, slices: any, slugs: string[]) {
  const folder = resolved.config.paths?.adrs ?? null;
  if (folder === null) return;
  const designs = new Set<string>();
  for (const slugValue of slugs) {
    for (let key = slugValue, depth = 0; key !== null && key !== undefined && Object.hasOwn(slices, key) && depth < 1000; key = slices[key]?.parent, depth += 1) designs.add(`${sliceFolder(resolved.directory, slices, key)}/slice.md`);
  }
  const linked = new Set<string>();
  const { markdownLinks } = await import("../review/artifact-links.mjs");
  for (const design of designs) {
    const text = await readArtifactText(resolved.root, design).catch(() => null);
    if (text === null) continue;
    for (const { href } of markdownLinks(text)) {
      const file = linkedPath(path.posix.dirname(design), href);
      if (file !== null && file.startsWith(`${folder}/`) && file.endsWith(".md")) linked.add(file);
    }
  }
  if (!linked.size) return;
  const { citationContext } = await import("./work-items.mjs");
  const context = citationContext(resolved.root, resolved.config, []);
  const drafts = [];
  for (const file of linked) for (const copy of await context.copies(file)) if (copy.status === "Draft") drafts.push({ path: file, scope: copy.scope });
  if (!drafts.length) return;
  const named = [...new Set(drafts.map((adr) => adr.path))].join(", ");
  throw fail("adr_draft", `The design links the Draft ADR${drafts.length === 1 ? "" : "s"} ${named}, so it was not recorded: decide each with update_artifact decide, choosing one of its options, then propose again; nothing changed.`, { adrs: drafts });
}

async function applyOperation(resolved: any, record: any, operation: any, effects: any) {
  const slices = record.slices;
  const requireSlice = (slugValue: any) => {
    if (!Object.hasOwn(slices, slugValue)) throw fail("validation_failed", `The slice ${slugValue} does not exist.`);
    return slices[slugValue];
  };
  if (operation.op === "create" || operation.op === "import_map") {
    if (Object.keys(slices).length) throw fail("validation_failed", `${operation.op} requires a new initiative record.`);
  }
  switch (operation.op) {
    case "create":
      await refuseEmerging(resolved, effects);
      await checkPlanFolders(resolved, slices, null, { names: [operation.slug] });
      slices[operation.slug] = { title: operation.title, ...(operation.outcome ? { outcome: operation.outcome } : {}), status: "not-started", parent: null, requirements: normalizeRequirements(resolved, operation.requirements), dependencies: [] };
      break;
    case "import_map": {
      // With a store, a legacy map under the configured plans folder is read from the store, like every plan file.
      const stored = resolved.store && await inArtifactStore(resolved.root, operation.path);
      const source = stored ? await readArtifactText(resolved.root, operation.path) : await readFile((await resolveProjectFile(resolved.root, operation.path, false, path.posix.basename(operation.path))).target, "utf8");
      if (source === null) throw fail("validation_failed", `The map ${operation.path} does not exist in the record store.`);
      const imported = parseLegacyMap(source);
      if (imported.id !== resolved.initiative) throw fail("validation_failed", `The map names initiative ${imported.id}, not ${resolved.initiative}.`);
      await checkPlanFolders(resolved, {}, null, { names: Object.keys(imported.slices) });
      for (const key of Object.keys(imported.slices)) if (imported.slices[key]?.parent !== null) await checkPlanFolders(resolved, imported.slices, key, { initiative: false });
      for (const [key, slice] of Object.entries<any>(imported.slices)) {
        const outcome = await sliceOutcome(resolved, imported.slices, key);
        slices[key] = { ...slice, ...(outcome ? { outcome } : {}) };
      }
      break;
    }
    case "split": {
      const parent = requireSlice(operation.parent);
      // A design proposal may add parts to a slice that is already split, even beside done parts, such as for newly approved requirements.
      const adding = parent.status === "split";
      if (adding && effects.proposal === undefined) throw fail("validation_failed", `The slice ${operation.parent} is already split; add parts to it through the propose_design of a scope that contains it.`);
      if (parent.status === "done") throw fail("validation_failed", "A done slice cannot split.");
      if (parent.fixes) throw fail("validation_failed", `The fix slice ${operation.parent} cannot split; design another fix slice for the defects it leaves.`);
      for (const child of operation.children) {
        if (Object.hasOwn(slices, child.slug)) throw fail("validation_failed", `The slice slug ${child.slug} is already used in this initiative.`);
        const siblings = operation.children.filter((other: any) => other !== child).map((other: any) => `${resolved.directory}/${other.slug}`);
        await checkPlanFolders(resolved, slices, child.slug, { siblings });
      }
      for (const child of operation.children) {
        slices[child.slug] = { title: child.title, ...(child.outcome ? { outcome: child.outcome } : {}), status: "not-started", parent: operation.parent, requirements: normalizeRequirements(resolved, child.requirements), dependencies: [] };
      }
      // A split whose every part takes its design in the same update is a contract's slice plan; any other split needs evidence.
      // A slice already split keeps its kind of split: a slice plan takes only parts designed in the same update, and a split into parts takes parts without new evidence.
      const designed = operation.children.every((child: any) => effects.accepted.has(child.slug));
      if (adding && !parent.splitEvidence && !designed) throw fail("validation_failed", `The slice ${operation.parent} is a slice plan, so each part added to it takes accept_design in the same proposal.`);
      const evidence = designed || adding ? null : await splitEvidence(resolved, slices, operation, effects);
      parent.status = "split";
      delete parent.design;
      delete parent.component;
      if (evidence) parent.splitEvidence = evidence;
      break;
    }
    case "set_status": {
      const slice = requireSlice(operation.slug);
      if (slice.status === "split") throw fail("validation_failed", "A split parent keeps the split status permanently.");
      // A done slice keeps the evidence of its passing verification, so a defect in it is fixed as new work.
      if (slice.status === "done" && operation.status !== "done") throw fail("slice_done", `The slice ${operation.slug} is done and stays done; report a defect with report_defect and design a fix as new work.`, { slice: operation.slug });
      // A slice starts only after every slice it depends on, directly or through an ancestor, is done.
      if (operation.status === "in-progress" && slice.status === "not-started") {
        const analysis = analyzeInitiative(slices);
        const waiting = (analysis.effectiveDependencies[operation.slug] ?? []).filter((target) => !analysis.complete[target]);
        if (waiting.length) throw fail("dependencies_incomplete", `The slice ${operation.slug} cannot start before the slices it depends on are done: ${waiting.join(", ")}.`, { slice: operation.slug, waiting });
      }
      // A slice whose command waits for the person's confirmation does not start, so it never verifies with a command nobody settled.
      if (operation.status === "in-progress" && slice.status === "not-started" && slice.component && slice.design) {
        const command = await sliceCommandParts(resolved, slice.component, effects);
        const refused = command ? await command.commands.startRefusal(resolved.root, resolved.initiative, operation.slug, command.declaration, command.component) : null;
        if (refused) throw fail("test_command_unsettled", `The slice ${operation.slug} cannot start while its component's test command waits for the person's answer to the gate ${refused.gate}. Wait for that gate, then start the slice.`, { slice: operation.slug, gate: refused.gate });
        if (!effects.dryRun) effects.commandStarts.push(operation.slug);
      }
      // Starting a slice claims it, and a slice that leaves in-progress ends its claim.
      if (operation.status === "in-progress") takeClaim(record, operation.slug, "implementation", effects, operation);
      else endClaim(operation.slug, effects);
      if (operation.status === "in-progress" && slice.design?.staged) {
        // Tests staged earlier in the same update are still in the work tree, so only earlier updates' tests need installing.
        if (!effects.staged.some((item: any) => item.slice === operation.slug) && !effects.dryRun) effects.installed.push(...await installFrozenTests(resolved.root, resolved.initiative, operation.slug, slice.design.frozenTests));
        delete slice.design.staged;
        // A design accepted before change maps were retired may hold the baseline that its change map compared with; a new start drops it.
        delete slice.design.baselineId;
      }
      // A slice that records a component keeps the project's content at its start, with its frozen tests in place, so verification can find the changes that leave the component.
      // A slice restarted after a block, or already in progress, keeps the content it started from, and a work tree that Git cannot hash records none.
      // The content stays under this checkout's local ref once the record is written, so git gc keeps it.
      // A slice that adds, removes, or renames a component writes the change into the checkout's configuration when it starts, uncommitted, so its commits carry it.
      if (operation.status === "in-progress" && slice.status !== "in-progress" && slice.componentChanges?.length) await writeStartedChanges(resolved, operation.slug, slice.componentChanges, effects);
      if (operation.status === "in-progress" && slice.status !== "in-progress" && slice.component && slice.design && !slice.design.startTree && !effects.dryRun) {
        const start = await startContent(resolved.root, slice.component);
        if (start) {
          Object.assign(slice.design, start);
          effects.refs.push({ slice: operation.slug, start: start.startTree });
        }
      }
      // A slice back at not-started drops its start content and its refs, so starting it again records new start content.
      if (operation.status === "not-started" && (slice.design?.startTree || STARTED.has(slice.status))) {
        if (slice.design) for (const key of START_FIELDS) delete slice.design[key];
        if (!effects.dryRun) effects.refs.push({ slice: operation.slug, drop: true });
      }
      // A started slice that returns to not-started stages its frozen tests again, so other slices' verification never runs them,
      // unless another slice shares a test file, which staging would take from that slice too.
      if (operation.status === "not-started" && STARTED.has(slice.status) && slice.design && !slice.design.staged && !claimedTests(slices, operation.slug, slice.design.frozenTests, true).length) {
        if (!effects.dryRun) effects.staged.push(await restageFrozenTests(resolved.root, resolved.initiative, operation.slug, slice.design.frozenTests));
        slice.design.staged = true;
        delete slice.design.baselineId;
      }
      if (operation.status === "done" && slice.status !== "done") {
        const gate = await completionGate(resolved, operation.slug);
        if (!gate.ready) {
          const reasons = (gate.problems ?? []).map((problem: any) => problem.message).filter(Boolean).join(" ");
          throw fail("gate_blocked", `The slice ${operation.slug} has no passing completion gate in its review.${reasons ? ` ${reasons}` : ""}`, { slice: operation.slug, problems: gate.problems });
        }
      }
      slice.status = operation.status;
      break;
    }
    case "set_dependencies":
      requireSlice(operation.slug).dependencies = [...operation.dependencies];
      break;
    case "update_slice": {
      const slice = requireSlice(operation.slug);
      if (operation.title !== undefined) slice.title = operation.title;
      if (operation.outcome !== undefined) slice.outcome = operation.outcome;
      break;
    }
    case "set_requirements": {
      // Newly approved requirements reach planned work through a design proposal, which may reassign them among the slices that have not started.
      const slice = requireSlice(operation.slug);
      if (effects.proposal === undefined) throw fail("validation_failed", "set_requirements stands only inside a propose_design.");
      if (slice.status === "done" || STARTED.has(slice.status)) throw fail("validation_failed", `The slice ${operation.slug} is ${slice.status}, so it keeps the requirements it was ${slice.status === "done" ? "verified" : "started"} against.`);
      if (slice.fixes) throw fail("validation_failed", `The fix slice ${operation.slug} keeps the requirements of the defects it fixes.`);
      slice.requirements = normalizeRequirements(resolved, operation.requirements);
      break;
    }
    case "accept_design": {
      const slice = requireSlice(operation.slug);
      if (slice.status === "split") throw fail("validation_failed", "A split slice is designed through its children.");
      if (slice.status === "done") throw fail("validation_failed", "A done slice cannot take a new design.");
      checkFrozenTestPaths(resolved, operation.slug, operation.frozenTests);
      await checkPlanFolders(resolved, slices, operation.slug);
      await refuseDraftAdrs(resolved, slices, [operation.slug]);
      const component = await designComponent(resolved, operation, effects);
      const review = await reviewPolicy(resolved, effects) === "all" ? "required" : operation.review;
      const frozenTests = await digestFrozenTests(resolved.root, operation.frozenTests);
      const staging = !STARTED.has(slice.status);
      const claimed = claimedTests(slices, operation.slug, frozenTests, staging);
      if (claimed.length) throw fail("validation_failed", `${claimed.join(", ")} already belongs to another slice${staging ? "" : " that is not done"}; give each slice its own test files.`);
      // A slice's views sit in its folder and each contract's views, its overview among them, in the folder of the slice that owns the contract; each folder is checked once per update.
      const folders = [];
      for (let key = operation.slug; key !== null && key !== undefined; key = slices[key]?.parent) folders.push(sliceFolder(resolved.directory, slices, key));
      const views = [];
      const checked = new Map();
      for (const folder of new Set(folders.filter((item) => !effects.checkedFolders.has(item)))) {
        effects.checkedFolders.add(folder);
        checked.set(folder, effects.viewCache.get(folder) ?? await checkFolderViews(resolved.root, folder, await viewScope(resolved)));
        views.push(...checked.get(folder));
      }
      const problems = viewProblems(views);
      if (problems.length) throw fail("view_problems", `The design of ${operation.slug} was not accepted: ${problems.join(" ")}`, { problems });
      // A dense view of the slice's own folder suggests a slice too large to stay whole, so the design says why it stays whole; an ancestor's views are not the slice's.
      const ownFolder = folders[0];
      const ownViews = listedViews(checked.get(ownFolder) ?? effects.viewCache.get(ownFolder) ?? await checkFolderViews(resolved.root, ownFolder, await viewScope(resolved)))
        .map((view) => ({ ...view, dense: isDense(view.kind!, view) }))
        .sort((left, right) => left.path.localeCompare(right.path));
      const dense = ownViews.filter((view) => view.dense);
      if (dense.length) {
        const ownDesign = await readArtifactText(resolved.root, `${ownFolder}/slice.md`).catch(() => null);
        const assessed = readSplitAssessment(ownDesign ?? "", ownFolder);
        const unassessed = dense.filter((view) => !assessed.has(view.path));
        if (unassessed.length) {
          const named = unassessed.map((view) => `${view.path} shows ${denseCounts(view.kind!, view).join(" and ")}.`).join(" ");
          throw fail("split_assessment_missing", `The design of ${operation.slug} was not accepted: ${named} A view this dense suggests the slice may be too large to stay whole, so ${ownFolder}/slice.md either splits the slice or says why it stays whole in a ## Split assessment item \`<file>\`: <why the slice stays whole> for each such view.`, { slice: operation.slug, views: unassessed.map(({ path: file, kind, elements, relations }) => ({ path: file, kind, elements, relations })) });
        }
      }
      // The person reads Changes as the plan, so a line Prism cannot read is refused here, while design can still fix it.
      const designFile = (slug: string) => `${sliceFolder(resolved.directory, slices, slug)}/slice.md`;
      const designOf = (slug: string) => readArtifactText(resolved.root, designFile(slug)).catch((error) => { if (resolved.store && error?.name === "ArtifactError") throw error; return null; });
      const designText = await designOf(operation.slug);
      // With a store a design lives only there, so a copy that only the checkout holds is refused rather than read or silently ignored.
      if (designText === null && resolved.store && await readFile(path.join(resolved.root, designFile(operation.slug))).then(() => true, () => false)) {
        throw fail("artifact_not_found", `The design of ${operation.slug} was not accepted: the record store holds no ${designFile(operation.slug)}, while the checkout holds a file at that path, which Prism does not read in a project with a record store. Write the design with update_artifact, then accept it again.`, { slice: operation.slug, path: designFile(operation.slug) });
      }
      // A slice of a split scope cites the Contract of the nearest ancestor design that has one.
      let contractText = designText;
      for (let parent = slices[operation.slug]?.parent, seen = new Set([operation.slug]); designText !== null && !contractClauses(contractText ?? "").length && parent && !seen.has(parent); parent = slices[parent]?.parent) {
        seen.add(parent);
        contractText = await designOf(parent);
      }
      const planned = designText === null ? { changes: [], problems: [] } : plannedChanges(designText, contractText ?? designText);
      const changeProblems = planned.problems;
      if (changeProblems.length) throw fail("validation_failed", `The design of ${operation.slug} was not accepted: ${changeProblems.join(" ")}`, { problems: changeProblems });
      checkBoundary(component, operation.slug, [...planned.changes.map((change) => change.path), ...frozenTests.map((test) => test.path)]);
      effects.views.push(...views);
      const acceptedAt = new Date().toISOString();
      // A new design answers the contract defects reported against the old one, and names the slice's component anew.
      delete slice.contractDefects;
      slice.component = component.component.identity;
      effects.commandSlices.push(operation.slug);
      if (effects.dryRun) {
        slice.design = { acceptedAt, frozenTests, review, views: ownViews, ...(staging ? { staged: true } : {}) };
        break;
      }
      effects.staged = effects.staged.filter((item: any) => item.slice !== operation.slug);
      if (!staging) {
        // A new design of a started slice keeps the content the slice started from, so the changes made before the revision still count.
        slice.design = { acceptedAt, frozenTests, review, views: ownViews, ...startOf(slice.design) };
      } else {
        effects.staged.push(await stageFrozenTests(resolved.root, operation.slug, frozenTests));
        slice.design = { acceptedAt, frozenTests, review, views: ownViews, staged: true };
      }
      break;
    }
    case "restore_tests": {
      // A design revision needs the staged tests of the slices it revises in the work tree; accepting each design again stages them again.
      requireSlice(operation.slug);
      const leaves = Object.keys(slices).filter((key) => {
        for (let current = key; current !== null && current !== undefined; current = slices[current]?.parent) if (current === operation.slug) return true;
        return false;
      }).filter((key) => slices[key].design?.staged);
      if (!effects.dryRun) for (const key of leaves) effects.installed.push(...await installFrozenTests(resolved.root, resolved.initiative, key, slices[key].design.frozenTests));
      break;
    }
    case "report_contract_defects": {
      // An implementer that finds the contract wrong stops, and the slice waits for design with the defects on its record.
      const slice = requireSlice(operation.slug);
      if (!STARTED.has(slice.status) || !slice.design) throw fail("validation_failed", `Contract defects are reported for a started slice with an accepted design, and ${operation.slug} is ${slice.status}.`);
      const reportedAt = new Date().toISOString();
      slice.contractDefects = operation.defects.map((item: any) => ({ clause: item.clause, reason: item.reason, reportedAt }));
      slice.status = "blocked";
      endClaim(operation.slug, effects);
      break;
    }
    case "claim": {
      // Design claims its scope before it starts, and the claim ends when its proposal is accepted; a slice in progress is claimed for implementation,
      // so an agent whose claim lapsed takes the slice back unless another agent took it meanwhile.
      const slice = requireSlice(operation.slug);
      const activity = slice.status === "in-progress" ? "implementation" : "design";
      if (activity === "design") await refuseEmerging(resolved, effects);
      takeClaim(record, operation.slug, activity, effects, operation);
      break;
    }
    case "release_claim": {
      // Anyone may end a claim, such as one whose holder stopped working, and the history keeps who released whose claim.
      requireSlice(operation.slug);
      const claims = effects.claims;
      if (claims.mode !== "plan") break;
      const claim = claims.files.get(operation.slug);
      if (!claim) throw fail("validation_failed", `The slice ${operation.slug} holds no claim.`);
      claims.released.push(claimView(claim));
      claims.releasedSlugs.add(operation.slug);
      effects.notes.set(operation, { released: { holder: claim.holder, label: claim.label, activity: claim.activity, expiresAt: claim.expiresAt }, releasedBy: { holder: claims.holder, label: claims.label } });
      claims.files.delete(operation.slug);
      break;
    }
    case "propose_design": {
      // Design proposes its result itself, so Prism's refusals reach the designer while it can still fix them;
      // the proposal is checked on a copy of the record and waits for the orchestrator to accept it after the design gate.
      const scope = requireSlice(operation.slug);
      if (scope.status === "done") checkFixProposal(operation);
      await refuseDraftAdrs(resolved, slices, [operation.slug]);
      await checkPlanFolders(resolved, slices, operation.slug);
      const outside = proposalOutside(slices, operation.slug, operation.operations);
      if (outside.length) throw fail("validation_failed", `A design proposal changes only its scope ${operation.slug} and the slices inside it, not ${outside.join(", ")}.`);
      const trial = { slices: Object.assign(Object.create(null), structuredClone(slices)) };
      const accepted = new Set(operation.operations.filter((item: any) => item.op === "accept_design").map((item: any) => item.slug));
      await checkOverview(resolved, slices, operation);
      // The scope's stated component changes are read before the component boundary check, and its designs are accepted against the components they leave.
      const changed = await proposedComponentChanges(resolved, slices, operation.slug, accepted as Set<string>, effects);
      const trialEffects = { staged: [], installed: [], refs: [], views: [], checkedFolders: new Set(), viewCache: effects.viewCache, accepted, applied: [], dryRun: true, components: changed.components, proposal: operation.slug, commandSlices: [] as string[], commandStarts: [] as string[] };
      for (const inner of operation.operations) await applyOperation(resolved, trial, inner, trialEffects);
      effects.components ??= trialEffects.components;
      await settleRequirements(resolved, slices, trial.slices, operation.slug, accepted as Set<string>);
      // The proposal lists the planned slices whose command is not settled yet, from the components the trial recorded for them.
      effects.proposedCommands.push(...trialEffects.commandSlices.map((key) => ({ slice: key, component: trial.slices[key]?.component })));
      try {
        analyzeInitiative(trial.slices);
      } catch (error) {
        throw fail("invalid_initiative", `The design proposal of ${operation.slug} was not recorded: ${error.message}${coverageHint(error, true)}`, { errors: [error.message], ...coverageData(error) });
      }
      await checkContractBudget(resolved, trial.slices, operation.operations);
      record.proposals[operation.slug] = { operations: structuredClone(operation.operations), ...(changed.changes.length ? { componentChanges: changed.changes } : {}), proposedAt: new Date().toISOString(), ...(effects.actor ? { actor: effects.actor } : {}) };
      effects.views.push(...trialEffects.views);
      break;
    }
    case "accept_proposal": {
      const proposal = record.proposals[operation.slug];
      if (!proposal) throw fail("validation_failed", `The scope ${operation.slug} has no pending design proposal.`);
      await refuseDraftAdrs(resolved, slices, [operation.slug]);
      const required = new Set(operation.reviewRequired);
      // The review setting at acceptance decides which marks count: all marks every design, recommended adds design's own recommendation.
      const policy = await reviewPolicy(resolved, effects);
      const marked = (inner: any) => policy === "all" || required.has(inner.slug) || (policy === "recommended" && inner.review === "required");
      const replay = proposal.operations.map((inner: any) => inner.op === "accept_design" ? { ...inner, review: marked(inner) ? "required" : "none" } : inner);
      const unmarked = [...required].filter((key) => !replay.some((inner: any) => inner.op === "accept_design" && inner.slug === key));
      if (unmarked.length) throw fail("validation_failed", `${unmarked.join(", ")} takes no design in this proposal, so it cannot be marked for review.`);
      for (const inner of replay) if (inner.op === "accept_design") effects.accepted.add(inner.slug);
      effects.gate = operation.gate;
      effects.proposal = operation.slug;
      // The proposal's designs are accepted against the components as its changes leave them, and each planned slice records the changes it makes.
      const componentChanges = proposal.componentChanges ?? [];
      if (componentChanges.length) {
        const base = await declarationOf(resolved, effects);
        const { applyComponentChanges } = await import("./component-changes.mjs");
        effects.components = Promise.resolve({ config: base.config, declaration: changesApplied(applyComponentChanges, base.declaration, componentChanges).declaration });
      }
      const before = structuredClone(slices);
      for (const inner of replay) {
        await applyOperation(resolved, record, inner, effects);
        effects.applied.push(inner);
      }
      await settleRequirements(resolved, before, slices, operation.slug, new Set(replay.filter((inner: any) => inner.op === "accept_design").map((inner: any) => inner.slug)));
      for (const inner of replay.filter((item: any) => item.op === "accept_design")) {
        const own = componentChanges.filter((item: any) => item.slice === inner.slug);
        if (own.length) slices[inner.slug].componentChanges = own; else delete slices[inner.slug].componentChanges;
      }
      delete effects.proposal;
      delete record.proposals[operation.slug];
      // The accepted design of a scope replaces the pending proposals of the slices inside it, which it designed again.
      const replaced = Object.keys(record.proposals).filter((key) => key !== operation.slug && Object.hasOwn(slices, key) && ancestorsOf(slices, key).includes(operation.slug)).sort();
      for (const key of replaced) delete record.proposals[key];
      if (replaced.length) effects.notes.set(operation, { ...effects.notes.get(operation), replacedProposals: replaced });
      if (effects.claims?.files.get(operation.slug)?.activity === "design") endClaim(operation.slug, effects);
      break;
    }
    case "report_defect": {
      // A defect found in done work is recorded on the done slice, which keeps its status, design, frozen tests, runs, and review.
      const slice = requireSlice(operation.slug);
      if (slice.status !== "done") throw fail("validation_failed", `A defect is reported on a done slice, and ${operation.slug} is ${slice.status}, so its work is fixed in place.`);
      const defects = slice.defects ?? [];
      const highest = defects.reduce((max: any, item: any) => Math.max(max, Number(DEFECT_ID.test(item?.id ?? "") ? item.id.slice(1) : 0)), 0);
      slice.defects = [...defects, { id: `d${highest + 1}`, requirements: normalizeRequirements(resolved, operation.requirements), summary: operation.summary, reportedAt: new Date().toISOString() }];
      break;
    }
    case "add_fix": {
      // A fix to done work is a new slice below the done slice, added only through that scope's design proposal.
      if (effects.proposal !== operation.slug) throw fail("validation_failed", "add_fix stands only inside the propose_design of the done scope that it names.");
      const fixed = requireSlice(operation.slug);
      if (fixed.status !== "done") throw fail("validation_failed", `add_fix fixes a done slice, and ${operation.slug} is ${fixed.status}.`);
      const fix = operation.fix;
      if (Object.hasOwn(slices, fix.slug)) throw fail("validation_failed", `The slice slug ${fix.slug} is already used in this initiative.`);
      await checkPlanFolders(resolved, slices, fix.slug);
      if (new Set(operation.defects).size !== operation.defects.length) throw fail("validation_failed", "add_fix names each defect once.");
      const held = new Set((fixed.defects ?? []).map((item: any) => item.id));
      const unknown = operation.defects.filter((id: string) => !held.has(id));
      if (unknown.length) throw fail("validation_failed", `The slice ${operation.slug} holds no defect ${unknown.join(", ")}; report it with report_defect first.`);
      const named = operation.defects.filter((id: string) => Object.values<any>(slices).some((other) => other.fixes?.slice === operation.slug && other.fixes.defects.includes(id)));
      if (named.length) throw fail("validation_failed", `Another fix slice of ${operation.slug} already fixes ${named.join(", ")}.`);
      slices[fix.slug] = { title: fix.title, outcome: fix.outcome, status: "not-started", parent: operation.slug, fixes: { slice: operation.slug, defects: [...operation.defects] }, requirements: normalizeRequirements(resolved, fix.requirements), dependencies: [] };
      break;
    }
    case "regenerate_markdown":
      break;
    case "remove_records":
      throw fail("validation_failed", "remove_records must be the only operation of its update.");
    default:
      throw fail("validation_failed", `Unsupported operation ${operation.op}.`);
  }
}

// The slugs above a slice, nearest first.
function ancestorsOf(slices: any, slugValue: string) {
  const found: string[] = [];
  for (let current = slices[slugValue]?.parent, depth = 0; current !== null && current !== undefined && Object.hasOwn(slices, current) && depth < 1000; current = slices[current].parent, depth += 1) found.push(current);
  return found;
}

// A coverage refusal says how to close the gap, because a slice's requirements change only through set_requirements inside a design proposal.
const coverageData = (error: any) => (error instanceof InitiativeGraphError && error.coverage ? { coverage: error.coverage } : {});

function coverageHint(error: any, inProposal: boolean) {
  const gap: CoverageGap | undefined = error instanceof InitiativeGraphError ? error.coverage : undefined;
  if (!gap) return "";
  if (!inProposal) return gap.unlisted.length ? `. A planned slice takes newly approved requirements only through set_requirements inside a propose_design on its scope.` : ".";
  const hints = [
    ...(gap.unlisted.length ? [`to add newly approved requirements, put set_requirements { slug: "${gap.slug}", requirements } in this propose_design before the split, listing every requirement ${gap.slug} keeps and gains`] : []),
    ...(gap.untaken.length ? [`give each requirement ${gap.slug} lists to one of its parts, or leave it out with set_requirements`] : [])
  ];
  return `. ${hints.join("; and ").replace(/^./, (first) => first.toUpperCase())}.`;
}

const sameSet = (left: string[], right: string[]) => left.length === right.length && left.every((item) => right.includes(item));

/**
 * After a design proposal's operations, each split slice above its scope takes the requirements its parts cover, so the root follows a scope whose requirements changed.
 * A slice whose requirements changed and that keeps an accepted design takes accept_design again in the same proposal, and with a roadmap entry for the initiative,
 * each requirement the root gains is one the entry holds and each one it drops is one the entry no longer holds.
 */
async function settleRequirements(resolved: any, before: any, after: any, scope: string, accepted: Set<string>) {
  for (const key of ancestorsOf(after, scope)) {
    const parts = Object.keys(after).filter((other) => after[other].parent === key && !after[other].fixes);
    const covered = [...new Set(parts.flatMap((other) => after[other].requirements))];
    if (sameSet(after[key].requirements, covered)) continue;
    after[key].requirements = [...after[key].requirements.filter((reference: string) => covered.includes(reference)), ...covered.filter((reference) => !after[key].requirements.includes(reference)).sort()];
  }
  const redesign = Object.keys(after).filter((key) => Object.hasOwn(before, key) && before[key].design && after[key].status !== "split" && !accepted.has(key) && !sameSet(before[key].requirements, after[key].requirements)).sort();
  if (redesign.length) throw fail("validation_failed", `The requirements of ${redesign.join(", ")} change, so the proposal of ${scope} takes accept_design for ${redesign.length === 1 ? "it" : "each"} again.`, { slices: redesign });
  const root = Object.keys(after).find((key) => after[key].parent === null);
  if (root === undefined || !Object.hasOwn(before, root)) return;
  const gained = after[root].requirements.filter((reference: string) => !before[root].requirements.includes(reference));
  const dropped = before[root].requirements.filter((reference: string) => !after[root].requirements.includes(reference));
  if (!gained.length && !dropped.length) return;
  const { readRoadmapRecord } = await import("./roadmap.mjs");
  const roadmap = await readRoadmapRecord(resolved.root).catch(() => null);
  const entry = roadmap?.valid ? (roadmap.record?.initiatives ?? []).find((item: any) => item.id === resolved.initiative) : undefined;
  if (!entry) return;
  const held = new Set((entry.requirements ?? []).map((reference: string) => normalizeRequirementReference(resolved.requirementsDirectory, reference).reference ?? reference));
  const missing = gained.filter((reference: string) => !held.has(reference));
  const kept = dropped.filter((reference: string) => held.has(reference));
  if (!missing.length && !kept.length) return;
  const reasons = [
    ...(missing.length ? [`its roadmap entry does not hold ${missing.join(", ")}, so add ${missing.length === 1 ? "it" : "them"} to the entry with update_roadmap update_initiative first`] : []),
    ...(kept.length ? [`its roadmap entry still holds ${kept.join(", ")}, so remove ${kept.length === 1 ? "it" : "them"} from the entry first or keep ${kept.length === 1 ? "it" : "them"} assigned`] : [])
  ];
  throw fail("roadmap_requirements", `The design proposal of ${scope} changes the requirements of ${resolved.initiative}, but ${reasons.join("; and ")}.`, { gained: missing, dropped: kept });
}

// A done scope takes one fix as its design: one add_fix naming the scope, the fix slice's dependencies and title or outcome, and the fix slice's accepted design.
function checkFixProposal(operation: any) {
  const refuse = (reason: string) => fail("validation_failed", `The design proposal of the done slice ${operation.slug} was not recorded: ${reason}`);
  const fixes = operation.operations.filter((item: any) => item.op === "add_fix");
  if (fixes.length !== 1 || fixes[0].slug !== operation.slug) throw refuse("a done slice is designed as exactly one add_fix that names it.");
  const fixSlug = fixes[0].fix.slug;
  const other = operation.operations.filter((item: any) => item.op !== "add_fix" && !(["set_dependencies", "update_slice", "accept_design"].includes(item.op) && item.slug === fixSlug));
  if (other.length) throw refuse(`it takes only set_dependencies, update_slice, and accept_design of the fix slice ${fixSlug}, not ${other.map((item: any) => `${item.op} of ${item.slug ?? item.parent}`).join(", ")}.`);
  if (operation.operations.filter((item: any) => item.op === "accept_design").length !== 1) throw refuse(`it takes exactly one accept_design of the fix slice ${fixSlug}.`);
}

// Coordination cleanup removes an initiative's records only after the roadmap keeps its superseded decision; a shipped initiative keeps them as history.
async function removeRecords(input: any) {
  const { readRoadmap } = await import("./roadmap.mjs");
  const resolved = await resolveInitiative(input.projectRoot, input.initiative);
  const current = await loadRecord(resolved);
  if (current.revision !== input.expectedRevision) {
    throw fail("revision_conflict", revisionMismatch("initiative record", input.expectedRevision, current.revision), { currentRevision: current.revision });
  }
  const roadmap = await readRoadmap(input.projectRoot);
  const decision = roadmap.loaded.record?.initiatives?.find((item: any) => item.id === input.initiative)?.decision;
  if (decision?.kind !== "superseded") throw fail("gate_blocked", `Record the superseded decision for ${input.initiative} on the roadmap before removing its records; a shipped initiative keeps its records as history.`);
  await removeInitiativeRecords(resolved.root, input.initiative);
  return { initiative: input.initiative, removed: true, decision: decision.kind };
}

// The folders whose slice.md may hold a view's governing contract end at the initiative's folder, and a staged frozen test may be an api view.
async function viewScope(resolved: any) {
  return { top: resolved.directory, initiative: resolved.initiative, plans: (await readWorkflowConfig(resolved.root)).paths?.plans ?? null };
}

/**
 * A proposal that plans more than one slice carries an overview: the scope folder's Views section declares overview.puml as a component view, and it names every planned slice's slug.
 * A one-slice plan and a split into parts need none.
 */
async function checkOverview(resolved: any, slices: any, operation: any) {
  const planned = [...new Set(operation.operations.filter((item: any) => item.op === "accept_design").map((item: any) => item.slug))];
  if (planned.length < 2) return;
  const folder = sliceFolder(resolved.directory, slices, operation.slug);
  const overview = `${folder}/overview.puml`;
  const refuse = (reason: string, details = {}) => fail("overview_missing", `The design proposal of ${operation.slug} was not recorded: it plans ${planned.length} slices, so ${reason}`, { path: overview, ...details });
  const design = await readArtifactText(resolved.root, `${folder}/slice.md`).catch(() => null) ?? "";
  const view = readViews(design, folder).views.find((item) => item.path === overview);
  if (!view) throw refuse(`the Views section of ${folder}/slice.md declares ${overview}, a component view that names every planned slice: ${planned.join(", ")}.`);
  if (view.kind !== "component") throw refuse(`${overview} must be a component view, and ${folder}/slice.md declares it as ${view.kind}.`);
  const source = await readArtifactText(resolved.root, overview).catch(() => null);
  // A missing or unreadable overview is refused by the design check with the other views.
  if (source === null || drawnKind(overview, source) !== "component" && drawnKind(overview, source) !== "deployment") return;
  const named = (slugValue: any) => new RegExp(`(?:^|[^A-Za-z0-9_-])${slugValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^A-Za-z0-9_-])`, "m").test(source.replace(/^\s*'.*$/gm, ""));
  const missing = planned.filter((slugValue) => !named(slugValue));
  if (missing.length) throw refuse(`${overview} names every planned slice by its slug, as an element name, alias, or label, and it leaves out ${missing.join(", ")}.`, { missing });
}

// Parsing views takes about a second per folder, so it runs before the record lock, which other writers wait on only briefly.
// The folders come from the record as it is now plus this update's splits; a folder the record changes under it is checked again inside the lock.
async function precheckViews(resolved: any, input: any) {
  const cache = new Map();
  if (!input.some((operation: any) => ["accept_design", "propose_design", "accept_proposal"].includes(operation.op))) return cache;
  const current = await loadRecord(resolved).catch(() => null);
  // A proposal's operations are checked when it is proposed and again when it is accepted.
  const operations = input.flatMap((operation: any) => operation.op === "propose_design" ? operation.operations : operation.op === "accept_proposal" ? current?.record?.proposals?.[operation.slug]?.operations ?? [] : [operation]);
  const accepted = operations.filter((operation: any) => operation.op === "accept_design").map((operation: any) => operation.slug);
  const parents = new Map(Object.entries<any>(current?.record?.slices ?? {}).map(([key, slice]) => [key, slice?.parent ?? null]));
  for (const operation of operations) {
    if (operation.op === "create") parents.set(operation.slug, null);
    if (operation.op === "split") for (const child of operation.children) parents.set(child.slug, operation.parent);
    if (operation.op === "add_fix") parents.set(operation.fix.slug, operation.slug);
  }
  const folders = new Set<string>();
  for (const slug of accepted) {
    for (let key = slug, depth = 0; key !== null && key !== undefined && depth < 100; key = parents.get(key), depth += 1) {
      folders.add(parents.has(key) && parents.get(key) === null ? resolved.directory : `${resolved.directory}/${key}`);
    }
  }
  const scope = await viewScope(resolved);
  for (const folder of folders) cache.set(folder, await checkFolderViews(resolved.root, folder, scope));
  return cache;
}

export async function updateInitiative(input: any) {
  validateInput(UPDATE_INITIATIVE_SCHEMA, input);
  // Work that cites an artifact breaking its format is refused before every other check, so nothing changes.
  await checkCitations(input.projectRoot, await updateCitations(input));
  // A shipped initiative's state is history, so every operation, remove_records included, is refused before the revision and claim checks.
  await refuseShipped(input.projectRoot, input.initiative);
  const result = input.operations.some(takesClaims) ? await claimingUpdate(input) : await finishUpdate(await writeInitiative(input));
  // An agent that claims a scope or starts a slice learns the settings it works under, including the ones the person set.
  if (result.removed || !input.operations.some((operation: any) => operation.op === "claim" || operation.op === "set_status")) return result;
  const state = await readCoordinationState({ projectRoot: input.projectRoot, initiative: input.initiative }).catch(() => null);
  return { ...result, settings: effectiveSettings(state?.valid ? state.state : null) };
}

/**
 * What an update cites: the requirement references that create, split, report_defect, and add_fix add, also inside propose_design,
 * the slice.md of each propose_design scope and of each slice whose design it or a standalone accept_design accepts, and each frozen test that is a .feature file.
 */
async function updateCitations(input: any) {
  const references: any[] = [];
  const documents = new Set();
  const files = new Set();
  let resolved: any = null;
  let slices = null;
  const folderOf = async (slugValue: any) => {
    resolved ??= await resolveInitiative(input.projectRoot, input.initiative);
    slices ??= (await loadRecord(resolved).catch(() => null))?.record?.slices ?? {};
    return sliceFolder(resolved.directory, slices, slugValue);
  };
  const visit = async (operation: any, inProposal: any) => {
    const requirements = operation.op === "create" || operation.op === "report_defect" ? operation.requirements
      : operation.op === "split" ? operation.children.flatMap((child: any) => child.requirements)
        : operation.op === "add_fix" ? operation.fix.requirements
          : operation.op === "set_requirements" ? operation.requirements : [];
    references.push(...requirements);
    if (operation.op === "accept_design") {
      documents.add(`${await folderOf(operation.slug)}/slice.md`);
      for (const file of operation.frozenTests) if (file.endsWith(".feature")) files.add(file);
    }
    if (operation.op === "propose_design" && !inProposal) {
      documents.add(`${await folderOf(operation.slug)}/slice.md`);
      for (const inner of operation.operations) await visit(inner, true);
    }
  };
  for (const operation of input.operations) await visit(operation, false);
  if (!references.length && !documents.size && !files.size) return {};
  const config = resolved?.config ?? await readWorkflowConfig(input.projectRoot);
  const normalized = references.map((reference) => normalizeRequirementReference(config.paths.requirements, reference).reference).filter(Boolean);
  return { references: normalized, documents: [...documents], files: [...files] };
}

// The initiative's review setting, read once per update when a design is accepted; an unset or unreadable setting keeps the marks as given.
async function reviewPolicy(resolved: any, effects: any) {
  if (effects.reviewPolicy === undefined) {
    const state = await readCoordinationState({ projectRoot: resolved.root, initiative: resolved.initiative }).catch(() => null);
    effects.reviewPolicy = effectiveSettings(state?.valid ? state.state : null).review;
  }
  return effects.reviewPolicy;
}

// An update that takes or releases a claim runs in two phases: its claim records first, confirmed with the store's remote, then the rest of the update.
const takesClaims = (operation: any) => operation.op === "claim" || operation.op === "release_claim" || (operation.op === "set_status" && operation.status === "in-progress");

// A claim records the harness that the call's checked facts name, the name the server's client gives itself, and the session's main agent model only when the call is positively that agent's.
async function claimContext(resolved: any, mode: any, label: string | null = null) {
  const { claims } = await readClaims(resolved);
  const holder = claimHolder();
  const model = mode === "plan" && callIsMainAgent() ? await readAgentModel(holder) : null;
  const harness = mode === "plan" ? await callHarness(resolved.root, resolved.initiative) : null;
  return { mode, holder, label, harness, client: claimClient(), model, session: claimSession(), now: Date.now(), files: claims, initial: new Map(claims), expired: [], released: [], releasedSlugs: new Set(), ended: new Set() };
}

// Claim records change one process at a time per initiative, so two local starts never both pass the check for overlapping claims.
async function withClaimsLock<T>(resolved: any, action: () => Promise<T>): Promise<T> {
  const folder = path.dirname((await locateRecord(resolved.root, { kind: "claim", initiative: resolved.initiative, slice: "x" })).target);
  await mkdir(path.dirname(folder), { recursive: true });
  return withArtifactLock(folder, () => withFileLock(folder, action, fail));
}

/**
 * Run an action while holding the locks under which an initiative's open work is written: its claims lock, its initiative record lock, and its coordination state lock, in that order.
 * Ship holds them while it reads open work and writes its decision, so a writer that adds a gate, a claim, or a proposal either lands before ship reads it or re-checks the decision after ship.
 * No path takes these locks while it holds the roadmap lock, so ship takes them before the roadmap lock.
 */
export async function withInitiativeWriteLocks(projectRoot: string, initiative: string, action: any) {
  if (!SLUG_PATTERN.test(initiative ?? "")) throw fail("invalid_path", "The initiative identifier must use letters, digits, hyphens, or underscores.");
  const resolved = { root: projectRoot, initiative };
  return withClaimsLock(resolved, () => withRecordLock(projectRoot, { kind: "initiative", initiative }, () => withRecordLock(projectRoot, { kind: "state", initiative }, action, fail), fail));
}

const claimKey = (resolved: any, slug: string) => ({ kind: "claim", initiative: resolved.initiative, slice: slug });

async function readClaim(resolved: any, slug: string) {
  // A claim above its bound reads as a damaged claim, which holds no claim.
  const { bytes } = await readRecord(resolved.root, claimKey(resolved, slug)).catch((error) => { if (error.tooLarge) return { bytes: null }; throw error; });
  return bytes === null ? null : parseClaim(slug, bytes).claim ?? null;
}

// Every change to a claim record holds that record's own lock, the one the store's sync takes before it replaces the file, so a merge never overwrites a claim change it did not see.
// The claims lock is always taken first and one record lock at a time, so the sync, which takes only record locks, cannot deadlock with it.
// The action gets the record's current claim and returns the claim to write, null to remove the record, or undefined to leave it.
async function changeClaim(resolved: any, slug: string, decide: any) {
  return withRecordLock(resolved.root, claimKey(resolved, slug), async () => {
    const current = await readClaim(resolved, slug);
    const next = await decide(current);
    if (next === null) await removeRecord(resolved.root, claimKey(resolved, slug));
    else if (next !== undefined) await writeRecord(resolved.root, claimKey(resolved, slug), serializeClaim(next));
    return next;
  }, fail);
}

async function prepare(input: any): Promise<any> {
  const standalone = input.operations.find((operation: any) => STANDALONE.has(operation.op));
  if (standalone && input.operations.length > 1) throw fail("validation_failed", `${standalone.op} must be the only operation of its update.`);
  await moveLegacyRecords(input.projectRoot);
  if (standalone?.op === "remove_records") return { removed: await removeRecords(input) };
  const resolved = await resolveInitiative(input.projectRoot, input.initiative, true);
  const viewCache = await precheckViews(resolved, input.operations);
  if (!resolved.projectionInStore) await conservationStore.registerCoordinationOutputs(resolved.root, [resolved.projectionPath]);
  await mkdir(path.dirname(resolved.target), { recursive: true });
  return { resolved, viewCache };
}

// An identifier whose records a file system that ignores letter case finds in another initiative's folder writes nothing there:
// with a store it is refused as that initiative's plan folder is, and otherwise as the found record's revision is.
async function checkSpelling(resolved: any, current: any) {
  if (current.spelledAs === undefined) return;
  await checkPlanFolders(resolved, {}, null);
  throw fail("revision_conflict", `The initiative ${resolved.initiative} differs only in letter case from the initiative ${current.spelledAs}, whose records this file system, which ignores letter case, finds under the same name; nothing changed. Choose another initiative identifier.`, { initiative: current.spelledAs });
}

function checkRevision(current: any, input: any) {
  if (current.revision !== input.expectedRevision) {
    throw fail(input.expectedRevision === "null" ? "invalid_revision" : "revision_conflict", revisionMismatch("initiative record", input.expectedRevision, current.revision), { currentRevision: current.revision });
  }
  if (current.exists && !current.valid) {
    throw fail("invalid_initiative", "The existing initiative record is invalid and was not changed.", { errors: current.errors });
  }
}

const workingCopy = (current: any, resolved: any) => current.record
  ? { id: current.record.id, slices: Object.assign(Object.create(null), structuredClone(current.record.slices)), proposals: Object.assign(Object.create(null), structuredClone(current.record.proposals ?? {})), history: [...current.record.history] }
  : { id: resolved.initiative, slices: Object.create(null), proposals: Object.create(null), history: [] };

// Apply every operation to a working copy and check the result as a whole: graph analysis and the contract budget.
async function applyAll(resolved: any, record: any, input: any, effects: any) {
  for (const operation of input.operations) {
    await applyOperation(resolved, record, operation, effects);
    if (!STANDALONE.has(operation.op)) effects.applied.push(operation);
  }
  await checkContractBudget(resolved, record.slices, effects.applied);
  try {
    analyzeInitiative(record.slices);
  } catch (error) {
    throw fail("invalid_initiative", `The proposed initiative record is invalid and was not written: ${error.message}${coverageHint(error, false)}`, { errors: [error.message], ...coverageData(error) });
  }
}

const newEffects = (input: any, viewCache: any, claims: any, notes: any, dryRun: any): any => ({ staged: [], installed: [], refs: [], views: [], checkedFolders: new Set(), viewCache, commandSlices: [], commandStarts: [], proposedCommands: [], accepted: new Set(input.operations.filter((operation: any) => operation.op === "accept_design").map((operation: any) => operation.slug)), applied: [], actor: input.actor, claims, notes, dryRun });

// The initiative write: revision check, record lock, validation, history, and projection; the claims it ends are noted for removal after the write.
async function writeInitiative(input: any, plan: any = null) {
  const prepared = plan?.prepared ?? await prepare(input);
  if (prepared.removed) return { removed: prepared.removed };
  const { resolved, viewCache } = prepared;
  const written = await withArtifactLock(resolved.target, () => withFileLock(resolved.target, async () => {
    // A ship that landed after the first check refuses the update too, so the record never changes after the initiative shipped.
    await refuseShipped(input.projectRoot, input.initiative);
    const current = await loadRecord(resolved);
    await checkSpelling(resolved, current);
    checkRevision(current, input);
    const record = workingCopy(current, resolved);
    const effects = newEffects(input, viewCache, await claimContext(resolved, "apply"), plan?.notes ?? new Map(), false);
    await applyAll(resolved, record, input, effects);
    const at = new Date().toISOString();
    const actor = input.actor ?? "agent";
    // Taking a claim writes no history; replacing another holder's expired claim and releasing a claim do.
    const recorded = input.operations.filter((operation: any) => operation.op !== "regenerate_markdown" && (operation.op !== "claim" || effects.notes.has(operation)));
    for (const operation of recorded) record.history.push({ actor, operation: operation.op, ...(operation.slug ? { slug: operation.slug } : operation.parent ? { slug: operation.parent } : {}), at, ...effects.notes.get(operation) });
    const contents = serialize(record);
    const changed = recorded.length > 0 && (!current.exists || contents !== current.text);
    if (changed) await writeRecord(resolved.root, { kind: "initiative", initiative: resolved.initiative }, contents);
    if (changed && resolved.store && input.operations[0]?.op === "accept_proposal") await acceptPlanVersions(resolved, record, effects.accepted, at);
    // Staged tests leave the work tree only after the initiative record is written, and only for slices still staged at the end of the update.
    const withdrawn = [];
    for (const staged of effects.staged) if (record.slices[staged.slice]?.design?.staged) withdrawn.push(...await withdrawFrozenTests(resolved.root, resolved.initiative, staged));
    // The slices' local refs follow the written record, in the order the update set and dropped them.
    if (changed && effects.refs.length) {
      const { dropSliceRefs, setSliceRef } = await import("./slice-gate.mjs");
      for (const item of effects.refs) {
        if (item.drop) await dropSliceRefs(resolved.root, resolved.initiative, item.slice);
        else await setSliceRef(resolved.root, resolved.initiative, item.slice, "start", item.start);
      }
    }
    const testCommands = changed ? await sliceCommands(resolved, record, effects) : [];
    let projectionStale = false;
    try {
      // With a store, an initiative whose plan folder the store refuses gets no view there.
      await checkPlanFolders(resolved, record.slices, null);
      projectionStale = !(await writeProjection(resolved.root, resolved.projectionPath, markdown(canonicalRecord(record)), RECORD_NAME)).written;
    } catch {
      projectionStale = true;
    }
    const updated = await loadRecord(resolved);
    // An update whose operations read the components names, once per server, while the declaration is valid, the hand-written dependencies its configuration lists and Prism ignores.
    const read = effects.components ? await Promise.resolve(effects.components).catch(() => null) : null;
    const notices = read ? dependencyNotice("update_initiative", resolved.root, read.declaration) : [];
    return { result: { ...publicResult(resolved, updated), created: !current.exists, previousRevision: current.revision, projectionStale, withdrawn, installed: effects.installed, views: effects.views, testCommands, ...(notices.length ? { notices } : {}) }, ended: [...effects.claims.ended].map((slug) => effects.claims.files.get(slug)) };
  }, fail));
  return { ...written, resolved };
}

/**
 * With a store, the accept_proposal that accepts slices' designs keeps the bytes of the store artifacts in their folders as each one's accepted version,
 * so a reviewer later sees what changed since; a root slice's folder holds the other slices' folders, whose files only their own acceptance keeps.
 * The record is already written, so a store that refuses this leaves the acceptance in place and those versions unkept.
 */
async function acceptPlanVersions(resolved: any, record: any, accepted: any, at: any) {
  const slugs = [...accepted].filter((slug) => Object.hasOwn(record.slices, slug));
  if (!slugs.length) return;
  const folders = slugs.map((slug) => sliceFolder(resolved.directory, record.slices, slug));
  const exclude = Object.keys(record.slices).filter((slug) => record.slices[slug].parent !== null && !accepted.has(slug)).map((slug) => sliceFolder(resolved.directory, record.slices, slug));
  await acceptArtifactVersions(resolved.root, folders, { exclude, event: { event: "design_accepted", initiative: resolved.initiative, slices: slugs, at } }).catch(() => []);
}

// After the initiative write, the claims the update ended are removed, unless another attempt replaced them meanwhile.
async function finishUpdate(written: any, plan: any = null) {
  if (written.removed) return written.removed;
  const { resolved } = written;
  const taken = new Set((plan?.writes ?? []).map((item: any) => item.slug));
  const ended = written.ended.filter((claim: any) => !taken.has(claim.slug));
  if (ended.length) {
    await withClaimsLock(resolved, async () => {
      for (const claim of ended) await changeClaim(resolved, claim.slug, (current: any) => current?.nonce === claim.nonce ? null : undefined);
    });
  }
  for (const claim of ended) dropClaim(resolved.root, resolved.initiative, claim.slug);
  for (const item of plan?.releases ?? []) dropClaim(resolved.root, resolved.initiative, item.slug);
  for (const item of plan?.writes ?? []) holdClaim(resolved.root, resolved.initiative, item.claim);
  const view = await claimsView(resolved, await loadRecord(resolved));
  return {
    ...written.result,
    record: view.loaded.record,
    claims: { taken: (plan?.writes ?? []).map((item: any) => claimView(item.claim)), expired: plan?.expired ?? [], released: plan?.released ?? [], ended: ended.map(claimView), confirmation: plan?.confirmation ?? null },
    ...(view.fields.lostClaims ? { lostClaims: view.fields.lostClaims } : {})
  };
}

/**
 * An update that takes or releases claims. It is checked whole without writing anything, its claim records are written with a fresh nonce for each claim taken,
 * and where the store syncs it waits for a sync of its own and confirms that each record still holds this attempt's nonce, or is still absent for a release.
 * A refusal undoes only this attempt's claim records; otherwise the rest of the update is written with the caller's revision, and a failure there undoes the claims too.
 */
async function claimingUpdate(input: any) {
  const prepared = await prepare(input);
  const { resolved, viewCache } = prepared;
  const store = await recordStoreOf(resolved.root);
  const label = await claimLabel(store.external ? store.base : store.root);
  const plan: any = await withClaimsLock(resolved, async () => {
    await refuseShipped(input.projectRoot, input.initiative);
    const current = await loadRecord(resolved);
    await checkSpelling(resolved, current);
    checkRevision(current, input);
    const record = workingCopy(current, resolved);
    const claims = await claimContext(resolved, "plan", label);
    const effects = newEffects(input, viewCache, claims, new Map(), true);
    await applyAll(resolved, record, input, effects);
    const writes = [];
    const releases = [];
    for (const slug of new Set([...claims.initial.keys(), ...claims.files.keys()])) {
      const before = claims.initial.get(slug), after = claims.files.get(slug);
      if (after && after.nonce !== before?.nonce) writes.push({ slug, claim: after, previous: before ?? null });
      else if (!after && before && claims.releasedSlugs.has(slug)) releases.push({ slug, previous: before });
    }
    // A claim this process already holds keeps being renewed while the attempt that replaces it waits for confirmation.
    for (const item of writes) pendClaim(resolved.root, resolved.initiative, item.slug, item.claim.nonce);
    for (const item of writes) await changeClaim(resolved, item.slug, () => item.claim);
    for (const item of releases) await changeClaim(resolved, item.slug, () => null);
    const needsWrite = input.operations.some((operation: any) => operation.op !== "claim") || effects.notes.size > 0;
    return { prepared, slices: record.slices, writes, releases, expired: claims.expired, released: claims.released, notes: effects.notes, needsWrite, holder: claims.holder };
  });
  plan.confirmation = await confirmClaims(resolved, store, plan);
  if (!plan.needsWrite) {
    // A ship decision that arrived while the claims were written or synced withdraws them, so a shipped initiative keeps no new claim.
    try {
      await refuseShipped(input.projectRoot, input.initiative);
    } catch (error) {
      await undoClaims(resolved, plan);
      throw error;
    }
    const current = await loadRecord(resolved);
    return finishUpdate({ resolved, ended: [], result: { ...publicResult(resolved, current), created: false, previousRevision: current.revision, projectionStale: false, withdrawn: [], installed: [], views: [] } }, plan);
  }
  let written;
  try {
    written = await writeInitiative(input, plan);
  } catch (error) {
    await undoClaims(resolved, plan);
    throw error;
  }
  return finishUpdate(written, plan);
}

/**
 * Confirm an update's claim records with the store's remote. Without sync, or where nothing else shares the store, they hold locally.
 * Otherwise the update waits for a sync of its own: another holder's record or an overlapping live claim that won refuses it with slice_claimed,
 * and a remote that cannot be reached refuses it with claim_unconfirmed; a refusal undoes only this attempt's claim records.
 */
async function confirmClaims(resolved: any, store: any, plan: any) {
  if (!store.sync) return "local";
  const status = await syncRecordStoreNow(store.base);
  if (LOCAL_SYNC.has(status.state)) return "local";
  if (status.state !== "ok" && status.state !== "conflicts") {
    await undoClaims(resolved, plan);
    const reason = String(status.message ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    const slugs = [...plan.writes, ...plan.releases].map((item) => item.slug).join(", ");
    throw fail("claim_unconfirmed", `The claims on ${slugs} could not be confirmed with the record store's remote (${status.state}${reason ? `: ${reason}` : ""}), so they were withdrawn and this update was not applied. Try again once the remote is reachable.`, { syncState: status.state });
  }
  const { claims } = await readClaims(resolved);
  const now = Date.now();
  for (const item of plan.writes) {
    const found = claims.get(item.slug);
    const winner = found && found.nonce !== item.claim.nonce ? found : blockingClaim(plan.slices, claims, item.slug, plan.holder, now);
    if (found?.nonce === item.claim.nonce && !winner) continue;
    await undoClaims(resolved, plan);
    if (winner) throw fail("slice_claimed", `${claimedMessage(item.slug, winner)} Another machine claimed it first.`, { claim: claimView(winner) });
    throw fail("revision_conflict", `Another machine released or changed the claim on ${item.slug} while this update took it, so this update was not applied. Read the initiative again and retry.`, { currentRevision: (await loadRecord(resolved)).revision });
  }
  for (const item of plan.releases) {
    const found = claims.get(item.slug);
    if (!found) continue;
    await undoClaims(resolved, plan);
    throw fail("slice_claimed", `The claim on ${item.slug} was renewed or taken by ${found.label} for ${found.activity} on another machine while this release was synced, so it holds the slice until ${found.expiresAt} and this update was not applied.`, { claim: claimView(found) });
  }
  return "sync";
}

// Undo an attempt's claim records: a claim record that still holds this attempt's nonce goes back to this holder's own earlier live claim or is removed,
// and a released claim whose record is still absent is put back.
async function undoClaims(resolved: any, plan: any) {
  await withClaimsLock(resolved, async () => {
    const now = Date.now();
    for (const item of plan.writes) {
      await changeClaim(resolved, item.slug, (current: any) => current?.nonce !== item.claim.nonce ? undefined : item.previous?.holder === plan.holder && isLive(item.previous, now) ? item.previous : null);
      settleClaim(resolved.root, resolved.initiative, item.slug, item.claim.nonce);
    }
    for (const item of plan.releases) await changeClaim(resolved, item.slug, async (current: any) => current === null && (await readRecord(resolved.root, claimKey(resolved, item.slug))).bytes === null ? item.previous : undefined);
  });
}

/** Renew one claim this process holds by rewriting only its claim record; returns { renewed } or { lost } with the reason. */
export async function renewClaim(entry: any) {
  // A store whose format this process does not understand takes no renewal, and the claim stays held, so a renewal after an update finds it as it was.
  if (await storeWritesRefused(entry.root)) return { held: true };
  const resolved = await resolveInitiative(entry.root, entry.initiative);
  const model = entry.main ? await readAgentModel(entry.holder) : null;
  return withClaimsLock(resolved, async () => {
    let decided: any;
    await changeClaim(resolved, entry.slug, (current: any) => {
      decided = renewal(entry, current, Date.now(), model);
      return decided.lost ? undefined : decided.claim;
    });
    return decided.lost ? decided : { renewed: decided.claim };
  });
}

// The slugs an update names, so its acknowledgement reports only what the caller touched.
function touchedSlugs(operations: any, slices: any): any[] {
  const within = (scope: any) => Object.keys(slices).filter((key) => {
    for (let current = key, depth = 0; current !== null && current !== undefined && depth < 1000; current = slices[current]?.parent, depth += 1) if (current === scope) return true;
    return false;
  });
  return [...new Set(operations.flatMap((operation: any) => operation.op === "split" ? [operation.parent, ...operation.children.map((child: any) => child.slug)] : operation.op === "accept_proposal" ? within(operation.slug) : operation.slug ? [operation.slug] : []))];
}

/**
 * What an agent needs back from an update: the new revision and the state of the slices it touched, not the whole record,
 * which get_initiative reads when it is needed.
 */
export function initiativeAcknowledgement(result: any, operations: any) {
  if (result.removed) return result;
  const slices = result.record?.slices ?? {};
  const touched = Object.fromEntries(touchedSlugs(operations, slices).filter((key) => slices[key]).map((key) => [key, {
    status: slices[key].status,
    ...(slices[key].design ? { design: slices[key].design.staged ? "staged" : "accepted", frozenTests: slices[key].design.frozenTests.length, review: slices[key].design.review } : {}),
    ...(slices[key].splitEvidence ? { splitEvidence: slices[key].splitEvidence.kind } : {}),
    ...(result.record?.proposals?.[key] ? { proposal: "pending" } : {}),
    ...(slices[key].contractDefects ? { contractDefects: slices[key].contractDefects.length } : {}),
    ...(slices[key].defects?.length ? { defects: slices[key].defects.map((item: any) => item.id) } : {}),
    ...(slices[key].fixes ? { fixes: slices[key].fixes } : {}),
    // A new design answers the defects but does not restart the slice, because restarting takes an implementation claim.
    ...(slices[key].status === "blocked" && slices[key].design && !slices[key].contractDefects ? { next: "The design answers the contract defects, and the slice stays blocked until set_status in-progress restarts it." } : {}),
    ...(slices[key].claim ? { claim: { label: slices[key].claim.label, activity: slices[key].claim.activity, expiresAt: slices[key].claim.expiresAt } } : {})
  }]));
  const claims = result.claims ?? { taken: [], expired: [], released: [] };
  const listed = listedViews(result.views ?? []);
  const unchecked = uncheckedViews(result.views ?? []);
  return {
    initiative: result.initiative,
    revision: result.revision,
    previousRevision: result.previousRevision,
    ...(result.created ? { created: true } : {}),
    ...(result.valid ? {} : { valid: false, errors: result.errors }),
    slices: touched,
    ...(result.derived?.readyToShip ? { readyToShip: true } : {}),
    ...(result.withdrawn.length ? { stagedTests: result.withdrawn } : {}),
    ...(result.installed.length ? { installedTests: result.installed } : {}),
    // A design proposal or acceptance lists the planned slices whose component's test command is not settled, refusing nothing for them.
    ...(operations.some((operation: any) => ["propose_design", "accept_design", "accept_proposal"].includes(operation.op)) ? { testCommands: result.testCommands ?? [] } : {}),
    ...(listed.length ? { views: listed } : {}),
    ...(unchecked.length ? { viewsUnchecked: unchecked } : {}),
    ...(result.projectionStale ? { projectionStale: true } : {}),
    ...(claims.taken.length ? { claimConfirmation: claims.confirmation } : {}),
    ...(claims.expired.length ? { replacedClaims: claims.expired } : {}),
    ...(claims.released.length ? { releasedClaims: claims.released } : {}),
    ...(result.lostClaims ? { lostClaims: result.lostClaims } : {}),
    ...(result.settings ? { settings: result.settings } : {}),
    ...(result.notices?.length ? { notices: result.notices } : {})
  };
}

export const INITIATIVE_TOOLS = [
  {
    name: "get_initiative",
    description: "Read an initiative's MCP-managed slice record with derived leaves, effective dependencies, completion, design candidates, fixes (each slice with fix slices mapped to their slugs), unfinishedFixes ({ slice, defect, fix, status } for each defect whose fix slice is missing, with fix null and status not-designed, or not done), deferredFindings (each slice whose review deferred findings, mapped to { id, severity, title, gate, followUp, wave } per deferred finding), and readiness to ship, which unfinished fixes hold false, plus run totals computed from run records for each slice, each split parent with its descendants, and the initiative, and each live claim: on its slice in the record view and under claims with its label, activity, and expiry, where heldHere marks this server's claims; lostClaims lists, once, claims this server held that expired or were released or taken over. Reads never create files. A shipped initiative, also one without a record, adds shippedHistory: { initiative, shippedAt, message, documents, changedAfterShip, laterFixes }, where documents lists the slice documents its ship decision recorded, changedAfterShip each one changed, removed, or added since, ignoring the history mark, and laterFixes each roadmap entry whose corrects names the initiative ({ initiative, title, state, slices }, in roadmap order); the first read of an initiative that shipped before its documents were recorded records them, writes the history mark into each, and lists them under marked; a document in the checkout is to be committed apart from the task's changes, while one in the record store is shared by its sync and needs no commit.",
    inputSchema: GET_INITIATIVE_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_initiative",
    description: "Apply revision-checked initiative operations: create the root slice, split a slice, set leaf status, set dependencies, update a slice title or outcome, accept a slice design with its frozen acceptance tests and review mark, or import a map.puml. Design proposes its result with propose_design, whose split, set_dependencies, update_slice, set_requirements, and accept_design operations change only the scope and the slices inside it: Prism checks them on a copy of the record, refuses with the same errors as a direct update, and keeps the proposal pending without changing any slice; after the design gate, accept_proposal applies it with the slugs whose review is required and, for a user_gate split, the gate where the person approved it, and drops the pending proposals of the slices inside the scope, which the history names under replacedProposals. Both operations stand alone in their update. Inside propose_design, newly approved requirements join planned work: set_requirements { slug, requirements } replaces the requirements of the scope or of a not-started or split slice inside it, refusing a started, done, or fix slice and any use outside propose_design with validation_failed; split may split the scope or a slice inside it, and may add parts to a slice that is already split, even beside done parts, while a split of an already split slice outside propose_design is refused with validation_failed. A slice plan, a split without evidence, takes only added parts that take accept_design in the same proposal, and a split into parts takes added parts without new evidence. After the proposal's operations, each split slice above the scope takes the requirements its parts cover, so the root follows, and the whole graph is still checked for exact child coverage, which any update refuses with invalid_initiative and coverage { slug, unlisted, untaken }, naming the split slice, the requirements its parts cite that it does not list, and those it lists that no part takes, and inside propose_design saying to add the unlisted ones with set_requirements on that slice; a slice with an accepted design whose requirements change and that is not split takes accept_design again in the same proposal, or the proposal is refused with validation_failed naming it; and with a roadmap entry for the initiative, a requirement the root gains must be on the entry and one it drops must be off it, or the proposal is refused with roadmap_requirements, listing gained and dropped. Done slices keep their requirements, designs, runs, and reviews. A split whose every part takes accept_design in the same update is a contract's slice plan; any other split into parts needs evidence: contract_size names contract files whose estimated tokens exceed the contract budget, unfrozen quotes an Unprobed assumption from the scope's slice.md and names the part that settles it, and user_gate names a pending gate the person answered, which a proposed split names at accept_proposal. Accepting designs refuses a contract whose slice.md and frozen tests exceed that budget with contract_too_large, listing the measured files. Accepting the design of a slice that has not started stages its frozen tests: Prism keeps them and takes them out of the work tree, and set_status in-progress puts them back when the slice starts, while a started slice set back to not-started stages them again; restore_tests puts the staged tests of a slice and its descendants back for a design revision, and accepting each design again stages them again. report_contract_defects, which verify_slice sends for an implementer, blocks a started slice and keeps the defects on it until its next accepted design, which clears them but leaves the slice blocked until set_status in-progress restarts it. Accepting a design also checks the views of the slice's folder and each ancestor's folder, which each folder's slice.md declares in a ## Views section, one item per view: `<file>` <kind> (§<n>, …): <question?>, where kind is one of sequence, activity, state, component, data-model, deployment, wireframe, code, or api, and only an api view may name a project-relative path outside the folder; it refuses with view_problems an undeclared PlantUML file, a Views line of another form, an unknown kind, a missing question, a view that cites no clause or a clause beyond the governing contract, a view file that does not exist, a view whose source draws another kind than it declares, a PlantUML view that does not parse, an api view that is not JSON holding an OpenAPI 3.0 or 3.1 document with info and paths or an AsyncAPI 2 or 3 document with info and channels, and a view beyond a readability limit of its kind: a sequence of more than 10 participants or 30 messages, an activity of more than 30 actions and decisions, a state view of more than 20 states or 40 transitions, a component, deployment, code, or data-model view of more than 30 elements or 50 relations, a wireframe of more than 60 widgets, or an api view of more than 30 operations; the result lists the checked views as views ({ path, kind, elements, relations }) and the views whose check could not run as viewsUnchecked. When no view problem remains, a view of the slice's own folder whose count exceeds two thirds of a limit of its kind is dense, and accept_design refuses it with split_assessment_missing unless that folder's slice.md has a ## Split assessment item `<file>`: <why the slice stays whole> for it; the accepted design records the views of the slice's own folder as design.views ([{ path, kind, elements, relations, dense }], sorted by path), and an ancestor's views are not the slice's. A propose_design that accepts the designs of more than one slice is refused with overview_missing, data.path naming <scope folder>/overview.puml, unless the scope folder's Views section declares overview.puml as a component view that names every planned slice's slug, and data.missing lists the slugs it leaves out; a refused proposal records nothing. Accepting a design also refuses a slice.md Changes line that is not add, change, or remove followed by comma-separated paths in backticks and a colon with the note. accept_design takes the slice's component, bare or as <repository>/<component>, records it as <repository>/<component>, and may leave it out only in a repository that declares no components under ## Components in .prism/workflow.md, which records the root component; acceptance refuses an invalid declaration with component_invalid, or component_overlap for two components of the same folder, reads each file as belonging to the innermost declared component whose folder holds it, and refuses a component that is not this repository's with component_unknown, listing its components, and a slice whose Changes paths or frozen tests belong to another component and lie under no shared path with component_boundary, listing the paths. A scope's slice.md may state component changes in a ## Component changes section, one item per change: - add `<name>` `<folder>` for `<slice>`: <reason>, - remove `<name>` for `<slice>`: <reason>, or - rename `<old>` to `<new>` for `<slice>`: <reason>; propose_design refuses any other item, or one whose slice the proposal does not plan, with component_changes_invalid naming it as line, and before the component boundary check refuses with component_change_missing, listing missing [{ slice, path, change }], a planned slice whose Changes add a package.json, Cargo.toml, or go.mod in a folder that is neither the root, a declared component's folder, nor an added one, or remove one at a declared component's folder that no remove or rename change names. The proposal's designs are accepted against the components as its changes leave them, so a planned slice may name an added or renamed component as its own; the pending proposal holds them as componentChanges [{ change, component, folder, from, slice, reason }], accept_proposal records on each planned slice the changes that name it under componentChanges, and set_status in-progress writes a slice's changes into the checkout's .prism/workflow.yaml as update_project_settings writes components, uncommitted, refusing with conversion_required for a Markdown configuration. set_status in-progress refuses to start a not-started slice with dependencies_incomplete, naming them, until every slice it depends on directly or through an ancestor is done. Accepting a leaf slice's design records the test command it verifies with in its own record, from its component's latest test command entry or, for a component without entries, its configured command, with the manifest files' Git blob ids; the results of propose_design and accept_design list under testCommands each planned slice whose component's command is none, pending, rejected, needs-missing, or stale, as { slice, component, state, gate, changedManifests, missing }, and refuse nothing for it. set_status in-progress refuses with test_command_unsettled, naming the slice and the gate, while the component's latest entry waits for the person's confirmation, and otherwise records for the starting slice a confirmed, decided, or no-tests entry newer than the one it holds that is not stale. Done transitions require a passing completion gate: a fresh passing verify_slice run for a slice with an accepted design, plus an accepted implementation review when that design requires review; verify_slice records done itself when no review is marked. A slice has at most one holder, the host session that claimed it, or the Prism server process when the host names no session, across every checkout and machine that shares the records: set_status in-progress takes an implementation claim, claim takes a design claim on a scope before design starts, or an implementation claim on a slice that is in-progress, such as after the caller's claim lapsed, and a claim covers the slice's descendants. An agent's call that works on a slice, namely propose_design, accept_proposal, restore_tests, report_contract_defects, set_status moving a slice out of in-progress, verify_slice except a dependents' run, update_review, and update_design_view, is refused with claim_required before it changes anything unless a live claim of the caller is on the slice or an ancestor, saying whether its own claim expired; an operation may work on a slice that an earlier operation of the same update claims or starts. Any other change to a slice is refused with slice_claimed while another holder's live claim covers it. Taking a claim is refused with slice_claimed, naming the holder's label, activity, and expiry, while another holder's live claim covers the slice, an ancestor, or a descendant; an expired claim is replaced and the result names it under replacedClaims. An update that takes or releases claims is checked whole, writes its claims first, and where store sync is on waits for a sync before anything else is written: another machine's claim or renewal that won refuses it with slice_claimed, and an unreachable remote refuses it with claim_unconfirmed; a refused update applies none of its operations. The holding server renews its live claims every 10 minutes, a server the host restarts in the same session renews them after its first read or update of the initiative, a claim expires 30 minutes after its last renewal, and an expired claim is never renewed. A claim ends when its slice leaves in-progress, when the scope's proposal is accepted, or through release_claim, which anyone may send and which the history records. Design starts only on a ready work item: create, and a claim that takes a design claim, are refused with item_emerging, the item, and unmet, its readiness conditions with not_confirmed while its shaping record has no ready mark, while the initiative's roadmap entry is an emerging work item, and an initiative without a roadmap entry is not refused. propose_design, accept_design, and accept_proposal are refused with adr_draft and adrs ([{ path, scope }]) while the scope's slice.md, a slice.md of a scope above it, or an accepted slice's slice.md links an ADR whose status is Draft, which design decides first with update_artifact decide. A defect in done work is fixed as new work: report_defect ({ slug, requirements, summary }) records a defect d<n> on a done slice and refuses any other slice with validation_failed; claim takes a design claim on a done slice; propose_design on a done scope takes exactly one add_fix ({ slug, defects, fix: { slug, title, outcome, requirements } }) naming that scope, set_dependencies and update_slice on the fix slug, and one accept_design of the fix slug, refusing with validation_failed any other operation, a defect the scope does not hold or another fix slice names, and a used slug, while add_fix outside propose_design refuses too; accept_proposal adds the fix as a not-started slice below the done slice, with fixes { slice, defects }, whose slice.md sits in its own folder, and leaves the done slice's records unchanged. A fix slice is a leaf of the done slice's ancestors, cannot split, starts after the dependencies of the done slice and its ancestors, and holds the dependents of the done slice until it is done; its component counts among its scope's components, so the scope's next dependents' run, which derives the dependencies afresh from the tested commit, runs every component that depends on it, directly or through a dependency cycle. set_status changing a done slice to another status refuses with slice_done. With a record store named in .prism/workflow.md, Prism reads each slice.md and PlantUML file from the store, never from the checkout, and writes initiative.md there: accepting a design whose slice.md only the checkout holds is refused with artifact_not_found, a frozen test under the configured Requirements, ADRs, or Plans folder or at the Glossary or Roadmap path with frozen_test_in_store, and create, import_map, split, add_fix, propose_design, and accept_design refuse a slug whose plan folder breaks the artifact name form with artifact_name_invalid, differs only in letter case from another initiative's or slice's plan folder or a stored plan file with artifact_name_conflict and data.path, or whose location in the store with /initiative.md holds more than " + ARTIFACT_LOCATION_BYTES_MAX + " bytes, or a name of more than " + STORE_NAME_BYTES_MAX + ", with artifact_path_too_long and data.location. Every write validates the whole slice graph and regenerates initiative.md. The result acknowledges the new revision and the touched slices, and when an operation read the components it adds notices, [{ code: \"dependencies_ignored\", file, components: [{ component, dependsOn }], message }] naming the Depends on lines or dependsOn keys of the configuration file, which Prism ignores and the next save of the components removes, in this tool's first such answer since the server started or since those entries changed; get_initiative reads the whole record. A shipped initiative's state is history: every operation on it, remove_records included, is refused with initiative_shipped, naming the initiative and its ship time, before every check except argument validation and the citation check, and changes no record, while a roadmap record that cannot be read or parsed refuses it with invalid_roadmap; start new work on it as a new initiative. Work that cites an artifact breaking its format is refused, whole and changing nothing, with artifact_nonconforming before every other check except argument validation: the requirement files that create, split, report_defect, and add_fix reference, also inside propose_design, and, for propose_design and accept_design, each requirement file, ADR, glossary, or feature file that check_artifacts lists and that a Markdown link in the scope's or a planned slice's slice.md resolves to, and each frozen test that is a .feature file; the result is an error whose artifacts lists { path, scope, type, findings, migration }, with migration { run, status, reason } of the artifact's format migration run as check_artifacts reports it, or null, and whose text names each artifact, with its scope label for a store artifact, its broken rule ids, and the state of its format migration: Prism migrating it in a run, the run waiting for the person's answers on Attention or for an available host, the run failed with its reason, Prism not migrating feature files, or no run started yet; the refusal offers no migration. A <type>.unknown finding, an unknown value in a requirement file that is not a Draft or an ADR that is not Proposed, refuses like any other finding, while a cited file that does not exist and an unknown value in a Draft requirement file or a Proposed ADR refuse nothing, and records that already cite a nonconforming artifact still load. After the roadmap records the initiative as superseded, remove_records alone deletes the initiative's coordination records during cleanup and keeps its run entries.",
    inputSchema: UPDATE_INITIATIVE_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
];
