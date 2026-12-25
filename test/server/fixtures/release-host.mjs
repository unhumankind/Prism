import { execFileSync, spawn } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { control, hello, readDiscovery, stateFolder } from "./personal-server.mjs";
import { harnessMachine, pageRequest, writeHeaders, writeSession } from "./harness-tools.mjs";
import { health, homeFolder, releaseFolder, releasePackage, serving, startFrom } from "./server-home.mjs";
import { defer, removeLast } from "./teardown.mjs";
import { settled } from "./wait.mjs";

// A stand-in for the place that publishes Prism's releases: the latest-release answer, the catalog of the main branch, and the plugin's
// Git repository, on one loopback address that Prism takes as its release source through PRISM_RELEASE_SOURCE, so no test reaches the
// network. Contract: docs/plans/server-home/slice.md clauses 22 to 28.

/** A latest-release answer as the release host gives it. */
export const published = (release, fields = {}) => ({ tag_name: `v${release}`, name: `v${release}`, draft: false, prerelease: false, published_at: "2026-12-08T08:19:33Z", assets: [], ...fields });

const catalogOf = (release, sha) => ({ name: "prism", owner: { name: "Prism" }, plugins: [{ name: "prism", source: { source: "github", repo: "unhumankind/Prism", ref: `prism--v${release}`, sha } }] });

/**
 * Starts the stand-in: `env` for the server, `publish(release, root)`, which commits the package at `root` and publishes it, `latest` and
 * `catalog`, which replace one answer by { status, body }, `counts`, the requests by kind, `hold()` and `free()` for the repository's
 * requests, and `drop(true)`, which ends each of them without an answer.
 */
export async function releaseHost(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-release-host-")));
  removeLast(context, parent);
  const work = path.join(parent, "work");
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }).trim();
  git(parent, "init", "-q", "--bare", "-b", "main", "Prism.git");
  // GitHub gives any commit that a branch or tag reaches; Git itself does so only when told to.
  git(path.join(parent, "Prism.git"), "config", "uploadpack.allowReachableSHA1InWant", "true");
  git(parent, "init", "-q", "-b", "main", "work");
  const missing = { status: 404, body: { message: "Not Found" } };
  const state = { latest: missing, catalog: missing, counts: { latest: 0, catalog: 0, repository: 0 }, authorized: 0, dropping: false, held: null };

  const repository = (request, response, url) => {
    const child = spawn("git", ["http-backend"], { env: { ...process.env, GIT_PROJECT_ROOT: parent, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: url.pathname, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: request.method,
      CONTENT_TYPE: request.headers["content-type"] ?? "", HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "", GIT_PROTOCOL: request.headers["git-protocol"] ?? "", REMOTE_ADDR: "127.0.0.1" } });
    child.stdin.on("error", () => {});
    request.pipe(child.stdin);
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("close", () => {
      const output = Buffer.concat(chunks);
      const end = output.indexOf("\r\n\r\n");
      const headers = {};
      let status = 200;
      for (const line of output.subarray(0, end).toString("latin1").split("\r\n")) {
        const at = line.indexOf(":");
        if (line.slice(0, at).toLowerCase() === "status") status = Number.parseInt(line.slice(at + 1), 10);
        else headers[line.slice(0, at)] = line.slice(at + 1).trim();
      }
      response.writeHead(status, headers);
      response.end(output.subarray(end + 4));
    });
  };
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (request.headers.authorization) state.authorized += 1;
    const json = ({ status, body }) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    if (url.pathname === "/releases/latest") { state.counts.latest += 1; return json(state.latest); }
    if (url.pathname === "/contents/.claude-plugin/marketplace.json" && url.searchParams.get("ref") === "main") { state.counts.catalog += 1; return json(state.catalog); }
    if (!url.pathname.startsWith("/Prism.git/")) return json(missing);
    state.counts.repository += 1;
    if (state.dropping) return request.socket.destroy();
    if (state.held) await state.held.promise;
    repository(request, response, url);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const free = () => { state.held?.resolve(); state.held = null; };
  defer(context, () => new Promise((resolve) => { free(); server.closeAllConnections(); server.close(() => resolve()); }));

  /** Commits the package at `root`, after `change(folder)` when given, and publishes it as `release`; returns the commit. */
  async function publish(release, root, { change = null } = {}) {
    for (const name of await readdir(work)) if (name !== ".git") await rm(path.join(work, name), { recursive: true, force: true });
    await cp(root, work, { recursive: true });
    if (change) await change(work);
    git(work, "add", "-A", "-f");
    git(work, "commit", "-q", "--allow-empty", "-m", `Prism ${release}`);
    git(work, "push", "-q", "-f", path.join(parent, "Prism.git"), "HEAD:main");
    const sha = git(work, "rev-parse", "HEAD");
    state.latest = { status: 200, body: published(release) };
    state.catalog = { status: 200, body: catalogOf(release, sha) };
    return sha;
  }
  return {
    env: { PRISM_RELEASE_SOURCE: `http://127.0.0.1:${server.address().port}` },
    state, publish, free,
    pin: (release, sha) => { state.catalog = { status: 200, body: catalogOf(release, sha) }; },
    hold: () => { let resolve; const promise = new Promise((done) => { resolve = done; }); state.held = { promise, resolve }; },
    drop: (value) => { state.dropping = value; }
  };
}

