import assert from "node:assert/strict";
import test from "node:test";
import { escapes, skip } from "./fixtures/kit-browser.mjs";
import { settled } from "./fixtures/wait.mjs";
import { git, isolateGit } from "./fixtures/workspace-view.mjs";
import { API_CONFIG, teammatePush } from "./fixtures/workspace-settings.mjs";
import { READ_ONLY, escaped, settingsPage, text } from "./fixtures/settings-window.mjs";

// Requirements: docs/requirements/project-settings.md §13, §20, §22, §24, §25, §26, §32.
// Contract: docs/plans/workspace-management/project-settings-screen/slice.md clauses 30 to 47; each test names the clauses it checks at the start of its title.
// The approved mockup is scripts/review-demo/mockups/workspace-management/mockup.html.
// The gear beside each workspace in the context selector opens that workspace's settings window, whose every field explains itself
// and whose one Save writes the store and commits and pushes each repository's settings through Prism's own clone.

await isolateGit();

const PROJECT_LEAD = "Shared with everyone in this workspace. Agents read these when they plan and commit.";
const REPOSITORIES_LEAD = "The code this workspace works on. Agents plan and change code in these repositories.";
const fitsWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("clause 30: Settings lists only its You, This computer, and Prism groups, and no record store section", { skip, timeout: 120000 }, async (context) => {
  const { page } = await settingsPage(context);
  await page.locator("#statusbar").getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.waitFor();
  const items = await dialog.getByRole("treeitem").allInnerTexts();
  assert.deepEqual(items.map((item) => item.trim()), ["Appearance", "Layout", "Personal", "Prism's own runs", "Coding agents", "Harnesses", "About Prism"]);
  const shown = await text(dialog);
  for (const group of ["You", "This computer", "Prism"]) assert.match(shown, escaped(group));
  assert.doesNotMatch(shown, /Record store/);
});

test("clause 31: each workspace item carries its settings gear, which opens the window without leaving the page, and the arrow keys reach it", { skip, timeout: 120000 }, async (context) => {
  const { page, openSelector, window } = await settingsPage(context);
  const address = page.url();
  await openSelector();
  const menu = page.locator("#project-menu");
  const gear = menu.getByRole("button", { name: "Settings of store", exact: true });
  assert.equal(await gear.isVisible(), true, "the gear shows without hovering");
  const item = menu.getByRole("menuitemradio", { name: /^store/ });
  await item.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await gear.evaluate((button) => button.matches(":focus-within") || button === document.activeElement), true);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await item.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await window().waitFor();
  assert.equal(await settled(() => menu.evaluate((element) => element.isOpen), false), false, "the menu closes");
  assert.equal(page.url(), address, "the page stays where it was");
  assert.deepEqual(page.errors, []);
});

test("clauses 32, 33: the window is named Workspace settings, reads that workspace's base, and lists its sections and repositories", { skip, timeout: 120000 }, async (context) => {
  const { page, base, openWindow, window } = await settingsPage(context);
  const route = new URL(`${base}/api/project-settings`).pathname;
  const reads = [];
  page.on("request", (request) => { if (request.url().includes("/api/project-settings")) reads.push(new URL(request.url()).pathname); });
  await openWindow();
  assert.match(await text(window()), /Workspace settings/);
  assert.match(await text(window()), /store/, "the header names the workspace");
  assert.deepEqual((await window().getByRole("tree", { name: "Sections", exact: true }).getByRole("treeitem").allInnerTexts()).map((item) => item.trim()), ["Project", "Repositories"]);
  assert.deepEqual((await window().getByRole("tree", { name: "Repositories", exact: true }).getByRole("treeitem").allInnerTexts()).map((item) => item.trim()), ["api", "web"]);
  assert.ok(reads.length > 0 && reads.every((read) => read === route), `the window reads its workspace's base: ${reads.join(", ")}`);
});

