// The kit's catalog: the design values first, then one entry per element of KIT_ELEMENTS with its purpose, options, states, keys, and live specimens.
// The toolbar and the query `?theme=light|dark&density=compact|comfortable&width=narrow|wide` set the catalog's theme, density, and width without storing them;
// without them the catalog follows the stored preferences.
import { KIT_ELEMENTS } from "./kit.js";
import { applyPreferences, currentPreferences, loadPreferences } from "./preferences.js";
import { escapeHtml } from "./elements/base.js";
import { ICON_NAMES } from "./elements/prism-icon.js";

const LONG = "A caption that is far longer than the room the control gives it, so it ends early with an ellipsis";
const UNBROKEN = "a-record-name-with-no-spaces-anywhere-that-cannot-wrap-and-keeps-going-on";

// A canvas specimen: a small drawing at a zoom, whose dotted grid follows that zoom.
const canvasOf = (scale: any, extra = "") => `<prism-canvas class="catalog-canvas" scale="${scale}"${extra}><svg class="catalog-canvas-drawing" viewBox="0 0 120 48" data-zoom="${Math.round(scale * 100)}" aria-hidden="true" focusable="false"><rect x="1" y="1" width="118" height="46" rx="6"/><text x="60" y="29" text-anchor="middle">Drawing at ${Math.round(scale * 100)}%</text></svg></prism-canvas>`;
const TONES = ["neutral", "accent", "danger", "warning", "success", "info"];
const html = escapeHtml;
// An inline note in a tone with its tone's glyph.
const noteOf = (tone: string, text: string) => `<prism-inline-note tone="${tone}"><prism-icon slot="start" name="${tone}" size="xs"></prism-icon>${text}</prism-inline-note>`;

// A list of facts, each a term and its value.
const factsOf = (facts: [string, string][]) => `<prism-facts>${facts.map(([term, value]) => `<dt>${html(term)}</dt><dd>${html(value)}</dd>`).join("")}</prism-facts>`;
// A labeled read-only list of items, each a name over its detail lines.
const listedFactsOf = (label: string, items: [string, string[]][]) => `<prism-facts layout="list" label="${html(label)}">${items.map(([name, lines]) => `<div><dt>${html(name)}</dt>${lines.map((line) => `<dd>${html(line)}</dd>`).join("")}</div>`).join("")}</prism-facts>`;

let ids = 0;
const id = (prefix: string) => `${prefix}-${(ids += 1)}`;
const repeat = (count: number, make: any) => Array.from({ length: count }, (_, index) => make(index)).join("");

// A kit button and the menu it opens.
function menuFor(items: any, { caption = "Open the menu", heading = "", keys = "", wide = false }: any = {}) {
  const trigger = id("catalog-menu-button");
  const title = heading ? ` heading="${html(heading)}"${keys ? ` keys="${html(keys)}"` : ""}` : "";
  return `<prism-button id="${trigger}">${caption}<prism-icon name="chevron-down" size="sm"></prism-icon></prism-button><prism-menu for="${trigger}"${title}${wide ? " size=\"wide\" sheet" : ""}>${items}</prism-menu>`;
}

// A menu item's trailing settings gear, as the context selector gives each workspace.
const gearOf = (name: string, disabled = false) => `<prism-button slot="action" value="settings" variant="ghost" size="sm" shape="square" label="Settings of ${html(name)}"${disabled ? " disabled" : ""}><prism-icon name="settings" size="sm"></prism-icon></prism-button>`;
const removeOf = (name: string) => `<prism-button slot="action" value="remove" variant="ghost" size="sm" shape="square" label="Remove ${html(name)} from the list" tip="Remove from the list"><prism-icon name="close" size="sm"></prism-icon></prism-button>`;
const themeItems = `<prism-menu-group label="Theme"><prism-menu-item type="radio" value="system" checked>System</prism-menu-item><prism-menu-item type="radio" value="light">Light</prism-menu-item><prism-menu-item type="radio" value="dark">Dark</prism-menu-item></prism-menu-group>`;
const densityItems = `<prism-menu-group label="Density"><prism-menu-item type="radio" value="compact" checked>Compact</prism-menu-item><prism-menu-item type="radio" value="comfortable">Comfortable</prism-menu-item></prism-menu-group>`;
const themeTiles = `<prism-menu-group label="Theme" layout="tiles"><prism-menu-item type="radio" variant="tile" preview="system" value="system" checked><prism-icon name="monitor" size="xs"></prism-icon>System</prism-menu-item><prism-menu-item type="radio" variant="tile" preview="light" value="light"><prism-icon name="sun" size="xs"></prism-icon>Light</prism-menu-item><prism-menu-item type="radio" variant="tile" preview="dark" value="dark"><prism-icon name="moon" size="xs"></prism-icon>Dark</prism-menu-item></prism-menu-group>`;
const densitySegments = `<prism-menu-group label="Density" layout="segmented"><prism-menu-item type="radio" variant="segment" value="compact" checked>Compact</prism-menu-item><prism-menu-item type="radio" variant="segment" value="comfortable">Comfortable</prism-menu-item></prism-menu-group>`;
const tabsOf = (labels: any, selected = 0, extra = "") => `<prism-tabs label="Specimen tabs">${labels.map((label: string, index: number) => `<prism-tab value="t${index}"${index === selected ? " selected" : ""}${extra && index === labels.length - 1 ? ` ${extra}` : ""}>${html(label)}</prism-tab>`).join("")}</prism-tabs>`;
const choiceOf = (options: any, { label = "Your answer", value = "", clearable = false }: any = {}) => `<prism-choice label="${html(label)}" name="${id("catalog-choice")}"${value ? ` value="${value}"` : ""}${clearable ? " clearable" : ""}>${options}</prism-choice>`;
const answers = `<prism-choice-option value="accept">Accept<span slot="detail">The slices start in order.</span></prism-choice-option><prism-choice-option value="changes" tone="danger">Request changes<span slot="detail">Design revises the contract.</span></prism-choice-option>`;

// A document with its contents beside it: the contents list its sections, one of them current, and the document holds a short paragraph under each.
function contentsOf(sections: any, { current = -1, tools = "", heading = "", open = true }: any = {}) {
  const slug = (index: number) => id("catalog-section") + `-${index}`;
  const ids = sections.map((_: any, index: number) => slug(index));
  const links = sections.map((label: string, index: number) => `<li${index % 3 === 2 ? ' class="depth-1"' : ""}><a href="#${ids[index]}"${index === current ? ' aria-current="location"' : ""}>${html(label)}</a></li>`).join("");
  const body = sections.map((label: string, index: number) => `<h3 id="${ids[index]}">${html(label)}</h3><p>A short paragraph under the section.</p>`).join("");
  return `<div class="catalog-document"><prism-contents${heading ? ` heading="${html(heading)}"` : ""}${open ? " open" : ""}>${tools}<ol>${links}</ol></prism-contents><prism-doc>${body}</prism-doc></div>`;
}

const PHASES = ["requirements", "design", "frozen", "build", "review", "shipped"];
const PHASE_NAMES = ["Requirements", "Design", "Frozen", "Build", "Review", "Shipped"];

// An inbox of the questions that wait on a person, and two of its items.
const inboxOf = (items: any, label = "Needs you") => `<prism-inbox label="${html(label)}">${items}</prism-inbox>`;
const inboxGate = `<prism-inbox-item value="gate" icon="gate" tone="accent">Retry timed-out requests until a total deadline<span slot="description">Design gate · Claude on build-2 waits</span><span slot="end">now</span></prism-inbox-item>`;
const inboxQuestion = `<prism-inbox-item value="question" icon="question" tone="info">Should a report download require a fresh login?<span slot="description">Decision · Export activity reports</span><span slot="end">2 min</span></prism-inbox-item>`;

// A list of kit rows, and a gate row of it.
const rowsOf = (rows: any) => `<div class="prism-rows" role="list" aria-label="Specimen rows">${rows}</div>`;
const rowGate = `<prism-row icon="gate" tone="accent"><a href="#entry-prism-row">Retry timed-out requests until a total deadline</a><span slot="description">Harden request retries · Design gate</span><prism-chip slot="kind" tone="accent">Question</prism-chip><time slot="time" datetime="2026-11-10T09:58:00Z">now</time><prism-button slot="action" size="sm">Answer</prism-button></prism-row>`;

// A library table with its head row, its rows of [title, icon, kind, third, fourth], and a group head with or without its source.
const libTable = (columns: any, body: any, columnsClass = "catalog-lib-columns") => `<prism-lib-table class="${columnsClass}"><div class="prism-lib-row is-head" aria-hidden="true">${columns.map((column: any) => `<span>${html(column)}</span>`).join("")}</div>${body}</prism-lib-table>`;
const libRows = (rows: any, { plainThird = false }: any = {}) => rows.map(([title, icon, kind, third, fourth]: any) => `<div class="prism-lib-row"><span><span class="prism-lib-title"><prism-icon class="prism-lib-kind" name="${icon}" size="sm" aria-hidden="true"></prism-icon><a href="#entry-prism-lib-table">${title}</a></span></span><span class="prism-lib-cell">${kind}</span>${plainThird ? `<span>${third}</span>` : `<span class="prism-lib-cell">${third}</span>`}<span class="prism-lib-cell is-detail">${fourth}</span></div>`).join("");
const libGroup = (label: string, count: number, source = "") => `<div class="prism-lib-group"><h4 class="prism-lib-group-name">${label} <prism-badge tone="neutral">${count}</prism-badge></h4>${source ? `<span class="prism-lib-group-source">${source}</span>` : ""}</div>`;
const libDetails = (text: string, code: any) => `<div class="prism-lib-details"><p>${text}</p><prism-code><pre><code>${code}</code></pre></prism-code></div>`;
const libPairs = (rows: any) => rows.map(([title, icon, second]: any) => `<div class="prism-lib-row"><span><span class="prism-lib-title"><prism-icon class="prism-lib-kind" name="${icon}" size="sm" aria-hidden="true"></prism-icon><a href="#entry-prism-lib-table">${title}</a></span></span><span class="prism-lib-cell">${second}</span></div>`).join("");

// A kit button that opens the dialog after it, through the catalog's data-opens wiring.
function opener(caption: any, dialog: any) {
  const target = id("catalog-dialog");
  return `<prism-button data-opens="${target}">${caption}</prism-button>${dialog.replace("<prism-dialog ", `<prism-dialog id="${target}" `)}`;
}

// A kit button and the popover it opens.
function popoverFor(caption: any, body: any, { heading }: { heading: string }) {
  const trigger = id("catalog-popover-button");
  return `<prism-button id="${trigger}">${caption}</prism-button><prism-popover for="${trigger}" heading="${heading}">${body}</prism-popover>`;
}

// A button that shows a hover card beside itself, as a link's preview shows while the pointer rests on the link.
function hoverCardFor(caption: any, body: any, { wide = false }: { wide?: boolean } = {}) {
  const card = id("catalog-hover-card");
  return `<prism-button data-shows-card="${card}">${caption}</prism-button><prism-hover-card id="${card}"${wide ? " wide" : ""} hidden>${body}</prism-hover-card>`;
}

const hoverCardActions = `<prism-button slot="actions" variant="ghost" size="sm">Show in side panel</prism-button>`;

// A picker of models with an effort below its list, as a run's model choice uses it.
const PICKER_MODELS = `<prism-list-item value="">Host default<span slot="detail">The model the host uses when none is chosen</span></prism-list-item><prism-list-item value="large">Large model<span slot="detail">Best for everyday, complex tasks</span></prism-list-item><prism-list-item value="small">Small model<span slot="detail">Fastest for quick answers</span></prism-list-item><prism-list-item value="old" disabled>Old model<span slot="detail">No longer offered</span></prism-list-item>`;
const pickerEffort = `<div slot="extra" role="group" aria-label="Effort"><prism-button size="sm" pressed="false">Low</prism-button> <prism-button size="sm" pressed="true">High</prism-button></div>`;
function pickerOf({ label = "Model", heading = "Model of the review", value = "large", display = "Large model", detail = "High effort", hint = "Reviews each finished slice.", caption = "", options = PICKER_MODELS, extra = "", busy = false, invalid = false, error = "", disabled = false } = {}) {
  const flags = `${busy ? " busy" : ""}${invalid ? " invalid" : ""}${disabled ? " disabled" : ""}`;
  const attributes = `label="${label}" heading="${heading}" filter-label="Filter models" value="${value}" display="${display}" detail="${detail}" hint="${caption || hint}"${error ? ` error="${error}"` : ""}${flags}`;
  return `<prism-picker ${attributes}>${options}${extra}</prism-picker>`;
}

// A menu picker of where an answer goes, in two named groups, with an offline computer that cannot be chosen.
const TARGET_GROUPS = `<prism-menu-group label="The session that asked"><prism-menu-item type="radio" value="wake" data-display="Claude Code · cloud">Claude Code in prism/main<span slot="detail">Cloud session · wakes it now</span></prism-menu-item></prism-menu-group><prism-menu-group label="A new orchestration session"><prism-menu-item type="radio" value="here" data-display="New session · this computer">On this computer · laptop<span slot="detail">Starts Claude Code with the initiative's models</span></prism-menu-item><prism-menu-item type="radio" value="studio" data-display="New session · studio">On studio<span slot="detail">Online · seen 2 minutes ago</span></prism-menu-item><prism-menu-item type="radio" value="mini" disabled>On mini<span slot="detail">Offline since 08:12</span></prism-menu-item></prism-menu-group>`;
function menuPickerOf({ label = "Goes to", heading = "Your answer goes to", value = "wake", placeholder = "", groups = TARGET_GROUPS, disabled = false, live = true } = {}) {
  const icon = `<prism-avatar slot="icon" kind="agent" size="sm" name="Claude Code"${live ? " live" : ""}></prism-avatar>`;
  return `<prism-menu-picker label="${html(label)}" heading="${html(heading)}"${value ? ` value="${html(value)}"` : ""}${placeholder ? ` placeholder="${html(placeholder)}"` : ""}${disabled ? " disabled" : ""}>${icon}${groups}</prism-menu-picker>`;
}

// A Goes to line with targets as Prism lists them for an answer.
const GOES_TO_TARGETS = [
  { value: "resume@vm", label: "Claude Code in api/main", display: "Claude Code · vm", detail: "Resumes it now on this computer", reason: null, group: "asker", consequence: "Resumes the session that asked with your answer." },
  { value: "new-session@vm", label: "On this computer · vm", display: "New session · this computer", detail: "Starts Claude Code with the initiative's models", reason: null, group: "new-session", consequence: "Starts a new orchestration session with your answer." },
  { value: "new-session@studio", label: "On studio", display: "New session · studio", detail: "Offline", reason: "studio is offline.", group: "new-session", consequence: "Starts a new orchestration session with your answer." }
];
const goesToOf = (targets: any[], extra = "") => `<prism-goes-to targets="${html(JSON.stringify(targets))}"${extra}></prism-goes-to>`;
// A reply's status line in a state, with words, a time a few minutes ago, and one action at its end.
const noteStatusOf = (state: string, words: string, { at = false, action = "" }: { at?: boolean; action?: string } = {}) => `<prism-note-status state="${state}"${at ? ` datetime="${new Date(Date.now() - 2 * 60000).toISOString()}"` : ""}>${html(words)}${action ? `<prism-button slot="action" size="sm" variant="ghost" text="${html(action)}"></prism-button>` : ""}</prism-note-status>`;
// A single choice of chips: the options in order, one of them chosen, and Recommended after one.
const chipChoiceOf = (options: string[], { value = "", recommended = -1, label = "Answer options" }: any = {}) => `<prism-chip-choice label="${html(label)}"${value ? ` value="${html(value)}"` : ""}>${options.map((option, index) => `<prism-chip value="o${index}">${html(option)}${index === recommended ? `<span slot="meta">Recommended</span>` : ""}</prism-chip>`).join("")}</prism-chip-choice>`;

// A kit button that shows a message in the page's toast.
function toastButton(caption: any, message: any, tone: any) {
  return `<prism-button data-toast="${html(message)}" data-tone="${tone}">${html(caption)}</prism-button>`;
}

// The address of a Claude Code on the web session, as a claim records it.
const SESSION_URL = "https://claude.ai/code/session_01ExampleSessionLink";

// A claim whose times are set from now: `left` minutes left, or lapsed that many minutes ago when negative, on a lease of 30 minutes.
function claimOf({ variant, label = "Claude on build-2", host = "", model = "", session = "", activity = "implementation", left = 41 }: { variant: any; label?: string; host?: string; model?: string; session?: string; activity?: string; left?: number }) {
  const at = (minutes: any) => new Date(Date.now() + minutes * 60000).toISOString();
  return `<prism-claim variant="${variant}" label="${html(label)}"${host ? ` host="${html(host)}"` : ""}${model ? ` model="${html(model)}"` : ""}${session ? ` session-url="${html(session)}" session-label="Claude Code on the web"` : ""} activity="${activity}" claimed-at="${at(left - 90)}" renewed-at="${at(left - 30)}" expires-at="${at(left)}"></prism-claim>`;
}

// A time `count` minutes from now, as an ISO timestamp, and a prism-time of it in the default format.
const minutesFrom = (count: number) => new Date(Date.now() + count * 60000).toISOString();
const timeOf = (count: number) => `<prism-time datetime="${minutesFrom(count)}"></prism-time>`;

// The six phases with the first `reached` done and the next one current.
// A table of figures with one row per subject and one column per measure, each value cell named by its column for the narrow layout.
function tableOf(rows: any, columns: any, values: any) {
  return `<prism-table><table aria-label="Figures"><thead><tr><td></td>${columns.map((column: any) => `<th scope="col">${column}</th>`).join("")}</tr></thead><tbody>${rows.map((row: any, index: number) => `<tr><th scope="row">${row}</th>${values[index].map((value: any, column: any) => `<td data-label="${columns[column]}">${value}</td>`).join("")}</tr>`).join("")}</tbody></table></prism-table>`;
}

function stepper(reached: any) {
  return `<prism-stepper label="Lifecycle">${PHASES.map((phase, index) => `<prism-step phase="${phase}" state="${index < reached ? "done" : index === reached ? "current" : "upcoming"}">${PHASE_NAMES[index]}</prism-step>`).join("")}</prism-stepper>`;
}

const crumbs = (labels: any) => `<prism-breadcrumbs>${labels.map((label: string, index: number) => `<a href="#entry-prism-breadcrumbs">${label}</a>`).join("")}</prism-breadcrumbs>`;

