// Generated from src/server/workflow/gate-continuations.mts by scripts/native-build/compile.mjs.
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { claudeAccountId, thisClaudeAccount } from "../session/claude-account.mjs";
import { hostLabel } from "../review/workspace-identity.mjs";
import { withArtifactLock, withFileLock, writeAtomically } from "./artifact-store.mjs";
import { locateRecord, readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
const SCHEMA_VERSION = 1;
const MACHINE_FILE = "machine.json";
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const NONCE = /^[0-9a-f]{32}$/;
const LAUNCH_ID = /^launch-[0-9a-f]{16}$/;
const LOCK_TIMEOUT_MS = 5e3;
const REASON_MAX = 600;
const CLAIM_LIVE_MS = 10 * 60 * 1e3;
const CONTINUATION_STATES = ["claimed", "delivered", "started", "failed", "pending", "none"];
const CONTINUATION_KINDS = ["wake", "resume", "new-session"];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const recordKey = (key) => key.initiative === void 0 ? { kind: "continuation", gate: key.gate } : { kind: "continuation", initiative: key.initiative, gate: key.gate };
const targetOf = (key) => key.initiative === void 0 ? key.target ?? `approval:${key.gate}` : `gate:${key.initiative}/${key.gate}`;
async function thisMachine(env = process.env) {
  const file = path.join(reviewAppDirectory(env), MACHINE_FILE);
  const read = async () => {
    try {
      const info = await lstat(file);
      if (info.isSymbolicLink() || !info.isFile()) return null;
      const value = parseStoreJson(await readFile(file, "utf8"));
      return isRecord(value) && MACHINE_ID.test(value.id) ? value.id : null;
    } catch {
      return null;
    }
  };
  let id = await read();
  if (id === null) {
    await mkdir(path.dirname(file), { recursive: true, mode: 448 });
    id = await withArtifactLock(file, () => withFileLock(file, async () => {
      const kept = await read();
      if (kept !== null) return kept;
      const created = `machine-${randomBytes(8).toString("hex")}`;
      await writeAtomically(file, `${JSON.stringify({ schemaVersion: 1, id: created }, null, 2)}
`, { mode: 384 });
      return created;
    }, void 0, { timeoutMs: LOCK_TIMEOUT_MS }));
  }
  return { id, host: hostLabel() };
}
function validRecord(value, target) {
  return isRecord(value) && value.schemaVersion === SCHEMA_VERSION && value.gate === target && typeof value.answer === "string" && CONTINUATION_STATES.includes(value.state) && (value.kind === null || CONTINUATION_KINDS.includes(value.kind)) && (value.reason === null || typeof value.reason === "string") && typeof value.at === "string" && !Number.isNaN(Date.parse(value.at)) && isRecord(value.machine) && typeof value.machine.id === "string" && MACHINE_ID.test(value.machine.id) && typeof value.machine.host === "string" && typeof value.nonce === "string" && NONCE.test(value.nonce);
}
const machineOf = (value) => isRecord(value) && typeof value.id === "string" && MACHINE_ID.test(value.id) && typeof value.host === "string" ? { id: value.id, host: value.host } : null;
const targetFrom = (value) => {
  const machine = isRecord(value) && CONTINUATION_KINDS.includes(value.kind) ? machineOf(value.machine) : null;
  return machine ? { kind: value.kind, machine } : null;
};
const partyFrom = (value, machine) => {
  const named = isRecord(value) ? machineOf(value.machine) : null;
  return named ? { account: claudeAccountId(value.account), machine: named } : { account: null, machine: { ...machine } };
};
async function thisParty(env = process.env) {
  const [machine, account] = await Promise.all([thisMachine(env), thisClaudeAccount(env)]);
  return { account, machine };
}
async function readContinuation(projectRoot, key) {
  try {
    const { bytes } = await readRecord(projectRoot, recordKey(key));
    if (bytes === null) return null;
    return continuationOf(parseStoreJson(bytes), targetOf(key));
  } catch {
    return null;
  }
}
function readContinuationBytes(target, bytes) {
  const record = continuationOf(parseStoreJson(bytes), target);
  if (record === null) throw new Error(`The continuation record is not one of schemaVersion ${SCHEMA_VERSION} for ${target}.`);
  return record;
}
const continuationContents = (record) => `${JSON.stringify(record, null, 2)}
`;
function continuationOf(value, target) {
  if (!validRecord(value, target)) return null;
  const machine = { id: value.machine.id, host: value.machine.host };
  const raw = value;
  return { schemaVersion: 1, gate: value.gate, answer: value.answer, state: value.state, kind: value.kind, reason: value.reason, at: value.at, machine, nonce: value.nonce, target: targetFrom(raw.target), answeredBy: partyFrom(raw.answeredBy, machine), sentBy: partyFrom(raw.sentBy, machine), launch: typeof raw.launch === "string" && LAUNCH_ID.test(raw.launch) ? raw.launch : null };
}
const serialized = /* @__PURE__ */ new Map();
async function realTarget(target) {
  const rest = [];
  let current = target;
  for (; ; ) {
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
async function serializeContinuation(projectRoot, key, run) {
  const target = await locateRecord(projectRoot, recordKey(key)).then((located) => realTarget(located.target), () => `${projectRoot}
${targetOf(key)}`);
  const before = serialized.get(target) ?? Promise.resolve();
  const result = before.then(run, run);
  const settled = result.then(() => {
  }, () => {
  });
  serialized.set(target, settled);
  settled.then(() => {
    if (serialized.get(target) === settled) serialized.delete(target);
  });
  return result;
}
const liveClaim = (record, now = Date.now()) => record?.state === "claimed" && Date.parse(record.at) + CLAIM_LIVE_MS > now;
function effectiveState(record, now = Date.now()) {
  if (!record) return null;
  return record.state === "claimed" && !liveClaim(record, now) ? "pending" : record.state;
}
async function write(projectRoot, key, record) {
  await writeRecord(projectRoot, recordKey(key), continuationContents(record));
  return record;
}
const sameRecord = (current, expected) => {
  if (current === null || expected === null) return current === expected;
  return current.nonce === expected.nonce && current.state === expected.state && current.at === expected.at && current.machine.id === expected.machine.id && (current.target?.kind ?? null) === (expected.target?.kind ?? null) && (current.target?.machine.id ?? null) === (expected.target?.machine.id ?? null);
};
async function claimContinuation(projectRoot, key, answer, env = process.env, names = {}) {
  const party = await thisParty(env);
  return withRecordLock(projectRoot, recordKey(key), async () => {
    const previous = await readContinuation(projectRoot, key);
    if (names.expected !== void 0 && !sameRecord(previous, names.expected)) return null;
    const record = { schemaVersion: 1, gate: targetOf(key), answer, state: "claimed", kind: null, reason: null, at: (/* @__PURE__ */ new Date()).toISOString(), machine: party.machine, nonce: randomBytes(16).toString("hex"), target: names.target ?? null, answeredBy: names.answeredBy ?? party, sentBy: names.sentBy ?? party, launch: null };
    return { record: await write(projectRoot, key, record), previous };
  });
}
function finishContinuation(projectRoot, key, claimed, outcome) {
  const reason = outcome.reason === null ? null : outcome.reason.slice(0, REASON_MAX);
  const launch = typeof outcome.launch === "string" && LAUNCH_ID.test(outcome.launch) ? outcome.launch : null;
  return write(projectRoot, key, { ...claimed, state: outcome.state, kind: outcome.kind, reason, at: outcome.at ?? (/* @__PURE__ */ new Date()).toISOString(), target: outcome.target === void 0 ? claimed.target : outcome.target, launch });
}
async function restoreContinuation(projectRoot, key, claimed, previous) {
  await withRecordLock(projectRoot, recordKey(key), async () => {
    if ((await readContinuation(projectRoot, key))?.nonce !== claimed.nonce) return;
    if (previous) await write(projectRoot, key, previous);
    else await removeRecord(projectRoot, recordKey(key));
  });
}
const partyIsHere = (party, here) => here.machineId !== null && party.machine.id === here.machineId || here.account !== null && party.account === here.account;
function waitsOnPerson(continuation, own) {
  if (!continuation) return false;
  if (continuation.teammate && !own) return false;
  if (continuation.state === "failed") return true;
  return Boolean(continuation.teammate) && continuation.state === "pending" && continuation.target === null;
}
function continuationView(record, here, now = Date.now()) {
  if (!record) return null;
  const { machineId } = here;
  const target = record.target ? { kind: record.target.kind, machine: record.target.machine.host, thisMachine: machineId !== null && record.target.machine.id === machineId } : null;
  return { kind: record.kind, state: effectiveState(record, now), reason: record.reason, at: record.at, machine: record.machine.host, thisMachine: machineId !== null && record.machine.id === machineId, target, teammate: !partyIsHere(record.answeredBy, here) };
}
function deliveryContinuationKey(target) {
  return { gate: `gate-${createHash("sha256").update(`note-delivery\0${target}`).digest("hex").slice(0, 32)}`, target };
}
export {
  CLAIM_LIVE_MS,
  CONTINUATION_KINDS,
  CONTINUATION_STATES,
  claimContinuation,
  continuationContents,
  continuationView,
  deliveryContinuationKey,
  effectiveState,
  finishContinuation,
  liveClaim,
  partyIsHere,
  readContinuation,
  readContinuationBytes,
  restoreContinuation,
  serializeContinuation,
  thisMachine,
  thisParty,
  waitsOnPerson
};
