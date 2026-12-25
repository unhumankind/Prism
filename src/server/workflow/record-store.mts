import { AsyncLocalStorage } from "node:async_hooks";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import path from "node:path";
import { withArtifactLock, withFileLock, writeAtomically } from "./artifact-store.mjs";
import { registerOwnWriteStore, removeOwnFiles } from "./own-writes.mjs";
import { SLUG_PATTERN } from "./initiative-graph.mjs";
import { gitTooOld, listSavedConflicts, listSavedCopies, onStoreFilesChanged, prepareStoreFiles, pullRecordStoreIfStale, readHeldIn, readSavedConflict, readSyncStatus, scheduleRecordSync, syncRecordStoreNow, waitForStableStore } from "./record-store-sync.mjs";
import { managedRecordStore } from "./record-store-remote.mjs";
import { isRemoteStore, managedStoresDirectory, remoteLabel, unknownTransport, withoutCredentials } from "./remote-url.mjs";
import { checkRepositoryName, portableRepositoryName, REPOSITORIES, REPOSITORY_REFUSALS, repositoryId } from "./repository-names.mjs";
import { ARTIFACT_ACCEPTED, ARTIFACT_COMMENTS, ARTIFACT_IDENTITY, ARTIFACT_NOTES, NOTE_ID, ARTIFACT_MIGRATIONS, ARTIFACT_STATUS, ARTIFACTS, STATUS_RECORD_NAME, artifactAddress, componentScope, locationArtifact, normalizeArtifactPath, repositoryScope, scopeFolder, wellFormedName, WORKSPACE_SCOPE } from "./artifact-paths.mjs";
import { COMPONENT_NAME, readComponents } from "./components.mjs";
import { artifactKinds, initiativeDirectory, readWorkflowConfig, roadmapPaths } from "./workflow-config.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { type FolderTable, knownStoreReads, onStoreEntriesDropped, StoreReadError, storeFileOf, storeLayers, storePathsWritten, storeReads, withStoreReadScope } from "./store-reads.mjs";
import { type FormatCheck, beforeStoreWrite, checkStoreFormat, noteStoreFormat, STORE_FORMAT_BYTES_MAX, STORE_FORMAT_FILE, StoreFormatError } from "./store-format.mjs";
import { reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { inPreview, pluginChannel, unreadableChannelReason } from "../channel.mjs";

// Machine records live under .prism beside the workflow config, or in the record store the workflow config names; human documents and generated views stay under the configured paths.
// A record keeps its .prism path as its address in both cases: only recordStoreOf and resolveRecordFile know where its file lives.
export const RECORD_DIRECTORY = ".prism";
const INITIATIVES = `${RECORD_DIRECTORY}/initiatives`;
const ROADMAP_RECORD = `${RECORD_DIRECTORY}/roadmap.json`;
// The project-wide settings of a workspace are one record at the store's root, beside the roadmap, which every repository and branch of the workspace reads.
const PROJECT_SETTINGS_RECORD = `${RECORD_DIRECTORY}/project-settings.json`;
const RECORD_FILES: Readonly<Record<string, string>> = Object.freeze({ initiative: "initiative.json", state: "state.json", "work-item": "work-item.json", review: "review.json", "change-map": "change-map.json", "design-view": "design-view.json", "frozen-tests": "frozen-tests.json", "test-command": "test-command.json" });
// A slice's test command record holds the command its verification runs, fixed when its design is accepted, beside its runs.
const SLICE_KINDS = new Set(["review", "change-map", "design-view", "frozen-tests", "test-command", "runs"]);
const LEGACY_CHANGE_MAP = "concept-delta.json";
const CLAIMS = "claims";
// The asker of each gate is a record of its own beside the gate: an initiative's gates in its folder, approval gates of requirements and ADRs in a folder of their own.
const ASKERS = "askers";
const APPROVAL_ASKERS = "approval-askers";
// The continuation of each answered gate is a shared record of its own too, beside the asker: which computer continues the work with the answer, and how far it got.
const CONTINUATIONS = "continuations";
const APPROVAL_CONTINUATIONS = "approval-continuations";
const ASKER_GATE = /^(?:gate|approval)-[0-9a-f]{8,32}$/;
// How each gate ended is a record of its own beside the gate too, and who set an initiative's setting is a record in its settings folder.
const RESOLUTIONS = "resolutions";
const APPROVAL_RESOLUTIONS = "approval-resolutions";
// Each asking of a gate keeps its resolution in a file of its own in the gate's folder, named asking- and 16 hexadecimal digits of the asking's time;
// a file named by the gate's id alone is a resolution that an earlier build wrote without its asking.
const ASKING_NAME = /^asking-[0-9a-f]{16}$/;
const SETTINGS = "settings";
const SETTING_NAMES = new Set(["autonomy"]);
// Each computer of the person whose review app can run sessions says so in a record of its own, named by its machine id, which only it writes.
export const COMPUTERS = "computers";
const COMPUTER_ID = /^machine-[0-9a-f]{16}$/;
const COMPUTER_FILE = /^machine-[0-9a-f]{16}\.json$/;
// Format migrations are workspace records of their own, apart from the migrations/ and artifact-migrations/ folders that hold the move of records and artifacts into a store.
export const FORMAT_MIGRATIONS = "format-migrations";
// A format migration record is a migration run, run- and 16 hexadecimal digits, or a single migration of an earlier Prism, migration- and hexadecimal digits.
const FORMAT_MIGRATION_ID = /^(?:migration-[0-9a-f]{8,64}|run-[0-9a-f]{16})$/;
const FORMAT_MIGRATION_FILE = /^(?:migration-[0-9a-f]{8,64}|run-[0-9a-f]{16})\.json$/;
// Reported format findings are workspace records too, one file per finding, named by the hash of what it reports.
export const FORMAT_FINDINGS = "format-findings";
const FORMAT_FINDING_ID = /^finding-[0-9a-f]{16,64}$/;
const FORMAT_FINDING_FILE = /^finding-[0-9a-f]{16,64}\.json$/;
// Each component's test command record is a workspace record of its own, named by the component's identity <repository>/<component>.
export const TEST_COMMANDS = "test-commands";
const HOUSEKEEPING = Object.freeze({
  ".gitattributes": "# Prism writes these records through its MCP tools; hosts collapse them in pull request diffs.\n/roadmap.json linguist-generated=true gitlab-generated\n/initiatives/** linguist-generated=true gitlab-generated\n",
  ".gitignore": "# Transient lock and write files of Prism records, and the store's sync state.\n*.lock\n.*.tmp\n/.prism-sync/\n"
});
const ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// A checkout can bring legacy records back, so a migration result is trusted only briefly.
const MIGRATION_TTL_MS = 5000;
const migrations = new Map();
const pendingMoves = new Map();
const unreportedMoves: any[] = [];
// A repository name check is trusted as briefly as a migration check, so a changed Repository line or origin applies within that time.
const nameChecks = new Map();

export { repositoryId };

// Folders that stand for a store's managed clone where no checkout of it is registered, by their real path: { base, label, sync }.
// Such a root holds no file of its own, so it has no configuration, sources, or legacy records, and every record it names lives in the clone.
const checkoutlessRoots = new Map();

/**
 * Read and write the records of a store through root, an empty folder that stands for no checkout: base is the store's managed clone or folder,
 * label names the store without credentials, and sync says whether record writes schedule the store's sync, which commits and pushes them.
 * The store's sync, not a record read, fetches it, so a read never starts a fetch.
 */
export async function useStoreWithoutCheckout(root: string, { base, label, sync = true }: { base: string; label: string; sync?: boolean }) {
  checkoutlessRoots.set(await realpath(root), { base: await realpath(base), label, sync: sync === true });
}

/** Stop serving root as a store without a checkout. */
export async function forgetStoreWithoutCheckout(root: string) {
  checkoutlessRoots.delete(await realpath(root).catch(() => path.resolve(root)));
}

/** Whether root is a folder that useStoreWithoutCheckout made stand for a store without a checkout. */
export async function isStoreWithoutCheckout(root: string) {
  if (typeof root !== "string" || !path.isAbsolute(root)) return false;
  return checkoutlessRoots.has(await realpath(root).catch(() => path.resolve(root)));
}

export class RecordStoreError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "RecordStoreError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: string, message: string, details?: Record<string, unknown>) => new RecordStoreError(code, message, details);

function requireGate(value: any) {
  if (typeof value !== "string" || !ASKER_GATE.test(value)) throw fail("invalid_path", "The gate identifier must be a gate or approval gate id.");
  return value;
}

function requireAsking(value: any) {
  if (typeof value !== "string" || !ASKING_NAME.test(value)) throw fail("invalid_path", "The asking must be asking- and 16 hexadecimal digits.");
  return value;
}

// A resolution key names one asking of its gate with asking, or with none the earlier record under the gate's id alone.
const resolutionFile = (key: any) => (key.asking === undefined ? `${requireGate(key.gate)}.json` : `${requireGate(key.gate)}/${requireAsking(key.asking)}.json`);

function requireSetting(value: any) {
  if (typeof value !== "string" || !SETTING_NAMES.has(value)) throw fail("invalid_path", "The setting must be one whose changes Prism records, such as autonomy.");
  return value;
}

function requireSlug(value: any, label: string) {
  if (typeof value !== "string" || !SLUG_PATTERN.test(value)) throw fail("invalid_path", `The ${label} identifier must use letters, digits, hyphens, or underscores.`);
  return value;
}

/**
 * The project-relative location of a record key: { kind: "roadmap" | "project-settings" | "format-migration" | "format-finding" | "test-commands" | "initiative" | "state" | "work-item" | "claim" | "asker" | "continuation" | "resolution" | "setting" | "review" | "change-map" | "design-view" | "frozen-tests" | "test-command" | "runs", id?, initiative?, slice?, gate?, asking?, setting? },
 * where an asker, continuation, or resolution key names an initiative's gate with initiative, or an approval gate without one, a resolution key names one asking of its gate with asking, or the earlier record without one, a setting key names an initiative and its setting, a test-commands key names its component's repository and component,
 * and a work-item key names the roadmap entry whose shaping record it is with initiative, so the record sits beside that entry's initiative records.
 */
export function recordPath(key: any) {
  if (key?.kind === "roadmap") return ROADMAP_RECORD;
  if (key?.kind === "project-settings") return PROJECT_SETTINGS_RECORD;
  if (key?.kind === "format-migration") {
    if (typeof key.id !== "string" || !FORMAT_MIGRATION_ID.test(key.id)) throw fail("invalid_path", "A format migration record id is run- and 16 hexadecimal digits, or migration- and hexadecimal digits.");
    return `${RECORD_DIRECTORY}/${FORMAT_MIGRATIONS}/${key.id}.json`;
  }
  if (key?.kind === "format-finding") {
    if (typeof key.id !== "string" || !FORMAT_FINDING_ID.test(key.id)) throw fail("invalid_path", "A format finding id is finding- and hexadecimal digits.");
    return `${RECORD_DIRECTORY}/${FORMAT_FINDINGS}/${key.id}.json`;
  }
  if (key?.kind === "test-commands") {
    if (typeof key.repository !== "string" || !COMPONENT_NAME.test(key.repository) || typeof key.component !== "string" || !COMPONENT_NAME.test(key.component)) throw fail("invalid_path", "A test command record names a repository and a component, each lowercase letters, digits, hyphens, or underscores.");
    return `${RECORD_DIRECTORY}/${TEST_COMMANDS}/${key.repository}/${key.component}.json`;
  }
  if (key?.kind === "computer") {
    if (typeof key.id !== "string" || !COMPUTER_ID.test(key.id)) throw fail("invalid_path", "A computer record id is machine- and 16 hexadecimal digits.");
    return `${RECORD_DIRECTORY}/${COMPUTERS}/${key.id}.json`;
  }
  if (key?.kind === "asker" && key.initiative === undefined) return `${RECORD_DIRECTORY}/${APPROVAL_ASKERS}/${requireGate(key.gate)}.json`;
  if (key?.kind === "resolution" && key.initiative === undefined) return `${RECORD_DIRECTORY}/${APPROVAL_RESOLUTIONS}/${resolutionFile(key)}`;
  if (key?.kind === "continuation" && key.initiative === undefined) return `${RECORD_DIRECTORY}/${APPROVAL_CONTINUATIONS}/${requireGate(key.gate)}.json`;
  const initiative = requireSlug(key?.initiative, "initiative");
  if (key.kind === "initiative" || key.kind === "state" || key.kind === "work-item") return `${INITIATIVES}/${initiative}/${RECORD_FILES[key.kind]}`;
  // Each slice's claim is a record of its own, so a claim's changes never touch the initiative record.
  if (key.kind === "claim") return `${INITIATIVES}/${initiative}/${CLAIMS}/${requireSlug(key.slice, "slice")}.json`;
  if (key.kind === "asker") return `${INITIATIVES}/${initiative}/${ASKERS}/${requireGate(key.gate)}.json`;
  if (key.kind === "resolution") return `${INITIATIVES}/${initiative}/${RESOLUTIONS}/${resolutionFile(key)}`;
  if (key.kind === "setting") return `${INITIATIVES}/${initiative}/${SETTINGS}/${requireSetting(key.setting)}.json`;
  if (key.kind === "continuation") return `${INITIATIVES}/${initiative}/${CONTINUATIONS}/${requireGate(key.gate)}.json`;
  if (!SLICE_KINDS.has(key.kind)) throw fail("invalid_path", `Unknown record kind ${key.kind}.`);
  const folder = `${INITIATIVES}/${initiative}/slices/${requireSlug(key.slice, "slice")}`;
  return key.kind === "runs" ? `${folder}/runs` : `${folder}/${RECORD_FILES[key.kind]}`;
}

/** The key of a project-relative path under .prism, or null. */
export function parseRecordPath(relative: string) {
  if (relative === ROADMAP_RECORD) return { kind: "roadmap" };
  if (relative === PROJECT_SETTINGS_RECORD) return { kind: "project-settings" };
  const parts = typeof relative === "string" ? relative.split("/") : [];
  if (parts.length === 4 && parts[0] === RECORD_DIRECTORY && parts[1] === TEST_COMMANDS && COMPONENT_NAME.test(parts[2]) && parts[3].endsWith(".json") && COMPONENT_NAME.test(parts[3].slice(0, -5))) return { kind: "test-commands", repository: parts[2], component: parts[3].slice(0, -5) };
  if (parts.length === 3 && parts[0] === RECORD_DIRECTORY && parts[1] === COMPUTERS && COMPUTER_FILE.test(parts[2])) return { kind: "computer", id: parts[2].slice(0, -5) };
  if (parts.length === 3 && parts[0] === RECORD_DIRECTORY && parts[1] === APPROVAL_ASKERS && parts[2].endsWith(".json") && ASKER_GATE.test(parts[2].slice(0, -5))) return { kind: "asker", gate: parts[2].slice(0, -5) };
  if (parts.length === 3 && parts[0] === RECORD_DIRECTORY && parts[1] === APPROVAL_RESOLUTIONS && parts[2].endsWith(".json") && ASKER_GATE.test(parts[2].slice(0, -5))) return { kind: "resolution", gate: parts[2].slice(0, -5) };
  if (parts.length === 4 && parts[0] === RECORD_DIRECTORY && parts[1] === APPROVAL_RESOLUTIONS && ASKER_GATE.test(parts[2]) && parts[3].endsWith(".json") && ASKING_NAME.test(parts[3].slice(0, -5))) return { kind: "resolution", gate: parts[2], asking: parts[3].slice(0, -5) };
  if (parts.length === 3 && parts[0] === RECORD_DIRECTORY && parts[1] === APPROVAL_CONTINUATIONS && parts[2].endsWith(".json") && ASKER_GATE.test(parts[2].slice(0, -5))) return { kind: "continuation", gate: parts[2].slice(0, -5) };
  if (parts[0] !== RECORD_DIRECTORY || parts[1] !== "initiatives" || !SLUG_PATTERN.test(parts[2] ?? "")) return null;
  if (parts.length === 4 && parts[3] === RECORD_FILES.initiative) return { kind: "initiative", initiative: parts[2] };
  if (parts.length === 4 && parts[3] === RECORD_FILES.state) return { kind: "state", initiative: parts[2] };
  if (parts.length === 4 && parts[3] === RECORD_FILES["work-item"]) return { kind: "work-item", initiative: parts[2] };
  if (parts.length === 5 && parts[3] === CLAIMS && parts[4].endsWith(".json") && SLUG_PATTERN.test(parts[4].slice(0, -5))) return { kind: "claim", initiative: parts[2], slice: parts[4].slice(0, -5) };
  if (parts.length === 5 && parts[3] === ASKERS && parts[4].endsWith(".json") && ASKER_GATE.test(parts[4].slice(0, -5))) return { kind: "asker", initiative: parts[2], gate: parts[4].slice(0, -5) };
  if (parts.length === 5 && parts[3] === RESOLUTIONS && parts[4].endsWith(".json") && ASKER_GATE.test(parts[4].slice(0, -5))) return { kind: "resolution", initiative: parts[2], gate: parts[4].slice(0, -5) };
  if (parts.length === 6 && parts[3] === RESOLUTIONS && ASKER_GATE.test(parts[4]) && parts[5].endsWith(".json") && ASKING_NAME.test(parts[5].slice(0, -5))) return { kind: "resolution", initiative: parts[2], gate: parts[4], asking: parts[5].slice(0, -5) };
  if (parts.length === 5 && parts[3] === SETTINGS && parts[4].endsWith(".json") && SETTING_NAMES.has(parts[4].slice(0, -5))) return { kind: "setting", initiative: parts[2], setting: parts[4].slice(0, -5) };
  if (parts.length === 5 && parts[3] === CONTINUATIONS && parts[4].endsWith(".json") && ASKER_GATE.test(parts[4].slice(0, -5))) return { kind: "continuation", initiative: parts[2], gate: parts[4].slice(0, -5) };
  if (parts[3] !== "slices" || !SLUG_PATTERN.test(parts[4] ?? "")) return null;
  const base = { initiative: parts[2], slice: parts[4] };
  if (parts.length === 6 && parts[5] === RECORD_FILES.review) return { kind: "review", ...base };
  if (parts.length === 6 && [RECORD_FILES["change-map"], LEGACY_CHANGE_MAP].includes(parts[5])) return { kind: "change-map", ...base };
  if (parts.length === 6 && parts[5] === RECORD_FILES["design-view"]) return { kind: "design-view", ...base };
  if (parts.length === 6 && parts[5] === RECORD_FILES["frozen-tests"]) return { kind: "frozen-tests", ...base };
  if (parts.length === 6 && parts[5] === RECORD_FILES["test-command"]) return { kind: "test-command", ...base };
  if (parts[5] === "runs") return { kind: "runs", ...base };
  return null;
}

/** Whether Prism alone writes this project-relative file, so source snapshots never count it. */
export function isManagedRecordFile(relative: string) {
  if (relative === ROADMAP_RECORD || relative === PROJECT_SETTINGS_RECORD || relative.startsWith(`${INITIATIVES}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${APPROVAL_ASKERS}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${APPROVAL_CONTINUATIONS}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${APPROVAL_RESOLUTIONS}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${COMPUTERS}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${FORMAT_MIGRATIONS}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${FORMAT_FINDINGS}/`) || relative.startsWith(`${RECORD_DIRECTORY}/${TEST_COMMANDS}/`)) return true;
  return relative.startsWith(`${RECORD_DIRECTORY}/`) && Object.hasOwn(HOUSEKEEPING, relative.slice(RECORD_DIRECTORY.length + 1));
}

// The names of the migration files Prism writes: a time and random suffix, or before the ledger, the hash that names the migrated repository.
const MIGRATION_FILE = /^(?:\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}|[0-9a-f]{40,64})\.json$/;
// The names of the ledger files that a move of a checkout's artifacts writes: a time and a random suffix.
export const ARTIFACT_LEDGER_FILE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}\.json$/;
// The names of comment files, which take the same form: a time and a random suffix.
export const ARTIFACT_COMMENT_FILE = ARTIFACT_LEDGER_FILE;
// The names of note change files, which take the same form too.
export const ARTIFACT_NOTE_FILE = ARTIFACT_LEDGER_FILE;

