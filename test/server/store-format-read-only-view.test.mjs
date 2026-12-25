import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { launch, openPage, skip, waitForView } from "./fixtures/kit-browser.mjs";
import { snapshot } from "./fixtures/repository-checkouts.mjs";
import { browserRequest, checkout, isolateGit, reviewBrowser, workspace } from "./fixtures/workspace-artifacts.mjs";
import { settled } from "./fixtures/wait.mjs";

// The review app shows a store that only a newer Prism may write as read-only, with that release and the local changes held, and refuses its writes.
// The review app runs in this process, so a test sets PRISM_STORE_FORMAT, which Prism reads at each check: 0 plays the older release.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));
const RELEASE = JSON.parse(await readFile(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { forgetMigrations } = await import("../../dist/server/workflow/record-store.mjs");

const MESSAGE = `This record store holds records of format 1, which Prism ${RELEASE} wrote, and this Prism ${RELEASE} understands format 0 and older, so it changes nothing in the store until you update Prism to ${RELEASE} or later. Reads keep working.`;
const shared = async (store) => Object.fromEntries(Object.entries(await snapshot(store)).filter(([file]) => !file.startsWith(".prism-sync/")));

// A folder store that this release wrote, so it records format 1, with one initiative.
async function formatOneStore(context) {
  forgetMigrations();
  delete process.env.PRISM_STORE_FORMAT;
  context.after(() => { delete process.env.PRISM_STORE_FORMAT; });
  const machine = await workspace(context);
  const root = await checkout(machine, "api");
  await updateInitiative({ projectRoot: root, initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: ["r.md#1"] }] });
  return { machine, root };
}

test("§18 the review index names a read-only store with its format, release, held changes, and message, and null for a writable one", async (context) => {
  const { root } = await formatOneStore(context);
  const review = await reviewBrowser(context, root);
  assert.equal((await browserRequest(review, "/api/index")).body.storeFormat, null);
  process.env.PRISM_STORE_FORMAT = "0";
  assert.deepEqual((await browserRequest(review, "/api/index")).body.storeFormat, { readOnly: true, storeFormat: 1, format: 0, release: RELEASE, heldChanges: 0, message: MESSAGE });
});

test("§20 the review app lists each store action as unavailable with the refusal, and refuses to apply one without changing the store", async (context) => {
  const { machine, root } = await formatOneStore(context);
  const review = await reviewBrowser(context, root);
  const writable = await browserRequest(review, `/api/actions?target=${encodeURIComponent("initiative:reports")}`);
  assert.equal(writable.status, 200);
  const action = writable.body.actions.find((item) => item.available);
  assert.ok(action, "a writable store offers at least one available initiative action");
  process.env.PRISM_STORE_FORMAT = "0";
  const listed = await browserRequest(review, `/api/actions?target=${encodeURIComponent("initiative:reports")}`);
  assert.equal(listed.status, 200);
  assert.ok(listed.body.actions.length > 0);
  for (const item of listed.body.actions) assert.deepEqual([item.id, item.available, item.reason], [item.id, false, MESSAGE]);
  const before = await shared(machine.store);
  const applied = await browserRequest(review, "/api/actions/apply", { method: "POST", body: { action: action.id, target: action.target, input: {}, revision: action.revision } });
  assert.equal(applied.status, 409);
  assert.deepEqual(applied.body, { code: "store_format_newer", message: MESSAGE });
  assert.deepEqual(await shared(machine.store), before);
});

test("§19 the status bar names a read-only store and the release it needs, and its details give the message and the held changes", { skip, timeout: 90000 }, async (context) => {
  const { machine, root } = await formatOneStore(context);
  const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
  const opened = [];
  const review = await startReviewServer({ projectRoot: root, openBrowser: async (url) => { opened.push(url); return true; } });
  context.after(() => review.close());
  process.env.PRISM_STORE_FORMAT = "0";
  await review.open([]);
  const page = await openPage(await launch(context), opened.at(-1));
  await waitForView(page);
  const label = page.locator("#store-sync-label");
  assert.equal(await settled(() => label.innerText(), `Read-only · needs Prism ${RELEASE}`), `Read-only · needs Prism ${RELEASE}`);
  assert.equal(await page.locator("#store-status").getAttribute("data-tone"), "danger");
  await page.locator("#store-status").click();
  const details = page.locator("#store-dialog");
  assert.equal(await settled(() => details.innerText().then((text) => text.includes(MESSAGE)), true), true, "the details give the refusal message");
  assert.match(await details.innerText(), /No local changes held/);
  // A store-format.json without a release, of a format above the 2 that this release understands, names a newer Prism.
  await writeFile(path.join(machine.store, "store-format.json"), `${JSON.stringify({ schemaVersion: 1, format: 3 })}\n`);
  delete process.env.PRISM_STORE_FORMAT;
  await page.reload();
  await waitForView(page);
  assert.equal(await settled(() => label.innerText(), "Read-only · needs a newer Prism"), "Read-only · needs a newer Prism");
  assert.deepEqual(page.errors, []);
});
