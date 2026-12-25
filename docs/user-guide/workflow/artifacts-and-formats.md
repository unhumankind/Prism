---
title: Artifacts and formats
description: "Check artifact formats, enforce valid writes, report format findings, and trigger automatic format migrations."
---

# Artifacts and formats

## Supported artifact formats

Requirement files, ADRs, the glossary, and feature files each have one format with a version, a list of rules, and a complete example that conforms to it.
Each format's reference sits beside the skill that writes the artifact:

| Artifact | Reference | What it requires |
|---|---|---|
| Requirement file | `skills/write-requirements/references/requirement-format.md` | A `# <capability>` title, `Status:`, `Created:`, and `Approved:` lines, the Problem, Goals, Non-goals, and Design questions sections, and numbered sections with anchors and the Pattern, Disposition, Requirement, Rationale, and Related fields, with at most one `Supersedes:` line anywhere after Disposition, and at most one sentence that says `shall` in each `Requirement:` line, so each numbered section states one requirement, where a period after an abbreviation such as `e.g.` or inside a code span ends no sentence |
| ADR | `skills/write-adr/references/adr-format.md` | A `# <decision>` title, `Status:` and `Created:` lines, and the eight sections from Requirements to Decision Log, where only the Decision Log may be empty and every link in Requirements is a relative `.md` link, written as one link to a requirement section per list item |
| Glossary | `skills/workflow/references/glossary-format.md` | A `# <name>` title and a purpose paragraph, then terms, each a `## <term>` heading after an `<a id="<id>"></a>` anchor, a definition whose first sentence stands on its own, and a `Source:` line that links the Approved requirement section or Accepted ADR that introduced it |
| Feature file | `skills/write-feature/references/feature-format.md` | A `Feature:` line, and Rules that each link a requirement and hold examples with Given, one When, and Then steps |

## The unknown rule and glossary sources

Any required value or section body may be the single word `unknown` when nobody knows it yet, except a title, a status, or an identity.
Only an undecided artifact may leave a value unknown: a requirement file while its status is Draft and an ADR while its status is Proposed, read as the status Prism recorded in a project with a record store.
An `unknown` value in any other artifact, such as an Approved requirement file, an Accepted ADR, a glossary, or a feature file, breaks the format's `unknown` rule, such as `requirements.unknown`.
A glossary term whose sources are a Draft requirement, a Proposed or Declined ADR, or a missing file is reported, and so is a term whose every source was withdrawn or superseded.
So agents add a term to the glossary once its source is decided: when a person approves the requirement file or amendment that introduces it, and when an ADR that introduces it is accepted.

## Checking artifacts

Agents check artifacts with the `check_artifacts` tool.
Without paths it checks every `.md` file other than `README.md` up to four folders below the configured Requirements and ADRs paths, every `.feature` file up to four folders below the Feature files path, and the configured Glossary file.
A path set to `n/a` in `.prism/workflow.yaml` or `.prism/workflow.md` is not checked.
For each artifact it reports whether it conforms, each broken rule by its id, such as `requirements.fields`, with its line and a message, and each value written as `unknown`.
It also lists each finding that an agent reported for the artifact's current version, with the rule `<type>.reported`, such as `requirements.reported`, so the artifact does not conform until its content changes.
A path that lies under none of the configured paths is refused with `artifact_type_unknown`, and a path that does not exist with `artifact_missing`.

In a project that names a record store, requirement files, ADRs, and glossaries live in the store, and `check_artifacts` reads them from every scope the checkout sees: the workspace, its repository, and that repository's components.
Feature files stay in the checkout and are read there.
Each result names its artifact by path and scope, where the scope is the one `get_artifact` returns, or `null` for a checkout file, and a path that several scopes hold is listed once for each scope.
To check one copy, pass a paths entry as `{ "path": "docs/Glossary.md", "scope": "workspace" }`, with `scope` set to `workspace`, `repository`, or `component` together with `component`.
A path that two scopes hold is refused with `artifact_ambiguous`, listing their scopes, until you name one, and a scope on a feature file, or in a project without a store, is refused with `scope_invalid`.
When the store cannot be used, the check is refused with the store's own refusal, such as `store_unavailable`, and never falls back to copies in the checkout.
A glossary source counts by the status Prism recorded for the requirement or ADR, so a `Status:` line that differs from it is no finding.
Each glossary resolves its sources in its own scope first, then in its repository's scope for a component, then in the workspace, so a glossary has the same findings in every checkout that sees it, and a source that only another scope holds is reported as outside the glossary's scope.
Each scope's glossary is checked on its own, so one term id in two glossaries is no finding.

## Writes that break a format