// Runs the real Git and, before it ends, changes the last byte of one package file that Git wrote below the server home, while the switch
// file is there. The file keeps its length, so only its bytes tell, and each file it changed is named in the log.
const CHANGING_GIT = ({ git, home, kept, file, on, log }) => `#!${process.execPath}
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const child = spawn(${JSON.stringify(git)}, process.argv.slice(2), { stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  if (fs.existsSync(${JSON.stringify(on)})) for (const entry of fs.existsSync(${JSON.stringify(home)}) ? fs.readdirSync(${JSON.stringify(home)}, { recursive: true }) : []) {
    const written = path.join(${JSON.stringify(home)}, entry);
    if (!written.endsWith(${JSON.stringify(path.sep + file)}) || written.startsWith(${JSON.stringify(kept + path.sep)})) continue;
    const bytes = fs.readFileSync(written);
    if (bytes.at(-1) === 35) continue;
    bytes[bytes.length - 1] = 35;
    fs.writeFileSync(written, bytes);
    fs.appendFileSync(${JSON.stringify(log)}, written + "\\n");
  }
  process.exit(code ?? 1);
});
`;

/**
 * A Git for the server of `folder`, which runs `release`, that can deliver a changed `file` of a package: `path` for the server's PATH,
 * `change(true)`, which turns the change on, and `changed()`, the files it changed.
 */
export async function changingGit(context, folder, release, file, inherited) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-git-")));
  removeLast(context, parent);
  const bin = path.join(parent, "bin");
  await mkdir(bin);
  const git = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean).map((entry) => path.join(entry, "git")).find((entry) => existsSync(entry));
  const [on, log] = [path.join(parent, "on"), path.join(parent, "changed")];
  await writeFile(path.join(bin, "git"), CHANGING_GIT({ git, home: homeFolder(folder), kept: releaseFolder(folder, release), file, on, log }));
  await chmod(path.join(bin, "git"), 0o755);
  return { path: [bin, inherited].join(path.delimiter), change: (value) => (value ? writeFile(on, "") : rm(on, { force: true })), changed: () => readFile(log, "utf8").then((text) => text.split("\n").filter(Boolean), () => []) };
}

/** Writes the person's settings and the record of the last lookup before a server reads them. */
export async function writeSettings(folder, settings) {
  await mkdir(folder.directory, { recursive: true, mode: 0o700 });
  const values = Object.fromEntries(Object.entries(settings).map(([name, value]) => [name, { value, source: "chosen" }]));
  await writeFile(path.join(folder.directory, "personal-settings.json"), `${JSON.stringify({ schemaVersion: 1, settings: values })}\n`, { mode: 0o600 });
}
export const readCheck = (folder) => readFile(path.join(folder.directory, "release-check.json"), "utf8").then(JSON.parse, () => null);
/** Makes the next lookup due, as if an hour had passed since the last one. */
export const makeLookupDue = (folder) => writeFile(path.join(folder.directory, "release-check.json"), `${JSON.stringify({ schemaVersion: 1, checkedAt: "2000-01-01T00:00:00.000Z", latest: null, failure: null })}\n`, { mode: 0o600 });

/**
 * A server of `release` in the server home on a stubbed machine beside a release host: `listing()` is GET api/updates, `post(route, body)`
 * a page's POST with its write session, `git`, with `changes`, the Git of changingGit that can change that file of a download, `until(accept)` the first listing accepted, and `connect(release, root)` a session's connection.
 */
export async function updatable(context, release, { settings = null, env = {}, machine = null, root = null, changes = null } = {}) {
  const host = await releaseHost(context);
  const stubs = machine ?? await harnessMachine(context);
  const folder = await stateFolder(context);
  if (settings) await writeSettings(folder, settings);
  root ??= await releasePackage(context, release);
  const git = changes && await changingGit(context, folder, release, changes, stubs.env.PATH);
  await startFrom(root, folder, { ...stubs.env, ...host.env, ...(git ? { PATH: git.path } : {}), ...env });
  let held = null;
  // A write session belongs to one server process, so a server that took over gets a new one.
  const session = async () => {
    const discovery = await readDiscovery(folder.directory);
    if (held?.pid !== discovery.pid) held = { pid: discovery.pid, headers: await writeHeaders(discovery, await writeSession(discovery)) };
    return { discovery, headers: held.headers };
  };
  const listing = async () => {
    const { discovery, headers } = await session();
    const answer = await pageRequest(discovery, "api/updates", { headers });
    if (answer.status !== 200) throw new Error(`GET api/updates answered ${answer.status}: ${answer.raw}`);
    return answer.body;
  };
  const post = async (route, body) => {
    const { discovery, headers } = await session();
    return pageRequest(discovery, route, { method: "POST", headers, body });
  };
  const connect = async (named, pluginRoot, context_ = {}) => control(await readDiscovery(folder.directory), "/control/sessions", { method: "POST", body: hello(context_, { release: named, pluginRoot }) });
  const hook = async (named, pluginRoot, context_ = {}) => control(await readDiscovery(folder.directory), "/control/hooks", { method: "POST", body: { hello: hello(context_, { release: named, pluginRoot }), hook: "record-session-facts", input: "{}" } });
  return { host, git, machine: stubs, folder, root, listing, post, connect, hook, health: () => health(folder), serving: (wanted) => serving(folder, wanted), until: (accept) => settled(listing, accept, { timeout: 60000, every: 200 }) };
}
