import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { isolateGit, ok } from "./fixtures/workspace-artifacts.mjs";
import { skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { INDEX, PLAN, QUESTION, SHOWN, blockBefore, selectInPage, notesOf, openInPanel, panel, personNote, project, selectInPanel, tab, write } from "./fixtures/side-panel-notes.mjs";

// Contract clauses 9 to 15, 25, and 26 of notes in the side panel: a person writes, replies to, edits, addresses, and reopens notes in the side panel, answers a question note there, and the tab's own notes keep working beside it;
// the words of a new note stay marked while it is written, and a selection across two blocks says that a note covers words within one block.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

for (const width of [1440, 390]) {
  test(`clause 9 at ${width} px: Note on this block in the panel opens a composer under the block that stores nothing until Add note, and then stores the note`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review } = await project(context);
    const page = await tab(context, review, INDEX, { width });
    await openInPanel(page, "the billing plan");
    const block = panel(page).locator("prism-doc [data-block='5']");
    if (width <= 720) await block.tap(); else await block.hover();
    await block.getByRole("button", { name: "Note on this block" }).click();
    const composer = panel(page).locator(".note-inline-new");
    await composer.waitFor();
    assert.match(await composer.innerText(), /New note on 1\. Send invoices/);
    assert.equal(await composer.evaluate((element) => { let node = element.previousElementSibling; while (node && node.tagName === "PRISM-NOTE") node = node.previousElementSibling; return node?.getAttribute("data-block"); }), "5", "the composer sits under its block");
    assert.equal(await composer.getByRole("button", { name: "Add note" }).isDisabled(), true);
    await composer.getByRole("button", { name: "Cancel" }).click();
    await repainted(page);
    assert.equal(await composer.count(), 0);
    assert.deepEqual(await notesOf(prism), [], "nothing is stored");
    if (width <= 720) await block.tap(); else await block.hover();
    await block.getByRole("button", { name: "Note on this block" }).click();
    await composer.getByRole("textbox").fill("Which time zone?");
    await composer.getByRole("button", { name: "Add note" }).click();
    const [stored] = await settled(() => notesOf(prism), (notes) => notes.length === 1);
    assert.equal(stored.text, "Which time zone?");
    assert.equal(stored.block.index, 5);
    assert.equal(stored.words, null);
    assert.equal(stored.author.name, "Ada Reviewer");
    await panel(page).locator(`prism-note[data-note='${stored.id}']`).waitFor({ timeout: 15000 });
    assert.equal(await blockBefore(page, stored.id), "5");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 10: selecting words in one block of the panel opens the composer on those words, and a selection across two blocks opens none", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review } = await project(context);
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  await selectInPanel(page, 2, "payer waits", 3, "First item.");
  await repainted(page);
  assert.equal(await panel(page).locator(".note-inline-new").count(), 0, "a selection across two blocks gets no composer");
  await page.mouse.click(5, 5);
  await selectInPanel(page, 2, "payer waits");
  const composer = panel(page).locator(".note-inline-new");
  await composer.waitFor({ timeout: 15000 });
  assert.match(await composer.innerText(), /On “payer waits”/);
  await composer.getByRole("textbox").fill("Waits how long?");
  await composer.getByRole("button", { name: "Add note" }).click();
  const [stored] = await settled(() => notesOf(prism), (notes) => notes.length === 1);
  assert.equal(stored.block.index, 2);
  assert.deepEqual(stored.words, { text: "payer waits", start: SHOWN.indexOf("payer waits") });
  await panel(page).locator(`prism-doc mark[data-notes~='${stored.id}']`).waitFor({ timeout: 15000 });
});

