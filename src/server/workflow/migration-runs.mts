import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomically } from "./artifact-store.mjs";
import { listFormatMigrationRecords, locateRecord, readRecord, removeRecord, storeWritesRefused, withRecordLock, writeRecord } from "./record-store.mjs";
import { syncRecordStoreNow } from "./record-store-sync.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { artifactAddress, artifactLocation, artifactPathOf, locationArtifact } from "./artifact-paths.mjs";
import { artifactKinds, readWorkflowConfig } from "./workflow-config.mjs";
import { execGit } from "../git.mjs";

// Format migration runs: Prism starts one run by itself for each set of nonconforming requirement files, ADRs, or glossaries of one type in one scope,
// the run's session proposes one format migration per artifact of the set, and finishing the run applies each ready group of linked migrations on its own and asks the person once about the rest,
// so a failure holds back only its own group and a run can end partly applied.
// The person answers each asked point on its own, and each group continues once its last point is answered, while the run's other groups keep asking.
// A run is a record of its own under format-migrations/, beside no roadmap entry, initiative, slice, claim, or gate.
// Prism launches each run's session itself, on this machine, as a launched session of the checkout whose prompt is the migrate-artifact skill and the run's id alone.

export const RUN_ID = /^run-[0-9a-f]{16}$/;
export const RUN_STATUSES = Object.freeze(["starting", "running", "waiting-for-host", "asking", "continuing", "applied", "failed", "partly-applied"]);
export const OPEN_STATUSES = new Set(["starting", "running", "continuing"]);
/** The statuses that end a run, after which it takes no further call. */
export const ENDED_STATUSES = new Set(["applied", "failed", "partly-applied"]);
const ENDED = ENDED_STATUSES;
const REASON_MAX = 500;
const MIGRATED_TYPES = new Set(["requirements", "adr", "glossary"]);
const ASKED_AGAIN = "The run asked again after the person answered.";
// The lock that serializes the start of runs in a project: a run key that no set's hash names in practice.
const START_LOCK = { kind: "format-migration", id: "run-0000000000000000" };
const LOCAL_SYNC = new Set(["no_upstream", "not_a_repository"]);

export class MigrationRunError extends Error {
  declare code: any;
  // The details a refusal carries, such as its artifacts.
  [key: string]: any;
  constructor(code: any, message: any, details = {}) {
    super(message);
    this.name = "FormatMigrationError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: any, message: any, details?: any) => new MigrationRunError(code, message, details);
const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const labelOf = (scope: any) => scope?.label ?? null;
const runKey = (id: any) => ({ kind: "format-migration", id });
const serialize = (record: any) => `${JSON.stringify(record, null, 2)}\n`;
// An artifact's identity in a run: a store artifact's location in the store where its record names one, else its path.
const placeOf = (entry: any) => typeof entry.location === "string" ? entry.location : entry.path;
const sameArtifact = (left: any, right: any) => placeOf(left) === placeOf(right) && labelOf(left.scope) === labelOf(right.scope);
export const artifactName = (entry: any) => entry.scope === null || entry.scope === undefined ? entry.path : `${entry.path} in scope ${entry.scope.label}`;

// The store's and the record store's own refusals reach the caller as run refusals with the same code, message, and details.
export async function storeRefusing(action: any) {
  try { return await action(); }
  catch (error) {
    if (error?.name === "FormatMigrationError") throw error;
    if (["ArtifactError", "RecordStoreError", "ComponentError", "ArtifactCheckError"].includes(error?.name) && typeof error.code === "string") {
      throw fail(error.code, error.message, Object.fromEntries(["store", "scopes", "path", "component", "components"].filter((key) => error[key] !== undefined).map((key) => [key, error[key]])));
    }
    throw error;
  }
}

// ---- Store locations ----

// A store artifact is one file of the store, which each checkout of a workspace may configure at a path of its own, such as two repositories that keep the workspace glossary at different paths.
// A run's record names each store artifact by its location in the store beside the path of the checkout that wrote it, and each checkout reads the record with its own path for that location,
// so every checkout finds the one run of a store file and shows its questions on its own path.
const SCOPE_KINDS = new Set(["workspace", "repository", "component"]);
const isStoreEntry = (value: any) => isRecord(value) && typeof value.path === "string" && isRecord(value.scope) && typeof value.scope.label === "string" && SCOPE_KINDS.has(value.scope.kind);

/** The artifact kinds of a checkout's configuration, or null when it has none that reads. */
async function kindsOf(root: any) {
  try { return artifactKinds(await readWorkflowConfig(root)); } catch { return null; }
}

/** A store artifact's location in the store, from a checkout's artifact kinds and the artifact's { path, scope }, or null for a path that names no store artifact there. */
export function storeLocationOf(kinds: any, entry: any) {
  if (!kinds || !isStoreEntry(entry)) return null;
  const address = artifactAddress(kinds, entry.path);
  return address ? artifactLocation(entry.scope, address) : null;
}

// Each store artifact entry of a record, mapped, at any depth: a set's artifacts, a migration's source and target, and the artifacts that questions and results name.
function mapStoreEntries(value: any, map: (entry: any) => any): any {
  if (Array.isArray(value)) return value.map((item) => mapStoreEntries(item, map));
  if (!isRecord(value)) return value;
  const mapped = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStoreEntries(item, map)]));
  return isStoreEntry(mapped) ? map(mapped) : mapped;
}

// A record as a checkout reads it: each located store artifact at this checkout's path for its location, and each one without a location given the location of its path here.
function localized(kinds: any, record: any) {
  if (!kinds) return record;
  return mapStoreEntries(record, (entry) => {
    if (typeof entry.location !== "string") {
      const location = storeLocationOf(kinds, entry);
      return location === null ? entry : { ...entry, location };
    }
    const named = locationArtifact(entry.location);
    const own = named && named.scope.label === entry.scope.label ? artifactPathOf(kinds, named.kind, named.rest ?? "") : null;
    return own === null || own === entry.path ? entry : { ...entry, path: own };
  });
}

// A record as a checkout writes it: each store artifact keeps its location, or gets the location of its path here.
function located(kinds: any, record: any) {
  if (!kinds) return record;
  return mapStoreEntries(record, (entry) => {
    if (typeof entry.location === "string") return entry;
    const location = storeLocationOf(kinds, entry);
    return location === null ? entry : { ...entry, location };
  });
}

/** Checked artifacts, each with the location in the store of a store artifact, so runs started in different checkouts of a workspace name it alike. */
export async function locatedArtifacts(projectRoot: any, checked: any) {
  const kinds = await kindsOf(projectRoot);
  return checked.map((artifact: any) => {
    const location = storeLocationOf(kinds, artifact);
    return location === null ? artifact : { ...artifact, location };
  });
}

// ---- Records ----

/**
 * Without a record store, runs live under .prism/format-migrations/ in the checkout, where they are this machine's upkeep and no change of the person's:
 * the folder ignores its own files, so a run never shows in git status beside the artifacts it migrates.
 */
async function checkoutRunFile(root: any, id: any) {
  const located = await locateRecord(root, runKey(id));
  if (!located.target.startsWith(`${path.join(root, ".prism")}${path.sep}`)) return null;
  const folder = path.dirname(located.target);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, ".gitignore"), "# Prism's format migration runs of this checkout, which stay on this machine.\n*\n", { flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
  return located.target;
}

/** A run's record, or null for an id that names none or a record that does not parse. */
export async function readRun(root: any, id: any) {
  if (typeof id !== "string" || !RUN_ID.test(id)) return null;
  const read = await readRecord(root, runKey(id));
  if (read.bytes === null) return null;
  try {
    const record = parseStoreJson(read.bytes.toString("utf8"));
    return wellFormed(record) && record.id === id ? localized(await kindsOf(root), record) : null;
  } catch {
    return null;
  }
}

const wellFormed = (record: any) => isRecord(record) && typeof record.id === "string" && RUN_ID.test(record.id) && isRecord(record.set) && Array.isArray(record.set.artifacts) && RUN_STATUSES.includes(record.status);

/** Write a run's record. */
export async function writeRun(root: any, record: any) {
  const file = await checkoutRunFile(root, record.id);
  if (file) await writeAtomically(file, serialize(record));
  else await writeRecord(root, runKey(record.id), serialize(located(await kindsOf(root), record)));
}

/** Run an action under a run's record lock. */
export const withRunLock = (root: any, id: any, action: any) => withRecordLock(root, runKey(id), action, fail);
// Proposals of every run take one shared lock before their own run's, so two runs never both see a target free and both hold it.
const PROPOSAL_LOCK = "run-ffffffffffffffff";
export const withProposalLock = (root: any, action: any) => withRunLock(root, PROPOSAL_LOCK, action);

/** A run that exists, read under its lock by the caller: refused with migration_run_unknown when no run has the id. */
export async function storedRun(root: any, id: any) {
  const record = await storeRefusing(() => readRun(root, id));
  if (!record) throw fail("migration_run_unknown", `No format migration run has the id ${JSON.stringify(String(id ?? ""))}.`, { run: id ?? null });
  return record;
}

