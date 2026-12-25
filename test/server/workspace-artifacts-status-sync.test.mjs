import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createInitiative } from "./fixtures/repository-checkouts.mjs";
import { answerGate, checkout, closeServers, eventually, git, isolateGit, notes, ok, refused, remoteFile, requirementFile, reviewBrowser, server, today, version, workspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { answer, atHead, BASE_FILES, FILE, headTree, IDENTITY, identityAt, identityFile, LATER, LATER_ID, laterNotes, MiB, OLD_ID, pendingApprovals, project, push, put, rawStores, recentChanges, record, remoteTree, savedBelow, savedCopies, sized, twoMachines } from "./fixtures/workspace-artifacts-status.mjs";

// Contract clauses 25, 31, and 38 of the workspace-artifacts design: status record sync, move/remove conflicts, identity preservation, accepted version reads, and store size bounds.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));
const { syncRecordStoreNow, unsafeStoreEntry } = await import("../../dist/server/workflow/record-store-sync.mjs");

test("clauses 25 and 31: an approval answered on one machine while another moves the requirement lands on the moved requirement and its status record on both machines", { timeout: 240000 }, async (context) => {
  const { machines, onA, onB, reviewA, created, gate } = await twoMachines(context);
  const before = await identityAt(machines.storeB, "requirements/billing.md");
  assert.match(before?.id ?? "", IDENTITY, "creating the requirement wrote its identity, which machine b pulled");
  const moved = ok(await onB.call("update_artifact", { operations: [{ op: "move_scope", path: FILE, expectedVersion: created.version, scope: "repository" }] })).artifacts[0];
  assert.equal(moved.scope.label, "api");
  assert.deepEqual(await identityAt(machines.storeB, "repositories/api/requirements/billing.md"), before, "the move takes the identity to the new location");
  assert.equal(await identityAt(machines.storeB, "requirements/billing.md"), null, "and leaves none at the old location");
  assert.deepEqual(await readdir(path.join(machines.storeB, "artifact-comments", "requirements", "billing.md")).catch(() => []), [], "the move leaves no forward or other file at the old location");
  await eventually(() => remoteFile(machines.remote, "artifact-status/repositories/api/requirements/billing.md/status.json") !== null, 40000, "the move reaching the remote");

  // The person on machine a approves on the page they have open, whose store still holds the requirement and its gate in the workspace scope.
  const answered = await answerGate(reviewA, { id: gate, choice: "approve" });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const approvedText = requirementFile("Billing", "Approved", today());
  const landed = (read) => read.scope.label === "api" && read.status === "Approved" && read.content === approvedText ? read : null;
  for (const [machine, prism] of [["a", onA], ["b", onB]]) {
    const read = await eventually(async () => landed(ok(await prism.call("get_artifact", { path: FILE }))), 90000, `machine ${machine} showing the approval on the moved requirement`);
    assert.equal(read.statusMismatch, undefined, "the written and the recorded status agree");
    assert.equal(read.approval.gate, gate);
    assert.equal(read.approval.by.name, "Ada Reviewer");
    assert.equal(read.latestAnswer.entry, answered.body.applied.id);
    assert.equal(read.acceptedVersion, version(approvedText));
    assert.equal(read.changedSinceAccepted, false);
  }
  await eventually(() => remoteFile(machines.remote, "artifacts/repositories/api/requirements/billing.md") === approvedText.trimEnd(), 40000, "the approved requirement reaching the remote");
  const tree = remoteTree(machines.remote);
  assert.equal(tree.includes("artifacts/requirements/billing.md"), false, "the requirement stays moved");
  assert.equal(tree.includes("artifact-status/requirements/billing.md/status.json"), false, "no status record stays at the old location");
  assert.deepEqual(await savedCopies(machines.storeA), [], "nothing was saved aside on machine a");
  assert.deepEqual(await savedCopies(machines.storeB), [], "nothing was saved aside on machine b");
  const recent = (await recentChanges(reviewA)).filter((entry) => entry.id === answered.body.applied.id);
  assert.deepEqual(recent.map((entry) => [entry.artifact.path, entry.artifact.scope.label]), [[FILE, "api"]], "recent changes name the scope that holds the requirement");
  assert.deepEqual(await pendingApprovals(reviewA), [], "the answered gate has left Needs you");
});

test("clauses 25 and 31: when the moved requirement's status record also changed, the upstream record stays, the approval's record is saved and named, and neither is lost", { timeout: 240000 }, async (context) => {
  const { machines, onA, onB, reviewA, created, gate } = await twoMachines(context);
  ok(await onB.call("update_artifact", { operations: [{ op: "move_scope", path: FILE, expectedVersion: created.version, scope: "repository" }] }));
  const second = ok(await onB.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Asked again after the move." }] })).artifacts[0].gate;
  await eventually(() => (remoteFile(machines.remote, "artifact-status/repositories/api/requirements/billing.md/status.json") ?? "").includes(second), 40000, "the move and the new gate reaching the remote");

  const answered = await answerGate(reviewA, { id: gate, choice: "approve" });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const [saved] = await eventually(async () => {
    const copies = (await savedCopies(machines.storeA)).filter((file) => file.includes("artifact-status"));
    return copies.length ? copies : null;
  }, 90000, "machine a's sync saving its status record aside");
  const local = JSON.parse(await readFile(saved, "utf8"));
  assert.equal(local.status, "Approved", "the saved copy holds machine a's answered record");
  assert.equal(local.closed.find((item) => item.id === gate)?.answer?.entry, answered.body.applied.id);

  // Every result of machine a's server after the save is kept, since the first of them is the next result, which names the saved copy once.
  const resultsOfA = [];
  const approvedText = requirementFile("Billing", "Approved", today());
  for (const [machine, prism] of [["a", onA], ["b", onB]]) {
    const read = await eventually(async () => {
      const response = await prism.call("get_artifact", { path: FILE });
      if (prism === onA) resultsOfA.push(response);
      const value = ok(response);
      return value.scope.label === "api" && value.content === approvedText ? value : null;
    }, 90000, `machine ${machine} showing the merged requirement`);
    assert.equal(read.status, "Draft", "the upstream status record stays");
    assert.deepEqual([read.statusMismatch?.written, read.statusMismatch?.recorded], ["Approved", "Draft"], "the approval's status lines merged into the file and are reported against the kept record");
  }
  const tree = remoteTree(machines.remote);
  assert.equal(tree.includes("artifact-status/requirements/billing.md/status.json"), false, "no status record stays at the old location");
  assert.ok((remoteFile(machines.remote, "artifact-status/repositories/api/requirements/billing.md/status.json") ?? "").includes(second), "the moved requirement keeps its new gate");

  // The first result of machine a's server after the save names the record's file, its scope, and the saved copy, and no later result names it again.
  const later = await onA.call("get_artifact", {});
  ok(later);
  resultsOfA.push(later);
  const naming = resultsOfA.filter((response) => notes(response).includes(saved));
  assert.equal(naming.length, 1, "exactly one result names the saved copy");
  assert.equal(naming[0], resultsOfA[0], "the first result after the save names it");
  const reported = notes(naming[0]);
  assert.ok(reported.includes(FILE), "the next result names the requirement's path");
  assert.match(reported, /workspace|api/, "the next result names the scope");
});

for (const [moving, how] of [[false, "at its own path"], [true, "after moving it to another scope"]]) {
  test(`clauses 25 and 31: an approval answered on one machine on a requirement that another machine removed and then wrote again ${how} reaches no later file, and is saved and named`, { timeout: 240000 }, async (context) => {
    const { machines, onA, onB, reviewA, created, gate } = await twoMachines(context);
    const location = moving ? "repositories/api/requirements/billing.md" : "requirements/billing.md";
    const removedIdentity = await identityAt(machines.storeB, "requirements/billing.md");
    let current = created.version;
    if (moving) current = ok(await onB.call("update_artifact", { operations: [{ op: "move_scope", path: FILE, expectedVersion: current, scope: "repository" }] })).artifacts[0].version;
    ok(await onB.call("update_artifact", { operations: [{ op: "remove", path: FILE, expectedVersion: current }] }));
    assert.equal(await identityAt(machines.storeB, location), null, "the removal removes the identity");
    const later = ok(await onB.call("update_artifact", { operations: [{ op: "write", path: FILE, content: LATER, expectedVersion: null, ...(moving ? { scope: "repository" } : {}) }] })).artifacts[0];
    const laterIdentity = await identityAt(machines.storeB, location);
    assert.match(laterIdentity?.id ?? "", IDENTITY, "the later file has an identity of its own");
    assert.notEqual(laterIdentity.id, removedIdentity.id, "which is not the removed file's");
    await eventually(() => (remoteFile(machines.remote, `artifacts/${location}`) ?? "").includes("nobody reviewed"), 40000, "the later file reaching the remote");

    // The person on machine a approves on the page they have open, whose store still holds the removed requirement and its gate.
    const answered = await answerGate(reviewA, { id: gate, choice: "approve" });
    assert.equal(answered.status, 200, JSON.stringify(answered.body));
    const resultsOfA = [];
    const read = await eventually(async () => {
      const response = await onA.call("get_artifact", { path: FILE });
      resultsOfA.push(response);
      const value = ok(response);
      return value.scope.label === (moving ? "api" : "workspace") && value.content.includes("nobody reviewed") && (await savedCopies(machines.storeA)).some((file) => file.includes("artifact-status")) ? value : null;
    }, 90000, "machine a's sync bringing the later file and saving its answered record aside");
    assert.equal(read.content, LATER, "the later file keeps its own text, without the approval's status lines");
    assert.equal(read.version, later.version);
    assert.equal(read.status, "Draft", "the later file keeps its own recorded status");
    assert.equal(read.statusMismatch, undefined);
    assert.equal(read.approval ?? null, null, "the later file shows no approval");
    assert.equal(read.latestAnswer ?? null, null, "the later file shows no answer");
    assert.equal(read.acceptedVersion ?? null, null, "nothing accepted the later file");

    const copies = await savedCopies(machines.storeA);
    const record = copies.find((file) => file.endsWith(path.join("artifact-status", "requirements", "billing.md", "status.json")));
    assert.ok(record, "machine a saved its answered status record");
    assert.equal(JSON.parse(await readFile(record, "utf8")).closed.find((item) => item.id === gate)?.answer?.entry, answered.body.applied.id, "the saved record holds the answer");
    const approved = copies.find((file) => file.endsWith(path.join("artifacts", "requirements", "billing.md")));
    assert.ok(approved, "machine a saved the approved text of the removed requirement");
    assert.equal(await readFile(approved, "utf8"), requirementFile("Billing", "Approved", today()));
    ok(await onA.call("get_artifact", {}).then((response) => { resultsOfA.push(response); return response; }));
    assert.equal(resultsOfA.filter((response) => notes(response).includes(record)).length, 1, "exactly one result names the saved status record");
    assert.ok(notes(resultsOfA.find((response) => notes(response).includes(record))).includes(FILE), "the result names the requirement's path");
    assert.ok(resultsOfA.some((response) => notes(response).includes(approved)), "a result names the saved text");

    await eventually(() => git(machines.remote, "log", "--format=%s", "main").includes("prism: merge records"), 40000, "machine a's merge reaching the remote");
    assert.equal((remoteFile(machines.remote, `artifacts/${location}`) ?? "").includes("Status: Approved"), false, "the remote's later file holds no approved status line");
    assert.equal((remoteFile(machines.remote, `artifact-status/${location}/status.json`) ?? "").includes(answered.body.applied.id), false, "the remote's later status record holds no answer");
    if (moving) assert.equal(remoteTree(machines.remote).some((file) => file.endsWith("requirements/billing.md") && !file.includes("repositories/api/")), false, "nothing of the removed requirement stays at its first location");
    const onBRead = await eventually(async () => {
      const value = ok(await onB.call("get_artifact", { path: FILE }));
      return git(machines.storeB, "log", "--format=%s", "HEAD").includes("prism: merge records") ? value : null;
    }, 90000, "machine b pulling machine a's merge");
    assert.deepEqual([onBRead.content, onBRead.status, onBRead.approval ?? null], [LATER, "Draft", null], "machine b shows the later file as it wrote it");
  });
}

test("clause 25: where one machine removed a file and wrote another at its path while the upstream changed the first, the location keeps the upstream's file whole and saves the later one", async (context) => {
  const approvedText = requirementFile("Billing", "Approved", "2026-11-09");
  const { remote, a, b } = await rawStores(context, {
    "artifacts/requirements/billing.md": requirementFile("Billing"),
    "artifact-identity/requirements/billing.md": identityFile(OLD_ID),
    "artifact-status/requirements/billing.md/status.json": record({ status: "Draft", by: "base" })
  });
  // The upstream approves the file; this machine removed it and wrote other text at its path, with an identity of its own.
  await put(a, { "artifacts/requirements/billing.md": approvedText, "artifact-status/requirements/billing.md/status.json": record({ status: "Approved", by: "a" }) });
  push(a, "approve");
  await put(b, { "artifacts/requirements/billing.md": LATER, "artifact-identity/requirements/billing.md": identityFile(LATER_ID), "artifact-status/requirements/billing.md/status.json": record({ status: "Draft", by: "b" }) });
  const synced = await syncRecordStoreNow(b);
  assert.equal(synced.state, "conflicts", synced.message);
  assert.equal(atHead(b, "artifacts/requirements/billing.md"), approvedText.trimEnd(), "the upstream's file keeps the location, with no line of the later file merged in");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-status/requirements/billing.md/status.json")), { status: "Approved", by: "a" }, "with its status record");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-identity/requirements/billing.md")), { id: OLD_ID }, "and its identity");
  const saved = await savedBelow(b);
  assert.equal(saved["artifacts/requirements/billing.md"], LATER, "the later file's text is saved");
  assert.deepEqual(JSON.parse(saved["artifact-status/requirements/billing.md/status.json"]), { status: "Draft", by: "b" }, "and its status record");
  assert.ok(JSON.stringify(synced.conflicts).includes("artifacts/requirements/billing.md"), "the sync names the saved file");
  assert.equal(git(remote, "show", "main:artifacts/requirements/billing.md"), approvedText.trimEnd(), "the remote keeps the approved file");
  // The saved later file's entry also tells that this machine's removal gave way, so the removal is not named a second time.
  const copy = (await savedCopies(b)).find((file) => file.endsWith(path.join("artifacts", "requirements", "billing.md")));
  const [first] = await laterNotes(context, b);
  assert.ok(first.includes(copy), "the next result names the saved later file");
  assert.doesNotMatch(first, /Store sync undid this machine's removal of/, "and names the removal that gave way only through it");
});

