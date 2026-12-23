import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepareDirectory, reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { renameWhenFree } from "./artifact-store.mjs";
import { claimHolder } from "./slice-claims.mjs";
import { codexTurnMetadata } from "./codex-turn-metadata.mjs";
import { parseStoreJson } from "./store-json.mjs";

// Which agent of a host session made a Prism tool call.
// Codex names the calling thread in each call's turn metadata; Claude Code sends only the tool use id, so its PreToolUse hook records each tool use, and the sub-agent that made it, here first; Antigravity issues atomic FIFO call tickets per PreToolUse.
// The records live in Prism's private app directory, which every server process and hook of the session reads.
const DIRECTORY = "call-agents";
const ANTIGRAVITY_CALLS_DIRECTORY = "antigravity-calls";
const ANTIGRAVITY_LINKS_DIRECTORY = "antigravity-links";
export const CALL_AGENT_TTL_MS = 24 * 60 * 60000;
export const ANTIGRAVITY_TICKET_TTL_MS = 30_000;
export const ANTIGRAVITY_LINK_TTL_MS = 24 * 60 * 60000;
export const ANTIGRAVITY_PENDING_TTL_MS = 60_000;
const TRANSCRIPT_TAIL_BYTES = 64 * 1024;
export const MAIN_AGENT = "main";
const current = new AsyncLocalStorage();
let ticketSequence = 0;

export interface AntigravityCallTicket {
  conversationId: string;
  rootConversationId: string;
  isSubagent: boolean;
  modelName: string | null;
  cwd: string | null;
  issuedAt: number;
}

const antigravityTicketStorage = new AsyncLocalStorage<AntigravityCallTicket | null>();
/** Runs one MCP tool call under its claimed Antigravity call ticket (or null). */
export const withAntigravityCallTicket = <T,>(ticket: AntigravityCallTicket | null, run: () => T) => antigravityTicketStorage.run(ticket, run);
/** Returns the claimed Antigravity call ticket for the active tool call, if any. */
export const currentAntigravityCallTicket = () => antigravityTicketStorage.getStore() ?? null;

/** The agent that a Codex sub-agent thread is, named by its thread id, as tool call metadata and the SubagentStop hook's agent_id name it. */
export const threadAgent = (thread: string) => `thread:${thread}`;

export function callAgentDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), DIRECTORY);
}

export function antigravityCallDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), ANTIGRAVITY_CALLS_DIRECTORY);
}

export function antigravityLinkDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), ANTIGRAVITY_LINKS_DIRECTORY);
}

const recordFile = (directory: string, session: any, toolUseId: any) => path.join(directory, `${createHash("sha256").update(`${session}\0${toolUseId}`, "utf8").digest("hex").slice(0, 32)}.json`);
const text = (value: any) => typeof value === "string" && value.trim() ? value.trim() : null;
const isPlainObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

async function removeExpired(directory: string, now: any, ttlMs = CALL_AGENT_TTL_MS) {
  for (const name of await readdir(directory).catch(() => [])) {
    const file = path.join(directory, name);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && now - info.mtimeMs > ttlMs) await rm(file, { force: true }).catch(() => {});
  }
}

function parseArgumentsObject(raw: unknown): Record<string, unknown> {
  if (isPlainObject(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = parseStoreJson(raw);
      if (isPlainObject(parsed)) return parsed;
    } catch {}
  }
  return {};
}

