import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import test from "node:test";
import { git, isolateGit, networkStore, ok, place, startApp, storeCheckout, workspaceId } from "./fixtures/workspace-view.mjs";
import { combined, STORED, storeOnly } from "./fixtures/workspace-view-artifacts.mjs";

// Contract clauses 34-40 of the workspace-view design: the app shows every scope's artifacts together, by store location, with a filter and resolved links.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));


test("clause 34: a workspace lists every scope's artifacts by store location, each with its scope", async (context) => {
  const { prism, id } = await combined(context);
  const index = (await prism.get(`/w/${id}/api/index`)).json;
  assert.deepEqual(index.artifacts.filter((ref) => ref.startsWith("store:")).sort(), STORED);
  assert.deepEqual(index.artifacts.filter((ref) => /^docs\/(requirements|plans|ADRs)\//.test(ref)), [], "no store artifact is listed by a checkout path");
  assert.equal(index.artifactScopes["store:repositories/web/plans/reports/slice.md"], "web");
  assert.equal(index.artifactScopes["store:repositories/api/components/billing/requirements/totals.md"], "api/billing");
  assert.deepEqual(index.scopes, [
    { kind: "workspace", label: "workspace", repository: null, component: null, artifacts: 1 },
    { kind: "repository", label: "api", repository: "api", component: null, artifacts: 3 },
    { kind: "component", label: "api/billing", repository: "api", component: "billing", artifacts: 1 },
    { kind: "repository", label: "web", repository: "web", component: null, artifacts: 1 }
  ]);
});

test("clause 35: a scope filter narrows the artifacts and keeps the workspace", async (context) => {
  const { prism, id } = await combined(context);
  const index = (await prism.get(`/w/${id}/api/index?scopes=web,workspace,mobile`)).json;
  assert.deepEqual(index.artifacts.filter((ref) => ref.startsWith("store:")).sort(), ["store:repositories/web/plans/reports/slice.md", "store:requirements/shared.md"]);
  assert.deepEqual(index.scopeFilter, ["web", "workspace"]);
  assert.deepEqual(index.unknownScopes, ["mobile"]);
  assert.equal(index.workspace.id, id);
});

test("clause 36: an artifact is read by its store identity, also in a workspace with no registered checkout", async (context) => {
  const { prism, id } = await storeOnly(context);
  const read = await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("store:repositories/web/plans/reports/slice.md")}`);
  assert.equal(read.status, 200, read.body);
  assert.equal(read.json.ref, "store:repositories/web/plans/reports/slice.md");
  assert.equal(read.json.location, "repositories/web/plans/reports/slice.md");
  assert.equal(read.json.scope.label, "web");
  assert.equal(read.json.content, "# Web reports\n");
  assert.equal((await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("store:requirements/none.md")}`)).status, 404);
});

test("clause 37: relative links resolve against the store location, then through checkout paths, and unresolved ones are counted", async (context) => {
  const { prism, id } = await combined(context);
  const read = (await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("store:repositories/api/requirements/billing.md")}`)).json;
  assert.deepEqual(read.links, [
    { line: 9, href: "../plans/reports/slice.md", target: "store:repositories/api/plans/reports/slice.md", resolved: true },
    { line: 9, href: "../ADRs/ledger.md", target: "store:repositories/api/adrs/ledger.md", resolved: true },
    { line: 9, href: "shared.md", target: "store:requirements/shared.md", resolved: true },
    { line: 9, href: "missing.md", target: null, resolved: false },
    { line: 9, href: "../../src/app.js", target: "code:api:src/app.js", resolved: true },
    { line: 9, href: "../../src/gone.js", target: null, resolved: false }
  ]);
  assert.equal(read.unresolvedLinks, 2);
});

test("clause 37: a link to a code file opens it from a registered checkout of the artifact's repository", async (context) => {
  const { prism, id } = await combined(context);
  const file = await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("code:api:src/app.js")}`);
  assert.equal(file.status, 200, file.body);
  assert.equal(file.json.ref, "code:api:src/app.js");
  assert.equal(file.json.repository, "api");
  assert.equal(file.json.content, "export const app = 1;\n");
  assert.equal((await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("code:api:src/gone.js")}`)).status, 404);
  assert.equal((await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("code:web:src/app.js")}`)).status, 404, "no registered checkout of web holds it");
});

test("clause 37: without a checkout of the artifact's repository, a link to a code file is not available on this machine and is not counted", async (context) => {
  const { prism, id } = await storeOnly(context);
  const read = (await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent("store:repositories/api/requirements/billing.md")}`)).json;
  assert.deepEqual(read.links.filter((link) => link.href.startsWith("../../src/")), [
    { line: 9, href: "../../src/app.js", target: "code:api:src/app.js", resolved: null, reason: "code_not_available" },
    { line: 9, href: "../../src/gone.js", target: "code:api:src/gone.js", resolved: null, reason: "code_not_available" }
  ]);
  assert.deepEqual(read.links.find((link) => link.href === "missing.md"), { line: 9, href: "missing.md", target: null, resolved: false });
  assert.equal(read.unresolvedLinks, 1);
});


test("clause 39: a store without artifacts says that the repositories keep them in their checkouts", async (context) => {
  const where = await place(context);
  const store = await networkStore(where);
  const root = await storeCheckout(context, where, "api", store.url);
  const prism = await startApp(context, where);
  await prism.register(root);
  const index = (await prism.get(`/w/${workspaceId(store.identity)}/api/index`)).json;
  assert.equal(index.notes.length, 1);
  assert.match(index.notes[0].message ?? index.notes[0], /api/);
  assert.match(index.notes[0].message ?? index.notes[0], /checkouts/);
});

test("clause 40: a note on a store artifact from the workspace page targets its scope label and location", async (context) => {
  const { api, prism, id } = await combined(context);
  git(process.cwd(), "config", "--global", "user.name", "Ada Reviewer");
  git(process.cwd(), "config", "--global", "user.email", "ada@example.invalid");
  context.after(() => { git(process.cwd(), "config", "--global", "--unset", "user.name"); git(process.cwd(), "config", "--global", "--unset", "user.email"); });
  await prism.grant();
  const target = "artifact:api:requirements/billing.md";
  const listed = await prism.get(`/w/${id}/api/actions?target=${encodeURIComponent(target)}`);
  assert.equal(listed.status, 200, listed.body);
  const action = listed.json.actions.find((item) => item.id === "note.write");
  const applied = await prism.post(`/w/${id}/api/actions/apply`, { action: "note.write", target, input: { block: "0", text: "Looks right", mentions: "[]" }, revision: action.revision });
  assert.equal(applied.status, 200, applied.body);
  const read = ok(await api.call("get_artifact", { path: "docs/requirements/billing.md", scope: "repository" }));
  assert.deepEqual(read.notes.map((note) => [note.text, note.author.name, note.block.index]), [["Looks right", "Ada Reviewer", 0]]);
});
