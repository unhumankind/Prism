import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { hostLabel } from "../review/workspace-identity.mjs";
import { withArtifactLock, withFileLock, writeAtomically } from "./artifact-store.mjs";
import { askingName, gateResolution, LOWEST_STRENGTH, resolutionTarget, withWords } from "./gate-resolutions.mjs";
import { RECORD_DIRECTORY, readRecord, withRecordLock, writeRecord } from "./record-store.mjs";
import { readCoordinationState } from "./state.mjs";
import { parseStoreJson } from "./store-json.mjs";

// The ask to run a test command outside a harness's sandbox is a decision gate whose asking's resolution record says it is a sandbox-exit gate,
// which the person's answer in a review app allows, or, where no review app is reachable, the person's chat answer that verify_slice records as a quoted answer for this machine's own ask. An allow counts only on the machine whose verification asked: this machine's review app folder
// keeps its asks in sandbox-asks.json, readable only by its owner, and a sandbox-exit resolution that a store sync brings for an asking this file does not name allows nothing here.
// The approval file that verification kept before this change is read and never written, so every approval it holds still counts, and Prism keeps no approval store of its own.

const ASKS_FILE = "sandbox-asks.json";
const EARLIER_APPROVALS_FILE = "verification-approvals.json";
const SCHEMA_VERSION = 1;
export const SANDBOX_EXIT = "sandbox-exit";
const ALLOW = "allow";

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * One ask of this machine: { gate, initiative, askedAt, root, scope?, asked?, answered?, commands: [{ key, command, cwd, folder }], allowedBy? },
 * where askedAt is the gate's askedAt, cwd each command's real working folder, scope the finished scope of a dependents' run,
 * asked Prism's own copy of the question as verification asked it, answered the question and chosen option as this machine's review page showed them when the person answered,
 * and allowedBy the resolution that allowed it once verification counted it.
 */
export type SandboxAsk = { gate: string; initiative: string; askedAt: string; root: string; scope?: string; asked?: ShownQuestion; answered?: { shown: ShownQuestion; chosen: ShownOption | null }; commands: { key: string; command: string; cwd: string; folder: string }[]; allowedBy?: any };

export interface ShownOption { id: string | null; label: string | null; consequence: string | null }
export interface ShownQuestion { kind: string | null; question: string | null; context: string | null; options: ShownOption[]; recommended: { option: string | null; reason: string | null } | null }

const textOrNull = (value: any) => (typeof value === "string" ? value : null);
const optionOf = (item: any): ShownOption => ({ id: textOrNull(item?.id), label: textOrNull(item?.label), consequence: textOrNull(item?.consequence) });

// The agent may reword a gate or swap its options' labels in the coordination state that the review page reads, so that a person who reads Decline picks allow:
// verification keeps its own copy of the question it asked here, outside the project, and counts an answer only when what the page showed matches it exactly.

/** A gate's question as a review page shows it: its kind, question, context, options with their labels and consequences, and recommendation. */
export function shownQuestion(gate: any): ShownQuestion {
  const recommended = isRecord(gate?.recommended) ? { option: textOrNull(gate.recommended.option), reason: textOrNull(gate.recommended.reason) } : null;
  return { kind: textOrNull(gate?.kind), question: textOrNull(gate?.question), context: textOrNull(gate?.context), options: Array.isArray(gate?.options) ? gate.options.map(optionOf) : [], recommended };
}

/** The option of a shown question whose id is the choice, or null. */
export function chosenOption(shown: ShownQuestion, choice: any): ShownOption | null {
  return typeof choice === "string" ? shown.options.find((item) => item.id === choice) ?? null : null;
}

const canonical = (value: any): string => JSON.stringify(value, (_key, item) => (isRecord(item) ? Object.fromEntries(Object.keys(item).sort().map((name) => [name, item[name]])) : item));

/** Whether two shown questions, or two options, are the same, field by field. */
export const sameShown = (left: any, right: any) => left != null && right != null && canonical(left) === canonical(right);

/**
 * Keeps, beside this machine's ask of the gate's asking, the question and the chosen option as this machine's review page showed them when the person answered,
 * so verification compares what the person saw, not what the coordination state holds later. An answer to a gate this machine did not ask changes nothing.
 * env names the application folder of the process that served the page.
 */
