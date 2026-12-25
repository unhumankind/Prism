#!/usr/bin/env node
// Run the fast, pure in-memory server unit tests without starting servers, browsers, or temp repos.
// Usage: node scripts/test-unit.mjs [--list] [-- any node --test option ...]
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NO_HOST_PATH, TEST_DIRECTORY, TIMING_FILES, browserFiles, testFiles } from "./test-shard.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const HEAVY_MARKER = /node:child_process|node:http|node:https|node:net|\b(?:spawn|execFile|execSync|createServer|startReviewServer|startStandaloneReview|startPersonalServer|startMcpServer|mkdtemp|tmpdir|writeFile|mkdir|setTimeout)\b|\bpause\(/;
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.[^"']+)["']/g;

function hasHeavyImport(entry, testRoot, selfHeavyCache, importsCache, visiting = new Set()) {
  if (visiting.has(entry)) return false;
  visiting.add(entry);

  let source;
  if (!selfHeavyCache.has(entry)) {
    try {
      source = readFileSync(entry, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        selfHeavyCache.set(entry, false);
        importsCache.set(entry, []);
        return false;
      }
      throw error;
    }
    selfHeavyCache.set(entry, HEAVY_MARKER.test(source));
    const deps = [];
    for (const match of source.matchAll(RELATIVE_IMPORT)) {
      const resolved = path.resolve(path.dirname(entry), match[1]);
      const relativeToTest = path.relative(testRoot, resolved);
      if (!relativeToTest.startsWith("..") && !path.isAbsolute(relativeToTest)) deps.push(resolved);
    }
    importsCache.set(entry, deps);
  }

  if (selfHeavyCache.get(entry)) return true;
  for (const dep of importsCache.get(entry)) {
    if (hasHeavyImport(dep, testRoot, selfHeavyCache, importsCache, visiting)) return true;
  }
  return false;
}

/** Pure in-memory server unit tests: non-browser, non-timing files with no heavy process/network/fs markers in transitive test imports. */
export function unitTestFiles(root = ROOT) {
  const excluded = new Set([...browserFiles(root), ...TIMING_FILES]);
  const testRoot = path.resolve(root, "test");
  const serverTestRoot = path.resolve(root, TEST_DIRECTORY);
  const selfHeavyCache = new Map();
  const importsCache = new Map();

  return testFiles(root)
    .filter((file) => !excluded.has(file))
    .filter((file) => !hasHeavyImport(path.join(serverTestRoot, file), testRoot, selfHeavyCache, importsCache))
    .sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const split = args.indexOf("--");
  const own = split >= 0 ? args.slice(0, split) : args;
  const forwarded = split >= 0 ? args.slice(split + 1) : [];

  let targetRoot = ROOT;
  let listOnly = false;
  const passthroughOwn = [];
  for (let i = 0; i < own.length; i++) {
    const arg = own[i];
    if (arg === "--list") listOnly = true;
    else if (arg === "--root") targetRoot = path.resolve(own[++i]);
    else if (arg.startsWith("--root=")) targetRoot = path.resolve(arg.slice("--root=".length));
    else passthroughOwn.push(arg);
  }

  const files = unitTestFiles(targetRoot);
  if (listOnly) {
    process.stdout.write(files.length ? `${files.join("\n")}\n` : "");
    process.exit(0);
  }

  if (!files.length) process.exit(0);
  const extraArgs = [...passthroughOwn, ...forwarded];
  const result = spawnSync(
    process.execPath,
    ["--test", "--import", NO_HOST_PATH, ...extraArgs, ...files.map((file) => path.join(TEST_DIRECTORY, file))],
    { cwd: targetRoot, stdio: "inherit" }
  );
  if (result.error) throw result.error;
  process.exit(result.signal ? 1 : (result.status ?? 1));
}