test("clause 11: in the panel a person replies to a note, edits their own note, marks a note addressed, and reopens it", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const agents = await write(prism, version, 10, "Which day exactly?");
  const own = await personNote(review, PLAN, 2, "Who signs the report?");
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  const body = panel(page);
  const agentNote = body.locator(`prism-note[data-note='${agents}']`);
  await agentNote.waitFor({ timeout: 15000 });
  await agentNote.getByRole("button", { name: "Reply" }).click();
  await agentNote.getByRole("textbox", { name: "Reply" }).fill("The first working day.");
  await agentNote.getByRole("button", { name: "Reply", exact: true }).last().click();
  await settled(() => notesOf(prism), (notes) => notes.find((note) => note.id === agents)?.replies?.length === 1);
  await body.locator(`prism-note[data-note='${agents}']`).getByText("The first working day.").waitFor({ timeout: 15000 });
  const ownNote = body.locator(`prism-note[data-note='${own}']`);
  await ownNote.getByRole("button", { name: "Edit" }).click();
  const edit = ownNote.getByRole("textbox").last();
  await edit.fill("Who signs the report, and with which key?");
  await ownNote.getByRole("button", { name: "Save" }).click();
  await settled(() => notesOf(prism), (notes) => notes.find((note) => note.id === own)?.text === "Who signs the report, and with which key?");
  await body.locator(`prism-note[data-note='${own}']`).getByText(/Edited/).first().waitFor({ timeout: 15000 });
  await body.locator(`prism-note[data-note='${agents}']`).getByRole("button", { name: "Mark addressed" }).click();
  await settled(() => notesOf(prism), (notes) => notes.find((note) => note.id === agents)?.state === "addressed");
  const collapsed = body.locator(`prism-note[data-note='${agents}'][collapsed]`);
  await collapsed.waitFor({ timeout: 15000 });
  await collapsed.getByRole("button", { name: "Open the whole thread" }).click();
  await body.locator(`prism-note[data-note='${agents}']`).getByRole("button", { name: "Reopen" }).click();
  await settled(() => notesOf(prism), (notes) => notes.find((note) => note.id === agents)?.state === "open");
  assert.deepEqual(page.errors, []);
});

test("clause 12: typing @ in a composer of the panel mentions a work item, as the tab's composer does", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review } = await project(context);
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  const block = panel(page).locator("prism-doc [data-block='5']");
  await block.hover();
  await block.getByRole("button", { name: "Note on this block" }).click();
  const composer = panel(page).locator(".note-inline-new");
  const box = composer.getByRole("textbox");
  await box.click();
  await box.pressSequentially("Ask @");
  await composer.getByRole("option", { name: /Work item/ }).click();
  await page.keyboard.type("bill");
  await composer.getByRole("option", { name: /Billing on time/ }).click();
  assert.match(await box.inputValue(), /Ask @item:billing/);
  await composer.getByRole("button", { name: "Add note" }).click();
  const [stored] = await settled(() => notesOf(prism), (notes) => notes.length === 1);
  assert.deepEqual(stored.mentions, [{ kind: "item", id: "billing" }]);
});

test("clause 13: Escape in a composer of the panel keeps the panel open and the unsent text", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review } = await project(context);
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  const block = panel(page).locator("prism-doc [data-block='5']");
  await block.hover();
  await block.getByRole("button", { name: "Note on this block" }).click();
  const box = panel(page).locator(".note-inline-new").getByRole("textbox");
  await box.fill("Half a thought");
  await box.press("Escape");
  await repainted(page);
  assert.equal(await page.locator("#side-panel").isVisible(), true, "the panel stays open");
  assert.equal(await panel(page).locator(".note-inline-new").getByRole("textbox").inputValue(), "Half a thought");
});

for (const width of [1440, 390]) {
  test(`clause 14 at ${width} px: a question note in the panel takes an answer through the tab's question answer control, which records the gate's answer and shows the note answered`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review, version } = await project(context);
    const { note } = ok(await prism.call("update_notes", { path: PLAN, operations: [{ op: "ask", version, line: 10, ...QUESTION }] })).results[0];
    const page = await tab(context, review, INDEX, { width });
    await openInPanel(page, "the billing plan");
    const question = panel(page).locator(`prism-note[data-note='${note}']`);
    await question.waitFor({ timeout: 15000 });
    assert.equal(await question.getAttribute("type"), "question");
    assert.equal(await blockBefore(page, note), "5");
    // The question note's own answer control, whichever form the tab's question note gives it: the option No, then the control that sends the answer.
    const option = question.getByRole("radio", { name: /^No\b/ }).or(question.getByRole("button", { name: /^No\b/ })).first();
    await option.waitFor({ timeout: 20000 });
    await option.click();
    await question.getByRole("button", { name: /^(send )?answer$/i }).first().click();
    const answered = await settled(() => notesOf(prism), (notes) => notes.find((item) => item.id === note)?.gate?.status === "answered");
    const read = answered.find((item) => item.id === note);
    assert.equal(read.gate.answer.choice, "no");
    assert.equal(read.state, "addressed");
    await panel(page).locator(`prism-note[data-note='${note}'][state='addressed']`).waitFor({ timeout: 15000 });
    assert.deepEqual(page.errors, []);
  });
}

