import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { execGitAsync } from "../git.mjs";
import { contentFingerprint } from "./native-repository-intelligence.mjs";
import { privateDirectory } from "./native-semantic-runtime.mjs";
import type { NativeSource, SourceFile, SourceSnapshot } from "./repository-unit-types.mjs";

// The files of one commit, read through Git rather than from the work tree, so an index built from them holds the commit's content on every machine and checkout.
// A native build copies each file from its absolutePath, so each text file's bytes are kept once by their SHA-256 in a private folder outside the project.

/** One file of a commit's tree as Git lists it, with its size. */
export type TreeEntry = { mode: string; type: string; object: string; size: number; path: string };

const BATCH_BYTES_MAX = 48 * 1024 * 1024;
// The same per-file limit as the live scan, so a commit's component holds the files that the work tree's component holds when they agree.
const FILE_BYTES_MAX = 2 * 1024 * 1024;
// Kept file bytes that no run has used for this long are removed by the next run.
const KEPT_FILE_MS = 7 * 24 * 60 * 60 * 1000;
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Every file of a commit's tree as Git lists it, with its size. */
export async function treeEntries(root: string, commit: string): Promise<TreeEntry[]> {
  const { stdout } = await execGitAsync(["ls-tree", "-r", "-z", "-l", "--full-tree", "--end-of-options", commit], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  return stdout.split("\0").filter(Boolean).map((line): TreeEntry => {
    const tab = line.indexOf("\t");
    const [mode, type, object, size] = line.slice(0, tab).split(/\s+/);
    return { mode, type, object, size: Number(size), path: line.slice(tab + 1) };
  });
}

/**
 * The bytes of blobs by object id, read through one git cat-file --batch for each 48 MiB of them, so the number of Git commands stays bounded however many files are read;
 * each batch is handed to `each` before the next is read, so at most one batch is held at a time, and a blob that Git does not print is left out.
 */
export async function forEachBlobBatch(root: string, entries: TreeEntry[], each: (blobs: Map<string, Buffer>) => Promise<void> | void) {
  const objects = [...new Map(entries.map((entry) => [entry.object, entry.size])).entries()];
  for (let first = 0; first < objects.length;) {
    let last = first;
    let bytes = 0;
    while (last < objects.length && (last === first || bytes + objects[last][1] <= BATCH_BYTES_MAX)) bytes += objects[last++][1];
    const batch = objects.slice(first, last);
    const { stdout } = await execGitAsync(["cat-file", "--batch"], { cwd: root, encoding: "buffer", input: batch.map(([object]) => `${object}\n`).join(""), maxBuffer: bytes + batch.length * 128 + 1024 });
    const found = new Map<string, Buffer>();
    for (let at = 0; at < stdout.length;) {
      const end = stdout.indexOf(10, at);
      if (end === -1) break;
      const header = /^([0-9a-f]{40,64}) (\S+) (\d+)$/.exec(stdout.subarray(at, end).toString("latin1"));
      if (!header) { at = end + 1; continue; }
      const size = Number(header[3]);
      if (header[2] === "blob") found.set(header[1], stdout.subarray(end + 1, end + 1 + size));
      at = end + 1 + size + 1;
    }
    await each(found);
    first = last;
  }
}

/** The bytes of blobs by object id, as forEachBlobBatch reads them. */
export async function blobBytes(root: string, entries: TreeEntry[]) {
  const found = new Map<string, Buffer>();
  await forEachBlobBatch(root, entries, (blobs) => { for (const [object, bytes] of blobs) found.set(object, bytes); });
  return found;
}

const regular = (entry: TreeEntry) => entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
const isBinary = (bytes: Buffer) => bytes.subarray(0, Math.min(bytes.length, 8192)).includes(0);
function decodeUtf8(bytes: Buffer) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
}
const lineCount = (content: string) => content.length === 0 ? 1 : (content.match(/[^\n]*\n|[^\n]+$/g) || [""]).length;

