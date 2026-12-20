// Generated from src/server/workflow/project-settings-store.mts by scripts/native-build/compile.mjs.
import { createHash } from "node:crypto";
import { readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { readWorkflowConfig, withProjectValues } from "./workflow-config.mjs";
const KEY = { kind: "project-settings" };
const HISTORY_LIMIT = 500;
class ProjectRecordError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ProjectRecordError";
    this.code = code;
  }
}
const revisionOf = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
function parse(bytes) {
  let value;
  try {
    value = parseStoreJson(bytes.toString("utf8"));
  } catch {
    throw new ProjectRecordError("project_settings_invalid", "The record store's project-wide settings record is not valid JSON, so Prism neither reads nor changes it.");
  }
  const settings = value?.settings;
  if (value === null || typeof value !== "object" || settings === null || typeof settings !== "object" || Array.isArray(settings) || !Object.values(settings).every((item) => typeof item === "string" || Array.isArray(item) && item.every((entry) => typeof entry === "string"))) {
    throw new ProjectRecordError("project_settings_invalid", "The record store's project-wide settings record does not hold a settings mapping of strings and lists of strings, so Prism neither reads nor changes it.");
  }
  return { settings: { ...settings }, history: Array.isArray(value.history) ? value.history : [] };
}
const parseProjectRecord = (bytes) => parse(bytes);
function projectRecordContents(record) {
  const sorted = Object.fromEntries(Object.entries(record.settings).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0));
  return `${JSON.stringify({ version: 1, settings: sorted, history: record.history }, null, 2)}
`;
}
async function readProjectRecord(projectRoot) {
  const { bytes } = await readRecord(projectRoot, KEY);
  if (!bytes) return { record: null, revision: null };
  return { record: parse(bytes), revision: revisionOf(bytes) };
}
async function writeProjectRecord(projectRoot, { expectedRevision, changes, via, stale }) {
  return withRecordLock(projectRoot, KEY, async () => {
    const { bytes } = await readRecord(projectRoot, KEY);
    const revision = bytes ? revisionOf(bytes) : null;
    if (revision !== expectedRevision) throw stale(revision);
    const record = bytes ? parse(bytes) : { settings: {}, history: [] };
    const at = (/* @__PURE__ */ new Date()).toISOString();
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
async function restoreProjectRecord(projectRoot, before) {
  await withRecordLock(projectRoot, KEY, () => before === null ? removeRecord(projectRoot, KEY) : writeRecord(projectRoot, KEY, before));
}
async function readEffectiveWorkflowConfig(projectRoot) {
  const config = await readWorkflowConfig(projectRoot);
  if (config.format !== "yaml" || config.workspace.store === null) return config;
  const stored = await readProjectRecord(projectRoot).catch(() => null);
  return withProjectValues(config, stored?.record?.settings);
}
export {
  ProjectRecordError,
  parseProjectRecord,
  projectRecordContents,
  readEffectiveWorkflowConfig,
  readProjectRecord,
  restoreProjectRecord,
  writeProjectRecord
};