function parseStrictArgumentsObject(raw: unknown): Record<string, unknown> | null {
  if (raw === undefined || raw === null) return {};
  if (isPlainObject(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = parseStoreJson(raw);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Unwraps an Antigravity PreToolUse tool invocation into a Prism MCP tool name and arguments object, or null when unrelated or malformed.
 */
export function unwrapAntigravityPrismTool(toolName: unknown, args: unknown): { toolName: string; args: Record<string, unknown> } | null {
  if (toolName === "call_mcp_tool") {
    const payload = parseStrictArgumentsObject(args);
    if (!payload) return null;
    const serverName = text(payload.ServerName ?? payload.serverName ?? payload.server_name);
    const rawTool = Object.hasOwn(payload, "ToolName")
      ? payload.ToolName
      : Object.hasOwn(payload, "toolName")
        ? payload.toolName
        : payload.tool_name;
    const targetTool = text(rawTool);
    const isPrismServer = serverName === "prism_prism-review"
      || serverName === "prism-review"
      || Boolean(serverName && /(?:^|[_:-])prism-review$/.test(serverName));
    if (!isPrismServer || !targetTool) return null;
    const hasInner = Object.hasOwn(payload, "Arguments") || Object.hasOwn(payload, "arguments") || Object.hasOwn(payload, "args");
    const rawInner = Object.hasOwn(payload, "Arguments")
      ? payload.Arguments
      : Object.hasOwn(payload, "arguments")
        ? payload.arguments
        : payload.args;
    const parsedInner = hasInner ? parseStrictArgumentsObject(rawInner) : {};
    if (!parsedInner) return null;
    return { toolName: targetTool, args: parsedInner };
  }
  if (typeof toolName === "string") {
    const eager = /^mcp_.*prism[-_]review_([a-z0-9_-]+)$/.exec(toolName.trim());
    if (eager) {
      const parsedArgs = parseStrictArgumentsObject(args);
      if (!parsedArgs) return null;
      return { toolName: eager[1], args: parsedArgs };
    }
  }
  return null;
}

/**
 * Deterministically serializes JSON values by recursively sorting object keys and omitting object keys with undefined values.
 */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry === undefined || typeof entry === "function" || typeof entry === "symbol" ? null : entry)).join(",")}]`;
  }
  if (typeof (value as any).toJSON === "function") return canonicalJson((value as any).toJSON());
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pairs: string[] = [];
  for (const key of keys) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry === undefined || typeof entry === "function" || typeof entry === "symbol") continue;
    pairs.push(`${JSON.stringify(key)}:${canonicalJson(entry)}`);
  }
  return `{${pairs.join(",")}}`;
}

/** Deterministic SHA-256 digest (64 hex chars) of an unwrapped Prism MCP tool call and its arguments. */
export function antigravityCallDigest(toolName: string, args: unknown): string {
  const normalizedArgs = parseArgumentsObject(args);
  return createHash("sha256").update(`${toolName}\0${canonicalJson(normalizedArgs)}`, "utf8").digest("hex");
}

const linkFile = (directory: string, childId: string) => path.join(directory, `${createHash("sha256").update(childId, "utf8").digest("hex").slice(0, 32)}.json`);

/** Records a verified parent link `childConversationId -> parentConversationId` for transitive root attribution. */
export async function recordAntigravityLink({
  childConversationId,
  parentConversationId,
  directory = antigravityLinkDirectory(),
  now = Date.now()
}: { childConversationId: unknown; parentConversationId: unknown; directory?: string; now?: number }) {
  const child = text(childConversationId);
  const parent = text(parentConversationId);
  if (!child || !parent || child === parent) return false;
  await prepareDirectory(directory);
  await removeExpired(directory, now, ANTIGRAVITY_LINK_TTL_MS);
  const file = linkFile(directory, child);
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ childConversationId: child, parentConversationId: parent, at: new Date(now).toISOString() })}\n`, { mode: 0o600 });
  try {
    await renameWhenFree(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return true;
}

/** Resolves a conversationId transitively back to its root conversation and whether it is a subagent. */
export async function resolveAntigravityRoot(
  conversationId: unknown,
  { directory = antigravityLinkDirectory(), now = Date.now() }: { directory?: string; now?: number } = {}
): Promise<{ rootConversationId: string; isSubagent: boolean }> {
  const start = text(conversationId);
  if (!start) return { rootConversationId: "", isSubagent: false };
  let currentId = start;
  const seen = new Set<string>([start]);
  for (let depth = 0; depth < 32; depth++) {
    try {
      const file = linkFile(directory, currentId);
      const info = await stat(file);
      if (now - info.mtimeMs > ANTIGRAVITY_LINK_TTL_MS) break;
      const record = parseStoreJson(await readFile(file, "utf8"));
      const parent = text(record?.parentConversationId);
      if (!parent || seen.has(parent)) break;
      seen.add(parent);
      currentId = parent;
    } catch {
      break;
    }
  }
  return { rootConversationId: currentId, isSubagent: currentId !== start };
}

async function normalizeWorkspaces(workspacePaths: unknown): Promise<string[]> {
  if (!Array.isArray(workspacePaths)) return [];
  const resolved = await Promise.all(
    workspacePaths
      .filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()))
      .map((entry) => realpath(entry).catch(() => path.resolve(entry)))
  );
  return [...new Set(resolved)];
}

