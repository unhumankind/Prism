import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, readFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import type { Stats } from "node:fs";
import path from "node:path";
import type { Scope } from "./artifact-paths.mjs";
import { ARTIFACT_STATUS, artifactLocation, scopeFolder, STATUS_RECORD_NAME, wellFormedName } from "./artifact-paths.mjs";
import { hasStatus, parseRecord } from "./artifact-status.mjs";
import { storeReads } from "./store-reads.mjs";

// Listings of a store's artifacts answer from an index of every scope's files, so a store of tens of thousands of artifacts lists within a second.
// The index lives in this process for each store and holds for the store read layer's current revision, which moves when this or another Prism process on this machine
// wrote in the store or synced it, so a listing over an unchanged store looks at no store folder or file.
// A file added or removed by hand shows after the next sync that changes it or a restart, as every other read of the store shows it.
// A refresh reads only the files whose size, times, or inode changed since the last one.
const KINDS = ["requirements", "adrs", "plans", "glossary", "roadmap"];
const HASH_CHUNK = 1024 * 1024;
// Changed files are read a few at a time, so a refresh of many new files never runs out of file handles.
const READS_AT_ONCE = 32;

/** A store as a listing sees it: the folder that holds its artifacts, and the store folder itself. */
export interface SeenStore { base: string; store: { base: string } }
/** One listed artifact of an index. */
export interface IndexEntry { location: string; scope: Scope; kind: string; rest: string | null; stamp: string; version: string | null; bytes: number; status: string | null }
interface ArtifactIndex { revision: string; builtAt: number; files: Map<string, IndexEntry>; statuses: Map<string, { stamp: string; status: string | undefined }>; list: IndexEntry[] }
interface Found { location: string; rest: string | null; info: Stats }

// Each index is kept by its store and the labels of the scopes it holds, so checkouts that read different scope sets of one store keep one index each.
const indexes = new Map<string, ArtifactIndex>();
const refreshes = new Map<string, Promise<ArtifactIndex>>();
// The revision that each refresh in flight reads at, so a listing after a later change never takes a refresh that began before it.
const refreshing = new Map<string, string>();
const fileStamp = (info: Stats) => `${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino}`;

/**
 * Note that a store's artifacts changed, so the next listing in any process on this machine refreshes its index first:
 * the store read layer moves to a new revision and replaces the store's write token, which every process's layer checks. It never fails.
 */
export async function markArtifactIndexStale(storeBase: string) {
  storeReads(storeBase).changed([]);
}

/**
 * The artifacts of the given scopes of a seen store as { indexedAt, entries }, refreshed first when it is stale:
 * each entry is { location, scope, kind, rest, version, bytes, status }, with status the recorded status of a requirement or ADR and null for every other kind.
 * Links, special files, and names that break the artifact name form are left out, as listings leave them out.
 */
export async function artifactIndex(seen: SeenStore, scopes: Scope[]): Promise<{ indexedAt: string; entries: IndexEntry[] }> {
  const storeBase = seen.store.base;
  const key = [storeBase, ...scopes.map((scope: Scope) => scope.label)].join("\0");
  const revision = await storeReads(storeBase).current();
  let index = indexes.get(key);
  const fresh = index?.list && index.revision === revision;
  if (!fresh) {
    // Listings that find the index stale while a refresh runs wait for that refresh rather than start their own.
    let pending = refreshes.get(key);
    if (pending && refreshing.get(key) !== revision) pending = undefined;
    if (!pending) {
      refreshing.set(key, revision);
      const started: Promise<ArtifactIndex> = refresh(seen, scopes, index, { revision, key }).finally(() => { if (refreshes.get(key) === started) refreshes.delete(key); });
      pending = started;
      refreshes.set(key, pending);
    }
    index = await pending;
  }
  return { indexedAt: new Date(index!.builtAt).toISOString(), entries: index!.list };
}