/**
 * The record kind of a store-relative path that Prism writes in a record store, and so one that every machine of the store shares, or null for any other path:
 * the ignore and attributes files at the root, the roadmap record, each record path an initiative's records use, each registration and migration file, each artifact ledger file,
 * and each file below artifacts/ whose every name follows the artifact name form.
 * isStoreFile reads this kind, so no file is shared without one; record-kinds.mts lists the kinds in STORE_RECORD_KINDS.
 */
export function storeFileKind(relative: string): string | null {
  if (typeof relative !== "string") return null;
  if (Object.hasOwn(HOUSEKEEPING, relative)) return "housekeeping";
  if (relative === "roadmap.json") return "roadmap";
  if (relative === "project-settings.json") return "project-settings";
  if (relative === STORE_FORMAT_FILE) return "store-format";
  const names = relative.split("/");
  const when = (shared: boolean, kind: string) => (shared ? kind : null);
  if (names[0] === ARTIFACTS) return when(names.length > 1 && names.slice(1).every(wellFormedName), "artifact");
  // A status record sits at its artifact's location below artifact-status/, and accepted bytes under their hash below artifact-accepted/.
  if (names[0] === ARTIFACT_STATUS) return when(names.length > 2 && names.at(-1) === STATUS_RECORD_NAME && names.slice(1).every(wellFormedName), "artifact-status");
  if (names[0] === ARTIFACT_ACCEPTED) return when(names.length === 2 && /^[0-9a-f]{64}$/.test(names[1]), "artifact-accepted");
  // A comment is one file of its own, named by its time and a random suffix, below its artifact's location in artifact-comments/.
  if (names[0] === ARTIFACT_COMMENTS) return when(names.length > 2 && ARTIFACT_COMMENT_FILE.test(names.at(-1)!) && names.slice(1).every(wellFormedName), "artifact-comment");
  // A change to a note is one file of its own, named by its time and a random suffix, in its note's folder below its artifact's location in artifact-notes/.
  if (names[0] === ARTIFACT_NOTES) return when(names.length > 3 && ARTIFACT_NOTE_FILE.test(names.at(-1)!) && NOTE_ID.test(names.at(-2)!) && names.slice(1).every(wellFormedName), "artifact-note");
  // An artifact's identity sits at its location below artifact-identity/, and only at a location of an artifact's form, so a file where Prism keeps folders of identity files, such as artifact-identity/plans, is shared nowhere.
  if (names[0] === ARTIFACT_IDENTITY) return when(names.length > 1 && names.slice(1).every(wellFormedName) && locationArtifact(names.slice(1).join("/")) !== null, "artifact-identity");
  if (names[0] === "migrations") return when(names.length === 2 && MIGRATION_FILE.test(names[1]), "migration");
  if (names[0] === ARTIFACT_MIGRATIONS) return when(names.length === 2 && ARTIFACT_LEDGER_FILE.test(names[1]), "artifact-migration");
  if (names[0] === FORMAT_MIGRATIONS) return when(names.length === 2 && FORMAT_MIGRATION_FILE.test(names[1]), "format-migration");
  if (names[0] === FORMAT_FINDINGS) return when(names.length === 2 && FORMAT_FINDING_FILE.test(names[1]), "format-finding");
  if (names[0] === REPOSITORIES) return when(names.length === 2 && names[1].endsWith(".json") && portableRepositoryName(names[1].slice(0, -".json".length)), "repository");
  if (names[0] === APPROVAL_ASKERS) return when(parseRecordPath(`${RECORD_DIRECTORY}/${relative}`)?.kind === "asker", "approval-asker");
  if (names[0] === APPROVAL_RESOLUTIONS) return when(parseRecordPath(`${RECORD_DIRECTORY}/${relative}`)?.kind === "resolution", "approval-resolution");
  if (names[0] === TEST_COMMANDS) return when(parseRecordPath(`${RECORD_DIRECTORY}/${relative}`)?.kind === "test-commands", "test-commands");
  if (names[0] === APPROVAL_CONTINUATIONS) return when(parseRecordPath(`${RECORD_DIRECTORY}/${relative}`)?.kind === "continuation", "approval-continuation");
  if (names[0] === COMPUTERS) return when(names.length === 2 && COMPUTER_FILE.test(names[1]), "computer");
  if (names[0] !== "initiatives") return null;
  const key = parseRecordPath(`${RECORD_DIRECTORY}/${relative}`);
  if (key === null || key.kind === "roadmap") return null;
  if (key.kind !== "runs") return key.kind;
  // A run entry is one file of its own below the slice's runs folder.
  return when(names.length === 6 && names[5].endsWith(".json") && ENTRY_ID.test(names[5].slice(0, -".json".length)), "run");
}

/** Whether a store-relative path is one Prism writes in a record store, and so one that every machine of the store shares: a path of a record kind. No other path is shared, so a store's history never carries the sync folder, a lock, a temporary file, Git's folder, or a name that another file system reads as one of these. */
export function isStoreFile(relative: string) {
  return storeFileKind(relative) !== null;
}

const KiB = 1024, MiB = 1024 * KiB;
/**
 * The most bytes that a store file of each kind holds, well above the largest file of that kind that Prism or a Git host writes, which every reader and every sync applies,
 * since anyone who can push to a store can push files of any size; no JSON kind is bounded above 16 MiB, which a JSON parse reads within a server's heap.
 * root-text is a README or license at the store's root and root-git its .gitattributes or .gitignore, which no reader loads and every sync writes, hashes, merges, and saves.
 */
export const STORE_FILE_BOUNDS: Readonly<Record<string, number>> = Object.freeze({
  artifact: 16 * MiB, accepted: 16 * MiB, status: 16 * MiB, identity: 256, comment: 64 * KiB, note: 4 * MiB, ledger: 16 * MiB, migration: 16 * MiB, "format-migration": 16 * MiB, "format-finding": 64 * KiB, registration: 64 * KiB,
  roadmap: MiB, "project-settings": MiB, initiative: MiB, state: MiB, "work-item": MiB, "change-map": MiB, review: 4 * MiB, "design-view": 4 * MiB, "frozen-tests": 4 * MiB, "test-command": 64 * KiB, claim: 64 * KiB, asker: 64 * KiB, continuation: 64 * KiB, resolution: 64 * KiB, setting: MiB, computer: 64 * KiB, runs: 4 * MiB, "test-commands": 4 * MiB,
  "root-text": MiB, "root-git": 64 * KiB, "store-format": STORE_FORMAT_BYTES_MAX
});
/** The most comment files that one artifact's comment folder holds. */
export const COMMENTS_PER_ARTIFACT_MAX = 1000;
/** The most notes that one artifact holds, and the most change files that one note's folder holds. */
export const NOTES_PER_ARTIFACT_MAX = 1000;
export const FILES_PER_NOTE_MAX = 1000;
/** The most files that a store's tree holds, far above the files that Prism writes for a workspace, so every machine lists and holds a store's tree in bounded memory and time. */
export const STORE_TREE_FILES_MAX = 250000;

/** The bound of a store file kind as a person reads it, such as 256 bytes, 64 KiB, or 16 MiB. */
export const boundText = (bytes: any) => bytes % MiB === 0 ? `${bytes / MiB} MiB` : bytes % KiB === 0 ? `${bytes / KiB} KiB` : `${bytes} bytes`;

/** A Git host can add a README or a license to a new repository, so a store also shares these names at its root, as plain files that Prism never reads. */
export const INERT_FILES = new Set(["README", "README.md", "README.txt", "LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING"]);

/** Whether a store-relative path is a README or license at the store's root, or the .gitattributes or .gitignore that Prism writes there: files that no reader of Prism loads. */
export const isRootStoreFile = (relative: string) => INERT_FILES.has(relative) || Object.hasOwn(HOUSEKEEPING, relative);

/**
 * The most bytes that the store file at a store-relative path holds, or null for a path that a store does not share.
 * A README or license at the root takes 1 MiB and the .gitattributes or .gitignore there 64 KiB, so no file that a store shares is without a bound.
 */
export function storeFileBound(relative: string) {
  if (INERT_FILES.has(relative)) return STORE_FILE_BOUNDS["root-text"];
  if (typeof relative === "string" && Object.hasOwn(HOUSEKEEPING, relative)) return STORE_FILE_BOUNDS["root-git"];
  if (relative === STORE_FORMAT_FILE) return STORE_FILE_BOUNDS["store-format"];
  if (typeof relative !== "string" || !isStoreFile(relative)) return null;
  const top = relative.split("/")[0];
  const kind = { [ARTIFACTS]: "artifact", [ARTIFACT_ACCEPTED]: "accepted", [ARTIFACT_STATUS]: "status", [ARTIFACT_IDENTITY]: "identity", [ARTIFACT_COMMENTS]: "comment", [ARTIFACT_NOTES]: "note", [ARTIFACT_MIGRATIONS]: "ledger", migrations: "migration", [FORMAT_MIGRATIONS]: "format-migration", [FORMAT_FINDINGS]: "format-finding", [REPOSITORIES]: "registration", [COMPUTERS]: "computer" }[top]
    ?? parseRecordPath(`${RECORD_DIRECTORY}/${relative}`)?.kind;
  return STORE_FILE_BOUNDS[kind!] ?? null;
}

/**
 * Whether a store-relative path is a folder that holds files Prism writes in a record store:
 * a top folder of the layout, a folder below artifacts/ whose every name follows the artifact name form, an approval gate's resolutions folder, a repository's folder of test command records,
 * or an initiative's folder, its claims, askers, continuations, resolutions, one gate's resolutions, settings, slices, one slice, or that slice's runs.
 */
