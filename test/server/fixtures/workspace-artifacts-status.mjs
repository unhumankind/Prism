// Non-browser helpers shared by workspace-artifacts-status test suites.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { answerGate, artifactConfig, browserRequest, checkout, cloneOf, closeServers, commitFiles, eventually, git, notes, ok, remoteFile, requirementFile, reviewBrowser, server, syncedWorkspace, version, workspace, writeArtifact } from "./workspace-artifacts.mjs";

export const FILE = "docs/requirements/billing.md";

// A Claude Code host that moves long tool calls to the background, with none of the settings that stop it, so a gate wait waits.
export const BACKGROUND_HOST = { client: { name: "claude-code", version: "2.1.296" }, env: { MCP_TOOL_TIMEOUT: undefined, CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: undefined, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: undefined } };

export async function project(context, { named = true, host = {} } = {}) {
  const place = await workspace(context);
  const api = await checkout(place, "api");
  if (named) git(api, "config", "user.name", "Ada Reviewer");
  const prism = await server(context, place, api, host);
  return { place, api, prism };
}

export const pendingApprovals = async (review) => (await browserRequest(review, "/api/entity?ref=attention")).body.data.needsYou.filter((item) => item.type === "gate" && item.kind === "approval");
// An approval gate is answered through the review app's gate.answer action of the target approval:<id>, as every other gate is.
export const answer = (review, body) => answerGate(review, body);
export const approvalActions = (review, id, headers = {}) => browserRequest(review, `/api/actions?target=${encodeURIComponent(`approval:${id}`)}`, { headers });
export const apply = (review, body, headers = {}) => browserRequest(review, "/api/actions/apply", { method: "POST", body, headers });

// Every store file below the store's folder, by path, with its bytes, leaving out the store's own Git folder.
export async function storeFiles(store) {
  const files = {};
  const walk = async (folder) => {
    for (const entry of await readdir(path.join(store, folder), { withFileTypes: true })) {
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (relative === ".git") continue;
      if (entry.isDirectory()) await walk(relative);
      else files[relative] = await readFile(path.join(store, relative), "utf8");
    }
  };
  await walk("");
  return files;
}

// Copies the store files derived from one location, each under its own top folder as clause 3 derives it, to another location, as a damaged sync or a move_scope stopped between its writes and its removals leaves them.
// derivedOnly leaves the artifact itself under artifacts/ as it is and copies only what Prism keeps about it.
export async function copyLocation(store, from, to, { derivedOnly = false } = {}) {
  for (const [file, bytes] of Object.entries(await storeFiles(store))) {
    const [top, ...rest] = file.split("/");
    const below = rest.join("/");
    if (derivedOnly && top === "artifacts") continue;
    if (below !== from && !below.startsWith(`${from}/`)) continue;
    const copy = path.join(store, top, `${to}${below.slice(from.length)}`);
    await mkdir(path.dirname(copy), { recursive: true });
    await writeFile(copy, bytes);
  }
}

export const recentChanges = async (review) => (await browserRequest(review, "/api/entity?ref=attention")).body.data.recentChanges;

// A tab on a review browser's page for the view that ref names, which reads what that browser serves and receives its events.
export const pageUrl = (review, ref) => `${review.baseUrl.replace(/\/$/, "")}/review?artifact=${encodeURIComponent(ref)}`;

// Two machines whose stores share one remote, each with a checkout of repository api: machine a writes the requirement, asks its approval, and opens the review page, and machine b reads it with its pending gate once its store pulled them.
// Machine a then reads the requirement once more, so its store does not pull again before machine b's change reaches the remote and the person on machine a answers.
export async function twoMachines(context) {
  const machines = await syncedWorkspace(context);
  const apiA = await checkout(machines.a, "api");
  git(apiA, "config", "user.name", "Ada Reviewer");
  const onA = await server(context, machines.a, apiA);
  const created = await writeArtifact(onA, FILE, requirementFile("Billing"));
  const gate = ok(await onA.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "They define how invoices are totalled." }] })).artifacts[0].gate;
  const reviewA = await reviewBrowser(context, apiA);
  await eventually(() => (remoteFile(machines.remote, "artifact-status/requirements/billing.md/status.json") ?? "").includes(gate), 40000, "the requirement and its gate reaching the remote");
  const apiB = await cloneOf(apiA, machines.parent, "api-b", { remote: "https://github.com/acme/api.git" });
  await commitFiles(apiB, { ".prism/workflow.md": artifactConfig({ repository: "api", sync: "on", store: "../store-b" }) });
  git(apiB, "config", "user.name", "Bob Mover");
  const onB = await server(context, machines.b, apiB);
  await eventually(async () => {
    const response = await onB.call("get_artifact", { path: FILE });
    return !response.error && response.result.structuredContent?.version === created.version;
  }, 40000, "machine b pulling the requirement");
  ok(await onA.call("get_artifact", { path: FILE }));
  return { machines, onA, onB, reviewA, created, gate };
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

// The identity file of a store location, artifact-identity/<location>, as JSON, or null when the store holds none.
export const identityAt = async (store, location) => {
  const bytes = await readFile(path.join(store, "artifact-identity", ...location.split("/")), "utf8").catch(() => null);
  return bytes === null ? null : JSON.parse(bytes);
};
export const IDENTITY = /^[0-9a-f]{32}$/;

// The text that machine b writes at the path of the requirement it removed: the same template with other requirement text, which nobody reviewed.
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
export const record = (value) => `${JSON.stringify(value)}\n`;
export const atHead = (store, file) => { try { return git(store, "show", `HEAD:${file}`); } catch { return null; } };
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
// The text of each file a sync saved in a store, by its path below the saved stamp.
export async function savedBelow(store) {
  const found = {};
  for (const file of await savedCopies(store)) found[path.relative(path.join(store, ".prism-sync", "conflicts"), file).split(path.sep).slice(1).join("/")] = await readFile(file, "utf8");
  return found;
}
export const OLD_ID = "0123456789abcdef0123456789abcdef";
export const LATER_ID = "fedcba9876543210fedcba9876543210";

// Store bounds: each kind of store file holds at most the bytes its kind allows, which every sync and every reader applies, and the depth check takes memory only by depth.
export const MiB = 1024 * 1024;
// A file of exactly bytes bytes: the JSON prefix, then spaces, then a newline, so a reader would parse it were it not above its bound.
export const sized = (prefix, bytes) => `${prefix}${" ".repeat(bytes - prefix.length - 1)}\n`;
export const BASE_FILES = { "artifacts/requirements/billing.md": requirementFile("Billing"), "artifact-identity/requirements/billing.md": identityFile(OLD_ID) };
