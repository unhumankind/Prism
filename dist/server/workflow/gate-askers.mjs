// Generated from src/server/workflow/gate-askers.mts by scripts/native-build/compile.mjs.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { readWorkspaceIdentity, workspaceLabel, hostLabel } from "../review/workspace-identity.mjs";
import { claudeAccountId, thisClaudeAccount } from "../session/claude-account.mjs";
import { isSessionLink } from "../session/session-links.mjs";
import { readRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { runGit } from "./record-store-sync.mjs";
import { parseStoreJson } from "./store-json.mjs";
const ASKER_FIELDS = ["harness", "machine", "machineId", "account", "checkout", "cloud", "launched", "askedAt"];
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const SCHEMA_VERSION = 1;
const HARNESS_LIMIT = 64;
const PERSON_LIMIT = 200;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const DEFAULT_HOLD_MS = 15 * 60 * 1e3;
const cleanText = (value, max = PERSON_LIMIT) => {
  if (typeof value !== "string") return null;
  if (CONTROL_CHARS.test(value)) return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized && normalized.length <= max ? normalized : null;
};
function parseAddressedTo(value) {
  if (value === null || value === void 0) return null;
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
    const obj = value;
    if (obj.kind === "anyone") return { kind: "anyone" };
    if (obj.kind === "person") {
      const name = cleanText(obj.name);
      if (!name) throw new Error("addressedTo person must have a non-empty name of at most 200 characters.");
      const email = obj.email === null || obj.email === void 0 ? null : cleanText(obj.email);
      if (obj.email !== null && obj.email !== void 0 && !email) throw new Error("addressedTo email must be a non-empty string of at most 200 characters.");
      return { kind: "person", name, email };
    }
  }
  throw new Error('addressedTo must be "anyone", a person name, "Name <email>", or null.');
}
function readStoredAddressedTo(value) {
  try {
    return parseAddressedTo(value);
  } catch {
    return null;
  }
}
function readStoredPerson(value) {
  if (!isRecord(value)) return null;
  const obj = value;
  const name = cleanText(obj.name);
  const email = cleanText(obj.email);
  return name || email ? { name, email } : null;
}
async function readGitPerson(projectRoot) {
  const [nameResult, emailResult] = await Promise.all([
    runGit(projectRoot, ["config", "user.name"]).catch(() => ({ text: "" })),
    runGit(projectRoot, ["config", "user.email"]).catch(() => ({ text: "" }))
  ]);
  const name = cleanText(nameResult.text);
  const email = cleanText(emailResult.text);
  return name || email ? { name, email } : null;
}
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
    // The Git user who started the asking session (never a security boundary).
    startedBy: known ? readStoredPerson(record.startedBy) : null,
    // Who the gate is addressed to; read even when session metadata is unknown so reassignments always apply.
    addressedTo: readStoredAddressedTo(record?.addressedTo),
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
async function setGateAddressedTo(projectRoot, key, addressedTo) {
  await withRecordLock(projectRoot, recordKey(key), async () => {
    const previous = await readShared(projectRoot, key);
    const asker = previous ?? { ...Object.fromEntries(ASKER_FIELDS.map((field) => [field, field === "launched" ? false : null])), holds: {} };
    const { schemaVersion: _, addressedTo: __, ...fields } = asker;
    await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...fields, ...addressedTo !== null ? { addressedTo } : {} }, null, 2)}
`);
  });
}
async function recordGateAskers(projectRoot, keys) {
  if (!keys.length) return;
  const context = askerCall.getStore();
  if (!context) {
    try {
      for (const key of keys) {
        if (key.addressedTo !== void 0) await setGateAddressedTo(projectRoot, key, key.addressedTo);
      }
    } catch {
    }
    return;
  }
  try {
    const checkout = workspaceLabel(await readWorkspaceIdentity(projectRoot));
    const askedAt = (/* @__PURE__ */ new Date()).toISOString();
    const { thisMachine } = await import("./gate-continuations.mjs");
    const machineId = await thisMachine().then((own) => own.id, () => null);
    const account = await thisClaudeAccount(process.env);
    const startedBy = await readGitPerson(projectRoot);
    const shared = { harness: context.harness, machine: hostLabel(), machineId, account, checkout, cloud: context.cloud ? { kind: context.cloud.kind, id: context.cloud.id, account: claudeAccountId(process.env.CLAUDE_CODE_ACCOUNT_UUID) } : null, launched: context.launch !== null, askedAt, ...startedBy ? { startedBy } : {} };
    const { claimHolder } = await import("./slice-claims.mjs");
    for (const key of keys) {
      await withRecordLock(projectRoot, recordKey(key), async () => {
        const previous = await readShared(projectRoot, key);
        const holder = { holder: key.initiative === void 0 && typeof key.holder === "string" ? key.holder : claimHolder() };
        const addressedTo = key.addressedTo !== void 0 ? key.addressedTo : readStoredAddressedTo(previous?.addressedTo);
        await writeRecord(projectRoot, recordKey(key), `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...shared, ...holder, ...addressedTo !== null ? { addressedTo } : {}, holds: liveHolds(previous), ...previous && Object.hasOwn(previous, "taken") ? { taken: previous.taken } : {} }, null, 2)}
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
  parseAddressedTo,
  readAskerBytes,
  readGateAsker,
  readGitPerson,
  readSessionAsker,
  recordGateAskers,
  setGateAddressedTo,
  takeGate,
  targetOf,
  withGateAsker
};
