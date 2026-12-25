import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { serveProject, useAppDirectory } from "./fixtures/review-demo.mjs";

async function makeProject(t, { name = "Sam", email = "sam@example.com" } = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-work-inbox-")));
  await useAppDirectory(t);
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.name", name], { cwd: root });
  execFileSync("git", ["config", "user.email", email], { cwd: root });
  await mkdir(path.join(root, ".prism"), { recursive: true });
  return root;
}

async function writeJson(root, relative, value) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

function makeSlice(slug, title, { parent = null, status = "in-progress", folder = null } = {}) {
  return {
    slug,
    title,
    status,
    parent,
    outcome: `${title} outcome.`,
    dependencies: [],
    requirements: [],
    ...(folder ? { folder } : {})
  };
}

test("groupAttentionItems supports slice grouping and embeddedGroupingOptions includes Slice only when hasChildren is true", async () => {
  const { groupAttentionItems, embeddedGroupingOptions } = await import("../../dist/server/review/public/views/attention.js");

  const initOpts = embeddedGroupingOptions({ initiative: "alpha", slice: null, hasChildren: true });
  assert.ok(initOpts.some((opt) => opt.value === "slice"), "initiative with children includes Slice grouping");
  assert.equal(initOpts.some((opt) => opt.value === "work"), false, "embedded grouping omits Work");

  const parentOpts = embeddedGroupingOptions({ initiative: "alpha", slice: "root", hasChildren: true });
  assert.ok(parentOpts.some((opt) => opt.value === "slice"), "parent slice includes Slice grouping");
  assert.equal(parentOpts.some((opt) => opt.value === "work"), false, "embedded grouping omits Work");

  const leafOpts = embeddedGroupingOptions({ initiative: "alpha", slice: "leaf", hasChildren: false });
  assert.equal(leafOpts.some((opt) => opt.value === "slice"), false, "leaf slice omits Slice grouping");
  assert.equal(leafOpts.some((opt) => opt.value === "work"), false, "embedded grouping omits Work");

  const entries = [
    { key: "g1", source: "gate", at: "2026-12-22T12:00:00Z", item: { type: "gate", id: "g1", slice: null } },
    { key: "g2", source: "gate", at: "2026-12-22T11:00:00Z", item: { type: "gate", id: "g2", slice: { slug: "beta", title: "Beta slice" } } },
    { key: "w1", source: "watch", at: "2026-12-22T10:00:00Z", item: { type: "blocked", slice: { slug: "alpha", title: "Alpha slice" } } },
    { key: "g3", source: "gate", at: "2026-12-22T09:00:00Z", item: { type: "gate", id: "g3", slice: { slug: "alpha", title: "Alpha slice" } } }
  ];
  const groups = groupAttentionItems(entries, "slice");
  assert.deepEqual(groups.map((group) => group.label), ["Alpha slice", "Beta slice", "Initiative"]);
  assert.deepEqual(groups[0].entries.map((entry) => entry.key), ["w1", "g3"]);
});

