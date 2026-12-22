import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { recordResolution, undoResolution } from "../../dist/server/workflow/gate-resolutions.mjs";
import { DECISION_ASK, INITIATIVE, answer, askingOf, earlierResolutionPath, approvalResolutionPath, ask, askedAtOf, change, coordination, refusal, resolutionPath, resolutionProject, withdraw } from "./fixtures/gate-resolutions.mjs";

// Requirements: docs/requirements/gate-resolution.md §5, §25.
// A file at a gate asking's path that this release cannot read, a newer Prism's record that a store sync brought or a damaged one, may hold the person's resolution,
// so no write of this release replaces or removes it: an agent's closing is refused and writes nothing, the person's answer or withdrawal stands in the state
// and leaves the file as it is, and taking back a failed update's resolution removes only the bytes that update wrote.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;

const recordOf = (id, askedAt, fields = {}) => ({
  schemaVersion: 1, gate: id, askedAt, target: `gate:${INITIATIVE}/${id}`, kind: "decision", outcome: "answered", choice: "keep", note: null, resolver: "review-app",
  evidence: { entry: "9".repeat(32), by: null }, strength: "recorder-word", identity: null, recordedBy: { machine: "far", harness: null, checkout: "reports/main" }, at: "2026-11-02T09:00:00.000Z", ...fields
});

/** The unreadable files a store sync can leave at an asking's path: a newer schemaVersion's record, and text that does not parse. */
const UNREADABLE = [
  ["a newer schemaVersion", (id, askedAt) => `${JSON.stringify({ ...recordOf(id, askedAt), schemaVersion: 2 }, null, 2)}\n`],
  ["invalid JSON", () => "{ not json"]
];

async function place(file, contents) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, contents);
}

for (const [label, contents] of UNREADABLE) {
  test(`a new gate cannot take an id that only ${label} file of an earlier asking names, pending or decided`, { skip: posixOnly }, async (t) => {
    const { server, root } = await resolutionProject(t, { page: false });
    await ask(server);
    const { op: _, ...asked } = DECISION_ASK;
    const earlierAsking = "2026-11-01T08:00:00.000Z";
    const places = [
      ["the asking of a newer Prism's record", (id) => resolutionPath(root, id, { askedAt: earlierAsking }), earlierAsking],
      ["another asking", (id) => resolutionPath(root, id, { askedAt: earlierAsking }), null],
      ["the path an earlier build wrote", (id) => earlierResolutionPath(root, id), null]
    ];
    let n = 0;
    for (const [where, fileOf, askedAt] of places) {
      for (const decided of [false, true]) {
        const id = `gate-00c0ff${(n++).toString(16).padStart(2, "0")}`;
        const file = fileOf(id);
        const bytes = contents(id, earlierAsking);
        await place(file, bytes);
        const read = await coordination(server);
        const gate = { ...asked, id, askedAt: askedAt ?? new Date().toISOString(), ...(decided ? { choice: "keep" } : {}) };
        const changes = decided
          ? { pending: [...read.state.pending, gate], gateOperations: [{ op: "resolve", id, reason: "Decided." }] }
          : { pending: [...read.state.pending, gate] };
        const refused = refusal(await change(server, changes));
        assert.equal(refused.code, "invalid_changes", `${where}, ${decided ? "decided" : "pending"}: ${JSON.stringify(refused)}`);
        assert.equal(refused.gate, id);
        assert.equal(readFileSync(file, "utf8"), bytes, "the file stays byte for byte");
        assert.equal((await coordination(server)).revision, read.revision, "the state was not written");
      }
    }
  });

  test(`an agent's closing of a gate whose asking holds ${label} is refused and leaves the file as it is`, { skip: posixOnly }, async (t) => {
    const { server, root } = await resolutionProject(t, { page: false });
    const id = await ask(server);
    const askedAt = askedAtOf(root, id);
    const file = resolutionPath(root, id, { askedAt });
    const bytes = contents(id, askedAt);
    await place(file, bytes);
    const before = await coordination(server);
    const refused = refusal(await change(server, { gateOperations: [{ op: "resolve", id, reason: "No longer applies." }] }));
    assert.equal(refused.code, "invalid_changes", JSON.stringify(refused));
    assert.equal(refused.gate, id);
    // The refusal names what ends the gate, the person's answer or withdrawal in a review app, and offers updating Prism only for a newer release's record;
    // asking again would leave this gate pending, so it is not offered.
    assert.match(refused.message, /answering or withdrawing the question in a review app/);
    assert.match(refused.message, /wait_for_user_gate/);
    assert.doesNotMatch(refused.message, /ask the question again|gateOperations ask/);
    if (label === "a newer schemaVersion") {
      assert.match(refused.message, /newer release of Prism/);
      assert.match(refused.message, /updating Prism/);
    } else {
      assert.match(refused.message, /damaged resolution record/);
      assert.doesNotMatch(refused.message, /updat/i);
    }
    assert.equal(readFileSync(file, "utf8"), bytes, "the record stays byte for byte");
    const after = await coordination(server);
    assert.equal(after.revision, before.revision, "the state was not written");
    assert.ok(after.state.pending.some((gate) => gate.id === id), "the gate stays open");
  });

  test(`the person's answer of a gate whose asking holds ${label} stands in the state and leaves the file as it is`, { skip: posixOnly }, async (t) => {
    const { server, review, root } = await resolutionProject(t);
    const id = await ask(server);
    const askedAt = askedAtOf(root, id);
    const file = resolutionPath(root, id, { askedAt });
    const bytes = contents(id, askedAt);
    await place(file, bytes);
    assert.equal((await answer(review, id, "drop")).status, 200);
    assert.equal(readFileSync(file, "utf8"), bytes, "the record stays byte for byte");
    const read = await coordination(server);
    assert.equal(read.state.pending.find((gate) => gate.id === id)?.answer?.choice, "drop", "the person's answer is kept on the gate");
    assert.equal(read.resolutions[id].resolver, "review-app", JSON.stringify(read.resolutions[id]));
    assert.equal(read.resolutions[id].recorded, false, "the answer reads derived from the gate");
  });

  test(`the person's withdrawal of a gate whose asking holds ${label} stands in the state and leaves the file as it is`, { skip: posixOnly }, async (t) => {
    const { server, review, root } = await resolutionProject(t);
    const id = await ask(server);
    const askedAt = askedAtOf(root, id);
    const file = resolutionPath(root, id, { askedAt });
    const bytes = contents(id, askedAt);
    await place(file, bytes);
    assert.equal((await withdraw(review, id)).status, 200);
    assert.equal(readFileSync(file, "utf8"), bytes, "the record stays byte for byte");
    const read = await coordination(server);
    assert.ok(read.state.closed.some((gate) => gate.id === id), "the withdrawal closed the gate");
    assert.equal(read.resolutions[id].resolver, "review-app", JSON.stringify(read.resolutions[id]));
  });
}

