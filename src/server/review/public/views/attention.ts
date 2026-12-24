import { artifactChip, artifactLink, badge, bindLinks, chip, emptyState, escapeHtml, keyValues, messageHtml, pageSub, plural, setPageSub, stat } from "./util.js";
import { recordKind, recordLabel } from "./entities.js";
import { claimAttributes } from "./claims.js";
import { isExpired } from "./claim-index.js";
import { currentPhase } from "./slice.js";
import { agoText, sinceText, timeLeft } from "../kit/claim-time.js";
import { findingsList, formatBadge } from "./format-marks.js";
import { askingSheet, failedSheet, groupFile, groupTitle, rerunRun, whereChip } from "./migration-groups.js";
import { createActionList } from "./actions.js";
import { preference, setPreference } from "../kit/preferences.js";

export const ATTENTION_GROUPINGS = Object.freeze([
  { value: "actionability", label: "Actionability", detail: "Answers, blockers, then FYI" },
  { value: "work", label: "Work", detail: "By initiative" },
  { value: "kind", label: "Kind", detail: "By item type" },
  { value: "person", label: "Person", detail: "By who it is addressed to" },
  { value: "none", label: "Newest first", detail: "Flat chronological list" }
]);

const GROUPING_VALUES = new Set(ATTENTION_GROUPINGS.map((entry) => entry.value));

function readGroupBy(): string {
  try {
    const value = preference("attention.groupBy");
    return GROUPING_VALUES.has(value) ? value : "actionability";
  } catch {
    return "actionability";
  }
}

function readAudience(): "mine" | "everyone" {
  try {
    const value = preference("attention.audience");
    return value === "everyone" ? "everyone" : "mine";
  } catch {
    return "mine";
  }
}

const GATE_LABELS: Record<string, any> = {
  "visual-review": "Visual review",
  correctness: "Correctness confirmation",
  decision: "Decision",
  assistance: "Action needed",
  approval: "Approval"
};

// The kind of a question as one glyph, on its row's tile and in its chip, and the tone of its row; each kind has a glyph of its own.
const KIND_LOOK: Record<string, any> = {
  "visual-review": { icon: "eye", tone: "accent" },
  correctness: { icon: "check-circle", tone: "accent" },
  decision: { icon: "question", tone: "info" },
  assistance: { icon: "hand", tone: "warning" },
  approval: { icon: "stamp", tone: "accent" }
};

// A time in words that keeps itself current: 5 min ago, or for a row's narrow column 5 min or now, or 30 min left.
function liveTime(time: any, { format = "ago", className = "", slot = "" }: any = {}) {
  if (!time) return "";
  return `<prism-time${className ? ` class="${className}"` : ""}${slot ? ` slot="${slot}"` : ""}${format === "ago" ? "" : ` format="${format}"`} datetime="${escapeHtml(time)}"></prism-time>`;
}

const shortTime = (time: any) => liveTime(time, { format: "short" });

// A question an agent asked at a block of a store artifact is the target note-gate:<scope>:<location>#<id> of the review app's actions.
const isQuestion = (item: any) => typeof item.target === "string" && item.target.startsWith("note-gate:");

function location(item: any, ctx: any) {
  if ((item.kind === "approval" || isQuestion(item)) && item.artifact) return artifactChip(item.artifact.path, ctx, item.artifact.path.split("/").pop());
  const parts = [];
  if (item.initiative) parts.push(artifactChip(`initiative:${item.initiative.id}`, ctx, item.initiative.title));
  if (item.slice) parts.push(artifactChip(`slice:${item.initiative.id}/${item.slice.slug}`, ctx, item.slice.title));
  return parts.join('<span class="crumb-separator" aria-hidden="true">›</span>');
}

const REVIEW_KINDS = new Set(["visual-review", "correctness", "approval"]);

// An assistance gate has one answer, so its Send button gives it instead of a separate choice.
function choices(item: any) {
  if (REVIEW_KINDS.has(item.kind)) return [["approve", "Approve"], ["request-changes", "Request changes"]];
  if (item.kind === "assistance") return [];
  return (item.options ?? []).map((option: any) => [option.id, option.label]);
}

function choiceLabel(item: any, choice: any) {
  if (item.kind === "assistance" && choice === "done") return "Done";
  return choices(item).find(([id]: any) => id === choice)?.[1] ?? (choice ? choice : "Free answer");
}

const NO_RESULT_PLACEHOLDER = "Answer the run's question, or say what it should do next";

// The words of a gate's answer for the person's draft: the note's label and placeholder and the submit label; the form shows no hint of what is missing.
// Whether the answer can be sent comes from the gate.answer listing, which the shared action renderer applies; ready here says the same for the words.
// Nothing is guessed from the note: a review gate needs an explicit choice, and the note is kept whatever the person picks.
export function answerState(item: any, draft: any = {}) {
  const options = choices(item);
  const choice = item.kind === "assistance" ? "done" : options.some(([id]: any) => id === draft.choice) ? draft.choice : null;
  const hasNote = typeof draft.note === "string" && draft.note.trim() !== "";
  const optional = { noteRequired: false, noteLabel: "Note", notePlaceholder: "Anything the agent should know" };
  if (REVIEW_KINDS.has(item.kind)) {
    if (choice === "request-changes") {
      return { choice, ready: hasNote, noteRequired: true, noteLabel: "What should change", notePlaceholder: "Describe what to change; the agent revises from this note", submitLabel: "Request changes" };
    }
    if (choice === "approve") return { choice, ready: true, ...optional, submitLabel: "Approve" };
    return { choice, ready: false, ...optional, notePlaceholder: "Anything the agent should know; required if you request changes", submitLabel: "Send answer" };
  }
  if (item.kind === "assistance" && item.launch) return { choice, ready: true, ...optional, noteLabel: "Your answer", notePlaceholder: NO_RESULT_PLACEHOLDER, submitLabel: "Answer and resume" };
  if (item.kind === "assistance") return { choice, ready: true, ...optional, submitLabel: "Mark as done" };
  if (options.length) {
    return { choice, ready: Boolean(choice) || hasNote, ...optional, notePlaceholder: "Add a note, or answer in your own words without picking an option", submitLabel: "Send answer" };
  }
  return { choice, ready: hasNote, noteRequired: true, noteLabel: "Your answer", notePlaceholder: "Answer in your own words", submitLabel: "Send answer" };
}

// The note's label carries whether it is needed, as "Note for the agent · optional" does.
function noteLabel(state: any) {
  const label = state.noteLabel === "Note" ? "Note for the agent" : state.noteLabel;
  return `${label} · ${state.noteRequired ? "required" : "optional"}`;
}

function when(time: any, className = "attention-time") {
  return liveTime(time, { className });
}

function liveHolder(item: any) {
  const claim = item.claim;
  return claim && typeof claim.label === "string" && !isExpired(claim) ? claim : null;
}

const PHASES = [["requirements", "Requirements"], ["design", "Design"], ["frozen", "Frozen"], ["build", "Build"], ["review", "Review"], ["shipped", "Shipped"]];
const PHASE_GATES: Record<string, any> = { requirements: "Requirements gate", design: "Design gate", frozen: "Design gate · tests frozen", build: "Build gate", review: "Review gate", shipped: "Ship gate" };

// The phase the gate's slice is in, from the phase facts the review model gives the gate, or null without them.
function gatePhase(item: any) {
  const facts = item.phase;
  if (!facts?.status) return null;
  return currentPhase({ status: facts.status, design: facts.designed ? { review: facts.review } : null });
}

function kindChip(item: any) {
  const look = KIND_LOOK[item.kind];
  return chip(`${look ? `<prism-icon name="${look.icon}" size="xs"></prism-icon> ` : ""}${escapeHtml(GATE_LABELS[item.kind] ?? item.kind)}`);
}

// Only a review question moves its slice to the next phase, so only its card names the phase gate and shows the lifecycle;
// a decision or an action needed while a slice is in design is not a design gate. The tag alone says it; the slice's page shows the whole lifecycle.
const PHASE_KINDS = new Set(["visual-review", "correctness"]);

// The head holds what the question is and where it belongs: its kind, its time, the question, and the work it serves as links,
// so the situation the agent wrote follows it at once; who asked opens the answer beside it.
function gateHead(item: any, ctx: any, time: any) {
  const phase = PHASE_KINDS.has(item.kind) ? gatePhase(item) : null;
  const tag = phase !== null && phase < PHASES.length ? `<prism-phase variant="tag" phase="${PHASES[phase][0]}">${escapeHtml(PHASE_GATES[PHASES[phase][0]])}</prism-phase>` : "";
  return `<div class="gate-chips">${kindChip(item)}${tag}${when(time, "attention-time gate-time")}</div>
    <h3 class="gate-question">${escapeHtml(item.question)}</h3>
    ${item.kind === "approval" || isQuestion(item) ? servedWork(item, ctx) : gateWork(item, ctx)}`;
}

// The work a question belongs to, as a row under the question: the slice with its initiative below it, or the initiative alone.
// Outside a review gate, whose tag already names the phase, the row shows the slice's phase, kept on a phone by stacking it under the text.
function workRow(initiative: string, slice: string | null, phase: number | null, extra = "") {
  const tag = phase !== null && phase < PHASES.length ? `<prism-phase slot="kind" phase="${PHASES[phase][0]}">${escapeHtml(PHASES[phase][1])}</prism-phase>` : "";
  const row = slice
    ? `<prism-row wrap${tag ? " stack" : ""} icon="layers" tone="accent">${slice}<span slot="description">Slice of ${initiative}</span>${tag}</prism-row>`
    : `<prism-row wrap icon="roadmap" tone="neutral">${initiative}<span slot="description">Initiative</span></prism-row>`;
  return `<div class="prism-rows gate-work${extra}" role="list" aria-label="Work">${row}</div>`;
}

function gateWork(item: any, ctx: any) {
  if (!item.initiative) return "";
  const initiative = artifactLink(`initiative:${item.initiative.id}`, ctx, item.initiative.title);
  const slice = item.slice ? artifactLink(`slice:${item.initiative.id}/${item.slice.slug}`, ctx, item.slice.title) : null;
  return workRow(initiative, slice, item.slice && !PHASE_KINDS.has(item.kind) ? gatePhase(item) : null);
}

// The state of the session that asked, as an icon beside its name: the icon's name is the state in words, and its tooltip says what the state means for the answer.
const ASKER_STATES: Record<string, { label: string; icon: string; tone: string; tip: (asker: any) => string }> = {
  waiting: { label: "Waits for your answer", icon: "check-circle", tone: "success", tip: () => "Waits for your answer. This session is waiting on this question and picks up your answer within a minute or so." },
  open: { label: "Open, not waiting", icon: "info", tone: "info", tip: () => "Open, not waiting. This session is open but no longer waits on this question, so it reads your answer only with the next message it gets in its own conversation." },
  "not-running": { label: "Not running", icon: "clock", tone: "neutral", tip: () => "Not running. The session that asked has stopped. It reads your answer the next time it runs, or you can continue the work from here once you have answered." },
  unknown: {
    label: "Prism can't see this session",
    icon: "warning",
    tone: "warning",
    tip: (asker: any) => asker.known && asker.cloud
      ? "Prism can't see this session. It runs in the cloud, so this computer can't tell whether it is still open or waiting. If it is waiting, it picks up your answer within a minute or so. If it was closed, it gets your answer the next time it runs, or when you send it any message in its own conversation. To be sure, open the session and say “go”."
      : `Prism can't see this session. ${asker.reason ?? "This computer can't tell whether it is still open or waiting."} If it is waiting, it picks up your answer within a minute or so. If not, it gets your answer the next time it runs, or when you send it any message in its own conversation.`
  }
};

const TAKEN_TIP = "A session already took your answer.";

const askerName = (asker: any) => asker.known ? `${asker.harness ?? "An unnamed harness"} on ${asker.machine ?? "an unnamed machine"}` : "An unknown session";

// A cloud asker whose record names no Claude account, as an older Prism asked: Prism knows the session but not whose it is, so its unknown state says so.
const UNVERIFIED_OWNER = {
  label: "Owner not verified",
  tip: "Prism knows this cloud session but not which Claude account started it, because an older Prism asked this question. Your answer tries to wake it from this computer. If another account owns it, Claude Code refuses and the card says so. You can always open it from the link."
};

// An unanswered question whose asker no wait holds and no open session can read can be withdrawn; the shared action renderer draws its
// gate.withdraw listing into this place once the page is drawn, and the server's listing stays the backstop.
function gateWithdraw(item: any) {
  if (item.answer || item.unavailable || !item.asker || item.asker.state === "waiting" || item.asker.state === "open") return "";
  return `<div class="gate-withdraw" data-gate="${escapeHtml(item.id)}" data-withdraw-target="${escapeHtml(answerTarget(item))}"></div>`;
}

// The latest wake this computer sent to the cloud session that asked: when it was sent, or why Claude Code did not deliver it,
// with its words beside the icon, so a long reason wraps under its own first line.
function wakeLine(wake: any) {
  if (wake.delivered) return `<p class="gate-asker-note" data-wake="delivered"><prism-icon name="check-circle" size="xs" tone="ok"></prism-icon><span>Wake sent ${liveTime(wake.at)}</span></p>`;
  return `<p class="gate-asker-note" data-wake="not-delivered"><prism-icon name="warning" size="xs" tone="danger"></prism-icon><span>${escapeHtml(`Wake not delivered: ${wake.reason ?? "Claude Code gave no reason."}`)}</span></p>`;
}

// What continued the work with the answer, as the gate's shared continuation record says: what continued it, when, and on which computer,
// why it did not continue, which computer continues it, or what it waits for; it stands in place of the latest wake.
const CONTINUED: Record<string, string> = { wake: "Woke the cloud session that asked", resume: "Resumed the session that asked", "new-session": "Started a new orchestration session" };
const CONTINUATION_LOOK: Record<string, { icon: string; tone: string }> = {
  delivered: { icon: "check-circle", tone: "ok" },
  started: { icon: "check-circle", tone: "ok" },
  failed: { icon: "warning", tone: "danger" },
  claimed: { icon: "clock", tone: "neutral" },
  pending: { icon: "clock", tone: "neutral" },
  none: { icon: "info", tone: "neutral" }
};

function continuationLine(continuation: any) {
  const look = CONTINUATION_LOOK[continuation.state];
  if (!look) return "";
  const machine = continuation.machine ?? "another computer";
  const words = continuation.state === "delivered" || continuation.state === "started"
    ? `Continued ${liveTime(continuation.at)}: ${escapeHtml(`${CONTINUED[continuation.kind] ?? "Continued the work"} on ${machine}`)}`
    : escapeHtml(continuation.state === "failed" ? `The work did not continue: ${continuation.reason ?? "Prism gave no reason."}`
      : continuation.state === "claimed" ? `${machine} is continuing the work.`
      : continuation.state === "pending" ? continuation.reason ?? `Waiting for ${machine} to continue the work.`
      : `Nothing continues the work: ${continuation.reason ?? "no way to continue applies."}`);
  return `<p class="gate-asker-note gate-continuation" data-continuation="${escapeHtml(continuation.state)}"><prism-icon name="${look.icon}" size="xs" tone="${look.tone}"></prism-icon><span>${words}</span></p>`;
}

// Who asked the question, where, and whether that session waits, is open, is not running, or is in a state Prism cannot tell, with how to reach an open one,
// at the top of the answer, since the asker is who receives it.
// A known asker's name is a quiet button that opens its details: the harness, the computer, the checkout, and when it asked,
// and for a cloud session a link that opens it.
let askerSequence = 0;

function askerDetails(asker: any, id: string) {
  const checkout = `${asker.checkout ?? "an unnamed checkout"}${asker.cloud ? " · cloud session" : ""}`;
  const facts = [["Harness", escapeHtml(asker.harness ?? "An unnamed harness")], ["Computer", escapeHtml(asker.machine ?? "an unnamed machine")], ["Checkout", escapeHtml(checkout)], ["Asked", liveTime(asker.askedAt)]];
  if (asker.startedBy?.name || asker.startedBy?.email) {
    const starter = asker.startedBy.name && asker.startedBy.email
      ? `${asker.startedBy.name} (${asker.startedBy.email})`
      : asker.startedBy.name || asker.startedBy.email;
    facts.push(["Started by", escapeHtml(starter)]);
  }
  const link = asker.session?.url ? `<p class="gate-asker-session"><prism-chip tone="accent" href="${escapeHtml(asker.session.url)}" target="_blank"><prism-icon slot="start" name="external"></prism-icon>Open session</prism-chip></p>` : "";
  return `<prism-popover class="gate-asker-popover" for="${id}" heading="${escapeHtml(askerName(asker))}"><prism-facts>${facts.map(([term, value]) => `<dt>${term}</dt><dd>${value}</dd>`).join("")}</prism-facts>${link}</prism-popover>`;
}

