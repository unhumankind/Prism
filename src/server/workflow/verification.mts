import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertInput, describeErrors } from "./artifact-schema.mjs";
import { configuredCommand, findComponent, readComponents } from "./components.mjs";
import { deriveDependencies, graphWaitPeriod, resolveCommit } from "./component-dependencies.mjs";
import type { DerivedDependencies } from "./component-dependencies.mjs";
import type { ComponentRuntime } from "../repository-intelligence/repository-unit-types.mjs";
import { dependencyNotice } from "./dependency-notices.mjs";
import { changedBlobs, objectsAt } from "./git-objects.mjs";
import { sessionCommandEnvironmentOf } from "../machine-environment.mjs";
import { appendRecord, listRecordEntries, locateRecord, readStoreFileBytes, recordStoreOf, STORE_FILE_BOUNDS } from "./record-store.mjs";
import { repositoryId } from "./repository-names.mjs";
import { changedPaths, contentTree, crossesComponent, setSliceRef, treeId, treeReadable } from "./slice-gate.mjs";
import { acceptedDesign, checkFrozenTests, designProblems } from "./slice-design.mjs";
import { answerSandboxAskInChat, readCoordinationState, updateCoordinationState } from "./state.mjs";
import { reviewAppReach } from "../session/review-app-reach.mjs";
import { refuseShipped } from "./shipped-history.mjs";
import { readWorkflowConfig } from "./workflow-config.mjs";
import { KIND_ACCEPTS } from "./gate-resolutions.mjs";
import { allowedResolution, allows as allowsCommand, askResolution, chosenOption, dataDirectoryOf, readEarlierAnswer, readEarlierApprovals, recordSandboxAsk, sameShown, SANDBOX_EXIT, shownQuestion, stateGate, withSandboxAsks, type SandboxAsk } from "./sandbox-asks.mjs";
import { markImplementer, reusedFrom, sliceTestCommand, testCommandState } from "./test-commands.mjs";
import { publicRemote } from "./remote-url.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { type HarnessFacts, type SandboxReason, harnessSandbox, keptSandbox, sandboxReasonText } from "../session/harness-sandbox.mjs";
import { execGit, execGitAsync } from "../git.mjs";

export { publicRemote };

const OUTPUT_TAIL_BYTES = 64 * 1024;
const RECORDED_TAIL_CHARS = 4000;
const RETURNED_TAIL_CHARS = 20000;
const BRIEF_TAIL_CHARS = 1500;
const MAX_FAILING_NAMES = 20;
const MAX_TRACKED_FAILURES = 1000;
const MAX_CROSSING_PATHS = 200;
const MAX_RUN_FILES = 2000;
const DEFAULT_TIMEOUT_MINUTES = 30;
const PROGRESS_MS = 30000;
const KILL_GRACE_MS = 5000;
const ALLOW = "allow";
const DECLINE = "decline";

export class VerificationError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "VerificationError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: string, message: string, details?: Record<string, unknown>) => new VerificationError(code, message, details);
const text = { type: "string", minLength: 1, maxLength: 2000 };
const slug = { type: "string", minLength: 1, maxLength: 120 };
export const VERIFY_SLICE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    projectRoot: text,
    initiative: slug,
    slice: slug,
    approvalGate: { type: "string", pattern: "^gate-[0-9a-f]{8,32}$" },
    chatApproval: { type: "object", additionalProperties: false, properties: { quote: { type: "string", minLength: 1, maxLength: 800 } }, required: ["quote"] },
    contractDefects: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", additionalProperties: false, properties: { clause: text, reason: text }, required: ["clause", "reason"] } },
    dependents: { type: "boolean" }
  },
  required: ["projectRoot", "initiative", "slice"]
};

const digest = (value: any) => createHash("sha256").update(value).digest("hex");

// An approval is keyed by the real working folder and the command text, so the same command in another folder asks again.
const approvalKey = (cwd: string, command: string) => digest(`${cwd}\n${command}`);

/** The test command a project configures in .prism/workflow.md under Stack. */
// A project with no tests yet configures `- Test command: none yet`, which never passes a run as a no-op command would.
export const TEST_COMMAND_PLACEHOLDER = /^none yet$/i;
const PLACEHOLDER_MESSAGE = "The project has no tests yet: its test command is the placeholder none yet, so Prism has nothing to run. The slice that adds the project's test runner sets the real command in .prism/workflow.md, and verification runs that command once it is set.";

function refusePlaceholder(command: string, details = {}) {
  if (TEST_COMMAND_PLACEHOLDER.test(command)) throw fail("test_command_placeholder", PLACEHOLDER_MESSAGE, details);
}

export async function configuredTestCommand(projectRoot: string) {
  const config = await readWorkflowConfig(projectRoot);
  const command = config.sections?.Stack?.["Test command"]?.trim();
  return { config, command: command && !/^n\/a$/i.test(command) ? command : null };
}

// The initiative's slices as its record holds them, or an empty object when it cannot be read.
async function recordedSlices(root: string, initiative: string) {
  const located = await locateRecord(root, { kind: "initiative", initiative });
  try { return parseStoreJson((await readStoreFileBytes(located.target, STORE_FILE_BOUNDS.initiative))?.toString("utf8") ?? "null")?.slices ?? {}; }
  catch { return {}; }
}

/**
 * A failed answer for a slice whose component changes the configuration at HEAD does not declare, so its command does not run, or null when HEAD declares each one.
 * The changes are written into the checkout when the slice starts, and a commit of the slice carries them, so every checkout that verifies the commit reads the same components.
 */
async function uncommittedComponentChanges(root: string, initiative: string, slice: string) {
  const changes = (await recordedSlices(root, initiative))[slice]?.componentChanges;
  if (!Array.isArray(changes) || !changes.length) return null;
  const { undeclaredChanges } = await import("./component-changes.mjs");
  const { workflowConfigOf } = await import("./workflow-config.mjs");
  const at = async (file: string) => {
    const shown = await execGitAsync(["cat-file", "blob", `HEAD:${file}`], { cwd: root, encoding: "buffer" }).catch(() => null);
    return shown === null ? null : shown.stdout;
  };
  let undeclared = changes;
  try { undeclared = undeclaredChanges(readComponents(workflowConfigOf(await at(".prism/workflow.yaml"), await at(".prism/workflow.md")).config), changes); }
  catch { undeclared = changes; }
  if (!undeclared.length) return null;
  const named = undeclared.map((item: any) => item.change === "rename" ? `rename ${item.from} to ${item.component}` : item.change === "add" ? `add ${item.component} at ${item.folder}` : `remove ${item.component}`).join(", ");
  return { status: "failed", reason: "component_change_uncommitted", slice, componentChanges: undeclared, message: `The configuration at HEAD does not declare this slice's component changes (${named}), so the command did not run. Prism wrote them into .prism/workflow.yaml when the slice started; commit that change with the slice's code, then call verify_slice again.` };
}

// The component a slice's accepted design recorded, as <repository>/<component>, or undefined for a slice accepted before components existed.
async function recordedComponent(root: string, initiative: string, slice: string) {
  return (await recordedSlices(root, initiative))[slice]?.component ?? undefined;
}

// A project-relative folder with forward slashes, "" for the project root, or null for a path outside the project.
function projectFolder(root: string, target: any) {
  const relative = path.relative(root, target);
  if (relative === "") return "";
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/");
}

/**
 * What a slice's verification runs and where: { config, command, folder, declaredFolder, cwd, component, declaration }, where cwd is the real path the command runs in,
 * folder is that path project-relative and "" for the project root, declaredFolder is the component's folder as declared,
 * and component is null for a slice without one, which reads no components and runs the repository's command in the project root.
 * A slice with a component runs that component's own command in its folder, or the repository's command in the project root when it declares none.
 * Every refusal comes before any approval is asked.
 */
async function verificationTarget(root: string, initiative: string, slice: string, design: any = null) {
  const identity = await recordedComponent(root, initiative, slice);
  if (identity === undefined) {
    const { config, command } = await configuredTestCommand(root);
    if (!command) throw fail("test_command_missing", "The project configures no test command. Add one under ## Stack in .prism/workflow.md as - Test command: <command>, or - Test command: none yet while the project has no tests.");
    refusePlaceholder(command);
    return { config, command, folder: "", declaredFolder: "", cwd: root, component: null, declaration: null };
  }
  const config = await readWorkflowConfig(root);
  const declaration = readComponents(config);
  const component = findComponent(declaration, identity);
  if (component === null) {
    const components = declaration.components.map((item) => item.identity);
    throw fail("component_unknown", `The slice ${slice} records the component ${identity}, which is not a component of this repository now. Declare it again under ## Components in .prism/workflow.md, or accept the design again with one of ${components.join(", ")}.`, { slice, component: identity, components });
  }
  // A slice accepted since slices record their command runs the command its own record names, in its folder, whatever the configuration says now; only a slice accepted before reads the configuration.
  const slices = Object.keys(await recordedSlices(root, initiative));
  const fixed = await sliceTestCommand(root, initiative, slice, declaration, component, slices, { acceptedAt: design?.acceptedAt ?? null });
  if (fixed?.needed) return { config, needed: fixed.needed, component, declaration };
  if (fixed?.none) throw fail("test_command_none", `The component ${component.identity} is recorded as having no tests, so verification of ${slice} has nothing to run and never passes. Its next verification asks for a new command once a test runner or test script appears among its manifest files.`, { slice, component: component.identity, gate: fixed.none.gate });
  if (fixed?.ready) return { config, ...await folderTarget(root, component, fixed.command, fixed.folder), component, declaration, testCommand: fixed.testCommand };
  return { config, ...await componentTarget(root, declaration, component), component, declaration };
}

/**
 * Where a component's tests run: { command, folder, declaredFolder, cwd }, by clause 16 of the components contract.
 * A component with its own command runs it in its folder, and any other component runs the repository's command in the project root.
 * It refuses a missing command with test_command_missing, a working folder that does not exist with component_folder_missing,
 * and one that leads outside the project through a symbolic link with component_folder_outside.
 */
async function componentTarget(root: string, declaration: any, component: any) {
  const { command, folder: declaredFolder } = configuredCommand(declaration, component);
  if (!command) {
    const message = component === declaration.root ? "The project configures no test command. Add one under ## Stack in .prism/workflow.md as - Test command: <command>." : `Neither the component ${component.identity} nor the project configures a test command. Add one under the component in ## Components as - Test command: <command>, or under ## Stack in .prism/workflow.md.`;
    throw fail("test_command_missing", message, { component: component.identity });
  }
  refusePlaceholder(command, { component: component.identity });
  return folderTarget(root, component, command, declaredFolder);
}

// Where a command runs in a component's folder: { command, folder, declaredFolder, cwd }, refusing a folder that does not exist or leads outside the project.
async function folderTarget(root: string, component: any, command: string, declaredFolder: string) {
  let cwd = null;
  try {
    const resolved = await realpath(path.join(root, declaredFolder));
    if ((await stat(resolved)).isDirectory()) cwd = resolved;
  } catch { cwd = null; }
  if (cwd === null) throw fail("component_folder_missing", `The folder ${declaredFolder} of the component ${component.identity}, where its test command runs, does not exist or is not a folder.`, { component: component.identity, folder: declaredFolder });
  // A folder is declared by its text, while a symbolic link on its path can lead anywhere, so the command runs only in a folder of the project.
  const folder = projectFolder(root, cwd);
  if (folder === null) throw fail("component_folder_outside", `The folder ${declaredFolder} of the component ${component.identity} leads outside the project through a symbolic link, so Prism does not run its test command there. Point the component at a folder inside the project.`, { component: component.identity, folder: declaredFolder });
  return { command, folder, declaredFolder, cwd };
}

