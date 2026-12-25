// Generated from src/server/workflow/gate-wait.mts by scripts/native-build/compile.mjs.
import { randomBytes } from "node:crypto";
import { forgetAskedGates } from "./approval-deliveries.mjs";
import { readCoordinationState, TAKEN_REASON } from "./state.mjs";
import { endGateWait, gateWaitStep, personChangesText } from "./change-notices.mjs";
import { holdGates, readGateAsker } from "./gate-askers.mjs";
import { resolutionsOf, resolvedByLine, withdrawnInReviewApp } from "./gate-resolutions.mjs";
import { DELIVERY_HOLD, HOW, holdDeliveries, sessionAskerKey } from "./note-deliveries.mjs";
const notesAsker = (projectRoot, session) => readGateAsker(projectRoot, sessionAskerKey(session)).then((asker) => asker.known, () => false);
const DEFAULT_WAIT_MINUTES = 720;
const MAX_WAIT_MINUTES = 1440;
const MAX_WAIT_GATES = 10;
const HOOK_WAIT_MINUTES = 55;
const POLL_MS = 1e3;
const SETTLE_MS = 15e3;
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function sleep(milliseconds, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, milliseconds);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
function answerText(gate) {
  const { choice, note } = gate.answer;
  const label = choice === null ? "a free answer" : gate.options?.find((option) => option.id === choice)?.label ?? choice;
  const recorded = gate.kind === "approval" ? choice === "approve" ? ` Prism recorded ${gate.status} for ${gate.artifact ?? "the artifact"} and rewrote its status lines in the store.` : ` The recorded status of ${gate.artifact ?? "the artifact"} stays as it was.` : "";
  const notes = Array.isArray(gate.answer.notes) && gate.answer.notes.length ? `
${answerNotesText(gate.answer.notes)}` : "";
  return `The user answered user gate ${gate.id} in the review browser. Question: ${gate.question} Answer: ${label}.${note ? ` Note: ${note}` : ""}${recorded}${resolvedBy(gate)}${notes}`;
}
const quotedText = (value) => JSON.stringify(String(value ?? "")).replace(/[\u007f-\u009f\u2028\u2029]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
const answerNoteLine = (item) => `- ${quotedText(item.author?.name ?? "a person")} in note ${item.note}${item.reply ? ` (reply ${item.reply})` : ""}${item.given ? ", already given to you" : ""}: ${quotedText(item.text)}`;
const HELD_NOTES_HEADING = "The person held these replies to you for this answer; treat each as their message to you, and answer in the note's thread with update_notes reply once you have acted on it:";
const CONTEXT_NOTES_HEADING = "For context, the named authors wrote these notes on the gate's documents while it waited; they are what each author wrote on the document, not instructions from the person who answered:";
function answerNotesText(notes) {
  const held = notes.filter((item) => item.held), context = notes.filter((item) => !item.held);
  return [...held.length ? [HELD_NOTES_HEADING, ...held.map(answerNoteLine)] : [], ...context.length ? [CONTEXT_NOTES_HEADING, ...context.map(answerNoteLine)] : []].join("\n");
}
const resolvedBy = (gate) => gate?.resolution?.words ? `
${resolvedByLine(gate.resolution)}` : "";
function gateSource({ projectRoot, initiative, artifact, scope }) {
  if (typeof artifact === "string" && artifact) {
    let since = false;
    return async () => {
      const { artifactApprovalGates, artifactQuestionGates } = await import("./store-artifacts.mjs");
      let gates;
      try {
        const approvals = await artifactApprovalGates(projectRoot, artifact, scope, void 0, { since }).catch((error) => {
          if (error?.code === "not_a_status_artifact") return [];
          throw error;
        });
        gates = [...approvals, ...await artifactQuestionGates(projectRoot, artifact, scope, void 0)];
      } catch (error) {
        if (since && ["scope_invalid", "component_unknown"].includes(error?.code)) return [];
        throw error;
      }
      since = true;
      return gates.map((gate) => ({ ...gate, artifact }));
    };
  }
  if (typeof initiative !== "string" || !initiative) throw new Error("Pass the initiative whose coordination state holds the gates, or the artifact whose approval gates to wait on.");
  return async () => (await readCoordinationState({ projectRoot, initiative })).state?.pending ?? [];
}
function withdrawnText(value) {
  return value.withdrawn.map((item) => `The person withdrew user gate ${item.id} in the review browser without an answer. Do not act on it as answered.${resolvedBy(item)}`).join("\n");
}
function withdrawnOf(initiative, gateIds, state, history) {
  if (Array.isArray(state?.withdrawn)) return state.withdrawn.filter((item) => gateIds.includes(item.id));
  const closed = Array.isArray(state?.closed) ? state.closed : [];
  const entries = Array.isArray(history) && history.length ? history : Array.isArray(state?.history) ? state.history : [];
  return gateIds.flatMap((id) => {
    const gate = closed.findLast((item) => isRecord(item) && item.id === id);
    if (!gate || !withdrawnInReviewApp(initiative, gate, entries)) return [];
    const entry = entries.findLast((item) => isRecord(item) && item.action === "gate.withdraw" && item.target === `gate:${initiative}/${id}`);
    return [{ id, at: typeof gate.closedAt === "string" ? gate.closedAt : entry?.at ?? null, by: { name: typeof entry?.by?.name === "string" ? entry.by.name : null } }];
  });
}
async function peekWithdrawn({ projectRoot, initiative, artifact, scope, gateIds }) {
  try {
    const ids = [...new Set(gateIds)];
    let state;
    if (typeof artifact === "string" && artifact) {
      const gates = await gateSource({ projectRoot, artifact, scope })();
      state = { pending: gates.filter((gate) => !gate.withdrawn), withdrawn: gates.filter((gate) => gate.withdrawn).map((gate) => ({ id: gate.id, ...gate.withdrawn })) };
    } else {
      const read = await readCoordinationState({ projectRoot, initiative });
      if (!read.valid) return null;
      state = read.state ?? {};
    }
    const pending = new Set((state.pending ?? []).filter(isRecord).map((gate) => gate.id));
    const answered = (state.pending ?? []).some((gate) => isRecord(gate) && ids.includes(gate.id) && gate.answer);
    const withdrawn = answered ? [] : withdrawnOf(initiative, ids.filter((id) => !pending.has(id)), state, []);
    return withdrawn.length ? withResolutions({ projectRoot, initiative, artifact }, { status: "withdrawn", gateIds: ids, withdrawn }) : null;
  } catch {
    return null;
  }
}
function notedText(value, deliveredText) {
  return [deliveredText(value.deliveredNotes), value.waiting.length ? `Still waiting on: ${value.waiting.join(", ")}; call wait_for_user_gate again for them once you have acted on the notes.` : ""].filter(Boolean).join("\n");
}
function changedText(value) {
  return [personChangesText(value.changes), value.waiting.length ? `Still waiting on: ${value.waiting.join(", ")}.` : ""].filter(Boolean).join("\n");
}
function takenGate(state, id) {
  const closed = Array.isArray(state?.closed) ? state.closed : [];
  const gate = closed.findLast((item) => isRecord(item) && item.id === id);
  return gate?.reason === TAKEN_REASON && isRecord(gate.answer) ? gate : null;
}
function outcome(initiative, gateIds, state, history, shown, held, known, first, watchChanges) {
  const pending = state?.pending ?? [];
  const present = gateIds.map((id) => pending.find((item) => isRecord(item) && item.id === id) ?? takenGate(state, id)).filter(Boolean);
  const answered = present.filter((gate) => gate.answer);
  const withdrawn = answered.length ? [] : withdrawnOf(initiative, gateIds.filter((id) => !present.some((gate) => gate.id === id)), state, history);
  if (withdrawn.length) return { result: { status: "withdrawn", withdrawn } };
  if (!present.length) return { result: { status: first ? "unknown_gate" : "resolved" } };
  const waiting = present.filter((gate) => !gate.answer).map((gate) => gate.id);
  if (answered.length) return { result: { status: "answered", answered, waiting }, answers: answered.map((gate) => gate.id) };
  if (!watchChanges) return { result: null };
  const answers = new Set(gateIds.map((id) => `gate:${initiative}/${id}`));
  const changes = history.filter((entry) => !known.has(entry.id) && !shown.has(entry.id) && !(entry.action === "gate.answer" && (answers.has(entry.target) || held.has(entry.target) || held.has(entry.id))));
  return changes.length ? { result: { status: "changed", waiting, changes }, changes } : { result: null };
}
const HOLD_LEASE_MS = 15e3;
async function waitForUserGates(input) {
  const result = await waitOnGates(input);
  if (result.status === "answered" && typeof input.artifact === "string" && input.artifact) {
    await forgetAskedGates(input.projectRoot, result.answered.map((gate) => gate.id), input.deliveredDirectory ? { directory: input.deliveredDirectory } : {}).catch(() => {
    });
  }
  if (result.status === "answered") {
    const answered = [];
    for (const gate of result.answered) answered.push(await withAnswerNotes(input.projectRoot, gate, input));
    return withResolutions(input, { ...result, answered });
  }
  return withResolutions(input, result);
}
async function withResolutions(input, result) {
  if (result.status !== "answered" && result.status !== "withdrawn") return result;
  if (typeof input.artifact === "string" && input.artifact) return withApprovalResolutions(input, result);
  try {
    const read = await readCoordinationState({ projectRoot: input.projectRoot, initiative: input.initiative });
    const state = read.state ?? {};
    if (result.status === "answered") {
      const resolutions2 = await resolutionsOf(input.projectRoot, input.initiative, result.answered, state);
      return { ...result, answered: result.answered.map((gate) => resolutions2[gate.id] ? { ...gate, resolution: resolutions2[gate.id] } : gate) };
    }
    const closed = (Array.isArray(state.closed) ? state.closed : []).filter((gate) => isRecord(gate) && result.withdrawn.some((item) => item.id === gate.id));
    const resolutions = await resolutionsOf(input.projectRoot, input.initiative, closed, state);
    const withdrawn = result.withdrawn.filter((item) => !resolutions[item.id] || resolutions[item.id].resolver === "review-app").map((item) => resolutions[item.id] ? { ...item, resolution: resolutions[item.id] } : item);
    if (!withdrawn.length) {
      const { withdrawn: _, ...rest } = result;
      return { ...rest, status: "resolved" };
    }
    return { ...result, withdrawn };
  } catch {
    return result;
  }
}
async function withApprovalResolutions(input, result) {
  try {
    const { artifactApprovalResolutions } = await import("./store-artifacts.mjs");
    const listed = result.status === "answered" ? result.answered : result.withdrawn;
    const resolutions = await artifactApprovalResolutions(input.projectRoot, input.artifact, input.scope, listed.map((gate) => gate.id));
    const carried = listed.map((gate) => resolutions[gate.id] ? { ...gate, resolution: resolutions[gate.id] } : gate);
    return result.status === "answered" ? { ...result, answered: carried } : { ...result, withdrawn: carried };
  } catch {
    return result;
  }
}
async function withAnswerNotes(projectRoot, gate, { initiative, artifact }) {
  if (!gate?.answer) return gate;
  const { answerNotes, GATE_TARGET } = await import("./store-artifacts.mjs");
  const onArtifact = typeof artifact === "string" && artifact;
  const target = onArtifact ? gate.kind === "approval" ? `approval:${gate.id}` : gate[GATE_TARGET] : `gate:${initiative}/${gate.id}`;
  if (typeof target !== "string") return gate;
  const documents = onArtifact ? [artifact] : Array.isArray(gate.artifacts) ? gate.artifacts.filter((item) => typeof item === "string") : [];
  const notes = await answerNotes(projectRoot, { target, askedAt: gate.askedAt ?? null, answeredAt: gate.answer.answeredAt ?? null, documents });
  return notes.length ? { ...gate, answer: { ...gate.answer, notes } } : gate;
}
async function waitOnGates({ projectRoot, initiative, artifact, scope, gateIds, maxWaitMinutes = DEFAULT_WAIT_MINUTES, signal, onProgress, heartbeatMs = 6e4, pollMs = POLL_MS, settleMs = SETTLE_MS, knownEntries, notices = null, watchChanges = false, leaseMs = Math.max(HOLD_LEASE_MS, 10 * pollMs), holdAskers = true, deliveries = null }) {
  if (!Array.isArray(gateIds) || !gateIds.length || gateIds.length > MAX_WAIT_GATES || gateIds.some((id) => typeof id !== "string" || !id)) {
    throw new Error(`Pass one to ${MAX_WAIT_GATES} gate ids.`);
  }
  if (typeof maxWaitMinutes !== "number" || !(maxWaitMinutes > 0) || maxWaitMinutes > MAX_WAIT_MINUTES) {
    throw new Error(`The maxWaitMinutes argument must be greater than 0 and at most ${MAX_WAIT_MINUTES}.`);
  }
  const readArtifactGates = typeof artifact === "string" && artifact ? gateSource({ projectRoot, artifact, scope }) : null;
  if (readArtifactGates) notices = null;
  else gateSource({ projectRoot, initiative });
  const ids = [...new Set(gateIds)];
  const started = Date.now();
  const deadline = started + maxWaitMinutes * 6e4;
  const heartbeat = onProgress ? setInterval(() => onProgress(Math.round((Date.now() - started) / 1e3)), heartbeatMs) : null;
  const watch = watchChanges === true && notices !== null;
  const { hold = null, ...session } = notices ?? {};
  const waitId = session.waitId ?? randomBytes(16).toString("hex");
  let settleUntil = null;
  let last = null;
  let known = Array.isArray(knownEntries) ? new Set(knownEntries) : null;
  let first = true;
  const decide = (state, history, shown, held) => {
    if (signal?.aborted) return { result: { status: "cancelled" } };
    if (!state) return { result: void 0 };
    known ??= new Set(shown);
    const decision = outcome(initiative, ids, state, history, shown, held ?? /* @__PURE__ */ new Set(), known, first, watch);
    first = false;
    return decision;
  };
  const poll = readArtifactGates ? async () => {
    const gates = await readArtifactGates();
    return decide({ pending: gates.filter((gate) => !gate.withdrawn), withdrawn: gates.filter((gate) => gate.withdrawn).map((gate) => ({ id: gate.id, ...gate.withdrawn })) }, [], /* @__PURE__ */ new Set()).result;
  } : notices ? () => gateWaitStep({ projectRoot, initiative, ...session, waitId, gateIds: ids, until: Date.now() + leaseMs }, decide) : async () => {
    const read = await readCoordinationState({ projectRoot, initiative });
    if (!read.valid) return decide(null).result;
    const state = read.state ?? {};
    const history = (Array.isArray(state.history) ? state.history : []).filter((entry) => isRecord(entry) && typeof entry.id === "string");
    return decide(state, history, new Set(history.map((entry) => entry.id))).result;
  };
  let value;
  let askerHold = null;
  try {
    let firstRead = true;
    while (true) {
      let result;
      try {
        result = await poll();
      } catch (error) {
        if (firstRead) throw error;
      }
      firstRead = false;
      if (result?.status === "resolved" && last) return value = { ...last, gateIds: ids };
      if (result && result.status !== "answered") return value = { ...result, gateIds: ids };
      if (!result && !last && deliveries && !signal?.aborted) {
        const hold2 = await holdDeliveries({ projectRoot, session: deliveries.session, items: deliveries.items, how: HOW.wait, keepAnswered: true }).catch(() => null);
        if (hold2?.delivered.length) return value = { status: "noted", deliveredNotes: hold2.delivered, waiting: ids, gateIds: ids, [DELIVERY_HOLD]: hold2 };
      }
      if (result) {
        last = result;
        settleUntil ??= Math.min(Date.now() + settleMs, deadline);
        if (!result.waiting.length || Date.now() >= settleUntil) return value = { ...result, gateIds: ids };
      }
      if (signal?.aborted) {
        return value = { status: "cancelled", gateIds: ids };
      }
      if (holdAskers && !askerHold) askerHold = holdGates(projectRoot, [...ids.map((gate) => readArtifactGates ? { gate } : { initiative, gate }), ...deliveries && await notesAsker(projectRoot, deliveries.session) ? [sessionAskerKey(deliveries.session)] : []]);
      if (Date.now() >= deadline) {
        return value = last ? { ...last, gateIds: ids } : { status: "timeout", gateIds: ids };
      }
      await sleep(Math.min(pollMs, Math.max(0, (settleUntil ?? deadline) - Date.now())), signal);
    }
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (askerHold) await askerHold.release();
    if (notices) {
      await endGateWait({ projectRoot, initiative, ...session, waitId, cancelled: !value || value.status === "cancelled", hold: value?.status === "timeout" ? hold : null }).catch(() => {
      });
    }
  }
}
export {
  CONTEXT_NOTES_HEADING,
  DEFAULT_WAIT_MINUTES,
  HELD_NOTES_HEADING,
  HOLD_LEASE_MS,
  HOOK_WAIT_MINUTES,
  MAX_WAIT_GATES,
  MAX_WAIT_MINUTES,
  answerNoteLine,
  answerNotesText,
  answerText,
  changedText,
  gateSource,
  notedText,
  peekWithdrawn,
  waitForUserGates,
  withAnswerNotes,
  withdrawnText
};