// Who a gate is addressed to: a reassignable picker when writable and unanswered, or plain text when read-only or answered.
function gateAddressed(item: any, ctx: any = null, people: any[] = []) {
  const addressed = item?.addressed;
  if (!addressed) return "";
  const label = addressed.kind === "anyone" ? "Anyone" : (addressed.label || addressed.name || "Anyone");
  const canEdit = Boolean(ctx?.actionApi) && !item.answer && !item.unavailable;
  const currentValue = addressed.kind === "anyone" ? "anyone" : (addressed.email ? `${addressed.name} <${addressed.email}>` : addressed.name || label);
  if (!canEdit) {
    return `<section class="attention-addressed" aria-label="For"><p class="label-caps">For</p><p class="attention-addressed-value">${escapeHtml(label)}</p></section>`;
  }
  const options = new Map<string, { value: string; display: string; detail: string }>();
  options.set("anyone", { value: "anyone", display: "Anyone", detail: "Anyone on the team can answer" });
  for (const person of people ?? []) {
    const value = person.email ? `${person.name} <${person.email}>` : person.name;
    const display = person.isMe ? `${person.name} (you)` : person.name;
    options.set(value.toLowerCase(), { value, display, detail: person.email || (person.isMe ? "Your questions" : "Teammate") });
  }
  if (!options.has(currentValue.toLowerCase())) {
    options.set(currentValue.toLowerCase(), { value: currentValue, display: label, detail: addressed.email || "Selected recipient" });
  }
  const items = [...options.values()].map((opt) => `<prism-menu-item type="radio" value="${escapeHtml(opt.value)}" data-display="${escapeHtml(opt.display)}"${opt.value.toLowerCase() === currentValue.toLowerCase() ? " checked" : ""}>${escapeHtml(opt.display)}<span slot="detail">${escapeHtml(opt.detail)}</span></prism-menu-item>`).join("");
  return `<section class="attention-addressed" aria-label="For">
    <prism-menu-picker label="For" heading="Address this question to" value="${escapeHtml(currentValue)}" data-gate-address="${escapeHtml(answerTarget(item))}">
      <prism-icon slot="icon" name="user" size="xs"></prism-icon>
      <prism-menu-group label="Recipient">${items}</prism-menu-group>
    </prism-menu-picker>
  </section>`;
}

function gateAsker(item: any) {
  const asker = item.asker;
  if (!asker) return "";
  const where = asker.known ? `${asker.checkout ?? "an unnamed checkout"}${asker.cloud ? " · cloud session" : ""}` : "";
  const look = ASKER_STATES[asker.state] ?? ASKER_STATES.unknown;
  const unverified = look === ASKER_STATES.unknown && asker.cloud && asker.accountKnown === false;
  const label = unverified ? UNVERIFIED_OWNER.label : look.label;
  // On a taken card the state's tooltip says only that a session already took the answer, never how the asker would read it later.
  const tip = item.taken ? `${label}. ${TAKEN_TIP}` : unverified ? UNVERIFIED_OWNER.tip : look.tip(asker);
  const state = `<prism-icon class="gate-asker-state" name="${look.icon}" tone="${look.tone}" size="sm" label="${escapeHtml(label)}" tip="${escapeHtml(tip)}" tabindex="0"></prism-icon>`;
  const wake = item.continuation ? continuationLine(item.continuation) : asker.wake ? wakeLine(asker.wake) : "";
  const name = escapeHtml(askerName(asker));
  const avatar = (extra = "") => `<prism-avatar kind="agent" size="sm" name="${name}"${asker.state === "waiting" ? " live" : ""}${extra}></prism-avatar>`;
  const id = `gate-asker-${++askerSequence}`;
  const line = asker.known
    ? `<div class="gate-asker-text"><p class="gate-asker-who"><prism-button id="${id}" variant="ghost" size="sm" shrink>${avatar(' aria-hidden="true"')}<strong class="gate-asker-name">${name}</strong><prism-icon name="chevron-down" size="xs"></prism-icon></prism-button>${state}</p>${where ? `<p class="gate-asker-where">${escapeHtml(where)}</p>` : ""}</div>`
    : `${avatar()}<div class="gate-asker-text"><p class="gate-asker-who"><strong>${name}</strong>${state}</p></div>`;
  // The details popover follows the section rather than sitting in it, since a kit popover carries its own hidden Close button,
  // and the Asked by line holds only the asker's button; the popover opens in the top layer, so where it sits does not move it.
  return `<section class="gate-asker" aria-label="Asked by">
    <p class="label-caps">Asked by</p>
    <div class="gate-asker-line">${line}</div>
    ${asker.reach ? `<p class="gate-asker-note">${escapeHtml(asker.reach)}</p>` : ""}${wake}${gateHolder(item)}
  </section>${asker.known ? askerDetails(asker, id) : ""}`;
}

// The agent whose live claim holds the slice, for what, and how long the claim has left; it is not always the session that asked, so it is named apart.
function gateHolder(item: any) {
  const claim = liveHolder(item);
  if (!claim) return "";
  const left = timeLeft(claim.expiresAt).text ? `, ${liveTime(claim.expiresAt, { format: "left" })}` : "";
  return `<p class="gate-holder"><prism-claim variant="avatar"${claimAttributes(claim)}></prism-claim><span><strong>${escapeHtml(claim.label)}</strong> holds this slice for ${claim.activity === "design" ? "design" : "implementation"}${left}.</span></p>`;
}

// Where an answer goes, as the Deliver group's Goes to picker lists it: the session that asked, then a new orchestration session on a computer,
// each target with its label and a detail under it, which for a new session on another computer says when that computer was last seen,
// and the agent's avatar in the button.
const TARGET_GROUPS = [["asker", "The session that asked"], ["new-session", "A new orchestration session"]];

function targetDetail(option: any) {
  if (option.kind === "new-session" && option.seenAt && option.machine && !option.machine.thisMachine) {
    return option.online ? `Online · seen ${agoText(option.seenAt)}` : `Offline ${sinceText(option.seenAt)}`;
  }
  return option.reason ?? option.detail ?? "";
}

function targetIcon(option: any) {
  const name = option?.display ?? "Where the answer goes";
  return `<prism-avatar slot="icon" kind="agent" size="sm" name="${escapeHtml(name)}"${option?.online ? " live" : ""}></prism-avatar>`;
}

// The Goes to line's words where the answer offers no target: a teammate's question, the session that waits or is open, or the launched session.
function deliverText(item: any) {
  if (item.deliver && item.deliver.own === false) return item.deliver.note ?? "";
  if (item.launch || item.asker?.launched) return "The launched session that asked";
  return item.asker?.known ? askerName(item.asker) : "";
}

/** The Deliver group of a gate's answer or Continue: Goes to as a picker of its targets, or plain words, with the submit button at its end. */
export function deliverOptions(item: any, { plain = true }: { plain?: boolean } = {}) {
  return {
    field: "goesTo",
    title: "Deliver",
    className: "gate-deliver",
    label: "Goes to",
    heading: "Your answer goes to",
    groups: TARGET_GROUPS,
    empty: "Only recorded",
    detail: targetDetail,
    icon: targetIcon,
    plain: () => (plain ? deliverText(item) : "")
  };
}

// The situation the agent wrote for a person who has not followed the run, rendered as Markdown where the page can.
function gateContext(item: any, ctx: any) {
  if (!item.context) return "";
  const body = ctx.renderMarkdown ? ctx.renderMarkdown(item.context) : `<p class="gate-context-plain">${escapeHtml(item.context)}</p>`;
  return `<div class="gate-block"><p class="label-caps">What happened</p><div class="gate-context">${body}</div></div>`;
}

// The agent's recommendation, so the choice reads without the conversation; each option's consequence shows with the option itself.
function gateGuidance(item: any) {
  const recommended = item.recommended ?? null;
  const options = item.kind === "decision" ? (item.options ?? []) : [];
  const pick = recommended?.option ? options.find((option: any) => option.id === recommended.option) : null;
  if (!recommended?.reason) return "";
  return `<div class="gate-block"><p class="label-caps">Recommended</p><p class="gate-recommendation">${pick ? `<strong>${escapeHtml(pick.label)}</strong>: ` : ""}${escapeHtml(recommended.reason)}</p></div>`;
}

// A record attached to a gate reads by its title and kind with the counts that matter; a repository file keeps its path, since code is its subject.
export function inspectLabel(artifact: any, ctx: any) {
  const record = artifact.record ?? null;
  const count = (value: any, word: any) => plural(Number.isInteger(value) ? value : 0, word);
  if (record?.kind === "design") return { label: `Design · ${count(record.clauses, "clause")} · ${count(record.frozenTests, "frozen test")}` };
  if (record?.kind === "review-ledger") return { label: `Review ledger · ${count(record.openFindings, "open finding")}` };
  if (record?.kind === "decision") return { label: [record.title, "Decision", record.status].filter(Boolean).join(" · ") };
  if (record?.kind === "requirements") return { label: `${record.title} · Requirements` };
  const kind = recordKind(artifact.path);
  if (!kind) return { label: artifact.path, code: true };
  const named = ctx.describe?.(artifact.path) ?? recordLabel(artifact.path);
  if (named.code) return { label: artifact.path, code: true };
  return { label: named.label === named.kind ? named.kind : `${named.label} · ${named.kind}` };
}

const DOCUMENT_ICONS: Record<string, any> = { design: "document", "review-ledger": "flask", decision: "scale", requirements: "document" };
const DOCUMENT_ORDER: Record<string, number> = { design: 0, "review-ledger": 1, decision: 2, requirements: 3 };
const SHOWN_DOCUMENTS = 5;

// One attached file as a row: its title or file name as the link, its kind with the counts that matter below it, a warning badge for a missing file,
// and a button that opens it in the side panel beside the question.
function documentRow(artifact: any, ctx: any) {
  const { label, code } = inspectLabel(artifact, ctx);
  const record = artifact.record ?? null;
  const segments = String(artifact.path).split("/");
  const folder = segments.slice(0, -1).join("/") || "repository root";
  let name, description;
  if (code) [name, description] = [segments.at(-1), `Source · ${folder}`];
  else if (record?.kind === "design" && record.title) [name, description] = [record.title, label];
  else {
    const [first, ...rest] = label.split(" · ");
    [name, description] = [first, rest.join(" · ")];
  }
  const icon = !artifact.available ? "warning" : code ? "code" : DOCUMENT_ICONS[record?.kind] ?? "file";
  const tone = !artifact.available ? "warning" : code ? "neutral" : "accent";
  const subject = code ? " data-code-subject" : "";
  const title = artifact.available && ctx.hasArtifact(artifact.path)
    ? `<a class="title-link" href="./review?artifact=${encodeURIComponent(artifact.path)}" data-artifact="${escapeHtml(artifact.path)}"${subject}>${escapeHtml(name)}</a>`
    : `<span${subject}>${escapeHtml(name)}</span>`;
  const mark = !artifact.available
    ? '<prism-badge slot="kind" variant="status" tone="warning">Not found</prism-badge>'
    : "";
  const open = artifact.available
    ? `<prism-button slot="action" variant="ghost" shape="square" size="sm" icon="panel" label="${escapeHtml(`Open ${name} in the side panel`)}" tip="Open in side panel" data-side-artifact="${escapeHtml(artifact.path)}"></prism-button>`
    : "";
  return `<prism-row wrap reveal${mark ? " stack" : ""} icon="${icon}" tone="${tone}">${title}${description ? `<span slot="description">${escapeHtml(description)}</span>` : ""}${mark}${open}</prism-row>`;
}

// The files the question refers to, Prism's records first, then documents, then code, with the first few shown and the rest a click away.
function documentsBlock(item: any, ctx: any) {
  const artifacts = item.artifacts ?? [];
  if (!artifacts.length) return "";
  const rank = (artifact: any) => artifact.record?.kind in DOCUMENT_ORDER ? DOCUMENT_ORDER[artifact.record.kind] : inspectLabel(artifact, ctx).code ? 6 : 5;
  const rows = artifacts.map((artifact: any, index: number) => ({ artifact, index })).sort((left: any, right: any) => rank(left.artifact) - rank(right.artifact) || left.index - right.index).map(({ artifact }: any) => documentRow(artifact, ctx));
  const list = (part: string[], label: string) => `<div class="prism-rows gate-documents" role="list" aria-label="${label}">${part.join("")}</div>`;
  const rest = rows.slice(SHOWN_DOCUMENTS);
  const more = rest.length ? `<prism-disclosure class="gate-documents-more" summary="${escapeHtml(`${rest.length} more`)}">${list(rest, "More documents")}</prism-disclosure>` : "";
  const gone = item.stale ? `<p class="notice">Every file this question refers to is gone, so it may no longer apply. The agent that asked it withdraws it when it does not.</p>` : "";
  return `<div class="gate-block"><p class="label-caps">${escapeHtml(`Documents · ${artifacts.length}`)}</p>${list(rows.slice(0, SHOWN_DOCUMENTS), "Documents")}${more}${gone}</div>`;
}

// A document row's button opens its file in the side panel and keeps the question in view; a question's button lands on the question's note.
function bindDocuments(container: any, ctx: any) {
  container.addEventListener("click", (event: any) => {
    const button = event.target.closest?.("[data-side-artifact]");
    if (!button || !container.contains(button) || !ctx.sidePanel) return;
    event.preventDefault();
    void ctx.sidePanel.show(button.dataset.sideArtifact, null, button.dataset.sideNote ? { note: button.dataset.sideNote } : {});
  });
}

// An approval gate is the target approval:<id> of the review app's actions, every other gate the target gate:<initiative>/<id>.
const answerTarget = (item: any) => isQuestion(item) ? item.target : item.kind === "approval" ? `approval:${item.id}` : `gate:${item.initiative.id}/${item.id}`;

// The answer's place in the card: the shared action renderer draws the gate.answer listing of its target into it once the page is drawn.
// The panel beside the question opens with who it is for, who asked, then the answer, then Withdraw, which a question rarely needs.
function answerSlot(item: any, ctx: any = null, people: any[] = []) {
  const owner = isQuestion(item) ? " data-question" : item.kind === "approval" ? " data-approval" : ` data-initiative="${escapeHtml(item.initiative.id)}"`;
  const notes = item.kind === "approval" && item.artifact?.path ? `<div class="approval-open-notes" data-approval-notes="${escapeHtml(item.artifact.path)}" hidden></div>` : "";
  return `<div class="gate-answer">${gateAddressed(item, ctx, people)}${gateAsker(item)}${notes}<div class="gate-answer-form" data-gate="${escapeHtml(item.id)}"${owner} data-answer-target="${escapeHtml(answerTarget(item))}"><p class="muted action-loading">Loading…</p></div>${gateWithdraw(item)}</div>`;
}

const ARCHIVE_SESSION = (launch: any) => `<prism-button variant="ghost" data-archive-session data-launch="${escapeHtml(launch.id)}" text="Archive session"></prism-button>`;

/** The form options of a gate's answer for the shared action renderer: its cards, its words, and Archive session after a no-result gate's submit; submitLabel keeps one label on the submit button whatever the choice. */
export function answerFormOptions(item: any, { beside = null, submitLabel = null }: { beside?: (() => any) | null; submitLabel?: string | null } = {}) {
  return {
    heading: "Your answer",
    // The answer ends in its Deliver group: where it goes, then Withdraw beside its submit button, with no hint line.
    hint: false,
    deliver: deliverOptions(item),
    beside,
    tone: (option: any) => option.value === "request-changes" ? "danger" : null,
    trailing: () => item.launch ? ARCHIVE_SESSION(item.launch) : "",
    wording: (_action: any, form: any) => {
      const words = answerState(item, { choice: form.input.choice ?? null, note: form.input.note ?? "" });
      return {
        field: { note: { label: noteLabel(words), placeholder: words.notePlaceholder } },
        submit: { label: submitLabel ?? words.submitLabel, variant: words.choice === "request-changes" ? "danger" : "primary" },
        ready: form.ready
      };
    }
  };
}

// An approval gate names the requirement or ADR in full, with its scope and the status an approval records, since the answer applies to exactly that file.
// Both statuses are plain text that wraps, so the whole status that approving writes reads at every width; a status of up to 200 characters fits no one-line label.
// The work item an approval serves links to its initiative and slice once the roadmap or the initiative's record knows them, as wrapping text so a long title reads whole.
// Requirements are often approved before their roadmap entry exists, so an id that names nothing yet stays plain text that says so.
function servedWork(item: any, ctx: any) {
  const work = item.workItem;
  if (!work?.initiative) return "";
  const { initiative, slice } = work;
  const unknown = (id: string, why: string) => `<span class="approval-work-part"><span data-code-subject>${escapeHtml(id)}</span> <span class="muted">${why}</span></span>`;
  const named = initiative.known ? artifactLink(`initiative:${initiative.id}`, ctx, initiative.title) : unknown(initiative.id, "not on the roadmap yet");
  const part = slice ? (initiative.known && slice.known ? artifactLink(`slice:${initiative.id}/${slice.slug}`, ctx, slice.title) : unknown(slice.slug, "no slice yet")) : null;
  return workRow(named, part, null, " approval-work");
}

// The file an approval applies to, as a row that names it by title and kind, links it, and shows its whole path, since the answer applies to exactly that file.
function approvalDocument(item: any, ctx: any) {
  const path = item.artifact.path;
  const kind = item.artifact.kind === "adrs" ? "Decision" : "Requirements";
  const name = item.artifact.title || path.split("/").pop();
  const title = ctx.hasArtifact(path) ? `<a class="title-link" href="./review?artifact=${encodeURIComponent(path)}" data-artifact="${escapeHtml(path)}">${escapeHtml(name)}</a>` : `<span>${escapeHtml(name)}</span>`;
  const open = `<prism-button slot="action" variant="ghost" shape="square" size="sm" icon="panel" label="${escapeHtml(`Open ${name} in the side panel`)}" tip="Open in side panel" data-side-artifact="${escapeHtml(path)}"></prism-button>`;
  return `<div class="prism-rows gate-documents" role="list" aria-label="Document"><prism-row wrap reveal icon="${kind === "Decision" ? "scale" : "document"}" tone="accent">${title}<span slot="description">${kind} · <span data-code-subject>${escapeHtml(path)}</span></span>${open}</prism-row></div>`;
}

