---
title: Roadmap, initiatives, and slices
description: "Browse the roadmap, emerging work items, initiative boards, slice tabs, design views, verified files, review ledgers, and run totals."
---

# Roadmap, initiatives, and slices

## Roadmap views and emerging items

The roadmap shows initiatives as a board, a list, or a dependency graph, chosen under **View** in the toolbar above them.
Beside it, **Group by** groups the board and the list by **Band** or by **Status**, and "Show shipped and superseded" adds the archived initiatives.
The review app keeps the chosen view, the grouping, the archive toggle, and the collapsed lanes, so every later roadmap opens the way you left it; a lane link always shows the board grouped by band.
The board stacks one full-width lane per band in priority order, or per status in the order work moves through them, with an empty group on one line.
A card shows its priority rank within its band, or its band when grouped by status, its state, and one bar segment per slice in the slice's status color with the count of done slices.
At its end, a **needs** icon and an **unblocks** icon count the initiatives it depends on and those that depend on it; hovering or focusing one marks those initiatives on the board, dims the others, and names them in its tooltip, and pressing it keeps them marked.
The list shows the same groups with each initiative's dependencies as links under its title.
Click a lane's arrow to collapse it.
Next to the counts at the top, a link names how many open roadmap questions there are and opens Attention showing only them, where they are answered; the Roadmap page itself lists none.
A superseded initiative's page says below its title when it was superseded and by which initiative, linked, and the decision's reason.

Every roadmap entry is a work item, and an entry that is still being shaped, because it cites no Approved requirement file or a person has not yet confirmed it ready, shows the state **Emerging**.
Its card carries a chip that counts the readiness conditions it has yet to meet, and the chip's tooltip names each of them.
A killed, merged, or split item leaves every lane and every status group, so only History lists it.
An item's page shows its shaping above the facts fold: **Readiness** with each unmet condition, or that a person confirmed it ready, **Cited requirements and decisions** with each file's status and the other items that cite it, **Questions** with each round's questions, whether readiness needs them, and your answers, and its **Inputs**, **Findings** with their sources, and **Research gaps**.
A killed item's page says below its title when it was killed and your reason, and a merged or split item's page names, linked, the item it merged into or the items it split into.

## Initiative pages

An initiative page names its lane and its rank there above its title, such as `Initiative · Now · #1`, and under the title its state and intent.
Its run totals, **Launch**, and **Settings** sit at the end of its head.
A bar shows one segment per leaf slice in its status's color, done first and not started last, with a count such as `0 of 4 done · 2 in progress · 1 blocked`.
Below it a fold, open until you close it, shows the rationale, the initiatives it needs and unblocks by title, its requirements with one chip per file that lists their numbers, and its records.
An initiative page shows its slices as a board, a list, or a graph, and keeps the view you choose as a preference.
The board has one column per slice status, and the card of an active slice also shows its activity, workers, and review lanes.
A slice whose design waits for your answer at its design gate shows as in design review until the agent accepts the design, even though its record still says not started.
The list shows the slice tree, and the graph orders leaf slices by execution order.
A slice that records a [component](../workflow/components-and-dependents.md) carries a small label with its `<repository>/<component>` identity in the slice tree, on its board card, and on its slice page, and a slice without one, such as a split scope or a slice accepted before components existed, has no label.
Beside the view choice, a line lists the unstarted leaves that can be designed next, leaving out those in design review, and those that can start once their prerequisites finish.

## Slice pages

