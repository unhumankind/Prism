import { createHash } from "node:crypto";
import { readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { readWorkflowConfig, withProjectValues } from "./workflow-config.mjs";

// The project-wide settings of a workspace, kept once in its record store as one record for every repository and branch, which store sync carries to every machine.
// The record holds each set value by its setting key, a text or, for a list setting, a list of texts, and the history of its changes; its revision is the SHA-256 of its bytes, so every write changes it.

const KEY = { kind: "project-settings" } as const;
const HISTORY_LIMIT = 500;

/** A setting's value in the record: a text, a list of texts for a list setting, or null. */
export type StoredValue = string | string[] | null;
export interface ProjectRecordChange { key: string; before: StoredValue; after: StoredValue; at: string; via: "agent" | "review-app" }
export interface ProjectRecord { settings: Record<string, string | string[]>; history: ProjectRecordChange[] }

export class ProjectRecordError extends Error {
  declare code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ProjectRecordError";
    this.code = code;
  }
}

const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

// A record read from its bytes; a damaged record is refused rather than replaced, so a write never takes away what another machine wrote.
function parse(bytes: Buffer): ProjectRecord {
  let value: any;
  try { value = parseStoreJson(bytes.toString("utf8")); }
  catch { throw new ProjectRecordError("project_settings_invalid", "The record store's project-wide settings record is not valid JSON, so Prism neither reads nor changes it."); }
  const settings = value?.settings;
  if (value === null || typeof value !== "object" || settings === null || typeof settings !== "object" || Array.isArray(settings) || !Object.values(settings).every((item) => typeof item === "string" || (Array.isArray(item) && item.every((entry) => typeof entry === "string")))) {
    throw new ProjectRecordError("project_settings_invalid", "The record store's project-wide settings record does not hold a settings mapping of strings and lists of strings, so Prism neither reads nor changes it.");
  }
  return { settings: { ...settings }, history: Array.isArray(value.history) ? value.history : [] };
}

/** The project-wide settings record that bytes hold; throws for a record that Prism neither reads nor changes. */
export const parseProjectRecord = (bytes: Buffer) => parse(bytes);

/** The bytes that the project-wide settings record is written as, its settings sorted by key. */
export function projectRecordContents(record: ProjectRecord) {
  const sorted = Object.fromEntries(Object.entries(record.settings).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0));
  return `${JSON.stringify({ version: 1, settings: sorted, history: record.history }, null, 2)}\n`;
}

/** The store's project-wide record: { record, revision }, or { record: null, revision: null } when the store holds none. */
export async function readProjectRecord(projectRoot: string): Promise<{ record: ProjectRecord | null; revision: string | null }> {
  const { bytes } = await readRecord(projectRoot, KEY);
  if (!bytes) return { record: null, revision: null };
  return { record: parse(bytes), revision: revisionOf(bytes) };
}

/**
 * Change the store's project-wide record under its lock: check that its revision is still expected, then set each change, null clearing the key,
 * and record each change's key, the value before and after, the time, and via in the record's history. The write is scheduled for store sync as every record write is.
 * A revision that changed meanwhile throws stale with the current revision. Answers { revision, before }, the new revision and the bytes the record held before, or null.
 */
export async function writeProjectRecord(projectRoot: string, { expectedRevision, changes, via, stale }: { expectedRevision: string | null; changes: { key: string; value: StoredValue }[]; via: "agent" | "review-app"; stale: (revision: string | null) => Error }) {
  return withRecordLock(projectRoot, KEY, async () => {
    const { bytes } = await readRecord(projectRoot, KEY);
    const revision = bytes ? revisionOf(bytes) : null;
    if (revision !== expectedRevision) throw stale(revision);
    const record = bytes ? parse(bytes) : { settings: {}, history: [] };
    const at = new Date().toISOString();
    for (const { key, value } of changes) {
      const before = Object.hasOwn(record.settings, key) ? record.settings[key] : null;
      if (value === null) delete record.settings[key];
      else record.settings[key] = Array.isArray(value) ? [...value] : value;
      record.history.push({ key, before, after: value, at, via });
    }
    record.history = record.history.slice(-HISTORY_LIMIT);
    const contents = projectRecordContents(record);
    await writeRecord(projectRoot, KEY, contents);
    return { revision: revisionOf(Buffer.from(contents)), before: bytes };
  });
}

/** Put back the bytes the record held before a write, or remove it when it held none, so an update whose file write failed leaves the store as it was. */
export async function restoreProjectRecord(projectRoot: string, before: Buffer | null) {
  await withRecordLock(projectRoot, KEY, () => before === null ? removeRecord(projectRoot, KEY) : writeRecord(projectRoot, KEY, before));
}

/** A checkout's configuration with a YAML configuration's project-wide settings read from the store's record, for readers such as run statistics. */
export async function readEffectiveWorkflowConfig(projectRoot: string) {
  const config = await readWorkflowConfig(projectRoot);
  if (config.format !== "yaml" || config.workspace.store === null) return config;
  // A store that cannot be read leaves each project-wide setting at its default, as a store without a record does.
  const stored = await readProjectRecord(projectRoot).catch(() => null);
  return withProjectValues(config, stored?.record?.settings);
}
