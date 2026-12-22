import { open, stat } from "node:fs/promises";
import path from "node:path";
import { isRemoteStore } from "./remote-url.mjs";
import { ConfigError, parseYamlConfig, YAML_CONFIG_FILE, type YamlConfig } from "./yaml-config.mjs";

export { ConfigError, parseYamlConfig, YAML_CONFIG_FILE };
export const MARKDOWN_CONFIG_FILE = ".prism/workflow.md";
const CONFIG_PATH = path.join(".prism", "workflow.md");
const YAML_PATH = path.join(".prism", "workflow.yaml");
const CONFIG_MAX_BYTES = 256 * 1024;

// Labels match on the text before any parenthesized note, so "Plans (scratch)" and "Plans (coordination scratch)" both name the plans path.
export type PathKey = "requirements" | "adrs" | "plans" | "features" | "roadmap" | "glossary" | "userGuide" | "productStrategy";
export type WorkflowPaths = Record<PathKey, string | null>;
export interface ConfigDiagnostic { code: string; label?: string; message: string }
interface ConfigEntry { label: string; value: string }
export interface WorkflowConfig {
  paths: WorkflowPaths;
  configured: string[];
  sections: Record<string, Record<string, string>>;
  lines: Record<string, string[]>;
  workspace: { store: string | null; repository: string | null; sync: boolean };
  diagnostics: ConfigDiagnostic[];
  /** Which file gave the configuration: yaml, markdown, or none; a parsed text without a file is markdown. */
  format?: ConfigFormat;
  /** The parsed YAML file, for a YAML configuration. */
  yaml?: YamlConfig;
}
export type ConfigFormat = "yaml" | "markdown" | "none";

const PATH_KEYS = new Map<string, PathKey>([
  ["requirements", "requirements"],
  ["adrs", "adrs"],
  ["plans", "plans"],
  ["feature files", "features"],
  ["roadmap", "roadmap"],
  ["glossary", "glossary"],
  ["user guide", "userGuide"],
  ["product strategy", "productStrategy"]
]);

export const DEFAULT_PATHS: Readonly<WorkflowPaths> = Object.freeze({
  requirements: "docs/requirements",
  adrs: "docs/ADRs",
  plans: "docs/plans",
  features: "docs/Features",
  roadmap: "docs/roadmap.md",
  glossary: "docs/Glossary.md",
  userGuide: "docs/user-guide",
  productStrategy: null
});

/** The tracker kinds, in the order the settings offer them. */
export const TRACKER_KINDS: readonly string[] = Object.freeze(["github", "gitlab", "jira", "linear", "other"]);

/** A tracker's kind from a Markdown System line or a legacy system value: the kind its first word names in any letter case, else other, and null for an empty or n/a text. */
export function trackerKind(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "" || /^n\/a$/i.test(trimmed)) return null;
  const first = trimmed.split(/\s+/)[0].toLowerCase();
  return ["github", "gitlab", "jira", "linear"].includes(first) ? first : "other";
}

/** A list setting's text as a Markdown line gives it: split at commas and line breaks, each item trimmed and empty items dropped, with n/a and free-form in any letter case reading as null. */
export function listFromText(text: string): string[] | null {
  if (/^\s*(n\/a|free-form)\s*$/i.test(text)) return null;
  const items = text.split(/[,\r\n]/).map((item) => item.trim()).filter((item) => item !== "");
  return items.length ? items : null;
}

