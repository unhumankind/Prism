import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { withPluginEnabled } from "../../dist/server/channel-harnesses.mjs";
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
