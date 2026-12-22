import { readFileSync } from "node:fs";
import path from "node:path";
import { stagedRuntime } from "./staged-runtime.mjs";

// A staged native runtime whose structure also holds one import unit per import a code file makes, named by the module specifier as written,
// as the pinned code graph names them: `../b/lib` and `@acme/shared` in TypeScript, `example.com/mono/lib/b` in Go, `..pkg` and `acme.shared`
// in Python, and the first segment of a Rust `use`, such as `shared_core`.
// failing(file) makes every build that holds the file fail before it reports structure, as a build that reaches a native limit does.
// A test file sets PLUGIN_DATA and PRISM_NATIVE_ASSET_MANIFEST before it uses these helpers, because Prism modules read their data folder when they load.

const JS = /\.(m|c)?(j|t)sx?$/i;
function specifiers(file, content) {
  const found = [];
  const add = (pattern) => { for (const match of content.matchAll(pattern)) found.push(match.slice(1).find((value) => value !== undefined)); };
  if (JS.test(file)) {
    add(/\bimport\s[^"'`;]*?\bfrom\s*["']([^"']+)["']/g);
    add(/\bexport\s[^"'`;]*?\bfrom\s*["']([^"']+)["']/g);
    add(/\bimport\s*["']([^"']+)["']/g);
    add(/\brequire\(\s*["']([^"']+)["']\s*\)/g);
  } else if (file.endsWith(".go")) {
    for (const block of content.matchAll(/\bimport\s*\(([^)]*)\)/g)) for (const match of block[1].matchAll(/"([^"]+)"/g)) found.push(match[1]);
    add(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g);
  } else if (file.endsWith(".py")) {
    add(/^\s*from\s+(\S+)\s+import\b/gm);
    add(/^\s*import\s+([\w.]+)/gm);
  } else if (file.endsWith(".rs")) {
    add(/^\s*(?:pub\s+)?use\s+(\w+)/gm);
  }
  return found;
}

function withImports(mirror, index) {
  const units = [...index.units];
  for (const unit of index.units.filter((item) => item.kind === "file")) {
    const content = readFileSync(path.join(mirror, unit.file), "utf8");
    for (const [position, name] of specifiers(unit.file, content).entries()) {
      units.push({ id: `import:${unit.file}#${position}`, file: unit.file, kind: "import", name, qualifiedName: name, selector: name, domain: "code",
        range: { startLine: 1, endLine: 1 }, sourceHash: unit.sourceHash, rangeComplete: true });
    }
  }
  return { ...index, units, counts: { ...index.counts, units: units.length } };
}

export async function importRuntime(storage) {
  const { runtime, control } = await stagedRuntime(storage);
  const staged = runtime.helper();
  const failures = new Set();
  runtime.helper = () => ({
    async request(method, args, progress = () => {}) {
      if (method !== "build") return staged.request(method, args, progress);
      if (args.files.some((file) => failures.has(file.file))) throw Object.assign(new Error("The native helper reached its file limit."), { code: "resource_limit" });
      const forward = (value) => progress(value?.phase === "structure" && value.index ? { ...value, index: withImports(args.mirror, value.index) } : value);
      const index = await staged.request(method, args, forward);
      return withImports(args.mirror, index);
    },
    stop: () => staged.stop()
  });
  return { runtime, control, failing: (file) => failures.add(file), recover: (file) => failures.delete(file) };
}
