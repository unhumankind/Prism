import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { answerGate, checkout, closeServers, git, isolateGit, ok, requirementFile, reviewBrowser, server, workspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { escapes, shownTooltip, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { defer } from "./fixtures/teardown.mjs";
import { QUESTION, blockBefore, notesOf, openInPanel, panel, tab } from "./fixtures/side-panel-notes.mjs";

// Requirements: docs/requirements/document-changes.md §17 and §18; contract clauses 1 to 12 of docs/plans/panel-document-changes/slice.md.
// A store document opened in the side panel shows the change marks, the compared version, and the show and hide toggle of its own page in the end of its one document toolbar,
// keeps its own shown or hidden choice per document, and, while an approval waits on it, says so and sends the person to the document's page to answer.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const FILE = "docs/requirements/retries.md";
const OTHER = "docs/requirements/timeouts.md";
const FRESH = "docs/requirements/backoff.md";
const PLAN = "docs/plans/retries/slice.md";
const req = (title, problem, goals, statement) => `# ${title}\n\nStatus: Draft\nCreated: 2026-11-07\nApproved: n/a\n\n## Problem\n\n${problem}\n\n## Goals\n\n${goals}\n\n## Non-goals\n\n- n/a\n\n## Design questions\n\n- n/a\n\n<a id="1"></a>\n## 1. ${title} bound\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: ${statement}\n\nRationale: A bound keeps connections free.\n\nRelated: n/a\n`;
const SENTENCE = "When a request times out, the client shall retry it until the total deadline elapses, at most three times.";
const EDITED = "When a request times out, the client shall retry it until the total deadline, counted from the first attempt, elapses.";
const ADDED = "Each retry waits a random interval, so clients that failed together do not retry together.";
const REMOVED = "Keep each retry cheap for the server.";
// The retry rules link the timeouts back, so a reader moves between the two pages; that paragraph stays the same in every version.
const DRAFT = req("Retries", `${SENTENCE}\n\nWhen a connection drops, the client shall retry the request, as [the timeouts](timeouts.md) say.`, `- Recover from short failures.\n- ${REMOVED}`, "The client shall stop retrying at the total deadline.");
// Three changes against the accepted version: one sentence changed, one paragraph added, one bullet removed.
const changed = (content) => content.replace(SENTENCE, EDITED).replace("## Goals", `${ADDED}\n\n## Goals`).replace(`- ${REMOVED}\n`, "");
const LINKING = req("Timeouts", "A request that waits too long holds a connection. The [retry rules](retries.md) decide what happens after a timeout, [the backoff](backoff.md) how long a retry waits, and [the retry plan](../plans/retries/slice.md) how it is built.", "- Free connections quickly.", "The client shall end a request after 30 seconds.");
const PLAN_DOC = "# Retries plan\n\n## Contract\n\n1. The client retries a timed-out request.\n";

const lineIn = (content, text) => content.split("\n").findIndex((line) => line.includes(text)) + 1;

/**
 * A review app on a store whose retry rules were approved and then changed by three blocks, with an agent's note on the changed sentence and one on an unchanged bullet;
 * askAgain asks their approval again. The timeouts link the retry rules, a requirement file never accepted, and a plan file.
 */
async function project(context, { askAgain = false } = {}) {
  defer(context, async () => {
    await closeServers();
    (await import("../../dist/server/workflow/record-store-sync.mjs")).cancelRecordSyncs();
  });
  const place = await workspace(context);
  defer(context, () => rm(place.parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const api = await checkout(place, "api", { paths: ["- Requirements: docs/requirements", "- Plans: docs/plans"] });
  git(api, "config", "user.name", "Ada Reviewer");
  const prism = await server(context, place, api, { env: { CLAUDE_CODE_SESSION_ID: "6d1d7e2a-6c3f-4a8e-9d21-7f0c3b9e4a16" }, client: { name: "claude-code", version: "2.1.330" } });
  const saved = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = place.app;
  defer(context, () => { if (saved === undefined) delete process.env.PRISM_REVIEW_APP_DIR; else process.env.PRISM_REVIEW_APP_DIR = saved; });
  const review = await reviewBrowser(context, api);
  await writeArtifact(prism, FILE, DRAFT);
  await writeArtifact(prism, OTHER, LINKING);
  await writeArtifact(prism, FRESH, requirementFile("Backoff"));
  await writeArtifact(prism, PLAN, PLAN_DOC);
  const ask = async (file = FILE) => ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: file, context: "Retries for the client." }] })).artifacts[0].gate;
  assert.equal((await answerGate(review, { id: await ask(), choice: "approve" })).status, 200);
  const approved = ok(await prism.call("get_artifact", { path: FILE }));
  const content = changed(approved.content);
  const written = ok(await prism.call("update_artifact", { operations: [{ op: "write", path: FILE, content, expectedVersion: approved.version }] })).artifacts[0];
  const note = async (text, words, extra = {}) => ok(await prism.call("update_notes", { path: FILE, operations: [{ op: "write", version: written.version, line: lineIn(content, words), text, ...extra }] })).results[0].note;
  const onChanged = await note("Does the first attempt's own timeout count toward the deadline?", "counted from the first attempt");
  const onKept = await note("Short means under a minute here.", "Recover from short failures");
  const gate = askAgain ? await ask() : null;
  return { prism, review, ask, gate, content, written, onChanged, onKept };
}

