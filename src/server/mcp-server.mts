import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import os from "node:os";
import { jsonLine, readJsonLines } from "./json-lines.mjs";
import { pluginURL } from "./plugin-root.mjs";
import { tools } from "./mcp-tools.mjs";
import { mcpIo } from "./mcp-io.mjs";
import { COMMAND_ENVIRONMENT_METHOD, personalContext, setSessionCommandEnvironment } from "./machine-environment.mjs";
import { errorFields, log, startProcessLog } from "./log.mjs";
import { assertInput } from "./workflow/artifact-schema.mjs";
import { CONSERVATION_TOOLS, callConservationTool } from "./conservation/conservation-tools.mjs";
import { conservationStore } from "./conservation/conservation-store.mjs";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { COMMENTS_PER_ARTIFACT_MAX, finishUnfinishedMoves, heldInOf, nameToolCallRoot, outsideToolCall, recordStoreOf, recordStoreSummary, refuseStoreWrites, restoreMigrationReports, storeFormatOf, takeMigrationReports, toolCallContext, withToolCall } from "./workflow/record-store.mjs";
import { codexTurnMetadata } from "./workflow/codex-turn-metadata.mjs";
import { storeFormatErrorData, storeFormatMessage } from "./workflow/store-format.mjs";
import { REPOSITORY_REFUSALS } from "./workflow/repository-names.mjs";
import { runOnceRegistrationSettles } from "./workflow/registration-wait.mjs";
import { confirmSavedConflicts, markHeldInNamed, releaseSavedConflicts, runGit, TAKE_SAVED_NOTE, takeSavedConflicts } from "./workflow/record-store-sync.mjs";
import { callHarness, callIsMainAgent, callSessionId, claimClient, claimHolder, clientOwnName, configureClaims, harnessName, heldClaims, holderOf, withCallFacts, withCallSession, withCallSessionHolder, withClaimAgent } from "./workflow/slice-claims.mjs";
import { agreedHarness, codexSessionSeen, harnessLabel } from "./session/agent-harnesses.mjs";
import { launchHost } from "./session/launched-sessions.mjs";
import { readAgentModel, writeAgentModel } from "./session/agent-models.mjs";
import { planRepositoryContext } from "./repository-intelligence/repository-intelligence.mjs";
import {
  listRepositoryIntelligenceProviders,
  RepositoryIntelligenceSelectionError,
  withNativeSemanticCapabilities,
  withRepositoryIntelligence
} from "./repository-intelligence/repository-intelligence-providers.mjs";
import {
  createActiveSessionCapacityRequest,
  evaluateActiveRepositoryFit,
  evaluateRepositoryFit,
  resolveActiveSessionCapacity,
  resolveSessionCapacity
} from "./session/session-capacity.mjs";
import { summarizeSessionConsumption } from "./session/session-trace-store.mjs";
import { readInitiativeRecordRunTotals, readReviewRunTotals } from "./session/run-totals.mjs";
import { appendDecision, readDecisionHistory, setDecisionRecording } from "./workflow/decision-history.mjs";
import { listArtifacts } from "./review/review-server.mjs";
import { createReviewServerPool } from "./review/review-server-pool.mjs";
import { opensAtStart } from "./review/open-at-start.mjs";
import { PersonalSettingsError, readPersonalSettings, updatePersonalSettings } from "./workflow/personal-settings.mjs";
import { ProjectSettingsError, readProjectSettings, updateProjectSettings } from "./workflow/project-settings.mjs";
import { readComponents } from "./workflow/components.mjs";
import { dependencyNotice } from "./workflow/dependency-notices.mjs";
import { readWorkflowConfig } from "./workflow/workflow-config.mjs";
import { SettingError } from "./workflow/setting-rules.mjs";
import { ConfigError } from "./workflow/yaml-config.mjs";
import { reviewAppDirectory, reviewAppDisabled } from "./review/review-app-discovery.mjs";
import { agentHostSettings } from "./review/review-app-client.mjs";
import { checkpointPause, effectiveSettings, readCoordinationState, updateCoordinationState, validateCoordinationState, withAnswerNotes } from "./workflow/state.mjs";
import { historyMarksText, shippedHistory } from "./workflow/shipped-history.mjs";
import { InitiativeError, claimedByUpdate, getInitiative, initiativeAcknowledgement, initiativeWork, readInitiative, requireClaimedWork, updateInitiative } from "./workflow/initiative.mjs";
import { RoadmapError, getRoadmap, readRoadmapRecord, roadmapAcknowledgement, updateRoadmap } from "./workflow/roadmap.mjs";
import { artifactAtLocation, getArtifact, updateArtifact, updateNotes } from "./workflow/store-artifacts.mjs";
import { WorkItemError, getWorkItem, updateWorkItem } from "./workflow/work-items.mjs";
import { savedComment } from "./workflow/artifact-comments.mjs";
import { keptExplanation, shownPath } from "./workflow/artifact-migration.mjs";
import { ARTIFACT_MIGRATIONS, STORE_NAME_BYTES_MAX, STORE_PATH_BYTES_MAX } from "./workflow/artifact-paths.mjs";
import { forgetAskedGates, recordAskedGates } from "./workflow/approval-deliveries.mjs";
import { VERIFY_SLICE_SCHEMA, cancelVerifications, verificationBrief, verifySlice } from "./workflow/verification.mjs";
import { configureRecordSync, gitTimeoutMs, handOffRecordSyncs, recordSyncsEnded } from "./workflow/record-store-sync.mjs";
import { stopClaimRenewals } from "./workflow/slice-claims.mjs";
import { managedStoresDirectory } from "./workflow/remote-url.mjs";
import { updateDesignView } from "./workflow/design-view.mjs";
import { getTestCommands, recordTestCommand } from "./workflow/test-commands.mjs";
import { ArtifactCheckError, checkArtifacts } from "./workflow/artifact-check.mjs";
import { reportFormatFinding } from "./workflow/format-findings.mjs";
import { ArtifactCitationError } from "./workflow/artifact-citations.mjs";
import { proposeMigration } from "./workflow/format-migrations.mjs";
import { failMigrationRun, finishMigrationRun, getMigrationRun, launchRunSession, setRunLauncher } from "./workflow/migration-runs.mjs";
import { listedMcpTools, migrationProjectOf, migrationScopeOf, scopedCheckoutArtifact, scopedProjectRoot, scopeRefusal, scopedTools } from "./workflow/migration-scope.mjs";
import { DEFAULT_WAIT_MINUTES, HOLD_LEASE_MS, HOOK_WAIT_MINUTES, answerText, changedText, notedText, peekWithdrawn, waitForUserGates, withdrawnText } from "./workflow/gate-wait.mjs";
import { coordinationResolutions } from "./workflow/gate-resolutions.mjs";
import { claimedItems, deliveredText, DELIVERY_HOLD, HOW, holdDeliveries, withAnswerReader } from "./workflow/note-deliveries.mjs";
import { endGateWait, keptSettingsText, personChangesText, rememberAskedGates, startGateWait, takePersonChanges } from "./workflow/change-notices.mjs";
import { callAgent, callAgentRole, claimAntigravityCallTicket, currentAntigravityCallTicket, currentCallAgent, toolUseRecorded, withAntigravityCallTicket, withCallAgent } from "./workflow/call-agent.mjs";
import { recordWaitRequest, waitRequestPending } from "./workflow/gate-wait-requests.mjs";
import { nativeSemanticRuntime } from "./repository-intelligence/native-semantic-runtime.mjs";
import { acpLaunch, acpToken, markToolsListed, unmarkToolsListed } from "./session/options-read-marker.mjs";
import { getSkill, SkillFileError } from "./workflow/skill-files.mjs";
import { HOSTS } from "./session/launch-hosts.mjs";
import { environmentSessionLink } from "./session/session-links.mjs";
import { LAUNCH_ID_PATTERN } from "./session/launch-records.mjs";
import { currentGateAsker, withGateAsker } from "./workflow/gate-askers.mjs";
import { answeredKey, callTaker, TAKEN_NOTE, takeGateAnswers, untakenAnswers } from "./workflow/gate-takes.mjs";
import { RUN_KINDS } from "./session/run-options.mjs";
import { startBackgroundPreparation } from "./repository-intelligence/background-preparation.mjs";
import { NATIVE_INTELLIGENCE_TOOLS, findSameNameUnits, findSharedDependencies, findSharedLiterals, prepareNativeProvider, reportCohesionClusters, reportComplexUnits, reportModuleInterfaces, searchRepositoryConcepts } from "./repository-intelligence/semantic-native-provider.mjs";
import { readActiveCliCallById, type ActiveCliCallRecord } from "./workflow/cli-call-context.mjs";

const cliCallStorage = new AsyncLocalStorage<ActiveCliCallRecord | null>();
const currentCliCall = () => cliCallStorage.getStore() ?? null;
// A launched run's server learns its launch from PRISM_LAUNCH, which an ACP agent may drop when it starts the server with its own
// environment; the launch in the server's arguments then names it, so the run's gates and its result still reach its launch.
if (!process.env.PRISM_LAUNCH && acpLaunch()) process.env.PRISM_LAUNCH = acpLaunch()!;

// PRISM_REVIEW_APP=off keeps this session on its own review server, as tests and plugin checkouts under development need.
const reviewServers = createReviewServerPool(reviewAppDisabled() ? {} : { app: { directory: reviewAppDirectory(), evidenceDirectory: conservationStore.directory, intelligenceDirectory: nativeSemanticRuntime.directory, recordStoreDirectory: managedStoresDirectory() } });
const pluginManifest = JSON.parse(await readFile(pluginURL(".codex-plugin/plugin.json"), "utf8"));
// The host reads this process's stdout as the protocol, so the log goes to the shared Prism log file, and warnings also to stderr, which hosts keep.
startProcessLog("mcp", { version: pluginManifest.version, cwd: process.cwd() }, { mirror: true });
// Each format migration run that a check of this server starts is launched on this machine at once, as a session of its own host.
// A session context of the personal server asks the server to launch it instead, with its own session's agent host settings.
setRunLauncher(personalContext && !reviewAppDisabled() ? ({ projectRoot, run }: any) => reviewServers.launchRun(projectRoot, run.id, agentHostSettings()) : launchRunSession);

function decisionDataDirectory(argumentsValue: any) {
  const configured = process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA;
  if (configured && argumentsValue.dataDirectory && path.resolve(argumentsValue.dataDirectory) !== path.resolve(configured)) {
    throw new Error("The dataDirectory argument does not match the host plugin data directory.");
  }
  return argumentsValue.dataDirectory || configured;
}

async function recordAutomaticDecision(input: any) {
  try {
    return await appendDecision(input);
  } catch {
    return { status: "unavailable", reasonCode: "decision_store_unavailable" };
  }
}

function estimateReasons(plan: any) {
  if (plan.tokenEstimate?.expected !== null) return [];
  const result = [];
  const diagnostics = plan.diagnostics || {};
  if (diagnostics.noAnchors) result.push("no_anchors");
  if (diagnostics.unresolvedRequired?.length) result.push("unresolved_required");
  if (diagnostics.unresolvedConcepts?.length) result.push("unresolved_concepts");
  for (const [name, enabled] of Object.entries<any>(plan.provider?.capabilities || {})) {
    if (["lexicalSearch", "semanticSearch", "symbolGraph", "verifiedSource"].includes(name) && enabled !== true) {
      result.push(`${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}_unavailable`);
    }
  }
  if (!diagnostics.estimateEligible && result.length === 0) result.push("provider_estimate_ineligible");
  return result;
}

function contextDecision(plan: any, requestedProvider: any, exclusions = []) {
  const ranges = [plan.mustRead || [], plan.likelyRead || [], plan.possibleRead || []];
  const verifiedTokens = plan.observedSource?.approximateTokens ?? ranges.flat().reduce((sum, item) => sum + (item.rangeComplete && Number.isSafeInteger(item.sourceTokens) ? item.sourceTokens : 0), 0);
  return {
    kind: "context_plan",
    outcome: "SUCCESS",
    requestedProvider,
    selectedProvider: plan.provider?.selection?.selected || "native",
    reasonCodes: [
      ...estimateReasons(plan),
      ...exclusions.map((item: any) => `${item.provider}_${item.reasonCode}`.replace(/[^a-z0-9_-]/g, "_"))
    ],
    counts: { must: ranges[0].length, likely: ranges[1].length, possible: ranges[2].length, verifiedTokens },
    estimate: { lower: plan.tokenEstimate?.lower ?? null, expected: plan.tokenEstimate?.expected ?? null, upper: plan.tokenEstimate?.upper ?? null }
  };
}

function taskId(metadata: any = {}) {
  return codexTurnMetadata(metadata)?.thread_id ?? metadata.threadId ?? "mcp-process";
}

// The project roots that tool calls named in a host that names no project at start; only the first call for a root asks whether to open the browser.
const namedRoots = new Set();

// A projectRoot argument that the server cannot use is the caller's mistake, which the log records as a refusal rather than as a failure of the server.
const projectRootRefusal = (message: any) => Object.assign(new Error(message), { refusal: true });

async function requestedProjectRoot(argumentsValue: any) {
  const hostProjectRoot = process.env.CLAUDE_PROJECT_DIR;
  const hasSuppliedProjectRoot = Object.hasOwn(argumentsValue, "projectRoot");
  if (
    hasSuppliedProjectRoot
    && (typeof argumentsValue.projectRoot !== "string" || !path.isAbsolute(argumentsValue.projectRoot))
  ) {
    throw projectRootRefusal("The projectRoot argument must be an absolute path.");
  }
  const ticketRoot = currentAntigravityCallTicket()?.cwd ?? undefined;
  const projectRoot = hasSuppliedProjectRoot ? argumentsValue.projectRoot : (hostProjectRoot || ticketRoot);
  if (!projectRoot) {
    throw projectRootRefusal("The projectRoot argument is required when the host does not provide a project root.");
  }
  if (!path.isAbsolute(projectRoot)) {
    throw projectRootRefusal("The projectRoot argument must be an absolute path.");
  }
  const resolvedRoot = await realpath(projectRoot);
  // A format migration run's session works in a folder of its own outside the checkout, so its scoped server serves only the project that the launch names,
  // and lists, prepares, or opens nothing for it.
  if (MIGRATION_PROJECT !== null) {
    if (resolvedRoot !== await realpath(MIGRATION_PROJECT)) throw projectRootRefusal(`The projectRoot argument ${resolvedRoot} is not the project of this format migration run's session.`);
    nameToolCallRoot(resolvedRoot);
    return resolvedRoot;
  }
  // A session that starts in a folder holding several checkouts side by side names the checkout it works in, so a project root below the start folder is served,
  // and one outside it is refused, so a session reaches only the folders it started over.
  if (hostProjectRoot && hasSuppliedProjectRoot) {
    const hostRoot = await realpath(hostProjectRoot);
    const relative = path.relative(hostRoot, resolvedRoot);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw projectRootRefusal(`The projectRoot argument ${resolvedRoot} is not the folder where the session started, or a folder below it. Pass ${hostRoot} or a checkout below it.`);
    }
  }
  // The tool call's project root is the checkout whose first store access in this call may move its existing artifacts into the store, since this call's result reports the move.
  nameToolCallRoot(resolvedRoot);
  // A host that names no project at start, such as Codex, lists its project in the review app from its first Prism tool call,
  // and that call opens the review browser as a session start does, since it is the first moment the session knows its project.
  if (hostProjectRoot) outsideToolCall(() => reviewServers.register(resolvedRoot));
  else if (!namedRoots.has(resolvedRoot)) {
    namedRoots.add(resolvedRoot);
    void outsideToolCall(() => opensAtStart(resolvedRoot).then((open) => reviewServers.register(resolvedRoot, { open }), () => reviewServers.register(resolvedRoot)));
  }
  // The native index starts building once the project is known, so a later search finds it ready; this never waits for the build, and the build moves no artifact.
  void outsideToolCall(() => startBackgroundPreparation(resolvedRoot));
  return resolvedRoot;
}

