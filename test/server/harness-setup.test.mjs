import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { pluginCopy, startAppFrom } from "./fixtures/plugin-release.mjs";
import { POSIX, RELEASE, harnessMachine, pageRequest, readSetup, readmeInstall, seedSetup, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { settled } from "./fixtures/wait.mjs";

// The personal server reads which Prism plugin each harness on this machine has, and installs or aligns the plugin of its own release
// into each harness the person names, only after the person confirms the exact commands outside the browser.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const OLD = "0.0.1";
const LIST = { claude: ["claude plugin list --json"], codex: ["codex plugin list --json --marketplace prism", "codex plugin marketplace list --json"], agy: ["agy plugin list --json"] };
const catalogOf = (folder, id) => path.join(folder.directory, "harness-catalog", id);
const claudeSteps = (catalog, installed, release = RELEASE) => [
  ["claude", "plugin", "marketplace", "add", catalog, "--json"],
  ["claude", "plugin", "marketplace", "update", "prism", "--json"],
  installed ? ["claude", "plugin", "update", "prism@prism", "--scope", "user", "--json"] : ["claude", "plugin", "install", "prism@prism", "--scope", "user", "--json"]
];
const codexSteps = (catalog, removeFirst) => [
  ...(removeFirst ? [["codex", "plugin", "marketplace", "remove", "prism"]] : []),
  ["codex", "plugin", "marketplace", "add", catalog, "--json"],
  ["codex", "plugin", "add", "prism@prism", "--json"]
];
const agySteps = (catalog, enable = false) => [
  ["agy", "plugin", "install", path.join(catalog, "prism")],
  ...(enable ? [["agy", "plugin", "enable", "prism"]] : [])
];
const word = (arg) => (arg === "" || /[\s"]/.test(arg) ? `"${arg}"` : arg);
const line = (command) => command.map(word).join(" ");

async function served(context, machine, { setup = null, plugin = null } = {}) {
  const folder = await stateFolder(context);
  if (setup) await seedSetup(folder, setup);
  const discovery = plugin ? await startAppFrom(plugin, folder, machine.env) : await startApp(folder, machine.env);
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const read = () => pageRequest(discovery, "api/harnesses", { headers });
  const align = (harnesses, release = RELEASE, extra = {}) => pageRequest(discovery, "api/harnesses/align", { method: "POST", headers, body: { harnesses, release }, ...extra });
  return { folder, discovery, headers, read, align };
}

test("§1 §2 the listing names each harness in order with its folder, its Prism plugin, and the exact commands of the change it offers", { skip }, async (context) => {
  const machine = await harnessMachine(context, { claudeFolder: "claude-config" });
  await machine.setState("claude", readmeInstall(OLD));
  const { folder, read } = await served(context, machine);
  const answer = await read();
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body, {
    release: RELEASE,
    updatedFrom: null,
    offer: true,
    harnesses: [
      { id: "claude-code", name: "Claude Code", folder: machine.folders["claude-code"], state: "other-release", plugin: { release: OLD, enabled: true }, installedByPrism: false, reason: null, change: { to: RELEASE, commands: claudeSteps(catalogOf(folder, "claude-code"), true) } },
      { id: "codex", name: "Codex", folder: machine.folders.codex, state: "not-installed", plugin: null, installedByPrism: false, reason: null, change: { to: RELEASE, commands: codexSteps(catalogOf(folder, "codex"), false) } },
      { id: "antigravity", name: "Antigravity", folder: machine.folders.antigravity, state: "not-installed", plugin: null, installedByPrism: false, reason: null, change: { to: RELEASE, commands: agySteps(catalogOf(folder, "antigravity"), false) } }
    ]
  });
});

test("§2 a harness of the server's release is aligned and offers nothing, and the folders default to ~/.claude, ~/.codex, and ~/.gemini/config", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(RELEASE, { enabled: false }));
  await machine.setState("codex", readmeInstall(RELEASE));
  await machine.setState("agy", readmeInstall(RELEASE));
  const { read } = await served(context, machine);
  const { body } = await read();
  assert.equal(body.offer, false);
  assert.deepEqual(body.harnesses.map(({ id, folder, state, plugin, change }) => ({ id, folder, state, plugin, change })), [
    { id: "claude-code", folder: path.join(machine.home, ".claude"), state: "aligned", plugin: { release: RELEASE, enabled: false }, change: null },
    { id: "codex", folder: path.join(machine.home, ".codex"), state: "aligned", plugin: { release: RELEASE, enabled: true }, change: null },
    { id: "antigravity", folder: path.join(machine.home, ".gemini", "config"), state: "aligned", plugin: { release: RELEASE, enabled: true }, change: null }
  ]);
});

