import path from "node:path";
import { fileURLToPath } from "node:url";
import { answerText, changedText, HOOK_WAIT_MINUTES, waitForUserGates, withdrawnText } from "../server/workflow/gate-wait.mjs";
import { NOTICE_FOLDER } from "../server/workflow/change-notices.mjs";
import { sessionHolder } from "../server/workflow/slice-claims.mjs";
import { withAnswerReader } from "../server/workflow/note-deliveries.mjs";
import { takeWaitRequest } from "../server/workflow/gate-wait-requests.mjs";
import { MAIN_AGENT, threadAgent } from "../server/workflow/call-agent.mjs";
import { runHookCommand } from "../server/hook-relay.mjs";
import { answeredKey, localTaker, TAKEN_NOTE, takeGateAnswers, untakenAnswers } from "../server/workflow/gate-takes.mjs";
import { isSessionLink } from "../server/session/session-links.mjs";

const MAX_HOOK_INPUT_BYTES = 4 * 1024 * 1024;

async function readHookInput(input: any) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    const value = Buffer.from(chunk);
    size += value.byteLength;
    if (size > MAX_HOOK_INPUT_BYTES) throw new Error("The hook input is too large.");
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// A host that cannot wait during a tool call, such as Codex, gets the wait here: wait_for_user_gate recorded it for this session,
// and blocking the stop with the answers continues the turn as if the tool call had returned them.
// Codex runs Stop when the root agent's turn ends and SubagentStop, naming the sub-agent's thread as agent_id, when a sub-agent's does, so each continues only its own agent's wait.
// Without a recorded wait, as always under Claude Code, the hook returns at once and lets the turn stop.
export async function waitForGateAnswers({ input = process.stdin, directory, pollMs, settleMs }: any = {}) {
  const hookInput = JSON.parse(await readHookInput(input));
  const subagent = hookInput.hook_event_name === "SubagentStop";
  if (hookInput.hook_event_name && hookInput.hook_event_name !== "Stop" && !subagent) return null;
  const sessionId = typeof hookInput.session_id === "string" ? hookInput.session_id : null;
  const agentId = typeof hookInput.agent_id === "string" && hookInput.agent_id.trim() ? hookInput.agent_id.trim() : null;
  if (!sessionId || (subagent && !agentId)) return null;
  const request = await takeWaitRequest({ sessionId, agent: subagent ? threadAgent(agentId as string) : MAIN_AGENT, ...(directory ? { directory } : {}) });
  if (!request) return null;
  const maxWaitMinutes = Math.min(Number(request.maxWaitMinutes) || HOOK_WAIT_MINUTES, HOOK_WAIT_MINUTES);
  // A wait its session's coordinator asked ends on the person's changes that no other result of the session showed; it goes on holding the gates that the asking call held, under the same wait id.
  const session = sessionHolder({ CLAUDE_CODE_SESSION_ID: sessionId });
  const notices = { session, ...(typeof request.waitId === "string" ? { waitId: request.waitId } : {}), ...(directory ? { directory: path.join(path.dirname(directory), NOTICE_FOLDER) } : {}) };
  let result;
  try {
    // An artifact wait reads the artifact's approval gates and takes no notices, which an initiative records.
    const source = typeof request.artifact === "string" ? { artifact: request.artifact, scope: request.scope, ...(directory ? { deliveredDirectory: directory } : {}) } : { initiative: request.initiative, notices, watchChanges: request.coordinates === true, ...(Array.isArray(request.knownEntries) ? { knownEntries: request.knownEntries } : {}) };
    // The hook reads the answers as the session it waits for, so a reply held for an answer reaches it only when the reply names that session.
    result = await withAnswerReader(session, () => waitForUserGates({ projectRoot: request.projectRoot, ...source, gateIds: request.gateIds, maxWaitMinutes, ...(pollMs ? { pollMs } : {}), ...(settleMs === undefined ? {} : { settleMs }) }));
  } catch {
    return null;
  }
  if (result.status === "changed") {
    const lines = [
      "The person changed the initiative while Prism's wait_for_user_gate call waited after your turn; this is its result.",
      changedText(result),
      "Act on each change at the point its effect names, then call wait_for_user_gate again for the gates still waiting."
    ];
    return { decision: "block", reason: lines.join("\n") };
  }
  if (result.status === "withdrawn") {
    return { decision: "block", reason: ["The person withdrew a question while Prism's wait_for_user_gate call waited after your turn; this is its result.", withdrawnText(result)].join("\n") };
  }
  if (result.status !== "answered") return null;
  // The answers reach the session that asked for the wait with this block, so it takes them as that session, which closes an initiative's gates.
  const artifactWait = typeof request.artifact === "string";
  const named = request.taker && typeof request.taker === "object" ? request.taker : null;
  const environment = directory ? { ...process.env, PRISM_REVIEW_APP_DIR: path.dirname(directory) } : process.env;
  const taker = await localTaker(request.projectRoot, { harness: typeof named?.harness === "string" ? named.harness : "Codex", cloud: isSessionLink(named?.cloud) ? named.cloud : null, launched: named?.launched === true, launch: typeof named?.launch === "string" ? named.launch : null, env: environment }).catch(() => null);
  await takeGateAnswers(request.projectRoot, untakenAnswers(result.answered).map((gate: any) => answeredKey(gate, artifactWait ? null : request.initiative)), taker, { via: "wait", env: environment }).catch(() => {});
  const lines = [
    "The user answered while Prism's wait_for_user_gate call waited after your turn; this is its result.",
    ...result.answered.map(answerText),
    ...(result.waiting.length ? [`Still waiting on: ${result.waiting.join(", ")}.`] : []),
    typeof request.artifact === "string"
      ? "Act on each answer; an approval gate needs no resolve, since Prism recorded the answer in the artifact's status record."
      : `Act on each answer. ${TAKEN_NOTE}`
  ];
  return { decision: "block", reason: lines.join("\n") };
}

// What the hook writes for one input, returned rather than written, so a run of an event's hooks in one process can join their answers.
export async function hookText(input: NodeJS.ReadableStream) {
  const written: string[] = [];
  try {
    const output = await waitForGateAnswers({ input });
    if (output) written.push(`${JSON.stringify(output)}\n`);
  } catch {
  }
  return written.join("");
}

async function main(input: NodeJS.ReadableStream) {
  const text = await hookText(input);
  if (text) process.stdout.write(text);
}

const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] && modulePath === path.resolve(process.argv[1])) {
  await runHookCommand("wait-for-gate-answers", main);
}
