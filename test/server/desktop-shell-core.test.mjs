import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The desktop shell's policy crate, desktop/core, is tested by its own Rust tests in desktop/core/tests/contract.rs and
// desktop/core/tests/shell.rs, the shell's behavior driven by a fake entry's lines, which this file runs
// with cargo. It runs in CI's desktop job, which sets PRISM_REQUIRE_DESKTOP; elsewhere it skips when cargo is not installed.
// Clauses are those of the local-alpha contract.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
let cargo = false;
try {
  execFileSync("cargo", ["--version"], { stdio: "ignore", shell: process.platform === "win32" });
  cargo = true;
} catch {}
if (!cargo && process.env.PRISM_REQUIRE_DESKTOP === "1") throw new Error("PRISM_REQUIRE_DESKTOP is 1, but cargo is not installed; install Rust with rustup");
const skip = cargo ? false : "cargo is not installed; install Rust with rustup to test the desktop shell";

test("§25 §26 §27 §28 §29 §30 §31 §32 the shell's policy crate passes its contract and shell tests", { skip, timeout: 900000 }, async () => {
  const result = await new Promise((resolve) => execFile("cargo", ["test", "--locked", "--manifest-path", "desktop/core/Cargo.toml", "--test", "contract", "--test", "shell"], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" }, (error, stdout, stderr) => resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr })));
  assert.equal(result.code, 0, `${result.stdout}\n${result.stderr}`);
  const results = [...result.stdout.matchAll(/test result: ok\. ([1-9]\d*) passed; 0 failed/g)];
  assert.equal(results.length, 2, "both test files ran and passed");
});

test("§25 the policy crate depends on no Tauri crate, so its tests need no window system", async () => {
  const { readFile } = await import("node:fs/promises");
  const manifest = await readFile(new URL("../../desktop/core/Cargo.toml", import.meta.url), "utf8");
  assert.match(manifest, /^name = "prism-desktop-core"$/m);
  assert.doesNotMatch(manifest, /tauri/i);
  const shard = await import("../../scripts/test-shard.mjs");
  assert.ok(shard.DESKTOP_FILES.includes("desktop-shell-core.test.mjs"), "the desktop job runs this file");
});
