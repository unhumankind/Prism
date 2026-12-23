import assert from "node:assert/strict";
import test from "node:test";
import { demoProject, launch, openPage, skip, useAppDirectory, waitForView, writableReviewUrl } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";

// The Attention card draws a gate's answer from its gate.answer listing through the shared action renderer, so a change to how actions render reaches gate answers too,
// and it keeps the answer's note, the Approve and Request changes styling, and the rules for when the answer can be sent.

// A demo project's Attention in a tab that Prism opened, so it holds the write grant that answering needs.
async function writableAttention(context, viewport) {
  await useAppDirectory(context);
  const url = await writableReviewUrl(context, await demoProject(context), "attention");
  const page = await openPage(await launch(context), url, { viewport });
  await waitForView(page);
  return page;
}

const pick = async (page, text) => {
  await page.locator("prism-inbox-item").filter({ hasText: text }).first().click();
  await repainted(page);
};

const SHEET = ".attention-sheet:not([hidden])";
const answerOf = (page) => page.locator(`${SHEET} .gate-answer-form`);
const shownText = (locator) => locator.evaluate((element) => element.innerText.replace(/\s+/g, " ").trim());
// The answer's own submit button at the end of its Deliver group, apart from Withdraw's beside it.
const submitOf = (answer) => answer.locator(".gate-deliver > .action-submit > prism-button[data-apply]");

async function submitState(answer) {
  const submit = submitOf(answer);
  return { label: await shownText(submit), variant: await submit.getAttribute("variant"), disabled: await submit.evaluate((element) => element.hasAttribute("disabled")) };
}

test("a review gate's answer is the shared renderer's row of its gate.answer listing, with Approve and Request changes as cards and the note Request changes needs", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 1440, height: 900 });
  await pick(page, "Review the design and the total-deadline ADR");
  const answer = answerOf(page);
  const row = answer.locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  assert.equal(await row.getAttribute("data-action-key"), `${await answer.getAttribute("data-answer-target")}|gate.answer`, "the row is the listing's action for the card's gate");

  const cards = row.locator("prism-choice-option");
  assert.deepEqual(await cards.evaluateAll((items) => items.map((item) => [item.getAttribute("value"), item.getAttribute("tone")])), [["approve", null], ["request-changes", "danger"]]);
  assert.match(await shownText(cards.nth(0)), /The agent goes on with the work as it stands\./, "each option shows its consequence from the listing");
  assert.match(await shownText(cards.nth(1)), /The agent revises the work from your note before it goes on\./);
  assert.deepEqual(await submitState(answer), { label: "Send answer", variant: "primary", disabled: true });
  assert.equal(await row.locator(".action-hint").count(), 0, "the form shows no hint line; Send answer stays disabled until an answer is picked");

  const note = row.locator('prism-field[data-field="note"]');
  await note.locator("textarea").fill("The arrows point the wrong way.");
  assert.equal((await submitState(answer)).disabled, true, "a note alone never picks an answer");

  await cards.nth(1).click();
  await repainted(page);
  assert.deepEqual(await submitState(answer), { label: "Request changes", variant: "danger", disabled: false }, "the note already written lets Request changes go");
  assert.equal(await note.getAttribute("label"), "What should change · required");
  await row.locator('prism-field[data-field="note"] textarea').fill("   ");
  assert.deepEqual(await submitState(answer), { label: "Request changes", variant: "danger", disabled: true }, "whitespace is no note");

  await cards.nth(0).click();
  await repainted(page);
  assert.deepEqual(await submitState(answer), { label: "Approve", variant: "primary", disabled: false });
  assert.equal(await row.locator('prism-field[data-field="note"]').getAttribute("label"), "Note for the agent · optional");

  const question = await shownText(page.locator(`${SHEET} .gate-question`));
  await submitOf(answer).click();
  await settled(() => page.locator(".attention-group[aria-labelledby='attention-group-needs'] prism-inbox-item prism-spinner").filter({ has: page.locator(":scope") }).count(), (n) => n >= 1);
  assert.equal(await page.locator(".attention-group[aria-labelledby='attention-group-needs'] prism-inbox-item").filter({ hasText: question.slice(0, 40) }).count(), 1, "the answered question stays in place with a spinner until taken");
  assert.deepEqual(page.errors, []);
});

