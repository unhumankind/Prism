import { lstatSync, readdirSync, readFileSync, realpathSync, type Stats } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { parseStoreJson } from "../workflow/store-json.mjs";

// A server stopped by `prism restart-server` names the plugin folder whose server starts next, its successor, so a relay or command of
// the stopping release that must start a server in the gap starts the successor's code rather than its own. That folder is code a
// later process runs, so it is used only while the plugin folder and every folder and file of its dist tree, which holds every module
// the server and its session contexts load, are real folders and files of this user's that no other user can write, reached through
// no link, and only for a short time after the handoff.

/** How long after a handoff a start uses the successor that the discovery file names. */
export const SUCCESSOR_MS = 10 * 1000;
export const SUCCESSOR_INVALID = "The successor must be the absolute folder of a Prism plugin.";
const ENTRY = ["dist", "server", "review-app.mjs"];
// The dist tree of a plugin holds a few dozen folders; a tree far larger than that is not a plugin's, and is not walked further.
const DIST_FOLDER_LIMIT = 5000;
const DIST_ENTRY_LIMIT = 20000;

/** The successor's entry point, or the reason the folder is not one Prism starts code from. */
export type SuccessorCheck = { entry: string; reason?: undefined; finding?: undefined } | { entry?: undefined; reason: string; finding: string };

let privateGroup: boolean | null = null;

// A group that only this user belongs to, as a system with user private groups gives each user, may write to the plugin, since a
// umask of 002 makes every folder that the host copies group-writable; it is private when no other account names it in the account
// files as its primary group or lists itself as a member. A system whose groups are not in those files keeps group write refused.
function ownPrivateGroup() {
  if (privateGroup !== null) return privateGroup;
  privateGroup = false;
  try {
    const gid = process.getgid!();
    const name = userInfo().username;
    const othersPrimary = readFileSync("/etc/passwd", "utf8").split("\n").some((line) => {
      const fields = line.split(":");
      return fields.length >= 4 && fields[0] !== name && Number(fields[3]) === gid;
    });
    const group = readFileSync("/etc/group", "utf8").split("\n").map((line) => line.split(":")).find((fields) => fields.length >= 4 && Number(fields[2]) === gid);
    const othersMember = !group || group[3].split(",").map((member) => member.trim()).some((member) => member && member !== name);
    privateGroup = !othersPrimary && !othersMember;
  } catch {
    privateGroup = false;
  }
  return privateGroup;
}

// Windows protects the user's folders with ACLs; elsewhere the owner and mode keep other users out.
function untrusted(file: string, info: Stats, kind: "directory" | "file", { privateMode = false } = {}): string | null {
  if (info.isSymbolicLink()) return `${file} is a link`;
  if (kind === "directory" ? !info.isDirectory() : !info.isFile()) return `${file} is not a ${kind === "directory" ? "folder" : "file"}`;
  if (process.platform === "win32") return null;
  if (info.uid !== process.getuid!()) return `${file} belongs to another user`;
  if (privateMode) return (info.mode & 0o077) === 0 ? null : `${file} is not private to this user`;
  if (info.mode & 0o002) return `other users can write to ${file}`;
  if ((info.mode & 0o020) && !(info.gid === process.getgid!() && ownPrivateGroup())) return `the group of ${file}, which other users share, can write to it`;
  return null;
}

const samePath = (left: string, right: string) => process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;

function check(file: string, kind: "directory" | "file"): string | null {
  let info: Stats;
  try {
    info = lstatSync(file);
  } catch {
    return `${file} does not exist`;
  }
  return untrusted(file, info, kind);
}