async function refresh(seen: SeenStore, scopes: Scope[], previous: ArtifactIndex | undefined, { revision, key }: { revision: string; key: string }): Promise<ArtifactIndex> {
  const builtAt = Date.now();
  const files = previous?.files ?? new Map();
  const statuses = previous?.statuses ?? new Map();
  const next = new Map<string, IndexEntry>();
  const nextStatuses = new Map<string, { stamp: string; status: string | undefined }>();
  const reads = limiter(READS_AT_ONCE);
  const jobs: Promise<unknown>[] = [];
  for (const scope of scopes) {
    for (const kind of KINDS) {
      if (kind === "roadmap" && scope.kind !== "workspace") continue;
      const location = artifactLocation(scope, { kind, rest: kind === "glossary" || kind === "roadmap" ? null : "" });
      const folder = kind === "glossary" || kind === "roadmap" ? null : location;
      const found: Found[] = [];
      // A file system that ignores letter case opens a stored Requirements folder for requirements, so only a kind folder or file whose name matches exactly is read.
      if (!(await exactName(seen.base, location))) continue;
      if (folder === null) {
        const info = await lstat(path.join(seen.base, ...location.split("/"))).catch(() => null);
        if (info?.isFile()) found.push({ location, rest: null, info });
      } else await walk(path.join(seen.base, ...folder.split("/")), folder, "", found, null);
      for (const file of found) {
        const stamp = fileStamp(file.info);
        const held = files.get(file.location);
        const entry: IndexEntry = { location: file.location, scope, kind, rest: file.rest, stamp, version: held?.stamp === stamp ? held.version : null, bytes: file.info.size, status: null };
        next.set(file.location, entry);
        if (entry.version === null) jobs.push(reads(async () => { entry.version = await versionOf(path.join(seen.base, ...file.location.split("/"))); }));
      }
      if (hasStatus(kind)) {
        const records: Found[] = [];
        await walk(path.join(seen.store.base, ARTIFACT_STATUS, ...location.split("/")), location, "", records, STATUS_RECORD_NAME);
        for (const record of records) {
          const at = record.location.slice(0, -(STATUS_RECORD_NAME.length + 1));
          const stamp = fileStamp(record.info);
          const held = statuses.get(at);
          const status: { stamp: string; status: string | undefined } = { stamp, status: held?.stamp === stamp ? held.status : undefined };
          nextStatuses.set(at, status);
          if (status.status === undefined) jobs.push(reads(async () => { status.status = parseRecord(kind, await readFile(path.join(seen.store.base, ARTIFACT_STATUS, ...record.location.split("/"))).catch(() => null)).status; }));
        }
      }
    }
  }
  await Promise.all(jobs);
  const list: IndexEntry[] = [];
  for (const entry of next.values()) {
    if (entry.version === null) continue;
    if (hasStatus(entry.kind)) entry.status = nextStatuses.get(entry.location)?.status ?? parseRecord(entry.kind, null).status;
    list.push(entry);
  }
  const index: ArtifactIndex = { revision, builtAt, files: next, statuses: nextStatuses, list };
  // A refresh that a later one replaced keeps nothing, so the index never goes back to an older state.
  if (refreshing.get(key) === revision) indexes.set(key, index);
  return index;
}

// Whether the last name of a location below a folder is the exact name of an entry of the folder above it.
async function exactName(base: string, location: string) {
  const names = location.split("/");
  const parent = path.join(base, ...names.slice(0, -1));
  try { return (await readdir(parent)).includes(names.at(-1)!); }
  catch { return false; }
}

// Every regular file below a folder whose names follow the artifact name form, as { location, rest, info }, without following a link; with only, just the files of that name.
async function walk(directory: string, location: string, prefix: string, found: Found[], only: string | null = null): Promise<void> {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch { return; }
  await Promise.all(entries.map(async (entry) => {
    if (!wellFormedName(entry.name)) return;
    const rest = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(target, location, rest, found, only);
    if (!entry.isFile() || (only !== null && entry.name !== only)) return;
    const info = await lstat(target).catch(() => null);
    if (info?.isFile()) found.push({ location: `${location}/${rest}`, rest, info });
  }));
}

// The version of a stored file, sha256 of its bytes read in chunks without following a link or blocking on a special file, or null when it is gone or no regular file.
async function versionOf(target: string) {
  let handle: FileHandle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)); }
  catch { return null; }
  try {
    if (!(await handle.stat()).isFile()) return null;
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(HASH_CHUNK);
    for (let read; (read = (await handle.read(chunk, 0, HASH_CHUNK, null)).bytesRead) > 0;) hash.update(chunk.subarray(0, read));
    return `sha256:${hash.digest("hex")}`;
  } catch { return null; }
  finally { await handle.close(); }
}

function limiter(count: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  const next = () => { if (active < count && waiting.length) { active += 1; waiting.shift()!(); } };
  return (job: () => Promise<unknown>) => new Promise((resolve, reject) => {
    waiting.push(() => job().then(resolve, reject).finally(() => { active -= 1; next(); }));
    next();
  });
}
