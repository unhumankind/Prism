import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { readChannel } from "./channel.mjs";
import { compareReleases } from "./review/plugin-releases.mjs";
import { checkSuccessor, entryProblem } from "./review/successor.mjs";
import { PACKAGE_FILE, isStableRelease } from "./server-release.mjs";
import { renameWhenFree, withFileLock, writeAtomically } from "./workflow/artifact-store.mjs";

// The server home: the one installation per person that the stable personal server runs from, `server-home` in Prism's application folder.
// `releases/<release>` holds each installed release whole, and home.json names the one that runs. A release enters it only from a copy that
// says itself that it is a published release, is written and checked beside the others, and takes its name in one step. Everything that
// changes it runs under one lock, beside it in the application folder, so the person may delete the server home itself at any time.

const HOME_FOLDER = "server-home";
const HOME_FILE = "home.json";
const RELEASES_FOLDER = "releases";
const LOCK_TRY_MS = 200;
// A name that starts with a dot is never a release's, so what an ended install left is told from every release folder.
const STAGING_PREFIX = ".install-";
const REPLACED_PREFIX = ".replaced-";
const SERVER_ENTRY = ["dist", "server", "review-app.mjs"];
const ENTRIES = [SERVER_ENTRY, ["dist", "server", "mcp.mjs"]];
// What a harness keeps in the plugin folder it installed, which is no part of the package: Claude Code marks the folder's users and
// folders it replaced, and a cloned plugin can keep its Git data.
const HARNESS_ADDED = new Set([".in_use", ".orphaned_at", ".git"]);

/** Where a release came from: a harness's plugin, the desktop app, or a download of its published commit. */
export type ReleaseSource = "plugin" | "desktop" | "download";
type InstalledRelease = { source: ReleaseSource; commit: string | null; digest: string; installedAt: string };
type FailedRelease = { release: string; reason: string; at: string };
/** What home.json says, with a field of another form read as empty; `raw` is the whole object, whose unknown fields a write keeps. */
export type HomeRecord = {
  current: string | null;
  previous: string | null;
  left: string | null;
  failed: FailedRelease | null;
  releases: Map<string, InstalledRelease>;
  raw: Record<string, any>;
};
/** What a copy of Prism is: a release package, a preview, or a development copy, with the release number of its manifest. */
export type PrismCopy = { kind: "release"; release: string } | { kind: "preview"; release: string | null } | { kind: "development"; release: string | null };

/** Why Prism cannot create, write, or trust the server home, as a clause. */
export class ServerHomeError extends Error {}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);
const samePath = (left: string, right: string) => process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;

function readJson(file: string): any {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
}

/** What the copy of Prism at `root` is, read without running its code. */
export function copyAt(root: string): PrismCopy {
  const version = readJson(path.join(root, ".claude-plugin", "plugin.json"))?.version;
  const release = typeof version === "string" ? version : null;
  if (readChannel(root).channel === "preview") return { kind: "preview", release };
  const stated = readJson(path.join(root, PACKAGE_FILE))?.release;
  return isStableRelease(stated) && stated === release ? { kind: "release", release: stated } : { kind: "development", release };
}

/**
 * The server home of an application folder. A link above the application folder is the person's own arrangement of their disk, so the home
 * is named by its real place, while the home itself and everything in it is never reached through one.
 */
export function serverHomeOf(directory: string) {
  let real = path.resolve(directory);
  try { real = realpathSync.native(real); } catch {}
  return path.join(real, HOME_FOLDER);
}

export const releaseFolder = (home: string, release: string) => path.join(home, RELEASES_FOLDER, release);
export const serverEntry = (root: string) => path.join(root, ...SERVER_ENTRY);
/** Whether the real folder `root` is the server home's folder of `release`. */
export const isReleaseFolder = (home: string, root: string, release: string) => samePath(root, releaseFolder(home, release));

/** Why the server home is not one Prism trusts, as a clause, or null, also for a home or record that does not exist yet. */
export function homeProblem(home: string): string | null {
  for (const [file, kind] of [[home, "directory"], [path.join(home, RELEASES_FOLDER), "directory"], [path.join(home, HOME_FILE), "file"]] as const) {
    try {
      lstatSync(file);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      return `${file} cannot be read (${error.code})`;
    }
    const problem = entryProblem(file, kind);
    if (problem) return problem;
  }
  return null;
}

/**
 * Runs `action` as the only change of the server home, or answers null when another process holds it now. Throws a ServerHomeError that
 * names the lock, before `action` runs, when the lock cannot be taken at all.
 */
