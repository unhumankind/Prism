import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { git, isolateGit, pushToRemote, sha16, alias, eventually } from "./fixtures/workspace-view.mjs";
import { API_CONFIG, WEB_MARKDOWN, settingsWorkspace } from "./fixtures/workspace-settings.mjs";

// Requirements: docs/requirements/project-settings.md §20, §21, §23, §27; docs/requirements/review-app-actions.md §19.
// Contract: docs/plans/workspace-management/project-settings-screen/slice.md clauses 14 to 22 and 28; each test names the clauses it checks at the start of its title.
// The review app reads a workspace's settings from the store and from Prism's own clones, and checks and saves them through two actions of one target.

await isolateGit();

const revision = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const NOTICE = "Running sessions keep the settings they started with. Sessions started after this change use it.";
/** A request without the page's write session, as a page that holds none sends it. */
const bare = async (url, init = {}) => {
  const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* Not JSON. */ }
  return { status: response.status, text, json };
};
const settingOf = (entry, key) => entry.settings.find((setting) => setting.key === key);

test("clauses 14 to 17: the read answers the workspace, the store's settings, and each repository from its clone, without a write session and without a folder", async (context) => {
  const { where, store, prism, id } = await settingsWorkspace(context);
  const answer = await bare(`${prism.viewer}/w/${id}/api/project-settings`);
  assert.equal(answer.status, 200, answer.text);
  const body = answer.json;
  assert.deepEqual(Object.keys(body).sort(), ["project", "repositories", "sessions", "workspace"]);
  assert.deepEqual(Object.keys(body.workspace).sort(), ["address", "name", "revision"]);
  assert.equal(body.workspace.address, store.url);
  assert.ok(body.workspace.revision === "none" || /^sha256:[0-9a-f]{64}$/.test(body.workspace.revision), body.workspace.revision);
  assert.match(body.project.revision, /^sha256:[0-9a-f]{64}$|^none$/);
  for (const setting of body.project.settings) assert.equal(typeof setting.description, "string", `${setting.key} carries a description`);
  assert.ok(body.project.settings.some((setting) => setting.key === "project.tracker.kind"), "the store's project-wide settings are listed");
  assert.deepEqual(body.repositories.map((entry) => entry.name), ["api", "web"], "in name order");
  const [api, web] = body.repositories;
  for (const entry of body.repositories) {
    assert.deepEqual(Object.keys(entry).sort(), ["address", "conversion", "defaultBranch", "format", "languages", "message", "name", "notes", "revision", "settings", "state"]);
    assert.deepEqual([entry.state, entry.defaultBranch], ["on", "main"], entry.name);
    assert.equal(entry.address, `https://github.com/acme/${entry.name}.git`);
    assert.deepEqual(entry.settings.map((setting) => setting.key), ["verification", "components"]);
    for (const setting of entry.settings) assert.deepEqual(Object.keys(setting).sort(), ["description", "key", "label", "value"], `${entry.name} ${setting.key}`);
  }
  assert.deepEqual([api.format, api.revision], ["yaml", revision(API_CONFIG)]);
  assert.match(settingOf(api, "verification").value, /Run the exporter against the fixtures\./);
  assert.deepEqual(settingOf(api, "components").value.map((component) => Object.keys(component).sort()), [["folder", "name", "testCommand"], ["folder", "name", "testCommand"]], "components carry no dependencies");
  assert.deepEqual(settingOf(api, "components").value.map((component) => [component.name, component.folder]), [["server", "packages/server"], ["signing", "packages/signing"]]);
  assert.deepEqual([web.format, web.revision], ["markdown", revision(WEB_MARKDOWN)]);
  assert.match(settingOf(web, "verification").value, /Open the export page/);
  assert.ok(web.conversion, "a Markdown configuration offers its conversion");
  for (const folder of [where.parent, where.app]) assert.equal(answer.text.includes(folder), false, `the answer names no folder of this machine: ${folder}`);
});

test("clause 17: a registered repository whose clone failed is listed with its message and nothing read from it", async (context) => {
  const { where, store, prism, id, repository } = await settingsWorkspace(context);
  alias("https://github.com/acme/gone.git", path.join(where.parent, "gone-missing.git"));
  const registration = JSON.parse(git(store.bare, "show", "main:repositories/api.json"));
  const gone = JSON.parse(JSON.stringify({ ...registration, name: "gone" }).replaceAll("acme/api", "acme/gone"));
  await pushToRemote(where, store.bare, { "repositories/gone.json": `${JSON.stringify(gone, null, 2)}\n` }, "register gone");
  const entry = await eventually(async () => {
    const listed = await repository("gone");
    return listed?.state === "unreachable" ? listed : null;
  }, 30000, "gone listed as unreachable");
  assert.equal(typeof entry.message, "string");
  assert.equal(entry.address, "https://github.com/acme/gone.git");
  for (const field of ["defaultBranch", "format", "revision", "settings", "languages", "notes", "conversion"]) assert.equal(entry[field], null, field);
  const answer = await prism.get(`/w/${id}/api/project-settings`);
  assert.deepEqual(answer.json.repositories.map((item) => item.name), ["api", "gone", "web"], "in name order");
});

