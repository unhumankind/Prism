// Generated from src/server/workflow/gate-resolutions.mts by scripts/native-build/compile.mjs.
import { createHash } from "node:crypto";
import { readWorkspaceIdentity, workspaceLabel, hostLabel } from "../review/workspace-identity.mjs";
import { currentGateAsker } from "./gate-askers.mjs";
import { canonicalJson, MergeConflict, parseVersions } from "./record-merge.mjs";
import { listResolutionAskings, readRecord, removeRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { checkoutParts, readAutonomyEntries, settingResolutionOf } from "./setting-resolutions.mjs";
import { derivedApprovalResolution } from "./artifact-status.mjs";
const SCHEMA_VERSION = 1;
const RESOLVERS = Object.freeze(["review-app", "quoted-answer", "policy", "agent"]);
const REVIEW_APP_ONLY = Object.freeze(["review-app", "agent"]);
const SANDBOX_EXIT_ACCEPTS = Object.freeze(["review-app", "quoted-answer", "agent"]);
const KIND_ACCEPTS = Object.freeze({
  decision: RESOLVERS,
  assistance: RESOLVERS,
  "visual-review": RESOLVERS,
  correctness: REVIEW_APP_ONLY,
  approval: REVIEW_APP_ONLY,
  "sandbox-exit": SANDBOX_EXIT_ACCEPTS,
  "work-item": REVIEW_APP_ONLY
});
const LOWEST_STRENGTH = "recorder-word";
const REFUSED_FIELDS = Object.freeze(["resolver", "strength", "identity", "answer", "via"]);
const RESOLUTION_REFUSED_MESSAGE = "Only the review app's page records a person's answer in a review app, and only a sign-in records a proven resolution; an agent records a quoted answer with quote, a policy with decide, or a closing with reason.";
const WITHDRAWN_REASON = "The person withdrew this question without an answer.";
const CHAT_ALLOW_PREFIX = 'The user allowed this command in chat, as recorded by the agent: "';
const HISTORY_KEPT = 200;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value ? value : null;
const resolutionTarget = (key) => key.initiative === void 0 ? `approval:${key.gate}` : `gate:${key.initiative}/${key.gate}`;
const askingName = (askedAt) => `asking-${createHash("sha256").update(askedAt, "utf8").digest("hex").slice(0, 16)}`;
const askingOf = (key) => typeof key.askedAt === "string" ? { asking: askingName(key.askedAt) } : {};
const recordKey = (key) => key.initiative === void 0 ? { kind: "resolution", gate: key.gate, ...askingOf(key) } : { kind: "resolution", initiative: key.initiative, gate: key.gate, ...askingOf(key) };
const askingKey = (initiative, gate) => ({ initiative, gate: gate.id, askedAt: typeof gate?.askedAt === "string" ? gate.askedAt : null });
const earlierKey = (key) => ({ ...key, askedAt: null });
async function workItemGates(projectRoot, initiative) {
  const ids = /* @__PURE__ */ new Set();
  let record = null;
  try {
    const { bytes } = await readRecord(projectRoot, { kind: "work-item", initiative });
    if (bytes !== null) record = parseStoreJson(bytes);
  } catch {
    return ids;
  }
  if (!isRecord(record)) return ids;
  const add = (value) => {
    if (typeof value === "string") ids.add(value);
  };
  const proposal = (value) => {
    if (!isRecord(value)) return;
    add(value.gate);
    if (Array.isArray(value.artifacts)) {
      for (const artifact of value.artifacts) if (isRecord(artifact)) add(artifact.gate);
    }
  };
  if (Array.isArray(record.questions)) {
    for (const question of record.questions) if (isRecord(question)) add(question.gate);
  }
  proposal(record.proposal);
  if (Array.isArray(record.proposals)) for (const closed of record.proposals) proposal(closed);
  return ids;
}
function gateKindOf(gate, { approval = false, workItems = /* @__PURE__ */ new Set(), record = null } = {}) {
  if (isRecord(record) && record.kind === "sandbox-exit") return "sandbox-exit";
  if (!approval && typeof gate?.id === "string" && workItems.has(gate.id)) return "work-item";
  if (approval) return "approval";
  return typeof gate?.kind === "string" ? gate.kind : "decision";
}
function kindAccepts(kind) {
  return { kind, accepts: [...KIND_ACCEPTS[kind] ?? REVIEW_APP_ONLY], lowestStrength: LOWEST_STRENGTH };
}
function resolutionOf(key, { kind, outcome, choice = null, note = null, resolver, evidence, recordedBy, at }) {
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
    at: at ?? (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function agentRecorder(projectRoot) {
  const checkout = await readWorkspaceIdentity(projectRoot).then(workspaceLabel, () => null);
  return { machine: hostLabel(), harness: currentGateAsker()?.harness ?? null, checkout };
}
function reviewAppRecorder(entry) {
  return { machine: hostLabel(), harness: null, checkout: checkoutParts(entry?.by?.checkout).label };
}
const hasResolutionRecord = (record) => isRecord(record) && typeof record.resolver === "string" && RESOLVERS.includes(record.resolver);
const hasResolution = hasResolutionRecord;
async function readResolutionRecord(projectRoot, key) {
  try {
    const { bytes } = await readRecord(projectRoot, recordKey(key));
    if (bytes === null) return null;
    const value = parseStoreJson(bytes);
    return isRecord(value) && value.schemaVersion === SCHEMA_VERSION ? value : null;
  } catch {
    return null;
  }
}
function readResolutionBytes(bytes) {
  const value = parseStoreJson(bytes);
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) throw new Error(`The resolution record is not one of schemaVersion ${SCHEMA_VERSION}.`);
  return value;
}
function resolutionContents(record) {
  const { schemaVersion: _, ...kept2 } = record;
  return `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...kept2 }, null, 2)}
`;
}
class UnreadableResolutionRecord extends Error {
}
async function storedResolutionRecord(projectRoot, key) {
  const { bytes } = await readRecord(projectRoot, recordKey(key));
  if (bytes === null) return { bytes: null, value: null };
  let value;
  try {
    value = parseStoreJson(bytes);
  } catch {
    value = void 0;
  }
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION) {
    throw new UnreadableResolutionRecord(`The resolution record of the gate ${key.gate}'s asking is not one this release of Prism can read, so Prism keeps it as it is and writes nothing over it.`);
  }
  return { bytes, value };
}
function recordReading(bytes) {
  let value;
  try {
    value = parseStoreJson(bytes);
  } catch {
    return "damaged";
  }
  if (isRecord(value) && value.schemaVersion === SCHEMA_VERSION) return "readable";
  return isRecord(value) && Number.isInteger(value.schemaVersion) && value.schemaVersion > SCHEMA_VERSION ? "newer" : "damaged";
}
async function unreadableResolutionRecord(projectRoot, key) {
  let bytes;
  try {
    ({ bytes } = await readRecord(projectRoot, recordKey(key)));
  } catch {
    return null;
  }
  if (bytes === null) return null;
  const reading = recordReading(bytes);
  return reading === "readable" ? null : reading;
}
async function readResolution(projectRoot, key) {
  const record = await readResolutionRecord(projectRoot, key);
  if (!hasResolution(record)) return null;
  const { schemaVersion: _, ...resolution } = record;
  return resolution;
}
async function recordResolution(projectRoot, key, fields, { strict = false } = {}) {
  try {
    if (typeof key.askedAt !== "string") throw new Error(`The gate ${key.gate} has no askedAt, so its resolution has no asking to be recorded for.`);
    return await withRecordLock(projectRoot, recordKey(key), async () => {
      const { value: previous } = await storedResolutionRecord(projectRoot, key);
      if (hasResolution(previous)) return null;
      const resolution = resolutionOf(key, fields);
      const { schemaVersion: _, ...kept2 } = previous ?? {};
      const contents = `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...kept2, ...resolution }, null, 2)}
`;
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
async function undoResolution(projectRoot, key, written) {
  const previous = written?.previous ?? null;
  const contents = written?.written;
  if (typeof contents !== "string") return;
  await withRecordLock(projectRoot, recordKey(key), async () => {
    const { bytes } = await readRecord(projectRoot, recordKey(key));
    if (bytes === null || !bytes.equals(Buffer.from(contents, "utf8"))) return;
    if (previous) await writeRecord(projectRoot, recordKey(key), `${JSON.stringify(previous, null, 2)}
`);
    else await removeRecord(projectRoot, recordKey(key));
  });
}
async function hasRecordedResolution(projectRoot, key) {
  const names = async (recordKeyOf) => {
    let bytes;
    try {
      ({ bytes } = await readRecord(projectRoot, recordKeyOf));
    } catch {
      return true;
    }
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
function reviewAppResolution({ kind, answer = null, entry }) {
  return {
    kind,
    outcome: answer ? "answered" : "closed",
    choice: answer?.choice ?? null,
    note: answer?.note ?? null,
    resolver: "review-app",
    evidence: { entry: text(entry?.id), by: isRecord(entry?.by) ? entry.by : null },
    recordedBy: reviewAppRecorder(entry),
    at: text(entry?.at) ?? void 0
  };
}
function withdrawnInReviewApp(initiative, gate, history) {
  if (!isRecord(gate) || gate.reason !== WITHDRAWN_REASON || typeof gate.closedAt !== "string") return false;
  const entries = Array.isArray(history) ? history : [];
  const target = resolutionTarget({ initiative, gate: gate.id });
  return entries.some((item) => isRecord(item) && item.action === "gate.withdraw" && item.target === target) || !historyReaches(entries, gate.closedAt);
}
function historyReaches(history, at) {
  if (history.length < HISTORY_KEPT) return true;
  const oldest = history.find(isRecord);
  return typeof oldest?.at === "string" && oldest.at <= at;
}
function derivedResolution(key, gate, { kind, history = [] }) {
  if (!isRecord(gate)) return null;
  const closed = typeof gate.closedAt === "string";
  const base = { gate: key.gate, askedAt: text(gate.askedAt), target: resolutionTarget(key), kind, note: null, strength: LOWEST_STRENGTH, identity: null };
  const by = (machine) => ({ machine, harness: null, checkout: null });
  if (isRecord(gate.answer)) {
    const author = isRecord(gate.answer.by) ? gate.answer.by : null;
    return {
      ...base,
      outcome: "answered",
      choice: gate.answer.choice ?? null,
      note: gate.answer.note ?? null,
      resolver: "review-app",
      evidence: { entry: text(gate.answer.entry), by: author },
      recordedBy: by(checkoutParts(author?.checkout).machine),
      at: text(gate.answer.answeredAt) ?? text(gate.closedAt),
      recorded: false
    };
  }
  if (!closed) return null;
  const at = gate.closedAt;
  const reason = text(gate.reason);
  const entry = reason === WITHDRAWN_REASON ? [...history].reverse().find((item) => isRecord(item) && item.action === "gate.withdraw" && item.target === resolutionTarget(key)) ?? null : null;
  if (reason === WITHDRAWN_REASON && (entry || !historyReaches(history, at))) {
    const author = isRecord(entry?.by) ? entry.by : null;
    return { ...base, outcome: "closed", choice: null, resolver: "review-app", evidence: { entry: text(entry?.id), by: author }, recordedBy: by(checkoutParts(author?.checkout).machine), at, recorded: false };
  }
  if (typeof gate.choice === "string" && gate.closedAt === gate.askedAt) {
    return { ...base, outcome: "answered", choice: gate.choice, resolver: "policy", evidence: { policy: "autonomy", value: "full", setting: null }, recordedBy: by(null), at, recorded: false };
  }
  if (typeof gate.choice === "string" || reason?.startsWith(CHAT_ALLOW_PREFIX)) {
    const quote = typeof gate.choice !== "string" && reason.endsWith('"') ? reason.slice(CHAT_ALLOW_PREFIX.length, -1) : reason;
    return { ...base, outcome: "answered", choice: typeof gate.choice === "string" ? gate.choice : null, resolver: "quoted-answer", evidence: { quote }, recordedBy: by(null), at, recorded: false };
  }
  return { ...base, outcome: "closed", choice: null, resolver: "agent", evidence: { reason }, recordedBy: by(null), at, recorded: false };
}
const capitalized = (value) => value.charAt(0).toUpperCase() + value.slice(1);
const on = (machine) => typeof machine === "string" && machine ? ` on ${machine}` : "";
function setterWords(entry) {
  const where = on(entry?.recordedBy?.machine);
  if (entry?.resolver === "review-app") return `${text(entry.evidence?.by?.name) ?? "A person"} in the review app${where}`;
  if (entry?.resolver === "quoted-answer") return `The person, as an agent${where} quoted,`;
  return `An agent${where}`;
}
function resolutionWords(resolution, { autonomyEntries = [] } = {}) {
  const where = on(resolution?.recordedBy?.machine);
  const evidence = isRecord(resolution?.evidence) ? resolution.evidence : {};
  const name = text(evidence.by?.name) ?? "A person";
  let resolver;
  let because;
  if (resolution.resolver === "review-app") {
    resolver = resolution.outcome === "closed" ? `${name} withdrew this question in the review app${where} without an answer.` : `${name} answered in the review app${where}.`;
    because = text(evidence.entry) ? "The review app's history keeps this answer." : "Prism kept no history entry for this answer.";
  } else if (resolution.resolver === "quoted-answer") {
    resolver = `An agent${where} recorded the person's answer from the conversation.`;
    because = `Quote: \u201C${String(evidence.quote ?? "")}\u201D`;
  } else if (resolution.resolver === "policy") {
    const value = text(evidence.value) ?? "conservative";
    resolver = `${capitalized(value)} autonomy settled this without asking.`;
    const setting = typeof evidence.setting === "string" ? autonomyEntries.find((entry) => isRecord(entry) && entry.id === evidence.setting) : null;
    because = setting ? `${setterWords(setting)} set autonomy to ${text(setting.value) ?? value}.` : "Prism did not record who set autonomy then.";
  } else {
    resolver = `An agent${where} closed this without an answer.`;
    because = text(evidence.reason) ? `Reason: ${evidence.reason}` : "The agent gave no reason.";
  }
  return { resolver, evidence: because, strength: strengthWords(resolution) };
}
function strengthWords(resolution) {
  return resolution.strength === "signed-in" && isRecord(resolution.identity) ? `Proven by the sign-in of ${text(resolution.identity.name) ?? "an unnamed person"} through ${text(resolution.identity.signIn) ?? "an unnamed sign-in"}.` : `Not proven: this rests on the word of ${resolution.resolver === "review-app" ? "the review app" : "the agent"}${on(resolution?.recordedBy?.machine)}.`;
}
function settingWords(setting) {
  const where = on(setting?.recordedBy?.machine);
  const evidence = isRecord(setting?.evidence) ? setting.evidence : {};
  const setter = setting?.resolver === "review-app" ? `Set by ${text(evidence.by?.name) ?? "a person"} in the review app${where}.` : setting?.resolver === "quoted-answer" ? `Set by the person's words that an agent${where} quoted: \u201C${String(evidence.quote ?? "")}\u201D` : `Set by an agent${where}; no person's answer stands behind it.`;
  return { setter, evidence: `${setterWords(setting)} set autonomy to ${text(setting?.value) ?? "conservative"}.`, strength: strengthWords(setting) };
}
function withWords(resolution, recorded, options = {}) {
  return { ...resolution, recorded, words: resolutionWords(resolution, options) };
}
const withdrawalEntry = (key, history) => [...Array.isArray(history) ? history : []].reverse().find((item) => isRecord(item) && item.action === "gate.withdraw" && item.target === resolutionTarget(key)) ?? null;
function contradictedByAnswer(record, gate) {
  if (!isRecord(gate) || !isRecord(gate.answer)) return false;
  const entry = isRecord(record.evidence) ? text(record.evidence.entry) : null;
  const answered = text(gate.answer.entry);
  return !(record.resolver === "review-app" && record.outcome === "answered" && (record.choice ?? null) === (gate.answer.choice ?? null) && (!entry || !answered || entry === answered));
}
function statesOwnEnding(record, gate, { key, history = [] }) {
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
async function ownResolutionRecord(projectRoot, key, gate, { history = [], record = void 0 } = {}) {
  const own = record === void 0 ? await readResolutionRecord(projectRoot, key) : record;
  if (hasResolution(own) && !contradictedByAnswer(own, gate)) return own;
  const earlier = await readResolutionRecord(projectRoot, earlierKey(key));
  return statesOwnEnding(earlier, gate, { key, history }) ? earlier : null;
}
async function gateResolution(projectRoot, key, gate, { kind, history = [], autonomyEntries = [], record = void 0 }) {
  const written = await ownResolutionRecord(projectRoot, key, gate, { history, record });
  if (written) {
    const { schemaVersion: _, ...resolution2 } = written;
    return withWords({ ...resolution2, askedAt: resolution2.askedAt ?? null }, true, { autonomyEntries });
  }
  const derived = derivedResolution(key, gate, { kind, history });
  if (!derived) return null;
  const { recorded: __, ...resolution } = derived;
  return withWords(resolution, false, { autonomyEntries });
}
async function coordinationResolutions(projectRoot, initiative, state) {
  const pending = Array.isArray(state?.pending) ? state.pending.filter(isRecord) : [];
  const closed = Array.isArray(state?.closed) ? state.closed.filter(isRecord) : [];
  const history = Array.isArray(state?.history) ? state.history : [];
  const [workItems, autonomyEntries] = await Promise.all([workItemGates(projectRoot, initiative), readAutonomyEntries(projectRoot, initiative)]);
  const resolutions = {};
  const gateKinds = {};
  for (const gate of pending) {
    if (typeof gate.id !== "string") continue;
    const key = askingKey(initiative, gate);
    const record = await readResolutionRecord(projectRoot, key);
    const kind = gateKindOf(gate, { workItems, record });
    gateKinds[gate.id] = kindAccepts(kind);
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
async function resolutionsOf(projectRoot, initiative, gates, state) {
  const history = Array.isArray(state?.history) ? state.history : [];
  const [workItems, autonomyEntries] = await Promise.all([workItemGates(projectRoot, initiative), readAutonomyEntries(projectRoot, initiative)]);
  const resolutions = {};
  for (const gate of gates) {
    if (!isRecord(gate) || typeof gate.id !== "string") continue;
    const key = askingKey(initiative, gate);
    const record = await readResolutionRecord(projectRoot, key);
    const resolution = await gateResolution(projectRoot, key, gate, { kind: gateKindOf(gate, { workItems, record }), history, autonomyEntries, record });
    if (resolution) resolutions[gate.id] = resolution;
  }
  return resolutions;
}
const resolvedByLine = (resolution) => `Resolved by: ${resolution.words.resolver} ${resolution.words.strength}`;
function refusedResolutionField(value) {
  return isRecord(value) ? REFUSED_FIELDS.find((field) => Object.hasOwn(value, field)) ?? null : null;
}
function kept(left, right) {
  if (hasResolution(left) !== hasResolution(right)) return hasResolution(left) ? left : right;
  if (hasResolution(left)) {
    const [l, r] = [RESOLVERS.indexOf(left.resolver), RESOLVERS.indexOf(right.resolver)];
    if (l !== r) return l < r ? left : right;
  }
  return canonicalJson(left) <= canonicalJson(right) ? left : right;
}
function mergeResolutionRecord(versions) {
  try {
    const { local, upstream } = parseVersions(versions, () => null);
    if (!isRecord(local) || !isRecord(upstream)) throw new MergeConflict("A version of the resolution record is not a JSON object.");
    return { contents: `${JSON.stringify(kept(local, upstream), null, 2)}
` };
  } catch (caught) {
    return { conflict: caught instanceof MergeConflict ? caught.message : `The resolution record versions could not be merged: ${caught.message}` };
  }
}
async function approvalResolution(projectRoot, gate, statusRecord) {
  if (!isRecord(gate) || typeof gate.id !== "string") return null;
  const key = { gate: gate.id, askedAt: text(gate.askedAt) };
  const own = typeof key.askedAt === "string" ? await readResolutionRecord(projectRoot, key) : null;
  if (hasResolution(own) && !contradictedByAnswer(own, gate)) {
    const { schemaVersion: _, ...resolution2 } = own;
    return withWords({ ...resolution2, askedAt: resolution2.askedAt ?? null }, true);
  }
  const derived = derivedApprovalResolution(gate, statusRecord);
  if (!derived) return null;
  const { recorded: __, ...resolution } = derived;
  return withWords(resolution, false);
}
async function recordApprovalResolutions(projectRoot, ended) {
  for (const { gate, ...fields } of ended) {
    if (!isRecord(gate) || typeof gate.id !== "string") continue;
    await recordResolution(projectRoot, { gate: gate.id, askedAt: text(gate.askedAt) }, { kind: "approval", ...fields });
  }
}
export {
  KIND_ACCEPTS,
  LOWEST_STRENGTH,
  REFUSED_FIELDS,
  RESOLUTION_REFUSED_MESSAGE,
  RESOLVERS,
  UnreadableResolutionRecord,
  WITHDRAWN_REASON,
  agentRecorder,
  approvalResolution,
  askingKey,
  askingName,
  coordinationResolutions,
  derivedResolution,
  gateKindOf,
  gateResolution,
  hasRecordedResolution,
  hasResolutionRecord,
  kindAccepts,
  mergeResolutionRecord,
  ownResolutionRecord,
  readResolution,
  readResolutionBytes,
  readResolutionRecord,
  recordApprovalResolutions,
  recordResolution,
  refusedResolutionField,
  resolutionContents,
  resolutionTarget,
  resolutionWords,
  resolutionsOf,
  resolvedByLine,
  reviewAppRecorder,
  reviewAppResolution,
  settingWords,
  statesOwnEnding,
  undoResolution,
  unreadableResolutionRecord,
  withWords,
  withdrawnInReviewApp,
  workItemGates
};
