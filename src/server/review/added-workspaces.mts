import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeAtomically } from "../workflow/artifact-store.mjs";
import { inPreview } from "../channel.mjs";
import { cloneAddedStore } from "../workflow/record-store-remote.mjs";
import { holdsLocalBranch, localStoreChanges, moveUnderSyncLock, runGit, syncRecordStoreNow } from "../workflow/record-store-sync.mjs";
import { firstRoadmapBytes, workspaceNameProblem } from "../workflow/roadmap.mjs";
import { addressWithoutCredentials, credentialsIn, isRemoteStore, managedStoresDirectory, remoteLabel, storeIdentity, withoutCredentials } from "../workflow/remote-url.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
import { storeWorkspaceId } from "./workspaces.mjs";

// The workspaces a person added from a store URL, kept in the app folder until the person removes them, whatever else the app forgets.
// Adding one clones only its store, and removing one deletes that clone only when nothing on this machine uses it and nothing in it is unpushed.

const FILE = "workspaces.json";
const SCHEMA_VERSION = 1;
const URL_MAX = 2048;
const NOT_EMPTY = "That repository already holds files, so Prism cannot keep a workspace in it. Give the address of an empty repository.";
const NOT_A_SERVER = "Give the address of an empty repository on a Git server: an HTTPS or SSH URL, or a host:path address.";
const FIRST_COMMIT = "prism: create the workspace";
const CREDENTIALS = "Prism refused the address because it carries credentials. Give the store's address without a user name, password, or token: credentials come from the machine's Git configuration, such as its credential helper or SSH keys.";

/** A refusal of an add or a remove, with the HTTP status and code the review app answers. */
export class WorkspaceError extends Error {
  declare code: any;
  declare status: any;
  constructor(status: any, code: any, message: any) {
    super(withoutCredentials(message));
    this.status = status;
    this.code = code;
  }
}

const fail = (status: any, code: any, message: any) => new WorkspaceError(status, code, message);
const exists = (target: string) => lstat(target).then(() => true, () => false);
const plaintext = (identity: string) => /^(?:http|git):\/\//.test(identity);
// The managed clone folder of a network store identity: the first 16 hexadecimal characters of the SHA-256 of the identity.
const storeFolderName = (identity: string) => createHash("sha256").update(identity).digest("hex").slice(0, 16);

/** The added workspaces of an app folder, [{ identity, urls, addedAt }], or none while the file is missing or unreadable. */
export async function readAddedWorkspaces(directory: string) {
  let parsed;
  try { parsed = parseStoreJson(await readFile(path.join(directory, FILE), "utf8")); } catch { return []; }
  const listed = Array.isArray(parsed?.workspaces) ? parsed.workspaces : [];
  return listed.filter((entry: any) => typeof entry?.identity === "string" && Array.isArray(entry.urls) && entry.urls.every((url: string) => typeof url === "string"))
    .map(({ identity, urls, addedAt }: { identity: string; urls: any; addedAt: any }) => ({ identity, urls: storeAddresses(urls), addedAt: typeof addedAt === "string" ? addedAt : null }));
}

/**
 * Store addresses fit to save or show, in their order: each credential is taken out, and an address that is then already listed, or still carries one, is dropped.
 * A checkout's Store value can carry a token, and the saved list and the workspace list must never repeat it.
 */
export function storeAddresses(urls: any) {
  const kept: any[] = [];
  for (const url of urls) {
    const address = addressWithoutCredentials(url);
    if (address !== null && !kept.includes(address)) kept.push(address);
  }
  return kept;
}

