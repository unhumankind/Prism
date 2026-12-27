// Generated from src/server/workflow/store-format.mts by scripts/native-build/compile.mjs.
import { lstat, open, readdir, readFile, rm } from "node:fs/promises";
import { renameWhenFree, withFileLock, writeAtomically } from "./artifact-store.mjs";
import { recordOwnWrite, withOwnWriteLock, withoutOwnWrites, writeOwnWriteRecord } from "./own-writes.mjs";
import { storeReads } from "./store-reads.mjs";
import { constants } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { pluginVersion } from "../plugin-root.mjs";
import { parseStoreJson } from "./store-json.mjs";
const STORE_FORMAT_FILE = "store-format.json";
const STORE_FORMAT = 2;
const MARKER_FORMAT_MAX = 1;
const RAISED_FORMAT = 2;
const STORE_FORMAT_BYTES_MAX = 64 * 1024;
const RELEASE = pluginVersion() ?? "0.0.0";
function understoodFormat(env = process.env) {
  const value = env.PRISM_STORE_FORMAT;
  if (typeof value !== "string" || !/^\d{1,9}$/.test(value)) return STORE_FORMAT;
  const format = Number(value);
  return format < STORE_FORMAT ? format : STORE_FORMAT;
}
function parseStoreFormat(bytes) {
  let value;
  try {
    value = parseStoreJson(bytes);
  } catch {
    return { format: null, release: null };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { format: null, release: null };
  const release = typeof value.release === "string" && value.release.trim() !== "" && value.release.length <= 200 ? value.release : null;
  const valid = value.schemaVersion === 1 && Number.isSafeInteger(value.format) && value.format >= 1;
  return { format: valid ? value.format : null, release };
}
async function diskFormat(base) {
  const unknown = { format: null, release: null };
  let file;
  try {
    file = await storeReads(base).file(STORE_FORMAT_FILE, STORE_FORMAT_BYTES_MAX);
  } catch (error) {
    return ["ENOENT", "ENOTDIR"].includes(error.code) ? null : unknown;
  }
  if (file === null) return null;
  if (file.bytes === null) return unknown;
  return parseStoreFormat(file.bytes);
}
const tipFormats = /* @__PURE__ */ new Map();
const blobFormats = /* @__PURE__ */ new Map();
const BLOB_FORMATS_MAX = 256;
const STAMP_FILES = ["HEAD", "config", "packed-refs", "FETCH_HEAD", "ORIG_HEAD"];
const GIT_SETTINGS = ["PATH", "HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_COUNT", "GIT_EXEC_PATH"];
const STAMP_REFS_MAX = 1e3;
const STAMP_DEPTH_MAX = 16;
async function fileStamp(target) {
  const info = await lstat(target, { bigint: true }).catch(() => null);
  return info ? `${info.isFile() ? "f" : info.isDirectory() ? "d" : "o"}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}` : "-";
}
async function tipStamp(gitDirectory) {
  if (await lstat(path.join(gitDirectory, "reftable")).catch(() => null)) return null;
  const parts = [JSON.stringify(GIT_SETTINGS.map((name) => process.env[name] ?? null))];
  for (const name of STAMP_FILES) parts.push(`${name}=${await fileStamp(path.join(gitDirectory, name))}`);
  let head = "";
  try {
    const handle = await open(path.join(gitDirectory, "HEAD"), constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 4096) return null;
      head = (await handle.readFile()).toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
  const named = /^ref: (refs\/[^\s]+)\s*$/.exec(head)?.[1];
  if (named) {
    if (named.split("/").some((part) => part === ".." || part === "." || part === "")) return null;
    parts.push(`${named}=${await fileStamp(path.join(gitDirectory, ...named.split("/")))}`);
  }
  let listed = 0;
  const walk = async (folder, relative, depth) => {
    if (depth > STAMP_DEPTH_MAX) return false;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      return ["ENOENT", "ENOTDIR"].includes(error.code);
    }
    parts.push(`${relative}/=${await fileStamp(folder)}`);
    for (const entry of entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)) {
      if (++listed > STAMP_REFS_MAX) return false;
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!await walk(target, `${relative}/${entry.name}`, depth + 1)) return false;
      } else parts.push(`${relative}/${entry.name}=${await fileStamp(target)}`);
    }
    return true;
  };
  if (!await walk(path.join(gitDirectory, "refs", "remotes"), "refs/remotes", 0)) return null;
  return parts.join("\n");
}
const upstreams = /* @__PURE__ */ new Map();
async function upstreamOf(base, runGit) {
  const folder = path.join(base, ".git");
  const [config, head] = await Promise.all([lstat(path.join(folder, "config")).catch(() => null), readFile(path.join(folder, "HEAD"), "utf8").catch(() => null)]);
  const key = config?.isFile() && head !== null ? `${config.mtimeMs}\0${config.size}\0${head}` : null;
  const kept = upstreams.get(base);
  if (key !== null && kept?.key === key) return kept.name;
  const upstream = await runGit(base, ["rev-parse", "--verify", "--quiet", "--symbolic-full-name", "@{upstream}"]);
  if (!upstream.ok && (upstream.missing || upstream.code === -1)) return void 0;
  const name = upstream.ok && upstream.text ? upstream.text : null;
  if (name === null || key === null) upstreams.delete(base);
  else upstreams.set(base, { key, name });
  return name;
}
async function branchFormats(base) {
  const gitDirectory = path.join(base, ".git");
  const own = await lstat(gitDirectory).catch(() => null);
  if (!own) return [];
  const stamp = own.isDirectory() ? await tipStamp(gitDirectory) : null;
  const cached = tipFormats.get(base);
  if (stamp !== null && cached?.stamp === stamp) return cached.found;
  const { runGit } = await import("./record-store-sync.mjs");
  const unknown = [{ format: null, release: null }];
  const upstream = await upstreamOf(base, runGit);
  if (upstream === void 0) return unknown;
  const listed = await runGit(base, ["cat-file", "--batch-check"], { input: ["HEAD", ...upstream ? [upstream] : []].map((revision) => `${revision}:${STORE_FORMAT_FILE}
`).join("") });
  if (!listed.ok) return unknown;
  const found = [];
  let answered = true;
  for (const line of listed.text.split("\n")) {
    const [object, type, size] = line.split(" ");
    if (type === void 0 || size === void 0) continue;
    if (type !== "blob" || Number(size) > STORE_FORMAT_BYTES_MAX) {
      found.push({ format: null, release: null });
      continue;
    }
    const known = blobFormats.get(object);
    if (known) {
      found.push(known);
      continue;
    }
    const read = await runGit(base, ["cat-file", "blob", object]);
    if (!read.ok) {
      answered = false;
      found.push({ format: null, release: null });
      continue;
    }
    const value = parseStoreFormat(read.stdout);
    if (blobFormats.size >= BLOB_FORMATS_MAX) blobFormats.delete(blobFormats.keys().next().value);
    blobFormats.set(object, value);
    found.push(value);
  }
  if (stamp !== null && answered) tipFormats.set(base, { stamp, found });
  else tipFormats.delete(base);
  return found;
}
const rank = (found) => found.format === null ? Infinity : found.format;
async function readStoreFormat(base) {
  const found = [await diskFormat(base), ...await branchFormats(base)].filter((item) => item !== null);
  if (!found.length) return { storeFormat: 0, release: null };
  let best = found[0];
  for (const item of found.slice(1)) if (rank(item) > rank(best) || rank(item) === rank(best) && best.release === null && item.release !== null) best = item;
  return { storeFormat: best.format, release: best.release };
}
async function checkStoreFormat(base) {
  const format = understoodFormat();
  const { storeFormat, release } = await readStoreFormat(base);
  const refused = storeFormat === null || storeFormat > format;
  const heldChanges = refused ? await (await import("./record-store-sync.mjs")).readHeldChanges(base).catch(() => 0) : 0;
  return { refused, lower: !refused && storeFormat < format, storeFormat, format, release, heldChanges };
}
function storeFormatMessage({ storeFormat, format, release }) {
  const holds = storeFormat === null ? "holds records of a format this Prism cannot read" : `holds records of format ${storeFormat}`;
  const wrote = release === null ? "which a newer Prism wrote" : `which Prism ${release} wrote`;
  const until = release === null ? "until you update Prism" : `until you update Prism to ${release} or later`;
  return `This record store ${holds}, ${wrote}, and this Prism ${RELEASE} understands format ${format} and older, so it changes nothing in the store ${until}. Reads keep working.`;
}
class StoreFormatError extends Error {
  constructor(check) {
    super(storeFormatMessage(check));
    this.name = "StoreFormatError";
    this.code = "store_format_newer";
    this.storeFormat = check.storeFormat;
    this.format = check.format;
    this.release = check.release;
    this.heldChanges = check.heldChanges;
  }
}
const storeFormatErrorData = (error) => ({ code: error.code, storeFormat: error.storeFormat, format: error.format, release: error.release, heldChanges: error.heldChanges });
const pendingMarkers = /* @__PURE__ */ new Map();
function noteStoreFormat(base, check) {
  const format = Math.min(check.format, MARKER_FORMAT_MAX);
  if (!check.lower || check.storeFormat === null || check.storeFormat >= format) {
    pendingMarkers.delete(base);
    return;
  }
  const pending = pendingMarkers.get(base);
  if (!pending || pending.format !== format) pendingMarkers.set(base, { format, writing: null });
}
const storeFormatText = (format, release = RELEASE) => `${JSON.stringify({ schemaVersion: 1, format, release })}
`;
async function beforeStoreWrite(base, { renameFile } = {}) {
  const pending = pendingMarkers.get(base);
  if (!pending) return;
  pending.writing ??= (async () => {
    const marker = path.join(base, STORE_FORMAT_FILE);
    const markerExists = async () => Boolean(await lstat(marker).catch(() => null));
    if (await markerExists()) return;
    const temporary = path.join(base, `.${STORE_FORMAT_FILE}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
    try {
      const handle = await open(temporary, "wx", 420);
      try {
        await handle.writeFile(storeFormatText(pending.format), "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (await markerExists()) return;
      await withOwnWriteLock(marker, async () => {
        await recordOwnWrite(marker, storeFormatText(pending.format));
        try {
          await renameWhenFree(temporary, marker, { renameFile, stopRetry: markerExists });
        } catch (error) {
          if (!await markerExists()) throw error;
        } finally {
          storeReads(base).changed([STORE_FORMAT_FILE]);
        }
      });
    } finally {
      await rm(temporary, { force: true }).catch(() => {
      });
    }
  })().finally(() => {
    if (pendingMarkers.get(base) === pending) pendingMarkers.delete(base);
  });
  await pending.writing;
}
async function raiseStoreFormat(base, revision) {
  const check = await checkStoreFormat(base);
  if (check.refused) throw new StoreFormatError(check);
  if (check.storeFormat >= RAISED_FORMAT) throw Object.assign(new Error(`This record store is already of format ${check.storeFormat}, so only Prism releases that record their own writes change it.`), { code: "already_raised" });
  const { listStoreWriters } = await import("./store-writers.mjs");
  const marker = path.join(base, STORE_FORMAT_FILE);
  const bytes = storeFormatText(RAISED_FORMAT);
  await withFileLock(marker, async () => {
    const writers = await listStoreWriters(base);
    if (writers.revision !== revision) throw Object.assign(new Error("The older Prism writers changed since the list was shown, so the store format was not raised. Check the new list and confirm again."), { code: "writers_changed", writers });
    pendingMarkers.delete(base);
    await writeOwnWriteRecord(base, [{ path: STORE_FORMAT_FILE, sha256: createHash("sha256").update(bytes, "utf8").digest("hex") }]);
    await withoutOwnWrites(() => writeAtomically(marker, bytes));
  }, void 0, { reentrant: true });
  return { storeFormat: RAISED_FORMAT, release: RELEASE };
}
export {
  MARKER_FORMAT_MAX,
  RAISED_FORMAT,
  RELEASE,
  STORE_FORMAT,
  STORE_FORMAT_BYTES_MAX,
  STORE_FORMAT_FILE,
  StoreFormatError,
  beforeStoreWrite,
  checkStoreFormat,
  noteStoreFormat,
  parseStoreFormat,
  raiseStoreFormat,
  readStoreFormat,
  storeFormatErrorData,
  storeFormatMessage,
  storeFormatText,
  understoodFormat
};