function approvalSubject(item: any, ctx: any) {
  const scope = item.artifact.scope?.label ?? "workspace";
  const status = (text: string, modifier: any) => `<span class="approval-status-value ${modifier}">${escapeHtml(text)}</span>`;
  const change = item.recorded && item.recorded !== item.status
    ? `<span class="approval-status">${status(item.recorded, "is-recorded")}<span class="approval-status-arrow" aria-hidden="true">→</span><span class="sr-only">to</span>${status(item.status, "is-approved")}</span>`
    : `<span class="approval-status">${status(item.status, "is-approved")}</span>`;
  return `${keyValues([
      ["Document", approvalDocument(item, ctx)],
      ["Scope", chip(escapeHtml(scope))],
      ["Approving records", change]
    ])}
    ${item.ambiguous ? `<p class="notice">Another pending approval holds this question's id, so an answer cannot tell which file it approves and is refused. The agent asks again for the file it means.</p>` : ""}
    ${item.changed ? `<p class="notice">The file changed since this approval was asked, so approving it is refused. The agent asks again for the current version.</p>` : ""}`;
}

// A question the server no longer takes an answer to, such as one of a shipped initiative, names why in place of the form.
function unavailableAnswer(item: any) {
  return `<prism-banner class="gate-unavailable" tone="warning" heading="Cannot be answered"><p>${escapeHtml(item.unavailable)}</p></prism-banner>`;
}

// The block a question is about, as a reader sees it, with the words it names marked, and the document it sits in, which opens at the question's note.
function questionSubject(item: any, ctx: any) {
  const path = item.artifact?.path ?? null;
  const name = item.artifact?.title || (path ?? item.artifact?.location ?? "").split("/").pop();
  const title = path && ctx.hasArtifact(path) ? `<a class="title-link" href="./review?artifact=${encodeURIComponent(path)}" data-artifact="${escapeHtml(path)}">${escapeHtml(name)}</a>` : `<span>${escapeHtml(name)}</span>`;
  const note = item.note ? ` data-side-note="${escapeHtml(item.note)}"` : "";
  const open = path ? `<prism-button slot="action" variant="ghost" shape="square" size="sm" icon="panel" label="${escapeHtml(`Open ${name} in the side panel`)}" tip="Open in side panel" data-side-artifact="${escapeHtml(path)}"${note}></prism-button>` : "";
  const document = `<div class="prism-rows gate-documents" role="list" aria-label="Document"><prism-row wrap reveal icon="document" tone="accent">${title}<span slot="description"><span data-code-subject>${escapeHtml(path ?? item.artifact?.location ?? "")}</span></span>${open}</prism-row></div>`;
  const text = item.block?.text ?? null;
  const at = text !== null && item.words ? text.indexOf(item.words) : -1;
  const shown = text === null ? `<p class="muted">The block is too large to show here; read it in the file.</p>`
    : at < 0 ? `<p>${escapeHtml(text)}</p>`
    : `<p>${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(item.words)}</mark>${escapeHtml(text.slice(at + item.words.length))}</p>`;
  return `${keyValues([["Document", document], ["Scope", chip(escapeHtml(item.artifact?.scope?.label ?? "workspace"))]])}
    <div class="gate-block"><p class="label-caps">Asked about</p><blockquote class="gate-question-block">${shown}</blockquote></div>`;
}

export function gateDetail(item: any, ctx: any, people: any[] = []) {
  if (item.kind === "assistance" && item.launch) return noResultDetail(item, ctx, people);
  if (isQuestion(item)) {
    return `<article class="gate attention-item gate-decision gate-question-note" aria-label="${escapeHtml(GATE_LABELS.decision)}">
    <header class="gate-head">
      ${gateHead(item, ctx, item.askedAt)}
    </header>
    <div class="gate-body">
      <div class="gate-main">
        ${questionSubject(item, ctx)}
        ${gateContext(item, ctx)}
        ${gateGuidance(item)}
      </div>
      ${answerSlot(item, ctx, people)}
    </div>
  </article>`;
  }
  if (item.kind === "approval") {
    return `<article class="gate attention-item gate-approval" aria-label="${escapeHtml(GATE_LABELS.approval)}">
    <header class="gate-head">
      ${gateHead(item, ctx, item.askedAt)}
    </header>
    <div class="gate-body">
      <div class="gate-main">
        ${gateContext(item, ctx)}
        ${approvalSubject(item, ctx)}
      </div>
      ${answerSlot(item, ctx, people)}
    </div>
  </article>`;
  }
  return `<article class="gate attention-item gate-${escapeHtml(item.kind)}" aria-label="${escapeHtml(GATE_LABELS[item.kind] ?? "Question")}">
    <header class="gate-head">
      ${gateHead(item, ctx, item.askedAt)}
    </header>
    <div class="gate-body">
      <div class="gate-main">
        ${gateContext(item, ctx)}
        ${gateGuidance(item)}
        ${documentsBlock(item, ctx)}
        ${item.stale && !item.artifacts?.length ? `<p class="notice">Every file this question refers to is gone, so it may no longer apply. The agent that asked it withdraws it when it does not.</p>` : ""}
      </div>
      ${item.unavailable ? `<div class="gate-answer">${gateAddressed(item, ctx, people)}${gateAsker(item)}${unavailableAnswer(item)}</div>` : answerSlot(item, ctx, people)}
    </div>
  </article>`;
}

export const NO_RESULT_CHIP = "Run ended without a result";
const NO_MESSAGE = "The run left no message.";
const LAST_MESSAGE = "\n\nIts last message:\n\n";

/** The last message a launched run left, as its no-result gate's context holds it, or null when the run left none. */
export function lastMessage(context: any) {
  const text = typeof context === "string" ? context : "";
  const at = text.indexOf(LAST_MESSAGE);
  return at === -1 ? null : text.slice(at + LAST_MESSAGE.length);
}

// A time as its day and time of day, such as 21 Nov 14:02.
function dayTime(at: any) {
  const time = Date.parse(at ?? "");
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  const day = date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const clock = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `<time datetime="${escapeHtml(at)}">${escapeHtml(`${day} ${clock}`)}</time>`;
}

// A launched run that ended without a result: one card with its session, its last message, one answer that resumes it, and Archive session.
function noResultDetail(item: any, ctx: any, people: any[] = []) {
  const launch = item.launch;
  const host = launch.host?.label ?? launch.host?.id ?? "";
  const message = lastMessage(item.context);
  const body = message === null ? `<p class="gate-last-message-none muted">${NO_MESSAGE}</p>` : `<div class="gate-last-message gate-context">${ctx.renderMarkdown ? ctx.renderMarkdown(message) : `<p class="gate-context-plain">${escapeHtml(message)}</p>`}</div>`;
  return `<article class="gate attention-item gate-assistance gate-no-result" aria-label="${NO_RESULT_CHIP}">
    <header class="gate-head">
      <div class="gate-chips">${badge(NO_RESULT_CHIP, "info")}<span class="attention-where">${escapeHtml(sessionPlace(item.initiative, launch.host))}</span>${when(item.askedAt, "attention-time gate-time")}</div>
      <h3 class="gate-question">${escapeHtml(item.question)}</h3>
    </header>
    <div class="gate-body">
      <div class="gate-main">
        ${keyValues([
          ["Initiative", escapeHtml(item.initiative?.title ?? item.initiative?.id ?? "")],
          ["Host", escapeHtml(host)],
          ["Launched", dayTime(launch.launchedAt)],
          ["Ended", dayTime(launch.endedAt)]
        ])}
        <div class="gate-block"><p class="label-caps">Last message</p>${body}</div>
      </div>
      ${item.unavailable ? unavailableAnswer(item) : answerSlot(item, ctx, people)}
    </div>
  </article>`;
}

// The reason a gate closes with when the person withdraws it; a gate withdrawn after an answer that no session took keeps that answer.
const WITHDRAWN_REASON = "The person withdrew this question without an answer.";
const isWithdrawn = (item: any) => item.reason === WITHDRAWN_REASON;
// The answer that a withdrawn gate kept, as secondary context beside its Withdrawn badge.
const keptAnswer = (item: any) => item.answer ? `Earlier answer, never taken: ${choiceLabel(item, item.answer.choice)}` : "";

function given(item: any) {
  const negative = item.answer.choice === "request-changes";
  return `${badge(choiceLabel(item, item.answer.choice), negative ? "danger" : "success")}${item.answer.note ? ` <span>${escapeHtml(item.answer.note)}</span>` : ""}`;
}

// A detail that is not an open gate: its head, a heading, and what the page knows of it.
function detailSheet({ head = "", title, body = "", className = "" }: { head?: string; title: string; body?: string; className?: string }) {
  return `<article class="gate attention-item ${className}">
    <header class="gate-head"><div class="gate-chips">${head}</div><h3 class="gate-question">${title}</h3></header>
    ${body ? `<div class="gate-main">${body}</div>` : ""}
  </article>`;
}

// How an answered or closed question ended: who resolved it, on what evidence, and, as a muted note, how far that is proven.
function howItEnded(item: any) {
  const words = item.resolution?.words;
  if (!words) return "";
  return `<div class="gate-block gate-ended"><p class="label-caps">How it ended</p><p>${escapeHtml(words.resolver)}</p><p>${escapeHtml(words.evidence)}</p><p class="muted">${escapeHtml(words.strength)}</p></div>`;
}

// Where an answered question stands, as its row in Answered says it.
function answeredState(item: any) {
  const state = item.continuation?.state;
  // A continuation that was delivered or started takes nothing until its session reads the answer.
  if (state === "delivered" || state === "started") return "waiting for the session to read the answer";
  if (state === "claimed" || state === "pending") return "waiting for another computer";
  if (state === "none") return "nothing continues the work";
  if (state === "failed") return "the work did not continue";
  return "waiting for the agent";
}

// Who took an answer, as its row and card name the session: its harness on its computer, or an unknown session.
export const takenName = (taken: any) => taken.known ? `${taken.harness ?? "An unnamed harness"} on ${taken.machine ?? "an unnamed machine"}` : "an unknown session";

// How the answer reached the session that took it: by the continuation whose session took it, or else by how it reached it.
const TAKEN_HOW: Record<string, string> = {
  wake: "Prism woke the cloud session that asked, and it read the answer.",
  resume: "Prism resumed the session that asked, and it read the answer.",
  "new-session": "Prism started a new orchestration session, and it read the answer.",
  wait: "Its wait returned the answer.",
  hook: "Prism gave it the answer with its next message.",
  read: "It read the answer from Prism's records."
};

// The card's Taken by group, after Asked by: the session that took the answer, when, and from which checkout and how.
function gateTaken(item: any) {
  const taken = item.taken;
  if (!taken) return "";
  const name = escapeHtml(takenName(taken));
  const how = TAKEN_HOW[taken.continuation ?? taken.via] ?? "";
  const where = [taken.checkout ? `${taken.checkout}${taken.cloud ? " · cloud session" : ""}` : taken.cloud ? "cloud session" : "", how].filter(Boolean).join(" · ");
  return `<section class="gate-taken" aria-label="Taken by">
    <p class="label-caps">Taken by</p>
    <div class="gate-taken-line"><prism-avatar kind="agent" size="sm" name="${name}"></prism-avatar><div class="gate-taken-text"><p class="gate-taken-who"><strong>${name}</strong>${liveTime(taken.at)}</p>${where ? `<p class="gate-taken-where muted">${escapeHtml(where)}</p>` : ""}</div></div>
  </section>`;
}

// An answered row shows a spinner in place of its time while no session has taken the answer, also while a continuation's session has yet to
// read it, and the time it was answered once its continuation failed; a taken answer shows when it was taken.
function answeredEnd(item: any) {
  if (item.taken) return shortTime(item.taken.at);
  const state = item.continuation?.state;
  if (state === "failed") return shortTime(item.answer.answeredAt);
  if (state === "delivered" || state === "started") return `<prism-spinner label="Waiting for the session that continues the work to read the answer"></prism-spinner>`;
  if (state === "claimed" || state === "pending") return `<prism-spinner label="Waiting for another computer to continue the work"></prism-spinner>`;
  return `<prism-spinner label="Waiting for the agent to take the answer"></prism-spinner>`;
}

function answeredDetail(item: any, ctx: any) {
  // A taken answer already reached its session, so the confirmation that an agent will pick it up gives way to the Taken by group.
  const sent = item.taken ? null : ctx.state.sentAnswers?.[item.id];
  return detailSheet({
    className: `is-answered gate-${escapeHtml(item.kind)}`,
    head: `${kindChip(item)}<span class="attention-where">${location(item, ctx)}</span>${when(item.answer.answeredAt, "attention-time gate-time")}`,
    title: escapeHtml(item.question),
    // A taken answer already reached its session, so the card names that session instead of saying an agent will pick the answer up.
    body: `${notTakenBanner(item)}${sent ? sentBanner(item, item.answer.choice, item.answer.note, item.continuation ?? sent.continuation) : ""}${gateAddressed(item)}${gateAsker(item)}${gateTaken(item)}${sent ? "" : `<p class="gate-given">${given(item)}</p>`}${howItEnded(item)}${item.taken ? "" : gateContinue(item)}${item.notTaken ? notTakenWithdraw(item) : ""}${item.taken ? "" : `<p class="attention-footnote muted">An agent that is waiting for these answers resumes on its own shortly after your last answer. Any other agent receives them with your next message in its conversation, even a short one such as “go”.</p>`}`
  });
}

// An answer no session took within 7 days says so, and an initiative's such question offers Withdraw, which the shared action renderer draws while its listing offers it.
function notTakenBanner(item: any) {
  if (!item.notTaken) return "";
  return `<prism-banner class="gate-not-taken" tone="warning" heading="No session took this answer"><p>Prism has no record that a session took this answer in the 7 days since it was given. Withdraw the question if no session will act on it.</p></prism-banner>`;
}

function notTakenWithdraw(item: any) {
  if (item.kind === "approval" || isQuestion(item) || !item.initiative?.id) return "";
  return `<div class="gate-withdraw" data-gate="${escapeHtml(item.id)}" data-withdraw-target="${escapeHtml(answerTarget(item))}"></div>`;
}

// The confirmation of an answer the person just sent from this page: what they answered, and what continued the work with it when the page
// knows that, or else who takes it from here.
function sentBanner(item: any, choice: any, note: any, continuation: any = null) {
  const text = typeof note === "string" ? note.replace(/\s+/g, " ").trim() : "";
  const words = choice && choice !== "done" ? choiceLabel(item, choice) : text ? `“${text.length > 120 ? `${text.slice(0, 119)}…` : text}”` : "Your answer";
  const who = liveHolder(item) ? `${item.claim.label} picks it up shortly` : "The agent picks it up shortly";
  const next = continuation ? continuedToast(continuation) : `${who}; it stays here with a spinner until it does.`;
  return `<prism-banner class="gate-sent" tone="success" heading="Answer sent"><p>${escapeHtml(`${words}. ${next}`)}</p></prism-banner>`;
}

// An answered question whose asker cannot read the answer offers to continue the work on this computer, or to try again after a failed
// continuation; the shared action renderer draws its gate.continue listing into this place, which stays hidden while Continue is unavailable.
function gateContinue(item: any) {
  const asker = item.asker;
  if (!asker || item.unavailable || asker.state === "waiting" || asker.state === "open" || asker.launched) return "";
  return `<div class="gate-continue" data-gate="${escapeHtml(item.id)}" data-continue-target="${escapeHtml(answerTarget(item))}"></div>`;
}

// A wake may take its 120 seconds, so a continuation's apply gets that time and a little more.
const CONTINUE_DEADLINE_MS = 150000;

/** The form options of Withdraw for the shared action renderer: a borderless button that says what it does only in its tooltip. */
export const withdrawFormOptions = {
  hint: false,
  wording: (action: any) => ({ submit: { label: action.label, variant: "ghost", tip: action.effect }, ready: false })
};

/** The form options of Continue for the shared action renderer: a Deliver group with Goes to and one button, Continue, Send, or Try again, which says what it does in its tooltip. */
export const continueFormOptions = {
  hint: false,
  deliver: deliverOptions(null, { plain: false }),
  wording: (action: any) => ({ submit: { label: action.label, variant: "primary", tip: action.effect }, ready: true })
};

// A closed question shows the person's withdrawal, with any answer it kept as context, the browser answer, the choice an agent recorded
// from the person's quoted words or a policy settled, or the reason the agent gave when it resolved the question without one, and then how it ended.
function closedDetail(item: any, ctx: any) {
  const choice = item.resolution?.outcome === "answered" ? item.resolution.choice ?? null : null;
  const outcome = isWithdrawn(item)
    ? `${badge("Withdrawn")}${item.answer ? ` <span>${escapeHtml(keptAnswer(item))}</span>` : ""}`
    : item.answer ? given(item)
    : choice ? badge(choiceLabel(item, choice), "success")
    : badge("Closed by the agent");
  return detailSheet({
    className: `is-closed gate-${escapeHtml(item.kind)}`,
    head: `${kindChip(item)}<span class="attention-where">${location(item, ctx)}</span>${when(item.closedAt, "attention-time gate-time")}`,
    title: escapeHtml(item.question),
    body: `<p class="gate-given">${outcome}</p>${item.reason ? `<p class="muted">${escapeHtml(item.reason)}</p>` : ""}${howItEnded(item)}`
  });
}

// A refused answer shows beside the form: the server's reason for an action it no longer offers, and a re-render shows the question as it now stands.
export function answerError(error: any) {
  if (error.code === "action_unavailable" || error.code === "gate_answered") return { message: error.message, rerender: true };
  if (error.code === "unknown_gate") return { message: "The agent already resolved or withdrew this question.", rerender: true };
  if (error.code === "artifact_changed") return { message: "The file changed since this approval was asked, so nothing was recorded. The agent asks again for the current version.", rerender: true };
  if (error.code === "approval_ambiguous") return { message: "Another pending approval holds this question's id, so nothing was recorded. The agent asks again for the file it means.", rerender: true };
  if (error.code === "author_unknown") return { message: "Git names no user for this checkout, so the approval cannot record who gave it. Set one with git config user.name, then answer again.", rerender: false };
  return { message: error.message, rerender: false };
}

// An approval gate on a file with open notes says how many are open beside its answer controls; they do not block approving.
// The count is read from the file's notes, 20 at a time, and kept a few seconds, since Attention draws again as live data changes.
const OPEN_NOTES_MS = 5000;
const openNoteCounts = new Map<string, { at: number; count: Promise<number | null> }>();

async function countOpenNotes(path: string) {
  let count = 0;
  let offset: number | null = 1;
  for (let reads = 0; offset !== null && reads < 50; reads += 1) {
    const response: Response = await fetch(`./api/artifact?path=${encodeURIComponent(path)}&noteOffset=${offset}`, { cache: "no-store" });
    if (!response.ok) return null;
    const artifact: any = (await response.json())?.artifact;
    if (!artifact) return null;
    count += (artifact.notes ?? []).filter((note: any) => note.state === "open").length;
    offset = artifact.nextNoteOffset ?? null;
  }
  return count;
}

function showOpenNotes(container: any) {
  const filled: Promise<void>[] = [];
  for (const slot of container.querySelectorAll("[data-approval-notes]")) {
    const path = slot.dataset.approvalNotes;
    let kept = openNoteCounts.get(path);
    if (!kept || Date.now() - kept.at > OPEN_NOTES_MS) {
      kept = { at: Date.now(), count: countOpenNotes(path).catch(() => null) };
      openNoteCounts.set(path, kept);
    }
    filled.push(kept.count.then((count) => {
      if (!count) return;
      const words = count === 1 ? "1 note is still open" : `${count} notes are still open`;
      slot.innerHTML = `<prism-inline-note tone="warning"><prism-icon slot="start" name="info" size="xs"></prism-icon><span><strong>${escapeHtml(words)}</strong> on this file. Approving leaves them open; they do not block it. <a href="./review?artifact=${encodeURIComponent(path)}" data-artifact="${escapeHtml(path)}">Read them in the file</a></span></prism-inline-note>`;
      slot.hidden = false;
    }));
  }
  return Promise.all(filled);
}

// Each open gate's answer is the shared action renderer's form of its gate.answer listing; the person's unsent answer survives the page
// drawing Attention again when live data changes, and the page gives focus back to the control that had it by its focus key.
function mountAnswers(container: any, ctx: any, gates: any) {
  const lists: any[] = [];
  if (!ctx.actionApi) return lists;
  const drafts = (ctx.state.answerDrafts ??= {});
  for (const slot of container.querySelectorAll(".gate-answer-form[data-answer-target]")) {
    const item = gates.find((gate: any) => gate.id === slot.dataset.gate && answerTarget(gate) === slot.dataset.answerTarget);
    if (!item) continue;
    // Withdraw is its own list's form, which the answer's Deliver group places beside its submit button on each draw.
    const withdraw = slot.closest(".gate-answer")?.querySelector(".gate-withdraw[data-withdraw-target]") ?? null;
    lists.push(answerList({
      root: slot,
      item,
      api: ctx.actionApi,
      drafts,
      renderMarkdown: ctx.renderMarkdown ?? null,
      rerender: () => ctx.rerender(),
      beside: withdraw ? () => withdraw : null,
      // The card confirms the answer in place at once, and the row keeps its place with a spinner until a session picks it up.
      onApplied: (_action: any, input: any, result: any) => {
        const continuation = result?.continuation ?? null;
        (ctx.state.sentAnswers ??= {})[item.id] = { choice: input?.choice ?? null, continuation };
        ctx.state.selected = `gate:${item.id}`;
        const column = slot.closest(".gate-answer");
        if (column) {
          // The Deliver group lives in the answer's form and Withdraw beside its submit button, so both leave with the form.
          for (const part of column.querySelectorAll(".gate-answer-form, .gate-withdraw, .gate-deliver")) part.remove();
          column.insertAdjacentHTML("beforeend", sentBanner(item, input?.choice ?? null, input?.note ?? null, continuation));
        }
        const row = container.querySelector(`prism-inbox-item[value="${CSS.escape(`gate:${item.id}`)}"]`);
        if (row) {
          row.removeAttribute("unread");
          row.setAttribute("icon", "check");
          row.setAttribute("tone", "success");
          row.setAttribute("tile-tip", "Answered");
          const description = row.querySelector("[slot=\"description\"]");
          if (description) description.textContent = `${choiceLabel(item, input?.choice ?? null)} · waiting for the agent`;
          let end = row.querySelector("[slot=\"end\"]");
          if (!end) {
            end = document.createElement("span");
            end.setAttribute("slot", "end");
            row.append(end);
          }
          end.innerHTML = `<prism-spinner label="Waiting for the agent to take the answer"></prism-spinner>`;
        }
        if (item.launch) ctx.showToast("Answer recorded. The launched session resumes with it.");
        else if (continuation) ctx.showToast(`Answer recorded. ${continuedToast(continuation)}`);
        ctx.rerender();
      }
    }));
  }
  return lists;
}

/**
 * The answer form of one gate, drawn by the shared action renderer from its gate.answer listing into root, as Attention and a document's approval panel show it.
 * rerender reads the question again after a refusal that says it changed; onApplied replaces the toast of a recorded answer, and submitLabel keeps one label on the submit button.
 */
export function answerList({ root, item, api, drafts, renderMarkdown = null, rerender, beside = null, submitLabel = null, onApplied }: { root: any; item: any; api: any; drafts: any; renderMarkdown?: any; rerender: () => void; beside?: (() => any) | null; submitLabel?: string | null; onApplied: (action: any, input: any, result: any) => void }) {
  return createActionList({
    root,
    targets: [answerTarget(item)],
    api,
    drafts,
    renderMarkdown,
    groups: ["Question"],
    actions: ["gate.answer"],
    emptyText: "This question takes no answer here.",
    form: answerFormOptions(item, { beside, submitLabel }),
    onApplied,
    // The server stays the backstop: its refusal shows beside the form in words, and a question that changed under the page is read again.
    onRefused: (_action: any, result: any) => {
      const refusal = answerError({ code: result.code === "unknown_target" ? "unknown_gate" : result.code, message: result.reason ?? result.message ?? "The answer was not recorded." });
      if (refusal.rerender) queueMicrotask(rerender);
      return refusal.message;
    }
  });
}

// Withdraw and Continue are the shared action renderer's forms of a gate's gate.withdraw and gate.continue listings, beside its answer.
// A place whose listing offers neither stays empty and hidden, and a refusal shows in words beside the button.
function mountGateActions(container: any, ctx: any) {
  const lists: any[] = [];
  if (!ctx.actionApi) return lists;
  const drafts = (ctx.state.answerDrafts ??= {});
  const refused = (fallback: string) => (_action: any, result: any) => {
    const refusal = answerError({ code: result.code === "unknown_target" ? "unknown_gate" : result.code, message: result.reason ?? result.message ?? fallback });
    if (refusal.rerender) queueMicrotask(() => ctx.rerender());
    return refusal.message;
  };
  const mount = (slot: any, target: string, id: string, options: any) => {
    slot.hidden = true;
    lists.push(createActionList({
      root: slot,
      targets: [target],
      drafts,
      renderMarkdown: ctx.renderMarkdown ?? null,
      groups: ["Question"],
      actions: [id],
      emptyText: "",
      notice: false,
      onRender: () => {
        slot.hidden = !slot.querySelector("[data-action-key]");
      },
      ...options
    }));
  };
  for (const slot of container.querySelectorAll(".gate-withdraw[data-withdraw-target]")) {
    mount(slot, slot.dataset.withdrawTarget, "gate.withdraw", {
      api: ctx.actionApi,
      form: withdrawFormOptions,
      // Withdraw shows only while it is available, beside the answer's submit button.
      onRender: () => {
        slot.hidden = !slot.querySelector("[data-action-key] [data-apply]");
      },
      onApplied: () => {
        ctx.showToast("Question withdrawn. No session starts, and a session that comes back to it learns that it was withdrawn.");
        ctx.rerender();
      },
      onRefused: refused("The question was not withdrawn.")
    });
  }
  // A wake may take its 120 seconds, so a continuation's apply gets that time; the page keeps one such API, so a redrawn Continue starts
  // from its last listing rather than showing again only once its listing is read. Continue shows only while it is available, since the
  // continuation line already says why the work does not continue.
  const api = continueApi(ctx.actionApi);
  for (const slot of container.querySelectorAll(".gate-continue[data-continue-target]")) {
    mount(slot, slot.dataset.continueTarget, "gate.continue", {
      api,
      form: continueFormOptions,
      onRender: () => {
        slot.hidden = !slot.querySelector("[data-action-key] [data-apply]");
      },
      onApplied: (_action: any, _input: any, result: any) => {
        ctx.showToast(continuedToast(result?.continuation));
        ctx.rerender();
      },
      onRefused: refused("Nothing started.")
    });
  }
  return lists;
}

/** What a toast says after an answer or Continue: what continued the work, or why it did not. */
export function continuedToast(continuation: any) {
  if (!continuation) return "The work continues.";
  if (continuation.state === "delivered") return "The cloud session that asked was woken. It reads your answer from Prism's records.";
  if (continuation.state === "started") return continuation.kind === "resume" ? "The session that asked resumes with your answer." : "A new orchestration session acts first on your answer.";
  if (continuation.state === "failed") return `The work did not continue: ${continuation.reason ?? "Prism gave no reason."}`;
  if (continuation.state === "pending") return continuation.reason ?? "Another of your computers continues the work.";
  return `Nothing continues the work: ${continuation.reason ?? "no way to continue applies."}`;
}

const continueApis = new WeakMap();

function continueApi(actionApi: any) {
  if (!continueApis.has(actionApi)) continueApis.set(actionApi, { ...actionApi, apply: (request: any) => actionApi.apply(request, { deadlineMs: CONTINUE_DEADLINE_MS }) });
  return continueApis.get(actionApi);
}

// A host's permission request: the session waits until the person allows it, after a native confirmation, or refuses it.
// The action and reason arrive as the server's shown text, one line in which every character the host sent shows, so they are written as plain text.
/** The place line of a card about a launched session: its initiative's title and its host's label, the same for every host. */
export function sessionPlace(initiative: any, host: any) {
  return [initiative?.title ?? initiative?.id, host?.label ?? host?.id].filter(Boolean).join(" · ");
}

export function permissionDetail(item: any, draft: any = {}) {
  const host = item.host?.label ?? item.host?.id ?? "The host";
  const key = escapeHtml(item.id);
  const busy = draft.sending ? " disabled" : "";
  return `<article class="gate attention-item gate-permission" aria-label="Permission">
    <header class="gate-head">
      <div class="gate-chips">${badge("Permission", "warning")}<span class="attention-where">${escapeHtml(sessionPlace(item.initiative, item.host))}</span>${when(item.askedAt, "attention-time gate-time")}</div>
      <h3 class="gate-question">${escapeHtml(host)} asks you to allow: ${escapeHtml(item.action)}</h3>
    </header>
    <div class="gate-body">
      <div class="gate-main">
        ${keyValues([
          ["Initiative", escapeHtml(item.initiative?.title ?? item.initiative?.id ?? "")],
          ["Host", escapeHtml(host)],
          ["Action", `<code class="permission-action" data-code-subject>${escapeHtml(item.action)}</code>`],
          ["Reason", `<span class="permission-reason">${escapeHtml(item.reason ?? "")}</span>`]
        ])}
        <p class="attention-footnote muted">The session waits until you answer. An allow covers this one request only.</p>
      </div>
      <div class="permission-answer" data-permission="${key}" data-launch="${escapeHtml(item.launch)}">
        <div class="permission-buttons">
          <prism-button variant="primary" icon="lock" text="Allow" data-permission-decision="approve"${busy}></prism-button>
          <prism-button text="Refuse" data-permission-decision="refuse"${busy}></prism-button>
        </div>
        <p class="permission-hint muted" id="permission-hint-${key}" aria-live="polite">${escapeHtml(draft.sending === "approve" ? "Confirm or refuse in the dialog on this computer." : "You confirm outside the browser.")}</p>
        <p class="gate-error" id="permission-error-${key}" role="alert"${draft.error ? "" : " hidden"}>${escapeHtml(draft.error ?? "")}</p>
      </div>
    </div>
  </article>`;
}

// How long an approval may wait for its answer: the session shows its dialog, and the person has up to two minutes to answer it.
const PERMISSION_DEADLINE_MS = 200000;

/** A refused permission answer in words, and whether the request may no longer wait, so the page reads Attention again. */
export function permissionError(code: any, message: any) {
  const text = typeof message === "string" && message ? message : "The answer was not applied.";
  if (code === "unknown_request") return { message: "This request no longer waits: the session answered it, withdrew it, or ended.", rerender: true };
  if (typeof code === "string" && code.startsWith("confirmation_")) return { message: `The approval was not confirmed, so the request still waits. ${text}`, rerender: false };
  return { message: text, rerender: false };
}

// Archive session archives the launched session, which closes its no-result gate and starts no run.
// The button follows the answer's submit button, which the shared renderer draws after the page, so the detail listens for it.
function bindArchiveSession(container: any, ctx: any) {
  container.querySelector(".attention-detail")?.addEventListener("click", async (event: any) => {
    const button = event.target.closest?.("[data-archive-session]");
    if (!button || button.hasAttribute("disabled")) return;
    button.setAttribute("disabled", "");
    const headers = { "Content-Type": "application/json", ...(typeof ctx.writeHeaders === "function" ? ctx.writeHeaders() : {}) };
    const response = await fetch("./api/agents/archive", { method: "POST", headers, body: JSON.stringify({ launch: button.dataset.launch }) }).catch(() => null);
    const json = response ? await response.json().catch(() => ({})) : { message: "The review app did not answer, so nothing changed. Try again in a moment." };
    if (response?.status === 200) {
      ctx.showToast("Archived. The Agents page keeps it under Archived.");
      ctx.rerender();
      return;
    }
    button.removeAttribute("disabled");
    ctx.showToast(json?.message ?? "The session could not be archived.");
  });
}

function bindPermissions(container: any, ctx: any) {
  const drafts = (ctx.state.permissionDrafts ??= {});
  for (const form of container.querySelectorAll(".permission-answer")) {
    const id = form.dataset.permission;
    const launch = form.dataset.launch;
    const buttons = [...form.querySelectorAll("[data-permission-decision]")];
    const hint = form.querySelector(".permission-hint");
    const failure = form.querySelector(".gate-error");
    for (const button of buttons) {
      button.addEventListener("click", async () => {
        const decision = button.dataset.permissionDecision;
        const draft = (drafts[id] ??= {});
        if (draft.sending) return;
        draft.sending = decision;
        draft.error = null;
        failure.hidden = true;
        for (const each of buttons) each.setAttribute("disabled", "");
        if (decision === "approve") hint.textContent = "Confirm or refuse in the dialog on this computer.";
        const result = await ctx.actionApi.apply({ action: "launch.permission", target: `launch:${launch}`, input: { request: id, decision }, revision: null }, { deadlineMs: PERMISSION_DEADLINE_MS });
        draft.sending = null;
        if (result.status === 200) {
          delete drafts[id];
          ctx.showToast(decision === "approve" ? "Allowed. The session goes on with this one request." : "Refused. The session was told that you refused.");
          ctx.rerender();
          return;
        }
        const refusal = permissionError(result.json?.code, result.json?.reason ?? result.json?.message);
        draft.error = refusal.message;
        failure.textContent = refusal.message;
        failure.hidden = false;
        hint.textContent = "You confirm outside the browser.";
        for (const each of buttons) each.removeAttribute("disabled");
        if (refusal.rerender) ctx.rerender();
      });
    }
  }
}

// A change's action reads by its own name: the last part of its id in words, such as "Security review" for initiative.securityReview.
// A note action names what it did to the note, since its last word alone, such as write, would not say it.
const NOTE_LABELS: Record<string, string> = { "note.write": "Note", "note.reply": "Note reply", "note.edit": "Note edit", "note.address": "Note addressed", "note.reopen": "Note reopened" };

function changeLabel(action: any) {
  if (Object.hasOwn(NOTE_LABELS, action)) return NOTE_LABELS[action];
  const words = String!(action ?? "").split(".").pop()!.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}` : "Change";
}

