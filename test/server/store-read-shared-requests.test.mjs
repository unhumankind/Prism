import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Requirements: docs/requirements/store-read-performance.md §12, §13.
// Contract: docs/plans/store-read-hardening/slice.md clauses 12 and 13.
// Identical requests that arrive while the first is still answered share its one computation and its answer.

const opened = [];
for (const name of ["open", "readFile"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    opened.push(String(target));
    return original.call(this, target, ...rest);
  };
}
syncBuiltinESMExports();
const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-shared-requests-data-")));
process.env.PLUGIN_DATA = data;
delete process.env.CLAUDE_PLUGIN_DATA;
const { updateArtifact } = await import("../../dist/server/workflow/store-artifacts.mjs");
const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");
test.after(() => rm(data, { recursive: true, force: true }));

const REQUIREMENT = "docs/requirements/reports.md";
const requirement = `# Reports\n\nStatus: Draft\nCreated: 2026-11-07\nApproved: n/a\n\n## Problem\n\nSomething is missing.\n\n## Goals\n\n- Do the thing.\n\n## Non-goals\n\n- n/a\n\n## Design questions\n\n- n/a\n\n<a id="1"></a>\n## 1. Do the thing\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The system shall do the thing.\n\nRationale: The thing is needed.\n\nRelated: n/a\n`;

// A project whose folder store holds one initiative and one requirement file with a pending approval gate, and its review server with a write session.
async function reviewed(context) {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-shared-requests-")));
  const root = path.join(parent, "project");
  const store = path.join(parent, "store");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  // An answer records who gave it, so the checkout names its author rather than relying on the runner's global Git settings.
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["config", "user.name", "Ada Reviewer"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "ada@example.com"], { cwd: root, stdio: "pipe" });
  await mkdir(store);
  await writeFile(path.join(root, ".prism/workflow.md"), "## Paths\n- Requirements: docs/requirements\n- Plans: docs/plans\n- Roadmap: docs/roadmap.md\n\n## Workspace\n- Store: ../store\n- Repository: project\n");
  await updateInitiative({ projectRoot: root, initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: [`${REQUIREMENT}#1`] }] });
  await updateArtifact({ projectRoot: root, operations: [{ op: "write", path: REQUIREMENT, content: requirement, expectedVersion: null }] });
  const asked = await updateArtifact({ projectRoot: root, operations: [{ op: "ask_approval", path: REQUIREMENT, question: "Approve reports?", context: "Reports." }] });
  const urls = [];
  const review = await startReviewServer({ projectRoot: root, openBrowser: async (url) => { urls.push(url); return true; } });
  context.after(async () => { await review.close(); await rm(parent, { recursive: true, force: true }); });
  await review.open([]);
  const grant = new URLSearchParams(new URL(urls.at(-1)).hash.slice(1)).get("write");
  const token = (await request(review, "/api/write-session", { method: "POST", body: { grant } })).body.token;
  review.writeHeaders = { "X-Prism-Write": token, Origin: new URL(review.baseUrl).origin };
  return { review, store, gate: asked.artifacts[0].gate };
}

function request(review, route, { method = "GET", body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const sent = http.request(new URL(`${review.baseUrl}${route}`), { method, headers: { ...(payload === undefined ? {} : { "Content-Type": "application/json" }), ...(review.writeHeaders ?? {}) } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = text;
        try { parsed = JSON.parse(text); } catch { /* A plain-text answer stays text. */ }
        resolve({ status: response.statusCode, body: parsed });
      });
    });
    sent.on("error", reject);
    if (payload !== undefined) sent.write(payload);
    sent.end();
  });
}

const storeOpens = (store) => opened.filter((target) => target.startsWith(store + path.sep)).length;
const PAGE = "/api/entity?ref=initiative%3Areports";

test("clause 12: two identical page requests in flight cost one computation and get one answer", async (context) => {
  const single = await reviewed(context);
  await request(single.review, "/api/index");
  opened.length = 0;
  const alone = await request(single.review, PAGE);
  assert.equal(alone.status, 200, JSON.stringify(alone.body));
  const one = storeOpens(single.store);
  const pair = await reviewed(context);
  await request(pair.review, "/api/index");
  opened.length = 0;
  const [first, second] = await Promise.all([request(pair.review, PAGE), request(pair.review, PAGE)]);
  const two = storeOpens(pair.store);
  assert.equal(first.status, 200);
  assert.deepEqual(second, first, "both requests get the same answer");
  assert.ok(two <= one * 1.5, `two identical requests opened ${two} store files, one alone opened ${one}`);
});

test("clause 12: page requests that differ in their query are answered each on its own", async (context) => {
  const { review } = await reviewed(context);
  const [page, attention] = await Promise.all([request(review, PAGE), request(review, "/api/entity?ref=attention")]);
  assert.equal(page.status, 200);
  assert.equal(attention.status, 200);
  assert.notDeepEqual(page.body, attention.body);
});

async function answerAction(review, gate) {
  const listed = await request(review, `/api/actions?target=${encodeURIComponent(`approval:${gate}`)}`);
  const action = listed.body.actions.find((item) => item.id === "gate.answer");
  assert.ok(action?.available, JSON.stringify(listed.body));
  return action;
}

test("clause 13: two identical action requests in flight apply once and both get its result", async (context) => {
  const { review, gate } = await reviewed(context);
  const action = await answerAction(review, gate);
  const body = { action: "gate.answer", target: `approval:${gate}`, input: { choice: "approve" }, revision: action.revision };
  const [first, second] = await Promise.all([request(review, "/api/actions/apply", { method: "POST", body }), request(review, "/api/actions/apply", { method: "POST", body })]);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(first.body.applied, "the answer is applied");
  assert.deepEqual(second, first, "the second request gets the first one's result");
});

test("clause 13: action requests that differ in their input are applied each on its own", async (context) => {
  const { review, gate } = await reviewed(context);
  const action = await answerAction(review, gate);
  const apply = (choice) => request(review, "/api/actions/apply", { method: "POST", body: { action: "gate.answer", target: `approval:${gate}`, input: { choice }, revision: action.revision } });
  const [approve, change] = await Promise.all([apply("approve"), apply("request-changes")]);
  assert.notDeepEqual(change, approve, "a different answer is not given the first answer's result");
  assert.equal([approve, change].filter((result) => result.status === 200 && result.body.applied).length, 1, "the gate takes one answer, and the other is refused against its revision");
});
