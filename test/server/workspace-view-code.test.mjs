import assert from "node:assert/strict";
import http from "node:http";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { artifactConfig, blobOf, commitFiles, eventually, exists, git, isolateGit, networkStore, ok, place, server, sha16, startApp, workspaceId } from "./fixtures/workspace-view.mjs";
import { repository } from "./fixtures/repository-checkouts.mjs";
import { available, CHECKOUT_TOTAL, codeWorkspace, enable, FEATURE, linkedWorkspace, NOTES, present, TOTAL, unavailable } from "./fixtures/workspace-view-code.mjs";

// Contract clauses 41-50 of the workspace-view design: code-repository content of every pushed branch, from blobless clones Prism keeps, and store artifact links to code files resolved from them.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));


test("clause 41: turning code content on keeps a bare blobless clone with every branch of the repository's remote", async (context) => {
  const { code, prism, id, clone } = await codeWorkspace(context);
  const enabled = await enable(prism, id, "api");
  assert.equal(enabled.status, 200, enabled.body);
  assert.equal(enabled.json.repository, "api");
  assert.equal(enabled.json.code.state, "on");
  assert.deepEqual(enabled.json.code.branches, [{ name: "feature-x", commit: git(code, "rev-parse", "feature-x") }, { name: "main", commit: git(code, "rev-parse", "main") }]);
  assert.equal(git(clone, "rev-parse", "--is-bare-repository"), "true");
  assert.equal(git(clone, "config", "--get", "remote.origin.partialclonefilter"), "blob:none");
  assert.equal((await enable(prism, id, "mobile")).status, 404);
});

test("clause 41: a malformed escape in the repository name is refused by the origin and write-session checks first, then answers a plain 400", async (context) => {
  const { prism, id } = await codeWorkspace(context);
  const route = `/w/${id}/api/code/%E0%A4%A`;
  const foreign = await prism.put(route, { enabled: true }, { Origin: "http://evil.example" });
  assert.deepEqual([foreign.status, foreign.json?.code], [403, "origin_refused"], foreign.body);
  const anonymous = await prism.put(route, { enabled: true }, { "X-Prism-Write": "" });
  assert.deepEqual([anonymous.status, anonymous.json?.code], [403, "write_forbidden"], anonymous.body);
  const malformed = await prism.put(route, { enabled: true });
  assert.deepEqual([malformed.status, malformed.json?.code], [400, "invalid_request"], malformed.body);
});

test("clause 41: a repository whose registration lists no remote cannot take code content", async (context) => {
  const where = await place(context);
  const store = await networkStore(where);
  const root = await repository(where.parent, "local", { remote: null });
  await commitFiles(root, { ".prism/workflow.md": artifactConfig({ store: store.url, repository: "local", sync: "on" }) }, "configure Prism");
  ok(await (await server(context, where, root)).call("get_roadmap", {}));
  const prism = await startApp(context, where);
  await prism.grant();
  await prism.register(root);
  const refused = await enable(prism, workspaceId(store.identity), "local");
  assert.equal(refused.status, 409, refused.body);
  assert.equal(refused.json.code, "no_remote");
});

test("clause 42 and settings clauses 1, 5, and 6: Prism clones every registered repository without a request, refuses to turn code content off, and keeps the clone across a restart", async (context) => {
  const { where, prism, id, clone } = await codeWorkspace(context);
  const state = async (app) => (await app.get(`/w/${id}/api/index`)).json?.repositories?.find((entry) => entry.name === "api")?.code?.state;
  assert.equal(await eventually(async () => (await state(prism)) === "on", 20000, "api cloned without any request"), true);
  assert.equal(await exists(clone), true);
  const disabled = await enable(prism, id, "api", false);
  assert.deepEqual([disabled.status, disabled.json?.code], [409, "code_always_on"], disabled.body);
  assert.equal(await exists(clone), true, "the clone stays");
  assert.equal(await exists(path.join(where.app, "code-content.json")), false, "no saved choice of code content");
  await prism.app.close();
  const again = await startApp(context, where);
  assert.equal(await eventually(async () => (await state(again)) === "on", 20000, "api still cloned after the restart"), true);
  assert.equal(await exists(path.join(where.app, "code-content.json")), false);
});

