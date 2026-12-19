// Generated from src/server/workflow/gate-askers.mts by scripts/native-build/compile.mjs.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { readWorkspaceIdentity, workspaceLabel, hostLabel } from "../review/workspace-identity.mjs";
import { claudeAccountId, thisClaudeAccount } from "../session/claude-account.mjs";
import { isSessionLink } from "../session/session-links.mjs";
import { readRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
const ASKER_FIELDS = ["harness", "machine", "machineId", "account", "checkout", "cloud", "launched", "askedAt"];
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const SCHEMA_VERSION = 1;
const HARNESS_LIMIT = 64;
const DEFAULT_HOLD_MS = 15 * 60 * 1e3;
async function readSessionAsker(projectRoot, holder, now = Date.now()) {
  const { sessionAskerKey } = await import("./note-deliveries.mjs");
  const read = await readGateAsker(projectRoot, sessionAskerKey(holder), now);
  return read.holder === null || read.holder === holder ? read : { ...read, known: false };
}
const targetOf = (key) => key.initiative === void 0 ? key.target ?? `approval:${key.gate}` : `gate:${key.initiative}/${key.gate}`;
const recordKey = (key) => key.initiative === void 0 ? { kind: "asker", gate: key.gate } : { kind: "asker", initiative: key.initiative, gate: key.gate };
const askerCall = new AsyncLocalStorage();
const withGateAsker = (context, run) => askerCall.run(context, run);
const currentGateAsker = () => askerCall.getStore() ?? null;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value ? value : null;
function holdLeaseMs(env = process.env) {
  const value = String(env.PRISM_GATE_HOLD_MS ?? "").trim();
  return /^\d+$/.test(value) && Number(value) >= 1e3 && Number(value) <= 36e5 ? Number(value) : DEFAULT_HOLD_MS;
}
async function readShared(projectRoot, key) {
  return (await readSharedRecord(projectRoot, key)).record;
}
async function readSharedRecord(projectRoot, key) {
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
function readAskerBytes(bytes) {
  const value = parseStoreJson(bytes);
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) throw new Error(`The asker record is not one of schemaVersion ${SCHEMA_VERSION}.`);
  return value;
}
function askerContents(record) {
  const { schemaVersion: _, ...fields } = record;
  return `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields }, null, 2)}
`;
}
function liveHolds(record, now = Date.now()) {
  if (!isRecord(record?.holds)) return {};
  return Object.fromEntries(Object.entries(record.holds).filter(([, hold]) => isRecord(hold) && typeof hold.until === "string" && Date.parse(hold.until) > now));
}
async function readGateAsker(projectRoot, key, now = Date.now()) {
  const record = await readShared(projectRoot, key);
  const known = typeof record?.askedAt === "string" && typeof record.machine === "string";
  return {
    known,
    harness: known ? text(record.harness)?.slice(0, HARNESS_LIMIT) ?? null : null,
    machine: known ? text(record.machine) : null,
    checkout: known ? text(record.checkout) : null,
    cloud: known && isRecord(record.cloud) && typeof record.cloud.id === "string",
    // The cloud session's cse id, which a wake names; the shared record keeps it as the only session id it holds.
    cloudSession: known && isRecord(record.cloud) && typeof record.cloud.id === "string" ? record.cloud.id : null,
    // The cloud session's link as the record keeps it, { kind, id }, which the card makes the link that opens it; never an address.
    cloudLink: known && isSessionLink(record.cloud) ? { kind: record.cloud.kind, id: record.cloud.id } : null,
    // The Claude account that started the cloud session, which only a computer signed in to it wakes; a record without one names none.
    cloudAccount: known && isRecord(record.cloud) ? claudeAccountId(record.cloud.account) : null,
    // The machine id of the computer that asked, and the asking session's Claude account, which tell whose question it is; a record
    // that an earlier release wrote names no machine id, and only its cloud session's account.
    machineId: known && typeof record.machineId === "string" && MACHINE_ID.test(record.machineId) ? record.machineId : null,
    account: !known ? null : Object.hasOwn(record, "account") ? claudeAccountId(record.account) : isRecord(record.cloud) ? claudeAccountId(record.cloud.account) : null,
    launched: known && record.launched === true,
    askedAt: known ? record.askedAt : null,
    held: Object.values(liveHolds(record, now)).length > 0,
    // The holder id of the session that wrote notes or asked the gate, which names it as a note's author or a mention does; null for a record that names none.
    holder: known ? text(record.holder) : null,
    // Which session took the gate's answer first, as the record keeps it, or null before any take.
    taken: readTake(record?.taken)
  };
}
const TAKE_VIA = /* @__PURE__ */ new Set(["wait", "hook", "read"]);
const TAKE_CONTINUATIONS = /* @__PURE__ */ new Set(["wake", "resume", "new-session"]);
function readTake(value) {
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
async function takeGate(projectRoot, key, take) {
  return withRecordLock(projectRoot, recordKey(key), async () => {
    const { record: previous, present } = await readSharedRecord(projectRoot, key);
    const earlier = readTake(previous?.taken);
    if (earlier) return { take: earlier, written: false };
    const recorded = { harness: take.harness, machine: take.machine, machineId: take.machineId, checkout: take.checkout, cloud: take.cloud ? { kind: take.cloud.kind, id: take.cloud.id } : null, launched: take.launched === true, via: take.via, continuation: TAKE_CONTINUATIONS.has(take.continuation) ? take.continuation : null, at: take.at ?? (/* @__PURE__ */ new Date()).toISOString() };
    if (present && previous === null || previous && Object.hasOwn(previous, "taken") && previous.taken != null) return { take: recorded, written: false };
    const asker = previous ?? { ...Object.fromEntries(ASKER_FIELDS.map((field) => [field, field === "launched" ? false : null])), holds: {} };
    const { schemaVersion: _, taken: __, ...fields } = asker;
    await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields, taken: recorded }, null, 2)}
`);
    return { take: recorded, written: true };
  });
}
async function recordGateAskers(projectRoot, keys) {
  const context = askerCall.getStore();
  if (!context || !keys.length) return;
  try {
    const checkout = workspaceLabel(await readWorkspaceIdentity(projectRoot));
    const askedAt = (/* @__PURE__ */ new Date()).toISOString();
    const { thisMachine } = await import("./gate-continuations.mjs");
    const machineId = await thisMachine().then((own) => own.id, () => null);
    const account = await thisClaudeAccount(process.env);
    const shared = { harness: context.harness, machine: hostLabel(), machineId, account, checkout, cloud: context.cloud ? { kind: context.cloud.kind, id: context.cloud.id, account: claudeAccountId(process.env.CLAUDE_CODE_ACCOUNT_UUID) } : null, launched: context.launch !== null, askedAt };
    const { claimHolder } = await import("./slice-claims.mjs");
    for (const key of keys) {
      await withRecordLock(projectRoot, recordKey(key), async () => {
        const previous = await readShared(projectRoot, key);
        const holder = { holder: key.initiative === void 0 && typeof key.holder === "string" ? key.holder : claimHolder() };
        await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...shared, ...holder, holds: liveHolds(previous), ...previous && Object.hasOwn(previous, "taken") ? { taken: previous.taken } : {} }, null, 2)}
`);
      });
    }
    const { keepAskerSessions } = await import("../session/asker-sessions.mjs");
    const sessionId = context.host === "claude-code" || context.host === "codex" || context.host === "antigravity" ? context.sessionId : null;
    const byInitiative = /* @__PURE__ */ new Map();
    for (const key of keys) {
      const initiative = key.initiative ?? (typeof key.named === "string" ? key.named : null);
      byInitiative.set(initiative, [...byInitiative.get(initiative) ?? [], targetOf(key)]);
    }
    for (const [initiative, targets] of byInitiative) await keepAskerSessions(targets, { host: context.host, sessionId, launch: context.launch, checkout: projectRoot, initiative, askedAt });
  } catch {
  }
}
async function setHold(projectRoot, key, holder, until) {
  await withRecordLock(projectRoot, recordKey(key), async () => {
    const previous = await readShared(projectRoot, key);
    const holds = liveHolds(previous);
    if (until === null && !(holder in holds)) return;
    if (until === null) delete holds[holder];
    else holds[holder] = { until: new Date(until).toISOString(), renewedAt: (/* @__PURE__ */ new Date()).toISOString() };
    const asker = previous ?? Object.fromEntries(ASKER_FIELDS.map((field) => [field, field === "launched" ? false : null]));
    const { schemaVersion: _, hold: __, holds: ___, ...fields } = asker;
    await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields, holds }, null, 2)}
`);
  });
}
function holdGates(projectRoot, keys, { leaseMs = holdLeaseMs() } = {}) {
  const holder = randomBytes(8).toString("hex");
  const renew = () => Promise.all(keys.map((key) => setHold(projectRoot, key, holder, Date.now() + leaseMs).catch(() => {
  })));
  let pending = renew();
  const timer = setInterval(() => {
    pending = pending.then(renew);
  }, Math.max(1, Math.floor(leaseMs / 3)));
  timer.unref?.();
  let released = null;
  return {
    ready: pending,
    release: () => released ??= (async () => {
      clearInterval(timer);
      await pending.catch(() => {
      });
      await Promise.all(keys.map((key) => setHold(projectRoot, key, holder, null).catch(() => {
      })));
    })()
  };
}
export {
  ASKER_FIELDS,
  askerContents,
  currentGateAsker,
  holdGates,
  holdLeaseMs,
  readAskerBytes,
  readGateAsker,
  readSessionAsker,
  recordGateAskers,
  takeGate,
  targetOf,
  withGateAsker
};
