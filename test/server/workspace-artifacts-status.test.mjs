import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { link, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { deliverGateAnswers } from "../../dist/hooks/deliver-gate-answers.mjs";
import { pause } from "./fixtures/wait.mjs";
import { adrFile, browserRequest, checkout, commitFiles, git, isolateGit, notes, ok, READ_ONLY, refused, requirementFile, reviewBrowser, server, text, today, version, workspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { answer, apply, approvalActions, BACKGROUND_HOST, copyLocation, FILE, MiB, pendingApprovals, project, recentChanges, storeFiles } from "./fixtures/workspace-artifacts-status.mjs";
import { viewerEvents } from "./fixtures/viewer-events.mjs";

// Contract clauses 30-38 of the workspace-artifacts design: requirement and ADR status changes only at gates answered in the browser.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));


test("clauses 30, 31, and 32: a written status that no gate recorded is reported, the recorded one counts, and the browser shows it", async (context) => {
  const { place, api, prism } = await project(context);
  const written = ok(await prism.call("update_artifact", { operations: [{ op: "write", path: FILE, content: requirementFile("Billing", "Approved", "2026-11-07"), expectedVersion: null }] }));
  assert.equal(written.artifacts[0].statusMismatch.written, "Approved", "the write reports the mismatch and is not refused");
  assert.equal(written.artifacts[0].statusMismatch.recorded, "Draft");
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  assert.equal(read.status, "Draft", "a new requirement's recorded status is Draft");
  assert.equal(read.statusMismatch.written, "Approved");
  assert.equal(read.statusMismatch.recorded, "Draft");
  assert.match(read.statusMismatch.message, /approval/i, "the message names the approval gate");

  await writeArtifact(prism, "docs/ADRs/billing/ledger.md", adrFile("Ledger", "Accepted"));
  const adrRead = ok(await prism.call("get_artifact", { path: "docs/ADRs/billing/ledger.md" }));
  assert.equal(adrRead.status, "Proposed", "a new ADR's recorded status is Proposed");
  assert.match(adrRead.statusMismatch.message, /ship/i, "an ADR becomes Accepted when its initiative ships");

  await writeArtifact(prism, "docs/requirements/draft.md", requirementFile("Draft one"));
  const draft = ok(await prism.call("get_artifact", { path: "docs/requirements/draft.md" }));
  assert.equal(draft.status, "Draft");
  assert.equal(draft.statusMismatch, undefined, "a matching status reports nothing");
  // A Status line below the first level-two heading is not the file's status.
  // Such a file breaks the requirement format, which every write through Prism is checked against, so it arrives as another machine's sync would bring it.
  await mkdir(path.join(place.store, "artifacts", "requirements"), { recursive: true });
  await writeFile(path.join(place.store, "artifacts", "requirements", "late.md"), "# Late\n\n## Section\n\nStatus: Approved\n");
  assert.equal(ok(await prism.call("get_artifact", { path: "docs/requirements/late.md" })).statusMismatch.written, null);

  const listed = ok(await prism.call("get_artifact", { path: "docs/requirements" })).artifacts;
  assert.equal(listed.find((entry) => entry.path === FILE).status, "Draft");
  await writeArtifact(prism, "docs/plans/reports/slice.md", "# Reports\n\nStatus: Approved\n");
  assert.equal(ok(await prism.call("get_artifact", { path: "docs/plans/reports/slice.md" })).status, undefined, "a plan has no status");

  const review = await reviewBrowser(context, api);
  const library = await browserRequest(review, "/api/entity?ref=requirements");
  assert.equal(library.body.data.entries.find((entry) => entry.path === FILE).status, "Draft", "the browser shows the recorded status");
});

test("clauses 33, 34, and 35: approving a requirement at its gate rewrites its status lines and records who approved it", async (context) => {
  const { place, api, prism } = await project(context);
  const created = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, question: "Approve the billing requirements?", context: "They define how invoices are totalled." }] }));
  const gate = asked.artifacts[0].gate;
  assert.equal(typeof gate, "string");
  const review = await reviewBrowser(context, api);
  const [listed] = await pendingApprovals(review);
  assert.equal(listed.id, gate);
  assert.equal(listed.artifact.path, FILE);
  assert.equal(listed.artifact.scope.label, "workspace");
  assert.deepEqual([listed.status, listed.recorded], ["Approved", "Draft"], "the item holds the status that approving writes and the recorded one");

  const answered = await answer(review, { artifact: FILE, scope: "workspace", id: gate, choice: "approve", note: null });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const approvedText = requirementFile("Billing", "Approved", today());
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  assert.equal(read.content, approvedText, "the Status and Approved lines are rewritten");
  assert.equal(read.status, "Approved");
  assert.equal(read.statusMismatch, undefined);
  assert.equal(read.approval.gate, gate);
  assert.deepEqual(read.approval.by, { name: "Ada Reviewer", host: os.hostname() });
  assert.ok(Date.parse(read.approval.at) > Date.now() - 600000);
  assert.equal(read.acceptedVersion, version(approvedText));
  assert.equal(read.changedSinceAccepted, false);
  assert.notEqual(read.version, created.version);
  assert.deepEqual(await pendingApprovals(review), []);

  // A file without an Approved line breaks the requirement format, and so would the file that approving it leaves, so the approval is refused and the file keeps its text.
  // It arrives as another machine's sync would bring it, since every write through Prism is checked against the format.
  const shortText = "# Short\n\nStatus: Draft\n\n## 1. One\n";
  await writeFile(path.join(place.store, "artifacts", "requirements", "short.md"), shortText);
  const short = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/requirements/short.md", context: "A short file." }] }));
  const shortAnswer = await answer(review, { artifact: "docs/requirements/short.md", scope: "workspace", id: short.artifacts[0].gate, choice: "approve", note: null });
  assert.equal(shortAnswer.body?.code, "artifact_nonconforming", JSON.stringify(shortAnswer.body));
  assert.equal(ok(await prism.call("get_artifact", { path: "docs/requirements/short.md" })).content, shortText);

  // A request for changes keeps the recorded status.
  await writeArtifact(prism, "docs/requirements/other.md", requirementFile("Other"));
  const other = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/requirements/other.md", context: "Another file." }] }));
  assert.equal((await answer(review, { artifact: "docs/requirements/other.md", scope: "workspace", id: other.artifacts[0].gate, choice: "request-changes", note: "Name the currency." })).status, 200);
  assert.equal(ok(await prism.call("get_artifact", { path: "docs/requirements/other.md" })).status, "Draft");
  assert.equal(await text(path.join(api, FILE)), null, "nothing was written into the checkout");
});

