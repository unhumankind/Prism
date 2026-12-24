import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runHookCommand } from "../server/hook-relay.mjs";
import { PLUGIN_ROOT, pluginVersion } from "../server/plugin-root.mjs";
import { applicationFolder, declinedRelease, desktopRunsServer, installOf, installTarget, isStable, lookupDue, newerRelease, readReleaseCheck, releaseSource, releaseUpdatesSetting } from "../server/release-updates.mjs";
import { writeAtomically } from "../server/workflow/artifact-store.mjs";

// At a turn's start, a session starts the release-update command when a lookup is due, or when updates are automatic and a newer release
// still waits to be installed into its harness, as a detached command, and goes on without waiting for it: the hook never contacts the
// release host and never runs a harness's program itself, so a slow host or a slow install never delays the person's turn. From what the
// last lookup recorded, it tells its session once of a newer release that it does not install, and of an install that failed, except while
// the desktop app runs the personal server.

const TOLD_FILE = "release-told.json";
// How long, and for how many sessions, the record of what each session heard is kept.
const TOLD_DAYS = 30;
const TOLD_SESSIONS = 1000;

/** Starts the detached release-update command of the plugin in `pluginFolder`, which outlives this hook. */
export function startReleaseUpdate(pluginFolder: string = PLUGIN_ROOT, env: NodeJS.ProcessEnv = process.env) {
  const child = spawn(process.execPath, [path.join(pluginFolder, "dist", "server", "cli.mjs"), "release-update"], { cwd: os.tmpdir(), env, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

function sessionOf(text: string) {
  try {
    const value = JSON.parse(text);
    return typeof value?.session_id === "string" && value.session_id ? value.session_id : null;
  } catch {
    return null;
  }
}

/** The sentences each session already heard, by session, with when it last heard one. */
async function readTold(directory: string): Promise<Record<string, { at: string; told: string[] }>> {
  try {
    const value = JSON.parse(await readFile(path.join(directory, TOLD_FILE), "utf8"));
    if (!isObject(value) || value.schemaVersion !== 1 || !isObject(value.sessions)) return {};
    const sessions: Record<string, { at: string; told: string[] }> = {};
    for (const [id, entry] of Object.entries(value.sessions)) {
      if (isObject(entry) && typeof entry.at === "string" && Array.isArray(entry.told)) sessions[id] = { at: entry.at, told: entry.told.filter((item: unknown) => typeof item === "string") };
    }
    return sessions;
  } catch {
    return {};
  }
}

// Records that a session heard the sentences, dropping sessions that heard nothing for TOLD_DAYS and keeping the newest TOLD_SESSIONS.
async function recordTold(directory: string, session: string, sentences: string[], now: Date) {
  const sessions = await readTold(directory);
  sessions[session] = { at: now.toISOString(), told: [...(sessions[session]?.told ?? []), ...sentences] };
  const kept = Object.entries(sessions)
    .filter(([, entry]) => now.getTime() - Date.parse(entry.at) <= TOLD_DAYS * 24 * 3600 * 1000)
    .sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, TOLD_SESSIONS);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeAtomically(path.join(directory, TOLD_FILE), `${JSON.stringify({ schemaVersion: 1, sessions: Object.fromEntries(kept) }, null, 2)}\n`, { mode: 0o600 });
}

/**
 * What the hook writes for one input: a context line for each release sentence its session has not heard yet. It starts the release-update
 * command when the setting is not off and a lookup is due, or, under automatic, when a newer release has no install recorded for its harness.
 */
export async function hookText(input: NodeJS.ReadableStream, { env = process.env, pluginFolder = PLUGIN_ROOT, running = pluginVersion(), now = () => new Date() }: { env?: NodeJS.ProcessEnv; pluginFolder?: string; running?: string | null; now?: () => Date } = {}) {
  let text = "";
  for await (const chunk of input) text += chunk;
  try {
    // A process under Node's test runner with no loopback release source has nowhere to look, so it starts nothing.
    if (releaseSource(env) === null) return "";
    const { setting } = await releaseUpdatesSetting(env);
    if (setting === "off") return "";
    const directory = applicationFolder(env);
    const record = await readReleaseCheck(directory);
    // A preview leaves releases alone: it installs nothing and hears nothing of them, though the lookup still serves the review app.
    const stable = isStable(running);
    const found = stable ? newerRelease({ latest: record?.latest ?? null, running, declined: await declinedRelease(directory) }) : null;
    // While the desktop app runs the personal server, its Settings names the steps that update the app, so the session hears nothing of a
    // newer release and no install waits; only a due lookup starts the command, which serves the review app.
    const newer = found !== null && await desktopRunsServer(directory) ? null : found;
    const sentences: string[] = [];
    let waiting = false;
    if (newer !== null && setting === "tell-me") {
      sentences.push(`Prism release ${newer} is available, and this session runs release ${running}. Update every harness from Settings in Prism's review app, or set your personal setting releaseUpdates to automatic.`);
    } else if (newer !== null && setting === "automatic") {
      const target = await installTarget(pluginFolder, env);
      if (target.reason !== null || target.harness === null) {
        sentences.push(`Prism release ${newer} is available, and this session runs release ${running}, but Prism cannot install it into this harness, because ${target.reason}. Install release ${newer} of the Prism plugin with this harness's own plugin commands, then start a new session.`);
      } else {
        const install = installOf(record, target.harness.id);
        if (install?.release === newer && install.outcome === "failed") sentences.push(`Prism could not install release ${newer} into ${target.harness.name}: ${install.failure ?? "the install failed"}.`);
        waiting = install?.release !== newer;
      }
    }
    if (lookupDue(record, now()) || waiting) startReleaseUpdate(pluginFolder, env);
    const session = sessionOf(text);
    if (session === null || !sentences.length) return "";
    const heard = (await readTold(directory))[session]?.told ?? [];
    const fresh = sentences.filter((item) => !heard.includes(item));
    if (!fresh.length) return "";
    await recordTold(directory, session, fresh, now());
    return `${JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: fresh.join("\n") } })}\n`;
  } catch {
    // A hook never stops the person's turn; the next turn tries again.
  }
  return "";
}

async function main(input: NodeJS.ReadableStream) {
  const text = await hookText(input);
  if (text) process.stdout.write(text);
}

const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] && modulePath === path.resolve(process.argv[1])) {
  await runHookCommand("keep-release-current", main);
}