async function server(argumentsValue: any, metadata: any) {
  const id = taskId(metadata);
  const projectRoot = await requestedProjectRoot(argumentsValue);
  return reviewServers.get(projectRoot, id);
}

// Claude Code gives its agent only the structured content of a result that has one, so the text items after the first, which carry notes such as a move report or a saved conflict,
// also go into the structured content as notes, in their order, after any notes it already holds.
// Prism's refusal codes are lower-case words joined by "_", such as validation_failed, unlike Node's system error codes, such as ENOENT.
const isRefusal = (error: any) => error?.refusal === true || (typeof error?.code === "string" && /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(error.code));

function withNotesInStructure(value: any) {
  const structured = value?.structuredContent;
  if (!structured || typeof structured !== "object" || Array.isArray(structured) || !Array.isArray(value.content) || value.content.length < 2) return value;
  const notes = value.content.slice(1).filter((item: any) => item?.type === "text" && typeof item.text === "string" && item.text).map((item: any) => item.text);
  if (!notes.length) return value;
  return { ...value, structuredContent: { ...structured, notes: [...(Array.isArray(structured.notes) ? structured.notes : []), ...notes] } };
}

// Write a result to the host: whether the write reached standard output.
function result(id: string, value: any) {
  return new Promise<any>((resolve) => {
    try {
      mcpIo().write(jsonLine({ jsonrpc: "2.0", id, result: withNotesInStructure(value) }), (error) => resolve(!error));
    } catch {
      resolve(false);
    }
  });
}

function requestedTabs(argumentsValue: any) {
  const hasArtifact = Object.hasOwn(argumentsValue, "artifact");
  const hasArtifacts = Object.hasOwn(argumentsValue, "artifacts");
  if (hasArtifact && hasArtifacts) {
    throw new Error("Use either artifact or artifacts, not both.");
  }
  if (hasArtifacts) {
    return argumentsValue.artifacts;
  }
  return hasArtifact ? argumentsValue.artifact : undefined;
}

// An agent may name the tab group its presented tabs join, such as the piece of work they belong to.
// A named group also names the presenting agent, so the review app shows who opened it: the holder finds the agent's claim, the host is the label
// of the harness that the call's checked facts name, where a launch of any initiative of the checkout's store counts, and the model is
// recorded only when the call is positively the session's main agent's, as a claim records it.
async function requestedGroup(argumentsValue: any, projectRoot: string) {
  if (!Object.hasOwn(argumentsValue, "group")) return {};
  if (argumentsValue.group === null || argumentsValue.group === undefined) return { group: argumentsValue.group };
  const holder = claimHolder();
  const model = callIsMainAgent() ? await readAgentModel(holder).catch(() => null) : null;
  const host = harnessLabel(await callHarness(projectRoot, null));
  return { group: argumentsValue.group, by: { holder, ...(host ? { host } : {}), ...(model ? { model } : {}) } };
}

/**
 * The checked facts of one tool call, run inside the call's session: Prism's Claude Code hook recorded its tool use, Prism's session-facts hook
 * saw the Codex session its metadata names, and the launch that PRISM_LAUNCH names; harness gives the one harness they agree on, or null.
 */
async function callFacts(meta: any, ticket: any = currentAntigravityCallTicket(), cliCall: ActiveCliCallRecord | null = currentCliCall()) {
  const claudeCode = (await toolUseRecorded(meta).catch(() => false)) || cliCall?.harness === "claude-code" ? "claude-code" : null;
  const session = callSessionId(meta);
  const codex = (session && (await codexSessionSeen(holderOf(session)).catch(() => false))) || cliCall?.harness === "codex" ? "codex" : null;
  const antigravity = ticket || cliCall?.harness === "antigravity" ? "antigravity" : null;
  return { harness: async (root: string, initiative: string | null) => agreedHarness([claudeCode, codex, antigravity, await launchHost({ projectRoot: root, initiative })]) };
}

// A session that fell back to its own review server tells the agent, so two review pages for one project reach the user as a known cause.
// A presentation whose browser open failed leaves the person only the URL, and a tab opened from it can only read.
const OPEN_FAILED_TEXT = "Prism could not open the user's browser on this machine, so no review tab that can make changes opened; the Prism log names each opener that failed. Tell the user that this URL opens a tab that can only read, so they answer its gates in a tab that prism review opens on this or any machine that shares the records, and in the conversation only where Prism reads the review app as unreachable.";

function reviewContent(url: string, review: any) {
  const fallback = review.privateServer?.();
  return fallback
    ? `Human review URL: ${url}\nThis session serves the project from its own review server, because the shared review app could not be reached: ${fallback.reason} Another session may show the same project at a different URL, so tell the user that this link belongs to this session.`
    : `Human review URL: ${url}`;
}

function stateContent(result: any) {
  const validity = result.valid ? "valid" : "invalid";
  const revision = result.revision ?? "none";
  const opened = `${result.openedGates?.length ? `\nOpened user gates: ${result.openedGates.map((gate: any) => gate.id).join(", ")}` : ""}${result.supersededGates?.length ? `\nAnswered correctness gates superseded and closed: ${result.supersededGates.join(", ")}` : ""}`;
  const answered = (result.state?.pending ?? []).filter((gate: any) => gate?.answer);
  const gates = `${opened}${answered.length ? `\nUser gates answered in the review browser: ${answered.map((gate: any) => gate.id).join(", ")}` : ""}`;
  return `Coordination state ${validity}: ${result.initiative}\nRevision: ${revision}${gates}`;
}

// A read of a shipped initiative that marked its slice documents asks to commit those in the checkout apart from the task's changes, and says that the record store shares its own.
async function historyMarksContent(projectRoot: string, history: any) {
  return history?.marked?.length ? [{ type: "text", text: await historyMarksText(projectRoot, history.initiative, history.marked) }] : [];
}

// The coordination state text of a shipped initiative carries the history message as a line of its own.
async function shippedHistoryContent(projectRoot: string, history: any) {
  return history ? [{ type: "text", text: history.message }, ...await historyMarksContent(projectRoot, history)] : [];
}

function contextPlanContent(plan: any) {
  return [
    `Repository context plan for commit ${plan.commit}.`,
    `Must read: ${plan.mustRead.length}.`,
    `Likely read: ${plan.likelyRead.length}.`,
    `Possible read: ${plan.possibleRead.length}.`,
    `Token estimate: ${plan.tokenEstimate.lower} / ${plan.tokenEstimate.expected} / ${plan.tokenEstimate.upper}.`,
    `Observed verified source: ${plan.observedSource?.approximateTokens ?? 0} approximate tokens across ${plan.observedSource?.verifiedRangeCount ?? 0} ranges.`
  ].join("\n");
}

function repositoryFitContent(result: any) {
  if (result.status === "UNSUPPORTED") {
    return `Repository fit: UNSUPPORTED.\nReason: ${result.reason}${result.reasonCode ? `\nReason code: ${result.reasonCode}.` : ""}`;
  }
  return [
    `Repository fit: ${result.fit}.`,
    `Repository read budget: ${result.repositoryReadBudgetTokens}.`,
    `Compaction threshold: ${result.capacity.compactionThresholdTokens}.`,
    `Capacity profile: ${result.profileId ?? "explicit-input"}.`
  ].join("\n");
}

function sessionCapacityContent(result: any) {
  if (result.status === "UNSUPPORTED") {
    return `Session capacity: UNSUPPORTED.\nReason: ${result.reason}${result.reasonCode ? `\nReason code: ${result.reasonCode}.` : ""}`;
  }
  return [
    "Session capacity: SUPPORTED.",
    `Context window: ${result.capacity.contextWindowTokens}.`,
    `Compaction threshold: ${result.capacity.compactionThresholdTokens}.`,
    `Capacity profile: ${result.profileId ?? "explicit-input"}.`
  ].join("\n");
}

function providerListContent(providers: any) {
  return providers.map(({ id, status, diagnosticCode }: { id: string; status: any; diagnosticCode: any }) => `${id}: ${status}${diagnosticCode ? ` (${diagnosticCode})` : ""}`).join("\n");
}

function sessionConsumptionContent(summary: any) {
  if (summary.status === "UNSUPPORTED") {
    return `Session consumption: UNSUPPORTED.\nReason: ${summary.reason}${summary.reasonCode ? `\nReason code: ${summary.reasonCode}.` : ""}`;
  }
  return [
    "Session consumption: SUPPORTED.",
    `Coverage: ${summary.coverage}.`,
    `Pre-edit window: ${summary.preEdit.window}.`,
    `Rendered tokens: ${summary.preEdit.renderedTokens ?? "unavailable"}.`,
    `Source reads: ${summary.preEdit.sourceReadCount}.`,
    `Compactions before first edit: ${summary.compaction.countBeforeFirstEdit}.`,
    ...runMeasuresContent(summary.runMeasures)
  ].join("\n");
}

function privateServerContent(review: any) {
  const fallback = review.privateServer?.();
  return fallback ? { privateServer: fallback } : {};
}

function runMeasureText({ value, coverage }: { value: any; coverage: any }) {
  return value === null ? coverage : `${value} (${coverage})`;
}

function attributedTargetText({ initiative, slice, kind, wave, designRun }: { initiative: string; slice: string; kind: any; wave: any; designRun: any }) {
  if (kind === "wave") return `${initiative}/${slice} wave ${wave}`;
  if (kind === "design-run") return `${initiative}/${slice} design run ${designRun}`;
  return `${initiative}/${slice}`;
}

function attributedMeasuresText(measures: any) {
  return `wall ms ${runMeasureText(measures.wallTimeMs)}, active ms ${runMeasureText(measures.activeTimeMs)}, input ${runMeasureText(measures.inputTokens)}, cache-write ${runMeasureText(measures.cacheWriteTokens)}, cache-read ${runMeasureText(measures.cacheReadTokens)}, output ${runMeasureText(measures.outputTokens)}, tool calls ${runMeasureText(measures.toolCalls)}`;
}

function runTotalsText(totals: any) {
  return `runs ${runMeasureText(totals.runs)}, wall ms ${runMeasureText(totals.wallTimeMs)}, elapsed active ms ${runMeasureText(totals.elapsedActiveTimeMs)}, summed active ms ${runMeasureText(totals.summedActiveTimeMs)}, input ${runMeasureText(totals.inputTokens)}, cache-write ${runMeasureText(totals.cacheWriteTokens)}, cache-read ${runMeasureText(totals.cacheReadTokens)}, output ${runMeasureText(totals.outputTokens)}, tool calls ${runMeasureText(totals.toolCalls)}`;
}

function runMeasuresContent(runMeasures: any) {
  if (!runMeasures) return [];
  const attribution = runMeasures.attribution;
  return [
    `Run statistics collection: ${runMeasures.collection}.`,
    ...runMeasures.executions.map((row: any) => `Run measures ${row.execution}${row.host ? ` ${row.host}` : ""}: wall ms ${runMeasureText(row.wallTimeMs)}, active ms ${runMeasureText(row.activeTimeMs)} (idle over ${runMeasures.idleThresholdMs} ms excluded), input ${runMeasureText(row.inputTokens)}, cache-write ${runMeasureText(row.cacheWriteTokens)}, cache-read ${runMeasureText(row.cacheReadTokens)}, output ${runMeasureText(row.outputTokens)}, tool calls ${runMeasureText(row.toolCalls)}${row.ended ? ", ended" : ""}${row.belowSession ? `, below session ${row.belowSession}` : ""}.`),
    ...(attribution
      ? [
          ...attribution.targets.map((entry: any) => `Attributed to ${attributedTargetText(entry.target)} as ${entry.role} (${entry.attribution}): ${attributedMeasuresText(entry)}.`),
          `Unattributed: ${attributedMeasuresText(attribution.unattributed)}.`
        ]
      : []),
    ...(runMeasures.recorded ? [`Recorded run totals: ${runTotalsText(runMeasures.recorded)}.`] : []),
    ...(runMeasures.inProgress?.targets ?? []).map((entry: any) => `In progress for ${attributedTargetText(entry.target)} as ${entry.role} (${entry.attribution}), not yet recorded: ${attributedMeasuresText(entry)}.`)
  ];
}

function reviewSessionContent(review: any) {
  return review.getSession();
}

function assertExactToolArguments(value: any, allowed: any, required: any, name: string) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${name} must be an object.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(`${name} contains an unknown property: ${key}.`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) {
      throw new Error(`${name}.${key} is required.`);
    }
  }
}

function activeCapacityRequest(argumentsValue: any, projectRoot: string) {
  return createActiveSessionCapacityRequest(argumentsValue.session, {
    dataDirectory: process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA,
    projectRoot
  });
}

function failure(id: string, code: any, message: any, data?: any) {
  const response: any = { jsonrpc: "2.0", id, error: { code, message } };
  if (data !== undefined) {
    response.error.data = data;
  }
  mcpIo().write(jsonLine(response));
}

function stateErrorData(error: any) {
  // A store whose format this process does not understand names that format, the format this process understands, the release that wrote it, and the local changes a sync held.
  if (error?.name === "StoreFormatError") return storeFormatErrorData(error);
  // A refused repository name carries the name the store would accept, so a client can offer the line to commit.
  if (error?.name === "RecordStoreError" && REPOSITORY_REFUSALS.includes(error.code)) {
    return { code: error.code, proposed: error.proposed ?? null };
  }
  // A configured artifact folder that would take the source tree names its key, the folder as resolved, and the component whose folder it is or holds.
  if (error?.code === "artifact_folder_invalid" && ["RecordStoreError", "ArtifactError"].includes(error?.name)) {
    return { code: error.code, key: error.key, folder: error.folder, ...(error.component === undefined ? {} : { component: error.component }) };
  }
  // A refused artifact read or update names the current version, the scopes that hold a path, the scope that already holds it, the edit that did not apply, the name that breaks the artifact name form, the declared components, a Draft ADR's options and findings, or the work items whose shaping an approval waits on.
  if (error?.name === "ArtifactError") {
    return { code: error.code, ...Object.fromEntries(["version", "scopes", "scope", "edit", "invalidName", "path", "location", "limit", "nameLimit", "component", "components", "proposed", "artifacts", "options", "findings", "items", "note"].filter(key => error[key] !== undefined).map(key => [key, error[key]])) };
  }
  // A refused work item update names the item, the decision that closed it, the current revision of its shaping record, the stage or pending proposal that refused a merge or split, its open questions, or what a split left out.
  if (error instanceof WorkItemError) {
    return { code: error.code, ...Object.fromEntries(["errors", "currentRevision", "item", "decision", "unmet", "stage", "proposal", "questions", "missing"].filter(key => error[key] !== undefined).map(key => [key, Array.isArray(error[key]) ? (error[key] as any[]).slice(0, 100) : error[key]])) };
  }
  if (error instanceof RepositoryIntelligenceSelectionError) {
    return { code: error.code, provider: error.provider, recoverable: error.recoverable };
  }
  // A configuration file that breaks its format names the file and the line and column of the first problem, each null when unknown.
  if (error instanceof ConfigError) {
    return { code: error.code, file: error.file, line: error.line, column: error.column };
  }
  // A refused project setting names the key, the rule, the line, or the current revision it is about.
  if (error instanceof ProjectSettingsError) {
    return { code: error.code, ...error.data };
  }
  if (error instanceof SettingError) {
    return { code: error.code, key: error.key, rule: error.rule };
  }
  // A refused personal setting names the first setting it refuses, or null when the change names none.
  if (error instanceof PersonalSettingsError) {
    return { code: error.code, ...(error.setting === undefined ? {} : { setting: error.setting }) };
  }
  // A refused component declaration or design names the entry, components, dependency, cycle, slice, or crossing paths it is about,
  // an unfinished scope names the leaves it waits on, a blocked ship names each scope and its blocked dependents, an unconfirmed ship its gate and what changed after it was asked, a ship that an open approval stops each ADR and its gates,
  // a ship with open work names its gates, claims, and proposals, a refused change to a shipped initiative names it and its ship time, design refused for an emerging item names the item and its unmet conditions, and a proposal whose root leaves its roadmap entry names the requirements gained and dropped.
  if (error instanceof InitiativeError || error instanceof RoadmapError || ["ShippedHistoryError", "UnreadableRoadmapError", "InitiativeGraphError", "VerificationError", "SliceDesignError", "DesignViewError", "ComponentError", "TestCommandError"].includes(error?.name)) {
    return { code: error.code, ...Object.fromEntries(["errors", "problems", "currentRevision", "state", "progress", "diagnostics", "claim", "syncState", "entry", "components", "component", "dependency", "cycle", "slice", "gate", "paths", "folder", "scope", "waiting", "scopes", "afterGate", "changed", "adrs", "gates", "claims", "proposals", "fixes", "initiative", "shippedAt", "item", "decision", "unmet", "gained", "dropped"].filter(key => error[key] !== undefined).map(key => [key, Array.isArray(error[key]) ? error[key].slice(0, 100) : error[key]])) };
  }
  if (error?.name !== "CoordinationStateError") {
    // A refused deferral keeps every problem, because the caller needs each finding's reason to correct the request.
    if (["validation_failed", "invalid_path", "lock_timeout", "stale_snapshot", "preparation_failed", "unsupported_runtime", "corrupt_asset", "resource_limit", "incomplete_structure", "evidence_missing", "gate_blocked", "revision_conflict", "deferral_refused"].includes(error.code)) return { code: error.code, ...Object.fromEntries(["errors", "problems", "currentRevision", "expectedSnapshot", "currentSnapshot", "evidenceId"].filter(key => error[key] !== undefined).map(key => [key, Array.isArray(error[key]) && !(error.code === "deferral_refused" && key === "problems") ? error[key].slice(0, 100) : error[key]])) };
    return undefined;
  }
  const data: Record<string, any> = { code: error.code };
  for (const key of ["errors", "warnings", "current", "validation", "field", "gate", "kind", "resolver", "accepts", "reviewApp"]) {
    if (error[key] !== undefined) {
      data[key] = error[key];
    }
  }
  return data;
}