test("clause 25: an artifact stored without an identity file has the identity its location gives, so a move of it is followed and a later file at its path is not", async (context) => {
  const given = (location) => createHash("sha256").update(location, "utf8").digest("hex").slice(0, 32);
  const { a, b } = await rawStores(context, {
    "artifacts/requirements/billing.md": requirementFile("Billing"),
    "artifacts/requirements/tax.md": requirementFile("Tax")
  });
  // The upstream moves billing.md to the repository scope, writing the identity its old location gave it, and removes tax.md and writes another file there, with a new identity.
  await put(a, {
    "artifacts/requirements/billing.md": null,
    "artifacts/repositories/api/requirements/billing.md": requirementFile("Billing"),
    "artifact-identity/repositories/api/requirements/billing.md": identityFile(given("requirements/billing.md")),
    "artifacts/requirements/tax.md": requirementFile("Tax").replace("do the thing", "do another thing"),
    "artifact-identity/requirements/tax.md": identityFile(LATER_ID)
  });
  push(a, "move billing, write tax again");
  // This machine recorded an approval of each file at its old location.
  await put(b, {
    "artifact-status/requirements/billing.md/status.json": record({ status: "Approved", of: "billing" }),
    "artifact-status/requirements/tax.md/status.json": record({ status: "Approved", of: "tax" })
  });
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.deepEqual(JSON.parse(atHead(b, "artifact-status/repositories/api/requirements/billing.md/status.json") ?? "null"), { status: "Approved", of: "billing" }, "the record follows the moved file");
  assert.equal(atHead(b, "artifact-status/requirements/billing.md/status.json"), null, "and stays nowhere else");
  assert.equal(atHead(b, "artifact-status/requirements/tax.md/status.json"), null, "the later tax file takes no record of the removed one");
  const saved = await savedBelow(b);
  assert.deepEqual(Object.keys(saved), ["artifact-status/requirements/tax.md/status.json"], "only the removed file's record is saved");
  assert.ok(JSON.stringify(synced.conflicts).includes("artifact-status/requirements/tax.md/status.json"), "and named");
});

