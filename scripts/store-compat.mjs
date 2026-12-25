#!/usr/bin/env node
// Checks that a build of Prism and the latest release share one record store without losing or changing records.
// check-samples reads every saved record sample under test/store-samples with a build and writes it back, failing on a field lost or changed,
// on a record kind of the build that no sample holds, and on a store format raise that the pull request does not mark.
// cross-release runs a release and a build in turns on one made-up store clone, then on clones whose branch another writer moved,
// failing on a record lost or changed without intent, on an unmarked format raise, on a write of no known record kind, and on a removal or older copy pushed after a moved branch.
// save-samples runs a release alone through the same writes on a made-up store and saves one sample of each record kind it writes, in the form it writes it.
// Usage: node scripts/store-compat.mjs check-samples [--build <dir>] [--samples <dir>] [--store-format-change]
//        node scripts/store-compat.mjs cross-release --release <dir> [--build <dir>] [--samples <dir>] [--work <dir>] [--store-format-change]
//        node scripts/store-compat.mjs save-samples --release <dir> [--samples <dir>] [--work <dir>]
// Samples are packed one file per record kind, <samples>/<release or unreleased>/<kind>.json, as scripts/store-compat/samples.mjs reads and writes them.
// Each failure prints as its own line starting "fail: "; the command exits 0 with none, 1 with any, and 2 with "error: <reason>" on stderr for a setup error.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packedText, readPackedFiles, readSampleFolder, SampleFolderError, writePackedFile } from "./store-compat/samples.mjs";
import { readRecords, startPrism, turnPaths, writeRecords } from "./store-compat/scenario.mjs";
import { movedBranchFindings, readTree, turnFindings, unknownKindFindings } from "./store-compat/trees.mjs";

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UNRELEASED = "unreleased";
const STORE_FORMAT_FILE = "store-format.json";
const RELEASE_NAME = /^(\d+)\.(\d+)\.(\d+)$/;

class SetupError extends Error {}

const COMMANDS = {
  "check-samples": { options: { "--build": "value", "--samples": "value", "--store-format-change": "flag" }, run: checkSamples },
  "cross-release": { options: { "--release": "value", "--build": "value", "--samples": "value", "--work": "value", "--store-format-change": "flag" }, run: crossRelease },
  "save-samples": { options: { "--release": "value", "--samples": "value", "--work": "value" }, run: saveSamples }
};

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command === undefined) throw new SetupError(`a command is missing; the commands are ${Object.keys(COMMANDS).join(", ")}`);
  const spec = COMMANDS[command];
  if (!spec) throw new SetupError(`unknown command ${command}; the commands are ${Object.keys(COMMANDS).join(", ")}`);
  const options = {};
  for (let at = 0; at < rest.length; at += 1) {
    const name = rest[at];
    const kind = spec.options[name];
    if (!kind) throw new SetupError(`unknown option ${name} of ${command}`);
    if (kind === "flag") options[name] = true;
    else {
      const value = rest[at + 1];
      if (value === undefined || value.startsWith("--")) throw new SetupError(`the option ${name} needs a value`);
      options[name] = value;
      at += 1;
    }
  }
  return { command, spec, options };
}

const releaseParts = (name) => RELEASE_NAME.exec(name).slice(1).map(Number);
const byRelease = (left, right) => {
  const [a, b] = [releaseParts(left), releaseParts(right)];
  for (let at = 0; at < 3; at += 1) if (a[at] !== b[at]) return a[at] - b[at];
  return 0;
};

function sampleFormat(name, bytes) {
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); }
  catch { throw new SetupError(`${name} is no store format record`); }
  if (!Number.isSafeInteger(value?.format)) throw new SetupError(`${name} names no whole store format`);
  return value.format;
}