test("§2 a harness without its program is unavailable with the reason, and one whose list cannot be read is unreadable", { skip }, async (context) => {
  const machine = await harnessMachine(context, { harnesses: ["claude"] });
  await machine.setPlans({ claude: { "plugin list --json": { stdout: "not json\n" } } });
  const { read } = await served(context, machine);
  const { body } = await read();
  assert.deepEqual(body.harnesses.map(({ id, state, plugin, reason, change }) => ({ id, state, plugin, reason, change })), [
    { id: "claude-code", state: "unreadable", plugin: null, reason: "Prism cannot read which Prism plugin Claude Code has: its plugin list is not JSON.", change: null },
    { id: "codex", state: "unavailable", plugin: null, reason: "Codex was not found: no codex executable on PATH.", change: null },
    { id: "antigravity", state: "unavailable", plugin: null, reason: "Antigravity was not found: no agy executable on PATH.", change: null }
  ]);
  await machine.setPlans({ claude: { "plugin list --json": { code: 3, stderr: "first\nnot signed in" } } });
  assert.equal((await read()).body.harnesses[0].reason, "Prism cannot read which Prism plugin Claude Code has: claude plugin list --json failed: not signed in.");
});

test("§2 the listing needs the viewer token and a write session", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  const { discovery } = await served(context, machine);
  assert.equal((await pageRequest(discovery, "api/harnesses")).status, 403);
  assert.equal((await pageRequest(discovery, "api/harnesses")).body.code, "write_forbidden");
  const wrong = await fetch(`http://127.0.0.1:${discovery.port}/session/not-the-token/api/harnesses`);
  assert.equal(wrong.status, 404);
  assert.deepEqual(machine.commands(), [], "a refused read runs no harness program");
});

test("§3 reading the harnesses runs only their list commands and changes no harness", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setState("codex", readmeInstall(OLD));
  await machine.setState("agy", readmeInstall(OLD));
  const before = [machine.state("claude"), machine.state("codex"), machine.state("agy")];
  const { folder, read } = await served(context, machine);
  await read();
  await read();
  assert.deepEqual(machine.commands().sort(), [...LIST.claude, ...LIST.claude, ...LIST.codex, ...LIST.codex, ...LIST.agy, ...LIST.agy].sort());
  assert.deepEqual([machine.state("claude"), machine.state("codex"), machine.state("agy")], before);
  assert.deepEqual(await machine.files(path.join(folder.directory, "harness-catalog")), [], "no catalog is written by a read");
  assert.deepEqual(machine.dialogs(), []);
});

test("§4 a server whose release is not of the form major.minor.patch offers no change and says why", { skip, timeout: 120000 }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const plugin = await pluginCopy(context, "dev-build");
  const { read, align } = await served(context, machine, { plugin });
  const { body } = await read();
  assert.equal(body.release, "dev-build");
  assert.equal(body.offer, false);
  for (const harness of body.harnesses) {
    assert.equal(harness.change, null);
    assert.equal(harness.reason, "This Prism runs release dev-build, which has no published plugin to install.");
  }
  const refused = await align(["claude-code"], "dev-build");
  assert.deepEqual([refused.status, refused.body.code], [409, "harness_unchanged"]);
});