test("clause 18: languages come from the clone's tree, most files first, without fetching a file's contents", async (context) => {
  const { where, remotes, repository } = await settingsWorkspace(context, { repositories: [
    { name: "api", files: { ".prism/workflow.yaml": API_CONFIG, "a.ts": "1\n", "b.tsx": "1\n", "c.mts": "1\n", "d.sql": "1\n", "e.py": "1\n", "f.py": "1\n", "g.go": "1\n", "h.rs": "1\n", "i.sh": "1\n", "README.md": "readme\n", "Makefile": "all:\n" } },
    { name: "web", files: { ".prism/workflow.md": WEB_MARKDOWN, "src/page.js": "export const page = 1;\n" } }
  ] });
  assert.deepEqual((await repository("api")).languages, ["TypeScript", "Python", "Go", "Rust", "Shell"], "at most five, most files first and then by name");
  assert.deepEqual((await repository("web")).languages, ["JavaScript"]);
  const clone = path.join(where.app, "code", `${sha16("github.com/acme/api")}.git`);
  const blob = git(remotes.api, "rev-parse", "main:e.py");
  const missing = git(clone, "rev-list", "--objects", "--missing=print", "main").split("\n").filter((line) => line.startsWith("?")).map((line) => line.slice(1));
  assert.ok(missing.includes(blob), "the clone never fetched a source file's contents");
});

test("clause 19: the workspace target offers check and save, needing a write session, and the checkout actions are gone", async (context) => {
  const { prism, id, list } = await settingsWorkspace(context);
  const actions = (await list()).filter((action) => action.id.startsWith("settings."));
  const ids = actions.map((action) => action.id).sort();
  assert.deepEqual(ids, ["settings.check", "settings.save"]);
  for (const action of actions) {
    assert.equal(action.revision, "workspace", action.id);
    assert.deepEqual(action.fields.map((field) => field.name), ["changes"], action.id);
  }
  const project = await list("settings:project");
  for (const gone of ["settings.write", "settings.convert", "settings.commit", "settings.push"]) assert.equal(project.some((action) => action.id === gone), false, `${gone} is no longer offered`);
  const checkout = await prism.get(`/w/${id}/api/actions?target=${encodeURIComponent("settings:checkout/0123456789abcdef")}`);
  assert.ok(checkout.status === 404 || (checkout.status === 200 && checkout.json.actions.length === 0), `no checkout target: ${checkout.body}`);
  const unsessioned = await bare(`${prism.viewer}/w/${id}/api/actions/apply`, { method: "POST", body: JSON.stringify({ action: "settings.check", target: "settings:workspace", input: { changes: "{}" }, revision: "workspace" }) });
  assert.equal(unsessioned.status, 403, unsessioned.text);
});

test("clause 20: a change of another form is refused as an invalid request", async (context) => {
  const { check, apply, settings } = await settingsWorkspace(context);
  const current = await settings();
  const api = current.repositories.find((entry) => entry.name === "api");
  const malformed = [
    { project: { revision: current.project.revision, settings: { "project.unknown": "x" } } },
    { project: { revision: current.project.revision, settings: { verification: "a code-bound key in the project" } } },
    { repositories: [{ name: "nope", revision: "none", settings: {} }] },
    { repositories: [{ name: "api", revision: api.revision, settings: { "stack.languages": ["Go"] } }] },
    { repositories: [{ name: "api", revision: api.revision, settings: {}, push: "sideways" }] },
    { workspaceName: "no revision" },
    { elsewhere: true }
  ];
  for (const changes of malformed) {
    const answer = await check(changes);
    assert.deepEqual([answer.status, answer.json?.code], [400, "invalid_request"], `${JSON.stringify(changes)}: ${answer.body}`);
  }
  const notJson = await apply("settings.check", { changes: "{not json" });
  assert.deepEqual([notJson.status, notJson.json?.code], [400, "invalid_request"], notJson.body);
  const long = await apply("settings.check", { changes: JSON.stringify({ project: { revision: current.project.revision, settings: { "project.commits.notes": "x".repeat(200001) } } }) });
  assert.deepEqual([long.status, long.json?.code], [400, "invalid_request"], "a text over 200,000 characters is refused");
});

