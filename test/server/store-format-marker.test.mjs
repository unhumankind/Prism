import assert from "node:assert/strict";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pause } from "./fixtures/wait.mjs";
import { snapshot } from "./fixtures/repository-checkouts.mjs";
import { checkout, commitFiles, eventually, exists, git, isolateGit, notes, ok, refused, remoteFile, server, syncedWorkspace, workspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";

// A store records one store format in store-format.json at its root, and a Prism that understands an older format changes nothing in it while every read keeps working.
// PRISM_STORE_FORMAT=0 makes a process of this release understand only the stores from before store formats, so it plays the older release against the format 1 that this release's writes record.
// This release understands format 2 too, which only a person's confirmed raise records, so format 3 plays a newer release's store.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));
const RELEASE = JSON.parse(await readFile(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
const MARKER = "store-format.json";
const OLDER = { env: { PRISM_STORE_FORMAT: "0" } };

const message = ({ storeFormat, release, format }) => {
  const holds = storeFormat === null ? "holds records of a format this Prism cannot read" : `holds records of format ${storeFormat}`;
  const wrote = release === null ? "which a newer Prism wrote" : `which Prism ${release} wrote`;
  const until = release === null ? "until you update Prism" : `until you update Prism to ${release} or later`;
  return `This record store ${holds}, ${wrote}, and this Prism ${RELEASE} understands format ${format} and older, so it changes nothing in the store ${until}. Reads keep working.`;
};
const marker = (store) => readFile(path.join(store, MARKER), "utf8").then(JSON.parse, () => null);
// The files a store shares: everything but Git's folder and the machine's own sync folder.
const shared = async (store) => Object.fromEntries(Object.entries(await snapshot(store)).filter(([file]) => !file.startsWith(".prism-sync/")));
const create = (prism, slug) => prism.call("update_initiative", { initiative: slug, expectedRevision: null, operations: [{ op: "create", slug, title: "Reports", requirements: ["r.md#1"] }] });

function refusedFormat(response, expected) {
  const error = refused(response, "store_format_newer");
  assert.deepEqual(error.data, { code: "store_format_newer", heldChanges: 0, ...expected });
  assert.equal(error.message, message(expected));
  return error;
}

test("§1 §6 a write of this release records the store's format and its release once, beside the write", async (context) => {
  const machine = await workspace(context);
  const prism = await server(context, machine, await checkout(machine, "api"));
  ok(await create(prism, "reports"));
  assert.deepEqual(await marker(machine.store), { schemaVersion: 1, format: 1, release: RELEASE });
  const first = await stat(path.join(machine.store, MARKER));
  ok(await create(prism, "billing"));
  const second = await stat(path.join(machine.store, MARKER));
  assert.equal(second.mtimeMs, first.mtimeMs, "a write to a store of the process's own format leaves store-format.json as it is");
  assert.equal(second.ino, first.ino);
});

test("§3 §6 a store without store-format.json is of format 0, which a process that understands only format 0 writes without recording a format", async (context) => {
  const machine = await workspace(context);
  const older = await server(context, machine, await checkout(machine, "api"), OLDER);
  ok(await create(older, "reports"));
  assert.equal(await exists(path.join(machine.store, MARKER)), false);
  assert.equal(await exists(path.join(machine.store, "initiatives/reports/initiative.json")), true);
});

test("§7 §8 §9 a process that understands an older format refuses each writing tool whole and changes no store file", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api");
  const newer = await server(context, machine, root);
  ok(await create(newer, "reports"));
  await writeArtifact(newer, "docs/plans/foo/slice.md", "# Foo\n");
  const before = await shared(machine.store);
  const older = await server(context, machine, root, OLDER);
  const expected = { storeFormat: 1, format: 0, release: RELEASE };
  refusedFormat(await create(older, "billing"), expected);
  refusedFormat(await older.call("update_initiative", { initiative: "reports", expectedRevision: ok(await older.call("get_initiative", { initiative: "reports" })).revision, operations: [{ op: "claim", slug: "reports" }] }), expected);
  refusedFormat(await older.call("update_artifact", { operations: [{ op: "write", path: "docs/plans/bar/slice.md", content: "# Bar\n", expectedVersion: null }] }), expected);
  refusedFormat(await older.call("update_roadmap", { expectedRevision: null, operations: [{ op: "add_initiative", id: "billing", title: "Billing", intent: "Billing ships.", band: "Now", requirements: ["billing.md§1"] }] }), expected);
  assert.deepEqual(await shared(machine.store), before, "no refused call changed a store file");
});

test("§8 a store-format.json without a release names a newer Prism, and one that cannot be read names a format this Prism cannot read", async (context) => {
  const machine = await workspace(context);
  const prism = await server(context, machine, await checkout(machine, "api"));
  await writeFile(path.join(machine.store, MARKER), `${JSON.stringify({ schemaVersion: 1, format: 3 })}\n`);
  refusedFormat(await create(prism, "reports"), { storeFormat: 3, format: 2, release: null });
  await writeFile(path.join(machine.store, MARKER), "{ not json");
  refusedFormat(await create(prism, "reports"), { storeFormat: null, format: 2, release: null });
  await writeFile(path.join(machine.store, MARKER), `${JSON.stringify({ schemaVersion: 1, format: "2", release: "9.0.0" })}\n`);
  refusedFormat(await create(prism, "reports"), { storeFormat: null, format: 2, release: "9.0.0" });
  assert.equal(await exists(path.join(machine.store, "initiatives")), false);
});

test("§4 PRISM_STORE_FORMAT never raises the format a process understands", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api");
  await writeFile(path.join(machine.store, MARKER), `${JSON.stringify({ schemaVersion: 1, format: 3, release: "9.0.0" })}\n`);
  for (const value of ["3", "7", "2", "-1", "one", ""]) {
    const prism = await server(context, machine, root, { env: { PRISM_STORE_FORMAT: value } });
    refusedFormat(await create(prism, "reports"), { storeFormat: 3, format: 2, release: "9.0.0" });
  }
});

test("§5 a store's format is read from the tip of its branch when the disk holds no store-format.json", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api", { sync: "off" });
  git(machine.store, "init", "-q", "-b", "main");
  await commitFiles(machine.store, { [MARKER]: `${JSON.stringify({ schemaVersion: 1, format: 3, release: "9.0.0" })}\n` }, "newer format");
  await rm(path.join(machine.store, MARKER));
  const prism = await server(context, machine, root);
  refusedFormat(await create(prism, "reports"), { storeFormat: 3, format: 2, release: "9.0.0" });
});

