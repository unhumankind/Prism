import { execGitAsync } from "../git.mjs";
import { createHash } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { withArtifactLock, withFileLock, writeAtomically } from "./artifact-store.mjs";
import { ComponentError, readComponents } from "./components.mjs";
import { ConversionError, conversionText, convertConfiguration, planConversion } from "./config-conversion.mjs";
import { readProjectRecord, restoreProjectRecord, writeProjectRecord, type ProjectRecord, type StoredValue } from "./project-settings-store.mjs";
import { addressWithoutCredentials } from "./remote-url.mjs";
import { checkConfiguration, checkSetting, checkTracker } from "./setting-rules.mjs";
import { DEFAULT_PATHS, listFromText, loadWorkflowConfig, workflowConfigOf, markdownSections, TRACKER_KINDS, trackerKind, yamlValue, type PathKey, type WorkflowConfig } from "./workflow-config.mjs";
import { parseYamlConfig, YAML_CONFIG_FILE } from "./yaml-config.mjs";
import { editYamlValue, YamlEditError, type EditValue } from "./yaml-edit.mjs";

// A project's settings, whichever file gave them: each setting of the contract's table with its label, where a change of it is kept, the Markdown section and line label that records it, and its default.
// Code-bound settings stay in the repository's configuration; project-wide ones live in the workspace's record store, or under project in the file when the configuration names no store.

export type SettingKind = "line" | "path" | "text" | "switch" | "choice" | "list" | "components" | "sharedPaths" | "runtimeDependencies";
export interface SettingDefinition {
  readonly key: string;
  readonly label: string;
  /** One or two sentences that tell a person new to Prism what the setting is for. */
  readonly description: string;
  readonly kept: "repository" | "project";
  readonly section: string;
  /** The Markdown line label, or null for a setting that a whole section records. */
  readonly line: string | null;
  readonly kind: SettingKind;
  readonly default: string | null | readonly string[];
  /** The values a choice setting takes, besides null. */
  readonly options?: readonly string[];
}

const setting = (key: string, label: string, description: string, kept: "repository" | "project", section: string, line: string | null, kind: SettingKind, fallback: string | null | readonly string[] = null, options?: readonly string[]): SettingDefinition => Object.freeze({ key, label, description, kept, section, line, kind, default: fallback, ...(options ? { options } : {}) });
const pathSetting = (key: PathKey, label: string, what: string) => setting(`paths.${key}`, label, `The folder or file, relative to the repository's root, where agents keep ${what}.`, "repository", "Paths", label, "path", DEFAULT_PATHS[key]);

