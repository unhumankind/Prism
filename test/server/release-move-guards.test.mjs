import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rename, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { APART, POSIX, hostEnv, project, stateFolder } from "./fixtures/personal-server.mjs";
import { textItems } from "./fixtures/plugin-release.mjs";
import { harnessHome, hostOf } from "./fixtures/installed-releases.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";

// The guards around a session apart that moves to a newer installed release: which install counts, which folder Prism runs code from,
// and that the relay never cuts a running call short or leaves a server process behind.

const { newerInstalledRelease } = await import(new URL("../../dist/server/installed-releases.mjs", import.meta.url));
const skip = !POSIX && "folder modes and a state folder that others can read are POSIX guards here";
const START = "0.0.1";
const starts = (log) => log.filter((entry) => entry.event === "start").length;

// The server code of the session's own release, in place of the real one, which logs its start, end, and calls, answers each call, and
// on its input's close first runs `onClose` (a mode change of a folder) and then waits `endDelay` milliseconds before it exits.
const ownServer = (options) => `import { appendFileSync, chmodSync } from "node:fs";
import readline from "node:readline";
const options = ${JSON.stringify(options)};
const log = (entry) => appendFileSync(options.log, JSON.stringify({ ...entry, at: Date.now() }) + "\\n");
log({ event: "start" });
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") return send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "prism-review", version: options.release } } });
  if (message.method === "tools/call") return send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "own answered " + message.params.name }], structuredContent: { notes: [] } } });
  if (message.id !== undefined) send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
}).on("close", () => {
  log({ event: "closing" });
  if (options.onClose) chmodSync(options.onClose.path, options.onClose.mode);
  setTimeout(() => { log({ event: "end" }); process.exit(0); }, options.endDelay ?? 0);
});
`;
const readLog = async (file) => (await readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));

// A session apart of release START, whose server code is `ownServer` with the options that `own` gives for the harness's home, or the real one.
async function session(context, harness = "claude-code", own = null) {
  const folder = await stateFolder(context);
  await mkdir(folder.directory, { recursive: true, mode: 0o755 });
  await chmod(folder.directory, 0o755);
  const { root } = await project(context);
  const home = await harnessHome(context, harness);
  const plugin = await home.install(START);
  const ownLog = path.join(home.home, "own.jsonl");
  if (own) await writeFile(path.join(plugin, "dist", "server", "mcp-server.mjs"), ownServer({ release: START, log: ownLog, ...own(home) }));
  const host = await hostOf(context, plugin, { cwd: root, env: hostEnv(folder, { CLAUDE_PROJECT_DIR: root, ...home.env }) });
  const first = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.ok(textItems(first).some((text) => APART.test(text)), "the session runs apart");
  return { root, home, plugin, host, ownLog };
}

test("a malformed Claude Code entry for the session's project gives no candidate, even beside a user entry of a newer release", { skip }, async (context) => {
  const home = await harnessHome(context, "claude-code");
  const plugin = await home.install(START);
  const { root } = await project(context);
  const user = await home.install("0.0.2", { stub: true });
  const record = path.join(home.folder, "plugins", "installed_plugins.json");
  const answering = { folder: plugin, release: START };
  assert.equal(newerInstalledRelease({ root: plugin, answering, projectDir: root })?.folder, user, "the user entry counts while no entry names the project");
  const value = JSON.parse(await readFile(record, "utf8"));
  value.plugins["prism@prism"].push({ scope: "project", projectPath: root, installPath: "relative/0.0.3" });
  await writeFile(record, JSON.stringify(value));
  assert.equal(newerInstalledRelease({ root: plugin, answering, projectDir: root }), null);
});