test("§5 a change is refused before anything runs: no write session, a malformed body, another release, an unknown harness, or nothing to change", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("codex", readmeInstall(RELEASE));
  const { discovery, align } = await served(context, machine);
  const anonymous = await pageRequest(discovery, "api/harnesses/align", { method: "POST", body: { harnesses: ["claude-code"], release: RELEASE } });
  assert.deepEqual([anonymous.status, anonymous.body.code], [403, "write_forbidden"]);
  const shape = await align("claude-code");
  assert.deepEqual([shape.status, shape.body], [400, { code: "invalid_request", message: "The request must be a JSON object of harnesses, a list of harness ids, and release." }]);
  const empty = await align([]);
  assert.deepEqual([empty.status, empty.body.code], [400, "invalid_request"]);
  const other = await align(["claude-code"], OLD);
  assert.deepEqual([other.status, other.body], [409, { code: "release_changed", message: `This Prism runs release ${RELEASE}, not release ${OLD}; read the harnesses again.` }]);
  const unknown = await align(["gemini-cli"]);
  assert.deepEqual([unknown.status, unknown.body], [400, { code: "unknown_harness", message: "Prism knows no harness gemini-cli." }]);
  const unchanged = await align(["claude-code", "codex"]);
  assert.deepEqual([unchanged.status, unchanged.body], [409, { code: "harness_unchanged", message: "Prism offers no change for Codex now." }]);
  assert.ok(machine.commands().every((command) => command.includes(" list ")), `only list commands ran: ${machine.commands().join("; ")}`);
  assert.deepEqual(machine.dialogs(), []);
});

test("§5 a second change while one waits for its confirmation is refused", { skip, timeout: 60000 }, async (context) => {
  const machine = await harnessMachine(context);
  const hold = path.join(machine.parent, "answer-now");
  await machine.setDialog({ code: 1, hold });
  const { align } = await served(context, machine);
  const first = align(["claude-code"]);
  await settled(() => machine.dialogs().length, 1);
  const second = await align(["codex"]);
  assert.deepEqual([second.status, second.body], [409, { code: "harness_change_running", message: "Prism is already changing a harness; wait until that change ends." }]);
  await (await import("node:fs/promises")).writeFile(hold, "");
  assert.equal((await first).status, 409);
});

test("§6 the confirmation names every harness, its folder, and each command, cancels by default, and a cancel changes nothing", { skip }, async (context) => {
  const machine = await harnessMachine(context, { claudeFolder: "claude config", dialog: { code: 1 } });
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setState("codex", readmeInstall(OLD));
  const before = [machine.state("claude"), machine.state("codex")];
  const { folder, align } = await served(context, machine);
  const answer = await align(["claude-code", "codex"]);
  assert.deepEqual([answer.status, answer.body], [409, { code: "confirmation_declined", message: "You cancelled the change in the confirmation, so no harness changed." }]);
  const [dialog] = machine.dialogs();
  assert.equal(machine.dialogs().length, 1);
  assert.equal(dialog.cancelsByDefault, true);
  assert.deepEqual(dialog.buttons, ["Cancel", "Set up"]);
  assert.equal(dialog.text, [
    `Set up the Prism plugin of release ${RELEASE} in these harnesses?`,
    `Claude Code in ${machine.folders["claude-code"]}: Prism runs ${claudeSteps(catalogOf(folder, "claude-code"), true).map(line).join(", then ")}.`,
    `Codex in ${machine.folders.codex}: Prism runs ${codexSteps(catalogOf(folder, "codex"), true).map(line).join(", then ")}.`,
    "Afterwards each of these harnesses takes its Prism plugin from a catalog in Prism's own folder, which changes only when you confirm a change here again. Codex then asks you to trust Prism's hooks again through /hooks."
  ].join("\n\n"));
  assert.deepEqual([machine.state("claude"), machine.state("codex")], before);
  assert.ok(machine.commands().every((command) => command.includes(" list ")), "no change command ran");
  assert.deepEqual(await machine.files(path.join(folder.directory, "harness-catalog")), []);
});

