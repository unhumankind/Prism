import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The desktop app's link scheme stands in one constant of the shell's policy crate, from which the build registers it, so changing its name
// changes one line and the user guide. The glue hands the crate the links that each system gives the app; that a system then opens the app
// needs a desktop session that CI does not have. Clauses are those of the app-links contract.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFile(path.join(ROOT, file), "utf8");
const CONSTANT = /^pub const LINK_SCHEME: &str = "([a-z][a-z0-9]*)";$/m;

async function files(folder) {
  const entries = await readdir(path.join(ROOT, folder), { withFileTypes: true });
  const kept = entries.filter((entry) => !["target", "node_modules", "gen", "resources"].includes(entry.name));
  return (await Promise.all(kept.map((entry) => entry.isDirectory() ? files(`${folder}/${entry.name}`) : [`${folder}/${entry.name}`]))).flat();
}

test("§3 the link scheme is written once in the code, and the user guide names it", async () => {
  const [, scheme] = CONSTANT.exec(await read("desktop/core/src/links.rs"));
  const literal = new RegExp(`\\b${scheme}://|x-scheme-handler/${scheme}\\b|\\bschemes\\b["']?\\s*:\\s*\\[\\s*["']${scheme}["']`);
  const named = [];
  for (const file of [...await files("desktop"), "scripts/build-desktop.mjs", "src/server/desktop/desktop-entry-server.mts"]) {
    if (/\.(?:rs|toml|json|mjs|mts)$/.test(file) && !/(?:lock\.json|links\.rs)$/.test(file) && literal.test(await read(file))) named.push(file);
  }
  assert.deepEqual(named, [], "every other place takes the scheme from the constant");
  assert.match(await read("docs/user-guide/desktop-app.md"), new RegExp(`${scheme}://open/`), "the user guide shows a link of the scheme that the app registers");
});

test("§6 the glue hands the crate the app's arguments, a second start's, and the links that macOS opens", async () => {
  const main = await read("desktop/app/src/main.rs");
  assert.match(main, /Arguments::read\(/);
  assert.match(main, /\.second_start\(\)/);
  assert.match(main, /RunEvent::Opened/);
  assert.match(main, /LinkOpened/);
  assert.doesNotMatch(main, /argument == "--(?:check|hidden)"/, "the crate alone reads the arguments");
});

test("§12 the build registers the scheme of the constant without a further crate", async () => {
  const build = await read("scripts/build-desktop.mjs");
  assert.match(build, /LINK_SCHEME/, "the build takes the scheme from the crate's constant");
  assert.match(build, /deep-link/);
  assert.match(build, /desktop-file-utils/, "the .deb depends on what keeps the system's list of handlers");
  assert.doesNotMatch(await read("desktop/app/Cargo.toml"), /deep-link/);
});