async function writeAddedWorkspaces(directory: string, entries: any) {
  const workspaces = entries.map(({ identity, urls, addedAt }: { identity: string; urls: any; addedAt: any }) => ({ identity, urls, addedAt }));
  await writeAtomically(path.join(directory, FILE), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, workspaces }, null, 2)}\n`, { mode: 0o600 });
}

// The root commits of a clone's branch, which every clone of one repository shares; none for a clone without a commit.
async function rootCommits(base: string) {
  const roots = await runGit(base, ["rev-list", "--max-parents=0", "HEAD"]);
  return roots.ok ? new Set(roots.text.split("\n").filter(Boolean)) : new Set();
}

// A clone holds no commit while its HEAD names no commit.
async function holdsNoCommit(base: string) {
  return !(await runGit(base, ["rev-parse", "--verify", "--quiet", "HEAD"])).ok;
}

// Whether a clone's branch holds a workspace: roadmap.json, or a repositories or initiatives folder, at its root.
async function holdsWorkspace(base: string) {
  const listed = await runGit(base, ["ls-tree", "-z", "HEAD"]);
  if (!listed.ok) return false;
  return listed.text.split("\0").filter(Boolean).some((line) => {
    const [info, name] = line.split("\t");
    const type = info.split(" ")[1];
    return (name === "roadmap.json" && type === "blob") || ((name === "repositories" || name === "initiatives") && type === "tree");
  });
}

// Whether a clone holds any ref, such as a tag or a remote branch, which a clone of a repository whose default branch is unborn can still hold.
async function holdsAnyRef(base: string) {
  const refs = await runGit(base, ["for-each-ref", "--count=1", "--format=%(refname)"]);
  return !refs.ok || Boolean(refs.text);
}

// A repository is empty, and so can become a new workspace's store, only when its clone holds no commit and no ref at all.
async function emptyRepository(base: string) {
  return await holdsNoCommit(base) && !(await holdsAnyRef(base));
}

// The new workspace's first commit in a clone that holds none: the roadmap record that names it, pushed to the branch the clone is on, which is the remote's default branch or main.
// It answers null once the push landed, or Git's or the sync's message.
async function pushFirstCommit(base: string, name: string) {
  await writeFile(path.join(base, "roadmap.json"), firstRoadmapBytes(name));
  const status: any = await syncRecordStoreNow(base, { commit: { message: FIRST_COMMIT, files: ["roadmap.json"] } });
  if (status?.state === "ok" && (await runGit(base, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).ok) return null;
  return withoutCredentials(status?.message || `The store's sync ended as ${status?.state ?? "unknown"}.`);
}

