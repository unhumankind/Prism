import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { archiveProject, INITIATIVE, rowOf, textOf } from "./fixtures/archived-launches.mjs";
import { pageOpener } from "./fixtures/archived-launches-browser.mjs";
import { plannedSlices } from "./fixtures/agents.mjs";
import { skip } from "./fixtures/kit-browser.mjs";
import { settled } from "./fixtures/wait.mjs";

// The Agents page's Agent column names an agent by the name its client gave itself, its Working on column links the work item it works
// on, and its Host · model column names a recorded harness by Prism's list of hosts, never by a client's own name.
const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-agents-own-name-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(privateData, { recursive: true, force: true }));

/** A claim record as this release writes it, or as an earlier release left it with `host`. */
async function claim(root, slug, { label, harness = null, client = null, host = null, model = null, activity = "implementation", minutesLeft = 20, holder = null }) {
  const now = Date.now();
  const at = (minutes) => new Date(now + minutes * 60000).toISOString();
  const record = { schemaVersion: 1, slug, holder: holder ?? `session-${slug.replace(/[^a-z0-9]/g, "").padEnd(16, "0").slice(0, 16)}`, label, ...(host ? { host } : {}), ...(harness ? { harness } : {}), ...(client ? { client } : {}), ...(model ? { model } : {}), activity, claimedAt: at(minutesLeft - 40), renewedAt: at(minutesLeft - 30), expiresAt: at(minutesLeft), nonce: "0123456789abcdef01234567" };
  const folder = path.join(root, ".prism", "initiatives", INITIATIVE, "claims");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${slug}.json`), `${JSON.stringify(record, null, 2)}\n`);
}

// A failed launch, a finished launch that holds a claim its client named, a claim from Codex with its own name, a claim without one,
// an earlier release's claim whose host was a script's own name, and a claim whose own name holds markup.
async function project(t) {
  const s = await archiveProject(t);
  await plannedSlices(s.root, [["live", "Back off between retries"], ["plain", "Audit event schema"], ["legacy", "Export file naming"], ["markup", "Retention policy"], ["held", "Signed download link"]]);
  const failed = await s.launch("failed");
  const finished = await s.launch("finished");
  const { sessionHolder } = await import("../../dist/server/workflow/slice-claims.mjs");
  const holder = sessionHolder({ CLAUDE_CODE_SESSION_ID: (await s.record(finished)).hostSessionId });
  await claim(s.root, "held", { label: "Claude on this computer", harness: "claude-code", client: "Claude Code", model: "claude-opus-5-5", holder });
  await claim(s.root, "live", { label: "Priya on linux-ws", harness: "codex", client: "night-shift", model: "gpt-5.5", activity: "design" });
  await claim(s.root, "plain", { label: "Sam on ci-runner-02", harness: "claude-code" });
  await claim(s.root, "legacy", { label: "Claude on cloud-vm-3", host: "cli" });
  await claim(s.root, "markup", { label: "Dana on studio-mac", client: "<b>bold</b>" });
  return { ...s, failed, finished, open: await pageOpener(t, s) };
}

const cellsOf = (page, id) => rowOf(page, id).locator(":scope > .prism-lib-title, :scope > .prism-lib-cell");
const cellTexts = (page, id) => cellsOf(page, id).evaluateAll((items) => items.map((item) => item.innerText.replace(/\s+/g, " ").trim()));
const agentCell = (page, id) => cellsOf(page, id).nth(0);
const workCell = (page, id) => cellsOf(page, id).nth(2);
const linksOf = (locator) => locator.locator("a").evaluateAll((items) => items.map((item) => [item.textContent.trim(), item.dataset.artifact]));

test("§9 the Agent column names the agent by its own name, without a link, with the claim's label under it", { skip, timeout: 120000 }, async (t) => {
  const s = await project(t);
  const page = await s.open();
  await rowOf(page, `claim:${INITIATIVE}/live`).waitFor();
  assert.equal(await textOf(agentCell(page, `claim:${INITIATIVE}/live`)), "night-shift Priya on linux-ws");
  assert.equal(await textOf(agentCell(page, `claim:${INITIATIVE}/live`).locator(".prism-lib-cell.is-detail")), "Priya on linux-ws");
  assert.equal(await textOf(agentCell(page, `claim:${INITIATIVE}/plain`)), "Sam on ci-runner-02", "a claim without its own name shows its label alone");
  assert.equal(await agentCell(page, `claim:${INITIATIVE}/plain`).locator(".prism-lib-cell.is-detail").count(), 0);
  assert.equal(await textOf(agentCell(page, `claim:${INITIATIVE}/legacy`)), "cli Claude on cloud-vm-3", "an earlier release's host shows as the client's own name");
  assert.match(await textOf(agentCell(page, `launch:${s.failed}`)), /^Launched session Started .+ · Exit code 1$/);
  assert.match(await textOf(agentCell(page, `launch:${s.finished}`)), /^Claude Code Started /, "a launch that holds a claim shows that claim's own name");
  for (const id of [`claim:${INITIATIVE}/live`, `claim:${INITIATIVE}/plain`, `launch:${s.failed}`, `launch:${s.finished}`]) {
    assert.equal(await agentCell(page, id).locator("a").count(), 0, `${id}: the Agent column holds no link`);
  }
  assert.deepEqual(page.errors, []);
});

test("§9 an agent's own name shows as text, never as markup", { skip, timeout: 120000 }, async (t) => {
  const s = await project(t);
  const page = await s.open();
  await rowOf(page, `claim:${INITIATIVE}/markup`).waitFor();
  assert.equal(await textOf(agentCell(page, `claim:${INITIATIVE}/markup`)), "<b>bold</b> Dana on studio-mac");
  assert.equal(await rowOf(page, `claim:${INITIATIVE}/markup`).locator("b").count(), 0);
  assert.deepEqual(page.errors, []);
});

test("§10 the Working on column links the work item, with the activity and the slice as a link under it, or how a failed launch ended", { skip, timeout: 120000 }, async (t) => {
  const s = await project(t);
  const page = await s.open();
  await rowOf(page, `claim:${INITIATIVE}/live`).waitFor();
  const live = workCell(page, `claim:${INITIATIVE}/live`);
  assert.equal(await textOf(live), "Export reports design · Back off between retries");
  assert.deepEqual(await linksOf(live), [["Export reports", `initiative:${INITIATIVE}`], ["Back off between retries", `slice:${INITIATIVE}/live`]]);
  assert.equal(await textOf(live.locator(".prism-lib-cell.is-detail")), "design · Back off between retries");
  const held = workCell(page, `launch:${s.finished}`);
  assert.deepEqual(await linksOf(held), [["Export reports", `initiative:${INITIATIVE}`], ["Signed download link", `slice:${INITIATIVE}/held`]]);
  const failed = workCell(page, `launch:${s.failed}`);
  assert.deepEqual(await linksOf(failed), [["Export reports", `initiative:${INITIATIVE}`]]);
  assert.match(await textOf(failed.locator(".prism-lib-cell.is-detail")), /^Ended .+ ago: /);
  await live.getByRole("link", { name: "Export reports", exact: true }).click();
  await settled(() => page.evaluate(() => new URL(location.href).searchParams.get("artifact")), `initiative:${INITIATIVE}`);
  assert.equal(await page.evaluate(() => new URL(location.href).searchParams.get("artifact")), `initiative:${INITIATIVE}`, "the work item link opens the initiative");
  assert.deepEqual(page.errors, []);
});

test("§11 the Host · model column names a recorded harness by Prism's list of hosts, and Agent for a client's own name", { skip, timeout: 120000 }, async (t) => {
  const s = await project(t);
  const page = await s.open();
  await rowOf(page, `claim:${INITIATIVE}/legacy`).waitFor();
  assert.equal((await cellTexts(page, `claim:${INITIATIVE}/live`))[1], "Codex · gpt-5.5");
  assert.equal((await cellTexts(page, `claim:${INITIATIVE}/plain`))[1], "Claude Code");
  assert.equal((await cellTexts(page, `launch:${s.finished}`))[1], "Claude Code · claude-opus-5-5", "a launch and a claim of one harness read the same");
  assert.equal((await cellTexts(page, `claim:${INITIATIVE}/legacy`))[1], "Agent", "an earlier release's host is never shown as the harness");
  assert.equal((await cellTexts(page, `claim:${INITIATIVE}/markup`))[1], "Agent");
  assert.deepEqual(page.errors, []);
});
