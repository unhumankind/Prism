import assert from "node:assert/strict";
import test from "node:test";

const { mergeAutonomyRecord } = await import("../../dist/server/workflow/setting-resolutions.mjs");

const entry = (id, at, value) => ({ id, value, resolver: "agent", evidence: { reason: null }, strength: "recorder-word", identity: null, recordedBy: {}, at });
const record = (schemaVersion, entries, extra = {}) => JSON.stringify({ schemaVersion, setting: "autonomy", entries, ...extra });

test("an autonomy record merge keeps every entry of both sides of this release's schema", () => {
  const local = record(1, [entry("setting-aaaaaaaaaaaaaaaa", "2026-01-01T00:00:00Z", "broad")]);
  const upstream = record(1, [entry("setting-bbbbbbbbbbbbbbbb", "2026-01-02T00:00:00Z", "full")]);
  const merged = JSON.parse(mergeAutonomyRecord({ base: null, local, upstream }).contents);
  assert.equal(merged.schemaVersion, 1);
  assert.deepEqual(merged.entries.map((each) => each.id), ["setting-aaaaaaaaaaaaaaaa", "setting-bbbbbbbbbbbbbbbb"]);
});

test("an autonomy record merge with a later release's record is a conflict, never a downgrade that drops its fields", () => {
  const ours = record(1, [entry("setting-aaaaaaaaaaaaaaaa", "2026-01-01T00:00:00Z", "broad")]);
  const newer = record(2, [entry("setting-bbbbbbbbbbbbbbbb", "2026-01-02T00:00:00Z", "full")], { signedSetter: { x: 1 } });
  for (const [local, upstream] of [[ours, newer], [newer, ours]]) {
    const result = mergeAutonomyRecord({ base: null, local, upstream });
    assert.equal(result.contents, undefined);
    assert.match(result.conflict, /schemaVersion 1/);
  }
  const base = mergeAutonomyRecord({ base: newer, local: ours, upstream: ours });
  assert.equal(base.contents, undefined);
  assert.match(base.conflict, /schemaVersion 1/);
});
