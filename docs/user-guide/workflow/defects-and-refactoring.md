---
title: Defects and refactoring
description: "Triage bugs into existing or new initiatives, and run conceptual refactoring analysis."
---

# Defects and refactoring

## Triaging defects

`prism:triage` reproduces a reported defect, finds the Approved requirements it breaks, and routes the fix by where the broken work lies.
A defect in done work of an initiative that has not shipped joins that initiative: triage reports it on the done slice with `report_defect` and returns the initiative, the slice, and the defect id, and orchestration designs and runs the fix slice before the initiative ships.
A defect in a shipped initiative's work becomes a new initiative whose `corrects` names the shipped initiative and each slice whose work the fix corrects.
Any other defect becomes a new initiative with the broken requirements, and a report that no Approved requirement covers goes to `prism:ideate`.
Triage, design, implementation, and review sessions take current intent only from Approved requirements, Accepted ADRs, the glossary, and feature files, and cite a shipped initiative's contracts, slice documents, frozen tests, and reviews only as history.

## Fixing defects in an unshipped initiative

A defect in a done slice of an initiative that has not shipped is fixed inside that initiative as new work.
Report it with `update_initiative` `report_defect` `{ slug, requirements, summary }` on the done slice, which records it as `d1`, `d2`, and so on, and refuses a slice that is not done with `validation_failed`.
The done slice stays done, and its status, accepted design, frozen tests, verification runs, and review are unchanged.
`set_status` refuses to set a done slice to another status with `slice_done`.
Design claims the done slice with `claim` and proposes one fix slice with `propose_design`: one `add_fix` `{ slug, defects, fix: { slug, title, outcome, requirements } }` naming the done slice, optional `set_dependencies` and `update_slice` on the fix slug, and one `accept_design` of the fix slug.
Prism refuses any other operation on a done scope, a defect the slice does not hold or that another fix slice already fixes, and a slug already in use, all with `validation_failed`.
Accepting the proposal adds the fix as a new `not-started` slice below the done slice, with `fixes: { slice, defects }`, and its `slice.md` sits in its own folder under the initiative's plans folder.
A fix slice is a leaf of the initiative: it counts toward progress, it cannot split, it starts only when the done slice's dependencies and those of its ancestors are done, and slices that depend on the done slice wait for it.
`get_initiative` lists each fix slice under the done slice in `derived.children` and in `derived.fixes`, and lists each defect whose fix is missing or not done under `derived.unfinishedFixes` as `{ slice, defect, fix, status }`.
While any is listed, `readyToShip` is `false`, `get_roadmap` reports a `fixes_unfinished` diagnostic, and ship refuses with `fixes_unfinished`, naming each one.

## Fixing defects in a shipped initiative

A fix to the work of a shipped initiative is a new initiative, because a shipped initiative's state is history.
Add it with `update_roadmap` `add_initiative`, or later with `update_initiative`, and give it `corrects: { initiative, slices }` with the shipped initiative and each of its slices whose work the fix corrects.
The roadmap Markdown shows it on the new entry as ``Corrects `reports`: `download`, `audit`.``
Prism refuses `corrects` with `validation_failed` for an initiative that has not shipped, an unknown initiative, the entry's own id, an empty `slices` list, and a slice that the shipped initiative's record does not hold, which is every slice when that record is missing.
Fix done work of an initiative that has not shipped inside that initiative instead, by reporting the defect on the done slice with `report_defect`, as described above.
Every read of the shipped initiative that carries `shippedHistory` lists the initiatives that correct it under `laterFixes`, each as `{ initiative, title, state, slices }` with its current lifecycle state, in roadmap order.

## Refactoring

Use `prism:refactor` when existing artifacts need a simpler conceptual structure.
The capability applies to code, skills, specifications, documentation, configuration, workflow definitions, policies, schemas, and other structured artifacts.

Example requests:

```text
Analyze the repository for overlapping retry policies and rank candidates for investigation.
Refactor the validation rules in this skill while preserving their conditions and authority.
Check whether existing configuration concepts can satisfy this requirement before adding another option.
```

Analysis requests return recommendations without editing target artifacts.
Transformation requests permit changes within the requested scope and preserve observable behavior by default.
A standalone invocation does not require an initiative or workflow setup.

## Conceptual analysis and complexity evidence

Prism uses [repository intelligence](../code-intelligence/index.md) to find candidates, then checks their contracts, dependencies, state, ownership, and other available evidence.
Similarity identifies candidates.
It does not prove equivalence or justify a shared abstraction.
When semantic discovery is unavailable, the result identifies that limitation and uses available evidence.
Managed slices retain their existing semantic evidence and review requirements.

The result explains the investigated concepts, evidence, relationship, desired model, transformation, behavior impact, equivalence checks, complexity changes, uncertainty, and required decisions.
It can recommend keeping concepts distinct or making no change.
For text and declarations, Prism considers reconstructing the affected content from its current obligations.

Complexity evidence keeps dimensions separate.
Measurements use available deterministic tools, while unknown dimensions and qualitative judgments remain explicit.
A new abstraction can increase concept count while reducing duplicated knowledge and required caller knowledge.
No single count establishes improvement.

Design uses the same analysis to choose existing or new concepts for required behavior.
Implementation uses it within the accepted design, and review checks conceptual improvement and behavior preservation.
If an improvement requires a behavior, requirement, or architectural decision outside the invocation's authority, Prism returns that decision to the caller.
