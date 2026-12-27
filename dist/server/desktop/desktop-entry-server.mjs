// Generated from src/server/desktop/desktop-entry-server.mts by scripts/native-build/compile.mjs.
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
const REPLACE_WAIT_MS = 60 * 1e3;
const HEALTH_TIMEOUT_MS = 2e3;
const RETRY_MS = 100;
const QUIT_PLACE = "?desktop=quit";
const ATTENTION_MS = 60 * 1e3;
const RUNNING_MS = 15 * 1e3;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
process.stdout.on("error", (error) => log.warn("desktop_output_failed", errorFields(error)));
function send(message) {
  return new Promise((resolve) => {
    try {
      process.stdout.write(`${JSON.stringify(message)}
`, () => resolve());
    } catch {
      resolve();
    }
  });
}
function replaceWaitMs() {
  const value = Number(process.env.PRISM_DESKTOP_REPLACE_WAIT_MS);
  return Number.isFinite(value) && value >= 0 ? value : REPLACE_WAIT_MS;
}
function everyMs(name, usual) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : usual;
}
async function askToClose(directory, asked) {
  const discovery = await readDiscovery(directory).catch(() => null);
  if (!discovery || typeof discovery.controlToken !== "string" || asked.has(discovery.controlToken)) return;
  const health = await controlRequest(discovery, "GET", "/control/health", void 0, HEALTH_TIMEOUT_MS).catch(() => null);
  if (!health) return;
  asked.add(discovery.controlToken);
  log.info("desktop_replacing_server", { startedBy: typeof health.startedBy === "string" ? health.startedBy : null, pluginVersion: typeof health.pluginVersion === "string" ? health.pluginVersion : null });
  await controlRequest(discovery, "POST", "/control/shutdown", { handoff: true }, HEALTH_TIMEOUT_MS).catch((error) => log.warn("desktop_shutdown_unanswered", errorFields(error)));
}
async function startServer(directory, options) {
  const deadline = Date.now() + replaceWaitMs();
  const asked = /* @__PURE__ */ new Set();
  for (; ; ) {
    await askToClose(directory, asked);
    try {
      return await startReviewApp({ directory, ...options });
    } catch (error) {
      if (error?.code !== "lock_timeout") throw error;
    }
    if (Date.now() >= deadline) return null;
    await sleep(Math.min(RETRY_MS, Math.max(0, deadline - Date.now())));
  }
}
function placeUrl(root, place) {
  if (typeof place !== "string") return root;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(place) || /^[\\/]{2}/.test(place)) return root;
  let target;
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
async function runDesktopEntry() {
  const { version } = JSON.parse(await readFile(pluginURL(".claude-plugin", "plugin.json"), "utf8"));
  nameProcess("server", null, version);
  startProcessLog("desktop-entry", { version });
  configureRecordSync({ watchPending: true, log });
  setRunLauncher(launchRunSession);
  const directory = reviewAppDirectory();
  let openAtLogin = null;
  let quitAsked = false;
  let quit = () => {
    quitAsked = true;
  };
  const desktop = {
    openAtLogin: () => openAtLogin,
    setOpenAtLogin: (value) => send({ type: "set", openAtLogin: value }),
    quit: () => quit()
  };
  let app;
  try {
    app = await startServer(directory, {
      pluginVersion: version,
      startedBy: "desktop",
      // The desktop app keeps its server running until the person quits, so it never closes for idleness.
      idleMs: Infinity,
      show: (url, { sessionStart = false } = {}) => void send({ type: "show", url, ...sessionStart ? { sessionStart } : {} }),
      desktop
    });
  } catch (error) {
    log.warn("desktop_start_failed", errorFields(error));
    await send({ type: "stopped", reason: `the server did not start: ${error?.message ?? String(error)}` });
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
  const root = app.viewerUrl;
  let stopping = null;
  const stopOnce = (reason, code, closeServer) => {
    stopping ??= (async () => {
      log.info("desktop_stopping", { reason });
      clearInterval(attentionTimer);
      clearInterval(runningTimer);
      if (closeServer) await app.close({ handoff: false });
      await app.closed;
      handOffRecordSyncs();
      await send({ type: "stopped", reason });
      log.info("process_stopping", { reason });
      await log.flush();
      process.exit(code);
    })();
    return stopping;
  };
  const stop = (reason) => stopOnce(reason, 0, true);
  quit = () => void stop("quit");
  void app.closed.then(() => stopOnce("the server closed", 1, false));
  const opened = (place) => app.grantedUrl(placeUrl(root, place));
  let lastAttention = JSON.stringify([]);
  const sendAttention = async (waiting) => {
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
  async function answer(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      message = null;
    }
    if (message === null || typeof message !== "object" || Array.isArray(message)) return send({ type: "error", message: "not a JSON object" });
    const { type } = message;
    if (type === "attention") return sendAttention(await app.attention());
    if (type === "sessions") return send({ type: "sessions", running: await runningLaunches() });
    if (type === "open" || type === "link") return send({ type: "open", url: opened(message.place) });
    if (type === "desktop") {
      const value = message.openAtLogin;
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
  let queue = Promise.resolve();
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    if (stopping) return;
    queue = queue.then(() => answer(line)).catch((error) => {
      log.warn("desktop_message_failed", errorFields(error));
      return send({ type: "error", message: error?.message ?? String(error) });
    });
  });
  input.on("close", () => {
    queue = queue.then(() => stop("input closed"));
  });
  process.once("SIGINT", () => void stop("signal"));
  process.once("SIGTERM", () => void stop("signal"));
}
export {
  placeUrl,
  runDesktopEntry
};