test("clause 34: the Project section shows the name, the address, and the project-wide settings with their labels, descriptions, and controls", { skip, timeout: 120000 }, async (context) => {
  const { page, store, openSection } = await settingsPage(context);
  const project = await openSection("Project");
  const shown = await text(project);
  for (const line of [PROJECT_LEAD, "How this workspace is named in the context selector and on every page.", "The repository where Prism keeps this workspace's plans and records. Paste it into Add workspace on another computer to connect it."]) assert.match(shown, escaped(line));
  const order = ["Product", "Issues", "Commits", "Rules for agents"].map((group) => shown.indexOf(group));
  assert.ok(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1])), `the groups in order: ${order}`);
  for (const description of ["The name agents use for what you are building, in plans and in documentation.", "Labels agents put on the issues they file. Press Enter to add one.", "Rules every agent must keep, one per line. They apply to every repository of the workspace."]) assert.match(shown, escaped(description));
  const address = project.getByRole("textbox", { name: "Workspace address", exact: true });
  assert.equal(await address.inputValue(), store.url);
  assert.equal(await address.isEditable(), false);
  assert.equal(await project.getByRole("button", { name: "Copy", exact: true }).count(), 1);
  await project.getByRole("combobox", { name: "Issue tracker" }).click();
  assert.deepEqual((await page.getByRole("option").allInnerTexts()).map((option) => option.trim()), ["GitHub Issues", "GitLab Issues", "Jira", "Linear", "Other"]);
  await page.keyboard.press("Escape");
  assert.equal(await project.getByRole("textbox", { name: "Project address", exact: true }).count(), 1);
  for (const list of ["Issue labels", "Commit scopes"]) assert.equal(await project.locator(`prism-chip-list[label="${list}"]`).count(), 1, `${list} is a chip list`);
  const statistics = project.getByRole("radiogroup", { name: "Run statistics" });
  assert.deepEqual((await statistics.getByRole("radio").allInnerTexts()).map((option) => option.trim()), ["On", "Off"]);
});

test("clauses 35, 36: the Repositories section lists each repository, and a repository's section shows its components, languages, and check", { skip, timeout: 120000 }, async (context) => {
  const { openSection, region } = await settingsPage(context);
  const repositories = await openSection("Repositories");
  const shown = await text(repositories);
  assert.match(shown, escaped(REPOSITORIES_LEAD));
  assert.match(shown, /api github\.com\/acme\/api · main · 2 components/);
  assert.match(shown, /web github\.com\/acme\/web · main · 0 components/);
  await repositories.getByRole("button", { name: "Settings", exact: true }).first().click();
  await region("api").waitFor();
  const api = await text(region("api"));
  assert.match(api, escaped("Saved in this repository and committed to main, so every branch made from main gets it."));
  assert.match(api, /server packages\/server/);
  assert.doesNotMatch(api, /· uses/, "the rows show no dependencies");
  assert.match(api, /signing packages\/signing/);
  assert.match(api, escaped("The parts of this repository that agents plan and test on their own, such as a service or a package. A repository with none is one component."));
  assert.deepEqual((await region("api").locator("prism-chip").allInnerTexts()).map((chip) => chip.trim()), ["TypeScript", "SQL"]);
  assert.match(await region("api").getByRole("textbox", { name: "How to check a change" }).inputValue(), /Run the exporter against the fixtures\./);
  assert.doesNotMatch(api, /store\.git|Plans folder|Record store|Test command/);
});

test("clause 35: a workspace without repositories shows the empty state", { skip, timeout: 120000 }, async (context) => {
  const { openSection, window } = await settingsPage(context, { repositories: [] });
  const repositories = await openSection("Repositories");
  assert.match(await text(repositories), /No repositories yet/);
  assert.equal(await window().getByRole("tree", { name: "Repositories", exact: true }).count(), 0);
});

