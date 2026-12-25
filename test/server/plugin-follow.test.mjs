import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { POSIX, harnessMachine, pageRequest, readmeInstall } from "./fixtures/harness-tools.mjs";
import { exists, readDiscovery } from "./fixtures/personal-server.mjs";
import { updatable, writeSettings } from "./fixtures/release-host.mjs";
import { releasePackage, runsFromHome } from "./fixtures/server-home.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// After one answer Prism keeps each harness's plugin at the release of the server, older or newer, and speaks up only for one that it
// cannot align. The harnesses are stubs. Contract: docs/plans/server-home/slice.md clauses 31 to 36.

const options = { skip: POSIX ? false : "the stub harnesses and dialogs are POSIX scripts", timeout: 240000 };
const [OLD, ONE, TWO, PREVIEW] = ["1.0.0", "1.1.0", "1.2.0", "1.1.0-pr.7.3"];
const QUESTION = "Allow Prism to keep its plugins at the release of your Prism server?";
const changes = (machine) => machine.commands().filter((command) => !command.includes(" list "));
const releaseOf = (machine, program) => machine.state(program).plugin?.release ?? null;
const answerFile = (folder) => path.join(folder.directory, "plugin-alignment.json");
const answerOf = (folder) => readFile(answerFile(folder), "utf8").then((text) => JSON.parse(text).allowed, () => null);

async function machineWith(context, plugins, rest = {}) {
  const machine = await harnessMachine(context, rest);
  for (const [program, release] of Object.entries(plugins)) await machine.setState(program, readmeInstall(release));
  return machine;
}
const harness = (listing, id) => listing.plugins.harnesses.find((entry) => entry.id === id);

test("§31 §35 the page reads each installed plugin's release beside the server's, and no answer yet", options, async (context) => {
  const machine = await machineWith(context, { claude: OLD, codex: PREVIEW });
  const { listing } = await updatable(context, ONE, { machine });
  assert.deepEqual((await listing()).plugins, { allowed: null, harnesses: [
    { id: "claude-code", name: "Claude Code", release: OLD, state: "differs", attention: null },
    { id: "codex", name: "Codex", release: PREVIEW, state: "preview", attention: null }
  ] });
  await pause(1500, "nothing can be awaited for an alignment that must not start");
  assert.deepEqual(changes(machine), [], "nothing changes a harness without the person's answer");
  assert.deepEqual(machine.dialogs(), []);
});

test("§32 §34 the first Update asks once, and then the server and every plugin but a preview follow", options, async (context) => {
  const machine = await machineWith(context, { claude: ONE, codex: OLD, agy: PREVIEW });
  const { host, folder, listing, post } = await updatable(context, ONE, { machine });
  await host.publish(TWO, await releasePackage(context, TWO));
  await listing();
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202);
  await runsFromHome(folder, TWO);
  assert.equal(await settled(() => releaseOf(machine, "claude"), TWO, { timeout: 60000 }), TWO);
  assert.equal(await settled(() => releaseOf(machine, "codex"), TWO, { timeout: 60000 }), TWO);
  assert.equal(releaseOf(machine, "agy"), PREVIEW);
  const [dialog, ...more] = machine.dialogs();
  assert.deepEqual(more, []);
  assert.ok(dialog.text.startsWith(QUESTION), dialog.text);
  assert.equal(dialog.cancelsByDefault, true);
  for (const id of ["claude-code", "codex"]) assert.ok(dialog.text.includes(machine.folders[id]), dialog.text);
  assert.ok(dialog.text.includes("/hooks"), "Codex's own trust step is named");
  assert.ok(!dialog.text.includes(machine.folders.antigravity), "a preview is not named");
  assert.equal(await answerOf(folder), true);
  assert.equal((await stat(answerFile(folder))).mode & 0o777, 0o600);
  const { plugins } = await listing();
  assert.deepEqual([plugins.allowed, ...plugins.harnesses.map((entry) => entry.state)], [true, "same", "same", "preview"]);
});

test("§32 a declined question is remembered, and the server still updates while the plugins stay", options, async (context) => {
  const machine = await machineWith(context, { claude: ONE }, { dialog: { code: 1 } });
  const { host, folder, listing, post } = await updatable(context, ONE, { machine });
  await host.publish(TWO, await releasePackage(context, TWO));
  await listing();
  await post("api/updates/update", { release: TWO });
  await runsFromHome(folder, TWO);
  assert.equal(await answerOf(folder), false);
  assert.equal((await listing()).plugins.allowed, false);
  await pause(1500, "nothing can be awaited for an alignment that must not start");
  assert.deepEqual(changes(machine), []);
  assert.equal(machine.dialogs().length, 1);
});

