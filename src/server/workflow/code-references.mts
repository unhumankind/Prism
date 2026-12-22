import path from "node:path";

// Where an import that a code file makes leads in its repository, from the specifier as the code graph names it, the module specifier as written.
// Only JavaScript, TypeScript, Go, Rust, and Python imports are resolved; an import of any other language, of a library, or of the platform resolves to nothing.

/** What a commit holds that imports resolve against: every file path, and the names that its manifests give, each with its manifest's path and folder. */
export interface CodeRepository {
  files: Set<string>;
  packages: { file: string; name: string }[];
  modules: { file: string; folder: string; module: string }[];
  crates: { file: string; name: string }[];
  /** The folders a Python import is read from: the repository root, then each folder holding pyproject.toml, setup.py, or setup.cfg, each followed by its src folder. */
  pythonRoots: string[];
}

const JAVASCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const PYTHON_PROJECTS = new Set(["pyproject.toml", "setup.py", "setup.cfg"]);

/** The language whose import rules read a file, or null when no rule reads it. */
export function importLanguage(file: string): "javascript" | "go" | "rust" | "python" | null {
  if (JAVASCRIPT.test(file)) return "javascript";
  if (file.endsWith(".go")) return "go";
  if (file.endsWith(".rs")) return "rust";
  if (file.endsWith(".py")) return "python";
  return null;
}

/** The folders a Python import is read from, given every file path of a commit. */
export function pythonRoots(files: Iterable<string>) {
  const projects = [...new Set([...files].filter((file) => PYTHON_PROJECTS.has(path.posix.basename(file))).map((file) => folderOf(file)))]
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return [...new Set(["", ...projects.flatMap((folder) => [folder, joined(folder, "src")])])];
}

const folderOf = (file: string) => (path.posix.dirname(file) === "." ? "" : path.posix.dirname(file));
const joined = (folder: string, rest: string) => (folder === "" ? rest : rest === "" ? folder : `${folder}/${rest}`);

// A path joined to a folder, or null when it leaves the repository or names its root.
function within(folder: string, relative: string) {
  const value = path.posix.normalize(joined(folder, relative)).replace(/\/+$/, "");
  return value === "." || value === "" || value === ".." || value.startsWith("../") || value.startsWith("/") ? null : value;
}

/**
 * The repository path that an import of `file` naming `specifier` resolves to, whose owner is the component it reaches, or null when it resolves to nothing:
 * a JavaScript or TypeScript `./` or `../` specifier joins the importing file's folder, and one equal to a package.json name, or starting with it and `/`, reaches that package.json;
 * a Go specifier equal to a go.mod module path, or starting with it and `/`, reaches that go.mod's folder joined with the rest, the longest module path winning;
 * a Rust specifier whose first `::` segment equals a Cargo.toml package name with `-` read as `_` reaches that Cargo.toml;
 * a Python specifier of leading dots climbs one folder for each dot after the first from the importing file's folder, with the dotted rest as folders,
 * and any other reaches the longest dotted prefix that names a `.py` file, or a folder holding `__init__.py`, under one of the repository's Python roots.
 */
export function resolveImport(file: string, specifier: string, repository: CodeRepository): string | null {
  if (typeof specifier !== "string" || specifier === "") return null;
  const folder = folderOf(file);
  switch (importLanguage(file)) {
    case "javascript": {
      if (specifier.startsWith("./") || specifier.startsWith("../")) return within(folder, specifier);
      const found = repository.packages.filter((item) => specifier === item.name || specifier.startsWith(`${item.name}/`))
        .sort((left, right) => right.name.length - left.name.length)[0];
      return found ? found.file : null;
    }
    case "go": {
      const found = repository.modules.filter((item) => specifier === item.module || specifier.startsWith(`${item.module}/`))
        .sort((left, right) => right.module.length - left.module.length)[0];
      if (!found) return null;
      const rest = specifier.slice(found.module.length).replace(/^\//, "");
      return rest === "" ? found.file : within(found.folder, rest);
    }
    case "rust": {
      const first = specifier.split("::")[0].trim();
      const found = repository.crates.find((item) => item.name.replaceAll("-", "_") === first);
      return found ? found.file : null;
    }
    case "python": {
      const dots = /^\.+/.exec(specifier)?.[0].length ?? 0;
      const rest = specifier.slice(dots).split(".").filter(Boolean);
      if (dots) {
        let base: string | null = folder;
        for (let climb = 1; climb < dots; climb += 1) {
          if (base === "") { base = null; break; }
          base = folderOf(base);
        }
        return base === null ? null : within(base, rest.join("/"));
      }
      for (let length = rest.length; length > 0; length -= 1) {
        const relative = rest.slice(0, length).join("/");
        for (const root of repository.pythonRoots) {
          const candidate = joined(root, relative);
          if (repository.files.has(`${candidate}.py`)) return `${candidate}.py`;
          if (repository.files.has(`${candidate}/__init__.py`)) return `${candidate}/__init__.py`;
        }
      }
      return null;
    }
    default:
      return null;
  }
}
