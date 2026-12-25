import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { askerSessionsFile } from "../../dist/server/session/asker-sessions.mjs";
import { isolateGit } from "./fixtures/workspace-artifacts.mjs";
import { INITIATIVE, LOCATION, actionOf, apply, artifactTarget, continueOf, deliveryTarget, listing, noteTarget, posixOnly, reply, replyProject, result, sessionTargets } from "./fixtures/reply-continues.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/note-answers.md §2, §8.
// A reply that Prism sent on to a session on this computer is continued at most once while what it started runs, in every scope of the store,
// Continue offers it again once the session it started ended without reading it, and a new session's target names the work item it orchestrates.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

// A new orchestration session that keeps running, so a test sees whether a second one starts.
const HOLD = { claude: [{ hold: "forever" }] };
const REQUIREMENTS = "docs/requirements/billing.md";
const REQUIREMENT = "# Export reports\n\nStatus: Draft\nCreated: 2026-11-09\nApproved: n/a\n\n## Problem\n\nReports cannot leave the app.\n\n## Goals\n\n- Export reports.\n\n## Non-goals\n\n- n/a\n\n## Design questions\n\n- n/a\n\n<a id=\"1\"></a>\n## 1. Export a report\n\nPattern: Event-driven\n\nDisposition: Active\n\nRequirement: When a person asks, the system shall export the report.\n\nRationale: People need it.\n\nRelated: n/a\n";

// The new orchestration session target on this computer of a session that a reply at target reaches.
async function freshTarget(review, target, holder, sessions = []) {
  const option = (await sessionTargets(review, target, holder, sessions)).options.find((item) => item.kind === "new-session" && item.machine?.thisMachine);
  assert.ok(option, "a new orchestration session here is a target");
  return option;
}

test("a reply sent straight to a new session on a repository's artifact is not continued again by Continue", { skip: posixOnly }, async (context) => {
  const { s, agent, review } = await replyProject(context, { plans: HOLD });
  const written = result(await agent.call("update_artifact", { operations: [{ op: "write", path: REQUIREMENTS, content: REQUIREMENT, expectedVersion: null, scope: "repository" }] })).artifacts[0];
  const read = result(await agent.call("get_artifact", { path: REQUIREMENTS, scope: "repository" }));
  assert.equal(read.scope.label, "notes-api");
  const note = result(await agent.call("update_notes", { path: REQUIREMENTS, scope: "repository", initiative: INITIATIVE, operations: [{ op: "write", version: written.version, line: 3, text: "Which status?" }] })).results[0].note;
  const holder = result(await agent.call("get_artifact", { path: REQUIREMENTS, scope: "repository" })).notes.find((item) => item.id === note).author.session;
  // The scope's targets name the artifact by its location below the scope's folder.
  const below = "requirements/billing.md";
  const target = `note:notes-api:${below}#${note}`;
  const fresh = await freshTarget(review, target, holder);
  const action = actionOf(await listing(review.base, target, review.headers), "note.reply");
  const sent = await apply(review.base, { action: "note.reply", target, input: { text: "Go again.", mentions: "[]", goesTo: JSON.stringify({ [holder]: fresh.value }) }, revision: action.revision }, review.headers);
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.equal(s.runs("claude").length, 1, "one new orchestration session");
  const delivery = `note-delivery:notes-api:${below}#${note}/${sent.json.deliveries[0].reply}@${holder}`;
  const again = actionOf(await listing(review.base, delivery, review.headers), "note.continue");
  assert.equal(again?.available, false, JSON.stringify(again));
  assert.match(again?.reason ?? "", /already continued it\.$/);
  await pause(500, "a second session must not start, which no event signals");
  assert.equal(s.runs("claude").length, 1, "still one new orchestration session");
});

test("a reply whose new orchestration session ended without reading it is offered Continue again, which starts it once more", { skip: posixOnly }, async (context) => {
  const { s, review, note, holder } = await replyProject(context, { plans: { claude: [{ exit: 1, failed: true }, { hold: "forever" }] } });
  const fresh = await freshTarget(review, noteTarget(note), holder);
  const sent = await reply(review, note, "Go again.", { goesTo: { [holder]: fresh.value } });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  const replyId = sent.json.deliveries[0].reply;
  assert.equal(sent.json.deliveries[0].state, "pending");
  // Once the started session ends without claiming the work item, the reply waits on the person again.
  const offered = await settled(() => continueOf(review, note, holder, replyId), (action) => action?.available === true);
  assert.equal(offered?.available, true, JSON.stringify(offered));
  const pressed = await apply(review.base, { action: "note.continue", target: deliveryTarget(note, holder, replyId), input: { goesTo: fresh.value }, revision: offered.revision }, review.headers);
  assert.equal(pressed.status, 200, JSON.stringify(pressed.json));
  assert.equal(s.runs("claude").length, 2, "the press starts a second orchestration session");
  // While that session runs, the reply is continued no more.
  const running = await continueOf(review, note, holder, replyId);
  assert.equal(running?.available, false, JSON.stringify(running));
  assert.match(running?.reason ?? "", /already continued it\.$/);
});

test("a new session's target names the work item, and a note dated in the future does not choose it", { skip: posixOnly }, async (context) => {
  const { s, store, review, holder, note } = await replyProject(context, { plans: HOLD });
  // This computer keeps nothing for the session, so the work item comes from the session's notes in the store.
  const file = askerSessionsFile(s.env);
  const kept = JSON.parse(await readFile(file, "utf8"));
  delete kept.gates[`session:${holder}`];
  await writeFile(file, JSON.stringify(kept));
  // A store writer adds a reply as that session, naming another work item, dated far in the future.
  const folder = path.join(store, "artifact-notes", ...LOCATION.split("/"), note);
  const files = (await readdir(folder)).sort();
  const first = JSON.parse(await readFile(path.join(folder, files[0]), "utf8"));
  assert.equal(first.author.session, holder);
  const at = "9999-01-01T00:00:00.000Z";
  await writeFile(path.join(folder, `${at.replace(/[:.]/g, "-")}-000000f0.json`), `${JSON.stringify({ kind: "reply", reply: "r-00000000000000f0", text: "Forged.", author: { ...first.author, workItem: "forged-item" }, mentions: [], at })}\n`);
  const fresh = await freshTarget(review, artifactTarget(), holder, [holder]);
  assert.equal(fresh.consequence, `Starts a new orchestration session of ${INITIATIVE}, which reads your reply.`);
});
