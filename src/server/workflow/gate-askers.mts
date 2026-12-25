import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { readWorkspaceIdentity, workspaceLabel, hostLabel } from "../review/workspace-identity.mjs";
import { claudeAccountId, thisClaudeAccount } from "../session/claude-account.mjs";
import { isSessionLink, type SessionLink } from "../session/session-links.mjs";
import { readRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { runGit } from "./record-store-sync.mjs";
import { parseStoreJson } from "./store-json.mjs";

// The asker of a gate: who asked it, recorded at ask time in a shared record of its own beside the gate, never as a field of the gate,
// because earlier releases refuse a gate record that holds a field they do not know.
// The shared record holds the harness, the machine with its machine id, the asking session's Claude account, the checkout label, the cloud session link with the Claude account that started it, and whether Prism launched the session,
// and the holds of the waits on the gate, one per wait; the harness session id stays in this machine's private file (see asker-sessions).

export const ASKER_FIELDS = ["harness", "machine", "machineId", "account", "checkout", "cloud", "launched", "askedAt"] as const;
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const SCHEMA_VERSION = 1;
const HARNESS_LIMIT = 64;
const PERSON_LIMIT = 200;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const DEFAULT_HOLD_MS = 15 * 60 * 1000;

/** The person who started a session, as Git names them (never a security boundary). */
export type GatePerson = { name: string | null; email: string | null };
/** Who a gate is addressed to: anyone on the team, or one named person. */
export type GateAddressedTo = { kind: "anyone" } | { kind: "person"; name: string; email: string | null };

/**
 * An initiative's gate, or an artifact's gate, which names the initiative it serves in named when it names one: an approval gate of a requirement or ADR,
 * or a question gate kept with an artifact's notes, which gives its note-gate target in target. Both keep their shared record beside the approval gates'.
 */
export type GateTarget = { initiative: string; gate: string; addressedTo?: GateAddressedTo | null } | { initiative?: undefined; gate: string; named?: string | null; target?: string; holder?: string; addressedTo?: GateAddressedTo | null };
/** What the asking tool call knows of its session: the harness label, the launch host, its session id, the cloud link, and the launch. */
export type AskerContext = { harness: string | null; host: string | null; sessionId: string | null; cloud: SessionLink | null; launch: string | null };

const cleanText = (value: unknown, max = PERSON_LIMIT) => {
  if (typeof value !== "string") return null;
  if (CONTROL_CHARS.test(value)) return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized && normalized.length <= max ? normalized : null;
};

/**
 * Validate and parse an addressedTo input (string or object).
 * Returns null for null/undefined, or a GateAddressedTo object, or throws an Error with a readable reason for invalid values.
 */
export function parseAddressedTo(value: unknown): GateAddressedTo | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    if (CONTROL_CHARS.test(value)) throw new Error("addressedTo cannot contain control characters.");
    const trimmed = value.replace(/\s+/g, " ").trim();
    if (!trimmed) throw new Error("addressedTo cannot be blank.");
    if (trimmed.length > PERSON_LIMIT) throw new Error(`addressedTo must be at most ${PERSON_LIMIT} characters.`);
    if (trimmed.toLowerCase() === "anyone") return { kind: "anyone" };
    const bracket = /^([^<>]+?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(trimmed);
    if (bracket) {
      const name = bracket[1].trim();
      const email = bracket[2].trim();
      if (!name || !email) throw new Error("addressedTo must name a person or 'Name <email>'.");
      return { kind: "person", name, email };
    }
    if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(trimmed)) return { kind: "person", name: trimmed, email: trimmed };
    return { kind: "person", name: trimmed, email: null };
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (obj.kind === "anyone") return { kind: "anyone" };
    if (obj.kind === "person") {
      const name = cleanText(obj.name);
      if (!name) throw new Error("addressedTo person must have a non-empty name of at most 200 characters.");
      const email = obj.email === null || obj.email === undefined ? null : cleanText(obj.email);
      if (obj.email !== null && obj.email !== undefined && !email) throw new Error("addressedTo email must be a non-empty string of at most 200 characters.");
      return { kind: "person", name, email };
    }
  }
  throw new Error('addressedTo must be "anyone", a person name, "Name <email>", or null.');
}

