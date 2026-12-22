import { highlight, highlightLines, languageOf } from "./highlight.js";
import { anchorTarget, decorateFolds, HEADING_PREFIX, LINE_RANGE, revealInDocument } from "./markdown.js";
import { escapeHtml } from "./util.js";
import { bindViewLinks, viewKind, viewNoteHtml } from "./design-views.js";
import { artifactBaseline, changesToggleLabel, GONE_NOTICE } from "./artifact-review.js";
import { onPreferencesChange, preference, setPreference } from "../kit/preferences.js";

// The panel's width is the person's preference, kept by the review app for every port; the width an older page kept in this browser moves there once.
const LEGACY_WIDTH_KEY = "prism.sidePanelWidth";
const MIN_WIDTH = 320;
const MAX_SHARE = 0.42;

function storedWidth() {
  const value = preference("sidePanel.width");
  return Number.isFinite(value) && value >= MIN_WIDTH ? value : null;
}

function storeWidth(value: any) {
  void setPreference("sidePanel.width", Math.round(value)).catch(() => {});
}

function legacyWidth() {
  try {
    const value = Number(localStorage.getItem(LEGACY_WIDTH_KEY));
    localStorage.removeItem(LEGACY_WIDTH_KEY);
    return Number.isFinite(value) && value >= MIN_WIDTH ? value : null;
  } catch {
    return null;
  }
}

// A store document whose tab takes notes takes them in the panel too: a Markdown requirement, ADR, glossary, or plan file, a diagram view, or another view of the store.
// A file read from a view's own route, such as a frozen test, a checkout file, and a code file take none.
function takesNotes(data: any, { fromUrl }: { fromUrl: boolean }) {
  return Boolean(data.artifact) && !fromUrl && data.kind !== "source";
}

// The document toolbar at the top of the body, whose start holds the notes' navigator and the count of addressed notes.
const NOTES_TOOLBAR = '<prism-doc-toolbar><span slot="start" class="artifact-notes" data-artifact-notes></span></prism-doc-toolbar>';

// A store document in the panel names what its changes are compared with at the end of its toolbar, in its page's words with the page's detail as their tooltip,
// and holds its page's toggle while the two versions differ; it leaves out the page's choice of source lines and its legend, so the toolbar stays one row.
// While an approval waits on it, a banner sends the person to its page to answer, where the whole document shows with all its notes.
const GATE_BANNER = `<prism-banner class="side-panel-gate" tone="info" heading="Waits for your approval" data-panel-gate><p>You answer it on the document's page, which shows the whole document with all its notes.</p><prism-button slot="actions" size="sm" data-panel-open-page>Open page to answer</prism-button></prism-banner>`;
const TOO_LARGE = "Open the document's page to see its changes as source lines.";

/**
 * A panel document's changes as { end, marked, gate }: the toolbar's end, the rendered text with its change marks while they show or null,
 * and the approval banner or ""; state is the panel's own view state of the document, whose changesShown the toggle sets, and render(content) renders a version as the notes document.
 */
function panelChanges(data: any, state: any, render: (content: string) => string) {
  if (!data.artifact || !data.path.toLowerCase().endsWith(".md")) return { end: "", marked: null, gate: "" };
  const view = artifactBaseline(data, render)!;
  const gate = data.artifact.approvals?.length ? GATE_BANNER : "";
  const tooLarge = view.state === "changed" && !view.diff;
  const tip = view.state === "gone" ? GONE_NOTICE : [view.detail, view.request, tooLarge ? TOO_LARGE : ""].filter(Boolean).join(" · ");
  const words = `<prism-inline-note slot="end" class="side-panel-baseline" tone="muted"${tip ? ` tip="${escapeHtml(tip)}" tabindex="0"` : ""} data-panel-baseline><prism-icon slot="start" name="${view.icon}" size="xs" aria-hidden="true"></prism-icon><span>${escapeHtml(view.text)}</span></prism-inline-note>`;
  if (view.state !== "changed" || !view.diff) return { end: words, marked: null, gate };
  const shown = state.changesShown ?? view.shownAtOpen;
  const toggle = `<prism-button slot="end" size="sm" pressed="${shown}" aria-pressed="${shown}" data-panel-changes-toggle data-focus-key="panel-changes-toggle"><prism-icon name="eye" size="xs" aria-hidden="true"></prism-icon><span>${escapeHtml(changesToggleLabel(shown, view.diff))}</span></prism-button>`;
  return { end: words + toggle, marked: shown ? view.diff.html : null, gate };
}

