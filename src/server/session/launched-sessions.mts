import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { lstat, readlink, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withFileLock } from "../workflow/artifact-store.mjs";
import { SLUG_PATTERN } from "../workflow/initiative-graph.mjs";
import { listInitiatives } from "../workflow/record-store.mjs";
import { readInitiative } from "../workflow/initiative.mjs";
import { readRoadmap, readRoadmapRecord } from "../workflow/roadmap.mjs";
import { readCoordinationState } from "../workflow/state.mjs";
import { askerResumeOf, checkedCoordinator, hostAvailability, hostDefinition, hostEnvironment, resolveHost, validHostSessionId } from "./launch-hosts.mjs";
import {
  LAUNCH_ID_PATTERN,
  LaunchError,
  type ArchiveMark,
  archivedNow,
  launchEnded,
  readArchiveMark,
  removeArchiveMark,
  writeArchiveMark,
  SUPERVISION_LOST,
  createLaunchFolder,
  createLaunchWorkFolder,
  expired,
  GATE_ID_PATTERN,
  gateFacts,
  confirmedLaunchRecord,
  lastRunStatus,
  launchCoordinator,
  launchFolder,
  launchRunning,
  ANSWERED_GATE_PATTERN,
  launchView,
  launchesDirectory,
  listLaunchRecords,
  newLaunchId,
  readGateRecord,
  readResultMarks,
  noResultGates,
  writeResultMarks,
  readStopRequest,
  prepareLaunchesDirectory,
  readLaunchRecord,
  removeLaunchFolder,
  stopGraceMs,
  storeLocation,
  voidToken,
  withRunStartLock,
  writeGateRecord,
  writeLaunchRecord,
  writeStopRequest
} from "./launch-records.mjs";
import { launchRequests } from "./permission-requests.mjs";
import { isNoResultGate, noResultContext, noResultQuestion, runHasResult } from "./run-result.mjs";

// Starting, listing, resuming, and stopping launched sessions: headless host sessions that Prism runs on this machine for one initiative,
// or for one format migration run, which Prism launches by itself without asking anyone.
// Each run runs under a detached supervisor, so the session outlives the process that started it.

export { hostAvailability, LaunchError };

const SUPERVISOR = fileURLToPath(new URL("./launch-supervisor.mjs", import.meta.url));
const START_TIMEOUT_MS = 15000;
const LOCK_TIMEOUT_MS = 30000;
const POLL_MS = 25;
const FIRST_OUTPUT_WAIT_MS = 5000;
// A stop resolves at most this long after the grace period, once the run's end is recorded.
const STOP_SETTLE_MS = 5000;

const refuse = (code: string, message: string) => new LaunchError(code, message);
const runningMessage = (initiative: string | null) => `A launched session of ${initiative} is running on this machine.`;
const runRunningMessage = (run: string) => `A session of the format migration run ${run} is running on this machine.`;
// What a launch runs for: { initiative, migrationRun }, one of them null, so a format migration run's sessions never block an initiative's, nor the other way round.
interface LaunchSubject { initiative: string | null; migrationRun: string | null }
const subjectOf = (record: any): LaunchSubject => ({ initiative: record.initiative ?? null, migrationRun: typeof record.migrationRun === "string" ? record.migrationRun : null });
const subjectRunningMessage = (subject: LaunchSubject) => (subject.migrationRun ? runRunningMessage(subject.migrationRun) : runningMessage(subject.initiative));

async function initiativeExists(projectRoot: string, initiative: string) {
  if (typeof initiative !== "string" || !SLUG_PATTERN.test(initiative)) return false;
  const { loaded } = await readRoadmap(projectRoot).catch(() => ({ loaded: null }));
  if (Array.isArray(loaded?.record?.initiatives) && loaded.record.initiatives.some((item: any) => item?.id === initiative)) return true;
  const recorded: string[] = await listInitiatives(projectRoot).catch(() => []);
  return recorded.includes(initiative);
}

// Serializes every start and resume of this machine's launches, so two requests never both pass the running check.
async function withLaunchLock<T>(env: NodeJS.ProcessEnv, action: () => Promise<T>, timeoutMs = LOCK_TIMEOUT_MS): Promise<T> {
  await prepareLaunchesDirectory(env);
  return withFileLock(path.join(launchesDirectory(env), "launches"), action, (code, message) => refuse(code === "lock_timeout" ? "launch_failed" : code, message), { timeoutMs });
}

async function otherRunning(env: NodeJS.ProcessEnv, { initiative = null, migrationRun = null, store, except = null }: { initiative?: string | null; migrationRun?: string | null; store: string; except?: any }) {
  // A resumed asker of an approval gate that names no initiative shares the one-session rule with no other session.
  if (initiative === null && migrationRun === null) return false;
  const now = Date.now();
  for (const { record } of await listLaunchRecords(env)) {
    if (!record || record.id === except) continue;
    const subject = subjectOf(record);
    if (subject.initiative === initiative && subject.migrationRun === migrationRun && record.store === store && launchRunning(record, now)) return true;
  }
  return false;
}

