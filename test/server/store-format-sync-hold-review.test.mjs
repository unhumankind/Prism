import assert from "node:assert/strict";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { checkout, exists, git, isolateGit, notes, ok, remoteFile, server, syncedWorkspace } from "./fixtures/workspace-artifacts.mjs";

// What a release that understands a newer store format reports of the local changes that an older release held:
// a held change counts as applied only where the pushed store holds this machine's version, or its removal, and each other one is saved with a reason and a copy.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));
const RELEASE = JSON.parse(await readFile(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
const { cancelRecordSyncs, configureRecordSync, syncRecordStore, takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
const { forgetMigrations } = await import("../../dist/server/workflow/record-store.mjs");
const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
test.after(() => cancelRecordSyncs());

const older = () => { process.env.PRISM_STORE_FORMAT = "0"; };
const current = () => { delete process.env.PRISM_STORE_FORMAT; };
const create = (projectRoot, slug, title = "Reports") => updateInitiative({ projectRoot, initiative: slug, expectedRevision: null, operations: [{ op: "create", slug, title, requirements: ["r.md#1"] }] });
const diskFile = (store, file) => readFile(path.join(store, file), "utf8").catch(() => null);
const HELD_NOTE = /kept while the store needed a newer Prism/;
const counted = (heldIn) => heldIn.applied + heldIn.saved.length;

// Machine b, of the older release, makes two changes; machine a, of this release, then pushes format 1 with its own version of one of them, and b's sync holds its changes.
async function heldStore(context) {
  forgetMigrations();
  const place = await syncedWorkspace(context);
  const rootA = await checkout(place.a, "api");
  const rootB = await checkout(place.b, "web");
  older();
  await create(rootB, "web-work");
  await create(rootB, "shared", "Shared from b");
  current();
  await create(rootA, "shared", "Shared from a");
  assert.equal((await syncRecordStore(place.storeA)).state, "ok");
  older();
  const held = await syncRecordStore(place.storeB);
  assert.equal(held.state, "format_newer");
  return { place, rootA, rootB, held };
}

test("a hold of no local change records nothing brought in, and no server names a held-in note", async (context) => {
  forgetMigrations();
  const place = await syncedWorkspace(context);
  const rootA = await checkout(place.a, "api");
  const rootB = await checkout(place.b, "web");
  current();
  assert.equal((await syncRecordStore(place.storeB)).state, "ok");
  assert.equal((await syncRecordStore(place.storeA)).state, "ok");
  await create(rootA, "upstream-work");
  assert.equal((await syncRecordStore(place.storeA)).state, "ok");
  older();
  const held = await syncRecordStore(place.storeB);
  assert.equal(held.state, "format_newer");
  assert.equal(held.heldChanges, 0);
  assert.equal(await exists(path.join(place.storeB, ".prism-sync", "held.json")), false);
  current();
  const synced = await syncRecordStore(place.storeB);
  assert.equal(synced.state, "ok", synced.message);
  assert.equal(synced.heldIn, undefined);
  assert.equal(await exists(path.join(place.storeB, ".prism-sync", "held-in.json")), false);
  const prism = await server(context, place.b, rootB);
  const first = await prism.call("get_roadmap", {});
  ok(first);
  assert.doesNotMatch(notes(first), HELD_NOTE);
});

test("a bring-in that stops after its merge and before its push reports the saved held change as saved once a later sync pushes", async (context) => {
  const { place, held } = await heldStore(context);
  current();
  const stopped = await syncRecordStore(place.storeB, { beforePush: () => { throw new Error("stop before the push"); } });
  assert.notEqual(stopped.state, "ok");
  assert.equal(stopped.heldIn, undefined);
  const brought = await syncRecordStore(place.storeB);
  assert.ok(["ok", "conflicts"].includes(brought.state), brought.message);
  assert.equal(counted(brought.heldIn), held.heldChanges, "every held change is applied or saved");
  assert.deepEqual(brought.heldIn.saved.map(({ path: file, reason }) => [file, reason]), [["initiatives/shared/initiative.json", "the upstream changed the same record"]]);
  assert.match(await diskFile(place.storeB, brought.heldIn.saved[0].savedAs), /Shared from b/);
  assert.doesNotMatch(remoteFile(place.remote, "initiatives/shared/initiative.json"), /Shared from b/, "machine b's version did not reach the store");
});

test("a held local removal that the merge undid is saved, naming the conflict folder that notes it, and does not count as applied", async (context) => {
  forgetMigrations();
  const place = await syncedWorkspace(context);
  const rootA = await checkout(place.a, "api");
  const rootB = await checkout(place.b, "web");
  older();
  await create(rootB, "gone", "Gone");
  assert.equal((await syncRecordStore(place.storeB)).state, "ok");
  current();
  assert.equal((await syncRecordStore(place.storeA)).state, "ok");
  older();
  await rm(path.join(place.storeB, "initiatives", "gone", "initiative.json"));
  await takeHandChanges(place.storeB, ["initiatives/gone/initiative.json"]);
  current();
  const record = path.join(place.storeA, "initiatives", "gone", "initiative.json");
  await writeFile(record, (await readFile(record, "utf8")).replace("\"Gone\"", "\"Gone on a\""));
  await takeHandChanges(place.storeA, [record]);
  await create(rootA, "raise-format");
  assert.equal((await syncRecordStore(place.storeA)).state, "ok");
  assert.match(remoteFile(place.remote, "initiatives/gone/initiative.json"), /Gone on a/);
  older();
  const held = await syncRecordStore(place.storeB);
  assert.equal(held.state, "format_newer");
  current();
  const brought = await syncRecordStore(place.storeB);
  assert.ok(["ok", "conflicts"].includes(brought.state), brought.message);
  assert.equal(counted(brought.heldIn), held.heldChanges);
  const removal = brought.heldIn.saved.find((entry) => entry.path === "initiatives/gone/initiative.json");
  assert.ok(removal, JSON.stringify(brought.heldIn));
  assert.equal(removal.reason, "the upstream changed the same record");
  assert.match(removal.savedAs, /^\.prism-sync\/conflicts\/[^/]+$/);
  assert.ok(await exists(path.join(place.storeB, removal.savedAs)));
  assert.match(remoteFile(place.remote, "initiatives/gone/initiative.json"), /Gone on a/, "the upstream's change stands in the store");
});

test("a held store-format.json that the upstream's version replaced is saved with a copy of this machine's version", async (context) => {
  forgetMigrations();
  const place = await syncedWorkspace(context);
  const rootA = await checkout(place.a, "api");
  await checkout(place.b, "web");
  older();
  await writeFile(path.join(place.storeB, "store-format.json"), `${JSON.stringify({ schemaVersion: 1, format: 1, release: "0.0.1" })}\n`);
  current();
  await takeHandChanges(place.storeB, ["store-format.json"]);
  await create(rootA, "raise-format");
  assert.equal((await syncRecordStore(place.storeA)).state, "ok");
  older();
  const held = await syncRecordStore(place.storeB);
  assert.equal(held.state, "format_newer");
  current();
  const brought = await syncRecordStore(place.storeB);
  assert.ok(["ok", "conflicts"].includes(brought.state), brought.message);
  assert.equal(counted(brought.heldIn), held.heldChanges);
  const format = brought.heldIn.saved.find((entry) => entry.path === "store-format.json");
  assert.ok(format, JSON.stringify(brought.heldIn));
  assert.equal(format.reason, "the upstream changed the same record");
  assert.match(await diskFile(place.storeB, format.savedAs), /0\.0\.1/, "the saved copy holds machine b's version");
  assert.equal(JSON.parse(remoteFile(place.remote, "store-format.json")).release, RELEASE, "the store keeps the upstream's version");
});

test("the held-in note is named by one Prism server of the machine, and a server started later names it no more", async (context) => {
  const { place, rootB } = await heldStore(context);
  current();
  const brought = await syncRecordStore(place.storeB);
  assert.ok(brought.heldIn);
  const first = await server(context, place.b, rootB);
  const named = await first.call("get_roadmap", {});
  ok(named);
  assert.match(notes(named), HELD_NOTE);
  const later = await server(context, place.b, rootB);
  const again = await later.call("get_roadmap", {});
  ok(again);
  assert.doesNotMatch(notes(again), HELD_NOTE);
  assert.ok((await readdir(path.join(place.storeB, ".prism-sync"))).includes("held-in-named.json"));
});

test("a held record that this machine changed again before the bring-in, and that the upstream never changed, counts as applied with no copy saved", async (context) => {
  const { place, held } = await heldStore(context);
  current();
  const record = path.join(place.storeB, "initiatives", "web-work", "initiative.json");
  await writeFile(record, (await readFile(record, "utf8")).replace("\"Reports\"", "\"Reports v2\""));
  await takeHandChanges(place.storeB, [record]);
  const conflicts = async () => (await readdir(path.join(place.storeB, ".prism-sync", "conflicts")).catch(() => [])).length;
  const brought = await syncRecordStore(place.storeB);
  assert.ok(["ok", "conflicts"].includes(brought.state), brought.message);
  assert.match(remoteFile(place.remote, "initiatives/web-work/initiative.json"), /Reports v2/, "this machine's latest version reached the store");
  assert.equal(counted(brought.heldIn), held.heldChanges);
  assert.deepEqual(brought.heldIn.saved.map(({ path: file }) => file), ["initiatives/shared/initiative.json"], JSON.stringify(brought.heldIn));
  assert.equal(brought.heldIn.applied, held.heldChanges - 1);
  assert.equal(await conflicts(), 1, "only the merge's own saved copy is in the conflicts folder");
});