test("clause 25: a status record whose placement at a moved artifact's location would exceed the store's path bounds is saved and named, and every other one is placed", async (context) => {
  const name = (letter) => letter.repeat(150);
  // A location of 490 characters: its artifact and identity paths fit 512 bytes, and its status record's path does not.
  const deep = `requirements/${name("a")}/${name("b")}/${name("c")}/`;
  const LONG = `${deep}${"x".repeat(490 - deep.length - 3)}.md`;
  assert.equal(LONG.length, 490);
  const { remote, a, b } = await rawStores(context, {
    "artifacts/requirements/billing.md": requirementFile("Billing"),
    "artifact-identity/requirements/billing.md": identityFile(OLD_ID),
    "artifacts/requirements/tax.md": requirementFile("Tax"),
    "artifact-identity/requirements/tax.md": identityFile(LATER_ID)
  });
  await put(a, {
    "artifacts/requirements/billing.md": null, "artifact-identity/requirements/billing.md": null,
    [`artifacts/${LONG}`]: requirementFile("Billing"), [`artifact-identity/${LONG}`]: identityFile(OLD_ID),
    "artifacts/requirements/tax.md": null, "artifact-identity/requirements/tax.md": null,
    "artifacts/repositories/api/requirements/tax.md": requirementFile("Tax"), "artifact-identity/repositories/api/requirements/tax.md": identityFile(LATER_ID)
  });
  push(a, "move both");
  assert.equal(await unsafeStoreEntry(a, "HEAD"), null, "the upstream holds only paths that every store shares");
  await put(b, {
    "artifact-status/requirements/billing.md/status.json": record({ status: "Approved", of: "billing" }),
    "artifact-status/requirements/tax.md/status.json": record({ status: "Approved", of: "tax" })
  });
  const first = await syncRecordStoreNow(b);
  assert.notEqual(first.state, "merge_failed", first.message);
  assert.equal(await unsafeStoreEntry(b, "HEAD"), null, "the merge holds no path that a store cannot share");
  assert.equal(headTree(b).some((file) => file.startsWith(`artifact-status/${LONG.slice(0, 40)}`)), false, "the long record is not placed");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-status/repositories/api/requirements/tax.md/status.json") ?? "null"), { status: "Approved", of: "tax" }, "the record of the file moved to a short location is placed");
  const saved = await savedBelow(b);
  assert.deepEqual(JSON.parse(saved["artifact-status/requirements/billing.md/status.json"] ?? "null"), { status: "Approved", of: "billing" }, "the record that cannot be placed is saved");
  assert.ok(JSON.stringify(first.conflicts).includes("artifact-status/requirements/billing.md/status.json"), "and named");
  const second = await syncRecordStoreNow(b);
  assert.equal(second.state, "ok", second.message);
  assert.equal(git(remote, "ls-tree", "-r", "--name-only", "main").split("\n").some((file) => Buffer.byteLength(file) > 512), false, "the remote holds no path beyond the bounds");
});

const given = (location) => createHash("sha256").update(location, "utf8").digest("hex").slice(0, 32);

