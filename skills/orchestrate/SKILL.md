---
name: orchestrate
description: "Run or resume an initiative: design one contract per scope, gate it, start each planned slice, implement and verify it in a fresh session, review it only when marked, and keep the user's gates. Use when the user asks, or agrees when offered, to run or resume an initiative, issue, or idea through Prism, or when a coordinating agent asks."
argument-hint: '[initiative] [answered-gate <id>]'
sdm: "0.3"
---

# Orchestrate an initiative

The orchestrator coordinates; it judges order, contract defects, and gates, and leaves the work to child sessions, which get identifiers and folders from it and return a short status.
Prism records progress from `update_initiative` calls and from the `verify_slice` calls of implementers, so the orchestrator makes no other bookkeeping calls.
The [workflow](../workflow/SKILL.md) defines the terms.
To run a skill in a child, start a fresh child agent with its kind's model and effort from the [`models` setting](#1-settings), whose prompt asks it to use that skill and passes the identifiers and folders below, and when no child agent can start, stop and ask the user to run the orchestration where child agents are available.

- Don't
  - Load or follow `setup`, `design`, `discover-tests`, `implement`, `review`, `triage`, or `ideate` yourself; only their child agents do.
  - Run git, hash files, or read code while slices run; children commit their own work and Prism checks the frozen tests.
  - Read a [store artifact](../workflow/SKILL.md#common-terms), such as a requirement, from a checkout file or from git; read it with `get_artifact`, and treat a checkout file that Prism moved into the store as moved, not deleted.
  - Keep a child's transcript; keep its status.

## 1. Settings

Settings live in the initiative's coordination state, read with `get_coordination_state` and written once before active work with `update_coordination_state` and the current revision, and a stored value stays authoritative on resume.
When a Prism result carries a [person change notice](../workflow/SKILL.md#common-terms) or `keptSettings`, or a gate wait returns `changed`, apply each change at the effect point its action names before the next step, and name its author when you report it to the user.

| Setting | Values | Default | Effect |
| --- | --- | --- | --- |
| `host` | a supported host, `claude-code`, `codex`, or `antigravity` | none, so the review app shows the first host found | The host that launched sessions of the initiative and their agents run on. |
| `autonomy` | `conservative`, `broad`, `full` | `conservative` | Which gates wait for the user; Prism records who set each change, so a change you write names you as its setter, and you give `settingQuote` beside it only with the user's own words and only where Prism reads the [review app as unreachable](../workflow/SKILL.md#common-terms). |
| `commit` | `on`, `off` | `on` under `full`, otherwise `off` | Whether design and implementation commit their changes. |
| `push` | `on`, `off` | `off` | Whether finished slices are pushed; autonomy never turns it on. |
| `continuation` | `auto`, `stepwise` | `auto` | Whether the next slice starts without the user. |
| `review` | `marked`, `recommended`, `all` | `marked` | Which slices get an implementation review: those the user marks at the design gate, also those design recommends, or every slice. |
| `models` | an object keyed by host, each `{provider, coordinator, designImplementation, codeReview, securityReview, gateSummary}` with each kind's choice `{model, effort, typed}` | `{}` | The choices kept for each host: a part left out is the host's default, `typed` marks a model name the user typed, an earlier `host defaults` or named value reads migrated, and a choice of only `earlier` keeps an earlier name that no host takes and reads as the host default; a launch runs the coordinator with its choice, and `childAgents` from `get_coordination_state` holds each agent kind's `{model, effort}` for the host you run on, `designImplementation` for `design`, `implement`, `setup`, `triage`, and `ideate` agents, `codeReview` for each `review` lane, `securityReview` for the security lane, and `gateSummary` for the example writer, which you pass in the host's child-agent form, such as the Agent tool's `model` and `effort` in Claude Code, `spawn_agent`'s `model` and `reasoning_effort` in Codex, or `invoke_subagent`'s `Model` tier (`flash_lite`, `flash`, or `pro`) in Antigravity, leaving out a `null` value for the host default and, when the host's child agents take none, starting them without it and telling the person once. |

- `conservative` waits for the user at every design gate and decision.
- `broad` accepts a design automatically unless it changes requirements, adds an ADR, or reports an open question, and under `broad` or `full` you record each design that autonomy accepts through a `gateOperations` `decide` operation of kind `visual-review` with the scope's slug as `slice`, the question, the artifacts the gate would show, `choice` `approve`, and why autonomy covers it as `reason`.
- `full` accepts every design and resolves internal decisions, records each choice about an [undoable step](../workflow/SKILL.md#common-terms) with its reason through a `gateOperations` `decide` operation that takes the fields of a decision `ask` and asks the user nothing, but never invents external facts or turns on push.

## 2. Start

1. Read the project's settings with `get_project_settings`, the [settings](#1-settings), and the pending user gates, and act on every recorded answer, first on the gate that a start naming `answered-gate <id>` names, whose answer for an approval gate is `latestAnswer` of its artifact through `get_artifact`; when `get_project_settings` answers `format` `none`, or a Prism tool or child reports a setting or record that `setup` owns, run `setup` in a fresh child agent while no slice is `in-progress`, asking its blockers as gates.
2. When the initiative has no Approved requirements or no roadmap entry, or its entry is an emerging work item, run `triage` in a fresh child agent for a reported defect, and `ideate` for new intent or when triage returns `NOT_A_DEFECT`, and when ideation returns an unanswered question round, wait on its gates with `wait_for_user_gate` before you run `ideate` again.
3. Read the initiative record with `get_initiative`.
4. When the record does not exist, call `update_initiative` with `expectedRevision: null` and a `create` operation for the root slice with its slug, title, outcome, and every Approved requirement of the initiative.

## 3. Design each scope

A scope is the root slice, a part that a split design created, or a fix scope, a done slice whose defect `get_initiative` lists under `derived.unfinishedFixes` with status `not-designed`; design it when its dependencies are done.

1. Call `update_initiative` with a `claim` operation for the scope, so no other agent starts it, and when Prism refuses the claim with `slice_claimed`, leave the scope to the holder it names and continue with another eligible scope or slice.
2. Run `design` for the scope in a fresh child agent, passing its slug, its folder, and any reproduction that triage returned.
3. When design returns `PROPOSED`, read the proposal with `get_initiative`.
4. When autonomy requires the design gate, or the proposal splits the scope with `user_gate` evidence, ask the gate with the scope's `slice.md`, the views of the scope and its planned slices, and the frozen tests as artifacts, naming in the question each of the proposal's `componentChanges` with its reason, offering to mark slices for review; for a fit design, first write the design view through the [example writer](references/example-writer.md) in a fresh child agent with the `gateSummary` choice.
5. When the user asks for changes, return the note to design and repeat from step 3.
6. Call `update_initiative` with one `accept_proposal` operation for the scope, the slugs whose review mark is `required`, and, for `user_gate` evidence, the gate where the person approved the split; Prism adds the review marks that the `review` setting gives.
7. When acceptance is refused, return the refusal to design.

## 4. Run each slice

Repeat for the next leaf that is `not-started`, has an accepted design, and whose effective dependencies are done.

1. Read the slice's state with `get_initiative`.
2. Call `update_initiative` with `set_status` `in-progress`, which puts its frozen tests in place and writes the slice's component changes into the checkout's `components` [project setting](../workflow/SKILL.md#common-terms), uncommitted, and when Prism refuses it with `test_command_unsettled`, wait for the gate it names as in [user gates](#6-user-gates) before you start the slice, and when the person rejected the command, first run `discover-tests` for the slice's component in a fresh child agent, never the implementation session, passing the slice and the person's note, and start the slice again.
3. Run `implement` for the slice in one fresh child agent, passing the contract's `slice.md` and the slice folder; it verifies the slice through `verify_slice` itself.
4. When it returns `DONE`, read the slice with `get_initiative`: when its review mark is `required`, review it through [review](#5-review), then call `update_initiative` with `set_status` `done`; when it is not done otherwise, call `set_status` `done`, which refuses without a fresh passing run.
5. When the slice was the last leaf of its contract scope that was not done, call `verify_slice` with the scope as `slice` and `dependents` `true` for its dependents' run; call it again after `running`, after `test_command_needed` run `discover-tests` in a fresh child agent for each listed component, never the implementation session, naming the scope as the slice it serves, wait for the gates it asks, and call it again, after `approval_needed` with `chatApproval: true` ask the person in the conversation and call it again with `approvalGate` and their answer word for word as `chatApproval`, after any other `approval_needed` wait for the person's answer as for an implementer's approval gate below and call it again with `approvalGate`, and report a `failed` or `approval_unclear` scope to the user as blocked, with each `blocked` component.
6. Push when push is on, and in a project without a store, accept the slice's Proposed ADRs and, in the same change, add to the glossary each term that one of them introduces and the glossary lacks, with that ADR as its source.
7. When continuation is `stepwise`, pause and report the finished slice.

- When the slice is `blocked` with contract defects, or its dependencies changed:
  1. Call `update_initiative` with a `claim` operation and `restore_tests` for the scope.
  2. Return the defects to design with the scope.
  3. Accept design's revised proposal, then start the slice again with a fresh implementation session.
- When the implementer returns `BLOCKED` on `test_command_needed`, run `discover-tests` for the slice's component in a fresh child agent, never the implementation session, naming the slice and passing the changed manifests and any rejection note, wait for the gate it asks, then run a fresh implementation session; on the ask to run a test command, after a result that carried `chatApproval: true` ask the person in the conversation whether Prism may run that exact command in that folder and run a fresh implementation session with the gate id and their answer word for word as `chatApproval`, and otherwise wait for it as in [user gates](#6-user-gates), since the person answers it in a review app on any machine that shares the records, then run a fresh implementation session with the gate id.
- When triage, design, or implementation returns `BLOCKED` or a question, ask the user with its blocker as the gate, never shortening it, and continue with another eligible slice meanwhile.

On resume, continue an `in-progress` slice with a fresh implementation session before starting another slice.

## 5. Review

1. Call `update_review` as the coordinator with a `start_wave` operation in `implementation-review` mode, one lane per review focus, a fresh reviewer identifier per lane, as `base`, the last commit that a child reported before the slice started, when one did, and, on the first wave, the implementer's worker id as `delivery`.
2. Run `review` for each lane in a fresh child agent, add a security-focused lane for trust-boundary changes, and when every lane is `CLEAN`, call `update_review` with `accept_wave`.
3. When a finding names a contract clause, call `verify_slice` with `contractDefects` for those clauses and handle the slice as blocked with contract defects, unless the code only missed a sound clause, in which case clear the clause with `revise_finding` and that reason.
4. Otherwise, when a lane returns `FINDINGS`, run a fresh `implement` session with the findings of every wave so far, asking whether they share a cause in the contract, and once it returns `DONE`, set each finding it fixed `FIXED` with its summary through `update_review` as the review's `delivery` worker, then start a new wave with fresh reviewers.
5. When `start_wave` refuses with a `review_loop_limit` problem, wait for the review loop decision gate that it names as in [user gates](#6-user-gates), asking no question of your own, then for `continue-review` start the wave again with the gate's id as `afterGate`, for `return-to-design` call `update_review` with only a `return_to_design` operation that names the gate and handle the slice as blocked with contract defects, and for `accept-deferred` file one follow-up per unresolved finding in the tracker that the project's settings name, or when they name none add the finding to the roadmap's open questions through `update_roadmap` `set_open_questions` with the existing questions kept, and call `update_review` with `accept_wave`, the gate, and `deferrals` that pair each finding with its follow-up, the tracker's reference or `roadmap: <question>`.

## 6. User gates

- Record every question to the user before asking it, through `update_coordination_state` with a `gateOperations` `ask` operation that names the kind, `visual-review` for a design gate, `correctness` to confirm a ship, `decision` for a choice, or `assistance` for an action the user must take, and the slice, question, its context, artifacts, and for a decision its options with consequences and the recommended answer, written as a [blocker](../workflow/SKILL.md#common-terms).
- After asking, call `wait_for_user_gate` once with the ids just recorded, and when it returns without an answer, end the turn; a [withdrawn gate](../workflow/SKILL.md#common-terms) has no answer, so never act on it as answered.
- Treat an answer recorded in the review browser as the user's answer, never ask an answered gate again, know that Prism closes a gate once its answer reaches you as a [taken gate](../workflow/SKILL.md#common-terms), whose `resolve` changes nothing, and `resolve` each other gate after acting on it or as soon as it no longer applies, such as when its artifacts are gone, with a reason unless the browser recorded the answer, and for an answer given in conversation with the user's own words as `quote` and a decision's chosen option's id as `choice`, which Prism takes only where it reads the [review app as unreachable](../workflow/SKILL.md#common-terms) and otherwise refuses with `quote_refused`, so tell the user to answer in the review app on this or any machine that shares the records and wait for that answer.

## 7. Finish or pause

- When every leaf is done:
  1. In a repository that declares components, run the dependents' run of each contract scope that has no `passed` entry in `get_initiative`'s `dependents`, also one that nothing depends on, because `ship` reads only recorded runs and a `no_dependents` run is recorded as passed.
  2. In a project with a store, ask a [correctness gate](../workflow/SKILL.md#common-terms) once the last verification run passed and the initiative's `slice.md` files and the ADRs they link no longer change, with those files as artifacts, tell the person that only an answer in the review browser confirms a ship, wait for it, and act on a request for changes before asking again, which closes each earlier correctness gate that the person answered.
  3. Call `update_roadmap` with a `ship` operation for the initiative, with that gate as `afterGate` in a project with a store, which closes that gate when the initiative ships; when it refuses with `open_work`, act on and `resolve` each listed gate, accept or revise each listed proposal, and end or wait out each listed claim, and when it refuses with `fixes_unfinished`, design and run each listed fix through sections 3 and 4, then call `ship` again.
  4. When `ship` refuses with `dependents_blocked`, run the dependents' run again of each listed scope whose `reason` is `not_run` or `stale` and call `ship` again, then report each scope whose `reason` is `failed` or whose new run did not pass to the user with its `blocked` components and stop until a later dependents' run passes.
  5. When `ship` refuses with `ship_unconfirmed`, ask a new correctness gate; with `adr_pending`, wait for the approvals it names through `wait_for_user_gate` with `artifact` and ship again; and with `adr_ambiguous` or `artifact_too_large`, ask the person with its message as a [blocker](../workflow/SKILL.md#common-terms).
  6. Move facts that later work needs from the initiative's slice folders into requirements, ADRs, or user documentation, and in a project with a store, add to the glossary each term that an ADR in the ship's `acceptedAdrs` introduces and the glossary lacks, with that ADR as its source.
  7. Keep the slice folders and the initiative's records, because they are the initiative's history, and in a project without a store, when commit is on, commit the slice documents that ship lists under `historyMarks` apart from other changes, while in a project with a store they are already shared and need no commit.
- When work must pause, call `checkpoint_pause` with the initiative, the current revision, the active slice, recovery content that names the next action, and the state changes.