// Starts the supervisor of the next run and waits until it has started the host or reported why it could not.
async function startRun({ folder, record, env, cause }: { folder: string; record: any; env: NodeJS.ProcessEnv; cause: any }) {
  const token = randomBytes(8).toString("hex");
  const supervisor = spawn(process.execPath, [SUPERVISOR, folder, cause, token], {
    cwd: record.workdir ?? record.checkout,
    env: hostEnvironment(env, record.id, record.migrationRun ?? null, record.migrationRun ? record.checkout : null),
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  let gone = null;
  supervisor.once("error", (error) => { gone = `the supervisor could not be started: ${error.message}`; });
  supervisor.once("exit", (code, signal) => { gone = `the supervisor ended with ${signal ?? `exit code ${code}`} before the host started`; });
  supervisor.unref();
  // The view as of the host's start, so a run that already ended still answers as the running session it was.
  const startedView = (current: any, run: any) => {
    const started = { ...current, runs: current.runs.map((entry: any) => (entry === run ? { ...entry, endedAt: null, exit: null, heartbeatAt: run.startedAt, supervisorPid: process.pid } : entry)) };
    return launchView(started, { now: Date.parse(run.startedAt) });
  };
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = await readLaunchRecord(folder);
    const run = current?.runs.find((entry: any) => entry.token === token);
    // The host counts as started once it has written its first output or ended, or a few seconds after its process started.
    if (run && (run.outputAt || run.endedAt || Date.now() - Date.parse(run.startedAt) >= FIRST_OUTPUT_WAIT_MS)) return startedView(current, run);
    if (current?.startFailure?.token === token) throw refuse("launch_failed", current.startFailure.message);
    if (gone) {
      const last = await readLaunchRecord(folder);
      if (last?.startFailure?.token === token) throw refuse("launch_failed", last.startFailure.message);
      if (!last?.runs.some((entry: any) => entry.token === token)) throw refuse("launch_failed", `${hostDefinition(record.host)!.label} could not be started: ${gone}.`);
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  // Giving up voids the token under the lock that the supervisor holds while it starts the host, so a late supervisor starts none;
  // a host it started before that still counts as started.
  const late = await withRunStartLock(folder, async () => {
    const current = await readLaunchRecord(folder);
    const run = current?.runs.find((entry: any) => entry.token === token);
    if (run) return startedView(current, run);
    if (current) {
      voidToken(current, token);
      await writeLaunchRecord(folder, current);
    }
    return null;
  }).catch(() => null);
  if (late) return late;
  if (!gone && supervisor.pid) {
    try { process.kill(supervisor.pid, "SIGTERM"); } catch {}
  }
  throw refuse("launch_failed", `${hostDefinition(record.host)!.label} could not be started: the supervisor did not start it within ${START_TIMEOUT_MS / 1000} seconds.`);
}

const INVALID_CHOICE = "The coordinator's choice is not one Prism can pass to a host: each of its provider, model, and effort is a name that keeps its rule, or null for the host default.";
const RECORDED_CHOICE_INVALID = "The session's recorded model choice is not one Prism can pass to a host, so it cannot be resumed.";

/**
 * Starts a launched session's first run with the coordinator's choice { provider, model, effort, typed }, each part null for the
 * host default: { launch }, its view in state running. The launch record keeps the choice, and every resume runs with it.
 */
export async function startLaunch({ projectRoot, initiative, host, coordinator = null, answeredGate = null, env = process.env }: { projectRoot: string; initiative: string; host: string; coordinator?: unknown; answeredGate?: string | null; env?: NodeJS.ProcessEnv }) {
  if (answeredGate !== null && !ANSWERED_GATE_PATTERN.test(answeredGate)) throw refuse("invalid_gate", "The answered gate is not a gate id that Prism records.");
  const definition = hostDefinition(host, env);
  if (!definition) throw refuse("unknown_host", `Prism cannot launch ${String(host)}: the hosts are claude-code, codex, antigravity, and the ACP agents that this computer offers.`);
  const choice = checkedCoordinator(coordinator);
  if (!choice) throw refuse("invalid_choice", INVALID_CHOICE);
  const checkout = await realpath(projectRoot);
  if (!(await initiativeExists(checkout, initiative))) throw refuse("unknown_initiative", `No initiative ${String(initiative)} exists in this checkout.`);
  return launchSession({ checkout, subject: { initiative, migrationRun: null }, host, coordinator: choice, answeredGate, env });
}

/**
 * Starts the first run of a format migration run's session, without a confirmation, in an empty working folder of the launch's own outside the checkout,
 * which the record keeps as workdir beside the checkout and which ends with the launch: { launch }, its view in state running.
 * The record names the run under migrationRun and no initiative, and the host runs with the coordinator's choice
 * { provider, model, effort, typed }, each part null for the host default, which the record keeps for every resume.
 */
export async function startMigrationLaunch({ projectRoot, migrationRun, host, coordinator = null, access = "read-only", env = process.env }: { projectRoot: string; migrationRun: string; host: string; coordinator?: unknown; access?: string; env?: NodeJS.ProcessEnv }) {
  if (!hostDefinition(host)) throw refuse("unknown_host", `Prism cannot launch ${String(host)}: the hosts are claude-code and codex.`);
  if (host === "antigravity") throw refuse("unknown_host", "Antigravity does not support read-only format migration runs yet.");
  const choice = checkedCoordinator(coordinator);
  if (!choice) throw refuse("invalid_choice", INVALID_CHOICE);
  if (typeof migrationRun !== "string" || !/^run-[0-9a-f]{16}$/.test(migrationRun)) throw refuse("unknown_migration_run", `No format migration run ${String(migrationRun)} exists.`);
  const checkout = await realpath(projectRoot);
  return launchSession({ checkout, subject: { initiative: null, migrationRun }, host, coordinator: choice, access: access === "full" ? "full" : "read-only", readRoots: host === "codex" ? await migrationReadRoots(checkout, host, env, (await resolveHost(host, env))?.executable ?? null) : [], env });
}

// The folder this Prism runs from, which holds its skills.
const PRISM_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/**
 * The folders besides its working folder where a format migration run's Codex thread may read: this Prism's own folder and the host's plugin cache,
 * where the host keeps the skills it runs, each by its real path when it exists and is not the checkout, inside it, or holding it.
 * A run's Claude Code session adds no folder, since it has no built-in tool and takes the format reference from get_migration_run.
 */
export async function migrationReadRoots(checkout: string, host: string, env: NodeJS.ProcessEnv = process.env, executable: string | null = null) {
  const home = os.homedir();
  const hostHome = host === "codex" ? (env.CODEX_HOME || path.join(home, ".codex")) : (env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"));
  const roots: string[] = [];
  const install = executable && path.isAbsolute(executable) ? await installFolders(executable) : [];
  for (const candidate of [PRISM_ROOT, path.join(hostHome, "plugins", "cache"), ...install]) {
    let real;
    try {
      real = await realpath(candidate);
      if (!(await stat(real)).isDirectory()) continue;
    } catch {
      continue;
    }
    const inside = (folder: string) => real === folder || real.startsWith(`${folder}${path.sep}`);
    const holds = (folder: string) => folder.startsWith(`${real}${path.sep}`);
    if (!inside(checkout) && !holds(checkout) && !roots.some(inside)) roots.push(real);
  }
  return roots;
}

/**
 * The folders that hold the host's own program and every link to it, which its sandbox runs again inside itself: macOS starts it again from the path Prism started it from
 * and must read each link on the way, as Codex's own installer links ~/.local/bin/codex through a `current` folder link, and Linux starts it from its real file.
 * They are the folder of each link met while the path resolves one link at a time, folder links within it included, and the folder of the real file, which for a program
 * that a package manager installed is the scope folder above its package, which also holds its platform binary; none when the program cannot be read.
 */
async function installFolders(executable: string) {
  const folders = new Set<string>();
  let current = path.resolve(executable);
  // A chain longer than this is a loop, which the real path below refuses as well.
  for (let hops = 0; hops < 40; hops += 1) {
    const parts = current.split(path.sep);
    let link = -1;
    for (let index = 1; index < parts.length && link < 0; index += 1) {
      const prefix = parts.slice(0, index + 1).join(path.sep) || path.sep;
      if ((await lstat(prefix).catch(() => null))?.isSymbolicLink()) link = index;
    }
    if (link < 0) break;
    const holder = parts.slice(0, link).join(path.sep) || path.sep;
    folders.add(holder);
    const target = await readlink(parts.slice(0, link + 1).join(path.sep)).catch(() => null);
    if (target === null) return [];
    current = path.resolve(holder, target, ...parts.slice(link + 1));
  }
  let real;
  try {
    real = await realpath(executable);
  } catch {
    return [];
  }
  const parts = real.split(path.sep);
  const modules = parts.lastIndexOf("node_modules");
  folders.add(modules >= 0 && parts[modules + 1]?.startsWith("@") ? parts.slice(0, modules + 2).join(path.sep) : path.dirname(real));
  return [...folders];
}

async function ensureAntigravityReady(host: string, env: NodeJS.ProcessEnv) {
  if (host !== "antigravity") return;
  const { antigravityPluginStatus } = await import("../review/harness-plugins.mjs");
  const plugin = await antigravityPluginStatus(env);
  if (plugin.state !== "ready") throw refuse("host_unavailable", plugin.reason!);
}

async function launchSession({ checkout, subject, host, coordinator, access = "full", readRoots = [], answeredGate = null, env }: { checkout: string; subject: LaunchSubject; host: string; coordinator: any; access?: string; readRoots?: string[]; answeredGate?: string | null; env: NodeJS.ProcessEnv }) {
  const resolved = await resolveHost(host, env);
  if (!resolved!.available) throw refuse("host_unavailable", resolved!.reason!);
  await ensureAntigravityReady(host, env);
  const store = await storeLocation(checkout);
  return withLaunchLock(env, async () => {
    if (await otherRunning(env, { ...subject, store })) throw refuse("launch_running", subjectRunningMessage(subject));
    const id = newLaunchId();
    const folder = await createLaunchFolder(env, id);
    let workdir: string | null = null;
    try {
      if (subject.migrationRun) workdir = await createLaunchWorkFolder(env, id, checkout);
    } catch (error) {
      await removeLaunchFolder(folder);
      throw error;
    }
    const record = {
      id,
      initiative: subject.initiative,
      ...(subject.migrationRun ? { migrationRun: subject.migrationRun, access, readRoots, workdir } : {}),
      host,
      checkout,
      store,
      createdAt: new Date().toISOString(),
      hostSessionId: host === "claude-code" ? randomUUID() : null,
      coordinator,
      // A launch that continues an answered gate names it in its first run's start, so the orchestrate skill acts on that answer first.
      ...(answeredGate === null ? {} : { answeredGate }),
      runs: []
    };
    await writeLaunchRecord(folder, record);
    try {
      return { launch: await startRun({ folder, record, env, cause: "launch" }) };
    } catch (error) {
      await removeLaunchFolder(folder, record);
      throw error;
    }
  });
}

const ASKER_RUNNING = "The session is open, so a resume would run beside it.";

/** Whether a run of a launched session that continues this host session id runs on this machine, such as a resumed asker. */
export async function hostSessionRunning(env: NodeJS.ProcessEnv, hostSessionId: string, except: string | null = null) {
  const now = Date.now();
  return (await listLaunchRecords(env)).some(({ record }) => record && record.id !== except && record.hostSessionId === hostSessionId && launchRunning(record, now));
}

/**
 * Resumes the session that asked a gate as a launched session of this machine: a Claude Code, Codex, or Antigravity session under its kept id in its
 * kept checkout, whose first run is a resume with the message that the person answered the gate; resume is { gate, initiative, artifact },
 * initiative null for an approval gate that names none. Answers { launch }, its view in state running. The caller confirmed it outside the page.
 */
export async function startAskerResume({ checkout: kept, host, hostSessionId, resume, env = process.env }: { checkout: string; host: string; hostSessionId: string; resume: unknown; env?: NodeJS.ProcessEnv }) {
  if (host !== "claude-code" && host !== "codex" && host !== "antigravity") throw refuse("unknown_host", `${hostDefinition(host, env)?.label ?? String(host)} does not let Prism resume a session by its id.`);
  if (!validHostSessionId(hostSessionId)) throw refuse("no_host_session", "Prism kept no session id for it.");
  const asker = askerResumeOf(resume);
  if (!asker) throw refuse("invalid_gate", "The answered gate is not a gate id that Prism records.");
  const checkout = await realpath(kept).catch(() => null);
  if (!checkout) throw refuse("launch_failed", `The checkout ${kept} of the session that asked no longer exists.`);
  const resolved = await resolveHost(host, env);
  if (!resolved!.available) throw refuse("host_unavailable", resolved!.reason!);
  await ensureAntigravityReady(host, env);
  const store = await storeLocation(checkout);
  return withLaunchLock(env, async () => {
    if (await otherRunning(env, { initiative: asker.initiative, store })) throw refuse("launch_running", runningMessage(asker.initiative!));
    if (await hostSessionRunning(env, hostSessionId)) throw refuse("launch_running", ASKER_RUNNING);
    const id = newLaunchId();
    const folder = await createLaunchFolder(env, id);
    const record = {
      id,
      initiative: asker.initiative,
      host,
      checkout,
      store,
      createdAt: new Date().toISOString(),
      hostSessionId,
      coordinator: checkedCoordinator(null),
      // Every run of a resumed asker continues its own session under the kept id; only its first tells it that its gate has an answer.
      askerResume: asker,
      runs: []
    };
    await writeLaunchRecord(folder, record);
    try {
      return { launch: await startRun({ folder, record, env, cause: "launch" }) };
    } catch (error) {
      await removeLaunchFolder(folder, record);
      throw error;
    }
  });
}

const unknownLaunch = (id: string) => refuse("unknown_launch", `No launched session ${String(id)} exists on this machine.`);

// The checks and the start of a resume; the caller holds the launch lock.
async function resumeLocked(env: NodeJS.ProcessEnv, folder: string, id: string, cause: any) {
  const record = await readLaunchRecord(folder);
  if (!record) throw unknownLaunch(id);
  if (launchRunning(record)) throw refuse("launch_running", "The session is running.");
  if (await otherRunning(env, { ...subjectOf(record), store: record.store, except: id })) throw refuse("launch_running", subjectRunningMessage(subjectOf(record)));
  if (!validHostSessionId(record.hostSessionId)) throw refuse("no_host_session", "The session never reported its host session id, so it cannot be resumed.");
  // Another launched session that continues the same host session, such as a second resume of one asker, would run beside this one.
  if (await hostSessionRunning(env, record.hostSessionId, id)) throw refuse("launch_running", ASKER_RUNNING);
  if (!launchCoordinator(record)) throw refuse("invalid_choice", RECORDED_CHOICE_INVALID);
  const resolved = await resolveHost(record.host, env);
  if (!resolved?.available) throw refuse("host_unavailable", resolved?.reason ?? `Unknown host ${record.host}.`);
  await ensureAntigravityReady(record.host, env);
  return startRun({ folder, record, env, cause: cause === "gate" ? "gate" : "person" });
}

/** Starts the next run of a launched session with the resume arguments and the recorded coordinator choice, and answers its view in state running. */
export async function resumeLaunch({ id, env = process.env, cause = "person" }: { id: string; env?: NodeJS.ProcessEnv; cause?: string }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) throw unknownLaunch(id);
  const folder = launchFolder(env, id);
  if (!(await readLaunchRecord(folder))) throw unknownLaunch(id);
  return withLaunchLock(env, () => resumeLocked(env, folder, id, cause));
}

/**
 * Why a resume of the launch would be refused now, as clause 17 orders the refusals, or null when it would start:
 * the reason of an unavailable resume action. It starts nothing.
 */
export async function resumeRefusal({ id, env = process.env }: { id: string; env?: NodeJS.ProcessEnv }) {
  const folder = typeof id === "string" && LAUNCH_ID_PATTERN.test(id) ? launchFolder(env, id) : null;
  const record = folder ? await readLaunchRecord(folder) : null;
  if (!record) return unknownLaunch(id).message;
  if (launchRunning(record)) return "The session is running.";
  if (await otherRunning(env, { ...subjectOf(record), store: record.store, except: id })) return subjectRunningMessage(subjectOf(record));
  if (!validHostSessionId(record.hostSessionId)) return "The session never reported its host session id, so it cannot be resumed.";
  if (await hostSessionRunning(env, record.hostSessionId, id)) return ASKER_RUNNING;
  if (!launchCoordinator(record)) return RECORDED_CHOICE_INVALID;
  const resolved = await resolveHost(record.host, env);
  if (!resolved?.available) return resolved?.reason ?? `Unknown host ${record.host}.`;
  if (record.host === "antigravity") {
    const { antigravityPluginStatus } = await import("../review/harness-plugins.mjs");
    const plugin = await antigravityPluginStatus(env);
    if (plugin.state !== "ready") return plugin.reason;
  }
  return null;
}

// The record of every launched session of this machine whose last run is running, in any record store, most recently launched first.
async function runningRecords(env: NodeJS.ProcessEnv, now: number) {
  const records = (await listLaunchRecords(env)).map(({ record }) => record).filter((record: any) => record && launchRunning(record, now));
  return records.sort((left: any, right: any) => (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0));
}

const runningEntry = (record: any) => {
  const subject = subjectOf(record);
  return { id: record.id as string, title: (subject.migrationRun ?? subject.initiative ?? record.id) as string, project: String(record.checkout ?? "") };
};

/**
 * Every launched session of this machine whose last run is running, in any record store, most recently launched first: its launch id,
 * its initiative or format migration run, and its checkout.
 */
export async function runningLaunches({ env = process.env, now = Date.now() }: { env?: NodeJS.ProcessEnv; now?: number } = {}) {
  return (await runningRecords(env, now)).map(runningEntry);
}

// The initiative's title as the checkout's roadmap or its own record names it, or null.
async function recordedTitle(checkout: string, initiative: string) {
  if (!(await stat(checkout).then((info) => info.isDirectory(), () => false))) return null;
  const roadmap: any = await readRoadmapRecord(checkout).catch(() => null);
  const listed = roadmap?.record?.initiatives?.find((item: any) => item?.id === initiative)?.title;
  if (typeof listed === "string" && listed) return listed;
  const slices = (await readInitiative(checkout, initiative).catch(() => null))?.loaded?.record?.slices ?? {};
  const root: any = Object.values(slices).find((slice: any) => slice?.parent === null);
  return typeof root?.title === "string" && root.title ? root.title : null;
}

/**
 * The running sessions as runningLaunches lists them, for a person to read: each with its initiative's title when its checkout's record
 * names it, its host's label, and when its last run started.
 */
export async function runningSessions({ env = process.env, now = Date.now() }: { env?: NodeJS.ProcessEnv; now?: number } = {}) {
  return Promise.all((await runningRecords(env, now)).map(async (record: any) => {
    const entry = runningEntry(record);
    const { initiative, migrationRun } = subjectOf(record);
    const title = migrationRun === null && initiative !== null ? await recordedTitle(entry.project, initiative) : null;
    return { ...entry, title: title ?? entry.title, host: hostDefinition(record.host, env)?.label ?? String(record.host), startedAt: record.runs.at(-1).startedAt as string };
  }));
}

/** How the last run of a launch stands: "none", "running", "lost", or "ended", or null for an id that names no launch folder. */
export async function launchRunStatus({ id, env = process.env }: { id: string; env?: NodeJS.ProcessEnv }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return null;
  const record = await readLaunchRecord(launchFolder(env, id));
  return record ? lastRunStatus(record) : null;
}

/** Whether a run of a launched session of the initiative, in the record store of projectRoot, runs on this machine. */
export async function initiativeRunning({ projectRoot, initiative, env = process.env }: { projectRoot: string; initiative: string; env?: NodeJS.ProcessEnv }) {
  const store = await storeLocation(await realpath(projectRoot));
  return otherRunning(env, { initiative, store });
}

/**
 * Why a launch of this machine no longer runs: the lost supervision, or how its last run ended, as its launch view states it;
 * null while a run runs or starts, and for a launch that this machine does not hold.
 */
export async function launchEndReason({ id, env = process.env }: any) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return null;
  const record = await readLaunchRecord(launchFolder(env, id));
  if (!record) return null;
  const status = lastRunStatus(record);
  if (status === "lost") return SUPERVISION_LOST;
  if (status !== "ended") return null;
  const view = launchView(record);
  const run = record.runs.at(-1);
  const exit = run.exit?.signal ? `signal ${run.exit.signal}` : `exit code ${run.exit?.code ?? "unknown"}`;
  return view.reason ?? (view.state === "stopped" ? `${view.hostLabel} was stopped.` : `${view.hostLabel} ended with ${exit}.`);
}

/** Whether a launch with a valid id is no longer held on this machine, as after its folder was cleaned up once it ended. */
export async function launchGone({ id, env = process.env }: any) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return false;
  return !(await readLaunchRecord(launchFolder(env, id)));
}

/** Whether a session of the format migration run, in the record store of projectRoot, runs on this machine. */
export async function migrationRunRunning({ projectRoot, migrationRun, env = process.env }: any) {
  const store = await storeLocation(await realpath(projectRoot));
  return otherRunning(env, { migrationRun, store });
}

/** The message that a launch refused for a running session of the initiative carries. */
export { runningMessage as launchRunningMessage };

// The launch that PRISM_LAUNCH names, when its folder exists on this machine for the initiative in the record store of projectRoot.
async function launchOf(env: NodeJS.ProcessEnv, id: string, { projectRoot, initiative }: { projectRoot: string; initiative: string }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return null;
  const folder = launchFolder(env, id);
  const record = await readLaunchRecord(folder);
  if (!record || record.initiative !== initiative) return null;
  if (record.store !== (await storeLocation(await realpath(projectRoot)))) return null;
  return { folder, record };
}

/**
 * Which gate the launch that env.PRISM_LAUNCH names continues on this machine: { kind: "new-session", gate, initiative } for a launch
 * started for an answered gate, { kind: "resume", gate, initiative } for a resumed asker of a gate, and null for any other launch or none.
 */
export async function launchContinues(env: NodeJS.ProcessEnv = process.env): Promise<{ kind: "new-session" | "resume"; gate: string; initiative: string | null } | null> {
  const id = env.PRISM_LAUNCH;
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return null;
  try {
    const record = await readLaunchRecord(launchFolder(env, id));
    if (!record) return null;
    const initiative = typeof record.initiative === "string" ? record.initiative : null;
    if (typeof record.answeredGate === "string" && record.answeredGate) return { kind: "new-session", gate: record.answeredGate, initiative };
    const asker = askerResumeOf(record.askerResume);
    if (asker?.gate) return { kind: "resume", gate: asker.gate, initiative: asker.initiative ?? initiative };
    return null;
  } catch {
    return null;
  }
}

/**
 * The host of the launch that env.PRISM_LAUNCH names, when its record on this machine is of the record store of projectRoot and of the
 * initiative given, or of any initiative when initiative is null; otherwise null. A claim takes it as a fact about the session's harness.
 */
export async function launchHost({ projectRoot, initiative, env = process.env }: { projectRoot: string; initiative: string | null; env?: NodeJS.ProcessEnv }) {
  const id = env.PRISM_LAUNCH;
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id) || typeof projectRoot !== "string") return null;
  try {
    const record = await readLaunchRecord(launchFolder(env, id));
    if (!record || (initiative !== null && record.initiative !== initiative)) return null;
    if (record.store !== (await storeLocation(await realpath(projectRoot)))) return null;
    return typeof record.host === "string" ? record.host : null;
  } catch {
    return null;
  }
}