// What a clone of the repository's own finds, made in a temporary folder that is removed whatever happens, since a clone kept in the stores folder that holds no commit may be stale.
// With a name, the new workspace's first commit is pushed from it when the repository is empty, so a kept clone never holds a commit that did not reach the remote.
// It answers { branch, created } with the full ref of the remote's branch, a repository that holds a workspace with created false, or { failed } with the message of a push that failed,
// and refuses a repository that cannot be cloned or that holds other files as any other; without a name it answers { branch, empty } and pushes nothing.
async function lookApart(url: string, name: string | null): Promise<any> {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "prism-create-"));
  try {
    let fresh;
    try { fresh = await cloneAddedStore(url, { directory: scratch, refuseEmpty: false }); }
    catch (error) { throw fail(502, "clone_failed", error.message); }
    const branch = (await runGit(fresh.base, ["symbolic-ref", "--quiet", "HEAD"])).text || null;
    if (name === null) return { branch, empty: await holdsNoCommit(fresh.base) };
    if (await emptyRepository(fresh.base)) {
      const failed = await pushFirstCommit(fresh.base, name);
      return failed ? { failed } : { branch, created: true };
    }
    if (await holdsWorkspace(fresh.base)) return { branch, created: false };
    throw fail(409, "store_not_empty", NOT_EMPTY);
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

// A kept clone whose HEAD names no commit is empty only when it has no branch of its own either; one that has is the person's to settle, since its commits may be on no remote.
async function refuseLocalCommits(base: string, label: string) {
  if (await holdsLocalBranch(base) === false) return;
  throw fail(409, "clone_folder_taken", `Prism could not add ${label}. Its clone at ${base} is on a branch that holds no commit, while another branch there holds commits. Prism never changes or deletes them; switch that clone to the branch that holds them, or move it away, then add the store again.`);
}

// Move a kept clone that holds no commit onto the remote's branch, given by its full ref, or by the clone's own branch where the remote's HEAD names none.
// The clone then holds what a clone made now would, and each store file it held that differs is saved in its sync folder; where it cannot move, the add is refused and the clone stays on its own branch.
async function takeRemoteBranch(base: string, branch: string | null, label: string) {
  const status: any = await syncRecordStoreNow(base, { takeBranch: branch ?? (await runGit(base, ["symbolic-ref", "HEAD"])).text });
  if (!(await holdsNoCommit(base))) return;
  const unreachable = status?.state === "fetch_failed";
  throw fail(unreachable ? 502 : 409, unreachable ? "clone_failed" : "clone_not_updated", `Prism could not add ${label}. Its clone at ${base} could not take the repository's branch, so it still holds no commit; try again. ${status?.message ?? ""}`.trim());
}

// A folder store is the person's own folder, named by its absolute path or a file:// URL.
async function folderStore(url: string) {
  const identity = await storeIdentity(url);
  if (!identity?.startsWith("file:")) return null;
  const folder = identity.slice("file:".length);
  if (!(await stat(folder).then((info) => info.isDirectory(), () => false))) throw fail(400, "url_invalid", `No folder is at ${folder}, so it cannot be added as a store.`);
  return identity;
}

/**
 * The added workspaces of one app folder, read once and written after every change, with adds and removes one at a time.
 * add and remove answer { identity, merged, created } and { clone, message }; each refusal is a WorkspaceError.
 */
export async function createAddedWorkspaces({ directory, storesDirectory = () => managedStoresDirectory() }: { directory: string; storesDirectory?: any }): Promise<any> {
  const entries = await readAddedWorkspaces(directory);
  let queue = Promise.resolve();
  const serial = (action: any) => {
    const run = queue.then(action);
    queue = run.catch(() => {});
    return run;
  };
  const save = () => writeAddedWorkspaces(directory, entries);
  const byIdentity = (identity: string) => entries.find((entry: any) => entry.identity === identity) ?? null;
  const cloneFolder = (identity: string) => path.join(storesDirectory(), storeFolderName(identity));

  // The URLs the app already saw for the workspace, such as a registered checkout's, come before the added one, so the saved list keeps the order first seen across restarts.
  async function remember(identity: string, url: string, seenUrls: any) {
    let entry = byIdentity(identity);
    if (!entry) entries.push(entry = { identity, urls: [], addedAt: new Date().toISOString() });
    entry.urls = storeAddresses([...entry.urls, ...seenUrls(identity), url]);
    await save();
    return entry;
  }

  /**
   * Add the workspace of the store that url names. keptStores() lists the network store identities this machine already keeps, each as { identity, folder },
   * so a newly cloned store whose root commit one of them shares joins that workspace instead.
   * seenUrls(identity) lists the URLs the app already saw for that store's workspace, in the order first seen.
   */
  /**
   * With create, { name }, the store becomes a new workspace named name when its repository holds no commit: Prism pushes a first commit holding the roadmap record that names it,
   * and the answer carries created true; a repository that already holds a workspace is added as without create, with created false, and one that holds other files is refused.
   */
  async function add(url: string, { confirmEmpty = false, create = null, keptStores = async () => [], seenUrls = () => [] }: any = {}) {
    // A name that the workspace name rule refuses is refused before the address is read or any Git command runs.
    if (create) {
      const problem = workspaceNameProblem(create.name);
      if (problem) throw fail(400, "name_invalid", problem.replace("workspaceName", "The workspace name"));
    }
    // The address is checked before any Git command runs or any folder is made, so a credential in it reaches neither Git nor the disk.
    // A control character, such as a line break, belongs in no address and would only reach Git's arguments and the saved list.
    if (typeof url !== "string" || !url.trim() || url.length > URL_MAX || /[\u0000-\u001f\u007f]/.test(url.trim())) throw fail(400, "url_invalid", "Give the store's address: an HTTPS or SSH URL, a host:path address, or the absolute path of a folder.");
    url = url.trim();
    if (credentialsIn(url)) throw fail(400, "url_has_credentials", CREDENTIALS);
    const remote = isRemoteStore(url);
    if (!remote && !path.isAbsolute(url)) throw fail(400, "url_invalid", "That is no store address: give an HTTPS or SSH URL, a host:path address, or the absolute path of a folder.");
    // A new workspace is kept in a repository on a Git server, which Prism clones and pushes to, never in a folder of this machine.
    if (create && (!remote || /^file:\/\//i.test(url))) throw fail(400, "url_invalid", NOT_A_SERVER);
    return serial(async () => {
      if (!remote || /^file:\/\//i.test(url)) {
        // A preview runs unmerged code, so it never reads or writes the person's own folder store; it uses only the prepared clone of a store named by a Git remote.
        if (inPreview()) throw fail(409, "store_unavailable", "This Prism is a preview of a pull request, which uses only the prepared clone of a record store named by a Git remote, so it adds no local folder as a store.");
        const identity = await folderStore(url);
        if (!identity) throw fail(400, "url_invalid", "That is no store address: give an HTTPS or SSH URL, a host:path address, or the absolute path of a folder.");
        await remember(identity, url, seenUrls);
        return { identity, merged: false, created: false };
      }
      const identity = await storeIdentity(url);
      if (!identity) throw fail(400, "url_invalid", "That is no store address: give an HTTPS or SSH URL, a host:path address, or the absolute path of a folder.");
      // A spelling that an earlier add merged into another workspace answers that workspace again without cloning.
      for (const entry of entries) {
        if (entry.identity === identity || plaintext(entry.identity) !== plaintext(identity)) continue;
        for (const known of entry.urls) {
          if (await storeIdentity(known) === identity) {
            await remember(entry.identity, url, seenUrls);
            return { identity: entry.identity, merged: true, created: false };
          }
        }
      }
      let cloned;
      try {
        cloned = await cloneAddedStore(url, { directory: storesDirectory(), refuseEmpty: !create && !confirmEmpty });
      } catch (error) {
        if (error.code === "clone_folder_taken" || error.code === "store_empty") throw fail(409, error.code, error.message);
        throw fail(502, "clone_failed", error.message);
      }
      // A refused create keeps no clone that it made, and leaves one that was already here as it was.
      const drop = () => (cloned.cloned ? rm(cloned.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) : Promise.resolve());
      const label = remoteLabel(url) ?? "the store";
      const pushFailed = (failed: string) => fail(502, "push_failed", `Prism could not push the workspace's first commit to ${remoteLabel(url) ?? "the repository"}. ${failed}`);
      if (create) {
        // A clone that was already here and holds no commit is never written to and decides nothing, since the remote may have gained commits since it was made:
        // a clone of its own decides, makes and pushes the first commit when the repository is empty, and the kept clone then takes the remote's branch.
        if (!cloned.cloned && await holdsNoCommit(cloned.base)) {
          await refuseLocalCommits(cloned.base, label);
          const looked = await lookApart(url, create.name);
          if (looked.failed) throw pushFailed(looked.failed);
          await takeRemoteBranch(cloned.base, looked.branch, label);
          await remember(identity, url, seenUrls);
          return { identity, merged: false, created: looked.created };
        }
        if (await emptyRepository(cloned.base)) {
          const failed = await pushFirstCommit(cloned.base, create.name);
          if (failed) {
            await drop();
            throw pushFailed(failed);
          }
          await remember(identity, url, seenUrls);
          return { identity, merged: false, created: true };
        }
        if (!(await holdsWorkspace(cloned.base))) {
          await drop();
          throw fail(409, "store_not_empty", NOT_EMPTY);
        }
      }
      // A clone that was already here is used as it is, but an empty one is still the person's to confirm, once a clone of its own shows that the remote holds no commit either;
      // otherwise the kept clone takes the remote's branch, as a clone made now would hold it.
      if (!create && !cloned.cloned && await holdsNoCommit(cloned.base)) {
        await refuseLocalCommits(cloned.base, label);
        if (!confirmEmpty) {
          const looked = await lookApart(url, null);
          if (looked.empty) throw fail(409, "store_empty", `Prism could not add ${label}. Its repository holds no commit yet.`);
          await takeRemoteBranch(cloned.base, looked.branch, label);
        }
      }
      if (cloned.cloned) {
        const roots = await rootCommits(cloned.base);
        if (roots.size) {
          // A plaintext store never joins another workspace, and a plaintext identity never takes in another spelling,
          // since a plaintext clone's origin is reached without encryption and so never shares a workspace with an encrypted one.
          for (const kept of plaintext(identity) ? [] : await keptStores()) {
            if (kept.identity === identity || plaintext(kept.identity) || kept.identity.startsWith("file:") || !(await exists(kept.folder))) continue;
            const theirs = await rootCommits(kept.folder);
            if (![...roots].some((root) => theirs.has(root))) continue;
            await rm(cloned.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
            await remember(kept.identity, url, seenUrls);
            return { identity: kept.identity, merged: true, created: false };
          }
        }
      }
      await remember(identity, url, seenUrls);
      return { identity, merged: false, created: false };
    });
  }

  /**
   * Remove an added workspace by id. checkoutsNaming(identity) lists the checkouts on this machine that name its store, each as { path, url } with the URL it names the store by.
   * The clone is deleted only when none does, and it holds no commit its upstream lacks, no store file that differs from its commit, and no saved conflict copy.
   */
  function remove(id: string, { checkoutsNaming = async () => [] }: any = {}) {
    return serial(async () => {
      const index = entries.findIndex((entry: any) => storeWorkspaceId(entry.identity) === id);
      if (index < 0) return null;
      const [entry] = entries.splice(index, 1);
      await save();
      return { identity: entry.identity, ...await settleClone(entry, await checkoutsNaming(entry.identity)) };
    });
  }

  async function settleClone(entry: any, checkouts: any) {
    const label = remoteLabel(entry.urls[0]) ?? entry.identity;
    if (entry.identity.startsWith("file:")) return { clone: "kept", message: `The store is the folder ${entry.identity.slice("file:".length)}, which Prism never deletes.` };
    // The checkout is quoted with its own spelling of the store, which after a merge is not the spelling the workspace was added by.
    if (checkouts.length) return { clone: "kept", message: `The store's clone stays because the checkout ${checkouts[0].path} names ${checkouts[0].url ? remoteLabel(checkouts[0].url) ?? checkouts[0].url : "this store"}.` };
    const folder = cloneFolder(entry.identity);
    if (!(await exists(folder))) return { clone: "deleted", message: `The workspace of ${label} is removed, and this machine kept no clone of it.` };
    // A folder that is no clone of this store, or one with work its upstream lacks, is left without even taking its lock.
    let reason = await keptReason(folder, entry.identity);
    if (reason) return { clone: "kept", message: `The store's clone at ${folder} stays because ${reason}.` };
    // The check and the move hold the clone's sync lock, so no sync commits or merges between them, and the folder leaves its place in one rename.
    const qualifies = async () => {
      reason = await keptReason(folder, entry.identity);
      return reason === null;
    };
    const trash = path.join(storesDirectory(), `.${path.basename(folder)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    let moved = false;
    try {
      moved = await moveUnderSyncLock(folder, trash, qualifies);
    } catch (error) {
      return { clone: "kept", message: `The store's clone at ${folder} stays because ${error.code === "lock_timeout" ? "a sync of it is still running" : `Prism could not move it (${error.code ?? error.message})`}.` };
    }
    if (!moved) return { clone: "kept", message: `The store's clone at ${folder} stays because ${reason}.` };
    // A removal cut short leaves the temporary name, which the next clone of the store sweeps once this process is gone.
    await rm(trash, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    return { clone: "deleted", message: `The workspace of ${label} is removed, and its clone is deleted.` };
  }

  return {
    list: () => entries.map((entry: any) => ({ ...entry, id: storeWorkspaceId(entry.identity), urls: [...entry.urls] })),
    has: (id: string) => entries.some((entry: any) => storeWorkspaceId(entry.identity) === id),
    add,
    remove
  };
}

// Why a clone must stay, or null when deleting it loses nothing: it must be the top of a Git clone whose origin is this store, with nothing that its upstream lacks.
async function keptReason(folder: string, identity: string) {
  let base;
  try { base = await realpath(folder); } catch { return "it cannot be resolved"; }
  const top = await runGit(base, ["rev-parse", "--show-toplevel"]);
  if (!top.ok || await realpath(top.text).catch(() => null) !== base) return "it is not a Git clone, so Prism leaves it as it is";
  const origin = await runGit(base, ["config", "--local", "--get", "remote.origin.url"]);
  if (!origin.ok || await storeIdentity(origin.text, { root: base }) !== identity) return "its origin is another remote, so Prism leaves it as it is";
  const changes = await localStoreChanges(base).catch(() => ({ commits: true, files: true, conflicts: true }));
  if (changes.commits) return "it holds commits that are not pushed";
  if (changes.files || changes.conflicts) return "it holds changes that are not pushed";
  return null;
}
