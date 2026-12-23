import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { CLOUD_ENV, CLOUD_SESSION, LOCAL_ENV, MACHINE, askedGate, card } from "./fixtures/answer-continues.mjs";
import { escapes, launch, openPage, ROOT, reviewUrl, serveProject, skip, useAppDirectory, waitForView } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §48, §50.
// Contract: docs/plans/answer-continues-work/asker-session-details/slice.md clauses 2 to 6, 10.
// The Asked by chip is a quiet kit button that opens a popover with the asking session's harness, computer, checkout, and time,
// and for a cloud asker a link that opens its cloud session; the tooltip of a cloud asker whose account is unknown says what an answer does.

const NAME = `Claude Code on ${MACHINE}`;
const SESSION_URL = `https://claude.ai/code/session_${CLOUD_SESSION.slice("cse_".length)}`;
const UNVERIFIED_TIP = "Prism knows this cloud session but not which Claude account started it, because an older Prism asked this question. Your answer tries to wake it from this computer. If another account owns it, Claude Code refuses and the card says so. You can always open it from the link.";

// This machine's Attention page with the gate's card shown, at a width.
async function attention(t, review, id, width = 1440) {
  const browser = await launch(t);
  const page = await openPage(browser, reviewUrl(review.base, "attention"), { viewport: { width, height: 900 } });
  await waitForView(page);
  await settled(() => page.locator(".attention-detail .gate-asker").count(), (count) => count > 0);
  return page;
}

const chip = (page) => page.locator(".attention-detail .gate-asker prism-button");
const facts = async (dialog) => ({
  terms: (await dialog.locator("prism-facts dt").allInnerTexts()).map((text) => text.trim()),
  values: (await dialog.locator("prism-facts dd").allInnerTexts()).map((text) => text.trim())
});

test("clauses 2, 3, 4: a cloud asker's chip opens a popover with its details and a link that opens its cloud session", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: CLOUD_ENV });
  const asker = (await card(review, id)).asker;
  const page = await attention(t, review, id);
  const button = chip(page);
  assert.equal(await button.count(), 1, "the Asked by line holds one kit button");
  assert.equal(await button.getAttribute("variant"), "ghost");
  assert.equal(await button.locator("prism-avatar").count(), 1, "the avatar sits in the button");
  assert.equal((await button.locator("strong").innerText()).trim(), NAME, "the name sits in the button");
  assert.equal(await button.locator('prism-icon[name="chevron-down"]').count(), 1, "a chevron says it opens");
  assert.equal(await page.locator(".attention-detail .gate-asker .gate-asker-state").count(), 1, "the state icon stays beside the button");
  const native = button.locator("button");
  assert.equal(await native.getAttribute("aria-haspopup"), "dialog");
  assert.equal(await native.getAttribute("aria-expanded"), "false");
  await button.click();
  const dialog = page.getByRole("dialog", { name: NAME });
  await settled(() => dialog.isVisible(), true);
  assert.equal(await native.getAttribute("aria-expanded"), "true");
  assert.deepEqual(await facts(dialog), { terms: ["Harness", "Computer", "Checkout", "Asked", "Started by"], values: ["Claude Code", MACHINE, `${asker.checkout} · cloud session`, (await facts(dialog)).values[3], "Ada Reviewer (ada@example.invalid)"] });
  assert.equal(await dialog.locator(`prism-facts dd prism-time[datetime="${asker.askedAt}"]`).count(), 1, "Asked shows the time it asked, kept current");
  assert.notEqual((await facts(dialog)).values[3], "", "the time reads in words");
  const link = dialog.getByRole("link", { name: "Open session" });
  assert.equal(await link.count(), 1);
  assert.equal(await link.getAttribute("href"), SESSION_URL);
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await dialog.locator('prism-chip[tone="accent"] prism-icon[slot="start"][name="external"]').count(), 1, "the link is an accent chip led by the external glyph");
  await page.keyboard.press("Escape");
  await settled(() => dialog.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.localName === "prism-button" && Boolean(document.activeElement.closest(".gate-asker"))), true, "Escape returns focus to the chip");
  assert.deepEqual(page.errors, []);
});

