import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { control, exists, hostEnv, project, readDiscovery, relay, stateFolder } from "./fixtures/personal-server.mjs";
import { pluginCopy, relayFrom, textItems } from "./fixtures/plugin-release.mjs";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { settled } from "./fixtures/wait.mjs";
import { defer, removeLast } from "./fixtures/teardown.mjs";

// Frozen acceptance tests of the preview-isolation slice of pull-request-previews/preview-channel.
// A preview plugin is a copy of this checkout's built plugin whose root holds channel.json, as the Preview workflow's markPreview writes it.
// Every server, clone, and remote lives in a temporary folder, and no test reaches the person's own Prism folder or a network remote.

const POSIX = process.platform !== "win32";
const PULL_REQUEST = 745;
const VERSION = `0.49.0-pr.${PULL_REQUEST}.2`;
const CHANNEL = { schemaVersion: 1, channel: "preview", release: "0.49.0", pullRequest: PULL_REQUEST, build: 2, version: VERSION };
const BRANCH = `prism-preview/testbox/pr-${PULL_REQUEST}`;

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

/** A preview plugin of the pull request, or one whose channel.json holds the given text. */
async function previewPlugin(context, channelText = `${JSON.stringify(CHANNEL, null, 2)}\n`) {
  const root = await pluginCopy(context, VERSION);
  await writeFile(path.join(root, "channel.json"), channelText);
  return root;
}

/** Stops whatever app runs in a folder once the test ends, before its folders are removed. */
function stopAppsIn(context, directory) {
  defer(context, async () => {
    const discovery = await readDiscovery(directory);
    if (discovery) await control(discovery, "/control/shutdown", { method: "POST", body: { handoff: false }, timeoutMs: 3000 }).catch(() => {});
    const owner = await readFile(path.join(directory, "review-app.lock"), "utf8").then(JSON.parse, () => null);
    if (!owner || owner.pid === process.pid) return;
    await settled(() => !alive(owner.pid), true);
    if (alive(owner.pid)) process.kill(owner.pid);
    await settled(() => !alive(owner.pid), true);
  });
}

/** The state folders of a test: the stable folder the environment names and the preview folder beside it. */
async function folders(context) {
  const folder = await stateFolder(context);
  const preview = `${folder.directory}-preview`;
  stopAppsIn(context, preview);
  return { folder, preview, previewApart: `${folder.apart}-preview` };
}

/** The text of a tool call's refusal, whether it came as a JSON-RPC error or as an error result. */
function refusal(message) {
  if (message?.error) return String(message.error.message);
  if (message?.result?.isError) return textItems(message).join("\n");
  return null;
}

/** A tool call's JSON result, or null when it was refused. */
function toolJson(message) {
  if (refusal(message) !== null) return null;
  return message.result?.structuredContent ?? JSON.parse(textItems(message)[0] ?? "null");
}

const remoteOf = (root) => path.join(path.dirname(root), "store.git");
const remoteRefs = (remote) => git(remote, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean).sort();

/** A clone of the project's store at its managed folder in a stores folder, made by hand as the stable channel command would, on `branch`. */
async function handClone(storesFolder, clone, remote, branch) {
  await mkdir(storesFolder, { recursive: true, mode: 0o700 });
  git(storesFolder, "clone", "-q", remote, clone);
  const base = path.join(storesFolder, clone);
  if (branch !== "main") git(base, "checkout", "-q", "-b", branch);
  return base;
}

const PLAN = (text) => ({ op: "write", path: "docs/plans/preview-probe/notes.md", content: `# Notes\n\n${text}\n`, expectedVersion: null });

