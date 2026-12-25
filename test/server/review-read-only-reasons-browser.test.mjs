import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { launch, openPage, serveProject, skip, useAppDirectory, writableReviewUrl } from "./fixtures/kit-browser.mjs";
import { settled } from "./fixtures/wait.mjs";

// A tab that can only read says why: it was opened from a review link, the grant it was opened with no longer worked, or its write session ended.
// A review app that opens tabs in the person's browser offers a button that opens a new tab that can make changes, in place of the remedy in words.

const FIRST = "This tab can only read.";
const REMEDY = "To make changes, run prism review in this project, or ask the agent to present the review.";
const OFFER = "Open a tab that can make changes";
const REASONS = {
  link: "It was opened from a review link, and only a tab that Prism opens itself can make changes.",
  grant: "The link that Prism opened it with was already used, or was more than two minutes old when the page first loaded.",
  unanswered: "The review app did not answer when it took the link that Prism opened it with, so try again in a moment.",
  ended: "Its write session ended, because the review app restarted."
};
const notice = (reason) => `${FIRST} ${REASONS[reason]}`;
// The banner's own button, which the page shows only while the review app opens tabs in the person's browser.
const bannerButton = (page, name) => page.locator("#read-only").getByRole("button", { name, exact: true });

async function project(context) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-read-only-reasons-")));
  context.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism", "workflow.md"), "## Paths\n- Plans: docs/plans/\n");
  return root;
}

const dialog = (page) => page.getByRole("dialog", { name: "Settings" });
const personal = (page) => dialog(page).getByRole("region", { name: "Personal settings" });

// The read-only banner across the top of the page, as one line of text without its Dismiss button.
// The banner can show before the page learns whether the review app opens tabs, so a test waits for its final words.
async function personalNotice(page) {
  const banner = page.locator("#read-only");
  await banner.waitFor({ state: "visible" });
  return (await banner.innerText()).replace(/\s+/g, " ").replace(/ Dismiss$/, "").trim();
}

test("a tab opened from a review link says it was opened from a link", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const { base } = await serveProject(context, await project(context));
  const page = await openPage(await launch(context), `${base}/review`);
  assert.equal(await settled(() => personalNotice(page), notice("link")), notice("link"));
  await bannerButton(page, OFFER).waitFor();
});

test("a tab whose grant was already used says the link Prism opened it with no longer worked", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const url = await writableReviewUrl(context, await project(context), "attention");
  const grant = new URLSearchParams(new URL(url).hash.slice(1)).get("write");
  const exchange = new URL("api/write-session", new URL(url).href.replace(/review.*$/, ""));
  const used = await fetch(exchange, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant }) });
  assert.equal(used.status, 200, "another client took the grant first");
  const browser = await launch(context);
  const page = await openPage(browser, "about:blank");
  const refused = page.waitForResponse((response) => response.url().endsWith("/api/write-session"));
  await page.goto(url);
  assert.equal((await refused).status(), 403);
  assert.equal(await settled(() => personalNotice(page), notice("grant")), notice("grant"));
});

test("a tab whose grant exchange gets no answer says the review app did not answer, not that the link was used", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const url = await writableReviewUrl(context, await project(context), "attention");
  const page = await openPage(await launch(context), "about:blank");
  await page.route("**/api/write-session", (route) => route.abort("connectionreset"));
  await page.goto(url);
  assert.equal(await settled(() => personalNotice(page), notice("unanswered")), notice("unanswered"));
});

test("a tab whose write session the review app no longer accepts drops it and says it ended", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const { base } = await serveProject(context, await project(context));
  // A token this server never issued stands for one that a review app issued before it restarted.
  const prepare = (browserContext) => browserContext.addInitScript(() => sessionStorage.setItem("prism-write-session", "A".repeat(43)));
  const page = await openPage(await launch(context), `${base}/review`, { prepare });
  await page.locator("#statusbar").getByRole("button", { name: "Settings", exact: true }).click();
  await dialog(page).getByRole("treeitem", { name: "Personal" }).click();
  const refused = page.waitForResponse((response) => response.url().endsWith("/api/personal-settings") && response.request().method() === "PUT");
  await personal(page).getByRole("radiogroup", { name: "Open at session start", exact: true }).getByRole("radio", { name: "Off" }).click();
  assert.equal((await refused).status(), 403, "the review app refuses the old write session");
  assert.equal(await settled(() => page.evaluate(() => sessionStorage.getItem("prism-write-session")), null), null, "the tab drops the write session");
  assert.equal(await settled(() => personalNotice(page), notice("ended")), notice("ended"));
});

