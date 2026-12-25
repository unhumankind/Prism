// A store project whose document holds an agent's note, written by a real Prism server under a named harness session, stub hosts on a
// PATH that holds no other host, and this machine's review page, for the tests of replies that continue the work in one press.
// The native dialog stub declines every confirmation it is shown, so a continuation that still asked outside the page would fail.
import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLAUDE_CLIENT, CLAUDE_SESSION, CLOUD_ASKER_ENV, INITIATIVE, actionOf, apply, askerFixture, askerServer, get, listing, result } from "./gate-askers.mjs";

export { CLAUDE_CLIENT, CLAUDE_SESSION, CLOUD_ASKER_ENV, INITIATIVE, actionOf, apply, get, listing, result };

export const posixOnly = process.platform === "win32" ? "the stub hosts and dialogs are POSIX scripts" : false;
export const PLAN = "docs/plans/billing/slice.md";
export const LOCATION = "plans/billing/slice.md";
// Blocks: 0 the title, 1 the paragraph of line 3, 2 the first item of line 5, 3 the second item of line 6.
export const DOC = "# Billing\n\nInvoices go out late.\n\n- First item.\n- Second item.\n";
export const LOCAL_ENV = { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION };
export const QUESTION = { question: "Which item goes first?", context: "Order matters for the export.", options: [{ id: "first", label: "First", consequence: "First goes first." }, { id: "second", label: "Second", consequence: "Second goes first." }], recommended: { option: "first", reason: "It is first." } };
export const TEAMMATE_REPLY = "Only recorded: the person whose session it is continues the work.";

export const noteTarget = (id) => `note:workspace:${LOCATION}#${id}`;
export const artifactTarget = () => `artifact:workspace:${PLAN}`;
export const deliveryTarget = (note, session, reply = null) => `note-delivery:workspace:${LOCATION}#${note}${reply ? `/${reply}` : ""}@${session}`;
export const questionTarget = (gate) => `note-gate:workspace:${LOCATION}#${gate}`;

/**
 * The project: the asker fixture with a record store, an agent's Prism server that runs as one harness session (env), the plan written,
 * and the agent's note on its paragraph, which names the work item INITIATIVE; review is this machine's page.
 */
