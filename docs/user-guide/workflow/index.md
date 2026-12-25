---
title: Workflow
description: "Overview of Prism's workflow stages, slice tree, and managed project records."
---

# Workflow

Prism delivers an initiative as a tree of slices.
Each slice is designed when it is next, implemented in fresh agent sessions against frozen acceptance tests, and verified by running your tests.

## Stages

| Stage | Skill | Result |
|---|---|---|
| Shape | `prism:ideate` | A roadmap entry shaped through your answers into Approved EARS requirement files and Draft ADRs, then confirmed ready, or merged, split, or killed |
| Triage a bug | `prism:triage` | A reproduction and the Approved requirements it breaks, with a defect on the done slice of an unshipped initiative or a roadmap entry, or a hand-off to ideate |
| Run an initiative | `prism:orchestrate` | One root slice, then each slice in turn |
| Design | `prism:design` | A frozen contract, probed assumptions, and failing acceptance tests, or a split into child slices |
| Implement | `prism:implement` | Working code for one step of a designed slice, committed |
| Verify | the Prism server | A recorded run of the slice's discovered test command |
| Review | `prism:review` | Independent findings on a verified slice whose design asks for review |
| Refactor | `prism:refactor` | Relationship analysis, a desired model, and proposed or verified behavior-preserving changes |

## Slices and records

The roadmap owns each initiative's name, intent, priority, and Approved requirement links.
When those inputs are missing, orchestration runs `ideate` first.

The MCP server owns the roadmap and initiative records, and agents change them only through its tools.
It validates requirement coverage and the slice dependency graph on every write, and refuses to mark a slice done without a passing completion gate.
Initiative progress on the roadmap is derived from the initiative records.
Each slice folder keeps the slice design in `slice.md`, and a recovery note when a run pauses.
In a project with a record store, slice folders, requirements, ADRs, the glossary, and the roadmap view live in the store, as [Artifacts, scopes, and notes in the store](../shared-records/store-artifacts.md) describes.
A short resume note records settings, active work, pending questions, next actions, and evidence paths, so an interrupted initiative resumes where it stopped.

Requirements preserve intent, ADRs preserve decisions, and feature files preserve acceptance examples.
Tests and consumed contracts enforce behavior, and code supplies implementation details.

## In this section

- [Shaping and design](shaping-and-design.md): shape work items, resolve readiness/merge/split/kill gates, and design contracts and slices.
- [Verification and review](verification-and-review.md): discover test commands, allow sandbox exits, enforce component boundaries, and handle review loop decisions.
- [Components and dependents](components-and-dependents.md): declare components, review proposals, and run dependent tests before shipping.
- [Shipping and history](shipping-and-history.md): pass ship prerequisites, approve correctness reviews, accept ADRs, and preserve shipped history.
- [Defects and refactoring](defects-and-refactoring.md): triage defects, fix unshipped or shipped work, and run conceptual refactoring analysis.
- [Autonomy and questions](autonomy-and-questions.md): configure autonomy levels, track how questions end, answer in conversation, and propagate browser changes.
- [Artifacts and formats](artifacts-and-formats.md): understand artifact formats, `check_artifacts`, reported findings, and format migrations.