test("clauses 43 and 49: each workspace fetch brings new branches and drops removed ones with their declarations", async (context) => {
  const { where, code, prism, id } = await codeWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  const work = path.join(where.parent, "api-work");
  git(where.parent, "clone", "-q", code, work);
  git(work, "checkout", "-q", "-b", "feature-y", "origin/main");
  await commitFiles(work, { "packages/billing/tax.js": "export const tax = 0;\n" }, "tax");
  git(work, "push", "-q", "origin", "feature-y");
  git(work, "push", "-q", "origin", "--delete", "feature-x");
  const stream = http.get(`${prism.viewer}/w/${id}/api/events`);
  context.after(() => stream.destroy());
  const tree = async (folder) => (await prism.get(`/w/${id}/api/code/tree?repository=api&folder=${encodeURIComponent(folder)}`)).json;
  await eventually(async () => (await tree("packages/billing")).entries.some((entry) => entry.path === "packages/billing/tax.js"), 10000, "the new branch's file");
  assert.equal((await tree("packages")).entries.some((entry) => entry.path === "packages/web"), false, "the removed branch's folder is gone");
  const components = (await prism.get(`/w/${id}/api/code/components?repository=api`)).json;
  assert.deepEqual(components.components.map((entry) => entry.identity), ["api/billing"]);
});

test("clauses 44 and 45: a repository whose code cannot be fetched is named, while the workspace still shows its store", async (context) => {
  const { where, prism, id } = await codeWorkspace(context);
  const failed = await enable(prism, id, "web");
  assert.equal(failed.status, 200, failed.body);
  assert.equal(failed.json.code.state, "unreachable");
  assert.equal(typeof failed.json.code.message, "string");
  assert.equal(await exists(path.join(where.app, "code", `${sha16("github.com/acme/web")}.git`)), false);
  assert.equal((await enable(prism, id, "api")).status, 200);
  const index = await prism.get(`/w/${id}/api/index`);
  assert.equal(index.status, 200);
  assert.deepEqual(index.json.repositories.map((entry) => [entry.name, entry.code.state]), [["api", "on"], ["web", "unreachable"]]);
});

test("clause 44: a repository whose fetch fails after a clone keeps showing the branches and files it fetched last", async (context) => {
  const { code, prism, id } = await codeWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  // A blobless clone holds the contents of the files someone opened, so a file opened before the fetch failed still reads.
  const route = `/w/${id}/api/code/file?repository=api&branch=main&path=packages/billing/total.js`;
  assert.equal((await prism.get(route)).status, 200);
  await rename(code, `${code}.gone`);
  const repositories = async () => (await prism.get(`/w/${id}/api/index`)).json.repositories;
  const stream = http.get(`${prism.viewer}/w/${id}/api/events`);
  context.after(() => stream.destroy());
  const failed = await eventually(async () => (await repositories()).find((entry) => entry.name === "api" && entry.code.state === "unreachable"), 10000, "the failed fetch");
  assert.match(failed.code.message, /shows what it fetched last/);
  assert.equal(typeof failed.code.fetchedAt, "string");
  assert.deepEqual(failed.code.branches.map((branch) => branch.name), ["feature-x", "main"]);
  const file = await prism.get(route);
  assert.equal(file.status, 200, file.body);
  assert.equal(file.json.content, TOTAL);
});

