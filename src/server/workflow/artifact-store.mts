import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { open, lstat, readFile, realpath, rm, rename, utimes } from "node:fs/promises";
import path from "node:path";
import { recordOwnWrite, withOwnWriteLock } from "./own-writes.mjs";
import { parseStoreJson } from "./store-json.mjs";

const LOCK_TIMEOUT_MS = 5000;
const LOCK_STALE_MS = 30000;
// A reclaimer holds its reclaim lock only while it reads and removes one file, so an older reclaim lock belongs to a reclaimer that died.
const RECLAIM_STALE_MS = 10000;
const artifactLocks = new Map<string, Promise<unknown>>();

/** Builds the error a lock failure throws, so each store reports it in its own error type. */
export type MakeError = (code: string, message: string) => Error;
export interface FileLockOptions {
  timeoutMs?: number;
  staleMs?: number;
  renew?: boolean;
  abandonWhenUnrenewed?: boolean;
  closeHandle?: boolean;
  heartbeatMs?: number;
  onRenew?: (held: boolean) => void;
  // A caller that yields gives up at once to a live holder that wrote its token and keeps the lock fresh, instead of waiting until the timeout for it to let go.
  yieldToHolder?: boolean;
  // A reentrant caller that already holds the lock in its own call chain runs its action under that hold; any other caller waits for the lock as usual.
  reentrant?: boolean;
}

// The file locks that each call chain holds, by the real path of the lock file; a hold is marked released when its lock goes, so work that outlives the hold, such as a timer it set, holds nothing.
const heldFileLocks = new AsyncLocalStorage<{ lockPath: string; released: boolean }[]>();
async function lockKey(artifactPath: string) {
  const lockPath = path.resolve(`${artifactPath}.lock`);
  return path.join(await realpath(path.dirname(lockPath)).catch(() => path.dirname(lockPath)), path.basename(lockPath));
}

/** Whether the calling chain holds the write lock of artifactPath. */
export async function fileLockHeldHere(artifactPath: string) {
  const held = heldFileLocks.getStore();
  if (!held?.some((hold) => !hold.released)) return false;
  const key = await lockKey(artifactPath);
  return held.some((hold) => hold.lockPath === key && !hold.released);
}

function defaultError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

async function wait(milliseconds: number) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// Removes an abandoned lock under a reclaim lock and reports whether it ran.
// Without it, two starters that both judged one lock abandoned could each remove it, and the later removal would take away the lock the earlier one had just created.
async function removeAbandonedLock(lockPath: string, token: unknown) {
  const reclaimPath = `${lockPath}.reclaim`;
  try {
    await (await open(reclaimPath, "wx", 0o600)).close();
  } catch (caught) {
    if (caught.code !== "EEXIST") throw caught;
    const info = await lstat(reclaimPath).catch(() => null);
    if (info && Date.now() - info.mtimeMs > RECLAIM_STALE_MS) await rm(reclaimPath, { force: true });
    return false;
  }
  try {
    // Only the judged owner's file is removed, since another starter may have reclaimed the lock since it was read.
    const current = await readFile(lockPath, "utf8").then(parseStoreJson).catch(() => ({}));
    if (current.token === token) await rm(lockPath, { force: true });
  } finally {
    await rm(reclaimPath, { force: true });
  }
  return true;
}

async function acquireFileLock(artifactPath: string, makeError: MakeError, options: FileLockOptions) {
  const lockPath = `${artifactPath}.lock`;
  const deadline = Date.now() + (options.timeoutMs ?? LOCK_TIMEOUT_MS);
  // The first attempt always runs, so a short timeout such as the sync lock's one millisecond never times out untried, and so does the attempt after an abandoned lock is removed.
  for (let first = true; first || Date.now() < deadline;) {
    first = false;
    try {
      const handle = await open(lockPath, "wx", 0o600);
      const token = randomBytes(16).toString("hex");
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, token, renewable: options.renew === true, at: new Date().toISOString() }));
      } finally {
        // The lock is the file and its token, never an open handle: Windows refuses to rename a folder while a file in it is open, as a store sync does when another machine changed the folder's letter case.
        await handle.close();
      }
      return { lockPath, token };
    } catch (caught) {
      if (caught.code !== "EEXIST") {
        // Windows keeps a lock file that its holder just removed until every reader of it closes it, and refuses to create it again meanwhile with EPERM,
        // so on Windows that refusal waits like a held lock until the deadline, and past it ends as a held lock does, which a caller that tries once, as a store sync does, takes as busy.
        if (process.platform === "win32" && (caught.code === "EPERM" || caught.code === "EACCES")) {
          if (Date.now() >= deadline) break;
          await wait(25);
          continue;
        }
        throw caught;
      }
      try {
        const lockInfo = await lstat(lockPath);
        if (lockInfo.isSymbolicLink() || !lockInfo.isFile()) throw makeError("invalid_path", "The artifact lock must be a regular file.");
        let live = false;
        const owner = await readFile(lockPath, "utf8").then(parseStoreJson).catch(() => ({}));
        if (options.renew) {
          if (Number.isSafeInteger(owner.pid) && owner.pid > 0) {
            try { process.kill(owner.pid, 0); live = true; }
            catch (error) { live = error.code !== "ESRCH"; }
          }
        }
        // A dead owner is conclusive, but a live pid is not: after a reboot it can belong to an unrelated process.
        const old = Date.now() - lockInfo.mtimeMs > (options.staleMs ?? LOCK_STALE_MS);
        // A lock still being written has no token yet, so only its age can abandon it.
        if (options.abandonWhenUnrenewed ? (typeof owner.token === "string" && !live) || old : !live && old) {
          if (await removeAbandonedLock(lockPath, owner.token)) {
            first = true;
            continue;
          }
        }
        if (options.yieldToHolder && typeof owner.token === "string" && live && !old) break;
      } catch (lockError) {
        if (lockError.code !== "ENOENT") {
          throw lockError;
        }
      }
      await wait(25);
    }
  }
  throw makeError("lock_timeout", "The artifact file is locked by another writer.");
}

