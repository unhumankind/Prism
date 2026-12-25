import assert from "node:assert/strict";
import test from "node:test";
import { skip } from "./fixtures/kit-browser.mjs";
import { isolateGit } from "./fixtures/workspace-view.mjs";
import { escaped, settingsPage, text } from "./fixtures/settings-window.mjs";
import { API_FILES } from "./fixtures/dependent-api.mjs";

// Requirements: docs/requirements/component-dependencies.md §6, §10.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 29 and 30; each test names the clauses it checks at the start of its title.
// The Edit component dialog shows the derived dependencies as read-only text and offers no field for entering one.

await isolateGit();

const HINT = "Prism works these out from manifests, code references, and recorded runtime calls each time it picks the tests to run.";

async function editor(context) {
  const opened = await settingsPage(context, { repositories: [{ name: "api", files: API_FILES }] });
  const api = await opened.openSection("api");
  const dialog = opened.page.getByRole("dialog", { name: "Edit component" });
  return { ...opened, api, dialog };
}

test("clause 29: an edited component's dialog lists its dependencies with their evidence as read-only text, and no field takes one", { skip, timeout: 120000 }, async (context) => {
  const { api, dialog } = await editor(context);
  await api.getByRole("button", { name: /^Edit/ }).first().click();
  await dialog.waitFor();
  const list = dialog.getByRole("list", { name: "Depends on", exact: true });
  await list.waitFor();
  const shown = await text(list);
  assert.match(shown, /api\/signing/);
  assert.match(shown, escaped("Manifest: packages/server/package.json — @api/signing"));
  assert.match(shown, escaped("Runtime: packages/server/main.ts — /sign"));
  assert.match(await text(dialog), escaped(HINT));
  assert.match(await text(dialog), /Code references not read:/);
  assert.equal(await dialog.locator("prism-chip-list").count(), 0, "no chip list takes a dependency");
  assert.equal(await dialog.getByRole("textbox").count(), 2, "only Name and Folder take input");
  assert.doesNotMatch(await text(dialog), /\bUses\b/);
});

test("clauses 29 and 30: a component without dependencies says so, a new one says when they appear, and the rows name no dependencies", { skip, timeout: 120000 }, async (context) => {
  const { api, dialog, page } = await editor(context);
  assert.doesNotMatch(await text(api), /uses/i, "a row shows the name and folder only");
  await api.getByRole("button", { name: /^Edit/ }).nth(1).click();
  await dialog.waitFor();
  await dialog.getByText("Prism found no dependencies.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await api.getByRole("button", { name: "Add component", exact: true }).click();
  await dialog.waitFor();
  await dialog.getByText("Prism works out its dependencies once it is saved.", { exact: true }).waitFor();
});