/** Registers a short-lived fallback spawn entry when invoke_subagent PostToolUse finishes before the transcript flushes the child id. */
export async function recordPendingAntigravitySpawn({
  parentConversationId,
  workspacePaths,
  directory = antigravityLinkDirectory(),
  now = Date.now()
}: { parentConversationId: unknown; workspacePaths?: unknown; directory?: string; now?: number }) {
  const parent = text(parentConversationId);
  if (!parent) return false;
  const pendingDir = path.join(directory, "pending");
  await prepareDirectory(directory);
  await prepareDirectory(pendingDir);
  await removeExpired(pendingDir, now, ANTIGRAVITY_PENDING_TTL_MS);
  const workspaces = await normalizeWorkspaces(workspacePaths);
  const filename = `${String(Math.max(0, Math.trunc(now))).padStart(15, "0")}-${String(++ticketSequence).padStart(6, "0")}-${String(process.pid).padStart(7, "0")}-${randomBytes(4).toString("hex")}.json`;
  const target = path.join(pendingDir, filename);
  const temporary = `${target}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ parentConversationId: parent, workspaces, issuedAt: now })}\n`, { mode: 0o600 });
  try {
    await renameWhenFree(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return true;
}

/** Resolves a conversation's root id, claiming an unlinked matching workspace pending spawn when present (safe across concurrent SessionStart hooks). */
export async function resolvePendingAntigravitySpawn({
  childConversationId,
  workspacePaths,
  directory = antigravityLinkDirectory(),
  now = Date.now()
}: { childConversationId: unknown; workspacePaths?: unknown; directory?: string; now?: number }): Promise<{ rootConversationId: string; isSubagent: boolean }> {
  const child = text(childConversationId);
  if (!child) return { rootConversationId: "", isSubagent: false };
  const existing = await resolveAntigravityRoot(child, { directory, now });
  if (existing.isSubagent) return existing;

  const pendingDir = path.join(directory, "pending");
  const names = (await readdir(pendingDir).catch(() => []))
    .filter((name) => /^\d+-\d+-\d+-[0-9a-f]+\.json$/.test(name))
    .sort();
  if (!names.length) return existing;

  const childWorkspaces = new Set(await normalizeWorkspaces(workspacePaths));
  for (const name of names) {
    const pendingFile = path.join(pendingDir, name);
    const info = await stat(pendingFile).catch(() => null);
    if (!info || now - info.mtimeMs > ANTIGRAVITY_PENDING_TTL_MS) {
      await rm(pendingFile, { force: true }).catch(() => {});
      await rm(`${pendingFile}.claim`, { force: true }).catch(() => {});
      continue;
    }
    let payload: any = null;
    try {
      const raw = await readFile(pendingFile, "utf8");
      payload = raw ? parseStoreJson(raw) : null;
    } catch {
      continue;
    }
    if (!payload || typeof payload.issuedAt !== "number" || now - payload.issuedAt > ANTIGRAVITY_PENDING_TTL_MS) {
      await rm(pendingFile, { force: true }).catch(() => {});
      continue;
    }
    const parent = text(payload.parentConversationId);
    if (!parent || parent === child) continue;
    const parentWorkspaces = Array.isArray(payload.workspaces) ? payload.workspaces : [];
    const matchesWorkspace = childWorkspaces.size === 0 || parentWorkspaces.length === 0 || parentWorkspaces.some((w: string) => childWorkspaces.has(w));
    if (!matchesWorkspace) continue;

    // Exclusive claim marker allows concurrent hooks of the same child SessionStart to agree while preventing a second child from claiming the same spawn.
    const claimFile = `${pendingFile}.claim`;
    let ownsClaim = false;
    try {
      await writeFile(claimFile, `${JSON.stringify({ childConversationId: child, issuedAt: now })}\n`, { flag: "wx", mode: 0o600 });
      ownsClaim = true;
    } catch (error: any) {
      if (error?.code !== "EEXIST") continue;
      let claim: any = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const raw = await readFile(claimFile, "utf8");
          if (raw) { claim = parseStoreJson(raw); break; }
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (claim?.childConversationId !== child) continue;
    }
    if (ownsClaim) {
      await recordAntigravityLink({ childConversationId: child, parentConversationId: parent, directory, now });
      await rm(pendingFile, { force: true }).catch(() => {});
    } else {
      await recordAntigravityLink({ childConversationId: child, parentConversationId: parent, directory, now });
    }
    return resolveAntigravityRoot(child, { directory, now });
  }
  return existing;
}

function collectCandidateConversationIds(node: unknown, out: string[], depth = 0) {
  if (depth > 8 || node === null || node === undefined) return;
  if (typeof node === "string") {
    for (const match of node.matchAll(/"(?:subagentConversationId|childConversationId|spawnedConversationId|conversationId|conversation_id)"\s*:\s*"([^"]+)"/g)) {
      if (text(match[1])) out.push(match[1].trim());
    }
    for (const match of node.matchAll(/conversation:\/\/([A-Za-z0-9._:/-]+)/g)) {
      if (text(match[1])) out.push(match[1].trim());
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectCandidateConversationIds(item, out, depth + 1);
    return;
  }
  if (typeof node === "object") {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (["subagentConversationId", "childConversationId", "spawnedConversationId", "conversationId", "conversation_id"].includes(key) && typeof value === "string" && value.trim()) {
        out.push(value.trim());
      } else {
        collectCandidateConversationIds(value, out, depth + 1);
      }
    }
  }
}

