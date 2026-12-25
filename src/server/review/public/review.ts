// @ts-ignore The build copies the vendored PlantUML runtime here, which has no type declarations.
import { renderToString } from "./vendor/plantuml.js";
import { renderView } from "./views/registry.js";
import { closeEvidence, openEvidence } from "./views/evidence.js";
import { ENTITY_LABELS, entityLabel, KNOWLEDGE_PAGES, parseEntityRef, recordKind, recordLabel, renderEntity } from "./views/entities.js";
import { createPalette } from "./views/palette.js";
import { formatBadgeElement, formatBanner, migratedNote } from "./views/format-marks.js";
import { highlight, highlightLines, languageOf } from "./views/highlight.js";
import { anchorTarget, decorateDocuments, HEADING_PREFIX, LINE_RANGE, linkTargets, markCurrentSection, renderText, revealInDocument } from "./views/markdown.js";
import { createLinkPreview } from "./views/preview.js";
import { createSidePanel } from "./views/side-panel.js";
import { createIndexingStatus } from "./views/indexing.js";
import { createRecordStoreStatus } from "./views/record-store.js";
import { openWorkspaceSettings } from "./views/workspace-settings.js";
import { connectionState, recordProbe, STOPPED_MESSAGE } from "./views/connection.js";
import { badgedIcon, notificationText, notifyControl, shouldNotify, signalTitle } from "./views/attention-signal.js";
import { missingNotice, nextMissingTabs, renderMissing } from "./views/missing-tab.js";
import { createPageBar } from "./views/page-bar.js";
import { openCodeFile, refreshCodePage, showsCodeFile } from "./views/code.js";
import { DEFAULT_PLACE, PLACES, placeNamed, placeOf } from "./views/places.js";
import { claimElement, createClaimIndex } from "./views/claim-index.js";
import { createAgentsMenu } from "./views/agents-menu.js";
import { DENSITIES, onPreferencesChange, preference, preferencesReady, savePreferences, setPreference, THEMES } from "./kit/preferences.js";
import { createActionList, currentReadOnlyReason, noteReadOnlyReason, offerWriteTab, onReadOnly, readOnlyNotice, shownActionEntries } from "./views/actions.js";
import { createCodingAgents } from "./views/coding-agents.js";
import { createHarnesses } from "./views/harnesses.js";
import { createDesktopApp } from "./views/desktop-app.js";
import { firstAdvised, startSettingsAdvice } from "./views/settings-advice.js";
import { artifactChangesView, artifactReviewHtml, mountArtifactReview, proposedBannerHtml, proposedChipHtml } from "./views/artifact-review.js";
import { migrationNotes, mountProposedBanner } from "./views/migration-notes.js";
import { migrationSourcesHtml, migrationTargetsHtml, mountMigrationSource } from "./views/migration-sources.js";
import { closeDocumentNotes, mountDocumentNotes } from "./views/document-notes.js";
import { approvalPanelHtml, mountApprovalPanel } from "./views/approval-panel.js";
import { themeDiagram } from "./kit/diagram-theme.js";
import { createWorkspaceForms } from "./views/workspace-forms.js";
import { currentPhase } from "./views/slice.js";
import { messageHtml, shortDate } from "./views/util.js";
import { LANES, laneHeading } from "./views/roadmap.js";
import { createPoller, deadline, POLL_DEADLINE_MS } from "./views/poller.js";
import { createEventRelay } from "./views/event-relay.js";
import { shippedHistoryHtml } from "./views/shipped-history.js";
import { bindViewLinks, requestClause, viewKind, viewNoteHtml } from "./views/design-views.js";
import { arrangeGroups } from "./views/tab-groups.js";
import { captureScroll, restoreScroll } from "./views/scroll-memory.js";

const project = document.getElementById("project");
const navRoot = document.getElementById("nav");
const sidebar = document.getElementById("sidebar");
const shell = document.getElementById("shell");
const navDrawer = document.getElementById("nav-drawer");
const drawerPlaces = document.getElementById("drawer-places");
const railDock = document.getElementById("rail-dock");
const shellRail = document.getElementById("rail");
const drawerRail = document.getElementById("drawer-rail");
const placeHead = document.getElementById("place-head");
const sidebarToggle = document.getElementById("sidebar-toggle");
const workspace = document.getElementById("workspace");
const appShell = document.getElementById("shell-body");
const connectionBanner = document.getElementById("connection");
const appGoneBanner = document.getElementById("app-gone");
const privateServerBanner = document.getElementById("private-server");
// A tab that cannot write says so once, across the top of the page, with why; dismissing it keeps it hidden in this page until the reason changes.
const readOnlyBanner = document.getElementById("read-only");
const readOnlyOpen = document.getElementById("read-only-open");
let readOnlyShown = "";
function showReadOnlyText(text: string, tone = "info") {
  document.getElementById("read-only-reason")!.innerHTML = escapeHtml(text).replace("prism review", "<code>prism review</code>");
  readOnlyBanner!.setAttribute("tone", tone);
}
onReadOnly((text) => {
  if (!readOnlyBanner || text === readOnlyShown) return;
  readOnlyShown = text;
  showReadOnlyText(text);
  setWriteTabButton(WRITE_TAB_OFFER);
  readOnlyBanner.hidden = false;
});

// A read-only tab on a review app that opens tabs in the person's browser offers a button that opens a new tab that can make changes, as prism review does.
// The new tab gets its own one-time link, which only the browser receives, so this tab stays read-only and says the person can close it.
const WRITE_TAB_OFFER = "Open a tab that can make changes";
const WRITE_TAB_OPENED = "Prism opened a new tab that can make changes, so you can close this one. If no tab appeared, your browser may be asking whether to continue.";
const WRITE_TAB_FAILED = "Prism could not open your browser, so run prism review in this project to get a tab that can make changes.";

function setWriteTabButton(text: string, busy = false) {
  readOnlyOpen?.setAttribute("text", text);
  readOnlyOpen?.toggleAttribute("disabled", busy);
}

function offerWriteTabButton(offered: boolean) {
  if (readOnlyOpen) readOnlyOpen.hidden = !offered;
  offerWriteTab(offered);
}

async function openWriteTab() {
  setWriteTabButton("Opening a tab…", true);
  const artifact = new URLSearchParams(location.search).get("artifact");
  const response = await appFetch("./api/write-tab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: currentReadOnlyReason(), ...(artifact ? { artifact } : {}) }) }).catch(() => null);
  const answer = response ? await response.json().catch(() => ({})) : {};
  if (response?.ok) {
    showReadOnlyText(WRITE_TAB_OPENED);
    setWriteTabButton("Open another tab");
  } else if (answer.code === "write_tab_too_soon") {
    setWriteTabButton(WRITE_TAB_OFFER);
    showToast(answer.message);
  } else {
    showReadOnlyText(WRITE_TAB_FAILED, "warning");
    setWriteTabButton("Try again");
  }
}
readOnlyOpen?.addEventListener("click", () => void openWriteTab());
const artifact = document.getElementById("artifact");
const toast = document.getElementById("toast");
const projectButton = document.getElementById("project-button");
const projectMenu = document.getElementById("project-menu");
const projectGates = document.getElementById("project-gates");
const projectTile = document.getElementById("project-tile");
const attentionButton = document.getElementById("attention-button");
const noticeBanner = document.getElementById("notice");
// The latest notice per presenting project; a notice only links, and the page changes project only when the user follows it.
const notices = new Map();
let projectListing = "";
let selectedPath = new URLSearchParams(location.search).get("artifact");
// The app sends a page of a project it no longer lists to the project used last, marked so this page says why; the mark leaves the address at once.
if (new URLSearchParams(location.search).get("missing") === "project") {
  document!.getElementById("missing-project")!.hidden = false;
  const kept = new URLSearchParams(location.search);
  kept.delete("missing");
  history.replaceState(history.state, "", `${location.pathname}${kept.size ? `?${kept}` : ""}${location.hash}`);
}
// The server keeps the session's open tabs for every window and for the agent: the selected tab, one preview tab that ordinary navigation replaces, and the tabs an agent presented.
let openTabs: any[] = [];
let previewTab: any = null;
let agentTabs: any[] = [];
// Named groups of open tabs, each { name, tabs, collapsed }, such as the tabs an agent presented for one piece of work.
let tabGroups: any[] = [];
let sessionRevision = 0;
// A replaced review app restarts revisions, so a snapshot from a new instance is accepted whatever its revision.
let sessionInstance: any = null;
// A page that reconnects to an app of another plugin version reloads, so it never runs old page code against a newer app.
let appVersion: any = null;
let sessionConnected = false;
// The origin's shared event stream, which one tab holds for every tab of the review app.
let relay: any = null;
// Reads the project's index again at once, set once the page has drawn its first index.
let refreshIndex: (() => unknown) | null = null;
// How often a page whose event stream is joined reads its index for what no record holds, how often it reads it while the stream is down, and how often shown action lists check their listing.
const INDEX_CHECK_MS = 5000;
const INDEX_UNJOINED_MS = 1500;
// Shown action lists are read again when the records change or an action is applied; this check covers what no record holds, such as a launched run,
// often while the event stream is down and seldom while it is joined, since a list read costs the server a read of every record it names.
const ACTION_CHECK_MS = 4500;
const ACTION_JOINED_MS = 30000;
// An open Code page reads every open folder's listing and its open file again when a fetch moved a repository's branch tips, when the place's work and branches change,
// and on an index check after the records changed; the other index checks read them again while the event stream is down, and otherwise every 30 s,
// since every listing costs the server a read of each repository's branches, and a fetch, a record, or the place's answer names every change they show.
const CODE_JOINED_MS = 30000;
let codeCheckedAt = 0;
let codeCheckAsked = false;

function codeCheckDue() {
  if (sessionConnected && !codeCheckAsked && Date.now() - codeCheckedAt < CODE_JOINED_MS) return false;
  codeCheckAsked = false;
  codeCheckedAt = Date.now();
  return true;
}
let saveQueue = Promise.resolve();
// A workspace's page names each store artifact by its store location, store:<location>, in its tabs, links, and URLs, never by a checkout's path:
// a checkout path that a record view or an older link names opens as the store artifact it names.
const STORE_REF = "store:";
const isStoreRef = (path: any) => typeof path === "string" && path.startsWith(STORE_REF);
let pathRefs = new Map();
const localTab = (tab: any) => typeof tab === "string" ? pathRefs.get(tab) ?? tab : tab;
const localTabs = (tabs: any) => Array.isArray(tabs) ? [...new Set(tabs.map(localTab))] : tabs;
// Every scope of the workspace's store that holds an artifact, each store artifact's scope label by ref, and the index's notes about the store.
let storeScopes: any[] = [];
let refScopes = new Map();
let storeNotes: any[] = [];
let storeSignature = "";
let codeRepositories = [];

function useStoreRefs(data: any) {
  pathRefs = new Map(Object.entries<any>(data.storeRefs ?? {}));
  storeScopes = Array.isArray(data.scopes) ? data.scopes : [];
  refScopes = new Map(Object.entries<any>(data.artifactScopes ?? {}).filter(([ref]) => isStoreRef(ref)));
  storeNotes = Array.isArray(data.notes) ? data.notes : [];
  // A workspace's code repositories, which the Library's Code page lists while there is one.
  codeRepositories = Array.isArray(data.repositories) ? data.repositories.map((repository: any) => repository.name) : [];
  storeSignature = JSON.stringify([storeScopes, storeNotes, [...refScopes.keys()].join("\n"), codeRepositories]);
}

// The scope filter narrows the store's artifacts to the chosen scope labels, or shows every scope while null, and the page keeps it in its URL's scopes parameter.
function readScopeFilter() {
  const labels = (new URLSearchParams(location.search).get("scopes") ?? "").split(",").map((label) => label.trim()).filter(Boolean);
  return labels.length ? new Set(labels) : null;
}
let scopeFilter = readScopeFilter();
const scopeShown = (label: string) => !scopeFilter || scopeFilter.has(label);

function withScopeFilter(url: any) {
  if (scopeFilter) url.searchParams.set("scopes", [...scopeFilter].join(","));
  else url.searchParams.delete("scopes");
  return url;
}

function setScopeFilter(labels: any) {
  scopeFilter = labels && labels.size ? labels : null;
  const url = withScopeFilter(new URL(location.href));
  history.replaceState(history.state, "", `${url.pathname}${url.search}`);
  renderNavigation();
  // A Knowledge page lists only the chosen scopes' records, so the open one draws again.
  if (["requirements", "decisions", "glossary", "knowledge"].includes(parseEntityRef(selectedPath ?? "")?.kind)) void showArtifact(selectedPath);
}

// A session snapshot with every store artifact named as the page opens it.
function localSession(snapshot: any) {
  const named = { ...snapshot };
  for (const key of ["openTabs", "agentTabs", "missingTabs"]) if (Object.hasOwn(snapshot, key)) named[key] = localTabs(snapshot[key]);
  for (const key of ["activeTab", "previewTab"]) if (Object.hasOwn(snapshot, key)) named[key] = localTab(snapshot[key]);
  return named;
}
let lastSnapshot = "";
// The path whose view the workspace shows, and each visited page's scroll position, so a refresh or a return keeps the reader's place.
let renderedPath: any = null;
let rebuilding = false;
const scrollPositions = new Map();
// A refresh of the shown page that waits while an overlay open in it, such as an initiative's Settings dialog, would close as the page is replaced,
// and a build that finished while one was open, which replaces the page once the overlay closes.
let refreshHeld = false;
let heldBuild: any = null;
let probes = { failures: 0, failingSince: null };
// Live, retrying, or stopped: a stopped page keeps checking, and it returns to live when the same app or a handed-off successor answers.
let connection = "live";
// A link to a heading in another document scrolls there once that document has rendered.
let pendingAnchor: any = null;
// A text match chosen in the palette is highlighted once its document has rendered.
let pendingFind: any = null;
let availableArtifacts = new Set();
// Prism's own records and documents, which are named by title and kind; every other repository file is named by its path.
let prismRecords = new Set();
// Open pages whose file was moved or deleted, or whose entity no longer resolves, as the server's snapshot reports them.
let missingTabs = new Set();
// Attention's kinds in the sidebar's order, each with its icon; every kind shows its count, also at 0.
const ATTENTION_KINDS = [
  ["questions", "Questions", "gate"],
  ["findings", "Review findings", "eye"],
  ["failed", "Failed verifications", "flask"],
  ["blocked", "Blocked work", "warning"],
  ["ready", "Ready to ship", "check-circle"],
  ["problems", "Problems", "warning"],
  ["formats", "Format findings", "document"]
];
// The row of By work that shows the initiatives past the first few; choosing it shows or hides them below it.
const ATTENTION_MORE = "attention:more";
let attentionMoreOpen = false;

let navigation = { attention: {}, glossary: {}, diagnostics: [], index: [], initiatives: [] };
let currentContext: any = null;
let contextSnapshot = "";
let palette: any;
let linkPreview: any;
let sidePanel: any;
let panelPreview;
let pageBar: any;
let claimIndex: any;
let agentsMenu: any;
const viewStates = new Map();
// The side panel's own view state per document, apart from its tab's, so each keeps its open notes, composers, and unsent text.
const panelStates = new Map();
// The store document whose notes each place shows, so a note action in one place draws the other again at once when both show the same document.
const notesShown: { page: string | null; panel: string | null } = { page: null, panel: null };

// After a note action applied in the tab or the panel, the other place reads the document again when it shows the same one, without waiting for the next check;
// each read draws again only when the document or its notes changed.
function noteChanged(from: "page" | "panel", path: string) {
  if (from === "panel" && notesShown.page === path && selectedPath === path) void showArtifact(path);
  if (from === "page" && notesShown.panel === path && sidePanel?.isOpen()) void sidePanel.refresh();
}
const treeToggles = new Map();

// Every request has a deadline, so a request the browser holds back for want of a free connection fails and shows the connection banner instead of freezing the page.
// A restarted app gives every link a new credential and refuses calls with the old one, so a page loaded before the restart reloads
// into the page that says its link no longer works, instead of staying on screen while every action fails.
let expiredLink = false;

function appFetch(url: string, options: any = {}) {
  const { deadlineMs, ...rest } = options;
  return fetch(url, { signal: deadline(deadlineMs), ...rest }).then((response) => {
    if (response.status === 404 && response.headers.get("X-Prism-Link") === "expired" && !expiredLink) {
      expiredLink = true;
      location.reload();
    }
    // A write the review app refuses although it carried this tab's write session means the session ended, so the tab stops offering changes it cannot make.
    if (response.status === 403 && rest.headers?.["X-Prism-Write"]) {
      void response.clone().json().then((answer) => { if (answer?.code === "write_forbidden") endWriteSession(); }, () => {});
    }
    return response;
  });
}

function samePaths(left: any, right: any) {
  return left.length === right.length && left.every((path: any, index: number) => path === right[index]);
}

function welcome() {
  renderedPath = null;
  document.body.classList.remove("has-maximized");
  const empty = document.createElement("prism-empty-state");
  empty.className = "welcome";
  empty.setAttribute("heading", "Nothing is open");
  empty.append(element("p", "", "Choose Attention, the roadmap, or a library section, or press Ctrl K to jump."));
  writeArtifact("");
  artifact!.replaceChildren(empty);
  setBusy(false);
}

// The page of a workspace whose folder is gone says so in place of its records, offers to remove it from the list,
// and loads again by itself once the folder is back, as when its drive is mounted again.
let folderMissingShown = false;
function showFolderMissing(entry: any) {
  if (folderMissingShown && !entry?.missing) {
    location.reload();
    return;
  }
  if (!entry?.missing || folderMissingShown) return;
  folderMissingShown = true;
  renderedPath = null;
  document.body.classList.remove("has-maximized");
  pageBar?.setActions([]);
  const empty = document.createElement("prism-empty-state");
  empty.className = "welcome";
  empty.dataset.folderMissing = "";
  empty.setAttribute("heading", "Folder missing");
  const where = element("p", "", entry.missingCheckouts.join(", "));
  where.dataset.codeSubject = "";
  const actions = element("div", "welcome-actions");
  actions.append(emptyStateButton("Remove from the list", () => void removeListedWorkspace(entry), "default"));
  empty.append(
    where,
    element("p", "", "Prism cannot find this project's folder. It opens here again by itself once the folder is back, as when its drive is connected again."),
    element("p", "", "Remove takes it off this list only. Its records and its store stay as they are, and a Prism session started in the folder lists it again."),
    actions
  );
  writeArtifact("");
  artifact!.replaceChildren(empty);
  setBusy(false);
}

// The page of a workspace whose folder is gone, which the app lists by this page's address: it names the workspace, keeps the workspace menu,
// and reads the list again every few seconds, so the page loads by itself once the folder is back.
async function openFolderMissing() {
  const listed = await fetch(`${appRoot}api/workspaces`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null, () => null);
  const entry = listed?.workspaces?.find((item: any) => new URL(item.url, location.href).pathname === location.pathname);
  if (!entry?.missing) return false;
  thisWorkspace = { id: entry.id };
  project!.replaceChildren(element("span", "project-label-text project-workspace", entry.name));
  projectTile!.setAttribute("name", entry.name);
  document.title = `${entry.name} · Prism`;
  watchWorkspaceMenu();
  showFolderMissing(entry);
  void refreshProjects();
  setInterval(() => void refreshProjects(), 5000);
  return true;
}

// A button of an empty state that runs one action.
function emptyStateButton(text: string, onClick: any, variant = "primary") {
  const button = document.createElement("prism-button");
  button.setAttribute("variant", variant);
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

// The app's root without a workspace: the page offers to add one from its store address, and opens the first workspace as soon as the app lists one.
function showNoWorkspace() {
  renderedPath = null;
  project!.textContent = "No workspace";
  document.title = "Prism review";
  projectButton!.removeAttribute("disabled");
  watchWorkspaceMenu();
  void refreshProjects();
  const empty = document.createElement("prism-empty-state");
  empty.className = "welcome";
  empty.setAttribute("heading", "No workspace yet");
  const actions = element("div", "welcome-actions");
  actions.append(emptyStateButton("Add a workspace", () => workspaceForms().openAdd()));
  empty.append(
    element("p", "", "A workspace is one record store with every checkout and repository that shares it, or a project that keeps its records itself."),
    element("p", "", "Add one from its store's address, or start a Prism session in one of its projects; it opens here as soon as it is added."),
    actions
  );
  writeArtifact("");
  artifact!.replaceChildren(empty);
  setBusy(false);
  const check = async () => {
    const listed = await fetch(`${appRoot}api/workspaces`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null, () => null);
    if (listed?.workspaces?.length) location.reload();
    else setTimeout(check, 5000);
  };
  setTimeout(check, 5000);
}

// An added workspace that no registered checkout serves: its page names it and says where its records open, and offers to remove it.
// The forms that add and remove the app's workspaces, made once the page first needs them.
let forms = null;
function workspaceForms() {
  forms ??= createWorkspaceForms({
    appRoot,
    writeHeaders,
    canWrite: () => Boolean(writeSession()),
    confirm: confirmAction,
    toast: (message: any, options: any) => showToast(message, options),
    open: (url: string, notice: any) => openWithNotice(url, notice),
    added: () => void (projectPoller ? projectPoller.now() : refreshProjects())
  });
  return forms;
}

// A notice that a page leaves for the page it opens, such as what a removal did with a store's clone, which the next page of this tab shows once.
const NOTICE_KEY = "prism-review-notice";
function openWithNotice(url: any, notice: any) {
  try { sessionStorage.setItem(NOTICE_KEY, JSON.stringify(notice)); } catch { /* The next page then shows no notice. */ }
  if (new URL(url, location.href).href === location.href) location.reload();
  else location.href = url;
}

function showLeftNotice() {
  let notice = null;
  try {
    notice = JSON.parse(sessionStorage.getItem(NOTICE_KEY) ?? "null");
    sessionStorage.removeItem(NOTICE_KEY);
  } catch { /* A notice that cannot be read is dropped. */ }
  if (typeof notice?.message === "string" && notice.message) showToast(notice.message, { tone: notice.tone });
}

// The listing entry of the open workspace, from the switcher's latest listing.
let listedWorkspaces: any[] = [];
const currentEntry = () => listedWorkspaces.find((entry) => entry.id === thisWorkspace?.id) ?? null;

// Removing the open workspace reloads it while a checkout keeps it listed, and otherwise opens the app's root.
async function removeCurrentWorkspace() {
  const entry = currentEntry();
  if (!entry?.added && !entry?.missing) return;
  await removeListedWorkspace(entry);
}

// Removing another workspace whose folder is gone leaves this page open and refreshes the list; removing the open one leaves its page as above.
async function removeListedWorkspace(entry: any) {
  if (!entry) return;
  const removed = await workspaceForms().remove(entry);
  if (!removed) return;
  if (entry.id !== thisWorkspace?.id) {
    showToast(removed.message, { tone: removed.clone === "kept" ? "warning" : "success" });
    void (projectPoller ? projectPoller.now() : refreshProjects());
    return;
  }
  const listed = await fetch(`${appRoot}api/workspaces`, { cache: "no-store" }).then((response) => response.ok ? response.json() : null, () => null);
  const notice = { message: removed.message, tone: removed.clone === "kept" ? "warning" : "success" };
  openWithNotice(listed?.workspaces?.some((item: any) => item.id === entry.id) ? location.href : appRoot, notice);
}

// The workspace menu opens the chosen workspace's page, or runs its Add and Remove items.
let watchingWorkspaceMenu = false;
function watchWorkspaceMenu() {
  if (watchingWorkspaceMenu) return;
  watchingWorkspaceMenu = true;
  projectButton!.addEventListener("click", () => void (projectPoller ? projectPoller.now() : refreshProjects()));
  projectMenu!.addEventListener("prism-select", (event) => {
    const url = (event as any).detail?.value;
    if (url === "workspace:add") workspaceForms().openAdd();
    else if (url === "workspace:remove") void removeCurrentWorkspace();
    else if (url && url !== location.href) location.href = url;
  });
  projectMenu!.addEventListener("prism-action", (event) => {
    const detail = (event as any).detail;
    if (detail?.action === "settings") openSettingsOf(detail.value);
    if (detail?.action === "remove") void removeListedWorkspace(listedWorkspaces.find((item) => item.url === detail.value));
  });
}

// The pages this browser tab visited sit in the browser's own history, each entry numbered, so Back and Forward know whether there is a page to go to.
// The tab also keeps which page each numbered entry showed, so Back and Forward pass over an entry that shows the page already open,
// such as the entry a closed tab leaves behind, and never take a click that changes nothing.
const HISTORY_KEY = "prism.review.history";
const pages = { index: 0, top: 0, refs: [] };

// The highest page the tab may move forward to is kept for this tab, with the page it was on when the tab last left the app and the page of each entry.
function readHistoryTop() {
  try {
    const stored = JSON.parse(sessionStorage.getItem(HISTORY_KEY) ?? "null");
    const refs = Array.isArray(stored?.refs) ? stored.refs.map((ref: any) => (typeof ref === "string" ? ref : null)) : [];
    return { top: Number(stored?.top) || 0, left: Number.isInteger(stored?.left) ? stored.left : null, refs };
  } catch {
    return { top: 0, left: null, refs: [] };
  }
}

function storeHistoryTop(left = null) {
  try {
    sessionStorage.setItem(HISTORY_KEY, JSON.stringify({ top: pages.top, left, refs: pages.refs.slice(0, pages.top + 1) }));
  } catch {
  }
}

// When the browser lists this tab's entries, the app's own pages after the current one are exactly the pages Forward can reach.
function forwardEntries() {
  const entries = (window as any).navigation?.entries?.();
  const current = (window as any).navigation?.currentEntry;
  if (!Array.isArray(entries) || !current || !Number.isInteger(current.index) || current.index < 0) return null;
  return entries.length - 1 - current.index;
}

// The browser drops the pages after the current one when the tab opens another page from it, so a tab that left the app may move forward only to the page it left from, unless it only reloaded.
function settleHistoryTop(index: number, stored: any) {
  const ahead = forwardEntries();
  if (ahead !== null) return index + ahead;
  const reloaded = (performance.getEntriesByType?.("navigation")?.[0] as any)?.type === "reload";
  if (reloaded || stored.left === null) return Math.max(index, stored.top);
  return Math.max(index, Math.min(stored.top, stored.left));
}

function startHistory() {
  const index = history.state?.index;
  const stored = readHistoryTop();
  if (Number.isInteger(index)) {
    pages.index = index;
    pages.top = settleHistoryTop(index, stored);
    pages.refs = stored.refs.slice(0, pages.top + 1);
  } else {
    pages.index = 0;
    pages.top = 0;
    pages.refs = [];
  }
  storeHistoryTop();
}

// A page the browser kept while the tab was away resumes with the same check as a page it loads again.
function watchHistoryLeave() {
  window.addEventListener("pagehide", () => storeHistoryTop((pages.index as any)));
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    const ahead = forwardEntries();
    pages.top = ahead === null ? pages.index : pages.index + ahead;
    storeHistoryTop();
    showHistory();
  });
}

// The nearest entry from `from` in direction `step` that shows another page than the open one, or null; an entry whose page is not known counts as another page.
function nextEntry(from: any, step: any) {
  for (let index = from + step; index >= 0 && index <= pages.top; index += step) {
    if (pages.refs[index] !== selectedPath) return index;
  }
  return null;
}

// Back and Forward, and Alt+arrows, move only through the pages visited in this tab, so they never leave the review app.
function goBack() {
  const target = nextEntry(pages.index, -1);
  if (target !== null) history.go(target - pages.index);
}

function goForward() {
  const target = nextEntry(pages.index, 1);
  if (target !== null) history.go(target - pages.index);
}

function showHistory() {
  pageBar?.setHistory({ back: nextEntry(pages.index, -1) !== null, forward: nextEntry(pages.index, 1) !== null });
}

// A tab writes only with the write session it took from the one-time grant in the URL Prism opened; the tab's session storage keeps it,
// which no other tab shares, so a tab opened from a link an agent handed over stays read-only.
const WRITE_SESSION_KEY = "prism-write-session";
// A host's run options take at most a minute to read, so their request waits a little longer than that.
const RUN_OPTIONS_DEADLINE_MS = 75000;

// Where the browser's storage cannot be used, the tab keeps its write session for as long as the page stays loaded.
let keptWriteSession: string | null = null;

