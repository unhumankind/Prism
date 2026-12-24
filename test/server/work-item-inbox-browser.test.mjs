import assert from "node:assert/strict";
import test from "node:test";
import { launch, openPage, skip, useAppDirectory, demoProject, writableReviewUrl, waitForView } from "./fixtures/kit-browser.mjs";
import { editJson, eventually, open, placesDemo } from "./fixtures/places-browser.mjs";

// Browser tests for the work-item-scoped Inbox tab on Initiative and Slice pages.

const INITIATIVE = "initiative:retry-hardening";
const EMPTY_INITIATIVE = "initiative:search-indexing";
const PARENT_SLICE = "slice:retry-hardening/retry-hardening";
const LEAF_SLICE = "slice:retry-hardening/timeout-retries";

const tabNames = async (tabs) => (await tabs.getByRole("tab").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());

test("valid initiative page keeps Slices default, puts Inbox first with badge, isolates items, supports Slice grouping and Answered & closed", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, INITIATIVE);
  const artifact = page.locator("#artifact");
  const tabs = artifact.getByRole("tablist", { name: "Initiative" });

  const names = await eventually(() => tabNames(tabs), ["Inbox 2", "Slices 4", "Design", "Views 1", "Runs"]);
  assert.deepEqual(names, ["Inbox 2", "Slices 4", "Design", "Views 1", "Runs"]);
  assert.equal(await tabs.getByRole("tab", { name: /^Slices/ }).getAttribute("aria-selected"), "true", "Slices remains default selected tab");

  await tabs.getByRole("tab", { name: /^Inbox/ }).click();
  const pane = artifact.getByRole("tabpanel", { name: "Inbox" });
  await pane.locator(".attention-inbox.is-embedded").waitFor();
  const inboxText = await pane.innerText();
  assert.match(inboxText, /Review the design and the total-deadline ADR/);
  assert.match(inboxText, /finding F2/);
  assert.equal(inboxText.includes("Should a report download require a fresh login"), false, "sibling initiative gate is excluded");

  // Group by menu offers Slice and omits Work.
  await pane.locator("[data-attention-group]").click();
  const menuText = await page.getByRole("menu").innerText().catch(async () => pane.locator("[data-attention-group]").innerText());
  assert.match(menuText, /\bSlice\b/, "embedded initiative inbox offers Slice grouping");
  assert.equal(/\bWork\b/.test(menuText), false, "embedded initiative inbox omits Work grouping");
  await page.keyboard.press("Escape");

  // Switch to Answered & closed inside the Inbox tab.
  const viewSwitch = pane.getByRole("radiogroup", { name: "Inbox view" });
  await viewSwitch.getByRole("radio", { name: /Answered & closed/ }).click();
  await pane.locator(".attention-inbox.is-embedded").waitFor();
  const answeredText = await pane.innerText();
  assert.match(answeredText, /Answered in the last 7 days|Nothing answered this week|Earlier closed|Shipped/);
  assert.deepEqual(page.errors, []);
});

test("answering a gate inline in the initiative Inbox tab updates the card and decrements the badge", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const root = await demoProject(context);
  const url = await writableReviewUrl(context, root, INITIATIVE);
  const browser = await launch(context);
  const page = await openPage(browser, url, { viewport: { width: 1440, height: 900 } });
  await waitForView(page);

  const artifact = page.locator("#artifact");
  const tabs = artifact.getByRole("tablist", { name: "Initiative" });
  await eventually(() => tabNames(tabs), ["Inbox 2", "Slices 4", "Design", "Views 1", "Runs"]);

  await tabs.getByRole("tab", { name: /^Inbox/ }).click();
  const pane = artifact.getByRole("tabpanel", { name: "Inbox" });
  await pane.locator(".attention-inbox.is-embedded").waitFor();

  // Pick the visual-review gate (Approve / Request changes).
  await pane.locator("prism-inbox-item").filter({ hasText: "Review the design and the total-deadline ADR" }).click();
  const sheet = pane.locator(".attention-sheet:not([hidden])");
  await sheet.getByRole("radio", { name: "Approve" }).click();
  await sheet.getByRole("button", { name: "Approve", exact: true }).click();

  await pane.getByText("Answer sent").waitFor();
  const badgeAfter = await eventually(async () => (await tabs.getByRole("tab", { name: /^Inbox/ }).innerText()).replace(/\s+/g, " ").trim(), "Inbox 1");
  assert.equal(badgeAfter, "Inbox 1", "answering decrements the Inbox tab badge");
  assert.deepEqual(page.errors, []);
});