export async function replyProject(context, { env = LOCAL_ENV, dialog = { code: 1 }, plans = {}, noteText = "Late by how much?" } = {}) {
  const s = await askerFixture(context, { dialog, plans });
  const store = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-replies-store-")));
  context.after(() => rm(store, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await appendFile(path.join(s.root, ".prism/workflow.md"), `\n## Workspace\n- Store: ${path.relative(s.root, store).split(path.sep).join("/")}\n- Repository: notes-api\n`);
  const agent = await askerServer(context, s, { client: CLAUDE_CLIENT, env });
  const written = result(await agent.call("update_artifact", { operations: [{ op: "write", path: PLAN, content: DOC, expectedVersion: null }] })).artifacts[0];
  const note = result(await agent.call("update_notes", { path: PLAN, initiative: INITIATIVE, operations: [{ op: "write", version: written.version, line: 3, text: noteText }] })).results[0].note;
  const holder = (await noteOf(agent, note)).author.session;
  const review = await s.page();
  return { s, store, agent, review, note, holder, version: written.version };
}

/** A note as get_artifact returns it to the agent. */
export async function noteOf(agent, id) {
  return result(await agent.call("get_artifact", { path: PLAN })).notes.find((note) => note.id === id);
}

/** The Goes to targets of the sessions that a note or reply at target would reach, as the page reads them: { status, json }. */
export function targetsOf(review, target, sessions = []) {
  return get(review.base, `api/note-targets?target=${encodeURIComponent(target)}${sessions.length ? `&sessions=${encodeURIComponent(sessions.join(","))}` : ""}`, review.headers);
}

/** The one entry of a targets read for a session. */
export async function sessionTargets(review, target, session, sessions = []) {
  const read = await targetsOf(review, target, sessions);
  if (read.status !== 200) throw new Error(`note-targets answered ${read.status}: ${read.text}`);
  return read.json.sessions.find((entry) => entry.session === session);
}

/** A person's reply on this machine's page, with goesTo { holder: value } when given, as the composer's Reply sends it. */
export async function reply(review, note, text, { goesTo = null, mentions = [] } = {}) {
  const action = actionOf(await listing(review.base, noteTarget(note), review.headers), "note.reply");
  const input = { text, mentions: JSON.stringify(mentions), ...(goesTo ? { goesTo: JSON.stringify(goesTo) } : {}) };
  return apply(review.base, { action: "note.reply", target: noteTarget(note), input, revision: action.revision }, review.headers);
}

/** A person's new note on a block of the plan's version, with mentions and goesTo, as the composer's Add note sends it. */
export function personNote(review, version, block, text, { goesTo = null, mentions = [] } = {}) {
  const input = { block: String(block), words: "", text, mentions: JSON.stringify(mentions), ...(goesTo ? { goesTo: JSON.stringify(goesTo) } : {}) };
  return apply(review.base, { action: "note.write", target: artifactTarget(), input, revision: version }, review.headers);
}

/** The session delivery of a reply, or of the note itself with reply null, as get_artifact returns it. */
export async function deliveryOf(agent, note, reply, session) {
  const found = await noteOf(agent, note);
  const owner = reply === null ? found : found.replies.find((item) => item.id === reply || item.text === reply);
  return owner?.deliveries?.find((delivery) => delivery.session === session) ?? null;
}

/** The note.continue action of a delivery on this machine's page, or undefined. */
export async function continueOf(review, note, session, reply = null) {
  const listed = await listing(review.base, deliveryTarget(note, session, reply), review.headers);
  return listed.json?.actions?.find((action) => action.id === "note.continue");
}

/** Applies note.continue of a delivery, with goesTo when given. */
export async function continueNow(review, note, session, reply = null, goesTo = undefined) {
  const action = await continueOf(review, note, session, reply);
  if (!action) throw new Error("the delivery lists no note.continue");
  return apply(review.base, { action: "note.continue", target: deliveryTarget(note, session, reply), input: goesTo === undefined ? {} : { goesTo }, revision: action.revision }, review.headers);
}

/**
 * Writes a reply into the note's folder as a store sync brings a teammate's: the reply file and the route file in the exact forms
 * Prism writes, sent by a computer signed in to another Claude account, which recorded the delivery pending as only recorded.
 */
export async function teammateReply(store, note, holder, text, { account = "9d3b7e21-5a4c-4f08-b6e2-1c7a9f3d5e80" } = {}) {
  const folder = path.join(store, "artifact-notes", ...LOCATION.split("/"), note);
  await mkdir(folder, { recursive: true });
  const replyId = "r-00000000000000aa";
  const times = [0, 1, 2].map((step) => new Date(Date.now() + step).toISOString());
  const name = (at, tail) => `${at.replace(/[:.]/g, "-")}-${tail}.json`;
  const files = [
    [name(times[0], "000000aa"), { kind: "reply", reply: replyId, text, author: { type: "person", name: "Grace Teammate", host: "elsewhere" }, mentions: [], at: times[0] }],
    [name(times[1], "000000ab"), { kind: "route", reply: replyId, to: { kind: "session", id: holder }, goesTo: null, by: { account, machine: { id: "machine-0a1b2c3d4e5f6a7b", host: "grace-laptop" } }, at: times[1] }],
    [name(times[2], "000000ac"), { kind: "delivery", reply: replyId, to: { kind: "session", id: holder }, state: "pending", reason: TEAMMATE_REPLY, at: times[2] }]
  ];
  for (const [file, value] of files) await writeFile(path.join(folder, file), `${JSON.stringify(value)}\n`);
  return replyId;
}

/** Asks a question at the plan's second item through the agent's Prism server, naming the work item; returns { note, gate }. */
export async function askQuestion(agent, version, { initiative = INITIATIVE, line = 5 } = {}) {
  return result(await agent.call("update_notes", { path: PLAN, initiative, operations: [{ op: "ask", version, line, ...QUESTION }] })).results[0];
}
