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
import { createProjectReview, exchangeWriteGrant, fromPage, isTrustedHost, normalizeTabs, READ_ONLY_NOTICE, readBody, readJson, send, sendJson, serveOutsideSession, servePageRoute, storeTabRef, wantsPage } from "./review-server.mjs";
import { loadAttention, recheckViews } from "./workspace-model.mjs";
import { readWorkspaceIdentity, workspaceLabel } from "./workspace-identity.mjs";
import { createAddedWorkspaces, storeAddresses } from "./added-workspaces.mjs";
import { checkoutWorkspace, folderGone, listWorkspaces, nameOfWorkspace, storeFolder, storeWorkspaceId } from "./workspaces.mjs";
import { listMachineCheckouts } from "../workflow/machine-checkouts.mjs";
import { createWriteSessions, createWriteTabOpener } from "./write-sessions.mjs";
import { openBrowser } from "./browser-opener.mjs";
import { watchWorkspace, WORKSPACE_FETCH_MAX_MS, WORKSPACE_FETCH_MS } from "./workspace-sync.mjs";
import { codeFolder, createCodeClones, readRegistrations } from "./code-clones.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
import { createViewerHub, isEventStream } from "./viewer-hub.mjs";
import { createCachedValue } from "./cached-value.mjs";
import { sweepUnusedVersions } from "../session/agent-installs.mjs";
import { createPersonalSessions, type StartNote } from "./personal-sessions.mjs";
import { PLUGIN_ROOT } from "../plugin-root.mjs";
import { releaseKey } from "../installed-releases.mjs";
import { serverMovedNotice, serverNotMovedNotice } from "./plugin-releases.mjs";
import { markArrived, type MoveRecord, readArrival, writeMoveRecord } from "./release-move.mjs";
import { launchMigrationRun, readRun } from "../workflow/migration-runs.mjs";
import { AGENT_HOST_SETTINGS } from "./review-app-client.mjs";
import { checkSuccessor, successorRefusal } from "./successor.mjs";
import { alignHarnesses, harnessOf, listHarnesses, resultOf, shownHarness } from "./harness-plugins.mjs";
import { noteStart, recordAligned, recordDismissed, settledHarnessSetup } from "./harness-setup-record.mjs";
import { confirmHarnessChange, confirmHarnessUpdate, harnessChangeText, harnessUpdateText } from "../session/launch-confirmation.mjs";
import { LaunchError } from "../session/launch-records.mjs";
import { declinedRelease, failedInstalls, LOOKUP_TIMEOUT_MS, lookUpIfDue, lookupDue, newerRelease, planUpdate, readReleaseCheck, readUpdateRecord, recordUpdate, releaseLockHeld, releaseUpdatesSetting, remainingSteps, updateOffer, updateResult, withReleaseLock } from "../release-updates.mjs";

const LEASE_MS = 3 * 60 * 1000;
const IDLE_MS = 30 * 60 * 1000;
const SWEEP_MS = 30 * 1000;
const NONCE_MS = 2 * 60 * 1000;
const LOCK_RENEW_MS = 5 * 1000;
const LOCK_STALE_MS = APP_LOCK_STALE_MS;
const LOCK_TIMEOUT_MS = 1000;
// How long a stopping app waits for a store sync already running before it releases its lock.
const SYNC_END_MS = 10 * 1000;
const OPEN_LEASE_MS = 10 * 1000;
// A stopping server finishes writing the answers of the calls that ended for at most this long before it closes its connections.
const ANSWER_FLUSH_MS = 2000;
const STORAGE_DIRECTORY_LIMIT = 4;
const STORAGE_FIELDS = [["evidenceDirectory", "evidenceDirectories"], ["intelligenceDirectory", "intelligenceDirectories"], ["recordStoreDirectory", "recordStoreDirectories"]];
const NOTICE_MS = 60 * 1000;
const RECENT_LIMIT = 20;
// The empty folders that stand for no checkout, one per added workspace, through which the app reads and writes a store's clone when no checkout of it is registered.
const STORE_ROOTS = "store-roots";
// Every open tab lists the projects every few seconds, and reading one project's gates, store, and index state takes long on a large project, so the list keeps each.
// Agents record gates and build indexes in their own processes, which tell this app nothing, so those two are kept briefly.
// A checkout's store and name change only with its configuration, so they are kept longer, and a session that registers or presents the project renews them at once.
const PROJECT_SUMMARY_MS = { gates: 10 * 1000, indexing: 10 * 1000, store: 60 * 1000 };

function statusError(status: any, message: any) {
  return Object.assign(new Error(message), { status });
}

function parseBody(text: string) {
  if (!text) return {};
  try {
    return parseStoreJson(text);
  } catch {
    throw statusError(400, "The request body must be JSON.");
  }
}

async function listen(server: any, port: number) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

// Takes the app lock and keeps it until `stopped` settles; `held` rejects when another app holds it, and `released` settles once the lock file is gone.
// A start that finds a running app holding the lock gives up at once rather than wait out the timeout, so a stop of that app, which its
// caller means to leave no app running, is never followed by this start taking the lock it released.
function holdLock(directory: string, stopped: any, onRenew: any) {
  let released: any;
  const held = new Promise<void>((resolve, reject) => {
    released = withFileLock(lockBase(directory), () => {
      resolve();
      return stopped;
    }, undefined, { renew: true, abandonWhenUnrenewed: true, yieldToHolder: true, heartbeatMs: LOCK_RENEW_MS, staleMs: LOCK_STALE_MS, timeoutMs: LOCK_TIMEOUT_MS, onRenew });
    released.catch(reject);
  });
  return { held, released: () => released.catch(() => {}) };
}

// The review app serves every registered project of one user from one port, behind a lock that keeps it unique.
// Its record reads start no fetch, because its timed workspace watcher fetches for the pages it serves.
export function startReviewApp(options: any) {
  return withFetchlessReads(() => serveReviewApp(options));
}

