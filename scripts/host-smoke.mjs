#!/usr/bin/env node
// Installs this checkout into real Claude Code and Codex CLIs and calls a Prism record tool through each host, as an agent would.
// No model or API key is needed: Codex calls the tool through its app server, and Claude Code talks to a scripted local Messages API.
// The project names a remote record store, so the call proves the server starts the way the host starts it and can clone that store.
// A third check, codex-turn, runs one real Codex model turn against a scripted local Responses API, so the hooks run too.
// Each check also proves that the session's hooks and calls reached the one personal server in the host's Prism folder rather than running apart.
// Usage: node scripts/host-smoke.mjs [--marketplace <dir>] [claude|codex|codex-turn|antigravity]...  (defaults to claude, codex, codex-turn; CLAUDE_BIN, CODEX_BIN, AGY_BIN override the executables)
// --marketplace installs prism from that marketplace instead of this checkout, which is how a release checks its package; the plugin id follows the catalog name, prism@prism or prism@prism-preview.
// A CLAUDE_BIN, CODEX_BIN, or AGY_BIN that names a JavaScript file runs under this Node, which is how Windows starts an npm launcher without its .cmd shim.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeDevMarketplace } from "./dev-marketplace.mjs";

const checkout = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = args.indexOf("--marketplace");
const [, givenPath] = option === -1 ? [] : args.splice(option, 2);
if (option !== -1 && !givenPath) throw new Error("--marketplace needs a directory.");
const given = givenPath ? path.resolve(givenPath) : null;
const hosts = args.length ? args : ["claude", "codex", "codex-turn"];
const TOOL = "get_roadmap";
const TIMEOUT_MS = 180000;

const work = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-host-smoke-")));
// The repository's own marketplace files describe the published package, so both hosts install the checkout through a generated one.
const marketplace = given ?? await writeDevMarketplace(path.join(work, "marketplace"), checkout);
// A preview's catalog is named prism-preview, so the plugin's id and cache folder follow the catalog's own name.
const CATALOG = given ? JSON.parse(await readFile(path.join(given, ".claude-plugin", "marketplace.json"), "utf8")).name : "prism";
const PLUGIN_ID = `prism@${CATALOG}`;
const launcher = (bin, args) => /\.[cm]?js$/i.test(bin) ? [process.execPath, [bin, ...args]] : [bin, args];
const run = (command, args, options = {}) => execFileSync(...launcher(command, args), { stdio: "pipe", encoding: "utf8", ...options });
const start = (command, args, options) => spawn(...launcher(command, args), options);
const git = (cwd, ...args) => run("git", ["-c", "user.name=Prism Smoke", "-c", "user.email=smoke@example.invalid", ...args], { cwd });

// A bare remote with one commit, and a project whose workflow config names it as the record store.
async function fixture() {
  git(work, "init", "-q", "--bare", "-b", "main", "store.git");
  const seed = path.join(work, "seed");
  git(work, "clone", "-q", path.join(work, "store.git"), seed);
  git(seed, "checkout", "-q", "-b", "main");
  git(seed, "commit", "-q", "--allow-empty", "-m", "init");
  git(seed, "push", "-q", "-u", "origin", "main");
  const url = pathToFileURL(path.join(work, "store.git")).href;
  const project = path.join(work, "project");
  await mkdir(path.join(project, ".prism"), { recursive: true });
  await writeFile(path.join(project, ".prism/workflow.md"), `# Workflow config\n\n## Workspace\n- Store: ${url}\n- Repository: project\n`);
  git(project, "init", "-q");
  git(project, "add", ".");
  git(project, "commit", "-q", "-m", "init");
  // The clone path Prism promises, computed here independently: the first 16 hex characters of the SHA-256 of the store identity, which for a file:// store is file: and the folder's real path.
  const id = createHash("sha256").update(`file:${await realpath(path.join(work, "store.git"))}`).digest("hex").slice(0, 16);
  return { project, id };
}

