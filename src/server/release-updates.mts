import { mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { PLUGIN_ROOT, pluginVersion } from "./plugin-root.mjs";
import { alignHarnesses, harnessEnvironment, HARNESSES, harnessOf, harnessOfPluginFolder, type HarnessEntry, listHarnesses, resultOf } from "./review/harness-plugins.mjs";
import { appAlive, readDiscovery, reviewAppDirectory } from "./review/review-app-discovery.mjs";
import { inCloudSession } from "./session/claude-account.mjs";
import { resolveDefinition } from "./session/launch-hosts.mjs";
import { writeAtomically } from "./workflow/artifact-store.mjs";
import { readPersonalSettings } from "./workflow/personal-settings.mjs";
import { STORE_FORMAT } from "./workflow/store-format.mjs";

// Prism looks up the newest stable release of its plugin at most once an hour, when a session's turn starts or the review app opens, and
// keeps the answer in release-check.json in its application folder, so every session and the review app read one record of the machine.
// The lookup asks the release host only; it sends no credential, and the person's releaseUpdates setting turns it off.

export const RELEASE_HOST = "https://api.github.com/repos/RumyantsevMichael/Prism/releases/latest";
export const LOOKUP_TIMEOUT_MS = 10 * 1000;
export const LOOKUP_INTERVAL_MS = 3600 * 1000;
const CHECK_FILE = "release-check.json";
const UPDATE_FILE = "release-update.json";
const LOCK_FILE = "release-update.lock";
const SCHEMA_VERSION = 1;
const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export type ReleaseUpdatesSetting = "automatic" | "tell-me" | "off";

/** The record of the last lookup: when it ran, the stable release it counted or null, why it failed or null, and each harness's last install. */
export interface ReleaseCheck {
  schemaVersion: 1;
  checkedAt: string;
  latest: string | null;
  failure: string | null;
  installs: Record<string, unknown>;
}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

/** Whether a release is stable, <major>.<minor>.<patch>; any other plugin release is a preview. */
export const isStable = (release: unknown): release is string => typeof release === "string" && STABLE.test(release);

/** Orders two stable releases: negative when a is earlier, positive when it is later. */
export function compareReleases(a: string, b: string) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}

/**
 * The address Prism looks up the latest release at: PRISM_RELEASE_SOURCE when it is an http: address on 127.0.0.1 or localhost, else the
 * release host. A process under Node's test runner never reaches the release host, so without such an address it has none and looks up nothing.
 */
export function releaseSource(env: NodeJS.ProcessEnv = process.env): string | null {
  const given = env.PRISM_RELEASE_SOURCE;
  if (given) {
    try {
      const url = new URL(given);
      if (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)) return url.href;
    } catch {}
  }
  return env.NODE_TEST_CONTEXT ? null : RELEASE_HOST;
}

/** The release R that a latest-release answer counts: status 200 JSON, neither a draft nor a prerelease, tagged v<R> with R stable; else null. */
export function countedRelease(status: number, body: unknown): string | null {
  if (status !== 200 || !isObject(body) || body.draft !== false || body.prerelease !== false || typeof body.tag_name !== "string") return null;
  const release = body.tag_name.startsWith("v") ? body.tag_name.slice(1) : null;
  return isStable(release) ? release : null;
}

/** The application folder: Prism's state folder that PRISM_REVIEW_APP_DIR names. */
export const applicationFolder = (env: NodeJS.ProcessEnv = process.env) => reviewAppDirectory(env);

/** The record of the last lookup in the application folder, or null when it is missing or unreadable. */
export async function readReleaseCheck(directory: string): Promise<ReleaseCheck | null> {
  try {
    const value = JSON.parse(await readFile(path.join(directory, CHECK_FILE), "utf8"));
    if (!isObject(value) || value.schemaVersion !== SCHEMA_VERSION || typeof value.checkedAt !== "string" || Number.isNaN(Date.parse(value.checkedAt))) return null;
    return {
      schemaVersion: SCHEMA_VERSION,
      checkedAt: value.checkedAt,
      latest: isStable(value.latest) ? value.latest : null,
      failure: typeof value.failure === "string" ? value.failure : null,
      installs: isObject(value.installs) ? value.installs : {}
    };
  } catch {
    return null;
  }
}

