import { realpath } from "node:fs/promises";
import { startStandaloneReview, startWorkspacesReview } from "./review/review-server-pool.mjs";
import { restartServer } from "./restart-server.mjs";
import { nameProcess } from "./process-title.mjs";

const USAGE = "Usage: prism review [artifact-path]\n       prism review --workspaces\n       prism restart-server\n       prism take-hand-change <file>...\n       prism take-hand-change --saved <saved copy>...\n\nOpens the Prism review browser for the project in the current directory.\nWithout an artifact path, the browser opens on Attention.\nWith --workspaces, it opens the review app's list of workspaces from any folder.\nrestart-server restarts your personal Prism server at the release of this plugin once its calls in progress end.\ntake-hand-change takes files of the project's record store that were changed or removed by hand, named by their path in the store, as this machine's change, and syncs the store;\nwith --saved, it puts back copies that a sync set aside, named as the sync named them, and takes them so.\n";

// No opener on this machine took the URL, so the tab that could make changes never appeared.
const OPEN_FAILED = "prism review: Prism could not open a browser on this machine, so no tab that can make changes opened; the URL above opens a tab that can only read, and the Prism log names each opener that failed.\n";

const [command = "review", artifactPath, ...extra] = process.argv.slice(2);
// A review that this command serves keeps it running, so the command names itself like Prism's other processes.
if (command === "review" || command === "restart-server") nameProcess(command);
if (["-h", "--help", "help"].includes(command) || ["-h", "--help"].includes(artifactPath)) {
  process.stdout.write(USAGE);
} else if (command === "restart-server" && artifactPath === undefined) {
  // The command exits once its line is written, since a connection the server keeps open would otherwise hold it.
  const [stream, text, code] = await restartServer().then((line) => [process.stdout, `${line}\n`, 0] as const, (error) => [process.stderr, `prism restart-server: ${error.message}\n`, 1] as const);
  await new Promise((resolve) => stream.write(text, resolve));
  process.exit(code);
} else if (command === "take-hand-change") {
  const named = process.argv.slice(3);
  const saved = named[0] === "--saved";
  const files = saved ? named.slice(1) : named;
  if (!files.length) {
    process.stderr.write(USAGE);
    process.exit(2);
  }
  const [stream, text, code] = await takeHandChange(files, saved).then((lines) => [process.stdout, lines, 0] as const, (error) => [process.stderr, `prism take-hand-change: ${error.message}\n`, 1] as const);
  await new Promise((resolve) => stream.write(text, resolve));
  process.exit(code);
} else if (command !== "review" || extra.length) {
  process.stderr.write(USAGE);
  process.exitCode = 2;
} else if (artifactPath === "--workspaces") {
  let result;
  try {
    result = await startWorkspacesReview();
  } catch (error) {
    process.stderr.write(`prism review: ${error.message}\n`);
    process.exit(1);
  }
  process.stdout.write(`${result.url}\n`);
  if (result.openFailed) process.stderr.write(OPEN_FAILED);
  else if (!result.opened) process.stderr.write("prism review: no new browser tab opened; an open review tab can switch workspaces; the URL above opens a tab that can only read.\n");
} else {
  let result;
  try {
    result = await startStandaloneReview({ artifactPath });
  } catch (error) {
    process.stderr.write(`prism review: ${error.message}\n`);
    process.exit(1);
  }
  process.stdout.write(`${result.url}\n`);
  if (result.openFailed) process.stderr.write(OPEN_FAILED);
  // The shared review app keeps serving after this command returns; only a review served by this command needs it to keep running.
  if (result.held) {
    const close = async () => {
      await result.held.close();
      process.exit(0);
    };
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
  } else if (!result.opened && !result.openFailed) {
    process.stderr.write("prism review: no new browser tab opened; a review tab that is open or opening shows this project or a notice with its link and can make changes; the URL above opens a tab that can only read.\n");
  }
}

// Take files that a person changed or removed by hand in the project's record store, or copies that a sync set aside, as this machine's change, then sync once while the store's sync is on.
// A refusal takes nothing and runs no sync.
async function takeHandChange(files: string[], saved: boolean) {
  const { locateRecordStore } = await import("./workflow/record-store.mjs");
  const { syncRecordStoreNow, takeHandChanges, takeSavedCopies } = await import("./workflow/record-store-sync.mjs");
  // The checkout's repository name check is left out, since a registration it makes runs a sync that would settle the very changes this command takes.
  const store = await locateRecordStore(await realpath(process.cwd()));
  if (!store.external) throw new Error("this project names no record store, so no change was taken.");
  const taken: any[] = saved ? await takeSavedCopies(store.base, files) : await takeHandChanges(store.base, files);
  let lines = taken.map((item) => `taken: ${item.path} (${item.change})${item.from ? ` from ${item.from}` : ""}\n`).join("");
  if (store.sync) lines += `sync: ${(await syncRecordStoreNow(store.base)).state}\n`;
  return lines;
}
