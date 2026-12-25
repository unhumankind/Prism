import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { CLOUD_ENV, askedGate, card } from "./fixtures/answer-continues.mjs";
import { writeComputer } from "./fixtures/answer-targets.mjs";
import { launch, openPage, skip, waitForView } from "./fixtures/kit-browser.mjs";
import { pause, repainted, settled } from "./fixtures/wait.mjs";
import { startActionReview } from "./fixtures/review-actions.mjs";

// The card's Goes to picker keeps the person's place and never claims the answer is only recorded while a target can take it:
// focus comes back to the picker's button after a pick, an open menu stays open while a listing refresh changes only a last-seen time,
// a press on another control that closes such a menu still acts on that control, and a pick that a later listing makes unavailable falls back to the preset,
// at once and also while the menu is open, so the card shows the target that Send answer sends, which one press sends once.

const SHEET = ".attention-sheet:not([hidden])";

// This machine's writable review page on Attention, opened through its own review server so it holds a write session.
async function writablePage(t, review, { colorScheme = "light" } = {}) {
  const tab = await startActionReview(t, review.review.projectRoot);
  await tab.review.open(["attention"]);
  const page = await openPage(await launch(t), tab.opened.at(-1), { colorScheme, viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  await page.locator(`${SHEET} .gate-deliver`).first().waitFor();
  await repainted(page);
  return page;
}

async function cloudGate(t) {
  const asked = await askedGate(t, { env: CLOUD_ENV });
  const studio = await writeComputer(asked.s.root, { host: "studio", minutesAgo: 2 });
  await writeComputer(asked.s.root, { host: "mini", minutesAgo: 45 });
  return { ...asked, studio };
}

// The kit element that holds focus, through shadow roots, named by its tag and its text.
const focused = (page) => page.evaluate(() => {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const host = active?.getRootNode?.().host ?? active;
  const element = host?.closest?.("prism-button, prism-choice-option, prism-menu-item") ?? host;
  return { tag: element?.localName ?? null, inPicker: Boolean(element?.closest?.("prism-menu-picker")), text: (element?.textContent ?? "").replace(/\s+/g, " ").trim() };
});

// Asks the page to check its listings until the reading is accepted, and returns the last reading: the page skips a check asked for while another still reads,
// so the first response after a computer's heartbeat can be a listing read before it.
const polled = (page, read, accept) => settled(async () => {
  await page.evaluate(() => document.dispatchEvent(new Event("prism:poll")));
  return read();
}, accept);

// Waits until the open menu shows studio's item with the text of its new listing.
async function studioListed(page, pattern) {
  const item = page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "On studio" });
  assert.match(await polled(page, () => item.innerText({ timeout: 1000 }), (text) => pattern.test(text)), pattern, "the open menu shows studio's new listing");
  await repainted(page);
}

const pickerText = (page) => page.locator(`${SHEET} .gate-deliver prism-menu-picker`).innerText().then((text) => text.replace(/\s+/g, " ").trim());

for (const colorScheme of ["light", "dark"]) {
  test(`choosing a Goes to target with the keyboard keeps focus on the picker's button and Tab moves on to Withdraw, ${colorScheme}`, { skip, timeout: 90000 }, async (t) => {
    const { review } = await cloudGate(t);
    const page = await writablePage(t, review, { colorScheme });
    const sheet = page.locator(SHEET);
    await sheet.locator(".gate-deliver prism-menu-picker prism-button").focus();
    await page.keyboard.press("Enter");
    await page.locator("prism-menu[open]").waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await settled(() => pickerText(page), (text) => !/Claude Code · cloud/.test(text));
    await repainted(page);
    const after = await focused(page);
    assert.deepEqual([after.tag, after.inPicker], ["prism-button", true], `focus stays on the picker's button: ${JSON.stringify(after)}`);
    await page.keyboard.press("Tab");
    const next = await focused(page);
    assert.deepEqual([next.tag, next.text], ["prism-button", "Withdraw"], `the next Tab reaches Withdraw: ${JSON.stringify(next)}`);
    assert.deepEqual(page.errors, []);
  });
}

test("choosing a Goes to target with the mouse returns focus to the picker's button", { skip, timeout: 90000 }, async (t) => {
  const { review } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").click();
  await page.locator("prism-menu[open]").waitFor();
  await page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "studio" }).click();
  await settled(() => pickerText(page), (text) => /studio/.test(text));
  await repainted(page);
  const after = await focused(page);
  assert.deepEqual([after.tag, after.inPicker], ["prism-button", true], `focus is on the picker's button: ${JSON.stringify(after)}`);
  assert.deepEqual(page.errors, []);
});

