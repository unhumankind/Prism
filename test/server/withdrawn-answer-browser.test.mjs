import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, askGate, askerFixture, askerServer, answer, card, get } from "./fixtures/gate-askers.mjs";
import { escapes, launch, openPage, reviewUrl, skip as noBrowser, waitForView, writableReviewUrl } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §55.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clause 13.
// A question that the person withdrew from Not taken keeps its answer, yet Earlier and the Answered page show it as withdrawn, never as answered.

const skip = process.platform === "win32" ? "the stub hosts are POSIX scripts" : noBrowser;
const DAY_MS = 24 * 60 * 60 * 1000;
const WITHDRAWN_REASON = "The person withdrew this question without an answer.";
const stateFile = (root) => path.join(root, ".prism", "initiatives", INITIATIVE, "state.json");
const shownText = (locator) => locator.evaluate((element) => element.innerText.replace(/\s+/g, " ").trim());
const attention = async (review) => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data;

// A gate whose open asker read nothing, answered 8 days ago, so it lists under Not taken.
async function notTakenGate(t) {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server, { question: "Sign the exports?" });
  const review = await s.page();
  await s.setAgentsOpen([CLAUDE_SESSION]);
  await settled(async () => (await card(review, id))?.asker?.state, "open");
  await answer(review, id, "drop");
  await s.setAgents({ stdout: "[]\n" });
  const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
  state.pending.find((gate) => gate.id === id).answer.answeredAt = new Date(Date.now() - 8 * DAY_MS).toISOString();
  writeFileSync(stateFile(s.root), `${JSON.stringify(state, null, 2)}\n`);
  await settled(async () => (await attention(review)).notTaken?.some((item) => item.id === id), true);
  return { s, review, id };
}

test("clause 13: a Not taken question withdrawn from the page reads as withdrawn under Earlier and on the Answered page", { skip, timeout: 150000 }, async (t) => {
  const { s, review, id } = await notTakenGate(t);
  const browser = await launch(t);
  const page = await openPage(browser, await writableReviewUrl(t, s.root, "attention"), { colorScheme: "dark", viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  await page.locator(`prism-inbox-item[value="not-taken:${id}"]`).click();
  await repainted(page);
  const withdraw = page.locator(".attention-sheet:not([hidden]) prism-button[data-apply]").filter({ hasText: "Withdraw" });
  await settled(() => withdraw.count(), 1);
  const applied = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/actions"));
  await withdraw.click();
  assert.equal((await applied).request().postDataJSON().action, "gate.withdraw");
  const closed = await settled(async () => (await attention(review)).earlier?.find((item) => item.id === id), Boolean);
  assert.deepEqual([closed.reason, closed.answer?.choice], [WITHDRAWN_REASON, "drop"], "the withdrawn gate keeps its answer");

  const row = page.locator(`prism-inbox-item[value="closed:${id}"]`);
  await settled(() => row.count(), 1);
  assert.equal(await shownText(row.locator('[slot="description"]')), "Decision · Withdrawn");
  await row.click();
  await repainted(page);
  const sheet = page.locator(".attention-sheet:not([hidden])");
  const given = sheet.locator(".gate-given");
  assert.deepEqual(await given.locator("prism-badge").evaluateAll((badges) => badges.map((item) => [item.textContent.trim(), item.getAttribute("tone")])), [["Withdrawn", "neutral"]], "the card shows a Withdrawn badge and no answer badge");
  assert.equal(await shownText(given), "Withdrawn Earlier answer, never taken: Drop");
  assert.equal((await shownText(sheet)).includes(WITHDRAWN_REASON), true, "the card keeps the reason");
  assert.deepEqual(await escapes(page), [], "nothing escapes its container at 1440px");
  assert.deepEqual(page.errors, []);

  for (const [width, colorScheme] of [[390, "light"], [1440, "dark"]]) {
    const answered = await openPage(browser, reviewUrl(review.base, "attention:answered"), { colorScheme, viewport: { width, height: 900 } });
    await waitForView(answered);
    const item = answered.locator('#artifact prism-row').filter({ hasText: "Sign the exports?" });
    await settled(() => item.count(), 1);
    assert.deepEqual([await item.getAttribute("icon"), await item.getAttribute("tone")], ["close", "neutral"], "no green check");
    assert.deepEqual(await item.locator("prism-badge").evaluateAll((badges) => badges.map((badge) => [badge.textContent.trim(), badge.getAttribute("tone")])), [["Withdrawn", "neutral"]]);
    // The Answered page's items carry no options, so the kept answer reads as its choice id.
    assert.equal(await shownText(item.locator('[slot="detail"]')), `Withdrawn ${WITHDRAWN_REASON} Earlier answer, never taken: drop`);
    assert.equal((await item.locator('prism-chip[slot="kind"]').textContent()).trim(), "Withdrawn");
    assert.deepEqual(await escapes(answered), [], `nothing escapes its container at ${width}px`);
    assert.deepEqual(answered.errors, []);
  }
});