test("a decision's answer takes an option or the note alone, and Clear choice leaves the answer to the note", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 1440, height: 900 });
  await pick(page, "Should a report download");
  const answer = answerOf(page);
  const row = answer.locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  assert.deepEqual(await submitState(answer), { label: "Send answer", variant: "primary", disabled: true });
  assert.equal(await row.locator(".action-hint").count(), 0, "no hint asks to pick an option or write an answer");
  const recommended = row.locator("prism-choice-option").filter({ has: page.locator("prism-badge") });
  assert.equal(await recommended.count(), 1, "the recommended option carries its badge");
  await recommended.click();
  await repainted(page);
  assert.equal((await submitState(answer)).disabled, false);
  const clear = row.locator("prism-button[data-clear]");
  assert.equal(await clear.isVisible(), true);
  await clear.click();
  await repainted(page);
  assert.equal(await row.locator("prism-choice").evaluate((element) => element.value || null), null, "Clear choice unpicks the option");
  assert.equal((await submitState(answer)).disabled, true);
  await row.locator('prism-field[data-field="note"] textarea').fill("Keep the session for a week.");
  assert.equal((await submitState(answer)).disabled, false, "a note alone answers a decision");
  assert.deepEqual(page.errors, []);
});

test("at phone width with a long note the answer keeps its controls inside the card", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 320, height: 700 });
  await pick(page, "Review the design and the total-deadline ADR");
  const answer = answerOf(page);
  const row = answer.locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  await row.locator("prism-choice-option").nth(1).click();
  await row.locator('prism-field[data-field="note"] textarea').fill(`${"Averyveryverylongunbrokenwordthatkeepsgoing".repeat(6)} ${"and a long sentence. ".repeat(30)}`);
  await repainted(page);
  const overflow = await answer.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return [...element.querySelectorAll("prism-button, prism-choice-option, prism-field, .action-hint")].filter((item) => item.getClientRects().length).map((item) => [item.localName, item.getBoundingClientRect()]).filter(([, rect]) => rect.left < box.left - 1 || rect.right > box.right + 1).map(([name]) => name);
  });
  assert.deepEqual(overflow, [], "no control leaves the card");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "the page does not scroll sideways");
  assert.deepEqual(page.errors, []);
});

test("an answer being written survives another answer of the same initiative: the note keeps its text and focus while Attention is drawn again, and Send goes against the new revision", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 1440, height: 900 });
  await pick(page, "Review the design and the total-deadline ADR");
  const row = answerOf(page).locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  const target = await answerOf(page).getAttribute("data-answer-target");
  await row.locator("prism-choice-option").nth(1).click();
  const note = row.locator('prism-field[data-field="note"] textarea');
  await note.fill("Split the parser.");
  // The answer form may draw itself again after the fill, replacing the note, so the cursor is placed in the note that has focus at that moment, found and moved in one step.
  await page.evaluate(() => document.activeElement.setSelectionRange(5, 5));
  // Another tab answers the initiative's other question, which changes the initiative's record and so the revision this card read.
  const other = await page.evaluate(async (own) => {
    const initiative = own.split("/")[0];
    const attention = await (await fetch("./api/entity?ref=attention")).json();
    const gate = attention.data.needsYou.find((item) => item.type === "gate" && `gate:${item.initiative?.id}/${item.id}` !== own && `gate:${item.initiative?.id}` === initiative);
    const headers = { "Content-Type": "application/json", "X-Prism-Write": sessionStorage.getItem("prism-write-session") };
    const listing = await (await fetch(`./api/actions?target=${encodeURIComponent(`gate:${gate.initiative.id}/${gate.id}`)}`, { headers })).json();
    const action = listing.actions.find((item) => item.id === "gate.answer");
    const applied = await fetch("./api/actions/apply", { method: "POST", headers, body: JSON.stringify({ action: "gate.answer", target: action.target, input: { note: "Approve it now." }, revision: action.revision }) });
    return { status: applied.status, question: gate.question };
  }, target);
  assert.equal(other.status, 200);
  await settled(() => page.locator(".attention-group[aria-labelledby='attention-group-needs'] prism-inbox-item prism-spinner").count(), (count) => count > 0);
  await repainted(page);
  const kept = await page.evaluate(() => {
    const active = document.activeElement;
    return { tag: active?.localName, value: active?.value, at: active?.selectionStart, field: active?.closest("prism-field")?.dataset.field };
  });
  assert.deepEqual(kept, { tag: "textarea", value: "Split the parser.", at: 5, field: "note" }, "the note keeps its text, its focus, and its cursor");
  const submit = submitOf(answerOf(page));
  assert.deepEqual([await shownText(submit), await submit.getAttribute("variant")], ["Request changes", "danger"], "the picked answer is kept too");
  await submit.click();
  await settled(() => page.locator(`.gate-answer-form[data-answer-target="${target}"]`).count(), 0);
  assert.equal(await page.locator(`.gate-answer-form[data-answer-target="${target}"]`).count(), 0, "the answer was recorded although the revision changed after the card read it");
  assert.equal(await page.locator(".attention-detail .action-error:not([hidden])").count(), 0);
  assert.deepEqual(page.errors, []);
});

