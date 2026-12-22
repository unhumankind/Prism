import { readWorkspaceIdentity, workspaceLabel, hostLabel } from "../review/workspace-identity.mjs";
import { LAUNCH_ID_PATTERN } from "../session/launch-records.mjs";
import { environmentSessionLink, sessionLinkView, type SessionLink } from "../session/session-links.mjs";
import { currentGateAsker, readGateAsker, takeGate, type GateTake, type GateTarget } from "./gate-askers.mjs";
import { closeTakenGate, TAKEN_REASON } from "./state.mjs";

// A gate's answer is taken where Prism hands it to a session: a wait's result, the Stop hook that continues a deferred wait, the prompt hook,
// and a continuation session's read of its own answered gate. A continuation's start takes nothing by itself. The take is kept in the gate's
// shared asker record, never on the gate, and an initiative's gate then closes with its answer and the take's reason, so no agent has to resolve it.

export { TAKEN_REASON };
/** What a wait's result says of an initiative's gates whose answers it returned. */
export const TAKEN_NOTE = "Prism closed each answered gate as it gave you the answer, so none needs a resolve operation.";

/**
 * The session that takes an answer, described as an asker record describes an asker; it never names a harness session id other than a cloud session's.
 * launch is the launch that names the session on this machine, which tells whether it is a gate's continuation session; the take never records it.
 */
export type Taker = { harness: string | null; machine: string | null; machineId: string | null; checkout: string | null; cloud: SessionLink | null; launched: boolean; launch: string | null };

const namedLaunch = (env: NodeJS.ProcessEnv) => typeof env.PRISM_LAUNCH === "string" && LAUNCH_ID_PATTERN.test(env.PRISM_LAUNCH) ? env.PRISM_LAUNCH : null;

/** A session of this machine in this checkout: its harness label, this machine and its id, the checkout's label, and the cloud link and launch given. */
export async function localTaker(projectRoot: string, { harness, cloud, launched, launch = null, env = process.env }: { harness: string | null; cloud: SessionLink | null; launched: boolean; launch?: string | null; env?: NodeJS.ProcessEnv }): Promise<Taker> {
  const { thisMachine } = await import("./gate-continuations.mjs");
  const [checkout, machineId] = await Promise.all([
    readWorkspaceIdentity(projectRoot).then(workspaceLabel, () => null),
    thisMachine(env).then((own) => own.id, () => null)
  ]);
  return { harness, machine: hostLabel(), machineId, checkout, cloud, launched: launched || launch !== null, launch: launch !== null && LAUNCH_ID_PATTERN.test(launch) ? launch : null };
}

/** The session of the current tool call, as an asker record of a gate it asked would name it; null outside a tool call. */
export async function callTaker(projectRoot: string, env: NodeJS.ProcessEnv = process.env) {
  const context = currentGateAsker();
  if (!context) return null;
  return localTaker(projectRoot, { harness: context.harness, cloud: context.cloud, launched: context.launch !== null, launch: context.launch ?? namedLaunch(env), env });
}

/** The session of a hook input: Antigravity when normalized or camelCase Antigravity fields are present, Codex when the input names a turn, Claude Code otherwise, with the cloud link and launch its environment names. */
// machineEnv names the review app folder that holds this machine's id, when it differs from the hook's environment.
export function hookTaker(projectRoot: string, hookInput: any, env: NodeJS.ProcessEnv = process.env, machineEnv: NodeJS.ProcessEnv = env) {
  const harness = hookInput?.antigravity === true || (typeof hookInput?.conversationId === "string" && typeof hookInput?.hookEventName === "string")
    ? "Antigravity"
    : (typeof hookInput?.turn_id === "string" && hookInput.turn_id ? "Codex" : "Claude Code");
  return localTaker(projectRoot, { harness, cloud: environmentSessionLink(env), launched: false, launch: namedLaunch(env), env: machineEnv });
}

/**
 * The kind of the continuation whose session the taker is for this gate, or null: new-session or resume when the launch that names the taker
 * on this machine was started for the gate, and wake when the taker's cloud session link is the asker's while the gate's continuation
 * record, as this machine reads it, is a delivered wake. env names the review app folder that holds this machine's launches.
 */
