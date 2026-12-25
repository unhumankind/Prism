import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";

// Tests for the redesigned Attention Open inbox, switchable groupings, in-place pickup spinner,
// sidebar Answered & closed / Activity log views, and team addressing metadata + gate.address action.

const makeDom = () => {
  const head = { html: "", querySelector: () => null, insertAdjacentHTML(_, html) { this.html += html; }, append: () => {} };
  const container = {
    innerHTML: "",
    isConnected: true,
    addEventListener: () => {},
    querySelectorAll: () => [],
    querySelector: () => null,
    parentElement: { querySelector: () => head }
  };
  return { container, head };
};

async function withMockDocument(t) {
  const previous = globalThis.document;
  globalThis.document = {
    addEventListener: () => {},
    createElement: () => ({ innerHTML: "", firstElementChild: { setAttribute: () => {}, addEventListener: () => {}, querySelectorAll: () => [], remove: () => {} } })
  };
  t.after(() => { globalThis.document = previous; });
}

test("parseAddressedTo accepts anyone, names, emails, Name <email>, objects, and null, and rejects invalid input", async () => {
  const { parseAddressedTo } = await import("../../dist/server/workflow/gate-askers.mjs");
  assert.equal(parseAddressedTo(null), null);
  assert.equal(parseAddressedTo(undefined), null);
  assert.deepEqual(parseAddressedTo("anyone"), { kind: "anyone" });
  assert.deepEqual(parseAddressedTo("  Anyone  "), { kind: "anyone" });
  assert.deepEqual(parseAddressedTo("Alex Rivera"), { kind: "person", name: "Alex Rivera", email: null });
  assert.deepEqual(parseAddressedTo("Alex Rivera <alex@example.com>"), { kind: "person", name: "Alex Rivera", email: "alex@example.com" });
  assert.deepEqual(parseAddressedTo("alex@example.com"), { kind: "person", name: "alex@example.com", email: "alex@example.com" });
  assert.deepEqual(parseAddressedTo({ kind: "anyone" }), { kind: "anyone" });
  assert.deepEqual(parseAddressedTo({ kind: "person", name: "Maria", email: "maria@example.com" }), { kind: "person", name: "Maria", email: "maria@example.com" });
  assert.throws(() => parseAddressedTo("   "));
  assert.throws(() => parseAddressedTo("Alex\nBad"));
  assert.throws(() => parseAddressedTo("a".repeat(201)));
  assert.throws(() => parseAddressedTo({ kind: "person", name: "" }));
});

test("groupAttentionItems supports actionability, work, kind, person, and none", async () => {
  const { groupAttentionItems } = await import("../../dist/server/review/public/views/attention.js");
  const entries = [
    {
      key: "permission:p1", source: "permission", at: "2026-12-22T10:00:00Z",
      item: { id: "p1", initiative: { id: "alpha", title: "Alpha" }, addressed: { audience: "me", label: "You", key: "me" } }
    },
    {
      key: "gate:g1", source: "gate", at: "2026-12-22T12:00:00Z",
      item: { type: "gate", id: "g1", kind: "approval", initiative: null, addressed: { audience: "anyone", label: "Anyone", key: "anyone" } }
    },
    {
      key: "gate:g2", source: "gate", at: "2026-12-22T11:00:00Z",
      item: { type: "gate", id: "g2", kind: "decision", initiative: { id: "beta", title: "Beta" }, addressed: { audience: "other", label: "Alex", key: "alex" } }
    },
    {
      key: "watch:0", source: "watch", at: "2026-12-22T09:00:00Z",
      item: { type: "blocked", initiative: { id: "alpha", title: "Alpha" } }
    },
    {
      key: "watch:1", source: "watch", at: null,
      item: { type: "ready-to-ship", initiative: { id: "beta", title: "Beta" } }
    }
  ];

  // actionability (default)
  const byAction = groupAttentionItems(entries, "actionability");
  assert.deepEqual(byAction.map((g) => g.label), ["Needs your answer", "Problems & blockers", "Ready & FYI"]);
  assert.deepEqual(byAction[0].entries.map((e) => e.key), ["permission:p1", "gate:g1", "gate:g2"]);
  assert.deepEqual(byAction[1].entries.map((e) => e.key), ["watch:0"]);
  assert.deepEqual(byAction[2].entries.map((e) => e.key), ["watch:1"]);

  // work (initiatives with needs first, Workspace last)
  const byWork = groupAttentionItems(entries, "work");
  assert.deepEqual(byWork.map((g) => g.label), ["Alpha", "Beta", "Workspace"]);

  // kind
  const byKind = groupAttentionItems(entries, "kind");
  assert.deepEqual(byKind.map((g) => g.label), ["Permissions", "Approvals", "Decisions & reviews", "Blockers & failures", "Problems & formats"]);

  // person (For you -> Anyone -> For Alex)
  const byPerson = groupAttentionItems(entries, "person");
  assert.deepEqual(byPerson.map((g) => g.label), ["For you", "Anyone", "For Alex"]);

  // none (flat newest first, untimed last)
  const flat = groupAttentionItems(entries, "none");
  assert.equal(flat.length, 1);
  assert.equal(flat[0].flat, true);
  assert.deepEqual(flat[0].entries.map((e) => e.key), ["gate:g1", "gate:g2", "permission:p1", "watch:0", "watch:1"]);
});