test("recording and taking back a resolution never replaces or removes a file this release cannot read", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "prism-unreadable-resolution-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const askedAt = "2026-12-01T10:00:00.000Z";
  const keys = [
    { key: { initiative: INITIATIVE, gate: "gate-0000aaaa", askedAt }, file: path.join(root, ".prism", "initiatives", INITIATIVE, "resolutions", "gate-0000aaaa", `${askingOf(askedAt)}.json`) },
    { key: { gate: "gate-0000bbbb", askedAt }, file: approvalResolutionPath(root, "gate-0000bbbb", askedAt) }
  ];
  const fields = { kind: "decision", outcome: "closed", resolver: "agent", evidence: { reason: null }, recordedBy: { machine: "here", harness: null, checkout: null }, at: askedAt };
  for (const { key, file } of keys) {
    for (const [label, contents] of UNREADABLE) {
      const bytes = contents(key.gate, askedAt);
      await place(file, bytes);
      await assert.rejects(recordResolution(root, key, fields, { strict: true }), /this release of Prism can read/, `a strict write over ${label} is refused`);
      assert.equal(await recordResolution(root, key, fields), null, `a review app write over ${label} records nothing`);
      assert.equal(readFileSync(file, "utf8"), bytes, `${label} stays after both writes`);
      // A resolution that this release wrote, then replaced by a file it cannot read before the update failed, is not taken back.
      rmSync(file);
      const written = await recordResolution(root, key, fields, { strict: true });
      assert.ok(written, "a missing record is written");
      await place(file, bytes);
      await undoResolution(root, key, written);
      assert.equal(readFileSync(file, "utf8"), bytes, `taking back leaves ${label} that arrived after the write`);
      rmSync(file);
    }
    // Taking back the bytes this release wrote still removes them.
    const written = await recordResolution(root, key, fields, { strict: true });
    assert.ok(existsSync(file));
    await undoResolution(root, key, written);
    assert.equal(existsSync(file), false, "the update's own resolution is taken back");
    // Taking back without a resolution that this release wrote changes nothing.
    await place(file, "{ not json");
    await undoResolution(root, key, null);
    assert.equal(readFileSync(file, "utf8"), "{ not json");
    rmSync(file);
  }
});
