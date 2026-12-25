// A store project whose documents take notes, a review app on it, and a browser tab that opens a document in the side panel, for the tests of notes in the side panel.
import { rm } from "node:fs/promises";
import { browserRequest, checkout, closeServers, git, ok, reviewBrowser, server, workspace, writeArtifact } from "./workspace-artifacts.mjs";
import { launch, settle } from "./kit-browser.mjs";
import { repainted } from "./wait.mjs";
import { defer } from "./teardown.mjs";

export const PLAN = "docs/plans/billing/slice.md";
export const INDEX = "docs/plans/billing/index.md";
// Blocks: 0 the title, 1 the section heading, 2 the payer paragraph, 3 and 4 the list items, 5 the requirement, 6 the paragraph that links the plan itself.
export const DOC = "# Billing\n\n## 1. Send invoices\n\nInvoices go out late, and the payer waits for a signed report.\n\n- First item.\n- Second item.\n\nRequirement: The system shall send invoices on the first day.\n\nRead [this plan](slice.md) as the whole contract.\n";
export const SHOWN = "Invoices go out late, and the payer waits for a signed report.";
// The index links the plan and a file of the checkout, which takes no notes.
export const INDEX_DOC = "# Billing index\n\nRead [the billing plan](slice.md) first, [the invoice model](model.puml) next, and [the readme](../../../README.md) after it.\n";
export const MODEL = "docs/plans/billing/model.puml";
export const QUESTION = { question: "Does an invoice include credit notes?", context: "Support counts credit notes as invoices, finance does not.", options: [{ id: "yes", label: "Yes", consequence: "Credit notes are invoices." }, { id: "no", label: "No", consequence: "Credit notes are their own term." }], recommended: { option: "no", reason: "Finance owns the term." } };
const SESSION = "5c2d7e2a-6c3f-4a8e-9d21-7f0c3b9e4a16";
const OTHER_SESSION = "5c2d7e2a-0000-4a8e-9d21-7f0c3b9e4a16";
const CLIENT = { name: "claude-code", version: "2.1.330" };

