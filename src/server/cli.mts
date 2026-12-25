import fs from "node:fs";
import { realpath } from "node:fs/promises";
import { startStandaloneReview, startWorkspacesReview } from "./review/review-server-pool.mjs";
import { restartServer } from "./restart-server.mjs";
import { nameProcess } from "./process-title.mjs";
import {
  CliUsageError,
  formatBatchHelp,
  formatToolCatalog,
  formatToolHelp,
  hasMissingRequiredArgs,
  isHelpInvocation,
  parseBatchInvocation,
  parseHelpCommand,
  parseToolInvocation,
  resolveTool,
  type ToolDefinition
} from "./cli-tools.mjs";
import { runCliBatch, runCliTool } from "./cli-client.mjs";
import { CHANNEL_USAGE, runChannel } from "./channel-switch.mjs";

const USAGE =
  "Usage: prism review [artifact-path]\n" +
  "       prism review --workspaces\n" +
  "       prism restart-server\n" +
  "       prism take-hand-change <file>...\n" +
  "       prism take-hand-change --saved <saved copy>...\n" +
  "       prism channel pr <number>\n" +
  "       prism channel stable\n" +
  "       prism tools [filter]\n" +
  "       prism help <tool> [--field <path>] [--op <name>] [--schema] [--pretty]\n" +
  "       prism batch [--input <file|->] [--json '<calls>'] [--stop-on-error]\n" +
  "       prism <tool> [--flags] [--json '<object>'] [--input <file|->]\n\n" +
  "Opens the Prism review browser for the project in the current directory.\n" +
  "Without an artifact path, the browser opens on Attention.\n" +
  "With --workspaces, it opens the review app's list of workspaces from any folder.\n" +
  "restart-server restarts your personal Prism server at the release of this plugin once its calls in progress end.\n" +
  "take-hand-change takes files of the project's record store that were changed or removed by hand, named by their path in the store, as this machine's change, and syncs the store;\n" +
  "with --saved, it puts back copies that a sync set aside, named as the sync named them, and takes them so.\n" +
  "channel pr <number> moves Claude Code and Codex onto the preview of a pull request, and channel stable moves them back; new sessions use it.\n" +
  "tools lists every Prism CLI tool; help <tool> shows parameters and examples for one tool.\n" +
  "batch executes multiple Prism tool calls in one command; any Prism tool can also be called directly as a subcommand.\n";

// No opener on this machine took the URL, so the tab that could make changes never appeared.
const OPEN_FAILED = "prism review: Prism could not open a browser on this machine, so no tab that can make changes opened; the URL above opens a tab that can only read, and the Prism log names each opener that failed.\n";

async function flushAndExit(code: number): Promise<never> {
  await Promise.all([
    new Promise<void>((resolve) => process.stdout.write("", () => resolve())),
    new Promise<void>((resolve) => process.stderr.write("", () => resolve()))
  ]);
  process.exit(code);
}

function readAllStdin(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    process.stdin.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.once("error", (error) => reject(error));
    process.stdin.resume();
  });
}

function peekStdin(waitMs = 20): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (process.stdin.readableEnded) {
      resolve("");
      return;
    }
    const chunks: Buffer[] = [];
    let settled = false;
    let sawData = false;

    const cleanup = () => {
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
    };

    const onData = (chunk: Buffer | string) => {
      sawData = true;
      clearTimeout(timer);
      chunks.push(Buffer.from(chunk));
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString("utf8"));
    };

    const onError = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const timer = setTimeout(() => {
      if (settled || sawData) return;
      settled = true;
      cleanup();
      process.stdin.pause();
      if (typeof (process.stdin as { unref?: () => void }).unref === "function") {
        (process.stdin as { unref: () => void }).unref();
      }
      resolve("");
    }, waitMs);
    timer.unref();

    process.stdin.on("data", onData);
    process.stdin.once("end", onEnd);
    process.stdin.once("error", onError);
    process.stdin.resume();
  });
}

function wantsExplicitStdin(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if ((token === "--input" || token === "--input-file") && argv[i + 1] === "-") return true;
    if (token === "--input=-" || token === "--input-file=-") return true;
  }
  return false;
}

function hasBatchInlineOrFileInput(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--json" || token === "--input-json" || token.startsWith("--json=") || token.startsWith("--input-json=")) {
      return true;
    }
    if ((token === "--input" || token === "--input-file") && argv[i + 1] && argv[i + 1] !== "-") {
      return true;
    }
    if ((token.startsWith("--input=") && token !== "--input=-") || (token.startsWith("--input-file=") && token !== "--input-file=-")) {
      return true;
    }
  }
  return false;
}

async function readToolStdin(tool: ToolDefinition, argv: string[]): Promise<string | undefined> {
  if (process.stdin.isTTY) return undefined;
  const explicitStdin = wantsExplicitStdin(argv);
  let stat: fs.Stats | null = null;
  try {
    stat = fs.fstatSync(0);
  } catch {
    stat = null;
  }
  if (explicitStdin || stat?.isFile() || hasMissingRequiredArgs(tool, argv, process.cwd())) {
    return readAllStdin();
  }
  return peekStdin(20);
}

const rawArgs = process.argv.slice(2);
const [command = "review", artifactPath, ...extra] = rawArgs;
// A review that this command serves keeps it running, so the command names itself like Prism's other processes.
if (command === "review" || command === "restart-server") nameProcess(command);

