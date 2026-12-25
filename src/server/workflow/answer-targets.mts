import { computerOnline, type ComputerRecord } from "./computers.mjs";

// Where an answer goes: the Goes to targets of a gate's answer, each a kind of continuation on one named computer of the person, in
// the order they apply, with the words the card shows, and the preset, the first that is available. Whose question it is is told by
// the machine id and the Claude account that the asker record names, never by a Git name or email.

export const NO_WAKER = "A wake must be sent from your own computer, and none of yours that can send it is online.";
export const UNKNOWN_COMPUTER = "Prism does not know which computer this session ran on.";
/** The note of a teammate's gate, whose answer is only recorded for the person whose session asked. */
export const TEAMMATE_NOTE = "Only recorded: the person whose session asked continues the work.";
/** Why Continue is unavailable for a teammate's gate: the person whose session asked continues its work. */
export const TEAMMATE_CONTINUE = "The person whose session asked continues the work.";
const RESUMABLE_HARNESSES = new Set(["Claude Code", "Codex", "Antigravity"]);
export const offline = (host: string) => `${host} is offline.`;

/** The asker as the targets read it, from its shared record and this computer's kept session. */
export interface TargetAsker {
  known: boolean;
  cloud: boolean;
  cloudAccount: string | null;
  harness: string | null;
  checkout: string | null;
  machine: string | null;
  machineId: string | null;
  account: string | null;
  kept: boolean;
}
export type PersonsComputer = ComputerRecord & { online: boolean };
export interface GoesToOption {
  value: string;
  label: string;
  consequence: string;
  reason: string | null;
  group: "asker" | "new-session" | "running" | "answer";
  kind: "wake" | "resume" | "new-session" | "now" | "with-answer";
  machine: { id: string; host: string; thisMachine: boolean } | null;
  online: boolean;
  seenAt: string | null;
  display: string;
  detail: string;
}

/**
 * Whose a gate is on this computer: the person's own while its asker record names this computer's machine id, names this computer's
 * Claude account, or names no account, as also a gate without an asker record; a teammate's otherwise.
 */
export function gateOwner(asker: Pick<TargetAsker, "known" | "machineId" | "account">, here: { machineId: string | null; account: string | null }): "own" | "teammate" {
  if (!asker.known || asker.account === null) return "own";
  if (asker.machineId !== null && asker.machineId === here.machineId) return "own";
  return here.account !== null && asker.account === here.account ? "own" : "teammate";
}

/** What this computer knows when it lists the targets: itself, whether it runs in a cloud session, and why each way does not apply here. */
export interface TargetsHere {
  machine: { id: string; host: string };
  account: string | null;
  remote: boolean;
  /** Root clause 2's reasons on this computer, or null where a way applies here. */
  wakeReason: string | null;
  resumeReason: string | null;
  newSessionReason: string | null;
  /** The new-session reason that names no computer, for an initiative that the gate does not name, the roadmap does not list, shipped, or was superseded. */
  initiativeReason: string | null;
  /** The label of the host that a new session here runs, such as Claude Code. */
  newSessionHost: string;
}

/** What each kind of target does with the answer, which a composer shows as its send hint. */
export const CONSEQUENCES = {
  resume: "Resumes the session that asked with your answer.",
  wake: "Wakes the cloud session that asked with your answer.",
  "new-session": "Starts a new orchestration session with your answer."
} as const;

/** What each kind of target does with a person's reply or note to an agent session, which a reply composer shows as its send hint. */
export const REPLY_CONSEQUENCES = {
  resume: "Resumes the session with your reply.",
  wake: "Wakes the cloud session with your reply.",
  "new-session": "Starts a new orchestration session of the work item, which reads your reply."
} as const;

const harnessOf = (asker: TargetAsker) => asker.harness ?? "The session that asked";
const askerLabel = (asker: TargetAsker) => (asker.checkout ? `${harnessOf(asker)} in ${asker.checkout}` : harnessOf(asker));

/**
 * The Goes to options of a gate that counts here as the person's own, which no wait holds and whose asker is neither open nor
 * launched, in the order they apply: the asker's wake or resume, a new session here, and a new session on each other computer of the
 * person that can start one.
 */
