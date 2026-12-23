import { applyWidths } from "./entities.js";
import { stateBadge, unmetText } from "./roadmap.js";
import { enablePanZoom, graphCard, renderGraph } from "./graph.js";
import { artifactChip, badge, bindLinks, card, chip, emptyNote, emptyState, escapeHtml, hasPageHead, keyValues, pageSub, plural, recordChip, requirementGroups, setPageHead, setPageSub, shortDate, status } from "./util.js";
import { runTotalsHtml, runTotalsCardHtml, runTotalsSummary } from "./run-totals.js";
import { codeChip } from "./code-location.js";
import { claimChip, claimOf } from "./claims.js";
import { componentChip } from "./components.js";
import { createActionList } from "./actions.js";
import { REFRESH_MS, stateOf } from "./agents.js";
import { shippedHistoryHtml } from "./shipped-history.js";
import { preference, setPreference } from "../kit/preferences.js";
import { render as renderSlice, viewCount } from "./slice.js";
import { mountWorkInbox } from "./attention.js";


// One active entry's activity, workers, review lanes, and workspace; the initiative board shows it on the slice's card.
function activeDetails(entry: any, ctx: any) {
  return `<div class="active-details activity-${escapeHtml(String(entry.activity ?? "").toLowerCase())}">
    <p class="active-head">${chip(escapeHtml(entry.activity), { tone: "accent" })}${entry.label ? ` <span class="slice-label">${escapeHtml(entry.label)}</span>` : ""}</p>
    ${keyValues([
      ["Workers", entry.workers?.length ? `<span class="chip-row">${entry.workers.map((worker: any) => chip(escapeHtml(worker))).join("")}</span>` : null],
      ["Review lanes", entry.reviewLanes?.length ? `<span class="chip-row">${entry.reviewLanes.map((lane: any) => chip(`${escapeHtml(lane.id)} · ${escapeHtml(lane.reviewer)}`)).join("")}</span>` : null],
      ["Review", entry.reviewPath ? recordChip(entry.reviewPath, ctx) : null],
      ["Findings", entry.findingsPath ? recordChip(entry.findingsPath, ctx) : null],
      ["Workspace", entry.workspace ? chip(escapeHtml(entry.workspace.split("/").filter(Boolean).pop() ?? entry.workspace), { tip: entry.workspace, attributes: " data-code-subject" }) : null]
    ])}
  </div>`;
}

const MODES = [["board", "Board"], ["list", "List"], ["graph", "Graph"]];
// The initiative page's tabs: its inbox, its slices, the root slice's design and views, which are the initiative's own when it is split, and its runs.
const TABS = [["inbox", "Inbox", "bell"], ["slices", "Slices", "grid"], ["design", "Design", "document"], ["views", "Views", "diagram"], ["runs", "Runs", "clock"]];
// Tabs shown before an initiative has a valid slice record (emerging, envisioned, closed, or invalid).
const PRE_TABS = [["inbox", "Inbox", "bell"], ["overview", "Overview", "document"]];
// These columns always show; another status, such as deferred, gets a column only while a slice has it.
const STATUS_COLUMNS = [["not-started", "Not started"], ["design-review", "Design review"], ["in-progress", "In progress"], ["blocked", "Blocked"], ["deferred", "Deferred"], ["done", "Done"]];
const FIXED_COLUMNS = new Set(["not-started", "in-progress", "blocked", "done"]);

// What each status of a slice means, which its badge's tooltip says.
const STATUS_TIPS: Record<string, string> = {
  "not-started": "Not started: no one is designing or building this slice yet",
  "design-review": "Design review: the slice's design waits at its gate for an answer",
  "in-progress": "In progress: an agent is designing or building this slice",
  blocked: "Blocked: the slice waits on something it cannot do itself",
  deferred: "Deferred: the slice is set aside for later",
  split: "Split: the slice was divided into smaller slices",
  done: "Done: the slice is built, verified, and reviewed where it needs a review"
};

/** A slice's status as a kit prism-status, whose tooltip says what the status means. */
export function statusBadge(value: any) {
  const tip = STATUS_TIPS[value];
  return status(value, { attributes: tip ? ` tip="${escapeHtml(tip)}"` : "" });
}

// A slice's title is a link to its page.
function sliceLink(data: any, slug: string) {
  const ref = `slice:${data.id}/${slug}`;
  return `<a class="title-link" href="./review?artifact=${encodeURIComponent(ref)}" data-artifact="${escapeHtml(ref)}">${escapeHtml(data.record.slices[slug].title)}</a>`;
}

// A not-started slice whose design waits at its gate shows as in design review; the record keeps not-started until acceptance.
function statusOf(data: any, slug: string) {
  return data.designReview?.[slug] ? "design-review" : data.record.slices[slug].status;
}


function sliceSignals(artifacts: any) {
  const parts = [];
  if (artifacts?.review && !artifacts.review.invalid) {
    const review = artifacts.review;
    parts.push(review.blocking ? badge(`${review.blocking} blocking`, "danger") : review.unresolved ? badge(`${review.unresolved} open`, "warning") : badge("review clean", "success"));
  }
  return parts.join("");
}

function tree(data: any, slug: string, depth: number, ctx: any) {
  const slice = data.record.slices[slug];
  const children = data.derived.children[slug] ?? [];
  return `<li class="slice-row depth-${Math.min(depth, 4)}">
    <div class="slice-row-main">
      ${statusBadge(statusOf(data, slug))}
      <span class="item-title">${sliceLink(data, slug)}</span>
      <code class="slice-slug">${escapeHtml(slug)}</code>
      <span class="chip-row slice-tags">${componentChip(slice.component)}${claimChip(claimOf(data.record.slices, slug))}${sliceSignals(data.slices[slug])}${codeChip(data.code?.[slug])}</span>
    </div>
    ${slice.outcome ? `<p class="slice-outcome">${escapeHtml(slice.outcome)}</p>` : ""}
    ${children.length ? `<ul class="slice-outline">${children.map((child: any) => tree(data, child, depth + 1, ctx)).join("")}</ul>` : ""}
  </li>`;
}

function clusterPath(data: any, slug: string) {
  const names = [];
  for (let owner = data.record.slices[slug].parent; owner !== null; owner = data.record.slices[owner].parent) names.unshift(data.record.slices[owner].title);
  return names.join(" › ");
}