/** Writes the record of the last lookup, private to the person, keeping what it does not name. */
export async function writeReleaseCheck(directory: string, record: Omit<ReleaseCheck, "schemaVersion">) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const value = { schemaVersion: SCHEMA_VERSION, checkedAt: record.checkedAt, latest: record.latest, failure: record.failure, installs: record.installs };
  await writeAtomically(path.join(directory, CHECK_FILE), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

/** Whether a lookup is due: the record is missing or unreadable, or it was checked more than an hour ago or later than now. */
export function lookupDue(record: ReleaseCheck | null, now = new Date()) {
  if (!record) return true;
  const at = Date.parse(record.checkedAt);
  return at > now.getTime() || now.getTime() - at > LOOKUP_INTERVAL_MS;
}

/** The release that release-update.json records as declined, which Prism never counts as newer, or null. */
export async function declinedRelease(directory: string): Promise<string | null> {
  try {
    const value = JSON.parse(await readFile(path.join(directory, UPDATE_FILE), "utf8"));
    return isObject(value) && isStable(value.declined) ? value.declined : null;
  } catch {
    return null;
  }
}

/** The newer release: the counted latest release when it is later than the running stable release and not the declined one, else null. */
export function newerRelease({ latest, running, declined = null }: { latest: string | null; running: string | null; declined?: string | null }) {
  if (!isStable(latest) || !isStable(running) || latest === declined) return null;
  return compareReleases(latest, running) > 0 ? latest : null;
}

/** The person's releaseUpdates setting and its source. */
export async function releaseUpdatesSetting(env: NodeJS.ProcessEnv = process.env): Promise<{ setting: ReleaseUpdatesSetting; source: string }> {
  const answer = await readPersonalSettings({ env });
  return { setting: answer.settings.releaseUpdates as ReleaseUpdatesSetting, source: answer.sources.releaseUpdates };
}

const failureOf = (reason: string) => `Prism could not look up the newest release: ${reason}.`;

// Asks the source once and answers the counted release or the failure.
async function askSource(source: string | null): Promise<{ latest: string | null; failure: string | null }> {
  if (source === null) return { latest: null, failure: failureOf("a process under Node's test runner never reaches the release host") };
  let response: Response;
  try {
    response = await fetch(source, { headers: { Accept: "application/vnd.github+json", "User-Agent": "prism-release-check" }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
  } catch (error: any) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") return { latest: null, failure: failureOf(`the release host did not answer within ${LOOKUP_TIMEOUT_MS / 1000} seconds`) };
    const cause = error?.cause?.code ?? error?.cause?.message ?? error?.message ?? "the request failed";
    return { latest: null, failure: failureOf(`the request to the release host failed with ${String(cause).replace(/\.+$/, "")}`) };
  }
  let text: string;
  try {
    text = await response.text();
  } catch (error: any) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") return { latest: null, failure: failureOf(`the release host did not answer within ${LOOKUP_TIMEOUT_MS / 1000} seconds`) };
    return { latest: null, failure: failureOf("the release host's answer could not be read") };
  }
  if (response.status !== 200) return { latest: null, failure: failureOf(`the release host answered with status ${response.status}`) };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { latest: null, failure: failureOf("the release host's answer is not JSON") }; }
  if (!isObject(body)) return { latest: null, failure: failureOf("the release host's answer is not a release") };
  return { latest: countedRelease(response.status, body), failure: null };
}

/** Looks up the latest release once and rewrites release-check.json with the answer, keeping its installs. */
export async function lookUpRelease({ directory, env = process.env, now = () => new Date() }: { directory: string; env?: NodeJS.ProcessEnv; now?: () => Date }) {
  const answer = await askSource(releaseSource(env));
  const previous = await readReleaseCheck(directory);
  const record = { checkedAt: now().toISOString(), latest: answer.latest, failure: answer.failure, installs: previous?.installs ?? {} };
  await writeReleaseCheck(directory, record);
  return { schemaVersion: SCHEMA_VERSION, ...record } as ReleaseCheck;
}

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (error: any) { return error.code === "EPERM"; }
};

