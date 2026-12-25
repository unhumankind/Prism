import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { exists } from "./fixtures/personal-server.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { channel, fakeGitHub, output, PULL_REQUEST, readJson, SHA, stableInstalled, switchMachine, VERSION } from "./fixtures/channel-switch.mjs";
import { prepareDirectory, writeDiscovery } from "../../dist/server/review/review-app-discovery.mjs";

// Frozen acceptance tests of the channel-switch slice of pull-request-previews/preview-channel: the channel switch where an earlier run left
// a harness half moved (§18, §21), and where the stable app folder's own name would make the preview share it (§22), through the channel
// command against the stub harnesses and stand-in GitHub of channel-switch.test.mjs.

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim();

test("§22: a stable app folder whose name ends in -preview is refused before GitHub, any harness, store clone, or server is touched", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-same-folder-")));
  removeLast(t, parent);
  const stable = path.join(parent, "x-preview");
  await prepareDirectory(stable);
  const remote = path.join(parent, "remote.git");
  git(parent, "init", "-q", "--bare", remote);
  const clone = path.join(stable, "stores", "records");
  git(parent, "clone", "-q", remote, clone);
  await writeFile(path.join(clone, "unsynced.md"), "kept\n");
  git(clone, "add", "unsynced.md");
  git(clone, "commit", "-q", "-m", "records");
  const head = git(clone, "rev-parse", "HEAD");
  const branch = git(clone, "symbolic-ref", "--short", "HEAD");
  const requests = [];
  const server = http.createServer((request, response) => { requests.push(`${request.method} ${request.url}`); response.end("{}"); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  defer(t, () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  await writeDiscovery(stable, { protocol: 2, port: server.address().port, controlToken: "c".repeat(32), viewerToken: "v".repeat(32), pid: process.pid, pluginVersion: "0.0.1" });
  for (const args of [["pr", String(PULL_REQUEST)], ["stable"]]) {
    const result = await channel(machine, args, { env: { PRISM_REVIEW_APP_DIR: stable } });
    assert.equal(result.code, 1, output(result));
    assert.match(output(result), /ends in -preview/);
  }
  assert.deepEqual(github.requests, [], "GitHub was not read");
  assert.deepEqual(machine.commands(), [], "no harness program ran");
  assert.deepEqual(requests, [], "no server was contacted");
  assert.equal(git(clone, "rev-parse", "HEAD"), head);
  assert.equal(git(clone, "symbolic-ref", "--short", "HEAD"), branch);
  assert.equal(await readFile(path.join(clone, "unsynced.md"), "utf8"), "kept\n");
  assert.equal(git(clone, "status", "--porcelain"), "");
});

test("§18 §21: a later switch that fails in a harness still on an earlier preview keeps its entry, and channel stable re-enables its stable plugin", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  await machine.setPlans({ versions: { [SHA]: VERSION(1) } });
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  await machine.setPlans({ codex: { "plugin add prism@prism-preview": { code: 1, stderr: "Error: git clone failed" } } });
  const failed = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(failed.code, 1, output(failed));
  const record = await readJson(path.join(machine.folder.directory, "preview-switch.json"));
  assert.deepEqual(record.harnesses, { "claude-code": { stableDisabled: true }, codex: { stableDisabled: true } });
  assert.equal(record.version, VERSION());
  await machine.setPlans({});
  const back = await channel(machine, ["stable"]);
  assert.equal(back.code, 0, output(back));
  assert.match(await readFile(machine.codexConfig, "utf8"), /\[plugins\."prism@prism"\]\nenabled = true\n/, "Codex's stable plugin is enabled again");
  assert.equal(machine.state("codex").plugins["prism@prism-preview"], undefined);
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, true);
});

test("§21: channel stable that removed the preview but could not enable stable finishes when it is run again", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  await machine.setPlans({ claude: { "plugin enable prism@prism --scope user": { code: 1, stderr: "settings are locked" } } });
  const failed = await channel(machine, ["stable"]);
  assert.equal(failed.code, 1, output(failed));
  assert.equal(machine.state("claude").plugins["prism@prism-preview"], undefined, "the preview was removed");
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, false);
  assert.equal(await exists(path.join(machine.folder.directory, "preview-switch.json")), true, "the record is kept");
  await machine.setPlans({});
  const before = machine.changes().length;
  const again = await channel(machine, ["stable"]);
  assert.equal(again.code, 0, output(again));
  assert.deepEqual(machine.changes().slice(before), ["claude plugin enable prism@prism --scope user --json"]);
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, true);
  assert.match(output(again), /Back on stable Prism .* in Claude Code;/);
  assert.equal(await exists(path.join(machine.folder.directory, "preview-switch.json")), false, "the record is removed");
});

test("§21: channel stable with no record and no preview leaves a stable plugin the person disabled as it is", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine, { enabled: false });
  const configBefore = await readFile(machine.codexConfig, "utf8");
  const result = await channel(machine, ["stable"]);
  assert.equal(result.code, 0, output(result));
  assert.match(output(result), /No harness runs a preview/);
  assert.deepEqual(machine.changes(), []);
  assert.equal(machine.state("claude").plugins["prism@prism"].enabled, false);
  assert.equal(await readFile(machine.codexConfig, "utf8"), configBefore);
});