// Each host gets a private home, config, and Prism app folder, so nothing touches the runner's own installation.
function hostEnvironment(name) {
  const root = path.join(work, name);
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:CLAUDE_|ANTHROPIC_|CODEX_|OPENAI_|ANTIGRAVITY_|JETSKI_|JULES_|PLUGIN_|PRISM_|XDG_STATE_HOME$)/.test(key)));
  return { root, appFolder: path.join(root, "app"), env: { ...environment, HOME: path.join(root, "home"), PRISM_REVIEW_APP_DIR: path.join(root, "app"), PRISM_REVIEW_BROWSER_ON_START: "off", GIT_CONFIG_NOSYSTEM: "1" } };
}

// The first text block is the tool's JSON result; later blocks are notes for the agent, such as sync reports or a missing repository name.
function firstText(content) {
  return (content || []).find((part) => part.type === "text")?.text ?? "";
}

function parseResult(name, text) {
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`${name}: ${TOOL} returned text that is not JSON: ${text.slice(0, 500)}`); }
  if (!("exists" in value && "valid" in value)) throw new Error(`${name}: ${TOOL} returned an unexpected shape: ${text.slice(0, 500)}`);
  return value;
}

function checkClone(name, appFolder, id) {
  const clone = path.join(appFolder, "stores", id);
  if (!existsSync(path.join(clone, ".git"))) throw new Error(`${name}: the remote store was not cloned to ${clone}`);
}

// A hook or call served apart from the personal server says so in the session's start context or its first tool result, which reach the model or the caller.
const APART_NOTICE = "Prism runs this session apart from your personal Prism server";
const readServerDiscovery = (appFolder) => readFile(path.join(appFolder, "review-app.json"), "utf8").then(JSON.parse, () => null);

// Modules the smoke test calls come from the plugin the host installed, which is the package under test, because a release checks a
// package from a checkout that has no built runtime. Both hosts keep a plugin in <home>/plugins/cache/<marketplace>/<plugin>/<folder>.
async function installedModule({ pluginHome }, ...relative) {
  const cache = path.join(pluginHome, "plugins", "cache", CATALOG, "prism");
  const folders = await readdir(cache).catch(() => []);
  const files = folders.map((folder) => path.join(cache, folder, ...relative)).filter((file) => existsSync(file));
  if (files.length !== 1) throw new Error(`expected one installed ${relative.join("/")} in ${cache}, found ${files.length ? files.join(", ") : "none"}`);
  return import(pathToFileURL(files[0]).href);
}
const personalServerControl = async (host) => (await installedModule(host, "dist", "server", "review", "review-app-client.mjs")).controlRequest;

async function checkOneServer(name, { appFolder, pluginHome }, texts) {
  const apart = texts.find((text) => text.includes(APART_NOTICE));
  if (apart !== undefined) throw new Error(`${name}: the session ran apart from the personal server: ${apart.slice(apart.indexOf(APART_NOTICE), apart.indexOf(APART_NOTICE) + 400)}\n--- personal server log\n${await serverLog(appFolder)}`);
  const discovery = await readServerDiscovery(appFolder);
  if (!(discovery?.protocol >= 2)) throw new Error(`${name}: no personal server of protocol 2 published its discovery file in ${appFolder}`);
  const controlRequest = await personalServerControl({ pluginHome });
  const health = await controlRequest(discovery, "GET", "/control/health").catch(async (error) => { throw new Error(`${name}: the personal server in ${appFolder} did not answer: ${error.message}\n--- discovery file\n${JSON.stringify({ pid: discovery.pid, port: discovery.port, pluginVersion: discovery.pluginVersion ?? null })}\n--- personal server log\n${await serverLog(appFolder)}`); });
  if (health.startedBy !== "plugin") throw new Error(`${name}: the personal server says it was started by ${health.startedBy}, not by the plugin's relays`);
}

// The personal server that a check's relays started outlives the host, so the check stops it before it removes the host's folder.
async function stopServer({ appFolder, pluginHome }) {
  const discovery = await readServerDiscovery(appFolder);
  if (!discovery) return;
  const controlRequest = await personalServerControl({ pluginHome });
  await controlRequest(discovery, "POST", "/control/shutdown", { handoff: false }).catch(() => {});
}

// A host command that runs past the limit, or exits while a process it started still holds its output open, fails its check with its own
// output, the processes still running, and the personal server's log, rather than holding the smoke test until the job's own limit.
const CLOSE_GRACE_MS = 15000;
const OUTPUT_LIMIT = 16000;
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// An npm launcher starts the host's native program as its own child, so a kill ends the whole tree, which on Windows only taskkill reaches.
function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); return; } catch {}
  }
  child.kill("SIGKILL");
}