test("clause 25: no two artifacts of a tree share an identity, also where crafted identity files name other locations' identities, so a merge removes none and keeps this machine's edit", async (context) => {
  // b.md's identity file holds the identity that a.md's location gives, and c.md's the identity that b.md's location gives.
  const [A, B, C] = ["requirements/a.md", "requirements/b.md", "requirements/c.md"];
  const status = (location) => `artifact-status/${location}/status.json`;
  const { remote, a, b } = await rawStores(context, {
    [`artifacts/${A}`]: requirementFile("A"), [`artifacts/${B}`]: requirementFile("B"), [`artifacts/${C}`]: requirementFile("C"),
    [`artifact-identity/${B}`]: identityFile(given(A)), [`artifact-identity/${C}`]: identityFile(given(B)),
    [status(B)]: record({ status: "Draft", of: "B" }), [status(C)]: record({ status: "Draft", of: "C" })
  });
  // This machine edits b.md; the upstream adds an unrelated file, so the sync merges.
  const edited = requirementFile("B").replace("do the thing", "do the thing that b asked");
  await put(b, { [`artifacts/${B}`]: edited });
  await put(a, { "artifacts/requirements/z.md": requirementFile("Z") });
  push(a, "unrelated");
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  for (const [location, text, of] of [[A, requirementFile("A"), null], [B, edited, "B"], [C, requirementFile("C"), "C"]]) {
    assert.equal(atHead(b, `artifacts/${location}`), text.trimEnd(), `${location} keeps its own bytes`);
    assert.equal(git(remote, "show", `main:artifacts/${location}`), text.trimEnd(), `and the remote holds them`);
    if (of) assert.equal(JSON.parse(atHead(b, status(location)) ?? "null")?.of, of, `${location} keeps its own status record`);
  }
  assert.deepEqual(await savedBelow(b), {}, "nothing needed saving");
});

test("clause 25: a sync refuses an upstream file where Prism keeps folders of identity files, as it refuses one where it keeps folders of status records", async (context) => {
  const { a, b } = await rawStores(context, { "artifacts/plans/foo/slice.md": "# Foo\n", "artifact-identity/plans/foo/slice.md": identityFile(OLD_ID) });
  // The upstream drops the identity folder of plans and writes a file in its place, which a fast-forward would write to every machine's disk.
  await rm(path.join(a, "artifact-identity", "plans"), { recursive: true, force: true });
  await put(a, { "artifact-identity/plans": identityFile(LATER_ID) });
  push(a, "a file where identity folders are");
  assert.equal((await unsafeStoreEntry(a, "HEAD"))?.path, "artifact-identity/plans", "the upstream holds an entry no store may hold");
  const synced = await syncRecordStoreNow(b);
  assert.equal(synced.state, "merge_failed", synced.message);
  assert.equal((await lstat(path.join(b, "artifact-identity", "plans")).catch(() => null))?.isFile() ?? false, false, "the file never reaches this machine");
  for (const [file, removed] of [["artifact-identity/repositories/api", "artifact-identity/plans"], ["artifact-identity/requirements", "artifact-identity/repositories/api"]]) {
    await put(a, { [removed]: null, [file]: identityFile(LATER_ID) });
    git(a, "add", "-A");
    git(a, "commit", "-q", "-m", `a file at ${file}`);
    assert.equal((await unsafeStoreEntry(a, "HEAD"))?.path, file, `${file} is no artifact location`);
  }
});

test("clause 25: an entry at an artifact's identity path that is no identity file, such as a folder a sync brought, never makes a create, move, or removal fail or half apply", async (context) => {
  const place = await workspace(context);
  const prism = await server(context, place, await checkout(place, "api"));
  const identityPath = (location) => path.join(place.store, "artifact-identity", ...location.split("/"));
  const strayFolder = async (location) => {
    await rm(identityPath(location), { recursive: true, force: true });
    await mkdir(identityPath(location), { recursive: true });
    await writeFile(path.join(identityPath(location), "x"), identityFile(LATER_ID));
  };
  const isIdentityFile = async (location) => (await lstat(identityPath(location)).catch(() => null))?.isFile() && IDENTITY.test(JSON.parse(await readFile(identityPath(location), "utf8")).id);

  // A removal over a folder at the identity path removes the artifact and leaves nothing at that path.
  const plan = "docs/plans/foo/slice.md";
  const written = await writeArtifact(prism, plan, "# Foo\n");
  await strayFolder("plans/foo/slice.md");
  ok(await prism.call("update_artifact", { operations: [{ op: "remove", path: plan, expectedVersion: written.version }] }));
  assert.equal(await lstat(identityPath("plans/foo/slice.md")).catch(() => null), null, "the removal leaves no entry at the identity path");
  refused(await prism.call("get_artifact", { path: plan }), "artifact_not_found");

  // A create over such a folder succeeds and writes an identity file there.
  await strayFolder("plans/foo/slice.md");
  await writeArtifact(prism, plan, "# Foo again\n");
  assert.ok(await isIdentityFile("plans/foo/slice.md"), "the create writes an identity file in place of the folder");

  // A create below a file that stands where an identity folder belongs succeeds too.
  await rm(identityPath("plans"), { recursive: true, force: true });
  await writeFile(identityPath("plans"), identityFile(OLD_ID));
  await writeArtifact(prism, "docs/plans/bar/slice.md", "# Bar\n");
  assert.ok(await isIdentityFile("plans/bar/slice.md"), "the create writes its identity below the stray file's path");

  // A move to another scope over a folder at the identity path carries a new identity and leaves nothing at the old path.
  const requirement = await writeArtifact(prism, FILE, requirementFile("Billing"));
  await strayFolder("requirements/billing.md");
  const moved = ok(await prism.call("update_artifact", { operations: [{ op: "move_scope", path: FILE, expectedVersion: requirement.version, scope: "repository" }] })).artifacts[0];
  assert.equal(moved.scope.label, "api");
  assert.equal(await lstat(identityPath("requirements/billing.md")).catch(() => null), null, "the move leaves no entry at the old identity path");
  assert.ok(await isIdentityFile("repositories/api/requirements/billing.md"), "and an identity file at the new one");
  assert.equal(ok(await prism.call("get_artifact", { path: FILE })).scope.label, "api");
});