// Every result that names a command also names the folder it runs in, for a slice with a component that component, and for a slice with its own record how its command was chosen.
const named = (target: any) => ({ command: target.command, folder: target.folder, ...(target.component ? { component: target.component.identity } : {}), ...(target.testCommand ? { testCommand: target.testCommand } : {}) });

/** Record that a slice's verification needs a new test command, as a failed run entry that ran nothing, and return the test_command_needed result. */
async function commandNeeded(root: string, initiative: string, slice: string, target: any, design: any) {
  const at = new Date().toISOString();
  const id = `verification-${String(Date.now()).padStart(15, "0")}-${randomBytes(3).toString("hex")}`;
  const { needed } = target;
  const checkout = await checkoutOf(root, target.config).catch(() => null);
  const stored = await appendRecord(root, { kind: "runs", initiative, slice }, id, { kind: "verification", startedAt: at, finishedAt: at, command: null, component: needed.component, designAcceptedAt: design.acceptedAt, durationMs: 0, exitCode: null, signal: null, timedOut: false, passed: false, reason: "test_command_needed", state: needed.state, stale: needed.stale, changedManifests: needed.changedManifests, missing: needed.missing, gate: needed.gate, outputTail: "", tree: null, checkout });
  return { status: "test_command_needed", slice, component: needed.component, state: needed.state, stale: needed.stale, changedManifests: needed.changedManifests, missing: needed.missing, gate: needed.gate, run: stored.path, message: needed.message };
}

async function gateChange(projectRoot: string, initiative: string, changes: any) {
  for (let attempt = 0; ; attempt += 1) {
    const current = await readCoordinationState({ projectRoot, initiative });
    try {
      return await updateCoordinationState({ projectRoot, initiative, expectedRevision: current.revision, changes });
    } catch (error) {
      if (error.code !== "revision_conflict" || attempt >= 3) throw error;
    }
  }
}

// The approval gates follow the rule for every decision gate: the situation, each option's consequence, and a recommendation.
const APPROVAL_CONTEXT = "A slice is done only when Prism itself runs the project's tests and they pass. Prism has not run this command in this folder on this machine before, and the agent's harness runs its commands in a sandbox, or Prism cannot tell whether it does, so it asks you once. Prism runs no sandbox of its own: whatever the command runs, runs with your shell and your rights outside any sandbox, so check that it is the test command you expect.";
// The gate names the configuration file the project's settings come from, which a person or the settings screen may have changed.
const configFileOf = (config: any) => (typeof config?.file === "string" ? config.file : ".prism/workflow.md");
const APPROVAL_RECOMMENDATION = { option: ALLOW, reason: "Allow it when it is the test command you configured for this project; decline when you do not recognize it." };

// The folder is the one the command runs in, project-relative, and a component folder that leads there through a link is named beside it, so the question holds no path of the user's machine.
function approvalQuestion(command: string, folder: string, declaredFolder: any, key: any) {
  const place = `${folder === "" ? "the project root" : `the folder ${folder}`}${declaredFolder && declaredFolder !== folder ? `, where the component folder ${declaredFolder} leads` : ""}`;
  return [
    "Allow Prism to run this test command to verify slices in this project?",
    "",
    command,
    "",
    `Prism runs it with your shell in ${place}. A changed command, or the same command in another folder, asks again.`,
    `Approval key: ${key.slice(0, 12)}`
  ].join("\n");
}

// Where this session can reach a review app, or Prism cannot tell, the ask to run a test command outside a harness's sandbox accepts only the person's answer there.
export const ONLY_REVIEW_APP = "The ask to run a test command outside a harness's sandbox accepts only the person's answer in a review app, on this or any machine that shares the records; call verify_slice without chatApproval and wait for the answer with wait_for_user_gate.";

function refuseChatApproval(approvalGate: any): never {
  throw fail("resolution_not_accepted", ONLY_REVIEW_APP, { ...(approvalGate ? { gate: approvalGate } : {}), kind: SANDBOX_EXIT, resolver: "quoted-answer", accepts: [...KIND_ACCEPTS[SANDBOX_EXIT]] });
}

// Where no review app is reachable, the person's chat answer, quoted word for word, answers only an ask that this machine's verification made and keeps with its own copy of the question.
const noReviewApp = () => reviewAppReach().reachable === "unreachable";
export const CHAT_ELSEWHERE = "chatApproval answers only an ask that this machine's verification made and keeps; call verify_slice without approvalGate and chatApproval to ask again.";
const QUOTE_DID_NOT_COUNT = "The person's chat answer did not count: this gate no longer shows the question Prism asked, so Prism closed it and asks again.";

/**
 * This machine's own open ask that a chat answer names by its gate, of this project and initiative and of this dependents' scope or of no scope: one that keeps Prism's copy of its question
 * and has not counted an allow, or a validation_failed refusal. Gate ids are unique only within an initiative, so the project, initiative, and scope keep another initiative's ask out.
 */
function ownChatAsk(asks: SandboxAsk[], approvalGate: any, root: string, initiative: string, scope?: string) {
  const ask = approvalGate ? asks.find((item) => item.gate === approvalGate && item.root === root && item.initiative === initiative && item.scope === scope && !item.allowedBy && item.asked) : undefined;
  if (!ask) throw fail("validation_failed", CHAT_ELSEWHERE);
  return ask;
}

/**
 * Answers this machine's own ask with the person's quoted chat answer: the resolution that allows it, which its asking now records as a quoted answer,
 * or null when the gate no longer reads as the question Prism asked, which closes it without counting the quote, so verification asks again.
 */
async function chatAllow(root: string, ask: SandboxAsk, quote: string) {
  const { counted } = await answerSandboxAskInChat({ projectRoot: root, initiative: ask.initiative, id: ask.gate, askedAt: ask.askedAt, quote, choice: ALLOW, notCounted: QUOTE_DID_NOT_COUNT, matches: (gate) => sameShown(shownQuestion(gate), ask.asked) });
  if (!counted) return null;
  const resolution = await askResolution(root, ask);
  return allowsCommand(resolution, { ownAsk: true }) ? resolution : null;
}

// An ask that the earlier release left open in its approval file counts as this machine's ask while its gate is pending, read at the gate's own askedAt.
async function earlierAsk(root: string, id: string, request: any): Promise<SandboxAsk | null> {
  if (!request || typeof request.initiative !== "string") return null;
  const found = await stateGate(root, request.initiative, id);
  if (!found?.pending || typeof found.gate.askedAt !== "string") return null;
  const pairs = request.kind === "dependents" ? (Array.isArray(request.pairs) ? request.pairs : []) : [{ key: request.key, command: null, folder: null }];
  const commands = pairs.filter((item: any) => typeof item?.key === "string").map((item: any) => ({ key: item.key, command: typeof item.command === "string" ? item.command : "", cwd: "", folder: typeof item.folder === "string" ? item.folder : "" }));
  if (!commands.length) return null;
  // An earlier release kept its own copy of the question with the request, and the answer its review page showed in gate-answers/, which count here as this machine's own.
  const asked = request.asked && typeof request.asked === "object" ? shownQuestion(request.asked) : null;
  const answered = asked ? await readEarlierAnswer(request.initiative, id) : null;
  return { gate: id, initiative: request.initiative, askedAt: found.gate.askedAt, root, ...(request.kind === "dependents" ? { scope: request.scope } : {}), ...(asked ? { asked } : {}), ...(answered ? { answered } : {}), commands };
}

/**
 * Where an ask stands: { allowedBy } once the person's review app allow counts, { status: "declined" | "approval_unclear", note } for an answer that does not allow,
 * { status: "approval_needed" } while nobody answered, or null when the ask ended without an answer, which asks again.
 * An answer ends the ask, so its gate is resolved, and a counted allow stays in this machine's asks.
 */
async function askStanding(root: string, ask: SandboxAsk) {
  // An answer counts only for the question exactly as Prism asked it: what this machine's review page showed when the person answered, or else the gate as its state holds it,
  // must match Prism's own copy, and an allow must pick Prism's own allow option; otherwise the gate closes, this ask ends without counting, and verification asks again.
  const found = ask.asked ? await stateGate(root, ask.initiative, ask.gate) : null;
  const closing = (reason: string) => async () => {
    if ((await stateGate(root, ask.initiative, ask.gate))?.pending) await gateChange(root, ask.initiative, { gateOperations: [{ op: "resolve", id: ask.gate, reason }] }).catch(() => {});
    return null;
  };
  const mismatched = () => (found?.pending ? gateChange(root, ask.initiative, { gateOperations: [{ op: "resolve", id: ask.gate, reason: MISMATCHED_ANSWER_REASON }] }).catch(() => {}) : Promise.resolve()).then(() => null);
  const unrecorded = closing(UNRECORDED_ALLOW_REASON);
  if (ask.asked) {
    const stated = found && found.gate.askedAt === ask.askedAt ? shownQuestion(found.gate) : null;
    if (!sameShown(stated, ask.asked) || (ask.answered && !sameShown(ask.answered.shown, ask.asked))) return mismatched();
  }
  const resolution = await askResolution(root, ask);
  // An ask that an earlier release made before Prism kept its own copy of the question cannot show that the page showed Prism's words, so it never allows:
  // unanswered or allowed, it closes with a reason that says so, and verification asks again; a decline or a note acts as for any ask.
  if (!ask.asked && !(resolution?.resolver === "review-app" && resolution.outcome === "answered" && resolution.choice !== ALLOW)) return closing(EARLIER_ASK_REASON)();
  const own = Boolean(ask.asked);
  if (!resolution) return (await stateGate(root, ask.initiative, ask.gate))?.pending ? { status: "approval_needed" } : null;
  const resolve = () => gateChange(root, ask.initiative, { gateOperations: [{ op: "resolve", id: ask.gate }] }).catch(() => {});
  const pending = (await stateGate(root, ask.initiative, ask.gate))?.pending;
  if (allowsCommand(resolution, { ownAsk: own })) {
    if (ask.asked && ask.answered && !sameShown(ask.answered.chosen, chosenOption(ask.asked, ALLOW))) return mismatched();
    // Without a record store outside the project, the coordination state lives where a sandboxed agent may write, so a review app allow of this machine's own ask
    // counts only when this machine's review page kept what it showed as the person answered; an allow the state alone holds closes the gate, which asks again.
    if (own && resolution.resolver === "review-app" && !ask.answered && !(await recordsOutsideProject(root))) return unrecorded();
    if (pending) await resolve();
    return { allowedBy: resolution };
  }
  if (resolution.resolver === "review-app" && resolution.outcome === "answered") {
    if (pending) await resolve();
    // An answer with a note and no choice neither allows nor declines the command.
    return { status: resolution.choice === DECLINE ? "declined" : "approval_unclear", note: resolution.note ?? null };
  }
  return null;
}

const UNRECORDED_ALLOW_REASON = "No answer in this machine's review app allowed this command, so Prism closed this gate and asks again.";

// Whether the coordination state lives in a record store outside the project, where an agent working in the project cannot write a person's answer.
const recordsOutsideProject = (root: string) => recordStoreOf(root).then((store) => Boolean(store?.external), () => false);

const EARLIER_ASK_REASON = "Prism asked this question before it kept its own copy of the questions it asks, so it cannot check what the review page showed; Prism closed this gate and asks again.";

const MISMATCHED_ANSWER_REASON = "No answer in a review app allowed this command: the question the review page showed did not match the one Prism asked, so Prism closed this gate and asks again.";