function changeValue(value: any) {
  if (value === null || value === undefined) return "none";
  if (typeof value === "object") return Object.entries<any>(value).filter(([, item]) => item !== null && item !== "").map(([key, item]) => `${key}: ${typeof item === "object" ? JSON.stringify(item) : item}`).join(", ") || "none";
  return String(value);
}

// The author is what the applying checkout's Git configuration claims, so the page names it as given and never as verified.
function changeAuthor(by: any) {
  return by?.name || by?.email || "An unknown person";
}

function changeWhere(entry: any, ctx: any) {
  const [kind, rest = ""] = String(entry.target ?? "").split(/:(.*)/s);
  const parts = [];
  if (entry.initiative) parts.push(artifactChip(`initiative:${entry.initiative}`, ctx, entry.initiative));
  if (kind === "index") parts.push(`<code class="recent-change-target" data-code-subject>${escapeHtml(rest)}</code>`);
  if (kind === "gate" && !entry.question) parts.push('<span class="muted">question</span>');
  // A change of a store artifact, such as an approval, names the file in full and its scope, since it belongs to no initiative.
  if (entry.artifact && typeof entry.artifact.path === "string") {
    parts.push(`<code class="recent-change-target" data-code-subject>${escapeHtml(entry.artifact.path)}</code>`, chip(escapeHtml(entry.artifact.scope?.label ?? "workspace")));
  }
  if (kind === "approval") parts.push('<span class="muted">approval</span>');
  return parts.join('<span class="crumb-separator" aria-hidden="true">›</span>');
}