/** Every run the project's records hold, in the record store when one is configured, oldest first. */
export async function allRuns(root: any) {
  const found = [];
  const kinds = await kindsOf(root);
  for (const { id, bytes } of await listFormatMigrationRecords(root)) {
    if (!RUN_ID.test(id)) continue;
    try {
      const record = parseStoreJson(bytes.toString("utf8"));
      if (wellFormed(record) && record.id === id) found.push(localized(kinds, record));
    } catch {
      // A damaged record names no run.
    }
  }
  return found.sort((left, right) => String(left.startedAt).localeCompare(String(right.startedAt)));
}

// ---- Sets ----

const setKey = (type: any, scope: any, formatVersion: any) => JSON.stringify([type, labelOf(scope), formatVersion]);

/**
 * The new migration sets among checked artifacts, each { path, scope, type, conforms, earlierFormat, formatVersion, version }:
 * the nonconforming requirement files, ADRs, or glossaries of one type in one scope whose { path, scope, version } no earlier run of that format version holds,
 * as [{ type, scope, formatVersion, artifacts: [{ path, scope, version }], cause }], where cause is format-update when every artifact conforms to an earlier format version.
 * Feature files are never in a set.
 */
export function findMigrationSets(runs: any, checked: any) {
  const held = new Set();
  for (const run of runs) for (const artifact of run.set.artifacts) held.add(JSON.stringify([run.set.type, run.set.formatVersion, placeOf(artifact), labelOf(artifact.scope), artifact.version]));
  const sets = new Map();
  for (const artifact of checked) {
    if (artifact.conforms || !MIGRATED_TYPES.has(artifact.type)) continue;
    if (held.has(JSON.stringify([artifact.type, artifact.formatVersion, placeOf(artifact), labelOf(artifact.scope), artifact.version]))) continue;
    const key = setKey(artifact.type, artifact.scope, artifact.formatVersion);
    if (!sets.has(key)) sets.set(key, { type: artifact.type, scope: artifact.scope, formatVersion: artifact.formatVersion, artifacts: [], earlier: true });
    const set = sets.get(key);
    if (set.artifacts.some((entry: any) => sameArtifact(entry, artifact))) continue;
    set.artifacts.push({ path: artifact.path, scope: artifact.scope, ...(typeof artifact.location === "string" ? { location: artifact.location } : {}), version: artifact.version });
    if (!artifact.earlierFormat) set.earlier = false;
  }
  return [...sets.values()].map(({ earlier, ...set }: any) => ({ ...set, artifacts: set.artifacts.sort((left: any, right: any) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0), cause: earlier ? "format-update" : "findings" }));
}

// A run's id is the hash of its set, so two machines that start a run of the same set record the same run, and the store's sync keeps the one recorded first.
const runIdOf = (set: any) => `run-${createHash("sha256").update(JSON.stringify([set.type, labelOf(set.scope), set.formatVersion, set.artifacts.map((artifact: any) => [placeOf(artifact), labelOf(artifact.scope), artifact.version])])).digest("hex").slice(0, 16)}`;

// The function that launches a run's session: launcher({ projectRoot, run }) with the run's record.
// A Prism server sets it to launchRunSession when it starts, so a module that only reads runs, such as a test's, launches nothing.
let launcher: any = null;

/** Set the function that launches each run Prism starts, or null to launch none; it runs apart from the start and its failure never reaches it. */
export function setRunLauncher(value: any) {
  launcher = typeof value === "function" ? value : null;
}

// ---- Launching ----

const LAUNCH_ENDED = "The run's session ended before the run finished: ";
const REFUSED = "Prism refused the session's last proposal: ";

/** Keep a refusal of a proposal on its run while the run is open, as { code, message, at }, so the run's failure can name it when its session ends. */
export async function recordRefusal(projectRoot: any, id: any, error: any) {
  if (["migration_run_unknown", "migration_run_closed"].includes(error.code)) return;
  const root = await realpath(projectRoot);
  await withRunLock(root, id, async () => {
    const record = await readRun(root, id);
    if (!record || !OPEN_STATUSES.has(record.status)) return;
    await writeRun(root, { ...record, refusal: { code: error.code, message: String(error.message), at: new Date().toISOString() } });
  });
}
// The statuses from which a launch that started its host makes the run running.
const LAUNCHED_FROM = new Set(["starting", "waiting-for-host"]);

/**
 * The host, coordinator choice, and access of a format migration run's session on this machine: { host, coordinator, model, access, reason },
 * with coordinator { provider, model, effort, typed } and model its model.
 * While this machine stores no choice for Prism's own runs, or stores Any available host, the run starts with Codex and DEFAULT_CODEX_MODEL
 * when Codex is available and lists that model for its default provider, and otherwise on the first available of Claude Code and Codex, in that order,
 * with its small model: Claude Code's CLAUDE_SMALL_MODEL, and Codex's first listed model whose value ends in one of CODEX_SMALL_ENDINGS, or its own default.
 * Codex's models are read as the review app reads its run options, in an app server of its own that starts no thread, and a failed read lists none.
 * A stored choice whose host is available starts that host with that choice and reads no models, and a stored host that is not found or a choice
 * that cannot be read starts the first available host with its default model, with the reason that prismRunLaunch gives, which the run keeps.
 * With no host available, host is null and reason says why for each host.
 * `models: false` skips the read of Codex's models, for a caller that only asks whether a host is available.
 * The access is read-only: the session reads artifact text that others wrote, so it gets Prism's tools, file reads, and `git log`, and nothing that writes or runs.
 * This is the only choice of a run's host, model, and access.
 */
export async function migrationRunHost(env: NodeJS.ProcessEnv = process.env, { checkout = null, models = true }: { checkout?: string | null; models?: boolean } = {}) {
  const { prismRunLaunch, readPrismRunsChoice, AUTOMATIC } = await import("../session/prism-runs.mjs");
  const { hostAvailability, HOST_DEFAULT_COORDINATOR } = await import("../session/launch-hosts.mjs");
  const stored = await readPrismRunsChoice(env);
  const unchosen = stored.state === "none" || (stored.state === "chosen" && stored.choice?.host === AUTOMATIC);
  const run = (host: string, model: string | null, reason: string | null = null, coordinator: any = { ...HOST_DEFAULT_COORDINATOR, model }) => ({ host, coordinator, model: coordinator.model, access: "read-only", reason });
  if (!unchosen) {
    const chosen = await prismRunLaunch({ checkout, env });
    if (chosen) return run(chosen.host, null, typeof chosen.reason === "string" && chosen.reason ? chosen.reason : null, chosen.coordinator);
  }
  const hosts = (await hostAvailability({ env })).filter((entry: any) => entry.host !== "antigravity");
  const found = hosts.find((entry: any) => entry.available);
  if (!found) return { host: null, coordinator: { ...HOST_DEFAULT_COORDINATOR }, model: null, access: "read-only", reason: `No host is available on this machine: ${hosts.map((entry: any) => entry.reason).join(" ")}` };
  const codex = hosts.some((entry: any) => entry.host === "codex" && entry.available);
  const listed = codex && models ? await codexModels(checkout, env) : [];
  if (listed.includes(DEFAULT_CODEX_MODEL)) return run("codex", DEFAULT_CODEX_MODEL);
  if (found.host === "claude-code") return run("claude-code", CLAUDE_SMALL_MODEL);
  return run(found.host, listed.find((value) => CODEX_SMALL_ENDINGS.some((ending) => value.endsWith(ending))) ?? null);
}

/** The Codex model that a migration run starts with while nobody chose a host and model, where Codex lists it. */
export const DEFAULT_CODEX_MODEL = "gpt-6-luna";
/** Claude Code's small model, which a run with no chosen host and model starts with on Claude Code, passed without reading Claude Code's models. */
export const CLAUDE_SMALL_MODEL = "haiku";
/** The endings of the values of Codex's small models, in the order that Codex lists them. */
export const CODEX_SMALL_ENDINGS = Object.freeze(["-luna", "-mini"]);

// The values of the visible models that Codex lists for its default provider, in its order; a read that fails or lists no models gives none.
async function codexModels(checkout: string | null, env: NodeJS.ProcessEnv) {
  const { readRunOptions } = await import("../session/run-options.mjs");
  try {
    const report = await readRunOptions({ host: "codex", purpose: "coordinator", checkout: checkout ?? process.cwd(), env });
    if (report?.state !== "ready" || report.reason) return [];
    const options = report.options.find((option: any) => option.id === "model");
    return (options?.values ?? []).map((entry: any) => entry.value).filter((value: unknown): value is string => typeof value === "string" && value.length > 0);
  } catch {
    return [];
  }
}

// Record a run's launch, its status, or both, unless the run ended: the status changes only from one of `from`, so a run that asked or failed meanwhile keeps that.
async function recordLaunch(root: any, id: any, { launch, status = null, reason = null, from = LAUNCHED_FROM }: any) {
  return withRunLock(root, id, async () => {
    const record = await readRun(root, id);
    if (!record || ENDED.has(record.status)) return record;
    const next = { ...record, ...(launch === undefined ? {} : { launch }) };
    if (status !== null && from.has(record.status)) Object.assign(next, { status, reason });
    await writeRun(root, next);
    return next;
  });
}

