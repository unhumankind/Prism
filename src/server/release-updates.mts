import { mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { reviewAppDirectory } from "./review/review-app-discovery.mjs";
import { writeAtomically } from "./workflow/artifact-store.mjs";
import { readPersonalSettings } from "./workflow/personal-settings.mjs";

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

/** The work of the release-update command: a lookup when one is due under the person's setting. Later work extends it to install. */
export async function runReleaseUpdate({ env = process.env, now = () => new Date() }: { env?: NodeJS.ProcessEnv; now?: () => Date } = {}) {
  const directory = applicationFolder(env);
  return lookUpIfDue({ directory, env, now });
}