let pruned = false;
async function keep(directory: string, bytes: Buffer, hash: string) {
  const target = path.join(directory, hash);
  const now = new Date();
  try {
    const info = await lstat(target);
    if (info.isFile() && info.size === bytes.length) { await utimes(target, now, now).catch(() => {}); return target; }
    await rm(target, { force: true });
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const temporary = `${target}.${randomUUID()}.tmp`;
  await writeFile(temporary, bytes, { mode: 0o400, flag: "wx" });
  await rename(temporary, target);
  return target;
}

async function prune(directory: string) {
  if (pruned) return;
  pruned = true;
  const cutoff = Date.now() - KEPT_FILE_MS;
  for (const name of await readdir(directory).catch(() => [] as string[])) {
    const file = path.join(directory, name);
    const info = await lstat(file).catch(() => null);
    if (info?.isFile() && info.mtimeMs < cutoff) await rm(file, { force: true }).catch(() => {});
  }
}

/**
 * One native source per group of a commit's files: `groups` maps a group's key to whether a path belongs to it, such as one component's ownership.
 * Each source holds the group's regular UTF-8 text files of at most 2 MiB, as the live scan holds a component's files, and its fingerprint is their content fingerprint,
 * so an index built from the same content in the work tree is reused. `directory` is a private folder outside the project that keeps the files' bytes.
 */
export async function commitSources(root: string, commit: string, groups: Map<string, (file: string) => boolean>, directory: string, entries?: TreeEntry[]): Promise<Map<string, NativeSource>> {
  const tree = entries ?? await treeEntries(root, commit);
  const kept = await privateDirectory(directory);
  await prune(kept);
  const wanted = tree.filter((entry) => regular(entry) && entry.size <= FILE_BYTES_MAX && [...groups.values()].some((accepts) => accepts(entry.path)));
  const files = new Map<string, SourceFile & { bytes: number; kind: string; lineCount: number }>();
  await forEachBlobBatch(root, wanted, async (blobs) => {
    for (const entry of wanted) {
      const bytes = blobs.get(entry.object);
      if (bytes === undefined || files.has(entry.path)) continue;
      const content = isBinary(bytes) ? null : decodeUtf8(bytes);
      if (content === null) continue;
      const hash = sha256(bytes);
      files.set(entry.path, { file: entry.path, absolutePath: await keep(kept, bytes, hash), content, hash, bytes: bytes.length, kind: "source", lineCount: lineCount(content) });
    }
  });
  const ordered = [...files.values()].sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : 0));
  const sources = new Map<string, NativeSource>();
  for (const [key, accepts] of groups) sources.set(key, commitSource(root, commit, ordered.filter((file) => accepts(file.file))));
  return sources;
}

// A source over files already read from a commit: it snapshots them, reads their ranges, and never changes, since a commit's content never does.
function commitSource(root: string, commit: string, files: (SourceFile & { bytes: number })[]): NativeSource {
  const snapshot: SourceSnapshot = { root, commit, sourceFingerprint: contentFingerprint(files), files, filesByPath: new Map(files.map((file) => [file.file, file])), complete: true };
  // The runtime keeps no freshness record of an index that is not the work tree's, as it keeps none of a retained baseline's.
  Object.assign(snapshot, { enumerator: "commit", diagnostics: [], totalBytes: files.reduce((sum, file) => sum + file.bytes, 0) });
  const unsupported = async (): Promise<never> => { throw Object.assign(new Error("A commit's source answers only its snapshot and ranges."), { code: "validation_failed" }); };
  const read = async ({ file, range }: { file: string; range: { startLine: number; endLine: number } }) => {
    const source = snapshot.filesByPath.get(file);
    if (!source) throw Object.assign(new Error(`The commit ${commit} holds no source file ${file}.`), { code: "invalid_path" });
    const lines = source.content.match(/[^\n]*\n|[^\n]+$/g) || [""];
    if (!Number.isInteger(range.startLine) || !Number.isInteger(range.endLine) || range.startLine < 1 || range.endLine < range.startLine || range.endLine > lines.length) {
      throw Object.assign(new Error("The source range is invalid."), { code: "validation_failed" });
    }
    const content = lines.slice(range.startLine - 1, range.endLine).join("");
    return { content, rendered: content, range, rangeComplete: true };
  };
  return {
    snapshot: async () => snapshot,
    describe: async () => ({ name: "commit", commit, sourceFingerprint: snapshot.sourceFingerprint, snapshotIdentity: { scheme: "prism-commit-sha256-v1", commit, fingerprint: snapshot.sourceFingerprint }, capabilities: {} }),
    search: unsupported,
    neighbors: unsupported,
    read,
    validateSourceRange: async (input) => { await read(input); return input; },
    verifySnapshot: async () => undefined
  };
}