/** The settings in their fixed order. storeSync's default depends on the store, so its default here is null and the reader decides. */
export const SETTINGS: readonly SettingDefinition[] = Object.freeze([
  setting("repository", "Repository name", "The name this repository has in the workspace. Agents and plans name its code by it.", "repository", "Workspace", "Repository", "line"),
  setting("store", "Record store", "The repository or folder where Prism keeps the workspace's plans and records, shared by every repository of the workspace.", "repository", "Workspace", "Store", "line"),
  setting("storeSync", "Store sync", "Whether Prism pulls and pushes the record store on its own, so every computer that shares it sees the same plans.", "repository", "Workspace", "Store sync", "switch"),
  pathSetting("requirements", "Requirements", "the requirements that say what the product must do"),
  pathSetting("adrs", "ADRs", "the decision records that explain how the product is built"),
  pathSetting("plans", "Plans", "the plans of the work under way"),
  pathSetting("features", "Feature files", "the feature files that describe behavior as examples"),
  pathSetting("roadmap", "Roadmap", "the roadmap that orders the work"),
  pathSetting("glossary", "Glossary", "the glossary of the project's terms"),
  pathSetting("userGuide", "User guide", "the guide that tells people how to use the product"),
  pathSetting("productStrategy", "Product strategy", "the product strategy that the roadmap follows"),
  setting("stack.languages", "Languages", "Found by Prism from the repository's files.", "repository", "Stack", "Languages", "line"),
  setting("stack.testCommand", "Test command", "The command that runs the repository's tests. Agents run it to check their work.", "repository", "Stack", "Test command", "line"),
  setting("stack.bddHarness", "BDD harness", "The tool that runs the repository's feature files as tests, if it has one.", "repository", "Stack", "BDD harness", "line"),
  setting("stack.typecheck", "Typecheck", "The command that checks the code's types, which agents run before they finish a change.", "repository", "Stack", "Typecheck", "line"),
  setting("stack.lint", "Lint/format", "The command that checks or formats the code's style, which agents run before they finish a change.", "repository", "Stack", "Lint/format", "line"),
  setting("repositoryIntelligence.codenibCommand", "CodeNib command", "The absolute path of a CodeNib program that Prism uses to understand the code, if you have one.", "repository", "Repository intelligence", "CodeNib command", "line"),
  setting("verification", "How to check a change", "Anything an agent should do to check its work beyond the tests, such as a manual step. Prism finds the tests itself.", "repository", "Verification", null, "text"),
  setting("components", "Components", "The parts of this repository that agents plan and test on their own, such as a service or a package. A repository with none is one component.", "repository", "Components", null, "components", Object.freeze([])),
  setting("sharedPaths", "Shared paths", "Files that belong to every component, such as a lock file, so a change to them checks every component.", "repository", "Components", "Shared paths", "sharedPaths", Object.freeze([])),
  setting("runtimeDependencies", "Runtime dependencies", "Calls between components that no manifest or import shows, such as an HTTP request or a queued message, each with the file of the calling component that holds its evidence as text. A dependents' run counts one while that file holds the evidence at the tested commit.", "repository", "Components", null, "runtimeDependencies", Object.freeze([])),
  setting("project.product.name", "Product name", "The name agents use for what you are building, in plans and in documentation.", "project", "Product", "Name", "line"),
  setting("project.product.description", "What it does", "One or two sentences. Agents read it to understand who the product is for.", "project", "Product", "One-line description", "line"),
  setting("project.tracker.kind", "Issue tracker", "Where bugs and follow-ups are filed. Agents open and link issues here.", "project", "Tracker", "System", "choice", null, TRACKER_KINDS),
  setting("project.tracker.address", "Project address", "The address of this project in the issue tracker, such as https://github.com/acme/exports/issues.", "project", "Tracker", "Address", "line"),
  setting("project.tracker.labels", "Issue labels", "Labels agents put on the issues they file. Press Enter to add one.", "project", "Tracker", "Labels", "list"),
  setting("project.commits.scopes", "Commit scopes", "The scopes agents may write in commit messages, as in fix(exports): … Leave it empty to let agents choose.", "project", "Commits", "Scopes", "list"),
  setting("project.commits.notes", "Commit rules", "Anything else agents must follow when they write a commit message.", "project", "Commits", "Notes", "line"),
  setting("project.constraints", "Constraints", "Rules every agent must keep, one per line. They apply to every repository of the workspace.", "project", "Constraints", null, "text"),
  setting("project.runStatistics.collection", "Run statistics", "Whether Prism records how long each agent run took and how many tokens it used, so you can compare runs.", "project", "Run statistics", "Collection", "switch", "on")
]);

// The tracker's system text that earlier versions kept, which is read as a kind while no kind is held.
const LEGACY_SYSTEM: SettingDefinition = Object.freeze({ key: "project.tracker.system", label: "Issue tracker", description: "", kept: "project", section: "Tracker", line: "System", kind: "line", default: null });

type RuntimeDependency = { component: string; dependsOn: string; file: string; evidence: string };
type Value = string | null | string[] | { name: string; folder: string; testCommand: string | null }[] | RuntimeDependency[];
export interface SettingAnswer { key: string; label: string; description: string; value: Value; kept: "repository" | "store"; source: "file" | "store" | "default" }
export interface ProjectSettingsAnswer {
  format: "yaml" | "markdown" | "none";
  file: string | null;
  branch: string | null;
  revision: { repository: string | null; store: string | null };
  settings: SettingAnswer[];
  notes: { section: string | null; text: string }[];
  unknownKeys: string[];
  diagnostics: { code: string; message: string }[];
  conversion: { offered: true; repository: string[]; store: string[]; personal: string[]; notes: number } | null;
}

