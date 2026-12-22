import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { isolateGit, ok, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { escapes, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { DOC, INDEX, MODEL, PLAN, QUESTION, blockBefore, inPanelView, openInPanel, panel, personNote, project, tab, write } from "./fixtures/side-panel-notes.mjs";

// Contract clauses 1 to 8 and 24 of notes in the side panel: a store document in the side panel shows its notes under their blocks, with the document toolbar, highlights, and changed, gone, and addressed notes, at any window width, each note a hairline card set apart from its block.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

for (const [width, colorScheme] of [[1440, "light"], [1440, "dark"], [1024, "light"], [390, "light"]]) {
  test(`clauses 1, 2, and 4 at ${width} px ${colorScheme}: the panel shows each note under its block with its words highlighted, and a file that takes no notes shows none`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, other, review, version } = await project(context);
    const onWords = await write(prism, version, 5, "Signed with which key? ".repeat(20), { words: "signed report" });
    const onBlock = await write(other, version, 10, "Which day exactly?");
    const page = await tab(context, review, INDEX, { width, colorScheme });
    await openInPanel(page, "the billing plan");
    const body = panel(page);
    await body.locator(`prism-note[data-note='${onWords}']`).waitFor({ timeout: 15000 });
    assert.deepEqual(await body.locator("prism-doc[notes] [data-block]").evaluateAll((elements) => elements.map((element) => element.getAttribute("data-block"))), ["0", "1", "2", "3", "4", "5", "6"], "the panel numbers the blocks as the tab does");
    assert.equal(await blockBefore(page, onWords), "2");
    assert.equal(await blockBefore(page, onBlock), "5");
    assert.equal((await body.locator(`prism-doc mark[data-notes~='${onWords}']`).innerText()).trim(), "signed report");
    assert.ok(await body.locator(`prism-doc [data-block='5'][data-notes~='${onBlock}']`).count(), "a block note highlights its whole block");
    assert.match(await body.locator(`prism-note[data-note='${onWords}']`).innerText(), /Written on “signed report”/);
    assert.equal(await body.locator("prism-note-marker").filter({ visible: true }).count(), 0, "the panel shows no marker");
    assert.equal(await page.locator("[data-note-popover]").filter({ visible: true }).count(), 0, "the panel opens no popover");
    assert.deepEqual(await escapes(page, "#side-panel-body"), [], "a long note wraps inside the panel");
    // The index's tab is no store document with notes, and the panel's notes leave it as it was.
    assert.equal(await page.locator("#artifact prism-note").count(), 0);
    // A checkout file takes no notes, so the panel shows it without the notes bar, blocks, or note buttons.
    if (width > 720) {
      await page.locator("#artifact a", { hasText: "the readme" }).first().click({ modifiers: ["Alt"] });
      await body.getByText("The billing service.").waitFor({ timeout: 15000 });
      assert.equal(await body.locator("prism-note-nav, [data-block], prism-note").count(), 0);
      assert.equal(await body.getByRole("button", { name: "Note on this block" }).count(), 0);
    }
    assert.deepEqual(page.errors, []);
  });
}

// The computed style of the first open inline note under a scope, beside the values the kit's tokens resolve to there.
const inlineStyle = (page, scope) => page.evaluate((scope) => {
  const note = document.querySelector(`${scope} prism-doc[notes] prism-note:not([collapsed])`);
  const probe = document.createElement("div");
  probe.style.cssText = "margin-top: var(--prism-space-3); border-top: var(--prism-stroke) solid var(--prism-color-line);";
  note.parentElement.append(probe);
  const token = getComputedStyle(probe);
  const tokens = { gap: token.marginTop, stroke: token.borderTopWidth, line: token.borderTopColor };
  probe.remove();
  const style = getComputedStyle(note);
  let block = note.previousElementSibling;
  while (block && !block.hasAttribute("data-block")) block = block.previousElementSibling;
  return {
    tokens,
    margin: style.marginTop,
    widths: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
    colors: [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor],
    shadow: style.boxShadow,
    space: block ? note.getBoundingClientRect().top - block.getBoundingClientRect().bottom : null
  };
}, scope);

