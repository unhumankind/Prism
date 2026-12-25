import assert from "node:assert/strict";
import test from "node:test";
import { INITIATIVE, MACHINE, actionOf, answer, ask, change, get, listing, resolutionProject, result } from "./fixtures/gate-resolutions.mjs";
import { authorOf } from "./fixtures/review-actions.mjs";
import { launch, openPage, reviewUrl, skip as noBrowser, waitForView } from "./fixtures/kit-browser.mjs";
import { settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/gate-resolution.md §17, §18, §25.
// Contract: docs/plans/shared-gate-resolution/slice.md clauses 31 to 33.
// The review app shows how each gate ended, by whom, on what evidence, and how far it is proven, and who set an initiative's autonomy.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;
const skip = posixOnly || noBrowser;
const QUOTE = "Keep it, the two scripts still need it.";
const attention = async (review) => (await get(review.base, "api/entity?ref=attention", review.headers)).json.data;

async function endedGates(t) {
  const project = await resolutionProject(t, { env: { CLAUDE_CODE_REMOTE: "true" } });
  const answered = await ask(project.server);
  assert.equal((await answer(project.review, answered, "keep")).status, 200);
  const quoted = await ask(project.server, { op: "ask", kind: "decision", question: "Drop the legacy exporter?", context: "One customer still uses it.", artifacts: [], options: [{ id: "keep", label: "Keep", consequence: "It stays." }, { id: "drop", label: "Drop", consequence: "It goes." }], recommended: { option: "keep", reason: "A customer uses it." } });
  result(await change(project.server, { gateOperations: [{ op: "resolve", id: quoted, quote: QUOTE, choice: "keep" }] }));
  return { ...project, answered, quoted };
}

test("clause 32: Attention gives answered and closed gates their resolution with its words", { skip: posixOnly }, async (t) => {
  const { review, root, answered, quoted } = await endedGates(t);
  const data = await settled(() => attention(review), (value) => value.answered.some((item) => item.id === answered) && value.earlier.some((item) => item.id === quoted));
  const open = data.answered.find((item) => item.id === answered);
  assert.deepEqual([open.resolution.resolver, open.resolution.words.resolver], ["review-app", `${authorOf(root).name} answered in the review app on ${MACHINE}.`]);
  const closed = data.earlier.find((item) => item.id === quoted);
  assert.deepEqual(closed.resolution.words, {
    resolver: `An agent on ${MACHINE} recorded the person's answer from the conversation.`,
    evidence: `Quote: “${QUOTE}”`,
    strength: `Not proven: this rests on the word of the agent on ${MACHINE}.`
  });
  const week = (await get(review.base, "api/entity?ref=attention&page=answered", review.headers)).json.data;
  const listed = (week?.answered ?? []).find((item) => (item.gate ?? item).id === quoted);
  if (listed) assert.equal((listed.gate ?? listed).resolution.resolver, "quoted-answer");
});

test("clause 33: the autonomy action names who set it, or that nobody did", { skip: posixOnly }, async (t) => {
  const { server, review } = await resolutionProject(t);
  const target = `initiative:${INITIATIVE}`;
  assert.equal(actionOf(await listing(review.base, target, review.headers), "initiative.autonomy").setBy, null, "the default has no setter");
  result(await change(server, { settings: { autonomy: "full" } }));
  const setBy = await settled(async () => actionOf(await listing(review.base, target, review.headers), "initiative.autonomy").setBy, (value) => value !== null);
  assert.equal(setBy.resolver, "agent");
  assert.deepEqual(setBy.words, {
    setter: `Set by an agent on ${MACHINE}; no person's answer stands behind it.`,
    evidence: `An agent on ${MACHINE} set autonomy to full.`,
    strength: `Not proven: this rests on the word of the agent on ${MACHINE}.`
  });
});

test("clauses 31, 32: the card of an ended gate shows How it ended with its resolver, evidence, and strength in order", { skip, timeout: 90000 }, async (t) => {
  const { review, root, answered, quoted } = await endedGates(t);
  await settled(() => attention(review), (value) => value.earlier.some((item) => item.id === quoted));
  const browser = await launch(t);
  const page = await openPage(browser, reviewUrl(review.base, "attention:answered"), { viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  const sheet = (key) => page.locator(`[data-detail="${key}"]`);
  const closedText = await settled(() => sheet(`closed:${quoted}`).textContent().catch(() => ""), (value) => value.includes("How it ended"));
  const lines = [`An agent on ${MACHINE} recorded the person's answer from the conversation.`, `Quote: “${QUOTE}”`, `Not proven: this rests on the word of the agent on ${MACHINE}.`];
  const positions = lines.map((line) => closedText.indexOf(line));
  assert.ok(positions.every((position) => position > closedText.indexOf("How it ended")), closedText);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, "the lines show in order");
  assert.deepEqual(page.errors, []);
  const openPageView = await openPage(browser, reviewUrl(review.base, "attention"), { viewport: { width: 1440, height: 900 } });
  await waitForView(openPageView);
  const answeredText = await settled(() => openPageView.locator(`[data-detail="gate:${answered}"]`).textContent().catch(() => ""), (value) => value.includes("How it ended"));
  assert.ok(answeredText.includes(`${authorOf(root).name} answered in the review app on ${MACHINE}.`), answeredText);
  assert.ok(answeredText.includes(`Not proven: this rests on the word of the review app on ${MACHINE}.`), answeredText);
  assert.deepEqual(openPageView.errors, []);
});
