import assert from "node:assert/strict";
import test from "node:test";
import { skip } from "./fixtures/kit-browser.mjs";
import { settled } from "./fixtures/wait.mjs";
import { git, isolateGit } from "./fixtures/workspace-view.mjs";
import { escaped, settingsPage, text } from "./fixtures/settings-window.mjs";

// Requirements: docs/requirements/project-settings.md §5, §30.
// Contract: docs/plans/workspace-management/project-settings-screen/slice.md clauses 48 to 50; each test names the clauses it checks at the start of its title.
// The dialog's read-only Depends on list and its hint follow docs/plans/derived-component-dependencies/slice.md clause 29.
// The approved mockup is scripts/review-demo/mockups/workspace-management/mockup.html, scene 6.
// A repository's components are added, edited, and removed in a small dialog whose Done checks them, and Save writes them with the repository's other changes.

await isolateGit();

const NAME_HINT = "Short and unique in this repository. Agents name it in plans, as api/<name>.";
const DEPENDENCIES_HINT = "Prism works these out from manifests, code references, and recorded runtime calls each time it picks the tests to run.";

async function editor(context) {
  const opened = await settingsPage(context);
  const api = await opened.openSection("api");
  const dialog = opened.page.getByRole("dialog", { name: "Edit component" });
  return { ...opened, api, dialog };
}

test("clause 48: Add component and each row's Edit open the dialog with its fields and hints, and only an edited component offers Remove", { skip, timeout: 120000 }, async (context) => {
  const { api, dialog } = await editor(context);
  await api.getByRole("button", { name: "Add component", exact: true }).click();
  await dialog.waitFor();
  const shown = await text(dialog);
  assert.match(shown, /api/, "the dialog names the repository");
  assert.match(shown, escaped(NAME_HINT));
  assert.doesNotMatch(shown, /Uses/, "the dialog has no Uses field");
  for (const label of ["Name", "Folder"]) assert.equal(await dialog.getByRole("textbox", { name: label, exact: true }).count(), 1, label);
  assert.equal(await dialog.locator("prism-chip-list").count(), 0, "the dialog edits no dependencies");
  assert.equal(await dialog.getByRole("button", { name: "Remove component", exact: true }).count(), 0);
  await dialog.getByText("Prism works out its dependencies once it is saved.", { exact: true }).waitFor();
  assert.doesNotMatch(await text(dialog), escaped(DEPENDENCIES_HINT), "a new component has no dependencies to explain yet");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await api.getByRole("button", { name: /^Edit/ }).first().click();
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("textbox", { name: "Name", exact: true }).inputValue(), "server");
  assert.equal(await dialog.getByRole("textbox", { name: "Folder", exact: true }).inputValue(), "packages/server");
  assert.equal(await dialog.locator("prism-chip").count(), 0, "the dialog takes no dependencies");
  await dialog.getByRole("list", { name: "Depends on", exact: true }).waitFor();
  assert.match(await text(dialog), escaped(DEPENDENCIES_HINT));
  await dialog.getByText("Prism found no dependencies.", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Remove component", exact: true }).count(), 1);
});

test("clause 49: Done checks the edit, marks another component's same folder with its message and stays open, and a passing edit becomes one change that Save writes", { skip, timeout: 120000 }, async (context) => {
  const { api, dialog, window, note, remotes } = await editor(context);
  await api.getByRole("button", { name: "Add component", exact: true }).click();
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("inner");
  const folder = dialog.getByRole("textbox", { name: "Folder", exact: true });
  await folder.fill("packages/server");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await settled(() => folder.getAttribute("aria-invalid"), (value) => value === "true");
  assert.match(await text(dialog), /same folder packages\/server/, "the refusal's message shows beside the folder");
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await dialog.getByRole("button", { name: "Done", exact: true }).isDisabled(), true);
  await folder.fill("db");
  await settled(() => dialog.getByRole("button", { name: "Done", exact: true }).isDisabled(), (value) => value === false);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.match(await text(api), /inner db/);
  assert.equal(await note(), "1 unsaved change");
  await window().getByRole("button", { name: "Save", exact: true }).click();
  assert.equal(await settled(() => note(), (value) => value === "All changes saved", { timeout: 60000 }), "All changes saved");
  assert.match(git(remotes.api, "show", "main:.prism/workflow.yaml"), /inner:\n\s+folder: db/);
});

test("clauses 49, 50: Remove component and an edited name show in the rows while unsaved, and Cancel or Escape change nothing", { skip, timeout: 120000 }, async (context) => {
  const { page, api, dialog, note } = await editor(context);
  await api.getByRole("button", { name: /^Edit/ }).first().click();
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Folder", exact: true }).fill("packages/elsewhere");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.match(await text(api), /server packages\/server/, "Escape keeps the component as it was");
  assert.doesNotMatch(await text(api), /· uses/, "the rows show no dependencies");
  assert.equal(await note(), "No unsaved changes");
  await api.getByRole("button", { name: /^Edit/ }).first().click();
  await dialog.waitFor();
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("core");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.match(await text(api), /core packages\/server/, "the row shows the edit while it is unsaved");
  await api.getByRole("button", { name: /^Edit/ }).nth(1).click();
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Remove component", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.doesNotMatch(await text(api), /signing packages\/signing/);
  assert.equal(await note(), "1 unsaved change", "every component edit is one change of components");
});