export async function recordShownAnswer(initiative: string, gate: any, choice: any, env: NodeJS.ProcessEnv = process.env) {
  await withSandboxAsks((asks) => {
    const position = asks.findIndex((ask) => ask.initiative === initiative && ask.gate === gate?.id && ask.askedAt === gate?.askedAt && !ask.allowedBy);
    if (position === -1) return;
    const shown = shownQuestion(gate);
    asks.splice(position, 1, { ...asks[position], answered: { shown, chosen: chosenOption(shown, choice) } });
  }, undefined, env);
}

/** The plugin data folder that verification read its approvals from before this change, where its log folder stays too. */
export function dataDirectoryOf(dataDirectory: any) {
  return dataDirectory || process.env.PLUGIN_DATA || process.env.CLAUDE_PLUGIN_DATA || path.join(os.homedir(), RECORD_DIRECTORY);
}

/**
 * Run an action on this machine's asks under the file's lock, and write them back, readable only by their owner, when the action changed them.
 * No ask is dropped because its folder is missing, since a folder can be away only for a while, as on a branch switch or an unmounted drive:
 * an ask leaves only when it ends without an allow, and a counted allow stays as long as the file does.
 */
export async function withSandboxAsks<T>(action: (asks: SandboxAsk[]) => T | Promise<T>, makeError?: any, env: NodeJS.ProcessEnv = process.env): Promise<T> {
  const directory = reviewAppDirectory(env);
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, ASKS_FILE);
  return withArtifactLock(target, () => withFileLock(target, async () => {
    let stored: any;
    try { stored = parseStoreJson(await readFile(target, "utf8")); } catch { stored = null; }
    const read: SandboxAsk[] = isRecord(stored) && stored.schemaVersion === SCHEMA_VERSION && Array.isArray(stored.asks) ? stored.asks.filter(isAsk) : [];
    const asks: SandboxAsk[] = [...read];
    const before = JSON.stringify(read);
    const result = await action(asks);
    if (JSON.stringify(asks) !== before) await writeAtomically(target, `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, asks }, null, 2)}\n`, { mode: 0o600 });
    return result;
  }, makeError));
}

function isAsk(value: any): value is SandboxAsk {
  return isRecord(value) && typeof value.gate === "string" && typeof value.initiative === "string" && typeof value.askedAt === "string" && typeof value.root === "string"
    && (value.asked === undefined || isRecord(value.asked)) && (value.answered === undefined || (isRecord(value.answered) && isRecord(value.answered.shown))) && Array.isArray(value.commands) && value.commands.length > 0
    && value.commands.every((item: any) => isRecord(item) && typeof item.key === "string" && typeof item.command === "string" && typeof item.cwd === "string" && typeof item.folder === "string");
}

/** The earlier approval file as verification left it, { approved, requests }, read only; a missing or unreadable file approves and asks nothing. */
export async function readEarlierApprovals(dataDirectory: any) {
  try {
    const stored = parseStoreJson(await readFile(path.join(dataDirectoryOf(dataDirectory), EARLIER_APPROVALS_FILE), "utf8"));
    if (isRecord(stored) && stored.schemaVersion === 1 && isRecord(stored.approved) && isRecord(stored.requests)) return { approved: stored.approved, requests: stored.requests };
  } catch { /* A missing or unreadable file approves nothing. */ }
  return { approved: {} as Record<string, any>, requests: {} as Record<string, any> };
}

// A release before this change kept each answer a person gave in this machine's review app under gate-answers/ in the application folder,
// one file per gate in a folder named by the initiative, with the question as the page showed it and the chosen option.
// Prism reads such a record only for an ask of the earlier approval file, never writes one, and never removes one.
const EARLIER_ANSWERS = "gate-answers";
const EARLIER_ANSWER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** The answer that the earlier release recorded on this machine for a gate, as { shown, chosen } the review page showed, or null when it kept none. */
export async function readEarlierAnswer(initiative: string, gate: string): Promise<{ shown: ShownQuestion; chosen: ShownOption | null } | null> {
  const file = path.join(reviewAppDirectory(), EARLIER_ANSWERS, sha256(initiative).slice(0, 32), `${EARLIER_ANSWER_NAME.test(gate) ? gate : sha256(gate)}.json`);
  let value: any;
  try { value = parseStoreJson(await readFile(file, "utf8")); } catch { return null; }
  if (!isRecord(value) || value.schemaVersion !== 2 || value.gate !== gate || value.initiative !== initiative || !isRecord(value.shown)) return null;
  const shown = shownQuestion(value.shown);
  return { shown, chosen: isRecord(value.chosen) ? optionOf(value.chosen) : null };
}

