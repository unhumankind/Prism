import { realpathSync } from "node:fs";
import { PLUGIN_ROOT, pluginPath, pluginVersion } from "./plugin-root.mjs";
import { folderProblem, sleep } from "./relay-connection.mjs";
import { appAlive, readDiscovery, reviewAppDirectory } from "./review/review-app-discovery.mjs";
import { START_HERE_VARIABLE, controlRequest, launchReviewApp } from "./review/review-app-client.mjs";
import { copyAt } from "./server-home.mjs";
import { readServerSettings } from "./workflow/personal-settings.mjs";

// `prism restart-server`: moves the person's personal server to the release of the plugin this command belongs to, since a newer plugin
// alone never replaces a running server of the same protocol. It stops the server that runs through the shutdown handoff, naming this
// plugin as the successor, so a relay that must start a server in the gap starts this release too, and it never stops a server that the
// desktop app started, which the desktop app keeps at its own release. A release package starts as any start of it does, so the server home
// decides which release then runs, while a development copy's server is that copy's own, whatever release the server home holds.

const HEALTH_TIMEOUT_MS = 2000;
// A stopping server gives the calls in progress the person's drain time, and their contexts up to 10 seconds more, before it exits,
// so the command waits the drain time and this much more.
const STOP_MARGIN_MS = 15 * 1000;
// A release package's start installs it and checks the server home before the server itself starts.
const START_MS = 45 * 1000;
const POLL_MS = 100;

const DESKTOP = "the Prism desktop app started your personal Prism server, so update the desktop app to change its release.";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

function health(discovery: any) {
  return controlRequest(discovery, "GET", "/control/health", undefined, HEALTH_TIMEOUT_MS).catch(() => null);
}

// Starts the server from this plugin and waits until a server other than the one stopped answers, which is this start's or the one a
// relay started in the gap from this plugin as the successor, and answers the release that runs: any for a release package, whose server
// home names it, and otherwise this plugin's own.
async function start(directory: string, release: string, stopped: string | null): Promise<string> {
  const fromHome = copyAt(PLUGIN_ROOT).kind === "release";
  const child = launchReviewApp({ directory, entry: pluginPath("dist", "server", "review-app.mjs"), environment: fromHome ? {} : { [START_HERE_VARIABLE]: "1" } });
  if (!child) throw new Error("its process could not be launched.");
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    const discovery = await readDiscovery(directory);
    if (discovery && discovery.controlToken !== stopped) {
      const answer = await health(discovery);
      if (answer) {
        if (fromHome && typeof answer.pluginVersion === "string") return answer.pluginVersion;
        if (answer.pluginVersion !== release) throw new Error(`the personal Prism server that started runs release ${String(answer.pluginVersion ?? "unknown")}, not release ${release}.`);
        return release;
      }
    }
    await sleep(POLL_MS);
  }
  throw new Error(`your personal Prism server did not start within ${START_MS / 1000} seconds.`);
}

/** Restarts the personal server from this plugin, at the release its server home then names for a release package, and answers the line to print, or throws with the reason. */
export async function restartServer() {
  const release = pluginVersion();
  if (release === null) throw new Error("this Prism plugin's manifest names no release.");
  const directory = reviewAppDirectory();
  const problem = await folderProblem(directory);
  if (problem) throw new Error(`${problem.reason}.${problem.hint ? ` ${problem.hint}` : ""}`);
  const discovery = await readDiscovery(directory);
  const running = discovery ? await health(discovery) : null;
  if (!running) {
    // A server that runs but does not answer is busy, and a second one would only lose the start to it.
    if (discovery && await appAlive(directory, discovery)) throw new Error("your personal Prism server is running but does not answer; try again once it does.");
    return `Started your personal Prism server at release ${await start(directory, release, null)}.`;
  }
  const startedBy = typeof running.startedBy === "string" ? running.startedBy : discovery!.startedBy;
  if (startedBy === "desktop") throw new Error(DESKTOP);
  const previous = String(running.pluginVersion ?? discovery!.pluginVersion ?? "unknown");
  const stopMs = (await readServerSettings({ directory })).drainSeconds * 1000 + STOP_MARGIN_MS;
  await controlRequest(discovery, "POST", "/control/shutdown", { handoff: true, successor: realpathSync.native(PLUGIN_ROOT) }, HEALTH_TIMEOUT_MS);
  const deadline = Date.now() + stopMs;
  while (alive(discovery!.pid) && Date.now() < deadline) await sleep(POLL_MS);
  if (alive(discovery!.pid)) throw new Error(`your personal Prism server did not stop within ${stopMs / 1000} seconds.`);
  return `Restarted your personal Prism server at release ${await start(directory, release, discovery!.controlToken)}; it ran release ${previous}.`;
}
