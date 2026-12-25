import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, MACHINE, askGate, askerFixture, askerServer, answer, card, get } from "./fixtures/gate-askers.mjs";
import { escapes, launch, openPage, reviewUrl, skip as noBrowser, waitForView, writableReviewUrl } from "./fixtures/kit-browser.mjs";
import { answerNow, askedGate } from "./fixtures/answer-continues.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §52, §54, §55.
// Contract: docs/plans/answer-continues-work/answer-taken/slice.md clauses 11 and 12.
// A taken answer's row under Answered names the session that took it with no spinner, and its card says who took it, when, and how;
// an answer that no session took for 7 days lists in a Not taken group of its own with no spinner.

const skip = process.platform === "win32" ? "the stub hosts are POSIX scripts" : noBrowser;
const NAME = `Claude Code on ${MACHINE}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const stateFile = (root) => path.join(root, ".prism", "initiatives", INITIATIVE, "state.json");
const shownText = (locator) => locator.evaluate((element) => element.innerText.replace(/\s+/g, " ").trim());

// One gate whose answer a wait took, and one whose answer no session took and that was answered 8 days ago.
async function twoAnswers(t) {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const taken = await askGate(server, { question: "Keep the old export layout?" });
  const old = await askGate(server, { question: "Sign the exports?" });
  const review = await s.page();
  await settled(async () => (await card(review, taken))?.asker, Boolean);
  const waiting = server.start("wait_for_user_gate", { initiative: INITIATIVE, gateIds: [taken] });
  await settled(async () => (await card(review, taken))?.asker?.state, "waiting");
  await answer(review, taken, "keep");
  await waiting.done;
  await s.setAgentsOpen([CLAUDE_SESSION]);
  await settled(async () => (await card(review, old))?.asker?.state, "open");
  await answer(review, old, "drop");
  await s.setAgents({ stdout: "[]\n" });
  const state = JSON.parse(readFileSync(stateFile(s.root), "utf8"));
  state.pending.find((gate) => gate.id === old).answer.answeredAt = new Date(Date.now() - 8 * DAY_MS).toISOString();
  writeFileSync(stateFile(s.root), `${JSON.stringify(state, null, 2)}\n`);
  await settled(async () => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data.notTaken?.some((item) => item.id === old), true);
  return { s, review, taken, old };
}

// Attention at a width, in a tab that Prism opened when writable is true, so its cards offer the actions a person can apply.
async function attentionPage(t, review, width, ref = "attention", writable = null) {
  const url = writable ? await writableReviewUrl(t, writable, ref) : reviewUrl(review.base, ref);
  const page = await openPage(await launch(t), url, { viewport: { width, height: 900 } });
  await waitForView(page);
  if (ref === "attention:answered") await settled(() => page.locator("#attention-group-not-taken").count(), 1);
  return page;
}

test("clause 11: a taken answer leaves Open attention and lists on Answered & closed with no spinner and a Taken by card", { skip, timeout: 150000 }, async (t) => {
  const { review, taken } = await twoAnswers(t);
  const item = (await get(review.base, "api/entity?ref=attention", review.headers)).json.data.answered.find((entry) => entry.id === taken);
  const openPageView = await attentionPage(t, review, 1440, "attention");
  assert.equal(await openPageView.locator(`prism-inbox-item[value="gate:${taken}"]`).count(), 0, "the taken answer is removed from the Open inbox");
  const page = await attentionPage(t, review, 1440, "attention:answered");
  const row = page.locator(`prism-inbox-item[value="answered:${taken}"]`);
  assert.equal(await row.locator("prism-spinner").count(), 0, "the row shows no spinner");
  assert.equal(await shownText(row.locator('[slot="description"]')), `Keep · taken by ${NAME}`);
  await row.click();
  await repainted(page);
  const section = page.locator('.attention-sheet:not([hidden]) section.gate-taken[aria-label="Taken by"]');
  assert.equal(await section.count(), 1, "the card has a Taken by group");
  assert.equal((await shownText(section.locator(".label-caps"))).toLowerCase(), "taken by", "the group is labelled Taken by, which label-caps shows in capitals");
  assert.equal(await section.locator(`prism-avatar[kind="agent"][name="${NAME}"]`).count(), 1);
  assert.equal(await shownText(section.locator("strong")), NAME);
  assert.equal(await section.locator(`prism-time[datetime="${item.taken.at}"]`).count(), 1, "the card says when it was taken");
  assert.match(await shownText(section), new RegExp(`${item.taken.checkout.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*Its wait returned the answer\\.`));
  assert.doesNotMatch(await shownText(page.locator(".attention-sheet:not([hidden])")), /resumes on its own shortly after your last answer/, "the card no longer says an agent will pick the answer up");
  assert.deepEqual(page.errors, []);
});

test("clause 12: an answer no session took for 7 days lists in Not taken on Answered & closed with no spinner, at a phone's width too", { skip, timeout: 150000 }, async (t) => {
  const { s, review, old } = await twoAnswers(t);
  for (const width of [1440, 390]) {
    const page = await attentionPage(t, review, width, "attention:answered", s.root);
    const group = page.locator("section.attention-group").filter({ has: page.locator("#attention-group-not-taken") });
    assert.equal(await shownText(group.locator("#attention-group-not-taken > span")), "Not taken");
    assert.equal(await shownText(group.locator(".attention-group-note")), "Answered more than 7 days ago, and no session is known to have taken the answer.");
    const row = group.locator(`prism-inbox-item[value="not-taken:${old}"]`);
    assert.deepEqual([await row.getAttribute("icon"), await row.getAttribute("tone")], ["clock", "warning"]);
    assert.equal(await row.locator("prism-spinner").count(), 0, "the row shows no spinner");
    assert.equal(await shownText(row.locator('[slot="description"]')), "Drop · no session took the answer");
    assert.equal(await page.locator(`prism-inbox-item[value="answered:${old}"]`).count(), 0, "it is not listed under Answered");
    await row.click();
    await repainted(page);
    const banner = page.locator('.attention-sheet:not([hidden]) prism-banner[tone="warning"]');
    assert.equal(await banner.getAttribute("heading"), "No session took this answer");
    assert.equal(await shownText(banner.locator("p:not(.prism-banner-heading)")), "Prism has no record that a session took this answer in the 7 days since it was given. Withdraw the question if no session will act on it.");
    const withdraw = page.locator('.attention-sheet:not([hidden]) prism-button[data-apply]').filter({ hasText: "Withdraw" });
    await settled(() => withdraw.count(), 1);
    assert.equal(await withdraw.getAttribute("variant"), "ghost");
    assert.deepEqual(await escapes(page), [], `nothing escapes its container at ${width}px`);
    assert.deepEqual(page.errors, []);
  }
});

test("clause 11: an answer that a resumed session read says Prism resumed the session that asked and it read the answer", { skip, timeout: 150000 }, async (t) => {
  const { s, id, review } = await askedGate(t);
  const answered = await answerNow(review, id);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["resume", "started"]);
  const resumed = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION, PRISM_LAUNCH: answered.json.continuation.launch } });
  await resumed.call("get_coordination_state", { initiative: INITIATIVE });
  await settled(async () => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data.answered.find((entry) => entry.id === id)?.taken?.continuation, "resume");
  const page = await openPage(await launch(t), reviewUrl(review.base, "attention:answered"), { viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  const row = page.locator(`prism-inbox-item[value="answered:${id}"]`);
  await settled(() => row.count(), 1);
  assert.equal(await row.locator("prism-spinner").count(), 0, "the row shows no spinner");
  await row.click();
  await repainted(page);
  const section = page.locator('.attention-sheet:not([hidden]) section.gate-taken[aria-label="Taken by"]');
  assert.match(await shownText(section), /Prism resumed the session that asked, and it read the answer\./);
  assert.deepEqual(page.errors, []);
});

test("clause 11: an untaken answer whose resume started stays in place in Open attention with its spinner", { skip, timeout: 150000 }, async (t) => {
  const { id, review } = await askedGate(t);
  const answered = await answerNow(review, id);
  assert.deepEqual([answered.json.continuation.kind, answered.json.continuation.state], ["resume", "started"]);
  await settled(async () => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data.answered.find((entry) => entry.id === id)?.continuation?.state, "started");
  const page = await openPage(await launch(t), reviewUrl(review.base, "attention"), { viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  const row = page.locator(`prism-inbox-item[value="gate:${id}"]`);
  await settled(() => row.count(), 1);
  assert.equal(await row.locator("prism-spinner").count(), 1, "the row keeps its spinner until the resumed session reads the answer");
  assert.doesNotMatch(await shownText(row.locator('[slot="description"]')), /the work continued|taken by/, "the row does not say the work continued before a session took the answer");
  assert.deepEqual(page.errors, []);
});