A slice page shows the slice's design views, its design from `slice.md`, the verification run, the review ledger, its [verified files](#verified-files-after-verification), and every file in the slice folder.
It is the page to read at a design gate.
Under its title a tag line names the slice's phase with its gate or status, such as `Design · design gate open`, beside its requirements, and ends with who holds the slice, the activity, and the time left, with the exact times on hover or focus.
The tabs are Design, Views, Verification, Review, and Files.
The Views tab counts the views, the Review tab the open findings, and the Files tab the slice folder's files.
The Verification tab shows the latest verification run, and each frozen test, each failing test, and the run's log open in the side panel.
Its Chosen by row says who chose the run's command: `confirmed by a person`, `decided under autonomy`, or `set in the project configuration`, followed by `, reused from <slice>` when the command was first recorded for another slice; a run from before Prism recorded test commands has no such row.
A frozen test shows the content the design froze: the work tree's file, the copy Prism keeps for a slice that has not started, or, with a note, the changed file when no frozen copy is left.
A failing test opens its frozen test at the line that names it when exactly one frozen test names it, and otherwise stays plain text, so it never opens a test that only shares its name.
Open the log opens the run's output at its end: the whole log, or its last 2 MB when it is larger, on the machine that ran the command, and elsewhere the last 4,000 characters that the run record keeps, with a note naming the machine and where the full log is.
**Details and settings** at the end of the page bar shows the slice's outcome, slug, parent, children, dependencies, and active work, and the initiative's settings.

## Design views and contract checks

The Views tab shows each view that the `## Views` section of the slice's `slice.md` declares, in the declared order, as one card named by the question the view answers.
The line above the question names the view's kind and file, such as `Sequence view · flow.puml`.
The line under it reads `This view explains §1 and §2 of the contract in <contract>; where the view and the contract differ, the contract decides.`
Each `§n` opens the Design tab at that clause and highlights it, or opens the contract's page at that clause when this page does not list it, and the contract opens the design that holds the contract.
A diagram or wireframe view is drawn, with the zoom, source, and Maximize controls of a diagram card, and an API view shows its JSON source, which scrolls after about sixteen lines and has a Copy button.
Open shows the view on its own page.
A scope whose design planned slices shows its own views first, then each planned slice that declares views under the slice's title, with Open slice beside it, and one line names the planned slices that declare no views.
A diagram sits on a sheet that follows the light or dark theme.

The design is `slice.md` itself, with Prism's checks placed in it.
Each contract clause shows how many frozen tests check it, and opening that count shows one plain-language example per test, each linked to its test file.
A clause that no test checks is flagged, and the count of such clauses sits at the top.
A slice of a split scope has no Contract of its own, so its page lists the scope's clauses that its Changes serve, with the same test counts.
A small model writes the examples from the contract and the tests alone, so read the linked test when an example decides your answer.
Prism checks that each example cites a real clause and a test name that occurs in its file, and marks the examples as stale when the contract or a test file changed after they were written.

## Planned changes and verified comparison

Each line of the design's Changes section becomes a card.
A colored badge after the file name says whether the file is added, changed, or removed.
For a changed or removed file, the card names each function or type involved with the lines it spans in the project's code index.
Hover one to see those lines, or click it to open the file with them marked.
Line numbers come from the latest published index, so they can drift if the file changed after that build, and they are missing until the first build finishes.
In a repository with [components](../workflow/components-and-dependents.md), they come from each component's latest index, so a file of a component that has no index yet has no line numbers.
Below the file, the card gives the reason for the change, then the contract clauses it serves and the tests cited for those clauses.
A change that names no clause supports the slice as a whole.
After a passing verification run, each card marks its file "as planned" when the run recorded the file as changed or removed since the slice started, or "planned but untouched" when it did not, and a removed file says so.
The run records whole files, so the card says that a file changed, not which functions changed.
A run that recorded too many files to list them all, or that ran before the current design was accepted, gives no comparison.
Files the result changed that the Changes section does not name are listed under "Changed without a plan", except the frozen tests.
An unplanned or untouched file is not an error, but it is the first place to look.

## Verified files after verification

The **Files** tab of a slice page lists, under **Verified files**, every file that the slice's latest passing verification run recorded: each file whose content differs from the slice's start content, and its frozen tests.
Each run records only a fingerprint of each file, its Git blob hash, and never its content.
Once Prism has cloned the repository, the page reads each file at the verified commit when a branch of the repository holds that commit.
After a squash merge or force push removes the verified commit, the page reads the files at the commit of the default branch that Prism recorded when the initiative shipped.
Each file is marked **same as verified** when its content at that commit is the content the run tested, and **changed after verification** when it differs, as for a file the run tested with an uncommitted change.
**On branches** names the branches that hold that commit, up to five besides the default branch.
When the default branch does not hold it, as for a feature branch not merged yet or a ship commit that a force push took off the default branch, the card says **not on the default branch yet**, unless the commit recorded at ship is on the default branch, as after a squash merge that kept the feature branch.
When neither commit is in the repository's code clone, or Prism is still cloning the repository or could never clone it, each file is **not available** and the card says why; a slice without a passing run has no verified files yet.