// A strip of open documents: each tab is [title, states], where states lists the tab's attributes, such as "selected preview".
function docTabsOf(tabs: any, label = "Open documents") {
  return `<prism-doc-tabs label="${html(label)}">${tabs.map(([title, states = ""]: any, index: number) => `<prism-doc-tab value="doc-${index}" label="${html(title)}" tip="${html(title)}" ${states}>${html(title)}</prism-doc-tab>`).join("")}</prism-doc-tabs>`;
}

// The five places of the review app as rail items, the current one pressed and Attention with its count.
const PLACE_SPECIMENS = [["attention", "Attention", "bell"], ["work", "Work", "tree"], ["roadmap", "Roadmap", "roadmap"], ["knowledge", "Knowledge", "book"], ["history", "History", "clock"]];
const railPlaces = ({ current = "work", count = 3 }: any = {}) => PLACE_SPECIMENS.map(([value, label, icon]) => `<prism-rail-item value="${value}" label="${label}" icon="${icon}" pressed="${value === current ? "true" : "false"}"${value === "attention" && count ? ` count="${count}" count-label="${count} questions"` : ""}></prism-rail-item>`).join("");

// The avatar of the agent that opened a group: a live implementation claim, as the review page shows the claim the presenting agent held.
const openerAvatar = (kind: any) => `<prism-claim slot="opener" variant="avatar" label="Agent session" host="${html(kind)}" activity="implementation" claimed-at="${new Date(Date.now() - 600000).toISOString()}" renewed-at="${new Date(Date.now() - 60000).toISOString()}" expires-at="${new Date(Date.now() + 1740000).toISOString()}"></prism-claim>`;

// A strip with tab groups: each item is a tab as docTabsOf takes it, or a group { name, tone, collapsed, opener, tabs } of such tabs, as setTabs would lay them out.
function groupedTabsOf(items: any, label = "Tab groups") {
  let index = 0;
  const tab = ([title, states = ""]: any, group?: any) => {
    const hidden = group?.collapsed && !/\bselected\b/.test(states) ? " hidden" : "";
    const member = group ? ` group="${html(group.name)}" group-tone="${group.tone}"` : "";
    return `<prism-doc-tab value="doc-${index++}" label="${html(title)}" tip="${html(title)}"${member}${hidden} ${states}>${html(title)}</prism-doc-tab>`;
  };
  return `<prism-doc-tabs label="${html(label)}">${items.map((item: any) => Array.isArray(item) ? tab((item as any)) : `<prism-doc-tab-group name="${html(item.name)}" tone="${item.tone}" count="${item.tabs.length}" tip="${html(item.name)}"${item.collapsed ? " collapsed" : ""}${item.opener ? ` opener="${html(item.opener)}"` : ""}>${item.opener ? openerAvatar(item.opener) : ""}${html(item.name)}</prism-doc-tab-group>${item.tabs.map((each: any) => tab(each, item)).join("")}`).join("")}</prism-doc-tabs>`;
}

// Each element's specimens by state; every entry also shows long text and an unbroken name, and an element that holds items shows many.
// A short difference in prism-code's rows mode: each row's op, its numbers at the fork and the tip, and its text with syntax colours; a file's rows carry one number each.
const DIFFERENCE_ROWS: [string, number | null, number | null, string][] = [
  ["same", 1, 1, `<span class="tok-keyword">export class</span> <span class="tok-type">RetryStrategy</span> {`],
  ["del", 2, null, `  <span class="tok-function">constructor</span>(<span class="tok-keyword">private</span> attempts = <span class="tok-number">3</span>) {}`],
  ["add", null, 2, `  <span class="tok-function">constructor</span>(<span class="tok-keyword">private</span> attempts = <span class="tok-number">5</span>) {}`],
  ["same", 3, 3, `}`]
];
const CODE_MARKS: Record<string, string> = { add: "+", del: "−", same: "" };
const codeRowsOf = (rows: any[], difference: boolean) => `<prism-code rows>${rows.map(([op, before, after, text], index) => difference
  ? `<div class="prism-code-row" data-op="${op}"${op === "add" && index === 2 ? " data-conflict" : ""}><span class="prism-code-number">${before ?? ""}</span><span class="prism-code-number">${after ?? ""}</span><span class="prism-code-mark" aria-hidden="true">${CODE_MARKS[op]}</span><span class="prism-code-text">${text}</span></div>`
  : `<div class="prism-code-row" data-op="same"><span class="prism-code-number">${index + 1}</span><span class="prism-code-text">${text}</span></div>`).join("")}</prism-code>`;
// A scroll map beside a scrolling list of rows: the rows' count, and each mark as its kind, first row, and number of rows.
const scrollMapOf = (total: number, marks: any[], text = "A line of the file") => `<div class="catalog-scroller"><div class="catalog-scroller-rows">${repeat(total, (index: number) => `<div class="prism-code-row">${index + 1} ${html(text)}</div>`)}</div><prism-scroll-map total="${total}">${marks.map(([kind, row, rows]) => `<span data-kind="${kind}" data-row="${row}" data-rows="${rows}"></span>`).join("")}</prism-scroll-map></div>`;


// A kit button that opens its popover beside itself, as a note opens beside its words; below names the stage as the text column, so the popover falls back to below the button.
function anchoredFor(caption: any, body: any, { heading, foot = "", below = false }: { heading: string; foot?: string; below?: boolean }) {
  const popover = id("catalog-anchored");
  return `<prism-button data-anchors="${popover}"${below ? " data-below" : ""}>${caption}</prism-button><prism-popover id="${popover}" heading="${heading}">${body}${foot ? `<div slot="foot">${foot}</div>` : ""}</prism-popover>`;
}

// Notes on a document: an author line, a note, a thread, the actions, and the reply box with its mention picker.
const noteAuthor = (name: string, { agent = false, item = "", time = "2 min" }: any = {}) => `<span slot="author"><prism-avatar${agent ? "" : ` kind="person" hue="2"`} name="${html(name)}"></prism-avatar><strong>${html(name)}</strong>${item ? `<span>${html(item)}</span>` : ""}<prism-time>${time}</prism-time></span>`;
// Prism's own author line: the Prism mark and the name Prism, without agent facts.
const prismAuthor = (time = "9 min") => `<span slot="author"><prism-avatar kind="prism" name="Prism"></prism-avatar><strong>Prism</strong><prism-time>${time}</prism-time></span>`;
const noteActions = (author = false) => `<div slot="actions"><prism-button size="sm" variant="ghost">Reply</prism-button><prism-button size="sm" variant="ghost">Mark addressed</prism-button>${author ? `<prism-button size="sm" variant="ghost">Edit</prism-button>` : ""}</div>`;
const noteThread = (count: number) => `<ol slot="thread">${repeat(count, (index: number) => `<li><strong>${index % 2 ? "Claude" : "Dana Okafor"}</strong> Reply ${index + 1} on the export's signature.</li>`)}</ol>`;
const mentionKinds = `<prism-mention-kind value="item" label="Work item" hint="Reaches the sessions working on it now"><prism-list-item value="billing">Billing</prism-list-item><prism-list-item value="reports">Export activity reports</prism-list-item></prism-mention-kind><prism-mention-kind value="session" label="Agent session" hint="Continues that session's work"><prism-list-item value="session-0123456789abcdef">Claude · Authorize report access</prism-list-item><prism-list-item value="session-fedcba9876543210">Codex · Retry timed-out requests</prism-list-item></prism-mention-kind>`;
// A composer whose text the catalog types into, so the picker shows the step the text reaches; choose picks that many kinds down with the keys.
function composerOf(text: string, { choose = -1, kinds = mentionKinds }: { choose?: number; kinds?: string } = {}) {
  const field = id("catalog-note-text");
  return `<div class="catalog-composer"><prism-field id="${field}" type="textarea" label="Your note" value="${html(text)}" data-catalog-types="${choose}"></prism-field><prism-mention-picker for="${field}">${kinds}</prism-mention-picker></div>`;
}
const noteDoc = (blocks: string) => `<div class="catalog-notes"><prism-doc notes>${blocks}</prism-doc></div>`;

// A document toolbar: the open-note navigator and the addressed count at its start, and with end, as the side panel shows a store document,
// what the document is compared with, with when and by whom as its tooltip, and its changes toggle.
function docToolbar(end = false, compared = "Compared with the accepted version") {
  const start = `<prism-note-nav slot="start" index="1" total="3"></prism-note-nav><span slot="start">2 addressed</span>`;
  const controls = end ? `<prism-inline-note slot="end" tone="muted" tip="accepted Today 08:40 by Dana Okafor" tabindex="0"><prism-icon slot="start" name="check-circle" size="xs" aria-hidden="true"></prism-icon><span>${html(compared)}</span></prism-inline-note><prism-button slot="end" size="sm" pressed="false" aria-pressed="false"><prism-icon name="eye" size="xs" aria-hidden="true"></prism-icon><span>Show 4 changes</span></prism-button>` : "";
  return `<prism-doc-toolbar>${start}${controls}</prism-doc-toolbar>`;
}

