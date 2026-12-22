// prism-note-status: one quiet line under a reply or note that says where it went: held for an answer, continued and when, only recorded, or why
// nothing continued it, with a glyph for its state, and an action such as Send now or Continue that stays on the line while the words shorten.
import { Base, setAttribute, shadow } from "./base.js";
import { unwatchShortening, watchShortening } from "../shorten.js";
import { everyMinute, exactTime } from "../claim-time.js";
import { timeWords } from "./prism-time.js";

// The glyph and its tone of each state of a delivery, and held for one that waits for an answer.
const LOOKS: Record<string, { icon: string; tone: string }> = {
  held: { icon: "pending", tone: "" },
  pending: { icon: "pending", tone: "" },
  delivered: { icon: "delivered", tone: "ok" },
  reached: { icon: "delivered", tone: "ok" },
  "not-reached": { icon: "undelivered", tone: "danger" }
};
const STATES = Object.keys(LOOKS);

export class PrismNoteStatus extends Base {
  declare root: any;
  declare stop: any;
  declare time: any;
  static tag = "prism-note-status";
  static styles = ["prism-note-status.css"];
  static observedAttributes = ["state", "datetime"];
  static catalog = {
    purpose: "One line under a reply or note sent to an agent session that says what became of it: held to go with an answer, what continued it and when, only recorded for the person whose session it is, or why nothing continued it; its one action, such as Send now or Continue, stays on the line and the words shorten instead.",
    options: [
      { name: "state", values: STATES, default: "pending", description: "The delivery's state, or held for one that goes with a gate's answer; it sets the glyph and its tone, while the words keep the muted ink." },
      { name: "datetime", values: ["time"], default: "", description: "When it was continued, as an ISO 8601 timestamp; the line ends with a time element in words, kept current every minute, whose tooltip gives the exact time." },
      { name: "slot=action", values: ["element"], default: "", description: "One prism-button, such as Send now or Continue, kept at the end of the line." }
    ],
    states: STATES.concat(["action"]),
    keyboard: ["The line takes no keys of its own; its action is a button in the Tab order, and words that are shortened join the Tab order so their full text can be read."]
  };

  constructor() {
    super();
    this.root = shadow(this, PrismNoteStatus.styles, `<span class="glyph" aria-hidden="true"><prism-icon size="xs"></prism-icon></span><span class="words" part="words"><slot></slot></span><span class="action"><slot name="action"></slot></span>`);
  }

  connectedCallback() {
    this.render();
    watchShortening(this, this.root.querySelector(".words"));
    this.stop ??= everyMinute(() => this.renderTime());
  }

  disconnectedCallback() {
    unwatchShortening(this);
    this.stop?.();
    this.stop = null;
  }

  attributeChangedCallback() {
    if (this.isConnected) this.render();
  }

  get state() {
    const state = this.getAttribute("state") ?? "";
    return STATES.includes(state) ? state : "pending";
  }

  render() {
    const look = LOOKS[this.state];
    const icon = this.root.querySelector("prism-icon");
    setAttribute(icon, "name", look.icon);
    setAttribute(icon, "tone", look.tone || null);
    this.renderTime();
  }

  // The time element in words at the end of the words, written as light DOM so page text, find, and copy read it with them.
  renderTime() {
    const datetime = this.getAttribute("datetime") ?? "";
    const words = datetime ? timeWords(datetime) : "";
    if (!words) {
      this.time?.remove();
      this.time = null;
      return;
    }
    if (!this.time || this.time.parentNode !== this) {
      this.time = document.createElement("time");
      this.time.className = "prism-note-status-time";
      const action = this.querySelector(":scope > [slot='action']");
      this.insertBefore(document.createTextNode(" "), action);
      this.insertBefore(this.time, action);
    }
    setAttribute(this.time, "datetime", datetime);
    setAttribute(this.time, "tip", exactTime(datetime) || null);
    if (this.time.textContent !== words) this.time.textContent = words;
  }

  /** The words the kit tooltip shows while they are shortened. */
  get tooltipText() {
    return [...this.childNodes].filter((node: any) => node.slot !== "action").map((node) => node.textContent).join("").trim();
  }
}
