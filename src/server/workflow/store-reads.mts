import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { constants, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { lstat, open, readFile as readText, rm } from "node:fs/promises";
import path from "node:path";
import { observeAtomicWrites, writeAtomically } from "./artifact-store.mjs";
import { reviewAppDirectory } from "../review/review-app-discovery.mjs";

// The store read layer: every read and write of a file inside a record store's folder goes through the layer of that store.
// It keeps, per store and in memory only, a revision that changes at each write that this or another Prism process on the machine makes there and at each sync,
// run by any of them, that changed files, the bytes and versions of the files it read, the folder table of the checks on their paths, and values derived from them,
// so a read over an unchanged store opens no file it already read and a computation over it runs once per revision.
// Other processes are seen from a stamp of the store's HEAD and of a write token that every process's write, remove, changed, and sync replace,
// taken at most once per read scope and once per call outside one by lstat alone, so neither Git nor a store file is opened while neither moved.
// The file itself is looked at without following a link at every read, and a kept entry is answered only while that look finds the file it read,
// so a file replaced in any other way is read again rather than answered stale.

/** The folder table of a store: each folder found to be a folder and no link, each folder's real path, and an epoch that a drop moves on. */
export type FolderTable = { folders: Set<string>; reals: Map<string, string>; epoch: { n: number } };
/** A store file as the layer answers it: its bytes, or null for a file above the bound a read took, its size, and its version, sha256 of its bytes, or null when it was not hashed. */
export type StoreFile = { bytes: Buffer | null; size: number; version: string | null };
type Kept = StoreFile & { stamp: string };

/** A refusal of the layer, such as a store file that is a symbolic link, with the code a tool reports. */
export class StoreReadError extends Error {
  declare code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "StoreReadError";
    this.code = code;
  }
}

// Paths of a store that the layer neither keeps nor counts as changes: Git's own data and the sync's state.
const OUTSIDE = [".git", ".prism-sync"];
const HASH_CHUNK = 1024 * 1024;
// Each process names its revisions apart, so a revision never names the same state in two processes.
const PROCESS = randomBytes(4).toString("hex");

// The write token of each store: a file outside the store that every Prism process on the machine replaces at each write there, which the artifact index has read since before the layer.
const TOKENS = "artifact-index";

/** The file of a store's write token, which each write, remove, and changed of any Prism process on this machine replaces. */
export const writeTokenFile = (base: string) => path.join(reviewAppDirectory(), TOKENS, createHash("sha256").update(path.resolve(base)).digest("hex").slice(0, 16));

/** What the layer asks Git, made known by the store sync, which runs Git with the settings it keeps safe; until it is known, a moved HEAD drops every entry. */
export type StoreGit = { head(base: string): Promise<string | null>; changes(base: string, from: string, to: string): Promise<string[] | null> };
let storeGit: StoreGit | null = null;
export function configureStoreGit(git: StoreGit) { storeGit = git; }

// Each read scope checks each store's stamp once, and a call outside one checks it at that call.
const scopes = new AsyncLocalStorage<Map<StoreReads, Promise<string>>>();
/** Run action as one read scope of the layers: each store's stamp of HEAD and write token is checked at its first read in the scope and not again. */
export function withStoreReadScope<T>(action: () => T): T {
  return scopes.getStore() ? action() : scopes.run(new Map(), action);
}

// Listeners told of the entries the layer drops when it finds that another process synced the store, so tables kept beside it drop the same paths.
const dropListeners = new Set<(base: string, relatives: string[] | null) => void>();
/** Calls listener with a store's base and the store-relative paths whose entries the layer dropped after another process's sync, or null for every path. */
export function onStoreEntriesDropped(listener: (base: string, relatives: string[] | null) => void) {
  dropListeners.add(listener);
  return () => { dropListeners.delete(listener); };
}

