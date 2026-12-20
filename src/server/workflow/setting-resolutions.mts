import { randomBytes } from "node:crypto";
import { canonicalJson, MergeConflict, parseVersions } from "./record-merge.mjs";
import { readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";

// Who set an initiative's autonomy: each change of it appends one entry to the initiative's autonomy record, beside the coordination state and never a field of it,
// because earlier releases refuse a state that holds a field they do not know. An entry names its resolver and evidence as a gate's resolution does,
// so a policy resolution names the entry that put its autonomy in force, and an initiative without an entry in force reads who set it from its state, derived.

const SCHEMA_VERSION = 1;
const LOWEST_STRENGTH = "recorder-word";
const ENTRIES_KEPT = 50;
const SETTING_ID = /^setting-[0-9a-f]{16}$/;
const AUTONOMY_KEY = (initiative: string) => ({ kind: "setting", initiative, setting: "autonomy" });

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: any) => (typeof value === "string" && value ? value : null);

/** An author's checkout reads "<repository>/<branch> on <host>": the label before the last " on ", the host after it. */
export function checkoutParts(checkout: any) {
  if (typeof checkout !== "string") return { label: null, machine: null };
  const at = checkout.lastIndexOf(" on ");
  return at === -1 ? { label: text(checkout), machine: null } : { label: text(checkout.slice(0, at)), machine: text(checkout.slice(at + 4)) };
}

// The autonomy record as written, or null when it is missing, unreadable, or of another schema.
async function readAutonomyRecord(projectRoot: string, initiative: string) {
  try {
    const { bytes } = await readRecord(projectRoot, AUTONOMY_KEY(initiative));
    if (bytes === null) return { bytes: null, value: null };
    const value = parseStoreJson(bytes);
    return { bytes, value: isRecord(value) && value.schemaVersion === SCHEMA_VERSION && Array.isArray(value.entries) ? value : null };
  } catch {
    return { bytes: null, value: null };
  }
}

/** The autonomy record that bytes hold, as this release reads one; throws an Error when it is no record of this release's schema. */
export function readAutonomyBytes(bytes: Buffer | string) {
  const value = parseStoreJson(bytes);
  if (!(isRecord(value) && value.schemaVersion === SCHEMA_VERSION && Array.isArray(value.entries))) throw new Error(`The autonomy record is not one of schemaVersion ${SCHEMA_VERSION} with entries.`);
  return value;
}

/** The bytes that an autonomy record is written as. */
export const autonomyContents = (record: any) => `${JSON.stringify({ ...record, schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries: record.entries.slice(-ENTRIES_KEPT) }, null, 2)}\n`;

/** The autonomy entries an initiative's settings record holds, newest last, or none when it has no readable record. */
export async function readAutonomyEntries(projectRoot: string, initiative: string) {
  const { value } = await readAutonomyRecord(projectRoot, initiative);
  return value ? value.entries.filter((entry: any) => isRecord(entry) && typeof entry.id === "string" && SETTING_ID.test(entry.id)) : [];
}

/** The entry of an agent's change of autonomy: its own word, or the person's words it quoted where no review app is reachable. */
export function agentAutonomyEntry(value: string, { quote = null, recordedBy }: { quote?: string | null; recordedBy: any }) {
  return quote === null
    ? { value, resolver: "agent", evidence: { reason: null }, recordedBy }
    : { value, resolver: "quoted-answer", evidence: { quote }, recordedBy };
}

/** The entry of the review app's autonomy action, with its history entry and author, recorded on this machine with no harness. */
export function reviewAppAutonomyEntry(entry: any, machine: string | null) {
  return {
    value: entry?.after,
    resolver: "review-app",
    evidence: { entry: text(entry?.id), by: isRecord(entry?.by) ? entry.by : null },
    recordedBy: { machine, harness: null, checkout: checkoutParts(entry?.by?.checkout).label },
    at: text(entry?.at) ?? undefined
  };
}

/**
 * Appends one entry for a change of an initiative's autonomy, keeping the newest 50, and returns it with what undoAutonomyEntry needs to take it back.
 * A record that this release cannot read is refused, so no write replaces it; strict false returns null instead of throwing, for a review app action that must not fail for it.
 */
export async function appendAutonomyEntry(projectRoot: string, initiative: string, fields: any, { strict = true }: { strict?: boolean } = {}) {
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
        at: fields.at ?? new Date().toISOString()
      };
      const entries = [...(value?.entries ?? []), entry].slice(-ENTRIES_KEPT);
      const contents = `${JSON.stringify({ ...(value ?? {}), schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries }, null, 2)}\n`;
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

