// Generated from src/server/machine-environment.mts by scripts/native-build/compile.mjs.
import { parseStoreJson } from "./workflow/store-json.mjs";
import { CREDENTIAL_VARIABLE, GIT_SETTING } from "./environment-allowlist.mjs";
import { CREDENTIAL_VARIABLE as CREDENTIAL_VARIABLE2, GIT_SETTING as GIT_SETTING2, MACHINE_VARIABLE, PLUGIN_DATA_VARIABLE, serverEnvironment } from "./environment-allowlist.mjs";
const STORE_GIT_VARIABLE = "PRISM_STORE_GIT_ENV";
function takeStoreGitSettings() {
  const carried = process.env[STORE_GIT_VARIABLE];
  delete process.env[STORE_GIT_VARIABLE];
  if (typeof carried !== "string") return {};
  try {
    const parsed = parseStoreJson(carried);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([name, value]) => GIT_SETTING.test(name) && typeof value === "string"));
  } catch {
    return {};
  }
}
const storeGitSettings = Object.freeze(takeStoreGitSettings());
function storeGitValue(env) {
  const settings = Object.fromEntries(Object.entries(env).filter(([name, value]) => GIT_SETTING.test(name) && typeof value === "string"));
  return Object.keys(settings).length ? JSON.stringify(settings) : null;
}
const SESSION_VARIABLE = /^(?:CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_DATA|PLUGIN_DATA|MCP_TOOL_TIMEOUT|CLAUDE_CONFIG_DIR|CODEX_HOME|CODEX_VERSION|CLAUDE_CODE_\w+|ANTIGRAVITY_\w+|DEBOX|DEVBOX|JETSKI_REMOTE_AGENT|JULES_SESSION_ID|PRISM_\w+)$/;
function helloVariable(name) {
  return SESSION_VARIABLE.test(name) && !/^(?:PRISM_REVIEW_APP|PRISM_REVIEW_APP_DIR|PRISM_APART_DIR|PRISM_MCP_TOOLS)$/.test(name) && !CREDENTIAL_VARIABLE.test(name);
}
const PERSONAL_CONTEXT_VARIABLE = "PRISM_PERSONAL_CONTEXT";
function takePersonalContext() {
  const marked = process.env[PERSONAL_CONTEXT_VARIABLE] === "1";
  delete process.env[PERSONAL_CONTEXT_VARIABLE];
  return marked;
}
const personalContext = takePersonalContext();
const RELEASE_NOTICE_VARIABLE = "PRISM_RELEASE_NOTICE";
function takeReleaseNotice() {
  const notice = process.env[RELEASE_NOTICE_VARIABLE];
  delete process.env[RELEASE_NOTICE_VARIABLE];
  return personalContext && typeof notice === "string" && notice ? notice : null;
}
const releaseNotice = takeReleaseNotice();
const COMMAND_ENVIRONMENT_METHOD = "notifications/prism/commandEnvironment";
let sessionCommandEnvironment = null;
function setSessionCommandEnvironment(environment) {
  if (!personalContext || environment === null || typeof environment !== "object" || Array.isArray(environment)) return false;
  const entries = Object.entries(environment).filter(([, value]) => typeof value === "string");
  sessionCommandEnvironment = Object.freeze(Object.fromEntries(entries));
  return true;
}
function sessionCommandEnvironmentOf() {
  return sessionCommandEnvironment;
}
export {
  COMMAND_ENVIRONMENT_METHOD,
  CREDENTIAL_VARIABLE2 as CREDENTIAL_VARIABLE,
  GIT_SETTING2 as GIT_SETTING,
  MACHINE_VARIABLE,
  PERSONAL_CONTEXT_VARIABLE,
  PLUGIN_DATA_VARIABLE,
  RELEASE_NOTICE_VARIABLE,
  SESSION_VARIABLE,
  STORE_GIT_VARIABLE,
  helloVariable,
  personalContext,
  releaseNotice,
  serverEnvironment,
  sessionCommandEnvironmentOf,
  setSessionCommandEnvironment,
  storeGitSettings,
  storeGitValue
};