// The stamp of HEAD and the write token, whether HEAD is known, and the loose ref file of HEAD's branch that the stamp looked at, or null when HEAD is detached or unknown.
// While HEAD is unknown, git stamps by lstat the Git entries the layer looked at, so it moves when one of them is replaced; no stamp of a known HEAD equals it.
type GitStamp = { git: string; known: boolean; refFile: string | null };
type Stamp = GitStamp & { token: string };
const bigStamp = (info: { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint } | null) => info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}` : "missing";
const statOf = (target: string) => lstat(target, { bigint: true }).catch(() => null);

const portable = (relative: string) => relative.split(path.sep).join("/");
const stampOf = (info: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number }) => `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
const affected = (folder: string, target: string) => folder === target || target.startsWith(`${folder}${path.sep}`) || folder.startsWith(`${target}${path.sep}`);

export interface StoreReads {
  readonly base: string;
  /** A string that changes at each write that this or another Prism process makes in this store and at each sync, run by any of them, that changed its files, and at nothing else. */
  readonly revision: string;
  /** The revision after the check of the store's HEAD and write token, which runs at most once per read scope and once per call outside one. */
  current(): Promise<string>;
  /** The folder table of the checks on this store's paths, which outlives read scopes and is dropped where a write or sync changed a path. */
  readonly folders: FolderTable;
  /** The store-relative file as { bytes, size, version }, or null when it does not exist; a file above max is answered with bytes null and is never read whole; each caller gets bytes of its own. */
  file(relative: string, max: number, options?: { hash?: boolean }): Promise<StoreFile | null>;
  /** Replace a store-relative file atomically and move to a new revision. */
  write(relative: string, bytes: string | Uint8Array): Promise<void>;
  /** Remove a store-relative file, when it exists, and move to a new revision. */
  remove(relative: string): Promise<void>;
  /** Note store-relative paths that a write made another way changed, or null for every path of the store, replace the write token, and move to a new revision. */
  changed(relatives: string[] | null): void;
  /** One value of compute per key per revision: a value of an earlier revision is never answered. */
  derived<T>(key: string, compute: () => Promise<T> | T): Promise<T>;
  /** One computation of compute for identical keys while one is in flight at this revision. */
  shared<T>(key: string, compute: () => Promise<T> | T): Promise<T>;
}

class Layer implements StoreReads {
  readonly base: string;
  readonly folders: FolderTable = { folders: new Set(), reals: new Map(), epoch: { n: 0 } };
  #n = 0;
  #files = new Map<string, Kept>();
  #values = new Map<string, { revision: string; value: Promise<unknown> }>();
  #inFlight = new Map<string, Promise<unknown>>();
  // The stamp of HEAD and the write token last seen, null before the first check; the HEAD last seen, undefined while unknown; and the HEAD file's last reading.
  #seen: Stamp | null = null;
  #head: string | null | undefined = undefined;
  #headFile: { stamp: string; ref: string | null } | null = null;
  // The stamp of the write token this process last wrote.
  #ownToken: string | null = null;
  #serial: Promise<unknown> = Promise.resolve();

  constructor(base: string) { this.base = base; }

  get revision() { return `${PROCESS}-${this.#n}`; }

  current(): Promise<string> {
    const scope = scopes.getStore();
    if (!scope) return this.#check();
    let checked = scope.get(this);
    if (!checked) scope.set(this, checked = this.#check());
    return checked;
  }

  // Runs step after every step queued before it, so checks and syncs apply their drops one at a time.
  #queue<T>(step: () => Promise<T>): Promise<T> {
    const next = this.#serial.then(step, step);
    this.#serial = next.catch(() => {});
    return next;
  }

