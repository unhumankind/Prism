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
import { continueSent, heldDeliveries, heldHere, NO_RECORD, rememberHeldHere, sessionAskerKey, storedSessionWorkItem, TEAMMATE_REPLY, type ReplyGoal } from "./note-deliveries.mjs";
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
import { claudeAccountId, signedInClaudeAccount, thisClaudeAccount } from "../session/claude-account.mjs";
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

// The review app's actions: one registry of definitions that lists and applies every change a person makes to Prism records from a page.
// The module needs no HTTP, so any transport serves the same registry, and a new action joins by adding a definition below.

const GATE_ID = /^gate-[0-9a-f]{8,32}$/;
const APPROVAL_ID = /^approval-[0-9a-f]{8,32}$/;
const QUESTION_GATE_ID = /^gate-[0-9a-f]{16}$/;
const NOTE_LIMIT = 4000;
// A scope label is workspace, a repository name, or <repository>/<component>, and neither a label nor an artifact path holds a ":".
const SCOPE_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/;
const LINE_LIMIT = 16;

export class ActionError extends Error {
  declare code: any;
  constructor(code: any, message: any, details: any = {}) {
    super(message);
    this.name = "ActionError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: any, message: any, details?: any) => new ActionError(code, message, details);
const order = (left: any, right: any) => (left < right ? -1 : left > right ? 1 : 0);
const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const option = (value: any, label: string, consequence: string | null = null) => ({ value, label, consequence });

function field(name: string, kind: any, label: string, extra: any = {}) {
  return { name, kind, label, options: null, required: false, requiredWhen: null, maxLength: null, multiline: null, ...extra };
}

const choice = (name: string, label: string, options: any, extra: any = {}) => field(name, "choice", label, { options, ...extra });
// A field that chooses several of its options, whose value is the list of the chosen values in option order.
const choices = (name: string, label: string, options: any, extra: any = {}) => field(name, "choices", label, { options, ...extra });
const toggle = (name: string, label: string, off: any, on: any) => field(name, "toggle", label, { options: [option("off", "Off", off), option("on", "On", on)], required: true });
const text = (name: string, label: string, maxLength: any, extra: any = {}) => field(name, "text", label, { maxLength, multiline: false, ...extra });

// ---- Targets ----

// A reply's id, and a session's holder id as a note's author or a mention names it.
const REPLY_ID = /^r-[0-9a-f]{16}$/;
const HOLDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

// The choices that belong to this computer rather than to a project's records.
const MACHINE_TARGETS = ["machine:prism-runs"];

/** A target reference read into its parts, or null when it is malformed. */
export function parseTarget(reference: any): any {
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
  // A note is named by its artifact's scope label, the artifact's location below that scope's folder, and its id, none of which holds a "#".
  match = /^note:([^:]+):([^:#]+)#([^#]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1]) && NOTE_ID.test(match[3])) return { kind: "note", reference, scope: match[1], location: match[2], note: match[3] };
  // A question gate kept with an artifact's notes is named as its note is, by the artifact's scope label and location below that scope's folder, and by its gate id.
  match = /^note-gate:([^:]+):([^:#]+)#([^#]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1]) && QUESTION_GATE_ID.test(match[3])) return { kind: "note-gate", reference, scope: match[1], location: match[2], gate: match[3] };
  // A note's or reply's delivery to an agent session is named by its note, the reply or none for the note itself, and the session's holder id.
  match = /^note-delivery:([^:]+):([^:#]+)#([^#/@]+)(?:\/([^#/@]+))?@([^@]+)$/.exec(reference);
  if (match && SCOPE_LABEL.test(match[1]) && NOTE_ID.test(match[3]) && (match[4] === undefined || REPLY_ID.test(match[4])) && HOLDER_ID.test(match[5])) {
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
  // A machine target is a choice that belongs to this computer, kept in the review app folder rather than in any record.
  if (MACHINE_TARGETS.includes(reference)) return { kind: "machine", reference, machine: reference.slice("machine:".length) };
  // A settings target names the workspace's project-wide settings, or the whole workspace that its settings window saves, never a checkout.
  if (reference === "settings:project") return { kind: "settings-project", reference };
  if (reference === "settings:workspace") return { kind: "settings-workspace", reference };
  return null;
}

const unknownTarget = (reference: any) => fail("unknown_target", `No action target ${JSON.stringify(String(reference ?? ""))} exists on this page.`);

// A checkout's components as index targets: the root component first and the declared ones in declaration order, each with the checkout that indexes it.
async function checkoutComponents(root: string) {
  const config = await readWorkflowConfig(root);
  const listed = listComponents(config);
  const repository = listed.repository ?? "root";
  if (listed.problem || listed.declared.length === 0) return [{ identity: `${repository}/${repository}`, folder: "", root }];
  return listed.declared.map((component) => ({ identity: component.component, folder: component.folder, root }));
}

// The index targets of a page: the checkout's own components, or, for a workspace's page, given checkouts, the components of every checkout of the workspace on this machine,
// by repository name and each repository's root component first, so a repository without a checkout here offers no index rebuild.
async function indexComponents(projectRoot: string, checkouts: any = null) {
  if (checkouts === null) return checkoutComponents(projectRoot);
  const byRepository = new Map();
  for (const root of checkouts) {
    const components = await checkoutComponents(root).catch(() => []);
    const repository = components[0]?.identity.split("/")[0];
    if (repository && !byRepository.has(repository)) byRepository.set(repository, components);
  }
  return [...byRepository].sort(([left], [right]) => order(left, right)).flatMap(([, components]) => components);
}

/**
 * The targets of a kind on a page: { targets }, which only the index kind lists.
 * checkouts, for a workspace's page, lists the roots of the workspace's checkouts on this machine, whose components are its index targets.
 */
export async function listActionTargets({ projectRoot, kind, checkouts = null }: { projectRoot: string; kind: any; checkouts?: any }) {
  if (kind !== "index") throw fail("unknown_target", "Only index targets are listed.");
  return { targets: (await indexComponents(projectRoot, checkouts)).map((component) => `index:${component.identity}`) };
}

/**
 * Reads that a caller who lists actions again and again may answer from its own cache of the project's records: { roadmap, pendingApprovalGates, answeredApprovalGates },
 * each taking the project root and answering as the function of the same name does; a listing without them, and every applied action, reads the records afresh.
 */
const listingReads = new AsyncLocalStorage<any>();
const readsOf = () => listingReads.getStore() ?? {};

async function initiativeExists(projectRoot: string, initiative: string, record: any) {
  if (record) return true;
  const roadmap = await (readsOf().roadmap ?? readRoadmap)(projectRoot).catch(() => null);
  return Boolean(roadmap?.loaded?.record?.initiatives?.some((item: any) => item.id === initiative));
}

// A store that cannot be used refuses an approval target with its own code and message, as an artifact read is refused, and the review app answers it as unavailable.
const storeRefusal = (error: any) => fail(error.code, error.message, { unavailable: true });
const storeRefused = (error: any) => error?.name === "ArtifactError" && typeof error.code === "string";

// The pending approval gates of the requirements and ADRs that the checkout sees whose id is the given one; a project without a store has none.
// More than one names no single gate: a copied status record or a move between scopes that stopped halfway leaves such a copy.
async function pendingApprovals(projectRoot: string, id: string) {
  const config = await readWorkflowConfig(projectRoot);
  if ((config.workspace?.store ?? null) === null) return [];
  const gates = await (readsOf().pendingApprovalGates ?? pendingApprovalGates)(projectRoot).catch((error: any) => {
    if (error?.code === "store_not_configured") return [];
    throw storeRefused(error) ? storeRefusal(error) : error;
  });
  return gates.filter((gate: any) => gate.id === id);
}

// The store artifact that an artifact target names, as { path, scope, kind, version }, or null; a project without a store holds none.
async function seenArtifact(projectRoot: string, parsed: any) {
  return storeArtifactTarget(projectRoot, parsed.scope, parsed.path).catch((error) => {
    throw storeRefused(error) ? storeRefusal(error) : error;
  });
}

// The continuation key of a note's or reply's delivery to a session, built from the parts of its note-delivery target: the scope label, the artifact's location below that scope's folder,
// the note, the reply or none, and the session's holder id; a Continue press and a reply sent straight to a target both key their continuation record by it, so they read one record in every scope.
function deliveryKey({ scope, below, note, reply, session }: { scope: string; below: string; note: string; reply: string | null; session: string }) {
  return deliveryContinuationKey(`note-delivery:${scope}:${below}#${note}${reply === null ? "" : `/${reply}`}@${session}`);
}

// An artifact's location below its scope's folder, from its location below artifacts/, as a note-delivery target names it.
function belowScopeFolder(scope: any, location: string) {
  const folder = scopeFolder(scope);
  return folder === "" ? location : location.slice(folder.length + 1);
}

// Reads what a target's actions need: the initiative's coordination state and record, the index component, the approval gate, the store artifact, or the launched session, and refuses a target that does not exist.
// readOptions, when given, is the run options reader of the apply that reads the target again, so its reads are not repeated.
async function readTarget(projectRoot: string, parsed: any, indexer: any, state = undefined, env = process.env, checkouts = null, readOptions: any = null) {
  if (SETTINGS_KINDS.includes(parsed.kind)) return readSettingsTarget(projectRoot, parsed, env);
  if (parsed.kind === "migration-run") {
    // A format migration run lives in its own record, in the record store when one is configured.
    const root = await realpath(projectRoot);
    const record = await readRun(root, parsed.run).catch((error) => {
      throw typeof error?.code === "string" ? storeRefusal(error) : error;
    });
    if (!record) throw unknownTarget(parsed.reference);
    const followed = RERUNNABLE.has(record.status) ? followedRun(await allRuns(root).catch(() => []), record) : false;
    return { ...parsed, runRecord: record, followed };
  }
  if (parsed.kind === "artifact") {
    const artifact = await seenArtifact(projectRoot, parsed);
    if (!artifact) throw unknownTarget(parsed.reference);
    return { ...parsed, artifact };
  }
  if (parsed.kind === "note") {
    // A note lives beside its artifact in the store; the person who lists its actions is who the applying checkout's Git names, on this host.
    const found = await storeNoteTarget(projectRoot, parsed.scope, parsed.location, parsed.note).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    if (!found) throw unknownTarget(parsed.reference);
    const person = { name: (await authorOf(projectRoot, { store: true })).name, host: personHost() };
    return { ...parsed, artifact: found, noteRecord: found.note, person };
  }
  if (parsed.kind === "note-delivery") {
    // A delivery is a target while the note's folder records it for a person's note or reply, and lists where it can go now.
    const found = await storeNoteTarget(projectRoot, parsed.scope, parsed.location, parsed.note).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    const written = !found ? null : parsed.reply === null ? found.note : found.note.replies.find((reply: any) => reply.id === parsed.reply) ?? null;
    const delivery = written?.author?.type === "person" ? written.deliveries.find((entry: any) => entry.session === parsed.session) ?? null : null;
    if (!found || !delivery) throw unknownTarget(parsed.reference);
    const workItem = found.note.author?.type === "agent" && found.note.author.session === parsed.session ? found.note.author.workItem ?? null : null;
    const entry = await sessionTargetsOf(projectRoot, parsed.session, { workItem, env, readOptions });
    // The delivery's continuation record says whether a press here or on another computer already continued it.
    const continuationRecord = await readContinuation(projectRoot, deliveryKey({ scope: parsed.scope, below: parsed.location, note: parsed.note, reply: parsed.reply, session: parsed.session }));
    const launchEnded = await startedLaunchEnded(continuationRecord, delivery, env);
    // A delivery held for a gate's answer lists Send now, whose targets leave the gate out.
    const held = delivery.state === "pending" && delivery.goesTo?.kind === "with-answer";
    return { ...parsed, artifact: found, noteRecord: found.note, delivery, entry, workItem, continuationRecord, launchEnded, held };
  }
  if (parsed.kind === "note-gate") {
    // A question gate lives with its artifact's notes in the store: a pending one is a target, and an answered one whose asker Prism recorded, or whose answer Prism continued,
    // stays one while Attention lists it, so the person can continue the work from it; a withdrawn one is none.
    const found = await storeQuestionTarget(projectRoot, parsed.scope, parsed.location, parsed.gate).catch((error) => {
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    const asker = await askerOf(projectRoot, { gate: parsed.gate, target: parsed.reference }, env);
    const answeredRecently = found?.gate.status === "answered" && Date.now() - (Date.parse(found.gate.answer.answeredAt) || 0) <= ANSWERED_APPROVAL_KEPT_MS;
    const listed = answeredRecently && (asker.known || (await readContinuation(projectRoot, { gate: parsed.gate, target: parsed.reference })) !== null);
    if (!found || !(found.gate.status === "pending" || listed)) throw unknownTarget(parsed.reference);
    const gateRecord = { ...found.gate, artifact: { path: found.path, scope: found.scope } };
    const context: any = { ...parsed, gateRecord, question: found, revision: found.revision, asker };
    await withContinuationRecord(projectRoot, context, env);
    if (state === undefined) {
      context.continuation = await continuationOf(projectRoot, context, env, readOptions);
      context.targeting = await targetingOf(projectRoot, context, env);
    }
    return context;
  }
  if (parsed.kind === "approval") {
    // An approval gate lives in its artifact's status record in the store, so an answered or replaced one is no target.
    // An answered one whose asker Prism recorded, or whose answer Prism continued, stays a target while Attention lists it, so the person can continue the work from it.
    const pending = await pendingApprovals(projectRoot, parsed.gate);
    const asker = await askerOf(projectRoot, { gate: parsed.gate }, env);
    const listed = pending.length === 0 && (asker.known || (await readContinuation(projectRoot, { gate: parsed.gate })) !== null);
    const gates = pending.length ? pending : listed ? await answeredApprovals(projectRoot, parsed.gate) : [];
    if (!gates.length) throw unknownTarget(parsed.reference);
    const context: any = { ...parsed, gateRecord: gates[0], ambiguous: gates.length > 1 ? ambiguousApprovalMessage(parsed.gate, gates) : null, asker };
    await withContinuationRecord(projectRoot, context, env);
    if (state === undefined) {
      context.continuation = await continuationOf(projectRoot, context, env, readOptions);
      context.targeting = await targetingOf(projectRoot, context, env);
    }
    return context;
  }
  if (parsed.kind === "launch") {
    // A launched session is a target while this machine lists it for the page's checkout.
    const view = (await listLaunches({ projectRoot, env })).launches.find((item) => item.id === parsed.launch);
    if (!view) throw unknownTarget(parsed.reference);
    const status = await launchRunStatus({ id: parsed.launch, env });
    const resumeReason = status === "running" ? "The session is running." : await resumeRefusal({ id: parsed.launch, env });
    // A shipped initiative's state is history, so its sessions cannot resume; they stay stoppable, since orchestrate ships while its host runs.
    const shipped = view.initiative === null ? null : await shippedDecision(projectRoot, view.initiative).catch(() => null);
    // The permission requests that wait in the session's running run on this machine, read from its private launch folder alone.
    const folder = launchFolder(env, parsed.launch);
    const record = await readLaunchRecord(folder);
    const permissions = await launchRequests(folder, record).catch(() => []);
    // A resumed asker keeps its gate in its record, which confirms its resume when it names no initiative.
    const askerResume = record?.askerResume ?? null;
    return { ...parsed, view, initiative: view.initiative, running: status === "running", resumeReason, shipped, permissions, askerResume };
  }
  if (parsed.kind === "agent") {
    // A registry agent of this computer: its install as the review app folder holds it, read without the registry, so a removal reads none.
    const installed = readInstalls(env).find((item) => item.id === parsed.agent) ?? null;
    return { ...parsed, installed, present: existsSync(path.join(agentsFolder(env), parsed.agent)) };
  }
  if (parsed.kind === "machine") {
    // The choice is checked against what this computer's hosts report, read in the page's checkout.
    return { ...parsed, prismRuns: await readPrismRunsChoice(env), hosts: await hostAvailability({ env }), readOptions: readOptions ?? runOptionsReader(projectRoot, env) };
  }
  if (parsed.kind === "index") {
    const component = (await indexComponents(projectRoot, checkouts)).find((item) => item.identity === parsed.identity);
    if (!component) throw unknownTarget(parsed.reference);
    const status = await Promise.resolve(indexer.status(component.root, component)).catch(() => null);
    return { ...parsed, component, indexState: status?.state ?? null };
  }
  // Whether a launched session of the initiative runs is read first, beside the records, so the one-session rule reads the moment the page asked.
  const running = parsed.kind === "initiative" ? initiativeRunning({ projectRoot, initiative: parsed.initiative, env }) : null;
  running?.catch(() => {});
  const coordination = state ?? await readCoordinationState({ projectRoot, initiative: parsed.initiative }).then((read) => ({ exists: read.exists, revision: read.revision, state: read.state, valid: read.valid }));
  const { loaded } = await readInitiativeWithClaims(projectRoot, parsed.initiative).catch(() => ({ loaded: { exists: false, record: null } }));
  const record = loaded.exists ? loaded.record : null;
  // A shipped initiative's state is history, so its decision makes every action on it unavailable.
  const shipped = await shippedDecision(projectRoot, parsed.initiative).catch(() => null);
  const context = { ...parsed, coordination, record, shipped, initiativeTarget: `initiative:${parsed.initiative}` };
  if (parsed.kind === "initiative" && !(await initiativeExists(projectRoot, parsed.initiative, record))) throw unknownTarget(parsed.reference);
  // The host setting names each host this computer lacks, and the models setting checks a change against its host's report.
  if (parsed.kind === "initiative" || parsed.kind === "slice") {
    context.autonomyEntries = await readAutonomyEntries(projectRoot, parsed.initiative);
    context.hosts = await hostAvailability({ env });
    context.readOptions = readOptions ?? runOptionsReader(projectRoot, env);
  }
  if (parsed.kind === "initiative") {
    context.launchRunning = await running;
    // An ACP or plugin-backed host that needs a sign-in, missing plugin, or cannot run Prism's workflow makes the launch unavailable with its report's reason.
    const host = launchHostOf(context);
    if (isAcpHost(host) && context.hosts.find((item: any) => item.host === host)?.available && !(context.coordination.exists && !context.coordination.valid)) {
      context.launchReport = await context.readOptions({ host, purpose: "coordinator" });
    } else if (host === "antigravity" && context.hosts.find((item: any) => item.host === host)?.available && !(context.coordination.exists && !context.coordination.valid)) {
      const { antigravityPluginStatus } = await import("../review/harness-plugins.mjs");
      const plugin = await antigravityPluginStatus(env);
      if (plugin.state !== "ready") context.launchReport = { state: "failed", reason: plugin.reason };
    }
  }
  if (parsed.kind === "slice" && !(record?.slices && Object.hasOwn(record.slices, parsed.slice))) throw unknownTarget(parsed.reference);
  if (parsed.kind === "gate") {
    // A gate that Prism closed as a session took its answer stays a target while Attention lists it under Answered, so its card still says what continued it.
    const gate = (coordination!.state?.pending ?? []).find((item: any) => isRecord(item) && item.id === parsed.gate) ?? takenTarget(coordination!.state, parsed.gate);
    if (!gate) throw unknownTarget(parsed.reference);
    context.gateRecord = gate;
    context.asker = await askerOf(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, env);
    // A gate that a launched session of this machine marked as its own resumes from that session, also without an asker record.
    context.launchedGate = await gateOfLaunch({ projectRoot, initiative: parsed.initiative, gate: parsed.gate, env });
    await withContinuationRecord(projectRoot, context, env);
    // An answer more than 7 days old that no session took lists under Not taken, where the person may withdraw it, unless it waits on the
    // person in Needs you; an answer time that does not parse counts as old, as Attention counts it.
    context.notTaken = Boolean(gate.answer) && gate.reason !== TAKEN_REASON && Date.now() - (Date.parse(gate.answer.answeredAt ?? "") || 0) > ANSWERED_APPROVAL_KEPT_MS && context.asker.taken === null
      && !(await waitsOnPersonHere(context, env));
    // The ways to continue read the initiative's launch and this machine's hosts, which only a listing or a continuation needs, never an answer under the state lock.
    if (state === undefined) {
      context.continuation = await continuationOf(projectRoot, context, env, readOptions);
      context.targeting = await targetingOf(projectRoot, context, env);
    }
  }
  return context;
}

// Whether the gate's answer waits on the person, as Attention lists it in Needs you: its continuation failed, or a teammate answered the
// person's own gate and the answer waits with no target. A teammate's gate whose answer is only recorded for its asker does not.
async function waitsOnPersonHere(context: any, env: NodeJS.ProcessEnv) {
  const here = await hereOf(context, env);
  const view = continuationView(context.continuationRecord ?? null, here);
  if (!view) return false;
  const asker = context.asker ?? {};
  const own = ["waiting", "open"].includes(asker.state) || asker.launched || gateOwner({ known: Boolean(asker.known), machineId: asker.machineId ?? null, account: asker.account ?? null }, here) !== "teammate";
  return waitsOnPerson(view, own);
}

// An initiative's gate that a take closed with an answer at most 7 days old, as Attention lists it under Answered, or null.
function takenTarget(state: any, id: string) {
  const closed = Array.isArray(state?.closed) ? state.closed : [];
  const gate = closed.findLast((item: any) => isRecord(item) && item.id === id);
  if (gate?.reason !== TAKEN_REASON || !isRecord(gate.answer)) return null;
  return Date.now() - (Date.parse(gate.answer.answeredAt ?? "") || 0) <= ANSWERED_APPROVAL_KEPT_MS ? gate : null;
}

// The state of a gate's asker as its card reads it, { state, reason }: waiting while a wait holds it, then open, not-running, or unknown from this machine's kept session.
async function askerOf(projectRoot: string, key: { initiative?: string; gate: string; target?: string }, env: NodeJS.ProcessEnv) {
  const [{ readGateAsker, targetOf }, { askerState, readAskerSessions }] = await Promise.all([import("./gate-askers.mjs"), import("../session/asker-sessions.mjs")]);
  const read = await readGateAsker(projectRoot, key as any);
  const kept: Record<string, any> = await readAskerSessions(env).catch(() => ({}));
  const target = targetOf(key as any);
  const own = read.known && Object.hasOwn(kept, target) ? kept[target] : null;
  const state = await askerState(read, own, env).catch(() => ({ state: "unknown", reason: "Prism cannot tell whether this session is open." }));
  return { ...state, taken: read.taken, known: read.known, harness: read.harness, machine: read.machine, machineId: read.machineId, account: read.account, checkout: read.checkout, cloud: read.cloud, cloudSession: read.cloudSession, cloudAccount: read.cloudAccount, launched: read.launched, kept: own, holder: read.holder };
}

// The gate's shared continuation record and this computer as records name it, which Continue's label and reasons read.
async function withContinuationRecord(projectRoot: string, context: any, env: NodeJS.ProcessEnv) {
  const key = gateKey(context);
  const [record, machine] = await Promise.all([readContinuation(projectRoot, key as any), thisMachine(env).catch(() => null)]);
  context.continuationRecord = record;
  context.machine = machine;
}

// The answered approval gates whose id is the given one; a project without a store has none.
async function answeredApprovals(projectRoot: string, id: string) {
  const config = await readWorkflowConfig(projectRoot);
  if ((config.workspace?.store ?? null) === null) return [];
  const gates = await (readsOf().answeredApprovalGates ?? answeredApprovalGates)(projectRoot).catch((error: any) => {
    if (error?.code === "store_not_configured") return [];
    throw storeRefused(error) ? storeRefusal(error) : error;
  });
  return gates.filter((gate: any) => gate.id === id);
}

// ---- Definitions ----

const settingsOf = (context: any) => (context.coordination.valid ? context.coordination.state?.settings : null) ?? {};

// A setting's fields may follow the target, such as the hosts this computer finds; stored, when given, is the value a change is
// compared with, for a setting that shows a value it has not stored.
function setting({ name, label, fields, effect, confirm = null, value, stored = null, after = (values: any) => values.value, ignores = () => [], setBy = null }: { name: string; label: string; fields: any; effect: any; confirm?: any; value: any; stored?: any; after?: any; ignores?: any; setBy?: any }) {
  return {
    ...(setBy ? { setBy } : {}),
    id: `initiative.${name}`,
    kinds: ["initiative", "slice"],
    label,
    group: "Initiative settings",
    effect,
    target: (context: any) => context.initiativeTarget,
    fields: typeof fields === "function" ? fields : () => fields,
    value,
    ...(stored ? { stored } : {}),
    context: () => null,
    recommended: () => null,
    confirm: () => confirm,
    revision: (context: any) => context.coordination.revision,
    unavailable: () => null,
    ignores,
    after,
    change: (context: any, after: any) => ({ setting: { name, value: after } })
  };
}

const NEXT_AGENT = "Applies to agents started after the change.";
const autonomyOf = (context: any) => settingsOf(context).autonomy ?? "conservative";

// Who set the initiative's autonomy, as get_coordination_state's settingResolutions.autonomy gives it, with the words shown under Autonomy, or null for the default.
function autonomySetBy(context: any) {
  const setting = context.coordination.valid ? settingResolutionOf(context.coordination.state, context.autonomyEntries ?? []) : null;
  return setting ? { ...setting, words: settingWords(setting) } : null;
}

// ---- Host and models ----

// Each host in order, Claude Code, Codex, Antigravity, and then the ACP agents that this computer offers, read again for each request, with the
// reason this computer lacks it, or null where it is found; Prism's own runs list every ACP agent and Antigravity as unavailable.
const OWN_RUNS_ON_ACP = "Prism's own runs do not run on ACP agents.";
const OWN_RUNS_ON_ANTIGRAVITY = "Antigravity does not support read-only format migration runs yet.";
function hostOptions(context: any, consequence: (label: string) => string, { ownRuns = false } = {}) {
  const hosts = context.hosts ?? HOSTS.map(({ host, label }) => ({ host, label, available: false, reason: null }));
  return hosts.map(({ host, label, available, reason }: any) => {
    const why = ownRuns && isAcpHost(host) ? OWN_RUNS_ON_ACP : ownRuns && host === "antigravity" ? OWN_RUNS_ON_ANTIGRAVITY : available ? null : reason ?? `${label} was not found.`;
    return { value: host, label, consequence: consequence(label), reason: why };
  });
}

const hostLabel = (context: any, host: string) => context.hosts?.find((item: any) => item.host === host)?.label ?? host;

const firstFoundHost = (context: any) => context.hosts?.find((item: any) => item.available)?.host ?? null;
const HOST_DEFAULT_CHOICE = Object.freeze({ model: null, effort: null, typed: false });

// One host's stored entry in full: its provider or null, and each kind's choice with null for the host default; a kept earlier
// name reads as the host default beside its earlier name, so nothing passes it on as a model.
function fullEntry(stored: any): any {
  const entry = isRecord(stored) ? stored : {};
  const choiceOf = (value: any) => {
    if (!isRecord(value)) return { ...HOST_DEFAULT_CHOICE };
    if (typeof value.earlier === "string") return { ...HOST_DEFAULT_CHOICE, earlier: value.earlier };
    return { model: value.model ?? null, effort: value.effort ?? null, typed: value.typed === true };
  };
  return { provider: typeof entry.provider === "string" ? entry.provider : null, ...Object.fromEntries(RUN_KINDS.map(({ kind }) => [kind, choiceOf(entry[kind])])) };
}

// Every listed host has an entry, and an ACP agent's stored entry stays while this computer does not offer that agent.
const modelsOf = (context: any) => {
  const stored = isRecord(settingsOf(context).models) ? settingsOf(context).models : {};
  const hosts = [...new Set([...(context.hosts ?? HOSTS).map(({ host }: any) => host), ...Object.keys(stored).filter(isAcpHost)])];
  return Object.fromEntries(hosts.map((host) => [host, fullEntry(stored[host])]));
};

// The stored form leaves out every host default, and every host whose entry is then empty.
function compactModels(value: any) {
  const compact: any = {};
  for (const [host, entry] of Object.entries<any>(value)) {
    const kept: any = {};
    if (entry.provider !== null) kept.provider = entry.provider;
    for (const { kind } of RUN_KINDS) {
      const choice = entry[kind];
      if (typeof choice.earlier === "string") {
        kept[kind] = { earlier: choice.earlier };
        continue;
      }
      const part = { ...(choice.model === null ? {} : { model: choice.model }), ...(choice.effort === null ? {} : { effort: choice.effort }), ...(choice.typed ? { typed: true } : {}) };
      if (Object.keys(part).length) kept[kind] = part;
    }
    if (Object.keys(kept).length) compact[host] = kept;
  }
  return compact;
}

// Reads a host's run options for the checkout and keeps each read: one apply shares one reader between its check on the state as read
// and its check under the state lock, which takes the same values and so reuses the first check's reads and starts no host.
function runOptionsReader(projectRoot: any, env: any) {
  const reads = new Map();
  return (selection: any) => {
    const key = JSON.stringify(selection);
    if (!reads.has(key)) reads.set(key, readRunOptions({ ...selection, checkout: projectRoot, env }));
    return reads.get(key);
  };
}

const optionOf = (report: any, id: any) => report.options.find((item: any) => item.id === id) ?? null;
// The reason a report refuses its model or effort choice: one the host does not offer, or one it could not check, which carries
// the host's own reason, such as a failed read, so a host problem never reads as a missing model.
const refusedChoice = (report: any) => ["model", "effort"].map((id) => optionOf(report, id)?.chosen).find((chosen: any) => chosen?.state === "not-offered" || chosen?.state === "unchecked")?.reason ?? null;
const RUN_CHOICE_HINTS = {
  coordinator: "Only coordinates: it plans the order of work, starts the agents below and asks you at gates. It writes no code.",
  designImplementation: "Writes each slice's design, tests and code.",
  codeReview: "Reviews each finished slice.",
  securityReview: "Reviews slices that touch access, secrets or other trust boundaries.",
  gateSummary: "Turns the design's tests into the short summaries you read at the design gate."
};
const PROVIDER_HINT = "Where the host sends its model requests; only some hosts offer a choice.";

function modelsFields(context: any) {
  return [
    choice("host", "Host", hostOptions(context, (label) => `Shows and changes the choices kept for ${label}.`), { required: true }),
    field("provider", "run-option", "Provider", { for: "coordinator", option: "provider", hint: PROVIDER_HINT }),
    ...RUN_KINDS.map(({ kind, label, purpose }) => field(kind, "run-choice", label, { for: purpose, hint: RUN_CHOICE_HINTS[kind] }))
  ];
}

// One host's provider and run choices, checked in field order against what the host reports, so the first failing field answers:
// the host, the provider, then each choice as listed in choices, { name, purpose, choice }. Only what the host reports, or a model
// name typed as such, is taken, and refuse(name, message) builds each refusal. The host is read only for a value it must offer, so
// host defaults and a typed model without an effort start no host process. A read that failed refuses the field that needed it
// with the read's own reason, as Launch does, rather than as a choice the host does not offer.
async function checkHostChoices(context: any, { host, provider, choices, ownRuns = false }: any, refuse: any) {
  const label = hostLabel(context, host);
  const missing = hostOptions(context, () => "", { ownRuns }).find((item: any) => item.value === host)?.reason;
  if (missing) throw refuse("host", missing);
  if (provider !== null) {
    if (!validProvider(provider)) throw refuse("provider", NAME_RULE_MESSAGES.provider);
    const base = await context.readOptions({ host, purpose: "coordinator" });
    if (base.state === "unavailable" || base.state === "sign-in") throw refuse("host", base.reason);
    if (base.state === "failed") throw refuse("provider", base.reason);
    if (!optionOf(base, "provider")?.values.some((item: any) => item.value === provider)) throw refuse("provider", choiceReasons.provider(label, provider));
  }
  for (const { name, purpose, choice } of choices) {
    // An earlier name is never offered, so a change that still holds one is refused until the person replaces it.
    if (choice.earlier !== undefined) throw refuse(name, earlierReason(label, choice.earlier));
    if (choice.typed && choice.model === null) throw refuse(name, "Only a model name can be typed.");
    const breach = nameRuleBreach({ model: choice.model, effort: choice.effort });
    if (breach) throw refuse(name, breach.message);
    if (choice.effort === null && (choice.model === null || choice.typed)) continue;
    const report = await context.readOptions({ host, purpose, provider, model: choice.model, effort: choice.effort, typed: choice.typed });
    if (report.state === "unavailable" || report.state === "sign-in") throw refuse("host", report.reason);
    if (report.state === "failed") throw refuse(name, report.reason);
    const refused = refusedChoice(report);
    if (refused) throw refuse(name, refused);
  }
}

const refuseChoice = (name: any, message: any) => invalid(name, "A value that the host reports, the host default, or a model name typed as such.", message);

// A change names one host and its entry, and replaces only that host's entry once its choices are checked.
async function checkedModels(values: any, context: any) {
  const { host, provider } = values;
  const choices = RUN_KINDS.map(({ kind, purpose }) => ({ name: kind, purpose, choice: values[kind] ?? HOST_DEFAULT_CHOICE }));
  await checkHostChoices(context, { host, provider, choices }, refuseChoice);
  const after = modelsOf(context);
  after[host] = { provider, ...Object.fromEntries(RUN_KINDS.map(({ kind }) => [kind, values[kind] ?? { ...HOST_DEFAULT_CHOICE }])) };
  return after;
}

const SETTING_DEFINITIONS = [
  setting({
    name: "host",
    label: "Host",
    fields: (context: any) => [choice("value", "Host", hostOptions(context, (label) => `${label} runs the launched session and its agents.`), { required: true })],
    effect: "Launches started after the change run on this host; a running or resumed session keeps the host it started on.",
    // With no host stored, the first host this computer finds shows, and choosing it still stores it as the person's.
    value: (context: any) => settingsOf(context).host ?? firstFoundHost(context),
    stored: (context: any) => settingsOf(context).host ?? null,
    after: (values: any, context: any) => {
      const options = hostOptions(context, () => "");
      const chosen = options.find((item: any) => item.value === values.value);
      if (chosen?.reason) throw invalid("value", options.map((item: any) => item.value), chosen.reason);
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
    value: (context: any) => settingsOf(context).commit ?? (autonomyOf(context) === "full" ? "on" : "off")
  }),
  setting({
    name: "push",
    label: "Push",
    fields: [toggle("value", "Push", "Finished slices stay on this machine.", "Agents push finished slices beyond this machine.")],
    effect: NEXT_AGENT,
    confirm: { field: "value", values: ["on"], message: "Agents will push finished slices beyond this machine." },
    value: (context: any) => settingsOf(context).push ?? "off"
  }),
  setting({
    name: "continuation",
    label: "Continuation",
    fields: [choice("value", "Continuation", [
      option("auto", "Automatic", "The next slice starts as soon as one finishes."),
      option("stepwise", "Stepwise", "The run stops after each slice until you continue it.")
    ], { required: true })],
    effect: "Whether the next slice starts by itself; applies when the slice in progress finishes.",
    value: (context: any) => settingsOf(context).continuation ?? "auto"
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
    value: (context: any) => settingsOf(context).review ?? "marked"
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
    change: (context: any, after: any) => ({ setting: { name: "models", value: compactModels(after) } })
  }
];

// Only the settings that coordination state accepts have actions, so a setting Prism retires loses its action with it.
const SETTING_ACTIONS = SETTING_DEFINITIONS.filter((definition) => INITIATIVE_SETTINGS.includes(definition.id.slice("initiative.".length)));

// A gate's answer fields follow its kind: a review approves or asks for changes with a reason, a decision picks an option or explains, and assistance is done.
function gateFields(gate: any) {
  const note = (extra?: any) => text("note", "Note", NOTE_LIMIT, { multiline: true, ...extra });
  if (gate.kind === "visual-review" || gate.kind === "correctness" || gate.kind === "approval") {
    return [choice("choice", "Answer", [
      option("approve", "Approve", "The agent goes on with the work as it stands."),
      option("request-changes", "Request changes", "The agent revises the work from your note before it goes on.")
    ], { required: true }), note({ requiredWhen: { field: "choice", values: ["request-changes"] } })];
  }
  if (gate.kind === "decision" && Array.isArray(gate.options) && gate.options.length) {
    return [choice("choice", "Answer", gate.options.map((item: any) => option(item.id, item.label, typeof item.consequence === "string" ? item.consequence : null))), note({ requiredWhen: { field: "choice", values: [null] } })];
  }
  if (gate.kind === "decision") return [note({ required: true })];
  return [choice("choice", "Answer", [option("done", "Done")], { required: true }), note()];
}

// A gate's recommendation as the page shows it: the recommended option, or null when it names none, and why.
function gateRecommendation(gate: any) {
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
  target: (context: any) => context.reference,
  fields: (context: any) => [...gateFields(context.gateRecord), ...goesToFields(context)],
  value: () => null,
  context: (context: any) => typeof context.gateRecord.context === "string" && context.gateRecord.context ? context.gateRecord.context : null,
  recommended: (context: any) => gateRecommendation(context.gateRecord),
  confirm: () => null,
  revision: (context: any) => context.coordination.revision,
  unavailable: (context: any) => context.gateRecord.answer ? "The question already has an answer." : null,
  after: (values: any) => ({ choice: values.choice ?? null, note: values.note ?? null }),
  change: (context: any, after: any) => ({ answer: { id: context.gate, choice: after.choice, note: after.note } })
};

// A requirement's or ADR's approval gate is answered as a review is, against the artifact's current version, and refused while the artifact differs from the version the gate asked about.
const APPROVAL_CHANGED = "The file changed since this approval was asked, so approving it would approve a version nobody asked about. The agent asks again for the current version.";

const APPROVAL_ANSWER = {
  ...GATE_ANSWER,
  kinds: ["approval"],
  effect: "Records your answer; approving sets the file's status, and the agent that asked resumes with it.",
  fields: (context: any) => [...gateFields({ kind: "approval" }), ...goesToFields(context)],
  context: (context: any) => context.ambiguous ? null : GATE_ANSWER.context(context),
  recommended: () => null,
  // An id that several pending gates hold names no version to answer against.
  revision: (context: any) => context.ambiguous ? null : context.gateRecord.current,
  unavailable: (context: any) => context.ambiguous ?? (context.gateRecord.answer ? "The question already has an answer." : context.gateRecord.changed ? APPROVAL_CHANGED : null),
  unavailableCode: (context: any) => context.ambiguous ? "approval_ambiguous" : context.gateRecord.answer ? "action_unavailable" : "artifact_changed",
  change: undefined
};

// The person withdraws a question that no session can read: it closes without an answer, leaves Attention, and starts nothing.
// It is unavailable while a session could still read an answer, since a wait or an open asker would act on it.
// An initiative's answered gate can be withdrawn only while Attention lists it under Not taken: its answer is more than 7 days old and no session took it.
function withdrawUnavailable(context: any) {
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
  target: (context: any) => context.reference,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => context.coordination.revision,
  unavailable: withdrawUnavailable,
  after: () => "withdrawn",
  change: (context: any) => ({ withdraw: { id: context.gate, reason: WITHDRAWN_REASON, answered: Boolean(context.gateRecord.answer) } })
};

// A question at a block is answered as a decision gate is, against its note's newest change, and the answer marks its note addressed by the person who answered.
const QUESTION_ANSWER = {
  ...GATE_ANSWER,
  kinds: ["note-gate"],
  effect: "Records your answer and marks the question's note addressed; the agent that asked resumes with it.",
  revision: (context: any) => context.revision,
  unavailable: (context: any) => context.gateRecord.answer ? "The question already has an answer." : null,
  change: undefined
};

const APPROVAL_WITHDRAW = {
  ...GATE_WITHDRAW,
  kinds: ["approval"],
  // An id that several pending gates hold names no one gate to withdraw.
  revision: (context: any) => context.ambiguous ? null : context.gateRecord.current,
  unavailable: (context: any) => context.ambiguous ?? withdrawUnavailable(context),
  unavailableCode: (context: any) => context.ambiguous ? "approval_ambiguous" : "action_unavailable",
  change: undefined
};

const QUESTION_WITHDRAW = {
  ...GATE_WITHDRAW,
  kinds: ["note-gate"],
  effect: "Closes the question without an answer and removes it from Attention; its note stays open and no session starts.",
  revision: (context: any) => context.revision,
  change: undefined
};

const GATE_ADDRESS = {
  id: "gate.address",
  kinds: ["gate", "approval", "note-gate"],
  label: "Address to",
  group: "Question",
  effect: "Changes who this question is addressed to on Attention.",
  target: (context: any) => context.reference,
  fields: () => [text("to", "For", 200, { required: true })],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: () => null,
  unavailable: (context: any) => context.gateRecord.answer && !context.notTaken ? "The question already has an answer." : context.ambiguous ?? null,
  after: (values: any) => values.to ?? null,
  change: undefined
};

// ---- Notes ----

// A person's note records the host name of the machine beside the Git user name.
const personHost = () => os.hostname().slice(0, 255);
// The characters that a JSON input of words or mentions may take: words of at most 1000 characters, and mentions whose tokens take at most 4000, each with its JSON around it.
const WORDS_INPUT_LIMIT = 8192;
const MENTIONS_INPUT_LIMIT = 32768;
const REPLY_INPUT_LIMIT = 64;

// A block is named by its index, so it is refused unless it is decimal digits naming a whole number.
function blockIndex(value: any) {
  const index = /^[0-9]+$/.test(value ?? "") ? Number(value) : NaN;
  if (!Number.isSafeInteger(index)) throw invalid("block", "Decimal digits naming a block's 0-based index.", "Block must be a whole number of at least 0.");
  return index;
}

// Words are a JSON { text, start } on the block's shown text, or empty for a note on the whole block.
function wordsInput(value: any) {
  if (value === null) return null;
  let parsed;
  try { parsed = parseStoreJson(value); } catch { parsed = undefined; }
  if (parsed === null) return null;
  if (!isRecord(parsed) || Object.keys(parsed).length !== 2 || typeof parsed.text !== "string" || !Number.isSafeInteger(parsed.start) || parsed.start < 0) {
    throw invalid("words", "A JSON { text, start } with start a whole number, or empty for the whole block.", "Words must be the selected text and where it starts in the block.");
  }
  return { text: parsed.text, start: parsed.start };
}

// Mentions are a JSON array of { kind, id }, with kind item or session, or empty for none.
function mentionsInput(value: any) {
  if (value === null) return [];
  let parsed;
  try { parsed = parseStoreJson(value); } catch { parsed = undefined; }
  const accepted = 'A JSON array of { "kind": "item" or "session", "id" }, or empty for none.';
  if (!Array.isArray(parsed) || !parsed.every((item: any) => isRecord(item) && Object.keys(item).length === 2 && (item.kind === "item" || item.kind === "session") && typeof item.id === "string")) {
    throw invalid("mentions", accepted, "Mentions must be a list of work items and sessions.");
  }
  return parsed.map((item: any) => ({ kind: item.kind, id: item.id }));
}

const mentionsField = () => text("mentions", "Mentions", MENTIONS_INPUT_LIMIT);
// Goes to is a JSON object from each session's holder id to the target value that the page listed for it, or empty for each session's preset.
const GOES_TO_INPUT_LIMIT = 8192;
// It is an input that Reply and Add note take beside their listed fields, since the page fills it from the targets that /api/note-targets lists rather than from a field of its own.
function goesToInput(value: any) {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string" || value.length > GOES_TO_INPUT_LIMIT) throw invalid("goesTo", `A JSON text of at most ${GOES_TO_INPUT_LIMIT} characters.`, "Goes to must be a JSON object of targets.");
  let parsed;
  try { parsed = parseStoreJson(value); } catch { parsed = undefined; }
  if (parsed === null) return {};
  if (!isRecord(parsed) || !Object.entries(parsed).every(([holder, target]) => HOLDER_ID.test(holder) && typeof target === "string" && target.length <= 200)) {
    throw invalid("goesTo", "A JSON object from a session's holder id to a Goes to value, or empty for each session's preset.", "Goes to must name a target for each session it reaches.");
  }
  return parsed as Record<string, string>;
}
const noteTextField = (label: string) => text("text", label, NOTE_LIMIT, { required: true, multiline: true });
// Whether the person who lists a note's actions wrote an author record: the same Git user name and host name.
const isPerson = (author: any, person: any) => author?.type === "person" && person.name !== null && author.name === person.name && author.host === person.host;

// A note is written on the version the page shows, so a page that read an older version is refused as stale.
const NOTE_WRITE = {
  id: "note.write",
  kinds: ["artifact"],
  label: "Add note",
  group: "Notes",
  effect: "Adds your note on that block, or on the words you selected in it, for everyone whose checkout sees this file; the file itself does not change.",
  target: (context: any) => context.reference,
  fields: () => [text("block", "Block", LINE_LIMIT, { required: true }), text("words", "Words", WORDS_INPUT_LIMIT), noteTextField("Note"), mentionsField()],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => context.artifact.version,
  unavailable: () => null,
  after: (values: any, context: any) => ({ version: context.artifact.version, block: blockIndex(values.block), words: wordsInput(values.words), text: values.text, mentions: mentionsInput(values.mentions) }),
  operation: (after: any) => ({ op: "place", version: after.version, block: after.block, words: after.words, text: after.text, mentions: after.mentions })
};

// Every change to a note is made against the newest change file of the note that the page read, so a page that missed a reply, an edit, or a state change is refused as stale.
const noteAction = (definition: any) => ({
  kinds: ["note"],
  group: "Notes",
  target: (context: any) => context.reference,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => context.artifact.revision,
  unavailable: () => null,
  ...definition
});

const NOTE_REPLY = noteAction({
  id: "note.reply",
  label: "Reply",
  effect: "Adds your reply to the note's thread for everyone whose checkout sees this file.",
  fields: () => [noteTextField("Reply"), mentionsField()],
  after: (values: any) => ({ text: values.text, mentions: mentionsInput(values.mentions) }),
  operation: (after: any, context: any) => ({ op: "reply", note: context.note, text: after.text, mentions: after.mentions })
});

// Only the author edits a text, so the action is available to whoever wrote the note or one of its replies, and the store refuses an edit of another author's text.
const NOTE_EDIT = noteAction({
  id: "note.edit",
  label: "Edit",
  effect: "Changes the text of your note or reply and keeps the earlier text, which everyone can still read.",
  fields: () => [text("reply", "Reply", REPLY_INPUT_LIMIT), noteTextField("Text"), mentionsField()],
  unavailable: (context: any) => isPerson(context.noteRecord.author, context.person) || context.noteRecord.replies.some((reply: any) => isPerson(reply.author, context.person)) ? null : "Only the author of a note or reply edits its text.",
  after: (values: any) => ({ reply: values.reply, text: values.text, mentions: mentionsInput(values.mentions) }),
  operation: (after: any, context: any) => ({ op: "edit", note: context.note, ...(after.reply === null ? {} : { reply: after.reply }), text: after.text, mentions: after.mentions })
});

const NOTE_ADDRESS = noteAction({
  id: "note.address",
  label: "Mark addressed",
  effect: "Marks the note addressed for everyone; it stays readable and can be reopened.",
  unavailable: (context: any) => context.noteRecord.state === "open" ? null : "The note is already addressed.",
  after: () => ({ state: "addressed" }),
  operation: (_after: any, context: any) => ({ op: "set_state", note: context.note, state: "addressed" })
});

const NOTE_REOPEN = noteAction({
  id: "note.reopen",
  label: "Reopen",
  effect: "Opens the addressed note again for everyone.",
  unavailable: (context: any) => context.noteRecord.state === "addressed" ? null : "The note is open.",
  after: () => ({ state: "open" }),
  operation: (_after: any, context: any) => ({ op: "set_state", note: context.note, state: "open" })
});

// ---- Where a person's reply or note to an agent session goes ----

const RUNNING_CONSEQUENCE = { waiting: "Goes to the session in its gate wait; nothing starts.", open: "The open session reads it with its next Prism call; nothing starts." } as const;
const NO_COMPUTER = "Prism cannot name this computer, so it cannot continue the session from here.";
const LAUNCH_RECORD_GONE = "Prism launched the session, and its launch record is gone from this computer.";

/**
 * Whose a session that a reply reaches is on this computer: a teammate's when it is a cloud session that another Claude account started,
 * since a cloud session runs on no computer of the person's, and otherwise as a gate's asker is.
 */
function replyOwner(asker: any, here: { machineId: string | null; account: string | null }): "own" | "teammate" {
  if (asker.known && asker.cloud && asker.cloudAccount !== null && here.account !== null && asker.cloudAccount !== here.account) return "teammate";
  return gateOwner({ known: Boolean(asker.known), machineId: asker.machineId ?? null, account: asker.account ?? null }, here);
}

/**
 * The Goes to targets of one agent session that a person's reply or note reaches, found by its holder id through the asker record that
 * its notes kept, never by its harness or checkout: { session, owner, running, options, preset, reason }, with the asker and the context
 * that a new session reads. A teammate's session offers nothing; a session that waits on a gate or is open offers the one target that it
 * reads the reply by itself; any other offers its wake or resume and a new orchestration session of its work item, as an answer does.
 * Given the note's document, a session of the person's own that asked a gate about it, still without an answer, first offers to hold the
 * reply for that answer, which is the preset; held names that option's value, the gate's target, and its question.
 */
async function sessionTargetsOf(projectRoot: string, holder: string, { workItem = null, env = process.env, readOptions = null, document = null }: { workItem?: string | null; env?: NodeJS.ProcessEnv; readOptions?: any; document?: { location: string; path: string | null } | null }) {
  const entry = await sessionTargetsWithoutGate(projectRoot, holder, { workItem, env, readOptions });
  if (!document || entry.owner !== "own" || entry.reason === NO_COMPUTER) return { ...entry, held: null };
  const asked = await pendingGateAsked(projectRoot, holder, document).catch(() => null);
  if (!asked) return { ...entry, held: null };
  const option = withAnswerTarget(asked.target, asked.question);
  return { ...entry, options: [option, ...entry.options], preset: option.value, reason: null, held: { value: option.value, target: asked.target, question: asked.question } };
}

// The targets of a session as sessionTargetsOf lists them without a gate to hold a reply for.
async function sessionTargetsWithoutGate(projectRoot: string, holder: string, { workItem = null, env = process.env, readOptions = null }: { workItem?: string | null; env?: NodeJS.ProcessEnv; readOptions?: any }) {
  const asker: any = await askerOf(projectRoot, sessionAskerKey(holder) as any, env);
  // A record that names another holder is not this session's.
  if (asker.known && asker.holder !== null && asker.holder !== holder) Object.assign(asker, { known: false, kept: null });
  const machine = await thisMachine(env).catch(() => null);
  const account = await thisClaudeAccount(env).catch(() => null);
  const base = { session: holder, owner: "own" as "own" | "teammate", running: false, waiting: false, options: [] as any[], preset: null as string | null, reason: null as string | null, asker, context: null as any };
  if (!machine) return { ...base, reason: NO_COMPUTER };
  const owner = replyOwner(asker, { machineId: machine.id, account });
  if (owner === "teammate") return { ...base, owner, reason: TEAMMATE_REPLY };
  const self = { id: machine.id, host: machine.host, thisMachine: true };
  const harness = asker.harness ?? "The session";
  if (asker.state === "waiting" || asker.state === "open") {
    const waiting = asker.state === "waiting";
    const option = { value: `now@${machine.id}`, label: waiting ? `${harness} waits on a gate` : `${harness} is open`, consequence: waiting ? RUNNING_CONSEQUENCE.waiting : RUNNING_CONSEQUENCE.open, reason: null, group: "running", kind: "now", machine: self, online: true, seenAt: null, display: `${harness} · ${waiting ? "waiting" : "open"}`, detail: waiting ? "Reads it in its gate wait" : "Reads it with its next Prism call" };
    return { ...base, running: true, waiting, options: [option], preset: option.value };
  }
  // A computer where the session never ran kept no work item for it, so the work item that the session's own notes in the store name stands in.
  const named = workItem ?? asker.kept?.initiative ?? await storedWorkItem(projectRoot, holder);
  const context: any = { kind: "note-session", gate: null, gateRecord: { initiative: named }, asker, machine };
  const c: any = await continuationOf(projectRoot, context, env, readOptions ?? runOptionsReader(projectRoot, env));
  context.continuation = c;
  const computers = await readComputers(projectRoot);
  const persons = personsComputers(computers, { machineId: machine.id, account });
  const launchContext = c.launch?.context ?? null;
  const newSessionHost = launchContext ? hostLabel(launchContext, launchHostOf(launchContext)) : c.hosts.find((item: any) => item.available)?.label ?? "a session host";
  // A session that Prism launched resumes from its launched session, which its launch record names.
  const resume = !asker.known || asker.cloud ? null : asker.launched && asker.kept ? (asker.kept.launch ? null : LAUNCH_RECORD_GONE) : resumeReason(context, c);
  const options: any[] = answerTargets(
    { known: asker.known, cloud: asker.cloud, cloudAccount: asker.cloudAccount, harness: asker.harness, checkout: asker.checkout, machine: asker.machine, machineId: asker.machineId, account: asker.account, kept: Boolean(asker.kept) },
    { machine, account, remote: c.remote, wakeReason: wakeReason(context, c), resumeReason: resume, newSessionReason: newSessionReason(c), initiativeReason: initiativeReason(c), newSessionHost },
    computers,
    persons,
    REPLY_CONSEQUENCES
  // A session whose work item is unknown has nothing for a new session to orchestrate, and a new session names the work item it orchestrates, so the person sees what a press starts.
  ).filter((option: any) => !(named === null && option.group === "new-session"))
    .map((option: any) => option.group === "new-session" ? { ...option, consequence: newSessionConsequence(named!) } : option);
  const preset = presetTarget(options);
  const reason = preset !== null ? null : options.find((option: any) => option.group === "asker")?.reason ?? (asker.known ? options[0]?.reason ?? NO_RECORD : NO_RECORD);
  // A session that ran on another computer may still be open there, which this computer cannot tell, so it reads what no target here carries with its next Prism call.
  const elsewhere = asker.known && !asker.cloud && !asker.kept && asker.machineId !== machine.id ? asker.machine ?? "another computer" : null;
  return { ...base, options, preset, reason, context, elsewhere };
}

// What a new orchestration session for a reply does, naming the work item it orchestrates.
const newSessionConsequence = (workItem: string) => `Starts a new orchestration session of ${workItem}, which reads your reply.`;

// The work item that a session's own notes in the record store name, or null.
async function storedWorkItem(projectRoot: string, holder: string) {
  const store = await recordStoreOf(projectRoot).catch(() => null);
  return store?.external ? storedSessionWorkItem(store.base, holder).catch(() => null) : null;
}

// An entry as /api/note-targets and the page read it.
const targetsView = (entry: any) => ({ session: entry.session, owner: entry.owner, running: entry.running, options: entry.options, preset: entry.preset, reason: entry.reason });

const notOfferedReply = (holder: string, reason: string) => fail("not_offered", `Goes to for ${holder}: ${reason}`, { reason });

/** Where a reply to one session goes: the Goes to value it was sent with or the entry's preset, refused with not_offered unless the entry lists it available. */
function replyGoal(entry: any, value: string | null): ReplyGoal {
  if (entry.owner === "teammate") {
    if (value !== null) throw notOfferedReply(entry.session, TEAMMATE_REPLY);
    return { mode: "teammate" };
  }
  // A reply held for the answer of the session's gate goes with that answer and starts nothing now.
  if (entry.held && (value ?? entry.preset) === entry.held.value) return { mode: "held", value: entry.held.value, gate: entry.held.target, question: entry.held.question };
  if (entry.running) {
    const now = entry.options.find((item: any) => item.group === "running")?.value ?? null;
    if (value !== null && value !== now) throw notOfferedReply(entry.session, "The session is running, so it reads your reply by itself.");
    return { mode: "running", waiting: entry.waiting, value: now };
  }
  const chosen = value ?? entry.preset;
  if (chosen === null) return entry.elsewhere ? { mode: "elsewhere", host: entry.elsewhere } : { mode: "none", reason: entry.reason ?? NO_RECORD };
  const option = entry.options.find((item: any) => item.value === chosen);
  if (!option) throw notOfferedReply(entry.session, "Prism does not offer that target for this session.");
  if (option.reason !== null) throw notOfferedReply(entry.session, option.reason);
  return { mode: "target", option };
}

// Starts the new orchestration session of a session's work item that a reply sent to a new session here names: the initiative's own launch, with its run configuration and one-session rule.
async function startReplySession(projectRoot: string, entry: any, env: NodeJS.ProcessEnv) {
  const target: any = entry?.context?.continuation?.launch?.context;
  if (!target) throw new Error("The session's work item has no launch on this computer.");
  const host = launchHostOf(target);
  const coordinator = await checkedLaunchChoices(target, host);
  const { launch }: any = await startLaunch({ projectRoot, initiative: target.initiative, host, coordinator, env });
  return { initiative: target.initiative as string, host, launch: typeof launch?.id === "string" ? launch.id as string : null };
}

/**
 * The Goes to targets of the sessions that a person's reply on a note, or note on an artifact, would reach: { sessions }, one entry for
 * the author session of the note that target names when an agent wrote it, then one for each holder id in sessions that a mention
 * names; a person's note, a free note, and a work item mention reach no session.
 */
export async function noteTargets({ projectRoot, target, sessions = [], env = process.env, workspace = undefined }: { projectRoot: string; target: any; sessions?: string[]; env?: NodeJS.ProcessEnv; workspace?: any }): Promise<{ sessions: any[] }> {
  if (workspace !== undefined) return workspaceAccess.run(workspace, () => noteTargets({ projectRoot, target, sessions, env }));
  const parsed = parseTarget(target);
  if (!parsed || (parsed.kind !== "note" && parsed.kind !== "artifact")) throw unknownTarget(target);
  const holders: { holder: string; workItem: string | null }[] = [];
  let document: { location: string; path: string | null };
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

// The sessions that a person's reply or note reaches before it is stored, in order: the agent that wrote the note for a reply, then each session it mentions.
function reachedSessions(definition: any, read: any, after: any) {
  const holders: { holder: string; workItem: string | null }[] = [];
  const author = read.noteRecord?.author;
  if (definition.id === "note.reply" && author?.type === "agent") holders.push({ holder: author.session, workItem: author.workItem ?? null });
  for (const mention of after.mentions ?? []) if (mention.kind === "session" && !holders.some((item) => item.holder === mention.id)) holders.push({ holder: mention.id, workItem: null });
  return holders;
}

// A delivery's Continue is available while the session has not read it, is the person's own, and has a target here: a running session for a delivery that was only recorded, which it reads once continued, and otherwise a session that does not run.
function noteContinueUnavailable(context: any) {
  if (context.delivery.state === "delivered") return "The session already read it.";
  const continued = deliveryContinued(context.continuationRecord, context.launchEnded);
  if (continued) return continued;
  const entry = context.entry;
  if (entry.owner === "teammate") return "The person whose session it is continues the work.";
  // A reply held for a gate's answer is sent at once by Send now, also to a running session, which then reads it by itself.
  if (entry.running) return context.held || (context.delivery.state === "pending" && context.delivery.reason === TEAMMATE_REPLY) ? null : "The session is running, so it reads it by itself.";
  if (entry.preset === null) return `Nothing continues it from this computer: ${entry.reason ?? NO_RECORD}`;
  return null;
}

// Why a delivery whose continuation record says a press already continued it, or is continuing it now, on this or another computer, cannot be continued again; null while it can.
// A continuation that started a launched session which ended before the session read the delivery waits on the person again, as a failed one does, so launchEnded lets Continue start it once more.
function deliveryContinued(record: any, launchEnded: string | null = null) {
  const state = effectiveState(record);
  if (state === "claimed") return `${record.machine.host} is continuing it.`;
  if (state === "started" && launchEnded !== null) return null;
  if (state === "started" || state === "delivered") return `${record.machine.host} already continued it.`;
  return null;
}

// Why the launched session that a delivery's started continuation on this computer waits on ended while the delivery is still pending, also once its ended launch was cleaned up, or null while it runs or the delivery was read.
async function startedLaunchEnded(record: any, delivery: any, env: NodeJS.ProcessEnv): Promise<string | null> {
  if (effectiveState(record) !== "started" || !record.launch || delivery?.state !== "pending") return null;
  if (record.machine.id !== (await thisMachine(env).catch(() => null))?.id) return null;
  const reason = await launchEndReason({ id: record.launch, env }).catch(() => null);
  if (reason !== null) return reason;
  return (await launchGone({ id: record.launch, env }).catch(() => false)) ? LAUNCH_GONE : null;
}

const LAUNCH_GONE = "The session that continued it is no longer on this computer.";

const DELIVERY_CHANGED = "The reply's continuation changed since the page read it; read it again.";

// Writes how a claimed delivery's continuation ended: delivered, started while the session it started has not read it yet, or failed, which a later press may retry.
function finishDelivery(projectRoot: string, key: any, claimed: any, goal: any, delivery: any) {
  const state = delivery?.state === "delivered" ? "delivered" : delivery?.state === "pending" ? "started" : "failed";
  return finishContinuation(projectRoot, key, claimed, { state, kind: state === "failed" ? null : goal.option.kind, reason: delivery?.reason ?? null, launch: state === "started" ? delivery?.launch ?? null : null }).catch(() => {});
}

// Claims a delivery's continuation for a press that continues it on this computer, so no second press here or on another computer continues it again:
// the claim is written only while the record is the one the press read, and holds once the store's remote confirms it. Answers the claim, or refuses why not.
async function claimDelivery(projectRoot: string, key: any, read: any, option: any, env: NodeJS.ProcessEnv) {
  const record = read.continuationRecord ?? null;
  const refused = deliveryContinued(record, read.launchEnded ?? null);
  if (refused) throw fail("action_unavailable", refused, { reason: refused });
  const claim = await claimContinuation(projectRoot, key, read.reply ?? read.note, env, { target: { kind: option.kind, machine: { id: option.machine.id, host: option.machine.host } }, expected: record });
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

// A person's reply or note that a session has not read yet, such as a teammate's that a store sync brought, continues that session in one press on its Goes to target.
// A reply held for the answer of a gate is sent at once on a target without the gate by the same action, labelled Send now.
const NOTE_CONTINUE = {
  id: "note.continue",
  kinds: ["note-delivery"],
  label: (context: any) => context.held ? "Send now" : "Continue",
  group: "Notes",
  effect: "Continues the session that this was sent to on the target that Goes to names: Prism wakes or resumes it, or starts a new orchestration session of its work item.",
  target: (context: any) => context.reference,
  fields: (context: any) => noteContinueUnavailable(context) === null ? [choice("goesTo", "Goes to", context.entry.options, { required: false, preset: context.entry.preset })] : [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => context.artifact.revision,
  unavailable: noteContinueUnavailable,
  after: (values: any) => ({ goesTo: values.goesTo ?? null })
};

// The note-delivery target of a delivery to a session in the notes of the artifact at a location.
const deliveryTargetOf = (scope: any, location: string, delivery: { note: string; reply: string | null; session: string }) =>
  `note-delivery:${scope.label}:${belowScopeFolder(scope, location)}#${delivery.note}${delivery.reply === null ? "" : `/${delivery.reply}`}@${delivery.session}`;

// Each delivery that a press continued here records it in its continuation record, so a later Continue does not start the same session again,
// and each that it held for a gate's answer is remembered on this computer, so a withdrawal of that gate pressed here sends it on.
async function recordContinued(projectRoot: string, scope: any, location: string, deliveries: any[], goals: Map<string, ReplyGoal>, env: NodeJS.ProcessEnv) {
  const held = deliveries.filter((delivery) => goals.get(delivery.session)?.mode === "held" && delivery.state === "pending");
  await rememberHeldHere(held.map((delivery) => deliveryTargetOf(scope, location, delivery)), env).catch(() => {});
  for (const delivery of deliveries) {
    const goal: any = goals.get(delivery.session);
    if (goal?.mode !== "target" || !goal.option.machine?.thisMachine || delivery.state === "not-reached") continue;
    const key = deliveryKey({ scope: scope.label, below: belowScopeFolder(scope, location), note: delivery.note, reply: delivery.reply, session: delivery.session });
    const claim = await claimContinuation(projectRoot, key, delivery.reply ?? delivery.note, env, { target: { kind: goal.option.kind, machine: { id: goal.option.machine.id, host: goal.option.machine.host } } }).catch(() => null);
    if (claim) await finishDelivery(projectRoot, key, claim.record, goal, delivery);
  }
}

/**
 * Sends on, once each, the replies held for the answer of a gate that a press on this computer withdrew, in the notes of the store artifact at a location,
 * on the target each would have had without the gate; only a reply that this computer's person held is sent on here, and every other one reaches its session as a plain delivery.
 */
async function sendWithdrawnHeld(projectRoot: string, location: string, gates: Set<string>, env: NodeJS.ProcessEnv) {
  const found = locationArtifact(location);
  if (!found) return;
  for (const item of await heldDeliveries(projectRoot, location).catch(() => [])) {
    if (!gates.has(item.gate) || !(await heldHere(deliveryTargetOf(found.scope, location, item), env).catch(() => false))) continue;
    await sendHeldOn(projectRoot, location, item, env, null).catch(() => false);
  }
}

// Sends one held reply on the target its session's entry presets without a gate, once: the delivery's continuations run one after another, and one that finds it no longer held sends nothing.
async function sendHeldOn(projectRoot: string, location: string, item: { note: string; reply: string | null; session: string }, env: NodeJS.ProcessEnv, readOptions: any) {
  const found = locationArtifact(location);
  if (!found) return false;
  const scope = found.scope;
  const key = deliveryKey({ scope: scope.label, below: belowScopeFolder(scope, location), note: item.note, reply: item.reply, session: item.session });
  return serializeContinuation(projectRoot, key as any, async () => {
    const still = (await heldDeliveries(projectRoot, location, item.note)).some((entry) => entry.reply === item.reply && entry.session === item.session);
    if (!still) return false;
    const entry = await sessionTargetsOf(projectRoot, item.session, { env, readOptions });
    const goals = new Map<string, ReplyGoal>([[item.session, replyGoal(entry, null)]]);
    const deliveries = await continueSent({ projectRoot, location, path: null, sent: [item], goals, by: await thisParty(env), startNewSession: () => startReplySession(projectRoot, entry, env), env });
    await recordContinued(projectRoot, scope, location, deliveries, goals, env);
    return true;
  });
}

// Whether the roadmap holds an entry that a mention names, read once per applied action.
function roadmapHolds(projectRoot: string) {
  let ids: Promise<Set<string>> | null = null;
  return async (id: string) => {
    ids ??= readRoadmap(projectRoot).then((read: any) => new Set<string>((read?.loaded?.record?.initiatives ?? []).map((item: any) => item.id)), () => new Set<string>());
    return (await ids).has(id);
  };
}

// The refusals of a note change: a malformed or misplaced note is the person's input to fix, a note another author wrote or a full artifact conflicts with the store,
// and a change that lands after the page's read is stale.
const NOTE_INPUT_REFUSALS = new Set(["block_not_found", "words_not_found", "text_invalid", "mention_unknown", "invalid_input"]);
const NOTE_CONFLICTS = new Set(["not_author", "note_limit", "note_open_on_block", "agent_mention_session"]);

const INDEX_REBUILD = {
  id: "index.rebuild",
  kinds: ["index"],
  label: "Rebuild index",
  group: "Index",
  effect: "Starts a new build of this component's index now; searches use the current index until it finishes.",
  target: (context: any) => context.reference,
  fields: () => [],
  value: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: () => null,
  unavailable: (context: any) => context.indexState === "preparing" ? "An index build is already running." : null,
  after: () => "started"
};

// Launched sessions: one launch on an initiative, which runs the initiative's host, and stop and resume on each launched session. Each
// runs through its own step after the common checks, the launch and the person's resume behind the confirmation outside the page, and
// is recorded only once it took effect.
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

const hostList = (labels: any) => (labels.length > 2 ? `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}` : labels.join(" and "));
// Named from the live host list, so a declared or installed ACP agent that cannot run is named beside Claude Code and Codex.
const noHost = (hosts: any) => `No host that Prism supports was found on this computer. Prism supports ${hostList(hosts.map(({ label }: any) => label))}.`;
const launchHostOf = (context: any) => settingsOf(context).host ?? firstFoundHost(context);
// A state that exists but reads invalid hides the host and the models chosen for the launch, and its history cannot record one, so
// the launch is unavailable until the state reads again rather than running another host or other choices than the ones saved.
const UNREADABLE_STATE = "This initiative's saved settings cannot be read, so Prism cannot tell which host, models, and efforts to launch with.";
const notOffered = (label: any, reason: any) => fail("choice_not_offered", `${label}: ${reason}`);

// The initiative's provider and every kind's choice for its host, checked against what the host reports, in field order: the
// provider, then the kinds. A kept earlier name is refused without a read, and a host default, or a typed model without an
// effort, needs none, so a launch whose choices are all host defaults reads no host. A read that failed offers only the host
// defaults, so the field that needed it is refused with the read's own reason rather than as a choice the host does not offer.
async function checkedLaunchChoices(context: any, host: any) {
  const label = hostLabel(context, host);
  const entry = modelsOf(context)[host];
  const { provider } = entry;
  const report = async (fieldLabel: any, selection: any) => {
    const read = await context.readOptions({ host, ...selection });
    if (read.state === "unavailable" || read.state === "sign-in") throw fail("host_unavailable", read.reason);
    if (read.state === "failed") throw notOffered(fieldLabel, read.reason);
    return read;
  };
  if (provider !== null) {
    const base = await report("Provider", { purpose: "coordinator" });
    if (!optionOf(base, "provider")?.values.some((item: any) => item.value === provider)) throw notOffered("Provider", choiceReasons.provider(label, provider));
  }
  for (const { kind, label: kindLabel, purpose } of RUN_KINDS) {
    const choice = entry[kind];
    if (choice.earlier !== undefined) throw notOffered(kindLabel, earlierReason(label, choice.earlier));
    if (choice.effort === null && (choice.model === null || choice.typed)) continue;
    const read = await report(kindLabel, { purpose, provider, model: choice.model, effort: choice.effort, typed: choice.typed });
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
  target: (context: any) => context.initiativeTarget,
  unavailable: (context: any) => {
    // The missing hosts read no setting, so they answer first, also while the state reads invalid.
    if (!context.hosts.some((item: any) => item.available)) return noHost(context.hosts);
    if (context.coordination.exists && !context.coordination.valid) return UNREADABLE_STATE;
    const host = launchHostOf(context);
    const availability = context.hosts.find((item: any) => item.host === host);
    if (!availability?.available) return availability?.reason ?? `${hostLabel(context, host)} was not found.`;
    if ((isAcpHost(host) || host === "antigravity") && ["failed", "sign-in"].includes(context.launchReport?.state)) return context.launchReport.reason;
    return context.launchRunning ? launchRunningMessage(context.initiative) : null;
  },
  after: () => null,
  async launch({ projectRoot, context, env }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv }) {
    const host = launchHostOf(context);
    // Every choice is checked before the confirmation, so a launch that would be refused asks nothing.
    const coordinator = await checkedLaunchChoices(context, host);
    const checkout = await realpath(projectRoot);
    await confirmLaunch({ initiative: context.initiative, host, checkout, env });
    const { launch }: any = await startLaunch({ projectRoot: checkout, initiative: context.initiative, host, coordinator, env });
    const { provider, model, effort } = coordinator;
    return { launch, after: { launch: launch.id, host, coordinator: { provider, model, effort } }, initiative: context.initiative, started: launch.id };
  }
};

// ---- Continuing an answered gate ----

// Answering a gate continues its work in the same press, on this computer, with no confirmation outside the page: Prism wakes the
// asking cloud session, resumes the asker, or starts a new orchestration session, whichever applies first. The write session of the
// review page is the only guard, and the shared continuation record says which computer continued the answer and how far it got.
const NO_INITIATIVE = "The question names no initiative, so a new session has nothing to resume from.";
const NOT_LISTED = "The roadmap does not list this initiative, so a new session has nothing to resume from.";
const SUPERSEDED = "The initiative was superseded, so it is history.";
const LAUNCHED_ASKER = "Prism launched the session that asked, so answering resumes it from its launched session.";
const NO_LOCAL_ACCOUNT = "Prism cannot tell which Claude account this computer is signed in to, so it does not wake the cloud session that asked.";
const OTHER_ACCOUNT = "Another Claude account started the cloud session that asked, so this computer does not wake it.";
const CONTINUE_EFFECT = "Continues the work with the answer on this computer: Prism wakes the cloud session that asked, resumes the session that asked, or starts a new orchestration session, whichever applies first.";

// What the ways to continue read: the initiative the gate names, its roadmap entry, whether it shipped, the launch a new session runs
// and why it is unavailable, this machine's hosts, and whether a launched session of the initiative runs here.
async function continuationOf(projectRoot: string, context: any, env: NodeJS.ProcessEnv, readOptions: any): Promise<any> {
  const named = context.kind === "gate" ? context.initiative : typeof context.gateRecord.initiative === "string" ? context.gateRecord.initiative : null;
  const hosts = await hostAvailability({ env });
  // A review app that runs in a Claude Code cloud session cannot send a wake.
  const remote = env.CLAUDE_CODE_REMOTE === "true" || Boolean(env.CLAUDE_CODE_REMOTE_SESSION_ID);
  // A resumed asker runs as a launched session under its own id, so a second resume would run beside it.
  const sessionId = context.asker?.kept?.sessionId;
  const askerRunning = typeof sessionId === "string" && sessionId ? await hostSessionRunning(env, sessionId).catch(() => false) : false;
  // A wake applies only to a cloud session that the Claude account this computer is signed in to started.
  const account = context.asker?.cloud ? await signedInClaudeAccount(env) : null;
  if (named === null) return { initiative: null, inRoadmap: false, listed: false, superseded: false, shipped: null, launch: null, hosts, running: false, remote, askerRunning, account };
  const [{ entry }, shipped, running] = await Promise.all([
    roadmapEntry(projectRoot, named).catch(() => ({ entry: undefined })),
    context.kind === "gate" ? context.shipped : shippedDecision(projectRoot, named).catch(() => null),
    initiativeRunning({ projectRoot, initiative: named, env }).catch(() => false)
  ]);
  const superseded = entry?.decision?.kind === "superseded";
  let launch = null;
  if (entry && !superseded && !shipped) {
    const initiative = parseTarget(`initiative:${named}`);
    const target = initiative ? await readTarget(projectRoot, initiative, null, undefined, env, null, readOptions ?? runOptionsReader(projectRoot, env)).catch(() => null) : null;
    launch = target ? { context: target, reason: LAUNCH_RUN.unavailable(target) } : null;
  }
  return { initiative: named, inRoadmap: Boolean(entry), listed: Boolean(entry) && launch !== null, superseded, shipped, launch, hosts, running, remote, askerRunning, account };
}

// The new-session reason that names no computer: the initiative that the gate does not name, the roadmap does not list, shipped, or was superseded.
function initiativeReason(c: any) {
  if (c.initiative === null) return NO_INITIATIVE;
  if (c.superseded) return SUPERSEDED;
  if (c.shipped) return shippedActionReason(c.shipped);
  return c.inRoadmap ? null : NOT_LISTED;
}

/**
 * Whose the gate is and where its answer can go: { owner, options, preset }, where options are the Goes to targets of a gate that
 * counts here as the person's own and null for a teammate's; null while a wait holds the gate or its asker is open or launched, or
 * while this computer cannot name itself.
 */
async function targetingOf(projectRoot: string, context: any, env: NodeJS.ProcessEnv) {
  const c = context.continuation;
  if (!c || !context.asker || !continuesHere(context) || !context.machine) return null;
  const account = await thisClaudeAccount(env);
  const asker = context.asker;
  const owner = gateOwner(asker, { machineId: context.machine.id, account });
  if (owner === "teammate") return { owner, options: null, preset: null };
  const computers = await readComputers(projectRoot);
  const persons = personsComputers(computers, { machineId: context.machine.id, account });
  const launchContext = c.launch?.context ?? null;
  const newSessionHost = launchContext ? hostLabel(launchContext, launchHostOf(launchContext)) : c.hosts.find((item: any) => item.available)?.label ?? "a session host";
  // A question at a block that names no initiative offers only the asker's wake or resume, since a new session would have nothing to resume from.
  const offered = (option: any) => !(context.kind === "note-gate" && c.initiative === null && option.group === "new-session");
  const options = answerTargets(
    { known: asker.known, cloud: asker.cloud, cloudAccount: asker.cloudAccount, harness: asker.harness, checkout: asker.checkout, machine: asker.machine, machineId: asker.machineId, account: asker.account, kept: Boolean(asker.kept) },
    { machine: context.machine, account, remote: c.remote, wakeReason: wakeReason(context, c), resumeReason: asker.known && !asker.cloud ? resumeReason(context, c) : null, newSessionReason: newSessionReason(c), initiativeReason: initiativeReason(c), newSessionHost },
    computers,
    persons
  ).filter(offered);
  return { owner, options, preset: presetTarget(options) };
}

// The Goes to field of an answer, listed after its other fields for a gate that counts here as the person's own.
function goesToFields(context: any) {
  const targeting = context.targeting;
  if (!targeting?.options) return [];
  return [choice("goesTo", "Goes to", targeting.options, { required: false, preset: targeting.preset })];
}

/**
 * Where an answer goes, from the Goes to value it was sent with or the preset: { mode: "target", option } for a target, "teammate"
 * for a teammate's gate, and "none" when no target is available; null where no continuation runs. An unavailable target is refused.
 */
function answerGoal(context: any, value: string | null) {
  const targeting = context.targeting;
  if (!targeting) return null;
  if (targeting.owner === "teammate") return { mode: "teammate" };
  const chosen = value ?? targeting.preset;
  const option = chosen === null ? null : targeting.options.find((item: any) => item.value === chosen) ?? null;
  if (option && option.reason !== null) throw notOffered("Goes to", option.reason);
  if (!option) {
    // With no target available, nothing continues the work: the wake's reason for a cloud asker, else the new session's here.
    const fallback = targeting.options.find((item: any) => (context.asker?.cloud ? item.kind === "wake" : item.kind === "new-session" && item.machine?.thisMachine));
    return { mode: "none", reason: fallback?.reason ?? nothingReason(context) };
  }
  return { mode: "target", option };
}

/**
 * Where an answer goes, decided on context, the read that decides whether this computer claims the answer, with the targets that
 * the page listed: the Goes to value is checked against those targets, a gate that context's asker makes a teammate's only records
 * the answer whatever the page listed, and an answer of the person's own for which the page listed no targets is "deferred", to go
 * to the preset of the read after the answer, so it never continues by a way that no ownership check chose. Null where no
 * continuation runs here.
 */
export function claimedGoal(context: any, targeting: any, value: string | null, here: { machineId: string | null; account: string | null }) {
  const listed = targeting?.options ? answerGoal({ ...context, targeting }, value) : null;
  if (!continuesHere(context)) return listed;
  const asker = context.asker ?? { known: false, machineId: null, account: null };
  if (gateOwner({ known: Boolean(asker.known), machineId: asker.machineId ?? null, account: asker.account ?? null }, here) === "teammate") return { mode: "teammate" };
  return listed ?? { mode: "deferred" };
}

// This computer as an answer's ownership check names it: its machine id and its Claude account by clause 1.
const hereOf = async (context: any, env: NodeJS.ProcessEnv) => ({ machineId: context.machine?.id ?? null, account: await thisClaudeAccount(env).catch(() => null) });

/** Whether a goal continues on this computer, so that it needs the read after the answer; a teammate's, another computer's, or no target settles without it. */
export const goalRunsHere = (goal: any) => goal === null || goal.mode === "deferred" || (goal.mode === "target" && Boolean(goal.option.machine?.thisMachine));

// The goal of a deferred answer from the read after it: its preset, a teammate's record for a teammate's gate, and no continuation
// when that read lists no targets, never the first way that applies.
function settledGoal(context: any, goal: any) {
  if (goal?.mode !== "deferred") return goal;
  if (context.targeting) return answerGoal(context, null);
  return { mode: "none", reason: context.continuation ? nothingReason(context) : "Prism cannot read how this question continues." };
}

// The target a continuation record names for a goal, or null.
const goalTarget = (goal: any) => (goal?.mode === "target" && goal.option.machine ? { kind: goal.option.kind, machine: { id: goal.option.machine.id, host: goal.option.machine.host } } : null);

function newSessionReason(c: any) {
  if (c.initiative === null) return NO_INITIATIVE;
  if (c.superseded) return SUPERSEDED;
  if (c.shipped) return shippedActionReason(c.shipped);
  if (!c.listed) return NOT_LISTED;
  return c.launch.reason;
}

// A resume continues the asker itself, so it applies only to a Claude Code, Codex, or Antigravity session of this machine that Prism kept an id for and that is not running.
function resumeReason(context: any, c: any) {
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
  const found = c.hosts.find((item: any) => item.host === host);
  if (!found?.available) return found?.reason ?? `${hostLabel(c, host)} was not found.`;
  return null;
}

// A wake posts a pointer into the asking cloud session, which only a computer signed in to a Claude account sends, and never into a
// session whose record names another account, since the shared asker record that names the session is not proof of whose it is;
// a record that names no account is woken, and Claude Code itself refuses a session that another account started.
function wakeReason(context: any, c: any) {
  if (!context.asker.cloud) return "The session that asked is not a cloud session.";
  if (c.remote) return "A wake must be sent from your own computer, not from a cloud session.";
  const claude = c.hosts.find((item: any) => item.host === "claude-code");
  if (!claude?.available) return claude?.reason ?? "Claude Code was not found: no claude executable on PATH.";
  if (!c.account) return NO_LOCAL_ACCOUNT;
  if (context.asker.cloudAccount && c.account !== context.asker.cloudAccount) return OTHER_ACCOUNT;
  return null;
}

// An answer continues here only while no wait holds the gate, its asker is not open, and Prism did not launch it; a launched asker, also one
// whose launched session of this machine marked the gate without an asker record, resumes from its launched session.
const continuesHere = (context: any) => !["waiting", "open"].includes(context.asker?.state) && !context.asker?.launched && !context.launchedGate;

// The key of the gate's shared records, and its target; a question at a block keeps its records beside the approval gates' under its own note-gate target.
const gateKey = (context: any) => (context.kind === "gate" ? { initiative: context.initiative, gate: context.gate } : context.kind === "note-gate" ? { gate: context.gate, target: context.reference } : { gate: context.gate });

// Why nothing continues the work: the wake's reason for a cloud asker, else the new session's.
const nothingReason = (context: any) => (context.asker?.cloud ? wakeReason(context, context.continuation) : newSessionReason(context.continuation));

/** The way the work continues on this computer: { way } for the first of wake, resume, and new-session that applies, else { state: "none", reason }. */
function chooseWay(context: any): any {
  const c = context.continuation;
  // The session that asked a teammate's gate is the teammate's, so this computer never wakes or resumes it; a read that could not tell
  // whose the gate is counts it as a teammate's.
  const own = context.targeting?.owner === "own";
  if (own && wakeReason(context, c) === null) return { way: "wake" };
  if (own && resumeReason(context, c) === null) return { way: "resume" };
  if (newSessionReason(c) === null) return { way: "new-session" };
  return { state: "none", reason: nothingReason(context) };
}

/**
 * The way that a goal continues the work: a target on this computer with its kind alone, failed with that kind's reason when it does
 * not apply here now; a target on another computer waits for it; a teammate's answer waits for the person whose session asked.
 */
function goalWay(context: any, goal: any): any {
  if (goal.mode === "teammate") return { state: "pending", kind: null, reason: TEAMMATE_NOTE };
  if (goal.mode === "none") return { state: "none", kind: null, reason: goal.reason };
  const { kind, machine } = goal.option;
  if (!machine?.thisMachine) return { state: "pending", kind, reason: waitingReason(machine.host, kind) };
  // A record that another computer sent here only ever fails, with the reason read before its claim, so nothing starts for it.
  if (typeof goal.failure === "string") return { state: "failed", kind, reason: goal.failure };
  const c = context.continuation;
  const reason = kind === "wake" ? wakeReason(context, c) : kind === "resume" ? resumeReason(context, c) : newSessionReason(c);
  return reason === null ? { way: kind } : { state: "failed", kind, reason };
}

// The record's state as this computer reads it now: a lapsed claim counts as pending.
const recordState = (context: any) => effectiveState(context.continuationRecord ?? null);

// A session took the answer, so no continuation starts again for it; the card says who took it, where the person follows up.
const TAKEN_CONTINUE = "A session already took this answer.";
const answerTaken = (context: any) => Boolean(context.asker?.taken) || context.gateRecord?.reason === TAKEN_REASON;

// Continue is unavailable while the answer reaches the asker by itself, before an answer, once the work continued, while another
// computer continues it, and when no way applies on this computer.
function continueUnavailable(context: any) {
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
  // With Goes to targets, Continue is unavailable only while none of them is.
  if (context.targeting?.options) {
    const goal = answerGoal(context, null);
    return goal?.mode === "none" ? `Nothing continues the work from this computer: ${goal.reason}` : null;
  }
  if (!c || chooseWay(context).way === undefined) return `Nothing continues the work from this computer: ${c ? nothingReason(context) : "Prism cannot read how this question continues."}`;
  return null;
}

// The Goes to value of a record's target, which Continue presets while that target is available, else the preset of the targets.
function continuePreset(context: any) {
  const targeting = context.targeting;
  if (!targeting?.options) return null;
  const target = context.continuationRecord?.target ?? null;
  const value = target ? `${target.kind}@${target.machine.id}` : null;
  return targeting.options.some((option: any) => option.value === value && option.reason === null) ? value : targeting.preset;
}

// Continue's Goes to field, for a gate that counts here as the person's own while Continue is available.
function continueFields(context: any) {
  const targeting = context.targeting;
  if (!targeting?.options || continueUnavailable(context) !== null) return [];
  return [choice("goesTo", "Goes to", targeting.options, { required: false, preset: continuePreset(context) })];
}

// Where Continue sends the answer: the picked Goes to target or Continue's preset, or null without targets, where the first way that applies here continues it.
function continueGoal(context: any, value: string | null) {
  if (!context.targeting?.options) return null;
  return answerGoal(context, value ?? continuePreset(context));
}

// Continue's label: Try again after a failure, Send while the answer waits for another computer, and Continue otherwise.
function continueLabel(context: any) {
  const state = recordState(context);
  if (state === "failed") return "Try again";
  const target = context.continuationRecord?.target ?? null;
  if (state === "pending" && target && target.machine.id !== context.machine?.id) return "Send";
  return "Continue";
}

const LOCAL_SYNC = new Set(["no_upstream", "not_a_repository"]);
const CONTINUATION_CHANGED = "The answer's continuation changed since the page read it; read it again.";
const CLAIM_UNREACHABLE = "The record store's remote could not be reached, so this computer did not continue the work; try again once it is reachable.";

/**
 * Confirms this computer's claim on continuing an answer with the record store's remote: "won" without store sync, or when the record
 * that the sync leaves still holds the claim's nonce; "lost" when another write won; and "unreachable" when the remote cannot be
 * reached, after the record that the claim replaced is put back.
 */
async function confirmContinuationClaim(projectRoot: string, key: any, claim: { record: any; previous: any }) {
  const { storeSyncBase } = await import("./store-artifacts.mjs");
  const store = await storeSyncBase(projectRoot).catch(() => null);
  if (!store?.sync) return "won";
  const { syncRecordStoreNow } = await import("./record-store-sync.mjs");
  const status: any = await syncRecordStoreNow(store.base).catch(() => ({ state: "git_failed" }));
  if (LOCAL_SYNC.has(status?.state)) return "won";
  if (status?.state !== "ok" && status?.state !== "conflicts") {
    await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {});
    return "unreachable";
  }
  return (await readContinuation(projectRoot, key))?.nonce === claim.record.nonce ? "won" : "lost";
}

// Whether a claim made now could be confirmed: the store has no sync, has not synced yet, or its last sync reached its remote or needs none.
async function remoteLastReached(projectRoot: string) {
  const { storeSyncBase } = await import("./store-artifacts.mjs");
  const store = await storeSyncBase(projectRoot).catch(() => null);
  if (!store?.sync) return true;
  const { readSyncStatus } = await import("./record-store-sync.mjs");
  const status: any = await readSyncStatus(store.base);
  return !status || LOCAL_SYNC.has(status.state) || status.state === "ok" || status.state === "conflicts";
}

// The id of the history entry of the gate's answer: the continuation record's, else the latest gate.answer entry of the initiative or the approval's own.
function answerEntryOf(context: any) {
  if (context.continuationRecord?.answer) return context.continuationRecord.answer;
  if (context.kind === "gate") {
    const entries = (context.coordination?.state?.history ?? []).filter((item: any) => item?.action === "gate.answer" && item.target === context.reference);
    if (entries.length) return entries.at(-1).id;
  }
  const answer = context.gateRecord.answer;
  return (isRecord(answer) && (typeof answer.entry === "string" ? answer.entry : isRecord(answer.entry) && typeof answer.entry.id === "string" ? answer.entry.id : null)) || context.gate;
}

const GATE_CONTINUE = {
  ...launchBase,
  id: "gate.continue",
  kinds: ["gate", "approval", "note-gate"],
  label: continueLabel,
  group: "Question",
  effect: CONTINUE_EFFECT,
  target: (context: any) => context.reference,
  fields: continueFields,
  revision: (context: any) => context.kind === "approval" ? (context.ambiguous ? null : context.gateRecord.current) : context.kind === "note-gate" ? context.revision : context.coordination.revision,
  unavailable: continueUnavailable,
  unavailableCode: (context: any) => context.ambiguous ? "approval_ambiguous" : "action_unavailable",
  after: () => null,
  async launch({ projectRoot, context, env, input }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv; input: any }) {
    const key = gateKey(context);
    const earlier = context.continuationRecord ?? null;
    // An unavailable target is refused before anything is written; a target on another computer is only recorded for it, with this computer as the one that sent it.
    const goal = continueGoal(context, input?.goesTo ?? null);
    // The claim is written only while the record is still the one this decision read, so a switch or a claim that a sync brought here since is never overwritten.
    const claim = await claimContinuation(projectRoot, key as any, answerEntryOf(context), env, { ...(earlier ? { answeredBy: earlier.answeredBy } : {}), target: goal ? goalTarget(goal) : earlier?.target ?? null, expected: earlier });
    if (!claim) {
      const now = await readContinuation(projectRoot, key as any);
      const reason = liveClaim(now) && now!.machine.id !== context.machine?.id ? `${now!.machine.host} is continuing the work.` : CONTINUATION_CHANGED;
      throw fail("action_unavailable", reason, { reason });
    }
    // A continuation on this computer holds only once the store's remote confirms the claim.
    if (goalRunsHere(goal)) {
      const confirmed = await confirmContinuationClaim(projectRoot, key, claim);
      if (confirmed === "unreachable") throw fail("action_unavailable", CLAIM_UNREACHABLE, { reason: CLAIM_UNREACHABLE });
      if (confirmed === "lost") {
        const winner = await readContinuation(projectRoot, key as any);
        const reason = `${winner?.machine.host ?? "Another computer"} is continuing the work.`;
        throw fail("action_unavailable", reason, { reason });
      }
      // A take that the claim's sync brought here puts the record back as it was, and starts nothing.
      const parsed = parseTarget(context.reference);
      if (parsed && (await takenSince(projectRoot, parsed, env))) {
        await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {});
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
      ...(done.wake ? { wake: done.wake } : {}),
      ...(initiative === null ? { record: false } : {})
    };
  }
};

/**
 * Continues a claimed answer: with a goal, the way its target names, or leaves it waiting for the computer the target names or for
 * the person whose session asked; without one, by the first way that applies on this computer. It writes the record's final state,
 * and answers { continuation: { kind, state, reason, at, machine, launch }, launch, wake }.
 * A way that fails is recorded as failed with why, and never throws, since the answer it continues already stands.
 */
async function continueClaimed({ projectRoot, context, env, claimed, goal, record = null }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv; claimed: any; goal: any; record?: ((outcome: any) => Promise<unknown>) | null }) {
  // A goal that runs on no way of this computer settles without reading how the work continues here.
  const chosen = goal && !goalRunsHere(goal) ? goalWay(context, goal) : !context.continuation ? { state: "none", kind: null, reason: "Prism cannot read how this question continues." } : goal ? goalWay(context, goal) : chooseWay(context);
  let outcome: any;
  if (chosen.way === "wake") outcome = await wakeAsker({ projectRoot, context, env });
  else if (chosen.way === "resume") outcome = await resumeAsker({ context, env });
  else if (chosen.way === "new-session") outcome = await startAnsweredSession({ projectRoot, context, env });
  else outcome = { kind: chosen.kind ?? null, state: chosen.state, reason: chosen.reason, launch: null };
  const at = outcome.wake?.at ?? new Date().toISOString();
  // A goal names its target, also one that a deferred answer took from the read after it; Continue keeps the claimed record's.
  const finished = finishContinuation(projectRoot, gateKey(context) as any, claimed, { state: outcome.state, kind: outcome.kind, reason: outcome.reason, at, ...(goal ? { target: goalTarget(goal) } : {}) }).catch(() => {});
  // The history entry is written beside the record's final state, which names nothing it holds.
  if (record) await Promise.all([finished, record(outcome)]);
  else await finished;
  return {
    continuation: { kind: outcome.kind, state: outcome.state, reason: outcome.reason, at, machine: claimed.machine.host, launch: outcome.launch?.id ?? null },
    launch: outcome.launch ?? null,
    wake: outcome.wake ?? null
  };
}

const failedWay = (kind: string, error: any) => ({ kind, state: "failed", reason: String(error?.message ?? error).slice(0, 300) || "The continuation failed.", launch: null });

// A new session is the initiative's launch, with its run configuration and one-session rule, whose start names the answered gate.
async function startAnsweredSession({ projectRoot, context, env }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv }) {
  try {
    const target = context.continuation.launch.context;
    const host = launchHostOf(target);
    const coordinator = await checkedLaunchChoices(target, host);
    const checkout = await realpath(projectRoot);
    const { launch }: any = await startLaunch({ projectRoot: checkout, initiative: target.initiative, host, coordinator, answeredGate: context.gate, env });
    return { kind: "new-session", state: "started", reason: null, launch };
  } catch (error) {
    return failedWay("new-session", error);
  }
}

// A resume continues the asker itself under its kept id in its kept checkout, as a launched session of this machine.
async function resumeAsker({ context, env }: { context: any; env: NodeJS.ProcessEnv }) {
  try {
    const kept = context.asker.kept;
    const initiative = context.continuation.initiative;
    const resume = { gate: context.gate, initiative, artifact: initiative === null ? context.gateRecord.artifact?.path ?? null : null };
    const { launch }: any = await startAskerResume({ checkout: kept.checkout, host: kept.host, hostSessionId: kept.sessionId, resume, env });
    return { kind: "resume", state: "started", reason: null, launch };
  } catch (error) {
    return failedWay("resume", error);
  }
}

// A wake posts only a pointer to the answer into the asking cloud session, from this checkout; a wake that Claude Code refuses fails with the reason it gave.
async function wakeAsker({ projectRoot, context, env }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv }) {
  try {
    const initiative = context.continuation.initiative;
    const subject = { gate: context.gate, initiative, artifact: initiative === null ? context.gateRecord.artifact?.path ?? null : null };
    const cloud = context.asker.cloudSession;
    if (!isCloudSessionId(cloud)) throw new Error("The session that asked is not a cloud session.");
    const claude = await resolveHost("claude-code", env);
    if (!claude?.available || !claude.command) throw new Error(claude?.reason ?? "Claude Code was not found: no claude executable on PATH.");
    const checkout = await realpath(projectRoot);
    const wake = await sendWake({ command: claude.command, prefix: claude.prefix, cloud, pointer: wakePointer(subject), checkout, env });
    // The card reads this machine's latest wake of the gate; a wake that cannot be kept was still sent, so its result stands.
    await keepGateWake(context.reference, wake, env).catch(() => {});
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
  target: (context: any) => context.reference,
  // The shipped state never decides a stop.
  ownsShipped: true,
  unavailable: (context: any) => (context.running ? null : "The session is not running."),
  after: () => null,
  async launch({ projectRoot, context, env }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv }) {
    const launch = await stopLaunch({ id: context.launch, env });
    // After the initiative shipped, its state is history: the stop request in the launch folder is the stop's only record.
    // A resumed asker of a gate that names no initiative has no initiative history to record the stop in.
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
  target: (context: any) => context.reference,
  ownsShipped: true,
  unavailable: (context: any) => {
    if (context.running) return "The session is running.";
    return context.shipped ? shippedActionReason(context.shipped) : context.resumeReason;
  },
  after: () => null,
  async launch({ projectRoot, context, env }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv }) {
    // A resumed asker of a gate that names no initiative confirms with its gate's resume text, as its first start did.
    const named = context.view.initiative !== null;
    await confirmLaunch({ initiative: context.view.initiative, host: context.view.host, checkout: context.view.checkout, resume: named ? null : context.askerResume, env });
    // The initiative may have shipped while the dialog was open; then nothing starts.
    const shipped = named ? await shippedDecision(projectRoot, context.initiative).catch(() => null) : null;
    if (shipped) throw fail("action_unavailable", shippedActionReason(shipped), { reason: shippedActionReason(shipped) });
    const launch: any = await resumeLaunch({ id: context.launch, env, cause: "person" });
    return { launch, after: { launch: launch.id, run: launch.runs }, initiative: context.initiative, started: launch.id, ...(named ? {} : { record: false }) };
  }
};

// ---- Format migration runs ----

// A run's answer takes one field per point of its question that is open or answered in a group that has not started to continue, named by the point's id,
// and none is required, since the person sends each point on its own; a separate source's removal takes remove alone.
const POINT_TEXT_MAX = 500;
const answerablePoints = (context: any) => questionPoints(context.runRecord).filter((entry: any) => !entry.closed);

const ENTRY_OPTIONS = [
  option("same", "They mean the same", "The target keeps its words, and the source's text counts as kept."),
  option("target", "They differ: keep the target's", "The target's entry stays as it is."),
  option("source", "They differ: take the source's", "The source's text replaces the target's entry.")
];
const CONFLICT_OPTIONS = [option("target", "Keep the target's definition", "The target's entry stays as it is."), option("source", "Take the source's definition", "The source's version replaces the target's entry.")];
const REMOVE_OPTIONS = [option("remove", "Remove the source", "The source file is removed once its file applies, since its statements now live in the target.")];

function pointField({ point, number }: any) {
  const label = `Point ${number}`;
  if (point.kind === "entry") return choice(point.id, label, ENTRY_OPTIONS, { point: point.kind });
  if (point.kind === "conflict") return choice(point.id, label, CONFLICT_OPTIONS, { point: point.kind });
  if (point.kind === "remove-source") return choice(point.id, label, REMOVE_OPTIONS, { point: point.kind });
  return text(point.id, label, POINT_TEXT_MAX, { multiline: point.kind === "leftover", point: point.kind, ...(point.kind === "unknown" ? { allowsUnknown: point.allowsUnknown === true } : {}) });
}

// Each field's value: the point's answer when it has one, and otherwise its recommendation: a leftover's recommended home, an unknown value's recommendation,
// which is the value itself, a choice's recommended option, and remove for a separate source's removal.
function pointValue({ point, answer }: any) {
  if (answer) return point.kind === "entry" || point.kind === "conflict" || point.kind === "remove-source" ? answer.choice ?? null : answer.value ?? null;
  if (point.kind === "entry" || point.kind === "conflict") return recommendedChoice(point.kind, point.recommendation);
  if (point.kind === "remove-source") return "remove";
  return typeof point.recommendation === "string" ? point.recommendation : null;
}

// One point's answer as the run records it, { choice, value }, from the field's value, or a refusal of a value that cannot stand as the point's answer.
function pointAnswer({ point, number }: any, given: any) {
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

const RUN_NOT_ASKING = (record: any) => `The format migration run is ${record.status === "waiting-for-host" ? "waiting for a host" : record.status}, so it asks nothing to answer.`;
const answerRefusal = (record: any) => takesAnswers(record) ? null : RUN_NOT_ASKING(record);

// The refusal of an input that answers a closed point, or accepts the recommendations of a migration without an open point, which comes before the revision is compared.
function closedRefusal(definition: any, context: any, input: any) {
  if (!isRecord(input)) return null;
  const entries = questionPoints(context.runRecord);
  if (definition.id === "migration-run.answer") {
    const closed = entries.find((entry: any) => entry.closed && Object.hasOwn(input, entry.point.id));
    return closed ? { reason: closedReason(closed), point: closed.point.id } : null;
  }
  const migration = (context.runRecord.migrations ?? []).find((item: any) => item.id === input.migration);
  if (!migration) return null;
  const own = entries.filter((entry: any) => entry.point.migration === migration.id);
  if (own.some((entry: any) => entry.open)) return null;
  const closed = own.find((entry: any) => entry.closed);
  return { reason: closed ? closedReason(closed) : `${migration.source.path} holds no open point: each of its points already has an answer.`, point: closed?.point.id ?? null };
}

const MIGRATION_RUN_ANSWER = {
  id: "migration-run.answer",
  kinds: ["migration-run"],
  label: "Send answer",
  group: "Format migration",
  effect: "Records your answer to this one point. Prism applies its file, with the files linked to it, once their last point is answered, and you can change the answer until then.",
  target: (context: any) => context.reference,
  fields: (context: any) => answerablePoints(context).map(pointField),
  value: (context: any) => Object.fromEntries(answerablePoints(context).map((entry: any) => [entry.point.id, pointValue(entry)])),
  // Every answer is recorded, also one that takes the recommendation or repeats the recorded answer.
  stored: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => answerRevision(context.runRecord),
  unavailable: (context: any) => answerRefusal(context.runRecord),
  unavailableCode: () => "run_not_asking",
  after(values: any, context: any) {
    const answers: Record<string, any> = {};
    for (const entry of answerablePoints(context)) {
      const given = values[entry.point.id];
      if (given === null || given === undefined) continue;
      answers[entry.point.id] = pointAnswer(entry, given);
    }
    if (!Object.keys(answers).length) throw invalid(null, "One or more fields named by a point's id.", "Answer at least one point.");
    return answers;
  }
};

// The migrations of a run that hold an open point, whose recommendations the person can accept in one step.
const acceptableMigrations = (context: any) => {
  const open = new Set(questionPoints(context.runRecord).filter((entry: any) => entry.open).map((entry: any) => entry.point.migration));
  return (context.runRecord.migrations ?? []).filter((migration: any) => open.has(migration.id));
};

const MIGRATION_RUN_ACCEPT = {
  id: "migration-run.accept",
  kinds: ["migration-run"],
  label: "Accept Prism's recommendations",
  group: "Format migration",
  effect: "Records Prism's recommendation as your answer to each point of this file that has none yet. Prism applies the file, with the files linked to it, once their last point is answered.",
  target: (context: any) => context.reference,
  fields: (context: any) => [choice("migration", "File", acceptableMigrations(context).map((migration: any) => option(migration.id, migration.source.path)), { required: true })],
  value: () => null,
  stored: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => answerRevision(context.runRecord),
  unavailable: (context: any) => answerRefusal(context.runRecord),
  unavailableCode: () => "run_not_asking",
  // Each open point of the migration takes Prism's recommendation, and a recommendation that cannot stand as its answer refuses the whole step.
  after(values: any, context: any) {
    const answers: Record<string, any> = {};
    for (const entry of questionPoints(context.runRecord).filter((item: any) => item.open && item.point.migration === values.migration)) {
      const recommended = pointValue({ point: entry.point, answer: null });
      try {
        answers[entry.point.id] = pointAnswer(entry, recommended);
      } catch (error: any) {
        throw invalid(entry.point.id, error.accepted, `Prism's recommendation for point ${entry.number} cannot stand as its answer: ${error.message} Answer it on its own.`);
      }
    }
    return answers;
  }
};

// A failed or partly applied run runs again as a new run of the artifacts of its set that still break their format.
const runNotFailed = (context: any) => !RERUNNABLE.has(context.runRecord.status) ? `The format migration run is ${context.runRecord.status === "waiting-for-host" ? "waiting for a host" : context.runRecord.status}, and only a failed or partly applied run runs again.` : context.followed ? "A later format migration run already follows this one." : null;

const MIGRATION_RUN_RERUN = {
  id: "migration-run.rerun",
  kinds: ["migration-run"],
  label: "Run again",
  group: "Format migration",
  effect: "Starts this format migration again for the files of the run that still break their format, apart from every other task.",
  target: (context: any) => context.reference,
  fields: () => [],
  value: () => null,
  stored: () => null,
  context: () => null,
  recommended: () => null,
  confirm: () => ({ field: null, values: [], message: "Prism starts a new run of this format migration on this computer for the files that still break their format." }),
  revision: (context: any) => context.runRecord.endedAt ?? context.runRecord.status,
  unavailable: runNotFailed,
  unavailableCode: () => "run_not_failed",
  after: () => ({ rerun: true })
};

// An answer to one permission request of the session, which this machine's launch folder alone holds, so an answer that reaches the
// machine any other way applies nothing. An approval asks the run's supervisor to show the native dialog every time, whatever the launch
// window, and the supervisor answers the host only after the person allowed that request there; a refusal asks nothing.
const LAUNCH_PERMISSION = {
  ...launchBase,
  id: "launch.permission",
  kinds: ["launch"],
  label: "Answer the permission request",
  effect: "Allows or refuses one permission request of the session; you confirm an approval outside the browser every time, and it allows only that one request.",
  target: (context: any) => context.reference,
  // A shipped initiative's session may still ask, and its requests stay answerable.
  ownsShipped: true,
  // Attention offers it on each request, so the session's own list of actions does not.
  listed: false,
  fields: () => [
    text("request", "Request", 40, { required: true }),
    choice("decision", "Decision", [option("approve", "Allow", "The host does this once, after you confirm outside the browser."), option("refuse", "Refuse", "The host is told that you refused.")], { required: true })
  ],
  unavailable: (context: any) => (context.permissions.length ? null : "The session asks for no permission."),
  unavailableCode: () => "unknown_request",
  after: (values: any) => ({ request: values.request, decision: values.decision }),
  async launch({ projectRoot, context, env, values }: { projectRoot: string; context: any; env: NodeJS.ProcessEnv; values: any }) {
    // An approval only asks the run's supervisor to show the request's dialog, and answers with that dialog's outcome.
    const request = await answerRequest({ env, launch: context.launch, request: values.request, decision: values.decision });
    const shipped = context.initiative === null ? null : await shippedDecision(projectRoot, context.initiative).catch(() => null);
    return { launch: null, after: { decision: values.decision, action: request.action }, initiative: context.initiative, started: null, record: context.initiative !== null && !shipped };
  }
};

// ---- Coding agents ----

// Installing, updating, and removing a registry agent on this computer: each one changes only the review app folder's agents/ folder and
// no shared record, an install and an update ask the person in a native dialog every time before any download, and one runs at a time.
const agentBase = {
  ...launchBase,
  group: "Coding agents",
  kinds: ["agent"],
  target: (context: any) => context.reference,
  after: () => null
};
const ownIntegration = (context: any) => (OWN_INTEGRATION_IDS.has(context.agent) ? OWN_INTEGRATION_REASON : null);
const confirmAgentInstall = (env: NodeJS.ProcessEnv) => (details: any) => confirmInstall({ text: installText(details), env });

const AGENT_INSTALL = {
  ...agentBase,
  id: "agents.install",
  label: "Install",
  effect: "Installs the version that the agent registry lists now into Prism's own folder on this computer, after you confirm it outside the browser; no install script runs.",
  unavailable: (context: any) => {
    if (ownIntegration(context)) return ownIntegration(context);
    if (!context.installed) return null;
    const version = context.installed?.install?.version;
    return `${context.installed?.label ?? context.agent}${version ? ` ${version}` : ""} is installed; update or remove it instead.`;
  },
  async launch({ context, env }: { context: any; env: NodeJS.ProcessEnv }) {
    const installed = await installAgent({ id: context.agent, env, confirm: confirmAgentInstall(env) });
    return { launch: null, after: { agent: installed.id, version: installed.version }, initiative: null, started: null, record: false };
  }
};

const AGENT_UPDATE = {
  ...agentBase,
  id: "agents.update",
  label: "Update",
  effect: "Installs the registry's newer version after you confirm it outside the browser and makes it the one new sessions run; the earlier version stays in use until then, and is removed once no session runs on it.",
  unavailable: (context: any) => ownIntegration(context) ?? (context.present ? null : `${context.agent} is not installed.`),
  async launch({ context, env }: { context: any; env: NodeJS.ProcessEnv }) {
    const updated = await updateAgent({ id: context.agent, env, confirm: confirmAgentInstall(env) });
    return { launch: null, after: { agent: updated.id, version: updated.version, from: updated.from }, initiative: null, started: null, record: false };
  }
};

const AGENT_REMOVE = {
  ...agentBase,
  id: "agents.remove",
  label: "Remove",
  effect: "Removes every installed version of the agent from this computer while no launched session runs on it; it is offered as a host no longer.",
  unavailable: (context: any) => (context.present ? null : `${context.agent} is not installed.`),
  async launch({ context, env }: { context: any; env: NodeJS.ProcessEnv }) {
    const removed = await removeAgent({ id: context.agent, env });
    return { launch: null, after: { agent: removed.id, removed: true }, initiative: null, started: null, record: false };
  }
};

// ---- This computer ----

// The host and model of Prism's own runs, such as the runs that move records to a new format: one choice per computer, kept in the
// review app folder, from the same host reports as a launch's coordinator. Any available host starts each run with Codex and its GPT-6 Luna model
// where Codex lists it, and otherwise on the first host found with a small model, so it takes no provider, model, or effort.
const AUTOMATIC_ONLY_DEFAULTS = "Any available host chooses its model itself.";
// A choice that cannot be read shows no host, so the page offers to store a readable one, and any choice applied over it is stored.
const UNREADABLE_PRISM_RUNS = "The stored choice could not be read, so each run starts on the first host Prism finds with its default model until you apply a host.";
const prismRunsValue = (context: any) => {
  const { state, choice } = context.prismRuns;
  if (state === "unreadable") return { host: null, provider: null, run: { ...HOST_DEFAULT_CHOICE } };
  if (state !== "chosen") return { host: AUTOMATIC, provider: null, run: { ...HOST_DEFAULT_CHOICE } };
  return { host: choice.host, provider: choice.provider, run: { model: choice.model, effort: choice.effort, typed: choice.typed } };
};

const MACHINE_PRISM_RUNS = {
  id: "machine.prismRuns",
  kinds: ["machine"],
  label: "Prism's own runs",
  group: "This computer",
  effect: "Prism's own runs on this computer, such as moving records to a new format, start with this host and model; a run already started keeps its own.",
  target: (context: any) => context.reference,
  fields: (context: any) => [
    choice("host", "Host", [
      { value: AUTOMATIC, label: AUTOMATIC_LABEL, consequence: "Each run starts with Codex and its GPT-6 Luna model where Codex lists it, and otherwise on the first host Prism finds on this computer with a small model.", reason: null },
      ...hostOptions(context, (label) => `${label} runs Prism's own runs.`, { ownRuns: true })
    ], { required: true, ...(context.prismRuns.state === "unreadable" ? { hint: UNREADABLE_PRISM_RUNS } : {}) }),
    field("provider", "run-option", "Provider", { for: "coordinator", option: "provider", hint: PROVIDER_HINT, fixedWhen: { field: "host", values: [AUTOMATIC] } }),
    field("run", "run-choice", "Model", { for: "coordinator", heading: "Model of Prism's own runs", hint: "The model and effort of each run, from what the host reports.", fixedWhen: { field: "host", values: [AUTOMATIC] } })
  ],
  value: prismRunsValue,
  // A change is compared with the value only while that value is stored or is the default of no choice, never an unreadable one.
  stored: (context: any) => (context.prismRuns.state === "unreadable" ? null : prismRunsValue(context)),
  context: () => null,
  recommended: () => null,
  confirm: () => null,
  revision: (context: any) => context.prismRuns.revision,
  unavailable: () => null,
  async after(values: any, context: any) {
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

// ---- Project and workspace settings ----

// The settings screen changes project-wide settings in the record store, and the workspace settings window checks and saves a workspace's whole change at once:
// the name and the project-wide settings in the store, and each repository's code-bound settings, committed and pushed through the clone that Prism keeps of it, never through a checkout.
// Git runs only through settings-clone with arguments Prism builds, and no setting's value ever becomes part of a command line.
const SETTINGS_KINDS = ["settings-project", "settings-workspace"];
const SETTING_VALUE_LIMIT = 20000;
const CHANGES_LIMIT = 200000;
const NO_STORE_REASON = "This workspace has no record store, so each repository keeps its project-wide settings in its own configuration.";
const NO_WORKSPACE = "Only a workspace of the review app has its settings window, which reads and saves its settings through the store and the clones Prism keeps.";

const settingsView = () => import("../review/project-settings-view.mjs");
const workspaceSettings = () => import("../review/workspace-settings.mjs");

// The workspace of the review app whose settings a listing or an apply reads and saves, as the review app hands it over: its store's address, registrations, and clones.
const workspaceAccess = new AsyncLocalStorage<any>();

// The settings a target's key field offers, by key and label in the settings' order.
const keyField = (keys: string[]) => choice("key", "Setting", keys.map((key) => option(key, SETTINGS.find((item) => item.key === key)!.label)), { required: true });
const valueField = () => text("value", "Value", SETTING_VALUE_LIMIT, { multiline: true, hint: "An empty value clears the setting, so its default applies." });
const PROJECT_KEYS = SETTINGS.filter((item) => item.kept === "project").map((item) => item.key);

// What a settings target's actions read: the store revision and whether the workspace has a store, or the workspace's settings access.
async function readSettingsTarget(projectRoot: string, parsed: any, env: NodeJS.ProcessEnv) {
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
  target: (context: any) => context.reference,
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
  revision: (context: any) => context.storeRevision ?? "none",
  unavailable: (context: any) => (context.hasStore ? null : NO_STORE_REASON)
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

// Adding and removing a repository of the workspace, each asking first, since an add clones with this computer's Git credentials and a removal deletes Prism's clone.
const repositoryBase = { ...workspaceBase, workspace: false, repositories: true };
const REPOSITORY_ADD = {
  ...repositoryBase,
  id: "repository.add",
  label: "Add repository",
  effect: "Clones the repository into Prism's own folder with this computer's Git credentials, then registers it in the record store.",
  fields: () => [
    text("address", "Repository address", 2000, { required: true, hint: "The address you would clone it from, HTTPS or SSH. Your own Git access is used, so you must be able to clone it." }),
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

// A settings action's input: exactly the fields it takes, a key among those the target offers, and a value kept as written, the empty value meaning null.
function settingsInput(definition: any, context: any, input: any) {
  const fields = definition.fields(context);
  if (!isRecord(input)) throw invalid(null, `The input maps field names to values: ${fields.map((item: any) => item.name).join(", ") || "none"}.`, "The input must be an object of field values.");
  for (const name of Object.keys(input)) {
    if (!fields.some((item: any) => item.name === name)) throw invalid(name, `The action takes ${fields.map((item: any) => item.name).join(", ") || "no fields"}.`, `The action has no field ${name}.`);
  }
  const key = input.key;
  if (typeof key !== "string" || !SETTINGS.some((item) => item.key === key)) throw fail("setting_unknown", `${typeof key === "string" ? key : "The key"} is not a Prism setting.`, { key: typeof key === "string" ? key : null });
  if (!fields[0].options.some((item: any) => item.value === key)) throw fail("setting_unknown", `${key} cannot be changed here, because it is kept in each repository's configuration.`, { key });
  const value = input.value;
  if (value !== undefined && value !== null && typeof value !== "string") throw invalid("value", "Text.", "Value must be text.");
  if (typeof value === "string" && value.length > SETTING_VALUE_LIMIT) throw invalid("value", `Text of at most ${SETTING_VALUE_LIMIT} characters.`, `Value takes at most ${SETTING_VALUE_LIMIT} characters.`);
  return { key, value: typeof value === "string" && value !== "" ? value : null };
}

// A refusal of the settings modules as an action refusal with its own code, the key, rule, and line it names, and no path of this machine.
function settingsRefusal(error: any) {
  if (error?.name === "ActionError") return error;
  if (error?.name === "ArtifactError" && typeof error.code === "string") return storeRefusal(error);
  if (typeof error?.code !== "string" || !["ProjectSettingsError", "SettingError", "ConfigError", "ComponentError", "ProjectRecordError", "SettingsGitError", "ConversionError"].includes(error.name)) return error;
  const data = error.data ?? {};
  const details: any = {};
  for (const name of ["key", "rule", "line"]) {
    const found = data[name] ?? error[name];
    if (found !== undefined) details[name] = found;
  }
  return fail(error.code, withoutCredentials(error.message), details);
}

/**
 * Apply settings.set: check the revision, availability, and the input, in that order, then change the store's record.
 * Answers { applied, actions, settings }, settings being { diff, commit, branch, pushed, takesEffect }.
 */
async function applySettingsAction({ projectRoot, parsed, definition, read, request, entryOf, env }: { projectRoot: string; parsed: any; definition: any; read: any; request: any; entryOf: any; env: NodeJS.ProcessEnv }) {
  if (definition.workspace) return applyWorkspaceSettings({ projectRoot, definition, read, request, entryOf, env });
  if (definition.repositories) return applyRepositoryChange({ definition, read, request, entryOf });
  const screen = await settingsView();
  const current = view(definition, read);
  if ((request.revision ?? null) !== current.revision) throw fail("stale_revision", "The project-wide settings changed since the page read them.", { current });
  if (!current.available) throw fail("action_unavailable", current.reason, { reason: current.reason, current });
  const values: any = settingsInput(definition, read, request.input);
  const settings: any = { diff: null, commit: null, branch: null, pushed: null, takesEffect: null };
  let before: any = null;
  let after: any = null;
  try {
    const found = SETTINGS.find((item) => item.key === values.key)!;
    const value = checkSetting(found, values.value) as string | string[] | null;
    // The value before is the store record's own, never a Markdown checkout's file value, and null where the record holds none.
    const { record } = await readProjectRecord(read.root);
    if (values.key === "project.tracker.kind" || values.key === "project.tracker.address") {
      const held = storeProjectSettings(record);
      const now = (key: string) => key === values.key ? value : held.find((item) => item.key === key)!.value;
      checkTracker(SETTINGS.find((item) => item.key === "project.tracker.address")!, now("project.tracker.kind"), now("project.tracker.address"));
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

// ---- The workspace settings window's check and save ----

const badRequest = (message: string) => fail("invalid_request", message);
const exactKeys = (value: any, allowed: string[], required: string[] = []) => isRecord(value) && Object.keys(value).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(value, key));
const settingRefused = (repository: string | null, key: string, rule: string, message: string) => fail("setting_invalid", message, { repository, key, rule });
const REPOSITORY_SETTING_KEYS = ["verification", "components"];

/**
 * The changes field read into its form, { workspaceName, project, repositories }, each part only when given: a field, key, repository, or value of another form
 * throws invalid_request, before any value is checked against its rules.
 */
function readChanges(input: any, registered: Set<string>) {
  if (!exactKeys(input, ["changes"], ["changes"])) throw badRequest("The input takes one field, changes, a JSON text of the window's changes.");
  if (typeof input.changes !== "string" || input.changes.length > CHANGES_LIMIT) throw badRequest(`changes is a JSON text of at most ${CHANGES_LIMIT} characters.`);
  let changes: any;
  try { changes = parseStoreJson(input.changes); } catch { throw badRequest("changes is not valid JSON, or nests deeper than Prism reads."); }
  if (!exactKeys(changes, ["workspaceName", "project", "repositories"])) throw badRequest("changes is { workspaceName?, project?, repositories? }.");
  if (changes.workspaceName !== undefined && !(exactKeys(changes.workspaceName, ["revision", "value"], ["revision", "value"]) && typeof changes.workspaceName.revision === "string" && (typeof changes.workspaceName.value === "string" || changes.workspaceName.value === null))) {
    throw badRequest("workspaceName is { revision, value }, value the name as text or null.");
  }
  if (changes.project !== undefined) {
    const project = changes.project;
    if (!exactKeys(project, ["revision", "settings"], ["revision", "settings"]) || typeof project.revision !== "string" || !isRecord(project.settings)) throw badRequest("project is { revision, settings }, settings mapping project-wide keys to values.");
    for (const key of Object.keys(project.settings)) if (!PROJECT_KEYS.includes(key)) throw badRequest(`${key} is not a project-wide setting.`);
  }
  if (changes.repositories !== undefined) {
    if (!Array.isArray(changes.repositories)) throw badRequest("repositories lists { name, revision, settings, convert, push }.");
    const seen = new Set<string>();
    for (const item of changes.repositories) {
      if (!exactKeys(item, ["name", "revision", "settings", "convert", "push"], ["name", "revision", "settings"]) || typeof item.name !== "string" || typeof item.revision !== "string" || !isRecord(item.settings)) {
        throw badRequest("Each repository is { name, revision, settings, convert, push }.");
      }
      if (!registered.has(item.name)) throw badRequest(`The workspace registers no repository ${JSON.stringify(item.name)}.`);
      if (seen.has(item.name)) throw badRequest(`The repository ${item.name} is listed twice.`);
      seen.add(item.name);
      for (const key of Object.keys(item.settings)) if (!REPOSITORY_SETTING_KEYS.includes(key)) throw badRequest(`${key} is not a setting the window changes in a repository.`);
      if (item.convert !== undefined && typeof item.convert !== "boolean") throw badRequest("convert is true or false.");
      if (item.push !== undefined && item.push !== "default" && item.push !== "new-branch") throw badRequest("push is default or new-branch.");
    }
  }
  return {
    workspaceName: changes.workspaceName ?? null,
    project: changes.project ?? null,
    repositories: (changes.repositories ?? []).map((item: any) => ({ name: item.name, revision: item.revision, settings: item.settings, convert: item.convert === true, push: item.push ?? "default" }))
  };
}

// A workspace name as the roadmap keeps it, its spaces folded, the empty name clearing it; a name the roadmap's rule refuses throws setting_invalid.
async function checkedWorkspaceName(value: string | null) {
  const name = (value ?? "").trim().replace(/\s+/g, " ");
  if (!name) return null;
  const problem = workspaceNameProblem(name);
  if (problem) throw settingRefused(null, "workspaceName", "workspace_name", problem.replace("workspaceName", "The workspace name"));
  return name;
}

// The project-wide values checked by their rules, the tracker's address against the kind the settings hold after the change.
function checkedProjectValues(settings: Record<string, unknown>, record: any) {
  const values = new Map<string, any>();
  for (const [key, value] of Object.entries(settings)) {
    try { values.set(key, checkSetting(SETTINGS.find((item) => item.key === key)!, value)); }
    catch (error) {
      if (error?.name !== "SettingError") throw error;
      throw settingRefused(null, error.key, error.rule, error.message);
    }
  }
  if (values.has("project.tracker.kind") || values.has("project.tracker.address")) {
    const held = storeProjectSettings(record);
    const now = (key: string) => values.has(key) ? values.get(key) : held.find((item) => item.key === key)!.value;
    try { checkTracker(SETTINGS.find((item) => item.key === "project.tracker.address")!, now("project.tracker.kind"), now("project.tracker.address")); }
    catch (error) {
      if (error?.name !== "SettingError") throw error;
      throw settingRefused(null, error.key, error.rule, error.message);
    }
  }
  return values;
}

// A repository's values checked by their rules and against the configuration they would produce at its clone's default branch tip, which a check reads without fetching.
async function checkRepositoryValues(access: any, change: any, record: any) {
  const [{ plannedSave, checkedRepositoryValues }, { configurationAt, defaultTip }] = await Promise.all([import("./settings-writes.mjs"), import("./settings-clone.mjs")]);
  const refused = (error: any) => {
    if (error?.name === "SettingError") return settingRefused(change.name, error.key, error.rule, error.message);
    if (error?.name === "ProjectSettingsError" || error?.name === "ComponentError") return settingRefused(change.name, error.data?.key ?? REPOSITORY_SETTING_KEYS.find((key) => Object.hasOwn(change.settings, key)) ?? null, error.code, withoutCredentials(error.message));
    return error;
  };
  try { checkedRepositoryValues(change.settings); } catch (error) { throw refused(error); }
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

// The confirmation that a save holding a repository asks for, naming the repositories and their distinct default branches in the request's order.
async function saveConfirmation(access: any, repositories: any[]) {
  const { defaultTip } = await import("./settings-clone.mjs");
  const branches: string[] = [];
  for (const change of repositories) {
    const clone = await access.clone(change.name);
    const tip = clone ? await defaultTip(clone) : null;
    const branch = tip?.branch ?? "its default branch";
    if (!branches.includes(branch)) branches.push(branch);
  }
  return `Prism commits and pushes the settings of ${repositories.map((change) => change.name).join(", ")} to ${branches.join(", ")} with this computer's Git credentials.`;
}

// The workspace name written to the store's roadmap record as update_roadmap's set_workspace_name writes it, while its revision is still the one the window read:
// saved, or stale_revision when the name changed; a roadmap that moved for another reason meanwhile is read again, a few times at most.
async function saveWorkspaceName(root: string, revision: string, name: string | null, settingsRead: any) {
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

/**
 * Apply settings.check or settings.save of the workspace settings window. Both read the changes' form and check every value first, refusing the whole request
 * with setting_invalid and { repository, key, rule, message } at the first value that breaks a rule. check then answers problems: [] and writes nothing.
 * save asks for confirmation when the request holds a repository, then writes the name and the project-wide settings to the store, each against its own revision,
 * and handles each repository on its own, so one repository's outcome never stops another's. Answers the action result plus problems, or save
 * { workspaceName, project, repositories, takesEffect }.
 */
async function applyWorkspaceSettings({ projectRoot, definition, read, request, entryOf, env }: { projectRoot: string; definition: any; read: any; request: any; entryOf: any; env: NodeJS.ProcessEnv }) {
  const current = view(definition, read);
  if ((request.revision ?? null) !== current.revision) throw fail("stale_revision", "The window's revision is workspace.", { current });
  const access = read.access;
  const registered = new Set<string>((await access.registrations()).keys());
  const changes = readChanges(request.input, registered);
  const settingsRead = await workspaceSettings();
  const project = await settingsRead.projectRecordOf(read.root);
  const name = changes.workspaceName ? await checkedWorkspaceName(changes.workspaceName.value) : null;
  const projectValues = changes.project ? checkedProjectValues(changes.project.settings, project.record) : new Map();
  for (const change of changes.repositories) await checkRepositoryValues(access, change, project.record);
  if (definition.id === "settings.check") return { applied: null, actions: [view(definition, read)], problems: [] };
  if (changes.repositories.length && request.confirmed !== true) {
    const message = await saveConfirmation(access, changes.repositories);
    throw fail("confirmation_required", message, { confirm: { field: null, values: [], message } });
  }
  const save: any = { workspaceName: "unchanged", project: "unchanged", repositories: [], takesEffect: null };
  if (changes.workspaceName) save.workspaceName = await saveWorkspaceName(read.root, changes.workspaceName.revision, name, settingsRead);
  if (changes.project) {
    const expected = changes.project.revision === "none" ? null : changes.project.revision;
    const stored: { key: string; value: any }[] = [...projectValues].map(([key, value]) => ({ key, value }));
    // A kind that is set replaces the legacy system text the record holds, so a cleared kind is not read from that text again.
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
    // A conversion's project-wide values join the store only where it still holds none, as a convert writes them.
    const writeStore = async (stored: { key: string; value: any }[]) => {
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
  // The notice tells when a saved change takes effect, so it comes with every save that changed something, and a save that changed nothing gives none.
  const changed = save.workspaceName === "saved" || save.project === "saved" || save.repositories.some((item: any) => item.outcome === "saved" || item.outcome === "pushed_branch");
  save.takesEffect = changed ? (await settingsView()).SETTINGS_NOTICE : null;
  const applied = await entryOf({ current: { ...current, value: null }, after: { workspaceName: save.workspaceName, project: save.project, repositories: save.repositories.map((item: any) => ({ name: item.name, outcome: item.outcome, commit: item.commit, branch: item.branch })) } }, read);
  return { applied, actions: [view(definition, read)], save };
}

/**
 * Apply repository.add or repository.remove of the workspace settings window: check the input before any Git command, ask for confirmation,
 * then clone and register, or end the registration. An add answers the action result plus repository, the repository's entry of the window's read.
 */
async function applyRepositoryChange({ definition, read, request, entryOf }: { definition: any; read: any; request: any; entryOf: any }) {
  const current = view(definition, read);
  if ((request.revision ?? null) !== current.revision) throw fail("stale_revision", "The window's revision is workspace.", { current });
  const values: any = readInput(current.fields, request.input);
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
    const applied = await entryOf({ current: { ...current, value: null }, after: { repository: name, address } }, read);
    return { applied, actions: [view(definition, read)], repository };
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

/** Every action, in listing order; a later action joins by adding its definition here. */
const ACTIONS = [...SETTING_ACTIONS, LAUNCH_RUN, GATE_ANSWER, APPROVAL_ANSWER, QUESTION_ANSWER, GATE_WITHDRAW, APPROVAL_WITHDRAW, QUESTION_WITHDRAW, GATE_CONTINUE, GATE_ADDRESS, MIGRATION_RUN_ANSWER, MIGRATION_RUN_ACCEPT, MIGRATION_RUN_RERUN, NOTE_WRITE, NOTE_REPLY, NOTE_EDIT, NOTE_ADDRESS, NOTE_REOPEN, NOTE_CONTINUE, INDEX_REBUILD, LAUNCH_STOP, LAUNCH_RESUME, LAUNCH_PERMISSION, AGENT_INSTALL, AGENT_UPDATE, AGENT_REMOVE, MACHINE_PRISM_RUNS, SETTINGS_SET, SETTINGS_CHECK, SETTINGS_SAVE, REPOSITORY_ADD, REPOSITORY_REMOVE];

/** The sentence on when an action's change takes effect, or null for an action the registry does not define. */
export const actionEffect = (id: string) => ACTIONS.find((definition) => definition.id === id)?.effect ?? null;

function view(definition: any, context: any) {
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
    ...(definition.setBy ? { setBy: definition.setBy(context) } : {})
  };
}

const definitionsFor = (kind: any) => ACTIONS.filter((definition) => definition.kinds.includes(kind));

// ---- The default indexer ----

/** One component's indexing status from a checkout's index status: its own entry with declared components, or the status itself without them. */
export function componentIndexingStatus(status: any, component: any) {
  if (!Array.isArray(status?.components)) return status;
  return { state: status.components.find((entry: any) => entry.component === component?.identity)?.state ?? "none" };
}

/**
 * Prism's own indexer, which serves each component's own index: in a repository that declares components, a component's state is its entry in the
 * index status, or none while it has neither an index nor a preparation, and without declared components the root component's state is the status's own.
 */
export const prismIndexer = Object.freeze({
  async status(projectRoot: string, component: any) {
    const [{ readIndexingStatus }, { nativeSemanticRuntime }] = await Promise.all([import("../repository-intelligence/index-status.mjs"), import("../repository-intelligence/native-semantic-runtime.mjs")]);
    return componentIndexingStatus(await readIndexingStatus(projectRoot, [nativeSemanticRuntime.directory]), component);
  },
  async rebuild(projectRoot: string, component: any) {
    const { startIndexRebuild } = await import("../repository-intelligence/background-preparation.mjs");
    void startIndexRebuild(projectRoot, { component: { identity: component.identity, folder: component.folder } });
  }
});

// ---- Listing ----

// The targets whose actions change only this computer's index, settings, or agents, so a store that refuses writes leaves them available.
const LOCAL_TARGET_KINDS = new Set(["index", "machine", "agent"]);

/** The refusal message while the project's record store holds a newer format than this process understands and the target's actions would change it, or null. */
async function storeFormatRefusal(projectRoot: string, parsed: any) {
  if (LOCAL_TARGET_KINDS.has(parsed.kind)) return null;
  const check = await storeFormatOf(projectRoot).catch(() => null);
  return check?.refused ? storeFormatMessage(check) : null;
}

/** The actions that apply to a target: { target, actions }, available or not; reads, when given, answers the record reads that listingReads names, and while the store refuses writes, each store action is unavailable with the refusal as its reason. */
export async function listActions({ projectRoot, target, indexer = prismIndexer, env = process.env, checkouts = null, reads = null, workspace = undefined }: { projectRoot: string; target: string; indexer?: any; env?: NodeJS.ProcessEnv; checkouts?: any; reads?: any; workspace?: any }): Promise<{ target: string; actions: any[] }> {
  // workspace, given by the review app, is the access to a workspace's store and clones that its settings window's actions read and save through.
  if (workspace !== undefined) return workspaceAccess.run(workspace, () => listActions({ projectRoot, target, indexer, env, checkouts, reads }));
  const parsed = parseTarget(target);
  if (!parsed) throw unknownTarget(target);
  const context = await listingReads.run(reads ?? {}, () => readTarget(projectRoot, parsed, indexer, undefined, env, checkouts));
  const refusal = await storeFormatRefusal(projectRoot, parsed);
  const actions = definitionsFor(parsed.kind).filter((definition: any) => definition.listed !== false).map((definition) => view(definition, context));
  return { target, actions: refusal === null ? actions : actions.map((item: any) => ({ ...item, available: false, reason: refusal })) };
}

// ---- Input ----

const optionValues = (item: any) => item.options.map((entry: any) => entry.value);
const invalid = (name: string | null, accepted: any, message: any) => fail("invalid_input", message, { field: name, accepted });

// Reads an input against the fields: every value is a listed option, a text within its limit, or empty as null, and every required field is filled.
// The options are read first, so a field that the chosen options make irrelevant is read as null without a check.
function readInput(fields: any, input: any, ignores: (values: any) => any[] = () => []) {
  if (!isRecord(input)) throw invalid(null, `The input maps field names to values: ${fields.map((item: any) => item.name).join(", ") || "none"}.`, "The input must be an object of field values.");
  const names = new Set(fields.map((item: any) => item.name));
  for (const name of Object.keys(input)) {
    if (!names.has(name)) throw invalid(name, fields.length ? `The action has no field ${name}; its fields are ${fields.map((item: any) => item.name).join(", ")}.` : `The action has no field ${name}; it takes no fields.`, `The action has no field ${name}.`);
  }
  const values: Record<string, any> = {};
  const ordered = [...fields.filter((item: any) => item.kind !== "text"), ...fields.filter((item: any) => item.kind === "text")];
  let ignored: any = null;
  for (const item of ordered) {
    const raw = input[item.name];
    if (item.kind === "run-option" || item.kind === "run-choice") {
      values[item.name] = item.kind === "run-option" ? runOptionInput(item, raw) : runChoiceInput(item, raw);
    } else if (item.kind === "choices") {
      const accepted = optionValues(item);
      if (raw !== undefined && raw !== null && (!Array.isArray(raw) || raw.some((value: unknown) => typeof value !== "string" || !accepted.includes(value)) || new Set(raw).size !== raw.length)) {
        throw invalid(item.name, accepted, `${item.label} must be a list of distinct values among ${accepted.join(", ") || "none"}.`);
      }
      values[item.name] = Array.isArray(raw) && raw.length ? accepted.filter((value: string) => raw.includes(value)) : null;
    } else if (item.kind === "text") {
      ignored ??= new Set(ignores(values));
      if (ignored.has(item.name)) {
        values[item.name] = null;
        continue;
      }
      const accepted = `Text of at most ${item.maxLength} characters.`;
      if (raw !== undefined && raw !== null && typeof raw !== "string") throw invalid(item.name, accepted, `${item.label} must be text.`);
      if (typeof raw === "string" && raw.length > item.maxLength) throw invalid(item.name, accepted, `${item.label} takes at most ${item.maxLength} characters.`);
      values[item.name] = typeof raw === "string" && raw.trim() ? raw.trim() : null;
    } else {
      if (raw === undefined || raw === null || raw === "") {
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
    const required = item.required || (when !== null && when.values.includes(values[when.field] ?? null));
    if (required && values[item.name] === null) {
      throw invalid(item.name, item.kind === "text" ? `Fill in ${item.label}.` : optionValues(item), `Fill in ${item.label}.`);
    }
  }
  return values;
}

// A run option takes a name or null for the host default; whether the host offers it is the action's own check.
function runOptionInput(item: any, raw: any) {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw invalid(item.name, "A name, or null for the host default.", `${item.label} must be a name or the host default.`);
  return raw;
}

// A run choice takes { model, effort, typed } or null for the host default, with null or a missing part as the host's default; an
// agent's choice may also hold the earlier name that its value shows, which the action's own check refuses with its reason.
function runChoiceInput(item: any, raw: any) {
  const accepted = "{ model, effort, typed } with model and effort a name or null and typed true or false, or null for the host default.";
  if (raw === undefined || raw === null) return { model: null, effort: null, typed: false };
  const malformed = () => invalid(item.name, accepted, `${item.label} must be a model, an effort, and whether the model was typed.`);
  const parts = item.for === "agents" ? ["model", "effort", "typed", "earlier"] : ["model", "effort", "typed"];
  if (!isRecord(raw) || Object.keys(raw).some((key) => !parts.includes(key))) throw malformed();
  if (raw.earlier !== undefined && !validEarlierName(raw.earlier)) throw malformed();
  const part = (value: any) => {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string") throw malformed();
    return value;
  };
  if (raw.typed !== undefined && typeof raw.typed !== "boolean") throw malformed();
  return { model: part(raw.model), effort: part(raw.effort), typed: raw.typed === true, ...(raw.earlier === undefined ? {} : { earlier: raw.earlier }) };
}

// ---- Applying ----

// Two values are the same when they hold the same data, whatever order an object's keys were stored in.
function sameValue(left: any, right: any): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => sameValue(item, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
  }
  return left === right;
}

// The author is what the applying checkout's Git configuration claims, with the checkout's label on this host; nothing checks it.
// A note on a store artifact is the store's change, so its author is what the Git configuration of the store's clone claims, or the checkout's where the clone names no user.
async function authorOf(projectRoot: string, { store = false }: any = {}) {
  const clone = store ? await recordStoreOf(projectRoot).then((found) => found.external ? found.base : null, () => null) : null;
  const read = async (where: any, key: any) => {
    const result = await runGit(where, ["config", key]);
    const value = result.ok ? result.text.replace(/\s+/g, " ").trim().slice(0, 200) : "";
    return value || null;
  };
  const where = clone && await read(clone, "user.name") ? clone : projectRoot;
  // A workspace's page without a registered checkout applies its actions in the store's clone, which is the review app's, not a checkout's.
  const checkoutless = await isStoreWithoutCheckout(projectRoot);
  const [name, email, identity] = await Promise.all([read(where, "user.name"), read(where, "user.email"), checkoutless ? { repository: "review app", worktree: null, branch: null, detached: false } : readWorkspaceIdentity(projectRoot)]);
  return { name, email, checkout: checkoutLabel(identity).slice(0, 400) };
}

// Checks one request against a target read: the action, the revision, availability, the input, and confirmation, in that order.
// It answers null for an input equal to the current value, and otherwise the definition, its view, and the value to set.
async function check(definition: any, context: any, { revision, input, confirmed }: { revision: string; input: any; confirmed: any }) {
  const current = view(definition, context);
  if ((revision ?? null) !== current.revision) throw fail("stale_revision", "The record changed since the page read it.", { current });
  if (!current.available) throw fail(definition.unavailableCode?.(context) ?? "action_unavailable", current.reason, { reason: current.reason, current });
  const values = readInput(current.fields, input, definition.ignores ?? (() => []));
  const after = await definition.after(values, context);
  const unchanged = definition.stored ? definition.stored(context) : current.value;
  if (unchanged !== null && sameValue(after, unchanged)) return null;
  // A confirmation that names no field is asked for every change.
  if (current.confirm && (current.confirm.field === null || current.confirm.values.includes(values[current.confirm.field] ?? null)) && confirmed !== true) {
    throw fail("confirmation_required", current.confirm.message, { confirm: current.confirm });
  }
  return { current, after, values };
}

/**
 * Applies one action to a target: { applied, actions }, where applied is the history entry or null for an unchanged value, and actions the target's listing after it;
 * an approval's or a note's result also names its artifact as artifact { path, scope }, since its entry belongs to no initiative, and a note action's result names the note it touched as note.
 */
export async function applyAction(request: { projectRoot: string; target: string; action: any; input: any; revision: string; confirmed: any; via?: string; indexer?: any; env?: NodeJS.ProcessEnv; checkouts?: any; workspace?: any }): Promise<any> {
  if (request.workspace !== undefined) {
    const { workspace, ...rest } = request;
    return workspaceAccess.run(workspace, () => applyAction(rest));
  }
  const parsed = parseTarget(request.target);
  // A withdrawal pressed here sends on the replies that this computer's person held for the gate's answer, on its documents, which it reads before the gate changes;
  // a gate that closes any other way starts nothing, and its held replies reach their sessions as plain deliveries.
  if (parsed && (parsed.kind === "gate" || parsed.kind === "approval" || parsed.kind === "note-gate") && request.action === "gate.withdraw") {
    const gate = await heldGate(request.projectRoot, parsed.reference).catch(() => null);
    const result = await applyActionNow(request);
    const gates = new Set([parsed.reference, ...(gate ? [gate.target] : [])]);
    for (const location of gate?.documents ?? []) await sendWithdrawnHeld(request.projectRoot, location, gates, request.env ?? process.env);
    return result;
  }
  // An answer and a continuation of one gate run one after another on this computer, each reading the gate after the one before it,
  // so a second press, also from another checkout that shares the gate's records, never continues the same answer twice or writes
  // its refusal over the first's started continuation.
  if (parsed && (parsed.kind === "gate" || parsed.kind === "approval" || parsed.kind === "note-gate") && (request.action === "gate.answer" || request.action === "gate.continue")) {
    return serializeContinuation(request.projectRoot, gateKey(parsed) as any, () => applyActionNow(request));
  }
  // A delivery's continuations run one after another in the same way, so a second press reads the delivery that the first left.
  if (parsed?.kind === "note-delivery") return serializeContinuation(request.projectRoot, deliveryKey({ scope: parsed.scope, below: parsed.location, note: parsed.note, reply: parsed.reply, session: parsed.session }), () => applyActionNow(request));
  return applyActionNow(request);
}

async function applyActionNow({ projectRoot, target, action, input, revision, confirmed, via = "review-app", indexer = prismIndexer, env = process.env, checkouts = null }: { projectRoot: string; target: string; action: any; input: any; revision: string; confirmed: any; via?: string; indexer?: any; env?: NodeJS.ProcessEnv; checkouts?: any }) {
  const parsed = parseTarget(target);
  if (!parsed) throw unknownTarget(target);
  // A store that refuses writes refuses a store action before its revision or input is checked, so the page learns why at once and nothing changes.
  const refusal = await storeFormatRefusal(projectRoot, parsed);
  if (refusal !== null) throw fail("store_format_newer", refusal);
  const definition: any = definitionsFor(parsed.kind).find((item) => item.id === action);
  const readOptions = runOptionsReader(projectRoot, env);
  const read = await readTarget(projectRoot, parsed, indexer, undefined, env, checkouts, readOptions);
  if (!definition) throw fail("unknown_action", `The target ${target} has no action ${JSON.stringify(String(action ?? ""))}.`);
  const request = { revision, input, confirmed };
  const entryOf = async (checked: any, context: any) => ({
    id: randomBytes(16).toString("hex"),
    action: definition.id,
    target: checked.current.target,
    before: checked.current.value,
    after: checked.after,
    at: new Date().toISOString(),
    by: await authorOf(projectRoot, { store: parsed.kind === "artifact" || parsed.kind === "note" || parsed.kind === "note-gate" }),
    via: typeof via === "string" && via ? via : "review-app"
  });
  if (definition.settings) return applySettingsAction({ projectRoot, parsed, definition, read, request, entryOf, env });
  if (definition.launch) return applyLaunchAction({ projectRoot, definition, context: read, request, entryOf, env, target, indexer, checkouts });
  if (parsed.kind === "note-delivery") {
    // Continue sends the delivery on the target its Goes to names, or the entry's preset, in this press; it records no history entry, since the delivery's own files say what became of it.
    const checked = await check(definition, read, request);
    const goal = replyGoal(read.entry, checked!.values.goesTo ?? null);
    // A press that wakes, resumes, or starts a session here claims the delivery's continuation first, so a second press, here or on another computer, continues it no more.
    const key = deliveryKey({ scope: parsed.scope, below: parsed.location, note: parsed.note, reply: parsed.reply, session: parsed.session });
    const claim = goal.mode === "target" && goal.option.machine?.thisMachine ? await claimDelivery(projectRoot, key, read, goal.option, env) : null;
    let deliveries: any[];
    try {
      deliveries = await continueSent({
        projectRoot, location: read.artifact.location, path: read.artifact.path, sent: [{ note: parsed.note, reply: parsed.reply, session: parsed.session }],
        goals: new Map([[parsed.session, goal]]), by: await thisParty(env), startNewSession: () => startReplySession(projectRoot, read.entry, env), env
      });
    } catch (error) {
      if (claim) await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {});
      throw error;
    }
    if (claim) await finishDelivery(projectRoot, key, claim.record, goal, deliveries[0]);
    const actions = await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
    return { applied: null, actions, artifact: { path: read.artifact.path, scope: read.artifact.scope }, deliveries };
  }
  let applied = null;
  // This computer's claim on continuing an answer, written before the answer is recorded: { record, previous }, and where the answer goes.
  let claim: any = null;
  let goal: any = null;
  // The ids that a note action touched, { note, reply? }.
  let stored: any = null;
  // How a person's note or reply continued each session it was sent to.
  let deliveries: any[] | null = null;
  if (definition.id === "gate.address") {
    const checked = await check(definition, read, request);
    let addressedTo;
    try {
      addressedTo = parseAddressedTo(checked!.values.to);
    } catch (caught: any) {
      throw fail("invalid_input", caught.message);
    }
    if (addressedTo === null) throw fail("invalid_input", "Choose who this question is addressed to.");
    await setGateAddressedTo(projectRoot, gateKey(parsed) as any, addressedTo);
    return { applied: await entryOf(checked, read), actions: [], addressedTo };
  }
  if (parsed.kind === "approval") {
    // An ambiguous id is refused before any other check, whatever revision and input the request holds.
    if (read.ambiguous) throw fail("approval_ambiguous", read.ambiguous, { reason: read.ambiguous });
    const checked = await check(definition, read, request);
    applied = await entryOf(checked, read);
    const gate = read.gateRecord;
    if (definition.id === "gate.withdraw") {
      // A withdrawal records who withdrew the gate as Git names them, or none when it names no user, since it records no decision on the file.
      await withdrawArtifactApproval(projectRoot, { path: gate.artifact.path, scope: gate.artifact.scope, id: gate.id, by: applied.by.name ? { name: applied.by.name, host: os.hostname() } : null, entry: applied }).catch((error) => {
        if (error?.code === "unknown_gate" || error?.code === "gate_answered") throw unknownTarget(target);
        if (error?.code === "approval_ambiguous") throw fail("approval_ambiguous", error.message, { reason: error.message });
        throw storeRefused(error) ? storeRefusal(error) : error;
      });
      return { applied, actions: [], artifact: { path: gate.artifact.path, scope: gate.artifact.scope } };
    }
    // An approval records who gave it, so a checkout whose Git names no user is refused rather than recording an anonymous one.
    if (!applied.by.name) throw fail("author_unknown", "Git names no user.name for this checkout, so the answer cannot record who approved; set one with git config user.name and answer again.");
    // Where the answer goes is checked before anything is recorded, and the continuation is claimed before the answer is recorded,
    // and an answer that is refused puts the earlier record back.
    goal = definition.id === "gate.answer" ? claimedGoal(read, read.targeting ?? null, checked!.values.goesTo ?? null, await hereOf(read, env)) : null;
    if (continuesHere(read)) claim = await claimContinuation(projectRoot, { gate: parsed.gate }, applied.id, env, { target: goalTarget(goal) });
    // The store update repeats the gate and version checks under the artifact lock, so a change that lands after the read above is refused, never overwritten.
    await answerArtifactApproval(projectRoot, { path: gate.artifact.path, scope: gate.artifact.scope, id: gate.id, choice: checked!.after.choice, note: checked!.after.note, by: { name: applied.by.name, host: os.hostname() }, entry: applied }).catch((error) => {
      if (error?.code === "unknown_gate" || error?.code === "gate_answered") throw unknownTarget(target);
      if (error?.code === "artifact_changed") throw fail("artifact_changed", APPROVAL_CHANGED);
      if (error?.code === "invalid_answer") throw fail("invalid_input", error.message, { field: null });
      if (error?.code === "approval_ambiguous") throw fail("approval_ambiguous", error.message, { reason: error.message });
      // An approval that would leave the file breaking its format conflicts with the file as it is, and the gate stays pending.
      if (error?.code === "artifact_nonconforming") throw fail("artifact_nonconforming", error.message, { reason: error.message, artifacts: error.artifacts });
      throw storeRefused(error) ? storeRefusal(error) : error;
    }).catch(async (error) => {
      if (claim) await restoreContinuation(projectRoot, { gate: parsed.gate }, claim.record, claim.previous).catch(() => {});
      throw error;
    });
  } else if (parsed.kind === "note-gate") {
    const checked = await check(definition, read, request);
    applied = await entryOf(checked, read);
    const withdrawn = definition.id === "gate.withdraw";
    // An answer records who gave it and marks the note addressed by them, so a checkout whose Git names no user is refused rather than recording an anonymous one.
    if (!applied.by.name) throw fail("author_unknown", `Git names no user.name for this checkout, so the ${withdrawn ? "withdrawal" : "answer"} cannot record who gave it; set one with git config user.name and try again.`);
    // Where the answer goes is checked before anything is recorded, and the continuation is claimed before the answer is recorded,
    // and an answer that is refused puts the earlier record back, as an approval's does.
    const key = gateKey(read);
    goal = withdrawn ? null : claimedGoal(read, read.targeting ?? null, checked!.values.goesTo ?? null, await hereOf(read, env));
    if (!withdrawn && continuesHere(read)) claim = await claimContinuation(projectRoot, key as any, applied.id, env, { target: goalTarget(goal) });
    // The store write repeats the gate's state and the note's newest change under the artifact lock, so an answer that lands after the read above is refused, never overwritten.
    const recorded = await answerStoreQuestion(projectRoot, {
      label: parsed.scope, below: parsed.location, id: parsed.gate, choice: withdrawn ? null : checked!.after.choice, note: withdrawn ? null : checked!.after.note,
      withdrawn, by: { name: applied.by.name, host: personHost() }, revision: read.revision
    }).catch((error) => {
      if (error?.code === "unknown_gate" || error?.code === "gate_answered") throw unknownTarget(target);
      if (error?.code === "note_changed") throw fail("stale_revision", "The question changed since the page read it.");
      if (error?.code === "invalid_answer") throw fail("invalid_input", error.message, { field: null });
      if (error?.code === "note_limit") throw fail(error.code, error.message, { reason: error.message });
      throw storeRefused(error) ? storeRefusal(error) : error;
    }).catch(async (error) => {
      if (claim) await restoreContinuation(projectRoot, key as any, claim.record, claim.previous).catch(() => {});
      throw error;
    });
    // The answer's history entry is the one that its change file gives every reader, as a note action's is, and the continuation record names that entry.
    const { initiative: _initiative, artifact: _artifact, ...entry } = recorded.applied;
    applied = entry;
    // An answer that no wait, open asker, or launched asker reads continues its work on this computer in the same request.
    const continued = claim ? await continueAnswer({ projectRoot, parsed, read, claimed: { ...claim.record, answer: entry.id ?? claim.record.answer }, goal, env, indexer, checkouts, readOptions, by: entry.by ?? applied.by, via: entry.via ?? via }) : null;
    const actions = withdrawn ? [] : await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
    return { applied, actions, artifact: { path: read.gateRecord.artifact.path, scope: read.gateRecord.artifact.scope }, note: recorded.note, ...(withdrawn ? {} : { launch: continued?.launch ?? null, continuation: continued?.continuation ?? null }) };
  } else if (parsed.kind === "artifact" || parsed.kind === "note") {
    // Reply and Add note take Goes to beside their fields.
    const takesGoesTo = definition.id === "note.reply" || definition.id === "note.write";
    const { goesTo: goesToRaw, ...fieldInput } = takesGoesTo && isRecord(input) ? input : { goesTo: undefined, ...(isRecord(input) ? input : {}) };
    const checked = await check(definition, read, takesGoesTo && isRecord(input) ? { ...request, input: fieldInput } : request);
    applied = await entryOf(checked, read);
    // A note records who wrote it, so a checkout whose Git names no user is refused rather than storing an anonymous one.
    if (!applied.by.name) throw fail("author_unknown", "Git names no user.name for this checkout, so the note cannot record who wrote it; set one with git config user.name and write again.");
    const { artifact } = read;
    const author = { type: "person", name: applied.by.name, host: personHost() };
    // Where the note or reply goes is decided before it is stored, from the targets of each session it reaches, so a Goes to that names no target it offers stores and starts nothing.
    const entries = new Map<string, any>();
    const goals = new Map<string, ReplyGoal>();
    if (definition.id === "note.reply" || definition.id === "note.write") {
      const chosen: Record<string, string> = goesToInput(goesToRaw);
      const reached = reachedSessions(definition, read, checked!.after);
      for (const holder of Object.keys(chosen)) if (!reached.some((item) => item.holder === holder)) throw notOfferedReply(holder, "The note does not reach that session.");
      for (const { holder, workItem } of reached) {
        const entry = await sessionTargetsOf(projectRoot, holder, { workItem, env, readOptions, document: { location: artifact.location, path: artifact.path ?? null } });
        entries.set(holder, entry);
        goals.set(holder, replyGoal(entry, chosen[holder] ?? null));
      }
    }
    // The store write repeats the artifact's version or the note's newest change under the artifact lock, so a change that lands after the read above is refused as stale.
    const written = await applyPersonNote(projectRoot, {
      location: artifact.location, label: artifact.scope.label, version: parsed.kind === "artifact" ? checked!.after.version : null, revision: parsed.kind === "note" ? artifact.revision : null,
      operation: definition.operation(checked!.after, read), author, itemExists: roadmapHolds(projectRoot)
    }).catch((error) => {
      if (error?.code === "artifact_not_found" || error?.code === "note_unknown") throw unknownTarget(target);
      if (error?.code === "version_conflict" || error?.code === "note_changed") throw fail("stale_revision", parsed.kind === "artifact" ? "The file changed since the page read it." : "The note changed since the page read it.");
      if (NOTE_INPUT_REFUSALS.has(error?.code)) throw fail(error.code, error.message, { field: null });
      if (NOTE_CONFLICTS.has(error?.code)) throw fail(error.code, error.message, { reason: error.message });
      throw storeRefused(error) ? storeRefusal(error) : error;
    });
    stored = written.results[0];
    // A person's own note or reply that was sent to sessions continues each in the same press on its goal, and a session it reached that no goal was decided for, such as one an edit mentions, on its preset;
    // a change that a store sync brings starts nothing.
    if (written.deliveries?.sent.length) {
      for (const { session } of written.deliveries.sent) {
        if (goals.has(session)) continue;
        const entry = await sessionTargetsOf(projectRoot, session, { env, readOptions, document: { location: artifact.location, path: artifact.path ?? null } });
        entries.set(session, entry);
        goals.set(session, replyGoal(entry, null));
      }
      deliveries = await continueSent({
        projectRoot, location: written.deliveries.location, path: written.deliveries.path, sent: written.deliveries.sent, goals, by: await thisParty(env),
        startNewSession: (session: string) => startReplySession(projectRoot, entries.get(session), env), env
      });
      await recordContinued(projectRoot, artifact.scope, written.deliveries.location, deliveries, goals, env);
    }
    // The note action's history entry is the one that its change file gives every reader, so Recent changes lists it alike on this page, after a reload, and in every checkout that sees the artifact.
    const { initiative: _initiative, artifact: _artifact, ...entry } = written.applied;
    applied = entry;
  } else if (parsed.kind === "migration-run") {
    // A run's state refuses an answer or a rerun before the page's revision is compared, so an answered run reads as answered whatever the page last saw,
    // and so does an answer to a point whose file already continues or ended.
    const reason = definition.unavailable(read);
    if (reason) throw fail(definition.unavailableCode(read), reason, { reason });
    const answering = definition.id === "migration-run.answer" || definition.id === "migration-run.accept";
    const closed = answering ? closedRefusal(definition, read, input) : null;
    if (closed) throw fail("answer_closed", closed.reason, closed);
    const checked = await check(definition, read, request);
    applied = await entryOf(checked, read);
    // An answer records who gave it, so a checkout whose Git names no user is refused rather than recording an anonymous one.
    if (!applied.by.name) throw fail("author_unknown", "Git names no user.name for this checkout, so the answer cannot record who gave it; set one with git config user.name and answer again.");
    const runRefusal = (error: any) => {
      if (["run_not_asking", "answer_closed", "run_not_failed", "migration_run_conforming", "migration_run_closed"].includes(error?.code)) throw fail(error.code, error.message, { reason: error.message });
      if (error?.code === "stale_revision") throw fail("stale_revision", "The run's answers changed since the page read them.");
      if (error?.code === "invalid_input") throw fail("invalid_input", error.message, { field: error.point ?? null });
      if (error?.code === "migration_run_unknown") throw unknownTarget(target);
      throw typeof error?.code === "string" && error.name === "FormatMigrationError" ? storeRefusal(error) : error;
    };
    if (answering) {
      const by = { name: applied.by.name, email: applied.by.email, checkout: applied.by.checkout };
      const accepted = definition.id === "migration-run.accept";
      const answers = Object.fromEntries(Object.entries<any>(checked!.after).map(([id, answer]) => [id, { ...answer, by, at: applied!.at, accepted }]));
      // The record's lock repeats the asking, closed, and revision checks, so an answer that lands after the read above is refused, never overwritten.
      const { continued } = await answerMigrationRun(projectRoot, parsed.run, answers, { revision: checked!.current.revision }).catch(runRefusal);
      // Only an answer that started a group's continuation continues the run. The answer is recorded and its group already continues,
      // so a continuation that cannot start fails the continuing groups with why, and the answer still succeeds rather than telling the page that it was lost.
      if (continued) {
        await continueMigrationRun(projectRoot, parsed.run, { env }).catch(async (error: any) => {
          if (error?.code === "migration_run_closed") return;
          await failContinuation(projectRoot, parsed.run, error?.message || String(error)).catch(() => {});
        });
      }
    } else {
      await rerunMigration(projectRoot, parsed.run, { name: applied.by.name, email: applied.by.email }, { env }).catch(runRefusal);
      // The new run's session launches apart from the call; the action waits for it to start, as continuing a run does, so nothing of the launch lands after the response.
      await settledRunLaunches(await realpath(projectRoot));
    }
  } else if (parsed.kind === "machine") {
    // The write repeats the revision check under the file's lock, so a change that lands after the read above is refused as stale.
    const checked = await check(definition, read, request);
    if (checked) {
      applied = await entryOf(checked, read);
      const { host, provider, run } = checked.after;
      await writePrismRunsChoice({ choice: { host, provider, ...run }, by: applied.by.name ?? applied.by.checkout, revision: read.prismRuns.revision, env }).catch(async (error) => {
        if (error instanceof PrismRunsError && error.code === "not_a_file") throw fail("invalid_input", error.message, { field: null });
        if (error instanceof PrismRunsError && error.code === "stale_revision") {
          const current = view(definition, await readTarget(projectRoot, parsed, indexer, undefined, env, checkouts, readOptions));
          throw fail("stale_revision", "The choice changed since the page read it.", { current });
        }
        throw error;
      });
    }
  } else if (parsed.kind === "index") {
    const checked = await check(definition, read, request);
    if (checked) {
      applied = await entryOf(checked, read);
      // The rebuild and its history entry belong to the checkout that indexes the component.
      await indexer.rebuild(read.component.root, read.component);
      await appendIndexHistory(read.component.root, applied);
    }
  } else {
    // The checks repeat under the state lock on the state it holds, so a change that lands between the read above and the write is never overwritten.
    // guard, which a work item's kill passes, refuses an answer under the state's lock before anything is recorded.
    const record = async (guard?: (after: any, coordination: any) => Promise<void>) => (await recordPersonAction({ projectRoot, initiative: parsed.initiative, prepare: async (coordination: any) => {
      const context = await readTarget(projectRoot, parsed, indexer, coordination, env, checkouts, readOptions);
      // Where an answer can go is read with the page's listing, outside the state lock, so the answer is checked against the same targets.
      if (definition.id === "gate.answer") context.targeting = read.targeting ?? null;
      const checked = await check(definition, context, request);
      if (!checked) return null;
      if (guard) await guard(checked.after, coordination);
      // An unavailable target is refused before anything is recorded, and whose the gate is comes from this read, which decides the claim.
      if (definition.id === "gate.answer") goal = claimedGoal(context, read.targeting ?? null, checked.values.goesTo ?? null, await hereOf(context, env));
      const entry = await entryOf(checked, context);
      // The continuation is claimed before the answer is recorded; the first claim keeps the record it replaced, so a refusal puts that back.
      if (definition.id === "gate.answer" && continuesHere(context)) {
        const claimed = (await claimContinuation(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, entry.id, env, { target: goalTarget(goal) }))!;
        claim = { record: claimed.record, previous: claim ? claim.previous : claimed.previous };
      }
      return { entry, ...definition.change(context, checked.after) };
    }, env })).entry;
    // An answer to a work item's question is recorded on the question in the same action, so the shaping record holds what the person said,
    // and an answer to a work item's ready, merge, split, or kill gate applies its proposal in the same action, so no agent applies a choice the person did not make;
    // an answer to a kill's gates that withdraws or declines an artifact still in use, or kills before every artifact is answered or without a reason, is refused and records nothing.
    try {
      applied = parsed.kind === "gate" && definition.id === "gate.answer"
        ? await recordWorkItemAnswer({ projectRoot, item: parsed.initiative, gate: parsed.gate, write: record })
        : await record();
    } catch (error) {
      if (claim) await restoreContinuation(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, claim.record, claim.previous).catch(() => {});
      throw error;
    }
    // An answer that changed nothing records nothing, so its claim goes back too.
    if (claim && !applied) {
      await restoreContinuation(projectRoot, { initiative: parsed.initiative, gate: parsed.gate }, claim.record, claim.previous).catch(() => {});
      claim = null;
    }
    // The person's change of autonomy records who set it, with the action's history entry and author, beside the state; the action stands
    // where the entry cannot be written, and who set autonomy then reads from the person's mark that the state keeps.
    if (definition.id === "initiative.autonomy" && applied) await appendAutonomyEntry(projectRoot, parsed.initiative, reviewAppAutonomyEntry(applied, machineLabel()), { strict: false });
  }
  // An answer that no wait, open asker, or launched asker reads continues its work on this computer in the same request.
  const continued = claim && applied ? await continueAnswer({ projectRoot, parsed, read, claimed: claim.record, goal, env, indexer, checkouts, readOptions, by: applied.by, via: applied.via }) : null;
  // An answered approval gate leaves its artifact's pending gates, so its target has no actions left, and the result names the artifact the answer applied to.
  if (parsed.kind === "approval") {
    return { applied, actions: [], artifact: { path: read.gateRecord.artifact.path, scope: read.gateRecord.artifact.scope }, ...(definition.id === "gate.answer" ? { launch: continued?.launch ?? null, continuation: continued?.continuation ?? null } : {}) };
  }
  // A note leaves its artifact unchanged, so the target lists its actions again, and the result names the artifact and the note it wrote.
  if (parsed.kind === "artifact" || parsed.kind === "note") {
    const actions = parsed.kind === "artifact" ? [view(definition, read)] : await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
    return { applied, actions, artifact: { path: read.artifact.path, ...(read.artifact.path === null ? { location: read.artifact.location } : {}), scope: read.artifact.scope }, note: stored.note, ...(deliveries ? { deliveries } : {}) };
  }
  // A withdrawn gate leaves the pending gates, so its target has no actions left.
  if (definition.id === "gate.withdraw") return { applied, actions: [] };
  const actions = (await listActions({ projectRoot, target, indexer, env, checkouts })).actions;
  // An answer to a gate that a launched session of this machine asked is recorded for that session, which it may resume.
  if (parsed.kind === "gate") {
    const asked = applied ? await answerLaunchGate({ projectRoot, initiative: parsed.initiative, gate: parsed.gate, entry: applied.id, env }).catch(() => null) : null;
    return { applied, actions, launch: asked ?? continued?.launch ?? null, ...(definition.id === "gate.answer" ? { continuation: continued?.continuation ?? null } : {}) };
  }
  return { applied, actions };
}

// The history entry that a continuation which starts, sends, or fails adds to the gate's initiative, naming no session id.
function continueHistory({ projectRoot, reference, initiative, by, via }: { projectRoot: string; reference: string; initiative: string | null; by: any; via: string }) {
  return async (outcome: any) => {
    if (initiative === null || !["delivered", "started", "failed"].includes(outcome.state)) return;
    const entry = { id: randomBytes(16).toString("hex"), action: "gate.continue", target: reference, before: null, after: { continuation: outcome.kind, state: outcome.state, launch: outcome.launch?.id ?? null }, at: new Date().toISOString(), by, via };
    // The continuation already took effect, so a history entry that cannot be recorded leaves it as it is.
    await recordPersonAction({ projectRoot, initiative, prepare: async () => ({ entry }) }).catch(() => {});
  };
}

/**
 * Continues an answer that waits for this computer, as its review app does each time it lists Attention and after each store sync:
 * the answered gate's record must count as pending, name this computer as its target, and have been sent by this computer by its
 * machine id or Claude account, while no wait holds the gate and its asker is neither open nor launched. It continues with the
 * target's kind alone, after a claim that the store's remote confirms, and a kind that does not apply here fails with its reason.
 * A record that another computer sent starts nothing here. Answers the continuation, or null where nothing continued.
 */
export async function continueTargeted({ projectRoot, reference, env = process.env }: { projectRoot: string; reference: string; env?: NodeJS.ProcessEnv }) {
  const parsed = parseTarget(reference);
  if (!parsed || (parsed.kind !== "gate" && parsed.kind !== "approval" && parsed.kind !== "note-gate")) return null;
  const key: any = gateKey(parsed);
  return serializeContinuation(projectRoot, key, async () => {
    const context: any = await readTarget(projectRoot, parsed, prismIndexer, undefined, env).catch(() => null);
    if (!context?.gateRecord?.answer || !context.machine || !context.continuation) return null;
    // An answer that a session already took continues no more, as Continue refuses it, and its record stays as it is.
    if (answerTaken(context)) return null;
    const record = context.continuationRecord ?? null;
    if (!record?.target || effectiveState(record) !== "pending" || record.target.machine.id !== context.machine.id || !continuesHere(context)) return null;
    const kind = record.target.kind;
    const c = context.continuation;
    const reason = kind === "wake" ? wakeReason(context, c) : kind === "resume" ? resumeReason(context, c) : newSessionReason(c);
    // Only an answer that one of the person's computers sent starts anything here; any record whose kind does not apply here fails with why.
    const sentHere = partyIsHere(record.sentBy, { machineId: context.machine.id, account: await thisClaudeAccount(env).catch(() => null) });
    if (!sentHere && reason === null) return null;
    // The remote confirms every claim, so while the store's last sync could not reach it a look claims nothing and writes nothing;
    // its next look after a sync that reaches the remote claims again.
    if (!(await remoteLastReached(projectRoot))) return null;
    // A record that changed since this read, such as a switch to another computer or another computer's claim that a sync brought, is left as it is.
    const claim = await claimContinuation(projectRoot, key, record.answer, env, { target: record.target, answeredBy: record.answeredBy, sentBy: record.sentBy, expected: record });
    if (!claim || (await confirmContinuationClaim(projectRoot, key, claim)) !== "won") return null;
    // A take that a sync brought here since the read puts the record back as it was, and starts nothing.
    if (await takenSince(projectRoot, parsed, env)) {
      await restoreContinuation(projectRoot, key, claim.record, claim.previous).catch(() => {});
      return null;
    }
    const goal = { mode: "target", option: { kind, machine: { id: record.target.machine.id, host: record.target.machine.host, thisMachine: true } }, ...(sentHere ? {} : { failure: reason }) };
    const history = continueHistory({ projectRoot, reference: context.reference, initiative: c.initiative ?? null, by: await authorOf(projectRoot), via: "review-app" });
    return (await continueClaimed({ projectRoot, context, env, claimed: claim.record, goal, record: history })).continuation;
  });
}

// Whether the gate's answer is taken as it reads now; a read that fails leaves the continuation to the way it already chose.
async function takenSince(projectRoot: string, parsed: any, env: NodeJS.ProcessEnv) {
  const again: any = await readTarget(projectRoot, parsed, prismIndexer, undefined, env).catch(() => null);
  return again ? answerTaken(again) : false;
}

// Continues an answer that this computer claimed: the gate is read again with its answer, the continuation runs, and each one that
// starts, sends, or fails adds a gate.continue entry to the history of the gate's initiative, which names no session id.
// readAgain reads the gate after the answer, readTarget unless a caller names another.
export async function continueAnswer({ projectRoot, parsed, read, claimed, goal, env, indexer, checkouts, readOptions, by, via, readAgain = readTarget }: any) {
  let context: any;
  let unread: any = null;
  if (!goalRunsHere(goal)) {
    // A goal that runs on another computer, or for the person whose session asked, or nowhere, needs no read of the gate after the answer.
    context = { kind: parsed.kind, reference: parsed.reference, initiative: parsed.kind === "gate" ? parsed.initiative : undefined, gate: parsed.gate, continuation: read.continuation ?? null };
  } else if (parsed.kind === "approval" || parsed.kind === "note-gate") {
    // An answered approval leaves its pending gates, and an answered question stays a target only while its asker or continuation is recorded,
    // so its read before the answer, with the answer, is what the continuation reads.
    context = { ...read, gateRecord: { ...read.gateRecord, answer: read.gateRecord.answer ?? { entry: claimed.answer } } };
  } else {
    context = await readAgain(projectRoot, parsed, indexer, undefined, env, checkouts, readOptions).catch((error: any) => {
      unread = error;
      return null;
    });
  }
  const initiative = context ? context.continuation?.initiative ?? null : parsed.initiative;
  const record = continueHistory({ projectRoot, reference: parsed.reference, initiative, by, via });
  // A gate that cannot be read again after its answer continues by no way, so its claim finishes as failed with why, which Try again retries.
  if (!context) return finishUnread({ projectRoot, key: gateKey(parsed), claimed, error: unread, record });
  return continueClaimed({ projectRoot, context, env, claimed, goal: settledGoal(context, goal), record });
}

async function finishUnread({ projectRoot, key, claimed, error, record }: any) {
  const detail = withoutCredentials(String(error?.message ?? error ?? "")).trim();
  const reason = `Prism could not read the question again after the answer${detail ? `: ${detail}` : "."}`.slice(0, 300);
  const outcome = { kind: null, state: "failed", reason, launch: null };
  const at = new Date().toISOString();
  await Promise.all([finishContinuation(projectRoot, key, claimed, { state: "failed", kind: null, reason, at }).catch(() => {}), record(outcome)]);
  return { continuation: { kind: null, state: "failed", reason, at, machine: claimed.machine.host, launch: null }, launch: null, wake: null };
}

// A launched session's refusal answers as an action refusal with its own code and message.
const launchRefusal = (error: any) => (error instanceof LaunchError ? fail(error.code, error.message) : error);

/** The warning a sent wake answers with when its history entry cannot be recorded, without any credential a store's remote URL carries. */
export function wakeHistoryWarning(error: any): string {
  return withoutCredentials(`The wake was sent, but Prism could not record it in the initiative's history: ${String(error?.message ?? error)}`);
}

// Applies a launch, stop, or resume: the common checks, then the action's own step, which confirms outside the page where it starts a
// session, and only once that took effect the history entry, which names the launch id and never the host session id.
async function applyLaunchAction({ projectRoot, definition, context, request, entryOf, env, target, indexer, checkouts = null }: { projectRoot: string; definition: any; context: any; request: any; entryOf: any; env: NodeJS.ProcessEnv; target: string; indexer: any; checkouts?: any }) {
  const checked = await check(definition, context, request);
  let outcome;
  try {
    outcome = await definition.launch({ projectRoot, context, env, values: checked?.after ?? null, input: checked?.values ?? null });
  } catch (error) {
    throw launchRefusal(error);
  }
  const entry = await entryOf({ ...checked, after: outcome.after }, context);
  const wake = { ...(outcome.wake === undefined ? {} : { wake: outcome.wake }), ...(outcome.continuation === undefined ? {} : { continuation: outcome.continuation }) };
  if (outcome.record === false) return { applied: entry, actions: (await listActions({ projectRoot, target, indexer, env, checkouts })).actions, launch: outcome.launch, ...wake };
  try {
    await recordPersonAction({ projectRoot, initiative: outcome.initiative, prepare: async () => ({ entry }), env });
  } catch (error: any) {
    // A wake already posted its turn and cannot be taken back, so its result stands and the missing history entry is only a warning;
    // answering with an error would invite the person to wake the session again and post a second turn.
    if (outcome.wake !== undefined || (outcome.continuation !== undefined && !outcome.started)) {
      const actions = await listActions({ projectRoot, target, indexer, env, checkouts }).then((listed) => listed.actions, () => []);
      // No entry was written, so none is named.
      return { applied: null, actions, launch: outcome.launch, ...wake, warnings: [wakeHistoryWarning(error)] };
    }
    // A launch or resume that cannot be recorded does not stay started.
    if (outcome.started) await stopLaunch({ id: outcome.started, env }).catch(() => {});
    throw error;
  }
  return { applied: entry, actions: (await listActions({ projectRoot, target, indexer, env, checkouts })).actions, launch: outcome.launch, ...wake };
}
