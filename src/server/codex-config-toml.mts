// A small reader of the structure of a TOML file, enough for the channel switch to find where Codex's config.toml defines one plugin's
// `enabled` setting, in whatever form the person wrote it, and to change that one value in place. It reads tables, array tables, keys,
// dotted keys, and the extent of every value, strings and multi-line strings, arrays, and inline tables included, but not what scalar
// values mean. Text it cannot read is refused, so the switch never rewrites a file it has not understood.

export class TomlUnreadable extends Error {}

/** A key and value: the table it sits in, its own key path, and where its value starts and ends; an inline table also lists its own pairs. */
export interface TomlPair { table: string[]; key: string[]; lineStart: number; valueStart: number; valueEnd: number; lineEnd: number; inline: TomlPair[] | null }
/** A table header: its key path, whether it is an array table, and the end of its line. */
export interface TomlTable { path: string[]; array: boolean; start: number; lineEnd: number }

const BARE = /[A-Za-z0-9_-]/;
const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\u001b", '"': '"', "\\": "\\" };

class Scanner {
  index = 0;
  constructor(readonly text: string) {}

  fail(what: string): never {
    const line = this.text.slice(0, this.index).split("\n").length;
    throw new TomlUnreadable(`line ${line}: ${what}`);
  }
  peek(offset = 0) { return this.text[this.index + offset]; }
  at(literal: string) { return this.text.startsWith(literal, this.index); }
  spaces() { while (this.peek() === " " || this.peek() === "\t") this.index++; }
  comment() {
    if (this.peek() !== "#") return;
    while (this.index < this.text.length && this.peek() !== "\n") this.index++;
  }
  /** The end of a line: spaces, an optional comment, and a newline or the end of the text. */
  endOfLine() {
    this.spaces();
    this.comment();
    if (this.at("\r\n")) this.index += 2;
    else if (this.peek() === "\n") this.index++;
    else if (this.index < this.text.length) this.fail(`unexpected ${JSON.stringify(this.peek())}`);
    return this.index;
  }
  /** Spaces, newlines, and comments, as an array or inline table allows between its items. */
  blank() {
    for (;;) {
      this.spaces();
      if (this.peek() === "#") this.comment();
      else if (this.at("\r\n")) this.index += 2;
      else if (this.peek() === "\n") this.index++;
      else return;
    }
  }

  basicString() {
    this.index++;
    let value = "";
    for (;;) {
      const char = this.peek();
      if (char === undefined || char === "\n") this.fail("an unterminated string");
      this.index++;
      if (char === '"') return value;
      if (char !== "\\") { value += char; continue; }
      const escape = this.peek();
      this.index++;
      if (escape in ESCAPES) value += ESCAPES[escape];
      else if (escape === "u" || escape === "U") {
        const digits = this.text.slice(this.index, this.index + (escape === "u" ? 4 : 8));
        if (!/^[0-9A-Fa-f]+$/.test(digits) || digits.length !== (escape === "u" ? 4 : 8)) this.fail("an unreadable unicode escape");
        value += String.fromCodePoint(parseInt(digits, 16));
        this.index += digits.length;
      } else this.fail(`an unknown escape \\${escape}`);
    }
  }
  literalString() {
    const end = this.text.indexOf("'", this.index + 1);
    const value = end < 0 ? null : this.text.slice(this.index + 1, end);
    if (value === null || value.includes("\n")) this.fail("an unterminated literal string");
    this.index = end + 1;
    return value;
  }
  multiline(quote: string) {
    this.index += 3;
    for (;;) {
      if (this.index >= this.text.length) this.fail("an unterminated multi-line string");
      if (quote === '"' && this.peek() === "\\") { this.index += 2; continue; }
      if (this.at(quote.repeat(3))) {
        this.index += 3;
        // Up to two more quotes belong to the string's content.
        for (let extra = 0; extra < 2 && this.peek() === quote; extra++) this.index++;
        return;
      }
      this.index++;
    }
  }

