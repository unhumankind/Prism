import { createHash } from "node:crypto";
import { readWorkspaceIdentity, workspaceLabel, hostLabel } from "../review/workspace-identity.mjs";
import { currentGateAsker } from "./gate-askers.mjs";
import { canonicalJson, MergeConflict, parseVersions } from "./record-merge.mjs";
import { listResolutionAskings, readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { checkoutParts, readAutonomyEntries, settingResolutionOf } from "./setting-resolutions.mjs";
import { derivedApprovalResolution } from "./artifact-status.mjs";

// How a gate ended: one resolution in a record of its own beside the gate, never a field of the gate, a closed gate, or a history entry,
// because earlier releases refuse a gate record that holds a field they do not know. Each resolution ends one asking of its gate, the gate's id with the
// askedAt its ask set, and lies in a file named by both, so a gate reads only its own asking's record and no reader compares two machines' clocks.
// Prism writes it once and never changes it, and a gate that ended before resolutions existed reads in the same form, derived from what its gate and history kept.

const SCHEMA_VERSION = 1;
export const RESOLVERS = Object.freeze(["review-app", "quoted-answer", "policy", "agent"]);
const REVIEW_APP_ONLY = Object.freeze(["review-app", "agent"]);
// The ask to run a test command outside a sandbox takes a quoted answer only as verification records it for this machine's own ask, never through a gate operation.
const SANDBOX_EXIT_ACCEPTS = Object.freeze(["review-app", "quoted-answer", "agent"]);
/** The resolvers each gate kind accepts, in the order a result lists them. */
export const KIND_ACCEPTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  decision: RESOLVERS,
  assistance: RESOLVERS,
  "visual-review": RESOLVERS,
  correctness: REVIEW_APP_ONLY,
  approval: REVIEW_APP_ONLY,
  "sandbox-exit": SANDBOX_EXIT_ACCEPTS,
  "work-item": REVIEW_APP_ONLY
});
/** The lowest strength that any kind's resolution has: what the recorder says, which no sign-in proves. */
export const LOWEST_STRENGTH = "recorder-word";
/** The fields a gate operation or setting change never carries, since only the review app's page and a sign-in record them. */
export const REFUSED_FIELDS = Object.freeze(["resolver", "strength", "identity", "answer", "via"]);
export const RESOLUTION_REFUSED_MESSAGE = "Only the review app's page records a person's answer in a review app, and only a sign-in records a proven resolution; an agent records a quoted answer with quote, a policy with decide, or a closing with reason.";
/** The reason a gate that the person withdrew in the review browser closes with, which marks it as withdrawn rather than resolved. */
export const WITHDRAWN_REASON = "The person withdrew this question without an answer.";
const CHAT_ALLOW_PREFIX = "The user allowed this command in chat, as recorded by the agent: \"";
// The newest history entries an initiative's coordination state keeps, as its HISTORY_LIMIT.
const HISTORY_KEPT = 200;

/** One asking of an initiative's gate, or of an approval gate, which names no initiative; without askedAt, the earlier record under the gate's id alone. */
export type ResolutionKey = { initiative: string; gate: string; askedAt?: string | null } | { initiative?: undefined; gate: string; askedAt?: string | null };

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: any) => (typeof value === "string" && value ? value : null);

/** The target a resolution names: gate:<initiative>/<id> for an initiative's gate, approval:<id> for an approval gate. */
export const resolutionTarget = (key: ResolutionKey) => (key.initiative === undefined ? `approval:${key.gate}` : `gate:${key.initiative}/${key.gate}`);
/** The name of one asking of a gate: asking- and the first 16 hexadecimal digits of the SHA-256 of its askedAt text in UTF-8. */
export const askingName = (askedAt: string) => `asking-${createHash("sha256").update(askedAt, "utf8").digest("hex").slice(0, 16)}`;
const askingOf = (key: ResolutionKey) => (typeof key.askedAt === "string" ? { asking: askingName(key.askedAt) } : {});
const recordKey = (key: ResolutionKey) => (key.initiative === undefined
  ? { kind: "resolution", gate: key.gate, ...askingOf(key) }
  : { kind: "resolution", initiative: key.initiative, gate: key.gate, ...askingOf(key) });
