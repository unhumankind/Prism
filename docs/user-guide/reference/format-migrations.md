---
title: Format migrations reference
description: "Automatic format migration runs, read-only session isolation, statement accounting, points, groups, and store commits."
---

# Format migrations reference

A format migration converts one artifact that breaks its format into its format.
It is not the move of a checkout's files into a record store.
Prism migrates requirement files, ADRs, and glossaries by itself, in format migration runs, and never migrates a feature file.

## Runs, sets, and states

Whenever Prism checks a project's artifacts, through `check_artifacts`, Attention, `report_format_finding`, or the check of work that cites an artifact, it starts one run for each new set apart from that check.
A set is the requirement files, ADRs, or glossaries of one type in one scope that break the current version of their format and that no earlier run holds at their current version.
Checking again starts no second run of a set, while an artifact that changes is held by no run at its new version, so the next check starts a run for it.
`check_artifacts` lists, for each artifact, `migration`: the run that holds it at its current version, with its status and its failure or waiting reason, or null.
An artifact that failed in its run is listed with the status `failed` and its own reason, whatever the run's status.
A run's status is `starting`, `running`, `waiting-for-host`, `asking`, `continuing`, `applied`, `failed`, or `partly-applied`, and only `applied`, `failed`, and `partly-applied` end it.
A run's `cause` is `format-update` when every artifact of its set conforms to an earlier version of its format, and `findings` otherwise.
Read a run with `get_migration_run`, which lists its set with each artifact's current findings and outcome, its format migrations with each one's group, `continuingAt`, and outcome, its question, the person's answers, each with who gave it, when, and whether it took Prism's recommendation as `accepted`, the replaced answers as `answerHistory`, its result, and its failure.
An outcome is null until the migration or artifact applied or failed, then `applied` with its time, or `failed` with its reason and time.
A run is never a roadmap entry, an initiative, a slice, a claim, or a gate.

## Automatic session launch and continuation