export async function continuationOf(projectRoot: string, key: GateTarget, taker: Taker, env: NodeJS.ProcessEnv = process.env): Promise<GateTake["continuation"]> {
  if (taker.launch !== null) {
    const { launchContinues } = await import("../session/launched-sessions.mjs");
    const continued = await launchContinues({ ...env, PRISM_LAUNCH: taker.launch }).catch(() => null);
    if (continued && continued.gate === key.gate && (key.initiative === undefined || continued.initiative === null || continued.initiative === key.initiative)) return continued.kind;
  }
  if (taker.cloud !== null) {
    const asker = await readGateAsker(projectRoot, key).catch(() => null);
    if (asker?.cloudLink && asker.cloudLink.kind === taker.cloud.kind && asker.cloudLink.id === taker.cloud.id) {
      const { readContinuation } = await import("./gate-continuations.mjs");
      const record = await readContinuation(projectRoot, key);
      if (record?.state === "delivered" && record.kind === "wake") return "wake";
    }
  }
  return null;
}

/**
 * Takes each gate's answer for the taker and how it reached the session, with the kind of the continuation whose session the taker is for
 * that gate: the first take of each gate is kept in its shared asker record, and an initiative's gate that is still pending then closes with
 * its answer. A read takes only a gate whose continuation session the taker is. A failure never fails the caller, since the answer already reached the session.
 */
export async function takeGateAnswers(projectRoot: string, keys: GateTarget[], taker: Taker | null, { via, env = process.env }: { via: GateTake["via"]; env?: NodeJS.ProcessEnv }) {
  if (!taker) return;
  const { launch: _, ...session } = taker;
  for (const key of keys) {
    try {
      const continuation = await continuationOf(projectRoot, key, taker, env).catch(() => null);
      if (via === "read" && continuation === null) continue;
      const { take } = await takeGate(projectRoot, key, { ...session, via, continuation });
      if (key.initiative !== undefined) await closeTakenGate(projectRoot, key.initiative, key.gate, take.at);
    } catch {
      // The gate then stays as it was, and the answer lists under Answered until another place takes it.
    }
  }
}

/** The answered gate items of a wait that a take has not already closed: a wait on a gate closed by a take changes no record, so it takes nothing. */
export const untakenAnswers = (answered: any[]) => answered.filter((gate: any) => gate?.reason !== TAKEN_REASON);

/** The key of an answered gate item as a wait or a hook hands it over: an initiative's gate, a question gate by its target, or an approval gate. */
export const answeredKey = (gate: any, initiative?: string | null): GateTarget => typeof initiative === "string" && initiative
  ? { initiative, gate: gate.id }
  : typeof gate.target === "string" && gate.target.startsWith("note-gate:") ? { gate: gate.id, target: gate.target } : { gate: gate.id };

/**
 * Who took a gate's answer as Attention reads it: null without a take, else { known, harness, machine, checkout, cloud, session, via, continuation, at },
 * where cloud tells whether the take names a cloud session link and session is that link's { url, label }. An initiative's gate that a take
 * closed while its record holds none reads known false, at its closing time.
 */
export async function takenOf(projectRoot: string, key: GateTarget, closed: { closedAt?: any; reason?: any } | null = null) {
  const take = (await readGateAsker(projectRoot, key).catch(() => null))?.taken ?? null;
  return takenView(take, closed);
}

export function takenView(take: GateTake | null, closed: { closedAt?: any; reason?: any } | null = null) {
  if (take) return { known: true, harness: take.harness, machine: take.machine, checkout: take.checkout, cloud: take.cloud !== null, session: sessionLinkView(take.cloud), via: take.via, continuation: take.continuation, at: take.at };
  if (closed?.reason === TAKEN_REASON) return { known: false, harness: null, machine: null, checkout: null, cloud: false, session: null, via: null, continuation: null, at: typeof closed.closedAt === "string" ? closed.closedAt : null };
  return null;
}
