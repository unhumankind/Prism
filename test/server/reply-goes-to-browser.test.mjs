import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";
import { contrastFailures, launch, settle, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { PLAN, QUESTION, TEAMMATE_REPLY, askQuestion, deliveryOf, noteOf, noteTarget, personNote, posixOnly, replyProject, result, sessionTargets, teammateReply } from "./fixtures/reply-continues.mjs";

// Requirements: docs/requirements/note-answers.md §5, §7, §12.
// Contract: docs/plans/note-answers-one-press/slice.md clauses 22 to 25.
// A reply to an agent's note shows one Goes to line with its send action, preset as the server lists it, and once sent it shows on one
// status line where it went: held for the answer with Send now, continued and when, only recorded with Continue, or why nothing continued it.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

const skip = noBrowser || posixOnly;
const HOLD = { claude: [{ hold: "forever" }] };
const NOTE_TEXT = "Late by how much?";
const HELD = `Goes with your answer to “${QUESTION.question}”`;

// A tab of this machine's review page on the plan, with the page's write session, at a size and theme.
async function planTab(context, review, { width = 1440, colorScheme = "light" } = {}) {
  const browser = await launch(context);
  const phone = width <= 720;
  const tabContext = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, colorScheme, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await tabContext.addInitScript((token) => sessionStorage.setItem("prism-write-session", token), review.headers["X-Prism-Write"]);
  const page = await tabContext.newPage();
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  await page.goto(`${review.base.replace(/\/$/, "")}/review?artifact=${encodeURIComponent(PLAN)}`);
  await settle(page);
  await page.locator("#artifact prism-doc [data-block]").first().waitFor({ timeout: 15000 });
  return page;
}

// The agent's note's reply composer: in its popover at 1440, or inline under the note after Reply on a phone.
async function replyComposer(page, noteId) {
  if ((page.viewportSize()?.width ?? 1440) <= 720) {
    const note = page.locator(`#artifact prism-note[data-note='${noteId}']`);
    await note.scrollIntoViewIfNeeded();
    await note.getByRole("button", { name: "Reply", exact: true }).click();
    const composer = note.locator(".note-composer").first();
    await composer.waitFor({ timeout: 5000 });
    await repainted(page);
    return { scope: note, composer };
  }
  const block = page.locator("#artifact prism-doc [data-block][data-notes]").filter({ hasText: "Invoices go out late." }).first();
  await block.click({ position: { x: 4, y: 4 } });
  const dialog = page.getByRole("dialog").filter({ hasText: NOTE_TEXT });
  await dialog.waitFor({ timeout: 15000 });
  const composer = dialog.locator(`.note-composer[data-composer='reply:${noteId}']`);
  await composer.waitFor({ timeout: 5000 });
  await repainted(page);
  return { scope: dialog, composer };
}

const goesTo = (composer) => composer.locator("prism-goes-to");
const sendHint = (composer) => composer.locator("[data-send-hint]");
const statusOf = (scope, text) => scope.locator("ol[slot='thread'] > li").filter({ hasText: text }).locator("prism-note-status");

async function send(composer, text) {
  await composer.getByRole("textbox", { name: "Reply" }).fill(text);
  await composer.getByRole("button", { name: "Reply", exact: true }).click();
}

for (const colorScheme of ["light", "dark"]) {
  test(`clause 22 at 1440 px ${colorScheme}: a reply to an agent's note shows one Goes to line preset as listed, whose consequence is the send hint`, { skip, timeout: 180000 }, async (context) => {
    const { review, note, holder } = await replyProject(context, { plans: HOLD });
    const own = await sessionTargets(review, noteTarget(note), holder);
    const page = await planTab(context, review, { colorScheme });
    const { composer } = await replyComposer(page, note);
    assert.equal(await goesTo(composer).count(), 1);
    assert.equal(await goesTo(composer).getAttribute("value"), own.preset);
    assert.equal(await goesTo(composer).locator("prism-menu-picker").count(), own.options.length > 1 ? 1 : 0);
    const preset = own.options.find((option) => option.value === own.preset);
    assert.equal((await sendHint(composer).innerText()).trim(), preset.consequence);
    assert.deepEqual(await contrastFailures(page, "[role='dialog']"), []);
    assert.deepEqual(page.errors, []);
  });
}

test("clause 22: while the same session's question about the document waits, the reply's Goes to is preset to go with the answer", { skip, timeout: 180000 }, async (context) => {
  const { review, agent, note, version } = await replyProject(context);
  await askQuestion(agent, version);
  const page = await planTab(context, review);
  const { composer } = await replyComposer(page, note);
  assert.match(await goesTo(composer).getAttribute("value"), /^with-answer@/);
  assert.equal((await sendHint(composer).innerText()).trim(), `${HELD}; nothing starts now.`);
  assert.deepEqual(page.errors, []);
});

test("clause 22: a reply to a person's note reaches no session, so it shows no Goes to and no send hint", { skip, timeout: 180000 }, async (context) => {
  const { review, agent, version } = await replyProject(context);
  assert.equal((await personNote(review, version, 3, "Rename the second item.")).status, 200);
  const personal = result(await agent.call("get_artifact", { path: PLAN })).notes.find((item) => item.text === "Rename the second item.");
  const page = await planTab(context, review);
  const block = page.locator("#artifact prism-doc [data-block][data-notes]").filter({ hasText: "Second item." }).first();
  await block.click({ position: { x: 4, y: 4 } });
  const composer = page.locator(`.note-composer[data-composer='reply:${personal.id}']`);
  await composer.waitFor({ timeout: 15000 });
  assert.equal(await goesTo(composer).count(), 0);
  assert.equal(await sendHint(composer).count(), 0);
  assert.deepEqual(page.errors, []);
});

test("clause 23: the target chosen in Goes to is the one the reply is sent on", { skip, timeout: 180000 }, async (context) => {
  const { review, agent, note, holder, version } = await replyProject(context, { plans: HOLD });
  await askQuestion(agent, version);
  const own = await sessionTargets(review, noteTarget(note), holder);
  const resume = own.options.find((option) => option.kind === "resume" && option.reason === null);
  assert.ok(resume, "a resume of the session that wrote the note is offered beside the answer");
  const page = await planTab(context, review);
  const { composer } = await replyComposer(page, note);
  await goesTo(composer).evaluate((element, value) => { element.value = value; element.dispatchEvent(new Event("change", { bubbles: true })); }, resume.value);
  await repainted(page);
  assert.equal((await sendHint(composer).innerText()).trim(), resume.consequence);
  await send(composer, "Two days.");
  const delivery = await settled(() => deliveryOf(agent, note, "Two days.", holder), (found) => Boolean(found) && found.state !== "pending");
  assert.equal(delivery.goesTo.kind, "resume");
  assert.equal(delivery.state, "delivered");
  assert.deepEqual(page.errors, []);
});

for (const colorScheme of ["light", "dark"]) {
  test(`clause 24 at 1440 px ${colorScheme}: a held reply says it goes with the answer, with Send now on its line, which sends it at once`, { skip, timeout: 180000 }, async (context) => {
    const { review, agent, note, holder, version } = await replyProject(context, { plans: HOLD });
    const { gate } = await askQuestion(agent, version);
    const page = await planTab(context, review, { colorScheme });
    const { scope, composer } = await replyComposer(page, note);
    await send(composer, "Two days.");
    const status = statusOf(scope, "Two days.");
    await status.waitFor({ timeout: 15000 });
    assert.equal(await status.getAttribute("state"), "held");
    assert.ok((await status.innerText()).includes(HELD));
    const now = status.getByRole("button", { name: "Send now" });
    const [line, action] = [await status.boundingBox(), await now.boundingBox()];
    assert.ok(action.y + action.height <= line.y + line.height + 1 && line.height < action.height * 2, "Send now stays on the status line");
    assert.deepEqual(await contrastFailures(page, "[role='dialog']"), []);
    await now.click();
    await settled(() => status.getAttribute("state").catch(() => null), (state) => state !== null && state !== "held", { timeout: 15000 });
    const delivery = await deliveryOf(agent, note, "Two days.", holder);
    assert.equal(delivery.goesTo.kind, "resume");
    assert.equal((await noteOf(agent, note)).state, "open");
    const question = result(await agent.call("get_artifact", { path: PLAN })).notes.find((item) => item.gate?.id === gate);
    assert.equal(question.gate.status, "pending", "sending one reply now leaves the question waiting");
    assert.deepEqual(page.errors, []);
  });
}

test("clause 24: a continued reply says what continued it and when", { skip, timeout: 180000 }, async (context) => {
  const { review, note } = await replyProject(context, { plans: HOLD });
  const page = await planTab(context, review);
  const { scope, composer } = await replyComposer(page, note);
  await send(composer, "Two days.");
  const status = statusOf(scope, "Two days.");
  await settled(() => status.getAttribute("state").catch(() => null), "delivered", { timeout: 15000 });
  assert.match((await status.innerText()).trim(), /^Resumed Claude Code on \S.*\S$/);
  assert.equal(await status.locator("time[datetime]").count(), 1, "the line says when");
  assert.deepEqual(page.errors, []);
});

test("clause 24: a reply that nothing could continue says so and why", { skip, timeout: 180000 }, async (context) => {
  const { s, review, agent, note, holder } = await replyProject(context);
  for (const name of ["claude", "claude-session", "codex"]) await rm(path.join(s.bin, name), { force: true });
  const page = await planTab(context, review);
  const { scope, composer } = await replyComposer(page, note);
  await send(composer, "Two days.");
  const status = statusOf(scope, "Two days.");
  await settled(() => status.getAttribute("state").catch(() => null), "not-reached", { timeout: 15000 });
  const delivery = await deliveryOf(agent, note, "Two days.", holder);
  assert.equal((await status.innerText()).trim(), `Nothing continued it: ${delivery.reason}`);
  assert.deepEqual(page.errors, []);
});

test("clause 24: a teammate's reply shows as only recorded with one Continue, which continues the work", { skip, timeout: 180000 }, async (context) => {
  const { review, agent, store, note, holder } = await replyProject(context, { plans: HOLD });
  const replyId = await teammateReply(store, note, holder, "From a teammate.");
  await settled(() => deliveryOf(agent, note, replyId, holder), Boolean, { timeout: 20000 });
  const page = await planTab(context, review);
  const { scope } = await replyComposer(page, note);
  const status = statusOf(scope, "From a teammate.");
  await status.waitFor({ timeout: 15000 });
  assert.equal(await status.getAttribute("state"), "pending");
  assert.ok((await status.innerText()).includes(TEAMMATE_REPLY));
  const buttons = status.getByRole("button");
  assert.deepEqual(await buttons.allInnerTexts(), ["Continue"]);
  await buttons.first().click();
  await settled(() => status.getAttribute("state").catch(() => null), "delivered", { timeout: 15000 });
  assert.deepEqual(page.errors, []);
});

for (const colorScheme of ["light", "dark"]) {
  test(`clause 25 at 390 px ${colorScheme}: the inline reply's Goes to keeps its label and target on one row, and a held reply's line keeps Send now`, { skip, timeout: 180000 }, async (context) => {
    const { review, agent, note, version } = await replyProject(context, { plans: HOLD });
    await askQuestion(agent, version);
    const page = await planTab(context, review, { width: 390, colorScheme });
    const { scope, composer } = await replyComposer(page, note);
    const line = goesTo(composer);
    await line.scrollIntoViewIfNeeded();
    const rows = await line.evaluate((element) => {
      const style = getComputedStyle(element);
      const height = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5;
      return element.getBoundingClientRect().height / height;
    });
    assert.ok(rows < 2, `the Goes to line spans ${rows.toFixed(2)} rows`);
    const box = await line.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, "the line fits the phone's width");
    await send(composer, "Two days.");
    const status = statusOf(scope, "Two days.");
    await status.waitFor({ timeout: 15000 });
    await status.getByRole("button", { name: "Send now" }).waitFor({ timeout: 5000 });
    assert.deepEqual(await contrastFailures(page, "#artifact"), []);
    assert.deepEqual(page.errors, []);
  });
}