/**
 * Marks gates as asked by the launched session that env.PRISM_LAUNCH names, in that launch folder only, when the launch is of this
 * machine, of the same initiative, and in the record store of projectRoot; otherwise it marks nothing. It never changes the gate record.
 */
export async function markLaunchGates({ projectRoot, initiative, gates, env = process.env }: { projectRoot: string; initiative: string; gates: any; env?: NodeJS.ProcessEnv }) {
  const ids = (Array.isArray(gates) ? gates : []).filter((gate) => typeof gate === "string" && GATE_ID_PATTERN.test(gate));
  if (!ids.length) return false;
  const found = await launchOf(env, env.PRISM_LAUNCH!, { projectRoot, initiative });
  if (!found) return false;
  return withLaunchLock(env, async () => {
    if (!(await readLaunchRecord(found.folder))) return false;
    await addGateMarks(found.folder, ids);
    return true;
  });
}

// Adds the gates that the launch folder does not mark yet to its gate record; the caller holds the launch lock.
async function addGateMarks(folder: string, ids: string[]) {
  const current = await readGateRecord(folder);
  const at = new Date().toISOString();
  const known = new Set(current.marks.map((mark) => mark.gate));
  await writeGateRecord(folder, { ...current, marks: [...current.marks, ...ids.filter((gate) => !known.has(gate)).map((gate) => ({ gate, at }))] });
}

