---
title: Set up and sync a record store
description: "Configure a remote or local record store, name workspaces and repositories, and inspect or troubleshoot sync status."
---

# Set up and sync a record store

Machine records live under `.prism` by default.
To share records across worktrees, clones, or teammates, point your repository configuration at an external record store.

## Share records between machines

1. Create an empty repository for the store on your Git host, for example `you/prism-store`, and give everyone who works on the project push access to it.
   A README or a license that the Git host adds is fine, and Prism keeps any other file in Git only, never on disk.

2. Add `store` and `repository` in `.prism/workflow.yaml` (or a `## Workspace` section in `.prism/workflow.md`):

   ```yaml
   store: git@github.com:you/prism-store.git
   repository: api
   ```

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

### Application folder

The application folder is `~/Library/Application Support/Prism` on macOS, `%LOCALAPPDATA%\Prism` on Windows, and `$XDG_STATE_HOME/prism` or `~/.local/state/prism` elsewhere, and `PRISM_REVIEW_APP_DIR` overrides it.
The access waits for the clone, and every later access on the machine uses it.
Every checkout, worktree, and host on the machine whose configuration names a spelling of the same store identity shares that one clone, so Claude Code and Codex read and write the same clone.
See [Store and server upgrades across releases](../reference/upgrading.md#store-and-server-upgrades-across-releases) if an older clone from Prism 0.16 or 0.20 moves to this layout on first access.

A preview plugin, one whose root holds `channel.json`, uses the same folder with `-preview` appended to its last name, such as `~/Library/Application Support/Prism-preview`, `%LOCALAPPDATA%\Prism-preview`, `$XDG_STATE_HOME/prism-preview`, or `<PRISM_REVIEW_APP_DIR>-preview`, unless that name already ends in `-preview`.
Its personal server, settings, logs, and `stores` folder live there, apart from those of stable Prism, so a stable and a preview server run at once.
A preview never clones a store: a record access whose clone is missing from the preview's `stores` folder is refused with `store_unavailable`, and the message names the command of the stable Prism that prepares the clone on the preview's own branch.
A preview also refuses with `store_unavailable`, and writes nothing, a store named as a local folder, a folder store added as a workspace, and a project that names no record store and keeps its records in the checkout, because it uses only the prepared clone of a store named by a Git remote.

### Switching to a preview and back

Run `node <stable Prism>/dist/server/cli.mjs channel pr <N>` from the stable plugin to move Claude Code and Codex onto the preview of pull request `<N>` of `unhumankind/Prism`, and `channel stable` to move them back.
The switch reads the pull request's `Preview` status from GitHub, with `GH_TOKEN` or `GITHUB_TOKEN` when one is set, and stops without changing anything while the preview was never requested, is still building, or failed.
Before any preview code runs, it pushes a restore tag `prism-restore/<machine>/pr-<N>/<time>` and a branch `prism-preview/<machine>/pr-<N>` at the tip of each store's stable branch, and leaves the preview's clone of the store on that branch; the stable branch and the stable clone are never changed.
It then disables the stable plugin in each harness, installs `prism@prism-preview` from a catalog it writes under the application folder, and records what it changed in `preview-switch.json` there.
`channel stable` removes the preview, enables the stable plugin again where the switch disabled it, stops the preview's personal server, and removes the record.
A Claude Code or Codex session that is already open keeps the plugin it started with, so only sessions started after either command use the new channel; restart an open session to move it.

### Automatic sync behavior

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

Setting `storeSync: off` in `.prism/workflow.yaml` (or `- Store sync: off` in `.prism/workflow.md`) keeps the clone without fetching, committing, or pushing after the first clone.
Prism never deletes, replaces, or rewrites the history of a clone it made.

Syncing requires Git 2.25 or later, so the Git that Xcode's command line tools, Ubuntu 22.04, or Debian 12 installs syncs.
On an older Git, every record operation of a remote store, or of a path store with sync on, fails with `store_unavailable`, and the message names this machine's Git version and the minimum.
SSH runs in batch mode unless you configured an SSH command, and Git never prompts, so a remote that needs a passphrase or password prompt fails instead of hanging.
Use an SSH agent or a Git credential helper for a remote that needs credentials, because a token in the URL stays in the clone's Git configuration, although Prism leaves it out of every message and status.

These problems make every record operation fail with `store_unavailable`, and the message names the remote without any user name or token:

- The clone failed, for example because the remote cannot be reached, sent an object that fails Git's object checks, or holds an entry that no store may hold; Prism leaves no partial clone behind and tries again on the next access.
- A folder already sits at the clone path with another origin; Prism leaves it untouched, so move it away.
- This machine's Git is older than 2.25; update Git.

The first record access from a checkout moves its existing records into the store, as described below.
For raw-bytes sync guarantees, Git configuration isolation, size limits, and object checks, see [Git sync and code clones reference](../reference/git-sync-internals.md).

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
The review app's store details offer the same under **Changes made outside Prism**, as [the review app guide](../review-app/index.md#changes-made-outside-prism) describes.
From code, `takeHandChanges(store, files)` and `takeSavedCopies(store, savedCopies)` from `dist/server/workflow/record-store-sync.mjs` do the same without the sync.

## Share records between checkouts on one machine

1. Create a folder outside the project, for example next to it:

   ```sh
   mkdir ../prism-store
   ```

2. Add `store` and `repository` in `.prism/workflow.yaml` (or a `## Workspace` section in `.prism/workflow.md`):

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
The result of the tool call that made the move lists the moved records and the conflicts, and a move made on a review browser request is listed instead by the next Prism tool call from that checkout, in any agent session on the machine.
Copies of those records that other checkouts still hold under `.prism` are ignored from then on, so a record you removed from the store stays removed, and you can delete the copies.

## Sync a path store yourself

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
Without `storeSync: on` in `.prism/workflow.yaml` (or `- Store sync: on` in `.prism/workflow.md`), Prism never runs Git in a path store, and you can commit and push it yourself.

## Name the workspace

The checkouts that share one store form one workspace, and the store keeps its name, so every checkout, repository, and machine shows the same name.
Ask the agent to name the workspace, and it records the name with the `set_workspace_name` operation of `update_roadmap`.
A name is one line of at most 64 characters, and an empty name clears it.
The name is kept in the store's roadmap record and appears as a `Workspace:` line at the top of the generated roadmap Markdown.
Until a name is set, the review browser names the workspace after the store's folder, or after its repository for a remote store, such as `prism-store`.

## Name each repository

One store can hold the records of several repositories, so each repository that uses a store must name itself with `repository` in `.prism/workflow.yaml` or a `Repository` line under `## Workspace`, beside `Store`.
Every clone, shallow clone, fork, worktree, and machine reads the same committed name.
Without `Store`, record operations need no `Repository` line and ignore one, which then only names the repository's [components](../workflow/components-and-dependents.md).

A name has 1 to 64 lowercase letters, digits, hyphens, or underscores, starts and ends with a letter or digit, and is no Windows device name (`con`, `prn`, `aux`, `nul`, `com0` to `com9`, or `lpt0` to `lpt9`).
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
|---|---|---|
| `repository_name_missing` | The configuration names a store but no repository. The message shows the `- Repository: <name>` line to add under `## Workspace`. | Add the proposed line to your workflow configuration and commit it. |
| `repository_name_invalid` | The name breaks the naming rules. | Use the proposed name. |
| `repository_name_taken` | The name is registered for other remotes, and the checkout's history cannot prove it is the same repository. The message names both remotes and why, such as a shallow clone. | For the same repository moved on its host, run `git fetch --unshallow` in a shallow clone; otherwise use the proposed name. |
| `repository_remote_registered` | The checkout's remote is already registered under another name. | Use the name it is registered under. |
| `repository_unconfirmed` | Store sync is on, and the sync that confirms a new registration failed, for example because the store's remote cannot be reached, so the registration was withdrawn; or, whatever the checkout's own store sync setting, another check's new registration that decides this check is still being confirmed. The message names the sync state, and `proposed` is the name itself. | Try again once the remote is reachable, or in a moment while a registration is being confirmed. |

The proposed name is the registered name that would accept the checkout, or else the last part of its remote's path without `.git`, or its folder name without a network remote, made valid and given a suffix such as `-2` when another repository holds it.
When Git cannot read the checkout's configuration, Prism asks again for about a second and then fails the operation with `store_unavailable`; it registers nothing, and the next operation asks Git again.
The review browser hides the records and artifacts of a refused checkout as it does for an unavailable store, and shows the refusal's message as the reason.

Each machine remembers where its checkouts of each named repository are, in `checkouts.json` in Prism's application folder, beside the store clones.
A server lists its checkout once its name is first accepted: at start when the host names the project, as Claude Code does, or else at its first tool call, as in Codex.
A refused or unnamed checkout is not listed, and a listed folder that no longer names the same store and repository leaves the list when another checkout of that repository is listed.
The list never leaves the machine, and no checkout path is written to the store.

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

## Sync status and troubleshooting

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
The list shows saved records with their diffs, and below them names each other saved copy, such as an artifact's, by where it waits, while the next tool result names a saved artifact to the agent as described in [When two people change the same artifact](collaboration-and-conflicts.md#when-two-people-change-the-same-artifact).

| State | Meaning | What to do |
|---|---|---|
| `ok` | The last sync committed, merged, and pushed; a file it left out is listed under `withheld`, and its message names it with the fix that fits its reason, a file it set aside because it differed on disk without a change that Prism made on this machine is listed under `setAside` with its saved copy, a file it wrote back is listed under `restored`, and a file it could not set aside is listed under `notSetAside`. | Nothing, or give each withheld file the fix that the message names for it. |
| `conflicts` | A record, an artifact, or a README, license, `.gitattributes`, or `.gitignore` at the store's root changed on both sides in a way that does not merge, so this machine's version is saved under `.prism-sync/conflicts/`; where this machine's removal of an artifact stands against the other machine's comment or status record, that change of the other machine is saved there instead, a comment or status record of either machine whose path would be too long at its moved artifact's new place is saved there too, and a local removal that gave way saves nothing. The message says whose copy each saved file holds and why. | Review the saved file. |
| `no_upstream` | A path store's branch has no upstream, so Prism only commits locally; a remote store sets its upstream on its first sync instead. | Set an upstream with `git branch --set-upstream-to`. |
| `not_a_repository` | Sync is on, but the store is not the top of a Git checkout. | Clone the store, or turn sync off. |
| `preview_branch_required` | A preview of a pull request found its store clone on a branch other than `prism-preview/<machine>/pr-<N>` of its pull request, or tracking another branch, so it committed, fetched, merged, and pushed nothing; the records it wrote stay on disk. | Run `node <stable Prism>/dist/server/cli.mjs channel pr <N>` from the stable Prism to prepare the clone on its preview branch. |
| `fetch_failed` or `push_rejected` | The remote could not be reached, sent an object that fails Git's object checks, refused the push, or kept moving for three attempts. | Check access to the remote; Prism retries on the next write or read, and a commit whose objects fail the checks needs removing from the remote's history. |
| `merge_failed` | A file other than a record, an artifact, or a README, license, `.gitattributes`, or `.gitignore` at the store's root conflicted, a record or an artifact stayed locked through every attempt, the store's branch and its upstream share no commit, the merge would hold a file Prism does not write and a file Prism writes whose paths differ only in letter case, or the upstream's branch holds a file larger than its kind's limit or a comment folder of more than 1000 comment files, the branch to push, or a commit of it that the remote lacks, holds a file larger than its kind's limit, the upstream's branch or the branch to push holds an entry that no store may hold, such as a symbolic link, a submodule link, the sync folder, a name that Windows refuses, a path that is not UTF-8, a name too long for some machine, or two paths that differ only in letter case, the push would send an object that fails Git's object checks or a history that lists more than a sync reads, or the tree to push, this machine's changes merged with the other machine's as fetched, would hold more than 250000 files. | Read the status message; a busy record clears on its own, a store past 250000 files needs files that it no longer needs removed from it, an entry that no store may hold, a file over its limit, or a comment folder over 1000 needs a commit on the remote's branch, made from a separate clone, that removes or shrinks the path the message names, and an object that fails the checks, or a file over its limit that a commit made by hand put on the branch to push, needs the commit that holds it taken off the store's branch with the `git reset --soft` or `git update-ref -d HEAD` command that the message gives, or, where the message gives no command, the change it names instead. |
| `own_writes_unreadable` | A record of own writes under `.prism-sync/own-writes/` is no record that this Prism reads, as when a newer Prism wrote it, so the sync committed, set aside, merged, and pushed nothing; the status lists the records under `unreadable`, and the review browser shows `Records held for a newer Prism`. | Update Prism on this machine. |
| `git_failed` | Git failed for another reason, such as a leftover `.git/index.lock`, or this machine's Git is older than 2.25; any other error inside a sync is reported this way too, and never stops the server. | When another Git process holds a lock for a moment, Prism syncs again by itself, up to five times over about half a minute. A lock that stays is yours to clear: fix the store with Git, or update Git; Prism never deletes Git's locks. |
