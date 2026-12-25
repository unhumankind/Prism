// A real Claude Code or Codex stays off PATH, since Prism launches a session by itself for each format migration run of a demo project.
import "../hostless-path.mjs";
// Check the review browser layout on every page of the demo, edge-case, and empty projects at several window sizes, and the component catalog at each of them.
// The check fails on content that escapes its container, a page that scrolls the whole window, a control cut off by its container, and browser errors.
// Usage: node scripts/review-demo/layout-check.mjs [--viewports phone,tablet,laptop,wide] [--themes light,dark] [--part k/n] [--screenshots directory] [--catalog url]
// With --part k/n it checks only every n-th page and overlay, starting at the k-th, and part 1 also checks the catalog, so n runs together check everything once.
// With --catalog it checks only the catalog at that URL. Each catalog problem prints as `catalog <entry>: <problem> at <viewport> (<width>px), <theme>`.
// Playwright is not a dependency of this repository; the check uses an installed copy, local or global.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { ROOT } from "./project.mjs";
import { seedDemoAgents } from "./seed-agents.mjs";
import { copySeededProject } from "./seed-cache.mjs";
import { auditPage as audit, checkCatalog, checkNames, CHROMIUM_OPTIONS, loadPlaywright as installedPlaywright, VIEWPORTS, waitSettled } from "./layout-audit.mjs";

const PLACES = ["attention", "roadmap", "requirements", "decisions", "glossary", "agents"];

const { values } = parseArgs({ options: { viewports: { type: "string", default: "phone,tablet,laptop,wide" }, themes: { type: "string", default: "light" }, screenshots: { type: "string" }, catalog: { type: "string" }, part: { type: "string", default: "1/1" } } });
const viewports = values.viewports.split(",");
const themes = values.themes.split(",");
checkNames({ viewports, themes });
const [part, parts] = /^\d+\/\d+$/.test(values.part) ? values.part.split("/").map(Number) : [];
if (!(parts >= 1 && part >= 1 && part <= parts)) {
  process.stderr.write(`layout-check: --part takes k/n with 1 <= k <= n, not ${values.part}.\n`);
  process.exit(2);
}
// Every check has a fixed position in the same order at each viewport and theme, and a part takes the positions that fall to it.
const inPart = (position) => position % parts === part - 1;

function loadPlaywright() {
  const playwright = installedPlaywright();
  if (playwright) return playwright;
  process.stderr.write("layout-check: Playwright is not installed. Install it with `npm install -g playwright` and `npx playwright install chromium`.\n");
  process.exit(2);
}

const catalogLine = ({ entry, problem, viewport, width, theme }) => `catalog ${entry}: ${problem} at ${viewport} (${width}px), ${theme}`;

// With --catalog, only that catalog is checked.
if (values.catalog) {
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch(CHROMIUM_OPTIONS);
  let problems;
  try {
    problems = await checkCatalog({ url: values.catalog, viewports, themes, browser });
  } finally {
    await browser.close();
  }
  for (const problem of problems) process.stdout.write(`${catalogLine(problem)}\n`);
  process.stdout.write(`${viewports.length * themes.length} catalog checks, ${problems.length} ${problems.length === 1 ? "problem" : "problems"}.\n`);
  process.exit(problems.length ? 1 : 0);
}

const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-layout-check-")));
const appDirectory = path.join(parent, "app");
await mkdir(appDirectory, { mode: 0o700 });
const held = [];
const { chromium } = loadPlaywright();
const browser = await chromium.launch(CHROMIUM_OPTIONS);
const findings = new Map();
let pages = 0;
let catalogProblems = [];
let catalogChecks = 0;

function record(finding, where) {
  if (!findings.has(finding)) findings.set(finding, []);
  findings.get(finding).push(where);
}