/**
 * A project-wide value as a store record or a YAML file holds it, read as its setting takes it: a list from a list or from a legacy text, and a kind as held,
 * or, while no kind is held, from the legacy project.tracker.system text. Answers undefined when the holder gives no value.
 */
function heldValue(definition: SettingDefinition, read: (key: string) => unknown): Value | undefined {
  const value = read(definition.key);
  if (definition.kind === "list") {
    if (Array.isArray(value)) return !value.every((item) => typeof item === "string") ? undefined : value.length ? [...value] : null;
    return typeof value === "string" ? listFromText(value) : value === null ? null : undefined;
  }
  if (definition.key === "project.tracker.kind" && (value === undefined || value === null)) {
    const legacy = read("project.tracker.system");
    return typeof legacy === "string" ? trackerKind(legacy) : value;
  }
  return value as Value | undefined;
}

/** The project-wide settings as the store's record gives them, whatever any checkout's file holds: the record's value with source store, or the default where it holds none, each kept store. */
export function storeProjectSettings(record: ProjectRecord | null): SettingAnswer[] {
  return SETTINGS.filter((definition) => definition.kept === "project").map((definition) => {
    const value = record ? heldValue(definition, (key) => Object.hasOwn(record.settings, key) ? record.settings[key] : undefined) ?? null : null;
    return { key: definition.key, label: definition.label, description: definition.description, value: value ?? (definition.default as string | null), kept: "store", source: value === null ? "default" : "store" };
  });
}

const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const label = (value: string) => value.replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
const isNone = (value: string) => value.trim() === "" || /^n\/a$/i.test(value.trim());

// A text setting's lines from the first non-blank line to the last, as written, or null when it holds none.
function textValue(lines: string[]) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start += 1;
  while (end > start && lines[end - 1].trim() === "") end -= 1;
  return start === end ? null : lines.slice(start, end).join("\n");
}

// The section of a parsed Markdown configuration by its heading, matched without case.
function sectionOf<T>(sections: Map<string, T> | Record<string, T>, name: string): T | undefined {
  const entries = sections instanceof Map ? [...sections] : Object.entries(sections);
  return entries.find(([heading]) => heading === name)?.[1] ?? entries.find(([heading]) => heading.toLowerCase() === name.toLowerCase())?.[1];
}

// The value a Markdown line records, or undefined when the configuration has no such line.
function markdownLine(config: WorkflowConfig, definition: SettingDefinition): string | undefined {
  const entries = sectionOf(config.sections, definition.section) ?? {};
  const found = Object.entries(entries).find(([name]) => label(name) === definition.line!.toLowerCase());
  return found?.[1];
}