const isObject = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
// The characters of a comment or a note that Recent changes shows.
const COMMENT_SHOWN = 280;
const shortText = (text: string) => escapeHtml(text.length > COMMENT_SHOWN ? `${text.slice(0, COMMENT_SHOWN)}…` : text);
// What a note action changed, named as a comment was: the block or words a note is on, and the start of a note's, reply's, or edit's text.
const NOTE_ACTIONS: Record<string, (after: any) => string> = {
  "note.write": (after) => `${after.words && typeof after.words.text === "string" ? `On “${shortText(after.words.text)}”` : `Block ${escapeHtml(String(after.block ?? ""))}`}: ${shortText(String(after.text ?? ""))}`,
  "note.reply": (after) => `Reply: ${shortText(String(after.text ?? ""))}`,
  "note.edit": (after) => `Edited to: ${shortText(String(after.text ?? ""))}`,
  "note.address": () => "Marked addressed",
  "note.reopen": () => "Reopened"
};

function changeStep(before: any, after: any) {
  return `<span class="recent-change-before">${escapeHtml(before)}</span> <span aria-hidden="true">→</span><span class="sr-only">to</span> <span class="recent-change-after">${escapeHtml(after)}</span>`;
}

// Two object values, such as model names, show only the parts that changed, so a long value does not hide what differs.
function changeValues(entry: any) {
  if (entry.action === "gate.answer") return escapeHtml(changeValue(entry.after));
  // A comment from before notes changes no value, so it shows the line it names and the start of its text, which the file's page shows whole.
  if (entry.action === "artifact.comment" && isObject(entry.after)) {
    return `<span class="recent-change-part">Line ${escapeHtml(String(entry.after.line ?? ""))}: ${shortText(String(entry.after.text ?? ""))}</span>`;
  }
  // A note action changes no value either, so it shows what it wrote, which the file's page shows whole.
  if (Object.hasOwn(NOTE_ACTIONS, entry.action) && isObject(entry.after)) return `<span class="recent-change-part">${NOTE_ACTIONS[entry.action](entry.after)}</span>`;
  if (isObject(entry.before) && isObject(entry.after)) {
    const keys = [...new Set([...Object.keys(entry.before), ...Object.keys(entry.after)])].filter((key) => JSON.stringify(entry.before[key] ?? null) !== JSON.stringify(entry.after[key] ?? null));
    if (keys.length) return keys.map((key) => `<span class="recent-change-part">${escapeHtml(key)}: ${changeStep(changeValue(entry.before[key]), changeValue(entry.after[key]))}</span>`).join("; ");
  }
  return changeStep(changeValue(entry.before), changeValue(entry.after));
}

// The author's address shows beside a name, since the page has no tooltip for plain text.
function authorText(by: any) {
  const name = changeAuthor(by);
  return by?.email && by.email !== name ? `${escapeHtml(name)} <span class="muted">(${escapeHtml(by.email)})</span>` : escapeHtml(name);
}

// A note action names the host its person wrote from where another change names its checkout, since a note's file records no checkout.
export function changeHtml(entry: any, ctx: any) {
  const values = changeValues(entry);
  return `<li class="recent-change" data-change="${escapeHtml(entry.id)}">
    <div class="attention-head">${badge(changeLabel(entry.action))}<span class="attention-where">${changeWhere(entry, ctx)}</span>${when(entry.at)}</div>
    ${entry.question ? `<p class="recent-change-question">${escapeHtml(entry.question)}</p>` : ""}
    <p class="recent-change-values">${values}</p>
    <p class="recent-change-by muted"><span>${authorText(entry.by)}</span> · <span>${escapeHtml(entry.by?.checkout ?? (entry.by?.host ? `host ${entry.by.host}` : "an unknown checkout"))}</span></p>
  </li>`;
}

const RECENT_LIMIT = 20;

// A change applied while the page is open joins the top of the list at once; the next load brings the list as the records hold it.
let following: any = null;

function followChanges(container: any, ctx: any, questions: any) {
  if (!following) document.addEventListener("prism:action", (event) => following?.(event));
  following = (event: any) => {
    if (!container.isConnected) return;
    const entry = event.detail?.action === "gate.answer" && !event.detail.question && questions.has(event.detail.target) ? { ...event.detail, question: questions.get(event.detail.target) } : event.detail;
    const slot = container.querySelector("[data-recent-changes]");
    if (!slot || !entry?.id || slot.querySelector(`[data-change="${CSS.escape(entry.id)}"]`)) return;
    let list = slot.querySelector("ul");
    if (!list) {
      slot.innerHTML = '<ul class="recent-changes"></ul>';
      list = slot.querySelector("ul");
    }
    list.insertAdjacentHTML("afterbegin", changeHtml(entry, ctx));
    while (list.children.length > RECENT_LIMIT) list.lastElementChild.remove();
  };
}

// A note in Needs you: its row in the list and its detail beside it.
function noteEntry(item: any, ctx: any) {
  const roadmapLink = artifactChip("roadmap", ctx, "Roadmap");
  const describe = ({
    "pending-note": () => ({ kind: "Pending item", icon: "document", tone: "neutral", title: escapeHtml(item.text), text: "", where: location(item, ctx), meta: item.initiative?.title ?? "" }),
    unlisted: () => ({ kind: "Needs prioritization", icon: "roadmap", tone: "warning", title: `${escapeHtml(item.initiative.title ?? item.initiative.id)} is not on the roadmap`, text: `${escapeHtml(item.initiative.title ?? item.initiative.id)} has an initiative record but no roadmap entry. Ask the agent to run <code>roadmap</code>.`, where: location(item, ctx), meta: "Needs prioritization" }),
    "open-question": () => ({ kind: "Roadmap question", icon: "roadmap", tone: "neutral", title: escapeHtml(item.text), text: "", where: roadmapLink, meta: "Open question on the roadmap" }),
    "roadmap-missing": () => ({ kind: "No roadmap", icon: "warning", tone: "warning", title: "No roadmap", text: "No roadmap record exists yet. Ask the agent to run <code>setup</code>.", where: "", meta: "Roadmap" }),
    "roadmap-problem": () => ({ kind: "Roadmap problem", icon: "warning", tone: "danger", title: "The roadmap has a problem", text: messageHtml(item.message), where: roadmapLink, meta: "Roadmap problem" }),
    config: () => ({ kind: "Workflow settings", icon: "warning", tone: "warning", title: "Check the workflow settings", text: messageHtml(item.message), where: "", meta: "Workflow settings" }),
    "format-findings": () => ({ kind: "Format findings", icon: "document", tone: "warning", title: formatTitle(item), text: `${escapeHtml(formatSummary(item))} ${artifactLink("attention:formats", ctx, "See the findings")}`, where: "", meta: "Format findings" })
  } as Record<string, any>)[item.type];
  if (item.type === "migration-question" || item.type === "migration-failed") return runEntry(item, ctx);
  const content = describe ? describe() : { kind: item.type, icon: "info", tone: "neutral", title: escapeHtml(item.type), text: "", where: "", meta: "" };
  return {
    row: { icon: content.icon, tone: content.tone, title: content.title, meta: escapeHtml(content.meta) },
    detail: detailSheet({ className: `note-${escapeHtml(item.type)}`, head: `${badge(content.kind)}<span class="attention-where">${content.where}</span>`, title: content.title, body: content.text ? `<p class="attention-note">${content.text}</p>` : "" })
  };
}

// A group of linked format migrations on Attention: its open points, answered on its files' pages, or its failure with the rerun of its run;
// a run that waits for a host is a problem to watch. Nothing links to the run itself, which has no page.
function runEntry(item: any, ctx: any) {
  const where = `<span class="attention-where">${whereChip(item.scope)}</span>`;
  const title = escapeHtml(groupTitle(item));
  if (item.type === "migration-question") {
    const sheet = askingSheet(item, ctx);
    return {
      row: { icon: "layers", tone: "accent", unread: true, title, meta: escapeHtml(`${plural(item.points, "open point")} · Format migration`), end: shortTime(item.askedAt) },
      detail: detailSheet({ className: "note-migration-question", head: `${sheet.head}${where}${when(item.askedAt, "attention-time gate-time")}`, title, body: sheet.body })
    };
  }
  const sheet = failedSheet(item, ctx);
  return {
    row: { icon: "warning", tone: "danger", unread: true, title: `${title} failed`, meta: escapeHtml(`${item.reason ?? "The run failed"} · Failed`), end: shortTime(item.at) },
    detail: detailSheet({ className: "note-migration-failed", head: `${sheet.head}${where}${when(item.at, "attention-time gate-time")}`, title, body: sheet.body })
  };
}

function waitingRunEntry(item: any) {
  const title = escapeHtml(`${groupTitle(item)} waits for a host`);
  return {
    row: { icon: "clock", tone: "warning", title, meta: escapeHtml(`${item.reason ?? "No host is available on this machine"} · Problem`) },
    detail: detailSheet({ className: "watch-migration-waiting", head: `${badge("Waits for a host", "warning")}<span class="attention-where">${whereChip(item.scope)}</span>`, title, body: `<p class="watch-detail run-reason">${escapeHtml(item.reason ?? "No host is available on this machine.")}</p>` })
  };
}

function recordName(path: any, ctx: any) {
  const named = ctx.describe?.(path) ?? recordLabel(path);
  return named.code ? null : named.kind;
}

// Agent-side state in Watch: its row and its detail.
function watchEntry(item: any, ctx: any) {
  if (item.type === "migration-waiting") return waitingRunEntry(item);
  const where = location(item, ctx);
  const slice = item.slice?.title ?? item.initiative?.title ?? "";
  const describe = ({
    blocked: () => ({ icon: "warning", tone: "danger", title: "The slice is blocked", meta: slice, head: badge("blocked", "danger"), text: "The slice is blocked." }),
    findings: () => ({ icon: "flask", tone: item.blocking ? "danger" : "warning", title: item.blocking ? plural(item.blocking, "blocking finding") : plural(item.unresolved, "open finding"), meta: `Review ledger · ${slice}`, head: item.blocking ? badge(plural(item.blocking, "blocking finding"), "danger") : badge(plural(item.unresolved, "open finding"), "warning"), text: artifactChip(item.path, ctx, "Open the findings board") }),
    active: () => ({ icon: "agent", tone: "info", title: `${escapeHtml(item.workers.join(", ") || "An agent")} ${item.activity === "design" ? "is designing" : "is implementing"}`, meta: `${slice}${item.label ? ` · ${item.label}` : ""}`, head: badge("active", "info"), text: `${escapeHtml(item.activity)}${item.label ? ` · ${escapeHtml(item.label)}` : ""} · ${escapeHtml(item.workers.join(", "))}` }),
    "failed-verification": () => ({ icon: "flask", tone: "danger", title: `${escapeHtml(slice)} failed verification`, meta: failedReason(item), head: badge("failed verification", "danger"), text: `${escapeHtml(failedReason(item))}${item.finishedAt ? ` · ${when(item.finishedAt)}` : ""}` }),
    "ready-to-ship": () => ({ icon: "check-circle", tone: "success", title: "Ready to ship", meta: slice, head: badge("ready to ship", "success"), text: "Every slice is done; the orchestrator records the ship decision at graduation." }),
    "record-problem": () => ({ icon: "warning", tone: "danger", title: "A record has a problem", meta: recordName(item.path, ctx) ?? "Record", head: badge("record problem", "danger"), text: `${artifactChip(item.path, ctx, recordName(item.path, ctx) ?? undefined)} ${escapeHtml(item.message)}` })
  } as Record<string, any>)[item.type];
  const row = describe ? describe() : { icon: "info", tone: "neutral", title: escapeHtml(item.type), meta: "", head: badge(item.type), text: "" };
  return {
    row: { icon: row.icon, tone: row.tone, title: row.title, meta: escapeHtml(row.meta) },
    detail: detailSheet({ className: `watch-${escapeHtml(item.type)}`, head: `${row.head}<span class="attention-where">${where}</span>`, title: row.title, body: row.text ? `<p class="watch-detail">${row.text}</p>` : "" })
  };
}

// A failed verification run's reason in words, with the number of failing tests when the run names them.
const RUN_REASONS: Record<string, any> = {
  command_failed: "The tests failed",
  timed_out: "The tests timed out",
  cancelled: "The run was cancelled",
  tracked_files_changed: "The run changed tracked files",
  frozen_tests_changed: "The frozen tests changed",
  start_content_missing: "The slice's start content is missing",
  component_boundary: "The change crossed its component's boundary"
};

export function failedReason(item: any) {
  const words = RUN_REASONS[item.reason] ?? "The run failed";
  return Number.isInteger(item.failingCount) && item.failingCount > 0 ? `${words}, ${plural(item.failingCount, "test")} failed` : words;
}

// A claim in the Watch group: who holds which slice for what, and how long it has left or since when it lapsed; it offers no action.
function claimEntry(claim: any, ctx: any) {
  const where = location({ initiative: claim.initiative, slice: { slug: claim.slug, title: claim.sliceTitle } }, ctx);
  const left = timeLeft(claim.expiresAt);
  const expired = left.expired || claim.expired;
  const doing = claim.activity === "design" ? "is designing" : "is implementing";
  const title = expired ? `${escapeHtml(claim.label)}'s claim expired` : `${escapeHtml(claim.label)} ${doing}`;
  return {
    row: { start: `<prism-claim slot="start" variant="avatar"${claimAttributes(claim)}></prism-claim>`, title, meta: `${escapeHtml(claim.sliceTitle)}${left.text ? ` · ${liveTime(claim.expiresAt, { format: "left" })}` : ""}${expired ? " · free to take" : ""}`, end: expired ? shortTime(claim.expiresAt) : "live" },
    detail: detailSheet({ className: "watch-claim", head: `${badge(expired ? "claim expired" : "working", expired ? "warning" : "info")}<span class="attention-where">${where}</span>`, title, body: `<p class="watch-detail"><prism-claim variant="strip"${claimAttributes(claim)}></prism-claim></p>` })
  };
}

function inboxRow(key: any, row: any) {
  return `<prism-inbox-item value="${escapeHtml(key)}"${row.icon && !row.start ? ` icon="${row.icon}" tone="${row.tone ?? "neutral"}"${row.tileTip ? ` tile-tip="${escapeHtml(row.tileTip)}"` : ""}` : ""}${row.unread ? " unread" : ""}${row.fresh ? " fresh" : ""}>${row.start ?? ""}${row.title}${row.meta ? `<span slot="description">${row.meta}</span>` : ""}${row.end ? `<span slot="end">${row.end}</span>` : ""}</prism-inbox-item>`;
}

// A group of the list: a label with its count and the rows to pick from.
function group(id: string, label: string, entries: any, { count = entries.length, tone = "neutral", note = "" }: any = {}) {
  if (!entries.length) return "";
  return `<section class="attention-group" aria-labelledby="attention-group-${id}">
    <h2 class="attention-group-label" id="attention-group-${id}"><span>${escapeHtml(label)}</span> <prism-badge tone="${tone}">${count}</prism-badge></h2>
    ${note ? `<p class="attention-footnote attention-group-note muted">${escapeHtml(note)}</p>` : ""}
    <prism-inbox label="${escapeHtml(label)}" data-inbox>${entries.map(({ key, row }: { key: any; row: any }) => inboxRow(key, row)).join("")}</prism-inbox>
  </section>`;
}

// The width below which the list and the picked item take turns, as the Attention stylesheet's phone rules say.
const PHONE_QUERY = "(max-width: 720px)";

// A question chosen on a filtered page opens Everything with that question picked, so it can be answered there.
let pendingSelection: any = null;

/** Selects the item of Attention's list whose key is `key` the next time Attention draws, as a page opened with `item=<key>` asks. */
export function selectItem(key: string) {
  pendingSelection = key;
}

/** Opens Attention with the question `gate` selected and its answer form shown, as another page's Answer does. */
export function openQuestion(ctx: any, gate: any) {
  if (gate) pendingSelection = `gate:${gate}`;
  ctx.openArtifact?.("attention");
}

// The filter's name and count above its items, with the way back to everything, in the page head.
function filterLine(container: any, text: string, ctx: any) {
  setPageSub(container, pageSub(escapeHtml(text), { end: '<a href="./review?artifact=attention" data-artifact="attention">Show everything</a>' }), ctx);
}