/** The key of an initiative's gate's own asking, its id with the askedAt its ask set. */
export const askingKey = (initiative: string, gate: any): { initiative: string; gate: string; askedAt: string | null } => ({ initiative, gate: gate.id, askedAt: typeof gate?.askedAt === "string" ? gate.askedAt : null });
/** The key of the record that an earlier build wrote under a gate's id alone, without its asking. */
const earlierKey = (key: ResolutionKey): ResolutionKey => ({ ...key, askedAt: null });

/** The gate ids that an initiative's shaping record names as the gate of a question or a proposal, open or closed. */
export async function workItemGates(projectRoot: string, initiative: string) {
  const ids = new Set<string>();
  let record: any = null;
  try {
    const { bytes } = await readRecord(projectRoot, { kind: "work-item", initiative });
    if (bytes !== null) record = parseStoreJson(bytes);
  } catch {
    return ids;
  }
  if (!isRecord(record)) return ids;
  const add = (value: any) => { if (typeof value === "string") ids.add(value); };
  const proposal = (value: any) => {
    if (!isRecord(value)) return;
    add(value.gate);
    if (Array.isArray(value.artifacts)) for (const artifact of value.artifacts) if (isRecord(artifact)) add(artifact.gate);
  };
  if (Array.isArray(record.questions)) for (const question of record.questions) if (isRecord(question)) add(question.gate);
  proposal(record.proposal);
  if (Array.isArray(record.proposals)) for (const closed of record.proposals) proposal(closed);
  return ids;
}

/** A gate's kind: sandbox-exit when its record says so, work-item when the shaping record names it, approval for an approval gate, and otherwise its own. */
export function gateKindOf(gate: any, { approval = false, workItems = new Set<string>(), record = null }: { approval?: boolean; workItems?: Set<string>; record?: any } = {}) {
  if (isRecord(record) && record.kind === "sandbox-exit") return "sandbox-exit";
  if (!approval && typeof gate?.id === "string" && workItems.has(gate.id)) return "work-item";
  if (approval) return "approval";
  return typeof gate?.kind === "string" ? gate.kind : "decision";
}

/** What a gate kind accepts, as get_coordination_state's gateKinds reports it. */
export function kindAccepts(kind: string) {
  return { kind, accepts: [...(KIND_ACCEPTS[kind] ?? REVIEW_APP_ONLY)], lowestStrength: LOWEST_STRENGTH };
}

/** The resolution fields that a recorded resolution holds, from what Prism records it with. */
function resolutionOf(key: ResolutionKey, { kind, outcome, choice = null, note = null, resolver, evidence, recordedBy, at }: any) {
  return {
    gate: key.gate,
    askedAt: key.askedAt ?? null,
    target: resolutionTarget(key),
    kind,
    outcome,
    choice: choice ?? null,
    note: note ?? null,
    resolver,
    evidence,
    strength: LOWEST_STRENGTH,
    identity: null,
    recordedBy,
    at: at ?? new Date().toISOString()
  };
}

/** Who records a resolution from an agent's tool call: this machine, the calling harness, and this checkout's label. */
export async function agentRecorder(projectRoot: string) {
  const checkout = await readWorkspaceIdentity(projectRoot).then(workspaceLabel, () => null);
  return { machine: hostLabel(), harness: currentGateAsker()?.harness ?? null, checkout };
}

/** Who records the resolution of a review app action: this machine, no harness, and the checkout label of the entry's author. */
export function reviewAppRecorder(entry: any) {
  return { machine: hostLabel(), harness: null, checkout: checkoutParts(entry?.by?.checkout).label };
}

// A record is a resolution once it names a resolver Prism knows; a record that only asks, as a sandbox ask does, holds no resolution yet.
export const hasResolutionRecord = (record: any) => isRecord(record) && typeof record.resolver === "string" && RESOLVERS.includes(record.resolver);
const hasResolution = hasResolutionRecord;

/** The resolution record of one asking as written, or of the earlier record under the gate's id where the key names no asking, or null when it is missing, unreadable, or of another schema. */
export async function readResolutionRecord(projectRoot: string, key: ResolutionKey) {
  try {
    const { bytes } = await readRecord(projectRoot, recordKey(key));
    if (bytes === null) return null;
    const value = parseStoreJson(bytes);
    return isRecord(value) && value.schemaVersion === SCHEMA_VERSION ? value : null;
  } catch {
    return null;
  }
}