test("a review app that opens no tabs leaves the button out and names the remedy in words", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const { base } = await serveProject(context, await project(context));
  const prepare = (browserContext) => browserContext.route("**/api/index", async (route) => {
    const response = await route.fetch();
    const { writeTab, ...index } = await response.json();
    await route.fulfill({ response, json: index });
  });
  const page = await openPage(await launch(context), `${base}/review`, { prepare });
  assert.equal(await settled(() => personalNotice(page), `${FIRST} ${REASONS.link} ${REMEDY}`), `${FIRST} ${REASONS.link} ${REMEDY}`);
  assert.equal(await page.locator("#read-only-open").isVisible(), false);
});

test("the button opens a new tab with a fresh link at the page this tab shows, and that tab can make changes", { skip, timeout: 90000 }, async (context) => {
  await useAppDirectory(context);
  const opened = [];
  const { base } = await serveProject(context, await project(context), { openBrowser: async (url) => { opened.push(url); return true; } });
  const browser = await launch(context);
  const page = await openPage(browser, `${base}/review?artifact=attention`);
  assert.equal(await settled(() => personalNotice(page), notice("link")), notice("link"));
  const asked = page.waitForResponse((response) => response.url().endsWith("/api/write-tab"));
  await bannerButton(page, OFFER).click();
  assert.equal((await asked).status(), 200);
  const told = `${FIRST} Prism opened a new tab that can make changes, so you can close this one. If no tab appeared, your browser may be asking whether to continue.`;
  assert.equal(await settled(() => personalNotice(page), told), told);
  await bannerButton(page, "Open another tab").waitFor();
  assert.equal(opened.length, 1);
  const url = new URL(opened[0]);
  assert.equal(url.searchParams.get("artifact"), "attention", "the new tab opens the page this tab shows");
  assert.match(url.hash, /^#write=/, "only the opened URL carries the grant");

  const writable = await openPage(browser, "about:blank");
  const exchanged = writable.waitForResponse((response) => response.url().endsWith("/api/write-session"));
  await writable.goto(url.href);
  assert.equal((await exchanged).status(), 200, "the new tab takes its grant");
  assert.ok(await settled(() => writable.evaluate(() => sessionStorage.getItem("prism-write-session")), (token) => Boolean(token)), "the new tab keeps a write session");
});

test("a link with a fresh grant that opens in the tab that asked, at the page it already shows, lets that tab make changes", { skip, timeout: 90000 }, async (context) => {
  await useAppDirectory(context);
  const opened = [];
  const { base } = await serveProject(context, await project(context), { openBrowser: async (url) => { opened.push(url); return true; } });
  const page = await openPage(await launch(context), `${base}/review?artifact=attention`);
  assert.equal(await settled(() => personalNotice(page), notice("link")), notice("link"));
  await bannerButton(page, OFFER).click();
  await bannerButton(page, "Open another tab").waitFor();
  assert.equal(opened[0].split("#")[0], page.url(), "the link differs from the page's address in its fragment alone");

  // The desktop app has one window, which navigates to the link.
  const exchanged = page.waitForResponse((response) => response.url().endsWith("/api/write-session"));
  await page.evaluate((url) => location.assign(url), opened[0]);
  assert.equal((await exchanged).status(), 200, "the tab takes the grant");
  assert.ok(await settled(() => page.evaluate(() => sessionStorage.getItem("prism-write-session")), (token) => Boolean(token)), "the tab keeps a write session");
  await page.locator("#read-only").waitFor({ state: "hidden" });
  const addresses = await page.evaluate(() => [location.href, ...navigation.entries().map((entry) => entry.url)]);
  assert.deepEqual(addresses.filter((address) => address.includes("write=")), [], "neither the address nor the tab's history keeps the grant");
});

test("a button press the browser cannot answer turns the banner to a warning that names prism review", { skip, timeout: 60000 }, async (context) => {
  await useAppDirectory(context);
  const { base } = await serveProject(context, await project(context));
  const page = await openPage(await launch(context), `${base}/review`);
  assert.equal(await settled(() => personalNotice(page), notice("link")), notice("link"));
  await bannerButton(page, OFFER).click();
  const failed = `${FIRST} Prism could not open your browser, so run prism review in this project to get a tab that can make changes.`;
  assert.equal(await settled(() => personalNotice(page), failed), failed);
  await bannerButton(page, "Try again").waitFor();
  assert.equal(await page.locator("#read-only").getAttribute("tone"), "warning");
});