/**
 * Marks a pause that the launched run that env.PRISM_LAUNCH names recorded, in that launch folder only, when the launch is of this
 * machine, of the same initiative, and in the record store of projectRoot; otherwise it marks nothing. A pause is a result of the run.
 */
export async function markLaunchPause({ projectRoot, initiative, env = process.env }: { projectRoot: string; initiative: string; env?: NodeJS.ProcessEnv }) {
  const found = await launchOf(env, env.PRISM_LAUNCH!, { projectRoot, initiative });
  if (!found) return false;
  return withLaunchLock(env, async () => {
    if (!(await readLaunchRecord(found.folder))) return false;
    const marks = await readResultMarks(found.folder);
    await writeResultMarks(found.folder, { ...marks, pauses: [...marks.pauses, { at: new Date().toISOString() }] });
    return true;
  });
}

/** Marks that this process checks whether the run with this token ended with a result, so the run shows as running until the check ends. */
export async function markResultCheck({ id, token, env = process.env }: { id: string; token: string; env?: NodeJS.ProcessEnv }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return;
  const folder = launchFolder(env, id);
  await withLaunchLock(env, async () => {
    const marks = await readResultMarks(folder);
    await writeResultMarks(folder, { ...marks, checks: [...marks.checks.filter((check) => check.run !== token), { run: token, pid: process.pid, at: new Date().toISOString() }] });
  });
}