function boardCard(data: any, slug: string, ctx: any) {
  const slice = data.record.slices[slug];
  // The root slice is the initiative itself, so the card names only the slices between it and this one.
  const path = clusterPath(data, slug).split(" › ").slice(1).join(" › ");
  const active = data.active.filter((entry: any) => entry.slice === slug);
  const tags = `${componentChip(slice.component)}${sliceSignals(data.slices[slug])}${codeChip(data.code?.[slug])}`;
  return `<li class="slice-item status-${escapeHtml(statusOf(data, slug))}">
    ${path ? `<p class="slice-path">${escapeHtml(path)}</p>` : ""}
    <h3 class="item-title">${sliceLink(data, slug)}</h3>
    ${slice.outcome ? `<p class="item-intent">${escapeHtml(slice.outcome)}</p>` : ""}
    ${claimOf(data.record.slices, slug) ? `<p class="slice-claim">${claimChip(claimOf(data.record.slices, slug))}</p>` : ""}
    ${tags ? `<p class="chip-row slice-tags">${tags}</p>` : ""}
    ${active.map((entry: any) => activeDetails(entry, ctx)).join("")}
  </li>`;
}

// Leaf slices by status; a parent slice that is active also gets a card, so no active work is hidden.
function board(data: any, ctx: any) {
  const slugs = [...data.derived.leaves, ...data.active.map((entry: any) => entry.slice).filter((slug: string) => data.record.slices[slug] && !data.derived.leaves.includes(slug))];
  const unique = [...new Set(slugs)];
  const known = new Set(STATUS_COLUMNS.map(([status]) => status));
  const extra = [...new Set(unique.map((slug) => statusOf(data, slug)).filter((status) => !known.has(status)))].map((status) => [status, status]);
  const columns = [...STATUS_COLUMNS, ...extra].filter(([status]) => FIXED_COLUMNS.has(status) || unique.some((slug) => statusOf(data, slug) === status));
  return `<div class="slice-columns">${columns.map(([status, label]) => {
    const members = unique.filter((slug) => statusOf(data, slug) === status);
    return `<section class="slice-column" aria-label="${escapeHtml(label)}"><h3 class="slice-column-head">${statusBadge(status)}<prism-badge>${members.length}</prism-badge></h3><ul class="slice-column-list">${members.map((slug) => boardCard(data, slug, ctx)).join("") || '<li class="column-none muted">—</li>'}</ul></section>`;
  }).join("")}</div>`;
}

async function graph(container: any, data: any, ctx: any) {
  const section = graphCard({ title: plural(data.derived.leaves.length, "leaf slice"), eyebrow: "Execution order: prerequisite → dependent", legend: '<span><i class="legend-status status-done"></i>done</span><span><i class="legend-status status-in-progress"></i>in progress</span><span><i class="legend-status status-blocked"></i>blocked</span><span><i class="legend-status status-not-started"></i>not started</span><span class="legend-hint">Click a slice to open it</span>' });
  container.appendChild(section);
  const nodes = data.derived.leaves.map((slug: string) => {
    const slice = data.record.slices[slug];
    return { id: slug, title: slice.title, subtitle: `${statusOf(data, slug) === "design-review" ? "design review" : slice.status}${data.slices[slug]?.review?.blocking ? ` · ${data.slices[slug].review.blocking} blocking` : ""}`, tooltip: slice.outcome ?? slice.title, cluster: clusterPath(data, slug) || undefined, className: `slice-node status-${statusOf(data, slug)}` };
  });
  const edges = Object.entries<any>(data.derived.effectiveDependencies).flatMap(([slug, targets]) => targets.map((target: any) => ({ from: target, to: slug, className: "requires-edge" })));
  const viewport = section.querySelector(".graph-viewport");
  if (nodes.length) {
    await renderGraph(viewport, { label: "Slice dependencies", nodes, edges }, { onSelect: (slug: string, options: any) => ctx.openArtifact(`slice:${data.id}/${slug}`, options) });
    enablePanZoom(section, ctx.state.graph ??= {});
  } else {
    viewport!.innerHTML = emptyNote("The initiative has no leaf slices.");
  }
}

// Below the title, a superseded initiative's page says when it was superseded and by which initiative, linked, and the decision's reason.
function supersededLines(data: any) {
  const decision = data.roadmapItem?.decision;
  if (decision?.kind !== "superseded") return "";
  const date = shortDate(decision.at, { year: true });
  const by = data.supersededBy;
  const ref = by ? `initiative:${by.id}` : null;
  const link = by ? ` by <a href="./review?artifact=${encodeURIComponent((ref as any))}" data-artifact="${escapeHtml(ref)}">${escapeHtml(by.title)}</a>` : "";
  const line = pageSub(`Superseded${date ? ` ${escapeHtml(date)}` : ""}${link}`, { glyph: status("superseded", { glyphOnly: true }) });
  return `${line}${decision.reason ? pageSub(escapeHtml(decision.reason), { detail: true }) : ""}`;
}

// Below the title, a killed item's page says when it was killed and the person's reason, and a merged or split item's page names, linked,
// the item it merged into or the items it split into.
function closedLines(data: any) {
  const decision = data.roadmapItem?.decision;
  if (!["killed", "merged", "split"].includes(decision?.kind)) return "";
  const date = shortDate(decision.at, { year: true });
  const links = (data.closedInto ?? []).map((other: any) => itemLink(other.id, other.title)).join(", ");
  const words = { killed: "Killed", merged: "Merged", split: "Split" }[decision.kind as "killed" | "merged" | "split"];
  const line = pageSub(`${words}${date ? ` ${escapeHtml(date)}` : ""}${links ? ` into ${links}` : ""}`, { glyph: status(decision.kind, { glyphOnly: true }) });
  return `${line}${decision.kind === "killed" && decision.reason ? pageSub(escapeHtml(decision.reason), { detail: true }) : ""}`;
}

function itemLink(id: string, title: string) {
  const ref = `initiative:${id}`;
  return `<a href="./review?artifact=${encodeURIComponent(ref)}" data-artifact="${escapeHtml(ref)}">${escapeHtml(title)}</a>`;
}

