import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { defer, removeLast } from "./fixtures/teardown.mjs";
import { settled } from "./fixtures/wait.mjs";

// Each read of the stored preferences is counted, and the next one is held while a test holds it, so a GET of them stays in flight as long as the test needs.
const preferenceReads = { count: 0, hold: null };
const readFileOf = fs.promises.readFile;
fs.promises.readFile = async function (target, ...rest) {
  if (path.basename(String(target)) === "review-preferences.json") {
    preferenceReads.count += 1;
    const hold = preferenceReads.hold;
    preferenceReads.hold = null;
    if (hold) await hold;
  }
  return readFileOf.call(this, target, ...rest);
};
syncBuiltinESMExports();
const data = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-shared-requests-unit-")));
process.env.PLUGIN_DATA = data;
process.env.PRISM_REVIEW_APP_DIR = path.join(data, "app");
delete process.env.CLAUDE_PLUGIN_DATA;
test.after(() => rm(data, { recursive: true, force: true }));

const { canonicalJson, sharedRequests } = await import("../../dist/server/review/shared-requests.mjs");
const { updateArtifact } = await import("../../dist/server/workflow/store-artifacts.mjs");
const { updateInitiative } = await import("../../dist/server/workflow/initiative.mjs");
const { startReviewServer } = await import("../../dist/server/review/review-server.mjs");

function response() {
  const sent = { status: null, headers: null, body: null, destroyed: false };
  return { sent, writeHead(status, headers) { sent.status = status; sent.headers = headers; }, end(body) { sent.body = Buffer.from(body).toString("utf8"); }, destroy() { sent.destroyed = true; } };
}

test("canonical JSON ignores object key order at every depth", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: 3 } }), canonicalJson({ a: { c: 3, d: [2, { x: 2, y: 1 }] }, b: 1 }));
  assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
});

test("requests of one key in flight share one computation, and a request after it settled computes afresh", async () => {
  const table = sharedRequests();
  let computed = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const write = async (recorded) => { computed += 1; await gate; recorded.writeHead(201, { "Content-Type": "text/plain" }); recorded.end(`answer ${computed}`); };
  const first = response(), second = response(), other = response();
  const answered = Promise.all([table.answer(first, "a", write), table.answer(second, "a", write), table.answer(other, "b", write)]);
  assert.equal(table.size, 2);
  release();
  await answered;
  assert.equal(computed, 2);
  assert.deepEqual(second.sent, first.sent);
  assert.equal(first.sent.status, 201);
  assert.equal(table.size, 0);
  const later = response();
  await table.answer(later, "a", write);
  assert.equal(computed, 3);
  assert.equal(later.sent.body, "answer 3");
});

test("a failure reaches each shared request, and one after the answer began ends each connection", async () => {
  const table = sharedRequests();
  const failure = new Error("broken");
  await assert.rejects(Promise.all([table.answer(response(), "a", async () => { throw failure; }), table.answer(response(), "a", async () => { throw new Error("not run"); })]), failure);
  const first = response(), second = response();
  await Promise.all([table.answer(first, "b", async (recorded) => { recorded.writeHead(200, {}); throw failure; }), table.answer(second, "b", async () => {})]);
  assert.equal(first.sent.destroyed, true);
  assert.equal(second.sent.destroyed, true);
});

test("after forget, a request computes afresh while the requests that already shared the earlier computation still get its answer", async () => {
  const table = sharedRequests();
  let computed = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const write = async (recorded) => { const own = ++computed; if (own === 1) await gate; recorded.writeHead(200, {}); recorded.end(`answer ${own}`); };
  const first = response(), joined = response(), later = response();
  const earlier = Promise.all([table.answer(first, "a", write), table.answer(joined, "a", write)]);
  table.forget();
  await table.answer(later, "a", write);
  assert.equal(later.sent.body, "answer 2", "the request after forget does not wait for the earlier computation");
  release();
  await earlier;
  assert.equal(first.sent.body, "answer 1");
  assert.deepEqual(joined.sent, first.sent);
  assert.equal(computed, 2);
  assert.equal(table.size, 0);
});

