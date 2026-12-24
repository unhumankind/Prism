import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { exists } from "./fixtures/personal-server.mjs";
import { CHECKOUT, pluginCopy, runFrom } from "./fixtures/plugin-release.mjs";
import { removeLast } from "./fixtures/teardown.mjs";
import { channel, fakeGitHub, HEAD, output, PULL_REQUEST, readJson, RELEASE, REPOSITORY, SHA, stableInstalled, SUCCESS, switchMachine, VERSION } from "./fixtures/channel-switch.mjs";
import { writePreviewCatalog } from "../../scripts/release-package.mjs";

// Frozen acceptance tests of the channel-switch slice of pull-request-previews/preview-channel: the stable plugin's
// `channel pr <N>` and `channel stable` commands against a stand-in GitHub and stub Claude Code and Codex programs.
// Store preparation has its own file, channel-store-prep.test.mjs.

const CATALOGS = [[".claude-plugin", "marketplace.json"], [".agents", "plugins", "marketplace.json"]];

/** What a refused switch leaves: no harness change, no catalog, no record, no preview folder. */
async function assertNothingChanged(machine) {
  assert.deepEqual(machine.changes(), [], "no harness command changed anything");
  assert.equal(await exists(path.join(machine.folder.directory, "prism-preview")), false, "no catalog was written");
  assert.equal(await exists(path.join(machine.folder.directory, "preview-switch.json")), false, "no switch record was written");
  assert.equal(await exists(machine.preview), false, "no preview folder was made");
}

test("§10: the channel command refuses a malformed command line with its usage and exit code 2", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  for (const args of [[], ["pr"], ["pr", "abc"], ["pr", "0"], ["pr", "-3"], ["pr", "745", "extra"], ["beta"], ["stable", "now"]]) {
    const result = await channel(machine, args);
    assert.equal(result.code, 2, `channel ${args.join(" ")} exits 2`);
    assert.match(output(result), /channel pr <number>/);
    assert.match(output(result), /channel stable/);
  }
  const help = await channel(machine, ["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /channel pr <number>/);
  const usage = await runFrom(CHECKOUT, { args: ["--help"], env: machine.env });
  assert.match(usage.stdout, /channel pr <number>/, "prism's own usage lists the channel command");
  assert.deepEqual(github.requests, [], "no GitHub request was made");
  await assertNothingChanged(machine);
});

test("§10: the channel command run from a preview plugin refuses and names the stable Prism", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const root = await pluginCopy(t, VERSION());
  await writeFile(path.join(root, "channel.json"), `${JSON.stringify({ schemaVersion: 1, channel: "preview", release: RELEASE, pullRequest: PULL_REQUEST, build: 2, version: VERSION() })}\n`);
  for (const args of [["pr", String(PULL_REQUEST)], ["stable"]]) {
    const result = await channel(machine, args, { root });
    assert.equal(result.code, 2, `channel ${args.join(" ")} from a preview exits 2`);
    assert.match(output(result), /stable Prism/);
  }
  assert.deepEqual(github.requests, []);
  assert.deepEqual(machine.commands(), [], "no harness program ran");
});

