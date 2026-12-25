import { parseStoreJson } from "./workflow/store-json.mjs";
import { CREDENTIAL_VARIABLE, GIT_SETTING } from "./environment-allowlist.mjs";

export { CREDENTIAL_VARIABLE, GIT_SETTING, MACHINE_VARIABLE, PLUGIN_DATA_VARIABLE, serverEnvironment } from "./environment-allowlist.mjs";

// The environment variables that Prism's own processes pass on, as allowlists: the personal server inherits the environment of whichever
// session started it, so anything it passes to the app, a session's context, a hook, or a launched run is chosen by name, never everything
// but a denylist, and no credential, Node preload, or other session's variable can slip through under a name nobody listed.

/**
 * The variable in which the personal server hands a session's context its own Git settings, as JSON, for the server's store clones alone.
 * Only the server sets it, a hello cannot, and the context takes it out of its own environment as it starts, so the store's Git commands
 * read it and nothing else the context runs, such as a test command, a project's Git, a hook's command, or a launched run, ever sees it.
 */
export const STORE_GIT_VARIABLE = "PRISM_STORE_GIT_ENV";

function takeStoreGitSettings() {
  const carried = process.env[STORE_GIT_VARIABLE];
  delete process.env[STORE_GIT_VARIABLE];
  if (typeof carried !== "string") return {};
  try {
    const parsed = parseStoreJson(carried);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([name, value]) => GIT_SETTING.test(name) && typeof value === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

/** The server's Git settings that this process was handed for its store Git commands, taken out of its environment when this module loads. */
export const storeGitSettings: Readonly<Record<string, string>> = Object.freeze(takeStoreGitSettings());

/** The JSON value of STORE_GIT_VARIABLE for a context: the Git settings of an environment, or null when it has none. */
export function storeGitValue(env: NodeJS.ProcessEnv) {
  const settings = Object.fromEntries(Object.entries(env).filter(([name, value]) => GIT_SETTING.test(name) && typeof value === "string"));
  return Object.keys(settings).length ? JSON.stringify(settings) : null;
}

/**
 * The variables that Prism reads from a session, as one list: a relay's hello carries each of them that the relay has, apart from those
 * that helloVariable refuses, and a session's context takes them from its hello alone.
 */
export const SESSION_VARIABLE = /^(?:CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_DATA|PLUGIN_DATA|MCP_TOOL_TIMEOUT|CLAUDE_CONFIG_DIR|CODEX_HOME|CODEX_VERSION|CLAUDE_CODE_\w+|ANTIGRAVITY_\w+|DEBOX|DEVBOX|JETSKI_REMOTE_AGENT|JULES_SESSION_ID|PRISM_\w+)$/;

/** Whether a session variable may travel in a hello: never one that places a relay's own state folders, and never a credential. */
export function helloVariable(name: string) {
  return SESSION_VARIABLE.test(name) && !/^(?:PRISM_REVIEW_APP|PRISM_REVIEW_APP_DIR|PRISM_APART_DIR|PRISM_MCP_TOOLS)$/.test(name) && !CREDENTIAL_VARIABLE.test(name);
}

/**
 * The marker by which the personal server starts a session's context or a hook: such a process runs Prism's code itself rather than
 * relaying back to the server. It is taken out of the environment when this module loads, so a test command, a hook, or a plugin MCP
 * server that the process starts never inherits it and relays as any session's does.
 */
export const PERSONAL_CONTEXT_VARIABLE = "PRISM_PERSONAL_CONTEXT";

function takePersonalContext() {
  const marked = process.env[PERSONAL_CONTEXT_VARIABLE] === "1";
  delete process.env[PERSONAL_CONTEXT_VARIABLE];
  return marked;
}

/** Whether the personal server started this process as a session's context or hook. */
export const personalContext = takePersonalContext();

/**
 * The sentence by which the personal server tells a session of another plugin release, at its start, both releases and how to align
 * them; only the server sets it, for its session-start facts hook, and it is taken out of the environment as this module loads, so
 * nothing the hook starts inherits it and a process that the server did not start never reads one.
 */
export const RELEASE_NOTICE_VARIABLE = "PRISM_RELEASE_NOTICE";

function takeReleaseNotice() {
  const notice = process.env[RELEASE_NOTICE_VARIABLE];
  delete process.env[RELEASE_NOTICE_VARIABLE];
  return personalContext && typeof notice === "string" && notice ? notice : null;
}

/** The release sentence that the personal server gave this hook, or null. */
export const releaseNotice = takeReleaseNotice();

/**
 * The notification by which the personal server hands a session's context the whole environment of that session, for the commands the
 * context runs on the session's behalf, such as verify_slice's test command. The context keeps it in memory, takes it only while the
 * personal server started it, and no record, log, or other session's context ever holds it.
 */
export const COMMAND_ENVIRONMENT_METHOD = "notifications/prism/commandEnvironment";

let sessionCommandEnvironment: Readonly<Record<string, string>> | null = null;

/** Keeps the environment of the session that this context serves, as the personal server handed it; only a personal context takes one. */
export function setSessionCommandEnvironment(environment: unknown) {
  if (!personalContext || environment === null || typeof environment !== "object" || Array.isArray(environment)) return false;
  const entries = Object.entries(environment as Record<string, unknown>).filter(([, value]) => typeof value === "string") as [string, string][];
  sessionCommandEnvironment = Object.freeze(Object.fromEntries(entries));
  return true;
}

/** The environment of the session that this context serves, or null when this process serves its session directly or the session sent none. */
export function sessionCommandEnvironmentOf() {
  return sessionCommandEnvironment;
}
