import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { alias, bareRemote, exists, isolateGit, networkStore, place, pushToRemote, sha16, startApp, workspaceId } from "./fixtures/workspace-view.mjs";
import { settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/workspace-view.md §40, §41.
// Contract: docs/plans/workspace-management/project-settings-screen/slice.md clauses 2, 3, and 5; each test names the clauses it checks at the start of its title.
// A registration that the store's own reader cannot read, such as a regular file larger than its 64 KiB limit or one whose JSON holds no remotes array,
// is a registration Prism cannot read here too, never one that lists no network remote or that is removed:
// a repository that has an entry keeps it, its state, and its clone, and no sweep deletes the clone while the registration stays that way.

await isolateGit();

const TOTAL = "export const total = 1;\n";
const LIMIT = 64 * 1024;
const registration = (name, remotes) => `${JSON.stringify({ schemaVersion: 1, name, remotes, root: null, registeredAt: new Date().toISOString() }, null, 2)}\n`;
// A registration that still lists its remote first but is padded past the size limit, so a reader that took it would clone from that remote.
const oversized = (name, remotes) => {
  const text = `${JSON.stringify({ schemaVersion: 1, name, remotes, root: null, registeredAt: new Date().toISOString(), padding: "x".repeat(LIMIT + 4096) }, null, 2)}\n`;
  assert.ok(Buffer.byteLength(text) > LIMIT + 1024, "the registration is larger than the size limit");
  return text;
};
// A registration whose JSON parses but holds remotes as a string rather than an array, which the store's reader sets aside as malformed; with removed, it also holds removedAt.
const malformed = (name, remotes, { removed = false } = {}) => `${JSON.stringify({ schemaVersion: 1, name, remotes: remotes[0], root: null, registeredAt: new Date().toISOString(), ...(removed ? { removedAt: new Date().toISOString() } : {}) }, null, 2)}\n`;
const unreadableMessage = (name) => `Prism cannot read the store's registration of ${name} in repositories/${name}.json, so it keeps no clone of its code.`;

// A code remote that holds main, reached by https://github.com/acme/<name>.git, and the clone folder Prism would keep of it.
async function codeRemote(where, name) {
  alias(`https://github.com/acme/${name}.git`, await bareRemote(where.parent, `${name}-code.git`, { files: { "src/total.js": TOTAL } }));
  return { url: `https://github.com/acme/${name}.git`, clone: path.join(where.app, "code", `${sha16(`github.com/acme/${name}`)}.git`) };
}

// The index's code state of each repository of the workspace, by name.
const statesOf = (prism, id) => async () => Object.fromEntries(((await prism.get(`/w/${id}/api/index`)).json?.repositories ?? []).map((entry) => [entry.name, entry.code]));

// An app with the workspace listed, adding it when add is true, and a page open, whose events drive the workspace's fetches.
// A long fetch interval leaves the registrations to the follow that turning lib's code content on starts, so a test changes the store clone between follows.
async function open(context, where, store, { add = false } = {}) {
  const prism = await startApp(context, where, { workspaceFetchMs: 60000 });
  await prism.grant();
  if (add) {
    const added = await prism.post("/api/workspaces", { url: store.url });
    assert.equal(added.status, 200, added.body);
  }
  const id = workspaceId(store.identity);
  const stream = http.get(`${prism.viewer}/w/${id}/api/events`);
  context.after(() => stream.destroy());
  const states = statesOf(prism, id);
  // Turning lib's code content on reads the registrations again, as clause 5 says, which follows what the test changed.
  const follow = () => prism.put(`/w/${id}/api/code/lib`, { enabled: true });
  return { prism, id, states, follow };
}

// A store workspace that registers lib and api, both cloned on this machine, whose registration of api the test then replaces with replacement(api's remotes), by default one padded past the size limit, and follows.
// The store's sync refuses to take a file above its size limit from the remote's branch, so such a registration reaches only the app's own store clone on this machine, or a folder store,
// and the test writes it into the store clone, as code-always-on-registration-reads.test.mjs does for a link or a folder.
async function padded(context, replacement = oversized) {
  const where = await place(context);
  const store = await networkStore(where);
  const lib = await codeRemote(where, "lib");
  const api = await codeRemote(where, "api");
  await pushToRemote(where, store.bare, { "repositories/lib.json": registration("lib", [lib.url]), "repositories/api.json": registration("api", [api.url]) }, "register before listing");
  const app = await open(context, where, store, { add: true });
  for (const name of ["lib", "api"]) assert.equal(await settled(async () => (await app.states())[name]?.state, "on", { timeout: 30000 }), "on", `${name} is cloned`);
  assert.equal(await exists(api.clone), true, "api's clone is in the app folder's code folder");
  const { storeFolder } = await import("../../dist/server/review/workspaces.mjs");
  const storeClone = await storeFolder(store.identity, { ...process.env, PRISM_REVIEW_APP_DIR: where.app });
  await writeFile(path.join(storeClone, "repositories", "api.json"), replacement("api", [api.url]));
  // A store file changed by hand reaches the store only once it is taken in.
  const { takeHandChanges } = await import("../../dist/server/workflow/record-store-sync.mjs");
  await takeHandChanges(storeClone, ["repositories/api.json"]);
  const followed = await app.follow();
  assert.equal(followed.status, 200, followed.body);
  return { where, store, api, storeClone, ...app };
}

test("clauses 2, 3, and 5: a registration larger than the size limit whose repository has a clone keeps its entry, state, and clone across the next follow, and turning its code content on does not answer no_remote", async (context) => {
  const { prism, id, states, api } = await padded(context);
  const now = await states();
  assert.equal(now.api?.state, "on", `api keeps its state, never unreachable for listing no network remote: ${JSON.stringify(now.api)}`);
  assert.equal(await exists(api.clone), true, "api's clone is not deleted");
  const tree = await prism.get(`/w/${id}/api/code/tree?repository=api&folder=src`);
  assert.equal(tree.status, 200, `api's clone still answers: ${tree.body}`);
  const turnedOn = await prism.put(`/w/${id}/api/code/api`, { enabled: true });
  assert.notEqual(turnedOn.json?.code, "no_remote", turnedOn.body);
  assert.deepEqual([turnedOn.status, turnedOn.json?.code?.state], [200, "on"], `api's kept clone is fetched: ${turnedOn.body}`);
  assert.equal(await exists(api.clone), true, "api's clone stays after the fetch");
});

test("clauses 2, 3, and 5: after a restart, a registration larger than the size limit makes its repository unreachable with the cannot-read message while its earlier clone stays, and turning its code content on answers registration_unreadable", async (context) => {
  const { where, store, api, storeClone, prism } = await padded(context);
  await prism.app.close();
  const again = await open(context, where, store);
  // lib's state shows that the restarted app read the registrations, and the follow reads them again, so api's state below is the one that read gives.
  assert.equal(await settled(async () => (await again.states()).lib?.state, "on", { timeout: 30000 }), "on", "the restarted app follows the registrations");
  assert.ok(Buffer.byteLength(await readFile(path.join(storeClone, "repositories", "api.json"))) > LIMIT, "the store clone still holds the oversized registration");
  const followed = await again.follow();
  assert.equal(followed.status, 200, followed.body);
  assert.deepEqual((await again.states()).api, { state: "unreachable", message: unreadableMessage("api") }, "api's registration cannot be read, never one that lists no network remote");
  assert.equal(await exists(api.clone), true, "no sweep deletes api's clone while its registration cannot be read");
  const branches = await again.prism.get(`/w/${again.id}/api/code/branches?repository=api`);
  assert.deepEqual([branches.status, branches.json?.code, branches.json?.message], [404, "code_unreachable", unreadableMessage("api")], branches.body);
  const turnedOn = await again.prism.put(`/w/${again.id}/api/code/api`, { enabled: true });
  assert.deepEqual([turnedOn.status, turnedOn.json?.code, turnedOn.json?.message], [409, "registration_unreadable", unreadableMessage("api")], turnedOn.body);
  assert.equal(await exists(api.clone), true, "api's clone stays after the refusal");
});

test("clauses 2, 3, and 5: a registration whose JSON holds no remotes array and whose repository has a clone keeps its entry, state, and clone across the next follow, and turning its code content on does not answer no_remote", async (context) => {
  const { prism, id, states, api } = await padded(context, malformed);
  const now = await states();
  assert.equal(now.api?.state, "on", `api keeps its state, never unreachable for listing no network remote: ${JSON.stringify(now.api)}`);
  assert.equal(await exists(api.clone), true, "api's clone is not deleted");
  const tree = await prism.get(`/w/${id}/api/code/tree?repository=api&folder=src`);
  assert.equal(tree.status, 200, `api's clone still answers: ${tree.body}`);
  const turnedOn = await prism.put(`/w/${id}/api/code/api`, { enabled: true });
  assert.notEqual(turnedOn.json?.code, "no_remote", turnedOn.body);
  assert.deepEqual([turnedOn.status, turnedOn.json?.code?.state], [200, "on"], `api's kept clone is fetched: ${turnedOn.body}`);
});

test("clauses 2 and 3: a registration that holds removedAt but no remotes array cannot be read, so its repository keeps its entry, state, and clone rather than being removed", async (context) => {
  const { states, api } = await padded(context, (name, remotes) => malformed(name, remotes, { removed: true }));
  const now = await states();
  assert.equal(now.api?.state, "on", `api keeps its entry and state: ${JSON.stringify(now)}`);
  assert.equal(await exists(api.clone), true, "api's clone is not deleted");
});

test("clauses 2, 3, and 5: after a restart, a registration whose JSON holds no remotes array makes its repository unreachable with the cannot-read message while its earlier clone stays, and turning its code content on answers registration_unreadable", async (context) => {
  const { where, store, api, prism } = await padded(context, malformed);
  await prism.app.close();
  const again = await open(context, where, store);
  assert.equal(await settled(async () => (await again.states()).lib?.state, "on", { timeout: 30000 }), "on", "the restarted app follows the registrations");
  const followed = await again.follow();
  assert.equal(followed.status, 200, followed.body);
  assert.deepEqual((await again.states()).api, { state: "unreachable", message: unreadableMessage("api") }, "api's registration cannot be read, never one that lists no network remote");
  assert.equal(await exists(api.clone), true, "no sweep deletes api's clone while its registration cannot be read");
  const turnedOn = await again.prism.put(`/w/${again.id}/api/code/api`, { enabled: true });
  assert.deepEqual([turnedOn.status, turnedOn.json?.code, turnedOn.json?.message], [409, "registration_unreadable", unreadableMessage("api")], turnedOn.body);
});
