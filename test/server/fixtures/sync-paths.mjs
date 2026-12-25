import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

/** Isolate Git/home environment and dynamically import record-store-sync for path safety tests. */
export async function setupSyncPaths() {
  // A teammate can push a tree whose entry names Git itself never writes, such as "..", because fsck is off by default; no sync may write or remove a file through such a path.
  const environment = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-paths-env-")));
  await writeFile(path.join(environment, "gitconfig"), "");
  Object.assign(process.env, {
    HOME: environment, GIT_CONFIG_GLOBAL: path.join(environment, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", PLUGIN_DATA: environment,
    GIT_AUTHOR_NAME: "Prism Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Prism Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
  });
  const { cancelRecordSyncs, configureRecordSync, syncRecordStore, takeHandChanges } = await import("../../../dist/server/workflow/record-store-sync.mjs");
  configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
  test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

  const git = (cwd, args, input) => execFileSync("git", ["-C", cwd, ...args], { input, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
  const exists = (target) => access(target).then(() => true, () => false);
  // Whether the crafted entry reached the disk. Windows finds a folder by its 8.3 short name too, so a crafted PRISM-~1 path can name the sync's
  // own folder and a file the sync wrote there; such a file holds the sync's content, not the crafted one.
  const writtenThrough = async (target, contents = "crafted\n") => {
    if (!(await exists(target))) return false;
    const text = await readFile(target, "utf8").catch(() => null);
    return text === null || text === contents;
  };
  // Whether a path is stored on disk in exactly this spelling, as folder listings show it, which a file system that ignores letter case tells apart only that way.
  async function stored(base, ...names) {
    let folder = base;
    for (const name of names) {
      if (!(await readdir(folder).catch(() => [])).includes(name)) return false;
      folder = path.join(folder, name);
    }
    return true;
  }

  // Two stores cloned from one bare remote, each one level below its own folder, so a path that climbs out of store b lands in a folder the test owns.
  async function stores(context) {
    const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-paths-")));
    context.after(() => rm(parent, { recursive: true, force: true }));
    git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    await mkdir(path.join(parent, "a"));
    await mkdir(path.join(parent, "b"));
    git(parent, ["clone", "-q", "remote.git", "a/store"]);
    const storeA = path.join(parent, "a", "store");
    git(storeA, ["checkout", "-q", "-b", "main"]);
    await mkdir(path.join(storeA, "artifacts", "plans"), { recursive: true });
    await writeFile(path.join(storeA, "artifacts", "plans", "slice.md"), "# Slice\n");
    await writeFile(path.join(storeA, "roadmap.json"), "{}\n");
    git(storeA, ["add", "."]);
    git(storeA, ["commit", "-q", "-m", "init"]);
    git(storeA, ["push", "-q", "-u", "origin", "main"]);
    git(parent, ["clone", "-q", "remote.git", "b/store"]);
    return { parent, storeA, storeB: path.join(parent, "b", "store") };
  }

  // Push from store a a commit on top of the remote's branch that adds a file at the path that names lists, part by part, built with mktree as a teammate could;
  // mode makes the entry a symbolic link (120000), whose contents are its target, or a submodule link (160000) to a commit the store does not hold.
  function pushCrafted(storeA, names, contents = "crafted\n", mode = "100644") {
    git(storeA, ["fetch", "-q", "origin"]);
    const leaf = mode === "160000" ? `160000 commit ${"1".repeat(40)}` : `${mode} blob ${git(storeA, ["hash-object", "-w", "--stdin"], contents)}`;
    let entry = `${leaf}\t${names.at(-1)}`;
    for (const name of names.slice(0, -1).reverse()) entry = `040000 tree ${git(storeA, ["mktree", "--missing"], `${entry}\n`)}\t${name}`;
    const top = names[0];
    const kept = git(storeA, ["ls-tree", "origin/main^{tree}"]).split("\n").filter((line) => line && line.split("\t")[1] !== top);
    const tree = git(storeA, ["mktree", "--missing"], `${[...kept, entry].join("\n")}\n`);
    const commit = git(storeA, ["commit-tree", tree, "-p", "origin/main", "-m", "crafted"]);
    git(storeA, ["push", "-q", "origin", `${commit}:refs/heads/main`]);
    return commit;
  }

  function isAncestor(store, commit) {
    try { execFileSync("git", ["-C", store, "merge-base", "--is-ancestor", commit, "HEAD"], { stdio: "pipe" }); return true; } catch { return false; }
  }

  return { git, exists, writtenThrough, stored, stores, pushCrafted, isAncestor, syncRecordStore, takeHandChanges };
}
