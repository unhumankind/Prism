import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileLockHeldHere, withFileLock } from "./artifact-store.mjs";
import { parseStoreJson } from "./store-json.mjs";

// Before Prism writes, removes, or renames a file that a record store shares, it writes a record of that write in the store's sync folder,
// so a sync commits, as this machine's change, only a difference between the disk and the branch that such a record explains, and sets every other one aside.
// Every writer holds the file's write lock from its record until its write or removal lands, so whoever reads a record and then takes that lock finds the write on disk,
// and an entry whose state neither the branch nor the disk then holds was replaced by a later change and goes.
export const OWN_WRITES = ".prism-sync/own-writes";
export const OWN_WRITES_SCHEMA = 1;
const HASH = /^[0-9a-f]{64}$/;
// The most bytes a record file holds, which a record that Prism writes never reaches, since it splits its entries into records of at most OWN_WRITES_RECORD_BYTES.
export const OWN_WRITES_FILE_MAX = 1024 * 1024;
const OWN_WRITES_RECORD_BYTES = 256 * 1024;
// The record files a store's folder holds before a write compacts the older ones. After a compaction, the next one waits for as many new records as the entries it kept, and at least this many,
// so a long run of writes that no sync commits yet, such as a move of a thousand files, checks each kept entry a bounded number of times rather than once for every few dozen writes.
const OWN_WRITES_COMPACT_AT = 64;
const compactAt = new Map<string, number>();
// The entries that the latest compaction of each store's records kept, by the store's real path.
const keptByCompaction = new Map<string, number>();

// The stores whose shared files this process writes, by their real path, which the record store registers as it resolves each one.
const stores = new Set<string>();
// A sync writes the branch's or the upstream's files to disk, which are no change of this machine's, so a sync runs without recording.
const unrecorded = new AsyncLocalStorage<boolean>();

let sharing: Promise<(file: string) => boolean> | null = null;
// The record store module, which owns the store's layout, imports this one through the atomic writer, so it loads when a record first needs that layout.
const sharedPath = () => sharing ??= import("./record-store.mjs").then(({ INERT_FILES, isStoreFile }) => (file: string) => isStoreFile(file) || INERT_FILES.has(file));

/** Record the writes of Prism to the shared files of the store whose folder is base. */
export function registerOwnWriteStore(base: string) {
  if (typeof base === "string" && path.isAbsolute(base)) stores.add(path.resolve(base));
}

/** Run action without recording its writes, as a sync does when it writes the branch's version of a file. */
export function withoutOwnWrites<T>(action: () => T): T {
  return unrecorded.run(true, action);
}

/** Run action with its writes recorded again, as a caller's step inside a sync, such as a test's hook, is. */
export function withOwnWrites<T>(action: () => T): T {
  return unrecorded.run(false, action);
}

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes).digest("hex");

/** The SHA-256 of a file's bytes, read as a stream so a large file never enters memory, or null for a path that holds no regular file. */
export async function fileSha256(target: string) {
  const info = await lstat(target).catch(() => null);
  if (!info?.isFile()) return null;
  return new Promise<string | null>((resolve) => {
    const hash = createHash("sha256");
    createReadStream(target).on("data", (chunk) => hash.update(chunk)).on("error", () => resolve(null)).on("end", () => resolve(hash.digest("hex")));
  });
}

// The registered store that holds target, and target's store-relative path, or null for a path in no registered store or one that no store shares.
async function placeOf(target: string) {
  if (!stores.size || unrecorded.getStore() === true) return null;
  const resolved = path.resolve(target);
  for (const base of stores) {
    const relative = path.relative(base, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) continue;
    const file = relative.split(path.sep).join("/");
    if (!(await sharedPath())(file)) return null;
    return { base, file };
  }
  return null;
}

/**
 * Write one record of own writes in the store at base: files lists { path, sha256 }, with sha256 null for a removal; entries past OWN_WRITES_RECORD_BYTES go into further records,
 * so no record reaches the bound a sync reads; at, a time in milliseconds, names them in place of the current time. Returns the store-relative path of the first record, or null when files is empty.
 */