Work on a slice that exists only on the machine that holds it, unpushed or uncommitted, shows only as its presence under **Work in progress**, such as `in progress in feature-x on vm, not pushed`, named from the slice's latest verification run and its live claim, and never as its content.
The review app shows no content of a commit that no branch of a code clone holds.

## Review ledger and deferred findings

The Review tab holds the slice's review ledger, which the review record's own page shows too.
Its summary line names the current wave and whether it is open or accepted, counts the unresolved findings, those that block shipping until verified, the deferred ones, and open conflicts, and shows each reviewer with the result of their lane.
The wave's run totals end the line, and choosing them shows the full table.
Below, filters show the findings of one reviewer, of the severities you keep pressed, or raised in one wave.
The findings are grouped by status in the order work moves, `OPEN`, `IN PROGRESS`, `REOPENED`, `FIXED`, `VERIFIED`, and `DEFERRED`, each most severe first with its severity's bars, and a line names the statuses that have no findings.
Choosing a finding shows it beside the list, or under it in a narrow window, with where it was raised, its contract clause, its evidence, what closes it, the implementer's evidence, and its history; the ledger opens on the most severe unresolved finding.
A deferred finding is one you accepted with a follow-up at the review loop decision, and its row and details name its decision gate, its follow-up, and the wave that deferred it.
Folds below hold the waves, with their reviewers, what each compared, its findings, its run totals, and a button that filters the list to the findings it raised, then the assessments that a review from an earlier version recorded, any conflicts, the operation history, and the record's details.
On Attention, the review loop decision shows its summary with the findings of each wave as a table.

## Run totals and evidence

An evidence link, such as a search receipt or the snapshot of a review wave from an earlier version, opens the evidence drawer at the right of the page, which leaves the page usable and stays open while you open records from it; Esc or **Close** closes it.

Each review wave card, slice page, and initiative page shows run totals from the recorded runs: runs, wall time, elapsed and summed active time, token categories, and tool calls.
On an initiative page the head sums them up, such as `3 h 55 min active · ≈ 19.9M tokens`, and opens the whole table.
Every measure carries a visible coverage mark, such as `exact`, `approximate`, `partial`, or `unavailable`.
An unavailable measure shows `—`, never `0`, and a scope without recorded runs says "No run recorded yet."
A split parent's slice page shows its own totals and its totals with descendants.
Active time excludes idle gaps over the stated threshold, and new runs appear without reloading the page.

JSON records such as a review ledger have a Structured and a Raw view.
An initiative's record and its coordination state are Prism's own working state, so the app neither lists nor shows them, and a tab still open on one says so.

## Shipped history in the app

A shipped initiative records finished work, so its page and each of its slice pages show the label `Shipped history: <initiative> shipped on <date>; this page records finished work.` above their content.
Each slice document of a shipped initiative, its `slice.md`, shows the same label above the document.
When that document changed after the initiative shipped, ignoring the history mark that Prism writes into it, the label adds `This document changed after the initiative shipped.`
A link preview of such a document carries the same label.
An open question of a shipped initiative moves out of Needs you on Attention into a Shipped history group, marked `Cannot be answered` with the reason `The initiative shipped on <date>, so its state is history.`, and it does not count among the questions that wait on you or in the Attention badge.
For an initiative that shipped before Prism recorded its slice documents, the first page that reaches it records their content then and marks each one as history, so commit those marked files apart from other changes.
Take current intent from Approved requirements, Accepted ADRs, the glossary, and feature files, and treat a shipped initiative's pages only as a record of what was built.
