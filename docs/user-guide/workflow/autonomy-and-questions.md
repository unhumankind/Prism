---
title: Autonomy and questions
description: "Configure initiative autonomy levels, track how questions are resolved, answer offline in conversation, and propagate browser changes."
---

# Autonomy and questions

## Autonomy levels

`orchestrate` stores decision autonomy per initiative.
Autonomy is `conservative`, `broad`, or `full`.
Conservative autonomy waits for you at every design gate, broad autonomy accepts a design unless it changes requirements, adds an ADR, or reports an open question, and full autonomy accepts every design.
Full autonomy turns commits on when you have not set them, while explicit commit, continuation, and push settings always apply.

When broad or full autonomy accepts a design, the run records that acceptance as a closed design question that names the slice, with no choice on it, and a reason that reads `Broad autonomy accepted this design without asking.` or `Full autonomy accepted this design without asking.`.
Under conservative autonomy, Prism refuses such an acceptance, and the run asks you at the design gate instead.
Autonomy settles only design questions and decisions about undoable steps: Prism refuses a run's attempt to settle a ship's correctness question, an action you must take, or any other question by autonomy, and that question waits for you.

## Child agents and undoable steps

The orchestrator runs triage, ideation, design, each implementation step, and review in fresh child agents, and never in its own context.
In Claude Code, a Prism hook refuses the orchestrating session's own load of those skills and tells it to start a child agent instead.
When no child agent can start, the orchestrator stops and asks you to run it where child agents are available.
An `agentFlow` setting stored by an earlier Prism is dropped when the initiative's coordination state is next read.

Under full autonomy, a run also decides each undoable step by itself and does not ask you.
An undoable step is a band or park change of a roadmap entry, a removal or change of a Draft requirement or Proposed ADR in the record store, or a tracker issue that the run files.
A push, a ship, an approval, and a removal outside the record store are never undoable steps, and a commit follows the commit setting.
The run keeps each such choice as a closed decision question in the initiative's coordination state, with its options, the option it chose, and its reason.
The review browser shows that decision with the other closed questions, so you can read what the run chose and undo it.
Under conservative or broad autonomy, Prism refuses such a decision, and the run asks you instead.

## Who set autonomy

Prism records each change of an initiative's autonomy, so you can tell who set the value that settled a question.
When you change autonomy in the review app, Prism records your change with its history entry, your name and checkout, and the machine.
An agent may change autonomy too, and Prism records that the agent set it, with its harness, checkout, and machine, since no answer of yours stands behind it.
Where no review app can reach you, the agent may instead give your own words from the conversation, and Prism records that the agent set autonomy on your quoted words; elsewhere Prism refuses the quote and changes nothing.
When the agent tries to change autonomy that you set in the review app, your value stays and Prism records nothing.
Writing the value autonomy already has records nothing either.
When Prism cannot write the record of an agent's change, for example because the record was written by a newer Prism that a store sync brought, it refuses the change with `setting_not_recorded`, and autonomy stays as it was.
Prism keeps the newest 50 of these records per initiative beside its coordination state, and the store sync merges the records of every machine that shares the store.
Each record of a question that autonomy settled names the record of who set autonomy then.
Prism reads who set autonomy only from the record of the change in force: the record of your change in the review app while your value stands, and otherwise the newest record when it holds the value in force, so a record of another change never names the setter.
Where no record holds the value in force, such as when autonomy changed before Prism recorded who set it, Prism reads who set it from what the coordination state kept: your change in the review app, an agent's stored value, or nobody for the default, conservative, and a question that autonomy settled then names no record.

## Questions and answers