  // The stamp of the store's HEAD, its branch's ref, and the packed refs, by lstat, reading the HEAD file only when it changed,
  // in the Git directory that .git is or that a gitdir file there names, as in a worktree or submodule;
  // unknown while HEAD cannot be read safely, such as a link, a special file, or a file too large to be Git's, which is never opened;
  // with a known HEAD, the path of the branch's loose ref file in the common Git directory, or null when HEAD is detached.
  // A repository whose refs live in a reftable keeps HEAD naming no branch and moves its refs by replacing tables.list, so that file is stamped too.
  async #gitStamp(): Promise<GitStamp> {
    const looked: string[] = [];
    const lookAt = async (target: string) => {
      const info = await statOf(target);
      looked.push(`${target}:${bigStamp(info)}`);
      return info;
    };
    const unknown = (): GitStamp => ({ git: `unknown|${looked.join("|")}`, known: false, refFile: null });
    const dot = path.join(this.base, ".git");
    const dotInfo = await lookAt(dot);
    if (!dotInfo) return { git: "missing", known: true, refFile: null };
    const dir = dotInfo.isDirectory() ? dot : dotInfo.isFile() ? await gitDirOf(this.base, dot, "gitdir") : null;
    if (dir === null) return unknown();
    // A worktree keeps its HEAD in its own Git directory and its branches in the common one.
    const commondir = path.join(dir, "commondir");
    const common = dir === dot ? dot : (await lookAt(commondir) ? await gitDirOf(dir, commondir, null) : dir);
    if (common === null) return unknown();
    const headInfo = await lookAt(path.join(dir, "HEAD"));
    if (!headInfo) return { git: "missing", known: true, refFile: null };
    if (!headInfo.isFile() || headInfo.size > BigInt(GIT_FILE_BOUND)) return unknown();
    const headStamp = `${dir}:${bigStamp(headInfo)}`;
    if (this.#headFile?.stamp !== headStamp) {
      const text = await readGitFile(path.join(dir, "HEAD"));
      if (text === null) return unknown();
      const ref = /^ref: (refs\/[^\s]+)\s*$/.exec(text)?.[1] ?? null;
      this.#headFile = { stamp: headStamp, ref: ref && !ref.split("/").includes("..") ? ref : null };
    }
    const ref = this.#headFile.ref;
    const refPath = ref ? path.join(common, ...ref.split("/")) : null;
    const refStamp = refPath ? bigStamp(await statOf(refPath)) : "detached";
    // Only a branch is kept in the common Git directory, so only a branch's file names HEAD's commit; any other ref is asked of Git.
    const refFile = ref?.startsWith("refs/heads/") ? refPath : null;
    const tables = [common, ...(dir === common ? [] : [dir])].map((folder) => statOf(path.join(folder, "reftable", "tables.list")).then(bigStamp));
    const reftable = (await Promise.all(tables)).join("|");
    return { git: `${headStamp}|${ref}|${refStamp}|${bigStamp(await statOf(path.join(common, "packed-refs")))}|${reftable}`, known: true, refFile };
  }

  async #stamp(): Promise<Stamp> {
    const [git, token] = await Promise.all([this.#gitStamp(), statOf(writeTokenFile(this.base)).then(bigStamp)]);
    return { ...git, token };
  }

  // The commit that HEAD names: read from the branch's loose ref file when it holds one object id, which Git replaces whole by a rename,
  // so a moved HEAD starts no Git process and sends no request to a running reader; Git is asked for a packed, reftable, or detached HEAD, or a ref file that is not one object id.
  async #headNow(refFile: string | null): Promise<string | null> {
    if (refFile !== null) {
      const text = await readGitFile(refFile);
      const id = text === null ? null : /^(?:[0-9a-f]{40}|[0-9a-f]{64})(?=(?:\r?\n)?$)/.exec(text)?.[0];
      if (id) return id;
    }
    if (!storeGit) return null;
    return storeGit.head(this.base).catch(() => null);
  }

  // The store-relative paths changed between two HEADs, or null when Git cannot list them.
  async #changes(from: string | null | undefined, to: string | null): Promise<string[] | null> {
    if (!storeGit || !from || !to) return null;
    return storeGit.changes(this.base, from, to).catch(() => null);
  }

  async #check(): Promise<string> {
    const stamp = await this.#stamp();
    const seen = this.#seen;
    if (seen && seen.git === stamp.git && seen.token === stamp.token) return this.revision;
    return this.#queue(async () => {
      // The stamp is taken again in turn, so a check queued behind a sync or another check compares against what that one saw.
      const stamp = await this.#stamp();
      const seen = this.#seen;
      if (seen && seen.git === stamp.git && seen.token === stamp.token) return this.revision;
      // A token that this process wrote itself already moved its revision.
      let moved = seen !== null && seen.token !== stamp.token && stamp.token !== this.#ownToken;
      if (!stamp.known) {
        // An unknown HEAD is not asked of Git, which would read the same file, so nothing tells another process's sync from its write:
        // every entry goes when HEAD becomes unknown, when the Git entries the layer looked at are replaced, and when another process replaces the write token.
        if (seen === null || seen.git !== stamp.git || moved) {
          if (this.#head !== undefined || this.#kept()) {
            this.#drop(null);
            for (const listener of dropListeners) { try { listener(this.base, null); } catch {} }
            moved = true;
          }
          this.#head = null;
        }
      } else if (seen === null || seen.git !== stamp.git) {
        const head = await this.#headNow(stamp.refFile);
        if (head !== this.#head || head === null) {
          // At the first look nothing was kept from before it, unless a read ran around the check, whose entries are dropped.
          if (this.#head !== undefined || this.#kept()) {
            const relatives = head === null ? null : await this.#changes(this.#head, head);
            this.#drop(relatives);
            for (const listener of dropListeners) { try { listener(this.base, relatives); } catch {} }
            moved = true;
          }
          this.#head = head;
        }
      }
      this.#seen = stamp;
      if (moved) this.#bump();
      return this.revision;
    });
  }

  #kept() { return this.#files.size > 0 || this.folders.folders.size > 0 || this.folders.reals.size > 0 || this.#values.size > 0; }

  /** A sync of this process moved HEAD from before to after, changing relatives, or null when Git could not list them. */
  synced(relatives: string[] | null, before: string | null | undefined = undefined, after: string | null | undefined = undefined): Promise<void> {
    if (relatives === null || after === undefined) {
      // Every entry goes at once, before any listener of the sync reads the store again.
      this.#drop(null);
      this.#bump();
      this.#head = undefined;
      this.#seen = null;
      // The sync replaces the write token too, so another process sees it even where it cannot see the store's HEAD move.
      this.#replaceToken();
      return Promise.resolve();
    }
    return this.#queue(async () => {
      // A sync from the HEAD the layer last saw drops what it changed; from any other, the layer lists the changes since the HEAD it last saw itself.
      const dropped = this.#head === before ? relatives : (this.#head === undefined && !this.#kept() ? [] : await this.#changes(this.#head, after));
      this.#drop(dropped);
      this.#bump();
      this.#head = after;
      this.#replaceToken();
      const git = await this.#gitStamp();
      if (this.#seen) this.#seen = { ...this.#seen, ...git };
    });
  }

  async file(relative: string, max: number, { hash = false }: { hash?: boolean } = {}): Promise<StoreFile | null> {
    await this.current();
    const name = portable(relative);
    const target = path.join(this.base, ...name.split("/"));
    let info;
    try { info = await lstat(target); }
    catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) { this.#files.delete(name); return null; }
      throw error;
    }
    if (info.isSymbolicLink()) { this.#files.delete(name); throw new StoreReadError("invalid_path", `The store file ${name} is a symbolic link, which Prism does not follow.`); }
    if (!info.isFile()) throw notRegular(name);
    const kept = this.#files.get(name);
    if (kept && kept.stamp === stampOf(info)) {
      if (kept.bytes !== null && kept.size <= max) return { bytes: Buffer.from(kept.bytes), size: kept.size, version: kept.version };
      if (kept.size > max && (kept.version !== null || !hash)) return { bytes: null, size: kept.size, version: kept.version };
    }
    const read = await readFile(target, name, max, hash);
    if (read === null) { this.#files.delete(name); return null; }
    // Only a whole file read, or the hash of one too large to read, is kept; the stamp is taken from the opened file, so a file replaced meanwhile is kept as the file read.
    if (read.bytes !== null || read.version !== null) this.#files.set(name, read);
    // The kept bytes are never handed out, so a caller that changes its bytes in place changes no later read.
    return { bytes: read.bytes === null ? null : Buffer.from(read.bytes), size: read.size, version: read.version };
  }

  async write(relative: string, bytes: string | Uint8Array) {
    const name = portable(relative);
    try { await writeAtomically(path.join(this.base, ...name.split("/")), bytes); }
    finally { this.changed([name]); }
  }

  async remove(relative: string) {
    const name = portable(relative);
    try { await rm(path.join(this.base, ...name.split("/")), { force: true }); }
    finally { this.changed([name]); }
  }

  changed(relatives: string[] | null) {
    this.#drop(relatives);
    this.#bump();
    this.#replaceToken();
  }

  // Replaces the write token, so every other Prism process on the machine moves its revision at its next check; it never fails.
  // It is written synchronously, so a process that ends right after a write has left its token.
  #replaceToken() {
    const written = replaceWriteToken(this.base);
    // The stamp of the token this process wrote is the one it saw, so its own write does not move its revision a second time.
    if (written === null) return;
    this.#ownToken = written;
    if (this.#seen) this.#seen = { ...this.#seen, token: written };
  }

  #bump() {
    this.#n += 1;
    this.#values.clear();
    this.#inFlight.clear();
  }

  #drop(relatives: string[] | null) {
    this.folders.epoch.n += 1;
    if (relatives === null) {
      this.#files.clear();
      this.folders.folders.clear();
      this.folders.reals.clear();
      return;
    }
    for (const relative of relatives) {
      const name = portable(relative);
      const target = path.join(this.base, ...name.split("/"));
      for (const kept of this.#files.keys()) if (kept === name || kept.startsWith(`${name}/`)) this.#files.delete(kept);
      for (const folder of this.folders.folders) if (affected(folder, target)) this.folders.folders.delete(folder);
      for (const folder of this.folders.reals.keys()) if (affected(folder, target)) this.folders.reals.delete(folder);
    }
  }

  async derived<T>(key: string, compute: () => Promise<T> | T): Promise<T> {
    await this.current();
    const revision = this.revision;
    const found = this.#values.get(key);
    if (found && found.revision === revision) return found.value as Promise<T>;
    const value = Promise.resolve().then(compute);
    const entry = { revision, value };
    this.#values.set(key, entry);
    // A failed computation is not kept, so the next read computes afresh.
    value.catch(() => { if (this.#values.get(key) === entry) this.#values.delete(key); });
    return value;
  }

  async shared<T>(key: string, compute: () => Promise<T> | T): Promise<T> {
    await this.current();
    const at = `${this.revision}\0${key}`;
    const found = this.#inFlight.get(at);
    if (found) return found as Promise<T>;
    const running: Promise<T> = Promise.resolve().then(compute).finally(() => { if (this.#inFlight.get(at) === running) this.#inFlight.delete(at); });
    this.#inFlight.set(at, running);
    return running;
  }
}

const notRegular = (name: string) => new StoreReadError("invalid_path", `The store file ${name} is not a regular file, such as a folder, pipe, or device, which Prism does not open as a file.`);

// Git's HEAD, gitdir, commondir, and loose ref files hold one line, far below this bound.
const GIT_FILE_BOUND = 4096;

// A small Git file read only when it is a regular file within the bound, opened without following a link or blocking, or null when it is not.
async function readGitFile(target: string): Promise<string | null> {
  const info = await statOf(target);
  if (!info?.isFile() || info.size > BigInt(GIT_FILE_BOUND)) return null;
  let handle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)); }
  catch { return null; }
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > GIT_FILE_BOUND) return null;
    const buffer = Buffer.alloc(GIT_FILE_BOUND + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return bytesRead > GIT_FILE_BOUND ? null : buffer.subarray(0, bytesRead).toString("utf8");
  } catch { return null; } finally { await handle.close().catch(() => {}); }
}

// The Git directory that a gitdir file (prefix "gitdir") or a commondir file (no prefix) names, resolved from from, when it is a folder and no link, or null.
async function gitDirOf(from: string, file: string, prefix: string | null): Promise<string | null> {
  const text = await readGitFile(file);
  if (text === null) return null;
  const line = text.replace(/\r?\n$/, "");
  if (/[\r\n\0]/.test(line)) return null;
  const named = prefix === null ? line : /^gitdir: (.+)$/.exec(line)?.[1];
  if (!named) return null;
  const dir = path.resolve(from, named);
  return (await statOf(dir))?.isDirectory() ? dir : null;
}

// A file opened without following a link or blocking on a special file, its size checked from the opened file before any byte is read.
async function readFile(target: string, name: string, max: number, hash: boolean): Promise<Kept | null> {
  let handle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)); }
  catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
    if (error.code === "ELOOP") throw new StoreReadError("invalid_path", `The store file ${name} is a symbolic link, which Prism does not follow.`);
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw notRegular(name);
    const stamp = stampOf(info);
    if (info.size <= max) {
      const bytes = await handle.readFile();
      return { bytes, size: bytes.length, version: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, stamp };
    }
    if (!hash) return { bytes: null, size: info.size, version: null, stamp };
    const digest = createHash("sha256");
    const chunk = Buffer.alloc(HASH_CHUNK);
    let size = 0;
    for (let read; (read = (await handle.read(chunk, 0, HASH_CHUNK, null)).bytesRead) > 0;) { digest.update(chunk.subarray(0, read)); size += read; }
    return { bytes: null, size, version: `sha256:${digest.digest("hex")}`, stamp };
  } finally { await handle.close(); }
}