test("a picked Goes to target that goes offline falls back to the preset, and Send answer sends it", { skip, timeout: 90000 }, async (t) => {
  const { s, id, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").click();
  await page.locator("prism-menu[open]").waitFor();
  await page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "studio" }).click();
  assert.match(await settled(() => pickerText(page), (text) => /studio/.test(text)), /New session · studio/);
  await sheet.locator("prism-choice-option").filter({ hasText: "Drop" }).click();
  // studio is last seen long ago, so the next listing marks it unavailable.
  await writeComputer(s.root, { id: studio, host: "studio", minutesAgo: 45 });
  const shown = await polled(page, () => pickerText(page), (text) => !/studio/.test(text));
  assert.doesNotMatch(shown, /Only recorded/, "a picker with an available target never says the answer is only recorded");
  assert.match(shown, /Claude Code · cloud/, "the preset is shown");
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").click();
  const studioItem = page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "studio" });
  assert.equal(await studioItem.getAttribute("disabled"), "", "studio cannot be chosen");
  assert.equal(await studioItem.getAttribute("checked"), null, "the stale pick is no longer checked");
  await page.keyboard.press("Escape");
  await sheet.locator(".gate-deliver prism-button").filter({ hasText: "Send answer" }).click();
  const continuation = await settled(async () => (await card(review, id))?.continuation, Boolean);
  assert.ok(continuation, "the answer was recorded and continues by the preset");
  assert.doesNotMatch(await sheet.innerText(), /Goes to: /, "the server did not refuse a stale target");
  assert.deepEqual(s.runs(), [], "no new session started on studio");
  assert.deepEqual(page.errors, []);
});

test("an open Goes to menu stays open on the same item while a listing refresh updates its last-seen time in place", { skip, timeout: 90000 }, async (t) => {
  const { s, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").focus();
  await page.keyboard.press("Enter");
  await page.locator("prism-menu[open]").waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const before = await focused(page);
  assert.match(before.text, /studio/, `the keyboard reached studio: ${JSON.stringify(before)}`);
  // studio's heartbeat moves its last-seen time and nothing else, and the next listing carries it.
  await writeComputer(s.root, { id: studio, host: "studio", minutesAgo: 5 });
  await studioListed(page, /seen 5 min ago/);
  assert.equal(await page.locator("prism-menu[open]").count(), 1, "the menu is still open");
  const during = await focused(page);
  assert.deepEqual([during.tag, during.inPicker], [before.tag, before.inPicker], `focus stays in the menu: ${JSON.stringify(during)}`);
  assert.match(during.text, /On studio/, `focus stays on studio's item: ${JSON.stringify(during)}`);
  assert.match(during.text, /seen 5 min ago/, "the open menu shows the new last-seen time");
  await page.keyboard.press("Escape");
  const after = await focused(page);
  assert.deepEqual([after.tag, after.inPicker], ["prism-button", true], `Escape returns focus to the picker's button: ${JSON.stringify(after)}`);
  assert.deepEqual(page.errors, []);
});

test("an open Goes to menu stays open on the same item while a listing refresh adds another computer", { skip, timeout: 90000 }, async (t) => {
  const { s, review } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").focus();
  await page.keyboard.press("Enter");
  await page.locator("prism-menu[open]").waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.match((await focused(page)).text, /On studio/);
  await writeComputer(s.root, { host: "late", minutesAgo: 1 });
  await polled(page, () => page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "late" }).count(), (count) => count === 1);
  await repainted(page);
  const during = await focused(page);
  assert.deepEqual([during.tag, during.inPicker], ["prism-menu-item", true], `focus stays in the menu: ${JSON.stringify(during)}`);
  assert.match(during.text, /On studio/, "on studio's item");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("prism-menu[open]").count(), 0, "Escape closes the menu");
  const after = await focused(page);
  assert.deepEqual([after.tag, after.inPicker], ["prism-button", true], `Escape returns focus to the picker's button: ${JSON.stringify(after)}`);
  assert.deepEqual(page.errors, []);
});

