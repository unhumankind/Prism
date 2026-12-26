import { realpathSync } from "node:fs";
import { log } from "./log.mjs";
import { PLUGIN_ROOT } from "./plugin-root.mjs";
import { compareReleases } from "./review/plugin-releases.mjs";
import { START_HERE_VARIABLE, launchReviewApp } from "./review/review-app-client.mjs";
import { prepareDirectory } from "./review/review-app-discovery.mjs";
import { MOVE_START_MS, answeringRelease, appLockHeld, awaitStart, endStarted, moveAwaits } from "./review/release-move.mjs";
import { handedOffEntry } from "./review/successor.mjs";
import { type HomeRecord, ServerHomeError, copyAt, homeProblem, installRelease, isReleaseFolder, readHome, releaseFinding, releaseFolder, serverEntry, serverHomeOf, takesRelease, withServerHome } from "./server-home.mjs";

// The start of the personal server, from whichever copy of Prism a harness, a hook, or a command runs: a release package installs itself
// in the server home when it is newer, starts the server of the release that the home names as a process of its own, and ends once that
// server answers. A preview, a development copy, and a copy whose server home cannot be used serve in this process instead.
// Before it hands over, a start has the application folder in place and private, serves itself when it cannot use the server home, and
// leaves no server behind that it launched and that never answered, since such a server keeps the lock from every later one.

/** Whether the server runs from the server home, what keeps a release package's server out of it, or neither for a preview or a development copy. */
export type HomeState = { state: "in-use" | "none"; reason: null } | { state: "unusable"; reason: string };
/** What a start came to: this process serves, or a server that answers, or another start, does. */
type Start = { serves: true; home: HomeState } | { serves: false };
/** How a server that was marked to serve in its own process exits when it could not, which its starter tells from the end of one that served. */
export const NOT_SERVED_EXIT = 3;

// How long a start waits for another start of the server, or for the one that holds the server's lock, to answer.
const OTHER_START_MS = 75 * 1000;
const POLL_MS = 50;
// An earlier release's server that moves here ends the process it started, this one, MOVE_START_MS after its launch, and on Windows, or by
// force, without a word to it. So in a move this start gives its server up this long after its own process began, which is later than the
// launch, and has ended it well before that, also when the server ignores the request to stop.
const MOVED_START_MS = 20 * 1000;
const STOP_MS = 3 * 1000;
// How long past the mover's watch this start waits for it, before it takes the mover for gone.
const MOVER_MARGIN_MS = 5 * 1000;
const STOP_SIGNALS: NodeJS.Signals[] = ["SIGTERM", "SIGINT"];

const ELSEWHERE: Start = { serves: false };
const OUTSIDE: Start = { serves: true, home: { state: "none", reason: null } };
const unusable = (reason: string): Start => {
  log.warn("server_home_unusable", { reason });
  return { serves: true, home: { state: "unusable", reason } };
};
const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

// The mark is the starter's word to this one process, so nothing that this process starts inherits it.
function takeStartHere() {
  const marked = process.env[START_HERE_VARIABLE] === "1";
  delete process.env[START_HERE_VARIABLE];
  return marked;
}

/** Starts the personal server in the application folder `directory` for this copy of Prism, and says whether this process is to serve. */
export async function startServer(directory: string): Promise<Start> {
  const here = takeStartHere();
  const root = realpathSync.native(PLUGIN_ROOT);
  const copy = copyAt(root);
  if (copy.kind === "preview") return OUTSIDE;
  // The folder comes first: the home's real place is known only once it exists, and no code of a home that others could exchange may start.
  await prepareDirectory(directory);
  const home = serverHomeOf(directory);
  if (copy.kind === "development") {
    // `prism restart-server` moves the server to this copy whatever the server home names, also when a relay starts it in the gap.
    if (here || handedOffEntry(directory) === serverEntry(root)) return OUTSIDE;
    if (homeProblem(home) !== null) return OUTSIDE;
    const record = readHome(home);
    if (record.current === null || copy.release === null || compareReleases(record.current, copy.release) !== 1) return OUTSIDE;
    if (await anotherServes(directory)) return ELSEWHERE;
    const reason = releaseFinding(home, record, record.current) ?? await startFromHome(directory, home, record.current, await timeLeft(directory, copy.release));
    if (reason === null) return ELSEWHERE;
    log.warn("server_home_release_not_started", { release: record.current, reason });
    return OUTSIDE;
  }
  const inHome = isReleaseFolder(home, root, copy.release);
  if (here && inHome) return { serves: true, home: { state: "in-use", reason: null } };
  // Only a running server changes the server home, and starts without one change it one at a time, so a start holds it until its server answers.
  const deadline = Date.now() + OTHER_START_MS;
  while (Date.now() < deadline) {
    let start: { value: Start } | null;
    try {
      start = await withServerHome(directory, async () => (await anotherServes(directory)) ? ELSEWHERE : startRelease(directory, home, root, copy.release));
    } catch (error) {
      if (!(error instanceof ServerHomeError)) throw error;
      return await anotherServes(directory) ? ELSEWHERE : unusable(error.message);
    }
    if (start !== null) return start.value;
    if (await answeringRelease(directory) !== undefined) return ELSEWHERE;
    await sleep(POLL_MS);
  }
  return unusable(`another start of Prism has held ${home} for more than ${OTHER_START_MS / 1000} seconds`);
}