/**
 * Inspects up to the last 64 KiB of the parent's transcript to recover spawned child conversation IDs from invoke_subagent results.
 */
export async function extractSpawnedSubagentIdsFromTranscript(transcriptPath: unknown, toolCallId?: unknown): Promise<string[]> {
  const file = text(transcriptPath);
  if (!file) return [];
  let tail = "";
  let handle;
  try {
    handle = await open(file, "r");
    const { size } = await handle.stat();
    const offset = Math.max(0, size - TRANSCRIPT_TAIL_BYTES);
    const length = size - offset;
    if (length <= 0) return [];
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    tail = buffer.subarray(0, bytesRead).toString("utf8");
    if (offset > 0) {
      const firstNewline = tail.indexOf("\n");
      tail = firstNewline >= 0 ? tail.slice(firstNewline + 1) : "";
    }
  } catch {
    return [];
  } finally {
    await handle?.close().catch(() => {});
  }
  const targetCallId = text(toolCallId);
  const prioritized: string[] = [];
  const fallback: string[] = [];
  for (const rawLine of tail.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: any = null;
    try {
      parsed = parseStoreJson(line);
    } catch {
      continue;
    }
    const lineIds: string[] = [];
    const serialized = line;
    const matchesToolCallId = Boolean(targetCallId && serialized.includes(targetCallId));
    const mentionsSubagent = /invoke_subagent|subagent/i.test(serialized);
    if (!matchesToolCallId && !mentionsSubagent) continue;
    for (const field of ["result", "response", "toolResult", "output", "data", "metadata", "content", "invokeSubagent", "subagent"]) {
      if (parsed && typeof parsed === "object" && Object.hasOwn(parsed, field)) {
        collectCandidateConversationIds(parsed[field], lineIds);
      }
    }
    if (!lineIds.length && matchesToolCallId) collectCandidateConversationIds(parsed, lineIds);
    for (const id of lineIds) {
      if (matchesToolCallId) prioritized.push(id);
      else fallback.push(id);
    }
  }
  return [...new Set(prioritized.length ? prioritized : fallback)];
}