export function isStoreFolder(relative: string) {
  if (typeof relative !== "string") return false;
  const names = relative.split("/");
  if (names.length === 1) return ["initiatives", APPROVAL_ASKERS, APPROVAL_CONTINUATIONS, APPROVAL_RESOLUTIONS, COMPUTERS, ARTIFACTS, ARTIFACT_STATUS, ARTIFACT_ACCEPTED, ARTIFACT_COMMENTS, ARTIFACT_NOTES, ARTIFACT_IDENTITY, ARTIFACT_MIGRATIONS, "migrations", FORMAT_MIGRATIONS, FORMAT_FINDINGS, REPOSITORIES, TEST_COMMANDS].includes(names[0]);
  if (names[0] === TEST_COMMANDS) return names.length === 2 && COMPONENT_NAME.test(names[1]);
  if (names[0] === ARTIFACTS || names[0] === ARTIFACT_STATUS || names[0] === ARTIFACT_COMMENTS || names[0] === ARTIFACT_NOTES || names[0] === ARTIFACT_IDENTITY) return names.slice(1).every(wellFormedName);
  if (names[0] === APPROVAL_RESOLUTIONS) return names.length === 2 && ASKER_GATE.test(names[1]);
  if (names[0] !== "initiatives" || !SLUG_PATTERN.test(names[1])) return false;
  if (names.length === 2) return true;
  if (names.length === 3) return names[2] === CLAIMS || names[2] === ASKERS || names[2] === CONTINUATIONS || names[2] === RESOLUTIONS || names[2] === SETTINGS || names[2] === "slices";
  if (names[2] === RESOLUTIONS) return names.length === 4 && ASKER_GATE.test(names[3]);
  return names[2] === "slices" && SLUG_PATTERN.test(names[3]) && (names.length === 4 || (names.length === 5 && names[4] === "runs"));
}

function inside(root: string, target: string) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function projectRoot(root: string) {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw fail("invalid_project_root", "The project root must be an absolute path.");
  return realpath(root);
}

// The part of a project-relative path below .prism when the path names a record location; .prism/workflow.md and every other path stay in the project.
function storeRelative(relative: string) {
  if (typeof relative !== "string" || path.isAbsolute(relative)) return null;
  const normalized = path.posix.normalize(relative.replaceAll("\\", "/")).replace(/\/$/, "");
  return normalized === INITIATIVES || isManagedRecordFile(normalized) ? normalized.slice(RECORD_DIRECTORY.length + 1) : null;
}

const physical = (store: RecordStore, relative: string) => path.join(store.base, relative.slice(RECORD_DIRECTORY.length + 1));

/**
 * Where a project's records live: { root, base, contain, external, sync, repository }.
 * base holds what .prism holds in the project, and contain is the folder no record may resolve outside.
 * A configured store is never created or replaced by a fallback, because either would split the records of checkouts that share it.
 * A store named by its remote resolves to the clone Prism keeps of it, which the first access clones, and is then an external store like any other.
 * A checkout of an external store passes its repository name check first: repository is its accepted name, and a refused checkout, including one that names no repository, throws.
 */
export async function recordStoreOf(projectRootPath: string): Promise<RecordStore> {
  const scope = currentScope();
  if (!scope) return storeOf(projectRootPath);
  if (!scope.stores.has(projectRootPath)) scope.stores.set(projectRootPath, storeOf(projectRootPath));
  return scope.stores.get(projectRootPath)!;
}

// One burst of reads, such as one review page request, resolves each project's store once, prepares a synced store once, and resolves each folder once.
// A page reads hundreds of records, and resolving the store and its folders again for each one costs seconds where file access is slow, as on Windows.
const readScope = new AsyncLocalStorage<ReadScope>();

/** Runs `action` as one burst of record reads: what it reads is resolved as of its start, and writes it makes resolve the store again. */
export async function withRecordReads<T>(action: () => T) {
  const scope: ReadScope = { open: true, stores: new Map(), synced: new Map(), configs: new Map(), missing: new Set(), tables: new Map() };
  try {
    // The store read layers check each store's HEAD and write token once in the burst.
    return await readScope.run(scope, () => withStoreReadScope(action));
  } finally {
    // Work the burst started that outlives it, such as a background pull, reads afresh.
    scope.open = false;
    scope.stores.clear();
    scope.synced.clear();
    scope.configs.clear();
    scope.missing.clear();
    for (const table of scope.tables.values()) scopeTables.delete(table);
    scope.tables.clear();
  }
}

/** The workflow configuration of a project, read once for a burst of record reads and afresh outside one. */
async function scopedWorkflowConfig(projectRootPath: string) {
  const scope = currentScope();
  if (!scope) return readWorkflowConfig(await projectRoot(projectRootPath));
  if (!scope.configs.has(projectRootPath)) scope.configs.set(projectRootPath, projectRoot(projectRootPath).then(readWorkflowConfig));
  return scope.configs.get(projectRootPath);
}
const currentScope = () => {
  const scope = readScope.getStore();
  return scope?.open ? scope : null;
};

async function storeOf(projectRootPath: string): Promise<RecordStore> {
  const store = await resolveStore(projectRootPath);
  if (!store.external || store.checkoutless) return { ...store, repository: null };
  return { ...store, repository: await checkedRepository(store) };
}

/**
 * Where a project's records live, for a record tool's result: null in a project without a record store, else the store as .prism/workflow.md names it without credentials,
 * the folder that holds it on this machine, whether store sync is on, and the outcome and time of the latest sync, or null before the first.
 */
export async function recordStoreSummary(projectRootPath: string) {
  let store;
  try { store = await resolveStore(projectRootPath); } catch { return null; }
  if (!store.external) return null;
  const configured = (await readWorkflowConfig(store.root)).workspace?.store ?? null;
  const status = store.sync ? await readSyncStatus(store.base) : null;
  return {
    store: configured === null ? null : withoutCredentials(configured),
    folder: store.base,
    sync: store.sync ? "on" : "off",
    lastSync: status ? { state: status.state, at: status.at } : null,
    note: "This record lives in the project's record store, not in the checkout, and the store is shared with every checkout of the workspace; read and change it only through Prism's tools."
  };
}

export type RecordStore = { root: string; base: string; contain: string; external: boolean; sync: boolean; checkoutless?: boolean; repository?: string | null };
// epoch counts the drops of a folder table, so a check that began before a drop on its path records nothing in it.
export type FolderChecks = { folders: Set<string>; missing: Set<string>; reals: Map<string, string>; epoch?: { n: number } };
type ReadScope = { open: boolean; stores: Map<string, Promise<RecordStore>>; synced: Map<string, Promise<void>>; configs: Map<string, Promise<any>>; missing: Set<string>; tables: Map<string, FolderTable> };
type ToolCall = { roots: Set<string>; open: boolean; writes: Map<string, Set<unknown>>; formats?: Map<string, Promise<FormatCheck>> };

/**
 * Where a project's records live, as recordStoreOf names it, without the check of the checkout's repository name, which may register the checkout and run a sync:
 * a command that takes changes made by hand reads the store's files as they are before any sync settles them.
 */
export async function locateRecordStore(projectRootPath: string): Promise<RecordStore> {
  return resolveStore(projectRootPath);
}

// An external store's files are read and written through its read layer, which this makes known by the store's folder.
function withLayer(store: RecordStore): RecordStore {
  storeReads(store.base);
  return store;
}

const previewNeedsRemote = (what: string) => `${what}, and this Prism is a preview of a pull request, which uses only the prepared clone of a record store named by a Git remote, so it reads and writes no record here.`;

// A preview writes no record into a checkout, so a project without a store has no records there.
const previewNeedsStore = () => previewNeedsRemote("This project names no record store and keeps its records in the checkout");

// A store without a checkout, such as an added workspace's, is served in a preview only through a managed clone of the preview's stores folder,
// so an added folder store, which is the person's own folder, is never read or written by a preview.
async function previewCheckoutlessRefusal(checkoutless: { base: string; label: string }) {
  if (!inPreview()) return null;
  const stores = await realpath(managedStoresDirectory()).catch(() => path.resolve(managedStoresDirectory()));
  if (path.dirname(checkoutless.base) === stores) return null;
  return previewNeedsRemote(`The record store ${withoutCredentials(checkoutless.label)} is the folder ${checkoutless.base}, not a managed clone of this preview's stores folder`);
}

async function resolveStore(projectRootPath: string): Promise<RecordStore> {
  const store = await locateStore(projectRootPath);
  // Every write of Prism to an external store's shared files is recorded first, also while its sync is off, so a later sync commits only those.
  if (store.external) registerOwnWriteStore(store.base);
  return store;
}

async function locateStore(projectRootPath: string): Promise<RecordStore> {
  const root = await projectRoot(projectRootPath);
  // A preview whose channel.json cannot be read knows no pull request, so it has no preview branch to sync and uses no store at all.
  const channel = pluginChannel();
  if (channel.channel === "preview" && channel.pullRequest === null) throw fail("store_unavailable", unreadableChannelReason());
  const checkoutless = checkoutlessRoots.get(root);
  if (checkoutless) {
    const refused = await previewCheckoutlessRefusal(checkoutless);
    if (refused) throw fail("store_unavailable", refused, { store: withoutCredentials(checkoutless.label) });
    return withLayer({ root, base: checkoutless.base, contain: checkoutless.base, external: true, sync: checkoutless.sync, checkoutless: true });
  }
  const config = await readWorkflowConfig(root);
  const { workspace } = config;
  const configured = workspace?.store ?? null;
  // A preview runs unmerged code, so it writes records only into the prepared clone of a store named by a Git remote, on its own branch, never into a checkout or a store folder.
  if (configured === null && channel.channel === "preview") throw fail("store_unavailable", previewNeedsStore());
  if (configured === null) return { root, base: path.join(root, RECORD_DIRECTORY), contain: root, external: false, sync: false };
  checkArtifactFolders(config);
  if (isRemoteStore(configured)) {
    const base = await managedRecordStore(root, configured, (message, store) => fail("store_unavailable", message, { store }));
    if (inside(root, base!) || inside(base!, root)) throw fail("store_unavailable", `The clone ${base} of the record store named under Workspace in .prism/workflow.md overlaps the project root. Keep the host's plugin data directory outside the project.`, { resolved: base });
    return withLayer({ root, base: base!, contain: base!, external: true, sync: workspace.sync === true });
  }
  // A URL of any other transport would make Git start the remote helper of its name, so it names no store, and no folder of that spelling is looked for.
  const transport = unknownTransport(configured);
  if (transport) throw fail("store_unavailable", `The record store ${withoutCredentials(configured)} named under Workspace in .prism/workflow.md is a URL of the ${transport} transport, which Prism does not reach. Name the store by an https://, http://, ssh://, git://, or file:// URL, an address such as git@host:owner/store.git, or a folder.`, { store: remoteLabel(configured) });
  if (channel.channel === "preview") throw fail("store_unavailable", previewNeedsRemote(`The record store ${configured} named under Workspace in .prism/workflow.md is a local folder`), { store: configured });
  const resolved = path.resolve(root, configured);
  const unavailable = (reason: string) => fail("store_unavailable", `The record store ${configured} named under Workspace in .prism/workflow.md resolves to ${resolved}, which ${reason}`, { store: configured, resolved });
  // A read scope takes the store's folder as an earlier read found it, until a sync that Git could not describe drops it, so a warm read looks at no folder above a store file again.
  let base = currentScope() ? locatedStores.get(resolved) : undefined;
  if (base === undefined) {
    try { base = await realpath(resolved); }
    catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) throw unavailable("does not exist. Create or clone the store there; Prism never creates it.");
      throw error;
    }
    if (!(await stat(base)).isDirectory()) throw unavailable("is not a directory. Create or clone the store there; Prism never creates it.");
    locatedStores.set(resolved, base);
  }
  if (inside(root, base)) throw unavailable("is inside the project root. Place the store outside the project, so every checkout can share it.");
  if (inside(base, root)) throw unavailable("contains the project root. Place the store beside the project, so records and project files never share a folder.");
  // A store with sync on is refused on a Git older than its sync needs, which would fail some of the sync's commands midway.
  const tooOld = workspace.sync === true ? await gitTooOld() : null;
  if (tooOld) throw unavailable(`has Store sync on. ${tooOld.replace(/; update Git\.$/, "; update Git, or turn Store sync off.")}`);
  return withLayer({ root, base, contain: base, external: true, sync: workspace.sync === true });
}

// The check runs before migration, housekeeping, and record access, so a refused checkout leaves the store and its own records as they were.
// In a synced store the check confirms a registration it writes with a sync of its own, and pushes an addition to a registration with the next sync.
// A check that a still-pending registration would decide refuses without waiting, so a check nested inside a held record lock never waits for another check's sync.
async function checkedRepository(store: RecordStore) {
  const key = `${store.root}\0${store.base}`;
  const cached = nameChecks.get(key);
  // A check still running is never checked again beside itself: its confirming sync can wait for the store's sync lock longer than the trust lasts,
  // and a second check would take its own pending registration for another's and refuse, so the trust lasts from when the check settled.
  let pending = cached && (cached.at === null || Date.now() - cached.at < MIGRATION_TTL_MS) ? cached.pending : null;
  if (!pending) {
    pending = (async () => {
      const name = (await readWorkflowConfig(store.root)).workspace?.repository ?? null;
      // A store whose format this process does not understand takes no registration: the checkout reads it under its configured name, and a later release registers it.
      const beforeWrite = async () => { await refuseFormatOf(store.base); await ensureHousekeeping(store); };
      return checkRepositoryName({ root: store.root, base: store.base, name, fail, sync: store.sync, beforeWrite }).catch((error: any) => {
        if (error instanceof StoreFormatError) return { repository: name, created: false };
        throw error;
      });
    })();
    // A refusal is trusted as long as an acceptance, so a refused checkout does not ask Git again on every operation; any other failure, and a refusal because a registration is still pending, is checked again at once.
    pending.catch((error: any) => { if ((!REPOSITORY_REFUSALS.includes(error?.code) || error?.pending === true) && nameChecks.get(key)?.pending === pending) nameChecks.delete(key); });
    const entry: { at: number | null; pending: Promise<unknown> } = { at: null, pending };
    nameChecks.set(key, entry);
    pending.then(() => { entry.at = Date.now(); }, () => { entry.at = Date.now(); });
  }
  return (await pending).repository;
}

// With a store, the move of a checkout's artifacts takes every tracked file below the Requirements, ADRs, and Plans folders, so none of them may be the project root or hold a component's folder, which would take the source tree.
const ARTIFACT_FOLDERS = Object.freeze([["requirements", "Requirements"], ["adrs", "ADRs"], ["plans", "Plans"]]);

/**
 * Refuse, with artifact_folder_invalid, a configuration with a store whose Requirements, ADRs, or Plans folder is the project root or is or holds the folder of a component declared under ## Components.
 * It reads only the parsed configuration, so it runs before Prism registers the repository or moves, removes, or writes any file; a component declaration that cannot be read names no folder here.
 */