test("clause 34: an approval is the gate.answer action of its approval target, under the page's origin and write session checks, and the old answer route is gone", async (context) => {
  const { api, prism } = await project(context);
  const created = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const gate = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] })).artifacts[0].gate;
  const review = await reviewBrowser(context, api);
  const target = `approval:${gate}`;

  const listed = await approvalActions(review, gate);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.target, target);
  assert.equal(listed.body.writable, true);
  const [action] = listed.body.actions;
  assert.deepEqual(listed.body.actions.map((item) => item.id), ["gate.answer", "gate.withdraw", "gate.continue", "gate.address"], "an approval target lists its answer, its withdrawal, its continuation, and who it is for");
  assert.deepEqual([action.id, action.target, action.available, action.reason, action.revision], ["gate.answer", target, true, null, created.version], "the revision is the artifact's current version");
  const [choice, note] = action.fields;
  assert.deepEqual([choice.name, choice.options.map((option) => option.value), choice.required], ["choice", ["approve", "request-changes"], true]);
  assert.deepEqual([note.name, note.requiredWhen], ["note", { field: "choice", values: ["request-changes"] }]);
  assert.equal((await approvalActions(review, gate, READ_ONLY)).body.writable, false, "a tab without a write session reads the action and cannot apply it");

  const body = { action: "gate.answer", target, input: { choice: "approve" }, revision: created.version };
  const readOnly = await apply(review, body, READ_ONLY);
  assert.deepEqual([readOnly.status, readOnly.body.code], [403, "write_forbidden"]);
  const foreign = await apply(review, body, { Origin: "http://evil.example" });
  assert.deepEqual([foreign.status, foreign.body.code], [403, "origin_refused"]);
  const plain = await apply(review, JSON.stringify(body), { "Content-Type": "text/plain" });
  assert.deepEqual([plain.status, plain.body.code], [403, "origin_refused"]);
  const unknown = await apply(review, { ...body, target: "approval:approval-000000000000" });
  assert.deepEqual([unknown.status, unknown.body.code], [404, "unknown_target"]);
  const stale = await apply(review, { ...body, revision: version("older bytes") });
  assert.deepEqual([stale.status, stale.body.code], [409, "stale_revision"]);
  const noReason = await apply(review, { ...body, input: { choice: "request-changes" } });
  assert.deepEqual([noReason.status, noReason.body.code, noReason.body.field], [400, "invalid_input", "note"]);
  const unknownChoice = await apply(review, { ...body, input: { choice: "accept" } });
  assert.deepEqual([unknownChoice.status, unknownChoice.body.code], [400, "invalid_input"]);
  for (const old of [{ artifact: FILE, scope: "workspace", id: gate, choice: "approve", note: null }, { initiative: "reports", id: "gate-0123456789", choice: "done" }, {}, "not json"]) {
    const gone = await browserRequest(review, "/api/gates/answer", { method: "POST", body: old });
    assert.equal(gone.status, 404, `/api/gates/answer is gone for ${JSON.stringify(old)}`);
  }
  assert.equal(ok(await prism.call("get_artifact", { path: FILE })).status, "Draft", "no refused or removed request changed the status");

  const answered = await apply(review, body);
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const entry = answered.body.applied;
  assert.deepEqual([entry.action, entry.target, entry.before, entry.after, entry.via], ["gate.answer", target, null, { choice: "approve", note: null }, "review-app"]);
  assert.equal(entry.by.name, "Ada Reviewer");
  assert.match(entry.id, /^[0-9a-f]{32}$/);
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  assert.equal(read.status, "Approved");
  assert.equal(read.latestAnswer.entry, entry.id, "the artifact's status record holds the applied entry");
  const again = await apply(review, { ...body, revision: read.version });
  // An answered gate whose asker Prism recorded stays a target, so its work can continue, and it takes no second answer.
  assert.deepEqual([again.status, again.body.code, again.body.reason], [409, "action_unavailable", "The question already has an answer."], "an answered gate takes no second answer");
});