// Replaces the write token of the store at base and answers the stamp of the token written, or null when it could not; it never fails.
// It is written synchronously, so a process that ends right after a write has left its token.
function replaceWriteToken(base: string): string | null {
  const token = writeTokenFile(base);
  const temporary = `${token}.${PROCESS}.${randomBytes(4).toString("hex")}`;
  try {
    mkdirSync(path.dirname(token), { recursive: true });
    writeFileSync(temporary, `${randomBytes(16).toString("hex")}\n`);
    const written = bigStamp(lstatSync(temporary, { bigint: true }));
    renameSync(temporary, token);
    return written;
  } catch {
    try { rmSync(temporary, { force: true }); } catch {}
    return null;
  }
}

const layers = new Map<string, Layer>();

/** The store read layer of the store whose folder is base, made at its first use and kept in memory only, so a newly started server reads every store file from disk. */
export function storeReads(base: string): StoreReads {
  const key = path.resolve(base);
  let layer = layers.get(key);
  if (!layer) layers.set(key, layer = new Layer(key));
  return layer;
}

/** Every store read layer of this process. */
export const storeLayers = (): StoreReads[] => [...layers.values()];

/** The layer of the store that holds an absolute path, with the path's store-relative name, or null for a path in no known store, Git's data, or the sync's state. */
export function storeFileOf(target: string): { layer: StoreReads; relative: string } | null {
  const resolved = path.resolve(target);
  let found: Layer | null = null;
  for (const layer of layers.values()) {
    if (resolved.startsWith(`${layer.base}${path.sep}`) && (found === null || layer.base.length > found.base.length)) found = layer;
  }
  if (found === null) return null;
  const relative = portable(path.relative(found.base, resolved));
  if (OUTSIDE.some((folder) => relative === folder || relative.startsWith(`${folder}/`))) return null;
  return { layer: found, relative };
}

/**
 * Note that a sync changed the store-relative paths of the store at base between its HEAD before and after, or null when Git could not list them,
 * so the layer reads those files again, or every file of the store, and moves to a new revision.
 */
export function storeSynced(base: string, relatives: string[] | null, heads: { before?: string | null; after?: string | null } = {}): Promise<void> {
  const layer = layers.get(path.resolve(base));
  // The sync replaces the write token too, so another process sees it even where it cannot see the store's HEAD move.
  if (!layer) { replaceWriteToken(base); return Promise.resolve(); }
  return layer.synced(relatives, heads.before, heads.after);
}

/** The layer of a store whose folder is base when one is known, or null, so a check of a folder elsewhere makes none. */
export const knownStoreReads = (base: string): StoreReads | null => layers.get(path.resolve(base)) ?? null;

/** Note absolute paths that a write made outside the layer changed, or tried to change, in whichever known store holds each, so those stores move to a new revision. */
export function storePathsWritten(targets: string[]) {
  for (const target of targets) {
    const found = storeFileOf(target);
    if (found) found.layer.changed([found.relative]);
  }
}

// An atomic write of any module to a file in a known store moves that store to a new revision, so no derived value of the state before it is answered.
observeAtomicWrites((target: string) => storePathsWritten([target]));
