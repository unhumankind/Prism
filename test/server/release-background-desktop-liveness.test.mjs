import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fakeServer, hostEnv, stateFolder } from "./fixtures/personal-server.mjs";
import { runFrom } from "./fixtures/plugin-release.mjs";
import { POSIX, harnessMachine, readmeInstall } from "./fixtures/harness-tools.mjs";
import { cachedPlugin, published, readCheck, releaseSource } from "./fixtures/release-source.mjs";

// Only a running personal server that the desktop app started holds the background install: a well-formed discovery record that names the
// desktop app but whose lock is stale or whose process ended does not, and neither does a running server that a plugin started.
// Contract: the background-install-desktop fix slice's contract, clause 1.

const skip = POSIX ? false : "the stub harnesses are POSIX scripts";
const START = "1.0.0";
const NEXT = "1.1.0";
const DEAD_PID = 2147483646;
const installed = (record) => record?.installs?.["claude-code"] ?? null;
const token = () => randomBytes(24).toString("base64url");

// A computer whose Claude Code holds the plugin of START, a release host that answers NEXT, and the automatic setting.
async function machineWith(context) {
  const machine = await harnessMachine(context, { harnesses: ["claude", "codex"], claudeFolder: "claude-config" });
  await machine.setState("claude", readmeInstall(START));
  const root = await cachedPlugin(context, machine.folders["claude-code"], START);
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(folder.directory, "personal-settings.json"), `${JSON.stringify({ schemaVersion: 1, settings: { releaseUpdates: { value: "automatic", source: "chosen" } } })}\n`, { mode: 0o600 });
  const env = hostEnv(folder, { ...machine.env, ...source.env, PRISM_REVIEW_APP: "off" });
  const command = () => runFrom(root, { args: ["release-update"], env, cwd: folder.parent });
  return { machine, folder, command };
}

// Writes a discovery record that readDiscovery accepts, naming the desktop app, the given process, and a lock renewed at `lockAt`.
async function desktopRecord(folder, { pid, lockAt }) {
  const record = { protocol: 2, port: 9, controlToken: token(), viewerToken: token(), pid, pluginVersion: START, startedBy: "desktop", startedAt: new Date().toISOString() };
  await writeFile(path.join(folder.directory, "review-app.json"), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  const lock = path.join(folder.directory, "review-app.lock");
  await writeFile(lock, JSON.stringify({ pid, token: "desktop" }), { mode: 0o600 });
  await utimes(lock, lockAt, lockAt);
}

async function assertInstalled(machine, folder, command) {
  const run = await command();
  assert.equal(run.code, 0, run.stderr);
  const record = await readCheck(folder.directory);
  assert.deepEqual([installed(record)?.outcome, installed(record)?.release], ["installed", NEXT], JSON.stringify(record));
  assert.equal(machine.state("claude").plugin.release, NEXT);
}

test("1 a desktop record whose lock went stale, though its process runs, does not hold the background install", { skip }, async (context) => {
  const { machine, folder, command } = await machineWith(context);
  await desktopRecord(folder, { pid: process.pid, lockAt: new Date(Date.now() - 10 * 60 * 1000) });
  await assertInstalled(machine, folder, command);
});

test("1 a desktop record whose process ended, though its lock is fresh, does not hold the background install", { skip }, async (context) => {
  const { machine, folder, command } = await machineWith(context);
  await desktopRecord(folder, { pid: DEAD_PID, lockAt: new Date() });
  await assertInstalled(machine, folder, command);
});

test("1 a running personal server that a plugin started does not hold the background install", { skip }, async (context) => {
  const { machine, folder, command } = await machineWith(context);
  await fakeServer(context, folder, { pluginVersion: START, startedBy: "plugin" });
  await assertInstalled(machine, folder, command);
});