// Whether a server answers, or holds the lock: as a start that meets a held lock always did, this one then starts none, also once that
// server is gone, since whoever stopped it may mean to leave none running. It only waits, so its starter need not start another meanwhile.
async function anotherServes(directory: string) {
  if (await answeringRelease(directory) !== undefined) return true;
  if (!await appLockHeld(directory)) return false;
  const deadline = Date.now() + OTHER_START_MS;
  while (Date.now() < deadline && await answeringRelease(directory) === undefined && await appLockHeld(directory)) await sleep(POLL_MS);
  return true;
}

// Installs this release package when the server home takes it and runs the server of the release that the home then names.
async function startRelease(directory: string, home: string, root: string, release: string): Promise<Start> {
  const problem = homeProblem(home);
  if (problem) return unusable(problem);
  const install = () => installRelease({ home, root, release, source: "plugin" });
  try {
    let record: HomeRecord = readHome(home);
    if (takesRelease(record, release)) {
      record = await install();
      log.info("server_home_installed", { release, from: root });
    }
    const { current } = record;
    if (current === null) return unusable(`release ${release} did not start from it before`);
    let finding = releaseFinding(home, record, current);
    // This copy is of the same release, so it puts the folder right; a release that this copy is not stays as it is.
    if (finding !== null && current === release && !isReleaseFolder(home, root, release)) {
      log.warn("server_home_repaired", { release, reason: finding });
      record = await install();
      finding = releaseFinding(home, record, current);
    }
    if (finding !== null) return unusable(finding);
    const withinMs = await timeLeft(directory, release);
    const reason = await startFromHome(directory, home, current, withinMs);
    if (reason === null) return ELSEWHERE;
    // Too little of the mover's watch is left to serve from this copy, so its own release's server is the next one.
    if (withinMs !== null && processAge() >= MOVED_START_MS && await moverGoesOn(directory)) return ELSEWHERE;
    return unusable(`release ${current} did not start from it: ${reason}`);
  } catch (error) {
    if (error instanceof ServerHomeError) return unusable(error.message);
    throw error;
  }
}

const processAge = () => process.uptime() * 1000;

// How long the server that this start of `release` launches has to answer when a mover waits for it, or null for the usual time.
const timeLeft = async (directory: string, release: string | null) => (release !== null && await moveAwaits(directory, release) ? MOVED_START_MS - processAge() : null);

// Waits for the mover to end this process, as it does once its watch is over, or for a server to answer. Answers whether one does, or
// holds the lock; if not, the mover is gone and starts none.
async function moverGoesOn(directory: string) {
  while (processAge() < MOVE_START_MS + MOVER_MARGIN_MS && await answeringRelease(directory) === undefined) await sleep(POLL_MS);
  return anotherServes(directory);
}

// Starts the server of a release folder on this process's Node.js, and answers null once a server answers, or why none did, once the server
// it launched is ended. `withinMs` is how long that server has to answer, or null for the usual time.
async function startFromHome(directory: string, home: string, release: string, withinMs: number | null): Promise<string | null> {
  if (withinMs !== null && withinMs <= 0) return "the move to it left no time to start it";
  const environment: Record<string, string> = { [START_HERE_VARIABLE]: "1" };
  if (process.env.PRISM_STARTED_BY === "desktop") environment.PRISM_STARTED_BY = "desktop";
  // Whoever ends this start before a server answers, as a mover does, means its server too, which is a process of its own.
  let stopping: Promise<void> | null = null;
  const stop = (signal: NodeJS.Signals) => { stopping ??= stopWithServer(signal); };
  async function stopWithServer(signal: NodeJS.Signals) {
    if (child && await answeringRelease(directory) === undefined) await endStarted(child, undefined, STOP_MS);
    unlisten();
    process.kill(process.pid, signal);
  }
  const unlisten = () => { for (const signal of STOP_SIGNALS) process.off(signal, stop); };
  for (const signal of STOP_SIGNALS) process.on(signal, stop);
  const child = launchReviewApp({ directory, entry: serverEntry(releaseFolder(home, release)), environment });
  try {
    // Another start's server may have won the lock, and serves the person as well.
    return await awaitStart(directory, child, () => true, { servedExit: true, stopMs: STOP_MS, ...(withinMs === null ? {} : { withinMs }) });
  } finally {
    // A start that is asked to stop goes on to nothing else.
    if (stopping !== null) await stopping;
    unlisten();
  }
}
