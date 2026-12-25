---
title: Prism User Guide
description: "Documentation for installing, configuring, running, and reviewing work with Prism."
---

# Prism User Guide

Prism helps coding agents build from requirements you approved and decisions you recorded, and links each piece of shipped work to both.
This guide is split into focused user guides for everyday workflows and dedicated reference pages for protocol rules, storage internals, and configuration details.

## Where to start

| If you want to | Start here |
|---|---|
| Install Prism, set up a project, or configure YAML and personal settings | [Getting started](getting-started/index.md) |
| Shape ideas, design slices, run tests, review code, or ship initiatives | [Workflow](workflow/index.md) |
| Answer questions, inspect designs and diffs, or launch sessions in the browser | [Review app](review-app/index.md) |
| Share requirements, decisions, and work state across checkouts and machines | [Shared records](shared-records/index.md) |
| Search codebases, configure indexing, run structural checks, or track run costs | [Code intelligence](code-intelligence/index.md) |
| Build and run Prism as a desktop app, without a harness | [Desktop app](desktop-app.md) |
| Look up environment variables, API details, Git sync rules, or upgrade notes | [Reference](reference/index.md) |

## Guide sections

### [Getting started](getting-started/index.md)

- [Install and update Prism](getting-started/install.md): install into Claude Code, Codex, or Antigravity, update releases, pin versions, and enable Prism for a team.
- [Set up a project](getting-started/project-setup.md): run `prism:setup`, manage default artifact paths, toggle run statistics, and configure conversation offers.
- [Configure Prism](getting-started/configuration.md): use `.prism/workflow.yaml`, understand code-bound vs. project-wide settings, convert Markdown configs, and manage personal settings.

### [Workflow](workflow/index.md)

- [Shaping and design](workflow/shaping-and-design.md): shape work items, answer question rounds, review readiness/merge/split/kill gates, and design slice contracts.
- [Verification and review](workflow/verification-and-review.md): discover test commands, approve sandbox exits, isolate component changes, and resolve review loop decisions.
- [Components and dependents](workflow/components-and-dependents.md): declare repository components, review automatic proposals, and run dependent tests before shipping.
- [Shipping and history](workflow/shipping-and-history.md): pass ship prerequisites, approve correctness reviews, accept ADRs, and preserve shipped history.
- [Defects and refactoring](workflow/defects-and-refactoring.md): triage and fix defects in unshipped or shipped initiatives, and run conceptual refactoring analysis.
- [Autonomy and questions](workflow/autonomy-and-questions.md): choose autonomy levels, record who settled questions, answer in conversation when offline, and propagate browser edits.
- [Artifacts and formats](workflow/artifacts-and-formats.md): follow artifact formats, use `check_artifacts`, report format findings, and trigger format migrations.

### [Review app](review-app/index.md)

- [Navigation and layout](review-app/navigation-and-layout.md): customize appearance and settings, navigate places in the rail, manage tabs, and monitor active agents.
- [Attention](review-app/attention.md): answer questions and approvals, choose where answers go, handle format findings, and continue unanswered work.
- [Roadmap, initiatives, and slices](review-app/roadmap-and-slices.md): view the roadmap, inspect slice tabs and design views, compare verified changes, and check run totals.
- [Documents, diagrams, and notes](review-app/documents-and-notes.md): read PlantUML diagrams, compare document changes since acceptance, and write block-level notes and mentions.
- [Workspaces and the Code place](review-app/workspaces-and-code.md): switch workspaces, filter across scopes, search with the Jump palette, inspect branches in Code, and manage store connections.
- [Settings and harness plugins](review-app/settings-and-harnesses.md): understand read-only vs. writable tabs, edit initiative and workspace settings, and align harness plugins.
- [Launched sessions and the Agents page](review-app/launched-sessions.md): launch headless runs from the app, confirm permission requests, monitor the Agents page, and stop, archive, or resume runs.
- [ACP coding agents](review-app/acp-agents.md): declare local ACP agents, browse the public registry, and install, update, or remove coding agents safely.

### [Desktop app](desktop-app.md)

- [Desktop app](desktop-app.md): build and install the local alpha on macOS, Windows, or Linux, use its tray item and notifications, and replace or remove it.

### [Shared records](shared-records/index.md)

- [Artifacts, scopes, and notes in the store](shared-records/store-artifacts.md): manage workspace, repository, and component scopes, gate-only status changes, notes, and initial checkout moves.
- [Set up and sync a record store](shared-records/setup-and-sync.md): share records across machines or local worktrees, name workspaces and repositories, and read sync status.
- [Claims, conflicts, and compatibility](shared-records/collaboration-and-conflicts.md): coordinate work with slice claims, resolve record or artifact merge conflicts, and handle newer store formats.

### [Code intelligence](code-intelligence/index.md)

- [Providers and concept search](code-intelligence/providers-and-search.md): choose between native, CodeGraph, and CodeNib providers, search for reusable concepts, and handle snapshots.
- [Native indexing and components](code-intelligence/indexing.md): understand incremental builds, structure-first answers, per-component indexing, and status-bar progress.
- [Structural analysis tools](code-intelligence/structural-analysis.md): find shared dependencies, unused exports, shared literals, cohesion clusters, same-name units, and complex functions.
- [Session capacity and repository fit](code-intelligence/capacity-and-fit.md): resolve active session capacity and evaluate `FIT`, `SPLIT`, or `UNCERTAIN` against token budgets.
- [Run statistics and decision history](code-intelligence/run-statistics-and-history.md): measure pre-edit consumption, attribute costs to targets and roles, inspect run records, and record local workflow decisions.

### [Reference](reference/index.md)

- [Format migrations reference](reference/format-migrations.md): automatic read-only migration runs, statement accounting, points, groups, and store commits.
- [Git sync and code clones reference](reference/git-sync-internals.md): raw-bytes sync rules, Git config isolation, local remote hardening, file size limits, object checks, and bare code clones.
- [Personal server, logs, and security](reference/personal-server.md): shared personal server lifecycle, environment isolation, automatic release moves, graceful drain, logs, and security.
- [Review app API and launch invocations](reference/review-app-api.md): settings and harness HTTP endpoints, exact headless host invocations, and model option probing.
- [Slice reviews and verification internals](reference/slice-reviews-mcp.md): MCP slice review operations, legacy review compatibility, component boundary Git refs, and sandbox ask records.
- [Environment variables](reference/environment-variables.md): every Prism, host, and Git environment variable documented in this guide.
- [Upgrading and migrations](reference/upgrading.md): upgrade notes from 0.10.0 managed records, legacy setup migration, YAML conversion, and store/server upgrades.
