import { blockDiff } from "./block-diff.js";
import { diffHtml } from "./line-diff.js";
import { badge, chip, emptyNote, escapeHtml, keyValues, plural, shortDate } from "./util.js";

// The review view of a store artifact, shown above its content: its scope, and its lines against the version a person last accepted.
// People's notes on the file show on the document itself and in the header's navigator, which the document notes view draws.

function acceptance(review: any) {
  if (!review.accepted) return badge("Never accepted", "warning");
  return review.changed ? badge("Changed since accepted", "warning") : badge("Matches the accepted version", "success");
}

// The changes of a store artifact's text against the version its reader last decided on: the accepted version, else the version last answered at a gate, else nothing.
// A line above the text names that version and holds the one button that shows or hides the changes, which the text then shows on its rendered blocks or as numbered source lines.

const pad = (value: number) => String(value).padStart(2, "0");

// A time as the baseline line names it: Today 08:40 for today, 2 Dec, 22:22 within the year, and 2 Dec 2025, 22:22 before it.
function baselineTime(at: string, now = new Date()) {
  const time = new Date(at);
  if (Number.isNaN(time.getTime())) return "";
  const clock = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
  if (time.toDateString() === now.toDateString()) return `Today ${clock}`;
  return `${shortDate(at, { now })}, ${clock}`;
}

const ANSWERS: Record<string, string> = { approve: "Approved", "request-changes": "Changes requested" };

// The baseline's own words: what it is, and when and by whom it was decided, leaving out whichever the record does not keep.
// detail is the plain text the page writes after the words, and detailHtml the same text with its time marked.
function baselineWords(baseline: any) {
  const time = baseline.at ? baselineTime(baseline.at) : "";
  const who = baseline.by?.name ? `by ${baseline.by.name}` : "";
  const lead = baseline.kind === "accepted" ? "accepted" : baseline.kind === "source" ? (time ? "proposed" : "") : ANSWERS[baseline.choice] ?? "Answered";
  // A migration's proposed file compares with its source as the migration read it when it proposed the file, which names no person.
  const parts = baseline.kind === "source" ? [lead, time] : [lead, time, who];
  const detail = parts.filter(Boolean).join(" ");
  const detailHtml = parts.filter(Boolean).map((part) => part === time ? `<time datetime="${escapeHtml(baseline.at)}">${escapeHtml(time)}</time>` : escapeHtml(part)).join(" ");
  if (baseline.kind === "accepted") return { text: "the accepted version", detail, detailHtml, icon: "check-circle" };
  if (baseline.kind === "source") return { text: `${baseline.source?.path ?? "the source"} as the migration read it`, detail, detailHtml, icon: "layers" };
  return { text: "the version answered at a gate", detail, detailHtml, icon: "gate" };
}

// The request a person answered with, quoted under the line, since the changes since then answer it.
const request = (baseline: any) => baseline.kind === "answered" && baseline.note ? `\u201c${baseline.note}\u201d` : "";
const quoted = (baseline: any) => request(baseline)
  ? `<prism-inline-note class="artifact-baseline-quote" tone="neutral"><prism-icon slot="start" name="note" size="xs" aria-hidden="true"></prism-icon><span>${escapeHtml(request(baseline))}</span></prism-inline-note>`
  : "";

function baselineLine(icon: string, text: string, detail: string, extra = "") {
  return `<div class="artifact-changes artifact-baseline" data-baseline>
    <prism-icon name="${icon}" size="sm" aria-hidden="true"></prism-icon>
    <p class="artifact-baseline-text"><strong>${escapeHtml(text)}</strong>${detail ? `<span class="muted"> · ${detail}</span>` : ""}</p>
    ${extra}
  </div>`;
}

/** Whether a store artifact's changes show when its page opens: at once while an approval waits on it and it differs from its baseline, hidden otherwise. */
export function changesShownAtOpen(review: any) {
  const baseline = review?.baseline;
  return Boolean(review?.approvals?.length) && baseline?.kind !== "none" && baseline?.held === true && baseline.version !== review.version;
}

export const GONE_NOTICE = "The record store no longer holds that version, so its changes cannot be shown.";

/**
 * What a store artifact's changes are compared with, as the page and the side panel both name it, or null for a file the record store does not serve:
 * { state, icon, text, detail, detailHtml, request, diff, shownAtOpen }, where state is none (no earlier version), gone (the store no longer holds it), same (no changes since it), or changed,
 * text the words in bold, detail the plain text after them and detailHtml the same with its time marked, request the person's quoted request of an answered baseline,
 * and diff the block diff of the two versions while they differ, null when the diff gives up; render(content) renders a version of the file as its notes document.
 */
