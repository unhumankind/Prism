import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { inPreview, previewFolder } from "./channel.mjs";
import { ChannelRefusal, PREVIEW_REPOSITORY, readPreview, type ReadyPreview } from "./channel-github.mjs";
import {
  claudePlugins,
  codexMarketplaceRoot,
  codexPlugin,
  findHarnesses,
  harnessName,
  HarnessFailure,
  mustRun,
  PREVIEW_MARKETPLACE,
  PREVIEW_PLUGIN,
  replaceFile,
  setCodexEnabled,
  STABLE_PLUGIN,
  type Harness,
  type HarnessKey
} from "./channel-harnesses.mjs";
import { prepareStores, StoreFailure } from "./channel-stores.mjs";
import { PLUGIN_ROOT, pluginVersion } from "./plugin-root.mjs";
import { sleep } from "./relay-connection.mjs";
import { prepareDirectory, readDiscovery, stableReviewAppDirectory } from "./review/review-app-discovery.mjs";
import { controlRequest } from "./review/review-app-client.mjs";
import { readServerSettings } from "./workflow/personal-settings.mjs";

// `prism channel pr <N>` and `prism channel stable`: the stable plugin moves Claude Code and Codex onto the ready preview of a pull request,
// with each store's restore point and preview branch made first, and back. A session that runs keeps the plugin it started with, so
// both commands end by saying that only new sessions move.

export const CHANNEL_USAGE =
  "Usage: prism channel pr <number>\n" +
  "       prism channel stable\n\n" +
  "channel pr <number> moves Claude Code and Codex onto the preview of that pull request of unhumankind/Prism, once its preview has built.\n" +
  "channel stable moves them back to this stable Prism.\n" +
  "Run either from the stable Prism; sessions that run keep their plugin until they end.\n";

const RECORD_FILE = "preview-switch.json";
const CATALOG_FOLDER = "prism-preview";
const CATALOGS = [[".claude-plugin", "marketplace.json"], [".agents", "plugins", "marketplace.json"]];
const HEALTH_TIMEOUT_MS = 2000;
const STOP_MARGIN_MS = 15 * 1000;
const POLL_MS = 100;

/** What a switch writes beside the stable app folder so that `channel stable` knows what it changed. */
interface SwitchRecord {
  schemaVersion: 1;
  pullRequest: number;
  version: string;
  commit: string;
  harnesses: Partial<Record<HarnessKey, { stableDisabled: boolean }>>;
}

type Printer = (line: string) => void;

const recordFile = (directory: string) => path.join(directory, RECORD_FILE);

async function readRecord(directory: string): Promise<SwitchRecord | null> {
  try {
    const value = JSON.parse(await readFile(recordFile(directory), "utf8"));
    return value && typeof value === "object" && value.harnesses && typeof value.harnesses === "object" ? value : null;
  } catch {
    return null;
  }
}

