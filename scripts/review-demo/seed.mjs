// Build a demo project whose JSON artifacts come from the real Prism MCP tools, for trying the review browser views.
// Usage: node scripts/review-demo/seed.mjs [project-directory] [--agents <review app folder>]
// With --agents it also writes agents at work: claims with their harnesses and models, and sessions launched on this computer,
// whose records it keeps in the launches folder of that review app folder, for the Agents page.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { ROOT, prepareProject, startTools } from "./project.mjs";
import { seedDemoAgents } from "./seed-agents.mjs";
import { appendRecord } from "../../dist/server/workflow/record-store.mjs";
import { runRecord, segment } from "../../test/server/fixtures/run-records.mjs";

const args = process.argv.slice(2);
const agentsAt = args.indexOf("--agents");
const agentsFolder = agentsAt >= 0 ? path.resolve(args[agentsAt + 1] ?? "") : null;
if (agentsAt >= 0) args.splice(agentsAt, 2);
const { realRoot, dataDir, write } = await prepareProject(args[0], "prism-review-demo-");
// The project is a Git repository, as a real one is, so the review browser lists its source files.
execFileSync("git", ["init", "--quiet"], { cwd: realRoot, stdio: "ignore" });

const slice = "docs/plans/retry-hardening/timeout-retries";
const key = { initiative: "retry-hardening", slice: "timeout-retries" };
const records = ".prism/initiatives/retry-hardening/slices/timeout-retries";
const reviewPath = `${records}/review.json`;

