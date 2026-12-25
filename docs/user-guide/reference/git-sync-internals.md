---
title: Git sync and code clones reference
description: "Shared store layout, raw-bytes Git sync, config/ref isolation, local remote hardening, limits, push checks, and bare code clones."
---

# Git sync and code clones reference

## Shared store layout and raw-bytes sync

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
A change made by hand in the store's clone reaches the store only once it is taken in before the next sync, as [Take a change made by hand](../shared-records/setup-and-sync.md#take-a-change-made-by-hand) describes.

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

## Git configuration and ref isolation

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

## Local and file-URL remote hardening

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

## Branch, path, and tree safety checks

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

## File size and count limits

A store holds at most 250000 files in all, a sync never leaves a file out to stay within that bound, and no commit of the store's branch holds more.
A sync always fetches and judges the tree it would push, this machine's changes merged with the other machine's as fetched, so where this machine's own changes alone would pass 250000 files but the other machine removed enough, the sync commits only the merge of both and pushes it.
When the merged tree would pass 250000 files, the sync commits, merges, and pushes nothing and ends with `merge_failed` and a message that gives that count and the bound.
The store's branch and every file on disk stay as they were, and no file is listed under `withheld` for that bound.
The one exception is a sync whose first push lost to another machine that pushed first: it keeps the merge it already made, which is within the bound, and its message says so, while this machine's later changes stay on disk.
Remove files that the store no longer needs, on this machine or another, until it holds at most 250000, and the first sync after that shares every change of both machines, moved artifacts and the comments and status records of each artifact among them.

Every kind of file that a store shares has a size limit well above the largest file of that kind that Prism or a Git host writes:

| Kind | Store path | Limit |
|---|---|---|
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

## Push object checks and recovery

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

## Automatic code clones

Prism keeps a copy of the code of every repository that a workspace's store registers, on this machine, also when this machine has no checkout of it, and nobody turns it on or off.
It starts cloning a repository as soon as the workspace is listed, or at the workspace's next fetch after the store registers the repository, and each repository clones on its own, so one whose remote answers slowly holds no other.
Prism runs at most four clones and fetches of code at once, and the others wait their turn, so a store that registers many repositories never starts many Git processes at once.
Prism clones the first network remote that the store's registration of the repository lists, with this machine's credential helpers and SSH keys and without asking for a password on a terminal, into `code/` of its state directory, one clone per remote.
A network remote is a URL `<scheme>://[<user>[:<password>]@]<host>[:<port>]/<path>` whose scheme is `https`, `http`, `ssh`, or `git` in lower case, such as `https://github.com/acme/lib.git` or `ssh://git@github.com/acme/lib.git`, or the scp form `[<user>@]<host>:<path>` such as `git@github.com:acme/lib.git`.
Prism registers a checkout's SSH remote without its user, so `git@github.com:acme/lib.git` is registered as `github.com:acme/lib.git`.
Prism clones such a remote as it is registered first, so a `User` that your SSH configuration sets for the host is used, and when that sign-in is refused it clones it as the user `git`, which GitHub, GitLab, and Bitbucket expect.
The clone keeps the spelling that worked, so its later fetches use it too.
A `git` URL has no user part, because Git looks up a `git` URL's whole authority as its host.
A user or password holds only letters, digits, and `.`, `_`, `~`, `+`, and `-`, as in `https://x-access-token:<token>@github.com/acme/lib.git`, a host holds letters, digits, dots, and hyphens and starts with a letter or digit, a port holds digits, and a path holds those characters of a user and `/`, with no `.` or `..` segment between slashes.
Any other remote, such as a path, a `file://` URL, a URL of another scheme or of an upper-case scheme, or a `<transport>::<address>` remote, counts as no network remote.
So does a remote with any other character, such as a `%` escape, a bracket, a second `@`, a `\`, `?`, `#`, a space or another control character, or a character outside ASCII, because Prism and Git could read such a remote as naming different hosts or paths, and a clone is always named after the host that Git contacts and the path that Git asks it for.
A remote whose path needs a percent escape, such as `%20` for a space in a project name, is therefore not accepted, and its repository shows the no-network-remote message below; spell the remote without the escape where its host allows it.
An IPv6 address in brackets as a host is not accepted either.
Every Git command of a code clone uses only the `https`, `http`, `ssh`, `git`, and `file` transports, `file` for your own `url.<base>.insteadOf` that points a remote at a local mirror, and starts no remote helper other than Git's own for `https` and `http`.
Of those, it uses only the ones that your own Git policy allows, so a stricter policy of yours holds for code clones too: your `GIT_ALLOW_PROTOCOL` when it is set, else `protocol.<name>.allow`, else `protocol.allow`, else Git's default.
Prism reads a `protocol.allow` or `protocol.<name>.allow` value as Git does, `always`, `user`, or `never` in any letter case, and any other value refuses the transport.
A `user` value allows the transport while `GIT_PROTOCOL_FROM_USER` is unset or true as Git reads a boolean, such as `true`, `yes`, `on`, or a nonzero number such as `2`, and refuses it while the variable is `false`, `no`, `off`, empty, zero, or a value that Git does not read as a boolean.
Prism reads that policy again at the start of each clone and fetch, and a clone or fetch over a transport that your policy refuses fails, and the repository shows **Unreachable** with Git's reason.
The clone is bare and blobless: it holds every branch of the remote with its commits and folders, and it fetches a file's contents only when someone opens the file, so it uses little disk.