// Attention is built out of sight and replaces the page once drawn, so a person who moves the cursor or types while it is built keeps where they are then,
// not where they were when the build started.
test("a cursor the person moves while Attention is drawn again stays where they moved it, and a letter they type meanwhile is kept", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 1440, height: 900 });
  await pick(page, "Review the design and the total-deadline ADR");
  const row = answerOf(page).locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  const target = await answerOf(page).getAttribute("data-answer-target");
  await row.locator("prism-choice-option").nth(1).click();
  const note = row.locator('prism-field[data-field="note"] textarea');
  await note.fill("Split the parser.");
  // The answer form may draw itself again after the fill, replacing the note, so the cursor is placed in the note that has focus at that moment, found and moved in one step.
  await page.evaluate(() => document.activeElement.setSelectionRange(5, 5));
  // Once the new view starts to be built beside the page, the person moves the cursor to after "Sp" and types there.
  await page.evaluate(() => {
    const observer = new MutationObserver((records) => {
      if (!records.some((record) => [...record.addedNodes].some((node) => node.classList?.contains("artifact-stage")))) return;
      observer.disconnect();
      const control = document.activeElement;
      control.setSelectionRange(2, 2);
      control.setRangeText("l", 2, 2, "end");
      control.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "l" }));
      window.movedWhileBuilt = true;
    });
    observer.observe(document.getElementById("workspace"), { childList: true });
  });
  const status = await page.evaluate(async (own) => {
    const initiative = own.split("/")[0];
    const attention = await (await fetch("./api/entity?ref=attention")).json();
    const gate = attention.data.needsYou.find((item) => item.type === "gate" && `gate:${item.initiative?.id}/${item.id}` !== own && `gate:${item.initiative?.id}` === initiative);
    const headers = { "Content-Type": "application/json", "X-Prism-Write": sessionStorage.getItem("prism-write-session") };
    const listing = await (await fetch(`./api/actions?target=${encodeURIComponent(`gate:${gate.initiative.id}/${gate.id}`)}`, { headers })).json();
    const action = listing.actions.find((item) => item.id === "gate.answer");
    return (await fetch("./api/actions/apply", { method: "POST", headers, body: JSON.stringify({ action: "gate.answer", target: action.target, input: { note: "Approve it now." }, revision: action.revision }) })).status;
  }, target);
  assert.equal(status, 200);
  await settled(() => page.evaluate(() => window.movedWhileBuilt === true), true);
  await settled(() => page.locator(".attention-group[aria-labelledby='attention-group-answered'] prism-inbox-item").count(), (count) => count > 0);
  await settled(() => page.locator("#workspace > .artifact-stage").count(), 0);
  await repainted(page);
  const kept = await page.evaluate(() => {
    const active = document.activeElement;
    return { tag: active?.localName, value: active?.value, at: [active?.selectionStart, active?.selectionEnd], field: active?.closest("prism-field")?.dataset.field };
  });
  assert.deepEqual(kept, { tag: "textarea", value: "Spllit the parser.", at: [3, 3], field: "note" }, "the note keeps the letter typed and the cursor after it");
  assert.deepEqual(page.errors, []);
});