const where = (item: any) => [item.initiative?.title, item.slice?.title].filter(Boolean);

// One item of a filtered page: its kind tile, its title as a link to where it is handled, where it belongs and what it is, its kind, and its time.
function filteredItem({ kind, item }: { kind: any; item: any }, ctx: any) {
  const slice = item.slice?.title ?? "";
  const sliceRef = item.slice && item.initiative ? `slice:${item.initiative.id}/${item.slice.slug}` : null;
  const initiativeRef = item.initiative ? `initiative:${item.initiative.id}` : null;
  const plain = (...parts: any[]) => parts.filter(Boolean).map(escapeHtml).join(" · ");
  const look = ({
    gate: () => ({ icon: KIND_LOOK[item.kind]?.icon ?? "question", tone: KIND_LOOK[item.kind]?.tone ?? "info", title: escapeHtml(item.question), ref: "attention", select: `gate:${item.id}`, sub: plain(...where(item), GATE_LABELS[item.kind] ?? item.kind), chip: ["Question", "accent"], at: item.askedAt, action: "Answer" }),
    "pending-note": () => ({ icon: "document", tone: "neutral", title: escapeHtml(item.text), ref: initiativeRef, sub: plain(item.initiative?.title, "pending item"), chip: ["Question", "accent"] }),
    findings: () => ({ icon: "eye", tone: "warning", title: escapeHtml(slice), ref: ctx.hasArtifact(item.path) ? item.path : sliceRef, sub: plain(item.initiative?.title, item.blocking ? plural(item.blocking, "blocking finding") : plural(item.unresolved, "open finding")), chip: ["Finding", "warning"] }),
    "failed-verification": () => ({ icon: "flask", tone: "danger", title: `${escapeHtml(slice)} failed verification`, ref: sliceRef, sub: plain(item.initiative?.title, failedReason(item)), chip: ["Failed verification", "danger"], at: item.finishedAt }),
    blocked: () => ({ icon: "warning", tone: "danger", title: `${escapeHtml(slice)} is blocked`, ref: sliceRef, sub: plain(item.initiative?.title, "blocked slice"), chip: ["Blocked", "danger"] }),
    "ready-to-ship": () => ({ icon: "check-circle", tone: "success", title: `${escapeHtml(item.initiative.title)} is ready to ship`, ref: initiativeRef, sub: "Every slice is done", chip: ["Ready to ship", "success"] }),
    "record-problem": () => ({ icon: "warning", tone: "danger", title: `${escapeHtml(recordName(item.path, ctx) ?? "A record")} has a problem`, ref: ctx.hasArtifact(item.path) ? item.path : initiativeRef, sub: [escapeHtml(item.initiative?.title ?? ""), messageHtml(item.message ?? "")].filter(Boolean).join(" · "), chip: ["Problem", "danger"] }),
    unlisted: () => ({ icon: "roadmap", tone: "warning", title: `${escapeHtml(item.initiative.title)} is not on the roadmap`, ref: initiativeRef, sub: "It has an initiative record but no roadmap entry", chip: ["Problem", "warning"] }),
    "open-question": () => ({ icon: "roadmap", tone: "neutral", title: escapeHtml(item.text), ref: "roadmap", sub: "Open question on the roadmap", chip: ["Problem", "warning"] }),
    "roadmap-missing": () => ({ icon: "warning", tone: "warning", title: "No roadmap", ref: null, sub: "No roadmap record exists yet; ask the agent to run setup", chip: ["Problem", "warning"] }),
    "roadmap-problem": () => ({ icon: "warning", tone: "danger", title: "The roadmap has a problem", ref: "roadmap", sub: messageHtml(item.message ?? ""), chip: ["Problem", "danger"] }),
    config: () => ({ icon: "warning", tone: "warning", title: "Check the workflow settings", ref: null, sub: messageHtml(item.message ?? ""), chip: ["Problem", "warning"] }),
    "format-findings": () => ({ icon: "document", tone: "warning", title: formatTitle(item), ref: "attention:formats", sub: escapeHtml(formatSummary(item)), chip: ["Format findings", "warning"] }),
    "migration-question": () => ({ icon: "layers", tone: "accent", title: escapeHtml(groupTitle(item)), ref: groupFile(item), sub: escapeHtml(`${plural(item.points, "open point")} · Format migration`), chip: ["Question", "accent"], at: item.askedAt, action: "Answer" }),
    "migration-failed": () => ({ icon: "warning", tone: "danger", title: escapeHtml(`${groupTitle(item)} failed`), ref: groupFile(item), sub: escapeHtml(item.reason ?? "The run failed"), chip: ["Failed", "danger"], at: item.at }),
    "migration-waiting": () => ({ icon: "clock", tone: "warning", title: escapeHtml(`${groupTitle(item)} waits for a host`), ref: null, sub: escapeHtml(item.reason ?? "No host is available on this machine"), chip: ["Problem", "warning"] })
  } as Record<string, any>)[item.type]?.() ?? { icon: "info", tone: "neutral", title: escapeHtml(item.type), ref: null, sub: "", chip: [kind, "neutral"] };
  const linked = look.ref && ctx.hasArtifact(look.ref);
  const select = look.select ? ` data-attention-select="${escapeHtml(look.select)}"` : "";
  const title = linked ? `<a href="./review?artifact=${encodeURIComponent(look.ref)}" data-artifact="${escapeHtml(look.ref)}"${select}>${look.title}</a>` : look.title;
  const time = liveTime(look.at, { format: "short", slot: "time" });
  const action = linked ? `<prism-button slot="action" size="sm" data-artifact="${escapeHtml(look.ref)}"${select}>${escapeHtml(look.action ?? "Open")}</prism-button>` : "";
  return `<prism-row icon="${escapeHtml(look.icon)}" tone="${escapeHtml(look.tone)}">${title}${look.sub ? `<span slot="description">${look.sub}</span>` : ""}<prism-chip slot="kind" tone="${escapeHtml(look.chip[1])}">${escapeHtml(look.chip[0])}</prism-chip>${time}${action}</prism-row>`;
}

function bindSelection(container: any) {
  container.addEventListener("click", (event: any) => {
    const chosen = event.target.closest?.("[data-attention-select]");
    if (chosen) pendingSelection = chosen.dataset.attentionSelect;
  }, { capture: true });
}

// Attention filtered to one kind or one initiative: only its items, as rows that open where each is handled.
function renderFiltered(container: any, filter: any, ctx: any) {
  filterLine(container, `${filter.label} · ${filter.items.length} of ${filter.total} ${filter.total === 1 ? "item" : "items"}`, ctx);
  container.innerHTML = filter.items.length
    ? `<div class="prism-rows" role="list" aria-label="${escapeHtml(filter.label)}">${filter.items.map((entry: any) => filteredItem(entry, ctx)).join("")}</div>`
    : `<div class="attention-nothing">${emptyState("Nothing here waits on you", `No item of ${filter.label} needs you now.`)}</div>`;
  bindSelection(container);
  bindLinks(container, ctx);
}

// Wait for pickup badge text helper for inbox rows.
function addressedMeta(item: any, viewer: any) {
  const addressed = item?.addressed;
  if (!addressed) return "";
  if (addressed.audience === "other") return `For ${addressed.label}`;
  if (addressed.explicit && addressed.audience === "me" && item.asker?.startedBy?.name) {
    const starter = item.asker.startedBy.name;
    if (!viewer?.name || starter.toLowerCase() !== viewer.name.toLowerCase()) return `From ${starter}`;
  }
  return "";
}

function actionabilityOf(entry: any): "needs" | "problems" | "ready" {
  if (entry.source === "permission" || entry.source === "answered-waiting") return "needs";
  const item = entry.item;
  if (item.type === "gate" || item.type === "migration-question") return "needs";
  if (item.type === "ready-to-ship" || item.type === "pending-note" || item.type === "open-question") return "ready";
  if (item.type === "findings" && !item.blocking) return "ready";
  return "problems";
}

function kindGroupOf(entry: any): { id: string; label: string; tone: string } {
  if (entry.source === "permission") return { id: "permissions", label: "Permissions", tone: "warning" };
  const item = entry.item;
  if (item.type === "gate") {
    if (item.kind === "approval") return { id: "approvals", label: "Approvals", tone: "accent" };
    if (item.kind === "assistance") return { id: "assistance", label: "Action needed", tone: "warning" };
    return { id: "reviews", label: "Decisions & reviews", tone: "accent" };
  }
  if (item.type === "migration-question") return { id: "reviews", label: "Decisions & reviews", tone: "accent" };
  if (item.type === "blocked" || item.type === "failed-verification" || item.type === "migration-failed") return { id: "blockers", label: "Blockers & failures", tone: "danger" };
  if (item.type === "findings") return { id: "findings", label: "Review findings", tone: "warning" };
  return { id: "problems", label: "Problems & formats", tone: "neutral" };
}

const KIND_ORDER = ["permissions", "approvals", "reviews", "assistance", "blockers", "findings", "problems"];

function initiativeOf(item: any): { id: string; title: string } | null {
  if (item?.initiative?.id) return { id: item.initiative.id, title: item.initiative.title ?? item.initiative.id };
  if (item?.workItem?.initiative?.known && item.workItem.initiative.id) {
    return { id: item.workItem.initiative.id, title: item.workItem.initiative.title ?? item.workItem.initiative.id };
  }
  return null;
}

const entryMillis = (entry: any) => {
  const value = Date.parse(entry.at ?? "");
  return Number.isFinite(value) ? value : -Infinity;
};

function sliceBucketOf(item: any): { id: string; label: string; isInitiative: boolean } {
  const slug = item?.slice?.slug ?? item?.workItem?.slice?.slug ?? null;
  if (slug) {
    const title = item?.slice?.title ?? item?.workItem?.slice?.title ?? slug;
    return { id: `slice-${String(slug).replace(/[^a-z0-9_-]+/gi, "-")}`, label: String(title), isInitiative: false };
  }
  return { id: "slice-initiative", label: "Initiative", isInitiative: true };
}

export const WORK_INBOX_SLICE_GROUPING = Object.freeze({ value: "slice", label: "Slice", detail: "By slice" });

export function embeddedGroupingOptions(scope: { slice?: string | null; hasChildren?: boolean }) {
  const allowSlice = !scope.slice || Boolean(scope.hasChildren);
  return ATTENTION_GROUPINGS.flatMap((entry) => {
    if (entry.value === "work") return allowSlice ? [WORK_INBOX_SLICE_GROUPING] : [];
    return [entry];
  });
}

function readEmbeddedGroupBy(state: any, scope: { slice?: string | null; hasChildren?: boolean }) {
  const allowSlice = !scope.slice || Boolean(scope.hasChildren);
  const allowed = new Set(embeddedGroupingOptions(scope).map((entry) => entry.value));
  const raw = typeof state?.groupBy === "string" ? state.groupBy : readGroupBy();
  if (raw === "work") return allowSlice ? "slice" : "actionability";
  return allowed.has(raw) ? raw : "actionability";
}

function readEmbeddedAudience(state: any): "mine" | "everyone" {
  if (state?.audience === "mine" || state?.audience === "everyone") return state.audience;
  return readAudience();
}

/**
 * Group Open Attention entries by one of the supported modes:
 * actionability (default), work, slice, kind, person, or none (flat newest-first).
 */
export function groupAttentionItems(entries: any[], grouping: string = "actionability") {
  const mode = grouping === "slice" || GROUPING_VALUES.has(grouping) ? grouping : "actionability";
  if (mode === "none") {
    const sorted = [...entries].sort((left, right) => entryMillis(right) - entryMillis(left));
    return sorted.length ? [{ id: "all", label: "", tone: "neutral", entries: sorted, flat: true }] : [];
  }
  if (mode === "actionability") {
    const buckets: { id: "needs" | "problems" | "ready"; label: string; tone: string }[] = [
      { id: "needs", label: "Needs your answer", tone: "accent" },
      { id: "problems", label: "Problems & blockers", tone: "warning" },
      { id: "ready", label: "Ready & FYI", tone: "neutral" }
    ];
    return buckets
      .map((bucket) => ({ ...bucket, entries: entries.filter((entry) => actionabilityOf(entry) === bucket.id) }))
      .filter((bucket) => bucket.entries.length > 0);
  }
  if (mode === "slice") {
    const bySlice = new Map<string, { id: string; label: string; tone: string; entries: any[]; needs: number; isInitiative: boolean }>();
    for (const entry of entries) {
      const info = sliceBucketOf(entry.item);
      if (!bySlice.has(info.id)) bySlice.set(info.id, { id: info.id, label: info.label, tone: "neutral", entries: [], needs: 0, isInitiative: info.isInitiative });
      const bucket = bySlice.get(info.id)!;
      bucket.entries.push(entry);
      if (actionabilityOf(entry) === "needs") bucket.needs += 1;
    }
    return [...bySlice.values()]
      .sort((left, right) => Number(left.isInitiative) - Number(right.isInitiative) || right.needs - left.needs || right.entries.length - left.entries.length || left.label.localeCompare(right.label))
      .map(({ id, label, tone, entries: items, needs }) => ({ id, label, tone: needs > 0 ? "accent" : tone, entries: items }));
  }
  if (mode === "work") {
    const byWork = new Map<string, { id: string; label: string; tone: string; entries: any[]; needs: number; workspace: boolean }>();
    for (const entry of entries) {
      const init = initiativeOf(entry.item);
      const id = init ? `work-${init.id}` : "work-workspace";
      const label = init ? init.title : "Workspace";
      if (!byWork.has(id)) byWork.set(id, { id, label, tone: "neutral", entries: [], needs: 0, workspace: !init });
      const bucket = byWork.get(id)!;
      bucket.entries.push(entry);
      if (actionabilityOf(entry) === "needs") bucket.needs += 1;
    }
    return [...byWork.values()]
      .sort((left, right) => Number(left.workspace) - Number(right.workspace) || right.needs - left.needs || right.entries.length - left.entries.length || left.label.localeCompare(right.label))
      .map(({ id, label, tone, entries: items, needs }) => ({ id, label, tone: needs > 0 ? "accent" : tone, entries: items }));
  }
  if (mode === "kind") {
    const byKind = new Map<string, { id: string; label: string; tone: string; entries: any[] }>();
    for (const entry of entries) {
      const info = kindGroupOf(entry);
      if (!byKind.has(info.id)) byKind.set(info.id, { ...info, entries: [] });
      byKind.get(info.id)!.entries.push(entry);
    }
    return KIND_ORDER.map((id) => byKind.get(id)).filter(Boolean) as { id: string; label: string; tone: string; entries: any[] }[];
  }
  // mode === "person"
  const byPerson = new Map<string, { id: string; label: string; tone: string; entries: any[]; rank: number }>();
  for (const entry of entries) {
    const addressed = entry.item?.addressed;
    let id = "person-me";
    let label = "For you";
    let tone = "accent";
    let rank = 0;
    if (addressed?.audience === "anyone") {
      id = "person-anyone";
      label = "Anyone";
      tone = "neutral";
      rank = 1;
    } else if (addressed?.audience === "other") {
      id = `person-${String(addressed.key ?? addressed.label ?? "other").replace(/[^a-z0-9_-]+/gi, "-")}`;
      label = `For ${addressed.label}`;
      tone = "neutral";
      rank = 2;
    }
    if (!byPerson.has(id)) byPerson.set(id, { id, label, tone, entries: [], rank });
    byPerson.get(id)!.entries.push(entry);
  }
  return [...byPerson.values()]
    .sort((left, right) => left.rank - right.rank || left.label.localeCompare(right.label))
    .map(({ id, label, tone, entries: items }) => ({ id, label, tone, entries: items }));
}

function bindAddressed(container: any, ctx: any) {
  if (!ctx.actionApi) return;
  for (const picker of container.querySelectorAll("[data-gate-address]")) {
    picker.addEventListener("change", async (event: any) => {
      const target = picker.dataset.gateAddress;
      const to = event.detail?.value;
      if (!target || !to) return;
      const result = await ctx.actionApi.apply({ action: "gate.address", target, input: { to }, revision: null });
      if (result.status === 200) {
        const display = result.json?.addressedTo?.kind === "anyone" ? "Anyone" : (result.json?.addressedTo?.name ?? to);
        ctx.showToast?.(`Addressed to ${display}.`);
        ctx.rerender();
        return;
      }
      ctx.showToast?.(result.json?.reason ?? result.json?.message ?? "Could not change who this question is addressed to.");
    });
  }
}

function wireSplitPane(container: any, ctx: any, selected: any) {
  const inbox = container.querySelector(".attention-inbox");
  const lists = [...container.querySelectorAll("[data-inbox]")];
  const show = (key: any) => {
    ctx.state.selected = key;
    for (const list of lists) list.value = key;
    for (const sheet of container.querySelectorAll("[data-detail]")) sheet.hidden = sheet.dataset.detail !== key;
  };
  show(selected);
  for (const list of lists) {
    list.addEventListener("prism-select", (event: any) => {
      show(event.detail.value);
      // On a phone the list and the detail take turns, so picking an item shows its detail.
      if (inbox && inbox.dataset.pane === "list") {
        ctx.state.pane = inbox.dataset.pane = "detail";
        container.querySelector(".attention-detail")?.scrollIntoView?.({ block: "nearest" });
      }
    });
  }
  container.querySelector("[data-attention-back]")?.addEventListener("click", () => {
    if (inbox) ctx.state.pane = inbox.dataset.pane = "list";
    lists.find((list) => list.value)?.focus();
  });
}