export async function withFileLock<T>(artifactPath: string, action: () => T | Promise<T>, makeError: MakeError = defaultError, options: FileLockOptions = {}): Promise<T> {
  // A reentrant caller, such as a write whose caller already holds the file's lock, runs under the hold of its own call chain.
  if (options.reentrant && await fileLockHeldHere(artifactPath)) return action();
  const lock = await acquireFileLock(artifactPath, makeError, options);
  const hold = { lockPath: await lockKey(artifactPath), released: false };
  // A lock never keeps its file open, and a lock whose action moves the folder that holds it is never renewed there, since the folder moves away from the lock's path.
  const heartbeat = options.renew && !options.closeHandle ? setInterval(async () => {
    const owner = await readFile(lock.lockPath, "utf8").then(parseStoreJson).catch(() => null);
    const now = new Date();
    if (owner?.token === lock.token) await utimes(lock.lockPath, now, now).catch(() => {});
    options.onRenew?.(owner?.token === lock.token);
  }, options.heartbeatMs ?? 5000) : null;
  heartbeat?.unref();
  try {
    return await heldFileLocks.run([...(heldFileLocks.getStore() ?? []).filter((held) => !held.released), hold], action);
  } finally {
    hold.released = true;
    clearInterval(heartbeat as NodeJS.Timeout | undefined);
    const owner = await readFile(lock.lockPath, "utf8").then(parseStoreJson).catch(() => null);
    if (owner?.token === lock.token) await rm(lock.lockPath, { force: true }).catch(() => {});
  }
}

export async function withArtifactLock<T>(artifactPath: string, action: () => T | Promise<T>): Promise<T> {
  const previous = artifactLocks.get(artifactPath) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  artifactLocks.set(artifactPath, current);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (artifactLocks.get(artifactPath) === current) {
      artifactLocks.delete(artifactPath);
    }
  }
}

// Windows refuses to rename a file or folder while another process holds it, as another reader, Git that has just exited, or a virus scanner reading new files does,
// so there a rename is retried for a few seconds while the refusal says the path is in use.
// A caller whose rename must not replace a file that appears meanwhile passes stopRetry, which is asked after each wait and ends the retries with the refusal when it answers true.
export interface RenameWhenFreeOptions { renameFile?: (from: string, to: string) => Promise<void>; stopRetry?: () => Promise<boolean> }

export async function renameWhenFree(from: string, to: string, { renameFile = rename, stopRetry }: RenameWhenFreeOptions = {}): Promise<void> {
  for (let delay = 10; ; delay *= 2) {
    try { return await renameFile(from, to); }
    catch (error) {
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error.code) || delay > 2560) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (await stopRetry?.()) throw error;
    }
  }
}

// Observers of every atomic write, such as the store read layer, which moves a store to a new revision when one of its files is replaced.
const atomicWriteObservers = new Set<(target: string) => void>();

/** Calls observer with the path of each file that writeAtomically replaced or tried to replace, and returns a function that stops it. */
export function observeAtomicWrites(observer: (target: string) => void) {
  atomicWriteObservers.add(observer);
  return () => { atomicWriteObservers.delete(observer); };
}

export interface AtomicWriteOptions { renameFile?: (from: string, to: string) => Promise<void>; mode?: number; beforeTemporary?: (path: string) => Promise<void>; afterTemporary?: (path: string) => Promise<void> }

// A file that a record store shares is written under its write lock, from its own-write record until the write lands, so a sync that reads the record and then takes the lock finds the write on disk.
export async function writeAtomically(artifactPath: string, contents: string | Uint8Array, options: AtomicWriteOptions = {}) {
  return withOwnWriteLock(artifactPath, () => writeAtomicallyNow(artifactPath, contents, options));
}

async function writeAtomicallyNow(artifactPath: string, contents: string | Uint8Array, { renameFile = renameWhenFree, mode: requestedMode, beforeTemporary, afterTemporary }: AtomicWriteOptions) {
  let mode = requestedMode ?? 0o644;
  try {
    const info = await lstat(artifactPath);
    if (info.isSymbolicLink() || !info.isFile()) throw defaultError("invalid_path", "The artifact must be a regular file.");
    mode = requestedMode ?? (info.mode & 0o777);
  } catch (caught) {
    if (caught.code !== "ENOENT") {
      throw caught;
    }
  }
  const temporaryPath = path.join(path.dirname(artifactPath), `.${path.basename(artifactPath)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  // A file that a record store shares is recorded as this machine's own write before it changes, so the store's sync commits it.
  await recordOwnWrite(artifactPath, contents);
  await beforeTemporary?.(temporaryPath);
  let committed = false;
  try {
    const handle = await open(temporaryPath, "wx", mode);
    try {
      await handle.writeFile(contents, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try { await renameFile(temporaryPath, artifactPath); }
    finally {
      // A rename that failed may still have replaced the file, as a retried rename can, so observers hear of every attempt.
      for (const observer of atomicWriteObservers) {
        try { observer(artifactPath); } catch {}
      }
    }
    committed = true;
  } finally {
    try {
      await rm(temporaryPath, { force: true });
      await afterTemporary?.(temporaryPath);
    } catch (error) {
      // Publication is the commit point. Cleanup cannot turn a committed write into a rollback request.
      if (!committed) throw error;
    }
  }
}
