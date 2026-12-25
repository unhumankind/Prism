import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { closeServers, isolateGit } from "./workspace-artifacts.mjs";

/** Isolate Git and dynamically import record-store sync modules before any test runs. */
export async function setupSyncTreeBound() {
  const environment = await isolateGit();
  const { cancelRecordSyncs, configureRecordSync, markManagedStore, syncRecordStoreNow, takeHandChanges } = await import("../../../dist/server/workflow/record-store-sync.mjs");
  const { STORE_TREE_FILES_MAX } = await import("../../../dist/server/workflow/record-store.mjs");
  configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
  test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

  const git = (cwd, args, input) => execFileSync("git", ["-C", cwd, ...args], { input, stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 28 }).toString().trim();
  const SLICE = "artifacts/plans/foo/slice.md";

  async function put(root, files) {
    for (const [file, contents] of Object.entries(files)) {
      const target = path.join(root, ...file.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
  }

  async function change(root, files) {
    await put(root, files);
    await takeHandChanges(root, Object.keys(files));
  }

  function push(root, message) {
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", message]);
    git(root, ["push", "-q", "origin", "main"]);
  }

  // Two machines' stores cloned from one bare remote that holds a README and one artifact.
  async function stores(context) {
    const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-tree-")));
    context.after(async () => { await closeServers(); await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
    git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    const remote = path.join(parent, "remote.git");
    git(parent, ["clone", "-q", remote, "a"]);
    const a = path.join(parent, "a");
    git(a, ["checkout", "-q", "-b", "main"]);
    await put(a, { "README.md": "Prism store\n", [SLICE]: "# Foo\n" });
    push(a, "init");
    git(parent, ["clone", "-q", remote, "b"]);
    const b = path.join(parent, "b");
    assert.equal((await syncRecordStoreNow(b)).state, "ok");
    return { parent, remote, a, b };
  }

  // Run a test with a smaller bound on a store tree's files, and the real one again after it.
  async function withTreeBound(max, run) {
    configureRecordSync({ treeFilesMax: max });
    try { return await run(); } finally { configureRecordSync({ treeFilesMax: STORE_TREE_FILES_MAX }); }
  }

  // What a sync stopped at the bound on a store tree's files leaves as it was: the branch, the checked commit, the index, and every file on disk outside Git's and the sync's own folders, with its bytes.
  async function stateOf(root) {
    const disk = {};
    const walk = async (folder) => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);
        const relative = path.relative(root, full).split(path.sep).join("/");
        if (relative === ".git" || relative === ".prism-sync") continue;
        if (entry.isDirectory()) await walk(full); else disk[relative] = await readFile(full, "utf8");
      }
    };
    await walk(root);
    const ref = (name) => { try { return git(root, ["rev-parse", "--verify", "--quiet", name]); } catch { return null; } };
    return { head: ref("HEAD"), checked: ref("refs/prism-checked/branch"), index: git(root, ["ls-files", "-s"]), disk };
  }

  // The message of a sync that stopped at the bound on a store tree's files, with the count of the tree it would push, the bound, and the fix.
  const stopAt = (files, max) => new RegExp(`^The tree that the sync would push, this machine's changes merged with the upstream's as fetched, would hold ${files} files, more than ${max}, the most files that a store's tree may hold, so the sync committed, merged, and pushed nothing, and every file stays on disk as it is\\. Remove files that the store no longer needs, on this machine or another, until it holds at most ${max}, and the next sync shares every change\\. A file removed or changed by hand reaches the store only after prism take-hand-change with its path\\.$`);
  const remoteFiles = (remote) => git(remote, ["ls-tree", "-r", "--name-only", "main"]).split("\n");

  // Whether every commit of a branch's history holds at most max files, as no sync commits a tree past the bound.
  const historyWithin = (cwd, ref, max) => git(cwd, ["rev-list", ref]).split("\n").every((commit) => git(cwd, ["ls-tree", "-r", "--name-only", commit]).split("\n").length <= max);

  // Remove files by hand: on this machine, b, each removal is then taken in as this machine's change, as the other machine's are committed by push.
  async function remove(root, files) {
    await Promise.all(files.map((file) => rm(path.join(root, ...file.split("/")))));
    if (path.basename(root) === "b") await takeHandChanges(root, files);
  }

  // A commit on a's branch that adds a folder of count empty files, built from Git's objects alone, without a work tree.
  function wideCommit(a, count) {
    const empty = git(a, ["hash-object", "-w", "--stdin"], "");
    const lines = Array.from({ length: count }, (_, n) => `100644 blob ${empty}\t${String(n).padStart(8, "0")}.md`);
    const folder = git(a, ["mktree"], `${lines.join("\n")}\n`);
    const kept = git(a, ["ls-tree", "HEAD"]).split("\n").filter((line) => !line.endsWith("\tjunk"));
    const root = git(a, ["mktree"], `${[...kept, `040000 tree ${folder}\tjunk`].join("\n")}\n`);
    return git(a, ["commit-tree", root, "-p", "HEAD", "-m", "wide"]);
  }

  return { cancelRecordSyncs, configureRecordSync, markManagedStore, syncRecordStoreNow, takeHandChanges, STORE_TREE_FILES_MAX, git, SLICE, put, change, push, stores, withTreeBound, stateOf, stopAt, remoteFiles, historyWithin, remove, wideCommit };
}