const NEWER_RUN = "A newer run of this launched session ended without a result.";
const SUPERSEDED = "A newer run of this launched session started before Prism recorded this question.";

// Applies the gate operations that operationsOf gives for the pending gates to the initiative's coordination state, again after a revision
// conflict: { opened } with the gates it opened, or { failure } with why it could not apply them.
async function changeGates(record: any, operationsOf: (pending: any[]) => any[]) {
  const { readCoordinationState: read, updateCoordinationState } = await import("../workflow/state.mjs");
  let failure = "The coordination state kept changing.";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const current: any = await read({ projectRoot: record.checkout, initiative: record.initiative });
      const pending = current.valid && Array.isArray(current.state?.pending) ? current.state.pending : [];
      const result: any = await updateCoordinationState({ projectRoot: record.checkout, initiative: record.initiative, expectedRevision: current.revision ?? null, changes: { gateOperations: operationsOf(pending) } });
      return { opened: Array.isArray(result.openedGates) ? result.openedGates : [] };
    } catch (error: any) {
      failure = typeof error?.message === "string" && error.message ? error.message : String(error);
      if (error?.code !== "revision_conflict") break;
    }
  }
  return { failure };
}

// Records the no-result gate of a run in the initiative's coordination state, first resolving the launch's earlier unanswered one:
// { gate } with the new gate's id, or { failure } with why it could not be recorded.
async function askNoResultGate(record: any, earlier: string[], lastMessage: string | null, env: NodeJS.ProcessEnv) {
  const label = hostDefinition(record.host, env)?.label ?? record.host;
  const ask = { op: "ask", kind: "assistance", question: noResultQuestion(label, record.initiative), context: noResultContext(lastMessage), artifacts: [] };
  const changed = await changeGates(record, (pending) => [
    ...pending.filter((gate: any) => gate && earlier.includes(gate.id) && !gate.answer && isNoResultGate(gate)).map((gate: any) => ({ op: "resolve", id: gate.id, reason: NEWER_RUN })),
    ask
  ]);
  if ("failure" in changed) return { failure: changed.failure };
  const gate = changed.opened.at(-1)?.id;
  return typeof gate === "string" && GATE_ID_PATTERN.test(gate) ? { gate } : { failure: "The coordination state named no new gate." };
}

const ARCHIVED = "The person archived the launched session.";
const RUNS_AGAIN = "The launched session runs again.";

// Resolves every no-result gate of the launch in this folder that is pending without an answer, with the reason; an answered one stays
// for the run to act on. It changes the coordination state only when such a gate exists, and never takes the launch lock.
async function withdrawNoResultGates(folder: string, record: any, reason: string) {
  const gates = new Set(noResultGates(await readResultMarks(folder)));
  if (!gates.size) return;
  const unanswered = (pending: any[]) => pending.filter((gate: any) => gate && gates.has(gate.id) && !gate.answer);
  const read: any = await readCoordinationState({ projectRoot: record.checkout, initiative: record.initiative }).catch(() => null);
  if (!unanswered(read?.valid && Array.isArray(read.state?.pending) ? read.state.pending : []).length) return;
  await changeGates(record, (pending) => unanswered(pending).map((gate: any) => ({ op: "resolve", id: gate.id, reason })));
}

/** Resolves the unanswered no-result gate of the launch whose new run started, with the reason that the session runs again. */
export async function withdrawRunQuestions({ id, env = process.env }: { id: string; env?: NodeJS.ProcessEnv }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return;
  const folder = launchFolder(env, id);
  const record = await readLaunchRecord(folder);
  if (record) await withdrawNoResultGates(folder, record, RUNS_AGAIN);
}

/**
 * Resolves the unanswered no-result gate of each Claude Code, Codex, or Antigravity launch on this machine whose host session id is sessionId, as
 * when that session starts again in a terminal; it changes nothing for any other session. Answers whether such a launch exists.
 */
export async function withdrawSessionQuestions({ sessionId, env = process.env }: { sessionId: string; env?: NodeJS.ProcessEnv }) {
  if (!validHostSessionId(sessionId)) return false;
  let found = false;
  for (const { folder, record } of await listLaunchRecords(env)) {
    if (!record || (record.host !== "claude-code" && record.host !== "codex" && record.host !== "antigravity") || record.hostSessionId !== sessionId) continue;
    found = true;
    await withdrawNoResultGates(folder, record, RUNS_AGAIN);
  }
  return found;
}

