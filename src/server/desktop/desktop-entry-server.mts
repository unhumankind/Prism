import { readFile } from "node:fs/promises";
import readline from "node:readline";
import { errorFields, log, startProcessLog } from "../log.mjs";
import { pluginURL } from "../plugin-root.mjs";
import { nameProcess } from "../process-title.mjs";
import { controlRequest } from "../review/review-app-client.mjs";
import { readDiscovery, reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { startReviewApp } from "../review/review-app-server.mjs";
import { runningLaunches } from "../session/launched-sessions.mjs";
import { launchRunSession, setRunLauncher } from "../workflow/migration-runs.mjs";
import { configureRecordSync, handOffRecordSyncs } from "../workflow/record-store-sync.mjs";

// The desktop entry starts the personal server in its own process with the desktop starter mark, after asking any personal server that
// answers in the app folder to close with a hand-off, and then answers the shell's messages until the shell stops it or its input ends.
// It never ends a process by a signal: stopping only closes its own server, whose launched sessions run under detached supervisors.

const REPLACE_WAIT_MS = 60 * 1000;
const HEALTH_TIMEOUT_MS = 2000;
const RETRY_MS = 100;
const QUIT_PLACE = "?desktop=quit";
const ATTENTION_MS = 60 * 1000;
const RUNNING_MS = 15 * 1000;

type Message = Record<string, unknown>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A shell that has gone away leaves standard output closed, and a write to it fails with an error event, such as EPIPE, that would
// otherwise end the entry before its server closed; such a line is dropped, and the entry still stops as the end of its input says.
process.stdout.on("error", (error) => log.warn("desktop_output_failed", errorFields(error)));

// Each message is one line, written before anything that follows it, so a line sent just before the process exits still reaches the shell.
function send(message: Message) {
  return new Promise<void>((resolve) => {
    try {
      process.stdout.write(`${JSON.stringify(message)}\n`, () => resolve());
    } catch {
      resolve();
    }
  });
}

function replaceWaitMs() {
  const value = Number(process.env.PRISM_DESKTOP_REPLACE_WAIT_MS);
  return Number.isFinite(value) && value >= 0 ? value : REPLACE_WAIT_MS;
}

function everyMs(name: string, usual: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : usual;
}

// Asks the personal server that answers in the folder, whoever started it, to close with a hand-off, once for each server.
async function askToClose(directory: string, asked: Set<string>) {
  const discovery = await readDiscovery(directory).catch(() => null);
  if (!discovery || typeof discovery.controlToken !== "string" || asked.has(discovery.controlToken)) return;
  const health = await controlRequest(discovery, "GET", "/control/health", undefined, HEALTH_TIMEOUT_MS).catch(() => null);
  if (!health) return;
  asked.add(discovery.controlToken);
  log.info("desktop_replacing_server", { startedBy: typeof health.startedBy === "string" ? health.startedBy : null, pluginVersion: typeof health.pluginVersion === "string" ? health.pluginVersion : null });
  await controlRequest(discovery, "POST", "/control/shutdown", { handoff: true }, HEALTH_TIMEOUT_MS).catch((error: any) => log.warn("desktop_shutdown_unanswered", errorFields(error)));
}

// Starts the server once the folder's lock is free, or answers null when another server still holds it after the wait.
async function startServer(directory: string, options: any) {
  const deadline = Date.now() + replaceWaitMs();
  const asked = new Set<string>();
  for (;;) {
    await askToClose(directory, asked);
    try {
      return await startReviewApp({ directory, ...options });
    } catch (error: any) {
      if (error?.code !== "lock_timeout") throw error;
    }
    if (Date.now() >= deadline) return null;
    await sleep(Math.min(RETRY_MS, Math.max(0, deadline - Date.now())));
  }
}

/** The URL of a place under the server's URL: a relative URL that stays under it, else the server's URL itself. */
export function placeUrl(root: string, place: unknown) {
  if (typeof place !== "string") return root;
  // An absolute URL, also one without a scheme, never names a place.
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(place) || /^[\\/]{2}/.test(place)) return root;
  let target: URL;
  try {
    target = new URL(place, root);
  } catch {
    return root;
  }
  const base = new URL(root);
  if (target.origin !== base.origin || !target.pathname.startsWith(base.pathname)) return root;
  target.hash = "";
  return target.href;
}