test("§1 §2 §4: a preview plugin runs its personal server in the preview app folder while the stable plugin keeps its own", async (t) => {
  const { folder, preview } = await folders(t);
  const root = await previewPlugin(t);
  const { root: projectRoot } = await project(t);
  const stable = await relay(t, { cwd: projectRoot, env: hostEnv(folder) });
  await stable.send("tools/list", {});
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder) });
  await previewRelay.send("tools/list", {});
  const stableServer = await settled(() => readDiscovery(folder.directory));
  const previewServer = await settled(() => readDiscovery(preview));
  assert.ok(stableServer, "the stable server runs in the stable app folder");
  assert.ok(previewServer, "the preview server runs in the preview app folder");
  assert.notEqual(previewServer.port, stableServer.port, "each server has its own port");
  assert.notEqual(previewServer.pid, stableServer.pid, "each server is its own process");
  assert.equal(previewServer.pluginVersion, VERSION, "the preview folder's server runs the preview");
  assert.notEqual(stableServer.pluginVersion, VERSION, "the stable folder's server never runs the preview");
  assert.equal(await exists(path.join(preview, "review-app.lock")), true, "the preview server holds the preview folder's lock");
});

test("§2: a preview whose named app folder already ends in -preview uses that folder as it is", async (t) => {
  const { folder, preview } = await folders(t);
  const root = await previewPlugin(t);
  const { root: projectRoot } = await project(t);
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder, { PRISM_REVIEW_APP_DIR: preview }) });
  await previewRelay.send("tools/list", {});
  assert.ok(await settled(() => readDiscovery(preview)), "the server runs in the named -preview folder");
  assert.equal(await exists(`${preview}-preview`), false, "no second suffix is added");
  assert.equal(await exists(path.join(folder.directory, "review-app.json")), false, "the stable folder holds no server");
});

test("§2: without a named folder, a preview uses the default app folder of its system with -preview appended", async (t) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-preview-home-")));
  removeLast(t, parent);
  const home = path.join(parent, "home");
  await mkdir(home, { recursive: true });
  const expected = process.platform === "darwin" ? path.join(home, "Library", "Application Support", "Prism-preview")
    : process.platform === "win32" ? path.join(parent, "local", "Prism-preview")
      : path.join(parent, "state", "prism-preview");
  const stableDefault = process.platform === "darwin" ? path.join(home, "Library", "Application Support", "Prism")
    : process.platform === "win32" ? path.join(parent, "local", "Prism")
      : path.join(parent, "state", "prism");
  stopAppsIn(t, expected);
  const root = await previewPlugin(t);
  const { root: projectRoot } = await project(t);
  const env = isolatedEnv({ HOME: home, USERPROFILE: home, XDG_STATE_HOME: path.join(parent, "state"), LOCALAPPDATA: path.join(parent, "local"), PRISM_APART_DIR: path.join(parent, "apart"), PLUGIN_DATA: path.join(parent, "plugin-data") });
  delete env.NODE_TEST_CONTEXT;
  delete env.PRISM_REVIEW_APP_DIR;
  delete env.PRISM_REVIEW_APP;
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env });
  await previewRelay.send("tools/list", {});
  assert.ok(await settled(() => readDiscovery(expected)), `the preview server runs in ${expected}`);
  assert.equal(await exists(path.join(stableDefault, "review-app.json")), false, "the stable default folder holds no server");
});

test("§3: a preview session served apart uses the apart folder with -preview appended", { skip: !POSIX && "a folder that others can write is a POSIX notion" }, async (t) => {
  const { folder, preview, previewApart } = await folders(t);
  const root = await previewPlugin(t);
  const { root: projectRoot } = await project(t);
  // A preview app folder that others can write makes the relay serve its session apart.
  await mkdir(preview, { recursive: true });
  await chmod(preview, 0o777);
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder) });
  const answer = await previewRelay.call("get_project_settings", { projectRoot });
  assert.ok(answer.result || answer.error, "the relay answered");
  assert.equal(await settled(() => exists(previewApart), true), true, "the session apart works in the -preview apart folder");
  assert.equal(await exists(folder.apart), false, "the stable apart folder is not used");
});