test("§11 §12: a pull request without a successful preview changes nothing and says why", async (t) => {
  const cases = [
    { name: "never requested", github: { statuses: { [HEAD]: [{ context: "CI gate", state: "success", description: "ok" }] } }, message: new RegExp(`preview of #${PULL_REQUEST} was never requested`) },
    { name: "still building", github: { statuses: { [HEAD]: [{ context: "Preview", state: "pending", description: `Building the preview of #${PULL_REQUEST}.` }, SUCCESS()] } }, message: new RegExp(`preview of #${PULL_REQUEST} is still building`) },
    { name: "failed", github: { statuses: { [HEAD]: [{ context: "Preview", state: "failure", description: `The preview of #${PULL_REQUEST} did not build or install.` }] } }, message: new RegExp(`preview of #${PULL_REQUEST} failed to build: The preview of #${PULL_REQUEST} did not build or install\\.`) },
    { name: "errored", github: { statuses: { [HEAD]: [{ context: "Preview", state: "error", description: "Runner lost." }] } }, message: new RegExp(`preview of #${PULL_REQUEST} failed to build: Runner lost\\.`) },
    { name: "no pull request", github: { pulls: {} }, message: new RegExp(`no pull request #${PULL_REQUEST} in ${REPOSITORY}`) },
    { name: "GitHub fails", github: { status: 500 }, message: new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`) },
    { name: "unreadable status", github: { statuses: { [HEAD]: [{ context: "Preview", state: "success", description: "something else" }] } }, message: new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`) },
    { name: "unknown commit", github: { commits: {} }, message: new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`) },
    { name: "commit not the preview branch's tip", github: { branches: { [`preview/pr-${PULL_REQUEST}`]: "c".repeat(40) } }, message: new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`) },
    { name: "no preview branch", github: { branches: {} }, message: new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`) },
    { name: "preview branch unreadable", github: { branches: { [`preview/pr-${PULL_REQUEST}`]: 500 } }, message: new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`) }
  ];
  for (const { name, github: plan, message } of cases) {
    await t.test(name, async (t) => {
      const github = await fakeGitHub(t, plan);
      const machine = await switchMachine(t, { github });
      await stableInstalled(machine);
      const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
      assert.equal(result.code, 1, output(result));
      assert.match(output(result), message);
      assert.deepEqual(machine.commands(), [], "no harness program ran before the status was read");
      await assertNothingChanged(machine);
      assert.equal(machine.state("claude").plugins["prism@prism"].enabled, true, "stable stays enabled");
    });
  }
  await t.test("GitHub unreachable", async (t) => {
    const machine = await switchMachine(t, { github: { url: "http://127.0.0.1:9" } });
    const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
    assert.equal(result.code, 1);
    assert.match(output(result), new RegExp(`could not read the preview of #${PULL_REQUEST} from GitHub`));
    await assertNothingChanged(machine);
  });
});

test("§11: the switch reads the pull request, its head's Preview status, the commit, and the preview branch's tip, with a token when one is set", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const result = await channel(machine, ["pr", String(PULL_REQUEST)], { env: { GH_TOKEN: "token-from-gh", GITHUB_TOKEN: "token-from-actions" } });
  assert.equal(result.code, 0, output(result));
  const paths = github.requests.map((request) => new URL(request.url, "http://localhost").pathname);
  assert.ok(paths.includes(`/repos/${REPOSITORY}/pulls/${PULL_REQUEST}`), "the pull request was read");
  assert.ok(paths.some((route) => route.startsWith(`/repos/${REPOSITORY}/commits/${HEAD}/status`)), "the head's statuses were read");
  assert.ok(paths.includes(`/repos/${REPOSITORY}/commits/${SHA.slice(0, 12)}`), "the short commit was resolved");
  assert.ok(paths.includes(`/repos/${REPOSITORY}/branches/preview%2Fpr-${PULL_REQUEST}`), "the preview branch's tip was read");
  assert.ok(github.requests.every((request) => request.method === "GET"), "GitHub is only read");
  assert.ok(github.requests.every((request) => request.authorization === "Bearer token-from-gh"), "GH_TOKEN is sent before GITHUB_TOKEN");
});

test("§15 §16 §18 §20: a switch writes the preview catalog, moves both harnesses to the preview, and records it", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const configBefore = await readFile(machine.codexConfig, "utf8");
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 0, output(result));
  const catalog = path.join(machine.folder.directory, "prism-preview");
  const expected = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-expected-catalog-")));
  removeLast(t, expected);
  await writePreviewCatalog(expected, CHECKOUT, REPOSITORY, PULL_REQUEST, SHA);
  for (const file of CATALOGS) assert.equal(await readFile(path.join(catalog, ...file), "utf8"), await readFile(path.join(expected, ...file), "utf8"), `${file.join("/")} is the preview catalog`);
  assert.deepEqual(machine.changes().filter((command) => command.startsWith("claude ")), [
    `claude plugin marketplace add ${catalog} --json`,
    "claude plugin marketplace update prism-preview --json",
    "claude plugin disable prism@prism --scope user --json",
    "claude plugin install prism@prism-preview --scope user --json"
  ]);
  assert.deepEqual(machine.changes().filter((command) => command.startsWith("codex ")), [
    `codex plugin marketplace add ${catalog} --json`,
    "codex plugin add prism@prism-preview --json"
  ]);
  const claude = machine.state("claude").plugins;
  assert.deepEqual(claude["prism@prism-preview"], { release: VERSION(), enabled: true });
  assert.equal(claude["prism@prism"].enabled, false);
  const config = await readFile(machine.codexConfig, "utf8");
  assert.equal(config.split("\n").filter((line) => !/^enabled = /.test(line) && !line.startsWith('[plugins."prism@prism-preview"]') && line !== "").join("\n"), configBefore.split("\n").filter((line) => !/^enabled = /.test(line) && line !== "").join("\n"), "config.toml keeps every other line");
  assert.match(config, /\[plugins\."prism@prism"\]\nenabled = false\n/, "Codex's stable plugin is disabled in config.toml");
  assert.match(config, /\[plugins\."other@elsewhere"\]\nenabled = true\n/, "other plugins keep their setting");
  assert.deepEqual(await readJson(path.join(machine.folder.directory, "preview-switch.json")), {
    schemaVersion: 1, pullRequest: PULL_REQUEST, version: VERSION(), commit: SHA,
    harnesses: { "claude-code": { stableDisabled: true }, codex: { stableDisabled: true } }
  });
  assert.match(output(result), /Claude Code/);
  assert.match(output(result), /Codex/);
  assert.match(output(result), new RegExp(`New sessions get Prism ${VERSION().replace(/\./g, "\\.")}, the preview of #${PULL_REQUEST}; sessions that run now stay on the Prism they started with until they end\\.`));
});

