// Non-browser helpers for workspace-view-artifacts tests.
import assert from "node:assert/strict";
import { adrFile, eventually, git, networkStore, place, requirementFile, server, startApp, storeCheckout, workspaceId, writeArtifact } from "./workspace-view.mjs";

// The links sit in the requirements file's Problem paragraph, its ninth line, since the file keeps its format.
export const BILLING = requirementFile("Billing").replace("Something is missing.", "See [the plan](../plans/reports/slice.md), [the ledger](../ADRs/ledger.md), [shared](shared.md), [gone](missing.md), [the app](../../src/app.js), [old code](../../src/gone.js), and [the site](https://example.com/x.md).");

export const STORED = [
  "store:repositories/api/adrs/ledger.md",
  "store:repositories/api/components/billing/requirements/totals.md",
  "store:repositories/api/plans/reports/slice.md",
  "store:repositories/api/requirements/billing.md",
  "store:repositories/web/plans/reports/slice.md",
  "store:requirements/shared.md"
];

// One store with artifacts in the workspace scope, two repository scopes, and a component scope; the api checkout holds src/app.js, and the app has it registered.
export async function combined(context, { register = true } = {}) {
  const where = await place(context);
  const store = await networkStore(where);
  const apiRoot = await storeCheckout(context, where, "api", store.url, { components: ["- billing: packages/billing"], files: { "src/app.js": "export const app = 1;\n" } });
  const webRoot = await storeCheckout(context, where, "web", store.url);
  const api = await server(context, where, apiRoot);
  const web = await server(context, where, webRoot);
  await writeArtifact(api, "docs/requirements/shared.md", requirementFile("Shared"));
  await writeArtifact(api, "docs/requirements/billing.md", BILLING, { scope: "repository" });
  await writeArtifact(api, "docs/plans/reports/slice.md", "# API reports\n", { scope: "repository" });
  await writeArtifact(api, "docs/ADRs/ledger.md", adrFile("Ledger"), { scope: "repository" });
  await writeArtifact(api, "docs/requirements/totals.md", requirementFile("Totals"), { scope: "component", component: "billing" });
  await writeArtifact(web, "docs/plans/reports/slice.md", "# Web reports\n", { scope: "repository" });
  const prism = await startApp(context, where);
  if (register) await prism.register(apiRoot);
  return { where, store, api, web, apiRoot, prism, id: workspaceId(store.identity) };
}

// A second app that adds the same store from its URL alone, so the workspace has no registered checkout.
export async function storeOnly(context) {
  const { store, where, id } = await combined(context, { register: false });
  // Checkout servers push store writes only after the record-sync debounce, so the add waits until the remote holds the artifacts it reads.
  const pushed = () => { try { for (const file of ["repositories/web/plans/reports/slice.md", "repositories/api/requirements/billing.md"]) git(store.bare, "cat-file", "-e", `main:artifacts/${file}`); return true; } catch { return false; } };
  await eventually(pushed, 15000, "the artifacts reaching the remote");
  const prism = await startApp(context, { ...where, app: `${where.app}-b` });
  await prism.grant();
  assert.equal((await prism.post("/api/workspaces", { url: store.url })).status, 200);
  return { prism, id };
}