test("§5: a preview never clones a store, refuses the record access with the command that prepares it, and leaves the remote alone", async (t) => {
  const { folder, preview } = await folders(t);
  const root = await previewPlugin(t);
  const { root: projectRoot, clone } = await project(t, { store: true });
  const remote = remoteOf(projectRoot);
  const before = remoteRefs(remote);
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder) });
  const answer = await previewRelay.call("get_roadmap", { projectRoot });
  const text = refusal(answer);
  assert.ok(text, "the record access is refused");
  assert.match(text, /store_unavailable|record store/i);
  assert.match(text, new RegExp(`channel pr ${PULL_REQUEST}`), "the refusal names the command that prepares the store");
  assert.match(text, /stable/i, "the refusal says the command runs from the stable Prism");
  assert.equal(await exists(path.join(preview, "stores", clone)), false, "the preview made no clone");
  assert.equal(await exists(path.join(folder.directory, "stores", clone)), false, "the preview made no clone in the stable folder either");
  assert.deepEqual(remoteRefs(remote), before, "the remote is unchanged");
});

test("§6: a preview refuses a store named as a local folder and a project whose records live in its checkout, writing nothing", async (t) => {
  const { folder } = await folders(t);
  const root = await previewPlugin(t);
  const { root: folderProject } = await project(t);
  const storeFolder = path.join(path.dirname(folderProject), "records");
  await mkdir(storeFolder, { recursive: true });
  git(storeFolder, "init", "-q", "-b", "main");
  git(storeFolder, "commit", "-q", "--allow-empty", "-m", "init");
  await mkdir(path.join(folderProject, ".prism"), { recursive: true });
  await writeFile(path.join(folderProject, ".prism", "workflow.md"), "# Workflow config\n\n## Workspace\n- Store: ../records\n- Repository: project\n");
  const { root: checkoutProject } = await project(t);
  const previewRelay = await relayFrom(t, root, { cwd: folderProject, env: hostEnv(folder) });
  const head = git(storeFolder, "rev-parse", "HEAD");
  const folderAnswer = await previewRelay.call("update_artifact", { projectRoot: folderProject, operations: [PLAN("from a preview")] });
  const folderText = refusal(folderAnswer);
  assert.ok(folderText, "the folder store is refused");
  assert.match(folderText, /preview/i);
  assert.match(folderText, /remote/i, "the refusal says a preview uses only a store named by a Git remote");
  assert.equal(git(storeFolder, "rev-parse", "HEAD"), head, "the folder store has no new commit");
  assert.equal(git(storeFolder, "status", "--porcelain"), "", "the folder store has no new file");
  const checkoutAnswer = await previewRelay.call("update_initiative", { projectRoot: checkoutProject, initiative: "probe", expectedRevision: null, operations: [{ op: "create", slug: "probe", title: "Probe", requirements: [] }] });
  const checkoutText = refusal(checkoutAnswer);
  assert.ok(checkoutText, "a project without a record store is refused");
  assert.match(checkoutText, /preview/i);
  assert.equal(await exists(path.join(checkoutProject, ".prism", "initiatives")), false, "no record was written into the checkout");
});

test("§7: a preview server syncs no clone whose branch is not its pull request's preview branch", async (t) => {
  const { folder, preview } = await folders(t);
  const root = await previewPlugin(t);
  for (const branch of ["main", `prism-preview/testbox/pr-${PULL_REQUEST + 1}`, `other/testbox/pr-${PULL_REQUEST}`]) {
    await t.test(branch, async (t) => {
      const { root: projectRoot, clone } = await project(t, { store: true });
      const remote = remoteOf(projectRoot);
      const base = await handClone(path.join(preview, "stores"), clone, remote, branch);
      const before = remoteRefs(remote);
      const localHead = git(base, "rev-parse", "HEAD");
      const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder) });
      await previewRelay.call("update_artifact", { projectRoot, operations: [PLAN(`written on ${branch}`)] });
      const roadmap = await settled(async () => toolJson(await previewRelay.call("get_roadmap", { projectRoot })), (value) => value?.recordStore?.lastSync?.state === "preview_branch_required");
      assert.equal(roadmap?.recordStore?.lastSync?.state, "preview_branch_required", "the sync is refused");
      const status = JSON.parse(await readFile(path.join(base, ".prism-sync", "status.json"), "utf8"));
      assert.match(status.message, new RegExp(branch.replace(/[/.]/g, "\\$&")), "the message names the branch it found");
      assert.match(status.message, new RegExp(`prism-preview/<machine>/pr-${PULL_REQUEST}`), "the message names the branch it needs");
      assert.deepEqual(remoteRefs(remote), before, "nothing was pushed");
      assert.equal(git(base, "rev-parse", "HEAD"), localHead, "nothing was committed");
      assert.match(await readFile(path.join(base, "artifacts", "plans", "preview-probe", "notes.md"), "utf8"), /written on/, "the written record stays on disk");
    });
  }
});