/** The resolution record that bytes hold, as this release reads one; throws an Error when it is no record of this release's schema. */
export function readResolutionBytes(bytes: Buffer | string) {
  const value = parseStoreJson(bytes);
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) throw new Error(`The resolution record is not one of schemaVersion ${SCHEMA_VERSION}.`);
  return value;
}

/** The bytes that a resolution record is written as, with its schemaVersion first. */
export function resolutionContents(record: any) {
  const { schemaVersion: _, ...kept } = record;
  return `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...kept }, null, 2)}\n`;
}

/** Why a write leaves a resolution record alone: the file at its asking's path is one this release cannot read, unparsable or of another schemaVersion, such as a newer Prism wrote. */
export class UnreadableResolutionRecord extends Error {}

// The bytes at an asking's path and the record they hold, or a refusal where a file is there that this release cannot read, so no write replaces or removes it.
async function storedResolutionRecord(projectRoot: string, key: ResolutionKey): Promise<{ bytes: Buffer | null; value: any }> {
  const { bytes } = await readRecord(projectRoot, recordKey(key));
  if (bytes === null) return { bytes: null, value: null };
  let value: any;
  try { value = parseStoreJson(bytes); } catch { value = undefined; }
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) {
    throw new UnreadableResolutionRecord(`The resolution record of the gate ${key.gate}'s asking is not one this release of Prism can read, so Prism keeps it as it is and writes nothing over it.`);
  }
  return { bytes, value };
}

// How this release reads a resolution record file's bytes: readable, newer for a record of a later schemaVersion, or damaged for any other file it cannot read.
function recordReading(bytes: Buffer): "readable" | "newer" | "damaged" {
  let value: any;
  try { value = parseStoreJson(bytes); } catch { return "damaged"; }
  if (isRecord(value) && value.schemaVersion === SCHEMA_VERSION) return "readable";
  return isRecord(value) && Number.isInteger(value.schemaVersion) && value.schemaVersion > SCHEMA_VERSION ? "newer" : "damaged";
}

/**
 * Why an asking's path holds a file that this release cannot read, which no write may replace or remove:
 * newer for a later schemaVersion's record, which a newer release reads, damaged for any other, which no release reads, or null when the file is missing or readable.
 */
export async function unreadableResolutionRecord(projectRoot: string, key: ResolutionKey): Promise<"newer" | "damaged" | null> {
  let bytes: Buffer | null;
  try { ({ bytes } = await readRecord(projectRoot, recordKey(key))); } catch { return null; }
  if (bytes === null) return null;
  const reading = recordReading(bytes);
  return reading === "readable" ? null : reading;
}

/** One asking's recorded resolution, exactly as written and without its schema version, or null when it has none. */
export async function readResolution(projectRoot: string, key: ResolutionKey) {
  const record = await readResolutionRecord(projectRoot, key);
  if (!hasResolution(record)) return null;
  const { schemaVersion: _, ...resolution } = record!;
  return resolution;
}

/**
 * Records the resolution of one asking once: an asking that already has one keeps it unchanged, and a record that holds no resolution yet keeps its own fields beside it.
 * A key without askedAt is refused, since Prism writes no record without its asking, and so is an asking whose file this release cannot read, which stays as it is.
 * Returns the resolution it wrote, or null when the gate already had one, with previous, the record as it stood before, which undoResolution restores.
 * A review app action, whose resolution reads derived from its answer or history entry, passes strict false, so a failure to write returns null and never fails the action;
 * an agent's closing passes strict true, so a failure throws and fails the update before its state is written.
 */
export async function recordResolution(projectRoot: string, key: ResolutionKey, fields: any, { strict = false }: { strict?: boolean } = {}) {
  try {
    if (typeof key.askedAt !== "string") throw new Error(`The gate ${key.gate} has no askedAt, so its resolution has no asking to be recorded for.`);
    return await withRecordLock(projectRoot, recordKey(key), async () => {
      const { value: previous } = await storedResolutionRecord(projectRoot, key);
      if (hasResolution(previous)) return null;
      const resolution = resolutionOf(key, fields);
      const { schemaVersion: _, ...kept } = previous ?? {};
      const contents = `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...kept, ...resolution }, null, 2)}\n`;
      await writeRecord(projectRoot, recordKey(key), contents);
      Object.defineProperty(resolution, "previous", { value: previous, enumerable: false });
      Object.defineProperty(resolution, "written", { value: contents, enumerable: false });
      return resolution;
    });
  } catch (caught) {
    if (strict) throw caught;
    return null;
  }
}