test("§7 §8 a confirmed change points Claude Code's prism marketplace at Prism's catalog of the release and updates the plugin", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { folder, align } = await served(context, machine);
  const catalog = catalogOf(folder, "claude-code");
  const answer = await align(["claude-code"]);
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results, [{ id: "claude-code", outcome: "aligned", release: RELEASE, message: `Claude Code now has the Prism plugin of release ${RELEASE}; start a new Claude Code session to use it.` }]);
  assert.deepEqual(machine.commands().filter((command) => !command.includes(" list ")), claudeSteps(catalog, true).map((command) => command.join(" ")));
  assert.deepEqual(JSON.parse(await readFile(path.join(catalog, ".claude-plugin", "marketplace.json"), "utf8")), {
    name: "prism",
    owner: { name: "Prism" },
    plugins: [{ name: "prism", description: `The Prism plugin of release ${RELEASE}, which Prism keeps at its own release.`, source: { source: "github", repo: "unhumankind/Prism", ref: `prism--v${RELEASE}` } }]
  });
  const claude = answer.body.listing.harnesses.find((harness) => harness.id === "claude-code");
  assert.deepEqual([claude.state, claude.plugin, claude.installedByPrism, claude.change], ["aligned", { release: RELEASE, enabled: true }, true, null]);
  for (const entry of machine.log()) assert.equal(entry.env.HOME, machine.home, "every command runs in the person's home as the server sees it");
});

test("§7 §8 Codex and a Claude Code without the plugin are installed from Prism's catalog, removing a Codex marketplace of another source first", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("codex", readmeInstall(OLD));
  const { folder, align } = await served(context, machine);
  const answer = await align(["claude-code", "codex"]);
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results, [
    { id: "claude-code", outcome: "aligned", release: RELEASE, message: `Claude Code now has the Prism plugin of release ${RELEASE}; start a new Claude Code session to use it.` },
    { id: "codex", outcome: "aligned", release: RELEASE, message: `Codex now has the Prism plugin of release ${RELEASE}; trust Prism's hooks through /hooks and start a new Codex session to use it.` }
  ]);
  const changes = machine.commands().filter((command) => !command.includes(" list "));
  assert.deepEqual(changes, [...claudeSteps(catalogOf(folder, "claude-code"), false), ...codexSteps(catalogOf(folder, "codex"), true)].map((command) => command.join(" ")));
  assert.deepEqual(JSON.parse(await readFile(path.join(catalogOf(folder, "codex"), ".agents", "plugins", "marketplace.json"), "utf8")), {
    name: "prism",
    interface: { displayName: "Prism" },
    plugins: [{ name: "prism", source: { source: "url", url: "https://github.com/unhumankind/Prism.git", ref: `prism--v${RELEASE}` }, policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Engineering" }]
  });
  // A Codex marketplace that already reads Prism's catalog is not removed again.
  await machine.setState("codex", { marketplace: { source: catalogOf(folder, "codex") }, plugin: { release: OLD, enabled: true } });
  const before = machine.commands().length;
  assert.equal((await align(["codex"])).status, 200);
  assert.deepEqual(machine.commands().slice(before).filter((command) => !command.includes(" list ")), codexSteps(catalogOf(folder, "codex"), false).map((command) => command.join(" ")));
});

test("§8 a failed command ends that harness's change and names the command, while the next harness still changes", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setPlans({ claude: { "plugin marketplace update prism --json": { code: 1, stdout: "{}", stderr: "× Failed\nboom" } } });
  const { align } = await served(context, machine);
  const answer = await align(["claude-code", "codex"]);
  assert.equal(answer.status, 200, answer.raw);
  assert.deepEqual(answer.body.results[0], { id: "claude-code", outcome: "failed", release: OLD, message: "claude plugin marketplace update prism --json failed: boom" });
  assert.equal(answer.body.results[1].outcome, "aligned");
  assert.ok(!machine.commands().some((command) => command.startsWith("claude plugin update")), "no later step of the failed harness ran");
});

test("§8 a harness that reports another release after its commands is reported as not aligned", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setPlans({ claudeKeepsRelease: true });
  const { folder, align } = await served(context, machine);
  const answer = await align(["claude-code"]);
  assert.deepEqual(answer.body.results, [{ id: "claude-code", outcome: "failed", release: OLD, message: `Claude Code reports the Prism plugin of release ${OLD} after the change, not release ${RELEASE}.` }]);
  assert.equal((await readSetup(folder)).installed["claude-code"], undefined, "a harness that did not align is not recorded as installed by Prism");
});

