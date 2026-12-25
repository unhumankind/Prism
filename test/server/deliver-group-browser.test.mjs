import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { CLAUDE_CLIENT, CLOUD_ENV, LOCAL_ENV, askGate, askedGate, askerFixture, askerServer, card, claudeConfig } from "./fixtures/answer-continues.mjs";
import { TEAMMATE_ACCOUNT, TEAMMATE_NOTE, folderOf, waiting, writeComputer } from "./fixtures/answer-targets.mjs";
import { contrastFailures, escapes, launch, openPage, shownTooltip, skip, waitForView } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { startActionReview } from "./fixtures/review-actions.mjs";

// Requirements: docs/requirements/late-gate-answers.md §36 to §38, §42, §46.
// Contract: docs/plans/answer-continues-work/remote-answer-continues/slice.md clauses 22 to 26.
// The card's Deliver group holds Goes to, with the kit's menu picker of where the answer can go, and Withdraw and Send answer
// together at its right, with Withdraw's explanation only in its tooltip and no hint.

const SHEET = ".attention-sheet:not([hidden])";
const WITHDRAW_EFFECT = "Closes the question without an answer and removes it from Attention; no session starts.";

// This machine's writable review page on Attention, opened through Prism so it holds a write session.
// The fixture's review server already spent its one-time browser open, so each tab opens through its own review server over the same project.
// At phone width Attention shows only the list until an item is picked, so the helper picks the first item there.
async function writablePage(t, review, { colorScheme = "light", width = 1440, height = 900, everyone = false } = {}) {
  const tab = await startActionReview(t, review.review.projectRoot);
  await tab.review.open(["attention"]);
  const page = await openPage(await launch(t), tab.opened.at(-1), { colorScheme, viewport: { width, height } });
  await waitForView(page);
  if (everyone) {
    const toggle = page.locator('[data-attention-audience]');
    if (await toggle.count()) await toggle.getByText(/Everyone/).click();
    await repainted(page);
  }
  if (width < 700) { await page.locator("prism-inbox-item").first().click(); }
  await page.locator(`${SHEET} .gate-deliver`).first().waitFor();
  await repainted(page);
  return page;
}

async function cloudGate(t) {
  const asked = await askedGate(t, { env: CLOUD_ENV });
  await writeComputer(asked.s.root, { host: "studio", minutesAgo: 2 });
  await writeComputer(asked.s.root, { host: "mini", minutesAgo: 45 });
  return asked;
}

const box = (locator) => locator.evaluate((element) => { const rect = (element.control ?? element).getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; });

for (const colorScheme of ["light", "dark"]) {
  test(`clauses 22, 23: the Deliver group holds Goes to, then Withdraw and Send answer together at its right, ${colorScheme}`, { skip, timeout: 90000 }, async (t) => {
    const { review } = await cloudGate(t);
    const page = await writablePage(t, review, { colorScheme });
    const sheet = page.locator(SHEET);
    const deliver = sheet.locator(".gate-deliver");
    assert.equal((await deliver.locator(".label-caps").first().innerText()).trim().toLowerCase(), "deliver");
    const order = await sheet.evaluate((element) => ["Asked by", "Your answer", "Deliver"].map((name) => {
      const found = [...element.querySelectorAll(".label-caps")].find((node) => node.textContent.trim().toLowerCase() === name.toLowerCase());
      return found ? found.getBoundingClientRect().top : null;
    }));
    assert.ok(order.every((top) => top !== null) && order[0] < order[1] && order[1] < order[2], `Asked by, Your answer, then Deliver: ${order}`);
    const picker = deliver.locator('prism-menu-picker[label="Goes to"]');
    assert.equal(await picker.count(), 1);
    assert.match((await picker.innerText()).replace(/\s+/g, " "), /Claude Code · cloud/);
    const withdraw = deliver.locator("prism-button").filter({ hasText: "Withdraw" });
    const send = deliver.locator("prism-button").filter({ hasText: "Send answer" });
    assert.equal(await withdraw.getAttribute("variant"), "ghost");
    const border = await withdraw.evaluate((element) => { const style = getComputedStyle(element.control ?? element); return { width: style.borderTopWidth, color: style.borderTopColor }; });
    assert.ok(border.width === "0px" || /rgba\(.*,\s*0\)$|transparent/.test(border.color), `Withdraw draws no border: ${JSON.stringify(border)}`);
    const [group, left, right] = [await box(deliver), await box(withdraw), await box(send)];
    assert.ok(Math.abs(group.right - right.right) <= 24, "Send answer sits at the group's right");
    assert.ok(left.right <= right.left && right.left - left.right <= 24, "Withdraw sits just before Send answer");
    assert.ok(Math.abs((left.top + left.bottom) / 2 - (right.top + right.bottom) / 2) <= 4, "on one line");
    assert.equal(await sheet.locator(".gate-answer .action-hint:visible").count(), 0, "no hint asks to pick an option or write an answer");
    assert.equal(await sheet.locator(".gate-send-to").count(), 0);
    await withdraw.hover();
    assert.equal(await settled(() => shownTooltip(page), WITHDRAW_EFFECT), WITHDRAW_EFFECT, "Withdraw explains itself only in its tooltip");
    assert.deepEqual(await contrastFailures(page, `${SHEET} .gate-deliver`), []);
    assert.deepEqual(await escapes(page, SHEET), []);
    assert.deepEqual(page.errors, []);
  });
}