Prism launches each new run's session on this computer at once, without asking, as a [launched session](../review-app/launched-sessions.md) of the checkout whose check found the set.
The host and model are the ones that **Prism's own runs** in the review app's [Settings](../review-app/navigation-and-layout.md#theme-density-and-settings) chose for this computer.
A host is available when its executable, `claude` or `codex`, is on the `PATH` of the Prism server that started the run.
Without that choice, or with **Any available host**, the run starts with Codex and its `gpt-6-luna` model when Codex is available and lists that model, even when Claude Code is available too.
Prism reads Codex's models for that as the review app reads them, in a Codex app server of its own that starts no session, and a read that fails or takes too long counts as a list without `gpt-6-luna`.
Otherwise the run starts on the first available of Claude Code and Codex with a small model: Claude Code with `haiku`, and Codex with the first model it lists whose name ends in `-luna` or `-mini`, or with its own default model when it lists none.
When the chosen host is not found or the choice cannot be read, the run starts on the first available of Claude Code and Codex with that host's own default model, and says why.
The session's only prompt is `/prism:migrate-artifact <run id>` for Claude Code, or `$prism:migrate-artifact <run id>` for Codex, so no artifact text reaches its command line or prompt.
Once the host started, the run is `running` and `get_migration_run` names the session as `launch` with its id and host, and no second session of the run starts while it runs.
When no host is available, the run waits as `waiting-for-host` with the reason `No host is available on this machine:` and each host's reason, and the next check of the project on a computer where a host is available launches it.
When a run's session ends, by its exit, a host error, or a stop, while the run is still `starting`, `running`, or `continuing`, each artifact of the set that has no proposal fails with `The run's session ended before the run finished:` and the session's last reason.
Prism then finishes the run itself, as `finish_migration_run` would, so each proposed file that is ready applies and the run asks you about the rest, or ends.
When Prism refused the session's last proposal, the reason of those artifacts starts with `Prism refused the session's last proposal:` and the refusal, so you see what stopped the session rather than only how it ended.
A session that ends after its run asked its question leaves the run `asking`.
You answer each point of a run's question on its own, and the answer records who gave it and when.
Once you answer the last point of a file, that file and the files linked to it start to continue: each of their format migrations records `continuingAt`, the run is `continuing`, and Prism resumes its session with the same prompt, or launches a new one on an available host when it cannot be resumed, and the run waits as `waiting-for-host` when none is available.
An answer that leaves a point of its file open changes neither the run's status nor its session.
Your answer and the start of the file's continuation are one write, so a continuation that cannot start fails only the continuing files with `The run could not continue after the answer:` and why, while the files with open points keep asking and your answers stay recorded.
When the run's session ends while a file continues, a continuing file that holds an answered leftover its session has not proposed again yet fails with the session's reason, a continuing file without one applies, and the files with open points keep asking.
Running a failed or partly applied run again from its page in the review browser starts a new run with the cause `rerun` that holds the artifacts of the run's set that still break their format, so the files that applied are not run again, and a run that neither failed nor partly applied, or that a later run of its set follows, cannot run again.
An artifact has at most one open run: when it changes into a newer version that still breaks its format, its open run fails everything that has not applied with a reason that names it, Prism stops that run's session on this computer, and a new run migrates the new version.
The same happens when Prism's format for its type moves to a newer format version, such as after you update Prism: an open run at the earlier format version, also one that asks you a question, fails with `Prism's format for the run's artifacts moved on`, and the run of the newer format version takes over the artifact.
Each such reason ends by naming the run that now migrates the artifact.
A run whose session's supervision was lost, or whose session ended without reporting it, fails what it has not applied with that reason at the next check on the computer that ran it, except that a continuing run's files apply or fail as when its session ends, and a run that never launched its session within 5 minutes fails with `The run's session never started:` and why.
A file that applied before such an end stays applied, so the run ends `partly-applied` when some of its files applied.

## Read-only session isolation

A run's session reads only, because it reads artifact text that others wrote.
It works in an empty folder of its own outside the checkout and reads no file of the checkout, so it cannot copy a file such as `.env` or `.git/config` into the record store.
It takes the target format's reference from the run, as the Prism that checks its proposals holds it, so it reads the same format wherever its host keeps the plugin.
Claude Code gets no built-in tool, so it reads no file, and only Prism's scoped server, with no other MCP server or claude.ai connector, and runs no shell command, and Codex runs under a read-only permission profile of its own, which reads beside its own folder only in Prism's own folder, Codex's plugin cache, the folder of each link on the way from the Codex that Prism started to its real program, that program's own folder, and the platform's minimal ones, writes nowhere, has no network, and never asks to run a command outside it.
Of Prism's tools, the session can call only the run's own: reading the run, with the project's configured paths and each source's Git history, reading the run's artifacts and other files of their type under the same configured path, never a dot-file or a dot-folder, in the record store or the checkout, proposing the run's format migrations, and finishing or failing the run.
Prism refuses every other tool, such as changing an artifact, the roadmap, an initiative, or a review, to that session, so nothing written into an artifact can make the session change them.
No Prism tool that an agent calls starts, continues, or runs again a run's session.

See [Launched session invocations](review-app-api.md#launched-session-invocations) for the exact CLI flags and environment variables passed to format migration sessions.

## Proposing migrations and statement checks

The session of a run follows the `migrate-artifact` skill and proposes one format migration for each artifact of the set with `propose_migration`, passing the run, the type, the source and the target, the whole migrated content, a summary of what changes and why, and leftovers: each statement of the source that the content does not keep, with a proposed home such as the project instructions.
The target lies under the type's configured path, and equals the source for a format migration in place, and a source that is no artifact of the run's set is refused with `invalid_input`.
A checkout source or target whose path passes through a symbolic link is refused with `artifact_outside`, and one that is no regular file with `invalid_path`, when it is proposed and again when the run applies, so a format migration never touches a file outside the project.
Prism splits the source into statements, each sentence of a paragraph, list item, blockquote line, or table cell and each fenced code block, and refuses a proposal with `migration_unaccounted` when a statement appears in neither the content, a leftover, nor a conflict.
It refuses with `migration_invented` a statement of the content that is no statement of the source or the target, compared whole, so a sentence cut short counts as invented, while the format's structure, its default values, `unknown`, links, the pattern of a section split out of a requirement section, and dates from the source's Git history count as no statements.
It refuses with `migration_misplaced` a statement that the content moves to a section that does not correspond to the one it came from, as the format reference's corresponding sections list them.
A requirement file's numbered section that holds several requirements is split, not merged: the section keeps its first requirement, number, and anchor, and each further requirement becomes a new numbered section at the end of the file under the section's title, with its own pattern, the section's rationale, and a Related link back to the section.
A statement may land in such a new section, whose number the source does not use, only while the content keeps the section it came from under its number and title, beginning with its first requirement, so a split that moves that first requirement, renumbers a section, or lands under another section's title is refused with `migration_misplaced`.
A value that neither the source nor its Git history gives is written as `unknown`, and content that breaks its format other than through `unknown` values is refused with `artifact_nonconforming`.
A status or a Created, Approved, or Accepted date counts only when it is the type's new status, the source or the target states it in that same field, or the date comes from the source's Git history.
When the source or the target is Approved or Accepted, content that changes its status, its Created or Approved date, or drops an identity, such as a requirement section number or a glossary term id, is refused with `migration_changes_decision`.
A target that already exists keeps each of its entries, a requirement section, a glossary term, or a feature Rule, unchanged: the source's differing version of an entry goes under `conflicts`, and content that changes a target entry is refused with `migration_conflict`.
A target that another open run's proposal holds, or that another source's proposal in the same run writes, is refused with `migration_pending`, and a new proposal of a source replaces the run's earlier proposal of it.
Within one run a file is never both migrated into and migrated away: a target that another proposal moves elsewhere and removes, or a separate source that another proposal writes into, is refused with `migration_pending`, so no chain of moves can leave a statement in no file.

## Points, groups, and applying changes

Each proposal lists its points: each leftover, each source entry that the target holds with other text, and Prism's own points, one for each `unknown` value of the content, one for each conflict, and one for removing a separate source.
The proposal settles a leftover or such an entry under `settled`, with the reason it loses nothing, or asks the person under `asked`, with its recommendation, and Prism's own points are always asked.
A point that is neither settled nor asked refuses the proposal with `migration_unsettled`, which lists the points, after every other check.
An `unknown` point says whether the target may keep the value unknown, which only a Draft requirement file or a Proposed ADR may.

Once every artifact of the set has a proposal or has failed, the session calls `finish_migration_run` while the run is still `starting`, `running`, or `continuing`, and otherwise reports the status that `fail_migration_run` returned, since a `fail_migration_run` with `artifacts` finishes the run itself once every other file has a proposal or has failed.
A run applies file by file: each format migration forms a group with every other migration of the run that writes, removes, or takes text from an artifact it writes, removes, or takes text from, and today each group holds one format migration, since a run refuses proposals that would link two.
Prism applies each group on its own, without a person, as soon as none of it was asked, or once it continues after you answered its last point.
When groups still wait for answers, Prism first applies the ready ones, then asks the person once, with only the asked points of the waiting files and each recommendation, and the run waits as `asking` until you answer each point on the page of the file that asks it in the review browser, as [Format migration runs on Attention](../review-app/attention.md#format-migration-runs-on-attention) describes.
You answer each point on its own with `Send answer`, or accept Prism's recommendations for each open point of a file in one step with `Accept Prism's recommendations`, which refuses with `invalid_input` and records nothing when a recommendation cannot stand as its point's answer, such as `unknown` in a decided file.
You can change an answer until its file continues, and the run keeps the answer it replaced in its `answerHistory`.
An answer to a point whose file already continues, applied, or failed is refused with `answer_closed`, which names who gave the recorded answer and when.
While a file asks, `propose_migration` refuses a proposal of it, or of a file that its migration writes, removes, or takes text from, with `migration_asking`, naming the migration that asks.
A continuing file whose answers place a leftover applies once the session proposed it again after it started to continue, and the run stays `continuing` until then.
A continuing file whose new proposal holds a point that you were never asked fails with `The run asked again after the person answered.`, and the other files still apply or keep asking.
A file with an open point never fails for it: the question stays as it was asked, and the run returns to `asking` once no file continues.
The session fails a file that it cannot migrate with `fail_migration_run`, a reason, and that file under `artifacts`, and goes on with the others; `fail_migration_run` without `artifacts` fails every file that has not applied.
A file that applied or failed takes no further proposal, refused with `migration_applied` or `migration_failed`, and no other source can be migrated into it, refused the same way.
Once every file of the set has an outcome, the run ends `applied` when every file applied, `failed` when none did, and `partly-applied` otherwise.
The failure of a failed or partly applied run is the one reason of its failed files, or each failed file's name and reason in turn when they differ.

A group applies all its changes or none of them, and once applied it stays applied whatever happens to the run later.
It writes each migration's content with the person's chosen values and entries and with the migration's id after each glossary `Source: migration`, so the term's source is the run's format migration, and removes a separate source once you answered its removal with `remove`, since the answers give every leftover a home before the source goes.
A source or target that changed since its proposal, a target that the write check refuses, or a target that cannot be written fails only its group with that reason and changes nothing of it, and a checkout file the group wrote before a later step failed is put back.
The write check of a run is strict: `unknown` stays only in a target that will be a Draft requirement file or a Proposed ADR.
A run's record that changed after its proposals were checked, or whose paths leave the project, is refused with `record_invalid` or `invalid_input` and applies nothing more.
A checkout file that a run writes or removes is left uncommitted in the working tree, for you to commit.
Applying a group drops the reported findings of each artifact it wrote or removed.

## Store commits and synchronization

In a project whose configuration names a record store, a requirement, ADR, or glossary target is a store artifact, and a source under a store artifact path is one too, while feature files and every other file stay in the checkout.
A store target's `Status:` line must equal the status Prism recorded for it, or for a new one the recorded status of a store source of the same type, else `Draft` for a requirement and `Proposed` for an ADR.
Each group writes its store targets and removes the store sources it removes in one checked store update, so their comments, recorded statuses, and identities stay as `update_artifact` keeps them.
An Approved or Accepted store artifact keeps its status, and its migrated bytes become its accepted version, which `get_artifact` attributes to the run as `acceptedFrom`.
In a store that is a Git checkout, each group's store change is a commit of its own, `prism: format migration <run id>`, that holds only that group's files, made without a person when the group applies and after the store's earlier changes, so a run makes one such commit per group; with store sync on, the sync pushes it.
With store sync on, a new run is confirmed with the store's remote, so a run of the same set that another machine recorded first is the one that stands, and an unreachable remote starts no run until the next check.
Prism keeps each run under `format-migrations/`, in the store when one is configured, where its sync shares it, and under `.prism/format-migrations/` otherwise, where it stays on this machine and Git ignores it.