// Records the no-result gate of a Claude Code, Codex, or Antigravity launch as asked by its host session, so Prism's gate delivery gives that session the answer.
async function rememberHostGate(record: any, gate: string, env: NodeJS.ProcessEnv) {
  if ((record.host !== "claude-code" && record.host !== "codex" && record.host !== "antigravity") || !validHostSessionId(record.hostSessionId)) return;
  const { noticeDirectory, rememberAskedGates } = await import("../workflow/change-notices.mjs");
  const { holderOf } = await import("../workflow/slice-claims.mjs");
  await rememberAskedGates({ projectRoot: record.checkout, initiative: record.initiative, gateIds: [gate], session: holderOf(record.hostSessionId), directory: noticeDirectory(env) }).catch(() => {});
}

// Whether the run with this token is still the launch's last run and nobody asked to stop it; the caller holds the launch lock.
async function stillLastRun(folder: string, token: string) {
  const record = await readLaunchRecord(folder);
  const last = record?.runs.at(-1);
  return Boolean(last && last.token === token && !last.stopRequestedAt) && (await readStopRequest(folder))?.token !== token;
}

/**
 * After a run of a launched session ended, checks whether it ended with a result, then removes this process's check mark. A run that ended
 * normally, that no answer resumed, and that has no result gets one no-result gate, marked as asked by the launch and, for Claude Code
 * and Codex, by its host session, and a no-result mark that names the gate, or why Prism could not record it.
 * Once the gate is recorded, the run is checked again under the launch lock: a gate of a run that another run followed, or that a stop
 * request names, is resolved and gets no mark. Otherwise the host session learns of the gate, then the no-result mark and the gate mark
 * are written, all under that same lock.
 * normal says whether the host ended normally by its own facts, such as an ACP agent's stop reason; the record decides the rest.
 */
export async function settleRunResult({ id, token, normal, resumed, lastMessage, env = process.env }: { id: string; token: string; normal: boolean; resumed: boolean; lastMessage: string | null; env?: NodeJS.ProcessEnv }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return;
  const folder = launchFolder(env, id);
  let mark: { run: string; gate: string | null; failure: string | null; at: string } | null = null;
  let settled = false;
  try {
    const record = await readLaunchRecord(folder);
    const run = record?.runs.find((entry: any) => entry.token === token);
    const ended = run && run === record.runs.at(-1) && run.endedAt && !run.stopRequestedAt && run.exit?.code === 0 && !run.exit?.signal
      && typeof run.failure !== "string" && typeof run.hostError !== "string" && !(Array.isArray(run.refusals) && run.refusals.length) && !(run.refusalCount > 0);
    if (!normal || resumed || !ended || (await readStopRequest(folder))?.token === token) return;
    const marks = await readResultMarks(folder);
    if (await runHasResult({ checkout: record.checkout, initiative: record.initiative, since: run.startedAt, until: run.endedAt, pauses: marks.pauses })) return;
    const asked = await askNoResultGate(record, noResultGates(marks), lastMessage, env);
    if (!("gate" in asked)) {
      mark = { run: token, gate: null, failure: asked.failure!, at: new Date().toISOString() };
      return;
    }
    const gate = asked.gate!;
    // A view reads the gate record before the result marks, so no view counts the gate as marked before its no-result mark exists.
    const current = await withLaunchLock(env, async () => {
      const latest = await readResultMarks(folder);
      const checks = latest.checks.filter((check) => check.run !== token);
      if (!(await stillLastRun(folder, token))) {
        await writeResultMarks(folder, { ...latest, checks });
        return false;
      }
      // The host session learns of the gate before any view shows the run ended without a result.
      await rememberHostGate(record, gate, env);
      const noResult = [...latest.noResult.filter((item) => item.run !== token), { run: token, gate, failure: null, at: new Date().toISOString() }];
      await writeResultMarks(folder, { ...latest, checks, noResult });
      await addGateMarks(folder, [gate]);
      return true;
    });
    settled = true;
    if (!current) {
      await changeGates(record, (pending) => (pending.some((item: any) => item?.id === gate && !item.answer) ? [{ op: "resolve", id: gate, reason: SUPERSEDED }] : []));
    }
  } finally {
    if (!settled) {
      await withLaunchLock(env, async () => {
        const marks = await readResultMarks(folder);
        await writeResultMarks(folder, { ...marks, checks: marks.checks.filter((check) => check.run !== token), noResult: mark ? [...marks.noResult.filter((item) => item.run !== token), mark] : marks.noResult });
      }).catch(() => {});
    }
  }
}

// The launch of this machine, in the record store of projectRoot, that marked the gate of the initiative: { folder, record }, or null.
async function markingLaunch(env: NodeJS.ProcessEnv, { projectRoot, initiative, gate }: { projectRoot: string; initiative: string; gate: any }) {
  const store = await storeLocation(await realpath(projectRoot));
  for (const { folder, record } of await listLaunchRecords(env)) {
    if (!record || record.initiative !== initiative || record.store !== store) continue;
    if ((await readGateRecord(folder)).marks.some((mark) => mark.gate === gate)) return { folder, record };
  }
  return null;
}

/** Whether a launched session of this machine marked the gate as its own, so that its answer resumes that session. */
export async function gateOfLaunch({ projectRoot, initiative, gate, env = process.env }: { projectRoot: string; initiative: string; gate: any; env?: NodeJS.ProcessEnv }) {
  if (typeof gate !== "string" || !GATE_ID_PATTERN.test(gate)) return false;
  return (await markingLaunch(env, { projectRoot, initiative, gate }).catch(() => null)) !== null;
}

/**
 * Records the person's answer to a gate on this machine in the launch folder of the session that marked it, and resumes that session
 * when none of its runs and no other launched session of the initiative runs: { id, resumed, reason }, or null for an unmarked gate.
 * While one of its runs runs, the answer is kept for that run, whose supervisor resumes the session once if the run ends with the gate pending.
 */
export async function answerLaunchGate({ projectRoot, initiative, gate, entry, env = process.env }: { projectRoot: string; initiative: string; gate: any; entry: any; env?: NodeJS.ProcessEnv }) {
  if (typeof gate !== "string" || !GATE_ID_PATTERN.test(gate)) return null;
  const found = await markingLaunch(env, { projectRoot, initiative, gate });
  if (!found) return null;
  const { id } = found.record;
  try {
    return await withLaunchLock(env, async () => {
      const record = await readLaunchRecord(found.folder);
      if (!record) return { id, resumed: false, reason: unknownLaunch(id).message };
      const running = launchRunning(record);
      const current = await readGateRecord(found.folder);
      const answer = { entry, gate, run: running ? record.runs.at(-1).token : null, resumed: false };
      await writeGateRecord(found.folder, { ...current, answers: [...current.answers.filter((item) => item.entry !== entry), answer] });
      if (running) return { id, resumed: false, reason: "The session is running and receives the answer there." };
      if (await otherRunning(env, { initiative: record.initiative, store: record.store, except: id })) return { id, resumed: false, reason: `Another launched session of ${record.initiative} is running on this machine.` };
      try {
        await resumeLocked(env, found.folder, id, "gate");
        return { id, resumed: true, reason: null };
      } catch (error) {
        if (!(error instanceof LaunchError)) throw error;
        return { id, resumed: false, reason: error.message };
      }
    });
  } catch (error) {
    return { id, resumed: false, reason: error instanceof LaunchError ? error.message : "Prism could not record the answer for the launched session." };
  }
}