// The page's lines under its title: the initiative's intent, led by its state when the eyebrow cannot hold it, and for a superseded, killed, merged, or split one what became of it.
function headLines(data: any, withState: boolean) {
  const item = data.roadmapItem;
  const intent = item ? escapeHtml(item.intent) : data.exists ? "This initiative has a record but no roadmap entry." : "";
  const state = withState ? stateBadge(item?.state ?? "unlisted") : "";
  const first = state || intent ? pageSub(`${state}${state && intent ? " " : ""}${intent ? `<span>${intent}</span>` : ""}`) : "";
  return `<div class="prism-page-subs">${first}${supersededLines(data)}${closedLines(data)}</div>`;
}

// A link an input or a finding names: a web address opens in a new tab, a project path opens its page when the review app has it,
// and any other address, such as notion://, stays text.
function sourceLink(link: string, ctx: any) {
  if (/^https?:\/\//i.test(link)) return `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link)}</a>`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(link) && ctx.hasArtifact?.(link)) return `<a href="./review?artifact=${encodeURIComponent(link)}" data-artifact="${escapeHtml(link)}" data-code-subject>${escapeHtml(link)}</a>`;
  return `<span data-code-subject>${escapeHtml(link)}</span>`;
}

const rows = (label: string, html: string) => html ? `<div class="prism-rows" role="list" aria-label="${escapeHtml(label)}">${html}</div>` : "";

// Whether an item is ready for design: each unmet readiness condition, or, once none is left, whether a person confirmed it ready.
function readinessCard(item: any, stage: string) {
  const unmet = item.unmet ?? [];
  const ready = item.record?.ready;
  const body = unmet.length
    ? rows("Unmet readiness conditions", unmet.map((condition: any) => `<prism-row wrap icon="warning" tone="warning">${escapeHtml(unmetText(condition))}</prism-row>`).join(""))
    : ready
      ? `<p>A person confirmed it ready${ready.at ? ` on ${escapeHtml(shortDate(ready.at, { year: true }))}` : ""}.</p>`
      : stage === "emerging"
        ? `<p>Every readiness condition is met; it becomes ready once a person confirms it.</p>`
        : `<p>Every readiness condition is met.</p>`;
  return card("Readiness", body, { eyebrow: unmet.length ? `${plural(unmet.length, "condition")} unmet` : stage === "emerging" ? "Emerging" : "Ready", className: "work-item-readiness" });
}

// The requirement files and ADRs an item cites, each with its status and the other items that cite it; a phone-width window keeps the status under the text.
function citedCard(data: any, item: any, ctx: any) {
  const titles = item.titles ?? {};
  const html = (item.cited ?? []).map((entry: any) => {
    const also = entry.citedBy?.length ? `Also cited by ${entry.citedBy.map((id: string) => escapeHtml(titles[id] ?? id)).join(", ")}` : "";
    const scope = entry.scope?.label ? ` · ${escapeHtml(entry.scope.label)}` : "";
    const name = ctx.hasArtifact?.(entry.path) ? `<a href="./review?artifact=${encodeURIComponent(entry.path)}" data-artifact="${escapeHtml(entry.path)}" data-code-subject>${escapeHtml(entry.path)}</a>` : `<span data-code-subject>${escapeHtml(entry.path)}</span>`;
    const kind = entry.status ? status(entry.status, { attributes: ' slot="kind"' }) : `<span slot="kind" class="muted">Missing</span>`;
    return `<prism-row wrap stack icon="${entry.kind === "adrs" ? "scale" : "document"}" tone="accent">${name}<span slot="description">${entry.kind === "adrs" ? "Decision" : "Requirements"}${scope}</span>${also ? `<span slot="detail">${also}</span>` : ""}${kind}</prism-row>`;
  }).join("");
  return card("Cited requirements and decisions", html ? rows("Cited requirements and decisions", html) : emptyNote("It cites no requirement file or ADR yet."), { eyebrow: plural(item.cited?.length ?? 0, "artifact"), className: "work-item-cited" });
}

// An item's question rounds, oldest first, each question with whether it blocks readiness and the person's answer.
function questionsCard(record: any) {
  const questions = record.questions ?? [];
  if (!questions.length) return "";
  const html = questions.map((asked: any) => {
    const mark = asked.answer ? badge("Answered", "success") : asked.withdrawn ? badge("Withdrawn") : badge("Unanswered", "warning");
    const detail = asked.answer ? `<span slot="detail">${escapeHtml(asked.answer.text ?? "")}</span>` : "";
    return `<prism-row wrap stack icon="question" tone="${asked.answer ? "success" : asked.withdrawn ? "neutral" : "warning"}">${escapeHtml(asked.question)}<span slot="description">Round ${escapeHtml(asked.round)} · ${asked.blocking ? "Needed for readiness" : "Not needed for readiness"}</span>${detail}${mark.replace("<prism-badge", '<prism-badge slot="kind"')}</prism-row>`;
  }).join("");
  const rounds = Math.max(...questions.map((asked: any) => Number(asked.round) || 0));
  return card("Questions", rows("Questions", html), { eyebrow: plural(rounds, "round"), className: "work-item-questions" });
}

// What the item was shaped from: its inputs as links with their notes, its findings with their sources, and the research that could not be done.
function sourcesCards(record: any, ctx: any) {
  const inputs = (record.inputs ?? []).map((input: any) => `<prism-row wrap icon="link" tone="accent">${escapeHtml(input.note)}<span slot="description">${sourceLink(input.link, ctx)}</span></prism-row>`).join("");
  const findings = (record.findings ?? []).map((finding: any) => `<prism-row wrap icon="search" tone="info">${escapeHtml(finding.text)}<span slot="description">${sourceLink(finding.source, ctx)}</span></prism-row>`).join("");
  const gaps = (record.gaps ?? []).map((gap: any) => `<prism-row wrap icon="info" tone="neutral">${escapeHtml(gap.note)}</prism-row>`).join("");
  return [
    inputs ? card("Inputs", rows("Inputs", inputs), { eyebrow: plural(record.inputs.length, "input"), className: "work-item-inputs" }) : "",
    findings ? card("Findings", rows("Findings", findings), { eyebrow: plural(record.findings.length, "finding"), className: "work-item-findings" }) : "",
    gaps ? card("Research gaps", rows("Research gaps", gaps), { eyebrow: plural(record.gaps.length, "gap"), className: "work-item-gaps" }) : ""
  ].join("");
}

// An item's shaping, as its page shows it while it is emerging or has a shaping record: its readiness, its cited artifacts, its questions,
// and what it was shaped from; a decided item keeps its record as history, without a readiness card.
function workItemSection(data: any, ctx: any) {
  const item = data.workItem;
  if (!item) return "";
  if (item.problem) return card("Unreadable shaping record", `<p class="error">${escapeHtml(item.problem.message)}</p>`, { eyebrow: "Shaping" });
  const stage = item.stage;
  if (stage !== "emerging" && !item.record) return "";
  const decided = !["emerging", "ready"].includes(stage);
  const record = item.record ?? {};
  return `<div class="work-item">${decided ? "" : readinessCard(item, stage)}${citedCard(data, item, ctx)}${questionsCard(record)}${sourcesCards(record, ctx)}${item.record ? "" : emptyNote("Nobody has started shaping it yet.")}</div>`;
}

// One segment per leaf slice in its status's color, labeled with the done count and the other statuses that hold slices.
function sliceProgress(data: any) {
  const leaves = data.derived?.leaves ?? [];
  if (!leaves.length) return "";
  const statuses = leaves.map((slug: string) => statusOf(data, slug));
  const count = (value: any) => statuses.filter((entry: any) => entry === value).length;
  const parts = [`${count("done")} of ${leaves.length} done`, ...["design-review", "in-progress", "blocked", "deferred"].filter((value) => count(value)).map((value) => `${count(value)} ${value.replace(/-/g, " ")}`)];
  return `<prism-slice-bar class="initiative-progress" statuses="${escapeHtml(statuses.join(","))}" label="${escapeHtml(parts.join(" · "))}"></prism-slice-bar>`;
}

// Another initiative as a chip with the icon of how it relates to this one, named by its title.
function relatedChips(ids: any, data: any, ctx: any, icon: any) {
  return ids.map((id: string) => {
    const ref = `initiative:${id}`;
    const title = escapeHtml(data.relatedTitles?.[id] ?? id);
    return `<prism-chip interactive tone="accent" data-artifact="${escapeHtml(ref)}"><prism-icon slot="start" name="${icon}" size="xs"></prism-icon>${title}</prism-chip>`;
  }).join("");
}

function facts(data: any, ctx: any) {
  const item = data.roadmapItem;
  const rows = keyValues([
    ["Rationale", item?.rationale ? escapeHtml(item.rationale) : null],
    ["Needs", item?.requires.length ? `<span class="chip-row">${relatedChips(item.requires, data, ctx, "needs")}</span>` : null],
    ["Unblocks", item?.requiredBy.length ? `<span class="chip-row">${relatedChips(item.requiredBy, data, ctx, "unblocks")}</span>` : null],
    ["Requirements", item?.requirements.length ? `<span class="chip-row">${requirementGroups(item.requirements, ctx)}</span>` : null]
  ]);
  const open = ctx.state.factsOpen ?? true;
  return `<prism-disclosure class="initiative-facts" summary="Rationale, dependencies, and requirements"${open ? " open" : ""}>${rows}</prism-disclosure>`;
}

// The unstarted leaves that can be designed next, as one line beside the view switch.
function frontier(data: any, ctx: any) {
  const candidates = data.derived.designCandidates;
  if (!candidates.length) return "";
  const ready = candidates.filter((slug: string) => data.derived.dependenciesComplete.includes(slug));
  const waiting = candidates.filter((slug: string) => !ready.includes(slug));
  const links = (slugs: any) => slugs.map((slug: string) => {
    const ref = `slice:${data.id}/${slug}`;
    return `<a href="./review?artifact=${encodeURIComponent(ref)}" data-artifact="${escapeHtml(ref)}">${escapeHtml(data.record.slices[slug].title)}</a>`;
  }).join(", ");
  const lines = [
    ready.length ? `${plural(ready.length, "slice")} can be designed next: ${links(ready)}` : "",
    waiting.length ? `${plural(waiting.length, "slice")} can start once ${waiting.length === 1 ? "its" : "their"} prerequisites finish: ${links(waiting)}` : ""
  ].filter(Boolean);
  return `<p class="initiative-frontier"><span class="initiative-frontier-glyph">${status("not-started", { glyphOnly: true, attributes: ' aria-hidden="true"' })}</span><span>${lines.join(" · ")}</span></p>`;
}

let headSequence = 0;

const shipped = (data: any) => data.roadmapItem?.state === "shipped";

function tabsHtml(tab: string, slices: number, tabs: string[][] = TABS) {
  return `<prism-tabs class="initiative-tabs" label="Initiative" data-initiative-tabs>${tabs.map(([value, label, icon]) => {
    const count = value === "inbox"
      ? '<prism-badge slot="end" variant="count" tone="accent" solid data-work-inbox-count hidden></prism-badge>'
      : value === "slices" && slices ? `<prism-badge slot="end" variant="count">${slices}</prism-badge>`
      : value === "views" ? '<prism-badge slot="end" variant="count" data-initiative-views-count hidden></prism-badge>'
      : "";
    return `<prism-tab value="${value}"${value === tab ? " selected" : ""}><prism-icon slot="start" name="${icon}" size="sm"></prism-icon>${label}${count}</prism-tab>`;
  }).join("")}</prism-tabs>`;
}

// The Runs tab: the initiative's run totals, and where its sessions are.
function runsPane(data: any) {
  const totals = data.runTotals?.initiative ?? null;
  return `${totals ? runTotalsCardHtml(totals, "initiative") : emptyState("No runs yet", "No agent has run a slice of this initiative.")}<p class="muted initiative-runs-agents">Each run's sessions and their state are on the Agents page. ${AGENTS_LINK}</p>`;
}

// The Design and Views tabs draw the root slice's page panes; the root slice is read once per draw, and its views count fills the tab's badge.
function mountRootPanes(container: any, data: any, ctx: any) {
  const ref = `slice:${data.id}/${data.derived.root}`;
  let reading: any = null;
  const read = () => reading ??= (typeof ctx.fetchJson === "function" ? ctx.fetchJson(`./api/entity?ref=${encodeURIComponent(ref)}`) : Promise.reject(new Error("The root slice cannot be read here.")));
  const drawn = new Set<string>();
  const draw = async (value: string) => {
    if ((value !== "design" && value !== "views") || drawn.has(value)) return;
    drawn.add(value);
    const pane = container.querySelector(`[data-initiative-pane="${value}"]`);
    try {
      await renderSlice(pane, await read(), ctx, { embed: value });
    } catch (error: any) {
      drawn.delete(value);
      pane.innerHTML = `<p class="error">${escapeHtml(error?.message ?? String(error))}</p>`;
    }
  };
  read().then((entity: any) => {
    const count = viewCount(entity?.data?.views);
    const badge = container.querySelector("[data-initiative-views-count]");
    if (!badge || !count) return;
    badge.textContent = String(count);
    badge.hidden = false;
  }, () => {});
  return draw;
}

// The page head's controls: the run totals that open their table, Launch, which opens the run configuration, and the initiative's settings.
function headControls(data: any, ctx: any, ids: any) {
  const summary = runTotalsSummary(data.runTotals?.initiative ?? null);
  const totals = summary ? `<prism-button id="${ids.totals}" size="sm" variant="ghost" class="initiative-totals" tip="Run totals of this initiative"><prism-icon name="clock" size="xs"></prism-icon><span>${summary}</span><prism-icon name="chevron-down" size="xs"></prism-icon></prism-button>` : "";
  const lastRun = '<span class="initiative-last-run-slot" data-last-run-slot></span>';
  if (!ctx.actionApi) return `${lastRun}${totals}`;
  // A shipped initiative has nothing left to run, so it offers no Launch; its settings still open, to read.
  const launch = shipped(data) ? "" : `<prism-button id="${ids.launch}" size="sm" class="initiative-launch" data-launch-open data-focus-key="initiative-launch"><prism-icon name="play" size="xs"></prism-icon><span>Launch</span></prism-button>`;
  return `${lastRun}${totals}${launch}<prism-button size="sm" class="initiative-settings" data-initiative-settings-open data-focus-key="initiative-settings"><prism-icon name="settings" size="xs"></prism-icon><span>Settings</span></prism-button>`;
}

// The overlays the head's controls open: the run totals, the run configuration, which saves its choices as the initiative's settings and
// then launches the initiative's host, and the settings dialog, which applies its changes together.
// Without a head the page shows its run totals in place and keeps only the settings dialog, which the jump palette opens.
function overlays(data: any, ctx: any, ids: any, head: any) {
  const totals = head && data.runTotals?.initiative ? `<prism-popover class="initiative-totals-popover" for="${ids.totals}" heading="Run totals">${runTotalsCardHtml(data.runTotals.initiative, "initiative")}</prism-popover>` : "";
  if (!ctx.actionApi) return totals;
  const title = data.roadmapItem?.title ?? data.id;
  return `${totals}
    ${head && !shipped(data) ? `<prism-dialog class="initiative-launch-dialog" heading="Launch ${escapeHtml(title)}" size="lg" data-launch-dialog>
      <div class="initiative-latest-run" data-launch-latest hidden></div>
      <p class="initiative-settings-lead">These are this initiative's settings; change any of them before the run starts.</p>
      <prism-banner class="initiative-launch-note" tone="warning" data-launch-hold hidden><div data-launch-lines></div></prism-banner>
      <prism-banner class="initiative-launch-note" tone="danger" data-launch-error hidden><div data-launch-lines></div></prism-banner>
      <div data-launch-settings></div>
      <span slot="footer-note">Launching saves these choices as this initiative's settings.</span>
      <prism-button slot="footer" data-launch-cancel>Cancel</prism-button>
      <prism-button slot="footer" variant="primary" data-launch-confirm disabled><prism-icon name="play" size="xs"></prism-icon><span data-launch-label>Launch</span></prism-button>
    </prism-dialog>` : ""}
    <prism-dialog class="initiative-settings-dialog" heading="Settings of ${escapeHtml(title)}" size="lg" data-initiative-settings-dialog>
      <p class="initiative-settings-lead">${shipped(data) ? "How agents ran this initiative's slices. The initiative has shipped, so its settings can no longer change." : "How agents run this initiative's slices. Changes apply when you press Apply."}</p>
      <div data-initiative-settings></div>
      <prism-button slot="footer" data-settings-cancel>${shipped(data) ? "Close" : "Cancel"}</prism-button>
      ${shipped(data) ? "" : '<prism-button slot="footer" variant="primary" data-settings-apply disabled>Apply</prism-button>'}
    </prism-dialog>`;
}

// The states of a launched run that the page head names, since each needs the person or is under way; a finished or stopped run shows only in the run configuration.
const HEAD_RUN_TEXT: Readonly<Record<string, any>> = Object.freeze({ failed: "Last run failed", blocked: "Last run blocked", waiting: "Waiting for you", running: "Running" });

/** The newest session launched on this computer for the initiative, from api/launches, or null. */
export function latestLaunch(launches: any, initiative: string) {
  return (Array.isArray(launches) ? launches : []).filter((item) => item?.initiative === initiative)
    .sort((left, right) => (right.launchedAt ?? "").localeCompare(left.launchedAt ?? ""))[0] ?? null;
}

const AGENTS_LINK = '<a href="./review?artifact=agents" data-artifact="agents">Open in Agents</a>';

// How the initiative's latest launched run on this computer stands: a badge in the page head while it failed, is blocked, waits, or runs,
// and atop the run configuration its state, host, and reason with a link to the Agents page. It is read every few seconds
// while the page shows; the returned refresh reads it at once, as when the run configuration opens or has launched.
function mountLastRun(container: any, data: any, ctx: any, endRoot: any) {
  const slot = endRoot?.querySelector("[data-last-run-slot]");
  if (!slot || typeof fetch !== "function") return null;
  const dialog = container.querySelector("[data-launch-dialog]");
  const latest = dialog?.querySelector("[data-launch-latest]");
  let shown = "";
  const show = (launch: any) => {
    const key = launch ? JSON.stringify([launch.id, launch.state, launch.reason, launch.runs]) : "";
    if (key === shown) return;
    shown = key;
    const head = launch ? HEAD_RUN_TEXT[launch.state] : null;
    const [words, tone] = launch ? stateOf(launch) : ["", "neutral"];
    // A tab that can only read launches nothing, so its head leads straight to the Agents page.
    const readOnly = typeof ctx.canWrite === "function" && !ctx.canWrite();
    slot.innerHTML = !head ? ""
      : readOnly ? `<span class="initiative-last-run" data-initiative-last-run-state>${badge(head, tone)}</span>${AGENTS_LINK}`
      : `<prism-button size="sm" variant="ghost" class="initiative-last-run" data-initiative-last-run tip="${dialog ? "Show the latest run" : "Open Agents"}">${badge(head, tone)}</prism-button>`;
    bindLinks(slot, ctx);
    if (!latest) return;
    latest.hidden = !launch;
    latest.innerHTML = launch
      ? `<div class="initiative-latest-run-head"><span class="initiative-latest-run-title">Latest run · ${escapeHtml(launch.hostLabel ?? launch.host ?? "")}</span>${badge(words, tone)}</div>
        ${launch.reason ? `<p class="initiative-latest-run-reason">${escapeHtml(launch.reason)}</p>` : ""}
        ${AGENTS_LINK}`
      : "";
    bindLinks(latest, ctx);
  };
  slot.addEventListener("click", (event: any) => {
    if (!event.target.closest?.("[data-initiative-last-run]")) return;
    if (dialog) dialog.show?.();
    else ctx.openArtifact?.("agents");
  });
  const read = async () => {
    try {
      const response = await fetch("./api/launches", { cache: "no-store" });
      if (response.ok) show(latestLaunch((await response.json().catch(() => ({}))).launches, data.id));
    } catch {
      // A failed read keeps what the page shows until the next one.
    }
  };
  // One read at a time; a refresh asked for during a read waits for one more read after it, so it never answers with an older list.
  let reading: any = null;
  let queued = null;
  const refresh = () => {
    if (!reading) {
      reading = read().finally(() => { reading = null; });
      return reading;
    }
    queued ??= reading.then(() => {
      queued = null;
      return refresh();
    });
    return queued;
  };
  const poll = setInterval(() => {
    if (!slot.isConnected) return clearInterval(poll);
    if (!reading) void refresh();
  }, REFRESH_MS);
  void refresh();
  return refresh;
}

// The run configuration's sections, after the host: the settings of how the run works, and the models.
const LAUNCH_SECTIONS = Object.freeze([
  { heading: "How the run works", actions: ["initiative.autonomy", "initiative.commit", "initiative.push", "initiative.continuation", "initiative.review"] },
  { heading: "Models", actions: ["initiative.models"] }
]);

// Launch opens the run configuration: the latest run, the initiative's settings as the Settings dialog draws them, and a launch of the
// shown host. Launching applies every changed setting, each under its own confirmation, and then the launch, so the history records
// the settings first; a choice the host does not offer, a host this computer lacks, or a refused launch holds it and says why.
function mountLaunch(container: any, data: any, ctx: any, endRoot: any, refreshLatest: any) {
  const dialog = container.querySelector("[data-launch-dialog]");
  const confirm = dialog?.querySelector("[data-launch-confirm]");
  const confirmLabel = confirm?.querySelector("[data-launch-label]");
  if (!dialog || !confirm || !confirmLabel) return;
  // Each banner keeps its lines in its own child, which the banner places in its body.
  const hold = dialog.querySelector("[data-launch-hold]");
  const failure = dialog.querySelector("[data-launch-error]");
  const linesOf = new Map([hold, failure].map((banner) => [banner, banner.querySelector("[data-launch-lines]")]));
  let list: any = null;
  let sending = false;
  let refused: any = null;
  const lines = (banner: any, texts: any) => {
    const html = texts.map((text: any) => `<div>${escapeHtml(text)}</div>`).join("");
    const box = linesOf.get(banner);
    if (box.dataset.shown !== html) {
      box.dataset.shown = html;
      box.innerHTML = html;
    }
    banner.hidden = !texts.length;
  };
  // What holds the launch: the launch's own reason unless choosing a host that can run clears it, why the shown host cannot run, and
  // each choice not offered. The choice of host shows under each host why it cannot run, from the listing or the host's report, so
  // the banners show only the reasons it does not.
  const sync = () => {
    if (!list) return;
    const hostAction = list.action("initiative.host");
    const launch = list.action("launch.run");
    const options = hostAction?.fields?.[0]?.options ?? [];
    const shown = list.input("initiative.host")?.value ?? null;
    const option = options.find((item: any) => item.value === shown) ?? null;
    const text = option ? `Launch with ${option.label ?? option.value}` : "Launch";
    if (confirmLabel.textContent !== text) confirmLabel.textContent = text;
    const hostReason = (host: any) => options.find((item: any) => item.value === host)?.reason ?? list.reportReason(host);
    const shownReason = option ? hostReason(shown) : null;
    let blocked = Boolean(shownReason);
    const reasons = [];
    if (launch && !launch.available) {
      const storedReason = hostAction ? hostReason(hostAction.value) : null;
      const cleared = storedReason !== null && launch.reason === storedReason && option && !shownReason && shown !== hostAction.value;
      if (!cleared) {
        blocked = true;
        if (launch.reason !== shownReason) reasons.push(launch.reason ?? "");
      }
    }
    const held = list.held();
    reasons.push(...held.reasons.map((item: any) => `${item.label}: ${item.reason}`));
    const holding = reasons.filter(Boolean);
    lines(hold, holding);
    lines(failure, refused && refused !== shownReason && !holding.includes(refused) ? [refused] : []);
    confirm.toggleAttribute("disabled", sending || !launch || !list.writable() || blocked || reasons.length > 0 || held.reading);
  };
  list = createActionList({ root: dialog.querySelector("[data-launch-settings]"), targets: [`initiative:${data.id}`], api: ctx.actionApi, drafts: (ctx.state.launchDrafts ??= {}), renderMarkdown: ctx.renderMarkdown ?? null, batch: true, groups: ["Initiative settings"], sections: LAUNCH_SECTIONS, emptyText: "This initiative has no settings to change.", onRender: () => sync() });
  sync();
  endRoot?.querySelector("[data-launch-open]")?.addEventListener("click", () => dialog.show?.());
  // Opening reads the latest run and the listing again, so the dialog shows the hosts and the run as they are now.
  const observer = new MutationObserver(() => {
    if (!dialog.hasAttribute("open")) return;
    void refreshLatest?.();
    void list.refresh();
  });
  observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  dialog.querySelector("[data-launch-cancel]").addEventListener("click", () => dialog.close?.());
  // Cancel, Escape, and the close button discard the dialog's changes; a picker's popover that closes inside it sends its own prism-close, which keeps them.
  dialog.addEventListener("prism-close", (event: any) => {
    if (event.target !== dialog) return;
    refused = null;
    list.discard();
    sync();
  });
  confirm.addEventListener("click", async () => {
    if (confirm.hasAttribute("disabled") || sending) return;
    sending = true;
    refused = null;
    sync();
    let launched = false;
    try {
      if (await list.applyAll()) {
        const result = await list.follow("launch.run");
        launched = result.ok;
        refused = result.ok ? null : result.message;
      }
    } finally {
      sending = false;
    }
    if (launched) {
      await refreshLatest?.();
      dialog.close?.();
    }
    sync();
  });
  dialog.addEventListener("click", (event: any) => {
    if (event.target.closest?.("prism-chip[data-artifact], a[data-artifact]")) dialog.close?.();
  });
}

function mountOverlays(container: any, data: any, ctx: any, endRoot: any) {
  if (!ctx.actionApi || typeof document === "undefined") return;
  const target = `initiative:${data.id}`;
  const drafts = (ctx.state.actionDrafts ??= {});
  const dialog = container.querySelector("[data-initiative-settings-dialog]");
  const apply = dialog?.querySelector("[data-settings-apply]");
  const readOnly = shipped(data);
  if (!dialog || (!apply && !readOnly)) return;
  let list: any = null;
  const showCount = () => {
    if (!list || !apply) return;
    const changes = list.changes();
    apply.textContent = changes ? `Apply ${plural(changes, "change")}` : "Apply";
    apply.toggleAttribute("disabled", !changes);
  };
  list = createActionList({ root: dialog.querySelector("[data-initiative-settings]"), targets: [target], api: ctx.actionApi, drafts, groups: ["Initiative settings"], renderMarkdown: ctx.renderMarkdown ?? null, palette: true, batch: true, readOnly, notice: !readOnly, emptyText: "This initiative has no settings to change.", onRender: () => showCount() });
  showCount();
  // A setting chosen from the jump palette opens the dialog at that setting.
  const focusAction = list.focusAction.bind(list);
  list.focusAction = (id: string, chosen: any) => {
    if (!dialog.hasAttribute("open")) dialog.show?.();
    return focusAction(id, chosen);
  };
  endRoot?.querySelector("[data-initiative-settings-open]")?.addEventListener("click", () => dialog.show?.());
  // Cancel, Escape, and the close button all leave the settings as they were, so a reopened dialog never holds changes nobody applied;
  // a picker's popover that closes inside the dialog sends its own prism-close, which keeps them.
  dialog.querySelector("[data-settings-cancel]").addEventListener("click", () => dialog.close?.());
  dialog.addEventListener("prism-close", (event: any) => {
    if (event.target !== dialog) return;
    list.discard();
    showCount();
  });
  apply?.addEventListener("click", async () => {
    apply.toggleAttribute("disabled", true);
    if (await list.applyAll()) dialog.close?.();
    showCount();
  });
  // A link in the dialog opens its page, so the dialog closes first.
  dialog.addEventListener("click", (event: any) => {
    if (event.target.closest?.("prism-chip[data-artifact], a[data-artifact]")) dialog.close?.();
  });
}

export async function render(container: any, entity: any, ctx: any) {
  const data = entity.data;
  const item = data.roadmapItem;
  // The view is the person's preference, so every initiative opens in the view they last chose.
  const mode = preference("initiative.view");
  const ids = { totals: `initiative-totals-${++headSequence}`, launch: `initiative-launch-${headSequence}` };
  const eyebrow = ["Initiative", item?.band ?? null, data.bandRank ? `#${data.bandRank}` : null].filter(Boolean).join(" · ");
  // The state stands in the eyebrow's row, and the intent and the superseded note below the title; without a page head all of them lead the page.
  const head = hasPageHead(container);
  const endRoot = setPageHead(container, { eyebrow, status: head ? stateBadge(item?.state ?? "unlisted") : "", end: headControls(data, ctx, ids) }, ctx);
  const lines = headLines(data, !head);
  const lead = setPageSub(container, lines, ctx) ? "" : lines;
  // Without a page head the run totals show in the page itself; a readable initiative shows them on its Runs tab instead.
  const totalsInPage = !endRoot && data.runTotals ? runTotalsHtml(data.runTotals.initiative, "initiative") : "";
  const top = `${lead}${shippedHistoryHtml(data.shippedHistory)}${item?.readyToShip && item.state !== "shipped" ? `<p class="chip-row">${badge("ready to ship", "success")}</p>` : ""}`;
  const finish = () => {
    container.querySelector(".initiative-facts")?.addEventListener("toggle", (event: any) => { ctx.state.factsOpen = Boolean(event.detail?.open); });
    mountOverlays(container, data, ctx, endRoot);
    const refreshLatest = mountLastRun(container, data, ctx, endRoot);
    if (ctx.actionApi && typeof document !== "undefined") mountLaunch(container, data, ctx, endRoot, refreshLatest);
    applyWidths(container);
    bindLinks(container, ctx);
  };
  const shaping = workItemSection(data, ctx);
  const mountInbox = (getCurrentTab: () => string) => mountWorkInbox({
    pane: container.querySelector('[data-initiative-pane="inbox"]'),
    badge: container.querySelector("[data-work-inbox-count]"),
    initiative: data.id,
    slice: null,
    hasChildren: Boolean(data.exists && data.valid && Object.keys(data.record?.slices ?? {}).length > 1),
    shipped: shipped(data),
    ctx,
    isActive: () => getCurrentTab() === "inbox"
  });
  if (!data.exists) {
    const state = item?.state ?? "envisioned";
    const noSlices = ["killed", "merged", "split"].includes(state) ? "" : card("No slices yet", state === "emerging"
      ? `<p>No initiative record exists yet.</p><p class="muted">Design starts once a person confirms that it is ready.</p>`
      : `<p>No initiative record exists yet.</p><p class="muted">Orchestration creates it when the initiative starts.</p>`, { eyebrow: state === "emerging" ? "Emerging" : "Envisioned" });
    const tab = PRE_TABS.some(([value]) => value === ctx.state.initiativeTab) ? ctx.state.initiativeTab : "overview";
    const panes: Record<string, string> = {
      inbox: '<prism-spinner label="Loading the inbox"></prism-spinner>',
      overview: `${shaping}${facts(data, ctx)}${totalsInPage}${noSlices}`
    };
    container.innerHTML = `${top}${tabsHtml(tab, 0, PRE_TABS)}${PRE_TABS.map(([value, label]) => `<div class="initiative-tab-pane" role="tabpanel" aria-label="${label}" data-initiative-pane="${value}"${value === tab ? "" : " hidden"}>${panes[value]}</div>`).join("")}${overlays(data, ctx, ids, Boolean(endRoot))}`;
    let currentTab = tab;
    const inbox = mountInbox(() => currentTab);
    container.querySelector("[data-initiative-tabs]")?.addEventListener("prism-select", (event: any) => {
      const value = event.detail?.value;
      if (event.target !== event.currentTarget || !PRE_TABS.some(([known]) => known === value)) return;
      currentTab = value;
      ctx.state.initiativeTab = value;
      for (const pane of container.querySelectorAll("[data-initiative-pane]")) pane.hidden = pane.dataset.initiativePane !== value;
      if (value === "inbox") inbox.show();
    });
    finish();
    return;
  }
  if (!data.valid) {
    // An unreadable record that the roadmap does not list is no action target, so its page has no settings to show.
    const tab = PRE_TABS.some(([value]) => value === ctx.state.initiativeTab) ? ctx.state.initiativeTab : "overview";
    const panes: Record<string, string> = {
      inbox: '<prism-spinner label="Loading the inbox"></prism-spinner>',
      overview: `${shaping}${facts(data, ctx)}${totalsInPage}${card("Invalid initiative record", `<ul class="diagnostic-list">${data.errors.map((error: any) => `<li class="is-blocking">${escapeHtml(error)}</li>`).join("")}</ul>`, { eyebrow: "Initiative record" })}`
    };
    container.innerHTML = `${top}${tabsHtml(tab, 0, PRE_TABS)}${PRE_TABS.map(([value, label]) => `<div class="initiative-tab-pane" role="tabpanel" aria-label="${label}" data-initiative-pane="${value}"${value === tab ? "" : " hidden"}>${panes[value]}</div>`).join("")}${item ? overlays(data, ctx, ids, Boolean(endRoot)) : ""}`;
    let currentTab = tab;
    const inbox = mountInbox(() => currentTab);
    container.querySelector("[data-initiative-tabs]")?.addEventListener("prism-select", (event: any) => {
      const value = event.detail?.value;
      if (event.target !== event.currentTarget || !PRE_TABS.some(([known]) => known === value)) return;
      currentTab = value;
      ctx.state.initiativeTab = value;
      for (const pane of container.querySelectorAll("[data-initiative-pane]")) pane.hidden = pane.dataset.initiativePane !== value;
      if (value === "inbox") inbox.show();
    });
    finish();
    return;
  }
  const counts = data.derived.counts;
  const summary = `${plural(data.derived.leaves.length, "leaf slice")} · ${counts.done} done · ${counts["in-progress"]} in progress · ${counts.blocked} blocked`;
  const toolbar = `<div class="initiative-toolbar"><prism-segmented label="View" value="${escapeHtml(mode)}" data-initiative-mode>${MODES.map(([value, label]) => `<span value="${value}">${label}</span>`).join("")}</prism-segmented>${frontier(data, ctx)}</div>`;
  const tab = TABS.some(([value]) => value === ctx.state.initiativeTab) ? ctx.state.initiativeTab : "slices";
  const panes: Record<string, string> = {
    inbox: '<prism-spinner label="Loading the inbox"></prism-spinner>',
    slices: `${toolbar}<div data-initiative-body></div>`,
    design: '<prism-spinner label="Loading the design"></prism-spinner>',
    views: '<prism-spinner label="Loading the views"></prism-spinner>',
    runs: runsPane(data)
  };
  container.innerHTML = `${top}${shaping}${sliceProgress(data)}${facts(data, ctx)}${tabsHtml(tab, data.derived.leaves.length)}${TABS.map(([value, label]) => `<div class="initiative-tab-pane" role="tabpanel" aria-label="${label}" data-initiative-pane="${value}"${value === tab ? "" : " hidden"}>${panes[value]}</div>`).join("")}${overlays(data, ctx, ids, Boolean(endRoot))}`;
  let currentTab = tab;
  const inbox = mountInbox(() => currentTab);
  const drawRoot = mountRootPanes(container, data, ctx);
  container.querySelector("[data-initiative-tabs]")?.addEventListener("prism-select", (event: any) => {
    const value = event.detail?.value;
    if (event.target !== event.currentTarget || !TABS.some(([known]) => known === value)) return;
    currentTab = value;
    ctx.state.initiativeTab = value;
    for (const pane of container.querySelectorAll("[data-initiative-pane]")) pane.hidden = pane.dataset.initiativePane !== value;
    if (value === "inbox") inbox.show();
    void drawRoot(value);
  });
  const body = container.querySelector("[data-initiative-body]");
  if (mode === "graph") await graph(body, data, ctx);
  else if (mode === "list") body.innerHTML = card("Slice tree", `<ul class="slice-outline root">${tree(data, data.derived.root, 0, ctx)}</ul>`, { eyebrow: summary });
  else body.innerHTML = board(data, ctx);
  container.querySelector("[data-initiative-mode]")?.addEventListener("change", (event: any) => {
    if (!MODES.some(([value]) => value === event.detail?.value)) return;
    void setPreference("initiative.view", event.detail.value).catch(() => {});
    ctx.rerender();
  });
  finish();
  await drawRoot(tab);
}