/**
 * An approval of the earlier file read as the resolution that allowed its command: the review app's with a null entry,
 * or a quoted answer with its quote where the agent recorded it from the chat, with recorded false and this machine as the recording machine.
 */
export function earlierResolution(entry: any) {
  const gate = typeof entry?.gate === "string" ? entry.gate : null;
  const quoted = entry?.via === "chat";
  return withWords({
    gate,
    askedAt: null,
    target: null,
    kind: SANDBOX_EXIT,
    outcome: "answered",
    choice: ALLOW,
    note: null,
    resolver: quoted ? "quoted-answer" : "review-app",
    evidence: quoted ? { quote: typeof entry.quote === "string" ? entry.quote : "" } : { entry: null, by: null },
    strength: LOWEST_STRENGTH,
    identity: null,
    recordedBy: { machine: hostLabel(), harness: null, checkout: null },
    at: typeof entry?.approvedAt === "string" ? entry.approvedAt : null
  }, false);
}

/** The resolution that already allows a command in a folder on this machine, by its key: an ask this machine counted, or the earlier file's approval, or null. */
export function allowedResolution(asks: SandboxAsk[], earlier: { approved: Record<string, any> }, key: string) {
  const counted = asks.find((ask) => ask.allowedBy && ask.commands.some((item) => item.key === key));
  if (counted) return counted.allowedBy;
  const approved = earlier.approved[key];
  return isRecord(approved) ? earlierResolution(approved) : null;
}

/**
 * Records beside the gate that its asking is a sandbox exit, with the commands it allows and their project-relative folders, and no resolution yet.
 * A record already at the asking's path, such as the person's answer that arrived first, stays as it is.
 */
export async function recordSandboxAsk(root: string, initiative: string, gate: { id: string; askedAt: string }, allows: { command: string; folder: string }[]) {
  const key = { kind: "resolution", initiative, gate: gate.id, asking: askingName(gate.askedAt) };
  await withRecordLock(root, key, async () => {
    const { bytes } = await readRecord(root, key);
    if (bytes !== null) return;
    const record = { schemaVersion: SCHEMA_VERSION, gate: gate.id, askedAt: gate.askedAt, target: resolutionTarget({ initiative, gate: gate.id }), kind: SANDBOX_EXIT, allows: allows.map(({ command, folder }) => ({ command, folder })) };
    await writeRecord(root, key, `${JSON.stringify(record, null, 2)}\n`);
  });
}

/** A gate of an initiative's coordination state, pending or closed, with whether it is pending, or null when the state holds no such gate. */
export async function stateGate(root: string, initiative: string, id: string) {
  const state = (await readCoordinationState({ projectRoot: root, initiative }).catch(() => null))?.state;
  const pending = (state?.pending ?? []).find((item: any) => isRecord(item) && item.id === id);
  if (pending) return { gate: pending, pending: true, history: state?.history ?? [] };
  const closed = [...(state?.closed ?? [])].reverse().find((item: any) => isRecord(item) && item.id === id);
  return closed ? { gate: closed, pending: false, history: state?.history ?? [] } : null;
}

/** The resolution of an ask's own asking, by its gate and ask time: the record of that asking, or what the gate in the state reads as, or null while nobody answered. */
export async function askResolution(root: string, ask: { gate: string; initiative: string; askedAt: string }) {
  const found = await stateGate(root, ask.initiative, ask.gate);
  // A gate whose state names another asking is not this ask's gate, so only the record of this ask's asking reads for it.
  const gate = found && found.gate.askedAt === ask.askedAt ? found.gate : null;
  return gateResolution(root, { initiative: ask.initiative, gate: ask.gate, askedAt: ask.askedAt }, gate, { kind: SANDBOX_EXIT, history: gate ? found!.history : [] });
}

/**
 * Whether a resolution allows: the person's answer in a review app with the choice allow, or, for this machine's own ask, the person's quoted chat answer with the choice allow
 * that verify_slice recorded here for it, which a store sync never brings for an ask this machine made.
 */
export const allows = (resolution: any, { ownAsk = false }: { ownAsk?: boolean } = {}) => resolution?.outcome === "answered" && resolution.choice === ALLOW
  && (resolution.resolver === "review-app" || (ownAsk && resolution.resolver === "quoted-answer" && resolution.recorded === true && resolution.recordedBy?.machine === hostLabel()));