test("Open inbox keeps untaken answered gates in place with a spinner, removes taken ones, and excludes Watch/Claims/History clutter", async (t) => {
  await withMockDocument(t);
  const { render } = await import("../../dist/server/review/public/views/attention.js");
  const { container, head } = makeDom();

  const data = {
    viewer: { name: "Sam", email: "sam@example.com" },
    people: [{ key: "sam@example.com", name: "Sam", email: "sam@example.com", isMe: true }],
    permissions: [],
    needsYou: [
      {
        type: "gate", id: "g-open", kind: "decision", question: "Open decision?",
        askedAt: "2026-12-22T12:00:00Z", options: [{ id: "yes", label: "Yes" }],
        initiative: { id: "alpha", title: "Alpha" }, slice: null, artifacts: [],
        addressed: { kind: "person", name: "Sam", email: "sam@example.com", label: "Sam", audience: "me", explicit: false, key: "sam@example.com" },
        forMe: true
      }
    ],
    answered: [
      {
        type: "gate", id: "g-waiting", kind: "decision", question: "Waiting for pickup?",
        askedAt: "2026-12-22T11:00:00Z", options: [{ id: "ok", label: "OK" }],
        answer: { choice: "ok", note: null, answeredAt: "2026-12-22T11:30:00Z" },
        initiative: { id: "alpha", title: "Alpha" }, slice: null, artifacts: [], taken: null,
        addressed: { kind: "person", name: "Sam", email: "sam@example.com", label: "Sam", audience: "me", explicit: false, key: "sam@example.com" },
        forMe: true
      },
      {
        type: "gate", id: "g-taken", kind: "decision", question: "Already taken?",
        askedAt: "2026-12-22T10:00:00Z", options: [{ id: "ok", label: "OK" }],
        answer: { choice: "ok", note: null, answeredAt: "2026-12-22T10:30:00Z" },
        initiative: { id: "alpha", title: "Alpha" }, slice: null, artifacts: [],
        taken: { known: true, harness: "Claude Code", machine: "studio", at: "2026-12-22T10:35:00Z", via: "wait" },
        forMe: true
      }
    ],
    notTaken: [{ type: "gate", id: "g-old", kind: "decision", question: "Old untaken?", answer: { choice: "ok", answeredAt: "2026-12-01T00:00:00Z" } }],
    earlier: [{ type: "closed-gate", id: "g-closed", kind: "decision", question: "Closed earlier?", closedAt: "2026-12-10T00:00:00Z" }],
    shippedGates: [{ type: "gate", id: "g-shipped", kind: "decision", question: "Left on shipped?", askedAt: "2026-12-01T00:00:00Z", unavailable: "Shipped." }],
    watch: [
      { type: "blocked", initiative: { id: "alpha", title: "Alpha" }, slice: { slug: "s1", title: "S1" } },
      { type: "active", initiative: { id: "alpha", title: "Alpha" }, slice: { slug: "s2", title: "S2" }, activity: "implementation", workers: ["w1"] }
    ],
    claims: [{ label: "Sam on studio", sliceTitle: "S2", activity: "implementation", initiative: { id: "alpha", title: "Alpha" }, slug: "s2", expiresAt: "2026-12-23T00:00:00Z" }],
    recentChanges: [{ id: "c1", action: "gate.answer", target: "gate:alpha/g-taken", at: "2026-12-22T10:30:00Z", by: { name: "Sam" } }]
  };

  render(container, { ref: "attention", data }, { state: {}, hasArtifact: () => true, renderMarkdown: null });
  const html = container.innerHTML;
  const list = html.slice(html.indexOf('<div class="attention-list"'), html.indexOf('<div class="attention-detail">'));

  // Keeps open + untaken answered (in place with spinner) + blocked
  assert.match(list, /value="gate:g-open"/);
  assert.match(list, /value="gate:g-waiting"/);
  assert.match(list, /prism-spinner/);
  assert.match(list, /Needs your answer/);
  assert.match(list, /Problems &amp; blockers/);
  assert.match(list, /data-attention-group/);
  // Solo workspace hides audience switch
  assert.doesNotMatch(list, /data-attention-audience/);

  // Removes taken, active, claims, notTaken, earlier, shippedGates, recentChanges, Watch, History
  assert.doesNotMatch(list, /Already taken\?/);
  assert.doesNotMatch(list, /Old untaken\?/);
  assert.doesNotMatch(list, /Closed earlier\?/);
  assert.doesNotMatch(list, /Left on shipped\?/);
  assert.doesNotMatch(list, /is implementing/);
  assert.doesNotMatch(list, /Sam on studio/);
  assert.doesNotMatch(list, /Recent changes/);
  assert.doesNotMatch(list, /attention-group-watch/);
  assert.doesNotMatch(list, /attention-group-history/);
  assert.doesNotMatch(list, /attention-group-answered/);
  assert.doesNotMatch(list, /attention-group-not-taken/);

  assert.match(head.html, /label="question waits on you" value="1"/);
  assert.match(head.html, /label="problem &amp; blocker" value="1"/);
  assert.match(head.html, /label="ready &amp; FYI" value="0"/);
});

