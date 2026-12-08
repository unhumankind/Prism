import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { withArtifactLock, withFileLock, writeAtomically } from "./artifact-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { readWorkflowConfig } from "./workflow-config.mjs";

// A person's own settings live in Prism's application folder, beside the machine's checkout list, so every host and a standalone app read the same values,
// and they never reach a project folder, a repository's configuration, or a record store.
const SETTINGS_FILE = "personal-settings.json";
const SCHEMA_VERSION = 1;
const LOCK_TIMEOUT_MS = 5000;

interface PersonalSetting {
  readonly name: string;
  readonly label: string;
  readonly values: readonly string[];
  readonly default: string;
  readonly defaultFor?: (env: NodeJS.ProcessEnv) => string;
  readonly aliases: Readonly<Record<string, string>>;
}

/** The answer of a read or a change: each setting's value and source, the settings this read adopted, and the problem that makes Prism leave the file alone. */
export interface PersonalSettingsAnswer {
  settings: Record<string, string>;
  sources: Record<string, string>;
  adopted: string[];
  problem: { code: string; message: string } | null;
}

/** The personal settings in their fixed order: each name, the line label a project's ## Interaction section records it under, its values, and its default. */
export const PERSONAL_SETTINGS: readonly PersonalSetting[] = Object.freeze([
  Object.freeze({ name: "interactionStyle", label: "Interaction style", values: Object.freeze(["structured", "plain-text"]), default: "structured", aliases: Object.freeze({}) }),
  Object.freeze({ name: "reviewBrowser", label: "Review browser", values: Object.freeze(["auto", "internal", "external"]), default: "auto", aliases: Object.freeze({}) }),
  Object.freeze({ name: "reviewBrowserOnStart", label: "Review browser on start", values: Object.freeze(["on", "off"]), default: "on", aliases: Object.freeze({ open: "on" }) }),
  Object.freeze({ name: "sessionOffer", label: "Session offer", values: Object.freeze(["ask", "off"]), default: "ask", aliases: Object.freeze({}) }),
  // A cloud session's container is thrown away and set up anew, so there no one would act on a notice, and Prism installs on its own.
  Object.freeze({ name: "releaseUpdates", label: "Release updates", values: Object.freeze(["automatic", "tell-me", "off"]), default: "tell-me", defaultFor: (env: NodeJS.ProcessEnv) => cloudSession(env) ? "automatic" : "tell-me", aliases: Object.freeze({}) })
]);

/** Whether a process runs in a cloud session: its environment has CLAUDE_CODE_REMOTE=true or a non-empty CLAUDE_CODE_REMOTE_SESSION_ID. */
export function cloudSession(env: NodeJS.ProcessEnv = process.env) {
  return env.CLAUDE_CODE_REMOTE === "true" || Boolean(env.CLAUDE_CODE_REMOTE_SESSION_ID);
}

const defaultOf = (setting: PersonalSetting, env: NodeJS.ProcessEnv) => setting.defaultFor?.(env) ?? setting.default;

const BY_NAME = new Map(PERSONAL_SETTINGS.map((setting) => [setting.name, setting]));

export class PersonalSettingsError extends Error {
  code: string;
  setting?: string | null;

  constructor(code: string, message: string, fields: { setting?: string | null } = {}) {
    super(message);
    this.name = "PersonalSettingsError";
    this.code = code;
    Object.assign(this, fields);
  }
}

/** The person's settings file: personal-settings.json in Prism's application folder. */
export function personalSettingsFile(env: NodeJS.ProcessEnv = process.env) {
  return path.join(reviewAppDirectory(env), SETTINGS_FILE);
}

const isObject = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

const UNREADABLE = "Prism cannot read personal-settings.json in its application folder, so it uses the repository's values and its defaults and saves no change until the file is fixed or removed.";
const unsupported = (version: number) => `personal-settings.json in Prism's application folder has schemaVersion ${version}, which this Prism does not know, so it uses the repository's values and its defaults and saves no change to it.`;

// The file's document, null for a missing file, and the problem that makes Prism leave the file alone, or null.
async function readDocument(file: string): Promise<{ document: Record<string, any> | null; problem: { code: string; message: string } | null }> {
  let info;
  try { info = await lstat(file); }
  catch (error: any) {
    if (error.code === "ENOENT") return { document: null, problem: null };
    throw error;
  }
  if (info.isSymbolicLink() || !info.isFile()) return { document: null, problem: { code: "settings_unreadable", message: UNREADABLE } };
  let parsed: any;
  try { parsed = parseStoreJson(await readFile(file, "utf8")); }
  catch { return { document: null, problem: { code: "settings_unreadable", message: UNREADABLE } }; }
  if (!isObject(parsed) || !Object.hasOwn(parsed, "schemaVersion")) return { document: null, problem: { code: "settings_unreadable", message: UNREADABLE } };
  if (parsed.schemaVersion !== SCHEMA_VERSION) {
    return { document: null, problem: typeof parsed.schemaVersion === "number" ? { code: "settings_unsupported", message: unsupported(parsed.schemaVersion) } : { code: "settings_unreadable", message: UNREADABLE } };
  }
  return { document: { ...parsed, settings: isObject(parsed.settings) ? parsed.settings : {} }, problem: null };
}

