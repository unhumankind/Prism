// Generated from src/server/codex-config-toml.mts by scripts/native-build/compile.mjs.
class TomlUnreadable extends Error {
}
const BARE = /[A-Za-z0-9_-]/;
const ESCAPES = { b: "\b", t: "	", n: "\n", f: "\f", r: "\r", e: "\x1B", '"': '"', "\\": "\\" };
class Scanner {
  constructor(text) {
    this.text = text;
  }
  index = 0;
  fail(what) {
    const line = this.text.slice(0, this.index).split("\n").length;
    throw new TomlUnreadable(`line ${line}: ${what}`);
  }
  peek(offset = 0) {
    return this.text[this.index + offset];
  }
  at(literal) {
    return this.text.startsWith(literal, this.index);
  }
  spaces() {
    while (this.peek() === " " || this.peek() === "	") this.index++;
  }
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
    for (; ; ) {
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
    for (; ; ) {
      const char = this.peek();
      if (char === void 0 || char === "\n") this.fail("an unterminated string");
      this.index++;
      if (char === '"') return value;
      if (char !== "\\") {
        value += char;
        continue;
      }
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
  multiline(quote) {
    this.index += 3;
    for (; ; ) {
      if (this.index >= this.text.length) this.fail("an unterminated multi-line string");
      if (quote === '"' && this.peek() === "\\") {
        this.index += 2;
        continue;
      }
      if (this.at(quote.repeat(3))) {
        this.index += 3;
        for (let extra = 0; extra < 2 && this.peek() === quote; extra++) this.index++;
        return;
      }
      this.index++;
    }
  }
  /** A key path: bare, quoted, or literal segments joined by dots. */
  key() {
    const segments = [];
    for (; ; ) {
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
  value(table) {
    const char = this.peek();
    if (this.at('"""') || this.at("'''")) this.multiline(char);
    else if (char === '"') this.basicString();
    else if (char === "'") this.literalString();
    else if (char === "[") {
      this.index++;
      for (; ; ) {
        this.blank();
        if (this.peek() === "]") break;
        this.value(table);
        this.blank();
        if (this.peek() === ",") {
          this.index++;
          continue;
        }
        if (this.peek() === "]") break;
        this.fail("an unreadable array");
      }
      this.index++;
    } else if (char === "{") {
      this.index++;
      const pairs = [];
      for (; ; ) {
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
        if (this.peek() === ",") {
          this.index++;
          continue;
        }
        if (this.peek() === "}") break;
        this.fail("an unreadable inline table");
      }
      this.index++;
      return pairs;
    } else {
      const start = this.index;
      while (this.index < this.text.length && !/[\s,\]}#]/.test(this.peek())) this.index++;
      if (start === this.index) this.fail("a missing value");
      if (/^\d{4}-\d{2}-\d{2}$/.test(this.text.slice(start, this.index)) && this.peek() === " " && /^\d{2}:/.test(this.text.slice(this.index + 1, this.index + 4))) {
        this.index++;
        while (this.index < this.text.length && !/[\s,\]}#]/.test(this.peek())) this.index++;
      }
    }
    return null;
  }
}
function scanToml(text) {
  const scanner = new Scanner(text);
  const tables = [];
  const pairs = [];
  let table = [];
  for (; ; ) {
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
const same = (a, b) => a.length === b.length && a.every((segment, index) => segment === b[index]);
const startsWith = (whole, prefix) => whole.length >= prefix.length && prefix.every((segment, index) => segment === whole[index]);
class PluginFormUnsupported extends Error {
}
function withPluginEnabled(text, id, enabled) {
  let scanned;
  try {
    scanned = scanToml(text);
  } catch (error) {
    throw new PluginFormUnsupported(`config.toml cannot be read as TOML (${error.message})`);
  }
  const plugin = ["plugins", id];
  const setting = String(enabled);
  const full = (pair) => [...pair.table, ...pair.key];
  const replace = (start, end, value) => `${text.slice(0, start)}${value}${text.slice(end)}`;
  const headers = scanned.tables.filter((table) => same(table.path, plugin));
  const pluginPairs = scanned.pairs.filter((pair) => startsWith(full(pair), plugin) || startsWith(plugin, full(pair)));
  if (headers.some((table) => table.array)) throw new PluginFormUnsupported(`config.toml defines plugins."${id}" as an array of tables`);
  if (headers.length > 1) throw new PluginFormUnsupported(`config.toml defines the table plugins."${id}" more than once`);
  const settings = pluginPairs.filter((pair) => same(full(pair), [...plugin, "enabled"]));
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
export {
  PluginFormUnsupported,
  TomlUnreadable,
  scanToml,
  withPluginEnabled
};