test("clause 21: check answers its problems or none and writes nothing, and one bad value refuses the whole save", async (context) => {
  const { store, check, save, settings, remoteFile } = await settingsWorkspace(context);
  const current = await settings();
  const api = current.repositories.find((entry) => entry.name === "api");
  const storeHead = git(store.bare, "rev-parse", "main");
  const good = await check({ project: { revision: current.project.revision, settings: { "project.tracker.kind": "github", "project.tracker.address": "https://github.com/acme/exports/issues" } }, repositories: [{ name: "api", revision: api.revision, settings: { verification: "Run it twice." } }] }, { confirmed: false });
  assert.equal(good.status, 200, good.body);
  assert.deepEqual(good.json.problems, []);
  const address = await check({ project: { revision: current.project.revision, settings: { "project.tracker.kind": "github", "project.tracker.address": "https://github.com/acme" } } });
  assert.deepEqual([address.status, address.json?.code], [409, "setting_invalid"], address.body);
  assert.deepEqual([address.json.repository, address.json.key, address.json.rule], [null, "project.tracker.address", "tracker_address"]);
  assert.equal(typeof address.json.message, "string");
  const component = await check({ repositories: [{ name: "api", revision: api.revision, settings: { components: [{ name: "server", folder: "packages/server", testCommand: null }, { name: "ledger", folder: "packages/server/", testCommand: null }] } }] });
  assert.deepEqual([component.status, component.json?.code], [409, "setting_invalid"], component.body);
  assert.deepEqual([component.json.repository, component.json.key, component.json.rule], ["api", "components", "component_overlap"]);
  const mixed = await save({ project: { revision: current.project.revision, settings: { "project.product.name": "Exports" } }, repositories: [{ name: "api", revision: api.revision, settings: { components: [{ name: "Bad Name", folder: "x", testCommand: null }] } }] });
  assert.deepEqual([mixed.status, mixed.json?.code], [409, "setting_invalid"], mixed.body);
  assert.equal(git(store.bare, "rev-parse", "main"), storeHead, "neither check nor a refused save writes the store");
  assert.equal(remoteFile("api"), API_CONFIG.replace(/\n$/, ""), "nor the repository");
  assert.notEqual(settingOf((await settings()).project, "project.product.name").value, "Exports");
});

test("clauses 22, 28: project-wide settings and the name save without confirmation, a stale part is refused alone, and a repository asks first", async (context) => {
  const { save, settings, remoteFile } = await settingsWorkspace(context);
  const before = await settings();
  const saved = await save({ workspaceName: { revision: before.workspace.revision, value: "Exports" }, project: { revision: before.project.revision, settings: { "project.tracker.labels": ["type:bug", "area:exports"] } } }, { confirmed: false });
  assert.equal(saved.status, 200, saved.body);
  assert.deepEqual([saved.json.save.workspaceName, saved.json.save.project, saved.json.save.repositories], ["saved", "saved", []]);
  assert.equal(saved.json.save.takesEffect, NOTICE);
  const after = await settings();
  assert.equal(after.workspace.name, "Exports");
  assert.deepEqual(settingOf(after.project, "project.tracker.labels").value, ["type:bug", "area:exports"]);
  const stale = await save({ workspaceName: { revision: before.workspace.revision, value: "Imports" }, project: { revision: after.project.revision, settings: { "project.product.name": "Exports" } } });
  assert.equal(stale.status, 200, stale.body);
  assert.deepEqual([stale.json.save.workspaceName, stale.json.save.project], ["stale_revision", "saved"], "the stale name is refused alone");
  assert.equal((await settings()).workspace.name, "Exports");
  const api = after.repositories.find((entry) => entry.name === "api");
  const repositoryChange = { repositories: [{ name: "api", revision: api.revision, settings: { verification: "Run it twice.\n" } }] };
  const unconfirmed = await save(repositoryChange, { confirmed: false });
  assert.deepEqual([unconfirmed.status, unconfirmed.json?.code, unconfirmed.json?.message], [409, "confirmation_required", "Prism commits and pushes the settings of api to main with this computer's Git credentials."]);
  assert.equal(remoteFile("api"), API_CONFIG.replace(/\n$/, ""), "nothing is pushed before the person confirms");
  const confirmed = await save(repositoryChange);
  assert.equal(confirmed.status, 200, confirmed.body);
  assert.ok(confirmed.json.applied, "the answer is the review app's action result");
  const [entry] = confirmed.json.save.repositories;
  assert.deepEqual(Object.keys(entry).sort(), ["branch", "commit", "current", "link", "name", "outcome", "reason"]);
  assert.deepEqual([entry.name, entry.outcome, entry.branch, entry.link, entry.reason, entry.current], ["api", "saved", null, null, null, null]);
  assert.deepEqual([confirmed.json.save.workspaceName, confirmed.json.save.project], ["unchanged", "unchanged"]);
});
