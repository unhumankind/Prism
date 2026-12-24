import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";

// A store's first publish to a remote reached by its name, as an https or ssh remote is, pushes the pinned commit and sets the branch's
// upstream, since Git's --set-upstream sets nothing for a push of a commit id.

const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, markManagedStore, syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();

test("the first publish to a remote reached by name sets the upstream and reports ok", async (context) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-publish-upstream-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["init", "-q", "-b", "main", "mine"]);
  const mine = path.join(parent, "mine");
  git(mine, ["remote", "add", "origin", remote]);
  // A receive-pack setting makes Prism reach the remote by its name, as it does for every https or ssh remote.
  git(mine, ["config", "remote.origin.receivepack", "git-receive-pack"]);
  await mkdir(path.join(mine, "initiatives", "reports"), { recursive: true });
  await writeFile(path.join(mine, "roadmap.json"), JSON.stringify({ initiatives: [] }) + "\n");
  git(mine, ["add", "-A"]);
  git(mine, ["-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "first records"]);
  markManagedStore(mine);
  const first = await syncRecordStoreNow(mine);
  assert.equal(first.state, "ok", JSON.stringify(first));
  assert.equal(git(remote, ["rev-parse", "main"]), git(mine, ["rev-parse", "HEAD"]));
  assert.equal(git(mine, ["config", "branch.main.remote"]), "origin");
  assert.equal(git(mine, ["config", "branch.main.merge"]), "refs/heads/main");
});
