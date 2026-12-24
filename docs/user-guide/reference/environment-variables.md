---
title: Environment variables
description: "Reference for all Prism, host, and Git environment variables used by the plugin, MCP server, and review app."
---

# Environment variables

## Prism configuration and runtime

| Variable | Effect | Details |
|---|---|---|
| `PRISM_REVIEW_APP_DIR` | Overrides Prism's application/state folder (`~/Library/Application Support/Prism`, `%LOCALAPPDATA%\Prism`, `$XDG_STATE_HOME/prism`, or `~/.local/state/prism`); a preview plugin (`channel.json` at its root) uses the folder with `-preview` appended, never clones a store, and refuses a local-folder store or a project without a record store with `store_unavailable`. | [Application folder](../shared-records/setup-and-sync.md#application-folder) |
| `PRISM_REVIEW_APP=off` | Disables the shared personal server for Prism development so each session and hook runs its own process and review server. | [Opening at session start and CLI commands](personal-server.md#opening-at-session-start-and-cli-commands) |
| `PRISM_REVIEW_BROWSER_ON_START=off` | Prevents opening the review browser when a session starts, regardless of personal settings. | [Personal settings](../getting-started/configuration.md#personal-settings) |
| `PRISM_REVIEW_APP_REACHABLE` | Set to `yes` or `no` in the MCP server's or CLI process's environment to indicate whether a session can reach a review app. | [Answering in the conversation](../workflow/autonomy-and-questions.md#answering-in-the-conversation) |
| `PRISM_MCP_TOOLS` | Comma-separated allowlist restricting which tools the MCP relay lists on `tools/list` (`wait_for_user_gate,verify_slice` in `.claude-mcp.json` and `mcp_config.json`; stripped from shared personal server contexts and overridden by `PRISM_MIGRATION_RUN`). | [Opening at session start and CLI commands](personal-server.md#opening-at-session-start-and-cli-commands) |
| `PRISM_SESSION_OFFER=off` | Turns off offering Prism at the start of a new conversation, regardless of personal settings. | [Offer at the start of a conversation](../getting-started/project-setup.md#offer-at-the-start-of-a-conversation) |
| `PRISM_ACP_AGENTS` | Path to the `acp-agents.json` file declaring local ACP coding agents. | [Declare agents in acp-agents.json](../review-app/acp-agents.md#declare-agents-in-acp-agentsjson) |
| `PRISM_ACP_REGISTRY_URL` | Overrides the public ACP registry URL (must use `https`, or `http` to `127.0.0.1` or `localhost`). | [Agents from the public registry](../review-app/acp-agents.md#agents-from-the-public-registry) |
| `PRISM_HARNESS_SANDBOX` | Overrides harness sandbox detection (`none`, `sandboxed`, or `inherited`). | [Where the command runs and sandbox exits](../workflow/verification-and-review.md#where-the-command-runs-and-sandbox-exits) |
| `PRISM_VERIFY_TIMEOUT_MINUTES` | Overrides the 30-minute default timeout for verification runs. | [Verification runs and outputs](../workflow/verification-and-review.md#verification-runs-and-outputs) |
| `PRISM_DEPENDENTS_GRAPH_WAIT_MINUTES` | Sets how many minutes (1 to 1440, default 10) a dependents' run waits for component structure indexes. | [How Prism derives dependencies](../workflow/components-and-dependents.md#how-prism-derives-dependencies) |
| `PRISM_INDEX_STALL_MINUTES` | Sets how many minutes (1 to 1440, default 10) an index build may go without progress before stalling. | [Incremental builds, saved embeddings, and stalls](../code-intelligence/indexing.md#incremental-builds-saved-embeddings-and-stalls) |
| `PRISM_CODEGRAPH_COMMAND` | Path or command for the external CodeGraph `1.6.x` executable when not on `PATH`. | [Prepare an external provider](../code-intelligence/providers-and-search.md#prepare-an-external-provider) |
| `PRISM_CODENIB_COMMAND` | Path or command for CodeNib `0.2.3`; overrides the project configuration and `PATH`. | [Prepare an external provider](../code-intelligence/providers-and-search.md#prepare-an-external-provider) |
| `PRISM_RUN_OPTIONS_TIMEOUT_MS` | Wait timeout in milliseconds (200 to 60000, default 20000) when probing a host for its models and options. | [Probing host models and efforts](review-app-api.md#probing-host-models-and-efforts) |
| `PRISM_LAUNCH_STOP_GRACE_MS` | Wait in milliseconds (default 10000) after stopping a launched session before ending the host process. | [Stop, resume, or continue a session](../review-app/launched-sessions.md#stop-resume-or-continue-a-session) |
| `PRISM_APART_DIR` | Directory for store clones when a session runs apart from the personal server; a preview plugin uses it with `-preview` appended. | [Connecting sessions and running apart](personal-server.md#connecting-sessions-and-running-apart) |
| `PRISM_LOG_LEVEL` | Log verbosity (`debug`, `info` default, `warn`, `error`, or `off`). | [Logs](personal-server.md#logs) |
| `PRISM_LOG_DIR` | Overrides the folder where `logs/prism.log` is written. | [Logs](personal-server.md#logs) |
| `PRISM_STORE_FORMAT` | Test setting: acts as a release at an earlier store format when set to a whole number below the release's format. | [When a newer Prism changed the store](../shared-records/collaboration-and-conflicts.md#when-a-newer-prism-changed-the-store) |
| `PRISM_LAUNCH` | Set internally by the review app on launched sessions to pass the launch id. | [Launched session invocations](review-app-api.md#launched-session-invocations) |
| `PRISM_MIGRATION_RUN` | Set internally on read-only format migration sessions to scope the server to one run id. | [Launched session invocations](review-app-api.md#launched-session-invocations) |
| `PRISM_MIGRATION_PROJECT` | Set internally on read-only format migration sessions to pass the checkout's real path. | [Launched session invocations](review-app-api.md#launched-session-invocations) |
| `PRISM_STARTED_BY=desktop` | Set by the desktop app when starting the shared server so `review-app.json` records `startedBy: "desktop"`. | [Shared personal server lifecycle](personal-server.md#shared-personal-server-lifecycle) |

## Host and harness variables

| Variable | Role | Details |
|---|---|---|
| `CLAUDE_CONFIG_DIR` | Overrides `~/.claude`; passed from connected sessions for reading `autoCompactWindow` and `.claude.json` `oauthAccount.accountUuid`, and forwarded to format migration runs, while harness plugin setup targets `~/.claude`. | [Environment variable isolation](personal-server.md#environment-variable-isolation) |
| `CODEX_HOME` | Overrides `~/.codex` for thread lock checks and format migration runs, while harness plugin setup targets `~/.codex`. | [Who asked a question](../review-app/attention.md#who-asked-a-question) |
| `ANTIGRAVITY_CONFIG_DIR` | Overrides `~/.gemini/config` when running Antigravity; harness plugin setup still targets `~/.gemini/config`. | [Harness plugin management API](review-app-api.md#harness-plugin-management-api) |
| `CLAUDE_PROJECT_DIR` | Canonical project directory used to identify Claude Code sessions in consumption traces. | [Summarize pre-edit consumption](../code-intelligence/run-statistics-and-history.md#summarize-pre-edit-consumption) |
| `CLAUDE_PLUGIN_DATA` | Plugin data directory set by Claude Code; stripped from verification test command environments. | [Where the command runs and sandbox exits](../workflow/verification-and-review.md#where-the-command-runs-and-sandbox-exits) |
| `CLAUDE_VERSION` | Optional host version variable; Claude traces do not require it when `CLAUDE_PROJECT_DIR` proves identity. | [Summarize pre-edit consumption](../code-intelligence/run-statistics-and-history.md#summarize-pre-edit-consumption) |
| `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, `CLAUDE_CODE_USE_FOUNDRY` | Identify the active Claude Code provider and are forwarded to format migration runs. | [Active Claude Code capacity](../code-intelligence/capacity-and-fit.md#active-claude-code-capacity) |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`, `CLAUDE_CODE_DISABLE_1M_CONTEXT` | Control estimated Claude Code context window and compaction threshold calculations. | [Active Claude Code capacity](../code-intelligence/capacity-and-fit.md#active-claude-code-capacity) |
| `MCP_TOOL_TIMEOUT` | Host MCP tool timeout setting; Prism supplies its own ~27-hour wait timeout instead. | [Answering in the browser and tool timeouts](upgrading.md#answering-in-the-browser-and-tool-timeouts) |
| `ENABLE_CLAUDEAI_MCP_SERVERS=false` | Set internally on read-only format migration sessions to disable claude.ai connectors. | [Launched session invocations](review-app-api.md#launched-session-invocations) |
| `UV_PYTHON_DOWNLOADS=never` | Set internally during `uvx` ACP agent installation so `uv` uses only an existing Python on the machine. | [Install, update, or remove an agent](../review-app/acp-agents.md#install-update-or-remove-an-agent) |

## Git, network, and system variables

| Variable | Role | Details |
|---|---|---|
| `HTTPS_PROXY`, `NO_PROXY` | Proxy configuration used for native runtime/model downloads (Node 22.21+) and preserved in the personal server. | [Choose a repository provider](../code-intelligence/providers-and-search.md#choose-a-repository-provider) |
| `NODE_USE_ENV_PROXY=1` | Set by Prism for its own downloads and launched ACP sessions; stripped from verification test runs. | [Environment variable isolation](personal-server.md#environment-variable-isolation) |
| `NODE_OPTIONS` | Stripped from the shared personal server's inherited environment. | [Environment variable isolation](personal-server.md#environment-variable-isolation) |
| `GIT_ALLOW_PROTOCOL`, `GIT_PROTOCOL_FROM_USER` | Git transport policy respected by automatic code clones. | [Automatic code clones](git-sync-internals.md#automatic-code-clones) |
| `GIT_CONFIG_*`, `GIT_SSH_COMMAND`, `GIT_ASKPASS` | Preserved on the personal server for store syncs, and stripped from launched sessions and verification commands. | [Environment variable isolation](personal-server.md#environment-variable-isolation) |
| `GIT_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ICASE_PATHSPECS`, `GIT_ATTR_SOURCE` | Excluded from Prism's store Git commands so inherited variables cannot redirect store operations. | [Git configuration and ref isolation](git-sync-internals.md#git-configuration-and-ref-isolation) |
| `DISPLAY`, `WAYLAND_DISPLAY` | Display environment forwarded to `zenity` or `kdialog` for out-of-browser confirmation dialogs on Linux and BSD. | [Confirmation outside the browser](../review-app/launched-sessions.md#confirmation-outside-the-browser) |
| `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `APPDATA`, `LOCALAPPDATA`, `HOME`, `PATH` | Standard OS directories and executable search path (`PATH`) read for state, configs, and host discovery. | [Application folder](../shared-records/setup-and-sync.md#application-folder) |
| `DATABASE_URL`, `MYSQL_PWD`, `JAVA_HOME`, `VIRTUAL_ENV`, `PLAYWRIGHT_BROWSERS_PATH` | Credentials and tool paths stripped from the shared personal server, while `JAVA_HOME`, `VIRTUAL_ENV`, and `PLAYWRIGHT_BROWSERS_PATH` reach verification commands from the calling session. | [Environment variable isolation](personal-server.md#environment-variable-isolation) |
