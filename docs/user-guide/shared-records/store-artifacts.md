---
title: Artifacts, scopes, and notes in the store
description: "Organize requirements, ADRs, plans, and glossaries by scope, read and update them safely, add notes, and manage status gates."
---

# Artifacts, scopes, and notes in the store

In a project whose configuration names a record store, the files under the configured `Requirements`, `ADRs`, and `Plans` folders and at the `Glossary` and `Roadmap` paths live in the store instead of the checkout.
They include requirements, ADRs, slice designs, diagrams, recovery notes, and the generated `initiative.md`, `review.md`, and roadmap views.
Feature files and the user guide stay in the checkout, also when their configured folders lie inside one of those folders.
In a project without a record store, all of these files stay in the checkout, and agents edit them there as before.

## Scopes

Each file in the store belongs to a scope: the whole workspace, one repository, or one component of a repository, labeled `workspace`, `<repository>`, or `<repository>/<component>`.
A checkout sees the workspace's files, its own repository's files, and the files of its repository's components, and the review browser shows each file's scope.
A repository's components are the ones its configuration declares, each with a folder and a test command and no dependencies, and a component nested inside another's folder is a scope of its own, as [Components and dependents](../workflow/components-and-dependents.md) describes.
The **Edit component** dialog of the review browser's workspace settings shows the dependencies Prism derives for a component as a read-only **Depends on** list, as [Workspace settings](../review-app/settings-and-harnesses.md#workspace-settings) describes.
A new file takes the scope that the agent names, else the scope that holds the nearest folder above it, else the workspace scope.
An agent moves a file to another scope with the `move_scope` operation of `update_artifact`, which takes its status, comments, and notes with it.
Two scopes can hold a file at the same path, such as `docs/ADRs/storage.md` in the workspace and in a repository; the agent then names the scope it means, and a read or change without one is refused with `artifact_ambiguous`, which lists both scopes.

## Reading and changing store artifacts

