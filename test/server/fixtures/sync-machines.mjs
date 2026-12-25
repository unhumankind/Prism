import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

/** Set up an isolated Git/home environment and dynamically import record store and sync modules. */
export async function setupSyncMachines() {
  // Git runs with a private home and configuration, a fixed identity, and only local repositories.
  const environment = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-env-")));
  await writeFile(path.join(environment, "gitconfig"), "");
  Object.assign(process.env, {
    HOME: environment, GIT_CONFIG_GLOBAL: path.join(environment, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", PLUGIN_DATA: environment,
    GIT_AUTHOR_NAME: "Prism Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Prism Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
  });
  delete process.env.CLAUDE_PLUGIN_DATA;
  const { cancelRecordSyncs, configureRecordSync, confirmSavedConflicts, listSavedConflicts, readSavedConflict, readSyncStatus, syncRecordStore, syncRecordStoreNow, takeHandChanges, takeSavedConflicts } = await import("../../../dist/server/workflow/record-store-sync.mjs");
  const { canonicalJson, MergeConflict, nestedDeeperThan, parseVersions } = await import("../../../dist/server/workflow/record-merge.mjs");
  const { forgetMigrations, listInitiatives, readRecord, writeRecord } = await import("../../../dist/server/workflow/record-store.mjs");
  const { getInitiative, updateInitiative } = await import("../../../dist/server/workflow/initiative.mjs");
  const { getRoadmap, updateRoadmap } = await import("../../../dist/server/workflow/roadmap.mjs");
  const { startReviewServer } = await import("../../../dist/server/review/review-server.mjs");
  const { withFileLock } = await import("../../../dist/server/workflow/artifact-store.mjs");
  // Syncs run only when a test calls them, so each test controls its own ordering.
  configureRecordSync({ debounceMs: 3600000, pullIntervalMs: 1e15 });
  test.after(async () => { cancelRecordSyncs(); await rm(environment, { recursive: true, force: true }); });

  const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
  const exists = (target) => access(target).then(() => true, () => false);
  const syncConfig = (store, sync = "on") => `## Paths\n- Plans (scratch): docs/plans/\n\n## Workspace\n- Store: ../${store}\n- Repository: project\n- Store sync: ${sync}\n`;

  async function folder(context) {
    const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-sync-")));
    context.after(() => rm(parent, { recursive: true, force: true }));
    forgetMigrations();
    return parent;
  }

  async function project(parent, name, config) {
    const root = path.join(parent, name);
    await mkdir(path.join(root, ".prism"), { recursive: true });
    await writeFile(path.join(root, ".prism/workflow.md"), config);
    return root;
  }

  // Two machines: each has a project whose synced store is a clone of one bare remote.
  async function machines(context) {
    const parent = await folder(context);
    git(parent, "init", "-q", "--bare", "-b", "main", "remote.git");
    git(parent, "clone", "-q", "remote.git", "store-a");
    const storeA = path.join(parent, "store-a");
    git(storeA, "checkout", "-q", "-b", "main");
    await writeFile(path.join(storeA, "README.md"), "Prism records\n");
    git(storeA, "add", ".");
    git(storeA, "commit", "-q", "-m", "init");
    git(storeA, "push", "-q", "-u", "origin", "main");
    git(parent, "clone", "-q", "remote.git", "store-b");
    return {
      parent, storeA, storeB: path.join(parent, "store-b"), remote: path.join(parent, "remote.git"),
      a: await project(parent, "project-a", syncConfig("store-a")), b: await project(parent, "project-b", syncConfig("store-b"))
    };
  }

  function fetchJson(url) {
    return new Promise((resolve, reject) => {
      http.get(url, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
      }).once("error", reject);
    });
  }

  const STATE = { kind: "state", initiative: "reports" };
  const STATE_FILE = "initiatives/reports/state.json";
  const remoteFile = (remote, file) => git(remote, "show", `main:${file}`);

  return {
    cancelRecordSyncs, configureRecordSync, confirmSavedConflicts, listSavedConflicts, readSavedConflict, readSyncStatus, syncRecordStore, syncRecordStoreNow, takeHandChanges, takeSavedConflicts,
    canonicalJson, MergeConflict, nestedDeeperThan, parseVersions,
    forgetMigrations, listInitiatives, readRecord, writeRecord,
    getInitiative, updateInitiative, getRoadmap, updateRoadmap, startReviewServer, withFileLock,
    git, exists, syncConfig, folder, project, machines, fetchJson, STATE, STATE_FILE, remoteFile
  };
}
