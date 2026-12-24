import assert from "node:assert/strict";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { POSIX, RELEASE, harnessMachine, pageRequest, readmeInstall, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, published, readUpdate, releaseSource, writeUpdate } from "./fixtures/release-source.mjs";

// The retry list of an update leaves out a harness that has since moved to a preview or past the update's release, and refuses a retry of
// it like any harness the list does not name; a harness that fails before any command runs, such as one whose program can no longer run,
// is recorded failed like any other, and its retry records its new reason. Contract: the keep-sessions-current scope, clauses 14, 15, and 18.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const NEXT = nextRelease(RELEASE);
const PREVIOUS = "0.0.1";
const PREVIEW = `${NEXT}-pr.12.1`;
const FAILURE = "Error: the marketplace cannot be added";
const offer = (fields = {}) => ({ offered: false, reason: null, release: null, retry: [], steps: [], ...fields });
const movedRecord = (failed) => ({ schemaVersion: 1, from: PREVIOUS, to: RELEASE, fromStoreFormat: 1, harnesses: [], failed, at: "2026-12-08T10:00:00.000Z", declined: null });

// The personal server of RELEASE, which a plugin started, after an update to RELEASE that `record` describes, with a release host answering `latest`.
async function served(context, machine, { record = null, latest = RELEASE } = {}) {
  const folder = await stateFolder(context);
  if (record) await writeUpdate(folder.directory, record);
  const source = await releaseSource(context, published(latest));
  const discovery = await startApp(folder, { ...machine.env, ...source.env });
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const read = () => pageRequest(discovery, "api/release-updates", { headers });
  const update = (body) => pageRequest(discovery, "api/release-updates/update", { method: "POST", headers, body });
  return { folder, read, update };
}

test("14 a failed harness that has since moved past the update's release leaves no update to retry", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(NEXT));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { read, update } = await served(context, machine, { record: movedRecord({ "claude-code": FAILURE }) });
  const listing = await read();
  assert.equal(listing.status, 200, listing.raw);
  assert.deepEqual(listing.body.update, offer(), "with no harness to retry there is no update's release");
  const refused = await update({ release: RELEASE, harnesses: ["claude-code"] });
  assert.deepEqual([refused.status, refused.body?.code], [409, "update_not_offered"], refused.raw);
  assert.deepEqual(machine.dialogs(), []);
});

test("14 15 a failed harness now on a preview is left out of the retry list, and a retry naming it is refused", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(PREVIEW));
  await machine.setState("codex", readmeInstall(PREVIOUS));
  const { read, update } = await served(context, machine, { record: movedRecord({ "claude-code": FAILURE, codex: FAILURE }) });
  const listing = await read();
  assert.equal(listing.status, 200, listing.raw);
  assert.deepEqual(listing.body.update, offer({ offered: true, release: RELEASE, retry: [{ id: "codex", name: "Codex", failure: FAILURE }] }));
  const refused = await update({ release: RELEASE, harnesses: ["claude-code"] });
  assert.deepEqual([refused.status, refused.body?.code, refused.body?.message], [409, "harness_not_failed", `Prism retries only the harnesses that the update to release ${RELEASE} left failed.`]);
  assert.deepEqual(machine.dialogs(), []);
  assert.equal(machine.state("claude").plugin.release, PREVIEW);
  const retry = await update({ release: RELEASE });
  assert.equal(retry.status, 200, retry.raw);
  assert.deepEqual(retry.body.results.map((result) => [result.id, result.outcome]), [["codex", "updated"]]);
  assert.equal(machine.state("claude").plugin.release, PREVIEW, "the preview stays as it is");
});

test("18 a harness whose program can no longer run is recorded failed by an update that names it", { skip }, async (context) => {
  const machine = await harnessMachine(context, { harnesses: ["codex"] });
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine, { latest: NEXT });
  const answer = await update({ release: NEXT, harnesses: ["claude-code", "codex"] });
  assert.equal(answer.status, 200, answer.raw);
  const [claude, codex] = answer.body.results;
  assert.equal(claude.outcome, "failed");
  assert.equal(codex.outcome, "updated");
  const record = await readUpdate(folder.directory);
  assert.deepEqual([record.from, record.to, record.harnesses, Object.keys(record.failed ?? {})], [RELEASE, NEXT, ["codex"], ["claude-code"]]);
  assert.equal(record.failed["claude-code"], claude.message);
});

test("18 a harness that fails before any command runs, alone, is still recorded failed", { skip }, async (context) => {
  const machine = await harnessMachine(context, { harnesses: ["codex"] });
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine, { latest: NEXT });
  const answer = await update({ release: NEXT, harnesses: ["claude-code"] });
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.results[0].outcome, "failed");
  assert.deepEqual(machine.dialogs(), [], "with no harness to change Prism asks nothing");
  const record = await readUpdate(folder.directory);
  assert.deepEqual([record?.to, record?.failed], [NEXT, { "claude-code": answer.body.results[0].message }]);
});

test("18 a retry of a harness whose program can no longer run records its new failure reason", { skip }, async (context) => {
  const machine = await harnessMachine(context, { harnesses: ["codex"] });
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, read, update } = await served(context, machine, { record: movedRecord({ "claude-code": FAILURE }) });
  const listing = await read();
  assert.deepEqual(listing.body.update, offer({ offered: true, release: RELEASE, retry: [{ id: "claude-code", name: "Claude Code", failure: FAILURE }] }));
  const retry = await update({ release: RELEASE });
  assert.equal(retry.status, 200, retry.raw);
  const [claude] = retry.body.results;
  assert.equal(claude.outcome, "failed");
  assert.notEqual(claude.message, FAILURE);
  const record = await readUpdate(folder.directory);
  assert.deepEqual(record.failed, { "claude-code": claude.message });
  assert.deepEqual(retry.body.listing.update.retry, [{ id: "claude-code", name: "Claude Code", failure: claude.message }]);
});
