import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { pluginCopy, startAppFrom } from "./fixtures/plugin-release.mjs";
import { CATALOG_REF, POSIX, RELEASE, harnessMachine, pageRequest, readmeInstall, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, published, readUpdate, releaseSource } from "./fixtures/release-source.mjs";

// On the person's own personal server, Update installs the newer release into every harness that has the Prism plugin, after one native
// confirmation that lists each harness's commands and the steps left to the person; a harness that fails keeps the others' updates and
// can be retried, a preview stays as it is, and a server the desktop app started, a cloud session, or a preview offers no Update.
// Contract: the keep-sessions-current scope, clauses 14 to 18.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const NEXT = nextRelease(RELEASE);
const CLAUDE_STEPS = ["Start a new Claude Code session to load the newer skills."];
const CODEX_STEPS = ["Trust Prism's hooks again through /hooks in Codex.", "Start a new Codex session to load the newer skills."];
const DESKTOP = `The Prism desktop app started your personal Prism server, so update the desktop app to release ${NEXT}; it then offers to align your plugins.`;
const CLOUD = "This Prism runs in a cloud session, where Prism updates its harness on its own or not at all.";
const PREVIEW = "This Prism runs a preview, which only the channel switch changes.";

async function served(context, machine, { env = {}, plugin = null, answer = published(NEXT) } = {}) {
  const source = await releaseSource(context, answer);
  const folder = await stateFolder(context);
  const all = { ...machine.env, ...source.env, ...env };
  const discovery = plugin ? await startAppFrom(plugin, folder, all) : await startApp(folder, all);
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const read = () => pageRequest(discovery, "api/release-updates", { headers });
  const update = (body, extra = {}) => pageRequest(discovery, "api/release-updates/update", { method: "POST", headers, body, ...extra });
  return { folder, discovery, headers, source, read, update };
}

test("14 the person's own server offers Update for a newer release", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const { read } = await served(context, machine);
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.newer, NEXT);
  assert.deepEqual(answer.body.update, { offered: true, reason: null });
});

test("14 without a newer release no Update is offered and no reason is given", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const { read } = await served(context, machine, { answer: published(RELEASE) });
  assert.deepEqual((await read()).body.update, { offered: false, reason: null });
});

test("14 a server that the desktop app started, one in a cloud session, and a preview offer no Update and say why", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const desktop = await served(context, machine, { env: { PRISM_STARTED_BY: "desktop" } });
  assert.deepEqual((await desktop.read()).body.update, { offered: false, reason: DESKTOP });
  const cloud = await served(context, machine, { env: { CLAUDE_CODE_REMOTE: "true" } });
  assert.deepEqual((await cloud.read()).body.update, { offered: false, reason: CLOUD });
  const preview = await served(context, machine, { plugin: await pluginCopy(context, `${RELEASE}-pr.12.1`) });
  const answer = await preview.read();
  assert.equal(answer.body.newer, null);
  assert.deepEqual(answer.body.update, { offered: false, reason: PREVIEW });
  const refused = await desktop.update({ release: NEXT });
  assert.deepEqual([refused.status, refused.body?.code, refused.body?.message], [409, "update_not_offered", DESKTOP]);
  assert.deepEqual(machine.dialogs(), []);
});

test("15 an update request needs the page's write session, the newer release, and known harnesses", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  const { discovery, update } = await served(context, machine);
  const anonymous = await pageRequest(discovery, "api/release-updates/update", { method: "POST", body: { release: NEXT } });
  assert.equal(anonymous.status, 403, anonymous.raw);
  const invalid = await update({ release: 7 });
  assert.deepEqual([invalid.status, invalid.body?.code], [400, "invalid_request"]);
  const stale = await update({ release: "0.0.9" });
  assert.deepEqual([stale.status, stale.body?.code], [409, "release_changed"]);
  const unknown = await update({ release: NEXT, harnesses: ["no-such-harness"] });
  assert.deepEqual([unknown.status, unknown.body?.code], [400, "unknown_harness"]);
  assert.deepEqual(machine.dialogs(), []);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
});