// The node and host processes running now, with their parents and command lines, which name what a hung host still waits for.
function processReport() {
  try {
    if (process.platform === "win32") {
      const script = "Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(node|prism|codex|claude|agy|git|cmd|conhost|powershell|pwsh|bash)' } | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, $_.Name, $_.CommandLine }";
      return execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true, timeout: 30000 });
    }
    return execFileSync("ps", ["-eo", "pid,ppid,command"], { encoding: "utf8", timeout: 30000 }).split("\n").filter((line) => /node|prism|codex|claude|agy/.test(line)).join("\n");
  } catch (error) {
    return `(no process list: ${error.message})`;
  }
}

async function serverLog(appFolder) {
  const folder = path.join(appFolder, "logs");
  try {
    const names = await readdir(folder);
    const texts = await Promise.all(names.map(async (name) => `--- ${name}\n${(await readFile(path.join(folder, name), "utf8")).slice(-OUTPUT_LIMIT)}`));
    return texts.join("\n");
  } catch (error) {
    return `(no server log in ${folder}: ${error.code ?? error.message})`;
  }
}

async function runHost(name, command, args, options, appFolder) {
  const child = start(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let output = "";
  const take = (chunk) => { output = (output + chunk).slice(-OUTPUT_LIMIT); };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const closed = new Promise((resolve) => child.once("close", resolve));
  let timedOut = false;
  let processes = null;
  const timer = setTimeout(() => { timedOut = true; processes = processReport(); killTree(child); }, TIMEOUT_MS);
  const [code, signal] = await new Promise((resolve) => {
    child.once("error", (error) => { take(`\n${error.message}`); resolve([null, null]); });
    child.once("exit", (exitCode, exitSignal) => resolve([exitCode, exitSignal]));
  });
  clearTimeout(timer);
  const held = await Promise.race([closed.then(() => false), delay(CLOSE_GRACE_MS).then(() => true)]);
  if (held) {
    processes ??= processReport();
    child.stdout.destroy();
    child.stderr.destroy();
  }
  if (!timedOut && !held && code === 0) return output;
  const why = timedOut ? `did not finish within ${TIMEOUT_MS / 1000} seconds` : held ? `exited with ${code ?? signal}, but a process it started still held its output open ${CLOSE_GRACE_MS / 1000} seconds later` : `exited with ${code ?? signal}`;
  throw new Error(`${name} ${why}\n--- output\n${output}\n--- processes\n${processes ?? "(not listed)"}\n--- personal server log\n${await serverLog(appFolder)}`);
}

// Claude Code: install the checkout, then run one print-mode turn against a scripted model that calls the tool once.
async function claude({ project, id }) {
  const bin = process.env.CLAUDE_BIN || "claude";
  const { root, appFolder, env } = hostEnvironment("claude");
  env.CLAUDE_CONFIG_DIR = path.join(root, "config");
  const host = { appFolder, pluginHome: env.CLAUDE_CONFIG_DIR };
  await mkdir(env.HOME, { recursive: true });
  run(bin, ["plugin", "marketplace", "add", marketplace], { env });
  run(bin, ["plugin", "install", PLUGIN_ID], { env });
  let result = null;
  let offeredBash = false;
  let announcedKey = false;
  let announcedCli = false;
  const prismMcpTools = new Set();
  const bodies = [];
  const model = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    bodies.push(body);
    let json = {};
    try { json = JSON.parse(body); } catch {}
    // The SessionStart hook adds the session key and CLI hint to context, proving Prism hooks ran.
    announcedKey ||= /Prism session correlation key: [0-9a-f]{64}/.test(body);
    announcedCli ||= /Prism workflow tools run as CLI commands/.test(body);
    if (!request.url.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 1 }));
      return;
    }
    for (const entry of json.tools || []) {
      if (/prism[-_]review__/.test(entry.name)) {
        prismMcpTools.add(entry.name.split("__").at(-1));
      }
    }
    const last = json.messages?.at(-1);
    const answered = Array.isArray(last?.content) ? last.content.find((block) => block.type === "tool_result") : null;
    if (answered) result = answered;
    const hasBash = (json.tools || []).some((entry) => entry.name === "Bash");
    offeredBash ||= hasBash;
    const block = hasBash && !answered && !result
      ? { type: "tool_use", id: "toolu_prism_smoke", name: "Bash", input: { command: `prism ${TOOL}` } }
      : { type: "text", text: "done" };
    const stop = block.type === "tool_use" ? "tool_use" : "end_turn";
    const message = { id: "msg_prism_smoke", type: "message", role: "assistant", model: json.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    if (!json.stream) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ...message, content: [block], stop_reason: stop }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    event("message_start", { message });
    if (block.type === "text") {
      event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      event("content_block_delta", { index: 0, delta: { type: "text_delta", text: block.text } });
    } else {
      event("content_block_start", { index: 0, content_block: { ...block, input: {} } });
      event("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    }
    event("content_block_stop", { index: 0 });
    event("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
    event("message_stop", {});
    response.end();
  });
  await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${model.address().port}`;
    await runHost("claude", bin, ["-p", "Call the Prism roadmap CLI command.", "--allowedTools", "Bash", "--output-format", "json"], {
      cwd: project,
      env: { ...env, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: "sk-ant-prism-smoke", ENABLE_TOOL_SEARCH: "false", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" }
    }, appFolder);
  } catch (error) {
    await stopServer(host);
    throw error;
  } finally {
    model.close();
  }
  try {
    await checkOneServer("claude", host, bodies);
  } finally {
    await stopServer(host);
  }
  if (!announcedKey) throw new Error("claude: no Prism hook announced the session key, so the hooks did not run");
  if (!announcedCli) throw new Error("claude: no Prism hook announced CLI usage, so SessionStart CLI hint did not run");
  if (!offeredBash) throw new Error("claude: the model was never offered Bash");
  const actualMcpTools = [...prismMcpTools].sort();
  if (actualMcpTools.join(",") !== "verify_slice,wait_for_user_gate") {
    throw new Error(`claude: expected hybrid MCP tools [verify_slice, wait_for_user_gate], got [${actualMcpTools.join(", ")}]`);
  }
  if (!result) throw new Error(`claude: prism ${TOOL} was invoked but no tool result came back`);
  const text = typeof result.content === "string" ? result.content : firstText(result.content);
  if (result.is_error) throw new Error(`claude: prism ${TOOL} failed: ${text.slice(0, 1000)}`);
  parseResult("claude", text);
  checkClone("claude", appFolder, id);
}

// Starts `codex app-server` in a folder and returns a JSON-RPC `request` and a `close`.
async function appServer(bin, cwd, env) {
  const child = start(bin, ["app-server"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  const pending = new Map();
  let buffer = "";
  let next = 0;
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.id !== undefined && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    }
  });
  const exited = new Promise((resolve) => child.on("close", (code) => resolve(code)));
  const request = (method, params) => {
    const id = ++next;
    const answer = new Promise((resolve) => pending.set(id, resolve));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error(`codex: ${method} timed out; app server log: ${stderr}`)), TIMEOUT_MS).unref());
    const gone = exited.then((code) => { throw new Error(`codex: the app server exited with ${code} during ${method}: ${stderr}`); });
    return Promise.race([answer, timeout, gone]).then((message) => {
      if (message.error) throw new Error(`codex: ${method} failed: ${message.error.message}`);
      return message.result;
    });
  };
  try {
    await request("initialize", { clientInfo: { name: "prism-host-smoke", version: "1" } });
  } catch (error) {
    killTree(child);
    throw error;
  }
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialized" })}\n`);
  return { request, close: () => killTree(child) };
}