/** The sample folders of a samples folder, each a release number or unreleased, with the samples each holds, read from its packed files. */
function readSampleFolders(samples) {
  if (!existsSync(samples) || !statSync(samples).isDirectory()) throw new SetupError(`the samples folder ${samples} does not exist`);
  const folders = readdirSync(samples, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const unknown = folders.filter((name) => name !== UNRELEASED && !RELEASE_NAME.test(name));
  if (unknown.length) throw new SetupError(`the samples folder holds ${unknown.join(", ")}, which is neither a release nor ${UNRELEASED}`);
  const releases = folders.filter((name) => name !== UNRELEASED).sort(byRelease);
  const held = new Map();
  for (const folder of [...releases, ...(folders.includes(UNRELEASED) ? [UNRELEASED] : [])]) held.set(folder, readSampleFolder(samples, folder));
  return { releases, unreleased: folders.includes(UNRELEASED), held };
}

async function loadBuild(build) {
  const kindsFile = path.join(build, "dist/server/workflow/record-kinds.mjs");
  const formatFile = path.join(build, "dist/server/workflow/store-format.mjs");
  for (const file of [kindsFile, formatFile]) if (!existsSync(file)) throw new SetupError(`the build ${build} has no ${path.relative(build, file).split(path.sep).join("/")}`);
  const kinds = await import(pathToFileURL(kindsFile).href);
  const { STORE_FORMAT } = await import(pathToFileURL(formatFile).href);
  if (!Array.isArray(kinds.STORE_RECORD_KINDS) || typeof kinds.storeRecordKind !== "function" || typeof kinds.roundTripRecord !== "function") throw new SetupError(`the build's record-kinds.mjs does not export STORE_RECORD_KINDS, storeRecordKind, and roundTripRecord`);
  if (!Number.isSafeInteger(STORE_FORMAT)) throw new SetupError("the build's store-format.mjs exports no whole STORE_FORMAT");
  return { ...kinds, format: STORE_FORMAT };
}

const pointerOf = (parts) => parts.map((part) => `/${String(part).replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sameValue = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : isObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;

/** The differences of a written value from a sample's, from the top: each { pointer, how } where how is lost or changed, at the first level that differs. A key the written value adds is none. */
export function differences(sample, written, parts = []) {
  if (isObject(sample) && isObject(written)) {
    return Object.keys(sample).flatMap((key) => (Object.hasOwn(written, key) ? differences(sample[key], written[key], [...parts, key]) : [{ pointer: pointerOf([...parts, key]), how: "lost" }]));
  }
  if (Array.isArray(sample) && Array.isArray(written)) {
    return sample.flatMap((item, index) => (index < written.length ? differences(item, written[index], [...parts, index]) : [{ pointer: pointerOf([...parts, index]), how: "lost" }]));
  }
  return sameValue(sample, written) ? [] : [{ pointer: pointerOf(parts), how: "changed" }];
}

function parsedJson(bytes) {
  try { return { json: true, value: JSON.parse(bytes.toString("utf8")) }; }
  catch { return { json: false, value: null }; }
}

// The JSON value that written bytes begin with: the whole text, else its longest run of whole lines that parses, so text a writer adds after the value changes no field.
function leadingJson(bytes) {
  const whole = parsedJson(bytes);
  if (whole.json) return whole;
  const lines = bytes.toString("utf8").split("\n");
  for (let count = lines.length - 1; count > 0; count -= 1) {
    try { return { json: true, value: JSON.parse(lines.slice(0, count).join("\n")) }; }
    catch { /* a shorter run of lines may parse */ }
  }
  return whole;
}

async function checkSamples(options) {
  const build = path.resolve(options["--build"] ?? REPOSITORY);
  const samples = path.resolve(options["--samples"] ?? path.join(REPOSITORY, "test/store-samples"));
  const loaded = await loadBuild(build);
  const { releases, unreleased, held: folderSamples } = readSampleFolders(samples);
  const failures = [];
  const lines = [];

  // A release folder's format is that of its own store-format.json sample, else that of the nearest older release that holds one, else 0.
  const formats = new Map();
  let carried = 0, released = null;
  for (const release of releases) {
    const sample = folderSamples.get(release).find((item) => item.path === STORE_FORMAT_FILE);
    if (sample) carried = released = sampleFormat(`${release}/${STORE_FORMAT_FILE}`, sample.bytes);
    formats.set(release, carried);
  }
  if (unreleased) formats.set(UNRELEASED, loaded.format);
  if (released !== null && loaded.format > released) {
    const raised = `store format raised from ${released} to ${loaded.format}`;
    if (options["--store-format-change"]) lines.push(raised);
    else failures.push(`fail: ${raised} without the store-format label`);
  }

  const held = new Set();
  let checked = 0;
  for (const [folder, samplesHeld] of folderSamples) {
    for (const { path: relative, bytes } of samplesHeld) {
      const kind = loaded.storeRecordKind(relative);
      if (kind !== null) held.add(kind);
      if (formats.get(folder) !== loaded.format) continue;
      const name = `${folder}/${relative}`;
      if (kind === null) { failures.push(`fail: sample ${name}: no record kind in this build`); continue; }
      let written;
      try { written = Buffer.from(await loaded.roundTripRecord(relative, bytes)); }
      catch (error) { failures.push(`fail: sample ${name}: unreadable: ${error instanceof Error ? error.message : String(error)}`); continue; }
      checked += 1;
      const sample = parsedJson(bytes);
      if (!sample.json) {
        if (!written.equals(bytes)) failures.push(`fail: sample ${name}: content changed`);
        continue;
      }
      const back = leadingJson(written);
      const found = back.json ? differences(sample.value, back.value) : [{ pointer: "", how: "changed" }];
      for (const { pointer, how } of found) failures.push(`fail: sample ${name}: field ${pointer} ${how}`);
    }
  }
  for (const kind of loaded.STORE_RECORD_KINDS) if (!held.has(kind)) failures.push(`fail: record kind ${kind} has no saved sample`);
  for (const line of lines) console.log(line);
  for (const failure of failures) console.log(failure);
  console.log(`checked ${checked} samples of store format ${loaded.format}${failures.length ? `, ${failures.length} failed` : ""}`);
  return failures.length ? 1 : 0;
}

const SYNC_MS = 120 * 1000;
const POLL_MS = 250;
// Past Prism's 30-second pull interval, so a read started then pulls again.
const READ_AGAIN_MS = 31 * 1000;

/** What a clone held when a wait for its sync ran out: its commit and the remote's, its uncommitted files, the named files the remote lacks, its last sync outcome, and the server's last stderr lines. */
function syncState({ store, head, tip, status, names, files, log }) {
  let outcome = "none";
  try { const last = JSON.parse(readFileSync(path.join(store, ".prism-sync", "status.json"), "utf8")); outcome = `${last.state} at ${last.at}${last.message ? `: ${String(last.message).trim().split("\n")[0]}` : ""}`; } catch {}
  const missing = names.filter((name) => !files.has(name));
  const lines = [
    `  clone ${head}, remote ${tip ?? "none"}`,
    `  uncommitted: ${status ? status.split("\n").slice(0, 10).join("; ") : "none"}`,
    `  not on the remote: ${missing.length ? missing.join(", ") : "none"}`,
    `  last sync: ${outcome}`
  ];
  const tail = (log ?? "").trim().split("\n").slice(-10).filter(Boolean);
  if (tail.length) lines.push("  server stderr:", ...tail.map((line) => `    ${line}`));
  return lines.join("\n");
}
const NO_ASSETS = { schemaVersion: 1, assetVersion: "none", bundles: {}, model: { id: "none/none", revision: "none", files: [] } };
// Variables of the caller that could point a build or Git at a person's records, home, or settings; none reaches a build or a Git command of the check.
const CALLER_VARIABLES = /^(PRISM_|CLAUDE_|CODEX_|GIT_)/;

/** A build folder as one side of the check: its folder, version, and store format, and for the build its record kinds. */
async function loadSide(side, folder, { kinds = side === "build" } = {}) {
  for (const file of ["dist/server/mcp.mjs", "dist/server/workflow/store-format.mjs", ".claude-plugin/plugin.json"]) {
    if (!existsSync(path.join(folder, file))) throw new SetupError(`the ${side} folder ${folder} has no ${file}, so it holds no runnable build`);
  }
  let version;
  try { version = JSON.parse(readFileSync(path.join(folder, ".claude-plugin/plugin.json"), "utf8")).version; }
  catch { throw new SetupError(`the ${side} folder ${folder} has no readable .claude-plugin/plugin.json`); }
  if (typeof version !== "string" || !version) throw new SetupError(`the ${side} folder ${folder} names no version in .claude-plugin/plugin.json`);
  if (kinds) return { side, folder, version, ...(await loadBuild(folder)) };
  const { STORE_FORMAT } = await import(pathToFileURL(path.join(folder, "dist/server/workflow/store-format.mjs")).href);
  if (!Number.isSafeInteger(STORE_FORMAT)) throw new SetupError(`the ${side}'s store-format.mjs exports no whole STORE_FORMAT`);
  return { side, folder, version, format: STORE_FORMAT };
}

/** The bytes of the newest sample at each store path: release folders by semantic version, then unreleased/, each later one replacing an earlier one's sample. */
function newestSamples(samples) {
  const newest = new Map();
  for (const held of readSampleFolders(samples).held.values()) for (const { path: relative, bytes } of held) newest.set(relative, bytes);
  return newest;
}

/** The environment of every build and Git command of the check: the caller's, without its Prism, host, and Git variables, with home, settings, and plugin data inside the work folder. */
function isolatedEnvironment(work) {
  const home = path.join(work, "home");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !CALLER_VARIABLES.test(name)));
  const own = {
    HOME: home, USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"), XDG_STATE_HOME: path.join(home, ".local/state"), XDG_DATA_HOME: path.join(home, ".local/share"),
    CLAUDE_PLUGIN_DATA: path.join(work, "plugin-data"), PLUGIN_DATA: path.join(work, "plugin-data"),
    GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
    // The check and the builds it runs read each clone's state with git status while Prism syncs it; without this, each such read takes the clone's index lock for a moment and can stop a sync.
    GIT_OPTIONAL_LOCKS: "0",
    PRISM_REVIEW_APP: "off", PRISM_NATIVE_ASSET_MANIFEST: path.join(work, "native-assets.json")
  };
  for (const folder of [home, own.XDG_CONFIG_HOME, own.XDG_STATE_HOME, own.XDG_DATA_HOME, own.PLUGIN_DATA]) mkdirSync(folder, { recursive: true });
  writeFileSync(own.GIT_CONFIG_GLOBAL, "[user]\n\tname = Store check\n\temail = store-check@example.invalid\n[init]\n\tdefaultBranch = main\n");
  writeFileSync(own.PRISM_NATIVE_ASSET_MANIFEST, `${JSON.stringify(NO_ASSETS)}\n`);
  return { ...env, ...own };
}