export async function writeOwnWriteRecord(base: string, files: { path: string; sha256: string | null }[], at = Date.now()): Promise<string | null> {
  if (!files.length) return null;
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  await mkdir(folder, { recursive: true });
  const chunks: { path: string; sha256: string | null }[][] = [[]];
  let size = 0;
  for (const entry of files) {
    const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (chunks.at(-1)!.length && size + bytes > OWN_WRITES_RECORD_BYTES) { chunks.push([]); size = 0; }
    chunks.at(-1)!.push(entry);
    size += bytes;
  }
  let first: string | null = null;
  for (const chunk of chunks) {
    const name = `${new Date(at).toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}.json`;
    await placeRecord(folder, name, chunk);
    first ??= `${OWN_WRITES}/${name}`;
  }
  return first;
}

// Write a record's entries under name in folder, first under a name that does not end in .json, then renamed into place, which replaces a record of that name.
async function placeRecord(folder: string, name: string, files: { path: string; sha256: string | null }[]) {
  const temporary = path.join(folder, `.${name}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify({ schemaVersion: OWN_WRITES_SCHEMA, files })}\n`, { flag: "wx" });
    await rename(temporary, path.join(folder, name));
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

// Compact the store's records once its folder holds more than its bound, through the sync module, which holds the store's sync lock for it and skips it while a sync runs.
// A writer compacts after its write lands and its lock goes, so the compaction finds that write on disk.
async function boundOwnWrites(base: string) {
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  const count = (await readdir(folder).catch(() => [] as string[])).filter((name) => name.endsWith(".json") && !name.startsWith(".")).length;
  const key = path.resolve(base);
  if (count <= (compactAt.get(key) ?? OWN_WRITES_COMPACT_AT)) return;
  const left = await import("./record-store-sync.mjs").then(({ compactOwnWriteRecords }) => compactOwnWriteRecords(base)).catch(() => null);
  if (typeof left === "number") compactAt.set(key, Math.max(OWN_WRITES_COMPACT_AT, left * 2, left + (keptByCompaction.get(key) ?? 0)));
}

/**
 * Run action, which writes or removes target, under target's write lock when target is a file that a registered store shares and this is no sync's write,
 * so the lock covers the write's record and the write itself; a caller that already holds that lock keeps it. The store's records are then compacted once they are too many.
 */
export async function withOwnWriteLock<T>(target: string, action: () => Promise<T>): Promise<T> {
  const place = await placeOf(target);
  if (!place) return action();
  const result = await withFileLock(target, action, undefined, { reentrant: true });
  await boundOwnWrites(place.base);
  return result;
}

/** Record, before Prism writes contents at target, that the write is this machine's own when target is a file that a registered store shares; the caller holds target's write lock. */
export async function recordOwnWrite(target: string, contents: string | Uint8Array | null) {
  const place = await placeOf(target);
  if (place) await writeOwnWriteRecord(place.base, [{ path: place.file, sha256: contents === null ? null : sha256(contents) }]);
}

/**
 * Remove target, a file or a folder: each shared file at or below it is removed under its write lock after a record of its removal, and then the rest of target goes.
 */
export async function removeOwnFiles(target: string, options: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number } = { force: true }) {
  if (stores.size && unrecorded.getStore() !== true) {
    const found: string[] = [];
    const visit = async (current: string) => {
      const info = await lstat(current).catch(() => null);
      if (!info) return;
      if (info.isDirectory()) {
        for (const name of await readdir(current).catch(() => [])) await visit(path.join(current, name));
        return;
      }
      found.push(current);
    };
    await visit(target);
    const bases = new Set<string>();
    for (const file of found) {
      const place = await placeOf(file);
      if (!place) continue;
      bases.add(place.base);
      await withFileLock(file, async () => {
        await writeOwnWriteRecord(place.base, [{ path: place.file, sha256: null }]);
        await rm(file, { force: true });
      }, undefined, { reentrant: true });
    }
    for (const base of bases) await boundOwnWrites(base);
    // A shared file that was target itself is gone already, and a removal that does not force would refuse it.
    if (found.length === 1 && found[0] === target && !(await lstat(target).catch(() => null))) return;
  }
  await rm(target, options);
}

