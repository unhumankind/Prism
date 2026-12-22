// prism-facts: a short list of facts in light DOM, either each term beside its value in two columns, such as the details of the session that asked,
// or, with layout="list", a read-only list of items, each a name over its detail lines, such as a component's dependencies and their evidence.
import { Base, make, setAttribute } from "./base.js";

const LAYOUTS = ["pairs", "list"];

export class PrismFacts extends Base {
  declare labelElement: any;
  declare observer: MutationObserver | null;
  static tag = "prism-facts";
  static observedAttributes = ["label", "layout"];
  static catalog = {
    purpose: "A short list of facts, such as the details of the session that asked a question: each dt term sits beside its dd value in two columns, the term in quiet small text and the value in body text, and a value that is too long wraps inside the list. With layout=\"list\" it is a read-only list of items, such as a component's dependencies: each child div is one item, its dt the item's name in body text and each dd a detail line under it in quiet small text.",
    options: [
      { name: "dt", values: ["text"], default: "", description: "A term, followed by the dd that holds its value; in the list layout, an item's name." },
      { name: "dd", values: ["text", "prism-time"], default: "", description: "The value of the term before it, which may hold inline elements such as a prism-time; in the list layout, one detail line of the item." },
      { name: "layout", values: LAYOUTS, default: "pairs", description: "pairs sets each term beside its value; list makes each child div an item of a list, its dt over its dd lines." },
      { name: "label", values: ["text"], default: "", description: "A visible label above the facts, which also names the list in the list layout." }
    ],
    states: ["default", "long-value", "list", "list-long-text"],
    keyboard: ["A list of facts takes no keys; links inside a value take their own."]
  };

  connectedCallback() {
    this.sync();
    if (!this.observer) {
      this.observer = new MutationObserver(() => this.sync());
      this.observer.observe(this, { childList: true });
    }
  }

  disconnectedCallback() {
    this.observer?.disconnect();
    this.observer = null;
  }

  attributeChangedCallback() {
    if (this.isConnected) this.sync();
  }

  // The label sits first, and in the list layout the host is a list named by the label whose other children are its items.
  sync() {
    const label = this.getAttribute("label") ?? "";
    const list = this.getAttribute("layout") === "list";
    if (label && !this.labelElement) this.labelElement = make(this, "span", "prism-facts-label");
    if (this.labelElement) {
      if (this.labelElement.textContent !== label) this.labelElement.textContent = label;
      this.labelElement.hidden = !label;
      // The list's name already reads the label, so it is not read a second time as text.
      setAttribute(this.labelElement, "aria-hidden", list ? "true" : null);
      if (this.firstElementChild !== this.labelElement) this.prepend(this.labelElement);
    }
    setAttribute(this, "role", list ? "list" : null);
    setAttribute(this, "aria-label", list && label ? label : null);
    for (const child of this.children) if (child !== this.labelElement && child.tagName === "DIV") setAttribute(child, "role", list ? "listitem" : null);
  }
}