const TURN_NAMES = ["release-1", "build-2", "release-3", "build-4", "release-5", "build-6", "release-7", "build-8"];

// The project configuration: its record store is the given clone, and it declares one component for each turn so each turn's test command is a record of its own.
function projectConfig(store, turns) {
  const components = turns.map((turn) => `- ${turn}: ${turnPaths(turn).component}`).join("\n");
  return `## Paths\n- Plans: docs/plans/\n- Requirements: docs/requirements/\n- ADRs: docs/adr/\n\n## Components\n${components}\n\n## Workspace\n- Store: ../${path.basename(store)}\n- Repository: project\n- Store sync: on\n`;
}

// A Git project whose record store is the given clone, holding each turn's component folder with its package manifest.
function makeProject(work, name, store, git, turns = TURN_NAMES) {
  const root = path.join(work, name);
  mkdirSync(path.join(root, ".prism"), { recursive: true });
  writeFileSync(path.join(root, ".prism/workflow.md"), projectConfig(store, turns));
  for (const turn of turns) {
    mkdirSync(path.join(root, turnPaths(turn).component), { recursive: true });
    writeFileSync(path.join(root, turnPaths(turn).manifest), `${JSON.stringify({ name: turn, private: true, scripts: { test: "node --test" } }, null, 2)}\n`);
  }
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "A made-up project");
  return { root, store };
}