/**
 * Takes back a resolution that recordResolution wrote for an update that then failed: the record as it stood before, or none,
 * only while the file still holds the bytes that write left, so a record that arrived or changed since stays as it is.
 */
export async function undoResolution(projectRoot: string, key: ResolutionKey, written: any) {
  const previous = written?.previous ?? null;
  const contents = written?.written;
  if (typeof contents !== "string") return;
  await withRecordLock(projectRoot, recordKey(key), async () => {
    const { bytes } = await readRecord(projectRoot, recordKey(key));
    if (bytes === null || !bytes.equals(Buffer.from(contents, "utf8"))) return;
    if (previous) await writeRecord(projectRoot, recordKey(key), `${JSON.stringify(previous, null, 2)}\n`);
    else await removeRecord(projectRoot, recordKey(key));
  });
}

/**
 * Whether a gate id has a recorded resolution of any asking, or one an earlier build wrote without its asking, so it names a question that already ended and no new gate may take it.
 * A file there that this release cannot read, a newer release's record or a damaged one, may hold the person's resolution, so it names the id too.
 */
export async function hasRecordedResolution(projectRoot: string, key: ResolutionKey) {
  const names = async (recordKeyOf: any) => {
    let bytes: Buffer | null;
    try { ({ bytes } = await readRecord(projectRoot, recordKeyOf)); } catch { return true; }
    if (bytes === null) return false;
    if (recordReading(bytes) !== "readable") return true;
    return hasResolution(parseStoreJson(bytes));
  };
  if (await names(recordKey(earlierKey(key)))) return true;
  const { askedAt: _, ...gate } = key;
  for (const asking of await listResolutionAskings(projectRoot, gate)) {
    if (await names({ ...recordKey(earlierKey(key)), asking })) return true;
  }
  return false;
}

/** The resolution of a review app answer or withdrawal, with the action's history entry and author. */
export function reviewAppResolution({ kind, answer = null, entry }: { kind: string; answer?: { choice: any; note: any } | null; entry: any }) {
  return {
    kind,
    outcome: answer ? "answered" : "closed",
    choice: answer?.choice ?? null,
    note: answer?.note ?? null,
    resolver: "review-app",
    evidence: { entry: text(entry?.id), by: isRecord(entry?.by) ? entry.by : null },
    recordedBy: reviewAppRecorder(entry),
    at: text(entry?.at) ?? undefined
  };
}

// Whether the history, which keeps only its newest entries, still holds every entry from the given time on: it was never trimmed, or its oldest entry is no later.
/**
 * Whether a closed gate with the withdrawal reason reads as the person's withdrawal in a review app: with its gate.withdraw history entry,
 * or where the history no longer reaches back to the closing; the reason alone is words an agent's resolve can give too.
 * A gate whose answer no session took keeps that answer when the person withdraws it, so an answer does not tell against the withdrawal.
 */
export function withdrawnInReviewApp(initiative: string, gate: any, history: any[]) {
  if (!isRecord(gate) || gate.reason !== WITHDRAWN_REASON || typeof gate.closedAt !== "string") return false;
  const entries = Array.isArray(history) ? history : [];
  const target = resolutionTarget({ initiative, gate: gate.id });
  return entries.some((item: any) => isRecord(item) && item.action === "gate.withdraw" && item.target === target) || !historyReaches(entries, gate.closedAt);
}

function historyReaches(history: any[], at: string) {
  if (history.length < HISTORY_KEPT) return true;
  const oldest = history.find(isRecord);
  return typeof oldest?.at === "string" && oldest.at <= at;
}

/**
 * A gate's resolution as an earlier release left it, with strength recorder-word and recorded false, or null for a pending gate without an answer.
 * A browser answer reads as the review app's, a withdrawal by its history entry, a decision closed when it was asked as full autonomy's,
 * a conversation choice or a chat approval of a command as a quoted answer, and any other closing as an agent's.
 */