const REQUIREMENT = "docs/requirements/reports.md";
const requirement = `# Reports\n\nStatus: Draft\nCreated: 2026-11-07\nApproved: n/a\n\n## Problem\n\nSomething is missing.\n\n## Goals\n\n- Do the thing.\n\n## Non-goals\n\n- n/a\n\n## Design questions\n\n- n/a\n\n<a id="1"></a>\n## 1. Do the thing\n\nPattern: Ubiquitous\n\nDisposition: Active\n\nRequirement: The system shall do the thing.\n\nRationale: The thing is needed.\n\nRelated: n/a\n`;

function request(review, route, { method = "GET", body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const sent = http.request(new URL(`${review.baseUrl}${route}`), { method, headers: { ...(payload === undefined ? {} : { "Content-Type": "application/json" }), ...(review.writeHeaders ?? {}) } }, (answer) => {
      const chunks = [];
      answer.on("data", (chunk) => chunks.push(chunk));
      answer.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let parsed = text;
        try { parsed = JSON.parse(text); } catch { /* A plain-text answer stays text. */ }
        resolve({ status: answer.statusCode, body: parsed });
      });
    });
    sent.on("error", reject);
    if (payload !== undefined) sent.write(payload);
    sent.end();
  });
}

test("a GET that arrives after an applied action computes afresh while an identical earlier GET is still in flight", async (context) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-shared-requests-unit-")));
  removeLast(context, parent);
  const root = path.join(parent, "project");
  await mkdir(path.join(root, ".prism"), { recursive: true });
  // An answer records who gave it, so the checkout names its author rather than relying on the runner's global Git settings.
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["config", "user.name", "Ada Reviewer"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "ada@example.com"], { cwd: root, stdio: "pipe" });
  await mkdir(path.join(parent, "store"));
  await writeFile(path.join(root, ".prism/workflow.md"), "## Paths\n- Requirements: docs/requirements\n- Plans: docs/plans\n- Roadmap: docs/roadmap.md\n\n## Workspace\n- Store: ../store\n- Repository: project\n");
  await updateInitiative({ projectRoot: root, initiative: "reports", expectedRevision: null, operations: [{ op: "create", slug: "reports", title: "Reports", requirements: [`${REQUIREMENT}#1`] }] });
  await updateArtifact({ projectRoot: root, operations: [{ op: "write", path: REQUIREMENT, content: requirement, expectedVersion: null }] });
  const gate = (await updateArtifact({ projectRoot: root, operations: [{ op: "ask_approval", path: REQUIREMENT, question: "Approve reports?", context: "Reports." }] })).artifacts[0].gate;
  const urls = [];
  const review = await startReviewServer({ projectRoot: root, openBrowser: async (url) => { urls.push(url); return true; } });
  defer(context, () => review.close());
  await review.open([]);
  const grant = new URLSearchParams(new URL(urls.at(-1)).hash.slice(1)).get("write");
  const token = (await request(review, "/api/write-session", { method: "POST", body: { grant } })).body.token;
  review.writeHeaders = { "X-Prism-Write": token, Origin: new URL(review.baseUrl).origin };
  const target = `approval:${gate}`;
  const action = (await request(review, `/api/actions?target=${encodeURIComponent(target)}`)).body.actions.find((item) => item.id === "gate.answer");
  assert.ok(action?.available);

  let release;
  preferenceReads.hold = new Promise((resolve) => { release = resolve; });
  preferenceReads.count = 0;
  defer(context, () => release());
  const earlier = request(review, "/api/preferences");
  assert.equal(await settled(() => preferenceReads.count, 1), 1, "the earlier GET is in flight, held in its read of the preferences");
  const applied = await request(review, "/api/actions/apply", { method: "POST", body: { action: "gate.answer", target, input: { choice: "approve" }, revision: action.revision } });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.ok(applied.body.applied, "the answer is applied");
  const later = request(review, "/api/preferences");
  assert.equal(await settled(() => preferenceReads.count, 2), 2, "the later GET reads the preferences itself rather than waiting for the earlier computation's answer");
  assert.equal((await later).status, 200);
  release();
  assert.equal((await earlier).status, 200);
});