const gateLookupKey = (item: any) => `${item?.initiative?.id ?? ""}/${item?.target ?? ""}/${item?.id ?? ""}`;

function buildAnsweredRows(data: any, ctx: any) {
  const payload = Array.isArray(data) ? { answered: data, taken: [], notTaken: [], earlier: [], shippedGates: [] } : (data ?? {});
  const answeredThisWeek = payload.answered ?? [];
  const takenList = payload.taken ?? [];
  const takenByKey = new Map<string, any>(takenList.map((item: any) => [gateLookupKey(item), item]));
  const notTakenItems = payload.notTaken ?? [];
  const earlierItems = payload.earlier ?? [];
  const shippedItems = payload.shippedGates ?? [];

  // Show taken answers and closed/withdrawn entries from the last 7 days (untaken <7d stay in Open until picked up).
  const weekRows: any[] = [];
  const seenWeek = new Set<string>();
  for (const entry of answeredThisWeek) {
    const rich = takenByKey.get(gateLookupKey(entry));
    const withdrawn = isWithdrawn(entry);
    const closed = Boolean(entry.closedAt);
    if (!rich && !closed && !withdrawn && !entry.taken) continue;
    const keyId = gateLookupKey(entry);
    if (seenWeek.has(keyId)) continue;
    seenWeek.add(keyId);
    if (rich) {
      weekRows.push({
        key: `answered:${rich.id}`,
        row: { icon: "check", tone: rich.answer?.choice === "request-changes" ? "danger" : "success", tileTip: "Answered", title: escapeHtml(rich.question), meta: escapeHtml(`${choiceLabel(rich, rich.answer.choice)} · taken by ${takenName(rich.taken)}`), end: shortTime(rich.taken.at) },
        detail: answeredDetail(rich, ctx)
      });
    } else {
      const answered = Boolean(entry.answer) && !withdrawn;
      const metaParts = [
        GATE_LABELS[entry.kind] ?? entry.kind,
        withdrawn ? "Withdrawn" : answered ? `${choiceLabel(entry, entry.answer.choice)}${entry.taken ? ` · taken by ${takenName(entry.taken)}` : ""}` : "Closed by the agent"
      ];
      weekRows.push({
        key: `closed:${entry.id}`,
        row: { icon: answered ? "check" : "close", tone: answered ? (entry.answer?.choice === "request-changes" ? "danger" : "success") : "neutral", tileTip: withdrawn ? "Withdrawn" : answered ? "Answered" : "Closed", title: escapeHtml(entry.question), meta: escapeHtml(metaParts.filter(Boolean).join(" · ")), end: shortTime(entry.closedAt ?? entry.at) },
        detail: closedDetail(entry, ctx)
      });
    }
  }
  const notTakenRows = notTakenItems.map((item: any) => ({
    key: `not-taken:${item.id}`,
    row: { icon: "clock", tone: "warning", tileTip: "Not taken", title: escapeHtml(item.question), meta: escapeHtml(`${choiceLabel(item, item.answer.choice)} · no session took the answer`), end: shortTime(item.answer.answeredAt) },
    detail: answeredDetail({ ...item, notTaken: true }, ctx)
  }));
  const earlierRows = earlierItems
    .filter((item: any) => !seenWeek.has(gateLookupKey(item)))
    .map((item: any) => ({
      key: `closed:${item.id}`,
      row: { icon: KIND_LOOK[item.kind]?.icon ?? "question", tone: "neutral", tileTip: GATE_LABELS[item.kind] ?? item.kind, title: escapeHtml(item.question), meta: escapeHtml([GATE_LABELS[item.kind] ?? item.kind, isWithdrawn(item) ? "Withdrawn" : item.answer ? choiceLabel(item, item.answer.choice) : item.resolution?.outcome === "answered" && item.resolution.choice ? choiceLabel(item, item.resolution.choice) : "Closed by the agent"].join(" · ")), end: shortTime(item.closedAt) },
      detail: closedDetail(item, ctx)
    }));
  const shippedRows = shippedItems.map((item: any) => ({
    key: `shipped:${item.id}`,
    row: { icon: KIND_LOOK[item.kind]?.icon ?? "question", tone: "neutral", tileTip: GATE_LABELS[item.kind] ?? item.kind, title: escapeHtml(item.question), meta: escapeHtml([GATE_LABELS[item.kind] ?? item.kind, "Cannot be answered", item.slice?.title ?? item.initiative?.title ?? item.artifact?.path].filter(Boolean).join(" · ")), end: shortTime(item.askedAt) },
    detail: gateDetail(item, ctx)
  }));
  const total = weekRows.length + notTakenRows.length + earlierRows.length + shippedRows.length;
  return { weekRows, notTakenRows, earlierRows, shippedRows, total };
}

// Answered & closed: split-pane view holding taken answers & recently closed (last 7 days), Not taken (>7d), Earlier closed, and Shipped.
function renderAnsweredInbox(container: any, data: any, ctx: any, { embedded = false, viewSwitch = "", onViewChange = null }: { embedded?: boolean; viewSwitch?: string; onViewChange?: ((view: string) => void) | null } = {}) {
  const { weekRows, notTakenRows, earlierRows, shippedRows, total } = buildAnsweredRows(data, ctx);
  if (!embedded) filterLine(container, `Answered & closed · ${plural(total, "item")}`, ctx);
  if (!total) {
    const empty = `<div class="attention-nothing">${emptyState("Nothing answered this week", "No question was answered or closed in the last 7 days.")}</div>`;
    if (embedded && viewSwitch) {
      container.innerHTML = `<div class="attention-inbox is-embedded" data-pane="list"><div class="attention-list" aria-label="Answered and closed questions"><div class="attention-list-controls">${viewSwitch}</div><div class="attention-list-body">${empty}</div></div></div>`;
      container.querySelector("[data-inbox-view]")?.addEventListener("change", (event: any) => {
        const value = event.detail?.value;
        if ((value === "open" || value === "answered") && onViewChange) onViewChange(value);
      });
    } else {
      container.innerHTML = empty;
    }
    return;
  }
  const all = [...weekRows, ...notTakenRows, ...earlierRows, ...shippedRows];
  if (!all.some((entry) => entry.key === ctx.state.selected)) ctx.state.selected = all[0].key;
  ctx.state.pane ??= typeof matchMedia === "function" && matchMedia(PHONE_QUERY).matches ? "list" : "detail";
  const selected = ctx.state.selected;
  const controls = embedded && viewSwitch ? `<div class="attention-list-controls">${viewSwitch}</div>` : "";
  container.innerHTML = `
    <div class="attention-inbox${embedded ? " is-embedded" : ""}" data-pane="${ctx.state.pane}">
      <div class="attention-list" aria-label="Answered and closed questions">
        ${controls}
        <div class="attention-list-body">
          ${weekRows.length ? group("answered", "Answered in the last 7 days", weekRows, { tone: "success" }) : `<div class="attention-nothing">${emptyState("Nothing answered this week", "No question was answered or closed in the last 7 days.")}</div>`}
          ${group("not-taken", "Not taken", notTakenRows, { tone: "warning", note: "Answered more than 7 days ago, and no session is known to have taken the answer." })}
          ${earlierRows.length ? `<prism-disclosure class="attention-earlier" summary="${escapeHtml(`Earlier closed · ${earlierRows.length}`)}"${earlierRows.some((entry: any) => entry.key === selected) || ctx.state.earlierOpen ? " open" : ""}><prism-inbox label="Earlier closed" data-inbox>${earlierRows.map(({ key, row }: any) => inboxRow(key, row)).join("")}</prism-inbox></prism-disclosure>` : ""}
          ${shippedRows.length ? `<prism-disclosure class="attention-shipped" summary="${escapeHtml(`Shipped · ${shippedRows.length}`)}"${shippedRows.some((entry: any) => entry.key === selected) || ctx.state.shippedOpen ? " open" : ""}><p class="attention-footnote attention-group-note muted">These questions were left open when their initiative shipped, so they can no longer be answered.</p><prism-inbox label="Shipped" data-inbox>${shippedRows.map(({ key, row }: any) => inboxRow(key, row)).join("")}</prism-inbox></prism-disclosure>` : ""}
        </div>
      </div>
      <div class="attention-detail">
        <prism-button class="attention-back" variant="ghost" size="sm" data-attention-back><prism-icon name="chevron-left" size="sm"></prism-icon>All items <prism-badge tone="neutral">${total}</prism-badge></prism-button>
        ${all.map((entry) => `<section class="attention-sheet" data-detail="${escapeHtml(entry.key)}"${entry.key === selected ? "" : " hidden"}>${entry.detail}</section>`).join("")}
      </div>
    </div>`;
  wireSplitPane(container, ctx, selected);
  container.querySelector("[data-inbox-view]")?.addEventListener("change", (event: any) => {
    const value = event.detail?.value;
    if ((value === "open" || value === "answered") && onViewChange) onViewChange(value);
  });
  container.querySelector(".attention-earlier")?.addEventListener("toggle", (event: any) => {
    ctx.state.earlierOpen = event.detail.open;
  });
  container.querySelector(".attention-shipped")?.addEventListener("toggle", (event: any) => {
    ctx.state.shippedOpen = event.detail.open;
  });
  bindLinks(container, ctx);
  const actionLists = mountGateActions(container, ctx);
  bindDocuments(container, ctx);
  return ctx.redrawing ? undefined : Promise.all(actionLists.map((list: any) => list.loaded));
}

function renderAnswered(container: any, data: any, ctx: any) {
  return renderAnsweredInbox(container, data, ctx);
}

// Activity log: recent actions applied from the review app, newest first, updated live.
function renderActivity(container: any, data: any, ctx: any) {
  const recent = data?.recentChanges ?? [];
  filterLine(container, `Activity log · ${plural(recent.length, "recent action")}`, ctx);
  container.innerHTML = `<div class="attention-activity-page"><div class="recent-changes-sheet" data-recent-changes>${recent.length ? `<ul class="recent-changes">${recent.map((entry: any) => changeHtml(entry, ctx)).join("")}</ul>` : emptyState("No changes yet", "No one changed settings, answered a question, or rebuilt an index from the review app yet.")}</div></div>`;
  bindLinks(container, ctx);
  const questions = new Map<string, string>(Object.entries(data?.questions ?? {}));
  followChanges(container, ctx, questions);
}

// A format item's title and the line that says how many of its files keep an earlier Prism format.
const formatTitle = (item: any) => `${escapeHtml(item.label)} · ${escapeHtml(plural(item.count, "file"))} ${item.count === 1 ? "breaks" : "break"} the format`;
const formatSummary = (item: any) => item.earlier ? `${item.earlier} of them ${item.earlier === 1 ? "keeps" : "keep"} an earlier Prism format.` : "None of them keeps a Prism format.";

// The action of a nonconforming artifact's format migration: run a failed one again, or answer one that asks on the file's own page; one that runs or waits offers none.
function migrationAction(artifact: any) {
  const migration = artifact.migration;
  if (!migration?.run) return "";
  if (migration.status === "failed") return `<prism-button slot="action" size="sm" data-migration-rerun="${escapeHtml(migration.run)}">Run again</prism-button>`;
  if (migration.status === "asking") return `<prism-button slot="action" size="sm" data-artifact="${escapeHtml(artifact.path)}">Answer</prism-button>`;
  return "";
}

// One nonconforming artifact: its path with its format mark, the scope that holds it, each broken rule with its message and line, and its migration's action.
function formatArtifact(artifact: any) {
  const scope = artifact.scope?.label ?? null;
  const mark = formatBadge({ rules: [...new Set((artifact.findings ?? []).map((finding: any) => finding.rule))].sort(), findings: artifact.findings ?? [] });
  const earlier = artifact.earlierFormat ? `Keeps format version ${artifact.earlierFormat.version}` : "Keeps no Prism format";
  return `<prism-row wrap icon="document" tone="warning"><span data-code-subject>${escapeHtml(artifact.path)}</span> ${mark}<span slot="description">${escapeHtml(earlier)} · ${plural((artifact.findings ?? []).length, "finding")}</span><span slot="detail">${findingsList(artifact.findings)}</span><prism-chip slot="kind"${scope ? ' tip="The record store scope that holds this file"' : ' tip="A file in this checkout"'}>${escapeHtml(scope ? `Scope ${scope}` : "Checkout")}</prism-chip>${migrationAction(artifact)}</prism-row>`;
}

function formatGroup(label: string, note: string, artifacts: any[]) {
  if (!artifacts.length) return "";
  return `<section class="format-group"><h4 class="format-group-label label-caps"><span>${escapeHtml(label)}</span> <prism-badge tone="warning">${artifacts.length}</prism-badge></h4><p class="format-group-note muted">${escapeHtml(note)}</p><div class="prism-rows" role="list" aria-label="${escapeHtml(label)}">${artifacts.map(formatArtifact).join("")}</div></section>`;
}

// A format's panel: its count and its artifacts by kind of break.
function formatPanel(entry: any) {
  const earlier = entry.artifacts.filter((artifact: any) => artifact.earlierFormat);
  const foreign = entry.artifacts.filter((artifact: any) => !artifact.earlierFormat);
  return `<prism-panel class="view-section format-panel" heading="${escapeHtml(entry.label)}" level="3" eyebrow="${escapeHtml(`Format version ${entry.version} · ${plural(entry.count, "file")} to look at`)}">
    ${formatGroup("Earlier Prism format", `These files keep an earlier version of the format; a format migration brings them to version ${entry.version}.`, earlier)}
    ${formatGroup("No Prism format", "These files keep no version of the format; a format migration rewrites them into it, keeping every statement.", foreign)}
  </prism-panel>`;
}

// The format findings page: every format whose files break it.
// A failed format migration run runs again from its sheet or its file's format finding, after the person confirms it.
function bindReruns(container: any, ctx: any) {
  for (const button of container.querySelectorAll("[data-migration-rerun]")) {
    button.addEventListener("click", async () => {
      button.toggleAttribute("disabled", true);
      if (await rerunRun(ctx, button.dataset.migrationRerun)) ctx.rerender();
      else button.toggleAttribute("disabled", false);
    });
  }
}

function renderFormats(container: any, data: any, ctx: any) {
  const filter = data.filter;
  filterLine(container, `${filter.label} · ${filter.items.length} of ${filter.total} ${filter.total === 1 ? "item" : "items"}`, ctx);
  const shown = (data.formats ?? []).filter((entry: any) => entry.count);
  container.innerHTML = shown.length
    ? `<div class="format-panels">${shown.map(formatPanel).join("")}</div>`
    : `<div class="attention-nothing">${emptyState("Every file keeps its format", "No requirement, decision, glossary, or feature file breaks its Prism format.")}</div>`;
  bindLinks(container, ctx);
  bindReruns(container, ctx);
}

function buildOpenEntries(data: any, ctx: any, viewer: any, people: any[]) {
  const sent = (ctx.state.sentAnswers ??= {});
  const permissions = data.permissions ?? [];
  const permissionDrafts = (ctx.state.permissionDrafts ??= {});
  const untakenAnswered = (data.answered ?? []).filter((item: any) => !item.taken);
  for (const item of untakenAnswered) if (sent[item.id]) sent[item.id].shown = true;

  const timeOf = (item: any) => item.type === "gate" || item.type === "migration-question" ? item.askedAt : item.type === "migration-failed" ? item.at : null;
  const millis = (at: any) => { const value = Date.parse(at ?? ""); return Number.isFinite(value) ? value : -Infinity; };

  // Build unified Open entries: permissions, needsYou, untaken answered gates (in place with spinner), and actionable watch items (excluding active & claims).
  const openEntries: any[] = [
    ...permissions.map((item: any) => ({
      key: `permission:${item.id}`,
      source: "permission",
      at: item.askedAt ?? null,
      item,
      row: { icon: "lock", tone: "warning", unread: true, title: escapeHtml(item.action), meta: escapeHtml(["Permission", sessionPlace(item.initiative, item.host)].filter(Boolean).join(" · ")), end: shortTime(item.askedAt) },
      detail: permissionDetail(item, permissionDrafts[item.id] ?? {})
    })),
    ...(data.needsYou ?? []).map((item: any, index: number) => {
      if (item.type !== "gate") {
        // A run's question keeps its key across listings, `run:<run id>/<group id>`, since the desktop app's notification opens it by that key.
        return { key: item.type === "migration-question" ? `run:${item.run}/${item.group}` : `note:${index}`, source: "note", at: timeOf(item), item, ...noteEntry(item, ctx) };
      }
      const forMeta = addressedMeta(item, viewer);
      const row = item.launch && item.kind === "assistance"
        ? { icon: "question", tone: "info", tileTip: NO_RESULT_CHIP, unread: true, title: escapeHtml(item.question), meta: escapeHtml([NO_RESULT_CHIP, sessionPlace(item.initiative, item.launch.host), forMeta].filter(Boolean).join(" · ")), end: shortTime(item.askedAt) }
        : { icon: KIND_LOOK[item.kind]?.icon ?? "question", tone: KIND_LOOK[item.kind]?.tone ?? "neutral", tileTip: GATE_LABELS[item.kind] ?? item.kind, unread: true, title: escapeHtml(item.question), meta: escapeHtml([GATE_LABELS[item.kind] ?? item.kind, liveHolder(item) ? `${item.claim.label} is waiting on your answer` : item.slice?.title ?? item.initiative?.title ?? item.artifact?.path, forMeta].filter(Boolean).join(" · ")), end: shortTime(item.askedAt) };
      return {
        key: `gate:${item.id}`,
        source: "gate",
        at: item.askedAt ?? null,
        item,
        row,
        // An answered question waits here again only while its continuation failed, so it shows its answer with why and Try again.
        detail: item.answer ? answeredDetail(item, ctx) : gateDetail(item, ctx, people)
      };
    }),
    ...untakenAnswered.map((item: any) => ({
      key: `gate:${item.id}`,
      source: "answered-waiting",
      at: item.askedAt ?? null,
      item,
      row: { icon: "check", tone: "success", tileTip: "Answered", fresh: sent[item.id] && !sent[item.id].shown, title: escapeHtml(item.question), meta: escapeHtml([`${choiceLabel(item, item.answer.choice)} · ${answeredState(item)}`, addressedMeta(item, viewer)].filter(Boolean).join(" · ")), end: answeredEnd(item) },
      detail: answeredDetail(item, ctx)
    })),
    ...(data.watch ?? [])
      .filter((item: any) => item.type !== "active")
      .map((item: any, index: number) => ({ key: `watch:${index}`, source: "watch", at: item.finishedAt ?? item.at ?? null, item, ...watchEntry(item, ctx) }))
  ];

  // Sort timed entries newest first (keeping untaken answered gates at their askedAt position), with untimed items following.
  openEntries.sort((left, right) => {
    const lt = left.at !== null;
    const rt = right.at !== null;
    if (lt !== rt) return lt ? -1 : 1;
    if (lt && rt) return millis(right.at) - millis(left.at);
    return 0;
  });
  return openEntries;
}