// The server's own settings sit under `server` in the same file, beside `settings`: the person writes them by hand, Prism only reads them,
// and a change of the other settings keeps them, because it rewrites every top-level key it read. None of them is ever a credential.
// The `server` object holds drainSeconds and move.
export const DEFAULT_DRAIN_SECONDS = 120;
const DRAIN_RANGE = Object.freeze({ min: 5, max: 3600 });

/** The server's own settings: drainSeconds, how long a stopping server gives each call and hook in progress, a whole number from 5 to 3600 seconds, else 120. */
export interface ServerSettings {
  drainSeconds: number;
}

const drainSecondsOf = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= DRAIN_RANGE.min && value <= DRAIN_RANGE.max ? value : DEFAULT_DRAIN_SECONDS;

// The `server` object of the settings file, or null when the file, its document, or the object is missing or cannot be read.
async function serverObject({ directory = null, env = process.env }: { directory?: string | null; env?: NodeJS.ProcessEnv }) {
  const file = directory === null ? personalSettingsFile(env) : path.join(directory, SETTINGS_FILE);
  const read = await readDocument(file).catch(() => null);
  return read && !read.problem && isObject(read.document?.server) ? read.document.server : null;
}

/** The server's own settings from personal-settings.json in the state folder; a missing or unreadable file, object, or key gives each one's default. */
export async function readServerSettings(options: { directory?: string | null; env?: NodeJS.ProcessEnv } = {}): Promise<ServerSettings> {
  const server = await serverObject(options);
  return { drainSeconds: drainSecondsOf(server?.drainSeconds) };
}

/** The values of server.move: end-waits lets a move to a newer installed release end the gate waits in progress, and when-idle waits until none runs. */
export const SERVER_MOVES = Object.freeze(["end-waits", "when-idle"]);
export type ServerMove = "end-waits" | "when-idle";

/** server.move from personal-settings.json in the state folder; a missing or unreadable file, object, or key, and any other value, give end-waits. */
export async function readServerMove(options: { directory?: string | null; env?: NodeJS.ProcessEnv } = {}): Promise<ServerMove> {
  const server = await serverObject(options);
  return SERVER_MOVES.includes(server?.move) ? server!.move : "end-waits";
}

// The personal entry of a setting when it holds one of the setting's values, else null.
function personalEntry(document: Record<string, any> | null, setting: PersonalSetting) {
  const entry = document?.settings?.[setting.name];
  return isObject(entry) && setting.values.includes(entry.value) ? entry : null;
}

// A recorded line's value as one of the setting's values, or null when it records none.
function recordedValue(setting: PersonalSetting, text: unknown) {
  if (typeof text !== "string") return null;
  const value = text.trim().toLowerCase();
  const resolved = Object.hasOwn(setting.aliases, value) ? setting.aliases[value] : value;
  return setting.values.includes(resolved) ? resolved : null;
}

// The values a project records under ## Interaction in its .prism/workflow.md, or under interaction in its .prism/workflow.yaml, by setting name; an unreadable configuration records none.
async function recordedValues(projectRoot: string) {
  const config = await readWorkflowConfig(projectRoot).catch(() => null);
  const interaction = config?.format === "yaml" ? config.yaml?.data?.interaction : null;
  const lines = Object.entries(config?.sections?.Interaction ?? {}).map(([label, value]): [string, unknown] => [label.trim().toLowerCase(), value]);
  const recorded: Record<string, string> = {};
  for (const setting of PERSONAL_SETTINGS) {
    const line = interaction && typeof interaction === "object" ? (Object.hasOwn(interaction, setting.name) ? [setting.name, interaction[setting.name]] : undefined) : lines.find(([label]) => label === setting.label.toLowerCase());
    const value = line ? recordedValue(setting, line[1]) : null;
    if (value !== null) recorded[setting.name] = value;
  }
  return recorded;
}

function answer(document: Record<string, any> | null, recorded: Record<string, string>, adopted: string[], problem: PersonalSettingsAnswer["problem"], env: NodeJS.ProcessEnv): PersonalSettingsAnswer {
  const settings: Record<string, string> = {};
  const sources: Record<string, string> = {};
  for (const setting of PERSONAL_SETTINGS) {
    const entry = problem ? null : personalEntry(document, setting);
    if (entry) {
      settings[setting.name] = entry.value;
      sources[setting.name] = entry.source === "adopted" ? "adopted" : "chosen";
    } else if (Object.hasOwn(recorded, setting.name)) {
      settings[setting.name] = recorded[setting.name];
      sources[setting.name] = "repository";
    } else {
      settings[setting.name] = defaultOf(setting, env);
      sources[setting.name] = "default";
    }
  }
  return { settings, sources, adopted, problem };
}

// Runs an action under the settings file's lock, which every process of the machine shares.
async function withSettingsLock<T>(file: string, action: () => Promise<T>): Promise<T> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  return withArtifactLock(file, () => withFileLock(file, action, (code: string, message: string) => new PersonalSettingsError(code, message), { timeoutMs: LOCK_TIMEOUT_MS }));
}

