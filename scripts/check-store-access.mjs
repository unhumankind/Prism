#!/usr/bin/env node
// Fails a change that reads or writes a record store's files around the store read layer, src/server/workflow/store-reads.mts.
// A module that locates the store, by importing one of STORE_LOCATORS, or that is record-store.mts or store-artifacts.mts, may not call node:fs itself.
// Each such call is counted per module against scripts/store-access-known.json:
// a module may not gain one, and a module that loses one lowers its number with --update, so the list only shrinks.
// Usage: node scripts/check-store-access.mjs [--root <dir>] [--update]
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STORE_LOCATORS = new Set(["recordStoreOf", "seenScopes", "storeSyncBase", "resolveRecordFile", "resolveArtifactFile", "resolveStatusFile", "resolveLedgerFile", "statusFileResolver"]);
// Modules that work inside the store's folder whether or not they import a locator.
const STORE_MODULES = new Set(["record-store.mts", "store-artifacts.mts"]);
// The store read layer itself, and the Git work of a sync.
const EXEMPT = new Set(["store-reads.mts", "record-store-sync.mts"]);
const FS_MODULES = new Set(["node:fs", "node:fs/promises", "fs", "fs/promises"]);

// The source with every comment and the text of every string, template, and regular expression literal replaced by spaces, keeping each line where it was.
// A template's ${} expressions stay, because they are code.
export function code(source) {
  const out = source.split("");
  const blank = (from, to) => { for (let at = from; at < to; at += 1) if (out[at] !== "\n") out[at] = " "; };
  // The last significant character outside comments, to tell a regular expression from a division.
  let previous = "";
  let previousWord = "";
  const braces = [];
  let at = 0;
  const length = source.length;
  const regexStarts = (character) => previous === "" || "(,=:[!&|?{};+-*%<>~^".includes(character) || /^(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/.test(previousWord);
  while (at < length) {
    const character = source[at];
    const next = source[at + 1];
    if (character === "/" && next === "/") {
      const end = source.indexOf("\n", at);
      const stop = end === -1 ? length : end;
      blank(at, stop);
      at = stop;
      continue;
    }
    if (character === "/" && next === "*") {
      const end = source.indexOf("*/", at + 2);
      const stop = end === -1 ? length : end + 2;
      blank(at, stop);
      at = stop;
      continue;
    }
    if (character === "\"" || character === "'") {
      let end = at + 1;
      while (end < length && source[end] !== character && source[end] !== "\n") end += source[end] === "\\" ? 2 : 1;
      blank(at + 1, Math.min(end, length));
      at = end + 1;
      previous = character;
      previousWord = "";
      continue;
    }
    if (character === "`" || (character === "}" && braces.at(-1) === "template")) {
      if (character === "}") braces.pop();
      let end = at + 1;
      while (end < length && source[end] !== "`" && !(source[end] === "$" && source[end + 1] === "{")) end += source[end] === "\\" ? 2 : 1;
      blank(at + 1, Math.min(end, length));
      if (source[end] === "$") {
        braces.push("template");
        at = end + 2;
        previous = "{";
      } else {
        at = end + 1;
        previous = "`";
      }
      previousWord = "";
      continue;
    }
    if (character === "/" && regexStarts(previous)) {
      let end = at + 1;
      let inClass = false;
      while (end < length && source[end] !== "\n") {
        if (source[end] === "\\") { end += 2; continue; }
        if (source[end] === "[") inClass = true;
        else if (source[end] === "]") inClass = false;
        else if (source[end] === "/" && !inClass) break;
        end += 1;
      }
      blank(at + 1, Math.min(end, length));
      at = end + 1;
      previous = "/";
      previousWord = "";
      continue;
    }
    if (character === "{") braces.push("code");
    else if (character === "}") braces.pop();
    if (/[A-Za-z_$]/.test(character)) {
      let end = at;
      while (end < length && /[\w$]/.test(source[end])) end += 1;
      previousWord = source.slice(at, end);
      previous = "a";
      at = end;
      continue;
    }
    if (!/\s/.test(character)) {
      previous = character;
      previousWord = "";
    }
    at += 1;
  }
  return out.join("");
}

// The value imports of a source: each { module, names: [{ imported, local }], namespace, fallback }.
function imports(source) {
  const found = [];
  const statement = /\bimport\s+(?!type\b)([\w$]+\s*,?\s*)?(?:\*\s+as\s+([\w$]+)|\{([^}]*)\})?\s*from\s*(["'])([^"']+)\4/g;
  for (const match of source.matchAll(statement)) {
    const names = (match[3] ?? "").split(",").map((item) => item.trim()).filter((item) => item && !item.startsWith("type "))
      .map((item) => {
        const [imported, local] = item.split(/\s+as\s+/);
        return { imported: imported.trim(), local: (local ?? imported).trim() };
      });
    found.push({ module: match[5], names, namespace: match[2] ?? null, fallback: match[1] ? match[1].replace(/[,\s]/g, "") : null });
  }
  return found;
}

// Whether a module locates a record store or works inside one.
export function locatesStore(source, file) {
  if (STORE_MODULES.has(path.posix.basename(file))) return true;
  return imports(source).some((item) => item.names.some((name) => STORE_LOCATORS.has(name.imported)));
}

// Each call of a node:fs or node:fs/promises function in a source, as { line, name }.
export function fsCalls(source) {
  const masked = code(source);
  const bound = new Map();
  const namespaces = [];
  for (const item of imports(source)) {
    if (!FS_MODULES.has(item.module)) continue;
    for (const name of item.names) bound.set(name.local, name.imported);
    for (const local of [item.namespace, item.fallback]) if (local) namespaces.push(local);
  }
  const lineOf = (index) => masked.slice(0, index).split("\n").length;
  const calls = [];
  if (bound.size > 0) {
    const named = new RegExp(`(?<![\\w$.])(${[...bound.keys()].map(escape).join("|")})\\s*\\(`, "g");
    for (const match of masked.matchAll(named)) {
      if (/\bfunction\s*$/.test(masked.slice(Math.max(0, match.index - 20), match.index))) continue;
      calls.push({ index: match.index, name: bound.get(match[1]) });
    }
  }
  if (namespaces.length > 0) {
    const member = new RegExp(`(?<![\\w$.])(?:${namespaces.map(escape).join("|")})\\s*\\.\\s*(?:promises\\s*\\.\\s*)?([\\w$]+)\\s*\\(`, "g");
    for (const match of masked.matchAll(member)) calls.push({ index: match.index, name: match[1] });
  }
  return calls.sort((left, right) => left.index - right.index).map((call) => ({ line: lineOf(call.index), name: call.name }));
}

function escape(text) {
  return text.replace(/[$]/g, "\\$");
}

function sources(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return entries.flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(full);
    return entry.isFile() && entry.name.endsWith(".mts") ? [full] : [];
  });
}

