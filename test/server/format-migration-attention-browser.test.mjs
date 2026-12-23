import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CONFORMING, PATHS, REQUIREMENT } from "./fixtures/artifact-formats.mjs";
import { AUDIT, AUDIT_SOURCE, auditContent, auditProposal, readRun, runCheckout, runFor, runStore } from "./fixtures/format-migration-runs.mjs";
import { launch, openPage, skip as noBrowser, waitForView } from "./fixtures/kit-browser.mjs";
import { startActionReview } from "./fixtures/review-actions.mjs";
import { pause, repainted } from "./fixtures/wait.mjs";

// Where a format migration run shows in the review app besides its files' pages: each group of linked migrations that asks or failed is an Attention item
// that lists its files and says what happens to them, a failed group's sheet and its file's format finding offer the rerun, a migrated file says that Prism migrated it,
// and the Agents page names a run's session, and none of them links to a page of the run.

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-migration-attention-page-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

const skip = noBrowser;
const UNANCHORED = REQUIREMENT.replace('<a id="2"></a>\n', "");
const RECOMMENDATION = "Leave it unknown until the team decides.";
const BILLING = "docs/requirements/billing.md";
const BILLING_SOURCE = AUDIT_SOURCE.replace("# Audit log", "# Billing log");
const billingProposal = (run, extra = {}) => ({ ...auditProposal(run), source: BILLING, target: BILLING, content: auditContent().replace("# Audit log", "# Billing log"), ...extra });
const ALL_OR_NONE = /together, or none|or none of them|apply together with the rest|nothing of the run was applied/i;

async function opened(context, files, prepare, { store = false, open = [] } = {}) {
  const { root, call, hosts } = store ? await runStore(context, files) : await runCheckout(context, files);
  const saved = { ...process.env };
  Object.assign(process.env, hosts.env, { PRISM_REVIEW_APP_DIR: hosts.app, PLUGIN_DATA: privateData });
  context.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  });
  const prepared = await prepare(call);
  const { review, opened: urls } = await startActionReview(context, root);
  await review.open(open);
  const browser = await launch(context);
  const page = await openPage(browser, urls.at(-1));
  await waitForView(page);
  return { page, call, ...prepared };
}

const runLinks = (page) => page.evaluate(() => [...document.querySelectorAll("[data-artifact], [data-doc-link], a[href]")].map((element) => element.getAttribute("data-artifact") ?? element.getAttribute("data-doc-link") ?? element.getAttribute("href")).filter((value) => /migration-run/.test(value ?? "")));

const applied = async (call) => {
  const run = await runFor(call, PATHS.requirements);
  const proposed = await call("propose_migration", { run, type: "requirements", source: PATHS.requirements, target: PATHS.requirements, content: REQUIREMENT, summary: "Adds the anchor of section 2.", leftovers: [] });
  assert.equal(proposed.refused, false, proposed.text);
  return { run };
};

test("each asking group of a run is its own Attention item, whose sheet says its points are answered on its file's page", { skip, timeout: 120000 }, async (context) => {
  const { page } = await opened(context, { ...CONFORMING, [AUDIT]: AUDIT_SOURCE, [BILLING]: BILLING_SOURCE }, async (call) => {
    const run = await runFor(call, AUDIT);
    for (const proposal of [auditProposal(run), billingProposal(run)]) {
      const bare = await call("propose_migration", proposal);
      const asked = bare.value.points.map((point) => ({ point, recommendation: RECOMMENDATION }));
      assert.equal((await call("propose_migration", { ...proposal, asked })).refused, false);
    }
    assert.equal((await call("finish_migration_run", { run })).refused, false);
    assert.equal((await readRun(call, run)).status, "asking");
    return { run };
  }, { store: true });
  const items = page.locator("prism-inbox-item", { hasText: "Format migration" });
  await items.first().waitFor();
  assert.deepEqual((await items.allInnerTexts()).map((text) => text.includes(AUDIT) ? AUDIT : text.includes(BILLING) ? BILLING : text).sort(), [AUDIT, BILLING].sort(), "one item per group");
  await items.filter({ hasText: AUDIT }).first().click();
  const sheet = page.locator(".note-migration-question:visible");
  await sheet.waitFor();
  const text = await sheet.innerText();
  assert.ok(text.includes("Answer each one where it is, on the file's page, or accept Prism's recommendations for the file there"), text);
  assert.ok(text.includes(AUDIT) && !text.includes(BILLING), "the sheet lists only its group's file");
  await sheet.getByRole("button", { name: "Open the file" }).click();
  await page.locator("#artifact [data-proposed]").waitFor();
  assert.deepEqual(await runLinks(page), []);
  assert.deepEqual(page.errors, []);
});

