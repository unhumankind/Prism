import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, readlink, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PluginFormUnsupported, withPluginEnabled } from "./codex-config-toml.mjs";
import { writeAtomically } from "./workflow/artifact-store.mjs";

// The harness side of the channel switch: finding `claude` and `codex` on PATH, running their plugin commands, and the one setting that
// Codex has no command for, `enabled` in a plugin's table of config.toml, which the switch edits by hand and leaves every other line as it was.

export const STABLE_PLUGIN = "prism@prism";
export const PREVIEW_PLUGIN = "prism@prism-preview";
export const PREVIEW_MARKETPLACE = "prism-preview";

export type HarnessKey = "claude-code" | "codex";
export interface Harness { key: HarnessKey; name: string; program: string; file: string }

const PROGRAMS: { key: HarnessKey; name: string; program: string }[] = [
  { key: "claude-code", name: "Claude Code", program: "claude" },
  { key: "codex", name: "Codex", program: "codex" }
];

export const harnessName = (key: HarnessKey) => PROGRAMS.find((entry) => entry.key === key)!.name;

function executable(file: string) {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The file that runs a program of PATH, as a shell finds it, or null. */
export function findOnPath(program: string, env: NodeJS.ProcessEnv = process.env) {
  // Windows runs a file by its extension, so a program's .cmd or .exe comes before an extensionless script of the same name, such as npm's shell shim.
  const extensions = process.platform === "win32" ? [...(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean), ""] : [""];
  for (const folder of (env.PATH || env.Path || "").split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const file = path.join(folder, `${program}${extension}`);
      if (executable(file)) return file;
    }
  }
  return null;
}

/** Every harness whose program is on PATH, and the names of those that are not. */
export function findHarnesses(env: NodeJS.ProcessEnv = process.env) {
  const found: Harness[] = [];
  const missing: { key: HarnessKey; name: string }[] = [];
  for (const entry of PROGRAMS) {
    const file = findOnPath(entry.program, env);
    if (file) found.push({ ...entry, file });
    else missing.push({ key: entry.key, name: entry.name });
  }
  return { found, missing };
}

/** The interpreter and its arguments that a script's #! line names, with /usr/bin/env resolved to the program it names, or null. */
function interpreterOf(file: string): string[] | null {
  let line: string;
  try {
    line = readFileSync(file, "utf8").split(/\r?\n/, 1)[0] ?? "";
  } catch {
    return null;
  }
  if (!line.startsWith("#!")) return null;
  const words = line.slice(2).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  if (/(^|[\\/])env$/.test(words[0]) && words[1]) words.shift();
  return words;
}

export interface Ran { code: number; stdout: string; stderr: string; command: string }

const RUN_TIMEOUT_MS = 10 * 60 * 1000;

