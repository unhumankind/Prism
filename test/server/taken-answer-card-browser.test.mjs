import assert from "node:assert/strict";
import test from "node:test";
import { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, MACHINE, askGate, askerFixture, askerServer, card } from "./fixtures/gate-askers.mjs";
import { launch, openPage, skip as noBrowser, waitForView, writableReviewUrl } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §54.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clause 11.
// The card of a taken answer shows no note that an agent will pick the answer up: not the confirmation of an answer sent from this
// page, and not the asker's state tooltip, which says only that a session already took the answer.

const skip = process.platform === "win32" ? "the stub hosts are POSIX scripts" : noBrowser;
const NAME = `Claude Code on ${MACHINE}`;
const SHEET = ".attention-sheet:not([hidden])";
const TAKEN_TIP = "A session already took your answer.";
const shownText = (locator) => locator.evaluate((element) => element.innerText.replace(/\s+/g, " ").trim());
const tipOf = (page) => page.locator(`${SHEET} .gate-asker-state`).getAttribute("tip");

test("clause 11: an answer sent from this page that a waiting session took drops the Answer sent note, and the asker's tooltip claims no later read", { skip, timeout: 180000 }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const id = await askGate(server, { question: "Keep the old export layout?" });
  const other = await askGate(server, { question: "Sign the exports?" });
  const review = await s.page();
  await settled(async () => (await card(review, id))?.asker, Boolean);
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [id] });
  await settled(async () => (await card(review, id))?.asker?.state, "waiting");

  const page = await openPage(await launch(t), await writableReviewUrl(t, s.root, "attention"), { viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  await page.locator(`prism-inbox-item[value="gate:${id}"]`).click();
  await repainted(page);
  const answer = page.locator(`${SHEET} .gate-answer-form`);
  await answer.locator('prism-choice-option[value="keep"]').click();
  await repainted(page);
  await answer.locator(".gate-deliver > .action-submit > prism-button[data-apply]").click();
  assert.equal((await waiting.done).result.structuredContent.status, "answered", "the waiting session took the answer");

  await settled(() => page.locator(`prism-inbox-item[value="gate:${id}"]`).count(), 0);
  await page.locator("#sidebar").getByText("Answered & closed").click();
  await waitForView(page);
  const row = page.locator(`prism-inbox-item[value="answered:${id}"]`);
  await settled(() => shownText(row.locator('[slot="description"]')).catch(() => ""), `Keep · taken by ${NAME}`);
  await row.click();
  await repainted(page);
  const sheet = page.locator(SHEET);
  await settled(() => page.locator(`${SHEET} section.gate-taken`).count(), 1);
  assert.equal(await page.locator(`${SHEET} section.gate-taken[aria-label="Taken by"]`).count(), 1, "the card names who took the answer");
  assert.equal(await page.locator(`${SHEET} .gate-sent`).count(), 0, "the Answer sent note gives way to the Taken by group");
  assert.doesNotMatch(await shownText(sheet), /picks it up shortly|stays under Answered until/, "the card says no agent will pick the answer up");
  assert.match(await shownText(page.locator(`${SHEET} .gate-given`)), /Keep/, "the card still shows the answer given");

  // The session that took it is open, and later not running: neither tooltip says it reads the answer later or that the work can continue here.
  await s.setAgentsOpen([CLAUDE_SESSION]);
  await settled(async () => (await card(review, id))?.asker?.state, "open");
  await settled(() => tipOf(page), (tip) => tip?.startsWith("Open, not waiting."));
  assert.equal(await tipOf(page), `Open, not waiting. ${TAKEN_TIP}`);
  await s.setAgents({ stdout: "[]\n" });
  await settled(async () => (await card(review, id))?.asker?.state, "not-running");
  await settled(() => tipOf(page), (tip) => tip?.startsWith("Not running."));
  assert.equal(await tipOf(page), `Not running. ${TAKEN_TIP}`);

  // An untaken question stays in the Open inbox and keeps the tooltip that says how its session reads the answer.
  await page.locator("#sidebar").getByText("Everything").click();
  await waitForView(page);
  await page.locator(`prism-inbox-item[value="gate:${other}"]`).click();
  await repainted(page);
  await settled(() => tipOf(page), (tip) => tip?.startsWith("Not running."));
  assert.match(await tipOf(page), /reads your answer the next time it runs/);
  assert.deepEqual(page.errors, []);
});