// Fail what an open run has not applied, unless a later session of the run took over from the one that names launch; what applied stays applied.
// With finish, each set artifact without a proposal fails with the reason, and the run is then finished as finish_migration_run finishes it.
// A run that asked keeps each group that holds an open point asked, and only the groups without one fail.
// With seen, the continuingAt of the run as the caller read it, a run that continued again since that read is left as it is.
async function failOpenRun(root: any, id: any, reason: any, { launch = null, endedAt = null, finish = false, seen = undefined }: any = {}) {
  return withRunLock(root, id, async () => {
    const record = await readRun(root, id);
    if (!record || !OPEN_STATUSES.has(record.status)) return record;
    if (launch !== null && record.launch?.id && record.launch.id !== launch) return record;
    if (seen !== undefined && (record.continuingAt ?? null) !== seen) return record;
    // A session that ended before the run continued is not the session the continuation runs, so its late report fails nothing.
    if (typeof endedAt === "string" && typeof record.continuingAt === "string" && Date.parse(record.continuingAt) >= Date.parse(endedAt)) return record;
    const now = new Date().toISOString();
    if (finish) {
      const unproposed = record.set.artifacts.filter((artifact: any) => !artifact.outcome && !proposalOf(record, artifact));
      let own = reason;
      if (unproposed.length && record.refusal?.message) {
        // A session that ended without a proposal for every artifact most likely stopped at what Prism refused, so the refusal leads its reason,
        // shortened so that the session's own end still fits.
        const refusal = failureReason(record.refusal.message);
        const room = Math.max(80, REASON_MAX - REFUSED.length - failureReason(reason).length - 1);
        own = `${REFUSED}${refusal.length <= room ? refusal : `${refusal.slice(0, room - 1)}…`} ${reason}`;
      }
      const failed = failArtifacts(record, unproposed, failureReason(own), now);
      try {
        // A continuing group that its session never proposed again fails with the session's end, and the groups that ask stay asked.
        const finished = await finishedRecord(root, failed, { ended: failureReason(reason) });
        await writeRun(root, finished);
        return finished;
      } catch (error: any) {
        // A store that refuses a write leaves what did not apply failed with that refusal, as any other end of its session would.
        const progress = (await readRun(root, id)) ?? failed;
        const next = failKeepingAsked(failArtifacts(progress, unproposed, failureReason(own), now), failureReason(`${reason} Prism could not finish the run: ${error?.message ?? error}`), now);
        await writeRun(root, next);
        return next;
      }
    }
    const next = failKeepingAsked(record, failureReason(reason), now);
    await writeRun(root, next);
    return next;
  });
}

/**
 * Launch a run's session on this machine at once, without asking anyone, on the host that migrationRunHost chooses, with the migrate-artifact prompt alone:
 * the run becomes running with launch { id, host } once the host started, with the reason why it runs on another host than the one chosen for Prism's runs,
 * or waiting-for-host with the reason when no host is available.
 * A session of the run that already runs here starts no second one. `status` is the status that a started launch records, running for a new run;
 * a continuation keeps continuing. Returns the run's record, or null for an unknown run.
 */
export async function launchMigrationRun(projectRoot: any, id: any, { env = process.env, status = "running" }: any = {}) {
  const root = await realpath(projectRoot);
  const from = status === "running" ? LAUNCHED_FROM : new Set([status]);
  const choice = await migrationRunHost(env, { checkout: root });
  if (!choice.host) return recordLaunch(root, id, { status: "waiting-for-host", reason: choice.reason, from: new Set([...from, "starting"]) });
  const { startMigrationLaunch } = await import("../session/launched-sessions.mjs");
  let started: any;
  try {
    started = await startMigrationLaunch({ projectRoot: root, migrationRun: id, host: choice.host, coordinator: choice.coordinator, access: choice.access, env });
  } catch (error) {
    if (error?.code === "launch_running") return readRun(root, id);
    if (error?.code === "host_unavailable") return recordLaunch(root, id, { status: "waiting-for-host", reason: `No host is available on this machine: ${error.message}`, from: new Set([...from, "starting"]) });
    if (typeof error?.code === "string") return failOpenRun(root, id, `${LAUNCH_ENDED}${error.message}`);
    throw error;
  }
  return recordLaunch(root, id, { launch: { id: started.launch.id, host: choice.host }, status, reason: choice.reason, from });
}

/** The launcher that a Prism server sets: it launches each run Prism starts as launchMigrationRun does. */
export const launchRunSession = ({ projectRoot, run }: any) => launchMigrationRun(projectRoot, run.id);

/**
 * The end of a run's session, by its exit, a host error, or a stop: in a run that is still starting, running, or continuing, each set artifact without a proposal
 * fails with the session's last reason, and the run is then finished as finish_migration_run finishes it, so each ready group applies and the rest asks the person,
 * except that a continuing group that still waits for its new proposal fails with the session's reason, while the groups with open points stay asked;
 * a run that asks, waits, or ended keeps its status, and so does a run that continued after the session's endedAt.
 */
export async function sessionEnded(projectRoot: any, id: any, { launch = null, reason, endedAt = null }: any) {
  const root = await realpath(projectRoot);
  return failOpenRun(root, id, `${LAUNCH_ENDED}${reason}`, { launch, endedAt, finish: true });
}

/**
 * Continue a run once the person answered the last point of a group: the run is continuing, and its session resumes with the same prompt,
 * or a new session starts on an available host when the earlier one cannot be resumed, or the run waits for a host when none is available.
 * Returns { run } as get_migration_run does, refused with migration_run_unknown or, for a run that ended, migration_run_closed.
 */
export async function continueMigrationRun(projectRoot: any, id: any, { env = process.env }: any = {}) {
  const root = await realpath(projectRoot);
  await storedRun(root, id);
  const record = await storeRefusing(() => withRunLock(root, id, async () => {
    const current = await storedRun(root, id);
    if (ENDED.has(current.status)) throw closed(current);
    const next = { ...current, status: "continuing", reason: null, refusal: null, continuingAt: new Date().toISOString() };
    await writeRun(root, next);
    return next;
  }));
  const { resumeLaunch } = await import("../session/launched-sessions.mjs");
  let resumed = false;
  if (record.launch?.id) {
    try {
      await resumeLaunch({ id: record.launch.id, env, cause: "person" });
      resumed = true;
    } catch (error) {
      // A session of the run that still runs keeps the run; any other refusal starts a new session.
      if (error?.code === "launch_running") resumed = true;
      else if (typeof error?.code !== "string") throw error;
    }
  }
  if (!resumed) await launchMigrationRun(root, id, { env, status: "continuing" });
  return { run: await storeRefusing(async () => shownRun(root, await storedRun(root, id))) };
}

/**
 * Run a failed or partly applied run again: a new run with the cause rerun for the artifacts of the run's set that still break their format at their current version,
 * confirmed as a new run is and launched as launchMigrationRun launches it, apart from the call. `by` is who asked, { name, email }.
 * Returns { run } as get_migration_run does. A run that neither failed nor partly applied, or that a rerun already follows, is refused with run_not_failed,
 * and a set whose every artifact now conforms with migration_run_conforming.
 */
export async function rerunMigration(projectRoot: any, id: any, by: any = null, { env = process.env }: any = {}) {
  const root = await realpath(projectRoot);
  const { checkTargets, contentVersion, resolveArtifacts, targetBytes } = await import("./artifact-check.mjs");
  const record = await storeRefusing(() => withRecordLock(root, START_LOCK, async () => {
    const failed = await storedRun(root, id);
    const followed = (await allRuns(root)).some((run) => run.rerunOf === id);
    const rerunnable = RERUNNABLE.has(failed.status);
    if (!rerunnable || followed) {
      throw fail("run_not_failed", `The format migration run ${id} ${!rerunnable ? `is ${failed.status}, and only a failed or partly applied run runs again` : "already runs again in a later run"}.`, { run: id, status: failed.status });
    }
    const artifacts = [];
    let formatVersion = failed.set.formatVersion;
    for (const artifact of failed.set.artifacts) {
      const entry = artifact.scope === null || artifact.scope === undefined ? artifact.path : { path: artifact.path, ...scopeInputOf(artifact.scope) };
      let resolved;
      try {
        resolved = await resolveArtifacts({ projectRoot: root, paths: [entry] });
      } catch (error) {
        if (["artifact_missing", "artifact_ambiguous", "artifact_type_unknown"].includes(error?.code)) continue;
        throw error;
      }
      const [checked] = await checkTargets(resolved.root, resolved.store, resolved.targets, { startRuns: false });
      if (!checked || checked.conforms || checked.type !== failed.set.type) continue;
      formatVersion = checked.version;
      artifacts.push({ path: checked.path, scope: checked.scope, version: contentVersion(await targetBytes(resolved.root, resolved.targets[0])) });
    }
    if (!artifacts.length) throw fail("migration_run_conforming", `Every artifact of the format migration run ${id} now conforms to its format, so no run starts again.`, { run: id });
    const now = new Date().toISOString();
    const next = {
      id: `run-${randomBytes(8).toString("hex")}`, set: { type: failed.set.type, scope: failed.set.scope, formatVersion, artifacts }, cause: "rerun", rerunOf: id,
      by: by && typeof by === "object" ? { name: String(by.name ?? ""), email: String(by.email ?? "") } : null,
      status: "starting", startedAt: now, endedAt: null, nonce: randomBytes(8).toString("hex"), migrations: [], question: null, answers: null, result: null, failure: null, nextPoint: 1
    };
    await writeRun(root, next);
    return next;
  }, fail));
  trackLaunches(root, confirmRuns(root, [record], ({ projectRoot: base, run }: any) => launchMigrationRun(base, run.id, { env }))).catch(() => {});
  return { run: await storeRefusing(() => shownRun(root, record)) };
}