const SPECIMENS: Record<string, any> = {
  "prism-button": {
    default: `<prism-button>Apply</prism-button>`,
    primary: `<prism-button variant="primary">Accept the design</prism-button>`,
    ghost: `<prism-button variant="ghost"><prism-icon name="copy" size="sm"></prism-icon>Copy link</prism-button>`,
    danger: `<prism-button variant="danger">Request changes</prism-button>`,
    small: `<prism-button size="sm">Small</prism-button><prism-button size="sm" variant="primary">Small primary</prism-button>`,
    disabled: `<prism-button disabled>Unavailable</prism-button><prism-button variant="primary" disabled>Unavailable</prism-button>`,
    pressed: `<prism-button variant="ghost" pressed>Side panel</prism-button><prism-button pressed="false">Wrap lines</prism-button>`,
    "icon-only": `<prism-button variant="ghost" label="Close"><prism-icon name="close"></prism-icon></prism-button><prism-button label="Search" tip="Search the workspace"><prism-icon name="search"></prism-icon></prism-button>`,
    chrome: `<prism-button variant="chrome" shape="round">2 working</prism-button><prism-button variant="chrome" aria-expanded="true">Open menu</prism-button>`,
    status: `<prism-button variant="status"><prism-icon name="store" size="xs"></prism-icon>Shared store</prism-button><prism-button variant="status" aria-expanded="true"><prism-icon name="contrast" size="sm"></prism-icon>Theme and density</prism-button>`,
    "status-tone": `<prism-button variant="status" tone="accent"><prism-icon name="sync" size="sm"></prism-icon>Accent</prism-button><prism-button variant="status" tone="warning"><prism-icon name="warning" size="sm"></prism-icon>Warning</prism-button><prism-button variant="status" tone="neutral"><prism-icon name="store" size="sm"></prism-icon>Neutral</prism-button>`,
    "status-caption": `<prism-button variant="status" shape="square" label="Settings" tone="accent" caption="Update Prism plugins" caption-short="Update plugins" tip="Claude Code has release 0.32.0."><prism-icon name="settings" size="sm"></prism-icon></prism-button>`,
    "status-caption-badge": `<prism-button variant="status" shape="square" label="Settings" tone="accent" caption="2 suggested changes" caption-short="2 suggestions"><prism-icon name="settings" size="sm"></prism-icon><prism-badge slot="badge" solid size="sm">2</prism-badge></prism-button>`,
    search: `<prism-button variant="search" label="Search or jump to (Ctrl K)"><prism-icon name="search" size="sm"></prism-icon><span>Search or jump to…</span><prism-kbd>Ctrl K</prism-kbd></prism-button>`,
    round: `<prism-button size="sm" shape="round" pressed>All</prism-button><prism-button size="sm" shape="round" pressed="false">Slices</prism-button>`,
    square: `<prism-button variant="status" shape="square" label="Settings" tip="Settings (Ctrl ,)"><prism-icon name="settings" size="sm"></prism-icon></prism-button><prism-button variant="ghost" shape="square" label="Hide the sidebar"><prism-icon name="panel-left" size="sm"></prism-icon></prism-button>`,
    menu: `<prism-button size="sm"><prism-icon name="play" size="xs"></prism-icon><span>Launch</span><prism-icon name="chevron-down" size="xs"></prism-icon></prism-button><prism-button size="sm" variant="ghost"><prism-icon name="clock" size="xs"></prism-icon><span>3 h 55 min active</span><prism-icon name="chevron-down" size="xs"></prism-icon></prism-button>`,
    shrink: `<span class="catalog-narrow"><prism-button variant="chrome" shrink><prism-avatar kind="workspace" name="P" aria-hidden="true"></prism-avatar><span>payments-platform / feature/retry-total-deadline</span><prism-badge variant="count" tone="danger">12</prism-badge><prism-icon name="chevron-down" size="xs"></prism-icon></prism-button></span>`,
    "shrink-name": `<span class="catalog-narrow"><prism-button variant="ghost" size="sm" shrink><prism-avatar kind="agent" size="sm" name="Claude Code on ${UNBROKEN}" aria-hidden="true"></prism-avatar><strong>Claude Code on ${UNBROKEN}</strong><prism-icon name="chevron-down" size="xs"></prism-icon></prism-button></span>`,
    badge: `<prism-button variant="ghost" label="Attention, 5 items"><prism-icon name="bell"></prism-icon><prism-badge slot="badge" solid size="sm">5</prism-badge></prism-button>`,
    text: `<prism-button size="sm" variant="primary" text="Answer"></prism-button><prism-button size="sm" variant="ghost" text="Stop"></prism-button>`,
    "text-icon": `<prism-button variant="primary" icon="lock" text="Allow"></prism-button><prism-button size="sm" icon="play" text="Launch"></prism-button>`,
    "long-text": `<prism-button>${LONG}</prism-button><prism-button text="${LONG}"></prism-button>`,
    "unbroken-name": `<prism-button variant="primary">${UNBROKEN}</prism-button>`
  },
  "prism-icon": {
    decorative: ICON_NAMES.map((name) => `<prism-icon name="${name}"></prism-icon>`).join(""),
    labelled: `<prism-icon name="warning" label="Warning"></prism-icon><prism-icon name="info" label="Information"></prism-icon>`,
    tones: `<prism-icon name="store" tone="accent"></prism-icon><prism-icon name="store" tone="ok"></prism-icon><prism-icon name="store" tone="warn"></prism-icon><prism-icon name="store" tone="danger"></prism-icon><prism-icon name="store"></prism-icon>`,
    sizes: `<prism-icon name="agent"></prism-icon><prism-icon name="agent" size="sm"></prism-icon><prism-icon name="agent" size="xs"></prism-icon>`,
    "long-text": `<prism-chip tone="info"><prism-icon name="info" size="xs"></prism-icon>${LONG}</prism-chip>`,
    "unbroken-name": `<prism-chip><prism-icon name="file" size="xs"></prism-icon>${UNBROKEN}</prism-chip>`
  },
  "prism-chip": {
    static: `<prism-chip>Implementation</prism-chip>`,
    tones: TONES.map((tone) => `<prism-chip tone="${tone}">${tone}</prism-chip>`).join(""),
    link: `<prism-chip href="#entry-prism-chip" tone="accent">Kit controls</prism-chip>`,
    interactive: `<prism-chip interactive>Filter by status</prism-chip>`,
    pressed: `<prism-chip interactive pressed="true">api<span slot="meta">3</span></prism-chip><prism-chip interactive pressed="false">web<span slot="meta">1</span></prism-chip>`,
    start: `<prism-chip interactive tone="accent"><prism-icon slot="start" name="question" size="xs"></prism-icon>2 open questions</prism-chip><prism-chip interactive label="Needs Harden request retries"><prism-icon slot="start" name="needs" size="xs"></prism-icon>1</prism-chip>`,
    meta: `<prism-chip tone="danger">Open findings<span slot="meta">3</span></prism-chip><prism-chip>Views<span slot="meta">4 drawings</span></prism-chip>`,
    "long-text": `<prism-chip tone="warning">${LONG}</prism-chip>`,
    "unbroken-name": `<prism-chip>${UNBROKEN}</prism-chip>`
  },
  "prism-badge": {
    count: `<prism-badge>3</prism-badge><prism-badge>128</prism-badge>`,
    status: `<prism-badge variant="status" tone="success">Passing</prism-badge><prism-badge variant="status" tone="danger">Failing</prism-badge>`,
    tones: TONES.map((tone) => `<prism-badge tone="${tone}">${tone}</prism-badge>`).join(""),
    solid: `<prism-badge solid>5</prism-badge><prism-badge solid size="sm">12</prism-badge>`,
    "long-text": `<prism-badge variant="status" tone="info">${LONG}</prism-badge>`,
    "unbroken-name": `<prism-badge tone="neutral">${UNBROKEN}</prism-badge>`
  },
  "prism-table": {
    default: tableOf(["This slice", "With descendants"], ["Runs", "Wall time", "Tool calls"], [["2", "10 min 30 s", "6"], ["3", "1 h 13 min", "75"]]),
    grouped: `<prism-table><table aria-label="Grouped figures"><thead><tr><td rowspan="2"></td><th scope="col" rowspan="2">Runs</th><th scope="colgroup" colspan="2">Active time</th></tr><tr><th scope="col">Elapsed</th><th scope="col">Summed</th></tr></thead><tbody><tr><th scope="row">This slice</th><td data-label="Runs">2</td><td data-label="Active time, elapsed">2 min</td><td data-label="Active time, summed">2 min 30 s</td></tr></tbody></table></prism-table>`,
    narrow: `<div class="catalog-narrow">${tableOf(["This slice"], ["Runs", "Wall time", "Input tokens", "Output tokens", "Tool calls"], [["2", "10 min 30 s", "9.8K", "1.9K", "17"]])}</div>`,
    marked: `<prism-table><table aria-label="Marked figures"><thead><tr><td></td><th scope="col">Wall time</th><th scope="col">Cache write</th></tr></thead><tbody><tr><th scope="row">This wave</th><td data-label="Wall time"><span class="prism-table-mark" aria-hidden="true">≈</span>1 min</td><td data-label="Cache write"><span class="prism-table-mark" aria-hidden="true">≥</span>22K</td></tr><tr><th scope="row">Next wave</th><td class="prism-table-note" colspan="2">No run recorded yet.</td></tr></tbody></table></prism-table>`,
    "long-text": tableOf([LONG], [LONG, "Runs"], [[LONG, "2"]]),
    "unbroken-name": tableOf([UNBROKEN], [UNBROKEN], [[UNBROKEN]])
  },
  "prism-kbd": {
    key: `<prism-kbd>Esc</prism-kbd><prism-kbd>↵</prism-kbd>`,
    combination: `<prism-kbd>Ctrl K</prism-kbd><prism-kbd keys="Ctrl ,"></prism-kbd>`,
    "long-text": `<prism-kbd>Ctrl Shift Alt Meta K then G</prism-kbd>`,
    "unbroken-name": `<prism-kbd>${UNBROKEN}</prism-kbd>`
  },
  "prism-tab": {
    selected: tabsOf(["Design", "Diagram"], 0),
    unselected: tabsOf(["Design", "Diagram"], 1),
    disabled: tabsOf(["Design", "Files"], 0, "disabled"),
    "long-text": tabsOf([LONG, "Files"]),
    "unbroken-name": tabsOf([UNBROKEN, "Files"])
  },
  "prism-tabs": {
    default: tabsOf(["Design", "Diagram", "Verification", "Review ledger", "Files"]),
    "second-selected": tabsOf(["Design", "Diagram", "Verification"], 1),
    "disabled-tab": tabsOf(["Design", "Diagram", "Files"], 0, "disabled"),
    "many-items": tabsOf(Array.from({ length: 24 }, (_, index) => (index % 4 ? `Tab ${index + 1}` : `${UNBROKEN} ${index + 1}`))),
    "long-text": tabsOf([LONG, "Diagram"]),
    "unbroken-name": tabsOf([UNBROKEN, "Diagram"])
  },
  "prism-doc-tab": {
    kept: docTabsOf([["Design", "selected"], ["Views"]], "Kept tabs"),
    preview: docTabsOf([["Design"], ["Review ledger", "selected preview"]], "Preview tab"),
    agent: docTabsOf([["Retry requirements", "selected agent"], ["Total deadline", "agent"]], "Agent tabs"),
    missing: docTabsOf([["Roadmap"], ["docs/notes/removed.md", "selected missing"]], "Missing tab"),
    "long-text": docTabsOf([[LONG, "selected preview"], ["Files"]], "Long title"),
    "unbroken-name": docTabsOf([[UNBROKEN, "selected agent"], ["Files"]], "Unbroken title"),
    grouped: groupedTabsOf([["Roadmap"], { name: "Retry requests", tone: "1", tabs: [["Design", "selected agent"], ["Views", "agent"]] }], "Grouped tabs")
  },
  "prism-doc-tab-group": {
    expanded: groupedTabsOf([{ name: "Retry requests", tone: "1", tabs: [["Design", "selected agent"], ["Views", "agent"]] }, ["Roadmap"]], "Expanded group"),
    collapsed: groupedTabsOf([["Roadmap", "selected"], { name: "Retry requests", tone: "2", collapsed: true, tabs: [["Design", "agent"], ["Views", "agent"]] }], "Collapsed group"),
    tones: groupedTabsOf(["1", "2", "3", "4", "5", "6"].map((tone) => ({ name: `Tone ${tone}`, tone, tabs: [[`Page ${tone}`, tone === "1" ? "selected" : ""]] })), "Group tones"),
    "opened-by-agent": groupedTabsOf([{ name: "Retry requests", tone: "1", opener: "Claude Code", tabs: [["Design", "selected agent"], ["Views", "agent"]] }, { name: "Indexing", tone: "4", opener: "An agent harness with a long name", collapsed: true, tabs: [["Requirements", "agent"]] }, ["Roadmap"]], "Groups opened by agents"),
    "long-name": groupedTabsOf([{ name: "Share Prism state across repositories and worktrees", tone: "4", opener: "Codex", tabs: [["Design", "selected agent"]] }], "Long group name"),
    "long-text": groupedTabsOf([{ name: LONG.slice(0, 60), tone: "3", tabs: [[LONG, "selected agent"]] }], "Long text"),
    "unbroken-name": groupedTabsOf([{ name: UNBROKEN.slice(0, 60), tone: "5", collapsed: true, tabs: [[UNBROKEN, "selected agent"], ["Files"]] }], "Unbroken name")
  },
  "prism-doc-tabs": {
    default: docTabsOf([["Attention"], ["Design", "selected"], ["Views", "agent"], ["Review ledger", "preview"]]),
    "many-tabs": docTabsOf(Array.from({ length: 18 }, (_, index) => [index % 5 ? `Document ${index + 1}` : `${UNBROKEN} ${index + 1}`, index === 12 ? "selected" : index === 17 ? "preview" : index % 4 === 1 ? "agent" : ""]), "Many tabs"),
    "many-items": docTabsOf(Array.from({ length: 30 }, (_, index) => [`Tab ${index + 1}`, index === 0 ? "selected" : ""]), "Many items"),
    "long-text": docTabsOf([[LONG, "selected"], [LONG, "preview"]], "Long titles"),
    "unbroken-name": docTabsOf([[UNBROKEN, "selected"], [UNBROKEN, "missing"]], "Unbroken titles"),
    groups: groupedTabsOf([["Attention"], { name: "Components", tone: "1", tabs: [["Design", "selected agent"], ["Views", "agent"]] }, { name: "Indexing", tone: "4", tabs: [["Requirements", "agent"]] }, ["Review ledger", "preview"]], "Groups"),
    "collapsed-group": groupedTabsOf([["Roadmap"], { name: "Components", tone: "2", collapsed: true, tabs: [["Design", "agent"], ["Views", "selected agent"], ["Requirements", "agent"]] }, ["Files"]], "Collapsed group")
  },
  "prism-menu": {
    closed: menuFor(`${themeItems}${densityItems}<prism-menu-item value="catalog">Component catalog</prism-menu-item>`, { caption: "Display" }),
    actions: menuFor(`<prism-menu-item value="copy">Copy link</prism-menu-item><prism-menu-item value="open">Open in a new tab</prism-menu-item><prism-menu-item value="unavailable" disabled>Unavailable</prism-menu-item>`, { caption: "Actions" }),
    groups: menuFor(`${themeItems}${densityItems}`, { caption: "Groups" }),
    titled: menuFor(`<prism-menu-item value="catalog"><prism-icon name="grid" size="sm"></prism-icon>Component catalog<prism-icon slot="hint" name="external" size="xs"></prism-icon></prism-menu-item>`, { caption: "Titled", heading: "Appearance", keys: "Ctrl ," }),
    sheet: menuFor(`${themeTiles}${densitySegments}`, { caption: "Sheet on a phone", heading: "Appearance", keys: "Ctrl ,", wide: true }),
    "many-items": menuFor(repeat(40, (index: number) => `<prism-menu-item value="i${index}">Initiative number ${index + 1}</prism-menu-item>`), { caption: "Projects" }),
    "long-text": menuFor(`<prism-menu-item value="long">${LONG}</prism-menu-item><prism-menu-item value="short">Short</prism-menu-item>`, { caption: LONG }),
    "unbroken-name": menuFor(`<prism-menu-item value="unbroken">${UNBROKEN}</prism-menu-item>`, { caption: UNBROKEN })
  },
  "prism-menu-group": {
    default: menuFor(`${themeItems}`),
    tiles: menuFor(themeTiles, { wide: true }),
    segmented: menuFor(densitySegments, { wide: true }),
    "long-text": menuFor(`<prism-menu-group label="${LONG}"><prism-menu-item value="a">First</prism-menu-item></prism-menu-group>`),
    "unbroken-name": menuFor(`<prism-menu-group label="${UNBROKEN}"><prism-menu-item value="a">First</prism-menu-item></prism-menu-group>`)
  },
  "prism-menu-item": {
    action: menuFor(`<prism-menu-item value="copy">Copy link</prism-menu-item><prism-menu-item type="radio" value="exports" checked>Exports${gearOf("Exports")}</prism-menu-item><prism-menu-item type="radio" value="long">${LONG}${gearOf("the long workspace")}</prism-menu-item>`),
    actions: menuFor(`<prism-menu-item type="radio" value="exports" checked>Exports<span slot="detail">Records kept in the project · 1 checkout</span>${gearOf("Exports")}${removeOf("Exports")}</prism-menu-item><prism-menu-item type="radio" value="long">${LONG}<span slot="hint">folder missing</span><span slot="detail">/Users/dana/work/${UNBROKEN}</span>${gearOf("the long workspace", true)}${removeOf("the long workspace")}</prism-menu-item>`),
    radio: menuFor(`<prism-menu-item type="radio" value="light">Light</prism-menu-item>`),
    checked: menuFor(`<prism-menu-item type="radio" value="dark" checked>Dark</prism-menu-item>`),
    checkbox: menuFor(`<prism-menu-item type="checkbox" value="wrap" checked>Wrap lines</prism-menu-item>`),
    disabled: menuFor(`<prism-menu-item value="off" disabled>Unavailable</prism-menu-item>`),
    hint: menuFor(`<prism-menu-item value="palette">Command palette<span slot="hint">Ctrl K</span></prism-menu-item>`),
    advised: menuFor(`<prism-menu-item value="harnesses">Harnesses<span slot="hint" class="prism-advised" role="img" aria-label="Suggested change" tip="Suggested change"></span></prism-menu-item>`),
    detail: menuFor(`<prism-menu-item type="radio" value="main" checked>payments / main<span slot="detail">/home/dev/src/payments-platform-monorepo-with-an-unreasonably-long-name</span><span slot="hint">in use</span></prism-menu-item>`),
    tile: menuFor(themeTiles, { wide: true }),
    segment: menuFor(densitySegments, { wide: true }),
    "long-text": menuFor(`<prism-menu-item value="long">${LONG}<span slot="hint">Ctrl Shift Alt K</span></prism-menu-item>`),
    "unbroken-name": menuFor(`<prism-menu-item value="unbroken">${UNBROKEN}</prism-menu-item>`)
  },
  "prism-tooltip": {
    tip: `<prism-button tip="Opens the roadmap">Roadmap</prism-button>`,
    shortened: `<div class="catalog-narrow"><prism-chip>${LONG}</prism-chip></div>`,
    "long-text": `<prism-button tip="${LONG} ${LONG}">Hover for a long tip</prism-button>`,
    "unbroken-name": `<div class="catalog-narrow"><prism-chip tone="accent">${UNBROKEN}</prism-chip></div>`
  },
  "prism-field": {
    text: `<prism-field type="text" label="Name" name="name" placeholder="Name the slice"></prism-field>`,
    search: `<prism-field type="search" label="Jump to" name="q" placeholder="Search"></prism-field>`,
    number: `<prism-field type="number" label="Quiet branches after" name="days" value="30" min="1" max="365" step="1"></prism-field>`,
    bare: `<prism-field type="search" variant="bare" label="Search or jump to" name="bare" placeholder="Search"><prism-icon slot="start" name="search"></prism-icon><prism-kbd slot="end">Esc</prism-kbd></prism-field>`,
    filter: `<div class="catalog-narrow"><prism-field type="search" variant="filter" label="Filter work" name="filter" placeholder="Filter work"><prism-icon slot="start" name="filter" size="sm"></prism-icon></prism-field></div>`,
    textarea: `<prism-field type="textarea" label="Note" name="note" placeholder="Write a note"></prism-field>`,
    select: `<prism-field type="select" label="Lane" name="lane"><prism-option value="a">Alpha</prism-option><prism-option value="b" selected>Beta</prism-option></prism-field>`,
    hint: `<prism-field type="text" label="Reviewer" name="reviewer" hint="Optional unless you request changes"></prism-field>`,
    invalid: `<prism-field type="text" label="Name" name="required" required invalid error="A name is required"></prism-field>`,
    disabled: `<prism-field type="text" label="Locked" name="locked" value="fixed" disabled></prism-field>`,
    readonly: `<prism-field type="text" label="Workspace address" name="address" value="git@github.com:acme/exports-prism.git" readonly></prism-field>`,
    "long-text": `<prism-field type="text" label="${LONG}" hint="${LONG}" value="${LONG}"></prism-field>`,
    "unbroken-name": `<prism-field type="select" label="${UNBROKEN}"><prism-option value="u">${UNBROKEN}</prism-option></prism-field>`
  },
  "prism-chip-list": {
    default: `<prism-chip-list label="Labels of a filed issue" placeholder="Add a label" hint="Press Enter to add one." data-values='["type:bug","area:exports"]'></prism-chip-list>`,
    empty: `<prism-chip-list label="Commit scopes" placeholder="Add a scope"></prism-chip-list>`,
    disabled: `<prism-chip-list label="Labels that cannot change" disabled data-values='["type:bug"]'></prism-chip-list>`,
    invalid: `<prism-chip-list label="Labels with a problem" invalid error="Each label is at most 100 characters." data-values='["type:bug"]'></prism-chip-list>`,
    "long-text": `<prism-chip-list label="${LONG}" placeholder="${LONG}" data-values='${JSON.stringify([LONG, "short"])}'></prism-chip-list>`,
    "unbroken-name": `<prism-chip-list label="${UNBROKEN}" data-values='${JSON.stringify([UNBROKEN])}'></prism-chip-list>`
  },
  "prism-option": {
    default: `<prism-field type="select" label="Theme"><prism-option value="system">System</prism-option><prism-option value="light">Light</prism-option></prism-field>`,
    selected: `<prism-field type="select" label="Density"><prism-option value="compact">Compact</prism-option><prism-option value="comfortable" selected>Comfortable</prism-option></prism-field>`,
    "long-text": `<prism-field type="select" label="Long option"><prism-option value="l">${LONG}</prism-option></prism-field>`,
    "unbroken-name": `<prism-field type="select" label="Unbroken option"><prism-option value="u">${UNBROKEN}</prism-option></prism-field>`
  },
  "prism-choice": {
    unchosen: choiceOf(answers),
    chosen: choiceOf(answers, { value: "accept" }),
    clearable: choiceOf(answers, { label: "Your answer · click the chosen option again to clear it", value: "accept", clearable: true }),
    "with-detail": choiceOf(`<prism-choice-option value="now">Start now<span slot="detail">The first slice starts at once and the others wait for it.</span></prism-choice-option><prism-choice-option value="later">Later<span slot="detail">Nothing starts until you come back.</span></prism-choice-option>`, { label: "When to start" }),
    multiple: `<prism-choice label="Pick several" name="${id("catalog-choice")}" multiple><prism-choice-option value="a">Old notes<span slot="detail">Breaks two rules.</span></prism-choice-option><prism-choice-option value="b">${UNBROKEN}<span slot="detail">Breaks one rule.</span></prism-choice-option><prism-choice-option value="c" disabled>Plain decision</prism-choice-option></prism-choice>`,
    "many-items": choiceOf(repeat(12, (index: number) => `<prism-choice-option value="v${index}">${index % 3 ? `Option ${index + 1}` : `${UNBROKEN}-${index + 1}`}</prism-choice-option>`), { label: "Pick one of many" }),
    "long-text": choiceOf(`<prism-choice-option value="long">${LONG}<span slot="detail">${LONG}</span></prism-choice-option>`, { label: LONG }),
    "unbroken-name": choiceOf(`<prism-choice-option value="u">${UNBROKEN}<span slot="detail">${UNBROKEN}</span></prism-choice-option>`, { label: UNBROKEN })
  },
  "prism-choice-option": {
    unchecked: choiceOf(`<prism-choice-option value="a">Accept</prism-choice-option>`),
    checked: choiceOf(`<prism-choice-option value="a">Accept</prism-choice-option>`, { value: "a" }),
    danger: choiceOf(`<prism-choice-option value="r" tone="danger">Request changes</prism-choice-option>`, { value: "r" }),
    disabled: choiceOf(`<prism-choice-option value="l" disabled>Later</prism-choice-option>`),
    detail: choiceOf(`<prism-choice-option value="a">Accept<span slot="detail">The slices start in order.</span></prism-choice-option>`),
    "long-text": choiceOf(`<prism-choice-option value="a">${LONG}</prism-choice-option>`),
    "unbroken-name": choiceOf(`<prism-choice-option value="a">${UNBROKEN}</prism-choice-option>`)
  },
  "prism-chip-choice": {
    default: chipChoiceOf(["Yes", "No"]),
    chosen: chipChoiceOf(["Yes", "No"], { value: "o1" }),
    meta: chipChoiceOf(["Stop at the end of the first day", "Retry until the month closes"], { value: "o1", recommended: 1 }),
    wrap: `<div class="catalog-narrow">${chipChoiceOf(["Keep the export", "Drop the export", "Ask support first", "Decide at the next review"], { value: "o2" })}</div>`,
    "long-text": `<div class="catalog-narrow">${chipChoiceOf([LONG, "No"], { value: "o0", recommended: 0 })}</div>`,
    "unbroken-name": `<div class="catalog-narrow">${chipChoiceOf([UNBROKEN, "No"])}</div>`
  },
  "prism-segmented": {
    default: `<prism-segmented label="View"><span value="board">Board</span><span value="list">List</span><span value="graph">Graph</span></prism-segmented>`,
    chosen: `<prism-segmented label="View" value="list"><span value="board">Board</span><span value="list">List</span><span value="graph">Graph</span></prism-segmented>`,
    disabled: `<prism-segmented label="View" value="list" disabled><span value="board">Board</span><span value="list">List</span><span value="graph">Graph</span></prism-segmented>`,
    wrap: `<div class="catalog-narrow"><prism-segmented label="Show" value="all" wrap><span value="all">All 12</span><span value="needs-you">Needs you 2</span><span value="here">Launched from Prism 4</span><span value="other">Started outside Prism 6</span><span value="expired">Expired ${UNBROKEN}</span></prism-segmented></div>`,
    "long-text": `<div class="catalog-narrow"><prism-segmented label="${LONG}" value="a"><span value="a">${LONG}</span><span value="b">${LONG}</span></prism-segmented></div>`,
    "unbroken-name": `<div class="catalog-narrow"><prism-segmented label="Unbroken" value="u"><span value="u">${UNBROKEN}</span><span value="v">List</span></prism-segmented></div>`
  },
  "prism-stat": {
    default: `<prism-stat label="Open findings" value="3" hint="2 high"></prism-stat>`,
    tone: `<prism-stat label="Failing tests" value="12" tone="danger"></prism-stat><prism-stat label="Passing" value="48" tone="success"></prism-stat>`,
    inline: `<prism-stat layout="inline" label="questions wait on you" value="3" tone="accent"></prism-stat><prism-stat layout="inline" label="things to watch" value="2"></prism-stat>`,
    figure: `<prism-stat layout="figure" icon="lock" label="frozen tests, failing until built" value="7" tone="success"></prism-stat><prism-stat layout="figure" icon="document" label="contract clauses" value="4"></prism-stat>`,
    "long-text": `<prism-stat label="${LONG}" value="1284" hint="${LONG}"></prism-stat>`,
    "unbroken-name": `<prism-stat label="${UNBROKEN}" value="${UNBROKEN}"></prism-stat>`
  },
  "prism-meter": {
    empty: `<prism-meter label="Lease left" value="0"></prism-meter>`,
    partial: `<prism-meter label="Lease left" value="42"></prism-meter>`,
    full: `<prism-meter label="Lease left" value="100" tone="success"></prism-meter>`,
    unknown: `<prism-meter label="Indexing"></prism-meter>`,
    "long-text": `<prism-meter label="${LONG}" value="64" tone="warning"></prism-meter>`,
    "unbroken-name": `<prism-meter label="${UNBROKEN}" value="12" tone="danger"></prism-meter>`
  },
  "prism-loader": {
    default: `<prism-loader label="Loading the page"></prism-loader>`,
    large: `<prism-loader size="lg" label="Loading the page"></prism-loader>`,
    "long-text": `<prism-loader label="${LONG}"></prism-loader>`,
    "unbroken-name": `<prism-loader label="${UNBROKEN}"></prism-loader>`
  },
  "prism-spinner": {
    default: `<prism-spinner label="Loading the workspace"></prism-spinner>`,
    "long-text": `<prism-spinner label="${LONG}"></prism-spinner>`,
    "unbroken-name": `<prism-spinner label="${UNBROKEN}"></prism-spinner>`
  },
  "prism-avatar": {
    workspace: `<prism-avatar kind="workspace" name="payments"></prism-avatar><prism-avatar kind="workspace" name="demo"></prism-avatar>`,
    prism: `<prism-avatar kind="prism" name="Prism"></prism-avatar><prism-avatar kind="prism" name="Prism" size="sm"></prism-avatar><prism-avatar kind="prism" name="Prism" size="lg"></prism-avatar>`,
    agent: `<prism-avatar kind="agent" name="Claude on build-2"></prism-avatar><prism-avatar kind="agent" name="Codex on ci" size="sm"></prism-avatar><prism-avatar kind="agent" name="Claude on vm" size="lg"></prism-avatar>`,
    person: repeat(4, (index: number) => `<prism-avatar kind="person" name="Ada Lovelace" hue="${index + 1}"></prism-avatar>`) + `<prism-avatar kind="person" name="Grace Hopper" hue="3" size="lg"></prism-avatar>`,
    live: `<prism-avatar kind="agent" name="Claude on build-2" live></prism-avatar><prism-avatar kind="agent" name="Codex on ci" live breathing></prism-avatar>`,
    expired: `<prism-avatar kind="agent" name="Claude on build-2" expired></prism-avatar><prism-avatar kind="agent" name="Codex on ci" size="lg" expired></prism-avatar>`,
    "long-text": `<prism-avatar kind="person" name="${LONG}" hue="1"></prism-avatar><prism-avatar kind="agent" name="${LONG}" live></prism-avatar>`,
    "unbroken-name": `<prism-avatar kind="person" name="${UNBROKEN}" hue="4"></prism-avatar><prism-avatar kind="agent" name="${UNBROKEN}" expired></prism-avatar>`
  },
  "prism-panel": {
    card: `<prism-panel heading="Design" eyebrow="Slice"><p>The contract and its frozen tests.</p></prism-panel>`,
    plain: `<prism-panel heading="Diagram" variant="plain"><p>The slice's components.</p></prism-panel>`,
    inset: `<prism-panel heading="Verification" variant="inset"><p>The last passing run.</p></prism-panel>`,
    island: `<prism-panel heading="Views" variant="island"><p>Declared drawings.</p></prism-panel>`,
    "tools-and-footer": `<prism-panel heading="Review ledger" level="3"><prism-button slot="tools" size="sm" variant="ghost">Copy link</prism-button><p>Two open findings.</p><span slot="footer"><prism-button size="sm" variant="primary">Answer</prism-button></span></prism-panel>`,
    maximizable: `<prism-panel heading="Diagram" eyebrow="Slice" maximizable><p>Maximize fills the window; Restore or Escape brings it back.</p></prism-panel>`,
    region: `<prism-panel heading="In what order do the client and the server talk?" eyebrow="Sequence view" region><p>A region landmark named by its heading.</p></prism-panel>`,
    "many-items": `<prism-panel heading="Planned changes"><prism-button slot="tools" size="sm" variant="ghost">Filter</prism-button><prism-button slot="tools" size="sm" variant="ghost">Sort</prism-button><prism-button slot="tools" size="sm" variant="ghost">Copy</prism-button>${repeat(14, (index: number) => `<p>Change ${index + 1} of the slice.</p>`)}</prism-panel>`,
    "long-text": `<prism-panel heading="${LONG}" eyebrow="${LONG}" maximizable><prism-button slot="tools" size="sm" variant="ghost">${LONG}</prism-button><p>${LONG}</p><p slot="footer">${LONG}</p></prism-panel>`,
    "unbroken-name": `<prism-panel heading="${UNBROKEN}" eyebrow="${UNBROKEN}" variant="island"><prism-button slot="tools" size="sm" variant="ghost">${UNBROKEN}</prism-button><p>${UNBROKEN}</p></prism-panel>`
  },
  "prism-tree": {
    default: `<prism-tree label="Places"><prism-tree-item label="Attention" value="attention" selected><prism-badge slot="end">2</prism-badge></prism-tree-item><prism-tree-item label="Roadmap" value="roadmap"></prism-tree-item></prism-tree>`,
    nested: `<prism-tree label="Initiatives"><prism-tree-item label="Review app UI kit" value="kit" expanded><prism-tree-item label="Kit foundation" value="foundation"></prism-tree-item><prism-tree-item label="Kit containers" value="containers"><prism-tree-item label="Claims" value="claims"></prism-tree-item></prism-tree-item></prism-tree-item><prism-tree-item label="Harden request retries" value="retries"><prism-tree-item label="Timeout retries" value="timeout"></prism-tree-item></prism-tree-item></prism-tree>`,
    selected: `<prism-tree label="Library"><prism-tree-item label="Decisions" value="decisions"></prism-tree-item><prism-tree-item label="Requirements" value="requirements" selected><prism-badge slot="end">14</prism-badge></prism-tree-item></prism-tree>`,
    "group-heading": `<div class="prism-groups"><h3 class="prism-group-heading"><span>In progress</span><span class="prism-group-count">2</span></h3><prism-tree label="In progress"><prism-tree-item label="Harden request retries" value="retries"></prism-tree-item><prism-tree-item label="Export activity reports" value="exports"></prism-tree-item></prism-tree><h3 class="prism-group-heading"><span>${LONG}</span><span class="prism-group-count">128</span></h3><prism-tree label="Long group"><prism-tree-item label="Review app places" value="places"></prism-tree-item></prism-tree><h3 class="prism-group-heading"><span>${UNBROKEN}</span></h3><prism-tree label="Unbroken group"><prism-tree-item label="Kit foundation" value="foundation"></prism-tree-item></prism-tree></div>`,
    "foot-note": `<prism-tree label="Designed"><prism-tree-item label="Harden request retries" value="retries"></prism-tree-item></prism-tree><p class="prism-foot-note"><span class="prism-foot-note-glyph"><prism-icon name="clock" size="xs"></prism-icon></span><span>Shipped work moves to History. Emerging and unplanned items stay on the Roadmap.</span></p><p class="prism-foot-note"><span class="prism-foot-note-glyph"><prism-icon name="clock" size="xs"></prism-icon></span><span>${LONG} ${UNBROKEN}</span></p>`,
    folders: `<prism-tree label="Files" folders><prism-tree-item label="src" value="src" expanded><prism-icon slot="start" name="tree"></prism-icon><prism-tree-item label="retry" value="src/retry" expanded><prism-icon slot="start" name="tree"></prism-icon><prism-tree-item label="strategy.ts" value="src/retry/strategy.ts" selected><prism-icon slot="start" name="file"></prism-icon></prism-tree-item></prism-tree-item><prism-tree-item label="index.ts" value="src/index.ts"><prism-icon slot="start" name="file"></prism-icon></prism-tree-item></prism-tree-item><prism-tree-item label="README.md" value="README.md"><prism-icon slot="start" name="file"></prism-icon></prism-tree-item></prism-tree>`,
    "leaf-beside-parent": `<div class="prism-groups"><h3 class="prism-group-heading"><span>In progress</span></h3><prism-tree label="In progress" branching><prism-tree-item label="Initiative with one slice" value="one"><prism-icon slot="start" name="clock"></prism-icon></prism-tree-item></prism-tree><h3 class="prism-group-heading"><span>Designed</span></h3><prism-tree label="Initiatives with glyphs" branching><prism-tree-item label="Single-slice initiative" value="single"><prism-icon slot="start" name="clock"></prism-icon></prism-tree-item><prism-tree-item label="Multi-slice initiative" value="multi" expanded><prism-icon slot="start" name="clock"></prism-icon><prism-tree-item label="First slice" value="first"><prism-icon slot="start" name="clock"></prism-icon></prism-tree-item><prism-tree-item label="Second slice" value="second"><prism-icon slot="start" name="clock"></prism-icon></prism-tree-item></prism-tree-item></prism-tree></div>`,
    rail: `<prism-tree label="Rail" rail><prism-tree-item label="Attention" value="attention" selected><prism-icon slot="start" name="bell"></prism-icon><prism-badge slot="end" variant="count" solid size="sm">5</prism-badge></prism-tree-item><prism-tree-item label="Roadmap" value="roadmap"><prism-icon slot="start" name="roadmap"></prism-icon></prism-tree-item><prism-tree-item label="Requirements" value="requirements"><prism-icon slot="start" name="list"></prism-icon><span slot="end">4</span></prism-tree-item></prism-tree>`,
    "many-items": `<prism-tree label="Many initiatives">${repeat(30, (index: number) => `<prism-tree-item label="${index % 5 ? `Initiative ${index + 1}` : `${UNBROKEN}-${index + 1}`}" value="i${index}"${index === 2 ? " expanded" : ""}><prism-badge slot="end">${index * 3}</prism-badge>${index === 2 ? repeat(6, (child: any) => `<prism-tree-item label="Slice ${child + 1} of a long initiative" value="i${index}-${child}"></prism-tree-item>`) : ""}</prism-tree-item>`)}</prism-tree>`,
    "long-text": `<prism-tree label="Long"><prism-tree-item label="${LONG}" value="long" expanded><prism-badge slot="end">128</prism-badge><prism-tree-item label="${LONG}" value="long-child"></prism-tree-item></prism-tree-item></prism-tree>`,
    "unbroken-name": `<prism-tree label="Unbroken"><prism-tree-item label="${UNBROKEN}" value="unbroken" expanded><prism-tree-item label="${UNBROKEN}" value="unbroken-child"><prism-badge slot="end">${UNBROKEN}</prism-badge></prism-tree-item></prism-tree-item></prism-tree>`
  },
  "prism-tree-item": {
    leaf: `<prism-tree label="Leaf"><prism-tree-item label="Roadmap" value="roadmap"></prism-tree-item></prism-tree>`,
    advised: `<prism-tree label="Advised"><prism-tree-item label="Harnesses" value="harnesses"><prism-icon slot="start" name="sync" size="sm"></prism-icon><span slot="end" class="prism-advised" role="img" aria-label="Suggested change" tip="Suggested change"></span></prism-tree-item></prism-tree>`,
    collapsed: `<prism-tree label="Collapsed"><prism-tree-item label="Harden request retries" value="retries"><prism-tree-item label="Timeout retries" value="timeout"></prism-tree-item></prism-tree-item></prism-tree>`,
    expanded: `<prism-tree label="Expanded"><prism-tree-item label="Harden request retries" value="retries" expanded><prism-tree-item label="Timeout retries" value="timeout"></prism-tree-item></prism-tree-item></prism-tree>`,
    selected: `<prism-tree label="Selected"><prism-tree-item label="Attention" value="attention" selected><prism-badge slot="end">3</prism-badge></prism-tree-item></prism-tree>`,
    "long-text": `<prism-tree label="Long item"><prism-tree-item label="${LONG}" value="long"><prism-badge slot="end">7</prism-badge></prism-tree-item></prism-tree>`,
    "unbroken-name": `<prism-tree label="Unbroken item"><prism-tree-item label="${UNBROKEN}" value="unbroken"></prism-tree-item></prism-tree>`,
    glyphs: `<prism-tree label="Glyphs"><prism-tree-item label="Attention" value="attention"><prism-icon slot="start" name="bell"></prism-icon><prism-badge slot="end" variant="count" solid>5</prism-badge></prism-tree-item><prism-tree-item label="Harden request retries" value="retries" expanded tip="Harden request retries · In progress · 0 of 5 shipped"><prism-status slot="start" value="in-progress" glyph-only></prism-status><span slot="end">0/5</span><prism-tree-item label="Retry timed-out requests until a total deadline" value="timeout" tip="Retry timed-out requests until a total deadline · Design"><prism-phase slot="start" phase="design" label="Design"></prism-phase></prism-tree-item><prism-tree-item label="Retry dropped connections" value="dropped" tip="Retry dropped connections · Blocked"><prism-phase slot="start" phase="build" label="Build"></prism-phase><span slot="end" class="prism-tree-flag">Blocked</span></prism-tree-item></prism-tree-item></prism-tree>`,
    flag: `<prism-tree label="Flags"><prism-tree-item label="Retry dropped connections" value="dropped" tip="Retry dropped connections · Build · Blocked"><prism-phase slot="start" phase="build" label="Build · Blocked"></prism-phase><span slot="end" class="prism-tree-flag">Blocked</span></prism-tree-item><prism-tree-item label="CSV-only exports" value="csv" tip="CSV-only exports · Superseded 3 Nov"><prism-status slot="start" value="superseded" glyph-only aria-hidden="true"></prism-status><span slot="end" class="prism-tree-flag is-muted">Superseded</span><span slot="end">3 Nov</span></prism-tree-item><prism-tree-item label="deadline.ts" value="deadline" tip="deadline.ts · Differs on feature/deadline and feature/jitter"><prism-icon slot="start" name="file" size="sm"></prism-icon><span slot="end" class="prism-tree-flag is-warning">Differs on 2</span></prism-tree-item><prism-tree-item label="${LONG}" value="flag-long"><prism-phase slot="start" phase="build" label="Build · Blocked"></prism-phase><span slot="end" class="prism-tree-flag">Blocked</span></prism-tree-item><prism-tree-item label="${UNBROKEN}" value="flag-unbroken"><prism-status slot="start" value="superseded" glyph-only aria-hidden="true"></prism-status><span slot="end" class="prism-tree-flag is-muted">Superseded</span></prism-tree-item></prism-tree>`,
    link: `<prism-tree label="Links"><prism-tree-item label="Roadmap" value="roadmap" href="#roadmap"><prism-icon slot="start" name="roadmap"></prism-icon></prism-tree-item><prism-tree-item label="Requirements" value="requirements" href="#requirements"><prism-icon slot="start" name="list"></prism-icon><span slot="end">4</span></prism-tree-item></prism-tree>`,
    meta: `<prism-tree label="Meta"><prism-tree-item label="Harden request retries" value="meta-retries" meta="6" expanded><prism-status slot="start" value="in-progress" glyph-only></prism-status><prism-tree-item label="api · claude/retry-deadline" value="meta-branch" meta="5"><prism-icon slot="start" name="branch" size="sm"></prism-icon><prism-avatar slot="end" kind="person" name="Sam Ortiz" size="sm"></prism-avatar></prism-tree-item></prism-tree-item><prism-tree-item label="Wait for retry budgets" value="meta-waiting" meta="No changes yet"><prism-status slot="start" value="in-progress" glyph-only></prism-status></prism-tree-item><prism-tree-item label="${LONG}" value="meta-long" meta="12"></prism-tree-item></prism-tree>`
  },
  "prism-rail": {
    default: `<prism-rail label="Places">${railPlaces()}</prism-rail>`,
    head: `<prism-rail label="Places with a head"><prism-rail-item slot="head" label="Collapse the sidebar" tip="Collapse the sidebar ([)" icon="panel-left" aria-expanded="true"></prism-rail-item>${railPlaces()}</prism-rail>`,
    collapsed: `<prism-rail label="Places, sidebar hidden"><prism-rail-item slot="head" label="Expand the sidebar" tip="Expand the sidebar ([)" icon="panel-left" aria-expanded="false"></prism-rail-item>${railPlaces({ current: "knowledge", count: 0 })}</prism-rail>`,
    "many-places": `<prism-rail label="Many places">${repeat(12, (index: number) => `<prism-rail-item value="p${index}" label="Place ${index + 1}" icon="${["bell", "tree", "roadmap", "book", "clock", "grid"][index % 6]}" pressed="${index === 3 ? "true" : "false"}"${index === 0 ? ` count="128" count-label="128 questions"` : ""}></prism-rail-item>`)}</prism-rail>`,
    "long-text": `<prism-rail label="${LONG}"><prism-rail-item value="long" label="${LONG}" icon="book" pressed="true" count="12345" count-label="12345 questions"></prism-rail-item></prism-rail>`,
    "unbroken-name": `<prism-rail label="${UNBROKEN}"><prism-rail-item value="unbroken" label="${UNBROKEN}" icon="tree" pressed="false"></prism-rail-item></prism-rail>`
  },
  "prism-rail-item": {
    default: `<prism-rail label="One place"><prism-rail-item value="work" label="Work" icon="tree" pressed="false"></prism-rail-item></prism-rail>`,
    pressed: `<prism-rail label="Current place"><prism-rail-item value="work" label="Work" icon="tree" pressed="true"></prism-rail-item></prism-rail>`,
    count: `<prism-rail label="Place with a count"><prism-rail-item value="attention" label="Attention" icon="bell" pressed="false" count="3" count-label="3 questions"></prism-rail-item><prism-rail-item value="attention-some" label="Attention" icon="bell" pressed="false" count="12" count-label="12 questions"></prism-rail-item><prism-rail-item value="attention-many" label="Attention" icon="bell" pressed="true" count="128" count-label="128 questions"></prism-rail-item></prism-rail>`,
    toggle: `<prism-rail label="Sidebar button"><prism-rail-item value="toggle" label="Collapse the sidebar" tip="Collapse the sidebar ([)" icon="panel-left" aria-expanded="true"></prism-rail-item></prism-rail>`,
    small: `<prism-rail-item value="attention" label="Attention" icon="bell" size="sm" count="3" count-label="3 questions"></prism-rail-item>`,
    "long-text": `<prism-rail label="Long place"><prism-rail-item value="long" label="${LONG}" icon="book" pressed="false" count="7" count-label="7 records"></prism-rail-item></prism-rail>`,
    "unbroken-name": `<prism-rail label="Unbroken place"><prism-rail-item value="unbroken" label="${UNBROKEN}" icon="clock" pressed="true"></prism-rail-item></prism-rail>`
  },
  "prism-place-head": {
    default: `<prism-place-head heading="Work" subtitle="Designed and not shipped"></prism-place-head>`,
    "no-subtitle": `<prism-place-head heading="Attention"></prism-place-head>`,
    end: `<prism-place-head heading="Knowledge" subtitle="Records behind the work"><prism-button slot="end" variant="ghost" shape="square" size="sm" label="Hide the sidebar" tip="Hide the sidebar ([)"><prism-icon name="panel-left" size="sm"></prism-icon></prism-button></prism-place-head>`,
    "long-text": `<prism-place-head heading="${LONG}" subtitle="${LONG}"><prism-button slot="end" variant="ghost" shape="square" size="sm" label="Hide the sidebar"><prism-icon name="panel-left" size="sm"></prism-icon></prism-button></prism-place-head>`,
    "unbroken-name": `<prism-place-head heading="${UNBROKEN}" subtitle="${UNBROKEN}"></prism-place-head>`
  },
  "prism-listbox": {
    default: `<prism-listbox label="Results"><prism-list-item value="kit">Review app UI kit<span slot="meta">Initiative</span></prism-list-item><prism-list-item value="containers">Kit containers<span slot="meta">Slice</span></prism-list-item></prism-listbox>`,
    active: `<prism-listbox label="Active result"><prism-list-item value="a" active>Roadmap<span slot="meta">Place</span></prism-list-item><prism-list-item value="b">Attention<span slot="meta">Place</span></prism-list-item></prism-listbox>`,
    selected: `<prism-listbox label="Selected result"><prism-list-item value="a">Design</prism-list-item><prism-list-item value="b" selected>Diagram</prism-list-item></prism-listbox>`,
    "first-current": `<prism-listbox label="Results with a current first" first-current><prism-list-item value="a">Roadmap<span slot="meta">Place</span></prism-list-item><prism-list-item value="b">Attention<span slot="meta">Place</span></prism-list-item></prism-listbox>`,
    "with-field": `<prism-field id="catalog-listbox-field" type="search" label="Jump to" name="jump" placeholder="Type, then ArrowDown"></prism-field><prism-listbox label="Matches" for="catalog-listbox-field"><prism-list-item value="r">Roadmap<span slot="meta">Place</span></prism-list-item><prism-list-item value="t">Timeout retries<span slot="meta">Slice</span></prism-list-item></prism-listbox>`,
    "many-items": `<prism-listbox label="Many results">${repeat(40, (index: number) => `<prism-list-item value="r${index}">${index % 4 ? `Result ${index + 1}` : `${UNBROKEN}-${index + 1}`}<span slot="meta">${index % 3 ? "Slice" : "Decision · Proposed"}</span></prism-list-item>`)}</prism-listbox>`,
    "long-text": `<prism-listbox label="Long results"><prism-list-item value="l">${LONG}<span slot="meta">${LONG}</span></prism-list-item></prism-listbox>`,
    "unbroken-name": `<prism-listbox label="Unbroken results"><prism-list-item value="u">${UNBROKEN}<span slot="meta">${UNBROKEN}</span></prism-list-item></prism-listbox>`
  },
  "prism-list-item": {
    default: `<prism-listbox label="One result"><prism-list-item value="a">Kit controls</prism-list-item></prism-listbox>`,
    active: `<prism-listbox label="Active option"><prism-list-item value="a" active>Kit controls</prism-list-item></prism-listbox>`,
    selected: `<prism-listbox label="Selected option"><prism-list-item value="a" selected>Kit controls</prism-list-item></prism-listbox>`,
    meta: `<prism-listbox label="Option with kind"><prism-list-item value="a">Retry with a deadline<span slot="meta">Decision · Accepted</span></prism-list-item></prism-listbox>`,
    "two-line": `<prism-listbox label="Two-line options" first-current><prism-list-item value="a"><prism-icon slot="icon" name="layers" size="sm"></prism-icon>Retry timed-out requests until a total deadline<span slot="detail">Harden request retries · Claude on build-2, design</span><span slot="meta">${claimOf({ variant: "avatar" })} Slice</span></prism-list-item><prism-list-item value="b"><prism-icon slot="icon" name="code" size="sm"></prism-icon>strategy.ts<span slot="detail">src/retry/strategy.ts</span><span slot="meta">File</span></prism-list-item></prism-listbox>`,
    disabled: `<prism-listbox label="Options with one not offered"><prism-list-item value="a">Large model</prism-list-item><prism-list-item value="b" disabled>Old model<span slot="meta">Not offered</span></prism-list-item></prism-listbox>`,
    highlight: `<prism-listbox label="Highlighted match"><prism-list-item value="a"><prism-icon slot="icon" name="list" size="sm"></prism-icon><mark>Retry</mark> requirements<span slot="detail">Requirements</span><span slot="meta">Requirements</span></prism-list-item></prism-listbox>`,
    "long-text": `<prism-listbox label="Long option"><prism-list-item value="a">${LONG}<span slot="meta">Slice</span></prism-list-item></prism-listbox>`,
    "unbroken-name": `<prism-listbox label="Unbroken option"><prism-list-item value="a">${UNBROKEN}</prism-list-item></prism-listbox>`
  },
  "prism-dialog": {
    closed: opener("Open the record store", `<prism-dialog heading="Record store"><p>Records live in a shared store.</p><prism-field type="text" label="Filter" name="filter"></prism-field><span slot="footer-note">Copying puts the location on the clipboard.</span><prism-button slot="footer" variant="primary">Copy location</prism-button></prism-dialog>`),
    center: opener("Open a small dialog", `<prism-dialog heading="Switch project" size="sm"><p>Pick the project this page shows.</p></prism-dialog>`),
    start: opener("Open the navigation drawer", `<prism-dialog heading="Navigation" placement="start" bare><prism-tree label="Drawer places"><prism-tree-item label="Attention" value="attention" selected></prism-tree-item><prism-tree-item label="Roadmap" value="roadmap"></prism-tree-item></prism-tree></prism-dialog>`),
    flush: opener("Open the places drawer", `<prism-dialog heading="Navigation" placement="start" bare flush><prism-rail label="Drawer places">${railPlaces()}</prism-rail></prism-dialog>`),
    top: opener("Open a dialog at the top", `<prism-dialog heading="Command palette" placement="top" size="lg" bare><prism-field type="search" variant="bare" label="Search or jump to" name="top"><prism-icon slot="start" name="search"></prism-icon><prism-kbd slot="end">Esc</prism-kbd></prism-field><p>Results hang below the top bar.</p></prism-dialog>`),
    bare: opener("Open a bare dialog", `<prism-dialog heading="Diagram" bare><p>The content draws its own header; Escape closes it.</p></prism-dialog>`),
    bottom: opener("Open the bottom sheet", `<prism-dialog heading="Diagram" placement="bottom"><p>The slice's diagram on a phone.</p></prism-dialog>`),
    end: opener("Open the evidence drawer", `<prism-dialog heading="Evidence" placement="end" modeless><p>The evidence of a finding, beside the page.</p></prism-dialog>`),
    modeless: opener("Open a modeless dialog", `<prism-dialog heading="Evidence" placement="end" modeless><p>The page behind stays usable; Escape closes this.</p></prism-dialog>`),
    "fixed-height": opener("Open a fixed-height dialog", `<prism-dialog heading="Settings" size="lg" height="fixed"><p>The dialog keeps its height whatever it shows; on a phone it fills the window.</p></prism-dialog>`),
    subheading: opener("Open a dialog with a subheading", `<prism-dialog heading="Workspace settings" subheading="Exports" size="lg" height="fixed"><p>The subheading names what the dialog configures.</p></prism-dialog>`),
    alert: opener("Open an alert dialog", `<prism-dialog heading="Discard 2 unsaved changes?" size="sm" alert><p>The workspace name and the issue labels go back to their saved values.</p><prism-button slot="footer" variant="danger">Discard</prism-button><prism-button slot="footer" variant="primary" autofocus>Keep editing</prism-button></prism-dialog>`),
    "long-content": opener("Open a long dialog", `<prism-dialog heading="Command palette" size="lg">${repeat(30, (index: number) => `<p>Paragraph ${index + 1} of a body that scrolls inside the dialog.</p>`)}</prism-dialog>`),
    "long-text": opener(LONG, `<prism-dialog heading="${LONG}"><p>${LONG} ${LONG}</p></prism-dialog>`),
    "unbroken-name": opener(UNBROKEN, `<prism-dialog heading="${UNBROKEN}"><p>${UNBROKEN}</p></prism-dialog>`)
  },
  "prism-popover": {
    closed: popoverFor("Show the working agents", `<p>Claude on build-2 · Agent · implementation · 41 min left</p>`, { heading: "Agents at work" }),
    open: popoverFor("Show the record", `<p>Opens anchored to its button and stays inside the window.</p><prism-button size="sm">Copy link</prism-button>`, { heading: "Record" }),
    "long-content": popoverFor("Show many lines", repeat(30, (index: number) => `<p>Line ${index + 1} of a popover that scrolls inside itself.</p>`), { heading: "Many lines" }),
    "long-text": popoverFor(LONG, `<p>${LONG} ${LONG}</p>`, { heading: LONG }),
    "unbroken-name": popoverFor(UNBROKEN, `<p>${UNBROKEN}</p>`, { heading: UNBROKEN }),
    anchored: anchoredFor("Open a note beside this", `<prism-note type="comment" state="open">${noteAuthor("Dana Okafor")}<p>Should the signature cover the file name too?</p>${noteActions(true)}</prism-note>`, { heading: "Note on Signed export" }),
    "anchored-below": anchoredFor("Open a note below this", `<prism-note type="comment" state="open">${noteAuthor("Dana Okafor")}<p>The margin is too narrow, so the note opens below its words.</p></prism-note>`, { heading: "Note on Signed export", below: true }),
    "pinned-foot": anchoredFor("Open a long thread", `<prism-note type="comment" state="open">${noteAuthor("Claude", { agent: true, item: "Export activity reports" })}<p>Which key signs the export?</p>${noteThread(16)}</prism-note>`, { heading: "Note on Signed export", foot: `<prism-field type="textarea" label="Reply"></prism-field>` })
  },
  "prism-hover-card": {
    short: hoverCardFor("Show a short card", `<p class="eyebrow">Initiative</p><h3>Shared record store</h3><p>Let every checkout and machine of a workspace share one record store.</p>`),
    "long-content": hoverCardFor("Show a long section", `${hoverCardActions}<prism-doc class="document-content"><h2>4. Move existing records into the store once</h2>${repeat(24, (index: number) => `<p>Paragraph ${index + 1} of a linked section that is taller than the room beside its link, so the card's body scrolls while its head stays.</p>`)}</prism-doc>`),
    wide: hoverCardFor("Show a wide card", `<p class="eyebrow">Document</p><h3>Totals</h3><p>A short document that still takes the card's full width.</p>`, { wide: true }),
    "with-actions": hoverCardFor("Show a card with actions", `${hoverCardActions}<p class="eyebrow">Document</p><h3>Record store git sync</h3><p>Sync the record store through Git.</p>`),
    "long-text": hoverCardFor(LONG, `${hoverCardActions}<h3>${LONG}</h3><p>${LONG} ${LONG}</p>`),
    "unbroken-name": hoverCardFor(UNBROKEN, `<h3>${UNBROKEN}</h3><p>${UNBROKEN}</p>`)
  },
  "prism-picker": {
    default: pickerOf(),
    open: pickerOf({ caption: "Click to open: the effort below the list keeps it open after a choice", extra: pickerEffort }),
    filtered: pickerOf({ caption: "Type in the filter to keep only the matching models", options: repeat(12, (index: any) => `<prism-list-item value="m${index}">Model ${index + 1}<span slot="detail">${index % 2 ? "Efficient for routine tasks" : "Best for everyday, complex tasks"}</span></prism-list-item>`), value: "m0", display: "Model 1" }),
    empty: pickerOf({ caption: "The host reported no models", options: "", extra: `<p slot="empty">The host reported no models.</p>`, value: "", display: "Host default", detail: "Host default effort" }),
    busy: pickerOf({ busy: true, display: "Reading the host’s models…", detail: "" }),
    invalid: pickerOf({ invalid: true, error: "Not offered: this host does not offer the model old-model." }),
    disabled: pickerOf({ disabled: true, hint: "Any available host chooses its model itself." }),
    "long-text": pickerOf({ label: LONG, heading: LONG, display: LONG, detail: LONG, hint: LONG, options: `<prism-list-item value="long">${LONG}<span slot="detail">${LONG}</span></prism-list-item>`, value: "long" }),
    "unbroken-name": pickerOf({ label: UNBROKEN, heading: UNBROKEN, display: UNBROKEN, detail: "High effort", options: `<prism-list-item value="u">${UNBROKEN}<span slot="detail">${UNBROKEN}</span></prism-list-item>`, value: "u" })
  },
  "prism-menu-picker": {
    default: menuPickerOf(),
    open: `<p class="catalog-quiet">Click the button to open the menu.</p>${menuPickerOf({ value: "studio" })}`,
    unavailable: menuPickerOf({ value: "", placeholder: "Only recorded", disabled: true, live: false, groups: `<prism-menu-group label="The session that asked"><prism-menu-item type="radio" value="wake" disabled>Claude Code in prism/main<span slot="detail">No computer that can send a wake is online.</span></prism-menu-item></prism-menu-group>` }),
    disabled: menuPickerOf({ disabled: true }),
    "long-text": menuPickerOf({ label: LONG, heading: LONG, value: "long", groups: `<prism-menu-group label="${LONG}"><prism-menu-item type="radio" value="long" data-display="${LONG}">${LONG}<span slot="detail">${LONG}</span></prism-menu-item></prism-menu-group>` }),
    "unbroken-name": menuPickerOf({ label: UNBROKEN, heading: UNBROKEN, value: "u", groups: `<prism-menu-group label="${UNBROKEN}"><prism-menu-item type="radio" value="u">${UNBROKEN}<span slot="detail">${UNBROKEN}</span></prism-menu-item></prism-menu-group>` })
  },
  "prism-goes-to": {
    several: goesToOf(GOES_TO_TARGETS),
    one: goesToOf(GOES_TO_TARGETS.slice(0, 1)),
    unavailable: goesToOf([GOES_TO_TARGETS[2], { ...GOES_TO_TARGETS[1], value: "new-session@mini", display: "New session · mini", label: "On mini", reason: "mini is offline.", detail: "Offline" }]),
    "long-text": `<div class="catalog-narrow">${goesToOf([{ ...GOES_TO_TARGETS[0], display: LONG, label: LONG, detail: LONG }, GOES_TO_TARGETS[1]], ` label="${LONG}"`)}</div>`,
    "unbroken-name": `<div class="catalog-narrow">${goesToOf([{ ...GOES_TO_TARGETS[0], display: UNBROKEN, label: UNBROKEN }])}</div>`
  },
  "prism-disclosure": {
    closed: `<prism-disclosure summary="Earlier runs"><p>Three runs.</p></prism-disclosure>`,
    open: `<prism-disclosure summary="Raw record" open><prism-code><pre><code>{ "status": "passing" }</code></pre></prism-code></prism-disclosure>`,
    "long-text": `<prism-disclosure summary="${LONG}" open><p>${LONG}</p></prism-disclosure>`,
    "unbroken-name": `<prism-disclosure summary="${UNBROKEN}" open><p>${UNBROKEN}</p></prism-disclosure>`
  },
  "prism-empty-state": {
    default: `<prism-empty-state heading="No views yet"><p>The slice declares them when its design is written.</p></prism-empty-state>`,
    "with-action": `<prism-empty-state heading="Nothing waits for you"><p>Answered gates move to Earlier.</p><prism-button size="sm">Open the roadmap</prism-button></prism-empty-state>`,
    "long-text": `<prism-empty-state heading="${LONG}"><p>${LONG}</p></prism-empty-state>`,
    "unbroken-name": `<prism-empty-state heading="${UNBROKEN}"><p>${UNBROKEN}</p></prism-empty-state>`
  },
  "prism-banner": {
    info: `<prism-banner tone="info" heading="The review app restarted"><p>This page reconnected.</p></prism-banner>`,
    warning: `<prism-banner tone="warning" heading="The claim expired"><p>Nobody holds the slice.</p></prism-banner>`,
    danger: `<prism-banner tone="danger" heading="The review app stopped"><p>This page is no longer live.</p></prism-banner>`,
    success: `<prism-banner tone="success" heading="Verification passed"><p>The slice is done.</p></prism-banner>`,
    dismissible: `<prism-banner tone="warning" heading="This page belongs to one session" dismissible><p>Another session may show this project elsewhere.</p></prism-banner>`,
    actions: `<prism-banner tone="info" heading="This tab can only read." dismissible><p>It was opened from a review link.</p><prism-button slot="actions" size="sm" shrink icon="external" text="Open a tab that can make changes"></prism-button></prism-banner>`,
    "long-text": `<prism-banner tone="info" heading="${LONG}" dismissible><p>${LONG} ${LONG}</p></prism-banner>`,
    "unbroken-name": `<prism-banner tone="danger" heading="${UNBROKEN}"><p>${UNBROKEN}</p></prism-banner>`
  },
  "prism-toast": {
    hidden: `<prism-toast></prism-toast><p class="catalog-note">The page's one toast shows a message at the bottom of the window for five seconds.</p>`,
    shown: toastButton("Show a message", "Answer sent", "success"),
    action: `<prism-button data-toast="Prism updated to release 0.33.0" data-tone="info" data-toast-action="Update plugins">Show a message with an action</prism-button>`,
    "long-text": toastButton("Show a long message", LONG, "info"),
    "unbroken-name": toastButton("Show an unbroken message", UNBROKEN, "warning")
  },
  "prism-claim": {
    avatar: claimOf({ variant: "avatar" }),
    inline: claimOf({ variant: "inline" }) + claimOf({ variant: "inline", label: "Michael on ci", host: "Codex", activity: "design", left: 180 }),
    strip: claimOf({ variant: "strip" }) + claimOf({ variant: "strip", label: "Michael on build-2", host: "Claude Code" }),
    expired: claimOf({ variant: "inline", label: "Claude on vm", activity: "design", left: -4 }) + claimOf({ variant: "avatar", label: "Claude on vm", left: -4 }),
    "expired-strip": claimOf({ variant: "strip", label: "Claude on vm", left: -95 }),
    model: claimOf({ variant: "inline", label: "Michael on build-2", host: "Codex", model: "gpt-5.5" }) + claimOf({ variant: "inline", label: "Claude on vm", model: "claude-opus-5-5", activity: "design" }) + claimOf({ variant: "strip", label: "Michael on build-2", host: "Claude Code", model: "claude-opus-5-5" }) + claimOf({ variant: "avatar", label: "Michael on build-2", host: "Codex", model: "gpt-5.5" }),
    session: claimOf({ variant: "inline", label: "Michael on runner", host: "Claude Code", model: "claude-opus-5-5", session: SESSION_URL }) + claimOf({ variant: "inline", label: "Michael on runner", host: "Claude Code", session: SESSION_URL, activity: "design", left: -6 }) + claimOf({ variant: "avatar", label: "Michael on runner", host: "Claude Code", session: SESSION_URL }),
    "session-strip": claimOf({ variant: "strip", label: "Michael on runner", host: "Claude Code", model: "claude-opus-5-5", session: SESSION_URL }) + claimOf({ variant: "strip", label: LONG, host: LONG, session: SESSION_URL, left: -95 }),
    "long-text": claimOf({ variant: "inline", label: LONG }) + claimOf({ variant: "strip", label: LONG, left: 3000 }) + claimOf({ variant: "inline", label: "Michael on build-2", host: LONG, model: LONG }) + claimOf({ variant: "strip", label: LONG, host: LONG, model: LONG }),
    "unbroken-name": claimOf({ variant: "inline", label: UNBROKEN }) + claimOf({ variant: "strip", label: UNBROKEN, left: -3000 }) + claimOf({ variant: "strip", label: "Claude on vm", model: UNBROKEN })
  },
  "prism-time": {
    ago: timeOf(-7) + " · " + timeOf(-0.2) + " · " + timeOf(-3000),
    short: `<prism-time format="short" datetime="${minutesFrom(-7)}"></prism-time> · <prism-time format="short" datetime="${minutesFrom(-0.2)}"></prism-time> · <prism-time format="short" datetime="${minutesFrom(-150)}"></prism-time>`,
    left: `<prism-time format="left" datetime="${minutesFrom(30)}"></prism-time> · <prism-time format="left" datetime="${minutesFrom(180)}"></prism-time>`,
    expired: `<prism-time format="left" datetime="${minutesFrom(-4)}"></prism-time>`,
    "long-text": `<span class="catalog-note">${html(LONG)}, asked <prism-time datetime="${minutesFrom(-12)}"></prism-time></span>`,
    "unbroken-name": `<span class="catalog-note">${UNBROKEN} <prism-time format="short" datetime="${minutesFrom(-12)}"></prism-time></span>`
  },
  "prism-stepper": {
    default: stepper(3),
    early: stepper(1),
    shipped: stepper(6),
    vertical: `<prism-stepper label="Build steps" orientation="vertical">${["Reading files", "Splitting fragments", "Embedding fragments", "Building the graph", "Writing the index"].map((name, index) => `<prism-step state="${index < 2 ? "done" : index === 2 ? "current" : "upcoming"}">${name}${index === 2 ? '<prism-meter slot="detail" label="Embedding fragments" value="40"></prism-meter><span slot="detail">1,204 of 3,000 fragments · 40%</span>' : ""}</prism-step>`).join("")}</prism-stepper>`,
    "many-items": `<prism-stepper label="Many steps">${repeat(18, (index: number) => `<prism-step phase="${PHASES[index % 6]}" state="${index < 7 ? "done" : index === 7 ? "current" : "upcoming"}">Step ${index + 1}</prism-step>`)}</prism-stepper>`,
    "long-text": `<prism-stepper label="Long steps">${PHASES.map((phase, index) => `<prism-step phase="${phase}" state="${index < 2 ? "done" : index === 2 ? "current" : "upcoming"}">${LONG}</prism-step>`).join("")}</prism-stepper>`,
    "unbroken-name": `<prism-stepper label="Unbroken steps">${PHASES.map((phase, index) => `<prism-step phase="${phase}" state="${index < 4 ? "done" : index === 4 ? "current" : "upcoming"}">${UNBROKEN}</prism-step>`).join("")}</prism-stepper>`
  },
  "prism-step": {
    done: `<prism-stepper label="Done step"><prism-step phase="requirements" state="done">Requirements</prism-step></prism-stepper>`,
    current: `<prism-stepper label="Current step"><prism-step phase="build" state="current">Build</prism-step></prism-stepper>`,
    upcoming: `<prism-stepper label="Upcoming step"><prism-step phase="shipped" state="upcoming">Shipped</prism-step></prism-stepper>`,
    "long-text": `<prism-stepper label="Long step"><prism-step phase="design" state="current">${LONG}</prism-step></prism-stepper>`,
    "unbroken-name": `<prism-stepper label="Unbroken step"><prism-step phase="review" state="done">${UNBROKEN}</prism-step></prism-stepper>`
  },
  "prism-breadcrumbs": {
    default: crumbs(["Roadmap", "Review app UI kit", "Kit containers"]),
    "one-crumb": crumbs(["Attention"]),
    "current-only": crumbs(["Roadmap", "Review app UI kit", UNBROKEN]).replace("<prism-breadcrumbs>", "<prism-breadcrumbs current-only>"),
    "many-items": crumbs(Array.from({ length: 12 }, (_, index) => `Level ${index + 1}`)),
    "long-text": crumbs(["Roadmap", LONG, LONG]),
    "unbroken-name": crumbs(["Roadmap", UNBROKEN, "Retry timed-out requests until a total deadline"])
  },
  "prism-maximize": {
    default: `<prism-maximize></prism-maximize>`,
    maximized: `<prism-maximize maximized></prism-maximize>`,
    floating: `<div class="catalog-document"><prism-maximize floating></prism-maximize><prism-doc><h3>Contract</h3><p>The button floats at the top end corner beside the first lines.</p></prism-doc></div>`,
    "long-text": `<prism-panel heading="${LONG}" maximizable><p>${LONG}</p></prism-panel>`,
    "unbroken-name": `<prism-panel heading="${UNBROKEN}" maximizable><p>${UNBROKEN}</p></prism-panel>`
  },
  "prism-contents": {
    default: contentsOf(["Retries", "Deadline", "Backoff"]),
    current: contentsOf(["Retries", "Deadline", "Backoff"], { current: 1 }),
    "with-tools": contentsOf(["Retries", "Deadline", "Backoff"], { tools: `<prism-maximize slot="tools"></prism-maximize>` }),
    folded: contentsOf(["Retries", "Deadline", "Backoff"], { open: false }),
    "long-text": contentsOf([LONG, LONG, "Backoff"], { heading: LONG }),
    "unbroken-name": contentsOf([UNBROKEN, "Deadline", UNBROKEN]),
    "many-items": contentsOf(Array.from({ length: 40 }, (_, index) => `Section ${index + 1}`), { current: 0 })
  },
  "prism-doc": {
    default: `<prism-doc><h3>Contract</h3><p>The review server serves every file under the kit folder.</p></prism-doc>`,
    rich: `<prism-doc><h2>Retries</h2><p>A request retries with <code>backoff</code> until <a href="#entry-prism-doc">a total deadline</a>.</p><ul><li>Each retry waits longer.</li><li>No retry outlives the deadline.</li></ul><blockquote><p>Retries never hide a failure.</p></blockquote><table><tr><th>Term</th><th>Meaning</th></tr><tr><td>Deadline</td><td>The time the last retry must end by.</td></tr></table><pre><code><span class="tok-keyword">const</span> deadline = <span class="tok-number">30</span>;</code></pre></prism-doc>`,
    notes: noteDoc(`<h3 data-block="0">Signed export</h3><p data-block="1">The system shall produce a report <mark data-notes="n-1">signed with the <mark data-notes="n-1 n-2">service key</mark></mark> within one minute.<prism-note-marker count="2" state="open" label="2 open notes"></prism-note-marker></p><p data-block="2" data-notes="n-3" data-current>A signature lets a reader check the report.<prism-note-marker count="1" state="open" current label="1 open note"></prism-note-marker></p><p data-block="3" data-notes="n-4" data-tone="changed">Downloads need a fresh sign-in.<prism-note-marker count="1" state="changed" label="1 note on text changed since"></prism-note-marker></p><p data-block="4">An addressed note highlights nothing.<prism-note-marker count="12" state="addressed" label="12 addressed notes"></prism-note-marker></p>`),
    diff: `<prism-doc><h3>Retries</h3><p data-diff="changed">A request retries until the total deadline<ins class="prism-doc-ins">, counted from the first attempt,</ins> elapses<del class="prism-doc-del">, at most three times</del>.</p><p data-diff="removed">Each retry waits between 100 and 400 milliseconds.</p><p data-diff="added">Each retry waits up to half the previous wait.</p><ul><li>Recover from short failures.</li><li data-diff="added">Count the deadline from the first attempt.</li><li data-diff="removed">Retry forever.</li></ul></prism-doc>`,
    "notes-with-changes": noteDoc(`<h3 data-block="0">Retries</h3><p data-block="1" data-diff="changed">A request retries until the total deadline<ins class="prism-doc-ins">, <mark data-notes="n-1">counted from the first attempt</mark>,</ins> elapses<del class="prism-doc-del">, at most three times</del>.<prism-note-marker count="1" state="open" label="1 open note"></prism-note-marker></p><p data-block="2" data-diff="added" data-notes="n-2">Each retry waits a random interval.<prism-note-marker count="1" state="open" label="1 open note"></prism-note-marker></p><p data-diff="added" data-block="3">Each retry waits up to half the previous wait.</p><ul><li data-block="4">Recover from short failures.</li><li data-diff="removed">Keep each retry cheap for the server.</li></ul>`),
    "long-text": `<prism-doc><h3>${LONG}</h3><p>${LONG} ${LONG}</p></prism-doc>`,
    "unbroken-name": `<prism-doc><h3>${UNBROKEN}</h3><p><code>${UNBROKEN}</code></p><table><tr><th>${UNBROKEN}</th><td>${UNBROKEN}</td></tr></table></prism-doc>`
  },
  "prism-canvas": {
    default: canvasOf(1),
    "zoomed-out": canvasOf(0.4),
    "zoomed-in": canvasOf(2.2),
    pannable: canvasOf(1, " pannable"),
    empty: `<prism-canvas class="catalog-canvas"></prism-canvas>`
  },
  "prism-code": {
    default: `<prism-code language="js"><pre><code>export const KIT_ELEMENTS = [];</code></pre></prism-code>`,
    numbers: `<prism-code language="js" numbers start="7"><pre><code>const first = 1;
const second = 2;
const third = 3;</code></pre></prism-code>`,
    syntax: `<prism-code language="js" numbers><pre><code><span class="tok-comment">// Retry until the deadline.</span>
<span class="tok-keyword">export function</span> <span class="tok-function">retry</span>(<span class="tok-attr">task</span>: <span class="tok-type">Task</span>) {
  <span class="tok-keyword">return</span> <span class="tok-string">"done"</span> + <span class="tok-number">42</span> + <span class="tok-unknown">other</span>;
}</code></pre></prism-code>`,
    "rows-difference": codeRowsOf(DIFFERENCE_ROWS, true),
    "rows-file": codeRowsOf(DIFFERENCE_ROWS.filter(([op]) => op !== "del"), false),
    "long-text": `<prism-code numbers><pre><code>${LONG} ${LONG} ${LONG}</code></pre></prism-code>${codeRowsOf([["same", 1, 1, `${LONG} ${LONG} ${LONG}`], ["add", null, 2, LONG]], true)}`,
    "unbroken-name": `<prism-code><pre><code>${UNBROKEN}${UNBROKEN}</code></pre></prism-code>${codeRowsOf([["same", 1, 1, `${UNBROKEN}${UNBROKEN}`]], false)}`
  },
  "prism-scroll-map": {
    default: scrollMapOf(40, [["del", 6, 1], ["add", 7, 2], ["conflict", 24, 3]]),
    "view-only": scrollMapOf(40, []),
    "many-marks": scrollMapOf(400, Array.from({ length: 40 }, (_, index) => [["add", "del", "conflict"][index % 3], index * 10, 1 + (index % 4)])),
    "long-text": scrollMapOf(4000, [["add", 2, 1], ["del", 3990, 9]], LONG),
    "unbroken-name": scrollMapOf(40, [["del", 0, 1]], UNBROKEN)
  },
  "prism-inbox": {
    default: inboxOf(`${inboxGate}${inboxQuestion}`),
    selected: inboxOf(`${inboxGate.replace("<prism-inbox-item ", "<prism-inbox-item selected ")}${inboxQuestion}`, "Picked question"),
    unread: inboxOf(`${inboxGate.replace("<prism-inbox-item ", "<prism-inbox-item unread ")}${inboxQuestion.replace("<prism-inbox-item ", "<prism-inbox-item unread ")}`, "Unread questions"),
    "long-text": inboxOf(`<prism-inbox-item value="l" icon="question" tone="info">${LONG}<span slot="description">${LONG}</span><span slot="end">${LONG}</span></prism-inbox-item>`, "Long questions"),
    "unbroken-name": inboxOf(`<prism-inbox-item value="u" icon="question" tone="info">${UNBROKEN}<span slot="description">${UNBROKEN}</span></prism-inbox-item>`, "Unbroken questions")
  },
  "prism-inbox-item": {
    default: inboxOf(inboxQuestion, "One question"),
    selected: inboxOf(inboxGate.replace("<prism-inbox-item ", "<prism-inbox-item selected "), "Picked item"),
    unread: inboxOf(inboxGate.replace("<prism-inbox-item ", "<prism-inbox-item unread "), "Unread item"),
    fresh: inboxOf(`<prism-inbox-item value="sent" icon="check" tone="success" fresh>Should a report download require a fresh login?<span slot="description">Require a fresh login · waiting for the agent</span><prism-spinner slot="end" label="Waiting for the agent"></prism-spinner></prism-inbox-item>`, "Answered a moment ago"),
    "tile-tip": inboxOf(`<prism-inbox-item value="approval" icon="stamp" tone="accent" tile-tip="Approval">Approve the export activity requirements<span slot="description">Approval · activity-reports.md</span><span slot="end">now</span></prism-inbox-item><prism-inbox-item value="action" icon="hand" tone="warning" tile-tip="Action needed">Sign in to the package registry<span slot="description">Action needed · Publish the release</span><span slot="end">now</span></prism-inbox-item>`, "Kinds named by their tiles"),
    avatar: inboxOf(`<prism-inbox-item value="claim"><prism-claim slot="start" variant="avatar" label="Claude on vm" activity="implementation"></prism-claim>Claude on vm is implementing<span slot="description">Emit retry metrics</span><span slot="end">live</span></prism-inbox-item>`, "Item with an avatar"),
    "long-text": inboxOf(`<prism-inbox-item value="l" icon="gate" tone="accent">${LONG}<span slot="description">${LONG}</span><span slot="end">2 min</span></prism-inbox-item>`, "Long item"),
    "unbroken-name": inboxOf(`<prism-inbox-item value="u" icon="gate" tone="accent">${UNBROKEN}<span slot="description">${UNBROKEN}</span></prism-inbox-item>`, "Unbroken item")
  },  "prism-row": {
    default: rowsOf(`<prism-row icon="eye" tone="warning">Retry timed-out requests until a total deadline<span slot="description">Harden request retries · 2 open findings</span><prism-chip slot="kind" tone="warning">Finding</prism-chip></prism-row>`),
    linked: rowsOf(`<prism-row icon="flask" tone="danger"><a href="#entry-prism-row">Retry dropped connections failed verification</a><span slot="description">Harden request retries · 2 tests failed</span><prism-chip slot="kind" tone="danger">Failed verification</prism-chip><time slot="time" datetime="2026-11-10T08:00:00Z">2 h</time><prism-button slot="action" size="sm">Open</prism-button></prism-row>${rowGate}`),
    "no-action": rowsOf(`<prism-row icon="roadmap" tone="warning">Export activity reports is not on the roadmap<span slot="description">It has an initiative record but no roadmap entry</span><prism-chip slot="kind" tone="warning">Problem</prism-chip></prism-row>${rowGate}`),
    wrap: rowsOf(`<prism-row wrap icon="check-circle" tone="success">Should a report download require a fresh login, or is the session's sign-in enough for a file that holds activity of the whole team?<span slot="description">Export activity reports · Signed downloads</span><span slot="detail"><prism-badge tone="success">Accept</prism-badge><span>Keep the session's sign-in.</span></span><prism-chip slot="kind" tone="success">Answered</prism-chip><time slot="time" datetime="2026-11-09T08:00:00Z">1 d</time></prism-row><prism-row wrap icon="close" tone="neutral">Retry the import after the outage<span slot="detail"><prism-badge>Closed by the agent</prism-badge><span>The outage ended.</span></span><prism-chip slot="kind">Closed</prism-chip><time slot="time" datetime="2026-11-08T08:00:00Z">2 d</time></prism-row>`),
    stack: rowsOf(`<prism-row wrap stack icon="agent" tone="accent">OpenCode 2.3.1<span slot="description">SST · MIT · github.com/sst/opencode</span><span slot="detail"><span>The open source AI coding agent.</span></span><prism-badge slot="kind" variant="status" tone="success">Installed</prism-badge><prism-badge slot="kind" variant="status" tone="accent">Update 2.3.2</prism-badge><prism-button slot="action" size="sm" variant="primary">Update</prism-button><prism-button slot="action" size="sm">Remove</prism-button></prism-row><prism-row wrap stack icon="agent" tone="neutral">Amp 0.0.17<span slot="description">Sourcegraph · Proprietary · ampcode.com</span><span slot="detail"><span>The registry lists no SHA-256 checksum for the linux-x86_64 build of Amp, so Prism cannot check its download.</span></span></prism-row>`),
    reveal: rowsOf(`<prism-row reveal icon="scale" tone="accent"><a href="#entry-prism-row">Bound retries by a total deadline</a><span slot="description">Decision · docs/ADRs/retries</span><prism-button slot="action" size="sm" variant="ghost" shape="square" icon="panel" label="Open Bound retries by a total deadline in the side panel" tip="Open in side panel"></prism-button></prism-row><prism-row reveal icon="code" tone="neutral"><a href="#entry-prism-row">strategy.ts</a><span slot="description">Source · src/retry</span><prism-button slot="action" size="sm" variant="ghost" shape="square" icon="panel" label="Open strategy.ts in the side panel" tip="Open in side panel"></prism-button></prism-row>`),
    "many-items": rowsOf(repeat(12, (index: number) => `<prism-row icon="eye" tone="warning">${index % 4 ? `Finding ${index + 1} of the slice` : `${UNBROKEN}-${index + 1}`}<span slot="description">Harden request retries</span><prism-chip slot="kind" tone="warning">Finding</prism-chip><time slot="time" datetime="2026-11-10T08:00:00Z">${index + 1} h</time><prism-button slot="action" size="sm">Open</prism-button></prism-row>`)),
    "long-text": rowsOf(`<prism-row icon="question" tone="info"><a href="#entry-prism-row">${LONG}</a><span slot="description">${LONG}</span><prism-chip slot="kind" tone="accent">${LONG}</prism-chip><time slot="time" datetime="2026-11-10T08:00:00Z">2 min</time><prism-button slot="action" size="sm">Answer</prism-button></prism-row><prism-row wrap icon="check-circle" tone="success">${LONG}<span slot="detail">${LONG}</span><prism-chip slot="kind" tone="success">Answered</prism-chip></prism-row>`),
    "unbroken-name": rowsOf(`<prism-row icon="question" tone="info"><a href="#entry-prism-row">${UNBROKEN}</a><span slot="description">${UNBROKEN}</span><prism-chip slot="kind">${UNBROKEN}</prism-chip><prism-button slot="action" size="sm">Open</prism-button></prism-row><prism-row wrap icon="check-circle" tone="success">${UNBROKEN}<span slot="detail">${UNBROKEN}</span><prism-chip slot="kind" tone="success">Answered</prism-chip></prism-row>`)
  },
  "prism-count-link": {
    default: `<prism-count-link href="#entry-prism-count-link" icon="play" count="3">Launched from Prism</prism-count-link>`,
    zero: `<prism-count-link href="#entry-prism-count-link" icon="clock" count="0">Expired claims</prism-count-link>`,
    list: `<div class="prism-count-links"><prism-count-link href="#entry-prism-count-link" icon="play" count="4">Launched from Prism</prism-count-link><prism-count-link href="#entry-prism-count-link" icon="agent" count="6">Started outside Prism</prism-count-link><prism-count-link href="#entry-prism-count-link" icon="clock" count="2">Expired claims</prism-count-link></div>`,
    "long-text": `<div class="catalog-narrow prism-count-links"><prism-count-link href="#entry-prism-count-link" icon="agent" count="12345">${LONG}</prism-count-link></div>`,
    "unbroken-name": `<div class="catalog-narrow prism-count-links"><prism-count-link href="#entry-prism-count-link" icon="agent" count="7">${UNBROKEN}</prism-count-link></div>`
  },
  "prism-agent-summary": {
    quiet: `<prism-agent-summary variant="chrome" shape="round" working="0"></prism-agent-summary>`,
    working: `<prism-agent-summary variant="chrome" shape="round" working="2" expired="1"></prism-agent-summary>`,
    "needs-you": `<prism-agent-summary variant="chrome" shape="round" working="4" failed="1" no-result="1" waiting="1" expired="1"></prism-agent-summary><prism-agent-summary variant="chrome" shape="round" working="3" waiting="2"></prism-agent-summary><prism-agent-summary variant="chrome" shape="round" working="2" no-result="1"></prism-agent-summary>`,
    many: `<prism-agent-summary variant="chrome" shape="round" working="10" failed="1" no-result="2" waiting="1" expired="2"></prism-agent-summary>`,
    "long-text": `<prism-agent-summary variant="chrome" shape="round" working="12345" failed="678" no-result="5678" waiting="9012" expired="34"></prism-agent-summary>`,
    "unbroken-name": `<prism-agent-summary variant="chrome" shape="round" working="1234567890" failed="1234567890" no-result="1234567890" waiting="1234567890"></prism-agent-summary>`
  },
  "prism-page-sub": {
    default: `<prism-page-sub>Records changed in the last 7 days, from the repository's history, those not committed first.</prism-page-sub>`,
    "with-link": `<prism-page-sub>Review findings · 2 of 7 items<a slot="end" href="#entry-prism-page-sub">Show everything</a></prism-page-sub>`,
    "with-glyph": `<prism-page-sub><prism-status slot="glyph" value="superseded" glyph-only></prism-status>Superseded 3 Nov 2026 by <a href="#entry-prism-page-sub">Export activity reports</a></prism-page-sub>`,
    detail: `<prism-page-sub>Records behind the slice you have open: <b>Harden request retries</b>, slice <b>Retry timed-out requests until a total deadline</b></prism-page-sub><prism-page-sub detail>The decision's reason, in the quieter size.</prism-page-sub>`,
    group: `<div class="prism-page-subs"><prism-page-sub><prism-status slot="glyph" value="superseded" glyph-only></prism-status>Superseded 3 Nov 2026 by <a href="#entry-prism-page-sub">Export activity reports</a></prism-page-sub><prism-page-sub detail>CSV alone could not carry the report's charts, so the reports export as a document instead.</prism-page-sub></div>`,
    "long-text": `<prism-page-sub>${LONG} <b>${LONG}</b><a slot="end" href="#entry-prism-page-sub">${LONG}</a></prism-page-sub>`,
    "unbroken-name": `<prism-page-sub><prism-status slot="glyph" value="superseded" glyph-only></prism-status>Records behind <b>${UNBROKEN}</b><a slot="end" href="#entry-prism-page-sub">${UNBROKEN}</a></prism-page-sub>`
  },
  "prism-lib-table": {
    default: libTable(["Title", "Kind", "Changed", "By"], libRows([["Retry requirements", "list", "Requirement", "2 h ago", "Ada Lovelace"], ["Bound retries by a total deadline", "scale", "Decision", "1 d ago", "Grace Hopper"]])),
    grouped: libTable(["Title", "Kind", "Status", "Why it is here"], `${libGroup("The contract cites", 2, "from the slice's design")}${libRows([["Retry requirements", "list", "Requirement", "<prism-chip tone=\"success\">Approved</prism-chip>", "Section 1"], ["Retry deadline", "book", "Glossary term", "<prism-chip>Defined</prism-chip>", "Clause 1"]], { plainThird: true })}`),
    "with-detail": libTable(["Requirements file", "Status", "Date", "Assigned to"], `${libGroup("<prism-status value=\"approved\"></prism-status>", 2)}${[["Retry requirements", "3 requirements", "<prism-chip interactive tone=\"accent\">Retry timed-out requests until a total deadline<span slot=\"meta\">req 1</span></prism-chip><prism-chip interactive tone=\"accent\">Emit retry metrics<span slot=\"meta\">req 3</span></prism-chip>"], [UNBROKEN, "1 requirement", "<span class=\"muted\">Not assigned yet</span>"]].map(([title, detail, chips]) => `<div class="prism-lib-row"><span class="prism-lib-title"><prism-icon class="prism-lib-kind" name="list" size="sm" aria-hidden="true"></prism-icon><span class="prism-lib-title-text"><a href="#entry-prism-lib-table">${title}</a><span class="prism-lib-cell is-detail">${detail}</span></span></span><span class="prism-lib-cell"><prism-status value="approved"></prism-status></span><span class="prism-lib-cell">Approved 4 Sep</span><span class="prism-lib-cell chip-row">${chips}</span></div>`).join("")}`),
    "empty-group": libTable(["Title", "Kind", "Status", "Why it is here"], `${libGroup("This work changes", 0, "planned by the design or changed by the verified result")}<p class="prism-lib-nothing">Nothing yet.</p>`),
    "with-details": libTable(["Title", "Kind", "Changed", "By"], libRows([["Harden request retries", "play", "Launched session", "2 h ago", "Claude Code"], ["Export activity reports", "play", "Launched session", "1 d ago", "Codex"]]).replace(/<\/div>$/, `${libDetails("Continue it in a terminal, in /work/retries", "codex resume 0b6f1c2e-6c1a-4d1e-9a57-3c2b9c4b1f00")}</div>`)),
    "no-source": libTable(["Slice", "Initiative"], `${libGroup("In progress", 2)}${libPairs([["Emit retry metrics", "branch", "Harden request retries"], [UNBROKEN, "branch", LONG]])}`, "catalog-lib-pair"),
    "many-items": libTable(["Title", "Kind", "Changed", "By"], libRows(Array.from({ length: 14 }, (_, index) => [index % 5 ? `Record ${index + 1}` : `${UNBROKEN}-${index + 1}`, "list", "Requirement", `${index + 1} h ago`, "Ada Lovelace"]))),
    "long-text": libTable(["Title", "Kind", "Status", "Why it is here"], `${libGroup(LONG, 1, LONG)}${libRows([[LONG, "list", LONG, LONG, LONG]]).replace(/<\/div>$/, `${libDetails(LONG, LONG)}</div>`)}`),
    "unbroken-name": libTable(["Title", "Kind", "Status", "Why it is here"], `${libGroup(UNBROKEN, 1, UNBROKEN)}${libRows([[UNBROKEN, "file", UNBROKEN, UNBROKEN, UNBROKEN]]).replace(/<\/div>$/, `${libDetails(UNBROKEN, UNBROKEN)}</div>`)}`)
  },

  "prism-phase": {
    plain: `<prism-phase phase="design">Design</prism-phase>`,
    tag: `<prism-phase phase="frozen" variant="tag">Design gate · tests frozen</prism-phase>`,
    phases: PHASES.map((phase, index) => `<prism-phase phase="${phase}" variant="tag">${PHASE_NAMES[index]}</prism-phase>`).join(" "),
    "long-text": `<prism-phase phase="build" variant="tag">${LONG}</prism-phase>`,
    "unbroken-name": `<prism-phase phase="review">${UNBROKEN}</prism-phase>`
  },
  "prism-slice-bar": {
    default: `<prism-slice-bar statuses="done,in-progress,design-review,blocked,not-started" label="1 of 5 done"></prism-slice-bar>`,
    "not-started": `<prism-slice-bar statuses="not-started,not-started,not-started" label="0 of 3 started"></prism-slice-bar>`,
    done: `<prism-slice-bar statuses="done,done" label="2 of 2 done"></prism-slice-bar>`,
    titled: `<prism-slice-bar statuses="done,in-progress,blocked" titles="Retry timed-out requests&#10;Emit retry metrics&#10;Retry dropped connections" label="1 of 3 done"></prism-slice-bar>`,
    "long-text": `<prism-slice-bar statuses="done,in-progress,design-review,blocked,not-started,deferred" label="${LONG}"></prism-slice-bar>`,
    "unbroken-name": `<prism-slice-bar statuses="done,in-progress" label="${UNBROKEN}"></prism-slice-bar>`
  },
  "prism-severity": {
    default: `<prism-severity level="blocker"></prism-severity>`,
    blocker: `<prism-severity level="blocker"></prism-severity>`,
    high: `<prism-severity level="high"></prism-severity>`,
    medium: `<prism-severity level="medium"></prism-severity>`,
    low: `<prism-severity level="low"></prism-severity>`,
    "glyph-only": `<prism-severity level="blocker" glyph-only></prism-severity> <prism-severity level="high" glyph-only></prism-severity> <prism-severity level="medium" glyph-only></prism-severity> <prism-severity level="low" glyph-only></prism-severity>`
  },
  "prism-resizer": {
    default: `<div class="catalog-resize-demo"><prism-resizer label="Resize the sidebar" min="200" max="480" value="248"></prism-resizer></div>`,
    start: `<div class="catalog-resize-demo"><prism-resizer edge="start" label="Resize the side panel" min="320" value="400"></prism-resizer></div>`,
    hover: `<div class="catalog-resize-demo"><prism-resizer label="Resize the sidebar" dragging></prism-resizer></div>`,
    "long-text": `<div class="catalog-resize-demo"><prism-resizer label="${LONG}" tip="${LONG}"></prism-resizer></div>`,
    "unbroken-name": `<div class="catalog-resize-demo"><prism-resizer label="${UNBROKEN}" tip="${UNBROKEN}"></prism-resizer></div>`
  },
  "prism-status": {
    idle: `<prism-status value="emerging"></prism-status> <prism-status value="envisioned"></prism-status> <prism-status value="not-started"></prism-status> <prism-status value="open"></prism-status>`,
    ready: `<prism-status value="planned"></prism-status>`,
    active: `<prism-status value="in-progress"></prism-status>`,
    waiting: `<prism-status value="design-review"></prism-status> <prism-status value="proposed"></prism-status> <prism-status value="fixed"></prism-status>`,
    problem: `<prism-status value="blocked"></prism-status> <prism-status value="reopened"></prism-status> <prism-status value="rejected"></prism-status>`,
    done: `<prism-status value="shipped"></prism-status> <prism-status value="accepted"></prism-status> <prism-status value="verified"></prism-status>`,
    retired: `<prism-status value="superseded"></prism-status> <prism-status value="killed"></prism-status> <prism-status value="merged"></prism-status> <prism-status value="split"></prism-status> <prism-status value="deferred"></prism-status> <prism-status value="deprecated"></prism-status>`,
    pill: `<prism-status value="in-progress" variant="pill"></prism-status> <prism-status value="design-review" variant="pill"></prism-status> <prism-status value="shipped" variant="pill"></prism-status>`,
    "glyph-only": `<prism-status value="emerging" glyph-only></prism-status> <prism-status value="envisioned" glyph-only></prism-status> <prism-status value="planned" glyph-only></prism-status> <prism-status value="in-progress" glyph-only></prism-status> <prism-status value="design-review" glyph-only></prism-status> <prism-status value="blocked" glyph-only></prism-status> <prism-status value="done" glyph-only></prism-status> <prism-status value="superseded" glyph-only></prism-status>`,
    segment: `<span class="catalog-segments"><prism-status value="done" variant="segment" glyph-only></prism-status><prism-status value="in-progress" variant="segment" glyph-only></prism-status><prism-status value="design-review" variant="segment" glyph-only></prism-status><prism-status value="blocked" variant="segment" glyph-only></prism-status><prism-status value="not-started" variant="segment" glyph-only></prism-status></span>`,
    "long-text": `<prism-status value="planned">${LONG}</prism-status>`,
    "unbroken-name": `<prism-status value="in-progress">${UNBROKEN}</prism-status>`
  },
  "prism-line-delta": {
    both: `<prism-line-delta added="3" removed="2"></prism-line-delta>`,
    "added-only": `<prism-line-delta added="12"></prism-line-delta>`,
    "removed-only": `<prism-line-delta removed="1"></prism-line-delta>`,
    zero: `<prism-line-delta added="0" removed="0"></prism-line-delta>`,
    "long-text": `<span class="catalog-note">${html(LONG)} <prism-line-delta added="123456" removed="78901"></prism-line-delta></span>`,
    "unbroken-name": `<span class="catalog-note">${UNBROKEN} <prism-line-delta added="4" removed="1"></prism-line-delta></span>`
  },
  "prism-inline-note": {
    warning: noteOf("warning", "Report retry attempts also changes lines 2–4, so whichever merges second will conflict."),
    info: noteOf("info", "Shown for the chosen branch only."),
    muted: `<prism-inline-note tone="muted" tip="accepted Today 08:40 by Dana Okafor" tabindex="0"><prism-icon slot="start" name="check-circle" size="xs" aria-hidden="true"></prism-icon><span>Compared with the accepted version</span></prism-inline-note>`,
    "long-text": `<div class="catalog-narrow">${noteOf("warning", `${LONG} ${LONG}`)}${noteOf("info", LONG)}</div>`,
    "unbroken-name": `<div class="catalog-narrow">${noteOf("warning", UNBROKEN)}</div>`
  },
  "prism-facts": {
    default: factsOf([["Harness", "Claude Code"], ["Computer", "studio"], ["Checkout", "payments-platform/main"], ["Asked", "14 min ago"]]),
    "long-value": `<div class="catalog-narrow">${factsOf([["Harness", "Claude Code"], ["Checkout", "payments-platform/feature/retry-total-deadline · cloud session"]])}</div>`,
    "long-text": `<div class="catalog-narrow">${factsOf([["Harness", LONG], ["Computer", LONG]])}</div>`,
    "unbroken-name": `<div class="catalog-narrow">${factsOf([["Checkout", UNBROKEN]])}</div>`,
    list: listedFactsOf("Depends on", [["api/signing", ["Manifest: packages/server/package.json — @api/signing", "Runtime: packages/server/main.ts — /sign"]], ["api/storage", ["Code: packages/server/store.ts — ../storage/index"]]]),
    "list-long-text": `<div class="catalog-narrow">${listedFactsOf("Depends on", [[UNBROKEN, [LONG, `Code: ${UNBROKEN}.ts — ${UNBROKEN}`]]])}</div>`
  },
  "prism-note-marker": {
    open: `<prism-note-marker count="1" state="open" label="1 open note"></prism-note-marker>`,
    addressed: `<prism-note-marker count="2" state="addressed" label="2 addressed notes"></prism-note-marker>`,
    changed: `<prism-note-marker count="1" state="changed" label="1 note on text changed since"></prism-note-marker>`,
    current: `<prism-note-marker count="3" state="open" current label="3 open notes"></prism-note-marker><prism-note-marker count="2" state="addressed" current label="2 addressed notes"></prism-note-marker>`,
    "two-digits": `<prism-note-marker count="12" state="open" label="12 open notes"></prism-note-marker><prism-note-marker count="99" state="addressed" label="99 addressed notes"></prism-note-marker>`,
    "long-text": `<prism-note-marker count="123456" state="open" label="${LONG}"></prism-note-marker>`,
    "unbroken-name": `<prism-note-marker count="7" state="open" label="${UNBROKEN}"></prism-note-marker>`
  },
  "prism-note-nav": {
    "none-chosen": `<prism-note-nav total="4"></prism-note-nav>`,
    chosen: `<prism-note-nav index="2" total="4"></prism-note-nav>`,
    "no-open-notes": `<prism-note-nav total="0"></prism-note-nav>`,
    "long-text": `<prism-note-nav index="12345" total="123456"></prism-note-nav>`,
    "unbroken-name": `<div class="catalog-narrow"><prism-note-nav index="99999" total="123456"></prism-note-nav></div>`
  },
  "prism-doc-toolbar": {
    navigator: `<div class="catalog-document">${docToolbar()}</div>`,
    "with-end": `<div class="catalog-document">${docToolbar(true)}</div>`,
    wide: `<div class="catalog-document">${docToolbar(true)}</div>`,
    narrow: `<div class="catalog-narrow">${docToolbar(true)}</div>`,
    "long-text": `<div class="catalog-narrow">${docToolbar(true, LONG)}</div>`,
    "unbroken-name": `<div class="catalog-narrow">${docToolbar(true, UNBROKEN)}</div>`
  },
  "prism-note": {
    open: `<prism-note type="comment" state="open">${noteAuthor("Dana Okafor")}<p>Should the signature cover the file name too? Ask <prism-mention kind="item">Export activity reports</prism-mention>.</p>${noteActions(true)}</prism-note>`,
    question: `<prism-note type="question" state="open">${noteAuthor("Claude", { agent: true, item: "Authorize report access" })}<p>Should links expire after one hour?</p>${noteActions()}</prism-note>`,
    "prism-question": `<prism-note type="question" state="open">${prismAuthor()}<p class="note-text">Which value is missing?</p><div class="note-gate"><p class="note-gate-context">The source never gave this value, so the format marks it unknown until you give it.</p><p class="note-gate-recommended"><prism-icon name="info" size="xs"></prism-icon><span><strong>Recommended: </strong>Ubiquitous: the requirement holds at all times.</span></p><div class="note-gate-form"><prism-field type="text" label="Value" value="Ubiquitous"></prism-field><p class="note-gate-hint muted">Prism applies this file once its last point is answered.</p><div class="note-gate-actions"><prism-button variant="primary">Send answer</prism-button></div></div></div></prism-note>`,
    "prism-settled": `<prism-note type="comment" state="addressed" collapsed>${prismAuthor()}<p class="note-text">The source's entry and this file's entry say the same in other words, so the file keeps its own.</p></prism-note>`,
    changed: `<prism-note type="comment" state="open" changed>${noteAuthor("Dana Okafor")}<p slot="on">Written on “links expire”</p><blockquote slot="earlier">Requirement: links expire.</blockquote><p>Is an hour enough?</p>${noteActions()}</prism-note>`,
    gone: `<prism-note type="comment" state="open" gone>${noteAuthor("Dana Okafor")}<p slot="on">Written on “<s>Scheduled exports</s>”</p><blockquote slot="earlier">Non-goals: <s>Scheduled exports</s>.</blockquote><p>Are we sure they stay a non-goal?</p>${noteActions()}</prism-note>`,
    addressed: `<prism-note type="comment" state="addressed">${noteAuthor("Dana Okafor")}<p>The key is the service key.</p>${noteThread(1)}</prism-note>`,
    collapsed: `<prism-note type="comment" state="addressed" collapsed>${noteAuthor("Dana Okafor-Lindqvist")}<p>${LONG}</p>${noteThread(2)}</prism-note>`,
    answered: `<prism-note type="question" state="addressed" answered="Retry until the month closes" collapsed>${noteAuthor("Claude", { agent: true, item: "Billing on time" })}<p>Should a failed send keep retrying past the first day?</p><ol slot="thread"><li data-answer><strong>Dana Okafor</strong> Retry until the month closes</li><li><strong>Claude</strong> Resumed with the answer.</li></ol></prism-note>`,
    thread: `<prism-note type="comment" state="open">${noteAuthor("Claude", { agent: true, item: "Export activity reports" })}<p>Which key signs the export?</p>${noteThread(3)}${noteActions()}<div slot="composer">${composerOf("")}</div></prism-note>`,
    "long-text": `<prism-note type="question" state="open" changed>${noteAuthor(LONG, { agent: true, item: LONG })}<p slot="on">Written on “${LONG}”</p><blockquote slot="earlier">${LONG}</blockquote><p>${LONG} ${LONG}</p>${noteThread(1)}${noteActions(true)}</prism-note>`,
    "unbroken-name": `<prism-note type="comment" state="addressed" collapsed>${noteAuthor(UNBROKEN, { agent: true, item: UNBROKEN })}<p>${UNBROKEN}</p>${noteThread(1)}</prism-note>`
  },
  "prism-note-status": {
    held: noteStatusOf("held", "Goes with your answer to “Which item goes first?”", { action: "Send now" }),
    pending: noteStatusOf("pending", "Only recorded: the person whose session it is continues the work.", { action: "Continue" }),
    delivered: noteStatusOf("delivered", "Resumed Claude Code on vm", { at: true }),
    reached: noteStatusOf("reached", "Read by Claude Code", { at: true }),
    "not-reached": noteStatusOf("not-reached", "Nothing continued it: No harness is on this computer's PATH."),
    action: noteStatusOf("held", "Goes with your answer to “Should links expire after one hour?”", { action: "Send now" }),
    "long-text": `<div class="catalog-narrow">${noteStatusOf("held", `Goes with your answer to “${LONG}”`, { action: "Send now" })}</div>`,
    "unbroken-name": `<div class="catalog-narrow">${noteStatusOf("delivered", `Resumed ${UNBROKEN}`, { at: true })}</div>`
  },
  "prism-mention": {
    item: `<p class="catalog-note">Ask <prism-mention kind="item">Export activity reports</prism-mention> first.</p>`,
    session: `<p class="catalog-note">Ask <prism-mention kind="session">Claude · Authorize report access</prism-mention> first.</p>`,
    delivered: `<prism-mention kind="session" state="delivered">Claude · Authorize report access</prism-mention>`,
    pending: `<prism-mention kind="session" state="pending">Claude · Review</prism-mention>`,
    "not-reached": `<prism-mention kind="session" state="not-reached">Claude · Retries</prism-mention>`,
    reached: `<prism-mention kind="item" state="reached">Export activity reports</prism-mention>`,
    kept: `<prism-mention kind="item" state="kept">Audit follow-up</prism-mention>`,
    reason: `<prism-mention kind="session" state="not-reached" reason="The session ended, and no wake or resume could continue it.">Claude · Retries</prism-mention>`,
    "long-text": `<p class="catalog-note">${LONG} <prism-mention kind="item" state="kept" reason="${LONG}">${LONG}</prism-mention></p>`,
    "unbroken-name": `<p class="catalog-note"><prism-mention kind="session" state="pending" reason="${UNBROKEN}">${UNBROKEN}</prism-mention></p>`
  },
  "prism-mention-picker": {
    closed: composerOf("Look at the export"),
    kinds: composerOf("Look @"),
    names: composerOf("Look @codex", { choose: 1 }),
    "no-match": composerOf("Look @nobody", { choose: 1 }),
    "long-text": composerOf("@", { choose: 0, kinds: `<prism-mention-kind value="item" label="${LONG}" hint="${LONG}"><prism-list-item value="long">${LONG}</prism-list-item></prism-mention-kind>` }),
    "unbroken-name": composerOf("@", { choose: 0, kinds: `<prism-mention-kind value="item" label="${UNBROKEN}" hint="${UNBROKEN}"><prism-list-item value="unbroken">${UNBROKEN}</prism-list-item></prism-mention-kind>` })
  },
  "prism-mention-kind": {
    kind: composerOf("@"),
    names: composerOf("@", { choose: 0 }),
    "long-text": composerOf("@", { kinds: `<prism-mention-kind value="item" label="${LONG}" hint="${LONG}"><prism-list-item value="long">${LONG}</prism-list-item></prism-mention-kind>` }),
    "unbroken-name": composerOf("@", { kinds: `<prism-mention-kind value="item" label="${UNBROKEN}" hint="${UNBROKEN}"><prism-list-item value="unbroken">${UNBROKEN}</prism-list-item></prism-mention-kind>` })
  }
};

// Long text and an unbroken name for an element whose specimens do not give their own.
function fallback(tag: any, text: string) {
  return `<${tag}>${text}</${tag}>`;
}

function specimensOf(element: any) {
  const own = SPECIMENS[element.tag] ?? {};
  const states = element.catalog.states.map((state: any) => [state, own[state] ?? fallback(element.tag, html(state))]);
  const extra = ["long-text", "unbroken-name", "many-items"]
    .filter((name) => !element.catalog.states.includes(name) && (own[name] || name !== "many-items"))
    .map((name) => [name, own[name] ?? fallback(element.tag, name === "long-text" ? LONG : UNBROKEN)]);
  return [...states, ...extra];
}

function optionsList(options: any) {
  if (!options.length) return `<p data-doc="options" class="catalog-quiet">No options of its own.</p>`;
  return `<dl data-doc="options" class="catalog-options">${options.map((option: any) => `<div class="catalog-option"><dt><code>${html(option.name)}</code></dt><dd><span class="catalog-values">${option.values.map((value: any) => `<code>${html(value)}</code>`).join(" ")}</span>${option.default ? ` <span class="catalog-quiet">Default <code>${html(option.default)}</code>.</span>` : ""} ${html(option.description ?? "")}</dd></div>`).join("")}</dl>`;
}

function entryMarkup(element: any) {
  const { purpose, options, states, keyboard } = element.catalog;
  const keys = keyboard.length ? `<ul data-doc="keyboard">${keyboard.map((line: string) => `<li>${html(line)}</li>`).join("")}</ul>` : `<p data-doc="keyboard" class="catalog-quiet">No keys of its own.</p>`;
  const specimens = specimensOf(element).map(([state, markup]) => `<figure class="catalog-specimen" data-specimen="${html(state)}"><figcaption>${html(state)}</figcaption><div class="catalog-stage">${markup}</div></figure>`).join("");
  return `<section class="catalog-entry" data-catalog-entry="${element.tag}" id="entry-${element.tag}" aria-labelledby="entry-${element.tag}-heading">
    <header class="catalog-entry-head"><h2 id="entry-${element.tag}-heading"><code>${element.tag}</code></h2><span class="catalog-quiet">${element.styles ? "Shadow DOM" : "Light DOM"}</span></header>
    <p data-doc="purpose" class="catalog-purpose">${html(purpose)}</p>
    <div class="catalog-docs">
      <div class="catalog-doc"><h3>Options</h3>${optionsList(options)}</div>
      <div class="catalog-doc"><h3>States</h3><ul data-doc="states" class="catalog-states">${states.map((state: any) => `<li><code>${html(state)}</code></li>`).join("")}</ul></div>
      <div class="catalog-doc"><h3>Keyboard</h3>${keys}</div>
    </div>
    <div class="catalog-specimens">${specimens}</div>
  </section>`;
}

// ---------- Design values, read from the stylesheet the page loaded ----------

function tokenRules() {
  const found = { light: null, dark: null, root: null, comfortable: null, reduced: null };
  for (const sheet of document.styleSheets) {
    if (!sheet.href?.endsWith("/kit/tokens.css")) continue;
    let rules;
    try {
      rules = [...sheet.cssRules];
    } catch {
      continue;
    }
    for (const rule of rules) {
      if ((rule as any).media && /prefers-reduced-motion/.test((rule as any).media.mediaText)) found.reduced = [...(rule as any).cssRules].find((inner) => inner.style)?.style ?? null;
      if (!(rule as any).style || !(rule as any).selectorText) continue;
      const selector = (rule as any).selectorText.replace(/\s+/g, " ");
      if (selector.includes('[data-theme="light"]')) found.light = (rule as any).style;
      else if (selector === '[data-theme="dark"]') found.dark = (rule as any).style;
      else if (selector === ":root") found.root = (rule as any).style;
      else if (selector === '[data-density="comfortable"]') found.comfortable = (rule as any).style;
    }
  }
  return found;
}

const declared = (style: any) => (style ? [...style].filter((name) => name.startsWith("--prism-")) : []);
const value = (style: any, name: string) => style?.getPropertyValue(name).trim() ?? "";

function swatch(name: string, theme: any) {
  if (name.startsWith("--prism-shadow-")) return `<span class="catalog-swatch is-shadow" data-theme="${theme}" data-token="${name}"></span>`;
  if (name.startsWith("--prism-gradient-")) return `<span class="catalog-swatch is-gradient" data-theme="${theme}" data-token="${name}"></span>`;
  // A color swatch is SVG, so it paints the theme's color in either page theme.
  return `<span class="catalog-swatch" data-theme="${theme}"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect class="catalog-swatch-fill" data-token="${name}" x="0.5" y="0.5" width="15" height="15" rx="3"/></svg></span>`;
}

function designValues() {
  const rules = tokenRules();
  const semantic = declared(rules.light).filter((name) => /^--prism-(color|shadow)-/.test(name) || name === "--prism-gradient-canvas");
  const rows = semantic.map((name) => `<div class="catalog-token" role="row"><code class="catalog-token-name" role="rowheader">${name}</code><span class="catalog-token-value" role="cell">${swatch(name, "light")}<code>${html(value(rules.light, name))}</code></span><span class="catalog-token-value" role="cell">${swatch(name, "dark")}<code>${html(value(rules.dark, name))}</code></span></div>`).join("");
  const others = declared(rules.root).map((name) => `<div class="catalog-token" role="row"><code class="catalog-token-name" role="rowheader">${name}</code><span class="catalog-token-value" role="cell"><code>${html(value(rules.root, name))}</code></span><span class="catalog-token-value" role="cell"><code>${html(value(rules.comfortable, name) || "same")}</code></span></div>`).join("");
  const motion = declared(rules.reduced).map((name) => `<li><code>${name}</code> <code>${html(value(rules.reduced, name))}</code></li>`).join("");
  return `<section class="catalog-entry" data-catalog-entry="design-values" id="design-values" aria-labelledby="design-values-heading">
    <header class="catalog-entry-head"><h2 id="design-values-heading">Design values</h2><span class="catalog-quiet">kit/tokens.css</span></header>
    <p class="catalog-purpose">Every color, size, radius, shadow, blur, layer, font, and motion duration of the review app is one of these custom properties. The semantic tokens are the names a theme gives a value to; they are a stable contract.</p>
    <h3>Semantic tokens</h3>
    <div class="catalog-tokens" role="table" aria-label="Semantic tokens"><div class="catalog-token is-head" role="row"><span role="columnheader">Token</span><span role="columnheader">Light</span><span role="columnheader">Dark</span></div>${rows}</div>
    <h3>Other design values</h3>
    <div class="catalog-tokens" role="table" aria-label="Other design values"><div class="catalog-token is-head" role="row"><span role="columnheader">Value</span><span role="columnheader">Compact</span><span role="columnheader">Comfortable</span></div>${others}</div>
    <h3>Reduced motion</h3>
    <ul class="catalog-motion">${motion}</ul>
  </section>`;
}

// Swatches read their token through a custom property set from script, since the page's policy refuses inline styles.
function paintSwatches(root: any) {
  for (const node of root.querySelectorAll("[data-token]")) node.style.setProperty("--catalog-swatch", `var(${node.dataset.token})`);
}

// ---------- Toolbar: theme, density, and width for the catalog alone ----------

const query = new URLSearchParams(location.search);
const scope = document.getElementById("catalog");
const choice: Record<string, any> = {
  theme: ["light", "dark"].includes((query.get("theme") as any)) ? query.get("theme") : null,
  density: ["compact", "comfortable"].includes((query.get("density") as any)) ? query.get("density") : null,
  width: query.get("width") === "narrow" ? "narrow" : "wide"
};

const GROUPS = [
  // Named so it does not read as the review page's Theme group.
  { key: "theme", label: "Color scheme", options: [["system", "System"], ["light", "Light"], ["dark", "Dark"]] },
  { key: "density", label: "Density", options: [["compact", "Compact"], ["comfortable", "Comfortable"]] },
  { key: "width", label: "Width", options: [["narrow", "Narrow"], ["wide", "Wide"]] }
];

function toolbar() {
  const tools = document.getElementById("catalog-tools");
  tools!.innerHTML = GROUPS.map((group) => `<div class="catalog-tool" role="group" aria-label="${group.label}"><span class="catalog-tool-label" aria-hidden="true">${group.label}</span>${group.options.map(([value, label]) => `<prism-button size="sm" variant="ghost" pressed="false" data-key="${group.key}" data-value="${value}">${label}</prism-button>`).join("")}</div>`).join("");
  tools!.addEventListener("click", (event) => {
    const button = (event!.target as any).closest("prism-button[data-key]");
    if (!button) return;
    const { key, value } = button.dataset;
    if (key === "width") choice.width = value;
    else choice[key] = value;
    apply();
  });
}

function apply() {
  const shown = applyPreferences({ ...currentPreferences(), ...(choice.theme ? { theme: choice.theme } : {}), ...(choice.density ? { density: choice.density } : {}) });
  scope!.dataset.width = choice.width;
  for (const button of document.querySelectorAll("#catalog-tools prism-button")) {
    const { key, value } = (button as any).dataset;
    const current = key === "width" ? choice.width : shown[key];
    (button as any).pressed = current === value;
  }
}

toolbar();
apply();
// The entries are drawn before the stored preferences arrive, so the catalog is whole once the page has loaded.
scope!.innerHTML = [designValues(), ...KIT_ELEMENTS.map(entryMarkup)].join("");
// A chip list takes its values as a property, so its specimens carry them as JSON for this to set.
for (const list of scope!.querySelectorAll<HTMLElement>("prism-chip-list[data-values]")) (list as any).values = JSON.parse(list.dataset.values ?? "[]");
paintSwatches(scope);
await loadPreferences();
apply();
// Specimen buttons open their dialog, show a toast message, or show or hide a hover card beside themselves; a click elsewhere hides an open hover card.
scope!.addEventListener("click", (event) => {
  const button = (event!.target as any).closest?.("prism-button[data-opens], prism-button[data-toast], prism-button[data-shows-card], prism-button[data-anchors]");
  for (const card of document.querySelectorAll("prism-hover-card:not([hidden])")) if (!card.contains(event!.target as any) && card.id !== button?.dataset.showsCard) (card as any).hidden = true;
  if (!button) return;
  if (button.dataset.showsCard) {
    const card = document.getElementById(button.dataset.showsCard) as any;
    if (card.hidden) card.showAt(button);
    else card.hidden = true;
  } else if (button.dataset.anchors) {
    const popover = document.getElementById(button.dataset.anchors) as any;
    if (popover?.isOpen) popover.close();
    else popover?.anchorTo(button, button.hasAttribute("data-below") ? button.closest(".catalog-stage") : button);
  } else if (button.dataset.opens) (document.getElementById(button.dataset.opens) as any)?.show();
  else (document.querySelector("prism-toast") as any)?.show(button.dataset.toast, { tone: button.dataset.tone, action: button.dataset.toastAction ? { text: button.dataset.toastAction, run: () => {} } : undefined });
});
// A composer's specimen types its text, so its mention picker shows the step that text reaches, and presses Down that many times and Enter to choose a kind.
customElements.whenDefined("prism-mention-picker").then(() => requestAnimationFrame(() => {
  for (const field of scope!.querySelectorAll("prism-field[data-catalog-types]")) {
    const control = (field as any).control;
    if (!control) continue;
    control.setSelectionRange(control.value.length, control.value.length);
    control.dispatchEvent(new Event("input", { bubbles: true }));
    const choose = Number((field as HTMLElement).dataset.catalogTypes);
    if (choose < 0) continue;
    const press = (key: string) => control.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    for (let step = 0; step < choose; step += 1) press("ArrowDown");
    press("Enter");
  }
}));
scope!.setAttribute("aria-busy", "false");
