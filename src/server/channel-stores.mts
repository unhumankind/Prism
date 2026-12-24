import { randomBytes } from "node:crypto";
import { mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { previewFolder } from "./channel.mjs";
import { execGitAsync } from "./git.mjs";
import { prepareDirectory } from "./review/review-app-discovery.mjs";
import { withoutCredentials } from "./workflow/remote-url.mjs";

// Before any preview code runs, the stable command prepares each store that the stable Prism keeps a clone of: on the store's remote it
// pushes a restore tag at the tip of the stable branch and starts the preview branch there, and in the preview's own stores folder it
// leaves a clone on that branch. The stable clone is only read, and no other ref is pushed.

/** The machine segment of a preview branch and restore tag: the host name up to its first dot, made safe for a ref. */
export function machineSegment(hostname = os.hostname()) {
  return (hostname.split(".")[0] || "machine").replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "") || "machine";
}

export const previewBranch = (pullRequest: number, machine = machineSegment()) => `prism-preview/${machine}/pr-${pullRequest}`;

/** The restore tag of a switch at a time: prism-restore/<machine>/pr-<N>/<YYYYMMDDTHHMMSSZ> in UTC. */
export function restoreTag(pullRequest: number, at = new Date(), machine = machineSegment()) {
  const stamp = at.toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");
  return `prism-restore/${machine}/pr-${pullRequest}/${stamp}`;
}

/** A store that could not be prepared, named by its remote without credentials, with Git's reason. */
export class StoreFailure extends Error {}

const gitEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0" });

async function git(cwd: string, ...args: string[]) {
  return (await execGitAsync(["--no-optional-locks", ...args], { cwd, env: gitEnv(), maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
}

const attempt = (cwd: string, ...args: string[]) => git(cwd, ...args).catch(() => null);
const exists = (target: string) => stat(target).then(() => true, () => false);

/** A stable clone: a folder of the stable stores folder that is the top of a Git clone with an origin, and the branch it tracks there. */
interface StableClone { name: string; origin: string; tracked: string | null }

async function stableClones(stores: string): Promise<StableClone[]> {
  let entries;
  try {
    entries = await readdir(stores, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
  const clones: StableClone[] = [];
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = path.join(stores, entry.name);
    const top = await attempt(folder, "rev-parse", "--show-toplevel");
    if (!top || await realpath(top).catch(() => null) !== await realpath(folder).catch(() => "")) continue;
    const origin = await attempt(folder, "remote", "get-url", "origin");
    if (!origin) continue;
    const upstream = await attempt(folder, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}");
    clones.push({ name: entry.name, origin, tracked: upstream?.startsWith("origin/") ? upstream.slice("origin/".length) : null });
  }
  return clones;
}

function reasonOf(error: any) {
  const text = String(error?.stderr ?? "").trim() || String(error?.message ?? error);
  return withoutCredentials(text.split(/\r?\n/).filter(Boolean).join(" "));
}

/** The commit the preview branch starts from: the remote's tip of the branch the stable clone tracks, else of the remote's default branch. */
async function storeTip(clone: string, tracked: string | null) {
  if (tracked) {
    const tip = await attempt(clone, "rev-parse", "--verify", "-q", `refs/remotes/origin/${tracked}^{commit}`);
    if (tip) return tip;
  }
  const head = await attempt(clone, "symbolic-ref", "-q", "refs/remotes/origin/HEAD");
  const tip = head ? await attempt(clone, "rev-parse", "--verify", "-q", `${head}^{commit}`) : null;
  if (!tip) throw new Error("the store's remote has no branch to start the preview branch from");
  return tip;
}

async function prepareStore(store: StableClone, previewStores: string, pullRequest: number, branch: string) {
  const target = path.join(previewStores, store.name);
  if (await exists(target)) {
    const current = await attempt(target, "symbolic-ref", "--short", "-q", "HEAD");
    const top = await attempt(target, "rev-parse", "--show-toplevel");
    if (current === branch && top && await realpath(top) === await realpath(target)) return "kept" as const;
    await rm(target, { recursive: true, force: true });
  }
  const work = path.join(previewStores, `.${store.name}.switch-${randomBytes(4).toString("hex")}`);
  try {
    // A preview clone keeps each record byte for byte, as Prism's own store clones do, whatever line-ending settings the person's Git has.
    await git(previewStores, "clone", "-q", "--no-checkout", "--config", "core.autocrlf=false", "--config", "core.eol=lf", "--config", "core.longpaths=true", "--config", "core.symlinks=false", "--", store.origin, work);
    await git(work, "fetch", "-q", "origin");
    const tip = await storeTip(work, store.tracked);
    // A preview branch that an earlier switch to this pull request published keeps the preview's records, so it is taken up as it is.
    const published = await attempt(work, "rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}^{commit}`);
    await git(work, "push", "-q", "origin", `${tip}:refs/tags/${restoreTag(pullRequest)}`);
    if (!published) await git(work, "push", "-q", "origin", `${tip}:refs/heads/${branch}`);
    await git(work, "fetch", "-q", "origin");
    await git(work, "checkout", "-q", "-B", branch, published ?? tip);
    await git(work, "config", `branch.${branch}.remote`, "origin");
    await git(work, "config", `branch.${branch}.merge`, `refs/heads/${branch}`);
    await rename(work, target);
    return "prepared" as const;
  } catch (error) {
    await rm(work, { recursive: true, force: true }).catch(() => {});
    throw new StoreFailure(`Prism could not prepare the store ${withoutCredentials(store.origin)} for the preview of #${pullRequest}: ${reasonOf(error)}`);
  }
}

/**
 * Prepares the preview clone of every store that the stable app folder's stores folder keeps a clone of, in order, and answers what it did
 * for each; a store that fails throws a StoreFailure and leaves no preview clone of it, while the stores prepared before it stay prepared.
 */
export async function prepareStores(stableDirectory: string, pullRequest: number) {
  const clones = await stableClones(path.join(stableDirectory, "stores"));
  if (!clones.length) return [];
  const preview = previewFolder(stableDirectory);
  await prepareDirectory(preview);
  const previewStores = path.join(preview, "stores");
  await mkdir(previewStores, { recursive: true, mode: 0o700 });
  const branch = previewBranch(pullRequest);
  const done: { store: string; outcome: "kept" | "prepared" }[] = [];
  for (const store of clones) done.push({ store: withoutCredentials(store.origin), outcome: await prepareStore(store, previewStores, pullRequest, branch) });
  return done;
}
