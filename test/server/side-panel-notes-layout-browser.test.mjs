import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { isolateGit, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { INDEX, openInPanel, panel, project, selectInPage, selectInPanel, tab } from "./fixtures/side-panel-notes.mjs";

// Where notes in the side panel draw around the document: a heading the panel scrolls to stops below the sticky document toolbar,
// and the message about a selection across two blocks stays out of that selection and reaches assistive technology through a live region.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const LONG = "docs/plans/billing/long.md";
const LONG_DOC = `# Long plan\n\n${Array.from({ length: 30 }, (_, index) => `Paragraph ${index + 1} of the plan before its contract, long enough to wrap on a phone.`).join("\n\n")}\n\n## Contract\n\nThe contract follows.\n\n${Array.from({ length: 30 }, (_, index) => `Clause ${index + 1} of the contract.`).join("\n\n")}\n`;
const LINKS = "# Billing links\n\nRead [the contract](long.md#contract) first.\n";
const LINKS_PATH = "docs/plans/billing/links.md";

for (const width of [1440, 390]) {
  test(`at ${width} px a heading the panel scrolls to stops wholly below the document toolbar`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review } = await project(context);
    await writeArtifact(prism, LONG, LONG_DOC);
    await writeArtifact(prism, LINKS_PATH, LINKS);
    const page = await tab(context, review, LINKS_PATH, { width });
    await openInPanel(page, "the contract");
    await panel(page).locator("prism-doc-toolbar prism-note-nav").waitFor({ timeout: 15000 });
    const place = () => page.evaluate(() => {
      const body = document.getElementById("side-panel-body");
      const toolbar = body.querySelector("prism-doc-toolbar").getBoundingClientRect();
      const heading = [...body.querySelectorAll("prism-doc h2")].find((element) => element.textContent.trim() === "Contract").getBoundingClientRect();
      return { toolbarBottom: toolbar.bottom, headingTop: heading.top, headingBottom: heading.bottom, bodyBottom: body.getBoundingClientRect().bottom, scrolled: body.scrollTop };
    });
    const at = await settled(place, (value) => value.scrolled > 0);
    assert.ok(at.scrolled > 0, "the panel scrolls to the heading");
    assert.ok(at.headingTop >= at.toolbarBottom, `the heading's top (${at.headingTop}) is below the toolbar's bottom (${at.toolbarBottom})`);
    assert.ok(at.headingBottom <= at.bodyBottom, "the heading is in view");
    const padding = await panel(page).evaluate((body) => getComputedStyle(body).scrollPaddingTop);
    assert.ok(Number.parseFloat(padding) >= at.toolbarBottom - (await panel(page).evaluate((body) => body.getBoundingClientRect().top)) - 1, "the body's scroll padding clears the toolbar for a control brought into view");
    assert.deepEqual(page.errors, []);
  });
}

test("the message about a selection across two blocks is not part of that selection and is announced by a live region that was there before it", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review } = await project(context);
  const page = await tab(context, review, INDEX, { width: 1440 });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openInPanel(page, "the billing plan");
  const live = page.locator("[role='status'][data-note-cross-live='panel']");
  assert.equal(await live.count(), 1, "the panel's live region is in the page before any selection");
  assert.equal((await live.textContent()).trim(), "");
  await live.evaluate((element) => { element.dataset.before = "yes"; });
  await selectInPanel(page, 2, "payer waits", 3, "First item.");
  const message = panel(page).locator("[data-note-cross]");
  await message.waitFor({ timeout: 15000 });
  assert.equal(await message.getAttribute("role"), null, "the message itself is no second live region");
  await settled(() => live.textContent(), (text) => text.includes("A note covers words within one block."));
  assert.match(await live.textContent(), /A note covers words within one block\./);
  assert.equal(await live.getAttribute("data-before"), "yes", "the live region is the one that was there before the message");
  assert.equal(await message.evaluate((element) => getComputedStyle(element).userSelect), "none", "the message is not painted as selected");
  const selected = await page.evaluate(() => getSelection().toString());
  assert.match(selected, /payer waits/);
  assert.doesNotMatch(selected, /A note covers/, "the selection's text leaves the message out");
  await page.keyboard.press("Control+C");
  await repainted(page);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /payer waits/);
  assert.doesNotMatch(copied, /A note covers/, "a copy of the selection leaves the message out");
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await panel(page).locator("prism-doc [data-block='1']").click();
  await repainted(page);
  assert.equal(await message.count(), 0);
  assert.equal((await live.textContent()).trim(), "", "the live region empties with the message");
  assert.deepEqual(page.errors, []);
});

// The live region is exposed to assistive technology wherever the panel is: beside the page on a wide window, and inside the modal bottom sheet on a phone, which makes the rest of the page inert.
for (const width of [1440, 390]) {
  test(`at ${width} px the panel's live region is in the accessibility tree with the message about a selection across two blocks`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { review } = await project(context);
    const page = await tab(context, review, INDEX, { width });
    await openInPanel(page, "the billing plan");
    const live = page.locator("[role='status'][data-note-cross-live='panel']");
    assert.equal(await live.count(), 1, "the panel's live region is in the page before any selection");
    if (width <= 720) assert.equal(await live.evaluate((element) => Boolean(element.closest("#side-panel-sheet"))), true, "on a phone the live region is inside the bottom sheet");
    assert.equal(await live.evaluate((element) => Boolean(element.closest("#side-panel-body, #artifact"))), false, "the live region is outside the documents");
    await selectInPage(page, "#side-panel-body", 2, "payer waits", 3, "First item.");
    await panel(page).locator("[data-note-cross]").waitFor({ timeout: 15000 });
    await settled(() => live.textContent(), (text) => text.includes("A note covers words within one block."));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Accessibility.enable");
    const { result } = await cdp.send("Runtime.evaluate", { expression: "document.querySelector(\"[data-note-cross-live='panel']\")" });
    const { nodes: [region] } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
    assert.equal(region.ignored, false, `the live region is not ignored (${JSON.stringify(region.ignoredReasons ?? [])})`);
    assert.equal(region.role?.value, "status");
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const byId = new Map(nodes.map((node) => [node.nodeId, node]));
    const names = [];
    const walk = (node) => {
      if (!node) return;
      if (!node.ignored && node.name?.value) names.push(node.name.value);
      for (const child of node.childIds ?? []) walk(byId.get(child));
    };
    walk(byId.get(region.nodeId));
    assert.ok(names.some((name) => name.includes("A note covers words within one block.")), `the live region exposes the message (${JSON.stringify(names)})`);
    assert.deepEqual(page.errors, []);
  });
}
