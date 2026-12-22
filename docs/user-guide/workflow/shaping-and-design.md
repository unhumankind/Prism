---
title: Shaping and design
description: "Shape emerging work items into Approved requirements and Draft ADRs, then design slice contracts and acceptance tests."
---

# Shaping and design

## Work items and shaping records

Every roadmap entry is a work item, and an agent reads one with `get_work_item` and changes it with `update_work_item`, by its roadmap identifier.
`prism:ideate` starts with a roadmap entry, which stays an emerging work item until it cites Approved requirements and you confirm it ready.
While an idea is shaped, its work item keeps a shaping record beside the entry: the inputs an agent was given, each a link with a one-line note, the findings it made, each with a link to its source, the research it could not do, and the ADRs the item cites.
Prism keeps only the link of an input, never a copy of what it names.
The requirement files an item cites stay on its roadmap entry, so the roadmap still names them, and one file or ADR can serve any number of items.
A shaping record is a shared record like the roadmap, so every checkout of a store reads the same one, and each change is checked against the revision the agent last read, so a change someone made in the meantime refuses the whole update with `revision_conflict`.
An entry stays emerging while it cites no Approved requirement file, or while it has a shaping record and is not marked ready, and `get_roadmap` shows such an entry without an initiative record as `emerging` rather than `envisioned`.
You add to an item by writing notes and replies in the review browser on a requirement file or ADR it cites: the agent's next read of each item that cites the file returns the notes, replies, and earlier comments that people wrote since the item's record last changed.
A note anywhere in the store that mentions a work item reaches that item too: every read of the item returns each open note that mentions it, with the file it is on, until someone marks the note addressed.

Ideation records the links you give it, each research finding with its source, and research it could not do, and it records each architecture choice as a Draft ADR with at least two options, your preferred solution being one of them with your reason.
Ideation runs in one agent session and starts no other agent to check its work.

## Question rounds

Before it writes any requirement, ideation asks you a round of up to five questions.
Each question appears on the review app's [Attention](../review-app/attention.md) page as its own question with the agent's recommended answer, what the answer settles, and whether the item can become ready without it.
You answer on Attention, on this or any machine that shares the records: pick the recommended answer, with a note if you want to add to it, or answer in your own words with a note alone, and Prism records your answer on the question in the item's shaping record.
Inside an orchestration, ideation returns an unanswered round to the orchestrator, which waits for your answers before it runs ideation again.
An agent can withdraw a question you have not answered, which removes it from Attention.
Until you have answered a round, and while any question stays open, an emerging item cannot cite a requirement file that is not Approved, so no requirement is drafted before you have answered.

## Readiness, merge, split, and kill

When shaping is done, the agent asks you in Attention whether the item is ready, listing each file it cites with its status.
Prism asks only while the item cites an Approved requirement file, cites no requirement file that is not Approved, cites no Draft ADR that breaks the ADR format, and has no open question that readiness needs; otherwise the agent's request is refused with `readiness_unmet`, naming each condition.
Answer Ready to mark the item ready, or Not ready with a note on what it still needs.
If a condition stopped holding before you answered, such as a cited requirement file losing its approval, your Ready answer leaves the item emerging.
Any later change to the item's shaping withdraws an open readiness question and clears the ready mark, so your confirmation always covers what you saw.
Design does not start on an emerging item: creating its initiative, or claiming it for design, is refused with `item_emerging`, naming what is missing.

When shaping finds that two emerging items are one, the agent asks you in Attention whether to merge them, naming both with what each holds and why.
Answer with the item whose identifier survives, or keep both apart.
The item you keep holds every input, question with your answer, finding, research gap, cited ADR, and requirement reference of both, and has to be confirmed ready again, while the other stays on the roadmap as merged into it, so anyone holding its identifier is led to the survivor.

When one item holds two needs, the agent asks whether to split it, listing each part with what it takes, and every entry of the shaping record, requirement reference, and cited ADR goes to at least one part.
Answer Split to add each part as a new roadmap entry right after the item in its band, with its share of the shaping record, and to record the item as split into them, or Keep whole to leave it as it is.
Prism asks only while each item is emerging and has no initiative, no other pending proposal, and no unanswered question; if that stopped holding before you answered, your answer changes nothing and the agent can propose again.
The same holds when a split's parts no longer take every requirement reference the item cites, or when writing your answer fails: Prism puts back what it had changed and closes the question with why, and reports an error if it cannot put everything back.