function renderOpenInbox(
  container: any,
  data: any,
  ctx: any,
  {
    embedded = false,
    grouping = readGroupBy(),
    groupingOptions = ATTENTION_GROUPINGS,
    audience = readAudience(),
    viewSwitch = "",
    onViewChange = null,
    onGroupChange = null,
    onAudienceChange = null,
    openEntries: providedEntries = null
  }: {
    embedded?: boolean;
    grouping?: string;
    groupingOptions?: readonly { value: string; label: string; detail: string }[];
    audience?: "mine" | "everyone";
    viewSwitch?: string;
    onViewChange?: ((view: string) => void) | null;
    onGroupChange?: ((value: string) => void) | null;
    onAudienceChange?: ((value: "mine" | "everyone") => void) | null;
    openEntries?: any[] | null;
  } = {}
) {
  const people = data.people ?? [];
  const viewer = data.viewer ?? null;
  const openEntries = providedEntries ?? buildOpenEntries(data, ctx, viewer, people);

  const otherItems = openEntries.filter((entry) => entry.item?.addressed?.audience === "other");
  const showAudience = people.length > 1 || otherItems.length > 0;
  const visibleEntries = showAudience && audience === "mine"
    ? openEntries.filter((entry) => entry.item?.forMe !== false && entry.item?.addressed?.audience !== "other")
    : openEntries;
  const mineCount = openEntries.length - otherItems.length;
  const hiddenOthers = showAudience && audience === "mine" ? otherItems.length : 0;

  const groups = groupAttentionItems(visibleEntries, grouping);
  const all = groups.flatMap((entry) => entry.entries);
  if (all.length && !all.some((entry) => entry.key === ctx.state.selected)) ctx.state.selected = all[0].key;
  ctx.state.pane ??= typeof matchMedia === "function" && matchMedia(PHONE_QUERY).matches ? "list" : "detail";
  const selected = all.length ? ctx.state.selected : null;

  const groupPicker = `<prism-menu-picker label="Group by" heading="Group items by" value="${escapeHtml(grouping)}" data-attention-group>
    <prism-icon slot="icon" name="layers" size="xs"></prism-icon>
    <prism-menu-group label="Group by">
      ${groupingOptions.map((option) => `<prism-menu-item type="radio" value="${option.value}" data-display="${escapeHtml(option.label)}"${option.value === grouping ? " checked" : ""}>${escapeHtml(option.label)}<span slot="detail">${escapeHtml(option.detail)}</span></prism-menu-item>`).join("")}
    </prism-menu-group>
  </prism-menu-picker>`;
  const audienceSwitch = showAudience
    ? `<prism-segmented label="Show items for" value="${audience}" data-attention-audience>
        <span value="mine">${escapeHtml(otherItems.length ? `Mine (${mineCount})` : "Mine")}</span>
        <span value="everyone">${escapeHtml(otherItems.length ? `Everyone (${openEntries.length})` : "Everyone")}</span>
      </prism-segmented>`
    : "";
  const hiddenNote = grouping === "person" && hiddenOthers > 0
    ? `<p class="attention-footnote attention-group-note muted">${escapeHtml(plural(hiddenOthers, "item"))} addressed to teammates hidden. Switch to Everyone to see them.</p>`
    : "";

  const listMarkup = !all.length
    ? `<div class="attention-nothing">${emptyState("Nothing is waiting on you", hiddenOthers > 0 ? `${plural(hiddenOthers, "item")} addressed to teammates. Switch to Everyone to view.` : "Questions an agent asks during an orchestrated run appear here.")}</div>`
    : groups.map((bucket: any) => bucket.flat
      ? `<prism-inbox label="Open items" data-inbox>${bucket.entries.map(({ key, row }: any) => inboxRow(key, row)).join("")}</prism-inbox>`
      : group(bucket.id, bucket.label, bucket.entries, { tone: bucket.tone })
    ).join("");

  const foot = embedded
    ? ""
    : `<div class="attention-list-foot">
            <p class="attention-footnote muted">The orchestrator records a question here while it waits on you during an orchestrated run. Direct skill runs, such as ideate or roadmap, still ask only in the conversation.</p>
          </div>`;

  container.innerHTML = `
    <div class="attention-inbox${embedded ? " is-embedded" : ""}" data-pane="${ctx.state.pane}">
      <div class="attention-list" aria-label="Items that need you">
        <div class="attention-list-controls">
          ${embedded && viewSwitch ? viewSwitch : ""}
          ${groupPicker}
          ${audienceSwitch}
        </div>
        <div class="attention-list-body">
          ${hiddenNote}
          ${listMarkup}
          ${foot}
        </div>
      </div>
      <div class="attention-detail">
        <prism-button class="attention-back" variant="ghost" size="sm" data-attention-back><prism-icon name="chevron-left" size="sm"></prism-icon>All items <prism-badge tone="accent">${all.length}</prism-badge></prism-button>
        ${all.map((entry) => `<section class="attention-sheet" data-detail="${escapeHtml(entry.key)}"${entry.key === selected ? "" : " hidden"}>${entry.detail}</section>`).join("")}
      </div>
    </div>`;

  if (!embedded) {
    // The page head carries the summary, beside the title, as figures that read on one line.
    const waitingGates = openEntries.filter((entry) => entry.source === "permission" || (entry.source === "gate" && entry.item?.forMe !== false && entry.item?.addressed?.audience !== "other") || entry.item?.type === "migration-question").length;
    const problemCount = visibleEntries.filter((entry) => actionabilityOf(entry) === "problems").length;
    const readyCount = visibleEntries.filter((entry) => actionabilityOf(entry) === "ready").length;
    const head = container.parentElement?.querySelector(".artifact-header");
    if (head) {
      head.querySelector(".attention-stats")?.remove();
      head.insertAdjacentHTML("beforeend", `<div class="attention-stats">
      ${stat(`${waitingGates === 1 ? "question waits" : "questions wait"} on you`, String(waitingGates), { tone: waitingGates ? "accent" : "success", attributes: ' layout="inline"' })}
      ${stat(`${problemCount === 1 ? "problem & blocker" : "problems & blockers"}`, String(problemCount), { tone: problemCount ? "warning" : "neutral", attributes: ' layout="inline"' })}
      ${stat("ready & FYI", String(readyCount), { attributes: ' layout="inline"' })}
    </div>`);
    }
  }

  wireSplitPane(container, ctx, selected);
  container.querySelector("[data-inbox-view]")?.addEventListener("change", (event: any) => {
    const value = event.detail?.value;
    if ((value === "open" || value === "answered") && onViewChange) onViewChange(value);
  });
  container.querySelector("[data-attention-group]")?.addEventListener("change", (event: any) => {
    const value = event.detail?.value;
    if (onGroupChange) {
      onGroupChange(value);
      return;
    }
    if (!GROUPING_VALUES.has(value)) return;
    void setPreference("attention.groupBy", value).catch(() => ctx.showToast?.("The grouping changed here, but the review app could not store the choice."));
    ctx.rerender();
  });
  container.querySelector("[data-attention-audience]")?.addEventListener("change", (event: any) => {
    const value = event.detail?.value;
    if (value !== "mine" && value !== "everyone") return;
    if (onAudienceChange) {
      onAudienceChange(value);
      return;
    }
    void setPreference("attention.audience", value).catch(() => ctx.showToast?.("The filter changed here, but the review app could not store the choice."));
    ctx.rerender();
  });
  bindLinks(container, ctx);
  bindAddressed(container, ctx);
  const gates = (data.needsYou ?? []).filter((item: any) => item.type === "gate");
  // The page is built out of sight and shows once drawn, so it waits for the first listing of each question's answer, Withdraw, and Continue,
  // which would otherwise move the page under the person when they arrive.
  const actionLists = [...mountAnswers(container, ctx, gates), ...mountGateActions(container, ctx)];
  bindReruns(container, ctx);
  bindPermissions(container, ctx);
  bindArchiveSession(container, ctx);
  bindDocuments(container, ctx);
  // An approval card shows its open-note count as it arrives, so the page waits for it as it waits for the answer forms.
  const noteCounts = showOpenNotes(container);
  // A redraw of Attention over itself does not wait, since the page built out of sight would lie beside the page showing, with the same forms,
  // for as long as a listing takes to read; a Withdraw or Continue that a redraw adds shows in place once read.
  return ctx.redrawing ? undefined : Promise.all([...actionLists.map((list: any) => list.loaded), noteCounts]);
}

export function render(container: any, entity: any, ctx: any) {
  if (entity.ref === "attention:formats" && entity.data.filter) return renderFormats(container, entity.data, ctx);
  if (entity.data.filter) return renderFiltered(container, entity.data.filter, ctx);
  if (entity.ref === "attention:answered") return renderAnswered(container, entity.data, ctx);
  if (entity.ref === "attention:activity") return renderActivity(container, entity.data, ctx);
  if (pendingSelection) {
    ctx.state.selected = pendingSelection;
    ctx.state.pane = "detail";
    pendingSelection = null;
  }
  return renderOpenInbox(container, entity.data, ctx);
}

function answeredPayload(data: any) {
  return {
    answered: data.answeredThisWeek ?? [],
    taken: (data.answered ?? []).filter((item: any) => Boolean(item.taken)),
    notTaken: data.notTaken ?? [],
    earlier: data.earlier ?? [],
    shippedGates: data.shippedGates ?? []
  };
}

/**
 * Renders the work-item-scoped Inbox (Open / Answered & closed) into `container` using a fresh
 * child wrapper on every draw so delegated listeners never accumulate across refreshes.
 */
export function renderWorkInbox(
  container: any,
  data: any,
  ctx: any,
  scope: { initiative: string; slice?: string | null; hasChildren?: boolean; shipped?: boolean }
) {
  const surface = container.ownerDocument.createElement("div");
  surface.className = "work-inbox-surface";
  container.replaceChildren(surface);

  const viewer = data?.viewer ?? null;
  const people = data?.people ?? [];
  const openEntries = buildOpenEntries(data ?? {}, ctx, viewer, people);
  const resolvedData = answeredPayload(data ?? {});
  const resolvedTotal = buildAnsweredRows(resolvedData, ctx).total;
  const openTotal = openEntries.length;

  if (openTotal === 0 && resolvedTotal === 0) {
    surface.innerHTML = `<div class="attention-nothing">${emptyState("Nothing here yet", scope.slice ? "Questions, blockers, and findings for this slice appear here." : "Questions, blockers, and findings for this initiative appear here.")}</div>`;
    return;
  }

  const state = (ctx.state ??= {});
  const view: "open" | "answered" = state.view === "open" || state.view === "answered"
    ? state.view
    : (scope.shipped && openTotal === 0 && resolvedTotal > 0 ? "answered" : "open");
  state.view = view;

  const viewSwitch = `<prism-segmented label="Inbox view" value="${view}" data-inbox-view>
    <span value="open">${escapeHtml(`Open (${openTotal})`)}</span>
    <span value="answered">${escapeHtml(`Answered & closed (${resolvedTotal})`)}</span>
  </prism-segmented>`;

  const redraw = () => renderWorkInbox(container, data, ctx, scope);
  const onViewChange = (next: string) => {
    if (next !== "open" && next !== "answered") return;
    if (state.view === next) return;
    state.view = next;
    state.selected = null;
    redraw();
  };

  if (view === "answered") {
    return renderAnsweredInbox(surface, resolvedData, ctx, { embedded: true, viewSwitch, onViewChange });
  }

  const groupingOptions = embeddedGroupingOptions(scope);
  const allowedGroupings = new Set(groupingOptions.map((entry) => entry.value));
  const grouping = readEmbeddedGroupBy(state, scope);
  const audience = readEmbeddedAudience(state);

  return renderOpenInbox(surface, data ?? {}, ctx, {
    embedded: true,
    grouping,
    groupingOptions,
    audience,
    viewSwitch,
    openEntries,
    onViewChange,
    onGroupChange: (value: string) => {
      if (!allowedGroupings.has(value)) return;
      state.groupBy = value;
      if (GROUPING_VALUES.has(value)) {
        void setPreference("attention.groupBy", value).catch(() => ctx.showToast?.("The grouping changed here, but the review app could not store the choice."));
      }
      redraw();
    },
    onAudienceChange: (value: "mine" | "everyone") => {
      state.audience = value;
      void setPreference("attention.audience", value).catch(() => ctx.showToast?.("The filter changed here, but the review app could not store the choice."));
      redraw();
    }
  });
}

/**
 * Fetches `/api/work-attention` for an initiative or slice, keeps its Inbox tab badge updated,
 * renders into `pane` when active, and refreshes on `prism:poll` without disrupting open overlays.
 */
export function mountWorkInbox({
  pane,
  badge,
  initiative,
  slice = null,
  hasChildren = false,
  shipped = false,
  ctx,
  isActive
}: {
  pane: any;
  badge: any;
  initiative: string;
  slice?: string | null;
  hasChildren?: boolean;
  shipped?: boolean;
  ctx: any;
  isActive: () => boolean;
}) {
  const url = `./api/work-attention?initiative=${encodeURIComponent(initiative)}${slice ? `&slice=${encodeURIComponent(slice)}` : ""}`;
  const state = (ctx.state.inbox ??= {});
  const scope = { initiative, slice, hasChildren, shipped };
  let data: any = null;
  let lastSnapshot = "";
  let renderedSnapshot = "";
  let inFlight: Promise<void> | null = null;
  let fetchError: any = null;

  const updateBadge = (count: number) => {
    if (!badge) return;
    const shown = Number.isFinite(count) && count > 0 ? count : 0;
    badge.textContent = String(shown);
    badge.hidden = shown === 0;
  };

  const hasOpenOverlay = () => Boolean(pane?.querySelector?.("prism-popover[open], prism-menu[open], prism-dialog[open]"));

  const subCtx: any = {
    ...ctx,
    state,
    redrawing: true,
    rerender: () => {
      lastSnapshot = "";
      renderedSnapshot = "";
      void fetchAndRender({ forceRender: true });
      ctx.rerender?.();
    }
  };

  const draw = () => {
    if (!pane || !isActive()) return;
    if (data) {
      renderedSnapshot = lastSnapshot;
      renderWorkInbox(pane, data, subCtx, scope);
      return;
    }
    if (fetchError) {
      pane.innerHTML = `<p class="error">${escapeHtml(fetchError?.message ?? String(fetchError))}</p>`;
    }
  };

  const fetchAndRender = async ({ forceRender = false, fromPoll = false }: { forceRender?: boolean; fromPoll?: boolean } = {}) => {
    if (typeof ctx.fetchJson !== "function") {
      fetchError = new Error("The inbox cannot be read here.");
      if (isActive()) draw();
      return;
    }
    if (inFlight) return inFlight;
    const run = (async () => {
      try {
        const next = await ctx.fetchJson(url);
        if (pane && pane.isConnected === false) return;
        const snapshot = JSON.stringify(next);
        fetchError = null;
        data = next;
        updateBadge(next?.gateCount ?? 0);
        if (isActive() && (forceRender || (snapshot !== renderedSnapshot && (!fromPoll || !hasOpenOverlay())))) {
          lastSnapshot = snapshot;
          draw();
        } else {
          lastSnapshot = snapshot;
        }
      } catch (error: any) {
        if (fromPoll) return;
        fetchError = error;
        if (isActive() && !data) draw();
      }
    })();
    inFlight = run.finally(() => { inFlight = null; });
    return inFlight;
  };

  const onPoll = () => {
    if (!pane?.isConnected) {
      document.removeEventListener("prism:poll", onPoll);
      return;
    }
    void fetchAndRender({ fromPoll: true });
  };
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("prism:poll", onPoll);
  }

  void fetchAndRender({ forceRender: isActive() });

  return {
    show: () => {
      if (data && lastSnapshot !== renderedSnapshot) draw();
      else if (data && !pane.querySelector(".work-inbox-surface")) draw();
      else if (!data) void fetchAndRender({ forceRender: true });
    }
  };
}
