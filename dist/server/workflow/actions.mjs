// Generated from src/server/workflow/actions.mts by scripts/native-build/compile.mjs.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { realpath } from "node:fs/promises";
import { listComponents } from "./components.mjs";
import { appendIndexHistory } from "./index-history.mjs";
import { readInitiativeWithClaims } from "./initiative.mjs";
import { SLUG_PATTERN } from "./initiative-graph.mjs";
import { isStoreWithoutCheckout, recordStoreOf, storeFormatOf } from "./record-store.mjs";
import { runGit } from "./record-store-sync.mjs";
import { storeFormatMessage } from "./store-format.mjs";
import { REPOSITORY_NAME } from "./repository-names.mjs";
import { withoutCredentials } from "./remote-url.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { readRoadmap, readRoadmapRecord, updateRoadmap, workspaceNameProblem } from "./roadmap.mjs";
import { roadmapEntry, shippedActionReason, shippedDecision } from "./shipped-history.mjs";
import { earlierReason, INITIATIVE_SETTINGS, readCoordinationState, recordPersonAction, TAKEN_REASON, validEarlierName } from "./state.mjs";
import { recordWorkItemAnswer } from "./work-items.mjs";
import { recommendedChoice } from "./format-migrations.mjs";
import { RERUNNABLE, RUN_ID, allRuns, answerMigrationRun, answerRevision, closedReason, continueMigrationRun, failContinuation, followedRun, questionPoints, readRun, rerunMigration, settledRunLaunches, takesAnswers } from "./migration-runs.mjs";
import { ambiguousApprovalMessage, ANSWERED_APPROVAL_KEPT_MS, answerArtifactApproval, answeredApprovalGates, answerStoreQuestion, applyPersonNote, heldGate, pendingApprovalGates, pendingGateAsked, storeArtifactTarget, storeNoteTarget, storeQuestionTarget, withdrawArtifactApproval } from "./store-artifacts.mjs";
import { locationArtifact, NOTE_ID, scopeFolder } from "./artifact-paths.mjs";
import { continueSent, goalRoutes, heldDeliveries, heldHere, NO_RECORD, rememberHeldHere, sessionAskerKey, storedSessionWorkItem, TEAMMATE_REPLY } from "./note-deliveries.mjs";
import { readWorkflowConfig } from "./workflow-config.mjs";
import { readProjectSettings, SETTINGS, storeProjectSettings } from "./project-settings.mjs";
import { readProjectRecord, writeProjectRecord } from "./project-settings-store.mjs";
import { checkSetting, checkTracker } from "./setting-rules.mjs";
import { WITHDRAWN_REASON } from "./gate-wait.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { checkoutLabel, hostLabel as machineLabel, readWorkspaceIdentity } from "../review/workspace-identity.mjs";
import { appendAutonomyEntry, readAutonomyEntries, reviewAppAutonomyEntry, settingResolutionOf } from "./setting-resolutions.mjs";
import { settingWords } from "./gate-resolutions.mjs";
import { confirmInstall, confirmLaunch, installText } from "../session/launch-confirmation.mjs";
import { installAgent, removeAgent, updateAgent } from "../session/agent-installs.mjs";
import { answerRequest, launchRequests } from "../session/permission-requests.mjs";
import { HOSTS, resolveHost } from "../session/launch-hosts.mjs";
import { isCloudSessionId, keepGateWake, sendWake, wakePointer } from "../session/cloud-wakes.mjs";
import { signedInClaudeAccount, thisClaudeAccount } from "../session/claude-account.mjs";
import { claimContinuation, continuationView, deliveryContinuationKey, effectiveState, finishContinuation, liveClaim, partyIsHere, readContinuation, restoreContinuation, serializeContinuation, thisMachine, thisParty, waitsOnPerson } from "./gate-continuations.mjs";
import { parseAddressedTo, setGateAddressedTo } from "./gate-askers.mjs";
import { answerTargets, gateOwner, presetTarget, REPLY_CONSEQUENCES, TEAMMATE_CONTINUE, TEAMMATE_NOTE, waitingReason, withAnswerTarget } from "./answer-targets.mjs";
import { personsComputers, readComputers } from "./computers.mjs";
import { ACP_ID_PATTERN, agentsFolder, isAcpHost, OWN_INTEGRATION_IDS, OWN_INTEGRATION_REASON, readInstalls } from "../session/acp-agents.mjs";
import { LAUNCH_ID_PATTERN, launchFolder, readLaunchRecord } from "../session/launch-records.mjs";
import { AUTOMATIC, AUTOMATIC_LABEL, PrismRunsError, readPrismRunsChoice, writePrismRunsChoice } from "../session/prism-runs.mjs";
import { choiceReasons, nameRuleBreach, NAME_RULE_MESSAGES, readRunOptions, RUN_KINDS, validProvider } from "../session/run-options.mjs";
import {
  answerLaunchGate,
  gateOfLaunch,
  hostAvailability,
  initiativeRunning,
  launchEndReason,
  launchGone,
  launchRunStatus,
  launchRunningMessage,
  LaunchError,
  listLaunches,
  resumeLaunch,
  hostSessionRunning,
  resumeRefusal,
  startAskerResume,
  startLaunch,
  stopLaunch
} from "../session/launched-sessions.mjs";
const GATE_ID = /^gate-[0-9a-f]{8,32}$/;
const APPROVAL_ID = /^approval-[0-9a-f]{8,32}$/;
const QUESTION_GATE_ID = /^gate-[0-9a-f]{16}$/;
const NOTE_LIMIT = 4e3;
const SCOPE_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/;
const LINE_LIMIT = 16;
class ActionError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ActionError";
    this.code = code;
    Object.assign(this, details);
  }
}
const fail = (code, message, details) => new ActionError(code, message, details);
const order = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const option = (value, label, consequence = null) => ({ value, label, consequence });
function field(name, kind, label, extra = {}) {
  return { name, kind, label, options: null, required: false, requiredWhen: null, maxLength: null, multiline: null, ...extra };
}
const choice = (name, label, options, extra = {}) => field(name, "choice", label, { options, ...extra });
const choices = (name, label, options, extra = {}) => field(name, "choices", label, { options, ...extra });
const toggle = (name, label, off, on) => field(name, "toggle", label, { options: [option("off", "Off", off), option("on", "On", on)], required: true });
const text = (name, label, maxLength, extra = {}) => field(name, "text", label, { maxLength, multiline: false, ...extra });
const REPLY_ID = /^r-[0-9a-f]{16}$/;
const HOLDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const MACHINE_TARGETS = ["machine:prism-runs"];
function parseTarget(reference) {
  if (typeof reference !== "string") return null;
  let match = /^initiative:([^/]+)$/.exec(reference);
  if (match && SLUG_PATTERN.test(match[1])) return { kind: "initiative", reference, initiative: match[1] };
  match = /^slice:([^/]+)\/([^/]+)$/.exec(reference);
  if (match && SLUG_PATTERN.test(match[1]) && SLUG_PATTERN.test(match[2])) return { kind: "slice", reference, initiative: match[1], slice: match[2] };
  match = /^gate:([^/]+)\/([^/]+)$/.exec(reference);
  if (match && SLUG_PATTERN.test(match[1]) && GATE_ID.test(match[2])) return { kind: "gate", reference, initiative: match[1], gate: match[2] };
  match = /^approval:(.+)$/.exec(reference);
  if (match && APPROVAL_ID.test(match[1])) return { kind: "approval", reference, gate: match[1] };
  match = /^artifact:([^:]+):([^:]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1])) return { kind: "artifact", reference, scope: match[1], path: match[2] };
  match = /^note:([^:]+):([^:#]+)#([^#]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1]) && NOTE_ID.test(match[3])) return { kind: "note", reference, scope: match[1], location: match[2], note: match[3] };
  match = /^note-gate:([^:]+):([^:#]+)#([^#]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1]) && QUESTION_GATE_ID.test(match[3])) return { kind: "note-gate", reference, scope: match[1], location: match[2], gate: match[3] };
  match = /^note-delivery:([^:]+):([^:#]+)#([^#/@]+)(?:\/([^#/@]+))?@([^@]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1]) && NOTE_ID.test(match[3]) && (match[4] === void 0 || REPLY_ID.test(match[4])) && HOLDER_ID.test(match[5])) {
    return { kind: "note-delivery", reference, scope: match[1], location: match[2], note: match[3], reply: match[4] ?? null, session: match[5] };
  }
  match = /^launch:(.+)$/.exec(reference);
  if (match && LAUNCH_ID_PATTERN.test(match[1])) return { kind: "launch", reference, launch: match[1] };
  match = /^migration-run:(.+)$/.exec(reference);
  if (match && RUN_ID.test(match[1])) return { kind: "migration-run", reference, run: match[1] };
  match = /^index:([^/]+)\/([^/]+)$/.exec(reference);
  if (match && REPOSITORY_NAME.test(match[1]) && REPOSITORY_NAME.test(match[2])) return { kind: "index", reference, identity: `${match[1]}/${match[2]}` };
  match = /^agent:(.+)$/.exec(reference);
  if (match && ACP_ID_PATTERN.test(match[1])) return { kind: "agent", reference, agent: match[1] };
  if (MACHINE_TARGETS.includes(reference)) return { kind: "machine", reference, machine: reference.slice("machine:".length) };
  if (reference === "settings:project") return { kind: "settings-project", reference };
  if (reference === "settings:workspace") return { kind: "settings-workspace", reference };
  return null;
}
const unknownTarget = (reference) => fail("unknown_target", `No action target ${JSON.stringify(String(reference ?? ""))} exists on this page.`);
async function checkoutComponents(root) {
  const config = await readWorkflowConfig(root);
  const listed = listComponents(config);
  const repository = listed.repository ?? "root";
  if (listed.problem || listed.declared.length === 0) return [{ identity: `${repository}/${repository}`, folder: "", root }];
  return listed.declared.map((component) => ({ identity: component.component, folder: component.folder, root }));
}
async function indexComponents(projectRoot, checkouts = null) {
  if (checkouts === null) return checkoutComponents(projectRoot);
  const byRepository = /* @__PURE__ */ new Map();
  for (const root of checkouts) {
    const components = await checkoutComponents(root).catch(() => []);
    const repository = components[0]?.identity.split("/")[0];
    if (repository && !byRepository.has(repository)) byRepository.set(repository, components);
  }
  return [...byRepository].sort(([left], [right]) => order(left, right)).flatMap(([, components]) => components);
}
async function listActionTargets({ projectRoot, kind, checkouts = null }) {
  if (kind !== "index") throw fail("unknown_target", "Only index targets are listed.");
  return { targets: (await indexComponents(projectRoot, checkouts)).map((component) => `index:${component.identity}`) };
}
const listingReads = new AsyncLocalStorage();
const readsOf = () => listingReads.getStore() ?? {};
async function initiativeExists(projectRoot, initiative, record) {
  if (record) return true;
  const roadmap = await (readsOf().roadmap ?? readRoadmap)(projectRoot).catch(() => null);
  return Boolean(roadmap?.loaded?.record?.initiatives?.some((item) => item.id === initiative));
}
const storeRefusal = (error) => fail(error.code, error.message, { unavailable: true });
const storeRefused = (error) => error?.name === "ArtifactError" && typeof error.code === "string";
async function pendingApprovals(projectRoot, id) {
  const config = await readWorkflowConfig(projectRoot);
  if ((config.workspace?.store ?? null) === null) return [];
  const gates = await (readsOf().pendingApprovalGates ?? pendingApprovalGates)(projectRoot).catch((error) => {
    if (error?.code === "store_not_configured") return [];
    throw storeRefused(error) ? storeRefusal(error) : error;
  });
  return gates.filter((gate) => gate.id === id);
}
async function seenArtifact(projectRoot, parsed) {
  return storeArtifactTarget(projectRoot, parsed.scope, parsed.path).catch((error) => {
    throw storeRefused(error) ? storeRefusal(error) : error;
  });
}
function deliveryKey({ scope, below, note, reply, session }) {
  return deliveryContinuationKey(`note-delivery:${scope}:${below}#${note}${reply === null ? "" : `/${reply}`}@${session}`);
}
function belowScopeFolder(scope, location) {
  const folder = scopeFolder(scope);
  return folder === "" ? location : location.slice(folder.length + 1);
}
async function readTarget(projectRoot, parsed, indexer, state = void 0, env = process.env, checkouts = null, readOptions = null) {
  if (SETTINGS_KINDS.includes(parsed.kind)) return readSettingsTarget(projectRoot, parsed, env);
  if (parsed.kind === "migration-run") {
    const root = await realpath(projectRoot);
    const record2 = await readRun(root, parsed.run).catch((error) => {
      throw typeof error?.code === "string" ? storeRefusal(error) : error;
    });
    if (!record2) throw unknownTarget(parsed.reference);
    const followed = RERUNNABLE.has(record2.status) ? followedRun(await allRuns(root).catch(() => []), record2) : false;
    return { ...parsed, runRecord: record2, followed };
  }
  if (parsed.kind === "artifact") {
    const artifact = await seenArtifact(projectRoot, parsed);
    if (!artifact) throw unknownTarget(parsed.reference);
    return { ...parsed, artifact };
  }
  if (parsed.kind === "note") {
    const found = await storeNoteTarget(projectRoot, parsed.scope, parsed.location, parsed.note).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    if (!found) throw unknownTarget(parsed.reference);
    const person = { name: (await authorOf(projectRoot, { store: true })).name, host: personHost() };
    return { ...parsed, artifact: found, noteRecord: found.note, person };
  }
  if (parsed.kind === "note-delivery") {
    const found = await storeNoteTarget(projectRoot, parsed.scope, parsed.location, parsed.note).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    const written = !found ? null : parsed.reply === null ? found.note : found.note.replies.find((reply) => reply.id === parsed.reply) ?? null;
    const delivery = written?.author?.type === "person" ? written.deliveries.find((entry2) => entry2.session === parsed.session) ?? null : null;
    if (!found || !delivery) throw unknownTarget(parsed.reference);
    const workItem = found.note.author?.type === "agent" && found.note.author.session === parsed.session ? found.note.author.workItem ?? null : null;
    const entry = await sessionTargetsOf(projectRoot, parsed.session, { workItem, env, readOptions });
    const continuationRecord = await readContinuation(projectRoot, deliveryKey({ scope: parsed.scope, below: parsed.location, note: parsed.note, reply: parsed.reply, session: parsed.session }));
    const launchEnded = await startedLaunchEnded(continuationRecord, delivery, env);
    const held = delivery.state === "pending" && delivery.goesTo?.kind === "with-answer";
    return { ...parsed, artifact: found, noteRecord: found.note, delivery, entry, workItem, continuationRecord, launchEnded, held };
  }
  if (parsed.kind === "note-gate") {
    const found = await storeQuestionTarget(projectRoot, parsed.scope, parsed.location, parsed.gate).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    const asker = await askerOf(projectRoot, { gate: parsed.gate, target: parsed.reference }, env);
    const answeredRecently = found?.gate.status === "answered" && Date.now() - (Date.parse(found.gate.answer.answeredAt) || 0) <= ANSWERED_APPROVAL_KEPT_MS;
    const listed = answeredRecently && (asker.known || await readContinuation(projectRoot, { gate: parsed.gate, target: parsed.reference }) !== null);
    if (!found || !(found.gate.status === "pending" || listed)) throw unknownTarget(parsed.reference);
    const gateRecord = { ...found.gate, artifact: { path: found.path, scope: found.scope } };
    const context2 = { ...parsed, gateRecord, question: found, revision: found.revision, asker };
    await withContinuationRecord(projectRoot, context2, env);
    if (state === void 0) {
      context2.continuation = await continuationOf(projectRoot, context2, env, readOptions);
      context2.targeting = await targetingOf(projectRoot, context2, env);
    }
    return context2;
  }
  if (parsed.kind === "approval") {
    const pending = await pendingApprovals(projectRoot, parsed.gate);
    const asker = await askerOf(projectRoot, { gate: parsed.gate }, env);
    const listed = pending.length === 0 && (asker.known || await readContinuation(projectRoot, { gate: parsed.gate }) !== null);
    const gates = pending.length ? pending : listed ? await answeredApprovals(projectRoot, parsed.gate) : [];
    if (!gates.length) throw unknownTarget(parsed.reference);
    const context2 = { ...parsed, gateRecord: gates[0], ambiguous: gates.length > 1 ? ambiguousApprovalMessage(parsed.gate, gates) : null, asker };
    await withContinuationRecord(projectRoot, context2, env);
    if (state === void 0) {
      context2.continuation = await continuationOf(projectRoot, context2, env, readOptions);
      context2.targeting = await targetingOf(projectRoot, context2, env);
    }
    return context2;
  }
  if (parsed.kind === "launch") {
    const view2 = (await listLaunches({ projectRoot, env })).launches.find((item) => item.id === parsed.launch);
    if (!view2) throw unknownTarget(parsed.reference);
    const status = await launchRunStatus({ id: parsed.launch, env });
    const resumeReason2 = status === "running" ? "The session is running." : await resumeRefusal({ id: parsed.launch, env });
    const shipped2 = view2.initiative === null ? null : await shippedDecision(projectRoot, view2.initiative).catch(() => null);
    const folder = launchFolder(env, parsed.launch);
    const record2 = await readLaunchRecord(folder);
    const permissions = await launchRequests(folder, record2).catch(() => []);
    const askerResume = record2?.askerResume ?? null;
    return { ...parsed, view: view2, initiative: view2.initiative, running: status === "running", resumeReason: resumeReason2, shipped: shipped2, permissions, askerResume };
  }
  if (parsed.kind === "agent") {
    const installed = readInstalls(env).find((item) => item.id === parsed.agent) ?? null;
    return { ...parsed, installed, present: existsSync(path.join(agentsFolder(env), parsed.agent)) };
  }
  if (parsed.kind === "machine") {
    return { ...parsed, prismRuns: await readPrismRunsChoice(env), hosts: await hostAvailability({ env }), readOptions: readOptions ?? runOptionsReader(projectRoot, env) };
  }
  if (parsed.kind === "index") {
    const component = (await indexComponents(projectRoot, checkouts)).find((item) => item.identity === parsed.identity);
    if (!component) throw unknownTarget(parsed.reference);
    const status = await Promise.resolve(indexer.status(component.root, component)).catch(() => null);
    return { ...parsed, component, indexState: status?.state ?? null };
  }
  const running = parsed.kind === "initiative" ? initiativeRunning({ projectRoot, initiative: parsed.initiative, env }) : null;
  running?.catch(() => {
  });
  const coordination = state ?? await readCoordinationState({ projectRoot, initiative: parsed.initiative }).then((read) => ({ exists: read.exists, revision: read.revision, state: read.state, valid: read.valid }));
  const { loaded } = await readInitiativeWithClaims(projectRoot, parsed.initiative).catch(() => ({ loaded: { exists: false, record: null } }));
  const record = loaded.exists ? loaded.record : null;
  const shipped = await shippedDecision(projectRoot, parsed.initiative).catch(() => null);
  const context = { ...parsed, coordination, record, shipped, initiativeTarget: `initiative:${parsed.initiative}` };
  if (parsed.kind === "initiative" && !await initiativeExists(projectRoot, parsed.initiative, record)) throw unknownTarget(parsed.reference);
  if (parsed.kind === "initiative" || parsed.kind === "slice") {
    context.autonomyEntries = await readAutonomyEntries(projectRoot, parsed.initiative);
    context.hosts = await hostAvailability({ env });
    context.readOptions = readOptions ?? runOptionsReader(projectRoot, env);
  }
  if (parsed.kind === "initiative") {
    context.launchRunning = await running;
    const host = launchHostOf(context);
    if (isAcpHost(host) && context.hosts.find((item) => item.host === host)?.available && !(context.coordination.exists && !context.coordination.valid)) {
      context.launchReport = await context.readOptions({ host, purpose: "coordinator" });
    } else if (host === "antigravity" && context.hosts.find((item) => item.host === host)?.available && !(context.coordination.exists && !context.coordination.valid)) {
      const { antigravityPluginStatus } = await import("../review/harness-plugins.mjs");
      const plugin = await antigravityPluginStatus(env);
      if (plugin.state !== "ready") context.launchReport = { state: "failed", reason: plugin.reason };
    }
  }
  if (parsed.kind === "slice" && !(record?.slices && Object.hasOwn(record.slices, parsed.slice))) throw unknownTarget(parsed.reference);
  if (parsed.kind === "gate") {
    const gate = (coordination.state?.pending ?? []).find((item) => isRecord(item) && item.id === parsed.gate) ?? takenTarget(coordination.state, parsed.gate);
    if (!gate) throw unknownTarget(parsed.reference);
    context.gateRecord = gate;
    context.asker = await askerOf(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, env);
    context.launchedGate = await gateOfLaunch({ projectRoot, initiative: parsed.initiative, gate: parsed.gate, env });
    await withContinuationRecord(projectRoot, context, env);
    context.notTaken = Boolean(gate.answer) && gate.reason !== TAKEN_REASON && Date.now() - (Date.parse(gate.answer.answeredAt ?? "") || 0) > ANSWERED_APPROVAL_KEPT_MS && context.asker.taken === null && !await waitsOnPersonHere(context, env);
    if (state === void 0) {
      context.continuation = await continuationOf(projectRoot, context, env, readOptions);
      context.targeting = await targetingOf(projectRoot, context, env);
    }
  }
  return context;
}
async function waitsOnPersonHere(context, env) {
  const here = await hereOf(context, env);
  const view2 = continuationView(context.continuationRecord ?? null, here);
  if (!view2) return false;
  const asker = context.asker ?? {};
  const own = ["waiting", "open"].includes(asker.state) || asker.launched || gateOwner({ known: Boolean(asker.known), machineId: asker.machineId ?? null, account: asker.account ?? null }, here) !== "teammate";
  return waitsOnPerson(view2, own);
}
function takenTarget(state, id) {
  const closed = Array.isArray(state?.closed) ? state.closed : [];
  const gate = closed.findLast((item) => isRecord(item) && item.id === id);
  if (gate?.reason !== TAKEN_REASON || !isRecord(gate.answer)) return null;
  return Date.now() - (Date.parse(gate.answer.answeredAt ?? "") || 0) <= ANSWERED_APPROVAL_KEPT_MS ? gate : null;
}
async function askerOf(projectRoot, key, env) {
  const [{ readGateAsker, targetOf }, { askerState, readAskerSessions }] = await Promise.all([import("./gate-askers.mjs"), import("../session/asker-sessions.mjs")]);
  const read = await readGateAsker(projectRoot, key);
  const kept = await readAskerSessions(env).catch(() => ({}));
  const target = targetOf(key);
  const own = read.known && Object.hasOwn(kept, target) ? kept[target] : null;
  const state = await askerState(read, own, env).catch(() => ({ state: "unknown", reason: "Prism cannot tell whether this session is open." }));
  return { ...state, taken: read.taken, known: read.known, harness: read.harness, machine: read.machine, machineId: read.machineId, account: read.account, checkout: read.checkout, cloud: read.cloud, cloudSession: read.cloudSession, cloudAccount: read.cloudAccount, launched: read.launched, kept: own, holder: read.holder };
}
async function withContinuationRecord(projectRoot, context, env) {
  const key = gateKey(context);
  const [record, machine] = await Promise.all([readContinuation(projectRoot, key), thisMachine(env).catch(() => null)]);
  context.continuationRecord = record;
  context.machine = machine;
}
async function answeredApprovals(projectRoot, id) {
  const config = await readWorkflowConfig(projectRoot);
  if ((config.workspace?.store ?? null) === null) return [];
  const gates = await (readsOf().answeredApprovalGates ?? answeredApprovalGates)(projectRoot).catch((error) => {
    if (error?.code === "store_not_configured") return [];
    throw storeRefused(error) ? storeRefusal(error) : error;
  });
  return gates.filter((gate) => gate.id === id);
}
const settingsOf = (context) => (context.coordination.valid ? context.coordination.state?.settings : null) ?? {};
function setting({ name, label, fields, effect, confirm = null, value, stored = null, after = (values) => values.value, ignores = () => [], setBy = null }) {
  return {
    ...setBy ? { setBy } : {},
    id: `initiative.${name}`,
    kinds: ["initiative", "slice"],
    label,
    group: "Initiative settings",
    effect,
    target: (context) => context.initiativeTarget,
    fields: typeof fields === "function" ? fields : () => fields,
    value,
    ...stored ? { stored } : {},
    context: () => null,
    recommended: () => null,
    confirm: () => confirm,
    revision: (context) => context.coordination.revision,
    unavailable: () => null,
    ignores,
    after,
    change: (context, after2) => ({ setting: { name, value: after2 } })
  };
}
const NEXT_AGENT = "Applies to agents started after the change.";
const autonomyOf = (context) => settingsOf(context).autonomy ?? "conservative";
function autonomySetBy(context) {
  const setting2 = context.coordination.valid ? settingResolutionOf(context.coordination.state, context.autonomyEntries ?? []) : null;
  return setting2 ? { ...setting2, words: settingWords(setting2) } : null;
}
const OWN_RUNS_ON_ACP = "Prism's own runs do not run on ACP agents.";
const OWN_RUNS_ON_ANTIGRAVITY = "Antigravity does not support read-only format migration runs yet.";
function hostOptions(context, consequence, { ownRuns = false } = {}) {
  const hosts = context.hosts ?? HOSTS.map(({ host, label }) => ({ host, label, available: false, reason: null }));
  return hosts.map(({ host, label, available, reason }) => {
    const why = ownRuns && isAcpHost(host) ? OWN_RUNS_ON_ACP : ownRuns && host === "antigravity" ? OWN_RUNS_ON_ANTIGRAVITY : available ? null : reason ?? `${label} was not found.`;
    return { value: host, label, consequence: consequence(label), reason: why };
  });
}
const hostLabel = (context, host) => context.hosts?.find((item) => item.host === host)?.label ?? host;
const firstFoundHost = (context) => context.hosts?.find((item) => item.available)?.host ?? null;
const HOST_DEFAULT_CHOICE = Object.freeze({ model: null, effort: null, typed: false });
function fullEntry(stored) {
  const entry = isRecord(stored) ? stored : {};
  const choiceOf = (value) => {
    if (!isRecord(value)) return { ...HOST_DEFAULT_CHOICE };
    if (typeof value.earlier === "string") return { ...HOST_DEFAULT_CHOICE, earlier: value.earlier };
    return { model: value.model ?? null, effort: value.effort ?? null, typed: value.typed === true };
  };
  return { provider: typeof entry.provider === "string" ? entry.provider : null, ...Object.fromEntries(RUN_KINDS.map(({ kind }) => [kind, choiceOf(entry[kind])])) };
}
const modelsOf = (context) => {
  const stored = isRecord(settingsOf(context).models) ? settingsOf(context).models : {};
  const hosts = [.../* @__PURE__ */ new Set([...(context.hosts ?? HOSTS).map(({ host }) => host), ...Object.keys(stored).filter(isAcpHost)])];
  return Object.fromEntries(hosts.map((host) => [host, fullEntry(stored[host])]));
};
function compactModels(value) {
  const compact = {};
  for (const [host, entry] of Object.entries(value)) {
    const kept = {};
    if (entry.provider !== null) kept.provider = entry.provider;
    for (const { kind } of RUN_KINDS) {
      const choice2 = entry[kind];
      if (typeof choice2.earlier === "string") {
        kept[kind] = { earlier: choice2.earlier };
        continue;
      }
      const part = { ...choice2.model === null ? {} : { model: choice2.model }, ...choice2.effort === null ? {} : { effort: choice2.effort }, ...choice2.typed ? { typed: true } : {} };
      if (Object.keys(part).length) kept[kind] = part;
    }
    if (Object.keys(kept).length) compact[host] = kept;
  }
  return compact;
}
function runOptionsReader(projectRoot, env) {
  const reads = /* @__PURE__ */ new Map();
  return (selection) => {
    const key = JSON.stringify(selection);
    if (!reads.has(key)) reads.set(key, readRunOptions({ ...selection, checkout: projectRoot, env }));
    return reads.get(key);
  };
}
const optionOf = (report, id) => report.options.find((item) => item.id === id) ?? null;
const refusedChoice = (report) => ["model", "effort"].map((id) => optionOf(report, id)?.chosen).find((chosen) => chosen?.state === "not-offered" || chosen?.state === "unchecked")?.reason ?? null;
const RUN_CHOICE_HINTS = {
  coordinator: "Only coordinates: it plans the order of work, starts the agents below and asks you at gates. It writes no code.",
  designImplementation: "Writes each slice's design, tests and code.",
  codeReview: "Reviews each finished slice.",
  securityReview: "Reviews slices that touch access, secrets or other trust boundaries.",
  gateSummary: "Turns the design's tests into the short summaries you read at the design gate."
};
const PROVIDER_HINT = "Where the host sends its model requests; only some hosts offer a choice.";
function modelsFields(context) {
  return [
    choice("host", "Host", hostOptions(context, (label) => `Shows and changes the choices kept for ${label}.`), { required: true }),
    field("provider", "run-option", "Provider", { for: "coordinator", option: "provider", hint: PROVIDER_HINT }),
    ...RUN_KINDS.map(({ kind, label, purpose }) => field(kind, "run-choice", label, { for: purpose, hint: RUN_CHOICE_HINTS[kind] }))
  ];
}
async function checkHostChoices(context, { host, provider, choices: choices2, ownRuns = false }, refuse) {
  const label = hostLabel(context, host);
  const missing = hostOptions(context, () => "", { ownRuns }).find((item) => item.value === host)?.reason;
  if (missing) throw refuse("host", missing);
  if (provider !== null) {
    if (!validProvider(provider)) throw refuse("provider", NAME_RULE_MESSAGES.provider);
    const base = await context.readOptions({ host, purpose: "coordinator" });
    if (base.state === "unavailable" || base.state === "sign-in") throw refuse("host", base.reason);
    if (base.state === "failed") throw refuse("provider", base.reason);
    if (!optionOf(base, "provider")?.values.some((item) => item.value === provider)) throw refuse("provider", choiceReasons.provider(label, provider));
  }
  for (const { name, purpose, choice: choice2 } of choices2) {
    if (choice2.earlier !== void 0) throw refuse(name, earlierReason(label, choice2.earlier));
    if (choice2.typed && choice2.model === null) throw refuse(name, "Only a model name can be typed.");
    const breach = nameRuleBreach({ model: choice2.model, effort: choice2.effort });
    if (breach) throw refuse(name, breach.message);
    if (choice2.effort === null && (choice2.model === null || choice2.typed)) continue;
    const report = await context.readOptions({ host, purpose, provider, model: choice2.model, effort: choice2.effort, typed: choice2.typed });
    if (report.state === "unavailable" || report.state === "sign-in") throw refuse("host", report.reason);
    if (report.state === "failed") throw refuse(name, report.reason);
    const refused = refusedChoice(report);
    if (refused) throw refuse(name, refused);
  }
}
const refuseChoice = (name, message) => invalid(name, "A value that the host reports, the host default, or a model name typed as such.", message);
async function checkedModels(values, context) {
  const { host, provider } = values;
  const choices2 = RUN_KINDS.map(({ kind, purpose }) => ({ name: kind, purpose, choice: values[kind] ?? HOST_DEFAULT_CHOICE }));
  await checkHostChoices(context, { host, provider, choices: choices2 }, refuseChoice);
  const after = modelsOf(context);
  after[host] = { provider, ...Object.fromEntries(RUN_KINDS.map(({ kind }) => [kind, values[kind] ?? { ...HOST_DEFAULT_CHOICE }])) };
  return after;
}
const SETTING_DEFINITIONS = [
  setting({
    name: "host",
    label: "Host",
    fields: (context) => [choice("value", "Host", hostOptions(context, (label) => `${label} runs the launched session and its agents.`), { required: true })],
    effect: "Launches started after the change run on this host; a running or resumed session keeps the host it started on.",
    // With no host stored, the first host this computer finds shows, and choosing it still stores it as the person's.
    value: (context) => settingsOf(context).host ?? firstFoundHost(context),
    stored: (context) => settingsOf(context).host ?? null,
    after: (values, context) => {
      const options = hostOptions(context, () => "");
      const chosen = options.find((item) => item.value === values.value);
      if (chosen?.reason) throw invalid("value", options.map((item) => item.value), chosen.reason);
      return values.value;
    }
  }),
  setting({
    name: "autonomy",
    label: "Autonomy",
    fields: [choice("value", "Autonomy", [
      option("conservative", "Conservative", "You approve every design and answer every decision."),
      option("broad", "Broad", "Designs that change no requirement, add no decision record and raise no open question are accepted without you; you answer the rest."),
      option("full", "Full", "Agents accept every design and settle internal decisions without you; they never turn on Push.")
    ], { required: true })],
    effect: "Decides which later gates wait for you; a gate already open keeps waiting for you.",
    confirm: { field: "value", values: ["full"], message: "Agents will accept every design and resolve internal decisions without you." },
    value: autonomyOf,
    setBy: autonomySetBy
  }),
  setting({
    name: "commit",
    label: "Commit",
    fields: [toggle("value", "Commit", "Agents leave their changes uncommitted.", "Agents commit their changes to Git history.")],
    effect: NEXT_AGENT,
    confirm: { field: "value", values: ["on"], message: "Agents will commit their changes to Git history." },
    value: (context) => settingsOf(context).commit ?? (autonomyOf(context) === "full" ? "on" : "off")
  }),
  setting({
    name: "push",
    label: "Push",
    fields: [toggle("value", "Push", "Finished slices stay on this machine.", "Agents push finished slices beyond this machine.")],
    effect: NEXT_AGENT,
    confirm: { field: "value", values: ["on"], message: "Agents will push finished slices beyond this machine." },
    value: (context) => settingsOf(context).push ?? "off"
  }),
  setting({
    name: "continuation",
    label: "Continuation",
    fields: [choice("value", "Continuation", [
      option("auto", "Automatic", "The next slice starts as soon as one finishes."),
      option("stepwise", "Stepwise", "The run stops after each slice until you continue it.")
    ], { required: true })],
    effect: "Whether the next slice starts by itself; applies when the slice in progress finishes.",
    value: (context) => settingsOf(context).continuation ?? "auto"
  }),
  setting({
    name: "review",
    label: "Review",
    fields: [choice("value", "Review", [
      option("marked", "Marked slices", "Only slices you mark for review at the design gate."),
      option("recommended", "Recommended slices", "Slices you mark, plus those the design recommends reviewing."),
      option("all", "All slices", "Every slice gets a code review.")
    ], { required: true })],
    effect: "Which slices get a code review before they count as done; a slice whose design is already accepted keeps its review.",
    value: (context) => settingsOf(context).review ?? "marked"
  }),
  {
    ...setting({
      name: "models",
      label: "Models",
      fields: modelsFields,
      effect: "The coordinator's model and effort apply to launches started after the change, and each agent's to agents started after it; a running session or agent keeps its own.",
      value: modelsOf,
      after: checkedModels
    }),
    change: (context, after) => ({ setting: { name: "models", value: compactModels(after) } })
  }
];
const SETTING_ACTIONS = SETTING_DEFINITIONS.filter((definition) => INITIATIVE_SETTINGS.includes(definition.id.slice("initiative.".length)));
function gateFields(gate) {
  const note = (extra) => text("note", "Note", NOTE_LIMIT, { multiline: true, ...extra });
  if (gate.kind === "visual-review" || gate.kind === "correctness" || gate.kind === "approval") {
    return [choice("choice", "Answer", [
      option("approve", "Approve", "The agent goes on with the work as it stands."),
      option("request-changes", "Request changes", "The agent revises the work from your note before it goes on.")
    ], { required: true }), note({ requiredWhen: { field: "choice", values: ["request-changes"] } })];
  }
  if (gate.kind === "decision" && Array.isArray(gate.options) && gate.options.length) {
    return [choice("choice", "Answer", gate.options.map((item) => option(item.id, item.label, typeof item.consequence === "string" ? item.consequence : null))), note({ requiredWhen: { field: "choice", values: [null] } })];
  }
  if (gate.kind === "decision") return [note({ required: true })];
  return [choice("choice", "Answer", [option("done", "Done")], { required: true }), note()];
}
function gateRecommendation(gate) {
  const recommended = gate.recommended;
  if (!isRecord(recommended) || typeof recommended.reason !== "string") return null;
  return { value: typeof recommended.option === "string" ? recommended.option : null, reason: recommended.reason };
}
const GATE_ANSWER = {
  id: "gate.answer",
  kinds: ["gate"],
  label: "Answer",
  group: "Question",
  effect: "Records your answer, and the agent waiting on the question resumes with it.",
  target: (context) => context.reference,
  fields: (context) => [...gateFields(context.gateRecord), ...goesToFields(context)],
  value: () => null,
  context: (context) => typeof context.gateRecord.context === "string" && context.gateRecord.context ? context.gateRecord.context : null,
  recommended: (context) => gateRecommendation(context.gateRecord),
  confirm: () => null,
  revision: (context) => context.coordination.revision,
  unavailable: (context) => context.gateRecord.answer ? "The question already has an answer." : null,
  after: (values) => ({ choice: values.choice ?? null, note: values.note ?? null }),
  change: (context, after) => ({ answer: { id: context.gate, choice: after.choice, note: after.note } })
};
const APPROVAL_CHANGED = "The file changed since this approval was asked, so approving it would approve a version nobody asked about. The agent asks again for the current version.";
const APPROVAL_ANSWER = {
  ...GATE_ANSWER,
  kinds: ["approval"],
  effect: "Records your answer; approving sets the file's status, and the agent that asked resumes with it.",
  fields: (context) => [...gateFields({ kind: "approval" }), ...goesToFields(context)],
  context: (context) => context.ambiguous ? null : GATE_ANSWER.context(context),
  recommended: () => null,
  // An id that several pending gates hold names no version to answer against.
  revision: (context) => context.ambiguous ? null : context.gateRecord.current,
  unavailable: (context) => context.ambiguous ?? (context.gateRecord.answer ? "The question already has an answer." : context.gateRecord.changed ? APPROVAL_CHANGED : null),
  unavailableCode: (context) => context.ambiguous ? "approval_ambiguous" : context.gateRecord.answer ? "action_unavailable" : "artifact_changed",
  change: void 0
};
function withdrawUnavailable(context) {
  if (context.gateRecord.answer && !(context.kind === "gate" && context.notTaken)) return "The question already has an answer.";
  if (context.asker?.state === "waiting") return "A session waits on this question, so it reads your answer.";
  if (context.asker?.state === "open") return "The session that asked is open, so withdraw the question only after that session ends.";
  return null;
}
const GATE_WITHDRAW = {
  id: "gate.withdraw",
  kinds: ["gate"],
  label: "Withdraw",
  group: "Question",
  effect: "Closes the question without an answer and removes it from Attention; no session starts.",
  target: (context) => context.reference,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => context.coordination.revision,
  unavailable: withdrawUnavailable,
  after: () => "withdrawn",
  change: (context) => ({ withdraw: { id: context.gate, reason: WITHDRAWN_REASON, answered: Boolean(context.gateRecord.answer) } })
};
const QUESTION_ANSWER = {
  ...GATE_ANSWER,
  kinds: ["note-gate"],
  effect: "Records your answer and marks the question's note addressed; the agent that asked resumes with it.",
  revision: (context) => context.revision,
  unavailable: (context) => context.gateRecord.answer ? "The question already has an answer." : null,
  change: void 0
};
const APPROVAL_WITHDRAW = {
  ...GATE_WITHDRAW,
  kinds: ["approval"],
  // An id that several pending gates hold names no one gate to withdraw.
  revision: (context) => context.ambiguous ? null : context.gateRecord.current,
  unavailable: (context) => context.ambiguous ?? withdrawUnavailable(context),
  unavailableCode: (context) => context.ambiguous ? "approval_ambiguous" : "action_unavailable",
  change: void 0
};
const QUESTION_WITHDRAW = {
  ...GATE_WITHDRAW,
  kinds: ["note-gate"],
  effect: "Closes the question without an answer and removes it from Attention; its note stays open and no session starts.",
  revision: (context) => context.revision,
  change: void 0
};
const GATE_ADDRESS = {
  id: "gate.address",
  kinds: ["gate", "approval", "note-gate"],
  label: "Address to",
  group: "Question",
  effect: "Changes who this question is addressed to on Attention.",
  target: (context) => context.reference,
  fields: () => [text("to", "For", 200, { required: true })],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: () => null,
  unavailable: (context) => context.gateRecord.answer && !context.notTaken ? "The question already has an answer." : context.ambiguous ?? null,
  after: (values) => values.to ?? null,
  change: void 0
};
const personHost = () => os.hostname().slice(0, 255);
const WORDS_INPUT_LIMIT = 8192;
const MENTIONS_INPUT_LIMIT = 32768;
const REPLY_INPUT_LIMIT = 64;
function blockIndex(value) {
  const index = /^[0-9]+$/.test(value ?? "") ? Number(value) : NaN;
  if (!Number.isSafeInteger(index)) throw invalid("block", "Decimal digits naming a block's 0-based index.", "Block must be a whole number of at least 0.");
  return index;
}
function wordsInput(value) {
  if (value === null) return null;
  let parsed;
  try {
    parsed = parseStoreJson(value);
  } catch {
    parsed = void 0;
  }
  if (parsed === null) return null;
  if (!isRecord(parsed) || Object.keys(parsed).length !== 2 || typeof parsed.text !== "string" || !Number.isSafeInteger(parsed.start) || parsed.start < 0) {
    throw invalid("words", "A JSON { text, start } with start a whole number, or empty for the whole block.", "Words must be the selected text and where it starts in the block.");
  }
  return { text: parsed.text, start: parsed.start };
}
function mentionsInput(value) {
  if (value === null) return [];
  let parsed;
  try {
    parsed = parseStoreJson(value);
  } catch {
    parsed = void 0;
  }
  const accepted = 'A JSON array of { "kind": "item" or "session", "id" }, or empty for none.';
  if (!Array.isArray(parsed) || !parsed.every((item) => isRecord(item) && Object.keys(item).length === 2 && (item.kind === "item" || item.kind === "session") && typeof item.id === "string")) {
    throw invalid("mentions", accepted, "Mentions must be a list of work items and sessions.");
  }
  return parsed.map((item) => ({ kind: item.kind, id: item.id }));
}
const mentionsField = () => text("mentions", "Mentions", MENTIONS_INPUT_LIMIT);
const GOES_TO_INPUT_LIMIT = 8192;
function goesToInput(value) {
  if (value === void 0 || value === null || value === "") return {};
  if (typeof value !== "string" || value.length > GOES_TO_INPUT_LIMIT) throw invalid("goesTo", `A JSON text of at most ${GOES_TO_INPUT_LIMIT} characters.`, "Goes to must be a JSON object of targets.");
  let parsed;
  try {
    parsed = parseStoreJson(value);
  } catch {
    parsed = void 0;
  }
  if (parsed === null) return {};
  if (!isRecord(parsed) || !Object.entries(parsed).every(([holder, target]) => HOLDER_ID.test(holder) && typeof target === "string" && target.length <= 200)) {
    throw invalid("goesTo", "A JSON object from a session's holder id to a Goes to value, or empty for each session's preset.", "Goes to must name a target for each session it reaches.");
  }
  return parsed;
}
const noteTextField = (label) => text("text", label, NOTE_LIMIT, { required: true, multiline: true });
const isPerson = (author, person) => author?.type === "person" && person.name !== null && author.name === person.name && author.host === person.host;
const NOTE_WRITE = {
  id: "note.write",
  kinds: ["artifact"],
  label: "Add note",
  group: "Notes",
  effect: "Adds your note on that block, or on the words you selected in it, for everyone whose checkout sees this file; the file itself does not change.",
  target: (context) => context.reference,
  fields: () => [text("block", "Block", LINE_LIMIT, { required: true }), text("words", "Words", WORDS_INPUT_LIMIT), noteTextField("Note"), mentionsField()],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => context.artifact.version,
  unavailable: () => null,
  after: (values, context) => ({ version: context.artifact.version, block: blockIndex(values.block), words: wordsInput(values.words), text: values.text, mentions: mentionsInput(values.mentions) }),
  operation: (after) => ({ op: "place", version: after.version, block: after.block, words: after.words, text: after.text, mentions: after.mentions })
};
const noteAction = (definition) => ({
  kinds: ["note"],
  group: "Notes",
  target: (context) => context.reference,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => context.artifact.revision,
  unavailable: () => null,
  ...definition
});
const NOTE_REPLY = noteAction({
  id: "note.reply",
  label: "Reply",
  effect: "Adds your reply to the note's thread for everyone whose checkout sees this file.",
  fields: () => [noteTextField("Reply"), mentionsField()],
  after: (values) => ({ text: values.text, mentions: mentionsInput(values.mentions) }),
  operation: (after, context) => ({ op: "reply", note: context.note, text: after.text, mentions: after.mentions })
});
const NOTE_EDIT = noteAction({
  id: "note.edit",
  label: "Edit",
  effect: "Changes the text of your note or reply and keeps the earlier text, which everyone can still read.",
  fields: () => [text("reply", "Reply", REPLY_INPUT_LIMIT), noteTextField("Text"), mentionsField()],
  unavailable: (context) => isPerson(context.noteRecord.author, context.person) || context.noteRecord.replies.some((reply) => isPerson(reply.author, context.person)) ? null : "Only the author of a note or reply edits its text.",
  after: (values) => ({ reply: values.reply, text: values.text, mentions: mentionsInput(values.mentions) }),
  operation: (after, context) => ({ op: "edit", note: context.note, ...after.reply === null ? {} : { reply: after.reply }, text: after.text, mentions: after.mentions })
});
const NOTE_ADDRESS = noteAction({
  id: "note.address",
  label: "Mark addressed",
  effect: "Marks the note addressed for everyone; it stays readable and can be reopened.",
  unavailable: (context) => context.noteRecord.state === "open" ? null : "The note is already addressed.",
  after: () => ({ state: "addressed" }),
  operation: (_after, context) => ({ op: "set_state", note: context.note, state: "addressed" })
});
const NOTE_REOPEN = noteAction({
  id: "note.reopen",
  label: "Reopen",
  effect: "Opens the addressed note again for everyone.",
  unavailable: (context) => context.noteRecord.state === "addressed" ? null : "The note is open.",
  after: () => ({ state: "open" }),
  operation: (_after, context) => ({ op: "set_state", note: context.note, state: "open" })
});
const RUNNING_CONSEQUENCE = { waiting: "Goes to the session in its gate wait; nothing starts.", open: "The open session reads it with its next Prism call; nothing starts." };
const NO_COMPUTER = "Prism cannot name this computer, so it cannot continue the session from here.";
const LAUNCH_RECORD_GONE = "Prism launched the session, and its launch record is gone from this computer.";
function replyOwner(asker, here) {
  if (asker.known && asker.cloud && asker.cloudAccount !== null && here.account !== null && asker.cloudAccount !== here.account) return "teammate";
  return gateOwner({ known: Boolean(asker.known), machineId: asker.machineId ?? null, account: asker.account ?? null }, here);
}
async function sessionTargetsOf(projectRoot, holder, { workItem = null, env = process.env, readOptions = null, document = null }) {
  const entry = await sessionTargetsWithoutGate(projectRoot, holder, { workItem, env, readOptions });
  if (!document || entry.owner !== "own" || entry.reason === NO_COMPUTER) return { ...entry, held: null };
  const asked = await pendingGateAsked(projectRoot, holder, document).catch(() => null);
  if (!asked) return { ...entry, held: null };
  const option2 = withAnswerTarget(asked.target, asked.question);
  return { ...entry, options: [option2, ...entry.options], preset: option2.value, reason: null, held: { value: option2.value, target: asked.target, question: asked.question } };
}
async function sessionTargetsWithoutGate(projectRoot, holder, { workItem = null, env = process.env, readOptions = null }) {
  const asker = await askerOf(projectRoot, sessionAskerKey(holder), env);
  if (asker.known && asker.holder !== null && asker.holder !== holder) Object.assign(asker, { known: false, kept: null });
  const machine = await thisMachine(env).catch(() => null);
  const account = await thisClaudeAccount(env).catch(() => null);
  const base = { session: holder, owner: "own", running: false, waiting: false, options: [], preset: null, reason: null, asker, context: null };
  if (!machine) return { ...base, reason: NO_COMPUTER };
  const owner = replyOwner(asker, { machineId: machine.id, account });
  if (owner === "teammate") return { ...base, owner, reason: TEAMMATE_REPLY };
  const self = { id: machine.id, host: machine.host, thisMachine: true };
  const harness = asker.harness ?? "The session";
  if (asker.state === "waiting" || asker.state === "open") {
    const waiting = asker.state === "waiting";
    const option2 = { value: `now@${machine.id}`, label: waiting ? `${harness} waits on a gate` : `${harness} is open`, consequence: waiting ? RUNNING_CONSEQUENCE.waiting : RUNNING_CONSEQUENCE.open, reason: null, group: "running", kind: "now", machine: self, online: true, seenAt: null, display: `${harness} \xB7 ${waiting ? "waiting" : "open"}`, detail: waiting ? "Reads it in its gate wait" : "Reads it with its next Prism call" };
    return { ...base, running: true, waiting, options: [option2], preset: option2.value };
  }
  const named = workItem ?? asker.kept?.initiative ?? await storedWorkItem(projectRoot, holder);
  const context = { kind: "note-session", gate: null, gateRecord: { initiative: named }, asker, machine };
  const c = await continuationOf(projectRoot, context, env, readOptions ?? runOptionsReader(projectRoot, env));
  context.continuation = c;
  const computers = await readComputers(projectRoot);
  const persons = personsComputers(computers, { machineId: machine.id, account });
  const launchContext = c.launch?.context ?? null;
  const newSessionHost = launchContext ? hostLabel(launchContext, launchHostOf(launchContext)) : c.hosts.find((item) => item.available)?.label ?? "a session host";
  const resume = !asker.known || asker.cloud ? null : asker.launched && asker.kept ? asker.kept.launch ? null : LAUNCH_RECORD_GONE : resumeReason(context, c);
  const options = answerTargets(
    { known: asker.known, cloud: asker.cloud, cloudAccount: asker.cloudAccount, harness: asker.harness, checkout: asker.checkout, machine: asker.machine, machineId: asker.machineId, account: asker.account, kept: Boolean(asker.kept) },
    { machine, account, remote: c.remote, wakeReason: wakeReason(context, c), resumeReason: resume, newSessionReason: newSessionReason(c), initiativeReason: initiativeReason(c), newSessionHost },
    computers,
    persons,
    REPLY_CONSEQUENCES
    // A session whose work item is unknown has nothing for a new session to orchestrate, and a new session names the work item it orchestrates, so the person sees what a press starts.
  ).filter((option2) => !(named === null && option2.group === "new-session")).map((option2) => option2.group === "new-session" ? { ...option2, consequence: newSessionConsequence(named) } : option2);
  const preset = presetTarget(options);
  const reason = preset !== null ? null : options.find((option2) => option2.group === "asker")?.reason ?? (asker.known ? options[0]?.reason ?? NO_RECORD : NO_RECORD);
  const elsewhere = asker.known && !asker.cloud && !asker.kept && asker.machineId !== machine.id ? asker.machine ?? "another computer" : null;
  return { ...base, options, preset, reason, context, elsewhere };
}
const newSessionConsequence = (workItem) => `Starts a new orchestration session of ${workItem}, which reads your reply.`;
async function storedWorkItem(projectRoot, holder) {
  const store = await recordStoreOf(projectRoot).catch(() => null);
  return store?.external ? storedSessionWorkItem(store.base, holder).catch(() => null) : null;
}
const targetsView = (entry) => ({ session: entry.session, owner: entry.owner, running: entry.running, options: entry.options, preset: entry.preset, reason: entry.reason });
const notOfferedReply = (holder, reason) => fail("not_offered", `Goes to for ${holder}: ${reason}`, { reason });
function replyGoal(entry, value) {
  if (entry.owner === "teammate") {
    if (value !== null) throw notOfferedReply(entry.session, TEAMMATE_REPLY);
    return { mode: "teammate" };
  }
  if (entry.held && (value ?? entry.preset) === entry.held.value) return { mode: "held", value: entry.held.value, gate: entry.held.target, question: entry.held.question };
  if (entry.running) {
    const now = entry.options.find((item) => item.group === "running")?.value ?? null;
    if (value !== null && value !== now) throw notOfferedReply(entry.session, "The session is running, so it reads your reply by itself.");
    return { mode: "running", waiting: entry.waiting, value: now };
  }
  const chosen = value ?? entry.preset;
  if (chosen === null) return entry.elsewhere ? { mode: "elsewhere", host: entry.elsewhere } : { mode: "none", reason: entry.reason ?? NO_RECORD };
  const option2 = entry.options.find((item) => item.value === chosen);
  if (!option2) throw notOfferedReply(entry.session, "Prism does not offer that target for this session.");
  if (option2.reason !== null) throw notOfferedReply(entry.session, option2.reason);
  return { mode: "target", option: option2 };
}
async function startReplySession(projectRoot, entry, env) {
  const target = entry?.context?.continuation?.launch?.context;
  if (!target) throw new Error("The session's work item has no launch on this computer.");
  const host = launchHostOf(target);
  const coordinator = await checkedLaunchChoices(target, host);
  const { launch } = await startLaunch({ projectRoot, initiative: target.initiative, host, coordinator, env });
  return { initiative: target.initiative, host, launch: typeof launch?.id === "string" ? launch.id : null };
}
async function noteTargets({ projectRoot, target, sessions = [], env = process.env, workspace = void 0 }) {
  if (workspace !== void 0) return workspaceAccess.run(workspace, () => noteTargets({ projectRoot, target, sessions, env }));
  const parsed = parseTarget(target);
  if (!parsed || parsed.kind !== "note" && parsed.kind !== "artifact") throw unknownTarget(target);
  const holders = [];
  let document;
  if (parsed.kind === "note") {
    const found = await storeNoteTarget(projectRoot, parsed.scope, parsed.location, parsed.note).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    if (!found) throw unknownTarget(target);
    if (found.note.author?.type === "agent") holders.push({ holder: found.note.author.session, workItem: found.note.author.workItem ?? null });
    document = { location: found.location, path: found.path ?? null };
  } else {
    const found = await seenArtifact(projectRoot, parsed);
    if (!found) throw unknownTarget(target);
    document = { location: found.location, path: found.path ?? null };
  }
  for (const holder of sessions.slice(0, 20)) if (HOLDER_ID.test(holder) && !holders.some((item) => item.holder === holder)) holders.push({ holder, workItem: null });
  const readOptions = runOptionsReader(projectRoot, env);
  const entries = [];
  for (const { holder, workItem } of holders) entries.push(targetsView(await sessionTargetsOf(projectRoot, holder, { workItem, env, readOptions, document })));
  return { sessions: entries };
}
function reachedSessions(definition, read, after) {
  const holders = [];
  const author = read.noteRecord?.author;
  if (definition.id === "note.reply" && author?.type === "agent") holders.push({ holder: author.session, workItem: author.workItem ?? null });
  for (const mention of after.mentions ?? []) if (mention.kind === "session" && !holders.some((item) => item.holder === mention.id)) holders.push({ holder: mention.id, workItem: null });
  return holders;
}
function noteContinueUnavailable(context) {
  if (context.delivery.state === "delivered") return "The session already read it.";
  const continued = deliveryContinued(context.continuationRecord, context.launchEnded);
  if (continued) return continued;
  const entry = context.entry;
  if (entry.owner === "teammate") return "The person whose session it is continues the work.";
  if (entry.running) return context.held || context.delivery.state === "pending" && context.delivery.reason === TEAMMATE_REPLY ? null : "The session is running, so it reads it by itself.";
  if (entry.preset === null) return `Nothing continues it from this computer: ${entry.reason ?? NO_RECORD}`;
  return null;
}
function deliveryContinued(record, launchEnded = null) {
  const state = effectiveState(record);
  if (state === "claimed") return `${record.machine.host} is continuing it.`;
  if (state === "started" && launchEnded !== null) return null;
  if (state === "started" || state === "delivered") return `${record.machine.host} already continued it.`;
  return null;
}
async function startedLaunchEnded(record, delivery, env) {
  if (effectiveState(record) !== "started" || !record.launch || delivery?.state !== "pending") return null;
  if (record.machine.id !== (await thisMachine(env).catch(() => null))?.id) return null;
  const reason = await launchEndReason({ id: record.launch, env }).catch(() => null);
  if (reason !== null) return reason;
  return await launchGone({ id: record.launch, env }).catch(() => false) ? LAUNCH_GONE : null;
}
const LAUNCH_GONE = "The session that continued it is no longer on this computer.";
const DELIVERY_CHANGED = "The reply's continuation changed since the page read it; read it again.";
function finishDelivery(projectRoot, key, claimed, goal, delivery) {
  const state = delivery?.state === "delivered" ? "delivered" : delivery?.state === "pending" ? "started" : "failed";
  return finishContinuation(projectRoot, key, claimed, { state, kind: state === "failed" ? null : goal.option.kind, reason: delivery?.reason ?? null, launch: state === "started" ? delivery?.launch ?? null : null }).catch(() => {
  });
}
async function claimDelivery(projectRoot, key, read, option2, env) {
  const record = read.continuationRecord ?? null;
  const refused = deliveryContinued(record, read.launchEnded ?? null);
  if (refused) throw fail("action_unavailable", refused, { reason: refused });
  const claim = await claimContinuation(projectRoot, key, read.reply ?? read.note, env, { target: { kind: option2.kind, machine: { id: option2.machine.id, host: option2.machine.host } }, expected: record });
  if (!claim) {
    const reason = deliveryContinued(await readContinuation(projectRoot, key)) ?? DELIVERY_CHANGED;
    throw fail("action_unavailable", reason, { reason });
  }
  const confirmed = await confirmContinuationClaim(projectRoot, key, claim);
  if (confirmed === "unreachable") throw fail("action_unavailable", CLAIM_UNREACHABLE, { reason: CLAIM_UNREACHABLE });
  if (confirmed === "lost") {
    const reason = deliveryContinued(await readContinuation(projectRoot, key)) ?? "Another computer is continuing it.";
    throw fail("action_unavailable", reason, { reason });
  }
  return claim;
}
const NOTE_CONTINUE = {
  id: "note.continue",
  kinds: ["note-delivery"],
  label: (context) => context.held ? "Send now" : "Continue",
  group: "Notes",
  effect: "Continues the session that this was sent to on the target that Goes to names: Prism wakes or resumes it, or starts a new orchestration session of its work item.",
  target: (context) => context.reference,
  fields: (context) => noteContinueUnavailable(context) === null ? [choice("goesTo", "Goes to", context.entry.options, { required: false, preset: context.entry.preset })] : [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => context.artifact.revision,
  unavailable: noteContinueUnavailable,
  after: (values) => ({ goesTo: values.goesTo ?? null })
};
const deliveryTargetOf = (scope, location, delivery) => `note-delivery:${scope.label}:${belowScopeFolder(scope, location)}#${delivery.note}${delivery.reply === null ? "" : `/${delivery.reply}`}@${delivery.session}`;
async function recordContinued(projectRoot, scope, location, deliveries, goals, env) {
  const held = deliveries.filter((delivery) => goals.get(delivery.session)?.mode === "held" && delivery.state === "pending");
  await rememberHeldHere(held.map((delivery) => deliveryTargetOf(scope, location, delivery)), env).catch(() => {
  });
  for (const delivery of deliveries) {
    const goal = goals.get(delivery.session);
    if (goal?.mode !== "target" || !goal.option.machine?.thisMachine || delivery.state === "not-reached") continue;
    const key = deliveryKey({ scope: scope.label, below: belowScopeFolder(scope, location), note: delivery.note, reply: delivery.reply, session: delivery.session });
    const claim = await claimContinuation(projectRoot, key, delivery.reply ?? delivery.note, env, { target: { kind: goal.option.kind, machine: { id: goal.option.machine.id, host: goal.option.machine.host } } }).catch(() => null);
    if (claim) await finishDelivery(projectRoot, key, claim.record, goal, delivery);
  }
}
async function sendWithdrawnHeld(projectRoot, location, gates, env) {
  const found = locationArtifact(location);
  if (!found) return;
  for (const item of await heldDeliveries(projectRoot, location).catch(() => [])) {
    if (!gates.has(item.gate) || !await heldHere(deliveryTargetOf(found.scope, location, item), env).catch(() => false)) continue;
    await sendHeldOn(projectRoot, location, item, env, null).catch(() => false);
  }
}
async function sendHeldOn(projectRoot, location, item, env, readOptions) {
  const found = locationArtifact(location);
  if (!found) return false;
  const scope = found.scope;
  const key = deliveryKey({ scope: scope.label, below: belowScopeFolder(scope, location), note: item.note, reply: item.reply, session: item.session });
  return serializeContinuation(projectRoot, key, async () => {
    const still = (await heldDeliveries(projectRoot, location, item.note)).some((entry2) => entry2.reply === item.reply && entry2.session === item.session);
    if (!still) return false;
    const entry = await sessionTargetsOf(projectRoot, item.session, { env, readOptions });
    const goals = /* @__PURE__ */ new Map([[item.session, replyGoal(entry, null)]]);
    const deliveries = await continueSent({ projectRoot, location, path: null, sent: [item], goals, by: await thisParty(env), startNewSession: () => startReplySession(projectRoot, entry, env), env });
    await recordContinued(projectRoot, scope, location, deliveries, goals, env);
    return true;
  });
}
function roadmapHolds(projectRoot) {
  let ids = null;
  return async (id) => {
    ids ??= readRoadmap(projectRoot).then((read) => new Set((read?.loaded?.record?.initiatives ?? []).map((item) => item.id)), () => /* @__PURE__ */ new Set());
    return (await ids).has(id);
  };
}
const NOTE_INPUT_REFUSALS = /* @__PURE__ */ new Set(["block_not_found", "words_not_found", "text_invalid", "mention_unknown", "invalid_input"]);
const NOTE_CONFLICTS = /* @__PURE__ */ new Set(["not_author", "note_limit", "note_open_on_block", "agent_mention_session"]);
const INDEX_REBUILD = {
  id: "index.rebuild",
  kinds: ["index"],
  label: "Rebuild index",
  group: "Index",
  effect: "Starts a new build of this component's index now; searches use the current index until it finishes.",
  target: (context) => context.reference,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: () => null,
  unavailable: (context) => context.indexState === "preparing" ? "An index build is already running." : null,
  after: () => "started"
};
const LAUNCH_GROUP = "Launched session";
const launchBase = {
  group: LAUNCH_GROUP,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: () => null
};
const hostList = (labels) => labels.length > 2 ? `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}` : labels.join(" and ");
const noHost = (hosts) => `No host that Prism supports was found on this computer. Prism supports ${hostList(hosts.map(({ label }) => label))}.`;
const launchHostOf = (context) => settingsOf(context).host ?? firstFoundHost(context);
const UNREADABLE_STATE = "This initiative's saved settings cannot be read, so Prism cannot tell which host, models, and efforts to launch with.";
const notOffered = (label, reason) => fail("choice_not_offered", `${label}: ${reason}`);
async function checkedLaunchChoices(context, host) {
  const label = hostLabel(context, host);
  const entry = modelsOf(context)[host];
  const { provider } = entry;
  const report = async (fieldLabel, selection) => {
    const read = await context.readOptions({ host, ...selection });
    if (read.state === "unavailable" || read.state === "sign-in") throw fail("host_unavailable", read.reason);
    if (read.state === "failed") throw notOffered(fieldLabel, read.reason);
    return read;
  };
  if (provider !== null) {
    const base = await report("Provider", { purpose: "coordinator" });
    if (!optionOf(base, "provider")?.values.some((item) => item.value === provider)) throw notOffered("Provider", choiceReasons.provider(label, provider));
  }
  for (const { kind, label: kindLabel, purpose } of RUN_KINDS) {
    const choice2 = entry[kind];
    if (choice2.earlier !== void 0) throw notOffered(kindLabel, earlierReason(label, choice2.earlier));
    if (choice2.effort === null && (choice2.model === null || choice2.typed)) continue;
    const read = await report(kindLabel, { purpose, provider, model: choice2.model, effort: choice2.effort, typed: choice2.typed });
    const refused = refusedChoice(read);
    if (refused) throw notOffered(kindLabel, refused);
  }
  const { model, effort, typed } = entry.coordinator;
  return { provider, model, effort, typed };
}
const LAUNCH_RUN = {
  ...launchBase,
  id: "launch.run",
  kinds: ["initiative"],
  label: "Launch",
  effect: "Starts a headless session of this initiative's host on this computer with its settings; you confirm it outside the browser unless you confirmed in the last 30 minutes.",
  target: (context) => context.initiativeTarget,
  unavailable: (context) => {
    if (!context.hosts.some((item) => item.available)) return noHost(context.hosts);
    if (context.coordination.exists && !context.coordination.valid) return UNREADABLE_STATE;
    const host = launchHostOf(context);
    const availability = context.hosts.find((item) => item.host === host);
    if (!availability?.available) return availability?.reason ?? `${hostLabel(context, host)} was not found.`;
    if ((isAcpHost(host) || host === "antigravity") && ["failed", "sign-in"].includes(context.launchReport?.state)) return context.launchReport.reason;
    return context.launchRunning ? launchRunningMessage(context.initiative) : null;
  },
  after: () => null,
  async launch({ projectRoot, context, env }) {
    const host = launchHostOf(context);
    const coordinator = await checkedLaunchChoices(context, host);
    const checkout = await realpath(projectRoot);
    await confirmLaunch({ initiative: context.initiative, host, checkout, env });
    const { launch } = await startLaunch({ projectRoot: checkout, initiative: context.initiative, host, coordinator, env });
    const { provider, model, effort } = coordinator;
    return { launch, after: { launch: launch.id, host, coordinator: { provider, model, effort } }, initiative: context.initiative, started: launch.id };
  }
};
const NO_INITIATIVE = "The question names no initiative, so a new session has nothing to resume from.";
const NOT_LISTED = "The roadmap does not list this initiative, so a new session has nothing to resume from.";
const SUPERSEDED = "The initiative was superseded, so it is history.";
const LAUNCHED_ASKER = "Prism launched the session that asked, so answering resumes it from its launched session.";
const NO_LOCAL_ACCOUNT = "Prism cannot tell which Claude account this computer is signed in to, so it does not wake the cloud session that asked.";
const OTHER_ACCOUNT = "Another Claude account started the cloud session that asked, so this computer does not wake it.";
const CONTINUE_EFFECT = "Continues the work with the answer on this computer: Prism wakes the cloud session that asked, resumes the session that asked, or starts a new orchestration session, whichever applies first.";
async function continuationOf(projectRoot, context, env, readOptions) {
  const named = context.kind === "gate" ? context.initiative : typeof context.gateRecord.initiative === "string" ? context.gateRecord.initiative : null;
  const hosts = await hostAvailability({ env });
  const remote = env.CLAUDE_CODE_REMOTE === "true" || Boolean(env.CLAUDE_CODE_REMOTE_SESSION_ID);
  const sessionId = context.asker?.kept?.sessionId;
  const askerRunning = typeof sessionId === "string" && sessionId ? await hostSessionRunning(env, sessionId).catch(() => false) : false;
  const account = context.asker?.cloud ? await signedInClaudeAccount(env) : null;
  if (named === null) return { initiative: null, inRoadmap: false, listed: false, superseded: false, shipped: null, launch: null, hosts, running: false, remote, askerRunning, account };
  const [{ entry }, shipped, running] = await Promise.all([
    roadmapEntry(projectRoot, named).catch(() => ({ entry: void 0 })),
    context.kind === "gate" ? context.shipped : shippedDecision(projectRoot, named).catch(() => null),
    initiativeRunning({ projectRoot, initiative: named, env }).catch(() => false)
  ]);
  const superseded = entry?.decision?.kind === "superseded";
  let launch = null;
  if (entry && !superseded && !shipped) {
    const initiative = parseTarget(`initiative:${named}`);
    const target = initiative ? await readTarget(projectRoot, initiative, null, void 0, env, null, readOptions ?? runOptionsReader(projectRoot, env)).catch(() => null) : null;
    launch = target ? { context: target, reason: LAUNCH_RUN.unavailable(target) } : null;
  }
  return { initiative: named, inRoadmap: Boolean(entry), listed: Boolean(entry) && launch !== null, superseded, shipped, launch, hosts, running, remote, askerRunning, account };
}
function initiativeReason(c) {
  if (c.initiative === null) return NO_INITIATIVE;
  if (c.superseded) return SUPERSEDED;
  if (c.shipped) return shippedActionReason(c.shipped);
  return c.inRoadmap ? null : NOT_LISTED;
}
async function targetingOf(projectRoot, context, env) {
  const c = context.continuation;
  if (!c || !context.asker || !continuesHere(context) || !context.machine) return null;
  const account = await thisClaudeAccount(env);
  const asker = context.asker;
  const owner = gateOwner(asker, { machineId: context.machine.id, account });
  if (owner === "teammate") return { owner, options: null, preset: null };
  const computers = await readComputers(projectRoot);
  const persons = personsComputers(computers, { machineId: context.machine.id, account });
  const launchContext = c.launch?.context ?? null;
  const newSessionHost = launchContext ? hostLabel(launchContext, launchHostOf(launchContext)) : c.hosts.find((item) => item.available)?.label ?? "a session host";
  const offered = (option2) => !(context.kind === "note-gate" && c.initiative === null && option2.group === "new-session");
  const options = answerTargets(
    { known: asker.known, cloud: asker.cloud, cloudAccount: asker.cloudAccount, harness: asker.harness, checkout: asker.checkout, machine: asker.machine, machineId: asker.machineId, account: asker.account, kept: Boolean(asker.kept) },
    { machine: context.machine, account, remote: c.remote, wakeReason: wakeReason(context, c), resumeReason: asker.known && !asker.cloud ? resumeReason(context, c) : null, newSessionReason: newSessionReason(c), initiativeReason: initiativeReason(c), newSessionHost },
    computers,
    persons
  ).filter(offered);
  return { owner, options, preset: presetTarget(options) };
}
function goesToFields(context) {
  const targeting = context.targeting;
  if (!targeting?.options) return [];
  return [choice("goesTo", "Goes to", targeting.options, { required: false, preset: targeting.preset })];
}
function answerGoal(context, value) {
  const targeting = context.targeting;
  if (!targeting) return null;
  if (targeting.owner === "teammate") return { mode: "teammate" };
  const chosen = value ?? targeting.preset;
  const option2 = chosen === null ? null : targeting.options.find((item) => item.value === chosen) ?? null;
  if (option2 && option2.reason !== null) throw notOffered("Goes to", option2.reason);
  if (!option2) {
    const fallback = targeting.options.find((item) => context.asker?.cloud ? item.kind === "wake" : item.kind === "new-session" && item.machine?.thisMachine);
    return { mode: "none", reason: fallback?.reason ?? nothingReason(context) };
  }
  return { mode: "target", option: option2 };
}
function claimedGoal(context, targeting, value, here) {
  const listed = targeting?.options ? answerGoal({ ...context, targeting }, value) : null;
  if (!continuesHere(context)) return listed;
  const asker = context.asker ?? { known: false, machineId: null, account: null };
  if (gateOwner({ known: Boolean(asker.known), machineId: asker.machineId ?? null, account: asker.account ?? null }, here) === "teammate") return { mode: "teammate" };
  return listed ?? { mode: "deferred" };
}
const hereOf = async (context, env) => ({ machineId: context.machine?.id ?? null, account: await thisClaudeAccount(env).catch(() => null) });
const goalRunsHere = (goal) => goal === null || goal.mode === "deferred" || goal.mode === "target" && Boolean(goal.option.machine?.thisMachine);
function settledGoal(context, goal) {
  if (goal?.mode !== "deferred") return goal;
  if (context.targeting) return answerGoal(context, null);
  return { mode: "none", reason: context.continuation ? nothingReason(context) : "Prism cannot read how this question continues." };
}
const goalTarget = (goal) => goal?.mode === "target" && goal.option.machine ? { kind: goal.option.kind, machine: { id: goal.option.machine.id, host: goal.option.machine.host } } : null;
function newSessionReason(c) {
  if (c.initiative === null) return NO_INITIATIVE;
  if (c.superseded) return SUPERSEDED;
  if (c.shipped) return shippedActionReason(c.shipped);
  if (!c.listed) return NOT_LISTED;
  return c.launch.reason;
}
function resumeReason(context, c) {
  const asker = context.asker;
  if (asker.cloud) return "This is a cloud session; wake it instead.";
  if (!asker.kept) return asker.known ? `The session ran on ${asker.machine ?? "another machine"}; resume it there.` : "Prism kept no session id for it.";
  const host = asker.kept.host;
  if (host !== "claude-code" && host !== "codex" && host !== "antigravity") return `${asker.harness ?? "This harness"} does not let Prism resume a session by its id.`;
  if (!asker.kept.sessionId) return "Prism kept no session id for it.";
  if (asker.launched) return LAUNCHED_ASKER;
  if (asker.state === "unknown") return `Prism cannot tell whether the session is open: ${asker.reason}`;
  if (asker.state === "waiting") return "A session waits on this question, so it reads your answer.";
  if (asker.state === "open") return "The session is open, so a resume would run beside it.";
  if (c.askerRunning) return "The session is open, so a resume would run beside it.";
  if (c.running) return `A launched session of ${c.initiative} is running on this machine.`;
  const found = c.hosts.find((item) => item.host === host);
  if (!found?.available) return found?.reason ?? `${hostLabel(c, host)} was not found.`;
  return null;
}
function wakeReason(context, c) {
  if (!context.asker.cloud) return "The session that asked is not a cloud session.";
  if (c.remote) return "A wake must be sent from your own computer, not from a cloud session.";
  const claude = c.hosts.find((item) => item.host === "claude-code");
  if (!claude?.available) return claude?.reason ?? "Claude Code was not found: no claude executable on PATH.";
  if (!c.account) return NO_LOCAL_ACCOUNT;
  if (context.asker.cloudAccount && c.account !== context.asker.cloudAccount) return OTHER_ACCOUNT;
  return null;
}
const continuesHere = (context) => !["waiting", "open"].includes(context.asker?.state) && !context.asker?.launched && !context.launchedGate;
const gateKey = (context) => context.kind === "gate" ? { initiative: context.initiative, gate: context.gate } : context.kind === "note-gate" ? { gate: context.gate, target: context.reference } : { gate: context.gate };
const nothingReason = (context) => context.asker?.cloud ? wakeReason(context, context.continuation) : newSessionReason(context.continuation);
function chooseWay(context) {
  const c = context.continuation;
  const own = context.targeting?.owner === "own";
  if (own && wakeReason(context, c) === null) return { way: "wake" };
  if (own && resumeReason(context, c) === null) return { way: "resume" };
  if (newSessionReason(c) === null) return { way: "new-session" };
  return { state: "none", reason: nothingReason(context) };
}
function goalWay(context, goal) {
  if (goal.mode === "teammate") return { state: "pending", kind: null, reason: TEAMMATE_NOTE };
  if (goal.mode === "none") return { state: "none", kind: null, reason: goal.reason };
  const { kind, machine } = goal.option;
  if (!machine?.thisMachine) return { state: "pending", kind, reason: waitingReason(machine.host, kind) };
  if (typeof goal.failure === "string") return { state: "failed", kind, reason: goal.failure };
  const c = context.continuation;
  const reason = kind === "wake" ? wakeReason(context, c) : kind === "resume" ? resumeReason(context, c) : newSessionReason(c);
  return reason === null ? { way: kind } : { state: "failed", kind, reason };
}
const recordState = (context) => effectiveState(context.continuationRecord ?? null);
const TAKEN_CONTINUE = "A session already took this answer.";
const answerTaken = (context) => Boolean(context.asker?.taken) || context.gateRecord?.reason === TAKEN_REASON;
function continueUnavailable(context) {
  const c = context.continuation;
  if (c?.shipped && (context.kind === "approval" || context.kind === "note-gate")) return shippedActionReason(c.shipped);
  if (context.ambiguous) return context.ambiguous;
  if (!context.gateRecord.answer) return "Answer the question first.";
  if (answerTaken(context)) return TAKEN_CONTINUE;
  if (context.asker?.state === "waiting") return "A session waits on this question, so it reads your answer.";
  if (context.asker?.state === "open") return "The session that asked is open, so it reads your answer when it gets a message.";
  if (context.asker?.launched || context.launchedGate) return LAUNCHED_ASKER;
  if (context.targeting?.owner === "teammate") return TEAMMATE_CONTINUE;
  const record = context.continuationRecord ?? null;
  const state = recordState(context);
  if (state === "delivered" || state === "started") return `The work already continued on ${record.machine.host}.`;
  if (state === "claimed" && record.machine.id !== context.machine?.id) return `${record.machine.host} is continuing the work.`;
  if (context.targeting?.options) {
    const goal = answerGoal(context, null);
    return goal?.mode === "none" ? `Nothing continues the work from this computer: ${goal.reason}` : null;
  }
  if (!c || chooseWay(context).way === void 0) return `Nothing continues the work from this computer: ${c ? nothingReason(context) : "Prism cannot read how this question continues."}`;
  return null;
}
function continuePreset(context) {
  const targeting = context.targeting;
  if (!targeting?.options) return null;
  const target = context.continuationRecord?.target ?? null;
  const value = target ? `${target.kind}@${target.machine.id}` : null;
  return targeting.options.some((option2) => option2.value === value && option2.reason === null) ? value : targeting.preset;
}
function continueFields(context) {
  const targeting = context.targeting;
  if (!targeting?.options || continueUnavailable(context) !== null) return [];
  return [choice("goesTo", "Goes to", targeting.options, { required: false, preset: continuePreset(context) })];
}
function continueGoal(context, value) {
  if (!context.targeting?.options) return null;
  return answerGoal(context, value ?? continuePreset(context));
}
function continueLabel(context) {
  const state = recordState(context);
  if (state === "failed") return "Try again";
  const target = context.continuationRecord?.target ?? null;
  if (state === "pending" && target && target.machine.id !== context.machine?.id) return "Send";
  return "Continue";
}
const LOCAL_SYNC = /* @__PURE__ */ new Set(["no_upstream", "not_a_repository"]);
const CONTINUATION_CHANGED = "The answer's continuation changed since the page read it; read it again.";
const CLAIM_UNREACHABLE = "The record store's remote could not be reached, so this computer did not continue the work; try again once it is reachable.";
async function confirmContinuationClaim(projectRoot, key, claim) {
  const { storeSyncBase } = await import("./store-artifacts.mjs");
  const store = await storeSyncBase(projectRoot).catch(() => null);
  if (!store?.sync) return "won";
  const { syncRecordStoreNow } = await import("./record-store-sync.mjs");
  const status = await syncRecordStoreNow(store.base).catch(() => ({ state: "git_failed" }));
  if (LOCAL_SYNC.has(status?.state)) return "won";
  if (status?.state !== "ok" && status?.state !== "conflicts") {
    await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {
    });
    return "unreachable";
  }
  return (await readContinuation(projectRoot, key))?.nonce === claim.record.nonce ? "won" : "lost";
}
async function remoteLastReached(projectRoot) {
  const { storeSyncBase } = await import("./store-artifacts.mjs");
  const store = await storeSyncBase(projectRoot).catch(() => null);
  if (!store?.sync) return true;
  const { readSyncStatus } = await import("./record-store-sync.mjs");
  const status = await readSyncStatus(store.base);
  return !status || LOCAL_SYNC.has(status.state) || status.state === "ok" || status.state === "conflicts";
}
function answerEntryOf(context) {
  if (context.continuationRecord?.answer) return context.continuationRecord.answer;
  if (context.kind === "gate") {
    const entries = (context.coordination?.state?.history ?? []).filter((item) => item?.action === "gate.answer" && item.target === context.reference);
    if (entries.length) return entries.at(-1).id;
  }
  const answer = context.gateRecord.answer;
  return isRecord(answer) && (typeof answer.entry === "string" ? answer.entry : isRecord(answer.entry) && typeof answer.entry.id === "string" ? answer.entry.id : null) || context.gate;
}
const GATE_CONTINUE = {
  ...launchBase,
  id: "gate.continue",
  kinds: ["gate", "approval", "note-gate"],
  label: continueLabel,
  group: "Question",
  effect: CONTINUE_EFFECT,
  target: (context) => context.reference,
  fields: continueFields,
  revision: (context) => context.kind === "approval" ? context.ambiguous ? null : context.gateRecord.current : context.kind === "note-gate" ? context.revision : context.coordination.revision,
  unavailable: continueUnavailable,
  unavailableCode: (context) => context.ambiguous ? "approval_ambiguous" : "action_unavailable",
  after: () => null,
  async launch({ projectRoot, context, env, input }) {
    const key = gateKey(context);
    const earlier = context.continuationRecord ?? null;
    const goal = continueGoal(context, input?.goesTo ?? null);
    const claim = await claimContinuation(projectRoot, key, answerEntryOf(context), env, { ...earlier ? { answeredBy: earlier.answeredBy } : {}, target: goal ? goalTarget(goal) : earlier?.target ?? null, expected: earlier });
    if (!claim) {
      const now = await readContinuation(projectRoot, key);
      const reason = liveClaim(now) && now.machine.id !== context.machine?.id ? `${now.machine.host} is continuing the work.` : CONTINUATION_CHANGED;
      throw fail("action_unavailable", reason, { reason });
    }
    if (goalRunsHere(goal)) {
      const confirmed = await confirmContinuationClaim(projectRoot, key, claim);
      if (confirmed === "unreachable") throw fail("action_unavailable", CLAIM_UNREACHABLE, { reason: CLAIM_UNREACHABLE });
      if (confirmed === "lost") {
        const winner = await readContinuation(projectRoot, key);
        const reason = `${winner?.machine.host ?? "Another computer"} is continuing the work.`;
        throw fail("action_unavailable", reason, { reason });
      }
      const parsed = parseTarget(context.reference);
      if (parsed && await takenSince(projectRoot, parsed, env)) {
        await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {
        });
        throw fail("action_unavailable", TAKEN_CONTINUE, { reason: TAKEN_CONTINUE });
      }
    }
    const record = claim.record;
    const done = await continueClaimed({ projectRoot, context, env, claimed: record, goal });
    const initiative = context.continuation.initiative;
    return {
      launch: done.launch,
      after: { continuation: done.continuation.kind, state: done.continuation.state, launch: done.continuation.launch },
      initiative,
      started: done.continuation.state === "started" ? done.continuation.launch : null,
      continuation: done.continuation,
      ...done.wake ? { wake: done.wake } : {},
      ...initiative === null ? { record: false } : {}
    };
  }
};
async function continueClaimed({ projectRoot, context, env, claimed, goal, record = null }) {
  const chosen = goal && !goalRunsHere(goal) ? goalWay(context, goal) : !context.continuation ? { state: "none", kind: null, reason: "Prism cannot read how this question continues." } : goal ? goalWay(context, goal) : chooseWay(context);
  let outcome;
  if (chosen.way === "wake") outcome = await wakeAsker({ projectRoot, context, env });
  else if (chosen.way === "resume") outcome = await resumeAsker({ context, env });
  else if (chosen.way === "new-session") outcome = await startAnsweredSession({ projectRoot, context, env });
  else outcome = { kind: chosen.kind ?? null, state: chosen.state, reason: chosen.reason, launch: null };
  const at = outcome.wake?.at ?? (/* @__PURE__ */ new Date()).toISOString();
  const finished = finishContinuation(projectRoot, gateKey(context), claimed, { state: outcome.state, kind: outcome.kind, reason: outcome.reason, at, ...goal ? { target: goalTarget(goal) } : {} }).catch(() => {
  });
  if (record) await Promise.all([finished, record(outcome)]);
  else await finished;
  return {
    continuation: { kind: outcome.kind, state: outcome.state, reason: outcome.reason, at, machine: claimed.machine.host, launch: outcome.launch?.id ?? null },
    launch: outcome.launch ?? null,
    wake: outcome.wake ?? null
  };
}
const failedWay = (kind, error) => ({ kind, state: "failed", reason: String(error?.message ?? error).slice(0, 300) || "The continuation failed.", launch: null });
async function startAnsweredSession({ projectRoot, context, env }) {
  try {
    const target = context.continuation.launch.context;
    const host = launchHostOf(target);
    const coordinator = await checkedLaunchChoices(target, host);
    const checkout = await realpath(projectRoot);
    const { launch } = await startLaunch({ projectRoot: checkout, initiative: target.initiative, host, coordinator, answeredGate: context.gate, env });
    return { kind: "new-session", state: "started", reason: null, launch };
  } catch (error) {
    return failedWay("new-session", error);
  }
}
async function resumeAsker({ context, env }) {
  try {
    const kept = context.asker.kept;
    const initiative = context.continuation.initiative;
    const resume = { gate: context.gate, initiative, artifact: initiative === null ? context.gateRecord.artifact?.path ?? null : null };
    const { launch } = await startAskerResume({ checkout: kept.checkout, host: kept.host, hostSessionId: kept.sessionId, resume, env });
    return { kind: "resume", state: "started", reason: null, launch };
  } catch (error) {
    return failedWay("resume", error);
  }
}
async function wakeAsker({ projectRoot, context, env }) {
  try {
    const initiative = context.continuation.initiative;
    const subject = { gate: context.gate, initiative, artifact: initiative === null ? context.gateRecord.artifact?.path ?? null : null };
    const cloud = context.asker.cloudSession;
    if (!isCloudSessionId(cloud)) throw new Error("The session that asked is not a cloud session.");
    const claude = await resolveHost("claude-code", env);
    if (!claude?.available || !claude.command) throw new Error(claude?.reason ?? "Claude Code was not found: no claude executable on PATH.");
    const checkout = await realpath(projectRoot);
    const wake = await sendWake({ command: claude.command, prefix: claude.prefix, cloud, pointer: wakePointer(subject), checkout, env });
    await keepGateWake(context.reference, wake, env).catch(() => {
    });
    return { kind: "wake", state: wake.delivered ? "delivered" : "failed", reason: wake.reason, launch: null, wake };
  } catch (error) {
    return failedWay("wake", error);
  }
}
const LAUNCH_STOP = {
  ...launchBase,
  id: "launch.stop",
  kinds: ["launch"],
  label: "Stop",
  effect: "Interrupts the host's turn as the host's own Stop button does, and ends the host process if it still runs after the grace period.",
  target: (context) => context.reference,
  // The shipped state never decides a stop.
  ownsShipped: true,
  unavailable: (context) => context.running ? null : "The session is not running.",
  after: () => null,
  async launch({ projectRoot, context, env }) {
    const launch = await stopLaunch({ id: context.launch, env });
    if (context.initiative === null) return { launch, after: "stopped", initiative: null, started: null, record: false };
    const shipped = await shippedDecision(projectRoot, context.initiative).catch(() => null);
    return { launch, after: "stopped", initiative: context.initiative, started: null, record: !shipped };
  }
};
const LAUNCH_RESUME = {
  ...launchBase,
  id: "launch.resume",
  kinds: ["launch"],
  label: "Resume",
  effect: "Starts the host session again headless; you confirm it outside the browser unless you confirmed in the last 30 minutes.",
  target: (context) => context.reference,
  ownsShipped: true,
  unavailable: (context) => {
    if (context.running) return "The session is running.";
    return context.shipped ? shippedActionReason(context.shipped) : context.resumeReason;
  },
  after: () => null,
  async launch({ projectRoot, context, env }) {
    const named = context.view.initiative !== null;
    await confirmLaunch({ initiative: context.view.initiative, host: context.view.host, checkout: context.view.checkout, resume: named ? null : context.askerResume, env });
    const shipped = named ? await shippedDecision(projectRoot, context.initiative).catch(() => null) : null;
    if (shipped) throw fail("action_unavailable", shippedActionReason(shipped), { reason: shippedActionReason(shipped) });
    const launch = await resumeLaunch({ id: context.launch, env, cause: "person" });
    return { launch, after: { launch: launch.id, run: launch.runs }, initiative: context.initiative, started: launch.id, ...named ? {} : { record: false } };
  }
};
const POINT_TEXT_MAX = 500;
const answerablePoints = (context) => questionPoints(context.runRecord).filter((entry) => !entry.closed);
const ENTRY_OPTIONS = [
  option("same", "They mean the same", "The target keeps its words, and the source's text counts as kept."),
  option("target", "They differ: keep the target's", "The target's entry stays as it is."),
  option("source", "They differ: take the source's", "The source's text replaces the target's entry.")
];
const CONFLICT_OPTIONS = [option("target", "Keep the target's definition", "The target's entry stays as it is."), option("source", "Take the source's definition", "The source's version replaces the target's entry.")];
const REMOVE_OPTIONS = [option("remove", "Remove the source", "The source file is removed once its file applies, since its statements now live in the target.")];
function pointField({ point, number }) {
  const label = `Point ${number}`;
  if (point.kind === "entry") return choice(point.id, label, ENTRY_OPTIONS, { point: point.kind });
  if (point.kind === "conflict") return choice(point.id, label, CONFLICT_OPTIONS, { point: point.kind });
  if (point.kind === "remove-source") return choice(point.id, label, REMOVE_OPTIONS, { point: point.kind });
  return text(point.id, label, POINT_TEXT_MAX, { multiline: point.kind === "leftover", point: point.kind, ...point.kind === "unknown" ? { allowsUnknown: point.allowsUnknown === true } : {} });
}
function pointValue({ point, answer }) {
  if (answer) return point.kind === "entry" || point.kind === "conflict" || point.kind === "remove-source" ? answer.choice ?? null : answer.value ?? null;
  if (point.kind === "entry" || point.kind === "conflict") return recommendedChoice(point.kind, point.recommendation);
  if (point.kind === "remove-source") return "remove";
  return typeof point.recommendation === "string" ? point.recommendation : null;
}
function pointAnswer({ point, number }, given) {
  const label = `Point ${number}`;
  if (point.kind === "remove-source") return { choice: given, value: null };
  if (point.kind === "entry" || point.kind === "conflict") return { choice: given, value: null };
  if (typeof given !== "string" || !given.trim()) throw invalid(point.id, `Text of 1 to ${POINT_TEXT_MAX} characters.`, `${label} needs an answer of 1 to ${POINT_TEXT_MAX} characters.`);
  if (given.length > POINT_TEXT_MAX) throw invalid(point.id, `Text of 1 to ${POINT_TEXT_MAX} characters.`, `${label} takes at most ${POINT_TEXT_MAX} characters.`);
  if (point.kind === "unknown") {
    if (/[\r\n]/.test(given)) throw invalid(point.id, "One line of 1 to 500 characters.", `${label} is one line: write the missing value without a line break.`);
    if (given.trim().toLowerCase() === "unknown" && point.allowsUnknown !== true) throw invalid(point.id, "A value other than unknown.", `${label} needs a real value: this file is decided, so unknown cannot stay in it.`);
    return { choice: "value", value: given };
  }
  return { choice: null, value: given };
}
const RUN_NOT_ASKING = (record) => `The format migration run is ${record.status === "waiting-for-host" ? "waiting for a host" : record.status}, so it asks nothing to answer.`;
const answerRefusal = (record) => takesAnswers(record) ? null : RUN_NOT_ASKING(record);
function closedRefusal(definition, context, input) {
  if (!isRecord(input)) return null;
  const entries = questionPoints(context.runRecord);
  if (definition.id === "migration-run.answer") {
    const closed2 = entries.find((entry) => entry.closed && Object.hasOwn(input, entry.point.id));
    return closed2 ? { reason: closedReason(closed2), point: closed2.point.id } : null;
  }
  const migration = (context.runRecord.migrations ?? []).find((item) => item.id === input.migration);
  if (!migration) return null;
  const own = entries.filter((entry) => entry.point.migration === migration.id);
  if (own.some((entry) => entry.open)) return null;
  const closed = own.find((entry) => entry.closed);
  return { reason: closed ? closedReason(closed) : `${migration.source.path} holds no open point: each of its points already has an answer.`, point: closed?.point.id ?? null };
}
const MIGRATION_RUN_ANSWER = {
  id: "migration-run.answer",
  kinds: ["migration-run"],
  label: "Send answer",
  group: "Format migration",
  effect: "Records your answer to this one point. Prism applies its file, with the files linked to it, once their last point is answered, and you can change the answer until then.",
  target: (context) => context.reference,
  fields: (context) => answerablePoints(context).map(pointField),
  value: (context) => Object.fromEntries(answerablePoints(context).map((entry) => [entry.point.id, pointValue(entry)])),
  // Every answer is recorded, also one that takes the recommendation or repeats the recorded answer.
  stored: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => answerRevision(context.runRecord),
  unavailable: (context) => answerRefusal(context.runRecord),
  unavailableCode: () => "run_not_asking",
  after(values, context) {
    const answers = {};
    for (const entry of answerablePoints(context)) {
      const given = values[entry.point.id];
      if (given === null || given === void 0) continue;
      answers[entry.point.id] = pointAnswer(entry, given);
    }
    if (!Object.keys(answers).length) throw invalid(null, "One or more fields named by a point's id.", "Answer at least one point.");
    return answers;
  }
};
const acceptableMigrations = (context) => {
  const open = new Set(questionPoints(context.runRecord).filter((entry) => entry.open).map((entry) => entry.point.migration));
  return (context.runRecord.migrations ?? []).filter((migration) => open.has(migration.id));
};
const MIGRATION_RUN_ACCEPT = {
  id: "migration-run.accept",
  kinds: ["migration-run"],
  label: "Accept Prism's recommendations",
  group: "Format migration",
  effect: "Records Prism's recommendation as your answer to each point of this file that has none yet. Prism applies the file, with the files linked to it, once their last point is answered.",
  target: (context) => context.reference,
  fields: (context) => [choice("migration", "File", acceptableMigrations(context).map((migration) => option(migration.id, migration.source.path)), { required: true })],
  value: () => null,
  stored: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => answerRevision(context.runRecord),
  unavailable: (context) => answerRefusal(context.runRecord),
  unavailableCode: () => "run_not_asking",
  // Each open point of the migration takes Prism's recommendation, and a recommendation that cannot stand as its answer refuses the whole step.
  after(values, context) {
    const answers = {};
    for (const entry of questionPoints(context.runRecord).filter((item) => item.open && item.point.migration === values.migration)) {
      const recommended = pointValue({ point: entry.point, answer: null });
      try {
        answers[entry.point.id] = pointAnswer(entry, recommended);
      } catch (error) {
        throw invalid(entry.point.id, error.accepted, `Prism's recommendation for point ${entry.number} cannot stand as its answer: ${error.message} Answer it on its own.`);
      }
    }
    return answers;
  }
};
const runNotFailed = (context) => !RERUNNABLE.has(context.runRecord.status) ? `The format migration run is ${context.runRecord.status === "waiting-for-host" ? "waiting for a host" : context.runRecord.status}, and only a failed or partly applied run runs again.` : context.followed ? "A later format migration run already follows this one." : null;
const MIGRATION_RUN_RERUN = {
  id: "migration-run.rerun",
  kinds: ["migration-run"],
  label: "Run again",
  group: "Format migration",
  effect: "Starts this format migration again for the files of the run that still break their format, apart from every other task.",
  target: (context) => context.reference,
  fields: () => [],
  value: () => null,
  stored: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => ({ field: null, values: [], message: "Prism starts a new run of this format migration on this computer for the files that still break their format." }),
  revision: (context) => context.runRecord.endedAt ?? context.runRecord.status,
  unavailable: runNotFailed,
  unavailableCode: () => "run_not_failed",
  after: () => ({ rerun: true })
};
const LAUNCH_PERMISSION = {
  ...launchBase,
  id: "launch.permission",
  kinds: ["launch"],
  label: "Answer the permission request",
  effect: "Allows or refuses one permission request of the session; you confirm an approval outside the browser every time, and it allows only that one request.",
  target: (context) => context.reference,
  // A shipped initiative's session may still ask, and its requests stay answerable.
  ownsShipped: true,
  // Attention offers it on each request, so the session's own list of actions does not.
  listed: false,
  fields: () => [
    text("request", "Request", 40, { required: true }),
    choice("decision", "Decision", [option("approve", "Allow", "The host does this once, after you confirm outside the browser."), option("refuse", "Refuse", "The host is told that you refused.")], { required: true })
  ],
  unavailable: (context) => context.permissions.length ? null : "The session asks for no permission.",
  unavailableCode: () => "unknown_request",
  after: (values) => ({ request: values.request, decision: values.decision }),
  async launch({ projectRoot, context, env, values }) {
    const request = await answerRequest({ env, launch: context.launch, request: values.request, decision: values.decision });
    const shipped = context.initiative === null ? null : await shippedDecision(projectRoot, context.initiative).catch(() => null);
    return { launch: null, after: { decision: values.decision, action: request.action }, initiative: context.initiative, started: null, record: context.initiative !== null && !shipped };
  }
};
const agentBase = {
  ...launchBase,
  group: "Coding agents",
  kinds: ["agent"],
  target: (context) => context.reference,
  after: () => null
};
const ownIntegration = (context) => OWN_INTEGRATION_IDS.has(context.agent) ? OWN_INTEGRATION_REASON : null;
const confirmAgentInstall = (env) => (details) => confirmInstall({ text: installText(details), env });
const AGENT_INSTALL = {
  ...agentBase,
  id: "agents.install",
  label: "Install",
  effect: "Installs the version that the agent registry lists now into Prism's own folder on this computer, after you confirm it outside the browser; no install script runs.",
  unavailable: (context) => {
    if (ownIntegration(context)) return ownIntegration(context);
    if (!context.installed) return null;
    const version = context.installed?.install?.version;
    return `${context.installed?.label ?? context.agent}${version ? ` ${version}` : ""} is installed; update or remove it instead.`;
  },
  async launch({ context, env }) {
    const installed = await installAgent({ id: context.agent, env, confirm: confirmAgentInstall(env) });
    return { launch: null, after: { agent: installed.id, version: installed.version }, initiative: null, started: null, record: false };
  }
};
const AGENT_UPDATE = {
  ...agentBase,
  id: "agents.update",
  label: "Update",
  effect: "Installs the registry's newer version after you confirm it outside the browser and makes it the one new sessions run; the earlier version stays in use until then, and is removed once no session runs on it.",
  unavailable: (context) => ownIntegration(context) ?? (context.present ? null : `${context.agent} is not installed.`),
  async launch({ context, env }) {
    const updated = await updateAgent({ id: context.agent, env, confirm: confirmAgentInstall(env) });
    return { launch: null, after: { agent: updated.id, version: updated.version, from: updated.from }, initiative: null, started: null, record: false };
  }
};
const AGENT_REMOVE = {
  ...agentBase,
  id: "agents.remove",
  label: "Remove",
  effect: "Removes every installed version of the agent from this computer while no launched session runs on it; it is offered as a host no longer.",
  unavailable: (context) => context.present ? null : `${context.agent} is not installed.`,
  async launch({ context, env }) {
    const removed = await removeAgent({ id: context.agent, env });
    return { launch: null, after: { agent: removed.id, removed: true }, initiative: null, started: null, record: false };
  }
};
const AUTOMATIC_ONLY_DEFAULTS = "Any available host chooses its model itself.";
const UNREADABLE_PRISM_RUNS = "The stored choice could not be read, so each run starts on the first host Prism finds with its default model until you apply a host.";
const prismRunsValue = (context) => {
  const { state, choice: choice2 } = context.prismRuns;
  if (state === "unreadable") return { host: null, provider: null, run: { ...HOST_DEFAULT_CHOICE } };
  if (state !== "chosen") return { host: AUTOMATIC, provider: null, run: { ...HOST_DEFAULT_CHOICE } };
  return { host: choice2.host, provider: choice2.provider, run: { model: choice2.model, effort: choice2.effort, typed: choice2.typed } };
};
const MACHINE_PRISM_RUNS = {
  id: "machine.prismRuns",
  kinds: ["machine"],
  label: "Prism's own runs",
  group: "This computer",
  effect: "Prism's own runs on this computer, such as moving records to a new format, start with this host and model; a run already started keeps its own.",
  target: (context) => context.reference,
  fields: (context) => [
    choice("host", "Host", [
      { value: AUTOMATIC, label: AUTOMATIC_LABEL, consequence: "Each run starts with Codex and its GPT-6 Luna model where Codex lists it, and otherwise on the first host Prism finds on this computer with a small model.", reason: null },
      ...hostOptions(context, (label) => `${label} runs Prism's own runs.`, { ownRuns: true })
    ], { required: true, ...context.prismRuns.state === "unreadable" ? { hint: UNREADABLE_PRISM_RUNS } : {} }),
    field("provider", "run-option", "Provider", { for: "coordinator", option: "provider", hint: PROVIDER_HINT, fixedWhen: { field: "host", values: [AUTOMATIC] } }),
    field("run", "run-choice", "Model", { for: "coordinator", heading: "Model of Prism's own runs", hint: "The model and effort of each run, from what the host reports.", fixedWhen: { field: "host", values: [AUTOMATIC] } })
  ],
  value: prismRunsValue,
  // A change is compared with the value only while that value is stored or is the default of no choice, never an unreadable one.
  stored: (context) => context.prismRuns.state === "unreadable" ? null : prismRunsValue(context),
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context) => context.prismRuns.revision,
  unavailable: () => null,
  async after(values, context) {
    const { host, provider, run } = values;
    if (host === AUTOMATIC) {
      if (provider !== null) throw refuseChoice("provider", AUTOMATIC_ONLY_DEFAULTS);
      if (run.model !== null || run.effort !== null || run.typed) throw refuseChoice("run", AUTOMATIC_ONLY_DEFAULTS);
      return { host, provider: null, run: { ...HOST_DEFAULT_CHOICE } };
    }
    await checkHostChoices(context, { host, provider, choices: [{ name: "run", purpose: "coordinator", choice: run }], ownRuns: true }, refuseChoice);
    return { host, provider, run: { model: run.model, effort: run.effort, typed: run.typed } };
  }
};
const SETTINGS_KINDS = ["settings-project", "settings-workspace"];
const SETTING_VALUE_LIMIT = 2e4;
const CHANGES_LIMIT = 2e5;
const NO_STORE_REASON = "This workspace has no record store, so each repository keeps its project-wide settings in its own configuration.";
const NO_WORKSPACE = "Only a workspace of the review app has its settings window, which reads and saves its settings through the store and the clones Prism keeps.";
const settingsView = () => import("../review/project-settings-view.mjs");
const workspaceSettings = () => import("../review/workspace-settings.mjs");
const workspaceAccess = new AsyncLocalStorage();
const keyField = (keys) => choice("key", "Setting", keys.map((key) => option(key, SETTINGS.find((item) => item.key === key).label)), { required: true });
const valueField = () => text("value", "Value", SETTING_VALUE_LIMIT, { multiline: true, hint: "An empty value clears the setting, so its default applies." });
const PROJECT_KEYS = SETTINGS.filter((item) => item.kept === "project").map((item) => item.key);
async function readSettingsTarget(projectRoot, parsed, env) {
  if (parsed.kind === "settings-workspace") {
    const access = workspaceAccess.getStore() ?? null;
    if (!access) throw fail("unknown_target", NO_WORKSPACE);
    return { ...parsed, root: projectRoot, access };
  }
  const screen = await settingsView();
  const checkouts = await screen.settingsCheckouts(projectRoot, env);
  const own = checkouts.find((item) => item.current) ?? checkouts[0] ?? null;
  const root = own?.root ?? projectRoot;
  const config = await readWorkflowConfig(root).catch(() => null);
  const settings = await readProjectSettings(root).catch(() => null);
  return { ...parsed, root, hasStore: (config?.workspace?.store ?? null) !== null, storeRevision: settings?.revision.store ?? null };
}
const settingsBase = {
  target: (context) => context.reference,
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  after: () => null,
  settings: true
};
const SETTINGS_SET = {
  ...settingsBase,
  id: "settings.set",
  kinds: ["settings-project"],
  label: "Change a project-wide setting",
  group: "Project settings",
  effect: "The change is kept in the record store and reaches everyone who shares it.",
  fields: () => [keyField(PROJECT_KEYS), valueField()],
  revision: (context) => context.storeRevision ?? "none",
  unavailable: (context) => context.hasStore ? null : NO_STORE_REASON
};
const workspaceBase = {
  ...settingsBase,
  kinds: ["settings-workspace"],
  group: "Workspace settings",
  fields: () => [text("changes", "Changes", CHANGES_LIMIT, { multiline: true, required: true, hint: "The window's changes as JSON: { workspaceName, project, repositories }." })],
  revision: () => "workspace",
  unavailable: () => null,
  workspace: true
};
const SETTINGS_CHECK = {
  ...workspaceBase,
  id: "settings.check",
  label: "Check settings",
  effect: "Checks every changed value against its rules and writes nothing."
};
const SETTINGS_SAVE = {
  ...workspaceBase,
  id: "settings.save",
  label: "Save settings",
  effect: "Writes the workspace name and the project-wide settings to the record store, and commits and pushes each repository's settings with this computer's Git credentials."
};
const repositoryBase = { ...workspaceBase, workspace: false, repositories: true };
const REPOSITORY_ADD = {
  ...repositoryBase,
  id: "repository.add",
  label: "Add repository",
  effect: "Clones the repository into Prism's own folder with this computer's Git credentials, then registers it in the record store.",
  fields: () => [
    text("address", "Repository address", 2e3, { required: true, hint: "The address you would clone it from, HTTPS or SSH. Your own Git access is used, so you must be able to clone it." }),
    text("name", "Name in this workspace", 64, { required: true, hint: "How agents and pages refer to it. Taken from the address; change it if another repository already has this name." })
  ]
};
const REPOSITORY_REMOVE = {
  ...repositoryBase,
  id: "repository.remove",
  label: "Remove repository",
  effect: "Ends the repository's registration in the record store, keeping its records, and deletes Prism's own clone of its code.",
  fields: () => [text("name", "Repository", 64, { required: true })]
};
function settingsInput(definition, context, input) {
  const fields = definition.fields(context);
  if (!isRecord(input)) throw invalid(null, `The input maps field names to values: ${fields.map((item) => item.name).join(", ") || "none"}.`, "The input must be an object of field values.");
  for (const name of Object.keys(input)) {
    if (!fields.some((item) => item.name === name)) throw invalid(name, `The action takes ${fields.map((item) => item.name).join(", ") || "no fields"}.`, `The action has no field ${name}.`);
  }
  const key = input.key;
  if (typeof key !== "string" || !SETTINGS.some((item) => item.key === key)) throw fail("setting_unknown", `${typeof key === "string" ? key : "The key"} is not a Prism setting.`, { key: typeof key === "string" ? key : null });
  if (!fields[0].options.some((item) => item.value === key)) throw fail("setting_unknown", `${key} cannot be changed here, because it is kept in each repository's configuration.`, { key });
  const value = input.value;
  if (value !== void 0 && value !== null && typeof value !== "string") throw invalid("value", "Text.", "Value must be text.");
  if (typeof value === "string" && value.length > SETTING_VALUE_LIMIT) throw invalid("value", `Text of at most ${SETTING_VALUE_LIMIT} characters.`, `Value takes at most ${SETTING_VALUE_LIMIT} characters.`);
  return { key, value: typeof value === "string" && value !== "" ? value : null };
}
function settingsRefusal(error) {
  if (error?.name === "ActionError") return error;
  if (error?.name === "ArtifactError" && typeof error.code === "string") return storeRefusal(error);
  if (typeof error?.code !== "string" || !["ProjectSettingsError", "SettingError", "ConfigError", "ComponentError", "ProjectRecordError", "SettingsGitError", "ConversionError"].includes(error.name)) return error;
  const data = error.data ?? {};
  const details = {};
  for (const name of ["key", "rule", "line"]) {
    const found = data[name] ?? error[name];
    if (found !== void 0) details[name] = found;
  }
  return fail(error.code, withoutCredentials(error.message), details);
}
async function applySettingsAction({ projectRoot, parsed, definition, read, request, entryOf, env }) {
  if (definition.workspace) return applyWorkspaceSettings({ projectRoot, definition, read, request, entryOf, env });
  if (definition.repositories) return applyRepositoryChange({ definition, read, request, entryOf });
  const screen = await settingsView();
  const current = view(definition, read);
  if ((request.revision ?? null) !== current.revision) throw fail("stale_revision", "The project-wide settings changed since the page read them.", { current });
  if (!current.available) throw fail("action_unavailable", current.reason, { reason: current.reason, current });
  const values = settingsInput(definition, read, request.input);
  const settings = { diff: null, commit: null, branch: null, pushed: null, takesEffect: null };
  let before = null;
  let after = null;
  try {
    const found = SETTINGS.find((item) => item.key === values.key);
    const value = checkSetting(found, values.value);
    const { record } = await readProjectRecord(read.root);
    if (values.key === "project.tracker.kind" || values.key === "project.tracker.address") {
      const held = storeProjectSettings(record);
      const now = (key) => key === values.key ? value : held.find((item) => item.key === key).value;
      checkTracker(SETTINGS.find((item) => item.key === "project.tracker.address"), now("project.tracker.kind"), now("project.tracker.address"));
    }
    before = record && Object.hasOwn(record.settings, values.key) ? record.settings[values.key] : null;
    await writeProjectRecord(read.root, { expectedRevision: read.storeRevision, changes: [{ key: values.key, value }], via: "review-app", stale: () => fail("stale_revision", "The project-wide settings changed since the page read them.", { current }) });
    after = { key: values.key, value };
    before = { key: values.key, value: before };
  } catch (error) {
    throw settingsRefusal(error);
  }
  const applied = await entryOf({ current: { ...current, value: before }, after }, read);
  settings.takesEffect = (await screen.runningSessions(projectRoot, env)).notice;
  const actions = (await listActions({ projectRoot, target: parsed.reference, env })).actions;
  return { applied, actions, settings };
}
const badRequest = (message) => fail("invalid_request", message);
const exactKeys = (value, allowed, required = []) => isRecord(value) && Object.keys(value).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(value, key));
const settingRefused = (repository, key, rule, message) => fail("setting_invalid", message, { repository, key, rule });
const REPOSITORY_SETTING_KEYS = ["verification", "components"];
function readChanges(input, registered) {
  if (!exactKeys(input, ["changes"], ["changes"])) throw badRequest("The input takes one field, changes, a JSON text of the window's changes.");
  if (typeof input.changes !== "string" || input.changes.length > CHANGES_LIMIT) throw badRequest(`changes is a JSON text of at most ${CHANGES_LIMIT} characters.`);
  let changes;
  try {
    changes = parseStoreJson(input.changes);
  } catch {
    throw badRequest("changes is not valid JSON, or nests deeper than Prism reads.");
  }
  if (!exactKeys(changes, ["workspaceName", "project", "repositories"])) throw badRequest("changes is { workspaceName?, project?, repositories? }.");
  if (changes.workspaceName !== void 0 && !(exactKeys(changes.workspaceName, ["revision", "value"], ["revision", "value"]) && typeof changes.workspaceName.revision === "string" && (typeof changes.workspaceName.value === "string" || changes.workspaceName.value === null))) {
    throw badRequest("workspaceName is { revision, value }, value the name as text or null.");
  }
  if (changes.project !== void 0) {
    const project = changes.project;
    if (!exactKeys(project, ["revision", "settings"], ["revision", "settings"]) || typeof project.revision !== "string" || !isRecord(project.settings)) throw badRequest("project is { revision, settings }, settings mapping project-wide keys to values.");
    for (const key of Object.keys(project.settings)) if (!PROJECT_KEYS.includes(key)) throw badRequest(`${key} is not a project-wide setting.`);
  }
  if (changes.repositories !== void 0) {
    if (!Array.isArray(changes.repositories)) throw badRequest("repositories lists { name, revision, settings, convert, push }.");
    const seen = /* @__PURE__ */ new Set();
    for (const item of changes.repositories) {
      if (!exactKeys(item, ["name", "revision", "settings", "convert", "push"], ["name", "revision", "settings"]) || typeof item.name !== "string" || typeof item.revision !== "string" || !isRecord(item.settings)) {
        throw badRequest("Each repository is { name, revision, settings, convert, push }.");
      }
      if (!registered.has(item.name)) throw badRequest(`The workspace registers no repository ${JSON.stringify(item.name)}.`);
      if (seen.has(item.name)) throw badRequest(`The repository ${item.name} is listed twice.`);
      seen.add(item.name);
      for (const key of Object.keys(item.settings)) if (!REPOSITORY_SETTING_KEYS.includes(key)) throw badRequest(`${key} is not a setting the window changes in a repository.`);
      if (item.convert !== void 0 && typeof item.convert !== "boolean") throw badRequest("convert is true or false.");
      if (item.push !== void 0 && item.push !== "default" && item.push !== "new-branch") throw badRequest("push is default or new-branch.");
    }
  }
  return {
    workspaceName: changes.workspaceName ?? null,
    project: changes.project ?? null,
    repositories: (changes.repositories ?? []).map((item) => ({ name: item.name, revision: item.revision, settings: item.settings, convert: item.convert === true, push: item.push ?? "default" }))
  };
}
async function checkedWorkspaceName(value) {
  const name = (value ?? "").trim().replace(/\s+/g, " ");
  if (!name) return null;
  const problem = workspaceNameProblem(name);
  if (problem) throw settingRefused(null, "workspaceName", "workspace_name", problem.replace("workspaceName", "The workspace name"));
  return name;
}
function checkedProjectValues(settings, record) {
  const values = /* @__PURE__ */ new Map();
  for (const [key, value] of Object.entries(settings)) {
    try {
      values.set(key, checkSetting(SETTINGS.find((item) => item.key === key), value));
    } catch (error) {
      if (error?.name !== "SettingError") throw error;
      throw settingRefused(null, error.key, error.rule, error.message);
    }
  }
  if (values.has("project.tracker.kind") || values.has("project.tracker.address")) {
    const held = storeProjectSettings(record);
    const now = (key) => values.has(key) ? values.get(key) : held.find((item) => item.key === key).value;
    try {
      checkTracker(SETTINGS.find((item) => item.key === "project.tracker.address"), now("project.tracker.kind"), now("project.tracker.address"));
    } catch (error) {
      if (error?.name !== "SettingError") throw error;
      throw settingRefused(null, error.key, error.rule, error.message);
    }
  }
  return values;
}
async function checkRepositoryValues(access, change, record) {
  const [{ plannedSave, checkedRepositoryValues }, { configurationAt, defaultTip }] = await Promise.all([import("./settings-writes.mjs"), import("./settings-clone.mjs")]);
  const refused = (error) => {
    if (error?.name === "SettingError") return settingRefused(change.name, error.key, error.rule, error.message);
    if (error?.name === "ProjectSettingsError" || error?.name === "ComponentError") return settingRefused(change.name, error.data?.key ?? REPOSITORY_SETTING_KEYS.find((key) => Object.hasOwn(change.settings, key)) ?? null, error.code, withoutCredentials(error.message));
    return error;
  };
  try {
    checkedRepositoryValues(change.settings);
  } catch (error) {
    throw refused(error);
  }
  const clone = await access.clone(change.name);
  const tip = clone ? await defaultTip(clone) : null;
  if (!tip) return;
  const files = await configurationAt(clone, tip.tip).catch(() => null);
  if (!files || files.unsafe) return;
  try {
    await plannedSave({ name: change.name, address: access.address(), yaml: files.yaml, markdown: files.markdown, record, settings: change.settings, convert: change.convert });
  } catch (error) {
    throw refused(error);
  }
}
async function saveConfirmation(access, repositories) {
  const { defaultTip } = await import("./settings-clone.mjs");
  const branches = [];
  for (const change of repositories) {
    const clone = await access.clone(change.name);
    const tip = clone ? await defaultTip(clone) : null;
    const branch = tip?.branch ?? "its default branch";
    if (!branches.includes(branch)) branches.push(branch);
  }
  return `Prism commits and pushes the settings of ${repositories.map((change) => change.name).join(", ")} to ${branches.join(", ")} with this computer's Git credentials.`;
}
async function saveWorkspaceName(root, revision, name, settingsRead) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if ((await settingsRead.workspaceNameOf(root)).revision !== revision) return "stale_revision";
    const roadmap = await readRoadmapRecord(root);
    try {
      await updateRoadmap({ projectRoot: root, expectedRevision: roadmap.revision, actor: "review-app", operations: [{ op: "set_workspace_name", name: name ?? "" }] });
      return "saved";
    } catch (error) {
      if (error?.code !== "revision_conflict") throw storeRefused(error) ? storeRefusal(error) : error;
    }
  }
  return "stale_revision";
}
async function applyWorkspaceSettings({ projectRoot, definition, read, request, entryOf, env }) {
  const current = view(definition, read);
  if ((request.revision ?? null) !== current.revision) throw fail("stale_revision", "The window's revision is workspace.", { current });
  const access = read.access;
  const registered = new Set((await access.registrations()).keys());
  const changes = readChanges(request.input, registered);
  const settingsRead = await workspaceSettings();
  const project = await settingsRead.projectRecordOf(read.root);
  const name = changes.workspaceName ? await checkedWorkspaceName(changes.workspaceName.value) : null;
  const projectValues = changes.project ? checkedProjectValues(changes.project.settings, project.record) : /* @__PURE__ */ new Map();
  for (const change of changes.repositories) await checkRepositoryValues(access, change, project.record);
  if (definition.id === "settings.check") return { applied: null, actions: [view(definition, read)], problems: [] };
  if (changes.repositories.length && request.confirmed !== true) {
    const message = await saveConfirmation(access, changes.repositories);
    throw fail("confirmation_required", message, { confirm: { field: null, values: [], message } });
  }
  const save = { workspaceName: "unchanged", project: "unchanged", repositories: [], takesEffect: null };
  if (changes.workspaceName) save.workspaceName = await saveWorkspaceName(read.root, changes.workspaceName.revision, name, settingsRead);
  if (changes.project) {
    const expected = changes.project.revision === "none" ? null : changes.project.revision;
    const stored = [...projectValues].map(([key, value]) => ({ key, value }));
    if (projectValues.has("project.tracker.kind") && project.record && Object.hasOwn(project.record.settings, "project.tracker.system")) stored.push({ key: "project.tracker.system", value: null });
    if ((project.record ? project.revision : "none") !== changes.project.revision) save.project = "stale_revision";
    else if (stored.length) {
      try {
        await writeProjectRecord(read.root, { expectedRevision: expected, changes: stored, via: "review-app", stale: () => fail("stale_revision", "The project-wide settings changed since the window read them.") });
        save.project = "saved";
      } catch (error) {
        if (error?.code !== "stale_revision") throw settingsRefusal(error);
        save.project = "stale_revision";
      }
    } else save.project = "saved";
  }
  const { saveRepositorySettings } = await import("./settings-clone.mjs");
  for (const change of changes.repositories) {
    const record = (await settingsRead.projectRecordOf(read.root)).record;
    const entry = async () => settingsRead.repositoryEntry(access, change.name, (await access.registrations()).get(change.name) ?? [], (await settingsRead.projectRecordOf(read.root)).record);
    const clone = await access.clone(change.name);
    if (!clone) {
      const state = await access.state(change.name);
      save.repositories.push({ name: change.name, outcome: "push_failed", commit: null, branch: null, link: null, reason: withoutCredentials(state.message ?? `Prism keeps no clone of ${change.name} yet, so it cannot save its settings.`), current: null });
      continue;
    }
    const writeStore = async (stored) => {
      const now = await readProjectRecord(read.root);
      const missing = stored.filter((item) => !now.record || !Object.hasOwn(now.record.settings, item.key));
      if (missing.length) await writeProjectRecord(read.root, { expectedRevision: now.revision, changes: missing, via: "review-app", stale: () => fail("stale_revision", "The project-wide settings changed meanwhile.") });
    };
    try {
      save.repositories.push(await saveRepositorySettings({ clone, change, address: access.address(), record, current: entry, writeStore, directory: access.directory }));
    } catch (error) {
      save.repositories.push({ name: change.name, outcome: "push_failed", commit: null, branch: null, link: null, reason: withoutCredentials(String(error?.message ?? error)), current: null });
    }
  }
  const changed = save.workspaceName === "saved" || save.project === "saved" || save.repositories.some((item) => item.outcome === "saved" || item.outcome === "pushed_branch");
  save.takesEffect = changed ? (await settingsView()).SETTINGS_NOTICE : null;
  const applied = await entryOf({ current: { ...current, value: null }, after: { workspaceName: save.workspaceName, project: save.project, repositories: save.repositories.map((item) => ({ name: item.name, outcome: item.outcome, commit: item.commit, branch: item.branch })) } }, read);
  return { applied, actions: [view(definition, read)], save };
}
async function applyRepositoryChange({ definition, read, request, entryOf }) {
  const current = view(definition, read);
  if ((request.revision ?? null) !== current.revision) throw fail("stale_revision", "The window's revision is workspace.", { current });
  const values = readInput(current.fields, request.input);
  const repositories = await import("../review/workspace-repositories.mjs");
  const name = String(values.name ?? "").trim();
  if (definition.id === "repository.add") {
    const address = String(values.address ?? "").trim();
    await repositories.checkAdd({ projectRoot: read.root, address, name, fail });
    if (request.confirmed !== true) {
      const message = `Prism clones ${address} with this computer's Git credentials and adds it to this workspace as ${name}.`;
      throw fail("confirmation_required", message, { confirm: { field: null, values: [], message } });
    }
    const repository = await repositories.addRepository({ projectRoot: read.root, access: read.access, address, name, fail });
    const applied2 = await entryOf({ current: { ...current, value: null }, after: { repository: name, address } }, read);
    return { applied: applied2, actions: [view(definition, read)], repository };
  }
  await repositories.checkRemove({ projectRoot: read.root, name, fail });
  if (request.confirmed !== true) {
    const message = `Prism removes ${name} from this workspace. Its records stay, and Prism deletes its own copy of ${name}'s code.`;
    throw fail("confirmation_required", message, { confirm: { field: null, values: [], message } });
  }
  await repositories.removeRepository({ projectRoot: read.root, access: read.access, name, fail });
  const applied = await entryOf({ current: { ...current, value: { repository: name } }, after: null }, read);
  return { applied, actions: [view(definition, read)] };
}
const ACTIONS = [...SETTING_ACTIONS, LAUNCH_RUN, GATE_ANSWER, APPROVAL_ANSWER, QUESTION_ANSWER, GATE_WITHDRAW, APPROVAL_WITHDRAW, QUESTION_WITHDRAW, GATE_CONTINUE, GATE_ADDRESS, MIGRATION_RUN_ANSWER, MIGRATION_RUN_ACCEPT, MIGRATION_RUN_RERUN, NOTE_WRITE, NOTE_REPLY, NOTE_EDIT, NOTE_ADDRESS, NOTE_REOPEN, NOTE_CONTINUE, INDEX_REBUILD, LAUNCH_STOP, LAUNCH_RESUME, LAUNCH_PERMISSION, AGENT_INSTALL, AGENT_UPDATE, AGENT_REMOVE, MACHINE_PRISM_RUNS, SETTINGS_SET, SETTINGS_CHECK, SETTINGS_SAVE, REPOSITORY_ADD, REPOSITORY_REMOVE];
const actionEffect = (id) => ACTIONS.find((definition) => definition.id === id)?.effect ?? null;
function view(definition, context) {
  const reason = context.shipped && !definition.ownsShipped ? shippedActionReason(context.shipped) : definition.unavailable(context);
  return {
    id: definition.id,
    label: typeof definition.label === "function" ? definition.label(context) : definition.label,
    group: definition.group,
    target: definition.target(context),
    value: definition.value(context),
    fields: definition.fields(context),
    effect: definition.effect,
    context: definition.context(context),
    recommended: definition.recommended(context),
    available: reason === null,
    reason,
    confirm: definition.confirm(context),
    revision: definition.revision(context),
    ...definition.setBy ? { setBy: definition.setBy(context) } : {}
  };
}
const definitionsFor = (kind) => ACTIONS.filter((definition) => definition.kinds.includes(kind));
function componentIndexingStatus(status, component) {
  if (!Array.isArray(status?.components)) return status;
  return { state: status.components.find((entry) => entry.component === component?.identity)?.state ?? "none" };
}
const prismIndexer = Object.freeze({
  async status(projectRoot, component) {
    const [{ readIndexingStatus }, { nativeSemanticRuntime }] = await Promise.all([import("../repository-intelligence/index-status.mjs"), import("../repository-intelligence/native-semantic-runtime.mjs")]);
    return componentIndexingStatus(await readIndexingStatus(projectRoot, [nativeSemanticRuntime.directory]), component);
  },
  async rebuild(projectRoot, component) {
    const { startIndexRebuild } = await import("../repository-intelligence/background-preparation.mjs");
    void startIndexRebuild(projectRoot, { component: { identity: component.identity, folder: component.folder } });
  }
});
const LOCAL_TARGET_KINDS = /* @__PURE__ */ new Set(["index", "machine", "agent"]);
async function storeFormatRefusal(projectRoot, parsed) {
  if (LOCAL_TARGET_KINDS.has(parsed.kind)) return null;
  const check2 = await storeFormatOf(projectRoot).catch(() => null);
  return check2?.refused ? storeFormatMessage(check2) : null;
}
async function listActions({ projectRoot, target, indexer = prismIndexer, env = process.env, checkouts = null, reads = null, workspace = void 0 }) {
  if (workspace !== void 0) return workspaceAccess.run(workspace, () => listActions({ projectRoot, target, indexer, env, checkouts, reads }));
  const parsed = parseTarget(target);
  if (!parsed) throw unknownTarget(target);
  const context = await listingReads.run(reads ?? {}, () => readTarget(projectRoot, parsed, indexer, void 0, env, checkouts));
  const refusal = await storeFormatRefusal(projectRoot, parsed);
  const actions = definitionsFor(parsed.kind).filter((definition) => definition.listed !== false).map((definition) => view(definition, context));
  return { target, actions: refusal === null ? actions : actions.map((item) => ({ ...item, available: false, reason: refusal })) };
}
const optionValues = (item) => item.options.map((entry) => entry.value);
const invalid = (name, accepted, message) => fail("invalid_input", message, { field: name, accepted });
function readInput(fields, input, ignores = () => []) {
  if (!isRecord(input)) throw invalid(null, `The input maps field names to values: ${fields.map((item) => item.name).join(", ") || "none"}.`, "The input must be an object of field values.");
  const names = new Set(fields.map((item) => item.name));
  for (const name of Object.keys(input)) {
    if (!names.has(name)) throw invalid(name, fields.length ? `The action has no field ${name}; its fields are ${fields.map((item) => item.name).join(", ")}.` : `The action has no field ${name}; it takes no fields.`, `The action has no field ${name}.`);
  }
  const values = {};
  const ordered = [...fields.filter((item) => item.kind !== "text"), ...fields.filter((item) => item.kind === "text")];
  let ignored = null;
  for (const item of ordered) {
    const raw = input[item.name];
    if (item.kind === "run-option" || item.kind === "run-choice") {
      values[item.name] = item.kind === "run-option" ? runOptionInput(item, raw) : runChoiceInput(item, raw);
    } else if (item.kind === "choices") {
      const accepted = optionValues(item);
      if (raw !== void 0 && raw !== null && (!Array.isArray(raw) || raw.some((value) => typeof value !== "string" || !accepted.includes(value)) || new Set(raw).size !== raw.length)) {
        throw invalid(item.name, accepted, `${item.label} must be a list of distinct values among ${accepted.join(", ") || "none"}.`);
      }
      values[item.name] = Array.isArray(raw) && raw.length ? accepted.filter((value) => raw.includes(value)) : null;
    } else if (item.kind === "text") {
      ignored ??= new Set(ignores(values));
      if (ignored.has(item.name)) {
        values[item.name] = null;
        continue;
      }
      const accepted = `Text of at most ${item.maxLength} characters.`;
      if (raw !== void 0 && raw !== null && typeof raw !== "string") throw invalid(item.name, accepted, `${item.label} must be text.`);
      if (typeof raw === "string" && raw.length > item.maxLength) throw invalid(item.name, accepted, `${item.label} takes at most ${item.maxLength} characters.`);
      values[item.name] = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    } else {
      if (raw === void 0 || raw === null || raw === "") {
        values[item.name] = null;
      } else if (typeof raw !== "string" || !optionValues(item).includes(raw)) {
        throw invalid(item.name, optionValues(item), `${item.label} must be one of ${optionValues(item).join(", ")}.`);
      } else {
        values[item.name] = raw;
      }
    }
  }
  for (const item of fields) {
    const when = item.requiredWhen;
    const required = item.required || when !== null && when.values.includes(values[when.field] ?? null);
    if (required && values[item.name] === null) {
      throw invalid(item.name, item.kind === "text" ? `Fill in ${item.label}.` : optionValues(item), `Fill in ${item.label}.`);
    }
  }
  return values;
}
function runOptionInput(item, raw) {
  if (raw === void 0 || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw invalid(item.name, "A name, or null for the host default.", `${item.label} must be a name or the host default.`);
  return raw;
}
function runChoiceInput(item, raw) {
  const accepted = "{ model, effort, typed } with model and effort a name or null and typed true or false, or null for the host default.";
  if (raw === void 0 || raw === null) return { model: null, effort: null, typed: false };
  const malformed = () => invalid(item.name, accepted, `${item.label} must be a model, an effort, and whether the model was typed.`);
  const parts = item.for === "agents" ? ["model", "effort", "typed", "earlier"] : ["model", "effort", "typed"];
  if (!isRecord(raw) || Object.keys(raw).some((key) => !parts.includes(key))) throw malformed();
  if (raw.earlier !== void 0 && !validEarlierName(raw.earlier)) throw malformed();
  const part = (value) => {
    if (value === void 0 || value === null || value === "") return null;
    if (typeof value !== "string") throw malformed();
    return value;
  };
  if (raw.typed !== void 0 && typeof raw.typed !== "boolean") throw malformed();
  return { model: part(raw.model), effort: part(raw.effort), typed: raw.typed === true, ...raw.earlier === void 0 ? {} : { earlier: raw.earlier } };
}
function sameValue(left, right) {
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => sameValue(item, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
  }
  return left === right;
}
async function authorOf(projectRoot, { store = false } = {}) {
  const clone = store ? await recordStoreOf(projectRoot).then((found) => found.external ? found.base : null, () => null) : null;
  const read = async (where2, key) => {
    const result = await runGit(where2, ["config", key]);
    const value = result.ok ? result.text.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    return value || null;
  };
  const where = clone && await read(clone, "user.name") ? clone : projectRoot;
  const checkoutless = await isStoreWithoutCheckout(projectRoot);
  const [name, email, identity] = await Promise.all([read(where, "user.name"), read(where, "user.email"), checkoutless ? { repository: "review app", worktree: null, branch: null, detached: false } : readWorkspaceIdentity(projectRoot)]);
  return { name, email, checkout: checkoutLabel(identity).slice(0, 400) };
}
async function check(definition, context, { revision, input, confirmed }) {
  const current = view(definition, context);
  if ((revision ?? null) !== current.revision) throw fail("stale_revision", "The record changed since the page read it.", { current });
  if (!current.available) throw fail(definition.unavailableCode?.(context) ?? "action_unavailable", current.reason, { reason: current.reason, current });
  const values = readInput(current.fields, input, definition.ignores ?? (() => []));
  const after = await definition.after(values, context);
  const unchanged = definition.stored ? definition.stored(context) : current.value;
  if (unchanged !== null && sameValue(after, unchanged)) return null;
  if (current.confirm && (current.confirm.field === null || current.confirm.values.includes(values[current.confirm.field] ?? null)) && confirmed !== true) {
    throw fail("confirmation_required", current.confirm.message, { confirm: current.confirm });
  }
  return { current, after, values };
}
async function applyAction(request) {
  if (request.workspace !== void 0) {
    const { workspace, ...rest } = request;
    return workspaceAccess.run(workspace, () => applyAction(rest));
  }
  const parsed = parseTarget(request.target);
  if (parsed && (parsed.kind === "gate" || parsed.kind === "approval" || parsed.kind === "note-gate") && request.action === "gate.withdraw") {
    const gate = await heldGate(request.projectRoot, parsed.reference).catch(() => null);
    const result = await applyActionNow(request);
    const gates = /* @__PURE__ */ new Set([parsed.reference, ...gate ? [gate.target] : []]);
    for (const location of gate?.documents ?? []) await sendWithdrawnHeld(request.projectRoot, location, gates, request.env ?? process.env);
    return result;
  }
  if (parsed && (parsed.kind === "gate" || parsed.kind === "approval" || parsed.kind === "note-gate") && (request.action === "gate.answer" || request.action === "gate.continue")) {
    return serializeContinuation(request.projectRoot, gateKey(parsed), () => applyActionNow(request));
  }
  if (parsed?.kind === "note-delivery") return serializeContinuation(request.projectRoot, deliveryKey({ scope: parsed.scope, below: parsed.location, note: parsed.note, reply: parsed.reply, session: parsed.session }), () => applyActionNow(request));
  return applyActionNow(request);
}
async function applyActionNow({ projectRoot, target, action, input, revision, confirmed, via = "review-app", indexer = prismIndexer, env = process.env, checkouts = null }) {
  const parsed = parseTarget(target);
  if (!parsed) throw unknownTarget(target);
  const refusal = await storeFormatRefusal(projectRoot, parsed);
  if (refusal !== null) throw fail("store_format_newer", refusal);
  const definition = definitionsFor(parsed.kind).find((item) => item.id === action);
  const readOptions = runOptionsReader(projectRoot, env);
  const read = await readTarget(projectRoot, parsed, indexer, void 0, env, checkouts, readOptions);
  if (!definition) throw fail("unknown_action", `The target ${target} has no action ${JSON.stringify(String(action ?? ""))}.`);
  const request = { revision, input, confirmed };
  const entryOf = async (checked, context) => ({
    id: randomBytes(16).toString("hex"),
    action: definition.id,
    target: checked.current.target,
    before: checked.current.value,
    after: checked.after,
    at: (/* @__PURE__ */ new Date()).toISOString(),
    by: await authorOf(projectRoot, { store: parsed.kind === "artifact" || parsed.kind === "note" || parsed.kind === "note-gate" }),
    via: typeof via === "string" && via ? via : "review-app"
  });
  if (definition.settings) return applySettingsAction({ projectRoot, parsed, definition, read, request, entryOf, env });
  if (definition.launch) return applyLaunchAction({ projectRoot, definition, context: read, request, entryOf, env, target, indexer, checkouts });
  if (parsed.kind === "note-delivery") {
    const checked = await check(definition, read, request);
    const goal2 = replyGoal(read.entry, checked.values.goesTo ?? null);
    const key = deliveryKey({ scope: parsed.scope, below: parsed.location, note: parsed.note, reply: parsed.reply, session: parsed.session });
    const claim2 = goal2.mode === "target" && goal2.option.machine?.thisMachine ? await claimDelivery(projectRoot, key, read, goal2.option, env) : null;
    let deliveries2;
    try {
      deliveries2 = await continueSent({
        projectRoot,
        location: read.artifact.location,
        path: read.artifact.path,
        sent: [{ note: parsed.note, reply: parsed.reply, session: parsed.session }],
        goals: /* @__PURE__ */ new Map([[parsed.session, goal2]]),
        by: await thisParty(env),
        startNewSession: () => startReplySession(projectRoot, read.entry, env),
        env
      });
    } catch (error) {
      if (claim2) await restoreContinuation(projectRoot, key, claim2.record, claim2.previous).catch(() => {
      });
      throw error;
    }
    if (claim2) await finishDelivery(projectRoot, key, claim2.record, goal2, deliveries2[0]);
    const actions2 = await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
    return { applied: null, actions: actions2, artifact: { path: read.artifact.path, scope: read.artifact.scope }, deliveries: deliveries2 };
  }
  let applied = null;
  let claim = null;
  let goal = null;
  let stored = null;
  let deliveries = null;
  if (definition.id === "gate.address") {
    const checked = await check(definition, read, request);
    let addressedTo;
    try {
      addressedTo = parseAddressedTo(checked.values.to);
    } catch (caught) {
      throw fail("invalid_input", caught.message);
    }
    if (addressedTo === null) throw fail("invalid_input", "Choose who this question is addressed to.");
    await setGateAddressedTo(projectRoot, gateKey(parsed), addressedTo);
    return { applied: await entryOf(checked, read), actions: [], addressedTo };
  }
  if (parsed.kind === "approval") {
    if (read.ambiguous) throw fail("approval_ambiguous", read.ambiguous, { reason: read.ambiguous });
    const checked = await check(definition, read, request);
    applied = await entryOf(checked, read);
    const gate = read.gateRecord;
    if (definition.id === "gate.withdraw") {
      await withdrawArtifactApproval(projectRoot, { path: gate.artifact.path, scope: gate.artifact.scope, id: gate.id, by: applied.by.name ? { name: applied.by.name, host: os.hostname() } : null, entry: applied }).catch((error) => {
        if (error?.code === "unknown_gate" || error?.code === "gate_answered") throw unknownTarget(target);
        if (error?.code === "approval_ambiguous") throw fail("approval_ambiguous", error.message, { reason: error.message });
        throw storeRefused(error) ? storeRefusal(error) : error;
      });
      return { applied, actions: [], artifact: { path: gate.artifact.path, scope: gate.artifact.scope } };
    }
    if (!applied.by.name) throw fail("author_unknown", "Git names no user.name for this checkout, so the answer cannot record who approved; set one with git config user.name and answer again.");
    goal = definition.id === "gate.answer" ? claimedGoal(read, read.targeting ?? null, checked.values.goesTo ?? null, await hereOf(read, env)) : null;
    if (continuesHere(read)) claim = await claimContinuation(projectRoot, { gate: parsed.gate }, applied.id, env, { target: goalTarget(goal) });
    await answerArtifactApproval(projectRoot, { path: gate.artifact.path, scope: gate.artifact.scope, id: gate.id, choice: checked.after.choice, note: checked.after.note, by: { name: applied.by.name, host: os.hostname() }, entry: applied }).catch((error) => {
      if (error?.code === "unknown_gate" || error?.code === "gate_answered") throw unknownTarget(target);
      if (error?.code === "artifact_changed") throw fail("artifact_changed", APPROVAL_CHANGED);
      if (error?.code === "invalid_answer") throw fail("invalid_input", error.message, { field: null });
      if (error?.code === "approval_ambiguous") throw fail("approval_ambiguous", error.message, { reason: error.message });
      if (error?.code === "artifact_nonconforming") throw fail("artifact_nonconforming", error.message, { reason: error.message, artifacts: error.artifacts });
      throw storeRefused(error) ? storeRefusal(error) : error;
    }).catch(async (error) => {
      if (claim) await restoreContinuation(projectRoot, { gate: parsed.gate }, claim.record, claim.previous).catch(() => {
      });
      throw error;
    });
  } else if (parsed.kind === "note-gate") {
    const checked = await check(definition, read, request);
    applied = await entryOf(checked, read);
    const withdrawn = definition.id === "gate.withdraw";
    if (!applied.by.name) throw fail("author_unknown", `Git names no user.name for this checkout, so the ${withdrawn ? "withdrawal" : "answer"} cannot record who gave it; set one with git config user.name and try again.`);
    const key = gateKey(read);
    goal = withdrawn ? null : claimedGoal(read, read.targeting ?? null, checked.values.goesTo ?? null, await hereOf(read, env));
    if (!withdrawn && continuesHere(read)) claim = await claimContinuation(projectRoot, key, applied.id, env, { target: goalTarget(goal) });
    const recorded = await answerStoreQuestion(projectRoot, {
      label: parsed.scope,
      below: parsed.location,
      id: parsed.gate,
      choice: withdrawn ? null : checked.after.choice,
      note: withdrawn ? null : checked.after.note,
      withdrawn,
      by: { name: applied.by.name, host: personHost() },
      revision: read.revision
    }).catch((error) => {
      if (error?.code === "unknown_gate" || error?.code === "gate_answered") throw unknownTarget(target);
      if (error?.code === "note_changed") throw fail("stale_revision", "The question changed since the page read it.");
      if (error?.code === "invalid_answer") throw fail("invalid_input", error.message, { field: null });
      if (error?.code === "note_limit") throw fail(error.code, error.message, { reason: error.message });
      throw storeRefused(error) ? storeRefusal(error) : error;
    }).catch(async (error) => {
      if (claim) await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {
      });
      throw error;
    });
    const { initiative: _initiative, artifact: _artifact, ...entry } = recorded.applied;
    applied = entry;
    const continued2 = claim ? await continueAnswer({ projectRoot, parsed, read, claimed: { ...claim.record, answer: entry.id ?? claim.record.answer }, goal, env, indexer, checkouts, readOptions, by: entry.by ?? applied.by, via: entry.via ?? via }) : null;
    const actions2 = withdrawn ? [] : await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
    return { applied, actions: actions2, artifact: { path: read.gateRecord.artifact.path, scope: read.gateRecord.artifact.scope }, note: recorded.note, ...withdrawn ? {} : { launch: continued2?.launch ?? null, continuation: continued2?.continuation ?? null } };
  } else if (parsed.kind === "artifact" || parsed.kind === "note") {
    const takesGoesTo = definition.id === "note.reply" || definition.id === "note.write";
    const { goesTo: goesToRaw, ...fieldInput } = takesGoesTo && isRecord(input) ? input : { goesTo: void 0, ...isRecord(input) ? input : {} };
    const checked = await check(definition, read, takesGoesTo && isRecord(input) ? { ...request, input: fieldInput } : request);
    applied = await entryOf(checked, read);
    if (!applied.by.name) throw fail("author_unknown", "Git names no user.name for this checkout, so the note cannot record who wrote it; set one with git config user.name and write again.");
    const { artifact } = read;
    const author = { type: "person", name: applied.by.name, host: personHost() };
    const entries = /* @__PURE__ */ new Map();
    const goals = /* @__PURE__ */ new Map();
    const chosen = takesGoesTo ? goesToInput(goesToRaw) : {};
    const reached = reachedSessions(definition, read, checked.after);
    for (const holder of Object.keys(chosen)) if (!reached.some((item) => item.holder === holder)) throw notOfferedReply(holder, "The note does not reach that session.");
    for (const { holder, workItem } of reached) {
      const entry2 = await sessionTargetsOf(projectRoot, holder, { workItem, env, readOptions, document: { location: artifact.location, path: artifact.path ?? null } });
      entries.set(holder, entry2);
      goals.set(holder, replyGoal(entry2, chosen[holder] ?? null));
    }
    const by = goals.size ? await thisParty(env) : null;
    const written = await applyPersonNote(projectRoot, {
      location: artifact.location,
      label: artifact.scope.label,
      version: parsed.kind === "artifact" ? checked.after.version : null,
      revision: parsed.kind === "note" ? artifact.revision : null,
      operation: definition.operation(checked.after, read),
      author,
      itemExists: roadmapHolds(projectRoot),
      routes: by ? goalRoutes(goals, by) : /* @__PURE__ */ new Map()
    }).catch((error) => {
      if (error?.code === "artifact_not_found" || error?.code === "note_unknown") throw unknownTarget(target);
      if (error?.code === "version_conflict" || error?.code === "note_changed") throw fail("stale_revision", parsed.kind === "artifact" ? "The file changed since the page read it." : "The note changed since the page read it.");
      if (NOTE_INPUT_REFUSALS.has(error?.code)) throw fail(error.code, error.message, { field: null });
      if (NOTE_CONFLICTS.has(error?.code)) throw fail(error.code, error.message, { reason: error.message });
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    stored = written.results[0];
    if (by && written.deliveries?.sent.length) {
      deliveries = await continueSent({
        projectRoot,
        location: written.deliveries.location,
        path: written.deliveries.path,
        sent: written.deliveries.sent,
        goals,
        by,
        routed: false,
        startNewSession: (session) => startReplySession(projectRoot, entries.get(session), env),
        env
      });
      await recordContinued(projectRoot, artifact.scope, written.deliveries.location, deliveries, goals, env);
    }
    const { initiative: _initiative, artifact: _artifact, ...entry } = written.applied;
    applied = entry;
  } else if (parsed.kind === "migration-run") {
    const reason = definition.unavailable(read);
    if (reason) throw fail(definition.unavailableCode(read), reason, { reason });
    const answering = definition.id === "migration-run.answer" || definition.id === "migration-run.accept";
    const closed = answering ? closedRefusal(definition, read, input) : null;
    if (closed) throw fail("answer_closed", closed.reason, closed);
    const checked = await check(definition, read, request);
    applied = await entryOf(checked, read);
    if (!applied.by.name) throw fail("author_unknown", "Git names no user.name for this checkout, so the answer cannot record who gave it; set one with git config user.name and answer again.");
    const runRefusal = (error) => {
      if (["run_not_asking", "answer_closed", "run_not_failed", "migration_run_conforming", "migration_run_closed"].includes(error?.code)) throw fail(error.code, error.message, { reason: error.message });
      if (error?.code === "stale_revision") throw fail("stale_revision", "The run's answers changed since the page read them.");
      if (error?.code === "invalid_input") throw fail("invalid_input", error.message, { field: error.point ?? null });
      if (error?.code === "migration_run_unknown") throw unknownTarget(target);
      throw typeof error?.code === "string" && error.name === "FormatMigrationError" ? storeRefusal(error) : error;
    };
    if (answering) {
      const by = { name: applied.by.name, email: applied.by.email, checkout: applied.by.checkout };
      const accepted = definition.id === "migration-run.accept";
      const answers = Object.fromEntries(Object.entries(checked.after).map(([id, answer]) => [id, { ...answer, by, at: applied.at, accepted }]));
      const { continued: continued2 } = await answerMigrationRun(projectRoot, parsed.run, answers, { revision: checked.current.revision }).catch(runRefusal);
      if (continued2) {
        await continueMigrationRun(projectRoot, parsed.run, { env }).catch(async (error) => {
          if (error?.code === "migration_run_closed") return;
          await failContinuation(projectRoot, parsed.run, error?.message || String(error)).catch(() => {
          });
        });
      }
    } else {
      await rerunMigration(projectRoot, parsed.run, { name: applied.by.name, email: applied.by.email }, { env }).catch(runRefusal);
      await settledRunLaunches(await realpath(projectRoot));
    }
  } else if (parsed.kind === "machine") {
    const checked = await check(definition, read, request);
    if (checked) {
      applied = await entryOf(checked, read);
      const { host, provider, run } = checked.after;
      await writePrismRunsChoice({ choice: { host, provider, ...run }, by: applied.by.name ?? applied.by.checkout, revision: read.prismRuns.revision, env }).catch(async (error) => {
        if (error instanceof PrismRunsError && error.code === "not_a_file") throw fail("invalid_input", error.message, { field: null });
        if (error instanceof PrismRunsError && error.code === "stale_revision") {
          const current = view(definition, await readTarget(projectRoot, parsed, indexer, void 0, env, checkouts, readOptions));
          throw fail("stale_revision", "The choice changed since the page read it.", { current });
        }
        throw error;
      });
    }
  } else if (parsed.kind === "index") {
    const checked = await check(definition, read, request);
    if (checked) {
      applied = await entryOf(checked, read);
      await indexer.rebuild(read.component.root, read.component);
      await appendIndexHistory(read.component.root, applied);
    }
  } else {
    const record = async (guard) => (await recordPersonAction({ projectRoot, initiative: parsed.initiative, prepare: async (coordination) => {
      const context = await readTarget(projectRoot, parsed, indexer, coordination, env, checkouts, readOptions);
      if (definition.id === "gate.answer") context.targeting = read.targeting ?? null;
      const checked = await check(definition, context, request);
      if (!checked) return null;
      if (guard) await guard(checked.after, coordination);
      if (definition.id === "gate.answer") goal = claimedGoal(context, read.targeting ?? null, checked.values.goesTo ?? null, await hereOf(context, env));
      const entry = await entryOf(checked, context);
      if (definition.id === "gate.answer" && continuesHere(context)) {
        const claimed = await claimContinuation(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, entry.id, env, { target: goalTarget(goal) });
        claim = { record: claimed.record, previous: claim ? claim.previous : claimed.previous };
      }
      return { entry, ...definition.change(context, checked.after) };
    }, env })).entry;
    try {
      applied = parsed.kind === "gate" && definition.id === "gate.answer" ? await recordWorkItemAnswer({ projectRoot, item: parsed.initiative, gate: parsed.gate, write: record }) : await record();
    } catch (error) {
      if (claim) await restoreContinuation(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, claim.record, claim.previous).catch(() => {
      });
      throw error;
    }
    if (claim && !applied) {
      await restoreContinuation(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, claim.record, claim.previous).catch(() => {
      });
      claim = null;
    }
    if (definition.id === "initiative.autonomy" && applied) await appendAutonomyEntry(projectRoot, parsed.initiative, reviewAppAutonomyEntry(applied, machineLabel()), { strict: false });
  }
  const continued = claim && applied ? await continueAnswer({ projectRoot, parsed, read, claimed: claim.record, goal, env, indexer, checkouts, readOptions, by: applied.by, via: applied.via }) : null;
  if (parsed.kind === "approval") {
    return { applied, actions: [], artifact: { path: read.gateRecord.artifact.path, scope: read.gateRecord.artifact.scope }, ...definition.id === "gate.answer" ? { launch: continued?.launch ?? null, continuation: continued?.continuation ?? null } : {} };
  }
  if (parsed.kind === "artifact" || parsed.kind === "note") {
    const actions2 = parsed.kind === "artifact" ? [view(definition, read)] : await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
    return { applied, actions: actions2, artifact: { path: read.artifact.path, ...read.artifact.path === null ? { location: read.artifact.location } : {}, scope: read.artifact.scope }, note: stored.note, ...deliveries ? { deliveries } : {} };
  }
  if (definition.id === "gate.withdraw") return { applied, actions: [] };
  const actions = (await listActions({ projectRoot, target, indexer, env, checkouts })).actions;
  if (parsed.kind === "gate") {
    const asked = applied ? await answerLaunchGate({ projectRoot, initiative: parsed.initiative, gate: parsed.gate, entry: applied.id, env }).catch(() => null) : null;
    return { applied, actions, launch: asked ?? continued?.launch ?? null, ...definition.id === "gate.answer" ? { continuation: continued?.continuation ?? null } : {} };
  }
  return { applied, actions };
}
function continueHistory({ projectRoot, reference, initiative, by, via }) {
  return async (outcome) => {
    if (initiative === null || !["delivered", "started", "failed"].includes(outcome.state)) return;
    const entry = { id: randomBytes(16).toString("hex"), action: "gate.continue", target: reference, before: null, after: { continuation: outcome.kind, state: outcome.state, launch: outcome.launch?.id ?? null }, at: (/* @__PURE__ */ new Date()).toISOString(), by, via };
    await recordPersonAction({ projectRoot, initiative, prepare: async () => ({ entry }) }).catch(() => {
    });
  };
}
async function continueTargeted({ projectRoot, reference, env = process.env }) {
  const parsed = parseTarget(reference);
  if (!parsed || parsed.kind !== "gate" && parsed.kind !== "approval" && parsed.kind !== "note-gate") return null;
  const key = gateKey(parsed);
  return serializeContinuation(projectRoot, key, async () => {
    const context = await readTarget(projectRoot, parsed, prismIndexer, void 0, env).catch(() => null);
    if (!context?.gateRecord?.answer || !context.machine || !context.continuation) return null;
    if (answerTaken(context)) return null;
    const record = context.continuationRecord ?? null;
    if (!record?.target || effectiveState(record) !== "pending" || record.target.machine.id !== context.machine.id || !continuesHere(context)) return null;
    const kind = record.target.kind;
    const c = context.continuation;
    const reason = kind === "wake" ? wakeReason(context, c) : kind === "resume" ? resumeReason(context, c) : newSessionReason(c);
    const sentHere = partyIsHere(record.sentBy, { machineId: context.machine.id, account: await thisClaudeAccount(env).catch(() => null) });
    if (!sentHere && reason === null) return null;
    if (!await remoteLastReached(projectRoot)) return null;
    const claim = await claimContinuation(projectRoot, key, record.answer, env, { target: record.target, answeredBy: record.answeredBy, sentBy: record.sentBy, expected: record });
    if (!claim || await confirmContinuationClaim(projectRoot, key, claim) !== "won") return null;
    if (await takenSince(projectRoot, parsed, env)) {
      await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {
      });
      return null;
    }
    const goal = { mode: "target", option: { kind, machine: { id: record.target.machine.id, host: record.target.machine.host, thisMachine: true } }, ...sentHere ? {} : { failure: reason } };
    const history = continueHistory({ projectRoot, reference: context.reference, initiative: c.initiative ?? null, by: await authorOf(projectRoot), via: "review-app" });
    return (await continueClaimed({ projectRoot, context, env, claimed: claim.record, goal, record: history })).continuation;
  });
}
async function takenSince(projectRoot, parsed, env) {
  const again = await readTarget(projectRoot, parsed, prismIndexer, void 0, env).catch(() => null);
  return again ? answerTaken(again) : false;
}
async function continueAnswer({ projectRoot, parsed, read, claimed, goal, env, indexer, checkouts, readOptions, by, via, readAgain = readTarget }) {
  let context;
  let unread = null;
  if (!goalRunsHere(goal)) {
    context = { kind: parsed.kind, reference: parsed.reference, initiative: parsed.kind === "gate" ? parsed.initiative : void 0, gate: parsed.gate, continuation: read.continuation ?? null };
  } else if (parsed.kind === "approval" || parsed.kind === "note-gate") {
    context = { ...read, gateRecord: { ...read.gateRecord, answer: read.gateRecord.answer ?? { entry: claimed.answer } } };
  } else {
    context = await readAgain(projectRoot, parsed, indexer, void 0, env, checkouts, readOptions).catch((error) => {
      unread = error;
      return null;
    });
  }
  const initiative = context ? context.continuation?.initiative ?? null : parsed.initiative;
  const record = continueHistory({ projectRoot, reference: parsed.reference, initiative, by, via });
  if (!context) return finishUnread({ projectRoot, key: gateKey(parsed), claimed, error: unread, record });
  return continueClaimed({ projectRoot, context, env, claimed, goal: settledGoal(context, goal), record });
}
async function finishUnread({ projectRoot, key, claimed, error, record }) {
  const detail = withoutCredentials(String(error?.message ?? error ?? "")).trim();
  const reason = `Prism could not read the question again after the answer${detail ? `: ${detail}` : "."}`.slice(0, 300);
  const outcome = { kind: null, state: "failed", reason, launch: null };
  const at = (/* @__PURE__ */ new Date()).toISOString();
  await Promise.all([finishContinuation(projectRoot, key, claimed, { state: "failed", kind: null, reason, at }).catch(() => {
  }), record(outcome)]);
  return { continuation: { kind: null, state: "failed", reason, at, machine: claimed.machine.host, launch: null }, launch: null, wake: null };
}
const launchRefusal = (error) => error instanceof LaunchError ? fail(error.code, error.message) : error;
function wakeHistoryWarning(error) {
  return withoutCredentials(`The wake was sent, but Prism could not record it in the initiative's history: ${String(error?.message ?? error)}`);
}
async function applyLaunchAction({ projectRoot, definition, context, request, entryOf, env, target, indexer, checkouts = null }) {
  const checked = await check(definition, context, request);
  let outcome;
  try {
    outcome = await definition.launch({ projectRoot, context, env, values: checked?.after ?? null, input: checked?.values ?? null });
  } catch (error) {
    throw launchRefusal(error);
  }
  const entry = await entryOf({ ...checked, after: outcome.after }, context);
  const wake = { ...outcome.wake === void 0 ? {} : { wake: outcome.wake }, ...outcome.continuation === void 0 ? {} : { continuation: outcome.continuation } };
  if (outcome.record === false) return { applied: entry, actions: (await listActions({ projectRoot, target, indexer, env, checkouts })).actions, launch: outcome.launch, ...wake };
  try {
    await recordPersonAction({ projectRoot, initiative: outcome.initiative, prepare: async () => ({ entry }), env });
  } catch (error) {
    if (outcome.wake !== void 0 || outcome.continuation !== void 0 && !outcome.started) {
      const actions = await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
      return { applied: null, actions, launch: outcome.launch, ...wake, warnings: [wakeHistoryWarning(error)] };
    }
    if (outcome.started) await stopLaunch({ id: outcome.started, env }).catch(() => {
    });
    throw error;
  }
  return { applied: entry, actions: (await listActions({ projectRoot, target, indexer, env, checkouts })).actions, launch: outcome.launch, ...wake };
}
export {
  ActionError,
  actionEffect,
  applyAction,
  claimedGoal,
  componentIndexingStatus,
  continueAnswer,
  continueTargeted,
  goalRunsHere,
  listActionTargets,
  listActions,
  noteTargets,
  parseTarget,
  prismIndexer,
  wakeHistoryWarning
};
