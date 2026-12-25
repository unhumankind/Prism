# Share Prism state across worktrees and machines

Prism keeps its machine records (roadmap, work items' shaping records, initiatives, slice state, reviews, design views, frozen tests, and runs) under each checkout's `.prism` folder by default.
Each linked worktree and each clone then holds its own copy, so work started in one checkout is invisible to the others.
A record store moves those records into one folder that every checkout shares, and store sync shares that folder between machines through Git.
Name the store by its Git remote to share records between machines, or by a folder path to share them between checkouts on one machine.

## What moves and what stays

A record store holds Prism's machine records and the project's requirements, ADRs, plans, glossary, and roadmap view.
`.prism/workflow.md`, feature files, step definitions, tests, executable contracts, user documentation, and code stay in the project and travel with its branches as before.
Tools, tool results, review browser links, and stored references keep naming records by their `.prism/...` address and those files by their path in the project, such as `docs/requirements/billing.md`, although the file lives in the store.
[Requirements, ADRs, and plans in the store](#requirements-adrs-and-plans-in-the-store) says how agents and people read, change, approve, and ship them.
Each verified slice records where its code lives, the repository, branch, and commit of its latest passing run, and the review browser shows it on the slice page and beside each slice on the initiative page.
On GitHub, GitLab, and Bitbucket the branch, commit, and repository link to their web pages.
The review browser's project menu lists every checkout that shares one record store under that store as one workspace, named after the store, whichever repository each checkout belongs to, and lists projects in name order.
Choosing the workspace there opens its records, which every checkout shares.

## Requirements, ADRs, and plans in the store

In a project whose `.prism/workflow.md` names a record store, the files under the configured `Requirements`, `ADRs`, and `Plans` folders and at the `Glossary` and `Roadmap` paths live in the store instead of the checkout.
They include requirements, ADRs, slice designs, diagrams, recovery notes, and the generated `initiative.md`, `review.md`, and roadmap views.
Feature files and the user guide stay in the checkout, also when their configured folders lie inside one of those folders.
In a project without a record store, all of these files stay in the checkout, and agents edit them there as before.

### Scopes

Each file in the store belongs to a scope: the whole workspace, one repository, or one component of a repository, labeled `workspace`, `<repository>`, or `<repository>/<component>`.
A checkout sees the workspace's files, its own repository's files, and the files of its repository's components, and the review browser shows each file's scope.
A new file takes the scope that the agent names, else the scope that holds the nearest folder above it, else the workspace scope.
An agent moves a file to another scope with the `move_scope` operation of `update_artifact`, which takes its status, comments, and notes with it.
Two scopes can hold a file at the same path, such as `docs/ADRs/storage.md` in the workspace and in a repository; the agent then names the scope it means, and a read or change without one is refused with `artifact_ambiguous`, which lists both scopes.

### How agents read and change them

Agents read these files with the `get_artifact` tool and change them with `update_artifact`, by their path in the project, never by editing files in the checkout.
Ask an agent for a change to one of them, or write a note on it in the review browser, rather than editing the store's copy yourself.
A read returns the file's text in pages of at most 2000 lines and 64 KiB, with its scope, its version, its comments from the review browser, its blocks and notes, whether it changed since a person last accepted it, and, for a requirement or ADR, its recorded status and your latest answer to its approval.
Without a path, or with a folder, `get_artifact` lists the files that the checkout sees there.
One update writes, edits, removes, or moves up to 50 files, each against the version that the agent last read, so a change that someone else made in the meantime refuses the whole update with `version_conflict` and changes nothing.
A write or edit that would leave a requirement file, ADR, or glossary breaking its format refuses the whole update with `artifact_nonconforming` and changes nothing, as [Writes that break a format](workflow.md#writes-that-break-a-format) describes.
A file holds at most 1 MiB of UTF-8 text, and a larger one is refused with `artifact_too_large`.
A name below a configured folder begins with an ASCII letter or digit, holds only ASCII letters, digits, `.`, `_`, and `-`, does not end in `.` or `.lock`, and is no Windows device name such as `con`, `aux`, `nul`, `com1`, or `lpt1` before its first `.`, in any letter case, or Prism refuses it with `artifact_name_invalid`.
A new file whose path differs from a file the checkout sees only in letter case is refused with `artifact_name_conflict`.
A new file whose place in the store would take more than 455 bytes, or hold a name of more than 200 bytes, is refused with `artifact_path_too_long`, because the store keeps each artifact's comments in a folder named after that place and shares no path of more than 512 bytes.
The first move of a checkout's files keeps such a file in the checkout and reports it as `path_too_long`.
Prism's skills choose every file, folder, and identifier name within that form, with at most 100 characters in a path, in every project, so a repository checks out on Windows, macOS, and Linux alike.
Both tools refuse a file outside these paths, such as a feature file or a test, with `not_an_artifact`, refuse in a project without a record store with `store_not_configured`, and while the store cannot be used refuse with its reason, such as `store_unavailable`, without reading or writing the checkout's copies.

### Notes on a file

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

### Statuses change only at gates

Prism records each requirement's and ADR's status in the store: `Draft` for a new requirement, `Proposed` for a new ADR, and the status written in a file that moved in from the checkout.
A file that moved in with any other status than `Draft` or `Proposed`, such as `Approved` or `Accepted`, reached it before the move, so its moved text counts as accepted, and the review browser shows later edits as changes since then.
A file that moved in that way with an earlier Prism takes its accepted version on its next read: the text it moved in with, which a store that Prism syncs finds in the store's Git history, or its current text in a store that Prism runs no Git in.
After that, only your answer at a gate changes it.
An agent's edit of a `Status:` line is kept, but Prism still reads the file with its recorded status and tells the agent which gate changes it.
To approve a requirement, or an amendment of an Approved one, the agent asks for your approval with the `ask_approval` operation of `update_artifact`, and the question appears on [Attention](review-browser.md#attention).
The agent also names the initiative the approval serves, and the slice when there is one, so the question's card links to that work.
Approving writes the status, `Approved` unless the agent asked for another such as `Withdrawn`, into the file's `Status:` line, sets its `Approved:` line to the day you answered, and records your checkout's Git `user.name` and your machine's host name as the approver.
An approval that would leave an Approved file breaking its format, such as one that still holds an `unknown` value, is refused with `artifact_nonconforming`, and its question stays open until the agent revises the file.
Request changes with a note when the file needs another revision, and the agent revises it and asks again.
An ADR becomes `Accepted` when its initiative ships, and an approval can still give it another status, such as `Superseded`.
An ADR that an initiative realized but whose ship left it `Proposed`, as a ship did before it checked for unlinked ADRs, becomes `Accepted` only through an approval that names that shipped initiative: `update_artifact` `ask_approval` with `shipped` set to the initiative's id.
Prism asks it only when a `slice.md` of that initiative links the ADR or the ADR links one of the initiative's requirement files, and your approval in the review browser records the acceptance with that initiative and the commits its ship recorded, while the shipped initiative itself stays as it was.
[Review a file in the record store](review-browser.md#review-a-file-in-the-record-store) shows a file's changes since you last accepted it and its comments.

### Shipping accepts ADRs

An initiative of a project with a record store ships only after you approve its correctness review in the review browser, and shipping sets to `Accepted` each Proposed ADR that its slice designs link, as [Ship an initiative](workflow.md#ship-an-initiative) describes.

### Existing files move into the store

The first Prism tool call of an agent session in a checkout moves each file that Git tracks under those paths into its repository's scope and removes it from the checkout, so commit those removals.
Its result lists each moved file with its place in the store, each file that stayed and why, such as a copy in the store with other text, and each tracked file left in the checkout that still names a moved file's former path or a folder that files moved out of, with its line numbers, so you can update those references.
`.prism/workflow.md` is left out of that list, since its configured paths stay the files' addresses.
Frozen tests of accepted designs stay in the checkout.
[Sync status](#sync-status) says when a move happens and what an interrupted move leaves behind.

## Work items and their shaping records

Every roadmap entry is a work item, and an agent reads one with `get_work_item` and changes it with `update_work_item`, by its roadmap identifier.
While an idea is shaped, its work item keeps a shaping record beside the entry: the inputs an agent was given, each a link with a one-line note, the findings it made, each with a link to its source, the research it could not do, and the ADRs the item cites.
Prism keeps only the link of an input, never a copy of what it names.
The requirement files an item cites stay on its roadmap entry, so the roadmap still names them, and one file or ADR can serve any number of items.
A shaping record is a shared record like the roadmap, so every checkout of a store reads the same one, and each change is checked against the revision the agent last read, so a change someone made in the meantime refuses the whole update with `revision_conflict`.
An entry stays emerging while it cites no Approved requirement file, or while it has a shaping record and is not marked ready, and `get_roadmap` shows such an entry without an initiative record as `emerging` rather than `envisioned`.
You add to an item by writing notes and replies in the review browser on a requirement file or ADR it cites: the agent's next read of each item that cites the file returns the notes, replies, and earlier comments that people wrote since the item's record last changed.
A note anywhere in the store that mentions a work item reaches that item too: every read of the item returns each open note that mentions it, with the file it is on, until someone marks the note addressed.

Shaping asks you about an item in rounds of up to five questions.
Each question appears in Attention as its own question with the agent's recommended answer, what the answer settles, and whether the item can become ready without it.
Pick the recommended answer, with a note if you want to add to it, or answer in your own words with a note alone, and Prism records your answer on the question in the item's shaping record.
An agent can withdraw a question you have not answered, which removes it from Attention.
Until you have answered a round, and while any question stays open, an emerging item cannot cite a requirement file that is not Approved, so no requirement is drafted before you have answered.

When shaping is done, the agent asks you in Attention whether the item is ready, listing each file it cites with its status.
Prism asks only while the item cites an Approved requirement file, cites no requirement file that is not Approved, cites no Draft ADR that breaks the ADR format, and has no open question that readiness needs; otherwise the agent's request is refused with `readiness_unmet`, naming each condition.
Answer Ready to mark the item ready, or Not ready with a note on what it still needs.
If a condition stopped holding before you answered, such as a cited requirement file losing its approval, your Ready answer leaves the item emerging.
Any later change to the item's shaping withdraws an open readiness question and clears the ready mark, so your confirmation always covers what you saw.
Design does not start on an emerging item: creating its initiative, or claiming it for design, is refused with `item_emerging`, naming what is missing.
A design that links a Draft ADR is refused with `adr_draft` until design decides that ADR by choosing one of its options.

When shaping finds that two emerging items are one, the agent asks you in Attention whether to merge them, naming both with what each holds and why.
Answer with the item whose identifier survives, or keep both apart.
The item you keep holds every input, question with your answer, finding, research gap, cited ADR, and requirement reference of both, and has to be confirmed ready again, while the other stays on the roadmap as merged into it, so anyone holding its identifier is led to the survivor.
When one item holds two needs, the agent asks whether to split it, listing each part with what it takes, and every entry of the shaping record, requirement reference, and cited ADR goes to at least one part.
Answer Split to add each part as a new roadmap entry right after the item in its band, with its share of the shaping record, and to record the item as split into them, or Keep whole to leave it as it is.
Prism asks only while each item is emerging and has no initiative, no other pending proposal, and no unanswered question; if that stopped holding before you answered, your answer changes nothing and the agent can propose again.
The same holds when a split's parts no longer take every requirement reference the item cites, or when writing your answer fails: Prism puts back what it had changed and closes the question with why, and reports an error if it cannot put everything back.
When shaping finds that an emerging item is no longer wanted, the agent asks you in Attention whether to kill it, with its reason and everything that uses each requirement file and ADR it cites: other work items, initiative slices and plans, feature files, requirement files, and ADRs.
Each cited file gets a question of its own: keep it, or withdraw a requirement file or decline an ADR.
Prism refuses to withdraw or decline a file while anything else still uses it, naming each use, except another file that the same kill withdraws or declines, so answer the files that others depend on first.
Answer each file's question before the kill question, and give a note with Kill, since it is kept as the reason.
Prism refuses the kill while a file you chose to withdraw or decline has gained a use since you answered.
Kill sets each withdrawn requirement file to Withdrawn and each declined ADR to Declined, keeps the other files as they are, closes the item's open questions, and takes the item out of every band, while Keep leaves everything as it is.
A killed, merged, or split entry leaves every band and appears under Killed context with its reason, Merged context, or Split context in the roadmap view, and the roadmap refuses to place or update it.
A checkout of an earlier Prism version that shares the store reports the roadmap as invalid once it holds a killed, merged, or split entry, naming that entry's decision, until that checkout updates Prism.

When an agent asks you to approve a requirement file or ADR, the question in Attention names each work item that cites the file, or says that no work item cites it.
An agent cannot ask you to approve a requirement file that an emerging item cites until you have answered a question round about that item: the request is refused with `shaping_unasked`, naming the item.
A requirement whose statement holds a code span or a file path may describe how the system is built rather than what you observe, so Prism warns about it when the file is written, edited, checked, or sent for approval, and the approval question names each such section, such as §1.
A warning refuses nothing, and the file still conforms to its format.

## Share records between machines

1. Create an empty repository for the store on your Git host, for example `you/prism-store`, and give everyone who works on the project push access to it.
   A README or a license that the Git host adds is fine, and Prism keeps any other file in Git only, never on disk.

2. Add a `Workspace` section to `.prism/workflow.md` that names the store's remote and this repository:

   ```markdown
   ## Workspace
   - Store: git@github.com:you/prism-store.git
   - Repository: api
   ```

3. Commit the configuration, so every checkout of the project names the same store and the same repository.

`Store` names a remote when it is a URL with the scheme `https`, `http`, `ssh`, `git`, or `file`, or the scp form `[user@]host:path`.
A value in Git's `<transport>::<address>` form, such as `ext::sh`, would start a Git remote helper, so Prism takes it for a folder path rather than a remote and never clones it.
On the first record access that finds no clone of it, Prism clones the remote into its application folder, under `stores/<id>`, where `<id>` is derived from the store's identity.
An `https://`, `ssh://`, or scp-form remote's identity is its host in lowercase and its path, with a URL's percent-encoding decoded, without a trailing `.git` or `/`, with no scheme, user, or port, so `https://github.com/you/prism-store.git`, `ssh://git@GitHub.com:22/you/prism-store`, and `git@github.com:you/prism-store.git` all name one store.
An unencrypted `http://` or `git://` URL keeps its scheme in its identity, so `http://github.com/you/prism-store` and `git://github.com/you/prism-store` each have a clone of their own, apart from the clone of the encrypted spellings, and a plaintext spelling never fetches into or pushes from the encrypted spellings' clone.
A `file://` URL or a folder path has the identity of the folder's real path.
The application folder is `~/Library/Application Support/Prism` on macOS, `%LOCALAPPDATA%\Prism` on Windows, and `$XDG_STATE_HOME/prism` or `~/.local/state/prism` elsewhere, and `PRISM_REVIEW_APP_DIR` overrides it.
The access waits for the clone, and every later access on the machine uses it.
Every checkout, worktree, and host on the machine whose configuration names a spelling of the same store identity shares that one clone, so Claude Code and Codex read and write the same clone.
Prism 0.20 and earlier named the clone after the spelling instead, so an HTTPS and an SSH spelling of one store had a clone each.
On the first record access, a clone that Prism 0.20 named for the configured spelling moves to its new folder with any commit it has not pushed yet, when its origin names the same store and no clone is at the new folder yet.
A clone already at the new folder is used as before, and the old folder stays untouched, so move any unpushed commit from it yourself before you delete it.
While a sync of the old clone is running, or when the move fails, for example because another program has a file open in that folder, the access is refused with `store_unavailable` naming the old folder, Prism makes no new clone, and the next access tries the move again.
A clone that Prism 0.16 made under a host's plugin data directory moves to the application folder on the first record access in the same way, and is copied instead when the two folders sit on different file systems.
When that move or copy fails, or a sync of the old clone is running, the access is refused with `store_unavailable` naming the old folder, Prism makes no new clone, the old clone keeps its files and commits, and the next access tries again.
Store sync is on by default for a remote store, so Prism keeps the clone in step with the remote without you running Git in it:

- A few seconds after a record write, Prism commits the change, merges the remote's branch, and pushes.
  A format migration run's store change is the exception: each file, or each group of linked files, that the run applies is a commit of its own, `prism: format migration <run id>`, that holds only that file's or group's store files and is made as it applies, so a run that applies its files one by one makes one commit for each, and a file that fails holds back only itself and the files linked to it.
  When the session ends sooner, as when a host stops Prism's server right after the agent's last write, a small background process that the server starts with the write does that sync and exits, so the write still reaches the remote.
  It does so however the server ends, also when the host kills it or Windows ends it by force.
- A record read starts a background fetch when the last one is older than 30 seconds, and it never waits for the network.
  A hook, such as the one that delivers gate answers with your next message, reads the clone as it is and starts no fetch, so it answers within the host's few-second hook limit; the session's server and the review app keep the clone current.
- An empty remote starts an empty store, and the first sync pushes its branch.
- Only one Prism process syncs a store at a time, and Prism never rebases, amends, force-pushes, or edits your Git configuration.
- Records keep working locally when Git, the network, or the remote is unavailable.

`- Store sync: off` keeps the clone but never fetches, commits, or pushes after the first clone.
Prism never deletes, replaces, or rewrites the history of a clone it made.
Prism shares the regular files at the paths it writes in a store: the records under `initiatives/`, `roadmap.json`, the registrations under `repositories/`, the migration files under `migrations/`, the ledgers of moved artifacts under `artifact-migrations/`, the format migration runs under `format-migrations/`, the reported format findings under `format-findings/`, the artifacts under `artifacts/` whose every name follows the artifact name form, the comments on them under `artifact-comments/`, the notes on them under `artifact-notes/`, and the store's `.gitignore` and `.gitattributes`.
It also shares a `README`, `README.md`, `README.txt`, `LICENSE`, `LICENSE.md`, `LICENSE.txt`, or `COPYING` at the store's root, spelled exactly so, which Prism never reads.
A `legacy-marks/` folder that an earlier Prism wrote is no longer part of this layout: nothing reads it, and a sync no longer writes it to disk.
Prism uses Git in the store only to keep these files' bytes: the clone and every sync write each file as the remote's branch holds it, and every commit holds each file as it is on disk.
So no `.gitignore` or `.gitattributes` line, in the store or in your Git configuration, and no line-ending setting such as `core.autocrlf`, changes what Prism commits, merges, or writes.
A sync pushes only the changes that Prism made on this machine.
Before Prism writes, removes, or moves a file that the store shares, from any session, hook, or review app, it writes a record of that write under `.prism-sync/own-writes/`, named by the UTC time and a random suffix, such as `2026-12-08T09-30-00-000Z-1a2b3c4d.json`.
Prism writes these records also while the store's sync is off, so a sync turned on later commits those changes; with sync off, they stay under `.prism-sync/own-writes/` and nothing is committed.
Prism holds the file's write lock from its record until the write lands, so a record's write is on disk by the time anyone else takes that lock.
Once the folder holds more than 64 records, the next write merges them into as few records as their entries need, and drops each entry whose bytes the file no longer holds, so the folder stays small while no sync empties it.
A sync removes each record it read once its commits hold the record's writes, and keeps an entry whose write no commit holds while the file on disk still holds it, as a write that reached the disk while the sync ran does.
Both check each entry under its file's write lock and keep it while a write still holds that lock, so an entry goes once a later write by Prism or a change by hand has replaced its bytes, and a record's time never keeps it.
The files that a sync's merge writes are recorded the same way until the sync moves the branch, so a sync that stops in between, as when its host closes, leaves them for the next sync to commit rather than set aside.
A record holds `{"schemaVersion":1,"files":[{"path":"<store path>","sha256":"<hash of the bytes written>"}]}`, with `sha256` null for a removal, and a move records its source as removed and its target with its bytes.
A sync commits a file whose state on disk differs from the store's branch only when a record names that file with the hash of the bytes it holds, or names its removal while the disk lacks it.
Every other difference takes the branch's version, whoever made it, such as a person who edited the file in the clone, Git run by hand, or another Prism version that moved the branch without writing the file:

- A changed file, or one that the branch lacks, is first saved under `.prism-sync/conflicts/<time>/<path>`, and then the branch's version is written over it, or it is removed.
- A file above its kind's bound is saved by moving it there, so its bytes are never read.
- A file that the disk lacks while the branch holds it is written back from the branch, and nothing is saved for it.
- A file that changes while the sync replaces it is left as it is for the next sync.

The sync's status lists each saved file under `setAside`, as `{ path, savedAs }` with `savedAs` relative to the store, each file written back under `restored`, and each file whose saved copy could not be written under `notSetAside`, as `{ path, reason }`; such a file stays on disk as it is and enters no commit, and a later sync sets it aside once its copy can be written.
The message names the files, and the next tool result of each Prism server on the machine names each saved file once with the absolute path of its copy.
Both end by naming `prism take-hand-change --saved` and the review app's **Changes made outside Prism**, which take such a change back when a person made it on purpose.
A change made by hand in the store's clone reaches the store only once it is taken in before the next sync, as [Take a change made by hand](#take-a-change-made-by-hand) describes.

A sync removes each record it read once it pushed, or found no upstream to push to, and a record written since stays for the next sync; a record of a file that the sync withheld is carried into a new record, so the file stays this machine's change.
A record left by a session that ended before any sync counts at the machine's next sync.
A record file whose name ends in `.json` and that holds no record of schema version 1, as a newer Prism may write, stays in place, and the sync then commits, sets aside, merges, and pushes nothing and ends in state `own_writes_unreadable`, naming the files under `unreadable`.
Prism never reads a record file that is a link, a pipe, or anything other than a regular file, or that holds more than 1 MiB, and counts it as such a file, so remove it by hand.
Every commit that a sync makes, its merges among them, ends with the trailers `Prism-Writes: own` and `Prism-Release: <release>`, which name the release that made it.
Before the store's branch points at such a commit, the sync adds its id to `.prism-sync/own-commits.json`, this machine's record of its own commits, and it drops an id once the remote's branch holds that commit or the store's branch no longer does.
While the remote holds the store's branch, a sync never pushes a commit that the remote's branch does not hold unless that record lists it, such as a commit or a merge made with Git in the store's clone, or a commit that an older Prism made on a clone it shares with this one.
On a store's first publish, while the remote holds no branch yet, and when the remote no longer holds the branch and the store knows no commit that other machines share, a sync has nothing to compare with, so it pushes the commits you made by hand in the store with its own once they pass the push checks described below.
The trailer alone keeps no commit, since Git copies it into a commit you make with `git commit --amend`, `git commit -C`, a cherry-pick, or a rebase.
After each fetch, and before it merges, the sync compares the store's branch with the remote's branch as that fetch left it, so a commit that another machine took off the remote's branch by a forced push is not pushed back.
When the branch holds a commit that the record does not list, the sync moves the branch back, keeping every file on disk as it is, to the newest commit along its first parents whose unpushed commits the record all lists, or else to the last commit it shares with the remote's branch.
When the remote no longer holds the branch, the commits that the store knows other machines share, which it records under `refs/prism-store/shared/` as described below, stand in for the remote's branch.
So the sync's own commits and merges that wait for a push stay and are pushed, Prism's own writes of the commits it took off are committed again, and every other change of those commits is set aside with a saved copy as described above.
A missing record, or one that Prism cannot read, lists no commit.
The commits that a sync held because the remote's store format was newer stay on the branch, so the sync that later merges them still brings them in.
To share a change that you committed by hand, take its saved copy back with `prism take-hand-change --saved` and the copy's path.
Earlier Prism versions decided what a sync commits from `.prism-sync/disk-records.json` and `.prism-sync/disk.json`, which this version neither reads nor writes.
Prism runs each Git command in the store with `core.autocrlf=false`, `core.eol=lf`, `core.safecrlf=false`, `core.longpaths=true`, and an empty `core.attributesFile` and `core.excludesFile` for that command only, without changing your Git configuration.
On Windows, a store path can pass 260 characters, so a Git command that you run yourself in a store folder needs `git config core.longpaths true` in that folder, which a managed clone already has.
Your Git configuration, the variables Prism's process inherits, and the store's own refs also never change what Prism checks or pushes:

- Every Git command in the store reads the objects themselves, so a replace ref, a `.git/info/grafts` file, a commit-graph file, or a reachability bitmap never makes Prism check other objects than those the push sends.
- A push sends only the store's branch, as `<commit>:<branch>`, so it never sends a tag, whatever `push.followTags` says, never pushes a submodule, and never mirrors, whatever `remote.<name>.mirror` or `remote.<name>.push` say.
- The commit a push sends is the one that the sync compared with the remote's branch and checked, and it is sent only while the store's branch still points at it, so a commit you make by hand while a sync runs is never pushed unchecked: the sync starts its attempt over, and while the remote holds the branch it takes that commit off.
- A sync's fetch names the remote's branches and `refs/remotes/<remote>/` on its command line, so it takes no tag and removes no ref outside that folder, such as a tag of yours, whatever `remote.<name>.fetch`, `remote.<name>.tagOpt`, or `fetch.pruneTags` say, and it removes each remote-tracking branch there whose branch the remote deleted, so the push check takes as known only commits the remote still holds.
- Every command walks trees only as deep as Git's default `core.maxTreeDepth` of 2048 folders, and a first clone always names its remote `origin`, whatever `clone.defaultRemoteName` says.
- A variable such as `GIT_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ICASE_PATHSPECS`, or `GIT_ATTR_SOURCE` that Prism's process inherits never reaches a store command.

Prism keeps the settings that only choose how Git reaches the remote or who you are, such as credentials, `url.<base>.insteadOf`, `remote.<name>.pushurl`, `core.sshCommand`, proxies, and the store's own hooks, so a push that your own settings or a hook refuse fails with `push_rejected` and Git's message.

A remote that Git reaches by a path or a `file://` URL, such as a bare repository on a shared or synced folder, is different, because Git then runs the remote's side of a push or fetch on your machine, inside that repository and with its configuration.
Git trusts that repository's own settings by design, so Prism runs Git's `receive-pack` and `upload-pack` there with settings of its own, for every sync and the first clone, that turn off every remote-side program Prism knows of:

- `core.hooksPath` names the empty folder `no-hooks` in Prism's application folder, so no hook in the remote's `hooks` folder or in a `core.hooksPath` its configuration names runs.
- `core.alternateRefsCommand` is a command that lists nothing, and `core.alternateRefsPrefixes` is empty, so no command that the remote's configuration names runs for an `objects/info/alternates` file.
- `receive.denyCurrentBranch` is `refuse`, so a push never checks out a non-bare remote's branch with that repository's filters or `core.fsmonitor`, and a push to a branch that a non-bare remote has checked out fails with `push_rejected` and Git's message.
- `receive.autogc` is `false`, `gc.auto` and `gc.autoPackLimit` are `0`, and `maintenance.auto` is `false`, so a push starts no automatic maintenance, which would run commands that the remote's configuration names, such as `gc.recentObjectsHook`.
- On Git 2.54 and later, every hook event is turned off with `hook.<event>.enabled=false`, and each hook that the remote's configuration sets up with `hook.<name>.command` or `hook.<name>.event` is turned off by name, so no configured hook runs either.
  A hook whose name holds an equals sign cannot be turned off this way, so a sync with that remote fails with `git_failed` and names the hook, and you remove its `hook.<name>.*` settings from the remote repository's configuration.
- A push sends no push certificate, because the remote's side would check one with the `gpg.program` that the remote's configuration names, and only the remote's hooks, which never run, would read it.

Prism finds that repository the way Git does, so a `file://` URL with `%20` for a space, a path with trailing slashes, a path that starts with `~/`, and a folder whose `.git` is a file all work, for a sync and for a first clone whose URL a `url.<base>.insteadOf` rule of yours turns into such a path.
It then gives Git the repository's absolute path for the sync's fetch and push and for the first clone, reads the hook names from that repository, and names a helper that enters that same repository whatever path Git hands it, while your remote's URL and your URL settings stay as you set them.
If one of your `url.<base>.insteadOf` rules, or for a push one of your `url.<base>.pushInsteadOf` rules, matches that absolute path, Git would reach another place for it, so the sync fails with `git_failed` and the first clone with `store_unavailable`, and the message names the path; change the rule so that it no longer matches.
If Prism cannot tell which repository Git would open, as for `~otheruser/`, a folder on the way whose name is not UTF-8, or, on Windows, a path with a reserved name such as `con`, the sync fails with `git_failed` and the first clone with `store_unavailable`, and the message names the URL; name the repository by its absolute path or a `file://` URL of it, or rename the folder, instead.
If Git finds no repository at such a URL, for example because the shared folder is not mounted, no helper starts: the sync neither fetches nor pushes and reports `fetch_failed`, or `push_rejected` for a push URL, and the first clone fails with `store_unavailable`.
A push whose URLs reach both such a repository and an SSH or HTTPS remote also fails with `git_failed`, so give each of them a remote of its own.

These settings narrow what the folder's repository can make Git do, but they do not make the folder safe to share with anyone.
Anyone who can write a folder store's repository can still affect what Git does on every machine that syncs with it, for example through a setting a later Git adds or one changed while a sync runs.
So make such a folder writable only by people you trust that far, and use an SSH or HTTPS remote to share a store with anyone else.

A remote that Git reaches by SSH, `git://`, or HTTP runs its own server's side of the push or fetch, so Prism leaves it as it is.
A `remote.<name>.uploadpack` or `remote.<name>.receivepack` that you set in the store is your own transport setting, so Prism runs that program as you set it, without these settings.

Before the clone writes any file, Prism checks the remote's whole branch, and every sync checks the upstream's whole branch the same way before it takes any of it.
A symbolic link, a submodule link, a path that some file system reads as leading outside the store, such as one with a `..` part, a backslash, or a drive form, Git's folder or the sync folder `.prism-sync/` in any spelling, an entry where Prism keeps a folder, such as a file named `initiatives/<slug>/slices`, or an entry below a file Prism keeps, such as `roadmap.json/x`, fails the clone, or refuses the sync as a whole, and the message names the path.
So does a path that some supported machine cannot hold, because Git for Windows refuses it even in Git's index: a part that is a Windows device name such as `aux.md`, `con.json`, or `NUL`, a part that ends in `.` or a space, or a part that holds `<`, `>`, `"`, `|`, `?`, `*`, or a control character.
So do two paths that differ only in letter case, such as `notes/Plan.md` and `notes/plan.md`, because macOS and Windows read them as one file.
So does a path that is not UTF-8, as an older Git on Windows could commit, because macOS and Windows cannot hold it either, and the message shows each byte that is not UTF-8 as `\x` and two hex digits.
So does a file Prism shares whose name holds more than 200 bytes or whose path holds more than 512, because every write goes through a temporary file about 30 bytes longer than the name, which some machine's file system could not hold.
So does any entry, file, folder, or link, at any folder, whose name Git reads as `.gitmodules` or `.gitattributes` on some machine, other than the store's own `.gitattributes` file at its root: such as `.GitModules`, `notes/.gitattributes`, a folder named `.gitattributes`, a Windows short name such as `GITATT~1`, or `.gitattributes` followed by a byte that is not UTF-8 or by a trailing backslash.
A store shares no `.gitmodules`, and Git checks the contents of every file it reads as either one, in ways that changed between releases, so this rule keeps a store's every tree one that every supported Git takes.
Any other file on the branch, such as a `.DS_Store` or a notes file that an earlier Prism committed, a README below the root, or a lock file, stays in Git only: Prism never writes it to disk, and no sync of any machine changes or removes it, so it never stops a sync.
A sync gives the branch the remote's copy of each such file before it pushes, so a commit of yours in the store that removes one can be undone by a sync before you push it.
To remove such a file, use a separate clone of the remote instead of the store:

1. Clone the remote into a new folder, for example `git clone <remote> prism-store-edit`.
2. In that folder, remove the file with `git rm -- <path>` and commit the removal.
3. Push the commit with `git push`, and delete the folder.

The next sync of each machine takes the removal.
A sync commits only the files Prism shares, so Prism never commits another file or a link you put in the store, and the remote's latest tree never holds one.
A commit you make by hand in the store does not change that while the remote holds the store's branch: the next sync takes it off the store's branch, as described above, so none of its files reaches the remote.
On a store's first publish, and when the remote's branch is gone and the store knows no commit that other machines share, such a commit is pushed, so never commit a file by hand in the store that you would not share with everyone who can read the remote.
A sync never commits a file that another machine could not take, and every other change still syncs:

- A file Prism shares whose name holds more than 200 bytes or whose path holds more than 512 stays on disk and out of every commit.
- A file whose Git object fails the checks that another machine's fetch or first clone applies, such as a `.gitattributes` with a line over 2048 bytes, stays on disk, and the branch keeps its earlier version.
- A file larger than its kind's limit in the table below stays on disk, and the branch keeps its earlier version, if it has one.
  This holds also for a file that grows past its limit while a sync reads it, so no commit that a sync makes holds a file above its limit.
- A comment folder that holds more than 1000 comment files commits every comment the store already shares and then this machine's other comments by file name up to 1000, and the rest stay on disk.

The sync's status lists each such file under `withheld` with the reason, and its message names the path and the fix that fits the reason.
Give a file whose name or path is too long a shorter one, make a file above its kind's limit smaller than that limit, or fix a file that Git's object checks refuse, and the next sync commits it.
A comment file left out of a folder past 1000 is different: no sync ever commits it, and while it is there no reader shows any of that file's comments, so move it out of its comment folder, keeping what it says if that matters, and the folder's other comments show again.

A store holds at most 250000 files in all, a sync never leaves a file out to stay within that bound, and no commit of the store's branch holds more.
A sync always fetches and judges the tree it would push, this machine's changes merged with the other machine's as fetched, so where this machine's own changes alone would pass 250000 files but the other machine removed enough, the sync commits only the merge of both and pushes it.
When the merged tree would pass 250000 files, the sync commits, merges, and pushes nothing and ends with `merge_failed` and a message that gives that count and the bound.
The store's branch and every file on disk stay as they were, and no file is listed under `withheld` for that bound.
The one exception is a sync whose first push lost to another machine that pushed first: it keeps the merge it already made, which is within the bound, and its message says so, while this machine's later changes stay on disk.
Remove files that the store no longer needs, on this machine or another, until it holds at most 250000, and the first sync after that shares every change of both machines, moved artifacts and the comments and status records of each artifact among them.

Every kind of file that a store shares has a size limit well above the largest file of that kind that Prism or a Git host writes:

| Kind | Store path | Limit |
| --- | --- | --- |
| Artifact | `artifacts/<location>` | 16 MiB |
| Accepted bytes | `artifact-accepted/<hash>` | 16 MiB |
| Status record | `artifact-status/<location>/status.json` | 16 MiB |
| Identity file | `artifact-identity/<location>` | 256 bytes |
| Comment | `artifact-comments/<location>/<name>.json` | 64 KiB |
| Note change | `artifact-notes/<location>/<note id>/<name>.json` | 4 MiB |
| Move ledger | `artifact-migrations/<name>.json` | 16 MiB |
| Record migration file | `migrations/<name>.json` | 16 MiB |
| Format migration run | `format-migrations/<run id>.json` | 16 MiB |
| Reported format finding | `format-findings/<id>.json` | 64 KiB |
| Registration | `repositories/<repository>.json` | 64 KiB |
| Roadmap record, initiative record, coordination state, change map from an earlier version | `roadmap.json`, `initiatives/<initiative>/initiative.json`, `initiatives/<initiative>/state.json`, `initiatives/<initiative>/slices/<slice>/change-map.json` | 1 MiB |
| Review ledger, design view, kept frozen tests, run entry | `review.json`, `design-view.json`, `frozen-tests.json`, and `runs/<id>.json` below `initiatives/<initiative>/slices/<slice>/` | 4 MiB |
| Claim | `initiatives/<initiative>/claims/<slice>.json` | 64 KiB |
| Root README or license | `README`, `README.md`, `README.txt`, `LICENSE`, `LICENSE.md`, `LICENSE.txt`, `COPYING` | 1 MiB |
| Root Git file | `.gitattributes`, `.gitignore` | 64 KiB |

A file's comments are limited too: a file takes at most 1000 comments, so its comment folder holds at most 1000 comment files.
The `README` and license files at the store's root and the `.gitattributes` and `.gitignore` there take their limits as every other kind does, although Prism never reads them, because every sync writes, merges, and saves them as it does every other file.
A sync refuses an upstream that holds one above its limit and withholds a local one above it, as for every other kind.
When both machines change one of them, a sync merges their lines as it merges other files, and when the same lines changed, or the merged file would pass its limit, it keeps the other machine's version and saves this machine's copy under `.prism-sync/conflicts/`.
The next tool result names the file and its saved copy and says that the other machine also changed it.
When this machine removed one of them while the other machine changed it, the sync puts the other machine's version back, and the next tool result lists the file under a line that begins `Store sync undid this machine's removal of`, as `- <path> in the record store at <store>`.
Prism treats a file larger than its limit as a damaged file of its kind and reads none of it: a status record reads as one that no gate changed, a ledger or record migration file lists nothing, a comment is no comment, a comment folder of more than 1000 entries holds no comment, and `get_artifact` refuses such an artifact with `artifact_too_large`.
No Prism write makes a file larger than its limit, and a move whose ledger would pass 16 MiB writes it as several ledger files, which its report names.

A sync refuses an upstream whose branch holds a file larger than its kind's limit, or a comment folder of more than 1000 comment files, with `merge_failed` and a message that names the path, and the store stays as it was, so no reader on this machine ever loads the file.
To recover, shrink or remove that file, or remove comment files from that folder, on the remote's branch from a separate clone, as for an entry that no store may hold, and the next sync of each machine merges again.
A sync also lists no more of a branch than 250000 files whose paths hold at most 512 bytes each, and refuses an upstream whose branch holds more files, or whose listing holds more bytes, in the same way, with a message that gives that bound, so remove files, or shorten their paths, on the remote's branch to recover.
An upstream that holds an entry whose path holds more than 32767 bytes, the most that any supported machine holds, ends the listing at that entry and is refused in the same way, with a message that shows the start of that path.
A first clone checks the remote's branch in the same way, and a push checks this store's history for such a path before it sends it.
A commit you made by hand that takes this store's branch past 250000 files is taken off the branch before the sync merges, as any commit made by hand is, and its files are set aside; only on a store's first publish, while the remote holds no branch to go back to, and when the remote's branch is gone and the store knows no commit that other machines share, is it refused with the command that takes that commit off, as for a file larger than its limit.
Once you run that command, the files of that commit are this machine's changes on disk, so the sync treats them as described above and stops at the bound until enough files are removed on this machine or another.
When both machines made one file larger and their merge would pass its limit, the file keeps the other machine's version, and this machine's is saved under `.prism-sync/conflicts/` and named as a line conflict is.
When the version of a file that both machines last shared is larger than its kind's limit, as a commit made elsewhere can leave in the remote's history, and both machines changed it since, the sync never reads that version: the file keeps the other machine's version, and this machine's is saved under `.prism-sync/conflicts/` and named as a line conflict is.
When the comments that both machines added would take a comment folder past 1000, the folder keeps every comment of the other machine and then this machine's by file name up to 1000, and each of the rest is saved under `.prism-sync/conflicts/` and named to the agent.
When another machine changes or removes a file whose version this machine withheld, the next sync takes the other machine's version, saves this machine's under `.prism-sync/conflicts/`, names it as a conflict, and keeps syncing.
The next tool result names a saved file that was larger than its kind's limit for that cause: this machine held it back for its size, the other machine then changed or removed it, and the store keeps the other machine's version.
A sync never reads a withheld file that is larger than its kind's limit, whatever its size, and never adds it to Git: when the other machine changes or removes that file, the sync moves this machine's file into `.prism-sync/conflicts/` by renaming it there, and every other change syncs.
Prism keeps sharing the store's `.gitattributes`, which Git hosts read to collapse records in pull request diffs, because this check keeps every version of it that a sync commits one that every machine can fetch.
Before every push, Prism also checks every object that the push would send with those checks, because an object the remote holds stays in its history even after a later commit removes the file.
Each sync records under `refs/prism-checked/branch` the commit up to which the store's branch passed these checks, also while fetches or pushes fail, so a later check walks only the commits after it, and a store whose pushes failed for a long time checks each sync's commits once.
Prism reads every listing of the history that the remote lacks as Git writes it, a batch of commits at a time, within 256 MiB for each batch, and the commits and trees of that history pack within 1 GiB, so a sync takes bounded memory however long that history is.
A merge's own changes are only the files that it holds differently from every parent, so merging another machine's changes adds nothing to that listing.
A push with a single commit whose listing passes 256 MiB, which only a commit made by hand on a store's first publish makes, since a sync takes every other commit made by hand off, is refused with `merge_failed` and a message that names that commit, and taking it off the store's branch, such as with `git reset --soft` and the commit before it, or with `git update-ref -d HEAD` when that commit is the branch's first, lets the next sync push again.
A sync also lists at most 4096 branches of a remote, and refuses a remote that holds more in the same way.
Prism applies Git's own checks of every commit and tree in those objects itself, as Git 2.43 and later make them, so the check holds on an older Git that checks less, such as Git before 2.43, which takes a name over 4096 bytes and a folder nested more than 2048 folders deep, which Git 2.43 and later refuse to walk, Git before 2.40, which takes a commit date after a carriage return, or Git before 2.27, which takes a tree that holds a file and a folder of one name.
It also checks the `.gitattributes` at the root of every tree in those objects as Git 2.43 does, refuses every other entry in them whose name Git reads as `.gitmodules` or `.gitattributes`, since Git before 2.39.1 does not check a `.gitattributes` and Git before 2.30.1 takes more `.gitmodules` URLs, and refuses a symbolic link whose target leads into Git's folder or holds more than 260 bytes, which Git 2.39.4, 2.43.4, 2.45.1, and the other releases of May 2024 refuse.
A push whose objects fail them, such as one of a commit you made by hand before a store's first publish, or one of a commit that this machine's record of its own commits lists, is refused with `merge_failed`, and the message names the file and the exact command that takes that commit off the store's branch while every file stays on disk.
The command is `git reset --soft` with the tip of the remote's branch when the remote holds the branch, else with the commit before the first commit that the remote lacks and that holds the file, or `git update-ref -d HEAD` when that commit is the branch's first, as on a store's first publish.
After each fetch and push the store records under `refs/prism-store/shared/` the latest commits of its own branch that the remote's branches held, which is the commit this machine pushed, a fetched tip that its branch holds, or the last commit its branch shares with a fetched tip that it has not merged.
It counts those commits as ones that the remote and other machines already hold, also after the remote's branch is deleted, and keeps only commits that its branch holds, so these refs stay few and never lose a commit of its branch that other machines share.
So the command never takes off a commit that other machines share, and where the commit before that first commit would, it goes back to the last commit of the branch that other machines share instead.
Where no single commit does that, the message gives no command and says what to change instead, such as moving the comment files past the first 1000 out of their folder, after which the next sync commits their removal.
Run the command in the store as the message gives it and fix the file, and the next sync commits the store's files again without that commit, withholding the file while Git's object checks still refuse it.
A push is refused in the same way when the branch, or a commit of it that the remote does not hold yet, holds a file larger than its kind's limit, such as a 2 MiB `README.md` committed by hand, since every other machine's sync would then refuse the remote's branch.
The message names the file, says that the store's other changes are committed on this machine only, and gives the command for that commit in the same way; run it in the store, which keeps every file on disk, and the next sync commits and pushes the other changes and withholds the large file until it is smaller than its limit.
When the other machine changed the remote's branch meanwhile, the sync refuses such a file in a commit that this machine made before it merges anything, by its size alone, so a file of any size, such as one of 70 MiB, is named in the same way and never read.
The command then goes back to the commit before the first commit that holds the file rather than to the tip of the remote's branch, since the other machine's changes are not on disk yet, and the next sync merges them as usual.
A clone that an earlier Prism checked out with CR LF line endings is migrated once, on its first record access or sync after the upgrade, before Prism writes anything to it.
The migration gives each file at a path Prism shares whose only difference from the branch's version is CR LF line endings the branch's bytes again, and records in `.prism-sync/raw-files.json` that the clone is migrated.
From then on, a change of line endings alone, such as an artifact rewritten with CR LF line endings, is a change like any other, and the next sync pushes it.
Syncing requires Git 2.25 or later, so the Git that Xcode's command line tools, Ubuntu 22.04, or Debian 12 installs syncs.
On an older Git, every record operation of a remote store, or of a path store with sync on, fails with `store_unavailable`, and the message names this machine's Git version and the minimum.
SSH runs in batch mode unless you configured an SSH command, and Git never prompts, so a remote that needs a passphrase or password prompt fails instead of hanging.
Use an SSH agent or a Git credential helper for a remote that needs credentials, because a token in the URL stays in the clone's Git configuration, although Prism leaves it out of every message and status.

These problems make every record operation fail with `store_unavailable`, and the message names the remote without any user name or token:

- The clone failed, for example because the remote cannot be reached, sent an object that fails Git's object checks, or holds an entry that no store may hold; Prism leaves no partial clone behind and tries again on the next access.
- A folder already sits at the clone path with another origin; Prism leaves it untouched, so move it away.
- This machine's Git is older than 2.25; update Git.

The first record access from a checkout moves its existing records into the store, as described below.

### Take a change made by hand

A change made by hand in the store's clone, such as an edit or a removal, reaches the store as this machine's own change only once it is taken in before the next sync.
Every message that asks you to change or remove a store file by hand, such as a stop at the bound on a store tree's files or a file above its kind's limit, says so.
Run `prism take-hand-change <file>...` in a checkout whose configuration names the record store, naming each file by its path in the store or by its absolute path inside it:

```bash
prism take-hand-change initiatives/reports/state.json roadmap.json
```

It records each named file as it is on disk, a change or a removal, prints `taken: <path> (changed)` or `taken: <path> (removed)` for each, then, while the store's sync is on, runs one sync and prints `sync: <state>`.
To take back a copy that a sync set aside, name the copy as the sync's status or message names it, or by its absolute path:

```bash
prism take-hand-change --saved .prism-sync/conflicts/2026-12-08T09-30-00-000Z/initiatives/reports/state.json
```

It writes the copy's bytes over the file at its path, records them, removes the copy, prints `taken: <path> (changed) from <saved copy>`, and syncs in the same way.
When one argument names no file that the store shares, such as a path under `.git` or `.prism-sync` or outside the store, or no saved copy, the command takes none of the named files, runs no sync, prints why on standard error, and exits 1; it refuses in the same way in a project that names no record store, and while the store's format is newer than this Prism understands.
Without a file it prints its usage and exits 2.
The review app's store details offer the same under **Changes made outside Prism**, as [the review browser guide](review-browser.md#changes-made-outside-prism) describes.
From code, `takeHandChanges(store, files)` and `takeSavedCopies(store, savedCopies)` from `dist/server/workflow/record-store-sync.mjs` do the same without the sync.

## Share records between checkouts on one machine

1. Create a folder outside the project, for example next to it:

   ```sh
   mkdir ../prism-store
   ```

2. Add a `Workspace` section to `.prism/workflow.md`:

   ```markdown
   ## Workspace
   - Store: ../prism-store
   - Repository: api
   ```

3. Commit the configuration, so every checkout of the project names the same store and the same repository.

A `Store` path is relative to the project root or absolute.
It must not resolve inside the project or contain it, and Prism never creates it.
A missing or misplaced store makes every record operation fail with `store_unavailable`, because silently falling back to `.prism` would split state between checkouts.
While the store is unavailable, the review browser opens without the project's requirements, ADRs, plans, glossary, and roadmap view, which live in the store, and never shows the checkout's copies of them in their place.
It names the store as the reason, and opening one of those files answers with the same reason.

The first record access from a checkout moves its existing records into the store, and each record moves only once, from whichever checkout brings it first.
Prism lists every moved record in the store's `migrations` folder, together with any record whose bytes differed from a copy already in the store, and it leaves both copies of such a record in place.
Copies of those records that other checkouts still hold under `.prism` are ignored from then on, so a record you removed from the store stays removed, and you can delete the copies.

### Sync a path store yourself

A path store can also be a Git checkout that you cloned, whose branch has an upstream, with sync turned on:

```sh
git clone git@github.com:you/prism-store.git ../prism-store
```

```markdown
## Workspace
- Store: ../prism-store
- Repository: api
- Store sync: on
```

Prism then syncs it as it syncs a remote store.
On a Git older than 2.25, every record operation of such a store fails with `store_unavailable`, which names the Git version; update Git, or turn sync off.
Without `Store sync: on`, Prism never runs Git in a path store, and you can commit and push it yourself.

## Name the workspace

The checkouts that share one store form one workspace, and the store keeps its name, so every checkout, repository, and machine shows the same name.
Ask the agent to name the workspace, and it records the name with the `set_workspace_name` operation of `update_roadmap`.
A name is one line of at most 64 characters, and an empty name clears it.
The name is kept in the store's roadmap record and appears as a `Workspace:` line at the top of the generated roadmap Markdown.
Until a name is set, the review browser names the workspace after the store's folder, or after its repository for a remote store, such as `prism-store`.

## Name each repository

One store can hold the records of several repositories, so each repository that uses a store must name itself with a `Repository` line under `## Workspace`, beside `Store`.
Every clone, shallow clone, fork, worktree, and machine reads the same committed name.
Without a `Store` line, record operations need no `Repository` line and ignore one, which then only names the repository's components.

A name has 1 to 64 lowercase letters, digits, hyphens, or underscores, and starts and ends with a letter or digit.
Any other value makes every record operation fail with `repository_name_invalid`, and the message proposes a valid name.

The first record operation that uses a name registers it in the store's `repositories/<name>.json`, with the checkout's `origin` remote, shown without any user name, token, query, or fragment, and the repository's first root commit.
A checkout without a network remote, because it has no `origin` or its `origin` is a local path or a `file://` URL, registers the name without a remote.
A shallow clone, or a repository before its first commit, registers the name without a root commit, and the first full checkout whose remote matches adds it.
Prism checks the name before every record operation, before it reads, writes, or moves any record, and a refused checkout leaves the store and its own records untouched.
A change to the `Repository` line or the `origin` remote applies to a running server within 5 seconds.

A registered name accepts a checkout in three cases:

- Its remote matches a registered remote.
  Two remotes match when their host, ignoring case and port, and their path, ignoring surrounding `/` and a trailing `.git`, are equal, so `git@github.com:acme/api.git` and `https://github.com/acme/api` are one remote, while `Acme/API` is another path than `acme/api`.
- It has no network remote, and the name was registered without one.
- Its root commit equals the registered one, as in a repository moved on its host or a fork of it, and no other name lists its remote; its remote then joins the registration.
  A checkout whose root commit matches but whose remote another name lists, such as a fork's checkout that names the original, is refused with `repository_remote_registered`.

These refusals make every record operation of the checkout fail, and each error's data holds the proposed name as `proposed`:

| Code | Meaning | What to do |
| --- | --- | --- |
| `repository_name_missing` | The configuration names a store but no repository. The message shows the `- Repository: <name>` line to add under `## Workspace`. | Add the proposed line to `.prism/workflow.md` and commit it. |
| `repository_name_invalid` | The name breaks the naming rules. | Use the proposed name. |
| `repository_name_taken` | The name is registered for other remotes, and the checkout's history cannot prove it is the same repository. The message names both remotes and why, such as a shallow clone. | For the same repository moved on its host, run `git fetch --unshallow` in a shallow clone; otherwise use the proposed name. |
| `repository_remote_registered` | The checkout's remote is already registered under another name. | Use the name it is registered under. |
| `repository_unconfirmed` | Store sync is on, and the sync that confirms a new registration failed, for example because the store's remote cannot be reached, so the registration was withdrawn; or, whatever the checkout's own store sync setting, another check's new registration that decides this check is still being confirmed. The message names the sync state, and `proposed` is the name itself. | Try again once the remote is reachable, or in a moment while a registration is being confirmed. |

The proposed name is the registered name that would accept the checkout, or else the last part of its remote's path without `.git`, or its folder name without a network remote, made valid and given a suffix such as `-2` when another repository holds it.
The review browser hides the records and artifacts of a refused checkout as it does for an unavailable store, and shows the refusal's message as the reason.

Each machine remembers where its checkouts of each named repository are, in `checkouts.json` in Prism's application folder, beside the store clones.
A server lists its checkout once its name is first accepted: at start when the host names the project, as Claude Code does, or else at its first tool call, as in Codex.
A refused or unnamed checkout is not listed, and a listed folder that no longer names the same store and repository leaves the list when another checkout of that repository is listed.
The list never leaves the machine, and no checkout path is written to the store.

The same folder holds `personal-settings.json`, the person's own settings for every project and host on the machine: the interaction style, the review browser, whether it opens at session start, and whether a new conversation is offered Prism.
Agents read and change them only through the `get_personal_settings` and `update_personal_settings` tools, and Prism never writes them into a project, a repository's configuration, or a store.
A setting the person has no value for uses the value a project records under `## Interaction` in its `.prism/workflow.md`, and the first read for that project adopts the recorded value as the person's own, marked with the checkout it came from, so a later change to that line no longer applies.
The file also holds the personal server's own settings under `server`, where `drainSeconds` sets how long a stopping server waits for the calls and hooks in progress, and `move` sets whether a move to a newer installed release ends the gate waits in progress, `end-waits`, or waits until none runs, `when-idle`, as the [review browser guide](review-browser.md) describes.
You edit `server` by hand: Prism only reads it, a change of your other settings keeps it, and it never holds a credential.
Prism writes the file readable only by its owner, and leaves a file it cannot parse, or one with a `schemaVersion` it does not know, as it is, reporting `settings_unreadable` or `settings_unsupported`, using the repository's values and the defaults, and refusing changes until the file is fixed or removed.

With store sync on, the operation that registers a new name waits for one sync before it continues, so two machines that register one name at the same time end with one registration.
Until that sync settles, the registration is pending, and any other check that it would decide, by any checkout that shares the store folder, whatever its own store sync setting, is refused with `repository_unconfirmed` without waiting, so no operation records anything under a registration that may still be withdrawn.
The registration pushed first stays, and the other machine's checkout is then accepted or refused against it, as if it had been in the store all along.
The registration that lost is saved under `.prism-sync/conflicts/` like a record, but neither the sync status nor a tool result lists it, because the acceptance or refusal already tells the agent.
Two registrations that differ only in when each machine registered the name, as the first accesses of two machines to a new store write them, lose nothing, so the sync keeps the upstream one and saves neither.
A remote or root commit added to an existing registration does not wait: the next sync pushes it, and the next check that needs it adds it again if a sync lost it.
Each name is a file of its own, so two machines that register one remote under two different names at the same time both keep their registrations, because `repository_remote_registered` refuses a second name for a remote only once the store holds the first.

A checkout whose configuration names a store but no repository is refused with `repository_name_missing` on every record operation, registers nothing, and writes nothing to the store, while the records it holds under `.prism` stay where they are until the name is committed and its first record operation moves them.
A verification run or contract-defect report of a named checkout records the name as its repository, while a checkout without a store keeps recording the root commit.
Naming a repository changes no record, migration entry, or run that the store already holds, and a store's migration marker from before Prism listed moved records keeps covering the repository after it is named.

## When two people change the same record

Changes to different initiatives in the roadmap, or to different slices or proposals of one initiative, merge, and both history entries are kept.
A roadmap reordered on one machine keeps that order, and an initiative added on the other machine lands after the initiative it followed there.
Two changes collide when they change the same initiative or slice differently, reorder the roadmap differently, or merge into a record that fails validation, such as a dependency cycle between two slices.
An initiative's coordination state merges as well, so a setting you change in the review app on one machine and an agent's state write on another both survive, and both machines' history entries are kept.
In coordination state, different settings, gates, active slices, closed gates, and evidence paths merge, and a gate or active slice ended on one machine stays ended.
A setting changed differently on both machines keeps your later change from the review app, and a gate answered differently on both machines keeps the earlier answer.
Coordination state collides when two agents set one setting differently, when a gate's question or options differ between the machines, when one slice's active work or another field such as `next` changed differently on both, when the merged state fails validation, or when it exceeds 1 MiB without its history and closed gates.
An initiative's coordination state stays within 1 MiB.
When a write or a merge would exceed that, the oldest history entries give way first and then the oldest closed gates, so your settings and open gates are always kept, and a write always keeps the history entry of the change it records.
A history entry or closed gate that gave way on either machine stays gone after a merge, and an agent is never told about it later.
A write is refused with `artifact_too_large` only when the state exceeds 1 MiB with all of its history and closed gates gone.
A work item's shaping record merges too, so inputs, findings, research gaps, and cited ADRs that agents add to one item on two machines all survive, and the record keeps the later of the two change times.
A shaping record collides when one entry changed differently on both machines, when its entries were reordered differently, or when another field, such as a ready mark, changed differently on both.
Other records, such as slice claims, collide whenever Git cannot merge their lines.
In a collision the first push wins.
The machine whose push lost keeps the upstream version and saves its own version under `.prism-sync/conflicts/<time>/` in the store, so no bytes are lost.
The next Prism tool result on that machine names the record and the saved file, so the agent that made the change learns of it.
Compare the saved file with the current record, and redo the change through Prism's tools if it still matters.
When this machine removed a record, such as an initiative's coordination state or the roadmap, while another machine changed it, the sync keeps the other machine's version and saves nothing, and the next tool result lists the record under a line that begins `Store sync undid this machine's removal of`, as `- .prism/<path> in the record store at <store>`.
Read the record again, and redo the removal if it still matters.
Prism never replaces a record that changed while a merge was running: it leaves the branch where it was and resolves the change on the next sync.
Prism reads every JSON file of the store, whether a record, a status record, a comment, an artifact's identity, a move ledger, or a repository registration, as damaged when it nests arrays and objects more than 64 levels deep, which Prism never writes, so a file that a sync brings in such a form stops no tool call and no review page: each reader leaves it out as it leaves out any file that is not valid JSON, and a merge of such a record collides.
Two records whose paths differ only in letter case settle the same way on file systems that ignore letter case, as macOS and Windows use by default: a sync removes the spelling that lost before it writes the upstream's, and gives a folder that still holds other files the upstream's spelling.
A sync saves the local versions that lost under `.prism-sync/saving/` before it replaces any file, so a sync that stops partway, for example because its server exits when the host closes, loses none of them.
The next sync on that machine moves the versions of the files the stopped sync replaced to `.prism-sync/conflicts/` and drops the others, which the merge saves again when it runs, even when such a file changed in between, so each lost version is saved once.
Each saved version stays pending in `.prism-sync/notices/` until a tool result has named it, so a sync that stops after it saved a version and before its status was written still has the version named by the next server's tool result.
Only a result that the server writes to its host counts, so any call that the host cancels before its result is written, such as a `wait_for_user_gate` or a slow `update_coordination_state` you stop with Esc, gets no response and leaves the version pending for the next result, and so does a call that the session's end aborts.

## When a newer Prism changed the store

A store records its format in `store-format.json` at its root, as `{ "schemaVersion": 1, "format": 1, "release": "<release>" }`, where `release` is the Prism release that raised the store to that format.
The first write of a Prism release to a store that records no format writes this file with format 1 and its release beside the write, and every sync shares it.
No write records a format above 1 by itself: format 2 records only when a person raises the store to it, as [Stop older releases from writing](#stop-older-releases-from-writing) describes.
When two machines change the file, a sync keeps the version with the greater format, or the upstream's of two equal formats.
A store's format is the greatest that `store-format.json` records on disk, at the tip of the store's branch, and at the upstream that its last fetch brought, and a file that does not hold such an object counts as newer than every format.
While a store's format is newer than the running Prism understands, Prism changes nothing in the store: each tool call that would change a store file, such as `update_initiative`, `update_roadmap`, `update_artifact`, `update_coordination_state`, or `verify_slice`, is refused with `store_format_newer` before it changes anything.
The refusal's message names the release that wrote the store and asks you to update Prism to it or later, and its data carries `storeFormat`, `format`, `release`, and `heldChanges`.
Reads keep working, and the first result of a Prism server that reads such a store carries the same message once for each format and release it meets.
Prism's own background work changes nothing in such a store either: it renews no claim, moves no checkout's records or artifacts into the store, starts no format migration run, and marks no shipped history, and a checkout's files that it does not move stay where they are.
A sync that fetches an upstream of a newer format still commits this machine's changes on the store's branch, but it merges nothing, pushes nothing, and changes no file on disk.
Its status, which `storeSync` in the review app's `/api/index` answer carries, has the state `format_newer` with the same message, `storeFormat`, `release`, `heldBy`, the release that held the changes, and `heldChanges`, the number of shared store files that the branch changed since its last commit that the upstream holds.
Every later sync of that release holds the same changes again, and the `heldChanges` of each refusal counts them.
The review app shows such a store as read-only: its `/api/index` answer carries `storeFormat`, which is `{ readOnly: true, storeFormat, format, release, heldChanges, message }` with the refusal's values and message, and null while the store accepts writes.
The status bar's sync label then reads `Read-only · needs Prism <release>`, or `Read-only · needs a newer Prism` when the store names no release, in the danger color whatever the sync state.
The store's details show the refusal's message at the top and, under **Local changes**, how many local changes its syncs hold, such as `3 local changes held` or `No local changes held`.
Every action that would change the store shows as unavailable with the same message as its reason, and applying one answers 409 with `{ code: "store_format_newer", message }` and changes nothing, while actions on the index, this computer's settings, and coding agents stay available.
Update Prism to the named release or later, and writes work again.
The first sync of the updated Prism that merges and pushes brings the held changes in as it merges any local change, and its status carries `heldIn: { release, applied, saved }`.
`applied` counts the held files whose version, or removal, the store now holds as this machine wrote it, as this machine changed it again since, or combined with the other machine's change, together with the files that Prism generates from them, such as generated views and identity files.
`saved` lists `{ path, savedAs, reason }` for every other held file, with `reason` either the upstream changed the same record or the merged record would be invalid, so `applied` and `saved` together count every held change.
Its `savedAs` is the copy of this machine's version under `.prism-sync/conflicts/` that the merge saved, or that the sync saves then when the upstream's version replaced the file without one, and for a removal that the merge undid, the conflict folder whose note names it.
A sync that cannot fetch, merge, or push keeps the held changes on the branch, and the next sync tries again, still reporting each copy that the stopped sync's merge saved.
A sync that held no change brings nothing in and reports no `heldIn`.
The next tool result of one Prism server on the machine then says once how many held changes reached the store, and names each saved file with its saved copy and why it was saved, and a Prism server started later on that machine does not say it again.
`PRISM_STORE_FORMAT` set to a whole number below the release's format makes a Prism process act as a release of that format, which is meant for tests; no value lets a Prism write a store of a newer format.

### Stop older releases from writing

Prism releases that understand store format 2 record each store write they make on the machine, so a sync pushes only those, while older releases record none and push whatever differs on disk.
Raising the store to format 2 makes every older release refuse to change it, as above, while their sessions keep reading it.
Before you raise it, the review app lists who still writes the store with an older release: `GET ./api/store/writers` answers `{ storeFormat, raised, writers: [{ author: { name, email }, lastWrote, commit, commits }], scanned, complete, revision }`.
A writer is the Git author of commits on the store's branch or its fetched upstream whose message starts with `prism: ` and that carry no `Prism-Writes: own` trailer, with the time and id of the newest such commit and their number, newest first.
Older releases name no machine, only the Git author of the store clone, so machines that share one Git identity show as one writer, and a commit made by hand shows as no writer.
The listing reads at most the newest 10000 commits, and `complete` is false when the history holds more.
`POST ./api/store/format` with `{ revision }`, the revision of the listing you saw, and the tab's write session writes `store-format.json` as `{ "schemaVersion": 1, "format": 2, "release": "<release>" }` and syncs it, answering `{ storeFormat: 2, release }`.
It answers 409 `writers_changed` with the current listing when the writers changed since, 409 `already_raised` when the store is already of format 2 or more, 409 `store_format_newer` while the store is of a format this Prism cannot write, and 403 `write_forbidden` without a write session, each changing nothing.
The review app offers this in the store details under **Older Prism writers**, as [the review browser guide](review-browser.md#older-prism-writers) describes.

## Read every scope

An agent lists and reads the artifacts of every scope the store holds through `get_artifact`: the workspace, each repository, and each repository's components.
Each listing entry carries the artifact's `location` in the store, its `scope`, and its `path` in the agent's checkout, which is null when that checkout configures no folder for its kind, and `location` also reads such an artifact.
`label`, a scope label as listings report it, such as `web` or `api/billing`, reads one scope's file at a path that several scopes hold; a read of such a path without it is refused with `artifact_ambiguous`, which lists the holding scopes, and an unknown label is refused with `scope_unknown`.
An agent changes only its own checkout's scopes, the workspace, its repository, and its components.
A change to a file that only another repository's scopes hold is refused with `scope_not_writable`, which names the scope, so make that change from a checkout of that repository.

## When two people change the same artifact

With store sync on, each `update_artifact` that changes a file, and each plan file or view that Prism writes into the store, is committed and pushed by the next sync without a further call.
Changes to different lines of one artifact on two machines merge, so in a file with one sentence per line, edits to different sentences both survive.
A file that is not text, such as an image, has no lines to merge, so a change to it on both machines counts as a change to the same line.
When both machines change the same line differently, one machine makes a file where the other made a folder of the same name, or the two machines write paths that differ only in letter case, the first push wins.
This holds on file systems that ignore letter case, as macOS and Windows use by default, as well: a sync removes the spelling that lost before it writes the upstream's, and gives a folder that still holds other files the upstream's spelling.
A change of a file's or folder's letter case on another machine, such as a removal of `plans/Foo` and a write of `plans/foo`, reaches every machine the same way.
The machine whose push lost keeps the upstream artifact and saves its own files under `.prism-sync/conflicts/<time>/artifacts/` in the store, so no bytes are lost.
Every artifact in the store has an identity, kept beside it in the file `artifact-identity/<location>`, which syncs like a status record.
Writing a file where the store holds none gives it a new identity, also when an earlier file at that path was removed, while editing or rewriting a file keeps its identity.
Moving a file to another scope with `move_scope`, or a generated view's move to its plans folder's scope, takes its identity, status record, comments, and notes to the new place and leaves nothing of it at the old one.
Removing a file removes its identity with it.
A file stored before Prism wrote identities, or whose identity file is damaged or copied from another file, has the identity that its place in the store gives, so an older store needs no migration.
No two files of a store share an identity, also when copied identity files would chain one onto another, so a merge never removes a file that neither machine removed.
A sync refuses an upstream that holds anything below `artifact-identity/` other than the identity file of an artifact's place, such as a file at `artifact-identity/plans`, where Prism keeps folders of identity files.
An entry at a file's identity path that is no identity file, such as a folder a sync brought, belongs to no file, so creating, moving, or removing that file replaces or removes it in the same update.
A sync merges each file by its identity rather than by its path, so a change that the other machine made at the old place before it synced, to the file's text, its status record, or its comments, lands on the moved file as if it had been made there.
So an approval answered on one machine while another moved the requirement approves the moved requirement, and a comment made meanwhile shows on it.
The text and the status record merge by lines there, so a change that only one machine made is kept, and one that both machines made to the same line keeps the upstream version and saves this machine's, as for any artifact; a status record is one line, so an approval answered on one machine while the other asked a new approval keeps the other machine's record, merges the approved status lines into the text, and saves and names the answered record.
A change made on a file that the other machine removed, whether or not that machine then wrote or moved another file to its path, never lands on that later file: the later file keeps its text, status, and comments, and the changed text, status record, and comments are saved under `.prism-sync/conflicts/<time>/` of the machine whose sync met the two changes and named in its next tool result.
A removal stands against every change of the other machine that left the file's text as it was, such as a comment, an approval asked, a request for changes, a status change alone, or a move to another scope, whichever machine synced first, so a file that the removing machine wrote or moved to that path keeps it.
Only an edit of the file's text that reached the store first, such as an approval, which rewrites the file's status lines, undoes the other machine's removal: the file comes back with the edit, a file that the removing machine moved to its path goes back to the scope it came from, and one that it wrote there is saved and named.
Every removal, move, or edit of this machine that a sync does not keep is named once in the next tool result: a saved copy names an edit, and a later file saved at the path also names the removal that gave way there.
Any other removal that a sync undid is listed under a line that begins `Store sync undid this machine's removal of`, as `- <path> in scope <scope>`.
A move to another scope that a sync sent elsewhere, as when both machines moved one file to different scopes, which keeps the other machine's scope, or when the path it was moved to keeps the other machine's file, is listed under a line that begins `Store sync undid this machine's move of`, as `- <path> in scope <scope>, which this machine moved to scope <scope>`, naming first the scope that the file stays in.
An artifact that one machine moved by removing it and writing similar text at another path is a new file there, so a change the other machine made at the old path is saved, and a file it added to a moved folder stays where it was written.
A status record or comment that a merge leaves where the store holds no artifact, such as one written on one machine while another removed the artifact, leaves the store and is saved under `.prism-sync/conflicts/<time>/`, and the next tool result names the file's path, its scope, and the saved copy.
The result quotes a saved comment's line and text only when the saved file is a comment in the exact form Prism writes, and names any other file there by its path, scope, and saved copy alone, so a file that a sync brings puts no other text before the agent.
A status record or comment whose place at the moved file would need a path longer than a store can share, a name of more than 200 bytes or a path of more than 512, is saved under `.prism-sync/conflicts/<time>/` too, while the rest of the change is placed.
The sync's message and the next tool result name it for that cause: they say whose change it holds, that its path would be too long at the file's new place, and name that place, where the store keeps the file without it.
Each file merges by itself, so a file that only one machine wrote stays, even in a folder that takes the place of a file both machines removed.
The next tool result of each running Prism server on that machine that uses the store names the artifact's path, its scope, and the saved copy, and a server started later names it too until a tool result has carried it.
The notes that name saved files and undone changes hold at most 32 KiB in one result: the lists of undone removals and moves come first, each list keeps the line that says what was saved or undone and why, entries past the bound are left out from the end, and a last line counts them, whether they name saved files or undone changes, and names the store's sync folder, which holds every saved copy.
Read the artifact again with `get_artifact`, and redo the change with `update_artifact` if it still matters.
A sync that starts while an artifact update is still writing commits, merges, and pushes nothing, so it never merges the upstream over a change in progress or over an artifact file, status record, or comment that no commit holds yet.
That is no failure: the store's last status stays as it was, so the review app shows no error, a slice start or a repository registration that waits for its confirming sync tries again, and the next sync, which the update's write schedules, syncs every change.
A sync saves the local versions that lost under `.prism-sync/saving/` before it replaces any file, so a sync that stops partway, for example because its server exits when the host closes, loses none of them.
The next sync on that machine moves the versions of the files the stopped sync replaced to `.prism-sync/conflicts/` and drops the others, which the merge saves again when it runs, even when such a file changed in between, so each lost version is saved once.
Each saved version stays pending in `.prism-sync/notices/` until a tool result has named it, so a sync that stops after it saved a version and before its status was written still has the version named by the next server's tool result.
Only a result that the server writes to its host counts, so any call that the host cancels before its result is written, such as a `wait_for_user_gate` or a slow `update_coordination_state` you stop with Esc, gets no response and leaves the version pending for the next result, and so does a call that the session's end aborts.

## Who works on a slice

Starting a slice, or starting the design of a scope, claims it for the agent session that does the work, so no other agent in any checkout or on any machine that shares the records starts it at the same time.
A claim covers the parts inside its slice, so a design claim on a scope also blocks a start of any slice inside it, and the reverse.
Two agents can still work on two independent slices of one initiative at once.
Another agent's start of a claimed slice is refused with `slice_claimed`, which names who holds it, for design or implementation, and until when, and that agent moves on to another slice.
Another agent's change to a claimed slice, such as a review, a verification, or a design proposal, is refused with `slice_claimed` too.
Work on a slice needs the claim of the session doing it: proposing or accepting a design, restoring frozen tests, reporting contract defects, finishing or blocking a slice, verifying it, and writing its review or design view are refused with `claim_required` unless the session's own live claim is on the slice or the scope that contains it.
The refusal says whether the session's claim expired or it never had one, and the agent claims the slice with `update_initiative` `claim`, which takes an implementation claim on a slice in progress and a design claim on any other slice, then carries on.
A dependents' run of a finished scope needs no claim.
A claim names its holder by the store's Git `user.name` and the host name, such as `Michael Rumyantsev on MacBookPro`, or by the host name alone when the store has no `user.name`.
A claim records the harness its agent runs in, as `harness` with its identifier in Prism's list of hosts, such as `claude-code`, `codex`, or `acp-<id>`, only from facts Prism checks about the calling session.
A Claude Code call names `claude-code` when Prism's own PreToolUse hook recorded its tool use in the last 24 hours, whether the main agent or a sub-agent made it.
A Codex call names `codex` when its metadata names a Codex session that Prism's session-facts hook saw in the last 24 hours, whichever thread calls.
A session that Prism launched names the host of its launch record on this machine, for the update's initiative and the checkout's record store.
A claim records no harness when no such fact names one, or when two facts name different harnesses, so a script that starts its own Prism server, or an ACP agent that Prism did not launch, shows its harness as `Agent`.
A claim also records, as `client`, the name the agent's MCP client gives itself: its `title`, or else its `name`, exactly as written, when that is 1 to 128 characters long, not only whitespace, and free of control characters.
That name never decides the harness, so a client that calls itself `Claude Code` records the harness only when Prism's hook saw the call.
A claim written by an earlier release names its client by `host`, which Prism reads as the client's name and never shows as the harness.
A claim records the model of its agent, as `model`, only when the session's main agent took it and Prism's session-facts hook observed that agent's model, such as `claude-opus-5-5`.
A sub-agent's claim records no model, and nor does a call that Prism cannot attribute to the main agent, such as a Claude Code call whose tool use Prism's hook did not record or a Codex call whose metadata names no thread.
Each renewal of a main agent's claim writes the session's model as it is then, so a change of model reaches the claim within one renewal.
A claim records the session behind it, as `session` with its `kind` and the host's own `id`, only when the host gives a session that a person can open from a link: today that is Claude Code on the web, whose session `cse_<id>` opens at `claude.ai/code/session_<id>`.
A Claude Code sub-agent's claim records the session of the agent that started it, which is the one a person opens.
A local Claude Code or Codex session, a Codex call, and a session that Prism launched record no session, and a launched session's claim leads to its launch on the Agents page instead.
The session's id is kept in the shared store as it is, and its link opens only for the session's owner.
`get_initiative` lists each live claim under `claims`, with its `host`, `client`, and `model` when the claim records them.
Every view names the harness as `host` by the label Prism's list of hosts gives it on the machine that shows it, such as `Claude Code` or an ACP agent's label, or by its identifier when the list does not name it, and names the client's own name apart as `client`.
The review browser shows each claim's holder, activity, and time left on the slice board, the slice list, and the slice page, and marks the slices inside a scope that a design claim covers.
A claim that lapsed without a release shows as expired until someone claims or releases the slice.

With store sync on, a start or a release waits for one sync before anything else in the update is written, so two machines never both believe they started the same slice.
The machine whose sync loses is refused with `slice_claimed`, none of that update applies, and its store shows the other machine's claim.
A release that loses to the holder's renewal pushed first is refused the same way.
A start while the store's remote cannot be reached is refused with `claim_unconfirmed` and leaves no claim; start the slice again when the remote is back.
Without store sync, a claim protects the slice between every checkout that shares the store folder.

The server renews its claims every 10 minutes while it runs, and a claim expires 30 minutes after its last renewal, judged by each machine's clock.
A slice whose session ended without finishing frees itself that way, and the next start names the holder whose claim expired.
A server never renews a claim that expired, for example while its laptop slept, or that someone released or took over; its next `get_initiative` or `update_initiative` result for the initiative lists the claim under `lostClaims`.
Claims are kept apart from the initiative record, so renewals never collide with someone else's edit of the slice.
A claim ends when its slice is done, blocked, or back to not started, or when the design proposal of its scope is accepted.
In Claude Code and Codex a claim belongs to the session, so a server that the host restarts in the same session keeps its claims and renews them again after its first initiative read or update.
Claude Code names the session in the server's environment, and Codex names it in each tool call, so sub-agents in Codex share their session's claims as subagents in Claude Code do.
Older Codex releases, such as 0.155, name the session only in the call's turn metadata, which Prism reads too.
On a host that gives the server no session identifier, a claim belongs to the server process, and a restarted server gets a new holder.
To free a slice sooner, for example after such a restart, ask your agent to send `update_initiative` with a `release_claim` operation for the slice.
Anyone may release any claim, and the initiative's history records who released whose claim.

## Sync status

The review browser's status bar names the record store and when it last synced, and `.prism-sync/status.json` in the store holds the details.
While files that Git tracks under a checkout's requirements, ADRs, plans, glossary, or roadmap paths still wait in the checkout, the status bar warns of them beside the store, and an agent's Prism tool call in the checkout moves them into the store and reports each move or why a file stays, while the review browser itself never moves them and lists only the store's copies.
An agent session moves a checkout's files once, so a file that Git starts tracking after that move waits for the next session.
A moved file leaves the checkout only right before Prism writes the result that reports it, so a tool call that Prism refuses or that you interrupt writes the store's copies but leaves the files in the checkout, and the next tool call whose result is written removes them and reports the move.
An interruption that comes after a file left the checkout but before the result was written can leave that removal unreported, so the first Prism tool call of each later agent session reports such a file as moved earlier, with the tracked files that still name its old path, until you stage or commit its removal.
Files that a move kept in the checkout, such as an image in a plan folder or a file whose store copy differs, are counted apart beside the store as a plain note, without names, since they stay until a person settles each as the move's report said, and no tool call moves them.
When the last sync did not succeed, clicking the sync state opens its message, its time, and every saved conflict.
A copy that a sync saved under `.prism-sync/conflicts/` keeps the sync state in the warning tone, such as `Synced 2 min ago · 1 saved conflict`, after later syncs go through and after an agent's tool result named it, because only you can tell whether the change it holds still matters.
The warning clears once no saved copy is left under `.prism-sync/conflicts/` in the store, so remove each copy there when you have redone or dropped its change; a failed sync's danger tone still outranks it.
Each saved conflict shows the saved local copy against the current record as a diff, so you can ask an agent to redo the change that lost.
A saved copy or current record larger than its kind's limit, or one that is a link, shows its size and where the copy stays instead, because Prism reads none of its bytes.
The list shows saved records with their diffs, and below them names each other saved copy, such as an artifact's, by where it waits, while the next tool result names a saved artifact to the agent as described above.

| State | Meaning | What to do |
| --- | --- | --- |
| `ok` | The last sync committed, merged, and pushed; a file it left out is listed under `withheld`, and its message names it with the fix that fits its reason, a file it set aside because it differed on disk without a change that Prism made on this machine is listed under `setAside` with its saved copy, a file it wrote back is listed under `restored`, and a file it could not set aside is listed under `notSetAside`. | Nothing, or give each withheld file the fix that the message names for it. |
| `conflicts` | A record, an artifact, or a README, license, `.gitattributes`, or `.gitignore` at the store's root changed on both sides in a way that does not merge, so this machine's version is saved under `.prism-sync/conflicts/`; where this machine's removal of an artifact stands against the other machine's comment or status record, that change of the other machine is saved there instead, a comment or status record of either machine whose path would be too long at its moved artifact's new place is saved there too, and a local removal that gave way saves nothing. The message says whose copy each saved file holds and why. | Review the saved file. |
| `no_upstream` | A path store's branch has no upstream, so Prism only commits locally; a remote store sets its upstream on its first sync instead. | Set an upstream with `git branch --set-upstream-to`. |
| `not_a_repository` | Sync is on, but the store is not the top of a Git checkout. | Clone the store, or turn sync off. |
| `fetch_failed` or `push_rejected` | The remote could not be reached, sent an object that fails Git's object checks, refused the push, or kept moving for three attempts. | Check access to the remote; Prism retries on the next write or read, and a commit whose objects fail the checks needs removing from the remote's history. |
| `merge_failed` | A file other than a record, an artifact, or a README, license, `.gitattributes`, or `.gitignore` at the store's root conflicted, a record or an artifact stayed locked through every attempt, the store's branch and its upstream share no commit, the merge would hold a file Prism does not write and a file Prism writes whose paths differ only in letter case, or the upstream's branch holds a file larger than its kind's limit or a comment folder of more than 1000 comment files, the branch to push, or a commit of it that the remote lacks, holds a file larger than its kind's limit, the upstream's branch or the branch to push holds an entry that no store may hold, such as a symbolic link, a submodule link, the sync folder, a name that Windows refuses, a path that is not UTF-8, a name too long for some machine, or two paths that differ only in letter case, the push would send an object that fails Git's object checks or a history that lists more than a sync reads, or the tree to push, this machine's changes merged with the other machine's as fetched, would hold more than 250000 files. | Read the status message; a busy record clears on its own, a store past 250000 files needs files that it no longer needs removed from it, an entry that no store may hold, a file over its limit, or a comment folder over 1000 needs a commit on the remote's branch, made from a separate clone, that removes or shrinks the path the message names, and an object that fails the checks, or a file over its limit that a commit made by hand put on the branch to push, needs the commit that holds it taken off the store's branch with the `git reset --soft` or `git update-ref -d HEAD` command that the message gives, or, where the message gives no command, the change it names instead. |
| `own_writes_unreadable` | A record of own writes under `.prism-sync/own-writes/` is no record that this Prism reads, as when a newer Prism wrote it, so the sync committed, set aside, merged, and pushed nothing; the status lists the records under `unreadable`, and the review browser shows `Records held for a newer Prism`. | Update Prism on this machine. |
| `git_failed` | Git failed for another reason, such as a leftover `.git/index.lock`, or this machine's Git is older than 2.25; any other error inside a sync is reported this way too, and never stops the server. | Fix the store with Git, or update Git; Prism never deletes Git's locks. |

## Cloud sessions

A cloud session clones a remote store into its own application folder on its first record access, like any other machine.
The session needs read and push access to the store repository, so add the store repository to the project's repositories, or otherwise let the session reach it with push access.
A cloud session that attached the store repository with push access could push to the store's `main` branch in a test on 2 November 2026, so sync works there without changes.
A session that may push only its own `claude/...` branch reports `push_rejected` and keeps its records in its own clone until a person merges them.
A path store such as `Store: ../prism-store` still works in a cloud session, because the session clones each of its repositories next to each other under `/home/user/`.
A session that starts in `/home/user/`, above those checkouts, passes the checkout it works in as `projectRoot`: Prism serves the folder where the session started and every folder below it, and refuses any other.

## How it works

The [external record store](../ADRs/workflow-records/external-record-store.md) and [Git sync](../ADRs/workflow-records/record-store-git-sync.md) decisions define the rules, and [record-store-architecture.puml](../ADRs/workflow-records/record-store-architecture.puml) shows how checkouts, the store, and the remote fit together.
The [slice claims](../ADRs/workflow-records/slice-claims.md) decision defines who may work on a slice.
