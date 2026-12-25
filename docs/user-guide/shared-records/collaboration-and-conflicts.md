---
title: Claims, conflicts, and compatibility
description: "Coordinate slice work with claims, handle record and artifact merge conflicts, and understand store format compatibility."
---

# Claims, conflicts, and compatibility

## Slice claims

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
The review app offers this in the store details under **Older Prism writers**, as [the review app guide](../review-app/index.md#older-prism-writers) describes.
