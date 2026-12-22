import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ComponentError, readComponents } from "./components.mjs";
import { type ProjectRecord, type StoredValue } from "./project-settings-store.mjs";
import { changedItems, type ComponentChange } from "./component-changes.mjs";
import { convertedConfigurationText, editedYamlText, ProjectSettingsError, readProjectSettings, readSettingsOfFiles, SETTINGS, updateProjectSettings, type SettingDefinition } from "./project-settings.mjs";
import { checkSetting, SettingError } from "./setting-rules.mjs";
import { markdownSections, parseWorkflowConfig, parseYamlConfig } from "./workflow-config.mjs";
import type { EditValue } from "./yaml-edit.mjs";

// The configuration files that a settings save commits through Prism's own clone of a repository, and the changes it plans for them:
// a YAML configuration's changed values, changing only their bytes; a Markdown configuration's sections, or its conversion to YAML; and a new YAML file for a repository without one.
// Nothing here runs Git or touches a checkout of the person's.

/** The configuration files that a save writes, commits, and removes, relative to the repository root, and no other. */
export const CONFIG_FILES = Object.freeze({ yaml: ".prism/workflow.yaml", markdown: ".prism/workflow.md" });

/** A checkout's id: the first 16 hexadecimal digits of the SHA-256 of its real path, which is how the session server's settings read names a checkout. */
export const checkoutId = (root: string) => createHash("sha256").update(root).digest("hex").slice(0, 16);

/** The code-bound settings that the workspace settings window changes in a repository, in the settings' order; runtime dependencies are left out, since agents record them, and a save keeps them as they are. */
export const REPOSITORY_KEYS = Object.freeze(["verification", "components"]);
const definitionOf = (key: string) => SETTINGS.find((item) => item.key === key)!;

/** What a save writes for one repository: each file's new text, or null for a file it removes, the commit message, and the project-wide changes a conversion hands the store. */
export interface PlannedSave {
  files: { path: string; content: string | null }[];
  message: string;
  store: { key: string; value: StoredValue }[];
}

// A text setting's lines from the first non-blank line to the last, as a Markdown section gives it, or null when it holds none.
function trimmedText(value: string | null) {
  if (value === null) return null;
  const lines = value.split(/\r?\n/);
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start += 1;
  while (end > start && lines[end - 1].trim() === "") end -= 1;
  return start === end ? null : lines.slice(start, end).join("\n");
}

// A value as the settings answer gives it, for comparing a request's value with the one the configuration holds.
function answerValue(key: string, value: unknown) {
  if (key === "components") return value === null ? [] : (value as any[]).map((item) => ({ name: item.name, folder: item.folder, testCommand: typeof item.testCommand === "string" && item.testCommand.trim() !== "" ? item.testCommand : null }));
  return trimmedText(value as string | null);
}