test("clause 34: an approval id that the pending gates of two artifacts share names no single gate, so answering it is refused and changes no file of the store", async (context) => {
  const { place, api, prism } = await project(context);
  const other = "docs/requirements/alpha.md";
  await writeArtifact(prism, other, requirementFile("Alpha"));
  const written = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const gate = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, question: "Approve billing?", context: "Billing." }] })).artifacts[0].gate;
  // A damaged sync gives alpha.md the status record of billing.md, pending gate and all.
  await copyLocation(place.store, "requirements/billing.md", "requirements/alpha.md", { derivedOnly: true });
  const before = await storeFiles(place.store);
  const review = await reviewBrowser(context, api);
  const cards = (await pendingApprovals(review)).filter((item) => item.id === gate);
  assert.deepEqual(cards.map((item) => item.artifact.path).sort(), [other, FILE], "Attention lists each gate that holds the id");

  const listed = await approvalActions(review, gate);
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const [action] = listed.body.actions;
  assert.deepEqual(listed.body.actions.map((item) => [item.id, item.available, item.revision]), [["gate.answer", false, null], ["gate.withdraw", false, null], ["gate.continue", false, null], ["gate.address", false, null]], "the listing shows the answer, the withdrawal, the continuation, and who it is for unavailable, with no revision to act against");
  assert.equal(action.id, "gate.answer");
  assert.match(action.reason, /alpha\.md/);
  assert.match(action.reason, /billing\.md/);
  for (const revision of [written.version, null, version("any bytes")]) {
    const applied = await apply(review, { action: "gate.answer", target: `approval:${gate}`, input: { choice: "approve" }, revision });
    assert.deepEqual([applied.status, applied.body.code], [409, "approval_ambiguous"], JSON.stringify(applied.body));
    assert.match(applied.body.message, /alpha\.md[\s\S]*billing\.md|billing\.md[\s\S]*alpha\.md/, "the refusal names both artifacts");
  }
  assert.deepEqual(await storeFiles(place.store), before, "a refused answer changes no file of the store");
  assert.equal(ok(await prism.call("get_artifact", { path: FILE })).status, "Draft");
  assert.equal(ok(await prism.call("get_artifact", { path: other })).status, "Draft");
});