test("§16 §20: a switch to a newer build updates the preview, leaves the disabled stable plugin as it is, and never says open sessions run stable Prism", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  await machine.setPlans({ versions: { [SHA]: VERSION(1) } });
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  await machine.setPlans({ versions: { [SHA]: VERSION(2) } });
  const before = machine.changes().length;
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 0, output(result));
  const later = machine.changes().slice(before);
  assert.ok(later.includes("claude plugin update prism@prism-preview --scope user --json"), "Claude Code updates the installed preview");
  assert.ok(!later.some((command) => /disable|enable prism@prism /.test(command)), "the stable plugin is not touched again");
  assert.ok(later.includes("codex plugin add prism@prism-preview --json"));
  assert.equal(machine.state("claude").plugins["prism@prism-preview"].release, VERSION(2));
  assert.match(await readFile(machine.codexConfig, "utf8"), /\[plugins\."prism@prism"\]\nenabled = false\n/);
  assert.equal((await readJson(path.join(machine.folder.directory, "preview-switch.json"))).harnesses["claude-code"].stableDisabled, true, "the record still says the switch disabled stable");
  assert.match(output(result), /sessions that run now stay on the Prism they started with until they end\./);
  assert.doesNotMatch(output(result), /stay on stable Prism/, "open sessions run the earlier preview, not stable Prism");
});

test("§16: Codex's prism-preview marketplace from another folder is removed before the catalog is added", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const codex = machine.state("codex");
  codex.marketplaces["prism-preview"] = { source: "/elsewhere/prism-preview" };
  await machine.setState("codex", codex);
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 0, output(result));
  const changes = machine.changes().filter((command) => command.startsWith("codex "));
  assert.equal(changes[0], "codex plugin marketplace remove prism-preview");
  assert.equal(machine.state("codex").plugins["prism@prism-preview"].release, VERSION());
});

test("§16 §20: a harness whose program is missing is skipped and named, and no harness at all refuses", async (t) => {
  await t.test("only Claude Code", async (t) => {
    const github = await fakeGitHub(t);
    const machine = await switchMachine(t, { github, harnesses: ["claude"] });
    await stableInstalled(machine, { codex: false });
    const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
    assert.equal(result.code, 0, output(result));
    assert.match(output(result), /Codex was not found/);
    assert.deepEqual(Object.keys((await readJson(path.join(machine.folder.directory, "preview-switch.json"))).harnesses), ["claude-code"]);
  });
  await t.test("neither", async (t) => {
    const github = await fakeGitHub(t);
    const machine = await switchMachine(t, { github, harnesses: [] });
    const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
    assert.equal(result.code, 1);
    assert.match(output(result), /Neither Claude Code nor Codex was found/);
    await assertNothingChanged(machine);
  });
});