When shaping finds that an emerging item is no longer wanted, the agent asks you in Attention whether to kill it, with its reason and everything that uses each requirement file and ADR it cites: other work items, initiative slices and plans, feature files, requirement files, and ADRs.
Each cited file gets a question of its own: keep it, or withdraw a requirement file or decline an ADR.
Prism refuses to withdraw or decline a file while anything else still uses it, naming each use, except another file that the same kill withdraws or declines, so answer the files that others depend on first.
Answer each file's question before the kill question, and give a note with Kill, since it is kept as the reason.
Prism refuses the kill while a file you chose to withdraw or decline has gained a use since you answered.
Kill sets each withdrawn requirement file to Withdrawn and each declined ADR to Declined, keeps the other files as they are, closes the item's open questions, and takes the item out of every band, while Keep leaves everything as it is.
A killed, merged, or split entry leaves every band and appears under Killed context with its reason, Merged context, or Split context in the roadmap view, and the roadmap refuses to place or update it.
A checkout of an earlier Prism version that shares the store reports the roadmap as invalid once it holds a killed, merged, or split entry, naming that entry's decision, until that checkout updates Prism.

## Requirement approval checks

When an agent asks you to approve a requirement file or ADR, the question in Attention names each work item that cites the file, or says that no work item cites it.
An agent cannot ask you to approve a requirement file that an emerging item cites until you have answered a question round about that item: the request is refused with `shaping_unasked`, naming the item.
A requirement whose statement holds a code span or a file path may describe how the system is built rather than what you observe, so Prism warns about it when the file is written, edited, checked, or sent for approval, and the approval question names each such section, such as §1.
A warning refuses nothing, and the file still conforms to its format.

## Designing a slice

Design starts only on a ready item, and it decides each Draft ADR the item cites by choosing one of its options before it proposes a design.
A design that links a Draft ADR is refused with `adr_draft` until design decides that ADR by choosing one of its options.
Design explores documents and focused code paths, then proposes `FIT`, one contract with a plan of slices, or `SPLIT`, parts with their order and the interfaces between them, or returns `BLOCKED`.
Prism checks a proposal as soon as design makes it and keeps it pending until the design gate accepts it.
Design splits a scope only with evidence Prism can check: a contract too large for one implementer to read, an unprobed assumption that one part settles, or your own request at the design gate.
Each part of a split is designed only when the parts it depends on are done.
A long initiative therefore never freezes a contract for work that is weeks away.

## Updating requirements on a planned initiative

When you approve new or amended requirements for an initiative that is already planned, add them to its roadmap entry first, and a design revision brings them into the slices.
Inside `propose_design`, `set_requirements` `{ slug, requirements }` moves requirements among the scope and its slices that have not started, and a `split` may add a part to a slice that is already split, even beside done parts.
Each split slice above the scope then takes the requirements its parts cover, so the initiative's root follows, and Prism still checks that each split's parts cover it exactly.
A slice with an accepted design whose requirements change takes its design again in the same proposal, and done and started slices keep the requirements, designs, runs, and reviews they have.
Prism refuses with `roadmap_requirements` a proposal whose root would gain a requirement that the roadmap entry does not hold, or drop one it still holds, and accepting a scope's proposal replaces the pending proposals of the slices inside it.

## Contracts, acceptance tests, and steps

A fitted slice has a contract that fixes everything a user or caller observes, a list of assumptions about the system that design either probed or made fail safe, and acceptance tests that fail until the behavior exists.
The design also lists the files it expects to change, with the functions or types involved.
You approve the design in the review browser, unless the [autonomy setting](autonomy-and-questions.md#autonomy-levels) accepts it for you, and the slice's [design view](../review-app/roadmap-and-slices.md#design-views-and-contract-checks) shows its acceptance tests as plain-language examples under the contract clauses they check.
When a slice is too large for one implementation session, its design lists ordered steps, and each step runs in a fresh session.
Implementers may not change the frozen tests, and a contract problem goes back to design.
