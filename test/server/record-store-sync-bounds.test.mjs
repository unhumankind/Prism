import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkout, closeServers, notes, requirementFile, server } from "./fixtures/workspace-artifacts.mjs";
import { setupSyncBounds } from "./fixtures/sync-bounds.mjs";

const { commentName, git, largestObject, markManagedStore, MiB, push, put, readSavedConflict, rec, savedFiles, SLICE, stores, syncRecordStoreNow } = await setupSyncBounds();

for (const [file, upstream] of [["README.md", "edit"], ["README.md", "remove"], ["artifacts/plans/foo/other.md", "edit"], ["artifact-comments/plans/foo/slice.md/2026-11-09T10-00-02-000Z-0123abce.json", "remove"]]) {
  test(`a withheld ${file} of 70 MiB that the other machine's sync ${upstream === "edit" ? "edits" : "removes"} is moved aside unread as a saved copy, and every other change syncs`, { timeout: 240000 }, async (context) => {
    const { remote, a, b } = await stores(context, { [file]: file.endsWith(".json") ? rec({ text: "small" }) : "small\n" });
    await put(a, { [file]: upstream === "edit" ? (file.endsWith(".json") ? rec({ text: "edited" }) : "small\nedited\n") : null });
    push(a, upstream);
    await truncate(path.join(b, ...file.split("/")), 70 * MiB);
    const before = await lstat(path.join(b, ...file.split("/")));
    await put(b, { [SLICE]: "# Foo\n\nChanged on b.\n" });
    const status = await syncRecordStoreNow(b);
    assert.equal(status.state, "conflicts", JSON.stringify(status));
    assert.ok(git(remote, ["show", `main:${SLICE}`]).includes("Changed on b."), "this machine's other change reaches the remote");
    assert.deepEqual(status.conflicts.map((conflict) => conflict.path), [file], "the withheld file is named as a saved copy");
    assert.match(status.message, /this machine's versions are saved/, status.message);
    const saved = (await savedFiles(b))[file];
    assert.ok(saved, "the saved copy sits in the conflicts folder");
    const copy = await lstat(saved);
    assert.equal(copy.size, 70 * MiB, "and holds the whole local file");
    assert.equal(copy.ino, before.ino, "which a rename moved there, so its bytes were never read");
    assert.ok(largestObject(b) < MiB, "and no Git object of this machine holds the file");
    assert.equal(await readFile(path.join(b, ...file.split("/")), "utf8").catch(() => null), upstream === "edit" ? git(a, ["show", `HEAD:${file}`]) + "\n" : null, "the store holds the other machine's version");
    const again = await syncRecordStoreNow(b);
    assert.equal(again.state, "ok", JSON.stringify(again));
  });
}

test("a withheld file of 70 MiB whose path the other machine leaves alone stays where it is, unread, and out of Git", { timeout: 240000 }, async (context) => {
  const { remote, a, b } = await stores(context);
  await put(a, { "artifacts/plans/foo/other.md": "# Other\n" });
  push(a, "other");
  await truncate(path.join(b, "README.md"), 70 * MiB);
  const before = await lstat(path.join(b, "README.md"));
  await put(b, { [SLICE]: "# Foo\n\nChanged on b.\n" });
  const status = await syncRecordStoreNow(b);
  assert.equal(status.state, "ok", JSON.stringify(status));
  assert.deepEqual(status.withheld.map((entry) => entry.path), ["README.md"]);
  assert.match(status.message, /Every other change synced as usual/, status.message);
  assert.equal((await lstat(path.join(b, "README.md"))).ino, before.ino, "the file stays on disk as it was");
  assert.deepEqual(await savedFiles(b), {}, "and nothing is saved");
  assert.ok(largestObject(b) < MiB, "and no Git object of this machine holds it");
  assert.equal(git(remote, ["show", "main:README.md"]), "Prism store");
});

test("a sync refuses to push a README above 1 MiB that a commit made by hand put on the branch, names it, and syncs again once the commit is taken off as the message says", { timeout: 240000 }, async (context) => {
  const { remote, a, b } = await stores(context);
  await truncate(path.join(b, "README.md"), 2 * MiB);
  git(b, ["add", "--", "README.md"]);
  git(b, ["commit", "-q", "-m", "by hand"]);
  await put(b, { [SLICE]: "# Foo\n\nChanged on b.\n" });
  const status = await syncRecordStoreNow(b);
  assert.equal(status.state, "merge_failed", JSON.stringify(status));
  assert.match(status.message, /The store's branch holds "README\.md", which holds 2097152 bytes, above the 1 MiB/, status.message);
  const tip = git(b, ["rev-parse", "@{upstream}"]);
  assert.ok(status.message.includes(`run git reset --soft ${tip} in the store, which keeps every file on disk and moves the branch back to the tip of the remote's branch`), `the message says how to take the commit off: ${status.message}`);
  assert.doesNotMatch(status.message, /Every other change synced/, "and never claims that the other changes synced");
  assert.match(status.message, /committed on this machine only/, status.message);
  assert.equal(git(remote, ["cat-file", "-s", "main:README.md"]), "12", "the remote never takes the file");
  await put(a, { "artifacts/plans/foo/other.md": "# Other\n" });
  push(a, "other");
  git(b, ["reset", "-q", "--soft", tip]);
  const fixed = await syncRecordStoreNow(b);
  assert.equal(fixed.state, "ok", JSON.stringify(fixed));
  assert.deepEqual(fixed.withheld.map((entry) => entry.path), ["README.md"], "the file stays withheld while it is above its bound");
  assert.ok(git(remote, ["show", `main:${SLICE}`]).includes("Changed on b."), "and every other change reaches the remote");
  assert.equal(git(remote, ["cat-file", "-s", "main:README.md"]), "12");
});

test("a sync refuses to push a commit made by hand that the remote lacks and that holds a file above its bound, also when a later commit shrinks it again", { timeout: 240000 }, async (context) => {
  const { remote, b } = await stores(context);
  await truncate(path.join(b, "README.md"), 2 * MiB);
  git(b, ["add", "--", "README.md"]);
  git(b, ["commit", "-q", "-m", "by hand"]);
  await writeFile(path.join(b, "README.md"), "Prism store\n");
  git(b, ["add", "--", "README.md"]);
  git(b, ["commit", "-q", "-m", "by hand again"]);
  const status = await syncRecordStoreNow(b);
  assert.equal(status.state, "merge_failed", JSON.stringify(status));
  assert.match(status.message, /A commit of the store's branch that the remote does not hold yet holds "README\.md", which holds 2097152 bytes/, status.message);
  assert.ok(status.message.includes(`run git reset --soft ${git(b, ["rev-parse", "@{upstream}"])} in the store`), status.message);
  assert.equal(git(remote, ["rev-list", "--count", "main"]), "1", "the remote takes none of those commits");
});

// A location whose artifact, identity, and status record paths fit the 512-byte store path bound while a comment path below it does not.
const W = "requirements/billing.md";
const LONG = `repositories/${"r".repeat(140)}/components/${"c".repeat(140)}/requirements/${"f".repeat(150)}.md`;
const CNAME = "2026-11-09T10-00-02-000Z-0123abce.json";
const artifact = (location) => ({ [`artifacts/${location}`]: requirementFile("X"), [`artifact-identity/${location}`]: rec({ id: "1".repeat(32) }), [`artifact-status/${location}/status.json`]: rec({ status: "Draft" }) });
const gone = (location) => ({ [`artifacts/${location}`]: null, [`artifact-identity/${location}`]: null, [`artifact-status/${location}/status.json`]: null });
const comment = (text) => rec({ location: W, version: `sha256:${"0".repeat(64)}`, line: 1, text, author: { name: "Ada", host: "vm" }, at: "2026-11-09T10:00:02.000Z", entry: "a".repeat(32), by: { name: "Ada", email: null, checkout: "c" }, via: "review-app" });

for (const mover of ["this machine", "the other machine"]) {
  test(`a comment whose path would be too long where ${mover} moved its artifact is saved and named for that cause, with the artifact's new location, and never as a removal`, { timeout: 240000 }, async (context) => {
    const { parent, a, b } = await stores(context, artifact(W));
    assert.ok(`artifact-comments/${LONG}/${CNAME}`.length > 512 && `artifact-status/${LONG}/status.json`.length <= 512);
    const [commenter, moving] = mover === "this machine" ? [a, b] : [b, a];
    await put(commenter, { [`artifact-comments/${W}/${CNAME}`]: comment("from the commenter") });
    await put(moving, { ...gone(W), ...artifact(LONG) });
    push(a, mover === "this machine" ? "comment" : "move");
    const synced = await syncRecordStoreNow(b);
    assert.equal(synced.state, "conflicts", JSON.stringify(synced));
    assert.deepEqual(synced.conflicts.map((conflict) => [conflict.path, conflict.tooLongAt, Boolean(conflict.theirs)]), [[`artifact-comments/${W}/${CNAME}`, LONG, mover === "this machine"]]);
    assert.doesNotMatch(synced.message, /removal stands|this machine removed/, synced.message);
    assert.ok(synced.message.includes(`${mover === "this machine" ? "the other machine's" : "this machine's"} change to a file of a moved artifact is saved, because its path would hold a name of more than 200 bytes or more than 512 bytes in all`), synced.message);
    assert.ok(synced.message.includes(`at the artifact's new location "artifacts/${LONG}"`), synced.message);
    assert.ok(git(b, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").includes(`artifacts/${LONG}`), "the store keeps the artifact at its new location");
    const machine = { parent, storeSetting: "../b", app: path.join(parent, "app-b"), sync: "on" };
    const prism = await server(context, machine, await checkout(machine, "api"));
    const said = notes(await prism.call("get_artifact", {}));
    await closeServers();
    assert.doesNotMatch(said, /had removed|holds no such artifact/, said);
    assert.match(said, /because its path at the artifact's new location would hold a name of more than 200 bytes/, said);
    assert.ok(said.includes(`${"f".repeat(150)}.md in scope ${"r".repeat(140)}/${"c".repeat(140)}`) || said.includes(`artifacts/${LONG}`), `the note names the artifact's new location: ${said}`);
    assert.ok(said.includes(`a comment on line 1: "from the commenter" (${mover === "this machine" ? "the other machine's" : "this machine's"} version: `), said);
  });
}

test("a saved record copy above its kind's bound, or one that is a link, is named by its size and never read, while a copy within the bound reads as text", async (context) => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-saved-read-")));
  context.after(() => rm(base, { recursive: true, force: true }));
  const stamp = "2026-11-10T14-22-55-187Z";
  const folder = path.join(base, ".prism-sync", "conflicts", stamp);
  await put(folder, { "roadmap.json": "", "initiatives/a/initiative.json": rec({ title: "saved" }) });
  await truncate(path.join(folder, "roadmap.json"), 70 * MiB);
  await put(base, { "roadmap.json": rec({ current: true }), "initiatives/a/initiative.json": rec({ title: "current" }), "elsewhere.json": rec({ secret: true }) });
  await mkdir(path.join(folder, "initiatives", "b"), { recursive: true });
  await symlink(path.join(base, "elsewhere.json"), path.join(folder, "initiatives", "b", "initiative.json"));
  const over = await readSavedConflict(base, `.prism-sync/conflicts/${stamp}/roadmap.json`);
  assert.deepEqual(over, { path: "roadmap.json", saved: null, current: rec({ current: true }), tooLarge: { saved: 70 * MiB }, bound: MiB });
  const linked = await readSavedConflict(base, `.prism-sync/conflicts/${stamp}/initiatives/b/initiative.json`);
  assert.equal(linked.saved, null, "a link is not followed");
  assert.deepEqual(linked.tooLarge, { saved: null });
  assert.deepEqual(await readSavedConflict(base, `.prism-sync/conflicts/${stamp}/initiatives/a/initiative.json`), { path: "initiatives/a/initiative.json", saved: rec({ title: "saved" }), current: rec({ title: "current" }) });
});

test("a comment file above its bound that a full comment folder leaves no room for is moved aside unread as a saved comment, and the sync goes on", { timeout: 240000 }, async (context) => {
  const { remote, a, b } = await stores(context);
  const folder = "artifact-comments/plans/foo/slice.md";
  await put(a, Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`${folder}/${commentName(index)}`, rec({ index })])));
  push(a, "a thousand comments");
  const big = `${folder}/2026-11-09T11-00-00-000Z-0badf00d.json`;
  await put(b, { [big]: "", [SLICE]: "# Foo\n\nChanged on b.\n" });
  await truncate(path.join(b, ...big.split("/")), 70 * MiB);
  const before = await lstat(path.join(b, ...big.split("/")));
  const status = await syncRecordStoreNow(b);
  assert.notEqual(status.state, "merge_failed", JSON.stringify(status));
  assert.ok(git(remote, ["show", `main:${SLICE}`]).includes("Changed on b."), "this machine's other change reaches the remote");
  assert.equal(await lstat(path.join(b, ...big.split("/"))).catch(() => null), null, "the file leaves the full comment folder");
  const saved = (await savedFiles(b))[big];
  assert.ok(saved, "and is saved");
  assert.equal((await lstat(saved)).ino, before.ino, "by a move, so no byte of it was read");
  assert.ok(largestObject(b) < MiB, "and no Git object holds it");
});

test("a store with no commits yet that takes the remote's branch moves a local file above its bound aside unread before the remote's version replaces it", { timeout: 240000 }, async (context) => {
  const { parent, remote } = await stores(context);
  const fresh = path.join(parent, "fresh");
  await mkdir(fresh);
  git(fresh, ["init", "-q", "-b", "main"]);
  git(fresh, ["remote", "add", "origin", remote]);
  await put(fresh, { "README.md": "" });
  await truncate(path.join(fresh, "README.md"), 70 * MiB);
  const before = await lstat(path.join(fresh, "README.md"));
  markManagedStore(fresh);
  const status = await syncRecordStoreNow(fresh);
  assert.equal(status.state, "conflicts", JSON.stringify(status));
  assert.deepEqual(status.conflicts.map((conflict) => conflict.path), ["README.md"]);
  assert.equal(await readFile(path.join(fresh, "README.md"), "utf8"), "Prism store\n", "the store holds the remote's README");
  assert.equal((await lstat((await savedFiles(fresh))["README.md"])).ino, before.ino, "and this machine's is saved by a move, unread");
  assert.ok(largestObject(fresh) < MiB, "and no Git object holds it");
  assert.equal(git(fresh, ["rev-parse", "HEAD"]), git(remote, ["rev-parse", "main"]), "the branch takes the remote's");
});