export async function withServerHome<T>(directory: string, action: () => Promise<T>): Promise<{ value: T } | null> {
  const BUSY = "server_home_busy";
  const base = path.join(directory, HOME_FOLDER);
  let held = false;
  const run = () => { held = true; return action(); };
  try {
    return { value: await withFileLock(base, run, (code, message) => Object.assign(new Error(message), { code: code === "lock_timeout" ? BUSY : code }), { renew: true, abandonWhenUnrenewed: true, timeoutMs: LOCK_TRY_MS }) };
  } catch (error) {
    if (held) throw error;
    if (error.code === BUSY) return null;
    const lock = `${base}.lock`;
    throw new ServerHomeError((error.code === "invalid_path" ? entryProblem(lock, "file") : null) ?? `Prism could not take the lock ${lock} (${error.code ?? error.message})`);
  }
}

const isInstalledRelease = (release: string, entry: unknown): entry is InstalledRelease => isStableRelease(release) && isObject(entry) && typeof entry.digest === "string";

/** Reads home.json; a missing file, or one that is not a JSON object, is an empty server home. */
export function readHome(home: string): HomeRecord {
  const value = readJson(path.join(home, HOME_FILE));
  const raw = isObject(value) ? value : {};
  const releaseIn = (field: string) => (isStableRelease(raw[field]) ? raw[field] as string : null);
  const releases = new Map<string, InstalledRelease>();
  for (const [release, entry] of Object.entries(isObject(raw.releases) ? raw.releases : {})) if (isInstalledRelease(release, entry)) releases.set(release, entry);
  const failed = isObject(raw.failed) && isStableRelease(raw.failed.release) ? raw.failed as FailedRelease : null;
  return { current: releaseIn("current"), previous: releaseIn("previous"), left: releaseIn("left"), failed, releases, raw };
}