test("clause 46: a folder lists each entry of every branch with the branches and blobs that hold it", async (context) => {
  const { prism, id } = await codeWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  const packages = (await prism.get(`/w/${id}/api/code/tree?repository=api&folder=packages`)).json;
  assert.deepEqual(packages, { repository: "api", folder: "packages", entries: [
    { path: "packages/billing", type: "folder", branches: [{ branch: "feature-x", blob: null }, { branch: "main", blob: null }] },
    { path: "packages/web", type: "folder", branches: [{ branch: "feature-x", blob: null }] }
  ] });
  const billing = (await prism.get(`/w/${id}/api/code/tree?repository=api&folder=packages/billing`)).json;
  assert.deepEqual(billing.entries, [{ path: "packages/billing/total.js", type: "file", branches: [{ branch: "feature-x", blob: blobOf(TOTAL) }, { branch: "main", blob: blobOf(TOTAL) }] }]);
});

test("clause 47: a file's contents are fetched only when someone opens it, and secrets and missing paths answer 404", async (context) => {
  const { code, prism, id, clone } = await codeWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  assert.equal(present(clone, blobOf(FEATURE)), false, "nobody opened the feature file yet");
  const read = await prism.get(`/w/${id}/api/code/file?repository=api&branch=main&path=${encodeURIComponent("docs/Features/billing.feature")}`);
  assert.equal(read.status, 200, read.body);
  assert.deepEqual(read.json, { repository: "api", branch: "main", commit: git(code, "rev-parse", "main"), path: "docs/Features/billing.feature", blob: blobOf(FEATURE), bytes: Buffer.byteLength(FEATURE), content: FEATURE });
  assert.equal(present(clone, blobOf(FEATURE)), true);
  assert.equal(present(clone, blobOf(TOTAL)), false, "an unopened file stays unfetched");
  const byCommit = await prism.get(`/w/${id}/api/code/file?repository=api&commit=${git(code, "rev-parse", "main")}&path=${encodeURIComponent("packages/billing/total.js")}`);
  assert.equal(byCommit.json.branch, null);
  assert.equal(byCommit.json.content, TOTAL);
  assert.equal((await prism.get(`/w/${id}/api/code/file?repository=api&branch=main&path=.env`)).status, 404);
  assert.equal((await prism.get(`/w/${id}/api/code/file?repository=api&branch=main&path=none.js`)).status, 404);
});

test("clause 48: component declarations come from every branch, each with the branches that declare it", async (context) => {
  const { where, code, prism, id } = await codeWorkspace(context);
  const work = path.join(where.parent, "api-broken");
  git(where.parent, "clone", "-q", code, work);
  git(work, "checkout", "-q", "-b", "broken", "origin/main");
  await commitFiles(work, { ".prism/workflow.md": "## Components\n- billing: packages/billing\n- totals: packages/billing\n" }, "overlap");
  git(work, "push", "-q", "origin", "broken");
  assert.equal((await enable(prism, id, "api")).status, 200);
  const components = (await prism.get(`/w/${id}/api/code/components?repository=api`)).json;
  assert.deepEqual(components.components, [
    { identity: "api/billing", folder: "packages/billing", branches: ["feature-x", "main"] },
    { identity: "api/web", folder: "packages/web", branches: ["feature-x"] }
  ]);
  assert.deepEqual(components.problems.map((problem) => problem.branch), ["broken"]);
  assert.equal(typeof components.problems[0].message, "string");
});

test("clause 50: no code answer names a Git host's URL", async (context) => {
  const { prism, id } = await codeWorkspace(context);
  const answers = [await enable(prism, id, "api")];
  answers.push(await prism.get(`/w/${id}/api/code/tree?repository=api&folder=`));
  answers.push(await prism.get(`/w/${id}/api/code/file?repository=api&branch=main&path=${encodeURIComponent("packages/billing/total.js")}`));
  answers.push(await prism.get(`/w/${id}/api/code/components?repository=api`));
  for (const answer of answers) {
    assert.equal(answer.status, 200, answer.body);
    assert.doesNotMatch(answer.body, /https?:\/\/|github\.com/);
  }
});