/** Runs a harness program with arguments and answers its exit code and output; a program that cannot start answers code -1. */
export function runHarness(harness: Harness, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<Ran> {
  const command = [harness.program, ...args].join(" ");
  // A Windows command script runs only through the shell, which takes one quoted command line.
  const shell = process.platform === "win32" && /\.(cmd|bat)$/i.test(harness.file);
  // Windows cannot start an extensionless script itself, so one that names its interpreter on a #! line runs through that interpreter.
  const script = process.platform === "win32" && !path.extname(harness.file) ? interpreterOf(harness.file) : null;
  const file = shell ? `"${harness.file}"` : script ? script[0] : harness.file;
  const argv = shell ? args.map((arg) => `"${arg.replace(/"/g, '""')}"`) : script ? [...script.slice(1), harness.file, ...args] : args;
  return new Promise((resolve) => {
    let stdout = "", stderr = "";
    const child = spawn(file, argv, { env, shell, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", (error) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: `${stderr}${error.message}`, command }); });
    child.once("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr, command }); });
  });
}

/** The reason a harness command failed, as the person reads it. */
export function failureOf(ran: Ran) {
  const text = (ran.stderr.trim() || ran.stdout.trim()).split(/\r?\n/).filter(Boolean).slice(-3).join(" ");
  return `\`${ran.command}\` exited with code ${ran.code}${text ? `: ${text}` : ""}`;
}

export class HarnessFailure extends Error {}

/** Runs a command that must succeed, or throws a HarnessFailure naming it. */
export async function mustRun(harness: Harness, args: string[], env: NodeJS.ProcessEnv) {
  const ran = await runHarness(harness, args, env);
  if (ran.code !== 0) throw new HarnessFailure(failureOf(ran));
  return ran;
}

function parsed(ran: Ran) {
  try {
    return JSON.parse(ran.stdout);
  } catch {
    throw new HarnessFailure(`\`${ran.command}\` printed no JSON that Prism can read`);
  }
}

/** A plugin as a harness lists it. */
export interface ListedPlugin { installed: boolean; enabled: boolean; version: string | null }
const ABSENT: ListedPlugin = { installed: false, enabled: false, version: null };

/** Claude Code's installed Prism plugins, stable and preview. */
export async function claudePlugins(harness: Harness, env: NodeJS.ProcessEnv) {
  const list = parsed(await mustRun(harness, ["plugin", "list", "--json"], env));
  const entries: any[] = Array.isArray(list) ? list : Array.isArray(list?.plugins) ? list.plugins : [];
  const find = (id: string): ListedPlugin => {
    const entry = entries.find((plugin) => plugin?.id === id);
    return entry ? { installed: true, enabled: entry.enabled !== false, version: typeof entry.version === "string" ? entry.version : null } : ABSENT;
  };
  return { stable: find(STABLE_PLUGIN), preview: find(PREVIEW_PLUGIN) };
}

/** Codex's Prism plugin of one marketplace. */
export async function codexPlugin(harness: Harness, marketplace: string, env: NodeJS.ProcessEnv): Promise<ListedPlugin> {
  const list = parsed(await mustRun(harness, ["plugin", "list", "--marketplace", marketplace, "--json"], env));
  const entry = (Array.isArray(list?.installed) ? list.installed : []).find((plugin: any) => plugin?.pluginId === `prism@${marketplace}`);
  return entry && entry.installed !== false ? { installed: true, enabled: entry.enabled !== false, version: typeof entry.version === "string" ? entry.version : null } : ABSENT;
}

/** The folder Codex's marketplace of that name was added from, or null when Codex has none. */
export async function codexMarketplaceRoot(harness: Harness, name: string, env: NodeJS.ProcessEnv) {
  const list = parsed(await mustRun(harness, ["plugin", "marketplace", "list", "--json"], env));
  const entries: any[] = Array.isArray(list?.marketplaces) ? list.marketplaces : Array.isArray(list) ? list : [];
  const entry = entries.find((market) => market?.name === name);
  return entry ? String(entry.root ?? entry.path ?? entry.source ?? "") : null;
}

/** Codex's config.toml: in $CODEX_HOME, else in ~/.codex. */
export function codexConfigFile(env: NodeJS.ProcessEnv = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml");
}

export { withPluginEnabled } from "./codex-config-toml.mjs";

/** The file a path names, following symbolic links, also to a target that does not exist yet. */
async function linkTarget(file: string) {
  let current = path.resolve(file);
  for (let hops = 0; hops < 40; hops++) {
    const info = await lstat(current).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
    if (!info?.isSymbolicLink()) return info ? realpath(current) : current;
    current = path.resolve(path.dirname(current), await readlink(current));
  }
  throw new Error(`${file} is a loop of symbolic links`);
}

/**
 * Replaces a file's text atomically: writes a temporary file in the same folder and renames it over the file, which a symbolic link is
 * followed to, so a link stays a link to the updated file; the file keeps its mode.
 */
export async function replaceFile(file: string, text: string) {
  const target = await linkTarget(file);
  await mkdir(path.dirname(target), { recursive: true });
  const mode = (await stat(target).catch(() => null))?.mode;
  await writeAtomically(target, text, mode === undefined ? {} : { mode: mode & 0o7777 });
  if (mode !== undefined && ((await stat(target)).mode & 0o7777) !== (mode & 0o7777)) await chmod(target, mode & 0o7777);
}

/** Writes `enabled` into the plugin's table of Codex's config.toml, or throws a HarnessFailure leaving the file as it was. */
export async function setCodexEnabled(id: string, enabled: boolean, env: NodeJS.ProcessEnv) {
  const file = codexConfigFile(env);
  const text = await readFile(file, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
  let changed: string;
  try {
    changed = withPluginEnabled(text, id, enabled);
  } catch (error) {
    if (!(error instanceof PluginFormUnsupported)) throw error;
    throw new HarnessFailure(`${error.message}, so ${file} was left as it was; set enabled = ${enabled} for ${id} there by hand`);
  }
  if (changed !== text) await replaceFile(file, changed);
}