// The lines of a Markdown file with the heading line of each section and whether a line sits in a fence, as the configuration reader walks them.
function markdownLines(markdown: string) {
  let fence: string | null = null;
  return markdown.split("\n").map((text) => {
    const marker = text.replace(/\r$/, "").trim().match(/^(`{3,}|~{3,})/);
    const inFence = fence !== null || marker !== null;
    if (marker) fence = fence === null ? marker[1][0] : fence === marker[1][0] ? null : fence;
    const bare = text.replace(/\r$/, "");
    const heading = !inFence ? /^##\s+(.+?)\s*#*\s*$/.exec(bare)?.[1].trim() ?? null : null;
    return { text, heading, closes: !inFence && (heading !== null || /^#\s/.test(bare)) };
  });
}

// The [start, end) range of a section's body below its heading, the heading the reader takes for the name: the exact one, else the first that matches without case.
function sectionRange(lines: ReturnType<typeof markdownLines>, name: string) {
  const headings = lines.map((line, index) => ({ heading: line.heading, index })).filter((item) => item.heading !== null);
  const found = headings.find((item) => item.heading === name) ?? headings.find((item) => item.heading!.toLowerCase() === name.toLowerCase());
  if (!found) return null;
  let end = found.index + 1;
  while (end < lines.length && !lines[end].closes) end += 1;
  return { heading: found.index, start: found.index + 1, end };
}

// A component's lines as a Markdown ## Components section declares it, without dependencies, which Prism works out itself.
const componentLines = (item: { name: string; folder: string; testCommand: string | null }) => [
  `- ${item.name}: ${item.folder}`,
  ...(item.testCommand ? [`  - Test command: ${item.testCommand}`] : [])
];

// A section's body replaced by the lines that body() gives for its old lines, changing no byte outside that body:
// the blank lines that end the old body stay as they were, and each new line ends as the file's first line does, CRLF or LF.
function replaceSection(markdown: string, name: string, body: (old: string[]) => string[]) {
  const lines = markdownLines(markdown);
  const range = sectionRange(lines, name);
  const texts = lines.map((line) => line.text);
  const cr = /^[^\n]*\r\n/.test(markdown) ? "\r" : "";
  const ended = (line: string) => (cr && !line.endsWith("\r") ? `${line}${cr}` : line);
  if (!range) {
    const added = body([]);
    if (!added.length) return markdown;
    const eol = `${cr}\n`;
    const base = markdown.replace(/(\r?\n)*$/, "");
    return `${base}${base ? eol + eol : ""}## ${name}${eol}${added.join(eol)}${eol}`;
  }
  const old = texts.slice(range.start, range.end);
  let blank = old.length;
  while (blank > 0 && old[blank - 1].trim() === "") blank -= 1;
  let trailing = old.slice(blank);
  const next = body(old).map(ended);
  // A body written where none was, right above the next heading, gets one blank line before it.
  if (next.length && range.end < texts.length && !trailing.length) trailing = [cr];
  return [...texts.slice(0, range.start), ...next, ...trailing, ...texts.slice(range.end)].join("\n");
}

/**
 * A Markdown configuration's text with code-bound values changed: verification as the body of ## Verification, and components as the component items of ## Components,
 * keeping its Shared paths line and every other line. The text must read back as the change, or the write is refused with config_edit_unsupported.
 */
export function editedMarkdownText(markdown: string, changes: { key: string; value: EditValue | unknown }[]) {
  let text = markdown;
  for (const { key, value } of changes) {
    if (key === "verification") {
      const lines = value === null ? [] : String(value).replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
      text = replaceSection(text, "Verification", () => lines);
    } else if (key === "components") {
      const items = answerValue("components", value) as any[];
      text = replaceSection(text, "Components", (old) => {
        // Every line but the component items and their nested items stays, and the components take the place of the first one.
        const kept: string[] = [];
        let at = -1;
        let inComponent = false;
        for (const line of old) {
          const top = /^-\s+(.*?)\s*$/.exec(line);
          if (top) {
            inComponent = !/^shared paths\s*(\(.*\))?\s*:/i.test(top[1]);
            if (inComponent) { if (at < 0) at = kept.length; continue; }
          } else if (inComponent && /^\s+-\s+/.test(line)) continue;
          else if (line.trim() !== "") inComponent = false;
          kept.push(line);
        }
        while (kept.length && kept.at(-1)!.trim() === "") kept.pop();
        const declared = items.flatMap(componentLines);
        if (at < 0) at = kept.length;
        return [...kept.slice(0, at), ...declared, ...kept.slice(at)];
      });
    }
  }
  const config = parseWorkflowConfig(text);
  const sections = [...markdownSections(text).lines];
  const section = (name: string) => (sections.find(([heading]) => heading === name) ?? sections.find(([heading]) => heading.toLowerCase() === name.toLowerCase()))?.[1] ?? null;
  for (const { key, value } of changes) {
    const expected = answerValue(key, value);
    let read: unknown;
    try {
      read = key === "components" ? answerValue("components", readComponents(config).declared) : trimmedText(section("Verification")?.join("\n") ?? null);
    } catch (error) {
      if (!(error instanceof ComponentError)) throw error;
      throw new SettingError(key, error.code, `${error.message} (${error.code})`);
    }
    if (!isDeepStrictEqual(read, expected)) throw new ProjectSettingsError("config_edit_unsupported", `Prism cannot write ${key} into .prism/workflow.md so that the file reads back as the change; change it by hand (config_edit_unsupported).`, { key, line: null });
  }
  return text;
}

/** Each requested value checked by its setting's rules, in the settings' order, as update_project_settings checks it; a value that breaks a rule throws SettingError. */
export function checkedRepositoryValues(settings: Record<string, unknown>) {
  return REPOSITORY_KEYS.filter((key) => Object.hasOwn(settings, key)).map((key) => ({ definition: definitionOf(key) as SettingDefinition, value: checkSetting(definitionOf(key), settings[key]), given: settings[key] }));
}

/**
 * What saving a repository's change writes, read from its configuration files at the default branch tip, or null when the change leaves them as they are:
 * yaml and markdown are those files' bytes there, or null; name and address are the repository's name and the workspace store's address; record is the store's project-wide record.
 * A YAML file gets its changed values; a Markdown file, with convert, its conversion and then the values, and without it the values in its sections;
 * and a repository without either gets a new .prism/workflow.yaml of schemaVersion 1, its name, the store's address, and the values.
 * A value that breaks a rule throws SettingError, and an edit that cannot be made throws ProjectSettingsError.
 */
export async function plannedSave({ name, address, yaml, markdown, record, settings, convert }: { name: string; address: string | null; yaml: Buffer | null; markdown: Buffer | null; record: ProjectRecord | null; settings: Record<string, unknown>; convert: boolean }): Promise<PlannedSave | null> {
  const values = checkedRepositoryValues(settings);
  const current = await readSettingsOfFiles({ yaml, markdown, record });
  const changed = values.filter(({ definition, given }) => !isDeepStrictEqual(answerValue(definition.key, given), answerValue(definition.key, current.settings.find((item) => item.key === definition.key)?.value ?? null)));
  const keys = changed.map(({ definition }) => definition.key).join(", ");
  if (current.format === "yaml") {
    if (!changed.length) return null;
    const before = yaml!.toString("utf8");
    const text = editedYamlText(before, parseYamlConfig(before).data, changed.map(({ definition, value }) => ({ definition, value })));
    return text === before ? null : { files: [{ path: CONFIG_FILES.yaml, content: text }], message: `Change Prism settings: ${keys}`, store: [] };
  }
  if (current.format === "markdown" && convert) {
    const converted = await convertedConfigurationText({ markdown: markdown!, record });
    const text = changed.length ? editedYamlText(converted.text, parseYamlConfig(converted.text).data, changed.map(({ definition, value }) => ({ definition, value }))) : converted.text;
    return { files: [{ path: CONFIG_FILES.yaml, content: text }, { path: CONFIG_FILES.markdown, content: null }], message: "Convert Prism settings to YAML", store: converted.store };
  }
  if (current.format === "markdown") {
    if (!changed.length) return null;
    const before = markdown!.toString("utf8");
    const text = editedMarkdownText(before, changed.map(({ definition, given }) => ({ key: definition.key, value: given })));
    return text === before ? null : { files: [{ path: CONFIG_FILES.markdown, content: text }], message: `Change Prism settings: ${keys}`, store: [] };
  }
  // A new file names the repository and the workspace's store first, so the repository reads its project-wide settings from that store.
  const named = [{ definition: definitionOf("repository"), value: name as EditValue }, ...(address ? [{ definition: definitionOf("store"), value: address as EditValue }] : [])];
  const text = editedYamlText("schemaVersion: 1\n", { schemaVersion: 1 }, [...named, ...changed.map(({ definition, value }) => ({ definition, value }))]);
  return { files: [{ path: CONFIG_FILES.yaml, content: text }], message: "Add Prism settings", store: [] };
}

/**
 * Write a started slice's component changes into the checkout's .prism/workflow.yaml as update_project_settings writes components, leaving the file uncommitted:
 * true when the file changed, false when it already declares every change. A Markdown configuration refuses with conversion_required, and changes nothing.
 */
export async function writeComponentChanges(projectRoot: string, slice: string, changes: ComponentChange[]) {
  const current = await readProjectSettings(projectRoot);
  if (current.format === "markdown") throw new ProjectSettingsError("conversion_required", `The slice ${slice} changes the components, which Prism writes into ${CONFIG_FILES.yaml} when it starts, and the configuration is ${CONFIG_FILES.markdown}, which Prism does not edit; convert it to ${CONFIG_FILES.yaml} first with update_project_settings { op: "convert" }, then start the slice again.`);
  const items = (answerValue("components", current.settings.find((item) => item.key === "components")?.value ?? null) as { name: string; folder: string; testCommand: string | null }[]);
  const repository = current.settings.find((item) => item.key === "repository")?.value;
  const next = changedItems(items, changes, typeof repository === "string" ? repository : "", (item) => item);
  if (isDeepStrictEqual(next, items)) return false;
  await updateProjectSettings(projectRoot, { expectedRevision: current.revision, operations: [{ op: "set", key: "components", value: next }] });
  return true;
}