const toolbar = (page) => panel(page).locator("prism-doc-toolbar");
const toolbarEnd = (page) => toolbar(page).locator("[slot='end']");
const panelToggle = (page) => toolbar(page).getByRole("button", { name: /^(Show \d+ changes?|Show changes|Hide changes)$/ });
/** Waits until the panel's toggle has the accessible name and pressed state, and returns how many such buttons the toolbar holds. */
const toggleIs = async (page, name, pressed) => {
  const button = toolbar(page).getByRole("button", { name, exact: true, pressed });
  await button.first().waitFor({ timeout: 15000 });
  return button.count();
};
const pageToggle = (page) => page.locator("#artifact [data-changes-toggle]");
const banner = (page) => panel(page).locator("prism-banner").filter({ hasText: "Waits for your approval" });

/** Opens a file in the panel from the timeouts page by its link text and waits for the toolbar's end. */
async function inPanel(page, linkText) {
  await openInPanel(page, linkText);
  await toolbarEnd(page).first().waitFor({ timeout: 20000 });
  await repainted(page);
}

/** The computed background and edge colors of an element of a scope, beside what a kit token resolves to there. */
const colors = (page, selector, token) => page.evaluate(({ selector, token }) => {
  const element = document.querySelector(selector);
  const probe = document.createElement("span");
  probe.style.cssText = `color: var(${token});`;
  element.parentElement.append(probe);
  const tokenColor = getComputedStyle(probe).color;
  probe.remove();
  const style = getComputedStyle(element);
  return { background: style.backgroundColor, edge: style.borderInlineStartColor, token: tokenColor };
}, { selector, token });
const TRANSPARENT = "rgba(0, 0, 0, 0)";

test("clauses 1, 2, 3, 5: a changed document with no pending approval opens in the panel with its marks hidden, names its accepted version at the end of its one toolbar, and tells when and by whom on hover", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review } = await project(context);
  const page = await tab(context, review, OTHER);
  await inPanel(page, "retry rules");
  assert.equal(await panel(page).locator("prism-doc-toolbar").count(), 1, "one toolbar row, no second header");
  assert.match(await toolbarEnd(page).first().innerText(), /Compared with the accepted version/);
  assert.doesNotMatch(await toolbar(page).innerText(), /Ada Reviewer/, "the time and approver are no visible text");
  assert.equal(await panelToggle(page).count(), 1, "one toggle");
  assert.equal(await toggleIs(page, "Show 3 changes", false), 1);
  assert.equal(await panel(page).locator("[data-diff]").count(), 0, "the marks stay hidden while no approval waits");
  await toolbarEnd(page).getByText("Compared with the accepted version").hover();
  const tip = await settled(() => shownTooltip(page), (text) => typeof text === "string" && /by Ada Reviewer/.test(text));
  assert.match(tip ?? "", /accepted .* by Ada Reviewer/);
  assert.equal(await banner(page).count(), 0, "no approval waits, so the panel says nothing about one");
  assert.deepEqual(page.errors, []);
});

