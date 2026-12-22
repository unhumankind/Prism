import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { browserRequest, eventually, isolateGit, ok } from "./fixtures/workspace-artifacts.mjs";
import { ROOT, contrastFailures, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { controlledPath, writeStub } from "./fixtures/launched-sessions.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { PLAN, QUESTION, SHOWN, notesOf, panel, project, tab } from "./fixtures/side-panel-notes.mjs";

// Requirements: docs/requirements/document-notes.md §36, §37, and docs/requirements/note-answers.md §6.
// Contract: docs/plans/note-answers-one-press/slice.md clauses 1 to 6.
// A question note at its block is a conversation: its question, the recommended answer, its options as one single-choice chip group,
// and an Answer box, with one compact Goes to line whose chosen target's consequence is the send hint; its answer reads as its first reply.

const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

// A claude on PATH that lists no running agents and answers --version, so the asker can be resumed and a new session can start here.
const bin = path.join(environment, "question-conversation-bin");
await mkdir(bin, { recursive: true });
await writeStub(bin, "claude", `#!${process.execPath}\nconst a=process.argv.slice(2);if(a[0]==="agents"){process.stdout.write("[]\\n");process.exit(0)}if(a.includes("--version")){process.stdout.write("2.1.330\\n");process.exit(0)}\n`);
process.env.PATH = controlledPath(bin, process.env.PATH);

const NO = QUESTION.options[1];
const YES = QUESTION.options[0];
const WORDS = "Finance owns the term, and support learns it.";

// The question on the payer paragraph, block 2; with an initiative the answer can also start a new orchestration session.
async function ask(prism, version, { initiative = "billing" } = {}) {
  const asked = ok(await prism.call("update_notes", { path: PLAN, ...(initiative ? { initiative } : {}), operations: [{ op: "ask", version, line: 5, ...QUESTION }] })).results[0];
  return asked;
}

async function gateListing(review, gate) {
  const read = (await browserRequest(review, `/api/artifact?path=${encodeURIComponent(PLAN)}`)).body.artifact;
  const target = `${read.target.replace(/^artifact:/, "note-gate:")}#${gate}`;
  const action = await eventually(async () => (await browserRequest(review, `/api/actions?target=${encodeURIComponent(target)}`)).body.actions?.find((item) => item.id === "gate.answer"), 20000, "the question's answer action");
  return action.fields.find((field) => field.name === "goesTo") ?? null;
}

// The question's popover on the document's tab, opened from the block it is about.
async function popover(context, review, options = {}) {
  const page = await tab(context, review, PLAN, options);
  const block = page.locator("#artifact prism-doc [data-block][data-notes]").filter({ hasText: SHOWN }).first();
  await block.scrollIntoViewIfNeeded();
  await block.click({ position: { x: 4, y: 4 } });
  const dialog = page.getByRole("dialog").filter({ hasText: QUESTION.question });
  await dialog.waitFor({ timeout: 15000 });
  await repainted(page);
  return { page, dialog, note: dialog.locator("prism-note[type='question']").first() };
}

// The question in the side panel, opened from its card on Attention, which on a phone is the bottom sheet.
async function inPanel(context, review, gate, options = {}) {
  await eventually(async () => (await browserRequest(review, "/api/entity?ref=attention")).body.data.needsYou.find((entry) => entry.id === gate), 30000, "the question on Attention");
  const page = await tab(context, review, "attention", { ...options, ready: "#artifact" });
  const card = page.locator("article.gate-question-note");
  if (!(await card.isVisible().catch(() => false))) await page.getByText(QUESTION.question).first().click();
  await card.waitFor({ timeout: 20000 });
  const row = card.locator(".gate-documents prism-row").first();
  await row.hover().catch(() => {});
  await row.getByRole("button", { name: /in the side panel/ }).click({ force: true });
  const note = panel(page).locator("prism-note[type='question']").first();
  await note.waitFor({ timeout: 15000 });
  await repainted(page);
  return { page, card, note };
}

const chips = (note) => note.locator("prism-chip-choice").first();
const answerBox = (note) => note.getByRole("textbox", { name: "Answer" });
const answerButton = (note) => note.getByRole("button", { name: "Answer", exact: true });
const sendHint = (note) => note.locator("[data-send-hint]").first();

test("clause 1: the kit registers prism-chip-choice and prism-goes-to and documents their options in the catalog", { skip: noBrowser }, async () => {
  const kit = await import(pathToFileURL(path.join(ROOT, "dist/server/review/public/kit/kit.js")).href);
  const options = { "prism-chip-choice": ["label", "value"], "prism-goes-to": ["label", "value", "targets"], "prism-note": ["answered"] };
  for (const [tag, names] of Object.entries(options)) {
    const element = kit.KIT_ELEMENTS.find((item) => item.tag === tag);
    assert.ok(element, `KIT_ELEMENTS lists ${tag}`);
    for (const name of names) assert.ok(element.catalog.options.some((option) => option.name === name), `${tag} documents ${name}`);
  }
});

for (const colorScheme of ["light", "dark"]) {
  test(`clause 2 at 1440 px ${colorScheme}: a waiting question note at its block shows its question, the recommendation, and its options as one chip group, without the gate's context`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review, version } = await project(context);
    const { gate } = await ask(prism, version);
    const { page, note } = await popover(context, review, { colorScheme });
    assert.match(await note.innerText(), new RegExp(QUESTION.question.replace(/[?]/g, "\\?")));
    await note.getByText(`Recommended: ${NO.label}, because ${QUESTION.recommended.reason}`).waitFor({ timeout: 5000 });
    assert.equal(await chips(note).getAttribute("role"), "radiogroup");
    const radios = chips(note).getByRole("radio");
    assert.deepEqual(await radios.allInnerTexts(), [YES.label, NO.label], "one chip per option, in the gate's order");
    assert.equal(await note.getByText(QUESTION.context).count(), 0, "the gate's context stays with the gate's full form");
    assert.equal(await note.getByText("Your answer", { exact: true }).count(), 0, "no form heading");
    assert.deepEqual(await contrastFailures(page, "[role='dialog']"), []);
    assert.deepEqual(page.errors, []);
    await page.context().close();
    // The gate's card on Attention keeps the context.
    const { card, page: attention } = await inPanel(context, review, gate, { colorScheme });
    await card.getByText(QUESTION.context).first().waitFor({ timeout: 5000 });
    assert.deepEqual(attention.errors, []);
  });
}