test("a newer release whose vendor folder is a link, or whose skills others can write, is not one Prism runs", { skip }, async (context) => {
  const home = await harnessHome(context, "codex");
  const plugin = await home.install(START);
  const newer = await home.install("0.0.2", { stub: true, keep: true });
  const answering = { folder: plugin, release: START };
  const outside = await mkdtemp(path.join(os.tmpdir(), "prism-vendor-"));
  removeLast(context, outside);
  assert.equal(newerInstalledRelease({ root: plugin, answering, projectDir: os.tmpdir() })?.finding, null);
  await chmod(path.join(newer, "skills"), 0o777);
  assert.equal(newerInstalledRelease({ root: plugin, answering, projectDir: os.tmpdir() })?.finding, `other users can write to ${path.join(newer, "skills")}`);
  await chmod(path.join(newer, "skills"), 0o755);
  await rename(path.join(newer, "vendor"), path.join(outside, "vendor"));
  await symlink(path.join(outside, "vendor"), path.join(newer, "vendor"));
  assert.equal(newerInstalledRelease({ root: plugin, answering, projectDir: os.tmpdir() })?.finding, `${path.join(newer, "vendor")} is a link`);
});

test("a newer release under a plugin cache folder that others can write is not one Prism runs", { skip }, async (context) => {
  const home = await harnessHome(context, "codex");
  const plugin = await home.install(START);
  await home.install("0.0.2", { stub: true, keep: true });
  defer(context, () => chmod(home.cache, 0o755));
  await chmod(home.cache, 0o777);
  const found = newerInstalledRelease({ root: plugin, answering: { folder: plugin, release: START }, projectDir: os.tmpdir() });
  assert.equal(found?.finding, `other users can write to ${home.cache}`);
});

test("a newer release whose folder others can write by the time the old release ended is not started, and the old one answers", { skip }, async (context) => {
  const { root, home, host, ownLog } = await session(context, "claude-code", (home) => ({ onClose: { path: path.join(home.cache, "0.0.2"), mode: 0o757 } }));
  const newer = await home.install("0.0.2", { stub: true });
  const answer = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.equal(textItems(answer)[0], "own answered list_reviewable_artifacts");
  assert.equal(textItems(answer).at(-1), `Prism found release 0.0.2 of its plugin installed in ${newer} but does not run it, because other users can write to ${newer}, so release ${START} still answers this session's tool calls.`);
  assert.equal(starts(await home.stubLog("0.0.2")), 0);
  assert.equal(starts(await readLog(ownLog)), 2, "the old release started again");
});

test("a call that the host cancelled still counts as running, so the next call does not move the session", { skip }, async (context) => {
  const { root, home, host } = await session(context);
  await home.install("0.0.2", { stub: true });
  await host.call("list_reviewable_artifacts", { projectRoot: root });
  const slow = host.call("slow", { ms: 15000 });
  await settled(async () => (await home.stubLog("0.0.2")).some((entry) => entry.message?.params?.name === "slow"), true);
  const id = (await home.stubLog("0.0.2")).find((entry) => entry.message?.params?.name === "slow").message.id;
  host.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } })}\n`);
  await home.install("0.0.3", { stub: true });
  const next = await host.call("list_reviewable_artifacts", { projectRoot: root });
  assert.equal(textItems(next)[0], "release 0.0.2 answered list_reviewable_artifacts");
  assert.equal(starts(await home.stubLog("0.0.3")), 0);
  await slow;
});

test("a host that ends the session during a move makes the relay exit only once the old release's process is gone, starting no other", { skip }, async (context) => {
  const { root, home, host, ownLog } = await session(context, "claude-code", () => ({ endDelay: 3000 }));
  await home.install("0.0.2", { stub: true });
  void host.call("list_reviewable_artifacts", { projectRoot: root }).catch(() => {});
  await settled(async () => (await readLog(ownLog)).some((entry) => entry.event === "closing"), true);
  assert.equal(await host.close(), 0);
  const exitedAt = Date.now();
  const ended = (await readLog(ownLog)).find((entry) => entry.event === "end");
  assert.ok(ended && ended.at <= exitedAt, "the old release ended before the relay exited");
  assert.equal(starts(await home.stubLog("0.0.2")), 0, "no newer release starts once the host ended the session");
});