test("multi-person initiative Inbox shows Mine/Everyone switch and reassigning For updates Mine visibility and badge", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const root = await demoProject(context);
  // Seed one gate explicitly addressed to a teammate so Mine/Everyone appears.
  const { updateCoordinationState, readCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const current = await readCoordinationState({ projectRoot: root, initiative: "retry-hardening" });
  await updateCoordinationState({
    projectRoot: root,
    initiative: "retry-hardening",
    expectedRevision: current.revision,
    changes: {
      gateOperations: [{
        op: "ask",
        kind: "decision",
        question: "Teammate-only retry question?",
        context: "Addressed to Alex.",
        options: [{ id: "yes", label: "Yes", consequence: "Yes happens." }, { id: "no", label: "No", consequence: "No happens." }],
        recommended: { option: "yes", reason: "Yes." },
        artifacts: [],
        addressedTo: "Alex <alex@example.com>"
      }]
    }
  });

  const url = await writableReviewUrl(context, root, INITIATIVE);
  const browser = await launch(context);
  const page = await openPage(browser, url, { viewport: { width: 1440, height: 900 } });
  await waitForView(page);

  const artifact = page.locator("#artifact");
  const tabs = artifact.getByRole("tablist", { name: "Initiative" });
  // Only the 2 gates addressed to viewer/anyone count in the badge; Alex's gate does not.
  assert.equal(await eventually(async () => (await tabs.getByRole("tab", { name: /^Inbox/ }).innerText()).replace(/\s+/g, " ").trim(), "Inbox 2"), "Inbox 2");

  await tabs.getByRole("tab", { name: /^Inbox/ }).click();
  const pane = artifact.getByRole("tabpanel", { name: "Inbox" });
  await pane.locator(".attention-inbox.is-embedded").waitFor();

  const audience = pane.getByRole("radiogroup", { name: "Show items for" });
  await audience.waitFor();
  assert.equal((await pane.innerText()).includes("Teammate-only retry question?"), false, "Mine hides teammate-addressed gate");

  await audience.getByRole("radio", { name: /Everyone/ }).click();
  await pane.locator("prism-inbox-item").filter({ hasText: "Teammate-only retry question?" }).waitFor();

  // Pick one of viewer's gates and reassign For to Alex.
  await pane.locator("prism-inbox-item").filter({ hasText: "finding F2" }).click();
  const sheet = pane.locator(".attention-sheet:not([hidden])");
  const forPicker = sheet.locator("[data-gate-address]");
  await forPicker.waitFor();
  await forPicker.locator("prism-button").click();
  await page.locator("prism-menu[open]").waitFor();
  await page.locator("prism-menu[open] prism-menu-item").filter({ hasText: "Alex" }).click();
  const afterBadge = await eventually(async () => (await tabs.getByRole("tab", { name: /^Inbox/ }).innerText()).replace(/\s+/g, " ").trim(), "Inbox 1");
  assert.equal(afterBadge, "Inbox 1", "reassigning to Alex decrements viewer's badge");
  assert.deepEqual(page.errors, []);
});

test("emerging initiative without initiative.json shows Inbox and Overview defaulting to Overview, and supports answering inline", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const root = await demoProject(context);
  const { updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  await updateCoordinationState({
    projectRoot: root,
    initiative: "search-indexing",
    expectedRevision: null,
    changes: {
      gateOperations: [{
        op: "ask",
        kind: "decision",
        question: "Use prefix search first?",
        context: "Shaping question for envisioned initiative.",
        options: [{ id: "yes", label: "Yes", consequence: "Prefix search ships first." }, { id: "no", label: "No", consequence: "Wait for full-text search." }],
        recommended: { option: "yes", reason: "Faster to ship." },
        artifacts: []
      }]
    }
  });

  const url = await writableReviewUrl(context, root, EMPTY_INITIATIVE);
  const browser = await launch(context);
  const page = await openPage(browser, url, { viewport: { width: 1440, height: 900 } });
  await waitForView(page);

  const artifact = page.locator("#artifact");
  const tabs = artifact.getByRole("tablist", { name: "Initiative" });
  const names = await eventually(() => tabNames(tabs), ["Inbox 1", "Overview"]);
  assert.deepEqual(names, ["Inbox 1", "Overview"]);
  assert.equal(await tabs.getByRole("tab", { name: /^Overview/ }).getAttribute("aria-selected"), "true", "Overview is default on pre-record initiative");

  await tabs.getByRole("tab", { name: /^Inbox/ }).click();
  const pane = artifact.getByRole("tabpanel", { name: "Inbox" });
  await pane.locator(".attention-inbox.is-embedded").waitFor();
  assert.match(await pane.innerText(), /Use prefix search first\?/);

  const sheet = pane.locator(".attention-sheet:not([hidden])");
  await sheet.getByRole("radio", { name: "Yes" }).click();
  await sheet.getByRole("button", { name: /^Send/ }).click();
  await pane.getByText("Answer sent").waitFor();
  const badgeHidden = await eventually(async () => await tabs.getByRole("tab", { name: /^Inbox/ }).locator("[data-work-inbox-count]").isHidden(), true);
  assert.equal(badgeHidden, true, "badge hides after answering the only open gate");
  assert.deepEqual(page.errors, []);
});