// Safely read a stored addressedTo from disk, returning null if absent or malformed.
function readStoredAddressedTo(value: unknown): GateAddressedTo | null {
  try {
    return parseAddressedTo(value);
  } catch {
    return null;
  }
}

// Safely read a stored startedBy from disk.
function readStoredPerson(value: unknown): GatePerson | null {
  if (!isRecord(value)) return null;
  const obj = value as Record<string, unknown>;
  const name = cleanText(obj.name);
  const email = cleanText(obj.email);
  return name || email ? { name, email } : null;
}

/** Read the local checkout's Git user.name and user.email, or null when neither is set. */
export async function readGitPerson(projectRoot: string): Promise<GatePerson | null> {
  const [nameResult, emailResult] = await Promise.all([
    runGit(projectRoot, ["config", "user.name"]).catch(() => ({ text: "" })),
    runGit(projectRoot, ["config", "user.email"]).catch(() => ({ text: "" }))
  ]);
  const name = cleanText(nameResult.text);
  const email = cleanText(emailResult.text);
  return name || email ? { name, email } : null;
}

/** The shared asker record of a session that wrote notes, found by the holder id that its notes' author and mentions name. */
export async function readSessionAsker(projectRoot: string, holder: string, now = Date.now()) {
  const { sessionAskerKey } = await import("./note-deliveries.mjs");
  const read = await readGateAsker(projectRoot, sessionAskerKey(holder), now);
  // A record that names another holder is not this session's.
  return read.holder === null || read.holder === holder ? read : { ...read, known: false };
}

export const targetOf = (key: GateTarget) => (key.initiative === undefined ? key.target ?? `approval:${key.gate}` : `gate:${key.initiative}/${key.gate}`);
const recordKey = (key: GateTarget) => (key.initiative === undefined ? { kind: "asker", gate: key.gate } : { kind: "asker", initiative: key.initiative, gate: key.gate });

const askerCall = new AsyncLocalStorage<AskerContext>();
/** Run one tool call as the session that context describes, so each gate it asks records that session as its asker. */
export const withGateAsker = <T,>(context: AskerContext, run: () => T) => askerCall.run(context, run);
/** The session that the current tool call runs as, or null outside a tool call. */
export const currentGateAsker = () => askerCall.getStore() ?? null;

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: any) => (typeof value === "string" && value ? value : null);

/** The hold lease: PRISM_GATE_HOLD_MS, a whole number from 1000 to 3600000, else 15 minutes; a hold is renewed at a third of it. */
export function holdLeaseMs(env = process.env) {
  const value = String(env.PRISM_GATE_HOLD_MS ?? "").trim();
  return /^\d+$/.test(value) && Number(value) >= 1000 && Number(value) <= 3600000 ? Number(value) : DEFAULT_HOLD_MS;
}

/** A shared asker record as written, or null when it is missing or does not parse. */
async function readShared(projectRoot: string, key: GateTarget) {
  return (await readSharedRecord(projectRoot, key)).record;
}

// A shared asker record with whether a file exists for it: a record that exists but is not one this release reads has record null and present true.
async function readSharedRecord(projectRoot: string, key: GateTarget): Promise<{ record: any; present: boolean }> {
  let bytes;
  try {
    ({ bytes } = await readRecord(projectRoot, recordKey(key)));
  } catch {
    return { record: null, present: true };
  }
  if (bytes === null) return { record: null, present: false };
  try {
    const value = parseStoreJson(bytes);
    return { record: isRecord(value) && value.schemaVersion === SCHEMA_VERSION ? value : null, present: true };
  } catch {
    return { record: null, present: true };
  }
}

/** The shared asker record that bytes hold, as this release reads one; throws an Error for one of another schema. */
export function readAskerBytes(bytes: Buffer | string) {
  const value = parseStoreJson(bytes);
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) throw new Error(`The asker record is not one of schemaVersion ${SCHEMA_VERSION}.`);
  return value;
}