test("loadWorkItemAttention scopes initiatives, leaf slices, and parent slices with descendants, excluding siblings and global items", async (t) => {
  const root = await makeProject(t);
  const { updateRoadmap, readRoadmap } = await import("../../dist/server/workflow/roadmap.mjs");
  const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
  const { requirementFile } = await import("./fixtures/workspace-artifacts.mjs");
  const reqs = ["docs/requirements/alpha.md#1"];
  await mkdir(path.join(root, "docs/requirements"), { recursive: true });
  await writeFile(path.join(root, "docs/requirements/alpha.md"), requirementFile("Alpha").replace("Status: Draft", "Status: Approved").replace("Approved: n/a", "Approved: 2026-11-08"));
  const rm0 = await updateRoadmap({
    projectRoot: root,
    expectedRevision: null,
    operations: [
      { op: "add_initiative", id: "alpha", title: "Alpha", intent: "Alpha work.", band: "Now", pillar: "Core", rationale: "Test.", requirements: reqs },
      { op: "add_initiative", id: "beta", title: "Beta", intent: "Beta work.", band: "Now", pillar: "Core", rationale: "Test.", requirements: reqs }
    ]
  });
  const splitEvidence = async (dir, settledBy, assumption) => {
    await mkdir(path.join(root, dir), { recursive: true });
    await writeFile(path.join(root, dir, "slice.md"), `# Slice\n\n## Assumptions\n- Unprobed: ${assumption}.\n`);
    return { kind: "unfrozen", settledBy, assumption };
  };
  const a0 = await updateInitiative({
    projectRoot: root, initiative: "alpha", expectedRevision: null, actor: "orchestrator",
    operations: [{ op: "create", slug: "root", title: "Root", outcome: "Root outcome.", requirements: reqs }]
  });
  const e0 = await splitEvidence("docs/plans/alpha", "sibling", "root assumption settled by sibling");
  const a1 = await updateInitiative({
    projectRoot: root, initiative: "alpha", expectedRevision: a0.revision, actor: "orchestrator",
    operations: [{
      op: "split", parent: "root", evidence: e0, children: [
        { slug: "parent", title: "Parent", outcome: "Parent outcome.", requirements: reqs },
        { slug: "sibling", title: "Sibling", outcome: "Sibling outcome.", requirements: reqs }
      ]
    }]
  });
  const e1 = await splitEvidence("docs/plans/alpha/parent", "child", "parent assumption settled by child");
  const a2 = await updateInitiative({
    projectRoot: root, initiative: "alpha", expectedRevision: a1.revision, actor: "orchestrator",
    operations: [{
      op: "split", parent: "parent", evidence: e1, children: [
        { slug: "child", title: "Child", outcome: "Child outcome.", requirements: reqs }
      ]
    }]
  });
  const e2 = await splitEvidence("docs/plans/alpha/child", "grandchild", "child assumption settled by grandchild");
  await updateInitiative({
    projectRoot: root, initiative: "alpha", expectedRevision: a2.revision, actor: "orchestrator",
    operations: [{
      op: "split", parent: "child", evidence: e2, children: [
        { slug: "grandchild", title: "Grandchild", outcome: "Grandchild outcome.", requirements: reqs }
      ]
    }]
  });
  await updateInitiative({
    projectRoot: root, initiative: "beta", expectedRevision: null, actor: "orchestrator",
    operations: [{ op: "create", slug: "beta-root", title: "Beta root", outcome: "Beta outcome.", requirements: reqs }]
  });
  // Corrupt review.json under grandchild to verify record-problem slice tagging.
  await mkdir(path.join(root, ".prism/initiatives/alpha/slices/grandchild"), { recursive: true });
  await writeFile(path.join(root, ".prism/initiatives/alpha/slices/grandchild/review.json"), "{ not valid json");

  const { updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const { withGateAsker } = await import("../../dist/server/workflow/gate-askers.mjs");
  const { loadWorkItemAttention, forgetWorkspace } = await import("../../dist/server/review/workspace-model.mjs");

  const ask = (initiative, gateOperations) => withGateAsker(
    { harness: "Claude Code", host: "claude-code", sessionId: `sess-${initiative}`, cloud: null, launch: null },
    () => updateCoordinationState({ projectRoot: root, initiative, expectedRevision: null, changes: { gateOperations } })
  );

  await ask("alpha", [
    { op: "ask", kind: "decision", question: "Alpha initiative question?", context: "Init.", recommended: { reason: "Yes." }, artifacts: [] },
    { op: "ask", kind: "decision", slice: "parent", question: "Parent question?", context: "Parent.", recommended: { reason: "Yes." }, artifacts: [] },
    { op: "ask", kind: "decision", slice: "child", question: "Child question?", context: "Child.", recommended: { reason: "Yes." }, artifacts: [] },
    { op: "ask", kind: "decision", slice: "grandchild", question: "Grandchild question?", context: "Grandchild.", recommended: { reason: "Yes." }, artifacts: [] },
    { op: "ask", kind: "decision", slice: "sibling", question: "Sibling question?", context: "Sibling.", recommended: { reason: "Yes." }, artifacts: [] },
    { op: "ask", kind: "decision", slice: "child", question: "Teammate child question?", context: "Alex.", recommended: { reason: "Yes." }, artifacts: [], addressedTo: "Alex <alex@example.com>" }
  ]);
  await ask("beta", [
    { op: "ask", kind: "decision", slice: "beta-root", question: "Beta question?", context: "Beta.", recommended: { reason: "Yes." }, artifacts: [] }
  ]);

  forgetWorkspace();

  const initView = await loadWorkItemAttention(root, { initiative: "alpha" });
  assert.equal(initView.hasChildren, true);
  const initQuestions = initView.needsYou.filter((i) => i.type === "gate").map((i) => i.question);
  assert.equal(initQuestions.length, 6);
  assert.equal(initQuestions.includes("Beta question?"), false);
  assert.equal(initView.needsYou.some((i) => i.type === "open-question"), false, "global open questions excluded");
  assert.equal(initView.watch.some((i) => i.type === "open-question" || i.type === "roadmap-problem" || i.type === "config" || i.type === "format-findings"), false, "global watch items excluded");
  assert.equal(initView.gateCount, 5, "gateCount excludes teammate-addressed gate");
  assert.ok(initView.watch.some((i) => i.type === "record-problem" && i.slice?.slug === "grandchild"), "corrupt review.json is tagged with its slice");

  const parentView = await loadWorkItemAttention(root, { initiative: "alpha", slice: "parent" });
  assert.equal(parentView.hasChildren, true);
  const parentQuestions = parentView.needsYou.map((i) => i.question).sort();
  assert.deepEqual(parentQuestions, [
    "Child question?",
    "Grandchild question?",
    "Parent question?",
    "Teammate child question?"
  ]);
  assert.equal(parentView.gateCount, 3, "parent gateCount counts forMe gates across descendants");
  assert.ok(parentView.watch.some((i) => i.type === "record-problem" && i.slice?.slug === "grandchild"));

  const siblingView = await loadWorkItemAttention(root, { initiative: "alpha", slice: "sibling" });
  assert.equal(siblingView.hasChildren, false);
  assert.deepEqual(siblingView.needsYou.map((i) => i.question), ["Sibling question?"]);
  assert.equal(siblingView.gateCount, 1);
  assert.equal(siblingView.watch.some((i) => i.type === "record-problem"), false, "sibling does not see grandchild review.json problem");

  // Validate emerging/envisioned initiative without initiative.json and HTTP /api/work-attention status codes.
  await updateRoadmap({
    projectRoot: root,
    expectedRevision: rm0.revision,
    operations: [
      { op: "add_initiative", id: "gamma", title: "Gamma", intent: "Emerging idea.", band: "Next", pillar: "Core", rationale: "Test." }
    ]
  });
  await ask("gamma", [
    { op: "ask", kind: "decision", question: "Gamma shaping question?", context: "Shaping.", recommended: { reason: "Yes." }, artifacts: [] }
  ]);
  forgetWorkspace();

  const { base } = await serveProject(t, root);
  const gammaRes = await fetch(`${base}/api/work-attention?initiative=gamma`);
  assert.equal(gammaRes.status, 200);
  const gammaBody = await gammaRes.json();
  assert.equal(gammaBody.initiative, "gamma");
  assert.deepEqual(gammaBody.needsYou.filter((i) => i.type === "gate").map((i) => i.question), ["Gamma shaping question?"]);
  assert.equal(gammaBody.gateCount, 1);

  const badInit = await fetch(`${base}/api/work-attention?initiative=INVALID!`);
  assert.equal(badInit.status, 400);
  assert.equal((await badInit.json()).code, "invalid_ref");

  const badSlice = await fetch(`${base}/api/work-attention?initiative=alpha&slice=..%2Fbad`);
  assert.equal(badSlice.status, 400);
  assert.equal((await badSlice.json()).code, "invalid_ref");

  const missingInit = await fetch(`${base}/api/work-attention?initiative=does-not-exist`);
  assert.equal(missingInit.status, 404);
  assert.equal((await missingInit.json()).code, "unknown_work_item");

  const missingSlice = await fetch(`${base}/api/work-attention?initiative=alpha&slice=no-such-slice`);
  assert.equal(missingSlice.status, 404);
  assert.equal((await missingSlice.json()).code, "unknown_work_item");
});

test("loadWorkItemAttention preserves per-initiative earlier closed gates past global 20-item cap and excludes untaken answered gates from gateCount", async (t) => {
  const root = await makeProject(t);
  const { updateRoadmap } = await import("../../dist/server/workflow/roadmap.mjs");
  const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
  const { requirementFile } = await import("./fixtures/workspace-artifacts.mjs");
  const reqs = ["docs/requirements/shared.md#1"];
  await mkdir(path.join(root, "docs/requirements"), { recursive: true });
  await writeFile(path.join(root, "docs/requirements/shared.md"), requirementFile("Shared").replace("Status: Draft", "Status: Approved").replace("Approved: n/a", "Approved: 2026-11-08"));
  await updateRoadmap({
    projectRoot: root,
    expectedRevision: null,
    operations: [
      { op: "add_initiative", id: "target", title: "Target", intent: "Target.", band: "Now", pillar: "Core", rationale: "Test.", requirements: reqs },
      { op: "add_initiative", id: "busy", title: "Busy", intent: "Busy.", band: "Now", pillar: "Core", rationale: "Test.", requirements: reqs }
    ]
  });
  await updateInitiative({
    projectRoot: root, initiative: "target", expectedRevision: null, actor: "orchestrator",
    operations: [{ op: "create", slug: "root", title: "Root", outcome: "Target.", requirements: reqs }]
  });
  await updateInitiative({
    projectRoot: root, initiative: "busy", expectedRevision: null, actor: "orchestrator",
    operations: [{ op: "create", slug: "root", title: "Root", outcome: "Busy.", requirements: reqs }]
  });

  const { updateCoordinationState, answerUserGate } = await import("../../dist/server/workflow/state.mjs");
  const { loadAttention, loadWorkItemAttention, forgetWorkspace } = await import("../../dist/server/review/workspace-model.mjs");

  const opts = [{ id: "yes", label: "Yes", consequence: "Yes happens." }];
  const targetAsked = await updateCoordinationState({
    projectRoot: root,
    initiative: "target",
    expectedRevision: null,
    changes: {
      gateOperations: [
        { op: "ask", kind: "decision", question: "Old target decision?", context: "Old.", options: opts, recommended: { option: "yes", reason: "Yes." }, artifacts: [] },
        { op: "ask", kind: "decision", question: "Already answered, untaken?", context: "Waiting.", options: opts, recommended: { option: "yes", reason: "Yes." }, artifacts: [] }
      ]
    }
  });
  const [oldTargetId, untakenId] = targetAsked.openedGates.map((g) => g.id);
  await updateCoordinationState({
    projectRoot: root,
    initiative: "target",
    expectedRevision: targetAsked.revision,
    changes: { gateOperations: [{ op: "resolve", id: oldTargetId, reason: "Resolved long ago." }] }
  });
  await answerUserGate({ projectRoot: root, initiative: "target", id: untakenId, choice: "yes", note: null });

  const busyAsked = await updateCoordinationState({
    projectRoot: root,
    initiative: "busy",
    expectedRevision: null,
    changes: {
      gateOperations: Array.from({ length: 25 }, (_, i) => ({
        op: "ask", kind: "decision", question: `Busy decision ${i + 1}?`, context: "Busy.", options: opts, recommended: { option: "yes", reason: "Yes." }, artifacts: []
      }))
    }
  });
  await updateCoordinationState({
    projectRoot: root,
    initiative: "busy",
    expectedRevision: busyAsked.revision,
    changes: {
      gateOperations: busyAsked.openedGates.map((g) => ({ op: "resolve", id: g.id, reason: "Done." }))
    }
  });

  // Backdate closed gates in both initiatives so they live in `earlier` (older than 7 days) and busy's 25 outrank target's.
  const { editJson } = await import("./fixtures/review-demo.mjs");
  await editJson(root, ".prism/initiatives/target/state.json", (state) => {
    for (const entry of state.closed) {
      entry.askedAt = "2026-10-01T10:00:00Z";
      entry.closedAt = "2026-10-02T10:00:00Z";
    }
  });
  await editJson(root, ".prism/initiatives/busy/state.json", (state) => {
    state.closed.forEach((entry, i) => {
      entry.askedAt = new Date(Date.parse("2026-11-01T00:00:00Z") + i * 3600_000).toISOString();
      entry.closedAt = new Date(Date.parse("2026-11-02T00:00:00Z") + i * 3600_000).toISOString();
    });
  });

  forgetWorkspace();

  const globalAttention = await loadAttention(root);
  assert.equal(globalAttention.earlier.some((item) => item.id === oldTargetId), false, "global earlier caps at 20 and evicts older target gate");

  const targetView = await loadWorkItemAttention(root, { initiative: "target" });
  assert.ok(targetView.earlier.some((item) => item.id === oldTargetId), "work-item earlier retains target's own closed gate");
  assert.equal(targetView.answered.some((item) => item.id === untakenId), true, "untaken answered gate stays in answered");
  assert.equal(targetView.gateCount, 0, "untaken answered gate does not count in gateCount");
});

test("loadWorkItemAttention matches approval and note-gate items by workItem and artifact.path under plansDir, including answeredThisWeek", async (t) => {
  const { answerGate, checkout, git, isolateGit, ok, requirementFile, reviewBrowser, server, workspace, writeArtifact } = await import("./fixtures/workspace-artifacts.mjs");
  const { CLAUDE_CLIENT, CLAUDE_SESSION } = await import("./fixtures/gate-askers.mjs");
  const env = await isolateGit();
  t.after(() => rm(env, { recursive: true, force: true }));

  const place = await workspace(t);
  const api = await checkout(place, "api", { paths: ["- Requirements: docs/requirements", "- Plans: docs/plans"] });
  git(api, "config", "user.name", "Ada Reviewer");
  git(api, "config", "user.email", "ada@example.com");
  const prevApp = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = place.app;
  t.after(() => { if (prevApp === undefined) delete process.env.PRISM_REVIEW_APP_DIR; else process.env.PRISM_REVIEW_APP_DIR = prevApp; });

  const { updateRoadmap } = await import("../../dist/server/workflow/roadmap.mjs");
  await updateRoadmap({
    projectRoot: api,
    expectedRevision: null,
    operations: [
      { op: "add_initiative", id: "billing", title: "Billing", intent: "Billing work.", band: "Now", pillar: "Core", rationale: "Test." },
      { op: "add_initiative", id: "other", title: "Other", intent: "Other work.", band: "Now", pillar: "Core", rationale: "Test." }
    ]
  });
  await writeJson(api, ".prism/initiatives/billing/initiative.json", {
    schemaVersion: 1,
    id: "billing",
    title: "Billing",
    slices: {
      billing: makeSlice("billing", "Billing", { status: "split" }),
      "sub-a": makeSlice("sub-a", "Sub A", { parent: "billing" }),
      "sub-b": makeSlice("sub-b", "Sub B", { parent: "billing" })
    }
  });
  await writeJson(api, ".prism/initiatives/other/initiative.json", {
    schemaVersion: 1,
    id: "other",
    title: "Other",
    slices: { other: makeSlice("other", "Other") }
  });

  const prism = await server(t, place, api, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION } });
  const review = await reviewBrowser(t, api);

  const noteFile = await writeArtifact(prism, "docs/plans/billing/sub-a/notes.md", "# Notes\n\nA billing rule.\n");
  const noteAsked = ok(await prism.call("update_notes", {
    path: "docs/plans/billing/sub-a/notes.md",
    operations: [{
      op: "ask",
      version: noteFile.version,
      line: 3,
      question: "Keep this billing rule?",
      context: "Sub A rule.",
      options: [
        { id: "yes", label: "Yes", consequence: "Rule stays." },
        { id: "no", label: "No", consequence: "Rule removed." }
      ],
      recommended: { option: "yes", reason: "Matches policy." }
    }]
  }));
  const noteGateId = noteAsked.results[0].gate;

  await writeArtifact(prism, "docs/requirements/billing-req.md", requirementFile("Billing Req"));
  const approvalAsked = ok(await prism.call("update_artifact", {
    operations: [{ op: "ask_approval", path: "docs/requirements/billing-req.md", context: "For billing sub-b.", initiative: "billing", slice: "sub-b" }]
  }));
  const approvalGateId = approvalAsked.artifacts[0].gate;

  const { loadWorkItemAttention, forgetWorkspace } = await import("../../dist/server/review/workspace-model.mjs");
  forgetWorkspace();

  const billingInit = await loadWorkItemAttention(api, { initiative: "billing" });
  assert.ok(billingInit.needsYou.some((item) => item.id === noteGateId), "initiative matches note-gate by artifact.path under plansDir");
  assert.ok(billingInit.needsYou.some((item) => item.id === approvalGateId), "initiative matches approval gate by workItem");

  const subA = await loadWorkItemAttention(api, { initiative: "billing", slice: "sub-a" });
  assert.ok(subA.needsYou.some((item) => item.id === noteGateId), "sub-a matches note-gate inside sub-a folder");
  assert.equal(subA.needsYou.some((item) => item.id === approvalGateId), false, "sub-a excludes sub-b approval gate");

  const subB = await loadWorkItemAttention(api, { initiative: "billing", slice: "sub-b" });
  assert.ok(subB.needsYou.some((item) => item.id === approvalGateId), "sub-b matches approval gate by workItem.slice");
  assert.equal(subB.needsYou.some((item) => item.id === noteGateId), false, "sub-b excludes sub-a note-gate");

  const otherInit = await loadWorkItemAttention(api, { initiative: "other" });
  assert.equal(otherInit.needsYou.length, 0, "other initiative excludes billing gates");

  // Answer the approval gate and confirm answeredThisWeek preserves workItem for filtering.
  assert.equal((await answerGate(review, { id: approvalGateId, choice: "approve" })).status, 200);
  forgetWorkspace();
  const subBAfter = await loadWorkItemAttention(api, { initiative: "billing", slice: "sub-b" });
  assert.ok(subBAfter.answered.some((item) => item.id === approvalGateId) || subBAfter.answeredThisWeek.some((item) => item.id === approvalGateId), "answered approval gate stays scoped to sub-b");
  const subAAfter = await loadWorkItemAttention(api, { initiative: "billing", slice: "sub-a" });
  assert.equal(subAAfter.answeredThisWeek.some((item) => item.id === approvalGateId), false, "answered approval gate does not leak to sub-a");
});