async function serveReviewApp({ directory, openBrowser: browserOpener = openBrowser, pluginVersion = null, startedBy = "plugin", idleMs = IDLE_MS, noticeMs = NOTICE_MS, workspaceFetchMs = WORKSPACE_FETCH_MS, workspaceFetchMaxMs = WORKSPACE_FETCH_MAX_MS }: any = {}) {
  await prepareDirectory(directory);
  let releaseLock: any;
  const stopped = new Promise<any>((resolve) => { releaseLock = resolve; });
  let close: (options?: any) => Promise<any> = () => Promise.resolve();
  let ownsLock = true;
  const lock = holdLock(directory, stopped, (held: any) => {
    if (!held) {
      ownsLock = false;
      void close({ handoff: false });
    } else {
      void republish();
    }
  });
  await lock.held;

  // The real folder of this server's plugin, whose harness's newer release a server that a plugin started moves to.
  let root: string | null = null;
  try { root = realpathSync.native(PLUGIN_ROOT); } catch {}
  // A move to this release arrives once this server holds the lock and is ready to answer; a recent move to a newer release that did not
  // arrive is never taken in this process.
  const arrival = typeof pluginVersion === "string" ? await readArrival(directory, pluginVersion).catch((error) => {
    log.warn("server_move_unread", errorFields(error));
    return { moved: null, notMoved: null };
  }) : { moved: null, notMoved: null };
  const skip = new Set<string>();
  let startNote: StartNote | null = null;
  if (arrival.moved && root !== null) {
    const { from } = arrival.moved, folder = root;
    startNote = { text: (plugin) => serverMovedNotice({ from, to: pluginVersion, plugin, folder }), otherReleaseOnly: true };
  } else if (arrival.notMoved) {
    skip.add(releaseKey({ folder: arrival.notMoved.folder, release: arrival.notMoved.to }));
    const text = serverNotMovedNotice({ release: arrival.notMoved.to, reason: arrival.notMoved.reason ?? "it did not start", answering: String(pluginVersion) });
    startNote = { text: () => text, otherReleaseOnly: false };
  }
  // The move this server makes, once its stop recorded it, which its process completes after the server closed.
  let move: MoveRecord | null = null;

  const previous = await readDiscovery(directory);
  const controlToken = newCredential();
  const instance = randomBytes(8).toString("hex");
  const projects = new Map();
  // The workspaces of the registered checkouts, by workspace id, each with the one review that serves its page for every checkout of it.
  const workspaces = new Map();
  const nonces = new Map();
  // Presentations nobody could see yet, by presenting workspace id, handed to the next viewer of another workspace.
  const pendingNotices = new Map();
  const stores = new Map();
  // The workspaces a person added from a store URL, which stay listed until the person removes them, and when each one's own page was last opened.
  const added = await createAddedWorkspaces({ directory });
  // A blobless clone of each repository that a listed workspace's store registers, in the app folder's code/, which every workspace fetch also fetches.
  // Any fetch that moves a clone's branch tips, whether the workspace's own or one that a Code request started, changes the Code place's answers,
  // so the open pages of each workspace whose store registers that clone's repository hear of it and redraw.
  const code = await createCodeClones({ directory, onTipsMoved: (id: any) => workspaces.get(id)?.review?.notify("code", {}) });
  const addedUsage = new Map();
  let openGrantedAt = -Infinity;
  // Recency is a counter rather than a clock, so projects touched within one millisecond keep their order.
  let sequence = 0;
  let persisted: any = null;
  let viewerToken = newCredential();
  let port: any = null;
  let published: any = null;
  let idleSince = Date.now();
  let closing: any = null;
  // Whether the page runs a harness change, an alignment or an update, which holds a move of this server until it ends.
  let harnessChange = false;
  // One write session store serves every checkout's page, so a tab that switches checkouts keeps its write session.
  let writeSessions: any = null;
  // Opens a tab that can write for a read-only tab that asks, in the person's browser on this computer, which is the only one this app serves.
  let openWriteTab: any = null;
  // Every project's page is served from this one origin, so a browser holds one shared event stream for all its tabs, whatever project each shows.
  // A tab that joins or leaves the shared stream changes how many pages each workspace has connected, which its fetch timer follows.
  const hub = createViewerHub({ onChange: () => { for (const view of workspaces.values()) view.review.reportViewers(); } });

  const viewerPrefix = () => `/session/${viewerToken}`;

  // Each open session whose context names its project keeps that project live, as a project lease does, until the session ends or lapses.
  const sessionLease = (session: string) => `session:${session}`;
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
    holding: () => harnessChange,
    onLive: (session, projectDir, expiresAt, open) => {
      void projectFor(projectDir).then(async (project: any) => {
        // A session that ended while its project was looked up leaves no lease behind.
        if (!open()) return;
        project.leases.set(sessionLease(session), expiresAt);
        // A live session lists its project's workspace on the review page at once, as a project lease does.
        await placeProject(project).catch(() => null);
        await touch(project);
      }).catch(() => {});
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

  const membersOf = (view: any) => [...projects.values()].filter((project) => project.workspaceId === view.id);
  const workspaceViewers = (project: any) => workspaces.get(project.workspaceId)?.review.viewerCount() ?? 0;
  const workspaceUrl = (id: string) => `http://127.0.0.1:${port}${viewerPrefix()}/w/${id}/`;

  function live(project: any, now = Date.now()) {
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
    const reported = (field: string) => Object.fromEntries(ordered.filter((project) => project[field].length).map((project) => [project.root, project[field]]));
    return { roots: ordered.map(({ root }) => root), directories: { evidence: reported("evidenceDirectories"), intelligence: reported("intelligenceDirectories"), records: reported("recordStoreDirectories") } };
  }

  // Keeps at most RECENT_LIMIT projects that are neither live nor watched, and saves the projects most recent first whenever that changes.
  async function rememberProjects() {
    const now = Date.now();
    const idle = byRecency().filter((project) => !live(project, now) && workspaceViewers(project) === 0);
    for (const project of idle.slice(RECENT_LIMIT)) projects.delete(project.id);
    pruneWorkspaces();
    const { roots, directories } = savedProjects();
    const text = JSON.stringify([roots, directories]);
    if (text === persisted) return;
    persisted = text;
    await writeProjectRoots(directory, roots, directories).catch(() => {});
  }

  function storeAt(evidenceDirectory: any) {
    let store = stores.get(evidenceDirectory);
    if (!store) stores.set(evidenceDirectory, store = new ConservationStore(evidenceDirectory));
    return store;
  }

  // A project's evidence lives in the stores of the sessions that write it, which need not be the store of the process that launched this app.
  // Evidence ids are digests of immutable records, so a read may try every reported store; writes go to the most recently reported one.
  function evidenceStoreOf(project: any) {
    if (!project?.evidenceDirectories.length) return conservationStore;
    const reported = project.evidenceDirectories.map(storeAt);
    return {
      async get(...request: any[]) {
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
      registerCoordinationOutputs: (...request: any[]) => reported[0].registerCoordinationOutputs(...request),
      writeManaged: (...request: any[]) => reported[0].writeManaged(...request)
    };
  }

  // A remote record store resolves in the clone folder of the session that reported the project most recently, which need not be this app's host.
  function useReportedStores(project: any) {
    if (project.recordStoreDirectories.length) useManagedStores(project.root, project.recordStoreDirectories[0]);
  }

  // Sessions report where they keep evidence, index storage, and managed record-store clones, which depends on each host's plugin data directory.
  async function reportDirectories(project: any, body: any) {
    let changed = false;
    for (const [name, field] of STORAGE_FIELDS) {
      if (body[name] === undefined) continue;
      const resolved = path.resolve(body[name]);
      if (project[field][0] === resolved) continue;
      project[field] = [resolved, ...project[field].filter((known: any) => known !== resolved)].slice(0, STORAGE_DIRECTORY_LIMIT);
      changed = true;
    }
    useReportedStores(project);
    if (changed) await rememberProjects();
  }

  function checkDirectories(body: any) {
    for (const [name] of STORAGE_FIELDS) {
      if (body[name] !== undefined && (typeof body[name] !== "string" || !path.isAbsolute(body[name]))) {
        throw statusError(400, `The ${name} must be an absolute path.`);
      }
    }
  }

  // The app's own default storage comes last, so a project no session has reported yet still shows an index this host built.
  function intelligenceDirectoriesOf(project: any) {
    return [...(project?.intelligenceDirectories ?? []), nativeSemanticRuntime.directory];
  }

  async function touch(project: any) {
    project.lastSeen = ++sequence;
    await rememberProjects();
  }

  // A workspace keeps its review while a checkout of it is registered, a page of it is open, or a person added it, and reads through its most recent checkout once the one it read through left,
  // or, for an added workspace with no checkout left, through its store's clone alone.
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

  function useCheckout(view: any, project: any) {
    view.review.useCheckout(project.root);
  }

  function dropView(view: any) {
    view.review.closeViewers();
    // A workspace that leaves the list takes its clones with it, but for those another listed workspace's registration still names.
    void code.dropWorkspace(view.id).catch(() => {});
    void view.watch.stop();
    workspaces.delete(view.id);
    pendingNotices.delete(view.id);
  }

  // The store clone a workspace's page syncs: the managed clone of its network store when the checkout it reads through has Store sync on, or when it reads through no checkout; null otherwise.
  async function syncedClone(view: any) {
    if (view.kind !== "store" || view.identity.startsWith("file:")) return null;
    if (await isStoreWithoutCheckout(view.root)) return storeFolder(view.identity);
    const store = await recordStoreOf(view.root).catch(() => null);
    return store?.external && store.sync ? store.base : null;
  }

  // The one review of a workspace, read through root, with the fetch timer that its connected pages drive.
  function makeView({ id, kind, identity, urls, root }: { id: string; kind: any; identity: string; urls: any; root: string }) {
    const view: any = { id, kind, identity, urls, usedAt: addedUsage.get(id) ?? 0, review: null, watch: null, storeRoot: null, get root() { return this.review!.projectRoot; } };
    view.watch = watchWorkspace({ base: () => syncedClone(view), label: () => remoteLabel(view.urls[0]) ?? view.identity, intervalMs: workspaceFetchMs, maxMs: workspaceFetchMaxMs, fetchCode: async () => {
      // Each fetch follows the store's registrations, after the store's own sync, and then fetches every clone that no fetch holds now, without waiting on a remote;
      // a fetch that moves a branch tip raises the code event through the clones' onTipsMoved.
      // A first clone runs on its own from the registrations, and the fetch leaves out a clone that a fetch or clone holds now, so a remote that answers late holds no other repository.
      await followRegistrations(view, { now: true });
      await code.fetchAll(view.id);
    } });
    view.review = createProjectReview({ projectRoot: root, baseUrl: `http://127.0.0.1:${port}${viewerPrefix()}/w/${view.id}`, instance, appVersion: pluginVersion,
      onViewer: (sendNotice: any) => {
        view.usedAt = ++sequence;
        deliverPendingNotices(view.id, sendNotice);
      },
      // Every checkout of a workspace shows its page through this one review, so an applied action reaches every page of the workspace,
      // and an answered gate or a rebuild changes what the project list shows for each of its checkouts.
      onAction: (event: any) => {
        view!.review.notify("action", event);
        for (const member of membersOf(view)) {
          member.summary.gates.invalidate();
          member.summary.indexing.invalidate();
        }
      },
      evidenceStore: () => evidenceStoreOf(currentProject(view)), intelligenceDirectories: () => intelligenceDirectoriesOf(currentProject(view)), writeSessions, hub,
      openWriteTab: (url: string, reason: string | null) => openWriteTab(url, reason),
      workspace: { id: view.id, describe: () => describeWorkspace(view), sync: async () => await syncedClone(view) ? view!.watch.state() : null, viewers: (count: number) => view!.watch.viewers(count),
        // The workspace settings window reads and saves through the store's address the app lists the workspace by, its registrations, and the clones Prism keeps of them.
        settings: {
          address: () => (view.kind === "store" && view.urls[0] ? addressWithoutCredentials(view.urls[0]) : null),
          registrations: () => followRegistrations(view),
          state: async (repository: string) => (await registrationsNaming(view, repository)).has(repository)
            ? code.state(view.id, repository)
            : { state: "unreachable", message: `${repository} has no registration in this workspace's record store, so Prism keeps no clone of its code.` },
          clone: (repository: string) => code.settingsClone(view.id, repository),
          // Adding a repository clones it before its registration exists, and an add or a removal follows the registrations it wrote at once.
          add: (repository: string, remote: string) => code.add(view.id, repository, remote),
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
          state: async (repository: string) => (await registrationsNaming(view, repository)).has(repository)
            ? code.state(view.id, repository)
            : { state: "unreachable", message: `${repository} has no registration in this workspace's record store, so Prism keeps no clone of its code.`, branches: [], fetchedAt: null },
          tree: async (repository: string, folder: string) => { await followRegistrations(view); return code.tree(view.id, repository, folder); },
          branches: async (repository: string, owned: Iterable<string>, { waitMs = 0 }: { waitMs?: number } = {}) => { await followRegistrations(view); return code.branches(view.id, repository, owned, { freshMs: workspaceFetchMs, waitMs }); },
          file: async (repository: string, at: any) => { await followRegistrations(view); return code.file(view.id, repository, at); },
          defaultFile: async (repository: string, file: string) => { await followRegistrations(view); return code.defaultFile(view.id, repository, file); },
          defaultFiles: async (repository: string) => { await followRegistrations(view); return code.defaultFiles(view.id, repository); },
          reachable: async (repository: string, commit: string) => { await followRegistrations(view); return code.reachable(view.id, repository, commit); },
          branchesHolding: async (repository: string, commit: string) => { await followRegistrations(view); return code.branchesHolding(view.id, repository, commit); },
          blobs: async (repository: string, commit: string, paths: string[]) => { await followRegistrations(view); return code.blobs(view.id, repository, commit, paths); },
          components: async (repository: string) => { await followRegistrations(view); return code.components(view.id, repository); },
          contents: async (repository: string) => { await followRegistrations(view); return code.contents(view.id, repository); }
        } } });
    workspaces.set(view.id, view);
    // A workspace that is listed follows its store's registrations at once, so each registered repository's clone starts without any page or request.
    void followRegistrations(view, { now: true }).catch(() => {});
    return view;
  }

  // The folder that stands for no checkout of an added workspace, which reads and writes its store's clone, with the store's sync on for a network store.
  async function prepareStoreRoot(view: any) {
    if (view.storeRoot) return view.storeRoot;
    const root = path.join(directory, STORE_ROOTS, view.id);
    await mkdir(root, { recursive: true, mode: 0o700 });
    const base = await storeFolder(view.identity);
    const network = !view.identity.startsWith("file:");
    if (network) markManagedStore(base);
    await useStoreWithoutCheckout(root, { base, label: remoteLabel(view.urls[0]) ?? view.identity, sync: network });
    view.storeRoot = await realpath(root);
    return view.storeRoot;
  }

  // The review of an added workspace, made on first use, which reads through its store's clone until a checkout of it is registered.
  async function addedView(entry: any) {
    let view = workspaces.get(entry.id);
    if (!view) {
      const root = await prepareStoreRoot({ id: entry.id, identity: entry.identity, urls: storeAddresses(entry.urls), storeRoot: null });
      view = workspaces.get(entry.id) ?? makeView({ id: entry.id, kind: "store", identity: entry.identity, urls: storeAddresses(entry.urls), root });
      view.storeRoot ??= root;
    }
    if (!view.storeRoot) await prepareStoreRoot(view);
    if (!membersOf(view).length) view.review.useCheckout(view.storeRoot);
    return view;
  }

  // An added workspace stops reading through its store's clone once removed, and its page closes when no checkout of it is registered.
  async function forgetAddedView(id: string) {
    const view = workspaces.get(id);
    if (!view) return;
    const root = view.storeRoot;
    view.storeRoot = null;
    if (!membersOf(view).length) dropView(view);
    if (root) {
      await forgetStoreWithoutCheckout(root);
      await rm(root, { recursive: true, force: true }).catch(() => {});
    }
  }

  const currentProject = (view: any) => projects.get(projectId(view.root)) ?? membersOf(view)[0] ?? null;

  // The workspace a registered checkout belongs to, made with its review on first use; the store URL the checkout names joins the workspace's URLs in the order first seen.
  // A checkout placed while its folder is gone names no store it can read, so it is placed again once its folder is back.
  async function placeProject(project: any) {
    project.placedGone = await folderGone(project.root);
    const found = await checkoutWorkspace(project.root);
    const previous = project.workspaceId;
    project.workspaceId = found.id;
    project.repository = found.repository;
    let view = workspaces.get(found.id);
    // A workspace that a person added keeps the URLs it was added by first, in the order first seen, and keeps its store's clone to read through once its checkouts leave.
    const addedEntry = added.list().find((entry: any) => entry.id === found.id);
    if (!view) view = makeView({ id: found.id, kind: found.kind, identity: (found.identity as any), urls: [...(addedEntry?.urls ?? [])], root: project.root });
    if (addedEntry && !view.storeRoot) await prepareStoreRoot(view).catch(() => null);
    // A checkout's Store value can carry a token, which the workspace's URLs never list.
    if (found.url !== null) view.urls = storeAddresses([...view.urls, found.url]);
    if (previous && previous !== found.id) pruneWorkspaces();
    return view;
  }

  // Every workspace with a review, and each added workspace that no registered checkout serves, which reads its store's folder alone.
  function workspaceViews() {
    const now = Date.now();
    const addedEntries = added.list();
    const views = [...workspaces.values()].map((view) => {
      const members = membersOf(view);
      const entry = addedEntries.find((item: any) => item.id === view.id);
      view.urls = storeAddresses([...view.urls, ...(entry?.urls ?? [])]);
      return { id: view.id, kind: view.kind, identity: view.identity, urls: view.urls, root: view.root, members: members.map(({ root, repository }) => ({ root, repository })),
        live: members.some((project) => live(project, now)), lastSeen: Math.max(view.usedAt, ...members.map((project) => project.lastSeen)), added: Boolean(entry) };
    });
    for (const entry of addedEntries) {
      if (workspaces.has(entry.id)) continue;
      views.push({ id: entry.id, kind: "store", identity: entry.identity, urls: storeAddresses(entry.urls), root: null, members: [], live: false, lastSeen: addedUsage.get(entry.id) ?? 0, added: true });
    }
    return views;
  }

  // The review of a workspace id: a workspace with a review, or an added workspace, whose review is made on first use; null for an unknown id.
  async function viewOf(id: string) {
    const view = workspaces.get(id);
    if (view) return view;
    const entry = added.list().find((item: any) => item.id === id);
    return entry ? addedView(entry) : null;
  }

  // The checkouts on this machine that name a workspace's store, each as { path, url } with the store URL its configuration names:
  // its registered checkouts, then the machine's checkout list entries of its store folder.
  async function checkoutsNaming(identity: string) {
    const id = storeWorkspaceId(identity);
    const registered = [...projects.values()].filter((project) => project.workspaceId === id).map((project) => project.root);
    const folder = await storeFolder(identity);
    const listed = (await listMachineCheckouts().catch(() => [])).filter((entry) => entry.store === folder).map((entry) => entry.path);
    return Promise.all([...new Set([...registered, ...listed])].map(async (root) => {
      const found = await checkoutWorkspace(root).catch(() => null);
      return { path: root, url: found?.identity === identity ? found.url : null };
    }));
  }

  // The network stores this machine keeps for a workspace, which an added store joins when it shares their root commit.
  async function keptStores() {
    const kept = [];
    for (const view of workspaceViews()) {
      if (view.kind === "store" && !view.identity.startsWith("file:")) kept.push({ identity: view.identity, folder: await storeFolder(view.identity) });
    }
    return kept;
  }

  // A change to the app's own workspaces comes from the review page with its write session, as an action does.
  function refuseChange(request: any, response: any) {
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

  // The Prism plugin of each harness: the listing reads it with the page's write session, and a change or a dismissal comes from the
  // review page with it, as a change to the app's workspaces does. A change runs only after the person confirms it outside the browser.
  const serverRelease = () => String(pluginVersion ?? "unknown");
  const harnessEnv = () => ({ ...process.env, PRISM_REVIEW_APP_DIR: directory });
  const RELEASE_LOCK_HELD = "Prism is already looking up or installing a release; wait until that ends.";

  async function harnessListing() {
    const release = serverRelease();
    const setup = await settledHarnessSetup(directory);
    const entries = await listHarnesses({ release, directory, env: harnessEnv(), installed: setup.installed });
    const offer = setup.dismissed !== release && entries.some((entry) => entry.state === "other-release" && entry.change !== null);
    return { entries, answer: { release, updatedFrom: setup.updatedFrom, offer, harnesses: entries.map(shownHarness) } };
  }

  async function listHarnessPlugins(request: any, response: any) {
    await readBody(request);
    if (!writeSessions?.valid(request.headers["x-prism-write"])) {
      sendJson(response, 403, { code: "write_forbidden", message: READ_ONLY_NOTICE });
      return;
    }
    sendJson(response, 200, (await harnessListing()).answer);
  }

  // The newest stable release, which the page reads with its write session: it looks one up first when one is due under the person's
  // setting, and waits for a lookup that another process runs, at most as long as a lookup may take.
  async function releaseUpdatesListing() {
    const env = harnessEnv();
    const { setting, source } = await releaseUpdatesSetting(env);
    if (setting !== "off") {
      const until = Date.now() + LOOKUP_TIMEOUT_MS;
      const looking = (async () => {
        const run = await lookUpIfDue({ directory, env });
        while (run.busy && Date.now() < until && await releaseLockHeld(directory) && lookupDue(await readReleaseCheck(directory))) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      })().catch((error) => log.warn("release_lookup_failed", errorFields(error)));
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([looking, new Promise((resolve) => { timer = setTimeout(resolve, LOOKUP_TIMEOUT_MS); })]);
      clearTimeout(timer);
    }
    const record = await readReleaseCheck(directory);
    const newer = setting === "off" ? null : newerRelease({ latest: record?.latest ?? null, running: serverRelease(), declined: await declinedRelease(directory) });
    const updateRecord = await readUpdateRecord(directory);
    // Only the server that a plugin started retries, so only it lists what the failed harnesses report now.
    const installed = startedBy === "plugin" ? await failedInstalls({ record: updateRecord, release: newer ?? serverRelease(), directory, env }) : {};
    const update = updateOffer({ running: serverRelease(), newer, startedBy, record: updateRecord, installed, env: process.env });
    return { release: serverRelease(), setting, settingSource: source, checkedAt: record?.checkedAt ?? null, newer, failure: record?.failure ?? null, update, back: null };
  }

  async function listReleaseUpdates(request: any, response: any) {
    await readBody(request);
    if (!writeSessions?.valid(request.headers["x-prism-write"])) {
      sendJson(response, 403, { code: "write_forbidden", message: READ_ONLY_NOTICE });
      return;
    }
    sendJson(response, 200, await releaseUpdatesListing());
  }

  // The body of a change or a dismissal, or null after answering its refusal: a JSON object whose release is the server's.
  async function harnessBody(request: any, response: any, valid: (body: any) => boolean, shape: string) {
    if (refuseChange(request, response)) return null;
    let body;
    try { body = await readJson(request); } catch { body = undefined; }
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

  async function alignHarnessPlugins(request: any, response: any) {
    const body = await harnessBody(request, response, (value) => Array.isArray(value.harnesses) && value.harnesses.length > 0 && value.harnesses.every((id: unknown) => typeof id === "string") && typeof value.release === "string", "The request must be a JSON object of harnesses, a list of harness ids, and release.");
    if (!body) return;
    const ids: string[] = [...new Set<string>(body.harnesses)];
    const unknown = ids.find((id) => !harnessOf(id));
    if (unknown !== undefined) {
      sendJson(response, 400, { code: "unknown_harness", message: `Prism knows no harness ${unknown}.` });
      return;
    }
    const { entries } = await harnessListing();
    const chosen = ids.map((id) => entries.find((entry) => entry.id === id)!);
    const unchanged = chosen.find((entry) => entry.change === null);
    if (unchanged) {
      sendJson(response, 409, { code: "harness_unchanged", message: `Prism offers no change for ${unchanged.name} now.` });
      return;
    }
    // Checked and taken with no await between, so two requests never both change harnesses.
    if (harnessChange) {
      sendJson(response, 409, { code: "harness_change_running", message: "Prism is already changing a harness; wait until that change ends." });
      return;
    }
    harnessChange = true;
    try {
      const release = serverRelease();
      // The alignment holds the machine's release lock, as an update does, so no background install changes a harness beside it.
      const run = await withReleaseLock(directory, async () => {
        try {
          await confirmHarnessChange({ text: harnessChangeText({ release, harnesses: chosen.map(({ id, name, folder, change }) => ({ id, name, folder, commands: change!.commands })) }), env: harnessEnv() });
        } catch (error) {
          if (!(error instanceof LaunchError)) throw error;
          return { status: 409, body: { code: error.code, message: error.message } as any };
        }
        const outcomes = await alignHarnesses({ entries: chosen, release, directory, env: harnessEnv() });
        const after = await listHarnesses({ release, directory, env: harnessEnv() });
        const results = outcomes.map((outcome) => resultOf(outcome, after.find((entry) => entry.id === outcome.id), release));
        for (const result of results) {
          if (result.outcome === "aligned") await recordAligned(directory, result.id, chosen.find((entry) => entry.id === result.id)!.folder, release).catch(() => null);
        }
        return { status: 200, body: { results } as any };
      });
      if (!run.ran) {
        sendJson(response, 409, { code: "harness_change_running", message: RELEASE_LOCK_HELD });
        return;
      }
      if (run.value.status !== 200) {
        sendJson(response, run.value.status, run.value.body);
        return;
      }
      sendJson(response, 200, { ...run.value.body, listing: (await harnessListing()).answer });
    } finally {
      harnessChange = false;
    }
  }

  // Update installs the update's release into the harnesses the request names, or by default every harness with the Prism plugin, after
  // one confirmation outside the browser; each harness changes as an alignment changes it, a failure does not stop the next, and a retry
  // names the harness that failed. After the server moved to the release of an update that left harnesses failed, the update's release is
  // the server's own and only those harnesses are retried. It holds the machine's release lock, so no background install runs beside it.
  async function updateHarnessPlugins(request: any, response: any) {
    if (refuseChange(request, response)) return;
    let body;
    try { body = await readJson(request); } catch { body = undefined; }
    const validHarnesses = (value: unknown) => value === undefined || (Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === "string"));
    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.release !== "string" || !validHarnesses(body.harnesses)) {
      sendJson(response, 400, { code: "invalid_request", message: "The request must be a JSON object of release and, optionally, harnesses, a list of harness ids." });
      return;
    }
    const listing = await releaseUpdatesListing();
    if (!listing.update.offered) {
      sendJson(response, 409, { code: "update_not_offered", message: listing.update.reason ?? "Prism has no newer release to update to." });
      return;
    }
    const release = listing.update.release!;
    if (body.release !== release) {
      sendJson(response, 409, { code: "release_changed", message: `Prism updates to release ${release}, not release ${body.release}; read the release again.` });
      return;
    }
    const retrying = release === serverRelease();
    const failed = listing.update.retry.map(({ id }) => id);
    const ids: string[] | null = body.harnesses === undefined ? (retrying ? failed : null) : [...new Set<string>(body.harnesses)];
    const unknown = ids?.find((id) => !harnessOf(id));
    if (unknown !== undefined) {
      sendJson(response, 400, { code: "unknown_harness", message: `Prism knows no harness ${unknown}.` });
      return;
    }
    if (retrying && ids!.some((id) => !failed.includes(id))) {
      sendJson(response, 409, { code: "harness_not_failed", message: `Prism retries only the harnesses that the update to release ${release} left failed.` });
      return;
    }
    // Checked and taken with no await between, so two requests never both change harnesses.
    if (harnessChange) {
      sendJson(response, 409, { code: "harness_change_running", message: "Prism is already changing a harness; wait until that change ends." });
      return;
    }
    harnessChange = true;
    try {
      const run = await withReleaseLock(directory, async () => {
        const env = harnessEnv();
        const entries = await listHarnesses({ release, directory, env });
        const plan = planUpdate(entries, release, ids);
        const changing = plan.filter((item) => item.kind === "change");
        // A harness that already has the release no longer waits for a retry toward it.
        const cleared = plan.filter((item) => item.kind === "current").map(({ entry }) => entry.id);
        // A harness that fails before any command runs, such as one whose program can no longer run, is recorded failed like any other.
        const failedFirst = Object.fromEntries(plan.filter((item) => item.kind === "failed").map(({ entry, reason }) => [entry.id, reason!]));
        const failing = Object.keys(failedFirst).length > 0;
        if (changing.length === 0 && ((retrying && cleared.length > 0) || failing)) await recordUpdate(directory, { from: serverRelease(), to: release, cleared, failed: failedFirst });
        if (changing.length > 0) {
          const text = harnessUpdateText({
            release,
            harnesses: changing.map(({ entry }) => ({ name: entry.name, folder: entry.folder, commands: entry.change!.commands, remaining: remainingSteps(entry.id) })),
            previews: plan.filter((item) => item.kind === "preview").map(({ entry }) => ({ name: entry.name, folder: entry.folder, release: entry.plugin!.release }))
          });
          try {
            await confirmHarnessUpdate({ text, env });
          } catch (error) {
            if (!(error instanceof LaunchError)) throw error;
            return { status: 409, body: { code: error.code, message: error.message } };
          }
          await recordUpdate(directory, { from: serverRelease(), to: release, cleared, failed: failedFirst });
        }
        // Each harness that updated is recorded at once, so the record names it even when this server moves or stops before the last change ends.
        const changed = new Map<string, ReturnType<typeof updateResult>>();
        for (const item of changing) {
          const [outcome] = await alignHarnesses({ entries: [item.entry], release, directory, env });
          const [after] = await listHarnesses({ release, directory, env, only: [item.entry.id] });
          const result = updateResult(item, outcome ?? null, after, release);
          changed.set(item.entry.id, result);
          if (result.outcome === "updated") await recordUpdate(directory, { from: serverRelease(), to: release, harnesses: [result.id] });
          else await recordUpdate(directory, { from: serverRelease(), to: release, failed: { [result.id]: result.message } });
        }
        const results = plan.map((item) => changed.get(item.entry.id) ?? updateResult(item, null, undefined, release));
        return { status: 200, body: { results } };
      });
      if (!run.ran) {
        sendJson(response, 409, { code: "harness_change_running", message: RELEASE_LOCK_HELD });
        return;
      }
      if (run.value.status !== 200) {
        sendJson(response, run.value.status, run.value.body);
        return;
      }
      sendJson(response, 200, { ...run.value.body, listing: await releaseUpdatesListing() });
    } finally {
      harnessChange = false;
    }
  }

  async function dismissHarnessOffer(request: any, response: any) {
    const body = await harnessBody(request, response, (value) => typeof value.release === "string", "The request must be a JSON object of release.");
    if (!body) return;
    await recordDismissed(directory, body.release);
    sendJson(response, 200, { offer: false });
  }

  async function addWorkspace(request: any, response: any) {
    if (refuseChange(request, response)) return;
    let body;
    try { body = await readJson(request); } catch (error) { sendJson(response, 400, { code: "invalid_request", message: error.message }); return; }
    const create = body?.create;
    if (!body || typeof body !== "object" || Array.isArray(body) || (body.confirmEmpty !== undefined && typeof body.confirmEmpty !== "boolean")
      || (create !== undefined && (!create || typeof create !== "object" || Array.isArray(create)))) {
      sendJson(response, 400, { code: "invalid_request", message: "The request must be a JSON object of url and, optionally, confirmEmpty true or false, or create, an object of name." });
      return;
    }
    try {
      const { identity, merged, created } = await added.add(body.url, { confirmEmpty: body.confirmEmpty === true, create: create === undefined ? null : { name: create.name }, keptStores, seenUrls: (identity: string) => workspaces.get(storeWorkspaceId(identity))?.urls ?? [] });
      const id = storeWorkspaceId(identity);
      addedUsage.set(id, ++sequence);
      const view = await addedView(added.list().find((entry: any) => entry.id === id)).catch(() => workspaces.get(id) ?? null);
      if (view) view.usedAt = addedUsage.get(id);
      // Adding fetched the store, so the workspace's clones follow the registrations it holds now.
      if (view) void followRegistrations(view, { now: true }).catch(() => {});
      const workspace = (await workspaceList()).find((entry) => entry.id === id);
      sendJson(response, 200, { workspace, merged, ...(create === undefined ? {} : { created }) });
    } catch (error) {
      if (!error.status || !error.code) throw error;
      sendJson(response, error.status, { code: error.code, message: error.message });
    }
  }

  async function removeWorkspace(request: any, response: any, id: string) {
    if (refuseChange(request, response)) return;
    await readBody(request);
    if (!added.has(id)) {
      const listed = (await workspaceList()).find((entry) => entry.id === id);
      // A workspace whose every registered checkout is gone leaves the list with their registrations, and nothing else changes.
      if (listed?.missing) {
        const view = workspaces.get(id);
        await forgetGoneCheckouts(view);
        // A page of it that is open closes, since no checkout is left to read it through.
        if (view && workspaces.get(id) === view && !membersOf(view).length && !view.storeRoot) dropView(view);
        if (!(await workspaceList()).some((entry) => entry.id === id)) await code.dropWorkspace(id);
        sendJson(response, 200, { removed: true, clone: null, message: `${listed.name} is no longer listed. Its records and its store were not changed.` });
        return;
      }
      const known = Boolean(listed);
      sendJson(response, known ? 409 : 404, known
        ? { code: "workspace_not_added", message: "This workspace was not added from its store URL; it is listed while a checkout of it is registered." }
        : { code: "workspace_unknown", message: "No workspace has that id on this machine." });
      return;
    }
    // The page stops syncing the store's clone before the removal decides whether to delete it, and checkouts of it whose folders are gone leave with it.
    await forgetGoneCheckouts(workspaces.get(id));
    await forgetAddedView(id);
    const removed = await added.remove(id, { checkoutsNaming });
    addedUsage.delete(id);
    // A workspace that leaves the list takes its clones with it, but for those another listed workspace's registration still names.
    if (!(await workspaceList()).some((entry) => entry.id === id)) await code.dropWorkspace(id);
    sendJson(response, 200, { removed: true, clone: removed.clone, message: removed.message });
  }

  async function workspaceList() {
    for (const project of projects.values()) {
      if (project.placedGone && !(await folderGone(project.root))) await placeProject(project).catch(() => null);
    }
    return listWorkspaces(workspaceViews(), { urlOf: workspaceUrl });
  }

  // The registered checkouts of a workspace whose folders are gone leave the list and the saved projects; their records, stores, and clones stay as they are.
  async function forgetGoneCheckouts(view: any) {
    const members = view ? membersOf(view) : [];
    let forgot = 0;
    for (const project of members) {
      if (!(await folderGone(project.root))) continue;
      projects.delete(project.id);
      forgot += 1;
    }
    if (forgot) await rememberProjects();
    return forgot;
  }

  // The registrations of a workspace's store that its clones follow: remotes, each registered repository without removedAt, by name, with its remotes, and none without a store,
  // and unreadable, the repositories whose registration could not be read now; null while the store's folder in this app's folder is not there or its repositories/ cannot be read,
  // so a store that this machine has not cloned yet, or a read that failed, deletes no clone. The folder is this app's own,
  // whatever the environment names later, so a second app in the same process never makes this one read another app's stores.
  const ownStoreFolder = (view: any) => storeFolder(view.identity, { ...process.env, PRISM_REVIEW_APP_DIR: directory });
  async function storeRegistrationsOf(view: any): Promise<{ remotes: Map<string, string[]>; unreadable: Set<string> } | null> {
    if (view.kind !== "store") return { remotes: new Map(), unreadable: new Set() };
    const folder = await ownStoreFolder(view);
    if (!(await stat(folder).then((info) => info.isDirectory(), () => false))) return null;
    return readRegistrations(folder);
  }

  // Whether the app has made the review of every workspace it listed at its start, before which no workspace's registrations stand for all of them.
  let listedAtStart = false;
  // Once every listed workspace has followed its registrations, a clone in code/ that no entry names is one whose registration or workspace left, as while the app was stopped, and goes.
  // While any listed workspace's latest read found a registration that cannot be read, no clone goes, since that registration may name a clone that no entry names after a restart.
  function sweepWhenFollowed() {
    if (!listedAtStart || closing) return;
    const listed = workspaceViews().map((entry) => workspaces.get(entry.id));
    if (!listed.every((view) => view?.followed && view.unreadable?.size === 0)) return;
    void code.sweep().catch(() => {});
  }

  /**
   * Give a workspace's registrations to its clones, which starts the clone of each new one in the background and deletes the clone of one that left, answering the registrations:
   * at each workspace fetch, with now, and at a Code request when none did within the fetch interval, so a workspace that no page has open still follows its store.
   * A registration that cannot be read now keeps its entry and clone, and is answered without remotes.
   */
  function followRegistrations(view: any, { now = false }: { now?: boolean } = {}): Promise<Map<string, string[]>> {
    if (now || !view.registrations || Date.now() - view.registrationsAt > workspaceFetchMs) {
      view.registrationsAt = Date.now();
      const kept = view.registrations;
      const following = storeRegistrationsOf(view).then(async (read) => {
        // A repositories/ that cannot be read, or is a link, which is never followed, keeps the registrations read before, which the index lists in its place.
        if (read === null) {
          view.registrationsKept = true;
          return kept ? await kept.catch((): Map<string, string[]> => new Map()) : new Map<string, string[]>();
        }
        view.registrationsKept = false;
        // A view that left the list while its registrations were read changes no clone, so a late read never brings back a clone that the removal deleted.
        if (workspaces.get(view.id) !== view) return read.remotes;
        await code.sync(view.id, read.remotes, { keep: read.unreadable });
        view.unreadable = read.unreadable;
        view.followed = true;
        sweepWhenFollowed();
        const registrations = new Map(read.remotes);
        for (const name of read.unreadable) if (!registrations.has(name)) registrations.set(name, []);
        return registrations;
      });
      // A read that failed is not kept, so the next request reads the registrations again.
      following.catch(() => { if (view.registrations === following) view.registrations = null; });
      view.registrations = following;
    }
    return view.registrations;
  }

  // How far a registration's modification time may trail the latest read of the registrations and still count as written since, for file systems that keep times coarsely.
  const REGISTRATION_CLOCK_MS = 2000;
  // The registrations followed, read again at once when they lack the repository while the store holds its registration written since shortly before the latest read,
  // as one that a store sync just brought in, so the repository is never answered as unregistered until the next fetch interval;
  // a repository that the store does not register, such as one only a checkout names, or one whose registration is older, reads nothing again.
  async function registrationsNaming(view: any, repository: string) {
    const registrations = await followRegistrations(view);
    if (registrations.has(repository) || view.kind !== "store" || !portableRepositoryName(repository)) return registrations;
    const readAt = view.registrationsAt;
    const file = path.join(await ownStoreFolder(view), REPOSITORIES, `${repository}.json`);
    const recent = await stat(file).then((info) => info.mtimeMs >= readAt - REGISTRATION_CLOCK_MS, () => false);
    return recent ? followRegistrations(view, { now: true }) : registrations;
  }

  // The remotes that the store of a workspace registers for each repository, as the registrations followed now give them, the earlier ones while repositories/ cannot be read,
  // with an empty list for a repository whose registration cannot be read, or that only a registered checkout names.
  async function repositoryRemotes(view: any) {
    const remotes = view.kind === "store" ? new Map(await followRegistrations(view, { now: true })) : new Map<string, string[]>();
    for (const member of membersOf(view)) if (member.repository && !remotes.has(member.repository)) remotes.set(member.repository, []);
    return remotes;
  }

  // Prism keeps a clone of every registered repository, so turning a repository's code content on clones or fetches it now, and turning it off is refused and keeps the clone;
  // both change only the app's own state on this machine.
  // The repository's name is decoded only after the origin and write-session checks, so a malformed escape never answers a request those checks refuse.
  async function setCode(request: any, response: any, view: any, encodedRepository: any) {
    if (refuseChange(request, response)) return;
    let repository;
    try { repository = decodeURIComponent(encodedRepository); } catch {
      await readBody(request);
      sendJson(response, 400, { code: "invalid_request", message: "The repository name in the address is not a valid percent-encoded name." });
      return;
    }
    let body;
    try { body = await readJson(request); } catch (error) { sendJson(response, 400, { code: "invalid_request", message: error.message }); return; }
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
    // A registration that cannot be read lists no remote that Prism reads, and the clones answer it, as registration_unreadable when it had no entry.
    if (!remotes.length && !view.unreadable?.has(repository)) {
      sendJson(response, 409, { code: "no_remote", message: `The store's registration of ${repository} lists no remote, so Prism has nothing to clone its code from.` });
      return;
    }
    try {
      // The registrations were followed now, so a repository registered since the latest follow has its entry, and one whose remote changed clones from its new remote.
      sendJson(response, 200, { repository, code: await code.enable(view.id, repository) });
    } catch (error) {
      if (!error.status || !error.code) throw error;
      sendJson(response, error.status, { code: error.code, message: error.message });
    }
  }

  // The index names its workspace on every poll, so it reads only the name, never the gate counts and checkouts of the list.
  async function describeWorkspace(view: any) {
    return { id: view.id, name: await nameOfWorkspace(view), kind: view.kind, url: workspaceUrl(view.id) };
  }

  function deliverPendingNotices(viewedId: any, sendNotice: any) {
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

  // A restored project whose folder is gone, as on a drive that is not mounted, keeps its saved path, so it stays listed as missing until its folder is back or a person removes it.
  async function projectFor(projectRoot: string, { persist = true, restored = false }: any = {}) {
    if (typeof projectRoot !== "string" || !path.isAbsolute(projectRoot)) {
      throw statusError(400, "The projectRoot must be an absolute path.");
    }
    const gone = restored && await folderGone(projectRoot);
    const root = gone ? path.resolve(projectRoot) : await realpath(projectRoot).catch(() => { throw statusError(400, "The projectRoot does not exist."); });
    if (!gone && !(await stat(root)).isDirectory()) {
      throw statusError(400, "The projectRoot must be a directory.");
    }
    const id = projectId(root);
    let project = projects.get(id);
    if (!project) {
      // A new project starts as the most recent, so the recent limit never drops the project being registered.
      project = { id, root, leases: new Map(), lastSeen: ++sequence, workspaceId: null, repository: null, evidenceDirectories: [], intelligenceDirectories: [], recordStoreDirectories: [] };
      project.summary = projectSummary(project);
      projects.set(id, project);
      if (persist) await rememberProjects();
    }
    return project;
  }

  // Grants one browser open while no writable tab of any project is connected and no other open was granted within the open lease.
  // A client that does not declare acceptsGrant opens a tab that can never take a write session, so for it every connected tab counts, as before write sessions.
  function grantOpen(acceptsGrant: any, now = Date.now()) {
    const connected = acceptsGrant ? writableViewerCount() : viewerCount();
    const open = connected === 0 && now - openGrantedAt >= OPEN_LEASE_MS;
    if (open) openGrantedAt = now;
    return open;
  }

  // Answers whether the presenting session should open a browser, and tells every other project's tabs about the presentation.
  // A browser opens only while no tab of any project is connected, once per lease, so one window serves every project.
  function announce(project: any, view: any, url: any, name: string, acceptsGrant: any) {
    const notice = { projectId: project.id, name, projectRoot: project.root, url, at: new Date().toISOString() };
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

  // A project folder that is gone or records that cannot be read give an unknown count rather than a misleading zero.
  async function gateCount(root: string) {
    if (!(await stat(root).then((info) => info.isDirectory(), () => false))) return null;
    // A count read in the background is one burst of reads, so the store is brought in and synced once, not once for each record it reads.
    return withRecordReads(() => loadAttention(root)).then((attention: any) => attention.gateCount, () => null);
  }

  // The slow parts of one project's entry in the project list, each kept as PROJECT_SUMMARY_MS says.
  function projectSummary(project: any) {
    return {
      workspace: createCachedValue(() => readWorkspaceIdentity(project.root), { ttlMs: PROJECT_SUMMARY_MS.store }),
      // Checkouts whose records resolve to one store share their records, so the switcher lists them as one project.
      store: createCachedValue(() => describeRecordStore(project.root).then(async ({ kind, label, location }) => ({ kind, label, location, workspaceName: kind === "project" ? null : await readWorkspaceName(project.root) })).catch(() => null), { ttlMs: PROJECT_SUMMARY_MS.store }),
      gates: createCachedValue(() => gateCount(project.root), { ttlMs: PROJECT_SUMMARY_MS.gates }),
      indexing: createCachedValue(async () => (await readIndexingStatus(project.root, intelligenceDirectoriesOf(project)).catch(() => null))?.state ?? null, { ttlMs: PROJECT_SUMMARY_MS.indexing })
    };
  }

  // A session that registers or presents a project may have changed its configuration, records, or reported storage.
  function forgetSummary(project: any) {
    for (const value of Object.values<any>(project.summary)) value.invalidate();
    recheckViews(project.root);
  }

  async function projectList(current: any) {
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


  // The live workspace used most recently, else the workspace used most recently, else null.
  async function mostRecentWorkspace() {
    const [chosen] = (await workspaceList()).sort((left, right) => Number(right.live) - Number(left.live));
    return chosen ?? null;
  }

  // The app's root opens the live workspace used most recently, else the workspace used most recently, else the page without a workspace, which offers to add one.
  async function serveRoot(request: any, response: any, prefix: string) {
    const chosen = await mostRecentWorkspace();
    if (chosen) {
      response.writeHead(302, { Location: `${prefix}/w/${chosen.id}/`, "Cache-Control": "no-store" });
      response.end();
      return;
    }
    await servePageRoute(request, response, "/");
  }

  // An old checkout link opens the checkout's workspace at the same page, and an artifact that it names by the checkout's path keeps its place as its store location.
  async function checkoutRedirect(project: any, rest: any, query: any, prefix: string) {
    const view = await placeProject(project);
    const kept = new URLSearchParams(query);
    const artifact = kept.get("artifact");
    if (artifact && view.kind === "store") kept.set("artifact", await storeTabRef(project.root, artifact));
    const search = kept.toString();
    return `${prefix}/w/${view.id}${rest}${search ? `?${search}` : ""}`;
  }

  // A page of a workspace or checkout the app no longer lists opens the workspace used most recently with a notice, or the app's root, which offers to add one, when there is none,
  // so the person can choose another from its menu; a call from a page gets a plain refusal.
  async function serveMissing(request: any, response: any, prefix: string, message: any) {
    if (!wantsPage(request)) {
      send(response, 404, message);
      return;
    }
    const chosen = await mostRecentWorkspace();
    response.writeHead(302, { Location: chosen ? `${prefix}/w/${chosen.id}/?missing=project` : `${prefix}/`, "Cache-Control": "no-store" });
    response.end();
  }

  function freshNonce(nonce: string) {
    const now = Date.now();
    for (const [seen, at] of nonces) {
      if (now - at > NONCE_MS) nonces.delete(seen);
    }
    if (nonces.has(nonce)) return false;
    nonces.set(nonce, now);
    return true;
  }

  // A present answer that tells a presenting process that declared acceptsGrant to open a browser carries the one-time grant that process adds to the URL it opens.
  function withGrant(answer: any, acceptsGrant: any) {
    return answer.open && acceptsGrant ? { ...answer, writeGrant: writeSessions.issueGrant() } : answer;
  }

  async function controlAnswer(request: any, route: string, text: string) {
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
      // A present that names no checkout opens the app's root, which opens the workspace used most recently, from any folder.
      if (body.projectRoot === undefined) {
        return withGrant({ url: `http://127.0.0.1:${port}${viewerPrefix()}/`, open: body.open === true && grantOpen(acceptsGrant) }, acceptsGrant);
      }
      const project = await projectFor(body.projectRoot);
      await reportDirectories(project, body);
      forgetSummary(project);
      const view = await placeProject(project);
      const review = view.review;
      // A session start asks only whether to open a window, and leaves tabs and other projects' notices alone.
      if (body.open === true && body.start === true) {
        await touch(project);
        return withGrant({ url: review.reviewUrl([]), open: grantOpen(acceptsGrant), session: review.getSession() }, acceptsGrant);
      }
      if (body.open === true) {
        const tabs = normalizeTabs(body.tabs);
        const presented = await review.presentTabs(tabs, { from: project.root, ...(Object.hasOwn(body, "group") ? { group: body.group } : {}), ...(body.by && typeof body.by === "object" ? { by: body.by } : {}) });
        await touch(project);
        // The link names the presented page as the workspace's session names it, so it opens the same artifact through any checkout.
        const url = review.reviewUrl(tabs.length ? [presented.activeTab] : []);
        return withGrant({ url, open: announce(project, view, url, workspaceLabel(await readWorkspaceIdentity(project.root)), acceptsGrant), session: review.getSession() }, acceptsGrant);
      }
      if (body.tabs !== undefined) {
        await review.setOpenTabs(body.tabs, { from: project.root });
        await touch(project);
      }
      return { url: review.reviewUrl([]), open: false, session: await review.currentSession() };
    }
    const session = await sessions.answer(request.method, route, new URL(request.url, "http://127.0.0.1").searchParams, () => parseBody(text));
    if (session !== undefined) return session;
    // A session context launches no agent run itself: it names the run and its session's agent host settings, and this process launches it
    // with only those settings in place of its own, apart from the answer, as a check of its own would; a run that already has its session here starts none.
    if (route === "/control/runs" && request.method === "POST") {
      const body = parseBody(text);
      if (typeof body.projectRoot !== "string" || !path.isAbsolute(body.projectRoot)) throw statusError(400, "The projectRoot must be an absolute path.");
      const settings = body.settings ?? {};
      if (settings === null || typeof settings !== "object" || Array.isArray(settings) || Object.entries(settings).some(([name, value]) => !AGENT_HOST_SETTINGS.includes(name) || typeof value !== "string")) {
        throw statusError(400, `The settings must be an object of strings named among ${AGENT_HOST_SETTINGS.join(", ")}.`);
      }
      const root = await realpath(body.projectRoot).catch(() => { throw statusError(400, "The projectRoot does not exist."); });
      if (!(await readRun(root, body.run))) throw statusError(404, `No format migration run ${String(body.run)} exists in ${root}.`);
      const env: NodeJS.ProcessEnv = { ...process.env };
      for (const name of AGENT_HOST_SETTINGS) delete env[name];
      void launchMigrationRun(root, body.run, { env: { ...env, ...settings } }).catch((error: any) => log.warn("run_launch_failed", errorFields(error)));
      return {};
    }
    if (route === "/control/shutdown" && request.method === "POST") {
      const body = parseBody(text);
      // A successor is a plugin whose code the next start runs, so only a folder that is one, of this user's alone, is named.
      const checked = body.successor === undefined ? null : checkSuccessor(body.successor);
      if (checked?.reason !== undefined) throw statusError(400, successorRefusal(checked.reason));
      const successor = body.successor === undefined ? null : path.resolve(body.successor);
      setImmediate(() => void close({ handoff: body.handoff === true || successor !== null, successor }));
      return {};
    }
    throw statusError(404, "Not found");
  }

  // The control answers being written, which a stopping server finishes before it closes its connections.
  const controlAnswers = new Set<Promise<void>>();

  // Control requests must be signed with the control credential and never come from a page, and every answer proves the app knows it.
  async function handleControl(request: any, response: any, route: string) {
    const text = await readBody(request);
    const nonce = request.headers.origin === undefined ? verifyRequest(controlToken, request.headers["x-prism-control"], request.method, request.url, text) : null;
    if (!nonce || !freshNonce(nonce)) {
      send(response, 403, "Forbidden");
      return;
    }
    let status = 200;
    let body;
    let answered: () => void = () => {};
    const answering = new Promise<void>((resolve) => { answered = resolve; });
    controlAnswers.add(answering);
    response.once("close", () => { controlAnswers.delete(answering); answered(); });
    try {
      body = JSON.stringify(await controlAnswer(request, route, text));
    } catch (error) {
      // A hook that the server's stop ended answers its relay as a broken connection.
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

  // A request that takes longer than this is logged, by its route without the viewer credential, so a stalled app leaves a trace.
  // An event stream stays open while its page does, by design, so its length is no slowness and is not logged.
  const SLOW_REQUEST_MS = 2000;
  const routeOf = (request: any) => {
    let pathname;
    try { pathname = new URL(request.url, "http://127.0.0.1").pathname; } catch { return "<invalid>"; }
    return pathname.startsWith(viewerPrefix()) ? `<viewer>${pathname.slice(viewerPrefix().length)}` : pathname.startsWith("/control/") ? pathname : "<other>";
  };
  // A request answers a browser, never a tool call, so no store access in it moves a checkout's artifacts, even on a server that a tool call started.
  const server = createServer((request, response) => withFetchlessReads(() => outsideToolCall(async () => {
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
      const url = new URL((request.url as any), "http://127.0.0.1");
      if (url.pathname.startsWith("/control/")) {
        await handleControl(request, response, url.pathname);
        return;
      }
      const prefix = viewerPrefix();
      // An address without the current viewer credential, such as a tab from before a restart or the bare port, gets only the kit's files and the page that says so.
      if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
        await serveOutsideSession(request, response, url.pathname);
        return;
      }
      // The app's own address opens the project an agent used last, live or not, so the project menu is always one click away.
      if (url.pathname === prefix || url.pathname === `${prefix}/`) {
        await serveRoot(request, response, prefix);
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
        // The page's own links are relative to its folder, so a workspace's page always ends in a slash.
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
      if (route === "/api/release-updates" && request.method === "GET") {
        await listReleaseUpdates(request, response);
        return;
      }
      if (route === "/api/release-updates/update" && request.method === "POST") {
        await updateHarnessPlugins(request, response);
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
      // About Prism reads the server's release and starter and the sessions of another release, from any page of the app.
      if (route === "/api/releases" && request.method === "GET") {
        send(response, 200, JSON.stringify(sessions.releases()), "application/json; charset=utf-8");
        return;
      }
      // The page without a workspace reads only that it has none, and the page's own files, which every page shares.
      if (route === "/api/index" && request.method === "GET") {
        send(response, 200, JSON.stringify({ workspace: null, workspaces: (await workspaceList()).length }), "application/json; charset=utf-8");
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
  })));

  // A successor keeps the port and viewer credential only from a recent handed-off file and only on that same port, so a tab reconnects
  // after a replacement but a credential that a tab may have sent to another listener after a crash or long ago is never served again.
  // Bytes after a request that names no length, such as the body of a DELETE that Node's own client sends unframed, read as a malformed next request.
  // A response still being written for the request before them is finished first, and only then does the connection close, so that request keeps its answer.
  server.on("clientError", (error: any, socket: any) => {
    const pending = (socket as any)._httpMessage;
    if (pending && !pending.writableFinished && !pending.destroyed) {
      pending.once("close", () => socket.destroy());
      return;
    }
    const status = error.code === "HPE_HEADER_OVERFLOW" ? "431 Request Header Fields Too Large" : error.code === "ERR_HTTP_REQUEST_TIMEOUT" ? "408 Request Timeout" : "400 Bad Request";
    if (socket.writable) socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  });

  let bound = false;
  const handedOffAt = Date.parse((previous?.handedOffAt as any));
  if (previous?.handoff === true && Date.now() - handedOffAt <= LOCK_STALE_MS) {
    try {
      await listen(server, previous.port);
      viewerToken = previous.viewerToken;
      bound = true;
    } catch (error) {
      if (error.code !== "EADDRINUSE" && error.code !== "EACCES") throw error;
    }
  }
  // Only a successor that reuses the viewer credential accepts the write sessions its predecessor issued; any other start accepts none.
  writeSessions = await createWriteSessions({ directory, restore: bound });
  openWriteTab = createWriteTabOpener({ writeSessions, openBrowser: browserOpener });
  // A cold restart tries the last bound port, so the browser keeps the origin's permissions and storage, while the viewer credential is always new.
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
  port = (server!.address() as any).port;
  await writeLastPort(directory, port).catch(() => {});

  // The file lists projects most recent first, so a restarted app takes recency from its order.
  const restored = await readProjectRoots(directory);
  const restoredEvidence = await readProjectDirectories(directory, "evidence");
  const restoredIntelligence = await readProjectDirectories(directory, "intelligence");
  const restoredRecords = await readProjectDirectories(directory, "records");
  for (const [index, root] of restored.entries()) {
    const project = await projectFor(root, { persist: false, restored: true }).catch(() => null);
    if (project) {
      project.lastSeen = restored.length - index;
      project.evidenceDirectories = restoredEvidence[root] ?? [];
      project.intelligenceDirectories = restoredIntelligence[root] ?? [];
      project.recordStoreDirectories = restoredRecords[root] ?? [];
      useReportedStores(project);
      await placeProject(project).catch(() => null);
    }
  }
  // Every added workspace has its page from the start, read through a checkout of it or through its store's clone alone.
  for (const entry of added.list()) await addedView(entry).catch(() => null);
  pruneWorkspaces();
  listedAtStart = true;
  sweepWhenFollowed();
  sequence = restored.length;
  const saved = savedProjects();
  persisted = JSON.stringify([saved.roots, saved.directories]);

  // The record of harness setup notes the release of this start, and the release it was updated from, before any page reads it.
  if (typeof pluginVersion === "string") await noteStart(directory, pluginVersion).catch((error) => log.warn("harness_setup_unwritten", errorFields(error)));

  published = { protocol: REVIEW_APP_PROTOCOL, port, controlToken, viewerToken, pid: process.pid, pluginVersion, startedBy, startedAt: new Date().toISOString() };
  await writeDiscovery(directory, published);
  if (arrival.moved) await markArrived(directory, arrival.moved).catch((error) => log.warn("server_move_unrecorded", errorFields(error)));

  // A losing starter may have overwritten or removed the file, so the owner restores it at each lock renewal.
  async function republish() {
    if (closing || !published) return;
    const current = await readDiscovery(directory);
    if (current?.controlToken !== controlToken) await writeDiscovery(directory, published).catch(() => {});
  }

  // Earlier versions of registry agents that no launched session runs on any more are removed at start and on every sweep, so one
  // kept for a session goes even when the process that updated the agent, or the session's own supervisor, ended first.
  const agentEnv = { ...process.env, PRISM_REVIEW_APP_DIR: directory };
  void sweepUnusedVersions(agentEnv);
  const sweep = setInterval(() => {
    void sweepUnusedVersions(agentEnv);
    const now = Date.now();
    const busy = viewerCount() > 0 || sessions.count() > 0 || [...projects.values()].some((project) => live(project, now));
    if (busy) idleSince = now;
    else if (now - idleSince >= idleMs) void close({ handoff: false });
  }, SWEEP_MS);
  sweep.unref();

  // A stop is a restart for every open session: the listener and the sessions stay while the calls and hooks in progress end, which
  // the sessions answer, and every new hello, message, and hook is refused meanwhile, so a relay sends it to the next server.
  close = ({ handoff = false, successor = null, move: target = null }: any = {}) => {
    closing ??= (async () => {
      clearInterval(sweep);
      log.info("review_app_stopping", { handoff, successor: successor !== null });
      // Every session's process exits before the lock is released, so no store write of theirs outlives the server.
      // A stop that moves to another release ends each gate wait with a result to wait again, naming both releases; any other stop ends it as a restart.
      await sessions.close(target && typeof pluginVersion === "string" ? { move: { from: pluginVersion, to: target.release } } : {});
      await Promise.race([Promise.allSettled([...controlAnswers]), new Promise((resolve) => setTimeout(resolve, ANSWER_FLUSH_MS))]);
      const fetches = [];
      for (const view of workspaces.values()) {
        fetches.push(view.watch.stop());
        view.review.closeViewers();
      }
      hub.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      // The app ends once its fetches and the Git commands of its code clones have ended, so no Git process it started still holds a file that its caller removes, which Windows refuses.
      await Promise.all(fetches);
      await code.close();
      // A store sync that a page's write started ends before the lock is released too, within a bound, for the same reason.
      await recordSyncsEnded(SYNC_END_MS);
      // Only the lock holder touches the discovery file, so an app that lost its lock never removes the winner's.
      if (ownsLock) {
        // A move is recorded before the lock is released, so the server that takes the lock next finds it.
        if (target && typeof pluginVersion === "string" && root !== null) {
          const record: MoveRecord = { from: pluginVersion, to: target.release, folder: target.folder, at: new Date().toISOString(), arrived: false, reason: null };
          await writeMoveRecord(directory, record).then(() => { move = record; }, (error) => log.warn("server_move_unrecorded", errorFields(error)));
        }
        if (handoff) await writeDiscovery(directory, { ...published, handoff: true, handedOffAt: new Date().toISOString(), ...(successor ? { successor } : {}) }).catch(() => {});
        else await removeDiscovery(directory, controlToken).catch(() => {});
      }
      releaseLock();
      await lock.released();
    })();
    return closing;
  };

  // `move` names the move that this server's stop recorded, with the real folder of its plugin, for its process to complete once it closed.
  return { port, instance, viewerUrl: `http://127.0.0.1:${port}${viewerPrefix()}/`, closed: stopped.then(() => closing), close, move: () => move && root !== null ? { record: move, root } : null };
}
