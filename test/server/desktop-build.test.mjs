import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

// npm run build:desktop builds the desktop app's downloads of the machine it runs on, each carrying the shell, Prism's release files,
// and the native runtime's Node.js. The full build runs in CI's desktop job on Linux, which installs the shell's toolchain and sets
// PRISM_REQUIRE_DESKTOP; elsewhere it skips without that toolchain. Clauses are those of the local-alpha contract and of the parent
// desktop-app contract, cited as parent clauses.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const RELEASE = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin", "plugin.json"), "utf8")).version;
const PLATFORM = `${process.platform}-${process.arch}`;
const BUILD = path.join(ROOT, "scripts", "build-desktop.mjs");

function run(command, args, options = {}) {
  return new Promise((resolve) => execFile(command, args, { maxBuffer: 256 * 1024 * 1024, ...options }, (error, stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr })));
}

let toolchain = process.platform === "linux";
try {
  execFileSync("cargo", ["--version"], { stdio: "ignore" });
  execFileSync("pkg-config", ["--exists", "webkit2gtk-4.1"], { stdio: "ignore" });
} catch {
  toolchain = false;
}
if (!toolchain && process.env.PRISM_REQUIRE_DESKTOP === "1") throw new Error("PRISM_REQUIRE_DESKTOP is 1, but the desktop toolchain is missing: cargo and the WebKitGTK 4.1 development files on Linux");
const skip = toolchain ? false : "the desktop build runs on Linux with cargo and the WebKitGTK 4.1 development files";

async function out(context) {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-desktop-build-")));
  context.after(() => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return folder;
}

test("§35 a build that cannot run its toolchain exits non-zero with its reason and writes no download entry", async (context) => {
  const folder = await out(context);
  const result = await run(process.execPath, [BUILD, "--out", folder], { cwd: ROOT, env: { ...process.env, PATH: path.join(folder, "no-toolchain") } });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /^desktop build: .+$/m);
  const listing = await readFile(path.join(folder, "downloads.json"), "utf8").then(JSON.parse, () => null);
  assert.ok(listing === null || (Array.isArray(listing.downloads) && listing.downloads.length === 0), JSON.stringify(listing));
});

test("§35 npm run build:desktop runs the build script", async () => {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(manifest.scripts["build:desktop"], "node scripts/build-desktop.mjs");
  const shard = await import("../../scripts/test-shard.mjs");
  assert.ok(shard.DESKTOP_FILES.includes("desktop-build.test.mjs"), "the desktop job, not a shard, runs the full build");
});

