import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { launch, openPage, serveProject, skip, useAppDirectory } from "./fixtures/kit-browser.mjs";
import { removeLast } from "./fixtures/teardown.mjs";
import { repainted } from "./fixtures/wait.mjs";

// Tab and Shift+Tab in a kit dialog whose body scrolls: every stop is reached in both directions, whatever the body holds and whether or
// not the dialog has a footer.

const LONG = Array.from({ length: 80 }, (_, index) => `<p>Line ${index + 1} of a long body.</p>`).join("");
const FOOTER = '<prism-button slot="footer" id="keep" autofocus>Keep</prism-button><prism-button slot="footer" id="confirm">Confirm</prism-button>';

/** Opens a dialog with this content and answers what has the focus, first and after each of these keys. */
async function walk(page, content, keys) {
  await page.evaluate((html) => {
    document.getElementById("tab-dialog")?.remove();
    document.body.insertAdjacentHTML("beforeend", `<prism-dialog id="tab-dialog" heading="Long">${html}</prism-dialog>`);
    const part = document.getElementById("part");
    part?.style.setProperty("height", "80px");
    part?.style.setProperty("overflow", "auto");
    document.getElementById("tab-dialog").show();
  }, content);
  await repainted(page);
  const focused = () => page.evaluate(() => {
    const active = document.activeElement;
    return active.id || ["prism-dialog-close", "prism-dialog-body"].find((name) => active.classList.contains(name))?.slice("prism-dialog-".length) || active.localName;
  });
  const seen = [await focused()];
  for (const key of keys) {
    await page.keyboard.press(key);
    seen.push(await focused());
  }
  return seen;
}

const times = (key, count) => Array(count).fill(key);

test("Tab cycles through a dialog whose body scrolls, in both directions", { skip, timeout: 120000 }, async (context) => {
  await useAppDirectory(context);
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-kit-dialog-")));
  removeLast(context, root);
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), "## Paths\n- Plans: docs/plans/\n");
  const { base } = await serveProject(context, root);
  const page = await openPage(await launch(context), `${base}/kit/catalog`);
  await page.waitForFunction(() => customElements.get("prism-dialog") !== undefined);

  await context.test("a body without a control is a stop between Close and the footer", async () => {
    const cycle = ["keep", "confirm", "close", "body"];
    assert.deepEqual(await walk(page, LONG + FOOTER, times("Tab", 5)), [...cycle, ...cycle.slice(0, 2)]);
    assert.deepEqual(await walk(page, LONG + FOOTER, times("Shift+Tab", 5)), ["keep", "body", "close", "confirm", "keep", "body"]);
  });

  await context.test("the arrow keys scroll that body", async () => {
    await walk(page, LONG + FOOTER, ["Shift+Tab", "PageDown"]);
    await page.waitForFunction(() => document.querySelector("#tab-dialog .prism-dialog-body").scrollTop > 0);
  });

  await context.test("a dialog without a footer reaches its body", async () => {
    assert.deepEqual(await walk(page, LONG, ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]), ["close", "body", "close", "body", "close"]);
  });

  await context.test("a body with a control is no stop of its own", async () => {
    assert.deepEqual(await walk(page, `<prism-button id="inner">Inner</prism-button>${LONG}${FOOTER}`, times("Tab", 4)), ["keep", "confirm", "close", "inner", "keep"]);
  });

  await context.test("a scrolling part inside the body leads on to the footer", async () => {
    const part = `<prism-button id="inner">Inner</prism-button><div id="part">${LONG}</div>`;
    assert.deepEqual(await walk(page, part + FOOTER, times("Tab", 5)), ["keep", "confirm", "close", "inner", "part", "keep"]);
  });

  await context.test("a body that fits is no stop", async () => {
    assert.deepEqual(await walk(page, `<p>Short.</p>${FOOTER}`, times("Tab", 3)), ["keep", "confirm", "close", "keep"]);
  });
});