Each question that waits on you is recorded, and the review browser's Attention page lists it with the artifacts to inspect.
Answer there, on this or any machine that shares the records; the agent records an answer you give in the conversation only where no review app is reachable, as [Answering in the conversation](#answering-in-the-conversation) explains.
See [Attention](../review-app/attention.md) for how the agent receives the answer.

## How a question ends

A question ends in one of four ways, and Prism records which one beside the question, once, in a record that no later change rewrites.
When you answer or withdraw it in the review app, Prism records that the review app took your answer, with its history entry, your name and checkout, and the machine it ran on.
When an agent closes it without your answer, Prism records the agent's closing with its reason, the harness, the checkout, and the machine.
When you answer it in the conversation where no review app can reach you, the agent records your words as it quoted them, and Prism records that an agent took your answer from the conversation, with the quote and the machine.
When the initiative's autonomy decides a step or accepts a design by itself, Prism records that autonomy settled it, with the autonomy value and the record of who set autonomy to that value, as [Who set autonomy](#who-set-autonomy) describes.
A question that an earlier release closed reads the same way from what that release kept: your browser answer or withdrawal, a decision under full autonomy, an answer the agent took from the conversation, or an agent's closing.
Reading these questions, a shipped initiative's included, writes nothing.

Each record names who recorded it and says how strongly it is proven: every record that Prism writes today rests on the word of the review app or agent that recorded it, on the machine it names, and no sign-in proves it yet.
The agent reads each question's record with the coordination state, and its wait for your answer reports who resolved the question in a `Resolved by:` line.
An agent cannot claim that you answered in the review app or that a sign-in proved an answer: Prism refuses such a change and records nothing.
Each record belongs to one asking of its question, the question with the time it was asked, so a question reads only its own asking's record, and an answer or closing from an earlier asking under the same question id never stands for it.
When two machines that share the record store each recorded how the same asking ended, the store sync keeps the same record on both, your answer in the review app over an answer the agent quoted, that over autonomy's decision, and that over an agent's closing, whichever machine's clock read earlier.
An agent cannot close a question whose own asking already holds your answer from another machine, which the sync may bring before the question shows it.
Some questions accept only your answer in the review app or an agent's closing: a ship's correctness question, an approval of a requirement or ADR, and a work item's question or proposal.
The ask to run a test command outside a sandbox takes your quoted answer only through `verify_slice`, as [verification](verification-and-review.md#where-the-command-runs-and-sandbox-exits) describes.

An approval of a requirement or ADR ends the same way and keeps its record beside the approval in the store.
Your answer or withdrawal in the review app records the review app with its history entry and your name.
A newer approval of the same file closes the earlier open one as an agent's closing that names the newer approval, and a ship that closes an open approval records an agent's closing that says the initiative shipped.
`get_artifact` gives the latest answer's record in `latestAnswer.resolution`, and a wait on the file's approvals gives each answered or withdrawn approval its record.
An approval answered before Prism recorded these reads the same way from the file's status record, and reading it writes nothing.

## Answering in the conversation

An agent records your answer from the conversation only where its session cannot reach a review app, because a quote rests on the agent's word alone.
Prism reads that from the first of these that answers:

1. `PRISM_REVIEW_APP_REACHABLE` in the environment of Prism's MCP server, `yes` or `no`, which you or your harness set in the harness's MCP server configuration.
2. A Claude Code cloud session, which no review app reaches.
3. A session that this machine's review app launched, which reaches it.

When none of them answers, Prism cannot tell, so it refuses the quote, as it does where a review app is reachable, and the agent asks you to answer in a review app on this or any machine that shares the records.
An agent never gives a question your choice without your quoted words, a ship's correctness question, an approval, and a work item's question never take a quote at all, and the ask to run a test command takes one only through `verify_slice`.

## How browser changes reach agents

The agent that coordinates an initiative learns of each change you make to its settings or gates in the review app on its next Prism call for that initiative, once per session, with your name, email, and checkout.
That agent is the one that last claimed a scope or started a slice of the initiative in the session, or the session's main agent until one has.
The child agents it starts are not told of the change and keep the settings they started with, and the next child session starts with your value.
The coordinating agent stops waiting on your answer to a question when you change the initiative, and acts on the change at the point its effect names, such as the next child session for a push or commit change.
On Claude Code, Prism tells a child agent's calls apart through its own hook before each Prism tool call; with hooks turned off, every call counts as the main agent's.
A change you make on another machine reaches the agent once the record store syncs it to this machine.
An agent keeps every setting you set: when it tries to write another value, your value stays, and the agent is told which settings it kept.
The review setting decides review marks when a design is accepted: `all` marks every slice for review, `recommended` adds the slices that design recommends, and a design accepted earlier keeps its mark when you change the setting later, while `marked` keeps only marked slices.