test("clauses 3, 4, 7: the toggle shows the page's marks on the panel's document with the notes at their blocks, leaves out the source lines and the legend, and hides them again", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review, onChanged, onKept } = await project(context);
  const page = await tab(context, review, OTHER);
  await inPanel(page, "retry rules");
  await panelToggle(page).click();
  const doc = panel(page).locator("prism-doc[notes]");
  await doc.locator('[data-diff="changed"]').first().waitFor({ timeout: 15000 });
  assert.equal(await toggleIs(page, "Hide changes", true), 1);
  assert.equal(await doc.locator('[data-diff="changed"]').count(), 1);
  assert.equal(await doc.locator('[data-diff="added"]').count(), 1);
  assert.equal(await doc.locator('[data-diff="removed"]').count(), 1);
  assert.match(await doc.locator('[data-diff="changed"] ins').first().innerText(), /counted from the first attempt/);
  assert.match(await doc.locator('[data-diff="changed"] del').first().innerText(), /at most three times/);
  await panel(page).locator(`prism-note[data-note='${onChanged}']`).waitFor({ timeout: 15000 });
  const changedBlock = await doc.locator('[data-diff="changed"]').getAttribute("data-block");
  assert.equal(await blockBefore(page, onChanged), changedBlock, "the note on the changed sentence stays under that block");
  assert.notEqual(await blockBefore(page, onKept), null, "the note on the unchanged bullet stays under its block");
  const removed = doc.locator('[data-diff="removed"]');
  assert.equal(await removed.getAttribute("data-block"), null, "a removed block has no block number, so it takes no note");
  await removed.hover();
  assert.equal(await removed.getByRole("button", { name: "Note on this block" }).count(), 0);
  assert.equal(await panel(page).locator("prism-segmented").count(), 0, "the panel has no Rendered or Source lines switch");
  assert.equal(await panel(page).getByText("Source lines").count(), 0);
  assert.equal(await panel(page).locator(".artifact-diff-legend, [data-baseline]").count(), 0, "the panel has no color legend and no baseline row of the page");
  await panelToggle(page).click();
  await doc.locator("[data-diff]").first().waitFor({ state: "detached", timeout: 15000 });
  assert.equal(await toggleIs(page, "Show 3 changes", false), 1);
  assert.deepEqual(page.errors, []);
});

test("clause 6: the panel keeps its own shown or hidden choice per document, apart from the page's", { skip: noBrowser, timeout: 240000 }, async (context) => {
  const { review } = await project(context);
  // The page's own choice does not carry into the panel.
  const page = await tab(context, review, FILE, { ready: "#artifact [data-baseline]" });
  await pageToggle(page).click();
  await page.locator('#artifact prism-doc [data-diff="changed"]').waitFor({ timeout: 15000 });
  await page.locator("#artifact a", { hasText: "the timeouts" }).first().click();
  await page.locator("#artifact a", { hasText: "retry rules" }).first().waitFor({ timeout: 15000 });
  await inPanel(page, "retry rules");
  assert.equal(await toggleIs(page, "Show 3 changes", false), 1, "the panel follows its own opening rule, not the page's choice");
  // The panel's choice holds while other files show in the panel and when the document comes back.
  await panelToggle(page).click();
  await panel(page).locator('prism-doc [data-diff="changed"]').waitFor({ timeout: 15000 });
  await inPanel(page, "the backoff");
  assert.match(await toolbarEnd(page).first().innerText(), /No earlier version to compare with/);
  await inPanel(page, "retry rules");
  await panel(page).locator('prism-doc [data-diff="changed"]').waitFor({ timeout: 15000 });
  assert.equal(await toggleIs(page, "Hide changes", true), 1);
  assert.deepEqual(page.errors, []);
});