// Hosts show agents the error message but not the error data, so the message also lists the problems that the data holds.
// A problem that the message already states is not listed again.
const LISTED_PROBLEMS = 20;
function errorMessage(error: any, data: any) {
  const stated = (item: any) => error.message.includes(typeof item === "string" ? item : item.message || "\0");
  const items = [...(Array.isArray(data?.problems) ? data.problems : []), ...(Array.isArray(data?.errors) ? data.errors : [])].filter((item) => !stated(item));
  if (!items.length) return error.message;
  const line = (item: any) => typeof item === "string" ? item : [item.code, item.id || item.file || item.path || item.field, item.message].filter(Boolean).join(": ") || JSON.stringify(item);
  const listed = items.slice(0, LISTED_PROBLEMS).map((item) => `- ${line(item)}`);
  if (items.length > LISTED_PROBLEMS) listed.push(`- ${items.length - LISTED_PROBLEMS} more problems are in the error data.`);
  return `${error.message}\n${listed.join("\n")}`;
}


const stateTools = new Set(["get_coordination_state", "validate_coordination_state", "update_coordination_state", "checkpoint_pause"]);
// Only Claude Code was shown to move a long call to the background and wake the session with its result; other hosts would block the turn.
const BACKGROUND_WAIT_CLIENTS = /claude/i;
const FIRST_BACKGROUND_VERSION = [2, 1, 212];
const DEFAULT_BACKGROUND_MS = 120000;
const pendingWaits = new Map();
// The gate waits that run, so closing awaits each one letting go of its gates.
const endingWaits = new Set();
// A deferred wait's gates stay held for this lease, which this process renews while the wait's request waits for the Stop hook,
// however long the turn runs, and the hook's wait renews once it takes the request; a process that stopped renews nothing, so its hold soon lapses.
const DEFERRED_HOLD_MS = Number(process.env.PRISM_DEFERRED_HOLD_MS) || HOLD_LEASE_MS;
// The renewals of the deferred waits whose requests wait for their hooks, which closing stops.
const deferredHolds = new Set<ReturnType<typeof setInterval>>();

function keepDeferredHold({ projectRoot, initiative, session, waitId, sessionId, agent }: { projectRoot: string; initiative: string; session: any; waitId: string; sessionId: string; agent: any }) {
  let renewing = false;
  const timer = setInterval(async () => {
    if (renewing) return;
    renewing = true;
    try {
      if (await waitRequestPending({ sessionId, agent, waitId })) await endGateWait({ projectRoot, initiative, session, waitId, hold: Date.now() + DEFERRED_HOLD_MS });
      else stopDeferredHold(timer);
    } catch {
    } finally {
      renewing = false;
    }
  }, Math.max(50, Math.floor(DEFERRED_HOLD_MS / 3)));
  timer.unref();
  deferredHolds.add(timer);
}

function stopDeferredHold(timer: ReturnType<typeof setInterval>) {
  clearInterval(timer);
  deferredHolds.delete(timer);
}
let clientName: any = null;
let clientVersion: any = null;
// The harness the client names itself, by title or name, for a gate asker of a client that maps to no launch host.
let clientHarness: string | null = null;
// The sandbox policy the harness last reported through codex/sandbox-state/update, which decides whether verification asks before a command runs.
let harnessSandboxPolicy: { sandboxPolicy: any; sandboxCwd: any } | null = null;

function olderThan(version: any, minimum: any) {
  const parts = String(version ?? "").split(/[.-]/).slice(0, 3).map(Number);
  if (parts.length < 3 || parts.some((part) => !Number.isInteger(part))) return false;
  for (let index = 0; index < 3; index += 1) {
    if (parts[index] !== minimum[index]) return parts[index] < minimum[index];
  }
  return false;
}

// A wait only helps when the host moves it to the background before its own tool timeout cancels it.
function waitUnsupportedReason(metadata?: any) {
  if (metadata?.["prism/cli"] === true) {
    if (metadata?.["prism/cliWait"] === "defer") {
      return "The CLI call disabled waiting (--no-wait).";
    }
    if (metadata?.["prism/cliWait"] === "block") {
      return null;
    }
    return "Shell commands cannot auto-background long waits; use the MCP wait_for_user_gate or verify_slice tool, pass --wait to block in the shell, or let the Stop hook wait.";
  }
  const own = Number(process.env.PRISM_TOOL_TIMEOUT_MS);
  if (/\bantigravity\b/i.test(clientName ?? "")) {
    if (!Number.isFinite(own) || own < 60000) {
      return "Antigravity requires PRISM_TOOL_TIMEOUT_MS >= 60000 to wait for a user gate in the background.";
    }
    return null;
  }
  if (!BACKGROUND_WAIT_CLIENTS.test(clientName ?? "")) return `The host ${clientName ?? "(unnamed)"} does not move long tool calls to the background.`;
  if (olderThan(clientVersion, FIRST_BACKGROUND_VERSION)) return `Claude Code ${clientVersion} predates background tool calls (2.1.212).`;
  const handoff = Number(process.env.CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS ?? DEFAULT_BACKGROUND_MS);
  if (["1", "true"].includes(String(process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toLowerCase()) || handoff === 0) return "Background tool calls are disabled in this Claude Code session.";
  // The plugin's MCP configuration gives this server its own tool timeout, which overrides MCP_TOOL_TIMEOUT, and names it in PRISM_TOOL_TIMEOUT_MS,
  // because a cloud session sets MCP_TOOL_TIMEOUT to one minute, which would end every wait before the handoff.
  const [variable, timeout] = Number.isFinite(own) && own >= 1000 ? ["The prism-review server timeout", own] : ["MCP_TOOL_TIMEOUT", Number(process.env.MCP_TOOL_TIMEOUT)];
  if (Number.isFinite(timeout) && timeout > 0 && timeout <= handoff) return `${variable} (${timeout} ms) ends the call before Claude Code moves it to the background (${handoff} ms).`;
  return null;
}

function progress(progressToken: any, value: any, message: any) {
  mcpIo().write(jsonLine({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken, progress: value, message } }));
}

// An approval answer reaches only the checkout whose ask_approval recorded its gate, which this machine remembers; a get_artifact read that returns the answer
// as latestAnswer is one way that checkout receives it. Failing to remember never fails the call, whose store change already happened.
async function noteApprovalDelivery(name: string, projectRoot: string, value: any) {
  try {
    if (name === "update_artifact") await recordAskedGates(projectRoot, (value.artifacts ?? []).map((entry: any) => entry.gate).filter((gate: any) => typeof gate === "string"), { session: claimHolder() });
    else if (typeof value.latestAnswer?.gate === "string") await forgetAskedGates(projectRoot, [value.latestAnswer.gate]);
  } catch {
  }
}

async function callGateWait(argumentsValue: any, metadata: any, requestId: any) {
  const projectRoot = await requestedProjectRoot(argumentsValue);
  if (Object.hasOwn(argumentsValue, "migration")) throw new Error("wait_for_user_gate takes no migration: a format migration belongs to a migration run, which Prism applies itself or asks the person about once.");
  const gateIds = argumentsValue.gateIds ?? (argumentsValue.gateId === undefined ? undefined : [argumentsValue.gateId]);
  if (!Array.isArray(gateIds) || !gateIds.length) {
    throw new Error("Pass the recorded gate ids in gateIds.");
  }
  // A wait names the initiative whose coordination state holds the gates, or the artifact whose status record holds them.
  const source: any = typeof argumentsValue.artifact === "string" && argumentsValue.artifact
    ? { artifact: argumentsValue.artifact, ...(argumentsValue.scope === undefined ? {} : { scope: argumentsValue.scope }) }
    : { initiative: argumentsValue.initiative };
  if (source.artifact === undefined && (typeof source.initiative !== "string" || !source.initiative)) {
    throw new Error("Pass initiative, the initiative whose coordination state holds the gates, or artifact, the requirement or ADR whose approval gates to wait on.");
  }
  let value;
  const unsupported = waitUnsupportedReason(metadata);
  const cli = currentCliCall();
  const host = clientHost();
  const hookSession = callSessionId(metadata)
    ?? ((cli?.harness === "codex" || cli?.harness === "claude-code") ? cli.sessionId : null)
    ?? ((host === "codex" || host === "claude-code") && typeof metadata?.["prism/cliSessionId"] === "string" && metadata["prism/cliSessionId"].trim()
      ? metadata["prism/cliSessionId"].trim()
      : null);
  // Only the initiative's coordinator when the wait starts has it end on the person's changes; one step of the session tells whether it coordinates and which entries it holds at its start.
  // Every wait that names an initiative holds its gates in the session's notice record while it runs, so their answers reach the agent once, in its result, whichever agent waited.
  // An artifact wait holds no gates there, since its gates live in the artifact's status record.
  const initiative = source.initiative;
  const notices = typeof initiative === "string" ? {} : null;
  const start = notices && !(unsupported && !hookSession)
    ? await startGateWait({ projectRoot, initiative, agent: currentCallAgent() }).catch(() => ({ coordinates: false, known: null }))
    : { coordinates: false, known: null };
  const coordinates = start.coordinates;
  const knownEntries = Array.isArray(start.known) ? start.known : undefined;
  if (unsupported && hookSession) {
    // Codex names its session in the call's metadata, and its Stop hook for that session waits once this turn ends.
    // The gates stay held for a short lease, which this process renews until the hook takes the request, and the polls of the hook's wait, under the same wait id, renew after that.
    const waitId = randomBytes(16).toString("hex");
    const session = claimHolder();
    const held = notices && { ...notices, session, waitId, hold: Date.now() + DEFERRED_HOLD_MS };
    value = await waitForUserGates({ projectRoot, ...source, gateIds, maxWaitMinutes: 0.0001, settleMs: 0, knownEntries, notices: held, watchChanges: coordinates, holdAskers: false });
    if (value.status === "timeout") {
      const maxWaitMinutes = Math.min(argumentsValue.maxWaitMinutes ?? DEFAULT_WAIT_MINUTES, HOOK_WAIT_MINUTES);
      // The hook takes the answers it returns for the session that asked for the wait, so the request keeps how that session is named.
      const asker = currentGateAsker();
      const taker = asker ? { harness: asker.harness, cloud: asker.cloud, launched: asker.launch !== null, launch: asker.launch ?? namedLaunch() } : null;
      const { replaced } = await recordWaitRequest({ sessionId: hookSession, agent: currentCallAgent(), projectRoot, ...source, gateIds: value.gateIds, maxWaitMinutes, knownEntries, coordinates, ...(held ? { waitId } : {}), taker });
      // The request this one replaced never reaches the hook, so its wait lets go of its gates.
      if (replaced) await endGateWait({ ...replaced, cancelled: true }).catch(() => {});
      if (held) keepDeferredHold({ projectRoot, initiative, session, waitId, sessionId: hookSession, agent: currentCallAgent() });
      value = { status: "deferred", gateIds: value.gateIds, client: clientName, maxWaitMinutes };
    }
  } else if (unsupported) {
    // A gate the person already answered or withdrew is told at once, even where the host cannot wait.
    const peeked = await waitForUserGates({ projectRoot, ...source, gateIds, maxWaitMinutes: 0.0001, settleMs: 0, knownEntries: undefined, signal: undefined, onProgress: undefined, holdAskers: false }).catch(() => null);
    value = peeked?.status === "answered" ? peeked : await peekWithdrawn({ projectRoot, ...source, gateIds }) ?? { status: "unsupported_host", gateIds, client: clientName, reason: unsupported };
  } else {
    const controller = new AbortController();
    if (requestId !== undefined) pendingWaits.set(requestId, controller);
    const progressToken = metadata?.progressToken;
    try {
      const running = waitForUserGates({
        projectRoot,
        ...source,
        gateIds,
        maxWaitMinutes: argumentsValue.maxWaitMinutes ?? DEFAULT_WAIT_MINUTES,
        signal: controller.signal,
        knownEntries,
        notices,
        watchChanges: coordinates,
        heartbeatMs: Number(process.env.PRISM_GATE_WAIT_HEARTBEAT_MS) || 60000,
        settleMs: process.env.PRISM_GATE_WAIT_SETTLE_MS === undefined ? undefined : Number(process.env.PRISM_GATE_WAIT_SETTLE_MS),
        deliveries: { session: claimHolder(), items: await claimedItems(projectRoot, claimHolder()).catch(() => []) },
        onProgress: progressToken === undefined ? undefined : (seconds: any) => progress(progressToken, seconds, "Waiting for the user's answer in the review browser")
      });
      endingWaits.add(running);
      try {
        value = await running;
      } finally {
        endingWaits.delete(running);
      }
    } finally {
      pendingWaits.delete(requestId);
    }
  }
  // The answers a wait returns reach the calling session here, so it takes them, which closes an initiative's gates.
  if (value.status === "answered" && Array.isArray(value.answered) && value.answered.length) {
    await takeGateAnswers(projectRoot, untakenAnswers(value.answered).map((gate: any) => answeredKey(gate, source.initiative)), await callTaker(projectRoot).catch(() => null), { via: "wait" }).catch(() => {});
  }
  const list = value.gateIds.join(", ");
  const text = ({
    changed: () => changedText(value),
    noted: () => notedText(value, deliveredText),
    answered: () => [...value.answered.map(answerText), value.waiting.length ? `Still waiting on: ${value.waiting.join(", ")}.` : "", source.initiative ? TAKEN_NOTE : ""].filter(Boolean).join("\n"),
    resolved: () => source.artifact ? `Approval gates ${list} of ${source.artifact} closed without an answer: a later ask_approval replaced them, or the artifact was removed or left the scopes this checkout sees.` : `User gates ${list} were resolved without a browser answer; an agent recorded their answer from the conversation or closed them without an answer.`,
    withdrawn: () => withdrawnText(value),
    timeout: () => `No answer arrived for user gates ${list} before the wait ended.`,
    unknown_gate: () => `No pending user gate has any of the ids ${list}.`,
    deferred: () => `This host cannot wait during a tool call, so Prism waits after this turn ends: end your turn now, and the session continues with the answer when the user answers user gates ${list} in the review browser within ${value.maxWaitMinutes} minutes. If it does not continue, the user's next message delivers any browser answer.`,
    unsupported_host: () => `The wait returned at once because it cannot run in the background here: ${value.reason} The user's next message delivers any browser answer.`,
    cancelled: () => `The wait for user gates ${list} was cancelled.`
  } as Record<string, any>)[value.status]();
  return { content: [{ type: "text", text }], structuredContent: value };
}
const repositoryTools = new Set([...NATIVE_INTELLIGENCE_TOOLS.map(tool => tool.name), "list_repository_intelligence_providers", "plan_repository_context", "resolve_session_capacity", "evaluate_repository_fit", "summarize_session_consumption", "set_workflow_recording", "read_workflow_decisions", "record_workflow_decision"]);

