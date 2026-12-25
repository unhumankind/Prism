import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pause } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/store-read-performance.md §6, §8.
// Contract: docs/plans/store-read-hardening/read-layer-startup/slice.md clauses 1 to 4.
// Preparing a store's files for syncing at the first record access keeps what the store read layer already read and the HEAD it saw,
// so a read after a later sync opens again only what that sync changed, however long the runner took in between;
// and the layer learns where HEAD points from the branch's ref file, so the first read after HEAD moved starts no Git process to ask it.

const opened = [];
for (const name of ["open", "readFile"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    opened.push(String(target));
    return original.call(this, target, ...rest);
  };
}
// Each question Prism asks Git: a process it starts, as { args }, and each line it writes to a process's input, as { args, line }, also to an object reader started before.
const asked = [];
for (const name of ["spawn", "execFile"]) {
  const original = childProcess[name];
  childProcess[name] = function (file, args, ...rest) {
    const child = original.call(this, file, args, ...rest);
    if (file !== "git" || !Array.isArray(args)) return child;
    const command = args.filter((arg, index) => !["-c", "-C"].includes(arg) && !["-c", "-C"].includes(args[index - 1]));
    asked.push({ args: command, line: null });
    const stdin = child.stdin;
    for (const method of stdin ? ["write", "end"] : []) {
      const passed = stdin[method];
      stdin[method] = function (chunk, ...more) {
        if (chunk !== undefined && chunk !== null && typeof chunk !== "function") for (const line of String(chunk).split("\n").filter(Boolean)) asked.push({ args: command, line });
        return passed.call(this, chunk, ...more);
      };
    }
    return child;
  };
}
syncBuiltinESMExports();
const environment = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-read-startup-env-")));
await writeFile(path.join(environment, "gitconfig"), "");
Object.assign(process.env, {
  HOME: environment, GIT_CONFIG_GLOBAL: path.join(environment, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", PLUGIN_DATA: environment,
  GIT_AUTHOR_NAME: "Prism Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Prism Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
});
delete process.env.CLAUDE_PLUGIN_DATA;
const { cancelRecordSyncs, configureRecordSync, syncRecordStore } = await import("../../dist/server/workflow/record-store-sync.mjs");
const { withRecordReads } = await import("../../dist/server/workflow/record-store.mjs");
const { getArtifact, updateArtifact } = await import("../../dist/server/workflow/store-artifacts.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
const config = (store) => `## Paths\n- Plans: docs/plans\n- Roadmap: docs/roadmap.md\n\n## Workspace\n- Store: ../${store}\n- Repository: project\n- Store sync: on\n`;

// Two machines whose synced stores are clones of one bare remote.
async function machines(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-read-startup-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  git(parent, "init", "-q", "--bare", "-b", "main", "remote.git");
  git(parent, "clone", "-q", "remote.git", "store-a");
  const storeA = path.join(parent, "store-a");
  git(storeA, "checkout", "-q", "-b", "main");
  await writeFile(path.join(storeA, "README.md"), "Prism records\n");
  git(storeA, "add", ".");
  git(storeA, "commit", "-q", "-m", "init");
  git(storeA, "push", "-q", "-u", "origin", "main");
  git(parent, "clone", "-q", "remote.git", "store-b");
  const project = async (name, store) => {
    const root = path.join(parent, name);
    await mkdir(path.join(root, ".prism"), { recursive: true });
    await writeFile(path.join(root, ".prism/workflow.md"), config(store));
    return root;
  };
  return { parent, storeA, storeB: path.join(parent, "store-b"), a: await project("project-a", "store-a"), b: await project("project-b", "store-b") };
}

const write = (root, file, content, expectedVersion = null) => updateArtifact({ projectRoot: root, operations: [{ op: "write", path: file, content, expectedVersion }] });
const read = (root, file) => withRecordReads(() => getArtifact({ projectRoot: root, path: file }));
// The store files a reader opened, relative to the store with / separators, leaving out Git's own data and the sync's state.
const storeFiles = (store) => opened.filter((target) => target.startsWith(store + path.sep)).map((target) => path.relative(store, target).split(path.sep).join("/"))
  .filter((relative) => !relative.startsWith(".git/") && !relative.startsWith(".prism-sync/") && !relative.endsWith(".lock"));
// The repository name check trusts its result this long, so a read after it checks the repository's registration again.
const NAME_CHECK_TRUST_MS = 5000;

test("clause 1: a read after a sync, past the name check's trust, opens again only the files the sync changed", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  const x = await write(a, "docs/plans/x/slice.md", "# X\n");
  await write(a, "docs/plans/y/slice.md", "# Y\n");
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  await read(b, "docs/plans/x/slice.md");
  await read(b, "docs/plans/y/slice.md");
  await write(a, "docs/plans/x/slice.md", "# X two\n", x.artifacts[0].version);
  await syncRecordStore(storeA);
  await pause(NAME_CHECK_TRUST_MS + 500, "a slow runner reaches the next sync after the repository name check stopped trusting its result, and the test is about that time");
  const before = git(storeB, "rev-parse", "HEAD");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  const changed = new Set(git(storeB, "diff", "--name-only", before, "HEAD").split("\n").filter(Boolean));
  assert.ok(changed.size > 0, "the sync brought the change");
  opened.length = 0;
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X two\n", "the synced change shows");
  assert.equal((await read(b, "docs/plans/y/slice.md")).content, "# Y\n");
  const outside = storeFiles(storeB).filter((relative) => !changed.has(relative));
  assert.deepEqual(outside, [], "no store file outside the sync's changes is read again, the repository's registration included");
});

test("clause 2: preparing a store at its first record access opens again no store file that the layer already read", async (context) => {
  const { a, b, storeA, storeB } = await machines(context);
  await write(a, "docs/plans/x/slice.md", "# X\n");
  assert.equal((await syncRecordStore(storeA)).state, "ok");
  assert.equal((await syncRecordStore(storeB)).state, "ok");
  await read(b, "docs/plans/x/slice.md");
  await pause(NAME_CHECK_TRUST_MS + 500, "the repository name check trusts its result for five seconds, and the test is about the read after that time");
  opened.length = 0;
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X\n");
  assert.deepEqual(storeFiles(storeB), [], "an unchanged store opens no store file again, the repository's registration included");
});

// A store whose branch moved by a commit that no Prism sync made, after the layer saw the HEAD before it.
async function movedStore(context) {
  const { b, storeB } = await machines(context);
  await write(b, "docs/plans/x/slice.md", "# X\n");
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X\n");
  git(storeB, "add", "-A");
  git(storeB, "commit", "-q", "-m", "records");
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X\n");
  await writeFile(path.join(storeB, "artifacts/plans/x/slice.md"), "# X committed\n");
  git(storeB, "commit", "-q", "-am", "change by hand");
  return { b, storeB };
}

// A question that asks Git where HEAD or the branch points: a process that resolves refs, or a request to a running reader that names HEAD or the branch alone.
const RESOLVERS = new Set(["rev-parse", "symbolic-ref", "show-ref", "for-each-ref", "name-rev"]);
const BARE_REF = /^(?:HEAD|main|refs\/heads\/main|@)(?:\^\{\w*\}|\^0)?$/;
const resolvesHead = (call) => call.line === null ? RESOLVERS.has(call.args.find((arg) => !arg.startsWith("-"))) : BARE_REF.test(call.line.trim());

test("clause 3: the first read after HEAD moved on its branch asks Git nothing to resolve HEAD", async (context) => {
  const { b } = await movedStore(context);
  asked.length = 0;
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X committed\n", "the commit's change shows");
  const resolving = asked.filter(resolvesHead).map((call) => call.line === null ? call.args.join(" ") : `${call.args.join(" ")} <- ${call.line}`);
  assert.deepEqual(resolving, [], "HEAD is resolved from the branch's ref file without Git");
});

test("clause 4: a branch whose ref Git keeps packed still shows the commit at the first read after it", async (context) => {
  const { b, storeB } = await movedStore(context);
  git(storeB, "pack-refs", "--all", "--prune");
  assert.equal(fs.existsSync(path.join(storeB, ".git/refs/heads/main")), false, "the branch's ref is packed");
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X committed\n");
  await writeFile(path.join(storeB, "artifacts/plans/x/slice.md"), "# X packed\n");
  git(storeB, "commit", "-q", "-am", "another change by hand");
  git(storeB, "pack-refs", "--all", "--prune");
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X packed\n", "a commit whose ref is packed shows");
});

test("clause 4: a detached HEAD still shows the commit at the first read after it", async (context) => {
  const { b, storeB } = await movedStore(context);
  git(storeB, "checkout", "-q", "--detach");
  await writeFile(path.join(storeB, "artifacts/plans/x/slice.md"), "# X detached\n");
  git(storeB, "commit", "-q", "-am", "a detached change by hand");
  assert.equal((await read(b, "docs/plans/x/slice.md")).content, "# X detached\n", "a commit on a detached HEAD shows");
});