test("clause 3: the chips are a single choice that a click or the arrow keys move", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  await ask(prism, version);
  const { page, note } = await popover(context, review);
  const radios = chips(note).getByRole("radio");
  const checked = async () => (await radios.evaluateAll((items) => items.map((item) => item.getAttribute("aria-checked"))));
  assert.deepEqual(await checked(), ["false", "false"], "nothing is chosen until the person chooses");
  await radios.nth(0).click();
  assert.deepEqual(await checked(), ["true", "false"]);
  assert.equal(await chips(note).getAttribute("value"), YES.id);
  await radios.nth(1).click();
  assert.deepEqual(await checked(), ["false", "true"], "choosing another option clears the first");
  await radios.nth(1).focus();
  await page.keyboard.press("ArrowLeft");
  assert.deepEqual(await checked(), ["true", "false"], "an arrow key moves the choice");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await checked(), ["false", "true"]);
  assert.equal(await chips(note).getAttribute("value"), NO.id);
  assert.deepEqual(page.errors, []);
});

test("clause 4: a waiting question note takes no Reply or Mark addressed, refuses an empty answer, and records a choice with words as the gate's answer", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const { note: noteId, gate } = await ask(prism, version);
  const { page, note } = await inPanel(context, review, gate);
  assert.equal(await note.getByRole("button", { name: "Reply", exact: true }).count(), 0);
  assert.equal(await note.getByRole("button", { name: "Mark addressed", exact: true }).count(), 0);
  await answerButton(note).click();
  await note.getByText("Pick an option or write an answer first.").waitFor({ timeout: 5000 });
  assert.equal((await notesOf(prism)).find((item) => item.id === noteId).gate.status, "pending", "an empty answer records nothing");
  await chips(note).getByRole("radio", { name: NO.label }).click();
  await answerBox(note).fill(WORDS);
  await answerButton(note).click();
  const answered = await settled(async () => (await notesOf(prism)).find((item) => item.id === noteId), (item) => item?.gate?.status === "answered");
  assert.equal(answered.gate.answer.choice, NO.id);
  assert.equal(answered.gate.answer.note, WORDS);
  assert.equal(answered.state, "addressed");
  assert.deepEqual(answered.replies ?? [], [], "the answer is the gate's answer, not a stored reply");
  assert.deepEqual(page.errors, []);
});

test("clause 5: with more than one target, Goes to is one picker line and the send hint is the chosen target's consequence", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const { gate } = await ask(prism, version);
  const field = await gateListing(review, gate);
  assert.ok(field && field.options.length > 1, "the probe's listing offers the resume and a new session here");
  const { page, note } = await popover(context, review);
  const line = note.locator("prism-goes-to");
  assert.equal(await line.count(), 1, "one Goes to line");
  assert.equal(await line.getAttribute("value"), field.preset);
  assert.equal(await line.locator("prism-menu-picker").count(), 1, "the other targets are in a picker");
  const preset = field.options.find((option) => option.value === field.preset);
  assert.equal(preset.kind, "resume");
  assert.equal((await sendHint(note).innerText()).trim(), preset.consequence);
  assert.equal(preset.consequence, "Resumes the session that asked with your answer.");
  const other = field.options.find((option) => option.kind === "new-session");
  await line.evaluate((element, value) => { element.value = value; element.dispatchEvent(new Event("change", { bubbles: true })); }, other.value);
  await repainted(page);
  assert.equal((await sendHint(note).innerText()).trim(), other.consequence);
  assert.equal(other.consequence, "Starts a new orchestration session with your answer.");
  await chips(note).getByRole("radio", { name: YES.label }).click();
  await answerButton(note).click();
  const continued = await settled(async () => (await notesOf(prism)).find((item) => item.gate?.id === gate), (item) => item?.gate?.status === "answered");
  assert.equal(continued.gate.answer.choice, YES.id);
  assert.deepEqual(page.errors, []);
});

