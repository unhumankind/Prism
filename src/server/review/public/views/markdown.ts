import { highlight, languageOf } from "./highlight.js";
import { escapeHtml } from "./util.js";

// Heading ids carry a prefix so a heading such as "Tabs" never collides with an id the page itself uses.
export const HEADING_PREFIX = "md-";

// A source anchor names one line, `L12`, or a range, `L12-39`.
export const LINE_RANGE = /^L(\d+)(?:-(\d+))?$/;

// GitHub-style slugs, so an anchor written for the repository host also lands here.
// A Markdown file can name a section with an explicit anchor line, such as `<a id="1"></a>` above a requirement heading.
export const EXPLICIT_ANCHOR = /^\s*&lt;a\s+(?:id|name)=&quot;([^&]+)&quot;\s*&gt;\s*&lt;\/a&gt;\s*$/;

// Resolves an anchor to its heading, also when an explicit anchor stands just above the heading it names.
// A source line range such as `L12-39` resolves to its first line.
export function anchorTarget(root: any, anchor: any) {
  const line = anchor?.match(LINE_RANGE);
  const target = anchor && root.querySelector(`#${CSS.escape(HEADING_PREFIX + (line ? `L${line[1]}` : anchor))}`);
  const next = target?.nextElementSibling;
  return target?.classList.contains("md-anchor") && next && /^H[1-6]$/.test(next.tagName) ? next : target;
}

