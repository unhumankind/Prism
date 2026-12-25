---
title: Slice reviews and verification internals
description: "MCP operations for slice reviews, legacy review compatibility, component boundary Git refs, and verification sandbox records."
---

# Slice reviews and verification internals

## Slice reviews through MCP

A slice whose accepted design requires review completes on an independent review of its [verification run](../workflow/verification-and-review.md).
The review record keeps the review's waves, lanes, findings, and conflicts, and agents read and change it only through typed MCP operations.

1. Accept the slice's design and implement it.
2. Run `verify_slice` until it passes.
3. Start an `implementation-review` wave with `update_review` and `start_wave`, which reviews the tree that the latest passing run tested.
4. Reviewers record findings and lane results, and the delivery worker records fixes, through review operations.
5. Accept current lane results and the review wave, then set the slice `done`.

Lane coverage holds project-relative path prefixes.
Every review tool takes the slice's `initiative` and `slice` identifiers instead of a file path.
A refused write lists its problems in the error message.

`get_conservation_evidence` pages immutable evidence such as repository snapshots and search receipts.
`get_review` pages the review ledger and reports whether its generated `review.md` needs regeneration.
Pass `wave` to `get_review` to keep only the findings that wave raised, that wave, or its conflicts.
`check_review_gate` explains prerequisites; the write operations enforce the same checks.
In a correction wave it also lists, for each lane, the files whose bytes changed since the previous wave of the same mode, which the reviewer re-reads in full instead of the whole slice.
For completion of a slice whose accepted design requires review, `check_review_gate` reports `review_stale` exactly when `set_status done` would refuse on it: the accepted wave reviewed another tree than the latest verification run tested, and `paths` names what changed between them.
`start_wave` takes `lanesFrom`, the id of an earlier wave whose lanes it copies with their reviewers and coverage, so a lane meant to carry forward keeps them exactly.
A refused `carry_lane` names the first condition that failed in `problems`: `carry_source_missing`, `carry_source_not_clean`, `carry_findings_changed`, `carry_inputs_changed` with the `input` and, for a changed tree, its `paths`, `carry_lane_changed` with the `field` and the coverage `added` and `removed`, or `carry_reviewer_exchanged`.
A change refused because the actor is not the review's coordinator or delivery worker names the id the review records.
`release` and `checkpoint_pause` remove active coordination without claiming completion.

## Reviews from earlier versions

Earlier versions of Prism planned changes in a change map and reviewed it in design-audit and comparison waves.
Prism no longer writes, derives, or compares change maps, and the review browser no longer lists them.
A review record from that time stays readable, with its waves, findings, and assessments.
A design-audit wave accepted then still lets its slice enter implementation, and an accepted comparison wave stays accepted.
A change map wave that was never accepted cannot be accepted now, so start an `implementation-review` wave of the slice's verified result instead.
Legacy Markdown findings remain readable, and explicit migration preserves their content but never imports historical `CLEAN` as current acceptance.

## Component boundary Git refs

When a slice that records a component starts, Prism keeps its start content under the local Git ref `refs/prism/<initiative>/<slice>/<checkout>/start`, and the content of the slice's latest passing run under `refs/prism/<initiative>/<slice>/<checkout>/passed`, so `git gc` in any worktree of the repository keeps them.
`<checkout>` is the first 16 hexadecimal digits of the SHA-256 of the project root's real path, so linked worktrees and projects that share one Git repository each keep their own refs, and Prism sets and deletes only the refs of its own checkout.

The start and passed refs are snapshots of the project, not of its commits.
They hold every file that Git does not ignore, uncommitted changes and untracked files included, apart from Prism's records, plans, and roadmap.
They stay until the slice is set back to `not-started`, so a done slice keeps them, and removing an initiative's records with `remove_records` leaves them in place.
A checkout that is moved or removed leaves its refs behind, because Prism deletes only the refs named by a checkout's current path.
Prism never pushes these refs, and a plain clone or fetch does not carry them.
A mirror push such as `git push --mirror`, a push of every ref such as a `refs/*` refspec, a mirror clone such as `git clone --mirror`, and a bundle of every ref such as `git bundle create <file> --all` do carry them, with any uncommitted file they hold.

To list every slice's refs in the repository, and the segment that names the current checkout, run these in the project root:

```bash
git for-each-ref refs/prism/
printf %s "$(pwd -P)" | shasum -a 256 | cut -c 1-16
```

To delete one ref of a slice, or every ref of an initiative in every checkout of the repository, run:

```bash
git update-ref -d refs/prism/<initiative>/<slice>/<checkout>/start
git for-each-ref --format='delete %(refname)' refs/prism/<initiative>/ | git update-ref --stdin
```

`git gc` then removes the snapshots once nothing else holds them.
A started slice whose start content Git has removed fails its next run with `start_content_missing`.
A done slice's refs are still needed while another slice of its initiative is started and not done, because Prism leaves the done slice's verified changes out of that slice's boundary check only while Git can read the done slice's start content and its latest passing run.
Deleting a done slice's start or passed ref before then can therefore make that other slice fail with reason `component_boundary` for the done slice's changes.
That other slice can be in another checkout, because checkouts that share a `Store` share records, while only the refs of the checkout that ran the done slice keep its content.
Delete an initiative's refs only after the initiative is shipped, or after it is superseded and `remove_records` has removed its records in every checkout that shares this Git repository, because until then any slice of it may still run and read them, a deferred slice included.
Delete a single slice's refs only when you will set that slice back to `not-started`.
A removed checkout's refs are harmless to keep, so leave them until you can delete their initiative's refs.

## Verification sandbox records

Prism keeps its own copy of each `sandbox-exit` question in this machine's `sandbox-asks.json` in its review app folder when it asks, and when you answer in this machine's review app, it keeps there the question and option as the page showed them.
Your allow counts only when the page showed that question exactly, with Prism's own option labels: when an agent reworded the question or swapped its options, Prism closes the gate with a reason saying that the question shown did not match the one Prism asked, asks a new one, and runs nothing.
Where the coordination state lives in the project, without a record store outside it, a sandboxed agent could write an answer there, so your allow counts only when this machine's review page kept what it showed as you answered: an allow that only the coordination state holds closes the gate with the reason `No answer in this machine's review app allowed this command, so Prism closed this gate and asks again.`, and Prism asks a new question and runs nothing.
The machine keeps an allow it counted, and an ask still waiting for you, also while the folder is away for a while, such as on a branch switch or an unmounted drive.

An approval that an earlier release of Prism kept in `verification-approvals.json` in its local plugin data still counts, and Prism never changes that file.
Where an earlier release recorded your answer to a question still open in `verification-approvals.json` under `gate-answers/` in Prism's [application folder](../shared-records/setup-and-sync.md#application-folder), Prism compares the question and option that record shows with the question that release asked, as above, and never writes or removes such a record.
A question still open in `verification-approvals.json` that an earlier release asked before Prism kept its own copy of its questions never allows a command, because Prism cannot check what your page showed: at the next verification, Prism closes it, unanswered or allowed, with the reason `Prism asked this question before it kept its own copy of the questions it asks, so it cannot check what the review page showed; Prism closed this gate and asks again.`, asks a new question, and runs nothing, while a decline you gave it still declines.
An approval you gave before components existed still allows that command in the project root.
