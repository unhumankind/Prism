import assert from "node:assert/strict";
import test from "node:test";
import { escapes, skip } from "./fixtures/kit-browser.mjs";
import { choosePlace, comparePlaces, drawer, open, PLACES, placesDemo } from "./fixtures/places-browser.mjs";

// Layout overflow at narrow/wide widths and mockup geometry/token comparison for the review app shell.

test("clauses 26, 65: the rail, the drawer, and every place stay inside the window at three widths with long names, and the kit catalog shows the new elements", { skip, timeout: 240000 }, async (context) => {
  for (const seed of ["seed.mjs", "seed-stress.mjs"]) {
    const { base, browser } = await placesDemo(context, { seed });
    for (const width of [390, 820, 1440]) {
      const page = await open(browser, base, "attention", { width });
      for (const name of PLACES) {
        if (width <= 1100) {
          await page.locator("header").getByRole("button", { name: "Navigation" }).click();
          await drawer(page).waitFor();
          await choosePlace(drawer(page), name);
        } else {
          await choosePlace(page, name);
        }
        assert.deepEqual(await escapes(page), [], `${seed} at ${width}px in ${name}`);
        if (width <= 1100) {
          await page.keyboard.press("Escape");
          await drawer(page).waitFor({ state: "hidden" });
        }
      }
      assert.deepEqual(page.errors, []);
      await page.context().close();
    }
  }
  const { base, browser } = await placesDemo(context);
  const catalog = await open(browser, base, "attention");
  await catalog.goto(`${base}/kit/catalog`);
  await catalog.waitForLoadState("load");
  for (const tag of ["prism-rail", "prism-rail-item", "prism-place-head"]) assert.equal(await catalog.locator(`[data-catalog-entry="${tag}"]`).count(), 1, `the catalog shows ${tag}`);
});

test("clauses 2, 3, 5, 6, 20, 23, 73: the rail, the place heads, the top bar, the trail, the geometry, and the design values match the mockup at three widths, and in their colors in the dark theme", { skip, timeout: 1200000 }, async (context) => {
  const result = await comparePlaces(context, { scenes: "work,attention,history,roadmap,collapsed,drawer-tablet,drawer-phone", parts: "rail,head,topbar,trail,geometry,tokens" });
  assert.equal(result.status, 0, `the comparison found differences:\n${result.stdout}${result.stderr}`);
  assert.ok(result.report.pairs.length >= 22, "every scene ran at its widths in the light theme, and at 1440 pixels in the dark theme");
  for (const pair of result.report.pairs) assert.deepEqual(pair.differences, [], `${pair.scene} ${pair.width} ${pair.theme}`);
});
