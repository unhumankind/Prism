// Generated from src/server/workflow/setting-resolutions.mts by scripts/native-build/compile.mjs.
import { randomBytes } from "node:crypto";
import { canonicalJson, MergeConflict, parseVersions } from "./record-merge.mjs";
import { readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
const SCHEMA_VERSION = 1;
const LOWEST_STRENGTH = "recorder-word";
const ENTRIES_KEPT = 50;
const SETTING_ID = /^setting-[0-9a-f]{16}$/;
const AUTONOMY_KEY = (initiative) => ({ kind: "setting", initiative, setting: "autonomy" });
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value ? value : null;
function checkoutParts(checkout) {
  if (typeof checkout !== "string") return { label: null, machine: null };
  const at = checkout.lastIndexOf(" on ");
  return at === -1 ? { label: text(checkout), machine: null } : { label: text(checkout.slice(0, at)), machine: text(checkout.slice(at + 4)) };
}
async function readAutonomyRecord(projectRoot, initiative) {
  try {
    const { bytes } = await readRecord(projectRoot, AUTONOMY_KEY(initiative));
    if (bytes === null) return { bytes: null, value: null };
    const value = parseStoreJson(bytes);
    return { bytes, value: isRecord(value) && value.schemaVersion === SCHEMA_VERSION && Array.isArray(value.entries) ? value : null };
  } catch {
    return { bytes: null, value: null };
  }
}
function readAutonomyBytes(bytes) {
  const value = parseStoreJson(bytes);
  if (!(isRecord(value) && value.schemaVersion === SCHEMA_VERSION && Array.isArray(value.entries))) throw new Error(`The autonomy record is not one of schemaVersion ${SCHEMA_VERSION} with entries.`);
  return value;
}
const autonomyContents = (record) => `${JSON.stringify({ ...record, schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries: record.entries.slice(-ENTRIES_KEPT) }, null, 2)}
`;
async function readAutonomyEntries(projectRoot, initiative) {
  const { value } = await readAutonomyRecord(projectRoot, initiative);
  return value ? value.entries.filter((entry) => isRecord(entry) && typeof entry.id === "string" && SETTING_ID.test(entry.id)) : [];
}
function agentAutonomyEntry(value, { quote = null, recordedBy }) {
  return quote === null ? { value, resolver: "agent", evidence: { reason: null }, recordedBy } : { value, resolver: "quoted-answer", evidence: { quote }, recordedBy };
}
function reviewAppAutonomyEntry(entry, machine) {
  return {
    value: entry?.after,
    resolver: "review-app",
    evidence: { entry: text(entry?.id), by: isRecord(entry?.by) ? entry.by : null },
    recordedBy: { machine, harness: null, checkout: checkoutParts(entry?.by?.checkout).label },
    at: text(entry?.at) ?? void 0
  };
}
async function appendAutonomyEntry(projectRoot, initiative, fields, { strict = true } = {}) {
  try {
    return await withRecordLock(projectRoot, AUTONOMY_KEY(initiative), async () => {
      const { bytes, value } = await readAutonomyRecord(projectRoot, initiative);
      if (bytes !== null && value === null) throw new Error("The initiative's autonomy record is not one this release of Prism can read, so Prism keeps it as it is and writes nothing over it.");
      const entry = {
        id: `setting-${randomBytes(8).toString("hex")}`,
        value: fields.value,
        resolver: fields.resolver,
        evidence: fields.evidence,
        strength: LOWEST_STRENGTH,
        identity: null,
        recordedBy: fields.recordedBy,
        at: fields.at ?? (/* @__PURE__ */ new Date()).toISOString()
      };
      const entries = [...value?.entries ?? [], entry].slice(-ENTRIES_KEPT);
      const contents = `${JSON.stringify({ ...value ?? {}, schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries }, null, 2)}
`;
      await writeRecord(projectRoot, AUTONOMY_KEY(initiative), contents);
      Object.defineProperty(entry, "previous", { value: bytes, enumerable: false });
      Object.defineProperty(entry, "written", { value: contents, enumerable: false });
      return entry;
    });
  } catch (caught) {
    if (strict) throw caught;
    return null;
  }
}
async function undoAutonomyEntry(projectRoot, initiative, written) {
  const contents = written?.written;
  if (typeof contents !== "string") return;
  await withRecordLock(projectRoot, AUTONOMY_KEY(initiative), async () => {
    const { bytes } = await readRecord(projectRoot, AUTONOMY_KEY(initiative));
    if (bytes === null || !bytes.equals(Buffer.from(contents, "utf8"))) return;
    if (written.previous) await writeRecord(projectRoot, AUTONOMY_KEY(initiative), written.previous.toString("utf8"));
    else await removeRecord(projectRoot, AUTONOMY_KEY(initiative));
  });
}
function settingResolutionOf(state, entries) {
  const value = isRecord(state?.settings) ? text(state.settings.autonomy) : null;
  if (value === null) return null;
  const mark = isRecord(state?.personSettings) && isRecord(state.personSettings.autonomy) ? state.personSettings.autonomy : null;
  const inForce = mark ? entries.findLast((entry) => entry.resolver === "review-app" && entry.value === value && isRecord(entry.evidence) && text(entry.evidence.entry) !== null && entry.evidence.entry === mark.entry) : entries.at(-1)?.value === value ? entries.at(-1) : void 0;
  if (inForce) return { ...inForce, recorded: true };
  const base = { id: null, value, strength: LOWEST_STRENGTH, identity: null, recorded: false };
  if (mark) {
    const entry = (Array.isArray(state.history) ? state.history : []).find((item) => isRecord(item) && item.id === mark.entry) ?? null;
    const author = isRecord(entry?.by) ? entry.by : null;
    return { ...base, resolver: "review-app", evidence: { entry: text(mark.entry), by: author }, recordedBy: { machine: checkoutParts(author?.checkout).machine, harness: null, checkout: null }, at: text(entry?.at) };
  }
  return { ...base, resolver: "agent", evidence: { reason: null }, recordedBy: { machine: null, harness: null, checkout: null }, at: null };
}
function earlierEntry(left, right) {
  const [l, r] = [String(left?.at ?? ""), String(right?.at ?? "")];
  if (l !== r) return l < r ? left : right;
  return canonicalJson(left) <= canonicalJson(right) ? left : right;
}
const entryOrder = (left, right) => {
  const [l, r] = [String(left.at ?? ""), String(right.at ?? "")];
  if (l !== r) return l < r ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
};
function mergeAutonomyRecord(versions) {
  try {
    const parsed = parseVersions(versions, () => ({ schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries: [] }));
    const sides = [parsed.local, parsed.upstream];
    if (sides.some((side) => !isRecord(side) || !Array.isArray(side.entries))) throw new MergeConflict("A version of the autonomy record has no list of entries.");
    if ([parsed.base, ...sides].some((side) => !isRecord(side) || side.schemaVersion !== SCHEMA_VERSION)) throw new MergeConflict(`A version of the autonomy record is not of schemaVersion ${SCHEMA_VERSION}, so this release of Prism keeps it as it is and writes no merge over it.`);
    const entries = /* @__PURE__ */ new Map();
    for (const side of sides) for (const entry of side.entries) {
      if (!isRecord(entry) || typeof entry.id !== "string") throw new MergeConflict("An autonomy entry has no id.");
      const held = entries.get(entry.id);
      entries.set(entry.id, held ? earlierEntry(held, entry) : entry);
    }
    const merged = { schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries: [...entries.values()].sort(entryOrder).slice(-ENTRIES_KEPT) };
    return { contents: `${JSON.stringify(merged, null, 2)}
` };
  } catch (caught) {
    return { conflict: caught instanceof MergeConflict ? caught.message : `The autonomy record versions could not be merged: ${caught.message}` };
  }
}
export {
  agentAutonomyEntry,
  appendAutonomyEntry,
  autonomyContents,
  checkoutParts,
  mergeAutonomyRecord,
  readAutonomyBytes,
  readAutonomyEntries,
  reviewAppAutonomyEntry,
  settingResolutionOf,
  undoAutonomyEntry
};
