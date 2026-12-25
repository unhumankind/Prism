// prism-doc-toolbar: the document toolbar, one row at the top of a scrolling document that stays in view while the document scrolls under it.
// Its start holds what reads the document, such as the open-note navigator, and its end the controls a view adds for the document, aligned to the row's end and wrapping below the start when the row is too narrow for both.
import { Base, shadow } from "./base.js";

export class PrismDocToolbar extends Base {
  declare root: any;
  declare end: any;
  declare scroller: HTMLElement | null;
  declare observer: ResizeObserver | null;
  static tag = "prism-doc-toolbar";
  static styles = ["prism-doc-toolbar.css"];
  static catalog = {
    purpose: "The toolbar at the top of a scrolling document, such as a store document in the side panel: one row that stays in view while the document scrolls, with the open-note navigator at its start and a view's own controls for the document, such as what it is compared with and a changes toggle, at its end.",
    options: [
      { name: "slot=\"start\"", values: ["children"], default: "", description: "What reads the document, such as a prism-note-nav and the count of addressed notes." },
      { name: "slot=\"end\"", values: ["children"], default: "", description: "Controls a view adds for the document, aligned to the row's end; they wrap below the start when the row is too narrow for both." },
      { name: "--prism-doc-toolbar-inset-block", values: ["length"], default: "0", description: "Set on the box that scrolls the document: its top padding, so the toolbar sticks to the box's top edge." },
      { name: "--prism-doc-toolbar-inset-inline", values: ["length"], default: "0", description: "Set on the box that scrolls the document: its side padding, so the toolbar spans the box's whole width and the document scrolls under it." },
      { name: "--prism-doc-toolbar-height", values: ["length"], default: "", description: "Set by the toolbar on the box that scrolls the document while it is in that box: its own height as drawn, so the box's scroll-padding-top can keep a heading or control scrolled into view below the toolbar." }
    ],
    states: ["navigator", "with-end", "wide", "narrow"],
    keyboard: ["The controls in the toolbar are reached by Tab in their order, the start first."]
  };

  constructor() {
    super();
    this.root = shadow(this, PrismDocToolbar.styles, `<div class="row" part="row">
      <div class="start" part="start"><slot name="start"></slot></div>
      <div class="end" part="end" hidden><slot name="end"></slot></div>
    </div>`);
    this.end = this.root.querySelector(".end");
    // The end takes no room while no view gives it controls.
    const slot = this.root.querySelector("slot[name='end']");
    slot.addEventListener("slotchange", () => this.sync());
  }

  connectedCallback() {
    this.sync();
    // The box that scrolls the document learns the toolbar's height, now and whenever it changes, such as when the end wraps below the start.
    this.observer ??= typeof ResizeObserver === "function" ? new ResizeObserver(() => this.measure()) : null;
    this.observer?.observe(this);
    this.measure();
  }

  disconnectedCallback() {
    this.observer?.disconnect();
    this.scroller?.style.removeProperty("--prism-doc-toolbar-height");
    this.scroller = null;
  }

  // Sets --prism-doc-toolbar-height on the box that scrolls the document to the toolbar's height as drawn, and returns it.
  measure() {
    const scroller = this.parentElement;
    if (!scroller) return 0;
    if (this.scroller && this.scroller !== scroller) this.scroller.style.removeProperty("--prism-doc-toolbar-height");
    this.scroller = scroller;
    const height = this.getBoundingClientRect().height;
    scroller.style.setProperty("--prism-doc-toolbar-height", `${height}px`);
    return height;
  }

  sync() {
    if (!this.end) return;
    this.end.hidden = !this.root.querySelector("slot[name='end']").assignedNodes().length;
  }
}