test("§8: a clone on its preview branch publishes that branch on its first sync and never moves the stable branch", async (t) => {
  const { folder, preview } = await folders(t);
  const root = await previewPlugin(t);
  const { root: projectRoot, clone } = await project(t, { store: true });
  const remote = remoteOf(projectRoot);
  const main = git(remote, "rev-parse", "refs/heads/main");
  const base = await handClone(path.join(preview, "stores"), clone, remote, BRANCH);
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder) });
  const written = await previewRelay.call("update_artifact", { projectRoot, operations: [PLAN("first preview write")] });
  assert.equal(refusal(written), null, "the write is accepted");
  const published = await settled(() => remoteRefs(remote).find((line) => line.startsWith(`refs/heads/${BRANCH} `)) ?? null);
  assert.ok(published, "the preview branch is published");
  assert.equal(git(base, "rev-parse", "--abbrev-ref", "@{upstream}"), `origin/${BRANCH}`, "the clone tracks its preview branch");
  const tip = await settled(() => git(remote, "ls-tree", "-r", "--name-only", `refs/heads/${BRANCH}`), (files) => files.includes("preview-probe"));
  assert.match(tip, /preview-probe/, "the record reached the preview branch");
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), main, "the stable branch did not move");
  const second = await previewRelay.call("update_artifact", { projectRoot, operations: [{ ...PLAN("second preview write"), path: "docs/plans/preview-probe/more.md" }] });
  assert.equal(refusal(second), null);
  await settled(() => git(remote, "ls-tree", "-r", "--name-only", `refs/heads/${BRANCH}`), (files) => files.includes("more.md"));
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), main, "later syncs keep to the preview branch");
  assert.deepEqual(remoteRefs(remote).map((line) => line.split(" ")[0]), ["refs/heads/main", `refs/heads/${BRANCH}`], "no other ref was pushed");
});

test("§9: a preview whose channel.json cannot be read refuses every store and names channel.json", async (t) => {
  const { folder, preview } = await folders(t);
  const root = await previewPlugin(t, "{ not json");
  const { root: projectRoot, clone } = await project(t, { store: true });
  const remote = remoteOf(projectRoot);
  await handClone(path.join(preview, "stores"), clone, remote, BRANCH);
  const before = remoteRefs(remote);
  const previewRelay = await relayFrom(t, root, { cwd: projectRoot, env: hostEnv(folder) });
  const answer = await previewRelay.call("update_artifact", { projectRoot, operations: [PLAN("from a broken preview")] });
  const text = refusal(answer);
  assert.ok(text, "the record access is refused");
  assert.match(text, /channel\.json/);
  assert.equal(await exists(path.join(folder.directory, "review-app.json")), false, "the broken preview never joins the stable server");
  assert.deepEqual(remoteRefs(remote), before, "nothing was pushed");
});

test("§1: a plugin without channel.json keeps the stable app folder and syncs the stable branch as before", async (t) => {
  const { folder, preview } = await folders(t);
  const { root: projectRoot } = await project(t, { store: true });
  const remote = remoteOf(projectRoot);
  const stable = await relay(t, { cwd: projectRoot, env: hostEnv(folder) });
  const written = await stable.call("update_artifact", { projectRoot, operations: [PLAN("stable write")] });
  assert.equal(refusal(written), null);
  await settled(() => git(remote, "ls-tree", "-r", "--name-only", "refs/heads/main"), (files) => files.includes("preview-probe"));
  assert.ok(await readDiscovery(folder.directory), "the stable server runs in the stable folder");
  assert.equal(await exists(preview), false, "the stable plugin never makes the preview folder");
  assert.equal(pathToFileURL(remote).protocol, "file:");
});
