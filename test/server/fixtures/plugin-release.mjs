import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { hostEnv, readDiscovery } from "./personal-server.mjs";
import { settled } from "./wait.mjs";
import { defer, removeLast } from "./teardown.mjs";

// A Prism plugin of another release: a copy of this checkout's built plugin whose manifests name that release, so a test can run a
// personal server, an MCP relay, a hook relay, or the prism command of that release beside the checkout's own.

export const CHECKOUT = fileURLToPath(new URL("../../../", import.meta.url));
const COPIED = ["dist", "vendor", "skills", ".claude-plugin", ".codex-plugin", ".antigravity-plugin", "mcp_config.json", "hooks.json"];

/** Copies the built plugin into a private folder, names `release` in every manifest, and adds each hook command of `hooks` by name. */
export async function pluginCopy(context, release, { hooks = {} } = {}) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-release-")));
  removeLast(context, parent);
  const root = path.join(parent, "prism");
  for (const entry of COPIED) {
    await cp(path.join(CHECKOUT, entry), path.join(root, entry), {
      recursive: true,
      filter: (source) => {
        const relative = path.relative(CHECKOUT, source);
        return !relative.split(path.sep).includes("node_modules") && relative !== path.join("dist", "native");
      }
    }).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }
  for (const manifest of [".claude-plugin", ".codex-plugin", ".antigravity-plugin"]) {
    const file = path.join(root, manifest, "plugin.json");
    const value = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, `${JSON.stringify({ ...value, version: release }, null, 2)}\n`);
  }
  for (const [name, source] of Object.entries(hooks)) await writeFile(path.join(root, "dist", "hooks", `${name}.mjs`), source);
  return root;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

/** Starts the personal server of the plugin at `root`, as a relay of that plugin starts it, and waits for its discovery file. */
export async function startAppFrom(root, folder, env = {}) {
  const child = spawn(process.execPath, [path.join(root, "dist", "server", "review-app.mjs")], { cwd: folder.parent, env: hostEnv(folder, env), stdio: "ignore", detached: true });
  child.unref();
  const discovery = await settled(() => readDiscovery(folder.directory), (value) => value?.pid === child.pid);
  assert.equal(discovery?.pid, child.pid, "the app published its discovery file");
  return discovery;
}

/** Resolves once the process is gone. */
export async function gone(pid) {
  assert.equal(await settled(() => alive(pid), false), false, `process ${pid} ended`);
}

/** The MCP relay of the plugin at `root`, as a host starts it, speaking JSON-RPC lines, initialized with the given client. */
export async function relayFrom(context, root, { cwd, env, client = { name: "personal-server-test", version: "1" } }) {
  const child = spawn(process.execPath, [path.join(root, "dist", "server", "mcp.mjs")], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const pending = new Map();
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.id !== undefined && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  defer(context, async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
    await exited;
    clearTimeout(timer);
  });
  let next = 1;
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, resolve);
    exited.then((code) => reject(new Error(`The relay exited with code ${code}: ${stderr}`)));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: client });
  return { child, send, call: (name, args = {}) => send("tools/call", { name, arguments: args }), stderr: () => stderr };
}

/** Runs a command of the plugin at `root`: a hook command by name, or the dist/server/cli.mjs command line with arguments. */
export function runFrom(root, { hook, args = [], input = "", env, cwd = os.tmpdir() }) {
  const file = hook ? path.join(root, "dist", "hooks", `${hook}.mjs`) : path.join(root, "dist", "server", "cli.mjs");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file, ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 120000);
    child.on("close", (code) => { clearTimeout(timer); resolve({ stdout, stderr, code }); });
    child.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
}

export const textItems = (message) => (message?.result?.content ?? []).filter((item) => item.type === "text").map((item) => item.text);