test("slice pages put Inbox first while keeping Design default; parent includes descendants and Slice grouping while leaf excludes siblings", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);

  const leaf = await open(browser, base, LEAF_SLICE);
  const leafArtifact = leaf.locator("#artifact");
  const leafTabs = leafArtifact.getByRole("tablist", { name: "Slice" });
  assert.equal(await leafTabs.getByRole("tab").first().innerText().then((t) => t.replace(/\s+/g, " ").trim().startsWith("Inbox")), true);
  assert.equal(await leafTabs.getByRole("tab", { name: /^Design/ }).getAttribute("aria-selected"), "true", "Design remains default selected tab on slice page");

  await leafTabs.getByRole("tab", { name: /^Inbox/ }).click();
  const leafPane = leafArtifact.getByRole("tabpanel", { name: "Inbox" });
  await leafPane.locator(".attention-inbox.is-embedded").waitFor();
  const leafText = await leafPane.innerText();
  assert.match(leafText, /Review the design and the total-deadline ADR/);
  assert.equal(leafText.includes("finding F2"), false, "leaf slice excludes sibling slice gate");

  await leafPane.locator("[data-attention-group]").click();
  const leafMenu = await leaf.getByRole("menu").innerText().catch(async () => leafPane.locator("[data-attention-group]").innerText());
  assert.equal(/\bSlice\b/.test(leafMenu), false, "leaf slice omits Slice grouping");
  await leaf.keyboard.press("Escape");

  const parent = await open(browser, base, PARENT_SLICE);
  const parentArtifact = parent.locator("#artifact");
  const parentTabs = parentArtifact.getByRole("tablist", { name: "Slice" });
  const parentBadge = await eventually(async () => (await parentTabs.getByRole("tab", { name: /^Inbox/ }).innerText()).replace(/\s+/g, " ").trim(), "Inbox 2");
  assert.equal(parentBadge, "Inbox 2", "parent slice badge counts descendant gates");

  await parentTabs.getByRole("tab", { name: /^Inbox/ }).click();
  const parentPane = parentArtifact.getByRole("tabpanel", { name: "Inbox" });
  await parentPane.locator(".attention-inbox.is-embedded").waitFor();
  const parentText = await parentPane.innerText();
  assert.match(parentText, /Review the design and the total-deadline ADR/);
  assert.match(parentText, /finding F2/);

  await parentPane.locator("[data-attention-group]").click();
  const parentMenu = await parent.getByRole("menu").innerText().catch(async () => parentPane.locator("[data-attention-group]").innerText());
  assert.match(parentMenu, /\bSlice\b/, "parent slice offers Slice grouping");
  await parent.keyboard.press("Escape");
  assert.deepEqual(parent.errors, []);
});

test("empty work item hides Inbox badge and shows empty state", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, EMPTY_INITIATIVE);
  const artifact = page.locator("#artifact");
  const tabs = artifact.getByRole("tablist", { name: "Initiative" });
  assert.deepEqual(await eventually(() => tabNames(tabs), ["Inbox", "Overview"]), ["Inbox", "Overview"]);
  await tabs.getByRole("tab", { name: /^Inbox/ }).click();
  const pane = artifact.getByRole("tabpanel", { name: "Inbox" });
  await pane.getByText("Nothing here yet").waitFor();
  assert.equal(await tabs.getByRole("tab", { name: /^Inbox/ }).locator("[data-work-inbox-count]").isHidden(), true);
  assert.deepEqual(page.errors, []);
});

test("embedded Inbox stays scrollable and responsive across desktop/phone and light/dark themes, with working All items back button on phone", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  for (const colorScheme of ["light", "dark"]) {
    const page = await open(browser, base, INITIATIVE, { width: 1440, height: 900, colorScheme });
    const artifact = page.locator("#artifact");
    await artifact.getByRole("tab", { name: /^Inbox/ }).click();
    const inbox = artifact.locator(".attention-inbox.is-embedded");
    await inbox.waitFor();

    const workspaceOverflow = await page.locator("#workspace").evaluate((el) => getComputedStyle(el).overflowY);
    assert.notEqual(workspaceOverflow, "hidden", `initiative workspace stays scrollable in ${colorScheme} theme`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no horizontal overflow at desktop ${colorScheme}`);

    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no horizontal overflow at phone ${colorScheme}`);

    // Phone pane toggle: pick item -> detail view, All items -> list view.
    await inbox.evaluate((el) => { el.setAttribute("data-pane", "list"); });
    await inbox.locator("prism-inbox-item").first().click();
    assert.equal(await inbox.getAttribute("data-pane"), "detail", "selecting item on phone switches to detail pane");
    await inbox.locator("[data-attention-back]").click();
    assert.equal(await inbox.getAttribute("data-pane"), "list", "All items button returns to list pane on phone");
    assert.deepEqual(page.errors, []);
  }
});