// Each module under <root>/src/server that the check counts, with its node:fs calls.
export function scan(root) {
  const found = {};
  for (const full of sources(path.join(root, "src/server"))) {
    const file = path.relative(root, full).split(path.sep).join("/");
    if (EXEMPT.has(path.posix.basename(file))) continue;
    const source = readFileSync(full, "utf8");
    if (!locatesStore(source, file)) continue;
    const calls = fsCalls(source);
    if (calls.length > 0) found[file] = calls;
  }
  return found;
}

// Compares each module's calls with its known number: unknown modules and modules over their number fail, and modules under it are named so the number comes down.
export function compareKnown(found, known) {
  const unknown = [];
  const over = [];
  const under = [];
  for (const [file, calls] of Object.entries(found)) {
    if (!(file in known)) unknown.push(...calls.map((call) => ({ file, ...call })));
    else if (calls.length > known[file]) over.push({ file, count: calls.length, known: known[file] });
    else if (calls.length < known[file]) under.push({ file, count: calls.length, known: known[file] });
  }
  for (const [file, count] of Object.entries(known)) if (!(file in found)) under.push({ file, count: 0, known: count });
  return { unknown, over, under };
}

function main(argv) {
  const rootAt = argv.indexOf("--root");
  const root = rootAt === -1 ? REPOSITORY : path.resolve(argv[rootAt + 1] ?? ".");
  const update = argv.includes("--update");
  const knownPath = path.join(root, "scripts/store-access-known.json");
  const known = JSON.parse(readFileSync(knownPath, "utf8"));
  const found = scan(root);
  const { unknown, over, under } = compareKnown(found, known);
  for (const call of unknown) console.log(`${call.file}:${call.line}: ${call.name}`);
  for (const item of over) console.log(`${item.file}: ${item.count} store file calls, ${item.known} known`);
  const failed = unknown.length > 0 || over.length > 0;
  if (failed) console.log("Read and write store files through src/server/workflow/store-reads.mts; see \"Store file access\" in CONTRIBUTING.md.");
  if (update) {
    if (under.length > 0) {
      const lowered = { ...known };
      for (const item of under) {
        if (item.count === 0) delete lowered[item.file];
        else lowered[item.file] = item.count;
      }
      const sorted = Object.fromEntries(Object.entries(lowered).sort(([left], [right]) => left.localeCompare(right)));
      writeFileSync(knownPath, `${JSON.stringify(sorted, null, 2)}\n`);
      for (const item of under) console.log(`${item.file}: lowered from ${item.known} to ${item.count} known store file calls`);
    }
    if (failed) console.log("--update only lowers known counts; move the new calls into the store read layer first.");
    return failed ? 1 : 0;
  }
  for (const item of under) console.log(`${item.file}: ${item.count} store file calls, ${item.known} known; run npm run check:store-access -- --update to lower the count`);
  if (failed || under.length > 0) return 1;
  const total = Object.values(known).reduce((sum, count) => sum + count, 0);
  console.log(`No new store file call around the store read layer; ${total} known calls remain.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
