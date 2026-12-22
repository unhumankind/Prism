import { rm } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writeAtomically } from "./artifact-store.mjs";
import { readComponents } from "./components.mjs";
import { adoptPersonalSettings, PERSONAL_SETTINGS, recordedPersonalValue } from "./personal-settings.mjs";
import { restoreProjectRecord, writeProjectRecord, type ProjectRecord, type StoredValue } from "./project-settings-store.mjs";
import type { WorkflowConfig } from "./workflow-config.mjs";
import { parseYamlConfig } from "./yaml-config.mjs";
import { editYamlValue, type EditValue } from "./yaml-edit.mjs";

// The conversion of a Markdown configuration into .prism/workflow.yaml, the store's project-wide record, and the person's own settings.
// Every non-blank Markdown line either gives a setting its value or is kept verbatim in the file's notes, so no hand-written line is lost.

/** The parts of a setting's definition that a conversion reads. */
export interface ConversionDefinition {
  readonly key: string;
  readonly kept: "repository" | "project";
  readonly section: string;
  readonly line: string | null;
  readonly kind: "line" | "path" | "text" | "switch" | "choice" | "list" | "components" | "sharedPaths" | "runtimeDependencies";
  readonly default: string | null | readonly string[];
}
type ComponentAnswer = { name: string; folder: string; testCommand: string | null };
/** A setting's value and source as get_project_settings answers it for the Markdown configuration. */
type RuntimeAnswer = { component: string; dependsOn: string; file: string; evidence: string };
export interface ConversionAnswer { key: string; value: string | null | string[] | ComponentAnswer[] | RuntimeAnswer[]; source: "file" | "store" | "default" }
export interface ConversionNote { section: string | null; text: string }

/** What a convert writes: the file's keys and data, the store's changes, the personal settings it adopts, and the notes it keeps. */
export interface ConversionPlan {
  repository: string[];
  data: Record<string, any>;
  store: { key: string; value: StoredValue }[];
  personal: Record<string, string>;
  notes: ConversionNote[];
}

export class ConversionError extends Error {
  declare code: string;
  declare data: Record<string, unknown>;
  constructor(code: string, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.name = "ConversionError";
    this.code = code;
    this.data = data;
  }
}