/**
 * After a run that exited 0, resumes the session once with cause gate when an answer recorded for that run on this machine names a gate
 * that is still pending in the initiative's coordination state; each recorded answer causes at most one resume. Answers whether it resumed.
 */
export async function resumeForAnswers({ id, token, env = process.env }: { id: string; token: string; env?: NodeJS.ProcessEnv }) {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return false;
  const folder = launchFolder(env, id);
  return withLaunchLock(env, async () => {
    const record = await readLaunchRecord(folder);
    const run = record?.runs.find((entry: any) => entry.token === token);
    if (!run?.endedAt || run !== record.runs.at(-1) || run.stopRequestedAt || run.exit?.code !== 0 || run.exit?.signal) return false;
    // A stop request for this run counts even when the supervisor did not act on it, such as one written while it drained the output.
    if ((await readStopRequest(folder))?.token === token) return false;
    const current = await readGateRecord(folder);
    const due = current.answers.filter((answer) => answer.run === token && !answer.resumed);
    if (!due.length) return false;
    const read = await readCoordinationState({ projectRoot: record.checkout, initiative: record.initiative }).catch(() => null);
    const pending = new Set((read?.valid ? read.state?.pending ?? [] : []).filter((gate: any) => gate && typeof gate === "object").map((gate: any) => gate.id));
    // Every answer of the run is spent here, so none causes a second resume, whether or not this one starts.
    await writeGateRecord(folder, { ...current, answers: current.answers.map((answer) => (answer.run === token ? { ...answer, resumed: true } : answer)) });
    if (!due.some((answer) => pending.has(answer.gate))) return false;
    try {
      await resumeLocked(env, folder, id, "gate");
      return true;
    } catch (error) {
      if (error instanceof LaunchError) return false;
      throw error;
    }
  });
}

// A run whose host ended on its own after the stop request was written, before its supervisor read it, still ended after a stop request:
// the request's time is recorded in the run, so every view shows it stopped. The supervisor writes nothing more once it recorded the end.
// A run whose host ended before the request was written, while its supervisor still drained the output, keeps the state of its own end.
async function markStopped(env: NodeJS.ProcessEnv, folder: string, token: string) {
  return withLaunchLock(env, async () => {
    const record = await readLaunchRecord(folder);
    const run = record?.runs.find((entry: any) => entry.token === token);
    if (!run?.endedAt) return null;
    if (run.stopRequestedAt) return record;
    const request = await readStopRequest(folder);
    if (request?.token !== token) return record;
    const parsed = Date.parse(request.requestedAt ?? "");
    const at = Number.isFinite(parsed) ? parsed : Date.now();
    if (at > Date.parse(run.endedAt)) return record;
    run.stopRequestedAt = new Date(at).toISOString();
    await writeLaunchRecord(folder, record);
    return record;
  });
}

/**
 * Asks a launched session's supervisor to stop through its launch folder, so any process on this machine can ask,
 * and answers the launch view in state stopped once the supervisor has recorded the run's end.
 */
export async function stopLaunch({ id, env = process.env }: { id: string; env?: NodeJS.ProcessEnv }) {
  const unknown = () => refuse("unknown_launch", `No launched session ${String(id)} exists on this machine.`);
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) throw unknown();
  const folder = launchFolder(env, id);
  if (!(await readLaunchRecord(folder))) throw unknown();
  const run = await withLaunchLock(env, async () => {
    const record = await readLaunchRecord(folder);
    if (!record) throw unknown();
    const status = lastRunStatus(record);
    if (status === "lost") throw refuse("supervision_lost", SUPERVISION_LOST);
    if (status !== "running") throw refuse("launch_not_running", "The session is not running.");
    const last = record.runs.at(-1);
    if ((await readStopRequest(folder))?.token !== last.token) await writeStopRequest(folder, last.token);
    return last;
  });
  const grace = Number.isSafeInteger(run.stopGraceMs) && run.stopGraceMs >= 0 ? run.stopGraceMs : stopGraceMs(env);
  const deadline = Date.now() + grace + STOP_SETTLE_MS;
  for (;;) {
    const record = await readLaunchRecord(folder);
    if (!record) throw unknown();
    const current = record.runs.find((entry: any) => entry.token === run.token);
    if (current?.endedAt) return launchView(current.stopRequestedAt ? record : await markStopped(env, folder, run.token) ?? record);
    if (lastRunStatus(record) === "lost") throw refuse("supervision_lost", SUPERVISION_LOST);
    if (Date.now() >= deadline) throw refuse("stop_timeout", `The session did not stop within ${Math.ceil((grace + STOP_SETTLE_MS) / 1000)} seconds; its supervisor keeps ending it.`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 4));
  }
}

// The record store of the page's checkout and the launch view of a record as that checkout reads its initiative's pending gates,
// each initiative's coordination state read once.
async function pageViewer(projectRoot: string, at: number) {
  const checkout = await realpath(projectRoot);
  const store = await storeLocation(checkout);
  const pendingOf = new Map();
  const pending = (initiative: string | null) => {
    if (typeof initiative !== "string") return Promise.resolve([]);
    if (!pendingOf.has(initiative)) {
      pendingOf.set(initiative, readCoordinationState({ projectRoot: checkout, initiative }).then((read) => (read.valid ? read.state?.pending ?? [] : [])).catch(() => []));
    }
    return pendingOf.get(initiative);
  };
  const factsOf = async (folder: string, record: any) => {
    // The gate record is read before the result marks, which settleRunResult writes first, so a marked no-result gate always has its mark here.
    const gates = await readGateRecord(folder);
    const results = await readResultMarks(folder);
    const facts = gateFacts(gates, await pending(record.initiative), noResultGates(results));
    const permission = (await launchRequests(folder, record, at))[0] ?? null;
    return { gates: facts, permission, results };
  };
  const viewOf = async (folder: string, record: any) => {
    let read = await factsOf(folder, record);
    // The record was read before these reads, so a run whose supervisor recorded its end and exited meanwhile is read again rather than shown as lost.
    const current = await confirmedLaunchRecord(folder, record);
    // That supervisor marked its result check before it recorded the end, and its result before it exited, so marks read before the end
    // may hold neither: they are read again after the record, and the ended run never shows as finished before Prism checked its result.
    if (current !== record) read = await factsOf(folder, current);
    const view = launchView(current, { now: at, ...read });
    // A check mark read just before its supervisor recorded the run's result and exited names a process that is gone by the time the view
    // asks whether it lives, so the run would show as finished; the marks are read once more, and then hold the result the supervisor recorded.
    const token = current.runs.at(-1)?.token;
    if (view.state === "finished" && read.results.checks.some((check: any) => check.run === token)) return launchView(current, { now: at, ...(await factsOf(folder, current)) });
    return view;
  };
  return { checkout, store, viewOf };
}

type PageViewer = Awaited<ReturnType<typeof pageViewer>>;

const byLaunch = (left: any, right: any) => (right.launchedAt ?? "").localeCompare(left.launchedAt ?? "") || right.id.localeCompare(left.id);