// A record tool's result in a project with a record store names the store, so an agent never takes recordPath for a file in the checkout.
async function withRecordStore(projectRoot: string, value: any) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const recordStore = await recordStoreSummary(projectRoot).catch(() => null);
  return recordStore ? { ...value, recordStore } : value;
}

/**
 * The session a tool call asks gates as: the launch host's label that the client maps to, else the client's own harness name, the
 * host session id, which Claude Code gives in the server's environment and Codex in each call's metadata, the cloud session the
 * environment names, and the launch PRISM_LAUNCH names.
 */
function gateAsker(metadata: any, ticket: any = currentAntigravityCallTicket(), cliCall: ActiveCliCallRecord | null = currentCliCall()) {
  const launch = typeof process.env.PRISM_LAUNCH === "string" && LAUNCH_ID_PATTERN.test(process.env.PRISM_LAUNCH) ? process.env.PRISM_LAUNCH : null;
  if (ticket) {
    return { harness: "Antigravity", host: "antigravity", sessionId: ticket.rootConversationId, cloud: environmentSessionLink(), launch };
  }
  const host = clientHost();
  const label = HOSTS.find((entry) => entry.host === host)?.label ?? clientHarness;
  const sessionId = host === "claude-code"
    ? (process.env.CLAUDE_CODE_SESSION_ID?.trim() || cliCall?.sessionId || callSessionId(metadata))
    : host === "codex"
      ? (cliCall?.sessionId || callSessionId(metadata))
      : host === "antigravity"
        ? (cliCall?.rootConversationId || cliCall?.sessionId || callSessionId(metadata))
        : null;
  return { harness: label, host, sessionId, cloud: environmentSessionLink(), launch };
}

// The calling client's host: a verified Antigravity call ticket, else a verified CLI call's harness, else the first supported host whose label's first word, such as Claude, Codex, or Antigravity, the client's name contains.
function clientHost() {
  if (currentAntigravityCallTicket()) return "antigravity";
  const cli = currentCliCall();
  if (cli?.harness && HOSTS.some((entry) => entry.host === cli.harness)) return cli.harness;
  const name = (clientName ?? "").toLowerCase();
  const found = HOSTS.find(({ label }) => name.includes(label.split(" ")[0].toLowerCase()));
  return found?.host ?? null;
}

const CHILD_AGENT_KINDS = RUN_KINDS.filter(({ purpose }) => purpose === "agents").map(({ kind }) => kind);
const passedName = (value: any) => typeof value === "string" ? value : null;

/**
 * The model and effort that each kind of child agent takes on the calling client's host, from that host's models entry; a part left
 * out, a kept earlier name, and every kind for a client of no supported host read as null, the host default.
 */
function childAgents(read: any) {
  const host = clientHost();
  const models: any = effectiveSettings(read?.valid ? read.state : null).models;
  const entry = host && models && typeof models === "object" && !Array.isArray(models) ? models[host] ?? {} : {};
  const kinds = Object.fromEntries(CHILD_AGENT_KINDS.map((kind) => {
    const choice = entry && typeof entry[kind] === "object" && entry[kind] !== null && !Object.hasOwn(entry[kind], "earlier") ? entry[kind] : {};
    return [kind, { model: passedName(choice.model), effort: passedName(choice.effort) }];
  }));
  return { host, kinds };
}

// The launch that PRISM_LAUNCH names for this server, or null.
const namedLaunch = () => typeof process.env.PRISM_LAUNCH === "string" && LAUNCH_ID_PATTERN.test(process.env.PRISM_LAUNCH) ? process.env.PRISM_LAUNCH : null;

// A read of answered gates takes each one whose continuation session the calling session is: the launch that a new session or a resume
// started for it, or the woken cloud session that asked it. Any other session's read takes nothing, and a failure never fails the read.
async function takeReadAnswers(projectRoot: string, keys: { initiative?: string; gate: string }[]) {
  const asker = currentGateAsker();
  if (!keys.length || !asker || (asker.launch === null && namedLaunch() === null && asker.cloud === null)) return;
  const taker = await callTaker(projectRoot).catch(() => null);
  await takeGateAnswers(projectRoot, keys, taker, { via: "read" }).catch(() => {});
}

async function callStateTool(name: string, argumentsValue: any) {
  const projectRoot = await requestedProjectRoot(argumentsValue);
  const input = { ...argumentsValue, projectRoot };
  let resultValue;
  if (name === "get_coordination_state") {
    resultValue = await withAnswerNotes(projectRoot, argumentsValue.initiative, await readCoordinationState(input));
    // How each gate ended, what each open gate accepts, and who set autonomy, read beside the state and never written by the read;
    // a state that an earlier release left with a field this one refuses still reads its gates.
    const ended = resultValue.state ? await coordinationResolutions(projectRoot, argumentsValue.initiative, resultValue.state) : { resolutions: {}, gateKinds: {}, settingResolutions: { autonomy: null } };
    resultValue = { ...resultValue, ...ended, childAgents: childAgents(resultValue) };
    const history = await shippedHistory(projectRoot, argumentsValue.initiative);
    if (history) resultValue = { ...resultValue, shippedHistory: history };
  } else if (name === "validate_coordination_state") {
    resultValue = await validateCoordinationState(input);
  } else if (name === "update_coordination_state") {
    // An agent's change never counts as Prism's own, whatever its arguments hold.
    resultValue = await updateCoordinationState({ ...input, prism: false });
    // The prompt hooks deliver a gate's answer only to the session that asked it; a gate the session cannot remember is still answered through its wait or a read of the state.
    const opened = (resultValue?.openedGates ?? []).map((gate: any) => gate?.id).filter((id: any) => typeof id === "string");
    await rememberAskedGates({ projectRoot, initiative: argumentsValue.initiative, gateIds: opened }).catch((error) => log.warn("asked_gates_unrecorded", errorFields(error)));
  } else if (name === "checkpoint_pause") {
    resultValue = await checkpointPause(input);
    const dataDirectory = decisionDataDirectory(argumentsValue);
    if (dataDirectory) {
      const recording = await recordAutomaticDecision({ projectRoot, dataDirectory, correlationKey: argumentsValue.correlationKey,
        decision: { kind: "pause", outcome: "PAUSED", evidencePaths: [resultValue.recoveryPath], stateRevision: resultValue.revision,
          recoveryDigest: resultValue.recoveryDigest, activeSlices: [argumentsValue.activeSlice] } });
      resultValue = { ...resultValue, decisionRecording: recording };
    }
  } else {
    throw new Error(`Unknown state tool: ${name}`);
  }
  if (name === "get_coordination_state" || name === "update_coordination_state") resultValue = await withRecordStore(projectRoot, resultValue);
  // A continuation session that reads its own answered gate takes the answer, after the result is made, so the result shows the gate as it was read.
  if (name === "get_coordination_state" && typeof argumentsValue.initiative === "string" && Array.isArray(resultValue?.state?.pending)) {
    await takeReadAnswers(projectRoot, resultValue.state.pending.filter((gate: any) => gate && typeof gate.id === "string" && gate.answer).map((gate: any) => ({ initiative: argumentsValue.initiative, gate: gate.id })));
  }
  // Closed gates are history for the review browser, which a read keeps so an agent can tell a question the person withdrew; an update leaves them out.
  if (name !== "get_coordination_state" && resultValue?.state?.closed) {
    const { closed, ...state } = resultValue.state;
    resultValue = { ...resultValue, state };
  }
  // An update answers with what its caller needs next, the revision, the settings, and the open work; the person's history and each gate's context and artifacts, which the caller wrote or can read with get_coordination_state, stay out of it.
  if (name === "update_coordination_state" && resultValue?.state) {
    const { history, personSettings, ...state } = resultValue.state;
    const pending = Array.isArray(state.pending) ? state.pending.map((gate: any) => {
      if (!gate || typeof gate !== "object") return gate;
      const { context, artifacts, ...brief } = gate;
      return brief;
    }) : state.pending;
    resultValue = { ...resultValue, state: { ...state, ...(pending === undefined ? {} : { pending }) } };
  }
  const content = [{ type: "text", text: stateContent(resultValue) }, ...await shippedHistoryContent(projectRoot, resultValue?.shippedHistory)];
  if (Array.isArray(resultValue?.keptSettings) && resultValue.keptSettings.length) content.push({ type: "text", text: keptSettingsText(resultValue.keptSettings) });
  return { content, structuredContent: resultValue };
}

