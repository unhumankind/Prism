// Non-browser helpers for workspace-view-code tests.
import assert from "node:assert/strict";
import path from "node:path";
import { alias, bareRemote, eventually, git, networkStore, place, requirementFile, server, sha16, startApp, storeCheckout, workspaceId, writeArtifact } from "./workspace-view.mjs";

export const TOTAL = "export const total = (items) => items.reduce((sum, item) => sum + item, 0);\n";
export const FEATURE = "Feature: Billing\n  Scenario: Totals\n";

// A store workspace of the repository api, whose code remote holds main and feature-x, and of web, whose code remote cannot be reached.
export async function codeWorkspace(context, options = {}) {
  const where = await place(context);
  const store = await networkStore(where);
  const code = await bareRemote(where.parent, "api-code.git", {
    files: { ".prism/workflow.md": "## Components\n- billing: packages/billing\n", "packages/billing/total.js": TOTAL, "docs/Features/billing.feature": FEATURE, ".env": "TOKEN=secret\n" },
    branches: { "feature-x": { ".prism/workflow.md": "## Components\n- billing: packages/billing\n- web: packages/web\n", "packages/web/page.js": "export const page = 1;\n" } }
  });
  alias("https://github.com/acme/api.git", code);
  alias("https://github.com/acme/web.git", path.join(where.parent, "missing.git"));
  await storeCheckout(context, where, "api", store.url);
  await storeCheckout(context, where, "web", store.url);
  const prism = await startApp(context, where, { workspaceFetchMs: 300, ...options });
  await prism.grant();
  assert.equal((await prism.post("/api/workspaces", { url: store.url })).status, 200);
  const id = workspaceId(store.identity);
  const clone = path.join(where.app, "code", `${sha16("github.com/acme/api")}.git`);
  return { where, store, code, prism, id, clone };
}

export const enable = (prism, id, repository, enabled = true) => prism.put(`/w/${id}/api/code/${repository}`, { enabled });
export const present = (clone, object) => git(clone, "cat-file", "--batch-all-objects", "--batch-check").split("\n").some((line) => line.startsWith(`${object} `));

export const NOTES = "Billing notes\n";
export const CHECKOUT_TOTAL = "// the checkout's own copy\n";
// The links sit in the requirements file's Problem paragraph, its ninth line, since the file keeps its format.
export const LINKED = requirementFile("Billing").replace("Something is missing.", "See [total](../../packages/billing/total.js), [notes](../../packages/billing/notes.txt), [page](../../packages/web/page.js), [secret](../../.env), [logo](../../assets/logo.bin), [big](../../assets/big.txt), and [none](../../none.js).");
export const LINKED_REF = "store:repositories/api/requirements/billing.md";

// A workspace added from its store URL alone, whose api scope holds a requirement linking to code files; api's code remote holds main and feature-x, its HEAD naming head.
// The api checkout holds its own copy of packages/billing/total.js and is not registered with the app until a test registers it.
export async function linkedWorkspace(context, { head = "main" } = {}) {
  const where = await place(context);
  const store = await networkStore(where);
  const code = await bareRemote(where.parent, "api-code.git", {
    files: { "packages/billing/total.js": TOTAL, "packages/billing/notes.txt": NOTES, ".env": "TOKEN=secret\n", "assets/logo.bin": "PNG\u0000\u0001\u0002", "assets/big.txt": "x".repeat(600 * 1024) },
    branches: { "feature-x": { "packages/web/page.js": "export const page = 1;\n" } }
  });
  git(code, "symbolic-ref", "HEAD", `refs/heads/${head}`);
  alias("https://github.com/acme/api.git", code);
  const apiRoot = await storeCheckout(context, where, "api", store.url, { files: { "packages/billing/total.js": CHECKOUT_TOTAL } });
  await writeArtifact(await server(context, where, apiRoot), "docs/requirements/billing.md", LINKED, { scope: "repository" });
  // Checkout servers push store writes only after the record-sync debounce, so the add waits until the remote holds the artifact.
  const pushed = () => { try { git(store.bare, "cat-file", "-e", "main:artifacts/repositories/api/requirements/billing.md"); return true; } catch { return false; } };
  await eventually(pushed, 15000, "the artifact reaching the remote");
  const prism = await startApp(context, where);
  await prism.grant();
  assert.equal((await prism.post("/api/workspaces", { url: store.url })).status, 200);
  const id = workspaceId(store.identity);
  const links = async () => {
    const read = await prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent(LINKED_REF)}`);
    assert.equal(read.status, 200, read.body);
    return Object.fromEntries(read.json.links.map(({ href, ...link }) => [href.replace("../../", ""), link]));
  };
  const open = (file) => prism.get(`/w/${id}/api/artifact?ref=${encodeURIComponent(`code:api:${file}`)}`);
  return { where, code, prism, id, apiRoot, links, open };
}

export const available = (file) => ({ line: 9, target: `code:api:${file}`, resolved: true });
export const unavailable = (file) => ({ line: 9, target: `code:api:${file}`, resolved: null, reason: "code_not_available" });
