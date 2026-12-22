---
title: Shipping and history
description: "Ship finished initiatives, confirm correctness reviews, accept linked ADRs, and preserve shipped history."
---

# Shipping and history

## Prerequisites and open work

When every slice of an initiative is done, the orchestrator ships it with the `ship` operation of `update_roadmap`, which records the decision on the roadmap.
`update_roadmap` refuses to `ship` an initiative that already has a decision with `validation_failed`, and then refuses with `open_work` while any of its work is still open.
Open work is a pending question in the initiative's coordination state, answered or not, a slice with a live claim, or a pending design proposal.
An answered question counts because no agent can resolve it once the initiative is history.
The correctness review that a ship names in `afterGate` is the one exception, with or without a record store, and the ship closes it.
For `readyToShip`, a project with a record store takes the newest pending correctness review as the one the ship will name, so an older pending one is open work.
The refusal lists `gates` as `{ id, slice, question, answered }`, `claims` as `{ slice, label, activity, expiresAt }`, and `proposals` as scope names, and its message names each one.
This check runs before the leaf and [dependents](components-and-dependents.md#dependents-runs) checks, so `gate_blocked` and `dependents_blocked` come after it.
`get_roadmap` reports such an initiative with `readyToShip` `false` and an `open_work` diagnostic with the same `gates`, `claims`, and `proposals`.

## Correctness review and accepting ADRs

In a project with a record store, a ship also needs your confirmation: the orchestrator asks you a correctness review of the finished initiative, and only Approve in the review browser confirms it, while an answer in the conversation does not.
The review confirms the initiative as you saw it, so the orchestrator asks it after the latest passing verification run of every slice and once the initiative's `slice.md` files and the ADRs they link no longer change.
When a slice passed verification again, a `slice.md` or such an ADR changed, or the repositories that a slice's links resolve in changed after the question was asked, `ship` refuses with `ship_unconfirmed`, naming what changed, and the orchestrator asks you again.
Asking you a new correctness review closes each earlier one you already answered, and the review browser shows it as closed with a reason that names the new one, so it no longer waits in Attention or stops the ship.
An earlier correctness review you have not answered stays open until the orchestrator withdraws it.

A ship then sets to `Accepted` each ADR whose recorded status is `Proposed` and that a Markdown link in a `slice.md` of the initiative names, and records with it the review you approved and the slice, repository, and commit of each slice's latest passing verification run.
A link counts only as Markdown reads it, so a path in a code span, a code block, an HTML comment, or after an escaped bracket names nothing.
A link in a slice's `slice.md` names an ADR of the workspace scope or of that slice's own repository and its components, whichever repository's checkout ships.
When two or more of those scopes hold an ADR at the linked path, the one in the scope of that `slice.md` counts, and when none of them is that scope, `ship` refuses with `adr_ambiguous`, naming the path and the scopes, and changes nothing.
While a linked Proposed ADR waits for your answer to an approval, `ship` refuses with `adr_pending`, naming each such ADR and its question, and changes nothing, so a ship never closes a question you have not answered.
A Proposed ADR that cites one of the initiative's requirement files in a Markdown link, and that no `slice.md` of the initiative links, would stay Proposed after the ship without you seeing it at the review.
So `ship` refuses with `adr_unlinked`, naming each such ADR and the requirement files it cites, and `get_roadmap` reports `readyToShip` `false` with an `adr_unlinked` diagnostic, until an agent links the ADR from the `slice.md` that relies on it and asks you a new correctness review.
An ADR that a `slice.md` of another plan links belongs to that initiative and does not stop this ship.
A `slice.md` that Prism cannot read for its links, because it holds more than 1 MiB or nests its Markdown deeper than Prism reads, refuses the ship with `artifact_too_large` until an agent shortens it.
The result lists the accepted ADRs under `acceptedAdrs` with their path, scope, and the verified commits, an ADR with another recorded status stays as it is, and `get_artifact` returns an accepted ADR's acceptance.
So a ready-to-ship initiative of a project with a record store still waits for your correctness review, and its ship can still be refused for the reasons above.
In a project without a record store, `ship` needs no review, and the orchestrator accepts the Proposed ADRs of each slice as it lands.

## Recording verified and shipped commits

When you `ship` an initiative, Prism first fetches `origin` in the shipping checkout, and goes on with what it has when the fetch fails.
The decision then records `slices` with `{ repository, verified, shipped }` for each done leaf slice that has a passing run: `verified` is the head commit of the slice's latest passing run, and `shipped` is the oldest of the 1000 newest commits on the first-parent history of the default branch, leaving out those the verified commit was built on, whose tree holds every file the run listed and none of its removed paths.
A file counts as held at the blob the run listed or at a later version that a commit descending from the verified commit gives it, so a squash merge of a branch whose later slices or fixes changed the file still records the squash commit.
Those later versions come from the refs of the shipping checkout, such as the slice's branch, so ship from a checkout that still has that branch, locally or on origin.
The default branch is `origin/HEAD`, else `origin/main`, else `origin/master`, so a squash merge or a force push that keeps the verified files still leads to them.
`shipped` is null when the run was in another repository, when the run listed no files, or when no commit qualifies, as when you ship before the slice's branch merges, and the `ship` result lists those slices under `noShipCommit`.
`get_roadmap` lists `initiatives` with each one's `id` and `decision`, so a shipped initiative's `slices` read without the whole record.
`get_roadmap` with `initiative` returns only that entry, its decision, and its derived state, without the other entries or the record's history, and refuses an id the roadmap does not hold with `unknown_initiative`.
`update_roadmap` answers with the new revision, `touched` with the ids its operations named, and only those entries, beside its ship results, so read the whole roadmap with `get_roadmap`.
`update_coordination_state` answers with the new revision, the opened gates, and the state without the person's history and setting marks and without each pending gate's context and artifacts, which `get_coordination_state` returns.

## Shipped history

A shipped initiative's state is history: its contracts, slice documents, frozen tests, and reviews record finished work, and current intent lives only in Approved requirements, Accepted ADRs, the glossary, and feature files.
Ship writes this history mark into every slice document of the initiative, under its first-line title, or at the top of a document without one:

```markdown
> Shipped history: initiative `reports` shipped on 2026-11-03, so this document records finished work.
> Current intent lives in Approved requirements, Accepted ADRs, the glossary, and feature files.
```

A document that already holds a mark is not marked again.
Ship also records each document's path and the SHA-256 of its content without the mark in the roadmap decision, as `documents`, with `documentsRecordedAt` and `documentsFrom` `ship`.
The `ship` result lists the marked paths under `historyMarks`, and a document it cannot read or write under `historyMarkProblems` as `{ path, reason }`, and ship still succeeds.
In a project without a record store, commit the marked documents.
In a project with one, the marked documents live in the record store, which shares them with every checkout, so there is nothing to commit.

An initiative that shipped before Prism recorded documents is handled at its first read: the first `get_initiative`, `get_coordination_state`, `get_review`, or `get_roadmap` that reaches it records its slice documents with `documentsFrom` `first-read` and marks each one.
That read lists the marked paths under `marked`, or under `markedHistory` for `get_roadmap`, and adds a text line that asks you to commit them in a commit of their own, apart from the task's changes, or, for documents in the record store, says that they are already shared and need no commit.
An initiative with no slice document in the checkout records nothing until a read finds one.

`get_initiative`, `get_coordination_state`, and `get_review` of a shipped initiative, also one without an initiative record, return `shippedHistory` with `initiative`, `shippedAt`, a `message` that says the state is history, `documents`, and `changedAfterShip`.
`get_coordination_state` also shows the message as a line of its text.
`documents` lists the recorded slice documents in path order.
`changedAfterShip` lists `{ path, change }` for each recorded document whose content differs, ignoring the mark, as `changed`, for each one that no longer exists as `removed`, and for a slice document in a folder that had none recorded as `added`.
A copy of a document without the mark, as on a branch from before the ship commit, is not a change.

## Immutable shipped state

A shipped initiative's roadmap entry keeps its title, intent, requirements, and required initiatives.
`update_initiative` and `set_requires` naming it refuse with `initiative_shipped`, with its `initiative` and its ship time in `shippedAt`, and change nothing.
`place` still refuses because a shipped initiative keeps its place in history, and another initiative may still require it.
A request that would change an initiative's state while the roadmap record exists but cannot be read or parsed is refused with `invalid_roadmap`, because Prism cannot tell whether the initiative shipped.

A shipped initiative's records stay, and every request to change its state is refused with `initiative_shipped` before every check except argument validation and the check of what the request cites, naming the initiative and its ship time in `shippedAt`.
The refusal covers every `update_initiative` operation, `remove_records` included, as well as `update_coordination_state`, `checkpoint_pause`, `update_review`, `verify_slice` with `contractDefects` or `dependents` too, and `update_design_view`, and it changes no record and no project file.
Start new work on a shipped initiative as a new initiative that references it.
`remove_records` still removes the records of a superseded initiative.
