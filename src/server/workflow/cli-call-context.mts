import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { appendFile, lstat, mkdir, open, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepareDirectory, reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { renameWhenFree } from "./artifact-store.mjs";
import { parseStoreJson } from "./store-json.mjs";

const CLI_CALLS_DIRECTORY = "cli-calls";
const CLI_TARGETS_DIRECTORY = "cli-targets";
export const CLI_CALL_TTL_MS = 60 * 60 * 1000;
export const CLI_TARGET_TTL_MS = 60 * 60 * 1000;
const MAX_TARGET_FILE_BYTES = 256 * 1024;
const PRISM_SHELL_COMMAND = /(?:^|[\s"'`;&|($/\\])(?:prism(?:\.cmd)?|cli\.mjs)(?:[\s"'`;&|)]|$)/;

export interface ActiveCliCallRecord {
  id: string;
  sessionId: string | null;
  agentId: string | null;
  threadId: string | null;
  isSubagent: boolean;
  harness: string | null;
  modelName: string | null;
  cwd: string | null;
  conversationId: string | null;
  rootConversationId: string | null;
  issuedAt: number;
}

export type ActiveCliCallMatch =
  | { kind: "exact"; record: ActiveCliCallRecord }
  | { kind: "shared"; sessionId: string; harness: string | null; role: "main" | "subagent" | "unknown" };

export interface CliCallTargetEntry {
  toolName: string;
  projectRoot: string;
  initiative: string;
  slice: string | null;
  activeSlice: string | null;
  actorRole: string | null;
  at: number;
}

const nonempty = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const isPlainObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const sha256Prefix = (value: string) => createHash("sha256").update(value, "utf8").digest("hex").slice(0, 32);

export function cliCallsDirectory(env: NodeJS.ProcessEnv = process.env) {
  return path.join(reviewAppDirectory(env), CLI_CALLS_DIRECTORY);
}

export function cliTargetsDirectory(env: NodeJS.ProcessEnv = process.env) {
  return path.join(reviewAppDirectory(env), CLI_TARGETS_DIRECTORY);
}

export function isPrismShellCommand(command: unknown): boolean {
  return typeof command === "string" && PRISM_SHELL_COMMAND.test(command);
}

function callRecordFile(directory: string, toolUseId: string) {
  return path.join(directory, `${sha256Prefix(toolUseId)}.json`);
}

function targetRecordFile(directory: string, sessionId: string, toolUseId: string) {
  return path.join(directory, `${sha256Prefix(`${sessionId}\0${toolUseId}`)}.jsonl`);
}

async function removeExpired(directory: string, now: number, ttlMs: number) {
  for (const name of await readdir(directory).catch(() => [] as string[])) {
    const file = path.join(directory, name);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && now - info.mtimeMs > ttlMs) {
      await rm(file, { force: true }).catch(() => {});
    }
  }
}

function parseActiveCliCall(raw: unknown, now: number): ActiveCliCallRecord | null {
  if (!isPlainObject(raw)) return null;
  const id = nonempty(raw.id);
  const issuedAt = typeof raw.issuedAt === "number" && Number.isFinite(raw.issuedAt) ? raw.issuedAt : null;
  if (!id || issuedAt === null || now - issuedAt > CLI_CALL_TTL_MS) return null;
  return {
    id,
    sessionId: nonempty(raw.sessionId),
    agentId: nonempty(raw.agentId),
    threadId: nonempty(raw.threadId),
    isSubagent: raw.isSubagent === true,
    harness: nonempty(raw.harness),
    modelName: nonempty(raw.modelName),
    cwd: nonempty(raw.cwd),
    conversationId: nonempty(raw.conversationId),
    rootConversationId: nonempty(raw.rootConversationId),
    issuedAt
  };
}

export async function recordActiveCliCall({
  sessionId = null,
  agentId = null,
  threadId = null,
  isSubagent = false,
  harness = null,
  modelName = null,
  cwd = null,
  toolUseId,
  conversationId = null,
  rootConversationId = null,
  directory = cliCallsDirectory(),
  now = Date.now()
}: {
  sessionId?: unknown;
  agentId?: unknown;
  threadId?: unknown;
  isSubagent?: unknown;
  harness?: unknown;
  modelName?: unknown;
  cwd?: unknown;
  toolUseId: unknown;
  conversationId?: unknown;
  rootConversationId?: unknown;
  directory?: string;
  now?: number;
}) {
  const id = nonempty(toolUseId);
  if (!id) return false;
  await prepareDirectory(directory);
  await removeExpired(directory, now, CLI_CALL_TTL_MS);
  const record: ActiveCliCallRecord = {
    id,
    sessionId: nonempty(sessionId),
    agentId: nonempty(agentId),
    threadId: nonempty(threadId),
    isSubagent: isSubagent === true,
    harness: nonempty(harness),
    modelName: nonempty(modelName),
    cwd: nonempty(cwd),
    conversationId: nonempty(conversationId),
    rootConversationId: nonempty(rootConversationId),
    issuedAt: now
  };
  const file = callRecordFile(directory, id);
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  try {
    await renameWhenFree(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return true;
}

export async function clearActiveCliCall({
  toolUseId,
  directory = cliCallsDirectory()
}: {
  toolUseId: unknown;
  directory?: string;
}) {
  const id = nonempty(toolUseId);
  if (!id) return false;
  await rm(callRecordFile(directory, id), { force: true }).catch(() => {});
  return true;
}

export async function readActiveCliCallById({
  id,
  directory = cliCallsDirectory(),
  now = Date.now()
}: {
  id: unknown;
  directory?: string;
  now?: number;
}): Promise<ActiveCliCallRecord | null> {
  const key = nonempty(id);
  if (!key) return null;
  const file = callRecordFile(directory, key);
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || now - info.mtimeMs > CLI_CALL_TTL_MS) return null;
    const parsed = parseActiveCliCall(parseStoreJson(await readFile(file, "utf8")), now);
    if (!parsed || parsed.id !== key) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function normalizeDir(target: string) {
  const resolved = await realpath(target).catch(() => path.resolve(target));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isSameOrNested(a: string, b: string) {
  const relAB = path.relative(a, b);
  const relBA = path.relative(b, a);
  const within = (rel: string) => rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  return within(relAB) || within(relBA);
}

export async function findActiveCliCall({
  sessionId = null,
  cwd = null,
  directory = cliCallsDirectory(),
  now = Date.now()
}: {
  sessionId?: unknown;
  cwd?: unknown;
  directory?: string;
  now?: number;
} = {}): Promise<ActiveCliCallMatch | null> {
  const names = await readdir(directory).catch(() => [] as string[]);
  const jsonNames = names.filter((name) => /^[0-9a-f]{32}\.json$/.test(name));
  if (!jsonNames.length) return null;

  const live: ActiveCliCallRecord[] = [];
  for (const name of jsonNames) {
    const file = path.join(directory, name);
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || now - info.mtimeMs > CLI_CALL_TTL_MS) continue;
      const parsed = parseActiveCliCall(parseStoreJson(await readFile(file, "utf8")), now);
      if (parsed) live.push(parsed);
    } catch {
    }
  }
  if (!live.length) return null;

  const wantedSession = nonempty(sessionId);
  const wantedCwd = nonempty(cwd);
  let matches: ActiveCliCallRecord[] = [];
  if (wantedSession) {
    matches = live.filter((record) => record.sessionId === wantedSession || record.rootConversationId === wantedSession);
  } else if (wantedCwd) {
    const normalizedCwd = await normalizeDir(wantedCwd);
    for (const record of live) {
      if (!record.cwd) continue;
      const recordCwd = await normalizeDir(record.cwd);
      if (isSameOrNested(recordCwd, normalizedCwd)) matches.push(record);
    }
  }

  if (matches.length === 1) {
    return { kind: "exact", record: matches[0] };
  }
  if (matches.length > 1) {
    const sessions = new Set(matches.map((record) => record.sessionId ?? record.rootConversationId).filter(Boolean));
    const harnesses = new Set(matches.map((record) => record.harness));
    if (sessions.size === 1 && harnesses.size === 1) {
      const [sharedSession] = [...sessions] as [string];
      const [sharedHarness] = [...harnesses];
      const allSubagents = matches.every((record) => record.isSubagent === true);
      const allMain = matches.every((record) => record.isSubagent === false);
      return {
        kind: "shared",
        sessionId: sharedSession,
        harness: sharedHarness,
        role: allSubagents ? "subagent" : allMain ? "main" : "unknown"
      };
    }
  }
  return null;
}

export async function recordCliCallTarget({
  sessionId,
  toolUseId,
  toolName,
  argumentsValue,
  projectRoot,
  directory = cliTargetsDirectory(),
  now = Date.now()
}: {
  sessionId: unknown;
  toolUseId: unknown;
  toolName: unknown;
  argumentsValue: unknown;
  projectRoot: unknown;
  directory?: string;
  now?: number;
}) {
  const sid = nonempty(sessionId);
  const tid = nonempty(toolUseId);
  const name = nonempty(toolName);
  const root = nonempty(projectRoot);
  if (!sid || !tid || !name || !root || !isPlainObject(argumentsValue)) return false;
  const initiative = nonempty(argumentsValue.initiative);
  if (!initiative) return false;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await removeExpired(directory, now, CLI_TARGET_TTL_MS);
  const actorRole = isPlainObject(argumentsValue.actor) ? nonempty(argumentsValue.actor.role) : null;
  const entry: CliCallTargetEntry = {
    toolName: name,
    projectRoot: root,
    initiative,
    slice: nonempty(argumentsValue.slice),
    activeSlice: nonempty(argumentsValue.activeSlice),
    actorRole,
    at: now
  };
  const file = targetRecordFile(directory, sid, tid);
  await appendFile(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  return true;
}

export async function consumeCliCallTargets({
  sessionId,
  toolUseId,
  directory = cliTargetsDirectory(),
  now = Date.now()
}: {
  sessionId: unknown;
  toolUseId: unknown;
  directory?: string;
  now?: number;
}): Promise<CliCallTargetEntry[]> {
  const sid = nonempty(sessionId);
  const tid = nonempty(toolUseId);
  if (!sid || !tid) return [];
  const file = targetRecordFile(directory, sid, tid);
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return [];
  }
  let text = "";
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_TARGET_FILE_BYTES || now - info.mtimeMs > CLI_TARGET_TTL_MS) {
      return [];
    }
    text = await handle.readFile({ encoding: "utf8" });
  } catch {
    return [];
  } finally {
    await handle.close().catch(() => {});
    await rm(file, { force: true }).catch(() => {});
  }
  const entries: CliCallTargetEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = parseStoreJson(trimmed);
      if (
        isPlainObject(parsed)
        && nonempty(parsed.toolName)
        && nonempty(parsed.projectRoot)
        && nonempty(parsed.initiative)
      ) {
        entries.push({
          toolName: nonempty(parsed.toolName)!,
          projectRoot: nonempty(parsed.projectRoot)!,
          initiative: nonempty(parsed.initiative)!,
          slice: nonempty(parsed.slice),
          activeSlice: nonempty(parsed.activeSlice),
          actorRole: nonempty(parsed.actorRole),
          at: typeof parsed.at === "number" && Number.isFinite(parsed.at) ? parsed.at : now
        });
      }
    } catch {
    }
  }
  return entries;
}