test("clauses 37, 38, 40: a Markdown repository's fields wait for Update format, which counts as a change and Save converts", { skip, timeout: 120000 }, async (context) => {
  const { openSection, window, note, remoteFile } = await settingsPage(context);
  const web = await openSection("web");
  assert.match(await text(web), /These settings use an older format/);
  assert.match(await text(web), escaped("Update them to change them here. Shared settings move to Project, and Save commits the new file to main."));
  assert.equal(await web.getByRole("textbox", { name: "How to check a change" }).isDisabled(), true);
  assert.equal(await note(), "No unsaved changes");
  assert.equal(await window().getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
  assert.equal(await window().getByRole("button", { name: "Close", exact: true }).count() >= 1, true);
  await web.getByRole("button", { name: "Update format", exact: true }).click();
  assert.equal(await settled(() => note(), (value) => value === "1 unsaved change"), "1 unsaved change");
  await window().getByRole("button", { name: "Save", exact: true }).click();
  assert.equal(await settled(() => note(), (value) => value === "All changes saved", { timeout: 60000 }), "All changes saved");
  assert.match(remoteFile("web"), /^repository: web$/m, "Save committed the converted file");
  assert.equal(await window().isVisible(), true, "the window stays open");
});

test("clauses 38, 39, 40: the footer counts changes, a bad value is marked on blur and blocks Save, and Save reports what it saved", { skip, timeout: 120000 }, async (context) => {
  const { page, openSection, window, note, settings, remotes } = await settingsPage(context);
  const project = await openSection("Project");
  await project.getByRole("textbox", { name: "Workspace name", exact: true }).fill("Exports");
  assert.equal(await settled(() => note(), (value) => value.startsWith("1 unsaved change")), "1 unsaved change");
  assert.equal(await window().getByRole("button", { name: "Cancel", exact: true }).count(), 1);
  await project.getByRole("combobox", { name: "Issue tracker" }).click();
  await page.getByRole("option", { name: "GitHub Issues", exact: true }).click();
  const address = project.getByRole("textbox", { name: "Project address", exact: true });
  await address.fill("https://github.com/acme");
  await address.blur();
  await settled(() => address.getAttribute("aria-invalid"), (value) => value === "true");
  assert.equal(await window().getByRole("button", { name: "Save", exact: true }).isDisabled(), true, "Save waits until the value passes");
  assert.equal(await project.getByRole("textbox", { name: "Workspace name", exact: true }).inputValue(), "Exports", "the other fields stay as they are");
  await address.fill("https://github.com/acme/exports/issues");
  await address.blur();
  await settled(() => address.getAttribute("aria-invalid"), (value) => value !== "true");
  assert.equal(await note(), "3 unsaved changes");
  const api = await openSection("api");
  await api.getByRole("textbox", { name: "How to check a change" }).fill("Run the exporter twice.");
  assert.equal(await note(), "4 unsaved changes");
  await window().getByRole("button", { name: "Save", exact: true }).click();
  assert.equal(await settled(() => note(), (value) => value === "All changes saved", { timeout: 60000 }), "All changes saved");
  const after = await settings();
  assert.equal(after.workspace.name, "Exports");
  assert.equal(after.project.settings.find((setting) => setting.key === "project.tracker.kind").value, "github");
  assert.match(git(remotes.api, "show", "main:.prism/workflow.yaml"), /Run the exporter twice\./);
  assert.equal(await window().getByRole("button", { name: "Save", exact: true }).isDisabled(), true, "saved values are the window's new read values");
});

test("clause 41: a repository changed since the window opened shows what is saved now and keeps the person's value", { skip, timeout: 120000 }, async (context) => {
  const { where, remotes, openSection, window, note } = await settingsPage(context);
  const api = await openSection("api");
  await teammatePush(where, remotes.api, { ".prism/workflow.yaml": API_CONFIG.replace("Run the exporter against the fixtures.", "Run the exporter twice.") });
  await api.getByRole("textbox", { name: "How to check a change" }).fill("Mine.");
  await window().getByRole("button", { name: "Save", exact: true }).click();
  await settled(() => text(api), (value) => value.includes("api's settings changed since this window opened"), { timeout: 60000 });
  assert.match(await text(api), /Saved now: Run the exporter twice\./);
  assert.equal(await api.getByRole("textbox", { name: "How to check a change" }).inputValue(), "Mine.");
  assert.match(await note(), /api not saved yet/);
  await window().getByRole("button", { name: "Save", exact: true }).click();
  assert.equal(await settled(() => note(), (value) => value === "All changes saved", { timeout: 60000 }), "All changes saved", "saving again sends the current revision");
  assert.match(git(remotes.api, "show", "main:.prism/workflow.yaml"), /Mine\./);
});

test("clauses 42, 43: a refused push keeps the change, shows Git's message, and goes to a new branch with its pull request", { skip, timeout: 120000 }, async (context) => {
  const { remotes, protect, openSection, window, page } = await settingsPage(context);
  await protect("api");
  const api = await openSection("api");
  await api.getByRole("textbox", { name: "How to check a change" }).fill("Checked by a reviewer.");
  await window().getByRole("button", { name: "Save", exact: true }).click();
  await settled(() => text(api), (value) => value.includes("main did not accept the change"), { timeout: 60000 });
  assert.match(await text(api), escaped("Your change to api is kept but not saved yet. Prism can put it on its own branch, and you open a pull request from there."));
  await api.getByRole("button", { name: "Show Git's message", exact: true }).click();
  assert.match(await text(window()), /GH006: Protected branch update failed/);
  await api.getByRole("button", { name: "Push to a new branch", exact: true }).click();
  await settled(() => text(api), (value) => value.includes("Pushed to prism/settings-api"), { timeout: 60000 });
  assert.match(await text(api), escaped("Open the pull request and merge it to make the change take effect on main."));
  assert.match(git(remotes.api, "show", "prism/settings-api:.prism/workflow.yaml"), /Checked by a reviewer\./);
  await page.context().route("https://github.com/**", (request) => request.fulfill({ contentType: "text/html", body: "<title>Pull request</title>" }));
  const popup = page.waitForEvent("popup");
  await api.getByRole("button", { name: "Open pull request", exact: true }).click();
  assert.equal((await popup).url(), "https://github.com/acme/api/pull/new/prism/settings-api");
  assert.equal(await window().getByRole("button", { name: "Save", exact: true }).isDisabled(), true, "the repository holds no unsaved change");
});

test("clause 45: closing with changes asks first, Keep editing keeps every change, and Discard closes", { skip, timeout: 120000 }, async (context) => {
  const { openSection, openWindow, window, page } = await settingsPage(context);
  const project = await openSection("Project");
  await project.getByRole("textbox", { name: "Workspace name", exact: true }).fill("Exports");
  const labels = project.getByRole("textbox", { name: "Issue labels" });
  await labels.fill("type:bug");
  await labels.press("Enter");
  await window().getByRole("button", { name: "Cancel", exact: true }).click();
  const ask = page.getByRole("alertdialog", { name: "Discard 2 unsaved changes?" });
  await ask.waitFor();
  assert.match(await text(ask), /The workspace name and the issue labels go back to their saved values\./);
  assert.equal(await ask.getByRole("button", { name: "Keep editing", exact: true }).evaluate((button) => button === document.activeElement || button.matches(":focus-within")), true);
  await page.keyboard.press("Escape");
  await ask.waitFor({ state: "hidden" });
  assert.equal(await project.getByRole("textbox", { name: "Workspace name", exact: true }).inputValue(), "Exports");
  await page.keyboard.press("Escape");
  await ask.waitFor();
  await ask.getByRole("button", { name: "Keep editing", exact: true }).click();
  await window().getByRole("button", { name: "Cancel", exact: true }).click();
  await ask.getByRole("button", { name: "Discard", exact: true }).click();
  await window().waitFor({ state: "hidden" });
  await openWindow();
  assert.notEqual(await window().getByRole("textbox", { name: "Workspace name", exact: true }).inputValue(), "Exports", "discarded changes are gone");
});

test("clause 46: a tab without a write session shows every value disabled with the read-only notice, and names no coding agent's host", { skip, timeout: 120000 }, async (context) => {
  const { openSection, window } = await settingsPage(context, { writable: false });
  const project = await openSection("Project");
  assert.equal(await project.getByRole("textbox", { name: "Workspace name", exact: true }).isDisabled(), true);
  assert.match(await text(window()), escaped(READ_ONLY));
  const api = await openSection("api");
  const check = api.getByRole("textbox", { name: "How to check a change" });
  assert.match(await check.inputValue(), /Run the exporter/);
  assert.equal(await check.isDisabled(), true);
  assert.doesNotMatch(await text(window()), /Claude|Codex/);
});

test("clause 47: Settings and the window stay inside the page at each width and theme, and a phone shows the sections and then one section", { skip, timeout: 600000 }, async (context) => {
  for (const width of [390, 820, 1440]) {
    for (const colorScheme of ["light", "dark"]) {
      const { page, openWindow, openSection, window: dialog } = await settingsPage(context, { width, colorScheme });
      await openWindow();
      for (const item of ["Project", "Repositories", "api"]) {
        const section = await openSection(item);
        if (width === 390) {
          assert.equal(await dialog().getByRole("tree", { name: "Sections", exact: true }).isVisible(), false, "a phone shows one section alone");
          assert.equal(await dialog().getByRole("button", { name: "All sections", exact: true }).isVisible(), true);
        }
        assert.equal(await section.isVisible(), true);
        assert.deepEqual(await escapes(page, "prism-dialog"), [], `${item} at ${width} ${colorScheme}`);
        assert.equal(await fitsWidth(page), true, `no sideways scroll at ${width}`);
      }
      await page.keyboard.press("Escape");
      await page.locator("#statusbar").getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("dialog", { name: "Settings" }).waitFor();
      assert.deepEqual(await escapes(page, "prism-dialog"), [], `Settings at ${width} ${colorScheme}`);
      assert.equal(await fitsWidth(page), true, `no sideways scroll in Settings at ${width}`);
      assert.deepEqual(page.errors, []);
      await page.close();
    }
  }
});
