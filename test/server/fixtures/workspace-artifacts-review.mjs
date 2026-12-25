// Non-browser helpers shared by workspace-artifacts-review test suites.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { commentOnArtifact } from "../../../dist/server/workflow/store-artifacts.mjs";
import { artifactConfig, browserRequest, checkout, cloneOf, closeServers, commitFiles, eventually, git, notes, ok, remoteFile, requirementFile, reviewBrowser, server, syncedWorkspace, version, workspace, writeArtifact } from "./workspace-artifacts.mjs";

export const FILE = "docs/requirements/billing.md";
export const COMMENTS = (store) => path.join(store, "artifact-comments", "requirements", "billing.md");
export const NOTES = (store) => path.join(store, "artifact-notes", "requirements", "billing.md");

export async function project(context, { named = true } = {}) {
  const place = await workspace(context);
  const api = await checkout(place, "api");
  if (named) git(api, "config", "user.name", "Ada Reviewer");
  const prism = await server(context, place, api);
  const review = await reviewBrowser(context, api);
  return { place, api, prism, review };
}

export const artifactView = async (review, file = FILE) => (await browserRequest(review, `/api/artifact?path=${encodeURIComponent(file)}`)).body;
// A note is the review app's note.write action on the target artifact:<scope label>:<path>, applied against the version the page shows as its revision.
export const artifactTarget = (file = FILE, scope = "workspace") => `artifact:${scope}:${file}`;
export const note = (review, { path: file, scope, version: revision, block, text }, headers = {}) =>
  browserRequest(review, "/api/actions/apply", { method: "POST", body: { action: "note.write", target: artifactTarget(file, scope), input: { block: String(block), text, mentions: "[]" }, revision }, headers });
export const noteFolders = async (store) => (await readdir(NOTES(store)).catch(() => [])).filter((name) => name.startsWith("n-"));

// A comment from before notes, stored as the review app's former comment action stored it on the checkout the review browser reads, with its history entry,
// since the review app now writes notes while comments stay readable and move and go with their artifact; answers { status, body } as the action answered.
// Each comment takes a later time than the one before, so the comments list in the order they are made.
let lastAt = 0;
export async function comment(review, { path: file, scope, version: revision, line, text }) {
  lastAt = Math.max(Date.now(), lastAt + 1);
  const entry = { id: randomBytes(16).toString("hex"), action: "artifact.comment", target: artifactTarget(file, scope), before: null, after: { version: revision, line, text }, at: new Date(lastAt).toISOString(), by: { name: "Ada Reviewer", email: null, checkout: "acme/api" }, via: "review-app" };
  try {
    await commentOnArtifact(review.projectRoot, { path: file, label: scope, version: revision, line, text, author: { name: "Ada Reviewer", host: os.hostname() }, entry });
    return { status: 200, body: { applied: entry } };
  } catch (error) {
    if (typeof error?.code !== "string") throw error;
    return { status: null, body: { code: error.code, message: error.message } };
  }
}

export const commentFiles = async (store) => (await readdir(COMMENTS(store)).catch(() => [])).filter((name) => name.endsWith(".json"));
export const entryId = (number) => number.toString(16).padStart(32, "0");
// A comment file's name as clause 40 writes it, from the comment's at, with which a reader requires the name to begin.
export const commentName = (number, at = "2026-11-07T00:00:00.000Z") => `${at.replace(/[:.]/g, "-")}-${number.toString(16).padStart(8, "0")}.json`;
// A comment file in the form Prism writes, as another machine's Prism writes it and a store sync brings it; an override of undefined leaves its key out.
export const syncedComment = (overrides = {}) => ({
  location: "requirements/billing.md", version: version("older"), line: 1, text: "Earlier, elsewhere.", author: { name: "Grace", host: "laptop" },
  at: "2026-11-07T00:00:00.000Z", entry: entryId(9), by: { name: "Grace", email: null, checkout: "acme/web" }, via: "review-app", ...overrides
});
export const placeComment = async (folder, name, value) => {
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, name), typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
};

export const recentComments = async (review) => (await browserRequest(review, "/api/entity?ref=attention")).body.data.recentChanges.filter((entry) => entry.action === "artifact.comment");
export const recentNotes = async (review) => (await browserRequest(review, "/api/entity?ref=attention")).body.data.recentChanges.filter((entry) => entry.action.startsWith("note."));
// A note's actions, listed and applied on the target note:<scope label>:<location below the scope's folder>#<note id>, against the revision its listing gives.
export const noteTarget = (id, file = FILE, scope = "workspace") => `note:${scope}:${file.replace(/^docs\//, "")}#${id}`;
export async function noteAction(review, id, action, input = {}) {
  const listed = (await browserRequest(review, `/api/actions?target=${encodeURIComponent(noteTarget(id))}`)).body.actions.find((item) => item.id === action);
  return browserRequest(review, "/api/actions/apply", { method: "POST", body: { action, target: noteTarget(id), input, revision: listed.revision } });
}

