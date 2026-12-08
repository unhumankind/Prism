import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { hostEnv, stateFolder } from "./fixtures/personal-server.mjs";
import { runFrom } from "./fixtures/plugin-release.mjs";
import { CATALOG_REF, POSIX, harnessMachine, readmeInstall } from "./fixtures/harness-tools.mjs";
import { cachedPlugin, contextLines, promptInput, published, readCheck, releaseSource, writeCheck } from "./fixtures/release-source.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// Where release updates are automatic, the release-update command that a turn start begins installs a newer release into the harness
// whose plugin cache holds the plugin that runs it, in the background, through the same pinned catalog as Settings > Harnesses, also
// after an earlier alignment; a harness it cannot change, a failed install, and a newer release under "tell me" are told to the session
// once, and a preview is left alone. Contract: the keep-sessions-current scope, clauses 8 to 12.

const skip = POSIX ? false : "the stub harnesses are POSIX scripts";
const START = "1.0.0";
const NEXT = "1.1.0";
const AVAILABLE = `Prism release ${NEXT} is available, and this session runs release ${START}. Update every harness from Settings in Prism's review app, or set your personal setting releaseUpdates to automatic.`;
const CANNOT = new RegExp(`^Prism release ${NEXT.replace(/\./g, "\\.")} is available, and this session runs release ${START.replace(/\./g, "\\.")}, but Prism cannot install it into this harness, because (.+)\\. Install release ${NEXT.replace(/\./g, "\\.")} of the Prism plugin with this harness's own plugin commands, then start a new session\\.$`);
const FAILED = new RegExp(`^Prism could not install release ${NEXT.replace(/\./g, "\\.")} into Claude Code: .+\\.$`);
const releaseLines = (lines) => lines.filter((line) => /^Prism (release|could not install)/.test(line));

// A machine with stub harnesses whose Claude Code folder holds the plugin of `release` in its cache, and a release host that answers NEXT.
async function machineWith(context, { release = START, harnesses = ["claude", "codex"], cloud = true, settings = null, state = readmeInstall(START) } = {}) {
  const machine = await harnessMachine(context, { harnesses, claudeFolder: "claude-config" });
  if (state) await machine.setState("claude", state);
  const root = await cachedPlugin(context, machine.folders["claude-code"], release);
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  if (settings) {
    await mkdir(folder.directory, { recursive: true, mode: 0o700 });
    await writeFile(path.join(folder.directory, "personal-settings.json"), `${JSON.stringify({ schemaVersion: 1, settings })}\n`, { mode: 0o600 });
  }
  const env = hostEnv(folder, { ...machine.env, ...source.env, PRISM_REVIEW_APP: "off", ...(cloud ? { CLAUDE_CODE_REMOTE: "true" } : {}) });
  const turn = (session = "release-install") => runFrom(root, { hook: "keep-release-current", input: promptInput(session, folder.parent), env, cwd: folder.parent });
  return { machine, root, source, folder, env, turn };
}

const catalogFile = (folder) => path.join(folder.directory, "harness-catalog", "claude-code", ".claude-plugin", "marketplace.json");
const installed = (record) => record?.installs?.["claude-code"] ?? null;

test("8 in a cloud session the turn start installs the newer release into its harness in the background, with no confirmation", { skip }, async (context) => {
  const { machine, source, folder, turn } = await machineWith(context);
  source.hold();
  const hook = await turn();
  assert.equal(hook.code, 0, hook.stderr);
  assert.equal(await settled(() => source.requests(), 1), 1);
  assert.equal(machine.state("claude").plugin.release, START, "the turn did not wait for the install");
  source.free();
  const record = await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "installed");
  assert.deepEqual({ ...installed(record), at: typeof installed(record)?.at }, { release: NEXT, outcome: "installed", failure: null, at: "string" });
  assert.equal(machine.state("claude").plugin.release, NEXT);
  const catalog = JSON.parse(await readFile(catalogFile(folder), "utf8"));
  assert.equal(catalog.plugins[0].source.ref, CATALOG_REF(NEXT));
  assert.ok(machine.commands().some((line) => line.startsWith(`claude plugin marketplace add ${path.dirname(path.dirname(catalogFile(folder)))}`)), machine.commands().join("\n"));
  assert.deepEqual(machine.dialogs(), [], "an automatic install asks no confirmation");
  assert.equal(machine.commands().filter((line) => line.startsWith("codex")).length, 0, "only the harness of the plugin that ran changes");
});

