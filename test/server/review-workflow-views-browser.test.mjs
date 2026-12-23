import assert from "node:assert/strict";
import { mkdtemp, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { boundaryFailures, contrastFailures, demoProject, escapes, launch, openPage, reviewUrl, serveProject, skip, stateFileNames, useAppDirectory, waitForView, writeClaim } from "./fixtures/kit-browser.mjs";

// Requirements: docs/requirements/review-app-ui-kit.md §2, §7, §8, §9.
// Contract: docs/plans/review-app-ui-kit/slice.md clauses 21, 22, 38, 66, 67, 69, 77, 79, 80, and 81.
// The workflow views of the real review page run over the demo and edge-case projects in both themes.

const PAGES = ["attention", "roadmap", "initiative:retry-hardening", "slice:retry-hardening/timeout-retries", "slice:retry-hardening/retry-observability", "requirements", "decisions", "glossary"];
const SLICE = "Retry timed-out requests until a total deadline";

// The demo project with a live claim on the gated slice and an expired claim on another, written before its server starts.
async function claimed(context) {
  await useAppDirectory(context);
  const root = await demoProject(context);
  await writeClaim(root, "retry-hardening", "timeout-retries", { label: "Claude on build-2", activity: "implementation", minutesLeft: 41 });
  await writeClaim(root, "retry-hardening", "retry-metrics", { label: "Codex on ci", activity: "implementation", minutesLeft: -4 });
  const { base } = await serveProject(context, root);
  return { base, browser: await launch(context) };
}

const choose = (base, body) => fetch(`${base}/api/preferences`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("clauses 21, 22: text and fields of every workflow view reach WCAG AA in both themes and both densities", { skip, timeout: 300000 }, async (context) => {
  await useAppDirectory(context);
  const { base } = await serveProject(context, await demoProject(context));
  const browser = await launch(context);
  const failures = [];
  for (const theme of ["light", "dark"]) {
    for (const density of ["compact", "comfortable"]) {
      await choose(base, { theme, density });
      for (const ref of PAGES) {
        const page = await openPage(browser, reviewUrl(base, ref));
        await waitForView(page);
        for (const failure of await contrastFailures(page, "#artifact")) failures.push(`${ref} ${theme} ${density}: text ${failure}`);
        for (const failure of await boundaryFailures(page, "#artifact")) failures.push(`${ref} ${theme} ${density}: field ${failure}`);
        await page.context().close();
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("clauses 38, 77: every workflow view with long names stays inside a phone window", { skip, timeout: 300000 }, async (context) => {
  await useAppDirectory(context);
  const { base } = await serveProject(context, await demoProject(context, "seed-stress.mjs"));
  const browser = await launch(context);
  const index = await (await fetch(`${base}/api/index`)).json();
  const refs = [...new Set(["attention", "roadmap", ...index.navigation.index.map((entry) => entry.ref).filter((ref) => /^(initiative|slice):/.test(ref))])].slice(0, 12);
  const failures = [];
  for (const ref of refs) {
    const page = await openPage(browser, reviewUrl(base, ref), { viewport: { width: 360, height: 740 } });
    await waitForView(page);
    for (const failure of await escapes(page, "#artifact")) failures.push(`${ref}: ${failure}`);
    await page.context().close();
  }
  assert.deepEqual(failures, []);
});

test("clause 81: a gate is answered from the keyboard alone", { skip }, async (context) => {
  await useAppDirectory(context);
  // Only a tab the server opened holds a write grant, so the server opens this one and the test records its address.
  if (!process.env.PLUGIN_DATA) process.env.PLUGIN_DATA = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-kit-data-")));
  delete process.env.CLAUDE_PLUGIN_DATA;
  const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
  const opened = [];
  const review = await startReviewServer({ projectRoot: await demoProject(context), openBrowser: async (url) => { opened.push(url); return true; } });
  context.after(() => review.close());
  const base = review.baseUrl.replace(/\/$/, "");
  await review.open(["attention"]);
  const gates = async () => (await (await fetch(`${base}/api/entity?ref=attention`)).json()).data.gateCount;
  const before = await gates();
  assert.ok(before > 0, "the demo has open gates");
  const browser = await launch(context);
  const page = await openPage(browser, opened.at(-1));
  await waitForView(page);
  // The list's Mine and Everyone switch is a radio group too, and shows only where Git names a person, so the question's own choice is found by its element.
  const choice = page.locator("#artifact prism-choice").first();
  await choice.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  let sent = false;
  for (let stop = 0; stop < 12 && !sent; stop += 1) {
    await page.keyboard.press("Tab");
    const name = await page.evaluate(() => {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      return ((element?.getRootNode?.().host ?? element)?.textContent ?? "").trim();
    });
    if (/^Send/.test(name)) {
      await page.keyboard.press("Enter");
      sent = true;
    }
  }
  assert.ok(sent, "the Send button is reachable with Tab");
  let after = before;
  for (let tries = 0; tries < 40 && after >= before; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    after = await gates();
  }
  assert.equal(after, before - 1, "the answer closes the gate");
});

test("clauses 66, 67: the roadmap, the slice page, the gate, and Attention show the slice's claims read-only", { skip, timeout: 120000 }, async (context) => {
  const { base, browser } = await claimed(context);
  const roadmap = await openPage(browser, reviewUrl(base, "roadmap"));
  await waitForView(roadmap);
  const card = roadmap.locator("#artifact").locator("article, li, section, prism-panel").filter({ hasText: "Harden request retries" }).filter({ hasText: "1 working" }).filter({ hasText: "1 claim expired" }).last();
  const cardText = await card.innerText();
  assert.match(cardText, /1 working/, "the initiative card counts its live claims");
  assert.match(cardText, /1 claim expired/, "the initiative card counts its expired claims");
  assert.ok(await card.locator("prism-avatar").count() >= 2, "the card shows the holders' avatars");
  const slice = await openPage(browser, reviewUrl(base, "slice:retry-hardening/timeout-retries"));
  await waitForView(slice);
  const inline = slice.locator('#artifact .slice-head-tags prism-claim[variant="inline"]');
  assert.equal(await inline.count(), 1, "the slice page shows the claim on its tag line");
  assert.match(`${await inline.innerText()} · ${await inline.getAttribute("tip")}`, /Claude on build-2[\s\S]*implementation[\s\S]*min left[\s\S]*Claimed[\s\S]*expires/, "the claim names its holder, activity, and time left, with the exact times as its tooltip");
  const ends = await slice.evaluate(() => {
    const tags = document.querySelector("#artifact .slice-head-tags").getBoundingClientRect();
    const claim = document.querySelector('#artifact .slice-head-tags prism-claim').getBoundingClientRect();
    return Math.abs(claim.right - tags.right) <= 1 && claim.bottom <= document.querySelector("#artifact prism-stepper").getBoundingClientRect().top + 1;
  });
  assert.equal(ends, true, "the claim ends the tag line above the stepper");
  const attention = await openPage(browser, reviewUrl(base, "attention"));
  await waitForView(attention);
  const view = attention.locator("#artifact");
  assert.match(await view.innerText(), /Claude on build-2 is waiting on your answer/, "the gate names whose work resumes");
  assert.equal(await view.locator(".attention-group-watch").count(), 0, "claims no longer clutter the Attention Open inbox");
  const agents = await openPage(browser, reviewUrl(base, "agents:expired"));
  await waitForView(agents);
  assert.match(await agents.locator("#artifact").innerText(), /Codex on ci[\s\S]*expired 4 min ago/i, "the Agents page lists the expired claim");
  for (const page of [roadmap, slice, attention, agents]) {
    const offered = await page.evaluate(() => {
      const deep = (root) => [...root.querySelectorAll("*")].flatMap((node) => node.shadowRoot ? [node, ...deep(node.shadowRoot)] : [node]);
      return deep(document.querySelector("#artifact")).filter((node) => ["button", "link", "menuitem"].includes(node.getAttribute("role")) || ["BUTTON", "A", "PRISM-BUTTON", "PRISM-MENU-ITEM"].includes(node.tagName)).map((node) => { const named = node.getRootNode().host ?? node; return (node.getAttribute("aria-label") ?? named.getAttribute("aria-label") ?? named.textContent ?? "").trim(); }).filter((name) => /^(take|release|renew|remind|follow|claim)\b/i.test(name));
    });
    assert.deepEqual(offered, [], "no view offers a claim action");
  }
});

test("clauses 77, 79: the slice page shows its lifecycle, claim, and sub-tabs, and its side panel opens beside the page or as a bottom sheet", { skip, timeout: 120000 }, async (context) => {
  const { base, browser } = await claimed(context);
  const page = await openPage(browser, reviewUrl(base, "slice:retry-hardening/timeout-retries"), { viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  const view = page.locator("#artifact");
  const stepper = view.getByRole("list", { name: "Lifecycle" });
  assert.equal(await stepper.count(), 1);
  const steps = await stepper.getByRole("listitem").allInnerTexts();
  assert.equal(steps.length, 6);
  for (const [index, phase] of ["Requirements", "Design", "Frozen", "Build", "Review", "Shipped"].entries()) assert.match(steps[index], new RegExp(phase), `step ${index + 1} is ${phase}`);
  assert.equal(await stepper.locator('[aria-current="step"]').count(), 1, "one phase is current");
  assert.match(steps[0], /done/i, "requirements are done");
  const tabs = view.getByRole("tablist", { name: "Slice" });
  // A tab may end with its count, such as the review ledger's open findings or the slice folder's files.
  assert.deepEqual((await tabs.getByRole("tab").allInnerTexts()).map((text) => text.trim().replace(/\s+\d+$/, "")), ["Requirements", "Design", "Views", "Verification", "Review", "Files"]);
  const bar = page.locator("#page-bar");
  assert.equal(await bar.getByRole("button", { name: "Copy link", exact: true }).count(), 1);
  const side = bar.getByRole("button", { name: "Side panel", exact: true });
  assert.equal(await side.count(), 1);
  assert.equal(await side.getAttribute("aria-pressed"), "false");
  await side.click();
  assert.equal(await side.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#side-panel").isVisible(), true, "the side panel opens beside the page");
  assert.ok(await page.locator("#side-panel svg").count() >= 1 || await page.locator("#side-panel").getByText(/diagram/i).count() >= 1, "the side panel holds the slice's diagram");
  const phone = await openPage(browser, reviewUrl(base, "slice:retry-hardening/timeout-retries"), { viewport: { width: 390, height: 800 } });
  await waitForView(phone);
  await phone.locator("#page-bar").getByRole("button", { name: "Side panel", exact: true }).click();
  const sheet = phone.getByRole("dialog").filter({ has: phone.locator("svg, prism-panel, p") }).last();
  await sheet.waitFor();
  const box = await sheet.evaluate((element) => { const rect = element.getBoundingClientRect(); return { bottom: rect.bottom, width: rect.width, height: innerHeight, window: innerWidth }; });
  assert.ok(Math.abs(box.bottom - box.height) <= 1 && Math.abs(box.width - box.window) <= 1, "at 390px the side panel is a bottom sheet across the window");
  const blank = await openPage(browser, reviewUrl(base, "slice:retry-hardening/retry-observability"));
  await waitForView(blank);
  const blankSteps = blank.locator("#artifact").getByRole("list", { name: "Lifecycle" });
  assert.match(await blankSteps.locator('[aria-current="step"]').innerText(), /Design/, "a slice without an accepted design is in its design phase");
  const blankTabs = blank.locator("#artifact").getByRole("tablist", { name: "Slice" });
  await blankTabs.getByRole("tab", { name: "Review", exact: true }).click();
  assert.ok(await blank.locator("#artifact prism-empty-state").count() >= 1, "a tab whose record is absent shows an empty state");
});

test("clauses 69, 80: every workflow view names Prism's records by title and kind, and the gate's list of what to inspect does too", { skip, timeout: 180000 }, async (context) => {
  const { base, browser } = await claimed(context);
  const failures = [];
  for (const ref of PAGES) {
    const page = await openPage(browser, reviewUrl(base, ref));
    await waitForView(page);
    for (const failure of await stateFileNames(page, "#artifact")) failures.push(`${ref}: ${failure}`);
    await page.context().close();
  }
  assert.deepEqual(failures, []);
  const page = await openPage(browser, reviewUrl(base, "attention"));
  await waitForView(page);
  const gate = page.locator("#artifact").locator("article, section, prism-panel").filter({ hasText: "Review the design and the total-deadline ADR" }).filter({ hasText: /Documents · \d+/ }).last();
  const rows = (card) => card.locator(".gate-documents prism-row").evaluateAll((elements) => elements.map((row) => `${row.querySelector(".prism-row-title")?.textContent.trim()} | ${row.querySelector(".prism-row-description")?.textContent.trim()}`).join("\n"));
  const text = await rows(gate);
  assert.match(text, /\| Design · \d+ clauses? · \d+ frozen tests?/, "the slice's design is named by kind with its counts");
  assert.match(text, /^\S.* \| Decision · (Proposed|Accepted|Superseded)$/m, "the decision is named by title and kind");
  assert.doesNotMatch(text, /Change map/, "no gate names a change map");
  const decision = page.locator("#artifact").locator("article, section, prism-panel").filter({ hasText: "deletes the only handler that retries dropped connections" }).filter({ hasText: /Documents · \d+/ }).last();
  const other = await rows(decision);
  assert.match(other, /^Review ledger \| \d+ open findings?$/m, "the review ledger is named by kind with its count");
  assert.match(other, /^\S.* \| Requirements$/m, "the requirements file is named by title and kind");
});
