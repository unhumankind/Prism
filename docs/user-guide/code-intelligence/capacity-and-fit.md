---
title: Session capacity and repository fit
description: "Resolve active or explicit session capacity and evaluate repository context plans against compaction budgets."
---

# Session capacity and repository fit

## Resolve active session capacity

Use the read-only `resolve_session_capacity` tool with active mode when the target implementation session is the current Codex or Claude Code session.

```json
{
  "projectRoot": "/absolute/project",
  "session": {
    "mode": "active",
    "correlationKey": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "dataDirectory": "/absolute/plugin-data"
  }
}
```

Active resolution requires the bundled hooks in `hooks/hooks.json` to be enabled and trusted by the host.
Codex skips plugin hooks until the user reviews and trusts their current definition through `/hooks`.
After a Prism install or update, trust the current hook definition and start a new root Codex task.
Send the first prompt so Codex records the effective context window.
The first subsequent tool call refreshes Prism's active capacity facts.
After it stores a fact record successfully, the hook emits a SHA-256 session correlation key and absolute plugin data directory as bounded developer context.
Pass both exact values to active capacity, fit, and consumption requests.
The hook stores only hashed session and project identities plus allowlisted model and capacity facts in the plugin data directory.
It does not store prompts, source, commands, responses, credentials, or transcripts.
The raw session identifier never appears in additional context, MCP input, or persisted public output.
Fact cleanup runs during writes, removes records older than 30 days, and evicts the oldest eligible records by modification time and file name before the fact directory exceeds 16 MiB.

The Codex adapter reads the first bounded `session_meta` transcript record to correlate the session, canonical project root, root execution, CLI version, and model provider.
On `PreToolUse`, it also reads the latest record from a bounded 256 KiB transcript tail to obtain the effective `model_context_window` reported after the first model call.
It persists neither the transcript path nor transcript content.
The active model comes from the hook event.
Prism requests the effective layered Codex configuration for the event working directory through the local app-server and stores only allowlisted capacity values and provenance.
An explicit effective threshold and scope take precedence over a registry default.
When the effective configuration proves that no threshold override exists, Prism uses the threshold policy of the registry profile that covers the host version, provider, and model.
An explicit context-window override uses that profile's reviewed default percentage after the transcript effective window is verified.
Missing, timed-out, malformed, or ambiguous effective configuration keeps capacity unsupported.
Prism rejects `body_after_prefix` accounting.
If correlated facts contain complete identity but no exact threshold, the caller may supply both capacity overrides and `compactionScope: "total"`.
Active override objects must contain both `contextWindowTokens` and `compactionThresholdTokens`.
Prism rejects partial objects instead of merging them with hook facts.
A stored `body_after_prefix` scope cannot be overridden by claiming `total`.

Active capacity returns `UNSUPPORTED` with a stable reason code when facts are absent, stale, associated with another key, cross-project, malformed, or do not prove exact total-scope capacity.
Using another valid key normally returns `NO_SESSION_FACTS` because storage is keyed by the digest.
Use explicit session input when the key or data directory does not appear, active evidence stays unsupported, or a different implementation session is the target.

## Evaluate repository fit

Use the read-only `evaluate_repository_fit` tool after `plan_repository_context` returns its token estimate.
Use `session.mode: active` for the same current session when active facts are available.
Supply the exact harness, harness version, provider, and model when the target is another session.
Supply the context already present in that session and the design context that implementation will receive.
Override the implementation reserve when the registered default does not fit the project workflow.

```json
{
  "session": {
    "harness": "codex-cli",
    "harnessVersion": "0.147.0",
    "provider": "openai",
    "model": "gpt-5.6-sol"
  },
  "costs": {
    "baseSessionContextTokens": 20000,
    "featureDesignContextTokens": 10000,
    "implementationReserveTokens": 90000
  },
  "tokenEstimate": {
    "lower": 140000,
    "expected": 145000,
    "upper": 150000
  }
}
```

The bundled registry in `src/server/session/session-capacity-registry.json` matches host, provider, and model exactly.
Each profile marks its verified host version as `exact` or `minimum`.
A `minimum` profile covers its version and every later version until a newer `minimum` profile for the same model replaces it, so a new Codex release needs no plugin update.
A version with an `exact` profile, such as a reviewed prerelease, resolves only through exact profiles.
For the bundled 272000-token Codex profiles, the 95 percent usable input window is recorded separately from the default 90 percent automatic-compaction threshold of 244800 tokens.
Supply both capacity overrides for an unregistered host, provider, or model, or for a version that no profile covers.
Prism returns `UNSUPPORTED` without a fit classification when neither path establishes exact capacity.

## Active Claude Code capacity

Claude Code does not report its compaction threshold to hooks, so active Claude Code capacity is a conservative estimate with `capacityBasis: "ESTIMATED"`.
Codex results and results built from complete explicit overrides report `capacityBasis: "ATTESTED"`.
In Claude Code the hook announces the correlation key from the first prompt, and the `PreToolUse` refresh before each Prism tool call records the facts.
The version comes from the bounded session transcript tail, the model from the hook event or the latest main-thread transcript message, and the provider from `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, or `CLAUDE_CODE_USE_FOUNDRY`.
The context window is 1000000 tokens for a model that carries the `[1m]` suffix, unless `CLAUDE_CODE_DISABLE_1M_CONTEXT` is set, and 200000 tokens otherwise.
The estimated compaction window is the smallest of that context window, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, and any numeric `autoCompactWindow` in the user, project, local, or managed settings, and defaults to 200000 tokens.
Prism reads only the `autoCompactWindow` keys from those settings files.
The threshold is 80 percent of that window after a 20000-token output reserve, or a lower `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` percentage.
A default 200000-token window gives a 144000-token threshold.
Fit evaluation uses a 60000-token implementation reserve unless the caller supplies one.
The estimate cannot observe a `/autocompact` change made inside the session or a server-side window experiment, so supply both capacity overrides when the session uses a smaller window.

## Claude Code on AWS Bedrock

For a target session other than the current one, Claude Code on AWS Bedrock is supported through explicit session input when the caller supplies the exact effective context window and compaction threshold.
This explicit path is separate from the verified Codex tuples in the bundled registry.
Prism does not claim an automatic bundled Bedrock tuple in this milestone.
The effective Claude Code threshold can depend on host settings and environment, including the auto-compact window or percentage, maximum output tokens, context-window override, and compaction-disable flags.
Supply the exact Claude Code version, Bedrock model identifier, both capacity values, and an explicit implementation reserve for fit evaluation.
Use this field template and replace every uppercase placeholder with the exact value from the target execution.

```text
session.harness = "claude-code"
session.harnessVersion = EXACT_CLAUDE_CODE_VERSION
session.provider = "aws-bedrock"
session.model = EXACT_BEDROCK_MODEL_IDENTIFIER
session.capacityOverrides.contextWindowTokens = EXACT_EFFECTIVE_CONTEXT_WINDOW_INTEGER
session.capacityOverrides.compactionThresholdTokens = EXACT_EFFECTIVE_COMPACTION_THRESHOLD_INTEGER
costs.implementationReserveTokens = EXPLICIT_IMPLEMENTATION_RESERVE_INTEGER
```

`FIT` means the upper estimate fits the repository read budget.
`SPLIT` means the lower estimate exceeds the repository read budget.
`UNCERTAIN` means the estimate overlaps the budget or contains unavailable bounds.
Inspect the returned provenance before accepting the decision.