/**
 * Remove a temporary work folder. A stopped server can leave a helper process that writes its state folder a moment after the server exits,
 * so removal is retried for up to thirty seconds, and a folder that still cannot be removed is named on stderr without failing the check.
 */
async function removeWork(work) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try { rmSync(work, { recursive: true, force: true }); return; }
    catch (error) {
      if (Date.now() >= deadline) { process.stderr.write(`warning: could not remove the work folder ${work}: ${error.message}\n`); return; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

async function crossRelease(options) {
  if (options["--release"] === undefined) throw new SetupError("cross-release needs --release <dir>, the folder of the release to run beside the build");
  const release = await loadSide("release", path.resolve(options["--release"]));
  const build = await loadSide("build", path.resolve(options["--build"] ?? REPOSITORY));
  const seeds = newestSamples(path.resolve(options["--samples"] ?? path.join(REPOSITORY, "test/store-samples")));
  const given = options["--work"] !== undefined;
  const work = given ? path.resolve(options["--work"]) : mkdtempSync(path.join(os.tmpdir(), "prism-store-compat-"));
  if (given) {
    if (existsSync(work) && readdirSync(work).length) throw new SetupError(`the work folder ${work} is not empty`);
    mkdirSync(work, { recursive: true });
  }
  try { return await runCrossRelease({ release, build, seeds, work, marked: Boolean(options["--store-format-change"]) }); }
  finally { if (!given) await removeWork(work); }
}

async function runCrossRelease({ release, build, seeds, work, marked }) {
  const env = isolatedEnvironment(work);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }).toString("utf8").trim();
  const remote = path.join(work, "remote.git");
  git(work, "init", "-q", "--bare", "-b", "main", remote);
  const seed = path.join(work, "seed");
  git(work, "clone", "-q", remote, seed);
  for (const [relative, bytes] of seeds) {
    mkdirSync(path.dirname(path.join(seed, relative)), { recursive: true });
    writeFileSync(path.join(seed, relative), bytes);
  }
  git(seed, "add", "-A", "--force");
  git(seed, "commit", "-q", "--allow-empty", "-m", "The newest record sample at each store path");
  git(seed, "push", "-q", "origin", "HEAD:main");
  rmSync(seed, { recursive: true, force: true });
  const clone = (name) => { const folder = path.join(work, name); git(work, "clone", "-q", remote, folder); return folder; };
  const storeA = clone("store-a");
  const projectA = makeProject(work, "project-a", storeA, git);

  const failures = [];
  const report = (found) => { for (const line of found) { console.log(line); failures.push(line); } return found.length; };
  const tree = () => readTree(remote, "main", env);
  const tip = () => { try { return git(remote, "rev-parse", "main"); } catch { return null; } };

  // A raise is read from both builds' STORE_FORMAT exports and reported once, before turn 1; the turns then run unchanged on the seeded store.
  if (build.format > release.format) {
    const raised = `store format raised from ${release.format} to ${build.format}`;
    if (marked) console.log(raised);
    else report([`fail: ${raised} without the store-format label`]);
  }

  // Wait until the clone's records reached the remote: nothing uncommitted, the clone's commit the remote's tip, and every file named on the remote.
  // A running server is read again past Prism's pull interval, as an agent's next read would, so one pull that ended without moving the clone is not the only one;
  // a stopped one passes only its log, which a timeout names.
  const synced = async (who, store, names, prism = null) => {
    const deadline = Date.now() + SYNC_MS;
    let readAt = Date.now();
    for (;;) {
      // Prism's own sync state under .prism-sync/ is never shared, so a store whose seed has no .gitignore for it still counts as clean.
      const status = git(store, "status", "--porcelain", "--untracked-files=all", "--", ".", ":(exclude).prism-sync");
      const head = git(store, "rev-parse", "HEAD");
      if (status === "" && head === tip() && names.every((name) => tree().files.has(name))) return;
      if (Date.now() > deadline) throw new SetupError(`${who.side} ${who.version} did not sync within ${SYNC_MS / 1000} seconds\n${syncState({ store, head, tip: tip(), status, names, files: tree().files, log: prism?.log() })}`);
      if (prism?.call && Date.now() - readAt >= READ_AGAIN_MS) { readAt = Date.now(); await prism.call("get_roadmap", {}); }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  };

  /** One turn of a side on a project: read the records the other side last wrote, write the turn's own, wait for the push, stop, and report what changed. */
  const turn = async ({ who, project, name, read }) => {
    const store = project.store;
    const before = tree();
    const found = [];
    let wrote = false;
    const prism = await startPrism({ build: who.folder, root: project.root, env: { ...env, CLAUDE_PROJECT_DIR: project.root } });
    try {
      // A read pulls a stale clone, so the other side's last records are read once the clone holds the remote's tip.
      await prism.call("get_roadmap", {});
      await synced(who, store, [], prism);
      if (read) {
        for (const refused of await readRecords(prism, read)) {
          found.push(`fail: ${who.side} ${who.version} cannot read ${refused.tool} ${refused.target}: ${refused.message}`);
        }
      }
      const writes = await writeRecords(prism, name);
      for (const write of writes) {
        if (!write.ok) found.push(`fail: ${who.side} ${who.version} cannot write ${write.tool} ${write.target}: ${write.message}`);
      }
      wrote = writes.some((write) => write.ok);
    } finally {
      await prism.stop();
    }
    // A build syncs what it holds as it stops, so its push is awaited once it stopped.
    if (wrote) await synced(who, store, [`initiatives/${name}/initiative.json`], { log: prism.log });
    const after = tree();
    found.push(...turnFindings({ before, after, side: who.side, version: who.version }));
    if (who.side === "build") found.push(...unknownKindFindings({ before, after, version: who.version, storeRecordKind: build.storeRecordKind }));
    return report(found);
  };

  // Four turns on one clone: the release, the build, the release, the build.
  const order = [release, build, release, build];
  for (const [index, who] of order.entries()) {
    const failed = await turn({ who, project: projectA, name: TURN_NAMES[index], read: index ? TURN_NAMES[index - 1] : null });
    console.log(`turn ${index + 1}: ${who.side} ${who.version} ${failed ? "failed" : "ok"}`);
  }

  // Two runs on a fresh clone of the tip: the release writes through the first clone and pushes, then git pull or the release itself moves the fresh clone,
  // and the build, with no sync record of its own there, takes one turn on it.
  const runs = [{ movedBy: "git pull", folder: "b" }, { movedBy: `release ${release.version}`, folder: "c" }];
  for (const [index, run] of runs.entries()) {
    const [releaseName, buildName] = [TURN_NAMES[4 + 2 * index], TURN_NAMES[5 + 2 * index]];
    const atK = tree();
    const fresh = clone(`store-${run.folder}`);
    const project = makeProject(work, `project-${run.folder}`, fresh, git);
    let failed = await turn({ who: release, project: projectA, name: releaseName, read: TURN_NAMES[3 + 2 * index] });
    if (run.movedBy === "git pull") git(fresh, "pull", "-q", "--ff-only");
    else {
      const prism = await startPrism({ build: release.folder, root: project.root, env: { ...env, CLAUDE_PROJECT_DIR: project.root } });
      try {
        await prism.call("get_roadmap", {});
        await synced(release, fresh, [], prism);
      } finally {
        await prism.stop();
      }
    }
    const before = tree();
    failed += await turn({ who: build, project, name: buildName, read: releaseName });
    failed += report(movedBranchFindings({ atK, before, after: tree(), movedBy: run.movedBy }));
    if (!failed) console.log(`run: branch moved by ${run.movedBy} ok`);
  }
  console.log(`cross-release of release ${release.version} and build ${build.version}${failures.length ? `: ${failures.length} failed` : ": ok"}`);
  return failures.length ? 1 : 0;
}

const SAMPLE_NAME = "sample-1";
// Within a key, the parts that a writer generates, which a shape reads alike whatever their value.
const GENERATED_PART = /(?<![0-9a-z])[0-9a-f]{8,}(?![0-9a-z])|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d\d-\d\dT[\d:.-]+Z?/gi;

const typeOf = (value) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);

