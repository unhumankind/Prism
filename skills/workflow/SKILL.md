---
name: workflow
description: "Explain Prism phases, artifact ownership, and common terms when choosing or coordinating workflow skills."
sdm: "0.3"
---

# Prism workflow

- Read the [project settings](#common-terms), such as project paths, with `get_project_settings`, and the person's [personal settings](#common-terms) with `get_personal_settings`.
- Use project procedures before Prism fallbacks, and make small changes directly when project conventions supply enough guidance.

## Choose the activity

| Need | Skill |
| --- | --- |
| Set up, amend, or migrate a project, including when the person adds a tool or mentions another repository the work touches | `setup` |
| Shape an idea as a work item into Approved product intent on the roadmap | `ideate`, using `write-requirements` and `write-adr` |
| Trace a reported defect to the requirement it breaks | `triage` |
| Run an initiative | `orchestrate` |
| Design a contract | `design`, using `discover-tests` for each component's test command |
| Implement a planned slice | `implement` |
| Review a verified slice | `review` |
| Analyze reuse or restructure existing concepts | `refactor` |
| Author a specific artifact | The matching `write-*` skill |
| Carry out a format migration run that Prism started, when a prompt names it | `migrate-artifact` |

These names resolve under the Prism plugin namespace, and a direct skill invocation does not require an earlier `orchestrate` invocation.

## Delivery lifecycle

An initiative starts as one root slice, which is its first contract scope.
Design proposes `FIT` with one frozen contract, probed assumptions, failing acceptance tests, and a slice plan, or `SPLIT` with parts that each get their own contract later, or returns `BLOCKED`.
After the design gate, the orchestrator accepts the proposal, which records the plan's slices and their designs at once while Prism stages each slice's frozen tests until that slice starts; one fresh implementation session per slice then makes its frozen tests pass and has Prism run its component's recorded test command, and a review follows only for a slice marked for review.

## Artifact ownership

Code establishes implemented behavior, requirements preserve obligations, ADRs preserve decisions, `slice.md` preserves a slice's design, and tests enforce behavior.

- Read durable sources in this order: glossary, Approved requirements, relevant ADRs, and relevant feature files, and take current intent only from Approved requirements, Accepted ADRs, the glossary, and feature files, because a shipped initiative's state is [shipped history](#common-terms).
- Stop and report conflicting durable sources for user resolution.
- Change Prism records only through Prism tools (through the `prism` CLI or MCP tools as described in [cli-usage.md](references/cli-usage.md)), never by editing their files or generated views, and report a refusal that the command's message does not resolve.
- In a project with a store, read each [store artifact](references/common-terms.md#common-terms) only through `get_artifact` and change it only through `update_artifact`, never through a checkout file, and leave its status lines to [approval gates](references/common-terms.md#common-terms) and to the ship that a [correctness gate](references/common-terms.md#common-terms) confirms, while a project without a store edits these files and their status lines in the checkout as the owning skill says.
- Before you change a store artifact, read its [notes](references/common-terms.md#common-terms) in `get_artifact`, and write what you have to say about it as a note through `update_notes`, on the words it is about, quoted as their block's `shown` text gives them, replying to an open note that says the same instead of adding another.
- When you find an artifact that breaks its [artifact format](references/common-terms.md#common-terms) in a way that `check_artifacts` did not report, call `report_format_finding` with the artifact and the break, tell the person what breaks, and leave the artifact unchanged in this task, since Prism migrates it in a run of its own.
- Persist a fact only when a later session needs it and no existing artifact owns it.
- Keep durable requirements, ADRs, features, and user guidance free of slice identities and plans paths.

## Common terms

Read [common-terms.md](references/common-terms.md) for the full definitions of workspace, store, component, verification, review, gate, and launched-session terms.

| Term | Definition |
| --- | --- |
| Initiative | A roadmap-owned item that groups related Approved outcomes, identified by a stable identifier that names its plans folder. |
| Prism record | Machine JSON that only Prism tools (through the `prism` CLI or MCP tools as described in [cli-usage.md](references/cli-usage.md)) read and write, addressed by initiative and slice identifiers rather than file paths. |
| Roadmap record | The Prism record owning initiative bands, order, required initiatives, rationale, open questions, recorded ship and supersede decisions, and the shipped initiative and slices that a fix initiative `corrects`, read through `get_roadmap` and changed through `update_roadmap`; its `readyToShip` is true once nothing but a ship's [correctness gate](references/common-terms.md#common-terms), which is the newest pending one, and the ship's reading of the initiative's `slice.md` files and the ADRs they link stands in the way, so with a store `ship` can still refuse with `ship_unconfirmed`, `adr_pending`, `adr_ambiguous`, or `artifact_too_large`. |
| Initiative lifecycle | `emerging`, `envisioned`, `planned`, and `in-progress` derived by `get_roadmap` from the initiative record, the work item, and coordination state, with `emerging` in place of `envisioned` for an emerging work item without an initiative record, plus recorded `shipped` and `superseded` decisions and the `killed`, `merged`, and `split` decisions that a person's answer at a work item's gate records, which take the entry out of every band; a shipped initiative's state is shipped history from then on. |
| Work item | A roadmap entry as shaping sees it, addressed by its roadmap identifier: its title, intent, cited requirement files and ADRs with their statuses, and its shaping record, read through `get_work_item` and changed through `update_work_item`. |
| Emerging work item | An open work item that cites no Approved requirement file, or that has a shaping record the person has not confirmed ready at the gate that `request_ready` opens, which design does not start on; any other open work item is ready, and a later change to its shaping record makes it emerging again. |
| Shaping record | A work item's record of its inputs, each a link with a one-line note, its question rounds with the person's answers, its findings, each with its source, its research gaps, its cited ADRs, its readiness, and its merge, split, and kill proposals with their outcomes; only gate answers and comments carry what a person said into it. |
| Question round | One to five questions that shaping asks with `update_work_item` `ask_round` before it cites a requirement file that is not Approved, each with a recommended answer, what it settles, and whether readiness needs it, and each a gate the person answers; a round is answered when each question is answered or withdrawn and at least one is answered. |
| Draft ADR | An ADR with status `Draft` that records an architecture choice found while shaping: its problem, decision drivers, and at least two options with what each costs and rules out, a person's preferred solution being one option with who prefers it and why, and no decision; design decides it with `update_artifact` `decide`, which makes it Proposed, and only a gate or a kill can decline it. |
| Initiative record | The Prism record of slice titles, outcomes, topology, requirement assignments, dependencies, status, and accepted designs, read through `get_initiative` and changed through `update_initiative`; `initiative.md` is its generated view. |
| Coordination state | The initiative's Prism record of settings, among them the run's `host`, the supported host that its launched sessions and their child agents run on, and `models`, a provider and each kind's model and effort kept for every host, active work, pending user gate records, next actions, and the action history, read through `get_coordination_state` and changed through `update_coordination_state`, except the action history and the settings marks that only review app actions write. |
| Project setting | A setting of the project that `get_project_settings` reads with its effective value, where a change of it is kept, and whether it came from the repository, the record store, or a default, and that `update_project_settings` changes, all or none, with the revision last read; it is a [code-bound setting](#common-terms) or a [project-wide setting](#common-terms), and a repository whose configuration predates these tools converts once, after the person agrees to the preview that `get_project_settings` answers as `conversion`, before any setting changes. |
| Code-bound setting | A [project setting](#common-terms) that names the repository's code, folders, commands, or record store, such as its paths, test command, components, and shared paths, which `get_project_settings` reports as kept `repository`; a change of it stays uncommitted in that repository for the person to commit. |
| Project-wide setting | A [project setting](#common-terms) that describes the whole project, such as the product, tracker, commit conventions, and constraints, which `get_project_settings` reports as kept `store` when the project has a record store, where one value serves every repository and branch of the workspace, and as kept `repository` without one, where each repository keeps its own. |
| Personal setting | A choice that belongs to the person on this machine and applies to every project and host they run Prism in: `interactionStyle`, `reviewBrowser`, `reviewBrowserOnStart`, and `sessionOffer`, read with `get_personal_settings` and changed with `update_personal_settings`; a value a project still records is adopted once as the person's own when they have none. |
| Person change notice | `personChanges` on a Prism result that names an initiative, shown once per session and only to the initiative's coordinator, the agent whose claim or slice start last succeeded in the session, or its main agent until one has: the person's changes from the review app that the session has not seen, each with its author; a coordinator's gate wait returns them with status `changed`, and an agent's settings write keeps each setting the person set and lists it under `keptSettings`. |
| Slice | One observable outcome across required layers that one fresh implementation session delivers, planned by a contract. |
| Contract scope | The root slice, a part that a split design created, or a done slice with reported defects, that one design gives one contract. |
| Slice plan | The **Slices** section of a contract: each planned slice with its outcome, component, requirements, dependencies, frozen test files, and review recommendation. |
| Split evidence | What Prism requires before a scope splits into parts that get their own contracts: `contract_size`, contract files estimated above the token budget that one implementer reads; `unfrozen`, an Unprobed assumption that one part settles; or `user_gate`, a gate where the person asked for the split. A split into a contract's slice plan needs none. |
| `slice.md` | A design document in a slice folder: for a contract scope, the contract, assumptions, and slice plan, or the interfaces between parts after a split; for a planned slice, its changes. |
| Approved requirement | An accepted product or system obligation. |
| Defect | Reported behavior that contradicts an Approved requirement; `triage` reproduces it and links that requirement, so the fix needs no new requirement, and records it on the done slice with `report_defect` while that slice's initiative has not shipped, or adds a later initiative that `corrects` the shipped work. |
| Fix slice | A new slice below a done slice that fixes defects reported on it with `report_defect`, proposed through one `add_fix` in the done scope's design and kept in its own folder, while the done slice's records stay unchanged; ship refuses with `fixes_unfinished` until every reported defect has a done fix slice. |
| Shipped history | A shipped initiative's state: its records, contracts, slice documents, frozen tests, verification runs, and reviews, which Prism marks in each slice document, reports through `shippedHistory`, and refuses to change with `initiative_shipped`; sessions cite it only as history. |
| Requirement assignment | Approved requirement references whose coverage is preserved through each split. |
| Effective dependencies | A leaf's own dependencies plus the dependencies inherited from its ancestors. |
| Starting surface | The command, route, public function, event, job, or user action where a slice enters the system. |
| FIT | A design result with a frozen contract, probed assumptions, failing acceptance tests, and a slice plan. |
| SPLIT | A design result with parts of a scope that cannot be one contract, their order, their shared interfaces, and the split evidence, but no new tests. |
| BLOCKED | An unresolved requirement, decision, or external fact stops progress. |
| Contract | The frozen observable interface of a contract scope that fixes what the requirements leave open, shared by its planned slices. |
| Assumption probe | A small experiment against the real system that confirms a contract assumption, or a fail-safe clause where no probe is possible. |
| Contract defect | A contract clause that an implementer finds wrong, or that a review finding names as its cause, reported through `verify_slice`, or an unresolved finding of a slice that the review loop decision returns to design through `update_review` `return_to_design`, which blocks the slice until design revises the contract. |
| Frozen tests | Acceptance test files of one slice, fixed when its design is accepted; implementation must not change them unless its slice is a fix of that slice whose **Changes** names the file, and verification refuses to run when one changed. |
| Staged tests | Frozen tests of a slice that has not started, which Prism keeps out of the work tree until `set_status` `in-progress` starts the slice, or until `restore_tests` puts them back for a design revision. |
| View | A PlantUML or JSON file that design writes to answer one question of the person at the design gate, declared in its folder's `slice.md` **Views** section with its view kind, the contract clauses it explains, and that question; its kind is one of `sequence`, `activity`, `state`, `component`, `data-model`, `deployment`, `code`, `wireframe`, and `api`, which Prism checks against what the source draws and limits by what a reader follows in it; a plan of several slices has an overview, a `component` view named `overview.puml` that names each slice; and the contract decides where a view and the contract differ. |
| Split assessment | A `slice.md` **Split assessment** item, `` `<file>`: <why the slice stays whole> ``, that a fitted slice needs for each dense view in its folder, a view beyond two thirds of a limit of its kind. |
| Changes | The files a planned slice is expected to add, change, or remove, with the units each adds or whose interface it changes; after verification the review browser compares them with what the verified result changed. |
| Design gate | The user's acceptance of a design, which `broad` [decision autonomy](references/common-terms.md#common-terms) may resolve automatically for a design that changes no requirement, adds no ADR, and reports no open question, and `full` for every design; a design that autonomy accepts is recorded through a `gateOperations` `decide` operation of kind `visual-review` with its slice and `choice` `approve`, kept as a closed `visual-review` gate without a choice, whose [gate resolution](references/common-terms.md#common-terms) has the resolver `policy` and names the autonomy entry in force, while `conservative` autonomy refuses it with `policy_not_in_force`. |
| Design proposal | A design result that design records through `update_initiative` and Prism checks at once, kept pending without changing any slice until the orchestrator accepts it after the design gate. |
| Claim | A slice's mark naming the one Prism server that works on it, for `design` or `implementation`, taken by `claim` on a scope before design, or on a slice in progress after a lapse, or by `set_status` `in-progress`; it covers the slice's descendants, Prism refuses another holder's start or change with `slice_claimed` and an agent's work on a slice that no claim of its own covers with `claim_required`, and it ends when the slice leaves `in-progress`, when the scope's proposal is accepted, through `release_claim`, or 30 minutes after its last renewal. |
| Design view | The review browser's page for a design gate: one example per frozen test under its contract clause, clauses without a test, and the planned changes, written through `update_design_view` by the example writer. |
| Example writer | A child agent started with the `gateSummary` kind's model and effort that writes the design view from the contract and the frozen tests only. |
| Accepted design | A planned slice's design recorded through `update_initiative` with its frozen tests, its review mark, and its component. |
| Review mark | `required` or `none` on an accepted design, set from the user's marks at the design gate and the `review` setting at that moment; a later change of the setting keeps it. |
| Run configuration | The choices that Launch in the review app shows and saves before it launches: the initiative's host, its other settings, and, from what that host reports, the model and effort of each kind, the `coordinator` that runs the launched session and the child agent kinds `designImplementation`, `codeReview`, `securityReview`, and `gateSummary`, which the orchestrator reads from `childAgents`. |
| Orchestrator | The agent that coordinates an initiative, its coordinator from its first claim: it runs design, implementation, and review in child sessions, starts slices, and keeps gates, while Prism records progress from its calls. |
| Child status | The short fixed result a child session in fresh context, one that starts without the conversation that authored its inputs, returns: result, last commit, a one-sentence summary, and questions written as blockers. |
| Undoable step | A step that a run under `full` autonomy decides by itself and records through a `gateOperations` `decide` operation as a closed `decision` gate with its choice and reason, whose [gate resolution](references/common-terms.md#common-terms) has the resolver `policy` and names the autonomy entry in force: a roadmap entry's band or park change, a removal or change of a Draft requirement or Proposed ADR in the record store, or a tracker issue that the run files; a commit follows the `commit` setting, and a push, a ship, an approval, or a removal outside the record store is never one. |
| `recovery.md` | A slice note that preserves unfinished work when a run pauses. |
| Pause checkpoint | An orchestrator action that writes `recovery.md` and updates coordination state together. |
| Proposed ADR | An architectural decision recorded for acceptance after its slice passes verification: without a store, orchestration sets it `Accepted`, and with a store, the `ship` of an initiative whose `slice.md` files link it does, after a correctness gate, recording the commits of the verified slices, and refuses with `adr_unlinked` while a Proposed ADR cites the initiative's requirements and no `slice.md` links it. |
| Executable contract | A machine-readable boundary consumed by production code, generated code, or verification. |
| Feature file | Gherkin acceptance scenarios in domain language, authored by design for a fitted slice and bound to assertions during implementation when a BDD harness exists. |
| Step definition | An implementation-owned binding from a feature step to setup, action, or an observable assertion. |
| Refactoring | Behavior-preserving restructuring of existing code, skills, specifications, documentation, and configuration, with shared analysis for targeted cleanup and design reuse. |
| Semantic unit | A unit of meaning or responsibility that can span several source units or share one with other semantic units. |
| Candidate relationship | An evidence-supported explanation of why semantic units appear related, established before choosing a transformation. |
| Desired model | The structure that fits current requirements and knowledge, including meaningful distinctions and knowledge ownership. |
| Resynthesis | Reconstruction of affected text or declarations from current semantic requirements while preserving their observable obligations. |
| Complexity delta | Independent before/after measurements and qualified judgments whose tradeoffs require semantic and behavioral evidence. |

## Supporting procedures

- Read [cli-usage.md](references/cli-usage.md) to call Prism CLI commands and batch related calls in a shell script or `prism batch`, [delegation.md](references/delegation.md) before starting child agents, [visual-review.md](references/visual-review.md) before human artifact review, and [glossary-format.md](references/glossary-format.md) before writing or converting a glossary.
- Ask only at a real gate or unresolved choice, as a [blocker](references/common-terms.md#common-terms) in plain language before its artifact reference, and while a gate you asked waits, ask nothing through the host's own question tool, whose answer does not answer the gate, but wait for the gate and ask any other question in plain text.
