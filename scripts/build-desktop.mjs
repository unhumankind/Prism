// Builds the desktop app's download of the machine it runs on: `npm run build:desktop [-- --out <dir>]`.
// The download carries the shell from desktop/, the release package's entries, and the native runtime's Node.js, and
// downloads.json beside it lists it. A build that cannot finish writes no download and no entry.
// Tauri fetches the tools that pack a Windows installer the first time it needs them.
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, chmod, copyFile, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildPackage } from "./release-package.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DESKTOP = path.join(ROOT, "desktop");
const APP = path.join(DESKTOP, "app");
const TARGET = path.join(DESKTOP, "target");
const RESOURCES = path.join(APP, "resources");
const NODE_VERSION = "24.16.0";
const PLATFORM = `${process.platform}-${process.arch}`;
const TAURI = path.join(DESKTOP, "node_modules/@tauri-apps/cli/tauri.js");

// The format of each platform's download, with Tauri's name of the bundle, which it writes to target/release/bundle/<bundle>.
const DEB = { format: "deb", bundle: "deb" };
const DMG = { format: "dmg", bundle: "dmg" };
const DOWNLOADS = { "darwin-arm64": DMG, "darwin-x64": DMG, "linux-x64": DEB, "linux-arm64": DEB, "win32-x64": { format: "exe", bundle: "nsis" } };

const LINKS = path.join(DESKTOP, "core/src/links.rs");
const LICENSE_FILE = /^(?:(?:un)?licen[cs]e|copying|copyright|notice)/i;
const LINUX_LIBRARIES = ["webkit2gtk-4.1", "ayatana-appindicator3-0.1"];

const exists = file => access(file).then(() => true, () => false);

function answers(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

// Every program and file that the build needs, checked before it stages anything, each with what to run when it is missing.
async function toolchain() {
  if (!Object.hasOwn(DOWNLOADS, PLATFORM)) throw new Error(`no desktop app is built for ${PLATFORM}.`);
  const rust = answers("cargo", ["--version"]) && answers("rustc", ["-vV"]);
  if (!rust) throw new Error("cargo does not run; install Rust with rustup.");
  if (process.platform === "linux") {
    const missing = LINUX_LIBRARIES.filter(library => answers("pkg-config", ["--exists", library]) === null);
    if (missing.length) throw new Error(`pkg-config does not find ${missing.join(", ")}; install their development packages.`);
    if (answers("dpkg-deb", ["--version"]) === null) throw new Error("dpkg-deb does not run; install dpkg.");
  }
  if (!await exists(TAURI)) throw new Error("the Tauri CLI is not installed; run npm ci --prefix desktop --ignore-scripts.");
  const node = path.join(ROOT, `src/native-runtime/node_modules/@colbymchenry/codegraph-${PLATFORM}`, process.platform === "win32" ? "node.exe" : "node");
  if (!await exists(node)) throw new Error("the native runtime's Node.js is not installed; run npm ci --prefix src/native-runtime --ignore-scripts.");
  // The npm package's file may not be executable yet, so the staged copy is the one that runs.
  return { node, host: /^host: (.+)$/m.exec(rust)[1] };
}

// The scheme of the app's links, which the shell's crate alone states.
async function linkScheme() {
  const scheme = /^pub const LINK_SCHEME: &str = "([a-z][a-z0-9]*)";$/m.exec(await readFile(LINKS, "utf8"))?.[1];
  if (!scheme) throw new Error(`${path.relative(ROOT, LINKS)} has no line that states LINK_SCHEME in lowercase letters and digits.`);
  return scheme;
}

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${path.basename(args[0])} ended with ${signal ?? code}.`)));
  });
}

// The crates that the app links on this host, each with its license, source, and license texts. One whose package holds no text takes
// the one that desktop/licenses/ keeps from its repository, or Apache-2.0's when the crate offers that license.
async function crateNotices(host) {
  const metadata = await new Promise((resolve, reject) => execFile("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", host], { cwd: APP, maxBuffer: 256 * 1024 * 1024 },
    (error, stdout, stderr) => error ? reject(new Error(`cargo metadata failed: ${stderr.trim() || error.message}`)) : resolve(JSON.parse(stdout))));
  const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]));
  const linked = new Set();
  const visit = id => {
    if (linked.has(id)) return;
    linked.add(id);
    for (const dependency of nodes.get(id).deps) if (dependency.dep_kinds.some(({ kind }) => kind === null)) visit(dependency.pkg);
  };
  visit(metadata.packages.find(crate => crate.name === "prism-desktop").id);
  const crates = metadata.packages.filter(crate => crate.source && linked.has(crate.id)).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const texts = new Map();
  for (const crate of crates) {
    const folder = path.dirname(crate.manifest_path);
    const files = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isFile() && LICENSE_FILE.test(entry.name)).map(entry => path.join(folder, entry.name));
    if (!files.length) {
      const kept = path.join(DESKTOP, "licenses", `${(crate.repository ?? "").replace(/\/+$/, "").split("/").slice(-2).join("-")}.txt`);
      if (await exists(kept)) files.push(kept);
      else if (/\bApache-2\.0\b/.test(crate.license ?? "")) files.push(path.join(ROOT, "LICENSE"));
      else throw new Error(`${crate.name} ${crate.version} ships no license text; add ${path.relative(ROOT, kept)} from its repository.`);
    }
    for (const file of files) {
      const text = (await readFile(file, "utf8")).replace(/\r\n/g, "\n").trim();
      if (!texts.has(text)) texts.set(text, []);
      texts.get(text).push(`${crate.name} ${crate.version} (${crate.license}), source: https://crates.io/crates/${crate.name}/${crate.version}`);
    }
  }
  const rule = "=".repeat(100);
  return [
    "The Prism desktop app is built from these Rust crates, unmodified. Each license text names the crates that it covers and where their source is.",
    ...[...texts].map(([text, covered]) => `${rule}\n${covered.join("\n")}\n${"-".repeat(100)}\n\n${text}`)
  ].join("\n\n") + "\n";
}