/** Writes the preview catalogs: the plugin's own catalogs named prism-preview, their one entry pinned to preview/pr-<N> at the commit. */
export async function writePreviewCatalog(directory: string, pluginRoot: string, pullRequest: number, sha: string) {
  const ref = `preview/pr-${pullRequest}`;
  const sources: Record<string, unknown> = {
    ".claude-plugin": { source: "github", repo: PREVIEW_REPOSITORY, ref, sha },
    ".agents": { source: "url", url: `https://github.com/${PREVIEW_REPOSITORY}.git`, ref, sha }
  };
  const texts = await Promise.all(CATALOGS.map(async (catalog) => {
    const marketplace = JSON.parse(await readFile(path.join(pluginRoot, ...catalog), "utf8"));
    if (marketplace.plugins?.length !== 1) throw new Error(`${catalog.join("/")} of this Prism must list exactly one plugin.`);
    marketplace.name = CATALOG_FOLDER;
    marketplace.plugins[0].source = sources[catalog[0]];
    return `${JSON.stringify(marketplace, null, 2)}\n`;
  }));
  await rm(directory, { recursive: true, force: true });
  for (const [index, catalog] of CATALOGS.entries()) {
    await mkdir(path.dirname(path.join(directory, ...catalog)), { recursive: true });
    await writeFile(path.join(directory, ...catalog), texts[index]);
  }
  return directory;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/**
 * Asks the personal server of the preview app folder to shut down unless it runs keep, and waits until it has stopped, for at most its
 * drain time and 15 seconds; answers the release it ran, or null when none answered or it runs keep, and throws when it does not stop.
 */
async function stopPreviewServer(stableDirectory: string, keep: string | null) {
  const directory = previewFolder(stableDirectory);
  const discovery = await readDiscovery(directory);
  if (!discovery) return null;
  const health = await controlRequest(discovery, "GET", "/control/health", undefined, HEALTH_TIMEOUT_MS).catch(() => null);
  if (!health) return null;
  const release = String(health.pluginVersion ?? discovery.pluginVersion ?? "unknown");
  if (keep !== null && release === keep) return null;
  const stopMs = (await readServerSettings({ directory })).drainSeconds * 1000 + STOP_MARGIN_MS;
  await controlRequest(discovery, "POST", "/control/shutdown", { handoff: false }, HEALTH_TIMEOUT_MS).catch(() => null);
  const stopped = async () => {
    const current = await readDiscovery(directory);
    return !alive(discovery.pid) || current?.controlToken !== discovery.controlToken;
  };
  const deadline = Date.now() + stopMs;
  while (!(await stopped()) && Date.now() < deadline) await sleep(POLL_MS);
  if (!(await stopped())) throw new ChannelRefusal(`the preview's personal Prism server of release ${release} did not stop within ${stopMs / 1000} seconds`);
  return release;
}

/** The outcome of moving one harness: moved with whether its stable plugin is disabled by a switch, or failed with the reason. */
type Moved = { key: HarnessKey; moved: true; stableDisabled: boolean; line: string } | { key: HarnessKey; moved: false; line: string };

async function claudeToPreview(harness: Harness, catalog: string, preview: ReadyPreview, earlier: boolean, env: NodeJS.ProcessEnv): Promise<Moved> {
  const before = await claudePlugins(harness, env);
  let disabled = false;
  try {
    await mustRun(harness, ["plugin", "marketplace", "add", catalog, "--json"], env);
    await mustRun(harness, ["plugin", "marketplace", "update", PREVIEW_MARKETPLACE, "--json"], env);
    if (before.stable.installed && before.stable.enabled) {
      await mustRun(harness, ["plugin", "disable", STABLE_PLUGIN, "--scope", "user", "--json"], env);
      disabled = true;
    }
    await mustRun(harness, ["plugin", before.preview.installed ? "update" : "install", PREVIEW_PLUGIN, "--scope", "user", "--json"], env);
    if (before.preview.installed && !before.preview.enabled) await mustRun(harness, ["plugin", "enable", PREVIEW_PLUGIN, "--scope", "user", "--json"], env);
  } catch (error) {
    if (!(error instanceof HarnessFailure) || !disabled) throw error;
    // The stable plugin comes back, alone, so the harness ends with exactly one Prism enabled.
    const after = await claudePlugins(harness, env).catch(() => null);
    if (after?.preview.installed) await mustRun(harness, ["plugin", "uninstall", PREVIEW_PLUGIN, "--scope", "user", "--json"], env).catch(() => {});
    await mustRun(harness, ["plugin", "enable", STABLE_PLUGIN, "--scope", "user", "--json"], env);
    throw new HarnessFailure(`${error.message}; stable Prism is enabled again`);
  }
  const stableDisabled = disabled || (earlier && before.stable.installed && !before.stable.enabled);
  return { key: harness.key, moved: true, stableDisabled, line: `Claude Code: installed Prism ${preview.version} from ${PREVIEW_MARKETPLACE}${disabled ? " and disabled stable Prism" : ""}.` };
}

async function codexToPreview(harness: Harness, catalog: string, preview: ReadyPreview, earlier: boolean, env: NodeJS.ProcessEnv): Promise<Moved> {
  const stable = await codexPlugin(harness, "prism", env);
  const root = await codexMarketplaceRoot(harness, PREVIEW_MARKETPLACE, env);
  let disabled = false;
  try {
    if (root !== null && path.resolve(root) !== path.resolve(catalog)) await mustRun(harness, ["plugin", "marketplace", "remove", PREVIEW_MARKETPLACE], env);
    await mustRun(harness, ["plugin", "marketplace", "add", catalog, "--json"], env);
    if (stable.installed && stable.enabled) {
      await setCodexEnabled(STABLE_PLUGIN, false, env);
      disabled = true;
    }
    await mustRun(harness, ["plugin", "add", PREVIEW_PLUGIN, "--json"], env);
    const added = await codexPlugin(harness, PREVIEW_MARKETPLACE, env);
    if (added.installed && !added.enabled) await setCodexEnabled(PREVIEW_PLUGIN, true, env);
  } catch (error) {
    if (!(error instanceof HarnessFailure) || !disabled) throw error;
    const after = await codexPlugin(harness, PREVIEW_MARKETPLACE, env).catch(() => null);
    if (after?.installed) await mustRun(harness, ["plugin", "remove", PREVIEW_PLUGIN, "--json"], env).catch(() => {});
    await setCodexEnabled(STABLE_PLUGIN, true, env);
    throw new HarnessFailure(`${error.message}; stable Prism is enabled again`);
  }
  const stableDisabled = disabled || (earlier && stable.installed && !stable.enabled);
  return { key: harness.key, moved: true, stableDisabled, line: `Codex: installed Prism ${preview.version} from ${PREVIEW_MARKETPLACE}${disabled ? " and disabled stable Prism" : ""}.` };
}

async function moveHarness(harness: Harness, run: () => Promise<Moved>): Promise<Moved> {
  try {
    return await run();
  } catch (error) {
    return { key: harness.key, moved: false, line: `${harness.name}: the switch failed: ${error?.message ?? error}` };
  }
}

function listed(names: string[]) {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

async function switchToPreview(pullRequest: number, print: Printer, env: NodeJS.ProcessEnv) {
  const preview = await readPreview(pullRequest, env);
  const { found, missing } = findHarnesses(env);
  if (!found.length) throw new ChannelRefusal("Neither Claude Code nor Codex was found on PATH, so nothing was changed.");
  const stable = stableReviewAppDirectory(env);
  await stopPreviewServer(stable, preview.version);
  try {
    for (const { store, outcome } of await prepareStores(stable, pullRequest)) print(`Store ${store}: ${outcome === "kept" ? "kept its preview clone" : "tagged a restore point and started the preview branch"}.`);
  } catch (error) {
    if (error instanceof StoreFailure) throw new ChannelRefusal(`${error.message}\nNo harness was changed.`);
    throw error;
  }
  await prepareDirectory(stable);
  const catalog = await writePreviewCatalog(path.join(stable, CATALOG_FOLDER), PLUGIN_ROOT, pullRequest, preview.commit);
  const earlier = await readRecord(stable);
  const results: Moved[] = [];
  for (const harness of found) {
    const wasDisabled = earlier?.harnesses?.[harness.key]?.stableDisabled === true;
    results.push(await moveHarness(harness, () => (harness.key === "claude-code" ? claudeToPreview : codexToPreview)(harness, catalog, preview, wasDisabled, env)));
  }
  for (const result of results) print(result.line);
  for (const entry of missing) print(`${entry.name} was not found.`);
  const moved = results.filter((result): result is Extract<Moved, { moved: true }> => result.moved);
  if (moved.length) {
    const record: SwitchRecord = {
      schemaVersion: 1,
      pullRequest,
      version: preview.version,
      commit: preview.commit,
      harnesses: Object.fromEntries([
        // A harness that failed here and was on an earlier preview still runs it, so its earlier entry stays for channel stable.
        ...results.filter((result) => !result.moved && earlier?.harnesses?.[result.key]).map((result) => [result.key, earlier!.harnesses[result.key]]),
        ...moved.map((result) => [result.key, { stableDisabled: result.stableDisabled }])
      ])
    };
    await replaceFile(recordFile(stable), `${JSON.stringify(record, null, 2)}\n`);
  }
  const failed = results.filter((result) => !result.moved);
  if (failed.length) {
    if (moved.length) print(`New sessions in ${listed(moved.map((result) => harnessName(result.key)))} get Prism ${preview.version}, the preview of #${pullRequest}; sessions that run now stay on the Prism they started with until they end.`);
    else print(`Every harness stays on stable Prism.`);
    return 1;
  }
  print(`New sessions get Prism ${preview.version}, the preview of #${pullRequest}; sessions that run now stay on the Prism they started with until they end.`);
  return 0;
}

/** Moves one harness back: answers its name when it had the preview, null when it had none, or throws with the reason. */
async function harnessToStable(harness: Harness, record: SwitchRecord | null, env: NodeJS.ProcessEnv) {
  const disabledBySwitch = record?.harnesses?.[harness.key]?.stableDisabled === true;
  const enableStable = record === null || disabledBySwitch;
  if (harness.key === "claude-code") {
    const plugins = await claudePlugins(harness, env);
    if (!plugins.preview.installed) {
      // A kept record of a run that removed the preview but could not enable stable again: this run enables it.
      if (!disabledBySwitch || !plugins.stable.installed || plugins.stable.enabled) return null;
      await mustRun(harness, ["plugin", "enable", STABLE_PLUGIN, "--scope", "user", "--json"], env);
      return harness.name;
    }
    await mustRun(harness, ["plugin", "uninstall", PREVIEW_PLUGIN, "--scope", "user", "--json"], env);
    if (enableStable && plugins.stable.installed && !plugins.stable.enabled) await mustRun(harness, ["plugin", "enable", STABLE_PLUGIN, "--scope", "user", "--json"], env);
    return harness.name;
  }
  const preview = await codexPlugin(harness, PREVIEW_MARKETPLACE, env);
  const stable = await codexPlugin(harness, "prism", env);
  if (!preview.installed) {
    if (!disabledBySwitch || !stable.installed || stable.enabled) return null;
    await setCodexEnabled(STABLE_PLUGIN, true, env);
    return harness.name;
  }
  await mustRun(harness, ["plugin", "remove", PREVIEW_PLUGIN, "--json"], env);
  if (enableStable && stable.installed && !stable.enabled) await setCodexEnabled(STABLE_PLUGIN, true, env);
  return harness.name;
}

async function switchToStable(print: Printer, env: NodeJS.ProcessEnv) {
  const { found } = findHarnesses(env);
  const stable = stableReviewAppDirectory(env);
  const record = await readRecord(stable);
  const back: string[] = [];
  const failures: string[] = [];
  for (const harness of found) {
    try {
      const name = await harnessToStable(harness, record, env);
      if (name) back.push(name);
    } catch (error) {
      failures.push(`${harness.name}: moving back failed: ${error?.message ?? error}`);
    }
  }
  const release = pluginVersion() ?? "unknown";
  if (failures.length) {
    for (const line of failures) print(line);
    print(`The switch record ${recordFile(stable)} is kept, so channel stable can be run again once the harness answers.`);
    if (back.length) print(`Back on stable Prism ${release} in ${listed(back)}; new sessions use it, and sessions that run now stay on the preview until they end.`);
    return 1;
  }
  if (!back.length) {
    print("No harness runs a preview.");
    return 0;
  }
  await stopPreviewServer(stable, null);
  await rm(recordFile(stable), { force: true });
  print(`Back on stable Prism ${release} in ${listed(back)}; new sessions use it, and sessions that run now stay on the preview until they end.`);
  return 0;
}

/** Runs `channel <args>` and answers its exit code, printing its lines to out and refusals to err. */
export async function runChannel(args: string[], { out = (line: string) => process.stdout.write(`${line}\n`), err = (line: string) => process.stderr.write(`${line}\n`), env = process.env }: { out?: Printer; err?: Printer; env?: NodeJS.ProcessEnv } = {}) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    out(CHANNEL_USAGE.trimEnd());
    return 0;
  }
  const pullRequest = args.length === 2 && args[0] === "pr" && /^[1-9]\d*$/.test(args[1]) && Number.isSafeInteger(Number(args[1])) ? Number(args[1]) : null;
  const toStable = args.length === 1 && args[0] === "stable";
  if (pullRequest === null && !toStable) {
    err(CHANNEL_USAGE.trimEnd());
    return 2;
  }
  if (inPreview()) {
    err("prism channel: this Prism is a preview; run the channel command from the stable Prism: node <stable Prism>/dist/server/cli.mjs channel pr <number> or channel stable.");
    return 2;
  }
  const stable = stableReviewAppDirectory(env);
  if (previewFolder(stable) === path.resolve(stable)) {
    err(`prism channel: Prism's stable app folder ${stable} ends in -preview, so a preview would share it and its store clones; nothing was changed. Set PRISM_REVIEW_APP_DIR to a folder whose name does not end in -preview.`);
    return 1;
  }
  try {
    return pullRequest !== null ? await switchToPreview(pullRequest, out, env) : await switchToStable(out, env);
  } catch (error) {
    err(`prism channel: ${error instanceof ChannelRefusal ? error.message : error?.message ?? String(error)}`);
    return 1;
  }
}