function writeSession() {
  try {
    return sessionStorage.getItem(WRITE_SESSION_KEY) ?? keptWriteSession;
  } catch {
    return keptWriteSession;
  }
}

// A write session that the review app no longer accepts, after it restarted, is dropped, and the read-only notice says why.
function endWriteSession() {
  noteReadOnlyReason("ended");
  try {
    sessionStorage.removeItem(WRITE_SESSION_KEY);
  } catch {
  }
}

function writeHeaders(): Record<string, string> {
  const token = writeSession();
  return token ? { "X-Prism-Write": token } : {};
}

// The action registry as the views use it: listings carry whether this tab can write, and every change goes through the apply route with the write session.
const actionApi = {
  async list(target: any) {
    if (connection === "stopped") throw new Error(STOPPED_MESSAGE);
    const response = await appFetch(`./api/actions?target=${encodeURIComponent(target)}`, { cache: "no-store", headers: writeHeaders() });
    const listing = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(listing.message ?? "The actions could not be read."), { code: listing.code });
    if (listing.writable === false && writeSession()) endWriteSession();
    return listing;
  },
  // An action that waits on the person, such as an approval confirmed in a native dialog, passes a longer deadlineMs.
  async apply(request: any, { deadlineMs }: { deadlineMs?: number } = {}) {
    if (connection === "stopped") return { status: 0, json: { message: STOPPED_MESSAGE } };
    const response = await appFetch("./api/actions/apply", { method: "POST", headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify(request), deadlineMs })
      .catch(() => null);
    if (!response) return { status: 0, json: { message: "The review app did not answer, so the change was not applied. Try again in a moment." } };
    return { status: response.status, json: await response.json().catch(() => ({ message: "The server returned an unreadable response." })) };
  },
  // A host's providers, models, and efforts for a run choice; the read can start the host, so it may take up to a minute.
  async runOptions(query: any) {
    if (connection === "stopped") return { status: 0, json: { message: STOPPED_MESSAGE } };
    const response = await appFetch(`./api/run-options?${new URLSearchParams(query)}`, { cache: "no-store", headers: writeHeaders(), deadlineMs: RUN_OPTIONS_DEADLINE_MS }).catch(() => null);
    if (!response) return { status: 0, json: { message: "The review app did not answer, so the host's models could not be read. Try again in a moment." } };
    return { status: response.status, json: await response.json().catch(() => ({ message: "The server returned an unreadable response." })) };
  },
  // The agent sessions a note may mention, with their holder ids, which only the page's write session may read.
  async mentionSessions() {
    if (connection === "stopped") throw new Error(STOPPED_MESSAGE);
    const response = await appFetch("./api/mention-sessions", { cache: "no-store", headers: writeHeaders() });
    if (!response.ok) throw new Error("The agent sessions could not be read.");
    return (await response.json().catch(() => ({}))).sessions ?? [];
  },
  confirm: confirmAction,
  toast: (message: any) => showToast(message)
};

// A change that needs the person's confirmation asks in the page's kit dialog; Escape, the scrim, Close, and Cancel decline, and only Confirm resolves true.
// The dialog opens on Cancel and returns focus to the control that asked.
function confirmAction({ title, message }: { title: string; message: any }) {
  const dialog = document.getElementById("action-dialog");
  const confirm = document.getElementById("action-dialog-confirm");
  const cancel = document.getElementById("action-dialog-cancel");
  return new Promise<any>((resolve) => {
    let accepted = false;
    const onConfirm = () => {
      accepted = true;
      (dialog! as any).close();
    };
    const onCancel = () => (dialog! as any).close();
    confirm!.addEventListener("click", onConfirm);
    cancel!.addEventListener("click", onCancel);
    dialog!.addEventListener("prism-close", () => {
      confirm!.removeEventListener("click", onConfirm);
      cancel!.removeEventListener("click", onCancel);
      resolve(accepted);
    }, { once: true });
    dialog!.setAttribute("heading", title);
    document!.getElementById("action-dialog-message")!.textContent = message;
    (dialog! as any).show();
  });
}

const grantInAddress = () => new URLSearchParams(location.hash.slice(1)).get("write");