test("§9 a change writes nothing into a harness's own folder and runs no command other than its steps", { skip }, async (context) => {
  const machine = await harnessMachine(context, { claudeFolder: "claude-config", codexFolder: "codex-home", antigravityFolder: "agy-config" });
  await machine.setState("claude", readmeInstall(OLD));
  await machine.setState("codex", readmeInstall(OLD));
  await machine.setState("agy", readmeInstall(OLD));
  const { folder, align } = await served(context, machine);
  assert.equal((await align(["claude-code", "codex", "antigravity"])).status, 200);
  assert.deepEqual(await machine.files(machine.folders["claude-code"]), []);
  assert.deepEqual(await machine.files(machine.folders.codex), []);
  assert.deepEqual(await machine.files(machine.folders.antigravity), []);
  const allowed = new Set([...LIST.claude, ...LIST.codex, ...LIST.agy, ...[...claudeSteps(catalogOf(folder, "claude-code"), true), ...codexSteps(catalogOf(folder, "codex"), true), ...agySteps(catalogOf(folder, "antigravity"), false)].map((command) => command.join(" "))]);
  assert.deepEqual(machine.commands().filter((command) => !allowed.has(command)), []);
});

test("§10 a server that starts at a newer release than it ran before names the release it was updated from, and records each harness it aligned", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", { marketplace: { source: "/somewhere" }, plugin: { release: OLD, enabled: true } });
  const { folder, read, align } = await served(context, machine, { setup: { release: OLD, updatedFrom: null, dismissed: OLD, installed: { "claude-code": { folder: machine.folders["claude-code"], release: OLD, at: "2026-11-01T00:00:00.000Z" } } } });
  const { body } = await read();
  assert.equal(body.updatedFrom, OLD);
  assert.equal(body.offer, true, "a dismissal of an earlier release does not hide the offer of the new one");
  assert.equal(body.harnesses[0].installedByPrism, true);
  const recorded = await readSetup(folder);
  assert.deepEqual([recorded.release, recorded.updatedFrom, recorded.dismissed], [RELEASE, OLD, null]);
  await align(["claude-code"]);
  const installed = (await readSetup(folder)).installed["claude-code"];
  assert.deepEqual([installed.folder, installed.release], [machine.folders["claude-code"], RELEASE]);
  assert.ok(Number.isFinite(Date.parse(installed.at)));
});

test("§10 a first start, a start at the same release, and a start at an older release name no update", { skip, timeout: 60000 }, async (context) => {
  const machine = await harnessMachine(context);
  const first = await served(context, machine);
  assert.equal((await first.read()).body.updatedFrom, null);
  assert.equal((await readSetup(first.folder)).release, RELEASE);
  const older = await served(context, machine, { setup: { release: "999.0.0", updatedFrom: null, dismissed: null, installed: {} } });
  assert.equal((await older.read()).body.updatedFrom, null);
  const same = await served(context, machine, { setup: { release: RELEASE, updatedFrom: OLD, dismissed: null, installed: {} } });
  assert.equal((await same.read()).body.updatedFrom, OLD, "a restart at the same release keeps the update it names");
  const broken = await stateFolder(context);
  await seedSetup(broken, "not a record");
  const unreadable = await startApp(broken, machine.env);
  const headers = await writeHeaders(unreadable, await writeSession(unreadable));
  assert.equal((await pageRequest(unreadable, "api/harnesses", { headers })).body.updatedFrom, null, "an unreadable record counts as none");
});

test("§11 the person dismisses the offer for the server's release, and the harness still offers its change", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("claude", readmeInstall(OLD));
  const { discovery, headers, folder, read } = await served(context, machine);
  const wrong = await pageRequest(discovery, "api/harnesses/dismiss", { method: "POST", headers, body: { release: OLD } });
  assert.deepEqual([wrong.status, wrong.body.code], [409, "release_changed"]);
  const anonymous = await pageRequest(discovery, "api/harnesses/dismiss", { method: "POST", body: { release: RELEASE } });
  assert.equal(anonymous.status, 403);
  const dismissed = await pageRequest(discovery, "api/harnesses/dismiss", { method: "POST", headers, body: { release: RELEASE } });
  assert.deepEqual([dismissed.status, dismissed.body], [200, { offer: false }]);
  const { body } = await read();
  assert.equal(body.offer, false);
  assert.notEqual(body.harnesses[0].change, null);
  assert.equal((await readSetup(folder)).dismissed, RELEASE);
});