/** The statuses of a run that runs again: failed, and partly applied, which runs again for the files that did not apply. */
export const RERUNNABLE = new Set(["failed", "partly-applied"]);

/**
 * Whether a later run follows a run: a rerun of it, or a later run of the same type that holds any artifact of its set,
 * so a failed or partly applied run that a later run follows no longer waits on the person.
 */
export const followedRun = (runs: any, record: any) => followingRun(runs, record) !== null;

/** The earliest later run that follows a run, as followedRun counts one, or null. */
export function followingRun(runs: any, record: any) {
  return runs.find((run: any) => run.id !== record.id && (run.rerunOf === record.id || (run.set.type === record.set.type && String(run.startedAt) > String(record.startedAt)
    && run.set.artifacts.some((artifact: any) => record.set.artifacts.some((held: any) => sameArtifact(artifact, held)))))) ?? null;
}

// ---- Answers ----

const ANSWERING = new Set(["asking", "continuing"]);

/** Whether the run takes answers: it asks or continues, and the person answers its open points. */
export const takesAnswers = (record: any) => ANSWERING.has(record?.status);

const hasAnswer = (record: any, id: any) => isRecord(record.answers?.[id]);
const askedPointsOf = (migrations: any) => migrations.flatMap((migration: any) => (migration.points ?? []).filter((point: any) => point.asked !== null && point.asked !== undefined).map((point: any) => ({ migration, point })));
const continuingAtOf = (migrations: any) => migrations.map((migration: any) => migration.continuingAt).filter((at: any) => typeof at === "string").sort()[0] ?? null;

/**
 * A run's groups with their state, as [{ id, migrations, outcome, continuingAt, continuing }]: outcome is applied or failed once every migration of the group has one, else null,
 * and a group without an outcome continues once its migrations record continuingAt, or, for a run that asked, once every asked point of it has an answer.
 */
export function groupStates(record: any) {
  return runGroups(record.migrations ?? []).map((group: any) => {
    const outcome = group.migrations.every((migration: any) => migration.outcome) ? group.migrations[0].outcome.status : null;
    const continuingAt = continuingAtOf(group.migrations);
    const asked = askedPointsOf(group.migrations);
    const continuing = outcome === null && (continuingAt !== null || (isRecord(record.question) && asked.length > 0 && asked.every(({ point }: any) => hasAnswer(record, point.id))));
    return { ...group, outcome, continuingAt, continuing };
  });
}

/**
 * The points of a run's question, in the order it asked them, each { point, number, group, answer, closed, open, outcome }:
 * a point is closed while its group continues or has an outcome, and open while it is not closed and has no answer.
 */
export function questionPoints(record: any) {
  const points = (record.question?.points ?? []).filter((point: any) => isRecord(point) && typeof point.id === "string");
  const groups = new Map<string, any>(groupStates(record).flatMap((group: any) => group.migrations.map((migration: any) => [migration.id, group])));
  return points.map((point: any, index: number) => {
    const group = groups.get(point.migration) ?? null;
    const answer = hasAnswer(record, point.id) ? record.answers[point.id] : null;
    const closed = group === null || group.outcome !== null || group.continuing;
    return { point, number: index + 1, group, answer, closed, open: !closed && answer === null, outcome: group?.outcome ?? null };
  });
}

/** Why a closed point of a run's question takes no answer, as answer_closed says it. */
export function closedReason(entry: any) {
  if (entry.outcome) return `Point ${entry.number} takes no answer: its file already ${entry.outcome}.`;
  if (entry.answer) return `Point ${entry.number} keeps the answer ${entry.answer.by?.name || "someone"} gave at ${entry.answer.at}: Prism already continues its file with it.`;
  return `Point ${entry.number} takes no answer: Prism already continues its file.`;
}

/** The migrations of a run that a group with an open point holds, which take no new proposal while it asks. */
export function askingMigrations(record: any) {
  const held = new Map();
  for (const entry of questionPoints(record)) if (entry.open) for (const migration of entry.group.migrations) held.set(migration.id, migration);
  return [...held.values()];
}

/** The revision of a run's answers: it changes with each recorded answer, each group that starts to continue or gets an outcome, and the run's status. */
export function answerRevision(record: any) {
  const state = [record.status, record.question?.askedAt ?? null, record.answers ?? null, (record.migrations ?? []).map((migration: any) => [migration.id, migration.continuingAt ?? null, migration.outcome?.status ?? null])];
  return `answers-${createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 16)}`;
}

/**
 * Record the person's answers to points of a run's question, each on its own: answers maps each named point's id to { choice, value, by, at, accepted }.
 * An answer to a point that has one replaces it, and the run's answerHistory keeps the replaced answer with replacedAt; every other point keeps what it had.
 * Each group whose last asked point the answers give starts to continue in the same write: its migrations record continuingAt, and the run becomes continuing.
 * Refused with migration_run_unknown, run_not_asking for a run that neither asks nor continues, answer_closed for a point whose group continues or has an outcome,
 * invalid_input for an id that names no point of the question, and stale_revision when revision is given and is not the run's answerRevision.
 * Returns { run, continued }, with continued true when a group started to continue.
 */
export async function answerMigrationRun(projectRoot: any, id: any, answers: any, { revision = undefined }: any = {}) {
  const root = await realpath(projectRoot);
  await storedRun(root, id);
  return storeRefusing(() => withRunLock(root, id, async () => {
    const current = await storedRun(root, id);
    if (!takesAnswers(current)) throw fail("run_not_asking", `The format migration run ${id} is ${current.status}, so it asks nothing to answer.`, { run: id, status: current.status });
    const entries = new Map<string, any>(questionPoints(current).map((entry: any) => [entry.point.id, entry]));
    const named = Object.keys(answers ?? {});
    if (!named.length) throw fail("invalid_input", "Name at least one point of the run's question to answer.", { run: id });
    for (const point of named) {
      const entry = entries.get(point);
      if (!entry) throw fail("invalid_input", `The format migration run ${id} asks no point ${point}.`, { run: id, point });
      if (entry.closed) throw fail("answer_closed", closedReason(entry), { run: id, point });
    }
    if (revision !== undefined && revision !== answerRevision(current)) throw fail("stale_revision", `The answers of the format migration run ${id} changed since the page read them.`, { run: id });
    const now = new Date().toISOString();
    const history = [...(Array.isArray(current.answerHistory) ? current.answerHistory : [])];
    for (const point of named) {
      const replaced = entries.get(point).answer;
      if (replaced) history.push({ point, choice: replaced.choice ?? null, value: replaced.value ?? null, by: replaced.by ?? null, at: replaced.at ?? null, accepted: replaced.accepted === true, replacedAt: now });
    }
    const given = Object.fromEntries(named.map((point) => [point, { ...answers[point], accepted: answers[point].accepted === true }]));
    let next = { ...current, answers: { ...(current.answers ?? {}), ...given }, answerHistory: history };
    // Each group whose last asked point this write answers starts to continue in the same write, so a continuation that never happens leaves a continuing run,
    // which the lease and the orphan check end, never an answered group that still asks.
    const starting = new Set<string>();
    for (const group of runGroups(next.migrations)) {
      if (group.migrations.some((migration: any) => migration.outcome || typeof migration.continuingAt === "string")) continue;
      const asked = askedPointsOf(group.migrations);
      if (asked.length && asked.every(({ point }: any) => hasAnswer(next, point.id)) && asked.some(({ point }: any) => named.includes(point.id))) for (const migration of group.migrations) starting.add(migration.id);
    }
    if (starting.size) {
      next = { ...next, status: "continuing", reason: null, continuingAt: now, migrations: next.migrations.map((migration: any) => starting.has(migration.id) ? { ...migration, continuingAt: now } : migration) };
    }
    await writeRun(root, next);
    return { run: next, continued: starting.size > 0 };
  }));
}

/**
 * Fail the continuing groups of a run whose continuation after the person's answer could not start, unless it ended meanwhile:
 * the run asks again while a group holds an open point, and otherwise ends; returns the run's record.
 */
export async function failContinuation(projectRoot: any, id: any, reason: any) {
  const root = await realpath(projectRoot);
  return failOpenRun(root, id, `${CONTINUATION_FAILED}${reason}`);
}

const starting = new Map();
// The launches that this process has under way, by project root, so a call on a run on this machine follows the start of its session.
const launching = new Map();

function trackLaunches(root: any, work: any) {
  const next = Promise.allSettled([launching.get(root), work]).then(() => {});
  launching.set(root, next);
  next.finally(() => { if (launching.get(root) === next) launching.delete(root); });
  return work;
}

