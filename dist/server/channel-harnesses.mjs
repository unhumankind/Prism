// Generated from src/server/channel-harnesses.mts by scripts/native-build/compile.mjs.
import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, readlink, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PluginFormUnsupported, withPluginEnabled } from "./codex-config-toml.mjs";
import { writeAtomically } from "./workflow/artifact-store.mjs";
const STABLE_PLUGIN = "prism@prism";
const PREVIEW_PLUGIN = "prism@prism-preview";
const PREVIEW_MARKETPLACE = "prism-preview";
const PROGRAMS = [
  { key: "claude-code", name: "Claude Code", program: "claude" },
  { key: "codex", name: "Codex", program: "codex" }
];
const harnessName = (key) => PROGRAMS.find((entry) => entry.key === key).name;
function executable(file) {
  try {
    if (!statSync(file).isFile()) return false;
    if (process.platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function findOnPath(program, env = process.env) {
  const extensions = process.platform === "win32" ? [...(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean), ""] : [""];
  for (const folder of (env.PATH || env.Path || "").split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const file = path.join(folder, `${program}${extension}`);
      if (executable(file)) return file;
    }
  }
  return null;
}
function findHarnesses(env = process.env) {
  const found = [];
  const missing = [];
  for (const entry of PROGRAMS) {
    const file = findOnPath(entry.program, env);
    if (file) found.push({ ...entry, file });
    else missing.push({ key: entry.key, name: entry.name });
  }
  return { found, missing };
}
function interpreterOf(file) {
  let line;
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
const RUN_TIMEOUT_MS = 10 * 60 * 1e3;
function runHarness(harness, args, env = process.env) {
  const command = [harness.program, ...args].join(" ");
  const shell = process.platform === "win32" && /\.(cmd|bat)$/i.test(harness.file);
  const script = process.platform === "win32" && !path.extname(harness.file) ? interpreterOf(harness.file) : null;
  const file = shell ? `"${harness.file}"` : script ? script[0] : harness.file;
  const argv = shell ? args.map((arg) => `"${arg.replace(/"/g, '""')}"`) : script ? [...script.slice(1), harness.file, ...args] : args;
  return new Promise((resolve) => {
    let stdout = "", stderr = "";
    const child = spawn(file, argv, { env, shell, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}`, command });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr, command });
    });
  });
}
function failureOf(ran) {
  const text = (ran.stderr.trim() || ran.stdout.trim()).split(/\r?\n/).filter(Boolean).slice(-3).join(" ");
  return `\`${ran.command}\` exited with code ${ran.code}${text ? `: ${text}` : ""}`;
}
class HarnessFailure extends Error {
}
async function mustRun(harness, args, env) {
  const ran = await runHarness(harness, args, env);
  if (ran.code !== 0) throw new HarnessFailure(failureOf(ran));
  return ran;
}
function parsed(ran) {
  try {
    return JSON.parse(ran.stdout);
  } catch {
    throw new HarnessFailure(`\`${ran.command}\` printed no JSON that Prism can read`);
  }
}
const ABSENT = { installed: false, enabled: false, version: null };
async function claudePlugins(harness, env) {
  const list = parsed(await mustRun(harness, ["plugin", "list", "--json"], env));
  const entries = Array.isArray(list) ? list : Array.isArray(list?.plugins) ? list.plugins : [];
  const find = (id) => {
    const entry = entries.find((plugin) => plugin?.id === id);
    return entry ? { installed: true, enabled: entry.enabled !== false, version: typeof entry.version === "string" ? entry.version : null } : ABSENT;
  };
  return { stable: find(STABLE_PLUGIN), preview: find(PREVIEW_PLUGIN) };
}
async function codexPlugin(harness, marketplace, env) {
  const list = parsed(await mustRun(harness, ["plugin", "list", "--marketplace", marketplace, "--json"], env));
  const entry = (Array.isArray(list?.installed) ? list.installed : []).find((plugin) => plugin?.pluginId === `prism@${marketplace}`);
  return entry && entry.installed !== false ? { installed: true, enabled: entry.enabled !== false, version: typeof entry.version === "string" ? entry.version : null } : ABSENT;
}
async function codexMarketplaceRoot(harness, name, env) {
  const list = parsed(await mustRun(harness, ["plugin", "marketplace", "list", "--json"], env));
  const entries = Array.isArray(list?.marketplaces) ? list.marketplaces : Array.isArray(list) ? list : [];
  const entry = entries.find((market) => market?.name === name);
  return entry ? String(entry.root ?? entry.path ?? entry.source ?? "") : null;
}
function codexConfigFile(env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml");
}
import { withPluginEnabled as withPluginEnabled2 } from "./codex-config-toml.mjs";
async function linkTarget(file) {
  let current = path.resolve(file);
  for (let hops = 0; hops < 40; hops++) {
    const info = await lstat(current).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info?.isSymbolicLink()) return info ? realpath(current) : current;
    current = path.resolve(path.dirname(current), await readlink(current));
  }
  throw new Error(`${file} is a loop of symbolic links`);
}
async function replaceFile(file, text) {
  const target = await linkTarget(file);
  await mkdir(path.dirname(target), { recursive: true });
  const mode = (await stat(target).catch(() => null))?.mode;
  await writeAtomically(target, text, mode === void 0 ? {} : { mode: mode & 4095 });
  if (mode !== void 0 && ((await stat(target)).mode & 4095) !== (mode & 4095)) await chmod(target, mode & 4095);
}
async function setCodexEnabled(id, enabled, env) {
  const file = codexConfigFile(env);
  const text = await readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  let changed;
  try {
    changed = withPluginEnabled(text, id, enabled);
  } catch (error) {
    if (!(error instanceof PluginFormUnsupported)) throw error;
    throw new HarnessFailure(`${error.message}, so ${file} was left as it was; set enabled = ${enabled} for ${id} there by hand`);
  }
  if (changed !== text) await replaceFile(file, changed);
}
export {
  HarnessFailure,
  PREVIEW_MARKETPLACE,
  PREVIEW_PLUGIN,
  STABLE_PLUGIN,
  claudePlugins,
  codexConfigFile,
  codexMarketplaceRoot,
  codexPlugin,
  failureOf,
  findHarnesses,
  findOnPath,
  harnessName,
  mustRun,
  replaceFile,
  runHarness,
  setCodexEnabled,
  withPluginEnabled2 as withPluginEnabled
};