// What the panel's change view of a document reads besides its text: the pending approvals and the version its changes compare with, so a gate asked or answered redraws it.
const reviewSignature = (data: any) => {
  const review = data.artifact;
  if (!review) return "";
  const baseline = review.baseline ?? {};
  return JSON.stringify([review.version, (review.approvals ?? []).map((gate: any) => gate.id), baseline.kind, baseline.version, baseline.held, baseline.at, baseline.choice, baseline.note]);
};

// A non-Markdown store view in notes mode: one block 0 that takes notes as a whole, followed by the place its notes show.
const wholeBlock = (content: string) => `<prism-doc class="diagram-notes" notes><div class="md-block" data-block="0">${content}</div></prism-doc><div data-notes-after></div>`;

// The panel shows a file the way its tab shows it: Markdown rendered with its diagrams drawn, code highlighted with line numbers, a diagram drawn, and a record as highlighted source.
function fileBody(data: any, { renderMarkdown, notes = false, marked = null }: { renderMarkdown: any; notes?: boolean; marked?: string | null }) {
  if (data.kind === "source") {
    const note = data.note ? `<p class="side-panel-note">${escapeHtml(data.note)}</p>` : "";
    const lines = highlightLines(data.content.replace(/\r\n/g, "\n").replace(/\n$/, ""), languageOf(data.path));
    return `${note}<ol class="source-lines">${lines.map((line, index) => `<li id="${HEADING_PREFIX}L${index + 1}"><code>${line || " "}</code></li>`).join("")}</ol>`;
  }
  if (data.path.toLowerCase().endsWith(".md")) {
    if (notes) return `<prism-doc class="document-content" notes${marked !== null ? " data-diff-view" : ""}>${marked ?? (renderMarkdown(data.path, data.content, data.links, { blocks: true }) || '<p class="muted">The document is empty.</p>')}</prism-doc><div data-notes-after></div>`;
    return `<prism-doc class="document-content">${renderMarkdown(data.path, data.content, data.links) || '<p class="muted">The document is empty.</p>'}</prism-doc>`;
  }
  if (data.path.toLowerCase().endsWith(".puml")) return notes ? wholeBlock("") : "";
  const note = data.kind ? '<p class="side-panel-note">Open it as a page to see it as a structured view.</p>' : "";
  const code = `<prism-code language="${escapeHtml(languageOf(data.path) ?? "")}"><pre><code>${highlight(data.content, languageOf(data.path))}</code></pre></prism-code>`;
  return notes ? `${note}${wholeBlock(code)}` : `${note}${code}`;
}

// What a check compares of a store document's notes: the notes and the version they are read against.
const notesOf = (data: any) => JSON.stringify(data.artifact ? [data.artifact.version ?? null, data.artifact.notes ?? []] : null);

const NARROW = "(max-width: 720px)";

const controlsOf = (root: any) => [...root.querySelectorAll("button, a[href], input, textarea, select, summary, [tabindex], prism-button")];

// A note and a document block keep their identity through a redraw, so a control inside one is found again within it,
// never by its place among the body's controls, which the approval banner or the changes toggle shift when they come or go.
const SCOPES = "prism-note[data-note], [data-block]";
const scopeOf = (control: any) => {
  const scope = control.closest(SCOPES);
  if (!scope) return null;
  return scope.matches("prism-note[data-note]") ? `prism-note[data-note="${CSS.escape(scope.dataset.note)}"]` : `[data-block="${CSS.escape(scope.dataset.block)}"]`;
};
const nameOf = (control: any) => `${control.tagName}|${(control.getAttribute("aria-label") || control.textContent || "").trim()}`;
// The controls of one scope, or of the body outside every note and block, that carry the same name, in document order.
function namesakes(body: any, scope: string | null, name: string) {
  const root = scope ? body.querySelector(scope) : body;
  if (!root) return [];
  return controlsOf(root).filter((control: any) => nameOf(control) === name && scopeOf(control) === scope);
}