/** Wait until the sessions that this process is launching for the project's runs have started or failed to start. */
export async function settledRunLaunches(projectRoot: any) {
  await launching.get(projectRoot)?.catch(() => {});
}

/**
 * Start one run for each new set among the checked artifacts: the returned promise settles once the runs are recorded on this machine,
 * and every failure is kept from the caller, since a set that no run holds is started by the next check.
 * The rest happens apart from the task that made the check: with store sync on, each new run is confirmed with the store's remote as a slice claim is,
 * so the run that another machine recorded first wins and an unreachable remote withdraws it, and each confirmed run's session is launched.
 */
export function startMigrationRuns(projectRoot: any, checked: any) {
  const candidates = checked.filter((artifact: any) => !artifact.conforms && MIGRATED_TYPES.has(artifact.type));
  if (!candidates.length) return Promise.resolve([]);
  const previous = starting.get(projectRoot) ?? Promise.resolve();
  const next = previous.then(() => startRuns(projectRoot, candidates)).catch(() => []);
  starting.set(projectRoot, next);
  next.finally(() => { if (starting.get(projectRoot) === next) starting.delete(projectRoot); });
  return next;
}

async function startRuns(projectRoot: any, checked: any) {
  const root = await realpath(projectRoot);
  // A store whose format this process does not understand starts no run.
  if (await storeWritesRefused(root)) return [];
  let waiting: any[] = [];
  let superseded: any[] = [];
  const started = await withRecordLock(root, START_LOCK, async () => {
    let runs = await allRuns(root);
    // An artifact has at most one open run: a run whose artifact has a newer nonconforming version, or is checked against a newer format version, ends,
    // so the new run of its set takes over, and the ended run names that run.
    superseded = await supersedeRuns(root, runs, checked);
    const ended = new Set(superseded.map((run) => run.id));
    runs = (await failOrphanedRuns(root, runs.filter((run) => !ended.has(run.id)))).filter((run) => !ended.has(run.id));
    waiting = runs.filter((run) => run.status === "waiting-for-host");
    const sets = findMigrationSets(runs, checked);
    const written = [];
    for (const set of sets) {
      const id = runIdOf(set);
      if (await readRun(root, id)) continue;
      const record = { id, set, cause: set.cause, status: "starting", startedAt: new Date().toISOString(), endedAt: null, nonce: randomBytes(8).toString("hex"), migrations: [], question: null, answers: null, result: null, failure: null, nextPoint: 1 };
      delete record.set.cause;
      await writeRun(root, record);
      written.push(record);
    }
    return written;
  }, fail);
  for (const run of superseded) if (run.launch?.id) stopRunSession(run.launch.id).catch(() => {});
  if (started.length) trackLaunches(root, confirmRuns(root, started)).catch(() => {});
  if (waiting.length && launcher) trackLaunches(root, relaunchWaiting(root, waiting)).catch(() => {});
  return started;
}

const LIVE_STATUSES = new Set(["starting", "running", "waiting-for-host", "asking", "continuing"]);
const SUPERSEDED = "An artifact of the run changed into a newer version that breaks its format, so a new run migrates that version: ";
const NEWER_FORMAT = "Prism's format for the run's artifacts moved on, so a new run migrates them to format version ";
// A run that is starting gets this long to launch its session before Prism takes its starter for gone.
const START_LEASE_MS = 5 * 60 * 1000;
const STARTER_GONE = "The run's session never started: the process that started the run ended before it launched the session.";
const CONTINUATION_FAILED = "The run could not continue after the answer: ";
const CONTINUATION_GONE = `${CONTINUATION_FAILED}the process that recorded the answer ended before it continued the run.`;

// End a live run with a reason, failing what it has not applied and keeping what applied, unless it ended meanwhile; returns the ended record, or null.
// With keepAsked, the groups that hold an open point stay asked and the run asks again.
// With seen, the continuingAt of the run as the caller read it, a run that continued again since that read is left as it is.
async function endRun(root: any, id: any, reason: any, statuses = LIVE_STATUSES, { keepAsked = false, seen = undefined }: any = {}) {
  return withRunLock(root, id, async () => {
    const record = await readRun(root, id);
    if (!record || !statuses.has(record.status)) return null;
    if (seen !== undefined && (record.continuingAt ?? null) !== seen) return null;
    const now = new Date().toISOString();
    const next = keepAsked ? failKeepingAsked(record, failureReason(reason), now) : concluded(failUnsettled(record, failureReason(reason), now), now);
    await writeRun(root, next);
    return next;
  });
}

// The live runs that hold an artifact without an outcome whose current version is another one that breaks the format, or that the check now holds to a newer format version than the run's:
// each ends, naming the artifacts and the run that now migrates them, and its session stops.
// An artifact that already applied or failed in the run is settled there, so its newer version neither ends the run nor fails the run's other files.
async function supersedeRuns(root: any, runs: any, checked: any) {
  const current = new Map();
  for (const artifact of checked) if (!artifact.conforms && MIGRATED_TYPES.has(artifact.type)) current.set(JSON.stringify([artifact.type, placeOf(artifact), labelOf(artifact.scope)]), artifact);
  const ending = [];
  for (const run of runs) {
    if (!LIVE_STATUSES.has(run.status)) continue;
    const newer = (artifact: any) => Number(artifact.formatVersion) > Number(run.set.formatVersion);
    const changed = run.set.artifacts.filter((held: any) => !held.outcome)
      .map((held: any) => ({ held, artifact: current.get(JSON.stringify([run.set.type, placeOf(held), labelOf(held.scope)])) }))
      .filter(({ held, artifact }: any) => artifact && (newer(artifact) || artifact.formatVersion === run.set.formatVersion && artifact.version !== held.version))
      .map(({ artifact }: any) => artifact);
    if (changed.length) ending.push({ run, changed, format: changed.some(newer) });
  }
  if (!ending.length) return [];
  // A run's id is its set's hash, so the sets found without the ending runs name the runs that start for them,
  // and a run that stays open, such as one a newer Prism already recorded, names itself;
  // a live run that already holds a changed artifact's current version is the one that migrates it.
  const ids = new Set(ending.map(({ run }) => run.id));
  const staying = runs.filter((run: any) => !ids.has(run.id));
  const sets = [...findMigrationSets(staying, checked).map((set: any) => ({ set, id: runIdOf(set) })), ...staying.filter((run: any) => LIVE_STATUSES.has(run.status)).map((run: any) => ({ set: run.set, id: run.id }))];
  const holds = (set: any, artifact: any) => set.formatVersion === artifact.formatVersion && set.artifacts.some((entry: any) => sameArtifact(entry, artifact) && entry.version === artifact.version);
  const ended = [];
  for (const { run, changed, format } of ending) {
    const names = changed.map(artifactName).join(", ");
    const next = [...new Set(sets.filter(({ set }: any) => set.type === run.set.type && changed.some((artifact: any) => holds(set, artifact))).map(({ id }: any) => id))];
    const by = next.length ? ` The run ${next.join(", ")} migrates ${changed.length === 1 ? "it" : "them"} now.` : "";
    const reason = format ? `${NEWER_FORMAT}${changed[0].formatVersion}: ${names}.${by}` : `${SUPERSEDED}${names}.${by}`;
    const record = await endRun(root, run.id, reason);
    if (record) ended.push(record);
  }
  return ended;
}

// Each open run whose owner is gone fails, so its set can run again: a session of this machine whose supervision was lost or that ended
// without reporting it, and a run that stayed starting without a launch past its lease. Returns the runs as they now stand.
// It decides from runs as read before each run's lock, so an answer that continued a run again since that read leaves the run to its new continuation.
export async function failOrphanedRuns(root: any, runs: any) {
  const { launchEndReason } = await import("../session/launched-sessions.mjs");
  const now = Date.now();
  const standing = [];
  for (const run of runs) {
    let reason = null;
    // A continuation that is resuming its session gets the same lease, since its session's last run ended before the resume starts the next.
    const resuming = run.status === "continuing" && now - Date.parse(run.continuingAt ?? "") <= START_LEASE_MS;
    if (OPEN_STATUSES.has(run.status) && run.launch?.id && !resuming) {
      const ended = await launchEndReason({ id: run.launch.id }).catch(() => null);
      if (ended) reason = `${LAUNCH_ENDED}${ended}`;
    } else if (run.status === "starting" && !run.launch && now - Date.parse(run.startingAt ?? run.startedAt) > START_LEASE_MS) {
      reason = STARTER_GONE;
    } else if (run.status === "continuing" && !run.launch?.id && !resuming) {
      reason = CONTINUATION_GONE;
    }
    // A continuing run whose session ended is finished as sessionEnded finishes it, so a continuing group that needs no new proposal applies.
    // A continuation that ended fails only its continuing groups, and the groups that ask stay asked.
    const seen = run.continuingAt ?? null;
    const record = reason && run.status === "continuing" && reason.startsWith(LAUNCH_ENDED) ? await failOpenRun(root, run.id, reason, { finish: true, seen })
      : reason ? await endRun(root, run.id, reason, reason === STARTER_GONE ? new Set(["starting"]) : reason === CONTINUATION_GONE ? new Set(["continuing"]) : OPEN_STATUSES, { keepAsked: true, seen }) : null;
    standing.push(record ?? run);
  }
  return standing;
}

