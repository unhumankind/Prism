import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runHookCommand } from "../server/hook-relay.mjs";
import { PLUGIN_ROOT } from "../server/plugin-root.mjs";
import { applicationFolder, lookupDue, readReleaseCheck, releaseSource, releaseUpdatesSetting } from "../server/release-updates.mjs";

// At a turn's start, a session starts the lookup of the newest release when one is due, as a detached release-update command, and goes on
// without waiting for it: the hook never contacts the release host itself, so a slow or unreachable host never delays the person's turn.

/** Starts the detached release-update command of the plugin in `pluginFolder`, which outlives this hook. */
export function startReleaseUpdate(pluginFolder: string = PLUGIN_ROOT, env: NodeJS.ProcessEnv = process.env) {
  const child = spawn(process.execPath, [path.join(pluginFolder, "dist", "server", "cli.mjs"), "release-update"], { cwd: os.tmpdir(), env, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}

/** What the hook writes for one input, which is nothing yet; it starts a lookup when one is due and the setting is not off. */
export async function hookText(input: NodeJS.ReadableStream, { env = process.env, pluginFolder = PLUGIN_ROOT }: { env?: NodeJS.ProcessEnv; pluginFolder?: string } = {}) {
  for await (const _chunk of input) {
    // The input names nothing the lookup needs; it is read so the host's pipe closes.
  }
  try {
    // A process under Node's test runner with no loopback release source has nowhere to look, so it starts nothing.
    if (releaseSource(env) === null) return "";
    const { setting } = await releaseUpdatesSetting(env);
    if (setting === "off") return "";
    if (!lookupDue(await readReleaseCheck(applicationFolder(env)))) return "";
    startReleaseUpdate(pluginFolder, env);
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
