import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { personalContext, sessionCommandEnvironmentOf } from "../machine-environment.mjs";

// Whether the harness that called verification runs its agent's commands in a sandbox.
// A test command is code the agent may have written, and Prism runs no sandbox of its own, so verification asks the person before
// a sandboxed agent's command runs outside its sandbox.

export type SandboxState = "none" | "sandboxed" | "unknown";
export type SandboxSource = "environment" | "inherited" | "harness" | "settings" | "none";
export type SandboxReason = "sandboxed" | "unknown";

export interface HarnessSandbox {
  state: SandboxState;
  harness: string | null;
  source: SandboxSource;
  /** True when the server itself runs inside the harness's sandbox, so a command it runs stays inside it. */
  inherited: boolean;
}

/** What the MCP server knows about its client: the harness's name, the host it maps to, and the sandbox policy it reported over MCP. */
export interface HarnessFacts {
  name?: string | null;
  host?: string | null;
  policy?: { sandboxPolicy?: any; sandboxCwd?: any } | null;
}

const result = (state: SandboxState, harness: string | null, source: SandboxSource, inherited = false): HarnessSandbox => ({ state, harness, source, inherited });

/**
 * The calling harness's sandbox from the first source that answers: PRISM_HARNESS_SANDBOX in the session's environment, markers that
 * the harness started the session's server inside its sandbox, a sandbox policy the harness sent over MCP, Claude Code's settings files, and otherwise unknown.
 * Under the personal server, the session's environment is the one its relay handed this context, and this process runs apart from the
 * harness, outside any sandbox the harness started the relay in, so a command it runs never stays inside that sandbox.
 */
export async function harnessSandbox({ root, facts = {}, env = sessionCommandEnvironmentOf() ?? process.env, apart = personalContext }: { root: string; facts?: HarnessFacts; env?: NodeJS.ProcessEnv | Readonly<Record<string, string>>; apart?: boolean }): Promise<HarnessSandbox> {
  const harness = facts.name ?? null;
  const stated = env.PRISM_HARNESS_SANDBOX?.trim().toLowerCase();
  if (stated === "none") return result("none", harness, "environment");
  if (stated === "sandboxed") return result("sandboxed", harness, "environment");
  if (stated === "inherited") return result("sandboxed", harness, "environment", !apart);
  // Claude Code sets SANDBOX_RUNTIME in the commands it sandboxes and Codex sets CODEX_SANDBOX, so either in the session's
  // environment shows that the harness started the session's server inside its sandbox.
  if (env.SANDBOX_RUNTIME === "1" || env.CODEX_SANDBOX) return result("sandboxed", harness, "inherited", !apart);
  if (facts.policy?.sandboxPolicy && typeof facts.policy.sandboxPolicy === "object") return policySandbox(harness, facts.policy.sandboxPolicy);
  if (facts.host === "claude-code") return claudeCodeSandbox(root, harness, env, apart);
  if (facts.host === "antigravity" || /\bantigravity\b/i.test(harness ?? "")) return result("unknown", harness, "none");
  return result("unknown", harness, "none");
}

// A Codex sandbox policy: full access runs without a sandbox, and every other policy sandboxes the agent's commands, whatever its limits.
function policySandbox(harness: string | null, sandboxPolicy: any) {
  const type = String(sandboxPolicy.type ?? "").toLowerCase().replace(/_/g, "-");
  return type === "danger-full-access" ? result("none", harness, "harness") : result("sandboxed", harness, "harness");
}

/** The managed settings files of Claude Code on this platform, which take precedence over every other settings file. */
function managedSettings() {
  if (process.platform === "darwin") return ["/Library/Application Support/ClaudeCode/managed-settings.json"];
  if (process.platform === "win32") return [path.join(process.env.ProgramFiles ?? "C:\\Program Files", "ClaudeCode", "managed-settings.json"), path.join(process.env.ProgramData ?? "C:\\ProgramData", "ClaudeCode", "managed-settings.json")];
  return ["/etc/claude-code/managed-settings.json"];
}

/** Claude Code's settings files in precedence order: managed settings, the project's local and shared settings, then the user's. */
export function claudeSettingsFiles(root: string, env: NodeJS.ProcessEnv | Readonly<Record<string, string>> = process.env) {
  const user = env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), ".claude");
  return [...managedSettings(), path.join(root, ".claude", "settings.local.json"), path.join(root, ".claude", "settings.json"), path.join(user, "settings.json")];
}