// Stop a superseded run's session on this machine, apart from the check; a session elsewhere finds its run ended at its next call.
async function stopRunSession(id: any) {
  const { stopLaunch } = await import("../session/launched-sessions.mjs");
  await stopLaunch({ id });
}

// A check on this machine launches each run that waits for a host: the run is starting again under its lock with a nonce of this claim,
// and with store sync on the claim is confirmed with the store's remote as a new run is, so one machine alone launches it.
async function relaunchWaiting(root: any, waiting: any) {
  const claimed = [];
  for (const run of waiting) {
    const claim = await withRunLock(root, run.id, async () => {
      const current = await readRun(root, run.id);
      if (current?.status !== "waiting-for-host") return null;
      const choice = await migrationRunHost(process.env, { checkout: root, models: false });
      if (!choice.host) return null;
      const next = { ...current, status: "starting", reason: null, waitedFor: current.reason ?? null, startingAt: new Date().toISOString(), nonce: randomBytes(8).toString("hex") };
      await writeRun(root, next);
      return next;
    });
    if (claim) claimed.push(claim);
  }
  if (claimed.length) await confirmRuns(root, claimed, launcher, { withdraw: backToWaiting });
}

// A claim that an unreachable remote could not confirm waits for a host again, for the next check.
async function backToWaiting(root: any, record: any) {
  await withRunLock(root, record.id, async () => {
    const current = await readRun(root, record.id);
    if (current?.nonce === record.nonce && current.status === "starting" && !current.launch) await writeRun(root, { ...current, status: "waiting-for-host", reason: record.waitedFor ?? "No host is available on this machine." });
  });
}

// A new run that an unreachable remote could not confirm is withdrawn, and the next check starts its set again.
async function withdrawRun(root: any, record: any) {
  await withRunLock(root, record.id, async () => {
    const current = await readRun(root, record.id);
    if (current?.nonce === record.nonce && current.status === "starting" && !current.migrations.length) await removeRecord(root, runKey(record.id));
  });
}

async function confirmRuns(root: any, started: any, launch = launcher, { withdraw = withdrawRun }: any = {}) {
  const { storeSyncBase } = await import("./store-artifacts.mjs");
  const store = await storeSyncBase(root).catch(() => null);
  let confirmed = started;
  if (store?.sync) {
    const status = await syncRecordStoreNow(store.base);
    if (!LOCAL_SYNC.has(status.state) && status.state !== "ok" && status.state !== "conflicts") {
      // An unreachable remote starts nothing now.
      for (const record of started) await withdraw(root, record);
      return [];
    }
    // A run, or a claim of a waiting run, that another machine recorded first is the one that stands, and this machine launches no second session for it.
    confirmed = [];
    for (const record of started) if ((await readRun(root, record.id))?.nonce === record.nonce) confirmed.push(record);
  }
  if (launch) await Promise.all(confirmed.map((record: any) => Promise.resolve().then(() => launch({ projectRoot: root, run: record })).catch(() => {})));
  return confirmed;
}

/** Wait until the runs that checks of the project started so far are recorded. */
export async function settledRunStarts(projectRoot: any) {
  await starting.get(projectRoot)?.catch(() => {});
}

/**
 * The migration state of each checked artifact: { run, status, reason } of the latest run whose set holds it at its current version, else null,
 * with reason the run's failure or waiting reason and otherwise null, while an artifact that failed in that run is { run, status: failed, reason } with its own reason,
 * whatever the run's status; checked holds { path, scope, type, formatVersion, version }.
 */
export function migrationStates(runs: any, checked: any) {
  return checked.map((artifact: any) => {
    const holding = runs.filter((run: any) => run.set.type === artifact.type && run.set.formatVersion === artifact.formatVersion
      && run.set.artifacts.some((entry: any) => sameArtifact(entry, artifact) && entry.version === artifact.version));
    const latest = holding.at(-1);
    if (!latest) return null;
    const own = latest.set.artifacts.find((entry: any) => sameArtifact(entry, artifact) && entry.version === artifact.version)?.outcome;
    if (own?.status === "failed") return { run: latest.id, status: "failed", reason: typeof own.reason === "string" ? own.reason : null };
    return { run: latest.id, status: latest.status, reason: latest.failure?.reason ?? (typeof latest.reason === "string" ? latest.reason : null) };
  });
}

// ---- Reading ----

// A migration as a reader gets it, without the content and versions that only applying it needs.
export function shownMigration(migration: any) {
  const { content, sourceText, versions, sourceStore, targetStore, digest, ...rest } = migration;
  return rest;
}

/** A run as get_migration_run returns it, with each set artifact's current findings, or null where the artifact is gone. */
export async function shownRun(root: any, record: any) {
  const { checkArtifacts } = await import("./artifact-check.mjs");
  const artifacts = [];
  for (const artifact of record.set.artifacts) {
    let findings = null;
    try {
      const entry = artifact.scope === null ? artifact.path : { path: artifact.path, ...scopeInputOf(artifact.scope) };
      const checked = await checkArtifacts({ projectRoot: root, paths: [entry], startRuns: false });
      findings = checked.artifacts[0]?.findings ?? null;
    } catch (error) {
      if (!["artifact_missing", "artifact_ambiguous", "artifact_type_unknown"].includes(error?.code)) throw error;
    }
    artifacts.push({ ...artifact, outcome: artifact.outcome ?? null, findings });
  }
  const groups = groupIds(record.migrations);
  return {
    id: record.id, set: { ...record.set, artifacts }, format: await runFormat(record.set.type), cause: record.cause, status: record.status, startedAt: record.startedAt, endedAt: record.endedAt ?? null, launch: record.launch ?? null,
    migrations: record.migrations.map((migration: any) => ({ ...shownMigration(migration), group: groups.get(migration.id) ?? migration.id, continuingAt: migration.continuingAt ?? null, outcome: migration.outcome ?? null })),
    question: record.question ?? null, answers: record.answers ?? null, answerHistory: Array.isArray(record.answerHistory) ? record.answerHistory : [], result: record.result ?? null, failure: record.failure ?? null
  };
}

/**
 * The current format of a run's set type with its reference, { type, version, reference: { path, content } }: the plugin-relative path of the reference
 * and its exact text in the Prism that serves the call, so a run's session reads the format Prism checks its proposals against and no file.
 */
async function runFormat(type: string) {
  const { ARTIFACT_FORMATS } = await import("./artifact-formats.mjs");
  const { PLUGIN_ROOT } = await import("../plugin-root.mjs");
  const format: any = ARTIFACT_FORMATS.find((entry: any) => entry.type === type);
  if (!format) throw new Error(`No format of the type ${type}.`);
  const content = await readFile(path.join(PLUGIN_ROOT, ...format.reference.split("/")), "utf8");
  return { type: format.type, version: format.version, reference: { path: format.reference, content } };
}

/** The scope input that names a scope object, as get_artifact and check_artifacts take it. */
export const scopeInputOf = (scope: any) => scope === null || scope === undefined ? {} : scope.kind === "component" ? { scope: "component", component: scope.component } : { scope: scope.kind };

function runInput(input: any, name: any, allowed: any) {
  if (!isRecord(input)) throw fail("invalid_input", `${name} takes an object of arguments.`);
  const extra = Object.keys(input).filter((key) => !["projectRoot", ...allowed].includes(key));
  if (extra.length) throw fail("invalid_input", `${name} takes no ${extra.join(", ")}.`);
  if (typeof input.run !== "string" || !input.run) throw fail("invalid_input", "run must be a format migration run's id, run- and 16 hexadecimal digits.");
}

/** A run by id: { run }, refused with migration_run_unknown for an unknown run. */
export async function getMigrationRun(input: any) {
  runInput(input, "get_migration_run", ["run"]);
  const root = await realpath(input.projectRoot);
  const record = await storedRun(root, input.run);
  const shown = await storeRefusing(() => shownRun(root, record));
  // The run's session reads no file of the checkout and runs no Git command, so the run names the configured paths and each source's Git history.
  const config = await readWorkflowConfig(root);
  const { requirements, adrs, glossary, features } = config.paths;
  const artifacts = await Promise.all(shown.set.artifacts.map(async (artifact: any) => ({ ...artifact, history: await artifactHistory(root, artifact) })));
  return { run: { ...shown, set: { ...shown.set, artifacts }, settings: { paths: { requirements, adrs, glossary, features }, store: (config.workspace?.store ?? null) !== null } } };
}

const HISTORY_MAX = 100;

/**
 * The commits that changed an artifact of a run's set in the repository that holds it, the checkout for a checkout file and the record store for a store artifact,
 * as [{ date, subject }], newest first and at most HISTORY_MAX, following renames, or [] where that folder is no Git repository or the file has no history.
 */
