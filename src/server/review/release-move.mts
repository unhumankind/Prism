import type { ChildProcess } from "node:child_process";
import { lstat, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { errorFields, log } from "../log.mjs";
import { pluginPath } from "../plugin-root.mjs";
import { writeAtomically } from "../workflow/artifact-store.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
import { releaseProblem } from "../installed-releases.mjs";
import { compareReleases } from "./plugin-releases.mjs";
import { START_HERE_VARIABLE, controlRequest, launchReviewApp } from "./review-app-client.mjs";
import { APP_LOCK_STALE_MS, lockPath, readDiscovery } from "./review-app-discovery.mjs";

// A personal server that a plugin started moves itself between calls to a newer release that its harness installs. The stopping server
// records the move in release-move.json in its state folder before it releases its lock; once the lock is released, its process starts the
// newer release's server and watches it, and when no server of that release answers, records why, ends a server it started that still
// runs, and starts the server of its own release again. The server of the newer release marks the move arrived once it holds the lock and
// is ready to answer, and an older server that starts soon after a move that did not arrive never takes that release in its process.

const MOVE_FILE = "release-move.json";
/** How long the stopping server's process waits for the newer release's server to answer. */
export const MOVE_START_MS = 30 * 1000;
/** How long after its start a server tells each session context that it opens what moved. */
export const MOVE_NOTICE_MS = 60 * 1000;
/**
 * How long after the stop a move record counts for a server that starts: the watch, then a minute, so the server started in place of
 * one that did not answer finds it, while a later deliberate start, such as one after an idle stop, may try the release again.
 */
export const MOVE_RECORD_MS = MOVE_START_MS + MOVE_NOTICE_MS;
// A started server that runs on past the watch gets this long to end after it is asked to, and is then ended by force.
const STOP_MS = 10 * 1000;
const POLL_MS = 50;
const HEALTH_TIMEOUT_MS = 1000;

/** The record of a move: from the stopping server's release to the newer release in its folder, whether it arrived, and why not. */
export type MoveRecord = { from: string; to: string; folder: string; at: string; arrived: boolean; reason: string | null };

const moveFile = (directory: string) => path.join(directory, MOVE_FILE);
const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function validRecord(value: any): value is MoveRecord {
  return value !== null && typeof value === "object" && typeof value.from === "string" && typeof value.to === "string" && typeof value.folder === "string"
    && typeof value.at === "string" && typeof value.arrived === "boolean" && (value.reason === null || typeof value.reason === "string");
}

/** The move record of the state folder, or null when there is none or it is not one this server trusts. */
export async function readMoveRecord(directory: string): Promise<MoveRecord | null> {
  try {
    const file = moveFile(directory);
    const info = await lstat(file);
    if (!info.isFile() || (process.platform !== "win32" && (info.uid !== process.getuid!() || (info.mode & 0o077) !== 0))) return null;
    const value = parseStoreJson(await readFile(file, "utf8"));
    return validRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** Writes the move record, private to the person. */
export async function writeMoveRecord(directory: string, record: MoveRecord) {
  await writeAtomically(moveFile(directory), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
}

// Whether a move record still counts at `now`: it is no older than MOVE_RECORD_MS, and not dated in the future.
function isRecent(record: MoveRecord, now: number) {
  const age = now - Date.parse(record.at);
  return age >= 0 && age <= MOVE_RECORD_MS;
}

/**
 * What a server of `release` that now holds the lock finds of a recent move that has not arrived: `moved`, the move to its release, which
 * it marks arrived with markArrived once it is ready to answer; or `notMoved`, a move to a newer release than its own, whose folder and
 * release it never takes; or neither, for no record, an arrived or older one, or a move to a release that is not newer than its own.
 */
export async function readArrival(directory: string, release: string, now = Date.now()): Promise<{ moved: MoveRecord | null; notMoved: MoveRecord | null }> {
  const record = await readMoveRecord(directory);
  if (!record || record.arrived || !isRecent(record, now)) return { moved: null, notMoved: null };
  if (record.to === release) return { moved: record, notMoved: null };
  return compareReleases(release, record.to) === -1 ? { moved: null, notMoved: record } : { moved: null, notMoved: null };
}

/**
 * Whether the server of another release waits for this start of `release`: a recent move to it has neither arrived nor failed. The mover
 * ends the process it started MOVE_START_MS after it launched it, whatever that process started itself. An older record without an end is
 * of a mover that is gone, as after the computer went down during the move.
 */
export async function moveAwaits(directory: string, release: string, now = Date.now()) {
  const record = await readMoveRecord(directory);
  return record !== null && record.to === release && !record.arrived && record.reason === null && isRecent(record, now);
}

/** Marks the move arrived, unless the record changed since it was read. */
export async function markArrived(directory: string, record: MoveRecord) {
  const current = await readMoveRecord(directory);
  if (!current || current.at !== record.at || current.to !== record.to || current.arrived) return;
  await writeMoveRecord(directory, { ...current, arrived: true });
  log.info("server_move_arrived", { from: record.from, to: record.to });
}

/** The release of the server that answers health now, null when it names none, or undefined when none answers. */
export async function answeringRelease(directory: string): Promise<string | null | undefined> {
  const discovery = await readDiscovery(directory);
  if (!discovery || discovery.handoff === true) return undefined;
  const health = await controlRequest(discovery, "GET", "/control/health", undefined, HEALTH_TIMEOUT_MS).catch(() => null);
  if (!health) return undefined;
  return typeof health.pluginVersion === "string" ? health.pluginVersion : null;
}

// A server that starts holds a lock that it renews, so a started server that exited may have lost the start to one that still starts;
// a lock whose owner is gone, such as the started server itself, is one the next start takes over at once.
const pidAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (error: any) { return error.code === "EPERM"; }
};
/** Whether a running process holds the server's lock. */
export async function appLockHeld(directory: string) {
  const info = await stat(lockPath(directory)).catch(() => null);
  if (info === null || Date.now() - info.mtimeMs > APP_LOCK_STALE_MS) return false;
  const owner = await readFile(lockPath(directory), "utf8").then(parseStoreJson).catch(() => null);
  return !(Number.isSafeInteger(owner?.pid) && owner.pid > 0) || pidAlive(owner.pid);
}

// Settles once a started process has ended, also one that ended before it was asked about.
const exitOf = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>((resolve) => child.once("exit", () => resolve()));

/** Ends a started server that runs on, by the handle of its start alone: asked first, as a stop asks, then by force after `stopMs`. */
export async function endStarted(child: ChildProcess, exited: Promise<void> = exitOf(child), stopMs = STOP_MS) {
  try { child.kill("SIGTERM"); } catch {}
  let timer: NodeJS.Timeout | undefined;
  const ended = await Promise.race([exited.then(() => true), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), stopMs); })]);
  clearTimeout(timer);
  if (ended) return;
  try { child.kill("SIGKILL"); } catch {}
  // The started server is detached and unreferenced, so its exit alone keeps this process alive for nothing: a timer of its own does,
  // for a bounded time, so the record and the start of this release follow however the forced end goes.
  await Promise.race([exited, sleep(stopMs)]);
}