/** The project: two Prism servers of two agent sessions, a review app with a write session, the plan and the index written. */
export async function project(context) {
  let parent = null;
  defer(context, async () => {
    await closeServers();
    (await import("../../../dist/server/workflow/record-store-sync.mjs")).cancelRecordSyncs();
    if (parent) await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const place = await workspace(context);
  parent = place.parent;
  const api = await checkout(place, "api", { paths: ["- Requirements: docs/requirements", "- Plans: docs/plans"], files: { "README.md": "# Api\n\nThe billing service.\n" } });
  git(api, "config", "user.name", "Ada Reviewer");
  const prism = await server(context, place, api, { env: { CLAUDE_CODE_SESSION_ID: SESSION }, client: CLIENT });
  const other = await server(context, place, api, { env: { CLAUDE_CODE_SESSION_ID: OTHER_SESSION }, client: CLIENT });
  // Attention reads the askers of questions from the review app folder of this workspace.
  const saved = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = place.app;
  defer(context, () => { if (saved === undefined) delete process.env.PRISM_REVIEW_APP_DIR; else process.env.PRISM_REVIEW_APP_DIR = saved; });
  const review = await reviewBrowser(context, api);
  const close = review.close.bind(review);
  let closing = null;
  review.close = () => (closing ??= close());
  defer(context, () => review.close());
  const roadmap = ok(await prism.call("get_roadmap", {}));
  ok(await prism.call("update_roadmap", { expectedRevision: roadmap.revision ?? null, operations: [{ op: "add_initiative", id: "billing", title: "Billing on time", intent: "Send invoices on time.", band: "Next" }] }));
  const written = await writeArtifact(prism, PLAN, DOC);
  await writeArtifact(prism, INDEX, INDEX_DOC);
  return { place, api, prism, other, review, version: written.version };
}

/** An agent's note on a line of the plan's version, through Prism; returns its id. */
export const write = (prism, version, line, text, extra = {}, file = PLAN) => prism.call("update_notes", { path: file, operations: [{ op: "write", version, line, text, ...extra }] }).then(ok).then((result) => result.results[0].note);

/** A person's note on a block, written through the review app's note action as a page writes one; returns its id. */
export async function personNote(review, file, block, text, words = null) {
  const read = (await browserRequest(review, `/api/artifact?path=${encodeURIComponent(file)}`)).body;
  const shown = read.artifact.blocks[block].shown;
  const input = { block: String(block), words: words ? JSON.stringify({ text: words, start: shown.indexOf(words) }) : "", text, mentions: "[]" };
  const applied = await browserRequest(review, "/api/actions/apply", { method: "POST", body: { action: "note.write", target: read.artifact.target, input, revision: read.artifact.version } });
  if (applied.status !== 200) throw new Error(`note.write was refused: ${JSON.stringify(applied.body)}`);
  const notes = (await browserRequest(review, `/api/artifact?path=${encodeURIComponent(file)}`)).body.artifact;
  return notes.notes.find((note) => note.text === text)?.id ?? null;
}

export const notesOf = async (prism, file = PLAN) => ok(await prism.call("get_artifact", { path: file })).notes;

/** A browser tab of the review app at a window size and theme, opened on ref, with the review app's write session. */
export async function tab(context, review, ref, { width = 1440, height = 900, colorScheme = "light", ready = "#artifact prism-doc, #artifact .attention, #artifact" } = {}) {
  const browser = await launch(context);
  const phone = width <= 720;
  const tabContext = await browser.newContext({ viewport: { width, height: phone ? 844 : height }, colorScheme, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await tabContext.addInitScript((token) => sessionStorage.setItem("prism-write-session", token), review.writeHeaders["X-Prism-Write"]);
  const page = await tabContext.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(`${review.baseUrl.replace(/\/$/, "")}/review?artifact=${encodeURIComponent(ref)}`);
  await settle(page);
  await page.locator(ready).first().waitFor({ timeout: 15000 });
  return page;
}

/** The side panel's body, which holds what the panel shows, beside the page or in the phone's bottom sheet. */
export const panel = (page) => page.locator("#side-panel-body");

/** Alt+click on a link of the page shows its file in the side panel, and the panel has drawn the file's text. */
export async function openInPanel(page, linkText, ready = "prism-doc [data-block]") {
  await page.locator("#artifact a", { hasText: linkText }).first().click({ modifiers: ["Alt"] });
  await panel(page).locator(ready).first().waitFor({ timeout: 15000 });
  await repainted(page);
}

/** The data-block index of the block that a note element of the panel follows in the flow, skipping the other notes and composers after that block. */
export const blockBefore = (page, id) => page.evaluate((id) => {
  const note = document.querySelector(`#side-panel-body prism-note[data-note="${CSS.escape(id)}"]`);
  let node = note?.previousElementSibling;
  while (node && (node.tagName === "PRISM-NOTE" || node.classList.contains("note-inline"))) node = node.previousElementSibling;
  return node?.closest("[data-block]")?.getAttribute("data-block") ?? null;
}, id);

/** Selects words inside a block of the panel by dragging the mouse from their first to their last character, as a person selects them. */
export async function selectInPanel(page, fromBlock, from, toBlock = fromBlock, to = from) {
  const points = await page.evaluate(({ fromBlock, from, toBlock, to }) => {
    const point = (blockIndex, words, atEnd) => {
      const block = document.querySelector(`#side-panel-body prism-doc [data-block='${blockIndex}']`);
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf(words);
        if (at < 0) continue;
        const range = document.createRange();
        const offset = atEnd ? at + words.length : at;
        range.setStart(node, atEnd ? offset - 1 : offset);
        range.setEnd(node, atEnd ? offset : offset + 1);
        const rect = range.getBoundingClientRect();
        return { x: atEnd ? rect.right - 0.5 : rect.left + 0.5, y: rect.top + rect.height / 2 };
      }
      return null;
    };
    return [point(fromBlock, from, false), point(toBlock, to, true)];
  }, { fromBlock, from, toBlock, to });
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  await page.mouse.move(points[1].x, points[1].y, { steps: 8 });
  await page.mouse.up();
  await repainted(page);
}

/** Whether an element of the panel lies inside the panel body's visible box. */
export const inPanelView = (page, selector) => page.evaluate((selector) => {
  const body = document.getElementById("side-panel-body");
  const element = body.querySelector(selector);
  if (!element) return false;
  const outer = body.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  return box.bottom > outer.top && box.top < outer.bottom && box.height > 0;
}, selector);

/** Selects words of a block under scope as a long press on a phone leaves them selected: the document's selection set to the words, from the start of `from` to the end of `to`. */
export async function selectInPage(page, scope, fromBlock, from, toBlock = fromBlock, to = from) {
  await page.evaluate(({ scope, fromBlock, from, toBlock, to }) => {
    const find = (index, words, end) => {
      const block = document.querySelector(`${scope} prism-doc [data-block='${index}']`);
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf(words);
        if (at >= 0) return [node, end ? at + words.length : at];
      }
      throw new Error(`No "${words}" in block ${index}`);
    };
    const range = document.createRange();
    range.setStart(...find(fromBlock, from, false));
    range.setEnd(...find(toBlock, to, true));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, { scope, fromBlock, from, toBlock, to });
}
