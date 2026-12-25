import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { anotherMachineClone, commitFiles, git, isolateGit, moveFolder, networkStore, place, pushToRemote, startApp } from "./fixtures/workspace-view.mjs";

// Requirements: docs/requirements/project-settings.md §19, §31; docs/requirements/workspace-view.md §17, §18.
// Adding a workspace over a store clone that this machine already keeps and that holds no commit, as one kept after a remove is:
// the clone ends exactly at the remote's branch, with every file it held saved, or the add is refused and the clone stays as it was.

await isolateGit();

const roadmap = (workspaceName) => `${JSON.stringify({ schemaVersion: 1, workspaceName, initiatives: [] }, null, 2)}\n`;
const WAYS = [["Connect", {}], ["Create", { create: { name: "Mine" } }]];

async function started(context) {
  const where = await place(context);
  const store = await networkStore(where, "fresh", { files: null });
  const prism = await startApp(context, where);
  await prism.grant();
  const { cloneAddedStore } = await import("../../dist/server/workflow/record-store-remote.mjs");
  const keep = async () => (await cloneAddedStore(store.url, { directory: path.join(where.app, "stores"), refuseEmpty: false })).base;
  return { where, store, prism, keep, add: (extra) => prism.post("/api/workspaces", { url: store.url, ...extra }) };
}

const refs = (repository, ...patterns) => git(repository, "for-each-ref", "--format=%(refname) %(objectname)", ...patterns);
// What a refused add may not change: the branch the clone is on, its branches and tags, its index, and its files.
const stateOf = (clone) => ({
  head: git(clone, "symbolic-ref", "HEAD"),
  refs: refs(clone, "refs/heads", "refs/tags"),
  index: git(clone, "ls-files", "--stage"),
  files: git(clone, "status", "--porcelain", "--untracked-files=all", "--", ":!.prism-sync")
});

async function savedCopies(clone) {
  const { listSavedCopies } = await import("../../dist/server/workflow/record-store-sync.mjs");
  const copies = await listSavedCopies(clone);
  return Object.fromEntries(await Promise.all(copies.map(async ({ path: file, savedAs }) => [file, await readFile(path.join(clone, ...savedAs.split("/")), "utf8")])));
}

function assertAtRemote(clone, store, branch = "main") {
  assert.equal(git(clone, "symbolic-ref", "HEAD"), `refs/heads/${branch}`);
  assert.equal(git(clone, "rev-parse", "HEAD"), git(store.bare, "rev-parse", `refs/heads/${branch}`), "the kept clone is at the remote's tip");
  assert.equal(git(clone, "status", "--porcelain", "--untracked-files=all", "--", ":!.prism-sync"), "", "the kept clone holds the remote's files and no other");
}

const nameOf = async (prism, answer) => (await prism.workspaces()).find((entry) => entry.id === answer.json.workspace.id)?.name;