async function artifactHistory(root: string, artifact: any) {
  let file: string | null = null;
  try {
    if (artifact.scope === null || artifact.scope === undefined) file = path.join(root, ...String(artifact.path).split("/"));
    else {
      const { storeArtifactFile } = await import("./store-artifacts.mjs");
      file = await storeArtifactFile(root, artifact.path, scopeInputOf(artifact.scope));
    }
  } catch {
    file = null;
  }
  if (!file) return [];
  const output: string = await new Promise((resolve) => {
    execGit(["-C", path.dirname(file!), "log", "--follow", `--max-count=${HISTORY_MAX}`, "--format=%aI%x1f%s", "--", path.basename(file!)], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve(error ? "" : stdout));
  });
  return output.split("\n").filter(Boolean).slice(0, HISTORY_MAX).map((line) => {
    const [date, ...subject] = line.split("\u001f");
    return { date, subject: subject.join("\u001f") };
  }).filter((commit) => Number.isFinite(Date.parse(commit.date)));
}

// ---- Status ----

/** Record a run's new status, with reason for a status that waits; an ended run keeps its end. Returns the record, or null for an unknown run. */
export async function setRunStatus(projectRoot: any, id: any, status: any, { reason = null }: any = {}) {
  if (!RUN_STATUSES.includes(status) || ENDED.has(status)) throw new Error(`A run's status is set to one of ${RUN_STATUSES.filter((value) => !ENDED.has(value)).join(", ")} here.`);
  const root = await realpath(projectRoot);
  return withRunLock(root, id, async () => {
    const record = await readRun(root, id);
    if (!record || ENDED.has(record.status)) return record;
    const next = { ...record, status, reason: reason ?? null };
    await writeRun(root, next);
    return next;
  });
}

const closed = (record: any) => fail("migration_run_closed", `The format migration run ${record.id} is ${record.status}, so it takes no ${record.status === "asking" ? "call until the person answers its question" : "further call"}.`, { run: record.id, status: record.status });

/** Refuse a call on a run that is not starting, running, or continuing. */
export function requireOpen(record: any) {
  if (!OPEN_STATUSES.has(record.status)) throw closed(record);
}

// ---- Groups ----

// The artifacts a migration writes, removes, or takes text from: its source and its target, each by scope label and path.
const touched = (migration: any) => [migration.source, migration.target].map((artifact: any) => JSON.stringify([labelOf(artifact.scope), artifact.path]));
const proposalOrder = (left: any, right: any) => String(left.proposedAt).localeCompare(String(right.proposedAt)) || String(left.id).localeCompare(String(right.id));

/**
 * A run's groups: each the smallest set of its proposals that holds a migration and every proposal that writes, removes, or takes text from an artifact
 * that a member writes, removes, or takes text from, as [{ id, migrations }], with id the group's first migration by proposedAt and then by id, in that order.
 */
export function runGroups(migrations: any) {
  const ordered = [...migrations].sort(proposalOrder);
  const parent = ordered.map((_, index) => index);
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]));
  const owner = new Map();
  for (const [index, migration] of ordered.entries()) {
    for (const key of touched(migration)) {
      if (owner.has(key)) {
        const [left, right] = [find(owner.get(key)), find(index)];
        if (left !== right) parent[Math.max(left, right)] = Math.min(left, right);
      } else owner.set(key, index);
    }
  }
  const groups = new Map();
  for (const [index, migration] of ordered.entries()) {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, { id: ordered[root].id, migrations: [] });
    groups.get(root).migrations.push(migration);
  }
  return [...groups.values()];
}

const groupIds = (migrations: any) => new Map(runGroups(migrations).flatMap((group: any) => group.migrations.map((migration: any) => [migration.id, group.id])));
const proposalOf = (record: any, artifact: any) => record.migrations.find((migration: any) => sameArtifact(migration.source, artifact)) ?? null;

// The record with the given migrations, and the set artifacts they migrate, given an outcome; the artifact's outcome names its migration.
// The run's result is null until a migration has an outcome, and then lists the applied migrations.
function withOutcome(record: any, migrations: any, outcome: any) {
  if (!migrations.length) return record;
  const ids = new Set(migrations.map((migration: any) => migration.id));
  return {
    ...record,
    result: record.result ?? [],
    migrations: record.migrations.map((migration: any) => ids.has(migration.id) ? { ...migration, outcome } : migration),
    set: {
      ...record.set,
      artifacts: record.set.artifacts.map((artifact: any) => {
        const migration = migrations.find((item: any) => sameArtifact(item.source, artifact));
        return migration && !artifact.outcome ? { ...artifact, outcome: { status: outcome.status, migration: migration.id, reason: outcome.reason ?? null, at: outcome.at } } : artifact;
      })
    }
  };
}

const appliedOutcome = (at: any) => ({ status: "applied", at });
const failedOutcome = (reason: any, at: any) => ({ status: "failed", reason, at });

// The record with each given set artifact failed: with every group whose proposals write, remove, or take text from it, as their source, target, or separate source,
// and the artifact itself, without a migration, when it has no proposal of its own.
function failArtifacts(record: any, artifacts: any, reason: any, at: any) {
  let next = record;
  for (const artifact of artifacts) {
    const key = JSON.stringify([labelOf(artifact.scope), artifact.path]);
    for (const group of runGroups(next.migrations)) {
      const open = group.migrations.filter((member: any) => !member.outcome);
      if (open.some((member: any) => touched(member).includes(key))) next = withOutcome(next, open, failedOutcome(reason, at));
    }
    next = { ...next, set: { ...next.set, artifacts: next.set.artifacts.map((held: any) => sameArtifact(held, artifact) && !held.outcome ? { ...held, outcome: { status: "failed", migration: null, reason, at } } : held) } };
  }
  return next;
}

// The record with every migration and set artifact that has no outcome failed with the reason, and the applied ones kept.
function failUnsettled(record: any, reason: any, at: any) {
  const failed = withOutcome(record, record.migrations.filter((migration: any) => !migration.outcome), failedOutcome(reason, at));
  return failArtifacts(failed, failed.set.artifacts.filter((artifact: any) => !artifact.outcome), reason, at);
}

// The record with every migration and set artifact that has no outcome failed with the reason, except the groups that hold an open point:
// they stay asked and the run asks again, and once none holds one the run ends as concluded ends it.
function failKeepingAsked(record: any, reason: any, at: any) {
  const asking = new Set(askingMigrations(record).map((migration: any) => migration.id));
  if (!asking.size) return concluded(failUnsettled(record, reason, at), at);
  const failed = withOutcome(record, record.migrations.filter((migration: any) => !migration.outcome && !asking.has(migration.id)), failedOutcome(reason, at));
  const next = failArtifacts(failed, failed.set.artifacts.filter((artifact: any) => !artifact.outcome && !asking.has(proposalOf(failed, artifact)?.id)), reason, at);
  return { ...next, status: "asking", reason: null };
}

/**
 * The record ended once every set artifact has an outcome: applied when every one applied, failed when none applied, and partly-applied otherwise,
 * with failure the one reason of every failed artifact, or each failed artifact's name and reason in the set's order; a run that still lacks an outcome is returned as it is.
 */
function concluded(record: any, at: any) {
  const artifacts = record.set.artifacts;
  if (!artifacts.every((artifact: any) => artifact.outcome)) return record;
  const failed = artifacts.filter((artifact: any) => artifact.outcome.status === "failed");
  const status = !failed.length ? "applied" : failed.length === artifacts.length ? "failed" : "partly-applied";
  const reasons = new Set(failed.map((artifact: any) => artifact.outcome.reason));
  const reason = reasons.size === 1 ? failed[0].outcome.reason : failed.map((artifact: any) => `${artifactName(artifact)}: ${artifact.outcome.reason}`).join(" ");
  return { ...record, status, failure: failed.length ? { reason: failureReason(reason), at } : null, endedAt: at, reason: null };
}

// ---- Finishing ----

/**
 * A run whose set artifacts each have a proposal or an outcome, finished: each group without an outcome applies on its own once it asks nothing, once every asked point of it
 * has an answer before the run asked, or once it continues, and fails alone with its reason when the write check or a changed artifact refuses it.
 * A continuing group applies once each of its migrations that holds an answered leftover was proposed after the group's continuingAt, and until then keeps no outcome,
 * or with `ended`, the reason of the session's end, fails with it; a continuing group that holds an asked point without an answer fails with ASKED_AGAIN.
 * When groups still wait for answers and the run asked no question yet, the run asks the person once about only their points; once it asked, each group with an open point
 * stays asked, the question stays as it was asked, and the run asks again once no group without an outcome continues.
 * Each applied group is written as it applies, so a later refusal of the store keeps it. The run ends once every set artifact has an outcome.
 */
