import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { eventually, isolateGit } from "./fixtures/workspace-view.mjs";
import { combined, storeOnly } from "./fixtures/workspace-view-artifacts.mjs";
import { launch, playwright, settle, skip } from "./fixtures/kit-browser.mjs";

const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

// Code content for every repository, settings clauses 3 and 7 of docs/plans/workspace-management/project-settings-screen/slice.md: the Code place opens a file only from the repository's clone,
// so a link to a file of api, whose registered remote no alias makes reachable, opens the file view's Unreachable notice with the message of api's code state, never the checkout's copy.
test("clause 38 and settings clause 7: the page labels each artifact with its scope, offers the scope filter, marks unresolved links, and a code link of a repository that cannot be cloned opens the Unreachable notice", { skip }, async (context) => {
  const { prism, id } = await combined(context);
  const browser = await launch(context);
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${prism.viewer}/w/${id}/review?artifact=${encodeURIComponent("store:repositories/api/requirements/billing.md")}`);
  await settle(page);
  assert.ok(await page.locator("[data-scope-filter]").count() > 0, "the scope filter is shown");
  assert.ok((await page.locator("[data-scope-label]").allTextContents()).some((label) => label.includes("api")), "the artifact shows its scope label");
  const unresolved = page.locator('[data-link="unresolved"]');
  assert.equal(await unresolved.count(), 2);
  assert.match(await page.locator("body").innerText(), /link not found/);
  const code = page.locator('a[data-doc-link="code:api:src/app.js"]');
  assert.equal(await code.count(), 1, "the link to a checkout's code file opens it");
  assert.equal(await page.locator('[data-link="unavailable"]').count(), 0);
  const unreachable = await eventually(async () => (await prism.get(`/w/${id}/api/index`)).json?.repositories?.find((entry) => entry.name === "api" && entry.code?.state === "unreachable"), 30000, "api's clone failing");
  const flat = (text) => text.replace(/\s+/g, " ").trim();
  const reason = flat(unreachable.code.message);
  await code.click();
  await settle(page);
  const view = page.locator("#artifact");
  const shown = async () => flat(await view.innerText());
  await eventually(async () => (await shown()).includes(reason), 30000, "the file view gives the reason that api has no clone");
  assert.match(await shown(), /Unreachable/, "the file view names the state");
  assert.doesNotMatch(await shown(), /export const app = 1;|code content is off/i, "the file view shows no checkout copy or note about code content");
  assert.equal(await view.locator("prism-spinner").count(), 0, "the file view shows no spinner that never ends");
  assert.ok(playwright);
});

test("clause 38: in a workspace with no checkout of its repository, the page marks code links as not available on this machine", { skip }, async (context) => {
  const { prism, id } = await storeOnly(context);
  const browser = await launch(context);
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${prism.viewer}/w/${id}/review?artifact=${encodeURIComponent("store:repositories/api/requirements/billing.md")}`);
  await settle(page);
  assert.equal(await page.locator('[data-link="unavailable"]').count(), 2);
  assert.match(await page.locator("body").innerText(), /not available on this machine/);
  assert.equal(await page.locator('[data-link="unresolved"]').count(), 1);
});
