import { isAlias, isMap, isPair, isScalar, isSeq, parseDocument } from "../../../vendor/yaml/index.js";

// An edit of a hand-written YAML file that changes only the bytes of the value it changes.
// The library's own printer rewrites spacing and flow collections it was not asked to touch, so an edit replaces the source range of one value,
// or adds one key at the end of its parent mapping, and keeps every other byte of the file.

/** A value to write: a string, null, a list of strings, a mapping of such values, such as the components mapping, or a list of mappings, such as the runtime dependencies. */
export type EditValue = string | null | readonly string[] | { readonly [key: string]: EditValue } | readonly { readonly [key: string]: EditValue }[];

export class YamlEditError extends Error {
  declare code: string;
  declare key: string;
  declare line: number | null;
  constructor(key: string, line: number | null, reason: string) {
    super(`Prism cannot change ${key} in .prism/workflow.yaml${line === null ? "" : ` at line ${line}`}, because ${reason}; change it by hand (config_edit_unsupported).`);
    this.name = "YamlEditError";
    this.code = "config_edit_unsupported";
    this.key = key;
    this.line = line;
  }
}

const UNIT = 2;
const lineOf = (text: string, offset: number) => text.slice(0, offset).split("\n").length;
const lineStart = (text: string, offset: number) => text.lastIndexOf("\n", offset - 1) + 1;
const columnOf = (text: string, offset: number) => offset - lineStart(text, offset);
// The offset where the line that holds offset ends, before its line break.
function lineEnd(text: string, offset: number) {
  const next = text.indexOf("\n", offset);
  if (next === -1) return text.length;
  return next > 0 && text[next - 1] === "\r" ? next - 1 : next;
}
const parse = (text: string): any => parseDocument(text, { uniqueKeys: true });

// Whether a string reads back as itself when written plain, at a mapping value or as an item of a flow sequence.
function plainReads(value: string, flow: boolean) {
  if (value === "" || /[\r\n]/.test(value) || value !== value.trim()) return false;
  const document = parse(flow ? `k: [${value}]\n` : `k: ${value}\n`);
  if (document.errors.length || !isMap(document.contents) || document.contents.items.length !== 1) return false;
  let node = document.contents.items[0].value;
  if (flow) {
    if (!isSeq(node) || node.items.length !== 1) return false;
    node = node.items[0];
  }
  return isScalar(node) && node.type === "PLAIN" && node.value === value && !node.comment && !node.tag && !node.anchor;
}

const scalar = (value: string, flow: boolean, safe: boolean) => !safe && plainReads(value, flow) ? value : JSON.stringify(value);

type Rendered = { inline: string | null; lines: string[] };

// A value as the text that follows its key on the key's line, or null for a block mapping, and the lines below it, indented relative to the key's children.
function render(value: EditValue, safe: boolean): Rendered {
  if (value === null) return { inline: "null", lines: [] };
  if (typeof value === "string") {
    if (!safe && value.includes("\n") && !value.endsWith("\n") && !value.includes("\r")) {
      const lines = value.split("\n");
      const indicator = /^\s/.test(lines[0]) ? String(UNIT) : "";
      return { inline: `|${indicator}-`, lines };
    }
    return { inline: scalar(value, false, safe), lines: [] };
  }
  if (Array.isArray(value) && value.some((item) => typeof item !== "string")) {
    // A list of mappings is a block sequence, each mapping's first key on its item's line and the rest below it.
    const lines: string[] = [];
    for (const item of value as { readonly [key: string]: EditValue }[]) {
      const nested = render(item, safe);
      if (nested.inline !== null) { lines.push(`- ${nested.inline}`); continue; }
      nested.lines.forEach((line, index) => lines.push(index === 0 ? `- ${line}` : line === "" ? "" : `${" ".repeat(UNIT)}${line}`));
    }
    return { inline: null, lines };
  }
  if (Array.isArray(value)) return { inline: `[${value.map((item) => scalar(item as string, true, safe)).join(", ")}]`, lines: [] };
  const entries = Object.entries(value as Record<string, EditValue>);
  if (!entries.length) return { inline: "{}", lines: [] };
  const lines: string[] = [];
  for (const [key, item] of entries) {
    const nested = render(item, safe);
    lines.push(nested.inline === null ? `${scalar(key, false, false)}:` : `${scalar(key, false, false)}: ${nested.inline}`);
    lines.push(...nested.lines.map((line) => line === "" ? "" : `${" ".repeat(UNIT)}${line}`));
  }
  return { inline: null, lines };
}

