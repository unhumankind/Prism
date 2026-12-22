import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { launch, openPage, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { pause } from "./fixtures/wait.mjs";
import { isolateGit, ok, requirementFile, reviewBrowser, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { answer, FILE, pageUrl, project } from "./fixtures/workspace-artifacts-status.mjs";

// Contract clause 34 of the workspace-artifacts design: browser rendering of long approval statuses and live Recent changes updates.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

// Every text of a status that approving writes, up to the 200 characters that ask_approval accepts.
const LONG_STATUSES = [
  "Approved for the EU pilot only, pending legal review of data retention",
  "Approved for the EU pilot only, pending legal review of data retention in Germany and France, and the billing team's sign-off",
  `Approved for the EU pilot only, pending legal review of data retention in Germany and France, the billing team's sign-off, and a second reading by the security group before any ${"x".repeat(200)}`.slice(0, 200)
];

// Whether a text shows whole on the page: some text node of the card that names the file is exactly it, visible, and inside every box above it that clips its content.
// Pick the Attention list item of a file as the person does: back to the list where the list and the card take turns, then the item.
const pick = async (page, filePath) => {
  await page.evaluate((filePath) => {
    const back = document.querySelector("[data-attention-back]");
    if (back && back.offsetParent !== null) back.click();
    [...document.querySelectorAll("prism-inbox-item")].find((item) => item.textContent.includes(filePath))?.click();
  }, filePath);
  await page.waitForFunction((filePath) => [...document.querySelectorAll("[data-detail]")].some((sheet) => !sheet.hidden && sheet.textContent.includes(filePath)), filePath, { timeout: 5000 }).catch(() => {});
};

const shownWhole = (page, filePath, wanted) => page.evaluate(({ filePath, wanted }) => {
  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
  const texts = function* (root) {
    const nodes = [root];
    while (nodes.length) {
      const node = nodes.shift();
      if (node.nodeType === Node.TEXT_NODE) yield node;
      if (node.shadowRoot) nodes.push(...node.shadowRoot.childNodes);
      nodes.push(...node.childNodes);
    }
  };
  const cards = [...document.querySelectorAll("article")].filter((card) => card.textContent.includes(filePath));
  for (const card of cards) {
    for (const node of texts(card)) {
      if (node.data.trim() !== wanted) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      let whole = true;
      for (let element = parentOf(node); element && whole; element = parentOf(element)) {
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || element.classList?.contains("sr-only")) whole = false;
        const clips = [style.overflowX, style.overflowY].some((value) => value !== "visible");
        if (whole && clips) {
          const edge = element.getBoundingClientRect();
          // A glyph's box reaches a little above and below a tight line box, while a clipped line or word is a whole line or more.
          whole = box.left >= edge.left - 1 && box.right <= edge.right + 1 && box.top >= edge.top - 6 && box.bottom <= edge.bottom + 6;
        }
        if (element === card) break;
      }
      if (whole) return true;
    }
  }
  return false;
}, { filePath, wanted });

test("clause 34: the approval card shows the whole status that approving writes at every window width", { skip: noBrowser }, async (context) => {
  const { api, prism } = await project(context);
  const files = [];
  for (const [index, status] of LONG_STATUSES.entries()) {
    const file = `docs/requirements/long-${index}.md`;
    files.push(file);
    await writeArtifact(prism, file, requirementFile(`Long ${index}`));
    ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: file, status, question: "Approve this file?", context: "A long status." }] }));
  }
  const review = await reviewBrowser(context, api);
  const browser = await launch(context);
  const cut = [];
  for (const width of [390, 1440]) {
    const page = await openPage(browser, pageUrl(review, "attention"), { viewport: { width, height: 900 } });
    await page.waitForFunction((file) => document.body.textContent.includes(file) || [...document.querySelectorAll("*")].some((node) => node.shadowRoot?.textContent.includes(file)), files[0], { timeout: 10000 }).catch(() => {});
    for (const [index, status] of LONG_STATUSES.entries()) {
      // Attention shows one item's card at a time, so the person picks the approval from the list first.
      await pick(page, files[index]);
      if (!(await shownWhole(page, files[index], status))) cut.push(`${width}px: the ${status.length}-character status of ${files[index]}`);
      if (!(await shownWhole(page, files[index], "Draft"))) cut.push(`${width}px: the recorded status of ${files[index]}`);
    }
    await page.close();
  }
  assert.deepEqual(cut, [], "no status is cut off or hidden");
});

test("clause 34: a tab that watches Attention keeps an approval under Recent changes after its gate leaves Needs you", { skip: noBrowser }, async (context) => {
  const { api, prism } = await project(context);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const gate = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, question: "Approve billing?", context: "Billing." }] })).artifacts[0].gate;
  const review = await reviewBrowser(context, api);
  const browser = await launch(context);
  const watcher = await openPage(browser, pageUrl(review, "attention"), { viewport: { width: 1440, height: 900 } });
  await watcher.waitForFunction((file) => document.body.textContent.includes(file) || [...document.querySelectorAll("*")].some((node) => node.shadowRoot?.textContent.includes(file)), FILE, { timeout: 10000 }).catch(() => {});
  const recent = () => watcher.evaluate(() => document.querySelector("[data-recent-changes]")?.textContent ?? "");
  // Another tab of the same page answers the gate, as the person does on the card.
  assert.equal((await answer(review, { id: gate, choice: "approve", note: null })).status, 200);
  const samples = [];
  await watcher.waitForFunction((file) => document.querySelector("[data-recent-changes]")?.textContent.includes(file), FILE, { timeout: 10000 }).catch(() => {});
  for (let sample = 0; sample < 6; sample += 1) {
    samples.push((await recent()).includes(FILE));
    await pause(500, "the change list must stay shown over time, which only sampling over time can check");
  }
  await watcher.reload();
  await watcher.waitForFunction((file) => document.querySelector("[data-recent-changes]")?.textContent.includes(file), FILE, { timeout: 10000 }).catch(() => {});
  samples.push((await recent()).includes(FILE));
  assert.deepEqual(samples, samples.map(() => true), "Recent changes names the approved file at every sample and after a reload");
});