While Prism first clones a repository, its row in the Code page's tree shows **Preparing**, and once the clone ends the row opens its files in the same page, without a reload.
When the first clone fails, the row shows **Unreachable** with Git's reason on hover and opens nothing, a file of that repository shows an **Unreachable** notice with the reason, and Prism keeps no folder and tries the clone again at a later fetch, after a wait that starts at one minute and doubles after each failure, up to one hour.
A repository whose registration lists no network remote is **Unreachable** too, with `The store's registration of <repository> lists no network remote, so Prism keeps no clone of its code.`
Prism cannot read a registration whose file in the store's `repositories/` folder is a link, a folder, or another file that is not a regular one, is larger than 64 KiB, is not JSON or nests more than 64 levels deep, or holds no JSON object with a `remotes` list, just as the store's own tools set such a file aside.
Prism never reads such a registration as listing no network remote, and a `removedAt` in it removes nothing.
A repository whose registration Prism cannot read is **Unreachable** too when Prism has not read that registration since the app started or never cloned the repository on this machine, with `Prism cannot read the store's registration of <repository> in repositories/<repository>.json, so it keeps no clone of its code.`
That holds even when a clone of it from before a restart is still in `code/`: the Code page opens none of its files, and the clone stays on disk until Prism reads the registration again.

Each fetch of the workspace also fetches every clone, bringing new branches and dropping branches that left the remote.
When a repository's remote cannot be reached after a clone, the Code page shows it as **Unreachable** with Git's reason, and the clone keeps what it fetched last.
The clones survive a restart of the app, which fetches each one again without any request.
When the store's registration of a repository is removed, or an added workspace leaves the switcher, Prism deletes the clone unless another workspace on this machine still registers the same remote.
A clone whose registration or workspace left while the app was stopped is deleted once every listed workspace has read its store's registrations after the start.
A repository that Prism was already showing when its registration became unreadable keeps its state and clone until Prism reads the registration again.
While any listed workspace has a registration that Prism cannot read, Prism deletes no clone whose registration or workspace left while the app was stopped, since that registration may name it.
When the store's `repositories/` folder itself is a link, Prism never follows it, as the store's own tools refuse it, and keeps the repositories, states, and clones it read before.
The Code page reads a file's line counts, differences, and conflicts only when you open the file.
It shows no secret, binary file, or file over 512 KiB, and it never names the Git host's address.
Code clones never show a password prompt or a credential dialog, because a teammate can change the remote they fetch from; they sign in only through a credential helper or SSH key that answers without asking.
