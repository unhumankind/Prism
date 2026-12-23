import { parseStoreJson } from "./workflow/store-json.mjs";

// The environment variables that Prism's own processes pass on, as allowlists: the personal server inherits the environment of whichever
// session started it, so anything it passes to the app, a session's context, a hook, or a launched run is chosen by name, never everything
// but a denylist, and no credential, Node preload, or other session's variable can slip through under a name nobody listed.

/**
 * The operating system's and the machine's variables: where programs, the home and temporary folders, the locale, the display, the
 * D-Bus session, the SSH agent, the network proxy, and the trusted certificates are. A proxy URL can carry a user and password; it is
 * the machine's network setting, so it is the one such value that passes.
 */
export const MACHINE_VARIABLE = /^(?:PATH|PATHEXT|HOME|USER|USERNAME|LOGNAME|SHELL|TERM|LANG|LANGUAGE|LC_[A-Z]+|TZ|TMPDIR|TMP|TEMP|XDG_[A-Z_]+|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|SSH_AUTH_SOCK|HTTPS?_PROXY|https?_proxy|ALL_PROXY|all_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|NODE_USE_ENV_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|GIT_SSL_CAINFO|GIT_SSL_CAPATH|GIT_TERMINAL_PROMPT|SYSTEMROOT|SystemRoot|SYSTEMDRIVE|SystemDrive|WINDIR|windir|COMSPEC|ComSpec|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|PROGRAMDATA|ProgramData|PROGRAMFILES|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|Path)$/;

/** Git's settings given in the environment, which can carry a credential or an SSH key, and which only the app's own store syncs use. */
export const GIT_SETTING = /^(?:GIT_CONFIG_COUNT|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG_NOSYSTEM|GIT_SSH|GIT_SSH_COMMAND|GIT_SSH_VARIANT|GIT_ASKPASS|SSH_ASKPASS)$/;

/** The plugin's own data folder on this machine, which every session of the plugin shares and which places older store clones. */
export const PLUGIN_DATA_VARIABLE = /^(?:PLUGIN_DATA|CLAUDE_PLUGIN_DATA)$/;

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

/**
 * A variable whose name says it holds a credential, in any letter case: a token, a key, a personal access token, a secret, a password,
 * or a passphrase, such as GITHUB_TOKEN, OPENAI_API_KEY, PRISM_GITHUB_PAT, MYSQL_PWD, or CLAUDE_CODE_CLIENT_KEY_PASSPHRASE. No such variable
 * reaches the personal server, a session's context, or anything they run, whatever list would otherwise pass it.
 */
export const CREDENTIAL_VARIABLE = /(?:_TOKEN|_KEY|_PAT|_PWD|_PASSWD|_AUTH)$|SECRET|PASSWORD|PASSPHRASE|APIKEY|CREDENTIAL/i;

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
