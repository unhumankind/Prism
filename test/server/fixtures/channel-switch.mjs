import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { CHECKOUT, runFrom } from "./plugin-release.mjs";
import { hostEnv, stateFolder } from "./personal-server.mjs";
import { defer, removeLast } from "./teardown.mjs";

// The machine of a channel switch test: a stand-in for GitHub's REST API that answers the pull requests, commit statuses, and commits a
// test plans, and stub `claude` and `codex` programs that keep their marketplaces and plugins, Codex's config.toml included, in a
// temporary home, answer the plugin commands in the forms the real hosts printed when probed (Claude Code 2.1.353, Codex 0.147.0), and
// log every command. No test reaches GitHub, the real ~/.claude, ~/.codex, or the person's Prism folder.

export const REPOSITORY = "unhumankind/Prism";
export const PULL_REQUEST = 745;
export const RELEASE = JSON.parse(readFileSync(path.join(CHECKOUT, ".claude-plugin", "plugin.json"), "utf8")).version;
export const HEAD = "a".repeat(40);
export const SHA = "b1c2d3e4f5a6".padEnd(40, "7");
export const VERSION = (build = 2) => `${RELEASE}-pr.${PULL_REQUEST}.${build}`;
export const SUCCESS = (version = VERSION(), sha = SHA) => ({ context: "Preview", state: "success", description: `${version} on preview/pr-${PULL_REQUEST} at ${sha.slice(0, 12)}` });

/** The machine name segment of a preview branch and restore tag, as the contract derives it from the host name. */
export const machineSegment = () => (os.hostname().split(".")[0] || "machine").replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "") || "machine";