// Each section keeps its raw lines too, with their indentation, for readers such as the component reader that give nested items a meaning of their own.
export function markdownSections(markdown: string) {
  const result = new Map<string, ConfigEntry[]>();
  const lines = new Map<string, string[]>();
  let current: string | null = null;
  let fence: string | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = line.trim().match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      fence = fence === null ? fenceMatch[1][0] : fence === fenceMatch[1][0] ? null : fence;
      continue;
    }
    if (fence) {
      continue;
    }
    const heading = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (heading) {
      current = heading[1].trim();
      if (!result.has(current)) {
        result.set(current, []);
        lines.set(current, []);
      }
      continue;
    }
    if (/^#\s/.test(line)) {
      current = null;
      continue;
    }
    if (current) {
      lines.get(current)!.push(line);
    }
    const entry = line.match(/^\s*-\s+([^:]+):\s*(.*?)\s*$/);
    if (current && entry) {
      result.get(current)!.push({ label: entry[1].trim(), value: entry[2].replace(/^(['"])(.*)\1$/, "$2").trim() });
    }
  }
  return { entries: result, lines };
}

function normalizePath(value: string, label: string, diagnostics: ConfigDiagnostic[]) {
  if (!value || /^n\/a$/i.test(value)) {
    return null;
  }
  const normalized = path.posix.normalize(value.replaceAll("\\", "/")).replace(/\/$/, "");
  if (path.posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(value)) {
    diagnostics.push({ code: "path_absolute", label, message: `${label} must be relative to the project root.` });
    return null;
  }
  if (normalized === ".." || normalized.startsWith("../")) {
    diagnostics.push({ code: "path_outside_project", label, message: `${label} leaves the project root.` });
    return null;
  }
  return normalized === "." ? "" : normalized;
}

// Unlike Paths, the record store may leave the project root, so its value stays as written; the record store resolves and checks it.
function workspaceValue(parsed: Map<string, ConfigEntry[]>, key: string) {
  const entry = (parsed.get("Workspace") ?? []).find(({ label }) => label.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase() === key);
  return !entry?.value || /^n\/a$/i.test(entry.value) ? null : entry.value;
}

export function parseWorkflowConfig(markdown: string | null | undefined): WorkflowConfig {
  const diagnostics: ConfigDiagnostic[] = [];
  const { entries: parsed, lines } = markdownSections(markdown ?? "");
  const paths: WorkflowPaths = { ...DEFAULT_PATHS };
  const configured = new Set<string>();
  if (!parsed.has("Paths")) {
    diagnostics.push({ code: "paths_missing", message: "The workflow config has no Paths section, so defaults apply." });
  }
  for (const { label, value } of parsed.get("Paths") ?? []) {
    const key = PATH_KEYS.get(label.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase());
    if (!key) {
      diagnostics.push({ code: "path_unknown", label, message: `${label} is not a known path key.` });
      continue;
    }
    if (configured.has(key)) {
      diagnostics.push({ code: "path_duplicate", label, message: `${label} is configured more than once; the first value applies.` });
      continue;
    }
    configured.add(key);
    paths[key] = normalizePath(value, label, diagnostics);
  }
  const values = Object.fromEntries([...parsed].map(([name, entries]) => [name, Object.fromEntries(entries.map((entry) => [entry.label, entry.value]))]));
  // A store named by its remote syncs unless Store sync is off, while a path store syncs only when Store sync is on.
  const store = workspaceValue(parsed, "store");
  const sync = workspaceValue(parsed, "store sync") ?? "";
  // A repository name only names a checkout to its record store, so without a store the Repository line is ignored.
  const repository = store === null ? null : workspaceValue(parsed, "repository");
  // Only the sections whose nesting a reader interprets keep their raw lines, so the parsed result stays small.
  const raw = Object.fromEntries(["Components", "Workspace"].filter((name) => lines.has(name)).map((name) => [name, lines.get(name)!]));
  return { paths, configured: [...configured].sort(), sections: values, lines: raw, workspace: { store, repository, sync: isRemoteStore(store) ? !/^off$/i.test(sync) : /^on$/i.test(sync) }, diagnostics, format: "markdown" };
}

// The Markdown section and line label of each YAML setting that a reader of the Markdown shape looks up, so every consumer reads one shape whichever file gave it.
const YAML_SECTIONS: readonly (readonly [string, string, string])[] = Object.freeze([
  ["stack.languages", "Stack", "Languages"],
  ["stack.testCommand", "Stack", "Test command"],
  ["stack.bddHarness", "Stack", "BDD harness"],
  ["stack.typecheck", "Stack", "Typecheck"],
  ["stack.lint", "Stack", "Lint/format"],
  ["repositoryIntelligence.codenibCommand", "Repository intelligence", "CodeNib command"],
  ["project.product.name", "Product", "Name"],
  ["project.product.description", "Product", "One-line description"],
  ["project.tracker.kind", "Tracker", "System"],
  ["project.tracker.address", "Tracker", "Address"],
  ["project.tracker.labels", "Tracker", "Labels"],
  ["project.commits.scopes", "Commits", "Scopes"],
  ["project.commits.notes", "Commits", "Notes"],
  ["project.runStatistics.collection", "Run statistics", "Collection"]
]);

const YAML_PATH_KEYS: readonly PathKey[] = Object.freeze(["requirements", "adrs", "plans", "features", "roadmap", "glossary", "userGuide", "productStrategy"]);

/** The value at a dotted key of a YAML configuration's data, or undefined when the file does not hold it. */
export function yamlValue(data: Record<string, any>, key: string): unknown {
  let value: any = data;
  for (const part of key.split(".")) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/**
 * Read the text of .prism/workflow.yaml into the configuration shape that the Markdown reader gives, with format yaml and the parsed file under yaml.
 * Project-wide settings take part only when the file names no record store; with a store the file's project key is ignored and reported.
 * Throws ConfigError config_invalid or config_unsupported for a file that cannot be read as a configuration.
 */
export function parseYamlWorkflowConfig(text: string): WorkflowConfig {
  const yaml = parseYamlConfig(text);
  const { data } = yaml;
  const diagnostics: ConfigDiagnostic[] = [];
  const paths: WorkflowPaths = { ...DEFAULT_PATHS };
  const configured: string[] = [];
  for (const key of YAML_PATH_KEYS) {
    const value = yamlValue(data, `paths.${key}`);
    if (value === undefined) continue;
    configured.push(key);
    paths[key] = typeof value === "string" ? normalizePath(value, `paths.${key}`, diagnostics) : null;
  }
  const given = (value: unknown) => typeof value === "string" && value.trim() !== "" && !/^n\/a$/i.test(value.trim()) ? value.trim() : null;
  // A list reads as its items separated by commas, as a Markdown line holds it.
  const lineOf = (value: unknown) => Array.isArray(value) ? given(value.filter((item) => typeof item === "string").join(", ")) : given(value);
  const store = given(data.store);
  if (store !== null && data.project !== undefined && data.project !== null) {
    diagnostics.push({ code: "project_settings_in_store", message: `${YAML_CONFIG_FILE} names a record store, so its project key is ignored and the project-wide settings are read from the store.` });
  }
  const values: Record<string, Record<string, string>> = {};
  for (const [key, section, label] of YAML_SECTIONS) {
    if (store !== null && key.startsWith("project.")) continue;
    const value = lineOf(yamlValue(data, key)) ?? (key === "project.tracker.kind" ? given(yamlValue(data, "project.tracker.system")) : null);
    if (value === null) continue;
    (values[section] ??= {})[label] = value;
  }
  const workspace: Record<string, string> = {};
  if (store !== null) workspace.Store = store;
  if (given(data.storeSync) !== null) workspace["Store sync"] = data.storeSync;
  if (given(data.repository) !== null) workspace.Repository = data.repository.trim();
  if (Object.keys(workspace).length) values.Workspace = workspace;
  const sync = given(data.storeSync) ?? "";
  const repository = store === null ? null : given(data.repository);
  return {
    paths, configured: configured.sort(), sections: values, lines: {},
    workspace: { store, repository, sync: isRemoteStore(store) ? !/^off$/i.test(sync) : /^on$/i.test(sync) },
    diagnostics, format: "yaml", yaml
  };
}

/**
 * A YAML configuration that names a record store, with the project-wide settings of the store's record in the sections every reader looks them up in, such as run statistics.
 * settings maps each setting key to its value, as the store's project-wide record keeps them; a Markdown configuration, or one without a store, comes back as it is.
 */
export function withProjectValues<T extends WorkflowConfig>(config: T, settings: Record<string, unknown> | null | undefined): T {
  if (config.format !== "yaml" || config.workspace.store === null || !settings || typeof settings !== "object") return config;
  const sections = structuredClone(config.sections);
  for (const [key, section, label] of YAML_SECTIONS) {
    if (!key.startsWith("project.")) continue;
    const held = settings[key] ?? (key === "project.tracker.kind" ? settings["project.tracker.system"] : undefined);
    const value = Array.isArray(held) ? held.filter((item) => typeof item === "string").join(", ") : held;
    if (typeof value !== "string" || value.trim() === "" || /^n\/a$/i.test(value.trim())) continue;
    (sections[section] ??= {})[label] = value.trim();
  }
  return { ...config, sections };
}

/** Parse a configuration file's text by its project-relative name: .prism/workflow.yaml as YAML, anything else as Markdown. */
export function parseConfigFile(file: string, text: string): WorkflowConfig {
  return file === YAML_CONFIG_FILE ? parseYamlWorkflowConfig(text) : parseWorkflowConfig(text);
}

// A configuration file's metadata, which decides whether its kept parse still holds: its size, modification time, and file identity.
type ConfigStamp = { size: bigint; mtime: bigint; dev: bigint; ino: bigint } | null;
type ConfigRead = { stamp: ConfigStamp; bytes: Buffer | null };

const tooLarge = (relative: string) => Object.assign(new Error(`The workflow config ${relative.split(path.sep).join("/")} exceeds 256 KiB.`), { code: "config_too_large" });
const stampOf = (stats: { size: bigint; mtimeNs: bigint; dev: bigint; ino: bigint }) => ({ size: stats.size, mtime: stats.mtimeNs, dev: stats.dev, ino: stats.ino });
const sameStamp = (left: ConfigStamp, right: ConfigStamp) => left === right || (left !== null && right !== null && left.size === right.size && left.mtime === right.mtime && left.dev === right.dev && left.ino === right.ino);

// Only the metadata of a missing file reads as null; any other failure, such as a folder in the file's place, throws as a read would.
async function configStamp(file: string): Promise<ConfigStamp> {
  try { return stampOf(await stat(file, { bigint: true })); }
  catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

// The bytes are read through the handle whose metadata stamps them, so a file replaced while it is read is stamped as the file that was read.
async function readConfigFile(projectRoot: string, relative: string): Promise<ConfigRead> {
  let handle;
  try { handle = await open(path.join(projectRoot, relative), "r"); }
  catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return { stamp: null, bytes: null };
    throw error;
  }
  try {
    const stamp = stampOf(await handle.stat({ bigint: true }));
    if (stamp.size > BigInt(CONFIG_MAX_BYTES)) throw tooLarge(relative);
    const bytes = await handle.readFile();
    if (bytes.length > CONFIG_MAX_BYTES) throw tooLarge(relative);
    return { stamp, bytes };
  } finally {
    await handle.close();
  }
}

/** The largest configuration file Prism reads, in bytes. */
export const CONFIG_FILE_MAX_BYTES = CONFIG_MAX_BYTES;

/**
 * A configuration read from the bytes of its files, as a checkout or a commit holds them: .prism/workflow.yaml when given, else .prism/workflow.md, else the defaults.
 * markdownPresent says, for a YAML configuration, whether a Markdown file sits beside it, which the diagnostics report.
 */
export function workflowConfigOf(yaml: Buffer | null, markdown: Buffer | null, { markdownPresent = markdown !== null }: { markdownPresent?: boolean } = {}): { config: WorkflowConfig & { exists: boolean; format: ConfigFormat; file: string | null }; bytes: Buffer | null } {
  if (yaml !== null) {
    const result = parseYamlWorkflowConfig(yaml.toString("utf8"));
    if (markdownPresent) {
      result.diagnostics.unshift({ code: "config_markdown_ignored", message: `The project has both ${YAML_CONFIG_FILE} and ${MARKDOWN_CONFIG_FILE}; Prism reads only ${YAML_CONFIG_FILE}.` });
    }
    return { config: { exists: true, ...result, format: "yaml", file: YAML_CONFIG_FILE }, bytes: yaml };
  }
  const result = parseWorkflowConfig(markdown === null ? "" : markdown.toString("utf8"));
  if (markdown === null) {
    result.diagnostics.unshift({ code: "config_missing", message: "The project has no .prism/workflow.md, so defaults apply." });
  }
  return { config: { exists: markdown !== null, ...result, format: markdown === null ? "none" : "markdown", file: markdown === null ? null : MARKDOWN_CONFIG_FILE }, bytes: markdown };
}

/**
 * Read a checkout's configuration with the bytes it came from: .prism/workflow.yaml when it exists, else .prism/workflow.md, else the defaults.
 * file is the project-relative file read, or null, and bytes its content.
 */
export async function loadWorkflowConfig(projectRoot: string): Promise<{ config: WorkflowConfig & { exists: boolean; format: ConfigFormat; file: string | null }; bytes: Buffer | null }> {
  const key = path.resolve(projectRoot);
  const [yamlStamp, markdownStamp] = await Promise.all([configStamp(path.join(key, YAML_PATH)), configStamp(path.join(key, CONFIG_PATH)).catch(() => undefined)]);
  const known = keptConfigs.get(key);
  if (known && sameStamp(known.yaml, yamlStamp) && markdownStamp !== undefined && sameStamp(known.markdown, markdownStamp)) return copyOf(known.loaded);
  const kept = await readCheckoutConfig(key);
  keptConfigs.set(key, kept);
  return copyOf(kept.loaded);
}

type LoadedConfig = Awaited<ReturnType<typeof workflowConfigOf>>;
type KeptConfig = { yaml: ConfigStamp; markdown: ConfigStamp; loaded: LoadedConfig };
// The parsed configuration of each checkout, kept while its files' metadata stays the same, so a read over an unchanged file only looks at that metadata.
const keptConfigs = new Map<string, KeptConfig>();

// A YAML configuration keeps the Markdown file's metadata too, because whether that file sits beside it shows in the diagnostics.
async function readCheckoutConfig(root: string): Promise<KeptConfig> {
  const yaml = await readConfigFile(root, YAML_PATH);
  if (yaml.bytes !== null) {
    const markdown = await configStamp(path.join(root, CONFIG_PATH)).then((stamp) => ({ stamp, present: stamp !== null }), () => ({ stamp: undefined, present: true }));
    // A Markdown file whose metadata cannot be read is kept as unknown, so the next load reads the configuration again.
    return { yaml: yaml.stamp, markdown: markdown.stamp === undefined ? ({ size: -1n, mtime: -1n, dev: -1n, ino: -1n }) : markdown.stamp, loaded: workflowConfigOf(yaml.bytes, null, { markdownPresent: markdown.present }) };
  }
  const markdown = await readConfigFile(root, CONFIG_PATH);
  return { yaml: null, markdown: markdown.stamp, loaded: workflowConfigOf(null, markdown.bytes) };
}

// Every caller gets its own copy, so no caller can change the kept parse or another caller's result.
function copyOf({ config, bytes }: LoadedConfig): LoadedConfig {
  return { config: structuredClone(config), bytes: bytes === null ? null : Buffer.from(bytes) };
}

export async function readWorkflowConfig(projectRoot: string): Promise<WorkflowConfig & { exists: boolean; format: ConfigFormat; file: string | null }> {
  return (await loadWorkflowConfig(projectRoot)).config;
}

// Run statistics are collected unless "Collection: off" sits under "## Run statistics"; a config that cannot be read reports unknown.
export function runStatisticsCollection(config: any) {
  if (!config || typeof config !== "object" || !config.sections || typeof config.sections !== "object") {
    return "unknown";
  }
  const sectionName = Object.keys(config.sections).find((name) => name.toLowerCase() === "run statistics");
  const entries = sectionName ? config.sections[sectionName] ?? {} : {};
  const label = Object.keys(entries).find((name) => name.trim().toLowerCase() === "collection");
  return label !== undefined && String(entries[label]).trim().toLowerCase() === "off" ? "off" : "on";
}

// The roadmap record sits beside the configured roadmap projection and shares its base name.
export function roadmapPaths(config: { paths: WorkflowPaths }) {
  const projection = config.paths.roadmap;
  if (!projection) {
    return null;
  }
  const base = projection.endsWith(".md") ? projection.slice(0, -3) : projection;
  return { record: `${base}.json`, projection: projection.endsWith(".md") ? projection : `${base}.md` };
}

export function initiativeDirectory(config: { paths: WorkflowPaths }, initiative: string) {
  return config.paths.plans === null ? null : path.posix.join(config.paths.plans, initiative);
}

// The configured paths whose files are descriptive artifacts: three folders and two files, each with the kind it names.
const ARTIFACT_KIND_SHAPES: readonly (readonly [PathKey, boolean])[] = Object.freeze([["requirements", true], ["adrs", true], ["plans", true], ["glossary", false], ["roadmap", false]]);

/**
 * The configured artifact kinds of a parsed workflow configuration: { kinds, excluded }.
 * kinds lists { kind, path, folder } for each configured kind, a key set to n/a left out, longest path first so the first kind that contains a path names it;
 * excluded lists the configured feature file and user guide folders, whose files stay in the checkout even inside an artifact folder.
 */
export function artifactKinds(config: { paths?: Partial<WorkflowPaths> } | null | undefined): { kinds: { kind: PathKey; path: string; folder: boolean }[]; excluded: string[] } {
  const kinds = ARTIFACT_KIND_SHAPES
    .filter(([kind]) => typeof config?.paths?.[kind] === "string")
    .map(([kind, folder]) => ({ kind, path: config!.paths![kind] as string, folder }))
    .sort((left, right) => right.path.length - left.path.length);
  const excluded = [config?.paths?.features, config?.paths?.userGuide].filter((value): value is string => typeof value === "string");
  return { kinds, excluded };
}