  /** A key path: bare, quoted, or literal segments joined by dots. */
  key() {
    const segments: string[] = [];
    for (;;) {
      this.spaces();
      const char = this.peek();
      if (char === '"') {
        if (this.at('"""')) this.fail("a multi-line string as a key");
        segments.push(this.basicString());
      } else if (char === "'") {
        if (this.at("'''")) this.fail("a multi-line string as a key");
        segments.push(this.literalString());
      } else {
        const start = this.index;
        while (this.index < this.text.length && BARE.test(this.peek())) this.index++;
        if (start === this.index) this.fail("a missing key");
        segments.push(this.text.slice(start, this.index));
      }
      this.spaces();
      if (this.peek() !== ".") return segments;
      this.index++;
    }
  }

  /** Moves past one value and answers the pairs of an inline table, or null for any other value. */
  value(table: string[]): TomlPair[] | null {
    const char = this.peek();
    if (this.at('"""') || this.at("'''")) this.multiline(char);
    else if (char === '"') this.basicString();
    else if (char === "'") this.literalString();
    else if (char === "[") {
      this.index++;
      for (;;) {
        this.blank();
        if (this.peek() === "]") break;
        this.value(table);
        this.blank();
        if (this.peek() === ",") { this.index++; continue; }
        if (this.peek() === "]") break;
        this.fail("an unreadable array");
      }
      this.index++;
    } else if (char === "{") {
      this.index++;
      const pairs: TomlPair[] = [];
      for (;;) {
        this.blank();
        if (this.peek() === "}") break;
        const lineStart = this.index;
        const key = this.key();
        if (this.peek() !== "=") this.fail("a key without =");
        this.index++;
        this.spaces();
        const valueStart = this.index;
        const inline = this.value([...table, ...key]);
        pairs.push({ table, key, lineStart, valueStart, valueEnd: this.index, lineEnd: this.index, inline });
        this.blank();
        if (this.peek() === ",") { this.index++; continue; }
        if (this.peek() === "}") break;
        this.fail("an unreadable inline table");
      }
      this.index++;
      return pairs;
    } else {
      const start = this.index;
      while (this.index < this.text.length && !/[\s,\]}#]/.test(this.peek())) this.index++;
      if (start === this.index) this.fail("a missing value");
      // A date and a time may be written with a space between them.
      if (/^\d{4}-\d{2}-\d{2}$/.test(this.text.slice(start, this.index)) && this.peek() === " " && /^\d{2}:/.test(this.text.slice(this.index + 1, this.index + 4))) {
        this.index++;
        while (this.index < this.text.length && !/[\s,\]}#]/.test(this.peek())) this.index++;
      }
    }
    return null;
  }
}