test("clause 5: the avatar stands clear of the name, and the link clear of the details", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: CLOUD_ENV });
  const page = await attention(t, review, id);
  const button = chip(page);
  const avatar = await button.locator("prism-avatar").boundingBox();
  const name = await button.locator("strong").boundingBox();
  assert.ok(name.x - (avatar.x + avatar.width) >= 6, `the avatar ends ${name.x - (avatar.x + avatar.width)} px before the name`);
  await button.click();
  const dialog = page.getByRole("dialog", { name: NAME });
  await settled(() => dialog.isVisible(), true);
  await repainted(page);
  const list = await dialog.locator("prism-facts").boundingBox();
  const link = await dialog.locator("prism-chip").boundingBox();
  assert.ok(link.y - (list.y + list.height) >= 8, `the link starts ${link.y - (list.y + list.height)} px under the details`);
  for (const term of await dialog.locator("prism-facts dt").all()) {
    const box = await term.boundingBox();
    const value = await term.evaluate((node) => {
      const next = node.nextElementSibling.getBoundingClientRect();
      return { y: next.y, height: next.height };
    });
    assert.ok(Math.abs(box.y + box.height / 2 - (value.y + Math.min(value.height, box.height) / 2)) <= 4, "each term and its value share a line");
  }
});

test("clause 5: at phone width the open popover stays inside the window", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: CLOUD_ENV });
  const page = await attention(t, review, id, 390);
  // A phone-width Attention opens on its list, so the gate's Needs you item is picked first, which shows its card.
  await page.locator("prism-inbox-item").filter({ hasText: "Keep the old export layout?" }).click();
  await settled(() => chip(page).isVisible(), true);
  await chip(page).click();
  const dialog = page.getByRole("dialog", { name: NAME });
  await settled(() => dialog.isVisible(), true);
  await repainted(page);
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390 + 1, "the popover fits the window");
  assert.deepEqual(await escapes(page, "prism-popover"), []);
});

test("clauses 3, 4: a local asker's popover has its details and no link", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: LOCAL_ENV });
  const asker = (await card(review, id)).asker;
  const page = await attention(t, review, id);
  await chip(page).click();
  const dialog = page.getByRole("dialog", { name: NAME });
  await settled(() => dialog.isVisible(), true);
  const shown = await facts(dialog);
  assert.deepEqual([shown.terms, shown.values.slice(0, 3), shown.values[4]], [["Harness", "Computer", "Checkout", "Asked", "Started by"], ["Claude Code", MACHINE, asker.checkout], "Ada Reviewer (ada@example.invalid)"]);
  assert.equal(await dialog.getByRole("link").count(), 0);
  assert.equal(await dialog.locator("prism-chip").count(), 0);
});

test("clause 2: an unknown asker keeps a plain name and no chip to open", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: null });
  const page = await attention(t, review, id);
  assert.equal(await chip(page).count(), 0);
  assert.equal((await page.locator(".attention-detail .gate-asker-who strong").innerText()).trim(), "An unknown session");
  assert.equal(await page.locator(".attention-detail prism-popover").count(), 0);
});

test("clause 10: a cloud asker whose account is unknown says so in its state tooltip", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: { ...CLOUD_ENV, CLAUDE_CODE_ACCOUNT_UUID: "" } });
  const page = await attention(t, review, id);
  const state = page.locator(".attention-detail .gate-asker .gate-asker-state");
  assert.equal(await state.getAttribute("tip"), UNVERIFIED_TIP);
  assert.equal(await state.getAttribute("label"), "Owner not verified", "the icon no longer says Prism can't see a session it knows");
  assert.equal(await state.getAttribute("aria-label"), "Owner not verified");
  await chip(page).click();
  const dialog = page.getByRole("dialog", { name: NAME });
  await settled(() => dialog.isVisible(), true);
  assert.equal(await dialog.getByRole("link", { name: "Open session" }).getAttribute("href"), SESSION_URL, "the link the tooltip names is there");
});