await write(".prism/workflow.md", `# Workflow config\n\n## Paths\n- Requirements: docs/requirements/\n- ADRs: docs/ADRs/\n- Plans (scratch): docs/plans/\n- Roadmap: docs/roadmap.md\n- Glossary: docs/Glossary.md\n\n## Stack\n- Test command: ${process.execPath} check.mjs\n`);
// The test command passes, so the timeout slice has a verified result for its review to read.
await write("check.mjs", "process.exit(0);\n");
await write("test/retry/deadline.test.mjs", "// The frozen acceptance tests: a timed-out request retries until the total deadline elapses.\nimport test from \"node:test\";\ntest(\"retries until the deadline\", () => {});\ntest(\"restarts the attempt clock\", () => {});\n");
await write("src/retry/strategy.ts", "export class RequestRetryStrategy {\n  constructor(private attempts = 3) {}\n  shouldRetry(error: Error, attempt: number) {\n    return attempt < this.attempts && error.name === \"TimeoutError\";\n  }\n}\n");
await write("src/retry/legacy.ts", "export class LegacyRetryHandler {\n  handle(error: Error) {\n    if (error.name === \"TimeoutError\") return true;\n    if (error.name === \"ConnectionError\") return true;\n    return false;\n  }\n}\n");
await write("config/retry.json", `${JSON.stringify({ attemptTimeoutMs: 2000 }, null, 2)}\n`);
await write("docs/retry.md", "# Retries\n\n## Examples\n\nA timed-out request retries three times.\n");
await write("instructions/answers.md", "# Answers\n\n- Do not repeat the user's question.\n- Keep introductions short.\n");
await write("docs/requirements/retries.md", "# Retry requirements\n\nStatus: Approved\nCreated: 2026-09-02\nApproved: 2026-09-04\n\n## Problem\n\nClients give up on the first failed request.\n\n## Goals\n\n- Recover from short failures without holding connections forever.\n\n## Non-goals\n\n- Retrying requests that the server refused.\n\n## Design questions\n\n- n/a\n\n<a id=\"1\"></a>\n## 1. Total deadline\n\nPattern: Event-driven\n\nDisposition: Active\n\nRequirement: When a request exceeds the total retry deadline, the client shall stop retrying.\n\nRationale: A request that retries forever holds a connection that other requests need.\n\nRelated: n/a\n\n<a id=\"2\"></a>\n## 2. Connection drops\n\nPattern: Event-driven\n\nDisposition: Active\n\nRequirement: When a connection drops, the client shall retry at most three times.\n\nRationale: Most drops last less than a second.\n\nRelated: n/a\n\n<a id=\"3\"></a>\n## 3. Retry metrics\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The client shall report retry attempts and outcomes as metrics.\n\nRationale: Operators tune the deadline from the attempts they see.\n\nRelated: n/a\n");
await write("docs/requirements/reports.md", "# Activity reports\n\nStatus: Approved\nCreated: 2026-09-10\nApproved: 2026-09-12\n\n## Problem\n\nUsers cannot take their activity out of the product.\n\n## Goals\n\n- Export activity as signed reports.\n\n## Non-goals\n\n- Scheduled exports.\n\n## Design questions\n\n- n/a\n\n<a id=\"1\"></a>\n## 1. Signed export\n\nPattern: Event-driven\n\nDisposition: Active\n\nRequirement: When a user requests an export, the system shall produce a signed report.\n\nRationale: A signature lets a reader check that the report was not changed.\n\nRelated: n/a\n\n<a id=\"2\"></a>\n## 2. Authorized downloads\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The system shall restrict report downloads to authorized users.\n\nRationale: Reports hold customer data.\n\nRelated: n/a\n");
await write("docs/requirements/search.md", "# Search indexing\n\nStatus: Draft\nCreated: 2026-10-01\nApproved: n/a\n\n## Problem\n\nActivity cannot be found by its text.\n\n## Goals\n\n- Find activity by any word in it.\n\n## Non-goals\n\n- Searching attachments.\n\n## Design questions\n\n- n/a\n\n<a id=\"1\"></a>\n## 1. Index activity\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The system shall index activity for full-text search.\n\nRationale: Search reads the index rather than every record.\n\nRelated: n/a\n");
await write("docs/requirements/audit-log.md", "# Audit log\n\nStatus: Approved\nCreated: 2026-08-01\nApproved: 2026-08-02\n\n## Problem\n\nAdministrative actions leave no trace.\n\n## Goals\n\n- Review every administrative action later.\n\n## Non-goals\n\n- Recording read-only actions.\n\n## Design questions\n\n- n/a\n\n<a id=\"1\"></a>\n## 1. Record administrative actions\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The system shall record every administrative action.\n\nRationale: Compliance reviews read the record of who changed what.\n\nRelated: n/a\n");
await write("docs/ADRs/retries/total-retry-deadline.md", "# Bound retries by a total deadline\n\nStatus: Proposed\nCreated: 2026-09-20\n\n## Requirements\n\n- [retries.md\u00a71](../../requirements/retries.md#1)\n\n## Problem\n\nRetries without a bound can hold a connection forever.\n\n## Decision\n\nEvery retry sequence MUST stop when its total deadline elapses.\n\n## Rationale\n\nA total deadline bounds the time a request holds a connection.\n\n## Alternatives\n\nA fixed number of retries was rejected because retries vary in length.\n\n## Consequences\n\nA slow retry leaves less time for the rest of the sequence.\n\n## Mechanism\n\nThe client starts a deadline timer with the first request.\n\n## Decision Log\n\nn/a\n");
await write("docs/ADRs/reporting/signed-exports.md", "# Sign exported reports\n\nStatus: Accepted\nCreated: 2026-09-11\nSupersedes: [Export reports as CSV only](csv-only-exports.md)\n\n## Requirements\n\n- [reports.md\u00a71](../../requirements/reports.md#1)\n- [reports.md\u00a72](../../requirements/reports.md#2)\n\n## Problem\n\nA reader cannot tell whether an exported report was changed.\n\n## Decision\n\nExported reports MUST carry a detached signature.\n\n## Rationale\n\nA detached signature leaves the report readable by any tool.\n\n## Alternatives\n\nAn embedded signature was rejected because it changes the report's layout.\n\n## Consequences\n\nEvery export also writes a signature file.\n\n## Mechanism\n\nThe export signs the report's bytes with the service key.\n\n## Decision Log\n\nn/a\n");
await write("docs/ADRs/reporting/csv-only-exports.md", "# Export reports as CSV only\n\nStatus: Superseded by [Sign exported reports](signed-exports.md)\nCreated: 2026-07-01\n\n## Requirements\n\nn/a\n\n## Problem\n\nReports needed one format that every tool reads.\n\n## Decision\n\nReports were CSV only.\n\n## Rationale\n\nCSV opens in every spreadsheet.\n\n## Alternatives\n\nPDF was rejected because it cannot be filtered.\n\n## Consequences\n\nReport signatures replaced this decision.\n\n## Mechanism\n\nThe export wrote one CSV file.\n\n## Decision Log\n\nn/a\n");
await write("docs/Glossary.md", "# Glossary\n\nTerms used by the payments API team.\n\n<a id=\"retry-deadline\"></a>\n## Retry deadline\n\nThe total time a request may spend across all retry attempts.\n\nSource: [retries.md\u00a71](requirements/retries.md#1)\n\n<a id=\"attempt-timeout\"></a>\n## Attempt timeout\n\nThe time one attempt may take before it counts as failed.\n\nSource: [retries.md\u00a72](requirements/retries.md#2)\n\n<a id=\"signed-report\"></a>\n## Signed report\n\nAn exported activity report with a detached signature.\n\nSource: [reports.md\u00a71](requirements/reports.md#1)\n");
// An old note that predates the formats and that no initiative cites shows a format finding on Attention.
await write("docs/requirements/old-notes.md", "# Old notes\n\nThe client retries timed-out requests.\n");
// A split into parts cites an Unprobed assumption that one part settles, because the server refuses a split without evidence.
const unprobed = { kind: "unfrozen", settledBy: "timeout-retries", assumption: "the HTTP client reports a dropped connection apart from a timeout" };
await write("docs/plans/retry-hardening/slice.md", `# Harden request retries\n\n## Assumptions\n- Unprobed: ${unprobed.assumption}; until timeout retries land, an unknown error is final.\n`);
await write("docs/plans/retry-hardening/retry-observability/slice.md", "# Observe retry behavior\n\n## Assumptions\n- Unprobed: the metrics backend accepts one series per retry outcome; the dashboard waits for the metrics slice.\n");
await write("docs/plans/activity-reports/slice.md", "# Export activity reports\n\n## Assumptions\n- Unprobed: the identity service returns report permissions in one call; downloads wait for authorization.\n\nThe exports follow [the signing decision](../../ADRs/reporting/signed-exports.md).\n");
await write(`${slice}/slice.md`, "# Retry timed-out requests until a total deadline\n\n## Context\n\nThe existing strategy owns timeout retries, and a total deadline bounds every retry sequence.\nConnection retries stay out of scope until their own slice.\nThe design follows [the deadline decision](../../../ADRs/retries/total-retry-deadline.md).\n\n## Contract\n\n1. A timed-out request retries until the total deadline elapses.\n2. No attempt starts after the total deadline elapses.\n\n## Changes\n\n- change `src/retry/strategy.ts`: the strategy retries timed-out requests until the total deadline (§1, §2).\n- change `config/retry.json`: add the total deadline option (§1).\n- remove `src/retry/legacy.ts`: the strategy replaces the legacy handler (§1).\n\n## Views\n\n- `timeout-retries.puml` code (§1, §2): Which class owns timeout retries?\n");
await write(`${slice}/timeout-retries.puml`, "@startuml\nclass RequestRetryStrategy\n@enduml\n");