for (const [where, width, colorScheme] of [["panel", 1440, "light"], ["panel", 1440, "dark"], ["phone tab", 390, "light"]]) {
  test(`clause 24 in the ${where} at ${width} px ${colorScheme}: an inline note is a hairline card set apart from its block by the kit's gap, with no accent rule and no shadow`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review, version } = await project(context);
    const question = ok(await prism.call("update_notes", { path: PLAN, operations: [{ op: "ask", version, line: 5, ...QUESTION }] })).results[0].note;
    const page = await tab(context, review, where === "panel" ? INDEX : PLAN, { width, colorScheme });
    if (where === "panel") await openInPanel(page, "the billing plan");
    const scope = where === "panel" ? "#side-panel-body" : "#artifact";
    await page.locator(`${scope} prism-note[data-note='${question}']`).waitFor({ timeout: 15000 });
    const seen = await inlineStyle(page, scope);
    assert.equal(seen.margin, seen.tokens.gap, "the gap above a block's first note is the kit's --prism-space-3");
    assert.ok(seen.space >= Number.parseFloat(seen.tokens.gap) - 0.5, `the note sits at least that far below its block (${seen.space})`);
    assert.deepEqual(seen.widths, Array(4).fill(seen.tokens.stroke), "one hairline on every side, no heavier rule at the start");
    assert.deepEqual(seen.colors, Array(4).fill(seen.tokens.line), "every side in the line color, a question too");
    assert.equal(seen.shadow, "none");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 3: a diagram view in the panel is one block that takes notes as a whole, and its notes follow it", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review } = await project(context);
  const written = await writeArtifact(prism, MODEL, "@startuml\nclass Invoice\n@enduml\n");
  ok(await prism.call("update_notes", { path: MODEL, operations: [{ op: "write", version: written.version, line: 2, text: "Add the payer." }] }));
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the invoice model", "[data-block='0']");
  const body = panel(page);
  const note = body.getByText("Add the payer.");
  await note.waitFor({ timeout: 20000 });
  assert.equal(await body.locator("[data-block]").count(), 1, "the whole view is the one block 0");
  assert.equal(await note.evaluate((element) => Boolean(element.closest("[data-block]"))), false, "the note follows the view, not inside it");
  assert.match(await body.innerText(), /1 note on this view/);
  await body.locator("[data-block='0']").hover();
  assert.equal(await body.getByRole("button", { name: "Note on this block" }).count(), 1);
  assert.deepEqual(page.errors, []);
});

test("clause 5: the panel shows every note of a document, also past the first twenty that one read returns", { skip: noBrowser, timeout: 300000 }, async (context) => {
  const { review } = await project(context);
  const ids = [];
  for (let index = 0; index < 23; index += 1) ids.push(await personNote(review, PLAN, [2, 3, 4, 5][index % 4], `Note number ${index + 1}.`));
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  await settled(() => panel(page).locator("prism-note[data-note]").count(), (count) => count === 23);
  assert.equal(await panel(page).locator("prism-note[data-note]").count(), 23);
  assert.match(await panel(page).locator("prism-note-nav").innerText(), /23 open notes/);
});

