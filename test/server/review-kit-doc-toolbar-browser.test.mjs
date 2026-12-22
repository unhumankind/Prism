import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { launch, openPage, serveProject, skip, useAppDirectory } from "./fixtures/kit-browser.mjs";
import { repainted } from "./fixtures/wait.mjs";

// The document toolbar keeps its end at the row's end: on the start's line when both fit, wrapped below the start when they do not, and out of the row while no view gives it controls.

async function catalog(context, width = 1440) {
  await useAppDirectory(context);
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-kit-doc-toolbar-")));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), "## Paths\n- Plans: docs/plans/\n");
  const { base } = await serveProject(context, root);
  const browser = await launch(context);
  const page = await openPage(browser, `${base}/kit/catalog`, { viewport: { width, height: 900 } });
  await page.waitForFunction(() => customElements.get("prism-doc-toolbar") !== undefined, null, { timeout: 5000 });
  return page;
}

const START = `<prism-note-nav slot="start" index="1" total="3"></prism-note-nav><span slot="start">2 addressed</span>`;
const END = `<prism-badge slot="end" variant="status" tone="warning">Changed since the accepted version</prism-badge><prism-button slot="end" size="sm" pressed="false"><span>Show 4 changes</span></prism-button>`;

async function mount(page, width, html) {
  await page.evaluate(({ width, html }) => {
    document.querySelector("#fixture")?.remove();
    const frame = document.createElement("div");
    frame.id = "fixture";
    frame.style.width = width;
    frame.innerHTML = html;
    document.body.prepend(frame);
  }, { width, html });
  await repainted(page);
}

// Where the toolbar's row, start, and end are drawn, read through its shadow parts.
const geometry = (page, selector = "#fixture prism-doc-toolbar") => page.evaluate((selector) => {
  const toolbar = document.querySelector(selector);
  const box = (name) => {
    const element = toolbar.shadowRoot.querySelector(`.${name}`);
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, shown: getComputedStyle(element).display !== "none" && rect.width > 0 };
  };
  return { row: box("row"), start: box("start"), end: box("end") };
}, selector);

test("in a wide frame the toolbar's end shares the start's row and keeps to the row's end", { skip, timeout: 60000 }, async (context) => {
  const page = await catalog(context);
  await mount(page, "800px", `<prism-doc-toolbar>${START}${END}</prism-doc-toolbar>`);
  const { row, start, end } = await geometry(page);
  assert.equal(end.shown, true);
  assert.ok(Math.abs(end.top - start.top) < 1 || (end.top < start.bottom && start.top < end.bottom), `the end (${end.top}) is on the start's line (${start.top})`);
  assert.ok(end.left >= start.right, "the end follows the start");
  assert.ok(Math.abs(end.right - row.right) < 1, `the end's right (${end.right}) is the row's right (${row.right})`);
});

test("in a narrow frame the toolbar's end wraps below the start and still keeps to the row's end", { skip, timeout: 60000 }, async (context) => {
  const page = await catalog(context);
  await mount(page, "200px", `<prism-doc-toolbar>${START}${END}</prism-doc-toolbar>`);
  const { row, start, end } = await geometry(page);
  assert.equal(end.shown, true);
  assert.ok(end.top >= start.bottom - 0.5, `the end (${end.top}) is below the start (${start.bottom})`);
  assert.ok(Math.abs(end.right - row.right) < 1, `the end's right (${end.right}) is the row's right (${row.right})`);
});

test("the toolbar's end takes no room while its slot is empty and shows once a node is slotted", { skip, timeout: 60000 }, async (context) => {
  const page = await catalog(context);
  await mount(page, "800px", `<prism-doc-toolbar>${START}</prism-doc-toolbar>`);
  assert.equal((await geometry(page)).end.shown, false, "an empty end is hidden");
  await page.evaluate((html) => document.querySelector("#fixture prism-doc-toolbar").insertAdjacentHTML("beforeend", html), END);
  await repainted(page);
  const { row, end } = await geometry(page);
  assert.equal(end.shown, true, "a slotted end shows");
  assert.ok(Math.abs(end.right - row.right) < 1);
  await page.evaluate(() => { for (const node of document.querySelectorAll("#fixture prism-doc-toolbar [slot='end']")) node.remove(); });
  await repainted(page);
  assert.equal((await geometry(page)).end.shown, false, "the end hides again once it holds nothing");
});

test("the catalog's wide specimen shows the start and end on one row with the end at the row's end", { skip, timeout: 60000 }, async (context) => {
  const page = await catalog(context, 1440);
  const selector = "#entry-prism-doc-toolbar .catalog-specimen[data-specimen='wide'] prism-doc-toolbar";
  await page.locator(selector).waitFor({ timeout: 5000 });
  await repainted(page);
  const { row, start, end } = await geometry(page, selector);
  assert.equal(end.shown, true);
  assert.ok(end.top < start.bottom && start.top < end.bottom, `the end (${end.top}) is on the start's line (${start.top})`);
  assert.ok(Math.abs(end.right - row.right) < 1, `the end's right (${end.right}) is the row's right (${row.right})`);
  const narrow = await geometry(page, "#entry-prism-doc-toolbar .catalog-specimen[data-specimen='narrow'] prism-doc-toolbar");
  assert.ok(narrow.end.top >= narrow.start.bottom - 0.5, "the narrow specimen wraps its end below its start");
});