test("Answered & closed renders split-pane groups and Activity log renders Recent changes", async (t) => {
  await withMockDocument(t);
  const { render } = await import("../../dist/server/review/public/views/attention.js");

  const answeredDom = makeDom();
  render(answeredDom.container, {
    ref: "attention:answered",
    data: {
      answered: [
        { id: "g-taken", kind: "decision", question: "Taken Q?", answer: { choice: "ok", answeredAt: "2026-12-22T10:00:00Z" }, taken: { known: true, harness: "Claude Code", machine: "studio", at: "2026-12-22T10:05:00Z" }, at: "2026-12-22T10:00:00Z" },
        { id: "g-closed-wk", kind: "decision", question: "Closed this week?", reason: "Obsolete.", closedAt: "2026-12-21T10:00:00Z", at: "2026-12-21T10:00:00Z" }
      ],
      taken: [
        { type: "gate", id: "g-taken", kind: "decision", question: "Taken Q?", options: [{ id: "ok", label: "OK" }], answer: { choice: "ok", answeredAt: "2026-12-22T10:00:00Z" }, taken: { known: true, harness: "Claude Code", machine: "studio", at: "2026-12-22T10:05:00Z", via: "wait" }, initiative: { id: "a", title: "A" } }
      ],
      notTaken: [
        { type: "gate", id: "g-stale", kind: "decision", question: "Stale Q?", options: [{ id: "ok", label: "OK" }], answer: { choice: "ok", answeredAt: "2026-12-01T10:00:00Z" }, initiative: { id: "a", title: "A" } }
      ],
      earlier: [
        { type: "closed-gate", id: "g-old-closed", kind: "decision", question: "Old closed?", reason: "Done.", closedAt: "2026-12-01T00:00:00Z", initiative: { id: "a", title: "A" } }
      ],
      shippedGates: [
        { type: "gate", id: "g-ship", kind: "decision", question: "Shipped Q?", askedAt: "2026-12-01T00:00:00Z", unavailable: "Shipped.", initiative: { id: "a", title: "A" } }
      ]
    }
  }, { state: {}, hasArtifact: () => true, renderMarkdown: null });

  const ansHtml = answeredDom.container.innerHTML;
  assert.match(ansHtml, /Answered in the last 7 days/);
  assert.match(ansHtml, /Taken Q\?/);
  assert.match(ansHtml, /Closed this week\?/);
  assert.match(ansHtml, /Not taken/);
  assert.match(ansHtml, /Stale Q\?/);
  assert.match(ansHtml, /Earlier closed · 1/);
  assert.match(ansHtml, /Shipped · 1/);
  assert.doesNotMatch(ansHtml, /prism-spinner/);

  const activityDom = makeDom();
  render(activityDom.container, {
    ref: "attention:activity",
    data: {
      recentChanges: [{ id: "ch1", action: "gate.answer", target: "gate:a/g-taken", question: "Taken Q?", at: "2026-12-22T10:00:00Z", by: { name: "Alex" }, after: { choice: "ok" } }],
      questions: { "gate:a/g-taken": "Taken Q?" }
    }
  }, { state: {}, hasArtifact: () => true, renderMarkdown: null });
  assert.match(activityDom.container.innerHTML, /data-recent-changes/);
  assert.match(activityDom.container.innerHTML, /Alex/);
  assert.match(activityDom.container.innerHTML, /Taken Q\?/);
});