export function derivedResolution(key: ResolutionKey, gate: any, { kind, history = [] }: { kind: string; history?: any[] }) {
  if (!isRecord(gate)) return null;
  const closed = typeof gate.closedAt === "string";
  const base = { gate: key.gate, askedAt: text(gate.askedAt), target: resolutionTarget(key), kind, note: null, strength: LOWEST_STRENGTH, identity: null };
  const by = (machine: string | null) => ({ machine, harness: null, checkout: null });
  if (isRecord(gate.answer)) {
    const author = isRecord(gate.answer.by) ? gate.answer.by : null;
    return { ...base, outcome: "answered", choice: gate.answer.choice ?? null, note: gate.answer.note ?? null, resolver: "review-app",
      evidence: { entry: text(gate.answer.entry), by: author }, recordedBy: by(checkoutParts(author?.checkout).machine), at: text(gate.answer.answeredAt) ?? text(gate.closedAt), recorded: false };
  }
  if (!closed) return null;
  const at = gate.closedAt;
  const reason = text(gate.reason);
  // The withdrawal reason alone is words an agent's resolve can give too, so it reads as the person's withdrawal only with its gate.withdraw history entry,
  // or where the history no longer reaches back to the closing and the entry may have been trimmed away.
  const entry = reason === WITHDRAWN_REASON ? [...history].reverse().find((item: any) => isRecord(item) && item.action === "gate.withdraw" && item.target === resolutionTarget(key)) ?? null : null;
  if (reason === WITHDRAWN_REASON && (entry || !historyReaches(history, at))) {
    const author = isRecord(entry?.by) ? entry.by : null;
    return { ...base, outcome: "closed", choice: null, resolver: "review-app", evidence: { entry: text(entry?.id), by: author }, recordedBy: by(checkoutParts(author?.checkout).machine), at, recorded: false };
  }
  if (typeof gate.choice === "string" && gate.closedAt === gate.askedAt) {
    return { ...base, outcome: "answered", choice: gate.choice, resolver: "policy", evidence: { policy: "autonomy", value: "full", setting: null }, recordedBy: by(null), at, recorded: false };
  }
  if (typeof gate.choice === "string" || reason?.startsWith(CHAT_ALLOW_PREFIX)) {
    const quote = typeof gate.choice !== "string" && reason!.endsWith("\"") ? reason!.slice(CHAT_ALLOW_PREFIX.length, -1) : reason;
    return { ...base, outcome: "answered", choice: typeof gate.choice === "string" ? gate.choice : null, resolver: "quoted-answer", evidence: { quote }, recordedBy: by(null), at, recorded: false };
  }
  return { ...base, outcome: "closed", choice: null, resolver: "agent", evidence: { reason }, recordedBy: by(null), at, recorded: false };
}

const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const on = (machine: any) => (typeof machine === "string" && machine ? ` on ${machine}` : "");

/** How a person reads who set autonomy in the entry a policy resolution names. */
function setterWords(entry: any) {
  const where = on(entry?.recordedBy?.machine);
  if (entry?.resolver === "review-app") return `${text(entry.evidence?.by?.name) ?? "A person"} in the review app${where}`;
  if (entry?.resolver === "quoted-answer") return `The person, as an agent${where} quoted,`;
  return `An agent${where}`;
}

