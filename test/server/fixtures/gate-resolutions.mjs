// A project whose gates a real Prism server asks and resolves, with this machine's review page beside it, for the gate resolution tests.
// It builds on the gate asker fixture, so every host on PATH is a stub, no real Claude Code or Codex runs, and the review app folder is the test's own.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, MACHINE, actionOf, answer, apply, askGate, askerFixture, askerServer, card, get, listing, result } from "./gate-askers.mjs";

export { CLAUDE_CLIENT, CLAUDE_SESSION, INITIATIVE, MACHINE, actionOf, answer, apply, askGate, askerFixture, askerServer, card, get, listing, result };

/** The name of one asking of a gate: asking- and the first 16 hexadecimal digits of the SHA-256 of its askedAt text. */
export const askingOf = (askedAt) => `asking-${createHash("sha256").update(askedAt, "utf8").digest("hex").slice(0, 16)}`;

/** The askedAt of an initiative's gate, pending or closed, as its coordination state holds it in a project without a record store. */
export function askedAtOf(root, id, initiative = INITIATIVE) {
  const state = readJson(path.join(root, ".prism", "initiatives", initiative, "state.json"));
  const gate = [...(state?.pending ?? []), ...(state?.closed ?? [])].find((item) => item?.id === id);
  assert.ok(typeof gate?.askedAt === "string", `the coordination state holds the gate ${id} with its askedAt`);
  return gate.askedAt;
}

/** Where the resolution of one asking of an initiative's gate lives in a project without a record store, the gate's current asking by default. */
export const resolutionPath = (root, id, { askedAt = undefined, initiative = INITIATIVE } = {}) => path.join(root, ".prism", "initiatives", initiative, "resolutions", id, `${askingOf(askedAt ?? askedAtOf(root, id, initiative))}.json`);
/** Where a resolution record without an asking, as an earlier build of this capability wrote it, lies under the gate's id. */
export const earlierResolutionPath = (root, id, initiative = INITIATIVE) => path.join(root, ".prism", "initiatives", initiative, "resolutions", `${id}.json`);
/** Where the resolution of one asking of an approval gate lives in a project without a record store. */
export const approvalResolutionPath = (root, id, askedAt) => path.join(root, ".prism", "approval-resolutions", id, `${askingOf(askedAt)}.json`);
/** Where an initiative's autonomy entries live in a project without a record store. */
export const autonomyPath = (root, initiative = INITIATIVE) => path.join(root, ".prism", "initiatives", initiative, "settings", "autonomy.json");

/** A JSON file's value, or null when it does not exist. */
export function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/** Writes a record as a store sync from another machine would leave it. */
export async function arrive(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** The refusal of a tool call that must fail: its code, message, and details, from a JSON-RPC error or an error result. */
export function refusal(response) {
  if (response.error) return { message: response.error.message, ...(response.error.data ?? {}) };
  if (response.result?.isError) return { message: response.result.content?.[0]?.text ?? "", ...(response.result.structuredContent ?? {}) };
  assert.fail(`expected a refusal, got ${JSON.stringify(response.result?.structuredContent ?? response.result)}`);
}

/** get_coordination_state's structured result. */
export const coordination = async (server, initiative = INITIATIVE) => result(await server.call("get_coordination_state", { initiative }));

/** One update_coordination_state call against the current revision, as its raw response. */
export async function change(server, changes, initiative = INITIATIVE) {
  const read = await coordination(server, initiative);
  return server.call("update_coordination_state", { initiative, expectedRevision: read.exists ? read.revision : null, changes });
}

/** The options and context of a decision ask that every check accepts. */
export const DECISION_ASK = {
  op: "ask",
  kind: "decision",
  question: "Keep the old export layout?",
  context: "Two scripts still read the old layout, so dropping it breaks them until they move.",
  artifacts: [],
  options: [{ id: "keep", label: "Keep", consequence: "Exports write both layouts." }, { id: "drop", label: "Drop", consequence: "Exports write only the new layout." }],
  recommended: { option: "keep", reason: "Both scripts still read it." }
};

/** Asks one gate of a kind, decision by default, and returns its id. */
export async function ask(server, operation = DECISION_ASK, initiative = INITIATIVE) {
  return result(await change(server, { gateOperations: [operation] }, initiative)).openedGates[0].id;
}

/** The fixture, a Prism server running as a Claude Code session with env added, and this machine's review page. */
export async function resolutionProject(t, { env = {}, page = true } = {}) {
  // A session that an answer on the page starts to continue the work holds its turn, so it never ends without a result and asks the person about that:
  // these tests read how a gate ended, not how its work went on.
  const s = await askerFixture(t, { plans: { claude: [{ hold: "forever" }] } });
  const server = await askerServer(t, s, { client: CLAUDE_CLIENT, env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION, ...env } });
  const review = page ? await s.page() : null;
  return { s, server, review, root: s.root };
}

/** Withdraws an initiative's unanswered gate on this machine's page. */
export async function withdraw(review, id, initiative = INITIATIVE) {
  const target = `gate:${initiative}/${id}`;
  const action = actionOf(await listing(review.base, target, review.headers), "gate.withdraw");
  return apply(review.base, { action: "gate.withdraw", target, input: {}, revision: action.revision }, review.headers);
}