export function checkArtifactFolders(config: any) {
  let components: any[] = [];
  try { components = readComponents(config).declared; } catch { components = []; }
  for (const [key, label] of ARTIFACT_FOLDERS) {
    const folder = config?.paths?.[key];
    if (typeof folder !== "string") continue;
    const component = folder === "" ? null : components.find((candidate) => candidate.folder === folder || candidate.folder.startsWith(`${folder}/`)) ?? null;
    if (folder !== "" && component === null) continue;
    const what = folder === "" ? "is the project root" : `${component.folder === folder ? "is" : "holds"} the folder ${component.folder} of the component ${component.name}`;
    throw fail("artifact_folder_invalid", `The ${label} folder ${JSON.stringify(folder === "" ? "." : folder)} configured under ## Paths in .prism/workflow.md ${what}, so moving its files into the record store would take the source tree; Prism moved, removed, and wrote no file. Set ${label} to a folder below the project root that holds no component's folder, or to n/a.`, { key: label, folder: folder === "" ? "." : folder, ...(component ? { component: component.name } : {}) });
  }
}

/** Whether an error means a project's records cannot be used, as an unavailable store, a refused repository name, an artifact folder that would take the source tree, or a registrations entry that is no folder of the store does, so a view hides only the records. */
export function recordsUnavailable(error: any) {
  return error?.code === "store_unavailable" || error?.code === "artifact_folder_invalid" || REPOSITORY_REFUSALS.includes(error?.code) || (error?.code === "invalid_path" && error.storeLayout === true);
}

/** Check the format of the store in folder base, noting an older one so the next write records this process's format first. */
// One tool call reads each store's format once, since it opens a store for each record it reads; work outside a tool call reads it at each check.
async function formatOf(base: string) {
  const call = toolCalls.getStore();
  const cached = call?.open ? call.formats?.get(base) : undefined;
  const pending = cached ?? checkStoreFormat(base);
  if (call?.open && !cached) (call.formats ??= new Map()).set(base, pending);
  const check = await pending;
  noteStoreFormat(base, check);
  return check;
}

/** Refuse, with store_format_newer, a change to the store in folder base while its format is newer than this process understands. */
async function refuseFormatOf(base: string) {
  const check = await formatOf(base);
  if (check.refused) throw new StoreFormatError(check);
  return check;
}

/**
 * The format check of a project's record store: { base, refused, lower, storeFormat, format, release, heldChanges }, or null in a project without a record store.
 * It resolves the store without checking or registering the checkout's repository name, so it changes no store file.
 */
export async function storeFormatOf(projectRootPath: string) {
  const store = await resolveStore(projectRootPath);
  if (!store.external) return null;
  return { base: store.base, ...await formatOf(store.base) };
}

/** Refuse, with store_format_newer, a change to a project's record store while its format is newer than this process understands; a store that cannot be resolved is left to the change to report. */
export async function refuseStoreWrites(projectRootPath: string) {
  let check;
  try { check = await storeFormatOf(projectRootPath); } catch { return; }
  if (check?.refused) throw new StoreFormatError(check);
}

/** What the sync that brought a project's held store changes in recorded, as { base, at, release, applied, saved }, or null in a project without a record store or with nothing brought in. */
export async function heldInOf(projectRootPath: string) {
  const store = await resolveStore(projectRootPath);
  if (!store.external) return null;
  const value = await readHeldIn(store.base);
  return value === null ? null : { base: store.base, ...value };
}

/** Whether a project's record store refuses writes because its format is newer than this process understands. */
export async function storeWritesRefused(projectRootPath: string) {
  return (await storeFormatOf(projectRootPath).catch(() => null))?.refused === true;
}

/**
 * The latest sync outcome of a project's record store, or null when the store does not sync or has not synced yet,
 * with savedCopies, how many copies that syncs saved still wait in the store, since a later sync's outcome says nothing of a copy an earlier one saved.
 */
export async function recordSyncStatus(projectRootPath: string) {
  const store = await recordStoreOf(projectRootPath).catch(() => null);
  const status = store?.sync ? await readSyncStatus(store.base) : null;
  return status === null ? null : { ...status, savedCopies: (await listSavedCopies(store!.base).catch(() => [])).length };
}

/**
 * Where a project's records live, for people: { kind: "project" | "folder" | "remote", label, location, sync, unavailable? }.
 * label is the store as configured, a remote without user information; location is the resolved folder or managed clone, or null when the store cannot be reached.
 */
export async function describeRecordStore(projectRootPath: string) {
  const root = await projectRoot(projectRootPath);
  // A preview whose channel.json cannot be read knows no pull request, so it has no preview branch to sync and uses no store at all.
  const channel = pluginChannel();
  if (channel.channel === "preview" && channel.pullRequest === null) throw fail("store_unavailable", unreadableChannelReason());
  const checkoutless = checkoutlessRoots.get(root);
  if (checkoutless) {
    const refused = await previewCheckoutlessRefusal(checkoutless);
    if (refused) return { kind: "remote", label: checkoutless.label, location: null, sync: false, unavailable: refused };
    return { kind: "remote", label: checkoutless.label, location: checkoutless.base, sync: checkoutless.sync };
  }
  const configured = (await readWorkflowConfig(root)).workspace?.store ?? null;
  if (configured === null) {
    if (channel.channel === "preview") return { kind: "project", label: RECORD_DIRECTORY, location: null, sync: false, unavailable: previewNeedsStore() };
    return { kind: "project", label: RECORD_DIRECTORY, location: path.join(root, RECORD_DIRECTORY), sync: false };
  }
  const kind = isRemoteStore(configured) ? "remote" : "folder";
  const label = kind === "remote" ? remoteLabel(configured) ?? "remote store" : configured;
  try {
    const store = await recordStoreOf(root);
    return { kind, label, location: store.base, sync: store.sync };
  } catch (error) {
    // A refused repository name shows as an unavailable store does, with the refusal as the reason.
    if (!recordsUnavailable(error)) throw error;
    return { kind, label, location: null, sync: false, unavailable: withoutCredentials(error.message) };
  }
}

/** Every local record version that a sync of the project's record store saved, newest first. */
export async function listRecordStoreConflicts(projectRootPath: string) {
  return listSavedConflicts((await recordStoreOf(projectRootPath)).base);
}

/** Every other copy that a sync of the project's record store saved, such as an artifact's, newest first: { path, savedAs, at }. */
export async function listRecordStoreOtherCopies(projectRootPath: string) {
  return (await listSavedCopies((await recordStoreOf(projectRootPath)).base)).filter((copy: any) => !copy.record).map(({ path, savedAs, at }: any) => ({ path, savedAs, at }));
}

/** One saved local record version of the project's record store and the record it was saved from, or null. */
export async function readRecordStoreConflict(projectRootPath: string, savedAs: any) {
  return readSavedConflict((await recordStoreOf(projectRootPath)).base, savedAs);
}

/** The physical file of a project-relative path, { root, target }: a record path maps into the record store, any other path stays under the project root. */
export async function resolveRecordFile(projectRootPath: string, relative: string) {
  const part = storeRelative(relative);
  if (part === null) return { root: projectRootPath, target: path.resolve(projectRootPath, relative) };
  const store = await recordStoreOf(projectRootPath);
  if (!store.external) return { root: projectRootPath, target: path.resolve(projectRootPath, relative) };
  return { root: store.contain, target: path.join(store.base, part) };
}

// Every existing ancestor must resolve inside the project, or inside the record store, so a symlink cannot redirect writes.
// With checks, a folder whose real path one check found is not resolved again; null checks resolve every folder.
// Without checks, a read keeps what it resolves for its read scope only, because root may be a project root, whose folders Git and hand edits change unseen:
// only a caller that names an external store's folder table keeps results beyond the scope.
// A write checks its folders again and drops the table's entries on its path first, also when it is refused, so a symlink placed since cannot redirect it or a later read.
async function assertContained(root: string, target: string, label = "the project root", checks: FolderChecks | null | undefined = undefined, { write = false } = {}) {
  if (write) storePathsChanged([target]);
  if (checks === undefined) checks = write ? null : scopeOnlyChecks(root);
  const epoch = checks?.epoch?.n;
  let current = path.dirname(target);
  while (true) {
    try {
      if (checks?.missing.has(current)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      const real = checks?.reals.get(current) ?? await realpath(current);
      if (!inside(root, real)) storePathsChanged([current]);
      if (!inside(root, real)) throw fail("invalid_path", label === "the record store" && inside(root, current) && current !== root ? `The store folder ${storeRelative_(root, current)} resolves outside the record store.` : `The record location resolves outside ${label}.`);
      if (checks?.epoch?.n === epoch) checks?.reals.set(current, real);
      return;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      checks?.missing.add(current);
      const parent = path.dirname(current);
      if (parent === current) throw fail("invalid_path", `The record location cannot be resolved inside ${label}.`);
      current = parent;
    }
  }
}

async function regularFile(target: string) {
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isFile()) throw fail("invalid_path", "A record must be a regular file.");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/**
 * The bytes of a store file, opened without following a link, or null when it does not exist; its size is checked from the opened file before any byte is read,
 * so a file above max throws artifact_too_large with tooLarge true and is never read, and its reader treats it as it treats a damaged file of its kind.
 */
export async function readStoreFileBytes(target: string, max: any) { return readBytes(target, max); }

/** The revision of a record above its kind's bound, which is never read: a hash of its size, so an update that names it replaces that damaged record and no other. */
export const oversizedRevision = (error: any) => createHash("sha256").update(`oversized:${error.size}`).digest("hex");

async function readBytes(target: string, max: any) {
  // A file of a known store is read through its read layer, which answers a file it already read while the file is the one it read.
  const kept = storeFileOf(target);
  if (kept) {
    let file;
    try { file = await kept.layer.file(kept.relative, max); }
    catch (error) {
      if (!(error instanceof StoreReadError)) throw error;
      throw fail(error.code, /is not a regular file/.test(error.message) ? "A record must be a regular file." : error.message);
    }
    if (file === null) return null;
    if (file.bytes === null) throw fail("artifact_too_large", `The record holds ${file.size} bytes, above the ${boundText(max)} that a store file of its kind may hold, so it is read as a damaged record.`, { tooLarge: true, size: file.size, bound: max });
    return file.bytes;
  }
  let handle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0)); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
    if (error.code === "ELOOP") throw fail("invalid_path", "A record must not be a symbolic link.");
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw fail("invalid_path", "A record must be a regular file.");
    if (info.size > max) throw fail("artifact_too_large", `The record holds ${info.size} bytes, above the ${boundText(max)} that a store file of its kind may hold, so it is read as a damaged record.`, { tooLarge: true, size: info.size, bound: max });
    return await handle.readFile();
  } finally { await handle.close(); }
}

async function ensureHousekeeping(store: RecordStore) {
  const directory = store.base;
  await mkdir(directory, { recursive: true });
  // A write to a store of an older format records this process's format first, so the sync that commits the write commits both.
  if (store.external) await beforeStoreWrite(directory);
  for (const [name, contents] of Object.entries<any>(HOUSEKEEPING)) {
    const target = path.join(directory, name);
    if (!(await regularFile(target))) await writeAtomically(target, contents);
  }
}

// Each legacy record found beside the Markdown it describes, paired with its .prism location.
async function legacyRecords(root: string, store: RecordStore, config: any) {
  const moves = [];
  const roadmap = roadmapPaths(config);
  if (roadmap) moves.push({ from: roadmap.record, to: ROADMAP_RECORD });
  if (config.paths.plans === null) return moves;
  let entries: any[] = [];
  try { entries = await readdir(path.join(root, config.paths.plans), { withFileTypes: true }); }
  catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  for (const entry of entries.filter((item) => item.isDirectory() && SLUG_PATTERN.test(item.name)).sort((a, b) => a.name.localeCompare(b.name))) {
    const initiative = entry.name, directory = initiativeDirectory(config, initiative);
    moves.push({ from: `${directory}/${RECORD_FILES.initiative}`, to: recordPath({ kind: "initiative", initiative }) });
    moves.push({ from: `${directory}/${RECORD_FILES.state}`, to: recordPath({ kind: "state", initiative }) });
    // The initiative directory is the root slice's folder, so its slice records belong to the root slug the record names.
    const rootSlice = await legacyRootSlice(root, store, directory!, initiative);
    const folders = [{ folder: directory, slice: rootSlice }];
    for (const child of await readdir(path.join(root, directory!), { withFileTypes: true })) {
      if (child.isDirectory() && SLUG_PATTERN.test(child.name)) folders.push({ folder: `${directory}/${child.name}`, slice: child.name });
    }
    for (const { folder, slice } of folders) {
      moves.push({ from: `${folder}/${RECORD_FILES.review}`, to: recordPath({ kind: "review", initiative, slice }) });
      const changeMap = recordPath({ kind: "change-map", initiative, slice });
      moves.push({ from: `${folder}/${RECORD_FILES["change-map"]}`, to: changeMap });
      moves.push({ from: `${folder}/${LEGACY_CHANGE_MAP}`, to: changeMap });
    }
  }
  return moves;
}

async function legacyRootSlice(root: string, store: RecordStore, directory: string, initiative: string) {
  for (const candidate of [path.join(root, directory, RECORD_FILES.initiative), physical(store, recordPath({ kind: "initiative", initiative }))]) {
    try {
      const record = parseStoreJson((await readBytes(candidate, STORE_FILE_BOUNDS.initiative))?.toString("utf8") ?? "null");
      const found = Object.entries<any>(record?.slices ?? {}).find(([, slice]) => slice?.parent === null)?.[0];
      if (found && SLUG_PATTERN.test(found)) return found;
    } catch { /* A missing or unreadable record falls back to the initiative identifier. */ }
  }
  return initiative;
}

// With a record store, the records a checkout still holds under its own .prism move into the store too.
async function inRepoRecords(root: string) {
  const moves = [];
  const visit = async (relative: string) => {
    let entries: any[] = [];
    try { entries = await readdir(path.join(root, relative), { withFileTypes: true }); }
    catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile() && entry.name.endsWith(".json")) moves.push({ from: child, to: child });
    }
  };
  if (await regularFile(path.join(root, ROADMAP_RECORD))) moves.push({ from: ROADMAP_RECORD, to: ROADMAP_RECORD });
  await visit(INITIATIVES);
  return moves;
}

async function pruneEmptyFolders(target: string) {
  let entries;
  try { entries = await readdir(target, { withFileTypes: true }); }
  catch { return; }
  for (const entry of entries) if (entry.isDirectory()) await pruneEmptyFolders(path.join(target, entry.name));
  await rmdir(target).catch(() => {});
}

async function moveRecord(root: string, store: RecordStore, move: any, report: any) {
  const source = path.join(root, move.from), target = physical(store, move.to);
  if (!(await regularFile(source))) return;
  await assertContained(root, source, "the project root", null, { write: true });
  await assertContained(store.contain, target, store.external ? "the record store" : "the project root", null, { write: true });
  if (await regularFile(target)) {
    const [left, right] = await Promise.all([readFile(source), readFile(target)]);
    if (left.equals(right)) { await rm(source, { force: true }); report.moved.push(move); return; }
    report.conflicts.push(move);
    return;
  }
  await mkdir(path.dirname(target), { recursive: true });
  // A store can sit on another file system, where rename fails, so its records are copied and then removed.
  if (store.external) { await writeAtomically(target, await readFile(source)); await rm(source, { force: true }); }
  else await rename(source, target);
  report.moved.push(move);
}