// The tag of the release that this checkout is, or null for any other commit or a changed checkout, whose app carries a development copy.
function sourceTag(version) {
  const git = (...args) => answers("git", ["-C", ROOT, ...args])?.trim() ?? null;
  const tag = `v${version}`;
  const head = git("rev-parse", "--verify", "HEAD^{commit}");
  return head !== null && head === git("rev-parse", "--verify", `refs/tags/${tag}^{commit}`) && git("status", "--porcelain") === "" ? tag : null;
}

async function stage({ node, host }, version) {
  await rm(RESOURCES, { recursive: true, force: true });
  await buildPackage({ checkout: ROOT, out: path.join(RESOURCES, "prism"), tag: sourceTag(version), metadata: null });
  const staged = path.join(RESOURCES, "node", path.basename(node));
  await mkdir(path.dirname(staged), { recursive: true });
  await copyFile(node, staged);
  await chmod(staged, 0o755);
  const answered = answers(staged, ["--version"])?.trim();
  if (answered !== `v${NODE_VERSION}`) throw new Error(`the native runtime's Node.js answers ${answered ?? "nothing"}, not v${NODE_VERSION}.`);
  await cp(path.join(ROOT, "vendor/native-runtime/licenses/node.txt"), path.join(RESOURCES, "licenses/node.txt"));
  await writeFile(path.join(RESOURCES, "licenses/crates.txt"), await crateNotices(host));
}

// Tauri names the .deb's files without the leading ./ that Debian's own tools write and read, so dpkg-deb packs its tree again.
async function repack(deb) {
  const tree = path.join(TARGET, "release/bundle/deb/tree");
  execFileSync("dpkg-deb", ["--raw-extract", deb, tree]);
  execFileSync("dpkg-deb", ["--root-owner-group", "-Zxz", "--build", tree, deb], { stdio: ["ignore", "ignore", "inherit"] });
  await rm(tree, { recursive: true, force: true });
}

async function build(out) {
  // A listing of an earlier build would name a download that this one did not write.
  await rm(path.join(out, "downloads.json"), { force: true });
  const scheme = await linkScheme();
  const tools = await toolchain();
  const { version } = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
  await run(process.execPath, [path.join(ROOT, "scripts/check-dist-fresh.mjs")], { stdio: ["ignore", "inherit", "inherit"] });
  const bundles = path.join(TARGET, "release/bundle");
  const { format, bundle } = DOWNLOADS[PLATFORM];
  try {
    await stage(tools, version);
    await rm(bundles, { recursive: true, force: true });
    // Tauri's bundler registers the scheme from this key without the plugin that it names. On Linux, desktop-file-utils keeps the system's
    // list of the apps that open each scheme.
    const config = {
      version,
      bundle: { resources: { "resources/": "./" }, linux: { deb: { depends: ["desktop-file-utils"] } } },
      plugins: { "deep-link": { desktop: { schemes: [scheme] } } }
    };
    const args = ["build", "--ci", "--bundles", bundle, "--config", JSON.stringify(config), "--", "--locked"];
    await run(process.execPath, [TAURI, ...args], { cwd: APP, env: { ...process.env, CARGO_TARGET_DIR: TARGET } });
  } finally {
    await rm(RESOURCES, { recursive: true, force: true });
  }

  const folder = path.join(bundles, bundle);
  const built = (await readdir(folder)).filter(name => name.endsWith(`.${format}`));
  if (built.length !== 1) throw new Error(`Tauri wrote ${built.length} files of the format ${format}, not one.`);
  const from = path.join(folder, built[0]);
  if (format === "deb") await repack(from);
  await mkdir(out, { recursive: true });
  const file = `Prism-${version}-${PLATFORM}.${format}`;
  const bytes = await readFile(from);
  await copyFile(from, path.join(out, file));
  const download = { file, platform: PLATFORM, format, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), signed: false };
  await writeFile(path.join(out, "downloads.json"), `${JSON.stringify({ schemaVersion: 1, version, downloads: [download] }, null, 2)}\n`);
  console.log(`${path.join(out, file)} (${Math.round(bytes.length / 1024 / 1024)} MB)`);
}

try {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  await build(path.resolve(values.out ?? path.join(ROOT, "dist/desktop")));
} catch (error) {
  console.error(`desktop build: ${error.message}`);
  process.exitCode = 1;
}