test("clause 10: a cloud asker whose account is known keeps its own tooltip", { skip, timeout: 120000 }, async (t) => {
  const { id, review } = await askedGate(t, { env: CLOUD_ENV });
  const page = await attention(t, review, id);
  const state = page.locator(".attention-detail .gate-asker .gate-asker-state");
  const tip = await state.getAttribute("tip");
  assert.notEqual(tip, UNVERIFIED_TIP);
  assert.match(tip, /It runs in the cloud/);
  assert.equal(await state.getAttribute("aria-label"), "Prism can't see this session", "every other unknown asker keeps its label");
});

// The served component catalog, where the kit loads as it ships.
async function catalog(context, viewport = { width: 1280, height: 800 }) {
  await useAppDirectory(context);
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-kit-facts-")));
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), "## Paths\n- Plans: docs/plans/\n");
  const { base } = await serveProject(context, root);
  const browser = await launch(context);
  const page = await openPage(browser, `${base}/kit/catalog`, { viewport });
  await page.waitForFunction(() => customElements.get("prism-facts") !== undefined, null, { timeout: 5000 });
  return page;
}

test("clause 6: the kit registers prism-facts in light DOM with its catalog entry and a specimen per state", { skip, timeout: 120000 }, async (t) => {
  const kit = await import(pathToFileURL(path.join(ROOT, "dist/server/review/public/kit/kit.js")).href);
  const element = kit.KIT_ELEMENTS.find((item) => item.tag === "prism-facts");
  assert.ok(element, "KIT_ELEMENTS lists prism-facts");
  assert.equal(typeof element.catalog.purpose, "string");
  assert.deepEqual(element.catalog.states, ["default", "long-value", "list", "list-long-text"]);
  const page = await catalog(t);
  const entry = page.locator('[data-catalog-entry="prism-facts"]');
  assert.equal(await entry.count(), 1);
  for (const state of [...element.catalog.states, "long-text", "unbroken-name"]) assert.ok(await entry.locator(`[data-specimen="${state}"] prism-facts`).count() > 0, `a live ${state} specimen`);
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-catalog-entry="prism-facts"] prism-facts').shadowRoot)), false, "it renders in light DOM");
});

test("clause 6: prism-facts sets each term beside its value, and a long value wraps inside it", { skip, timeout: 120000 }, async (t) => {
  const page = await catalog(t, { width: 390, height: 800 });
  await page.evaluate(() => {
    const region = document.createElement("div");
    region.id = "fixture";
    region.style.setProperty("width", "300px");
    region.innerHTML = `<prism-facts><dt>Harness</dt><dd>Claude Code</dd><dt>Checkout</dt><dd>${"payments-platform/feature/retry-total-deadline ".repeat(4)}</dd></prism-facts>`;
    document.body.prepend(region);
  });
  await repainted(page);
  const [term, value] = [page.locator("#fixture dt").first(), page.locator("#fixture dd").first()];
  const [a, b] = [await term.boundingBox(), await value.boundingBox()];
  assert.ok(b.x >= a.x + a.width, "the value sits after its term");
  assert.ok(Math.abs(a.y - b.y) <= 4, "on the same line");
  const facts = await page.locator("#fixture prism-facts").boundingBox();
  const long = await page.locator("#fixture dd").nth(1).boundingBox();
  assert.ok(long.x + long.width <= facts.x + facts.width + 1, "the long value wraps inside the list");
  assert.ok(long.height > b.height, "onto more than one line");
  assert.deepEqual(await escapes(page, "#fixture"), []);
});
