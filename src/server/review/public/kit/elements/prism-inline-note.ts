// prism-inline-note: a short note in a tone, with a glyph before its text, that sits in the flow of a view and wraps within its container, in light DOM.
import { Base, setAttribute } from "./base.js";

const TONES = ["info", "warning", "muted"];

export class PrismInlineNote extends Base {
  static tag = "prism-inline-note";
  static catalog = {
    purpose: "A one-line note in the flow of a view, such as a conflict between two versions, in a tone with a glyph before its text; a long text wraps within its container and never overflows it.",
    options: [
      { name: "tone", values: TONES, default: "info", description: "The note's tone, which colors its glyph and its text; muted takes the muted ink, for a quiet fact such as what a document is compared with." },
      { name: "tip", values: ["text"], default: "", description: "The kit tooltip's text on hover and, with tabindex=\"0\", on keyboard focus, such as when and by whom the version a note names was decided." },
      { name: "slot=\"start\"", values: ["prism-icon"], default: "", description: "The glyph before the text, such as the warning or info icon." }
    ],
    states: ["warning", "info", "muted"],
    keyboard: ["A note takes no keys; links inside it take their own."]
  };

  connectedCallback() {
    setAttribute(this, "role", "note");
  }
}
