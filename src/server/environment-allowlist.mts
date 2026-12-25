// The allowlist of the personal server's environment, apart from every module that reads the environment as it loads: the desktop entry
// filters its own environment through it before it loads any other server module, and machine-environment re-exports it, so the
// allowlist exists once for the plugin's start of the server and for the desktop entry.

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
 * A variable whose name says it holds a credential, in any letter case: a token, a key, a personal access token, a secret, a password,
 * or a passphrase, such as GITHUB_TOKEN, OPENAI_API_KEY, PRISM_GITHUB_PAT, MYSQL_PWD, or CLAUDE_CODE_CLIENT_KEY_PASSPHRASE. No such variable
 * reaches the personal server, a session's context, or anything they run, whatever list would otherwise pass it.
 */
export const CREDENTIAL_VARIABLE = /(?:_TOKEN|_KEY|_PAT|_PWD|_PASSWD|_AUTH)$|SECRET|PASSWORD|PASSPHRASE|APIKEY|CREDENTIAL/i;

/**
 * The variables that only the process that sets them reads, never the server it starts: who started it, the marks of a session's
 * context, the app folder, which the starter names itself, the store Git settings that the server hands its contexts, the choice of a
 * session's MCP tools, the mark of a start that chose its server, and a launch's own.
 */
const NOT_PASSED = /^(?:PRISM_STARTED_BY|PRISM_PERSONAL_CONTEXT|PRISM_REVIEW_APP_DIR|PRISM_STORE_GIT_ENV|PRISM_MCP_TOOLS|PRISM_START_HERE|PRISM_LAUNCH_\w+)$/i;

/**
 * The personal server's environment, and so every run, hook, and harness command it starts: the machine's variables, Git's settings, the
 * plugin's data folder, and Prism's settings other than the starter and control variables, and never a credential, whatever its name.
 */
export function serverEnvironment(base: NodeJS.ProcessEnv) {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || NOT_PASSED.test(name) || CREDENTIAL_VARIABLE.test(name)) continue;
    if (MACHINE_VARIABLE.test(name) || GIT_SETTING.test(name) || PLUGIN_DATA_VARIABLE.test(name) || /^PRISM_\w+$/.test(name)) environment[name] = value;
  }
  return environment;
}
