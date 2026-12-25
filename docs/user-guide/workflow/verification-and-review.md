---
title: Verification and review
description: "Discover slice test commands, authorize sandbox exits, isolate component changes, and decide review loops."
---

# Verification and review

## Verification overview

A slice whose design is accepted lists its frozen acceptance tests and says whether its implementation needs independent review.
Before such a slice can be marked done, Prism runs the slice's test command and records the run on the slice.
The implementer asks for that run itself and fixes failures in its own session; when it finds the contract wrong, it reports the clauses instead, and the slice waits for a revised design.

## Discovered test commands

You never write a test command.
Before design proposes a plan, it reads each planned slice's component with `get_test_commands`, and for a component that has no command yet, whose command you rejected, whose needs were missing, or whose manifest files changed since its command was chosen, it runs `prism:discover-tests`.
That agent reads the component's package manifests, build files, task runners, test runner configurations, and CI workflows, chooses the one command that runs all of the component's tests from its folder, checks on this machine each service, container, secret, or tool those tests need, and records the command with `record_test_command`, together with the files it read it from and its reason.
The agent that implements a slice never chooses its command: Prism refuses `record_test_command` from an agent that verified that slice with `test_command_implementer`, and refuses a new command for a slice in progress with `test_command_fixed` unless its verification asked for one.

Each component keeps its commands in a test command record, which every checkout that shares the record store reuses:

- Under `conservative` autonomy a new command waits for you: the review app asks you to confirm it or reject it, showing the command, its component and folder, the files it came from, and the agent's reason.
  A rejection with a note sends the note to a new discovery, and a newer discovery replaces a command you have not answered yet.
- Under `broad` or `full` autonomy the command is used at once, and Prism records the decision with the agent's reason as a closed decision on the slice, so you can still read it on Attention.
- When the tests need something the machine lacks, such as a database, a container runtime, or a secret, Prism names each missing need and asks you to provide it, and the agent never records a smaller command that leaves those tests out.
- A component without tests is recorded as having none, and its slices never pass verification until a command is recorded, which happens once a slice adds a test runner and so changes the component's manifest files.

Once you confirm a command, or autonomy decides it, later slices of the same component reuse it without a new discovery until one of the component's manifest files appears, disappears, or changes.
A component's manifest files are the files its command came from and the package manifests, build files, and test runner configurations at the top level of its folder.
A slice records its component's command when its design is accepted, or when it starts if a newer command was confirmed since, and a slice whose command still waits for your answer does not start, which `set_status` refuses with `test_command_unsettled`.
Verification runs the command the slice recorded, in its folder, so a later change of the record or of a `Test command` line does not change what the slice proves.
When the slice has no usable command, its command was rejected or misses a need, or the slice itself changed one of the manifest files, verification runs nothing and returns `test_command_needed` with the changed manifests, and the orchestrator has an agent other than the implementer discover the command again before the implementer verifies anew.
A slice whose component has no tests is refused with `test_command_none`.
Each result names how its command was chosen in `testCommand`, as `person`, `autonomy`, or `configuration`, and the slice it was first recorded for when it reuses another slice's command.

A project set up by an earlier Prism may still state a `Test command` under `## Stack` or under a component in `## Components`.
Such a line stays the configured command of its component until a discovered command is recorded for it, and `none yet` there means the component has no tests.
A slice accepted before slices recorded their command runs that configured command: its component's own `Test command` in the component's folder, or the `Test command` under `## Stack` in the project root.

## Where the command runs and sandbox exits

Each result names the command, the folder it runs in, as a project-relative path that is empty for the project root, and the slice's component.
The folder is where the command really runs once symbolic links are followed, so a component folder that is a link to `lib/billing` runs, and is named, in `lib/billing`.

