// Generated from src/server/review/review-app-server.mts by scripts/native-build/compile.mjs.
import { withAnswerReader } from "../workflow/note-deliveries.mjs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { realpathSync } from "node:fs";
import { mkdir, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { REPOSITORIES, portableRepositoryName } from "../workflow/repository-names.mjs";
import { ConservationStore, conservationStore } from "../conservation/conservation-store.mjs";
import { withFileLock } from "../workflow/artifact-store.mjs";
import { useManagedStores } from "../workflow/record-store-remote.mjs";
import { markManagedStore, recordSyncsEnded } from "../workflow/record-store-sync.mjs";
import { addressWithoutCredentials, remoteLabel } from "../workflow/remote-url.mjs";
import { withRecordReads, describeRecordStore, forgetStoreWithoutCheckout, isStoreWithoutCheckout, outsideToolCall, recordStoreOf, useStoreWithoutCheckout, withFetchlessReads } from "../workflow/record-store.mjs";
import { readWorkspaceName } from "../workflow/roadmap.mjs";
import {
  APP_LOCK_STALE_MS,
  REVIEW_APP_PROTOCOL,
  lockBase,
  newCredential,
  prepareDirectory,
  projectId,
  proveResponse,
  readDiscovery,
  readLastPort,
  readProjectDirectories,
  readProjectRoots,
  removeDiscovery,
  verifyRequest,
  writeDiscovery,
  writeLastPort,
  writeProjectRoots
} from "./review-app-discovery.mjs";
import { nativeSemanticRuntime } from "../repository-intelligence/native-semantic-runtime.mjs";
import { errorFields, log } from "../log.mjs";
import { readIndexingStatus } from "../repository-intelligence/index-status.mjs";
import { createProjectReview, exchangeWriteGrant, fromPage, isTrustedHost, normalizeTabs, openWritableTab, READ_ONLY_NOTICE, readBody, readJson, send, sendJson, serveOutsideSession, servePageRoute, storeTabRef, wantsPage } from "./review-server.mjs";
import { loadAttention, recheckViews } from "./workspace-model.mjs";
import { readWorkspaceIdentity, workspaceLabel } from "./workspace-identity.mjs";
import { createAddedWorkspaces, storeAddresses } from "./added-workspaces.mjs";
import { checkoutWorkspace, folderGone, listWorkspaces, nameOfWorkspace, storeFolder, storeWorkspaceId } from "./workspaces.mjs";
import { listMachineCheckouts } from "../workflow/machine-checkouts.mjs";
import { createWriteSessions, createWriteTabOpener, withWriteGrant } from "./write-sessions.mjs";
import { openBrowser } from "./browser-opener.mjs";
import { watchWorkspace, WORKSPACE_FETCH_MAX_MS, WORKSPACE_FETCH_MS } from "./workspace-sync.mjs";
import { codeFolder, createCodeClones, readRegistrations } from "./code-clones.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
import { createViewerHub, isEventStream } from "./viewer-hub.mjs";
import { createCachedValue } from "./cached-value.mjs";
import { runningSessions } from "../session/launched-sessions.mjs";
import { sweepUnusedVersions } from "../session/agent-installs.mjs";
import { createPersonalSessions } from "./personal-sessions.mjs";
import { PLUGIN_ROOT } from "../plugin-root.mjs";
import { stableFolder } from "../channel.mjs";
import { releaseKey } from "../installed-releases.mjs";
import { serverMovedNotice, serverNotMovedNotice } from "./plugin-releases.mjs";
import { markArrived, readArrival, writeMoveRecord } from "./release-move.mjs";
import { launchMigrationRun, readRun } from "../workflow/migration-runs.mjs";
import { AGENT_HOST_SETTINGS } from "./review-app-client.mjs";
import { checkSuccessor, successorRefusal } from "./successor.mjs";
import { alignHarnesses, harnessOf, listHarnesses, resultOf, shownHarness } from "./harness-plugins.mjs";
import { noteStart, recordAligned, recordDismissed, settledHarnessSetup } from "./harness-setup-record.mjs";
import { confirmHarnessChange, harnessChangeText } from "../session/launch-confirmation.mjs";
import { LaunchError } from "../session/launch-records.mjs";
const LEASE_MS = 3 * 60 * 1e3;
const IDLE_MS = 30 * 60 * 1e3;
const SWEEP_MS = 30 * 1e3;
const NONCE_MS = 2 * 60 * 1e3;
const LOCK_RENEW_MS = 5 * 1e3;
const LOCK_STALE_MS = APP_LOCK_STALE_MS;
const LOCK_TIMEOUT_MS = 1e3;
const SYNC_END_MS = 10 * 1e3;
const OPEN_LEASE_MS = 10 * 1e3;
const ANSWER_FLUSH_MS = 2e3;
const STORAGE_DIRECTORY_LIMIT = 4;
const STORAGE_FIELDS = [["evidenceDirectory", "evidenceDirectories"], ["intelligenceDirectory", "intelligenceDirectories"], ["recordStoreDirectory", "recordStoreDirectories"]];
const NOTICE_MS = 60 * 1e3;
const RECENT_LIMIT = 20;
const STORE_ROOTS = "store-roots";
const PROJECT_SUMMARY_MS = { gates: 10 * 1e3, indexing: 10 * 1e3, store: 60 * 1e3 };
function statusError(status, message) {
  return Object.assign(new Error(message), { status });
}
function parseBody(text) {
  if (!text) return {};
  try {
    return parseStoreJson(text);
  } catch {
    throw statusError(400, "The request body must be JSON.");
  }
}
async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}
function holdLock(directory, stopped, onRenew) {
  let released;
  const held = new Promise((resolve, reject) => {
    released = withFileLock(lockBase(directory), () => {
      resolve();
      return stopped;
    }, void 0, { renew: true, abandonWhenUnrenewed: true, yieldToHolder: true, heartbeatMs: LOCK_RENEW_MS, staleMs: LOCK_STALE_MS, timeoutMs: LOCK_TIMEOUT_MS, onRenew });
    released.catch(reject);
  });
  return { held, released: () => released.catch(() => {
  }) };
}
function startReviewApp(options) {
  return withFetchlessReads(() => serveReviewApp(options));
}
async function serveReviewApp({ directory, openBrowser: systemOpener = openBrowser, show = null, desktop = null, pluginVersion = null, startedBy = "plugin", idleMs = IDLE_MS, noticeMs = NOTICE_MS, workspaceFetchMs = WORKSPACE_FETCH_MS, workspaceFetchMaxMs = WORKSPACE_FETCH_MAX_MS } = {}) {
  await prepareDirectory(directory);
  const browserOpener = typeof show === "function" ? async (url) => {
    show(url);
    return true;
  } : systemOpener;
  let releaseLock;
  const stopped = new Promise((resolve) => {
    releaseLock = resolve;
  });
  let close = () => Promise.resolve();
  let ownsLock = true;
  const lock = holdLock(directory, stopped, (held) => {
    if (!held) {
      ownsLock = false;
      void close({ handoff: false });
    } else {
      void republish();
    }
  });
  await lock.held;
  let root = null;
  try {
    root = realpathSync.native(PLUGIN_ROOT);
  } catch {
  }
  const arrival = typeof pluginVersion === "string" ? await readArrival(directory, pluginVersion).catch((error) => {
    log.warn("server_move_unread", errorFields(error));
    return { moved: null, notMoved: null };
  }) : { moved: null, notMoved: null };
  const skip = /* @__PURE__ */ new Set();
  let startNote = null;
  if (arrival.moved && root !== null) {
    const { from } = arrival.moved, folder = root;
    startNote = { text: (plugin) => serverMovedNotice({ from, to: pluginVersion, plugin, folder }), otherReleaseOnly: true };
  } else if (arrival.notMoved) {
    skip.add(releaseKey({ folder: arrival.notMoved.folder, release: arrival.notMoved.to }));
    const text = serverNotMovedNotice({ release: arrival.notMoved.to, reason: arrival.notMoved.reason ?? "it did not start", answering: String(pluginVersion) });
    startNote = { text: () => text, otherReleaseOnly: false };
  }
  let move = null;
  const previous = await readDiscovery(directory);
  const controlToken = newCredential();
  const instance = randomBytes(8).toString("hex");
  const projects = /* @__PURE__ */ new Map();
  const workspaces = /* @__PURE__ */ new Map();
  const nonces = /* @__PURE__ */ new Map();
  const pendingNotices = /* @__PURE__ */ new Map();
  const stores = /* @__PURE__ */ new Map();
  const added = await createAddedWorkspaces({ directory });
  const code = await createCodeClones({ directory, onTipsMoved: (id) => workspaces.get(id)?.review?.notify("code", {}) });
  const addedUsage = /* @__PURE__ */ new Map();
  let openGrantedAt = -Infinity;
  let sequence = 0;
  let persisted = null;
  let viewerToken = newCredential();
  let port = null;
  let published = null;
  let idleSince = Date.now();
  let closing = null;
  let writeSessions = null;
  let openWriteTab = null;
  const hub = createViewerHub({ onChange: () => {
    for (const view of workspaces.values()) view.review.reportViewers();
  } });
  const viewerPrefix = () => `/session/${viewerToken}`;
  const sessionLease = (session) => `session:${session}`;
  const sessions = createPersonalSessions({
    directory,
    release: pluginVersion,
    protocol: REVIEW_APP_PROTOCOL,
    startedBy,
    root,
    skip,
    startNote,
    // A move stops this server as a restart does, with the newer release's folder as the successor that the handoff names.
    onMove: (target) => void close({ handoff: true, successor: target.folder, move: target }),
    onLive: (session, projectDir, expiresAt, open) => {
      void projectFor(projectDir).then(async (project) => {
        if (!open()) return;
        project.leases.set(sessionLease(session), expiresAt);
        await placeProject(project).catch(() => null);
        await touch(project);
      }).catch(() => {
      });
    },
    onEnded: (session) => {
      for (const project of projects.values()) project.leases.delete(sessionLease(session));
      void rememberProjects();
    }
  });
  function viewerCount() {
    let count = 0;
    for (const view of workspaces.values()) count += view.review.viewerCount();
    return count;
  }
  function writableViewerCount() {
    let count = 0;
    for (const view of workspaces.values()) count += view.review.writableViewerCount();
    return count;
  }
  const membersOf = (view) => [...projects.values()].filter((project) => project.workspaceId === view.id);
  const workspaceViewers = (project) => workspaces.get(project.workspaceId)?.review.viewerCount() ?? 0;
  const workspaceUrl = (id) => `http://127.0.0.1:${port}${viewerPrefix()}/w/${id}/`;
  function live(project, now = Date.now()) {
    for (const [lease, expiresAt] of project.leases) {
      if (expiresAt <= now) project.leases.delete(lease);
    }
    return project.leases.size > 0;
  }
  function byRecency() {
    return [...projects.values()].sort((left, right) => right.lastSeen - left.lastSeen);
  }
  function savedProjects() {
    const ordered = byRecency();
    const reported = (field) => Object.fromEntries(ordered.filter((project) => project[field].length).map((project) => [project.root, project[field]]));
    return { roots: ordered.map(({ root: root2 }) => root2), directories: { evidence: reported("evidenceDirectories"), intelligence: reported("intelligenceDirectories"), records: reported("recordStoreDirectories") } };
  }
  async function rememberProjects() {
    const now = Date.now();
    const idle = byRecency().filter((project) => !live(project, now) && workspaceViewers(project) === 0);
    for (const project of idle.slice(RECENT_LIMIT)) projects.delete(project.id);
    pruneWorkspaces();
    const { roots, directories } = savedProjects();
    const text = JSON.stringify([roots, directories]);
    if (text === persisted) return;
    persisted = text;
    await writeProjectRoots(directory, roots, directories).catch(() => {
    });
  }
  function storeAt(evidenceDirectory) {
    let store = stores.get(evidenceDirectory);
    if (!store) stores.set(evidenceDirectory, store = new ConservationStore(evidenceDirectory));
    return store;
  }
  function evidenceStoreOf(project) {
    if (!project?.evidenceDirectories.length) return conservationStore;
    const reported = project.evidenceDirectories.map(storeAt);
    return {
      async get(...request) {
        let missing;
        for (const store of reported) {
          try {
            return await store.get(...request);
          } catch (error) {
            if (error.code !== "evidence_missing") throw error;
            missing = error;
          }
        }
        throw missing;
      },
      registerCoordinationOutputs: (...request) => reported[0].registerCoordinationOutputs(...request),
      writeManaged: (...request) => reported[0].writeManaged(...request)
    };
  }
  function useReportedStores(project) {
    if (project.recordStoreDirectories.length) useManagedStores(project.root, project.recordStoreDirectories[0]);
  }
  async function reportDirectories(project, body) {
    let changed = false;
    for (const [name, field] of STORAGE_FIELDS) {
      if (body[name] === void 0) continue;
      const resolved = path.resolve(body[name]);
      if (project[field][0] === resolved) continue;
      project[field] = [resolved, ...project[field].filter((known) => known !== resolved)].slice(0, STORAGE_DIRECTORY_LIMIT);
      changed = true;
    }
    useReportedStores(project);
    if (changed) await rememberProjects();
  }
  function checkDirectories(body) {
    for (const [name] of STORAGE_FIELDS) {
      if (body[name] !== void 0 && (typeof body[name] !== "string" || !path.isAbsolute(body[name]))) {
        throw statusError(400, `The ${name} must be an absolute path.`);
      }
    }
  }
  function intelligenceDirectoriesOf(project) {
    return [...project?.intelligenceDirectories ?? [], nativeSemanticRuntime.directory];
  }
  async function touch(project) {
    project.lastSeen = ++sequence;
    await rememberProjects();
  }
  function pruneWorkspaces() {
    for (const view of workspaces.values()) {
      const members = membersOf(view);
      if (!members.length) {
        if (view.storeRoot) {
          view.review.useCheckout(view.storeRoot);
          continue;
        }
        if (view.review.viewerCount() > 0) continue;
        dropView(view);
        continue;
      }
      if (!members.some((project) => project.root === view.root)) useCheckout(view, members.sort((left, right) => right.lastSeen - left.lastSeen)[0]);
    }
  }
  function useCheckout(view, project) {
    view.review.useCheckout(project.root);
  }
  function dropView(view) {
    view.review.closeViewers();
    void code.dropWorkspace(view.id).catch(() => {
    });
    void view.watch.stop();
    workspaces.delete(view.id);
    pendingNotices.delete(view.id);
  }
  async function syncedClone(view) {
    if (view.kind !== "store" || view.identity.startsWith("file:")) return null;
    if (await isStoreWithoutCheckout(view.root)) return storeFolder(view.identity);
    const store = await recordStoreOf(view.root).catch(() => null);
    return store?.external && store.sync ? store.base : null;
  }
  function makeView({ id, kind, identity, urls, root: root2 }) {
    const view = { id, kind, identity, urls, usedAt: addedUsage.get(id) ?? 0, review: null, watch: null, storeRoot: null, get root() {
      return this.review.projectRoot;
    } };
    view.watch = watchWorkspace({ base: () => syncedClone(view), label: () => remoteLabel(view.urls[0]) ?? view.identity, intervalMs: workspaceFetchMs, maxMs: workspaceFetchMaxMs, fetchCode: async () => {
      await followRegistrations(view, { now: true });
      await code.fetchAll(view.id);
    } });
    view.review = createProjectReview({
      projectRoot: root2,
      baseUrl: `http://127.0.0.1:${port}${viewerPrefix()}/w/${view.id}`,
      instance,
      appVersion: pluginVersion,
      onViewer: (sendNotice) => {
        view.usedAt = ++sequence;
        deliverPendingNotices(view.id, sendNotice);
      },
      // Every checkout of a workspace shows its page through this one review, so an applied action reaches every page of the workspace,
      // and an answered gate or a rebuild changes what the project list shows for each of its checkouts.
      onAction: (event) => {
        view.review.notify("action", event);
        for (const member of membersOf(view)) {
          member.summary.gates.invalidate();
          member.summary.indexing.invalidate();
        }
      },
      evidenceStore: () => evidenceStoreOf(currentProject(view)),
      intelligenceDirectories: () => intelligenceDirectoriesOf(currentProject(view)),
      writeSessions,
      hub,
      openWriteTab: (url, reason) => openWriteTab(url, reason),
      workspace: {
        id: view.id,
        describe: () => describeWorkspace(view),
        sync: async () => await syncedClone(view) ? view.watch.state() : null,
        viewers: (count) => view.watch.viewers(count),
        // The workspace settings window reads and saves through the store's address the app lists the workspace by, its registrations, and the clones Prism keeps of them.
        settings: {
          address: () => view.kind === "store" && view.urls[0] ? addressWithoutCredentials(view.urls[0]) : null,
          registrations: () => followRegistrations(view),
          state: async (repository) => (await registrationsNaming(view, repository)).has(repository) ? code.state(view.id, repository) : { state: "unreachable", message: `${repository} has no registration in this workspace's record store, so Prism keeps no clone of its code.` },
          clone: (repository) => code.settingsClone(view.id, repository),
          // Adding a repository clones it before its registration exists, and an add or a removal follows the registrations it wrote at once.
          add: (repository, remote) => code.add(view.id, repository, remote),
          follow: () => followRegistrations(view, { now: true }),
          directory
        },
        checkouts: () => membersOf(view).map(({ root: member, repository }) => ({ root: member, repository: repository ?? null })),
        code: {
          folder: codeFolder,
          // The repositories that the registrations followed last give, while the latest read could not read repositories/ and so kept them, else null, when the store's own folder answers.
          keptRepositories: async () => {
            const registrations = await followRegistrations(view);
            return view.registrationsKept ? [...registrations.keys()] : null;
          },
          // A repository that the store does not register has no clone, which its state says; every other read first follows the registrations when no fetch did within the fetch interval.
          state: async (repository) => (await registrationsNaming(view, repository)).has(repository) ? code.state(view.id, repository) : { state: "unreachable", message: `${repository} has no registration in this workspace's record store, so Prism keeps no clone of its code.`, branches: [], fetchedAt: null },
          tree: async (repository, folder) => {
            await followRegistrations(view);
            return code.tree(view.id, repository, folder);
          },
          branches: async (repository, owned, { waitMs = 0 } = {}) => {
            await followRegistrations(view);
            return code.branches(view.id, repository, owned, { freshMs: workspaceFetchMs, waitMs });
          },
          file: async (repository, at) => {
            await followRegistrations(view);
            return code.file(view.id, repository, at);
          },
          defaultFile: async (repository, file) => {
            await followRegistrations(view);
            return code.defaultFile(view.id, repository, file);
          },
          defaultFiles: async (repository) => {
            await followRegistrations(view);
            return code.defaultFiles(view.id, repository);
          },
          reachable: async (repository, commit) => {
            await followRegistrations(view);
            return code.reachable(view.id, repository, commit);
          },
          branchesHolding: async (repository, commit) => {
            await followRegistrations(view);
            return code.branchesHolding(view.id, repository, commit);
          },
          blobs: async (repository, commit, paths) => {
            await followRegistrations(view);
            return code.blobs(view.id, repository, commit, paths);
          },
          components: async (repository) => {
            await followRegistrations(view);
            return code.components(view.id, repository);
          },
          contents: async (repository) => {
            await followRegistrations(view);
            return code.contents(view.id, repository);
          }
        }
      }
    });
    workspaces.set(view.id, view);
    void followRegistrations(view, { now: true }).catch(() => {
    });
    return view;
  }
  async function prepareStoreRoot(view) {
    if (view.storeRoot) return view.storeRoot;
    const root2 = path.join(directory, STORE_ROOTS, view.id);
    await mkdir(root2, { recursive: true, mode: 448 });
    const base = await storeFolder(view.identity);
    const network = !view.identity.startsWith("file:");
    if (network) markManagedStore(base);
    await useStoreWithoutCheckout(root2, { base, label: remoteLabel(view.urls[0]) ?? view.identity, sync: network });
    view.storeRoot = await realpath(root2);
    return view.storeRoot;
  }
  async function addedView(entry) {
    let view = workspaces.get(entry.id);
    if (!view) {
      const root2 = await prepareStoreRoot({ id: entry.id, identity: entry.identity, urls: storeAddresses(entry.urls), storeRoot: null });
      view = workspaces.get(entry.id) ?? makeView({ id: entry.id, kind: "store", identity: entry.identity, urls: storeAddresses(entry.urls), root: root2 });
      view.storeRoot ??= root2;
    }
    if (!view.storeRoot) await prepareStoreRoot(view);
    if (!membersOf(view).length) view.review.useCheckout(view.storeRoot);
    return view;
  }
  async function forgetAddedView(id) {
    const view = workspaces.get(id);
    if (!view) return;
    const root2 = view.storeRoot;
    view.storeRoot = null;
    if (!membersOf(view).length) dropView(view);
    if (root2) {
      await forgetStoreWithoutCheckout(root2);
      await rm(root2, { recursive: true, force: true }).catch(() => {
      });
    }
  }
  const currentProject = (view) => projects.get(projectId(view.root)) ?? membersOf(view)[0] ?? null;
  async function placeProject(project) {
    project.placedGone = await folderGone(project.root);
    const found = await checkoutWorkspace(project.root);
    const previous2 = project.workspaceId;
    project.workspaceId = found.id;
    project.repository = found.repository;
    let view = workspaces.get(found.id);
    const addedEntry = added.list().find((entry) => entry.id === found.id);
    if (!view) view = makeView({ id: found.id, kind: found.kind, identity: found.identity, urls: [...addedEntry?.urls ?? []], root: project.root });
    if (addedEntry && !view.storeRoot) await prepareStoreRoot(view).catch(() => null);
    if (found.url !== null) view.urls = storeAddresses([...view.urls, found.url]);
    if (previous2 && previous2 !== found.id) pruneWorkspaces();
    return view;
  }
  function workspaceViews() {
    const now = Date.now();
    const addedEntries = added.list();
    const views = [...workspaces.values()].map((view) => {
      const members = membersOf(view);
      const entry = addedEntries.find((item) => item.id === view.id);
      view.urls = storeAddresses([...view.urls, ...entry?.urls ?? []]);
      return {
        id: view.id,
        kind: view.kind,
        identity: view.identity,
        urls: view.urls,
        root: view.root,
        members: members.map(({ root: root2, repository }) => ({ root: root2, repository })),
        live: members.some((project) => live(project, now)),
        lastSeen: Math.max(view.usedAt, ...members.map((project) => project.lastSeen)),
        added: Boolean(entry)
      };
    });
    for (const entry of addedEntries) {
      if (workspaces.has(entry.id)) continue;
      views.push({ id: entry.id, kind: "store", identity: entry.identity, urls: storeAddresses(entry.urls), root: null, members: [], live: false, lastSeen: addedUsage.get(entry.id) ?? 0, added: true });
    }
    return views;
  }
  async function viewOf(id) {
    const view = workspaces.get(id);
    if (view) return view;
    const entry = added.list().find((item) => item.id === id);
    return entry ? addedView(entry) : null;
  }
  async function checkoutsNaming(identity) {
    const id = storeWorkspaceId(identity);
    const registered = [...projects.values()].filter((project) => project.workspaceId === id).map((project) => project.root);
    const folder = await storeFolder(identity);
    const listed = (await listMachineCheckouts().catch(() => [])).filter((entry) => entry.store === folder).map((entry) => entry.path);
    return Promise.all([.../* @__PURE__ */ new Set([...registered, ...listed])].map(async (root2) => {
      const found = await checkoutWorkspace(root2).catch(() => null);
      return { path: root2, url: found?.identity === identity ? found.url : null };
    }));
  }
  async function keptStores() {
    const kept = [];
    for (const view of workspaceViews()) {
      if (view.kind === "store" && !view.identity.startsWith("file:")) kept.push({ identity: view.identity, folder: await storeFolder(view.identity) });
    }
    return kept;
  }
  function refuseChange(request, response) {
    if (!fromPage(request)) {
      sendJson(response, 403, { code: "origin_refused", message: "A change must come from the review page as JSON." });
      return true;
    }
    if (!writeSessions?.valid(request.headers["x-prism-write"])) {
      sendJson(response, 403, { code: "write_forbidden", message: READ_ONLY_NOTICE });
      return true;
    }
    return false;
  }
  const serverRelease = () => String(pluginVersion ?? "unknown");
  const harnessEnv = () => ({ ...process.env, PRISM_REVIEW_APP_DIR: stableFolder(directory) });
  let harnessChange = false;
  async function harnessListing() {
    const release = serverRelease();
    const setup = await settledHarnessSetup(directory);
    const entries = await listHarnesses({ release, directory, env: harnessEnv(), installed: setup.installed });
    const offer = setup.dismissed !== release && entries.some((entry) => entry.state === "other-release" && entry.change !== null);
    return { entries, answer: { release, updatedFrom: setup.updatedFrom, offer, harnesses: entries.map(shownHarness) } };
  }
  async function listHarnessPlugins(request, response) {
    await readBody(request);
    if (!writeSessions?.valid(request.headers["x-prism-write"])) {
      sendJson(response, 403, { code: "write_forbidden", message: READ_ONLY_NOTICE });
      return;
    }
    sendJson(response, 200, (await harnessListing()).answer);
  }
  async function readDesktop(response) {
    sendJson(response, 200, { openAtLogin: desktop.openAtLogin(), version: serverRelease(), running: await withRecordReads(() => runningSessions({ env: harnessEnv() })) });
  }
  async function changeDesktop(request, response) {
    if (refuseChange(request, response)) return;
    let body;
    try {
      body = await readJson(request);
    } catch {
      body = null;
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 || typeof body.openAtLogin !== "boolean") {
      sendJson(response, 400, { code: "invalid_request", message: "The request must be a JSON object of openAtLogin, true or false." });
      return;
    }
    await desktop.setOpenAtLogin(body.openAtLogin);
    sendJson(response, 202, {});
  }
  async function quitDesktop(request, response) {
    if (refuseChange(request, response)) return;
    await readBody(request);
    response.once("close", () => void desktop.quit());
    sendJson(response, 202, {});
  }
  async function harnessBody(request, response, valid, shape) {
    if (refuseChange(request, response)) return null;
    let body;
    try {
      body = await readJson(request);
    } catch {
      body = void 0;
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || !valid(body)) {
      sendJson(response, 400, { code: "invalid_request", message: shape });
      return null;
    }
    if (body.release !== serverRelease()) {
      sendJson(response, 409, { code: "release_changed", message: `This Prism runs release ${serverRelease()}, not release ${body.release}; read the harnesses again.` });
      return null;
    }
    return body;
  }
  async function alignHarnessPlugins(request, response) {
    const body = await harnessBody(request, response, (value) => Array.isArray(value.harnesses) && value.harnesses.length > 0 && value.harnesses.every((id) => typeof id === "string") && typeof value.release === "string", "The request must be a JSON object of harnesses, a list of harness ids, and release.");
    if (!body) return;
    const ids = [...new Set(body.harnesses)];
    const unknown = ids.find((id) => !harnessOf(id));
    if (unknown !== void 0) {
      sendJson(response, 400, { code: "unknown_harness", message: `Prism knows no harness ${unknown}.` });
      return;
    }
    const { entries } = await harnessListing();
    const chosen = ids.map((id) => entries.find((entry) => entry.id === id));
    const unchanged = chosen.find((entry) => entry.change === null);
    if (unchanged) {
      sendJson(response, 409, { code: "harness_unchanged", message: `Prism offers no change for ${unchanged.name} now.` });
      return;
    }
    if (harnessChange) {
      sendJson(response, 409, { code: "harness_change_running", message: "Prism is already changing a harness; wait until that change ends." });
      return;
    }
    harnessChange = true;
    try {
      const release = serverRelease();
      try {
        await confirmHarnessChange({ text: harnessChangeText({ release, harnesses: chosen.map(({ id, name, folder, change }) => ({ id, name, folder, commands: change.commands })) }), env: harnessEnv() });
      } catch (error) {
        if (!(error instanceof LaunchError)) throw error;
        sendJson(response, 409, { code: error.code, message: error.message });
        return;
      }
      const outcomes = await alignHarnesses({ entries: chosen, release, directory, env: harnessEnv() });
      const after = await listHarnesses({ release, directory, env: harnessEnv() });
      const results = outcomes.map((outcome) => resultOf(outcome, after.find((entry) => entry.id === outcome.id), release));
      for (const result of results) {
        if (result.outcome === "aligned") await recordAligned(directory, result.id, chosen.find((entry) => entry.id === result.id).folder, release).catch(() => null);
      }
      sendJson(response, 200, { results, listing: (await harnessListing()).answer });
    } finally {
      harnessChange = false;
    }
  }
  async function dismissHarnessOffer(request, response) {
    const body = await harnessBody(request, response, (value) => typeof value.release === "string", "The request must be a JSON object of release.");
    if (!body) return;
    await recordDismissed(directory, body.release);
    sendJson(response, 200, { offer: false });
  }
  async function addWorkspace(request, response) {
    if (refuseChange(request, response)) return;
    let body;
    try {
      body = await readJson(request);
    } catch (error) {
      sendJson(response, 400, { code: "invalid_request", message: error.message });
      return;
    }
    const create = body?.create;
    if (!body || typeof body !== "object" || Array.isArray(body) || body.confirmEmpty !== void 0 && typeof body.confirmEmpty !== "boolean" || create !== void 0 && (!create || typeof create !== "object" || Array.isArray(create))) {
      sendJson(response, 400, { code: "invalid_request", message: "The request must be a JSON object of url and, optionally, confirmEmpty true or false, or create, an object of name." });
      return;
    }
    try {
      const { identity, merged, created } = await added.add(body.url, { confirmEmpty: body.confirmEmpty === true, create: create === void 0 ? null : { name: create.name }, keptStores, seenUrls: (identity2) => workspaces.get(storeWorkspaceId(identity2))?.urls ?? [] });
      const id = storeWorkspaceId(identity);
      addedUsage.set(id, ++sequence);
      const view = await addedView(added.list().find((entry) => entry.id === id)).catch(() => workspaces.get(id) ?? null);
      if (view) view.usedAt = addedUsage.get(id);
      if (view) void followRegistrations(view, { now: true }).catch(() => {
      });
      const workspace = (await workspaceList()).find((entry) => entry.id === id);
      sendJson(response, 200, { workspace, merged, ...create === void 0 ? {} : { created } });
    } catch (error) {
      if (!error.status || !error.code) throw error;
      sendJson(response, error.status, { code: error.code, message: error.message });
    }
  }
  async function removeWorkspace(request, response, id) {
    if (refuseChange(request, response)) return;
    await readBody(request);
    if (!added.has(id)) {
      const listed = (await workspaceList()).find((entry) => entry.id === id);
      if (listed?.missing) {
        const view = workspaces.get(id);
        await forgetGoneCheckouts(view);
        if (view && workspaces.get(id) === view && !membersOf(view).length && !view.storeRoot) dropView(view);
        if (!(await workspaceList()).some((entry) => entry.id === id)) await code.dropWorkspace(id);
        sendJson(response, 200, { removed: true, clone: null, message: `${listed.name} is no longer listed. Its records and its store were not changed.` });
        return;
      }
      const known = Boolean(listed);
      sendJson(response, known ? 409 : 404, known ? { code: "workspace_not_added", message: "This workspace was not added from its store URL; it is listed while a checkout of it is registered." } : { code: "workspace_unknown", message: "No workspace has that id on this machine." });
      return;
    }
    await forgetGoneCheckouts(workspaces.get(id));
    await forgetAddedView(id);
    const removed = await added.remove(id, { checkoutsNaming });
    addedUsage.delete(id);
    if (!(await workspaceList()).some((entry) => entry.id === id)) await code.dropWorkspace(id);
    sendJson(response, 200, { removed: true, clone: removed.clone, message: removed.message });
  }
  async function workspaceList() {
    for (const project of projects.values()) {
      if (project.placedGone && !await folderGone(project.root)) await placeProject(project).catch(() => null);
    }
    return listWorkspaces(workspaceViews(), { urlOf: workspaceUrl });
  }
  async function forgetGoneCheckouts(view) {
    const members = view ? membersOf(view) : [];
    let forgot = 0;
    for (const project of members) {
      if (!await folderGone(project.root)) continue;
      projects.delete(project.id);
      forgot += 1;
    }
    if (forgot) await rememberProjects();
    return forgot;
  }
  const ownStoreFolder = (view) => storeFolder(view.identity, { ...process.env, PRISM_REVIEW_APP_DIR: directory });
  async function storeRegistrationsOf(view) {
    if (view.kind !== "store") return { remotes: /* @__PURE__ */ new Map(), unreadable: /* @__PURE__ */ new Set() };
    const folder = await ownStoreFolder(view);
    if (!await stat(folder).then((info) => info.isDirectory(), () => false)) return null;
    return readRegistrations(folder);
  }
  let listedAtStart = false;
  function sweepWhenFollowed() {
    if (!listedAtStart || closing) return;
    const listed = workspaceViews().map((entry) => workspaces.get(entry.id));
    if (!listed.every((view) => view?.followed && view.unreadable?.size === 0)) return;
    void code.sweep().catch(() => {
    });
  }
  function followRegistrations(view, { now = false } = {}) {
    if (now || !view.registrations || Date.now() - view.registrationsAt > workspaceFetchMs) {
      view.registrationsAt = Date.now();
      const kept = view.registrations;
      const following = storeRegistrationsOf(view).then(async (read) => {
        if (read === null) {
          view.registrationsKept = true;
          return kept ? await kept.catch(() => /* @__PURE__ */ new Map()) : /* @__PURE__ */ new Map();
        }
        view.registrationsKept = false;
        if (workspaces.get(view.id) !== view) return read.remotes;
        await code.sync(view.id, read.remotes, { keep: read.unreadable });
        view.unreadable = read.unreadable;
        view.followed = true;
        sweepWhenFollowed();
        const registrations = new Map(read.remotes);
        for (const name of read.unreadable) if (!registrations.has(name)) registrations.set(name, []);
        return registrations;
      });
      following.catch(() => {
        if (view.registrations === following) view.registrations = null;
      });
      view.registrations = following;
    }
    return view.registrations;
  }
  const REGISTRATION_CLOCK_MS = 2e3;
  async function registrationsNaming(view, repository) {
    const registrations = await followRegistrations(view);
    if (registrations.has(repository) || view.kind !== "store" || !portableRepositoryName(repository)) return registrations;
    const readAt = view.registrationsAt;
    const file = path.join(await ownStoreFolder(view), REPOSITORIES, `${repository}.json`);
    const recent = await stat(file).then((info) => info.mtimeMs >= readAt - REGISTRATION_CLOCK_MS, () => false);
    return recent ? followRegistrations(view, { now: true }) : registrations;
  }
  async function repositoryRemotes(view) {
    const remotes = view.kind === "store" ? new Map(await followRegistrations(view, { now: true })) : /* @__PURE__ */ new Map();
    for (const member of membersOf(view)) if (member.repository && !remotes.has(member.repository)) remotes.set(member.repository, []);
    return remotes;
  }
  async function setCode(request, response, view, encodedRepository) {
    if (refuseChange(request, response)) return;
    let repository;
    try {
      repository = decodeURIComponent(encodedRepository);
    } catch {
      await readBody(request);
      sendJson(response, 400, { code: "invalid_request", message: "The repository name in the address is not a valid percent-encoded name." });
      return;
    }
    let body;
    try {
      body = await readJson(request);
    } catch (error) {
      sendJson(response, 400, { code: "invalid_request", message: error.message });
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.enabled !== "boolean") {
      sendJson(response, 400, { code: "invalid_request", message: "The request must be a JSON object of enabled true or false." });
      return;
    }
    const remotes = (await repositoryRemotes(view)).get(repository);
    if (!remotes) {
      sendJson(response, 404, { code: "repository_unknown", message: "The workspace has no repository of that name." });
      return;
    }
    if (!body.enabled) {
      sendJson(response, 409, { code: "code_always_on", message: `Prism keeps a clone of every repository that the workspace's store registers, so the code content of ${repository} cannot be turned off.` });
      return;
    }
    if (!remotes.length && !view.unreadable?.has(repository)) {
      sendJson(response, 409, { code: "no_remote", message: `The store's registration of ${repository} lists no remote, so Prism has nothing to clone its code from.` });
      return;
    }
    try {
      sendJson(response, 200, { repository, code: await code.enable(view.id, repository) });
    } catch (error) {
      if (!error.status || !error.code) throw error;
      sendJson(response, error.status, { code: error.code, message: error.message });
    }
  }
  async function describeWorkspace(view) {
    return { id: view.id, name: await nameOfWorkspace(view), kind: view.kind, url: workspaceUrl(view.id) };
  }
  function deliverPendingNotices(viewedId, sendNotice) {
    const now = Date.now();
    for (const [id, pending] of pendingNotices) {
      if (pending.expiresAt <= now || id === viewedId) {
        pendingNotices.delete(id);
      } else {
        sendNotice("notice", pending.notice);
        pendingNotices.delete(id);
      }
    }
  }
  async function projectFor(projectRoot, { persist = true, restored: restored2 = false } = {}) {
    if (typeof projectRoot !== "string" || !path.isAbsolute(projectRoot)) {
      throw statusError(400, "The projectRoot must be an absolute path.");
    }
    const gone = restored2 && await folderGone(projectRoot);
    const root2 = gone ? path.resolve(projectRoot) : await realpath(projectRoot).catch(() => {
      throw statusError(400, "The projectRoot does not exist.");
    });
    if (!gone && !(await stat(root2)).isDirectory()) {
      throw statusError(400, "The projectRoot must be a directory.");
    }
    const id = projectId(root2);
    let project = projects.get(id);
    if (!project) {
      project = { id, root: root2, leases: /* @__PURE__ */ new Map(), lastSeen: ++sequence, workspaceId: null, repository: null, evidenceDirectories: [], intelligenceDirectories: [], recordStoreDirectories: [] };
      project.summary = projectSummary(project);
      projects.set(id, project);
      if (persist) await rememberProjects();
    }
    return project;
  }
  function grantOpen(acceptsGrant, now = Date.now(), { lease = true } = {}) {
    const connected = acceptsGrant ? writableViewerCount() : viewerCount();
    const open = connected === 0 && now - openGrantedAt >= OPEN_LEASE_MS;
    if (open && lease) openGrantedAt = now;
    return open;
  }
  function announce(project, view, url, name, acceptsGrant) {
    const notice = { projectId: project.id, name, projectRoot: project.root, url, at: (/* @__PURE__ */ new Date()).toISOString() };
    for (const other of workspaces.values()) {
      if (other !== view) other.review.notify("notice", notice);
    }
    const now = Date.now();
    const watched = viewerCount() > 0;
    const open = grantOpen(acceptsGrant, now);
    if (open || view.review.viewerCount() > 0) pendingNotices.delete(view.id);
    else if (!watched) pendingNotices.set(view.id, { notice, expiresAt: now + noticeMs });
    return open;
  }
  async function gateCount(root2) {
    if (!await stat(root2).then((info) => info.isDirectory(), () => false)) return null;
    return withRecordReads(() => loadAttention(root2)).then((attention) => attention.gateCount, () => null);
  }
  async function waitingItems() {
    const listed = /* @__PURE__ */ new Set();
    const waiting = [];
    for (const entry of await workspaceList()) {
      const view = await viewOf(entry.id).catch(() => null);
      if (!view?.root) continue;
      const attention = await withRecordReads(() => loadAttention(view.root)).catch(() => null);
      for (const item of attention?.needsYou ?? []) {
        const key = item?.type === "gate" ? `gate:${item.id}` : item?.type === "migration-question" ? `run:${item.run}/${item.group}` : null;
        if (!key || item.forMe === false) continue;
        const id = item.type === "gate" ? `gate:${item.initiative?.id ?? ""}/${item.id}` : `${entry.id}/${key}`;
        if (listed.has(id)) continue;
        listed.add(id);
        const files = item.files ?? [];
        const title = item.type === "gate" ? String(item.question ?? "") : `Format migration \xB7 ${files[0]?.path ?? item.label ?? ""}${files.length > 1 ? ` and ${files.length - 1} more` : ""}`;
        waiting.push({ id, title, project: entry.name, place: `w/${entry.id}/?artifact=attention&item=${encodeURIComponent(key)}` });
      }
    }
    return waiting;
  }
  function agentsPlace(checkout) {
    const project = [...projects.values()].find((entry) => entry.root === checkout);
    return project?.workspaceId ? `w/${project.workspaceId}/?artifact=agents` : null;
  }
  function projectSummary(project) {
    return {
      workspace: createCachedValue(() => readWorkspaceIdentity(project.root), { ttlMs: PROJECT_SUMMARY_MS.store }),
      // Checkouts whose records resolve to one store share their records, so the switcher lists them as one project.
      store: createCachedValue(() => describeRecordStore(project.root).then(async ({ kind, label, location }) => ({ kind, label, location, workspaceName: kind === "project" ? null : await readWorkspaceName(project.root) })).catch(() => null), { ttlMs: PROJECT_SUMMARY_MS.store }),
      gates: createCachedValue(() => gateCount(project.root), { ttlMs: PROJECT_SUMMARY_MS.gates }),
      indexing: createCachedValue(async () => (await readIndexingStatus(project.root, intelligenceDirectoriesOf(project)).catch(() => null))?.state ?? null, { ttlMs: PROJECT_SUMMARY_MS.indexing })
    };
  }
  function forgetSummary(project) {
    for (const value of Object.values(project.summary)) value.invalidate();
    recheckViews(project.root);
  }
  async function projectList(current) {
    const now = Date.now();
    const entries = await Promise.all([...projects.values()].map(async (project) => ({
      id: project.id,
      name: path.basename(project.root),
      workspace: await project.summary.workspace.get(),
      projectRoot: project.root,
      live: live(project, now),
      gates: await project.summary.gates.get().catch(() => null),
      store: await project.summary.store.get().catch(() => null),
      indexing: await project.summary.indexing.get().catch(() => null),
      url: workspaceUrl(project.workspaceId),
      lastSeen: project.lastSeen
    })));
    entries.sort((left, right) => Number(right.live) - Number(left.live) || right.lastSeen - left.lastSeen || left.name.localeCompare(right.name));
    return { current, projects: entries.map(({ lastSeen, ...entry }) => entry) };
  }
  async function mostRecentWorkspace() {
    const [chosen] = (await workspaceList()).sort((left, right) => Number(right.live) - Number(left.live));
    return chosen ?? null;
  }
  async function serveRoot(request, response, prefix, query) {
    const chosen = await mostRecentWorkspace();
    if (chosen) {
      const place = query.get("desktop");
      response.writeHead(302, { Location: `${prefix}/w/${chosen.id}/${place === null ? "" : `?${new URLSearchParams({ desktop: place })}`}`, "Cache-Control": "no-store" });
      response.end();
      return;
    }
    await servePageRoute(request, response, "/");
  }
  async function checkoutRedirect(project, rest, query, prefix) {
    const view = await placeProject(project);
    const kept = new URLSearchParams(query);
    const artifact = kept.get("artifact");
    if (artifact && view.kind === "store") kept.set("artifact", await storeTabRef(project.root, artifact));
    const search = kept.toString();
    return `${prefix}/w/${view.id}${rest}${search ? `?${search}` : ""}`;
  }
  async function serveMissing(request, response, prefix, message) {
    if (!wantsPage(request)) {
      send(response, 404, message);
      return;
    }
    const chosen = await mostRecentWorkspace();
    response.writeHead(302, { Location: chosen ? `${prefix}/w/${chosen.id}/?missing=project` : `${prefix}/`, "Cache-Control": "no-store" });
    response.end();
  }
  function freshNonce(nonce) {
    const now = Date.now();
    for (const [seen, at] of nonces) {
      if (now - at > NONCE_MS) nonces.delete(seen);
    }
    if (nonces.has(nonce)) return false;
    nonces.set(nonce, now);
    return true;
  }
  function withGrant(answer, acceptsGrant, { sessionStart = false } = {}) {
    if (answer.open && typeof show === "function") {
      show(withWriteGrant(answer.url, writeSessions.issueGrant()), { sessionStart });
      return { ...answer, ...acceptsGrant ? { open: false } : {}, shown: true };
    }
    return answer.open && acceptsGrant ? { ...answer, writeGrant: writeSessions.issueGrant() } : answer;
  }
  async function controlAnswer(request, route, text) {
    const lease = /^\/control\/projects\/([A-Za-z0-9_-]{1,64})$/.exec(route)?.[1];
    if (route === "/control/health" && request.method === "GET") {
      return { protocol: REVIEW_APP_PROTOCOL, pluginVersion, startedBy, pid: process.pid };
    }
    if (route === "/control/projects" && request.method === "GET") {
      return { projects: [...projects.values()].map((project) => ({ id: project.id, projectRoot: project.root, live: live(project) })) };
    }
    if (lease && request.method === "PUT") {
      const body = parseBody(text);
      checkDirectories(body);
      const project = await projectFor(body.projectRoot);
      await reportDirectories(project, body);
      forgetSummary(project);
      project.leases.set(lease, Date.now() + LEASE_MS);
      const view = await placeProject(project);
      await touch(project);
      return { projectId: project.id, workspaceId: view.id, url: view.review.reviewUrl([]) };
    }
    if (lease && request.method === "DELETE") {
      for (const project of projects.values()) project.leases.delete(lease);
      await rememberProjects();
      return {};
    }
    if (route === "/control/present" && request.method === "POST") {
      const body = parseBody(text);
      checkDirectories(body);
      const acceptsGrant = body.acceptsGrant === true;
      if (body.projectRoot === void 0) {
        return withGrant({ url: `http://127.0.0.1:${port}${viewerPrefix()}/`, open: body.open === true && grantOpen(acceptsGrant) }, acceptsGrant);
      }
      const project = await projectFor(body.projectRoot);
      await reportDirectories(project, body);
      forgetSummary(project);
      const view = await placeProject(project);
      const review = view.review;
      if (body.open === true && body.start === true) {
        await touch(project);
        return withGrant({ url: review.reviewUrl([]), open: grantOpen(acceptsGrant, Date.now(), { lease: !show }), session: review.getSession() }, acceptsGrant, { sessionStart: true });
      }
      if (body.open === true) {
        const tabs = normalizeTabs(body.tabs);
        const presented = await review.presentTabs(tabs, { from: project.root, ...Object.hasOwn(body, "group") ? { group: body.group } : {}, ...body.by && typeof body.by === "object" ? { by: body.by } : {} });
        await touch(project);
        const url = review.reviewUrl(tabs.length ? [presented.activeTab] : []);
        return withGrant({ url, open: announce(project, view, url, workspaceLabel(await readWorkspaceIdentity(project.root)), acceptsGrant), session: review.getSession() }, acceptsGrant);
      }
      if (body.tabs !== void 0) {
        await review.setOpenTabs(body.tabs, { from: project.root });
        await touch(project);
      }
      return { url: review.reviewUrl([]), open: false, session: await review.currentSession() };
    }
    const session = await sessions.answer(request.method, route, new URL(request.url, "http://127.0.0.1").searchParams, () => parseBody(text));
    if (session !== void 0) return session;
    if (route === "/control/runs" && request.method === "POST") {
      const body = parseBody(text);
      if (typeof body.projectRoot !== "string" || !path.isAbsolute(body.projectRoot)) throw statusError(400, "The projectRoot must be an absolute path.");
      const settings = body.settings ?? {};
      if (settings === null || typeof settings !== "object" || Array.isArray(settings) || Object.entries(settings).some(([name, value]) => !AGENT_HOST_SETTINGS.includes(name) || typeof value !== "string")) {
        throw statusError(400, `The settings must be an object of strings named among ${AGENT_HOST_SETTINGS.join(", ")}.`);
      }
      const root2 = await realpath(body.projectRoot).catch(() => {
        throw statusError(400, "The projectRoot does not exist.");
      });
      if (!await readRun(root2, body.run)) throw statusError(404, `No format migration run ${String(body.run)} exists in ${root2}.`);
      const env = { ...process.env };
      for (const name of AGENT_HOST_SETTINGS) delete env[name];
      void launchMigrationRun(root2, body.run, { env: { ...env, ...settings } }).catch((error) => log.warn("run_launch_failed", errorFields(error)));
      return {};
    }
    if (route === "/control/shutdown" && request.method === "POST") {
      const body = parseBody(text);
      const checked = body.successor === void 0 ? null : checkSuccessor(body.successor);
      if (checked?.reason !== void 0) throw statusError(400, successorRefusal(checked.reason));
      const successor = body.successor === void 0 ? null : path.resolve(body.successor);
      setImmediate(() => void close({ handoff: body.handoff === true || successor !== null, successor }));
      return {};
    }
    throw statusError(404, "Not found");
  }
  const controlAnswers = /* @__PURE__ */ new Set();
  async function handleControl(request, response, route) {
    const text = await readBody(request);
    const nonce = request.headers.origin === void 0 ? verifyRequest(controlToken, request.headers["x-prism-control"], request.method, request.url, text) : null;
    if (!nonce || !freshNonce(nonce)) {
      send(response, 403, "Forbidden");
      return;
    }
    let status = 200;
    let body;
    let answered = () => {
    };
    const answering = new Promise((resolve) => {
      answered = resolve;
    });
    controlAnswers.add(answering);
    response.once("close", () => {
      controlAnswers.delete(answering);
      answered();
    });
    try {
      body = JSON.stringify(await controlAnswer(request, route, text));
    } catch (error) {
      if (error.broken) {
        response.destroy();
        return;
      }
      status = error.status ?? 400;
      body = JSON.stringify({ message: error.message });
    }
    response.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Prism-Proof": proveResponse(controlToken, nonce, body)
    });
    response.end(body);
  }
  const SLOW_REQUEST_MS = 2e3;
  const routeOf = (request) => {
    let pathname;
    try {
      pathname = new URL(request.url, "http://127.0.0.1").pathname;
    } catch {
      return "<invalid>";
    }
    return pathname.startsWith(viewerPrefix()) ? `<viewer>${pathname.slice(viewerPrefix().length)}` : pathname.startsWith("/control/") ? pathname : "<other>";
  };
  const server = createServer((request, response) => withAnswerReader(null, () => withFetchlessReads(() => outsideToolCall(async () => {
    const started = performance.now();
    response.once("finish", () => {
      const ms = performance.now() - started;
      if (ms >= SLOW_REQUEST_MS && !isEventStream(response)) log.warn("slow_request", { method: request.method, route: routeOf(request), status: response.statusCode, ms: Math.round(ms) });
    });
    try {
      if (!isTrustedHost(request.headers.host)) {
        send(response, 403, "Unknown host");
        return;
      }
      const url = new URL(request.url, "http://127.0.0.1");
      if (url.pathname.startsWith("/control/")) {
        await handleControl(request, response, url.pathname);
        return;
      }
      const prefix = viewerPrefix();
      if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
        await serveOutsideSession(request, response, url.pathname);
        return;
      }
      if (url.pathname === prefix || url.pathname === `${prefix}/`) {
        await serveRoot(request, response, prefix, url.searchParams);
        return;
      }
      if (!url.pathname.startsWith(`${prefix}/`)) {
        send(response, 404, "Not found");
        return;
      }
      const route = url.pathname.slice(prefix.length);
      const inWorkspace = /^\/w\/([0-9a-f]{16})(\/.*)?$/.exec(route);
      if (inWorkspace) {
        const view = await viewOf(inWorkspace[1]);
        if (!view) {
          await serveMissing(request, response, prefix, "No workspace has that id on this machine.");
          return;
        }
        if (!inWorkspace[2]) {
          response.writeHead(308, { Location: `${prefix}${route}/${url.search}`, "Cache-Control": "no-store" });
          response.end();
          return;
        }
        const codeSwitch = /^\/api\/code\/([^/]+)$/.exec(inWorkspace[2]);
        if (codeSwitch && request.method === "PUT") {
          await setCode(request, response, view, codeSwitch[1]);
          return;
        }
        if (inWorkspace[2] === "/api/projects" && request.method === "GET") {
          send(response, 200, JSON.stringify(await projectList(currentProject(view)?.id ?? null)), "application/json; charset=utf-8");
          return;
        }
        await view.review.handle(request, response, inWorkspace[2], url);
        return;
      }
      const inCheckout = /^\/p\/([0-9a-f]{16})(\/.*)?$/.exec(route);
      if (inCheckout) {
        const project = projects.get(inCheckout[1]);
        if (!project) {
          await serveMissing(request, response, prefix, "Not found");
          return;
        }
        response.writeHead(308, { Location: await checkoutRedirect(project, inCheckout[2] || "/", url.searchParams, prefix), "Cache-Control": "no-store" });
        response.end();
        return;
      }
      if (route === "/api/workspaces" && request.method === "GET") {
        send(response, 200, JSON.stringify({ workspaces: await workspaceList() }), "application/json; charset=utf-8");
        return;
      }
      if (route === "/api/workspaces" && request.method === "POST") {
        await addWorkspace(request, response);
        return;
      }
      const removing = /^\/api\/workspaces\/([^/]+)$/.exec(route);
      if (removing && request.method === "DELETE") {
        await removeWorkspace(request, response, removing[1]);
        return;
      }
      if (route === "/api/write-session" && request.method === "POST") {
        await exchangeWriteGrant(request, response, writeSessions);
        return;
      }
      if (route === "/api/harnesses" && request.method === "GET") {
        await listHarnessPlugins(request, response);
        return;
      }
      if (route === "/api/harnesses/align" && request.method === "POST") {
        await alignHarnessPlugins(request, response);
        return;
      }
      if (route === "/api/harnesses/dismiss" && request.method === "POST") {
        await dismissHarnessOffer(request, response);
        return;
      }
      if (desktop && route === "/api/desktop" && request.method === "GET") {
        await readDesktop(response);
        return;
      }
      if (desktop && route === "/api/desktop" && request.method === "PUT") {
        await changeDesktop(request, response);
        return;
      }
      if (desktop && route === "/api/desktop/quit" && request.method === "POST") {
        await quitDesktop(request, response);
        return;
      }
      if (route === "/api/releases" && request.method === "GET") {
        send(response, 200, JSON.stringify(sessions.releases()), "application/json; charset=utf-8");
        return;
      }
      if (route === "/api/write-tab" && request.method === "POST") {
        await openWritableTab(request, response, openWriteTab, () => `http://127.0.0.1:${port}${viewerPrefix()}/`);
        return;
      }
      if (route === "/api/index" && request.method === "GET") {
        send(response, 200, JSON.stringify({ workspace: null, workspaces: (await workspaceList()).length, writeTab: true }), "application/json; charset=utf-8");
        return;
      }
      if (route !== "/review" && await servePageRoute(request, response, route)) return;
      send(response, 404, "Not found");
    } catch (error) {
      log.warn("request_failed", { method: request.method, route: routeOf(request), status: error.status ?? 400, ...errorFields(error) });
      if (response.headersSent) {
        response.destroy();
      } else {
        send(response, error.status ?? 400, error.message);
      }
    }
  }))));
  server.on("clientError", (error, socket) => {
    const pending = socket._httpMessage;
    if (pending && !pending.writableFinished && !pending.destroyed) {
      pending.once("close", () => socket.destroy());
      return;
    }
    const status = error.code === "HPE_HEADER_OVERFLOW" ? "431 Request Header Fields Too Large" : error.code === "ERR_HTTP_REQUEST_TIMEOUT" ? "408 Request Timeout" : "400 Bad Request";
    if (socket.writable) socket.end(`HTTP/1.1 ${status}\r
Connection: close\r
\r
`);
    socket.destroy();
  });
  let bound = false;
  const handedOffAt = Date.parse(previous?.handedOffAt);
  if (previous?.handoff === true && Date.now() - handedOffAt <= LOCK_STALE_MS) {
    try {
      await listen(server, previous.port);
      viewerToken = previous.viewerToken;
      bound = true;
    } catch (error) {
      if (error.code !== "EADDRINUSE" && error.code !== "EACCES") throw error;
    }
  }
  writeSessions = await createWriteSessions({ directory, restore: bound });
  openWriteTab = createWriteTabOpener({ writeSessions, openBrowser: browserOpener });
  const last = bound ? null : await readLastPort(directory);
  if (last) {
    try {
      await listen(server, last);
      bound = true;
    } catch (error) {
      if (error.code !== "EADDRINUSE" && error.code !== "EACCES") throw error;
    }
  }
  if (!bound) await listen(server, 0);
  port = server.address().port;
  await writeLastPort(directory, port).catch(() => {
  });
  const restored = await readProjectRoots(directory);
  const restoredEvidence = await readProjectDirectories(directory, "evidence");
  const restoredIntelligence = await readProjectDirectories(directory, "intelligence");
  const restoredRecords = await readProjectDirectories(directory, "records");
  for (const [index, root2] of restored.entries()) {
    const project = await projectFor(root2, { persist: false, restored: true }).catch(() => null);
    if (project) {
      project.lastSeen = restored.length - index;
      project.evidenceDirectories = restoredEvidence[root2] ?? [];
      project.intelligenceDirectories = restoredIntelligence[root2] ?? [];
      project.recordStoreDirectories = restoredRecords[root2] ?? [];
      useReportedStores(project);
      await placeProject(project).catch(() => null);
    }
  }
  for (const entry of added.list()) await addedView(entry).catch(() => null);
  pruneWorkspaces();
  listedAtStart = true;
  sweepWhenFollowed();
  sequence = restored.length;
  const saved = savedProjects();
  persisted = JSON.stringify([saved.roots, saved.directories]);
  if (typeof pluginVersion === "string") await noteStart(directory, pluginVersion).catch((error) => log.warn("harness_setup_unwritten", errorFields(error)));
  published = { protocol: REVIEW_APP_PROTOCOL, port, controlToken, viewerToken, pid: process.pid, pluginVersion, startedBy, startedAt: (/* @__PURE__ */ new Date()).toISOString() };
  await writeDiscovery(directory, published);
  if (arrival.moved) await markArrived(directory, arrival.moved).catch((error) => log.warn("server_move_unrecorded", errorFields(error)));
  async function republish() {
    if (closing || !published) return;
    const current = await readDiscovery(directory);
    if (current?.controlToken !== controlToken) await writeDiscovery(directory, published).catch(() => {
    });
  }
  const agentEnv = { ...process.env, PRISM_REVIEW_APP_DIR: stableFolder(directory) };
  void sweepUnusedVersions(agentEnv);
  const sweep = setInterval(() => {
    void sweepUnusedVersions(agentEnv);
    const now = Date.now();
    const busy = viewerCount() > 0 || sessions.count() > 0 || [...projects.values()].some((project) => live(project, now));
    if (busy) idleSince = now;
    else if (now - idleSince >= idleMs) void close({ handoff: false });
  }, SWEEP_MS);
  sweep.unref();
  close = ({ handoff = false, successor = null, move: target = null } = {}) => {
    closing ??= (async () => {
      clearInterval(sweep);
      log.info("review_app_stopping", { handoff, successor: successor !== null });
      await sessions.close();
      await Promise.race([Promise.allSettled([...controlAnswers]), new Promise((resolve) => setTimeout(resolve, ANSWER_FLUSH_MS))]);
      const fetches = [];
      for (const view of workspaces.values()) {
        fetches.push(view.watch.stop());
        view.review.closeViewers();
      }
      hub.close();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
      await Promise.all(fetches);
      await code.close();
      await recordSyncsEnded(SYNC_END_MS);
      if (ownsLock) {
        if (target && typeof pluginVersion === "string" && root !== null) {
          const record = { from: pluginVersion, to: target.release, folder: target.folder, at: (/* @__PURE__ */ new Date()).toISOString(), arrived: false, reason: null };
          await writeMoveRecord(directory, record).then(() => {
            move = record;
          }, (error) => log.warn("server_move_unrecorded", errorFields(error)));
        }
        if (handoff) await writeDiscovery(directory, { ...published, handoff: true, handedOffAt: (/* @__PURE__ */ new Date()).toISOString(), ...successor ? { successor } : {} }).catch(() => {
        });
        else await removeDiscovery(directory, controlToken).catch(() => {
        });
      }
      releaseLock();
      await lock.released();
    })();
    return closing;
  };
  return { port, instance, viewerUrl: `http://127.0.0.1:${port}${viewerPrefix()}/`, grantedUrl: (url) => withWriteGrant(url, writeSessions.issueGrant()), attention: waitingItems, agentsPlace, closed: stopped.then(() => closing), close, move: () => move && root !== null ? { record: move, root } : null };
}
export {
  startReviewApp
};
