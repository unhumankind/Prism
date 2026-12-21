// Under the personal server, this takes the context marker out of the environment before any of the hook's own code runs.
import { personalContext } from "./machine-environment.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pluginPath, pluginVersion } from "./plugin-root.mjs";
import { apartFolder, apartNotice, folderProblem, prepareApartFolder, reach, relayHello, sleep, timeoutReason, untrustedApartMessage } from "./relay-connection.mjs";
import { readDiscovery, reviewAppDirectory, reviewAppDisabled } from "./review/review-app-discovery.mjs";
import { controlRequest } from "./review/review-app-client.mjs";

// Each hook command as the host runs it: a relay that sends its standard input to the person's personal server, which runs that hook of
// its own release in this session's context, and writes what the server's hook wrote and exits as it exited. A hook that can neither
// reach nor start the server within its time budget runs here, apart, with the apart folder as its state folder; only the session-start
// facts hook says so, through apartLines. A session's start is when a server most often starts, beside the host and every other hook, so
// a session-start hook waits longer for a start that is under way, and the plugin gives those hooks a host time limit that fits that wait.
// A hook that the personal server itself started, and PRISM_REVIEW_APP=off, run here as before.

const REACH_MS = 3000;
// How long a session-start hook waits for a start under way: a busy Windows machine took about four seconds from a relay's start to a
// listening server, and the hook still needs time to start Node and run, within the 15 seconds hooks.json gives each session-start hook.
const STARTING_MS = 10 * 1000;
const REFUSED_POLL_MS = 250;
const ANSWER_LIMIT = 64 * 1024 * 1024;
const CONNECTION_LOST = "Prism lost its connection to the personal server during this hook, so it cannot tell whether the hook finished.";

let apart: { notice: string; hint: string | null } | null = null;

/** The lines that a hook run apart adds once to its session's start context: the repair of a folder that is not private, then the notice. */
export function apartLines() {
  return apart ? [...(apart.hint ? [apart.hint] : []), apart.notice] : [];
}

async function readInput() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

/** Whether a parsed hook payload came from Antigravity's camelCase protojson contract. */
export function isAntigravityHookInput(value: unknown): value is Record<string, any> {
  return Boolean(
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && typeof (value as any).hookEventName === "string"
    && typeof (value as any).conversationId === "string"
  );
}

