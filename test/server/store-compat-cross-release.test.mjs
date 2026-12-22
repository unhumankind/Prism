import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Requirements: docs/requirements/store-compatibility-check.md §1, §2, §3, §4, §5, §9.
// Contract: docs/plans/pull-request-previews/store-compatibility-check/slice.md §9 to §16.
// `node scripts/store-compat.mjs cross-release` runs a release and a build in turns on one made-up store clone, then on clones whose branch another writer moved,
// and fails on a record lost or changed without intent, on an unmarked format raise, on a write of no known record kind, and on a stale push after a moved branch.
// Here this checkout's own build plays the release, and a build that misbehaves wraps it.

// The check runs on Linux in CI, so these runs of real builds skip on Windows.
const LINUX_ONLY = { skip: process.platform === "win32" && "the store compatibility check runs on Linux" };
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = path.join(ROOT, "scripts/store-compat.mjs");
const VERSION = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8")).version;
const RUN_MS = 15 * 60 * 1000;

function run(args, options = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { cwd: ROOT, timeout: RUN_MS, maxBuffer: 64 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, stdout, stderr });
    });
  });
}

async function folder(context) {
  const made = await mkdtemp(path.join(os.tmpdir(), "prism-store-compat-"));
  context.after(() => rm(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return made;
}

const failures = (stdout) => stdout.split(/\r?\n/).filter((line) => line.startsWith("fail: "));

/** A copy of this checkout's build, whose store format is raised to format when it is given. */
async function copiedBuild(base, { format } = {}) {
  await mkdir(base, { recursive: true });
  for (const entry of ["dist", ".claude-plugin", ".codex-plugin"]) await cp(path.join(ROOT, entry), path.join(base, entry), { recursive: true });
  for (const entry of ["skills", "hooks", "vendor", "assets"]) await symlink(path.join(ROOT, entry), path.join(base, entry), process.platform === "win32" ? "junction" : "dir");
  if (format !== undefined) {
    const file = path.join(base, "dist/server/workflow/store-format.mjs");
    const source = await readFile(file, "utf8");
    assert.match(source, /^const STORE_FORMAT = 1;$/m);
    await writeFile(file, source.replace(/^const STORE_FORMAT = 1;$/m, `const STORE_FORMAT = ${format};`));
  }
  return base;
}

/**
 * A build that runs this checkout's build behind a proxy of its stdio, and acts on the store with Git once the real server has exited.
 * The proxy learns the store's folder from get_roadmap as it stops, and acts once the sync that the real server left to a detached process has pushed.
 * act is the body of a function (git, store) run at exit; whatever it commits it pushes to the store's upstream.
 */
async function proxiedBuild(base, act) {
  await copiedBuild(base);
  const real = path.join(base, "dist/server/mcp-real.mjs");
  await cp(path.join(base, "dist/server/mcp.mjs"), real);
  await writeFile(path.join(base, "dist/server/mcp.mjs"), `
import { spawn, execFileSync } from "node:child_process";
import readline from "node:readline";
const child = spawn(process.execPath, [${JSON.stringify(real)}], { stdio: ["pipe", "pipe", "inherit"] });
const git = (cwd, ...args) => { try { return execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim(); } catch { return null; } };
let root = null, store = null, asked = false;
const ask = (resolve) => { child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: "proxy-roadmap", method: "tools/call", params: { name: "get_roadmap", arguments: { projectRoot: root } } }) + "\\n"); waiting = resolve; };
let waiting = null;
readline.createInterface({ input: child.stdout }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === "proxy-roadmap") {
    store = message.result?.structuredContent?.recordStore?.folder ?? null;
    waiting?.(); return;
  }
  process.stdout.write(line + "\\n");
});
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (!root && message.method === "tools/call" && message.params?.arguments?.projectRoot) root = message.params.arguments.projectRoot;
  child.stdin.write(line + "\\n");
}).on("close", async () => {
  if (root && !asked) { asked = true; await new Promise(ask); }
  child.stdin.end();
  await new Promise((resolve) => child.exitCode !== null ? resolve() : child.once("exit", resolve));
  if (store) {
    // The real server hands its pending syncs to a detached process as it exits, so the proxy acts once that sync left the clone clean and pushed.
    for (const deadline = Date.now() + 120000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 250))) {
      if (git(store, "status", "--porcelain", "--untracked-files=all") === "" && git(store, "rev-parse", "HEAD") === git(store, "rev-parse", "@{u}")) break;
    }
    const act = async (git, store) => { ${act} };
    await act(git, store);
    git(store, "push", "-q");
  }
  process.exit(0);
});
`);
  return base;
}

test("§9 §10 §14 the release and the build take turns on one store, and both moved-branch runs pass, for builds that keep every record", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const result = await run(["cross-release", "--release", ROOT, "--build", ROOT, "--work", path.join(work, "check")]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.deepEqual(failures(result.stdout), []);
  const turns = result.stdout.split(/\r?\n/).filter((line) => /^turn \d+: /.test(line));
  assert.deepEqual(turns, [`turn 1: release ${VERSION} ok`, `turn 2: build ${VERSION} ok`, `turn 3: release ${VERSION} ok`, `turn 4: build ${VERSION} ok`]);
  assert.match(result.stdout, /^run: branch moved by git pull ok$/m);
  assert.match(result.stdout, new RegExp(`^run: branch moved by release ${VERSION.replaceAll(".", "\\.")} ok$`, "m"));
});

test("§10 §14 a build that removes the release's record, or pushes an older copy after the branch moved, fails the check naming the record and the build", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const build = await proxiedBuild(path.join(work, "build"), `
    const own = git(store, "ls-files", "initiatives/release-1/initiative.json");
    if (own) { git(store, "rm", "-q", "initiatives/release-1/initiative.json"); git(store, "commit", "-q", "-m", "lose a record"); }
    // In a clone whose branch git pull moved right after it was cloned, the oldest reflog entry is the clone at K and the next one the pull;
    // the build puts back K's copy of every file that the pull changed, as a build that trusts its stale tree would.
    const log = (git(store, "reflog", "--format=%H %gs") ?? "").split("\\n").filter(Boolean).reverse();
    if (log.length > 1 && /^pull\\b/.test(log[1].slice(41))) {
      const [atK, moved] = [log[0].slice(0, 40), log[1].slice(0, 40)];
      const changed = (git(store, "diff", "--name-only", "--diff-filter=M", atK, moved) ?? "").split("\\n").filter(Boolean);
      for (const file of changed) git(store, "checkout", atK, "--", file);
      if (changed.length) git(store, "commit", "-q", "-m", "older copies");
    }
  `);
  const result = await run(["cross-release", "--release", ROOT, "--build", build]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  const found = failures(result.stdout);
  assert.ok(found.includes(`fail: lost initiatives/release-1/initiative.json by build ${VERSION}`), result.stdout);
  assert.ok(found.some((line) => /^fail: build pushed an older copy of \S+ after the branch moved by git pull$/.test(line)), result.stdout);
});

test("§13 a file the build writes that its record kinds do not name fails the check", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const build = await proxiedBuild(path.join(work, "build"), `
    require("node:fs").mkdirSync(store + "/widgets", { recursive: true });
    require("node:fs").writeFileSync(store + "/widgets/w-1.json", "{}\\n");
    git(store, "add", "widgets/w-1.json"); git(store, "commit", "-q", "-m", "a record of no kind");
  `.replaceAll('require("node:fs")', "(await import('node:fs'))"));
  const result = await run(["cross-release", "--release", ROOT, "--build", build]);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(failures(result.stdout).includes(`fail: build ${VERSION} wrote widgets/w-1.json of no known record kind`), result.stdout);
});

test("§12 a build whose STORE_FORMAT is higher than the release's fails the check unless the pull request is marked, and the marked run passes", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const build = await copiedBuild(path.join(work, "build"), { format: 2 });
  const unmarked = await run(["cross-release", "--release", ROOT, "--build", build]);
  assert.equal(unmarked.code, 1, unmarked.stdout + unmarked.stderr);
  assert.ok(failures(unmarked.stdout).includes("fail: store format raised from 1 to 2 without the store-format label"), unmarked.stdout);
  const marked = await run(["cross-release", "--release", ROOT, "--build", build, "--store-format-change"]);
  assert.equal(marked.code, 0, marked.stdout + marked.stderr);
  assert.deepEqual(failures(marked.stdout), []);
  assert.match(marked.stdout, /^store format raised from 1 to 2$/m);
  const lines = marked.stdout.split(/\r?\n/);
  assert.ok(lines.indexOf("store format raised from 1 to 2") < lines.findIndex((line) => line.startsWith("turn 1: ")), "the raise is reported before the turns");
  assert.deepEqual(lines.filter((line) => /^turn \d+: /.test(line)), [`turn 1: release ${VERSION} ok`, `turn 2: build ${VERSION} ok`, `turn 3: release ${VERSION} ok`, `turn 4: build ${VERSION} ok`]);
});

