import { createHash } from "node:crypto";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Under the personal server, this takes the store Git settings the server handed this hook out of its environment, so no command it runs sees them.
import "../server/machine-environment.mjs";
import { normalizeHookInput, runHookCommand } from "../server/hook-relay.mjs";
import { reviewAppDirectory } from "../server/review/review-app-discovery.mjs";

// An orchestrating session coordinates and leaves setup, design, implementation, review, triage, and ideation to child
// agents. This hook remembers which Claude Code executions loaded the orchestrate skill and refuses their own load of
// a skill that a child should run. A child agent is a separate execution, so its own load of the skill goes through.
const MAX_HOOK_INPUT_BYTES = 4 * 1024 * 1024;
const ORCHESTRATE = "orchestrate";
export const CHILD_SKILLS = new Set(["setup", "design", "implement", "review", "triage", "ideate"]);
const PRISM_SKILLS = new Set([ORCHESTRATE, ...CHILD_SKILLS]);
const MARKER_FOLDER = "orchestrator-executions";
// A marker older than this belongs to a session that ended without a SessionEnd event.
const MARKER_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

async function readHookInput(input: any) {
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    const value = Buffer.from(chunk);
    size += value.byteLength;
    if (size > MAX_HOOK_INPUT_BYTES) {
      throw new Error("The hook input is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const nonempty = (value: any) => (typeof value === "string" && value.trim() ? value : null);

// A Prism skill name as the host writes it, such as `prism:design`, reduced to `design`; a project-local or other
// plugin's skill of the same name is null unless bare Antigravity Prism skill resolution is active.
export function prismSkill(name: string, { allowBare = false }: { allowBare?: boolean } = {}) {
  const value = nonempty(name)?.trim().replace(/^\//, "");
  if (!value) return null;
  const prefixed = /^prism:([a-z][a-z0-9-]*)$/.exec(value);
  if (prefixed) return prefixed[1];
  if (allowBare && PRISM_SKILLS.has(value)) return value;
  return null;
}

// A slash command typed as the prompt, such as `/prism:orchestrate reports` (or `/orchestrate` in Antigravity), names the skill the person invoked.
export function promptSkill(prompt: any, { allowBare = false }: { allowBare?: boolean } = {}) {
  const text = typeof prompt === "string" ? prompt : "";
  const prefixed = /^\s*\/prism:([a-z][a-z0-9-]*)(?:\s|$)/.exec(text);
  if (prefixed) return prefixed[1];
  if (allowBare) {
    const bare = /^\s*\/([a-z][a-z0-9-]*)(?:\s|$)/.exec(text);
    if (bare && PRISM_SKILLS.has(bare[1])) return bare[1];
  }
  return null;
}

function markerPath(dataDirectory: any, hookInput: any) {
  const sessionId = nonempty(hookInput.session_id);
  if (!sessionId) return null;
  const execution = nonempty(hookInput.agent_id) ? `agent:${hookInput.agent_id}` : "root";
  const digest = createHash("sha256").update(`${sessionId}\n${execution}`).digest("hex");
  return path.join(dataDirectory, MARKER_FOLDER, digest);
}

async function isOrchestrating(marker: any) {
  try {
    return Date.now() - (await stat(marker)).mtimeMs < MARKER_LIFETIME_MS;
  } catch {
    return false;
  }
}

async function markOrchestrating(marker: any) {
  await mkdir(path.dirname(marker), { recursive: true });
  await writeFile(marker, "");
}

const deny = (skill: any) => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: `This session orchestrates a Prism initiative, so it never runs ${skill} itself. Start a fresh child agent whose prompt asks it to use the prism:${skill} skill, and pass it the identifiers and folders orchestrate names.`
  }
});

export async function keepOrchestratorRole({ input = process.stdin, environment = process.env }: any = {}) {
  const hookInput = normalizeHookInput(JSON.parse(await readHookInput(input)));
  const dataDirectory = nonempty(environment.PLUGIN_DATA) || nonempty(environment.CLAUDE_PLUGIN_DATA) || (hookInput.antigravity ? reviewAppDirectory(environment) : null);
  if (!dataDirectory) return null;
  const marker = markerPath(dataDirectory, hookInput);
  if (!marker) return null;
  const event = hookInput.hook_event_name;
  const allowBare = hookInput.antigravity === true;
  if (event === "SessionStart") {
    // A new or cleared conversation starts without a role; a resumed or compacted one keeps it.
    if (hookInput.source === "startup" || hookInput.source === "clear") await rm(marker, { force: true });
    return null;
  }
  if (event === "SessionEnd") {
    await rm(marker, { force: true });
    return null;
  }
  if (event === "UserPromptSubmit") {
    const skill = promptSkill(hookInput.prompt, { allowBare });
    // The person may switch roles by invoking a skill themselves; that invocation never passes through the tool.
    if (skill === ORCHESTRATE) await markOrchestrating(marker);
    else if (CHILD_SKILLS.has((skill as any))) await rm(marker, { force: true });
    return null;
  }
  if (event !== "PreToolUse") return null;
  let candidateNames: unknown[] = [];
  if (hookInput.tool_name === "Skill") candidateNames = [hookInput.tool_input?.skill];
  else if (hookInput.tool_name === "lookup_skill") candidateNames = [hookInput.tool_input?.skill_name];
  else if (hookInput.tool_name === "lookup_skills") candidateNames = Array.isArray(hookInput.tool_input?.skill_names) ? hookInput.tool_input.skill_names : [];
  else return null;

  const skills = candidateNames.map((entry) => prismSkill(String(entry ?? ""), { allowBare })).filter((value): value is string => Boolean(value));
  if (skills.includes(ORCHESTRATE)) {
    await markOrchestrating(marker);
    return null;
  }
  const blocked = skills.find((skill) => CHILD_SKILLS.has(skill));
  if (blocked && await isOrchestrating(marker)) return deny(blocked);
  return null;
}

// What the hook writes for one input, returned rather than written, so a run of an event's hooks in one process can join their answers.
export async function hookText(input: NodeJS.ReadableStream) {
  const written: string[] = [];
  try {
    const output = await keepOrchestratorRole({ input });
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
  await runHookCommand("keep-orchestrator-role", main, hookText);
}