test("clause 15: the tab and the panel show the same document's notes at once, each in its own layout, and closing the panel leaves the tab's notes working", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const onWords = await write(prism, version, 5, "Signed with which key?", { words: "signed report" });
  const page = await tab(context, review, PLAN, { ready: "#artifact prism-doc [data-block]" });
  await page.locator("#artifact prism-note-marker").first().waitFor({ timeout: 15000 });
  await openInPanel(page, "this plan");
  await panel(page).locator(`prism-note[data-note='${onWords}']`).waitFor({ timeout: 15000 });
  assert.ok(await page.locator("#artifact prism-doc [data-block='2'] prism-note-marker").count(), "the tab keeps its markers");
  assert.equal(await page.locator("#artifact prism-note").count(), 0, "the tab keeps its notes out of the flow");
  await page.locator(`#artifact prism-doc mark[data-notes~='${onWords}']`).click();
  const popover = page.getByRole("dialog").filter({ hasText: "Signed with which key?" });
  await popover.waitFor({ timeout: 15000 });
  assert.equal(await panel(page).locator("[data-note-popover]").count(), 0, "the panel opens no popover");
  await page.keyboard.press("Escape");
  await repainted(page);
  await page.locator("#side-panel-close").click();
  await repainted(page);
  await page.locator(`#artifact prism-doc mark[data-notes~='${onWords}']`).click();
  await popover.waitFor({ timeout: 15000 });
  assert.deepEqual(page.errors, []);
});

test("clause 25: while a new note on selected words is written in the panel its words stay marked in the block, and Cancel removes the mark", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review } = await project(context);
  const page = await tab(context, review, INDEX);
  await openInPanel(page, "the billing plan");
  await selectInPanel(page, 2, "payer waits");
  const composer = panel(page).locator(".note-inline-new");
  await composer.waitFor({ timeout: 15000 });
  const marked = panel(page).locator("prism-doc [data-block='2'] mark", { hasText: "payer waits" });
  await composer.getByRole("textbox").click();
  await repainted(page);
  assert.ok(await marked.count(), "the words stay marked once the text box has focus and the selection is gone");
  assert.equal((await marked.first().innerText()).trim(), "payer waits");
  await composer.getByRole("button", { name: "Cancel" }).click();
  await repainted(page);
  assert.equal(await composer.count(), 0);
  assert.equal(await marked.count(), 0, "Cancel removes the mark");
  assert.deepEqual(await notesOf(prism), []);
  assert.deepEqual(page.errors, []);
});

for (const [where, width] of [["panel", 1440], ["phone tab", 390]]) {
  test(`clause 26 in the ${where}: a selection across two blocks shows that a note covers words within one block, stores nothing, and a press elsewhere removes the message`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review } = await project(context);
    const page = await tab(context, review, where === "panel" ? INDEX : PLAN, { width });
    const scope = where === "panel" ? "#side-panel-body" : "#artifact";
    if (where === "panel") {
      await openInPanel(page, "the billing plan");
      await selectInPanel(page, 2, "payer waits", 3, "First item.");
    } else {
      await page.locator("#artifact prism-doc [data-block]").first().waitFor({ timeout: 15000 });
      await selectInPage(page, scope, 2, "payer waits", 3, "First item.");
    }
    const message = page.locator(scope).getByText("A note covers words within one block.");
    await message.waitFor({ timeout: 15000 });
    assert.equal(await page.locator(`${scope} .note-inline-new`).count(), 0, "no composer opens");
    assert.deepEqual(await notesOf(prism), []);
    await page.evaluate(() => getSelection()?.removeAllRanges());
    const heading = page.locator(`${scope} prism-doc [data-block='1']`);
    if (width <= 720) await heading.tap(); else await heading.click();
    await repainted(page);
    assert.equal(await message.count(), 0, "a press elsewhere removes the message");
    assert.deepEqual(page.errors, []);
  });
}