async function callRepositoryTool(name: string, argumentsValue: any) {
  // Agents often write a directory as "src/", so a trailing slash is dropped before the strict path checks.
  if (Array.isArray(argumentsValue?.filters?.paths)) argumentsValue = { ...argumentsValue, filters: { ...argumentsValue.filters, paths: argumentsValue.filters.paths.map((value: any) => typeof value === "string" && value.length > 1 ? value.replace(/\/+$/, "") : value) } };
  if (NATIVE_INTELLIGENCE_TOOLS.some(tool => tool.name === name)) {
    const schema = NATIVE_INTELLIGENCE_TOOLS!.find(tool => tool.name === name)!.inputSchema;
    assertInput((schema as any), argumentsValue);
    try { assertExactToolArguments(argumentsValue, Object.keys(schema.properties), schema.required, `${name} arguments`); }
    catch (error) { error.code = "validation_failed"; throw error; }
    const projectRoot = await requestedProjectRoot(argumentsValue).catch(error => { error.code = "invalid_path"; throw error; });
    let value: any = name === "search_repository_concepts" ? await searchRepositoryConcepts({ ...argumentsValue, projectRoot })
      : name === "find_shared_dependencies" ? await findSharedDependencies({ ...argumentsValue, projectRoot })
      : name === "report_module_interfaces" ? await reportModuleInterfaces({ ...argumentsValue, projectRoot })
      : name === "find_shared_literals" ? await findSharedLiterals({ ...argumentsValue, projectRoot })
      : name === "report_cohesion_clusters" ? await reportCohesionClusters({ ...argumentsValue, projectRoot })
      : name === "find_same_name_units" ? await findSameNameUnits({ ...argumentsValue, projectRoot })
      : name === "report_complex_units" ? await reportComplexUnits({ ...argumentsValue, projectRoot })
      : await nativeSemanticRuntime.status(projectRoot, argumentsValue.waitMs);
    if (!["search_repository_concepts", "find_shared_dependencies", "report_module_interfaces", "find_shared_literals", "report_cohesion_clusters", "find_same_name_units", "report_complex_units"].includes(name)) {
      const diagnostics = value.diagnostics || [], offset = argumentsValue.offset || 0, limit = argumentsValue.limit || 20;
      value = { ...value, diagnostics: diagnostics.slice(offset, offset + limit), totalDiagnostics: (diagnostics.length as any), nextOffset: offset + limit < diagnostics.length ? offset + limit : null };
    }
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (name === "set_workflow_recording") {
    assertExactToolArguments(argumentsValue, ["projectRoot", "dataDirectory", "enabled"], ["projectRoot", "dataDirectory", "enabled"], "set_workflow_recording arguments");
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const result = await setDecisionRecording({ projectRoot, dataDirectory: decisionDataDirectory(argumentsValue), enabled: argumentsValue.enabled });
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  }
  if (name === "read_workflow_decisions") {
    assertExactToolArguments(argumentsValue, ["projectRoot", "dataDirectory", "correlationKey", "initiative", "recoveryPaths"], ["projectRoot", "dataDirectory"], "read_workflow_decisions arguments");
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const result = await readDecisionHistory({ projectRoot, dataDirectory: decisionDataDirectory(argumentsValue), correlationKey: argumentsValue.correlationKey, initiative: argumentsValue.initiative, recoveryPaths: argumentsValue.recoveryPaths });
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  }
  if (name === "record_workflow_decision") {
    assertExactToolArguments(argumentsValue, ["projectRoot", "dataDirectory", "correlationKey", "decision"], ["projectRoot", "dataDirectory", "decision"], "record_workflow_decision arguments");
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const result = await appendDecision(({ projectRoot, dataDirectory: decisionDataDirectory(argumentsValue), correlationKey: argumentsValue.correlationKey, decision: argumentsValue.decision, source: "agent_checkpoint" } as any));
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  }
  if (name === "summarize_session_consumption") {
    assertExactToolArguments(argumentsValue, ["projectRoot", "correlationKey", "dataDirectory"], ["projectRoot", "correlationKey", "dataDirectory"], "summarize_session_consumption arguments");
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const summary = await summarizeSessionConsumption({
      dataDirectory: argumentsValue.dataDirectory || process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA,
      correlationKey: argumentsValue.correlationKey,
      projectRoot
    });
    return { content: [{ type: "text", text: sessionConsumptionContent(summary) }], structuredContent: summary };
  }
  if (name === "resolve_session_capacity") {
    assertExactToolArguments(argumentsValue, ["projectRoot", "session"], ["session"], "resolve_session_capacity arguments");
    let capacity;
    if (argumentsValue.session?.mode === "active") {
      const projectRoot = await requestedProjectRoot(argumentsValue);
      capacity = await resolveActiveSessionCapacity(activeCapacityRequest(argumentsValue, projectRoot));
    } else {
      capacity = resolveSessionCapacity(argumentsValue.session);
    }
    return { content: [{ type: "text", text: sessionCapacityContent(capacity) }], structuredContent: capacity };
  }
  if (name === "evaluate_repository_fit") {
    assertExactToolArguments(
      argumentsValue,
      ["projectRoot", "session", "costs", "tokenEstimate"],
      ["session", "costs", "tokenEstimate"],
      "evaluate_repository_fit arguments"
    );
    let fit;
    if (argumentsValue.session?.mode === "active") {
      const projectRoot = await requestedProjectRoot(argumentsValue);
      fit = await evaluateActiveRepositoryFit({
        costs: argumentsValue.costs,
        tokenEstimate: argumentsValue.tokenEstimate
      }, activeCapacityRequest(argumentsValue, projectRoot));
    } else {
      fit = evaluateRepositoryFit({
        session: argumentsValue.session,
        costs: argumentsValue.costs,
        tokenEstimate: argumentsValue.tokenEstimate
      });
    }
    const dataDirectory = argumentsValue.session?.dataDirectory || decisionDataDirectory(argumentsValue);
    if (dataDirectory) {
      const recording = await recordAutomaticDecision({
        projectRoot: await requestedProjectRoot(argumentsValue), dataDirectory,
        correlationKey: argumentsValue.session?.correlationKey,
        decision: { kind: "repository_fit", outcome: fit.fit || "UNSUPPORTED", reasonCodes: fit.reasonCode ? [String(fit.reasonCode).toLowerCase().replace(/[^a-z0-9_-]/g, "_")] : [], estimate: argumentsValue.tokenEstimate }
      });
      if (recording.status === "unavailable") fit = { ...fit, decisionRecording: recording };
    }
    return { content: [{ type: "text", text: repositoryFitContent(fit) }], structuredContent: fit };
  }
  if (name === "list_repository_intelligence_providers") {
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const native = await nativeSemanticRuntime.status(projectRoot), diagnostics = native.diagnostics || [];
    const providers = withNativeSemanticCapabilities(await listRepositoryIntelligenceProviders(projectRoot), native);
    // get_repository_intelligence_status pages the complete diagnostics.
    return { content: [{ type: "text", text: providerListContent(providers) }],
      structuredContent: { providers, native: { ...native, diagnostics: diagnostics.slice(0, 20), totalDiagnostics: diagnostics.length } } };
  }
  if (name === "plan_repository_context") {
    const projectRoot = await requestedProjectRoot(argumentsValue);
    let native;
    if (["auto", "native"].includes(argumentsValue.provider || "auto")) {
      native = await prepareNativeProvider(projectRoot, { expectedSnapshot: argumentsValue.expectedSnapshot });
      if (native.preparation.status === "preparing") {
        const value = { ...native.preparation, prepared: undefined };
        return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
      }
    }
    let plan;
    const exclusions: any[] = [];
    try {
      plan = await withRepositoryIntelligence(projectRoot, (provider: any) => planRepositoryContext({
      task: argumentsValue.task,
      hints: argumentsValue.hints,
      provider,
      limits: {
        budget: argumentsValue.budget,
        searchHits: argumentsValue.searchHits,
        graphNodes: argumentsValue.graphNodes
      }
      }), { selection: argumentsValue.provider || "auto", ...(native ? { openNative: async () => native.provider } : {}), onExclusion: (item: any) => exclusions.push(item) });
    } catch (error) {
      const dataDirectory = decisionDataDirectory(argumentsValue);
      if (dataDirectory) await recordAutomaticDecision({ projectRoot, dataDirectory, correlationKey: argumentsValue.correlationKey,
        decision: { kind: "context_plan", outcome: "FAILURE", requestedProvider: argumentsValue.provider || "auto", reasonCodes: [String(error.code || "planning_failed").toLowerCase().replace(/[^a-z0-9_-]/g, "_")] } });
      throw error;
    }
    const dataDirectory = decisionDataDirectory(argumentsValue);
    if (dataDirectory) {
      const recording = await recordAutomaticDecision({ projectRoot, dataDirectory, correlationKey: argumentsValue.correlationKey,
        decision: contextDecision(plan, argumentsValue.provider || "auto", (exclusions as any)) });
      if (recording.status === "unavailable") plan = { ...plan, decisionRecording: recording };
    }
    return { content: [{ type: "text", text: contextPlanContent(plan) }], structuredContent: plan };
  }
  throw new Error(`Unknown repository-intelligence tool: ${name}`);
}

// Hosts that cannot keep a long call open get an early running answer before their own tool timeout, and call again to keep waiting.
const VERIFY_EARLY_RETURN_MS = 45000;

async function callVerifySlice(argumentsValue: any, metadata: any, requestId: any) {
  // Only the listed arguments reach verification: the folder that holds approvals and logs is this server's own, never one the calling agent names.
  try { assertExactToolArguments(argumentsValue, Object.keys(VERIFY_SLICE_SCHEMA.properties), ["initiative", "slice"], "verify_slice arguments"); }
  catch (error) { error.code = "validation_failed"; throw error; }
  const projectRoot = await requestedProjectRoot(argumentsValue);
  const controller = new AbortController();
  if (requestId !== undefined) pendingWaits.set(requestId, controller);
  const progressToken = metadata?.progressToken;
  try {
    const value = await verifySlice({
      ...argumentsValue,
      projectRoot,
      dataDirectory: undefined,
      signal: controller.signal,
      harness: { name: clientHarness, host: clientHost(), policy: harnessSandboxPolicy },
      maxWaitMs: waitUnsupportedReason(metadata) ? Number(process.env.PRISM_VERIFY_EARLY_RETURN_MS) || VERIFY_EARLY_RETURN_MS : Infinity,
      onProgress: progressToken === undefined ? undefined : (seconds: any) => progress(progressToken, seconds, `Running the test command (${seconds} s)`)
    });
    const brief = verificationBrief(value);
    const { outputTail, ...summary } = brief;
    const text = [brief.message ?? `Verification ${brief.status}.`, JSON.stringify(summary), outputTail ? `Output tail:\n${outputTail}` : ""].filter(Boolean).join("\n");
    return { content: [{ type: "text", text }], structuredContent: brief };
  } finally {
    pendingWaits.delete(requestId);
  }
}

// A refused check names the path it is about in its text and its structured content, so an agent sees which path to correct.
async function callCheckArtifacts(argumentsValue: any) {
  assertExactToolArguments(argumentsValue, ["projectRoot", "paths", "type"], [], "check_artifacts arguments");
  const projectRoot = await requestedProjectRoot(argumentsValue);
  try {
    const value = await checkArtifacts({ projectRoot, paths: argumentsValue.paths, type: argumentsValue.type });
    const broken = value.artifacts.filter((artifact) => !artifact.conforms).length;
    const summary = `Checked ${plural(value.artifacts.length, "artifact")}: ${broken} ${broken === 1 ? "breaks its format" : "break their formats"}.`;
    return { content: [{ type: "text", text: `${summary}\n${JSON.stringify(value)}` }], structuredContent: value };
  } catch (error) {
    if (!(error instanceof ArtifactCheckError)) throw error;
    const details = Object.fromEntries(["path", "scopes", "store", "components", "component"].filter((key) => error[key] !== undefined).map((key) => [key, error[key]]));
    const value = { code: error.code, message: error.message, ...details };
    return { content: [{ type: "text", text: error.message }], structuredContent: value, isError: true };
  }
}

// A reported format finding is refused as check_artifacts refuses its path, naming the path in its text and its structured content.
async function callReportFormatFinding(argumentsValue: any) {
  const projectRoot = await requestedProjectRoot(argumentsValue);
  try {
    assertExactToolArguments(argumentsValue, ["projectRoot", "artifact", "message", "line"], ["artifact", "message"], "report_format_finding arguments");
  } catch (error) {
    const value = { code: "invalid_input", message: error.message };
    return { content: [{ type: "text", text: error.message }], structuredContent: value, isError: true };
  }
  try {
    const value = await reportFormatFinding({ projectRoot, artifact: argumentsValue.artifact, message: argumentsValue.message, line: argumentsValue.line });
    const { finding } = value;
    const where = finding.scope === null ? finding.path : `${finding.path} in scope ${finding.scope.label}`;
    return { content: [{ type: "text", text: `Recorded ${finding.rule} on ${where}: check_artifacts lists it until the artifact changes.\n${JSON.stringify(value)}` }], structuredContent: value };
  } catch (error) {
    if (!(error instanceof ArtifactCheckError)) throw error;
    const details = Object.fromEntries(["path", "scopes", "store", "components", "component"].filter((key) => error[key] !== undefined).map((key) => [key, error[key]]));
    const value = { code: error.code, message: error.message, ...details };
    return { content: [{ type: "text", text: error.message }], structuredContent: value, isError: true };
  }
}

// A refused format migration or run names what it refuses in its text and its structured content, so an agent sees what to correct.
async function callMigrationTool(name: any, argumentsValue: any) {
  const projectRoot = await requestedProjectRoot(argumentsValue);
  try {
    const input = { ...argumentsValue, projectRoot };
    const value = name === "propose_migration" ? await proposeMigration(input)
      : name === "get_migration_run" ? await getMigrationRun(input)
      : name === "finish_migration_run" ? await finishMigrationRun(input)
      : await failMigrationRun(input);
    const text = name === "propose_migration" ? `Proposed format migration ${value.migration.id} in run ${value.migration.run}: once every artifact of the run's set has a proposal, call finish_migration_run.\n${JSON.stringify(value)}`
      : name === "finish_migration_run" ? `The format migration run ${value.run.id} is ${value.run.status}${value.run.failure ? `: ${value.run.failure.reason}` : value.run.status === "asking" ? ": the person answers its open points in the review app, and Prism continues each file once its last point is answered." : value.run.status === "continuing" ? ": propose again each migration with continuingAt that holds an answered leftover, then finish the run again." : "."}\n${JSON.stringify(value)}`
      : JSON.stringify(value);
    return { content: [{ type: "text", text }], structuredContent: value };
  } catch (error) {
    if (error?.name !== "FormatMigrationError") throw error;
    const details = Object.fromEntries(["statements", "changed", "entries", "artifacts", "points", "paths", "path", "id", "run", "migration", "status", "scopes", "store", "components", "component"].filter((key) => error[key] !== undefined).map((key) => [key, error[key]]));
    const value = { code: error.code, message: error.message, ...details };
    return { content: [{ type: "text", text: error.message }], structuredContent: value, isError: true };
  }
}

// The first write after an upgrade moves files in the user's work tree, so its result says which, to commit on their own.
const plural = (count: any, noun: any) => `${count} ${noun}${count === 1 ? "" : "s"}`;

// A saved artifact named as the checkout names it, by its path and scope label, or by its store location when the checkout gives it no path.
async function savedArtifactLine(item: any, argumentsValue: any) {
  return `- ${await savedArtifactWhere(item.store, item.location, argumentsValue)} (this machine's version: ${item.savedAs})`;
}

async function savedArtifactWhere(store: any, location: any, argumentsValue: any) {
  const projectRoot = await requestedProjectRoot(argumentsValue ?? {}).catch(() => null);
  const named = projectRoot ? await artifactAtLocation(projectRoot, store, location).catch(() => null) : null;
  return named?.path ? `${named.path} in scope ${named.scope.label}` : `artifacts/${location} in the record store at ${store}${named ? `, scope ${named.scope.label}` : ""}`;
}

// A local move that a store sync sent elsewhere, named by the path and scope label that the store keeps the artifact at and the scope label this machine moved it to.
async function undoneMoveLine(item: any, argumentsValue: any) {
  const projectRoot = await requestedProjectRoot(argumentsValue ?? {}).catch(() => null);
  const movedTo = projectRoot ? await artifactAtLocation(projectRoot, item.store, item.movedTo).catch(() => null) : null;
  return `- ${await savedArtifactWhere(item.store, item.undoneMove, argumentsValue)}, which this machine moved to scope ${movedTo?.scope.label ?? `artifacts/${item.movedTo}`}`;
}

// Whether the store at storeBase holds an artifact at a location below artifacts/, told from the file's entry alone, so no byte of a file above its kind's bound is read.
const holdsArtifact = (storeBase: any, location: any) => lstat(path.join(storeBase, "artifacts", ...location.split("/"))).then((stats) => stats.isFile(), () => false);

// A saved status record or comment named by the artifact it belongs to, and a comment also by its line and text, quoted only from a comment of the exact form Prism writes,
// since the saved copy may be any file that another machine's store brought, and any other file is named by its path, scope, and saved copy alone.
// where, when given, is the location at which the store keeps the artifact, as for a file whose path there would be too long, while the saved file names the location it was made at, and copy names whose copy it is.
async function savedDerivedLine(item: any, argumentsValue: any, where = null, copy = "saved copy") {
  const line = await savedArtifactWhere(item.store, where ?? item.statusOf ?? item.commentOn, argumentsValue);
  if (item.statusOf) return `${line}, its status record (${copy}: ${item.savedAs})`;
  const comment = await savedComment(item.savedAs, item.commentOn).catch(() => null);
  const said = comment ? `, a comment on line ${comment.line}: ${JSON.stringify(comment.text)}` : ", a file in its comment folder that is no comment of the form Prism writes, so its bytes are not shown";
  return `${line}${said} (${copy}: ${item.savedAs})`;
}

// The notes of one tool result that name the files a store sync saved hold at most SAVED_NOTE_MAX bytes, whatever a sync brings:
// each list's first line, which says what was saved and why, always stays, the entries past the bound are left out from the end unread,
// and a last line counts them and names the store's sync folder, which holds every saved copy. Returns the lines.
const SAVED_NOTE_MAX = 32 * 1024;
const SAVED_FOLDER = `${path.sep}.prism-sync${path.sep}conflicts${path.sep}`;
async function savedFilesNote(sections: any) {
  if (!sections.length) return [];
  const bytes = (line: string) => Buffer.byteLength(line, "utf8") + 1;
  // A local change that a sync undid has no saved copy, so it names the store's sync folder for its saved copies as it is.
  const folders = [...new Set(sections.flatMap((section: any) => section.items).map((item: any) => {
    if (!item.savedAs) return item.folder;
    const at = item.savedAs.lastIndexOf(SAVED_FOLDER);
    return at < 0 ? path.dirname(item.savedAs) : item.savedAs.slice(0, at + SAVED_FOLDER.length - 1);
  }))];
  const where = folders.length === 1 ? `the store's sync folder ${folders[0]} holds` : `the stores' sync folders ${folders.join(", ")} hold`;
  const closing = (count: number) => `Prism left ${count} more saved ${count === 1 ? "file" : "files"} out of this note to keep it short; ${where} every saved copy.`;
  let budget = SAVED_NOTE_MAX - bytes(closing(Number.MAX_SAFE_INTEGER)) - sections.reduce((sum: any, section: any) => sum + bytes(section.header), 0);
  const lines = [];
  let omitted = 0;
  for (const section of sections) {
    lines.push(section.header);
    for (const [index, item] of section.items.entries()) {
      if (omitted) { omitted += section.items.length - index; break; }
      const entry = await section.line(item);
      if (bytes(entry) > budget) { omitted += section.items.length - index; break; }
      lines.push(entry);
      budget -= bytes(entry);
    }
  }
  if (omitted) lines.push(closing(omitted));
  return lines;
}

// The move of a checkout's existing artifacts into its repository's scope says which files left the checkout, which stayed and why, and which tracked files still name them.
// Its text holds at most ARTIFACT_MOVE_NOTE_MAX bytes: every section's header, which gives its count, always stays, list entries past that are left out from the end, and its last line counts them and names the ledger, which lists every move and kept file.
// Every path it prints goes through shownPath, so no file name begins or ends a line of Prism's text.
const ARTIFACT_MOVE_NOTE_MAX = 32 * 1024;
function artifactMoveNote(move: any) {
  const store = shownPath(move.store);
  if (move.unlisted) return `Git could not list this checkout's files, so Prism moved none of the files under its artifact paths into the record store at ${store}; they stay in the checkout until a later first access in a checkout that Git lists.`;
  if (move.operation) {
    const named = `${/^[aeiou]/.test(move.operation) ? "an" : "a"} ${shownPath(move.operation)}`;
    if (move.finishing) return `Git has ${named} in progress in this checkout, so the checkout's descriptive files that Prism already copied into the record store at ${store} wait until it is finished or aborted: the operation's next commit would take every staged change, so Prism removed none of them from the checkout, and the first later tool call of this checkout that finds no operation in progress removes them and reports the whole move.`;
    return `Git has ${named} in progress in this checkout, so the checkout's descriptive files wait until it is finished or aborted before they move into the record store at ${store}: the work tree holds bytes that no commit holds yet and the operation's next commit would take every staged change, so Prism moved, removed, and recorded nothing, the files stay in the checkout, and each later tool call of this checkout looks again.`;
  }
  if (move.deferred) return `This checkout's descriptive files wait for a pull from the record store's remote before they move into the record store at ${store}: the store's sync could not complete the pull (sync state ${move.deferred.state}), so Prism moved, removed, and recorded nothing, the files stay in the checkout, and a later tool call of this checkout tries again.`;
  const them = (count: number) => count === 1 ? "it" : "them";
  const sections = [];
  // Kept and untracked files come first, since each waits for a person, and a long move's list of moves is what the closing line leaves to the ledger.
  if (move.kept.length) sections.push({ header: `Prism kept ${plural(move.kept.length, "tracked file")} under the artifact paths in the checkout, where ${move.kept.length === 1 ? "it stays" : "they stay"} until a person settles ${move.kept.length === 1 ? "it" : "each"}:`, entries: move.kept.map((item: any) => `- ${shownPath(item.path)} (${item.reason}): ${keptExplanation(item)}.`) });
  const passed = move.passed ?? [];
  if (passed.length) sections.push({ header: `Git's index does not let Prism take ${plural(passed.length, "tracked file")} under the artifact paths, so ${passed.length === 1 ? "it stays" : "they stay"} in the checkout; a later session's move decides each once Git sees its changes again:`, entries: passed.map((item: any) => `- ${shownPath(item.path)} (${item.reason}): ${keptExplanation(item)}.`) });
  if (move.untracked.length) sections.push({ header: `${plural(move.untracked.length, "file")} under the artifact paths ${move.untracked.length === 1 ? "is" : "are"} not tracked by Git, so ${move.untracked.length === 1 ? "it stays" : "they stay"} in the checkout and no ledger names ${them(move.untracked.length)}; a person commits such a file for a later first access to move it, or writes it into the store with update_artifact:`, entries: move.untracked.map((file: string) => `- ${shownPath(file)} (untracked)`) });
  if (move.moved.length) sections.push({ header: `Prism moved ${plural(move.moved.length, "descriptive file")} of this checkout into the record store at ${store}, scope ${shownPath(move.repository)}, and removed ${them(move.moved.length)} from the checkout; read and change ${them(move.moved.length)} with get_artifact and update_artifact by the same paths, and commit the removal on its own, apart from the task's changes.`, entries: move.moved.map((item: any) => `- ${shownPath(item.from)} -> ${shownPath(`artifacts/${item.to}`)}`) });
  const earlier = move.earlier ?? [];
  if (earlier.length) sections.push({ header: `Prism moved ${plural(earlier.length, "descriptive file")} of this checkout into the record store at ${store}, scope ${shownPath(move.repository)}, earlier and removed ${them(earlier.length)} from the checkout, and Git's index still lists ${them(earlier.length)}; read and change ${them(earlier.length)} with get_artifact and update_artifact by the same paths, and commit the removal on its own, apart from the task's changes, since each later session reports ${them(earlier.length)} again until a person stages or commits the removal.`, entries: earlier.map((item: any) => `- ${shownPath(item.from)} -> ${shownPath(`artifacts/${item.to}`)}`) });
  const fixed = move.ignored ? [`${plural(move.ignored, "ignored file")} under the artifact paths ${move.ignored === 1 ? "stays" : "stay"} in the checkout: Git ignores ${them(move.ignored)}, so Prism neither moves nor names ${them(move.ignored)}.`] : [];
  if (move.references.length) {
    const total = move.references.length + move.moreReferences;
    const entries = move.references.map((item: any) => `- ${shownPath(item.file)}:${item.lines.join(",")}${item.more ? ` and ${item.more} more ${item.more === 1 ? "line" : "lines"}` : ""}`);
    if (move.moreReferences) entries.push(`- and ${plural(move.moreReferences, "more file")}`);
    sections.push({ header: `${plural(total, "tracked file")} in the checkout still ${total === 1 ? "names" : "name"} the former path of a file moved now or earlier, or a configured folder that lost files, by line; the configured paths stay the artifacts' addresses, so update only text that tells readers to open these files in the checkout:`, entries });
  }
  if (!sections.length && !fixed.length) return null;
  // A long move writes its ledger as several files, and the closing line names each, which together list every move and kept file.
  const ledgers = (Array.isArray(move.ledger) ? move.ledger : move.ledger ? [move.ledger] : []).map((name: string) => shownPath(`${ARTIFACT_MIGRATIONS}/${name}`));
  const ledger = ledgers.length === 1 ? ` and the ledger ${ledgers[0]} in the record store at ${store} lists every move and kept file`
    : ledgers.length ? ` and the ledger files ${ledgers.slice(0, -1).join(", ")} and ${ledgers.at(-1)} in the record store at ${store} together list every move and kept file` : "";
  const closing = (count: number) => `Prism left ${count} more ${count === 1 ? "entry" : "entries"} out of this report to keep it short${ledger}.`;
  const bytes = (line: string) => Buffer.byteLength(line, "utf8") + 1;
  // Room for the closing line, which names the ledger and counts what was left out, and for every header and fixed line, which say what moved and what stayed and how many.
  let budget = ARTIFACT_MOVE_NOTE_MAX - bytes(closing(Number.MAX_SAFE_INTEGER)) - [...fixed, ...sections.map((section) => section.header)].reduce((sum, line) => sum + bytes(line), 0);
  const lines = [...fixed];
  let omitted = 0;
  for (const section of sections) {
    lines.push(section.header);
    for (const [index, entry] of section.entries.entries()) {
      if (omitted || bytes(entry) > budget) { omitted += section.entries.length - index; break; }
      lines.push(entry);
      budget -= bytes(entry);
    }
  }
  if (omitted) lines.push(closing(omitted));
  return lines.join("\n");
}

// A sync that found the same record, or the same lines of an artifact, changed upstream kept the upstream version, so the agent whose change lost hears it on its next tool result.
// A saved version stays pending until a tool result carries it, so a server that stopped before naming it leaves it to the next one.
// Returns the result with the notes, and what to do once it was written or was not: a written result confirms the saved versions it names, and one never written leaves them for the next result.
// proceed() says whether the result is still to be written, such as while the host has not cancelled the call.
async function withRecordNotes(value: any, argumentsValue: any, call: any, proceed = () => true) {
  const none = { value, written: async () => {}, unwritten: () => {} };
  if (!Array.isArray(value?.content)) return none;
  // The other notes are taken first, so the move's removals come as close as they can before the result is written.
  const taken = await takeSavedConflicts().catch(() => []);
  // A file that this machine's sync held back because it was above its kind's bound, and that another machine then changed or removed, is named for that cause alone, from its path, never its bytes.
  const overBound = taken.filter((item) => item.overBound);
  const saved = taken.filter((item) => item.record && !item.overBound);
  const removals = taken.filter((item) => item.undoneRemoval);
  const fileRemovals = taken.filter((item) => item.undoneFile);
  const recordRemovals = taken.filter((item) => item.undoneRecord);
  const moves = taken.filter((item) => item.undoneMove);
  // A file that differed on disk without a change that Prism made on this machine took the branch's version, and the disk's bytes are named where they were saved.
  const setAside = taken.filter((item) => item.setAside);
  // A file of either machine's that a sync took out because its path at its artifact's new location would be too long is named with that location, for that cause alone.
  const tooLong = taken.filter((item) => item.tooLongAt && !item.overBound);
  // Another machine's change that a sync took out where this machine's removal stood is named apart, since it is no change of this machine's.
  const theirs = taken.filter((item) => item.theirs && !item.tooLongAt);
  const artifacts = taken.filter((item) => item.location && !item.theirs && !item.tooLongAt && !item.overBound);
  // A file at the store's root, such as its README, is saved when both machines changed it, and a store file is also saved when the other machine changed the version that this machine's sync withheld.
  const files = taken.filter((item) => item.file && !item.bothChanged && !item.overBound);
  const bothChanged = taken.filter((item) => item.file && item.bothChanged);
  // A comment of this machine's that its folder's bound left out belongs to an artifact that the store still holds, with the comments that reached the store first.
  const surplus = taken.filter((item) => item.commentOn && item.surplus && !item.theirs && !item.tooLongAt);
  // A status record that changed on both sides keeps the upstream one while its artifact stays; one, or a comment, whose artifact the store no longer holds left the store.
  const derived = [];
  for (const item of taken.filter((item) => (item.statusOf || item.commentOn) && !item.theirs && !item.surplus && !item.tooLongAt && !item.overBound)) derived.push({ item, kept: Boolean(item.statusOf) && await holdsArtifact(item.store, item.statusOf) });
  const sections = [];
  // The local removals and moves that a sync undid come first, since each is a deliberate change of this machine that the store no longer shows.
  if (removals.length) {
    sections.push({ header: `Store sync undid this machine's removal of ${plural(removals.length, "artifact")}, because another machine edited ${removals.length === 1 ? "its" : "their"} text, as approving a file does, before this machine's removal reached the store; the store holds ${removals.length === 1 ? "it" : "them"} again with the other machine's changes. Read each one again with get_artifact and remove it again with update_artifact if the removal still matters.`, items: removals, line: async (item: any) => `- ${await savedArtifactWhere(item.store, item.undoneRemoval, argumentsValue)}` });
  }
  if (fileRemovals.length) {
    const them = fileRemovals.length === 1 ? "it" : "them";
    sections.push({ header: `Store sync undid this machine's removal of ${plural(fileRemovals.length, "store file")} at the store's root, such as its README, because another machine changed ${them} before this machine's removal reached the store; the store holds ${them} again with the other machine's version. Remove ${them} from the store again if the removal still matters.`, items: fileRemovals, line: async (item: any) => `- ${item.undoneFile} in the record store at ${item.store}` });
  }
  if (recordRemovals.length) {
    const them = recordRemovals.length === 1 ? "it" : "them";
    sections.push({ header: `Store sync undid this machine's removal of ${plural(recordRemovals.length, "record")}, because another machine changed ${them} before this machine's removal reached the store; the store holds ${them} again with the other machine's version. Read each record again, and redo the removal if it still matters.`, items: recordRemovals, line: async (item: any) => `- ${item.undoneRecord} in the record store at ${item.store}` });
  }
  if (moves.length) {
    sections.push({ header: `Store sync undid this machine's move of ${plural(moves.length, "artifact")} to another scope, because another machine moved ${moves.length === 1 ? "it" : "them"} elsewhere, or kept its own file at the path this machine moved ${moves.length === 1 ? "it" : "them"} to, before this machine's move reached the store; the store keeps each in the first scope named below, with this machine's other changes to it. Read each one again with get_artifact and move it again with move_scope if the move still matters.`, items: moves, line: (item: any) => undoneMoveLine(item, argumentsValue) });
  }
  if (setAside.length) {
    sections.push({ header: `Store sync took the branch's version of ${plural(setAside.length, "store file")} that differed on disk without a change that Prism made on this machine, and saved the disk's bytes at the paths named below. ${TAKE_SAVED_NOTE}`, items: setAside, line: async (item: any) => `- ${item.setAside} in the record store at ${item.store} (the disk's bytes: ${item.savedAs})` });
  }
  if (theirs.length) {
    sections.push({ header: `Store sync saved ${plural(theirs.length, "change")} that another machine made to an artifact that this machine had removed, which left the file's text as it was, such as a comment or an approval asked; this machine's removal stands, so the store holds no such artifact, or holds the file that this machine wrote or moved to its path, and saved ${theirs.length === 1 ? "that change" : "those changes"} beside the store. Tell the person, and redo what still matters on an artifact the store holds.`, items: theirs, line: async (item: any) => `- ${item.location ? await savedArtifactWhere(item.store, item.location, argumentsValue) + ` (the other machine's version: ${item.savedAs})` : await savedDerivedLine(item, argumentsValue)}` });
  }
  if (tooLong.length) {
    const one = tooLong.length === 1;
    const line = async (item: any) => {
      const whose = item.theirs ? "the other machine's version" : "this machine's version";
      if (item.location) return `- ${await savedArtifactWhere(item.store, item.tooLongAt, argumentsValue)} (${whose}: ${item.savedAs})`;
      return `- ${await savedDerivedLine(item, argumentsValue, item.tooLongAt, whose)}`;
    };
    sections.push({ header: `Store sync saved ${plural(tooLong.length, "file")}, such as a comment or a status record, that one machine changed on an artifact while the other machine moved the artifact, because ${one ? "its path" : "their paths"} at the artifact's new location would hold a name of more than ${STORE_NAME_BYTES_MAX} bytes or more than ${STORE_PATH_BYTES_MAX} bytes in all, too long for a store to share; the store keeps the artifact at the new location named below without ${one ? "that file" : "those files"}, and saved ${one ? "it" : "them"} beside the store. Tell the person, and redo what still matters on the artifact there, after moving it to a shorter location if the change needs a file of its own.`, items: tooLong, line });
  }
  if (saved.length) {
    sections.push({ header: `Store sync found ${plural(saved.length, "record")} that someone else changed before this machine's change was pushed; the store kept their version and saved this machine's version. Read each record again and redo the change through Prism's tools if it still matters.`, items: saved, line: async (item: any) => `- ${item.record} (this machine's version: ${item.savedAs})` });
  }
  if (artifacts.length) {
    sections.push({ header: `Store sync found ${plural(artifacts.length, "artifact")} that this machine changed while another machine changed the same lines, or removed the file and wrote or moved another one to its path; the store kept the other machine's version and saved this machine's version. Read each artifact again with get_artifact and redo the change with update_artifact if it still matters.`, items: artifacts, line: (item: any) => savedArtifactLine(item, argumentsValue) });
  }
  if (overBound.length) {
    const one = overBound.length === 1;
    const line = async (item: any) => {
      const copy = `this machine's copy: ${item.savedAs}`;
      if (item.location) return `- ${await savedArtifactWhere(item.store, item.location, argumentsValue)} (${copy})`;
      if (item.statusOf) return `- ${await savedArtifactWhere(item.store, item.statusOf, argumentsValue)}, its status record (${copy})`;
      if (item.commentOn) return `- ${await savedArtifactWhere(item.store, item.commentOn, argumentsValue)}, a file in its comment folder (${copy})`;
      return item.record ? `- ${item.record} (${copy})` : `- ${item.file} in the record store at ${item.store} (${copy})`;
    };
    sections.push({ header: `Store sync saved ${plural(overBound.length, "file")} of this machine's that ${one ? "was" : "were"} above the bound that a store file of ${one ? "its" : "their"} kind may hold, so this machine's sync held ${one ? "it" : "them"} back from the store, and that another machine then changed or removed; the store keeps the other machine's version, and this machine's copy is saved at the path named below. Tell the person, and redo what still matters in fewer bytes than that bound.`, items: overBound, line });
  }
  const records = derived.filter((entry) => entry.kept).map((entry) => entry.item);
  if (records.length) {
    sections.push({ header: `Store sync found ${plural(records.length, "status record")} of an artifact that this machine changed while another machine changed the same record, or removed the artifact and wrote or moved another one to its path; the store kept the other machine's record and saved this machine's. Read each artifact again with get_artifact, and ask its approval again with ask_approval if this machine's answer still matters for the file the store now holds.`, items: records, line: async (item: any) => `- ${await savedDerivedLine(item, argumentsValue)}` });
  }
  if (surplus.length) {
    sections.push({ header: `Store sync saved ${plural(surplus.length, "comment")} that this machine made on a file that already holds the ${COMMENTS_PER_ARTIFACT_MAX} comments that a file may hold, because other machines' comments on it reached the store first; the store keeps the file and those comments, and saved ${surplus.length === 1 ? "this comment" : "these comments"} beside the store, where no page shows ${surplus.length === 1 ? "it" : "them"}. Tell the person what ${surplus.length === 1 ? "it says" : "they say"}, since the file takes no further comment.`, items: surplus, line: async (item: any) => `- ${await savedDerivedLine(item, argumentsValue)}` });
  }
  const stranded = derived.filter((entry) => !entry.kept).map((entry) => entry.item);
  if (stranded.length) {
    const counted = [[stranded.filter((item) => item.statusOf).length, "status record"], [stranded.filter((item) => item.commentOn).length, "comment"]].filter(([count]) => count).map(([count, noun]) => plural(count, noun)).join(" and ");
    sections.push({ header: `Store sync took ${counted} out of the store because the store no longer holds the artifact ${stranded.length === 1 ? "it was" : "they were"} made on, as when one machine changed an artifact while another removed it, also when that machine then wrote another file at its path, and saved ${stranded.length === 1 ? "it" : "them"} beside the store. Tell the person, and redo what still matters on an artifact the store holds.`, items: stranded, line: async (item: any) => `- ${await savedDerivedLine(item, argumentsValue)}` });
  }
  if (bothChanged.length) {
    const them = bothChanged.length === 1 ? "that file" : "those files";
    sections.push({ header: `Store sync found ${plural(bothChanged.length, "store file")} at the store's root, such as its README, that this machine changed while another machine also changed ${them}; the store keeps the other machine's version, and this machine's copy is saved at the path named below. Fix the file from the saved copy if the change still matters.`, items: bothChanged, line: async (item: any) => `- ${item.file} in the record store at ${item.store} (this machine's copy: ${item.savedAs})` });
  }
  if (files.length) {
    sections.push({ header: `Store sync took the upstream's version of ${plural(files.length, "store file")} whose local version this machine's sync had withheld, because another machine could not take it; the store kept the upstream's version and saved this machine's version. Fix the file from the saved copy if the change still matters.`, items: files, line: async (item: any) => `- ${item.file} in the record store at ${item.store} (this machine's version: ${item.savedAs})` });
  }
  const conflictLines = await savedFilesNote(sections);
  // A decided move, the call's own or one that a refused, cancelled, or background call left, removes the checkout's files only here, right before a result of a tool call of the checkout is written,
  // so the result that follows names every file it removed; a refused or cancelled call never gets here and removes nothing.
  await finishUnfinishedMoves(call.roots, { proceed, writes: call.writes }).catch(() => {});
  const reports = await takeMigrationReports(call.roots);
  if (!reports.length && !taken.length) return none;
  const lines = [];
  // Each move of a checkout's artifacts is a text item of its own, after the other notes, so its bound and its closing line are its own.
  const moveNotes = [];
  for (const report of reports) {
    if (report.artifacts) { const note = artifactMoveNote(report.artifacts); if (note) moveNotes.push(note); continue; }
    const into = report.store ? `the record store at ${report.store}` : ".prism";
    const kept = report.store ? "the record store" : ".prism";
    if (report.moved.length) {
      const removal = report.store ? "commit their removal from the project" : "commit these moves";
      lines.push(`Prism moved ${plural(report.moved.length, "record file")} into ${into}; ${removal} on its own, apart from the task's changes.`, ...report.moved.map((move: any) => move.from === move.to ? `- ${move.from}` : `- ${move.from} -> ${move.to}`));
    }
    if (report.conflicts.length) lines.push(`${report.conflicts.length} old files were kept because ${kept} already holds a different record: ${report.conflicts.map((move: any) => move.from).join(", ")}.`);
  }
  lines.push(...conflictLines);
  return {
    value: { ...value, content: [...value.content, ...(lines.length ? [{ type: "text", text: lines.join("\n") }] : []), ...moveNotes.map((text) => ({ type: "text", text }))] },
    written: () => confirmSavedConflicts(taken).catch(() => {}),
    unwritten: () => { restoreMigrationReports(reports); releaseSavedConflicts(taken); }
  };
}

// A successful claim, or start of a slice, makes its agent the initiative's coordinator in the session.
const coordinatingCall = (name: string, argumentsValue: any) => name === "update_initiative" && Array.isArray(argumentsValue?.operations)
  && argumentsValue.operations.some((operation: any) => operation?.op === "claim" || (operation?.op === "set_status" && operation.status === "in-progress"));

// A successful call that names an initiative tells the initiative's coordinator in the session, once, of the person's changes in the review app that the session has not been shown.
async function withPersonChanges(name: string, argumentsValue: any, value: any) {
  if (typeof argumentsValue?.initiative !== "string" || !Array.isArray(value?.content) || value.structuredContent?.status === "cancelled") return value;
  let changes;
  try {
    changes = await takePersonChanges({ projectRoot: await requestedProjectRoot(argumentsValue), initiative: argumentsValue.initiative, agent: currentCallAgent(), coordinates: coordinatingCall(name, argumentsValue) });
  } catch {
    return value;
  }
  if (!changes.length) return value;
  return { ...value, content: [...value.content, { type: "text", text: personChangesText(changes) }], structuredContent: { ...value.structuredContent, personChanges: changes } };
}

// A successful call of a session carries the notes that people's replies and mentions delivered to it since its last result, once each, unless a running wait of the session returned them.
// The notes stay held under DELIVERY_HOLD in the result's structured content, and become delivered only once the result is written; a dropped result releases them for the next one.
async function withDeliveredNotes(argumentsValue: any, value: any) {
  if (MIGRATION_SCOPE !== null || !Array.isArray(value?.content) || value.isError || value.structuredContent?.status === "cancelled" || value.structuredContent?.[DELIVERY_HOLD]) return value;
  let hold;
  try {
    const projectRoot = await requestedProjectRoot(argumentsValue ?? {});
    const session = claimHolder();
    hold = await holdDeliveries({ projectRoot, session, items: await claimedItems(projectRoot, session), how: HOW.result });
  } catch {
    return value;
  }
  const delivered = hold.delivered;
  if (!delivered.length) return value;
  return { ...value, content: [...value.content, { type: "text", text: deliveredText(delivered) }], structuredContent: { ...value.structuredContent, deliveredNotes: delivered, [DELIVERY_HOLD]: hold } };
}

// The tools that work on one slice: each needs its caller's live claim on the slice or an ancestor.
// A dependents' run checks a finished scope whose leaves are all done, so it works on no slice in progress and needs no claim.
// A settings answer with the notice of the hand-written component dependencies that its configuration lists and Prism ignores, once per tool and server.
async function withDependencyNotice(tool: string, projectRoot: string, value: any) {
  let declaration = null;
  try { declaration = readComponents(await readWorkflowConfig(projectRoot)); } catch { declaration = null; }
  const notices = dependencyNotice(tool, projectRoot, declaration);
  return notices.length ? { ...value, notices } : value;
}

const SLICE_WORK_TOOLS = new Set(["verify_slice", "update_review", "update_design_view"]);

// An agent's tool call that works on slices is refused before it changes anything unless the caller holds the claim; the person's actions in the review app never come through here.
async function requireCallClaims(name: string, argumentsValue: any) {
  if (typeof argumentsValue?.initiative !== "string") return;
  if (name === "update_initiative") {
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const record = await readInitiative(projectRoot, argumentsValue.initiative).then(({ loaded }) => loaded?.record, () => null);
    const work = initiativeWork(argumentsValue.operations, record);
    await requireClaimedWork({ projectRoot, initiative: argumentsValue.initiative, tool: name, work, claimedHere: claimedByUpdate(argumentsValue.operations) });
    return;
  }
  if (!SLICE_WORK_TOOLS.has(name) || typeof argumentsValue.slice !== "string") return;
  if (name === "verify_slice" && argumentsValue.dependents === true) return;
  const projectRoot = await requestedProjectRoot(argumentsValue);
  await requireClaimedWork({ projectRoot, initiative: argumentsValue.initiative, tool: name, work: [{ slug: argumentsValue.slice, own: true }] });
}

// The tools that change a store file, each refused whole, before it reads or changes anything, while the store's format is newer than this process understands.
const STORE_WRITE_TOOLS = new Set(["update_initiative", "update_roadmap", "update_artifact", "update_notes", "update_coordination_state", "checkpoint_pause", "update_review", "update_design_view",
  "record_workflow_decision", "verify_slice", "record_test_command", "report_format_finding", "propose_migration", "finish_migration_run", "fail_migration_run"]);

async function refuseStoreWriteTool(name: string, argumentsValue: any) {
  if (!STORE_WRITE_TOOLS.has(name) || argumentsValue === null || typeof argumentsValue !== "object") return;
  let projectRoot;
  try { projectRoot = await requestedProjectRoot(argumentsValue); } catch { return; }
  await refuseStoreWrites(projectRoot);
}

// The refusals this process named on a tool result, by store folder, format, and release, so its first result for a store it refuses names the refusal once for each format and release it meets.
const namedFormatRefusals = new Set<string>();

async function withStoreFormatNote(argumentsValue: any, value: any) {
  if (!Array.isArray(value?.content) || value.structuredContent?.status === "cancelled" || argumentsValue === null || typeof argumentsValue !== "object") return value;
  let check;
  try { check = await storeFormatOf(await requestedProjectRoot(argumentsValue)); } catch { return value; }
  if (!check?.refused) return value;
  const key = JSON.stringify([check.base, check.storeFormat, check.release]);
  if (namedFormatRefusals.has(key)) return value;
  namedFormatRefusals.add(key);
  return { ...value, content: [...value.content, { type: "text", text: storeFormatMessage(check) }] };
}

// The records of held changes brought in that this process named on a tool result, by store folder and time; each one named is also marked in the store's sync folder, so no later Prism server of this machine names it again.
const namedHeldIn = new Set<string>();

/** The text that names what a sync that brought held store changes in did: how many reached the store, and each one saved instead with why. */
function heldInText({ release, applied, saved }: { release: string; applied: number; saved: { path: string; savedAs: string; reason: string }[] }) {
  return [`${applied} local ${applied === 1 ? "change" : "changes"} that Prism ${release} kept while the store needed a newer Prism reached the store.`,
    ...saved.map((entry) => `${entry.path} was saved as ${entry.savedAs}, because ${entry.reason}.`)].join(" ");
}

async function withHeldInNote(argumentsValue: any, value: any) {
  if (!Array.isArray(value?.content) || value.structuredContent?.status === "cancelled" || argumentsValue === null || typeof argumentsValue !== "object") return value;
  let held;
  try { held = await heldInOf(await requestedProjectRoot(argumentsValue)); } catch { return value; }
  if (!held) return value;
  const key = JSON.stringify([held.base, held.at]);
  if (namedHeldIn.has(key)) return value;
  namedHeldIn.add(key);
  await markHeldInNamed(held.base, held.at).catch(() => {});
  return { ...value, content: [...value.content, { type: "text", text: heldInText(held) }] };
}

// The format migration run that this server serves only, when a run's launched session started it, else null, and the project that its launch names.
const MIGRATION_SCOPE = migrationScopeOf(process.env);
const MIGRATION_PROJECT = migrationScopeOf(process.env) === null ? null : migrationProjectOf(process.env);
const SCOPE_REFUSAL = Symbol("scope refusal");
const scopeAnswer = (refused: any) => ({ content: [{ type: "text", text: refused.message }], structuredContent: refused, isError: true });

// A call's arguments under a run's scope: with the launch's project as projectRoot, or carrying the refusal of a projectRoot that names another folder.
async function scopedArguments(argumentsValue: any) {
  if (MIGRATION_SCOPE === null) return argumentsValue;
  const given = argumentsValue && typeof argumentsValue === "object" ? argumentsValue : {};
  const scoped = await scopedProjectRoot(MIGRATION_SCOPE, MIGRATION_PROJECT, given, () => requestedProjectRoot(given));
  return scoped.refusal ? { ...given, [SCOPE_REFUSAL]: scoped.refusal } : { ...given, projectRoot: scoped.root };
}

// The personal settings tools name their project only by projectRoot, never by the host's project, so a read without one adopts nothing.
async function callPersonalSettingsTool(name: string, argumentsValue: any) {
  try {
    assertExactToolArguments(argumentsValue, name === "get_personal_settings" ? ["projectRoot"] : ["settings"], name === "get_personal_settings" ? [] : ["settings"], `${name} arguments`);
  } catch (error) { error.code = "validation_failed"; throw error; }
  if (name === "update_personal_settings") return updatePersonalSettings(argumentsValue.settings);
  if (!Object.hasOwn(argumentsValue, "projectRoot")) return readPersonalSettings();
  if (typeof argumentsValue.projectRoot !== "string" || !path.isAbsolute(argumentsValue.projectRoot)) throw projectRootRefusal("The projectRoot argument must be an absolute path.");
  const projectRoot = await realpath(argumentsValue.projectRoot).catch(() => { throw projectRootRefusal("The projectRoot argument must name an existing folder."); });
  return readPersonalSettings({ projectRoot });
}

// A session's start hooks keep running in the personal server after the host stops waiting for them, so a session's first call can meet the new registration of its own repository name that a hook is still confirming.
// The call's repository name check therefore runs, and waits for such a registration to settle, before the tool does anything, so the tool runs once and only on a settled name.
// The check holds no record lock while it waits, and the wait ends at the Git timeout of a store command, after which the refusal stands and the tool never runs.
async function callToolSettled(name: string, argumentsValue: any, metadata: any, requestId: any) {
  return runOnceRegistrationSettles({
    check: () => checkCallRepository(argumentsValue),
    run: () => callTool(name, argumentsValue, metadata, requestId),
    deadline: Date.now() + gitTimeoutMs(),
    stopped: () => closing || cancelledCalls.has(requestId)
  });
}

// The repository name check of the project a call names, which resolves its record store; a call that names no usable project, or that a run's scope refuses, has none to check.
async function checkCallRepository(argumentsValue: any) {
  const given = argumentsValue ?? {};
  if (typeof given !== "object" || given[SCOPE_REFUSAL]) return;
  let projectRoot;
  try { projectRoot = await requestedProjectRoot(given); } catch { return; }
  await recordStoreOf(projectRoot);
}

// Whether the roadmap holds an entry, read once per call.
function roadmapHolds(projectRoot: string) {
  let ids: Promise<Set<string>> | null = null;
  return async (id: string) => {
    ids ??= readRoadmapRecord(projectRoot).then(({ record }) => new Set<string>((record?.initiatives ?? []).map((item: any) => item.id)), () => new Set<string>());
    return (await ids).has(id);
  };
}

/**
 * The author an agent's note records: the client's own name, else the harness label; the harness and model only as Prism checked them for the calling session;
 * the work item the call names when the roadmap holds it, else the initiative of the session's live claim in this checkout; the session's holder id; and the checkout's Git user name and the host name.
 */
async function noteAuthor(projectRoot: string, initiative: string | null) {
  const session = claimHolder();
  const harness = await callHarness(projectRoot, initiative);
  const model = callIsMainAgent() ? await readAgentModel(session).catch(() => null) : null;
  const named = initiative !== null && await roadmapHolds(projectRoot)(initiative) ? initiative : null;
  const claimed = heldClaims().find((claim) => claim.holder === session && claim.root === projectRoot)?.initiative ?? null;
  const startedBy = (await runGit(projectRoot, ["config", "user.name"]).catch(() => null))?.text.replace(/\s+/g, " ").trim().slice(0, 200) || null;
  const label = harnessLabel(harness);
  return {
    type: "agent", name: (claimClient() ?? label ?? "agent").slice(0, 200), harness: harness ?? null, model: typeof model === "string" && model ? model.slice(0, 200) : null,
    workItem: named ?? claimed, session, startedBy, machine: os.hostname().split(".")[0].slice(0, 255)
  };
}

async function callTool(name: string, argumentsValue: any = {}, metadata: any, requestId: any) {
  if (MIGRATION_SCOPE !== null) {
    if (argumentsValue?.[SCOPE_REFUSAL]) return scopeAnswer(argumentsValue[SCOPE_REFUSAL]);
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const refused = await scopeRefusal(MIGRATION_SCOPE, name, argumentsValue, projectRoot);
    if (refused) return scopeAnswer(refused);
    if (name === "get_artifact") {
      const served = await scopedCheckoutArtifact(MIGRATION_SCOPE, argumentsValue, projectRoot);
      if (served?.refusal) return scopeAnswer(served.refusal);
      if (served?.artifact) return { content: [{ type: "text", text: JSON.stringify(served.artifact) }], structuredContent: served.artifact };
    }
  }
  await refuseStoreWriteTool(name, argumentsValue);
  await requireCallClaims(name, argumentsValue);
  if (name === "wait_for_user_gate") {
    return callGateWait(argumentsValue, metadata, requestId);
  }
  if (name === "verify_slice") {
    return callVerifySlice(argumentsValue, metadata, requestId);
  }
  if (name === "get_skill") {
    try {
      const value = await getSkill(argumentsValue ?? {});
      return { content: [{ type: "text", text: value.text }], structuredContent: value };
    } catch (error) {
      if (!(error instanceof SkillFileError)) throw error;
      return { content: [{ type: "text", text: error.message }], structuredContent: { ...error.data, message: error.message }, isError: true };
    }
  }
  if (CONSERVATION_TOOLS.some(tool => tool.name === name)) {
    const projectRoot = await requestedProjectRoot(argumentsValue);
    let value: any = await callConservationTool(name, { ...argumentsValue, projectRoot });
    if (name === "get_review") value = { ...value, runTotals: (await readReviewRunTotals(projectRoot, argumentsValue) as any) };
    const history = name === "get_review" && typeof argumentsValue.initiative === "string" ? await shippedHistory(projectRoot, argumentsValue.initiative) : null;
    if (history) value = { ...value, shippedHistory: (history as any) };
    return { content: [{ type: "text", text: JSON.stringify(value) }, ...await historyMarksContent(projectRoot, history)], structuredContent: value };
  }
  if (name === "get_test_commands" || name === "record_test_command") {
    const input = { ...argumentsValue, projectRoot: await requestedProjectRoot(argumentsValue) };
    const value = name === "get_test_commands" ? await getTestCommands(input) : await recordTestCommand(input);
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (name === "update_design_view") {
    const value = await updateDesignView({ ...argumentsValue, projectRoot: await requestedProjectRoot(argumentsValue) });
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (stateTools.has(name)) {
    return callStateTool(name, argumentsValue);
  }
  if (["get_roadmap", "update_roadmap", "get_initiative", "update_initiative"].includes(name)) {
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const input = { ...argumentsValue, projectRoot };
    let value;
    try {
      value = name === "get_roadmap" ? await getRoadmap(input)
        : name === "update_roadmap" ? roadmapAcknowledgement(await updateRoadmap(input), input.operations)
          : name === "get_initiative" ? await getInitiative(input)
            : initiativeAcknowledgement(await updateInitiative(input), input.operations);
    } catch (error) {
      // A refusal of work that cites a nonconforming artifact names each artifact and its migration offer in its text, so an agent can relay it.
      if (!(error instanceof ArtifactCitationError)) throw error;
      return { content: [{ type: "text", text: error.message }], structuredContent: { code: error.code, message: error.message, artifacts: error.artifacts }, isError: true };
    }
    if (name === "get_initiative") value = { ...value, runTotals: await readInitiativeRecordRunTotals(projectRoot, value.initiative, value) };
    value = await withRecordStore(projectRoot, value);
    const marks = name === "get_initiative" ? await historyMarksContent(projectRoot, value.shippedHistory)
      : name === "get_roadmap" ? await Promise.all((value.markedHistory ?? []).map(async (item: any) => ({ type: "text", text: await historyMarksText(projectRoot, item.initiative, item.marked) })))
      : [];
    return { content: [{ type: "text", text: JSON.stringify(value) }, ...marks], structuredContent: value };
  }
  if (name === "get_work_item" || name === "update_work_item") {
    const input = { ...argumentsValue, projectRoot: await requestedProjectRoot(argumentsValue) };
    let value;
    try {
      value = name === "get_work_item" ? await getWorkItem(input) : await updateWorkItem(input);
    } catch (error) {
      // A citation of a requirement file that breaks its format is refused as update_roadmap refuses it.
      if (!(error instanceof ArtifactCitationError)) throw error;
      return { content: [{ type: "text", text: error.message }], structuredContent: { code: error.code, message: error.message, artifacts: error.artifacts }, isError: true };
    }
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (name === "get_artifact" || name === "update_artifact") {
    const input = { ...argumentsValue, projectRoot: await requestedProjectRoot(argumentsValue) };
    const value = name === "get_artifact" ? await getArtifact(input) : await updateArtifact(input);
    await noteApprovalDelivery(name, input.projectRoot, value);
    if (name === "get_artifact" && typeof value?.latestAnswer?.gate === "string") await takeReadAnswers(input.projectRoot, [{ gate: value.latestAnswer.gate }]);
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (name === "update_notes") {
    const input = { ...argumentsValue, projectRoot: await requestedProjectRoot(argumentsValue) };
    const value = await updateNotes(input, { author: await noteAuthor(input.projectRoot, input.initiative ?? null), itemExists: roadmapHolds(input.projectRoot) });
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (repositoryTools.has(name)) {
    return callRepositoryTool(name, argumentsValue);
  }
  if (name === "check_artifacts") {
    return callCheckArtifacts(argumentsValue);
  }
  if (name === "report_format_finding") {
    return callReportFormatFinding(argumentsValue);
  }
  if (["propose_migration", "get_migration_run", "finish_migration_run", "fail_migration_run"].includes(name)) {
    return callMigrationTool(name, argumentsValue);
  }
  if (name === "get_project_settings") {
    try { assertExactToolArguments(argumentsValue, ["projectRoot"], [], `${name} arguments`); }
    catch (error) { error.code = "validation_failed"; throw error; }
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const value = await withDependencyNotice(name, projectRoot, await readProjectSettings(projectRoot));
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (name === "update_project_settings") {
    try { assertExactToolArguments(argumentsValue, ["projectRoot", "expectedRevision", "operations"], ["expectedRevision", "operations"], `${name} arguments`); }
    catch (error) { error.code = "validation_failed"; throw error; }
    const projectRoot = await requestedProjectRoot(argumentsValue);
    const value = await withDependencyNotice(name, projectRoot, await updateProjectSettings(projectRoot, argumentsValue, { via: "agent" }));
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  if (name === "get_personal_settings" || name === "update_personal_settings") {
    const value = await callPersonalSettingsTool(name, argumentsValue);
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  const review = await server(argumentsValue, metadata);
  if (name === "get_review_url") {
    const tabs = requestedTabs(argumentsValue);
    if (tabs !== undefined) {
      await review.setOpenTabs(tabs);
    }
    const url = await review.reviewUrl(tabs);
    return { content: [{ type: "text", text: reviewContent(url, review) }], structuredContent: { url, ...await reviewSessionContent(review), ...privateServerContent(review) } };
  }
  if (name === "present_review") {
    const opened = await review.open(requestedTabs(argumentsValue), await requestedGroup(argumentsValue, review.projectRoot));
    return { content: [{ type: "text", text: `${reviewContent(opened.url, review)}${opened.openFailed ? `\n${OPEN_FAILED_TEXT}` : ""}` }], structuredContent: { ...opened, ...await reviewSessionContent(review), ...privateServerContent(review) } };
  }
  if (name === "list_reviewable_artifacts") {
    const artifacts = await listArtifacts(review.projectRoot);
    return { content: [{ type: "text", text: artifacts.join("\n") || "No reviewable artifacts found." }], structuredContent: { artifacts } };
  }
  throw new Error(`Unknown tool: ${name}`);
}

// A host that names the project at start gets it listed in the review app and its native index preparing before any tool call, without
// delaying initialize, and opens the review browser when nobody watches one; a host that names no project still gets a running app.
// Its repository name is checked in the background too, so an accepted checkout is recorded in this machine's checkout list before any tool call.
// A run's scoped server works for its launch's project only, so its session's own working folder is never listed, prepared, or opened.
if (MIGRATION_SCOPE !== null) {
  // Nothing to start: the run's tools read the launch's project when called.
} else if (process.env.CLAUDE_PROJECT_DIR) {
  void realpath(process.env.CLAUDE_PROJECT_DIR).then(async (root) => {
    void startBackgroundPreparation(root);
    void recordStoreOf(root).catch(() => {});
    reviewServers.register(root, { open: await opensAtStart(root) });
  }, () => {});
} else if (process.env.PRISM_OPTIONS_READ !== "1" && !process.env.PRISM_LAUNCH && !acpToken()) {
  // A read of an ACP agent's run options only needs this server to list its tools, and a launched session runs under the review app
  // that launched it, so neither starts a review app here; an ACP agent may drop the variables that name them, never the token argument.
  reviewServers.startApp();
}

// The ids of the tool calls in progress, and of those the host cancelled: MCP asks a receiver not to respond to a cancelled request, and the host ignores a response that arrives after its cancel,
// so a call cancelled before its result is written gets no response, and the saved versions its notes would name stay pending for the next result the host reads.
const callsInProgress = new Set();
const cancelledCalls = new Set();
const callNames = new Map();

const input = readJsonLines(mcpIo().input);
input.on("line", async (line) => {
  if (!line.trim()) {
    return;
  }
  let request: any;
  try {
    request = JSON.parse(line);
    if (request.method === "initialize") {
      clientName = typeof request.params?.clientInfo?.name === "string" ? request.params.clientInfo.name : null;
      clientVersion = typeof request.params?.clientInfo?.version === "string" ? request.params.clientInfo.version : null;
      // Gate askers name the asking session by the name the client gives itself; a claim records that name apart, as written, and never as its harness.
      clientHarness = harnessName(request.params?.clientInfo);
      configureClaims({ client: clientOwnName(request.params?.clientInfo) });
      result(request.id, {
        protocolVersion: request.params?.protocolVersion ?? "2025-06-18",
        // A harness that sandboxes its agent can report its policy, so verification knows whether to ask before a command leaves that sandbox.
        capabilities: { tools: {}, experimental: { "codex/sandbox-state": { version: "1.0.0" } } },
        serverInfo: { name: "prism-review", version: pluginManifest.version }
      });
    } else if (request.method === "tools/list") {
      const listed = MIGRATION_SCOPE !== null ? scopedTools(tools, MIGRATION_SCOPE) : (personalContext ? tools : listedMcpTools(tools, process.env));
      // A read of run options closes the agent once it finds the marker, so the marker follows the list onto the output.
      if (await result(request.id, { tools: listed })) markToolsListed(process.env, process.argv, listed.map((tool: any) => tool.name));
    } else if (request.method === "tools/call") {
      callsInProgress.add(request.id);
      const meta = request.params?._meta;
      const { name } = request.params ?? {};
      const rawArguments = request.params?.arguments && typeof request.params.arguments === "object" ? request.params.arguments : {};
      const cliCall = typeof meta?.["prism/cliCallId"] === "string"
        ? await readActiveCliCallById({ id: meta["prism/cliCallId"] }).catch(() => null)
        : null;
      const antigravityTicket = cliCall
        ? (cliCall.harness === "antigravity" && cliCall.conversationId && cliCall.rootConversationId
          ? {
              conversationId: cliCall.conversationId,
              rootConversationId: cliCall.rootConversationId,
              isSubagent: cliCall.isSubagent === true,
              modelName: cliCall.modelName ?? null,
              cwd: cliCall.cwd ?? null,
              issuedAt: cliCall.issuedAt
            }
          : null)
        : (!meta?.["claudecode/toolUseId"] && !callSessionId(meta)
          ? await claimAntigravityCallTicket({ toolName: name, args: rawArguments }).catch(() => null)
          : null);
      // A run's scoped server takes every call's project from the launch, so the notes and person changes of the call name it too.
      const argumentsValue = await cliCallStorage.run(cliCall, () => withAntigravityCallTicket(antigravityTicket, () => scopedArguments(request.params?.arguments)));
      callNames.set(request.id, name);
      const started = performance.now(), done = log.doing(`call:${request.id}`, String(name));
      const call = toolCallContext();
      const value: any = await cliCallStorage.run(cliCall, () => withToolCall(call, () => withAntigravityCallTicket(antigravityTicket, () => withGateAsker(gateAsker(meta, antigravityTicket, cliCall), () => withCallSessionHolder(antigravityTicket?.rootConversationId ?? cliCall?.rootConversationId ?? cliCall?.sessionId, () => withCallSession(meta, async () => {
        if (antigravityTicket && !antigravityTicket.isSubagent && antigravityTicket.modelName) {
          await writeAgentModel({ holder: holderOf(antigravityTicket.rootConversationId), model: antigravityTicket.modelName }).catch(() => {});
        }
        let agent = await callAgent(meta).catch(() => undefined);
        // A claim records the session's main agent model only when the call is positively that agent's.
        let role = await callAgentRole(meta).catch(() => "unknown");
        if (cliCall && cliCall.harness !== "antigravity" && role === "unknown") {
          role = cliCall.isSubagent ? "subagent" : "main";
          if (cliCall.isSubagent && agent === "main") {
            agent = cliCall.agentId ? `agent:${cliCall.agentId}` : cliCall.threadId ? `thread:${cliCall.threadId}` : "subagent";
          }
        }
        const facts = await callFacts(meta, antigravityTicket, cliCall);
        // The call reads gates' answers as its session, so a reply held for an answer reaches it only when the reply names this session.
        return withCallFacts(facts, () => withCallAgent(agent, () => withClaimAgent(role === "main", () => withAnswerReader(claimHolder(), async () => withDeliveredNotes(argumentsValue, await withHeldInNote(argumentsValue, await withStoreFormatNote(argumentsValue, await withPersonChanges(name, argumentsValue, await callToolSettled(name, argumentsValue, meta, request.id)))))))));
      })))))).finally(done);
      log.debug("tool_call", { tool: name, ms: Math.round(performance.now() - started), ...(value?.isError ? { isError: true } : {}) });
      // Notes delivered to the session are recorded delivered right before the result that carries them is written, once nothing but the write is left,
      // so whoever reads that result already finds them delivered; every way out before that leaves them for the session's next result.
      const deliveries = value?.structuredContent?.[DELIVERY_HOLD] ?? null;
      let committed = false;
      try {
        // A cancelled request gets no response, so it carries no notes either; nor does a result made once the host closed input, which ends the session.
        if (value.structuredContent?.status === "cancelled" || cancelledCalls.has(request.id)) return;
        if (closing) { await result(request.id, value); return; }
        const noted = await withRecordNotes(value, argumentsValue, call, () => !closing && !cancelledCalls.has(request.id));
        if (cancelledCalls.has(request.id)) { noted.unwritten(); return; }
        if (deliveries) { committed = true; await deliveries.commit(); }
        // A cancel that arrived while the notes were taken or recorded still stops the result, and nothing runs between this check and the write.
        if (cancelledCalls.has(request.id)) { noted.unwritten(); return; }
        if (await result(request.id, noted.value) && !closing) await noted.written();
        else noted.unwritten();
      } finally {
        if (deliveries && !committed) deliveries.release();
      }
    } else if (request.method === "codex/sandbox-state/update") {
      const params = request.params ?? {};
      if (params.sandboxPolicy && typeof params.sandboxPolicy === "object") harnessSandboxPolicy = { sandboxPolicy: params.sandboxPolicy, sandboxCwd: typeof params.sandboxCwd === "string" ? params.sandboxCwd : null };
      if (request.id !== undefined) result(request.id, {});
    } else if (request.method === COMMAND_ENVIRONMENT_METHOD) {
      setSessionCommandEnvironment(request.params?.environment);
    } else if (request.method === "notifications/cancelled") {
      const id = request.params?.requestId;
      if (callsInProgress.has(id)) cancelledCalls.add(id);
      pendingWaits.get(id)?.abort();
    } else if (request.id !== undefined) {
      failure(request.id, -32601, `Method not found: ${request.method}`);
    }
  } catch (error) {
    const tool = callNames.has(request?.id) ? { tool: callNames.get(request.id) } : {};
    // A refusal, which names its reason by a code of Prism's own, answers a call that the caller can fix, so it is no warning and carries no stack; any other error is one.
    if (isRefusal(error)) log.info("request_refused", { method: request?.method, ...tool, ...(typeof error.code === "string" ? { code: error.code } : {}), error: error.message });
    else log.warn("request_failed", { method: request?.method, ...tool, ...errorFields(error) });
    if (request?.id !== undefined && !cancelledCalls.has(request.id)) {
      const data = stateErrorData(error);
      failure(request.id, -32603, errorMessage(error, data), data);
    }
  } finally {
    if (request?.method === "tools/call") {
      callsInProgress.delete(request.id);
      cancelledCalls.delete(request.id);
      callNames.delete(request.id);
    }
  }
});

// The host ends the session by closing input or by a signal, so the server exits once its cleanup ends, or after a short grace period,
// even when index preparation, a store sync, or a child process started meanwhile would keep it alive.
// Claude Code sends SIGINT and then SIGTERM about a tenth of a second apart, and ends the process soon after, so the stores' pending syncs go to a detached process first.
// On Windows a signal ends the process without running any of its code, so a detached watcher holds the pending syncs while any are pending and finishes them however the server ends.
configureRecordSync({ watchPending: true, log });
const CLOSE_GRACE_MS = 5000;
let closing = false;
async function stop(reason: string) {
  if (closing) return;
  closing = true;
  handOffRecordSyncs();
  log.info("process_stopping", { reason });
  unmarkToolsListed();
  const deadline = setTimeout(() => process.exit(0), CLOSE_GRACE_MS);
  deadline.unref();
  try {
    for (const controller of pendingWaits.values()) controller.abort();
    cancelVerifications();
    stopClaimRenewals();
    for (const timer of [...deferredHolds]) stopDeferredHold(timer);
    await Promise.all([nativeSemanticRuntime.close(), reviewServers.close(), Promise.allSettled([...endingWaits])]);
    // A write that the cleanup finished has its sync handed off too.
    handOffRecordSyncs();
    // A sync already running ends before the process does, within the grace period, so none of its Git commands outlives the process
    // in a store clone that the personal server or its caller removes next, which Windows refuses while one runs there.
    await recordSyncsEnded(CLOSE_GRACE_MS);
  } finally {
    await log.flush();
    process.exit(0);
  }
}
input.on("close", () => void stop("input closed"));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void stop(signal));