// Only the person's answer in a review app allows a command, and only on the machine whose verification asked: this machine's asks, or the earlier approval file, which Prism never writes.
// An approval is keyed by the real working folder and the command text, so an approval given before components existed, keyed by the project root, still allows that command there.
async function approval({ root, initiative, slice, command, folder, declaredFolder, cwd, approvalGate, chatApproval, dataDirectory, reason, harness, configFile = ".prism/workflow.md" }: { root: string; initiative: string; slice: string; command: string; folder: string; declaredFolder: any; cwd: string; approvalGate: any; chatApproval?: any; dataDirectory: any; reason: SandboxReason; harness: string | null; configFile?: string }) {
  const key = approvalKey(cwd, command);
  const earlier = await readEarlierApprovals(dataDirectory);
  return withSandboxAsks(async (asks) => {
    const mismatch = () => fail("approval_mismatch", `The gate ${approvalGate} asked about another test command or folder. Call verify_slice without approvalGate to ask about the configured one.`);
    const asksOther = (ask: SandboxAsk) => ask.scope !== undefined || ask.commands.length !== 1 || ask.commands[0].key !== key;
    let ask: SandboxAsk | null = null;
    let chatEnded = false;
    if (chatApproval) {
      const own = ownChatAsk(asks, approvalGate, root, initiative);
      if (asksOther(own)) throw mismatch();
      const allowedBy = await chatAllow(root, own, chatApproval.quote);
      if (allowedBy) {
        asks.splice(asks.indexOf(own), 1, { ...own, commands: [{ key, command, cwd, folder }], allowedBy });
        return { approved: true, key, allowedBy };
      }
      asks.splice(asks.indexOf(own), 1);
      chatEnded = true;
    }
    const allowedBy = allowedResolution(asks, earlier, key);
    if (allowedBy) return { approved: true, key, allowedBy };
    const named = approvalGate && !chatEnded ? asks.find((item) => item.gate === approvalGate && item.initiative === initiative && !item.allowedBy) ?? await earlierAsk(root, approvalGate, earlier.requests[approvalGate]) : null;
    if (named && asksOther(named)) throw mismatch();
    ask = named ?? asks.find((item) => !item.allowedBy && item.scope === undefined && item.initiative === initiative && item.commands.length === 1 && item.commands[0].key === key) ?? null;
    if (!ask) {
      for (const [id, request] of Object.entries<any>(earlier.requests)) {
        if (request?.kind === "dependents" || request?.key !== key || request?.initiative !== initiative) continue;
        ask = await earlierAsk(root, id, request);
        if (ask) break;
      }
    }
    if (ask) {
      const own = asks.includes(ask);
      const standing: any = await askStanding(root, ask);
      if (standing?.allowedBy) {
        const kept = { ...ask, commands: [{ key, command, cwd, folder }], allowedBy: standing.allowedBy };
        if (own) asks.splice(asks.indexOf(ask), 1, kept); else asks.push(kept);
        return { approved: true, key, allowedBy: standing.allowedBy };
      }
      if (standing?.status === "approval_needed") {
        // An ask the earlier release left open becomes this machine's own, so it counts here once the person allows it.
        if (!own) asks.push({ ...ask, commands: [{ key, command, cwd, folder }] });
        return { approved: false, key, status: "approval_needed", gateId: ask.gate };
      }
      if (own) asks.splice(asks.indexOf(ask), 1);
      if (standing) return { approved: false, key, status: standing.status, gateId: ask.gate, note: standing.note };
    }
    const operation = { op: "ask", kind: "decision", slice, question: approvalQuestion(command, folder, declaredFolder, key), context: `${APPROVAL_CONTEXT} ${sandboxReasonText(reason, harness)}`, artifacts: [configFile], options: [
      { id: ALLOW, label: "Allow this command", consequence: "Prism runs it now and on every later verification on this machine that uses this exact command in this folder." },
      { id: DECLINE, label: "Decline", consequence: "Prism does not run it, and the slice stays unverified until the command changes or you allow it." }
    ], recommended: APPROVAL_RECOMMENDATION };
    const opened = await gateChange(root, initiative, { gateOperations: [operation] });
    const gate = opened.openedGates[0];
    const askedAt = await askedAtOf(root, initiative, gate);
    await recordSandboxAsk(root, initiative, { id: gate.id, askedAt }, [{ command, folder }]);
    asks.push({ gate: gate.id, initiative, askedAt, root, asked: shownQuestion(operation), commands: [{ key, command, cwd, folder }] });
    return { approved: false, key, status: "approval_needed", gateId: gate.id };
  });
}

// The askedAt that the ask set on the gate it opened, as the coordination state holds it.
async function askedAtOf(root: string, initiative: string, opened: any) {
  if (typeof opened?.askedAt === "string") return opened.askedAt;
  const found = await stateGate(root, initiative, opened.id);
  if (typeof found?.gate?.askedAt !== "string") throw fail("invalid_state", `The ask ${opened.id} has no askedAt in the coordination state, so Prism cannot keep it.`);
  return found.gate.askedAt;
}

function tail(value: any, limit: number) {
  return value.length > limit ? value.slice(value.length - limit) : value;
}

// Windows has no process groups and killing the shell leaves the command it started running, so there the whole tree is ended by taskkill.
export function killGroup(child: any, signal: any) {
  if (process.platform === "win32") {
    if (!child.pid) return;
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
    killer.on("error", () => { try { child.kill(signal); } catch { /* The process already ended. */ } });
    return;
  }
  try { process.kill(-child.pid, signal); }
  catch { try { child.kill(signal); } catch { /* The process already ended. */ } }
}

// The plugin's MCP definitions set NODE_USE_ENV_PROXY for the server's own downloads and PRISM_MCP_TOOLS for the tools that this server
// lists, and the host sets the plugin's root and data directories for the server. A test command inherits none of them, so it runs as it would in the user's shell: Node would warn on
// stderr under the proxy setting, and a project that reads plugin data, such as Prism itself, would read the host's.
// The store Git settings that the personal server hands a context are its store clones' alone, so a test command never sees them either.
// Under the personal server, a context runs with only the machine's variables and Prism's own, so a test command takes the environment of
// the session that asked for the run, which the server handed this context alone, as it would run in that session's own shell.
const SERVER_ONLY = /^(?:NODE_USE_ENV_PROXY|CLAUDE_PLUGIN_\w+|PLUGIN_DATA|PLUGIN_ROOT|PRISM_STORE_GIT_ENV|PRISM_MCP_TOOLS)$/;
export function commandEnvironment(session: Readonly<Record<string, string>> | null = sessionCommandEnvironmentOf()) {
  return Object.fromEntries(Object.entries<any>(session ?? process.env).filter(([name]) => !SERVER_ONLY.test(name)));
}