/** The tables and pairs of a TOML text in order, or a TomlUnreadable naming the first line it cannot read. */
export function scanToml(text: string) {
  const scanner = new Scanner(text);
  const tables: TomlTable[] = [];
  const pairs: TomlPair[] = [];
  let table: string[] = [];
  for (;;) {
    scanner.blank();
    if (scanner.index >= text.length) break;
    const start = scanner.index;
    if (scanner.peek() === "[") {
      const array = scanner.at("[[");
      scanner.index += array ? 2 : 1;
      const path = scanner.key();
      if (!scanner.at(array ? "]]" : "]")) scanner.fail("an unclosed table header");
      scanner.index += array ? 2 : 1;
      table = path;
      tables.push({ path, array, start, lineEnd: scanner.endOfLine() });
      continue;
    }
    const key = scanner.key();
    if (scanner.peek() !== "=") scanner.fail("a key without =");
    scanner.index++;
    scanner.spaces();
    const valueStart = scanner.index;
    const inline = scanner.value([...table, ...key]);
    const valueEnd = scanner.index;
    pairs.push({ table, key, lineStart: start, valueStart, valueEnd, lineEnd: scanner.endOfLine(), inline });
  }
  return { tables, pairs };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((segment, index) => segment === b[index]);
const startsWith = (whole: string[], prefix: string[]) => whole.length >= prefix.length && prefix.every((segment, index) => segment === whole[index]);

/** Why the plugin's setting cannot be changed in place; the file is then left as it was. */
export class PluginFormUnsupported extends Error {}

/**
 * Sets `enabled` of the plugin `plugins."<id>"` in a config.toml text, where the file defines it: the value of an `enabled` key under the
 * plugin's table header, of a dotted `enabled` key, or of `enabled` in an inline table; else it adds the line under the table's header,
 * the key to its inline table, or the table at the end of the file. Every other byte stays as it was. A file it cannot read, or a form it
 * cannot edit in place, throws PluginFormUnsupported with the reason.
 */
export function withPluginEnabled(text: string, id: string, enabled: boolean) {
  let scanned;
  try {
    scanned = scanToml(text);
  } catch (error) {
    throw new PluginFormUnsupported(`config.toml cannot be read as TOML (${error.message})`);
  }
  const plugin = ["plugins", id];
  const setting = String(enabled);
  const full = (pair: TomlPair) => [...pair.table, ...pair.key];
  const replace = (start: number, end: number, value: string) => `${text.slice(0, start)}${value}${text.slice(end)}`;
  const headers = scanned.tables.filter((table) => same(table.path, plugin));
  const pluginPairs = scanned.pairs.filter((pair) => startsWith(full(pair), plugin) || startsWith(plugin, full(pair)));
  if (headers.some((table) => table.array)) throw new PluginFormUnsupported(`config.toml defines plugins."${id}" as an array of tables`);
  if (headers.length > 1) throw new PluginFormUnsupported(`config.toml defines the table plugins."${id}" more than once`);
  const settings = pluginPairs.filter((pair) => same(full(pair), [...plugin, "enabled"]));
  // A pair whose path is the plugin's or above it holds the plugin inside an inline table.
  const holders = pluginPairs.filter((pair) => full(pair).length <= plugin.length);
  if (settings.length + holders.length > 1) throw new PluginFormUnsupported(`config.toml sets plugins."${id}" more than once`);
  if (settings.length === 1) return replace(settings[0].valueStart, settings[0].valueEnd, setting);
  if (holders.length === 1) {
    const holder = holders[0];
    if (!same(full(holder), plugin)) throw new PluginFormUnsupported(`config.toml writes plugins."${id}" inside the inline table ${full(holder).join(".")}, which Prism does not edit`);
    if (!holder.inline) throw new PluginFormUnsupported(`config.toml sets plugins."${id}" to a value that is not a table`);
    const found = holder.inline.filter((pair) => same(pair.key, ["enabled"]));
    if (found.length === 1) return replace(found[0].valueStart, found[0].valueEnd, setting);
    if (found.length > 1 || holder.inline.some((pair) => pair.key[0] === "enabled")) throw new PluginFormUnsupported(`config.toml's inline table of plugins."${id}" has an enabled that Prism does not edit`);
    const open = holder.valueStart + 1;
    const inner = text.slice(open, holder.valueEnd - 1);
    return inner.trim() === "" ? replace(holder.valueStart, holder.valueEnd, `{ enabled = ${setting} }`) : replace(open, open, ` enabled = ${setting},`);
  }
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  if (headers.length === 1) {
    // Dotted keys under the header that set enabled.x would be a table, not this setting.
    if (pluginPairs.some((pair) => pair.key[0] === "enabled" && same(pair.table, plugin))) throw new PluginFormUnsupported(`config.toml's table plugins."${id}" has an enabled that Prism does not edit`);
    const at = headers[0].lineEnd;
    const before = text.slice(0, at);
    const lead = /\r?\n$/.test(before) ? "" : newline;
    return `${before}${lead}enabled = ${setting}${lead ? "" : newline}${text.slice(at)}`;
  }
  if (pluginPairs.length) throw new PluginFormUnsupported(`config.toml defines plugins."${id}" through dotted keys without enabled, which Prism does not edit`);
  const body = text.length === 0 || /\r?\n$/.test(text) ? text : `${text}${newline}`;
  return `${body}${body.length ? newline : ""}[plugins."${id}"]${newline}enabled = ${setting}${newline}`;
}