test("Antigravity offline current-release staging copies package files without node_modules and re-enables disabled plugins", { skip }, async (context) => {
  const machine = await harnessMachine(context);
  await machine.setState("agy", { marketplace: null, plugin: { release: RELEASE, enabled: false } });
  const { folder, read, align } = await served(context, machine);
  const before = (await read()).body;
  const agyBefore = before.harnesses.find((harness) => harness.id === "antigravity");
  assert.equal(agyBefore.state, "other-release");
  assert.deepEqual(agyBefore.change, { to: RELEASE, commands: agySteps(catalogOf(folder, "antigravity"), true) });

  const aligned = await align(["antigravity"]);
  assert.equal(aligned.status, 200, aligned.raw);
  assert.deepEqual(aligned.body.results, [{ id: "antigravity", outcome: "aligned", release: RELEASE, message: `Antigravity now has the Prism plugin of release ${RELEASE}; start a new Antigravity session to use it.` }]);
  const agyAfter = aligned.body.listing.harnesses.find((harness) => harness.id === "antigravity");
  assert.deepEqual([agyAfter.state, agyAfter.plugin, agyAfter.installedByPrism, agyAfter.change], ["aligned", { release: RELEASE, enabled: true }, true, null]);

  const staged = path.join(catalogOf(folder, "antigravity"), "prism");
  assert.equal(existsSync(path.join(staged, ".antigravity-plugin", "plugin.json")), true);
  assert.equal(existsSync(path.join(staged, "mcp_config.json")), true);
  assert.equal(existsSync(path.join(staged, "hooks.json")), true);
  assert.equal(existsSync(path.join(staged, "dist", "server", "mcp.mjs")), true);
  assert.equal(existsSync(path.join(staged, "dist", "native-runtime", "node_modules")), false, "runtime archive node_modules is excluded");
  assert.equal((await readSetup(folder)).installed.antigravity.release, RELEASE);
});