In a project with a record store, Prism checks every write it makes to a requirement file, ADR, or glossary against the current format, as `check_artifacts` would check the content it leaves.
This covers an agent's `update_artifact` write or edit, a person's approval in the review browser, which rewrites the file's `Status:` and `Approved:` lines, and a ship that sets ADRs Accepted.
A format migration run checks each target it would write, in the store and in the checkout, as a write is checked, with the run's own glossary sources counted as decided.
A write whose content breaks the format is refused with `artifact_nonconforming`, which names each artifact, its scope, and its broken rule ids, and the refused update, approval, or ship changes nothing.
A new requirement file is recorded as Draft whatever its `Status:` line says, so it may hold `unknown` values, while approving a file that still holds one is refused and its question stays open.
Removing a file, moving it to another scope, and the move of a checkout's files into the store keep the bytes as they are and are not checked, so a moved file that breaks its format shows its findings in its new scope.
Plan files, diagrams, the roadmap view, and files an agent writes in the checkout without Prism are not checked by a write.

## Reported findings

An agent that finds a break of a format that `check_artifacts` does not see reports it with the `report_format_finding` tool, giving the artifact, a plain-text message of at most 500 characters on one line, and optionally the line it is on.
Prism records the finding against the artifact's current version and never changes the artifact, and a second report of the same version, line, and message returns the first finding.
`check_artifacts` and Attention list the finding until the artifact's content changes, and the review browser shows its message as plain text.
Reported findings live under `format-findings/` in the record store, whose sync shares them with every checkout, or under `.prism/format-findings/` in a project without a store.

## Work that cites a nonconforming artifact

Prism refuses new work that builds on an artifact that breaks its format, because a contract or plan that cites it would rest on rules nobody can check.
The refusal is `artifact_nonconforming`, and it applies to these requests:

- Creating or splitting an initiative, reporting a defect, or adding a fix with `update_initiative`, for each requirement file the request references.
- Proposing or accepting a design, for each requirement file, ADR, glossary, or feature file that a Markdown link in the scope's or a planned slice's `slice.md` points to, and for each frozen test that is a `.feature` file.
- Adding a roadmap entry with `update_roadmap`, for each requirement file the entry references, and updating one, for each requirement file the update adds to the entry's references.

Prism checks what a request cites before anything else except its arguments, and a refused request changes nothing.
The refusal lists each artifact with its path, its scope, its type, its findings, and `migration`, the state of its format migration run as `check_artifacts` reports it, or null.
Its message names each artifact with its broken rule ids, followed by one sentence on the state of its migration:

| State of the migration | Sentence |
|---|---|
| `starting`, `running`, or `continuing` | `Prism is migrating it into its format in the run <run id>.` |
| `asking` | `Its format migration <run id> waits for your answers on Attention.` |
| `waiting-for-host` | `Its format migration <run id> waits for an available host.` |
| `failed` | `Its format migration <run id> failed: <reason> Run it again from Attention.` |
| No run, for a feature file | `Prism does not migrate feature files, so bring it into its format in a change of its own.` |
| No run otherwise | `Prism has not started its format migration yet.` |

The refusal never asks for or offers a migration, since Prism starts the run of a nonconforming requirement file, ADR, or glossary by itself when it checks what the request cites.
Only a file that `check_artifacts` lists as an artifact is cited, so a link to a `README.md`, a diagram, or a file more than four folders below its configured folder refuses nothing.
A value written as `unknown` refuses work that cites a requirement file that is not a Draft or an ADR that is not Proposed, like any other `<type>.unknown` finding, while an `unknown` value in a Draft requirement file or a Proposed ADR refuses nothing.
A cited file that does not exist refuses nothing, and records that already cite a nonconforming artifact still load.

To go on, send the refused request again once the artifact's migration is applied, answer the run's question on Attention when it asks, or bring a feature file into its format in a change of its own.
With a record store, a requirement reference cites every copy that a scope the checkout sees holds at its path, and a link in a `slice.md` cites the copy in that `slice.md`'s scope, else the only copy a seen scope holds, else every copy.
The message then names a store artifact as `<path> in scope <label>`, followed by the state of that copy's migration.

## Format migrations

A format migration converts an artifact that breaks its format into the current format.
Whenever Prism checks a project's artifacts, it starts one format migration run automatically for each new set of nonconforming requirement files, ADRs, or glossaries in a scope; Prism does not migrate feature files.
When a migration run needs your input on an `unknown` value, a conflicting entry, or removing a source file, it asks on [Attention](../review-app/attention.md#format-migration-runs-on-attention) and you answer on the file's page.
See [Format migrations reference](../reference/format-migrations.md) for how migration runs launch, check statements, settle points, and apply changes.
