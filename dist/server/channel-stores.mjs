// Generated from src/server/channel-stores.mts by scripts/native-build/compile.mjs.
import { randomBytes } from "node:crypto";
import { mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { previewFolder } from "./channel.mjs";
import { execGitAsync } from "./git.mjs";
import { prepareDirectory } from "./review/review-app-discovery.mjs";
import { withoutCredentials } from "./workflow/remote-url.mjs";
function machineSegment(hostname = os.hostname()) {
  return (hostname.split(".")[0] || "machine").replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "") || "machine";
}
const previewBranch = (pullRequest, machine = machineSegment()) => `prism-preview/${machine}/pr-${pullRequest}`;
function restoreTag(pullRequest, at = /* @__PURE__ */ new Date(), machine = machineSegment()) {
  const stamp = at.toISOString().replace(/\.\d+Z$/, "Z").replace(/[-:]/g, "");
  return `prism-restore/${machine}/pr-${pullRequest}/${stamp}`;
}
class StoreFailure extends Error {
}
const gitEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0" });
async function git(cwd, ...args) {
  return (await execGitAsync(["--no-optional-locks", ...args], { cwd, env: gitEnv(), maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
}
const attempt = (cwd, ...args) => git(cwd, ...args).catch(() => null);
const exists = (target) => stat(target).then(() => true, () => false);
async function stableClones(stores) {
  let entries;
  try {
    entries = await readdir(stores, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
  const clones = [];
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
function reasonOf(error) {
  const text = String(error?.stderr ?? "").trim() || String(error?.message ?? error);
  return withoutCredentials(text.split(/\r?\n/).filter(Boolean).join(" "));
}
async function storeTip(clone, tracked) {
  if (tracked) {
    const tip2 = await attempt(clone, "rev-parse", "--verify", "-q", `refs/remotes/origin/${tracked}^{commit}`);
    if (tip2) return tip2;
  }
  const head = await attempt(clone, "symbolic-ref", "-q", "refs/remotes/origin/HEAD");
  const tip = head ? await attempt(clone, "rev-parse", "--verify", "-q", `${head}^{commit}`) : null;
  if (!tip) throw new Error("the store's remote has no branch to start the preview branch from");
  return tip;
}
async function prepareStore(store, previewStores, pullRequest, branch) {
  const target = path.join(previewStores, store.name);
  if (await exists(target)) {
    const current = await attempt(target, "symbolic-ref", "--short", "-q", "HEAD");
    const top = await attempt(target, "rev-parse", "--show-toplevel");
    if (current === branch && top && await realpath(top) === await realpath(target)) return "kept";
    await rm(target, { recursive: true, force: true });
  }
  const work = path.join(previewStores, `.${store.name}.switch-${randomBytes(4).toString("hex")}`);
  try {
    await git(previewStores, "clone", "-q", "--no-checkout", "--config", "core.autocrlf=false", "--config", "core.eol=lf", "--config", "core.longpaths=true", "--config", "core.symlinks=false", "--", store.origin, work);
    await git(work, "fetch", "-q", "origin");
    const tip = await storeTip(work, store.tracked);
    const published = await attempt(work, "rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}^{commit}`);
    await git(work, "push", "-q", "origin", `${tip}:refs/tags/${restoreTag(pullRequest)}`);
    if (!published) await git(work, "push", "-q", "origin", `${tip}:refs/heads/${branch}`);
    await git(work, "fetch", "-q", "origin");
    await git(work, "checkout", "-q", "-B", branch, published ?? tip);
    await git(work, "config", `branch.${branch}.remote`, "origin");
    await git(work, "config", `branch.${branch}.merge`, `refs/heads/${branch}`);
    await rename(work, target);
    return "prepared";
  } catch (error) {
    await rm(work, { recursive: true, force: true }).catch(() => {
    });
    throw new StoreFailure(`Prism could not prepare the store ${withoutCredentials(store.origin)} for the preview of #${pullRequest}: ${reasonOf(error)}`);
  }
}
async function prepareStores(stableDirectory, pullRequest) {
  const clones = await stableClones(path.join(stableDirectory, "stores"));
  if (!clones.length) return [];
  const preview = previewFolder(stableDirectory);
  await prepareDirectory(preview);
  const previewStores = path.join(preview, "stores");
  await mkdir(previewStores, { recursive: true, mode: 448 });
  const branch = previewBranch(pullRequest);
  const done = [];
  for (const store of clones) done.push({ store: withoutCredentials(store.origin), outcome: await prepareStore(store, previewStores, pullRequest, branch) });
  return done;
}
export {
  StoreFailure,
  machineSegment,
  prepareStores,
  previewBranch,
  restoreTag
};