/**
 * The records of own writes in the store at base: names, the record files read, store-relative; records, each one read as { name, files, at }, at its write time in milliseconds;
 * explains, Map(path, Set of sha256 or null); and unreadable, the store-relative paths of record files whose name ends in .json and that are no record of schema version 1,
 * also one that is no regular file, such as a link or a pipe, or that holds more than OWN_WRITES_FILE_MAX bytes, which is never read. Other names are ignored.
 */
export async function readOwnWrites(base: string) {
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  const names = (await readdir(folder).catch(() => [] as string[])).filter((name) => name.endsWith(".json") && !name.startsWith(".")).sort();
  const explains = new Map<string, Set<string | null>>();
  const read: string[] = [];
  const records: { name: string; files: { path: string; sha256: string | null }[]; at: number }[] = [];
  const unreadable: string[] = [];
  for (const name of names) {
    const relative = `${OWN_WRITES}/${name}`;
    const bytes = await recordBytes(path.join(folder, name));
    if (bytes === "gone") continue;
    let value: any = null;
    try { value = bytes === null ? null : parseStoreJson(bytes.text); }
    catch { value = null; }
    const files = value !== null && typeof value === "object" && !Array.isArray(value) && value.schemaVersion === OWN_WRITES_SCHEMA && Array.isArray(value.files) ? value.files : null;
    const valid = files !== null && files.every((entry: any) => entry !== null && typeof entry === "object" && typeof entry.path === "string" && entry.path.length > 0 && (entry.sha256 === null || (typeof entry.sha256 === "string" && HASH.test(entry.sha256))));
    if (!valid || bytes === null) { unreadable.push(relative); continue; }
    read.push(relative);
    records.push({ name: relative, files: files.map((entry: any) => ({ path: entry.path, sha256: entry.sha256 })), at: stampTime(name) ?? bytes.mtime });
    for (const entry of files) explains.set(entry.path, new Set([...(explains.get(entry.path) ?? []), entry.sha256]));
  }
  return { names: read, records, explains, unreadable };
}

// A record file's text and modification time, read without following a link and without waiting on a pipe, or null for one that is no regular file or holds more than max bytes,
// and "gone" for one removed since the folder was listed. Where the platform has no O_NOFOLLOW, a check of the entry before the open stands in for it.
export async function recordBytes(target: string, max = OWN_WRITES_FILE_MAX): Promise<{ text: string; mtime: number } | null | "gone"> {
  const gone = (error: any) => ["ENOENT", "ENOTDIR"].includes(error?.code);
  if (!constants.O_NOFOLLOW) {
    const info = await lstat(target).catch((error) => gone(error) ? "gone" as const : null);
    if (info === "gone") return "gone";
    if (!info?.isFile()) return null;
  }
  let handle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)); }
  catch (error) { return gone(error) ? "gone" : null; }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > max) return null;
    // One byte more than the size, so a file that grew after the check is refused rather than read past the bound.
    const buffer = Buffer.alloc(info.size + 1);
    let filled = 0;
    for (let count; filled < buffer.length && (count = (await handle.read(buffer, filled, buffer.length - filled, filled)).bytesRead) > 0;) filled += count;
    return filled > info.size ? null : { text: buffer.subarray(0, filled).toString("utf8"), mtime: info.mtimeMs };
  } catch { return null; }
  finally { await handle.close().catch(() => {}); }
}

// The write time that a record's name holds, <stamp>-<8 hex>.json with stamp YYYY-MM-DDTHH-MM-SS-mmmZ, in milliseconds, or null for another name.
function stampTime(name: string) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-[0-9a-f]{8}\.json$/.exec(name);
  if (!match) return null;
  const time = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);
  return Number.isFinite(time) ? time : null;
}