/** The bytes that a shared asker record is written as, with its schemaVersion first and every other field kept. */
export function askerContents(record: any) {
  const { schemaVersion: _, ...fields } = record;
  return `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields }, null, 2)}\n`;
}

/** The holds of a shared record whose lease has not lapsed, by holder: each wait on the gate keeps its own, so one wait's end leaves another's. */
function liveHolds(record: any, now = Date.now()): Record<string, { until: string; renewedAt: string }> {
  if (!isRecord(record?.holds)) return {};
  return Object.fromEntries(Object.entries(record.holds).filter(([, hold]: [string, any]) => isRecord(hold) && typeof hold.until === "string" && Date.parse(hold.until) > now)) as any;
}

/** The asker of a gate as its card reads it: known only for a record that names when it was asked; a missing or broken record reads unknown. */
export async function readGateAsker(projectRoot: string, key: GateTarget, now = Date.now()) {
  const record = await readShared(projectRoot, key);
  const known = typeof record?.askedAt === "string" && typeof record.machine === "string";
  return {
    known,
    harness: known ? text(record!.harness)?.slice(0, HARNESS_LIMIT) ?? null : null,
    machine: known ? text(record!.machine) : null,
    checkout: known ? text(record!.checkout) : null,
    cloud: known && isRecord(record!.cloud) && typeof record!.cloud.id === "string",
    // The cloud session's cse id, which a wake names; the shared record keeps it as the only session id it holds.
    cloudSession: known && isRecord(record!.cloud) && typeof record!.cloud.id === "string" ? record!.cloud.id as string : null,
    // The cloud session's link as the record keeps it, { kind, id }, which the card makes the link that opens it; never an address.
    cloudLink: known && isSessionLink(record!.cloud) ? { kind: record!.cloud.kind as string, id: record!.cloud.id as string } : null,
    // The Claude account that started the cloud session, which only a computer signed in to it wakes; a record without one names none.
    cloudAccount: known && isRecord(record!.cloud) ? claudeAccountId(record!.cloud.account) : null,
    // The machine id of the computer that asked, and the asking session's Claude account, which tell whose question it is; a record
    // that an earlier release wrote names no machine id, and only its cloud session's account.
    machineId: known && typeof record!.machineId === "string" && MACHINE_ID.test(record!.machineId) ? record!.machineId as string : null,
    account: !known ? null : Object.hasOwn(record!, "account") ? claudeAccountId(record!.account) : isRecord(record!.cloud) ? claudeAccountId(record!.cloud.account) : null,
    launched: known && record!.launched === true,
    askedAt: known ? record!.askedAt as string : null,
    held: Object.values(liveHolds(record, now)).length > 0,
    // The holder id of the session that wrote notes or asked the gate, which names it as a note's author or a mention does; null for a record that names none.
    holder: known ? text(record!.holder) : null,
    // The Git user who started the asking session (never a security boundary).
    startedBy: known ? readStoredPerson(record!.startedBy) : null,
    // Who the gate is addressed to; read even when session metadata is unknown so reassignments always apply.
    addressedTo: readStoredAddressedTo(record?.addressedTo),
    // Which session took the gate's answer first, as the record keeps it, or null before any take.
    taken: readTake(record?.taken)
  };
}

/** Who took a gate's answer: the session that the place handing the answer over named, how the answer reached it, and when. */
export type GateTake = { harness: string | null; machine: string | null; machineId: string | null; checkout: string | null; cloud: SessionLink | null; launched: boolean; via: "wait" | "hook" | "read"; continuation: "wake" | "resume" | "new-session" | null; at: string };
const TAKE_VIA = new Set(["wait", "hook", "read"]);
const TAKE_CONTINUATIONS = new Set(["wake", "resume", "new-session"]);

