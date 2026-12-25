---
title: Configure Prism
description: "Configure projects with .prism/workflow.yaml, convert Markdown configs, and manage personal settings on your machine."
---

# Configure Prism

## YAML configuration

A repository can keep its configuration in `.prism/workflow.yaml` instead of `.prism/workflow.md`.
When the checkout holds `.prism/workflow.yaml`, Prism reads only that file and reports `config_markdown_ignored` while a `.prism/workflow.md` sits beside it.
A checkout with only `.prism/workflow.md` keeps working as before, so nothing changes until a repository moves to YAML.

The file is one YAML mapping that starts with `schemaVersion: 1`:

```yaml
schemaVersion: 1
repository: api
store: git@github.com:you/prism-store.git
paths:
  plans: docs/plans
stack:
  testCommand: npm test
verification: |
  Run the API against the fixtures.
components:
  billing:
    folder: packages/billing
    testCommand: npm test
  shared:
    folder: packages/shared
sharedPaths: [package-lock.json]
```

Its keys are `repository`, `store`, `storeSync`, `paths` (`requirements`, `adrs`, `plans`, `features`, `roadmap`, `glossary`, `userGuide`, `productStrategy`), `stack` (`languages`, `testCommand`, `bddHarness`, `typecheck`, `lint`), `repositoryIntelligence.codenibCommand`, `verification`, `components`, `sharedPaths`, `runtimeDependencies`, `interaction`, `notes`, and `project`.
`project` holds the project-wide settings, `product` (`name`, `description`), `tracker` (`kind`, `address`, `labels`), `commits` (`scopes`, `notes`), `constraints`, and `runStatistics.collection`, and Prism reads it only when the file names no record store.
`tracker.kind` is `github`, `gitlab`, `jira`, `linear`, or `other`, and `tracker.address` is the https address of the project in that tracker, such as `https://github.com/acme/exports/issues`.
`tracker.labels` and `commits.scopes` are lists, such as `labels: [type:bug, area:exports]`.
A `tracker.system` text that an earlier Prism wrote still reads as a kind by its first word, such as `GitHub issues` as `github`, while the file holds no `tracker.kind`.
`verification` and `project.constraints` take any number of lines, and `interaction` records the repository's values of the [personal settings](#personal-settings) by their names, such as `reviewBrowser: external`.
Prism keeps a top-level key it does not know and lists it, but never reads it as a setting.

The file's JSON Schema ships with Prism at `dist/server/workflow/workflow-config.schema.json`, and every review app serves it at `<review URL>/schemas/workflow-config.schema.json`, which an editor can use to check the file as you type.
A file that is not valid YAML, is not a mapping, has no `schemaVersion`, or breaks the schema is refused with `config_invalid`, and another `schemaVersion` with `config_unsupported`, each naming the file, line, and column of the first problem, by every Prism tool that reads the configuration.

Agents read every setting through Prism's `get_project_settings` tool, which answers each setting's effective value, where a change of it is kept, and whether the value came from the file, the record store, or a default, whichever file gave it.
Each setting also carries its label and a one- or two-sentence description of what it is for.

## Where each setting is kept

Settings that name the code, its folders, its commands, and its store are code-bound and stay in the repository's `.prism/workflow.yaml`: the repository name, the record store and store sync, the paths, the stack, the CodeNib command, verification, components, shared paths, and runtime dependencies.
The product name and description, the tracker and its labels, the commit scopes and notes, the constraints, and run statistics are project-wide.
When the YAML configuration names a record store, Prism keeps the project-wide settings once in that store, for every repository and branch of the workspace, and store sync carries a change to every machine that shares the store.
A `project` key in such a file is ignored, and `get_project_settings` reports `project_settings_in_store`.
Without a store, each repository keeps its project-wide settings under `project` in its own file.
A Markdown configuration keeps reading its project-wide settings from `.prism/workflow.md`, whatever the store holds.

## Change a setting

Ask the agent to change a setting, and it uses Prism's `update_project_settings` tool, which writes each setting where it is kept and applies all of a request's changes or none.
A code-bound change rewrites only the bytes of that value in `.prism/workflow.yaml`, so your comments, spacing, key order, quoting, and keys Prism does not know stay as you wrote them, and the change stays uncommitted for you to review and commit.
A checkout without a configuration gets a new `.prism/workflow.yaml` that starts with `schemaVersion: 1`.
A project-wide change goes to the record store, which records each change's key, the value before and after, the time, and whether an agent or the review app made it.
Setting a value to null clears it, so its default applies.
A list setting takes a list, or a text that Prism splits at commas and line breaks, so `api, web` sets the scopes `api` and `web`, and the empty list clears it.

Prism refuses a change, and writes nothing, when:

- the settings changed since the agent read them (`settings_changed`), so it reads them again first;
- the key is not a setting (`setting_unknown`);
- the value breaks a rule (`setting_invalid`), such as a line break in a one-line setting, an issue label or commit scope that is empty, longer than 100 characters, padded with spaces, or listed twice (`list_item`), a tracker address that is not an https address of a project in the chosen tracker or has no tracker chosen (`tracker_address`), an absolute path or one that leaves the project, a repository or component name outside the name form, a store address that carries a user name, password, or token, or components that overlap, depend on an unknown component, or depend on each other in a cycle;
- the configuration is still `.prism/workflow.md` (`conversion_required`), which you [convert](#convert-a-markdown-configuration) first;
- the value, or the mapping that would hold a new key, is written in flow style, behind an anchor or alias, or with a tag (`config_edit_unsupported`), which you change by hand.

## Convert a Markdown configuration

A checkout whose configuration is still `.prism/workflow.md` converts it to `.prism/workflow.yaml` only when you ask for it, and then the agent calls `update_project_settings` with `{ op: "convert" }`.
Before that, `get_project_settings` answers the conversion's preview without writing anything: the keys it would write to the file, the keys it would write to the record store, the personal settings you would adopt, and how many notes entries it would keep.

A conversion moves each line of `.prism/workflow.md` to one place:

- every code-bound setting the file gives a value goes to `.prism/workflow.yaml`, which starts with `schemaVersion: 1`;
- each project-wide setting goes to the record store when the configuration names one and the store holds no value for it yet, and under `project` in the file when it names none;
- when the store already holds another value for a project-wide setting, the store keeps its value, and the repository's line is kept in `notes` under the section `<Section> (this repository's value before conversion)`;
- the `## Interaction` lines that record one of your personal settings are copied under `interaction` in the file, and you adopt them as your own, as a read of the project's personal settings does;
- the `## Tracker` `System` line becomes the tracker's kind by its first word, and a `System` line that says more than a tracker's name, such as `GitHub issues plus a spreadsheet`, is also kept word for word in `notes` under `Tracker`, while the `Labels` and `## Commits` `Scopes` lines become lists split at commas;
- every other non-blank line, such as prose, a heading above the first section, a section Prism does not read, a label it does not know, or a value it cannot read, is kept word for word in `notes`, one entry per section in the order the file holds them.

The conversion then removes `.prism/workflow.md` and leaves both changes uncommitted, so you review and commit them yourself.
Every setting keeps the value it had, apart from a project-wide setting whose different value the store kept.
A `## Components` section that Prism refuses, such as two components whose folders overlap, refuses the conversion with that component refusal, and nothing is written.

## Personal settings

Four settings belong to you rather than to a project, and apply to every project and to both Claude Code and Codex on this machine:

| Setting | Values | Default |
|---|---|---|
| `interactionStyle` | `structured` asks with the host's question prompt, and `plain-text` with numbered options in the message | `structured` |
| `reviewBrowser` | `auto`, `internal`, or `external`, as [Review app](../review-app/index.md#choose-the-browser) explains | `auto` |
| `reviewBrowserOnStart` | `on` opens the review browser when a session starts, and `off` does not | `on` |
| `sessionOffer` | `ask` offers Prism at the start of a new conversation, and `off` does not | `ask` |

Prism keeps them in `personal-settings.json` in its [application folder](../shared-records/setup-and-sync.md#application-folder), beside the machine's checkout list, and never in a project, a repository's configuration, or a record store, so a change reaches no one else.
Ask the agent to change one, or answer setup's Interaction question, and it saves your answer with Prism's `update_personal_settings` tool; agents read them with `get_personal_settings`.

A project set up by an earlier Prism may still record these values under `## Interaction` in `.prism/workflow.md`, as `- Interaction style:`, `- Review browser:`, `- Review browser on start:`, and `- Session offer:` lines.
While you have no value of your own for a setting, Prism uses the project's line, and the first session or tool call for that project adopts it as your own, marked with the checkout it came from, so from then on it applies to every project and a later change to that line no longer does.
A value of your own always wins over a project's line.
The environment variables `PRISM_SESSION_OFFER=off` and `PRISM_REVIEW_BROWSER_ON_START=off` still turn the offer and the review browser at start off for every process that has them, whatever your settings say.

## Personal server settings

`personal-settings.json` also holds the personal server's own settings under `server`, where `drainSeconds` sets how long a stopping server waits for the calls and hooks in progress, and `move` sets whether a move to a newer installed release ends the gate waits in progress, `end-waits`, or waits until none runs, `when-idle`, as [Personal server, logs, and security](../reference/personal-server.md) describes.
You edit `server` by hand: Prism only reads it, a change of your other settings keeps it, and it never holds a credential.
Prism writes the file readable only by its owner, and leaves a file it cannot parse, or one with a `schemaVersion` it does not know, as it is, reporting `settings_unreadable` or `settings_unsupported`, using the repository's values and the defaults, and refusing changes until the file is fixed or removed.