test("clause 5: with one target, Goes to names it as plain text with no picker", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const { gate } = await ask(prism, version, { initiative: null });
  const field = await gateListing(review, gate);
  assert.equal(field?.options.length, 1);
  const { page, note } = await popover(context, review);
  const line = note.locator("prism-goes-to");
  assert.equal(await line.locator("prism-menu-picker").count(), 0);
  assert.match(await line.innerText(), new RegExp(`Goes to\\s+${field.options[0].display.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.equal((await sendHint(note).innerText()).trim(), field.options[0].consequence);
  assert.deepEqual(page.errors, []);
});

test("clause 5 at 390 px: the Goes to line keeps its label and target on one row in the bottom sheet", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const { gate } = await ask(prism, version);
  const { page, note } = await inPanel(context, review, gate, { width: 390 });
  const line = note.locator("prism-goes-to");
  await line.scrollIntoViewIfNeeded();
  const rows = await line.evaluate((element) => {
    const style = getComputedStyle(element);
    const height = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5;
    return element.getBoundingClientRect().height / height;
  });
  assert.ok(rows < 2, `the Goes to line spans ${rows.toFixed(2)} rows`);
  const box = await line.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390, "the line fits the phone's width");
  assert.deepEqual(page.errors, []);
});

test("clause 5: while a wait holds the question's gate, the answer shows no Goes to", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const { gate } = await ask(prism, version);
  const waiting = prism.call("wait_for_user_gate", { artifact: PLAN, gateIds: [gate], maxWaitMinutes: 1 });
  await settled(() => gateListing(review, gate), (field) => field === null, { timeout: 20000 });
  const { page, note } = await popover(context, review);
  assert.equal(await note.locator("prism-goes-to").count(), 0);
  await chips(note).getByRole("radio", { name: NO.label }).click();
  await answerButton(note).click();
  const result = ok(await waiting);
  assert.ok(JSON.stringify(result).includes(NO.id), "the waiting session gets the answer");
  assert.deepEqual(page.errors, []);
});

for (const colorScheme of ["light", "dark"]) {
  test(`clause 6 at 390 px ${colorScheme}: an answered question collapses to its answer and, opened, shows the answer as its first reply`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, review, version } = await project(context);
    const { note: noteId, gate } = await ask(prism, version);
    const asked = await inPanel(context, review, gate);
    await chips(asked.note).getByRole("radio", { name: NO.label }).click();
    await answerBox(asked.note).fill(WORDS);
    await answerButton(asked.note).click();
    await settled(async () => (await notesOf(prism)).find((item) => item.id === noteId), (item) => item?.gate?.status === "answered");
    await asked.page.context().close();
    const page = await tab(context, review, PLAN, { width: 390, colorScheme });
    const note = page.locator(`#artifact prism-note[data-note='${noteId}']`);
    await note.waitFor({ timeout: 15000 });
    await note.scrollIntoViewIfNeeded();
    assert.equal(await note.getAttribute("answered"), NO.label);
    assert.equal(await note.evaluate((element) => element.hasAttribute("collapsed")), true);
    await note.getByText(`Answered: ${NO.label}`).waitFor({ timeout: 5000 });
    await note.getByRole("button", { name: "Open the whole thread" }).click();
    await repainted(page);
    const first = note.locator("ol[slot='thread'] > li").first();
    assert.equal(await first.getAttribute("data-answer"), "", "the first item of the thread is the answer");
    const text = await first.innerText();
    assert.ok(text.includes(NO.label), "the answer names the chosen option");
    assert.ok(text.includes(WORDS), "the answer carries its words");
    assert.equal(await note.locator("prism-chip-choice").count(), 0, "an answered question offers no choice");
    assert.deepEqual((await notesOf(prism)).find((item) => item.id === noteId).replies ?? [], [], "the answer is drawn from the gate, not stored as a reply");
    assert.deepEqual(await contrastFailures(page, `#artifact prism-note[data-note='${noteId}']`), []);
    assert.deepEqual(page.errors, []);
  });
}