// Every record path a store ever took from a checkout, from the migration files under its migrations folder.
// Each migration writes a file of its own, so two machines never change the same file and the store's Git merge never conflicts on them.
const LEGACY_MARKER = /^[0-9a-f]{40,64}\.json$/;
const ledgers = new Map();
async function readLedger(store: RecordStore) {
  const directory = path.join(store.base, "migrations");
  let names: any[] = [];
  try { names = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort(); }
  catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  const cached = ledgers.get(store.base);
  if (cached && cached.names === names.join("\n")) return cached.ledger;
  const ledger = { records: new Set(), repositories: new Set() };
  for (const name of names) {
    let entry;
    try { entry = parseStoreJson((await readBytes(path.join(directory, name), STORE_FILE_BOUNDS.migration))?.toString("utf8") ?? "null"); }
    catch { continue; }
    // A file from before the ledger names the repository it migrated, without the paths.
    if (LEGACY_MARKER.test(name)) ledger.repositories.add(name.slice(0, -".json".length));
    for (const record of entry?.records ?? []) if (typeof record === "string") ledger.records.add(record);
    for (const conflict of entry?.conflicts ?? []) if (typeof conflict?.to === "string") ledger.records.add(conflict.to);
  }
  ledgers.set(store.base, { names: names.join("\n"), ledger });
  return ledger;
}

// Committed records exist in every checkout, so a store takes each record path only once; a later copy would bring back a record removed since.
// A marker from before the ledger names its repository by root commit, so it keeps covering that repository whether or not the checkout has a name.
async function migrateIntoStore(root: string, store: RecordStore, config: any, report: any) {
  const repository = await repositoryId(root);
  if (repository && (await readLedger(store)).repositories.has(repository)) return report;
  const candidates = async () => [...await inRepoRecords(root), ...await legacyRecords(root, store, config)];
  const fresh = async () => {
    const { records } = await readLedger(store);
    const moves = [];
    for (const move of await candidates()) if (!records.has(move.to) && await regularFile(path.join(root, move.from))) moves.push(move);
    return moves;
  };
  if (!(await fresh()).length) return report;
  await ensureHousekeeping(store);
  const lock = path.join(store.base, "migration");
  await withArtifactLock(lock, () => withFileLock(lock, async () => {
    // Records already under the project's .prism come first, so they win over a legacy copy as they do without a store.
    for (const move of await fresh()) await moveRecord(root, store, move, report);
    if (!report.moved.length && !report.conflicts.length) return;
    const at = new Date().toISOString();
    const marker = path.join(store.base, "migrations", `${at.replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}.json`);
    await mkdir(path.dirname(marker), { recursive: true });
    await assertContained(store.contain, marker, "the record store", null, { write: true });
    const records = [...new Set(report.moved.map((move: any) => move.to))];
    await writeAtomically(marker, `${JSON.stringify({ schemaVersion: 2, repository, migratedAt: at, moved: records.length, records, conflicts: report.conflicts }, null, 2)}\n`);
  }, fail, { timeoutMs: 30000 }));
  await pruneEmptyFolders(path.join(root, INITIATIVES));
  return report;
}

// The record move's report, with the store and configuration it read, which the artifact move of a tool call takes next.
async function migrate(root: string) {
  const report = { moved: [], conflicts: [] };
  const store = await recordStoreOf(root);
  const config = await readWorkflowConfig(root);
  if (store.external) {
    await migrateIntoStore(root, store, config, report);
    await noteRecordMoves(root, store, report);
    return { report, store, config };
  }
  return { report: await migrateIntoProject(root, store, config, report), store, config };
}

async function migrateIntoProject(root: string, store: RecordStore, config: any, report: any) {
  const moves = await legacyRecords(root, store, config);
  const pending: any[] = [];
  for (const move of moves) if (await regularFile(path.join(root, move.from))) pending.push(move);
  if (!pending.length) return report;
  await ensureHousekeeping(store);
  const lock = path.join(store.base, "migration");
  await withArtifactLock(lock, () => withFileLock(lock, async () => {
    for (const move of pending) await moveRecord(root, store, move, report);
  }, fail, { timeoutMs: 30000 }));
  pendingMoves.delete(root);
  await noteRecordMoves(root, store, report);
  return report;
}

// A record move made outside a tool call, such as on a review browser request, has no result to carry its report, and the shared review app runs in a process of its own,
// so its report waits in a file until the next tool call of the checkout, in any process on the machine, takes it.
// A move into a record store leaves the file in the store's sync folder, which the store's .gitignore leaves out.
// A move into the project's own .prism leaves it in Prism's machine-local folder, in a folder named by the checkout, because a file in the checkout would change it.
const RECORD_MOVE_NOTES = path.join(".prism-sync", "record-moves");
const LOCAL_RECORD_MOVE_NOTES = "record-moves";
const RECORD_MOVE_NOTE = /^\d+-[0-9a-f]{8}\.json$/;

const recordMoveNotes = (root: string, store: RecordStore) => store.external
  ? path.join(store.base, RECORD_MOVE_NOTES)
  : path.join(reviewAppDirectory(), LOCAL_RECORD_MOVE_NOTES, createHash("sha256").update(root).digest("hex").slice(0, 32));

async function noteRecordMoves(root: string, store: RecordStore, report: any) {
  if (!report.moved.length && !report.conflicts.length) return;
  const entry = { root, ...(store.external ? { store: store.base } : {}), moved: report.moved, conflicts: report.conflicts };
  if (toolCalls.getStore()?.open) { unreportedMoves.push(entry); return; }
  try {
    const directory = recordMoveNotes(root, store);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const note = path.join(directory, `${Date.now()}-${randomBytes(4).toString("hex")}.json`);
    if (store.external) await assertContained(store.contain, note, "the record store", null, { write: true });
    await writeAtomically(note, `${JSON.stringify(entry)}\n`);
  } catch {
    // A note that cannot be written leaves the report to this process's next tool result, as before.
    unreportedMoves.push(entry);
  }
}

// The reports that record moves outside a tool call left for a checkout, oldest first, each removed as it is taken, so one result of one process carries it.
async function takeRecordMoveNotes(root: string) {
  let directory, names;
  try {
    directory = recordMoveNotes(root, await recordStoreOf(root));
    names = (await readdir(directory)).filter((name) => RECORD_MOVE_NOTE.test(name)).sort();
  } catch { return []; }
  const taken = [];
  for (const name of names) {
    const note = path.join(directory, name);
    let entry;
    try { entry = parseStoreJson(await readFile(note, "utf8")); } catch { continue; }
    if (entry?.root !== root || !Array.isArray(entry.moved) || !Array.isArray(entry.conflicts)) continue;
    // Renaming the note claims it, so two processes serving the checkout never both report it.
    const claimed = path.join(directory, `.${name}.${randomBytes(4).toString("hex")}.taken`);
    try { await rename(note, claimed); } catch { continue; }
    await rm(claimed, { force: true }).catch(() => {});
    taken.push({ root, ...(typeof entry.store === "string" ? { store: entry.store } : {}), moved: entry.moved, conflicts: entry.conflicts });
  }
  await rmdir(directory).catch(() => {});
  return taken;
}

/*
 * Only a Prism tool call whose project root is a checkout moves the checkout's existing artifacts, because only its result carries the move's report.
 * Each tool call runs in a context of its own that names the project roots it resolved, and the context closes when the call returns,
 * so a review browser request, the shared review app's project list, a hook, a tool call of another checkout, and work that a tool call left running in the background read the store without moving.
 */
const toolCalls = new AsyncLocalStorage<ToolCall>();

/** Run one tool call in its own context, whose roots set lists the project roots the call names; once run settles, nothing it started moves a checkout's artifacts. */
export async function withToolCall<T>(call: ToolCall, run: () => T) {
  call.open = true;
  try { return await toolCalls.run(call, run); } finally { call.open = false; }
}

/** A new tool call context: { roots, open, writes }, where writes maps each store file that the call's update_artifact wrote to the versions it wrote there. */
export const toolCallContext = (): ToolCall => ({ roots: new Set(), open: false, writes: new Map() });

/** Note a store file and the version that an update_artifact of the current tool call wrote there, so finishing a move in that call does not keep a moved file whose artifact the call updated. */
export function noteToolCallWrite(target: string, version: any) {
  const call = toolCalls.getStore();
  if (!call?.open || !call.writes) return;
  call.writes.set(target, new Set([...call.writes.get(target) ?? [], version]));
}

/** Name a project root of the current tool call, whose first store access in the call may move the checkout's artifacts. */
export function nameToolCallRoot(root: string) {
  const call = toolCalls.getStore();
  if (call?.open) call.roots.add(root);
}

/** Run outside any tool call, such as a review browser request or background work that a tool call starts, so no store access in it moves a checkout's artifacts. */
export function outsideToolCall<T>(run: () => T) {
  return toolCalls.exit(run);
}

const inToolCallOf = (root: string) => {
  const call = toolCalls.getStore();
  return call?.open === true && call.roots.has(root);
};

// A checkout's existing artifacts move into its repository's scope on the first access to the store of a tool call of the checkout in a server process, after its records moved,
// so a later access in the same process reports nothing again; a move that failed, or that waits for a pull, is tried again by the next tool call.
const artifactMigrations = new Map();
// Moves that wait for a pull, by checkout and store: { state, retry }, where state is the outcome of the last pull that did not complete,
// and retry is the pull, and the move right after it, that a later access started and that runs on in the background.
const deferredMoves = new Map();
// How long a later access of a deferred move waits for its retry before it proceeds, so a remote that hangs never holds up each tool call.
const RETRY_WAIT_MS = 1000;
// The sync outcomes after which the store holds what its remote held: a completed fetch and merge, whether or not the push went through, or no remote to pull from.
const PULLED = new Set(["ok", "conflicts", "push_rejected", "no_upstream", "not_a_repository"]);
// What a checkout's later accesses find once a retry in the background moved its artifacts: nothing left to move or report.
const MOVED = Promise.resolve(null);
// Decided moves whose store copies, status records, and ledger are written, as { key, root, store, outcome }: a tool call's own move, and one that a retry ran in the background.
// The checkout's files stay until a tool call of the checkout finishes the move right before it writes its result, removing them and reporting the move in that result,
// so a refused or cancelled call, or one answered after the host closed input, leaves its move to the next result that is written.
const unfinishedMoves: any[] = [];
// The checkout paths that this process's results name as moved, by checkout and store, so a file moved earlier is reported once in each process and never beside its own move.
const namedMoves = new Map();
function migrateArtifactsOnce(root: string, store: RecordStore, config: any) {
  const key = `${root}\0${store.base}`;
  if (artifactMigrations.has(key)) return artifactMigrations.get(key).then(() => null);
  const pending = (async () => {
    const { migrateArtifacts } = await import("./artifact-migration.mjs");
    return migrateArtifacts({
      root, kinds: artifactKinds(config), store: store.base, repository: store.repository!,
      named: namedMoves.get(key) ?? namedMoves.set(key, new Set()).get(key),
      // With store sync on, the move decides against the store as its own pull left it, so it reads what other machines pushed.
      pull: store.sync ? (move: any) => pullThenMove(root, store, key, move) : null,
      prepare: async ({ pulled }: { pulled: any }) => {
        // Right after a pull, the move runs while the sync holds the store's sync lock, so no sync prepares the store's files or replaces them meanwhile.
        if (!pulled) await synced(store);
        return {
          seen: await scopesOf(root, config, store),
          recordSources: new Set((await legacyRecords(root, store, config)).map((move) => move.from)),
          frozenTests: await storedFrozenTests(store)
        };
      }
    });
  })();
  artifactMigrations.set(key, pending);
  const forget = () => { if (artifactMigrations.get(key) === pending) artifactMigrations.delete(key); };
  pending.then((outcome) => {
    // A move that waits for a pull, or for an operation that Git has in progress in the checkout, is tried again by the next tool call of the checkout.
    if (outcome?.deferred || outcome?.operation) forget();
    else deferredMoves.delete(key);
    // Moves that the ledger could not confirm wait for a later access to move again.
    if (outcome?.retry) artifactMigrations.delete(key);
  }, forget);
  return pending;
}

/**
 * Complete a sync of the store and run move while the sync still holds the store's sync lock, so the move decides against the store exactly as this pull left it:
 * { pulled, state, outcome } or { pulled, state, error } with move's outcome or error, where pulled says whether the store held what its remote held, so move ran,
 * and state is the sync's outcome without Git's output.
 */
async function pullAndMove(store: RecordStore, move: any) {
  let moved: { outcome?: unknown; error?: unknown } | null = null as { outcome?: unknown; error?: unknown } | null;
  const whileLocked = async (status: any) => {
    if (PULLED.has(status?.state)) moved = await move().then((outcome: any) => ({ outcome }), (error: any) => ({ error }));
  };
  const status = await syncRecordStoreNow(store.base, { whileLocked }).catch(() => ({ state: "git_failed" }));
  const state = typeof status?.state === "string" ? status.state : "git_failed";
  return moved ? { pulled: true, state, ...moved } : { pulled: false, state };
}

const settledMove = (result: any) => { if (result.error) throw result.error; return result; };

/**
 * Pull the store and run the move right after the pull, as pullAndMove does; a move decides only against a pull that it completed itself, never an earlier one.
 * The first access waits for its pull. After a deferral, a later access starts one retry at a time and waits for it at most RETRY_WAIT_MS;
 * a retry that ends later runs its move in the background as soon as its pull completes, writing only the store, and the next tool call removes the checkout's files and reports them.
 */
async function pullThenMove(root: string, store: RecordStore, key: any, move: any) {
  await prepareStoreFiles(store.base).catch(() => {});
  const deferred = deferredMoves.get(key);
  if (!deferred) {
    const result = await pullAndMove(store, move);
    if (!result.pulled) deferredMoves.set(key, { state: result.state, retry: null });
    return settledMove(result);
  }
  if (!deferred.retry) {
    deferred.retry = pullAndMove(store, move).then((result) => {
      deferred.retry = null;
      if (!result.pulled) { deferred.state = result.state; return result; }
      // A move that failed, or that found an operation in progress in the checkout, is tried again by the next access, with a pull of its own.
      if (result.error || (result.outcome as any)?.operation) return result;
      if (deferredMoves.get(key) === deferred) {
        deferredMoves.delete(key);
        artifactMigrations.set(key, MOVED);
      }
      // The next tool call of the checkout whose result is written finishes the move, whether or not an access still waits for it.
      if (result.outcome) unfinishedMoves.push({ key, root, store: store.base, outcome: result.outcome });
      return { ...result, handedOff: true };
    });
  }
  let timer;
  const waited = await Promise.race([deferred.retry, new Promise((resolve) => { timer = setTimeout(resolve, RETRY_WAIT_MS, null); })]);
  clearTimeout(timer);
  if (!waited) return { pulled: false, state: deferred.state };
  if (!waited.handedOff) return settledMove(waited);
  return { pulled: true, state: waited.state, outcome: null };
}

/**
 * Finish the decided moves of the given checkouts right before the tool call writes a result that reports them, so every file a move removes is named in the result written right after:
 * each removes a checkout file only once it confirms the file against the move's ledger and the store's bytes, or bytes that writes, the call's update_artifact writes, put there,
 * and a file it cannot confirm stays in the checkout. proceed() says whether the result is still to be written; once it says no, a move stops removing files and waits for the next result.
 * A move that fails is tried again by a later access.
 */