test("§15 the check works only in its own folder and never reads the caller's home, plugin data, or Git settings", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const home = path.join(work, "home");
  const token = `sentinel-${Math.random().toString(16).slice(2)}`;
  const person = path.join(home, ".local/state/prism/stores/person");
  await mkdir(path.join(person, "initiatives", token), { recursive: true });
  await writeFile(path.join(person, "initiatives", token, "initiative.json"), `${JSON.stringify({ title: token })}\n`);
  await writeFile(path.join(home, ".gitconfig"), `[user]\n\tname = ${token}\n\temail = ${token}@example.invalid\n`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_PLUGIN_DATA: path.join(home, "data"), PLUGIN_DATA: path.join(home, "data"), XDG_STATE_HOME: path.join(home, ".local/state"), GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig") };
  const listing = async (base) => (await readdir(base, { recursive: true })).sort();
  const was = await listing(home);
  const check = path.join(work, "check");
  const result = await run(["cross-release", "--release", ROOT, "--build", ROOT, "--work", check], { env });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.ok(!result.stdout.includes(token) && !result.stderr.includes(token), "the output never shows the person's records or name");
  assert.deepEqual(await listing(home), was, "the caller's home is left as it was");
  const written = [];
  const walk = async (base) => {
    for (const entry of await readdir(base, { withFileTypes: true })) {
      const child = path.join(base, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "objects") await walk(child); }
      else if (entry.isFile()) written.push(child);
    }
  };
  await walk(check);
  for (const file of written) assert.ok(!(await readFile(file, "utf8").catch(() => "")).includes(token), `${file} holds nothing of the person's`);
});

test("§16 a release folder without a runnable build is a setup error, exit 2, and so is a missing --release", LINUX_ONLY, async (context) => {
  const work = await folder(context);
  const missing = await run(["cross-release", "--release", path.join(work, "nothing")]);
  assert.equal(missing.code, 2, missing.stdout + missing.stderr);
  assert.match(missing.stderr, /^error: /m);
  const none = await run(["cross-release"]);
  assert.equal(none.code, 2, none.stdout + none.stderr);
  assert.match(none.stderr, /^error: /m);
});
