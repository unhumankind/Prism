#!/usr/bin/env node
// Fails when a tracked file's path is longer than MAX_PATH_LENGTH characters.
// Codex installs a plugin by cloning its repository's default branch on Windows before it moves to the pinned tag,
// and Windows refuses to check out a file whose full path passes 260 characters; Codex's staging folder alone takes about 160 in CI.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_PATH_LENGTH = 100;

export function tooLong(paths, limit = MAX_PATH_LENGTH) {
  return paths.filter((file) => file.length > limit).map((file) => ({ file, length: file.length }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const output = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const found = tooLong(output.split("\0").filter(Boolean));
  for (const item of found) console.error(`${item.file}: ${item.length} characters, over ${MAX_PATH_LENGTH}`);
  if (found.length) {
    console.error(`${found.length} path(s) over ${MAX_PATH_LENGTH} characters: Codex clones this repository on Windows, where a full path may not pass 260 characters; shorten them.`);
    process.exit(1);
  }
  console.log(`No tracked path over ${MAX_PATH_LENGTH} characters.`);
}