// The branch the checkout is on, or null on a detached HEAD or outside Git.
async function currentBranch(projectRoot: string) {
  try {
    const { stdout } = await execGitAsync(["-c", "core.hooksPath=/dev/null", "symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: projectRoot, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 10000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

// The components and shared paths a configuration declares, or null for both with the refusal as a diagnostic when the declaration is invalid.
function componentValues(config: WorkflowConfig, diagnostics: { code: string; message: string }[]) {
  try {
    const declaration = readComponents(config);
    return {
      components: declaration.declared.map(({ name, folder, testCommand }) => ({ name, folder, testCommand })),
      sharedPaths: [...declaration.sharedPaths]
    };
  } catch (error) {
    if (!(error instanceof ComponentError)) throw error;
    diagnostics.push({ code: error.code, message: error.message });
    return { components: null, sharedPaths: null };
  }
}

/** Whether a configuration gives a component or shared path, so its components setting comes from the file. */
function declaresComponents(config: WorkflowConfig, kind: "components" | "sharedPaths") {
  if (config.format === "yaml") return yamlValue(config.yaml!.data, kind) !== undefined && yamlValue(config.yaml!.data, kind) !== null;
  const lines = (config.lines.Components ?? []).filter((line) => /^-\s+/.test(line));
  return lines.some((line) => (label(/^-\s+([^:]*)/.exec(line)![1]) === "shared paths") === (kind === "sharedPaths"));
}

/**
 * The get_project_settings answer for a checkout, read from its configuration file alone: every setting of SETTINGS in order with its effective value,
 * where a change of it is kept, and where the value came from, and the file's notes, unknown keys, diagnostics, and, for a Markdown configuration, the conversion preview.
 * A configuration that cannot be read throws its ConfigError, as every tool that reads the configuration refuses.
 */
export async function readProjectSettings(projectRoot: string): Promise<ProjectSettingsAnswer> {
  const { config, bytes } = await loadWorkflowConfig(projectRoot);
  return answerSettings(projectRoot, config, bytes, await storedSettings(projectRoot, config));
}

/**
 * The get_project_settings answer for a configuration read from the bytes of its files rather than from a checkout, such as a clone's commit: yaml and markdown are the bytes
 * of .prism/workflow.yaml and .prism/workflow.md there, or null, and record the workspace store's project-wide record, or null. Its branch is null.
 */
export async function readSettingsOfFiles({ yaml, markdown, record }: { yaml: Buffer | null; markdown: Buffer | null; record: ProjectRecord | null }): Promise<ProjectSettingsAnswer> {
  const { config, bytes } = workflowConfigOf(yaml, markdown);
  return answerSettings(null, config, bytes, { record: config.workspace.store === null ? null : record, revision: null });
}

/**
 * The .prism/workflow.yaml that converting a Markdown configuration's bytes writes, as update_project_settings' convert writes it, without writing anything:
 * { text, store }, store the project-wide changes the conversion gives the workspace store's record, which a configuration that names no store keeps in the file instead.
 * The person's own settings stay in the file's interaction key, since no checkout of theirs takes part. A conversion that cannot be made throws its refusal.
 */
export async function convertedConfigurationText({ markdown, record }: { markdown: Buffer; record: ProjectRecord | null }) {
  const { config, bytes } = workflowConfigOf(null, markdown);
  const hasStore = config.workspace.store !== null;
  const held = hasStore ? record : null;
  const { settings } = await answerSettings(null, config, bytes, { record: held, revision: null });
  try {
    const plan = planConversion({ config, markdown: markdown.toString("utf8"), definitions: SETTINGS, settings, record: held, hasStore, strict: true });
    return { text: conversionText(plan), store: plan.store };
  } catch (error) {
    if (error instanceof ConversionError) throw new ProjectSettingsError(error.code, error.message, error.data);
    throw error;
  }
}

// The store's project-wide record of a configuration that names a store: a YAML configuration reads its project-wide settings from it, so a store that cannot be read refuses,
// while a Markdown configuration keeps its own and only reports the record's revision.
async function storedSettings(projectRoot: string, config: WorkflowConfig): Promise<{ record: ProjectRecord | null; revision: string | null }> {
  if (config.workspace.store === null) return { record: null, revision: null };
  if (config.format === "yaml") return readProjectRecord(projectRoot);
  return readProjectRecord(projectRoot).catch(() => ({ record: null, revision: null }));
}

// The answer for a configuration read with its bytes and the store's record.
async function answerSettings(projectRoot: string | null, config: Awaited<ReturnType<typeof loadWorkflowConfig>>["config"], bytes: Buffer | null, stored: { record: ProjectRecord | null; revision: string | null }): Promise<ProjectSettingsAnswer> {
  const diagnostics = config.diagnostics.map(({ code, message }) => ({ code, message }));
  const hasStore = config.workspace.store !== null;
  const { components, sharedPaths } = componentValues(config, diagnostics);
  const markdownText = config.format === "markdown" && bytes ? markdownSections(bytes.toString("utf8")).lines : null;
  const settings: SettingAnswer[] = SETTINGS.map((definition) => {
    const kept = definition.kept === "project" && hasStore ? "store" : "repository";
    const answer = (value: Value, source: "file" | "default"): SettingAnswer => ({ key: definition.key, label: definition.label, description: definition.description, value, kept, source });
    const fallback = (): Value => definition.key === "storeSync" ? (config.workspace.sync ? "on" : "off") : Array.isArray(definition.default) ? [...definition.default] : definition.default as string | null;
    // With a store, project-wide settings come from the store, which the file's project key never overrides.
    if (definition.kept === "project" && hasStore && config.format === "yaml") {
      const record = stored.record;
      const value = record ? heldValue(definition, (key) => Object.hasOwn(record.settings, key) ? record.settings[key] : undefined) ?? null : null;
      return value === null ? answer(fallback(), "default") : { ...answer(value, "file"), source: "store" };
    }
    if (definition.kind === "components") return declaresComponents(config, "components") || components === null ? answer(components, "file") : answer([], "default");
    if (definition.kind === "runtimeDependencies") {
      // Only a YAML configuration records runtime dependencies; a Markdown one has no form for them.
      const held = config.format === "yaml" ? yamlValue(config.yaml!.data, definition.key) : undefined;
      if (!Array.isArray(held) || !held.length) return answer([], held === undefined || held === null ? "default" : "file");
      return answer(held.map(({ component, dependsOn, file, evidence }: RuntimeDependency) => ({ component, dependsOn, file, evidence })), "file");
    }
    if (definition.kind === "sharedPaths") return declaresComponents(config, "sharedPaths") || sharedPaths === null ? answer(sharedPaths, "file") : answer([], "default");
    if (definition.kind === "path") {
      const key = definition.key.slice("paths.".length) as PathKey;
      return config.configured.includes(key) ? answer(config.paths[key], "file") : answer(fallback(), "default");
    }
    if (definition.kind === "list" || definition.kind === "choice") {
      let given: Value | undefined;
      if (config.format === "yaml") {
        // A YAML null clears the setting, so its default applies.
        given = heldValue(definition, (key) => yamlValue(config.yaml!.data, key)) ?? undefined;
        if (definition.kind === "choice" && typeof given === "string" && !definition.options!.includes(given)) given = undefined;
      } else if (config.format === "markdown") {
        const value = markdownLine(config, definition);
        given = value === undefined ? undefined : definition.kind === "list" ? listFromText(value) : trackerKind(value);
      }
      return given === undefined || given === null ? answer(fallback(), given === null ? "file" : "default") : answer(given, "file");
    }
    let given: string | null | undefined;
    if (config.format === "yaml") {
      const value = yamlValue(config.yaml!.data, definition.key);
      // A YAML null clears the setting, so its default applies.
      given = value === undefined || value === null ? undefined : typeof value === "string" ? value : null;
      if (typeof given === "string") given = definition.kind === "text" ? textValue(given.split(/\r?\n/)) : isNone(given) ? null : given.trim();
    } else if (config.format === "markdown") {
      if (definition.kind === "text") {
        const lines = markdownText ? sectionOf(markdownText, definition.section) : undefined;
        given = lines === undefined ? undefined : textValue(lines);
      } else {
        const value = markdownLine(config, definition);
        given = value === undefined ? undefined : isNone(value) ? null : value.trim();
      }
    }
    if (definition.kind === "switch") {
      if (typeof given !== "string" || !/^(on|off)$/i.test(given)) return answer(fallback(), "default");
      return answer(definition.key === "storeSync" ? (config.workspace.sync ? "on" : "off") : given.toLowerCase(), "file");
    }
    if (given === undefined) return answer(fallback(), "default");
    if (definition.key === "store" && typeof given === "string") given = addressWithoutCredentials(given);
    return answer(given, "file");
  });
  const conversion = config.format === "markdown" ? conversionPreview(config, settings, bytes!.toString("utf8"), hasStore, stored.record) : null;
  return {
    format: config.format,
    file: config.file,
    branch: projectRoot === null ? null : await currentBranch(projectRoot),
    revision: { repository: bytes ? revisionOf(bytes) : null, store: stored.revision },
    settings,
    notes: config.format === "yaml" ? config.yaml!.notes : [],
    unknownKeys: config.format === "yaml" ? config.yaml!.unknownKeys : [],
    diagnostics,
    conversion
  };
}

// What converting a Markdown configuration would write, as planConversion plans it without writing anything: the keys for the file, the keys for the store,
// the personal settings it would adopt, and the number of notes entries. The preview leaves out components that a convert would refuse.
function conversionPreview(config: WorkflowConfig, settings: SettingAnswer[], markdown: string, hasStore: boolean, record: ProjectRecord | null) {
  const plan = planConversion({ config, markdown, definitions: SETTINGS, settings, record, hasStore, strict: false });
  return {
    offered: true as const,
    repository: plan.repository,
    store: plan.store.map((change) => change.key),
    personal: Object.keys(plan.personal),
    notes: plan.notes.length
  };
}

export class ProjectSettingsError extends Error {
  declare code: string;
  declare data: Record<string, unknown>;
  constructor(code: string, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.name = "ProjectSettingsError";
    this.code = code;
    this.data = data;
  }
}

type Revision = { repository: string | null; store: string | null };
type Operation = { op: "set"; key: string; value: unknown } | { op: "convert" };

const isRevision = (value: any): value is Revision => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).every((key) => key === "repository" || key === "store")
  && ["repository", "store"].every((key) => value[key] === null || typeof value[key] === "string");

// The update's own form: an expected revision, and either set operations or one convert standing alone.
function checkedRequest(expectedRevision: unknown, operations: unknown): { expected: Revision; operations: Operation[] } {
  const invalid = (message: string) => new ProjectSettingsError("validation_failed", message);
  if (!isRevision(expectedRevision)) throw invalid("expectedRevision must be { repository, store } as get_project_settings last answered it.");
  if (!Array.isArray(operations) || operations.length === 0) throw invalid("operations must list one or more set operations, or exactly one convert.");
  for (const operation of operations) {
    const keys = operation !== null && typeof operation === "object" ? Object.keys(operation) : [];
    const set = operation?.op === "set" && typeof operation.key === "string" && Object.hasOwn(operation, "value") && keys.every((key) => ["op", "key", "value"].includes(key));
    const convert = operation?.op === "convert" && keys.length === 1;
    if (!set && !convert) throw invalid("Each operation is { op: \"set\", key, value } or { op: \"convert\" }.");
  }
  if (operations.some((operation) => operation.op === "convert") && operations.length > 1) throw invalid("A convert stands alone in its update.");
  return { expected: { repository: expectedRevision.repository ?? null, store: expectedRevision.store ?? null }, operations };
}

// A configuration file or its folder that is a symbolic link, or not a regular file or folder, is never written through.
async function checkFileSafe(projectRoot: string) {
  const unsafe = () => new ProjectSettingsError("config_file_unsafe", `Prism writes ${YAML_CONFIG_FILE} only as a regular file in a regular .prism folder of the checkout.`);
  const folder = await lstat(path.join(projectRoot, ".prism")).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
  if (folder && (folder.isSymbolicLink() || !folder.isDirectory())) throw unsafe();
  const file = await lstat(path.join(projectRoot, ".prism", "workflow.yaml")).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
  if (file && (file.isSymbolicLink() || !file.isFile())) throw unsafe();
}

// The YAML data with a value set at a dotted key, creating the mappings above it, as the edit writes it; a null value for a key the data lacks changes nothing.
function withValue(data: Record<string, any>, keyPath: readonly string[], value: EditValue) {
  let holder: Record<string, any> = data;
  for (const [index, part] of keyPath.entries()) {
    const last = index === keyPath.length - 1;
    if (last) {
      if (value === null && !Object.hasOwn(holder, part)) return;
      holder[part] = structuredClone(value);
      return;
    }
    if (!Object.hasOwn(holder, part) || holder[part] === null || typeof holder[part] !== "object") {
      if (value === null) return;
      holder[part] = {};
    }
    holder = holder[part];
  }
}

/**
 * The text of a YAML configuration after checked changes, which changes only the bytes of the changed values and reads back as exactly the data with them:
 * before is the file's text and data what it reads as. Refuses setting_invalid when the configuration the changes produce breaks the schema or its components' rules,
 * and config_edit_unsupported when a value cannot be written so that the file reads back as the change.
 */
export function editedYamlText(before: string, data: Record<string, any>, fileChanges: { definition: SettingDefinition; value: EditValue }[]) {
  const expected: Record<string, any> = structuredClone(data);
  for (const { definition, value } of fileChanges) withValue(expected, definition.key.split("."), value);
  checkConfiguration(expected, fileChanges.map(({ definition }) => definition));
  const edit = (safe: boolean) => {
    let edited = before;
    for (const { definition, value } of fileChanges) edited = editYamlValue(edited, definition.key.split("."), value, { key: definition.key, safe });
    return edited;
  };
  const readsBack = (edited: string) => { try { return isDeepStrictEqual(parseYamlConfig(edited).data, expected); } catch { return false; } };
  let text: string;
  try {
    text = edit(false);
    if (!readsBack(text)) text = edit(true);
  } catch (error) {
    if (error instanceof YamlEditError) throw new ProjectSettingsError(error.code, error.message, { key: error.key, line: error.line });
    throw error;
  }
  if (!readsBack(text)) {
    const key = fileChanges[0].definition.key;
    throw new ProjectSettingsError("config_edit_unsupported", `Prism cannot write ${key} into ${YAML_CONFIG_FILE} so that the file reads back as the change; change it by hand (config_edit_unsupported).`, { key, line: null });
  }
  return text;
}

/**
 * Apply update_project_settings operations to a checkout, all or none: { op: "set", key, value } operations, or one { op: "convert" }.
 * Each set writes a code-bound setting, or a project-wide one in a project without a store, into .prism/workflow.yaml by replacing only the changed value's bytes,
 * creating the file with schemaVersion 1 when the checkout has no configuration, and a project-wide setting of a project with a store into the store's record, with via in its history.
 * Answers the get_project_settings answer after the change, plus written { repository, store }.
 * Refusals, which change nothing: settings_changed with data.revision, setting_unknown with data.key, setting_invalid with data.key and data.rule, conversion_required,
 * conversion_not_needed, and config_edit_unsupported with data.key and data.line.
 */
export async function updateProjectSettings(projectRoot: string, { expectedRevision, operations }: { expectedRevision: unknown; operations: unknown }, { via = "agent" }: { via?: "agent" | "review-app" } = {}) {
  const request = checkedRequest(expectedRevision, operations);
  await checkFileSafe(projectRoot);
  const target = path.join(projectRoot, ".prism", "workflow.yaml");
  await mkdir(path.dirname(target), { recursive: true });
  const makeError = (code: string, message: string) => new ProjectSettingsError(code, message);
  return withArtifactLock(target, () => withFileLock(target, async () => {
    const { config, bytes } = await loadWorkflowConfig(projectRoot);
    const stored = await storedSettings(projectRoot, config);
    const current: Revision = { repository: bytes ? revisionOf(bytes) : null, store: stored.revision };
    const changed = (revision: Revision) => new ProjectSettingsError("settings_changed", "The settings changed since get_project_settings answered them; read them again and repeat the change.", { revision });
    if (current.repository !== request.expected.repository || current.store !== request.expected.store) throw changed(current);
    if (request.operations[0].op === "convert") {
      if (config.format !== "markdown") throw new ProjectSettingsError("conversion_not_needed", `The configuration is not Markdown, so there is nothing to convert${config.format === "yaml" ? `; it is already ${YAML_CONFIG_FILE}` : ""}.`);
      return convert(projectRoot, config, bytes!, current, via, changed);
    }
    const sets = request.operations as { op: "set"; key: string; value: unknown }[];
    for (const operation of sets) {
      if (!SETTINGS.some((definition) => definition.key === operation.key)) throw new ProjectSettingsError("setting_unknown", `${operation.key} is not a Prism setting; get_project_settings lists every setting by its key.`, { key: operation.key });
    }
    if (config.format === "markdown") throw new ProjectSettingsError("conversion_required", `The configuration is ${config.file}, which Prism does not edit; convert it to ${YAML_CONFIG_FILE} first with { op: "convert" }.`);
    const hasStore = config.workspace.store !== null;
    const fileChanges: { definition: SettingDefinition; value: EditValue }[] = [];
    const storeChanges: { key: string; value: StoredValue }[] = [];
    const checked = new Map<string, EditValue>();
    for (const operation of sets) {
      const definition = SETTINGS.find((item) => item.key === operation.key)!;
      const value = checkSetting(definition, operation.value);
      checked.set(definition.key, value);
      if (definition.kept === "project" && hasStore) storeChanges.push({ key: definition.key, value: value as StoredValue });
      else fileChanges.push({ definition, value });
    }
    // A change of the tracker's kind or address checks the address against the kind that the settings hold after the change.
    if (checked.has("project.tracker.kind") || checked.has("project.tracker.address")) {
      const held = (key: string) => {
        if (checked.has(key)) return checked.get(key);
        const definition = SETTINGS.find((item) => item.key === key)!;
        const record = stored.record;
        if (hasStore && config.format === "yaml") return record ? heldValue(definition, (name) => Object.hasOwn(record.settings, name) ? record.settings[name] : undefined) ?? null : null;
        return heldValue(definition, (name) => yamlValue(config.format === "yaml" ? config.yaml!.data : {}, name)) ?? null;
      };
      checkTracker(SETTINGS.find((item) => item.key === "project.tracker.address")!, held("project.tracker.kind"), held("project.tracker.address"));
    }
    // A kind that is set replaces the legacy system text where it is held, so a cleared kind is not read from that text again.
    if (checked.has("project.tracker.kind")) {
      if (hasStore && config.format === "yaml") {
        if (stored.record && Object.hasOwn(stored.record.settings, LEGACY_SYSTEM.key)) storeChanges.push({ key: LEGACY_SYSTEM.key, value: null });
      } else if (config.format === "yaml" && yamlValue(config.yaml!.data, LEGACY_SYSTEM.key) !== undefined) {
        fileChanges.push({ definition: LEGACY_SYSTEM, value: null });
      }
    }
    const before = bytes ? bytes.toString("utf8") : `schemaVersion: 1\n`;
    const text = fileChanges.length ? editedYamlText(before, config.format === "yaml" ? config.yaml!.data : { schemaVersion: 1 }, fileChanges) : before;
    const repositoryWritten = fileChanges.length > 0 && (bytes === null || text !== before);
    let previous: Buffer | null | undefined;
    if (storeChanges.length) {
      previous = (await writeProjectRecord(projectRoot, { expectedRevision: current.store, changes: storeChanges, via, stale: (revision) => changed({ repository: current.repository, store: revision }) })).before;
    }
    if (repositoryWritten) {
      try { await writeAtomically(target, text); }
      catch (error) {
        if (previous !== undefined) await restoreProjectRecord(projectRoot, previous);
        throw error;
      }
    }
    return { ...await readProjectSettings(projectRoot), written: { repository: repositoryWritten, store: storeChanges.length > 0 } };
  }, makeError));
}

// A convert of a Markdown configuration: the plan reads the store's record itself, so a store that cannot be read refuses rather than overwrite what it holds,
// and an invalid component declaration refuses with its component refusal before anything is written.
async function convert(projectRoot: string, config: WorkflowConfig, bytes: Buffer, current: Revision, via: "agent" | "review-app", changed: (revision: Revision) => Error) {
  const markdown = bytes.toString("utf8");
  const hasStore = config.workspace.store !== null;
  const record = hasStore ? (await readProjectRecord(projectRoot)).record : null;
  const before = await answerSettings(projectRoot, config as Awaited<ReturnType<typeof loadWorkflowConfig>>["config"], bytes, { record, revision: current.store });
  const plan = planConversion({ config, markdown, definitions: SETTINGS, settings: before.settings, record, hasStore, strict: true });
  try {
    const { store } = await convertConfiguration(projectRoot, plan, { expectedStore: current.store, via, stale: (revision) => changed({ repository: current.repository, store: revision }) });
    return { ...await readProjectSettings(projectRoot), written: { repository: true, store } };
  } catch (error) {
    if (error instanceof ConversionError) throw new ProjectSettingsError(error.code, error.message, error.data);
    throw error;
  }
}
