import { createHash, randomBytes } from "node:crypto";
import { readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { prepareDirectory, reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { renameWhenFree } from "../workflow/artifact-store.mjs";
import { hostDefinition } from "./launch-hosts.mjs";

// The harness an agent runs in, taken only from facts Prism checks: Prism's own Claude Code hook saw the call's tool use, Prism's session-facts
// hook saw the call's Codex session, or the server runs in a session Prism launched. The name an MCP client gives itself never names one.
// A claim records the harness by its identifier in Prism's list of hosts, and views name it by the label that list gives it on this machine.
export const HARNESS_PATTERN = /^(claude-code|codex|antigravity|acp-[a-z0-9][a-z0-9-]{0,39})$/;
export const isHarness = (value: unknown): value is string => typeof value === "string" && HARNESS_PATTERN.test(value);

/** The label of a harness identifier in Prism's list of hosts on this machine, or the identifier itself when the list does not name it; null for no harness. */
export function harnessLabel(harness: unknown, env: NodeJS.ProcessEnv = process.env) {
  if (!isHarness(harness)) return null;
  try {
    return hostDefinition(harness, env)?.label ?? (harness === "antigravity" ? "Antigravity" : harness);
  } catch {
    return harness === "antigravity" ? "Antigravity" : harness;
  }
}

/** The one harness that every named fact agrees on, or null when none names one or two name different harnesses. */
export function agreedHarness(facts: readonly (string | null | undefined)[]) {
  const named = new Set(facts.filter(isHarness));
  return named.size === 1 ? [...named][0] : null;
}

// The Codex sessions that Prism's session-facts hook saw, as notes keyed by the session's claim holder in Prism's private review app folder.
const DIRECTORY = "codex-sessions";
export const CODEX_SESSION_TTL_MS = 24 * 60 * 60000;

export function codexSessionDirectory(env = process.env) {
  return path.join(reviewAppDirectory(env), DIRECTORY);
}

const noteFile = (directory: string, holder: string) => path.join(directory, `${createHash("sha256").update(holder, "utf8").digest("hex").slice(0, 32)}.json`);

async function removeExpired(directory: string, now: number) {
  for (const name of await readdir(directory).catch(() => [])) {
    const file = path.join(directory, name);
    const info = await stat(file).catch(() => null);
    if (info && now - info.mtimeMs > CODEX_SESSION_TTL_MS) await rm(file, { force: true }).catch(() => {});
  }
}

/** Note that the session-facts hook captured a Codex hook input of the session that a claim holder names; a missing holder writes nothing. */
export async function writeCodexSession({ holder, directory = codexSessionDirectory(), now = Date.now() }: { holder: unknown; directory?: string; now?: number }) {
  if (typeof holder !== "string" || !holder) return false;
  await prepareDirectory(directory);
  await removeExpired(directory, now);
  const file = noteFile(directory, holder);
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ at: new Date(now).toISOString() })}\n`, { mode: 0o600 });
  // A server reads the note while a session's hook replaces it, and Windows refuses to replace a file that another process holds open.
  await renameWhenFree(temporary, file).catch(async (error) => { await rm(temporary, { force: true }); throw error; });
  return true;
}

/** Whether the session-facts hook saw the Codex session of a claim holder less than 24 hours ago. */
export async function codexSessionSeen(holder: unknown, { directory = codexSessionDirectory(), now = Date.now() }: { directory?: string; now?: number } = {}) {
  if (typeof holder !== "string" || !holder) return false;
  try {
    const info = await stat(noteFile(directory, holder));
    return info.isFile() && now - info.mtimeMs <= CODEX_SESSION_TTL_MS;
  } catch {
    return false;
  }
}