test("Antigravity hybrid staging clones prism--v<release> tag via git.mts when release differs from pluginVersion", { skip }, async (context) => {
  const { alignHarnesses, listHarnesses, resultOf } = await import("../../dist/server/review/harness-plugins.mjs");
  const machine = await harnessMachine(context);
  const directory = path.join(machine.parent, "app-state");
  await mkdir(directory, { recursive: true, mode: 0o700 });

  const remoteRepo = path.join(machine.parent, "prism-remote.git");
  const seedRepo = path.join(machine.parent, "prism-seed");
  execFileSync("git", ["init", "--bare", remoteRepo]);
  execFileSync("git", ["clone", remoteRepo, seedRepo]);
  await mkdir(path.join(seedRepo, ".antigravity-plugin"), { recursive: true });
  await writeFile(path.join(seedRepo, ".antigravity-plugin", "plugin.json"), JSON.stringify({ name: "prism", version: "9.9.9" }));
  await writeFile(path.join(seedRepo, "mcp_config.json"), JSON.stringify({ mcpServers: {} }));
  await writeFile(path.join(seedRepo, "hooks.json"), JSON.stringify({ hooks: {} }));
  execFileSync("git", ["-C", seedRepo, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", seedRepo, "config", "user.email", "test@example.invalid"]);
  execFileSync("git", ["-C", seedRepo, "add", "."]);
  execFileSync("git", ["-C", seedRepo, "commit", "-m", "v9.9.9"]);
  execFileSync("git", ["-C", seedRepo, "tag", "prism--v9.9.9"]);
  execFileSync("git", ["-C", seedRepo, "push", "origin", "HEAD", "prism--v9.9.9"]);

  const gitConfig = path.join(machine.parent, "gitconfig");
  await writeFile(gitConfig, `[url "file://${remoteRepo}"]\n  insteadOf = https://github.com/unhumankind/Prism.git\n`);
  const env = { ...machine.env, GIT_CONFIG_GLOBAL: gitConfig };

  const entries = await listHarnesses({ release: "9.9.9", directory, env });
  const agyEntry = entries.find((entry) => entry.id === "antigravity");
  const [outcome] = await alignHarnesses({ entries: [agyEntry], release: "9.9.9", directory, env });
  assert.deepEqual(outcome, { id: "antigravity", failure: null });

  const after = (await listHarnesses({ release: "9.9.9", directory, env })).find((entry) => entry.id === "antigravity");
  const result = resultOf(outcome, after, "9.9.9");
  assert.equal(result.outcome, "aligned");
  assert.equal(result.release, "9.9.9");
  const staged = path.join(directory, "harness-catalog", "antigravity", "prism");
  assert.equal(existsSync(path.join(staged, ".git")), false, ".git directory is removed from cloned stage");
  assert.equal(machine.state("agy").plugin.release, "9.9.9");
});

test("installed-releases detects upgraded Antigravity flat layout and harnessEnvironment strips GIT_CONFIG_PARAMETERS", async (context) => {
  const { harnessOf, newerInstalledRelease, releaseKey, releaseProblem } = await import("../../dist/server/installed-releases.mjs");
  const { harnessEnvironment } = await import("../../dist/server/review/harness-plugins.mjs");

  const stripped = harnessEnvironment({ PATH: process.env.PATH, HOME: process.env.HOME, GIT_CONFIG_PARAMETERS: "'core.sshCommand=evil'", CODEX_THREAD_ID: "secret" });
  assert.equal(Object.hasOwn(stripped, "GIT_CONFIG_PARAMETERS"), false);
  assert.equal(Object.hasOwn(stripped, "CODEX_THREAD_ID"), false);

  const machine = await harnessMachine(context);
  const cfg = path.join(machine.parent, "agy-cfg");
  const pluginsDir = path.join(cfg, "plugins");
  const prismDir = path.join(pluginsDir, "prism");
  await mkdir(path.join(prismDir, ".antigravity-plugin"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(prismDir, ".claude-plugin"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(prismDir, "dist", "server"), { recursive: true, mode: 0o700 });
  await chmod(cfg, 0o700);
  await chmod(pluginsDir, 0o700);
  await chmod(prismDir, 0o700);
  await writeFile(path.join(prismDir, ".antigravity-plugin", "plugin.json"), JSON.stringify({ name: "prism", version: "0.99.0" }));
  await writeFile(path.join(prismDir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "prism", version: "0.44.0" }));
  await writeFile(path.join(prismDir, "dist", "server", "review-app.mjs"), "// review-app\n");
  await writeFile(path.join(prismDir, "dist", "server", "mcp.mjs"), "// mcp\n");

  const detected = harnessOf(prismDir);
  assert.deepEqual(detected, { home: cfg, pluginFolder: pluginsDir, marketplace: null, plugin: "prism", layout: "antigravity" });
  assert.equal(releaseProblem(prismDir, prismDir), null);
  assert.equal(newerInstalledRelease({ root: prismDir, answering: { folder: prismDir, release: "0.99.0" }, projectDir: null }), null);

  const upgraded = newerInstalledRelease({ root: prismDir, answering: { folder: prismDir, release: "0.44.0" }, projectDir: null });
  assert.deepEqual(upgraded, { folder: prismDir, release: "0.99.0", finding: null });
  assert.equal(newerInstalledRelease({ root: prismDir, answering: { folder: prismDir, release: "0.44.0" }, projectDir: null, skip: new Set([releaseKey(upgraded)]) }), null);

  await rm(path.join(prismDir, "dist", "server", "mcp.mjs"));
  const missingEntry = newerInstalledRelease({ root: prismDir, answering: { folder: prismDir, release: "0.44.0" }, projectDir: null });
  assert.equal(typeof missingEntry?.finding, "string");
  await writeFile(path.join(prismDir, "dist", "server", "mcp.mjs"), "// mcp\n");

  if (POSIX) {
    await chmod(path.join(prismDir, "dist"), 0o777);
    const writable = newerInstalledRelease({ root: prismDir, answering: { folder: prismDir, release: "0.44.0" }, projectDir: null });
    assert.equal(typeof writable?.finding, "string");
    await chmod(path.join(prismDir, "dist"), 0o700);

    await symlink("/etc/hosts", path.join(prismDir, "link"));
    const linked = newerInstalledRelease({ root: prismDir, answering: { folder: prismDir, release: "0.44.0" }, projectDir: null });
    assert.equal(typeof linked?.finding, "string");
  }
});