test("clause 34: an approval id that the pending gates of one path in two scopes share is refused, and neither copy is approved", async (context) => {
  const { place, api, prism } = await project(context);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const gate = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, question: "Approve billing?", context: "Billing." }] })).artifacts[0].gate;
  // A move_scope into the repository scope that stopped after its writes leaves the artifact and its status record in both scopes.
  await copyLocation(place.store, "requirements/billing.md", "repositories/api/requirements/billing.md");
  const before = await storeFiles(place.store);
  const review = await reviewBrowser(context, api);
  const cards = (await pendingApprovals(review)).filter((item) => item.id === gate);
  assert.deepEqual(cards.map((item) => item.artifact.scope.label).sort(), ["api", "workspace"], "Attention lists the gate in each scope");
  const [action] = (await approvalActions(review, gate)).body.actions;
  assert.deepEqual([action.available, action.revision], [false, null]);
  assert.match(action.reason, /\bapi\b/);
  assert.match(action.reason, /workspace/);
  const repositoryCopy = ok(await prism.call("get_artifact", { path: FILE, scope: "repository" }));
  const applied = await apply(review, { action: "gate.answer", target: `approval:${gate}`, input: { choice: "approve" }, revision: repositoryCopy.version });
  assert.deepEqual([applied.status, applied.body.code], [409, "approval_ambiguous"], JSON.stringify(applied.body));
  assert.deepEqual(await storeFiles(place.store), before, "a refused answer changes no file of the store");
  assert.deepEqual([ok(await prism.call("get_artifact", { path: FILE, scope: "repository" })).status, ok(await prism.call("get_artifact", { path: FILE, scope: "workspace" })).status], ["Draft", "Draft"]);
  assert.equal((await pendingApprovals(review)).filter((item) => item.id === gate).length, 2, "both gates stay pending");
});

test("clause 34: while the store is unavailable or the repository name is refused, the actions routes answer an approval target with 503 and the refusal of an artifact read", async (context) => {
  const place = await workspace(context);
  const api = await checkout(place, "api", { store: "../missing-store", paths: ["- Requirements: docs/requirements"] });
  git(api, "config", "user.name", "Ada Reviewer");
  const prism = await server(context, place, api);
  const read = refused(await prism.call("get_artifact", { path: FILE }), "store_unavailable");
  const review = await reviewBrowser(context, api);
  const target = "approval:approval-0123456789ab";
  const body = { action: "gate.answer", target, input: { choice: "approve" }, revision: version("any bytes") };
  const listed = await approvalActions(review, "approval-0123456789ab");
  assert.deepEqual([listed.status, listed.body.code], [503, "store_unavailable"], JSON.stringify(listed.body));
  assert.match(listed.body.message, /\.\.\/missing-store/, "the answer names the store as configured");
  const applied = await apply(review, body);
  assert.deepEqual([applied.status, applied.body.code], [503, "store_unavailable"], JSON.stringify(applied.body));
  assert.equal(applied.body.message, read.message, "the message is the refusal of an artifact read");
  assert.match(applied.body.message, /\.\.\/missing-store/);
  assert.deepEqual([(await apply(review, body, { Origin: "http://evil.example" })).status, (await apply(review, body, READ_ONLY)).status], [403, 403], "the page checks come first");
  assert.equal(await text(path.join(api, "docs/requirements/billing.md")), null, "nothing was written into the checkout");

  const web = await checkout(place, "web");
  await commitFiles(web, { ".prism/workflow.md": "## Paths\n- Requirements: docs/requirements\n\n## Workspace\n- Store: ../store\n" }, "name no repository");
  const webPrism = await server(context, place, web);
  const unnamed = await webPrism.call("get_artifact", { path: FILE });
  const code = unnamed.error?.data?.code;
  assert.equal(typeof code, "string", "get_artifact refuses in a checkout without a repository name");
  const webReview = await reviewBrowser(context, web);
  const webListed = await approvalActions(webReview, "approval-0123456789ab");
  assert.deepEqual([webListed.status, webListed.body.code], [503, code], JSON.stringify(webListed.body));
  const webApplied = await apply(webReview, body);
  assert.deepEqual([webApplied.status, webApplied.body.code], [503, code], JSON.stringify(webApplied.body));
});