export function headingSlug(text: string) {
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;|&#\d+;/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function normalizePath(path: any) {
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

function decode(value: any) {
  return value.replaceAll("&quot;", '"').replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&");
}

// A store artifact's links come resolved from the server as { href, target, resolved }, by the href as written:
// target store:<location> or code:<repository>:<path> of what it opens, resolved null for a code file no checkout on this machine holds, and false for a link that names nothing,
// or, with reason ambiguous, for a link that names an artifact several scopes hold, listed by location in candidates.
function storeLink(label: string, href: any, options: any) {
  const found = options.links?.get(decode(href));
  if (found === undefined) return null;
  const anchor = decode(href).split("#")[1] ?? "";
  if (found.resolved === null) {
    return `<span class="doc-link-unresolved" data-link="unavailable">${label}<prism-chip tip="${escapeHtml(decode(href))} names a code file that no checkout of its repository on this machine holds">not available on this machine</prism-chip></span>`;
  }
  if (found.reason === "ambiguous") {
    const places = (found.candidates ?? []).join(", ");
    return `<span class="doc-link-unresolved" data-link="ambiguous">${label}<prism-chip tone="warning" tip="${escapeHtml(decode(href))} names an artifact that several scopes hold: ${escapeHtml(places)}">link names several</prism-chip></span>`;
  }
  if (!found.resolved || !found.target) {
    return `<span class="doc-link-unresolved" data-link="unresolved">${label}<prism-chip tone="warning" tip="${escapeHtml(decode(href))} names no artifact in the record store and no file">link not found</prism-chip></span>`;
  }
  return `<a href="./review?artifact=${encodeURIComponent(found.target)}" data-doc-link="${escapeHtml(found.target)}"${anchor ? ` data-doc-anchor="${escapeHtml(anchor)}"` : ""}>${label}</a>`;
}

/** Markdown options' links from a store artifact's read: a map from each link's href to its { target, resolved, reason, candidates }, or null without links. */
export function linkTargets(links: any) {
  return Array.isArray(links) ? new Map(links.map((item) => [item.href, { target: item.target ?? null, resolved: item.resolved === undefined ? false : item.resolved, reason: item.reason ?? null, candidates: item.candidates ?? null }])) : null;
}

// External links open in a new tab; in-document anchors scroll; repository paths open as review tabs when the review knows them.
function link(label: string, href: any, options: any) {
  if (/^https?:/i.test(href)) return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return label;
  const stored = storeLink(label, href, options);
  if (stored !== null) return stored;
  const [target, anchor = ""] = decode(href).split("#");
  if (!target) return `<a href="#${escapeHtml(anchor)}" data-doc-anchor="${escapeHtml(anchor)}">${label}</a>`;
  const base = options.basePath ? options.basePath.split("/").slice(0, -1).join("/") : "";
  const resolved = normalizePath(target.startsWith("/") ? target : `${base}/${target}`);
  if (resolved === null || !options.isKnown?.(resolved)) {
    return `<prism-chip class="doc-link-missing" tip="${escapeHtml(resolved ?? target)} is not a reviewable file in this project">${label}</prism-chip>`;
  }
  return `<a href="./review?artifact=${encodeURIComponent(resolved)}" data-doc-link="${escapeHtml(resolved)}"${anchor ? ` data-doc-anchor="${escapeHtml(anchor)}"` : ""}>${label}</a>`;
}

function inlineMarkdown(value: any, options: any) {
  const codes: any[] = [];
  return value
    .replace(/`([^`]+)`/g, (_: any, code: any) => `\u0000${codes.push(code) - 1}\u0000`)
    // An image, ![alt](target), is no link and shows its alt text; the server's link extraction (artifact-links.mjs) reads links the same way.
    .replace(/(!?)\[([^\]]+)\]\(([^)\s]+)\)/g, (_: any, image: any, label: string, href: any) => image ? label : link(label, href, options))
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\u0000(\d+)\u0000/g, (_: any, index: number) => `<code>${codes[Number(index)]}</code>`);
}

// A field line, such as `Status: Draft` or `Rules out: Clients behind proxies`, starts with a capitalized label of at most four words and a colon.
const FIELD_LINE = /^\s*[A-Z][A-Za-z0-9-]*(?: [A-Za-z0-9-]+){0,3}:(?:\s|$)/;

// Renders the lines of one paragraph; a line that ends in two spaces or a backslash keeps its line break, as in CommonMark.
// A paragraph of two or more lines that are all field lines, such as a requirement file's or an ADR's header, keeps every line break, so each field reads on its own line.
function inlineLines(lines: string[], options: any) {
  const HARD_BREAK = /(?: {2,}|\\)$/;
  const fields = lines.length > 1 && lines.every((line) => FIELD_LINE.test(line));
  const marked = lines.map((line: string, index: number) => {
    const text = line.trim();
    return index < lines.length - 1 && (fields || HARD_BREAK.test(line)) ? `${text.replace(/\\$/, "")}\u0001` : text;
  });
  return inlineMarkdown(marked.join("\n"), options).replace(/\u0001\n/g, "<br>\n");
}

// Splits the lines of a quote into its paragraphs at its blank lines.
function quoteParagraphs(lines: string[]) {
  const paragraphs: any[][] = [[]];
  for (const line of lines) {
    if (line.trim()) paragraphs!.at(-1)!.push((line as any));
    else if (paragraphs!.at(-1)!.length) paragraphs.push([]);
  }
  return paragraphs.filter((paragraph) => paragraph.length);
}

// A line that starts a block of its own, so it ends an open paragraph instead of continuing it; the block module of notes splits a document by the same rule.
export function startsBlock(line: string, next = "") {
  return FENCE.test(line.trim())
    || /^#{1,6}\s/.test(line)
    || /^\s{0,3}&gt;/.test(line)
    || /^\s*([-*+]|1[.)])\s+\S/.test(line)
    || EXPLICIT_ANCHOR.test(line)
    || (line.trim().startsWith("|") && /^\s*\|?\s*:?-+/.test(next));
}

function tableCells(line: string, options: any) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => inlineMarkdown(cell.trim(), options));
}

// A highlighted code block in the kit's code element, which colors its tok-<name> spans with the theme's syntax colors.
function codeBlock(html: any, language: any) {
  return `<prism-code${language ? ` language="${language}"` : ""}><pre><code${language ? ` class="language-${language}"` : ""}>${html}</code></pre></prism-code>`;
}

// A fenced block inside a document, which prism-doc styles as a code block with the theme's syntax colors.
function fencedBlock(html: any, language: any) {
  return `<pre><code${language ? ` class="language-${language}"` : ""}>${html}</code></pre>`;
}

// A fence opens with three or more backticks or tildes and closes on a line that starts with the same character.
export const FENCE = /^(`{3,}|~{3,})/;
// A list item and a quoted line, as escaped text: the renderer and the block module of notes read them alike.
export const LIST_ITEM = /^(\s*)([-*+]|(\d{1,9})[.)])\s+(.*)$/;
export const QUOTE = /^\s{0,3}&gt;\s?/;