/** Writes home.json, private to the person, with every field that this release does not know kept as it was. */
async function writeHome(home: string, { raw, releases, current, previous, left, failed }: HomeRecord) {
  // An entry that this release cannot read may be a later release's, so it is kept too.
  const kept = Object.fromEntries(Object.entries(isObject(raw.releases) ? raw.releases : {}).filter(([release, entry]) => !isInstalledRelease(release, entry)));
  const value = { ...raw, schemaVersion: 1, current, previous, left, failed, releases: { ...kept, ...Object.fromEntries(releases) } };
  await writeAtomically(path.join(home, HOME_FILE), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

/** Whether the server home takes a brought release: one newer than every release that home.json names, and not the one that failed. */
export function takesRelease(record: HomeRecord, release: string) {
  if (record.failed?.release === release) return false;
  // Without a release that runs, the record is as good as empty.
  if (record.current === null) return true;
  return [record.current, record.previous, record.left, ...record.releases.keys()].every((named) => named === null || compareReleases(release, named) === 1);
}

type PackageFile = { name: string; file: string; executable: boolean };

// The files of a package by their names with forward slashes, in one order on every system, without what a harness added at its root.
function packageFiles(root: string): PackageFile[] {
  const found: PackageFile[] = [];
  const walk = (folder: string, prefix: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (prefix === "" && HARNESS_ADDED.has(entry.name)) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(file, `${prefix}${entry.name}/`);
      else if (entry.isFile()) found.push({ name: `${prefix}${entry.name}`, file, executable: (lstatSync(file).mode & 0o111) !== 0 });
      else throw new ServerHomeError(`${file} is ${entry.isSymbolicLink() ? "a link" : "not a file"}`);
    }
  };
  walk(root, "");
  return found.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const digestOf = (hashes: { name: string; hash: string }[]) => `sha256:${sha256(JSON.stringify(hashes.map(({ name, hash }) => [name, hash])))}`;

/** One digest over the name and bytes of every file in a release folder, so an added, removed, or changed file changes it. */
function folderDigest(folder: string) {
  return digestOf(packageFiles(folder).map(({ name, file }) => ({ name, hash: sha256(readFileSync(file)) })));
}

// Copies a package's own files into the new folder `target`, readable by others and writable by the person alone, and answers the digest of what it read.
async function copyPackage(root: string, target: string) {
  const hashes = [];
  await mkdir(target, { mode: 0o755 });
  const made = new Set<string>();
  for (const { name, file, executable } of packageFiles(root)) {
    const copy = path.join(target, ...name.split("/"));
    const folder = path.dirname(copy);
    if (!made.has(folder)) {
      await mkdir(folder, { recursive: true, mode: 0o755 });
      made.add(folder);
    }
    const bytes = await readFile(file);
    await writeFile(copy, bytes, { flag: "wx", mode: 0o644 });
    if (executable) await chmod(copy, 0o755);
    hashes.push({ name, hash: sha256(bytes) });
  }
  return digestOf(hashes);
}

/** Why the release folder's code may not start, as a clause: it is not trusted, or its files are not those that were installed; or null. */
export function releaseFinding(home: string, record: HomeRecord, release: string): string | null {
  const folder = releaseFolder(home, release);
  const checked = checkSuccessor(folder, ENTRIES, { whole: true });
  if (checked.finding !== undefined) return checked.finding;
  try {
    return folderDigest(folder) === record.releases.get(release)?.digest ? null : `the files in ${folder} are not those that Prism installed`;
  } catch (error) {
    return error instanceof ServerHomeError ? error.message : `${folder} cannot be read (${error.code ?? error.message})`;
  }
}

/**
 * Installs the release package at `root` as `release` and makes it the one to run, or, for a release that runs already, puts its folder
 * right again. The caller holds the server home and has decided that it takes the release. Throws a ServerHomeError with the reason as a
 * clause, and then leaves home.json and every release folder that it names as they were.
 */
export async function installRelease({ home, root, release, source, commit = null }: { home: string; root: string; release: string; source: ReleaseSource; commit?: string | null }): Promise<HomeRecord> {
  const target = releaseFolder(home, release);
  const releases = path.dirname(target);
  const staging = path.join(releases, `${STAGING_PREFIX}${process.pid}-${randomBytes(6).toString("hex")}`);
  try {
    await mkdir(home, { recursive: true, mode: 0o700 });
    await mkdir(releases, { recursive: true, mode: 0o700 });
    const problem = homeProblem(home);
    if (problem) throw new ServerHomeError(problem);
    await removeLeftovers(releases);
    let digest: string;
    if (samePath(root, target)) {
      // The copy that starts is the release folder itself, whose record is lost: its own running code stands for it.
      digest = folderDigest(target);
    } else {
      digest = await copyPackage(root, staging);
      checkInstalled(staging, release, digest);
      await takePlace(staging, target);
    }
    const record = readHome(home);
    const entry: InstalledRelease = { ...record.releases.get(release), source, commit, digest, installedAt: new Date().toISOString() };
    const releasesAfter = new Map(record.releases).set(release, entry);
    // A release newer than the one the person went back from ends that choice.
    const after = record.current === release ? { ...record, releases: releasesAfter } : { ...record, releases: releasesAfter, current: release, previous: record.current, left: null };
    await writeHome(home, after);
    return after;
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    if (error instanceof ServerHomeError) throw error;
    throw new ServerHomeError(`Prism could not write ${home} (${error.code ?? error.message})`);
  }
}

// A copy that changed while it was read, such as one its harness replaced, or that was not written whole, never becomes a release folder.
function checkInstalled(folder: string, release: string, digest: string) {
  const copy = copyAt(folder);
  const checked = checkSuccessor(folder, ENTRIES, { whole: true });
  if (checked.finding !== undefined) throw new ServerHomeError(checked.finding);
  if (copy.kind !== "release" || copy.release !== release || folderDigest(folder) !== digest) throw new ServerHomeError(`the copy of release ${release} in ${folder} was not written whole`);
}

// Gives the new folder its release's name; a folder there already, which no record names or whose files changed, gives way, and comes back when the new one cannot take its place.
async function takePlace(staging: string, target: string) {
  const replaced = path.join(path.dirname(target), `${REPLACED_PREFIX}${process.pid}-${randomBytes(6).toString("hex")}`);
  const gaveWay = await renameWhenFree(target, replaced).then(() => true, (error) => { if (error.code === "ENOENT") return false; throw error; });
  try {
    await renameWhenFree(staging, target);
  } catch (error) {
    if (gaveWay) await rename(replaced, target).catch(() => {});
    throw error;
  }
  if (gaveWay) await rm(replaced, { recursive: true, force: true }).catch(() => {});
}

// Whoever holds the server home is alone in it, so any folder of another install is one that ended before it was done.
async function removeLeftovers(releases: string) {
  for (const name of await readdir(releases)) {
    if (name.startsWith(STAGING_PREFIX) || name.startsWith(REPLACED_PREFIX)) await rm(path.join(releases, name), { recursive: true, force: true }).catch(() => {});
  }
}