if (command === "channel") {
  await flushAndExit(await runChannel(rawArgs.slice(1)));
} else if (
  command === "-h" ||
  command === "--help" ||
  (command === "help" && artifactPath === undefined) ||
  (command === "review" && ["-h", "--help"].includes(artifactPath ?? ""))
) {
  process.stdout.write(USAGE);
} else if (command === "help") {
  try {
    const parsed = parseHelpCommand(rawArgs.slice(1));
    if (!parsed.target) {
      process.stdout.write(USAGE);
    } else if (
      parsed.target === "batch" ||
      parsed.target === "tools" ||
      parsed.target === "list" ||
      parsed.target === "review" ||
      parsed.target === "restart-server" ||
      parsed.target === "take-hand-change" ||
      parsed.target === "channel"
    ) {
      if (parsed.field !== undefined || parsed.op !== undefined || parsed.schemaOnly) {
        throw new CliUsageError(
          `Options --field, --op, and --schema only apply to workflow tools, not "${parsed.target}".`
        );
      }
      process.stdout.write(parsed.target === "batch" ? formatBatchHelp() : parsed.target === "channel" ? CHANNEL_USAGE : USAGE);
    } else {
      const tool = resolveTool(parsed.target);
      if (!tool) {
        process.stderr.write(`Unknown tool "${parsed.target}". Run "prism tools" to list available tools.\n`);
        await flushAndExit(2);
      } else {
        process.stdout.write(
          formatToolHelp(tool, {
            schemaOnly: parsed.schemaOnly,
            field: parsed.field,
            op: parsed.op,
            pretty: parsed.pretty
          })
        );
      }
    }
  } catch (error) {
    if (error instanceof CliUsageError) {
      process.stderr.write(`${error.message}\n`);
      await flushAndExit(2);
    }
    throw error;
  }
} else if (command === "tools" || command === "list") {
  const toolsArgs = rawArgs.slice(1);
  if (toolsArgs.includes("-h") || toolsArgs.includes("--help")) {
    process.stdout.write("Usage: prism tools [filter]\n\nLists all Prism CLI tools grouped by workflow domain.\n");
  } else {
    let filter: string | undefined;
    for (let i = 0; i < toolsArgs.length; i++) {
      const token = toolsArgs[i];
      if (token === "--filter" && i + 1 < toolsArgs.length) {
        filter = toolsArgs[++i];
      } else if (token.startsWith("--filter=")) {
        filter = token.slice("--filter=".length);
      } else if (!token.startsWith("-") && filter === undefined) {
        filter = token;
      } else {
        process.stderr.write(`Unknown option "${token}" for "prism tools". Usage: prism tools [filter]\n`);
        await flushAndExit(2);
      }
    }
    process.stdout.write(formatToolCatalog(filter));
  }
} else if (command === "batch") {
  const batchArgv = rawArgs.slice(1);
  try {
    if (batchArgv.includes("-h") || batchArgv.includes("--help")) {
      process.stdout.write(formatBatchHelp());
    } else {
      let stdinText: string | undefined;
      if (!process.stdin.isTTY && (wantsExplicitStdin(batchArgv) || !hasBatchInlineOrFileInput(batchArgv))) {
        stdinText = await readAllStdin();
      }
      const parsed = parseBatchInvocation(batchArgv, { stdinText, cwd: process.cwd() });
      if (parsed.kind === "help") {
        process.stdout.write(formatBatchHelp());
      } else {
        const exitCode = await runCliBatch(parsed.calls, parsed);
        await flushAndExit(exitCode);
      }
    }
  } catch (error) {
    if (error instanceof CliUsageError) {
      process.stderr.write(`${error.message}\n`);
      await flushAndExit(2);
    }
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    await flushAndExit(1);
  }
} else if (command === "restart-server" && artifactPath === undefined) {
  // The command exits once its line is written, since a connection the server keeps open would otherwise hold it.
  const [stream, text, code] = await restartServer().then(
    (line) => [process.stdout, `${line}\n`, 0] as const,
    (error) => [process.stderr, `prism restart-server: ${error.message}\n`, 1] as const
  );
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
} else if (command === "review" && !extra.length) {
  if (artifactPath === "--workspaces") {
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
} else {
  const tool = command === "review" || command === "restart-server" ? undefined : resolveTool(command);
  if (tool) {
    const toolArgv = rawArgs.slice(1);
    try {
      if (isHelpInvocation(tool, toolArgv)) {
        const parsed = parseToolInvocation(tool, toolArgv, { cwd: process.cwd() });
        if (parsed.kind === "help") {
          process.stdout.write(
            formatToolHelp(tool, {
              schemaOnly: parsed.schemaOnly,
              field: parsed.field,
              op: parsed.op,
              pretty: parsed.pretty
            })
          );
          await flushAndExit(0);
        }
      }
      const stdinText = await readToolStdin(tool, toolArgv);
      const parsed = parseToolInvocation(tool, toolArgv, { stdinText, cwd: process.cwd() });
      if (parsed.kind === "help") {
        process.stdout.write(
          formatToolHelp(tool, {
            schemaOnly: parsed.schemaOnly,
            field: parsed.field,
            op: parsed.op,
            pretty: parsed.pretty
          })
        );
        await flushAndExit(0);
      } else {
        const exitCode = await runCliTool(tool, parsed.args, parsed);
        await flushAndExit(exitCode);
      }
    } catch (error) {
      if (error instanceof CliUsageError) {
        process.stderr.write(`${error.message}\n`);
        await flushAndExit(2);
      }
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      await flushAndExit(1);
    }
  } else if (command === "review" || command === "restart-server") {
    process.stderr.write(USAGE);
    process.exitCode = 2;
  } else {
    process.stderr.write(`${USAGE}\nUnknown command "${command}". Run "prism tools" to list available tools.\n`);
    process.exitCode = 2;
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
