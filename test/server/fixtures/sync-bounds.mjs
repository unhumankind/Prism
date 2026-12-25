import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { closeServers, isolateGit } from "./workspace-artifacts.mjs";

/** Isolate Git and dynamically import record-store-sync for store bounds test suites. */
export async function setupSyncBounds() {
  const environment = await isolateGit();
  const { cancelRecordSyncs, configureRecordSync, markManagedStore, readSavedConflict, syncRecordStoreNow, takeHandChanges } = await import("../../../dist/server/workflow/record-store-sync.mjs");
  configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
  test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

  // Git for Windows skips a path longer than 260 characters unless core.longpaths is on, as every store command of Prism turns it on, so this machine's Git does too.
  const git = (cwd, args) => execFileSync("git", ["-c", "core.longpaths=true", "-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1 << 26 }).toString().trim();
  const MiB = 1024 * 1024;
  const SLICE = "artifacts/plans/foo/slice.md";
  const rec = (value) => `${JSON.stringify(value)}\n`;

  async function put(root, files) {
    for (const [file, contents] of Object.entries(files)) {
      const target = path.join(root, ...file.split("/"));
      if (contents === null) { await rm(target, { force: true }); continue; }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
  }

  // This machine's change of store files, written and then taken in, as a change made by hand reaches the store.
  async function change(root, files) {
    await put(root, files);
    await takeHandChanges(root, Object.keys(files));
  }

  function push(root, message) {
    git(root, ["add", "-A"]);
    git(root, ["commit", "-q", "-m", message]);
    git(root, ["push", "-q", "origin", "main"]);
  }

  // Two machines' stores cloned from one bare remote that holds the initial files.
  async function stores(context, initial = {}) {
    const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-bounds-")));
    context.after(async () => { await closeServers(); await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
    git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    const remote = path.join(parent, "remote.git");
    git(parent, ["clone", "-q", remote, "a"]);
    const a = path.join(parent, "a");
    git(a, ["checkout", "-q", "-b", "main"]);
    await put(a, { "README.md": "Prism store\n", [SLICE]: "# Foo\n", ...initial });
    git(a, ["add", "-A"]);
    git(a, ["commit", "-q", "-m", "init"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(parent, ["clone", "-q", remote, "b"]);
    const b = path.join(parent, "b");
    assert.equal((await syncRecordStoreNow(b)).state, "ok");
    return { parent, remote, a, b };
  }

  // The largest object the store's Git holds, loose or packed, read from Git's object listing alone.
  const largestObject = (root) => Math.max(0, ...git(root, ["cat-file", "--batch-all-objects", "--batch-check=%(objectsize)"]).split("\n").filter(Boolean).map(Number));

  // Every file below the store's conflicts folder, by its path below its stamp.
  async function savedFiles(root) {
    const found = {};
    const folder = path.join(root, ".prism-sync", "conflicts");
    const visit = async (directory, relative) => {
      for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await visit(path.join(directory, entry.name), child);
        else found[child.split("/").slice(1).join("/")] = path.join(directory, entry.name);
      }
    };
    await visit(folder, "");
    return found;
  }

  // Comment file names in the form Prism writes, one per millisecond of one second's thousand.
  const commentName = (index) => `2026-11-09T10-00-00-${String(index).padStart(3, "0")}Z-${index.toString(16).padStart(8, "0")}.json`;

  return { git, MiB, SLICE, rec, put, change, push, stores, largestObject, savedFiles, commentName, markManagedStore, readSavedConflict, syncRecordStoreNow, takeHandChanges };
}
