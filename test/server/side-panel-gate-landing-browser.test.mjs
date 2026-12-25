import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { browserRequest, eventually, isolateGit, ok, requirementFile, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted } from "./fixtures/wait.mjs";
import { DOC, PLAN, QUESTION, panel, project, tab, write } from "./fixtures/side-panel-notes.mjs";

// Contract clauses 20 to 23 of notes in the side panel: a question's document opened in the side panel from its gate lands on the question's note under the block it is about.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const ask = async (prism, version, line) => ok(await prism.call("update_notes", { path: PLAN, operations: [{ op: "ask", version, line, ...QUESTION }] })).results[0];

// Attention with the question's card open, which on a phone is its own view.
async function questionCard(context, review, gate, options = {}) {
  await eventually(async () => (await browserRequest(review, "/api/entity?ref=attention")).body.data.needsYou.find((entry) => entry.id === gate), 30000, "the question on Attention");
  const page = await tab(context, review, "attention", { ...options, ready: "#artifact" });
  const card = page.locator("article.gate-question-note");
  if (!(await card.isVisible().catch(() => false))) await page.getByText(QUESTION.question).first().click();
  await card.waitFor({ timeout: 20000 });
  return { page, card };
}

async function openFromCard(page, card) {
  const row = card.locator(".gate-documents prism-row").first();
  await row.hover().catch(() => {});
  await row.getByRole("button", { name: /in the side panel/ }).click({ force: true });
  await panel(page).locator("prism-doc [data-block]").first().waitFor({ timeout: 15000 });
  await repainted(page);
}

// Where the note and its block sit in the panel: the block's top below the document toolbar, the note right after it, the note focused, and the navigator's place.
const landing = (page, id) => page.evaluate((id) => {
  const body = document.getElementById("side-panel-body");
  const note = body.querySelector(`prism-note[data-note="${CSS.escape(id)}"]`);
  let block = note?.previousElementSibling;
  while (block && block.tagName === "PRISM-NOTE") block = block.previousElementSibling;
  const bar = body.querySelector("prism-doc-toolbar")?.getBoundingClientRect();
  const view = body.getBoundingClientRect();
  const blockBox = block?.getBoundingClientRect();
  const noteBox = note?.getBoundingClientRect();
  return {
    block: block?.getAttribute("data-block") ?? null,
    blockVisible: Boolean(blockBox && bar && blockBox.top >= bar.bottom - 1 && blockBox.top < view.bottom),
    noteVisible: Boolean(noteBox && noteBox.top < view.bottom && noteBox.bottom > (bar?.bottom ?? view.top)),
    focused: document.activeElement === note || Boolean(note?.contains(document.activeElement)),
    collapsed: note?.hasAttribute("collapsed") ?? null,
    nav: body.querySelector("prism-note-nav")?.textContent.replace(/\s+/g, " ").trim() ?? ""
  };
}, id);

for (const [width, colorScheme] of [[1440, "light"], [1440, "dark"], [390, "light"]]) {
  test(`clause 20 at ${width} px ${colorScheme}: Open in side panel on a question's card lands on the question's note under the block it is about`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, other, review, version } = await project(context);
    // Notes before the question fill the panel above it, so landing on it scrolls.
    for (const line of [5, 7, 8]) await write(other, version, line, `A note that fills the panel above the question. `.repeat(12));
    const { note, gate } = await ask(prism, version, 10);
    const { page, card } = await questionCard(context, review, gate, { width, colorScheme });
    await openFromCard(page, card);
    const where = landing(page, note);
    const seen = await where;
    assert.equal(seen.block, "5");
    assert.equal(seen.blockVisible, true, "the block the question is about shows at the top of the panel, below its document toolbar");
    assert.equal(seen.noteVisible, true);
    assert.equal(seen.focused, true, "the question's note has focus");
    assert.match(seen.nav, /4 of 4 open notes/, "the navigator names the question as its current note");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 21: a question whose text is gone lands on its note among the notes whose text is gone", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const { note, gate } = await ask(prism, version, 12);
  await writeArtifact(prism, PLAN, DOC.replace("\nRead [this plan](slice.md) as the whole contract.\n", ""), { expectedVersion: version });
  const { page, card } = await questionCard(context, review, gate);
  await openFromCard(page, card);
  const gone = panel(page).locator(`.notes-gone prism-note[data-note='${note}']`);
  await gone.waitFor({ timeout: 15000 });
  assert.equal(await gone.evaluate((element) => {
    const body = document.getElementById("side-panel-body").getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.top < body.bottom && box.bottom > body.top;
  }), true, "the gone question is in the panel's view");
  assert.deepEqual(page.errors, []);
});

test("clause 22: pressing Open in side panel again while the panel shows the document lands on the note again", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, other, review, version } = await project(context);
  for (const line of [5, 7, 8]) await write(other, version, line, `A note that fills the panel above the question. `.repeat(12));
  const { note, gate } = await ask(prism, version, 10);
  const { page, card } = await questionCard(context, review, gate);
  await openFromCard(page, card);
  await page.evaluate(() => { document.getElementById("side-panel-body").scrollTop = 0; });
  await repainted(page);
  assert.equal((await landing(page, note)).blockVisible, false, "scrolled to the top, the question's block is out of view");
  await openFromCard(page, card);
  const seen = await landing(page, note);
  assert.equal(seen.blockVisible, true);
  assert.equal(seen.focused, true);
});

test("clause 23: a document of a gate that names no note or block opens in the panel at its top, with its notes", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review } = await project(context);
  const file = "docs/requirements/billing.md";
  const written = await writeArtifact(prism, file, requirementFile("Billing"));
  ok(await prism.call("update_notes", { path: file, operations: [{ op: "write", version: written.version, line: 26, text: "Which thing?" }] }));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: file, context: "Billing." }] }));
  const gate = asked.artifacts.at(-1).gate;
  await eventually(async () => (await browserRequest(review, "/api/entity?ref=attention")).body.data.needsYou.find((entry) => entry.id === gate), 30000, "the approval on Attention");
  const page = await tab(context, review, "attention", { ready: "#artifact" });
  const card = page.locator("article.gate-approval");
  if (!(await card.isVisible().catch(() => false))) await page.getByText("Billing").first().click();
  await card.waitFor({ timeout: 20000 });
  await openFromCard(page, card);
  await panel(page).locator("prism-note[data-note]").first().waitFor({ timeout: 15000 });
  assert.equal(await page.evaluate(() => document.getElementById("side-panel-body").scrollTop), 0);
  assert.deepEqual(page.errors, []);
});