export async function finishUnfinishedMoves(roots: Set<string>, { proceed = () => true, writes = null }: { proceed?: () => boolean; writes?: any } = {}) {
  const handoffs = unfinishedMoves.filter((handoff) => roots.has(handoff.root));
  if (!handoffs.length) return;
  const { finishedMove } = await import("./artifact-migration.mjs");
  for (const handoff of handoffs) {
    if (!proceed()) return;
    const index = unfinishedMoves.indexOf(handoff);
    if (index === -1) continue;
    unfinishedMoves.splice(index, 1);
    let outcome;
    try { outcome = await finishedMove(handoff.outcome, { proceed, writes }); }
    catch { artifactMigrations.delete(handoff.key); continue; }
    if (outcome?.interrupted) { unfinishedMoves.unshift(handoff); return; }
    // While Git has an operation in progress in the checkout, the move removes nothing: its result says that the move waits, and a later result finishes it.
    if (outcome?.pending) {
      unfinishedMoves.splice(Math.min(index, unfinishedMoves.length), 0, handoff);
      unreportedMoves.push({ root: handoff.root, store: handoff.store, moved: [], conflicts: [], artifacts: outcome.pending });
      continue;
    }
    if (outcome?.retry) artifactMigrations.delete(handoff.key);
    if (outcome) unreportedMoves.push({ root: handoff.root, store: handoff.store, moved: [], conflicts: [], artifacts: outcome });
  }
}

/**
 * The files that Git tracks under a checkout's artifact paths and that its work tree still holds, other than a frozen test of an accepted design and the record files that the record move takes,
 * as notes for people: { awaitingMove?, keptInCheckout? }, each { files, message } and left out when it counts none, where awaitingMove counts the files that a move still decides on
 * and keptInCheckout the files that a ledger keeps for a reason they still have; {} when the project has no record store, or the store or Git cannot be used.
 * It only reads, so a review browser shows what waits without moving, writing, or removing a file.
 */
export async function artifactsInCheckout(projectRootPath: string) {
  try {
    const root = await projectRoot(projectRootPath);
    const store = await recordStoreOf(root);
    if (!store.external) return {};
    const config = await readWorkflowConfig(root);
    const records = new Set((await legacyRecords(root, store, config)).map((move) => move.from));
    const frozenTests = await storedFrozenTests(store);
    const { checkoutArtifactsByMove } = await import("./artifact-migration.mjs");
    const counts = await checkoutArtifactsByMove(root, artifactKinds(config), { store: store.base, repository: store.repository!, left: (file: string) => records.has(file) || frozenTests.has(file) });
    if (!counts) return {};
    const notes: Record<string, unknown> = {};
    if (counts.waiting) {
      const files = counts.waiting, one = files === 1;
      notes.awaitingMove = { files, message: `${files} ${one ? "file" : "files"} that Git tracks under this checkout's artifact paths ${one ? "is" : "are"} still in the checkout and not in the record store. An agent's Prism tool call in this checkout moves ${one ? "it" : "them"} into the store and reports each move or why a file stays. An agent session moves the checkout's files once, so a file that Git starts tracking after that move waits for the next session.` };
    }
    if (counts.kept) {
      const files = counts.kept, one = files === 1;
      notes.keptInCheckout = { files, message: `${files} ${one ? "file" : "files"} that Git tracks under this checkout's artifact paths ${one ? "stays" : "stay"} in the checkout until a person settles ${one ? "it" : "each"}, as the report of the move that kept ${one ? "it" : "them"} gave ${one ? "its" : "each one's"} reason; no tool call is needed or waited for.` };
    }
    return notes;
  } catch {
    return {};
  }
}

// The frozen tests of every accepted design that the store's initiative records hold, as project-relative paths; an unreadable record names none.
async function storedFrozenTests(store: RecordStore) {
  const tests = new Set();
  let names: any[] = [];
  await checkListedFolder(store, path.join(store.base, "initiatives"));
  try { names = (await readdir(path.join(store.base, "initiatives"), { withFileTypes: true })).filter((entry) => entry.isDirectory() && SLUG_PATTERN.test(entry.name)).map((entry) => entry.name); }
  catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  for (const name of names) {
    let record;
    try { record = parseStoreJson((await readBytes(await checkedRecordFile(store, { kind: "initiative", initiative: name }), STORE_FILE_BOUNDS.initiative))?.toString("utf8") ?? "null"); }
    catch { continue; }
    for (const slice of Object.values<any>(record?.slices ?? {})) {
      for (const test of Array.isArray(slice?.design?.frozenTests) ? slice.design.frozenTests : []) {
        const file = normalizeArtifactPath(typeof test === "string" ? test : test?.path);
        if (file) tests.add(file);
      }
    }
  }
  return tests;
}

// Legacy records still beside their Markdown, by the .prism path each moves to: reads resolve a record there until a write moves them all.
// A record store takes a checkout's records on its first access, so only records in the project are read in place.
function legacyLocations(root: string, store: RecordStore) {
  if (store.external) return Promise.resolve(new Map());
  const cached = pendingMoves.get(root);
  if (cached && Date.now() - cached.at < MIGRATION_TTL_MS) return cached.value;
  const value = (async () => {
    const found = new Map();
    for (const move of await legacyRecords(root, store, await readWorkflowConfig(root))) {
      if (found.has(move.to) || !(await regularFile(path.join(root, move.from)).catch(() => false))) continue;
      if (!(await regularFile(path.join(root, move.to)).catch(() => true))) found.set(move.to, move.from);
    }
    return found;
  })();
  value.catch(() => pendingMoves.delete(root));
  pendingMoves.set(root, { at: Date.now(), value });
  return value;
}

/**
 * The record moves that this process's tool calls made since the last call, the record moves that accesses outside a tool call, in any process, made in the given checkouts,
 * and the artifact moves of the given checkouts, for the tool result that reports them.
 */
export async function takeMigrationReports(roots = new Set<string>()) {
  const taken = unreportedMoves.filter((report) => !report.artifacts || roots.has(report.root));
  for (const report of taken) unreportedMoves.splice(unreportedMoves.indexOf(report), 1);
  const noted = [];
  for (const root of roots) noted.push(...await takeRecordMoveNotes(root));
  return [...noted, ...taken];
}

/** Give back record moves that takeMigrationReports returned for a tool result that was never written, so the next result reports them. */
export function restoreMigrationReports(reports: any) {
  unreportedMoves.unshift(...(reports ?? []));
}

/** Move legacy records before a record update, so the update reads and locks each record where it now lives; an unusable root is left for the update to report. */
export async function moveLegacyRecords(projectRootPath: string) {
  let root;
  try { root = await projectRoot(projectRootPath); } catch { return; }
  await ensureRecords(root);
}

/**
 * Move every legacy record of a project into .prism, or into its record store, once per process, so all initiatives read from one place; only writes move records into .prism.
 * In a tool call whose project root is the checkout, the checkout's existing artifacts then move into its record store, and no other access moves them.
 */
export async function ensureRecords(root: string) {
  // A store without a checkout has no checkout records or artifacts to move in.
  if (checkoutlessRoots.has(root)) return { moved: [], conflicts: [] };
  // A store whose format this process does not understand takes no checkout's records or artifacts, and the checkout's files stay where they are.
  if ((await storeFormatOf(root).catch(() => null))?.refused) return { moved: [], conflicts: [] };
  const { report, store, config } = await recordsMoved(root);
  if (store.external && inToolCallOf(root)) {
    const artifacts = await migrateArtifactsOnce(root, store, config);
    // A decided move removes the checkout's files only right before the call writes a result that reports them; a report without removals waits for that result as it is.
    if (typeof artifacts?.finish === "function") unfinishedMoves.push({ key: `${root}\0${store.base}`, root, store: store.base, outcome: artifacts });
    else if (artifacts) unreportedMoves.push({ root, store: store.base, moved: [], conflicts: [], artifacts });
  }
  return report;
}

function recordsMoved(root: string) {
  const existing = migrations.get(root);
  if (existing && Date.now() - existing.at < MIGRATION_TTL_MS) return existing.pending;
  const pending = migrate(root).catch((error) => {
    migrations.delete(root);
    throw error;
  });
  migrations.set(root, { at: Date.now(), pending });
  return pending;
}

/** Forget recent migration and repository name checks, so the next record access looks for legacy records and checks the name again. */
export function forgetMigrations() {
  migrations.clear();
  artifactMigrations.clear();
  deferredMoves.clear();
  unfinishedMoves.length = 0;
  namedMoves.clear();
  pendingMoves.clear();
  nameChecks.clear();
}

const storeLabel = (store: RecordStore) => store.external ? "the record store" : "the project root";

// Record reads in a fetchless context, such as every read of the review app, whose timed watcher fetches for the pages it serves, start no fetch.
const fetchlessReads = new AsyncLocalStorage<boolean>();

/** Run so that no record read in it, or in work it starts, starts a background fetch of the store, while an agent's Prism server keeps fetching on its own record reads. */
export function withFetchlessReads<T>(run: () => T) {
  return fetchlessReads.run(true, run);
}

// A synced store prepares its files for syncing before any record or artifact access, pulls in the background when its last fetch is old, and record access waits while a merge replaces record files.
// A preparation that fails is tried again by the next access and by every sync, which runs it first.
async function synced(store: RecordStore) {
  if (!store.sync) return;
  await prepareStoreFiles(store.base).catch(() => {});
  if (!store.checkoutless && !fetchlessReads.getStore()) pullRecordStoreIfStale(store.base);
  await waitForStableStore(store.base);
}

// Records move into .prism only on a write, while a record store takes a checkout's records on its first access.
async function openStore(projectRootPath: string, { write = false } = {}) {
  const store = await recordStoreOf(projectRootPath);
  // A record write to a store whose format this process does not understand is refused before it changes any file, whichever work asked for it.
  if (write && store.external) await refuseFormatOf(store.base);
  const scope = write ? null : currentScope();
  if (!scope) {
    if (write || store.external) await ensureRecords(store.root);
    await synced(store);
    return store;
  }
  if (!scope.synced.has(store.base)) scope.synced.set(store.base, (async () => {
    if (store.external) await ensureRecords(store.root);
    await synced(store);
  })());
  await scope.synced.get(store.base);
  return store;
}

// The file of a record key in an opened store, after the same folder checks as a read through locate, for a reader that takes no legacy location.
async function checkedRecordFile(store: RecordStore, key: any) {
  const target = physical(store, recordPath(key));
  if (store.external) {
    const checks = scopedChecks(store.base);
    await assertUnlinked(store.base, target, checks);
    await assertContained(store.contain, target, storeLabel(store), checks);
  } else await assertContained(store.contain, target, storeLabel(store));
  return target;
}

async function locate(projectRootPath: string, key: any, options?: any) {
  const store = await openStore(projectRootPath, options);
  const relative = recordPath(key);
  const target = physical(store, relative);
  // In an external store no folder on the record's path, nor the record itself, may be a link, also one that resolves inside the store,
  // and its folder results last in the store's folder table; a write looks at every folder again.
  // A checkout's records lie in the project, whose folders a checkout or pull changes unseen, so their results last one read scope only.
  if (store.external) {
    const checks = options?.write ? null : scopedChecks(store.base);
    // A list key such as runs names a folder, so a link there is refused as a store folder.
    await assertUnlinked(store.base, target, checks, { folder: key.kind === "runs" });
    await assertContained(store.contain, target, storeLabel(store), checks);
  } else {
    // A list key's folder is resolved itself, through a name below it, so a listing never follows a link out of the project.
    await assertContained(store.contain, key.kind === "runs" ? path.join(target, "x") : target, storeLabel(store));
  }
  const located = { root: store.root, path: relative, target };
  if (key.kind === "runs" || await regularFile(target)) return { store, located };
  // Before the first write moves them, a record is read where an older Prism kept it.
  const legacy = (await legacyLocations(store.root, store)).get(relative);
  if (!legacy) return { store, located };
  const source = path.join(store.root, legacy);
  await assertContained(store.root, source);
  return { store, located: { ...located, target: source, legacy } };
}

/** Resolve a record key to its file: { root, path, target, legacy? }, where path stays the .prism address and target is the file in the project, the record store, or a legacy location. */
export async function locateRecord(projectRootPath: string, key: any) {
  return (await locate(projectRootPath, key)).located;
}

/** Read a record's bytes, or null when it does not exist; a record above its kind's bound throws artifact_too_large unread, which its reader treats as a damaged record. */
export async function readRecord(projectRootPath: string, key: any, { maxBytes = STORE_FILE_BOUNDS[key?.kind] ?? STORE_FILE_BOUNDS.artifact } = {}) {
  const { store, located } = await locate(projectRootPath, key);
  try { return { ...located, bytes: await readBytes(located.target, maxBytes) }; }
  catch (error) {
    // A store record swapped for a link after its check is refused by the open, which names it as the check would.
    if (error.code === "invalid_path" && store.external && !("legacy" in located) && (await lstat(located.target).catch(() => null))?.isSymbolicLink()) {
      throw linkedStoreFile(store.base, located.target);
    }
    throw error;
  }
}

/** Replace a record atomically. */
export async function writeRecord(projectRootPath: string, key: any, contents: any) {
  const { store, located } = await locate(projectRootPath, key, { write: true });
  await mkdir(path.dirname(located.target), { recursive: true });
  await assertContained(store.contain, located.target, storeLabel(store), null, { write: true });
  await ensureHousekeeping(store);
  await writeAtomically(located.target, contents);
  if (store.sync) scheduleRecordSync(store.base);
  return located;
}

/** Run an action while holding a record's in-process and cross-process locks. */
export async function withRecordLock(projectRootPath: string, key: any, action: any, makeError = fail, options = {}) {
  const { store, located } = await locate(projectRootPath, key, { write: true });
  await mkdir(path.dirname(located.target), { recursive: true });
  await assertContained(store.contain, located.target, storeLabel(store), null, { write: true });
  return withArtifactLock(located.target, () => withFileLock(located.target, () => action(located), makeError, options));
}

/** Remove a record's file, and its folder when that leaves it empty; returns whether a file was removed. */
export async function removeRecord(projectRootPath: string, key: any) {
  const { store, located } = await locate(projectRootPath, key, { write: true });
  await assertContained(store.contain, located.target, storeLabel(store), null, { write: true });
  if (!(await regularFile(located.target))) return false;
  // A removal is a write: a store of an older format records this process's format first, as every other write does.
  await ensureHousekeeping(store);
  try { await removeOwnFiles(located.target, { force: true }); }
  finally { storePathsWritten([located.target]); }
  await rmdir(path.dirname(located.target)).catch(() => {});
  if (store.sync) scheduleRecordSync(store.base);
  return true;
}