test("§2 a sync shares store-format.json, and of two versions of one format the merge keeps the upstream's", async (context) => {
  const place = await syncedWorkspace(context);
  const a = await server(context, place.a, await checkout(place.a, "api"));
  ok(await create(a, "reports"));
  await eventually(() => remoteFile(place.remote, "initiatives/reports/initiative.json"));
  assert.deepEqual(JSON.parse(remoteFile(place.remote, MARKER) ?? "null"), { schemaVersion: 1, format: 1, release: RELEASE });
  // Another machine of the same format, with another release, pushes its own version of the file.
  git(place.storeB, "pull", "-q", "origin", "main");
  await commitFiles(place.storeB, { [MARKER]: `${JSON.stringify({ schemaVersion: 1, format: 1, release: "0.0.1-other" })}\n` }, "other release");
  git(place.storeB, "push", "-q", "origin", "HEAD:main");
  await writeFile(path.join(place.storeA, MARKER), `${JSON.stringify({ schemaVersion: 1, format: 1, release: "0.0.2-local" })}\n`);
  ok(await create(a, "billing"));
  await eventually(() => remoteFile(place.remote, "initiatives/billing/initiative.json"));
  assert.deepEqual(JSON.parse(remoteFile(place.remote, MARKER)), { schemaVersion: 1, format: 1, release: "0.0.1-other" });
});

test("§10 a process that refuses writes moves no checkout file into the store and renews no claim", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api");
  const newer = await server(context, machine, root, { env: { PRISM_CLAIM_RENEW_MS: "200" } });
  const created = ok(await create(newer, "reports"));
  ok(await newer.call("update_initiative", { initiative: "reports", expectedRevision: created.revision, operations: [{ op: "claim", slug: "reports" }] }));
  await writeFile(path.join(machine.store, MARKER), `${JSON.stringify({ schemaVersion: 1, format: 3, release: "9.0.0" })}\n`);
  await commitFiles(root, { "docs/plans/foo/slice.md": "# Foo\n" }, "a plan file in the checkout");
  const before = await shared(machine.store);
  await pause(1500, "claim renewals run every 200 ms here, and the check is that none of them writes the claim");
  const read = await newer.call("get_artifact", { path: "docs/plans" });
  assert.equal(read.error, undefined, read.error?.message);
  assert.deepEqual(await shared(machine.store), before, "neither a renewal nor a move changed a store file");
  assert.equal(await readFile(path.join(root, "docs/plans/foo/slice.md"), "utf8"), "# Foo\n", "the checkout's file stays where it is");
});

test("§11 reads keep working, and the first result of a process for a store it refuses names the refusal once", async (context) => {
  const machine = await workspace(context);
  const root = await checkout(machine, "api");
  const newer = await server(context, machine, root);
  ok(await create(newer, "reports"));
  await writeArtifact(newer, "docs/plans/foo/slice.md", "# Foo\n");
  const older = await server(context, machine, root, OLDER);
  const first = await older.call("get_initiative", { initiative: "reports" });
  assert.equal(ok(first).record.slices.reports.title, "Reports");
  assert.match(notes(first), new RegExp(message({ storeFormat: 1, format: 0, release: RELEASE }).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const second = await older.call("get_artifact", { path: "docs/plans/foo/slice.md" });
  assert.equal(ok(second).content, "# Foo\n");
  assert.doesNotMatch(notes(second), /changes nothing in the store/);
  // A newer release raising the store's format again is news to the process, so its next result names the refusal again.
  await writeFile(path.join(machine.store, MARKER), `${JSON.stringify({ schemaVersion: 1, format: 3, release: "9.1.0" })}\n`);
  const third = await older.call("get_roadmap", {});
  assert.equal(third.error, undefined, third.error?.message);
  assert.match(notes(third), /holds records of format 3, which Prism 9\.1\.0 wrote/);
});
