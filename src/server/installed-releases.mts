import { existsSync as exists, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { compareReleases } from "./review/plugin-releases.mjs";
import { checkSuccessor, folderProblem } from "./review/successor.mjs";

// The newer Prism release that a harness installed while a session runs. The harness is found from the real path of the plugin folder
// that answers, never from the environment: a folder <H>/plugins/cache/<marketplace>/<plugin>/<folder> belongs to the harness whose
// folder is H, and that harness's own record names the candidates. Claude Code keeps an install record that names one folder per scope,
// and Codex keeps only its release folders, so a folder that cannot be read or parsed gives no candidate and nothing is said of it.

const RELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// A newer release runs the server entry of a session apart, and its folder is also one a personal server could hand off to.
const ENTRIES = [["dist", "server", "review-app.mjs"], ["dist", "server", "mcp.mjs"]];

type Candidate = { folder: string; release: string };

/** A newer installed release that may run, one whose folder fails the successor check, or null when there is none. */
export type NewerRelease = { release: string; folder: string; finding: null } | { release: string; folder: string; finding: string };

const samePath = (left: string, right: string) => process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;

/** The harness that installed the plugin at the real path `root`, by its place in a harness's plugin cache or flat Antigravity plugins folder, or null. */
export function harnessOf(root: string) {
  const resolved = path.resolve(root);
  const pluginFolder = path.dirname(resolved);
  const marketplaceFolder = path.dirname(pluginFolder);
  const cache = path.dirname(marketplaceFolder);
  const plugins = path.dirname(cache);
  if (path.basename(cache) === "cache" && path.basename(plugins) === "plugins") {
    const home = path.dirname(plugins);
    if (!samePath(home, plugins)) {
      return { home, pluginFolder, marketplace: path.basename(marketplaceFolder), plugin: path.basename(pluginFolder), layout: "cache" as const };
    }
  }
  if (path.basename(pluginFolder) === "plugins" && !samePath(path.dirname(pluginFolder), pluginFolder) && exists(path.join(resolved, ".antigravity-plugin", "plugin.json"))) {
    return { home: path.dirname(pluginFolder), pluginFolder, marketplace: null, plugin: path.basename(resolved), layout: "antigravity" as const };
  }
  return null;
}

function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

// Claude Code's record names an entry per scope: the entry of the session's project when one names it, and otherwise the user's. The
// entry is chosen before it is read, so a malformed entry for the project gives no candidate rather than the user's. A personal server
// serves no one project, so with no project only the user's entry counts.
function claudeCandidates(record: any, key: string, projectDir: string | null): Candidate[] {
  const entries = record?.plugins?.[key];
  if (!Array.isArray(entries)) return [];
  const objects = entries.filter((entry: any) => entry && typeof entry === "object");
  const project = projectDir === null ? null : path.resolve(projectDir);
  const chosen = (project === null ? undefined : objects.find((entry: any) => typeof entry.projectPath === "string" && samePath(path.resolve(entry.projectPath), project)))
    ?? objects.find((entry: any) => entry.scope === "user");
  if (!chosen || typeof chosen.installPath !== "string" || !path.isAbsolute(chosen.installPath) || typeof chosen.version !== "string") return [];
  return [{ folder: path.resolve(chosen.installPath), release: chosen.version }];
}

// Codex keeps one folder per installed release, named by its release, and no record of which one is installed.
function codexCandidates(pluginFolder: string, answering: string): Candidate[] {
  try {
    return readdirSync(pluginFolder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ folder: path.join(pluginFolder, entry.name), release: entry.name }))
      .filter((candidate) => !samePath(candidate.folder, path.resolve(answering)));
  } catch {
    return [];
  }
}

/**
 * The newest release that the harness of the plugin at the real path `root` installed and that is newer than `answering`, the release
 * whose folder answers the session now; `skip` holds `<folder>\0<release>` keys that are never taken again, and a `projectDir` of null,
 * a personal server's, counts only Claude Code's user entry.
 */
export function newerInstalledRelease({ root, answering, projectDir, skip = new Set() }: { root: string; answering: Candidate; projectDir: string | null; skip?: Set<string> }): NewerRelease | null {
  const harness = harnessOf(root);
  if (!harness) return null;
  let candidates: Candidate[];
  if (harness.layout === "antigravity") {
    const resolved = path.resolve(root);
    const release = readJson(path.join(resolved, ".antigravity-plugin", "plugin.json"))?.version;
    candidates = typeof release === "string" ? [{ folder: resolved, release }] : [];
  } else {
    const record = path.join(harness.home, "plugins", "installed_plugins.json");
    if (exists(record)) candidates = claudeCandidates(readJson(record), `${harness.plugin}@${harness.marketplace}`, projectDir);
    else if (exists(path.join(harness.home, "config.toml"))) candidates = codexCandidates(harness.pluginFolder, answering.folder);
    else return null;
  }
  let newest: Candidate | null = null;
  for (const candidate of candidates) {
    if (!RELEASE.test(candidate.release) || compareReleases(candidate.release, answering.release) !== 1) continue;
    if (skip.has(releaseKey(candidate))) continue;
    const manifestVersion = harness.layout === "antigravity"
      ? readJson(path.join(candidate.folder, ".antigravity-plugin", "plugin.json"))?.version
      : (readJson(path.join(candidate.folder, ".claude-plugin", "plugin.json"))?.version ?? readJson(path.join(candidate.folder, ".antigravity-plugin", "plugin.json"))?.version);
    if (manifestVersion !== candidate.release) continue;
    if (!newest || compareReleases(candidate.release, newest.release) === 1) newest = candidate;
  }
  if (!newest) return null;
  return { ...newest, finding: releaseProblem(root, newest.folder) } as NewerRelease;
}

/**
 * Why Prism does not run the release in `folder`, which the harness of the plugin at the real path `root` installed, or null. Every folder
 * and file of the release must pass the successor check, since the server runs its vendor code and the agent is told to read its skills,
 * and so must every folder from the harness's plugin cache down to it, or the folder's own parent outside the cache, since a folder that
 * others can write could have the release replaced between this check and its start. The relay checks again right before it starts it.
 */
export function releaseProblem(root: string, folder: string): string | null {
  const checked = checkSuccessor(folder, ENTRIES, { whole: true });
  if (checked.finding !== undefined) return checked.finding;
  const harness = harnessOf(root);
  const cache = harness ? path.join(harness.home, "plugins", "cache") : null;
  const resolved = path.resolve(folder);
  const relative = cache === null ? null : path.relative(cache, resolved);
  const inside = relative !== null && relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  const ancestors: string[] = [];
  if (inside) {
    for (let current = path.dirname(resolved); ; current = path.dirname(current)) {
      ancestors.push(current);
      if (samePath(current, cache!) || path.dirname(current) === current) break;
    }
  } else {
    ancestors.push(path.dirname(resolved));
  }
  for (const ancestor of ancestors) {
    const problem = folderProblem(ancestor);
    if (problem) return problem;
  }
  return null;
}

/** The key under which a release in a folder is skipped once it failed to start. */
export const releaseKey = ({ folder, release }: Candidate) => `${folder}\0${release}`;