test("clause 34: every applied approval shows in Attention's recent changes of each checkout that sees the artifact, and reaches every connected tab as it is applied", async (context) => {
  const { place, api, prism } = await project(context);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  await writeArtifact(prism, "docs/requirements/other.md", requirementFile("Other"));
  const first = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] })).artifacts[0].gate;
  const second = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/requirements/other.md", context: "Other." }] })).artifacts[0].gate;
  const review = await reviewBrowser(context, api);
  const scope = (await pendingApprovals(review)).find((item) => item.id === first).artifact.scope;
  const tabs = await Promise.all([viewerEvents(context, `${review.baseUrl}/api/events`, "action", 2), viewerEvents(context, `${review.baseUrl}/api/events`, "action", 2)]);

  const approved = await answer(review, { id: first, choice: "approve", note: null });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  await pause(15, "the second answer needs a later time than the first, which orders them newest first");
  const changes = await answer(review, { id: second, choice: "request-changes", note: "Name the currency." });
  assert.equal(changes.status, 200, JSON.stringify(changes.body));
  const expected = [
    { ...changes.body.applied, initiative: null, artifact: { path: "docs/requirements/other.md", scope } },
    { ...approved.body.applied, initiative: null, artifact: { path: FILE, scope } }
  ];

  assert.deepEqual(await pendingApprovals(review), [], "both gates have left Needs you");
  const listed = await recentChanges(review);
  assert.deepEqual(listed.filter((entry) => entry.action === "gate.answer"), expected, "the asking checkout lists both answers, newest first, read from the status records");
  for (const events of await Promise.all(tabs.map((tab) => tab.events))) assert.deepEqual(events, [expected[1], expected[0]], "each connected tab receives each answer as it is applied");

  // Another checkout of the workspace sees the workspace artifacts, so its Attention lists the answers too.
  const web = await checkout(place, "web");
  const webReview = await reviewBrowser(context, web);
  assert.deepEqual((await recentChanges(webReview)).filter((entry) => entry.action === "gate.answer"), expected);
});

test("clause 33: an approval gate is refused for a plan, for an ADR's acceptance, and when nothing changed since the last approval", async (context) => {
  const { api, prism } = await project(context);
  await writeArtifact(prism, "docs/plans/reports/slice.md", "# Reports\n");
  refused(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/plans/reports/slice.md", context: "A plan." }] }), "not_a_status_artifact");
  await writeArtifact(prism, "docs/ADRs/billing/ledger.md", adrFile("Ledger"));
  refused(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/ADRs/billing/ledger.md", status: "Accepted", context: "An ADR." }] }), "status_by_ship");
  const superseded = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: "docs/ADRs/billing/ledger.md", status: "Superseded by [other](other.md)", context: "Replaced." }] }));
  assert.ok(superseded.artifacts[0].gate, "another ADR status goes through an approval gate");

  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  const review = await reviewBrowser(context, api);
  assert.equal((await answer(review, { artifact: FILE, scope: "workspace", id: asked.artifacts[0].gate, choice: "approve", note: null })).status, 200);
  refused(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Again." }] }), "nothing_to_approve");
  // An amendment of an Approved file is approved at a gate of its own.
  const current = ok(await prism.call("get_artifact", { path: FILE }));
  ok(await prism.call("update_artifact", { operations: [{ op: "edit", path: FILE, expectedVersion: current.version, edits: [{ oldText: "do the thing.", newText: "do the thing twice." }] }] }));
  const amendment = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Amended." }] }));
  assert.ok(amendment.artifacts[0].gate);
});

