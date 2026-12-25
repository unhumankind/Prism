import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { pluginCopy } from "./fixtures/plugin-release.mjs";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { removeLast } from "./fixtures/teardown.mjs";

// In a preview, a store without a checkout, such as an added workspace's, is served only through a managed clone of the preview's stores folder:
// a folder store, which is the person's own folder, is neither added as a workspace nor read or written through one (preview-channel §6).

const CHANNEL = { schemaVersion: 1, channel: "preview", release: "0.49.0", pullRequest: 745, build: 1, version: "0.49.0-pr.745.1" };
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

// Runs in a process of the preview plugin, so the plugin's own channel.json puts every module it loads in the preview channel.
const PROBE = `
const [plugin, app, folder, emptyRoot, managedRoot, managed] = process.argv.slice(1);
const load = (file) => import(new URL(file, plugin).href);
const records = await load("dist/server/workflow/record-store.mjs");
const added = await load("dist/server/review/added-workspaces.mjs");
const code = (promise) => promise.then(() => "accepted", (error) => error?.code ?? String(error));
const workspaces = await added.createAddedWorkspaces({ directory: app });
const add = await code(workspaces.add(folder));
await records.useStoreWithoutCheckout(emptyRoot, { base: folder, label: folder, sync: false });
const write = await code(records.writeRecord(emptyRoot, { kind: "review", initiative: "probe", slice: "probe" }, "{}\\n"));
const described = await records.describeRecordStore(emptyRoot);
await records.useStoreWithoutCheckout(managedRoot, { base: managed, label: "managed", sync: false });
const clone = await records.recordStoreOf(managedRoot).then((store) => store.base, (error) => error?.code ?? String(error));
process.stdout.write(JSON.stringify({ add, write, described, clone }));
`;

test("§6: a preview adds no folder store as a workspace and reads or writes no folder store through a store without a checkout", async (t) => {
  const plugin = await pluginCopy(t, CHANNEL.version);
  await writeFile(path.join(plugin, "channel.json"), `${JSON.stringify(CHANNEL, null, 2)}\n`);
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-preview-folder-")));
  removeLast(t, parent);
  const app = path.join(parent, "app");
  const previewApp = `${app}-preview`;
  const folder = path.join(parent, "records");
  await mkdir(folder, { recursive: true });
  git(folder, "init", "-q", "-b", "main");
  git(folder, "commit", "-q", "--allow-empty", "-m", "init");
  const head = git(folder, "rev-parse", "HEAD");
  const entries = await readdir(folder);
  const managed = path.join(previewApp, "stores", "0123456789abcdef");
  await mkdir(managed, { recursive: true });
  const emptyRoot = path.join(parent, "roots", "folder");
  const managedRoot = path.join(parent, "roots", "managed");
  await mkdir(emptyRoot, { recursive: true });
  await mkdir(managedRoot, { recursive: true });
  const env = isolatedEnv({ PRISM_REVIEW_APP_DIR: app, PRISM_APART_DIR: path.join(parent, "apart") });
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(`${plugin}${path.sep}`).href, previewApp, folder, emptyRoot, managedRoot, managed], { cwd: parent, env, encoding: "utf8" });
  const result = JSON.parse(output);
  assert.equal(result.add, "store_unavailable", "a folder store is not added as a workspace in a preview");
  assert.equal(result.write, "store_unavailable", "a record write through a folder store without a checkout is refused");
  assert.equal(result.described.location, null, "the folder store is described as unavailable");
  assert.match(result.described.unavailable, /preview/i);
  assert.match(result.described.unavailable, /remote/i, "the refusal says a preview uses only a store named by a Git remote");
  assert.equal(result.clone, await realpath(managed), "a managed clone of the preview's stores folder is still served");
  assert.equal(git(folder, "rev-parse", "HEAD"), head, "the folder store has no new commit");
  assert.equal(git(folder, "status", "--porcelain", "--ignored"), "", "the folder store has no new file");
  assert.deepEqual(await readdir(folder), entries, "nothing was written into the folder store");
});

// Describes a project without a record store, in the plugin's own channel.
const STORELESS_PROBE = `
const [plugin, ...roots] = process.argv.slice(1);
const load = (file) => import(new URL(file, plugin).href);
const records = await load("dist/server/workflow/record-store.mjs");
const launches = await load("dist/server/session/launch-records.mjs");
const results = [];
for (const root of roots) results.push({
  described: await records.describeRecordStore(root),
  refusal: await records.recordStoreOf(root).then(() => null, (error) => error.message),
  location: await launches.storeLocation(root)
});
process.stdout.write(JSON.stringify(results));
`;

test("§6: a project without a record store is described as unavailable in a preview, and as kept in the checkout in the stable channel", async (t) => {
  const stable = await pluginCopy(t, "0.49.0");
  const preview = await pluginCopy(t, CHANNEL.version);
  await writeFile(path.join(preview, "channel.json"), `${JSON.stringify(CHANNEL, null, 2)}\n`);
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-preview-storeless-")));
  removeLast(t, parent);
  const roots = [path.join(parent, "one"), path.join(parent, "two")];
  for (const root of roots) await mkdir(root);
  const env = isolatedEnv({ PRISM_REVIEW_APP_DIR: path.join(parent, "app"), PRISM_APART_DIR: path.join(parent, "apart") });
  const probe = (plugin) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", STORELESS_PROBE, pathToFileURL(`${plugin}${path.sep}`).href, ...roots], { cwd: parent, env, encoding: "utf8" }));
  for (const [index, result] of probe(stable).entries()) {
    assert.deepEqual(result.described, { kind: "project", label: ".prism", location: path.join(roots[index], ".prism"), sync: false });
    assert.equal(result.refusal, null);
    assert.equal(result.location, path.join(roots[index], ".prism"));
  }
  for (const [index, result] of probe(preview).entries()) {
    assert.match(result.refusal, /names no record store/);
    assert.deepEqual(result.described, { kind: "project", label: ".prism", location: null, sync: false, unavailable: result.refusal });
    assert.equal(result.location, path.join(roots[index], ".prism"), "two checkouts without a store share no launched sessions");
  }
});
