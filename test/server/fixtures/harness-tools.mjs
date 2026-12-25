import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { control, RELEASE } from "./personal-server.mjs";
import { removeLast } from "./teardown.mjs";

// A machine whose harnesses are stubs: fake `claude` and `codex` programs that keep their Prism marketplace and plugin in a state file
// of a private temporary home, answer the plugin commands that Prism runs in the forms the real hosts print, and log every command, and
// stub native dialog programs that answer a confirmation as the test plans it. No test reaches the real ~/.claude or ~/.codex: HOME,
// CLAUDE_CONFIG_DIR, and CODEX_HOME all point into the temporary folder, and PATH holds no real harness or dialog program.

export const POSIX = process.platform !== "win32";
export const CATALOG_REF = (release) => `prism--v${release}`;
// The marketplace that the README's install adds, as the hosts record its source.
export const README_MARKETPLACE = "unhumankind/Prism";

const STUB = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const program = path.basename(process.argv[1]);
const argv = process.argv.slice(2);
const log = process.env.PRISM_HARNESS_LOG;
fs.appendFileSync(log, JSON.stringify({ program, argv, env: { HOME: process.env.HOME ?? null, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null, CODEX_HOME: process.env.CODEX_HOME ?? null, ANTIGRAVITY_CONFIG_DIR: process.env.ANTIGRAVITY_CONFIG_DIR ?? null } }) + "\\n");
const stateFile = path.join(process.env.PRISM_HARNESS_STATES, program + ".json");
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { marketplace: null, plugin: null };
const plans = fs.existsSync(process.env.PRISM_HARNESS_PLANS) ? JSON.parse(fs.readFileSync(process.env.PRISM_HARNESS_PLANS, "utf8")) : {};
const plan = (plans[program] ?? {})[argv.join(" ")] ?? null;
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const out = (value) => process.stdout.write(typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\\n");
const fail = (text, code = 1) => { process.stderr.write(text + "\\n"); process.exit(code); };
if (plan?.stdout !== undefined || plan?.code !== undefined) {
  if (plan.stdout !== undefined) out(plan.stdout);
  if (plan.stderr) process.stderr.write(plan.stderr + "\\n");
  process.exit(plan.code ?? 0);
}
// The release that the marketplace's catalog folder pins, read as the host reads a local catalog, or the stub's fixed remote release.
function catalogRelease(file) {
  const source = state.marketplace?.source;
  if (!source || !path.isAbsolute(source)) return state.marketplace?.remoteRelease ?? null;
  const catalog = JSON.parse(fs.readFileSync(path.join(source, file), "utf8"));
  return String(catalog.plugins[0].source.ref).replace(/^prism--v/, "");
}
const key = argv.filter((arg) => arg !== "--json").join(" ");
if (program === "claude") {
  if (key === "plugin list") out(state.plugin ? [{ id: "prism@prism", version: state.plugin.release, scope: "user", enabled: state.plugin.enabled, installPath: "/fake" }] : []);
  else if (key.startsWith("plugin marketplace add ")) { state.marketplace = { source: argv[3] }; save(); out({ command: "marketplace-add", outcome: "ok", marketplace: "prism" }); }
  else if (key === "plugin marketplace update prism") { if (!state.marketplace) fail("no marketplace prism"); out({ command: "marketplace-update", outcome: "ok", marketplace: "prism" }); }
  else if (key === "plugin update prism@prism --scope user") { if (!state.plugin) fail("prism@prism is not installed"); if (!plans.claudeKeepsRelease) state.plugin.release = catalogRelease(".claude-plugin/marketplace.json"); save(); out({ command: "update", outcome: "ok" }); }
  else if (key === "plugin install prism@prism --scope user") { state.plugin = { release: catalogRelease(".claude-plugin/marketplace.json"), enabled: true }; save(); out({ command: "install", outcome: "ok" }); }
  else fail("the stub claude does not know: " + argv.join(" "), 2);
} else if (program === "codex") {
  const root = () => state.marketplace?.root ?? state.marketplace?.source;
  if (key === "plugin list --marketplace prism") out({ installed: state.plugin && state.marketplace ? [{ pluginId: "prism@prism", name: "prism", marketplaceName: "prism", version: state.plugin.release, installed: true, enabled: state.plugin.enabled }] : [], available: [] });
  else if (key === "plugin marketplace list") out({ marketplaces: state.marketplace ? [{ name: "prism", root: root() }] : [] });
  else if (key.startsWith("plugin marketplace add ")) {
    if (state.marketplace && state.marketplace.source !== argv[3]) fail("Error: marketplace 'prism' is already added from a different source; remove it before adding this source");
    const already = Boolean(state.marketplace);
    state.marketplace = { source: argv[3] }; save(); out({ marketplaceName: "prism", installedRoot: argv[3], alreadyAdded: already });
  } else if (key === "plugin marketplace remove prism") { state.marketplace = null; save(); out("Removed marketplace \`prism\`.\\n"); }
  else if (key === "plugin add prism@prism") { if (!state.marketplace) fail("Error: marketplace prism is not configured"); state.plugin = { release: catalogRelease(".agents/plugins/marketplace.json"), enabled: true }; save(); out({ pluginId: "prism@prism", version: state.plugin.release }); }
  else fail("the stub codex does not know: " + argv.join(" "), 2);
} else if (program === "agy") {
  if (key === "plugin list") out(state.plugin ? [{ name: "prism", version: state.plugin.release, enabled: state.plugin.enabled }] : []);
  else if (key.startsWith("plugin install ")) {
    const manifest = JSON.parse(fs.readFileSync(path.join(argv[2], ".antigravity-plugin", "plugin.json"), "utf8"));
    state.plugin = { release: String(manifest.version), enabled: state.plugin ? state.plugin.enabled : true };
    save();
    out({ command: "install", name: "prism", version: state.plugin.release });
  } else if (key === "plugin enable prism") {
    if (!state.plugin) fail("prism is not installed");
    state.plugin.enabled = true;
    save();
    out({ command: "enable", name: "prism", enabled: true });
  } else fail("the stub agy does not know: " + argv.join(" "), 2);
}
`;

// One stub serves zenity and osascript; it answers with the planned code (0 confirms, 1 declines) once the planned hold file exists.
const DIALOG = `#!${process.execPath}
const fs = require("node:fs");
const program = require("node:path").basename(process.argv[1]);
const argv = process.argv.slice(2);
fs.appendFileSync(process.env.PRISM_DIALOG_LOG, JSON.stringify({ program, argv }) + "\\n");
const plan = JSON.parse(fs.readFileSync(process.env.PRISM_DIALOG_PLAN, "utf8"));
const answer = () => {
  const code = plan.code ?? 0;
  if (program !== "osascript") process.exit(code);
  const ok = /buttons \\{"[^"]*", "([^"]*)"\\}/.exec(argv.join("\\n"))?.[1] ?? "";
  if (code === 0) process.stdout.write("button returned:" + ok + ", gave up:false\\n");
  else { process.stderr.write("execution error: User canceled. (-128)\\n"); process.exit(1); }
  process.exit(0);
};
if (!plan.hold) answer();
const timer = setInterval(() => { if (fs.existsSync(plan.hold)) { clearInterval(timer); answer(); } }, 50);
`;

/** The text a logged dialog showed, zenity's --text read back from its Pango form, or osascript's argument, and whether it cancels by default. */
function shown({ program, argv }) {
  if (program === "osascript") {
    const script = argv.join("\n");
    const cancel = /cancel button "([^"]*)"/.exec(script)?.[1];
    return { program, text: argv.at(-1), cancelsByDefault: cancel !== undefined && script.includes(`default button "${cancel}"`), buttons: /buttons \{"([^"]*)", "([^"]*)"\}/.exec(script)?.slice(1) ?? [] };
  }
  const raw = argv.find((arg) => arg.startsWith("--text="))?.slice("--text=".length) ?? "";
  const text = raw.replace(/\\\\/g, "\\").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const label = (name) => argv.find((arg) => arg.startsWith(`--${name}-label=`))?.slice(name.length + 9);
  return { program, text, cancelsByDefault: argv.includes("--default-cancel"), buttons: [label("cancel"), label("ok")] };
}

const lines = (file) => existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];

// PATH folders that hold a real harness or dialog program are left out, so only the stubs answer.
const HIDDEN = ["claude", "codex", "agy", "zenity", "kdialog", "osascript"];
const kept = (inherited) => inherited.split(path.delimiter).filter(Boolean).filter((folder) => !HIDDEN.some((name) => existsSync(path.join(folder, name))));

/**
 * A stubbed machine: { env, home, folders: { "claude-code", codex, antigravity }, states, log(), dialogs(), state(program), setState(program, value),
 * setPlans(value), setDialog(value), files(folder) }. harnesses names the stub programs on PATH; claudeFolder, when given, is set as
 * CLAUDE_CONFIG_DIR, and the defaults ~/.claude, ~/.codex, and ~/.gemini/config of the temporary home apply otherwise; dialog { code, hold } plans the confirmation.
 */
export async function harnessMachine(context, { harnesses = ["claude", "codex", "agy"], claudeFolder = null, codexFolder = null, antigravityFolder = null, dialog = { code: 0 } } = {}) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-harness-")));
  removeLast(context, parent);
  const bin = path.join(parent, "bin");
  const home = path.join(parent, "home");
  const states = path.join(parent, "states");
  for (const folder of [bin, home, states]) await mkdir(folder, { recursive: true });
  for (const name of harnesses) {
    await writeFile(path.join(bin, name), STUB);
    chmodSync(path.join(bin, name), 0o755);
  }
  for (const name of ["zenity", "osascript"]) {
    await writeFile(path.join(bin, name), DIALOG);
    chmodSync(path.join(bin, name), 0o755);
  }
  const files = { log: path.join(parent, "harness.jsonl"), plans: path.join(parent, "plans.json"), dialogLog: path.join(parent, "dialogs.jsonl"), dialogPlan: path.join(parent, "dialog.json") };
  await writeFile(files.dialogPlan, JSON.stringify(dialog));
  const folders = {
    "claude-code": claudeFolder ? path.join(parent, claudeFolder) : path.join(home, ".claude"),
    codex: codexFolder ? path.join(parent, codexFolder) : path.join(home, ".codex"),
    antigravity: antigravityFolder ? path.join(parent, antigravityFolder) : path.join(home, ".gemini", "config")
  };
  const env = {
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: claudeFolder ? folders["claude-code"] : undefined,
    CODEX_HOME: codexFolder ? folders.codex : undefined,
    ANTIGRAVITY_CONFIG_DIR: antigravityFolder ? folders.antigravity : undefined,
    PATH: [bin, ...kept(process.env.PATH ?? "")].join(path.delimiter),
    DISPLAY: ":0",
    WAYLAND_DISPLAY: undefined,
    PRISM_HARNESS_LOG: files.log,
    PRISM_HARNESS_STATES: states,
    PRISM_HARNESS_PLANS: files.plans,
    PRISM_DIALOG_LOG: files.dialogLog,
    PRISM_DIALOG_PLAN: files.dialogPlan
  };
  const machine = {
    env,
    home,
    parent,
    folders,
    /** Every harness command that ran, as { program, argv, env }. */
    log: () => lines(files.log),
    /** The commands that ran, as program and arguments joined by spaces. */
    commands: () => lines(files.log).map((entry) => [entry.program, ...entry.argv].join(" ")),
    dialogs: () => lines(files.dialogLog).map(shown),
    state: (program) => JSON.parse(existsSync(path.join(states, `${program}.json`)) ? readFileSync(path.join(states, `${program}.json`), "utf8") : '{"marketplace":null,"plugin":null}'),
    setState: (program, value) => writeFile(path.join(states, `${program}.json`), JSON.stringify(value)),
    /** { claude: { "<argv joined>": { code, stdout, stderr } }, codex: {...}, claudeKeepsRelease } */
    setPlans: (value) => writeFile(files.plans, JSON.stringify(value)),
    setDialog: (value) => writeFile(files.dialogPlan, JSON.stringify(value)),
    /** Every file below a folder, relative, or [] when it does not exist. */
    files: async (folder) => (await readdir(folder, { recursive: true }).catch(() => [])).sort()
  };
  return machine;
}

/** A harness state as the README's install leaves it: the GitHub marketplace and the plugin of `release`. */
export const readmeInstall = (release, { enabled = true } = {}) => ({ marketplace: { source: README_MARKETPLACE, root: "/fake/.tmp/marketplaces/prism", remoteRelease: "999.0.0" }, plugin: { release, enabled } });

/** The address of a page route of the app that a discovery file names. */
export const pageUrl = (discovery, route = "") => `http://127.0.0.1:${discovery.port}/session/${discovery.viewerToken}/${route}`;

/** A write session of the app, as a tab that Prism opened holds it: { "X-Prism-Write": token }, plus the grant for a page URL's fragment. */
export async function writeSession(discovery) {
  const presented = await control(discovery, "/control/present", { method: "POST", body: { open: true, acceptsGrant: true } });
  if (!presented.body?.writeGrant) throw new Error(`The app gave no write grant: ${presented.raw}`);
  return presented.body.writeGrant;
}

/** Exchanges a grant for the headers of a write session. */
export async function writeHeaders(discovery, grant) {
  const exchanged = await fetch(pageUrl(discovery, "api/write-session"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant }) });
  const body = await exchanged.json();
  if (exchanged.status !== 200) throw new Error(`The grant exchange failed: ${JSON.stringify(body)}`);
  return { "X-Prism-Write": body.token };
}

/** A JSON request to a page route: { status, body }. */
export async function pageRequest(discovery, route, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(pageUrl(discovery, route), { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: response.status, body: json, raw: text };
}

/** Writes the personal server's harness record into a state folder that does not exist yet, private as the app makes it. */
export async function seedSetup(folder, value) {
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(folder.directory, "harness-setup.json"), JSON.stringify(value), { mode: 0o600 });
}

export const readSetup = (folder) => readFile(path.join(folder.directory, "harness-setup.json"), "utf8").then(JSON.parse, () => null);

export { RELEASE };