/** The sentences a person reads for a resolution's resolver, evidence, and strength; no record stores them. */
export function resolutionWords(resolution: any, { autonomyEntries = [] }: { autonomyEntries?: any[] } = {}) {
  const where = on(resolution?.recordedBy?.machine);
  const evidence = isRecord(resolution?.evidence) ? resolution.evidence : {};
  const name = text(evidence.by?.name) ?? "A person";
  let resolver: string;
  let because: string;
  if (resolution.resolver === "review-app") {
    resolver = resolution.outcome === "closed" ? `${name} withdrew this question in the review app${where} without an answer.` : `${name} answered in the review app${where}.`;
    because = text(evidence.entry) ? "The review app's history keeps this answer." : "Prism kept no history entry for this answer.";
  } else if (resolution.resolver === "quoted-answer") {
    resolver = `An agent${where} recorded the person's answer from the conversation.`;
    because = `Quote: “${String(evidence.quote ?? "")}”`;
  } else if (resolution.resolver === "policy") {
    const value = text(evidence.value) ?? "conservative";
    resolver = `${capitalized(value)} autonomy settled this without asking.`;
    const setting = typeof evidence.setting === "string" ? autonomyEntries.find((entry: any) => isRecord(entry) && entry.id === evidence.setting) : null;
    because = setting ? `${setterWords(setting)} set autonomy to ${text(setting.value) ?? value}.` : "Prism did not record who set autonomy then.";
  } else {
    resolver = `An agent${where} closed this without an answer.`;
    because = text(evidence.reason) ? `Reason: ${evidence.reason}` : "The agent gave no reason.";
  }
  return { resolver, evidence: because, strength: strengthWords(resolution) };
}

// How far a resolution or an autonomy entry is proven: by a sign-in, or only by the word of whatever recorded it.
function strengthWords(resolution: any) {
  return resolution.strength === "signed-in" && isRecord(resolution.identity)
    ? `Proven by the sign-in of ${text(resolution.identity.name) ?? "an unnamed person"} through ${text(resolution.identity.signIn) ?? "an unnamed sign-in"}.`
    : `Not proven: this rests on the word of ${resolution.resolver === "review-app" ? "the review app" : "the agent"}${on(resolution?.recordedBy?.machine)}.`;
}

/** The sentences a person reads under Autonomy for who set it: the setter, the evidence a policy resolution names, and the strength; no record stores them. */
export function settingWords(setting: any) {
  const where = on(setting?.recordedBy?.machine);
  const evidence = isRecord(setting?.evidence) ? setting.evidence : {};
  const setter = setting?.resolver === "review-app"
    ? `Set by ${text(evidence.by?.name) ?? "a person"} in the review app${where}.`
    : setting?.resolver === "quoted-answer"
      ? `Set by the person's words that an agent${where} quoted: “${String(evidence.quote ?? "")}”`
      : `Set by an agent${where}; no person's answer stands behind it.`;
  return { setter, evidence: `${setterWords(setting)} set autonomy to ${text(setting?.value) ?? "conservative"}.`, strength: strengthWords(setting) };
}

/** A resolution as a tool result gives it: recorded or derived, with its words. */
export function withWords(resolution: any, recorded: boolean, options: { autonomyEntries?: any[] } = {}) {
  return { ...resolution, recorded, words: resolutionWords(resolution, options) };
}

// The newest gate.withdraw history entry of a gate, or null.
const withdrawalEntry = (key: ResolutionKey, history: any[]) => [...(Array.isArray(history) ? history : [])].reverse()
  .find((item: any) => isRecord(item) && item.action === "gate.withdraw" && item.target === resolutionTarget(key)) ?? null;

/**
 * Whether the gate's answer contradicts its own asking's record: where the gate holds the person's answer, only a review-app answered resolution
 * with the answer's choice and, where both name one, its history entry is that answer's. A record set aside stays as it was, since records are history.
 */
function contradictedByAnswer(record: any, gate: any) {
  if (!isRecord(gate) || !isRecord(gate.answer)) return false;
  const entry = isRecord(record.evidence) ? text(record.evidence.entry) : null;
  const answered = text(gate.answer.entry);
  return !(record.resolver === "review-app" && record.outcome === "answered" && (record.choice ?? null) === (gate.answer.choice ?? null) && (!entry || !answered || entry === answered));
}

/**
 * Whether a record that an earlier build wrote under the gate's id alone states this gate's own ending, so it reads for the gate:
 * a review-app record that names the history entry of the gate's answer with its choice, or of its withdrawal,
 * or an agent's or a policy's record whose at is the gate's closedAt and whose reason or choice is the gate's. Any other such record is set aside.
 */