Prism runs no sandbox of its own: the command always runs directly under the Prism server, with your rights.
Where the agent's harness runs its commands without a sandbox, the command runs without a question, and where the Prism server itself already runs inside the harness's sandbox, the command runs there as it is.
Where the harness runs its agent's commands in a sandbox, or Prism cannot tell whether it does, the first run of a command in a folder on this machine asks you to allow that exact command in that folder, because it would run with your full rights outside that sandbox, and a changed command, or the same command in another folder, asks again.
Prism reads the harness's sandbox from `PRISM_HARNESS_SANDBOX` in the server's environment (`none`, `sandboxed`, or `inherited`), from the sandbox policy that Codex reports, or from Claude Code's `sandbox.enabled` setting, and each result carries it as `sandbox`.
Where your sessions share Prism's personal server, which runs apart from the agent's harness, Prism reads these from the session's own environment, and a test command never runs inside the harness's sandbox, so `inherited`, or a sign that the harness started the session's Prism server in its sandbox, counts as `sandboxed` and asks.

This ask is a `sandbox-exit` gate on Attention, and you answer it in a review app, on the machine that asked or on any other machine that shares the records.
Where the session cannot reach a review app, as Prism reads it for [answering in the conversation](autonomy-and-questions.md#answering-in-the-conversation), such as a Claude Code cloud session, the `approval_needed` result carries `chatApproval: true`, and the agent asks you in the conversation whether Prism may run that exact command in that folder.
The agent passes your answer word for word as `chatApproval` with the gate, and Prism records it as an answer the agent quoted, which rests on the agent's word alone, closes the gate with the choice `allow`, and runs the command.
Prism takes that quote only for an ask that this machine's verification made and still keeps, while its gate shows the question Prism asked: a quote for another machine's ask, or one left open by an earlier release, is refused, and a quote for a gate that an agent reworded counts for nothing, so Prism closes that gate, asks a new question, and runs nothing.
Where a review app is reachable, or Prism cannot tell, Prism refuses `chatApproval`, and the agent waits for your answer in a review app instead; an agent never quotes your answer into this ask through a gate operation.
The question names the command and the folder it runs in, project-relative, and never an absolute path of your machine.
Your allow, in a review app or in the conversation, counts only on the machine whose verification asked, which keeps its asks in `sandbox-asks.json` in its review app folder, readable only by you.
So the same records read on a teammate's machine ask again there, even though the gate and how it ended reach that machine through the record store.
See [Verification sandbox records](../reference/slice-reviews-mcp.md#verification-sandbox-records) for how Prism verifies page questions, preserves local approvals across branch switches, and handles approvals from earlier releases.

Each verification result and run record names the gate resolution that allowed its command in `allowedBy`, or `null` where no ask applied.
The command runs with your shell in its folder and the environment of the Prism server, except `NODE_USE_ENV_PROXY`, which Prism sets only for its own downloads, and the plugin directories that the agent host sets for Prism, such as `CLAUDE_PLUGIN_DATA`.
Prism refuses to run when a frozen acceptance test changed after the design was accepted.
Before it asks for approval, Prism refuses a slice whose recorded component the repository no longer declares with `component_unknown`, one whose component and `## Stack` give no test command with `test_command_missing`, one whose working folder does not exist with `component_folder_missing`, and one whose component folder leads outside the project through a symbolic link with `component_folder_outside`.

## Component boundaries during verification

When a slice that records a component starts, Prism records the project's content, with the slice's frozen tests in place, as its start content, together with that time and the `## Components` declaration in force.
A slice keeps its start content when it is restarted after being blocked and when it receives a new design.
Before each run, Prism compares the project with the start content, and every project file added, changed, or removed since then, committed or not, counts as a change, a moved file at both of its paths.
Two kinds of change made by other slices of the initiative do not count: another slice's frozen test that holds its frozen content, or is absent while that slice has not started, and a file that another slice's latest passing run changed after this slice started and that still holds the content that run tested.
So another slice's verified work done while this slice was blocked or waiting does not fail it, while this slice's own changes still count.
A change that lies under no shared path and outside the slice's component, by the declaration recorded with the start content, crosses the component boundary: the command does not run, and the run fails with reason `component_boundary`, listing up to 200 crossing paths in `crossing` and their number in `crossingCount`, so the slice cannot complete until those changes move back or the contract changes.
For the root component, a change crosses when it lies inside another component's folder.
A change to `## Components` therefore applies only to slices started after it.
A result's `boundary` is `checked` when the run made that comparison, and `unchecked` when Prism recorded no content at the slice's start, such as a slice started where Git could not hash the work tree, which runs without the check.
When Git can no longer read a slice's start content, for example in another checkout that shares the records but not the Git objects, the run fails with reason `start_content_missing` and the command does not run.
To continue, set the slice back to `not-started` and start it again: Prism drops the old start content and this checkout's refs of the slice, and records the current content, the slice's earlier changes included, as new start content.
A slice started while the `## Components` declaration was invalid or did not hold the slice's component records its start content without a declaration, and the start still succeeds.
Every run of such a slice fails with reason `start_content_missing` without running the command, because no later declaration may decide its boundary.
To continue, first make the `## Components` declaration valid and hold the slice's component, then set the slice back to `not-started` and start it again, which records the current content with that declaration.

Prism stores those snapshots under local Git refs in the checkout; see [Component boundary Git refs](../reference/slice-reviews-mcp.md#component-boundary-git-refs) for how to list, retain, and delete them safely.

## Verification runs and outputs

A passing run counts only while the project's source, tests, and configuration stay as they were when it ran, so a later edit needs a new run.
The slice page in the review browser shows the latest run with its command and exit code, and a failed run also names the failing tests that Prism found anywhere in the output.
Each run writes its whole output to a log in Prism's plugin data on the machine that ran it, and the run record keeps the last 4,000 characters of the output and names where that log is, with the home folder written as `~`.
Verification runs need a git work tree, and `PRISM_VERIFY_TIMEOUT_MINUTES` changes the 30-minute default timeout.

Each run record names the slice's files by their Git blob hashes and never holds their bytes.
Its `files` lists `{ path, blob }`, sorted by path, for every path whose content differs between the slice's start content and the content the run tested, plus each frozen test, with `blob` null for a removed path.
`filesFrom` is `start-content`, or `frozen-tests` for a slice without start content that Git can read, which lists its frozen tests only.
A run lists at most 2000 files and sets `filesTruncated` to `true` when more changed, and a run that stops at changed frozen tests lists none.
The run's `checkout` names the repository, `origin` remote, branch, head commit, whether the work tree was dirty, and `host`, this machine's host name up to its first `.`.

## Independent review and review loop decisions

When the design requires review, an independent reviewer also reviews the verified result, and a later change needs a new run and a new review.
A finding that a contract clause itself causes sends the slice back to design instead of into another fix.
After two review waves for one accepted design, Prism asks you the review loop decision before each further wave, and the agent waits for your answer instead of asking its own question.
The question shows the unresolved findings by severity, a table of the findings each wave raised and closed, and the files that findings named in more than one wave.
It offers these options:

- **Continue the review**: the implementer fixes the open findings, and one more review wave runs with fresh reviewers.
- **Return the slice to design**: the slice is blocked, and design revises its contract with every unresolved finding as a contract defect.
- **Accept with deferred low findings**: offered only while every unresolved finding is low severity; the review wave is accepted, and each low finding stays on record as deferred with a follow-up.

Prism recommends accepting with deferred low findings whenever it offers that option.
Otherwise it recommends returning the slice to design when the latest wave raised at least as many findings above low severity as the wave before it, and continuing the review when it raised fewer.
When you accept with deferred low findings, the agent files one follow-up per finding in the tracker that your project's configuration names, or adds it to the roadmap's open questions when no tracker is named.
A deferred finding has status `DEFERRED`, keeps the decision and its follow-up reference, counts as resolved, and no longer changes; `get_review` lists the deferred findings, and the slice page shows them apart from the unresolved ones.

See [Slice reviews and verification internals](../reference/slice-reviews-mcp.md#slice-reviews-through-mcp) for the MCP operations that record waves, lanes, findings, and carry-forward checks.
