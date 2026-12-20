# Prism CLI usage

On Claude Code and Antigravity, `wait_for_user_gate` and `verify_slice` run through the `prism-review` MCP server so long waits and test suites stay alive in the background with heartbeats, while all other Prism workflow tools run as subcommands of the `prism` CLI.
On Codex and ACP hosts, Prism exposes all workflow tools through its sandbox-safe MCP server, so call the MCP tools directly there.
Group multiple CLI reads, checks, or state updates into one shell script or a `prism batch` call whenever their parameters are known together so the agent completes several Prism steps in one shell invocation.
In interactive Claude Code sessions, adding `Bash(prism *)` to allowed tools avoids repeated shell prompts on Prism CLI commands.

## Finding the binary and discovering tools

Run `prism` directly when the session hook adds it to `PATH` (as in Claude Code), or invoke the plugin binary directly when `prism` is not on `PATH` (as in Antigravity).
When the session start notice names a path such as `<plugin>/dist/server/bin/prism`, save it in a shell variable or invoke it directly in your script.

```bash
# Discover tools and inspect parameters or one operation on demand
prism tools
prism tools artifact
prism help update_coordination_state
prism help update_coordination_state --field changes.gateOperations
prism help update_coordination_state --op ask
prism help update_coordination_state --op ask --schema
```

Use `--field <path>` or `--op <name>` with `prism help` to narrow large schemas to a single field or operation variant, and `--schema` outputs compact JSON (add `--pretty` for indentation).

## Invoking a tool

Pass either the `snake_case` tool name (for example `get_initiative`) or its `kebab-case` alias (for example `get-initiative`).
Prism automatically fills `projectRoot` from the current working directory whenever the tool schema accepts `projectRoot`, except for `get_personal_settings` where omitting `projectRoot` reads machine-global settings (pass `--no-project-root` to omit an optional `projectRoot` explicitly).

| Input form | Example | Notes |
| --- | --- | --- |
| Scalar flags | `prism get_initiative --initiative billing` | Accepts both `--kebab-case` and `--camelCase` / `--snake_case` names |
| Dotted nested flags | `prism resolve_session_capacity --session.mode active` | Sets fields inside nested objects cleanly |
| Repeated or JSON arrays | `prism check_artifacts --paths docs/a.md --paths docs/b.md` | Repeat a flag or pass a JSON array string |
| Inline JSON base | `prism update_initiative --json '{"initiative":"billing",...}'` | Explicit `--flags` override fields in `--json` |
| Standard input or file | `prism propose_migration --input proposal.json` | Reads stdin automatically or via `--input -` when piped |

Use `--pretty` for indented JSON, `--text` for plain text blocks, and `--raw` for the full tool result envelope.
Use `--no-wait` to return immediately instead of waiting on a restarting server or blocking wait, or `--wait` when requesting an explicit blocking wait where supported.
Successful calls write JSON to standard output and exit `0`, tool errors and refusals write JSON to standard error and exit `1`, and invalid CLI usage exits `2`.

## Batching multiple Prism calls in one shell command

Write a bash script to chain dependent Prism calls cleanly in a single shell invocation while keeping every shell variable local to that script.

```bash
set -euo pipefail
roadmap=$(prism get_roadmap)
init_state=$(prism get_coordination_state --initiative billing)
rev=$(node -e 'console.log(JSON.parse(process.argv[1]).revision)' "$init_state")
prism update_initiative --initiative billing --expected-revision "$rev" --json '{"operations":[...]}'
```

When you have multiple independent or sequential Prism calls whose arguments are already known, pipe a JSON array to `prism batch` to reuse a single backend connection.

```bash
prism batch <<'EOF'
[
  { "tool": "get_roadmap" },
  { "tool": "check_artifacts" },
  { "tool": "get_coordination_state", "args": { "initiative": "billing" } }
]
EOF
```

Pass `--stop-on-error` to `prism batch` when a failure in an earlier entry should halt later entries instead of running every call and reporting all outcomes.