/** Takes back an entry that appendAutonomyEntry wrote for an update that then failed, only while the record still holds the bytes that write left. */
export async function undoAutonomyEntry(projectRoot: string, initiative: string, written: any) {
  const contents = written?.written;
  if (typeof contents !== "string") return;
  await withRecordLock(projectRoot, AUTONOMY_KEY(initiative), async () => {
    const { bytes } = await readRecord(projectRoot, AUTONOMY_KEY(initiative));
    if (bytes === null || !bytes.equals(Buffer.from(contents, "utf8"))) return;
    if (written.previous) await writeRecord(projectRoot, AUTONOMY_KEY(initiative), written.previous.toString("utf8"));
    else await removeRecord(projectRoot, AUTONOMY_KEY(initiative));
  });
}

/**
 * Who set an initiative's autonomy: the entry in force, and where none is, derived from the state with id null and recorded false, or null for the default.
 * With the person's mark, the entry in force is the newest review app entry of the stored value that names the mark's history entry; without one, the latest entry when it holds the stored value.
 * A failed entry write, an earlier release's change without an entry, or a store sync that leaves another entry last then never names an entry whose value is not in force.
 */
export function settingResolutionOf(state: any, entries: any[]) {
  const value = isRecord(state?.settings) ? text(state.settings.autonomy) : null;
  if (value === null) return null;
  const mark = isRecord(state?.personSettings) && isRecord(state.personSettings.autonomy) ? state.personSettings.autonomy : null;
  const inForce = mark
    ? entries.findLast((entry: any) => entry.resolver === "review-app" && entry.value === value && isRecord(entry.evidence) && text(entry.evidence.entry) !== null && entry.evidence.entry === mark.entry)
    : entries.at(-1)?.value === value ? entries.at(-1) : undefined;
  if (inForce) return { ...inForce, recorded: true };
  const base = { id: null, value, strength: LOWEST_STRENGTH, identity: null, recorded: false };
  if (mark) {
    const entry = (Array.isArray(state.history) ? state.history : []).find((item: any) => isRecord(item) && item.id === mark.entry) ?? null;
    const author = isRecord(entry?.by) ? entry.by : null;
    return { ...base, resolver: "review-app", evidence: { entry: text(mark.entry), by: author }, recordedBy: { machine: checkoutParts(author?.checkout).machine, harness: null, checkout: null }, at: text(entry?.at) };
  }
  return { ...base, resolver: "agent", evidence: { reason: null }, recordedBy: { machine: null, harness: null, checkout: null }, at: null };
}

// Of two versions of one autonomy entry, the one with the earlier at, then the smaller bytes, so every machine keeps the same one.
function earlierEntry(left: any, right: any) {
  const [l, r] = [String(left?.at ?? ""), String(right?.at ?? "")];
  if (l !== r) return l < r ? left : right;
  return canonicalJson(left) <= canonicalJson(right) ? left : right;
}

const entryOrder = (left: any, right: any) => {
  const [l, r] = [String(left.at ?? ""), String(right.at ?? "")];
  if (l !== r) return l < r ? -1 : 1;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
};

/**
 * The structural merge of an initiative's autonomy record: every entry of either side once by id, in time order, keeping the newest 50.
 * A version of another schemaVersion, base included, such as a later release wrote, is a conflict, so the merge never writes it back as this release's schema without the fields it does not know.
 */
export function mergeAutonomyRecord(versions: any) {
  try {
    const parsed = parseVersions<any>(versions, () => ({ schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries: [] }));
    const sides = [parsed.local, parsed.upstream];
    if (sides.some((side) => !isRecord(side) || !Array.isArray(side.entries))) throw new MergeConflict("A version of the autonomy record has no list of entries.");
    if ([parsed.base, ...sides].some((side) => !isRecord(side) || side.schemaVersion !== SCHEMA_VERSION)) throw new MergeConflict(`A version of the autonomy record is not of schemaVersion ${SCHEMA_VERSION}, so this release of Prism keeps it as it is and writes no merge over it.`);
    const entries = new Map<string, any>();
    for (const side of sides) for (const entry of side.entries) {
      if (!isRecord(entry) || typeof entry.id !== "string") throw new MergeConflict("An autonomy entry has no id.");
      const held = entries.get(entry.id);
      entries.set(entry.id, held ? earlierEntry(held, entry) : entry);
    }
    const merged = { schemaVersion: SCHEMA_VERSION, setting: "autonomy", entries: [...entries.values()].sort(entryOrder).slice(-ENTRIES_KEPT) };
    return { contents: `${JSON.stringify(merged, null, 2)}\n` };
  } catch (caught) {
    return { conflict: caught instanceof MergeConflict ? caught.message : `The autonomy record versions could not be merged: ${caught.message}` };
  }
}
