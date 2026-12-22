import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The Tauri app in desktop/app is glue around prism-desktop-core's Shell, whose behavior desktop/core/tests/shell.rs tests. Drawing the
// tray, the system's start-at-login registration, notifications, and the single-instance hand-off need a desktop session that CI does
// not have, so these checks hold what can be read without one: the glue drives the tested Shell, ends no process, and installs only into
// its own locations, and the user guide gives the alpha tester's steps. Clauses are those of the local-alpha contract.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const APP = path.join(ROOT, "desktop", "app");

async function sources(folder) {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...(await sources(file)));
    else if (entry.name.endsWith(".rs")) found.push({ file: path.relative(ROOT, file), text: await readFile(file, "utf8") });
  }
  return found;
}

test("§37 the glue drives the tested Shell and contains no call that ends a process", async () => {
  const files = await sources(path.join(APP, "src"));
  assert.ok(files.length > 0, "desktop/app/src holds the glue");
  const all = files.map((source) => source.text).join("\n");
  assert.match(all, /prism_desktop_core::/);
  assert.match(all, /\.handle\(/, "every event goes through Shell::handle");
  assert.match(all, /\broute\(/, "the window's navigation goes through route");
  for (const { file, text } of files) {
    for (const pattern of [/\.kill\s*\(/, /\bkill\s*\(/, /\bkillpg\b/, /\bSIG(?:TERM|KILL|INT|HUP)\b/, /TerminateProcess/, /\bnix::sys::signal\b/, /\btaskkill\b/, /\.envs?\s*\(/, /\.env_clear\s*\(/]) {
      assert.doesNotMatch(text, pattern, `${file} must not match ${pattern}: the shell never ends a process and spawns the entry with its own environment unchanged`);
    }
  }
  const manifest = await readFile(path.join(APP, "Cargo.toml"), "utf8");
  assert.match(manifest, /prism-desktop-core\s*=\s*\{[^}]*path\s*=\s*"\.\.\/core"/);
});

test("§29 §36 the bundle installs only into the app's own locations, for the current user", async () => {
  const config = JSON.parse(await readFile(path.join(APP, "tauri.conf.json"), "utf8"));
  assert.equal(config.identifier, "local.prism.desktop-alpha");
  const bundle = config.bundle ?? {};
  assert.deepEqual([...(bundle.targets ?? [])].sort(), ["appimage", "deb", "dmg", "nsis"]);
  assert.equal(bundle.windows?.nsis?.installMode, "currentUser");
  const deb = bundle.linux?.deb ?? {};
  for (const script of ["preInstallScript", "postInstallScript", "preRemoveScript", "postRemoveScript"]) assert.equal(deb[script], undefined, `the .deb runs no ${script}`);
  for (const target of Object.keys(deb.files ?? {})) assert.match(target, /^\/usr\/(?:bin|lib\/(?:prism-desktop|Prism)|share\/(?:applications|icons|doc\/(?:prism-desktop|Prism)))\//, target);
  for (const target of Object.keys(bundle.linux?.appimage?.files ?? {})) assert.match(target, /^\/usr\//, target);
  assert.equal(bundle.windows?.nsis?.installerHooks, undefined, "the Windows installer runs no hook of its own");
  assert.equal(bundle.macOS?.files, undefined, "the macOS bundle adds no file outside the app");
  const capabilities = JSON.parse(await readFile(path.join(APP, "capabilities", "default.json"), "utf8"));
  assert.deepEqual(capabilities.remote ?? null, null, "no page of the server gets a Tauri capability");
});

test("§36 the user guide's desktop page gives numbered steps for each platform and what stays on disk", async () => {
  const page = await readFile(path.join(ROOT, "docs", "user-guide", "desktop-app.md"), "utf8");
  const sections = page.split(/^## /m).slice(1);
  const section = (name) => sections.find((text) => text.split("\n")[0].trim().toLowerCase().includes(name));
  for (const platform of ["macos", "windows", "linux"]) {
    const text = section(platform);
    assert.ok(text, `a ## section for ${platform}`);
    assert.ok((text.match(/^\d+\. /gm) ?? []).length >= 4, `${platform} gives numbered steps`);
    for (const step of [/build:desktop/, /install/i, /replace|newer build/i, /remove|uninstall/i]) assert.match(text, step, `${platform} covers ${step}`);
  }
  const disk = section("stays on disk");
  assert.ok(disk, "a ## section on what stays on disk");
  assert.match(disk, /desktop\.json/);
  assert.match(disk, /record|store|application folder/i);
  assert.match(page, /AppIndicator/, "the GNOME tray note");
  assert.match(page, /Start at login/);
  const readme = await readFile(path.join(ROOT, "README.md"), "utf8");
  assert.match(readme, /docs\/user-guide\/desktop-app\.md/);
});
