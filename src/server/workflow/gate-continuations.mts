import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { claudeAccountId, thisClaudeAccount } from "../session/claude-account.mjs";
import { hostLabel } from "../review/workspace-identity.mjs";
import { withArtifactLock, withFileLock, writeAtomically } from "./artifact-store.mjs";
import type { GateTarget } from "./gate-askers.mjs";
import { locateRecord, readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";

// The continuation of an answered gate: a shared record of its own beside the gate, which says which computer continues the work with
// the answer, how, and how far it got, so every computer that shares the records reads the same card and no two continue the same answer.
// It never holds a session id, a launch id, the choice, or the note; this computer's id is kept in machine.json in its review app folder.
// It names the answer's target, the computer that recorded the answer, and the computer that last chose the target, each with its
// Claude account, so only the computer that the target names continues the answer, and only when one of the person's computers sent it.

const SCHEMA_VERSION = 1;
const MACHINE_FILE = "machine.json";
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const NONCE = /^[0-9a-f]{32}$/;
// A launched session id, as launch-records names it.
const LAUNCH_ID = /^launch-[0-9a-f]{16}$/;
const LOCK_TIMEOUT_MS = 5000;
const REASON_MAX = 600;
/** How long a claim stays live after its time; a lapsed claim counts as pending. */
export const CLAIM_LIVE_MS = 10 * 60 * 1000;

export const CONTINUATION_STATES = ["claimed", "delivered", "started", "failed", "pending", "none"] as const;
export const CONTINUATION_KINDS = ["wake", "resume", "new-session"] as const;
export type ContinuationState = (typeof CONTINUATION_STATES)[number];
export type ContinuationKind = (typeof CONTINUATION_KINDS)[number];
/** A computer as a continuation record names it with its Claude account: the one that recorded the answer, or that chose its target. */
export interface ContinuationParty { account: string | null; machine: { id: string; host: string } }
/** Where an answer goes: the kind of continuation and the computer that carries it. */
export interface ContinuationTarget { kind: ContinuationKind; machine: { id: string; host: string } }
export interface ContinuationRecord {
  schemaVersion: 1;
  gate: string;
  answer: string;
  state: ContinuationState;
  kind: ContinuationKind | null;
  reason: string | null;
  at: string;
  machine: { id: string; host: string };
  nonce: string;
  target: ContinuationTarget | null;
  answeredBy: ContinuationParty;
  sentBy: ContinuationParty;
  /** The launched session that a started continuation of a note delivery waits on, on the record's machine, or null. */
  launch: string | null;
}

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const recordKey = (key: GateTarget) => (key.initiative === undefined ? { kind: "continuation", gate: key.gate } : { kind: "continuation", initiative: key.initiative, gate: key.gate });
// A question at a block keeps its record beside the approval gates' and names its own note-gate target.
const targetOf = (key: GateTarget) => (key.initiative === undefined ? key.target ?? `approval:${key.gate}` : `gate:${key.initiative}/${key.gate}`);

/** This computer as a continuation record names it: { id, host }, where id is created once in machine.json of the review app folder. */
export async function thisMachine(env = process.env): Promise<{ id: string; host: string }> {
  const file = path.join(reviewAppDirectory(env), MACHINE_FILE);
  const read = async () => {
    try {
      const info = await lstat(file);
      if (info.isSymbolicLink() || !info.isFile()) return null;
      const value = parseStoreJson(await readFile(file, "utf8"));
      return isRecord(value) && MACHINE_ID.test(value.id) ? value.id as string : null;
    } catch {
      return null;
    }
  };
  let id = await read();
  if (id === null) {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    id = await withArtifactLock(file, () => withFileLock(file, async () => {
      const kept = await read();
      if (kept !== null) return kept;
      const created = `machine-${randomBytes(8).toString("hex")}`;
      await writeAtomically(file, `${JSON.stringify({ schemaVersion: 1, id: created }, null, 2)}\n`, { mode: 0o600 });
      return created;
    }, undefined, { timeoutMs: LOCK_TIMEOUT_MS }));
  }
  return { id: id!, host: hostLabel() };
}

function validRecord(value: any, target: string): value is ContinuationRecord {
  return isRecord(value) && value.schemaVersion === SCHEMA_VERSION && value.gate === target && typeof value.answer === "string"
    && CONTINUATION_STATES.includes(value.state) && (value.kind === null || CONTINUATION_KINDS.includes(value.kind))
    && (value.reason === null || typeof value.reason === "string") && typeof value.at === "string" && !Number.isNaN(Date.parse(value.at))
    && isRecord(value.machine) && typeof value.machine.id === "string" && MACHINE_ID.test(value.machine.id) && typeof value.machine.host === "string"
    && typeof value.nonce === "string" && NONCE.test(value.nonce);
}

const machineOf = (value: any) => (isRecord(value) && typeof value.id === "string" && MACHINE_ID.test(value.id) && typeof value.host === "string" ? { id: value.id as string, host: value.host as string } : null);
const targetFrom = (value: any): ContinuationTarget | null => {
  const machine = isRecord(value) && CONTINUATION_KINDS.includes(value.kind) ? machineOf(value.machine) : null;
  return machine ? { kind: value.kind, machine } : null;
};
// A party that a record without one names, as one that root clause 10 wrote: its machine, with no account.
const partyFrom = (value: any, machine: { id: string; host: string }): ContinuationParty => {
  const named = isRecord(value) ? machineOf(value.machine) : null;
  return named ? { account: claudeAccountId(value.account), machine: named } : { account: null, machine: { ...machine } };
};

/** This computer as a continuation record names who recorded an answer or chose its target: its machine and its Claude account. */
export async function thisParty(env = process.env): Promise<ContinuationParty> {
  const [machine, account] = await Promise.all([thisMachine(env), thisClaudeAccount(env)]);
  return { account, machine };
}

/** The gate's continuation record, or null when it is missing, damaged, or names another gate. */
export async function readContinuation(projectRoot: string, key: GateTarget): Promise<ContinuationRecord | null> {
  try {
    const { bytes } = await readRecord(projectRoot, recordKey(key));
    if (bytes === null) return null;
    return continuationOf(parseStoreJson(bytes), targetOf(key));
  } catch {
    return null;
  }
}

/** The continuation record of the gate target, such as gate:<initiative>/<gate> or approval:<gate>, that bytes hold, as a reader keeps it; throws an Error for one that a reader takes as damaged. */
export function readContinuationBytes(target: string, bytes: Buffer | string) {
  const record = continuationOf(parseStoreJson(bytes), target);
  if (record === null) throw new Error(`The continuation record is not one of schemaVersion ${SCHEMA_VERSION} for ${target}.`);
  return record;
}

/** The bytes that a continuation record is written as. */
export const continuationContents = (record: ContinuationRecord) => `${JSON.stringify(record, null, 2)}\n`;

function continuationOf(value: any, target: string): ContinuationRecord | null {
  if (!validRecord(value, target)) return null;
  const machine = { id: value.machine.id, host: value.machine.host };
  const raw: any = value;
  return { schemaVersion: 1, gate: value.gate, answer: value.answer, state: value.state, kind: value.kind, reason: value.reason, at: value.at, machine, nonce: value.nonce, target: targetFrom(raw.target), answeredBy: partyFrom(raw.answeredBy, machine), sentBy: partyFrom(raw.sentBy, machine), launch: typeof raw.launch === "string" && LAUNCH_ID.test(raw.launch) ? raw.launch : null };
}

// The continuations that this process runs, by the real path of the gate's continuation record, each after the one before it.
const serialized = new Map<string, Promise<unknown>>();

// The real path of a file whose folders may not exist yet: the nearest existing folder resolved, with the rest of the path kept.
async function realTarget(target: string): Promise<string> {
  const rest: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Runs an answer or a continuation of one gate after every other that this computer's review app runs for it, so a double press,
 * a second tab, or Continue pressed while the answer's own continuation runs reads the record that the earlier one left.
 * The order is kept per continuation record, by its real path, so every checkout that shares the records, such as two checkouts of
 * one record store that the review app shows, waits on the same gate; a key whose record cannot be located is kept per checkout.
 */
export async function serializeContinuation<T>(projectRoot: string, key: GateTarget, run: () => Promise<T>): Promise<T> {
  const target = await locateRecord(projectRoot, recordKey(key)).then((located) => realTarget(located.target), () => `${projectRoot}\n${targetOf(key)}`);
  const before = serialized.get(target) ?? Promise.resolve();
  const result = before.then(run, run);
  const settled = result.then(() => {}, () => {});
  serialized.set(target, settled);
  settled.then(() => {
    if (serialized.get(target) === settled) serialized.delete(target);
  });
  return result;
}

/** Whether a record is a claim that another computer may not take over yet. */
export const liveClaim = (record: ContinuationRecord | null, now = Date.now()) => record?.state === "claimed" && Date.parse(record.at) + CLAIM_LIVE_MS > now;

/** The state a record counts as: a lapsed claim counts as the state it replaced, pending. */
export function effectiveState(record: ContinuationRecord | null, now = Date.now()): ContinuationState | null {
  if (!record) return null;
  return record.state === "claimed" && !liveClaim(record, now) ? "pending" : record.state;
}

async function write(projectRoot: string, key: GateTarget, record: ContinuationRecord) {
  await writeRecord(projectRoot, recordKey(key), continuationContents(record));
  return record;
}

// Whether the record on disk is still the one that a decision read: both missing, or the same write with the same state and target.
const sameRecord = (current: ContinuationRecord | null, expected: ContinuationRecord | null) => {
  if (current === null || expected === null) return current === expected;
  return current.nonce === expected.nonce && current.state === expected.state && current.at === expected.at && current.machine.id === expected.machine.id
    && (current.target?.kind ?? null) === (expected.target?.kind ?? null) && (current.target?.machine.id ?? null) === (expected.target?.machine.id ?? null);
};

/**
 * Writes this computer's claim on continuing the answer, with a new nonce, under the record's lock, and returns it with the record it
 * replaced; the claim names the answer's target and who recorded the answer and chose the target, this computer unless the caller
 * names them. With expected, the record that the decision to claim read, or null for none, the claim is written only while the record
 * still is that one, so a switch or another computer's claim that a sync brought here since is never overwritten, and it answers null.
 */
export async function claimContinuation(projectRoot: string, key: GateTarget, answer: string, env = process.env, names: { target?: ContinuationTarget | null; answeredBy?: ContinuationParty; sentBy?: ContinuationParty; expected?: ContinuationRecord | null } = {}): Promise<{ record: ContinuationRecord; previous: ContinuationRecord | null } | null> {
  const party = await thisParty(env);
  return withRecordLock(projectRoot, recordKey(key), async () => {
    const previous = await readContinuation(projectRoot, key);
    if (names.expected !== undefined && !sameRecord(previous, names.expected)) return null;
    const record: ContinuationRecord = { schemaVersion: 1, gate: targetOf(key), answer, state: "claimed", kind: null, reason: null, at: new Date().toISOString(), machine: party.machine, nonce: randomBytes(16).toString("hex"), target: names.target ?? null, answeredBy: names.answeredBy ?? party, sentBy: names.sentBy ?? party, launch: null };
    return { record: await write(projectRoot, key, record), previous };
  });
}

/** Writes the final state of a claimed continuation, keeping its answer, machine, nonce, and who recorded and sent it, and its target unless the outcome names one. */
export function finishContinuation(projectRoot: string, key: GateTarget, claimed: ContinuationRecord, outcome: { state: ContinuationState; kind: ContinuationKind | null; reason: string | null; at?: string; target?: ContinuationTarget | null; launch?: string | null }) {
  const reason = outcome.reason === null ? null : outcome.reason.slice(0, REASON_MAX);
  const launch = typeof outcome.launch === "string" && LAUNCH_ID.test(outcome.launch) ? outcome.launch : null;
  return write(projectRoot, key, { ...claimed, state: outcome.state, kind: outcome.kind, reason, at: outcome.at ?? new Date().toISOString(), target: outcome.target === undefined ? claimed.target : outcome.target, launch });
}

/**
 * Puts the record that a claim replaced back, or removes the claim when it replaced none, as a refused answer must leave it; a record
 * that no longer holds the claim's nonce was written by another answer or continuation since, so it stays as it is.
 */
export async function restoreContinuation(projectRoot: string, key: GateTarget, claimed: ContinuationRecord, previous: ContinuationRecord | null) {
  await withRecordLock(projectRoot, recordKey(key), async () => {
    if ((await readContinuation(projectRoot, key))?.nonce !== claimed.nonce) return;
    if (previous) await write(projectRoot, key, previous);
    else await removeRecord(projectRoot, recordKey(key));
  });
}

/** Whether a party of a record is this computer: it names this computer's machine id, or this computer's Claude account when that is named. */
export const partyIsHere = (party: ContinuationParty, here: { machineId: string | null; account: string | null }) =>
  (here.machineId !== null && party.machine.id === here.machineId) || (here.account !== null && party.account === here.account);

/**
 * A record as Attention's card reads it: { kind, state, reason, at, machine, thisMachine, target, teammate }, or null without one, where
 * target is { kind, machine, thisMachine } with the target's host, or null, and teammate whether the answer is not this computer's.
 */
/**
 * Whether an answered gate waits on the person, as Attention lists it in Needs you: its continuation, as continuationView gives it, failed,
 * or a teammate answered the person's own gate and the answer waits with no target. own is false for a teammate's gate whose answer is only recorded.
 */
export function waitsOnPerson(continuation: ReturnType<typeof continuationView> | null, own: boolean) {
  if (!continuation) return false;
  if (continuation.teammate && !own) return false;
  if (continuation.state === "failed") return true;
  return Boolean(continuation.teammate) && continuation.state === "pending" && continuation.target === null;
}

export function continuationView(record: ContinuationRecord | null, here: { machineId: string | null; account: string | null }, now = Date.now()) {
  if (!record) return null;
  const { machineId } = here;
  const target = record.target ? { kind: record.target.kind, machine: record.target.machine.host, thisMachine: machineId !== null && record.target.machine.id === machineId } : null;
  return { kind: record.kind, state: effectiveState(record, now), reason: record.reason, at: record.at, machine: record.machine.host, thisMachine: machineId !== null && record.machine.id === machineId, target, teammate: !partyIsHere(record.answeredBy, here) };
}

/**
 * The key under which a note delivery's continuations run one after another on this computer, as a gate's answers do: its target,
 * note-delivery:<scope>:<location>#<note>[/<reply>]@<holder>, beside a gate-form digest of it, so one press continues a reply once.
 */
export function deliveryContinuationKey(target: string): GateTarget {
  return { gate: `gate-${createHash("sha256").update(`note-delivery\0${target}`).digest("hex").slice(0, 32)}`, target };
}
