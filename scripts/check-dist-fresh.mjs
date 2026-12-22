#!/usr/bin/env node
// Fast freshness check ensuring dist/ exists and is no older than src/ before local test runs.
// Mirrors the file-mapping and ignore rules of scripts/native-build/runtime-output.mjs without compiling.
// Usage: node scripts/check-dist-fresh.mjs [--root <dir>]
// Set PRISM_SKIP_DIST_CHECK=1 to bypass the check.
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const DIRECTORIES = Object.freeze(["server", "native-runtime", "hooks"]);

const toPosix = (file) => file.split(path.sep).join("/");

async function walkFiles(directory, source = false) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const result = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "node_modules" || (source && entry.name === "test")) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await walkFiles(file, source));
    else if (entry.isFile()) result.push(file);
    else throw new Error(`Runtime output must not contain symlinks: ${file}`);
  }
  return result;
}

export function mappedOutput(relative) {
  if (["package.json", "package-lock.json", ".npmrc"].includes(relative) || relative.startsWith(`stubs${path.sep}`) || /-types\.m?ts$/.test(relative)) {
    return null;
  }
  if (/(?<!\.d)\.(m?)ts$/.test(relative)) return relative.replace(/\.(m?)ts$/, ".$1js");
  if (!/\.(?:mts|ts|map)$/.test(relative)) return relative;
  return null;
}

export async function checkDistFresh(root = ROOT) {
  const missing = [];
  const stale = [];
  const obsolete = [];

  for (const directory of DIRECTORIES) {
    const sourceRoot = path.join(root, "src", directory);
    const destinationRoot = path.join(root, "dist", directory);
    const expected = new Map();

    for (const source of await walkFiles(sourceRoot, true)) {
      const output = mappedOutput(path.relative(sourceRoot, source));
      if (output !== null) expected.set(output, source);
    }

    const actual = new Set((await walkFiles(destinationRoot, false)).map((file) => path.relative(destinationRoot, file)));
    await Promise.all([...expected.entries()].map(async ([relative, source]) => {
      const destination = path.join(destinationRoot, relative);
      const display = toPosix(path.relative(root, destination));
      actual.delete(relative);
      let destinationStat;
      try { destinationStat = await stat(destination); }
      catch (error) {
        if (error.code === "ENOENT") { missing.push(display); return; }
        throw error;
      }
      const sourceStat = await stat(source);
      if (sourceStat.mtimeMs > destinationStat.mtimeMs) stale.push(display);
    }));

    for (const relative of actual) {
      obsolete.push(toPosix(path.relative(root, path.join(destinationRoot, relative))));
    }
  }

  missing.sort();
  stale.sort();
  obsolete.sort();
  return {
    fresh: missing.length === 0 && stale.length === 0 && obsolete.length === 0,
    missing,
    stale,
    obsolete
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.PRISM_SKIP_DIST_CHECK === "1") process.exit(0);
  const { values } = parseArgs({ options: { root: { type: "string" } } });
  const root = values.root ? path.resolve(values.root) : ROOT;
  const result = await checkDistFresh(root);
  if (!result.fresh) {
    const details = [
      ...result.missing.map((file) => `missing: ${file}`),
      ...result.stale.map((file) => `stale: ${file}`),
      ...result.obsolete.map((file) => `obsolete: ${file}`)
    ];
    const shown = details.slice(0, 10);
    const extra = details.length > 10 ? `\n  ... and ${details.length - 10} more` : "";
    process.stderr.write(`dist/ is out of date:\n  ${shown.join("\n  ")}${extra}\nRun npm run build:native to rebuild dist/ (or set PRISM_SKIP_DIST_CHECK=1 to bypass).\n`);
    process.exit(1);
  }
}
