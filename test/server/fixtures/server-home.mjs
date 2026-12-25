import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, copyFile, link, mkdtemp, readFile, readdir, realpath, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { control, hostEnv, readDiscovery } from "./personal-server.mjs";
import { pluginCopy } from "./plugin-release.mjs";
import { defer, removeLast } from "./teardown.mjs";
import { settled } from "./wait.mjs";

// The server home of a test's own application folder, driven from outside: release packages of any release number, the start that a
// harness or the desktop app makes, and what the running server says of itself. Contract: docs/plans/server-home/slice.md.

export const PACKAGE_FILE = "server-release.json";
const STORE_FORMAT = 1;

/** The facts that a release package states about itself (§1). */
export const facts = (release, fields = {}) => ({ schemaVersion: 1, release, storeFormat: STORE_FORMAT, minimumNode: 22, desktopProtocol: 1, minimumDesktopProtocol: 1, ...fields });

/**
 * A release package of `release`: a copy of the built plugin with its facts, changed by `fields`. With `failsInHome` its server and its
 * desktop entry end with code 4 when they run from a server home, and only there, so the copy itself still starts and serves.
 * With `nodeLog` its server, when it runs from a server home, first adds the Node.js program that runs it to that file (§17).
 */
export async function releasePackage(context, release, { fields = {}, failsInHome = false, nodeLog = null, hooks = {} } = {}) {
  const root = await pluginCopy(context, release, { hooks });
  await writeFile(path.join(root, PACKAGE_FILE), `${JSON.stringify(facts(release, fields), null, 2)}\n`);
  if (failsInHome) {
    for (const name of ["review-app", "desktop-entry"]) {
      const file = path.join(root, "dist", "server", `${name}.mjs`);
      await rename(file, path.join(root, "dist", "server", `${name}-whole.mjs`));
      await writeFile(file, `if (import.meta.url.includes("/server-home/")) process.exit(4);\nawait import("./${name}-whole.mjs");\n`);
    }
  }
  if (nodeLog) {
    const file = path.join(root, "dist", "server", "review-app.mjs");
    await rename(file, path.join(root, "dist", "server", "review-app-logged.mjs"));
    const line = `${JSON.stringify(release)} + " " + process.execPath + "\\n"`;
    await writeFile(file, `import { appendFileSync } from "node:fs";\nif (import.meta.url.includes("/server-home/")) appendFileSync(${JSON.stringify(nodeLog)}, ${line});\nawait import("./review-app-logged.mjs");\n`);
  }
  return root;
}

/** The Node.js programs that ran the server of `release` from the server home, each once, as `nodeLog` of releasePackage recorded them. */
export const nodesOf = (nodeLog, release) => readFile(nodeLog, "utf8").then((text) => [...new Set(text.split("\n").filter((line) => line.startsWith(`${release} `)).map((line) => line.slice(release.length + 1)))], () => []);

/** The Node.js of this test under another path, so a process it runs is told from one that the test's own Node.js runs. */
export async function anotherNode(context) {
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-node-")));
  removeLast(context, folder);
  const node = path.join(folder, path.basename(process.execPath));
  // A hard link costs nothing, but only within one file system.
  await link(process.execPath, node).catch(() => copyFile(process.execPath, node).then(() => chmod(node, 0o755)));
  return node;
}

export const homeFolder = (folder) => path.join(folder.directory, "server-home");
export const releaseFolder = (folder, release) => path.join(homeFolder(folder), "releases", release);
export const readHome = (folder) => readFile(path.join(homeFolder(folder), "home.json"), "utf8").then(JSON.parse, () => null);
/** The release folders that the server home holds, by name, without a folder that an install still writes. */
export const installed = async (folder) => (await readdir(path.join(homeFolder(folder), "releases")).catch(() => [])).filter((name) => /^\d/.test(name)).sort();