export function statesOwnEnding(record: any, gate: any, { key, history = [] }: { key: ResolutionKey; history?: any[] }) {
  if (!hasResolution(record) || !isRecord(gate)) return false;
  const evidence = isRecord(record.evidence) ? record.evidence : {};
  if (record.resolver === "review-app") {
    const entry = text(evidence.entry);
    if (!entry) return false;
    if (isRecord(gate.answer)) return record.outcome === "answered" && (record.choice ?? null) === (gate.answer.choice ?? null) && entry === text(gate.answer.entry);
    if (gate.reason !== WITHDRAWN_REASON || typeof gate.closedAt !== "string") return false;
    return record.outcome === "closed" && entry === text(withdrawalEntry(key, history)?.id);
  }
  if (isRecord(gate.answer) || typeof gate.closedAt !== "string" || record.at !== gate.closedAt) return false;
  if (record.resolver === "agent") return (evidence.reason ?? null) === (typeof gate.reason === "string" ? gate.reason : null);
  if (record.resolver === "policy") return typeof gate.choice === "string" && record.choice === gate.choice;
  return false;
}

/**
 * The record that reads for a gate: its own asking's, unless the gate's answer contradicts it, or else the record an earlier build wrote without its asking
 * where it states the gate's own ending, or null. A record of another asking never reads for the gate, whatever its times.
 */
export async function ownResolutionRecord(projectRoot: string, key: ResolutionKey, gate: any, { history = [], record = undefined }: { history?: any[]; record?: any } = {}) {
  const own = record === undefined ? await readResolutionRecord(projectRoot, key) : record;
  if (hasResolution(own) && !contradictedByAnswer(own, gate)) return own;
  const earlier = await readResolutionRecord(projectRoot, earlierKey(key));
  return statesOwnEnding(earlier, gate, { key, history }) ? earlier : null;
}

/** A gate's resolution as a tool result gives it: the record that reads for its asking, else as clause by clause its gate reads, or null for an open gate. */
export async function gateResolution(projectRoot: string, key: ResolutionKey, gate: any, { kind, history = [], autonomyEntries = [], record = undefined }: { kind: string; history?: any[]; autonomyEntries?: any[]; record?: any }) {
  const written = await ownResolutionRecord(projectRoot, key, gate, { history, record });
  if (written) {
    const { schemaVersion: _, ...resolution } = written;
    return withWords({ ...resolution, askedAt: resolution.askedAt ?? null }, true, { autonomyEntries });
  }
  const derived = derivedResolution(key, gate, { kind, history });
  if (!derived) return null;
  const { recorded: __, ...resolution } = derived;
  return withWords(resolution, false, { autonomyEntries });
}

/**
 * Everything get_coordination_state reports about how gates end: the resolution of each answered pending gate and each closed gate,
 * each pending gate's kind with what it accepts, and who set autonomy. It only reads, so a shipped initiative's records stay as they are.
 */
export async function coordinationResolutions(projectRoot: string, initiative: string, state: any) {
  const pending = Array.isArray(state?.pending) ? state.pending.filter(isRecord) : [];
  const closed = Array.isArray(state?.closed) ? state.closed.filter(isRecord) : [];
  const history = Array.isArray(state?.history) ? state.history : [];
  const [workItems, autonomyEntries] = await Promise.all([workItemGates(projectRoot, initiative), readAutonomyEntries(projectRoot, initiative)]);
  const resolutions: Record<string, any> = {};
  const gateKinds: Record<string, any> = {};
  for (const gate of pending) {
    if (typeof gate.id !== "string") continue;
    const key = askingKey(initiative, gate);
    const record = await readResolutionRecord(projectRoot, key);
    const kind = gateKindOf(gate, { workItems, record });
    gateKinds[gate.id] = kindAccepts(kind);
    // An unanswered pending gate has not ended, so it reports no resolution, even where a record is kept for its asking.
    if (gate.answer) {
      const resolution = await gateResolution(projectRoot, key, gate, { kind, history, autonomyEntries, record });
      if (resolution) resolutions[gate.id] = resolution;
    }
  }
  for (const gate of closed) {
    if (typeof gate.id !== "string") continue;
    const key = askingKey(initiative, gate);
    const record = await readResolutionRecord(projectRoot, key);
    const resolution = await gateResolution(projectRoot, key, gate, { kind: gateKindOf(gate, { workItems, record }), history, autonomyEntries, record });
    if (resolution) resolutions[gate.id] = resolution;
  }
  return { resolutions, gateKinds, settingResolutions: { autonomy: settingResolutionOf(state, autonomyEntries) } };
}

