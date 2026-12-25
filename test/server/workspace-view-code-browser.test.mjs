import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-view.mjs";
import { enable, LINKED_REF, linkedWorkspace } from "./fixtures/workspace-view-code.mjs";
import { launch, settle, skip } from "./fixtures/kit-browser.mjs";

const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

test("clause 50: the page opens a link resolved from the clone in the Code place's file view", { skip }, async (context) => {
  const { prism, id } = await linkedWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  const browser = await launch(context);
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${prism.viewer}/w/${id}/review?artifact=${encodeURIComponent(LINKED_REF)}`);
  await settle(page);
  const link = page.locator('a[data-doc-link="code:api:packages/billing/total.js"]');
  assert.equal(await link.count(), 1, "the link opens the file");
  assert.equal(await page.locator('[data-link="unavailable"]').count(), 3, "page.js, none.js, and the secret .env are not available on this machine");
  assert.equal(await page.locator('a[data-doc-link="code:api:.env"]').count(), 0, "the page offers no link to a secret");
  await link.click();
  // The link opens the Code place's file view, which shows the file on the default branch as its base.
  const versions = page.getByRole("group", { name: "Versions of this file" });
  await versions.waitFor({ timeout: 20000 });
  assert.equal(new URL(page.url()).searchParams.get("artifact"), "code:api:packages/billing/total.js");
  assert.match((await versions.innerText()).replace(/\s+/g, " "), /main · base/, "the file shows the default branch as its base");
  await page.getByText("export const total").first().waitFor({ timeout: 20000 });
});
