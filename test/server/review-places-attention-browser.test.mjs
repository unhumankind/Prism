import assert from "node:assert/strict";
import test from "node:test";
import { skip } from "./fixtures/kit-browser.mjs";
import { settled } from "./fixtures/wait.mjs";
import { prepareAttention } from "./fixtures/places-attention.mjs";
import { choosePlace, comparePlaces, editJson, groupHeadings, item, itemNames, open, placesDemo, settledOn, shownRef, sidebar } from "./fixtures/places-browser.mjs";

// The Attention place on the real review page over the demo, changed so every kind has items and five initiatives have items.

const crumbs = (page) => page.locator("#page-bar").getByRole("navigation").first().getByRole("link").allInnerTexts().then((texts) => texts.map((text) => text.trim()));

test("clauses 36, 38: the Attention sidebar lists Everything, each kind with its count, the three initiatives with most items and a row for the rest, and Answered", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context, { prepare: prepareAttention });
  const page = await open(browser, base, "attention");
  await choosePlace(page, "Attention");
  const scope = sidebar(page);
  assert.deepEqual(await groupHeadings(scope), ["By kind", "By work", "Resolved & activity"]);
  const names = await itemNames(scope);
  assert.deepEqual(names.slice(0, 8).map((name) => name.replace(/\s+/g, " ")), [
    "Everything 14", "Questions 2", "Review findings 1", "Failed verifications 1", "Blocked work 4", "Ready to ship 0", "Problems 5", "Format findings 1"
  ]);
  assert.deepEqual(names.slice(8, 12), ["Harden request retries 4", "Alpha search 2", "Beta billing 2", "2 more 3"]);
  assert.deepEqual(names.slice(-2), ["Answered & closed 3", "Activity log"]);
  await item(scope, "2 more").click();
  const expanded = await settled(() => itemNames(scope), (shown) => shown.includes("Show fewer"));
  assert.ok(expanded.includes("Gamma gateway 2") && expanded.includes("Export activity reports 1"), "choosing the row shows the other initiatives");
  assert.ok(expanded.indexOf("Gamma gateway 2") < expanded.indexOf("Export activity reports 1"), "in the same order");
  assert.ok(expanded.indexOf("Gamma gateway 2") > expanded.indexOf("Beta billing 2"), "below the first three");
  assert.equal(expanded.includes("2 more 3"), false, "the toggle no longer stands above the rows it showed");
  assert.equal(expanded.indexOf("Show fewer"), expanded.indexOf("Export activity reports 1") + 1, "it follows the last initiative as Show fewer");
  await item(scope, "Show fewer").click();
  const gathered = ["Harden request retries 4", "Alpha search 2", "Beta billing 2", "2 more 3"];
  assert.deepEqual(await settled(async () => (await itemNames(scope)).slice(8, 12), gathered), gathered, "Show fewer gathers them again");
  assert.deepEqual(page.errors, []);
});

test("Attention scrolls only inside its list and its detail, never as a whole page", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context);
  const page = await open(browser, base, "attention");
  for (const [width, height] of [[1440, 900], [1280, 600], [390, 800]]) {
    await page.setViewportSize({ width, height });
    await page.locator("#artifact .attention-inbox").waitFor();
    const workspace = await page.locator("#workspace").evaluate((element) => ({ fits: element.scrollHeight <= element.clientHeight, overflow: getComputedStyle(element).overflowY }));
    assert.deepEqual(workspace, { fits: true, overflow: "hidden" }, `the workspace does not scroll at ${width} by ${height}`);
  }
});