try {
  const projects = [];
  // The demo also has agents at work, so the Agents page lists every group and a launched session's row.
  let demoRoot = path.join(parent, "demo");
  if (process.env.PRISM_TEST_SEED_CACHE) {
    const demoWrap = path.join(parent, "demo-wrap");
    await mkdir(demoWrap, { recursive: true });
    demoRoot = await copySeededProject("seed.mjs", demoWrap, { appDir: appDirectory });
    await seedDemoAgents({ projectRoot: demoRoot, agentsFolder: appDirectory });
    projects.push({ name: "demo", root: demoRoot, data: path.join(demoWrap, "project-data") });
  } else {
    execFileSync(process.execPath, [path.join(ROOT, "scripts/review-demo/seed.mjs"), demoRoot, "--agents", appDirectory], { stdio: "ignore" });
    projects.push({ name: "demo", root: demoRoot, data: path.join(parent, "demo-data") });
  }
  if (process.env.PRISM_TEST_SEED_CACHE) {
    const stressWrap = path.join(parent, "stress-wrap");
    await mkdir(stressWrap, { recursive: true });
    const stressRoot = await copySeededProject("seed-stress.mjs", stressWrap);
    projects.push({ name: "stress", root: stressRoot, data: path.join(stressWrap, "project-data") });
  } else {
    execFileSync(process.execPath, [path.join(ROOT, "scripts/review-demo/seed-stress.mjs"), path.join(parent, "stress")], { stdio: "ignore" });
    projects.push({ name: "stress", root: path.join(parent, "stress"), data: path.join(parent, "stress-data") });
  }
  const empty = path.join(parent, "empty");
  await mkdir(path.join(empty, ".prism"), { recursive: true });
  await writeFile(path.join(empty, ".prism/workflow.md"), await readFile(path.join(demoRoot, ".prism/workflow.md")));
  projects.push({ name: "empty", root: empty, data: path.join(parent, "empty-data") });

  const { startStandaloneReview } = await import(pathToFileURL(path.join(ROOT, "dist/server/review/review-server-pool.mjs")).href);
  for (const project of projects) {
    const env = { ...process.env, PRISM_REVIEW_APP_DIR: appDirectory, PLUGIN_DATA: project.data };
    delete env.PRISM_REVIEW_APP;
    const review = await startStandaloneReview({ projectRoot: project.root, env, openBrowser: async () => false, app: { startTimeoutMs: 30000 } });
    held.push(review.held);
    project.url = new URL(review.url);
    project.url.search = "";
    const index = await (await fetch(new URL("api/index", project.url))).json();
    project.refs = [...new Set([...PLACES, ...index.navigation.index.map((entry) => entry.ref).filter((ref) => ref !== "glossary"), ...index.artifacts])];
  }

  // Each viewport and theme has its own browser context, and they run side by side, since most of a check is waiting for pages to settle.
  await Promise.all(viewports.flatMap((viewport) => themes.map(async (theme) => {
    {
      const context = await browser.newContext({ viewport: VIEWPORTS[viewport], colorScheme: theme, reducedMotion: "reduce", isMobile: viewport === "phone", hasTouch: viewport === "phone" });
      const page = await context.newPage();
      let current = "";
      page.on("pageerror", (error) => record(`page error: ${error.message}`, current));
      // A failed load names its resource and the browser's reason, which the console's own message leaves out.
      page.on("requestfailed", (request) => {
        const reason = request.failure()?.errorText ?? "";
        if (reason !== "net::ERR_ABORTED") record(`request failed: ${new URL(request.url()).pathname.replace(/^\/session\/[^/]+/, "")} ${reason}`, current);
      });
      // A console error says only that a resource failed to load, so the check names the response's status and path itself.
      page.on("response", (response) => {
        if (response.status() >= 400) record(`response ${response.status()}: ${new URL(response.url()).pathname.replace(/^\/session\/[^/]+/, "")}`, current);
      });
      page.on("console", (message) => {
        // The vendored PlantUML runtime sets a style attribute while it renders, which the page's style policy refuses without effect on the result.
        // Chromium words that refusal either way, depending on its version.
        if (message.type() === "error" && !/^(Refused to apply inline style|Applying inline style violates)/.test(message.text())) record(`console error: ${message.text().split("\n")[0]}`, current);
      });
      const visit = async (project, ref, label = ref) => {
        current = `${viewport}/${theme} ${project.name}: ${label}`;
        const url = new URL("review", project.url);
        url.searchParams.set("artifact", ref);
        await page.goto(url.href);
        // The bound only tells a page that never renders from a slow one, as the largest stress pages are on a busy Windows runner.
        await page.waitForSelector('#artifact[aria-busy="false"]', { timeout: 30000 }).catch(() => record("the page did not render", current));
        await waitSettled(page);
      };
      const check = async (project, label) => {
        pages += 1;
        for (const finding of await page.evaluate(audit)) record(finding, current);
        if (values.screenshots) {
          await mkdir(values.screenshots, { recursive: true });
          await page.screenshot({ path: path.join(values.screenshots, `${viewport}-${theme}-${project.name}-${label.replace(/[^a-z0-9]+/gi, "_").slice(-80)}.png`) });
        }
      };
      let position = 0;
      for (const project of projects) {
        for (const ref of project.refs) {
          if (!inPart(position++)) continue;
          await visit(project, ref);
          await check(project, ref);
        }
      }
      // Overlays and modes open over the edge-case project, whose long names stress them most.
      const stress = projects.find((project) => project.name === "stress");
      const states = {
        palette: ["roadmap", async () => {
          await page.keyboard.press("Control+k");
          await page.waitForSelector("#palette[open]", { timeout: 15000 });
          await page.keyboard.type("slice");
          await page.waitForFunction(() => document.querySelectorAll("#palette-results prism-list-item").length > 0 || (document.querySelector("#palette-count")?.textContent?.trim() ?? "") !== "", null, { timeout: 15000 }).catch(() => {});
        }],
        "project menu": ["attention", async () => {
          await page.click("#project-button");
          await page.waitForSelector("#project-menu[open]", { timeout: 15000 });
        }],
        "index panel": ["attention", async () => {
          await page.click("#indexing-button");
          await page.waitForSelector("#indexing-panel[open]", { timeout: 15000 });
        }],
        // Each overlay opens the way a reader opens it, through its kit control.
        "agents menu": ["attention", async () => {
          await page.locator("header").getByRole("button", { name: /^Agents:/ }).click();
          await page.waitForSelector("#agents[open]", { timeout: 15000 });
        }],
        "navigation drawer": ["roadmap", async () => {
          const navigation = page.locator("header").getByRole("button", { name: "Navigation", exact: true });
          if (await navigation.isVisible()) {
            await navigation.click();
            await page.waitForSelector("#nav-drawer[open]", { timeout: 15000 });
          }
        }],
        "maximized document": ["docs/wide.md", async () => {
          await page.locator("[data-maximize]").first().click();
          await page.waitForSelector("body.has-maximized .is-maximized", { timeout: 15000 });
        }],
        "maximized diagram": ["docs/plans/huge-initiative/slice-with-long-name/diagram.puml", async () => {
          await page.locator("[data-maximize]").first().click();
          await page.waitForSelector("body.has-maximized .is-maximized", { timeout: 15000 });
        }],
        // The slice's files are chips on its Files tab, which the check opens first.
        "link preview": ["slice:huge-initiative/slice-with-long-name", async () => {
          await page.locator('#artifact prism-tab[value="files"]').click();
          await page.locator("#artifact prism-chip[data-artifact]:visible").first().hover();
          await page.locator(".link-preview:not([hidden])").first().waitFor({ state: "visible", timeout: 15000 });
        }],
        "side panel": ["slice:huge-initiative/slice-with-long-name", async () => {
          await page.locator('#artifact prism-tab[value="files"]').click();
          await page.locator('#artifact prism-chip[data-artifact$=".md"]:visible').first().hover();
          await page.locator(".link-preview:not([hidden])").getByRole("button", { name: "Show in side panel" }).first().click({ timeout: 15000 });
          await page.waitForFunction(() => {
            const panel = document.querySelector("#side-panel");
            const sheet = document.querySelector("#side-panel-sheet");
            const shown = (panel && !panel.hasAttribute("hidden")) || Boolean(sheet?.hasAttribute("open"));
            return shown && !document.querySelector("#side-panel-body .side-panel-loading") && (document.querySelector("#side-panel-body")?.children.length ?? 0) > 0;
          }, null, { timeout: 15000 }).catch(() => {});
        }]
      };
      for (const [name, [ref, open]] of Object.entries(states)) {
        if (!inPart(position++)) continue;
        await visit(stress, ref, name);
        // A page still settling under load can miss the first attempt, so an overlay that does not open gets one more visit before it counts.
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          try {
            await open();
            await waitSettled(page);
            break;
          } catch (error) {
            if (attempt === 2) record(`could not open the ${name}: ${error.message.split("\n")[0]}`, current);
            else await visit(stress, ref, name);
          }
        }
        await check(stress, name);
      }
      await context.close();
    }
  })));
  // The component catalog of the empty project, at every checked viewport and theme.
  // The first part checks it.
  if (part === 1) {
    const emptyProject = projects.find((project) => project.name === "empty");
    catalogProblems = await checkCatalog({ url: new URL("kit/catalog", emptyProject.url).href, viewports, themes, browser });
    catalogChecks = viewports.length * themes.length;
  }
} finally {
  await browser.close();
  await Promise.all(held.map((server) => server?.close?.()));
  try {
    const discovery = JSON.parse(await readFile(path.join(appDirectory, "review-app.json"), "utf8"));
    process.kill(discovery.pid);
    // The app logs its stop into the app folder as it exits, so the folder is removed only once the app has gone.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { process.kill(discovery.pid, 0); } catch { break; }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } catch {
  }
  await rm(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

for (const problem of catalogProblems) process.stdout.write(`${catalogLine(problem)}\n`);
for (const [finding, places] of findings) {
  process.stdout.write(`${finding}\n  ${places.slice(0, 5).join("\n  ")}${places.length > 5 ? `\n  and ${places.length - 5} more` : ""}\n`);
}
// A catalog problem counts as one finding per entry and problem, whatever the viewports and themes it shows at.
const distinct = findings.size + new Set(catalogProblems.map((problem) => `${problem.entry}\n${problem.problem}`)).size;
process.stdout.write(`${pages} page checks, ${catalogChecks} catalog checks, ${distinct} distinct ${distinct === 1 ? "finding" : "findings"}.\n`);
process.exit(distinct ? 1 : 0);