/** Every launched session of this machine whose checkout shares the record store of projectRoot, the most recently launched first. */
export async function listLaunches({ projectRoot, env = process.env, now = Date.now() }: { projectRoot: string; env?: NodeJS.ProcessEnv; now?: number }) {
  const at = typeof now === "number" ? now : Date.parse(now);
  const { store, viewOf } = await pageViewer(projectRoot, at);
  const launches: any[] = [];
  const candidates: { folder: string; record: any }[] = [];
  for (const { folder, record } of await listLaunchRecords(env)) {
    if (!record) continue;
    if (expired(record, at)) {
      candidates.push({ folder, record });
      continue;
    }
    if (record.store !== store || !record.runs.length) continue;
    launches.push(await viewOf(folder, record));
  }
  // Removal re-reads each record under the lock that starts and resumes hold, so a run that a resume is starting keeps its folder.
  // When the lock stays busy, the expired folders wait for the next list.
  const kept = candidates.length ? await withLaunchLock(env, async () => {
    const still: { folder: string; record: any }[] = [];
    for (const { folder } of candidates) {
      const current = await readLaunchRecord(folder);
      if (!current) continue;
      if (expired(current, at)) await removeLaunchFolder(folder, current);
      else still.push({ folder, record: current });
    }
    return still;
  }).catch(() => []) : [];
  for (const { folder, record } of kept) {
    if (record.store === store && record.runs.length) launches.push(await viewOf(folder, record));
  }
  return { launches: launches.sort(byLaunch) };
}

// Archiving: a mark beside the record of an ended launched session, written and removed only under the launch lock, so no resume
// starts between the state check and the write. A mark whose session ran or waited again is stale, and a listing removes it.
const STALE_MARK_LOCK_MS = 2000;
const notEnded = () => refuse("launch_not_ended", "Only a finished, failed, stopped, or blocked session can be archived.");
const sameMark = (left: ArchiveMark | null, right: ArchiveMark | null) => left !== null && right !== null && left.archivedAt === right.archivedAt && left.runs === right.runs;

interface PageLaunch {
  folder: string;
  record: any;
  view: any;
}

// The launch that the page lists, as listLaunches lists it for the checkout: { folder, record, view }, or null. The caller holds the launch lock.
async function pageLaunch(env: NodeJS.ProcessEnv, id: unknown, viewer: PageViewer, at: number): Promise<PageLaunch | null> {
  if (typeof id !== "string" || !LAUNCH_ID_PATTERN.test(id)) return null;
  const folder = launchFolder(env, id);
  const info = await lstat(folder).catch(() => null);
  if (!info?.isDirectory() || info.isSymbolicLink()) return null;
  const record = await readLaunchRecord(folder);
  if (!record || record.id !== id || record.store !== viewer.store || !record.runs.length || expired(record, at)) return null;
  return { folder, record, view: await viewer.viewOf(folder, record) };
}

async function archiveLocked(found: PageLaunch, at: number) {
  const mark = await readArchiveMark(found.folder);
  if (archivedNow(mark, found.record, found.view.state)) return false;
  await writeArchiveMark(found.folder, { archivedAt: new Date(at).toISOString(), runs: found.record.runs.length });
  return true;
}

/**
 * Archives a launched session that the page lists and that ended, ended without a result included: { archived: [id] }, or
 * { archived: [] } when it is already archived. It resolves the session's unanswered no-result gate and starts no run.
 */
export async function archiveLaunch({ projectRoot, id, env = process.env }: { projectRoot: string; id: string; env?: NodeJS.ProcessEnv }) {
  const viewer = await pageViewer(projectRoot, Date.now());
  const archived = await withLaunchLock(env, async () => {
    const at = Date.now();
    const found = await pageLaunch(env, id, viewer, at);
    if (!found) throw unknownLaunch(id);
    if (!launchEnded(found.view.state)) throw notEnded();
    return (await archiveLocked(found, at)) ? found : null;
  });
  // Archiving starts no run and closes the session's unanswered no-result gate, after the lock, since a gate change may take it.
  if (!archived) return { archived: [] };
  await withdrawNoResultGates(archived.folder, archived.record, ARCHIVED).catch(() => {});
  return { archived: [id] };
}

/** Removes the archive mark of a launched session that the page lists: { unarchived: [id] }, or { unarchived: [] } when it was not archived. */
export async function unarchiveLaunch({ projectRoot, id, env = process.env }: { projectRoot: string; id: string; env?: NodeJS.ProcessEnv }) {
  const viewer = await pageViewer(projectRoot, Date.now());
  return withLaunchLock(env, async () => {
    const found = await pageLaunch(env, id, viewer, Date.now());
    if (!found) throw unknownLaunch(id);
    const mark = await readArchiveMark(found.folder);
    if (!mark) return { unarchived: [] };
    await removeArchiveMark(found.folder);
    return { unarchived: archivedNow(mark, found.record, found.view.state) ? [id] : [] };
  });
}

/**
 * Archives every launched session that the page lists, that ended, and that is not archived: { archived: [ids] }, failed ones first and
 * then the latest launched first, the order the agents list gives them. Each one's unanswered no-result gate is resolved.
 */
export async function archiveEndedLaunches({ projectRoot, env = process.env }: { projectRoot: string; env?: NodeJS.ProcessEnv }) {
  const viewer = await pageViewer(projectRoot, Date.now());
  const archived = await withLaunchLock(env, async () => {
    const at = Date.now();
    const found: PageLaunch[] = [];
    for (const { record } of await listLaunchRecords(env)) {
      const launch = record ? await pageLaunch(env, record.id, viewer, at) : null;
      if (launch && launchEnded(launch.view.state)) found.push(launch);
    }
    found.sort((left, right) => (left.view.state === "failed" ? 0 : 1) - (right.view.state === "failed" ? 0 : 1) || byLaunch(left.view, right.view));
    const archived: PageLaunch[] = [];
    for (const launch of found) if (await archiveLocked(launch, at)) archived.push(launch);
    return archived;
  });
  for (const launch of archived) await withdrawNoResultGates(launch.folder, launch.record, ARCHIVED).catch(() => {});
  return { archived: archived.map((launch) => launch.record.id) };
}

/**
 * The ids of the listed launch views that are archived now. A mark whose session ran or waited again, or ran again and ended, is removed
 * under the launch lock unless it changed meanwhile; when the lock stays busy it waits for the next read.
 */
export async function archivedLaunches({ launches, env = process.env }: { launches: any[]; env?: NodeJS.ProcessEnv }) {
  const archived = new Set<string>();
  const stale: { folder: string; mark: ArchiveMark }[] = [];
  for (const view of Array.isArray(launches) ? launches : []) {
    if (typeof view?.id !== "string" || !LAUNCH_ID_PATTERN.test(view.id)) continue;
    const folder = launchFolder(env, view.id);
    const mark = await readArchiveMark(folder);
    if (!mark) continue;
    const record = await readLaunchRecord(folder);
    // A record that changed since the view was read is judged by the next read.
    if (!record || record.runs.length !== view.runs) continue;
    if (archivedNow(mark, record, view.state)) archived.add(view.id);
    else stale.push({ folder, mark });
  }
  if (stale.length) {
    await withLaunchLock(env, async () => {
      for (const { folder, mark } of stale) if (sameMark(await readArchiveMark(folder), mark)) await removeArchiveMark(folder);
    }, STALE_MARK_LOCK_MS).catch(() => {});
  }
  return archived;
}
