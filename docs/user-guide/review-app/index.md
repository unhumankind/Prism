---
title: Review app
description: "Open the local review browser, choose internal or external browsers, and understand how live pages stay current."
---

# Review app

The review browser shows a project's Prism artifacts and renders their diagrams locally.
Agents open it for design and correctness reviews, and you can answer recorded questions in it.

## Open the review app

Prism opens the browser when a design waits for your approval or a question waits for your answer.
Repeated viewer requests update that session instead of opening another browser tab.
To open it yourself, run Prism's `open` skill in your agent: type `/prism:open` in Claude Code, or `$` and choose `open` from Prism in Codex.
Any other agent opens it when you ask it to open Prism.
Name an artifact after the command, such as `/prism:open docs/requirements/reports.md`, to open it as a tab.

The browser opens on Attention, or on the artifact you name, and later visits restore the tabs you left open.
Without an agent, run `node "<plugin folder>/dist/server/cli.mjs" review` in the project, or `node dist/server/cli.mjs review` from a Prism checkout.

## Choose the browser

Your [personal setting](../getting-started/configuration.md#personal-settings) `reviewBrowser` chooses the browser, and its default `auto` uses the internal browser in desktop sessions and the system browser in CLI sessions.
Set it to `internal` or `external` to override this choice.
The agent opens the internal browser on a review URL that carries no grant, so that tab can only read, as [Which tabs can make changes](settings-and-harnesses.md#which-tabs-can-make-changes) explains.
Answer in a tab that can make changes instead: run `/prism:open` or ask the agent to present the review, which opens the system browser, on this or any machine that shares the records.
The agent records an answer you give in the conversation only where no review app is reachable, as [Answering in the conversation](../workflow/autonomy-and-questions.md#answering-in-the-conversation) explains.
When the selected browser is unavailable, Prism presents the URL and source artifacts.

## How the page stays current

The review app keeps each page it has built until a file that the page reads changes, so an open tab that nothing changes costs almost nothing.
It watches the record store, the checkout's `.prism` folder, and the artifact paths in `.prism/workflow.yaml` or `.prism/workflow.md`, and a change that an agent or a store sync makes there, or an edit by hand in the checkout, shows in an open tab within about a second.
A file that you add, edit, or remove by hand in the record store's own folder is sure to show in every view only after the next store sync that changes that file, or after the review app restarts, because Prism keeps what it read of the store until a Prism write or sync changes it.
On Windows, where a watched folder could not be deleted or renamed, and on a file system that reports no changes made elsewhere, such as a network drive on macOS or Linux or a Windows folder opened from WSL, the review app compares the folders' times at each read instead, so a file that is added, removed, or replaced shows at once, and an edit made in place shows within 5 seconds.
Anywhere else it also checks every 30 seconds for a change that a watcher missed.
The store's details, which the store button in the status bar opens, say under **Outside changes** whether such changes show at once, and list each folder that Prism checks instead of watching, with the reason.
A tab connected to the review app reads the checkout's other files and the store's sync status every 5 seconds, and every 1.5 seconds while its connection is down.

### Changes made outside Prism

With a record store outside the checkout, the store's details hold a section **Changes made outside Prism**.
It lists each store file that differs on disk without a change that Prism made on this machine, as changed, added, or removed, which the next sync gives the branch's version, with a **Keep as this machine's change** button that takes the file as it is on disk.
Below them it lists the copies that syncs set aside, newest first with when each was saved, each with a **Take back** button that writes the copy over its file and takes it so.
An entry leaves the list once taken, the store syncs soon after, and only a tab that Prism opened can take one, as `prism take-hand-change` does from a terminal, which [Shared records](../shared-records/setup-and-sync.md#take-a-change-made-by-hand) describes.
`GET ./api/store/hand-changes` answers `{ differences: [{ path, change }], setAside: [{ path, savedAs, at }] }`, and `POST ./api/store/hand-changes` with `{ files: [path, ...] }` or `{ savedAs }` and the tab's write session answers `{ taken }`; it answers 403 `write_forbidden` without a write session, 400 `not_a_store_file` or `saved_copy_unknown` with the path, and 409 `store_format_newer`, each changing nothing.

### Older Prism writers

With a record store outside the checkout, the store's details also hold a section **Older Prism writers**.
It lists the name, email, and last write time of each Git author who last wrote the store with a Prism release that does not record its own writes.
While the store is not raised, **Stop older releases from writing…** asks `Raise the store format?` and says `Prism releases that do not record their own writes can no longer write this store. Sessions that still run such a release keep reading it but can no longer change it.`
**Raise the store format** raises the store to format 2 for the list that the question shows, and **Cancel** changes nothing.
When the list changed in the meantime, the question shows the new list and waits for you to confirm again.
Once raised, the section says `Format 2: only Prism releases that record their own writes change this store.`
Only a tab that Prism opened can raise the format, and [Shared records](../shared-records/collaboration-and-conflicts.md#stop-older-releases-from-writing) describes what the raise changes.

## In this section

- [Navigation and layout](navigation-and-layout.md): themes, Settings sections, left-rail places, tabs, and the Agents menu.
- [Attention](attention.md): answer questions and approvals, choose continuation targets, filter findings, and handle format migrations.
- [Roadmap, initiatives, and slices](roadmap-and-slices.md): inspect boards, slice tabs, design views, verified files, review ledgers, and run totals.
- [Documents, diagrams, and notes](documents-and-notes.md): render diagrams, compare changes since acceptance, and write block-level notes.
- [Workspaces and the Code place](workspaces-and-code.md): switch workspaces, filter scopes, use the Jump palette, inspect branches, and add or remove workspaces.
- [Settings and harness plugins](settings-and-harnesses.md): understand writable tabs, change initiative or workspace settings, and align harness plugins.
- [Launched sessions and the Agents page](launched-sessions.md): launch initiatives, confirm permission requests, monitor the Agents page, and control runs.
- [ACP coding agents](acp-agents.md): configure `acp-agents.json`, browse the ACP registry, and install or remove agents.

For shared server lifecycle, logging, and HTTP API details, see [Personal server, logs, and security](../reference/personal-server.md) and [Review app API and launch invocations](../reference/review-app-api.md).
