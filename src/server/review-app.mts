import { readFile } from "node:fs/promises";
import { pluginURL } from "./plugin-root.mjs";
import { nameProcess } from "./process-title.mjs";
import { START_HERE_VARIABLE } from "./review/review-app-client.mjs";
import { reviewAppDirectory } from "./review/review-app-discovery.mjs";
import { errorFields, log, startProcessLog } from "./log.mjs";
import { NOT_SERVED_EXIT, startServer } from "./server-start.mjs";

// The detached review app that no agent session owns; a start that loses the lock exits quietly, so concurrent starts leave one app.
// The copy of Prism that this entry belongs to first chooses which code serves: a release package runs its server from the server home, in
// a process of its own, and this one then ends once that server answers.
const { version } = JSON.parse(await readFile(pluginURL(".claude-plugin", "plugin.json"), "utf8"));
nameProcess("server", null, version);
// The app runs detached with no terminal, so the shared Prism log file is its only record.
startProcessLog("review-app", { version });
const directory = reviewAppDirectory();

// A start's exit code says nothing, as it always did, except of a server that its starter marked to serve here.
const marked = process.env[START_HERE_VARIABLE] === "1";
async function stop(reason: string, error: any = null): Promise<never> {
  log.info("process_stopping", { reason, ...(error ? errorFields(error) : {}) });
  await log.flush();
  process.exit(error && marked ? NOT_SERVED_EXIT : 0);
}

const start = await startServer(directory).catch((error) => stop("the start failed", error));
if (!start.serves) await stop("a server answers from another process");
else await serve(start.home);

async function serve(home: Extract<typeof start, { serves: true }>["home"]) {
  // The server's modules load only in the process that serves, so a start that hands over to the server home stays short.
  const [{ startReviewApp }, { completeMove }, { launchRunSession, setRunLauncher }, { configureRecordSync, handOffRecordSyncs }] = await Promise.all([
    import("./review/review-app-server.mjs"), import("./review/release-move.mjs"), import("./workflow/migration-runs.mjs"), import("./workflow/record-store-sync.mjs")
  ]);
  // A detached watcher finishes the app's pending store syncs if the app is ended by force.
  configureRecordSync({ watchPending: true, log });
  // Each format migration run that the app's pages start through a check is launched on this machine at once, as a session of its own host.
  setRunLauncher(launchRunSession);
  // The desktop app names itself as the starter, so no relay replaces a server it started.
  const app = await startReviewApp({ directory, pluginVersion: version, home, startedBy: process.env.PRISM_STARTED_BY === "desktop" ? "desktop" : "plugin" })
    .catch((error) => stop("another app holds the lock or the start failed", error));
  log.info("review_app_started", { port: app.port ?? null });
  process.once("SIGINT", () => void app.close());
  process.once("SIGTERM", () => void app.close());
  await app.closed;
  // A record that the app wrote in its last seconds is pushed by a detached process, since this one exits now.
  handOffRecordSyncs();
  // A server that moved to a newer installed release starts that release's server once its lock is released, and its own again when that one does not answer.
  const move = app.move();
  if (move) await completeMove(directory, move.record, move.root).catch((error) => log.warn("server_move_failed", errorFields(error)));
  await stop("closed");
}