/** The claim records of an initiative's slices: [{ slice, bytes }], in slice order. */
export async function listClaimRecords(projectRootPath: string, initiative: string) {
  // Claims have no legacy location, so any slice's claim path names the folder in the project or the store.
  const { store, located } = await locate(projectRootPath, { kind: "claim", initiative, slice: "x" });
  const claims = await listedFiles(store, path.dirname(located.target), (name) => name.endsWith(".json") && SLUG_PATTERN.test(name.slice(0, -5)), 64 * 1024);
  return claims.map(({ name, bytes }) => ({ slice: name.slice(0, -5), bytes }));
}

// The files of a record folder that accept takes, [{ name, bytes }] in name order. A file that cannot be read is left out, or with strict throws.
// In an external store a file that is a symbolic link is refused, naming it, so a listing never follows a link or hides one.
async function listedFiles(store: RecordStore, folder: string, accept: (name: string) => boolean, max: any, { strict = false } = {}) {
  let entries: any[] = [];
  try { entries = (await readdir(folder, { withFileTypes: true })).filter((entry) => accept(entry.name)).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0); }
  catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  const files = [];
  for (const entry of entries) {
    const target = path.join(folder, entry.name);
    if (store.external && entry.isSymbolicLink()) throw linkedStoreFile(store.base, target);
    let bytes;
    try { bytes = await readBytes(target, max); }
    catch (error) {
      // An entry swapped for a link after the folder was listed is refused by the open, which names it as the listing would.
      if (store.external && error.code === "invalid_path" && (await lstat(target).catch(() => null))?.isSymbolicLink()) throw linkedStoreFile(store.base, target);
      if (strict) throw error;
      bytes = null;
    }
    if (bytes !== null) files.push({ name: entry.name, bytes });
  }
  return files;
}

/** The askings of a gate that hold a resolution record in the gate's folder, by name, for a resolution key that names the gate, in name order. */
export async function listResolutionAskings(projectRootPath: string, key: any) {
  const { located } = await locate(projectRootPath, { ...key, kind: "resolution", asking: "asking-0000000000000000" });
  return (await folderNames(path.dirname(located.target), (name: string) => name.endsWith(".json") && ASKING_NAME.test(name.slice(0, -5)), { files: true })).map((name) => name.slice(0, -5));
}

/** Add one immutable entry under a list key such as runs; an existing entry is never replaced. */
export async function appendRecord(projectRootPath: string, key: any, id: string, entry: any) {
  if (typeof id !== "string" || !ENTRY_ID.test(id)) throw fail("validation_failed", "An entry id must use letters, digits, dots, hyphens, or underscores.");
  const { store, located } = await locate(projectRootPath, key, { write: true });
  const target = path.join(located.target, `${id}.json`);
  await ensureHousekeeping(store);
  await mkdir(located.target, { recursive: true });
  await assertContained(store.contain, target, storeLabel(store), null, { write: true });
  const appended = await withArtifactLock(target, () => withFileLock(target, async () => {
    if (await regularFile(target)) throw fail("entry_exists", `The entry ${id} already exists.`);
    await writeAtomically(target, `${JSON.stringify(entry, null, 2)}\n`);
    return { ...located, path: `${located.path}/${id}.json`, target };
  }, fail));
  if (store.sync) scheduleRecordSync(store.base);
  return appended;
}

/** The format migration records of the project, in the record store when one is configured and under .prism otherwise: [{ id, bytes }] in id order. */
export async function listFormatMigrationRecords(projectRootPath: any) {
  const { store, located } = await locate(projectRootPath, { kind: "format-migration", id: "migration-00000000" });
  const records = await listedFiles(store, path.dirname(located.target), (name) => FORMAT_MIGRATION_FILE.test(name), STORE_FILE_BOUNDS["format-migration"]);
  return records.map(({ name, bytes }) => ({ id: name.slice(0, -".json".length), bytes }));
}

/** The reported format finding records of the project, in the record store when one is configured and under .prism otherwise: [{ id, bytes }] in id order. */
export async function listFormatFindingRecords(projectRootPath: any) {
  const { store, located } = await locate(projectRootPath, { kind: "format-finding", id: "finding-0000000000000000" });
  const records = await listedFiles(store, path.dirname(located.target), (name) => FORMAT_FINDING_FILE.test(name), STORE_FILE_BOUNDS["format-finding"]);
  return records.map(({ name, bytes }) => ({ id: name.slice(0, -".json".length), bytes }));
}

/** The records in which the person's computers say they can run sessions, in the record store or under .prism: [{ id, bytes }] in id order. */
export async function listComputerRecords(projectRootPath: any) {
  const { store, located } = await locate(projectRootPath, { kind: "computer", id: "machine-0000000000000000" });
  const records = await listedFiles(store, path.dirname(located.target), (name) => COMPUTER_FILE.test(name), STORE_FILE_BOUNDS.computer);
  return records.map(({ name, bytes }) => ({ id: name.slice(0, -".json".length), bytes }));
}

/** List the entries of a list key in id order. */
export async function listRecordEntries(projectRootPath: string, key: any, { maxBytes = STORE_FILE_BOUNDS.runs } = {}) {
  const { store, located } = await locate(projectRootPath, key);
  const entries = await listedFiles(store, located.target, (name) => name.endsWith(".json") && ENTRY_ID.test(name.slice(0, -5)), maxBytes, { strict: true });
  return entries.map(({ name, bytes }) => ({ id: name.slice(0, -5), entry: parseStoreJson(bytes.toString("utf8")) }));
}

// The folder names a store listing takes from target, after the folder checks a record read makes, so a listing never names what a linked folder outside holds:
// in an external store no folder from the store down to target may be a link, and in either kind of store target itself must resolve inside the folder no record leaves.
// A write that removes what it lists checks every folder again, as every write does.
async function directoryNames(store: RecordStore, target: string, { write = false } = {}) {
  await checkListedFolder(store, target, { write });
  try { return (await readdir(target, { withFileTypes: true })).filter((entry) => entry.isDirectory() && SLUG_PATTERN.test(entry.name)).map((entry) => entry.name).sort(); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
}

async function checkListedFolder(store: RecordStore, folder: string, { write = false } = {}) {
  if (store.external) await assertUnlinked(store.base, folder);
  // The folder is resolved itself, through a name below it, because a check of a record resolves only the folders above the record.
  await assertContained(store.contain, path.join(folder, "x"), storeLabel(store), null, { write });
}

/** The initiatives that hold an initiative record or coordination state. */
export async function listInitiatives(projectRootPath: string) {
  const store = await openStore(projectRootPath);
  const ids = new Set<string>();
  for (const initiative of await directoryNames(store, physical(store, INITIATIVES))) {
    for (const kind of ["initiative", "state"]) if (await regularFile(physical(store, recordPath({ kind, initiative })))) { ids.add(initiative); break; }
  }
  for (const relative of (await legacyLocations(store.root, store)).keys()) {
    const key = parseRecordPath(relative);
    if (key?.kind === "initiative" || key?.kind === "state") ids.add(key.initiative!);
  }
  return [...ids].sort();
}

/** The roadmap entries that hold a work item's shaping record, by identifier. */
export async function listWorkItemRecords(projectRootPath: string) {
  const store = await openStore(projectRootPath);
  const ids = [];
  for (const item of await directoryNames(store, physical(store, INITIATIVES))) if (await regularFile(physical(store, recordPath({ kind: "work-item", initiative: item })))) ids.push(item);
  return ids;
}

/** The slices of an initiative that hold any record. */
export async function listSliceRecords(projectRootPath: string, initiative: string) {
  const store = await openStore(projectRootPath);
  const slices = new Set(await directoryNames(store, path.join(physical(store, INITIATIVES), requireSlug(initiative, "initiative"), "slices")));
  for (const relative of (await legacyLocations(store.root, store)).keys()) {
    const key = parseRecordPath(relative);
    if (key?.slice && key.initiative === initiative) slices.add(key.slice);
  }
  return [...slices].sort();
}

/** Remove an initiative's coordination records after its coordination ends; run entries, gate resolutions, and setting records outlive the cleanup. */
export async function removeInitiativeRecords(projectRootPath: string, initiative: string) {
  const store = await recordStoreOf(projectRootPath);
  await ensureRecords(store.root);
  await synced(store);
  const target = path.join(physical(store, INITIATIVES), requireSlug(initiative, "initiative"));
  await assertContained(store.contain, path.join(target, "x"), storeLabel(store), null, { write: true });
  // A removal is a write: it is refused while the store's format is newer, and a store of an older format records this process's format first.
  if (store.external) await refuseFormatOf(store.base);
  await ensureHousekeeping(store);
  try { await removeInitiativeFiles(store, target, initiative); }
  finally { storePathsWritten([target]); }
}

async function removeInitiativeFiles(store: RecordStore, target: string, initiative: string) {
  for (const kind of ["initiative", "state"]) await removeOwnFiles(physical(store, recordPath({ kind, initiative })), { force: true });
  await removeOwnFiles(path.join(target, CLAIMS), { recursive: true, force: true });
  await removeOwnFiles(path.join(target, ASKERS), { recursive: true, force: true });
  await removeOwnFiles(path.join(target, CONTINUATIONS), { recursive: true, force: true });
  for (const slice of await directoryNames(store, path.join(target, "slices"), { write: true })) {
    const folder = path.join(target, "slices", slice);
    for (const entry of await readdir(folder)) if (entry !== "runs") await removeOwnFiles(path.join(folder, entry), { recursive: true, force: true });
    await rmdir(folder).catch(() => {});
  }
  // Only folders left empty go, so a slice that still holds runs keeps its path.
  await rmdir(path.join(target, "slices")).catch(() => {});
  await rmdir(target).catch(() => {});
  await rmdir(physical(store, INITIATIVES)).catch(() => {});
  if (store.sync) scheduleRecordSync(store.base);
}

/** The legacy and current location of a slice's human documents: the root slice shares the initiative folder. */
export async function sliceDocumentFolder(projectRootPath: string, initiative: string, slice: string) {
  const root = await projectRoot(projectRootPath);
  const config = await readWorkflowConfig(root);
  const directory = initiativeDirectory(config, requireSlug(initiative, "initiative"));
  if (directory === null) return null;
  requireSlug(slice, "slice");
  const store = await recordStoreOf(root);
  // A record behind a linked folder or outside the store is not taken, so the identifier convention decides.
  const bytes = await checkedRecordFile(store, { kind: "initiative", initiative }).then((target) => readBytes(target, STORE_FILE_BOUNDS.initiative)).catch(() => null);
  let rootSlice = initiative;
  try {
    const found = bytes && Object.entries<any>(parseStoreJson(bytes.toString("utf8"))?.slices ?? {}).find(([, value]) => value?.parent === null)?.[0];
    if (found) rootSlice = found;
  } catch { /* An unreadable record keeps the identifier convention. */ }
  return slice === rootSlice ? directory : `${directory}/${slice}`;
}

/** Map a stored legacy record path, such as an older review's change map, to the key it now lives under. */
export async function keyOfPath(projectRootPath: string, relative: string) {
  const direct = parseRecordPath(relative);
  if (direct) return direct;
  const root = await projectRoot(projectRootPath);
  const config = await readWorkflowConfig(root);
  const roadmap = roadmapPaths(config);
  if (roadmap && relative === roadmap.record) return { kind: "roadmap" };
  if (config.paths.plans === null) return null;
  const prefix = `${config.paths.plans}/`;
  if (typeof relative !== "string" || !relative.startsWith(prefix)) return null;
  const parts = relative.slice(prefix.length).split("/");
  const initiative = parts[0];
  if (!SLUG_PATTERN.test(initiative ?? "")) return null;
  const name = parts.at(-1);
  if (parts.length === 2 && (name === RECORD_FILES.initiative || name === RECORD_FILES.state)) return { kind: name === RECORD_FILES.state ? "state" : "initiative", initiative };
  const kind = name === RECORD_FILES.review ? "review" : [RECORD_FILES["change-map"], LEGACY_CHANGE_MAP].includes(name!) ? "change-map" : null;
  if (!kind) return null;
  if (parts.length === 2) return { kind, initiative, slice: await legacyRootSlice(root, await recordStoreOf(root), `${config.paths.plans}/${initiative}`, initiative) };
  if (parts.length === 3 && SLUG_PATTERN.test(parts[1])) return { kind, initiative, slice: parts[1] };
  return null;
}

/** Whether two stored paths, current or legacy, name the same record. */
export async function sameRecord(projectRootPath: string, left: any, right: any) {
  if (left === right) return true;
  const [a, b] = await Promise.all([keyOfPath(projectRootPath, left), keyOfPath(projectRootPath, right)]);
  return Boolean(a && b) && recordPath(a) === recordPath(b);
}

/**
 * The store artifacts a checkout sees: { root, config, kinds, store, base, repository, scopes, all }, where base is the store's artifacts folder, scopes lists
 * the workspace scope, the repository's scope under its accepted name, and the scope of each component folder of the repository that the store holds, which the checkout writes,
 * and all lists those and every other repository folder with a valid name and its component folders, which the checkout reads, sorted by label.
 * It refuses with store_not_configured without a store, and with the store's own refusal when the store is unavailable or the repository name is refused, before it reads or writes anything else.
 */
export async function seenScopes(projectRootPath: string) {
  const root = await projectRoot(projectRootPath);
  const config = await readWorkflowConfig(root);
  // A folder that stands for a store without a checkout names no store in a configuration of its own, and reads the store's artifacts with Prism's default paths.
  if ((config.workspace?.store ?? null) === null && !checkoutlessRoots.has(root)) throw fail("store_not_configured", "This project's .prism/workflow.md names no record store under ## Workspace, so its descriptive artifacts stay in the checkout: read and edit them there with your own file tools.");
  const store = await recordStoreOf(root);
  // Within one burst of reads the store is brought in and synced once, not once for each artifact that the burst reads.
  const scope = currentScope();
  const ready = async () => { await ensureRecords(store.root); await synced(store); };
  if (!scope) await ready();
  else {
    const key = `scopes\0${store.base}`;
    if (!scope.synced.has(key)) scope.synced.set(key, ready());
    await scope.synced.get(key);
  }
  return scopesOf(root, config, store);
}

// The scopes a checkout sees in its store, read without moving records or artifacts, so the move of a checkout's artifacts can read them itself.
async function scopesOf(root: string, config: any, store: RecordStore) {
  const base = path.join(store.base, ARTIFACTS);
  // A store without a checkout belongs to no repository, so its own scope is the workspace scope alone.
  let scopes = [WORKSPACE_SCOPE];
  if (store.repository !== null) {
    const own = repositoryScope(store.repository!);
    const components = path.join(base, scopeFolder(own), "components");
    await assertUnlinked(store.base, path.join(components, "x"));
    scopes = [WORKSPACE_SCOPE, own, ...(await folderNames(components, COMPONENT_NAME)).map((name) => componentScope(store.repository!, name))];
  }
  // Agents read every scope the store holds, so the scopes of other repositories and their components are listed beside the checkout's own, which alone it writes.
  const others = [];
  for (const name of await folderNames(path.join(base, REPOSITORIES), portableRepositoryName)) {
    if (name === store.repository) continue;
    others.push(repositoryScope(name));
    for (const component of await folderNames(path.join(base, REPOSITORIES, name, "components"), COMPONENT_NAME)) others.push(componentScope(name, component));
  }
  const all = [...scopes, ...others].sort((left, right) => left.label < right.label ? -1 : left.label > right.label ? 1 : 0);
  return { root, config, kinds: artifactKinds(config), store, base, repository: store.repository, scopes, all };
}

// The sorted names of the folders in a folder, or with files its regular files, that match a name form or test, without following a link; none when the folder is missing.
async function folderNames(folder: string, form: any, { files = false } = {}) {
  const named = typeof form === "function" ? form : (name: string) => form.test(name);
  try { return (await readdir(folder, { withFileTypes: true })).filter((entry) => (files ? entry.isFile() : entry.isDirectory()) && named(entry.name)).map((entry) => entry.name).sort(); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return []; throw error; }
}

/** The scopes of a repository in a seen store, its repository scope and each component scope whose folder the store holds, or none for a name that no repository may have; a ship reads them whichever checkout ships. */
export async function repositoryScopes(seen: any, repository: string) {
  if (typeof repository !== "string" || !COMPONENT_NAME.test(repository)) return [];
  const own = repositoryScope(repository);
  const components = path.join(seen.base, scopeFolder(own), "components");
  await assertUnlinked(seen.store.base, path.join(components, "x"));
  let names: any[] = [];
  try { names = (await readdir(components, { withFileTypes: true })).filter((entry) => entry.isDirectory() && COMPONENT_NAME.test(entry.name)).map((entry) => entry.name).sort(); }
  catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  return [own, ...names.map((name) => componentScope(repository, name))];
}

// No folder between the store and an artifact may be a symbolic link, so a link placed in the store cannot redirect a read or write elsewhere.
// With checks, a folder above the target that one check found to be a folder is not looked at again; the target itself always is.
// Without checks, a read scope takes them from the store's folder table, and outside one every folder is looked at.
async function assertUnlinked(base: string, target: string, checks: FolderChecks | null | undefined = undefined, { folder = false } = {}) {
  if (checks === undefined) checks = scopedChecks(base);
  // The folder table answers only after the store's layer has taken in what another process wrote or synced, so a folder that sync changed is looked at again.
  await knownStoreReads(base)?.current();
  const epoch = checks?.epoch?.n;
  const relative = path.relative(base, target);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) throw fail("invalid_path", "The artifact location resolves outside the record store.");
  let current = base;
  const parts = relative.split(path.sep);
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const above = index < parts.length - 1;
    if (above && checks?.folders.has(current)) continue;
    if (above && checks?.missing.has(current)) return;
    let info;
    try { info = await lstat(current); }
    catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
      if (above) checks?.missing.add(current);
      return;
    }
    // A link found by any check, such as a write's, drops what the tables kept on its path, so a later read finds it too.
    if (info.isSymbolicLink()) storePathsChanged([current]);
    if (info.isSymbolicLink()) throw fail("invalid_path", `The store ${above || folder ? "folder" : "file"} ${storeRelative_(base, current)} is a symbolic link, which Prism does not follow.`);
    // A folder whose check began before a drop on its path is not kept, since the drop may have changed it after the look.
    if (above && info.isDirectory() && checks?.epoch?.n === epoch) checks?.folders.add(current);
  }
}