// The order of the converted file's top-level keys: the code-bound settings in the table's order, the recorded personal values, the project-wide settings, and the notes.
const KEY_ORDER = ["repository", "store", "storeSync", "paths", "stack", "repositoryIntelligence", "verification", "components", "sharedPaths", "runtimeDependencies", "interaction", "project", "notes"];
const CONFLICT_SUFFIX = " (this repository's value before conversion)";
const ENTRY = /^\s*-\s+([^:]+):\s*(.*?)\s*$/;
const label = (value: string) => value.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
const isNone = (value: string) => value.trim() === "" || /^n\/a$/i.test(value.trim());
const unquote = (value: string) => value.replace(/^(['"])(.*)\1$/, "$2").trim();
// A System line that names a tracker kind exactly, with or without " issues", says no more than the kind, so only another text is kept in the notes too.
const exactKind = (value: string) => /^(github|gitlab|jira|linear|other)( issues)?$/i.test(value.trim());

interface MarkdownLine {
  text: string;
  /** The section the Markdown reader files the line under, or null outside any section and inside a fence. */
  section: string | null;
  /** The last section heading above the line, which names its notes entry, or null before the first. */
  heading: string | null;
  kind: "blank" | "heading" | "content";
  entry: { label: string; value: string } | null;
}

// The Markdown file's lines as the reader of .prism/workflow.md walks them: fences hide their lines, a ## heading opens a section, and a # heading closes it.
function walk(markdown: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let section: string | null = null;
  let heading: string | null = null;
  let fence: string | null = null;
  for (const text of markdown.split(/\r?\n/)) {
    const blank = text.trim() === "";
    const fenceMatch = text.trim().match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      fence = fence === null ? fenceMatch[1][0] : fence === fenceMatch[1][0] ? null : fence;
      lines.push({ text, section: null, heading, kind: "content", entry: null });
      continue;
    }
    if (fence) {
      lines.push({ text, section: null, heading, kind: blank ? "blank" : "content", entry: null });
      continue;
    }
    const opened = /^##\s+(.+?)\s*#*\s*$/.exec(text);
    if (opened) {
      section = opened[1].trim();
      heading = section;
      lines.push({ text, section, heading, kind: "heading", entry: null });
      continue;
    }
    if (/^#\s/.test(text)) section = null;
    const entry = section && !/^#\s/.test(text) ? ENTRY.exec(text) : null;
    lines.push({ text, section: /^#\s/.test(text) ? null : section, heading, kind: blank ? "blank" : "content", entry: entry ? { label: entry[1].trim(), value: unquote(entry[2]) } : null });
  }
  return lines;
}

// The section heading the reader uses for a name: the exact heading, else, unless exact is asked for, the first heading that matches without case.
function resolve(headings: string[], name: string, exact = false) {
  if (headings.includes(name)) return name;
  return exact ? null : headings.find((heading) => heading.toLowerCase() === name.toLowerCase()) ?? null;
}

// The index of the line whose value the reader takes for a line label in a section: entries keep their first label's place and their last line's value.
function supplier(lines: MarkdownLine[], section: string | null, matches: (entryLabel: string) => boolean) {
  if (section === null) return null;
  const order: string[] = [];
  const last = new Map<string, number>();
  lines.forEach((line, index) => {
    if (line.section !== section || !line.entry) return;
    if (!last.has(line.entry.label)) order.push(line.entry.label);
    last.set(line.entry.label, index);
  });
  const found = order.find(matches);
  return found === undefined ? null : last.get(found)!;
}

// Set a value at a dotted key of nested data, creating the mappings above it.
function place(data: Record<string, any>, key: string, value: unknown) {
  const parts = key.split(".");
  let holder = data;
  for (const part of parts.slice(0, -1)) holder = holder[part] ??= {};
  holder[parts.at(-1)!] = value;
}

/**
 * Plan the conversion of a Markdown configuration without writing anything: map each line by the settings' table, take each project-wide value
 * the store's record does not hold, keep the store's value where it holds another one, and collect every line that no setting maps as notes, one entry per section.
 * settings is get_project_settings' answer for the Markdown file, and record the store's project-wide record, or null.
 * With strict, a configuration whose components are invalid throws that component refusal; without it, the preview leaves components out.
 */
export function planConversion({ config, markdown, definitions, settings, record, hasStore, strict }: {
  config: WorkflowConfig; markdown: string; definitions: readonly ConversionDefinition[]; settings: readonly ConversionAnswer[];
  record: ProjectRecord | null; hasStore: boolean; strict: boolean;
}): ConversionPlan {
  const lines = walk(markdown);
  const headings = [...new Set(lines.filter((line) => line.kind === "heading").map((line) => line.section!))];
  const mapped = new Set<number>();
  const conflicting = new Set<number>();
  const annotated = new Set<number>();
  const data: Record<string, any> = {};
  const repository: string[] = [];
  const store: { key: string; value: StoredValue }[] = [];
  const answers = new Map(settings.map((item) => [item.key, item]));
  const sectionLines = (section: string | null) => lines.flatMap((line, index) => section !== null && line.section === section && line.kind === "content" ? [index] : []);

  // A project-wide value goes to the store unless the store holds one, and a different one held there keeps the repository's lines as a conflict.
  const toStore = (key: string, value: StoredValue, indexes: number[]) => {
    if (record && Object.hasOwn(record.settings, key)) {
      if (!isDeepStrictEqual(record.settings[key], value)) for (const index of indexes) conflicting.add(index);
      return;
    }
    if (value !== null) store.push({ key, value });
  };
  const toFile = (definition: ConversionDefinition, value: unknown) => {
    // A null value whose default is null reads the same as no key, so only a path that n/a clears from a default is written as null.
    if (value === null && definition.default === null) return;
    place(data, definition.key, value);
    repository.push(definition.key);
  };
  const keep = (definition: ConversionDefinition, value: StoredValue, indexes: number[]) => {
    for (const index of indexes) mapped.add(index);
    if (definition.kept === "project" && hasStore) toStore(definition.key, value, indexes);
    else toFile(definition, value);
  };

  const pathsSection = resolve(headings, "Paths", true);
  for (const definition of definitions) {
    const answer = answers.get(definition.key);
    // A Markdown configuration has no form for runtime dependencies, so a conversion writes none.
    if (definition.kind === "components" || definition.kind === "sharedPaths" || definition.kind === "runtimeDependencies") continue;
    if (definition.kind === "text") {
      const indexes = sectionLines(resolve(headings, definition.section));
      if (answer?.source === "file" && typeof answer.value === "string") keep(definition, answer.value, indexes);
      continue;
    }
    // A path takes the first line of its label under the exact Paths heading, as the reader does, and any other setting the reader's last value of its first label.
    const first = pathsSection === null ? -1 : lines.findIndex((line) => line.section === pathsSection && line.entry !== null && label(line.entry.label) === definition.line!.toLowerCase());
    const index = definition.kind === "path"
      ? first === -1 ? null : first
      : supplier(lines, resolve(headings, definition.section), (entryLabel) => label(entryLabel) === definition.line!.toLowerCase());
    if (index === null) continue;
    const raw = lines[index].entry!;
    if (raw.label.toLowerCase() !== label(raw.label)) annotated.add(index);
    if (definition.kind === "switch") {
      // An n/a switch reads as its default, and a value other than on or off reads as nothing, so that line stays a note.
      if (isNone(raw.value)) { mapped.add(index); continue; }
      if (!/^(on|off)$/i.test(raw.value.trim())) continue;
      keep(definition, raw.value.trim().toLowerCase(), [index]);
      continue;
    }
    if (definition.kind === "path") {
      const value = answer?.source === "file" ? answer.value as string | null : null;
      keep(definition, value, [index]);
      // A path the reader refuses, absolute or leaving the project, reads as nothing, so its line is kept as a note too.
      if (value === null && !isNone(raw.value)) annotated.add(index);
      continue;
    }
    if (definition.key === "project.tracker.kind" && !isNone(raw.value) && !exactKind(raw.value)) annotated.add(index);
    // The record store is written as the file gives it, since the answer shows it without credentials, and a kind or a list as the reader reads it.
    const value = isNone(raw.value) ? null : definition.key === "store" ? raw.value.trim() : answer?.source === "file" ? answer.value as StoredValue : raw.value.trim();
    keep(definition, value, [index]);
  }

  const components = answers.get("components");
  const shared = answers.get("sharedPaths");
  if (components?.value === null || shared?.value === null) {
    if (strict) readComponents(config);
  } else {
    const declared = components?.value as ComponentAnswer[] | undefined ?? [];
    if (declared.length) {
      // A component's Depends on line is ignored, so the converted file declares no dependencies.
      data.components = Object.fromEntries(declared.map(({ name, folder, testCommand }) => [name, { folder, ...(testCommand === null ? {} : { testCommand }) }]));
      repository.push("components");
    }
    const paths = shared?.value as string[] | undefined ?? [];
    if (paths.length) { data.sharedPaths = [...paths]; repository.push("sharedPaths"); }
    const section = resolve(headings, "Components", true);
    lines.forEach((line, index) => { if (section !== null && line.section === section && /^(-|\s+-)\s+/.test(line.text)) mapped.add(index); });
  }

  const personal: Record<string, string> = {};
  const interaction = resolve(headings, "Interaction", true);
  for (const setting of PERSONAL_SETTINGS) {
    const index = supplier(lines, interaction, (entryLabel) => entryLabel.toLowerCase() === setting.label.toLowerCase());
    if (index === null) continue;
    const value = recordedPersonalValue(setting.name, lines[index].entry!.value);
    if (value === null) continue;
    personal[setting.name] = value;
    mapped.add(index);
  }
  if (Object.keys(personal).length) data.interaction = { ...personal };

  // Every content line that gives no value, or whose value the store keeps differently, is a note under its section, in the order the file holds them.
  const entries = new Map<string | null, string[]>();
  const note = (section: string | null, text: string) => { if (!entries.has(section)) entries.set(section, []); entries.get(section)!.push(text); };
  lines.forEach((line, index) => {
    if (line.kind !== "content") return;
    if (conflicting.has(index)) { note(`${line.heading}${CONFLICT_SUFFIX}`, line.text); return; }
    if (!mapped.has(index) || annotated.has(index)) note(line.heading, line.text);
  });
  const notes = [...entries].map(([section, texts]) => ({ section, text: texts.join("\n") }));
  if (notes.length) data.notes = notes;
  const ordered = Object.fromEntries(KEY_ORDER.filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]]));
  return { repository, data: ordered, store, personal, notes };
}

// A string as a double-quoted YAML scalar that every reader reads back exactly, escaping each character YAML does not allow as it is.
const unsafe = (code: number) => (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029 || code === 0xfeff || (code >= 0xd800 && code <= 0xdfff);
const quoted = (value: string) => [...JSON.stringify(value)].map((character) => {
  const code = character.charCodeAt(0);
  return character.length === 1 && unsafe(code) ? `\\u${code.toString(16).padStart(4, "0")}` : character;
}).join("");

// The notes as a block sequence at the end of the file: each section as a quoted scalar or null, and each text as a literal block, or quoted when safe.
function notesText(notes: ConversionNote[], safe: boolean) {
  const items = notes.map(({ section, text }) => {
    const head = `  - section: ${section === null ? "null" : quoted(section)}\n`;
    if (safe) return `${head}    text: ${quoted(text)}\n`;
    const indicator = /^\s/.test(text) ? "2" : "";
    return `${head}    text: |${indicator}-\n${text.split("\n").map((line) => `      ${line}`).join("\n")}\n`;
  });
  return `notes:\n${items.join("")}`;
}

/** The text of .prism/workflow.yaml that a plan writes, which reads back as exactly the plan's data; a text that no form reads back throws config_edit_unsupported. */
export function conversionText(plan: ConversionPlan) {
  const expected = { schemaVersion: 1, ...structuredClone(plan.data) };
  for (const safe of [false, true]) {
    let text = "schemaVersion: 1\n";
    for (const [key, value] of Object.entries(plan.data)) {
      if (key === "notes") continue;
      text = editYamlValue(text, [key], value as EditValue, { safe });
    }
    if (plan.notes.length) text = `${text}${notesText(plan.notes, safe)}`;
    try { if (isDeepStrictEqual(parseYamlConfig(text).data, expected)) return text; }
    catch { /* The next form is tried, and the last one's failure is refused below. */ }
  }
  throw new ConversionError("config_edit_unsupported", "Prism cannot write the converted configuration so that .prism/workflow.yaml reads back as the Markdown file's values, so nothing was written; convert it by hand.", { key: null, line: null });
}

/**
 * Write a planned conversion of the checkout at projectRoot: the store's record first, with each project-wide value it lacked, then .prism/workflow.yaml,
 * then the person's adoption of the recorded personal settings, and last the removal of .prism/workflow.md, leaving both file changes uncommitted.
 * A step that fails puts back what the earlier steps wrote, apart from an adoption, which a read of the project makes anyway. Answers { store }, whether the store was written.
 */
export async function convertConfiguration(projectRoot: string, plan: ConversionPlan, { expectedStore, via, stale }: { expectedStore: string | null; via: "agent" | "review-app"; stale: (revision: string | null) => Error }) {
  const text = conversionText(plan);
  const yamlFile = path.join(projectRoot, ".prism", "workflow.yaml");
  const markdownFile = path.join(projectRoot, ".prism", "workflow.md");
  let previous: Buffer | null | undefined;
  if (plan.store.length) previous = (await writeProjectRecord(projectRoot, { expectedRevision: expectedStore, changes: plan.store, via, stale })).before;
  const undo = async (yaml: boolean) => {
    if (yaml) await rm(yamlFile, { force: true });
    if (previous !== undefined) await restoreProjectRecord(projectRoot, previous);
  };
  try { await writeAtomically(yamlFile, text); }
  catch (error) { await undo(false); throw error; }
  try {
    if (Object.keys(plan.personal).length) await adoptPersonalSettings(projectRoot, plan.personal);
    await rm(markdownFile);
  } catch (error) {
    await undo(true);
    throw error;
  }
  return { store: plan.store.length > 0 };
}