// Opens the Goes to menu with the mouse and lets a listing refresh move studio's last-seen time, or put studio offline, while the menu stays open.
async function heldRedraw(page, s, studio, minutesAgo = 5) {
  await page.locator(`${SHEET} .gate-deliver prism-menu-picker prism-button`).click();
  await page.locator("prism-menu[open]").waitFor();
  await writeComputer(s.root, { id: studio, host: "studio", minutesAgo });
  await studioListed(page, minutesAgo < 10 ? new RegExp(`seen ${minutesAgo} min ago`) : /Offline since/);
  assert.equal(await page.locator("prism-menu[open]").count(), 1, "the menu is still open");
}

test("one press on Send answer sends the answer when it closes a Goes to menu that stayed open across a listing refresh", { skip, timeout: 90000 }, async (t) => {
  const { s, id, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator("prism-choice-option").filter({ hasText: "Drop" }).click();
  await heldRedraw(page, s, studio);
  await sheet.locator(".gate-deliver prism-button").filter({ hasText: "Send answer" }).click();
  const answered = await settled(async () => await card(review, id), (item) => Boolean(item?.answer));
  assert.match(JSON.stringify(answered.answer), /drop/i, "the chosen answer was recorded");
  assert.equal(await page.locator("prism-menu[open]").count(), 0, "the press closed the menu");
  assert.deepEqual(page.errors, []);
});

test("one press on an answer option chooses it when it closes a Goes to menu that stayed open across a listing refresh", { skip, timeout: 90000 }, async (t) => {
  const { s, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await heldRedraw(page, s, studio);
  // The open menu covers most of the options, so the press lands on the strip of Keep above it.
  await sheet.locator("prism-choice-option").filter({ hasText: "Keep" }).click({ position: { x: 24, y: 3 } });
  const checked = () => sheet.locator("prism-choice-option").filter({ hasText: "Keep" }).evaluate((option) => option.querySelector("input").checked);
  assert.equal(await settled(checked, Boolean), true, "Keep is chosen");
  await settled(() => sheet.locator(".gate-deliver prism-menu-item").filter({ hasText: "studio" }).innerText(), (text) => /seen 5 min ago/.test(text));
  assert.equal(await checked(), true, "the redraw after the press keeps Keep chosen");
  assert.deepEqual(page.errors, []);
});

test("one press on Withdraw withdraws the question when it closes a Goes to menu that stayed open across a listing refresh", { skip, timeout: 90000 }, async (t) => {
  const { s, id, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await heldRedraw(page, s, studio);
  assert.ok(await card(review, id), "the question is open before the press");
  const applied = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/actions"));
  await sheet.locator(".gate-deliver prism-button").filter({ hasText: "Withdraw" }).click();
  const request = (await applied).request().postDataJSON();
  assert.equal(request.action, "gate.withdraw", "the press sent Withdraw");
  assert.equal(await settled(() => card(review, id), (item) => item === undefined), undefined, "the withdrawn question left Attention");
  assert.deepEqual(page.errors, []);
});

test("a picked Goes to target that goes offline while the menu is open shows the preset at once, and Send answer sends what it shows", { skip, timeout: 90000 }, async (t) => {
  const { s, id, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator("prism-choice-option").filter({ hasText: "Drop" }).click();
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").click();
  await page.locator("prism-menu[open]").waitFor();
  await page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "studio" }).click();
  assert.match(await settled(() => pickerText(page), (text) => /studio/.test(text)), /New session · studio/);
  await heldRedraw(page, s, studio, 15);
  const studioItem = page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "studio" });
  assert.equal(await studioItem.getAttribute("disabled"), "", "the open menu shows studio unavailable");
  assert.match(await studioItem.innerText(), /Offline since/, "with its reason");
  const shown = await page.locator(`${SHEET} .gate-deliver prism-menu-picker > prism-button`).innerText();
  assert.match(shown, /Claude Code · cloud/, `the button falls back to the preset while the menu is open: ${shown}`);
  const applied = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/actions"));
  await sheet.locator(".gate-deliver prism-button").filter({ hasText: "Send answer" }).click();
  const request = (await applied).request().postDataJSON();
  assert.equal(request.input.goesTo ?? null, null, "Send answer sends the preset the button shows");
  const continuation = await settled(async () => (await card(review, id))?.continuation, Boolean);
  assert.equal(continuation.target?.kind ?? continuation.kind, "wake", `the answer wakes the cloud session the button showed: ${JSON.stringify(continuation)}`);
  assert.deepEqual(s.runs(), [], "no new session started");
  assert.deepEqual(page.errors, []);
});