test("clauses 5, 9, 10: a document waiting at an approval opens in the panel with its marks shown, a banner that sends the answer to its page, and no answer controls of its own", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review } = await project(context, { askAgain: true });
  const page = await tab(context, review, OTHER);
  await inPanel(page, "retry rules");
  await panel(page).locator('prism-doc [data-diff="changed"]').waitFor({ timeout: 15000 });
  assert.equal(await toggleIs(page, "Hide changes", true), 1, "an approval shows the changes at once");
  const waits = banner(page);
  await waits.waitFor({ timeout: 15000 });
  assert.equal(await waits.getAttribute("tone"), "info");
  assert.match(await waits.innerText(), /You answer it on the document's page, which shows the whole document with all its notes\./);
  assert.equal(await waits.getByRole("button", { name: "Open page to answer" }).count(), 1);
  const order = await page.evaluate(() => {
    const body = document.getElementById("side-panel-body");
    const [bar, note, doc] = ["prism-doc-toolbar", "prism-banner", "prism-doc"].map((tag) => body.querySelector(tag));
    return { afterToolbar: Boolean(bar.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING), beforeDoc: Boolean(note.compareDocumentPosition(doc) & Node.DOCUMENT_POSITION_FOLLOWING) };
  });
  assert.deepEqual(order, { afterToolbar: true, beforeDoc: true }, "the banner sits between the toolbar and the document");
  assert.equal(await panel(page).getByRole("radio", { name: /Approve|Request changes/ }).count(), 0, "the approval is answered on the page, not in the panel");
  assert.equal(await panel(page).getByRole("button", { name: "Send answer" }).count(), 0);
  assert.deepEqual(page.errors, []);
});

test("clause 9: a document never accepted that waits at its first approval shows the banner with nothing to compare with", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review, ask } = await project(context);
  await ask(FRESH);
  const page = await tab(context, review, OTHER);
  await inPanel(page, "the backoff");
  await banner(page).waitFor({ timeout: 15000 });
  assert.match(await toolbarEnd(page).first().innerText(), /No earlier version to compare with/);
  assert.equal(await panelToggle(page).count(), 0);
  assert.equal(await panel(page).locator("[data-diff]").count(), 0);
  assert.deepEqual(page.errors, []);
});

test("clause 1: a plan file in the panel names the version it compares with as its page does and waits at no approval", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review } = await project(context);
  const page = await tab(context, review, OTHER);
  await inPanel(page, "the retry plan");
  assert.match(await toolbarEnd(page).first().innerText(), /No earlier version to compare with/);
  assert.equal(await panelToggle(page).count(), 0);
  assert.equal(await banner(page).count(), 0);
  assert.deepEqual(page.errors, []);
});

for (const width of [1440, 390]) {
  test(`clause 10 at ${width} px: Open page to answer opens the document's page, where the approval waits with the changes shown`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { review } = await project(context, { askAgain: true });
    const page = await tab(context, review, OTHER, { width });
    await inPanel(page, "retry rules");
    await banner(page).getByRole("button", { name: "Open page to answer" }).click();
    const approval = page.locator("#artifact [data-approval]");
    await approval.waitFor({ timeout: 15000 });
    assert.match(await page.locator("#artifact").innerText(), /Retries/);
    await approval.getByRole("radio", { name: /Approve/ }).waitFor({ timeout: 15000 });
    assert.equal(await approval.getByRole("radio", { name: /Approve/ }).count(), 1, "the page offers the approval's answer");
    assert.equal(await pageToggle(page).getAttribute("aria-pressed"), "true", "the page shows the changes at once, by its own rule");
    await settled(() => page.locator("#side-panel").isVisible(), (visible) => visible === false);
    assert.equal(await page.locator("#side-panel").isVisible(), false, "the document moves to its page, so the panel closes");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 11: a gate asked and then answered while the document shows in the panel adds and then removes the banner without reopening it", { skip: noBrowser, timeout: 240000 }, async (context) => {
  const { review, ask } = await project(context);
  const page = await tab(context, review, OTHER);
  await inPanel(page, "retry rules");
  assert.equal(await banner(page).count(), 0);
  const gate = await ask();
  await banner(page).waitFor({ timeout: 60000 });
  assert.equal((await answerGate(review, { id: gate, choice: "approve" })).status, 200);
  await banner(page).waitFor({ state: "detached", timeout: 60000 });
  await settled(() => toolbarEnd(page).first().innerText(), (text) => /No changes since the accepted version/.test(text), 60000);
  assert.match(await toolbarEnd(page).first().innerText(), /No changes since the accepted version/);
  assert.equal(await panelToggle(page).count(), 0);
  assert.deepEqual(page.errors, []);
});