// Exchanges a grant in the address fragment once, and removes the fragment without a new history entry so a reload or a copied address holds no grant.
async function takeWriteGrant() {
  const grant = grantInAddress();
  if (!grant) return;
  history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  try {
    const response = await appFetch("./api/write-session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant }) });
    const answer = await response.json().catch(() => ({}));
    if (response.ok && typeof answer.token === "string") {
      keptWriteSession = answer.token;
      try {
        sessionStorage.setItem(WRITE_SESSION_KEY, answer.token);
      } catch {
        // The tab keeps the session in keptWriteSession instead.
      }
    } else {
      // Only a refusal of the grant itself means it was used or expired; any other answer, or none in time, says the app did not take it.
      noteReadOnlyReason(answer.code === "grant_refused" ? "grant" : "unanswered");
    }
  } catch {
    noteReadOnlyReason("unanswered");
  }
}

function updateLocation(path: any, push = false) {
  const url = withScopeFilter(new URL(location.href));
  if (path) {
    url.searchParams.set("artifact", path);
  } else {
    url.searchParams.delete("artifact");
  }
  // A place= address chose the place when the page loaded; the place is stored, so the address leaves it out from then on, as it does a lane= address once its lane showed.
  url.searchParams.delete("place");
  url.searchParams.delete("lane");
  if (push) {
    pages.index += 1;
    pages.top = pages.index;
    pages.refs.length = pages.index;
    history.pushState({ ref: path, index: pages.index }, "", `${url.pathname}${url.search}`);
  } else {
    history.replaceState({ ref: path, index: pages.index }, "", `${url.pathname}${url.search}`);
  }
  (pages.refs[pages.index] as any) = path ?? null;
  storeHistoryTop();
  showHistory();
}

// The artifact area says it is busy from the moment a page starts loading until its view has rendered.
// A page that loads in place of another takes the other's view away at once, so a tab never shows the page it came from,
// and shows the mark loader where the page will be once the load takes longer than --prism-loader-delay; a refresh of the page showing keeps it.
let loaderTimer: any = null;
// The page that replaces the loader shows before its scroll position comes back and its current section is marked,
// since a hidden page has no height to scroll and no headings to measure.
function endSwitching() {
  clearTimeout(loaderTimer);
  loaderTimer = null;
  artifact!.removeAttribute("data-switching");
  artifact!.querySelector(":scope > .page-loader")?.remove();
}

function setBusy(busy: any) {
  artifact!.setAttribute("aria-busy", String(busy));
  const switching = Boolean(busy) && renderedPath !== selectedPath;
  artifact!.toggleAttribute("data-switching", switching);
  clearTimeout(loaderTimer);
  loaderTimer = null;
  if (!switching) {
    artifact!.querySelector(":scope > .page-loader")?.remove();
    return;
  }
  const value = getComputedStyle(artifact!).getPropertyValue("--prism-loader-delay").trim();
  const delay = (parseFloat(value) || 0) * (value.endsWith("ms") ? 1 : 1000);
  loaderTimer = setTimeout(() => {
    loaderTimer = null;
    if (!artifact!.hasAttribute("data-switching") || artifact!.querySelector(":scope > .page-loader")) return;
    const holder = element("div", "page-loader");
    const loader = document.createElement("prism-loader");
    loader.setAttribute("size", "lg");
    loader.setAttribute("label", "Loading the page");
    holder.append(loader);
    artifact!.append(holder);
  }, delay);
}

// A window opened from a link of another window, by a middle click or a Shift click, holds its page as a kept tab of the session
// without selecting it for the other windows, so following the link in a new window leaves the window it came from as it was.
// It holds the page until the person opens or closes a page here, or another window selects a tab.
let held: any = null;

// The review page notes a link it hands to the browser by a middle click or a Shift click, so the window that opens knows it came from a link.
const LINK_KEY = "prism.review.link";

function noteLinkOpened(event: any) {
  if (!(event.button === 1 || (event.button === 0 && event.shiftKey))) return;
  const anchor = event.composedPath().find((node: any) => node instanceof HTMLAnchorElement && node.href);
  if (!anchor) return;
  const url = new URL(anchor.href, location.href);
  const ref = url.searchParams.get("artifact");
  if (!ref || url.origin !== location.origin || url.pathname !== location.pathname) return;
  try {
    localStorage.setItem(LINK_KEY, JSON.stringify({ ref, at: Date.now() }));
  } catch {
    // Without storage the window that opens takes the page as any window does.
  }
}

function openedFromLink(ref: any) {
  try {
    const note = JSON.parse(localStorage.getItem(LINK_KEY) ?? "null");
    localStorage.removeItem(LINK_KEY);
    return Boolean(note && note.ref === ref && Date.now() - note.at < 15000);
  } catch {
    return false;
  }
}

function holdPage(path: any) {
  held = { page: path, sessionTab: selectedPath };
  if (!openTabs.includes(path)) openTabs.push(path);
  selectedPath = path;
  lastSnapshot = "";
  updateLocation(path);
  setBusy(true);
  renderTabs();
  renderNavigation();
  void showArtifact(path);
  void saveSession().catch((error) => showToast(error.message));
}

// This window's id in the session, so the session can say which window chose the active tab; a reload keeps it.
const WINDOW_KEY = "prism.review.window";
const windowId = (() => {
  try {
    const kept = sessionStorage.getItem(WINDOW_KEY);
    if (kept) return kept;
    const id = `w-${crypto.randomUUID()}`;
    sessionStorage.setItem(WINDOW_KEY, id);
    return id;
  } catch {
    return `w-${crypto.randomUUID()}`;
  }
})();

// While this window's own saves are on their way, an answer or event that predates the last of them would undo what the window shows,
// so the newest snapshot waits and applies once every save has answered.
let pendingSaves = 0;
let waitingSnapshot: any = null;

function saveSession() {
  arrangeTabs();
  const payload = { openTabs: [...openTabs], activeTab: held ? held.sessionTab : selectedPath, previewTab, agentTabs: agentTabs.filter((tab) => openTabs.includes(tab)), groups: tabGroups, source: windowId };
  pendingSaves += 1;
  const request = async () => {
    const response = await appFetch("./api/session", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    return response.json();
  };
  const settle = (snapshot: any) => {
    pendingSaves -= 1;
    if (snapshot && (!waitingSnapshot || newerSnapshot(snapshot, waitingSnapshot))) waitingSnapshot = snapshot;
    if (pendingSaves > 0 || !waitingSnapshot) return;
    const latest = waitingSnapshot;
    waitingSnapshot = null;
    synchronizeSession(latest);
  };
  const queued = saveQueue.then(request, request).then((snapshot) => settle(snapshot), (error) => {
    settle(null);
    throw error;
  });
  saveQueue = queued.catch(() => {});
  return queued;
}

function newerSnapshot(snapshot: any, than: any) {
  return snapshot.instance !== than.instance || (snapshot.revision ?? 0) > (than.revision ?? 0);
}

// The strip of open documents at the top of the main island: one tab per open page, the italic preview tab, kept tabs, and the tabs an agent presented.
const tabStrip = document.getElementById("open-tabs");
const PREVIEW_TIP = "Preview tab: the next link replaces it. Double-click to keep it open.";

// A tab names its page by its title: a record by its title, or by its kind and owner when its kind is its name, and a repository file by its name.
// The tooltip gives the full name, a repository file's path, and what the tab's state means.
function tabNames(path: any) {
  if (parseEntityRef(path)) return { title: pageLabel(path), full: pageLabel(path) };
  const named = describe(path);
  if (named.code) return { title: fileName(path), full: path, code: true };
  const title = named.label === named.kind && named.owner ? `${named.kind} · ${named.owner}` : named.label;
  return { title, full: title === named.kind ? title : `${named.kind} · ${title}` };
}

// Grouped tabs sit side by side, as the review app keeps them, so the strip shows each group whole before the app answers.
function arrangeTabs() {
  ({ openTabs, groups: tabGroups } = arrangeGroups(openTabs, tabGroups));
  const grouped = new Set(tabGroups.flatMap((group) => group.tabs));
  if (grouped.has(previewTab)) previewTab = null;
}

function renderTabs() {
  if (typeof (tabStrip! as any).setTabs !== "function") {
    void customElements.whenDefined("prism-doc-tabs").then(renderTabs);
    return;
  }
  arrangeTabs();
  const groupOf = new Map(tabGroups.flatMap((group) => group.tabs.map((tab: any) => [tab, group.name])));
  (tabStrip! as any).setTabs(openTabs.map((path) => {
    const entity = Boolean(parseEntityRef(path));
    const { title, full, code = false } = tabNames(path);
    const missing = missingTabs.has(path);
    const preview = path === previewTab;
    const agent = agentTabs.includes(path);
    const tip = [missing ? missingNotice(path, { entity, label: title }).tooltip : full, preview ? PREVIEW_TIP : "", agent ? "Presented by the agent." : ""].filter(Boolean).join(" ");
    return { value: path, label: title, tip, selected: path === selectedPath, preview, agent, missing, code, group: groupOf.get(path) ?? null };
  }), { groups: tabGroups.map((group) => ({ name: group.name, collapsed: group.collapsed, opener: groupOpener(group) })) });
}

// A group an agent presented shows who opened it before its name: the avatar of the claim that agent held, live or lapsed, while the claim
// index has it, and otherwise the agent's avatar with its harness and model; the strip keeps each avatar while nothing about it changes.
const openerAvatars = new Map();
function groupOpener(group: any) {
  const by = group.opener;
  if (!by?.agent) return null;
  const claim = by.claim ? claimIndex?.claimFor(by.claim) ?? null : null;
  const kind = [by.host ?? claim?.host ?? "Agent", by.model ?? claim?.model].filter(Boolean).join(" · ");
  const text = claim ? `${kind}, ${claim.activity === "design" ? "designing" : "implementing"} ${claim.sliceTitle}` : kind;
  const key = JSON.stringify([kind, claim && [claim.ref, claim.label, claim.activity, claim.claimedAt, claim.renewedAt, claim.expiresAt]]);
  let held = openerAvatars.get(group.name);
  if (held?.key !== key) {
    const element = claim ? claimElement(claim, "avatar") : document.createElement("prism-avatar");
    if (!claim) {
      element.setAttribute("kind", "agent");
      element.setAttribute("size", "sm");
      element.setAttribute("name", kind);
      element.setAttribute("tip", `Opened by ${kind}`);
    }
    held = { key, element };
    openerAvatars.set(group.name, held);
  }
  for (const name of openerAvatars.keys()) if (!tabGroups.some((each) => each.name === name)) openerAvatars.delete(name);
  return { text, element: held.element };
}

tabStrip!.addEventListener("prism-select", (event) => openRef((event as any).detail?.value));
tabStrip!.addEventListener("prism-tab-keep", (event) => keepTab((event as any).detail?.value));
tabStrip!.addEventListener("prism-tab-close", (event) => closeTab((event as any).detail?.value));
tabStrip!.addEventListener("prism-tab-move", (event) => moveTabs((event as any).detail?.order, (event as any).detail?.groups));
tabStrip!.addEventListener("prism-group-toggle", (event) => toggleGroup((event as any).detail?.group, (event as any).detail?.collapsed));
tabStrip!.addEventListener("prism-group-close", (event) => closeTabs((event as any).detail?.tabs ?? []));

// Moving a tab or a group gives the open tabs a new order, and a tab moved into or out of a group a new group, which every window of the session then shows.
function moveTabs(order: any, groups: any) {
  if (!Array.isArray(order) || !requireApp()) return;
  const known = order.filter((path) => openTabs.includes(path));
  openTabs = [...known, ...openTabs.filter((path) => !known.includes(path))];
  if (Array.isArray(groups)) {
    const collapsed = new Map(tabGroups.map((group) => [group.name, group.collapsed]));
    const openers = new Map(tabGroups.filter((group) => group.opener).map((group) => [group.name, group.opener]));
    tabGroups = groups.filter((group) => collapsed.has(group.name)).map((group) => ({ name: group.name, tabs: group.tabs.filter((path: any) => openTabs.includes(path)), collapsed: collapsed.get(group.name), ...(openers.has(group.name) ? { opener: openers.get(group.name) } : {}) }));
  }
  renderTabs();
  void saveSession().catch((error) => showToast(error.message));
}

// A collapsed group shows only its head and its selected tab, in every window of the session.
function toggleGroup(name: string, collapsed: any) {
  const group = tabGroups.find((each) => each.name === name);
  if (!group || !requireApp()) return;
  group.collapsed = Boolean(collapsed);
  renderTabs();
  void saveSession().catch((error) => showToast(error.message));
}

// Opening a page shows it in a tab and pushes it onto the browser history, so Back, Forward, and the browser's own buttons move through the same pages.
// An ordinary open replaces the preview tab; `keep` opens a kept tab instead, or keeps the preview, and a new tab goes right after the selected one.
function openRef(given: any, { keep = false, fromHistory = false, keepDrawer = false }: any = {}) {
  const path = localTab(given);
  if (!path || !requireApp()) {
    return;
  }
  held = null;
  if (openTabs.includes(path)) {
    if (keep && previewTab === path) {
      previewTab = null;
    }
  } else if (keep || !previewTab || !openTabs.includes(previewTab)) {
    const position = openTabs.indexOf(selectedPath);
    openTabs.splice(position === -1 ? openTabs.length : position + 1, 0, path);
    if (!keep) {
      previewTab = path;
    }
  } else {
    openTabs[openTabs.indexOf(previewTab)] = path;
    previewTab = path;
  }
  const moved = selectedPath !== path;
  selectedPath = path;
  lastSnapshot = "";
  // Every Code address belongs to the Code place, so opening one, as from a record's link to a code file, presses Code on the rail.
  if (placeOf(path) === "code" && currentPlace !== "code" && placeShown("code")) {
    currentPlace = "code";
    storePlace("code");
    void loadCodePlace();
  }
  updateLocation(path, moved && !fromHistory);
  if ((navDrawer! as any).isOpen && !keepDrawer) (navDrawer! as any).close();
  if (sidebarFlyoutOpen() && !keepDrawer) setSidebarFlyout(false);
  // A code file's address opens in the Code page that shows, which swaps only its file pane and starts reading the file before the context and entity answers come,
  // so the page is the one rendered for the address and is never hidden as a page that loads in place of another.
  if (moved && isCodeRef(path) && openCodeFile(path)) renderedPath = path;
  setBusy(true);
  renderTabs();
  renderNavigation();
  const shown = showArtifact(path);
  void saveSession().catch((error) => showToast(error.message));
  return shown;
}

// Keeping the preview tab turns it into an ordinary tab, so the next link opens a new preview beside it.
function keepTab(path: any) {
  if (previewTab !== path || !requireApp()) {
    return;
  }
  previewTab = null;
  renderTabs();
  void saveSession().catch((error) => showToast(error.message));
}

// With no tab open, the page says nothing is open and the page bar and sidebar name no page.
function showNothing() {
  welcome();
  pageBar.setTrail([]);
  pageBar.setActions([]);
  currentContext = null;
  contextSnapshot = "";
  renderNavigation();
}

// Closing the selected tab shows the last open tab in its place, and closing the last tab leaves nothing open.
function closeTab(path: any) {
  if (path) closeTabs([path]);
}

// Closing a group closes its tabs; the selected page, when it closes too, gives way to the last tab still open.
function closeTabs(paths: string[]) {
  const closing = new Set(paths.filter((path) => openTabs.includes(path)));
  if (!closing.size || !requireApp()) return;
  held = null;
  for (const path of closing) scrollPositions.delete(path);
  openTabs = openTabs.filter((tab) => !closing.has(tab));
  agentTabs = agentTabs.filter((tab) => !closing.has(tab));
  if (closing.has(previewTab)) {
    previewTab = null;
  }
  if (closing.has((selectedPath as any))) {
    selectedPath = openTabs[openTabs.length - 1] ?? null;
    lastSnapshot = "";
    updateLocation(selectedPath);
  }
  renderTabs();
  if (selectedPath) {
    setBusy(true);
    renderNavigation();
    void showArtifact(selectedPath);
  } else {
    showNothing();
  }
  void saveSession().catch((error) => showToast(error.message));
}

// Every window of the session shows the same tabs. A page an agent presents becomes the next page of every window's history,
// while a window keeps its own page when another window picks a tab, so a window's history holds only the pages it showed.
let lastActive: any = null;

function synchronizeSession(given: any) {
  const snapshot = localSession(given);
  if (pendingSaves > 0) {
    if (!waitingSnapshot || newerSnapshot(snapshot, waitingSnapshot)) waitingSnapshot = snapshot;
    return;
  }
  const nextRevision = Number.isInteger(snapshot.revision) ? snapshot.revision : sessionRevision;
  const nextInstance = typeof snapshot.instance === "string" ? snapshot.instance : sessionInstance;
  if (typeof snapshot.appVersion === "string" && appVersion !== null && snapshot.appVersion !== appVersion) {
    location.reload();
    return;
  }
  if (nextRevision <= sessionRevision && nextInstance === sessionInstance) {
    return;
  }
  const first = sessionInstance === null && lastActive === null;
  sessionInstance = nextInstance;
  const nextTabs = Array.isArray(snapshot.openTabs) ? [...snapshot.openTabs] : [];
  const active = Object.hasOwn(snapshot, "activeTab") && nextTabs.includes(snapshot.activeTab) ? snapshot.activeTab : null;
  // An agent's presentation is new when the active tab or its source changed since the last snapshot this window saw; the first snapshot is the session as it was.
  const presented = !first && snapshot.activeSource === "agent" && active !== null && (lastActive?.tab !== active || lastActive?.source !== "agent");
  lastActive = { tab: active, source: snapshot.activeSource ?? null };
  // A held page stays shown while the session still selects the tab it held it beside and no agent presents a page; any other selection ends the hold.
  if (held && (presented || active !== held.sessionTab || !nextTabs.includes(held.page))) held = null;
  const nextPreview = nextTabs.includes(snapshot.previewTab) ? snapshot.previewTab : null;
  const nextAgentTabs = Array.isArray(snapshot.agentTabs) ? snapshot.agentTabs.filter((tab: any) => nextTabs.includes(tab)) : [];
  sessionRevision = nextRevision;
  openTabs = nextTabs;
  previewTab = nextPreview;
  agentTabs = nextAgentTabs;
  tabGroups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
  // The window follows a presentation; otherwise it keeps its page while that page's tab stays open, and takes the session's active tab, or the last tab, when it closed.
  const next = presented ? active : nextTabs.includes(selectedPath) ? selectedPath : active ?? nextTabs.at(-1) ?? null;
  if (next === selectedPath) {
    renderTabs();
    showHistory();
    return;
  }
  const hadPage = selectedPath !== null;
  selectedPath = next;
  lastSnapshot = "";
  renderTabs();
  if (!next) {
    updateLocation(null);
    showNothing();
    return;
  }
  updateLocation(selectedPath, presented && hadPage);
  setBusy(true);
  renderNavigation();
  void showArtifact(selectedPath);
}

function folderName(root: string) {
  return String(root).split(/[\\/]/).filter(Boolean).pop() ?? String(root);
}

// A project reads as repository / branch; a server that names no workspace shows its folder.
function workspaceIdentity(entry: any) {
  return entry.workspace ?? { repository: folderName(entry.projectRoot), worktree: null, branch: null, detached: false };
}

// Mirrors workspaceName in workspace-identity.mjs: the branch names a checkout, because a worktree folder is often a generated name.
function workspaceName(identity: any) {
  if (identity.branch) return identity.detached ? `detached ${identity.branch}` : identity.branch;
  return identity.worktree;
}

// The switcher names what its menu has checked: the workspace, whose records the page shows whichever checkout serves it, or the project without one.
// The checkout's repository, branch, and folder say nothing about those records, so only the tip names them.
const projectName = (identity: any, projectRoot: string, workspace = null) => workspace ?? identity.repository ?? folderName(projectRoot);

function projectTitle(identity: any, projectRoot: string) {
  return [projectRoot, identity.branch ? `${identity.detached ? "Detached at" : "Branch:"} ${identity.branch}` : "", identity.worktree ? `Worktree: ${identity.worktree}` : ""].filter(Boolean).join("\n");
}

function element(tag: any, className: any, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Entries keep one order, by name, so a sync that changes recency or liveness never moves an entry under the pointer.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// The review app's root, where the workspace list lives; a workspace's page sits below it at w/<id>/.
const appRoot = location.pathname.replace(/\/w\/[0-9a-f]{16}(?:\/.*)?$/, "/").replace(/[^/]*$/, "");

const countText = (count: number, one: any, many: any) => `${count} ${count === 1 ? one : many}`;

// The states an entry shows at its end: whether an agent uses it, and its open gates, or that its records cannot be read.
function stateHint(entry: any, { gates = true }: any = {}) {
  const states = [];
  if (entry.live) states.push("in use");
  // Only a running or failed build is marked, because the status bar covers the open project's other states.
  if (entry.indexing === "preparing") states.push("indexing");
  if (entry.indexing === "failed") states.push("index failed");
  // A workspace whose folder is gone says so rather than that its records cannot be read.
  if (entry.missing) states.push("folder missing");
  // An added workspace without a checkout here reads no records yet, which its page says, so it is not marked unreadable.
  else if (gates && entry.gates === null && entry.checkouts?.length !== 0) states.push("unreadable");
  else if (gates && entry.gates) states.push(countText(entry.gates, "gate", "gates"));
  if (!states.length) return null;
  const hint = element("span", "project-states", states.join(" · "));
  hint.slot = "hint";
  return hint;
}

// One checkout of a session server's menu: its checkout, marked as the open one, with its folder as the tip.
function projectItem({ entry, identity }: { entry: any; identity: string }, current: any) {
  const item = document.createElement("prism-menu-item");
  item.setAttribute("type", "radio");
  item.setAttribute("value", entry.url);
  item.toggleAttribute("checked", entry.id === current);
  item.setAttribute("tip", projectTitle(identity, entry.projectRoot));
  item.append(workspaceName(identity) ?? folderName(entry.projectRoot));
  return item;
}

// A workspace's repositories and how many of its checkouts this machine has, as information under its name; only the workspace itself is a place to open.
function workspaceDetail(entry: any) {
  const repositories = entry.repositories.map((repository: any) => repository.name);
  const held = repositories.length ? repositories.join(", ") : entry.kind === "project" ? "Records kept in the project" : "No repository yet";
  return `${held} · ${countText(entry.checkouts.length, "checkout", "checkouts")}`;
}

function workspaceTip(entry: any) {
  const lines = [entry.name, ...(entry.store ? [`Store: ${entry.store.label}`] : [])];
  for (const repository of entry.repositories) lines.push(`${repository.name}: ${repository.checkouts.length ? repository.checkouts.join(", ") : "no checkout on this machine"}`);
  const named = new Set(entry.repositories.flatMap((repository: any) => repository.checkouts));
  for (const checkout of entry.checkouts) if (!named.has(checkout)) lines.push(checkout);
  return lines.join("\n");
}

// A menu item's second line, held in its detail slot.
function detailLine(text: string) {
  const line = element("span", "project-folder", text);
  line.slot = "detail";
  return line;
}

function workspaceItem(entry: any, current: any) {
  const item = document.createElement("prism-menu-item");
  item.setAttribute("type", "radio");
  item.setAttribute("value", entry.url);
  item.toggleAttribute("checked", entry.id === current);
  item.setAttribute("tip", workspaceTip(entry));
  item.append(entry.name);
  const hint = stateHint(entry);
  if (hint) item.append(hint);
  // A workspace whose folder is gone names that folder, and its settings cannot be read until the folder is back.
  item.append(detailLine(entry.missing ? missingDetail(entry) : workspaceDetail(entry)));
  const gear = settingsGear(entry);
  if (entry.missing) {
    gear.setAttribute("disabled", "");
    gear.setAttribute("tip", "Its folder is missing");
  }
  item.append(gear);
  // Remove sits beside the gear on every workspace that the app can take off its list: one whose folder is gone, or one a person added.
  if (entry.missing || entry.added) item.append(removeAction(entry));
  return item;
}

function missingDetail(entry: any) {
  return entry.missingCheckouts.join(", ");
}

// The Remove action of a workspace whose folder is gone, at the end of its item.
function removeAction(entry: any) {
  const remove = document.createElement("prism-button");
  remove.slot = "action";
  remove.setAttribute("value", "remove");
  remove.setAttribute("variant", "ghost");
  remove.setAttribute("size", "sm");
  remove.setAttribute("shape", "square");
  remove.setAttribute("label", `Remove ${entry.name} from the list`);
  remove.setAttribute("tip", "Remove from the list");
  const icon = document.createElement("prism-icon");
  icon.setAttribute("name", "close");
  icon.setAttribute("size", "sm");
  remove.append(icon);
  return remove;
}

// Each workspace's settings gear, at the end of its item, opens that workspace's settings window over the page without leaving it.
function settingsGear(entry: any) {
  const gear = document.createElement("prism-button");
  gear.slot = "action";
  gear.setAttribute("value", "settings");
  gear.setAttribute("variant", "ghost");
  gear.setAttribute("size", "sm");
  gear.setAttribute("shape", "square");
  gear.setAttribute("label", `Settings of ${entry.name}`);
  const icon = document.createElement("prism-icon");
  icon.setAttribute("name", "settings");
  icon.setAttribute("size", "sm");
  gear.append(icon);
  return gear;
}

function openSettingsOf(url: string) {
  const entry = listedWorkspaces.find((item) => item.url === url);
  if (!entry) return;
  openWorkspaceSettings({ id: entry.id, name: entry.name }, { appRoot, writeHeaders, canWrite: () => Boolean(writeSession()), toast: (message, options) => showToast(message, options) });
}

// A session server has no list of workspaces, so its menu holds the one project it serves.
let thisProject: any = null;
let thisWorkspace: any = null;

function showOneProject() {
  if (!thisProject || projectListing === "one") return;
  projectListing = "one";
  const member = { entry: { id: "this", url: location.href, projectRoot: thisProject.projectRoot }, identity: workspaceIdentity(thisProject) };
  const group = document.createElement("prism-menu-group");
  group.setAttribute("label", member.identity.repository ?? folderName(thisProject.projectRoot));
  group.append(projectItem(member, "this"));
  projectMenu!.replaceChildren(group);
  projectButton!.removeAttribute("disabled");
}

// The review app lists its workspaces: each one store with its repositories and this machine's checkouts as information, or a project without a store;
// a session server has no list, so its page stops asking.
let projectPoller: any = null;

async function refreshProjects() {
  let listing;
  try {
    const response = await appFetch(`${appRoot}api/workspaces`, { cache: "no-store", deadlineMs: POLL_DEADLINE_MS });
    if (response.status === 404) projectPoller?.stop();
    if (!response.ok) {
      showOneProject();
      return;
    }
    listing = await response.json();
  } catch {
    return;
  }
  projectButton!.removeAttribute("disabled");
  const current = thisWorkspace?.id ?? null;
  const waiting = listing.workspaces.reduce((sum: any, entry: any) => sum + (entry.id === current ? 0 : entry.gates ?? 0), 0);
  projectGates!.hidden = waiting === 0;
  projectGates!.textContent = String(waiting);
  projectGates!.setAttribute("tip", `${waiting} open ${waiting === 1 ? "gate" : "gates"} in other workspaces`);
  const entries = [...listing.workspaces].sort((left, right) => collator.compare(left.name, right.name) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  // A rename in the settings window, or by a teammate, reaches the label at the next list rather than at the next page load.
  const listed = entries.find((entry) => entry.id === current);
  if (thisWorkspace && listed && typeof listed.name === "string" && listed.name !== thisWorkspace.name) {
    thisWorkspace = { ...thisWorkspace, name: listed.name };
    showProjectLabel();
  }
  // An unchanged list is left alone, so a sync that only reorders the workspaces by recency leaves the menu as it is.
  const text = JSON.stringify(entries);
  if (text === projectListing) return;
  projectListing = text;
  listedWorkspaces = entries;
  showFolderMissing(entries.find((entry) => entry.id === current) ?? null);
  const group = document.createElement("prism-menu-group");
  group.setAttribute("label", "Workspaces");
  if (entries.length) group.append(...entries.map((entry) => workspaceItem(entry, current)));
  else group.append(noWorkspaceItem());
  // A list that changes while the menu is open keeps the menu's scroll position and its place under the button.
  const scrolled = projectMenu!.scrollTop;
  projectMenu!.replaceChildren(group, manageGroup(entries.find((entry) => entry.id === current) ?? null));
  if ((projectMenu! as any).isOpen) {
    (projectMenu! as any).place();
    projectMenu!.scrollTop = scrolled;
  }
}

// Adding a workspace is offered on every page of the app, and removing one on the page of a workspace that a person added.
function manageGroup(entry: any) {
  const group = document.createElement("prism-menu-group");
  group.setAttribute("label", "Manage");
  const add = document.createElement("prism-menu-item");
  add.setAttribute("value", "workspace:add");
  add.append("Add workspace…", detailLine("Clone a store from its address"));
  group.append(add);
  if (entry?.added || entry?.missing) {
    const remove = document.createElement("prism-menu-item");
    remove.setAttribute("value", "workspace:remove");
    const detail = entry.missing ? "Its folder is missing; nothing is deleted" : entry.checkouts.length ? "Its checkouts keep it listed" : "Deletes its clone when nothing here uses it";
    remove.append(`Remove ${entry.name}…`, detailLine(detail));
    group.append(remove);
  }
  return group;
}

function noWorkspaceItem() {
  const item = document.createElement("prism-menu-item");
  item.setAttribute("disabled", "");
  item.append("No workspace yet", detailLine("Add one from its store address, or start a Prism session in a project"));
  return item;
}

// The page's project as its latest load gave it, whose label a workspace list that renames this workspace shows again with the new name.
let labelledProject: any = null;
function showProjectLabel() {
  const data = labelledProject;
  if (!data) return;
  // A workspace that the app reads through its store's clone alone names no checkout, so the label shows the workspace alone.
  if (data.checkout === null && Boolean(data.workspace?.id)) setProjectLabel({ repository: thisWorkspace?.name ?? data.workspace.name, worktree: null, branch: null, detached: false }, data.recordStore?.label ? `Store: ${data.recordStore.label}` : "", null);
  else setProjectLabel(data.checkout ?? workspaceIdentity(data), data.projectRoot, thisWorkspace ? thisWorkspace.kind === "store" ? thisWorkspace.name : null : storeWorkspaceName(data.recordStore));
}

// A checkout of a workspace leads with the workspace's name, because the records it shows belong to the whole workspace.
function setProjectLabel(identity: any, projectRoot: string, workspace = null) {
  const name = projectName(identity, projectRoot, workspace);
  project!.replaceChildren(element("span", "project-label-text project-workspace", name));
  projectTile!.setAttribute("name", name);
  const repository = workspace && identity.repository && identity.repository !== workspace ? `Repository: ${identity.repository}` : "";
  projectButton!.setAttribute("tip", [workspace ? `Workspace: ${workspace}` : "", repository, projectTitle(identity, projectRoot)].filter(Boolean).join("\n"));
  signals.project = name;
  document.title = signalTitle(baseTitle(), signals.count ?? 0);
}

// A session server names no workspace, so a checkout whose records live in a store takes the store's name, the workspace name it keeps or the store's last segment.
function storeWorkspaceName(store: any) {
  if (!store || store.kind === "project") return null;
  if (store.workspaceName) return store.workspaceName;
  const place = store.kind === "folder" ? store.location : store.label;
  return String(place ?? "").replace(/[\\/]+$/, "").split(/[\\/:]/).filter(Boolean).pop()?.replace(/\.git$/i, "") || store.label || null;
}

const baseTitle = () => signals.project ? `${signals.project} · Prism` : "Prism review";

// The tab title, the tab icon, and an installed app's badge count the recorded questions, so a waiting question shows in a background tab.
const signals = { project: null, count: null, icon: document.querySelector('link[rel="icon"]'), plainIcon: null, badged: null };
(signals.plainIcon as any) = signals.icon?.getAttribute("href") ?? null;

// How often a tab in the background reads the count of waiting questions; a browser may stretch the timers of a long-hidden tab to about a minute.
const ATTENTION_WATCH_MS = 15000;

async function updateAttentionSignals(count: number) {
  const previous = signals.count;
  (signals.count as any) = count;
  // The top bar's bell, which shows while the rail is hidden, counts the same recorded questions and opens Attention.
  if (count > 0) {
    attentionButton!.setAttribute("count", String(count));
    attentionButton!.setAttribute("count-label", `${count} ${count === 1 ? "question" : "questions"}`);
  } else {
    attentionButton!.removeAttribute("count");
    attentionButton!.removeAttribute("count-label");
  }
  document.title = signalTitle(baseTitle(), count);
  if (signals.icon && signals.plainIcon) {
    if (count > 0) {
      (signals.badged as any) ??= await appFetch(signals.plainIcon).then((response) => response.ok ? response.text() : null).then((svg) => svg && `data:image/svg+xml,${encodeURIComponent(badgedIcon(svg))}`).catch(() => null);
      if (signals.badged && signals!.count! > 0) signals.icon.setAttribute("href", signals.badged);
    } else {
      signals.icon.setAttribute("href", signals.plainIcon);
    }
  }
  if (navigator.setAppBadge) void (count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
  const permission = typeof Notification === "undefined" ? null : Notification.permission;
  if (!shouldNotify({ previous, count, permission, visible: document.visibilityState === "visible" && document.hasFocus() })) return;
  const text = notificationText(count, signals.project ?? "this project");
  try {
    const notification = new Notification(text.title, { body: text.body, tag: `prism-attention-${signals.project}` });
    notification.addEventListener("click", () => {
      window.focus();
      openRef("attention");
      notification.close();
    });
  } catch {
    // A browser that allows the permission but not page notifications, such as some mobile browsers, keeps the title and icon only.
  }
}

function renderNotices() {
  noticeBanner!.hidden = notices.size === 0;
  noticeBanner!.replaceChildren(...[...notices.values()].reverse().map((notice) => {
    const banner = document.createElement("prism-banner");
    banner.setAttribute("tone", "info");
    banner.setAttribute("dismissible", "");
    const text = element("p", "", "An agent presented a review in ");
    text.append(element("strong", "", notice.name), ". ");
    const link = element("a", "", "Open it");
    link.href = notice.url;
    text.append(link);
    banner.append(text);
    banner.addEventListener("prism-dismiss", () => {
      notices.delete(notice.projectId);
      renderNotices();
    });
    return banner;
  }));
}

// A tab joins and leaves the shared stream itself, with its own write session, so the server counts it as a writable tab exactly when it holds one.
async function joinStream(stream: any, tab: any) {
  const response = await appFetch("./api/events/join", { method: "POST", headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify({ stream, tab }), deadlineMs: POLL_DEADLINE_MS });
  return response.ok;
}

function leaveStream(stream: any, tab: any, { keepalive = false }: any = {}) {
  return appFetch("./api/events/leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stream, tab }), keepalive, deadlineMs: POLL_DEADLINE_MS });
}

function onStreamEvent(name: string, data: any) {
  if (name === "notice") {
    notices.delete(data.projectId);
    notices.set(data.projectId, data);
    renderNotices();
  } else if (name === "action") {
    // An applied action of this page or of another checkout's page on the same records: views that show it update without a reload,
    // and a comment on the open file shows at once rather than at the next check.
    document.dispatchEvent(new CustomEvent("prism:action", { detail: data }));
    if (data?.artifact?.path && data.artifact.path === selectedPath) void showArtifact(selectedPath);
  } else if (name === "records") {
    // The project's records changed, so the index, the open view, and the shown action lists are read again now rather than at the next check.
    codeCheckAsked = true;
    refreshIndex?.();
    if (connection !== "stopped") document.dispatchEvent(new CustomEvent("prism:poll"));
  } else if (name === "code") {
    // A fetch moved a repository's branch tips, so the Code place reads its work and branches again now, and an open Code page its tree and file.
    void loadCodePlace();
    refreshCodePage();
  } else if (name === "session") {
    sessionConnected = true;
    try {
      synchronizeSession(data);
    } catch (error) {
      showToast(error.message);
    }
  }
}

function connectSessionEvents() {
  relay = createEventRelay({
    join: joinStream,
    leave: leaveStream,
    onEvent: onStreamEvent,
    onStatus: ({ open, joined }: { open: any; joined: any }) => {
      sessionConnected = joined;
      if (open) reportRefresh(true);
    }
  });
  window.addEventListener("pagehide", () => relay.close());
  // A page restored from the back-forward cache left the stream as it went, so it loads again to rejoin it.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
}

function escapeHtml(value: any) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// A store artifact's read carries its links resolved against its store location, which the page renders in place of resolving them itself.
function markdownOptions(basePath: any, links = null) {
  return { basePath, isKnown: (path: any) => availableArtifacts.has(path), links: linkTargets(links) };
}

// The read of a page's file: a store artifact, or a code file a store artifact links to, code:<repository>:<path>, by its ref, and any other file by its path.
const isCodeRef = (path: any) => typeof path === "string" && /^code:[^:/]+:./.test(path);
const artifactQuery = (path: any) => isStoreRef(path) || isCodeRef(path) ? `ref=${encodeURIComponent(path)}` : `path=${encodeURIComponent(path)}`;

// A short outage shows the retrying banner; one that outlasts the grace period shows the stopped banner, and any answer clears both.
function reportRefresh(ok: any) {
  probes = recordProbe(probes, ok, Date.now());
  const next = connectionState({ ...probes, now: Date.now(), streamOpen: Boolean(relay?.open) });
  if (next === connection) return;
  const recovered = connection === "stopped" && next === "live";
  connection = next;
  connectionBanner!.hidden = next !== "retrying";
  appGoneBanner!.hidden = next !== "stopped";
  if (!recovered) return;
  // A stream that met another listener on the port gave up, so a returning app needs a new one; the next poll redraws the open view.
  relay?.reconnect();
  lastSnapshot = "";
  void projectPoller?.now();
}

// A session that could not reach the shared app serves this page itself, so the page says why another link may show the same project.
function showPrivateServer(privateServer: any) {
  if (!privateServer) return;
  document!.getElementById("private-server-reason")!.textContent = privateServer.reason ? `Reason: ${privateServer.reason}` : "";
  privateServerBanner!.hidden = false;
}

// Actions that need the server explain why they cannot run while the app is stopped instead of failing silently.
function requireApp() {
  if (connection !== "stopped") return true;
  showToast(STOPPED_MESSAGE);
  return false;
}

// Settings, from the status bar's gear or Ctrl+,: sections down its start edge for the appearance, the layout, the person's own settings,
// the record store, Prism's own runs, the coding agents, and About Prism. Each appearance, layout, and personal choice applies at once and is kept as the
// person's preference, as the appearance menu's did; Prism's own runs is this computer's action, drawn by the action list and applied with its own button.
// The person's own settings live on this machine beside Prism's application data, so the section reads them again each time Settings opens.
const settingsDialog = document.getElementById("settings-dialog");
// The phone layout, where Settings fills the window and shows one pane at a time.
const PHONE = matchMedia("(max-width: 720px)");
const PRISM_RUNS_TARGET = "machine:prism-runs";
let prismRunsList: any = null;
let prismRunsShown = false;

// The action list of Prism's own runs is drawn the first time its section is chosen, so a page that never opens it reads nothing for
// it, and the section shows once the list has its listing, or its error, rather than a loading line. shown() runs on each later draw.
function showPrismRuns(shown: any) {
  if (prismRunsList) return prismRunsShown;
  const root = document.getElementById("settings-prism-runs-actions")!;
  prismRunsList = createActionList({
    root,
    targets: [PRISM_RUNS_TARGET],
    api: actionApi,
    drafts: {},
    heading: () => ({ label: "Host and model", detail: "" }),
    emptyText: "This computer has no choice for Prism's own runs.",
    onRender: () => {
      if (prismRunsShown || root.querySelector(".action-loading")) return;
      prismRunsShown = true;
      // A listing drawn while the list is still being made shows the section only once the list is kept.
      queueMicrotask(shown);
    }
  });
  return prismRunsShown;
}

// The coding agents are read each time their section is chosen, since an agent installed, removed, or declared elsewhere changes the
// list, and the section shows once the first read has answered, rather than a loading line.
let codingAgents: any = null;
// A read of the registry may take its own 30 seconds before the list answers without it.
const CODING_AGENTS_DEADLINE_MS = 45000;
function showCodingAgents(shown: any) {
  if (!codingAgents) {
    codingAgents = createCodingAgents({
      root: document.getElementById("settings-agents-list"),
      read: () => appFetch("./api/coding-agents", { cache: "no-store", deadlineMs: CODING_AGENTS_DEADLINE_MS }),
      api: actionApi,
      canWrite: () => Boolean(writeSession()),
      shown: () => queueMicrotask(shown)
    });
  }
  const ready = codingAgents.ready();
  void codingAgents.refresh();
  return ready;
}

// The harnesses are read as the page loads, after each change, and each time their section is chosen, since a harness set up or changed
// elsewhere changes the list; each read sets or clears the Settings advice, and the section shows once the first read has answered.
let harnessesShown: (() => void) | null = null;
const harnesses = createHarnesses({
  root: document.getElementById("settings-harnesses-list"),
  request: (route: string, options: any) => appFetch(`${appRoot}${route}`, options),
  writeHeaders,
  canWrite: () => Boolean(writeSession()),
  shown: () => { if (harnessesShown) queueMicrotask(harnessesShown); },
  onListing: (listing: any, { first }: { first: boolean }) => { if (first) showUpdateToast(listing); }
});
function showHarnesses(shown: () => void) {
  harnessesShown = shown;
  const ready = harnesses.ready();
  void harnesses.refresh();
  return ready;
}

// After the personal server first starts at a newer release, the page that loads offers to update the plugins once per release in each
// browser, remembered in the browser's own storage, or once while the page stays loaded where that storage cannot be used.
const UPDATE_TOAST_KEY = "prism.review.update-toast";
let updateToastShown: string | null = null;
function showUpdateToast(listing: any) {
  if (listing?.offer !== true || listing.updatedFrom === null || listing.updatedFrom === undefined || typeof listing.release !== "string") return;
  if (updateToastShown === listing.release) return;
  try {
    if (localStorage.getItem(UPDATE_TOAST_KEY) === listing.release) return;
  } catch {
    // The page then remembers the toast only while it stays loaded.
  }
  updateToastShown = listing.release;
  try {
    localStorage.setItem(UPDATE_TOAST_KEY, listing.release);
  } catch {
  }
  (toast! as any).show?.(`Prism updated to release ${listing.release}`, { tone: "info", action: { text: "Update plugins", run: () => openSettings("harnesses") } });
}

// The desktop app that started this server, when one did: its Settings section, its sentence about notifications, and the quit dialog.
const desktopApp = createDesktopApp({
  request: (route: string, options: any) => appFetch(`${appRoot}${route}`, options),
  writeHeaders,
  canWrite: () => Boolean(writeSession()),
  toast: showToast,
  onFound: () => showNotifySetting(),
  openSettings: () => openSettings()
});

/**
 * Shows a URL that the desktop app opens in its window without loading the page again, and answers false for one that only a load can show:
 * a page of another workspace or server, any other parameter, and every page while this one can only read, since the URL brings a write grant.
 * An open dialog also keeps the load, which leaves the dialog behind.
 */
function showDesktopPlace(url: URL) {
  if (url.origin !== location.origin || !writeSession() || document.querySelector("dialog:modal")) return false;
  const names = [...url.searchParams.keys()];
  const desktop = url.searchParams.get("desktop");
  if (desktop !== null) return [appRoot, location.pathname].includes(url.pathname) && desktopApp.openNamed(desktop);
  const ref = url.searchParams.get("artifact");
  const item = url.searchParams.get("item");
  if (url.pathname !== location.pathname || !ref || names.some((name) => name !== "artifact" && name !== "item") || (item && ref !== "attention")) return false;
  if (item) void openAttentionAt(item);
  else openRef(ref);
  return true;
}

async function openAttentionAt(item: string) {
  (await import("./views/attention.js")).selectItem(item);
  openRef("attention");
}

// The desktop app dispatches this event for each place it opens, and loads the URL itself when no page takes the event.
function takeDesktopPlaces() {
  document.addEventListener("prism-desktop-open", (event: any) => {
    const url = event.detail?.url;
    if (typeof url === "string" && showDesktopPlace(new URL(url))) event.preventDefault();
  });
}

let showSettingsSection: (name: string) => void = () => {};

function startSettings() {
  const sections = document.getElementById("settings-sections");
  let current = "appearance";
  const showSection = (name: string) => {
    const chosen = current !== name;
    current = name;
    const ready = name === "prism-runs" ? showPrismRuns(() => { if (current === "prism-runs") showSection("prism-runs"); })
      : name === "agents" ? (chosen ? showCodingAgents(() => { if (current === "agents") showSection("agents"); }) : codingAgents?.ready() ?? false)
      : name === "harnesses" ? (chosen ? showHarnesses(() => { if (current === "harnesses") showSection("harnesses"); }) : harnesses.ready())
      : name === "about" ? (chosen ? showReleases(() => { if (current === "about") showSection("about"); }) : releasesRead)
      : name === "desktop" ? desktopApp.found()
      : true;
    for (const section of settingsDialog!.querySelectorAll(".settings-section")) (section as any).hidden = (section as any).dataset.section !== name || !ready;
    for (const item of sections!.querySelectorAll("prism-tree-item")) item.toggleAttribute("selected", item.getAttribute("value") === name);
  };
  // Opening Settings at a section chooses it again, so a section that reads its listing reads it once more.
  showSettingsSection = (name: string) => {
    if (current === name) current = "";
    showSection(name);
  };
  // On a phone Settings shows the list of sections or one section; choosing a section opens it, and All settings goes back to the list.
  const panes = settingsDialog!.querySelector<HTMLElement>(".settings")!;
  const back = document.getElementById("settings-back")!;
  sections!.addEventListener("prism-select", (event) => {
    const value = (event as any).detail?.value;
    if (!value) return;
    showSection(value);
    panes.dataset.pane = "section";
    if (PHONE.matches) back.focus();
  });
  back.addEventListener("click", () => {
    panes.dataset.pane = "list";
    sections!.querySelector<HTMLElement>("prism-tree-item[selected]")?.focus();
  });
  // With advice the button opens Settings at the first advised section.
  document!.getElementById("settings-button")!.addEventListener("click", () => openSettings(firstAdvised()));
  startSettingsAdvice({ dialog: settingsDialog!, button: document.getElementById("settings-button")!, toast: (message, options) => showToast(message, options) });
  const root = document.documentElement;
  const theme = document.getElementById("settings-theme");
  const density = document.getElementById("settings-density");
  const sidebarChoice = document.getElementById("settings-sidebar");
  const showChoices = () => {
    theme!.setAttribute("value", root.dataset.themeChoice || "system");
    density!.setAttribute("value", root.dataset.density || "compact");
    sidebarChoice!.setAttribute("value", shell!.classList.contains("sidebar-collapsed") ? "hidden" : "shown");
    const width = preference("sidebar.width");
    document!.getElementById("settings-sidebar-width")!.textContent = width ? `${width} pixels wide; drag the sidebar's edge to change it.` : "The default width; drag the sidebar's edge to change it.";
  };
  showChoices();
  new MutationObserver(showChoices).observe(root, { attributes: true, attributeFilter: ["data-theme-choice", "data-density"] });
  new MutationObserver(showChoices).observe((shell as any), { attributes: true, attributeFilter: ["class", "style"] });
  theme!.addEventListener("change", (event) => {
    const value = (event as any).detail?.value;
    if (THEMES.includes(value)) savePreferences({ theme: value }).catch(() => showToast("The appearance applies here, but the review app could not store it."));
  });
  density!.addEventListener("change", (event) => {
    const value = (event as any).detail?.value;
    if (DENSITIES.includes(value)) savePreferences({ density: value }).catch(() => showToast("The appearance applies here, but the review app could not store it."));
  });
  sidebarChoice!.addEventListener("change", (event) => setSidebarCollapsed((event as any).detail?.value === "hidden"));
  document!.getElementById("settings-sidebar-reset")!.addEventListener("click", () => setSidebarWidth(null, { remember: true }));
  // The quiet-branch threshold is saved once the person commits a whole number of days in its range, with Enter or by leaving the field.
  const quietDays: any = document.getElementById("settings-quiet-days");
  const saveQuietDays = () => {
    const control = quietDays.control;
    const days = Number(control?.value);
    if (!control?.validity.valid || !Number.isInteger(days) || days === preference("code.quietDays")) return;
    void setPreference("code.quietDays", days).catch(() => showToast("The Code place uses the new threshold here, but the review app could not store it."));
  };
  quietDays.addEventListener("change", saveQuietDays);
  quietDays.addEventListener("keydown", (event: any) => {
    if (event.key === "Enter") saveQuietDays();
  });
  for (const choice of settingsDialog!.querySelectorAll<HTMLElement>("prism-segmented[data-setting]")) {
    choice.addEventListener("change", (event) => savePersonalSetting(choice.dataset.setting, (event as any).detail?.value));
  }
  document!.getElementById("about-catalog")!.addEventListener("click", () => {
    (settingsDialog! as any).close();
    openCatalog();
  });
}

// Opens Settings on its list of sections, or, with `section`, at that section, also on a phone.
function openSettings(section: string | null = null) {
  // The quiet-branch threshold belongs to the Code place, so Settings offers it in a workspace that has one.
  document.getElementById("settings-quiet-row")!.hidden = !codeRepositories.length;
  (document.getElementById("settings-quiet-days") as any).value = String(preference("code.quietDays"));
  if (settingsDialog!.querySelector('.settings-section[data-section="agents"]:not([hidden])')) void codingAgents?.refresh();
  if (settingsDialog!.querySelector('.settings-section[data-section="about"]:not([hidden])')) showReleases(() => {});
  if (settingsDialog!.querySelector('.settings-section[data-section="harnesses"]:not([hidden])') && !section) void harnesses.refresh();
  if (section) showSettingsSection(section);
  showNotifySetting();
  void desktopApp.refresh();
  // On a phone Settings opens on its list of sections, or on the section it was opened at.
  settingsDialog!.querySelector<HTMLElement>(".settings")!.dataset.pane = section ? "section" : "list";
  (settingsDialog! as any).show();
  showPersonalAccess();
  loadPersonalSettings();
}

// Desktop notifications for new questions: the browser's permission for this page, and the button that asks for it while the browser has not been asked;
// on a desktop server the desktop app notifies instead, so the row offers no button.
function showNotifySetting() {
  const permission = typeof Notification === "undefined" ? null : Notification.permission;
  document.getElementById("settings-notify-row")!.hidden = permission === null && !desktopApp.found();
  const slot = document.getElementById("settings-notify")!;
  slot.innerHTML = notifyControl(permission, desktopApp.found());
  slot.querySelector("[data-notify]")?.addEventListener("click", () => {
    void Notification.requestPermission().finally(showNotifySetting);
  });
}

// A tab without a write session shows the personal choices at their values but disabled, and the page's read-only banner says why.
function showPersonalAccess() {
  const writable = Boolean(writeSession());
  for (const choice of settingsDialog!.querySelectorAll("prism-segmented[data-setting]")) choice.toggleAttribute("disabled", !writable);
  if (!writable) readOnlyNotice();
}

const PERSONAL_SETTINGS_ROUTE = "./api/personal-settings";
const PERSONAL_SOURCES: Record<string, { label: string; tone: string }> = {
  chosen: { label: "Your choice", tone: "accent" },
  adopted: { label: "Adopted from a repository's configuration", tone: "info" },
  repository: { label: "From this repository's configuration", tone: "neutral" },
  default: { label: "Default", tone: "neutral" }
};
let personalSettings: any = null;
let personalReads = 0;

// Shows each setting at the value Prism uses, its source, and the warning when Prism cannot read the person's settings file.
function showPersonalSettings(answer: any) {
  personalSettings = answer;
  for (const choice of settingsDialog!.querySelectorAll<HTMLElement>("prism-segmented[data-setting]")) {
    const value = answer?.settings?.[choice.dataset.setting!];
    if (typeof value === "string") choice.setAttribute("value", value);
  }
  for (const holder of settingsDialog!.querySelectorAll<HTMLElement>(".settings-source[data-source]")) {
    const source = PERSONAL_SOURCES[answer?.sources?.[holder.dataset.source!]];
    holder.hidden = !source;
    if (!source) continue;
    const badge = holder.querySelector("prism-badge")!;
    badge.setAttribute("tone", source.tone);
    badge.textContent = source.label;
  }
  document.getElementById("settings-personal-problem")!.hidden = !answer?.problem;
}

async function loadPersonalSettings() {
  const read = ++personalReads;
  try {
    const answer = await fetchJson(PERSONAL_SETTINGS_ROUTE);
    if (read === personalReads) showPersonalSettings(answer);
  } catch {
    // An unreachable review app keeps the values the section last showed.
  }
}

// Saves one choice at once; a refusal names Prism's reason and checks the value Prism uses again.
async function savePersonalSetting(name: string | undefined, value: any) {
  if (!name || typeof value !== "string") return;
  const read = ++personalReads;
  let message: string | null = null;
  try {
    const response = await appFetch(PERSONAL_SETTINGS_ROUTE, { method: "PUT", headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify({ [name]: value }) });
    const text = await response.text();
    let answer: any = null;
    try {
      answer = JSON.parse(text);
    } catch {
    }
    if (response.ok && answer) {
      if (read === personalReads) showPersonalSettings(answer);
      showToast("Saved on this machine. This change reaches no one else.", { tone: "success" });
      return;
    }
    message = answer?.message || text || `the review app answered ${response.status}.`;
  } catch (error: any) {
    message = error?.message || "the review app did not answer.";
  }
  showToast(`Prism could not save this change: ${message}`, { tone: "danger" });
  if (personalSettings) showPersonalSettings(personalSettings);
  await loadPersonalSettings();
}

function openCatalog() {
  window.open(new URL("./kit/catalog", location.href).href, "_blank", "noopener");
}

// About Prism reads the personal server's release, who started it, and its sessions of another release each time the section opens,
// and shows the section once the first read has answered, rather than a loading line; a failed read keeps what the section last showed.
const STARTERS: Record<string, string> = { plugin: "Started by a Prism plugin", desktop: "Started by the Prism desktop app" };
let releasesRead = false;
let releaseReads = 0;
function showReleases(shown: () => void) {
  const read = ++releaseReads;
  void fetchJson(`${appRoot}api/releases`).then((answer: any) => {
    if (read === releaseReads) drawReleases(answer);
  }, () => {}).finally(() => {
    if (read !== releaseReads) return;
    releasesRead = true;
    shown();
  });
  return releasesRead;
}

function drawReleases(answer: any) {
  if (typeof answer?.release === "string") showAboutVersion(answer.release);
  const starter = document.getElementById("about-starter")!;
  starter.textContent = STARTERS[answer?.startedBy] ?? "";
  starter.hidden = !starter.textContent;
  const holder = document.getElementById("about-releases")!;
  const sessions = Array.isArray(answer?.sessions) ? answer.sessions : [];
  holder.hidden = sessions.length === 0;
  holder.innerHTML = sessions.length === 0 ? "" : `<h4 id="about-releases-heading" class="about-releases-heading">Sessions on another release</h4><div class="prism-rows" role="list" aria-labelledby="about-releases-heading">${sessions.map(releaseSessionHtml).join("")}</div>`;
}

// One session of another release: its client, its project folder, its plugin release, and the sentence that says how to align it.
function releaseSessionHtml(session: any) {
  const client = typeof session?.client?.name === "string" ? [session.client.name, session.client.version].filter((part) => typeof part === "string" && part).join(" ") : "Unknown client";
  const folder = typeof session?.projectDir === "string" && session.projectDir ? `<span class="about-release-folder">${escapeHtml(session.projectDir)}</span>` : `<span class="settings-hint">No project</span>`;
  return `<prism-row icon="agent" tone="warning" wrap stack>${escapeHtml(client)}
    <span slot="detail">${folder}<span>${escapeHtml(session?.alignment ?? "")}</span></span>
    <prism-badge slot="kind" tone="warning">Plugin release ${escapeHtml(session?.release ?? "")}</prism-badge>
  </prism-row>`;
}

function showAboutVersion(version: any) {
  const shown = document.getElementById("about-version");
  if (shown) shown.textContent = typeof version === "string" && version ? version : "not known";
}

function showToast(message: any, { tone = "neutral", action = undefined }: any = {}) {
  (toast! as any).show?.(message, { tone, action });
}

function setDiagramScale(section: any, scale: any) {
  const svg = section.querySelector("svg");
  if (!svg) {
    return;
  }
  const nextScale = Math.min(2.5, Math.max(0.35, scale));
  section.dataset.scale = String(nextScale);
  svg.style.width = `${Number(section.dataset.naturalWidth) * nextScale}px`;
  svg.style.height = `${Number(section.dataset.naturalHeight) * nextScale}px`;
  section.querySelector("[data-scale-label]").textContent = `${Math.round(nextScale * 100)}%`;
  // The canvas's dotted grid scales with the diagram.
  section.querySelector(".diagram-output")?.setAttribute("scale", String(nextScale));
}

function configureDiagram(section: any, source: any) {
  const svg = section.querySelector("svg");
  if (!svg) {
    return;
  }
  const width = Number.parseFloat(svg.getAttribute("width")) || svg.getBoundingClientRect().width;
  const height = Number.parseFloat(svg.getAttribute("height")) || svg.getBoundingClientRect().height;
  section.dataset.naturalWidth = String(width);
  section.dataset.naturalHeight = String(height);
  section.dataset.scale = "1";

  section.addEventListener("click", async (event: any) => {
    const control = event.target.closest("[data-action]");
    const action = control?.dataset.action;
    if (!action) {
      return;
    }
    const currentScale = Number(section.dataset.scale);
    if (action === "zoom-in") {
      setDiagramScale(section, currentScale + 0.15);
    } else if (action === "zoom-out") {
      setDiagramScale(section, currentScale - 0.15);
    } else if (action === "reset") {
      setDiagramScale(section, 1);
    } else if (action === "source") {
      const sourcePanel = section.querySelector(".diagram-source");
      sourcePanel.hidden = !sourcePanel.hidden;
      control.setAttribute("aria-expanded", String(!sourcePanel.hidden));
      const word = sourcePanel.hidden ? "Show source" : "Hide source";
      control.setAttribute("label", word);
      control.setAttribute("tip", word);
    } else if (action === "copy") {
      try {
        await navigator.clipboard.writeText(source);
        showToast("PlantUML source copied.");
      } catch {
        showToast("The browser could not copy the source.");
      }
    }
  });
}

// The PlantUML runtime draws one diagram at a time, so previews, the side panel, and the open tab take turns.
let plantUmlQueue = Promise.resolve();

// The runtime sets style attributes on the SVG it builds, which the page's style policy refuses and reports, so they are left out while it draws:
// the stylesheet sets PlantUML's preserved text spacing, and a diagram's background color is also a rectangle the runtime draws.
const setAttribute = Element.prototype.setAttribute;
function holdStyleAttributes() {
  Element.prototype.setAttribute = function setAttributeWithoutStyle(name, value) {
    if (this instanceof SVGElement && String(name).toLowerCase() === "style") return;
    setAttribute.call(this, name, value);
  };
  return () => {
    Element.prototype.setAttribute = setAttribute;
  };
}

function drawPlantUml(source: any) {
  const drawn = plantUmlQueue.then(() => new Promise<any>((resolve) => {
    const release = holdStyleAttributes();
    const finish = (result: any) => {
      release();
      resolve(result);
    };
    try {
      renderToString(source.split(/\r?\n/), (svg: any) => {
        finish(svg.includes("Syntax Error") ? { error: "PlantUML reported a syntax error." } : { svg: svg.replace(/ style="[^"]*"/g, "") });
      }, (message: any) => finish({ error: String(message) }), { maxSvgSize: 8192 });
    } catch (error) {
      finish({ error: String(error?.message ?? error) });
    }
  }));
  plantUmlQueue = drawn.catch(() => {});
  return drawn;
}

// Each shown diagram keeps the SVG text the runtime returned, so a theme change recolors a fresh copy rather than a recolored one.
const shownDiagrams = new Set();

/** Puts the runtime's SVG text on a sheet and recolors it for the theme computed there. */
function placeDiagram(sheet: any, svgText: any) {
  sheet.innerHTML = svgText;
  themeDiagram(sheet.querySelector("svg"));
}

function retheme() {
  for (const shown of shownDiagrams) {
    if (!(shown as any).sheet.isConnected) {
      shownDiagrams.delete(shown);
      continue;
    }
    placeDiagram((shown as any).sheet, (shown as any).svg);
    (shown as any).restore?.();
  }
}

function watchDiagramTheme() {
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

/** Shows a drawn SVG on a sheet, recolored now and again whenever the theme changes; `restore` reapplies a zoom after each recoloring. */
function showDiagram(sheet: any, svgText: any, restore: any = null) {
  for (const shown of shownDiagrams) if ((shown as any).sheet === sheet) shownDiagrams.delete(shown);
  placeDiagram(sheet, svgText);
  shownDiagrams.add({ sheet, svg: svgText, restore });
}

async function renderDiagram(source: any, target: any, section: any, { fit = false }: any = {}) {
  const drawn = await drawPlantUml(source);
  if (drawn.error) {
    target.innerHTML = `<p class="error">${escapeHtml(drawn.error)}</p>`;
    return;
  }
  showDiagram(target, drawn.svg, () => setDiagramScale(section, Number(section.dataset.scale) || 1));
  configureDiagram(section, source);
  // A narrow place, such as the side panel, starts the diagram at the width it has, and the zoom buttons still reach every size.
  if (fit) {
    const room = target.clientWidth - 2 * Number.parseFloat(getComputedStyle(target).paddingLeft || "0");
    const natural = Number(section.dataset.naturalWidth);
    if (room > 0 && natural > room) setDiagramScale(section, room / natural);
  }
}

// A diagram is named by the title its source gives, or by its own name in words, never its file name.
function diagramName(path: any, source = "") {
  const title = /^\s*title\s+(.+?)\s*$/im.exec(source)?.[1];
  if (title) return title;
  const words = fileName(path).replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Diagram";
}

// A compact card leaves the name to its container, such as the side panel, whose header already names the diagram.
function diagramCard(diagram: any, { compact = false }: any = {}) {
  const section = document.createElement("prism-panel");
  section.className = `diagram-view${compact ? " is-compact" : ""}`;
  section.setAttribute("variant", compact ? "plain" : "card");
  if (!compact) {
    section.setAttribute("heading", diagramName(diagram.path, diagram.source));
    section.setAttribute("eyebrow", "Diagram");
  }
  section.innerHTML = `
    <div slot="tools" class="diagram-tools" role="group" aria-label="Diagram controls">
      <prism-button variant="ghost" size="sm" shape="square" data-action="zoom-out" label="Zoom out" tip="Zoom out"><prism-icon name="minus" size="sm" aria-hidden="true"></prism-icon></prism-button>
      <prism-button variant="ghost" size="sm" data-action="reset" data-scale-label tip="Reset zoom to 100%">100%</prism-button>
      <prism-button variant="ghost" size="sm" shape="square" data-action="zoom-in" label="Zoom in" tip="Zoom in"><prism-icon name="plus" size="sm" aria-hidden="true"></prism-icon></prism-button>
      <prism-button variant="ghost" size="sm" shape="square" data-action="source" aria-expanded="false" label="Show source" tip="Show source"><prism-icon name="code" size="sm" aria-hidden="true"></prism-icon></prism-button>
      <prism-button variant="ghost" size="sm" shape="square" data-action="copy" label="Copy" tip="Copy PlantUML source"><prism-icon name="copy" size="sm" aria-hidden="true"></prism-icon></prism-button>
    </div>
    <prism-canvas class="diagram-output" pannable><prism-spinner label="Rendering diagram"></prism-spinner></prism-canvas>
    <div class="diagram-source" hidden><prism-code language="plantuml"><pre><code>${highlight(diagram.source, "plantuml")}</code></pre></prism-code></div>`;
  return section;
}

function fileName(path: any) {
  return path.split("/").pop();
}

// A design view's clause link opens its contract's page at that clause, also when that page is the one showing.
function openClause(ref: any, number: any) {
  requestClause(ref, number);
  if (ref !== selectedPath) {
    openRef(ref);
    return;
  }
  lastSnapshot = "";
  void showArtifact(ref);
}

function fileType(path: any) {
  return path.split(".").pop().toUpperCase();
}

// Names a page or file for the page bar, the palette, and the side panel: Prism's records by title and kind, repository files by their path.
function titleIndex() {
  return new Map((navigation.index ?? []).filter((entry) => (entry as any).kind === "initiative" || (entry as any).kind === "slice").map((entry) => [(entry as any).ref, (entry as any).label]));
}

function describe(path: any) {
  // A store artifact is listed by its store:<location> ref, which the checkout's path maps to.
  const record = (prismRecords.has(path) || prismRecords.has(localTab(path)) || path.startsWith(".prism/")) && recordKind(path);
  if (!record) return { label: fileName(path), kind: "File", owner: null, code: true };
  return { ...recordLabel(path, titleIndex()), code: false };
}

function pageLabel(path: any) {
  const parsed = parseEntityRef(path);
  if (!parsed) {
    const named = describe(path);
    return named.code ? path : named.label === named.kind ? named.kind : `${named.kind} · ${named.label}`;
  }
  if (parsed.kind === "knowledge") return KNOWLEDGE_PAGES[(parsed.page as any)];
  if (parsed.kind === "agents") return ENTITY_LABELS.agents;
  if (parsed.page) return attentionPageLabel(path, parsed.page);
  if (ENTITY_LABELS[parsed.kind]) return ENTITY_LABELS[parsed.kind];
  const indexed = (navigation.index?.find((entry) => (entry as any).ref === path) as any)?.label;
  if (indexed) return indexed;
  if (currentContext?.ref === path) return currentContext.value.trail.at(-1)?.label ?? path;
  return parsed.kind === "slice" ? parsed.slug : parsed.id;
}

// A filtered page of Attention is named by its filter: a kind, Answered & closed, Activity log, the roadmap's questions, or an initiative's title.
function attentionPageLabel(path: any, page: any) {
  if (currentContext?.ref === path) return currentContext.value.trail.at(-1)?.label ?? path;
  const kind = [...ATTENTION_KINDS, ["answered", "Answered & closed"], ["activity", "Activity log"], ["roadmap-questions", "Roadmap questions"]].find(([name]) => name === page);
  if (kind) return kind[1];
  const id = page.replace(/^work\//, "");
  return (navigation as any).places?.attention?.work?.find((entry: any) => entry.id === id)?.title ?? (navigation.initiatives?.find((item) => (item as any).id === id) as any)?.title ?? id;
}

// The trail of the page's place, initiative, and slice by title; a record of Prism's ends with its kind, since the crumbs before it name its owner.
// The first crumb of a page of a place names the place and carries it, so the page bar draws it as the link that chooses the place.
function trailOf(path: any) {
  const trail = currentContext?.ref === path ? currentContext.value.trail : [{ ref: path, label: pageLabel(path) }];
  return trail.map((crumb: any, index: number) => {
    if (crumb.place) return { ref: crumb.ref, label: crumb.label, place: crumb.place };
    if (!crumb.ref || parseEntityRef(crumb.ref)) return { ref: crumb.ref, label: crumb.ref === null && crumb.label === "Files" && !describe(path).code ? "Documents" : crumb.label };
    const named = describe(crumb.ref);
    // A code file's crumb keeps the label its context gives, its repository, folders, and name, rather than its address.
    if (named.code) return { ref: crumb.ref, label: isCodeRef(crumb.ref) ? crumb.label : crumb.ref, code: true };
    const owned = index > 0 && trail.slice(0, index).some((before: any) => before.label === named.owner);
    return { ref: crumb.ref, label: owned || named.label === named.kind ? named.kind : named.label };
  });
}

const STATE_WORDS: Record<string, any> = { emerging: "Emerging", envisioned: "Envisioned", planned: "Planned", "in-progress": "In progress", shipped: "Shipped", superseded: "Superseded", killed: "Killed", merged: "Merged", split: "Split", unlisted: "Not on the roadmap" };
const STATUS_WORDS: Record<string, any> = { "not-started": "Not started", "in-progress": "In progress", blocked: "Blocked", split: "Split", done: "Done" };
const PHASE_STEPS = [["requirements", "Requirements"], ["design", "Design"], ["frozen", "Tests frozen"], ["build", "Build"], ["review", "Review"], ["shipped", "Shipped"]];

function pageHref(ref: any) {
  return `./review?artifact=${encodeURIComponent(ref)}`;
}

function kitElement(tag: any, attributes: any = {}, text = "") {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries<any>(attributes)) if (value !== null && value !== undefined && value !== false) node.setAttribute(name, value === true ? "" : String(value));
  if (text) node.textContent = text;
  return node;
}

// The sidebar's rows by value as it drew them last, and the rows of the draw under way, which keeps a row the draw leaves as it was:
// a redraw then moves that row rather than replacing it, so a reader of the sidebar, a screen reader among them, never meets a row that left the page while it still shows.
let drawnRows = new Map<string, any>();
let drawingRows: Map<string, any> | null = null;

function keptRow(value: string, label: string, { selected, expanded, tip, href, meta, content, children }: any) {
  const kept = drawingRows ? drawnRows.get(value) : null;
  if (!kept || kept.rowContent !== content || kept.rowChildren.length !== children.length || kept.rowChildren.some((child: any, index: number) => child !== children[index])) return null;
  const same = (name: string, wanted: any) => kept.getAttribute(name) === (wanted === null || wanted === undefined || wanted === "" ? null : String(wanted));
  if (!same("label", label) || !same("tip", tip) || !same("href", href) || !same("meta", meta) || kept.hasAttribute("selected") !== Boolean(selected) || kept.hasAttribute("expanded") !== Boolean(expanded)) return null;
  drawnRows.delete(value);
  return kept;
}

function treeItem(value: any, label: string, { selected = false, expanded = false, start = [], end = [], children = [], tip = null, href = pageHref(value), meta = null }: any = {}) {
  const content = JSON.stringify([start.map((node: any) => node.outerHTML ?? node.textContent), end.map((node: any) => node.outerHTML ?? node.textContent)]);
  const kept = keptRow(String(value), label, { selected, expanded, tip, href, meta, content, children });
  if (kept) {
    drawingRows!.set(String(value), kept);
    return kept;
  }
  const item: any = document.createElement("prism-tree-item");
  item.rowContent = content;
  item.rowChildren = children;
  if (drawingRows && !drawingRows.has(String(value))) drawingRows.set(String(value), item);
  item.setAttribute("value", value);
  item.setAttribute("label", label);
  if (href) item.setAttribute("href", href);
  if (tip) item.setAttribute("tip", tip);
  if (meta !== null && meta !== undefined && meta !== "") item.setAttribute("meta", String(meta));
  item.toggleAttribute("selected", selected);
  item.toggleAttribute("expanded", expanded);
  for (const node of start) {
    node.slot = "start";
    item.append(node);
  }
  for (const node of end) {
    node.slot = "end";
    item.append(node);
  }
  item.append(...children);
  return item;
}

function tree(label: string, items: any, { branching = false }: any = {}) {
  const holder = document.createElement("prism-tree");
  holder.setAttribute("label", label);
  holder.toggleAttribute("branching", branching);
  holder.append(...items);
  return holder;
}

// A group of a place's sidebar starts with its name as a level 3 heading, and its count when it has one.
function section(label: string, count = null) {
  const heading = element("h3", "prism-group-heading");
  heading.append(element("span", "", label));
  if (count !== null) heading.append(element("span", "prism-group-count", String(count)));
  return heading;
}

function badge(text: string, tone = "neutral", tip = null) {
  const node = element("prism-badge", "", text);
  node.setAttribute("variant", "count");
  node.setAttribute("tone", tone);
  if (tip) node.setAttribute("tip", tip);
  return node;
}

function navIcon(name: string) {
  return kitElement("prism-icon", { name });
}

function meta(text: string) {
  return element("span", "nav-meta", text);
}

// The phase a slice is in, as the roadmap draws it: a slice that has not started and has no design is in no phase yet.
function slicePhaseStep(node: any) {
  if (node.status === "not-started" && !node.designed) return null;
  const index = currentPhase({ status: node.status, design: node.designed ? { review: node.review } : null });
  return PHASE_STEPS[Math.min(index, PHASE_STEPS.length - 1)];
}

function isActiveSlice(node: any, ref: any) {
  if (node.status === "in-progress" || node.status === "blocked") return true;
  const claim = claimIndex?.claimFor(ref);
  return Boolean(claim && !claim.expired);
}

// A claim's line for a tooltip: who holds the slice, for what, and until when.
function claimLine(claim: any) {
  if (!claim) return null;
  const end = Date.parse(claim.expiresAt);
  const until = Number.isFinite(end) ? `${claim.expired || end <= Date.now() ? "expired" : "until"} ${new Date(end).toLocaleString()}` : null;
  return [`${claim.label} holds it for ${claim.activity}`, until].filter(Boolean).join(", ");
}

function leafCounts(nodes: any) {
  const leaves = nodes.filter((node: any) => node.depth > 0 && !node.hasChildren);
  return { done: leaves.filter((node: any) => node.status === "done").length, total: leaves.length };
}

// A split slice's glyph sums up its descendants: shipped once all are done, in progress once one has started, planned before.
function branchState(id: string, nodes: any, slug: string) {
  const below: any[] = [];
  const visit = (parent: any) => {
    for (const child of nodes.filter((node: any) => node.parent === parent)) {
      below.push(child);
      visit(child.slug);
    }
  };
  visit(slug);
  const leaves = below.filter((node) => !node.hasChildren);
  if (leaves.length && leaves.every((node) => node.status === "done")) return "shipped";
  if (below.some((node) => node.status !== "not-started" || isActiveSlice(node, `slice:${id}/${node.slug}`))) return "in-progress";
  return "planned";
}

// A slice is being worked on while it is in progress or under a live claim.
function isWorkingSlice(node: any, ref: any) {
  if (node.status === "in-progress") return true;
  const claim = claimIndex?.claimFor(ref);
  return Boolean(claim && !claim.expired);
}

function isBelow(bySlug: any, node: any, ancestor: any) {
  for (let slug = node.parent; slug; slug = bySlug.get(slug)?.parent) if (slug === ancestor) return true;
  return false;
}

// One slice of Work as a row: its phase glyph in its phase's color, or a split slice's state glyph, its title, `Blocked`, its blocking findings, and its holder.
function sliceRow(id: string, node: any, nodes: any) {
  const ref = `slice:${id}/${node.slug}`;
  const start = [];
  const end = [];
  const status = STATUS_WORDS[node.status] ?? node.status;
  const phase = slicePhaseStep(node);
  const bySlug = new Map(nodes.map((other: any) => [other.slug, other]));
  let stateWord;
  if (node.hasChildren) {
    const state = branchState(id, nodes, node.slug);
    stateWord = `Split · ${STATE_WORDS[state]}`;
    start.push(kitElement("prism-status", { value: state, label: stateWord, "glyph-only": true }));
  } else {
    stateWord = [phase ? phase[1] : null, status].filter(Boolean).join(" · ");
    start.push(kitElement("prism-phase", { phase: phase?.[0] ?? null, label: stateWord }));
  }
  if (node.status === "blocked") end.push(element("span", "prism-tree-flag", "Blocked"));
  if (node.blocking) end.push(badge(String(node.blocking), "danger", (`${node.blocking} blocking ${node.blocking === 1 ? "finding" : "findings"}` as any)));
  const claim = claimIndex?.claimFor(ref);
  if (claim) end.push(claimElement(claim, "avatar"));
  const counts = node.hasChildren ? leafCounts(nodes.filter((other: any) => isBelow(bySlug, other, node.slug))) : null;
  const tip = [node.title, stateWord, counts && counts.total ? `${counts.done} of ${counts.total} shipped` : null, node.blocking ? `${node.blocking} blocking ${node.blocking === 1 ? "finding" : "findings"}` : null, claimLine(claim)].filter(Boolean).join(" · ");
  return treeItem(ref, node.title, { selected: selectedPath === ref, start, end, tip });
}

// The most unfinished slices an expanded initiative of Work lists before the row that leads to all of them.
const WORK_SHORT_LIST = 5;

/**
 * One initiative of Work: its state glyph, its title, and its shipped leaf slices out of all.
 * Expanded, it lists at most five unfinished leaf slices, the open one first, then those being worked on, then blocked ones, then the rest,
 * each part in the order of the slice tree, and then one row for the rest that opens the initiative's page.
 * While the filter holds text, it lists the slices whose titles hold it instead, and expands when one does.
 */
function workInitiativeItem(item: any, nodes: any, scope: any, query: any) {
  const ref = `initiative:${item.id}`;
  const inScope = scope.kind === "initiative" && scope.id === item.id;
  const leaves = nodes.filter((node: any) => node.depth > 0 && !node.hasChildren);
  const counts = leafCounts(nodes);
  const state = item.state;
  const stateWord = STATE_WORDS[item.state] ?? item.state;
  const end = counts.total ? [meta(`${counts.done}/${counts.total}`)] : [];
  const tip = [item.title, stateWord, counts.total ? `${counts.done} of ${counts.total} shipped` : null].filter(Boolean).join(" · ");
  const sliceRef = (node: any) => `slice:${item.id}/${node.slug}`;
  let children;
  let expanded;
  if (query) {
    children = nodes.filter((node: any) => node.depth > 0 && node.title.toLowerCase().includes(query)).map((node: any) => sliceRow(item.id, node, nodes));
    expanded = children.length > 0;
  } else {
    const unfinished = leaves.filter((node: any) => node.status !== "done");
    const open = inScope ? unfinished.find((node: any) => node.slug === scope.current) : null;
    const rest = unfinished.filter((node: any) => node !== open);
    const working = rest.filter((node: any) => isWorkingSlice(node, sliceRef(node)));
    const blocked = rest.filter((node: any) => !working.includes(node) && node.status === "blocked");
    const others = rest.filter((node: any) => !working.includes(node) && !blocked.includes(node));
    const shown = [open, ...working, ...blocked, ...others].filter(Boolean).slice(0, WORK_SHORT_LIST);
    children = shown.map((node) => sliceRow(item.id, node, nodes));
    const more = unfinished.length - shown.length;
    const done = leaves.length - unfinished.length;
    if (more > 0 || done > 0) {
      const label = more > 0 ? `${more} more unfinished` : "All slices";
      const moreTip = [more > 0 ? `${more} more unfinished` : null, done > 0 ? `${done} done` : null].filter(Boolean).join(", ");
      children.push(treeItem(ref, label, { start: [navIcon("more")], end: done > 0 ? [meta(`${done} done`)] : [], tip: `${moreTip}: open ${item.title} for all its slices` }));
    }
    // An initiative expands when the person expanded it, when its page or one of its slices' pages is open, or when one of its slices is being worked on.
    const hasWorking = nodes.some((node: any) => node.depth > 0 && isWorkingSlice(node, sliceRef(node)));
    expanded = children.length > 0 && (treeToggles.get(ref) ?? (inScope || hasWorking));
  }
  return treeItem(ref, item.title, { selected: selectedPath === ref, expanded, start: [kitElement("prism-status", { value: state, label: stateWord, "glyph-only": true })], end, children, tip });
}

// The scope label that a store ref's location names: <repository>/<component>, <repository>, or workspace.
function scopeOfRef(ref: any) {
  const names = ref.slice(STORE_REF.length).split("/");
  if (names[0] !== "repositories" || names.length < 3) return "workspace";
  return names[2] === "components" && names.length > 4 ? `${names[1]}/${names[3]}` : names[1];
}

// A store artifact's location below its scope's folder, such as requirements/billing.md, as the Jump palette names it.
function belowScope(ref: any) {
  const names = ref.slice(STORE_REF.length).split("/");
  const at = names[0] === "repositories" && names.length > 2 ? names[2] === "components" && names.length > 4 ? 4 : 2 : 0;
  return names.slice(at).join("/");
}

// The scope filter atop Knowledge: one chip per scope with its count of artifacts, and All scopes while it narrows; it narrows every count and list of Knowledge and the Jump palette.
function scopeFilterChips() {
  const holder = element("div", "nav-scope-filter");
  holder.dataset.scopeFilter = "";
  holder.setAttribute("role", "group");
  holder.setAttribute("aria-label", "Scope filter");
  for (const scope of storeScopes) {
    const chip = element("prism-chip", "", scope.label);
    chip.setAttribute("interactive", "");
    chip.setAttribute("pressed", String(Boolean(scopeFilter?.has(scope.label))));
    chip.setAttribute("tip", scopeFilter?.has(scope.label) ? `Stop narrowing to ${scope.label}` : `Show only ${scope.label} and the other chosen scopes`);
    chip.append(Object.assign(element("span", "", String(scope.artifacts)), { slot: "meta" }));
    chip.addEventListener("click", () => {
      const next = new Set(scopeFilter ?? []);
      if (next.has(scope.label)) next.delete(scope.label);
      else next.add(scope.label);
      setScopeFilter(next);
    });
    holder.append(chip);
  }
  if (scopeFilter) {
    const all = element("prism-chip", "", "All scopes");
    all.setAttribute("interactive", "");
    all.setAttribute("tip", "Show every scope again");
    all.addEventListener("click", () => setScopeFilter(null));
    holder.append(all);
  }
  return holder;
}

// Knowledge's Scopes section: the scope filter while the store holds more than one scope's artifacts, and the store's notes.
function scopeNavigation() {
  const notes = storeNotes.map((note) => element("p", "nav-note", note.message ?? String(note)));
  if (storeScopes.length < 2) return notes;
  const chosen = storeScopes.filter((scope) => scopeFilter?.has(scope.label)).length;
  return [section(scopeFilter ? `Scopes · ${chosen} of ${storeScopes.length}` : "Scopes"), scopeFilterChips(), ...notes];
}

// A kind's count in Knowledge: the workspace's count, or the sum over the chosen scopes while the scope filter narrows.
function scopedCount(kind: any, total: any) {
  const byScope = (navigation as any).library?.byScope?.[kind];
  if (!scopeFilter || !byScope) return total;
  return Object.entries<any>(byScope).reduce((sum, [label, count]) => sum + (scopeShown(label) ? count : 0), 0);
}

// The current place: the one the person chose last in this browser, or the one a `place=` address names, and Attention when none was stored.
const PLACE_KEY = "prism.review.place";

function readStoredPlace() {
  try {
    const stored = localStorage.getItem(PLACE_KEY);
    return placeNamed((stored as any)) ? stored : null;
  } catch {
    return null;
  }
}

function storePlace(name: string) {
  try {
    localStorage.setItem(PLACE_KEY, name);
  } catch {
    // A browser without storage keeps the place for this page only.
  }
}

// A lane whose heading the next drawn board scrolls into view.
let pendingLane: any = null;
{
  const address = new URLSearchParams(location.search);
  const lane = address.get("lane");
  if (address.get("artifact") === "roadmap" && LANES.some(([name]) => name === lane)) pendingLane = { path: "roadmap", lane };
}

const addressedPlace = new URLSearchParams(location.search).get("place");
// An address that names a store artifact and no place opens Knowledge, whose sidebar holds the store's scopes and the scope filter,
// and a Code address, a code file among them, opens the Code place.
const addressedRef = new URLSearchParams(location.search).get("artifact") ?? "";
const addressedRecord = /^store:/.test(addressedRef) ? "knowledge" : placeOf(addressedRef) === "code" ? "code" : null;
let currentPlace = placeNamed((addressedPlace as any)) ? addressedPlace : addressedRecord ?? readStoredPlace() ?? DEFAULT_PLACE;
if (placeNamed((addressedPlace as any))) storePlace((addressedPlace as any));

// The page names no place until it knows the current one, and names it at once, before the workspace loads, so a person whose place is History never sees Attention first.
function showPlaceHead() {
  const place = placeNamed((currentPlace as any));
  placeHead!.setAttribute("heading", place!.label);
  placeHead!.setAttribute("subtitle", place!.subtitle);
  sidebar!.setAttribute("aria-label", place!.label);
}
showPlaceHead();

/**
 * Makes a place current and shows its sidebar, also when the sidebar was hidden; the open page stays.
 * Choosing Roadmap on the rail also opens the Roadmap page, as its sidebar link would; choosing the current place again changes nothing.
 */
function choosePlace(name: string, { fromRail = false, keep = false }: any = {}) {
  if (!placeNamed(name)) return;
  if (wideWindow.matches && shell!.classList.contains("sidebar-collapsed")) setSidebarFlyout(true);
  if (name === currentPlace) return;
  currentPlace = name;
  storePlace(name);
  renderNavigation();
  // Roadmap opens its page as a sidebar link would, in a kept tab from a Ctrl or Cmd click; in the drawer the place shows first,
  // and the drawer closes once the page has opened and the person has seen the place switch, as it does after any page chosen in it.
  // Code opens on All work and branches the first time, and then on the address it showed last, so its sidebar's chosen row and its page agree.
  if (fromRail && (name === "roadmap" || name === "code")) {
    const ref = name === "code" ? readCodeAddress() ?? "code" : "roadmap";
    const drawn = (navDrawer! as any).isOpen;
    const shown = openRef(ref, { keep, keepDrawer: true });
    if (drawn) closeDrawerAfter(shown, ref);
  }
  if (name === "code") void loadCodePlace();
}

// A place shows on the rail while it has something to show: Code only in a workspace whose store registers a repository.
const placeShown = (name: string) => name !== "code" || codeRepositories.length > 0;

// The current place, or the default place once the current one is not shown, as after the workspace's last repository left its store.
function keepShownPlace() {
  if (placeShown((currentPlace as any))) return;
  currentPlace = DEFAULT_PLACE;
  storePlace(DEFAULT_PLACE);
}

// The rail's place buttons, in the order of PLACES; the Attention button counts the recorded questions that wait for an answer.
function renderRail(rail: any, questions: any) {
  const items = new Map([...rail.querySelectorAll("prism-rail-item[data-place]")].map((item) => [item.dataset.place, item]));
  for (const [index, place] of PLACES.entries()) {
    let item = items.get(place.name);
    if (!placeShown(place.name)) {
      item?.remove();
      items.delete(place.name);
      continue;
    }
    if (!item) {
      item = kitElement("prism-rail-item", { "data-place": place.name, value: place.name, label: place.label, icon: place.icon });
      // A place that shows later, such as Code once a repository is registered, takes its place in the rail's order.
      const next = PLACES.slice(index + 1).map((later) => items.get(later.name)).find(Boolean);
      if (next) next.before(item);
      else rail.append(item);
      items.set(place.name, item);
    }
    item.setAttribute("pressed", String(place.name === currentPlace));
    if (place.name === "attention" && questions > 0) {
      item.setAttribute("count", String(questions));
      item.setAttribute("count-label", `${questions} ${questions === 1 ? "question" : "questions"}`);
    } else {
      item.removeAttribute("count");
      item.removeAttribute("count-label");
    }
  }
}

// Each place's own navigation below its head, by the place's name; a place lists only what Prism provides, and nothing disabled or planned.
const PLACE_NAVIGATION: Record<string, any> = {
  attention: attentionNavigation,
  work: workNavigation,
  roadmap: roadmapNavigation,
  knowledge: knowledgeNavigation,
  code: codeNavigation,
  history: historyNavigation
};

/**
 * Attention: Everything, each kind with its count, the initiatives with the most items and a row for the rest, and this week's answered questions;
 * each entry opens Attention filtered to it, and the workflow settings warnings follow as a note.
 */
function attentionNavigation() {
  const place = (navigation as any).places?.attention ?? {};
  const kinds = place.kinds ?? {};
  const count = (value: any) => value === null || value === undefined ? [] : [meta(String(value))];
  const row = (ref: any, label: string, icon: any, value: any, tip = null) => treeItem(ref, label, { selected: selectedPath === ref, start: [navIcon(icon)], end: count(value), tip });
  const parts = [tree("Everything", [row("attention", "Everything", "bell", place.everything)])];
  parts.push(section("By kind"), tree("By kind", ATTENTION_KINDS.map(([kind, label, icon]) => row(`attention:${kind}`, label, icon, kinds[kind]))));
  const work = place.work ?? [];
  if (work.length) {
    const shown = place.shown ?? 3;
    const workRow = (entry: any) => row(`attention:work/${entry.id}`, entry.title, "tree", entry.count, (`${entry.title} · ${entry.count} ${entry.count === 1 ? "item" : "items"}` as any));
    const rows = work.slice(0, shown).map(workRow);
    const rest = work.slice(shown);
    if (rest.length) {
      const total = rest.reduce((sum: any, entry: any) => sum + entry.count, 0);
      const tip = `${attentionMoreOpen ? "Hide" : "Show"} ${rest.length} more ${rest.length === 1 ? "initiative" : "initiatives"}`;
      // The toggle follows the rows it shows: collapsed it names how many more there are, and expanded it moves after the last one as Show fewer.
      if (attentionMoreOpen) rows.push(...rest.map(workRow), treeItem(ATTENTION_MORE, "Show fewer", { start: [navIcon("more")], tip, href: null }));
      else rows.push(treeItem(ATTENTION_MORE, `${rest.length} more`, { start: [navIcon("more")], end: count(total), tip, href: null }));
    }
    parts.push(section("By work"), tree("By work", rows));
  }
  parts.push(section("Resolved & activity"), tree("Resolved & activity", [
    row("attention:answered", "Answered & closed", "check-circle", place.answered ?? 0),
    row("attention:activity", "Activity log", "clock", null)
  ]));
  if (navigation.diagnostics?.length) {
    const warnings = document.createElement("prism-disclosure");
    warnings.className = "nav-diagnostics";
    warnings.setAttribute("summary", `${navigation.diagnostics.length} workflow ${navigation.diagnostics.length === 1 ? "setting warning" : "setting warnings"}`);
    const list = element("ul", "");
    list.append(...navigation.diagnostics.map((item) => {
      const line = element("li", "");
      line.innerHTML = messageHtml((item as any).message);
      return line;
    }));
    warnings.append(list);
    parts.push(warnings);
  }
  return parts;
}

// Sidebar rows that change the sidebar instead of opening a page, by their value.
const NAVIGATION_ACTIONS: Record<string, any> = {
  [ATTENTION_MORE]: () => {
    attentionMoreOpen = !attentionMoreOpen;
    renderNavigation();
  }
};

// Work's filter field stays one element across renders, so typing in it keeps its focus and its text while the groups below it change.
let workFilterField: any = null;

function workFilter() {
  if (!workFilterField) {
    workFilterField = kitElement("prism-field", { type: "search", variant: "filter", label: "Filter work", placeholder: "Filter work", class: "nav-filter" });
    const icon = navIcon("filter");
    icon.slot = "start";
    icon.setAttribute("size", "sm");
    workFilterField.append(icon);
    workFilterField.addEventListener("input", () => renderNavigation());
    workFilterField.addEventListener("keydown", (event: any) => {
      if (event.key !== "Escape" || !workFilterField.value) return;
      event.preventDefault();
      event.stopPropagation();
      workFilterField.value = "";
      renderNavigation();
    });
  }
  return workFilterField;
}

/**
 * Work: designed, unshipped initiatives grouped by state, each group with its count and an empty one left out, in the server's order,
 * then the note that says where the rest went; the filter keeps the initiatives and slices whose titles hold its text.
 */
function workNavigation({ scope }: { scope: any }) {
  const field = workFilter();
  const typed = (field.value ?? "").trim();
  const query = typed.toLowerCase();
  const byId = new Map((navigation.initiatives ?? []).map((item) => [(item as any).id, item]));
  const parts = [field];
  let shown = 0;
  for (const group of (navigation as any).places?.work?.groups ?? []) {
    const rows = [];
    for (const { id, title } of group.initiatives) {
      const listed: any = byId.get(id) ?? { id, title, state: group.key === "unlisted" ? "unlisted" : "planned" };
      const open = scope.kind === "initiative" && scope.id === id;
      const item = { ...listed, title: open ? scope.title ?? listed.title ?? title : listed.title ?? title };
      const nodes = (open ? scope.tree : null) ?? listed.tree ?? [];
      if (query && !item.title.toLowerCase().includes(query) && !nodes.some((node: any) => node.depth > 0 && node.title.toLowerCase().includes(query))) continue;
      rows.push(workInitiativeItem(item, nodes, scope, query));
    }
    if (!rows.length) continue;
    shown += rows.length;
    // Initiatives with one slice and with several line up across the groups, so none reads as another's parent.
    parts.push(section(group.label, (rows.length as any)), tree(group.label, rows, { branching: true }));
  }
  if (!shown) parts.push(element("p", "nav-note", typed ? `No work matches "${typed}".` : "Nothing is designed and unshipped."));
  if (scope.kind === "initiative" && scope.valid === false && ((navigation as any).places?.work?.groups ?? []).some((group: any) => group.initiatives.some((entry: any) => entry.id === scope.id))) parts.push(element("p", "nav-note", "The initiative record is invalid."));
  const foot = element("p", "prism-foot-note");
  const glyph = element("span", "prism-foot-note-glyph");
  glyph.append(kitElement("prism-icon", { name: "clock", size: "xs" }));
  foot.append(glyph, element("span", "", "Shipped work moves to History. Emerging and unplanned items stay on the Roadmap."));
  parts.push(foot);
  return parts;
}

const LANE_VALUE = "roadmap-lane:";

// A lane link opens the Roadmap's board with that lane's heading in view, and scrolls to it again while the board shows.
function showLane(lane: any, { keep = false }: any = {}) {
  if (!LANES.some(([name]) => name === lane)) return;
  void setPreference("roadmap.view", "board").catch(() => {});
  void setPreference("roadmap.groupBy", "band").catch(() => {});
  pendingLane = { path: "roadmap", lane };
  openRef("roadmap", { keep });
}

function revealLane() {
  const heading = laneHeading(artifact, pendingLane.lane);
  pendingLane = null;
  if (!heading) return;
  workspace!.scrollTop += heading.getBoundingClientRect().top - workspace!.getBoundingClientRect().top - 16;
}

/**
 * Roadmap: Whole roadmap, which opens the Roadmap page, then one entry per lane with its open initiatives; a lane entry is a link to the board at that lane.
 * The page's views are chosen in its own toolbar, beside what they change.
 */
function roadmapNavigation() {
  const open = (navigation.initiatives ?? []).filter((item) => (item as any).band && (item as any).state !== "shipped" && (item as any).state !== "superseded" && (item as any).state !== "unlisted");
  const lanes = LANES.map(([lane, band]) => {
    const count = open.filter((item) => (item as any).band === band).length;
    return treeItem(`${LANE_VALUE}${lane}`, band, { start: [navIcon("roadmap")], end: [meta(String(count))], tip: `${band} · ${count} open ${count === 1 ? "initiative" : "initiatives"}`, href: `./review?artifact=roadmap&lane=${lane}` });
  });
  const whole = treeItem("roadmap", "Whole roadmap", { selected: selectedPath === "roadmap" && !pendingLane, start: [navIcon("roadmap")], end: [meta(String(open.length))], tip: `Whole roadmap · ${open.length} open ${open.length === 1 ? "initiative" : "initiatives"}` });
  return [tree("Roadmap", [whole]), section("Lanes"), tree("Lanes", lanes)];
}

// Knowledge's search field stays one element across renders, so typing in it keeps its focus and its text while the results below it change.
let knowledgeSearchField: any = null;
// The last answer of the records search, by the text it answered, and the text the field asked for last.
let knowledgeResults: any = null;
let knowledgeAsked = "";
let knowledgeTimer: any = null;
const KNOWLEDGE_SEARCH_MINIMUM = 2;
const KNOWLEDGE_SEARCH_DELAY_MS = 150;
const KNOWLEDGE_GROUPS = [["requirement", "Requirements", "list"], ["decision", "Decisions", "scale"], ["glossary-term", "Glossary", "book"], ["diagram", "Diagrams", "diagram"]];

function knowledgeQuery() {
  return (knowledgeSearchField?.value ?? "").trim();
}

// The search asks the server once the person stops typing for a moment, and draws the answer only while the field still holds its text.
function askKnowledgeSearch() {
  clearTimeout(knowledgeTimer);
  const query = knowledgeQuery();
  if (query.length < KNOWLEDGE_SEARCH_MINIMUM) {
    knowledgeAsked = "";
    renderNavigation();
    return;
  }
  knowledgeTimer = setTimeout(async () => {
    knowledgeAsked = query;
    let answer;
    try {
      answer = await fetchJson(`./api/records/search?q=${encodeURIComponent(query)}`);
    } catch {
      answer = { query, groups: [], failed: true };
    }
    if (knowledgeQuery() !== query) return;
    knowledgeResults = { ...answer, query };
    renderNavigation();
  }, KNOWLEDGE_SEARCH_DELAY_MS);
}

function knowledgeSearch(total: any) {
  if (!knowledgeSearchField) {
    knowledgeSearchField = kitElement("prism-field", { type: "search", variant: "filter", class: "nav-filter nav-search" });
    const icon = navIcon("search");
    icon.slot = "start";
    icon.setAttribute("size", "sm");
    knowledgeSearchField.append(icon);
    knowledgeSearchField.addEventListener("input", () => askKnowledgeSearch());
    knowledgeSearchField.addEventListener("keydown", (event: any) => {
      if (event.key !== "Escape" || !knowledgeSearchField.value) return;
      event.preventDefault();
      event.stopPropagation();
      knowledgeSearchField.value = "";
      askKnowledgeSearch();
    });
  }
  const label = `Search ${total} ${total === 1 ? "record" : "records"}`;
  knowledgeSearchField.setAttribute("label", label);
  knowledgeSearchField.setAttribute("placeholder", label);
  return knowledgeSearchField;
}

// The matching records grouped by kind, each opening its page, or a note when nothing matches; until the first answer arrives the groups stay.
function knowledgeMatches(query: any) {
  if (!knowledgeResults || knowledgeResults.query !== query) return null;
  if (knowledgeResults.failed) return [element("p", "nav-note", "The search could not be run.")];
  if (!knowledgeResults.groups.length) return [element("p", "nav-note", `No record matches "${query}".`)];
  const parts = [];
  for (const [kind, label, icon] of KNOWLEDGE_GROUPS) {
    const group = knowledgeResults.groups.find((entry: any) => entry.kind === kind);
    if (!group?.results.length) continue;
    // A glossary term opens the Glossary, so it is never marked as the open page.
    const results = group.results.filter((result: any) => !isStoreRef(result.ref) || scopeShown(scopeOfRef(result.ref)));
    if (!results.length) continue;
    const rows = results.map((result: any) => {
      const mark = kind === "glossary-term" ? null : formatBadgeElement(formatOf(result.ref));
      return treeItem(result.ref, result.title, { selected: kind !== "glossary-term" && selectedPath === result.ref, start: [navIcon(icon)], end: mark ? [mark] : [], tip: result.title });
    });
    parts.push(section(label), tree(label, rows));
  }
  return parts;
}

/**
 * Knowledge: the records search, then Start from, the entry points into the records behind the person's work, then Browse by kind,
 * each kind's list with its count; while the search holds two or more characters, its matches replace the groups.
 */
function knowledgeNavigation() {
  const glossary: any = navigation.glossary ?? {};
  const library = (navigation as any).library ?? {};
  const entries = (navigation as any).places?.knowledge ?? {};
  const count = (value: any) => Number.isInteger(value) ? [meta(String(value))] : [];
  const shown = (kind: any) => Number.isInteger(library[kind]) ? scopedCount(kind, library[kind]) : library[kind];
  const total = ["requirements", "decisions", "terms", "diagrams"].reduce((sum, kind) => sum + (Number.isInteger(shown(kind)) ? shown(kind) : 0), 0);
  const field = knowledgeSearch(total);
  const query = knowledgeQuery();
  const matches = query.length >= KNOWLEDGE_SEARCH_MINIMUM ? knowledgeMatches(query) : null;
  if (matches) return [field, ...matches];
  const row = (ref: any, label: string, icon: any, end: any) => treeItem(ref, label, { selected: selectedPath === ref, start: [navIcon(icon)], end });
  return [
    field,
    ...scopeNavigation(),
    section("Start from"),
    tree("Start from", [
      row("knowledge:touched", "Touched by my work", "branch", count(lastSlice ? touchedCount : 0)),
      row("knowledge:changed", "Changed this week", "clock", count(entries.changed))
    ]),
    section("Browse by kind"),
    tree("Browse by kind", [
      row("requirements", ENTITY_LABELS.requirements, "list", count(shown("requirements"))),
      row("decisions", ENTITY_LABELS.decisions, "scale", count(shown("decisions"))),
      row("glossary", "Glossary", "book", glossary.exists ? count(shown("terms")) : [element("span", "nav-state", "missing")]),
      row("knowledge:diagrams", "Diagrams", "diagram", count(shown("diagrams")))
    ])
  ];
}

/**
 * History: every initiative with a shipped or superseded decision and every killed, merged, or split work item, newest decision first,
 * each leading to its page with the decision's date; every decision but shipped carries a muted mark, and the tooltip names what superseded it,
 * the item it merged into, its parts, or the reason it was killed.
 */
function historyNavigation() {
  const settled = (navigation as any).places?.history ?? [];
  if (!settled.length) return [element("p", "nav-note", "Nothing has shipped yet.")];
  const titles = new Map((navigation.initiatives ?? []).map((item) => [(item as any).id, (item as any).title]));
  const named = (id: string) => titles.get(id) ?? id;
  return [tree("History", settled.map((entry: any) => {
    const ref = `initiative:${entry.id}`;
    const date = shortDate(entry.at);
    const shipped = entry.decision === "shipped";
    const word = STATE_WORDS[entry.decision] ?? entry.decision;
    const end = [];
    if (!shipped) end.push(element("span", "prism-tree-flag is-muted", word));
    if (date) end.push(meta(date));
    const after = entry.decision === "superseded" && entry.by ? ` by ${named(entry.by)}`
      : entry.decision === "merged" && entry.by ? ` into ${named(entry.by)}`
      : entry.decision === "split" && entry.into?.length ? ` into ${entry.into.map(named).join(", ")}`
      : entry.decision === "killed" && entry.reason ? `: ${entry.reason}` : "";
    const tip = `${entry.title} · ${word}${date ? ` ${date}` : ""}${after}`;
    // The glyph names the state only for shipped work, since the muted mark already says it.
    const glyph = kitElement("prism-status", { value: entry.decision, "glyph-only": true, "aria-hidden": shipped ? null : "true" });
    return treeItem(ref, entry.title, { selected: selectedPath === ref, start: [glyph], end, tip });
  }))];
}

// The Code place's last address in this browser, which choosing Code on the rail opens again, and the last narrowing it showed,
// which stays the chosen row while a code file of that narrowing is open.
const CODE_ADDRESS_KEY = "prism.review.code.address";
const isCodeNarrowing = (ref: any) => ref === "code" || parseEntityRef(ref ?? "")?.kind === "code";
let codeNarrowed = "code";

function readCodeAddress() {
  try {
    const stored = localStorage.getItem(CODE_ADDRESS_KEY);
    return stored && placeOf(stored) === "code" ? stored : null;
  } catch {
    return null;
  }
}

function rememberCodeAddress(ref: any) {
  if (typeof ref !== "string" || placeOf(ref) !== "code") return;
  if (isCodeNarrowing(ref)) codeNarrowed = ref;
  try {
    if (localStorage.getItem(CODE_ADDRESS_KEY) !== ref) localStorage.setItem(CODE_ADDRESS_KEY, ref);
  } catch {
    // A browser without storage opens the Code place on All work and branches.
  }
}

// The latest answer of api/code/place for the person's quiet-branch preferences, and the read under way, one at a time;
// while Prism still prepares the branches of new tips it answers 202, or names the repositories it still reads, and the page asks again shortly.
// A read asked for while one runs follows it, once, since the running one may answer from before the push or preference that asked.
let codePlace: any = null;
let codePlaceRead: Promise<void> | null = null;
let codePlaceNext: Promise<void> | null = null;
let codePlaceRetry: any = null;
const CODE_PREPARING_RETRY_MS = 1000;

function codeQuery() {
  return `quietDays=${encodeURIComponent(preference("code.quietDays"))}&showQuiet=${preference("code.showQuiet") ? "true" : "false"}`;
}

function loadCodePlace(): Promise<void> {
  if (!codeRepositories.length) return Promise.resolve();
  if (codePlaceRead) {
    codePlaceNext ??= codePlaceRead.then(() => {
      codePlaceNext = null;
      return loadCodePlace();
    });
    return codePlaceNext;
  }
  clearTimeout(codePlaceRetry);
  const query = codeQuery();
  codePlaceRead = (async () => {
    const response = await appFetch(`./api/code/place?${query}`, { cache: "no-store", deadlineMs: POLL_DEADLINE_MS }).catch(() => null);
    if (response?.status === 202) {
      codePlaceRetry = setTimeout(() => void loadCodePlace(), CODE_PREPARING_RETRY_MS);
      return;
    }
    const answer = response?.ok ? await response.json().catch(() => null) : null;
    // A failed read keeps the work and branches the sidebar shows.
    if (!answer || !Array.isArray(answer.work)) return;
    const changed = JSON.stringify(codePlace?.answer) !== JSON.stringify(answer);
    codePlace = { query, answer };
    // No event follows once a repository's read ends, so an answer that names repositories still being read is asked again as a 202 is.
    if (answer.preparing?.length) codePlaceRetry = setTimeout(() => void loadCodePlace(), CODE_PREPARING_RETRY_MS);
    if (currentPlace === "code") renderNavigation();
    // The Code page names its narrowing by the place's titles and shows what the work changes, so it reads again when the work or branches changed.
    if (changed) refreshCodePage();
  })().finally(() => {
    codePlaceRead = null;
  });
  return codePlaceRead;
}

// The Code sidebar's filter field stays one element across renders, so typing in it keeps its focus and its text.
let codeFilterField: any = null;

function codeFilter() {
  if (!codeFilterField) {
    codeFilterField = kitElement("prism-field", { type: "search", variant: "filter", label: "Filter work and branches", placeholder: "Filter work and branches", class: "nav-filter" });
    const icon = navIcon("filter");
    icon.slot = "start";
    icon.setAttribute("size", "sm");
    codeFilterField.append(icon);
    codeFilterField.addEventListener("input", () => renderNavigation());
    codeFilterField.addEventListener("keydown", (event: any) => {
      if (event.key !== "Escape" || !codeFilterField.value) return;
      event.preventDefault();
      event.stopPropagation();
      codeFilterField.value = "";
      renderNavigation();
    });
  }
  return codeFilterField;
}

const filesChanged = (files: number) => `${files} ${files === 1 ? "file" : "files"} changed`;
const lineName = (line: any) => `${line.repository} · ${line.branch}`;
const lineFacts = (line: any) => `${lineName(line)}, ${line.base ? `from ${line.base}` : "sharing no history with another branch"}`;
const codeBranchRef = (line: any) => `code:branch/${line.repository}/${line.branch}`;
// The person an other branch names: its last author while one person committed since its fork, and how many people otherwise.
const branchPerson = (line: any) => !line.people?.count ? null : line.people.count === 1 ? line.people.last : `${line.people.count} people`;

// The slices of an initiative's tree at and below `slug`.
function sliceAndBelow(nodes: any[], slug: string) {
  const found = nodes.filter((node) => node.slug === slug);
  for (let index = 0; index < found.length; index += 1) found.push(...nodes.filter((node) => node.parent === found[index].slug));
  return found;
}

/**
 * Code: the filter, All work and branches with the number of lines of work, In progress with each work item, its slices, and their lines of work,
 * Other branches newest first, and the note on quiet branches; the filter keeps the rows whose title, repository, or branch holds its text, with the rows that hold them.
 */
function codeNavigation() {
  const field = codeFilter();
  const typed = (field.value ?? "").trim();
  const query = typed.toLowerCase();
  const answer = shownCodeAnswer();
  const chosen = isCodeNarrowing(selectedPath) ? selectedPath : placeOf(selectedPath) === "code" ? codeNarrowed : null;
  const matches = (text: any) => !query || String(text ?? "").toLowerCase().includes(query);
  const linesMatch = (lines: any[]) => lines.some((line) => matches(line.repository) || matches(line.branch));
  const byId = new Map((navigation.initiatives ?? []).map((item: any) => [item.id, item]));
  const toggled = (ref: string) => treeToggles.get(ref) ?? true;
  const all = treeItem("code", "All work and branches", { selected: chosen === "code", start: [navIcon("code")], meta: answer ? answer.lines : null, tip: answer ? `All work and branches · ${answer.lines} ${answer.lines === 1 ? "line of work" : "lines of work"}` : "All work and branches" });
  const parts = [field, tree("Code", [all])];
  if (!answer) {
    parts.push(element("p", "nav-note", "Prism is reading the branches of every repository."));
    return parts;
  }
  // The agent of a slice's claim, or of a claim below it, as the Work sidebar names a claim's holder; an owned line of work without one names an agent.
  const claimOf = (initiative: string, nodes: any[]) => nodes.map((node) => claimIndex?.claimFor(`slice:${initiative}/${node.slug}`)).find(Boolean) ?? null;
  const agentOf = (claim: any) => claim ? [claim.host, claim.model].filter(Boolean).join(" · ") || claim.label : "Agent";
  const lineRow = (line: any, who: any, end: any[] = []) => {
    const ref = codeBranchRef(line);
    const tip = [lineFacts(line), who, typeof line.files === "number" ? filesChanged(line.files) : null].filter(Boolean).join(" · ");
    return treeItem(ref, lineName(line), { selected: chosen === ref, start: [navIcon("branch")], end, meta: typeof line.files === "number" ? line.files : null, tip });
  };
  // A row with more than one line of work lists them below it; with one, its line of work is named on its hover alone.
  const withLines = (ref: string, title: string, lines: any[], who: any, files: number, options: any, own: boolean) => {
    const shown = own ? lines : lines.filter((line) => matches(line.repository) || matches(line.branch));
    const children = lines.length > 1 ? shown.map((line) => lineRow(line, who)) : [];
    const tip = [title, ...lines.map(lineFacts), lines.length ? who : null, files ? filesChanged(files) : "No changes yet"].filter(Boolean).join(" · ");
    return treeItem(ref, title, { ...options, selected: chosen === ref, children, expanded: children.length > 0 && toggled(ref), meta: files ? files : "No changes yet", tip });
  };
  const workRows: any[] = [];
  for (const work of answer.work) {
    const listed: any = byId.get(work.initiative) ?? {};
    const nodes: any[] = listed.tree ?? [];
    const ref = `code:work/${work.initiative}`;
    const state = listed.state ?? "in-progress";
    const glyph = kitElement("prism-status", { value: state, label: STATE_WORDS[state] ?? state, "glyph-only": true });
    const ownMatch = matches(work.title);
    if (!work.slices.length) {
      const claim = claimOf(work.initiative, nodes);
      if (!ownMatch && !linesMatch(work.branches)) continue;
      workRows.push(withLines(ref, work.title, work.branches, work.branches.length ? agentOf(claim) : null, work.files, { start: [glyph], end: claim ? [claimElement(claim, "avatar")] : [] }, ownMatch || !linesMatch(work.branches)));
      continue;
    }
    const sliceRows = [];
    for (const slice of work.slices) {
      const below = sliceAndBelow(nodes, slice.slice);
      const node = below[0] ?? { slug: slice.slice, title: slice.title, status: "in-progress" };
      const sliceRef = `code:work/${work.initiative}/${slice.slice}`;
      const sliceMatch = ownMatch || matches(slice.title);
      if (!sliceMatch && !linesMatch(slice.branches)) continue;
      const claim = claimOf(work.initiative, below);
      const start = [];
      if (node.hasChildren) {
        const split = branchState(work.initiative, nodes, node.slug);
        start.push(kitElement("prism-status", { value: split, label: `Split · ${STATE_WORDS[split]}`, "glyph-only": true }));
      } else {
        const phase = slicePhaseStep(node);
        start.push(kitElement("prism-phase", { phase: phase?.[0] ?? null, label: [phase ? phase[1] : null, STATUS_WORDS[node.status] ?? node.status].filter(Boolean).join(" · ") }));
      }
      const end = [];
      if (below.some((each) => each.waits)) end.push(element("span", "prism-tree-flag is-warning", "Waits"));
      if (claim) end.push(claimElement(claim, "avatar"));
      sliceRows.push(withLines(sliceRef, slice.title, slice.branches, agentOf(claim), slice.files, { start, end }, sliceMatch || !linesMatch(slice.branches)));
    }
    if (!ownMatch && !sliceRows.length) continue;
    const tip = [work.title, STATE_WORDS[state] ?? state, work.files ? filesChanged(work.files) : "No changes yet"].join(" · ");
    workRows.push(treeItem(ref, work.title, { selected: chosen === ref, start: [glyph], children: sliceRows, expanded: sliceRows.length > 0 && toggled(ref), meta: work.files ? work.files : "No changes yet", tip }));
  }
  const otherRows = answer.branches.filter((line: any) => matches(line.repository) || matches(line.branch)).map((line: any) => {
    const person = branchPerson(line);
    const when = shortDate(line.committedAt);
    const row = lineRow(line, [person, when ? `last commit ${when}` : null, line.quiet ? "quiet" : null].filter(Boolean).join(" · ") || null, person ? [kitElement("prism-avatar", { kind: "person", name: person, size: "sm" })] : []);
    return row;
  });
  if (workRows.length) parts.push(section("In progress", (workRows.length as any)), tree("In progress", workRows, { branching: true }));
  if (otherRows.length) parts.push(section("Other branches", (otherRows.length as any)), tree("Other branches", otherRows));
  if (!workRows.length && !otherRows.length) parts.push(element("p", "nav-note", typed ? `No work or branch matches "${typed}".` : "No work or branch changes code yet."));
  if (answer.preparing?.length) parts.push(element("p", "nav-note", `Prism is still reading the branches of ${answer.preparing.join(", ")}.`));
  const quietNote = codeQuietNote(answer);
  if (quietNote) parts.push(quietNote);
  return parts;
}

// The answer as the person's choice shows it: an answer read while quiet branches showed leaves them out at once once the person hides them,
// counting them as hidden, while the read for the new choice goes on.
function shownCodeAnswer() {
  const answer = codePlace?.answer ?? null;
  if (!answer || preference("code.showQuiet") || !answer.branches.some((line: any) => line.quiet)) return answer;
  const quiet = answer.branches.filter((line: any) => line.quiet).length;
  return { ...answer, lines: answer.lines - quiet, branches: answer.branches.filter((line: any) => !line.quiet), quiet: { ...answer.quiet, hidden: answer.quiet.hidden + quiet } };
}

// The note on quiet lines of work below the groups: how many are hidden and why, with a link that shows them, or how many are shown, with one that hides them.
function codeQuietNote(answer: any) {
  const showing = Boolean(preference("code.showQuiet"));
  const shown = answer.branches.filter((line: any) => line.quiet).length;
  const count = showing ? shown : answer.quiet.hidden;
  if (!count) return null;
  const text = showing
    ? `${count === 1 ? "1 quiet branch is" : `${count} quiet branches are`} shown. `
    : `${count === 1 ? "1 quiet branch is" : `${count} quiet branches are`} hidden: no push in ${answer.quiet.days} days. `;
  const link = element("a", "prism-foot-note-link", showing ? "Hide them" : "Show them");
  link.setAttribute("href", "#");
  link.addEventListener("click", (event: any) => {
    event.preventDefault();
    void setPreference("code.showQuiet", !showing).catch(() => showToast("The quiet branches show here, but the review app could not store the choice."));
  });
  const foot = element("p", "prism-foot-note");
  const glyph = element("span", "prism-foot-note-glyph");
  glyph.append(kitElement("prism-icon", { name: "clock", size: "xs" }));
  const words = element("span", "", text);
  words.append(link);
  foot.append(glyph, words);
  return foot;
}

// The rail, the current place's head, and the place's own navigation; the sidebar changes only when the person chooses a place,
// and marks the open page only when the place lists it.
let navigationKey = "";

// The page whose sidebar row was last scrolled into view, so a redraw for the same page leaves the sidebar where it is.
let revealedRow: any = undefined;

function renderNavigation() {
  keepShownPlace();
  rememberCodeAddress(selectedPath);
  const scope = currentContext?.ref === selectedPath ? currentContext.value.scope : { kind: "global" };
  const attention: any = navigation.attention ?? {};
  void updateAttentionSignals(attention.gates ?? 0);
  for (const rail of [shellRail, drawerRail]) renderRail(rail, attention.gates ?? 0);
  const entity = Boolean(parseEntityRef(selectedPath ?? ""));
  const claims = claimIndex ? [...claimIndex.live(), ...claimIndex.expired()].map((claim) => [claim.ref, claim.expiresAt, claim.label, claim.host, claim.model]) : [];
  const key = JSON.stringify([currentPlace, selectedPath, scope, attention, navigation.initiatives, (navigation as any).places, navigation.glossary, (navigation as any).library, navigation.diagnostics, claims, [...treeToggles], workFilterField?.value ?? "", knowledgeQuery(), knowledgeResults, attentionMoreOpen, currentPlace === "knowledge" ? [lastSlice, touchedCount] : null, currentPlace === "code" ? [codePlace, codeQuery(), codeFilterField?.value ?? "", codeNarrowed] : null, storeSignature, scopeFilter && [...scopeFilter]]);
  if (key === navigationKey) return;
  navigationKey = key;
  // A redraw keeps the sidebar where the person scrolled it, and only a newly selected page's row is scrolled into view.
  // Its offsets are read before the place draws its rows, since drawing can move a kept element, such as Work's filter, out of the sidebar and shorten it.
  const sidebar = navRoot!.closest(".sidebar") ?? navRoot;
  const sidebarScroll = captureScroll(sidebar);
  const focused = document.activeElement?.closest?.("prism-tree-item");
  const refocus = focused && navRoot!.contains(focused) ? focused.getAttribute("value") : null;
  const place = placeNamed((currentPlace as any));
  showPlaceHead();
  // A field of the place, such as Work's filter, is the same element after the render, so it keeps the focus and the caret it had.
  const field = document.activeElement?.closest?.("prism-field");
  const typing = field && navRoot!.contains(field) ? { field, start: (document!.activeElement as any).selectionStart, end: (document!.activeElement as any).selectionEnd } : null;
  drawingRows = new Map();
  let drawn;
  try {
    drawn = PLACE_NAVIGATION[place!.name]({ scope, entity });
  } finally {
    drawnRows = drawingRows;
    drawingRows = null;
  }
  navRoot!.replaceChildren(...drawn);
  restoreScroll(sidebar, sidebarScroll);
  if (typing && navRoot!.contains(typing.field) && (typing.field as any).control) {
    (typing.field as any).control.focus();
    try {
      (typing.field as any).control.setSelectionRange(typing.start, typing.end);
    } catch {
      // A control without a caret keeps the focus only.
    }
  }
  if (refocus) ([...navRoot!.querySelectorAll("prism-tree-item")].find((item) => item.getAttribute("value") === refocus) as any)?.focus({ preventScroll: true });
  if (selectedPath !== revealedRow) navRoot!.querySelector("prism-tree-item[selected]")?.scrollIntoView?.({ block: "nearest" });
  revealedRow = selectedPath;
}

async function refreshContext(path: any) {
  let value;
  try {
    value = await fetchJson(`./api/context?ref=${encodeURIComponent(path)}`);
  } catch {
    value = { trail: [{ ref: path, label: pageLabel(path) }], scope: { kind: "global" } };
  }
  if (path !== selectedPath) {
    return;
  }
  const snapshot = JSON.stringify([path, value]);
  if (snapshot === contextSnapshot) {
    return;
  }
  contextSnapshot = snapshot;
  currentContext = { ref: path, value };
  renderNavigation();
  pageBar.setTrail(trailOf(path), path);
  const history = artifact!.querySelector("[data-shipped-history]");
  if (history) {
    history.innerHTML = documentHistoryHtml(path);
  }
  // A slice's or initiative's tab takes the title its context names.
  renderTabs();
}

// A slice document of a shipped initiative carries the shipped history label from its context.
function documentHistoryHtml(path: any) {
  return shippedHistoryHtml(currentContext?.ref === path ? currentContext.value.shippedHistory : null);
}

function controlsOf(root: any) {
  return [...root.querySelectorAll("button, a[href], input, textarea, select, summary, [tabindex]")];
}

// The open sections, the focused control, and its caret of the page showing, which a rebuild of the same page gives back,
// with the page's height held so the workspace keeps its scroll position while the new view draws.
function captureView(memory: any) {
  memory.open = [...artifact!.querySelectorAll("prism-disclosure")].map((disclosure) => [disclosure.getAttribute("summary") ?? "", (disclosure as any).open]);
  captureFocus(memory);
  artifact!.style.minHeight = `${artifact!.offsetHeight}px`;
}

// The focused control of the page showing and its caret, read when a rebuild starts and again when it swaps in,
// since the person may have moved the caret or typed while the new view was built.
function captureFocus(memory: any) {
  memory.focus = artifact!.contains(document.activeElement) ? controlsOf(artifact).indexOf(document.activeElement) : -1;
  // A control whose view names it with data-focus-key, such as a kit button whose own control sits in its shadow, gets its focus back by that name.
  memory.focusKey = artifact!.contains(document.activeElement) ? (document!.activeElement!.closest("[data-focus-key]") as any)?.dataset.focusKey ?? null : null;
  // A control that the new view takes over whole, such as the comment form with an unsent comment, is focused again as itself,
  // since moving it to another scope renames its focus key and the controls before it can differ.
  memory.focused = artifact!.contains(document.activeElement) ? document.activeElement : null;
  memory.selection = memory.focused && "selectionStart" in memory.focused ? [memory.focused.selectionStart, memory.focused.selectionEnd] : null;
}

// A rebuilt view starts empty and renders graphs and diagrams asynchronously, so the old height is held until it is done
// and then the scroll position, open sections, and focus come back; a newly opened path starts where its tab was left, or at the top.
function beginRebuild(path: any) {
  const same = renderedPath === path;
  const memory: any = { path, top: same ? workspace!.scrollTop : scrollPositions.get(path) ?? 0, open: null, focus: -1, focusKey: null };
  if (same) captureView(memory);
  else artifact!.style.minHeight = "";
  rebuilding = true;
  linkPreview?.hide();
  closeDocumentNotes();
  // The new view is built out of sight beside the one showing and replaces it whole once it is drawn, graphs and diagrams included,
  // so a refresh changes the page without showing it empty or half drawn.
  dropStages();
  memory.generation = stageGeneration;
  memory.stage = element("div", "artifact-view artifact-stage");
  memory.stage.setAttribute("aria-hidden", "true");
  memory.stage.inert = true;
  workspace!.append(memory.stage);
  return memory;
}

// A dialog, popover, or menu showing; a modeless dialog leaves the page usable behind it, so it holds nothing.
const OVERLAYS = "prism-dialog:not([modeless]), prism-popover, prism-menu[for]";
const overlayShowing = (overlay: any) => overlay.isOpen ?? overlay.hasAttribute("open");

function pageOverlayOpen() {
  return [...artifact!.querySelectorAll(OVERLAYS)].some(overlayShowing);
}

// Once the last overlay in the page closes, a held build replaces the page with what it was given back as the overlay left it,
// and a held refresh reads the page again; a menu sends no close, so the next check of the project runs its refresh.
function resumeHeld() {
  if (pageOverlayOpen()) return;
  const memory = heldBuild;
  heldBuild = null;
  if (memory && memory.generation === stageGeneration && memory.path === selectedPath && memory.stage.isConnected) {
    refreshHeld = false;
    captureView(memory);
    swapIn(memory);
    return;
  }
  if (refreshHeld && selectedPath) {
    refreshHeld = false;
    void showArtifact(selectedPath);
  }
}

// Each rebuild, and each page written straight into the artifact area, starts a new generation, so a slower build that an earlier one began is dropped rather than shown over it.
let stageGeneration = 0;

function dropStages() {
  stageGeneration += 1;
  heldBuild = null;
  for (const stage of workspace!.querySelectorAll(":scope > .artifact-stage")) stage.remove();
}

// A page written straight into the artifact area, such as an error or a missing page, ends any build in progress.
function writeArtifact(html: any) {
  closeDocumentNotes();
  dropStages();
  rebuilding = false;
  endSwitching();
  artifact!.innerHTML = html;
}

// A reader who asks for less motion gets the jump; everyone else sees the page travel to the section, so they keep track of where they went.
const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");

function scrollToAnchor(anchor: any, { smooth = false }: any = {}) {
  const target = anchorTarget(artifact, anchor);
  if (!target) return false;
  revealInDocument(target);
  // A line range stays marked in the source view, so the reader sees which lines a link meant.
  const range = anchor.match(LINE_RANGE);
  artifact!.querySelectorAll(".source-lines li.in-range").forEach((line) => line.classList.remove("in-range"));
  if (range?.[2]) {
    for (let line = target; line && Number(line.id.slice(HEADING_PREFIX.length + 1)) <= Number(range[2]); line = line.nextElementSibling) line.classList.add("in-range");
  }
  // A maximized document scrolls itself; any other page scrolls the workspace.
  const scroller = target.closest(".is-maximized") ?? workspace;
  const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
  scroller.scrollTo({ top, behavior: smooth && !reducedMotion?.matches ? "smooth" : "instant" });
  target.classList.remove("is-target");
  void target.offsetWidth;
  target.classList.add("is-target");
  return true;
}

const MAXIMIZABLE = ".graph-view, .diagram-view:not(.is-compact), .document-sheet";

// Graphs, diagrams, and documents can fill the window. The maximized card is remembered in the view state,
// so a refresh that rebuilds the view keeps it maximized instead of dropping out as browser fullscreen would.
function decorateMaximize(path: any) {
  const state = viewState(path);
  let found = false;
  [...artifact!.querySelectorAll(MAXIMIZABLE)].forEach((card, index) => {
    const key = `${card.className.split(" ")[0]}:${index}`;
    let button = card.querySelector(":scope [data-maximize]");
    if (!button) {
      // The kit's maximize button; a document with contents carries it in the contents header, which stays in view while the document scrolls.
      button = document.createElement("prism-maximize");
      (button as any).dataset.maximize = key;
      const contents = card.querySelector(":scope > prism-contents");
      const tools = card.querySelector(":scope .diagram-tools");
      if (contents) {
        button.slot = "tools";
        contents.append(button);
      } else if (tools) {
        tools.appendChild(button);
      } else {
        button.toggleAttribute("floating", true);
        card.prepend(button);
      }
      button.addEventListener("prism-maximize-request", (event) => setMaximized(path, (event as any).detail.maximized ? key : null));
    }
    const maximized = state.maximized === key;
    found ||= maximized;
    card.classList.toggle("is-maximized", maximized);
    button.toggleAttribute("maximized", maximized);
    // A maximized document keeps its contents header at the top even when the contents sit above it.
    card.querySelector(":scope > prism-contents")?.toggleAttribute("pinned", maximized);
  });
  if (!found) state.maximized = null;
  document.body.classList.toggle("has-maximized", found);
  markCurrentSection(artifact, workspace!.getBoundingClientRect().top);
}

function setMaximized(path: any, key: any) {
  viewState(path).maximized = key;
  decorateMaximize(path);
  const card = artifact!.querySelector(".is-maximized") ?? artifact;
  card!.querySelectorAll('[data-zoom="fit"]').forEach((button) => (button as any).click());
}

// Marks the first rendered occurrence of the query's longest term and scrolls to it.
function highlightText(query: any) {
  const term = query.toLowerCase().split(/\s+/).filter(Boolean).sort((left: any, right: any) => right.length - left.length)[0];
  if (!term) return false;
  const walker = document.createTreeWalker((artifact as any), NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => node.parentElement?.closest("prism-contents, [data-maximize], script, style") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = (node as any).data.toLowerCase().indexOf(term);
    if (index === -1) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + term.length);
    const mark = document.createElement("mark");
    mark.className = "find-hit";
    revealInDocument(node.parentElement);
    range.surroundContents(mark);
    workspace!.scrollTop += mark.getBoundingClientRect().top - workspace!.getBoundingClientRect().top - workspace!.clientHeight / 3;
    return true;
  }
  return false;
}

// Chips are one line, so a label cut off by its ellipsis is marked shortened, and the kit's tooltip shows its full text.
const CHIPS = ".status-pill, .meta-pill, .relation-chip, .link-chip, .claim-chip, .readiness-jump, .type-badge, .code-span-chip, .component-chip";

function markClippedChips(root: any) {
  for (const chip of root.querySelectorAll(CHIPS)) {
    const clipped = [chip, ...chip.querySelectorAll("*")].some((node) => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflowX !== "visible");
    chip.toggleAttribute("shortened", clipped);
  }
}

function endRebuild(memory: any) {
  // A build that a later one replaced leaves the page to the later one.
  if (memory.generation !== stageGeneration) {
    memory.stage.remove();
    return;
  }
  rebuilding = false;
  if (memory.path !== selectedPath) {
    memory.stage.remove();
    artifact!.style.minHeight = "";
    return;
  }
  // A refresh that finished while an overlay opened in the page waits for it to close, since replacing the page would close it.
  if (renderedPath === memory.path && pageOverlayOpen()) {
    heldBuild = memory;
    setBusy(false);
    return;
  }
  swapIn(memory);
}

function swapIn(memory: any) {
  // The reader may have scrolled the page, moved the caret, or typed while the new view was built, so a refresh of the same page keeps where they are now.
  // Boxes that scroll inside the page, such as Attention's list and its detail, keep their offsets the same way.
  const inner = renderedPath === memory.path ? captureScroll(artifact) : null;
  if (renderedPath === memory.path) {
    memory.top = workspace!.scrollTop;
    if (artifact!.contains(document.activeElement)) captureFocus(memory);
  }
  endSwitching();
  artifact!.replaceChildren(...memory.stage.childNodes);
  memory.stage.remove();
  const state = viewState(memory.path);
  state.folds ??= new Map();
  decorateDocuments(artifact, state.folds);
  decorateMaximize(memory.path);
  requestAnimationFrame(() => markClippedChips(artifact));
  if (memory.open) {
    const sections = artifact!.querySelectorAll("prism-disclosure");
    memory.open.forEach(([summary, open]: any, index: number) => {
      if (sections[index] && (sections[index].getAttribute("summary") ?? "") === summary) (sections[index] as any).open = open;
    });
  }
  // Focus that a view named with data-focus-key comes back by that name.
  const keyed = (key: any) => [...artifact!.querySelectorAll("[data-focus-key]")].find((control) => (control as any).dataset.focusKey === key);
  if (memory.focused?.isConnected && artifact!.contains(memory.focused) && !artifact!.contains(document.activeElement)) {
    memory.focused.focus({ preventScroll: true });
    if (memory.selection && "setSelectionRange" in memory.focused) try { memory.focused.setSelectionRange(...memory.selection); } catch {}
  }
  if (memory.focusKey && !artifact!.contains(document.activeElement)) {
    const found = keyed(memory.focusKey);
    // A kit field takes focus on its own control, with the cursor where it was.
    if (found) {
      const control = (found as any).control ?? found;
      control.focus({ preventScroll: true });
      if (memory.selection && "setSelectionRange" in control) try { control.setSelectionRange(...memory.selection); } catch {}
    }
  }
  if (memory.focus >= 0 && !artifact!.contains(document.activeElement)) controlsOf(artifact)[memory.focus]?.focus({ preventScroll: true });
  workspace!.scrollTop = memory.top;
  restoreScroll(artifact, inner);
  if (pendingAnchor?.path === memory.path) {
    scrollToAnchor(pendingAnchor.anchor);
    pendingAnchor = null;
  }
  if (pendingLane?.path === memory.path) revealLane();
  if (pendingFind?.path === memory.path) {
    if (!highlightText(pendingFind.text)) showToast("The match is not visible in this view; try the Raw view.");
    pendingFind = null;
  }
  // A store artifact's notes draw on the page once it shows, since their popovers are placed beside its text.
  memory.afterSwap?.();
  renderedPath = memory.path;
  markCurrentSection(artifact, workspace!.getBoundingClientRect().top);
  requestAnimationFrame(() => {
    artifact!.style.minHeight = "";
  });
  setBusy(false);
}

// A page whose file or entity is gone shows a short page with a button that closes it; the next refresh restores a target that comes back.
function showMissing(path: any) {
  if (!missingTabs.has(path)) {
    missingTabs.add(path);
    renderTabs();
  }
  if (path !== selectedPath) return;
  if (lastSnapshot !== `missing:${path}`) {
    lastSnapshot = `missing:${path}`;
    renderedPath = null;
    document.body.classList.remove("has-maximized");
    pageBar.setActions([]);
    writeArtifact("");
    renderMissing(artifact, path, { entity: Boolean(parseEntityRef(path)), label: pageLabel(path), onClose: () => closeTab(path) });
  }
  setBusy(false);
}

// A file that exists but is not shown, such as a binary file or one over 512 KiB, keeps its tab and says why.
function showNotShown(path: any, message: any) {
  if (path !== selectedPath) return;
  if (lastSnapshot !== `not-shown:${path}`) {
    lastSnapshot = `not-shown:${path}`;
    renderedPath = null;
    pageBar.setActions([]);
    const state = document.createElement("prism-empty-state");
    state.setAttribute("heading", "This file is not shown");
    state.dataset.notShown = "";
    const where = document.createElement("p");
    where.dataset.codeSubject = "";
    where.textContent = path;
    const detail = document.createElement("p");
    detail.textContent = message;
    state.append(where, detail);
    writeArtifact("");
    artifact!.replaceChildren(state);
  }
  setBusy(false);
}

function updateMissingTabs(reported: any) {
  const { next, changed } = nextMissingTabs(missingTabs, reported);
  missingTabs = next;
  if (changed) renderTabs();
}

// A page that could not load says why in the artifact area, and the area is no longer busy.
async function showError(response: any) {
  pageBar.setActions([]);
  const message = await response.text();
  writeArtifact(`<div class="document-sheet"><p class="error">${escapeHtml(message)}</p></div>`);
  setBusy(false);
}

// A Markdown or text file's sheet: the file as rendered, and for a store artifact the line above it that names the version it compares with and shows its changes.
// A store artifact's document takes notes: each top-level block carries its number, the document keeps the notes' gutter, and the notes whose text is gone follow it.
// Its change marks show on that same document, so notes stay at their blocks while the changes show; only the numbered source lines leave the notes out.
function documentSheet(data: any, state: any) {
  const options = markdownOptions(data.path, data.links);
  const notesOptions = data.artifact ? { ...options, blocks: true } : options;
  const changes = artifactChangesView(data, state, (content: any) => renderText(data.path, content, notesOptions));
  const notes = Boolean(data.artifact) && !changes.body;
  const doc = `<prism-doc class="document-content"${notes ? " notes" : ""}${changes.marked !== null ? " data-diff-view" : ""}>${changes.marked ?? renderText(data.path, data.content, notesOptions)}</prism-doc>${notes ? "<div data-notes-after></div>" : ""}`;
  return `${changes.row}<section class="document-sheet">${changes.body ?? doc}</section>`;
}

// Showing or hiding a file's changes, or choosing how they show, draws the page again and keeps the choice in the file's view state.
function bindChanges(root: any, state: any, path: any) {
  const redraw = () => { lastSnapshot = ""; void showArtifact(path); };
  root.querySelector("[data-changes-toggle]")?.addEventListener("click", (event: any) => { state.changesShown = event.currentTarget.getAttribute("aria-pressed") !== "true"; redraw(); });
  root.querySelector("[data-changes-as]")?.addEventListener("change", (event: any) => { state.changesAs = event.detail?.value === "source" ? "source" : "rendered"; redraw(); });
}

// A view's own actions, such as the structured and raw modes of a record, sit at the end of the page bar.
function modeButtons(state: any, path: any) {
  return [["structured", "Structured"], ["raw", "Raw"]].map(([mode, text]) => {
    const button = element("prism-button", "", text);
    button.setAttribute("size", "sm");
    button.setAttribute("variant", "ghost");
    button.dataset.mode = mode;
    button.setAttribute("pressed", String(mode === "raw" ? Boolean(state.raw) : !state.raw));
    button.addEventListener("click", () => {
      state.raw = mode === "raw";
      lastSnapshot = "";
      void showArtifact(path);
    });
    return button;
  });
}

async function showEntity(path: any, { check = false }: any = {}) {
  const response = await appFetch(`./api/entity?ref=${encodeURIComponent(path)}`, { cache: "no-store" });
  if (response.status === 404) {
    showMissing(path);
    return;
  }
  if (!response.ok) {
    await showError(response);
    return;
  }
  const entity = await response.json();
  entity.scopeFilter = scopeFilter ? [...scopeFilter] : null;
  // Touched by my work's records come from the remembered slice rather than from the page's address, so they join the snapshot and a change to them redraws the page.
  if (entity.kind === "touched") entity.touched = await touchedAnswer(lastSlice);
  const snapshot = JSON.stringify(entity);
  if (path !== selectedPath) return;
  if (snapshot === lastSnapshot) {
    // The Code page reads its tree and open file again on a check that is due for it, since a push or a record changes them without changing the page's own answer.
    if (entity.kind === "code" && (!check || codeCheckDue())) refreshCodePage();
    setBusy(false);
    return;
  }
  // The Code page that opened this code file in place already shows it, so the entity's answer draws nothing again.
  if (entity.kind === "code" && renderedPath === path && showsCodeFile(path, entity)) {
    lastSnapshot = snapshot;
    setBusy(false);
    return;
  }
  lastSnapshot = snapshot;
  const label = entityLabel(entity);
  const state = viewState(path);
  const memory: any = beginRebuild(path);
  // The Code page is its files tree beside the open file, under the place's own head, so it has no page header of its own.
  memory.stage.innerHTML = entity.kind === "code" ? "" : `
    <header class="artifact-header">
      <div>
        <h1>${escapeHtml(label.title)}</h1>
        ${label.lead ? `<div class="artifact-lead${state.leadExpanded ? " is-expanded" : ""}"><p>${escapeHtml(label.lead)}</p><prism-button variant="ghost" size="sm" data-lead-toggle hidden>${state.leadExpanded ? "Less" : "More"}</prism-button></div>` : ""}
      </div>
    </header>`;
  const lead = memory.stage.querySelector(".artifact-lead");
  if (lead) {
    const text = lead.querySelector("p");
    const toggle = lead.querySelector("[data-lead-toggle]");
    toggle.hidden = !state.leadExpanded && text.scrollHeight <= text.clientHeight + 1;
    toggle.addEventListener("click", () => {
      state.leadExpanded = !state.leadExpanded;
      lead.classList.toggle("is-expanded", state.leadExpanded);
      toggle.textContent = state.leadExpanded ? "Less" : "More";
    });
  }
  pageBar.setActions([]);
  const container = document.createElement("div");
  container.className = "structured-view";
  memory.stage.appendChild(container);
  await renderEntity(container, entity, { ...viewContext(path, state), renderMarkdown: (source: any, basePath = null) => renderText("document.md", source, markdownOptions(basePath)),
    // Whether the tab holds a write session, which the views that offer a change read; the Code page offers none, since Prism keeps every repository's code.
    canWrite: () => Boolean(writeSession()),
    // The Code page reads the narrowing the place shows, the person's quiet-branch preferences, the place's work and branches, and opens a file's address.
    codeNarrowing: () => codeNarrowed,
    codeQuery,
    codeAnswer: () => shownCodeAnswer(),
    narrowingLabel: (ref: string) => currentContext?.ref === ref ? currentContext.value.trail.at(-1)?.label ?? null : null,
    pageHref,
    openRef: (ref: string, options: any = {}) => openRef(ref, options),
    // A Code page that opened another file in place reads the address it now shows.
    refresh: () => {
      lastSnapshot = "";
      const shown = entity.kind === "code" && renderedPath && placeOf(renderedPath) === "code" ? renderedPath : path;
      if (shown === selectedPath) void showArtifact(shown);
    } });
  endRebuild(memory);
}

// The slice whose page the person selected last since the page loaded, as `<initiative>/<slug>`, which Touched by my work lists the records of,
// and the number of those records for the sidebar's count once the server answered for that slice.
let lastSlice: any = null;
let touchedCount: any = null;

function rememberSlice(path: any) {
  const parsed = parseEntityRef(path ?? "");
  if (parsed?.kind !== "slice") return;
  const slice = `${parsed.id}/${parsed.slug}`;
  if (slice === lastSlice) return;
  lastSlice = slice;
  void countTouched(slice);
}

// The server's last answer for Touched by my work, kept so that one request that fails while the page polls leaves the page and its count as they were.
let touchedKept: any = { slice: null, answer: null };

// The server's answer for Touched by my work of one slice, as { slice, answer }, with a null answer when there is no slice
// or the server says the slice does not exist or is not named right (a 4xx answer such as 404 unknown_slice),
// and the slice's last answer, or null before it had one, when no answer came (a network error, a stopped connection, or a 5xx).
async function touchedAnswer(slice: string) {
  if (!slice) return { slice: null, answer: null };
  try {
    const answer = await fetchJson(`./api/touched?slice=${encodeURIComponent(slice)}`);
    touchedKept = { slice, answer };
    return { slice, answer };
  } catch (error) {
    if (error?.status >= 400 && error.status < 500) {
      if (touchedKept.slice === slice) touchedKept = { slice: null, answer: null };
      return { slice, answer: null };
    }
    return { slice, answer: touchedKept.slice === slice ? touchedKept.answer : null };
  }
}

// Touched by my work's count is its records behind the remembered slice, and 0 while no slice was selected.
async function countTouched(slice: string) {
  const { answer } = await touchedAnswer(slice);
  noteTouched(slice, answer);
}

function noteTouched(slice: string, answer: any) {
  if (slice !== lastSlice) return;
  const count = answer ? answer.groups.reduce((sum: any, group: any) => sum + group.records.length, 0) : null;
  if (count === touchedCount) return;
  touchedCount = count;
  // Only Knowledge shows the count, so another place's sidebar is not rebuilt for it.
  if (currentPlace === "knowledge") renderNavigation();
}

async function showArtifact(path: any, { check = false }: any = {}) {
  rememberSlice(path);
  await refreshContext(path);
  if (path !== selectedPath) {
    return;
  }
  // A refresh of the page showing waits while an overlay is open in it, and runs once the overlay closes.
  if (renderedPath === path && pageOverlayOpen()) {
    refreshHeld = true;
    return;
  }
  refreshHeld = false;
  // A code file's address opens the Code place's file view, which is the Code page with that file open.
  if (parseEntityRef(path) || isCodeRef(path)) {
    await showEntity(path, { check });
    return;
  }
  const response = await appFetch(`./api/artifact?${artifactQuery(path)}`, { cache: "no-store" });
  if (response.status === 404) {
    // A code file that is held but not shown, such as a binary or large file, says so rather than that it was moved or deleted.
    const refused = isCodeRef(path) ? await response.json().catch(() => null) : null;
    if (refused?.code === "file_not_shown") showNotShown(path, refused.message);
    else showMissing(path);
    return;
  }
  if (!response.ok) {
    await showError(response);
    return;
  }
  const data = codeCloneRead(await response.json());
  const state = viewState(data.path);
  // A read carries at most 20 notes, so the page reads the rest from each read's nextNoteOffset; reads that a change between them made disagree are left until the next poll.
  if (data.artifact?.nextNoteOffset != null) {
    const all = await allNotes(data).catch(() => null);
    if (path !== selectedPath) return;
    if (all) data.artifact = all;
    else if (renderedPath === path) { setBusy(false); return; }
  }
  const snapshot = JSON.stringify(data);
  if (path !== selectedPath) return;
  if (snapshot === lastSnapshot) {
    setBusy(false);
    return;
  }
  lastSnapshot = snapshot;
  const diagramLabel = `${data.diagrams.length} diagram${data.diagrams.length === 1 ? "" : "s"}`;
  const source = data.kind === "source";
  const structured = Boolean(data.kind) && !source;
  const documentCard = source
    ? `<section class="document-sheet source-sheet" data-code-subject><ol class="source-lines">${highlightLines(data.content.replace(/\r\n/g, "\n").replace(/\n$/, ""), languageOf(data.path)).map((line, index) => `<li id="${HEADING_PREFIX}L${index + 1}"><code>${line || " "}</code></li>`).join("")}</ol></section>`
    : structured || data.path.toLowerCase().endsWith(".puml")
      ? ""
      : documentSheet(data, state);
  const memory: any = beginRebuild(path);
  // A repository file is named by its path; a record of Prism's by its title and kind, never its file name.
  // A declared design view is named by the question it answers, with its kind above it and its note below.
  const named = describe(data.path);
  const view = data.view ?? null;
  const heading = view ? view.question : named.code ? fileName(data.path) : named.label === named.kind ? named.kind : named.label;
  const kind = structured ? KIND_LABELS[data.kind] ?? "JSON" : named.code ? fileType(data.path) : named.kind;
  memory.stage.innerHTML = `
    <header class="artifact-header">
      <div>
        ${view ? `<p class="eyebrow">${escapeHtml(viewKind(view))}</p>` : named.code ? "" : `<p class="eyebrow">${escapeHtml(named.kind)}</p>`}
        <h1${named.code ? " data-code-subject" : ""}>${escapeHtml(heading)}</h1>
        ${named.code ? `<p class="artifact-path" data-code-subject>${escapeHtml(data.path)}</p>` : ""}
        ${data.location ? `<p class="artifact-path" data-code-subject>${escapeHtml(data.location)}</p>` : ""}
        ${migrationSourcesHtml(data)}
        ${migrationTargetsHtml(data)}
      </div>
      <div class="artifact-meta">
        ${proposedChipHtml(data)}
        ${data.scope ? `<prism-chip tone="accent" data-scope-label tip="The scope that holds this artifact in the record store">${escapeHtml(data.scope.label)}</prism-chip>` : ""}
        ${data.unresolvedLinks ? `<prism-chip tone="warning" tip="Links in this file that name no artifact in the record store and no file">${escapeHtml(countText(data.unresolvedLinks, "link not found", "links not found"))}</prism-chip>` : ""}
        ${unavailableLinks(data) ? `<prism-chip tip="Links to code files that no checkout of their repository on this machine holds">${escapeHtml(countText(unavailableLinks(data), "code link not available on this machine", "code links not available on this machine"))}</prism-chip>` : ""}
        ${data.branch ? `<prism-chip data-branch-label tip="The branch of the repository's code clone that this file is read from">${escapeHtml(data.branch)}</prism-chip>` : ""}
        ${named.code || structured ? `<prism-chip>${escapeHtml(kind)}</prism-chip>` : ""}
        ${source ? "<prism-chip>Read-only</prism-chip>" : structured ? "" : `<prism-chip>${diagramLabel}</prism-chip>`}
        ${data.artifact ? '<span class="artifact-notes" data-artifact-notes></span>' : ""}
      </div>
    </header>
    ${proposedBannerHtml(data)}
    ${data.artifact?.proposed ? "" : formatBanner(data.format)}
    ${migratedNote(data.artifact)}
    ${view ? viewNoteHtml(view, "view-note view-header-note") : ""}
    ${approvalPanelHtml(data)}
    ${artifactReviewHtml(data, state)}
    <div class="document-history" data-shipped-history>${documentHistoryHtml(path)}</div>
    ${documentCard}`;
  // A store artifact shows its review view above its content, and its notes on the document once the page shows it.
  if (view) bindViewLinks(memory.stage, openClause);
  mountArtifactReview(memory.stage, state);
  // An approval that waits on the file is answered on its page, with the form Attention shows; the page reads the file again once the answer is recorded.
  mountApprovalPanel(memory.stage, { data, api: actionApi, state, renderMarkdown: (source: any) => renderText("document.md", source, markdownOptions(null)), refresh: () => { lastSnapshot = ""; void showArtifact(data.path); } });
  // A format migration's proposed file is answered on its page: the banner accepts Prism's recommendations, and Prism's notes take each point's answer.
  const migration = { api: actionApi, state, refresh: () => { lastSnapshot = ""; void showArtifact(data.path); } };
  mountProposedBanner(memory.stage, data, migration);
  // A source file's page asks whether to remove it and where its text with no place in the new files belongs.
  mountMigrationSource(memory.stage, data, migration);
  if (data.artifact) {
    memory.afterSwap = () => {
      notesShown.page = data.path;
      return mountDocumentNotes({
        supplied: migrationNotes(data, migration),
        path: data.path,
        data,
        root: artifact!,
        actionApi,
        state,
        refresh: () => { lastSnapshot = ""; void showArtifact(data.path); noteChanged("page", data.path); },
        fetchJson,
        openRef: (ref: string) => openRef(ref),
        mentionSessions: () => actionApi.mentionSessions()
      });
    };
  }
  bindChanges(memory.stage, state, path);
  pageBar.setActions(structured ? modeButtons(state, path) : []);
  if (structured) {
    const container = document.createElement("div");
    container.className = "structured-view";
    // A structured view of a store artifact, such as an API view, is one block that takes notes as a whole, which follow it.
    if (data.artifact) memory.stage.append(fileBlock(container));
    else memory.stage.appendChild(container);
    await renderView(container, data, viewContext(data.path, state));
    endRebuild(memory);
    return;
  }
  // A diagram view in the record store is one block that takes notes as a whole, which follow it.
  const block = data.artifact && data.path.toLowerCase().endsWith(".puml") ? element("div", "md-block") : null;
  if (block) memory.stage.append(fileBlock(block));
  for (const diagram of data.diagrams) {
    const section = diagramCard(diagram);
    (block ?? memory.stage).appendChild(section);
    await renderDiagram(diagram.source, section.querySelector(".diagram-output"), section);
  }
  endRebuild(memory);
}

// A non-Markdown store artifact's view as its one block 0 in a notes-mode document, followed by the place its notes show.
function fileBlock(content: HTMLElement) {
  const holder = element("prism-doc", "diagram-notes");
  holder.setAttribute("notes", "");
  const block = content.classList.contains("md-block") ? content : element("div", "md-block");
  if (block !== content) block.append(content);
  block.dataset.block = "0";
  holder.append(block);
  const after = element("div", "");
  after.dataset.notesAfter = "";
  const fragment = document.createDocumentFragment();
  fragment.append(holder, after);
  return fragment;
}

// Every note of a store artifact, read 20 at a time from the first read's nextNoteOffset; reads that disagree on the count or list a note twice answer null.
// path is what the first read named, a checkout path or a store ref.
async function allNotes(data: any, path: any = data.path) {
  const notes = [...(data.artifact.notes ?? [])];
  const ids = new Set(notes.map((note: any) => note.id));
  let next = data.artifact.nextNoteOffset;
  while (next !== null && next !== undefined) {
    const read = (await fetchJson(`./api/artifact?${artifactQuery(path)}&noteOffset=${next}`)).artifact;
    if (!read || read.totalNotes !== data.artifact.totalNotes || read.version !== data.artifact.version) return null;
    for (const note of read.notes ?? []) {
      if (ids.has(note.id)) return null;
      ids.add(note.id);
      notes.push(note);
    }
    next = read.nextNoteOffset;
  }
  return { ...data.artifact, notes, nextNoteOffset: null };
}

// A code file read from a repository's code clone names its path below the repository and its branch, so the page shows it as a read-only source file by its ref.
function codeCloneRead(data: any) {
  if (!isCodeRef(data?.ref) || data.kind !== undefined || typeof data.content !== "string") return data;
  return { ...data, path: data.ref, file: data.path, kind: "source", diagrams: [] };
}

const KIND_LABELS: Record<string, any> = {
  "review-ledger": "Review ledger",
  json: "JSON artifact"
};

function viewState(path: any) {
  if (!viewStates.has(path)) {
    viewStates.set(path, {});
  }
  return viewStates.get(path);
}

async function fetchJson(url: string) {
  if (connection === "stopped") throw new Error(STOPPED_MESSAGE);
  const response = await appFetch(url, { cache: "no-store" });
  if (!response.ok) {
    const error = new Error(await response.text());
    (error as any).status = response.status;
    throw error;
  }
  return response.json();
}

function viewContext(path: any, state: any) {
  return {
    path,
    state,
    // The view draws again over itself showing, rather than in place of another page or none, so it shows what it has at once and fills in the rest in place.
    redrawing: renderedPath === path,
    // The lane a lane link asks the Roadmap page to show.
    lane: pendingLane?.path === path ? pendingLane.lane : null,
    // Touched by my work reads the slice in the selected tab, or else the one selected last, and passes its answer back for the sidebar's count.
    touchedSlice: () => lastSlice,
    formatOf,
    fetchTouched: async (slice: string) => (await touchedAnswer(slice)).answer,
    onTouched: (slice: string, answer: any) => noteTouched(slice, answer),
    escapeHtml,
    showToast,
    fetchArtifact: (artifactPath: string) => fetchJson(`./api/artifact?${artifactQuery(localTab(artifactPath))}`),
    // A view's own read route, such as a slice's frozen test or run log, answers JSON, and a refusal throws its text.
    fetchJson: (url: string) => fetchJson(url),
    fetchEvidence: (id: string) => fetchJson(`./api/evidence?id=${encodeURIComponent(id)}`),
    hasArtifact: (artifactPath: string) => availableArtifacts.has(localTab(artifactPath)) || Boolean(parseEntityRef(artifactPath)) || isCodeRef(artifactPath),
    // A store artifact's scope label, which the record views show beside it, or null for any other file.
    scopeLabel: (artifactPath: string) => refScopes.get(localTab(artifactPath)) ?? null,
    // The scope filter of Knowledge: whether a scope label is shown, the chosen labels or null for every scope, the store's scopes by label, and a way back to every scope.
    scopeShown,
    scopeFilter: () => scopeFilter ? [...scopeFilter] : null,
    storeScopes: () => storeScopes.map((scope) => scope.label),
    showAllScopes: () => setScopeFilter(null),
    openArtifact(given: any, options: any = {}) {
      const artifactPath = localTab(given);
      if (!availableArtifacts.has(artifactPath) && !parseEntityRef(artifactPath) && !isCodeRef(artifactPath)) {
        showToast(`Not a reviewable artifact: ${artifactPath}`);
        return;
      }
      const { anchor, ...rest } = options;
      pendingAnchor = anchor ? { path: artifactPath, anchor } : null;
      openRef(artifactPath, rest);
    },
    openEvidence: (id: string, label: string) => openEvidence(id, label, viewContext(path, state)),
    actionApi,
    // The tab's write session header, which a view's own write routes, such as the Agents page's archive, send.
    writeHeaders,
    // Names one of Prism's records by title and kind, or a repository file by its path, as the page bar and the palette do.
    describe,
    recordTitle: (recordPath: string) => ((navigation.index ?? []).find((entry) => (entry as any).ref === recordPath) as any)?.label ?? null,
    // A view's own actions sit at the end of the page bar while it shows.
    setPageActions: (nodes: any) => {
      if (path === selectedPath) pageBar.setActions(nodes);
    },
    sidePanel: {
      show: (ref: any, anchor: any = null, options: any = {}) => sidePanel.showFile(ref, anchor, options),
      showContent: (content: any) => sidePanel.showContent(content),
      current: () => sidePanel.current(),
      close: () => sidePanel.close(),
      isOpen: () => sidePanel.isOpen()
    },
    // A design view's card on a slice's Views tab draws its source as a diagram card does.
    async drawView(section: any, source: any) {
      await renderDiagram(source, section.querySelector(".diagram-output"), section);
      if (path === selectedPath) decorateMaximize(path);
    },
    // A view embeds a PlantUML file as the same diagram card that opening the file shows.
    async mountDiagram(target: any, diagramPath: any) {
      const data = await fetchJson(`./api/artifact?${artifactQuery(localTab(diagramPath))}`);
      for (const diagram of data.diagrams ?? []) {
        const section = diagramCard(diagram);
        target.appendChild(section);
        await renderDiagram(diagram.source, section.querySelector(".diagram-output"), section);
      }
      // A diagram mounted after the page drew, such as on a slice's Diagram tab, gets its Maximize control too.
      if (path === selectedPath) decorateMaximize(path);
    },
    rerender() {
      lastSnapshot = "";
      void showArtifact(path);
    }
  };
}

// The format mark of a record the review app lists, by its ref: each requirement and decision of the index and the glossary carry theirs, and any other ref none.
function formatOf(ref: any) {
  if (!ref) return null;
  const glossary: any = navigation.glossary ?? {};
  if (glossary.path === ref) return glossary.format ?? null;
  return ((navigation.index ?? []).find((entry: any) => entry.ref === ref && (entry.kind === "requirement" || entry.kind === "decision")) as any)?.format ?? null;
}

// The links of a store artifact's read to code files that no checkout on this machine holds.
const unavailableLinks = (data: any) => Array.isArray(data.links) ? data.links.filter((item: any) => item.resolved === null).length : 0;
function paletteEntries() {
  const places = [
    { ref: "attention", label: "Attention", kind: "place", detail: "What needs you" },
    { ref: "roadmap", label: "Roadmap", kind: "place", detail: "Initiatives by band" },
    { ref: "requirements", label: "Requirements", kind: "place", detail: "Library" },
    { ref: "decisions", label: "Decisions", kind: "place", detail: "Library" },
    { ref: "glossary", label: "Glossary", kind: "place", detail: "Library" },
    { ref: "knowledge:diagrams", label: "Diagrams", kind: "place", detail: "Library" },
    { ref: "agents", label: "Agents", kind: "place", detail: "Every agent of this workspace and every session launched here" }
  ];
  // A library entry that names a store artifact by the reading checkout's path is that store artifact: it opens by its ref, follows the scope filter, and names its scope,
  // so the Records group below never lists it a second time.
  const indexed = (navigation.index ?? []).flatMap((entry) => {
    const ref = localTab((entry as any).ref);
    if (!isStoreRef(ref)) return [entry];
    return scopeShown(refScopes.get(ref)) ? [{ ...(entry as any), ref, scope: refScopes.get(ref) ?? "workspace" }] : [];
  });
  const known = new Set(indexed.map((entry) => entry.ref));
  const titles = titleIndex();
  // Prism's own records are named by title and kind; repository files keep their paths, since code is their subject.
  const files = [...availableArtifacts].filter((file) => !known.has(file) && (!isStoreRef(file) || scopeShown(refScopes.get(file)))).map((file) => {
    if (describe(file).code) return { ref: file, label: fileName(file), kind: "file", detail: file };
    // A store artifact names its scope and its place in it, so files of one name in several scopes read apart.
    if (isStoreRef(file)) {
      const named = recordLabel(file, titles);
      return { ref: file, label: named.owner ? named.kind : named.label, kind: "record", kindLabel: named.kind, scope: refScopes.get(file) ?? "workspace", detail: `${refScopes.get(file) ?? "workspace"} · ${belowScope(file)}` };
    }
    // A record that belongs to a slice or initiative reads as its kind, so its owner's title stays the owner's own result; the preview names the owner.
    const named = recordLabel(file, titles);
    if (named.owner) return { ref: file, label: named.kind, kind: "record", kindLabel: "Record", detail: named.owner, preview: { kind: named.kind, title: named.owner } };
    return { ref: file, label: named.label, kind: "record", kindLabel: named.kind };
  });
  return [...shownActionEntries(), ...places, ...indexed, ...files];
}

let recordStoreStatus: any = null;

// The record store and its sync live in the status bar: where records live, and the sync state, which opens details with every saved conflict.
function renderStoreSync(data: any) {
  recordStoreStatus?.update(data.recordStore, data.storeSync, data.sync, data.storeFormat);
}

startSettings();
watchDiagramTheme();

// The drawer holds a rail of its own beside the sidebar, which moves into the drawer while the drawer is open, so one set of trees serves both.
// Focus goes to the sidebar's selected item, or else to the current place's button of the rail beside it.
function focusPlaces(rail: any) {
  const selected = navRoot!.querySelector("prism-tree-item[selected]");
  if (selected) return (selected as any).focus();
  rail.querySelector(`prism-rail-item[data-place="${currentPlace}"]`)?.focus();
}

// Above 1100px the sidebar can hide and leave the rail, and narrower windows ignore the choice; the choice is the person's preference,
// kept by the review app for every port, and a choice an older page kept in this browser moves there once.
const LEGACY_SIDEBAR_KEY = "prism.review.sidebar";
const wideWindow = matchMedia("(min-width: 1101px)");

function readSidebarCollapsed() {
  try {
    const legacy = localStorage.getItem(LEGACY_SIDEBAR_KEY);
    localStorage.removeItem(LEGACY_SIDEBAR_KEY);
    if (legacy === "collapsed") void setPreference("sidebar.collapsed", true).catch(() => {});
  } catch {
    // A browser without storage has no older choice to move.
  }
  return preference("sidebar.collapsed");
}

function setSidebarCollapsed(collapsed: any, { remember = true }: any = {}) {
  shell!.classList.toggle("sidebar-collapsed", collapsed);
  setSidebarFlyout(false);
  if (remember) void setPreference("sidebar.collapsed", collapsed).catch(() => showToast("The sidebar changed here, but the review app could not store the choice."));
}

/**
 * While the sidebar is hidden, a place chosen on the rail opens its sidebar over the page, as the narrow layout's drawer does, without moving the page;
 * choosing a page in it, Escape, or a click outside it hides it again, and the button in its head keeps it open.
 */
function setSidebarFlyout(open: any) {
  const flyout = open && shell!.classList.contains("sidebar-collapsed") && wideWindow.matches;
  shell!.classList.toggle("sidebar-flyout", flyout);
  const collapsed = shell!.classList.contains("sidebar-collapsed");
  const action = collapsed ? "Keep the sidebar open" : "Hide the sidebar";
  sidebarToggle!.setAttribute("aria-expanded", String(!collapsed || flyout));
  sidebarToggle!.setAttribute("label", action);
  sidebarToggle!.setAttribute("tip", `${action} ([)`);
  // The drawer of a narrow window shows the sidebar whatever the choice, so its head offers no button to hide it.
  sidebarToggle!.hidden = !wideWindow.matches;
  // A hidden sidebar has no edge to drag, also while it opens over the page.
  const resizer = document.getElementById("sidebar-resizer");
  if (resizer) resizer.hidden = collapsed;
}

const sidebarFlyoutOpen = () => shell!.classList.contains("sidebar-flyout");
// A window crossing 1100px closes the flyout and shows or hides the head's button.
wideWindow.addEventListener("change", () => setSidebarFlyout(false));

// A click outside the open flyout, other than on the rail that switches its place, hides it.
document.addEventListener("pointerdown", (event) => {
  if (!sidebarFlyoutOpen()) return;
  const path = event.composedPath();
  if (path.includes((sidebar as any)) || path.includes((railDock as any)) || path.some((node) => (node as any)?.tagName === "PRISM-TOOLTIP")) return;
  setSidebarFlyout(false);
}, true);

// The sidebar's width is the person's preference, from the edge they drag; without one it takes the density's default width.
const sidebarResizer = document.getElementById("sidebar-resizer");

function setSidebarWidth(width: any, { remember = false }: any = {}) {
  if (Number.isFinite(width)) shell!.style.setProperty("--sidebar-width", `${width}px`);
  else shell!.style.removeProperty("--sidebar-width");
  // The width is the sidebar's column, the sidebar and the gap after it, as the person sees the edge move.
  // While dragging, the column follows the reported width without measuring, since a measure would lay out the whole page on every move;
  // the measure runs once the drag ends or the width resets, and catches any clamp the stylesheet applies.
  const measure = remember || !Number.isFinite(width);
  const shown = measure ? sidebar!.getBoundingClientRect().width : 0;
  const column = shown ? shown + sidebarGap() : width;
  sidebarResizer!.setAttribute("value", String(Math.round(column || 0) || ""));
  if (remember) void setPreference("sidebar.width", Number.isFinite(width) ? width : null).catch(() => showToast("The sidebar's width changed here, but the review app could not store it."));
}
// The gap after the sidebar, which only a measure reads.
function sidebarGap() {
  return parseFloat(getComputedStyle((sidebar as any)).marginInlineEnd || "0");
}
sidebarResizer!.addEventListener("prism-resize", (event) => setSidebarWidth((event as any).detail.width, { remember: (event as any).detail.done }));
sidebarResizer!.addEventListener("prism-resize-reset", () => setSidebarWidth(null, { remember: true }));

// The sidebar shows as this browser last left it as soon as the page runs, and the review app's stored choice applies once the workspace loads.
setSidebarCollapsed(readSidebarCollapsed(), { remember: false });
setSidebarWidth(preference("sidebar.width"));
// The sidebar's button works from the first moment too, so a click while the workspace loads is not lost; in the flyout it keeps the sidebar open.
sidebarToggle!.addEventListener("click", () => setSidebarCollapsed(!shell!.classList.contains("sidebar-collapsed")));

// The drawer places its children in its body a microtask after they arrive, so focus moves once the sidebar sits inside the open drawer.
// How long the drawer keeps showing a place whose choice also opened a page, so the switch is seen before the drawer closes.
const DRAWER_LINGER_MS = 700;
// The pending close of the drawer after such a choice; opening or closing the drawer meanwhile cancels it.
let drawerCloseTicket: any = null;

function closeDrawerAfter(shown: any, path: any) {
  const ticket = {};
  drawerCloseTicket = ticket;
  void Promise.allSettled([shown, new Promise<any>((resolve) => setTimeout(resolve, DRAWER_LINGER_MS))]).then(() => {
    if (drawerCloseTicket !== ticket) return;
    drawerCloseTicket = null;
    if ((navDrawer! as any).isOpen && selectedPath === path) (navDrawer! as any).close();
  });
}

async function openDrawer() {
  drawerCloseTicket = null;
  drawerPlaces!.append((sidebar as any));
  (navDrawer! as any).show();
  await Promise.resolve();
  if ((navDrawer! as any).isOpen && drawerPlaces!.contains(sidebar)) focusPlaces(drawerRail);
}

// At 720px and below the search button is a bare icon, as the other top bar tools are; its label still names it.
function watchSearchWidth() {
  const jump = document.getElementById("jump");
  const narrow = matchMedia("(max-width: 720px)");
  const apply = () => jump!.setAttribute("variant", narrow.matches ? "chrome" : "search");
  apply();
  narrow.addEventListener("change", apply);
}

function closeDrawer() {
  drawerCloseTicket = null;
  if (sidebar!.parentElement !== appShell) railDock!.after((sidebar as any));
}

// Above 1100px the rail and the sidebar stand beside the page, so a drawer left open as the window widens closes and gives them back.
function watchDrawerWidth() {
  const wide = matchMedia("(min-width: 1101px)");
  // Focus in the rail or the sidebar would fall to the page when they hide, so it moves to the Navigation button that opens the drawer.
  let navigationFocused = false;
  document.addEventListener("focusin", (event) => { navigationFocused = sidebar!.contains((event.target as any)) || shellRail!.contains((event.target as any)); });
  wide.addEventListener("change", () => {
    if (!wide.matches) {
      if ((navDrawer! as any).isOpen || !navigationFocused) return;
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || active === document.body || sidebar!.contains(active) || shellRail!.contains(active)) document!.getElementById("nav-button")!.focus();
      });
      return;
    }
    if (!(navDrawer! as any).isOpen) return closeDrawer();
    const active = document.activeElement;
    const item = active?.closest?.("prism-tree-item");
    const inDrawer = Boolean(active && navDrawer!.contains(active));
    const value = item && sidebar!.contains(item) ? item.getAttribute("value") : null;
    (navDrawer! as any).close();
    closeDrawer();
    // The drawer returns focus to the Navigation button that opened it, which is hidden now, so focus moves to the rail and the sidebar beside the page.
    const now = document.activeElement;
    if (!inDrawer && now && now !== document.body && !now.closest("#nav-button, .topbar-navigation") && now.getClientRects().length > 0) return;
    const again = value ? [...navRoot!.querySelectorAll("prism-tree-item")].find((node) => node.getAttribute("value") === value) : null;
    if (again) (again as any).focus();
    else focusPlaces(shellRail);
  });
}

async function initialize() {
  // The desktop app opens each link in its one window. When that window already shows the address, only the fragment changes and nothing loads, so the page loads again to take the grant.
  window.addEventListener("hashchange", () => {
    if (grantInAddress()) location.reload();
  });
  await takeWriteGrant();
  if (!writeSession()) readOnlyNotice();
  showLeftNotice();
  // The harnesses are read as the page loads, so the Settings button can advise a change and the update toast can show.
  void harnesses.refresh();
  void desktopApp.start();
  // The views start from the person's stored preferences, such as the roadmap's view, so they wait for them alongside the index.
  const [index] = await Promise.all([fetchJson("./api/index").catch(async (error) => {
    // The records of a workspace whose folder is gone cannot be read, so its page says that the folder is missing when the app lists it so.
    if (await openFolderMissing()) return null;
    throw error;
  }), preferencesReady()]);
  if (index === null) return;
  offerWriteTabButton(index.writeTab === true);
  if (index.workspace === null && !index.projectRoot) {
    showNoWorkspace();
    return;
  }
  useStoreRefs(index);
  keepShownPlace();
  if (currentPlace === "code") void loadCodePlace();
  const data = localSession(index);
  startHistory();
  watchHistoryLeave();
  pageBar = createPageBar({
    root: document.getElementById("page-bar"),
    onBack: goBack,
    onForward: goForward,
    onOpen: (ref: any, event: any) => openRef(ref, { keep: Boolean(event?.ctrlKey || event?.metaKey) }),
    onPlace: (name: string) => choosePlace(name)
  });
  showHistory();
  recordStoreStatus = createRecordStoreStatus({
    storeButton: document.getElementById("store-status"),
    storeLabel: document.getElementById("store-status-label"),
    syncPart: document.getElementById("store-sync"),
    syncLabel: document.getElementById("store-sync-label"),
    dialog: document.getElementById("store-dialog"),
    fetchJson,
    // Taking a change made outside Prism is a write, so it carries this tab's write session.
    takeHandChange: async (body: any) => {
      const response = await appFetch("./api/store/hand-changes", { method: "POST", headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify(body) });
      return { ok: response.ok, body: await response.json().catch(() => null) };
    },
    // Raising the store's format is a write too.
    raiseFormat: async (body: any) => {
      const response = await appFetch("./api/store/format", { method: "POST", headers: { "Content-Type": "application/json", ...writeHeaders() }, body: JSON.stringify(body) });
      return { ok: response.ok, body: await response.json().catch(() => null) };
    },
    openRecord: (path: any) => openRef(path),
    hasArtifact: (path: any) => availableArtifacts.has(localTab(path)),
    describe
  });
  renderStoreSync(data);
  openTabs = data.openTabs;
  previewTab = openTabs.includes(data.previewTab) ? data.previewTab : null;
  agentTabs = (data.agentTabs ?? []).filter((tab: any) => openTabs.includes(tab));
  tabGroups = Array.isArray(data.groups) ? data.groups : [];
  sessionRevision = Number.isInteger(data.revision) ? data.revision : 0;
  sessionInstance = typeof data.instance === "string" ? data.instance : null;
  appVersion = typeof data.appVersion === "string" ? data.appVersion : null;
  showAboutVersion(data.version ?? appVersion);
  const requestedPath = localTab(selectedPath);
  selectedPath = Object.hasOwn(data, "activeTab") ? data.activeTab : null;
  // A workspace that the app reads through its store's clone alone names no checkout, so the label shows the workspace alone.
  const storeOnly = data.checkout === null && Boolean(data.workspace?.id);
  thisWorkspace = data.checkout || storeOnly ? data.workspace : null;
  labelledProject = data;
  showProjectLabel();
  thisProject = data;
  showPrivateServer(data.privateServer);
  let sectionFrame = 0;
  const followSections = () => {
    cancelAnimationFrame(sectionFrame);
    sectionFrame = requestAnimationFrame(() => markCurrentSection(artifact, workspace!.getBoundingClientRect().top));
  };
  workspace!.addEventListener("scroll", () => {
    if (!rebuilding && renderedPath && renderedPath === selectedPath) scrollPositions.set(renderedPath, workspace!.scrollTop);
    followSections();
  }, { passive: true });
  // A maximized document scrolls inside its own card, and the window size sets how much of the contents fits, so both follow the current section too.
  artifact!.addEventListener("scroll", (event) => {
    if ((event!.target as any).classList?.contains("is-maximized")) followSections();
  }, { passive: true, capture: true });
  window.addEventListener("resize", followSections, { passive: true });
  // Choosing another project opens its review page; opening the menu refreshes the list first.
  projectPoller = createPoller({ run: refreshProjects, interval: 5000 });
  watchWorkspaceMenu();
  void projectPoller.start();
  createIndexingStatus({
    root: document.getElementById("indexing"),
    button: document.getElementById("indexing-button"),
    label: document.getElementById("indexing-label"),
    component: document.getElementById("indexing-component"),
    detail: document.getElementById("indexing-detail"),
    meter: document.getElementById("indexing-meter"),
    panel: document.getElementById("indexing-panel"),
    fetchJson,
    actionApi
  });
  prismRecords = new Set(data.artifacts);
  availableArtifacts = new Set([...data.artifacts, ...(data.sources ?? [])]);
  missingTabs = new Set(data.missingTabs ?? []);
  navigation = data.navigation;
  claimIndex = createClaimIndex({
    fetchJson,
    onChange: () => {
      navigationKey = "";
      renderNavigation();
      renderTabs();
      void agentsMenu?.refresh();
    }
  });
  await claimIndex.refresh().catch(() => {});
  agentsMenu = createAgentsMenu({
    button: document.getElementById("agents-button"),
    popover: document.getElementById("agents"),
    onOpen: (ref: any) => openRef(ref),
    // Answer selects the question the launch waits on, with its answer form, once Attention shows.
    onAnswer: async (gate: any) => {
      const { openQuestion } = await import("./views/attention.js");
      openQuestion({ openArtifact: (ref: any) => openRef(ref) }, gate);
    },
    // Open shows the Agents page with that session's details unfolded, and shows every group if the page's Show choice left the session out.
    onOpenAgent: (id: string) => {
      const state = viewState("agents");
      state.openAgents = [...new Set([...(state.openAgents ?? []), id])];
      if (state.show && !["all", "needs-you", "this-computer"].includes(state.show)) state.show = "all";
      openRef("agents");
    }
  });
  palette = createPalette({
    dialog: document.getElementById("palette"),
    field: document.getElementById("palette-input"),
    results: document.getElementById("palette-results"),
    preview: document.getElementById("palette-preview"),
    scopes: document.getElementById("palette-scopes"),
    count: document.getElementById("palette-count"),
    entries: paletteEntries,
    describe,
    claimFor: (ref: any) => claimIndex.claimFor(ref),
    // A checkout's text match in a store artifact found by its path opens the store artifact, follows the scope filter, and names its scope.
    // A workspace's search names each store artifact by its ref and scope, and adds the code matches of its indexed components, each opened from its repository,
    // and the components it left out.
    search: async (query: any) => {
      const answer = await fetchJson(`./api/search?q=${encodeURIComponent(query)}`);
      const results = answer.results.flatMap((result: any) => {
        const ref = result.ref ?? localTab(result.path);
        if (!isStoreRef(ref)) return [result];
        const scope = result.scope?.label ?? refScopes.get(ref) ?? "workspace";
        return scopeShown(scope) ? [{ ...result, path: ref, scope }] : [];
      });
      if (!Array.isArray(answer.code)) return results;
      const code = answer.code.map((match: any) => ({ ...match, ref: `code:${match.component.split("/")[0]}:${match.file}` }));
      return { results, code, leftOut: answer.leftOut ?? [] };
    },
    onOpen: (ref: any, { find, ...options }: { find: any; [key: string]: any }) => {
      pendingFind = find ? { path: ref, text: find } : null;
      openRef(ref, options);
    }
  });
  // The side panel and link previews read a file the way opening it does, by the store ref a checkout path names,
  // so a panel, a preview, and the page they open never disagree about which artifact it is, and a store document's links resolve in the store.
  const previewArtifact = (ref: any) => fetchJson(`./api/artifact?${artifactQuery(localTab(ref))}`);
  // The panel shows every note of a store document, so it reads the rest from each read's nextNoteOffset as the tab does; reads that disagree keep the first read's notes.
  const panelArtifact = async (ref: any) => {
    const data = await previewArtifact(ref);
    if (data?.artifact?.nextNoteOffset != null) {
      const all = await allNotes(data, localTab(ref)).catch(() => null);
      if (all) data.artifact = all;
    }
    return data;
  };
  sidePanel = createSidePanel({
    shell: appShell,
    // A view's clause or contract opens on the contract's page, so the panel closes rather than show the view beside it.
    onOpenClause: (ref: any, number: any) => {
      sidePanel.close();
      openClause(ref, number);
    },
    sheet: document.getElementById("side-panel-sheet"),
    describe,
    // A page's Side panel button follows the panel, however it opens or closes.
    onChange: (open: any) => document.dispatchEvent(new CustomEvent("prism:side-panel", { detail: { open } })),
    fetchJson,
    fetchArtifact: panelArtifact,
    renderMarkdown: (path: any, content: any, links: any, extra: any = {}) => renderText(path, content, { ...markdownOptions(path, links), ...extra }),
    // A store document's notes in the panel take the narrow layout a phone tab shows at every width, with the panel's own view state of the document,
    // and apply the review app's note actions as the tab does; the panel reads them again after each one.
    mountNotes: ({ root, data, ref, refresh }: any) => {
      if (!panelStates.has(ref)) panelStates.set(ref, {});
      notesShown.panel = data.path;
      return mountDocumentNotes({
        path: data.path,
        data,
        root,
        actionApi,
        state: panelStates.get(ref),
        place: "panel",
        layout: "narrow",
        scroller: root,
        refresh: () => { void refresh(); noteChanged("panel", data.path); },
        fetchJson,
        openRef: (target: string) => openRef(target),
        mentionSessions: () => actionApi.mentionSessions()
      });
    },
    closeNotes: () => {
      notesShown.panel = null;
      closeDocumentNotes("panel");
    },
    // The panel's own view state of each document, which keeps whether its changes show apart from the page's choice, for as long as the page stays loaded.
    viewState: (ref: any) => {
      if (!panelStates.has(ref)) panelStates.set(ref, {});
      return panelStates.get(ref);
    },
    // The panel draws a diagram as the same card its page shows, without the name its header already gives, and fitted to the panel's width.
    mountDiagram: async (target: any, diagram: any) => {
      const section = diagramCard(diagram, { compact: true });
      target.appendChild(section);
      await renderDiagram(diagram.source, section.querySelector(".diagram-output"), section, { fit: true });
    },
    // Open as tab, and Open page to answer of an approval waiting on the document, open the document's page.
    onOpenTab: (ref: any, anchor: any) => {
      pendingAnchor = anchor ? { path: ref, anchor } : null;
      // The file moves into its page, so the panel closes rather than showing it twice.
      sidePanel.close();
      if (ref === selectedPath && anchor) scrollToAnchor(anchor);
      else openRef(ref, { keep: true });
    }
  });
  const showInPanel = (ref: any, anchor: any) => sidePanel.showFile(ref, anchor);
  const openAsTab = (ref: any, anchor: any) => {
    pendingAnchor = anchor ? { path: ref, anchor } : null;
    openRef(ref, { keep: true });
  };
  linkPreview = createLinkPreview({
    root: workspace,
    fetchJson,
    fetchArtifact: previewArtifact,
    renderMarkdown: (path: any, content: any, links: any) => renderText(path, content, markdownOptions(path, links)),
    kindLabel: (kind: any) => KIND_LABELS[kind] ?? "Structured record",
    drawDiagram: drawPlantUml,
    describe,
    currentPath: () => selectedPath,
    onShowInPanel: showInPanel,
    onOpenAsTab: openAsTab
  });
  // Links inside the panel preview too, and a followed link replaces the panel's file, since the panel holds one item.
  panelPreview = createLinkPreview({
    root: sidePanel.body,
    fetchJson,
    fetchArtifact: previewArtifact,
    renderMarkdown: (path: any, content: any, links: any) => renderText(path, content, markdownOptions(path, links)),
    kindLabel: (kind: any) => KIND_LABELS[kind] ?? "Structured record",
    drawDiagram: drawPlantUml,
    describe,
    currentPath: () => sidePanel.current()?.ref ?? null,
    onShowInPanel: showInPanel,
    onOpenAsTab: openAsTab
  });
  sidePanel.body.addEventListener("click", (event: any) => {
    const docLink = event.target.closest("a[data-doc-link], a[data-doc-anchor]");
    if (!docLink) return;
    event.preventDefault();
    const target = docLink.dataset.docLink ?? sidePanel.current()?.ref;
    const anchor = docLink.dataset.docAnchor ?? null;
    if (!target) return;
    if (event.ctrlKey || event.metaKey) {
      pendingAnchor = anchor ? { path: target, anchor } : null;
      openRef(target, { keep: true });
    } else {
      sidePanel.showFile(target, anchor);
    }
  });
  // Ctrl-click or Cmd-click on a sidebar item opens it as a kept tab, and a double click keeps the tab it opened.
  let navKeep = false;
  navRoot!.addEventListener("click", (event) => {
    navKeep = event.ctrlKey || event.metaKey;
  }, { capture: true });
  navRoot!.addEventListener("prism-select", (event) => {
    const ref = (event as any).detail?.value;
    if (ref && Object.hasOwn(NAVIGATION_ACTIONS, ref)) NAVIGATION_ACTIONS[ref]();
    else if (ref?.startsWith(LANE_VALUE)) showLane(ref.slice(LANE_VALUE.length), { keep: navKeep });
    else if (ref) openRef(ref, { keep: navKeep });
    navKeep = false;
  });
  navRoot!.addEventListener("dblclick", (event) => {
    const ref = (event!.target as any).closest?.("prism-tree-item")?.getAttribute("value");
    if (ref && ref === selectedPath) keepTab(ref);
  });
  navRoot!.addEventListener("prism-toggle", (event) => {
    const value = (event as any).detail?.value;
    if (!value) return;
    treeToggles.set(value, Boolean((event as any).detail.expanded));
    renderNavigation();
  });
  // A place button chooses its place; in the drawer the drawer stays open, so the person can look through the places before choosing a page.
  for (const rail of [shellRail, drawerRail]) {
    rail!.addEventListener("prism-select", (event) => {
      if (event.target === sidebarToggle) return;
      choosePlace((event as any).detail?.value, { fromRail: true, keep: Boolean((event as any).detail?.keep) });
    });
  }
  document!.getElementById("nav-button")!.addEventListener("click", openDrawer);
  setSidebarCollapsed(readSidebarCollapsed(), { remember: false });
  onPreferencesChange((keys: any, preferences: any) => {
    if (keys.includes("sidebar.collapsed") && preferences["sidebar.collapsed"] !== shell!.classList.contains("sidebar-collapsed")) setSidebarCollapsed(preferences["sidebar.collapsed"], { remember: false });
    if (keys.includes("sidebar.width")) setSidebarWidth(preferences["sidebar.width"]);
    if (keys.some((key: string) => key.startsWith("code."))) {
      renderNavigation();
      void loadCodePlace();
      refreshCodePage();
    }
  });
  navDrawer!.addEventListener("prism-close", closeDrawer);
  watchDrawerWidth();
  document!.getElementById("jump")!.addEventListener("click", () => palette.show());
  attentionButton!.addEventListener("prism-select", () => openRef("attention"));
  watchSearchWidth();
  artifact!.addEventListener("click", (event) => {
    // Markdown links to repository files open as review pages, and anchors scroll within the document they name.
    const docLink = (event!.target as any).closest("a[data-doc-link], a[data-doc-anchor]");
    // Alt+click shows a linked file in the side panel and keeps the current page.
    if (docLink?.dataset.docLink && event.altKey) {
      event.preventDefault();
      sidePanel.showFile(docLink.dataset.docLink, docLink.dataset.docAnchor ?? null);
      return;
    }
    if (!docLink || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const target = docLink.dataset.docLink;
    const anchor = docLink.dataset.docAnchor;
    if (!target || target === selectedPath) {
      if (!scrollToAnchor(anchor, { smooth: true })) showToast(`No heading #${anchor} in this document.`);
      else if (docLink.closest("prism-contents")) {
        // The contents follow the scroll on their way to the section, so the chosen link is marked again once the scroll ends,
        // for a last section too short to reach the top of the page.
        const contents = docLink.closest("prism-contents");
        const scroller = docLink.closest(".is-maximized") ?? workspace;
        const mark = () => contents.markCurrent?.(docLink);
        requestAnimationFrame(mark);
        if ("onscrollend" in scroller) {
          // A scroll that had no distance to go never ends, so the wait gives up rather than mark the link after a later scroll of the reader's.
          const waiting = new AbortController();
          scroller.addEventListener("scrollend", () => requestAnimationFrame(mark), { once: true, signal: waiting.signal });
          setTimeout(() => waiting.abort(), 2000);
        }
      }
      return;
    }
    pendingAnchor = anchor ? { path: target, anchor } : null;
    openRef(target, { keep: event.ctrlKey || event.metaKey });
  });
  artifact!.addEventListener("dblclick", (event) => {
    const docLink = (event!.target as any).closest("a[data-doc-link]");
    if (docLink) openRef(docLink.dataset.docLink, { keep: true });
  });
  const overlayOpen = () => [...document.querySelectorAll("prism-dialog:not([modeless]), prism-popover, prism-menu")].some(overlayShowing);
  // A dialog's or popover's close runs its own handlers first, such as the dialog's return of focus, and then any refresh it held.
  artifact!.addEventListener("prism-close", () => setTimeout(resumeHeld));
  document.addEventListener("keydown", (event) => {
    const typing = ["INPUT", "TEXTAREA"].includes((document.activeElement?.tagName as any)) || Boolean(document.activeElement?.closest?.("prism-field"));
    if ((event.key === "k" || event.key === "K") && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (palette.isOpen()) palette.hide();
      else palette.show();
    } else if (event.key === "," && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      // Ctrl+, or Meta+, opens Settings, as the gear's tooltip says, and closes it again.
      event.preventDefault();
      if ((settingsDialog! as any).isOpen) (settingsDialog! as any).close();
      else openSettings(firstAdvised());
    } else if (event.key === "[" && !typing && !overlayOpen() && wideWindow.matches && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      setSidebarCollapsed(!shell!.classList.contains("sidebar-collapsed"));
    } else if (event.key === "/" && !typing && !palette.isOpen()) {
      event.preventDefault();
      palette.show();
    } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !typing) {
      // The browser may move through history on Alt+arrows itself, so the page does it once and keeps the key from the browser.
      event.preventDefault();
      if (event.key === "ArrowLeft") goBack();
      else goForward();
    } else if (event.key === "Escape" && overlayOpen()) {
      // An open dialog, popover, or menu closes on its own Escape.
    } else if (event.key === "Escape" && sidebarFlyoutOpen()) {
      // The sidebar over the page closes, and focus returns to the rail's current place.
      setSidebarFlyout(false);
      (shellRail!.querySelector('prism-rail-item[pressed="true"] button') as any)?.focus();
    } else if (event.key === "Escape" && (document!.getElementById("evidence-drawer") as any).isOpen) {
      // The evidence drawer leaves the page usable, so Escape from the page closes it as well as Escape inside it.
      closeEvidence();
    } else if (event.key === "Escape" && selectedPath && viewState(selectedPath).maximized) {
      setMaximized(selectedPath, null);
    } else if (event.key === "Escape" && sidePanel.isOpen() && !event.defaultPrevented && !document.querySelector(".link-preview:not([hidden])")) {
      sidePanel.close();
    }
  });
  window.addEventListener("popstate", (event) => {
    const from = pages.index;
    if (Number.isInteger(event.state?.index)) pages.index = event.state.index;
    const ref = localTab(event.state?.ref ?? new URLSearchParams(location.search).get("artifact"));
    if (ref) (pages.refs[pages.index] as any) = ref;
    // The browser's own buttons can land on an entry that shows the open page; the move goes on to the next entry in the same direction.
    if (ref === selectedPath && pages.index !== from) {
      const target = nextEntry(pages.index, pages.index < from ? -1 : 1);
      if (target !== null) {
        history.go(target - pages.index);
        return;
      }
    }
    storeHistoryTop();
    showHistory();
    if (ref && ref !== selectedPath) openRef(ref, { fromHistory: true });
  });
  // A page opened at Attention with `item=<key>`, as the desktop app's notification opens one, shows that item selected with its sheet.
  {
    const address = new URLSearchParams(location.search);
    const item = address.get("item");
    if (item && address.get("artifact") === "attention") (await import("./views/attention.js")).selectItem(item);
  }
  connectSessionEvents();
  renderNavigation();
  document.addEventListener("click", noteLinkOpened, { capture: true });
  document.addEventListener("auxclick", noteLinkOpened, { capture: true });
  if (requestedPath && requestedPath !== selectedPath && selectedPath && openTabs.includes(selectedPath) && openedFromLink(requestedPath)) {
    holdPage(requestedPath);
  } else if (requestedPath && requestedPath !== selectedPath) {
    openRef(requestedPath, { fromHistory: true });
  } else if (!selectedPath) {
    openRef(openTabs[0] ?? "attention", { fromHistory: true });
  } else {
    updateLocation(selectedPath);
    setBusy(true);
    renderTabs();
    await showArtifact(selectedPath);
  }
  takeDesktopPlaces();
  // Shown action lists check their listing when the records change, and otherwise every 30 s while the event stream is joined and every few seconds while it is down.
  void createPoller({ interval: () => sessionConnected ? ACTION_JOINED_MS : ACTION_CHECK_MS, run: () => {
    if (connection !== "stopped") document.dispatchEvent(new CustomEvent("prism:poll"));
  } }).start();
  // The page reads its project's index again when the server says the project's records changed, one read at a time and only while the tab is shown;
  // it also reads it every few seconds while the event stream is joined, for what no record holds, such as the checkout's files and the store's sync,
  // and every 1.5 s while the stream is down. A read without an answer within its deadline counts as failed.
  const indexPoller = createPoller({ interval: () => sessionConnected ? INDEX_CHECK_MS : INDEX_UNJOINED_MS, run: async () => {
    try {
      const refreshed = await appFetch("./api/index", { cache: "no-store", deadlineMs: POLL_DEADLINE_MS }).catch(() => null);
      const answered = refreshed?.ok ? await refreshed.json().catch(() => null) : null;
      reportRefresh(Boolean(answered));
      const storeBefore = storeSignature;
      if (answered) useStoreRefs(answered);
      const snapshot = answered && localSession(answered);
      if (snapshot) {
        renderStoreSync(snapshot);
        prismRecords = new Set(snapshot.artifacts);
        availableArtifacts = new Set([...snapshot.artifacts, ...(snapshot.sources ?? [])]);
        updateMissingTabs(snapshot.missingTabs);
        if (JSON.stringify(snapshot.navigation) !== JSON.stringify(navigation)) {
          // Claims are read on their own schedule, so only a new or removed initiative reads them again at once.
          const initiatives = (list: any) => JSON.stringify((list ?? []).map((item: any) => item.id));
          const added = initiatives(snapshot.navigation?.initiatives) !== initiatives(navigation.initiatives);
          navigation = snapshot.navigation;
          renderNavigation();
          renderTabs();
          if (added) void claimIndex.refresh().catch(() => {});
        } else if (storeSignature !== storeBefore) renderNavigation();
        if (!sessionConnected) {
          synchronizeSession(snapshot);
        }
        // A failed probe leaves the open view as it is rather than replacing it with an error.
        const panel = sidePanel.isOpen() ? sidePanel.refresh().catch(() => {}) : null;
        if (selectedPath) {
          await showArtifact(selectedPath, { check: true });
        }
        await panel;
        // Knowledge's sidebar counts the remembered slice's records, which can change without the navigation changing; the Touched page counts them as it draws.
        if (currentPlace === "knowledge" && lastSlice && selectedPath !== "knowledge:touched") await countTouched(lastSlice);
        // The Code place's work and branches follow pushes and store syncs, which change no navigation, so it reads them on every check.
        if (currentPlace === "code") await loadCodePlace();
      }
    } catch {
    }
  } });
  // The first check waits one interval, since the page has just drawn from a fresh index.
  setTimeout(() => void indexPoller.start(), INDEX_UNJOINED_MS);
  refreshIndex = () => indexPoller.now();
  // A hidden tab makes none of the checks above, so it reads the count of waiting questions alone, which raises the desktop notification the Attention page offers.
  void createPoller({ interval: ATTENTION_WATCH_MS, whileHidden: true, run: async () => {
    const response = await appFetch("./api/attention", { cache: "no-store", deadlineMs: POLL_DEADLINE_MS }).catch(() => null);
    const answer = response?.ok ? await response.json().catch(() => null) : null;
    if (Number.isInteger(answer?.gates)) await updateAttentionSignals(answer.gates);
  } }).start();
}

initialize().catch((error) => {
  writeArtifact(`<div class="document-sheet"><p class="error">${escapeHtml(error.message)}</p></div>`);
  setBusy(false);
});