const { call, close } = startTools(realRoot, dataDir);

let reviewRevision = null;
async function review(actor, operations) {
  const result = await call("update_review", { projectRoot: realRoot, ...key, delivery: "delivery", expectedRevision: reviewRevision, actor, operations });
  reviewRevision = result.revision;
  return result;
}

try {
  // Initiative records and the roadmap come from the record tools, exactly as orchestration and the roadmap skill write them.
  const retries = ["docs/requirements/retries.md#1", "docs/requirements/retries.md#2", "docs/requirements/retries.md#3"];
  const initiative = await call("update_initiative", { projectRoot: realRoot, initiative: "retry-hardening", expectedRevision: null, actor: "orchestrator", operations: [
    { op: "create", slug: "retry-hardening", title: "Harden request retries", outcome: "Requests retry predictably within a total deadline.", requirements: retries }
  ] });
  await call("update_initiative", { projectRoot: realRoot, initiative: "retry-hardening", expectedRevision: initiative.revision, actor: "orchestrator", operations: [
    { op: "split", parent: "retry-hardening", children: [
      { slug: "timeout-retries", title: "Retry timed-out requests until a total deadline", outcome: "Timed-out requests retry until the total deadline elapses.", requirements: [retries[0]] },
      { slug: "connection-retries", title: "Retry dropped connections", outcome: "Dropped connections retry at most three times.", requirements: [retries[1]] },
      { slug: "retry-observability", title: "Observe retry behavior", outcome: "Operators see retry attempts and outcomes.", requirements: [retries[2]] }
    ], evidence: unprobed },
    { op: "split", parent: "retry-observability", children: [
      { slug: "retry-metrics", title: "Emit retry metrics", outcome: "Each attempt and outcome emits a metric.", requirements: [retries[2]] },
      { slug: "retry-dashboard", title: "Chart retries on the service dashboard", outcome: "The dashboard charts retry rates.", requirements: [retries[2]] }
    ], evidence: { kind: "unfrozen", settledBy: "retry-metrics", assumption: "the metrics backend accepts one series per retry outcome" } },
    { op: "set_dependencies", slug: "connection-retries", dependencies: ["timeout-retries"] },
    { op: "set_dependencies", slug: "retry-dashboard", dependencies: ["retry-metrics"] },
    { op: "set_status", slug: "retry-metrics", status: "in-progress" },
    { op: "set_status", slug: "connection-retries", status: "blocked" }
  ] });
  // The timeout slice's design is accepted and started, its work lands, and its passing run is the verified result that the review reads.
  const designed = await call("update_initiative", { projectRoot: realRoot, initiative: "retry-hardening", expectedRevision: (await call("get_initiative", { projectRoot: realRoot, initiative: "retry-hardening" })).revision, actor: "orchestrator", operations: [
    { op: "accept_design", slug: "timeout-retries", frozenTests: ["test/retry/deadline.test.mjs"], review: "required" }
  ] });
  await call("update_initiative", { projectRoot: realRoot, initiative: "retry-hardening", expectedRevision: designed.revision, actor: "orchestrator", operations: [{ op: "set_status", slug: "timeout-retries", status: "in-progress" }] });
  await write("src/retry/strategy.ts", "export class RequestRetryStrategy {\n  constructor(private attempts = 3, private deadlineMs = 10000) {}\n  shouldRetry(error: Error, attempt: number, elapsedMs: number) {\n    return attempt < this.attempts && elapsedMs < this.deadlineMs && error.name === \"TimeoutError\";\n  }\n}\n");
  await write("src/retry/backoff.ts", "export const backoffMs = (attempt: number) => 100 * 2 ** attempt;\n");
  await write("config/retry.json", `${JSON.stringify({ attemptTimeoutMs: 2000, retryDeadlineMs: 10000 }, null, 2)}\n`);
  let run = await call("verify_slice", { projectRoot: realRoot, initiative: "retry-hardening", slice: "timeout-retries" });
  if (run.status === "approval_needed") {
    const { answerUserGate } = await import("../../dist/server/workflow/state.mjs");
    await answerUserGate({ projectRoot: realRoot, initiative: "retry-hardening", id: run.gateId, choice: "allow", note: null });
    run = await call("verify_slice", { projectRoot: realRoot, initiative: "retry-hardening", slice: "timeout-retries", approvalGate: run.gateId });
  }
  if (run.status !== "passed") throw new Error(`The demo's verification run did not pass: ${JSON.stringify(run)}`);

  const coordinator = { id: "coordinator", role: "coordinator" };
  const reviewer = { id: "independent", role: "reviewer" };
  const security = { id: "security", role: "reviewer" };
  const delivery = { id: "delivery", role: "delivery" };
  await review(coordinator, [{ op: "start_wave", id: "review-1", mode: "implementation-review", lanes: [{ id: "main", reviewer: "independent", coverage: ["src", "config", "docs", "instructions"] }, { id: "security", reviewer: "security", coverage: ["src"] }] }]);
  // The wave stays in flight, so the review shows open, fixed, reopened, and verified findings.
  await review(reviewer, [
    { op: "open_finding", lane: "main", localId: "F1", title: "The deadline is not checked before each attempt", severity: "high", affectedPath: "src/retry/strategy.ts", evidence: "shouldRetry compares the elapsed time only after an attempt fails, so a slow first attempt can exceed the deadline.", conditionToClose: "No attempt starts after the deadline elapses." },
    { op: "open_finding", lane: "main", localId: "F2", title: "Deleting LegacyRetryHandler drops connection retries", severity: "blocker", affectedPath: "src/retry/legacy.ts", evidence: "LegacyRetryHandler is the only code that retries ConnectionError, and the design removes it without saying where that behavior goes.", conditionToClose: "Either connection retries move with a requirement, or a decision removes them." },
    { op: "open_finding", lane: "main", localId: "F3", title: "The examples omit the deadline value", severity: "low", affectedPath: "docs/retry.md", evidence: "The retry documentation does not say what the default deadline is.", conditionToClose: "The examples name the default deadline." }
  ]);
  await review(security, [{ op: "open_finding", lane: "security", localId: "S1", title: "Unbounded deadline from configuration", severity: "medium", affectedPath: "config/retry.json", evidence: "retryDeadlineMs accepts any number, so a misconfiguration can retry for hours.", conditionToClose: "retryDeadlineMs is capped at a documented maximum." }]);
  await review(delivery, [
    { op: "set_finding_status", id: "implementation-review/main/F1", status: "IN PROGRESS", evidence: "Adding a deadline check before each attempt." },
    { op: "set_finding_status", id: "implementation-review/main/F3", status: "FIXED", evidence: "The retry documentation now names the 10 second default." },
    { op: "set_finding_status", id: "implementation-review/security/S1", status: "FIXED", evidence: "The strategy caps the value at 60000." }
  ]);
  await review(reviewer, [{ op: "set_finding_status", id: "implementation-review/main/F3", status: "VERIFIED", evidence: "The examples state the default." }]);
  await review(security, [{ op: "set_finding_status", id: "implementation-review/security/S1", status: "REOPENED", evidence: "The cap exists, but the rejection message would leak the configuration path." }]);

  // Finished run records go through the record store seam, so wave cards and slice and initiative pages show run totals.
  // The leaf spans hours with an approximate wave measure, and the child's unavailable measure makes its parent partial.
  const runs = async (sliceSlug, runId, record) => appendRecord(realRoot, { kind: "runs", initiative: "retry-hardening", slice: sliceSlug }, runId, { ...record, initiative: "retry-hardening" });
  const auditWave = segment({ kind: "wave", wave: "review-1" }, { role: "reviewer", wall: 7200, from: 0, to: 5400, tokens: [48200, 210000, 12900000, 9400], tools: 86 });
  await runs("timeout-retries", "1".repeat(64), runRecord("1".repeat(64), "timeout-retries", [
    { ...auditWave, inputTokens: { value: 48200, coverage: "approximate" } },
    segment({ kind: "slice" }, { role: "coordinator", wall: 5100, from: 7200, to: 12300, tokens: [31500, 96000, 4100000, 6200], tools: 41 })
  ], [0, 12300]));
  await runs("retry-observability", "2".repeat(64), runRecord("2".repeat(64), "retry-observability", [
    segment({ kind: "slice" }, { role: "coordinator", wall: 1500, from: 13000, to: 14200, tokens: [9800, 22000, 640000, 1900], tools: 17 })
  ]));
  const metrics = segment({ kind: "slice" }, { role: "delivery", wall: 2700, from: 15000, to: 17400, tokens: [26400, 0, 1800000, 5100], tools: 58 });
  await runs("retry-metrics", "3".repeat(64), { ...runRecord("3".repeat(64), "retry-metrics", [{ ...metrics, cacheWriteTokens: { value: null, coverage: "unavailable" } }]), host: "codex" });
  await call("update_initiative", { projectRoot: realRoot, initiative: "activity-reports", expectedRevision: null, actor: "orchestrator", operations: [
    { op: "create", slug: "activity-reports", title: "Export activity reports", outcome: "Users export signed activity reports.", requirements: ["docs/requirements/reports.md#1", "docs/requirements/reports.md#2"] },
    { op: "split", parent: "activity-reports", children: [
      { slug: "download", title: "Download signed reports", outcome: "A signed report downloads.", requirements: ["docs/requirements/reports.md#1"] },
      { slug: "authorize", title: "Authorize report access", outcome: "Only authorized users download reports.", requirements: ["docs/requirements/reports.md#2"] }
    ], evidence: { kind: "unfrozen", settledBy: "authorize", assumption: "the identity service returns report permissions in one call" } },
    { op: "set_dependencies", slug: "download", dependencies: ["authorize"] }
  ] });
  // The shipped initiative's record is written directly because its completion gates need accepted reviews this demo cannot produce offline.
  await write(".prism/initiatives/audit-log/initiative.json", `${JSON.stringify({ schemaVersion: 1, id: "audit-log", slices: { "audit-log": { title: "Record administrative actions", outcome: "Every administrative action is recorded.", status: "done", parent: null, requirements: ["docs/requirements/audit-log.md#1"], dependencies: [] } }, history: [] }, null, 2)}\n`);
  let roadmap = await call("update_roadmap", { projectRoot: realRoot, expectedRevision: null, actor: "roadmap", operations: [
    { op: "set_serves", serves: "Reliable retries and auditable reporting for the payments API" },
    { op: "add_initiative", id: "audit-log", title: "Audit administrative actions", intent: "Record every administrative action for compliance review.", pillar: "Compliance", band: "Now", requirements: ["docs/requirements/audit-log.md#1"] },
    { op: "add_initiative", id: "retry-hardening", title: "Harden request retries", intent: "Make retries predictable so callers never wait past a total deadline.", pillar: "Reliability", band: "Now", requirements: retries, rationale: "Retry storms caused the last two incidents, and reporting depends on stable calls." },
    { op: "add_initiative", id: "activity-reports", title: "Export activity reports", intent: "Let users export signed activity reports.", pillar: "Compliance", band: "Next", requirements: ["docs/requirements/reports.md#1", "docs/requirements/reports.md#2"], requires: ["retry-hardening"], rationale: "Exports call the payments API in bursts and need bounded retries first." },
    { op: "add_initiative", id: "csv-exports", title: "CSV-only exports", intent: "Export raw activity as CSV files.", band: "Next" },
    { op: "add_initiative", id: "search-indexing", title: "Index activity for search", intent: "Find past activity by full-text search.", pillar: "Insight", band: "Later", requires: ["activity-reports"] },
    { op: "add_initiative", id: "legacy-exporter", title: "Retire the legacy exporter", intent: "Remove the nightly batch exporter.", band: "Parked", rationale: "Won't, this cycle: two customers still depend on it." },
    { op: "set_open_questions", questions: ["Should search indexing reuse the report export pipeline?", "Who owns the retry dashboard after launch?"] }
  ] });
  roadmap = await call("update_roadmap", { projectRoot: realRoot, expectedRevision: roadmap.revision, actor: "orchestrator", operations: [
    { op: "ship", id: "audit-log" },
    { op: "supersede", id: "csv-exports", by: "activity-reports", reason: "Signed reports cover the CSV use case." }
  ] });

  // Verifying the slice asked once to run the test command, so the coordination state already exists.
  const verifiedState = await call("get_coordination_state", { projectRoot: realRoot, initiative: "retry-hardening" });
  const state = await call("update_coordination_state", { projectRoot: realRoot, initiative: "retry-hardening", expectedRevision: verifiedState.exists ? verifiedState.revision : null, changes: {
    // The models are kept per host, so switching the Settings host shows each host's own choices.
    settings: { autonomy: "broad", agentFlow: "multi", commit: "on", push: "off", continuation: "stepwise", host: "claude-code", models: {
      "claude-code": { coordinator: { model: "fable", effort: "high" }, codeReview: { model: "opus", effort: "high" }, securityReview: { model: "opus", effort: "max" }, gateSummary: { model: "haiku", effort: "low" } },
      codex: { provider: "openai", coordinator: { model: "gpt-5.5", effort: "medium" } }
    } },
    activeOperations: [{ op: "start", entry: { slice: "timeout-retries", activity: "review", label: "Implementation review", workers: ["independent", "security"], workspace: realRoot, reviewLanes: [{ id: "main", reviewer: "independent" }, { id: "security", reviewer: "security" }] } }]
  } });
  // User gates are recorded exactly as the orchestrator records a question before asking it.
  await call("update_coordination_state", { projectRoot: realRoot, initiative: "retry-hardening", expectedRevision: state.revision, changes: {
    next: ["docs/plans/retry-hardening/connection-retries"],
    evidence: [`${slice}/slice.md`],
    gateOperations: [
      { op: "ask", kind: "visual-review", slice: "timeout-retries", question: "Review the design and the total-deadline ADR before the review finishes.", artifacts: [`${slice}/slice.md`, "docs/ADRs/retries/total-retry-deadline.md"] },
      { op: "ask", kind: "decision", slice: "connection-retries", question: "The design deletes the only handler that retries dropped connections (finding F2). Approve requirement 2 for this slice now, or drop connection retries until their slice starts?", context: "The connection slice replaces the old socket wrapper. That wrapper also held `retryOnDrop`, the only code that reconnects after a dropped connection, and the new design has no replacement because requirement 2 (retries) is still Draft.\n\nIf retries are dropped, a client that loses Wi-Fi for five seconds sees **Connection lost** and must reload, where today it reconnects silently.", artifacts: [reviewPath, "docs/requirements/retries.md"], recommended: { reason: "Approve requirement 2 now: users rely on silent reconnects today, and adding them back later means reopening this slice's contract." } }
    ]
  } });
  const reportsState = await call("update_coordination_state", { projectRoot: realRoot, initiative: "activity-reports", expectedRevision: null, changes: {
    settings: { autonomy: "conservative", agentFlow: "multi" },
    gateOperations: [{ op: "ask", kind: "decision", slice: "authorize", question: "Should a report download require a fresh login, or is an active session enough?", context: "Reports hold invoice totals and customer addresses. The requirement says downloads need an authorized user but not how recent the sign-in must be.\n\nExample: a user signs in on Monday, leaves the tab open, and downloads a report on Friday.", artifacts: ["docs/requirements/reports.md"], options: [{ id: "fresh-login", label: "Require a fresh login", consequence: "The Friday download asks for the password again; the slice adds a re-authentication step." }, { id: "active-session", label: "Accept the active session", consequence: "The Friday download works at once; the slice reuses the existing session check." }], recommended: { option: "fresh-login", reason: "Reports carry customer data, and a re-authentication step costs one prompt per download." } }]
  } });
  // A person's changes go through the action registry as the review page applies them, so Attention shows them under Recent changes.
  const { applyAction, listActions } = await import("../../dist/server/workflow/actions.mjs");
  for (const [initiative, id, value] of [["retry-hardening", "initiative.review", "recommended"], ["activity-reports", "initiative.continuation", "stepwise"]]) {
    const target = `initiative:${initiative}`;
    const action = (await listActions({ projectRoot: realRoot, target })).actions.find((item) => item.id === id);
    await applyAction({ projectRoot: realRoot, target, action: id, input: { value }, revision: action.revision });
  }

  if (agentsFolder) await seedDemoAgents({ projectRoot: realRoot, agentsFolder, waitedGate: reportsState.openedGates?.[0]?.id ?? null });

  // The printed command keeps a real Claude Code or Codex off the review app's PATH, since the demo holds a nonconforming file whose format migration run Prism would launch.
  process.stdout.write(`Demo project: ${realRoot}\nPrivate evidence: ${dataDir}\n\nStart the review browser with:\n  cd ${realRoot} && PATH="$(node ${path.join(ROOT, "scripts/hostless-path.mjs")})" PLUGIN_DATA=${dataDir} node ${path.join(ROOT, "dist/server/cli.mjs")} review\n`);
} finally {
  close();
}