test("9 a harness aligned to a release earlier moves to the newer release too", { skip }, async (context) => {
  const machine = await harnessMachine(context, { claudeFolder: "claude-config" });
  const folder = await stateFolder(context);
  const catalog = path.join(folder.directory, "harness-catalog", "claude-code");
  await mkdir(path.join(catalog, ".claude-plugin"), { recursive: true, mode: 0o700 });
  await writeFile(path.join(catalog, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "prism", owner: { name: "Prism" }, plugins: [{ name: "prism", source: { source: "github", repo: "RumyantsevMichael/Prism", ref: CATALOG_REF(START) } }] }));
  await machine.setState("claude", { marketplace: { source: catalog }, plugin: { release: START, enabled: true } });
  const root = await cachedPlugin(context, machine.folders["claude-code"], START);
  const source = await releaseSource(context, published(NEXT));
  const env = hostEnv(folder, { ...machine.env, ...source.env, PRISM_REVIEW_APP: "off", CLAUDE_CODE_REMOTE: "true" });
  const hook = await runFrom(root, { hook: "keep-release-current", input: promptInput("aligned", folder.parent), env, cwd: folder.parent });
  assert.equal(hook.code, 0, hook.stderr);
  await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "installed");
  assert.equal(machine.state("claude").plugin.release, NEXT);
  assert.equal(JSON.parse(await readFile(catalogFile(folder), "utf8")).plugins[0].source.ref, CATALOG_REF(NEXT));
});

test("11 under tell me on a computer nothing is installed and the session hears of the newer release once", { skip }, async (context) => {
  const { machine, folder, turn } = await machineWith(context, { cloud: false });
  assert.equal((await turn()).code, 0);
  await settled(() => readCheck(folder.directory), (value) => value?.latest === NEXT);
  const second = await turn();
  assert.deepEqual(releaseLines(contextLines(second.stdout)), [AVAILABLE]);
  assert.deepEqual(releaseLines(contextLines((await turn()).stdout)), [], "once per session");
  assert.deepEqual(releaseLines(contextLines((await turn("another-session")).stdout)), [AVAILABLE], "each session hears it once");
  assert.equal(machine.state("claude").plugin.release, START);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0, machine.commands().join("\n"));
});

test("11 a harness whose program Prism cannot run, or that Prism does not know, is told how to install the release", { skip }, async (context) => {
  const missing = await machineWith(context, { harnesses: ["codex"], state: null });
  assert.equal((await missing.turn()).code, 0);
  await settled(() => readCheck(missing.folder.directory), (value) => value?.latest === NEXT);
  const lines = releaseLines(contextLines((await missing.turn()).stdout));
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.match(lines[0], CANNOT);

  const unknown = await harnessMachine(context);
  const folder = await stateFolder(context);
  const source = await releaseSource(context, published(NEXT));
  const parent = path.join(unknown.parent, "elsewhere");
  const root = await cachedPlugin(context, parent, START);
  const env = hostEnv(folder, { ...unknown.env, ...source.env, PRISM_REVIEW_APP: "off", CLAUDE_CODE_REMOTE: "true" });
  const turn = () => runFrom(root, { hook: "keep-release-current", input: promptInput("unknown", folder.parent), env, cwd: folder.parent });
  assert.equal((await turn()).code, 0);
  await settled(() => readCheck(folder.directory), (value) => value?.latest === NEXT);
  const told = releaseLines(contextLines((await turn()).stdout));
  assert.equal(told.length, 1, JSON.stringify(told));
  assert.equal(CANNOT.exec(told[0])?.[1], "Prism does not know this harness");
});

test("10 11 a failed install is recorded, told once, and tried again only after the next lookup", { skip }, async (context) => {
  const { machine, folder, turn } = await machineWith(context);
  const catalog = path.dirname(path.dirname(catalogFile(folder)));
  await machine.setPlans({ claude: { [`plugin marketplace add ${catalog} --json`]: { code: 1, stderr: "Error: the marketplace cannot be added" } } });
  assert.equal((await turn()).code, 0);
  const record = await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "failed");
  assert.equal(installed(record)?.release, NEXT);
  assert.match(installed(record)?.failure ?? "", /the marketplace cannot be added/);
  const lines = releaseLines(contextLines((await turn()).stdout));
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.match(lines[0], FAILED);
  const attempts = () => machine.commands().filter((line) => line.startsWith("claude plugin marketplace add")).length;
  await turn();
  await pause(1500, "nothing can be awaited for an install that must not start again");
  assert.equal(attempts(), 1, "no new attempt within the hour");
  await machine.setPlans({});
  await writeCheck(folder.directory, { ...record, checkedAt: "2000-01-01T00:00:00.000Z" });
  await turn();
  await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "installed");
  assert.equal(machine.state("claude").plugin.release, NEXT);
});

test("12 a plugin of a preview installs nothing and says nothing of releases", { skip }, async (context) => {
  const preview = "1.0.0-pr.7.1";
  const { machine, source, turn } = await machineWith(context, { release: preview, state: readmeInstall(preview) });
  for (let index = 0; index < 2; index += 1) {
    const hook = await turn();
    assert.equal(hook.code, 0, hook.stderr);
    assert.deepEqual(releaseLines(contextLines(hook.stdout)), []);
  }
  await pause(1500, "nothing can be awaited for an install that must not start");
  assert.equal(machine.state("claude").plugin.release, preview);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
  assert.ok(source.requests() <= 1);
});