/** The shape of a record file: for JSON the sorted set of its JSON pointers with their types, array indices and generated ids read alike; for any other file null, so its kind alone is its shape. */
export function recordShape(bytes) {
  const parsed = parsedJson(bytes);
  if (!parsed.json) return null;
  const entries = new Set();
  const walk = (value, pointer) => {
    entries.add(`${pointer} ${typeOf(value)}`);
    if (Array.isArray(value)) value.forEach((item) => walk(item, `${pointer}/*`));
    else if (isObject(value)) for (const [key, item] of Object.entries(value)) walk(item, `${pointer}/${key.replace(GENERATED_PART, "*").replace(/~/g, "~0").replace(/\//g, "~1")}`);
  };
  walk(parsed.value, "");
  return [...entries].sort().join("\n");
}

/** Text of the work folder or the machine's home in a sample, put as a made-up folder, so no sample names a folder of the machine that saved it. */
function withoutMachineFolders(bytes, folders) {
  const parsed = parsedJson(bytes);
  let text = bytes.toString("utf8");
  for (const folder of folders) {
    for (const spelling of new Set([folder, folder.split(path.sep).join("/"), JSON.stringify(folder).slice(1, -1)])) text = text.split(spelling).join("/sample");
  }
  if (parsed.json && !parsedJson(Buffer.from(text)).json) return bytes;
  return Buffer.from(text);
}

