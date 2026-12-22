---
title: Upgrading and migrations
description: "Notes on upgrading to managed records in 0.10.0, migrating older setups, converting configs to YAML, and store or server upgrades."
---

# Upgrading and migrations

## Upgrading to managed records (0.10.0)

Prism 0.10.0 changed how Prism stores the roadmap and each initiative's slice graph.
Agents change both only through MCP tools, and the review browser navigates by them.

### What changed

- The roadmap is a managed record, and the configured roadmap file becomes its generated view.
- Each initiative's slice graph is a managed record, with a generated `initiative.md` in the initiative's plans folder.
- `map.puml` and `roadmap.puml` are no longer written or read as the source of truth.
- The `write-map` skill is removed; orchestration applies splits, dependencies, and slice status through the initiative record.
- `slice.md` keeps only the design narrative, because the record owns titles, outcomes, and requirement assignments.
- The initiative directory is the root slice folder, and every other slice folder sits directly under it.
- Questions that wait on you are recorded, and the review browser opens on Attention, where you can answer them.

### What migrates by itself

The next `orchestrate` run for an initiative with a `map.puml` and no initiative record imports the map into the record.
The import keeps slugs, titles, statuses, dependencies, and requirement assignments, and takes each outcome from the slice's `slice.md`.

### What needs you

An existing roadmap migrates through `prism:setup`.
The agent proposes the record from your roadmap files, and you confirm it before anything is written.
A hand-written `roadmap.md` is replaced by the generated view only after that confirmation.
Older diagram files stay in place until you delete them.

### Records under .prism

Prism now keeps every machine record in the project's `.prism` directory, beside `workflow.yaml` or `workflow.md`:

```text
.prism/
  roadmap.json
  initiatives/<initiative>/initiative.json
  initiatives/<initiative>/state.json
  initiatives/<initiative>/slices/<slice>/review.json
  initiatives/<initiative>/slices/<slice>/change-map.json
```

Slice narratives, diagrams, recovery notes, and the generated `roadmap.md`, `initiative.md`, and `review.md` stay in the configured paths, because those are what people read.
Reading records changes nothing: Prism and the review browser read each record from the earlier layout until something writes one.
The first time Prism writes a record, it moves every record from the earlier layout for all initiatives at once, including a change map that an earlier version wrote, where a `concept-delta.json` becomes `change-map.json`.
Prism no longer writes change maps, but it keeps the ones it moves.
The move keeps each file's bytes, so open reviews and accepted gates stay valid.
The result of the tool call that moved them lists the moved files, so you can commit the move on its own, apart from the task's changes.
If both locations hold different versions of one record, Prism keeps both and uses the one under `.prism`; compare them and delete the older copy yourself.
Prism also writes `.prism/.gitattributes`, which marks records as generated so GitHub and GitLab collapse them in pull request diffs, and `.prism/.gitignore` for transient lock files.
MCP tools now take `initiative` and `slice` identifiers instead of record paths, so a script that passed `statePath`, `reviewPath`, or `deltaPath` needs the identifiers instead.

## Migrating an older setup

Prism no longer reads `.claude/workflow-config.md`, and `prism:setup` migrates its values into the project's settings without changing the old file.
On resume, orchestration imports a legacy `map.puml` into the initiative record.
`prism:setup` proposes a roadmap record from a legacy roadmap and replaces the hand-written roadmap Markdown only after you accept it.
An initiative that the legacy roadmap lists as shipped is recorded as shipped before Prism, without the ship gate, since it has no slices or verification runs to confirm, and the setup report names each one.
The roadmap shows it as shipped before Prism, and its plan documents stay unchanged.

## Converting the configuration to YAML

A repository's configuration can move from `.prism/workflow.md` to `.prism/workflow.yaml`, and nothing changes until you ask for that conversion.
The conversion writes the code-bound settings to `.prism/workflow.yaml`, the project-wide settings to the record store or, without a store, under `project` in the file, and your `## Interaction` values to your own personal settings, and keeps every line it cannot map in the file's `notes`.
It removes `.prism/workflow.md` and commits nothing, and [Convert a Markdown configuration](../getting-started/configuration.md#convert-a-markdown-configuration) says where each line goes.

## Store and server upgrades across releases

- Prism 0.20 and earlier named each remote store clone after the URL spelling instead of its normalized identity, so an HTTPS and an SSH spelling of one store had a clone each.
  On the first record access, a clone that Prism 0.20 named for the configured spelling moves to its new folder under `stores/<id>` with any commit it has not pushed yet, when its origin names the same store and no clone is at the new folder yet.
  A clone already at the new folder is used as before, and the old folder stays untouched, so move any unpushed commit from it yourself before you delete it.
  While a sync of the old clone is running, or when the move fails, for example because another program has a file open in that folder, the access is refused with `store_unavailable` naming the old folder, Prism makes no new clone, and the next access tries the move again.
- A clone that Prism 0.16 made under a host's plugin data directory moves to the [application folder](../shared-records/setup-and-sync.md#application-folder) on the first record access in the same way, and is copied instead when the two folders sit on different file systems.
  When that move or copy fails, or a sync of the old clone is running, the access is refused with `store_unavailable` naming the old folder, Prism makes no new clone, the old clone keeps its files and commits, and the next access tries again.
- A personal Prism server of release 0.41.0 or earlier names the restart command as `<plugin folder>/bin/prism`, which a plugin of a later release no longer has, so run `node "<plugin folder>/dist/server/cli.mjs" restart-server` in its place.

## Answering in the browser and tool timeouts

Attention lists every recorded question with the artifacts to inspect, including read-only source files.
In Claude Code the agent waits for your browser answer in a background tool call and resumes on its own.
The wait needs a tool timeout longer than Claude Code's background handoff, so Prism's plugin gives its server its own tool timeout of about 27 hours, which takes the place of `MCP_TOOL_TIMEOUT`, including the one-minute value that cloud sessions set.
Elsewhere, or when the wait cannot run in the background, send any message after answering, and the agent receives the answer with it.
Only a tab that Prism opened can answer; a tab opened from a review URL that an agent printed can only read, as [Which tabs can make changes](../review-app/settings-and-harnesses.md#which-tabs-can-make-changes) explains.
