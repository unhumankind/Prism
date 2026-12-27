// Generated from src/server/cli.mts by scripts/native-build/compile.mjs.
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
  resolveTool
} from "./cli-tools.mjs";
import { runCliBatch, runCliTool } from "./cli-client.mjs";
import { CHANNEL_USAGE, runChannel } from "./channel-switch.mjs";
const USAGE = "Usage: prism review [artifact-path]\n       prism review --workspaces\n       prism restart-server\n       prism take-hand-change <file>...\n       prism take-hand-change --saved <saved copy>...\n       prism channel pr <number>\n       prism channel stable\n       prism tools [filter]\n       prism help <tool> [--field <path>] [--op <name>] [--schema] [--pretty]\n       prism batch [--input <file|->] [--json '<calls>'] [--stop-on-error]\n       prism <tool> [--flags] [--json '<object>'] [--input <file|->]\n\nOpens the Prism review browser for the project in the current directory.\nWithout an artifact path, the browser opens on Attention.\nWith --workspaces, it opens the review app's list of workspaces from any folder.\nrestart-server restarts your personal Prism server at the release of this plugin once its calls in progress end.\ntake-hand-change takes files of the project's record store that were changed or removed by hand, named by their path in the store, as this machine's change, and syncs the store;\nwith --saved, it puts back copies that a sync set aside, named as the sync named them, and takes them so.\nchannel pr <number> moves Claude Code and Codex onto the preview of a pull request, and channel stable moves them back; new sessions use it.\ntools lists every Prism CLI tool; help <tool> shows parameters and examples for one tool.\nbatch executes multiple Prism tool calls in one command; any Prism tool can also be called directly as a subcommand.\n";
const OPEN_FAILED = "prism review: Prism could not open a browser on this machine, so no tab that can make changes opened; the URL above opens a tab that can only read, and the Prism log names each opener that failed.\n";
async function flushAndExit(code) {
  await Promise.all([
    new Promise((resolve) => process.stdout.write("", () => resolve())),
    new Promise((resolve) => process.stderr.write("", () => resolve()))
  ]);
  process.exit(code);
}
function readAllStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    process.stdin.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.once("error", (error) => reject(error));
    process.stdin.resume();
  });
}
function peekStdin(waitMs = 20) {
  return new Promise((resolve, reject) => {
    if (process.stdin.readableEnded) {
      resolve("");
      return;
    }
    const chunks = [];
    let settled = false;
    let sawData = false;
    const cleanup = () => {
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
    };
    const onData = (chunk) => {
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
    const onError = (error) => {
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
      if (typeof process.stdin.unref === "function") {
        process.stdin.unref();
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
function wantsExplicitStdin(argv) {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if ((token === "--input" || token === "--input-file") && argv[i + 1] === "-") return true;
    if (token === "--input=-" || token === "--input-file=-") return true;
  }
  return false;
}
function hasBatchInlineOrFileInput(argv) {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--json" || token === "--input-json" || token.startsWith("--json=") || token.startsWith("--input-json=")) {
      return true;
    }
    if ((token === "--input" || token === "--input-file") && argv[i + 1] && argv[i + 1] !== "-") {
      return true;
    }
    if (token.startsWith("--input=") && token !== "--input=-" || token.startsWith("--input-file=") && token !== "--input-file=-") {
      return true;
    }
  }
  return false;
}
async function readToolStdin(tool, argv) {
  if (process.stdin.isTTY) return void 0;
  const explicitStdin = wantsExplicitStdin(argv);
  let stat = null;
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
if (command === "review" || command === "restart-server") nameProcess(command);
if (command === "channel") {
  await flushAndExit(await runChannel(rawArgs.slice(1)));
} else if (command === "-h" || command === "--help" || command === "help" && artifactPath === void 0 || command === "review" && ["-h", "--help"].includes(artifactPath ?? "")) {
  process.stdout.write(USAGE);
} else if (command === "help") {
  try {
    const parsed = parseHelpCommand(rawArgs.slice(1));
    if (!parsed.target) {
      process.stdout.write(USAGE);
    } else if (parsed.target === "batch" || parsed.target === "tools" || parsed.target === "list" || parsed.target === "review" || parsed.target === "restart-server" || parsed.target === "take-hand-change" || parsed.target === "channel") {
      if (parsed.field !== void 0 || parsed.op !== void 0 || parsed.schemaOnly) {
        throw new CliUsageError(
          `Options --field, --op, and --schema only apply to workflow tools, not "${parsed.target}".`
        );
      }
      process.stdout.write(parsed.target === "batch" ? formatBatchHelp() : parsed.target === "channel" ? CHANNEL_USAGE : USAGE);
    } else {
      const tool = resolveTool(parsed.target);
      if (!tool) {
        process.stderr.write(`Unknown tool "${parsed.target}". Run "prism tools" to list available tools.
`);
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
      process.stderr.write(`${error.message}
`);
      await flushAndExit(2);
    }
    throw error;
  }
} else if (command === "tools" || command === "list") {
  const toolsArgs = rawArgs.slice(1);
  if (toolsArgs.includes("-h") || toolsArgs.includes("--help")) {
    process.stdout.write("Usage: prism tools [filter]\n\nLists all Prism CLI tools grouped by workflow domain.\n");
  } else {
    let filter;
    for (let i = 0; i < toolsArgs.length; i++) {
      const token = toolsArgs[i];
      if (token === "--filter" && i + 1 < toolsArgs.length) {
        filter = toolsArgs[++i];
      } else if (token.startsWith("--filter=")) {
        filter = token.slice("--filter=".length);
      } else if (!token.startsWith("-") && filter === void 0) {
        filter = token;
      } else {
        process.stderr.write(`Unknown option "${token}" for "prism tools". Usage: prism tools [filter]
`);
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
      let stdinText;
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
      process.stderr.write(`${error.message}
`);
      await flushAndExit(2);
    }
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}
`);
    await flushAndExit(1);
  }
} else if (command === "restart-server" && artifactPath === void 0) {
  const [stream, text, code] = await restartServer().then(
    (line) => [process.stdout, `${line}
`, 0],
    (error) => [process.stderr, `prism restart-server: ${error.message}
`, 1]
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
  const [stream, text, code] = await takeHandChange(files, saved).then((lines) => [process.stdout, lines, 0], (error) => [process.stderr, `prism take-hand-change: ${error.message}
`, 1]);
  await new Promise((resolve) => stream.write(text, resolve));
  process.exit(code);
} else if (command === "review" && !extra.length) {
  if (artifactPath === "--workspaces") {
    let result;
    try {
      result = await startWorkspacesReview();
    } catch (error) {
      process.stderr.write(`prism review: ${error.message}
`);
      process.exit(1);
    }
    process.stdout.write(`${result.url}
`);
    if (result.openFailed) process.stderr.write(OPEN_FAILED);
    else if (!result.opened) process.stderr.write("prism review: no new browser tab opened; an open review tab can switch workspaces; the URL above opens a tab that can only read.\n");
  } else {
    let result;
    try {
      result = await startStandaloneReview({ artifactPath });
    } catch (error) {
      process.stderr.write(`prism review: ${error.message}
`);
      process.exit(1);
    }
    process.stdout.write(`${result.url}
`);
    if (result.openFailed) process.stderr.write(OPEN_FAILED);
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
  const tool = command === "review" || command === "restart-server" ? void 0 : resolveTool(command);
  if (tool) {
    const toolArgv = rawArgs.slice(1);
    try {
      if (isHelpInvocation(tool, toolArgv)) {
        const parsed2 = parseToolInvocation(tool, toolArgv, { cwd: process.cwd() });
        if (parsed2.kind === "help") {
          process.stdout.write(
            formatToolHelp(tool, {
              schemaOnly: parsed2.schemaOnly,
              field: parsed2.field,
              op: parsed2.op,
              pretty: parsed2.pretty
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
        process.stderr.write(`${error.message}
`);
        await flushAndExit(2);
      }
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}
`);
      await flushAndExit(1);
    }
  } else if (command === "review" || command === "restart-server") {
    process.stderr.write(USAGE);
    process.exitCode = 2;
  } else {
    process.stderr.write(`${USAGE}
Unknown command "${command}". Run "prism tools" to list available tools.
`);
    process.exitCode = 2;
  }
}
async function takeHandChange(files, saved) {
  const { locateRecordStore } = await import("./workflow/record-store.mjs");
  const { syncRecordStoreNow, takeHandChanges, takeSavedCopies } = await import("./workflow/record-store-sync.mjs");
  const store = await locateRecordStore(await realpath(process.cwd()));
  if (!store.external) throw new Error("this project names no record store, so no change was taken.");
  const taken = saved ? await takeSavedCopies(store.base, files) : await takeHandChanges(store.base, files);
  let lines = taken.map((item) => `taken: ${item.path} (${item.change})${item.from ? ` from ${item.from}` : ""}
`).join("");
  if (store.sync) lines += `sync: ${(await syncRecordStoreNow(store.base)).state}
`;
  return lines;
}
