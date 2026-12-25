import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";

// A push sends the commit that the sync compared with the fetched upstream and checked, and only while the branch still points at it,
// so a commit made by hand while a sync runs, which takes no lock, is never pushed: the sync starts its attempt over and takes that commit off.
// A note of the sync folder that is a pipe or a link is not read, so it cannot hold a sync up.
const environment = await isolateGit();
const { cancelRecordSyncs, configureRecordSync, syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const STATE = "initiatives/reports/state.json";
const ROADMAP = "roadmap.json";
const rec = (value) => `${JSON.stringify(value)}\n`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const remoteText = (remote, file) => `${git(remote, ["show", `main:${file}`])}\n`;
const diskText = (store, file) => readFile(path.join(store, ...file.split("/")), "utf8").catch(() => null);
const handCommit = (store, message) => git(store, ["-c", "user.name=agent", "-c", "user.email=agent@example.invalid", "commit", "-q", "-a", "-m", message]);

async function put(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, ...file.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
}

async function ownWrite(store, file, bytes) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await put(store, { [`.prism-sync/own-writes/${stamp}-${randomBytes(4).toString("hex")}.json`]: rec({ schemaVersion: 1, files: [{ path: file, sha256: sha256(bytes) }] }) });
  await put(store, { [file]: bytes });
}

async function stores(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-pinned-push-")));
  context.after(() => rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  git(parent, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
  const remote = path.join(parent, "remote.git");
  git(parent, ["clone", "-q", remote, "other"]);
  const other = path.join(parent, "other");
  git(other, ["checkout", "-q", "-b", "main"]);
  await put(other, { [ROADMAP]: rec({ initiatives: [] }), [STATE]: rec({ step: 1 }) });
  git(other, ["add", "-A"]);
  git(other, ["commit", "-q", "-m", "records"]);
  git(other, ["push", "-q", "origin", "main"]);
  git(parent, ["clone", "-q", remote, "mine"]);
  const mine = path.join(parent, "mine");
  assert.equal((await syncRecordStoreNow(mine)).state, "ok");
  return { remote, mine };
}

test("a commit made by hand just before the push is not pushed: the sync pushes its own write and takes the commit made by hand off", async (context) => {
  const { remote, mine } = await stores(context);
  await ownWrite(mine, ROADMAP, rec({ initiatives: ["x"] }));
  let pushes = 0;
  const status = await syncRecordStoreNow(mine, {
    beforePush: async () => {
      if (pushes++) return;
      await put(mine, { [STATE]: rec({ step: "committed by hand during a sync" }) });
      handCommit(mine, "by hand");
    }
  });
  assert.equal(status.state, "ok", status.message);
  assert.ok(pushes >= 2, "the sync started its attempt over after the branch moved");
  assert.equal(remoteText(remote, ROADMAP), rec({ initiatives: ["x"] }));
  assert.equal(remoteText(remote, STATE), rec({ step: 1 }));
  assert.ok(!git(remote, ["log", "--format=%s", "main"]).split("\n").includes("by hand"), "the commit made by hand never reached the remote");
  assert.equal(git(mine, ["rev-parse", "HEAD"]), git(remote, ["rev-parse", "main"]));
  assert.equal(await diskText(mine, STATE), rec({ step: 1 }));
  assert.deepEqual(status.setAside?.map((item) => item.path), [STATE]);
  assert.equal(await diskText(mine, status.setAside[0].savedAs), rec({ step: "committed by hand during a sync" }));
});

test("a sync whose branch a commit made by hand moves before every push pushes nothing and says the branch moved", async (context) => {
  const { remote, mine } = await stores(context);
  const before = git(remote, ["rev-parse", "main"]);
  await ownWrite(mine, ROADMAP, rec({ initiatives: ["y"] }));
  let count = 0;
  const status = await syncRecordStoreNow(mine, {
    beforePush: async () => {
      await put(mine, { [STATE]: rec({ step: `by hand ${++count}` }) });
      handCommit(mine, `by hand ${count}`);
    }
  });
  assert.equal(status.state, "push_rejected", status.message);
  assert.match(status.message, /branch moved 3 times while it was synced/);
  assert.equal(git(remote, ["rev-parse", "main"]), before, "nothing was pushed");
});

test("an own-commits record that is a pipe is not read, so the sync neither waits on it nor keeps a commit it does not list", { skip: process.platform === "win32" ? "named pipes need mkfifo" : false }, async (context) => {
  const { remote, mine } = await stores(context);
  const before = git(remote, ["rev-parse", "main"]);
  await put(mine, { [STATE]: rec({ step: "by hand" }) });
  handCommit(mine, "by hand");
  await rm(path.join(mine, ".prism-sync", "own-commits.json"), { force: true });
  execFileSync("mkfifo", [path.join(mine, ".prism-sync", "own-commits.json")]);
  const status = await syncRecordStoreNow(mine);
  assert.equal(status.state, "ok", status.message);
  assert.equal(git(remote, ["rev-parse", "main"]), before);
  assert.equal(await diskText(mine, STATE), rec({ step: 1 }));
});