/**
 * Runs an action while this process holds the machine's release lock, so at most one lookup or install runs at a time on the machine,
 * and answers { ran: false } without running it while another holds the lock. A lock whose holder has ended is taken over.
 */
export async function withReleaseLock<T>(directory: string, action: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, LOCK_FILE);
  const token = `${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
  let held = false;
  for (let attempt = 0; attempt < 2 && !held; attempt++) {
    try {
      const handle = await open(file, "wx", 0o600);
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, token })); } finally { await handle.close(); }
      held = true;
    } catch (error: any) {
      if (error.code !== "EEXIST") throw error;
      const owner = await readFile(file, "utf8").then(JSON.parse, () => null);
      // A holder that is still writing its lock has no pid yet, and counts as running.
      if (!isObject(owner) || !Number.isSafeInteger(owner.pid) || alive(owner.pid)) return { ran: false };
      await rm(file, { force: true });
    }
  }
  if (!held) return { ran: false };
  try {
    return { ran: true, value: await action() };
  } finally {
    const owner = await readFile(file, "utf8").then(JSON.parse, () => null);
    if (owner?.token === token) await rm(file, { force: true }).catch(() => {});
  }
}

/** Whether another process holds the machine's release lock now. */
export async function releaseLockHeld(directory: string) {
  const owner = await readFile(path.join(directory, LOCK_FILE), "utf8").then(JSON.parse, () => undefined);
  if (owner === undefined) return false;
  return !isObject(owner) || !Number.isSafeInteger(owner.pid) || alive(owner.pid);
}

/**
 * Looks up the latest release when the setting is not off and a lookup is due, unless another lookup or install runs on the machine,
 * and answers the record as it stands afterwards with whether this call looked up.
 */
export async function lookUpIfDue({ directory, env = process.env, now = () => new Date() }: { directory: string; env?: NodeJS.ProcessEnv; now?: () => Date }) {
  const { setting } = await releaseUpdatesSetting(env);
  const first = await readReleaseCheck(directory);
  if (setting === "off" || !lookupDue(first, now())) return { looked: false, busy: false, record: first };
  const run = await withReleaseLock(directory, async () => {
    // Another process may have looked up while this one waited for the lock.
    const current = await readReleaseCheck(directory);
    return lookupDue(current, now()) ? lookUpRelease({ directory, env, now }) : current;
  });
  if (!run.ran) return { looked: false, busy: true, record: first };
  return { looked: true, busy: false, record: run.value };
}

/**
 * Whether the desktop app runs the personal server now: the discovery record in the application folder names a server that is alive, its
 * lock renewed and its process running, as sessions judge a running server, and that the desktop app started. That server runs the
 * release bundled with the app, so nothing installs a release into a harness in the background, and the app's Settings names its own steps.
 */
export async function desktopRunsServer(directory: string) {
  const discovery = await readDiscovery(directory).catch(() => null);
  if (discovery?.startedBy !== "desktop") return false;
  return appAlive(directory, discovery).catch(() => false);
}

/**
 * The last automatic install into one harness: the release it installed or tried, its outcome, the failed command's reason, and when.
 * `unchanged` records a harness that the install left as it is, because it has a preview or a later release or its program vanished, so
 * no turn starts the install again before the next lookup and no failure of an earlier try is told.
 */
export interface HarnessInstall { release: string; outcome: "installed" | "failed" | "unchanged"; failure: string | null; at: string }

/** The last automatic install into the harness of an id that a lookup record holds, or null. */
export function installOf(record: ReleaseCheck | null, id: string): HarnessInstall | null {
  const value = record?.installs?.[id];
  if (!isObject(value) || !isStable(value.release) || !["installed", "failed", "unchanged"].includes(value.outcome) || typeof value.at !== "string") return null;
  return { release: value.release, outcome: value.outcome, failure: typeof value.failure === "string" ? value.failure : null, at: value.at };
}

const sentence = (text: string) => text.trim().replace(/\.+$/, "");

/**
 * The harness that an automatic install changes for the plugin in `pluginFolder`, with its program, or the reason Prism cannot install into
 * it: that Prism does not know the harness of the folder, or why the harness's program cannot run. Only the program's path is looked up.
 */
export async function installTarget(pluginFolder: string, env: NodeJS.ProcessEnv = process.env) {
  const harness = harnessOfPluginFolder(path.resolve(pluginFolder), env);
  if (harness === null) return { harness: null, reason: "Prism does not know this harness" };
  const resolved = await resolveDefinition({ host: harness.id, label: harness.name, executable: harness.program }, harnessEnvironment(env));
  if (!resolved.available || !resolved.command) return { harness, reason: sentence(resolved.reason ?? `${harness.name} cannot run`) };
  return { harness, reason: null };
}

// Records one install of a harness in release-check.json, keeping everything else the record holds.
async function recordInstall(directory: string, id: string, install: HarnessInstall) {
  const current = await readReleaseCheck(directory);
  if (current === null) return null;
  const record = { ...current, installs: { ...current.installs, [id]: install } };
  await writeReleaseCheck(directory, record);
  return record;
}

/**
 * Installs the newer release into the harness of the plugin in `pluginFolder`, as Settings > Harnesses aligns a harness to a release, with
 * no confirmation, when the plugin runs a stable release, that harness has no preview, and the desktop app does not run the personal server:
 * after each lookup, and otherwise only when the harness has no install of that release recorded, so a failed install is tried again only
 * after the next lookup. Changes no other harness.
 */
async function installNewer({ directory, env, now, record, looked, pluginFolder, running }: { directory: string; env: NodeJS.ProcessEnv; now: () => Date; record: ReleaseCheck | null; looked: boolean; pluginFolder: string; running: string | null }) {
  if (!isStable(running)) return null;
  const newer = newerRelease({ latest: record?.latest ?? null, running, declined: await declinedRelease(directory) });
  if (newer === null) return null;
  // While the desktop app runs the personal server, an install waits until it no longer does, and records nothing meanwhile.
  if (await desktopRunsServer(directory)) return null;
  const target = await installTarget(pluginFolder, env);
  if (target.reason !== null || target.harness === null) return null;
  const { id, name } = target.harness;
  if (!looked && installOf(record, id)?.release === newer) return null;
  const [entry] = await listHarnesses({ release: newer, directory, env, only: [id] });
  // A program that vanished since is told to the session as the hook finds it; a preview, or a release past the newer one, is left as it is.
  // Either is recorded as unchanged, which replaces a failure of an earlier try and holds the install until the next lookup.
  const installed = entry?.plugin?.release ?? null;
  if (!entry || entry.state === "unavailable" || (installed !== null && (!isStable(installed) || compareReleases(installed, newer) > 0))) {
    const install: HarnessInstall = { release: newer, outcome: "unchanged", failure: null, at: now().toISOString() };
    return { install, record: await recordInstall(directory, id, install) };
  }
  let failure: string | null = null;
  if (entry.state === "unreadable") failure = sentence(entry.reason ?? `Prism cannot read which Prism plugin ${name} has`);
  else if (entry.state === "not-installed") failure = `${name} lists no installed Prism plugin of its own to update`;
  else if (entry.state === "other-release") {
    const [outcome] = await alignHarnesses({ entries: [entry], release: newer, directory, env });
    const [after] = await listHarnesses({ release: newer, directory, env, only: [id] });
    const result = resultOf(outcome, after, newer);
    if (result.outcome !== "aligned") failure = sentence(result.message);
  }
  const install: HarnessInstall = { release: newer, outcome: failure === null ? "installed" : "failed", failure, at: now().toISOString() };
  return { install, record: await recordInstall(directory, id, install) };
}

/**
 * The work of the release-update command that a session's hook starts: while the person's setting is not off, a lookup when one is due,
 * and under automatic, the install of a newer release into the harness of the plugin that runs it. At most one lookup or install runs at a
 * time on the machine, so a command that finds one running does nothing.
 */
export async function runReleaseUpdate({ env = process.env, now = () => new Date(), pluginFolder = PLUGIN_ROOT, running = pluginVersion() }: { env?: NodeJS.ProcessEnv; now?: () => Date; pluginFolder?: string; running?: string | null } = {}) {
  const directory = applicationFolder(env);
  const { setting } = await releaseUpdatesSetting(env);
  if (setting === "off") return { looked: false, busy: false, record: await readReleaseCheck(directory), install: null };
  const run = await withReleaseLock(directory, async () => {
    let record = await readReleaseCheck(directory);
    let looked = false;
    if (lookupDue(record, now())) {
      record = await lookUpRelease({ directory, env, now });
      looked = true;
    }
    const installed = setting === "automatic" ? await installNewer({ directory, env, now, record, looked, pluginFolder, running }) : null;
    return { looked, record: installed?.record ?? record, install: installed?.install ?? null };
  });
  if (!run.ran) return { looked: false, busy: true, record: await readReleaseCheck(directory), install: null };
  return { busy: false, ...run.value };
}

const PREVIEW_REASON = "This Prism runs a preview, which only the channel switch changes.";
const CLOUD_REASON = "This Prism runs in a cloud session, where Prism updates its harness on its own or not at all.";
const desktopReason = (newer: string) => `The Prism desktop app started your personal Prism server, so update the desktop app to release ${newer} with these steps; it then offers to align your plugins.`;

/** The steps of the desktop app guide that replace the app with a build of release `release`, for the platform and processor of this machine. */
export function desktopUpdateSteps(release: string, platform: NodeJS.Platform = process.platform, processor: string = process.arch) {
  const arch = processor === "arm64" ? "arm64" : "x64";
  const mac = platform === "darwin";
  const windows = platform === "win32";
  return [
    `In your checkout of Prism, run git fetch --tags and git checkout v${release}.`,
    "Build the desktop app there with npm ci --prefix scripts/native-build --ignore-scripts, npm ci --prefix src/native-runtime --ignore-scripts, npm ci --prefix desktop --ignore-scripts, npm run build:native, and npm run build:desktop.",
    `Let your launched sessions end, then choose Quit Prism in the ${mac ? "menu bar item" : "tray item"}.`,
    mac ? `Open dist/desktop/Prism-${release}-darwin-${arch}.dmg and drag Prism to Applications over the old app.`
      : windows ? `Run dist\\desktop\\Prism-${release}-win32-x64.exe.`
      : `Install the new build with sudo apt-get install --reinstall ./dist/desktop/Prism-${release}-linux-${arch}.deb.`,
    mac ? "Open Prism from Applications." : windows ? "Open Prism from the Start menu." : "Open Prism from your applications menu, or run prism-desktop."
  ];
}

/** A harness that an update to the release left failed, with the reason recorded for it. */
export interface RetryHarness { id: string; name: string; failure: string }

// The ids, in list order, of the harnesses that the update to `release` that `record` holds left failed, while no going back declined it.
const failedIds = (record: UpdateRecord | null, release: string | null) =>
  record === null || release === null || record.to !== release || record.declined !== null ? [] : HARNESSES.filter(({ id }) => Object.hasOwn(record.failed, id)).map(({ id }) => id);

/**
 * The harnesses, in list order, that the update to `release` that `record` holds left failed, while no going back declined it, leaving out
 * a harness whose installed plugin, as `installed` maps its id to the release it reports, is now a preview or a stable release past `release`.
 */
export function failedHarnesses(record: UpdateRecord | null, release: string | null, installed: Record<string, string | null> = {}): RetryHarness[] {
  const moved = (id: string) => {
    const now = installed[id] ?? null;
    return now !== null && (!isStable(now) || compareReleases(now, release!) > 0);
  };
  return failedIds(record, release).filter((id) => !moved(id)).map((id) => ({ id, name: harnessOf(id)!.name, failure: record!.failed[id] }));
}

/**
 * The release of the Prism plugin that each harness the update to `release` left failed now reports, or null when it reports none, so that
 * a retry leaves out a harness that has since moved to a preview or past `release`; the listing runs only for those harnesses.
 */
export async function failedInstalls({ record, release, directory, env = process.env }: { record: UpdateRecord | null; release: string | null; directory: string; env?: NodeJS.ProcessEnv }) {
  const ids = failedIds(record, release);
  if (ids.length === 0) return {} as Record<string, string | null>;
  const entries = await listHarnesses({ release: release!, directory, env, only: ids });
  return Object.fromEntries(entries.map((entry) => [entry.id, entry.plugin?.release ?? null])) as Record<string, string | null>;
}

/**
 * The Update that the personal server offers, for the update's release: the newer release; else, on the server that a plugin started, its
 * own release while the update to it left failed a harness that the retry lists, so that harness can be retried after the server moved;
 * else none. `installed` maps each failed harness to the release it reports now, so the retry leaves out one on a preview or a later release. It is
 * offered only on the server that a plugin started, of a stable release, outside a cloud session; otherwise it says the first reason that
 * applies, or none when there is no release to update to, and a server the desktop app started names the steps that update the desktop app.
 */
export function updateOffer({ running, newer, startedBy, record = null, installed = {}, env = process.env, platform = process.platform, processor = process.arch }: { running: string | null; newer: string | null; startedBy: string; record?: UpdateRecord | null; installed?: Record<string, string | null>; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; processor?: string }) {
  const own = startedBy === "plugin";
  const release = newer ?? (own && isStable(running) && failedHarnesses(record, running, installed).length > 0 ? running : null);
  const declined = { offered: false, release, retry: [] as RetryHarness[], steps: [] as string[] };
  if (!isStable(running)) return { ...declined, reason: PREVIEW_REASON };
  if (release === null) return { ...declined, reason: null };
  if (!own) return { ...declined, reason: desktopReason(release), steps: newer === null ? [] : desktopUpdateSteps(newer, platform, processor) };
  if (inCloudSession(env)) return { ...declined, reason: CLOUD_REASON };
  return { offered: true, reason: null, release, retry: failedHarnesses(record, release, installed), steps: [] as string[] };
}

/**
 * The record of an update in the application folder: the release it left, that release's store format, the release it went to, the
 * harnesses that updated, and the reason each harness whose latest change toward that release failed.
 */
export interface UpdateRecord { schemaVersion: 1; from: string; to: string; fromStoreFormat: number; harnesses: string[]; failed: Record<string, string>; at: string; declined: string | null }

/** The record of the last update, or null when it is missing or unreadable; a record without failed reads as failing no harness. */
export async function readUpdateRecord(directory: string): Promise<UpdateRecord | null> {
  try {
    const value = JSON.parse(await readFile(path.join(directory, UPDATE_FILE), "utf8"));
    if (!isObject(value) || value.schemaVersion !== SCHEMA_VERSION || !isStable(value.from) || !isStable(value.to) || !Number.isSafeInteger(value.fromStoreFormat)) return null;
    const harnesses = Array.isArray(value.harnesses) ? value.harnesses.filter((id: unknown): id is string => typeof id === "string") : [];
    const failed = Object.fromEntries(Object.entries(isObject(value.failed) ? value.failed : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return { schemaVersion: SCHEMA_VERSION, from: value.from, to: value.to, fromStoreFormat: value.fromStoreFormat, harnesses, failed, at: typeof value.at === "string" ? value.at : "", declined: isStable(value.declined) ? value.declined : null };
  } catch {
    return null;
  }
}

/**
 * Writes the record of an update from `from` to `to`, private to the person. An update or retry to the `to` of a record that no going back
 * declined keeps its `from` and `fromStoreFormat`, adds each harness in `harnesses` and drops it from `failed`, drops each in `cleared` from
 * `failed`, and adds each of `failed` with its reason; an update to another release starts a new record.
 */
export async function recordUpdate(directory: string, { from, to, harnesses = [], failed = {}, cleared = [], now = new Date() }: { from: string; to: string; harnesses?: string[]; failed?: Record<string, string>; cleared?: string[]; now?: Date }) {
  const previous = await readUpdateRecord(directory);
  const same = previous !== null && previous.to === to && previous.declined === null;
  const kept = same ? previous.harnesses : [];
  const dropped = new Set([...harnesses, ...cleared]);
  const keptFailed = Object.fromEntries(Object.entries(same ? previous.failed : {}).filter(([id]) => !dropped.has(id)));
  const record: UpdateRecord = {
    schemaVersion: SCHEMA_VERSION,
    from: same ? previous.from : from,
    to,
    fromStoreFormat: same ? previous.fromStoreFormat : STORE_FORMAT,
    harnesses: [...kept, ...harnesses.filter((id) => !kept.includes(id))],
    failed: { ...keptFailed, ...failed },
    at: now.toISOString(),
    declined: null
  };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeAtomically(path.join(directory, UPDATE_FILE), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return record;
}

/**
 * How an update to `release` treats each harness of the listing, in list order: the ones that `ids` names, or by default every harness whose
 * Prism plugin is installed. A harness on a preview, one that has `release` already, and one that has a later release stay unchanged, as
 * the background install leaves them, one with a change is changed, and any other that `ids` names fails with the reason the listing gives.
 */
export function planUpdate(entries: HarnessEntry[], release: string, ids: string[] | null) {
  const chosen = entries.filter((entry) => ids === null ? entry.plugin !== null : ids.includes(entry.id));
  return chosen.map((entry) => {
    const installed = entry.plugin?.release ?? null;
    if (installed !== null && !isStable(installed)) return { entry, kind: "preview" as const, reason: null };
    if (installed === release) return { entry, kind: "current" as const, reason: null };
    if (installed !== null && compareReleases(installed, release) > 0) return { entry, kind: "later" as const, reason: null };
    if (entry.change !== null) return { entry, kind: "change" as const, reason: null };
    const reason = entry.reason ?? (entry.plugin === null ? `${entry.name} has no Prism plugin to update.` : `Prism offers no change for ${entry.name} now.`);
    return { entry, kind: "failed" as const, reason };
  });
}

/** The steps a person still has to do after Prism changed a harness's plugin. */
export const remainingSteps = (id: string) => [...(harnessOf(id)?.remaining ?? [])];

/** One harness's result of an update, as the review page shows it. */
export function updateResult(planned: ReturnType<typeof planUpdate>[number], outcome: { failure: string | null } | null, after: HarnessEntry | undefined, release: string) {
  const { entry } = planned;
  const base = { id: entry.id, name: entry.name };
  if (planned.kind === "preview") {
    const preview = entry.plugin!.release;
    return { ...base, outcome: "unchanged", release: preview, message: `${entry.name} has the Prism preview ${preview}, which Prism leaves unchanged.`, steps: [] as string[] };
  }
  if (planned.kind === "failed") return { ...base, outcome: "failed", release: entry.plugin?.release ?? null, message: planned.reason, steps: [] as string[] };
  // A harness that already has the release, or a later one, did not update, so it is neither told to start a new session nor recorded.
  if (planned.kind === "current") return { ...base, outcome: "unchanged", release, message: `${entry.name} already has the Prism plugin of release ${release}, which Prism leaves unchanged.`, steps: [] as string[] };
  if (planned.kind === "later") {
    const later = entry.plugin!.release;
    return { ...base, outcome: "unchanged", release: later, message: `${entry.name} has the Prism plugin of release ${later}, later than release ${release}, which Prism leaves unchanged.`, steps: [] as string[] };
  }
  const result = resultOf({ id: entry.id, failure: outcome?.failure ?? null }, after, release);
  if (result.outcome !== "aligned") return { ...base, outcome: "failed", release: result.release, message: result.message, steps: [] as string[] };
  return { ...base, outcome: "updated", release: result.release, message: `${entry.name} now has the Prism plugin of release ${release}.`, steps: remainingSteps(entry.id) };
}