/**
 * Waits up to `withinMs`, MOVE_START_MS unless given, for the server that `child` starts, itself or through a process of its own, to answer with a release that
 * `arrived` accepts, and answers null then, or why none did, once a started server that never answered is ended; a null child is one that
 * could not be launched. With `servedExit`, an exit with code 0 says that the server answered and was stopped since, as a server that was
 * marked to serve in its own process says, so a stop right after the start is not taken for a start that failed.
 * `stopMs` is how long a server that is ended gets after it is asked to.
 */
export async function awaitStart(directory: string, child: ChildProcess | null, arrived: (release: string | null) => boolean, { servedExit = false, withinMs = MOVE_START_MS, stopMs = STOP_MS } = {}): Promise<string | null> {
  const deadline = Date.now() + withinMs;
  let exit: { code: number | null; signal: string | null } | null = child ? null : { code: null, signal: null };
  const exited = child ? new Promise<void>((resolve) => child.once("exit", (code, signal) => { exit = { code, signal }; resolve(); })) : Promise.resolve();
  for (;;) {
    const release = await answeringRelease(directory);
    if (release !== undefined && arrived(release)) return null;
    const ended = exit as { code: number | null; signal: string | null } | null;
    if (servedExit && ended?.code === 0) return null;
    // Once the started server exited, only a server still starting under the lock can be the awaited one: no lock, or a server
    // of another release that answers, means none will be.
    if (ended && (release !== undefined || !(await appLockHeld(directory)))) {
      // Its last moment may have been the answer itself, so the server is asked once more.
      const last = await answeringRelease(directory);
      if (last !== undefined && arrived(last)) return null;
      return ended.signal ? `it ended by signal ${ended.signal} before it answered` : `it exited with code ${ended.code} before it answered`;
    }
    if (Date.now() >= deadline) {
      // A started server that never answered is ended, so it holds no lock that keeps the next server from starting.
      if (child && !ended) await endStarted(child, exited, stopMs);
      return `it did not answer within ${Math.ceil(withinMs / 1000)} seconds`;
    }
    await sleep(POLL_MS);
  }
}

/**
 * Starts the newer release's server of the move with the environment a relay gives a server it starts and waits up to MOVE_START_MS
 * for a server of that release to answer; when none does, writes why, and unless some server answers by then, starts the server of this
 * process's own release the same way. `root` is the real folder of the plugin that stops, whose harness installed the newer release.
 */
export async function completeMove(directory: string, record: MoveRecord, root: string) {
  // The folder is checked again right before its code starts, as the stop may have taken the person's drain time.
  let reason: string | null = releaseProblem(root, record.folder);
  if (reason === null) {
    log.info("server_move_starting", { from: record.from, to: record.to });
    const child = launchReviewApp({ directory, entry: path.join(record.folder, "dist", "server", "review-app.mjs") });
    reason = await awaitStart(directory, child, (release) => release === record.to);
    if (reason === null) return true;
  }
  log.warn("server_move_failed", { to: record.to, reason });
  // A server that marked the move arrived but never answered did not arrive, so the record says the move failed and why.
  const current = await readMoveRecord(directory);
  if (current && current.to === record.to && current.at === record.at) {
    await writeMoveRecord(directory, { ...current, arrived: false, reason }).catch((error) => log.warn("server_move_unrecorded", errorFields(error)));
  }
  if (await answeringRelease(directory) !== undefined) return false;
  // A development copy that ran its own server runs it again, whatever the server home names.
  launchReviewApp({ directory, entry: pluginPath("dist", "server", "review-app.mjs"), environment: { [START_HERE_VARIABLE]: "1" } });
  return false;
}