// The control focused in the panel's body before a redraw: by its data-focus-key when its view names one, such as the changes toggle,
// and otherwise by the note or block it sits in, its name, and its place among the controls there with the same name.
function captureFocus(body: any) {
  const active = document.activeElement;
  if (!active || !body.contains(active)) return null;
  const key = (active.closest("[data-focus-key]") as any)?.dataset.focusKey ?? null;
  const scope = scopeOf(active);
  const name = nameOf(active);
  return { key, scope, name, nth: namesakes(body, scope, name).indexOf(active) };
}

// After a redraw the same control takes focus again, so a keyboard or screen reader user keeps their place.
// When that control is gone, focus is not moved onto another control, which Enter or Space would then act on.
function restoreFocus(body: any, focus: any) {
  if (!focus || body.contains(document.activeElement)) return;
  const keyed = focus.key ? [...body.querySelectorAll("[data-focus-key]")].find((control: any) => control.dataset.focusKey === focus.key) : null;
  const target: any = keyed ?? (focus.nth >= 0 ? namesakes(body, focus.scope, focus.name)[focus.nth] : null);
  target?.focus({ preventScroll: true });
}

/**
 * One island beside the main island that shows a single item at a time: a file opened from a link preview or link, or other context such as a review finding.
 * Opening another item replaces the current one. At 720px and below the island opens in `sheet`, a prism-dialog that rises from the bottom edge.
 * `describe(path)` names a file: { label, kind, code }, where code marks a repository file whose path is the subject.
 */
/**
 * `viewState(ref)` is the panel's own view state of a document, which keeps whether its changes show for as long as the page stays loaded.
 * `mountNotes({ root, data, ref, refresh })` draws a store document's notes in the panel's body and `closeNotes()` closes them, keeping their unsent text for the next drawing;
 * without them the panel shows no notes.
 */
