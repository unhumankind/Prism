import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";
import { skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";
import { INDEX, PLAN, notesOf, openInPanel, panel, project, tab, write } from "./fixtures/side-panel-notes.mjs";

// Contract clauses 17 to 19 of notes in the side panel: the panel and a tab that show one document show each other's note changes at once,
// and a change made elsewhere reaches the panel at the review app's next check without losing what the person was writing there.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

// Fewer than the review app's check interval of five seconds, so a change that arrives inside it came from the action and not from the next check.
const AT_ONCE = { timeout: 3000 };

test("clause 17: a note written or addressed in the panel shows on the tab at once, and a reply on the tab shows in the panel at once", { skip: noBrowser, timeout: 180000 }, async (context) => {
  const { prism, review, version } = await project(context);
  const first = await write(prism, version, 10, "Which day exactly?");
  const page = await tab(context, review, PLAN, { ready: "#artifact prism-doc [data-block]" });
  await openInPanel(page, "this plan");
  const nav = page.locator("#artifact [data-artifact-notes] prism-note-nav");
  await nav.waitFor({ timeout: 15000 });
  assert.match(await nav.innerText(), /1 open note/);
  // Written in the panel, the note shows on the tab.
  const block = panel(page).locator("prism-doc [data-block='2']");
  await block.hover();
  await block.getByRole("button", { name: "Note on this block" }).click();
  const composer = panel(page).locator(".note-inline-new");
  await composer.getByRole("textbox").fill("Who signs it?");
  await composer.getByRole("button", { name: "Add note" }).click();
  const written = await settled(() => notesOf(prism), (notes) => notes.length === 2);
  const second = written.find((note) => note.text === "Who signs it?").id;
  assert.match(await settled(() => nav.innerText(), (text) => /2 open notes/.test(text), AT_ONCE), /2 open notes/, "the tab counts the note at once");
  assert.ok(await settled(() => page.locator(`#artifact prism-doc [data-block='2'][data-notes~='${second}']`).count(), Boolean, AT_ONCE), "the tab highlights its block at once");
  // Replied to on the tab, the reply shows in the panel.
  await page.locator(`#artifact prism-doc [data-block='5'][data-notes~='${first}']`).click({ position: { x: 4, y: 4 } });
  const popover = page.getByRole("dialog").filter({ hasText: "Which day exactly?" });
  await popover.waitFor({ timeout: 15000 });
  await popover.getByRole("textbox", { name: "Reply" }).fill("The first working day.");
  await popover.getByRole("button", { name: "Reply", exact: true }).click();
  await settled(() => notesOf(prism), (notes) => notes.find((note) => note.id === first)?.replies?.length === 1);
  const reply = panel(page).locator(`prism-note[data-note='${first}']`).getByText("The first working day.");
  assert.equal(await settled(() => reply.count(), Boolean, AT_ONCE), 1, "the panel shows the reply at once");
  // Addressed in the panel, the note leaves the tab's open count.
  await page.keyboard.press("Escape");
  await panel(page).locator(`prism-note[data-note='${second}']`).getByRole("button", { name: "Mark addressed" }).click();
  await settled(() => notesOf(prism), (notes) => notes.find((note) => note.id === second)?.state === "addressed");
  assert.match(await settled(() => nav.innerText(), (text) => /^\D*1 open note/.test(text), AT_ONCE), /1 open note/);
  assert.deepEqual(page.errors, []);
});

for (const width of [1440, 390]) {
  test(`clauses 18 and 19 at ${width} px: a note an agent writes shows in the open panel at the next check, keeping the panel's scroll and the unsent text of its composer`, { skip: noBrowser, timeout: 180000 }, async (context) => {
    const { prism, other, review, version } = await project(context);
    await write(prism, version, 5, "Signed with which key? ".repeat(20), { words: "signed report" });
    const page = await tab(context, review, INDEX, { width });
    await openInPanel(page, "the billing plan");
    const block = panel(page).locator("prism-doc [data-block='5']");
    if (width <= 720) await block.tap(); else await block.hover();
    await block.getByRole("button", { name: "Note on this block" }).click();
    const box = panel(page).locator(".note-inline-new").getByRole("textbox");
    await box.fill("Half a thought");
    const scrolled = await page.evaluate(() => {
      const body = document.getElementById("side-panel-body");
      body.scrollTop = body.scrollHeight;
      return body.scrollTop;
    });
    const agent = await write(other, version, 7, "Sort the items by date.");
    await panel(page).locator(`prism-note[data-note='${agent}']`).waitFor({ timeout: 20000 });
    await repainted(page);
    assert.match(await panel(page).locator("prism-note-nav").innerText(), /2 open notes/);
    assert.equal(await panel(page).locator(".note-inline-new").getByRole("textbox").inputValue(), "Half a thought", "the unsent text stays");
    const now = await page.evaluate(() => document.getElementById("side-panel-body").scrollTop);
    assert.ok(Math.abs(now - scrolled) <= 80, `the panel keeps its scroll position (${scrolled} then ${now})`);
    assert.deepEqual(page.errors, []);
  });
}