async function finishedRecord(root: any, current: any, { ended = null }: any = {}) {
  let record = current;
  const answers = record.answers ?? {};
  const answered = (point: any) => isRecord(answers[point.id]);
  const asked = isRecord(record.question);
  const questionIds = new Set((record.question?.points ?? []).map((point: any) => point?.id));
  const pending = runGroups(record.migrations).map((group: any) => ({ ...group, migrations: group.migrations.filter((migration: any) => !migration.outcome) })).filter((group: any) => group.migrations.length);
  const ready: any[] = [];
  const waiting: any[] = [];
  const held: any[] = [];
  const failing: any[] = [];
  for (const group of pending) {
    const points = askedPointsOf(group.migrations);
    const continuingAt = continuingAtOf(group.migrations);
    const continuing = continuingAt !== null || (asked && points.length > 0 && points.every(({ point }: any) => answered(point)));
    if (continuing) {
      if (points.some(({ point }: any) => !answered(point))) failing.push({ group, reason: ASKED_AGAIN });
      // A leftover's answer names its home, which only a new proposal places, so the group waits for one made after it started to continue.
      else if (continuingAt !== null && group.migrations.some((migration: any) => String(migration.proposedAt) <= continuingAt && askedPointsOf([migration]).some(({ point }: any) => point.kind === "leftover"))) {
        if (ended) failing.push({ group, reason: ended });
        else held.push(group);
      } else ready.push(group);
    } else if (points.every(({ point }: any) => answered(point))) ready.push(group);
    else if (!asked || points.some(({ point }: any) => !answered(point) && questionIds.has(point.id))) waiting.push(group);
    else failing.push({ group, reason: ASKED_AGAIN });
  }
  const { applyGroup, checkGroupRecords } = await import("./format-migrations.mjs");
  await checkGroupRecords(root, record, ready.flatMap((group: any) => group.migrations));
  const applied = new Set<string>(record.migrations.filter((migration: any) => migration.outcome?.status === "applied").map((migration: any) => migration.id));
  for (const group of ready) {
    const at = new Date().toISOString();
    try {
      const entries = await applyGroup(root, record, group.migrations, at, applied);
      const applying = withOutcome(record, group.migrations, appliedOutcome(at));
      record = { ...applying, result: [...applying.result, ...entries] };
      for (const migration of group.migrations) applied.add(migration.id);
    } catch (error) {
      if (!runFailure(error)) throw error;
      record = withOutcome(record, group.migrations, failedOutcome(failureReason(error.message), at));
    }
    await writeRun(root, record);
  }
  const now = new Date().toISOString();
  for (const { group, reason } of failing) record = withOutcome(record, group.migrations, failedOutcome(reason, now));
  if (waiting.length && !asked) {
    const points = waiting.flatMap((group: any) => askedPointsOf(group.migrations)).map(({ migration, point }: any) => {
      const { id, kind, settled, asked: question, ...detail } = point;
      return { id, migration: migration.id, artifact: { path: migration.source.path, scope: migration.source.scope }, kind, ...detail, recommendation: question.recommendation };
    });
    return { ...record, status: "asking", question: { points, askedAt: now }, reason: null };
  }
  record = concluded(record, now);
  if (ENDED.has(record.status) || held.length) return record;
  return waiting.length ? { ...record, status: "asking", reason: null } : record;
}

// The set artifacts that have neither a proposal nor an outcome.
const unsettledArtifacts = (record: any) => record.set.artifacts.filter((artifact: any) => !artifact.outcome && !proposalOf(record, artifact));

/**
 * Finish a run: once every artifact of its set has a proposal or an outcome, apply each group of linked migrations on its own once it asks nothing or continues,
 * ask the person once about only the groups with unanswered points when no question was asked yet, and keep each group with an open point asked once it asked.
 * A stale source or target, or a target that the write check refuses, fails only its group with that reason. The run ends applied, failed, or partly-applied
 * once every set artifact has an outcome. Returns { run } as get_migration_run does.
 */
export async function finishMigrationRun(input: any) {
  runInput(input, "finish_migration_run", ["run"]);
  const root = await realpath(input.projectRoot);
  await settledRunLaunches(root);
  await storedRun(root, input.run);
  const record = await storeRefusing(() => withRunLock(root, input.run, async () => {
    const current = await storedRun(root, input.run);
    requireOpen(current);
    const missing = unsettledArtifacts(current);
    if (missing.length) {
      throw fail("migration_run_incomplete", `The format migration run ${current.id} has no proposal yet for ${missing.map(artifactName).join(", ")}: propose a format migration of each artifact of its set before finishing it.`, { run: current.id, artifacts: missing.map(({ path: file, scope }: any) => ({ path: file, scope })) });
    }
    const next = await finishedRecord(root, current);
    await writeRun(root, next);
    return next;
  }));
  return { run: await storeRefusing(() => shownRun(root, record)) };
}

// The refusals that fail a run rather than the call: a source or target that changed, a target that the write check refuses, and a target that cannot be written.
const RUN_FAILURES = new Set(["migration_stale", "artifact_nonconforming", "version_conflict", "target_unwritable", "invalid_path", "artifact_outside", "artifact_exists", "artifact_not_found"]);
const runFailure = (error: any) => typeof error?.code === "string" && RUN_FAILURES.has(error.code);
const failureReason = (message: any) => {
  const text = String(message ?? "").replace(/\s+/g, " ").trim();
  return text.length <= REASON_MAX ? text : `${text.slice(0, REASON_MAX - 1)}…`;
};

const FAILED_MAX = 200;

// The set artifacts that fail_migration_run names, each a project-relative path or { path, scope, component } as propose_migration takes a source.
function namedArtifacts(record: any, entries: any) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > FAILED_MAX) throw fail("invalid_input", `artifacts must be a list of 1 to ${FAILED_MAX} artifacts of the run's set, each a project-relative path or { path, scope, component }.`);
  const found: any[] = [];
  for (const [index, entry] of entries.entries()) {
    const given = typeof entry === "string" ? { path: entry } : entry;
    if (!isRecord(given) || typeof given.path !== "string" || !given.path || Object.keys(given).some((key) => !["path", "scope", "component"].includes(key))
      || (given.scope !== undefined && typeof given.scope !== "string") || (given.component !== undefined && typeof given.component !== "string")) {
      throw fail("invalid_input", `artifacts[${index}] must be a project-relative path or { path, scope, component }.`);
    }
    const file = path.posix.normalize(given.path.replaceAll("\\", "/"));
    const artifact = record.set.artifacts.find((held: any) => held.path === file
      && (given.scope === undefined || (held.scope?.kind ?? null) === given.scope)
      && (given.component === undefined || held.scope?.component === given.component));
    if (!artifact) throw fail("invalid_input", `artifacts[${index}] ${given.path} is no artifact of the format migration run ${record.id}, whose set holds ${record.set.artifacts.map(artifactName).join(", ")}.`, { path: given.path });
    if (artifact.outcome) throw fail("invalid_input", `artifacts[${index}] ${artifactName(artifact)} already ${artifact.outcome.status === "applied" ? "applied" : "failed"} in the format migration run ${record.id}.`, { path: given.path });
    if (!found.includes(artifact)) found.push(artifact);
  }
  return found;
}

/**
 * Fail what a run cannot migrate, with a reason of 1 to 500 characters: without artifacts, every migration and set artifact without an outcome fails and the applied ones stay;
 * with artifacts, only the groups of the named artifacts, and each named artifact without a proposal on its own, fail, and once every other set artifact has a proposal
 * or an outcome the run is finished as finish_migration_run finishes it. Returns { run }, refused with migration_run_closed for a run that ended.
 */
export async function failMigrationRun(input: any) {
  runInput(input, "fail_migration_run", ["run", "reason", "artifacts"]);
  if (typeof input.reason !== "string" || input.reason.trim().length < 1 || input.reason.length > REASON_MAX) throw fail("invalid_input", `reason must be plain text of 1 to ${REASON_MAX} characters on why the run fails.`);
  const root = await realpath(input.projectRoot);
  await settledRunLaunches(root);
  await storedRun(root, input.run);
  const record = await storeRefusing(() => withRunLock(root, input.run, async () => {
    const current = await storedRun(root, input.run);
    if (ENDED.has(current.status)) throw closed(current);
    const now = new Date().toISOString();
    let next;
    if (input.artifacts === undefined) next = concluded(failUnsettled(current, input.reason, now), now);
    else {
      const failed = failArtifacts(current, namedArtifacts(current, input.artifacts), input.reason, now);
      next = OPEN_STATUSES.has(failed.status) && !unsettledArtifacts(failed).length ? await finishedRecord(root, failed) : concluded(failed, now);
    }
    await writeRun(root, next);
    return next;
  }));
  return { run: await storeRefusing(() => shownRun(root, record)) };
}

/**
 * The ids of the format migrations that applied in any run, by their own outcome, or by their run's status for a run recorded before migrations had outcomes,
 * and of an earlier Prism's single migrations that applied, whichever checkout applied them.
 */
export async function appliedMigrationIds(projectRoot: any) {
  const ids = new Set();
  for (const { id, bytes } of await listFormatMigrationRecords(projectRoot)) {
    let record;
    try { record = parseStoreJson(bytes.toString("utf8")); } catch { continue; }
    if (!isRecord(record)) continue;
    if (RUN_ID.test(id)) {
      if (!Array.isArray(record.migrations)) continue;
      for (const migration of record.migrations) {
        if (typeof migration?.id !== "string") continue;
        if (isRecord(migration.outcome) ? migration.outcome.status === "applied" : record.status === "applied") ids.add(migration.id);
      }
    } else if (typeof record.id === "string" && typeof record.appliedAt === "string") ids.add(record.id);
  }
  return ids;
}