test("a focused Goes to target that goes offline while the menu is open keeps focus, and the arrow keys reach its enabled neighbours", { skip, timeout: 90000 }, async (t) => {
  const { s, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").focus();
  await page.keyboard.press("Enter");
  await page.locator("prism-menu[open]").waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.match((await focused(page)).text, /On studio/, "the keyboard reached studio");
  await writeComputer(s.root, { id: studio, host: "studio", minutesAgo: 15 });
  await studioListed(page, /Offline since/);
  const during = await focused(page);
  assert.deepEqual([during.tag, during.inPicker], ["prism-menu-item", true], `focus stays in the menu: ${JSON.stringify(during)}`);
  assert.match(during.text, /On studio/, `focus stays on studio's item, now unavailable: ${JSON.stringify(during)}`);
  // studio's neighbours in the menu as it is now drawn, skipping every unavailable item.
  const rows = await page.locator("prism-menu[open] prism-menu-item").evaluateAll((items) => items.map((item) => ({ text: item.textContent.replace(/\s+/g, " ").trim(), disabled: item.hasAttribute("disabled") })));
  const at = rows.findIndex((row) => /On studio/.test(row.text));
  const around = (delta) => {
    for (let moved = 1; moved <= rows.length; moved += 1) {
      const row = rows[(((at + delta * moved) % rows.length) + rows.length) % rows.length];
      if (!row.disabled) return row.text;
    }
    return null;
  };
  await page.keyboard.press("ArrowDown");
  assert.equal((await focused(page)).text, around(1), "ArrowDown reaches studio's next enabled item");
  await page.keyboard.press("ArrowUp");
  assert.equal((await focused(page)).text, around(-1), "ArrowUp back skips studio to its previous enabled item");
  await page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "On studio" }).focus();
  await page.keyboard.press("ArrowUp");
  assert.equal((await focused(page)).text, around(-1), "ArrowUp from studio reaches its previous enabled item");
  await page.keyboard.press("Escape");
  assert.deepEqual(page.errors, []);
});

test("a double press on Send answer sends the answer once", { skip, timeout: 90000 }, async (t) => {
  const { s, review, studio } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  const posts = [];
  page.on("request", (request) => { if (request.method() === "POST" && request.url().includes("/api/actions")) posts.push(request.postDataJSON().action); });
  await sheet.locator("prism-choice-option").filter({ hasText: "Drop" }).click();
  await heldRedraw(page, s, studio);
  await sheet.locator(".gate-deliver prism-button").filter({ hasText: "Send answer" }).dblclick();
  await settled(async () => posts.length, (count) => count > 0);
  await pause(1500, "a second request would follow the first within the time the first takes to come back, and no event marks its absence");
  await repainted(page);
  assert.deepEqual(posts, ["gate.answer"], "one request was sent");
  assert.deepEqual(page.errors, []);
});

test("Escape closes an open Goes to menu and shows the newest listing after a press whose release never reached the page", { skip, timeout: 90000 }, async (t) => {
  const { s, studio, review } = await cloudGate(t);
  const page = await writablePage(t, review);
  const sheet = page.locator(SHEET);
  // A press whose release never reaches the page, as when a native context menu takes it.
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await sheet.locator(".gate-deliver prism-menu-picker prism-button").focus();
  await page.keyboard.press("Enter");
  await page.locator("prism-menu[open]").waitFor();
  await writeComputer(s.root, { id: studio, host: "studio", minutesAgo: 5 });
  // The page may hold the redraw until the menu closes, so the listing itself says when the page has the new heartbeat.
  const { seenAt } = JSON.parse(await readFile(path.join(s.root, ".prism", "computers", `${studio}.json`), "utf8"));
  const listings = [];
  page.on("response", (response) => { if (response.url().includes("/api/actions?")) response.text().then((text) => listings.push(text), () => {}); });
  assert.ok(await polled(page, () => listings.some((text) => text.includes(seenAt)), Boolean), "the page read studio's new heartbeat");
  await repainted(page);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("prism-menu[open]").count(), 0, "Escape closed the menu");
  assert.match(await sheet.locator(".gate-deliver prism-menu-item").filter({ hasText: "studio" }).innerText(), /seen 5 min ago/, "the card shows the newest listing at once");
  const after = await focused(page);
  assert.deepEqual([after.tag, after.inPicker], ["prism-button", true], `focus is on the picker's button: ${JSON.stringify(after)}`);
  assert.deepEqual(page.errors, []);
});
