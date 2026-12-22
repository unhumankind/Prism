// prism-chip-choice: a single choice of a few short options in light DOM, each a prism-chip child with a value that the group gives the radio role.
// No chip is chosen until the person chooses one; a click or an arrow key chooses one and clears the other.
import { Base, emit, setAttribute } from "./base.js";

export class PrismChipChoice extends Base {
  declare listening: any;
  declare watch: any;
  static tag = "prism-chip-choice";
  static observedAttributes = ["label", "value"];
  static catalog = {
    purpose: "A single choice of a few short options drawn as a line of chips that wraps, such as the answers a question offers; each prism-chip child with a value is one option with the radio role.",
    options: [
      { name: "label", values: ["text"], default: "", description: "The group's accessible name." },
      { name: "value", values: ["text"], default: "", description: "The chosen chip's value, or empty while none is chosen; the value property reads and writes it." },
      { name: "prism-chip value", values: ["children"], default: "", description: "Each chip child with a value attribute is one option, exposed as a radio whose aria-checked says whether it is chosen; its slot=\"meta\" text, such as Recommended, follows its label." }
    ],
    states: ["default", "chosen", "meta", "wrap"],
    keyboard: [
      "Tab reaches the chosen chip, or the first while none is chosen.",
      "ArrowLeft and ArrowUp choose the previous chip, and ArrowRight and ArrowDown the next, wrapping at the ends.",
      "Enter, Space, or a click chooses a chip and sends change with detail.value."
    ]
  };

  connectedCallback() {
    setAttribute(this, "role", "radiogroup");
    if (!this.listening) {
      this.listening = true;
      this.addEventListener("click", (event) => {
        const chip = this.chipOf(event.target);
        if (chip) this.choose(chip.getAttribute("value"));
      });
      this.addEventListener("keydown", (event) => this.onKey(event));
      // Chips may be added after the group draws, and each one takes its role and state.
      this.watch = new MutationObserver(() => this.sync());
      this.watch.observe(this, { childList: true });
    }
    this.sync();
  }

  attributeChangedCallback() {
    if (this.listening) this.sync();
  }

  get chips(): any[] {
    return [...this.children].filter((child) => child.localName === "prism-chip" && child.hasAttribute("value"));
  }

  get value() {
    return this.getAttribute("value") ?? "";
  }

  set value(value: any) {
    setAttribute(this, "value", value ?? "");
  }

  chipOf(target: any) {
    const chip = target?.closest?.("prism-chip");
    return chip && chip.parentElement === this && chip.hasAttribute("value") ? chip : null;
  }

  sync() {
    setAttribute(this, "aria-label", this.getAttribute("label") || null);
    const chips = this.chips;
    const chosen = chips.find((chip) => chip.getAttribute("value") === this.value) ?? null;
    for (const chip of chips) {
      const on = chip === chosen;
      setAttribute(chip, "role", "radio");
      setAttribute(chip, "aria-checked", String(on));
      // One chip is in the tab order: the chosen one, or the first while none is.
      setAttribute(chip, "tabindex", on || (!chosen && chip === chips[0]) ? "0" : "-1");
    }
  }

  choose(value: any) {
    if (value === null || value === undefined || value === this.value) return;
    this.value = value;
    emit(this, "change", { value });
  }

  onKey(event: any) {
    const chips = this.chips;
    const chip = this.chipOf(event.target);
    if (!chips.length) return;
    if ((event.key === "Enter" || event.key === " ") && chip) {
      event.preventDefault();
      this.choose(chip.getAttribute("value"));
      return;
    }
    const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (!step) return;
    event.preventDefault();
    const from = chip ? chips.indexOf(chip) : chips.findIndex((item) => item.getAttribute("value") === this.value);
    const next = chips[(Math.max(from, step > 0 ? -1 : 0) + step + chips.length) % chips.length];
    this.choose(next.getAttribute("value"));
    next.focus();
  }
}