Agents read these files with the `get_artifact` tool and change them with `update_artifact`, by their path in the project, never by editing files in the checkout.
Ask an agent for a change to one of them, or write a note on it in the review browser, rather than editing the store's copy yourself.
A read returns the file's text in pages of at most 2000 lines and 64 KiB, with its scope, its version, its comments from the review browser, its blocks and notes, whether it changed since a person last accepted it, and, for a requirement or ADR, its recorded status and your latest answer to its approval.
Without a path, or with a folder, `get_artifact` lists the files that the checkout sees there.
One update writes, edits, removes, or moves up to 50 files, each against the version that the agent last read, so a change that someone else made in the meantime refuses the whole update with `version_conflict` and changes nothing.
A write or edit that would leave a requirement file, ADR, or glossary breaking its format refuses the whole update with `artifact_nonconforming` and changes nothing, as [Writes that break a format](../workflow/artifacts-and-formats.md#writes-that-break-a-format) describes.
A file holds at most 1 MiB of UTF-8 text, and a larger one is refused with `artifact_too_large`.
A name below a configured folder begins with an ASCII letter or digit, holds only ASCII letters, digits, `.`, `_`, and `-`, does not end in `.` or `.lock`, and is no Windows device name such as `con`, `aux`, `nul`, `com1`, or `lpt1` before its first `.`, in any letter case, or Prism refuses it with `artifact_name_invalid`.
A new file whose path differs from a file the checkout sees only in letter case is refused with `artifact_name_conflict`.
A new file whose place in the store would take more than 455 bytes, or hold a name of more than 200 bytes, is refused with `artifact_path_too_long`, because the store keeps each artifact's comments in a folder named after that place and shares no path of more than 512 bytes.
The first move of a checkout's files keeps such a file in the checkout and reports it as `path_too_long`.
Prism's skills choose every file, folder, and identifier name within that form, with at most 100 characters in a path, in every project, so a repository checks out on Windows, macOS, and Linux alike.
Both tools refuse a file outside these paths, such as a feature file or a test, with `not_an_artifact`, refuse in a project without a record store with `store_not_configured`, and while the store cannot be used refuse with its reason, such as `store_unavailable`, without reading or writing the checkout's copies.

## Reading across every scope

An agent lists and reads the artifacts of every scope the store holds through `get_artifact`: the workspace, each repository, and each repository's components.
Each listing entry carries the artifact's `location` in the store, its `scope`, and its `path` in the agent's checkout, which is null when that checkout configures no folder for its kind, and `location` also reads such an artifact.
`label`, a scope label as listings report it, such as `web` or `api/billing`, reads one scope's file at a path that several scopes hold; a read of such a path without it is refused with `artifact_ambiguous`, which lists the holding scopes, and an unknown label is refused with `scope_unknown`.
An agent changes only its own checkout's scopes, the workspace, its repository, and its components.
A change to a file that only another repository's scopes hold is refused with `scope_not_writable`, which names the scope, so make that change from a checkout of that repository.

## Notes on a file

Notes replace line comments: a note is about one block of a file, or about words within one block, and it keeps its place when the file changes.
A Markdown file's blocks are its headings, each with an explicit anchor line directly above it, its paragraphs, its top-level list items with their nested lines, its tables, its fenced blocks, and its quotes, numbered from 0 in order, and any other file, such as a diagram, is one block that is the whole file.
`get_artifact` returns each block that overlaps the lines a read returns, whole and numbered as in the whole file, with its lines, its source text, and its shown text, the words a reader sees without Markdown marks, and the file's notes, 20 at a time from `noteOffset`, oldest first.
A block whose source text holds more than 64 KiB comes back with its text and shown text empty (`null`), so a read stays the size of its page; it still takes notes and words.
Each note has its author, its text and earlier texts, its replies, its mentions of work items, its state, `open` or `addressed`, with every change of state and who made it, and the block it was written at with its words.
A note's block, too, comes back with its text and shown text empty when its source text holds more than 64 KiB, while the note keeps the whole block to find its place on later versions.
On a later version a note is placed `same` at a block with exactly the text it was written on, `changed` at the most similar block of the same kind, or `gone` when no block is similar enough, and a note on words says whether its words are still in that block.
A note on a diagram is `changed` on any later version of the diagram and never `gone`.
A comment that you left before notes existed reads as an open note at the block that held its line on its version, with the id `c-` and the comment's id, and one whose version the store's history no longer holds reads as `gone` with its line.

An agent writes notes with the `update_notes` tool by the file's path: `write` adds a note on the block that holds a line of the current version, about given words in that block's shown text when it names them, `reply` answers a note, `edit` changes the agent's own note or reply and keeps the earlier text, and `set_state` marks a note `addressed` or `open` again.
One call takes up to 20 operations and checks them all before it stores anything, so a refused call stores nothing.
It refuses a version that is no longer current with `stale_version`, a line that holds no block with `block_not_found`, words that the block does not show with `words_not_found`, a second open note of the same agent session on one block with `note_open_on_block`, which asks it to reply instead, an edit of someone else's text with `not_author`, a mention of a work item the roadmap does not hold with `mention_unknown`, and an agent's mention of a session with `agent_mention_session`.
A text holds 1 to 4000 characters and a note's words 1 to 1000.
The mentions of one note, reply, or edit, written one after another as their `@item:<id>` and `@session:<id>` tokens, take at most 4000 characters, so at most 571 mentions, past which the change is refused with `text_invalid`, and a note file that a store sync brings with more is left out of every read.
A file takes at most 1000 notes and a note at most 1000 changes, past which a change is refused with `note_limit`, and nothing removes a note, a reply, or an earlier text.
A file's notes move with it to another scope and are removed with it.

A person's reply to an agent's note, and a person's note or reply that mentions an agent session, is delivered to that session once, whichever comes first: its running `wait_for_user_gate`, which returns with status `noted` and the notes, its next result of any Prism tool, which carries them under `deliveredNotes`, or the person's next prompt in a Claude Code session.
A note or reply that mentions a work item is shown the same way, once, to each running session whose claim is on that initiative, and to sessions that claim it later while the note stays open.
The session reads only what a person wrote as the person's message, and a note or reply that another agent wrote, such as an agent's mention of a work item, under a heading of its own as that agent's information, not the person's instruction.
Each note and reply lists its `deliveries`, a session's as `{ session, state, reason, at }` with state `pending`, `delivered`, or `not-reached`, and a work item's as `{ item, state, at }` with state `kept` or `reached`; each change of a delivery is a file in the note's folder, so every machine that shares the store shows it.

An agent asks you a question about a block with `ask`, which takes the block's line, optional words within it, the question, its context, optional options, and a recommendation, as a decision gate takes them.
The question is a note of type `question` whose gate is kept with the file's notes, so it moves and is removed with them, and the call returns the gate's id beside the note's.
You answer it inside the note on the document page or on Attention, where it lists among the questions with the text of its block and the session that asked it.
Your answer is stored as a file of its own in the note's folder and marks the note addressed by you, and the agent receives it from `wait_for_user_gate` with `artifact`, the file's path, as it receives an approval answer.
A question asked with `initiative` offers to start a new orchestration session of that initiative once you have answered, and one without offers only to wake or resume the session that asked.

## Statuses change only at gates

Prism records each requirement's and ADR's status in the store: `Draft` for a new requirement, `Proposed` for a new ADR, and the status written in a file that moved in from the checkout.
A file that moved in with any other status than `Draft` or `Proposed`, such as `Approved` or `Accepted`, reached it before the move, so its moved text counts as accepted, and the review browser shows later edits as changes since then.
A file that moved in that way with an earlier Prism takes its accepted version on its next read: the text it moved in with, which a store that Prism syncs finds in the store's Git history, or its current text in a store that Prism runs no Git in.
After that, only your answer at a gate changes it.
An agent's edit of a `Status:` line is kept, but Prism still reads the file with its recorded status and tells the agent which gate changes it.

To approve a requirement, or an amendment of an Approved one, the agent asks for your approval with the `ask_approval` operation of `update_artifact`, and the question appears on [Attention](../review-app/attention.md).
The agent also names the initiative the approval serves, and the slice when there is one, so the question's card links to that work.
Approving writes the status, `Approved` unless the agent asked for another such as `Withdrawn`, into the file's `Status:` line, sets its `Approved:` line to the day you answered, and records your checkout's Git `user.name` and your machine's host name as the approver.
An approval that would leave an Approved file breaking its format, such as one that still holds an `unknown` value, is refused with `artifact_nonconforming`, and its question stays open until the agent revises the file.
Request changes with a note when the file needs another revision, and the agent revises it and asks again.
An ADR becomes `Accepted` when its initiative ships, and an approval can still give it another status, such as `Superseded`.
An ADR that an initiative realized but whose ship left it `Proposed`, as a ship did before it checked for unlinked ADRs, becomes `Accepted` only through an approval that names that shipped initiative: `update_artifact` `ask_approval` with `shipped` set to the initiative's id.
Prism asks it only when a `slice.md` of that initiative links the ADR or the ADR links one of the initiative's requirement files, and your approval in the review browser records the acceptance with that initiative and the commits its ship recorded, while the shipped initiative itself stays as it was.
See [Review a file in the record store](../review-app/documents-and-notes.md#review-a-file-in-the-record-store) for how changes since acceptance and comments appear in the browser, and [Shipping and history](../workflow/shipping-and-history.md#correctness-review-and-accepting-adrs) for how shipping accepts ADRs.

## Moving existing checkout files into the store

The first Prism tool call of an agent session in a checkout moves each file that Git tracks under those paths into its repository's scope and removes it from the checkout, so commit those removals.
Its result lists each moved file with its place in the store, each file that stayed and why, such as a copy in the store with other text, and each tracked file left in the checkout that still names a moved file's former path or a folder that files moved out of, with its line numbers, so you can update those references.
`.prism/workflow.yaml` and `.prism/workflow.md` are left out of that list, since their configured paths stay the files' addresses.
Frozen tests of accepted designs stay in the checkout.
[Sync status and troubleshooting](setup-and-sync.md#sync-status-and-troubleshooting) says when a move happens and what an interrupted move leaves behind.
