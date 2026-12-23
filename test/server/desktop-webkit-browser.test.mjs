import assert from "node:assert/strict";
import test from "node:test";
import { readyEntry } from "./fixtures/desktop-entry.mjs";
import { demoProject, openPage, playwright, useAppDirectory } from "./fixtures/kit-browser.mjs";
import { control, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";

// The desktop app shows the review app in the operating system's web view, WebKit on macOS and Linux, while the other browser tests run
// Chromium. This file opens the review app's places in Playwright's WebKit, on the server and at the URLs that the desktop entry gives the
// desktop window, and fails on any page error, console error, or failed script, so a page that breaks in WebKit fails before a person
// meets it in the desktop window. A session's own server would not do: it answers 404 to the reads that only the personal server serves,
// which the browser logs as console errors in every place. It runs in CI's desktop job, which installs WebKit and sets
// PRISM_REQUIRE_DESKTOP; elsewhere it skips when Playwright's WebKit is not installed. Clauses are those of the local-alpha contract.

let webkit = null;
if (playwright) {
  try {
    const browser = await playwright.webkit.launch();
    await browser.close();
    webkit = playwright.webkit;
  } catch {}
}
if (!webkit && process.env.PRISM_REQUIRE_DESKTOP === "1") throw new Error("PRISM_REQUIRE_DESKTOP is 1, but Playwright's WebKit is not installed; run npx playwright install --with-deps webkit");
const skip = webkit ? false : "Playwright's WebKit is not installed; run npx playwright install --with-deps webkit";

const PLACES = ["attention", "roadmap", "requirements", "decisions", "glossary", "knowledge:diagrams", "agents"];

test("§5 every place of the review app opens in WebKit without a page error", { skip, timeout: 300000 }, async (context) => {
  await useAppDirectory(context);
  const root = await demoProject(context);
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const leased = await control(await readDiscovery(folder.directory), "/control/projects/desktop-webkit-test", { method: "PUT", body: { projectRoot: root } });
  assert.equal(leased.status, 200, leased.raw);
  const browser = await webkit.launch();
  context.after(() => browser.close());
  for (const place of PLACES) {
    const errors = [];
    entry.send({ type: "open", place: `w/${leased.body.workspaceId}/?artifact=${encodeURIComponent(place)}` });
    const { url } = await entry.next("open");
    const page = await openPage(browser, url, { prepare: (opened) => {
      opened.on("console", (message) => { if (message.type() === "error") errors.push(`${place}: ${message.text()}`); });
      opened.on("requestfailed", (request) => { if (/\.(?:js|css)(?:\?|$)/.test(request.url())) errors.push(`${place}: ${request.url()} ${request.failure()?.errorText}`); });
    } });
    errors.push(...page.errors.map((message) => `${place}: ${message}`));
    assert.ok(await page.locator("#statusbar").isVisible(), `${place} drew the status bar`);
    await page.context().close();
    assert.deepEqual(errors, []);
  }
});

test("§5 CI's desktop job runs the desktop files, this one included, with WebKit installed and PRISM_REQUIRE_DESKTOP set, apart from the shards", async () => {
  const shard = await import("../../scripts/test-shard.mjs");
  assert.ok(Array.isArray(shard.DESKTOP_FILES), "scripts/test-shard.mjs names its desktop files");
  assert.ok(shard.DESKTOP_FILES.includes("desktop-webkit-browser.test.mjs"));
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(new URL("../../.github/workflows/validate.yml", import.meta.url), "utf8");
  const job = /\n {2}desktop-tests:\n([\s\S]*?)(?=\n {2}[a-z][\w-]*:\n|$)/.exec(workflow)?.[1] ?? "";
  assert.ok(job, "validate.yml has a desktop-tests job");
  assert.match(job, /playwright install --with-deps webkit/);
  assert.match(job, /PRISM_REQUIRE_DESKTOP: "?1"?/);
  assert.match(job, /test-shard\.mjs --desktop/);
  assert.match(workflow, /needs: \[[^\]]*desktop-tests[^\]]*\]/, "the required checks wait for the desktop job");
});