const write = (file: string, document: Record<string, any>) => writeAtomically(file, `${JSON.stringify({ ...document, schemaVersion: SCHEMA_VERSION }, null, 2)}\n`, { mode: 0o600 });

const missing = (document: Record<string, any> | null, recorded: Record<string, string>) => PERSONAL_SETTINGS.filter((setting) => Object.hasOwn(recorded, setting.name) && !personalEntry(document, setting));

/**
 * The effective value and source of every personal setting: the personal value, else the value the named project records, else the default.
 * A read that names a project adopts each value the project records for a setting without a personal value, once, under the file's lock.
 */
export async function readPersonalSettings({ projectRoot = null, env = process.env, now = () => new Date() }: { projectRoot?: string | null; env?: NodeJS.ProcessEnv; now?: () => Date } = {}): Promise<PersonalSettingsAnswer> {
  const root = projectRoot === null || projectRoot === undefined ? null : await realpath(projectRoot);
  return adopting(root, root === null ? {} : await recordedValues(root), { env, now });
}

/** A personal setting's value as a project's recorded line gives it, resolving aliases, or null when the line records none of its values. */
export function recordedPersonalValue(name: string, text: unknown) {
  const setting = BY_NAME.get(name);
  return setting ? recordedValue(setting, text) : null;
}

/**
 * Adopt the values a conversion of a project's configuration asks for, by setting name, as a read that names the project adopts them:
 * each one for a setting without a personal value, once, under the file's lock. It runs before the Markdown configuration that records them is removed.
 */
export async function adoptPersonalSettings(projectRoot: string, recorded: Record<string, string>, { env = process.env, now = () => new Date() }: { env?: NodeJS.ProcessEnv; now?: () => Date } = {}): Promise<PersonalSettingsAnswer> {
  const values = Object.fromEntries(PERSONAL_SETTINGS.filter((setting) => recordedValue(setting, recorded[setting.name]) !== null).map((setting) => [setting.name, recordedValue(setting, recorded[setting.name])!]));
  return adopting(await realpath(projectRoot), values, { env, now });
}

// The answer for recorded values of the project at root, adopting each one that has no personal value.
async function adopting(root: string | null, recorded: Record<string, string>, { env, now }: { env: NodeJS.ProcessEnv; now: () => Date }): Promise<PersonalSettingsAnswer> {
  const file = personalSettingsFile(env);
  const first = await readDocument(file);
  if (first.problem || missing(first.document, recorded).length === 0) return answer(first.document, recorded, [], first.problem, env);
  return withSettingsLock(file, async () => {
    const { document, problem } = await readDocument(file);
    if (problem) return answer(document, recorded, [], problem, env);
    const pending = missing(document, recorded);
    if (pending.length === 0) return answer(document, recorded, [], null, env);
    const at = now().toISOString();
    const next: Record<string, any> = { schemaVersion: SCHEMA_VERSION, ...(document ?? {}), settings: { ...(document?.settings ?? {}) } };
    for (const setting of pending) next.settings[setting.name] = { value: recorded[setting.name], source: "adopted", at, from: root };
    await write(file, next);
    return answer(next, recorded, pending.map((setting) => setting.name), null, env);
  });
}

// The first setting a change cannot apply, as an invalid_setting refusal, or null when every name and value is a setting's.
function refusedChange(change: unknown) {
  if (!isObject(change) || Object.keys(change).length === 0) return new PersonalSettingsError("invalid_setting", "settings must name at least one personal setting and its value.", { setting: null });
  for (const [name, value] of Object.entries(change)) {
    const setting = BY_NAME.get(name);
    if (!setting) return new PersonalSettingsError("invalid_setting", `${name} is not a personal setting; the settings are ${PERSONAL_SETTINGS.map((item) => item.name).join(", ")}.`, { setting: name });
    if (!setting.values.includes(value)) return new PersonalSettingsError("invalid_setting", `${name} takes one of ${setting.values.join(", ")}, not ${JSON.stringify(value)}.`, { setting: name });
  }
  return null;
}

/** Write each named setting as the person's chosen value, keeping every other entry, and answer as a read without a project does. */
export async function updatePersonalSettings(change: unknown, { env = process.env, now = () => new Date() }: { env?: NodeJS.ProcessEnv; now?: () => Date } = {}): Promise<PersonalSettingsAnswer> {
  const refused = refusedChange(change);
  if (refused) throw refused;
  const file = personalSettingsFile(env);
  return withSettingsLock(file, async () => {
    const { document, problem } = await readDocument(file);
    if (problem) throw new PersonalSettingsError(problem.code, problem.message);
    const at = now().toISOString();
    const next: Record<string, any> = { schemaVersion: SCHEMA_VERSION, ...(document ?? {}), settings: { ...(document?.settings ?? {}) } };
    for (const [name, value] of Object.entries(change as Record<string, unknown>)) next.settings[name] = { value, source: "chosen", at };
    await write(file, next);
    return answer(next, {}, [], null, env);
  });
}