export function artifactBaseline(data: any, render: any) {
  const review = data.artifact;
  if (!review) return null;
  const baseline = review.baseline ?? { kind: "none", held: false };
  const shownAtOpen = changesShownAtOpen(review);
  if (baseline.kind === "none") return { state: "none", icon: "info", text: "No earlier version to compare with", detail: "no version of this file was accepted or answered at a gate yet", detailHtml: "no version of this file was accepted or answered at a gate yet", request: "", diff: null, shownAtOpen };
  const words = baselineWords(baseline);
  const common = { icon: words.icon, detail: words.detail, detailHtml: words.detailHtml, request: request(baseline), shownAtOpen };
  if (!baseline.held) return { ...common, state: "gone", text: `Compared with ${words.text}`, diff: null };
  if (baseline.version === review.version) return { ...common, state: "same", text: `No changes since ${words.text}`, diff: null };
  return { ...common, state: "changed", text: `Compared with ${words.text}`, diff: blockDiff(render(baseline.content), render(data.content)) };
}

/** The label of the one button that shows or hides a store artifact's changes: Hide changes while they show, else Show and the count of changed blocks. */
export function changesToggleLabel(shown: boolean, diff: any) {
  return shown ? "Hide changes" : diff ? `Show ${plural(diff.changes, "change")}` : "Show changes";
}

/**
 * The line above a store artifact's text, and the text's marked or source body while its changes show, as { row, marked, body }:
 * marked is the rendered text with its change marks, which the page shows as its notes document, body the numbered source lines, and both null when the text shows as it is.
 * render(content) renders a version of the file as the page renders its notes document; state keeps whether the changes show and how.
 */
export function artifactChangesView(data: any, state: any, render: any) {
  const view = artifactBaseline(data, render);
  if (!view) return { row: "", marked: null, body: null };
  const baseline = data.artifact.baseline;
  if (view.state === "none") return { row: baselineLine(view.icon, view.text, view.detailHtml), marked: null, body: null };
  if (view.state === "gone") return { row: baselineLine(view.icon, view.text, view.detailHtml, `<p class="artifact-baseline-notice">${GONE_NOTICE}</p>`), marked: null, body: null };
  if (view.state === "same") return { row: baselineLine(view.icon, view.text, view.detailHtml, quoted(baseline)), marked: null, body: null };
  const diff = view.diff;
  const shown = state.changesShown ?? view.shownAtOpen;
  const as = state.changesAs === "source" || !diff ? "source" : "rendered";
  const label = changesToggleLabel(shown, diff);
  const toggle = `<prism-button size="sm" pressed="${shown}" aria-pressed="${shown}" data-changes-toggle><prism-icon name="eye" size="xs" aria-hidden="true"></prism-icon><span>${escapeHtml(label)}</span></prism-button>`;
  const choice = shown && diff ? `<prism-segmented label="Changes as" value="${as}" data-changes-as><span value="rendered">Rendered</span><span value="source">Source lines</span></prism-segmented>` : "";
  const legend = shown && as === "rendered" ? '<p class="artifact-diff-legend muted"><span class="artifact-diff-key" data-diff="added">Added</span><span class="artifact-diff-key" data-diff="changed">Changed</span><span class="artifact-diff-key" data-diff="removed">Removed</span></p>' : "";
  const row = `${baselineLine(view.icon, view.text, view.detailHtml, `${toggle}${choice}${quoted(baseline)}`)}${legend}`;
  if (!shown) return { row, marked: null, body: null };
  if (as === "rendered") return { row, marked: diff!.html, body: null };
  const labels = baseline.kind === "accepted" ? { beforeLabel: "accepted version", afterLabel: "current version" }
    : baseline.kind === "source" ? { beforeLabel: "source as the migration read it", afterLabel: "proposed file" }
    : { beforeLabel: "answered version", afterLabel: "current version" };
  return { row, marked: null, body: `<div class="artifact-source-diff" data-diff-view>${diffHtml(baseline.content, data.content, labels)}</div>` };
}

// The lines of a text as get_artifact numbers them for offset: each ends at a line feed, and a last line without one still counts.
const linesOf = (content: any) => (String(content ?? "").match(/[^\n]*\n|[^\n]+$/g) ?? []).map((line) => line.replace(/\r?\n$/, ""));

// Every line of the current version with its number, also when the file matches its accepted version and for the lines the changes leave out,
// so the person reads here each line's number as the tools give it; it opens as the person left it, and is closed when the page opens.
function numberedLines(data: any, open: any) {
  const lines = linesOf(data.content);
  const rows = lines.map((line, index) => `<li class="artifact-line" id="L${index + 1}"><span class="artifact-line-number">${index + 1}</span><span class="artifact-line-text">${escapeHtml(line)}</span></li>`).join("");
  return `<prism-disclosure class="artifact-review-lines" summary="Lines of the current version" data-artifact-lines${open ? " open" : ""}>
    ${lines.length ? `<div class="artifact-lines-scroll"><ol class="artifact-lines">${rows}</ol></div>` : emptyNote("The file holds no lines.")}
  </prism-disclosure>`;
}