test("§26 §32 while the question waits the page says so, and a recorded answer is not asked again", options, async (context) => {
  const machine = await machineWith(context, { claude: ONE });
  const hold = path.join(machine.parent, "answer-now");
  await machine.setDialog({ code: 0, hold });
  const { host, folder, listing, post } = await updatable(context, ONE, { machine });
  await host.publish(TWO, await releasePackage(context, TWO));
  await listing();
  assert.equal((await post("api/updates/update", { release: TWO })).status, 202, "the request does not wait for the answer");
  assert.deepEqual((await settled(listing, (value) => value.activity !== null)).activity, { state: "asking", release: TWO });
  await writeFile(hold, "");
  await runsFromHome(folder, TWO);
  await host.publish("1.3.0", await releasePackage(context, "1.3.0"));
  await writeFile(path.join(folder.directory, "release-check.json"), JSON.stringify({ schemaVersion: 1, checkedAt: "2000-01-01T00:00:00.000Z", latest: null, failure: null }), { mode: 0o600 });
  await listing();
  await post("api/updates/update", { release: "1.3.0" });
  await runsFromHome(folder, "1.3.0");
  assert.equal(machine.dialogs().length, 1);
});

test("§32 without a dialog to show nothing is recorded and the server still updates", options, async (context) => {
  const machine = await machineWith(context, { claude: ONE });
  const { host, folder, listing, post } = await updatable(context, ONE, { machine, env: { DISPLAY: undefined, WAYLAND_DISPLAY: undefined, PATH: machine.env.PATH.split(path.delimiter).slice(1).join(path.delimiter) } });
  await host.publish(TWO, await releasePackage(context, TWO));
  await listing();
  await post("api/updates/update", { release: TWO });
  await runsFromHome(folder, TWO);
  assert.equal(await exists(answerFile(folder)), false);
  assert.equal((await listing()).plugins.allowed, null);
});

test("§32 changing release updates to Automatic in the app asks the same question", options, async (context) => {
  const machine = await machineWith(context, { claude: ONE });
  const { folder, post } = await updatable(context, ONE, { machine });
  const changed = await post("api/updates/setting", { releaseUpdates: "automatic" });
  assert.deepEqual([changed.status, changed.body?.setting], [200, "automatic"], changed.raw);
  assert.equal((await post("api/updates/setting", { releaseUpdates: "always" })).body.code, "invalid_request");
  assert.ok((await settled(() => machine.dialogs(), (list) => list.length === 1))[0]?.text.startsWith(QUESTION));
  assert.equal(await settled(() => answerOf(folder), true), true);
});

test("§30 §33 the person changes the answer: taking it back needs no question, and giving it asks", options, async (context) => {
  const machine = await machineWith(context, { claude: OLD });
  const { folder, post } = await updatable(context, ONE, { machine });
  const given = await post("api/updates/permission", { allowed: true });
  assert.deepEqual([given.status, given.body.plugins?.allowed], [200, true], given.raw);
  assert.equal(machine.dialogs().length, 1);
  assert.equal(await settled(() => releaseOf(machine, "claude"), ONE, { timeout: 60000 }), ONE);
  const taken = await post("api/updates/permission", { allowed: false });
  assert.deepEqual([taken.status, taken.body.plugins?.allowed], [200, false]);
  assert.equal(machine.dialogs().length, 1);
  await machine.setDialog({ code: 1 });
  const declined = await post("api/updates/permission", { allowed: true });
  assert.deepEqual([declined.status, declined.body.code], [409, "confirmation_declined"]);
  assert.equal(await answerOf(folder), false);
  const read = await pageRequest(await readDiscovery(folder.directory), "api/updates/permission", { method: "POST", body: { allowed: true } });
  assert.deepEqual([read.status, read.body.code], [403, "write_forbidden"]);
  assert.deepEqual((await post("api/updates/permission", { allowed: "yes" })).body.code, "invalid_request");
});

test("§34 in a cloud session the plugins follow without a question", options, async (context) => {
  const machine = await machineWith(context, { claude: OLD });
  await updatable(context, ONE, { machine, env: { CLAUDE_CODE_REMOTE: "true" } });
  assert.equal(await settled(() => releaseOf(machine, "claude"), ONE, { timeout: 60000 }), ONE);
  assert.deepEqual(machine.dialogs(), []);
});