const STUB = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const program = path.basename(process.argv[1]);
const argv = process.argv.slice(2);
fs.appendFileSync(process.env.PRISM_HARNESS_LOG, JSON.stringify({ program, argv, at: Date.now() }) + "\\n");
const stateFile = path.join(process.env.PRISM_HARNESS_STATES, program + ".json");
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { marketplaces: {}, plugins: {} };
const plans = fs.existsSync(process.env.PRISM_HARNESS_PLANS) ? JSON.parse(fs.readFileSync(process.env.PRISM_HARNESS_PLANS, "utf8")) : {};
const key = argv.filter((arg) => arg !== "--json").join(" ");
const plan = (plans[program] ?? {})[key] ?? null;
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const out = (value) => process.stdout.write(typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\\n");
const fail = (text, code = 1) => { process.stderr.write(text + "\\n"); process.exit(code); };
if (plan) { if (plan.stdout !== undefined) out(plan.stdout); if (plan.stderr) process.stderr.write(plan.stderr + "\\n"); process.exit(plan.code ?? 0); }
const catalogFile = program === "claude" ? [".claude-plugin", "marketplace.json"] : [".agents", "plugins", "marketplace.json"];
// The release a marketplace offers: a local catalog's preview entry resolves through the planned versions of its pinned commit.
function offered(market) {
  const source = state.marketplaces[market]?.source;
  if (!source || !path.isAbsolute(source)) return state.marketplaces[market]?.release ?? null;
  const entry = JSON.parse(fs.readFileSync(path.join(source, ...catalogFile), "utf8")).plugins[0].source;
  return (plans.versions ?? {})[entry.sha] ?? null;
}
const marketOf = (id) => id.split("@")[1];
const installPath = (id, release) => path.join(process.env.HOME, "cache", marketOf(id), "prism", release);
// Codex keeps whether a plugin is enabled in config.toml, which the switch edits by hand, so the stub reads and writes it there.
const configFile = () => path.join(process.env.CODEX_HOME || path.join(process.env.HOME, ".codex"), "config.toml");
const config = () => fs.existsSync(configFile()) ? fs.readFileSync(configFile(), "utf8") : "";
function tableEnabled(id) {
  const lines = config().split(/\\r?\\n/);
  const start = lines.findIndex((line) => line.trim() === '[plugins."' + id + '"]');
  if (start < 0) return null;
  for (const line of lines.slice(start + 1)) {
    if (line.trim().startsWith("[")) break;
    const match = /^\\s*enabled\\s*=\\s*(true|false)\\s*$/.exec(line);
    if (match) return match[1] === "true";
  }
  return null;
}
function writeTable(id, present) {
  const lines = config().split("\\n");
  const start = lines.findIndex((line) => line.trim() === '[plugins."' + id + '"]');
  if (start >= 0) {
    let end = start + 1;
    while (end < lines.length && !lines[end].trim().startsWith("[")) end++;
    lines.splice(start, end - start);
  }
  let text = lines.join("\\n").replace(/\\n*$/, "\\n");
  if (present) text += '\\n[plugins."' + id + '"]\\nenabled = true\\n';
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), text.replace(/^\\n+/, ""));
}
const enabled = (id) => program === "codex" ? tableEnabled(id) !== false : state.plugins[id].enabled;
if (program === "claude") {
  if (key === "plugin list") out(Object.entries(state.plugins).map(([id, plugin]) => ({ id, version: plugin.release, scope: "user", enabled: plugin.enabled, installPath: installPath(id, plugin.release) })));
  else if (key === "plugin marketplace list") out(Object.entries(state.marketplaces).map(([name, market]) => ({ name, source: "directory", path: market.source })));
  else if (key.startsWith("plugin marketplace add ")) {
    const name = JSON.parse(fs.readFileSync(path.join(argv[3], ...catalogFile), "utf8")).name;
    state.marketplaces[name] = { source: argv[3] }; save(); out({ command: "marketplace-add", outcome: "ok", marketplace: name });
  } else if (key.startsWith("plugin marketplace update ")) { if (!state.marketplaces[argv[3]]) fail("Marketplace '" + argv[3] + "' not found"); out({ command: "marketplace-update", outcome: "ok", marketplace: argv[3] }); }
  else if (/^plugin (install|update|disable|enable|uninstall) \\S+ --scope user$/.test(key)) {
    const [, verb, id] = argv;
    const plugin = state.plugins[id];
    if (verb === "install") { if (!plugin) { const release = offered(marketOf(id)); if (!release) fail("Plugin " + id + " not found"); state.plugins[id] = { release, enabled: true }; } }
    else if (!plugin) fail('Plugin "' + id + '" is not installed in user scope.');
    else if (verb === "update") plugin.release = offered(marketOf(id)) ?? plugin.release;
    else if (verb === "disable") { if (!plugin.enabled) fail('Plugin "' + id + '" is already disabled at user scope'); plugin.enabled = false; }
    else if (verb === "enable") { if (plugin.enabled) fail('Plugin "' + id + '" is already enabled at user scope'); plugin.enabled = true; }
    else if (verb === "uninstall") delete state.plugins[id];
    save(); out({ command: verb, outcome: "ok", pluginId: id });
  } else fail("the stub claude does not know: " + argv.join(" "), 2);
} else if (program === "codex") {
  if (/^plugin list --marketplace \\S+$/.test(key)) {
    const market = argv[argv.indexOf("--marketplace") + 1];
    out({ installed: Object.entries(state.plugins).filter(([id]) => marketOf(id) === market).map(([id, plugin]) => ({ pluginId: id, name: "prism", marketplaceName: market, version: plugin.release, installed: true, enabled: enabled(id) })), available: [] });
  } else if (key === "plugin marketplace list") out({ marketplaces: Object.entries(state.marketplaces).map(([name, market]) => ({ name, root: market.source })) });
  else if (key.startsWith("plugin marketplace add ")) {
    const name = JSON.parse(fs.readFileSync(path.join(argv[3], ...catalogFile), "utf8")).name;
    if (state.marketplaces[name] && state.marketplaces[name].source !== argv[3]) fail("Error: marketplace '" + name + "' is already added from a different source; remove it before adding this source");
    const already = Boolean(state.marketplaces[name]);
    state.marketplaces[name] = { source: argv[3] }; save(); out({ marketplaceName: name, installedRoot: argv[3], alreadyAdded: already });
  } else if (/^plugin marketplace remove \\S+$/.test(key)) { delete state.marketplaces[argv[3]]; save(); out("Removed marketplace \`" + argv[3] + "\`.\\n"); }
  else if (/^plugin add \\S+$/.test(key)) {
    const id = argv[2];
    if (!state.marketplaces[marketOf(id)]) fail("Error: marketplace " + marketOf(id) + " is not configured");
    const release = offered(marketOf(id));
    if (!release) fail("Error: plugin " + id + " not found");
    state.plugins[id] = { release }; save();
    if (tableEnabled(id) === null) writeTable(id, true);
    out({ pluginId: id, version: release, installedPath: installPath(id, release) });
  } else if (/^plugin remove \\S+$/.test(key)) { const id = argv[2]; delete state.plugins[id]; save(); writeTable(id, false); out({ pluginId: id, name: "prism", marketplaceName: marketOf(id) }); }
  else fail("the stub codex does not know: " + argv.join(" "), 2);
}
`;

const HIDDEN = ["claude", "codex", "agy"];
const kept = (inherited) => inherited.split(path.delimiter).filter(Boolean).filter((folder) => !HIDDEN.some((name) => existsSync(path.join(folder, name))));
const lines = (file) => existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];

/** The commands a harness runs that only read: listing plugins and marketplaces. */
export const READS = /^(claude|codex) plugin (list|marketplace list)\b/;

/**
 * A switch machine: { folder, preview, env, codexConfig, claudeSettings, log(), commands(), changes(), state(program), setState(program, value), setPlans(value) },
 * with the stable state folder of hostEnv, the preview folder beside it, stub harnesses named by harnesses on PATH, and a home of its own.
 */
export async function switchMachine(context, { harnesses = ["claude", "codex"], github } = {}) {
  const folder = await stateFolder(context);
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-switch-")));
  removeLast(context, parent);
  const bin = path.join(parent, "bin");
  const home = path.join(parent, "home");
  const states = path.join(parent, "states");
  for (const directory of [bin, home, states]) await mkdir(directory, { recursive: true });
  for (const name of harnesses) {
    await writeFile(path.join(bin, name), STUB);
    chmodSync(path.join(bin, name), 0o755);
  }
  const files = { log: path.join(parent, "harness.jsonl"), plans: path.join(parent, "plans.json") };
  const env = hostEnv(folder, {
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: undefined,
    CODEX_HOME: undefined,
    GH_TOKEN: undefined,
    GITHUB_TOKEN: undefined,
    PATH: [bin, ...kept(process.env.PATH ?? "")].join(path.delimiter),
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    PRISM_GITHUB_API: github?.url ?? "http://127.0.0.1:9",
    PRISM_HARNESS_LOG: files.log,
    PRISM_HARNESS_STATES: states,
    PRISM_HARNESS_PLANS: files.plans
  });
  await writeFile(files.plans, JSON.stringify({ versions: { [SHA]: VERSION() } }));
  const stateFile = (program) => path.join(states, `${program}.json`);
  return {
    folder,
    preview: `${folder.directory}-preview`,
    home,
    env,
    codexConfig: path.join(home, ".codex", "config.toml"),
    log: () => lines(files.log),
    commands: () => lines(files.log).map((entry) => [entry.program, ...entry.argv].join(" ")),
    /** The commands that changed a harness, without the listings. */
    changes: () => lines(files.log).map((entry) => [entry.program, ...entry.argv].join(" ")).filter((command) => !READS.test(command)),
    state: (program) => existsSync(stateFile(program)) ? JSON.parse(readFileSync(stateFile(program), "utf8")) : { marketplaces: {}, plugins: {} },
    setState: (program, value) => writeFile(stateFile(program), JSON.stringify(value)),
    setPlans: (value) => writeFile(files.plans, JSON.stringify({ versions: { [SHA]: VERSION() }, ...value }))
  };
}

/** The stable install the README leaves in each harness, with Codex's config.toml holding the plugin's table among others. */
export async function stableInstalled(machine, { claude = true, codex = true, enabled = true } = {}) {
  if (claude) await machine.setState("claude", { marketplaces: { prism: { source: REPOSITORY, release: RELEASE } }, plugins: { "prism@prism": { release: RELEASE, enabled } } });
  if (codex) {
    await machine.setState("codex", { marketplaces: { prism: { source: "/fake/marketplaces/prism", release: RELEASE } }, plugins: { "prism@prism": { release: RELEASE } } });
    await mkdir(path.dirname(machine.codexConfig), { recursive: true });
    await writeFile(machine.codexConfig, `# my settings\nmodel = "gpt-5"\n\n[marketplaces.prism]\nsource_type = "git"\nsource = "https://github.com/${REPOSITORY}.git"\n\n[plugins."prism@prism"]\nenabled = ${enabled}\n\n[plugins."other@elsewhere"]\nenabled = true\n`);
  }
}