// A take as a record keeps it, or null for none or one this release cannot read.
function readTake(value: any): GateTake | null {
  if (!isRecord(value) || !TAKE_VIA.has(value.via) || typeof value.at !== "string" || Number.isNaN(Date.parse(value.at))) return null;
  return {
    harness: text(value.harness)?.slice(0, HARNESS_LIMIT) ?? null,
    machine: text(value.machine),
    machineId: typeof value.machineId === "string" && MACHINE_ID.test(value.machineId) ? value.machineId : null,
    checkout: text(value.checkout),
    cloud: isSessionLink(value.cloud) ? { kind: value.cloud.kind, id: value.cloud.id } : null,
    launched: value.launched === true,
    via: value.via,
    continuation: TAKE_CONTINUATIONS.has(value.continuation) ? value.continuation : null,
    at: value.at
  };
}

/**
 * Writes the first take of a gate into its shared asker record under the record's lock, keeping every other field of the record, and
 * answers the take that the record holds afterwards: this one, or an earlier one that stays. A gate without a record gets one whose asker fields are null.
 * A record this release cannot read, of another schema version, unparseable, or holding a take it does not know, stays byte for byte as it is,
 * and the answer then names this take, unwritten, so the gate still closes at its time.
 */
export async function takeGate(projectRoot: string, key: GateTarget, take: Omit<GateTake, "at"> & { at?: string }) {
  return withRecordLock(projectRoot, recordKey(key), async () => {
    const { record: previous, present } = await readSharedRecord(projectRoot, key);
    const earlier = readTake(previous?.taken);
    if (earlier) return { take: earlier, written: false };
    const recorded: GateTake = { harness: take.harness, machine: take.machine, machineId: take.machineId, checkout: take.checkout, cloud: take.cloud ? { kind: take.cloud.kind, id: take.cloud.id } : null, launched: take.launched === true, via: take.via, continuation: TAKE_CONTINUATIONS.has(take.continuation as any) ? take.continuation : null, at: take.at ?? new Date().toISOString() };
    if ((present && previous === null) || (previous && Object.hasOwn(previous, "taken") && previous.taken != null)) return { take: recorded, written: false };
    const asker = previous ?? { ...Object.fromEntries(ASKER_FIELDS.map((field) => [field, field === "launched" ? false : null])), holds: {} };
    const { schemaVersion: _, taken: __, ...fields } = asker;
    await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields, taken: recorded }, null, 2)}\n`);
    return { take: recorded, written: true };
  });
}

/**
 * Sets or clears who a gate is addressed to in its shared asker record under the record's lock, keeping every other field.
 * Creates a skeleton asker record if none exists yet.
 */
export async function setGateAddressedTo(projectRoot: string, key: GateTarget, addressedTo: GateAddressedTo | null) {
  await withRecordLock(projectRoot, recordKey(key), async () => {
    const previous = await readShared(projectRoot, key);
    const asker = previous ?? { ...Object.fromEntries(ASKER_FIELDS.map((field) => [field, field === "launched" ? false : null])), holds: {} };
    const { schemaVersion: _, addressedTo: __, ...fields } = asker;
    await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields, ...(addressedTo !== null ? { addressedTo } : {}) }, null, 2)}\n`);
  });
}

/**
 * Records the current tool call's session as the asker of each gate: the shared record beside each gate, and the session id in this
 * machine's private file. A call outside a tool call, which names no session, records nothing, except explicit addressedTo values.
 * A failure never fails the ask.
 */
