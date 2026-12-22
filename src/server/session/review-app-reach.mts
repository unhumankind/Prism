// Whether this session can reach a review app, read from sources that any harness can give rather than one harness's own variable,
// so that an agent records a person's chat answer only where no review app is reachable.

export type ReviewAppReach = { reachable: "reachable" | "unreachable" | "unknown"; source: "environment" | "claude-code-cloud" | "antigravity-remote" | "launched" | "none" };

const set = (value: unknown) => typeof value === "string" && value.trim() !== "";
const antigravitySession = (env: NodeJS.ProcessEnv) => (
  set(env.ANTIGRAVITY_APP_DATA_DIR)
  || set(env.ANTIGRAVITY_CONFIG_DIR)
  || set(env.ANTIGRAVITY_CONVERSATION_ID)
  || set(env.ANTIGRAVITY_SESSION_ID)
);
const antigravityRemote = (env: NodeJS.ProcessEnv) => (
  env.ANTIGRAVITY_REMOTE === "true"
  || env.ANTIGRAVITY_REMOTE === "1"
  || set(env.JETSKI_REMOTE_AGENT)
  || set(env.JULES_SESSION_ID)
  || (antigravitySession(env) && (set(env.DEBOX) || set(env.DEVBOX)))
  || (typeof env.ANTIGRAVITY_CONVERSATION_ID === "string" && env.ANTIGRAVITY_CONVERSATION_ID.includes("jetski_remote_agents"))
);

/**
 * The first source that answers, in this order: PRISM_REVIEW_APP_REACHABLE, yes or no, which any harness or ACP agent sets in its MCP server configuration;
 * a session that this machine's review app launched, which names its launch in PRISM_LAUNCH;
 * a Claude Code cloud session or an Antigravity remote sandbox, which no review app reaches; and otherwise unknown.
 */
export function reviewAppReach(env: NodeJS.ProcessEnv = process.env): ReviewAppReach {
  const declared = typeof env.PRISM_REVIEW_APP_REACHABLE === "string" ? env.PRISM_REVIEW_APP_REACHABLE.trim().toLowerCase() : "";
  if (declared === "yes") return { reachable: "reachable", source: "environment" };
  if (declared === "no") return { reachable: "unreachable", source: "environment" };
  if (set(env.PRISM_LAUNCH)) return { reachable: "reachable", source: "launched" };
  if (env.CLAUDE_CODE_REMOTE === "true" || set(env.CLAUDE_CODE_REMOTE_SESSION_ID)) return { reachable: "unreachable", source: "claude-code-cloud" };
  if (antigravityRemote(env)) return { reachable: "unreachable", source: "antigravity-remote" };
  return { reachable: "unknown", source: "none" };
}