// The server announces an applied answer to every tab at once, so this tab can read the question's listing again, with its answer as unavailable,
// before the answer to its own press arrives, as on a loaded machine; the press's answer is held here until that listing was read.
test("a listing read while the page's own answer is on its way never shows the refusal of the answered question", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 1440, height: 900 });
  await pick(page, "Should a report download");
  const answer = answerOf(page);
  const row = answer.locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  await row.locator("prism-choice-option").first().click();
  await repainted(page);
  let listedAfter = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  // The press's answer is held in this route, and passes on quietly if the page is gone before it is let through.
  const pass = (handle) => async (route) => {
    try { await handle(route); } catch (error) { if (!page.isClosed() && !/disposed|closed/i.test(String(error?.message))) throw error; }
  };
  await page.route("**/api/actions/apply", pass(async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  }));
  // The listing reads are only counted, not routed: a routed read that the page gives up on, or that Playwright settles itself, would fail the test for nothing it checks.
  page.on("requestfinished", (request) => {
    if (new URL(request.url()).pathname.endsWith("/api/actions") && listedAfter++ === 0) setTimeout(release, 300);
  });
  await page.evaluate(() => {
    window.seen = [];
    const record = () => {
      const sheet = document.querySelector(".attention-sheet:not([hidden])");
      window.seen.push(sheet?.innerText ?? "");
      if (window.seen.length < 180) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await submitOf(answer).click();
  // The listing is read again on the server's announcement of the applied answer; a press whose answer never came back would fail here.
  await settled(() => listedAfter, (count) => count > 0, { timeout: 30000 });
  const picked = await settled(() => page.evaluate(() => document.querySelector("prism-inbox-item[selected]")?.getAttribute("value") ?? ""), (value) => value.startsWith("gate:"));
  assert.ok(picked.startsWith("gate:"), "the answered question stays picked in place while waiting for pickup");
  await settled(() => page.locator(`${SHEET} prism-banner.gate-sent`).count(), 1);
  const seen = await settled(() => page.evaluate(() => window.seen.length), (count) => count >= 180).then(() => page.evaluate(() => window.seen));
  assert.equal(seen.some((text) => text.includes("already has an answer")), false, "no frame shows the refusal of an answered question");
  assert.deepEqual(page.errors, []);
  await page.unrouteAll({ behavior: "wait" });
});

test("a sent answer confirms in the card at once, never showing the refusal of an answered question, and the question stays in place waiting for its agent", { skip, timeout: 90000 }, async (context) => {
  const page = await writableAttention(context, { width: 1440, height: 900 });
  await pick(page, "Should a report download");
  const answer = answerOf(page);
  const row = answer.locator('.action-row[data-action-key$="|gate.answer"]');
  await row.waitFor();
  await row.locator("prism-choice-option").first().click();
  await repainted(page);
  // Every frame from the press until the page is drawn again is read, so a refusal that showed for a moment is caught.
  await page.evaluate(() => {
    window.seen = [];
    const record = () => {
      const sheet = document.querySelector(".attention-sheet:not([hidden])");
      window.seen.push(sheet?.innerText ?? "");
      if (window.seen.length < 120) requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  await submitOf(answer).click();
  const banner = await settled(() => page.locator(`${SHEET} prism-banner.gate-sent`).count(), 1).then(() => page.locator(`${SHEET} prism-banner.gate-sent`));
  const picked = await settled(() => page.evaluate(() => document.querySelector("prism-inbox-item[selected]")?.getAttribute("value") ?? ""), (value) => value.startsWith("gate:"));
  assert.ok(picked.startsWith("gate:"), "the answered question stays picked in place while waiting for pickup");
  assert.equal(await banner.getAttribute("heading"), "Answer sent");
  assert.match(await shownText(banner), /^Answer sent Require a fresh login\. /, "the confirmation names the answer");
  const item = page.locator(`prism-inbox-item[value="${picked}"]`);
  assert.equal(await settled(() => item.getAttribute("icon"), "check"), "check");
  assert.equal(await settled(() => item.locator("prism-spinner").count(), 1), 1, "the row waits for its agent with a spinner");
  const seen = await settled(() => page.evaluate(() => window.seen.length), (count) => count >= 120).then(() => page.evaluate(() => window.seen));
  assert.equal(seen.some((text) => text.includes("already has an answer")), false, "no frame shows the refusal of an answered question");
  assert.deepEqual(page.errors, []);
});
