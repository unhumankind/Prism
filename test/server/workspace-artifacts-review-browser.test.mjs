import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { launch, openPage, skip as noBrowser } from "./fixtures/kit-browser.mjs";
import { answerGate, isolateGit, ok, requirementFile, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { artifactView, comment, FILE, MANY, manyComments, pageUrl, project } from "./fixtures/workspace-artifacts-review.mjs";

// Contract clauses 40 and 42 of the workspace-artifacts design: browser UI rendering of numbered lines and paginated comment counts.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

// Every line of the current version that the Review card's numbered lines fail to show, as `L<n>: <reason>`, plus any row beyond the last line.
const unnumbered = (page, lines) => page.evaluate((lines) => {
  const missing = [];
  lines.forEach((text, index) => {
    const number = index + 1;
    const row = document.getElementById(`L${number}`);
    if (!row) missing.push(`L${number}: no row`);
    else if (!row.checkVisibility()) missing.push(`L${number}: hidden`);
    else if (!row.textContent.trim().startsWith(String(number))) missing.push(`L${number}: no number before its text`);
    else if (!row.textContent.includes(text.trim())) missing.push(`L${number}: not its text`);
  });
  if (document.getElementById(`L${lines.length + 1}`)) missing.push(`L${lines.length + 1}: a row beyond the last line`);
  return missing;
}, lines);

test("clause 40: the Review card shows the number of every line of the current version, also when the file matches its accepted version, and keeps them open while notes arrive", { skip: noBrowser }, async (context) => {
  const { prism, review } = await project(context);
  const content = `${requirementFile("Billing")}${Array.from({ length: 40 }, (_, index) => `Sentence ${index + 1} of the billing rules.`).join("\n")}\n`;
  await writeArtifact(prism, FILE, content);
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  assert.equal((await answerGate(review, { id: asked.artifacts[0].gate, choice: "approve" })).status, 200);
  const approved = ok(await prism.call("get_artifact", { path: FILE }));
  const accepted = approved.content.split("\n").slice(0, -1);
  assert.equal((await artifactView(review)).artifact.changed, false);

  const browser = await launch(context);
  const page = await openPage(browser, pageUrl(review, FILE), { viewport: { width: 1000, height: 900 } });
  const toggle = page.getByRole("button", { name: "Lines of the current version" });
  await toggle.waitFor({ timeout: 10000 });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false", "the numbered lines are closed when the page opens");
  await toggle.click();
  assert.deepEqual(await unnumbered(page, accepted), [], "every line of a file that matches its accepted version shows its number");

  // Another tab comments while this one reads the numbers.
  assert.equal((await comment(review, { path: FILE, scope: "workspace", version: approved.version, line: 30, text: "Which currency?" })).status, 200);
  // The page reads the comment as an open note, which its header counts.
  await page.waitForFunction(() => document.querySelector("[data-artifact-notes] prism-note-nav")?.getAttribute("total") === "1", null, { timeout: 10000 });
  assert.deepEqual(await unnumbered(page, accepted), [], "the numbered lines stay open as a note arrives");

  const edited = accepted.map((line) => line === "Sentence 30 of the billing rules." ? "Sentence 30 of the billing rules, in euros." : line);
  ok(await prism.call("update_artifact", { operations: [{ op: "edit", path: FILE, expectedVersion: approved.version, edits: [{ oldText: "Sentence 30 of the billing rules.", newText: "Sentence 30 of the billing rules, in euros." }] }] }));
  await page.waitForFunction(() => document.body.textContent.includes("in euros."), null, { timeout: 10000 });
  assert.deepEqual(await unnumbered(page, edited), [], "every line shows its number while the changes show only the lines around the change");
  assert.deepEqual(page.errors, []);
});

test("clause 42: the page reads every comment past the first 20 and counts each as an open note on the document", { skip: noBrowser }, async (context) => {
  const { review } = await manyComments(context);
  const browser = await launch(context);
  const page = await openPage(browser, pageUrl(review, FILE), { viewport: { width: 1000, height: 900 } });
  await page.waitForFunction((count) => document.querySelector("[data-artifact-notes] prism-note-nav")?.getAttribute("total") === String(count), MANY, { timeout: 10000 });
  assert.deepEqual(page.errors, []);
});