// Every folder and file of a tree, breadth first, each checked as the plugin folder is.
function distProblem(dist: string): string | null {
  const queue = [dist];
  let seen = 0;
  for (let index = 0; index < queue.length; index += 1) {
    if (index >= DIST_FOLDER_LIMIT) return `${dist} holds more than ${DIST_FOLDER_LIMIT} folders`;
    const folder = queue[index];
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return `${folder} cannot be read`;
    }
    for (const entry of entries) {
      // A link could lead a module import anywhere, so the dist tree holds none.
      if (entry.isSymbolicLink()) return `${path.join(folder, entry.name)} is a link`;
      const child = path.join(folder, entry.name);
      if (++seen > DIST_ENTRY_LIMIT) return `${dist} holds more than ${DIST_ENTRY_LIMIT} entries`;
      // Every module the server and its contexts load is a file of this tree, so each file is checked as a folder is.
      const problem = check(child, entry.isDirectory() ? "directory" : "file");
      if (problem) return problem;
      if (entry.isDirectory()) queue.push(child);
    }
  }
  return null;
}

// A finding as the sentence of a refusal, and as the clause that a sentence of the caller's own carries.
const failed = (finding: string): SuccessorCheck => ({ reason: `${finding[0].toUpperCase()}${finding.slice(1)}.`, finding });

/**
 * Checks a successor folder: absolute, reached through no link, a Prism plugin that holds each of `entries`, and changeable by this user
 * alone; `entry` is the first entry's file, and `finding` the reason as a clause. With `whole`, every folder and file of the plugin folder
 * is checked as its dist tree is, for a folder whose code Prism chose from what it found on disk rather than one the person named.
 */
export function checkSuccessor(folder: unknown, entries: string[][] = [ENTRY], { whole = false }: { whole?: boolean } = {}): SuccessorCheck {
  if (typeof folder !== "string") return failed("the successor is not a string");
  if (!path.isAbsolute(folder)) return failed(`${folder} is a relative path`);
  const root = path.resolve(folder);
  let real: string;
  try {
    real = realpathSync.native(root);
  } catch {
    return failed(`${root} does not exist`);
  }
  if (!samePath(real, root)) return failed(`${root} is reached through a link, to ${real}`);
  let problem = check(root, "directory");
  const files: string[] = [];
  for (const entry of entries) {
    let current = root;
    for (const [index, part] of entry.entries()) {
      if (problem) break;
      current = path.join(current, part);
      problem = check(current, index === entry.length - 1 ? "file" : "directory");
    }
    files.push(current);
  }
  problem ??= distProblem(whole ? root : path.join(root, "dist"));
  return problem ? failed(problem) : { entry: files[0] };
}

/** Why a folder that holds a plugin folder is not one Prism trusts, checked as the plugin folder is, or null. */
export const folderProblem = (folder: string) => check(folder, "directory");

/** Why one existing folder or file is not one Prism trusts, checked alone as each entry of a plugin folder is, or null. */
export const entryProblem = check;

/** The successor's server entry point, or null when `folder` is not one Prism starts code from. */
export function successorEntry(folder: unknown): string | null {
  return checkSuccessor(folder).entry ?? null;
}

/** The refusal of a shutdown whose successor is not one Prism starts code from: the rule, then why this folder breaks it. */
export const successorRefusal = (reason: string) => `${SUCCESSOR_INVALID} ${reason}`;

/** The entry point of the successor that a recent handoff in the state folder's discovery file names, or null. */
export function handedOffEntry(directory: string, now = Date.now()): string | null {
  try {
    // The discovery file is trusted as a session trusts it: a private file in the private state folder.
    if (untrusted(directory, lstatSync(directory), "directory", { privateMode: true })) return null;
    const file = path.join(directory, "review-app.json");
    if (untrusted(file, lstatSync(file), "file", { privateMode: true })) return null;
    const value = parseStoreJson(readFileSync(file, "utf8"));
    if (value?.handoff !== true || typeof value.successor !== "string") return null;
    const at = Date.parse(value.handedOffAt);
    if (!Number.isFinite(at) || now < at || now - at > SUCCESSOR_MS) return null;
    return successorEntry(value.successor);
  } catch {
    return null;
  }
}
