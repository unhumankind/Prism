// Generated from src/server/review/public/views/record-store.ts by scripts/native-build/compile.mjs.
import { relativeTime } from "./indexing.js";
import { everyMinute } from "../kit/claim-time.js";
import { diffHtml } from "./line-diff.js";
import { escapeHtml, formatTime, keyValues, plural } from "./util.js";
const PROBLEMS = { no_upstream: "Records not shared", not_a_repository: "Records not synced", push_rejected: "Records not pushed", merge_failed: "Records not merged", fetch_failed: "Records not fetched", git_failed: "Records not synced", conflicts: "Record conflicts saved", own_writes_unreadable: "Records held for a newer Prism" };
const STATES = { ok: "Synced", format_newer: "Local changes held for a newer Prism", ...PROBLEMS };
function storeName(label) {
  const parts = String(label ?? "").replace(/[\\/]+$/, "").split(/[\\/:]/).filter(Boolean);
  return (parts.at(-1) ?? String(label ?? "")).replace(/\.git$/, "");
}
function storeItem(store) {
  if (!store) return null;
  if (store.kind === "project") {
    if (store.unavailable) return { label: "Records unavailable", short: "Records unavailable", title: store.unavailable, tone: "danger" };
    return { label: "Records in project", short: "Records in project", title: `Records live in this checkout's ${store.label} folder.`, tone: "muted" };
  }
  const noun = store.kind === "remote" ? "Remote store" : "Store";
  if (store.unavailable) return { label: `${noun} unavailable`, short: "Shared store unavailable", title: store.unavailable, tone: "danger" };
  const title = [`Records live in the ${store.kind === "remote" ? "store named by its remote" : "store folder"} ${store.label}.`, store.location ? `Folder: ${store.location}` : ""].filter(Boolean).join("\n");
  const name = store.workspaceName ?? storeName(store.label);
  const waiting = store.awaitingMove?.files;
  const kept = store.keptInCheckout?.files;
  const details = [title, store.awaitingMove?.message, store.keptInCheckout?.message].filter(Boolean).join("\n");
  if (waiting) return { label: `${noun} ${store.label} \xB7 ${plural(waiting, "file")} to move`, short: `Shared store ${name} \xB7 ${plural(waiting, "file")} to move`, title: details, tone: "warn" };
  if (kept) return { label: `${noun} ${store.label} \xB7 ${plural(kept, "file")} kept in checkout`, short: `Shared store ${name} \xB7 ${plural(kept, "file")} kept in checkout`, title: details, tone: "muted" };
  return { label: `${noun} ${store.label}`, short: `Shared store ${name}`, title, tone: "muted" };
}
const readOnlyLabel = (readOnly) => readOnly.release ? `Read-only \xB7 needs Prism ${readOnly.release}` : "Read-only \xB7 needs a newer Prism";
const heldChangesText = (count) => count ? `${plural(count, "local change")} held` : "No local changes held";
function syncItem(store, status, now = Date.now(), workspace = null) {
  if (!store || store.kind === "project" || store.unavailable) return null;
  if (workspace?.state === "unreachable") {
    const when2 = workspace.lastSyncedAt ? relativeTime(workspace.lastSyncedAt, now) : "";
    return { label: `Store unreachable \xB7 ${when2 ? `last synced ${when2}` : "never synced"}`, tone: "danger", problem: true, message: workspace.message };
  }
  if (workspace && !Object.hasOwn(PROBLEMS, status?.state)) {
    if (workspace.state === "syncing" && !workspace.lastSyncedAt) return withSavedCopies({ label: "Syncing\u2026", tone: "muted", problem: false }, status);
    if (workspace.lastSyncedAt) return withSavedCopies({ label: `Synced ${relativeTime(workspace.lastSyncedAt, now)}`, tone: "ok", problem: false }, status);
  }
  if (!store.sync) return { label: "Sync off", tone: "muted", problem: false };
  if (!status) return { label: "Not synced yet", tone: "muted", problem: false };
  const when = relativeTime(status.at, now);
  const problem = Object.hasOwn(PROBLEMS, status.state);
  return withSavedCopies({ label: `${STATES[status.state] ?? status.state}${when ? `${problem ? " \xB7 " : " "}${when}` : ""}`, tone: problem ? status.state === "conflicts" || status.state === "own_writes_unreadable" ? "warn" : "danger" : "ok", problem }, status);
}
function savedCopiesText(count) {
  if (!count) return "";
  return `${count === 1 ? "A copy that a sync saved waits" : `${count} copies that syncs saved wait`} below, because the upstream won a conflict against this machine's version. The warning stays until each copy is removed from the store's .prism-sync/conflicts/ folder.`;
}
function withSavedCopies(item, status) {
  const count = status?.savedCopies ?? 0;
  if (!count || item.tone === "danger" || status?.state === "conflicts") return item;
  return { label: `${item.label} \xB7 ${plural(count, "saved conflict")}`, tone: "warn", problem: true, note: savedCopiesText(count) };
}
const CHECK_SECONDS = 5;
const COUNTS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const REASONS = {
  wsl: "A Windows drive seen from WSL, which reports no changes made from Windows",
  virtual: "A virtual machine's shared folder, which reports no changes made outside it",
  network: "A network drive, which reports no changes made on other computers",
  unwatchable: "Prism could not watch this folder"
};
function outsideChanges(watching) {
  if (!watching || !Array.isArray(watching.unwatched)) return null;
  const unwatched = watching.unwatched;
  if (unwatched.length === 0) return { row: "Shown at once", message: null, folders: [] };
  if (unwatched.every((item) => item.reason === "windows")) {
    return { row: `Checked every ${CHECK_SECONDS} seconds`, message: `On Windows, a folder that Prism watches can't be moved or deleted, so Prism checks this workspace's folders instead. A change made by another app can take up to ${CHECK_SECONDS} seconds to show. Changes made through Prism show at once.`, folders: [] };
  }
  const count = unwatched.length < COUNTS.length ? COUNTS[unwatched.length] : String(unwatched.length);
  const noun = unwatched.length === 1 ? "folder" : "folders";
  const all = unwatched.length >= watching.targets;
  return {
    row: all ? `Checked every ${CHECK_SECONDS} seconds` : `Shown at once, except ${count.toLowerCase()} ${noun} checked every ${CHECK_SECONDS} seconds`,
    message: `${count} ${noun} can't be watched, so Prism checks ${unwatched.length === 1 ? "it" : "them"} every ${CHECK_SECONDS} seconds instead. A change made there by another app or computer can take up to ${CHECK_SECONDS} seconds to show. Changes made through Prism show at once.`,
    folders: unwatched.map((item) => ({ path: String(item.path), reason: REASONS[item.reason] ?? REASONS.unwatchable }))
  };
}
function outsideFoldersHtml(outside) {
  if (!outside?.folders.length) return "";
  return `<section class="store-unwatched"><h3>Folders checked instead of watched</h3>${keyValues(outside.folders.map((folder) => ["Folder", `<code>${escapeHtml(folder.path)}</code><br><span class="muted">${escapeHtml(folder.reason)}</span>`]))}</section>`;
}
function storeFacts(store, status, workspace = null, readOnly = null) {
  const where = store.kind === "project" ? `In this checkout, <code>${escapeHtml(store.label)}</code>` : `${store.kind === "remote" ? "Remote store" : "Store folder"} <code>${escapeHtml(store.label)}</code>`;
  return keyValues([
    ["Records", where],
    ["Folder", store.location && store.kind !== "project" ? `<code>${escapeHtml(store.location)}</code>` : null],
    ["Sync", store.kind === "project" ? null : store.sync ? "on" : "off"],
    ["Local changes", readOnly ? escapeHtml(heldChangesText(readOnly.heldChanges)) : null],
    ["Last sync", status ? `${escapeHtml(STATES[status.state] ?? status.state)} \xB7 <prism-time datetime="${escapeHtml(status.at)}"></prism-time> <span class="muted">(${escapeHtml(formatTime(status.at))})</span>` : null],
    ["Last fetched", workspace ? workspace.lastSyncedAt ? `<prism-time datetime="${escapeHtml(workspace.lastSyncedAt)}"></prism-time> <span class="muted">(${escapeHtml(formatTime(workspace.lastSyncedAt))})</span>` : "Not yet" : null],
    ["Next fetch", workspace?.nextFetchAt ? escapeHtml(formatTime(workspace.nextFetchAt)) : null],
    ["Ahead", status?.ahead ? plural(status.ahead, "local commit") : null],
    ["Behind", status?.behind ? plural(status.behind, "upstream commit") : null],
    ["Outside changes", outsideChanges(store.watching)?.row ? escapeHtml(outsideChanges(store.watching).row) : null]
  ]);
}
function recordName(path, describe) {
  const named = describe(`.prism/${path}`);
  return named.label === named.kind ? named.kind : `${named.kind} \xB7 ${named.label}`;
}
function conflictsHtml(conflicts, status, describe, others = []) {
  if (!conflicts.length && !others.length) return '<p class="muted">No saved conflicts in this store.</p>';
  const latest = new Set((status?.conflicts ?? []).map((item) => item.savedAs).filter(Boolean));
  const rest = others.length ? `<p class="muted">Other saved copies, which an agent can compare and redo:</p><ul class="conflict-list">${others.map((item) => `<li class="conflict-body muted" data-saved-copy><code>${escapeHtml(item.savedAs)}</code> \xB7 saved ${escapeHtml(relativeTime(item.at))}</li>`).join("")}</ul>` : "";
  const records = conflicts.length ? `<ul class="conflict-list">${conflicts.map((item) => `
    <li><prism-disclosure class="conflict" data-saved-as="${escapeHtml(item.savedAs)}" summary="${escapeHtml(`${recordName(item.path, describe)} \xB7 saved ${relativeTime(item.at)}${latest.has(item.savedAs) ? " \xB7 latest sync" : ""}`)}">
      <div class="conflict-body"><p class="muted">Loading the saved copy\u2026</p></div>
    </prism-disclosure></li>`).join("")}</ul>` : "";
  return `${records}${rest}`;
}
function unsavedHtml(status, describe) {
  const unsaved = (status?.conflicts ?? []).filter((item) => !item.savedAs);
  return unsaved.length ? `<p class="muted">Deleted locally while the upstream changed ${unsaved.map((item) => escapeHtml(recordName(item.path, describe))).join(", ")}; the upstream version was kept and nothing was saved.</p>` : "";
}
const CHANGES = { changed: "changed", added: "added", removed: "removed" };
function handChangesHtml({ differences = [], setAside = [] }) {
  const listed = differences.length ? `<ul class="conflict-list">${differences.map((item) => `<li data-hand-change="${escapeHtml(item.path)}"><code>${escapeHtml(item.path)}</code> \xB7 ${escapeHtml(CHANGES[item.change] ?? item.change)} <prism-button size="sm" data-take-hand-change="${escapeHtml(item.path)}">Keep as this machine's change</prism-button></li>`).join("")}</ul>` : '<p class="muted">No file differs on disk without a change that Prism made on this machine.</p>';
  const saved = setAside.length ? `<p class="muted">Copies that syncs set aside</p><ul class="conflict-list">${setAside.map((item) => `<li data-set-aside="${escapeHtml(item.savedAs)}"><code>${escapeHtml(item.path)}</code> \xB7 saved ${escapeHtml(relativeTime(item.at))} <prism-button size="sm" data-take-saved="${escapeHtml(item.savedAs)}">Take back</prism-button></li>`).join("")}</ul>` : "";
  return `${listed}${saved}`;
}
const RAISED_TEXT = "Format 2: only Prism releases that record their own writes change this store.";
const RAISE_CONFIRM_TEXT = "Prism releases that do not record their own writes can no longer write this store. Sessions that still run such a release keep reading it but can no longer change it.";
function olderWritersTableHtml(listed) {
  const writers = Array.isArray(listed?.writers) ? listed.writers : [];
  const partial = listed?.complete === false ? `<p class="muted">Only the newest ${escapeHtml(String(listed.scanned))} commits were read, so older writers may be missing.</p>` : "";
  if (!writers.length) return `<p class="muted">No Prism release that does not record its own writes wrote this store.</p>${partial}`;
  const rows = writers.map((writer) => `<tr data-older-writer><th scope="row">${escapeHtml(writer.author?.name ?? "")}</th><td data-label="Email">${escapeHtml(writer.author?.email ?? "")}</td><td data-label="Last write">${escapeHtml(formatTime(writer.lastWrote))}</td></tr>`).join("");
  return `<prism-table><table aria-label="Older Prism writers"><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Last write</th></tr></thead><tbody>${rows}</tbody></table></prism-table>${partial}`;
}
function olderWritersHtml(listed) {
  if (listed?.raised) return `<p class="muted" data-format-raised>${escapeHtml(RAISED_TEXT)}</p>`;
  return `<p class="muted">These authors last wrote this store with a Prism release that does not record its own writes.</p>
    ${olderWritersTableHtml(listed)}
    <p><prism-button size="sm" data-raise-format>Stop older releases from writing\u2026</prism-button></p>`;
}
function createRecordStoreStatus({ storeButton, storeLabel, syncPart, syncLabel, dialog, fetchJson, takeHandChange = null, raiseFormat = null, openRecord, hasArtifact, describe = (path) => ({ label: path, kind: "Record" }) }) {
  let store = null;
  let status = null;
  let workspace = null;
  let readOnly = null;
  const content = document.createElement("div");
  content.className = "store-details";
  dialog.append(content);
  everyMinute(() => update(store, status, workspace, readOnly));
  const shownSync = () => readOnly && store && store.kind !== "project" && !store.unavailable ? { label: readOnlyLabel(readOnly), tone: "danger", problem: true, message: readOnly.message } : syncItem(store, status, Date.now(), workspace);
  function update(nextStore, nextStatus, nextWorkspace = null, nextReadOnly = null) {
    store = nextStore ?? null;
    status = nextStatus ?? null;
    workspace = nextWorkspace ?? null;
    readOnly = nextReadOnly?.readOnly ? nextReadOnly : null;
    const where = storeItem(store);
    storeButton.hidden = !where;
    if (!where) return;
    const sync = shownSync();
    storeLabel.textContent = where.short;
    syncPart.hidden = !sync;
    if (sync) syncLabel.textContent = sync.label;
    storeButton.dataset.tone = sync?.tone ?? where.tone;
    const tone = sync?.tone ?? where.tone;
    const storeIcon = storeButton.querySelector("prism-icon");
    if (tone === "muted") storeIcon?.removeAttribute("tone");
    else storeIcon?.setAttribute("tone", tone);
    storeButton.dataset.name = where.short;
    const tip = [where.title, sync ? [sync.label, sync.message ?? sync.note ?? status?.message].filter(Boolean).join(": ") : "", sync?.problem ? "Click for details" : ""];
    storeButton.setAttribute("tip", tip.filter(Boolean).join("\n"));
  }
  async function open() {
    if (!store) return;
    const sync = shownSync();
    const problem = sync?.problem;
    const outside = outsideChanges(store.watching);
    content.innerHTML = `<div class="store-details-body">
        ${readOnly ? `<p class="store-message is-danger" data-read-only>${escapeHtml(readOnly.message)}</p>` : ""}
        ${store.unavailable ? `<p class="store-message is-danger">${escapeHtml(store.unavailable)}</p>` : ""}
        ${store.awaitingMove?.message ? `<p class="store-message is-warn">${escapeHtml(store.awaitingMove.message)}</p>` : ""}
        ${store.keptInCheckout?.message ? `<p class="store-message" data-kept-in-checkout>${escapeHtml(store.keptInCheckout.message)}</p>` : ""}
        ${readOnly ? "" : sync?.message ? `<p class="store-message is-danger" data-unreachable>${escapeHtml(sync.message)}</p>` : problem && status?.message ? `<p class="store-message ${status.state === "conflicts" ? "is-warn" : "is-danger"}">${escapeHtml(status.message)}</p>` : ""}
        ${readOnly || !sync?.note ? "" : `<p class="store-message is-warn" data-saved-copies>${escapeHtml(sync.note)}</p>`}
        ${outside?.message ? `<p class="store-message" data-outside-changes>${escapeHtml(outside.message)}</p>` : ""}
        ${storeFacts(store, status, workspace, readOnly)}
        ${outsideFoldersHtml(outside)}
        ${store.kind === "project" ? "" : `<section class="store-conflicts" data-hand-changes><h3>Changes made outside Prism</h3>
          <p class="muted">The next sync gives these files the branch's version unless you keep them.</p>
          <div data-hand-change-list><p class="muted">Loading\u2026</p></div></section>`}
        ${store.kind === "project" ? "" : `<section class="store-conflicts" data-older-writers><h3>Older Prism writers</h3>
          <div data-older-writer-list><p class="muted">Loading\u2026</p></div></section>`}
        ${store.kind === "project" ? "" : `<section class="store-conflicts"><h3>Saved conflicts</h3>
          <p class="muted">When two checkouts change the same record, the sync keeps the upstream version and saves the local one. Compare them to redo a lost change through an agent.</p>
          ${unsavedHtml(status, describe)}<div data-conflicts><p class="muted">Loading\u2026</p></div></section>`}
      </div>`;
    if (!dialog.isOpen) dialog.show();
    void loadHandChanges();
    void loadOlderWriters();
    const holder = content.querySelector("[data-conflicts]");
    if (!holder) return;
    let conflicts = [];
    let others = [];
    try {
      ({ conflicts, others = [] } = await fetchJson("./api/store/conflicts"));
    } catch {
      holder.innerHTML = '<p class="error">The saved conflicts could not be listed.</p>';
      return;
    }
    holder.innerHTML = conflictsHtml(conflicts, status, describe, others);
    for (const details of holder.querySelectorAll("prism-disclosure.conflict")) details.addEventListener("toggle", () => details.hasAttribute("open") && loadConflict(details));
    const first = holder.querySelector("prism-disclosure.conflict");
    first?.setAttribute("open", "");
    if (first) void loadConflict(first);
  }
  async function loadHandChanges() {
    const holder = content.querySelector("[data-hand-change-list]");
    if (!holder) return;
    let listed;
    try {
      listed = await fetchJson("./api/store/hand-changes");
    } catch {
      holder.innerHTML = '<p class="error">The changes made outside Prism could not be listed.</p>';
      return;
    }
    holder.innerHTML = handChangesHtml(listed ?? {});
    for (const button of holder.querySelectorAll("[data-take-hand-change], [data-take-saved]")) {
      button.addEventListener("click", async () => {
        if (!takeHandChange) return;
        const file = button.getAttribute("data-take-hand-change");
        button.setAttribute("disabled", "");
        const answer = await takeHandChange(file !== null ? { files: [file] } : { savedAs: button.getAttribute("data-take-saved") }).catch(() => null);
        if (answer?.ok) button.closest("li")?.remove();
        else {
          button.removeAttribute("disabled");
          holder.insertAdjacentHTML("afterbegin", `<p class="error">${escapeHtml(answer?.body?.message ?? "The change could not be taken.")}</p>`);
        }
      });
    }
  }
  async function loadOlderWriters() {
    const holder = content.querySelector("[data-older-writer-list]");
    if (!holder) return;
    let listed;
    try {
      listed = await fetchJson("./api/store/writers");
    } catch {
      holder.innerHTML = '<p class="error">The older Prism writers could not be listed.</p>';
      return;
    }
    holder.innerHTML = olderWritersHtml(listed);
    holder.querySelector("[data-raise-format]")?.addEventListener("click", () => askToRaise(listed, holder));
  }
  function askToRaise(listed, holder) {
    if (!raiseFormat) return;
    let shown = listed;
    const question = document.createElement("prism-dialog");
    question.setAttribute("alert", "");
    question.setAttribute("size", "sm");
    question.setAttribute("heading", "Raise the store format?");
    question.setAttribute("data-raise-confirm", "");
    const sentence = document.createElement("p");
    sentence.textContent = RAISE_CONFIRM_TEXT;
    const changed = document.createElement("div");
    const cancel = document.createElement("prism-button");
    cancel.slot = "footer";
    cancel.setAttribute("variant", "primary");
    cancel.setAttribute("autofocus", "");
    cancel.textContent = "Cancel";
    const raise = document.createElement("prism-button");
    raise.slot = "footer";
    raise.setAttribute("variant", "danger");
    raise.setAttribute("data-confirm-raise", "");
    raise.textContent = "Raise the store format";
    question.append(sentence, changed, cancel, raise);
    let busy = false;
    raise.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      raise.setAttribute("disabled", "");
      const answer = await raiseFormat({ revision: shown.revision }).catch(() => null);
      busy = false;
      raise.removeAttribute("disabled");
      if (answer?.ok) {
        question.close();
        holder.innerHTML = olderWritersHtml({ raised: true });
        return;
      }
      if (answer?.body?.code === "writers_changed" && answer.body.writers) {
        shown = answer.body.writers;
        changed.innerHTML = `<p class="store-message is-warn">The older Prism writers changed since this list was shown. Check the new list and confirm again.</p>${olderWritersTableHtml(shown)}`;
        return;
      }
      changed.innerHTML = `<p class="error">${escapeHtml(answer?.body?.message ?? "The store format could not be raised.")}</p>`;
      if (answer?.body?.code === "already_raised") void loadOlderWriters();
    });
    cancel.addEventListener("click", () => question.close());
    question.addEventListener("prism-close", (event) => {
      if (event.target !== question) return;
      queueMicrotask(() => question.remove());
    });
    document.body.append(question);
    question.show();
  }
  async function loadConflict(details) {
    if (details.dataset.loaded) return;
    details.dataset.loaded = "true";
    const body = details.querySelector(".conflict-body");
    try {
      const conflict = await fetchJson(`./api/store/conflict?savedAs=${encodeURIComponent(details.dataset.savedAs)}`);
      const record = `.prism/${conflict.path}`;
      if (conflict.tooLarge) {
        const sizes = [["saved local copy", conflict.tooLarge.saved], ["current record", conflict.tooLarge.current]].filter(([, size]) => size !== void 0);
        body.innerHTML = `<p class="muted">${sizes.map(([what, size]) => `The ${what} ${size === null ? "is no regular file" : `holds ${size} bytes`}, above the ${conflict.bound} bytes that a record of its kind may hold, so Prism does not read it.`).join(" ")} The saved copy stays at ${escapeHtml(details.dataset.savedAs)}.</p>`;
        return;
      }
      body.innerHTML = `${conflict.current === null ? '<p class="muted">The record no longer exists, so every saved line shows as added.</p>' : ""}
        ${diffHtml(conflict.current, conflict.saved, { beforeLabel: "current record", afterLabel: "saved local copy" })}
        ${conflict.current !== null && hasArtifact(record) ? `<p><prism-button size="sm" data-record="${escapeHtml(record)}">Open the current record</prism-button></p>` : ""}`;
      body.querySelector("[data-record]")?.addEventListener("click", () => {
        dialog.close();
        openRecord(record);
      });
    } catch {
      body.innerHTML = '<p class="error">The saved copy could not be read.</p>';
    }
  }
  storeButton.addEventListener("click", open);
  return { update };
}
export {
  RAISED_TEXT,
  RAISE_CONFIRM_TEXT,
  createRecordStoreStatus,
  heldChangesText,
  outsideChanges,
  readOnlyLabel,
  savedCopiesText,
  storeItem,
  syncItem
};