for (const [way, extra] of WAYS) {
  test(`${way} over a kept empty clone answers clone_failed when the repository cannot be reached, and changes nothing`, async (context) => {
    const { store, prism, keep, add } = await started(context);
    const clone = await keep();
    const before = stateOf(clone);
    await moveFolder(store.bare, `${store.bare}.away`);
    const answer = await add(extra);
    assert.deepEqual([answer.status, answer.json?.code], [502, "clone_failed"], answer.body);
    assert.doesNotMatch(answer.json.message, /push/);
    assert.deepEqual(stateOf(clone), before);
    assert.deepEqual(await prism.workspaces(), []);
  });

  test(`${way} takes the remote's branch when the remote also holds a tag of that name, and a later write stays on it`, async (context) => {
    const { where, store, prism, keep, add } = await started(context);
    const clone = await keep();
    git(clone, "symbolic-ref", "HEAD", "refs/heads/master");
    await pushToRemote(where, store.bare, { "roadmap.json": roadmap("Theirs") }, "their workspace");
    git(store.bare, "tag", "main", "refs/heads/main");
    const answer = await add(extra);
    assert.equal(answer.status, 200, answer.body);
    assertAtRemote(clone, store);
    assert.equal(await nameOf(prism, answer), "Theirs");
    await writeFile(path.join(clone, "roadmap.json"), roadmap("Later"));
    const { syncRecordStoreNow, takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
    // A sync pushes only Prism's own writes, so the hand write is taken in as this machine's change first.
    await takeHandChanges(clone, ["roadmap.json"]);
    assert.equal((await syncRecordStoreNow(clone)).state, "ok");
    assert.equal(git(store.bare, "for-each-ref", "--format=%(refname)", "refs/heads"), "refs/heads/main");
    assert.equal(git(store.bare, "rev-list", "--count", "refs/heads/main"), "2");
  });

  test(`${way} refuses a kept clone whose own branch holds commits while its HEAD holds none, and leaves it as it was`, async (context) => {
    const { where, store, prism, keep, add } = await started(context);
    const clone = await keep();
    await commitFiles(clone, { "roadmap.json": roadmap("Unpushed") }, "work of this machine");
    git(clone, "branch", "-M", "main");
    git(clone, "symbolic-ref", "HEAD", "refs/heads/master");
    await pushToRemote(where, store.bare, { "roadmap.json": roadmap("Theirs") }, "their workspace");
    const before = stateOf(clone);
    const remote = refs(store.bare);
    const answer = await add(extra);
    assert.deepEqual([answer.status, answer.json?.code], [409, "clone_folder_taken"], answer.body);
    assert.ok(answer.json.message.includes(clone), answer.json.message);
    assert.deepEqual(stateOf(clone), before);
    assert.equal(refs(store.bare), remote, "nothing is pushed");
    assert.deepEqual(await prism.workspaces(), []);
  });

  test(`${way} saves the store files left in a kept empty clone instead of committing them`, async (context) => {
    const { where, store, prism, keep, add } = await started(context);
    const clone = await keep();
    const left = { "roadmap.json": roadmap("Leftover"), "initiatives/old/state.json": "{}\n", "README.md": "Same\n" };
    await mkdir(path.join(clone, "initiatives", "old"), { recursive: true });
    for (const [file, bytes] of Object.entries(left)) await writeFile(path.join(clone, file), bytes);
    await pushToRemote(where, store.bare, { "roadmap.json": roadmap("Theirs"), "README.md": "Same\n" }, "their workspace");
    const remote = refs(store.bare);
    const answer = await add(extra);
    assert.equal(answer.status, 200, answer.body);
    if (extra.create) assert.equal(answer.json.created, false);
    assertAtRemote(clone, store);
    assert.equal(await nameOf(prism, answer), "Theirs");
    assert.equal(git(clone, "rev-list", "--count", "--all"), "1", "no commit of the leftover files exists");
    assert.equal(refs(store.bare), remote, "nothing is pushed");
    assert.deepEqual(await savedCopies(clone), { "roadmap.json": left["roadmap.json"], "initiatives/old/state.json": left["initiatives/old/state.json"] }, "a file that the remote holds alike needs no copy");
  });
}

test("Create that makes the first commit saves the store files left in the kept clone too", async (context) => {
  const { store, prism, keep, add } = await started(context);
  const clone = await keep();
  await writeFile(path.join(clone, "roadmap.json"), roadmap("Leftover"));
  const answer = await add({ create: { name: "Exports" } });
  assert.equal(answer.status, 200, answer.body);
  assert.equal(answer.json.created, true);
  assertAtRemote(clone, store);
  assert.equal(git(store.bare, "rev-list", "--count", "--all"), "1");
  assert.equal(await nameOf(prism, answer), "Exports");
  assert.deepEqual(await savedCopies(clone), { "roadmap.json": roadmap("Leftover") });
});

test("a leftover store file above its size bound is moved into the saved copies", async (context) => {
  const { where, store, keep, add } = await started(context);
  const clone = await keep();
  const { storeFileBound } = await import("../../dist/server/workflow/record-store.mjs");
  const large = "x".repeat(storeFileBound("roadmap.json") + 1);
  await writeFile(path.join(clone, "roadmap.json"), large);
  await pushToRemote(where, store.bare, { "roadmap.json": roadmap("Theirs") }, "their workspace");
  const answer = await add({});
  assert.equal(answer.status, 200, answer.body);
  assertAtRemote(clone, store);
  assert.ok((await savedCopies(clone))["roadmap.json"] === large, "the whole file is saved");
});

test("a refused Connect to a repository that is still empty leaves the kept clone's branch and files as they were", async (context) => {
  const { store, prism, keep, add } = await started(context);
  const clone = await keep();
  await writeFile(path.join(clone, "roadmap.json"), roadmap("Leftover"));
  git(store.bare, "symbolic-ref", "HEAD", "refs/heads/trunk");
  const before = stateOf(clone);
  const answer = await add({});
  assert.deepEqual([answer.status, answer.json?.code], [409, "store_empty"], answer.body);
  assert.deepEqual(stateOf(clone), before);
  assert.deepEqual(await prism.workspaces(), []);
});

test("a kept clone whose files stay locked keeps its branch and files, and the add says so", async (context) => {
  const { where, store, prism, keep, add } = await started(context);
  const clone = await keep();
  git(clone, "symbolic-ref", "HEAD", "refs/heads/master");
  await writeFile(path.join(clone, "roadmap.json"), roadmap("Leftover"));
  await pushToRemote(where, store.bare, { "roadmap.json": roadmap("Theirs") }, "their workspace");
  const before = stateOf(clone);
  const { withFileLock } = await import("../../dist/server/workflow/artifact-store.mjs");
  const answer = await withFileLock(path.join(clone, "roadmap.json"), () => add({}));
  assert.deepEqual([answer.status, answer.json?.code], [409, "clone_not_updated"], answer.body);
  assert.deepEqual(stateOf(clone), before);
  assert.equal(await readFile(path.join(clone, "roadmap.json"), "utf8"), roadmap("Leftover"));
  assert.deepEqual(await savedCopies(clone), {});
  assert.deepEqual(await prism.workspaces(), []);
  const again = await add({});
  assert.equal(again.status, 200, again.body);
  assertAtRemote(clone, store);
});

test("a store cloned while its repository holds a tag named like its branch syncs that branch", async (context) => {
  const { where, store, prism, add } = await started(context);
  await pushToRemote(where, store.bare, { "roadmap.json": roadmap("Theirs") }, "their workspace");
  git(store.bare, "tag", "main", "refs/heads/main");
  const answer = await add({});
  assert.equal(answer.status, 200, answer.body);
  assert.equal(await nameOf(prism, answer), "Theirs");
  const [folder] = (await readdir(path.join(where.app, "stores"))).filter((name) => !name.startsWith("."));
  const clone = path.join(where.app, "stores", folder);
  await writeFile(path.join(clone, "roadmap.json"), roadmap("Later"));
  const { syncRecordStoreNow, takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
  // A sync pushes only Prism's own writes, so the hand write is taken in as this machine's change first.
  await takeHandChanges(clone, ["roadmap.json"]);
  assert.equal((await syncRecordStoreNow(clone)).state, "ok");
  assert.equal(git(store.bare, "for-each-ref", "--format=%(refname)", "refs/heads"), "refs/heads/main");
  assert.equal(git(store.bare, "rev-list", "--count", "refs/heads/main"), "2");
  // Another machine's push reaches the clone through the same branch.
  const other = anotherMachineClone(where, store.bare);
  assert.match(await readFile(path.join(other, "roadmap.json"), "utf8"), /Later/);
});
