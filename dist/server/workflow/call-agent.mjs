// Generated from src/server/workflow/call-agent.mts by scripts/native-build/compile.mjs.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { open, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepareDirectory, reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { renameWhenFree } from "./artifact-store.mjs";
import { claimHolder } from "./slice-claims.mjs";
import { codexTurnMetadata } from "./codex-turn-metadata.mjs";
import { parseStoreJson } from "./store-json.mjs";
const DIRECTORY = "call-agents";
const ANTIGRAVITY_CALLS_DIRECTORY = "antigravity-calls";
const ANTIGRAVITY_LINKS_DIRECTORY = "antigravity-links";
const CALL_AGENT_TTL_MS = 24 * 60 * 6e4;
const ANTIGRAVITY_TICKET_TTL_MS = 3e4;
const ANTIGRAVITY_LINK_TTL_MS = 24 * 60 * 6e4;
const ANTIGRAVITY_PENDING_TTL_MS = 6e4;
const TRANSCRIPT_TAIL_BYTES = 64 * 1024;
const MAIN_AGENT = "main";
const current = new AsyncLocalStorage();
let ticketSequence = 0;
const antigravityTicketStorage = new AsyncLocalStorage();
const withAntigravityCallTicket = (ticket, run) => antigravityTicketStorage.run(ticket, run);
const currentAntigravityCallTicket = () => antigravityTicketStorage.getStore() ?? null;
const threadAgent = (thread) => `thread:${thread}`;
function callAgentDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), DIRECTORY);
}
function antigravityCallDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), ANTIGRAVITY_CALLS_DIRECTORY);
}
function antigravityLinkDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), ANTIGRAVITY_LINKS_DIRECTORY);
}
const recordFile = (directory, session, toolUseId) => path.join(directory, `${createHash("sha256").update(`${session}\0${toolUseId}`, "utf8").digest("hex").slice(0, 32)}.json`);
const text = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
async function removeExpired(directory, now, ttlMs = CALL_AGENT_TTL_MS) {
  for (const name of await readdir(directory).catch(() => [])) {
    const file = path.join(directory, name);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && now - info.mtimeMs > ttlMs) await rm(file, { force: true }).catch(() => {
    });
  }
}
function parseArgumentsObject(raw) {
  if (isPlainObject(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = parseStoreJson(raw);
      if (isPlainObject(parsed)) return parsed;
    } catch {
    }
  }
  return {};
}
function parseStrictArgumentsObject(raw) {
  if (raw === void 0 || raw === null) return {};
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
function unwrapAntigravityPrismTool(toolName, args) {
  if (toolName === "call_mcp_tool") {
    const payload = parseStrictArgumentsObject(args);
    if (!payload) return null;
    const serverName = text(payload.ServerName ?? payload.serverName ?? payload.server_name);
    const rawTool = Object.hasOwn(payload, "ToolName") ? payload.ToolName : Object.hasOwn(payload, "toolName") ? payload.toolName : payload.tool_name;
    const targetTool = text(rawTool);
    const isPrismServer = serverName === "prism_prism-review" || serverName === "prism-review" || Boolean(serverName && /(?:^|[_:-])prism-review$/.test(serverName));
    if (!isPrismServer || !targetTool) return null;
    const hasInner = Object.hasOwn(payload, "Arguments") || Object.hasOwn(payload, "arguments") || Object.hasOwn(payload, "args");
    const rawInner = Object.hasOwn(payload, "Arguments") ? payload.Arguments : Object.hasOwn(payload, "arguments") ? payload.arguments : payload.args;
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
function canonicalJson(value) {
  if (value === void 0) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry === void 0 || typeof entry === "function" || typeof entry === "symbol" ? null : entry)).join(",")}]`;
  }
  if (typeof value.toJSON === "function") return canonicalJson(value.toJSON());
  const keys = Object.keys(value).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const pairs = [];
  for (const key of keys) {
    const entry = value[key];
    if (entry === void 0 || typeof entry === "function" || typeof entry === "symbol") continue;
    pairs.push(`${JSON.stringify(key)}:${canonicalJson(entry)}`);
  }
  return `{${pairs.join(",")}}`;
}
function antigravityCallDigest(toolName, args) {
  const normalizedArgs = parseArgumentsObject(args);
  return createHash("sha256").update(`${toolName}\0${canonicalJson(normalizedArgs)}`, "utf8").digest("hex");
}
const linkFile = (directory, childId) => path.join(directory, `${createHash("sha256").update(childId, "utf8").digest("hex").slice(0, 32)}.json`);
async function recordAntigravityLink({
  childConversationId,
  parentConversationId,
  directory = antigravityLinkDirectory(),
  now = Date.now()
}) {
  const child = text(childConversationId);
  const parent = text(parentConversationId);
  if (!child || !parent || child === parent) return false;
  await prepareDirectory(directory);
  await removeExpired(directory, now, ANTIGRAVITY_LINK_TTL_MS);
  const file = linkFile(directory, child);
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ childConversationId: child, parentConversationId: parent, at: new Date(now).toISOString() })}
`, { mode: 384 });
  try {
    await renameWhenFree(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
  return true;
}
async function resolveAntigravityRoot(conversationId, { directory = antigravityLinkDirectory(), now = Date.now() } = {}) {
  const start = text(conversationId);
  if (!start) return { rootConversationId: "", isSubagent: false };
  let currentId = start;
  const seen = /* @__PURE__ */ new Set([start]);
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
async function normalizeWorkspaces(workspacePaths) {
  if (!Array.isArray(workspacePaths)) return [];
  const resolved = await Promise.all(
    workspacePaths.filter((entry) => typeof entry === "string" && Boolean(entry.trim())).map((entry) => realpath(entry).catch(() => path.resolve(entry)))
  );
  return [...new Set(resolved)];
}
async function recordPendingAntigravitySpawn({
  parentConversationId,
  workspacePaths,
  directory = antigravityLinkDirectory(),
  now = Date.now()
}) {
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
  await writeFile(temporary, `${JSON.stringify({ parentConversationId: parent, workspaces, issuedAt: now })}
`, { mode: 384 });
  try {
    await renameWhenFree(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
  return true;
}
async function resolvePendingAntigravitySpawn({
  childConversationId,
  workspacePaths,
  directory = antigravityLinkDirectory(),
  now = Date.now()
}) {
  const child = text(childConversationId);
  if (!child) return { rootConversationId: "", isSubagent: false };
  const existing = await resolveAntigravityRoot(child, { directory, now });
  if (existing.isSubagent) return existing;
  const pendingDir = path.join(directory, "pending");
  const names = (await readdir(pendingDir).catch(() => [])).filter((name) => /^\d+-\d+-\d+-[0-9a-f]+\.json$/.test(name)).sort();
  if (!names.length) return existing;
  const childWorkspaces = new Set(await normalizeWorkspaces(workspacePaths));
  for (const name of names) {
    const pendingFile = path.join(pendingDir, name);
    const info = await stat(pendingFile).catch(() => null);
    if (!info || now - info.mtimeMs > ANTIGRAVITY_PENDING_TTL_MS) {
      await rm(pendingFile, { force: true }).catch(() => {
      });
      await rm(`${pendingFile}.claim`, { force: true }).catch(() => {
      });
      continue;
    }
    let payload = null;
    try {
      const raw = await readFile(pendingFile, "utf8");
      payload = raw ? parseStoreJson(raw) : null;
    } catch {
      continue;
    }
    if (!payload || typeof payload.issuedAt !== "number" || now - payload.issuedAt > ANTIGRAVITY_PENDING_TTL_MS) {
      await rm(pendingFile, { force: true }).catch(() => {
      });
      continue;
    }
    const parent = text(payload.parentConversationId);
    if (!parent || parent === child) continue;
    const parentWorkspaces = Array.isArray(payload.workspaces) ? payload.workspaces : [];
    const matchesWorkspace = childWorkspaces.size === 0 || parentWorkspaces.length === 0 || parentWorkspaces.some((w) => childWorkspaces.has(w));
    if (!matchesWorkspace) continue;
    const claimFile = `${pendingFile}.claim`;
    let ownsClaim = false;
    try {
      await writeFile(claimFile, `${JSON.stringify({ childConversationId: child, issuedAt: now })}
`, { flag: "wx", mode: 384 });
      ownsClaim = true;
    } catch (error) {
      if (error?.code !== "EEXIST") continue;
      let claim = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const raw = await readFile(claimFile, "utf8");
          if (raw) {
            claim = parseStoreJson(raw);
            break;
          }
        } catch {
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (claim?.childConversationId !== child) continue;
    }
    if (ownsClaim) {
      await recordAntigravityLink({ childConversationId: child, parentConversationId: parent, directory, now });
      await rm(pendingFile, { force: true }).catch(() => {
      });
    } else {
      await recordAntigravityLink({ childConversationId: child, parentConversationId: parent, directory, now });
    }
    return resolveAntigravityRoot(child, { directory, now });
  }
  return existing;
}
function collectCandidateConversationIds(node, out, depth = 0) {
  if (depth > 8 || node === null || node === void 0) return;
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
    for (const [key, value] of Object.entries(node)) {
      if (["subagentConversationId", "childConversationId", "spawnedConversationId", "conversationId", "conversation_id"].includes(key) && typeof value === "string" && value.trim()) {
        out.push(value.trim());
      } else {
        collectCandidateConversationIds(value, out, depth + 1);
      }
    }
  }
}
async function extractSpawnedSubagentIdsFromTranscript(transcriptPath, toolCallId) {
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
    await handle?.close().catch(() => {
    });
  }
  const targetCallId = text(toolCallId);
  const prioritized = [];
  const fallback = [];
  for (const rawLine of tail.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed = null;
    try {
      parsed = parseStoreJson(line);
    } catch {
      continue;
    }
    const lineIds = [];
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
async function issueAntigravityCallTicket({
  conversationId,
  toolName,
  args,
  modelName = null,
  cwd = null,
  workspacePaths = [],
  callDirectory = antigravityCallDirectory(),
  linkDirectory = antigravityLinkDirectory(),
  now = Date.now()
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
  const ticket = {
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
  await writeFile(temporary, `${JSON.stringify(ticket)}
`, { mode: 384 });
  try {
    await renameWhenFree(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
  return { digest, ticket };
}
const lastClaims = /* @__PURE__ */ new Map();
async function claimAntigravityCallTicket({
  toolName,
  args,
  callDirectory = antigravityCallDirectory(),
  now = Date.now()
}) {
  const name = text(toolName);
  if (!name) return null;
  const bucket = path.join(callDirectory, antigravityCallDigest(name, args));
  const claim = (lastClaims.get(bucket) ?? Promise.resolve()).then(() => claimOldestTicket(bucket, now));
  const settled = claim.catch(() => {
  });
  lastClaims.set(bucket, settled);
  try {
    return await claim;
  } finally {
    if (lastClaims.get(bucket) === settled) lastClaims.delete(bucket);
  }
}
async function claimOldestTicket(bucket, now) {
  const names = (await readdir(bucket).catch(() => [])).filter((entry) => /^\d+-\d+-\d+-[0-9a-f]+\.json$/.test(entry)).sort();
  for (const entry of names) {
    const source = path.join(bucket, entry);
    const claimed = path.join(bucket, `${entry}.claimed.${process.pid}.${randomBytes(4).toString("hex")}`);
    try {
      await rename(source, claimed);
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      continue;
    }
    let parsed = null;
    try {
      parsed = parseStoreJson(await readFile(claimed, "utf8"));
    } catch {
      parsed = null;
    } finally {
      await rm(claimed, { force: true }).catch(() => {
      });
    }
    if (parsed && typeof parsed.issuedAt === "number" && now - parsed.issuedAt <= ANTIGRAVITY_TICKET_TTL_MS && text(parsed.conversationId) && text(parsed.rootConversationId)) {
      return {
        conversationId: text(parsed.conversationId),
        rootConversationId: text(parsed.rootConversationId),
        isSubagent: parsed.isSubagent === true,
        modelName: text(parsed.modelName),
        cwd: text(parsed.cwd),
        issuedAt: parsed.issuedAt
      };
    }
  }
  return null;
}
async function recordCallAgent({ session, toolUseId, agentId, directory = callAgentDirectory(), now = Date.now() }) {
  if (!text(session) || !text(toolUseId)) return false;
  await prepareDirectory(directory);
  await removeExpired(directory, now);
  const file = recordFile(directory, session, text(toolUseId));
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ agentId: text(agentId), at: new Date(now).toISOString() })}
`, { mode: 384 });
  try {
    await renameWhenFree(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {
    });
    throw error;
  }
  return true;
}
async function recordedUse(session, toolUseId, directory, now) {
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
async function callAgent(meta, { session = claimHolder(), directory = callAgentDirectory(), ticket = currentAntigravityCallTicket(), now = Date.now() } = {}) {
  if (ticket) return ticket.isSubagent ? `agent:${ticket.conversationId}` : MAIN_AGENT;
  const turn = codexTurnMetadata(meta);
  const thread = text(turn?.thread_id) ?? text(meta?.threadId);
  if (turn && thread && (text(turn.parent_thread_id) || turn.thread_source === "subagent")) return threadAgent(thread);
  if (turn || text(meta?.threadId)) return MAIN_AGENT;
  const toolUseId = text(meta?.["claudecode/toolUseId"]);
  const agentId = toolUseId ? (await recordedUse(session, toolUseId, directory, now))?.agentId : null;
  return agentId ? `agent:${agentId}` : MAIN_AGENT;
}
async function callAgentRole(meta, { session = claimHolder(), directory = callAgentDirectory(), ticket = currentAntigravityCallTicket(), now = Date.now() } = {}) {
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
async function toolUseRecorded(meta, { session = claimHolder(), directory = callAgentDirectory(), now = Date.now() } = {}) {
  const toolUseId = text(meta?.["claudecode/toolUseId"]);
  return toolUseId ? await recordedUse(session, toolUseId, directory, now) !== null : false;
}
const withCallAgent = (agent, run) => current.run(agent, run);
const currentCallAgent = () => current.getStore() ?? MAIN_AGENT;
export {
  ANTIGRAVITY_LINK_TTL_MS,
  ANTIGRAVITY_PENDING_TTL_MS,
  ANTIGRAVITY_TICKET_TTL_MS,
  CALL_AGENT_TTL_MS,
  MAIN_AGENT,
  antigravityCallDigest,
  antigravityCallDirectory,
  antigravityLinkDirectory,
  callAgent,
  callAgentDirectory,
  callAgentRole,
  canonicalJson,
  claimAntigravityCallTicket,
  currentAntigravityCallTicket,
  currentCallAgent,
  extractSpawnedSubagentIdsFromTranscript,
  issueAntigravityCallTicket,
  recordAntigravityLink,
  recordCallAgent,
  recordPendingAntigravitySpawn,
  resolveAntigravityRoot,
  resolvePendingAntigravitySpawn,
  threadAgent,
  toolUseRecorded,
  unwrapAntigravityPrismTool,
  withAntigravityCallTicket,
  withCallAgent
};