// Codex: install the checkout into a private home.
function installCodex(name) {
  const bin = process.env.CODEX_BIN || "codex";
  const host = hostEnvironment(name);
  host.env.CODEX_HOME = path.join(host.root, "codex-home");
  return { bin, ...host, pluginHome: host.env.CODEX_HOME };
}

async function addCodexPlugin({ bin, env }) {
  await mkdir(env.HOME, { recursive: true });
  await mkdir(env.CODEX_HOME, { recursive: true });
  run(bin, ["plugin", "marketplace", "add", marketplace], { env });
  run(bin, ["plugin", "add", PLUGIN_ID], { env });
}

// Codex: start a thread in the project and call the tool through the app server.
async function codex({ project, id }) {
  const host = installCodex("codex");
  await addCodexPlugin(host);
  const server = await appServer(host.bin, project, host.env);
  try {
    const started = await server.request("thread/start", { cwd: project });
    const threadId = started?.thread?.id;
    if (!threadId) throw new Error(`codex: thread/start returned no thread id: ${JSON.stringify(started).slice(0, 500)}`);
    const called = await server.request("mcpServer/tool/call", { threadId, server: "prism-review", tool: TOOL, arguments: { projectRoot: project } });
    const text = firstText(called.content);
    if (called.isError) throw new Error(`codex: ${TOOL} failed: ${text.slice(0, 1000)}`);
    parseResult("codex", text);
    checkClone("codex", host.appFolder, id);
    await checkOneServer("codex", host, (called.content || []).map((part) => part.text ?? ""));
  } finally {
    server.close();
    await stopServer(host);
  }
}

