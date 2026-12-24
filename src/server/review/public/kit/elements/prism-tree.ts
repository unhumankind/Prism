// prism-tree: a tree of prism-tree-item elements with one Tab stop, arrow-key movement, expansion, and single selection, such as the sidebar navigation.
import { Base, emit, setAttribute } from "./base.js";

export class PrismTree extends Base {
  declare current: any;
  declare pending: any;
  static tag = "prism-tree";
  static observedAttributes = ["label", "branching", "folders"];
  static catalog = {
    purpose: "A tree of items that expand and collapse and one of which is selected, such as the sidebar's places, initiatives, and library.",
    options: [
      { name: "label", values: ["text"], default: "", description: "The tree's accessible name." },
      { name: "branching", values: ["boolean"], default: "false", description: "Its top items may hold children, as initiatives hold slices, so a top leaf keeps the twisty's room and lines up with the parents of other groups' trees." },
      { name: "sticky", values: ["boolean"], default: "false", description: "Keeps each open item's row at the top of the scrolling tree, under its parent's row, while its children scroll under it, as an editor's file tree does; --prism-tree-sticky-top offsets it for a scroller with padding and --prism-tree-sticky-background gives the rows the scroller's color." },
      { name: "folders", values: ["boolean"], default: "false", description: "A tree of folders and files: every leaf keeps the twisty's room, so a file's glyph stands one level further in than the glyph of the folder that holds it and a file beside folders lines up with them." },
      { name: "rail", values: ["boolean"], default: "false", description: "Shows each top item's start glyph alone, with a count badge on it and the label as its tooltip, as a collapsed sidebar does." },
      { name: ".prism-groups", values: ["kit class"], default: "", description: "The column that holds group headings and their trees, so a heading keeps the same distance to its rows in every sidebar and list." },
      { name: "h3.prism-group-heading", values: ["kit class"], default: "", description: "A group's heading above its tree: the name in a span and, in a .prism-group-count span, its count; it reads as a quiet caption in small capitals." },
      { name: "p.prism-foot-note", values: ["kit class"], default: "", description: "A closing note below the groups: a .prism-foot-note-glyph span with a glyph, then the note in a span, in a quiet tone." }
    ],
    states: ["default", "nested", "leaf-beside-parent", "folders", "selected", "rail", "group-heading", "foot-note"],
    keyboard: [
      "Only one item is in the Tab order.",
      "ArrowDown and ArrowUp move to the next and previous visible item; Home and End move to the first and last.",
      "ArrowRight expands a collapsed item or moves to its first child; ArrowLeft collapses an expanded item or moves to its parent.",
      "Enter or a click selects an item and sends prism-select with detail.value."
    ]
  };

  constructor() {
    super();
    this.addEventListener("keydown", (event) => this.onKey(event));
    this.addEventListener("focusin", (event) => {
      const item = this.itemOf(event);
      if (item) this.rove(item);
    });
  }

  connectedCallback() {
    setAttribute(this, "role", "tree");
    this.attributeChangedCallback();
    this.schedule();
  }

  attributeChangedCallback() {
    setAttribute(this, "aria-label", this.getAttribute("label") || null);
    if (this.isConnected) this.schedule();
  }

  /** Every item of the tree in document order. */
  get items() {
    return [...this.querySelectorAll("prism-tree-item")].filter((item) => item.closest("prism-tree") === this);
  }

  /** The items whose ancestors are all expanded, without a hidden one, which no key reaches. */
  get visibleItems() {
    return this.items.filter((item) => {
      if ((item as HTMLElement).hidden) return false;
      for (let parent = (item as any).parentItem; parent; parent = parent.parentItem) if (!parent.expanded) return false;
      return true;
    });
  }

  /** Recomputes the Tab stop once, after a burst of changes. */
  schedule() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      // An item's twisty room depends on its siblings, so every item settles again once the burst of changes is over.
      for (const item of this.items) if ((item as any).row) (item as any).sync();
      const visible = this.visibleItems;
      const current = visible.includes(this.current) ? this.current : visible.find((item) => (item as any).selected) ?? visible[0];
      this.rove(current);
    });
  }

  rove(target: any) {
    this.current = target ?? null;
    for (const item of this.items) item.setAttribute("tabindex", item === target ? "0" : "-1");
  }

  move(target: any) {
    if (!target) return;
    this.rove(target);
    target.focus();
  }

  /** Selects one item, clears the others, and sends prism-select. */
  choose(item: any) {
    for (const other of this.items) (other as any).selected = other === item;
    this.move(item);
    emit(this, "prism-select", { value: item.value });
  }

  itemOf(event: any) {
    const item = event.composedPath().find((node: any) => node.tagName === "PRISM-TREE-ITEM");
    return item && item.closest("prism-tree") === this ? item : null;
  }

  onKey(event: any) {
    const item = this.itemOf(event);
    if (!item || event.altKey || event.ctrlKey || event.metaKey) return;
    // Keys pressed in a control inside an item, such as a button in its end content, belong to that control.
    const origin = event.composedPath()[0];
    if (origin !== item) return;
    const visible = this.visibleItems;
    const index = visible.indexOf(item);
    switch (event.key) {
      case "ArrowDown":
        this.move(visible[index + 1]);
        break;
      case "ArrowUp":
        this.move(visible[index - 1]);
        break;
      case "Home":
        this.move(visible[0]);
        break;
      case "End":
        this.move(visible.at(-1));
        break;
      case "ArrowRight":
        if (!item.hasChildItems) break;
        if (!item.expanded) item.expanded = true;
        else this.move(item.childItems[0]);
        break;
      case "ArrowLeft":
        if (item.hasChildItems && item.expanded) item.expanded = false;
        else this.move(item.parentItem);
        break;
      case "Enter":
        this.choose(item);
        break;
      default:
        return;
    }
    event.preventDefault();
  }
}