/** The health of the server that answers in the folder now, or null. */
export async function health(folder) {
  const discovery = await readDiscovery(folder.directory);
  if (!discovery || discovery.handoff === true) return null;
  const answer = await control(discovery, "/control/health", { timeoutMs: 5000 }).catch(() => null);
  return answer?.status === 200 ? answer.body : null;
}

/** Waits until a server of `release` answers, and returns its health. */
export async function serving(folder, release) {
  const answer = await settled(() => health(folder), (value) => value?.pluginVersion === release, { timeout: 45000 });
  assert.equal(answer?.pluginVersion, release, `the server runs release ${release}`);
  return answer;
}

/**
 * Runs a copy's server entry as a harness's MCP server starts it, on the Node.js `node`; `ended` settles with its exit code. The child
 * stays referenced, since nothing else keeps the test's event loop alive while it awaits `ended`; the folder's teardown stops a copy that serves itself.
 */
export function launch(root, folder, env = {}, node = process.execPath) {
  const child = spawn(node, [path.join(root, "dist", "server", "review-app.mjs")], { cwd: folder.parent, env: hostEnv(folder, env), stdio: "ignore", detached: true });
  return { child, ended: new Promise((resolve) => child.once("exit", (code) => resolve(code))) };
}

/** Starts the server from a copy and waits until any server answers. */
export async function startFrom(root, folder, env = {}, node = process.execPath) {
  const started = launch(root, folder, env, node);
  const answer = await settled(() => health(folder), Boolean, { timeout: 45000 });
  assert.ok(answer, "a server answers");
  return { ...started, health: answer };
}

/** Asserts that the server runs `release` from its folder in the server home. */
export async function runsFromHome(folder, release) {
  const answer = await serving(folder, release);
  assert.equal(answer.root, releaseFolder(folder, release), "the server's code is the server home's");
  assert.deepEqual(answer.home, { state: "in-use", reason: null });
  assert.equal((await readHome(folder))?.current, release);
  return answer;
}

/** Stops the server that runs in the folder, as a restart does, and waits until it is gone. */
export async function stopServer(folder) {
  const discovery = await readDiscovery(folder.directory);
  await control(discovery, "/control/shutdown", { method: "POST", body: { handoff: false } });
  const alive = () => { try { process.kill(discovery.pid, 0); return true; } catch { return false; } };
  assert.equal(await settled(alive, false, { timeout: 45000 }), false, "the server stopped");
}

/** The texts of a tool result. */
export const texts = (message) => (message?.result?.content ?? []).filter((item) => item.type === "text").map((item) => item.text);

/**
 * The desktop entry of a package, driven over its standard streams as the desktop app drives it, never ended by a signal: every line it
 * sent, `send`, `next(type, count)`, which waits for the count-th line of a type, and `exited`.
 */
export function desktopFrom(context, root, folder, env = {}) {
  const child = spawn(process.execPath, [path.join(root, "dist", "server", "desktop-entry.mjs")], { cwd: folder.parent, env: hostEnv(folder, env), stdio: ["pipe", "pipe", "ignore"] });
  const lines = [];
  readline.createInterface({ input: child.stdout }).on("line", (line) => lines.push(JSON.parse(line)));
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)));
  child.stdin.on("error", () => {});
  defer(context, async () => {
    if (child.exitCode === null && child.signalCode === null) child.stdin.end(`${JSON.stringify({ type: "stop" })}\n`);
    await exited;
  });
  const of = (type) => lines.filter((line) => line.type === type);
  const next = async (type, count = 1) => {
    await settled(() => of(type).length >= count || child.exitCode !== null, true, { timeout: 60000 });
    assert.ok(of(type).length >= count, `the entry sent ${count} ${type}: ${JSON.stringify(lines)}`);
    return of(type)[count - 1];
  };
  return { child, lines, of, next, exited, send: (message) => child.stdin.write(`${JSON.stringify(message)}\n`) };
}
