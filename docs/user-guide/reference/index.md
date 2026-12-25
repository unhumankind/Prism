---
title: Reference
description: "Technical references for format migrations, Git store internals, personal server behavior, HTTP APIs, MCP slice reviews, environment variables, and upgrades."
---

# Reference

This section collects technical specifications, internal storage layouts, CLI/API details, and upgrade notes referenced from the user guides.

| Page | Covers |
|---|---|
| [Format migrations reference](format-migrations.md) | Automatic migration runs, read-only session isolation, statement checks, points, groups, and store commits |
| [Git sync and code clones reference](git-sync-internals.md) | Shared store layout, raw-bytes sync, Git config isolation, local remote hardening, limits, push object checks, and bare code clones |
| [Personal server, logs, and security](personal-server.md) | Shared personal server lifecycle, env var isolation, running apart, automatic release moves, graceful drain, CLI restart, logs, and security |
| [Review app API and launch invocations](review-app-api.md) | Settings and harness HTTP endpoints, exact headless host invocations, and model option probing |
| [Slice reviews and verification internals](slice-reviews-mcp.md) | MCP slice review operations, legacy review compatibility, component boundary Git refs, and sandbox ask records |
| [Environment variables](environment-variables.md) | Every Prism, host, and Git environment variable documented in this guide |
| [Upgrading and migrations](upgrading.md) | Managed records in 0.10.0, `.claude/workflow-config.md` migration, YAML conversion, older store/server upgrades, and tool timeouts |