// The offset where a node's own content ends: its last item's content for a block collection, else the end of its value.
function contentEnd(node: any): number {
  if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length) {
    const last = node.items.at(-1);
    if (isPair(last)) return last.value && last.value.range ? contentEnd(last.value) : last.key.range[1];
    return contentEnd(last);
  }
  return node.range[1];
}

// The first node in a value's subtree that carries an anchor, which a replacement would take away from the aliases that name it.
function anchored(node: any): any {
  if (!node || typeof node !== "object") return null;
  if (node.anchor) return node;
  if (isPair(node)) return anchored(node.key) ?? anchored(node.value);
  if (isMap(node) || isSeq(node)) for (const item of node.items) { const found = anchored(item); if (found) return found; }
  return null;
}

// A flow collection of plain items without comments, anchors, aliases, or tags, which a new value replaces whole.
function simpleFlow(node: any, text: string) {
  if (!(isMap(node) || isSeq(node)) || !node.flow) return false;
  const source = text.slice(node.range[0], node.range[1]);
  if (/[#\n]/.test(source)) return false;
  const plain = (item: any) => isScalar(item) && !item.anchor && !item.tag;
  return node.items.every((item: any) => isPair(item) ? plain(item.key) && (item.value === null || plain(item.value)) : plain(item));
}

const indented = (lines: string[], column: number, eol: string) => lines.map((line) => `${eol}${line === "" ? "" : `${" ".repeat(column)}${line}`}`).join("");

// The value for the keys of path below the one that exists, as the mapping that holds them.
const nestedValue = (path: readonly string[], value: EditValue): EditValue => path.reduceRight<EditValue>((inner, key) => ({ [key]: inner }), value);

/**
 * Write value at the key path of a YAML configuration's text and answer the new text, changing only the bytes of that value:
 * an existing value's source range is replaced, a missing key is added as the last entry of its parent mapping at that mapping's indentation,
 * missing parent mappings are created at the end of the document, and a final line break is kept or added. A null value for a key the file lacks changes nothing.
 * A value, or a mapping that would receive a new key, written in flow style, carrying an anchor or alias, or holding a tag throws YamlEditError config_edit_unsupported with the key and its line.
 * safe writes every string double-quoted and every text on one line, for a value whose preferred form does not read back.
 */
export function editYamlValue(text: string, path: readonly string[], value: EditValue, { key = path.join("."), safe = false }: { key?: string; safe?: boolean } = {}): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const document = parse(text);
  if (document.errors.length) throw new YamlEditError(key, null, "the file is not valid YAML");
  const refuse = (node: any, reason: string): never => { throw new YamlEditError(key, node?.range ? lineOf(text, node.range[0]) : null, reason); };
  let map: any = document.contents;
  for (let depth = 0; depth < path.length; depth += 1) {
    if (!isMap(map)) refuse(map, "the mapping that holds it is not a block mapping");
    if (map.flow) refuse(map, "the mapping that holds it is written in flow style");
    if (map.anchor || map.tag) refuse(map, "the mapping that holds it carries an anchor or a tag");
    const pair = map.items.find((item: any) => isScalar(item.key) && item.key.value === path[depth]);
    if (!pair) {
      if (value === null) return text;
      return append(text, map, depth === 0 && map === document.contents, path[depth], nestedValue(path.slice(depth + 1), value), eol, safe);
    }
    const node = pair.value;
    if (isAlias(node)) refuse(node, "its value is an alias");
    const last = depth === path.length - 1;
    if (!last && isMap(node)) { map = node; continue; }
    if (!last && !(node === null || (isScalar(node) && node.value === null))) refuse(node, "a value that is not a mapping holds it");
    if (node && (node.anchor || node.tag)) refuse(node, "its value carries an anchor or a tag");
    if (node && (isMap(node) || isSeq(node)) && node.flow && !simpleFlow(node, text)) refuse(node, "its value is written in flow style");
    const lost = anchored(node);
    if (lost) refuse(lost, "its value holds an anchor that an alias may name");
    if (last && value === null && (node === null || (isScalar(node) && node.value === null))) return text;
    return replace(text, pair, last ? value : nestedValue(path.slice(depth + 1), value), eol, safe);
  }
  return text;
}

// Replace the value of an existing pair, keeping the key, the spacing after it, and any comment on the key's line.
function replace(text: string, pair: any, value: EditValue, eol: string, safe: boolean) {
  const rendered = render(value, safe);
  const colon = text.indexOf(":", pair.key.range[1]);
  const keyColumn = columnOf(text, pair.key.range[0]);
  const node = pair.value;
  const keyLineEnd = lineEnd(text, colon);
  let inlineStart = colon + 1;
  let inlineEnd = colon + 1;
  let prefix = " ";
  let rest: [number, number] | null = null;
  let childColumn = keyColumn + UNIT;
  const empty = node === null || (isScalar(node) && node.value === null && node.range[0] === node.range[1]);
  if (!empty && node.range[0] > keyLineEnd) {
    // A block collection starts on a later line: the lines from its first line to the end of its last value are replaced, and comment lines above it stay.
    let start = lineStart(text, node.range[0]) - 1;
    if (start > 0 && text[start - 1] === "\r") start -= 1;
    rest = [start, lineEnd(text, contentEnd(node))];
    childColumn = columnOf(text, node.range[0]);
  } else if (!empty && isScalar(node) && (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED")) {
    // A block scalar keeps any comment on its header line; its indicator and its content lines are replaced.
    const header = /^[|>][0-9+-]*/.exec(text.slice(node.range[0]))![0];
    inlineStart = node.range[0];
    inlineEnd = node.range[0] + header.length;
    prefix = "";
    let end = node.range[1];
    while (end > inlineEnd && /[\r\n]/.test(text[end - 1])) end -= 1;
    rest = [lineEnd(text, node.range[0]), Math.max(end, lineEnd(text, node.range[0]))];
  } else if (!empty) {
    inlineStart = node.range[0];
    inlineEnd = node.range[1];
    prefix = "";
  }
  if (rendered.inline === null && prefix === "") {
    // A block mapping follows the colon directly, so the old value's spacing goes with it.
    inlineStart = colon + 1;
  }
  const inline = rendered.inline === null ? "" : `${prefix}${rendered.inline}`;
  const block = indented(rendered.lines, childColumn, eol);
  if (rest) return `${text.slice(0, inlineStart)}${inline}${text.slice(inlineEnd, rest[0])}${block}${text.slice(rest[1])}`;
  const anchor = Math.max(lineEnd(text, inlineEnd), inlineEnd);
  return `${text.slice(0, inlineStart)}${inline}${text.slice(inlineEnd, anchor)}${block}${text.slice(anchor)}`;
}

// Add a key as the last entry of a mapping: after the last value of a nested mapping, or at the end of the document for the top-level mapping.
function append(text: string, map: any, top: boolean, key: string, value: EditValue, eol: string, safe: boolean) {
  const rendered = render(value, safe);
  const column = top ? 0 : columnOf(text, map.items[0].key.range[0]);
  const head = `${" ".repeat(column)}${scalar(key, false, false)}:${rendered.inline === null ? "" : ` ${rendered.inline}`}`;
  const lines = `${head}${indented(rendered.lines, column + UNIT, eol)}`;
  if (top || !map.items.length) {
    const ended = text === "" || /\n$/.test(text) ? text : `${text}${eol}`;
    return `${ended}${lines}${eol}`;
  }
  const anchor = lineEnd(text, contentEnd(map));
  const edited = `${text.slice(0, anchor)}${eol}${lines}${text.slice(anchor)}`;
  return /\n$/.test(edited) ? edited : `${edited}${eol}`;
}