// Every command runs directly as a child of the server, with its environment and rights: Prism starts no sandbox of its own.
function execute(command: string, cwd: string, { signal, timeoutMs, onProgress, logPath = null }: { signal: any; timeoutMs: number; onProgress: any; logPath?: any }) {
  return new Promise<any>((resolve) => {
    // The log receives every byte as it arrives, so it holds the whole output while memory keeps only the end.
    let log = logPath ? createWriteStream(logPath) : null;
    log?.on("error", () => { log = null; });
    const started = Date.now();
    let output = "", timedOut = false, cancelled = false, forced: any = null;
    const child = spawn(command, { cwd, env: commandEnvironment(), shell: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    // Only the end of the output is kept, so failing test names are read line by line as the output arrives, before it is cut.
    const failing = new Set();
    const scanners = new Map();
    const scan = (stream: any, text: string, end = false) => {
      const lines = `${scanners.get(stream) ?? ""}${text}`.split(/\r?\n/);
      scanners.set(stream, end ? "" : tail(lines.pop(), OUTPUT_TAIL_BYTES));
      for (const line of lines) if (failing.size < MAX_TRACKED_FAILURES) { const name = failingName(line); if (name) failing.add(name); }
    };
    const collect = (stream: any) => (chunk: any) => {
      const text = chunk.toString("utf8");
      log?.write(chunk);
      output = tail(output + text, OUTPUT_TAIL_BYTES);
      scan(stream, text);
    };
    child.stdout.on("data", collect("stdout"));
    child.stderr.on("data", collect("stderr"));
    const stop = () => {
      killGroup(child, "SIGTERM");
      forced = setTimeout(() => killGroup(child, "SIGKILL"), KILL_GRACE_MS);
      forced.unref();
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    const ticker = onProgress ? setInterval(() => onProgress(Math.round((Date.now() - started) / 1000), tail(output, 300)), PROGRESS_MS) : null;
    const abort = () => { cancelled = true; stop(); };
    signal?.addEventListener("abort", abort, { once: true });
    // A cancel that arrived while the run was being set up has already fired, so it stops the command now.
    if (signal?.aborted) abort();
    const finish = (exitCode: any, exitSignal: any, spawnError?: any) => {
      clearTimeout(timer);
      clearTimeout(forced);
      if (ticker) clearInterval(ticker);
      signal?.removeEventListener("abort", abort);
      for (const stream of scanners.keys()) scan(stream, "", true);
      if (spawnError) log?.write(`${spawnError.message}\n`);
      const done = { exitCode, signal: exitSignal, timedOut, cancelled, output: spawnError ? `${output}${spawnError.message}\n` : output, failing: [...failing], durationMs: Date.now() - started };
      if (!log) { resolve({ ...done, logged: false }); return; }
      const written = log;
      written.end(() => resolve({ ...done, logged: log === written }));
    };
    child.on("error", (error: Error) => finish(null, null, error));
    child.on("close", (code: number | null, exitSignal: NodeJS.Signals | null) => finish(code, exitSignal));
  });
}

/** A local path under the home folder written from ~, as a shared record names it, and any other path as it is. */
export function homeRelative(file: string) {
  const home = os.homedir();
  const relative = path.relative(home, file);
  return home && relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? `~/${relative.split(path.sep).join("/")}` : file;
}

// The full output stays in local plugin data, outside the project, so a caller reads it only when the brief result is not enough.
async function logPathFor(dataDirectory: any, root: string, initiative: string, slice: string, id: string) {
  try {
    const directory = path.join(dataDirectoryOf(dataDirectory), "verification-logs", digest(root).slice(0, 16), initiative, slice);
    await mkdir(directory, { recursive: true });
    return path.join(directory, `${id}.log`);
  } catch { return null; }
}

/**
 * The changed paths since a slice started that a change of another slice explains:
 * a frozen test of another slice that holds its frozen content, or is absent while that slice is not started,
 * and a path that another slice's latest passing run changed, when that run finished after this slice's start content was recorded and the path still holds the content it tested.
 * An exception whose contents Git cannot read does not apply, including one whose recorded tree is not a Git object identifier.
 */
async function othersChanges(root: string, initiative: string, slice: string, design: any, changed: any) {
  const explained = new Set();
  const slices = await recordedSlices(root, initiative);
  const pending = new Set(changed);
  for (const [key, other] of Object.entries<any>(slices)) {
    if (key === slice || !Array.isArray(other?.design?.frozenTests)) continue;
    for (const item of other.design.frozenTests) {
      if (!pending.has(item?.path)) continue;
      const state = await checkFrozenTests(root, [item]);
      if (!state.changed.length && (!state.missing.length || other.status === "not-started")) explained.add(item.path);
    }
  }
  const since = Date.parse(design.startRecordedAt ?? "");
  if (Number.isNaN(since)) return explained;
  for (const [key, other] of Object.entries<any>(slices)) {
    const theirs = other?.design;
    if (key === slice || !theirs?.startTree || designProblems(theirs).length) continue;
    const runs = await listRecordEntries(root, { kind: "runs", initiative, slice: key }).catch(() => []);
    const latest = runs.filter((item) => item.entry?.kind === "verification" && item.entry.passed === true).at(-1)?.entry;
    // Only a run of the other slice's current start, finished after this slice's start content, explains a change, and only when its tree is a Git object identifier.
    if (!latest || !treeId(latest.tree) || !treeId(theirs.startTree) || !(Date.parse(latest.finishedAt) > since) || (theirs.startRecordedAt && !(Date.parse(latest.finishedAt) > Date.parse(theirs.startRecordedAt)))) continue;
    const made = await changedPaths(root, theirs.startTree, latest.tree);
    const differs = made === null ? null : await changedPaths(root, latest.tree, design.currentTree);
    if (made === null || differs === null) continue;
    const moved = new Set(differs);
    for (const file of made) if (pending.has(file) && !moved.has(file)) explained.add(file);
  }
  return explained;
}

/**
 * The changed paths since a slice started that leave its component, sorted, or null when Git can no longer read or compare the start content.
 * Every path added, changed, or removed counts, except those another slice's change explains, and a path crosses by the declaration recorded with the start content, which the caller checked is there.
 */
async function crossingPaths(root: string, initiative: string, slice: string, { component, declaration }: { component: any; declaration: any }, design: any, tree: string) {
  if (!await treeReadable(root, design.startTree)) return null;
  const changed = await changedPaths(root, design.startTree, tree);
  if (changed === null) return null;
  if (!changed.length) return [];
  const explained = await othersChanges(root, initiative, slice, { ...design, currentTree: tree }, changed);
  const folder = component === declaration.root ? "" : component.folder;
  return changed.filter((file) => !explained.has(file) && crossesComponent(design.startDeclaration, component.identity, folder, file)).sort();
}

// Whether the work tree's changes since a slice with a component started already leave that component, so its run would fail at the boundary check without running its command.
async function crossesNow(root: string, initiative: string, slice: string, target: any, design: any) {
  if (!target.component || !design.startTree || !design.startDeclaration) return false;
  const frozen = await checkFrozenTests(root, design.frozenTests);
  if (frozen.changed.length || frozen.missing.length) return false;
  const tree = await contentTree(root, target.config).catch(() => null);
  if (!tree) return false;
  const crossing = await crossingPaths(root, initiative, slice, target, design, tree).catch(() => null);
  return Boolean(crossing?.length);
}

/**
 * The files a run records for the content it tested: { files, filesFrom, filesTruncated? }, files { path, blob } sorted by path for each path that differs from the slice's start content, plus each frozen test,
 * blob the Git blob hash of the tested bytes or null for a removed path, at most MAX_RUN_FILES of them.
 * A slice without start content that Git can read records its frozen tests only, with filesFrom frozen-tests; no file bytes are ever recorded.
 */
async function runFiles(root: string, design: any, tree: string) {
  const frozen = design.frozenTests.map((item: any) => item?.path).filter((item: any) => typeof item === "string");
  const changed = treeId(design.startTree) && await treeReadable(root, design.startTree) ? await changedBlobs(root, design.startTree, tree) : null;
  const blobs = new Map((changed ?? []).map((item) => [item.path, item.blob]));
  const tested = await objectsAt(root, tree, frozen);
  for (const file of frozen) blobs.set(file, tested?.get(file) ?? null);
  const files = [...blobs].map(([file, blob]) => ({ path: file, blob })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { files: files.slice(0, MAX_RUN_FILES), filesFrom: changed === null ? "frozen-tests" : "start-content", ...(files.length > MAX_RUN_FILES ? { filesTruncated: true } : {}) };
}

async function verificationRun({ root, initiative, slice, target, key, allowedBy = null, design, sandbox, signal, onProgress, dataDirectory }: { root: string; initiative: string; slice: string; target: any; key: any; allowedBy?: any; design: any; sandbox: any; signal: any; onProgress: any; dataDirectory: any }) {
  const { command, config } = target;
  const startedAt = new Date().toISOString();
  const id = `verification-${String(Date.now()).padStart(15, "0")}-${randomBytes(3).toString("hex")}`;
  const frozen = await checkFrozenTests(root, design.frozenTests);
  let log = null;
  const base = { kind: "verification", startedAt, command, folder: target.folder, ...(target.component ? { component: target.component.identity } : {}), ...(target.testCommand ? { testCommand: target.testCommand } : {}), sandbox, commandDigest: key, allowedBy: allowedBy ?? null, designAcceptedAt: design.acceptedAt, frozen };
  const stopped = { durationMs: 0, exitCode: null, signal: null, timedOut: false, passed: false, outputTail: "" };
  let entry: any;
  if (frozen.changed.length || frozen.missing.length) {
    // A run that stops at its frozen tests compares nothing with the start content, so its boundary is unchecked.
    entry = { ...base, ...(target.component ? { boundary: "unchecked" } : {}), finishedAt: startedAt, ...stopped, reason: "frozen_tests_changed", tree: null };
  } else {
    const before = await contentTree(root, config);
    // A slice with a component and start content checks, before the command runs, that its changes stay inside the component.
    // Only a slice started where Git could not hash the work tree, which has no start content, runs unchecked;
    // start content recorded without a declaration, or that Git can no longer read, fails the run, since no later declaration may decide its boundary.
    const checking = Boolean(target.component && design.startTree);
    const undeclared = checking && !design.startDeclaration;
    const crossing = checking && !undeclared ? await crossingPaths(root, initiative, slice, target, design, before) : null;
    const boundary = target.component ? { boundary: crossing === null ? "unchecked" : "checked" } : {};
    if (checking && crossing === null) {
      entry = { ...base, ...boundary, finishedAt: new Date().toISOString(), ...stopped, reason: "start_content_missing", startContent: undeclared ? "undeclared" : "unreadable", tree: before };
    } else if (crossing?.length) {
      entry = { ...base, ...boundary, finishedAt: new Date().toISOString(), ...stopped, reason: "component_boundary", crossing: crossing.slice(0, MAX_CROSSING_PATHS), crossingCount: crossing.length, tree: before };
    } else {
      const timeoutMs = Number(process.env.PRISM_VERIFY_TIMEOUT_MINUTES || DEFAULT_TIMEOUT_MINUTES) * 60000;
      const logPath = await logPathFor(dataDirectory, root, initiative, slice, id);
      const outcome = await execute(command, target.cwd, { signal, timeoutMs, onProgress, logPath });
      if (outcome.logged) log = logPath;
      const after = await contentTree(root, config).catch(() => null);
      const reason = outcome.cancelled ? "cancelled" : outcome.timedOut ? "timed_out" : outcome.exitCode !== 0 ? "command_failed" : after !== before ? "tracked_files_changed" : null;
      // The content a passing run tested stays under the slice's passed ref while the slice has start content, so another slice's boundary check can still read it.
      if (reason === null && design.startTree) await setSliceRef(root, initiative, slice, "passed", before);
      entry = { ...base, ...boundary, finishedAt: new Date().toISOString(), durationMs: outcome.durationMs, exitCode: outcome.exitCode, signal: outcome.signal, timedOut: outcome.timedOut, passed: reason === null, ...(reason ? { reason } : {}), tree: before, ...(after !== before ? { treeAfter: after } : {}), ...(reason === "command_failed" && outcome.failing.length ? { failing: outcome.failing.slice(0, MAX_FAILING_NAMES), failingCount: outcome.failing.length } : {}), outputTail: tail(outcome.output, RECORDED_TAIL_CHARS), output: outcome.output };
    }
  }
  // A run that stops at its frozen tests tested no content, so it records no files.
  if (treeId(entry.tree)) Object.assign(entry, await runFiles(root, design, entry.tree));
  entry.checkout = await checkoutOf(root, config, entry.tree).catch(() => null);
  // The record names where the full log is, with the home folder written as ~, so a review app on that machine can show it and another can say where it is.
  if (log) entry.log = homeRelative(log);
  const { output = entry.outputTail, ...recorded } = entry;
  const stored = await appendRecord(root, { kind: "runs", initiative, slice }, id, recorded);
  return { id, path: stored.path, ...recorded, ...(log ? { log } : {}), output };
}

// Git answers about the checkout are optional, so any error is an unknown value rather than a failed run.
function gitValue(root: string, args: string[]) {
  return new Promise<string | null>((resolve) => {
    execGit(["-C", root, ...args], { timeout: 10000 }, (error, stdout) => resolve(error ? null : stdout.trim() || null));
  });
}

// Hashing the committed content reads the head commit's tree into a scratch index, which a huge repository must not let stall a run.
const DIRTY_TIMEOUT_MS = 30000;

// A checkout's repository is the name its record store accepted, or its root commit when it names none or has no store.
export async function repositoryOf(root: string) {
  const store = await recordStoreOf(root).catch(() => null);
  return store?.repository ?? repositoryId(root);
}

// This machine's host name up to its first ".", which a run's checkout names.
const hostName = () => os.hostname().split(".")[0];

/** Where a run's code lives: { repository, remote, branch, head, dirty, host }; dirty is known only when the run hashed its work tree. */
export async function checkoutOf(root: string, config: any, tree: string | null = null) {
  const [repository, remote, branch, head] = await Promise.all([
    repositoryOf(root),
    gitValue(root, ["config", "--get", "remote.origin.url"]).then(publicRemote),
    gitValue(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
    gitValue(root, ["rev-parse", "--verify", "--quiet", "HEAD"])
  ]);
  let dirty = null;
  if (head && typeof tree === "string") {
    // Uncommitted changes count as verification's own content tree does, so records, plans, and the roadmap never make a checkout dirty.
    const committed = await contentTree(root, config, { commit: head, timeoutMs: DIRTY_TIMEOUT_MS }).catch(() => null);
    if (committed) dirty = tree !== committed;
  }
  return { repository, remote, branch, head, dirty, host: hostName() };
}

// One run per slice at a time: a repeated call joins the running one, or gets the result of one that settled after it returned, so a host that returns early can call again to keep waiting.
const jobs = new Map();

const REASONS: Record<string, string> = {
  frozen_tests_changed: "The frozen acceptance tests changed since the design was accepted, so the command did not run.",
  cancelled: "The run was cancelled.",
  timed_out: "The command exceeded the verification timeout.",
  command_failed: "The test command failed.",
  tracked_files_changed: "The command changed project files while it ran, so the run does not identify one tested state. Run verify_slice again.",
  component_boundary: "The changes since the slice started leave its component at the crossing paths, so the command did not run. Move each change this slice made back inside the component or under a shared path, or report the contract clause that needs it as a contract defect; report a crossing path that holds work this slice did not make instead of moving it.",
  start_content_missing: "Git can no longer read the content this slice started from, so its component boundary cannot be checked and the command did not run. Ask the user to set the slice back to not-started with the update_initiative set_status operation and start it again, which records the current content, the slice's earlier changes included, as new start content."
};

// Start content recorded while the ## Components declaration was invalid or lacked the slice's component has no declaration to check the boundary by.
const UNDECLARED_START = "This slice started while the ## Components declaration in .prism/workflow.md was invalid or did not hold its component, so its start content has no declaration to check the component boundary by and the command did not run. Ask the user to make the ## Components declaration valid and hold the slice's component, then set the slice back to not-started with the update_initiative set_status operation and start it again, which records the current content, the slice's earlier changes included, as new start content with that declaration.";

function resultOf(run: any) {
  const { output, ...rest } = run;
  const message = run.reason === "start_content_missing" && run.startContent === "undeclared" ? UNDECLARED_START : REASONS[run.reason];
  return { status: run.passed ? "passed" : "failed", ...rest, ...(run.reason ? { message } : {}), outputTail: tail(output ?? "", RETURNED_TAIL_CHARS) };
}

/** Run the approved test command of a slice with an accepted design in its working folder, after checking its frozen tests and, for a slice with a component, its component boundary, and record the run. */
// `runtime` and `graphWaitMs` name the native runtime that prepares the components' code graphs of a dependents' run and how long the run waits for them,
// as the report tools' providers take `runtime` and `waitMs`; the shared native runtime and PRISM_DEPENDENTS_GRAPH_WAIT_MINUTES apply when they are left out.
export async function verifySlice(input: { projectRoot: string; initiative: string; slice: string; approvalGate?: any; chatApproval?: any; contractDefects?: any; dependents?: any; dataDirectory?: any; signal?: any; onProgress?: any; maxWaitMs?: any; runtime?: ComponentRuntime; graphWaitMs?: number; harness?: HarnessFacts }) {
  const result: any = await verifySliceAnswer(input as any);
  // The first answer since the server started, or since they changed, names the hand-written dependencies that the configuration lists and Prism ignores.
  let declaration = null;
  try { declaration = readComponents(await readWorkflowConfig(await realpath(input.projectRoot))); } catch { declaration = null; }
  const notices = dependencyNotice("verify_slice", await realpath(input.projectRoot).catch(() => input.projectRoot), declaration);
  return notices.length && result && typeof result === "object" ? { ...result, notices } : result;
}

async function verifySliceAnswer({ projectRoot, initiative, slice, approvalGate, chatApproval, contractDefects, dependents, dataDirectory, signal, onProgress, maxWaitMs = Infinity, runtime, graphWaitMs, harness = {} }: { projectRoot: string; initiative: string; slice: string; approvalGate: any; chatApproval: any; contractDefects: any; dependents: any; dataDirectory: any; signal: any; onProgress: any; maxWaitMs?: any; runtime?: ComponentRuntime; graphWaitMs?: number; harness?: HarnessFacts }) {
  try { assertInput(VERIFY_SLICE_SCHEMA, { projectRoot, initiative, slice, ...(approvalGate ? { approvalGate } : {}), ...(chatApproval ? { chatApproval } : {}), ...(contractDefects ? { contractDefects } : {}), ...(dependents === undefined ? {} : { dependents }) }); }
  catch (error) { throw fail("validation_failed", `The verification arguments are invalid: ${describeErrors(error.errors)}`, { errors: error.errors }); }
  // Where a review app is reachable, or Prism cannot tell, the ask to run a test command outside a sandbox takes only the person's answer there,
  // so a chat approval is refused before anything is read or asked.
  if (chatApproval && !noReviewApp()) refuseChatApproval(approvalGate);
  const root = await realpath(projectRoot);
  // A shipped initiative's verification is history, so nothing runs and no contract defect or dependents' run is recorded.
  await refuseShipped(root, initiative);
  // The agent that verifies a slice is its implementer, which never records the command that proves its work.
  if (dependents !== true) await markImplementer(root, initiative, slice);
  if (dependents === true) return dependentsRun({ root, initiative, scope: slice, approvalGate, chatApproval, contractDefects, dataDirectory, signal, onProgress, maxWaitMs, runtime, graphWaitMs, harness });
  const design = await acceptedDesign(root, initiative, slice);
  if (!design) throw fail("design_missing", `The slice ${slice} has no accepted design. Accept it with the update_initiative accept_design operation before verification.`);
  if (design.staged) throw fail("slice_not_started", `The slice ${slice} has not started, so its frozen tests are not in place. Start it with the update_initiative set_status in-progress operation.`);
  if (contractDefects) return reportContractDefects(root, initiative, slice, design, contractDefects);
  const uncommitted = await uncommittedComponentChanges(root, initiative, slice);
  if (uncommitted) return uncommitted;
  const target = await verificationTarget(root, initiative, slice, design);
  if (target.needed) return commandNeeded(root, initiative, slice, target, design);
  const { command, folder, declaredFolder, cwd } = target;
  const names = named(target);
  const where = folder === "" ? "the project root" : `the folder ${folder}`;
  // A change that already leaves the slice's component fails the run without running the command, so the user is not asked to allow a command that would not run.
  const crossed = await crossesNow(root, initiative, slice, target, design);
  // The command runs without a question where the harness runs its agent without a sandbox or the server already runs inside it, and asks once for each command and folder otherwise.
  const facts = await harnessSandbox({ root, facts: harness });
  const keeping = keptSandbox(facts);
  const described = { state: facts.state, harness: facts.harness, source: facts.source };
  let sandbox: any = { ...described, kept: keeping.kept };
  let key = approvalKey(cwd, command);
  // The resolution that allowed the command to run outside the harness's sandbox, or null where no ask applied.
  let allowedBy: any = null;
  if (keeping.kept === null && !crossed) {
    const asking = { ...described, kept: null, reason: keeping.reason };
    const allowed: any = await approval({ root, initiative, slice, command, folder, declaredFolder, cwd, approvalGate, chatApproval, dataDirectory, reason: keeping.reason, harness: facts.harness, configFile: configFileOf(target.config) });
    if (!allowed.approved) {
      if (allowed.status === "declined") return { status: "declined", gateId: allowed.gateId, ...names, sandbox: asking, note: allowed.note, message: "The user declined this test command, so it did not run." };
      if (allowed.status === "approval_unclear") return { status: "approval_unclear", gateId: allowed.gateId, ...names, sandbox: asking, note: allowed.note, message: "The user answered the approval question with a note and neither allowed nor declined the command, so it did not run. Read the note, then call verify_slice without approvalGate to ask again." };
      if (noReviewApp()) return { status: "approval_needed", gateId: allowed.gateId, ...names, sandbox: asking, chatApproval: true, message: `${sandboxReasonText(keeping.reason, facts.harness)} No review app is reachable from this session. Ask the person in the conversation whether Prism may run this exact test command in ${where}: ${command}. Then call verify_slice again with approvalGate ${allowed.gateId} and chatApproval quoting their answer word for word; Prism keeps it as an agent's record of their words, and the command then runs only on this machine.` };
      return { status: "approval_needed", gateId: allowed.gateId, ...names, sandbox: asking, message: `${sandboxReasonText(keeping.reason, facts.harness)} The person must allow the test command ${command} in ${where} in a review app first, on this or any machine that shares the records; it then runs only on this machine. Wait with wait_for_user_gate on ${allowed.gateId}, then call verify_slice again with approvalGate ${allowed.gateId}.` };
    }
    key = allowed.key;
    allowedBy = allowed.allowedBy ?? null;
    sandbox = { ...described, kept: "approved" };
  }
  const jobKey = `${root}\0${initiative}\0${slice}`;
  const signature = `${command}\0${cwd}\0${sandbox.kept}\0${design.acceptedAt}\0${design.startTree ?? ""}`;
  const unreturned = jobs.has(jobKey) ? null : unreturnedRuns.get(jobKey);
  let rerunMessage = null;
  if (unreturned) {
    unreturnedRuns.delete(jobKey);
    const change = await changeSince(root, target, design, unreturned, signature);
    if (!change) return { ...resultOf(unreturned.run), repeated: true, repeatMessage: `This is the result of the run that finished at ${unreturned.run.finishedAt}, which no call had returned yet. The work tree and the frozen tests are unchanged since it started, so the command did not run again.` };
    rerunMessage = `${change}, so the command ran again.`;
  }
  const waited = await awaitJob(jobKey, signature, (jobSignal: any, progress: any) => verificationRun({ root, initiative, slice, target, key, allowedBy, design, sandbox, dataDirectory, signal: jobSignal, onProgress: progress })
    .then((run) => completeSlice(root, initiative, slice, design, run)), { signal, onProgress, maxWaitMs, keepUnreturned: true });
  const rerun = rerunMessage ? { rerunMessage } : {};
  if (waited.running) return { status: "running", ...names, sandbox, startedAt: waited.startedAt, ...rerun, message: "The run continues in the Prism server. Call verify_slice again with the same arguments to keep waiting for its result." };
  return waited.finished.reason === "cancelled" && signal?.aborted ? { status: "cancelled" } : { ...resultOf(waited.finished), ...rerun };
}

// A slice's run that settled after every waiting call had returned early, kept until a call returns it, so a host that cannot hold a long call still gets the result: { signature, run }.
const unreturnedRuns = new Map();
// A run that changed files while it ran, or was cancelled, tells the caller to run again, so its result is never returned in place of a new run.
const RERUN_REASONS = new Set(["cancelled", "tracked_files_changed"]);

// Why an unreturned run's result no longer stands, as the start of the answer's sentence, or null when it still does.
async function changeSince(root: string, target: any, design: any, unreturned: any, signature: string) {
  const { run } = unreturned;
  const since = `since the run that finished at ${run.finishedAt} started`;
  if (unreturned.signature !== signature) return `The test command, its folder, or the slice's design changed ${since}`;
  if (!treeId(run.tree) || RERUN_REASONS.has(run.reason)) return `The run that finished at ${run.finishedAt} tested no single state of the work tree`;
  const frozen = await checkFrozenTests(root, design.frozenTests);
  if (frozen.changed.length || frozen.missing.length) return `The frozen tests changed ${since}`;
  const tree = await contentTree(root, target.config).catch(() => null);
  return tree === run.tree ? null : `The work tree changed ${since}`;
}

/**
 * Join the running job under a key when it runs the same work, named by its signature, or start a new one, and wait for it up to maxWaitMs:
 * { finished } with its result, or { running, startedAt } when the wait ended first, so a host that returns early can call again to keep waiting.
 */
async function awaitJob(jobKey: any, signature: any, start: any, { signal, onProgress, maxWaitMs, keepUnreturned = false }: { signal: any; onProgress: any; maxWaitMs: any; keepUnreturned?: boolean }, info: any = null) {
  let job = jobs.get(jobKey);
  if (!job || job.signature !== signature) {
    const controller = new AbortController();
    const listeners = new Set<any>();
    job = { signature, controller, listeners, startedAt: new Date().toISOString(), promise: null, info, waiting: 0 };
    const started = job;
    if (keepUnreturned) unreturnedRuns.delete(jobKey);
    // A run that settles while no call waits on it is kept, so the next call with the same arguments can return it; a waiting call returns it itself.
    job.promise = start(controller.signal, (seconds: any, latest: any) => listeners.forEach((listener) => listener(seconds, latest)))
      .then((finished: any) => {
        // Only the returned tail of the output is kept, so a long log does not stay in memory.
        if (keepUnreturned && !started.waiting) unreturnedRuns.set(jobKey, { signature, run: { ...finished, output: tail(finished.output ?? "", RETURNED_TAIL_CHARS) } });
        return finished;
      })
      .finally(() => { if (jobs.get(jobKey) === started) jobs.delete(jobKey); });
    // A caller that returned early no longer awaits the run, so its failure must not go unhandled.
    job.promise.catch(() => {});
    jobs.set(jobKey, job);
  }
  if (onProgress) job.listeners.add(onProgress);
  const abort = () => job.controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  // A call cancelled while verification read the design and the approval has already fired its abort, so the run stops now.
  if (signal?.aborted) abort();
  let timer;
  job.waiting += 1;
  try {
    const early = Number.isFinite(maxWaitMs) ? new Promise((resolve) => { timer = setTimeout(() => resolve(null), maxWaitMs); }) : new Promise(() => {});
    const finished = await Promise.race([job.promise, early]);
    return finished === null ? { running: true, startedAt: job.startedAt, info: job.info } : { finished };
  } finally {
    job.waiting -= 1;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    if (onProgress) job.listeners.delete(onProgress);
  }
}

// Reported defects are kept as a run entry, which outlives the initiative record, and block the slice until design revises the contract.
export async function reportContractDefects(root: string, initiative: string, slice: string, design: any, defects: any) {
  const id = `contract-defect-${String(Date.now()).padStart(15, "0")}-${randomBytes(3).toString("hex")}`;
  // A defect report hashes no work tree, so its checkout leaves dirty unknown.
  const checkout = await checkoutOf(root, await readWorkflowConfig(root)).catch(() => null);
  const stored = await appendRecord(root, { kind: "runs", initiative, slice }, id, { kind: "contract-defect", reportedAt: new Date().toISOString(), designAcceptedAt: design.acceptedAt, defects, checkout });
  const { readInitiative, updateInitiative } = await import("./initiative.mjs");
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Only the revision is needed, so the retry never reads the slices' run entries that get_initiative summarizes.
      const current = (await readInitiative(root, initiative)).loaded;
      const updated = await updateInitiative({ projectRoot: root, initiative, expectedRevision: current.revision, actor: "verify_slice", operations: [{ op: "report_contract_defects", slug: slice, defects }] });
      return { status: "defects_recorded", sliceStatus: "blocked", initiativeRevision: updated.revision, run: stored.path, message: `The contract defects of ${slice} are recorded and the slice is blocked until design revises its contract. Stop implementing it.` };
    } catch (error) {
      if (error.code === "revision_conflict" && attempt < 3) continue;
      throw error;
    }
  }
}

// A passing run completes a slice whose design marks no review, so the coordinator never records that step itself.
async function completeSlice(root: string, initiative: string, slice: string, design: any, run: any) {
  if (!run.passed || design.review === "required") return run;
  const { readInitiative, updateInitiative } = await import("./initiative.mjs");
  // Another writer can update the record between the read and the write, so a revision conflict reads it again.
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Only the revision is needed, so the retry never reads the slices' run entries that get_initiative summarizes.
      const current = (await readInitiative(root, initiative)).loaded;
      if (current.record?.slices?.[slice]?.status === "done") return { ...run, sliceStatus: "done", initiativeRevision: current.revision };
      const updated = await updateInitiative({ projectRoot: root, initiative, expectedRevision: current.revision, actor: "verify_slice", operations: [{ op: "set_status", slug: slice, status: "done" }] });
      return { ...run, sliceStatus: "done", initiativeRevision: updated.revision };
    } catch (error) {
      if (error.code === "revision_conflict" && attempt < 3) continue;
      return { ...run, sliceStatus: "unchanged", statusMessage: `The run passed, but the slice was not marked done: ${error.message} Call update_initiative with set_status done.` };
    }
  }
}

// A dependents' run checks, once a fit scope's leaves are done, every component of this repository that depends on the scope's components.
// It runs other components' commands behind one approval gate, so the gate lists each command with the folder it runs in, and allowing it allows exactly the listed pairs.
const GATE_QUESTION_LIMIT = 4000;
const DEPENDENTS_CONTEXT = "Every slice of the scope passed its own tests. Before the initiative can ship, Prism runs the tests of the components that depend on the changed ones, so a break there shows now rather than after release. These are the test commands recorded for those components, and Prism has not run them in these folders on this machine before. Whatever they run, runs with your shell and your rights.";
const DEPENDENT_TAILS = 5;

// The commands of a dependents' run as the gate and its results name them: { command, folder, components, testCommand, sandbox } in run order.
const listed = (pairs: any, sandboxOf: (pair: any) => any) => pairs.map((pair: any) => ({ command: pair.command, folder: pair.folder, components: [...pair.components], testCommand: pair.testCommand, sandbox: sandboxOf(pair) }));
const place = (folder: string, declaredFolder: any) => `${folder === "" ? "the project root" : `the folder ${folder}`}${declaredFolder && declaredFolder !== folder ? `, where the component folder ${declaredFolder} leads` : ""}`;

// The question names every command and the folder it runs in, project-relative, grouped by command, and the components each one tests when they fit.
function dependentsQuestion(scope: any, pairs: any, key: any) {
  const build = (withComponents: any) => {
    const lines = [`Allow Prism to run these test commands to check the components that depend on the finished scope ${scope}?`, ""];
    for (const command of [...new Set<string>(pairs.map((pair: any) => pair.command))]) {
      lines.push(command);
      for (const pair of pairs.filter((item: any) => item.command === command)) lines.push(`  in ${place(pair.folder, pair.declaredFolder)}${withComponents ? `, for ${pair.components.join(", ")}` : ""}`);
      lines.push("");
    }
    lines.push("Prism runs each command with your shell in each folder named under it. Allowing allows every command listed in those folders; declining runs none of them and blocks the components they test. A changed command, or the same command in another folder, asks again.", `Approval key: ${key.slice(0, 12)}`);
    return lines.join("\n");
  };
  const full = build(true);
  if (full.length <= GATE_QUESTION_LIMIT) return full;
  const brief = build(false);
  if (brief.length <= GATE_QUESTION_LIMIT) return brief;
  throw fail("approval_too_large", `The dependents of ${scope} need ${pairs.length} test commands that one approval question cannot list in full, so nothing was asked or run. Give the components fewer distinct test commands or folders, for example by running one command in the project root.`, { scope });
}

/**
 * Ask once for every pair of command and working folder of a dependents' run that is not allowed yet: { approved: true, declined, allowedBy } when the run may start,
 * with declined holding the keys of the pairs the user declined and allowedBy the resolution that allowed each other pair by its key,
 * or { approved: false, status, gateId, pending } while it waits for an answer or the answer was only a note.
 * A gate allows exactly the pairs it listed, and an existing gate is reused only while the pairs it lists that are not allowed yet are exactly those still to allow.
 */
async function dependentsApproval({ root, initiative, scope, pairs, approvalGate, chatApproval, dataDirectory, reason, harness }: { root: string; initiative: string; scope: any; pairs: any; approvalGate: any; chatApproval?: any; dataDirectory: any; reason: SandboxReason; harness: string | null }) {
  const earlier = await readEarlierApprovals(dataDirectory);
  return withSandboxAsks(async (asks) => {
    const allowedBy = new Map<string, any>();
    const allowedNow = () => {
      for (const pair of pairs) { const resolution = allowedResolution(asks, earlier, pair.key); if (resolution) allowedBy.set(pair.key, resolution); }
      return pairs.filter((pair: any) => !allowedBy.has(pair.key));
    };
    let pending = allowedNow();
    // A gate is reused only while the pairs it lists that are not allowed yet are exactly the pairs still to allow, so the result names every pair that answering it allows.
    const wantedOf = (list: any[]) => list.map((pair: any) => pair.key).sort().join("\n");
    const covers = (ask: SandboxAsk | null) => Boolean(ask && !ask.allowedBy && ask.initiative === initiative && ask.scope === scope && ask.commands.filter((item) => !allowedResolution(asks, earlier, item.key)).map((item) => item.key).sort().join("\n") === wantedOf(pending));
    // This machine keeps each pair with its real working folder, as the run placed it.
    const placedCommands = (ask: SandboxAsk) => ask.commands.map((item) => { const pair = pairs.find((candidate: any) => candidate.key === item.key); return pair ? { key: pair.key, command: pair.command, cwd: pair.cwd, folder: pair.folder } : item; }).filter((item) => item.cwd);
    let chatEnded = false;
    if (chatApproval) {
      const own = ownChatAsk(asks, approvalGate, root, initiative, scope);
      if (!covers(own)) throw fail("approval_mismatch", `The gate ${approvalGate} asked about other test commands or folders. Call verify_slice with dependents and without approvalGate to ask about the ones this run needs.`);
      const quoted = await chatAllow(root, own, chatApproval.quote);
      if (quoted) {
        asks.splice(asks.indexOf(own), 1, { ...own, commands: placedCommands(own), allowedBy: quoted });
        allowedNow();
        return { approved: true, declined: new Set(), gateId: own.gate, allowedBy };
      }
      asks.splice(asks.indexOf(own), 1);
      chatEnded = true;
      pending = allowedNow();
    }
    if (!pending.length) return { approved: true, declined: new Set(), gateId: null, allowedBy };
    const named = approvalGate && !chatEnded ? asks.find((ask) => ask.gate === approvalGate && ask.initiative === initiative && !ask.allowedBy) ?? await earlierAsk(root, approvalGate, earlier.requests[approvalGate]) : null;
    if (named && !covers(named)) throw fail("approval_mismatch", `The gate ${approvalGate} asked about other test commands or folders. Call verify_slice with dependents and without approvalGate to ask about the ones this run needs.`);
    let ask: SandboxAsk | null = named ?? asks.find((item) => covers(item)) ?? null;
    if (!ask) {
      for (const [id, request] of Object.entries<any>(earlier.requests)) {
        if (request?.kind !== "dependents" || request.initiative !== initiative || request.scope !== scope) continue;
        const candidate = await earlierAsk(root, id, request);
        if (covers(candidate)) { ask = candidate; break; }
      }
    }
    if (ask) {
      const own = asks.includes(ask);
      const commands = placedCommands(ask);
      const standing: any = await askStanding(root, ask);
      if (standing?.allowedBy) {
        const kept = { ...ask, commands, allowedBy: standing.allowedBy };
        if (own) asks.splice(asks.indexOf(ask), 1, kept); else asks.push(kept);
        allowedNow();
        return { approved: true, declined: new Set(), gateId: ask.gate, allowedBy };
      }
      if (standing?.status === "approval_needed") {
        if (!own) asks.push({ ...ask, commands });
        return { approved: false, status: "approval_needed", gateId: ask.gate, pending };
      }
      if (own) asks.splice(asks.indexOf(ask), 1);
      // A decline blocks the components of every pair still to allow, while the allowed pairs run; a note alone neither allows nor declines.
      if (standing?.status === "declined") return { approved: true, declined: new Set(pending.map((pair: any) => pair.key)), gateId: ask.gate, note: standing.note, allowedBy };
      if (standing) return { approved: false, status: "approval_unclear", gateId: ask.gate, pending, note: standing.note };
    }
    const key = digest(wantedOf(pending));
    const configFile = configFileOf(await readWorkflowConfig(root).catch(() => null));
    const operation = { op: "ask", kind: "decision", slice: scope, question: dependentsQuestion(scope, pending, key), context: `${DEPENDENTS_CONTEXT} ${sandboxReasonText(reason, harness)}`, artifacts: [configFile], options: [
      { id: ALLOW, label: "Allow these commands", consequence: "Prism runs every listed command in its folder now and on later runs of the same commands there on this machine." },
      { id: DECLINE, label: "Decline", consequence: "Prism runs none of them, and the components they test block shipping until a later run passes." }
    ], recommended: APPROVAL_RECOMMENDATION };
    const opened = await gateChange(root, initiative, { gateOperations: [operation] });
    const gate = opened.openedGates[0];
    const askedAt = await askedAtOf(root, initiative, gate);
    await recordSandboxAsk(root, initiative, { id: gate.id, askedAt }, pending.map(({ command, folder }: { command: string; folder: string }) => ({ command, folder })));
    asks.push({ gate: gate.id, initiative, askedAt, root, scope, asked: shownQuestion(operation), commands: pending.map(({ key: pairKey, command, cwd, folder }: any) => ({ key: pairKey, command, cwd, folder })) });
    return { approved: false, status: "approval_needed", gateId: gate.id, pending };
  });
}

/**
 * Run the dependents of a finished fit scope: every component of this repository that depends, directly or through others, on a component of the scope's leaves.
 * Each dependent runs the command of its component's latest usable entry that is not stale, or its configured command, in its folder; a dependent recorded as having no tests runs nothing and blocks nothing.
 * While a dependent has no command, a pending one, a rejected one, one whose needs are missing, or a stale one, nothing runs and the result names each such dependent.
 * Each distinct pair of command and working folder runs once, in dependency order, and where the calling harness's sandbox is not kept, after one approval gate for the pairs not yet allowed; the run is recorded on the scope.
 * A dependency on another repository's component never runs here.
 */
async function dependentsRun({ root, initiative, scope, approvalGate, chatApproval, contractDefects, dataDirectory, signal, onProgress, maxWaitMs, runtime, graphWaitMs, harness = {} }: { root: string; initiative: string; scope: any; approvalGate: any; chatApproval: any; contractDefects: any; dataDirectory: any; signal: any; onProgress: any; maxWaitMs: any; runtime?: ComponentRuntime; graphWaitMs?: number; harness?: HarnessFacts }) {
  if (contractDefects) throw fail("validation_failed", "A dependents' run takes no contract defects. Report a wrong contract clause with verify_slice on the slice whose contract it is, without dependents.");
  const { fitScopes, readInitiative, scopeDependents, scopeLeaves } = await import("./initiative.mjs");
  const { loaded } = await readInitiative(root, initiative);
  const record = loaded.valid ? loaded.record : null;
  if (!record || !fitScopes(record).includes(scope)) throw fail("validation_failed", `The slice ${scope} is not a fit scope of ${initiative}, so it has no dependents' run. Run the dependents of the scope whose design accepted the slice plan, or of a leaf that is a scope of its own.`);
  const leaves = scopeLeaves(record, scope);
  const waiting = leaves.filter((leaf) => record.slices[leaf]?.status !== "done");
  if (waiting.length) throw fail("scope_unfinished", `The scope ${scope} is not finished, so its dependents do not run yet. Finish ${waiting.join(", ")} first.`, { scope, waiting });
  // A call while this scope's dependents run joins that run, and a call with the gate of a finished run that declined pairs returns that run, so neither asks again.
  // Any other call forgets the declined run, so a call without its gate asks again, and a gate whose pairs were all allowed runs the dependents again.
  const jobKey = `${root}\0${initiative}\0${scope}\0dependents`;
  const running = jobs.get(jobKey);
  if (running) return dependentsWaited(await awaitJob(jobKey, running.signature, null, { signal, onProgress, maxWaitMs }), scope, signal);
  const settled = settledDependents.get(jobKey);
  if (settled && approvalGate && settled.gate === approvalGate) return dependentsResult(settled.run);
  settledDependents.delete(jobKey);
  const config = await readWorkflowConfig(root);
  // The dependencies are derived afresh from the commit the run tests, HEAD when it starts, never from the work tree or an earlier run.
  const commit = await resolveCommit(root).catch(() => "");
  if (!commit) throw fail("validation_failed", `The checkout has no commit at HEAD, so Prism cannot derive the dependents of ${scope}. Commit the scope's work first.`, { scope });
  const checkout = readComponents(config);
  const derivation = await awaitDerivation(jobKey, root, commit, { runtime, graphWaitMs }, { signal, maxWaitMs });
  if (derivation.running && signal?.aborted) return { status: "cancelled", scope };
  if (derivation.running) return { status: "running", scope, commands: [], startedAt: derivation.startedAt, message: "The dependents' run prepares the code graphs of the commit it tests in the Prism server before it picks the dependents. Call verify_slice again with the same arguments to keep waiting for its result." };
  const { derived, startedAt } = derivation;
  const dependents = scopeDependents(record, scope, derived);
  if (!dependents.length) return dependentsResult(await recordNoDependents({ root, initiative, scope, startedAt, derived }));
  // Every dependent's command is read from its component's test command record before anything is asked or run.
  const states = [];
  // Which components depend is the commit's to say, while each one's test command is read as the checkout's configuration gives it, as a slice's own command is.
  for (const dependent of dependents) {
    const current = findComponent(checkout, dependent.identity);
    const declaration = current ? checkout : derived.declaration;
    const component = current ?? dependent;
    states.push({ component, declaration, item: await testCommandState(root, declaration, component) });
  }
  const unsettled = states.map(({ item }) => item).filter((item) => !["configured", "confirmed", "decided", "no-tests"].includes(item.state) || item.stale);
  if (unsettled.length) {
    const needed = unsettled.map((item) => ({ component: item.component, state: item.state, gate: item.gate, changedManifests: item.changedManifests, missing: item.missing }));
    const names = unsettled.map((item) => `${item.component} (${item.stale ? `its manifest files ${item.changedManifests.join(", ")} changed` : item.state === "pending" ? `its command waits for the person on ${item.gate}` : item.state})`).join("; ");
    return { status: "test_command_needed", scope, components: needed, message: `The dependents' run of ${scope} ran nothing, because these dependents have no usable test command: ${names}. Have an agent discover each one's command and record it with record_test_command, naming ${scope} as the slice, wait for any gate it asks, then call verify_slice with dependents again.` };
  }
  // Every dependent's command and folder is checked, in run order, before anything is asked or run.
  const slices = Object.keys(record.slices ?? {});
  const pairs: any[] = [];
  const byKey = new Map();
  const placed: any[] = [];
  for (const { component, declaration, item } of states) {
    if (item.state === "no-tests") {
      placed.push({ name: component.identity, pair: null, folder: item.folder });
      continue;
    }
    const configured = item.state === "configured";
    const target = configured ? await componentTarget(root, declaration, component) : await folderTarget(root, component, item.command, item.folder);
    const key = approvalKey(target.cwd, target.command);
    let pair = byKey.get(key);
    if (!pair) {
      const testCommand = { command: target.command, folder: target.folder, component: component.identity, chosenBy: item.chosenBy, gate: configured ? null : item.gate, from: configured ? null : await reusedFrom(root, initiative, scope, item.latest?.id ?? null, slices) };
      pair = { key, ...target, testCommand, components: [] };
      byKey.set(key, pair);
      pairs.push(pair);
    }
    pair.components.push(component.identity);
    placed.push({ name: component.identity, pair });
  }
  // The commands run without a question where the harness runs its agent without a sandbox or the server already runs inside it, and otherwise one gate asks about the pairs not yet allowed.
  const facts = await harnessSandbox({ root, facts: harness });
  const keeping = keptSandbox(facts);
  const described = { state: facts.state, harness: facts.harness, source: facts.source };
  const asking = keeping.kept === null ? { ...described, kept: null, reason: keeping.reason } : null;
  let allowed: any = { approved: true, declined: new Set(), gateId: null, allowedBy: new Map() };
  if (keeping.kept === null && pairs.length) allowed = await dependentsApproval({ root, initiative, scope, pairs, approvalGate, chatApproval, dataDirectory, reason: keeping.reason, harness: facts.harness });
  if (!allowed.approved) {
    const commands = listed(allowed.pending, () => asking);
    if (allowed.status === "approval_unclear") return { status: "approval_unclear", gateId: allowed.gateId, scope, commands, note: allowed.note, message: "The user answered the approval question with a note and neither allowed nor declined the commands, so nothing ran. Read the note, then call verify_slice with dependents and without approvalGate to ask again." };
    const asked = commands.map((item: any) => `${item.command} in ${item.folder === "" ? "the project root" : `the folder ${item.folder}`} (${item.components.join(", ")})`).join("; ");
    const why = sandboxReasonText(keeping.reason!, facts.harness);
    if (noReviewApp()) return { status: "approval_needed", gateId: allowed.gateId, scope, commands, chatApproval: true, message: `${why} No review app is reachable from this session. Ask the person in the conversation whether Prism may run each of these exact test commands in the folder named: ${asked}. Then call verify_slice again with dependents true, approvalGate ${allowed.gateId}, and chatApproval quoting their answer word for word; Prism keeps it as an agent's record of their words, and the commands then run only on this machine.` };
    return { status: "approval_needed", gateId: allowed.gateId, scope, commands, message: `${why} The person must allow the dependents' test commands in a review app first, on this or any machine that shares the records; they then run only on this machine: ${asked}. Wait with wait_for_user_gate on ${allowed.gateId}, then call verify_slice again with dependents true and approvalGate ${allowed.gateId}.` };
  }
  const declined = allowed.declined;
  // A command that runs keeps the harness's sandbox as it is, or runs outside it once allowed; a declined one was asked about and never ran.
  for (const pair of pairs) pair.sandbox = keeping.kept !== null ? { ...described, kept: keeping.kept } : declined.has(pair.key) ? asking : { ...described, kept: "approved" };
  const gate = allowed.gateId ?? approvalGate ?? null;
  const signature = `${pairs.map((pair) => `${pair.key}${declined.has(pair.key) ? "-" : "+"}`).join(",")}\0${keeping.kept}\0${placed.filter((item) => item.pair === null).map((item) => item.name).join(",")}`;
  const start = (jobSignal: any, progress: any) => inWorkTree(root, () => dependentsExecution({ root, initiative, scope, config, derived, pairs, placed, declined, allowedBy: allowed.allowedBy ?? new Map(), dataDirectory, signal: jobSignal, onProgress: progress }))
    .then((run: any) => {
      if (gate && declined.size) settledDependents.set(jobKey, { gate, run });
      return run;
    });
  return dependentsWaited(await awaitJob(jobKey, signature, start, { signal, onProgress, maxWaitMs }, { commands: listed(pairs, (pair) => pair.sandbox) }), scope, signal);
}

function dependentsWaited(waited: any, scope: any, signal: any) {
  if (waited.running) return { status: "running", scope, commands: waited.info.commands, startedAt: waited.startedAt, message: "The dependents' run continues in the Prism server. Call verify_slice again with the same arguments to keep waiting for its result." };
  return waited.finished.reason === "cancelled" && signal?.aborted ? { status: "cancelled", scope } : dependentsResult(waited.finished);
}

// The derivation that each scope's dependents' run starts with, while it waits for the components' code graphs, by the run's job key: { commit, startedAt, promise }.
// A call that finds it finished takes its result, so the next run derives afresh.
const derivations = new Map<string, { commit: string; startedAt: string; promise: Promise<DerivedDependencies> }>();

async function awaitDerivation(jobKey: string, root: string, commit: string, { runtime, graphWaitMs }: { runtime?: ComponentRuntime; graphWaitMs?: number }, { signal, maxWaitMs }: { signal: any; maxWaitMs: any }) {
  let entry = derivations.get(jobKey);
  if (!entry || entry.commit !== commit) {
    const code = { runtime: runtime ?? (await import("../repository-intelligence/native-semantic-runtime.mjs")).nativeSemanticRuntime as unknown as ComponentRuntime,
      waitMs: Number.isFinite(graphWaitMs) && graphWaitMs! >= 0 ? graphWaitMs! : graphWaitPeriod() };
    const started = { commit, startedAt: new Date().toISOString(), promise: deriveDependencies({ root, commit, code }) };
    started.promise.catch(() => {});
    derivations.set(jobKey, started);
    entry = started;
  }
  let timer;
  let abort: (() => void) | undefined;
  const early = Number.isFinite(maxWaitMs) ? new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), maxWaitMs); }) : new Promise<null>(() => {});
  const aborted = new Promise<null>((resolve) => { abort = () => resolve(null); signal?.addEventListener("abort", abort, { once: true }); });
  // A finished or failed derivation is taken once, so the next run derives afresh.
  const taken = () => { if (derivations.get(jobKey) === entry) derivations.delete(jobKey); };
  try {
    const derived = await Promise.race([entry.promise, early, aborted]);
    if (derived === null) return { running: true as const, startedAt: entry.startedAt };
    taken();
    return { running: false as const, derived, startedAt: entry.startedAt };
  } catch (error) {
    taken();
    throw error;
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

// The latest finished dependents' run of each scope whose approval gate was declined, with that gate's id, until a call with another gate or none.
const settledDependents = new Map();
// The dependents' runs of one work tree run one after another, since each runs commands that may read or write the same files.
const workTreeRuns = new Map();

function inWorkTree(root: string, action: any) {
  const run = (workTreeRuns.get(root) ?? Promise.resolve()).then(action);
  const settledRun = run.then(() => {}, () => {});
  workTreeRuns.set(root, settledRun);
  settledRun.then(() => { if (workTreeRuns.get(root) === settledRun) workTreeRuns.delete(root); });
  return run;
}

async function dependentsExecution({ root, initiative, scope, config, derived, pairs, placed, declined, allowedBy, dataDirectory, signal, onProgress }: { root: string; initiative: string; scope: any; config: any; derived: DerivedDependencies; pairs: any; placed: any; declined: any; allowedBy: Map<string, any>; dataDirectory: any; signal: any; onProgress: any }) {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const id = `dependents-${String(started).padStart(15, "0")}-${randomBytes(3).toString("hex")}`;
  const timeoutMs = Number(process.env.PRISM_VERIFY_TIMEOUT_MINUTES || DEFAULT_TIMEOUT_MINUTES) * 60000;
  const before = await contentTree(root, config);
  const commands: any[] = [];
  const statusOf = new Map();
  for (const [index, pair] of pairs.entries()) {
    const entry = { command: pair.command, folder: pair.folder, components: [...pair.components], testCommand: pair.testCommand, sandbox: pair.sandbox, allowedBy: declined.has(pair.key) ? null : allowedBy.get(pair.key) ?? null };
    if (declined.has(pair.key)) {
      statusOf.set(pair.key, "declined");
      commands.push({ ...entry, status: "declined" });
      continue;
    }
    if (signal.aborted) {
      statusOf.set(pair.key, "failed");
      commands.push({ ...entry, status: "failed", reason: "cancelled" });
      continue;
    }
    const logPath = await logPathFor(dataDirectory, root, initiative, scope, `${id}-${index + 1}`);
    const outcome = await execute(pair.command, pair.cwd, { signal, timeoutMs, onProgress, logPath });
    const reason = outcome.cancelled ? "cancelled" : outcome.timedOut ? "timed_out" : outcome.exitCode !== 0 ? "command_failed" : null;
    statusOf.set(pair.key, reason ? "failed" : "passed");
    commands.push({ ...entry, status: reason ? "failed" : "passed", ...(reason ? { reason } : {}), exitCode: outcome.exitCode, signal: outcome.signal, timedOut: outcome.timedOut, durationMs: outcome.durationMs, outputTail: tail(outcome.output, RECORDED_TAIL_CHARS), ...(outcome.logged ? { log: logPath } : {}) });
  }
  const after = await contentTree(root, config).catch(() => null);
  const cancelled = commands.some((item) => item.reason === "cancelled");
  // A dependent recorded as having no tests ran nothing and is listed as no_tests.
  const components = placed.map(({ name, pair, folder }: { name: string; pair: any; folder?: string }) => pair === null ? { name, folder, command: null, status: "no_tests" } : { name, folder: pair.folder, command: pair.command, status: statusOf.get(pair.key) });
  // Commands that changed project files leave no single tested state, so every dependent that has tests is blocked, as is every one a cancelled run did not finish; a no_tests dependent never blocks.
  const reason = cancelled ? "cancelled" : after !== before ? "tracked_files_changed" : null;
  const blocked = components.filter((item: any) => item.status !== "no_tests" && (reason !== null || item.status !== "passed")).map((item: any) => item.name);
  const entry: Record<string, any> = { kind: "dependents", scope, startedAt, finishedAt: new Date().toISOString(), durationMs: Date.now() - started, passed: blocked.length === 0, ...(reason ? { reason } : {}), components, blocked, commands: commands.map(({ log, ...rest }) => rest), ...derivedFields(derived), tree: before, ...(after !== before ? { treeAfter: after } : {}) };
  entry.checkout = await checkoutOf(root, config, before).catch(() => null);
  const stored = await appendRecord(root, { kind: "runs", initiative, slice: scope }, id, entry);
  // The full output stays in local plugin data, so only the result names each command's log.
  return { id, path: stored.path, ...entry, commands };
}

// What every dependents' run record and result names of the dependencies it derived.
const derivedFields = (derived: DerivedDependencies) => ({ commit: derived.commit, dependencies: derived.dependencies, skipped: derived.skipped, unreadCode: derived.unreadCode, droppedRuntime: derived.droppedRuntime });

// A run that finds no dependents runs nothing and is recorded on the scope as passed with no components, so ship sees that the scope was checked.
async function recordNoDependents({ root, initiative, scope, startedAt, derived }: { root: string; initiative: string; scope: any; startedAt: string; derived: DerivedDependencies }) {
  const started = Date.parse(startedAt);
  const id = `dependents-${String(started).padStart(15, "0")}-${randomBytes(3).toString("hex")}`;
  const entry: Record<string, any> = { kind: "dependents", scope, startedAt, finishedAt: new Date().toISOString(), durationMs: Date.now() - started, passed: true, components: [], blocked: [], commands: [], noDependents: true, ...derivedFields(derived) };
  const stored = await appendRecord(root, { kind: "runs", initiative, slice: scope }, id, entry);
  return { id, path: stored.path, ...entry };
}

const DEPENDENTS_REASONS: Record<string, string> = {
  cancelled: "The dependents' run was cancelled, so every dependent is blocked until a later run passes.",
  tracked_files_changed: "The dependents' test commands changed project files while they ran, so the run does not identify one tested state and every dependent is blocked. Run the dependents again."
};

// A run with declined pairs is returned again for its gate, so its message says how to ask again.
const ASK_AGAIN = "The user declined some of these commands, so calling with the same approvalGate returns this run again; call verify_slice with dependents and without approvalGate to ask and run again.";

// The sentence that names each component whose code a run could not read, with why, or nothing when it read every component's code.
function unreadSentence(unreadCode: { component: string; reason: string }[] | undefined) {
  if (!unreadCode?.length) return "";
  return ` Prism could not read the code of ${unreadCode.map((item) => `${item.component} (${item.reason.replace(/\.$/, "")})`).join(", ")}, so the dependencies its imports would give are left out; the run used the dependencies it derived from everything else.`;
}

function dependentsResult(run: any) {
  const derived = { commit: run.commit, dependencies: run.dependencies, skipped: run.skipped, unreadCode: run.unreadCode, droppedRuntime: run.droppedRuntime };
  const unread = unreadSentence(run.unreadCode);
  if (run.noDependents) return { status: "no_dependents", scope: run.scope, components: [], message: `No component of this repository depends on the components of ${run.scope} at ${run.commit}, so nothing ran; the run is recorded as passed.${unread}`, run: run.path, ...derived, kind: "dependents" };
  const base = `${DEPENDENTS_REASONS[run.reason] ?? (run.passed ? `Every dependent of ${run.scope} passed.` : `The scope ${run.scope} is blocked by ${run.blocked.join(", ")}: a dependent whose tests failed or were declined blocks shipping until a later dependents' run passes.`)}${unread}`;
  const message = run.commands.some((item: any) => item.status === "declined") ? `${base} ${ASK_AGAIN}` : base;
  return { status: run.passed ? "passed" : "failed", scope: run.scope, ...(run.reason ? { reason: run.reason } : {}), message, components: run.components, blocked: run.blocked, commands: run.commands, durationMs: run.durationMs, run: run.path, ...(run.checkout ? { code: run.checkout } : {}), ...derived, kind: "dependents" };
}

// Test names a failing run reports, read from common runner formats: cargo, Node, TAP, pytest, Go, Jest, and Vitest.
const FAILING_PATTERNS = [
  /^test (\S+) \.\.\. FAILED$/,
  /^---- (\S+) stdout ----$/,
  /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/,
  /^FAILED (\S+)/,
  /^--- FAIL: (\S+)/,
  /^\s*[✖✕×] (.+?)(?: \(\d+(?:\.\d+)?\s*m?s\))?$/
];

// A TAP line marked TODO or SKIP is an expected failure, not a broken test.
const EXPECTED_FAILURE = /^\s*not ok \d+\b.*\s#\s*(?:TODO|SKIP)\b/i;

function failingName(line: string) {
  const trimmed = line.trimEnd();
  if (EXPECTED_FAILURE.test(trimmed)) return null;
  for (const pattern of FAILING_PATTERNS) {
    const match = pattern.exec(trimmed);
    if (match) return match[1].trim();
  }
  return null;
}

export function failingTests(output: any) {
  const names = new Set();
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const name = failingName(line);
    if (name) names.add(name);
  }
  return [...names];
}