test("16 17 18 Update asks once, lists each harness's commands and remaining steps, updates every installed harness, and records the update", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine);
  const answer = await update({ release: NEXT });
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results, [
    { id: "claude-code", name: "Claude Code", outcome: "updated", release: NEXT, message: `Claude Code now has the Prism plugin of release ${NEXT}.`, steps: CLAUDE_STEPS },
    { id: "codex", name: "Codex", outcome: "updated", release: NEXT, message: `Codex now has the Prism plugin of release ${NEXT}.`, steps: CODEX_STEPS }
  ]);
  const dialogs = machine.dialogs();
  assert.equal(dialogs.length, 1, "one confirmation");
  const text = dialogs[0].text;
  assert.ok(text.startsWith(`Update the Prism plugin to release ${NEXT} in these harnesses?`), text);
  for (const line of [machine.folders["claude-code"], machine.folders.codex, ...CLAUDE_STEPS, ...CODEX_STEPS]) assert.ok(text.includes(line), `${line} in ${text}`);
  assert.equal(machine.state("claude").plugin.release, NEXT);
  assert.equal(machine.state("codex").plugin.release, NEXT);
  const catalog = JSON.parse(await readFile(path.join(folder.directory, "harness-catalog", "claude-code", ".claude-plugin", "marketplace.json"), "utf8"));
  assert.equal(catalog.plugins[0].source.ref, CATALOG_REF(NEXT));
  const record = await readUpdate(folder.directory);
  assert.deepEqual({ ...record, at: typeof record?.at }, { schemaVersion: 1, from: RELEASE, to: NEXT, fromStoreFormat: 1, harnesses: ["claude-code", "codex"], at: "string", declined: null });
  assert.equal(answer.body.listing.release, RELEASE, "the listing is the read's answer");
});

test("16 a declined confirmation changes no harness and records no update", { skip }, async (context) => {
  const machine = await harnessMachine(context, { dialog: { code: 1 } });
  await machine.setState("claude", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine);
  const answer = await update({ release: NEXT });
  assert.equal(answer.status, 409, answer.raw);
  assert.equal(typeof answer.body?.code, "string");
  assert.equal(machine.state("claude").plugin.release, RELEASE);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
  assert.equal(await readUpdate(folder.directory), null);
});

test("17 a harness that fails keeps the others' update, says why, and its retry updates it alone", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE));
  await machine.setState("codex", readmeInstall(RELEASE));
  const { folder, update } = await served(context, machine);
  const catalog = path.join(folder.directory, "harness-catalog", "claude-code");
  await machine.setPlans({ claude: { [`plugin marketplace add ${catalog} --json`]: { code: 1, stderr: "Error: the marketplace cannot be added" } } });
  const first = await update({ release: NEXT });
  assert.equal(first.status, 200, first.raw);
  const [claude, codex] = first.body.results;
  assert.equal(claude.outcome, "failed");
  assert.match(claude.message, /the marketplace cannot be added/);
  assert.deepEqual(claude.steps, []);
  assert.equal(codex.outcome, "updated");
  assert.equal(machine.state("codex").plugin.release, NEXT);
  assert.deepEqual((await readUpdate(folder.directory)).harnesses, ["codex"]);
  await machine.setPlans({});
  const retry = await update({ release: NEXT, harnesses: ["claude-code"] });
  assert.equal(retry.status, 200, retry.raw);
  assert.deepEqual(retry.body.results.map((result) => [result.id, result.outcome]), [["claude-code", "updated"]]);
  assert.equal(machine.state("claude").plugin.release, NEXT);
  assert.equal(machine.dialogs().length, 2, "a retry is confirmed too");
  assert.deepEqual((await readUpdate(folder.directory)).harnesses, ["codex", "claude-code"]);
});

test("17 a harness on a preview stays unchanged and one without the plugin is left out", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const preview = `${RELEASE}-pr.12.1`;
  await machine.setState("claude", readmeInstall(preview));
  const { update } = await served(context, machine);
  const answer = await update({ release: NEXT });
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results, [
    { id: "claude-code", name: "Claude Code", outcome: "unchanged", release: preview, message: `Claude Code has the Prism preview ${preview}, which Prism leaves unchanged.`, steps: [] }
  ]);
  assert.equal(machine.state("claude").plugin.release, preview);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
});
