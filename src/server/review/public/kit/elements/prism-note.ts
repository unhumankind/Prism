// prism-note: one note in light DOM: its author on one line, the words it is on, the text changed since, its text, its thread, its actions, and its composer,
// whose content lines up with the author's name past the avatar; collapsed, it is one line that opens to its thread.
import { Base, emit, escapeHtml, make, setAttribute } from "./base.js";

const REGIONS = ["author", "on", "earlier", "thread", "composer", "actions"];

export class PrismNote extends Base {
  declare changedElement: any;
  declare changedText: any;
  declare expand: any;
  declare labels: any;
  declare regions: any;
  static tag = "prism-note";
  static observedAttributes = ["type", "state", "collapsed", "changed", "gone", "answered"];
  static catalog = {
    purpose: "One note or question on a document: its author on one line, the words it is on, its text, its thread, its actions, and its reply box, with the content aligned to the author's name past the avatar; an addressed note can show collapsed as one line.",
    options: [
      { name: "type", values: ["comment", "question"], default: "comment", description: "A question is labelled Question in its head." },
      { name: "state", values: ["open", "addressed"], default: "open", description: "An addressed note is labelled Addressed, and collapsed shows its reply count." },
      { name: "answered", values: ["text"], default: "", description: "An answered question's chosen option, or Answered for an answer in words alone: an addressed note is labelled Answered in place of Addressed, and collapsed, Answered: <answered>; its thread's li with data-answer is the answer, not counted as a reply." },
      { name: "collapsed", values: ["boolean"], default: "false", description: "Shows one line of the author and the text cut to that line with Open the whole thread, whose press removes collapsed and sends toggle with detail.open true." },
      { name: "changed", values: ["boolean"], default: "false", description: "Says Text changed since above the block text it was written on." },
      { name: "gone", values: ["boolean"], default: "false", description: "Says Text gone above the text it was written on, for a note that no block of the version holds." },
      { name: "slot=\"author\"", values: ["children"], default: "", description: "The author line: a prism-avatar, the name in strong, an agent's work item, which shortens first, and the time." },
      { name: "slot=\"on\"", values: ["children"], default: "", description: "Written on “<words>”, for a note on text changed since, on words that are gone, or on a phone." },
      { name: "slot=\"earlier\"", values: ["children"], default: "", description: "The block text the note was written on, or an earlier text of an edited note." },
      { name: "slot=\"thread\"", values: ["children"], default: "", description: "The replies, such as a list of them." },
      { name: "slot=\"composer\"", values: ["children"], default: "", description: "The reply box, or a new note's text box and its mention picker." },
      { name: "slot=\"actions\"", values: ["children"], default: "", description: "Small buttons such as Reply, Mark addressed, and Edit." },
      { name: "children", values: ["HTML"], default: "", description: "The note's text, with its mentions as prism-mention chips, its Sent to list, and its gate." }
    ],
    states: ["open", "question", "changed", "gone", "addressed", "collapsed", "thread", "answered"],
    keyboard: ["Tab reaches the note's buttons and fields; Open the whole thread takes Enter or Space."]
  };

  connectedCallback() {
    if (!this.regions) this.build();
    setAttribute(this, "role", "article");
    this.sync();
  }

  attributeChangedCallback() {
    if (this.regions) this.sync();
  }

  build() {
    const head = make(this, "div", "prism-note-head");
    const regions: Record<string, any> = {};
    for (const name of REGIONS) regions[name] = make(this, "div", `prism-note-${name}`);
    regions.default = make(this, "div", "prism-note-text");
    this.labels = make(this, "span", "prism-note-labels");
    this.expand = make(this, "prism-button", "prism-note-expand", { variant: "ghost", size: "sm", label: "Open the whole thread" });
    this.expand.append(make(this, "prism-icon", "", { name: "chevron-down", size: "xs" }));
    this.expand.addEventListener("click", () => {
      this.removeAttribute("collapsed");
      emit(this, "toggle", { open: true });
    });
    this.changedElement = make(this, "p", "prism-note-changed");
    this.changedText = make(this, "span", "");
    this.changedElement.append(make(this, "prism-icon", "", { name: "warning", size: "xs" }), this.changedText);
    head.append(regions.author, this.labels, this.expand);
    const own = [head, this.changedElement, ...Object.values<any>(regions)];
    const place = () => {
      for (const node of [...this.childNodes]) {
        if (own.includes(node)) continue;
        const slot = node.nodeType === 1 ? (node as any).getAttribute("slot") : null;
        (regions[slot] ?? regions.default).append(node);
      }
      for (const region of Object.values<any>(regions)) if (region !== regions.author) region.hidden = !region.textContent.trim() && !region.querySelector("*");
      this.sync();
    };
    this.append(head, regions.on, this.changedElement, regions.earlier, regions.default, regions.thread, regions.actions, regions.composer);
    this.regions = regions;
    place();
    (this as any).children$ = new MutationObserver(place);
    (this as any).children$.observe(this, { childList: true });
    for (const region of Object.values<any>(regions)) (this as any).children$.observe(region, { childList: true, subtree: true });
  }

  sync() {
    const collapsed = this.hasAttribute("collapsed");
    const addressed = this.getAttribute("state") === "addressed";
    const question = this.getAttribute("type") === "question";
    const replies = this.regions.thread.querySelectorAll("li:not([data-answer])").length;
    const answered = this.getAttribute("answered");
    const state = answered ? (collapsed && answered !== "Answered" ? `Answered: ${escapeHtml(answered)}` : "Answered") : "Addressed";
    const parts = [];
    if (question) parts.push(`<span class="prism-note-kind">Question</span>`);
    if (addressed) parts.push(`<span class="prism-note-state">${state}${collapsed && replies ? ` · ${replies} ${replies === 1 ? "reply" : "replies"}` : ""}</span>`);
    const markup = parts.join("");
    if (this.labels.innerHTML !== markup) this.labels.innerHTML = markup;
    this.labels.hidden = !markup;
    this.expand.hidden = !collapsed;
    const gone = this.hasAttribute("gone");
    this.changedText.textContent = gone ? "Text gone" : "Text changed since";
    this.changedElement.hidden = !gone && !this.hasAttribute("changed");
  }
}