// Renders the small Markdown subset Prism artifacts use; any other file shows as preformatted text.
export function renderText(path: any, content: any, options: any = {}) {
  const escaped = escapeHtml(content);
  if (!path.toLowerCase().endsWith(".md")) {
    const language = languageOf(path);
    return codeBlock(highlight(content, language), language);
  }
  const lines = escaped.split(/\r?\n/);
  const output = [];
  const slugs = new Map();
  // With blocks, each top-level block carries data-block, numbered in source order as the block module of notes numbers them;
  // a fenced block or a table sits in a plain block element of its own, so a block's note controls are never clipped by its scrolling box.
  const numbered = options.blocks === true;
  let blockCount = 0;
  const blockAttribute = () => (numbered ? ` data-block="${blockCount++}"` : "");
  const wrapped = (html: string) => (numbered ? `<div class="md-block"${blockAttribute()}>${html}</div>` : html);
  // An open fence keeps its language and its lines until it closes, so the block is highlighted as a whole.
  let fence: any = null;
  // Open lists, outermost first: each keeps its type and the indent of its items, and its last item stays open so a deeper list nests inside it.
  const lists: any[] = [];
  const closeLists = (indent = -1) => {
    while (lists.length && lists.at(-1).indent > indent) output.push(`</li></${lists.pop().type}>`);
  };
  const closeList = () => closeLists();
  // A blank line ends the open lists unless a list item or an indented continuation follows it.
  // The next line that is not blank is remembered across the blank lines of one run, so a run of blank lines costs time in its length, not its square.
  let filled = -1;
  const listContinues = (from: number) => {
    if (!lists.length) return false;
    if (filled < from) for (filled = from; filled < lines.length && !lines[filled].trim();) filled += 1;
    if (filled >= lines.length) return false;
    return LIST_ITEM.test(lines[filled]) || /^\s{2,}\S/.test(lines[filled]);
  };
  // Consecutive text lines form one paragraph, and consecutive quoted lines one quote, as in CommonMark: a single line break inside them is a space.
  let paragraph: any = null;
  let quote: any = null;
  const flush = () => {
    if (paragraph) output.push(`<p${blockAttribute()}>${inlineLines(paragraph, options)}</p>`);
    if (quote) output.push(`<blockquote${blockAttribute()}>${quoteParagraphs(quote).map((lines) => `<p>${inlineLines(lines, options)}</p>`).join("\n")}</blockquote>`);
    paragraph = null;
    quote = null;
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const item = line.match(LIST_ITEM);
    const marker = line.trim().match(FENCE)?.[1] ?? null;
    // A paragraph or quote ends at a blank line or at any line that starts another block; a quote also takes unmarked lines that continue its text.
    if (paragraph && (fence || !line.trim() || startsBlock(line, lines[index + 1]))) flush();
    if (quote && !QUOTE.test(line) && (!line.trim() || startsBlock(line, lines[index + 1]) || !quote.at(-1).trim())) flush();
    if (fence && marker?.[0] === fence.marker) {
      output.push(wrapped(fencedBlock(highlight(decode(fence.lines.join("\n")), fence.language), fence.language)));
      fence = null;
    } else if (fence) {
      fence.lines.push((line as any));
    } else if (quote) {
      quote.push(line.replace(QUOTE, ""));
    } else if (paragraph) {
      paragraph.push(line);
    } else if (marker) {
      closeList();
      fence = { marker: marker[0], language: languageOf(decode(line.trim().slice(marker.length))), lines: [] };
    } else if (line.trim().startsWith("|") && /^\s*\|?\s*:?-+/.test(lines[index + 1] ?? "")) {
      closeList();
      const headers = tableCells(line, options);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(tableCells(lines[index], options));
        index += 1;
      }
      index -= 1;
      output.push(wrapped(`<div class="table-wrap"><table><thead><tr>${headers.map((cell) => `<th>${cell}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`));
    } else if (EXPLICIT_ANCHOR.test(line)) {
      closeList();
      output.push(`<span class="md-anchor" id="${HEADING_PREFIX}${line!.match(EXPLICIT_ANCHOR)![1]}"></span>`);
    } else if (/^#{1,6}\s/.test(line)) {
      closeList();
      const level = line!.match(/^#+/)![0].length;
      const text = line.slice(level + 1);
      const slug = headingSlug(text);
      const seen = slugs.get(slug) ?? 0;
      slugs.set(slug, seen + 1);
      output.push(`<h${level}${blockAttribute()} id="${HEADING_PREFIX}${escapeHtml(seen ? `${slug}-${seen}` : slug)}">${inlineMarkdown(text, options)}</h${level}>`);
    } else if (item) {
      const indent = item[1].replace(/\t/g, "    ").length;
      const type = item[3] === undefined ? "ul" : "ol";
      closeLists(indent);
      const top = lists.at(-1);
      if (top && top.indent === indent && top.type !== type) closeLists(indent - 1);
      if (lists.at(-1)?.indent === indent) {
        output.push("</li>");
      } else {
        // An ordered list starts at its first item's number, as CommonMark does; later items count up from there.
        const start = type === "ol" && Number(item[3]) !== 1 ? ` start="${Number(item[3])}"` : "";
        output.push(`<${type}${start}>`);
        lists.push({ type, indent });
      }
      output.push(`<li${lists.length === 1 ? blockAttribute() : ""}>${inlineMarkdown(item[4], options)}`);
    } else if (lists.length && /^\s{2,}\S/.test(line)) {
      // An indented line under an item continues that item: right after the item's text it continues the same paragraph, after a blank line it starts a new one.
      output.push(`${lines[index - 1]?.trim() ? "" : "<br>"}${inlineMarkdown(line.trim(), options)}`);
    } else if (QUOTE.test(line)) {
      closeList();
      quote = [line.replace(QUOTE, "")];
    } else if (line.trim()) {
      closeList();
      paragraph = [line];
    } else if (!listContinues(index + 1)) {
      closeList();
    }
  }
  flush();
  if (fence) output.push(wrapped(fencedBlock(highlight(decode(fence.lines.join("\n")), fence.language), fence.language)));
  closeList();
  return output.join("\n");
}

const TOC_MINIMUM = 3;
const HEADING = /^H([1-6])$/;

const headingLevel = (node: any) => Number(HEADING.exec(node.tagName)?.[1] ?? 0);

// Hides every block under a folded heading, up to the next heading of the same or a higher level; a nested fold stays folded when its parent opens.
function applyFolds(content: any) {
  const open = [];
  for (const node of content.children) {
    const level = headingLevel(node);
    if (level) while (open.length && open!.at(-1)!.level >= level) open.pop();
    node.classList.toggle("md-folded-away", open.some((heading) => heading.folded));
    if (level) open.push({ level, folded: node.classList.contains("is-folded") });
  }
}

function setFold(content: any, heading: any, folded: any) {
  heading.classList.toggle("is-folded", folded);
  const button = heading.querySelector(":scope > .md-fold");
  button?.setAttribute("aria-expanded", String(!folded));
  button?.setAttribute("tip", folded ? "Expand section" : "Collapse section");
  button?.firstElementChild?.setAttribute("name", folded ? "chevron-right" : "chevron-down");
  const folds = content.prismFolds;
  if (folds) {
    if (folded) folds.add(heading.id);
    else folds.delete(heading.id);
  }
  applyFolds(content);
}

// Each heading with content under it gets a fold toggle; the folds set, kept by the caller per view, survives a re-render.
export function decorateFolds(content: any, folds: any) {
  content.prismFolds = folds;
  const children = [...content.children];
  children.forEach((heading, index) => {
    const level = headingLevel(heading);
    if (!level || heading.querySelector(":scope > .md-fold")) return;
    const next = children[index + 1];
    if (!next || (headingLevel(next) && headingLevel(next) <= level)) return;
    const button = document.createElement("prism-button");
    button.setAttribute("variant", "ghost");
    button.setAttribute("size", "sm");
    button.className = "md-fold";
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("label", "Collapse or expand this section");
    button.setAttribute("tip", "Collapse section");
    const icon = document.createElement("prism-icon");
    icon.setAttribute("name", "chevron-down");
    icon.setAttribute("size", "xs");
    button.append(icon);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      setFold(content, heading, !heading.classList.contains("is-folded"));
    });
    heading.classList.add("md-foldable");
    heading.prepend(button);
    // The toggles sit in a gutter that the content keeps for them, so they never reach past the card, panel, or preview that holds the document.
    content.classList.add("has-folds");
    if (folds?.has(heading.id)) heading.classList.add("is-folded");
    const folded = heading.classList.contains("is-folded");
    button.setAttribute("aria-expanded", String(!folded));
    button.setAttribute("tip", folded ? "Expand section" : "Collapse section");
    icon.setAttribute("name", folded ? "chevron-right" : "chevron-down");
  });
  applyFolds(content);
}

// Opens a folded target heading and every folded heading above a target, so a link, a contents entry, or a find can land inside a folded section.
export function revealInDocument(target: any) {
  const content = target?.closest?.(".document-content");
  if (!content) return;
  let node = target;
  while (node && node.parentElement !== content) node = node.parentElement;
  if (node?.classList.contains("is-folded")) setFold(content, node, false);
  let level = node ? headingLevel(node) || 7 : 7;
  for (let previous = node?.previousElementSibling; previous && level > 1; previous = previous.previousElementSibling) {
    const previousLevel = headingLevel(previous);
    if (!previousLevel || previousLevel >= level) continue;
    level = previousLevel;
    if (previous.classList.contains("is-folded")) setFold(content, previous, false);
  }
}

// A rendered document with enough headings gets a contents list beside it; the current section is marked while scrolling.
// folds holds the ids of the folded headings, keyed by the document's position on the page.
export function decorateDocuments(root: any, folds = new Map()) {
  [...root.querySelectorAll(".document-content")].forEach((content, position) => {
    if (!folds.has(position)) folds.set(position, new Set());
    decorateFolds(content, folds.get(position));
  });
  for (const content of root.querySelectorAll(".document-content")) {
    const host = content.parentElement;
    if (!host || content.previousElementSibling?.tagName === "PRISM-CONTENTS") continue;
    const headings = [...content.querySelectorAll("h1[id], h2[id], h3[id]")];
    if (headings.length < TOC_MINIMUM) continue;
    const top = Math.min(...headings.map((heading) => Number(heading.tagName[1])));
    // The kit's contents element lays itself out beside the document and folds above it in a narrow window.
    const toc = document.createElement("prism-contents");
    toc.innerHTML = `<ol>${headings.map((heading) => `<li class="depth-${Number(heading.tagName[1]) - top}"><a href="#${escapeHtml(heading.id.slice(HEADING_PREFIX.length))}" data-doc-anchor="${escapeHtml(heading.id.slice(HEADING_PREFIX.length))}">${escapeHtml(heading.textContent)}</a></li>`).join("")}</ol>`;
    content.before(toc);
  }
}

export function markCurrentSection(root: any, viewportTop: any) {
  for (const toc of root.querySelectorAll("prism-contents")) {
    const host = toc.parentElement;
    const scroller = host.closest(".is-maximized") ?? document.getElementById("workspace");
    toc.fit?.(scroller);
    const links = [...toc.querySelectorAll("a[data-doc-anchor], a[data-view-target]")];
    const areaTop = scroller?.getBoundingClientRect().top ?? viewportTop;
    const atEnd = scroller && scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    let current = links[0];
    for (const anchor of links) {
      // A link names a heading of the document, or a view card of a Views tab.
      const heading = anchor.dataset.viewTarget ? host.querySelector(`[data-view="${CSS.escape(anchor.dataset.viewTarget)}"]`) : host.querySelector(`#${CSS.escape(HEADING_PREFIX + anchor.dataset.docAnchor)}`);
      // At the end of the scroll the last heading on screen is current, since later headings can never reach the top.
      if (heading && heading.getBoundingClientRect().top <= (atEnd ? window.innerHeight : areaTop + 96)) current = anchor;
    }
    toc.markCurrent?.(current);
  }
}
