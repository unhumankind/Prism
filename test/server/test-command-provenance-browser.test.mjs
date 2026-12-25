import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { demoProject, escapes, launch, openPage, reviewUrl, serveProject, skip, useAppDirectory, waitForView } from "./fixtures/kit-browser.mjs";

// Requirements: docs/requirements/test-discovery.md §2, §15.
// Contract: docs/plans/slice-test-selection/slice.md clause 34.

const INITIATIVE = "retry-hardening";
const SLICE = "timeout-retries";

/** The demo slice with an accepted design and, in place of the demo's own run, one passing run whose test command carries the given provenance, or none. */
async function sliceWithRun(root, testCommand) {
  const record = path.join(root, ".prism", "initiatives", INITIATIVE, "initiative.json");
  const initiative = JSON.parse(await readFile(record, "utf8"));
  initiative.slices[SLICE].design = { acceptedAt: "2026-11-24T21:14:00.000Z", review: "none", frozenTests: [] };
  await writeFile(record, `${JSON.stringify(initiative, null, 2)}\n`);
  const run = {
    kind: "verification", startedAt: "2026-11-24T23:40:24.000Z", command: "npm test", folder: "packages/retry", commandDigest: "0".repeat(64), designAcceptedAt: "2026-11-24T21:14:00.000Z",
    frozen: { checked: 0, changed: [], missing: [] }, finishedAt: "2026-11-24T23:41:12.000Z", durationMs: 48000, exitCode: 0, signal: null, timedOut: false, passed: true, tree: null, outputTail: "ok\n",
    ...(testCommand ? { testCommand: { command: "npm test", folder: "packages/retry", component: "root/retry", gate: "gate-0123456789ab", ...testCommand } } : {})
  };
  const runs = path.join(root, ".prism", "initiatives", INITIATIVE, "slices", SLICE, "runs");
  await mkdir(runs, { recursive: true });
  // The demo's own verification run is newer, so it goes, and the card shows this run.
  for (const name of await readdir(runs)) if (name.startsWith("verification-")) await rm(path.join(runs, name));
  await writeFile(path.join(runs, "verification-001795220000000-abc123.json"), `${JSON.stringify(run, null, 2)}\n`);
}

async function chosenBy(context, testCommand) {
  await useAppDirectory(context);
  const root = await demoProject(context);
  await sliceWithRun(root, testCommand);
  const { base } = await serveProject(context, root);
  const browser = await launch(context);
  const page = await openPage(browser, reviewUrl(base, `slice:${INITIATIVE}/${SLICE}`), { viewport: { width: 1280, height: 800 } });
  await waitForView(page);
  await page.locator("#artifact").getByRole("tablist", { name: "Slice" }).getByRole("tab", { name: "Verification" }).click();
  const card = page.locator("#artifact [data-tab-panel='verification']");
  await card.waitFor();
  const rows = await card.evaluate((element) => Object.fromEntries([...element.querySelectorAll("dt")].map((term) => [term.textContent.trim(), term.nextElementSibling?.textContent.trim() ?? ""])));
  return { page, rows };
}

test("clause 34: the Verification card says that a person confirmed the run's command", { skip, timeout: 180000 }, async (context) => {
  const { page, rows } = await chosenBy(context, { chosenBy: "person", from: null });
  assert.equal(rows["Chosen by"], "confirmed by a person");
  assert.deepEqual(await escapes(page, "#artifact"), []);
});

test("clause 34: the Verification card says that autonomy decided the command and which slice it was reused from", { skip, timeout: 180000 }, async (context) => {
  const { rows } = await chosenBy(context, { chosenBy: "autonomy", from: { initiative: INITIATIVE, slice: "connect-retries" } });
  assert.equal(rows["Chosen by"], "decided under autonomy, reused from connect-retries");
});

test("clause 34: the Verification card names a configured command, and shows no row for a run without one", { skip, timeout: 180000 }, async (context) => {
  const configured = await chosenBy(context, { chosenBy: "configuration", from: null });
  assert.equal(configured.rows["Chosen by"], "set in the project configuration");
  const legacy = await chosenBy(context, null);
  assert.equal(Object.hasOwn(legacy.rows, "Chosen by"), false);
});
