import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Deriving component dependencies from a commit stays bounded and reads only that commit:
// a manifest Prism cannot parse is skipped while the run goes on, ownership never comes from the checkout, and many manifests are read and matched in bounded time.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-dependencies-bounds-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const { deriveDependencies, resolveCommit } = await import("../../dist/server/workflow/component-dependencies.mjs");
const { closeGitReaders } = await import("../../dist/server/git.mjs");

const CONFIG = "schemaVersion: 1\nrepository: shop\ncomponents:\n  a:\n    folder: a\n  b:\n    folder: b\n";
const packageJson = (name, dependencies = []) => `${JSON.stringify({ name, version: "1.0.0", dependencies: Object.fromEntries(dependencies.map((item) => [item, "*"])) })}\n`;

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

async function repository(context, files) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-dependencies-bounds-")));
  context.after(() => { closeGitReaders(root); return rm(root, { recursive: true, force: true, maxRetries: 10 }); });
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "config", "gc.auto", "0");
  await write(root, files);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "files");
  return root;
}

async function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
}

const derive = async (root) => deriveDependencies({ root, commit: await resolveCommit(root) });
const pairs = (derived) => derived.dependencies.map((item) => [item.component, item.dependsOn]);

test("a Cargo.toml nested 200000 arrays deep is skipped with a reason, and the other manifests still give their dependencies", async (context) => {
  const root = await repository(context, {
    ".prism/workflow.yaml": CONFIG,
    "a/package.json": packageJson("a", ["b"]),
    "b/package.json": packageJson("b"),
    "fx/Cargo.toml": `x = ${"[".repeat(200000)}${"]".repeat(200000)}\n`
  });
  const derived = await derive(root);
  assert.deepEqual(pairs(derived), [["shop/a", "shop/b"]]);
  assert.equal(derived.skipped.length, 1);
  assert.equal(derived.skipped[0].path, "fx/Cargo.toml");
  assert.match(derived.skipped[0].reason, /^fx\/Cargo\.toml is not TOML that Prism can read: arrays and inline tables nested deeper than \d+ levels/);
});

test("a commit without configuration gives ownership to its root component alone, whatever the checkout's uncommitted configuration declares", async (context) => {
  const root = await repository(context, {
    "a/package.json": packageJson("a", ["b"]),
    "b/package.json": packageJson("b")
  });
  const before = await derive(root);
  await write(root, { ".prism/workflow.yaml": CONFIG });
  const after = await derive(root);
  assert.deepEqual(after, before, "the uncommitted configuration changes nothing");
  assert.deepEqual(after.declaration.declared, [], "the commit declares no components");
  assert.deepEqual(after.dependencies, [], "the root component owns both manifests, so no component depends on another");
  // Once the configuration is committed, the same manifests give the dependency.
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "configure");
  assert.deepEqual(pairs(await derive(root)), [["shop/a", "shop/b"]]);
});

test("thousands of manifests are read and matched with the same evidence as one at a time: each kept once, at most 5, and the rest counted", async (context) => {
  const count = 3000;
  const files = { ".prism/workflow.yaml": CONFIG };
  const used = [];
  for (let index = 0; index < count; index += 1) {
    const name = `lib-${String(index).padStart(4, "0")}`;
    used.push(name);
    files[`b/libs/${name}/package.json`] = packageJson(name);
  }
  // Each name is listed twice, by two manifests of a, so the evidence holds each file and name once.
  files["a/package.json"] = packageJson("a", used);
  files["a/tools/package.json"] = packageJson("a-tools", used.slice(0, 3));
  const root = await repository(context, files);
  const started = Date.now();
  const derived = await derive(root);
  const elapsed = Date.now() - started;
  assert.deepEqual(pairs(derived), [["shop/a", "shop/b"]]);
  const [dependency] = derived.dependencies;
  assert.deepEqual(dependency.evidence, used.slice(0, 5).map((name) => ({ kind: "manifest", file: "a/package.json", detail: name })));
  assert.equal(dependency.omitted, count + 3 - 5);
  assert.deepEqual(derived.skipped, []);
  assert.ok(elapsed < 20000, `deriving took ${elapsed} ms`);
});
