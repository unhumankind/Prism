import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fakeServer, hostEnv, stateFolder } from "./fixtures/personal-server.mjs";
import { runFrom } from "./fixtures/plugin-release.mjs";
import { POSIX, harnessMachine, readmeInstall } from "./fixtures/harness-tools.mjs";
import { cachedPlugin, contextLines, promptInput, published, readCheck, releaseSource, writeCheck } from "./fixtures/release-source.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// While the desktop app started the personal server, which runs the release bundled with the app, a turn start installs no release into
// its harness in the background and tells no release sentence of its own; the lookup still serves the review app, and once that server
// is gone, the background install goes on as before. Contract: the background-install-desktop fix slice's contract.

const skip = POSIX ? false : "the stub harnesses are POSIX scripts";
const START = "1.0.0";
const NEXT = "1.1.0";
const releaseLines = (lines) => lines.filter((line) => /^Prism (release|could not install)/.test(line));
const installed = (record) => record?.installs?.["claude-code"] ?? null;
const changes = (machine) => machine.commands().filter((line) => !line.includes(" list"));

// A computer with stub harnesses whose Claude Code folder holds the plugin of START in its cache, a release host that answers NEXT, and
// the person's releaseUpdates setting.
async function machineWith(context, { setting = "automatic", desktop = true } = {}) {
  const machine = await harnessMachine(context, { harnesses: ["claude", "codex"], claudeFolder: "claude-config" });
  await machine.setState("claude", readmeInstall(START));
  const root = await cachedPlugin(context, machine.folders["claude-code"], START);
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(folder.directory, "personal-settings.json"), `${JSON.stringify({ schemaVersion: 1, settings: { releaseUpdates: { value: setting, source: "chosen" } } })}\n`, { mode: 0o600 });
  const server = desktop ? await fakeServer(context, folder, { pluginVersion: START, startedBy: "desktop" }) : null;
  const env = hostEnv(folder, { ...machine.env, ...source.env, PRISM_REVIEW_APP: "off" });
  const turn = (session = "desktop-install") => runFrom(root, { hook: "keep-release-current", input: promptInput(session, folder.parent), env, cwd: folder.parent });
  const command = () => runFrom(root, { args: ["release-update"], env, cwd: folder.parent });
  return { machine, root, source, folder, server, env, turn, command };
}

test("1 3 under automatic, while the desktop app started the personal server, a turn start installs nothing and tells no release sentence", { skip }, async (context) => {
  const { machine, folder, turn } = await machineWith(context);
  const first = await turn();
  assert.equal(first.code, 0, first.stderr);
  await settled(() => readCheck(folder.directory), (value) => value?.latest === NEXT);
  for (let index = 0; index < 2; index += 1) {
    const hook = await turn();
    assert.equal(hook.code, 0, hook.stderr);
    assert.deepEqual(releaseLines(contextLines(hook.stdout)), []);
  }
  await pause(1500, "nothing can be awaited for an install that must not start");
  assert.equal(machine.state("claude").plugin.release, START);
  assert.deepEqual(changes(machine), [], changes(machine).join("\n"));
  assert.equal(installed(await readCheck(folder.directory)), null, "no install is recorded");
});

test("1 2 the release-update command itself installs nothing while the desktop app's server runs, and still looks up", { skip }, async (context) => {
  const { machine, folder, source, command } = await machineWith(context);
  const run = await command();
  assert.equal(run.code, 0, run.stderr);
  const record = await readCheck(folder.directory);
  assert.equal(record?.latest, NEXT, "the lookup still serves the review app");
  assert.equal(source.requests(), 1);
  assert.equal(installed(record), null);
  assert.equal(machine.state("claude").plugin.release, START);
  assert.deepEqual(changes(machine), [], changes(machine).join("\n"));
});

test("3 under tell me, while the desktop app started the personal server, the session hears no release sentence", { skip }, async (context) => {
  const { machine, folder, turn } = await machineWith(context, { setting: "tell-me" });
  assert.equal((await turn()).code, 0);
  await settled(() => readCheck(folder.directory), (value) => value?.latest === NEXT);
  assert.deepEqual(releaseLines(contextLines((await turn()).stdout)), []);
  assert.equal(machine.state("claude").plugin.release, START);
});

test("1 once the desktop app's server is gone, the background install goes on", { skip }, async (context) => {
  const { machine, folder, server, turn } = await machineWith(context);
  const record = await (async () => { await turn(); return settled(() => readCheck(folder.directory), (value) => value?.latest === NEXT); })();
  await pause(500, "an install that must not start has nothing to await");
  assert.deepEqual(changes(machine), []);
  await server.stop();
  await writeCheck(folder.directory, { ...record, checkedAt: "2000-01-01T00:00:00.000Z" });
  assert.equal((await turn()).code, 0);
  const after = await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "installed");
  assert.equal(installed(after)?.release, NEXT);
  assert.equal(machine.state("claude").plugin.release, NEXT);
});

test("1 a record that names the desktop app but whose server stopped long ago does not hold the install", { skip }, async (context) => {
  const { machine, folder, turn } = await machineWith(context, { desktop: false });
  await writeFile(path.join(folder.directory, "review-app.json"), `${JSON.stringify({ protocol: 2, port: 9, controlToken: "gone", viewerToken: "gone", pid: 2147483646, pluginVersion: START, startedBy: "desktop", startedAt: "2026-12-01T00:00:00.000Z" })}\n`, { mode: 0o600 });
  assert.equal((await turn()).code, 0);
  await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "installed");
  assert.equal(machine.state("claude").plugin.release, NEXT);
});
