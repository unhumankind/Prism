// Generated from src/server/review/review-ledger.mts by scripts/native-build/compile.mjs.
import path from "node:path";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { withArtifactLock, withFileLock } from "../workflow/artifact-store.mjs";
import { assertInput, describeErrors } from "../workflow/artifact-schema.mjs";
import { resolveProjectFile } from "../workflow/project-file-path.mjs";
import { inArtifactStore, locateRecord, moveLegacyRecords, readArtifactText, sliceDocumentFolder, writeArtifactText, writeRecord } from "../workflow/record-store.mjs";
import { regularBytes } from "../repository-intelligence/native-semantic-runtime.mjs";
import { acceptedDesign, latestVerification } from "../workflow/slice-design.mjs";
import { readCoordinationState, updateCoordinationState } from "../workflow/state.mjs";
import { refuseShipped } from "../workflow/shipped-history.mjs";
import { conservationStore, canonical, digest, conservationError } from "../conservation/conservation-store.mjs";
import { objectSchema as obj, arraySchema as arr, textField as str, hashField, referenceSchema, justificationSchema } from "../conservation/conservation-schema.mjs";
import { parseStoreJson } from "../workflow/store-json.mjs";
const verifiedTreeWave = (wave) => Boolean(wave.tree) && !wave.comparisonId;
const revisionField = { oneOf: [hashField, { type: "null" }] };
const sliceIdentity = { projectRoot: str, initiative: str, slice: str };
const common = { ...sliceIdentity, expectedRevision: revisionField };
const laneSchema = obj({ id: str, reviewer: str, coverage: arr(str) });
const assessmentCommon = { id: str, lane: str, reason: str, evidence: arr(referenceSchema) };
const assessmentSchema = { oneOf: [
  obj({ ...assessmentCommon, kind: { const: "manual" }, observationIds: arr(str) }),
  obj({ ...assessmentCommon, kind: { const: "implementation-detail" }, observationIds: arr(str), conceptId: str }),
  obj({ ...assessmentCommon, kind: { const: "growth" }, growthIds: arr(str), justification: justificationSchema }),
  obj({ ...assessmentCommon, kind: { const: "convergence" }, section: referenceSchema, decision: { enum: ["retain", "replace", "consolidate", "delete"] }, conceptIds: arr(str), coverage: arr(obj({ requirement: referenceSchema, targets: arr(referenceSchema) })) })
] };
const GET_REVIEW_SCHEMA = obj({ ...common, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 100 }, section: { enum: ["findings", "waves", "assessments", "conflicts", "legacy", "history"] }, wave: str }, ["projectRoot", "initiative", "slice"]);
const UPDATE_REVIEW_SCHEMA = obj({ ...common, delivery: str, actor: obj({ id: str, role: { enum: ["coordinator", "delivery", "reviewer"] } }), operations: arr({ oneOf: [
  obj({ op: { const: "start_wave" }, id: str, mode: { const: "implementation-review" }, base: str, lanes: arr(laneSchema), lanesFrom: str, afterGate: str }, ["op", "id", "mode"]),
  obj({ op: { const: "assign_delivery" }, worker: str }),
  obj({ op: { const: "open_finding" }, lane: str, localId: str, title: str, severity: { enum: ["blocker", "high", "medium", "low"] }, affectedPath: str, evidence: str, conditionToClose: str, aliases: arr(str), escalationTarget: str, probe: str, clause: str }, ["op", "lane", "localId", "title", "severity", "affectedPath", "evidence", "conditionToClose"]),
  obj({ op: { const: "revise_finding" }, id: str, clause: str, clearClause: { const: true }, conditionToClose: str, reason: str }, ["op", "id", "reason"]),
  obj({ op: { const: "set_finding_status" }, id: str, status: { enum: ["IN PROGRESS", "FIXED", "VERIFIED", "REOPENED"] }, evidence: str }),
  obj({ op: { const: "record_exchange" }, reviewer: str }),
  obj({ op: { const: "open_conflict" }, id: str, lanes: arr(str), reason: str }),
  obj({ op: { const: "resolve_conflict" }, id: str, reason: str }),
  obj({ op: { const: "submit_lane" }, lane: str, status: { enum: ["CLEAN", "FINDINGS"] } }),
  obj({ op: { const: "carry_lane" }, lane: str, fromWave: str }),
  obj({ op: { const: "accept_wave" }, gate: str, deferrals: { ...arr(obj({ finding: str, followUp: { type: "string" } }), 100), minItems: 1 } }, ["op"]),
  obj({ op: { const: "return_to_design" }, gate: str }),
  obj({ op: { const: "import_legacy" }, path: str }),
  obj({ op: { const: "regenerate_markdown" } })
] }) }, ["projectRoot", "initiative", "slice", "expectedRevision", "actor", "operations"]);
const CHECK_REVIEW_GATE_SCHEMA = obj({ ...sliceIdentity, expectedRevision: hashField, gate: { enum: ["implementation", "completion"] } }, ["projectRoot", "initiative", "slice", "gate"]);
const lastWave = (review) => review.waves.at(-1);
const FREE_REVIEW_WAVES = 2;
const LOOP_OPTIONS = {
  "continue-review": { label: "Continue the review", consequence: "Prism allows one more review wave with fresh reviewers after the implementer fixes the open findings." },
  "return-to-design": { label: "Return the slice to design", consequence: "The slice is blocked, and design revises its contract with every unresolved finding as a defect." },
  "accept-deferred": { label: "Accept with deferred low findings", consequence: "The review wave is accepted, and each low finding stays on record as deferred with a follow-up in the project's tracker." }
};
const UNRESOLVED = ["OPEN", "IN PROGRESS", "FIXED", "REOPENED"];
const unresolvedFindings = (review) => review.findings.filter((item) => item.mode === "implementation-review" && UNRESOLVED.includes(item.status));
const closedFinding = (finding) => finding.status === "VERIFIED" || finding.status === "DEFERRED";
const reviewWaves = (review, acceptedAt) => review.waves.filter((item) => item.mode === "implementation-review" && (item.startedAt ?? acceptedAt) >= acceptedAt);
const gateChose = (gate, option) => typeof gate.answer?.choice === "string" ? gate.answer.choice === option : gate.choice === option;
async function sliceGates(input) {
  const state = (await readCoordinationState({ projectRoot: input.projectRoot, initiative: input.initiative })).state;
  return [...state?.pending ?? [], ...state?.closed ?? []];
}
async function currentGate(input, review, acceptedAt, id) {
  const latest = reviewWaves(review, acceptedAt).at(-1), start = latest ? latest.startedAt ?? acceptedAt : acceptedAt;
  const gate = (await sliceGates(input)).find((item) => item.id === id);
  return gate && gate.kind === "decision" && gate.slice === input.slice && (gate.askedAt ?? "") >= start ? gate : null;
}
const SEVERITIES = ["blocker", "high", "medium", "low"];
const bySeverity = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const cut = (value, limit) => value.length > limit ? `${value.slice(0, limit - 1)}\u2026` : value;
const aboveLow = (finding) => finding.severity !== "low";
const inline = (value) => value.replace(/\s+/g, " ").trim();
const code = (value) => `\`${inline(value).replace(/`/g, "\u02CB").replace(/\|/g, "\u2223")}\``;
function loopSummary(slice, review, waves) {
  const unresolved = unresolvedFindings(review).sort(bySeverity), reviewed = review.findings.filter((item) => item.mode === "implementation-review");
  const count = (severity) => unresolved.filter((item) => item.severity === severity).length;
  const blocks = [
    `Slice ${code(slice)} had ${waves.length} implementation review waves since its design was accepted, so a further wave needs a decision.`,
    `**Unresolved findings:** ${count("blocker")} blocker, ${count("high")} high, ${count("medium")} medium, ${count("low")} low.`
  ];
  const items = unresolved.slice(0, 20).map((item) => `- ${code(item.id)} ${item.severity}, ${item.status}: ${cut(inline(item.title), 120)}`);
  if (unresolved.length > 20) items.push(`- and ${unresolved.length - 20} more`);
  blocks.push(items.length ? items.join("\n") : "No finding is unresolved.", "**Findings by wave:**");
  const shown = waves.slice(-30);
  if (waves.length > shown.length) blocks.push(`${waves.length - shown.length} earlier waves are not shown.`);
  blocks.push(["| Wave | Raised | Closed |", "| --- | --- | --- |", ...shown.map((wave) => `| ${code(wave.id)} | ${reviewed.filter((item) => raisedIn(item) === wave.id).length} | ${reviewed.filter((item) => item.history.some((entry) => entry.wave === wave.id && entry.status === "VERIFIED")).length} |`)].join("\n"));
  const named = /* @__PURE__ */ new Map();
  for (const finding of reviewed) for (const entry of finding.history) if ((entry.status === "OPEN" || entry.status === "REOPENED") && waves.some((wave) => wave.id === entry.wave)) named.set(finding.affectedPath, (named.get(finding.affectedPath) ?? /* @__PURE__ */ new Set()).add(entry.wave));
  const repeated = [...named].filter(([, ids]) => ids.size > 1).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([file, ids]) => `${code(file)} (${waves.filter((wave) => ids.has(wave.id)).map((wave) => code(wave.id)).join(", ")})`);
  const files = repeated.slice(0, 20).concat(repeated.length > 20 ? [`and ${repeated.length - 20} more`] : []);
  blocks.push(`**Files named in more than one wave:** ${files.length ? files.join(", ") : "none"}.`);
  return cut(blocks.join("\n\n"), 8e3);
}
function loopRecommendation(review, waves, offersAccept) {
  if (offersAccept) return { option: "accept-deferred", reason: "Every unresolved finding is low severity, so the slice can be accepted with each one deferred to a tracked follow-up." };
  const latest = waves.at(-1), previous = waves.at(-2);
  const raised = (wave) => review.findings.filter((item) => item.mode === "implementation-review" && raisedIn(item) === wave.id && aboveLow(item)).length;
  const a = raised(latest), b = previous ? raised(previous) : 0;
  if (previous && a >= b) return { option: "return-to-design", reason: cut(`The latest wave ${latest.id} raised ${a} findings above low severity, and the wave before it, ${previous.id}, raised ${b}, so fixing forward is not converging.`, 500) };
  return { option: "continue-review", reason: cut(`The latest wave ${latest.id} raised ${a} findings above low severity, fewer than the ${b} that the wave before it, ${previous?.id ?? "none"}, raised, so the review is converging.`, 500) };
}
async function reviewLoopGate(input, refused, acceptedAt) {
  for (let attempt = 0; ; attempt += 1) {
    const review = (await loadReview(input.projectRoot, input.initiative, input.slice).catch(() => null))?.document ?? refused;
    const waves = reviewWaves(review, acceptedAt), start = waves.at(-1)?.startedAt ?? acceptedAt;
    const current = await readCoordinationState({ projectRoot: input.projectRoot, initiative: input.initiative });
    const existing = (current.state?.pending ?? []).find((gate) => gate.kind === "decision" && gate.slice === input.slice && (gate.askedAt ?? "") >= start && (gate.options ?? []).some((option) => option.id === "continue-review") && (!gate.answer || gateChose(gate, "continue-review")) && !review.waves.some((wave) => wave.afterGate === gate.id));
    if (existing) return { gate: existing.id, waves: waves.length };
    const offersAccept = unresolvedFindings(review).every((item) => item.severity === "low");
    const ids = ["continue-review", "return-to-design", ...offersAccept ? ["accept-deferred"] : []];
    try {
      const result = await updateCoordinationState({ projectRoot: input.projectRoot, initiative: input.initiative, expectedRevision: current.revision, changes: { gateOperations: [{
        op: "ask",
        kind: "decision",
        slice: input.slice,
        question: `How should the review of slice ${input.slice} continue after ${waves.length} review waves?`,
        context: loopSummary(input.slice, review, waves),
        artifacts: [],
        options: ids.map((id) => ({ id, ...LOOP_OPTIONS[id] })),
        recommended: loopRecommendation(review, waves, offersAccept)
      }] } });
      return { gate: result.openedGates[0].id, waves: waves.length };
    } catch (error) {
      if (error.code !== "revision_conflict" || attempt >= 3) throw error;
    }
  }
}
class ReviewLoopLimit extends Error {
  constructor(review, acceptedAt) {
    super("review_loop_limit");
    this.review = review;
    this.acceptedAt = acceptedAt;
  }
}
async function refuseAtLoopLimit(input, limit) {
  const { gate, waves } = await reviewLoopGate(input, limit.review, limit.acceptedAt);
  throw conservationError("gate_blocked", `The slice had ${waves} review waves since its design was accepted, so Prism asked the review loop decision gate ${gate} for slice ${input.slice}. When the user chose continue-review, start the wave with afterGate ${gate}; for return-to-design, call update_review with return_to_design and the gate; for accept-deferred, call accept_wave with the gate and a follow-up for each unresolved finding.`, { problems: [{ code: "review_loop_limit", waves, gate }] });
}
async function sliceStatus(input) {
  const located = await locateRecord(input.projectRoot, { kind: "initiative", initiative: input.initiative });
  try {
    return parseStoreJson(await readFile(located.target, "utf8")).slices?.[input.slice]?.status;
  } catch {
    return void 0;
  }
}
async function assertReviewMayContinue(input, review, next, acceptedAt) {
  const fromContract = review.findings.filter((item) => item.mode === "implementation-review" && item.clause && !closedFinding(item) && (item.history[0]?.at ?? "") >= acceptedAt);
  if (fromContract.length) {
    const clauses = [...new Set(fromContract.map((item) => item.clause))].join(", ");
    throw conservationError("gate_blocked", `Findings ${fromContract.map((item) => item.id).join(", ")} name contract clauses (${clauses}), so the contract needs revision: call verify_slice with contractDefects for those clauses and return the slice to design instead of starting another wave.`, { problems: fromContract.map((item) => ({ code: "contract_defect_found", finding: item.id, clause: item.clause })) });
  }
  const status = await sliceStatus(input);
  if (status !== "in-progress") throw conservationError("gate_blocked", `The slice ${input.slice} is ${status ?? "not recorded"}, not in progress, so no implementation review wave starts until design revises its contract and the slice is started again.`, { problems: [{ code: "slice_not_in_progress", status: status ?? null }] });
  const waves = reviewWaves(review, acceptedAt);
  if (waves.length < FREE_REVIEW_WAVES) return;
  if (!next.afterGate || review.waves.some((item) => item.afterGate === next.afterGate)) throw new ReviewLoopLimit(structuredClone(review), acceptedAt);
  const gate = (await sliceGates(input)).find((item) => item.id === next.afterGate);
  const stops = gate?.kind === "decision" ? ["return-to-design", "accept-deferred"].find((option) => gateChose(gate, option)) : void 0;
  if (stops) throw conservationError("gate_blocked", `The decision gate ${gate.id} chose ${stops}, so it does not allow another review wave.`);
  const asked = gate?.askedAt ?? "", lastStart = waves.at(-1)?.startedAt ?? acceptedAt;
  const answered = Boolean(gate?.answer) || typeof gate?.choice === "string";
  if (!gate || gate.kind !== "decision" || gate.slice !== input.slice || !answered || asked < lastStart) throw conservationError("gate_blocked", `afterGate must name a decision gate for slice ${input.slice} that was asked after the last review wave started and that the user answered; a gate that an agent closed without an answer, or that the person withdrew, allows no wave.`);
}
const DEFECT_LIMIT = 50;
async function returnToDesign(input, review, gateId) {
  const design = await acceptedDesign(input.projectRoot, input.initiative, input.slice);
  if (!design || design.staged) throw conservationError("validation_failed", `The slice ${input.slice} is not started with an accepted design, so it cannot return to design.`);
  const gate = await currentGate(input, review, design.acceptedAt ?? "", gateId);
  if (!gate || !gateChose(gate, "return-to-design")) throw conservationError("gate_blocked", `The gate ${gateId} is not a decision gate of slice ${input.slice}, asked since the latest review wave started, that chose return-to-design.`);
  const status = await sliceStatus(input);
  if (status !== "in-progress") throw conservationError("validation_failed", `The slice ${input.slice} is ${status ?? "not recorded"}, not in progress, so it cannot return to design.`);
  const unresolved = unresolvedFindings(review).sort(bySeverity);
  const defects = unresolved.map((item) => ({ clause: cut(item.clause ?? `Review finding ${item.id}`, 2e3), reason: cut(`${item.id} (${item.severity}): ${item.title}`, 2e3) }));
  if (!defects.length) defects.push({ clause: "Review loop decision", reason: `The user returned the slice to design at ${gateId}.` });
  if (defects.length > DEFECT_LIMIT) defects.splice(DEFECT_LIMIT - 1, Infinity, { clause: "Review findings", reason: `${unresolved.length - (DEFECT_LIMIT - 1)} more unresolved findings; read them with get_review.` });
  return { design, defects };
}
async function blockForDesign(input, planned) {
  const root = await realpath(input.projectRoot);
  const located = await locateRecord(root, { kind: "initiative", initiative: input.initiative });
  return withArtifactLock(`${located.target}#return-to-design/${input.slice}`, async () => {
    const status = await sliceStatus(input);
    if (status !== "in-progress") return { sliceStatus: status ?? "blocked", defects: planned.defects.length };
    const { reportContractDefects } = await import("../workflow/verification.mjs");
    await reportContractDefects(root, input.initiative, input.slice, planned.design, planned.defects);
    return { sliceStatus: "blocked", defects: planned.defects.length };
  });
}
const changedTreePaths = async (projectRoot, from, to) => (await import("../workflow/slice-gate.mjs")).changedPaths(projectRoot, from, to);
const CARRY_INPUTS = ["mode", "deltaRevision", "baselineId", "snapshotId", "comparisonId", "tree", "base"];
async function carryRefusal(projectRoot, review, previous, old, wave, lane) {
  if (!previous) return { code: "carry_source_missing", lane: lane.id, message: "the earlier wave is not another wave of this review" };
  if (!old) return { code: "carry_source_missing", lane: lane.id, message: `the wave ${previous.id} has no lane ${lane.id}` };
  if (old.result?.status !== "CLEAN") return { code: "carry_source_not_clean", lane: lane.id, message: `the lane ${lane.id} of wave ${previous.id} is ${old.result?.status ?? "not submitted"}, not CLEAN` };
  if (old.result.digest !== laneDigest(review, previous, old)) return { code: "carry_findings_changed", lane: lane.id, message: `the findings or assessments of lane ${lane.id} changed after wave ${previous.id} submitted it` };
  const changed = CARRY_INPUTS.find((key) => canonical(previous[key] ?? null) !== canonical(wave[key] ?? null));
  if (changed) {
    const paths = changed === "tree" ? await changedTreePaths(projectRoot, previous.tree, wave.tree) : null;
    const shown = (paths ?? []).slice(0, 20), more = (paths?.length ?? 0) - shown.length;
    return {
      code: "carry_inputs_changed",
      lane: lane.id,
      input: changed,
      ...paths ? { paths } : {},
      message: `the wave's ${changed} differs from wave ${previous.id}${paths?.length ? `, with changes in ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : ""}`
    };
  }
  if (old.reviewer !== lane.reviewer) return { code: "carry_lane_changed", lane: lane.id, field: "reviewer", message: `the lane's reviewer is ${lane.reviewer}, and wave ${previous.id} had ${old.reviewer}` };
  if (canonical(old.coverage) !== canonical(lane.coverage)) {
    const added = lane.coverage.filter((item) => !old.coverage.includes(item)), removed = old.coverage.filter((item) => !lane.coverage.includes(item));
    return {
      code: "carry_lane_changed",
      lane: lane.id,
      field: "coverage",
      added,
      removed,
      message: `the lane's coverage differs from wave ${previous.id}${added.length ? `, adding ${added.join(", ")}` : ""}${removed.length ? `, dropping ${removed.join(", ")}` : ""}${!added.length && !removed.length ? " in its order" : ""}; start_wave with lanesFrom copies an earlier wave's lanes exactly`
    };
  }
  if (review.exchangeWorkers.includes(lane.reviewer)) return { code: "carry_reviewer_exchanged", lane: lane.id, message: `the reviewer ${lane.reviewer} exchanged information with other workers, so it is no longer independent` };
  return null;
}
const FOLLOW_UP_LIMIT = 500;
async function deferFindings(input, review, wave, gateId, deferrals, actor, at) {
  const design = await acceptedDesign(input.projectRoot, input.initiative, input.slice);
  const gate = await currentGate(input, review, design?.acceptedAt ?? "", gateId);
  const unresolved = unresolvedFindings(review), named = new Map(deferrals.map((item) => [item.finding, item]));
  const position = (id) => {
    const index = review.findings.findIndex((item) => item.id === id);
    return index === -1 ? review.findings.length + deferrals.findIndex((item) => item.finding === id) : index;
  };
  const groups = { gate_invalid: [], finding_not_unresolved: [], severity_not_low: [], follow_up_missing: [] };
  const add = (code2, finding, message) => groups[code2].push({ code: code2, finding, message });
  if (!gate || !gateChose(gate, "accept-deferred")) for (const item of deferrals) add("gate_invalid", item.finding, `the gate ${gateId} is not a decision gate of slice ${input.slice}, asked since the latest review wave started, that chose accept-deferred`);
  for (const item of deferrals) {
    const finding = unresolved.find((entry) => entry.id === item.finding);
    if (!finding) add("finding_not_unresolved", item.finding, "the finding is not an unresolved implementation-review finding of this slice");
    else if (finding.severity !== "low") add("severity_not_low", item.finding, `the finding has ${finding.severity} severity, and only low findings can be deferred`);
  }
  for (const finding of unresolved) {
    const followUp = named.get(finding.id)?.followUp.trim();
    if (followUp === void 0) add("follow_up_missing", finding.id, "the unresolved finding is not deferred, so it needs a deferral with a follow-up or a fix");
    else if (!followUp || followUp.length > FOLLOW_UP_LIMIT) add("follow_up_missing", finding.id, `the follow-up must be a non-empty reference of at most ${FOLLOW_UP_LIMIT} characters`);
  }
  const problems = Object.values(groups).flatMap((group) => group.sort((a, b) => position(a.finding) - position(b.finding)));
  if (problems.length) throw conservationError("deferral_refused", `The review wave cannot be accepted with these deferrals: ${problems.map((item) => `${item.finding}: ${item.message}`).join("; ")}.`, { problems });
  for (const item of deferrals) {
    const finding = review.findings.find((entry) => entry.id === item.finding), followUp = item.followUp.trim();
    finding.status = "DEFERRED";
    finding.deferral = { gate: gateId, followUp, wave: wave.id, actor, at };
    finding.history.push({ actor, status: "DEFERRED", wave: wave.id, at, evidence: followUp });
  }
}
function refuseDeferred(finding) {
  if (finding.status === "DEFERRED") throw conservationError("gate_blocked", `The finding ${finding.id} was deferred by the decision gate ${finding.deferral?.gate} with the follow-up ${finding.deferral?.followUp}, so it cannot change status or be revised.`);
}
const deferredFindings = (review) => review.findings.filter((item) => item.status === "DEFERRED").map((item) => ({ id: item.id, severity: item.severity, title: item.title, gate: item.deferral?.gate, followUp: item.deferral?.followUp, wave: item.deferral?.wave }));
function deferredLane(review, wave, lane) {
  const open = review.findings.filter((item) => item.mode === wave.mode && item.lane === lane.id && item.status !== "VERIFIED");
  return open.length > 0 && open.every((item) => item.status === "DEFERRED");
}
function asReviewed(finding) {
  if (finding.status !== "DEFERRED") return finding;
  const { deferral: _, ...rest } = finding, history = finding.history.filter((entry) => entry.status !== "DEFERRED");
  return { ...rest, status: history.at(-1)?.status ?? "OPEN", history };
}
const raisedIn = (finding) => finding.history[0]?.wave;
const laneOf = (wave, lane) => {
  const value = wave.lanes.find((item) => item.id === lane);
  if (!value) throw conservationError("validation_failed", "The review lane is not assigned.");
  return value;
};
const requireRole = (review, actor, role) => {
  if (actor.role !== role) throw conservationError("gate_blocked", `This worker does not own the requested review change: it needs the ${role} role, and the actor has ${actor.role}.`, { problems: [{ code: "actor_role", expected: role, actual: actor.role }] });
  const expected = role === "coordinator" ? review.coordinator : role === "delivery" ? review.delivery : void 0;
  if (expected !== void 0 && actor.id !== expected) throw conservationError("gate_blocked", `This worker does not own the requested review change: this slice's review records ${expected} as its ${role}, and the actor is ${actor.id}. Pass actor id ${expected}.`, { problems: [{ code: "actor_id", role, expected, actual: actor.id }] });
};
function reviewer(review, wave, actor, lane, fresh = false) {
  requireRole(review, actor, "reviewer");
  if (laneOf(wave, lane).reviewer !== actor.id || actor.id === review.coordinator || review.deliveryWorkers.includes(actor.id) || fresh && review.exchangeWorkers.includes(actor.id)) throw conservationError("gate_blocked", "A fresh assigned reviewer must make this decision.");
}
function laneDigest(review, wave, lane) {
  return digest(canonical({
    inputs: verifiedTreeWave(wave) ? [wave.tree, wave.base ?? null] : [wave.deltaRevision, wave.baselineId, wave.snapshotId, wave.comparisonId],
    lane: { id: lane.id, reviewer: lane.reviewer, coverage: lane.coverage },
    independent: lane.reviewer !== review.coordinator && !review.deliveryWorkers.includes(lane.reviewer) && !review.exchangeWorkers.includes(lane.reviewer),
    findings: review.findings.filter((item) => item.mode === wave.mode && item.lane === lane.id).map(asReviewed),
    assessments: review.assessments.filter((item) => item.wave === wave.id && item.lane === lane.id),
    conflicts: review.conflicts.filter((item) => item.wave === wave.id && item.lanes.includes(lane.id))
  }));
}
function waveDigest(review, wave) {
  return digest(canonical(wave.lanes.map((lane) => ({ lane: lane.id, digest: laneDigest(review, wave, lane), result: lane.result }))));
}
const STATUSES = ["OPEN", "IN PROGRESS", "FIXED", "VERIFIED", "REOPENED", "DEFERRED"];
const FINDING_STATUSES = Object.freeze([...STATUSES]);
const LANE_RESULTS = Object.freeze(["CLEAN", "FINDINGS"]);
const recordSchema = obj({
  schemaVersion: { const: 1 },
  deltaPath: str,
  coordinator: str,
  delivery: str,
  deliveryWorkers: arr(str, 1e4),
  baselineId: hashField,
  waves: arr(obj({
    id: str,
    mode: { enum: ["design-audit", "implementation-review"] },
    deltaRevision: hashField,
    baselineId: hashField,
    snapshotId: hashField,
    comparisonId: hashField,
    tree: str,
    base: str,
    startedAt: str,
    afterGate: str,
    lanes: arr(obj({ ...laneSchema.properties, result: obj({ status: { enum: ["CLEAN", "FINDINGS"] }, digest: hashField, reviewer: str }) }, ["id", "reviewer", "coverage"])),
    accepted: obj({ evidenceDigest: hashField, actor: str, at: str })
  }, ["id", "mode", "lanes"]), 1e3),
  findings: arr(obj({ id: str, localId: str, lane: str, mode: { enum: ["design-audit", "implementation-review"] }, title: str, severity: { enum: ["blocker", "high", "medium", "low"] }, affectedPath: str, evidence: str, conditionToClose: str, aliases: arr(str), escalationTarget: str, probe: str, clause: str, status: { enum: STATUSES }, deferral: obj({ gate: str, followUp: str, wave: str, actor: str, at: str }), implementerEvidence: { type: "string" }, history: arr(obj({ actor: str, status: { enum: STATUSES }, wave: str, at: str, evidence: str, revised: obj({ clause: obj({ from: str, to: str }, []), conditionToClose: obj({ from: str, to: str }) }, []) }, ["actor", "status", "wave", "at", "evidence"]), 1e4) }, ["id", "localId", "lane", "mode", "title", "severity", "affectedPath", "evidence", "conditionToClose", "aliases", "escalationTarget", "status", "implementerEvidence", "history"]), 1e4),
  assessments: arr({ oneOf: assessmentSchema.oneOf.map((schema) => obj({ ...schema.properties, wave: str, author: str, acceptedBy: str }, [...schema.required, "wave", "author"])) }, 1e4),
  conflicts: arr(obj({ id: str, wave: str, lanes: arr(str), reason: str, resolved: obj({ actor: str, reason: str }) }, ["id", "wave", "lanes", "reason"]), 1e4),
  exchangeWorkers: arr(str, 1e4),
  legacy: arr(obj({ path: str, hash: hashField, content: { type: "string", maxLength: 1024 * 1024 } })),
  history: arr(obj({ actor: str, operation: str, at: str }), 1e4)
}, ["schemaVersion", "coordinator", "delivery", "deliveryWorkers", "waves", "findings", "assessments", "conflicts", "exchangeWorkers", "legacy", "history"]);
function assertDeferrals(review) {
  const errors = [];
  review.findings.forEach((finding, index) => {
    const field = `review.findings[${index}]`, deferredAt = finding.history.findIndex((entry) => entry.status === "DEFERRED"), last = finding.history.at(-1);
    if (finding.status !== "DEFERRED") {
      if (finding.deferral) errors.push(`${field}.deferral: is allowed only on a DEFERRED finding`);
      if (deferredAt !== -1) errors.push(`${field}.history: has a DEFERRED entry on a finding that is not DEFERRED`);
      return;
    }
    if (finding.mode !== "implementation-review") errors.push(`${field}.status: DEFERRED is allowed only on an implementation-review finding`);
    if (finding.severity !== "low") errors.push(`${field}.status: DEFERRED is allowed only on a low finding`);
    const followUp = finding.deferral?.followUp ?? "";
    if (!finding.deferral) errors.push(`${field}.deferral: is required on a DEFERRED finding`);
    else if (!followUp.trim() || followUp !== followUp.trim() || followUp.length > FOLLOW_UP_LIMIT) errors.push(`${field}.deferral.followUp: must be a trimmed reference of 1 to ${FOLLOW_UP_LIMIT} characters`);
    if (deferredAt !== finding.history.length - 1 || last?.wave !== finding.deferral?.wave || last?.evidence !== followUp || last?.actor !== finding.deferral?.actor || last?.at !== finding.deferral?.at) errors.push(`${field}.history: must end with the one DEFERRED entry of its deferral`);
    if (!review.waves.some((wave) => wave.id === finding.deferral?.wave && wave.mode === "implementation-review")) errors.push(`${field}.deferral.wave: must name an implementation-review wave of the review`);
  });
  if (errors.length) throw conservationError("validation_failed", `The review record holds deferrals that accept_wave did not write: ${describeErrors(errors)}`, { errors });
}
function readReviewBytes(bytes) {
  const document = parseStoreJson(Buffer.isBuffer(bytes) ? bytes.toString() : bytes);
  assertInput(recordSchema, document);
  assertDeferrals(document);
  return document;
}
const reviewContents = (review) => canonical(review) + "\n";
async function loadReview(projectRoot, initiative, slice) {
  const resolved = await locateRecord(projectRoot, { kind: "review", initiative, slice });
  try {
    const bytes = await regularBytes(resolved.target, 4 * 1024 * 1024), document = parseStoreJson(bytes.toString());
    assertInput(recordSchema, document);
    assertDeferrals(document);
    return { resolved, exists: true, revision: digest(bytes), document };
  } catch (error) {
    if (error.code === "ENOENT") return { resolved, exists: false, revision: null, document: null };
    throw error;
  }
}
function summarizeProblems(problems) {
  const groups = /* @__PURE__ */ new Map();
  for (const problem of problems) {
    const group = groups.get(problem.code) ?? { message: problem.message, ids: [], count: 0 };
    group.count += 1;
    if (problem.id && group.ids.length < 3) group.ids.push(problem.id);
    groups.set(problem.code, group);
  }
  return [...groups].map(([code2, group]) => `${code2} x${group.count}: ${group.message}${group.ids.length ? ` (for example ${group.ids.join(", ")})` : ""}`).join("; ");
}
function waveProblems(review, wave, requireLaneResults) {
  const problems = [];
  if (!verifiedTreeWave(wave) && !wave.accepted) problems.push({ code: "change_map_wave", message: `The wave ${wave.id} reviews a change map, which Prism no longer supports. Start an implementation-review wave of the verified result.`, id: wave.id });
  return reviewerProblems(review, wave, requireLaneResults, problems);
}
function reviewerProblems(review, wave, requireLaneResults, problems) {
  const add = (code2, message, id) => problems.push({ code: code2, message, ...id ? { id } : {} });
  for (const finding of review.findings.filter((item) => item.mode === wave.mode && !closedFinding(item))) add("finding_unresolved", finding.title, finding.id);
  for (const conflict of review.conflicts.filter((item) => !item.resolved)) add("review_conflict", conflict.reason, conflict.id);
  if (requireLaneResults) {
    for (const lane of wave.lanes) if (!lane.result || !(lane.result.status === "CLEAN" || deferredLane(review, wave, lane)) || lane.result.digest !== laneDigest(review, wave, lane)) add("lane_result_stale", "Every assigned lane needs a current CLEAN result, or a current FINDINGS result whose unverified findings are all deferred.", lane.id);
  }
  for (const lane of wave.lanes) if (lane.reviewer === review.coordinator || review.deliveryWorkers.includes(lane.reviewer) || review.exchangeWorkers.includes(lane.reviewer)) add("reviewer_not_independent", "A correction participant cannot verify the correction.", lane.id);
  return problems;
}
async function checkReviewGate(input) {
  assertInput(CHECK_REVIEW_GATE_SCHEMA, input);
  const loaded = await loadReview(input.projectRoot, input.initiative, input.slice);
  if (input.expectedRevision && input.expectedRevision !== loaded.revision) throw conservationError("revision_conflict", "The review record changed.", { currentRevision: loaded.revision });
  const review = loaded.document;
  if (!review) return { ready: false, problems: [{ code: "evidence_missing", message: "The review record is missing." }] };
  const mode = input.gate === "implementation" ? "design-audit" : "implementation-review", wave = [...review.waves].reverse().find((item) => item.mode === mode);
  if (!wave?.accepted) {
    const blockers = wave ? waveProblems(review, wave, true) : [];
    const message = blockers.length ? `The required review wave ${wave.id} has no accepted result, and accepting it now would fail on: ${summarizeProblems(blockers)}.` : "The required review wave has no accepted result.";
    return { ready: false, revision: loaded.revision, problems: [{ code: "review_not_accepted", message }] };
  }
  const problems = waveProblems(review, wave, true);
  if (wave.accepted.evidenceDigest !== waveDigest(review, wave)) problems.push({ code: "review_result_stale", message: "The accepted review inputs changed." });
  return { ready: problems.length === 0, revision: loaded.revision, wave: wave.id, ...wave.tree ? { tree: wave.tree } : {}, evidenceDigest: wave.accepted.evidenceDigest, problems };
}
function markdown(review) {
  const lines = ["# Slice review", "", "This file is a generated view of review.json.", ""];
  for (const wave of review.waves) {
    lines.push(`## ${wave.mode}: ${wave.id}`, "", ...verifiedTreeWave(wave) ? [`Verified tree: ${wave.tree}`, ...wave.base ? [`Base: ${wave.base}`] : []] : [`Change map revision: ${wave.deltaRevision}`, `Source snapshot: ${wave.snapshotId}`, `Comparison: ${wave.comparisonId}`], "");
    for (const lane of wave.lanes) lines.push(`- ${lane.id}: ${lane.result?.status || "PENDING"} (${lane.reviewer})`);
    lines.push("");
  }
  for (const finding of review.findings) lines.push(`## ${finding.id}: ${finding.title}`, "", `- Status: ${finding.status}`, ...finding.deferral ? [`- Deferred: gate ${finding.deferral.gate}, follow-up ${finding.deferral.followUp}`] : [], `- Severity: ${finding.severity}`, `- Evidence: ${finding.evidence}`, `- Condition to close: ${finding.conditionToClose}`, `- Implementer evidence: ${finding.implementerEvidence || "none"}`, "");
  return lines.join("\n") + "\n";
}
async function reviewProjection(input) {
  const folder = await sliceDocumentFolder(input.projectRoot, input.initiative, input.slice);
  if (folder === null) throw conservationError("invalid_path", "The workflow config disables the plans path.");
  const file = `${folder}/review.md`;
  if (await inArtifactStore(input.projectRoot, file)) return { root: input.projectRoot, relative: file, target: null, inStore: true };
  return { ...await resolveProjectFile(input.projectRoot, file, false, "review.md"), inStore: false };
}
async function readReviewProjection(input) {
  const projection = await reviewProjection(input);
  if (projection.inStore) return readArtifactText(input.projectRoot, projection.relative);
  return (await regularBytes(projection.target, 4 * 1024 * 1024)).toString();
}
async function writeReviewProjection(input, root, contents) {
  const projection = await reviewProjection(input);
  if (!projection.inStore) await mkdir(path.dirname(projection.target), { recursive: true });
  await writeArtifactText(input.projectRoot, projection.relative, contents, { write: (target, text) => conservationStore.writeManaged(root, target, text), follow: true });
}
function compactHistory(finding) {
  let previous = finding.evidence;
  const history = finding.history.map(({ evidence, ...entry }) => {
    const same = evidence === previous;
    previous = evidence;
    return same ? entry : { ...entry, evidence };
  });
  return { ...finding, history };
}
const titleWords = (title) => new Set(title.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2));
function likelyDuplicates(review, wave, finding) {
  const words = titleWords(finding.title);
  return review.findings.filter((item) => item !== finding && !closedFinding(item) && item.affectedPath === finding.affectedPath && raisedIn(item) === wave.id).filter((item) => {
    const other = titleWords(item.title);
    const shared = [...words].filter((word) => other.has(word)).length;
    return shared / Math.max(1, Math.min(words.size, other.size)) >= 0.6;
  }).map((item) => item.id);
}
async function getReview(input) {
  assertInput(GET_REVIEW_SCHEMA, input);
  const loaded = await loadReview(input.projectRoot, input.initiative, input.slice);
  if (input.expectedRevision !== void 0 && loaded.revision !== input.expectedRevision) throw conservationError("revision_conflict", "The review record changed.", { currentRevision: loaded.revision });
  if (!loaded.document) return { exists: false, revision: null };
  const section = input.section || "findings", offset = input.offset || 0, limit = input.limit || 50;
  if (input.wave !== void 0 && (section === "legacy" || section === "history")) throw conservationError("validation_failed", "The wave filter applies to findings, waves, assessments, and conflicts.");
  const list = input.wave === void 0 ? loaded.document[section] : section === "findings" ? loaded.document.findings.filter((item) => raisedIn(item) === input.wave) : section === "waves" ? loaded.document.waves.filter((item) => item.id === input.wave) : loaded.document[section].filter((item) => item.wave === input.wave);
  let projectionStale = true;
  try {
    projectionStale = await readReviewProjection(input) !== markdown(loaded.document);
  } catch {
  }
  const entries = list.slice(offset, offset + limit), current = lastWave(loaded.document);
  const currentWave = section === "waves" && current && entries.includes(current) ? { id: current.id } : current;
  return {
    exists: true,
    revision: loaded.revision,
    schemaVersion: 1,
    ...loaded.document.deltaPath ? { deltaPath: loaded.document.deltaPath } : {},
    ...loaded.document.baselineId ? { baselineId: loaded.document.baselineId } : {},
    coordinator: loaded.document.coordinator,
    delivery: loaded.document.delivery,
    currentWave,
    section,
    entries: section === "findings" ? entries.map(compactHistory) : entries,
    totalCount: list.length,
    deferred: deferredFindings(loaded.document),
    nextOffset: offset + limit < list.length ? offset + limit : null,
    projectionStale
  };
}
async function updateReview(input) {
  assertInput(UPDATE_REVIEW_SCHEMA, input);
  await refuseShipped(input.projectRoot, input.initiative);
  await moveLegacyRecords(input.projectRoot);
  const resolved = await locateRecord(input.projectRoot, { kind: "review", initiative: input.initiative, slice: input.slice });
  await mkdir(path.dirname(resolved.target), { recursive: true });
  let planned;
  let result;
  try {
    result = await withArtifactLock(resolved.target, () => withFileLock(resolved.target, async () => {
      await refuseShipped(input.projectRoot, input.initiative);
      const loaded = await loadReview(input.projectRoot, input.initiative, input.slice);
      if (loaded.revision !== input.expectedRevision) throw conservationError("revision_conflict", "The review record changed.", { currentRevision: loaded.revision });
      if (!loaded.document && (!input.delivery || input.actor.role !== "coordinator")) throw conservationError("validation_failed", "The first update of a slice's review creates it, so it needs the coordinator as actor and the implementer's worker id as delivery.");
      const review = structuredClone(loaded.document || { schemaVersion: 1, coordinator: input.actor.id, delivery: input.delivery, deliveryWorkers: [input.delivery], waves: [], findings: [], assessments: [], conflicts: [], exchangeWorkers: [], legacy: [], history: [] });
      const designAccepted = Boolean(await acceptedDesign(input.projectRoot, input.initiative, input.slice));
      const now = () => (/* @__PURE__ */ new Date()).toISOString();
      const warnings = [];
      for (const operation of input.operations) {
        const wave2 = lastWave(review), op = operation.op;
        if (op === "start_wave") {
          requireRole(review, input.actor, "coordinator");
          const next = { ...operation };
          if (next.lanes === void 0 === (next.lanesFrom === void 0)) throw conservationError("validation_failed", "Pass either lanes or lanesFrom, the id of an earlier wave of this review whose lanes the new wave copies.");
          if (next.lanesFrom !== void 0) {
            const source = review.waves.find((item) => item.id === next.lanesFrom);
            if (!source) throw conservationError("validation_failed", `The review has no wave ${next.lanesFrom} to copy lanes from.`);
            next.lanes = source.lanes.map((lane) => ({ id: lane.id, reviewer: lane.reviewer, coverage: [...lane.coverage] }));
          }
          delete next.lanesFrom;
          if (review.waves.some((item) => item.id === next.id) || !next.lanes.length || new Set(next.lanes.map((lane) => lane.id)).size !== next.lanes.length || next.lanes.some((lane) => !lane.coverage.length || lane.reviewer === review.coordinator || review.deliveryWorkers.includes(lane.reviewer))) throw conservationError("validation_failed", "Assign distinct review lanes and independent reviewers.");
          const requiredLanes = review.waves.filter((item) => item.mode === next.mode).flatMap((item) => item.lanes.map((lane) => lane.id));
          if (requiredLanes.some((id) => !next.lanes.some((lane) => lane.id === id))) throw conservationError("gate_blocked", "A correction wave must retain every required lane from earlier waves in this review mode.");
          const design = await acceptedDesign(input.projectRoot, input.initiative, input.slice);
          if (next.mode === "implementation-review" && design?.acceptedAt) await assertReviewMayContinue(input, review, next, design.acceptedAt);
          const started = { startedAt: now(), ...next.afterGate ? { afterGate: next.afterGate } : {} };
          if (!designAccepted) throw conservationError("validation_failed", "A review wave reviews the verified result of a slice with an accepted design; accept the slice's design first.");
          const verified = await latestVerification(input.projectRoot, input.initiative, input.slice);
          if (!verified?.passed) throw conservationError("gate_blocked", "Run verify_slice until it passes before starting the review, so the review reads a verified result.");
          review.waves.push({ id: next.id, mode: next.mode, tree: verified.tree, ...next.base ? { base: next.base } : {}, ...started, lanes: next.lanes });
        } else if (op === "assign_delivery") {
          requireRole(review, input.actor, "coordinator");
          if (review.waves.some((item) => item.lanes.some((lane) => lane.reviewer === operation.worker))) throw conservationError("gate_blocked", "A reviewer cannot become delivery for its own review.");
          review.delivery = operation.worker;
          review.deliveryWorkers = [.../* @__PURE__ */ new Set([...review.deliveryWorkers, review.delivery])];
        } else if (op === "import_legacy") {
          requireRole(review, input.actor, "coordinator");
          const legacy = await resolveProjectFile(input.projectRoot, operation.path, false, "findings.md");
          const bytes = await regularBytes(legacy.target, 1024 * 1024);
          if (!review.legacy.some((item) => item.hash === digest(bytes))) review.legacy.push({ path: operation.path, hash: digest(bytes), content: bytes.toString() });
        } else if (op === "regenerate_markdown") {
          requireRole(review, input.actor, "coordinator");
        } else if (op === "return_to_design") {
          requireRole(review, input.actor, "coordinator");
          if (input.operations.length !== 1) throw conservationError("validation_failed", "return_to_design blocks the slice, so it is the only operation of its update.");
          planned = await returnToDesign(input, review, operation.gate);
        } else {
          if (!wave2) throw conservationError("validation_failed", "Start a review wave before recording review evidence.");
          if (op === "open_finding") {
            const fields = operation;
            reviewer(review, wave2, input.actor, fields.lane);
            const id = `${wave2.mode}/${fields.lane}/${fields.localId}`;
            if (review.findings.some((item) => item.id === id)) throw conservationError("validation_failed", "The finding ID already exists.");
            review.findings.push({
              id,
              localId: fields.localId,
              lane: fields.lane,
              mode: wave2.mode,
              title: fields.title,
              severity: fields.severity,
              affectedPath: fields.affectedPath,
              evidence: fields.evidence,
              conditionToClose: fields.conditionToClose,
              aliases: fields.aliases || [],
              escalationTarget: fields.escalationTarget || "NONE",
              ...fields.probe ? { probe: fields.probe } : {},
              ...fields.clause ? { clause: fields.clause } : {},
              status: "OPEN",
              implementerEvidence: "",
              history: [{ actor: input.actor.id, status: "OPEN", wave: wave2.id, at: now(), evidence: fields.evidence }]
            });
            const duplicates = likelyDuplicates(review, wave2, review.findings.at(-1));
            if (duplicates.length) warnings.push({ code: "likely_duplicate", finding: id, duplicates, message: `${id} looks like ${duplicates.join(", ")}: same affected path and a similar title in wave ${wave2.id}. Read those findings and keep one.` });
          } else if (op === "revise_finding") {
            const finding = review.findings.find((item) => item.id === operation.id);
            if (!finding) throw conservationError("validation_failed", "The finding does not exist.");
            refuseDeferred(finding);
            if (finding.status === "VERIFIED") throw conservationError("gate_blocked", "A verified finding is closed; reopen it before revising it.");
            const changesClause = operation.clause !== void 0 || operation.clearClause === true;
            if (operation.clause !== void 0 && operation.clearClause === true) throw conservationError("validation_failed", "Pass clause to change the clause or clearClause to remove it, not both.");
            if (!changesClause && operation.conditionToClose === void 0) throw conservationError("validation_failed", "Pass clause, clearClause, or conditionToClose to revise.");
            if (changesClause || input.actor.role !== "reviewer") requireRole(review, input.actor, "coordinator");
            else if (finding.mode !== wave2.mode) throw conservationError("validation_failed", "The finding does not belong to the current review mode.");
            else reviewer(review, wave2, input.actor, finding.lane);
            const revised = {};
            if (changesClause) {
              const to = operation.clearClause === true ? void 0 : operation.clause;
              if (to !== finding.clause) revised.clause = { ...finding.clause ? { from: finding.clause } : {}, ...to ? { to } : {} };
              if (to) finding.clause = to;
              else delete finding.clause;
            }
            if (operation.conditionToClose !== void 0 && operation.conditionToClose !== finding.conditionToClose) {
              revised.conditionToClose = { from: finding.conditionToClose, to: operation.conditionToClose };
              finding.conditionToClose = operation.conditionToClose;
            }
            if (!Object.keys(revised).length) throw conservationError("validation_failed", "The revision changes nothing.");
            finding.history.push({ actor: input.actor.id, status: finding.status, wave: wave2.id, at: now(), evidence: operation.reason, revised });
          } else if (op === "set_finding_status") {
            const finding = review.findings.find((item) => item.id === operation.id), status = operation.status;
            if (!finding || finding.mode !== wave2.mode) throw conservationError("validation_failed", "The finding does not belong to the current review mode.");
            refuseDeferred(finding);
            if (["IN PROGRESS", "FIXED"].includes(status)) {
              requireRole(review, input.actor, "delivery");
              if (finding.status === "VERIFIED") throw conservationError("gate_blocked", "A reviewer must reopen a verified finding.");
              finding.implementerEvidence = operation.evidence;
            } else {
              reviewer(review, wave2, input.actor, finding.lane, true);
              if (status === "VERIFIED" && finding.status !== "FIXED") throw conservationError("gate_blocked", "Only a corrected FIXED finding can be verified.");
            }
            finding.status = status;
            finding.history.push({ actor: input.actor.id, status, wave: wave2.id, at: now(), evidence: operation.evidence });
          } else if (op === "record_exchange") {
            requireRole(review, input.actor, "coordinator");
            if (!wave2.lanes.some((lane) => lane.reviewer === operation.reviewer)) throw conservationError("validation_failed", "The exchange worker is not a current reviewer.");
            review.exchangeWorkers = [.../* @__PURE__ */ new Set([...review.exchangeWorkers, operation.reviewer])];
          } else if (op === "open_conflict") {
            const lanes = operation.lanes;
            if (input.actor.role === "coordinator") requireRole(review, input.actor, "coordinator");
            else {
              requireRole(review, input.actor, "reviewer");
              if (!lanes.some((lane) => laneOf(wave2, lane).reviewer === input.actor.id)) throw conservationError("gate_blocked", "Only an assigned reviewer can open this conflict.");
            }
            if (!lanes.length || review.conflicts.some((item) => item.id === operation.id)) throw conservationError("validation_failed", "A conflict requires assigned lanes and an unused ID.");
            lanes.forEach((lane) => laneOf(wave2, lane));
            review.conflicts.push({ id: operation.id, wave: wave2.id, lanes, reason: operation.reason });
          } else if (op === "resolve_conflict") {
            requireRole(review, input.actor, "coordinator");
            const conflict = review.conflicts.find((item) => item.id === operation.id);
            if (!conflict) throw conservationError("validation_failed", "The conflict does not exist.");
            conflict.resolved = { actor: input.actor.id, reason: operation.reason };
          } else if (op === "submit_lane") {
            const lane = laneOf(wave2, operation.lane);
            reviewer(review, wave2, input.actor, lane.id, operation.status === "CLEAN");
            if (operation.status === "CLEAN" && review.findings.some((item) => item.mode === wave2.mode && item.lane === lane.id && !closedFinding(item))) throw conservationError("gate_blocked", "Unresolved findings prevent a CLEAN lane result.");
            if (!verifiedTreeWave(wave2)) throw conservationError("validation_failed", `The wave ${wave2.id} reviews a change map, which Prism no longer supports. Start an implementation-review wave of the verified result.`);
            lane.result = { status: operation.status, reviewer: input.actor.id, digest: laneDigest(review, wave2, lane) };
          } else if (op === "carry_lane") {
            requireRole(review, input.actor, "coordinator");
            const previous = review.waves.find((item) => item.id === operation.fromWave && item.id !== wave2.id), lane = laneOf(wave2, operation.lane);
            const old = previous?.lanes.find((item) => item.id === lane.id);
            const refused = await carryRefusal(input.projectRoot, review, previous, old, wave2, lane);
            if (refused || !previous) throw conservationError("gate_blocked", `A lane can carry forward only with unchanged inputs, coverage, findings and an independent reviewer: ${refused?.message}`, { problems: [refused] });
            lane.result = { status: "CLEAN", reviewer: lane.reviewer, digest: laneDigest(review, wave2, lane) };
          } else if (op === "accept_wave") {
            requireRole(review, input.actor, "coordinator");
            const gate = operation.gate, deferrals = operation.deferrals;
            if (gate === void 0 !== (deferrals === void 0)) throw conservationError("validation_failed", "Pass gate and deferrals together: the decision gate whose answer chose accept-deferred, and a follow-up for each unresolved finding.");
            if (deferrals) {
              if (new Set(deferrals.map((item) => item.finding)).size !== deferrals.length) throw conservationError("validation_failed", "Name each deferred finding once.");
              if (wave2.mode !== "implementation-review") throw conservationError("validation_failed", "Only an implementation review wave accepts deferred findings.");
              await deferFindings(input, review, wave2, gate, deferrals, input.actor.id, now());
            }
            const problems = waveProblems(review, wave2, true);
            if (problems.length) throw conservationError("gate_blocked", `The review wave does not satisfy its acceptance gate: ${summarizeProblems(problems)}.`, { problems });
            wave2.accepted = { evidenceDigest: waveDigest(review, wave2), actor: input.actor.id, at: now() };
          }
        }
        if (op !== "regenerate_markdown") review.history.push({ actor: input.actor.id, operation: op, at: now() });
      }
      await conservationStore.registerSlice(input.projectRoot, input.initiative, input.slice);
      assertInput(recordSchema, review);
      assertDeferrals(review);
      const contents = canonical(review) + "\n";
      if (Buffer.byteLength(contents) > 4 * 1024 * 1024) throw conservationError("resource_limit", "The review record exceeds 4 MiB.");
      const changed = canonical(review) !== canonical(loaded.document);
      if (changed) await writeRecord(input.projectRoot, { kind: "review", initiative: input.initiative, slice: input.slice }, contents);
      let projectionStale = false;
      try {
        await writeReviewProjection(input, resolved.root, markdown(review));
      } catch {
        projectionStale = true;
      }
      const wave = lastWave(review);
      return {
        exists: true,
        revision: changed ? digest(contents) : loaded.revision,
        previousRevision: loaded.revision,
        projectionStale,
        currentWave: wave?.id,
        accepted: Boolean(wave?.accepted && wave.accepted.evidenceDigest === waveDigest(review, wave)),
        ...warnings.length ? { warnings } : {}
      };
    }, void 0, { renew: true }));
  } catch (error) {
    if (error instanceof ReviewLoopLimit) return refuseAtLoopLimit(input, error);
    throw error;
  }
  return planned ? { ...result, returnedToDesign: await blockForDesign(input, planned) } : result;
}
export {
  CHECK_REVIEW_GATE_SCHEMA,
  FINDING_STATUSES,
  GET_REVIEW_SCHEMA,
  LANE_RESULTS,
  UPDATE_REVIEW_SCHEMA,
  checkReviewGate,
  currentGate,
  deferredFindings,
  gateChose,
  getReview,
  loadReview,
  readReviewBytes,
  reviewContents,
  reviewWaves,
  summarizeProblems,
  unresolvedFindings,
  updateReview
};