async function saveSamples(options) {
  if (options["--release"] === undefined) throw new SetupError("save-samples needs --release <dir>, the folder of the release whose records to save");
  const release = await loadSide("release", path.resolve(options["--release"]), { kinds: true });
  if (!RELEASE_NAME.test(release.version)) throw new SetupError(`the release's version ${release.version} is not a release number such as 1.2.3`);
  const samples = path.resolve(options["--samples"] ?? path.join(REPOSITORY, "test/store-samples"));
  const given = options["--work"] !== undefined;
  const work = given ? path.resolve(options["--work"]) : mkdtempSync(path.join(os.tmpdir(), "prism-store-samples-"));
  if (given) {
    if (existsSync(work) && readdirSync(work).length) throw new SetupError(`the work folder ${work} is not empty`);
    mkdirSync(work, { recursive: true });
  }
  try { return await runSaveSamples({ release, samples, work }); }
  finally { if (!given) await removeWork(work); }
}

async function runSaveSamples({ release, samples, work }) {
  const env = isolatedEnvironment(work);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }).toString("utf8").trim();
  const remote = path.join(work, "remote.git");
  git(work, "init", "-q", "--bare", "-b", "main", remote);
  const store = path.join(work, "store");
  git(work, "clone", "-q", remote, store);
  const project = makeProject(work, "project", store, git, [SAMPLE_NAME]);
  const tree = () => readTree(remote, "main", env);
  const tip = () => { try { return git(remote, "rev-parse", "main"); } catch { return null; } };

  const prism = await startPrism({ build: release.folder, root: project.root, env: { ...env, CLAUDE_PROJECT_DIR: project.root } });
  const failures = [];
  try {
    for (const write of await writeRecords(prism, SAMPLE_NAME)) {
      if (!write.ok) failures.push(`fail: ${release.side} ${release.version} cannot write ${write.tool} ${write.target}: ${write.message}`);
    }
  } finally {
    await prism.stop();
  }
  const deadline = Date.now() + SYNC_MS;
  for (;;) {
    const clean = git(store, "status", "--porcelain", "--untracked-files=all", "--", ".", ":(exclude).prism-sync") === "";
    if (clean && git(store, "rev-parse", "HEAD") === tip() && tree().files.has(`initiatives/${SAMPLE_NAME}/initiative.json`)) break;
    if (Date.now() > deadline) throw new SetupError(`${release.side} ${release.version} did not sync within ${SYNC_MS / 1000} seconds`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  for (const failure of failures) console.log(failure);
  if (failures.length) return 1;

  // The shapes of the samples that releases already saved, by kind; a hand-made sample under unreleased/ is no release's form.
  mkdirSync(samples, { recursive: true });
  const { releases, unreleased } = readSampleFolders(samples);
  const shapes = new Map();
  for (const folder of releases) {
    for (const { path: relative, bytes } of readSampleFolder(samples, folder)) {
      const kind = release.storeRecordKind(relative);
      if (kind === null) continue;
      if (!shapes.has(kind)) shapes.set(kind, new Set());
      shapes.get(kind).add(recordShape(bytes));
    }
  }

  // One file of each kind the store holds, the first by path.
  const written = tree();
  const chosen = new Map();
  for (const relative of [...written.files.keys()].sort()) {
    const kind = release.storeRecordKind(relative);
    if (kind !== null && !chosen.has(kind)) chosen.set(kind, relative);
  }
  const machine = [work, realpathSync(work), os.homedir()].filter((folder) => folder && folder !== path.parse(folder).root);
  for (const [kind, relative] of chosen) {
    const bytes = withoutMachineFolders(written.bytes(written.files.get(relative)), machine);
    if (shapes.get(kind)?.has(recordShape(bytes))) { console.log(`unchanged ${kind}`); continue; }
    mkdirSync(path.join(samples, release.version), { recursive: true });
    writeFileSync(path.join(samples, release.version, `${kind}.json`), packedText(kind, [{ path: relative, bytes }]));
    console.log(`saved ${kind} ${release.version}/${relative}`);
  }
  if (unreleased) {
    for (const packed of readPackedFiles(samples, UNRELEASED)) {
      const left = packed.samples.filter((sample) => {
        const kind = release.storeRecordKind(sample.path);
        if (kind === null || !chosen.has(kind)) return true;
        console.log(`replaced ${kind} ${UNRELEASED}/${sample.path}`);
        return false;
      });
      if (left.length !== packed.samples.length) writePackedFile(samples, UNRELEASED, packed.file, packed.kind, left);
    }
  }
  for (const kind of release.STORE_RECORD_KINDS) if (!chosen.has(kind)) console.log(`not written by ${release.version}: ${kind}`);
  return 0;
}

async function main(argv) {
  try {
    const { spec, options } = parseArguments(argv);
    return await spec.run(options);
  } catch (error) {
    if (!(error instanceof SetupError || error instanceof SampleFolderError)) throw error;
    console.error(`error: ${error.message}`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