// The line at the top of the numbered lines' own scroll box, as { line, offset } with offset the pixels the box has scrolled past that line's top, found by halving.
function topLine(box: any) {
  const lines = box.querySelectorAll(".artifact-line");
  if (!lines.length) return null;
  const boxTop = box.getBoundingClientRect().top;
  let low = 0, high = lines.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (lines[middle].getBoundingClientRect().top - boxTop <= 0) low = middle; else high = middle - 1;
  }
  return { line: low + 1, offset: boxTop - lines[low].getBoundingClientRect().top };
}

// The page redraws the card for a changed file or an arriving note, so the numbered lines' scroll box shows the line the person scrolled to again,
// as the page keeps its own scroll; a line that no longer exists leaves the box where it was.
function keepLinesInView(box: any, state: any) {
  if (!box) return;
  const kept = state.artifactLinesScroll;
  const restore = () => {
    const line = box.querySelector(`#L${kept.line}`);
    box.scrollTop = line ? line.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop + kept.offset : kept.top;
  };
  // A box that is not shown yet, as while its disclosure still renders or while the page builds the view out of sight, takes its place once it is shown,
  // since moving the box into the page drops its scroll; a box that leaves the page first is left alone.
  const staged = () => box.closest(".artifact-stage") !== null;
  const settle = () => {
    if (!box.isConnected) return;
    if (staged()) requestAnimationFrame(settle);
    else if (box.clientHeight) restore();
  };
  if (kept) { if (box.clientHeight && !staged()) restore(); else requestAnimationFrame(settle); }
  let pending = false;
  box.addEventListener("scroll", () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (!box.isConnected) return;
      const found = topLine(box);
      state.artifactLinesScroll = found ? { ...found, top: box.scrollTop } : null;
    });
  });
}

/** The review view's markup for an artifact the record store serves, or "" for any other file; state is the page's view state of the file, which keeps the numbered lines open or closed. */
export function artifactReviewHtml(data: any, state: any = {}) {
  const review = data.artifact;
  if (!review) return "";
  return `<prism-panel class="view-section artifact-review" heading="Review">
    ${keyValues([["Scope", chip(escapeHtml(review.scope?.label ?? "workspace"), { attributes: " data-scope-label" })], ["Accepted", acceptance(review)]])}
    ${numberedLines(data, state.artifactLinesOpen === true)}
  </prism-panel>`;
}

/** Keeps the numbered lines of a rendered review view open or closed, and at the line the person scrolled to, across the page's redraws. */
export function mountArtifactReview(root: any, state: any) {
  root.querySelector("[data-artifact-lines]")?.addEventListener("toggle", (event: any) => { state.artifactLinesOpen = event.detail.open === true; });
  keepLinesInView(root.querySelector(".artifact-lines-scroll"), state);
}

/**
 * The banner above a format migration's proposed file, or "" for any other file: it says that the file is proposed and not applied yet, names the run's state,
 * and holds Accept Prism's recommendations while a point of the file is open, which the migration notes view binds.
 */
export function proposedBannerHtml(data: any) {
  const proposed = data.artifact?.proposed;
  if (!proposed) return "";
  const asked = (proposed.points ?? []).filter((point: any) => !point.settled).length;
  const state = proposed.open
    ? `Prism rewrote this file into its format and waits for your answers to ${proposed.open === asked ? plural(asked, "point") : `${proposed.open} of its ${plural(asked, "point")}`}. It applies the file, and the files linked to it, once the last point is answered.`
    : "Prism rewrote this file into its format and has every answer it asked for here. It applies the file once the files linked to it are answered too.";
  const accept = proposed.open ? '<prism-button slot="actions" variant="primary" size="sm" data-accept-recommendations>Accept Prism\'s recommendations</prism-button>' : "";
  return `<prism-banner class="artifact-proposed" tone="info" heading="Proposed by a format migration, not applied yet" data-proposed>
    <span>${escapeHtml(state)}</span>
    <p class="artifact-proposed-error" role="alert" data-accept-error hidden></p>
    ${accept}
  </prism-banner>`;
}

/** The page head's chip that marks a format migration's proposed file, or "" for any other file. */
export function proposedChipHtml(data: any) {
  return data.artifact?.proposed ? '<prism-chip tone="accent" tip="This file is not written yet: it shows what a format migration proposes">Proposed</prism-chip>' : "";
}