test("clause 50 and settings clauses 1, 5, and 7: with no checkout, a link to a code file resolves from the clone's default branch, and turning code content off keeps it", async (context) => {
  const { code, prism, id, links, open } = await linkedWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  const on = await links();
  assert.deepEqual(on["packages/billing/total.js"], available("packages/billing/total.js"));
  assert.deepEqual(on["packages/billing/notes.txt"], available("packages/billing/notes.txt"));
  assert.deepEqual(on["packages/web/page.js"], unavailable("packages/web/page.js"), "only feature-x holds it, not the default branch");
  assert.deepEqual(on["none.js"], unavailable("none.js"));
  assert.deepEqual(on[".env"], unavailable(".env"), "a secret by its path never resolves from the clone");
  assert.deepEqual(on["assets/logo.bin"], available("assets/logo.bin"), "a binary file is told apart only on open");
  assert.deepEqual(on["assets/big.txt"], available("assets/big.txt"), "a large file is told apart only on open");
  const file = await open("packages/billing/total.js");
  assert.equal(file.status, 200, file.body);
  assert.deepEqual(file.json, { ref: "code:api:packages/billing/total.js", repository: "api", branch: "main", commit: git(code, "rev-parse", "main"), path: "packages/billing/total.js", blob: blobOf(TOTAL), bytes: Buffer.byteLength(TOTAL), content: TOTAL });
  assert.equal((await open("packages/web/page.js")).status, 404);
  assert.equal((await open("none.js")).status, 404);
  const disabled = await enable(prism, id, "api", false);
  assert.deepEqual([disabled.status, disabled.json?.code], [409, "code_always_on"], disabled.body);
  assert.deepEqual((await links())["packages/billing/total.js"], available("packages/billing/total.js"), "the clone stays");
  const kept = await open("packages/billing/total.js");
  assert.equal(kept.status, 200, kept.body);
  assert.equal(kept.json.content, TOTAL, "the file still opens from the clone");
});

test("clause 50: a file opened through a link from the clone keeps clause 47's secret, binary, and size checks", async (context) => {
  const { prism, id, open } = await linkedWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  for (const file of [".env", "assets/logo.bin", "assets/big.txt"]) assert.equal((await open(file)).status, 404, file);
  assert.equal((await open("packages/billing/notes.txt")).json.content, NOTES);
});

test("clause 50: the default branch is the one the remote's HEAD names", async (context) => {
  const { code, prism, id, links, open } = await linkedWorkspace(context, { head: "feature-x" });
  assert.equal((await enable(prism, id, "api")).status, 200);
  assert.deepEqual((await links())["packages/web/page.js"], available("packages/web/page.js"));
  const file = await open("packages/web/page.js");
  assert.equal(file.status, 200, file.body);
  assert.equal(file.json.branch, "feature-x");
  assert.equal(file.json.commit, git(code, "rev-parse", "feature-x"));
});

test("clause 50: a registered checkout that lists the path still answers the link, and the clone answers the paths it does not list", async (context) => {
  const { prism, id, apiRoot, links, open } = await linkedWorkspace(context);
  assert.equal((await enable(prism, id, "api")).status, 200);
  await prism.register(apiRoot);
  const listed = await links();
  assert.deepEqual(listed["packages/billing/total.js"], available("packages/billing/total.js"));
  assert.deepEqual(listed["packages/billing/notes.txt"], available("packages/billing/notes.txt"));
  assert.deepEqual(listed["packages/web/page.js"], { line: 9, target: null, resolved: false }, "with a checkout registered, a path neither it nor the default branch holds names nothing");
  assert.deepEqual(listed[".env"], { line: 9, target: null, resolved: false }, "with a checkout registered, a secret names nothing");
  const total = await open("packages/billing/total.js");
  assert.equal(total.status, 200, total.body);
  assert.equal(total.json.content, CHECKOUT_TOTAL, "the checkout wins over the clone");
  const notes = await open("packages/billing/notes.txt");
  assert.equal(notes.json.branch, "main");
  assert.equal(notes.json.content, NOTES);
});