// Codex model turn: trusts Prism's hooks the way `/hooks` does, then runs one `codex exec` turn of a code-mode model
// against a scripted local Responses API. The scripted model writes one script that calls Prism tools, as gpt-6 models
// do, so the turn proves the hooks run, announce the session key, give the first call a context window, and link a
// Prism call that names an initiative to that initiative's run cost.
async function codexTurn() {
  const host = installCodex("codex-turn");
  await addCodexPlugin(host);
  const { bin, env } = host;
  const project = path.join(work, "turn-project");
  const initiative = path.join(project, ".prism", "initiatives", "demo");
  await mkdir(path.join(initiative, "slices", "alpha"), { recursive: true });
  await writeFile(path.join(project, ".prism", "workflow.md"), "# Workflow config\n\n## Workspace\n- Repository: turn-project\n\n## Run statistics\n- Collection: on\n");
  await writeFile(path.join(initiative, "state.json"), JSON.stringify({ schemaVersion: 1, settings: {}, active: [{ slice: "alpha", activity: "implementation", label: "alpha", workers: ["worker"] }], pending: [], next: [], evidence: [] }));
  git(project, "init", "-q");

  const listed = await (async () => {
    const server = await appServer(bin, project, env);
    try { return await server.request("hooks/list", { cwds: [project] }); } finally { server.close(); }
  })();
  const hooks = (listed?.data ?? []).flatMap((entry) => entry.hooks ?? []).filter((hook) => hook.pluginId === PLUGIN_ID);
  if (hooks.length === 0) throw new Error(`codex: hooks/list shows no Prism hooks: ${JSON.stringify(listed).slice(0, 500)}`);
  const trust = hooks.map((hook) => {
    const [hash, contentHash] = hook.currentHash.split("/");
    return `\n[hooks.state.${JSON.stringify(hook.key)}]\ntrusted_hash = ${JSON.stringify(hash)}\n${contentHash ? `trusted_content_hash = ${JSON.stringify(contentHash)}\n` : ""}`;
  }).join("");

  const results = [];
  const bodies = [];
  let announced = false;
  const model = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    bodies.push(body);
    if (request.method !== "POST" || !request.url.endsWith("/responses")) {
      response.writeHead(404);
      response.end();
      return;
    }
    const json = JSON.parse(body);
    const key = body.match(/Prism session correlation key: ([0-9a-f]{64})/)?.[1];
    const dataDirectory = body.match(/Prism plugin data directory: (.+?)\. Pass both/)?.[1];
    announced ||= Boolean(key && dataDirectory);
    const output = (json.input ?? []).find((item) => item.type === "custom_tool_call_output");
    if (output) results.push(...[output.output].flat().map((part) => typeof part === "string" ? part : part.text ?? ""));
    const session = JSON.stringify({ mode: "active", correlationKey: key, dataDirectory });
    const script = [
      `const capacity = await tools.mcp__prism_review__resolve_session_capacity({ projectRoot: ${JSON.stringify(project)}, session: ${session} });`,
      `await tools.mcp__prism_review__get_initiative({ projectRoot: ${JSON.stringify(project)}, initiative: "demo" });`,
      `const consumption = await tools.mcp__prism_review__summarize_session_consumption({ projectRoot: ${JSON.stringify(project)}, correlationKey: ${JSON.stringify(key)}, dataDirectory: ${JSON.stringify(dataDirectory)} });`,
      `text(JSON.stringify({ capacity: capacity.structuredContent, consumption: consumption.structuredContent }));`
    ].join("\n");
    const item = output || !key
      ? { type: "message", id: "msg_turn", role: "assistant", content: [{ type: "output_text", text: "done" }] }
      : { type: "custom_tool_call", id: "ct_turn", call_id: "call_turn", name: "exec", input: script };
    response.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    event("response.created", { response: { id: "resp_turn" } });
    event("response.output_item.done", { output_index: 0, item });
    event("response.completed", { response: { id: "resp_turn", usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1010 } } });
    response.end();
  });
  await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
  const turnEnv = { ...env, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
  try {
    const base = `http://127.0.0.1:${model.address().port}/v1`;
    const config = path.join(env.CODEX_HOME, "config.toml");
    const existing = existsSync(config) ? await readFile(config, "utf8") : "";
    await writeFile(config, `model = "gpt-6-luna"\nopenai_base_url = ${JSON.stringify(base)}\n${existing}${trust}`);
    run(bin, ["login", "--with-api-key"], { env: turnEnv, input: "sk-prism-smoke", stdio: ["pipe", "pipe", "pipe"] });
    await runHost("codex exec", bin, ["exec", "--skip-git-repo-check", "-s", "read-only", "-c", "approval_policy=\"never\"", "Run the Prism checks."], { cwd: project, env: turnEnv }, host.appFolder);
  } catch (error) {
    await stopServer(host);
    throw error;
  } finally {
    model.close();
  }
  try {
    await checkOneServer("codex-turn", host, [...bodies, ...results]);
  } finally {
    await stopServer(host);
  }
  if (!announced) throw new Error("no Prism hook announced the session key, so the hooks did not run");
  const reported = results.map((text) => text.match(/\{"capacity".*\}/s)?.[0]).find(Boolean);
  if (!reported) throw new Error(`the script returned no result: ${results.join("\n").slice(0, 1000)}`);
  const { capacity, consumption } = JSON.parse(reported);
  const diagnosis = await configReadDiagnosis(host, project, turnEnv);
  console.log(`# codex-turn: ${diagnosis}`);
  if (capacity?.status !== "SUPPORTED") throw new Error(`the first call's capacity is ${capacity?.status} (${capacity?.reasonCode}); ${diagnosis}`);
  const targets = consumption?.runMeasures?.attribution?.targets ?? [];
  if (!targets.some((entry) => entry.target?.initiative === "demo")) {
    throw new Error(`the get_initiative call was not linked to initiative demo: ${JSON.stringify(consumption?.runMeasures?.attribution).slice(0, 1000)}`);
  }
}

