// Generated from src/server/workflow/own-writes.mts by scripts/native-build/compile.mjs.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileLockHeldHere, withFileLock } from "./artifact-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
const OWN_WRITES = ".prism-sync/own-writes";
const OWN_WRITES_SCHEMA = 1;
const HASH = /^[0-9a-f]{64}$/;
const OWN_WRITES_FILE_MAX = 1024 * 1024;
const OWN_WRITES_RECORD_BYTES = 256 * 1024;
const OWN_WRITES_COMPACT_AT = 64;
const compactAt = /* @__PURE__ */ new Map();
const keptByCompaction = /* @__PURE__ */ new Map();
const stores = /* @__PURE__ */ new Set();
const unrecorded = new AsyncLocalStorage();
let sharing = null;
const sharedPath = () => sharing ??= import("./record-store.mjs").then(({ INERT_FILES, isStoreFile }) => (file) => isStoreFile(file) || INERT_FILES.has(file));
function registerOwnWriteStore(base) {
  if (typeof base === "string" && path.isAbsolute(base)) stores.add(path.resolve(base));
}
function withoutOwnWrites(action) {
  return unrecorded.run(true, action);
}
function withOwnWrites(action) {
  return unrecorded.run(false, action);
}
const sha256 = (bytes) => createHash("sha256").update(typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes).digest("hex");
async function fileSha256(target) {
  const info = await lstat(target).catch(() => null);
  if (!info?.isFile()) return null;
  return new Promise((resolve) => {
    const hash = createHash("sha256");
    createReadStream(target).on("data", (chunk) => hash.update(chunk)).on("error", () => resolve(null)).on("end", () => resolve(hash.digest("hex")));
  });
}
async function placeOf(target) {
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
async function writeOwnWriteRecord(base, files, at = Date.now()) {
  if (!files.length) return null;
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  await mkdir(folder, { recursive: true });
  const chunks = [[]];
  let size = 0;
  for (const entry of files) {
    const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (chunks.at(-1).length && size + bytes > OWN_WRITES_RECORD_BYTES) {
      chunks.push([]);
      size = 0;
    }
    chunks.at(-1).push(entry);
    size += bytes;
  }
  let first = null;
  for (const chunk of chunks) {
    const name = `${new Date(at).toISOString().replace(/[:.]/g, "-")}-${randomBytes(4).toString("hex")}.json`;
    await placeRecord(folder, name, chunk);
    first ??= `${OWN_WRITES}/${name}`;
  }
  return first;
}
async function placeRecord(folder, name, files) {
  const temporary = path.join(folder, `.${name}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify({ schemaVersion: OWN_WRITES_SCHEMA, files })}
`, { flag: "wx" });
    await rename(temporary, path.join(folder, name));
  } finally {
    await rm(temporary, { force: true }).catch(() => {
    });
  }
}
async function boundOwnWrites(base) {
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  const count = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".json") && !name.startsWith(".")).length;
  const key = path.resolve(base);
  if (count <= (compactAt.get(key) ?? OWN_WRITES_COMPACT_AT)) return;
  const left = await import("./record-store-sync.mjs").then(({ compactOwnWriteRecords }) => compactOwnWriteRecords(base)).catch(() => null);
  if (typeof left === "number") compactAt.set(key, Math.max(OWN_WRITES_COMPACT_AT, left * 2, left + (keptByCompaction.get(key) ?? 0)));
}
async function withOwnWriteLock(target, action) {
  const place = await placeOf(target);
  if (!place) return action();
  const result = await withFileLock(target, action, void 0, { reentrant: true });
  await boundOwnWrites(place.base);
  return result;
}
async function recordOwnWrite(target, contents) {
  const place = await placeOf(target);
  if (place) await writeOwnWriteRecord(place.base, [{ path: place.file, sha256: contents === null ? null : sha256(contents) }]);
}
async function removeOwnFiles(target, options = { force: true }) {
  if (stores.size && unrecorded.getStore() !== true) {
    const found = [];
    const visit = async (current) => {
      const info = await lstat(current).catch(() => null);
      if (!info) return;
      if (info.isDirectory()) {
        for (const name of await readdir(current).catch(() => [])) await visit(path.join(current, name));
        return;
      }
      found.push(current);
    };
    await visit(target);
    const bases = /* @__PURE__ */ new Set();
    for (const file of found) {
      const place = await placeOf(file);
      if (!place) continue;
      bases.add(place.base);
      await withFileLock(file, async () => {
        await writeOwnWriteRecord(place.base, [{ path: place.file, sha256: null }]);
        await rm(file, { force: true });
      }, void 0, { reentrant: true });
    }
    for (const base of bases) await boundOwnWrites(base);
    if (found.length === 1 && found[0] === target && !await lstat(target).catch(() => null)) return;
  }
  await rm(target, options);
}
async function readOwnWrites(base) {
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  const names = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".json") && !name.startsWith(".")).sort();
  const explains = /* @__PURE__ */ new Map();
  const read = [];
  const records = [];
  const unreadable = [];
  for (const name of names) {
    const relative = `${OWN_WRITES}/${name}`;
    const bytes = await recordBytes(path.join(folder, name));
    if (bytes === "gone") continue;
    let value = null;
    try {
      value = bytes === null ? null : parseStoreJson(bytes.text);
    } catch {
      value = null;
    }
    const files = value !== null && typeof value === "object" && !Array.isArray(value) && value.schemaVersion === OWN_WRITES_SCHEMA && Array.isArray(value.files) ? value.files : null;
    const valid = files !== null && files.every((entry) => entry !== null && typeof entry === "object" && typeof entry.path === "string" && entry.path.length > 0 && (entry.sha256 === null || typeof entry.sha256 === "string" && HASH.test(entry.sha256)));
    if (!valid || bytes === null) {
      unreadable.push(relative);
      continue;
    }
    read.push(relative);
    records.push({ name: relative, files: files.map((entry) => ({ path: entry.path, sha256: entry.sha256 })), at: stampTime(name) ?? bytes.mtime });
    for (const entry of files) explains.set(entry.path, /* @__PURE__ */ new Set([...explains.get(entry.path) ?? [], entry.sha256]));
  }
  return { names: read, records, explains, unreadable };
}
async function recordBytes(target, max = OWN_WRITES_FILE_MAX) {
  const gone = (error) => ["ENOENT", "ENOTDIR"].includes(error?.code);
  if (!constants.O_NOFOLLOW) {
    const info = await lstat(target).catch((error) => gone(error) ? "gone" : null);
    if (info === "gone") return "gone";
    if (!info?.isFile()) return null;
  }
  let handle;
  try {
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  } catch (error) {
    return gone(error) ? "gone" : null;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > max) return null;
    const buffer = Buffer.alloc(info.size + 1);
    let filled = 0;
    for (let count; filled < buffer.length && (count = (await handle.read(buffer, filled, buffer.length - filled, filled)).bytesRead) > 0; ) filled += count;
    return filled > info.size ? null : { text: buffer.subarray(0, filled).toString("utf8"), mtime: info.mtimeMs };
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {
    });
  }
}
function stampTime(name) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-[0-9a-f]{8}\.json$/.exec(name);
  if (!match) return null;
  const time = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);
  return Number.isFinite(time) ? time : null;
}
async function diskHolds(base, entry) {
  const names = entry.path.split("/");
  if (path.isAbsolute(entry.path) || entry.path.includes("\\") || names.some((name) => !name || name === "." || name === "..")) return false;
  const target = path.join(base, ...names);
  if (entry.sha256 === null) return await lstat(target).catch((error) => ["ENOENT", "ENOTDIR"].includes(error.code) ? "gone" : null) === "gone";
  return await fileSha256(target) === entry.sha256;
}
async function ownWriteNeeded(base, entry, timeoutMs) {
  const names = entry.path.split("/");
  if (path.isAbsolute(entry.path) || entry.path.includes("\\") || names.some((name) => !name || name === "." || name === "..")) return false;
  const target = path.join(base, ...names);
  const folder = await lstat(path.dirname(target)).catch(() => null);
  if (!folder?.isDirectory()) return diskHolds(base, entry);
  if (await fileLockHeldHere(target)) return true;
  return withFileLock(target, () => diskHolds(base, entry), void 0, { timeoutMs }).catch((error) => error.code === "lock_timeout" || diskHolds(base, entry));
}
async function settleOwnWriteRecords(base, records, consumed, holds = (entry) => diskHolds(base, entry)) {
  for (const record of records) {
    const kept = [];
    for (const entry of record.files) if (!await consumed(entry) && await holds(entry)) kept.push(entry);
    const target = path.join(base, ...record.name.split("/"));
    if (!kept.length) await rm(target, { force: true }).catch(() => {
    });
    else if (kept.length < record.files.length) await placeRecord(path.dirname(target), path.basename(target), kept).catch(() => {
    });
  }
}
async function compactOwnWrites(base) {
  const read = await readOwnWrites(base);
  const kept = /* @__PURE__ */ new Map();
  for (const record of read.records) {
    for (const entry of record.files) {
      const key = `${entry.path}\0${entry.sha256}`;
      if (!kept.has(key) && await ownWriteNeeded(base, entry, 1)) kept.set(key, entry);
    }
  }
  keptByCompaction.set(path.resolve(base), kept.size);
  if (read.records.length > 1 || read.records.length === 1 && kept.size < read.records[0].files.length) {
    await withoutOwnWrites(() => writeOwnWriteRecord(base, [...kept.values()]));
    await removeOwnWriteRecords(base, read.names);
  }
  const folder = path.join(base, ...OWN_WRITES.split("/"));
  return (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".json") && !name.startsWith(".")).length;
}
async function removeOwnWriteRecords(base, names) {
  for (const name of names) await rm(path.join(base, ...name.split("/")), { force: true }).catch(() => {
  });
}
export {
  OWN_WRITES,
  OWN_WRITES_FILE_MAX,
  OWN_WRITES_SCHEMA,
  compactOwnWrites,
  diskHolds,
  fileSha256,
  ownWriteNeeded,
  readOwnWrites,
  recordBytes,
  recordOwnWrite,
  registerOwnWriteStore,
  removeOwnFiles,
  removeOwnWriteRecords,
  settleOwnWriteRecords,
  withOwnWriteLock,
  withOwnWrites,
  withoutOwnWrites,
  writeOwnWriteRecord
};