test("clause 36: an answer action is refused when the artifact changed since the gate was asked, or when Git names no user", async (context) => {
  const { api, prism } = await project(context);
  const created = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  ok(await prism.call("update_artifact", { operations: [{ op: "edit", path: FILE, expectedVersion: created.version, edits: [{ oldText: "Something is missing.", newText: "Something else is missing." }] }] }));
  const review = await reviewBrowser(context, api);
  const [listedChanged] = (await approvalActions(review, asked.artifacts[0].gate)).body.actions;
  assert.equal(listedChanged.available, false, "the listing shows that the artifact changed since the gate was asked");
  assert.match(listedChanged.reason, /changed/i);
  const changed = await answer(review, { artifact: FILE, scope: "workspace", id: asked.artifacts[0].gate, choice: "approve", note: null });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.code, "artifact_changed");
  assert.equal(ok(await prism.call("get_artifact", { path: FILE })).status, "Draft");

  const anonymous = await project(context, { named: false });
  await writeArtifact(anonymous.prism, FILE, requirementFile("Billing"));
  const unnamed = ok(await anonymous.prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  const anonymousReview = await reviewBrowser(context, anonymous.api);
  const refusedAnswer = await answer(anonymousReview, { artifact: FILE, scope: "workspace", id: unnamed.artifacts[0].gate, choice: "approve", note: null });
  assert.equal(refusedAnswer.status, 409);
  assert.equal(refusedAnswer.body.code, "author_unknown");
  assert.equal(ok(await anonymous.prism.call("get_artifact", { path: FILE })).status, "Draft");
});

test("clause 37: waiting on an artifact's approval gate returns the person's answer", async (context) => {
  const { api, prism } = await project(context, { host: BACKGROUND_HOST });
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  const gate = asked.artifacts[0].gate;
  const review = await reviewBrowser(context, api);
  const waiting = prism.call("wait_for_user_gate", { artifact: FILE, gateIds: [gate], maxWaitMinutes: 1 });
  await pause(1000, "lets the wait start before the answer, so the answer ends a running wait");
  assert.equal((await answer(review, { artifact: FILE, scope: "workspace", id: gate, choice: "approve", note: "Looks right." })).status, 200);
  const result = ok(await waiting);
  assert.match(JSON.stringify(result), /answered/);
  assert.match(JSON.stringify(result), /Looks right\./);
});

// The prompt and session start hooks as a host runs them in a checkout, with app as the machine's Prism application folder.
const hook = (event, cwd, app) => deliverGateAnswers({ input: Readable.from([JSON.stringify({ hook_event_name: event, cwd, ...(event === "SessionStart" ? { source: "resume" } : {}) })]), environment: { PRISM_REVIEW_APP_DIR: app } });
const hookText = async (event, cwd, app) => (await hook(event, cwd, app))?.hookSpecificOutput?.additionalContext ?? null;

test("clause 37: an approval answer reaches the checkout that asked it once, however old, and no other checkout or machine", async (context) => {
  const { place, api, prism } = await project(context);
  const web = await checkout(place, "web");
  const webPrism = await server(context, place, web);
  const otherMachine = path.join(place.parent, "other-app");
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const ask = async () => ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] })).artifacts[0].gate;
  const first = await ask();
  assert.equal(ok(await webPrism.call("get_artifact", { path: FILE })).path, FILE, "the other checkout sees the workspace artifact");

  assert.match(await hookText("SessionStart", api, place.app) ?? "", new RegExp(`${first}[\\s\\S]*${FILE}`), "a resumed session of the asking checkout is told its unanswered gate");
  assert.equal(await hookText("SessionStart", web, place.app), null, "another checkout did not ask the gate");
  assert.equal(await hookText("UserPromptSubmit", api, place.app), null, "an unanswered gate is no answer");

  const review = await reviewBrowser(context, api);
  assert.equal((await answer(review, { artifact: FILE, scope: "workspace", id: first, choice: "request-changes", note: "Name the currency." })).status, 200);
  assert.equal(await hookText("UserPromptSubmit", web, place.app), null, "another checkout on the asking machine is not handed the answer");
  assert.equal(await hookText("UserPromptSubmit", web, otherMachine), null, "another machine is not handed the answer");
  assert.equal(ok(await webPrism.call("get_artifact", { path: FILE })).latestAnswer.gate, first, "another checkout reads the latest answer");
  const delivered = await hookText("UserPromptSubmit", api, place.app);
  assert.match(delivered ?? "", new RegExp(first));
  assert.match(delivered, /request changes/i);
  assert.match(delivered, /Name the currency\./);
  assert.equal(await hookText("UserPromptSubmit", api, place.app), null, "an answer is delivered once");
  assert.equal(await hookText("SessionStart", api, place.app), null, "a resumed session is not told a received answer again");

  const second = await ask();
  assert.equal((await answer(review, { artifact: FILE, scope: "workspace", id: second, choice: "request-changes", note: "Round totals." })).status, 200);
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() + 30 * 86400000 });
  try {
    assert.match(await hookText("UserPromptSubmit", api, place.app) ?? "", new RegExp(`${second}[\\s\\S]*Round totals\\.`), "an answer that waited 30 days still reaches the asking checkout");
  } finally {
    context.mock.timers.reset();
  }

  const third = await ask();
  assert.equal((await answer(review, { artifact: FILE, scope: "workspace", id: third, choice: "approve", note: null })).status, 200);
  assert.equal(ok(await prism.call("get_artifact", { path: FILE })).latestAnswer.gate, third);
  assert.equal(await hookText("UserPromptSubmit", api, place.app), null, "a read that returned the answer as latestAnswer received it");
});