test("clause 12: a question note in the panel stays answerable while an approval waits on its document", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, written, content } = await project(context, { askAgain: true });
  const { note } = ok(await prism.call("update_notes", { path: FILE, operations: [{ op: "ask", version: written.version, line: lineIn(content, "random interval"), ...QUESTION }] })).results[0];
  const page = await tab(context, review, OTHER);
  await inPanel(page, "retry rules");
  await banner(page).waitFor({ timeout: 15000 });
  const question = panel(page).locator(`prism-note[data-note='${note}']`);
  await question.waitFor({ timeout: 15000 });
  const option = question.getByRole("radio", { name: /^No\b/ }).or(question.getByRole("button", { name: /^No\b/ })).first();
  await option.waitFor({ timeout: 20000 });
  await option.click();
  await question.getByRole("button", { name: /^(send )?answer$/i }).first().click();
  const answered = await settled(() => notesOf(prism, FILE), (notes) => notes.find((item) => item.id === note)?.gate?.status === "answered");
  assert.equal(answered.find((item) => item.id === note)?.gate?.answer?.choice, "no");
  assert.deepEqual(page.errors, []);
});

for (const [where, width, colorScheme] of [["panel", 1440, "light"], ["panel", 1440, "dark"], ["page", 1440, "light"]]) {
  test(`clause 8 on the ${where} at ${width} px ${colorScheme}: a marked block beside notes keeps its edge bar and marked words but takes no fill of its own`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { review } = await project(context);
    const page = await tab(context, review, where === "panel" ? OTHER : FILE, { colorScheme, ...(where === "page" ? { ready: "#artifact [data-baseline]" } : {}) });
    const scope = where === "panel" ? "#side-panel-body" : "#artifact";
    if (where === "panel") {
      await inPanel(page, "retry rules");
      await panelToggle(page).click();
    } else await pageToggle(page).click();
    await page.locator(`${scope} prism-doc[notes] [data-diff="added"]`).waitFor({ timeout: 15000 });
    await repainted(page);
    const added = await colors(page, `${scope} prism-doc[notes] > [data-diff="added"]`, "--prism-color-diff-added");
    assert.equal(added.background, TRANSPARENT, "an added block takes no fill");
    assert.equal(added.edge, added.token, "an added block keeps its edge bar in the added color");
    const removed = await colors(page, `${scope} prism-doc[notes] [data-diff="removed"]`, "--prism-color-diff-removed");
    assert.equal(removed.background, TRANSPARENT, "a removed block takes no fill");
    assert.equal(removed.edge, removed.token);
    assert.match(await page.locator(`${scope} prism-doc[notes] [data-diff="removed"]`).evaluate((element) => getComputedStyle(element).textDecorationLine), /line-through/, "a removed block stays struck");
    const inserted = await colors(page, `${scope} prism-doc[notes] [data-diff="changed"] ins`, "--prism-color-diff-added-soft");
    assert.equal(inserted.background, inserted.token, "the words a changed block gained keep their fill");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 7 at 390 px: the compared version and the toggle wrap under the notes navigator in the one toolbar, and nothing leaves the panel", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { review } = await project(context, { askAgain: true });
  const page = await tab(context, review, OTHER, { width: 390 });
  await inPanel(page, "retry rules");
  await panel(page).locator('prism-doc [data-diff="changed"]').waitFor({ timeout: 15000 });
  const boxes = await page.evaluate(() => {
    const bar = document.querySelector("#side-panel-body prism-doc-toolbar");
    const start = bar.querySelector("[slot='start']").getBoundingClientRect();
    const ends = [...bar.querySelectorAll("[slot='end']")].map((element) => element.getBoundingClientRect());
    const box = bar.getBoundingClientRect();
    return { startBottom: start.bottom, endTop: Math.min(...ends.map((end) => end.top)), endBottom: Math.max(...ends.map((end) => end.bottom)), barBottom: box.bottom };
  });
  assert.ok(boxes.endTop >= boxes.startBottom - 1, `the end wraps under the navigator (${JSON.stringify(boxes)})`);
  assert.ok(boxes.endBottom <= boxes.barBottom + 1, "the end stays inside the toolbar");
  assert.deepEqual(await escapes(page, "#side-panel-body"), []);
  assert.deepEqual(page.errors, []);
});