export async function recordGateAskers(projectRoot: string, keys: GateTarget[]) {
  if (!keys.length) return;
  const context = askerCall.getStore();
  if (!context) {
    try {
      for (const key of keys) {
        if (key.addressedTo !== undefined) await setGateAddressedTo(projectRoot, key, key.addressedTo);
      }
    } catch {
      // A failure never fails the ask.
    }
    return;
  }
  try {
    const checkout = workspaceLabel(await readWorkspaceIdentity(projectRoot));
    const askedAt = new Date().toISOString();
    const { thisMachine } = await import("./gate-continuations.mjs");
    const machineId = await thisMachine().then((own) => own.id, () => null);
    const account = await thisClaudeAccount(process.env);
    const startedBy = await readGitPerson(projectRoot);
    const shared = { harness: context.harness, machine: hostLabel(), machineId, account, checkout, cloud: context.cloud ? { kind: context.cloud.kind, id: context.cloud.id, account: claudeAccountId(process.env.CLAUDE_CODE_ACCOUNT_UUID) } : null, launched: context.launch !== null, askedAt, ...(startedBy ? { startedBy } : {}) };
    const { claimHolder } = await import("./slice-claims.mjs");
    for (const key of keys) {
      await withRecordLock(projectRoot, recordKey(key), async () => {
        const previous = await readShared(projectRoot, key);
        // The record of a session that wrote notes names the session's holder id, by which a reply to it finds this record, and a gate's record names the holder id
        // of the session that asked it, by which a reply to that session is held for the gate's answer; earlier releases read it by schemaVersion alone.
        const holder = { holder: key.initiative === undefined && typeof key.holder === "string" ? key.holder : claimHolder() };
        const addressedTo = key.addressedTo !== undefined ? key.addressedTo : readStoredAddressedTo(previous?.addressedTo);
        await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...shared, ...holder, ...(addressedTo !== null ? { addressedTo } : {}), holds: liveHolds(previous), ...(previous && Object.hasOwn(previous, "taken") ? { taken: previous.taken } : {}) }, null, 2)}\n`);
      });
    }
    const { keepAskerSessions } = await import("../session/asker-sessions.mjs");
    const sessionId = context.host === "claude-code" || context.host === "codex" || context.host === "antigravity" ? context.sessionId : null;
    // Each target keeps the initiative its own gate names: an initiative's gate its initiative, an artifact's gate the one it serves or none.
    const byInitiative = new Map<string | null, string[]>();
    for (const key of keys) {
      const initiative = key.initiative ?? (typeof key.named === "string" ? key.named : null);
      byInitiative.set(initiative, [...(byInitiative.get(initiative) ?? []), targetOf(key)]);
    }
    for (const [initiative, targets] of byInitiative) await keepAskerSessions(targets, { host: context.host, sessionId, launch: context.launch, checkout: projectRoot, initiative, askedAt });
  } catch {
    // The gate then reads as asked by an unknown session.
  }
}

// Writes this holder's hold, or clears it, in a gate's shared record, leaving the live holds of other waits and dropping lapsed ones;
// a gate without a record gets one whose asker fields are null.
async function setHold(projectRoot: string, key: GateTarget, holder: string, until: number | null) {
  await withRecordLock(projectRoot, recordKey(key), async () => {
    const previous = await readShared(projectRoot, key);
    const holds = liveHolds(previous);
    if (until === null && !(holder in holds)) return;
    if (until === null) delete holds[holder];
    else holds[holder] = { until: new Date(until).toISOString(), renewedAt: new Date().toISOString() };
    const asker = previous ?? Object.fromEntries(ASKER_FIELDS.map((field) => [field, field === "launched" ? false : null]));
    const { schemaVersion: _, hold: __, holds: ___, ...fields } = asker;
    await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields, holds }, null, 2)}\n`);
  });
}

/**
 * Holds gates for a wait in their shared asker records with a lease that lapses unless renewed, renewing it at a third of the lease,
 * and returns release, which stops renewing and clears this wait's hold, leaving another wait's. A hold that cannot be written leaves the wait as it is.
 */
export function holdGates(projectRoot: string, keys: GateTarget[], { leaseMs = holdLeaseMs() }: { leaseMs?: number } = {}) {
  const holder = randomBytes(8).toString("hex");
  const renew = () => Promise.all(keys.map((key) => setHold(projectRoot, key, holder, Date.now() + leaseMs).catch(() => {})));
  let pending: Promise<unknown> = renew();
  const timer = setInterval(() => { pending = pending.then(renew); }, Math.max(1, Math.floor(leaseMs / 3)));
  timer.unref?.();
  let released: Promise<void> | null = null;
  return {
    ready: pending,
    release: () => released ??= (async () => {
      clearInterval(timer);
      await pending.catch(() => {});
      await Promise.all(keys.map((key) => setHold(projectRoot, key, holder, null).catch(() => {})));
    })()
  };
}