export function createSidePanel({ shell, sheet = null, fetchJson, fetchArtifact = (path: any) => fetchJson(`./api/artifact?path=${encodeURIComponent(path)}`), renderMarkdown, mountDiagram = null, mountNotes = null, closeNotes = null, viewState = null, onOpenTab, onOpenClause = null, onChange, describe = (path: any) => ({ label: path.split("/").pop() || path, kind: "File", code: true }) }: { shell: any; sheet?: any; fetchJson: any; fetchArtifact?: any; renderMarkdown: any; mountDiagram?: any; mountNotes?: any; closeNotes?: any; viewState?: any; onOpenTab: any; onOpenClause?: any; onChange: any; describe?: any }) {
  const root = document.getElementById("side-panel");
  const home = { parent: root!.parentElement, next: root!.nextSibling };
  const source = document.getElementById("side-panel-source");
  const body = document.getElementById("side-panel-body");
  const openButton = document.getElementById("side-panel-open");
  const closeButton = document.getElementById("side-panel-close");
  const resizer = document.getElementById("side-panel-resizer");
  let current: any = null;
  let request = 0;
  const ownStates = new Map<string, any>();
  const stateOf = (ref: string) => {
    if (viewState) return viewState(ref);
    if (!ownStates.has(ref)) ownStates.set(ref, {});
    return ownStates.get(ref);
  };
  // The notes controller drawn in the body, which lands on a note.
  let notesView: any = null;

  const applyWidth = (value: any) => {
    // The workspace keeps most of the window; the stylesheet applies the same cap when the window shrinks later.
    const limit = Math.max(MIN_WIDTH, window.innerWidth * MAX_SHARE);
    const width = Math.min(Math.max(value, MIN_WIDTH), limit);
    shell.style.setProperty("--side-panel-width", `${width}px`);
    return width;
  };
  const legacy = legacyWidth();
  if (legacy && storedWidth() === null) storeWidth(legacy);
  const saved = storedWidth();
  if (saved) applyWidth(saved);
  // The review app's stored width may arrive after the panel started, and applies when it does.
  onPreferencesChange((keys: any) => {
    const width = keys.includes("sidePanel.width") ? storedWidth() : null;
    if (width) applyWidth(width);
  });

  const inSheet = () => Boolean(sheet) && root!.parentElement !== home.parent;

  function goHome() {
    if (inSheet()) home!.parent!.insertBefore((root as any), home.next?.parentNode === home.parent ? home.next : null);
  }

  function setOpen(open: any) {
    const narrow = open && sheet && (globalThis.matchMedia?.(NARROW).matches ?? false);
    root!.hidden = !open;
    if (narrow) {
      if (!inSheet()) sheet.append(root);
      if (!sheet.isOpen) sheet.show();
    } else {
      if (inSheet() && sheet.isOpen) sheet.close();
      goHome();
    }
    shell.classList.toggle("side-panel-open", open && !narrow);
    onChange?.(open);
  }

  function header({ eyebrow, name, detail, ref, code = false }: { eyebrow: any; name: string; detail: any; ref: any; code?: boolean }) {
    root!.setAttribute("eyebrow", eyebrow);
    root!.setAttribute("heading", name);
    sheet?.setAttribute("heading", name);
    source!.textContent = detail ?? "";
    source!.hidden = !detail;
    source!.toggleAttribute("data-code-subject", code);
    openButton!.hidden = !ref;
  }

  function scrollTo(anchor: any) {
    body!.querySelectorAll(".source-lines li.in-range").forEach((line) => line.classList.remove("in-range"));
    if (!anchor) {
      body!.scrollTop = 0;
      return;
    }
    const target = anchorTarget(body, anchor);
    if (!target) return;
    revealInDocument(target);
    const range = anchor.match(LINE_RANGE);
    if (range) {
      const end = Number(range[2] ?? range[1]);
      for (let line = target; line && Number(line.id.slice(HEADING_PREFIX.length + 1)) <= end; line = line.nextElementSibling) line.classList.add("in-range");
    }
    body!.scrollTop += target.getBoundingClientRect().top - body!.getBoundingClientRect().top - clearance();
  }

  // How far below the body's top edge a target stops: the body's scroll padding, which keeps it below the document toolbar, measured now because the toolbar's start was just filled.
  function clearance() {
    (body!.querySelector(":scope > prism-doc-toolbar") as any)?.measure?.();
    return Number.parseFloat(getComputedStyle(body!).scrollPaddingTop) || 0;
  }

  // Lands on a note: the block it is on at the top of the body, right below the document toolbar, and the note after it, expanded and focused;
  // a note whose text is gone has no block, so the note itself comes to the top, and a note the document no longer holds leaves the body at its top.
  function land(id: string) {
    const element = notesView?.land?.(id) ?? null;
    if (!element) {
      body!.scrollTop = 0;
      return;
    }
    let block = element.previousElementSibling;
    while (block && block.tagName === "PRISM-NOTE") block = block.previousElementSibling;
    const target = block?.hasAttribute("data-block") ? block : element;
    body!.scrollTop += target.getBoundingClientRect().top - body!.getBoundingClientRect().top - clearance();
  }

  // A diagram file and the diagrams a document links are drawn after the text, as its tab draws them.
  async function drawDiagrams(data: any, ticket: any) {
    if (!mountDiagram || data.kind) return;
    const diagrams = data.diagrams?.length ? data.diagrams : data.path.toLowerCase().endsWith(".puml") ? [{ path: data.path, source: data.content }] : [];
    for (const diagram of diagrams) {
      if (ticket !== request) return;
      const slot = document.createElement("div");
      slot.className = "side-panel-diagram";
      // A diagram view that takes notes is drawn inside its one block.
      (body!.querySelector(".diagram-notes > [data-block='0']") ?? body)!.appendChild(slot);
      await mountDiagram(slot, diagram).catch((error: any) => {
        slot.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
      });
    }
  }

  // A declared design view is named by its question and kind, as its page names it, with the same note above its drawing.
  function viewHeader(data: any) {
    if (!data.view) return;
    header({ eyebrow: viewKind(data.view), name: data.view.question, detail: null, ref: current.ref });
  }

  function render(data: any, anchor: any, { keepScroll = false, note = null }: any = {}) {
    const top = body!.scrollTop;
    const focus = captureFocus(body);
    viewHeader(data);
    const notes = Boolean(mountNotes) && takesNotes(data, current);
    // The notes showing keep their unsent text before the body is drawn again.
    closeNotes?.();
    const state = stateOf(current.ref);
    const changes = notes ? panelChanges(data, state, (content: string) => renderMarkdown(data.path, content, data.links, { blocks: true })) : { end: "", marked: null, gate: "" };
    const toolbar = notes ? NOTES_TOOLBAR.replace("</prism-doc-toolbar>", `${changes.end}</prism-doc-toolbar>`) : "";
    body!.innerHTML = toolbar + changes.gate + (data.view ? viewNoteHtml(data.view, "view-note side-panel-view-note") : "") + fileBody(data, { renderMarkdown, notes, marked: changes.marked });
    body!.querySelector("[data-panel-changes-toggle]")?.addEventListener("click", (event: any) => {
      state.changesShown = event.currentTarget.getAttribute("aria-pressed") !== "true";
      render(data, null, { keepScroll: true });
    });
    // The approval is answered on the document's page, which the panel opens as its Open as tab does.
    body!.querySelector("[data-panel-open-page]")?.addEventListener("click", () => {
      if (current?.ref) onOpenTab(current.ref, null);
    });
    for (const content of body!.querySelectorAll(".document-content")) decorateFolds(content, current.folds);
    notesView = notes ? mountNotes({ root: body, data, ref: current.ref, refresh: () => refresh({ force: true }) }) : null;
    restoreFocus(body, focus);
    void drawDiagrams(data, request).then(() => {
      if (keepScroll) body!.scrollTop = top;
    });
    if (keepScroll) body!.scrollTop = top;
    else if (note) land(note);
    else scrollTo(anchor);
  }

  // A view may name where the file is read from, such as a slice's frozen test, with its own eyebrow and whether it also opens as a tab,
  // and a note to land on, such as a question's, also when the panel already shows the document.
  async function showFile(path: any, anchor = null, { url = null, eyebrow = null, tab = true, note = null }: { url?: string | null; eyebrow?: string | null; tab?: boolean; note?: string | null } = {}) {
    const ticket = ++request;
    const source = url ?? `./api/artifact?path=${encodeURIComponent(path)}`;
    const same = current?.ref === path && current?.url === source;
    current = { ref: path, url: source, fromUrl: Boolean(url), tab, anchor, content: same ? current.content : null, diagrams: same ? current.diagrams : null, review: same ? current.review : null, notes: same ? current.notes : null, folds: same ? current.folds : new Set() };
    const named = describe(path);
    const range = anchor ? (anchor as any).match(LINE_RANGE) : null;
    const where = anchor ? (range ? (range[2] ? `lines ${(anchor as any).slice(1).replace("-", "–")}` : `line ${range[1]}`) : `#${anchor}`) : "";
    header({ eyebrow: eyebrow ?? named.kind, name: named.label, detail: named.code ? [path, where].filter(Boolean).join(" · ") : where, ref: tab ? path : null, code: named.code });
    setOpen(true);
    if (same && current.content !== null) {
      if (note) land(note);
      else scrollTo(anchor);
      return;
    }
    closeNotes?.();
    notesView = null;
    body!.innerHTML = '<p class="muted side-panel-loading">Loading…</p>';
    try {
      const data = await (url ? fetchJson(url) : fetchArtifact(path));
      if (ticket !== request) return;
      current.content = data.content;
      current.diagrams = JSON.stringify(data.diagrams ?? []);
      current.review = reviewSignature(data);
      current.notes = notesOf(data);
      render(data, anchor, { note });
    } catch (error) {
      if (ticket !== request) return;
      body!.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
    }
  }

  // Shows prepared content, such as a review finding, with an optional tab to open for the whole record; content whose end matters most, such as a log, opens at its end.
  function showContent({ eyebrow, name, detail = null, html, ref = null, at = "start" }: { eyebrow: any; name: string; detail?: any; html: any; ref?: any; at?: "start" | "end" }) {
    ++request;
    current = { ref, anchor: null, content: null, folds: new Set(), custom: true };
    header({ eyebrow, name, detail, ref });
    closeNotes?.();
    notesView = null;
    body!.innerHTML = html;
    for (const content of body!.querySelectorAll(".document-content")) decorateFolds(content, current.folds);
    setOpen(true);
    body!.scrollTop = at === "end" ? body!.scrollHeight : 0;
    // In the bottom sheet the sheet scrolls rather than the body, so the end is brought into view once the sheet has laid it out.
    if (at === "end" && inSheet()) requestAnimationFrame(() => body!.lastElementChild?.scrollIntoView({ block: "end" }));
  }

  function close() {
    closeNotes?.();
    notesView = null;
    ++request;
    current = null;
    body!.replaceChildren();
    setOpen(false);
  }

  // The bottom sheet closes with Escape, its Close button, or a click on the scrim, which closes the panel too.
  sheet?.addEventListener("prism-close", () => {
    if (inSheet() && !root!.hidden) close();
  });

  // A changed file, linked diagram, or note, or a store document whose pending approvals or compared version changed, re-renders in place and keeps the reader's scroll position,
  // open composers, and expanded notes; an unchanged one is left alone, unless force asks for it, as after a note action in the panel.
  async function refresh({ force = false }: { force?: boolean } = {}) {
    if (!current?.ref || current.custom || current.content === null) return;
    const ticket = request;
    try {
      const data = await (current.fromUrl ? fetchJson(current.url) : fetchArtifact(current.ref));
      // Reads of the notes that a change between them made disagree leave the panel as it is until the next check.
      if (!force && data.artifact?.nextNoteOffset != null) return;
      const diagrams = JSON.stringify(data.diagrams ?? []);
      const review = reviewSignature(data);
      const notes = notesOf(data);
      if (ticket !== request || !current || (!force && data.content === current.content && diagrams === current.diagrams && review === current.review && notes === current.notes)) return;
      current.content = data.content;
      current.diagrams = diagrams;
      current.review = review;
      current.notes = notes;
      render(data, current.anchor, { keepScroll: true });
    } catch {
    }
  }

  if (onOpenClause) bindViewLinks(body, onOpenClause);
  // Escape in a note's composer keeps its text and leaves the panel, and the bottom sheet that holds it on a phone, open.
  body!.addEventListener("keydown", (event: any) => {
    if (event.key === "Escape" && event.target?.closest?.("[data-composer]")) event.preventDefault();
  });
  openButton!.addEventListener("click", () => {
    if (current?.ref) onOpenTab(current.ref, current.anchor);
  });
  closeButton!.addEventListener("click", close);

  // Dragging the panel's edge, or moving it with the arrow keys, sets its width, which the review app keeps as the person's preference; a double click returns to the default.
  resizer!.addEventListener("prism-resize", (event) => {
    const width = applyWidth((event as any).detail.width);
    resizer!.setAttribute("value", String(width));
    if ((event as any).detail.done) storeWidth(width);
  });
  resizer!.addEventListener("prism-resize-reset", () => {
    shell.style.removeProperty("--side-panel-width");
    resizer!.removeAttribute("value");
    void setPreference("sidePanel.width", null).catch(() => {});
  });

  return { showFile, showContent, close, refresh, isOpen: () => !root!.hidden, body, current: () => current };
}