export async function runDesktopEntry() {
  const { version } = JSON.parse(await readFile(pluginURL(".claude-plugin", "plugin.json"), "utf8"));
  nameProcess("server", null, version);
  startProcessLog("desktop-entry", { version });
  configureRecordSync({ watchPending: true, log });
  setRunLauncher(launchRunSession);
  const directory = reviewAppDirectory();

  // What the review app's page reads of the desktop app and asks of it: the start-at-login choice that the shell last sent, a change of it,
  // which the shell applies and sends back, and the quit that the person confirmed on the page.
  let openAtLogin: boolean | null = null;
  // The page can ask to quit as soon as the server listens, before the entry can stop it, so such a quit waits until it can.
  let quitAsked = false;
  let quit = () => { quitAsked = true; };
  const desktop = {
    openAtLogin: () => openAtLogin,
    setOpenAtLogin: (value: boolean) => send({ type: "set", openAtLogin: value }),
    quit: () => quit()
  };

  let app: any;
  try {
    app = await startServer(directory, {
      pluginVersion: version,
      startedBy: "desktop",
      // The desktop app keeps its server running until the person quits, so it never closes for idleness.
      idleMs: Infinity,
      show: (url: string, { sessionStart = false } = {}) => void send({ type: "show", url, ...(sessionStart ? { sessionStart } : {}) }),
      desktop
    });
  } catch (error) {
    log.warn("desktop_start_failed", errorFields(error));
    await send({ type: "stopped", reason: `the server did not start: ${(error as any)?.message ?? String(error)}` });
    await log.flush();
    process.exit(1);
  }
  if (!app) {
    log.info("process_stopping", { reason: "another Prism server did not close" });
    await send({ type: "stopped", reason: "another Prism server did not close" });
    await log.flush();
    process.exit(1);
  }
  log.info("review_app_started", { port: app.port ?? null, startedBy: "desktop" });
  const root: string = app.viewerUrl;

  // The entry stops once: the first stop, end of input, signal, or close of the server by itself sends the one `stopped` line and sets
  // the exit code, and every later one waits for that stop.
  let stopping: Promise<void> | null = null;
  const stopOnce = (reason: string, code: number, closeServer: boolean) => {
    stopping ??= (async () => {
      log.info("desktop_stopping", { reason });
      clearInterval(attentionTimer);
      clearInterval(runningTimer);
      if (closeServer) await app.close({ handoff: false });
      await app.closed;
      // A record that the server wrote in its last seconds is pushed by a detached process, since this one exits now.
      handOffRecordSyncs();
      await send({ type: "stopped", reason });
      log.info("process_stopping", { reason });
      await log.flush();
      process.exit(code);
    })();
    return stopping;
  };
  const stop = (reason: string) => stopOnce(reason, 0, true);
  quit = () => void stop("quit");

  // A server that closes by itself, as one that lost its lock does, ends the entry too.
  void app.closed.then(() => stopOnce("the server closed", 1, false));

  const opened = (place: unknown) => app.grantedUrl(placeUrl(root, place));

  // What waits on the person goes to the shell when asked, and unasked whenever the list differs from the one it last sent, checked every
  // PRISM_DESKTOP_ATTENTION_MS; the shell starts knowing of nothing that waits, so an empty list is never pushed first.
  let lastAttention = JSON.stringify([]);
  const sendAttention = async (waiting: unknown[]) => {
    lastAttention = JSON.stringify(waiting);
    await send({ type: "attention", waiting });
  };
  let checking = false;
  const attentionTimer = setInterval(async () => {
    if (checking || stopping) return;
    checking = true;
    try {
      const waiting = await app.attention();
      if (!stopping && JSON.stringify(waiting) !== lastAttention) await sendAttention(waiting);
    } catch (error) {
      log.warn("desktop_attention_failed", errorFields(error));
    } finally {
      checking = false;
    }
  }, everyMs("PRISM_DESKTOP_ATTENTION_MS", ATTENTION_MS));
  attentionTimer.unref();

  // How many launched sessions run, and the Agents page of the latest one whose checkout the app lists, which the shell's menu shows. It goes
  // to the shell whenever it changes, checked every PRISM_DESKTOP_RUNNING_MS; the shell starts knowing of none.
  let lastRunning = JSON.stringify({ count: 0, place: null });
  let counting = false;
  const checkRunning = async () => {
    if (counting || stopping) return;
    counting = true;
    try {
      const launches = await runningLaunches();
      const running = { count: launches.length, place: launches.map((launch) => app.agentsPlace(launch.project)).find((place) => place !== null) ?? null };
      if (!stopping && JSON.stringify(running) !== lastRunning) {
        lastRunning = JSON.stringify(running);
        await send({ type: "running", ...running });
      }
    } catch (error) {
      log.warn("desktop_running_failed", errorFields(error));
    } finally {
      counting = false;
    }
  };
  const runningTimer = setInterval(() => void checkRunning(), everyMs("PRISM_DESKTOP_RUNNING_MS", RUNNING_MS));
  runningTimer.unref();

  async function answer(line: string) {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      message = null;
    }
    if (message === null || typeof message !== "object" || Array.isArray(message)) return send({ type: "error", message: "not a JSON object" });
    const { type } = message as Message;
    if (type === "attention") return sendAttention(await app.attention());
    if (type === "sessions") return send({ type: "sessions", running: await runningLaunches() });
    // A link shows its page as the person's own open does. Any web page or program can write one, so the shell reads it into a place that names only a page.
    if (type === "open" || type === "link") return send({ type: "open", url: opened((message as Message).place) });
    if (type === "desktop") {
      const value = (message as Message).openAtLogin;
      if (typeof value !== "boolean") return send({ type: "error", message: "openAtLogin must be true or false" });
      openAtLogin = value;
      return;
    }
    if (type === "quit") {
      const running = await runningLaunches();
      if (running.length) return send({ type: "confirm", url: opened(QUIT_PLACE), running });
      return stop("quit");
    }
    if (type === "stop") return stop("stop");
    return send({ type: "error", message: `unknown message type ${String(type)}` });
  }

  if (quitAsked) quit();
  else {
    await send({ type: "ready", url: root, release: version });
    void checkRunning();
  }

  // Messages are answered one at a time, in the order they came, so each answer follows the one before it.
  let queue: Promise<unknown> = Promise.resolve();
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    if (stopping) return;
    queue = queue.then(() => answer(line)).catch((error) => {
      log.warn("desktop_message_failed", errorFields(error));
      return send({ type: "error", message: (error as any)?.message ?? String(error) });
    });
  });
  input.on("close", () => {
    queue = queue.then(() => stop("input closed"));
  });
  // A signal that the system sends this process closes its server as a stop does.
  process.once("SIGINT", () => void stop("signal"));
  process.once("SIGTERM", () => void stop("signal"));
}