test("multi-person Open inbox shows audience filter, Mine hides teammate items, Everyone shows them with For labels", async (t) => {
  await withMockDocument(t);
  const { render } = await import("../../dist/server/review/public/views/attention.js");
  const { container } = makeDom();
  const data = {
    viewer: { name: "Sam", email: "sam@example.com" },
    people: [
      { key: "sam@example.com", name: "Sam", email: "sam@example.com", isMe: true },
      { key: "alex@example.com", name: "Alex", email: "alex@example.com", isMe: false }
    ],
    permissions: [],
    needsYou: [
      {
        type: "gate", id: "g-mine", kind: "decision", question: "My question?", askedAt: "2026-12-22T12:00:00Z",
        initiative: { id: "a", title: "A" }, options: [{ id: "y", label: "Y" }],
        addressed: { kind: "person", name: "Sam", email: "sam@example.com", label: "Sam", audience: "me", explicit: true, key: "sam@example.com" },
        forMe: true
      },
      {
        type: "gate", id: "g-alex", kind: "decision", question: "Alex question?", askedAt: "2026-12-22T11:00:00Z",
        initiative: { id: "a", title: "A" }, options: [{ id: "y", label: "Y" }],
        addressed: { kind: "person", name: "Alex", email: "alex@example.com", label: "Alex", audience: "other", explicit: true, key: "alex@example.com" },
        forMe: false
      }
    ],
    answered: [],
    watch: []
  };

  render(container, { ref: "attention", data }, { state: {}, hasArtifact: () => true, renderMarkdown: null });
  const html = container.innerHTML;
  assert.match(html, /data-attention-audience/);
  assert.match(html, /Mine \(1\)/);
  assert.match(html, /Everyone \(2\)/);
  assert.match(html, /My question\?/);
  assert.doesNotMatch(html, /Alex question\?/);
});

test("gate-askers stores startedBy and addressedTo, gate.address reassigns addressee, and loadAttention scopes gateCount", async (t) => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-team-attention-")));
  const appDir = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-team-app-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  t.after(() => rm(appDir, { recursive: true, force: true }));
  const prevApp = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = appDir;
  t.after(() => { if (prevApp === undefined) delete process.env.PRISM_REVIEW_APP_DIR; else process.env.PRISM_REVIEW_APP_DIR = prevApp; });

  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Sam"], { cwd: root });
  execFileSync("git", ["config", "user.email", "sam@example.com"], { cwd: root });
  await mkdir(path.join(root, ".prism"), { recursive: true });
  await writeFile(path.join(root, ".prism/roadmap.json"), JSON.stringify({
    schemaVersion: 1,
    initiatives: [{ id: "alpha", title: "Alpha", intent: "Test", band: "Now", state: "in-progress" }]
  }));
  await mkdir(path.join(root, ".prism/initiatives/alpha"), { recursive: true });
  await writeFile(path.join(root, ".prism/initiatives/alpha/initiative.json"), JSON.stringify({
    schemaVersion: 1, id: "alpha", title: "Alpha", slices: {}
  }));

  const { updateCoordinationState } = await import("../../dist/server/workflow/state.mjs");
  const { readGateAsker, withGateAsker } = await import("../../dist/server/workflow/gate-askers.mjs");
  const { applyAction } = await import("../../dist/server/workflow/actions.mjs");
  const { loadAttention } = await import("../../dist/server/review/workspace-model.mjs");

  const opened = await withGateAsker(
    { harness: "Claude Code", host: "claude-code", sessionId: "sess-1", cloud: null, launch: null },
    () => updateCoordinationState({
      projectRoot: root,
      initiative: "alpha",
      expectedRevision: null,
      changes: {
        gateOperations: [
          { op: "ask", kind: "decision", question: "For Sam?", context: "Mine.", recommended: { reason: "Yes." }, artifacts: [] },
          { op: "ask", kind: "decision", question: "For Alex?", context: "Theirs.", recommended: { reason: "Yes." }, artifacts: [], addressedTo: "Alex <alex@example.com>" }
        ]
      }
    })
  );
  const [samGate, alexGate] = opened.openedGates.map((g) => g.id);

  const samAsker = await readGateAsker(root, { initiative: "alpha", gate: samGate });
  assert.deepEqual(samAsker.startedBy, { name: "Sam", email: "sam@example.com" });
  assert.equal(samAsker.addressedTo, null);

  const alexAsker = await readGateAsker(root, { initiative: "alpha", gate: alexGate });
  assert.deepEqual(alexAsker.addressedTo, { kind: "person", name: "Alex", email: "alex@example.com" });

  // loadAttention counts only Sam's gate (not Alex's)
  let attention = await loadAttention(root);
  assert.equal(attention.gateCount, 1);

  // Reassign Alex's gate to anyone via gate.address action
  const reassigned = await applyAction({
    projectRoot: root,
    target: `gate:alpha/${alexGate}`,
    action: "gate.address",
    input: { to: "anyone" },
    revision: null,
    confirmed: true
  });
  assert.deepEqual(reassigned.addressedTo, { kind: "anyone" });

  attention = await loadAttention(root);
  assert.equal(attention.gateCount, 2, "once addressed to anyone, both gates count for Sam");
});