export function answerTargets(asker: TargetAsker, here: TargetsHere, computers: Map<string, ComputerRecord>, persons: PersonsComputer[], consequences: Record<"resume" | "wake" | "new-session", string> = CONSEQUENCES): GoesToOption[] {
  const self = { id: here.machine.id, host: here.machine.host, thisMachine: true };
  const elsewhere = (record: ComputerRecord) => ({ id: record.machine.id, host: record.machine.host, thisMachine: false });
  const options: GoesToOption[] = [];
  if (asker.known && asker.cloud) {
    const display = `${harnessOf(asker)} · cloud`;
    // Another computer wakes only a cloud session of the person's own account, which the computers listed here are signed in to, or one
    // whose record names no account, which Claude Code itself refuses when another account started it.
    const waker = here.account !== null && (asker.cloudAccount === null || asker.cloudAccount === here.account) ? persons.find((record) => record.online && record.can.wake) : undefined;
    if (here.wakeReason === null) options.push({ consequence: consequences.wake, value: `wake@${self.id}`, label: askerLabel(asker), reason: null, group: "asker", kind: "wake", machine: self, online: true, seenAt: null, display, detail: "Cloud session · wakes it now" });
    else if (waker) options.push({ consequence: consequences.wake, value: `wake@${waker.machine.id}`, label: askerLabel(asker), reason: null, group: "asker", kind: "wake", machine: elsewhere(waker), online: true, seenAt: waker.seenAt, display, detail: `Cloud session · ${waker.machine.host} wakes it` });
    else options.push({ consequence: consequences.wake, value: "wake@none", label: askerLabel(asker), reason: here.remote ? NO_WAKER : here.wakeReason, group: "asker", kind: "wake", machine: null, online: false, seenAt: null, display, detail: "Cloud session" });
  } else if (asker.known) {
    const resumable = RESUMABLE_HARNESSES.has(asker.harness ?? "");
    const onThis = asker.machineId === here.machine.id || (asker.machineId === null && asker.kept);
    if (onThis) {
      const reason = resumable ? here.resumeReason : `${harnessOf(asker)} does not let Prism resume a session by its id.`;
      options.push({ consequence: consequences.resume, value: `resume@${self.id}`, label: askerLabel(asker), reason, group: "asker", kind: "resume", machine: self, online: true, seenAt: null, display: `${harnessOf(asker)} · ${self.host}`, detail: "Resumes it now on this computer" });
    } else if (asker.machineId === null) {
      const reason = resumable ? UNKNOWN_COMPUTER : `${harnessOf(asker)} does not let Prism resume a session by its id.`;
      const host = asker.machine ?? "another computer";
      options.push({ consequence: consequences.resume, value: "resume@none", label: askerLabel(asker), reason, group: "asker", kind: "resume", machine: null, online: false, seenAt: null, display: `${harnessOf(asker)} · ${host}`, detail: `Resumes it on ${host}` });
    } else {
      const record = computers.get(asker.machineId) ?? null;
      const host = record?.machine.host ?? asker.machine ?? "another computer";
      const online = record !== null && computerOnline(record);
      const reason = !resumable ? `${harnessOf(asker)} does not let Prism resume a session by its id.` : online ? null : offline(host);
      options.push({ consequence: consequences.resume, value: `resume@${asker.machineId}`, label: askerLabel(asker), reason, group: "asker", kind: "resume", machine: { id: asker.machineId, host, thisMachine: false }, online, seenAt: record?.seenAt ?? null, display: `${harnessOf(asker)} · ${host}`, detail: `Resumes it on ${host}` });
    }
  }
  options.push({ consequence: consequences["new-session"], value: `new-session@${self.id}`, label: `On this computer · ${self.host}`, reason: here.newSessionReason, group: "new-session", kind: "new-session", machine: self, online: true, seenAt: null, display: "New session · this computer", detail: `Starts ${here.newSessionHost} with the initiative's models` });
  for (const record of persons) {
    if (!record.can.newSession) continue;
    const reason = here.initiativeReason ?? (record.online ? null : offline(record.machine.host));
    options.push({ consequence: consequences["new-session"], value: `new-session@${record.machine.id}`, label: `On ${record.machine.host}`, reason, group: "new-session", kind: "new-session", machine: elsewhere(record), online: record.online, seenAt: record.seenAt, display: `New session · ${record.machine.host}`, detail: record.online ? "Online" : "Offline" });
  }
  return options;
}

/**
 * The Goes to option that holds a reply for the answer of a gate that the session asked about the note's document, by the gate's target and question:
 * the reply goes to the session with that answer, in the answer's one continuation, and nothing starts now.
 */
export function withAnswerTarget(target: string, question: string): GoesToOption {
  return {
    value: `with-answer@${target}`, label: `With your answer to “${question}”`, consequence: `Goes with your answer to “${question}”; nothing starts now.`, reason: null,
    group: "answer", kind: "with-answer", machine: null, online: true, seenAt: null, display: "With your answer", detail: `Goes with your answer to “${question}”`
  };
}

/** The preset of the targets: the first available option, or null when none is. */
export const presetTarget = (options: GoesToOption[]) => options.find((option) => option.reason === null)?.value ?? null;

const DOING = { wake: "wake the cloud session that asked", resume: "resume the session that asked", "new-session": "start a new orchestration session" } as const;
/** Why an answer sent to another computer waits: for that computer to continue it with the target's kind. */
export const waitingReason = (host: string, kind: GoesToOption["kind"]) => `Waiting for ${host} to ${DOING[kind as keyof typeof DOING] ?? "continue the work"}.`;
