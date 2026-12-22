// prism-goes-to: one line in light DOM that says where an answer or a reply goes: its label beside a prism-menu-picker of the targets when there are
// several, or beside the one target's display as plain text, kept to one row that shortens the display rather than wrapping.
import { Base, escapeHtml, make, setAttribute } from "./base.js";

// The menu's group of each kind of target, in the order Prism lists them; a target names its group, and an unknown group gets no heading.
const GROUPS: Record<string, string> = {
  answer: "With the answer",
  running: "Running now",
  asker: "The session that asked",
  author: "The session that wrote the note",
  "new-session": "A new orchestration session"
};

export class PrismGoesTo extends Base {
  declare picker: any;
  declare drawn: any;
  declare list: any[];
  static tag = "prism-goes-to";
  static observedAttributes = ["label", "value", "targets", "heading"];
  static catalog = {
    purpose: "One line that says where an answer or a reply goes: Goes to beside a menu picker of the targets when there are several, or the one target as plain text; the chosen target's consequence is the composer's send hint.",
    options: [
      { name: "label", values: ["text"], default: "Goes to", description: "The words before the target." },
      { name: "value", values: ["text"], default: "", description: "The chosen target's value; without one, the first target that has no reason is chosen. The value property reads and writes it." },
      { name: "targets", values: ["JSON"], default: "[]", description: "The Goes to options as Prism lists them, each with value, label, display, detail, reason, group, and consequence; the targets property reads and writes them, and a target with a reason cannot be chosen." },
      { name: "heading", values: ["text"], default: "Your answer goes to", description: "The menu's title row." }
    ],
    states: ["several", "one", "unavailable"],
    keyboard: ["With several targets, the picker's button opens the menu and ArrowUp and ArrowDown move between its targets; choosing one sends change with detail.value.", "With one target the line takes no focus."]
  };

  constructor() {
    super();
    this.list = [];
    // The picker's change passes through the line, which takes its value first, so a listener on the line reads the new value.
    this.addEventListener("change", (event: any) => {
      if (event.target === this.picker && typeof event.detail?.value === "string") setAttribute(this, "value", event.detail.value);
    });
  }

  connectedCallback() {
    this.render();
  }

  attributeChangedCallback(name: string) {
    if (name === "targets") {
      try {
        const parsed = JSON.parse(this.getAttribute("targets") || "[]");
        this.list = Array.isArray(parsed) ? parsed : [];
      } catch {
        this.list = [];
      }
    }
    if (this.isConnected) this.render();
  }

  get targets() {
    return this.list;
  }

  set targets(value: any) {
    this.list = Array.isArray(value) ? value : [];
    if (this.isConnected) this.render();
  }

  get value() {
    const value = this.getAttribute("value");
    const chosen = value ? this.list.find((target) => target.value === value) : null;
    return chosen ? chosen.value : this.list.find((target) => !target.reason)?.value ?? "";
  }

  set value(value: any) {
    setAttribute(this, "value", value ?? "");
  }

  /** The chosen target, or null when there is none. */
  get chosen() {
    const value = this.value;
    return this.list.find((target) => target.value === value) ?? null;
  }

  /** What sending to the chosen target does, as the composer's send hint says it. */
  get consequence() {
    const chosen = this.chosen;
    return chosen ? (chosen.reason ?? chosen.consequence ?? "") : "";
  }

  render() {
    const label = this.getAttribute("label") || "Goes to";
    const targets = this.list;
    const shape = JSON.stringify([label, this.getAttribute("heading"), targets.map((target) => [target.value, target.label, target.display, target.detail, target.reason, target.group])]);
    if (this.drawn !== shape) {
      this.drawn = shape;
      this.picker = null;
      this.replaceChildren();
      if (targets.length > 1) {
        this.picker = make(this, "prism-menu-picker", "prism-goes-to-picker", { label, heading: this.getAttribute("heading") || "Your answer goes to" });
        const groups = new Map<string, any>();
        for (const target of targets) {
          const key = String(target.group ?? "");
          let group = groups.get(key);
          if (!group) {
            group = make(this, "prism-menu-group", "", { label: GROUPS[key] ?? "" });
            groups.set(key, group);
            this.picker.append(group);
          }
          const detail = target.reason ?? target.detail ?? "";
          group.insertAdjacentHTML("beforeend", `<prism-menu-item type="radio" value="${escapeHtml(target.value)}" data-display="${escapeHtml(target.display ?? target.label ?? target.value)}"${target.reason ? " disabled" : ""}>${escapeHtml(target.label ?? target.value)}${detail ? `<span slot="detail">${escapeHtml(detail)}</span>` : ""}</prism-menu-item>`);
        }
        this.append(this.picker);
      } else if (targets.length === 1) {
        const [target] = targets;
        this.append(make(this, "span", "prism-goes-to-label"), make(this, "span", "prism-goes-to-display"));
        this.firstElementChild!.textContent = label;
        this.lastElementChild!.textContent = target.display ?? target.label ?? target.value;
      }
    }
    if (this.picker) setAttribute(this.picker, "value", this.value || null);
    this.hidden = !targets.length;
  }

  focus(options?: any) {
    this.picker?.focus(options);
  }
}