/** Issues an atomic single-use FIFO call ticket in `<callDirectory>/<digest>/` from PreToolUse. */
export async function issueAntigravityCallTicket({
  conversationId,
  toolName,
  args,
  modelName = null,
  cwd = null,
  workspacePaths = [],
  callDirectory = antigravityCallDirectory(),
  linkDirectory = antigravityLinkDirectory(),
  now = Date.now()
}: {
  conversationId: unknown;
  toolName: unknown;
  args: unknown;
  modelName?: unknown;
  cwd?: unknown;
  workspacePaths?: unknown;
  callDirectory?: string;
  linkDirectory?: string;
  now?: number;
}) {
  const convId = text(conversationId);
  const name = text(toolName);
  if (!convId || !name) return null;
  const link = await resolvePendingAntigravitySpawn({ childConversationId: convId, workspacePaths, directory: linkDirectory, now });
  const digest = antigravityCallDigest(name, args);
  const bucket = path.join(callDirectory, digest);
  await prepareDirectory(callDirectory);
  await prepareDirectory(bucket);
  await removeExpired(bucket, now, ANTIGRAVITY_TICKET_TTL_MS);
  const resolvedCwd = text(cwd) ?? (Array.isArray(workspacePaths) ? text(workspacePaths[0]) : null);
  const ticket: AntigravityCallTicket = {
    conversationId: convId,
    rootConversationId: link.rootConversationId || convId,
    isSubagent: link.isSubagent,
    modelName: text(modelName),
    cwd: resolvedCwd,
    issuedAt: now
  };
  const filename = `${String(Math.max(0, Math.trunc(now))).padStart(15, "0")}-${String(++ticketSequence).padStart(6, "0")}-${String(process.pid).padStart(7, "0")}-${randomBytes(4).toString("hex")}.json`;
  const target = path.join(bucket, filename);
  const temporary = `${target}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(ticket)}\n`, { mode: 0o600 });
  try {
    await renameWhenFree(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return { digest, ticket };
}

// The last claim of each bucket in this process. Two calls with the same tool and arguments claim from one bucket, and claims that race for its
// files can swap the calls' conversations or leave the earlier call without a ticket, so each claim starts after the one before it ends.
const lastClaims = new Map<string, Promise<unknown>>();

/** Atomically claims and deletes the oldest live (<30s) FIFO ticket matching `(toolName, args)`, or returns null. Claims take tickets in the order they are made. */
export async function claimAntigravityCallTicket({
  toolName,
  args,
  callDirectory = antigravityCallDirectory(),
  now = Date.now()
}: { toolName: unknown; args: unknown; callDirectory?: string; now?: number }): Promise<AntigravityCallTicket | null> {
  const name = text(toolName);
  if (!name) return null;
  const bucket = path.join(callDirectory, antigravityCallDigest(name, args));
  const claim = (lastClaims.get(bucket) ?? Promise.resolve()).then(() => claimOldestTicket(bucket, now));
  const settled = claim.catch(() => {});
  lastClaims.set(bucket, settled);
  try {
    return await claim;
  } finally {
    if (lastClaims.get(bucket) === settled) lastClaims.delete(bucket);
  }
}

async function claimOldestTicket(bucket: string, now: number): Promise<AntigravityCallTicket | null> {
  const names = (await readdir(bucket).catch(() => []))
    .filter((entry) => /^\d+-\d+-\d+-[0-9a-f]+\.json$/.test(entry))
    .sort();
  for (const entry of names) {
    const source = path.join(bucket, entry);
    const claimed = path.join(bucket, `${entry}.claimed.${process.pid}.${randomBytes(4).toString("hex")}`);
    try {
      await rename(source, claimed);
    } catch (error: any) {
      if (error?.code === "ENOENT") continue;
      continue;
    }
    let parsed: any = null;
    try {
      parsed = parseStoreJson(await readFile(claimed, "utf8"));
    } catch {
      parsed = null;
    } finally {
      await rm(claimed, { force: true }).catch(() => {});
    }
    if (
      parsed
      && typeof parsed.issuedAt === "number"
      && now - parsed.issuedAt <= ANTIGRAVITY_TICKET_TTL_MS
      && text(parsed.conversationId)
      && text(parsed.rootConversationId)
    ) {
      return {
        conversationId: text(parsed.conversationId)!,
        rootConversationId: text(parsed.rootConversationId)!,
        isSubagent: parsed.isSubagent === true,
        modelName: text(parsed.modelName),
        cwd: text(parsed.cwd),
        issuedAt: parsed.issuedAt
      };
    }
  }
  return null;
}

/** Record one Claude Code tool use by session and tool use id, with the sub-agent that made it, or with none for the main agent's. */
export async function recordCallAgent({ session, toolUseId, agentId, directory = callAgentDirectory(), now = Date.now() }: { session: any; toolUseId: any; agentId: any; directory?: string; now?: number }) {
  if (!text(session) || !text(toolUseId)) return false;
  await prepareDirectory(directory);
  await removeExpired(directory, now);
  const file = recordFile(directory, session, text(toolUseId));
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ agentId: text(agentId), at: new Date(now).toISOString() })}\n`, { mode: 0o600 });
  try {
    await renameWhenFree(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return true;
}

// The hook's record of one tool use, { agentId } with null for the main agent's, or null when no hook recorded it.
async function recordedUse(session: any, toolUseId: any, directory: string, now: any) {
  try {
    const file = recordFile(directory, session, toolUseId);
    const info = await stat(file);
    if (now - info.mtimeMs > CALL_AGENT_TTL_MS) return null;
    const record = parseStoreJson(await readFile(file, "utf8"));
    return record && typeof record === "object" ? { agentId: text(record.agentId) } : null;
  } catch {
    return null;
  }
}

/**
 * The agent of a call within its session: a Codex sub-agent thread, a Claude Code sub-agent that the hook recorded, an Antigravity child conversation, or the session's main agent.
 * Run inside the call's session, so the hook's record is looked up under the same holder that claims use.
 */
export async function callAgent(meta: any, { session = claimHolder(), directory = callAgentDirectory(), ticket = currentAntigravityCallTicket(), now = Date.now() }: any = {}) {
  if (ticket) return ticket.isSubagent ? `agent:${ticket.conversationId}` : MAIN_AGENT;
  const turn = codexTurnMetadata(meta);
  const thread = text(turn?.thread_id) ?? text(meta?.threadId);
  if (turn && thread && (text(turn.parent_thread_id) || turn.thread_source === "subagent")) return threadAgent(thread);
  if (turn || text(meta?.threadId)) return MAIN_AGENT;
  const toolUseId = text(meta?.["claudecode/toolUseId"]);
  const agentId = toolUseId ? (await recordedUse(session, toolUseId, directory, now))?.agentId : null;
  return agentId ? `agent:${agentId}` : MAIN_AGENT;
}

/**
 * Whether a call is positively the session's main agent's: main, subagent, or unknown.
 * A Codex call is the main agent's when its turn metadata names a thread with no parent and a source other than subagent; a Claude Code call when the hook recorded its tool use without an agent; an Antigravity call when its FIFO ticket names root vs child.
 * Every other call, such as one whose tool use no hook recorded, is unknown, while callAgent still counts it as the main agent's for run attribution.
 */
export async function callAgentRole(meta: any, { session = claimHolder(), directory = callAgentDirectory(), ticket = currentAntigravityCallTicket(), now = Date.now() }: any = {}) {
  if (ticket) return ticket.isSubagent ? "subagent" : "main";
  const turn = codexTurnMetadata(meta);
  if (turn) {
    if (text(turn.parent_thread_id) || turn.thread_source === "subagent") return "subagent";
    return text(turn.thread_id) ? "main" : "unknown";
  }
  if (text(meta?.threadId)) return "unknown";
  const toolUseId = text(meta?.["claudecode/toolUseId"]);
  const use = toolUseId ? await recordedUse(session, toolUseId, directory, now) : null;
  if (!use) return "unknown";
  return use.agentId ? "subagent" : "main";
}

/**
 * Whether Prism's Claude Code PreToolUse hook recorded the call's tool use for the call's claim holder less than 24 hours ago, whether the main agent's or a sub-agent's,
 * so the call positively runs in Claude Code; a tool use id that no hook recorded, as a script's own Prism server sends, names nothing.
 */
export async function toolUseRecorded(meta: any, { session = claimHolder(), directory = callAgentDirectory(), now = Date.now() }: any = {}) {
  const toolUseId = text(meta?.["claudecode/toolUseId"]);
  return toolUseId ? (await recordedUse(session, toolUseId, directory, now)) !== null : false;
}

/** Run one tool call as its agent, so every step of the call reads the same agent. */
export const withCallAgent = (agent: any, run: any) => current.run(agent, run);
export const currentCallAgent = () => current.getStore() ?? MAIN_AGENT;
