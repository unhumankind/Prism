import path from "node:path";
import { COMPONENT_NAME, componentPath, type Component, type ComponentDeclaration } from "./components.mjs";
import { SLUG_PATTERN } from "./initiative-graph.mjs";

// The component changes that a scope's slice.md states in its ## Component changes section: a component that a planned slice adds, removes, or renames.
// Design states each one, so the gate shows it with its reason, acceptance reads the components as the changes leave them,
// and the slice that makes the change writes it into the configuration when it starts.

/** One stated change: component is the added, removed, or new name, folder its folder, from the old name of a rename or null, and slice the planned slice that makes it. */
export type ComponentChange = { change: "add" | "remove" | "rename"; component: string; folder: string | null; from: string | null; slice: string; reason: string };

/** A planned slice's Changes as the design gate reads them: its slug and each change's action and path. */
export type PlannedSlice = { slug: string; changes: { action: string; path: string }[] };

/** A manifest that a planned slice adds or removes and no component change accounts for. */
export type MissingChange = { slice: string; path: string; change: "add" | "remove" };

export class ComponentChangeError extends Error {
  declare code: string;
  declare line: string | null;
  constructor(message: string, line: string | null) {
    super(message);
    this.name = "ComponentChangeError";
    this.code = "component_changes_invalid";
    this.line = line;
  }
}

const MANIFESTS = new Set(["package.json", "Cargo.toml", "go.mod"]);
const NAME = "`([^`]+)`";
const FORMS: [ComponentChange["change"], RegExp][] = [
  ["add", new RegExp(`^-\\s+add\\s+${NAME}\\s+${NAME}\\s+for\\s+${NAME}\\s*:\\s*(\\S.*)$`)],
  ["remove", new RegExp(`^-\\s+remove\\s+${NAME}\\s+for\\s+${NAME}\\s*:\\s*(\\S.*)$`)],
  ["rename", new RegExp(`^-\\s+rename\\s+${NAME}\\s+to\\s+${NAME}\\s+for\\s+${NAME}\\s*:\\s*(\\S.*)$`)]
];
const FORM_TEXT = "- add `<name>` `<folder>` for `<slice>`: <reason>, - remove `<name>` for `<slice>`: <reason>, or - rename `<old>` to `<new>` for `<slice>`: <reason>";

// The body lines of a Markdown section, outside fences, up to the next heading of level one or two.
function sectionLines(text: string, heading: string) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (start < 0) return null;
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    body.push(line);
  }
  return body;
}

/**
 * The component changes of a slice.md's ## Component changes section, one item per change, in the order written: [] when it has no such section.
 * A line of another form, a name that breaks the component name rule, a folder that breaks the folder rule, or a slice that is not a slug throws ComponentChangeError naming the line.
 */
export function parseComponentChanges(text: string): (ComponentChange & { line: string })[] {
  const lines = sectionLines(text ?? "", "Component changes");
  if (lines === null) return [];
  const changes: (ComponentChange & { line: string })[] = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.trim() === "") continue;
    const form = FORMS.map(([change, pattern]) => [change, pattern.exec(line)] as const).find(([, match]) => match !== null);
    if (!form) throw new ComponentChangeError(`The Component changes line ${JSON.stringify(line)} is not one of ${FORM_TEXT}.`, line);
    const [change, match] = form;
    const parts = match!.slice(1).map((item) => item.trim());
    const [names, folder, slice, reason] = change === "add" ? [[parts[0]], parts[1], parts[2], parts[3]] : change === "remove" ? [[parts[0]], null, parts[1], parts[2]] : [[parts[0], parts[1]], null, parts[2], parts[3]];
    const badName = names.find((name) => !COMPONENT_NAME.test(name));
    if (badName !== undefined) throw new ComponentChangeError(`The Component changes line ${JSON.stringify(line)} names ${JSON.stringify(badName)}, which is not lowercase letters, digits, hyphens, or underscores of at most 64 characters that start and end with a letter or digit.`, line);
    const normalized = folder === null ? null : componentPath(folder);
    if (folder !== null && normalized === null) throw new ComponentChangeError(`The Component changes line ${JSON.stringify(line)} names the folder ${JSON.stringify(folder)}, which is not a project-relative path.`, line);
    if (!SLUG_PATTERN.test(slice)) throw new ComponentChangeError(`The Component changes line ${JSON.stringify(line)} names ${JSON.stringify(slice)}, which is not a slice slug.`, line);
    changes.push({ change, component: names.at(-1)!, folder: normalized, from: change === "rename" ? names[0] : null, slice, reason, line });
  }
  return changes;
}

const manifestFolder = (file: string) => {
  const normalized = file.replace(/\/$/, "");
  if (!MANIFESTS.has(path.posix.basename(normalized))) return null;
  const folder = path.posix.dirname(normalized);
  return folder === "." ? "" : folder;
};