test("clauses 23, 25: the Goes to picker lists the session that asked and new sessions, and the answer goes to the pick", { skip, timeout: 90000 }, async (t) => {
  const { s, id, review } = await cloudGate(t);
  const page = await writablePage(t, review);
  const deliver = page.locator(`${SHEET} .gate-deliver`);
  await deliver.locator("prism-menu-picker button, prism-menu-picker prism-button").first().click();
  const menu = page.locator("prism-menu[open]");
  await menu.waitFor();
  assert.match(await menu.innerText(), /Your answer goes to/);
  const groups = await menu.locator("prism-menu-group").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("label")));
  assert.deepEqual(groups, ["The session that asked", "A new orchestration session"]);
  const items = menu.locator('prism-menu-item[type="radio"]');
  const texts = (await items.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
  assert.equal(texts.length, 4, texts.join(" | "));
  assert.match(texts[0], /^Claude Code.*Cloud session · wakes it now$/);
  assert.match(texts[1], /^On this computer · /);
  assert.match(texts[2], /^On studio Online · seen /);
  assert.match(texts[3], /^On mini Offline since /);
  assert.equal(await items.nth(0).getAttribute("checked"), "", "the preset is checked");
  assert.equal(await items.nth(3).getAttribute("disabled"), "", "an offline computer cannot be chosen");
  await items.nth(2).click();
  await repainted(page);
  assert.match((await deliver.locator("prism-menu-picker").innerText()).replace(/\s+/g, " "), /New session · studio/);
  await page.locator(`${SHEET} prism-choice-option`).filter({ hasText: "Drop" }).click();
  await deliver.locator("prism-button").filter({ hasText: "Send answer" }).click();
  const line = page.locator(`${SHEET} [data-continuation="pending"]`);
  await line.waitFor();
  assert.equal((await line.innerText()).trim(), waiting("studio", "new-session"));
  assert.equal((await settled(async () => (await card(review, id))?.continuation?.state, "pending")), "pending");
  assert.deepEqual([s.wakes(), s.runs()], [[], []]);
  await page.locator(`${SHEET} .gate-deliver prism-menu-picker`).waitFor();
  assert.match((await page.locator(`${SHEET} .gate-deliver`).innerText()).replace(/\s+/g, " "), /New session · studio.*Send/, "the waiting answer keeps its picker and Send to switch it");
  assert.deepEqual(page.errors, []);
});

test("clauses 24, 26: a teammate's card says the answer is only recorded and offers no picker", { skip, timeout: 90000 }, async (t) => {
  const elsewhere = await folderOf(t, "prism-asking-computer-");
  const s = await askerFixture(t, { dialog: { code: 1 } });
  Object.assign(s.env, { CLAUDE_CONFIG_DIR: await claudeConfig(path.dirname(s.app)) });
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { ...LOCAL_ENV, CLAUDE_CONFIG_DIR: await claudeConfig(elsewhere, TEAMMATE_ACCOUNT) }, app: elsewhere });
  await askGate(server);
  const review = await s.page();
  const page = await writablePage(t, review, { everyone: true });
  const deliver = page.locator(`${SHEET} .gate-deliver`);
  assert.match((await deliver.innerText()).replace(/\s+/g, " "), new RegExp(TEAMMATE_NOTE.replace(/[.:]/g, "\\$&")));
  assert.equal(await deliver.locator("prism-menu-picker").count(), 0);
  assert.equal(await deliver.locator("prism-button").filter({ hasText: "Send answer" }).count(), 1);
  assert.deepEqual(page.errors, []);
});

test("clause 22: at phone width the Deliver group keeps its controls inside the card", { skip, timeout: 90000 }, async (t) => {
  const { review } = await cloudGate(t);
  const page = await writablePage(t, review, { width: 390, height: 844 });
  assert.deepEqual(await escapes(page, `${SHEET} .gate-deliver`), []);
  assert.deepEqual(page.errors, []);
});

test("clause 26: the kit catalog shows prism-menu-picker with its states", { skip, timeout: 90000 }, async (t) => {
  const { review } = await askedGate(t, { env: CLOUD_ENV });
  const page = await openPage(await launch(t), `${review.base.replace(/\/$/, "")}/kit/catalog`, { viewport: { width: 1440, height: 900 } });
  await page.locator("prism-menu-picker").first().waitFor();
  assert.match(await page.locator("body").innerText(), /prism-menu-picker/);
  assert.ok(await page.locator("prism-menu-picker").count() >= 2, "one specimen per state");
  assert.deepEqual(page.errors, []);
});