test("clause 25: where the upstream removed one artifact and moved another onto its path, this machine's change to the moved one lands on it there", async (context) => {
  const [from, onto] = ["repositories/api/requirements/billing.md", "requirements/billing.md"];
  const status = (location) => `artifact-status/${location}/status.json`;
  const { remote, a, b } = await rawStores(context, {
    [`artifacts/${from}`]: requirementFile("Moved"), [`artifact-identity/${from}`]: identityFile(OLD_ID), [status(from)]: record({ status: "Draft", of: "moved" }),
    [`artifacts/${onto}`]: requirementFile("Removed"), [`artifact-identity/${onto}`]: identityFile(LATER_ID), [status(onto)]: record({ status: "Draft", of: "removed" })
  });
  // The upstream removes the workspace artifact and moves the repository's one onto its path with its identity and status record.
  await put(a, {
    [`artifacts/${from}`]: null, [`artifact-identity/${from}`]: null, [status(from)]: null,
    [`artifacts/${onto}`]: requirementFile("Moved"), [`artifact-identity/${onto}`]: identityFile(OLD_ID), [status(onto)]: record({ status: "Draft", of: "moved" })
  });
  push(a, "remove one, move the other onto its path");
  // This machine answers the moved artifact's approval at its old location.
  await put(b, { [status(from)]: record({ status: "Approved", of: "moved" }) });
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.equal(atHead(b, `artifacts/${onto}`), requirementFile("Moved").trimEnd(), "the moved artifact holds the path");
  assert.deepEqual(JSON.parse(atHead(b, status(onto)) ?? "null"), { status: "Approved", of: "moved" }, "with this machine's change to its status record");
  assert.deepEqual(JSON.parse(atHead(b, `artifact-identity/${onto}`) ?? "null"), { id: OLD_ID }, "and its identity");
  assert.equal(headTree(b).some((file) => file.includes(from)), false, "nothing stays at its old location");
  assert.deepEqual(JSON.parse(git(remote, "show", `main:${status(onto)}`)), { status: "Approved", of: "moved" }, "the remote holds the change");
});

test("clause 25: where this machine removed a file and wrote another at its path while the upstream only asked the first one's approval, the removal stands, the later file keeps the path, and the asked gate's record is saved and named", async (context) => {
  const original = requirementFile("Billing");
  const { remote, a, b } = await rawStores(context, {
    "artifacts/requirements/billing.md": original,
    "artifact-identity/requirements/billing.md": identityFile(OLD_ID),
    "artifact-status/requirements/billing.md/status.json": record({ status: "Draft", by: "base" })
  });
  // The upstream asks the file's approval, which changes only its status record; this machine removed it on purpose and wrote other text at its path, with an identity and record of its own.
  const asked = { status: "Draft", by: "base", gates: [{ id: "a1b2c3d4e5f6", state: "pending" }] };
  await put(a, { "artifact-status/requirements/billing.md/status.json": record(asked) });
  push(a, "ask approval");
  await put(b, { "artifacts/requirements/billing.md": LATER, "artifact-identity/requirements/billing.md": identityFile(LATER_ID), "artifact-status/requirements/billing.md/status.json": record({ status: "Draft", by: "b" }) });
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.equal(atHead(b, "artifacts/requirements/billing.md"), LATER.trimEnd(), "this machine's later file keeps the path");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-status/requirements/billing.md/status.json") ?? "null"), { status: "Draft", by: "b" }, "with its own status record");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-identity/requirements/billing.md") ?? "null"), { id: LATER_ID }, "and its own identity");
  const saved = await savedBelow(b);
  assert.deepEqual(JSON.parse(saved["artifact-status/requirements/billing.md/status.json"] ?? "null"), asked, "the asked gate's record is saved");
  assert.equal(saved["artifacts/requirements/billing.md"], undefined, "and nothing of the later file");
  assert.equal(git(remote, "show", "main:artifacts/requirements/billing.md"), LATER.trimEnd(), "the remote holds the later file");
  const copy = (await savedCopies(b)).find((file) => file.endsWith(path.join("artifact-status", "requirements", "billing.md", "status.json")));
  const [first, second] = await laterNotes(context, b);
  assert.ok(first.includes(copy), "the next result names the saved record");
  assert.ok(first.includes(FILE), "and the path of the file it was asked on");
  assert.match(first, /workspace/, "and its scope");
  assert.doesNotMatch(first, /Store sync undid this machine's/, "and names nothing of this machine's as undone");
  assert.equal(second.includes(copy), false, "a later result does not name it again");
});

// The requirement in the repository's scope that this machine moves onto the path of the workspace requirement it removed.
const MOVED = requirementFile("Billing").replace("The system shall do the thing.", "The system shall do the api thing.");
const MOVED_ID = "22222222222222222222222222222222";
const [WORKSPACE_AT, API_AT] = ["requirements/billing.md", "repositories/api/requirements/billing.md"];
// The files of the artifact at a location, as update_artifact removes them.
const removedAt = (location) => ({ [`artifacts/${location}`]: null, [`artifact-identity/${location}`]: null, [`artifact-status/${location}/status.json`]: null });
// This machine removes the workspace requirement on purpose and moves the repository's one to the workspace scope, onto its path, as move_scope does.
const removeAndMove = () => ({
  ...removedAt(WORKSPACE_AT), ...removedAt(API_AT),
  [`artifacts/${WORKSPACE_AT}`]: MOVED, [`artifact-identity/${WORKSPACE_AT}`]: identityFile(MOVED_ID), [`artifact-status/${WORKSPACE_AT}/status.json`]: record({ status: "Draft", of: "moved" })
});
const bothRequirements = (removed = requirementFile("Billing")) => ({
  [`artifacts/${WORKSPACE_AT}`]: removed, [`artifact-identity/${WORKSPACE_AT}`]: identityFile(OLD_ID), [`artifact-status/${WORKSPACE_AT}/status.json`]: record({ status: "Draft", of: "removed" }),
  [`artifacts/${API_AT}`]: MOVED, [`artifact-identity/${API_AT}`]: identityFile(MOVED_ID), [`artifact-status/${API_AT}/status.json`]: record({ status: "Draft", of: "moved" })
});
// A comment in the form Prism writes, made on the workspace requirement on another machine.
const upstreamComment = `${JSON.stringify({ location: WORKSPACE_AT, version: version(requirementFile("Billing")), line: 1, text: "On the removed requirement.", author: { name: "Grace", host: "laptop" }, at: "2026-11-07T00:00:00.000Z", entry: "9".repeat(32), by: { name: "Grace", email: null, checkout: "acme/web" }, via: "review-app" })}\n`;
const asked = { status: "Draft", of: "removed", gates: [{ id: "a1b2c3d4e5f6", state: "pending" }] };
// The entry that names the workspace requirement that a sync put back over this machine's removal of it.
const backEntry = new RegExp(`^- ${FILE.replace(/[.]/g, "\\.")} in scope workspace$`, "m");

