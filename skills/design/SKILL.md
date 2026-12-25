---
name: design
description: "Design an initiative or one part of it: write one frozen contract with probed assumptions, failing acceptance tests, and a plan of the slices that implement it, or split a scope too large for one contract into parts."
argument-hint: '[initiative/slice]'
sdm: "0.3"
---

# Design a contract

Design does the quality work of the [workflow](../workflow/SKILL.md) for one contract scope: the root slice of an initiative, or a part that an earlier design split off.
Implementers later work from its output in fresh sessions, and they are judged on correct behavior, not on passing its tests, so a contract or suite that is easy to pass but misses required behavior is a design defect.
Every slug, folder, test, probe, and view that design creates has a [portable name](../workflow/SKILL.md#common-terms), and in a project with a store, design reads requirements, ADRs, and `slice.md` files through `get_artifact` and writes each `slice.md` and each view in a plan folder through `update_artifact`, as [store artifacts](../workflow/SKILL.md#common-terms), while its tests stay in the checkout.

## 1. Prepare

1. Read the project's settings with `get_project_settings`, the project instructions, and the glossary.
2. Read the scope's title, outcome, and requirement assignment, and for a done scope its reported defects, through `get_initiative`, and the initiative's work item, with its shaping record and cited ADRs, through `get_work_item`.
3. Read the assigned Approved requirements, relevant ADRs, and the parent's `slice.md` when the scope has a parent, and cite a shipped initiative's contracts, slice documents, frozen tests, and reviews only as history, because current intent lives only in Approved requirements, Accepted ADRs, the glossary, and feature files.
4. Explore the code where the required behavior enters the system and every part it must change, until a fit decision is supported.
5. When existing concepts overlap the required behavior, use `refactor` in analysis mode before deciding to add a new one.

## 2. Decide fit

- Return `FIT` when one contract can fix the whole observable interface of the scope now, with settled architecture.
- Return `SPLIT` only with [split evidence](../workflow/SKILL.md#common-terms), which Prism checks: `contract_size` with the files that Prism measured when it refused the fit proposal as `contract_too_large`, `unfrozen` with an Unprobed assumption quoted from **Assumptions** that only one part's delivery can settle and that part, or `user_gate` when the person asked for the split in design feedback, which takes effect when the person approves it at the gate.
- Return `BLOCKED` when a requirement, decision, or external fact that no probe can establish prevents a sound design.

## 3. Write a fit design

1. Write the scope folder's `slice.md` with the sections in the [contract example](#contract-example).
2. In **Contract**, fix everything a user or caller observes that the requirements leave open, one list item per clause: commands, arguments and flags, fields and types, identifiers, error cases, ordering, and stream or lifecycle behavior.
3. In **Assumptions**, list every contract clause that depends on behavior outside the new code, such as a framework, library, runtime, or input shape nobody planned for.
4. For each assumption, do one of the following and record which:
   - Probe it with a small experiment against the real system and record the command and what you observed.
   - When it cannot be probed, write the contract so that an uncovered case produces a clear error or a documented observable fallback, never a silent wrong result.
5. Plan the slices that implement the contract, each small enough for one fresh implementation session and inside one [component](../workflow/SKILL.md#common-terms), in dependency order, and when the repository declares no components but `get_roadmap` returns a [component proposal](../workflow/SKILL.md#common-terms) in `components.proposal`, plan them in the root component and report it as an open question, never adding it to the project's settings yourself.
6. Write acceptance tests in the project's test location, black-box through the starting surface, with one test per contract clause, covering error, edge, and interaction cases as well as the main path.
   Give each slice its own new test files, so that each file belongs to exactly one slice and lies inside its component or under a shared path; Prism keeps a slice's test files out of the work tree until the slice starts.
7. Run the tests and confirm they build and fail because the behavior is absent, not because of setup defects; when the component has no test runner yet, put the runner in the first slice's **Changes** and run the tests with it.
8. In **Slices**, list each slice with its slug, title, outcome, component, requirement references, dependencies, frozen test files, and review recommendation.
9. For each slice, write `slice.md` in its slice folder, the folder named by its slug in the initiative's plans folder, with the sections in the [slice example](#slice-example), except that when the plan has one slice, the scope itself is that slice, whose **Changes** go in the scope's `slice.md` with no slice folder.
   In **Changes**, list each file you expect to add, change, or remove, starting with `add`, `change`, or `remove` and one or more comma-separated paths in backticks, then a colon, the functions, types, or modules it adds or whose interface it changes, a few words on why, and, in parentheses, the Contract clauses it serves, such as `(§1, §3)`, unless it supports every clause.
   Include the files the project's own instructions require the change to update, such as docs, glossaries, or term lists, and keep every path inside the slice's component or under a shared path.
10. When a planned slice adds or removes an npm, Cargo, or Go manifest outside a declared component's folder, or creates a folder without one that you judge separately testable, because it has its own tests that run apart, an entry point that other folders import, and no component of its own, state each [component change](../workflow/SKILL.md#common-terms) in a `## Component changes` section of the scope's `slice.md`, one item per change, as ``- add `cart` `packages/cart` for `checkout`: <reason>``, ``- remove `<name>` for `<slice>`: <reason>``, or ``- rename `<old>` to `<new>` for `<slice>`: <reason>``, name the added or renamed component as that slice's own, and record each call between components that no manifest or import shows, such as an HTTP request, as an entry of the `runtimeDependencies` [project setting](../workflow/SKILL.md#common-terms).
11. Write the [views](#4-views).
12. Recommend review `required` for a slice when an independent implementation review pays off, such as for authentication, authorization, secrets, untrusted input, or data loss risk, and `none` otherwise.
13. When the project keeps Gherkin feature files, use `write-feature` for the scenarios and list them as frozen tests.
14. When production code, generated code, or verification consumes a changed boundary, use `write-contracts` after reusing governing types or schemas.
15. Use `write-adr` for each settled architectural decision that outlives the initiative, and to decide through `decide` each Draft ADR that the work item cites before you propose, since Prism refuses a design that links a Draft ADR, and link each ADR that the contract relies on from the scope's `slice.md`, because with a store a ship accepts only the Proposed ADRs that the initiative's `slice.md` files link.
16. Commit the design when commits are on.

- Don't
  - Implement production behavior.
  - Write tests that assert private helpers or internal structure.
  - Write in **Changes** the code to insert; it names where the code changes, not how.
  - Render a diagram or look at a rendered image.

A done scope, which holds reported defects, is designed as one fix slice whose own folder's `slice.md` holds its **Contract** and **Changes**, and when the fix must alter a done slice's frozen test, **Changes** names that file.

### Contract example

```markdown
# Signed reports

## Contract
1. `report download <id>` writes the report bytes to stdout and exits 0.
2. An unknown id exits 2 with `error: no report <id>` on stderr and writes nothing to stdout.
3. `report audit` lists one line per download: `<time> <id> <user>`.

## Assumptions
- Probed: the storage client returns `None` for a missing key (`cargo test probe_missing_key`, observed `None`).
- Unprobed: report sizes above 2 GiB; the command refuses them with `error: report too large`.

## Slices
| Slug | Outcome | Component | Requirements | Depends on | Frozen tests | Review |
| --- | --- | --- | --- | --- | --- | --- |
| `download` | Users download a report by id. | `reports` | `reports.md§1` | | `tests/report_download.rs` | none |
| `audit` | Operators list downloads. | `reports` | `reports.md§2` | `download` | `tests/report_audit.rs` | required: exposes user names |

## Views
- `overview.puml` component (§1, §3): In what order do `download` and `audit` land, and which interface do they share?
```

### Slice example

```markdown
# Download reports

## Changes
- add `src/report/source.rs`: `ReportSource`, also used by `audit`.
- change `src/storage/client.rs`: `get` streams instead of buffering (§2).
- change `src/cli/report.rs`: `download` subcommand (§1, §3).
```

## 4. Views

1. For each question that the person at the design gate will ask and no clause answers at a glance, such as the order of calls, the states a record moves through, or what a screen shows, write a [view](../workflow/SKILL.md#common-terms) of the kind that answers it, never a `code` view by habit: a diagram with `write-diagram`, a screen with `write-mockup`, or an API specification with `write-contracts`.
2. Write PlantUML source only, or JSON for an `api` view, and declare each view in the **Views** section of its folder's `slice.md`.
3. When the plan has more than one slice, write `overview.puml` in the scope folder as a `component` view that names each slice by its slug, the interfaces they share, and their dependency order.
4. When a view of a slice is dense, split the slice, or keep it whole with a **Split assessment** item, as `write-diagram` shows.

## 5. Write a split

1. Group the required behavior into parts that each deliver observable behavior through a starting surface and can take one contract.
2. Give each part a unique slug, a capability title, a one-sentence outcome, and its requirement references, so that the parts together cover the scope's assignment exactly.
3. Order the parts by dependency.
4. In the scope's `slice.md`, fix the interfaces between the parts that more than one part relies on, and keep the **Assumptions** that the evidence quotes.
5. When the evidence is `contract_size`, keep the measured files in place; each part's design reuses or removes them.

- Don't
  - Write contracts or tests for the parts; each part is designed when it is next.

## 6. Propose the result

1. For a `FIT` design, read `get_test_commands` for the component of each planned leaf slice, and for each component whose state is `none`, `rejected`, or `needs-missing`, or that is `stale`, use `discover-tests` with the scope as the slice it serves, passing a rejection's note, so that an agent other than the implementer chooses the command.
2. Read the initiative's revision with `get_initiative`, and call `update_initiative` with one `propose_design` operation for the scope:
   - `FIT`: a `split` of the scope into its planned slices, their `set_dependencies` operations, and an `accept_design` operation per slice with its frozen tests, review recommendation, and `component`, which a repository without declared components leaves out; for a one-slice plan, only `accept_design` on the scope.
   - `SPLIT`: a `split` into the parts with the evidence, and their `set_dependencies` operations.
   - A done scope: one `add_fix` naming the scope with the defect ids it fixes and the fix slice's slug, title, outcome, and requirements, the fix slug's `set_dependencies` and `update_slice` when needed, and one `accept_design` of the fix slug.
3. When Prism refuses the proposal, fix the design and propose again; on `revision_conflict`, read the revision again, and on a refusal of the components declaration, such as `component_invalid`, or on `roadmap_requirements`, return `BLOCKED` with its message.
4. Read `testCommands` in the proposal's result, and when it lists a slice whose state is `needs-missing`, return `BLOCKED` naming each need in its `missing`; otherwise return `PROPOSED` with the scope's `slice.md` path, the failing test result from step 7 of section 3, and open questions, or `BLOCKED`, each question written as a [blocker](../workflow/SKILL.md#common-terms).

## 7. Revise a design

- When orchestration returns a design question, a failed design gate, an implementer's contract defect, or changed dependencies:
  1. Read the feedback, the current contract, and the frozen tests that orchestration put back in the work tree.
  2. Repeat the affected parts of sections 3 and 4 for the slices that have not finished, keeping the planned slices and their slugs; for newly approved requirements, add `set_requirements` on the scope and each not-started slice whose assignment changes, a `split` adding a part for requirements no unstarted slice takes, and `accept_design` again for each designed slice whose requirements change, and when the revision needs slices outside the scope, return `BLOCKED` with the slices it needs.
  3. Propose the result through section 6 with every unfinished slice of the scope.

A frozen test changes only through a revised design that orchestration accepts again, or through a fix slice whose **Changes** names it.
