// Generated from src/server/review/public/kit/elements/prism-dialog.ts by scripts/native-build/compile.mjs.
import { Base, deepActiveElement, distribute, emit, focusables, make, setAttribute, uniqueId } from "./base.js";
const PLACEMENTS = ["center", "top", "start", "bottom", "end"];
const SIZES = ["sm", "md", "lg"];
const HEIGHTS = ["fit", "fixed"];
class PrismDialog extends Base {
  static tag = "prism-dialog";
  static observedAttributes = ["heading", "subheading", "alert", "open", "size", "height", "placement", "bare", "modeless", "flush"];
  static catalog = {
    purpose: "A modal dialog on frosted glass over a blurred scrim, which keeps focus inside it and returns focus where it was when it closes; it can also open near the top as a command palette does, as a drawer from the left edge, or as a sheet from the bottom.",
    options: [
      { name: "heading", values: ["text"], default: "", description: "The heading, which names the dialog." },
      { name: "subheading", values: ["text"], default: "", description: "Quieter text after the heading in the header, such as the name of the workspace the dialog configures; it is not part of the dialog's name." },
      { name: "alert", values: ["boolean"], default: "false", description: "Exposes the dialog as an alertdialog, for a question that interrupts the person, such as whether to discard unsaved changes." },
      { name: "open", values: ["boolean"], default: "false", description: "Whether the dialog shows; show() and close() set it." },
      { name: "size", values: SIZES, default: "md", description: "The width of a centered dialog." },
      { name: "height", values: HEIGHTS, default: "fit", description: "fit makes a centered dialog as tall as its content; fixed keeps it at --prism-dialog-height, or the window's height inside its margins when that is less, whatever its body holds, so its edges stay put as the content changes, and on a window as narrow as --prism-sheet-width it fills the window." },
      { name: "placement", values: PLACEMENTS, default: "center", description: "center floats in the window; top hangs below the top bar with the spectrum on its top edge, as a command palette; start opens a drawer at --prism-drawer-width from the left edge, an island between the top bar and the status bar; bottom rises from the bottom edge at full width; and end stands at --prism-panel-width against the right edge between the top bar and the status bar." },
      { name: "modeless", values: ["boolean"], default: "false", description: "Opens without a scrim and leaves the page usable behind it, as a drawer of details beside the page does; Escape and Close still close it, and focus moves into it when it opens." },
      { name: "bare", values: ["boolean"], default: "false", description: "Shows no header: the heading still names the dialog for assistive technology without being a heading of its own, and Escape or a click on the scrim closes it, for a dialog whose content draws its own header or none." },
      { name: "flush", values: ["boolean"], default: "false", description: "The body draws no padding, for content that lays itself out to the dialog's edges, such as the navigation drawer's rail and sidebar." },
      { name: 'slot="footer"', values: ["children"], default: "", description: "Actions after the body." },
      { name: 'slot="footer-note"', values: ["children"], default: "", description: "A short note at the start of the footer, before its actions, such as what confirming does; on a narrow window the actions wrap below it." }
    ],
    states: ["closed", "center", "top", "start", "bottom", "end", "modeless", "bare", "flush", "fixed-height", "subheading", "alert", "long-content"],
    keyboard: [
      "Focus moves into the dialog when it opens, and Tab and Shift+Tab stay inside it.",
      "A body that scrolls and holds no control is a stop of its own, so the arrow keys scroll it.",
      "Escape, the Close button, or a click on the scrim closes it and sends prism-close; focus returns to the element that had it; a bare dialog has no Close button."
    ]
  };
  connectedCallback() {
    if (!this.surface) this.build();
    this.sync();
    if (this.hasAttribute("open") && !this.surface.open) this.show();
  }
  disconnectedCallback() {
    if (this.surface?.open) this.surface.close();
  }
  attributeChangedCallback(name) {
    if (!this.surface) return;
    if (name === "open" && !this.changing) {
      if (this.hasAttribute("open")) this.show();
      else this.close();
      return;
    }
    this.sync();
  }
  build() {
    const id = uniqueId("prism-dialog");
    this.surface = make(this, "dialog", "prism-dialog-surface", { role: "dialog", "aria-modal": "true", "aria-labelledby": `${id}-heading` });
    const head = make(this, "header", "prism-dialog-head");
    this.headingElement = make(this, "h2", "prism-dialog-heading", { id: `${id}-heading` });
    this.subheadingElement = make(this, "span", "prism-dialog-subheading");
    this.closeButton = make(this, "prism-button", "prism-dialog-close", { variant: "ghost", size: "sm", label: "Close" });
    this.closeButton.append(make(this, "prism-icon", "", { name: "close" }));
    this.closeButton.addEventListener("click", () => this.close());
    head.append(this.headingElement, this.subheadingElement, this.closeButton);
    this.body = make(this, "div", "prism-dialog-body");
    this.footer = make(this, "footer", "prism-dialog-foot");
    this.frame = make(this, "div", "prism-dialog-frame");
    this.frame.append(head, this.body, this.footer);
    this.surface.append(this.frame);
    this.append(this.surface);
    this.children$ = distribute(this, { footer: this.footer, "footer-note": this.footer, default: this.body }, [this.surface]);
    this.surface.addEventListener("close", () => this.closed());
    this.surface.addEventListener("keydown", (event) => {
      if (this.hasAttribute("modeless")) {
        if (event.key === "Escape") {
          event.preventDefault();
          this.close();
        }
        return;
      }
      this.trap(event);
    });
    this.surface.addEventListener("click", (event) => {
      if (event.target !== this.surface) return;
      const drawn = this.surface.dataset.placement === "start" ? this.frame : this.surface;
      const box = drawn.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (!inside) this.close();
    });
  }
  sync() {
    this.headingElement.textContent = this.getAttribute("heading") ?? "";
    const subheading = this.getAttribute("subheading") ?? "";
    this.subheadingElement.textContent = subheading;
    this.subheadingElement.hidden = !subheading;
    setAttribute(this.subheadingElement.parentElement, "data-subheading", subheading ? "" : null);
    setAttribute(this.surface, "role", this.hasAttribute("alert") ? "alertdialog" : "dialog");
    if (!PLACEMENTS.includes(this.getAttribute("placement"))) setAttribute(this.surface, "data-placement", "center");
    else setAttribute(this.surface, "data-placement", this.getAttribute("placement"));
    setAttribute(this.surface, "data-size", SIZES.includes(this.getAttribute("size")) ? this.getAttribute("size") : "md");
    setAttribute(this.surface, "data-height", this.getAttribute("height") === "fixed" ? "fixed" : null);
    const bare = this.hasAttribute("bare");
    setAttribute(this.surface, "data-bare", bare ? "" : null);
    setAttribute(this.headingElement, "role", bare ? "none" : null);
    this.closeButton.hidden = bare;
    this.footer.hidden = this.footer.childNodes.length === 0;
    setAttribute(this.surface, "data-flush", this.hasAttribute("flush") ? "" : null);
    const modeless = this.hasAttribute("modeless");
    setAttribute(this.surface, "aria-modal", modeless ? "false" : "true");
    setAttribute(this.surface, "data-modeless", modeless ? "" : null);
  }
  get isOpen() {
    return Boolean(this.surface?.open);
  }
  setOpenAttribute(on) {
    this.changing = true;
    this.toggleAttribute("open", on);
    this.changing = false;
  }
  /** Opens the dialog as a modal, remembering the focused element and moving focus inside. */
  show() {
    if (!this.surface) this.build();
    this.sync();
    if (this.surface.open) return;
    this.closed();
    this.returnTo = this.ownerDocument.activeElement;
    this.pending = true;
    this.setOpenAttribute(true);
    try {
      if (this.hasAttribute("modeless")) this.surface.show();
      else this.surface.showModal();
    } catch {
      this.pending = false;
      this.setOpenAttribute(false);
      return;
    }
    const first = this.surface.querySelector("[autofocus]") ?? focusables(this.body)[0] ?? focusables(this.footer)[0] ?? this.closeButton;
    first.focus();
  }
  /** Closes the dialog; it then sends prism-close and returns focus. */
  close() {
    if (!this.surface?.open) return;
    this.surface.close();
    this.closed();
  }
  // Finishes one opening exactly once, whichever comes first: close() or the surface's close event. A late close event from an earlier opening finds the surface open again or the opening finished, and changes nothing.
  closed() {
    if (!this.pending || this.surface.open) return;
    this.pending = false;
    this.setOpenAttribute(false);
    const target = this.returnTo;
    this.returnTo = null;
    if (target?.isConnected && target !== this.ownerDocument.body) target.focus?.();
    emit(this, "prism-close", {});
  }
  // A body that scrolls and holds no control is a stop, so a keyboard can scroll it; some browsers make it one by themselves and others do not.
  markScroller() {
    const scrolls = this.body.scrollHeight > this.body.clientHeight && focusables(this.body).length === 0;
    if (scrolls) setAttribute(this.body, "tabindex", "0");
    else if (this.ownerDocument.activeElement !== this.body) setAttribute(this.body, "tabindex", null);
  }
  // Tab and Shift+Tab wrap inside the dialog.
  trap(event) {
    if (event.key !== "Tab") return;
    this.markScroller();
    const stops = focusables(this.surface);
    if (!stops.length) return;
    const active = this.ownerDocument.activeElement;
    const deep = deepActiveElement(this.ownerDocument);
    const index = stops.findIndex((stop) => stop === active || stop === deep || stop.contains(deep));
    const beyond = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    const more = index < 0 ? stops.some((stop) => active.compareDocumentPosition(stop) & beyond) : index !== (event.shiftKey ? 0 : stops.length - 1);
    const next = more ? null : event.shiftKey ? stops.at(-1) : stops[0];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
}
export {
  PrismDialog
};