test("clauses 39, 41: a kind or an initiative opens its own address, shows only its items, names the filter with its count, and offers the way back", { skip, timeout: 90000 }, async (context) => {
  const { base, browser } = await placesDemo(context, { prepare: prepareAttention });
  const page = await open(browser, base, "attention");
  const scope = sidebar(page);
  const href = await item(scope, "Failed verifications").locator(":scope > a").getAttribute("href");
  assert.equal(new URL(href, `${base}/`).searchParams.get("artifact"), "attention:failed");
  await item(scope, "Failed verifications").click();
  await settledOn(page, "attention:failed");
  const view = page.locator("#artifact");
  assert.equal(await view.getByText("Failed verifications · 1 of 14 items", { exact: true }).isVisible(), true, "the filter and its count show above the items");
  assert.equal(await view.getByText("Retry dropped connections failed verification", { exact: true }).isVisible(), true, "the failed run is listed by its slice");
  assert.equal(await view.getByText(/The tests failed, 2 tests failed/).isVisible(), true, "with its reason in words");
  assert.equal(await view.getByText("Choose a bucket size", { exact: false }).count(), 0);
  assert.equal(await view.getByText("Should a report download require a fresh login, or is an active session enough?").count(), 0, "a question is not a failed verification");
  assert.deepEqual(await crumbs(page), ["Attention", "Failed verifications"]);
  await view.getByRole("link", { name: "Retry dropped connections failed verification" }).click();
  await settledOn(page, "slice:retry-hardening/connection-retries");
  await page.goBack();
  await settledOn(page, "attention:failed");
  await item(scope, "Export activity reports").click().catch(async () => {
    await item(scope, "2 more").click();
    await item(scope, "Export activity reports").click();
  });
  await settledOn(page, "attention:work/activity-reports");
  assert.equal(await view.getByText("Export activity reports · 1 of 14 items", { exact: true }).isVisible(), true);
  assert.equal(await view.getByText("Should a report download require a fresh login, or is an active session enough?").isVisible(), true);
  await view.getByRole("link", { name: "Show everything", exact: true }).click();
  await settledOn(page, "attention");
  assert.equal(await shownRef(page), "attention");
  assert.deepEqual(page.errors, []);
});

test("clause 40: Answered & closed lists this week's answered and closed questions, newest first, with the answer or the reason", { skip, timeout: 60000 }, async (context) => {
  const { base, browser } = await placesDemo(context, { prepare: prepareAttention });
  const page = await open(browser, base, "attention");
  await item(sidebar(page), "Answered & closed").click();
  await settledOn(page, "attention:answered");
  const text = await page.locator("#artifact").innerText();
  const order = ["Keep the old socket wrapper?", "Review the first draft of the design."].map((question) => text.indexOf(question));
  assert.ok(order.every((index) => index >= 0), "each closed question from this week is listed");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "newest first");
  assert.equal(text.includes("Review the design and the total-deadline ADR"), false, "an untaken answer stays in Open until picked up");
  assert.equal(text.includes("Review the retry ADR draft."), false, "a question closed 10 days ago is left out");
  await page.locator("prism-inbox-item").filter({ hasText: "Review the first draft of the design." }).click();
  await settled(() => page.locator(".attention-sheet:not([hidden])").innerText(), (shown) => shown.includes("The design changed, so the agent withdrew it."));
  assert.deepEqual(page.errors, []);
});

test("clause 40: with nothing answered this week the page says so", { skip, timeout: 60000 }, async (context) => {
  // The demo's only answered question is the one that allowed its test command, so the project drops it.
  const prepare = (root) => editJson(root, ".prism/initiatives/retry-hardening/state.json", (state) => { state.closed = []; });
  const { base, browser } = await placesDemo(context, { prepare });
  const page = await open(browser, base, "attention:answered");
  assert.equal(await page.locator("#artifact").getByText("No question was answered or closed in the last 7 days.", { exact: true }).isVisible(), true);
});

test("clauses 36, 39, 73: the Attention sidebar and its filtered page match the mockup at three widths, and in their colors in the dark theme", { skip, timeout: 900000 }, async (context) => {
  const result = await comparePlaces(context, { scenes: "attention,attention-filtered", parts: "sidebar,head,trail,geometry,tokens" });
  assert.ok(result.report, `the comparison wrote no report:\n${result.stdout}${result.stderr}`);
  // The Format findings kind and Resolved & activity sidebar section came after the mockup, so allow those intentional differences and nothing else.
  const allowedDiff = (line) => {
    const match = /"By kind" fixed rows (\[.*?\]), app "By kind" rows (\[.*\])$/.exec(line);
    if (match && JSON.stringify([...JSON.parse(match[1]), "Format findings"]) === match[2]) return true;
    return /Answered|Resolved & activity|Activity log/.test(line);
  };
  for (const pair of result.report.pairs) assert.deepEqual(pair.differences.filter((line) => !allowedDiff(line)), [], `${pair.scene} ${pair.width} ${pair.theme}`);
});