for (const [how, change, savedPath] of [
  ["commented on", { [`artifact-comments/${WORKSPACE_AT}/2026-11-07T00-00-00-000Z-00000001.json`]: upstreamComment }, `artifact-comments/${WORKSPACE_AT}/2026-11-07T00-00-00-000Z-00000001.json`],
  ["asked the approval of", { [`artifact-status/${WORKSPACE_AT}/status.json`]: record(asked) }, `artifact-status/${WORKSPACE_AT}/status.json`]
]) {
  test(`clause 25: where this machine removed a file and moved another onto its path while the upstream only ${how} the first, the removal and the move stand, and the upstream's change is saved and named`, async (context) => {
    const { remote, a, b } = await rawStores(context, bothRequirements());
    await put(a, change);
    push(a, `upstream ${how} the workspace requirement`);
    await put(b, removeAndMove());
    const synced = await syncRecordStoreNow(b);
    assert.notEqual(synced.state, "merge_failed", synced.message);
    assert.doesNotMatch(synced.message ?? "", /this machine's versions are saved/, "the status message does not call the other machine's saved change this machine's");
    for (const store of [b, remote]) {
      const show = (file) => store === remote ? (() => { try { return git(remote, "show", `main:${file}`); } catch { return null; } })() : atHead(b, file);
      assert.equal(show(`artifacts/${WORKSPACE_AT}`), MOVED.trimEnd(), "the moved requirement holds the workspace path");
      assert.deepEqual(JSON.parse(show(`artifact-identity/${WORKSPACE_AT}`) ?? "null"), { id: MOVED_ID }, "with its identity");
      assert.deepEqual(JSON.parse(show(`artifact-status/${WORKSPACE_AT}/status.json`) ?? "null"), { status: "Draft", of: "moved" }, "and its own status record");
      for (const file of [`artifacts/${API_AT}`, `artifact-identity/${API_AT}`, `artifact-status/${API_AT}/status.json`]) assert.equal(show(file), null, `the move stands, leaving no ${file}`);
      if (savedPath.startsWith("artifact-comments/")) assert.equal(show(savedPath), null, "the upstream's comment lands on no file");
    }
    const saved = await savedBelow(b);
    assert.deepEqual(Object.keys(saved), [savedPath], "only the upstream's change is saved");
    assert.equal(saved[savedPath], savedPath.startsWith("artifact-comments/") ? upstreamComment : record(asked));
    const copy = (await savedCopies(b)).find((file) => file.endsWith(path.join(...savedPath.split("/"))));
    const [first, second] = await laterNotes(context, b);
    assert.ok(first.includes(copy), "the next result names the saved copy");
    assert.ok(first.includes(FILE), "and the path of the file it was made on");
    if (savedPath.startsWith("artifact-comments/")) assert.ok(first.includes("On the removed requirement."), "and quotes the comment");
    assert.doesNotMatch(first, /Store sync undid this machine's/, "and names nothing of this machine's as undone");
    assert.equal(second.includes(copy), false, "a later result does not name it again");
  });
}

test("clauses 25 and 31: an approval answered upstream while this machine removed the file puts the approved file back, and the next result names the removal it undid, once", async (context) => {
  const approvedText = requirementFile("Billing", "Approved", "2026-11-09");
  const { remote, a, b } = await rawStores(context, {
    "artifacts/requirements/billing.md": requirementFile("Billing"),
    "artifact-identity/requirements/billing.md": identityFile(OLD_ID),
    "artifact-status/requirements/billing.md/status.json": record({ status: "Draft", by: "base" })
  });
  // Approving rewrites the file's status lines, which is an edit of its bytes; this machine removed the file on purpose meanwhile.
  await put(a, { "artifacts/requirements/billing.md": approvedText, "artifact-status/requirements/billing.md/status.json": record({ status: "Approved", by: "a" }) });
  push(a, "approve");
  await put(b, removedAt("requirements/billing.md"));
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.equal(atHead(b, "artifacts/requirements/billing.md"), approvedText.trimEnd(), "the approved file is back");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-status/requirements/billing.md/status.json") ?? "null"), { status: "Approved", by: "a" }, "with its approval");
  assert.deepEqual(JSON.parse(atHead(b, "artifact-identity/requirements/billing.md") ?? "null"), { id: OLD_ID }, "and its identity");
  assert.equal(git(remote, "show", "main:artifacts/requirements/billing.md"), approvedText.trimEnd(), "the remote holds the approved file");
  const [first, second] = await laterNotes(context, b);
  assert.match(first, /Store sync undid this machine's removal of/, "the next result says that the sync undid this machine's removal");
  assert.match(first, backEntry, "and names the file that is back");
  assert.doesNotMatch(second, /Store sync undid this machine's removal of/, "a later result does not name it again");
});

test("clause 25: an approval answered upstream while this machine removed the file and moved another onto its path puts the approved file back, sends the moved one back to its scope, and names both", async (context) => {
  const approvedText = requirementFile("Billing", "Approved", "2026-11-09");
  const { remote, a, b } = await rawStores(context, bothRequirements());
  await put(a, { [`artifacts/${WORKSPACE_AT}`]: approvedText, [`artifact-status/${WORKSPACE_AT}/status.json`]: record({ status: "Approved", of: "removed" }) });
  push(a, "approve the workspace requirement");
  await put(b, removeAndMove());
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  for (const [location, bytes, id, of] of [[WORKSPACE_AT, approvedText, OLD_ID, { status: "Approved", of: "removed" }], [API_AT, MOVED, MOVED_ID, { status: "Draft", of: "moved" }]]) {
    assert.equal(atHead(b, `artifacts/${location}`), bytes.trimEnd(), `${location} holds its own file`);
    assert.deepEqual(JSON.parse(atHead(b, `artifact-identity/${location}`) ?? "null"), { id }, "with its identity");
    assert.deepEqual(JSON.parse(atHead(b, `artifact-status/${location}/status.json`) ?? "null"), of, "and its status record");
    assert.equal(git(remote, "show", `main:artifacts/${location}`), bytes.trimEnd(), "as the remote does");
  }
  assert.deepEqual(Object.keys(await savedBelow(b)).filter((file) => file.startsWith("artifacts/")), [], "the moved file went back whole, so no copy of it is saved");
  const [first, second] = await laterNotes(context, b);
  assert.match(first, /Store sync undid this machine's removal of/, "the next result says that the sync undid this machine's removal");
  assert.match(first, backEntry, "and names the file that is back");
  assert.match(first, /Store sync undid this machine's move of/, "and that it undid this machine's move");
  assert.ok(first.includes(`- ${FILE} in scope api, which this machine moved to scope workspace`), "naming the scope the moved file stays in and the one this machine moved it to");
  assert.doesNotMatch(second, /Store sync undid this machine's/, "a later result names neither again");
});

test("clause 25: where both machines moved an artifact to different scopes, it takes the upstream's scope, and the next result names this machine's move that the sync undid", async (context) => {
  const component = "repositories/api/components/billing/requirements/billing.md";
  const { remote, a, b } = await rawStores(context, {
    [`artifacts/${WORKSPACE_AT}`]: MOVED, [`artifact-identity/${WORKSPACE_AT}`]: identityFile(MOVED_ID), [`artifact-status/${WORKSPACE_AT}/status.json`]: record({ status: "Draft", of: "moved" })
  });
  const moveTo = (location) => ({ ...removedAt(WORKSPACE_AT), [`artifacts/${location}`]: MOVED, [`artifact-identity/${location}`]: identityFile(MOVED_ID), [`artifact-status/${location}/status.json`]: record({ status: "Draft", of: "moved" }) });
  await put(a, moveTo(component));
  push(a, "move to the component");
  await put(b, moveTo(API_AT));
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.equal(atHead(b, `artifacts/${component}`), MOVED.trimEnd(), "the artifact is where the upstream moved it");
  assert.equal(atHead(b, `artifacts/${API_AT}`), null, "and not where this machine moved it");
  assert.equal(git(remote, "show", `main:artifacts/${component}`), MOVED.trimEnd());
  const [first, second] = await laterNotes(context, b, { components: ["- billing: packages/billing"] });
  assert.match(first, /Store sync undid this machine's move of/, "the next result says that the sync undid this machine's move");
  assert.ok(first.includes(`- ${FILE} in scope api/billing, which this machine moved to scope api`), "naming the scope it stays in and the one this machine moved it to");
  assert.doesNotMatch(second, /Store sync undid this machine's move of/, "a later result does not name it again");
});

test("clause 38: the accepted version is kept at approval and at design acceptance, and can be read", async (context) => {
  const { api, prism } = await project(context);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  const review = await reviewBrowser(context, api);
  assert.equal((await answer(review, { artifact: FILE, scope: "workspace", id: asked.artifacts[0].gate, choice: "approve", note: null })).status, 200);
  const approved = ok(await prism.call("get_artifact", { path: FILE }));
  ok(await prism.call("update_artifact", { operations: [{ op: "edit", path: FILE, expectedVersion: approved.version, edits: [{ oldText: "do the thing.", newText: "do the thing well." }] }] }));
  const changed = ok(await prism.call("get_artifact", { path: FILE }));
  assert.equal(changed.changedSinceAccepted, true);
  assert.equal(changed.acceptedVersion, approved.version);
  const accepted = ok(await prism.call("get_artifact", { path: FILE, accepted: true }));
  assert.equal(accepted.content, approved.content);
  assert.equal(accepted.version, approved.version);

  ok(await createInitiative(prism, "reports"));
  const design = "# Reports\n\n## Contract\n1. `check.mjs` exits 0.\n\n## Changes\n- change `check.mjs`: exits 0 (§1).\n";
  const slice = await writeArtifact(prism, "docs/plans/reports/slice.md", design);
  const revision = async () => ok(await prism.call("get_initiative", { initiative: "reports" })).revision;
  ok(await prism.call("update_initiative", { initiative: "reports", expectedRevision: await revision(), operations: [{ op: "propose_design", slug: "reports", operations: [{ op: "accept_design", slug: "reports", frozenTests: ["test/acceptance.test.mjs"], review: "none" }] }] }));
  assert.equal(ok(await prism.call("get_artifact", { path: "docs/plans/reports/slice.md" })).acceptedVersion ?? null, null, "a pending proposal accepts nothing");
  ok(await prism.call("update_initiative", { initiative: "reports", expectedRevision: await revision(), operations: [{ op: "accept_proposal", slug: "reports", reviewRequired: [] }] }));
  const plan = ok(await prism.call("get_artifact", { path: "docs/plans/reports/slice.md" }));
  assert.equal(plan.acceptedVersion, slice.version);
  assert.equal(plan.changedSinceAccepted, false);
});

test("clause 25: a sync refuses an upstream that holds a store file above its kind's bound, so the file never reaches this machine, and takes one at its bound", { timeout: 240000 }, async (context) => {
  const over = [
    ["artifact-identity/requirements/billing.md", sized(`{"id":"${LATER_ID}"}`, 257)],
    ["repositories/api.json", sized('{"remotes":[]}', 64 * 1024 + 1)],
    ["initiatives/reports/initiative.json", sized('{"schemaVersion":1}', MiB + 1)],
    ["artifact-status/requirements/billing.md/status.json", sized('{"status":"Approved"}', 16 * MiB + 1)]
  ];
  for (const [file, contents] of over) {
    const { a, b } = await rawStores(context, BASE_FILES);
    await put(a, { [file]: contents });
    push(a, `a ${file} above its bound`);
    const synced = await syncRecordStoreNow(b);
    assert.equal(synced.state, "merge_failed", `${file}: ${synced.state} ${synced.message}`);
    assert.ok(synced.message.includes(file), `the refusal names ${file}: ${synced.message}`);
    assert.notEqual(await readFile(path.join(b, file), "utf8").catch(() => null), contents, `${file} never reaches this machine's disk`);
    assert.notEqual(atHead(b, file), contents.trimEnd(), `${file} is not merged into this machine's branch`);
    assert.deepEqual(JSON.parse(atHead(b, "artifact-identity/requirements/billing.md")), { id: OLD_ID }, "the store stays as it was");
  }
  const at = [["artifact-identity/requirements/billing.md", sized(`{"id":"${LATER_ID}"}`, 256)], ["repositories/api.json", sized('{"remotes":[]}', 64 * 1024)]];
  for (const [file, contents] of at) {
    const { a, b } = await rawStores(context, BASE_FILES);
    await put(a, { [file]: contents });
    push(a, `a ${file} at its bound`);
    const synced = await syncRecordStoreNow(b);
    assert.equal(synced.state, "ok", `${file}: ${synced.message}`);
    assert.equal(await readFile(path.join(b, file), "utf8"), contents, `${file} at its bound syncs`);
  }
});

test("clause 25: a sync commits no local store file above its kind's bound and lists it under withheld, while every other change syncs", async (context) => {
  const { remote, a, b } = await rawStores(context, BASE_FILES);
  const big = sized(`{"id":"${LATER_ID}"}`, 257);
  await put(b, { "artifacts/requirements/other.md": requirementFile("Other"), "artifact-identity/requirements/other.md": big, "artifacts/plans/foo/slice.md": "# Foo\n" });
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.deepEqual((synced.withheld ?? []).map((entry) => entry.path), ["artifact-identity/requirements/other.md"], "the file above its bound is withheld");
  assert.match(synced.withheld[0].reason, /256 bytes/, "with its bound as the reason");
  assert.equal(await readFile(path.join(b, "artifact-identity", "requirements", "other.md"), "utf8"), big, "and stays on disk");
  const tree = remoteTree(remote);
  assert.equal(tree.includes("artifact-identity/requirements/other.md"), false, "the remote never holds it");
  assert.ok(tree.includes("artifacts/requirements/other.md") && tree.includes("artifacts/plans/foo/slice.md"), "every other change reaches the remote");
  git(a, "pull", "-q", "origin", "main");
  assert.equal(await stat(path.join(a, "artifact-identity", "requirements", "other.md")).catch(() => null), null, "and no other machine gets it");
});

// A README of exactly bytes bytes, in lines as a person writes one.
const readme = (bytes) => { const head = "# Store\n"; const body = "x".repeat(bytes - head.length - 1); return `${head}${body.replace(/(.{99})/g, "$1\n").slice(0, bytes - head.length - 1)}\n`; };

test("clause 25: a README at the store's root takes its kind's bound: a sync refuses an upstream one above 1 MiB with merge_failed naming it, and takes one at 1 MiB", { timeout: 240000 }, async (context) => {
  const over = readme(MiB + 1);
  assert.equal(Buffer.byteLength(over), MiB + 1);
  {
    const { a, b } = await rawStores(context, BASE_FILES);
    await put(a, { "README.md": over });
    push(a, "a README above its bound");
    const synced = await syncRecordStoreNow(b);
    assert.equal(synced.state, "merge_failed", `${synced.state} ${synced.message}`);
    assert.ok(synced.message.includes("README.md"), `the refusal names README.md: ${synced.message}`);
    assert.equal(await readFile(path.join(b, "README.md"), "utf8"), "Prism store\n", "the README above its bound never reaches this machine's disk");
    assert.equal(atHead(b, "README.md"), "Prism store", "and is not merged into this machine's branch");
  }
  const at = readme(MiB);
  assert.equal(Buffer.byteLength(at), MiB);
  const { a, b } = await rawStores(context, BASE_FILES);
  await put(a, { "README.md": at });
  push(a, "a README at its bound");
  const synced = await syncRecordStoreNow(b);
  assert.equal(synced.state, "ok", synced.message);
  assert.equal(await readFile(path.join(b, "README.md"), "utf8"), at, "a README at its bound syncs");
});

test("clause 25: a sync commits no local README above its kind's bound and lists it under withheld with a fix that fits, while every other change syncs", { timeout: 240000 }, async (context) => {
  const { remote, a, b } = await rawStores(context, BASE_FILES);
  const big = readme(MiB + 1);
  await put(b, { "README.md": big, "artifacts/plans/foo/slice.md": "# Foo\n" });
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  assert.deepEqual((synced.withheld ?? []).map((entry) => entry.path), ["README.md"], "the README above its bound is withheld");
  assert.match(synced.withheld[0].reason, /1 MiB/, "with its bound as the reason");
  assert.doesNotMatch(synced.message, /[Rr]ename/, "and the message asks for no rename, which would not let a file above its bound sync");
  assert.equal(await readFile(path.join(b, "README.md"), "utf8"), big, "and stays on disk");
  assert.equal(git(remote, "show", "main:README.md"), "Prism store", "the remote keeps the README it held");
  assert.ok(remoteTree(remote).includes("artifacts/plans/foo/slice.md"), "every other change reaches the remote");
  git(a, "pull", "-q", "origin", "main");
  assert.equal(await readFile(path.join(a, "README.md"), "utf8"), "Prism store\n", "and no other machine gets it");
});

test("clause 25: where a merge of both sides' versions would make a file exceed its kind's bound, the upstream's version stays and this machine's is saved and named", { timeout: 240000 }, async (context) => {
  const lines = (letter) => Array.from({ length: 9 * 1024 }, (_, index) => `${letter} ${String(index).padStart(6, "0")} ${"x".repeat(1013)}\n`).join("");
  const middle = "# Big\n\nThe middle line.\n";
  const { remote, a, b } = await rawStores(context, { "artifacts/plans/big/notes.md": middle });
  // Each side alone stays below the 16 MiB of an artifact, and a line merge of both would not.
  const upstream = `${lines("a")}${middle}`;
  const local = `${middle}${lines("b")}`;
  await put(a, { "artifacts/plans/big/notes.md": upstream });
  push(a, "grow at the top");
  await put(b, { "artifacts/plans/big/notes.md": local });
  const synced = await syncRecordStoreNow(b);
  assert.equal(synced.state, "conflicts", synced.message);
  assert.equal(await readFile(path.join(b, "artifacts", "plans", "big", "notes.md"), "utf8"), upstream, "the upstream's version stays");
  assert.ok((await stat(path.join(b, "artifacts", "plans", "big", "notes.md"))).size <= 16 * MiB);
  const saved = (await savedCopies(b)).find((file) => file.endsWith(path.join("artifacts", "plans", "big", "notes.md")));
  assert.ok(saved, "this machine's version is saved");
  assert.equal(await readFile(saved, "utf8"), local);
  assert.ok(JSON.stringify(synced.conflicts).includes("artifacts/plans/big/notes.md"), "and named");
  assert.equal(git(remote, "show", "main:artifacts/plans/big/notes.md").length, upstream.trimEnd().length, "the remote keeps the upstream's version");
});

// A move ledger of repository api that lists docs/plans/foo/slice.md as moved to the repository's scope, padded by a text field to exactly bytes bytes.
function movedLedger(bytes) {
  const head = `${JSON.stringify({ schemaVersion: 1, repository: "api", migratedAt: "2026-11-01T00:00:00.000Z", moved: [{ from: "docs/plans/foo/slice.md", to: "repositories/api/plans/foo/slice.md" }], kept: [] }).slice(0, -1)},"pad":"`;
  const tail = '"}\n';
  return `${head}${"x".repeat(bytes - head.length - tail.length)}${tail}`;
}

test("clause 25: a reader treats a ledger above its bound as a damaged ledger, which lists nothing, so the file it names moves again", async (context) => {
  for (const [bytes, moves] of [[16 * MiB + 1, true], [16 * MiB, false]]) {
    const place = await workspace(context);
    const api = await checkout(place, "api", { files: { "docs/plans/foo/slice.md": "# Foo\n" } });
    await mkdir(path.join(place.store, "artifact-migrations"), { recursive: true });
    const ledger = movedLedger(bytes);
    assert.equal(Buffer.byteLength(ledger), bytes);
    await writeFile(path.join(place.store, "artifact-migrations", "2026-11-01T00-00-00-000Z-0123abcd.json"), ledger);
    const prism = await server(context, place, api);
    ok(await prism.call("get_artifact", {}));
    const stored = await stat(path.join(place.store, "artifacts", "repositories", "api", "plans", "foo", "slice.md")).catch(() => null);
    assert.equal(stored !== null, moves, moves ? "a ledger above 16 MiB lists nothing, so the file moves" : "a ledger at 16 MiB is read, so the file it lists as moved is not written into the store again");
    await closeServers();
  }
});