test("§17 §20: a preview that fails to install leaves the stable plugin enabled in that harness and the other harness still switches", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  await machine.setPlans({ claude: { "plugin install prism@prism-preview --scope user": { code: 1, stderr: "Failed to clone repository" } } });
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 1, output(result));
  assert.match(output(result), /Failed to clone repository/);
  const claudeChanges = machine.changes().filter((command) => command.startsWith("claude "));
  assert.equal(claudeChanges.at(-1), "claude plugin enable prism@prism --scope user --json", "stable is enabled again");
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, true);
  assert.equal(machine.state("claude").plugins["prism@prism-preview"], undefined);
  assert.equal(machine.state("codex").plugins["prism@prism-preview"].release, VERSION(), "Codex still switched");
  assert.equal((await readJson(path.join(machine.folder.directory, "preview-switch.json"))).harnesses["claude-code"], undefined, "the record lists only switched harnesses");
  assert.match(output(result), new RegExp(`New sessions in Codex get Prism ${VERSION().replace(/\./g, "\\.")}, the preview of #${PULL_REQUEST}; sessions that run now stay on the Prism they started with until they end\\.`), "§20: the moved harnesses are named");
  await t.test("Codex", async (t) => {
    const github = await fakeGitHub(t);
    const codexMachine = await switchMachine(t, { github, harnesses: ["codex"] });
    await stableInstalled(codexMachine, { claude: false });
    await codexMachine.setPlans({ codex: { "plugin add prism@prism-preview": { code: 1, stderr: "Error: git clone failed" } } });
    const failed = await channel(codexMachine, ["pr", String(PULL_REQUEST)]);
    assert.equal(failed.code, 1);
    assert.match(output(failed), /git clone failed/);
    assert.match(await readFile(codexMachine.codexConfig, "utf8"), /\[plugins\."prism@prism"\]\nenabled = true\n/, "Codex's stable plugin is enabled again");
  });
});

test("§21: channel stable removes the preview and re-enables the stable plugin the switch disabled", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  const before = machine.changes().length;
  const read = github.requests.length;
  const result = await channel(machine, ["stable"]);
  assert.equal(result.code, 0, output(result));
  assert.equal(github.requests.length, read, "channel stable reads nothing from GitHub");
  assert.deepEqual(machine.changes().slice(before), [
    "claude plugin uninstall prism@prism-preview --scope user --json",
    "claude plugin enable prism@prism --scope user --json",
    "codex plugin remove prism@prism-preview --json"
  ]);
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, true);
  assert.equal(machine.state("claude").plugins["prism@prism-preview"], undefined);
  assert.match(await readFile(machine.codexConfig, "utf8"), /\[plugins\."prism@prism"\]\nenabled = true\n/);
  assert.equal(await exists(path.join(machine.folder.directory, "preview-switch.json")), false, "the record is removed");
  assert.match(output(result), new RegExp(`Back on stable Prism ${RELEASE.replace(/\./g, "\\.")}`));
  assert.match(output(result), /sessions that run now stay on the preview until they end/);
});

test("§21: channel stable keeps a stable plugin disabled that the person had disabled before the switch", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github, harnesses: ["claude"] });
  await stableInstalled(machine, { codex: false, enabled: false });
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  assert.equal((await readJson(path.join(machine.folder.directory, "preview-switch.json"))).harnesses["claude-code"].stableDisabled, false);
  const result = await channel(machine, ["stable"]);
  assert.equal(result.code, 0, output(result));
  assert.ok(!machine.changes().some((command) => command.startsWith("claude plugin enable")), "the person's choice stays");
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, false);
});

test("§21: channel stable without a record removes an installed preview and enables a disabled stable plugin", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github, harnesses: ["claude"] });
  await machine.setState("claude", { marketplaces: {}, plugins: { "prism@prism": { release: RELEASE, enabled: false }, "prism@prism-preview": { release: VERSION(), enabled: true } } });
  const result = await channel(machine, ["stable"]);
  assert.equal(result.code, 0, output(result));
  assert.deepEqual(machine.changes(), ["claude plugin uninstall prism@prism-preview --scope user --json", "claude plugin enable prism@prism --scope user --json"]);
});

test("§21: channel stable with no preview anywhere changes nothing", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const result = await channel(machine, ["stable"]);
  assert.equal(result.code, 0, output(result));
  assert.match(output(result), /No harness runs a preview/);
  assert.deepEqual(machine.changes(), []);
});

test("§21: channel stable that fails in a harness exits 1, names the failure, and keeps the record", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github, harnesses: ["claude"] });
  await stableInstalled(machine, { codex: false });
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  await machine.setPlans({ claude: { "plugin uninstall prism@prism-preview --scope user": { code: 1, stderr: "settings are locked" } } });
  const result = await channel(machine, ["stable"]);
  assert.equal(result.code, 1);
  assert.match(output(result), /settings are locked/);
  assert.equal(await exists(path.join(machine.folder.directory, "preview-switch.json")), true);
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, false, "stable is not enabled beside the preview that stayed");
});