test("§29 §34 after going back a newer plugin follows the server to the older release", options, async (context) => {
  const machine = await machineWith(context, { claude: ONE, codex: ONE });
  const { folder, post, connect } = await updatable(context, ONE, { machine });
  await post("api/updates/permission", { allowed: true });
  await connect(TWO, await releasePackage(context, TWO));
  await runsFromHome(folder, TWO);
  assert.equal(await settled(() => releaseOf(machine, "claude"), TWO, { timeout: 60000 }), TWO);
  assert.equal((await post("api/updates/back", { release: ONE })).status, 202);
  await runsFromHome(folder, ONE);
  assert.equal(await settled(() => releaseOf(machine, "claude"), ONE, { timeout: 60000 }), ONE);
  assert.equal(await settled(() => releaseOf(machine, "codex"), ONE, { timeout: 60000 }), ONE);
});

test("§34 §35 three failed attempts end in one request for the person, and Align tries again", options, async (context) => {
  const machine = await machineWith(context, { claude: OLD });
  await machine.setPlans({ claude: { "plugin update prism@prism --scope user --json": { code: 1, stderr: "the network is down" } } });
  const { listing, post, connect, until, root } = await updatable(context, ONE, { machine });
  const attempts = () => changes(machine).filter((command) => command.includes("plugin update prism@prism")).length;
  await post("api/updates/permission", { allowed: true });
  assert.equal(await settled(attempts, 1, { timeout: 60000 }), 1);
  assert.equal(harness(await listing(), "claude-code").attention, null, "one failure asks nothing of the person");
  for (const wanted of [2, 3]) {
    await settled(async () => { if (attempts() < wanted) await connect(OLD, root); return attempts(); }, (count) => count >= wanted, { timeout: 60000, every: 500 });
    assert.ok(attempts() >= wanted, `attempt ${wanted} ran`);
  }
  const { attention } = harness(await until((value) => harness(value, "claude-code").attention !== null), "claude-code");
  assert.match(attention.reason, /the network is down/);
  assert.equal(attention.retry, true);
  assert.ok(Array.isArray(attention.steps));
  await connect(OLD, root);
  await pause(1500, "nothing can be awaited for an attempt that must not start");
  assert.equal(attempts(), 3);
  await machine.setPlans({});
  const retried = await post("api/updates/align", { harness: "claude-code" });
  assert.equal(retried.status, 200, retried.raw);
  assert.deepEqual(harness(await until((value) => harness(value, "claude-code").state === "same"), "claude-code"), { id: "claude-code", name: "Claude Code", release: ONE, state: "same", attention: null });
  assert.equal(machine.dialogs().length, 1, "the permission stands for the retry");
});

test("§35 a harness whose program is missing asks for the person at once, without a retry", options, async (context) => {
  const machine = await machineWith(context, { codex: ONE }, { harnesses: ["codex"] });
  const { listing, connect, until } = await updatable(context, ONE, { machine });
  assert.equal(harness(await listing(), "claude-code"), undefined);
  await connect(OLD, path.join(machine.folders["claude-code"], "plugins", "cache", "prism", "prism", OLD), { environment: { HOME: machine.home } });
  const entry = harness(await until((value) => harness(value, "claude-code") !== undefined), "claude-code");
  assert.deepEqual([entry.release, entry.state, entry.attention?.retry], [OLD, "differs", false]);
  assert.match(entry.attention.reason, /claude/);
});

test("§36 without the permission Align asks for that one change, and refuses a harness it cannot align", options, async (context) => {
  const machine = await machineWith(context, { claude: OLD, codex: ONE, agy: PREVIEW });
  const seeded = await updatable(context, ONE, { machine });
  await writeSettings(seeded.folder, { releaseUpdates: "off" });
  const { post } = seeded;
  for (const [id, status, code] of [["gemini-cli", 400, "unknown_harness"], ["codex", 409, "nothing_to_align"], ["antigravity", 409, "nothing_to_align"]]) {
    const refused = await post("api/updates/align", { harness: id });
    assert.deepEqual([refused.status, refused.body.code], [status, code], id);
  }
  assert.deepEqual(machine.dialogs(), []);
  const aligned = await post("api/updates/align", { harness: "claude-code" });
  assert.equal(aligned.status, 200, aligned.raw);
  assert.equal(await settled(() => releaseOf(machine, "claude"), ONE), ONE);
  assert.equal(machine.dialogs().length, 1);
  assert.ok(machine.dialogs()[0].text.startsWith("Set up the Prism plugin"), machine.dialogs()[0].text);
});