test("clause 25: the depth check of a store file within its bound takes memory only by nesting depth, so a ledger of millions of empty objects leaves the server answering", { timeout: 280000 }, async (context) => {
  const place = await workspace(context);
  const api = await checkout(place, "api", { files: { "docs/plans/foo/slice.md": "# Foo\n" } });
  await mkdir(path.join(place.store, "artifact-migrations"), { recursive: true });
  // 12 MiB of empty objects, within the 16 MiB of a ledger: JSON.parse takes about 270 MiB of heap for it, and a check that queues one entry per object takes as much again.
  const count = Math.floor(12 * MiB / 3);
  await writeFile(path.join(place.store, "artifact-migrations", "2026-11-01T00-00-00-000Z-0123abcd.json"), `{"repository":"api","moved":[${"{},".repeat(count)}{}],"kept":[]}\n`);
  const prism = await server(context, place, api, { env: { NODE_OPTIONS: "--max-old-space-size=512" } });
  const answered = async (call) => {
    let timer;
    try {
      return await Promise.race([call.then(() => "answered", (error) => `failed: ${error?.message ?? error}`), new Promise((resolve) => { timer = setTimeout(() => resolve("no answer in 120 s"), 120000); timer.unref(); })]);
    } finally {
      clearTimeout(timer);
    }
  };
  assert.equal(await answered(prism.call("get_artifact", {})), "answered", "the server answers the call that reads the ledger");
  assert.equal(await answered(prism.call("get_roadmap", {})), "answered", "and still answers the next call");
});

test("clause 26: a move whose ledger would hold more than 16 MiB writes it as several ledger files of at most 16 MiB, which together list every kept file, and its report names each", { skip: process.platform === "win32" ? "names with control characters cannot be checked out on Windows" : false, timeout: 240000 }, async (context) => {
  const place = await workspace(context);
  const api = await checkout(place, "api");
  // 4000 tracked files whose names break the name form, each kept and listed in the ledger with a path that JSON writes as about 4800 bytes, added through Git's index in one step.
  const control = (length) => "\u0001".repeat(length);
  const folder = ["docs", "plans", control(200), control(200), control(200)].join("/");
  await mkdir(path.join(api, ...folder.split("/")), { recursive: true });
  const source = path.join(api, "source.md");
  await writeFile(source, "# Kept\n");
  const blob = git(api, "hash-object", "-w", "source.md");
  const files = Array.from({ length: 4000 }, (_, index) => `${folder}/${control(180)} ${String(index).padStart(4, "0")}.md`);
  for (const file of files) await link(source, path.join(api, ...file.split("/")));
  await rm(source);
  execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: api, input: Buffer.concat(files.map((file) => Buffer.from(`100644 ${blob}\t${file}\0`))) });
  git(api, "commit", "-q", "-m", "many kept files");
  const prism = await server(context, place, api);
  const said = notes(await prism.call("get_artifact", {}));
  const names = (await readdir(path.join(place.store, "artifact-migrations"))).filter((name) => name.endsWith(".json"));
  assert.ok(names.length >= 2, `the ledger is written as several files: ${names.join(", ")}`);
  const kept = new Set();
  for (const name of names) {
    const target = path.join(place.store, "artifact-migrations", name);
    assert.ok((await stat(target)).size <= 16 * MiB, `${name} holds at most 16 MiB`);
    const entry = JSON.parse(await readFile(target, "utf8"));
    assert.equal(entry.repository, "api");
    for (const item of entry.kept) kept.add(item.path);
    assert.ok(said.includes(name), `the report names ${name}`);
  }
  assert.deepEqual([...kept].sort(), [...files].sort(), "together they list every kept file");
});
