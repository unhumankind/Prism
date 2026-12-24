// Opens the desktop app that `npm run build:desktop` built on this Mac, as a person who downloads it does: from its .dmg, with a window, until it quits.
// Usage: node scripts/desktop-mac-smoke.mjs <folder with the .dmg> [folder for the screenshot]
// It runs only in CI, because on a person's Mac the app would hand over to, or quit, the Prism they use.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const [downloads, shots] = process.argv.slice(2);
if (process.platform !== "darwin" || process.env.CI !== "true") throw new Error("This check runs only on a CI Mac.");

const script = source => execFileSync("osascript", ["-l", "JavaScript", "-e", source], { encoding: "utf8" }).trim();

async function until(what, seconds, read) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`${what} did not happen within ${seconds} seconds.`);
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

// The normal windows of a process that are on the screen. Layer 0 leaves out the menu bar item.
const windowsOf = pid => JSON.parse(script(`
  ObjC.import("CoreGraphics"); ObjC.import("Foundation");
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)));
  JSON.stringify(all.filter(each => each.kCGWindowOwnerPID === ${pid} && each.kCGWindowLayer === 0).map(each => each.kCGWindowBounds))`));

const { version } = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8"));
const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-desktop-smoke-")));
const [dmg, ...others] = (await readdir(downloads)).filter(name => name.endsWith(".dmg"));
assert.ok(dmg && !others.length, "the build wrote one .dmg");

const volume = path.join(folder, "volume");
execFileSync("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", volume, path.join(downloads, dmg)], { stdio: ["pipe", "ignore", "inherit"], input: "Y\n" });
const installed = path.join(folder, "Prism.app");
try {
  execFileSync("ditto", [path.join(volume, "Prism.app"), installed]);
} finally {
  execFileSync("hdiutil", ["detach", "-force", volume], { stdio: "ignore" });
}
execFileSync("codesign", ["--verify", "--deep", "--strict", installed], { stdio: "inherit" });
const binary = path.join(installed, "Contents/MacOS/prism-desktop");

const check = JSON.parse(execFileSync(binary, ["--check"], { encoding: "utf8" }));
assert.equal(check.version, version);
assert.equal(check.release, version);
assert.equal(check.node, "24.16.0");
assert.ok(check.entry.startsWith(installed), check.entry);
console.log(`The app ${version} is whole.`);

const state = path.join(folder, "state");
const app = spawn(binary, [], {
  stdio: "inherit",
  env: { ...process.env, PRISM_REVIEW_APP_DIR: state, PRISM_REVIEW_BROWSER_ON_START: "off", PRISM_STORE_HANDOFF: "off", SHELL: "/bin/false" }
});
let ended;
app.once("exit", (code, signal) => { ended = { code, signal }; });
try {
  const [bounds] = await until("The app's window", 90, () => {
    if (ended) throw new Error(`The app ended before its window opened: ${JSON.stringify(ended)}.`);
    const windows = windowsOf(app.pid);
    return windows.length > 0 && windows;
  });
  console.log(`The window opened: ${JSON.stringify(bounds)}.`);
  if (shots) {
    await new Promise(resolve => setTimeout(resolve, 10_000));
    await mkdir(shots, { recursive: true });
    execFileSync("screencapture", ["-x", path.join(shots, "desktop-mac.png")], { stdio: "inherit" });
  }
  // The request that the Dock's Quit and a log-out send, which the app answers in desktop/app/src/macos.rs.
  assert.equal(script(`ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.pid}).terminate`), "true");
  await until("The app's end after it was asked to quit", 60, () => ended);
  assert.deepEqual(ended, { code: 0, signal: null });
  console.log("The app quit when asked.");
} finally {
  if (!ended) app.kill("SIGKILL");
}
await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