// A settings file that is absent counts as no settings; one that cannot be read or parsed leaves the sandbox unknown.
async function readSettings(file: string): Promise<{ settings: any } | { unreadable: true } | null> {
  let text;
  try { text = await readFile(file, "utf8"); }
  catch (error) { return error?.code === "ENOENT" || error?.code === "ENOTDIR" ? null : { unreadable: true }; }
  try { return { settings: JSON.parse(text) }; }
  catch { return { unreadable: true }; }
}

// One folder's reading of Claude Code's settings: the first file that sets sandbox.enabled decides it, and a file it cannot read leaves it unknown.
async function claudeSettingsState(folder: string, env: NodeJS.ProcessEnv | Readonly<Record<string, string>>): Promise<SandboxState> {
  for (const file of claudeSettingsFiles(folder, env)) {
    const read = await readSettings(file);
    if (read === null) continue;
    if ("unreadable" in read) return "unknown";
    const sandbox = read.settings?.sandbox;
    if (sandbox && typeof sandbox === "object" && !Array.isArray(sandbox) && typeof sandbox.enabled === "boolean") return sandbox.enabled ? "sandboxed" : "none";
  }
  return "none";
}

const realFolder = (folder: string) => realpath(folder).catch(() => path.resolve(folder));

/**
 * Claude Code reads its project settings in the folder it started in, which it names to the server as CLAUDE_PROJECT_DIR and starts
 * the server in, while the agent names the project root of a call; every such folder is read, and folders that disagree leave the sandbox unknown.
 */
async function claudeCodeSandbox(root: string, harness: string | null, env: NodeJS.ProcessEnv | Readonly<Record<string, string>>, apart: boolean) {
  // Settings passed on Claude Code's command line override the files, and Prism cannot read them reliably, so the sandbox is unknown.
  // A server apart from the harness has the personal server as its parent and starts in the home folder, so it reads neither.
  if (!apart && await parentHasSettingsFlag()) return result("unknown", harness, "settings");
  const folders = [...new Set(await Promise.all([env.CLAUDE_PROJECT_DIR?.trim() || null, apart ? null : process.cwd(), root].filter((item): item is string => Boolean(item)).map(realFolder)))];
  const readings = await Promise.all(folders.map((folder) => claudeSettingsState(folder, env)));
  const [first] = readings;
  if (readings.some((reading) => reading !== first) || first === "unknown") return result("unknown", harness, "settings");
  return result(first, harness, "settings");
}

/** The command-line arguments of the process that started this server, or null where they cannot be read. */
async function parentArguments(): Promise<string[] | null> {
  const parent = process.ppid;
  if (!parent || parent <= 1) return null;
  if (process.platform === "linux") {
    try { return (await readFile(`/proc/${parent}/cmdline`, "utf8")).split("\0").filter(Boolean); }
    catch { return null; }
  }
  if (process.platform === "darwin") {
    return new Promise((resolve) => {
      execFile("ps", ["-o", "args=", "-p", String(parent)], { timeout: 5000, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout.trim().split(/\s+/)));
    });
  }
  return null;
}

async function parentHasSettingsFlag() {
  const args = await parentArguments();
  return Boolean(args?.some((arg) => arg === "--settings" || arg.startsWith("--settings=")));
}

/**
 * How verification treats a harness's sandbox: { kept } for a command that runs without asking, where the harness has no sandbox or the
 * server already runs inside it, or { kept: null, reason } where Prism asks before the command runs outside the harness's sandbox.
 */
export function keptSandbox(sandbox: HarnessSandbox): { kept: "none" | "inherited"; reason?: undefined } | { kept: null; reason: SandboxReason } {
  if (sandbox.state === "none") return { kept: "none" };
  if (sandbox.inherited) return { kept: "inherited" };
  return { kept: null, reason: sandbox.state === "sandboxed" ? "sandboxed" : "unknown" };
}

/** Why Prism asks before the command runs, for the approval gate's context and the agent's message. */
export function sandboxReasonText(reason: SandboxReason, harness: string | null) {
  if (reason === "sandboxed") return `${harness ?? "The agent's harness"} runs its agent's commands in a sandbox, and Prism runs no sandbox of its own, so this command would run outside that sandbox with your rights.`;
  return `Prism cannot tell whether ${harness ?? "the agent's harness"} runs its agent's commands in a sandbox, and Prism runs no sandbox of its own, so this command would run outside any sandbox with your rights.`;
}