/** What a coordinator needs from a run: the verdict, the failing tests, and where the full log is; the record keeps the rest. */
export function verificationBrief(value: any) {
  if (!["passed", "failed"].includes(value.status)) return value;
  if (value.kind === "dependents") {
    // A dependents' run names every command's log, and the output tail only of the first few that failed.
    let tails = 0;
    const commands = value.commands.map(({ command, folder, components, testCommand, sandbox, status, reason, log, outputTail, allowedBy }: { command: string; folder: string; components: any; testCommand: any; sandbox: any; status: any; reason: string; log: any; outputTail: any; allowedBy?: any }) => ({ command, folder, components, ...(testCommand ? { testCommand } : {}), ...(sandbox ? { sandbox } : {}), status, ...(allowedBy !== undefined ? { allowedBy } : {}), ...(reason ? { reason } : {}), ...(log ? { log } : {}), ...(status === "failed" && outputTail && tails++ < DEPENDENT_TAILS ? { outputTail: tail(outputTail, BRIEF_TAIL_CHARS) } : {}) }));
    return { status: value.status, scope: value.scope, ...(value.reason ? { reason: value.reason } : {}), message: value.message, components: value.components, blocked: value.blocked, commands, durationMs: value.durationMs, run: value.run, ...(value.code ? { code: value.code } : {}), commit: value.commit, dependencies: value.dependencies, skipped: value.skipped, unreadCode: value.unreadCode, droppedRuntime: value.droppedRuntime };
  }
  // A run reads failing names from its whole output; the tail is only a fallback for a result without them.
  const failing = value.status !== "failed" ? [] : value.failing ?? failingTests(value.outputTail);
  const failingCount = value.failingCount ?? failing.length;
  const frozen = value.frozen && (value.frozen.changed.length || value.frozen.missing.length) ? { frozenChanged: value.frozen.changed, frozenMissing: value.frozen.missing } : {};
  return {
    status: value.status,
    ...(value.reason ? { reason: value.reason, message: value.message } : {}),
    // A run that left its component lists the paths to move back, so the brief keeps them.
    ...(value.crossing ? { crossing: value.crossing, crossingCount: value.crossingCount } : {}),
    ...(value.command ? { command: value.command } : {}),
    ...(value.component ? { component: value.component } : {}),
    ...(value.folder !== undefined ? { folder: value.folder } : {}),
    ...(value.testCommand ? { testCommand: value.testCommand } : {}),
    ...(value.sandbox ? { sandbox: value.sandbox } : {}),
    // The resolution that allowed the command to run outside a harness's sandbox, or null where no ask applied.
    ...(value.allowedBy !== undefined ? { allowedBy: value.allowedBy } : {}),
    ...(value.boundary ? { boundary: value.boundary } : {}),
    ...(failing.length ? { failing: failing.slice(0, MAX_FAILING_NAMES), failingCount } : {}),
    ...frozen,
    ...(value.sliceStatus ? { sliceStatus: value.sliceStatus } : {}),
    // Marking the slice done writes the initiative record, so the caller's next update needs this revision.
    ...(value.initiativeRevision ? { initiativeRevision: value.initiativeRevision } : {}),
    ...(value.statusMessage ? { statusMessage: value.statusMessage } : {}),
    ...(value.repeated ? { repeated: true, repeatMessage: value.repeatMessage } : {}),
    ...(value.rerunMessage ? { rerunMessage: value.rerunMessage } : {}),
    durationMs: value.durationMs,
    run: value.path,
    ...(value.log ? { log: value.log } : {}),
    ...(value.status === "passed" && value.checkout ? { code: value.checkout } : {}),
    ...(value.status === "failed" && value.outputTail ? { outputTail: tail(value.outputTail, BRIEF_TAIL_CHARS) } : {})
  };
}

/** How many verification runs are going in this server, so a caller can tell a run that settled from one that still runs. */
export function runningVerifications() {
  return jobs.size;
}

/** Abort every running verification, as the server does when its host disconnects. */
export function cancelVerifications() {
  for (const job of jobs.values()) job.controller.abort();
}