for (const width of [1440, 390]) {
  test(`clauses 6 and 7 at ${width} px: the notes bar counts open and addressed notes, steps through open notes in document order in the panel, and stays in view while the panel scrolls`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, other, review, version } = await project(context);
    const last = await write(prism, version, 10, "On the requirement.");
    const first = await write(other, version, 5, "On the payer.", { words: "payer waits" });
    const addressed = await write(other, version, 7, "Sort them.");
    ok(await other.call("update_notes", { path: PLAN, operations: [{ op: "set_state", note: addressed, state: "addressed" }] }));
    const page = await tab(context, review, INDEX, { width });
    await openInPanel(page, "the billing plan");
    // The panel's document toolbar, a kit element, holds the notes navigator at its start.
    const bar = panel(page).locator("prism-doc-toolbar");
    const nav = bar.locator("prism-note-nav");
    await nav.waitFor({ timeout: 15000 });
    assert.match(await nav.innerText(), /2 open notes/);
    assert.match(await bar.innerText(), /1 addressed/);
    await nav.getByRole("button", { name: "Next open note" }).click();
    await repainted(page);
    assert.match(await nav.innerText(), /1 of 2 open notes/);
    assert.equal(await inPanelView(page, `prism-note[data-note='${first}']`), true, "the first open note in document order is in the panel's view");
    await nav.getByRole("button", { name: "Next open note" }).click();
    await repainted(page);
    assert.match(await nav.innerText(), /2 of 2 open notes/);
    assert.equal(await inPanelView(page, `prism-note[data-note='${last}']`), true);
    await nav.getByRole("button", { name: "Previous open note" }).click();
    await repainted(page);
    assert.match(await nav.innerText(), /1 of 2 open notes/);
    // Scrolled to its end, the panel still shows its notes bar and its head.
    await page.evaluate(() => {
      const body = document.getElementById("side-panel-body");
      body.lastElementChild?.scrollIntoView({ block: "end" });
    });
    await repainted(page);
    assert.equal(await nav.isVisible(), true);
    const barBox = await bar.boundingBox();
    const headBox = await page.locator("#side-panel-close").boundingBox();
    assert.ok(barBox && barBox.y >= 0 && barBox.y < page.viewportSize().height / 2, "the document toolbar stays at the top of the panel");
    assert.ok(headBox && headBox.y >= 0, "the panel's head stays in view");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 8: changed, gone, and addressed notes show in the panel as the tab shows them, and an addressed note opens to its thread with Reopen", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, other, review, version } = await project(context);
  const changed = await write(prism, version, 10, "Which day?", { words: "first day" });
  const goneWords = await write(prism, version, 5, "Which report?", { words: "signed report" });
  const gone = await write(other, version, 12, "Link the contract from the index too?");
  const addressed = await write(other, version, 7, "Sort the items.");
  ok(await other.call("update_notes", { path: PLAN, operations: [{ op: "reply", note: addressed, text: "Done." }, { op: "set_state", note: addressed, state: "addressed" }] }));
  await writeArtifact(prism, PLAN, DOC.replace("on the first day.", "on the first day of each month.").replace("a signed report.", "a sealed statement.").replace("\nRead [this plan](slice.md) as the whole contract.\n", ""), { expectedVersion: version });
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  const body = panel(page);
  const changedNote = body.locator(`prism-note[data-note='${changed}']`);
  await changedNote.waitFor({ timeout: 15000 });
  assert.match(await changedNote.innerText(), /Text changed since/);
  assert.match(await changedNote.innerText(), /send invoices on the first day\./, "the block text it was written on");
  assert.equal(await body.locator(`prism-doc [data-block='2'][data-notes~='${goneWords}']`).getAttribute("data-tone"), "changed", "words gone highlight the whole block in the warning tone");
  assert.match(await body.locator(`prism-note[data-note='${goneWords}']`).innerText(), /Written on “signed report”/);
  const goneSection = body.locator(".notes-gone");
  assert.match(await goneSection.innerText(), /Notes whose text is gone/);
  assert.equal(await goneSection.locator(`prism-note[data-note='${gone}']`).count(), 1, "a note whose text is gone follows the document");
  const collapsed = body.locator(`prism-note[data-note='${addressed}']`);
  assert.equal(await collapsed.getAttribute("collapsed"), "");
  assert.equal(await body.locator(`[data-notes~='${addressed}']`).count(), 0, "an addressed note highlights nothing");
  await collapsed.getByRole("button", { name: "Open the whole thread" }).click();
  await repainted(page);
  assert.match(await collapsed.innerText(), /Done\./);
  assert.ok(await collapsed.getByRole("button", { name: "Reopen" }).count());
  assert.deepEqual(page.errors, []);
});
