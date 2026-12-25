import assert from "node:assert/strict";
import test from "node:test";
import { contrastFailures, demoProject, launch, movingElements, openPage, reviewUrl, serveProject, settle, skip, stateFileNames, useAppDirectory, waitForView, writeClaim } from "./fixtures/kit-browser.mjs";
import { LAYOUT_CHECK_MS, layoutCheckPart } from "./fixtures/layout-check.mjs";
import { repainted, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/review-app-ui-kit.md §5, §8, §11, §13.
// Contract: docs/plans/review-app-ui-kit/slice.md clauses 7, 8, 9, 21, 24, 62, and 69.
// Feature: docs/Features/F-review-app-ui-kit.feature.
// The whole review page, on the kit, passes the layout check and follows density and reduced motion.

const choose = (base, body) => fetch(`${base}/api/preferences`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// The first half of the layout check's pages, with the catalog; review-layout-pages-browser.test.mjs checks the other half in a file of its own.
test("clause 62: the layout check passes every page, overlay, and the catalog at a phone and a laptop width in the light theme", { skip, timeout: LAYOUT_CHECK_MS }, async (context) => {
  for (const { viewport, signal, code, stdout } of await layoutCheckPart(context, 1)) {
    assert.equal(signal, null, `the layout check at the ${viewport} width finished in time`);
    assert.equal(code, 0, `the layout check at the ${viewport} width reports:\n${stdout}`);
    assert.match(stdout, /^[1-9]\d* page checks, 1 catalog checks, 0 distinct findings/m, `the layout check checked pages and the catalog at the ${viewport} width and found nothing`);
  }
});

const PAGES = ["attention", "roadmap", "initiative:retry-hardening", "slice:retry-hardening/timeout-retries", "requirements", "decisions", "glossary", "docs/retry.md", "src/retry/strategy.ts", "config/retry.json", "docs/plans/retry-hardening/timeout-retries/timeout-retries.puml"];

async function served(context) {
  await useAppDirectory(context);
  const root = await demoProject(context);
  await writeClaim(root, "retry-hardening", "timeout-retries", { label: "Claude on build-2", activity: "implementation", minutesLeft: 41 });
  await writeClaim(root, "retry-hardening", "retry-metrics", { label: "Codex on ci", activity: "implementation", minutesLeft: -4 });
  const { base } = await serveProject(context, root);
  return { base, browser: await launch(context) };
}

// Every computed color of every element and shadow element below the body, keyed by element path, with SVG content left out.
const computedColors = (page) => page.evaluate(() => {
  const out = {};
  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
  const describe = (element) => { const parts = []; for (let node = element; node && parts.length < 5; node = parentOf(node)) parts.unshift(node.tagName.toLowerCase() + (node.id ? "#" + node.id : "")); return parts.join(" > "); };
  const nodes = [document.body];
  const counts = {};
  while (nodes.length) {
    const node = nodes.shift();
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    if (node.shadowRoot) nodes.push(...node.shadowRoot.children);
    nodes.push(...node.children);
    if (node.closest("svg")) continue;
    let key = describe(node);
    counts[key] = (counts[key] ?? 0) + 1;
    if (counts[key] > 1) key += " #" + counts[key];
    const style = getComputedStyle(node);
    out[key] = ["color", "backgroundColor", "borderTopColor", "borderBottomColor", "outlineColor", "boxShadow", "backgroundImage", "fill", "stroke"].map((name) => style[name]).join(" | ");
  }
  return out;
});

test("clauses 7, 8: a further theme given the dark theme's values renders every page exactly as the dark theme does, shadow controls included", { skip, timeout: 300000 }, async (context) => {
  const { base, browser } = await served(context);
  const differences = [];
  const page = await openPage(browser, reviewUrl(base, PAGES[0]), { colorScheme: "dark" });
  try {
    for (const [index, ref] of PAGES.entries()) {
      if (index > 0) {
        await page.goto(reviewUrl(base, ref));
        await settle(page);
      }
      await waitForView(page);
      await page.evaluate(() => {
        document.documentElement.dataset.themeChoice = "dark";
        document.documentElement.dataset.theme = "dark";
      });
      await repainted(page);
      const dark = await computedColors(page);
      // A theme rule of another name that copies every value of the dark rule; the page must not tell the two apart.
      await page.evaluate(() => {
        const values = [];
        for (const sheet of document.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch { continue; }
          for (const rule of rules) if (rule.selectorText === '[data-theme="dark"]') for (const name of rule.style) values.push(`${name}: ${rule.style.getPropertyValue(name)}`);
        }
        const copy = new CSSStyleSheet();
        copy.replaceSync(`[data-theme="probe"] { color-scheme: dark; ${values.join("; ")} }`);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, copy];
        document.documentElement.dataset.theme = "probe";
      });
      await repainted(page);
      const probe = await computedColors(page);
      for (const [element, value] of Object.entries(dark)) if (probe[element] !== undefined && probe[element] !== value) differences.push(`${ref}: ${element} computes ${probe[element]} in the probe theme but ${value} in dark`);
    }
  } finally {
    await page.context().close();
  }
  assert.deepEqual(differences.slice(0, 40), []);
});

test("clause 7: a theme that flattens the islands gives every island no gap, no radius, and no shadow", { skip, timeout: 120000 }, async (context) => {
  const { base, browser } = await served(context);
  const page = await openPage(browser, reviewUrl(base, "slice:retry-hardening/timeout-retries"), { viewport: { width: 1440, height: 900 } });
  await waitForView(page);
  const flat = await page.evaluate(() => {
    const values = [];
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of rules) if (rule.selectorText?.includes('[data-theme="light"]')) for (const name of rule.style) values.push(`${name}: ${rule.style.getPropertyValue(name)}`);
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`[data-theme="flat"] { ${values.join("; ")}; --prism-island-gap: 0px; --prism-radius-island: 0px; --prism-shadow-island: none }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    document.documentElement.dataset.theme = "flat";
    return new Promise((resolve) => setTimeout(() => {
      const islands = [...document.querySelectorAll('prism-panel[variant="island"]')].filter((island) => island.getClientRects().length);
      const sidebar = document.querySelector("#sidebar").getBoundingClientRect();
      const main = document.querySelector("#main").getBoundingClientRect();
      resolve({ count: islands.length, shapes: islands.map((island) => { const style = getComputedStyle(island); return [style.borderTopLeftRadius, style.boxShadow]; }), gap: Math.round(main.left - sidebar.right) });
    }, 300));
  });
  assert.ok(flat.count >= 1, "the page shows islands");
  for (const [radius, shadow] of flat.shapes) {
    assert.equal(radius, "0px", "a flat theme removes the island radius");
    assert.equal(shadow, "none", "a flat theme removes the island shadow");
  }
  assert.ok(flat.gap <= 1, `a flat theme closes the island gap, not ${flat.gap}px`);
});

test("clauses 9, 21, 24: comfortable density makes every kit control of the page taller, and reduced motion stills the page", { skip, timeout: 180000 }, async (context) => {
  const { base, browser } = await served(context);
  const heights = {};
  for (const density of ["compact", "comfortable"]) {
    await choose(base, { density });
    const page = await openPage(browser, reviewUrl(base, "slice:retry-hardening/timeout-retries"));
    await waitForView(page);
    // A control that a later load adds, such as a sidebar row, is counted only once two readings a repaint apart list the same controls,
    // and only once the Inbox tab shows its count, which the page reads by a request of its own after it has drawn the tabs.
    const measure = () => page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const sizes = ["--prism-control-height", "--prism-control-height-sm", "--prism-row-height", "--prism-subtab-height"].map((name) => Math.round(parseFloat(root.getPropertyValue(name))));
      return [...document.querySelectorAll("prism-button, prism-tab, prism-tree-item, prism-menu-item, prism-list-item")].filter((element) => element.getClientRects().length).map((element) => {
        // An expanded tree item holds its child items, so its own row is the control that is measured.
        const own = element.shadowRoot?.firstElementChild ?? element.querySelector(":scope > .prism-tree-row") ?? element;
        const height = Math.round(Math.min(element.getBoundingClientRect().height, own.getBoundingClientRect().height || Infinity));
        const label = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
        return { tag: element.tagName.toLowerCase(), label, height, sized: sizes.includes(height) || sizes.includes(Math.round(element.getBoundingClientRect().height)) };
      });
    });
    const tags = (items) => JSON.stringify(items.map((item) => [item.tag, item.label]));
    heights[density] = (await settled(async () => {
      const before = await measure();
      await repainted(page);
      return [before, await measure()];
    }, ([before, after]) => tags(before) === tags(after) && after.some((item) => /^Inbox \d+$/.test(item.label))))[1];
    await page.context().close();
  }
  assert.ok(heights.compact.length >= 3, "the page shows kit controls");
  assert.deepEqual(heights.compact.filter((item) => !item.sized), [], "every compact control takes its height from a size token");
  assert.deepEqual(heights.comfortable.filter((item) => !item.sized), [], "every comfortable control takes its height from a size token");
  assert.deepEqual(heights.comfortable.map((item) => `${item.tag} ${item.label}`), heights.compact.map((item) => `${item.tag} ${item.label}`), "both densities show the same controls");
  heights.compact.forEach((item, index) => assert.ok(heights.comfortable[index].height > item.height, `${item.tag} ${index} is taller in comfortable density`));
  for (const ref of ["attention", "roadmap", "slice:retry-hardening/timeout-retries"]) {
    const page = await openPage(browser, reviewUrl(base, ref), { reducedMotion: "reduce" });
    await waitForView(page);
    assert.deepEqual(await movingElements(page), [], `${ref} moves nothing`);
    for (const theme of ["light", "dark"]) {
      await choose(base, { theme, density: "compact" });
      await page.reload();
      await waitForView(page);
      assert.deepEqual(await contrastFailures(page), [], `${ref} text, ${theme}`);
    }
    await page.context().close();
  }
});

test("clause 69: no page or overlay of the review app names Prism's own files", { skip, timeout: 300000 }, async (context) => {
  const { base, browser } = await served(context);
  const failures = [];
  const page = await openPage(browser, reviewUrl(base, PAGES[0]));
  try {
    for (const [index, ref] of PAGES.entries()) {
      if (index > 0) {
        await page.goto(reviewUrl(base, ref));
        await settle(page);
      }
      await waitForView(page);
      for (const failure of await stateFileNames(page)) failures.push(`${ref}: ${failure}`);
      await page.locator("header").getByRole("button", { name: /working/ }).click();
      await repainted(page);
      for (const failure of await stateFileNames(page)) failures.push(`${ref} with the agents menu open: ${failure}`);
      await page.keyboard.press("Escape");
    }
  } finally {
    await page.context().close();
  }
  assert.deepEqual([...new Set(failures)], []);
});
