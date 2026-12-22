import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const privateData = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-listing-data-")));
process.env.PLUGIN_DATA = privateData;
delete process.env.CLAUDE_PLUGIN_DATA;
const { forgetMigrations, listInitiatives, listSliceRecords, listWorkItemRecords, removeInitiativeRecords } = await import("../../dist/server/workflow/record-store.mjs");
test.after(() => rm(privateData, { recursive: true, force: true }));

const PATHS = "## Paths\n- Plans (scratch): docs/plans/\n- Roadmap: docs/roadmap.md\n";
const STORE_CONFIG = `${PATHS}\n## Workspace\n- Store: ../store\n- Repository: project\n`;

async function put(root, relative, contents = "{}\n") {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), contents);
}

// A parent folder holding a project, a store beside it when the config names one, and a folder outside both whose initiative names must never be listed.
async function workspace(context, config) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-listing-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const root = path.join(parent, "project");
  await put(root, ".prism/workflow.md", config);
  await mkdir(path.join(parent, "store"));
  const outside = path.join(parent, "outside");
  for (const file of ["secret/state.json", "secret/initiative.json", "secret/work-item.json", "secret/slices/hidden/review.json"]) await put(outside, file);
  forgetMigrations();
  return { parent, root, store: path.join(parent, "store"), outside };
}

// Each listing starts when called, so a refusal of one is never left unhandled while another is awaited.
const listings = (root, initiative = "secret") => [() => listInitiatives(root), () => listWorkItemRecords(root), () => listSliceRecords(root, initiative)];
const listAll = (root, initiative) => Promise.all(listings(root, initiative).map((list) => list()));

test("a store's initiatives folder linked outside the store lists no outside name", async (context) => {
  const { root, store, outside } = await workspace(context, STORE_CONFIG);
  await symlink(outside, path.join(store, "initiatives"));
  for (const listing of listings(root)) await assert.rejects(listing(), { code: "invalid_path" });
});

test("a store's initiatives folder linked to a folder inside the store is refused, as an artifact location through a link is", async (context) => {
  const { root, store } = await workspace(context, STORE_CONFIG);
  await put(store, "elsewhere/inner/state.json");
  await symlink(path.join(store, "elsewhere"), path.join(store, "initiatives"));
  for (const listing of listings(root, "inner")) await assert.rejects(listing(), { code: "invalid_path" });
});

test("a store's slices folder linked outside the store lists no outside slice", async (context) => {
  const { root, store, outside } = await workspace(context, STORE_CONFIG);
  await put(store, "initiatives/reports/state.json");
  await symlink(path.join(outside, "secret/slices"), path.join(store, "initiatives/reports/slices"));
  await assert.rejects(listSliceRecords(root, "reports"), { code: "invalid_path" });
});

test("a checkout's initiatives folder linked outside the project lists no outside name", async (context) => {
  const { root, outside } = await workspace(context, PATHS);
  await symlink(outside, path.join(root, ".prism/initiatives"));
  for (const listing of listings(root)) await assert.rejects(listing(), { code: "invalid_path" });
});

test("a checkout's slices folder linked outside the project lists no outside slice", async (context) => {
  const { root, outside } = await workspace(context, PATHS);
  await put(root, ".prism/initiatives/reports/state.json");
  await symlink(path.join(outside, "secret/slices"), path.join(root, ".prism/initiatives/reports/slices"));
  await assert.rejects(listSliceRecords(root, "reports"), { code: "invalid_path" });
});

test("listings of plain folders, and of folders not made yet, are unchanged", async (context) => {
  const { root, store } = await workspace(context, STORE_CONFIG);
  assert.deepEqual(await listAll(root, "reports"), [[], [], []]);
  for (const file of ["initiatives/reports/state.json", "initiatives/idea/work-item.json", "initiatives/reports/slices/download/review.json"]) await put(store, file);
  assert.deepEqual(await listAll(root, "reports"), [["reports"], ["idea"], ["download"]]);
  const checkout = await workspace(context, PATHS);
  for (const file of ["initiatives/reports/state.json", "initiatives/idea/work-item.json", "initiatives/reports/slices/download/review.json"]) await put(checkout.root, `.prism/${file}`);
  assert.deepEqual(await listAll(checkout.root, "reports"), [["reports"], ["idea"], ["download"]]);
});

test("removing an initiative's records through a slices folder linked outside the store removes nothing outside", async (context) => {
  const { root, store, outside } = await workspace(context, STORE_CONFIG);
  await put(store, "initiatives/reports/state.json");
  await symlink(path.join(outside, "secret/slices"), path.join(store, "initiatives/reports/slices"));
  await assert.rejects(removeInitiativeRecords(root, "reports"), { code: "invalid_path" });
  await access(path.join(outside, "secret/slices/hidden/review.json"));
});