/**
 * The manifests that the planned slices add or remove and no change accounts for, in plan order: a package.json, Cargo.toml, or go.mod added in a folder
 * that is neither the root, a declared component's folder, nor an added component's folder, or removed at a declared component's folder that no remove or rename change names.
 */
export function missingComponentChanges(plan: { slices: PlannedSlice[]; changes: ComponentChange[] }, declaration: ComponentDeclaration): MissingChange[] {
  const added = new Set(plan.changes.filter((item) => item.change === "add").map((item) => item.folder));
  const named = new Set(plan.changes.filter((item) => item.change !== "add").map((item) => item.from ?? item.component));
  const missing: MissingChange[] = [];
  for (const slice of plan.slices) {
    for (const change of slice.changes) {
      const folder = manifestFolder(change.path);
      if (folder === null) continue;
      const owner = declaration.declared.find((component) => component.folder === folder);
      if (change.action === "add" && folder !== "" && !owner && !added.has(folder)) missing.push({ slice: slice.slug, path: change.path, change: "add" });
      if (change.action === "remove" && owner && !named.has(owner.name)) missing.push({ slice: slice.slug, path: change.path, change: "remove" });
    }
  }
  return missing;
}

type Item = { name: string; folder: string; testCommand: string | null };

/**
 * The components after the changes, in declaration order with added ones last: a rename keeps the folder and test command, and an added component has no test command.
 * A change already in effect, such as an added component declared at its folder, changes nothing; any other change that does not fit throws ComponentChangeError naming its line when it has one.
 */
export function changedItems<T extends Item>(items: T[], changes: (ComponentChange & { line?: string })[], rootName: string, make: (item: Item) => T): T[] {
  let next = [...items];
  for (const item of changes) {
    const refuse = (reason: string) => new ComponentChangeError(`The component change ${item.line ? JSON.stringify(item.line) : `${item.change} ${item.component}`} ${reason}`, item.line ?? null);
    const find = (name: string) => next.find((component) => component.name === name);
    if (item.change === "add") {
      const existing = find(item.component);
      if (existing && existing.folder === item.folder) continue;
      if (existing || item.component === rootName) throw refuse(`adds ${item.component}, which is already a component of this repository.`);
      const other = next.find((component) => component.folder === item.folder);
      if (other) throw refuse(`adds a component at ${item.folder}, the folder of ${other.name}.`);
      next.push(make({ name: item.component, folder: item.folder!, testCommand: null }));
    } else if (item.change === "remove") {
      next = next.filter((component) => component.name !== item.component);
    } else {
      const old = find(item.from!);
      if (!old && find(item.component)) continue;
      if (!old) throw refuse(`renames ${item.from}, which is not a declared component of this repository.`);
      if (find(item.component) || item.component === rootName) throw refuse(`renames ${item.from} to ${item.component}, which is already a component of this repository.`);
      next = next.map((component) => component === old ? make({ ...component, name: item.component }) : component);
    }
  }
  return next;
}

/** The declaration as the changes leave it, with each change's folder filled in: a removed or renamed component's from the declaration. */
export function applyComponentChanges(declaration: ComponentDeclaration, changes: (ComponentChange & { line?: string })[]) {
  const make = (item: Item): Component => ({ name: item.name, identity: `${declaration.repository}/${item.name}`, folder: item.folder, testCommand: item.testCommand });
  for (const item of changes) {
    if (item.change === "remove" && !declaration.declared.some((component) => component.name === item.component)) {
      throw new ComponentChangeError(`The component change ${item.line ? JSON.stringify(item.line) : `remove ${item.component}`} removes ${item.component}, which is not a declared component of this repository.`, item.line ?? null);
    }
  }
  const declared = changedItems(declaration.declared, changes, declaration.root.name, make);
  const recorded: ComponentChange[] = changes.map(({ change, component, folder, from, slice, reason }) => ({
    change, component, from, slice, reason,
    folder: folder ?? declaration.declared.find((item) => item.name === (from ?? component))?.folder ?? declared.find((item) => item.name === component)?.folder ?? null
  }));
  return { declaration: { ...declaration, declared, components: [declaration.root, ...declared] }, changes: recorded };
}

/** The changes a declaration does not hold, in order: each holds an added or renamed component at its folder, and no removed component or old name of a rename. */
export function undeclaredChanges(declaration: ComponentDeclaration, changes: ComponentChange[]) {
  const named = (name: string) => declaration.declared.find((component) => component.name === name);
  return changes.filter((item) => {
    if (item.change === "remove") return named(item.component) !== undefined;
    if (item.change === "rename" && named(item.from!)) return true;
    const component = named(item.component);
    return !component || (item.folder !== null && component.folder !== item.folder);
  });
}