// Whether the disk holds what an entry records at its path in the store at base: bytes of that SHA-256, or no file for a removal. A path that leaves the store holds nothing it records.
export async function diskHolds(base: string, entry: { path: string; sha256: string | null }) {
  const names = entry.path.split("/");
  if (path.isAbsolute(entry.path) || entry.path.includes("\\") || names.some((name) => !name || name === "." || name === "..")) return false;
  const target = path.join(base, ...names);
  if (entry.sha256 === null) return (await lstat(target).catch((error) => ["ENOENT", "ENOTDIR"].includes(error.code) ? "gone" : null)) === "gone";
  return await fileSha256(target) === entry.sha256;
}

/**
 * Whether an entry's write may still be needed, checked under its file's write lock, which every writer holds from its record until its write lands:
 * true while the disk holds the entry's state, as a file that a commit withheld or a write that reached the disk after a sync read the files does,
 * and while the lock stays busy for timeoutMs or this call chain holds it, since the write may then still be on its way; false once the disk holds another state,
 * since a later change replaced that write. A path that leaves the store holds nothing an entry records.
 */
export async function ownWriteNeeded(base: string, entry: { path: string; sha256: string | null }, timeoutMs: number) {
  const names = entry.path.split("/");
  if (path.isAbsolute(entry.path) || entry.path.includes("\\") || names.some((name) => !name || name === "." || name === "..")) return false;
  const target = path.join(base, ...names);
  const folder = await lstat(path.dirname(target)).catch(() => null);
  // A lock needs the file's folder; where that is gone, so is the file, and no writer can hold its lock.
  if (!folder?.isDirectory()) return diskHolds(base, entry);
  if (await fileLockHeldHere(target)) return true;
  return withFileLock(target, () => diskHolds(base, entry), undefined, { timeoutMs }).catch((error: any) => error.code === "lock_timeout" || diskHolds(base, entry));
}

/**
 * Settle the records that a sync read, by their store-relative names: an entry stays while consumed says that no commit holds it and holds says that its write may still be needed;
 * a record left with no entry is removed, and one that lost entries is written again under its own name. A record written since the read is never touched.
 */
export async function settleOwnWriteRecords(base: string, records: { name: string; files: { path: string; sha256: string | null }[] }[], consumed: (entry: { path: string; sha256: string | null }) => Promise<boolean> | boolean, holds: (entry: { path: string; sha256: string | null }) => Promise<boolean> | boolean = (entry) => diskHolds(base, entry)) {
  for (const record of records) {
    const kept = [];
    for (const entry of record.files) if (!(await consumed(entry)) && await holds(entry)) kept.push(entry);
    const target = path.join(base, ...record.name.split("/"));
    if (!kept.length) await rm(target, { force: true }).catch(() => {});
    else if (kept.length < record.files.length) await placeRecord(path.dirname(target), path.basename(target), kept).catch(() => {});
  }
}

/**
 * Compact the records in the store at base into as few records as their entries need, each entry once, keeping an entry only while its write may still be needed,
 * which its file's write lock settles without waiting for it. Unreadable records stay as they are. The caller holds the store's sync lock.
 * Returns the number of record files the folder holds after it.
 */
export async function compactOwnWrites(base: string) {
  const read = await readOwnWrites(base);
  const kept = new Map<string, { path: string; sha256: string | null }>();
  for (const record of read.records) {
    for (const entry of record.files) {
      const key = `${entry.path}\0${entry.sha256}`;
      if (!kept.has(key) && await ownWriteNeeded(base, entry, 1)) kept.set(key, entry);
    }
  }
  keptByCompaction.set(path.resolve(base), kept.size);
  // The compacted records are in place before the records they replace go, so a reader of the folder finds every entry in one or the other.
  if (read.records.length > 1 || (read.records.length === 1 && kept.size < read.records[0].files.length)) {
    await withoutOwnWrites(() => writeOwnWriteRecord(base, [...kept.values()]));
    await removeOwnWriteRecords(base, read.names);
  }
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  return (await readdir(folder).catch(() => [] as string[])).filter((name) => name.endsWith(".json") && !name.startsWith(".")).length;
}

/** Remove the record files that a sync read, by their store-relative paths, and leave every one written since. */
export async function removeOwnWriteRecords(base: string, names: Iterable<string>) {
  for (const name of names) await rm(path.join(base, ...name.split("/")), { force: true }).catch(() => {});
}