// Two machines whose stores share one remote, each with a checkout of repository api: machine a writes the artifact and opens the review page, and machine b reads the artifact once its store pulled it.
// Machine a then reads the artifact once more, so its store does not pull again before machine b's change reaches the remote and the person on machine a comments.
export async function twoMachines(context) {
  const machines = await syncedWorkspace(context);
  const apiA = await checkout(machines.a, "api");
  git(apiA, "config", "user.name", "Ada Reviewer");
  const onA = await server(context, machines.a, apiA);
  const written = await writeArtifact(onA, FILE, requirementFile("Billing"));
  const reviewA = await reviewBrowser(context, apiA);
  await eventually(() => remoteFile(machines.remote, "artifacts/requirements/billing.md") !== null, 40000, "the artifact reaching the remote");
  const apiB = await cloneOf(apiA, machines.parent, "api-b", { remote: "https://github.com/acme/api.git" });
  await commitFiles(apiB, { ".prism/workflow.md": artifactConfig({ repository: "api", sync: "on", store: "../store-b" }) });
  git(apiB, "config", "user.name", "Bob Mover");
  const onB = await server(context, machines.b, apiB);
  await eventually(async () => {
    const response = await onB.call("get_artifact", { path: FILE });
    return !response.error && response.result.structuredContent?.version === written.version;
  }, 40000, "machine b pulling the artifact");
  ok(await onA.call("get_artifact", { path: FILE }));
  return { machines, onA, onB, reviewA, written };
}

// The store paths on the remote's main branch.
export const remoteTree = (remote) => git(remote, "ls-tree", "-r", "--name-only", "main").split("\n").filter(Boolean);

// Every file a sync saved under a store's sync folder, as absolute paths.
export async function savedCopies(store) {
  const folder = path.join(store, ".prism-sync", "conflicts");
  const found = [];
  const visit = async (relative) => {
    let entries = [];
    try { entries = await readdir(path.join(folder, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) await visit(child);
      else found.push(path.join(folder, child));
    }
  };
  await visit("");
  return found;
}

// The text that machine b writes at the path of the artifact it removed: the same template with other requirement text, which nobody reviewed.
export const LATER = requirementFile("Billing").replace("The system shall do the thing.", "The system shall do something else that nobody reviewed.");

// Two clones a and b of one bare store remote whose first commit holds files, each synced on demand by the test with no Prism server, as a store sync runs.
export async function rawStores(context, files) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-identities-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  git(parent, "init", "-q", "--bare", "-b", "main", "remote.git");
  const remote = path.join(parent, "remote.git");
  git(parent, "clone", "-q", remote, "a");
  const a = path.join(parent, "a");
  git(a, "checkout", "-q", "-b", "main");
  await put(a, { "README.md": "Prism store\n", ...files });
  push(a, "init", true);
  git(parent, "clone", "-q", remote, "b");
  return { remote, a, b: path.join(parent, "b") };
}
// Write files by hand; on this machine, b, they are then taken in as this machine's change, while the other machine, a, commits its own with Git.
export async function put(root, files) {
  for (const [file, contents] of Object.entries(files)) {
    if (contents === null) { await rm(path.join(root, file), { force: true }); continue; }
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), contents);
  }
  if (path.basename(root) === "b") await (await import("../../../dist/server/workflow/record-store-sync.mjs")).takeHandChanges(root, Object.keys(files));
}
export function push(root, message, first = false) {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
  git(root, "push", "-q", ...(first ? ["-u"] : []), "origin", "main");
}
export const identityFile = (id) => `${JSON.stringify({ id })}\n`;
export const headTree = (store) => git(store, "ls-tree", "-r", "--name-only", "HEAD").split("\n").filter(Boolean);
// The notes of the first two tool results of a Prism server started after a sync, on a checkout of repository api that uses the store, as the next agent session on that machine sees them.
export async function laterNotes(context, store, options = {}) {
  const parent = path.dirname(store);
  const machine = { parent, storeSetting: `../${path.basename(store)}`, app: path.join(parent, `app-${path.basename(store)}`), sync: "on" };
  const prism = await server(context, machine, await checkout(machine, "api", options));
  const said = [notes(await prism.call("get_artifact", {})), notes(await prism.call("get_artifact", {}))];
  await closeServers();
  return said;
}

export const pageUrl = (review, file) => `${review.baseUrl.replace(/\/$/, "")}/review?artifact=${encodeURIComponent(file)}`;

// Comments of the form Prism writes, as many as a sync can bring, each of nearly the largest text a comment may hold, numbered in their file names' order.
export const MANY = 45;
export const longComment = (number, location = "requirements/billing.md") => syncedComment({ location, text: `Comment ${String(number).padStart(2, "0")}. ${"x".repeat(3980)}`, entry: entryId(1000 + number) });
export const commentNumbers = (comments) => comments.map((item) => Number(/^Comment (\d+)\./.exec(item.text)?.[1]));
export const counting = (count) => Array.from({ length: count }, (_, index) => index + 1);
export async function manyComments(context) {
  const { place, prism, review } = await project(context);
  const written = await writeArtifact(prism, FILE, requirementFile("Billing"));
  for (const number of counting(MANY)) await placeComment(COMMENTS(place.store), commentName(number), longComment(number));
  return { place, prism, review, written };
}

// The bound on an artifact's comments: at most 1000 entries in its comment folder, which the comment action, every reader, and every sync apply.
export const LIMIT = 1000;
export const numbered = (number, overrides = {}) => syncedComment({ text: `Comment ${number}.`, entry: entryId(5000 + number), ...overrides });
export const commentLine = (number, overrides = {}) => `${JSON.stringify(numbered(number, overrides))}\n`;
// Comment files numbered from first to last in an artifact's comment folder, written as files of their own.
export async function fillComments(folder, first, last) {
  await mkdir(folder, { recursive: true });
  for (let number = first; number <= last; number += 1) await writeFile(path.join(folder, commentName(number)), commentLine(number));
}
