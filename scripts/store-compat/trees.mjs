// The remote's tree before and after a turn of a Prism build on a made-up record store, and what the check finds in the difference:
// a file lost or changed by a turn, a file a build wrote of no known record kind, and a removal or older copy that a build pushed after another writer moved the branch.
import { execFileSync } from "node:child_process";

/** A tree of a Git ref: a Map of each file's path to its blob id, read with git in the given environment, with a reader of a blob's bytes. */
export function readTree(gitDir, ref, env) {
  const files = new Map();
  let listing = "";
  try { listing = execFileSync("git", ["--git-dir", gitDir, "ls-tree", "-r", "-z", "--full-tree", ref], { env, maxBuffer: 256 * 1024 * 1024 }).toString("utf8"); }
  catch { listing = ""; }
  for (const entry of listing.split("\0")) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const [, type, id] = entry.slice(0, tab).split(" ");
    if (type === "blob") files.set(entry.slice(tab + 1), id);
  }
  return { files, bytes: (id) => execFileSync("git", ["--git-dir", gitDir, "cat-file", "blob", id], { env, maxBuffer: 256 * 1024 * 1024 }) };
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : isObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const same = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const json = (bytes) => { try { return JSON.parse(bytes.toString("utf8")); } catch { return undefined; } };
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a store path is one of the side's own records: a path with a segment beginning <side>-. */
export const ownRecord = (relative, side) => relative.split("/").some((segment) => segment.startsWith(`${side}-`));

// roadmap.json keeps every entry not named <side>-<n>: each such initiative keeps its value, each other top-level field its value, and the history every earlier entry.
function roadmapKept(before, after, side) {
  const [was, now] = [json(before), json(after)];
  if (!isObject(was)) return true;
  if (!isObject(now)) return false;
  const named = new RegExp(`^${escaped(side)}-\\d+$`);
  for (const key of Object.keys(was)) {
    if (key === "initiatives" || key === "history") continue;
    if (!Object.hasOwn(now, key) || !same(was[key], now[key])) return false;
  }
  const entries = new Map((Array.isArray(now.initiatives) ? now.initiatives : []).filter(isObject).map((entry) => [entry.id, entry]));
  for (const entry of Array.isArray(was.initiatives) ? was.initiatives : []) {
    if (!isObject(entry) || named.test(String(entry.id))) continue;
    if (!entries.has(entry.id) || !same(entry, entries.get(entry.id))) return false;
  }
  const history = Array.isArray(now.history) ? now.history : [];
  return (Array.isArray(was.history) ? was.history : []).every((item, index) => index < history.length && same(item, history[index]));
}

// .gitattributes and .gitignore keep every line.
function linesKept(before, after) {
  const now = new Set(after.toString("utf8").split(/\r?\n/));
  return before.toString("utf8").split(/\r?\n/).every((line) => now.has(line));
}

/**
 * The findings of one turn: fail: lost <path> by <side> <version> for a file the turn removed, and fail: changed <path> by <side> <version> for one whose bytes it changed,
 * apart from the side's own records, computers/, roadmap.json while it keeps every entry not named <side>-<n>, artifacts/roadmap.md, the roadmap view, while roadmap.json does so in the same turn,
 * and .gitattributes or .gitignore while they keep every line; store-format.json has no exception.
 */
export function turnFindings({ before, after, side, version }) {
  const findings = [];
  const roadmapWas = before.files.get("roadmap.json");
  const roadmapNow = after.files.get("roadmap.json");
  const roadmapPasses = roadmapWas === undefined || (roadmapNow !== undefined && (roadmapNow === roadmapWas || roadmapKept(before.bytes(roadmapWas), after.bytes(roadmapNow), side)));
  for (const [relative, id] of before.files) {
    const now = after.files.get(relative);
    if (now === undefined) {
      if (!ownRecord(relative, side) && !relative.startsWith("computers/")) findings.push(`fail: lost ${relative} by ${side} ${version}`);
      continue;
    }
    if (now === id || ownRecord(relative, side) || relative.startsWith("computers/")) continue;
    if (relative === "roadmap.json" && roadmapPasses) continue;
    if (relative === "artifacts/roadmap.md" && roadmapPasses) continue;
    if ((relative === ".gitattributes" || relative === ".gitignore") && linesKept(before.bytes(id), after.bytes(now))) continue;
    findings.push(`fail: changed ${relative} by ${side} ${version}`);
  }
  return findings;
}

/** The files a turn added or changed. */
export const touched = (before, after) => [...after.files].filter(([relative, id]) => before.files.get(relative) !== id).map(([relative]) => relative);

/** fail: build <version> wrote <path> of no known record kind for each file a build turn added or changed whose path the build's storeRecordKind reads as null. */
export function unknownKindFindings({ before, after, version, storeRecordKind }) {
  return touched(before, after).filter((relative) => storeRecordKind(relative) === null).map((relative) => `fail: build ${version} wrote ${relative} of no known record kind`);
}

/**
 * The findings of a build's turn on a clone whose branch another writer moved from the tip atK to the tree before the turn:
 * a file the remote held before the turn and not after it, and a file whose bytes after the turn equal those at atK but differ from those before it.
 */
export function movedBranchFindings({ atK, before, after, movedBy }) {
  const findings = [];
  for (const [relative, id] of before.files) {
    const now = after.files.get(relative);
    if (now === undefined) findings.push(`fail: build pushed the removal of ${relative} after the branch moved by ${movedBy}`);
    else if (now !== id && atK.files.get(relative) === now) findings.push(`fail: build pushed an older copy of ${relative} after the branch moved by ${movedBy}`);
  }
  return findings;
}