test("a failed group's sheet ends with the rerun, lists by its time among the questions, and its file's format finding offers the rerun", { skip, timeout: 120000 }, async (context) => {
  const { page, run } = await opened(context, { ...CONFORMING, [PATHS.requirements]: UNANCHORED }, async (call) => {
    const id = await runFor(call, PATHS.requirements);
    // A question asked before the run failed lists after the failure, since Needs you lists the newest first.
    assert.equal((await call("update_roadmap", { expectedRevision: null, operations: [{ op: "add_initiative", id: "exports", title: "Exports", intent: "Export the records.", band: "Now" }] })).refused, false);
    const asked = await call("update_coordination_state", { initiative: "exports", expectedRevision: null, changes: { gateOperations: [{ op: "ask", kind: "decision", question: "Keep the old export layout?", context: "Two scripts still read it.", artifacts: [], options: [{ id: "keep", label: "Keep", consequence: "Both layouts." }, { id: "drop", label: "Drop", consequence: "Only the new one." }], recommended: { option: "keep", reason: "Both scripts read it." } }] } });
    assert.equal(asked.refused, false, asked.text);
    await pause(20, "the failure must be at least a millisecond newer than the question, which no event marks");
    assert.equal((await call("fail_migration_run", { run: id, reason: "The section numbers are ambiguous." })).refused, false);
    return { run: id };
  });
  // Actionability puts Needs your answer above Problems & blockers; switch to Newest first to verify timestamp ordering.
  await page.locator('[data-attention-group] prism-button').click();
  await page.locator('prism-menu[open] prism-menu-item[value="none"]').click();
  await page.locator('prism-inbox[label="Open items"]').waitFor();
  await repainted(page);
  const titles = await page.locator("prism-inbox-item").allInnerTexts();
  const failedAt = titles.findIndex((text) => text.includes("failed"));
  const questionAt = titles.findIndex((text) => text.includes("Keep the old export layout?"));
  assert.ok(failedAt >= 0 && questionAt >= 0 && failedAt < questionAt, `the newer failure lists before the older question: ${JSON.stringify(titles)}`);
  await page.getByText(`Format migration · ${PATHS.requirements} failed`).first().click();
  const rerun = page.locator(".note-migration-failed prism-button", { hasText: "Run again" });
  await rerun.waitFor();
  const [right, sheet] = [await rerun.boundingBox(), await page.locator(".note-migration-failed .gate-actions").boundingBox()];
  assert.ok(sheet.x + sheet.width - (right.x + right.width) <= 1, "the rerun sits at the sheet's end");
  assert.deepEqual(await runLinks(page), []);
  await page.getByText("Format findings").first().click();
  const finding = page.locator("prism-row", { hasText: PATHS.requirements }).locator("prism-button[data-migration-rerun]");
  await finding.waitFor();
  assert.equal(await finding.getAttribute("data-migration-rerun"), run);
  await finding.click();
  await page.getByText("Run the format migration again?").first().waitFor();
});

test("a partly applied run's failed group says that the run's other files applied and lists only its own files", { skip, timeout: 120000 }, async (context) => {
  const { page } = await opened(context, { ...CONFORMING, [PATHS.requirements]: UNANCHORED, [AUDIT]: AUDIT_SOURCE }, async (call) => {
    const { run } = await applied(call);
    assert.equal((await call("fail_migration_run", { run, reason: "The audit file mixes two decisions.", artifacts: [AUDIT] })).refused, false);
    assert.equal((await readRun(call, run)).status, "partly-applied");
    return { run };
  });
  const items = page.locator("prism-inbox-item", { hasText: "Format migration" });
  await items.first().waitFor();
  assert.equal(await items.count(), 1, "the applied group lists no item");
  await items.first().click();
  const sheet = page.locator(".note-migration-failed");
  await sheet.waitFor();
  const text = await sheet.innerText();
  assert.ok(text.includes("The audit file mixes two decisions."), text);
  assert.ok(text.includes("Nothing of this group was applied. Its file still breaks the format; the run's other files applied."), text);
  assert.ok(text.includes(AUDIT));
  assert.ok(!text.includes(PATHS.requirements), "the applied file is not listed as failed");
  assert.doesNotMatch(text, ALL_OR_NONE);
});

test("a store artifact that a run migrated says on its page that Prism migrated it, without a link to a run page", { skip, timeout: 120000 }, async (context) => {
  const { page } = await opened(context, { ...CONFORMING, [PATHS.requirements]: UNANCHORED }, async (call) => {
    const { run } = await applied(call);
    assert.equal((await call("finish_migration_run", { run })).refused, false);
    return { run };
  }, { store: true, open: [PATHS.requirements] });
  await page.getByText("Prism migrated this file into its format", { exact: false }).first().waitFor();
  assert.deepEqual(await runLinks(page), []);
});

test("the Agents page names a run's session Format migration with its type, without a link to a run page", { skip, timeout: 120000 }, async (context) => {
  const { page } = await opened(context, { ...CONFORMING, [PATHS.requirements]: UNANCHORED }, async (call) => ({ run: await runFor(call, PATHS.requirements) }), { open: ["agents"] });
  await page.getByText("Format migration", { exact: false }).first().waitFor();
  assert.match(await page.locator("body").innerText(), /Format migration[^\n]*Requirements/);
  assert.deepEqual(await runLinks(page), []);
});