// Capacity needs Codex's effective settings, which the server reads from a Codex app server within a short bound.
// The same read is repeated here with that bound and with a long one and the times are logged, so the log shows how close the read comes to its bound and, when capacity is unavailable, whether the read was too slow or failed.
async function configReadDiagnosis(host, project, environment) {
  const { inspectCodexEffectiveConfig } = await installedModule(host, "dist", "server", "session", "host-adapters", "codex-config.mjs");
  const attempt = async (timeoutMs) => {
    const started = Date.now();
    const result = timeoutMs ? await inspectCodexEffectiveConfig({ cwd: project, environment, timeoutMs }) : await inspectCodexEffectiveConfig({ cwd: project, environment });
    return `${result.status}${result.reasonCode ? ` (${result.reasonCode})` : ""} in ${Date.now() - started} ms`;
  };
  return `a direct config read gave ${await attempt()} with the server's bound and ${await attempt(30000)} with 30 s`;
}

async function antigravity() {
  const bin = process.env.AGY_BIN || "agy";
  const { root, appFolder, env } = hostEnvironment("antigravity");
  env.ANTIGRAVITY_CONFIG_DIR = path.join(root, "config");
  const pluginDir = existsSync(path.join(marketplace, "prism", ".antigravity-plugin", "plugin.json")) ? path.join(marketplace, "prism") : marketplace;
  await mkdir(env.HOME, { recursive: true });
  await mkdir(env.ANTIGRAVITY_CONFIG_DIR, { recursive: true });

  const validateOut = run(bin, ["plugin", "validate", "--json", pluginDir], { env });
  let validated;
  try { validated = JSON.parse(validateOut); } catch { throw new Error(`antigravity: plugin validate --json output is not JSON: ${validateOut.slice(0, 500)}`); }
  if (validated?.valid === false || (Array.isArray(validated?.errors) && validated.errors.length > 0)) {
    throw new Error(`antigravity: plugin validation failed: ${validateOut.slice(0, 500)}`);
  }
  if (validated?.components && (validated.components.mcpServers !== 1 || validated.components.hooks !== 1 || validated.components.skills !== 20)) {
    throw new Error(`antigravity: unexpected component counts: ${JSON.stringify(validated.components)}`);
  }
  const agyMcp = JSON.parse(await readFile(path.join(pluginDir, "mcp_config.json"), "utf8"));
  if (agyMcp?.mcpServers?.["prism-review"]?.env?.PRISM_MCP_TOOLS !== "wait_for_user_gate,verify_slice") {
    throw new Error(`antigravity: expected hybrid PRISM_MCP_TOOLS in mcp_config.json, got ${JSON.stringify(agyMcp)}`);
  }
  if (agyMcp?.mcpServers?.["prism-review"]?.tools?.wait_for_user_gate?.background !== "always") {
    throw new Error(`antigravity: expected wait_for_user_gate background=always in mcp_config.json`);
  }

  run(bin, ["plugin", "install", pluginDir], { env });

  const listOut = run(bin, ["plugin", "list", "--json"], { env });
  let plugins;
  try { plugins = JSON.parse(listOut); } catch { throw new Error(`antigravity: plugin list --json output is not JSON: ${listOut.slice(0, 500)}`); }
  const installed = Array.isArray(plugins) ? plugins.find((entry) => entry && entry.name === "prism") : null;
  if (!installed) throw new Error(`antigravity: prism plugin missing after install: ${listOut.slice(0, 500)}`);
  if (installed.enabled === false) throw new Error(`antigravity: prism plugin is disabled after install: ${listOut.slice(0, 500)}`);

  const child = start(bin, ["acp"], { cwd: work, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4000); });
  const pending = new Map();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message.id !== undefined && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
    }
  });
  const exited = new Promise((resolve) => child.on("close", (code) => resolve(code)));
  try {
    const initPromise = new Promise((resolve) => pending.set(1, resolve));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "prism-host-smoke", version: "1" } } })}\n`);
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error(`antigravity: agy acp initialize timed out; stderr: ${stderr}`)), TIMEOUT_MS).unref());
    const gone = exited.then((code) => { throw new Error(`antigravity: agy acp exited with ${code} during initialize: ${stderr}`); });
    const answer = await Promise.race([initPromise, timeout, gone]);
    if (answer.error) throw new Error(`antigravity: agy acp initialize failed: ${answer.error.message}`);
    if (answer.result?.protocolVersion !== 1) throw new Error(`antigravity: unexpected ACP protocolVersion ${JSON.stringify(answer.result?.protocolVersion)}`);
  } finally {
    try { child.stdin.end(); } catch {}
    killTree(child);
    await stopServer({ appFolder, pluginHome: env.ANTIGRAVITY_CONFIG_DIR }).catch(() => {});
  }
}

const runners = { claude, codex, "codex-turn": codexTurn, antigravity };
let failed = false;
try {
  const setup = await fixture();
  for (const host of hosts) {
    if (!runners[host]) throw new Error(`Unknown host ${host}; use claude, codex, codex-turn, or antigravity.`);
    try {
      await runners[host](setup);
      console.log(
        host === "codex-turn"
          ? "ok - codex-turn ran a code-mode model turn with Prism hooks, capacity, and run attribution"
          : host === "antigravity"
            ? "ok - antigravity validated the plugin, installed it, and initialized agy acp"
            : `ok - ${host} called ${TOOL} on a remote record store`
      );
    } catch (error) {
      failed = true;
      console.log(`not ok - ${host}: ${error.stderr || error.message}`);
    }
  }
} finally {
  await rm(work, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