/** The resolutions of the named gates of a state, for an update or a wait's result, keyed by gate id. */
export async function resolutionsOf(projectRoot: string, initiative: string, gates: any[], state: any) {
  const history = Array.isArray(state?.history) ? state.history : [];
  const [workItems, autonomyEntries] = await Promise.all([workItemGates(projectRoot, initiative), readAutonomyEntries(projectRoot, initiative)]);
  const resolutions: Record<string, any> = {};
  for (const gate of gates) {
    if (!isRecord(gate) || typeof gate.id !== "string") continue;
    const key = askingKey(initiative, gate);
    const record = await readResolutionRecord(projectRoot, key);
    const resolution = await gateResolution(projectRoot, key, gate, { kind: gateKindOf(gate, { workItems, record }), history, autonomyEntries, record });
    if (resolution) resolutions[gate.id] = resolution;
  }
  return resolutions;
}

/** The line a wait's text and the prompt hook add after each answered or withdrawn gate. */
export const resolvedByLine = (resolution: any) => `Resolved by: ${resolution.words.resolver} ${resolution.words.strength}`;

/** The field of a gate operation or setting change that only the review app or a sign-in records, or null when it carries none. */
export function refusedResolutionField(value: any) {
  return isRecord(value) ? REFUSED_FIELDS.find((field) => Object.hasOwn(value, field)) ?? null : null;
}

// The order that keeps one of two versions of one asking's resolution record without comparing any times: one that resolves before one that only asks,
// then the resolver that comes first in review-app, quoted-answer, policy, agent, then the one whose JSON with sorted keys sorts first,
// so every machine that meets the same two keeps the same one.
function kept(left: any, right: any) {
  if (hasResolution(left) !== hasResolution(right)) return hasResolution(left) ? left : right;
  if (hasResolution(left)) {
    const [l, r] = [RESOLVERS.indexOf(left.resolver), RESOLVERS.indexOf(right.resolver)];
    if (l !== r) return l < r ? left : right;
  }
  return canonicalJson(left) <= canonicalJson(right) ? left : right;
}

/** The structural merge of a resolution record that two machines wrote: the one that kept() keeps stands. */
export function mergeResolutionRecord(versions: any) {
  try {
    const { local, upstream } = parseVersions(versions, () => null);
    if (!isRecord(local) || !isRecord(upstream)) throw new MergeConflict("A version of the resolution record is not a JSON object.");
    return { contents: `${JSON.stringify(kept(local, upstream), null, 2)}\n` };
  } catch (caught) {
    return { conflict: caught instanceof MergeConflict ? caught.message : `The resolution record versions could not be merged: ${caught.message}` };
  }
}

/**
 * An approval gate's resolution as a tool result gives it: the record of its own asking, unless the gate's answer contradicts it,
 * else as its status record reads, or null for an open gate. It only reads, so an approval answered before resolutions existed stays without a record.
 */
export async function approvalResolution(projectRoot: string, gate: any, statusRecord: any) {
  if (!isRecord(gate) || typeof gate.id !== "string") return null;
  const key: ResolutionKey = { gate: gate.id, askedAt: text(gate.askedAt) };
  const own = typeof key.askedAt === "string" ? await readResolutionRecord(projectRoot, key) : null;
  if (hasResolution(own) && !contradictedByAnswer(own, gate)) {
    const { schemaVersion: _, ...resolution } = own!;
    return withWords({ ...resolution, askedAt: resolution.askedAt ?? null }, true);
  }
  const derived = derivedApprovalResolution(gate, statusRecord);
  if (!derived) return null;
  const { recorded: __, ...resolution } = derived;
  return withWords(resolution, false);
}

/**
 * Records how approval gates ended, once per asking, after the status record that ended them was written: { gate, ...fields } each, with fields as recordResolution takes them.
 * The status record already keeps each ending, from which a gate without a record reads, so a record that cannot be written never fails the change.
 */
export async function recordApprovalResolutions(projectRoot: string, ended: any[]) {
  for (const { gate, ...fields } of ended) {
    if (!isRecord(gate) || typeof gate.id !== "string") continue;
    await recordResolution(projectRoot, { gate: gate.id, askedAt: text(gate.askedAt) }, { kind: "approval", ...fields });
  }
}
