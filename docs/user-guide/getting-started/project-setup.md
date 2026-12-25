---
title: Set up a project
description: "Run project setup, understand default artifact directories, control run statistics, and configure conversation offers."
---

# Set up a project

## Run setup

`prism:setup` asks you one topic at a time, with what it found in the project filled in and a recommended answer, so you mostly confirm, and then writes your answers through Prism's `update_project_settings` tool, never by editing a configuration file itself.
A new project gets a `.prism/workflow.yaml`, each setting goes where [it is kept](configuration.md#where-each-setting-is-kept), and the repository's changes stay uncommitted for you to review and commit.
It covers whether the project is new or existing, the stack, a shared store with this repository's name and the workspace name, components, the tracker and commit conventions, how questions reach you, and project constraints.
How questions reach you, the review browser, whether it opens at session start, and whether a new conversation offers Prism are your [personal settings](configuration.md#personal-settings), so setup saves them for you on this machine with `update_personal_settings` and writes none of them into the project's settings.
In Claude Code the questions use the structured question prompt; elsewhere they are numbered options in the message.
Setup never asks for a test command, because design [discovers each one](../workflow/verification-and-review.md#discovered-test-commands), and it keeps any `Test command` line or `testCommand` value that an earlier setup wrote.

When the project's configuration is still `.prism/workflow.md`, setup first shows you the [conversion's](configuration.md#convert-a-markdown-configuration) preview in words, what moves to the file, what moves to the record store, which personal settings you adopt, and how many notes it keeps, and converts only after you agree, because Prism changes no setting of a Markdown configuration.
Setup stays the owner of the project's settings after the first run.
Run it again, or the agent runs it for you, when you add a lint or BDD tool, when you bring in another repository, or when Prism reports a setting or record from an earlier version.
During an orchestrated run, the orchestrator runs setup between slices in a child agent and asks you its questions on Attention.
Setup never adds a component declaration, store, or repository name that you did not approve.

See [Upgrading and migrations](../reference/upgrading.md#migrating-an-older-setup) if your repository still holds `.claude/workflow-config.md` or legacy `map.puml` and roadmap files.

## Project files and default paths

Prism stores its configuration in `.prism/workflow.yaml` (or `.prism/workflow.md` in older setups), and all configured paths resolve from the project root.

| Content | Default path |
|---|---|
| EARS requirements | `docs/requirements/` |
| Architecture decisions | `docs/ADRs/` |
| Slice designs and recovery notes | `docs/plans/` |
| Gherkin feature files | `docs/Features/` |
| Roadmap | `docs/roadmap.md` |
| Glossary | `docs/Glossary.md` |
| User documentation | `docs/user-guide/` |

With a [record store](../shared-records/setup-and-sync.md), the requirements, architecture decisions, slice designs, roadmap view, and glossary live in the store at these paths, while feature files and user documentation stay in the project.

The roadmap Markdown and each initiative's `initiative.md` are generated views of records that agents change only through Prism's MCP tools.
Slices have titles such as `Download signed reports`, while stable slugs identify slices and artifact paths.
The analysis runtime, models, indexes, and retained evidence live in the plugin data directory or your private Prism cache, never in your repository.

## Run statistics collection

Prism collects run statistics by default whenever its hooks are installed.
To stop collection for a project, set `runStatistics.collection` to `off` in `.prism/workflow.yaml` (or under `project` without a store), or add this section to a Markdown `.prism/workflow.md`:

```markdown
## Run statistics
- Collection: off
```

The value is case-insensitive, and any other value or an absent setting leaves collection on.
While collection is off, or while Prism cannot read the workflow configuration, the hooks store no run-statistics trace and read no transcript usage, and pre-edit observations continue unchanged.
`summarize_session_consumption` then reports `runMeasures.collection` as `off` or `unknown` with no executions, as described in [Run statistics and decision history](../code-intelligence/run-statistics-and-history.md#run-measures-and-call-attribution).
Its `runMeasures.recorded` totals then report every measure as `unavailable` rather than zero, while existing run records still report `runTotals` through `get_review` and `get_initiative`, as described in [Immutable run records and run totals](../code-intelligence/run-statistics-and-history.md#immutable-run-records-and-run-totals).

## Offer at the start of a conversation

When you start a new conversation, or clear one, Prism tells the agent it is available.
If your first request asks for code that adds or changes behavior your requirements, ADRs, or feature files describe, the agent asks once whether to run it through Prism, and on yes it starts `prism:orchestrate` with your request.
In a project without `.prism/workflow.yaml` or `.prism/workflow.md`, it offers `prism:setup` instead.
It does not ask about a question on the code, a change that no requirement or ADR covers, such as a color or a typo, or a request that already names a Prism skill.
When questions already wait on you in an initiative, it offers to resume that initiative.
A resumed conversation and a child agent get no offer.
Set your [personal setting](configuration.md#personal-settings) `sessionOffer` to `off`, or the environment variable `PRISM_SESSION_OFFER=off`, to turn the offer off.
In Codex the offer needs Prism's hooks to be trusted through `/hooks`, like gate answers and run totals.
