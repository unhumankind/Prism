---
name: setup
description: "Set up, amend, or migrate Prism for a project by interviewing the person about project kind, stack, shared store and workspace, components, tracker, and interaction, then recording the settings with Prism's settings tools. Use when a project has no Prism configuration, when a Prism tool or skill reports a missing, placeholder, or earlier-version setting or record, or when the person adds a lint or BDD tool or another repository."
sdm: "0.3"
---

# Set up Prism

Setup owns the [project settings](../workflow/SKILL.md#common-terms): other skills report a change they need, and setup asks the person and writes it with `update_project_settings`.
Setup never asks for a test command, because `discover-tests` finds each component's command in a session other than its implementer's and the person confirms it or autonomy decides it, as its [test command record](../workflow/SKILL.md#common-terms) shows.
Configured paths resolve from the project root.

## 1. Choose the entry

- **Onboard** when `get_project_settings` answers `format` `none`.
- **Migrate** when `get_project_settings` answers a `conversion` preview, or when `.claude/workflow-config.md`, a hand-written roadmap without a roadmap record, or a Prism refusal names configuration or records from an earlier Prism.
- **Amend** when the person or another skill names a change, such as a new tool, a missing `repository` name, or another repository.

Onboarding covers every topic in the interview, while migration and amendment cover only the topics their change touches.

## 2. Interview the person

1. Read the project's settings with `get_project_settings`, and applicable project instructions, package manifests, `.claude/workflow-config.md`, and common documentation paths, without reading application source.
2. Ask one topic per round, with each discovered value filled in and a recommended answer, so that the person mostly confirms.
3. Use the host's structured question tool when `get_personal_settings` answers `interactionStyle` `structured` and the tool is available, and numbered options in the message otherwise, following the [workflow gate rules](../workflow/SKILL.md#supporting-procedures).
4. When you run as a child agent that cannot ask the person, return `BLOCKED` with each open topic as a [blocker](../workflow/SKILL.md#common-terms), and continue from the answers that the next run receives.

| Topic | What to settle |
| --- | --- |
| Project kind | Greenfield, with no source or tests yet, or brownfield; and whether the work spans several packages or repositories. |
| Stack | Languages, BDD harness, typecheck, and lint or format command and whether it writes changes. |
| Verification | How to exercise the product and prove a change, and the commands that write changes. |
| Workspace | Whether records live in a store shared with other checkouts or repositories; with a store, its `store` address, this repository's `repository` name, `storeSync`, and a workspace name, and that the first Prism call moves the checkout's tracked requirements, ADRs, plans, glossary, and roadmap view into the store as [store artifacts](../workflow/SKILL.md#common-terms). |
| Components | The packages the person declares as [components](../workflow/SKILL.md#common-terms), each with its folder. |
| Tracker and commits | The tracker, its labels, commit scopes, and conventions; for GitHub, whether the repository has a GitHub remote and `gh` is available. |
| Interaction | The person's [personal settings](../workflow/SKILL.md#common-terms) `interactionStyle`, `reviewBrowser`, `reviewBrowserOnStart`, and `sessionOffer`. |
| Constraints | Project prohibitions and sign-off requirements. |
| Repository intelligence | `repositoryIntelligence.codenibCommand`: an absolute executable path when CodeNib is outside the Prism process `PATH`, otherwise null. |

- When the topic is Components, call `get_roadmap` and read its `components`:
  - When `components.proposal` is present, show the person this [component proposal](../workflow/SKILL.md#common-terms): its `markdown` block, its `skipped` manifests, and, when present, its `problem`, the refusal the block meets until it changes.
  - When the person approves it, use its `components` and `sharedPaths`, with the changes the person asks for, as the `components` and `sharedPaths` settings.
  - When there is no proposal, declare as components only the packages the person agrees to, as in the components example.
- When the topic is Interaction, recommend the values that `get_personal_settings` answers, and record the person's answers with `update_personal_settings`.
- When the topic is Workspace and the person sets a workspace name, record it with `update_roadmap` and a `set_workspace_name` operation, and keep a name the store already has unless the person changes it, because every repository on the store shares it.

`interactionStyle` defaults to `structured`, and `plain-text` presents the same choices as numbered options in the message body.
`reviewBrowser` defaults to `auto`, selecting the internal browser on desktop and the system browser in CLI sessions; `internal` and `external` select those browsers explicitly.
`reviewBrowserOnStart` defaults to `on`, opening the review browser when a session starts, and `off` leaves it closed.
`sessionOffer` defaults to `ask`, so a new conversation offers Prism for work that changes documented intent, and `off` stops the offer.
A missing BDD harness uses `none`, making feature files specification-only.

- Don't
  - Set `components`, `sharedPaths`, `store`, or `repository` to a value that the person has not approved.

## 3. Write the settings

1. When `get_project_settings` answers a `conversion` preview, convert first:
   1. Tell the person in words what the conversion moves: the settings its `repository` and `store` lists name, the `personal` settings they adopt as their own, and the number of `notes` entries that keep the lines it cannot map.
   2. When the person agrees, call `update_project_settings` with the `revision` last read and the one operation `{ "op": "convert" }`.
   3. When the person declines, write nothing, and report that no setting can change until the configuration converts.
2. When migrating `.claude/workflow-config.md`, convert project-root paths such as `/docs/ADRs/` to `docs/ADRs` and keep other values without reinterpretation.
3. Call `update_project_settings` with the `revision` that the last settings answer gave and one `set` operation for each settled code-bound setting, `store` among them, by its key, with null for an unavailable value except the BDD harness value `none`, and with configured paths that are [portable names](../workflow/SKILL.md#common-terms).
4. Read the settings again, then call `update_project_settings` with one `set` operation for each settled project-wide setting, so each goes where the settings now keep it.
5. When a call refuses with `settings_changed`, read the settings again and repeat it, and when it refuses with `setting_invalid`, show the person its rule and ask the topic again.
6. When migrating or amending, keep each existing `Test command` line unchanged, whether `stack.testCommand` or a component's `testCommand`, since it stays its component's configured command until a discovered command replaces it, and set no new one.

```json
{
  "expectedRevision": { "repository": null, "store": null },
  "operations": [
    { "op": "set", "key": "stack.bddHarness", "value": "none" },
    { "op": "set", "key": "components", "value": [
      { "name": "billing", "folder": "packages/billing" },
      { "name": "shared", "folder": "packages/shared" }
    ] },
    { "op": "set", "key": "sharedPaths", "value": ["bun.lock"] }
  ]
}
```

`get_project_settings` lists every setting by its key, label, and where a change of it is kept.
Each component is a lowercase name and its project-relative folder.
A component's folder may lie inside another component's folder, and each file belongs to the innermost component whose folder holds it.
A component declares no dependencies, because Prism works them out itself, and a save of the components removes any that the file lists.
Files outside every declared folder belong to the root component.
Any slice may change a file under a shared path.

## 4. Create missing documentation

1. Create missing configured documentation directories, including parent directories for configured files, except the requirements, ADR, plans, glossary, and roadmap paths of a project with a store, which hold store artifacts.
2. If the glossary is absent, create it as the title and purpose of the [glossary format](../workflow/references/glossary-format.md), through `update_artifact` in a project with a store.
3. If the roadmap record is absent and no legacy roadmap exists, create it by calling `update_roadmap` with `expectedRevision: null` and the product purpose as what the roadmap serves.
4. If a legacy roadmap or sibling `roadmap.puml` exists without a roadmap record:
   1. Map each legacy initiative to an identifier that matches its plans folder, its band, its required initiatives, its rationale, and its open questions.
   2. Map `shipped` initiatives to `record_legacy_ship` operations, which record them as shipped before Prism without the ship gate, and `superseded` initiatives to `supersede` operations.
   3. Present the proposed record and every statement that does not map, and wait for user acceptance.
   4. Call `update_roadmap` with `expectedRevision: null`, the accepted operations, and `replace_hand_written_projection`.
5. Add a purpose README to each newly created requirements, ADR, feature, and user-guide directory.

Existing documentation remains unchanged.
Plans hold each slice's design document and recovery notes, with no seed file.

## 5. Report readiness

1. Report the changed settings and paths, that a change in the repository waits uncommitted for the person, and whether Prism can work in the project now: whether a store answers `get_roadmap`, and, in Codex, that the person must trust Prism's hooks through `/hooks` before gate answers and run totals work.
2. For a migration, name each initiative recorded as shipped before Prism without the ship gate, and explain that Prism no longer reads the legacy file and the person may remove it after review.
3. Point to `workflow`.

This skill does not commit its changes.
