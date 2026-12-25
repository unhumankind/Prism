// prism-doc: holds rendered Markdown in light DOM; kit.css styles its headings, paragraphs, lists, links, tables, quotes, inline code, code blocks, images, the blocks and words a diff marks,
// and, in the notes mode, the words and blocks that notes highlight and the markers that count them.
import { Base } from "./base.js";

export class PrismDoc extends Base {
  static tag = "prism-doc";
  static catalog = {
    purpose: "Holds rendered Markdown in light DOM and styles its headings, paragraphs, lists, links, tables, quotes, inline code, code blocks, and images from the design values.",
    options: [
      { name: "children", values: ["HTML"], default: "", description: "The rendered Markdown; tok-<name> spans in its code blocks take the syntax colors." },
      { name: "data-diff on a block", values: ["added", "removed", "changed"], default: "", description: "Marks a top-level block, or an item of a top-level list, as a change against an earlier version, with a bar and fill in the diff colors; inside a changed block, ins.prism-doc-ins and del.prism-doc-del mark the words it gained and lost." },
      { name: "notes", values: ["boolean"], default: "false", description: "The notes mode: the document keeps the fold toggles' gutter, the small control height plus the smallest space, also without a fold toggle; a mark or a [data-block] element with data-notes is highlighted without an underline, a mark nested in another takes a deeper fill, data-current takes the fill of the note open now, data-tone=\"changed\" takes the warning fill, and a prism-note-marker inside a [data-block] element sits past the end of the text column; a block marked by data-diff keeps its bar, struck text, and marked words but takes no fill of its own, so a note's highlight shows on it." }
    ],
    states: ["default", "rich", "diff", "notes", "notes-with-changes"],
    keyboard: []
  };
}