/** The raw Antigravity hook event name from serialized stdin JSON, or null for non-Antigravity inputs. */
export function antigravityEventOf(input: string): string | null {
  try {
    const value = JSON.parse(input);
    return isAntigravityHookInput(value) ? value.hookEventName : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes an Antigravity camelCase hook payload into Prism's snake_case hook fields while keeping raw Antigravity fields intact.
 * Non-Antigravity inputs are returned unchanged.
 */
export function normalizeHookInput<T>(raw: T): T & Record<string, any> {
  if (!isAntigravityHookInput(raw)) return raw as any;
  const invocationNum = typeof raw.invocationNum === "number" ? raw.invocationNum : null;
  const hookEventName = raw.hookEventName === "PreInvocation"
    ? (raw.invocationNum === 0 ? "UserPromptSubmit" : "PreInvocation")
    : raw.hookEventName;
  const cwd = typeof raw.cwd === "string" && raw.cwd.trim()
    ? raw.cwd
    : (Array.isArray(raw.workspacePaths) && typeof raw.workspacePaths[0] === "string" && raw.workspacePaths[0].trim()
      ? raw.workspacePaths[0]
      : undefined);
  const normalized: Record<string, any> = {
    ...raw,
    antigravity: true,
    antigravity_event: raw.hookEventName,
    invocation_num: invocationNum,
    hook_event_name: hookEventName,
    session_id: raw.conversationId
  };
  if (raw.hookEventName === "SessionStart") {
    normalized.source = typeof raw.source === "string" && raw.source.trim() ? raw.source : "startup";
  }
  if (cwd !== undefined) normalized.cwd = cwd;
  if (typeof raw.lastUserInput === "string") normalized.prompt = raw.lastUserInput;
  if (raw.toolCall && typeof raw.toolCall === "object") {
    if (typeof raw.toolCall.name === "string") normalized.tool_name = raw.toolCall.name;
    if (raw.toolCall.args !== undefined) normalized.tool_input = raw.toolCall.args;
    if (typeof raw.toolCall.id === "string") normalized.tool_use_id = raw.toolCall.id;
  }
  if (Object.hasOwn(raw, "continuationActive")) normalized.stop_hook_active = raw.continuationActive === true;
  if (typeof raw.modelName === "string" && raw.modelName.trim()) normalized.model = raw.modelName.trim();
  if (typeof raw.transcriptPath === "string" && raw.transcriptPath.trim()) normalized.transcript_path = raw.transcriptPath;
  return normalized as any;
}

/** Serializes internal Prism hook JSON output into strict Antigravity protojson with zero unknown fields. */
export function formatAntigravityOutput(event: string, rawText: string): string {
  let parsed: any = null;
  if (rawText && rawText.trim()) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
  }
  if (event === "SessionStart" || event === "PreInvocation" || event === "PostInvocation") {
    if (Array.isArray(parsed?.injectSteps) && parsed.injectSteps.length > 0) {
      return `${JSON.stringify({ injectSteps: parsed.injectSteps })}\n`;
    }
    const context = typeof parsed?.hookSpecificOutput?.additionalContext === "string"
      ? parsed.hookSpecificOutput.additionalContext
      : (typeof parsed?.additionalContext === "string" ? parsed.additionalContext : "");
    if (context.trim()) {
      return `${JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] })}\n`;
    }
    return "{}\n";
  }
  if (event === "PreToolUse") {
    const decision = parsed?.hookSpecificOutput?.permissionDecision ?? parsed?.decision;
    if (decision === "deny") {
      const reason = typeof parsed?.hookSpecificOutput?.permissionDecisionReason === "string"
        ? parsed.hookSpecificOutput.permissionDecisionReason
        : (typeof parsed?.reason === "string" ? parsed.reason : "");
      return `${JSON.stringify(reason ? { decision: "deny", reason } : { decision: "deny" })}\n`;
    }
    return `${JSON.stringify({ decision: "allow" })}\n`;
  }
  if (event === "Stop") {
    if (parsed?.decision === "block" || parsed?.decision === "continue") {
      const reason = typeof parsed?.reason === "string" ? parsed.reason : "";
      return `${JSON.stringify(reason ? { decision: "continue", reason } : { decision: "continue" })}\n`;
    }
    return "{}\n";
  }
  return "{}\n";
}

function eventOf(input: string) {
  try {
    const value = JSON.parse(input);
    if (typeof value?.hook_event_name === "string") return value.hook_event_name;
    return typeof value?.hookEventName === "string" ? value.hookEventName : null;
  } catch {
    return null;
  }
}

function hostSessionOf(input: string) {
  try {
    const value = JSON.parse(input);
    if (typeof value?.session_id === "string" && value.session_id) return value.session_id;
    if (typeof value?.conversationId === "string" && value.conversationId) return value.conversationId;
  } catch {}
  return process.env.CLAUDE_CODE_SESSION_ID || null;
}

const written = (stream: NodeJS.WriteStream, text: string) => new Promise<void>((resolve) => {
  if (!text) { resolve(); return; }
  stream.write(text, () => resolve());
});

async function finish(stdout: string, stderr: string, exitCode: number) {
  await written(process.stdout, stdout);
  await written(process.stderr, stderr);
  process.exit(exitCode);
}

export function toPosixShellPath(filePath: string): string {
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(filePath);
  if (!match) return filePath;
  return `/${match[1].toLowerCase()}/${match[2].replaceAll("\\", "/")}`;
}

async function writeClaudeCliEnvironment(input: string) {
  try {
    if (eventOf(input) !== "SessionStart") return;
    const envFile = process.env.CLAUDE_ENV_FILE?.trim();
    if (!envFile) return;
    const rawBinPath = path.join(pluginPath("dist", "server", "bin"), "prism");
    if (process.platform !== "win32") {
      await fs.access(rawBinPath, fs.constants.X_OK).catch(() => fs.chmod(rawBinPath, 0o755)).catch(() => {});
    }
    const binDir = toPosixShellPath(pluginPath("dist", "server", "bin"));
    const binFile = toPosixShellPath(rawBinPath);
    let sessionId: string | null = null;
    try {
      const parsed = JSON.parse(input);
      if (typeof parsed?.session_id === "string" && parsed.session_id.trim()) {
        sessionId = parsed.session_id.trim();
      }
    } catch {}
    const existing = await fs.readFile(envFile, "utf8").catch(() => "");
    if (existing.includes("PRISM_CLI_BIN=")) return;
    const shQuote = (value: string) => `'${value.replace(/'/g, `'"'"'`)}'`;
    const lines = [
      `export PATH=${shQuote(binDir)}:"$PATH"`,
      `export PRISM_CLI_BIN=${shQuote(binFile)}`,
      `export PRISM_CLI_HOST='claude-code'`,
      ...(sessionId ? [`export PRISM_SESSION_ID=${shQuote(sessionId)}`] : [])
    ];
    await fs.mkdir(path.dirname(envFile), { recursive: true });
    const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
    await fs.appendFile(envFile, `${prefix}${lines.join("\n")}\n`, "utf8");
  } catch {}
}

async function endCliSessionOnSessionEnd(input: string) {
  try {
    if (eventOf(input) !== "SessionEnd" || personalContext || reviewAppDisabled()) return;
    const session = hostSessionOf(input);
    if (!session) return;
    const discovery = await readDiscovery(reviewAppDirectory());
    if (!discovery) return;
    await controlRequest(discovery, "POST", "/control/cli/end", { hostSession: session }, 1000);
  } catch {}
}

/** Runs a hook command: relayed to the personal server, or here when the server started it, when it is turned off, or apart. */
export async function runHookCommand(
  hook: string,
  main: (input: NodeJS.ReadableStream) => Promise<unknown>,
  textOf?: (input: NodeJS.ReadableStream) => Promise<string>
) {
  const input = await readInput();
  await writeClaudeCliEnvironment(input);
  const agyEvent = antigravityEventOf(input);
  if (!personalContext && !reviewAppDisabled()) {
    const answer = await relayed(input, [{ hook, args: process.argv.slice(2) }]);
    if (answer) {
      await endCliSessionOnSessionEnd(input);
      const stdout = agyEvent ? formatAntigravityOutput(agyEvent, answer.stdout) : answer.stdout;
      await finish(stdout, answer.stderr, answer.exitCode);
      return;
    }
  }
  if (agyEvent) {
    const raw = textOf ? await textOf(Readable.from([input])).catch(() => "") : "";
    await written(process.stdout, formatAntigravityOutput(agyEvent, raw));
    return;
  }
  await main(Readable.from([input]));
}

/**
 * Runs the hooks of one host event as one command, so the host starts one Node process for the event rather than one for each hook,
 * and the personal server starts one more: each hook runs as its own command would, on the same input, and their answers are joined.
 * A personal server of an earlier release, which has no run-hooks, runs each hook as its own relayed command, as before.
 */
export async function runHookGroup(hooks: string[], textOf: (hook: string, input: NodeJS.ReadableStream) => Promise<string>) {
  const here = async (input: string) => {
    // A hook must answer within its host's time limit, so no hook's record reads start a store pull; the session's server keeps the store current.
    const { configureRecordSync } = await import("./workflow/record-store-sync.mjs");
    configureRecordSync({ pullOnRead: false });
    const texts = await Promise.all(hooks.map((hook) => textOf(hook, Readable.from([input])).catch(() => "")));
    const joined = joinHookOutputs(texts);
    const agyEvent = antigravityEventOf(input);
    await finish(agyEvent ? formatAntigravityOutput(agyEvent, joined) : joined, "", 0);
  };
  const input = await readInput();
  await writeClaudeCliEnvironment(input);
  if (personalContext || reviewAppDisabled()) {
    await here(input);
    return;
  }
  const answer = await relayed(input, [{ hook: "run-hooks", args: hooks }], hooks.map((hook) => ({ hook, args: [] })));
  if (answer) {
    await endCliSessionOnSessionEnd(input);
    const agyEvent = antigravityEventOf(input);
    const stdout = agyEvent ? formatAntigravityOutput(agyEvent, answer.stdout) : answer.stdout;
    await finish(stdout, answer.stderr, answer.exitCode);
    return;
  }
  await here(input);
}

// The answer of the personal server to the commands, joined, or null when this hook runs here, apart, with the apart folder as its state folder.
// A server without the first form's hook answers with the second form's commands, run at once, when one is given.
async function relayed(input: string, commands: { hook: string; args: string[] }[], fallback: { hook: string; args: string[] }[] | null = null): Promise<{ stdout: string; stderr: string; exitCode: number } | null> {
  const started = Date.now();
  const directory = reviewAppDirectory();
  const problem = await folderProblem(directory);
  const waited = { starting: false };
  const startingUntil = eventOf(input) === "SessionStart" ? () => started + STARTING_MS : undefined;
  const until = () => started + REACH_MS;
  let reached = problem ? { apart: problem.reason } : await reach(directory, until, { startingUntil, waited });
  if (reached && "discovery" in reached) {
    // A stopping server, such as one that moves to a newer release, refuses the hook before it runs, so the hook goes to the server that
    // answers next while its time budget lasts, the longer one of a session-start hook included.
    const deadline = () => Math.max(until(), startingUntil?.() ?? 0);
    const ask = async (command: { hook: string; args: string[] }) => {
      const hello = relayHello({ release: pluginVersion(), hostSession: hostSessionOf(input) });
      const body = { hello: { ...hello, context: { ...hello.context, arguments: command.args } }, hook: command.hook, input };
      for (;;) {
        try {
          const answer: any = await controlRequest((reached as any).discovery, "POST", "/control/hooks", body, null, { limit: ANSWER_LIMIT });
          const exitCode = Number.isSafeInteger(answer?.exitCode) ? answer.exitCode : 0;
          return { stdout: typeof answer?.stdout === "string" ? answer.stdout : "", stderr: typeof answer?.stderr === "string" ? answer.stderr : "", exitCode };
        } catch (error) {
          if (error.reachable && error.status === 503 && Date.now() < deadline()) {
            await sleep(REFUSED_POLL_MS);
            const next = await reach(directory, deadline);
            if (next && "discovery" in next) { reached = next; continue; }
          }
          if (fallback && error.reachable && error.status === 404) throw Object.assign(new Error(error.message), { missing: true });
          // The server answered with a refusal, such as a hook it does not have, or the connection broke: the host's turn goes on either way.
          const message = error.reachable && typeof error.status === "number" ? error.message : CONNECTION_LOST;
          return { stdout: "", stderr: `${message}\n`, exitCode: 0 };
        }
      }
    };
    const run = async (list: { hook: string; args: string[] }[]) => joinAnswers(await Promise.all(list.map(ask)));
    try {
      return await run(commands);
    } catch (error) {
      if (!error?.missing || !fallback) throw error;
      return run(fallback);
    }
  }
  const reason = reached?.apart ?? timeoutReason(waited.starting && startingUntil ? STARTING_MS : REACH_MS);
  const folder = apartFolder();
  if (!(await prepareApartFolder(folder))) return { stdout: "", stderr: `${untrustedApartMessage(directory, reason, folder)}\n`, exitCode: 0 };
  process.env.PRISM_REVIEW_APP = "off";
  process.env.PRISM_REVIEW_APP_DIR = folder;
  apart = { notice: apartNotice(reason), hint: problem?.hint ?? null };
  return null;
}

const joinAnswers = (answers: { stdout: string; stderr: string; exitCode: number }[]) => ({
  stdout: joinHookOutputs(answers.map((answer) => answer.stdout)),
  stderr: answers.map((answer) => answer.stderr).join(""),
  exitCode: answers.find((answer) => answer.exitCode !== 0)?.exitCode ?? 0
});

/**
 * One answer for the outputs of several hooks of one event, as the host would join them: the text of a single hook as it is, and for more,
 * one JSON object whose additional context is each hook's context in the hooks' order, a refusal or a block when any hook gives one with every
 * reason, and each other field as the first hook that gives it. An output that is not a JSON object is passed on only when it is the only one.
 */
export function joinHookOutputs(texts: string[]) {
  const given = texts.filter((text) => text && text.trim());
  if (given.length <= 1) return given[0] ?? "";
  const objects: any[] = [];
  for (const text of given) {
    try {
      const value = JSON.parse(text);
      if (value && typeof value === "object" && !Array.isArray(value)) objects.push(value);
    } catch {}
  }
  if (!objects.length) return "";
  const joined: any = {};
  const contexts: string[] = [];
  const blocks: string[] = [];
  const denials: string[] = [];
  const injectSteps: any[] = [];
  let specific: any = null;
  for (const object of objects) {
    for (const [key, value] of Object.entries(object)) {
      if (key === "hookSpecificOutput" && value && typeof value === "object") {
        const output: any = value;
        specific ??= {};
        for (const [name, field] of Object.entries(output)) {
          if (name === "additionalContext") { if (typeof field === "string" && field) contexts.push(field); }
          else if (name === "permissionDecision" && field === "deny") specific.permissionDecision = "deny";
          else if (name === "permissionDecisionReason") { if (output.permissionDecision === "deny" && typeof field === "string") denials.push(field); }
          else if (!Object.hasOwn(specific, name)) specific[name] = field;
        }
      } else if (key === "injectSteps" && Array.isArray(value)) {
        injectSteps.push(...value);
      } else if (key === "decision") {
        if (value === "block") { joined.decision = "block"; if (typeof object.reason === "string") blocks.push(object.reason); }
        else if (!Object.hasOwn(joined, "decision")) joined.decision = value;
      } else if (key === "reason") {
        if (object.decision !== "block" && !Object.hasOwn(joined, "reason")) joined.reason = value;
      } else if (!Object.hasOwn(joined, key)) {
        joined[key] = value;
      }
    }
  }
  if (contexts.length) specific.additionalContext = contexts.join("\n\n");
  if (denials.length) specific.permissionDecisionReason = denials.join("\n");
  if (blocks.length) joined.reason = blocks.join("\n");
  if (injectSteps.length) joined.injectSteps = injectSteps;
  if (specific) joined.hookSpecificOutput = specific;
  return `${JSON.stringify(joined)}\n`;
}
