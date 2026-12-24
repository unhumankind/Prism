import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HarnessFailure, setCodexEnabled, withPluginEnabled } from "../../dist/server/channel-harnesses.mjs";
import { PluginFormUnsupported } from "../../dist/server/codex-config-toml.mjs";
import { machineSegment, restoreTag } from "../../dist/server/channel-stores.mjs";

// How the channel switch edits Codex's config.toml and names its store refs, apart from the harness stubs of the acceptance tests.

const CONFIG = '# mine\nmodel = "gpt-5"\n\n[plugins."prism@prism"]\n  enabled = true\nnote = "kept"\n\n[plugins."other@elsewhere"]\nenabled = true\n';

test("withPluginEnabled changes only the enabled line of the plugin's table", () => {
  assert.equal(withPluginEnabled(CONFIG, "prism@prism", false), CONFIG.replace("  enabled = true\nnote", "  enabled = false\nnote"));
  assert.equal(withPluginEnabled(withPluginEnabled(CONFIG, "prism@prism", false), "prism@prism", true), CONFIG);
});

test("withPluginEnabled adds the line to a table without one, and the table to a file without it", () => {
  assert.equal(withPluginEnabled('[plugins."prism@prism"]\nx = 1\n', "prism@prism", false), '[plugins."prism@prism"]\nenabled = false\nx = 1\n');
  assert.equal(withPluginEnabled('model = "gpt-5"', "prism@prism", false), 'model = "gpt-5"\n\n[plugins."prism@prism"]\nenabled = false\n');
  assert.equal(withPluginEnabled("", "prism@prism", true), '[plugins."prism@prism"]\nenabled = true\n');
  assert.equal(withPluginEnabled('a = 1\r\n[plugins."prism@prism"]\r\nenabled = true\r\n', "prism@prism", false), 'a = 1\r\n[plugins."prism@prism"]\r\nenabled = false\r\n');
});

test("the machine segment and restore tag follow the contract's form", () => {
  assert.equal(machineSegment("Michaels MacBook.local"), "Michaels-MacBook");
  assert.equal(machineSegment("--_box.lan"), "_box");
  assert.equal(machineSegment(".hidden"), "machine");
  assert.equal(machineSegment("...."), "machine");
  assert.equal(machineSegment(""), "machine");
  assert.equal(restoreTag(745, new Date("2026-12-24T09:08:07.123Z"), "vm"), "prism-restore/vm/pr-745/20261224T090807Z");
});

const ENABLED = /enabled\s*=\s*(true|false)/g;

test("withPluginEnabled edits the plugin's table in place when it is written with a comment, other quotes, or spaces", () => {
  const commented = '[plugins."prism@prism"] # mine\nenabled = true\n\n[plugins."other@elsewhere"]\nenabled = true\n';
  const written = withPluginEnabled(commented, "prism@prism", false);
  assert.equal(written, commented.replace("# mine\nenabled = true", "# mine\nenabled = false"));
  assert.equal(written.split("prism@prism").length - 1, 1, "the plugin is still defined once");
  assert.equal(withPluginEnabled("[plugins.'prism@prism']\nenabled = true\n", "prism@prism", false), "[plugins.'prism@prism']\nenabled = false\n");
  assert.equal(withPluginEnabled('[ plugins . "prism@prism" ]\n  enabled=true # x\n', "prism@prism", false), '[ plugins . "prism@prism" ]\n  enabled=false # x\n');
  assert.equal(withPluginEnabled('[plugins."prism@prism"] # mine\nx = 1\n', "prism@prism", false), '[plugins."prism@prism"] # mine\nenabled = false\nx = 1\n');
});

test("withPluginEnabled edits an inline table and a dotted key in place", () => {
  const inline = 'model = "gpt-5"\n[plugins]\n"prism@prism" = { enabled = true }\n';
  const written = withPluginEnabled(inline, "prism@prism", false);
  assert.equal(written, 'model = "gpt-5"\n[plugins]\n"prism@prism" = { enabled = false }\n');
  assert.equal(written.split("prism@prism").length - 1, 1, "the plugin is still defined once");
  assert.equal(withPluginEnabled('[plugins]\n"prism@prism" = { source = "x" }\n', "prism@prism", false), '[plugins]\n"prism@prism" = { enabled = false, source = "x" }\n');
  assert.equal(withPluginEnabled('plugins."prism@prism".enabled = true\n', "prism@prism", false), 'plugins."prism@prism".enabled = false\n');
  assert.equal(withPluginEnabled('[plugins]\n"prism@prism".enabled = false\n', "prism@prism", true), '[plugins]\n"prism@prism".enabled = true\n');
});

test("withPluginEnabled reads past strings and arrays that look like table headers", () => {
  const text = 'x = """\n[plugins."prism@prism"]\n"""\narr = [\n  "[plugins]", # c\n]\n';
  assert.equal(withPluginEnabled(text, "prism@prism", false), `${text}\n[plugins."prism@prism"]\nenabled = false\n`);
});

test("withPluginEnabled refuses a form it cannot edit and a file it cannot read", () => {
  for (const text of ['plugins = { "prism@prism" = { enabled = true } }\n', 'bad = \n', '[plugins."prism@prism"]\nenabled = true\n[plugins."prism@prism"]\n']) {
    assert.throws(() => withPluginEnabled(text, "prism@prism", false), PluginFormUnsupported, text);
  }
});

test("setCodexEnabled leaves a config.toml it cannot edit byte for byte as it was and names why", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "prism-codex-config-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "config.toml");
  const text = 'plugins = { "prism@prism" = { enabled = true } }\n';
  await writeFile(file, text);
  await assert.rejects(setCodexEnabled("prism@prism", false, { CODEX_HOME: home }), (error) => error instanceof HarnessFailure && /left as it was/.test(error.message));
  assert.equal(await readFile(file, "utf8"), text);
});

test("setCodexEnabled replaces config.toml atomically through a symbolic link and keeps its mode", { skip: process.platform === "win32" }, async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "prism-codex-config-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const real = path.join(home, "dotfiles", "codex.toml");
  await mkdir(path.dirname(real));
  await writeFile(real, '[plugins."prism@prism"]\nenabled = true\n', { mode: 0o640 });
  await chmod(real, 0o640);
  await symlink(real, path.join(home, "config.toml"));
  await setCodexEnabled("prism@prism", false, { CODEX_HOME: home });
  assert.ok((await lstat(path.join(home, "config.toml"))).isSymbolicLink(), "config.toml stays a link");
  assert.equal(await readFile(real, "utf8"), '[plugins."prism@prism"]\nenabled = false\n');
  assert.equal((await stat(real)).mode & 0o777, 0o640);
  assert.deepEqual((await readdir(path.dirname(real))).sort(), ["codex.toml"], "no temporary file is left");
  assert.equal([...(await readFile(real, "utf8")).matchAll(ENABLED)].length, 1);
});