// A path in a store with / separators, as refusals name it.
const storeRelative_ = (base: string, target: string) => path.relative(base, target).split(path.sep).join("/");

// The refusal of a store file that is a symbolic link when it is read.
const linkedStoreFile = (base: string, target: string) => fail("invalid_path", `The store file ${storeRelative_(base, target)} is a symbolic link, which Prism does not follow.`);

/**
 * The folder table of each store, by the folder its checks start from: folders holds each folder found to be a folder and no link, and reals each folder's real path.
 * It outlives read scopes, so a read looks at no folder above a store file again while no start, sync, or write changed a path below that folder since its check,
 * and it is kept in memory only, so a newly started server checks every folder again.
 * A folder found missing is never kept beyond one read scope or one update, so a folder that appears later is always checked.
 */
// The tables live in each store's read layer, which keeps them beside the files it read.
const folderTables = {
  get size() { return storeLayers().length; },
  *[Symbol.iterator](): IterableIterator<[string, FolderTable]> { for (const layer of storeLayers()) yield [layer.base, layer.folders]; },
  *values(): IterableIterator<FolderTable> { for (const layer of storeLayers()) yield layer.folders; }
};
// The folder tables of the open read scopes, which a write or sync in the scope drops entries of as it drops those of folderTables.
const scopeTables = new Set<FolderTable>();
// The real folder of each configured store location that a read found, which read scopes take until a sync that Git could not describe drops it.
const locatedStores = new Map<string, string>();

const tableOf = (base: string) => {
  return storeReads(base).folders;
};

/**
 * The checks that one update or one pass of reads of a store shares: the store's folder table, which outlives it, and its own set of missing folders.
 * The writes of an update look at every folder again, so a table entry stands only for its reads.
 */
export const storeFolderChecks = (base: string): FolderChecks => ({ ...tableOf(base), missing: new Set() });

// The checks of the current read scope for a store, or null outside one, where every folder is looked at.
function scopedChecks(base: string): FolderChecks | null {
  const scope = currentScope();
  return scope ? { ...tableOf(base), missing: scope.missing } : null;
}

// The checks of the current read scope for a folder whose results must not outlive the scope, such as a project root, or null outside one.
function scopeOnlyChecks(root: string): FolderChecks | null {
  const scope = currentScope();
  if (!scope) return null;
  let table = scope.tables.get(root);
  if (!table) {
    scope.tables.set(root, table = { folders: new Set(), reals: new Map(), epoch: { n: 0 } });
    scopeTables.add(table);
  }
  return { ...table, missing: scope.missing };
}

/**
 * Note that the server changed, or tried to change, these absolute paths in a store, or that a sync changed them: every folder table drops each entry at or above each path and each entry below it,
 * so the next read checks those folders again. targets null drops every entry of the store at base.
 */
export function storePathsChanged(targets: string[] | null, base: string | null = null) {
  if (targets === null) {
    for (const [root, table] of folderTables) {
      if (base === null || root === base || inside(base, root) || inside(root, base)) { table.epoch.n++; table.folders.clear(); table.reals.clear(); }
    }
    for (const table of scopeTables) { table.epoch.n++; table.folders.clear(); table.reals.clear(); }
    for (const [resolved, located] of locatedStores) if (base === null || located === base) locatedStores.delete(resolved);
    return;
  }
  if (!folderTables.size && !scopeTables.size) return;
  for (const target of targets) {
    const affected = (folder: string) => folder === target || target.startsWith(`${folder}${path.sep}`) || folder.startsWith(`${target}${path.sep}`);
    // A check in flight in a table whose folders this path is at, above, or below, which began before this drop, records nothing in it.
    for (const [root, table] of folderTables) if (affected(root)) table.epoch.n++;
    for (const table of scopeTables) table.epoch.n++;
    for (const table of [...folderTables.values(), ...scopeTables]) {
      for (const folder of table.folders) if (affected(folder)) table.folders.delete(folder);
      for (const folder of table.reals.keys()) if (affected(folder)) table.reals.delete(folder);
    }
  }
}

// A sync reports the store-relative paths it changed, or null when Git could not list them, and so does a store's layer that finds another process synced it.
onStoreEntriesDropped((base: string, relatives: string[] | null) => storePathsChanged(relatives === null ? null : relatives.map((relative) => path.join(base, ...relative.split("/"))), base));
onStoreFilesChanged((base: string, relatives: string[] | null) => storePathsChanged(relatives === null ? null : relatives.map((relative) => path.join(base, ...relative.split("/"))), base));

/** Fresh checks for one pass of reads that keeps nothing beyond itself. */
export const folderChecks = (): FolderChecks => ({ folders: new Set(), missing: new Set(), reals: new Map() });

/**
 * The file of an artifact location below artifacts/ in a seen store, after checking that it stays inside the store and passes through no symbolic link.
 * fresh skips the folder checks that the seen store carries, so the check right before a write looks at every folder again.
 */
export async function resolveArtifactFile(seen: any, location: any, { fresh = false } = {}) {
  const target = path.join(seen.base, ...location.split("/"));
  if (!inside(seen.base, target) || target === seen.base) throw fail("invalid_path", "The artifact location resolves outside the store's artifacts folder.");
  const checks = fresh ? null : seen.folderChecks ?? scopedChecks(seen.store.base);
  await assertUnlinked(seen.store.base, target, checks);
  await assertContained(seen.store.contain, target, "the record store", checks);
  return target;
}

/** The file of a store-relative path below artifact-status/, artifact-accepted/, artifact-comments/, artifact-notes/, or artifact-identity/ in a seen store, after the checks that resolveArtifactFile makes. */
export async function resolveStatusFile(seen: any, relative: string, { fresh = false } = {}) {
  const folder = path.join(seen.store.base, relative.split("/")[0]);
  if (![ARTIFACT_STATUS, ARTIFACT_ACCEPTED, ARTIFACT_COMMENTS, ARTIFACT_NOTES, ARTIFACT_IDENTITY].includes(relative.split("/")[0])) throw fail("invalid_path", "A status file lies outside the store's status folders.");
  const target = path.join(seen.store.base, ...relative.split("/"));
  if (!inside(folder, target) || target === folder) throw fail("invalid_path", "The status location resolves outside the store's status folders.");
  const checks = fresh ? null : seen.folderChecks ?? scopedChecks(seen.store.base);
  await assertUnlinked(seen.store.base, target, checks);
  await assertContained(seen.store.contain, target, "the record store", checks);
  return target;
}

/**
 * A resolver of store-relative paths below the status folders for one read of many artifacts, such as one Attention read: it makes the checks that resolveStatusFile makes,
 * with each folder's checks taken from the store's folder table in a read scope, or once for the resolver's life outside one, and each file itself checked at each call.
 */
export function statusFileResolver(seen: any) {
  const checks = seen.folderChecks ?? scopedChecks(seen.store.base) ?? folderChecks();
  return (relative: string) => resolveStatusFile({ ...seen, folderChecks: checks }, relative);
}

/** The file of a ledger name below artifact-migrations/ in a seen store, after the checks that resolveArtifactFile makes. */
export async function resolveLedgerFile(seen: any, name: string) {
  if (!ARTIFACT_LEDGER_FILE.test(name)) throw fail("invalid_path", "An artifact ledger file has a time and a random suffix as its name.");
  const target = path.join(seen.store.base, ARTIFACT_MIGRATIONS, name);
  await assertUnlinked(seen.store.base, target, null);
  await assertContained(seen.store.contain, target, "the record store", null, { write: true });
  return target;
}

/**
 * Run an action that changes a seen store's artifacts while holding the store's artifact lock, so each update checks and changes the files it touches alone.
 * Options pass through to the file lock: a long action, such as the move of a checkout's artifacts, renews the lock, so no waiting process takes it as abandoned while the action runs.
 */
export async function withArtifactStoreLock(seen: any, action: any, options = {}) {
  const lock = path.join(seen.store.base, ARTIFACTS);
  await refuseFormatOf(seen.store.base);
  return withArtifactLock(lock, () => withFileLock(lock, async () => {
    await ensureHousekeeping(seen.store);
    return action();
  }, fail, options));
}

// The store functions check names, scopes, and layout and take the artifact lock, and they import this module, so they load when first used.
const storeArtifacts = () => import("./store-artifacts.mjs");

/** Whether a project-relative path is an artifact path of a project whose .prism/workflow.md names a record store, so its file lives in the store and never in the checkout. */
export async function inArtifactStore(projectRootPath: string, file: string) {
  return (await artifactPathTest(projectRootPath))(file);
}

/** A test of whether a project-relative path is an artifact path, as inArtifactStore decides, reading the configuration once; it accepts no path in a project without a store. */
export async function artifactPathTest(projectRootPath: string) {
  const config = await scopedWorkflowConfig(projectRootPath);
  if ((config.workspace?.store ?? null) === null) return () => false;
  const kinds = artifactKinds(config);
  return (file: string) => {
    const normalized = normalizeArtifactPath(file);
    if (normalized === null || normalized === "") return false;
    const address = artifactAddress(kinds, normalized);
    return address !== null && address.rest !== "";
  };
}

/**
 * The bytes of a file that Prism reads itself, such as a slice.md, a diagram, or a recovery note, or null when it does not exist:
 * an artifact path of a project with a store is read from the store, every other path from the checkout.
 */
export async function readArtifactBytes(projectRootPath: string, file: string) {
  if (await inArtifactStore(projectRootPath, file)) return (await (await storeArtifacts()).readStoreArtifact(projectRootPath, file))?.bytes ?? null;
  const root = await projectRoot(projectRootPath);
  try { return await readFile(path.resolve(root, file)); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; }
}

/** The text of a file that Prism reads itself, from the store or the checkout as readArtifactBytes decides, or null when it does not exist. */
export async function readArtifactText(projectRootPath: string, file: string) {
  return (await readArtifactBytes(projectRootPath, file))?.toString("utf8") ?? null;
}

/**
 * Change a file that Prism writes itself, such as a generated view or a recovery note: decide gets its current text, or null, and returns the text to write,
 * null to remove it, or undefined to leave it; a string stands for a decide that always writes it.
 * An artifact path of a project with a store is written through the store's checked update, in the scope that holds it, a new one in the scope that holds its nearest folder with
 * an artifact that is no generated view, else the workspace scope,
 * and every other path in the checkout, with write, which defaults to an atomic replace; with follow, a generated view also moves to the scope that holds its folder.
 * Returns { written, store }.
 * @param {string} projectRootPath @param {string} file @param {string | null | ((current: string | null) => unknown)} decide
 * @param {{ write?: (target: string, contents: string) => Promise<unknown>, follow?: boolean }} [options]
 */
export async function writeArtifactText(projectRootPath: string, file: string, decide: any, { write = writeAtomically as (target: string, text: any) => Promise<unknown>, follow = false } = {}) {
  const choose = typeof decide === "function" ? decide : () => decide;
  if (await inArtifactStore(projectRootPath, file)) return { ...(await (await storeArtifacts()).writeStoreArtifact(projectRootPath, file, choose, { follow })), store: true };
  const root = await projectRoot(projectRootPath);
  const target = path.resolve(root, file);
  if (!inside(root, target) || target === root) throw fail("invalid_path", `${file} lies outside the project root.`);
  await assertContained(root, target, "the project root", null, { write: true });
  const current = await regularFile(target) ? await readFile(target, "utf8") : null;
  const next = await choose(current);
  if (next === undefined || (next === null && current === null) || next === current) return { written: false, store: false };
  if (next === null) await rm(target, { force: true });
  else {
    await mkdir(path.dirname(target), { recursive: true });
    await assertContained(root, target, "the project root", null, { write: true });
    await write(target, next);
  }
  return { written: true, store: false };
}

/** The artifact paths the store holds below a project-relative folder, as { path, scope, kind }, or null when the project names no store, so its files are listed in the checkout. */
export async function listStoreArtifacts(projectRootPath: string, folder = "") {
  const config = await scopedWorkflowConfig(projectRootPath);
  if ((config.workspace?.store ?? null) === null) return null;
  return (await storeArtifacts()).storeArtifactPaths(projectRootPath, folder);
}