test("§34 §33 §36 the Linux build writes the .deb alone with its listing, and the installed app checks its bundled server", { skip, timeout: 3600000 }, async (context) => {
  const folder = await out(context);
  const built = await run(process.execPath, [BUILD, "--out", folder], { cwd: ROOT });
  assert.equal(built.code, 0, built.stderr);
  const listing = JSON.parse(await readFile(path.join(folder, "downloads.json"), "utf8"));
  assert.equal(listing.schemaVersion, 1);
  assert.equal(listing.version, RELEASE);
  const files = (await readdir(folder)).filter((name) => name !== "downloads.json").sort();
  assert.deepEqual(files, [`Prism-${RELEASE}-${PLATFORM}.deb`]);
  assert.deepEqual(listing.downloads.map((entry) => entry.file).sort(), files);
  for (const entry of listing.downloads) {
    const bytes = await readFile(path.join(folder, entry.file));
    assert.deepEqual(entry, { file: entry.file, platform: PLATFORM, format: "deb", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), signed: false });
  }

  // The .deb unpacks into a folder as dpkg would install it, so the installed app can check itself without a window.
  const unpacked = path.join(folder, "unpacked");
  execFileSync("dpkg-deb", ["-x", path.join(folder, `Prism-${RELEASE}-${PLATFORM}.deb`), unpacked]);
  const control = execFileSync("dpkg-deb", ["-f", path.join(folder, `Prism-${RELEASE}-${PLATFORM}.deb`), "Depends"], { encoding: "utf8" });
  assert.match(control, /libwebkit2gtk-4\.1/);
  assert.match(control, /(?:^|, )desktop-file-utils(?:,|$)/m, "app-links §12 the package depends on what keeps the system's list of handlers");
  const contents = execFileSync("dpkg-deb", ["-c", path.join(folder, `Prism-${RELEASE}-${PLATFORM}.deb`)], { encoding: "utf8" }).trim().split("\n").map((row) => row.split(/\s+/).slice(5).join(" ").split(" -> ")[0]);
  for (const entry of contents) assert.match(entry, /^\.\/(?:usr\/(?:lib\/|share\/|share\/doc\/)?)?$|^\.\/usr\/(?:bin|lib\/(?:prism-desktop|Prism)|share\/(?:applications|icons|doc\/(?:prism-desktop|Prism)))(?:\/.*)?$/, `§36 the .deb installs ${entry} only into its own locations`);
  for (const script of ["preinst", "postinst", "prerm", "postrm"]) assert.throws(() => execFileSync("dpkg-deb", ["-I", path.join(folder, `Prism-${RELEASE}-${PLATFORM}.deb`), script], { stdio: "ignore" }), `§36 the .deb runs no ${script}`);
  const binary = path.join(unpacked, "usr", "bin", "prism-desktop");
  const checked = await run(binary, ["--check"], { env: { ...process.env, DISPLAY: "", WAYLAND_DISPLAY: "" } });
  assert.equal(checked.code, 0, checked.stderr);
  const check = JSON.parse(checked.stdout);
  assert.equal(check.version, RELEASE);
  assert.equal(check.identifier, "local.prism.desktop-alpha");
  assert.equal(check.node, "24.16.0");
  assert.equal(path.basename(check.entry), "desktop-entry.mjs");
  assert.ok(check.entry.startsWith(unpacked), check.entry);
  assert.equal(check.release, RELEASE, "the bundled plugin manifests carry the app's version");

  // The installed .desktop file registers the scheme of the app's links, app-links §12 and §13.
  const applications = path.join(unpacked, "usr", "share", "applications");
  const registrations = await readdir(applications);
  assert.equal(registrations.length, 1, registrations.join(", "));
  const registration = (await readFile(path.join(applications, registrations[0]), "utf8")).split("\n");
  const values = (key) => registration.filter((line) => line.startsWith(`${key}=`)).map((line) => line.slice(key.length + 1).replace(/;$/, ""));
  assert.match(check.linkScheme, /^[a-z][a-z0-9]*$/);
  assert.deepEqual(values("MimeType"), [`x-scheme-handler/${check.linkScheme}`]);
  assert.deepEqual(values("Exec"), ["prism-desktop %U"]);

  // The bundled Node.js runs the bundled entry, which starts the bundled server and stops when asked.
  const app = path.join(folder, "app");
  const entry = spawn(check.nodePath, [check.entry], { env: { PATH: process.env.PATH, HOME: process.env.HOME, PRISM_REVIEW_APP_DIR: app, PRISM_REVIEW_BROWSER_ON_START: "off", PRISM_LOG_LEVEL: "off", PRISM_STORE_HANDOFF: "off", SHELL: "/bin/false" }, stdio: ["pipe", "pipe", "inherit"] });
  const lines = readline.createInterface({ input: entry.stdout });
  const seen = [];
  for await (const line of lines) {
    const message = JSON.parse(line);
    seen.push(message);
    if (message.type === "ready") {
      assert.equal(message.release, RELEASE);
      const health = await fetch(new URL("api/releases", message.url)).then((response) => response.json());
      assert.equal(health.startedBy, "desktop");
      entry.stdin.write(`${JSON.stringify({ type: "stop" })}\n`);
    }
    if (message.type === "stopped") break;
  }
  assert.deepEqual(seen.map((message) => message.type), ["environment", "ready", "stopped"]);
  assert.equal(await new Promise((resolve) => entry.once("exit", resolve)), 0);
});