/**
 * A stand-in for GitHub's REST API: pulls maps a number to its head sha or to a status code, statuses maps a head sha to its
 * statuses newest first, commits maps a short sha to the full one, branches maps a branch name to its tip sha or to a status code;
 * status overrides every answer with that code. It records each request.
 */
export async function fakeGitHub(context, { pulls = { [PULL_REQUEST]: HEAD }, statuses = { [HEAD]: [SUCCESS()] }, commits = { [SHA.slice(0, 12)]: SHA }, branches = { [`preview/pr-${PULL_REQUEST}`]: SHA }, status = null } = {}) {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization ?? null });
    const send = (code, body) => { response.writeHead(code, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    if (status) return send(status, { message: "Server Error" });
    const url = new URL(request.url, "http://localhost");
    const prefix = `/repos/${REPOSITORY}/`;
    if (!url.pathname.startsWith(prefix)) return send(404, { message: "Not Found" });
    const rest = url.pathname.slice(prefix.length).split("/");
    if (rest[0] === "pulls" && rest.length === 2) {
      const head = pulls[rest[1]];
      if (head === undefined) return send(404, { message: "Not Found" });
      if (typeof head === "number") return send(head, { message: "planned" });
      return send(200, { number: Number(rest[1]), state: "open", head: { sha: head, ref: "feature" } });
    }
    if (rest[0] === "commits" && rest[2] === "statuses") return send(200, statuses[rest[1]] ?? []);
    if (rest[0] === "commits" && rest[2] === "status") return send(200, { state: "pending", sha: rest[1], statuses: statuses[rest[1]] ?? [] });
    if (rest[0] === "commits" && rest.length === 2) {
      const full = commits[rest[1]] ?? (rest[1].length === 40 ? rest[1] : undefined);
      return full ? send(200, { sha: full }) : send(422, { message: "No commit found for SHA" });
    }
    if (rest[0] === "branches" && rest.length >= 2) {
      // GitHub answers a branch named with its slash encoded or not, and 404 "Branch not found" for a missing one.
      const name = rest.slice(1).map(decodeURIComponent).join("/");
      const tip = branches[name];
      if (tip === undefined) return send(404, { message: "Branch not found" });
      if (typeof tip === "number") return send(tip, { message: "planned" });
      return send(200, { name, commit: { sha: tip } });
    }
    return send(404, { message: "Not Found" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  defer(context, () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

/** Runs the stable plugin's channel command, the checkout's own built plugin, or the plugin at root. */
export const channel = (machine, args, { root = CHECKOUT, env = {} } = {}) => runFrom(root, { args: ["channel", ...args], env: { ...machine.env, ...env } });

/** The output of a run, both streams, for matching messages wherever the command writes them. */
export const output = (result) => `${result.stdout}\n${result.stderr}`;

/** Reads a JSON file, or null. */
export const readJson = (file) => readFile(file, "utf8").then(JSON.parse, () => null);
