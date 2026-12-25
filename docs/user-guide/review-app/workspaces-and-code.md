---
title: Workspaces and the Code place
description: "Switch workspaces, filter scopes, search with the Jump palette, watch index status, and inspect branches in the Code place."
---

# Workspaces and the Code place

## Workspaces and the switcher

All Prism sessions of one user share one review app on one local port, and the app shows workspaces.
A workspace is one record store with every checkout and repository on this machine that shares it, and a project that keeps its records itself is a workspace of one.
Every spelling of one store, such as its HTTPS and SSH URLs, names one workspace.
Each workspace has its own page at `w/<id>/` below the app's address, whichever checkout opened it.
The switcher in the top bar lists workspaces only, named by the workspace name kept in the store, else after the store's last path segment, or, for a project without a store, after its folder; see [Name the workspace](../shared-records/setup-and-sync.md#name-the-workspace).
Under each workspace's name it lists its repositories and how many of their checkouts this machine has, and its tooltip names the store and each checkout's folder, as information rather than places to open.
Each entry marks a workspace that an agent session is using now and counts its open questions, and the switcher keeps the entries in name order, so they never move while you look.
The switcher's counts of open questions follow a question that an agent recorded or answered within about 15 seconds, and one answered in the browser within about 5 seconds.
The switcher's button shows the workspace's name first, as `workspace · repository/branch`, naming the checkout whose source files and index the page shows: the checkout that presented a review last.
An older link to a checkout's page, which has `p/<id>/` in its address, opens the same page of the checkout's workspace, and an artifact it names by the checkout's path opens by its place in the store.
Open tabs name each store artifact by its place in the store, so a tab opened from one checkout stays the same artifact from every other checkout of the workspace.
The app's own address opens the workspace an agent session used most recently, else the workspace used most recently.
With no workspace yet, it shows a page that offers to add one, and opens the first workspace as soon as you add it or a Prism session or `prism review` in a project adds it.
When an agent presents a review for another project while a tab that can make changes is open, that tab shows a notice with a link instead of a second tab opening.

## Every scope in one view

A workspace's page shows the artifacts of every scope its store holds together: the workspace, each repository, and each repository's components, also the repositories with no checkout on this machine.
Knowledge's **Scopes** section, below its search field, shows one chip for each scope by its label, `workspace`, the repository, or `<repository>/<component>`, with its count of artifacts, while the store holds more than one scope.
**Browse by kind** counts and lists the artifacts of every scope, and the Jump palette finds each of them.
Each store artifact's page names its scope in a label beside its heading and in its Review card, and shows its place in the store, such as `repositories/api/requirements/billing.md`.
The page names a store artifact by that place, `store:<location>`, in its tabs, links, and address, never by a checkout's path, so one link opens the same file from every checkout and from a workspace with no checkout.
A link or tab that still names a checkout's path opens the store artifact at that path.

The scope chips are the scope filter: select one or more scopes to show only their artifacts in the counts of **Browse by kind**, Knowledge's search, the library pages, and the Jump palette, select a chosen chip again to drop it, and select **All scopes** to show every scope again.
While the filter narrows, the section reads, for example, `Scopes · 2 of 4`, and a library page counts its rows as `2 of 5 requirements files` and says `Narrowed to api and web.` with a **Show all scopes** link that shows every scope again.
The filter stays in the page's address as `scopes=<label>,<label>`, so it survives a reload and a shared link, and it never changes the workspace the page shows.

A relative Markdown link in a store artifact opens the artifact it names, looked for first beside the artifact's place in the store, and then at the path the link names from the file's checkout path, as a checkout of its repository on this machine configures its folders, or as Prism's default folders do without one, in the file's own scope or else the workspace scope.
A link whose path falls outside every artifact folder names a code file of the artifact's repository, or, for a workspace artifact, of the checkout the page reads through.
It opens that file from the repository's code clone, at the remote's default branch, the branch that the remote's `HEAD` named at the clone's last fetch, in a tab named `code:<repository>:<path>` that shows that branch's label.
A file opens from the clone even when a checkout of the repository on this machine offers it, and never as that checkout's copy.
When Prism could not clone the repository, the tab shows the **Unreachable** notice with Git's reason.
A link to a secret by its file name, such as `.env` or a private key, never opens from the clone.
A checkout never offers a symbolic link whose target is inside a `.git` folder or outside the checkout, so such a file neither lists nor opens from the checkout.
A binary file or a file over 512 KiB still shows as a link, and opening it says that the file is not shown because it is binary or over 512 KiB, rather than that it was moved or deleted.
When no checkout of that repository is registered on this machine and its code clone does not hold the file, the link keeps its text and shows **not available on this machine** beside it, and the page's heading counts such links apart.
A link that names no artifact and no file keeps its text and shows **link not found** beside it, and the page's heading counts such links.
An image, a link inside a fenced code block of backticks or tildes, and a link inside inline code are not links.
The Jump palette lists each store artifact once, names its scope in its row, and finds only the artifacts of the scopes the filter shows.

## Find artifacts with the Jump palette

Press Ctrl K or Cmd K, or `/`, to open the Jump palette.
It finds places, initiatives, slices, requirements, decisions, glossary terms, and Prism's records by title, and repository files by path, grouped by kind.
A slice's result shows who holds a claim on it, and beside the results a preview shows the active result.
A query of three or more characters also searches the text of Prism artifacts, never source files, and every word must occur in a matching file.
Opening a text match scrolls to and highlights the first occurrence.
On a workspace's page the text search covers the store artifacts of every scope, each match with its scope label, whichever checkout the page reads through.
It also searches the code of each component whose index is ready in a checkout on this machine, and lists those matches as **Code in indexed components**, each with its component.
Under **Left out of this search** it names every other component the workspace knows, with why: `no checkout here` for a repository without a checkout on this machine, `no ready index` for a component whose index is not built, and `search failed` for one whose search failed.
The components a workspace knows are those of each checkout on this machine, those that each code clone's branches declare, and those that hold a component scope folder in the store, plus each repository's root component.
When the match is not visible in the rendered view, try the Raw view.
On an initiative or slice page, the palette also lists the page's settings as entries such as `Push: Off`, and choosing one moves the focus to that setting's control.
In the palette, the arrow keys move through the results, Enter opens one, and Esc closes the palette.

## Index status

The index item at the right of the status bar shows the open project's native index, and its panel lists every build step.
Its panel lists each index target of the checkout, the root component first and then each declared component, with its indexing state and a **Rebuild** button that rebuilds only that component's index.
While a component's index is being built, its row says `An index build is already running.` in place of the button.
In a repository with components, the item combines every component's index and names the component being built.
On a workspace's page the panel lists the components of every repository with a checkout on this machine, by repository name, and offers no rebuild for a repository without one, because a rebuild runs in a checkout.
A long component identity ends in an ellipsis, and its tooltip names it whole.
See [Watch an index build in the review browser](../code-intelligence/indexing.md#watch-an-index-build-in-the-review-browser) for what each state means.

## The Code place

**Code** shows what the code in flight changes, across every repository of the workspace.
Its sidebar starts with a **Filter work and branches** field and **All work and branches**, with the number of lines of work it shows, where a line of work is one pushed branch of one repository other than its default branch.
**In progress** lists each initiative of Work's **In progress** group with its status and the number of files its lines of work change, or **No changes yet** while no pushed branch holds its work.
Below an initiative with slices, each slice that changes code shows its phase, the agent that holds it, **Waits** while a question it asked waits for your answer, and its number of changed files.
A slice, or an initiative without slices, whose work lies on more than one branch lists one row per branch, such as `api · claude/signed-download`, with its number of changed files.
**Other branches** lists the pushed branches that no slice owns and that change a file, newest commit first, each with its last author, or the number of people who committed since it started, and its number of changed files.
Hovering or focusing a row names its title, each of its branches with the branch it started from, such as `api · claude/signed-download, from main`, its agent or person, and its number of changed files.
Prism reads which branch a branch started from from its Git history, since Git records none, so the hover shows that reading.
A branch whose last commit is older than **Quiet branches after** in Settings is quiet, and the note below the groups says how many are hidden, such as `1 quiet branch is hidden: no push in 30 days. Show them`; **Show them** lists them with the other branches until **Hide them**, and the review app keeps that choice among your preferences.
The filter keeps the rows whose title, repository, or branch holds the text you type, with the rows that hold them, and Escape clears it.
Choosing a row opens the Code page narrowed to it, at an address such as `review?artifact=code:work/retries/deadline` or `review?artifact=code:branch/api/feature/http`, and choosing Code on the rail opens **All work and branches** the first time and then the Code address you showed last.
The sidebar follows pushes and new verification runs within one workspace fetch interval, without a reload.
A link to a code file, `code:<repository>:<path>`, opens that file in the Code place's file view, from any record, and choosing that link opens Code on the rail.

The Code page shows the files tree of every repository beside the open file.
Above the tree, a narrowed page says what it shows, such as `Showing what Retry timed-out requests until a deadline changes`, and **Files** offers **All files** and **Touched**: **All files** shows every file and folder, and **Touched** only the files that the shown work changes and the folders that hold them.
**All work and branches** starts on **All files**, and a narrowed page on **Touched**, until you choose the other.
A narrowing that the sidebar does not list shows **All work and branches** with a note such as `api · nothing changes no code that the Code place shows.`, while a work item in progress that changes no code yet narrows the tree to no touched file.
A repository row shows its name and its root component, a folder its components and, while closed, who changed something below it, and a file `<n> versions`, **New**, or **Removed** with the avatars of the agents and people whose work changes it.
A component that not every shown branch declares also shows `1 branch` or `<n> branches`, and hovering or focusing it names those branches.
Choosing a file opens it at its address, `code:<repository>:<path>`, with the same narrowing, and a Ctrl or Cmd click opens it in a tab that stays open.
Opening a file changes only the file view: the tree keeps its open folders and where you scrolled it, and the file becomes its chosen row.
Each file steps in one level under the folder that holds it, as a folder steps in under its folder.
The trail names the open file by its repository, folders, and name, such as `api › src › retry › strategy.ts`.
The file view starts with its head, which stays at the top of the view while you scroll the file: the file's name with its components, then **Versions of this file**: a chip per base branch, such as **main base**, and a chip per distinct version that lines of work hold, named by the first slice that owns it or by its repository and branch, with its agent or person, its added and removed lines, and **verified** when a passing verification run recorded that version.
The file opens on its first owned version, or else its first version, or else its base; a version shows its difference from the point where its branch started, a row per line with both line numbers, a `+` or `−` mark on each added and removed line, and the syntax colours of the file's language, and a base shows the file in the same rows with one line number each.
When another version changes lines that overlap or directly follow the open version's, the head says so, such as `Report retry attempts as metrics also changes lines 2–4, so whichever merges second will conflict.`, the changed lines that meet the other version's carry a warning bar, and the view says nothing about versions that do not conflict.
Beside the view's scrollbar a strip marks where lines are added, removed, or in conflict, and shows which part of the file is in view; clicking a mark scrolls to its lines.
On a window 720 pixels wide or narrower, the version chips stand on one row that scrolls sideways, and the conflict note stands between the head and the code.
On a window 1100 pixels wide or narrower the Code sidebar is in the navigation drawer, and the tree and the open file are two screens: the file screen starts with a **Files** button that returns to the tree with the same file chosen.
When Prism cannot read a repository, a folder, or a file just now, as while a remote is away and the clone has not fetched that file's contents yet, its row or the file view says `Prism could not read <repository> just now.`, `Prism could not read this folder just now.`, or `Prism could not read this file just now.` with **Try again**, and every other repository shows as usual; the note goes once a read succeeds, on Try again or at the next redraw.

A store that holds no artifacts yet, because no Prism session moved a checkout's files into it, shows a note in Knowledge's sidebar that names its repositories and says that each keeps its artifacts in its checkouts until a Prism session there moves them into the store.

Prism keeps bare, blobless clones of registered repositories under `code/` in its state directory to serve the Code place without a local checkout; see [Automatic code clones](../reference/git-sync-internals.md#automatic-code-clones) for cloning, protocol checks, limits, and error states.

## Connect to or create a workspace

Choose **Add workspace…** in the switcher, or **Add a workspace** on the page without one, and answer **What do you want to do?**: **Connect to an existing workspace** when your team already uses Prism or you set it up on another computer, or **Create a new workspace** for a project that does not use Prism yet.
Only a tab that can make changes adds or removes a workspace; see [Which tabs can make changes](settings-and-harnesses.md#which-tabs-can-make-changes).

To connect, give the **Workspace address**, which **Workspace settings** › **Project** shows with **Copy** on a computer that has the workspace: an HTTPS or SSH URL, a `host:path` address such as `git@github.com:acme/store.git`, or the absolute path of a folder.
Prism clones only the store, into `stores/` of its state directory, with the machine's Git configuration and credential helpers, and never asks for a password on a terminal.
A store that this machine already keeps, because a checkout here names it, is added without cloning.
An address that carries credentials is refused before Git runs: a user name, password, or token in an HTTP or HTTPS URL, any user name in a `git://` URL, a password in SSH user information, or a query or fragment, which can carry a token.
An SSH login name such as the `git` of `git@github.com:acme/store.git` is no credential and is accepted, because SSH signs in with the machine's keys.
Credentials come from the machine's Git configuration, such as a credential helper or SSH keys.
When the clone fails, the dialog shows Git's reason without any user name, password, or token, and Prism keeps no folder and no workspace.
Prism also refuses, and leaves as it is, a folder at the clone's place in `stores/` that is no clone of that store, and a kept clone whose current branch holds no commit while another of its branches does.
A clone that this machine already keeps and that holds no commit yet, as one kept after you removed the workspace can be, first takes the repository's default branch, so it holds what a new clone would.
Prism commits none of the store files left in such a clone: it saves each one that differs from the repository's under `.prism-sync/conflicts/` in the clone, as it saves this machine's version of a conflict.
A repository that holds no commit yet is refused beside the address with **This repository holds no commit yet. Choose Create a new workspace to start one there.**
When the store turns out to be one this machine already keeps under another address, such as an SSH host alias, the address joins that workspace instead, which Prism tells by the store's first commit.
A plain `http://` or `git://` address always stays a workspace of its own with its own clone: it never joins the workspace of an encrypted address such as HTTPS or SSH, and an encrypted address never joins it.
An added workspace stays in the switcher across restarts of the app until you remove it.
Until a checkout of one of its repositories is registered with the app, its page reads the records from the store's clone on this machine, and the switcher's button shows the workspace's name alone.
An answer, note, or approval that you give on that page is committed in the store's clone and pushed to the store, as an agent's record write is.
Those commits carry the clone's Git identity from the machine's Git configuration, or `Prism <prism@localhost>` when Git names none, and each change's history entry names you and this machine's review app.

To create one, first make a new, empty repository on GitHub, GitLab, or your own Git server, with no README, licence, or `.gitignore`, then give a **Workspace name** and that **Empty repository address**, and choose **Create**.
Prism clones the repository, makes it the workspace's store with a first commit holding the roadmap record that carries the name, and pushes that commit with the machine's Git credentials to the repository's default branch, or to `main` when the repository names none.
A name that is empty, padded with spaces, longer than 64 characters, or more than one line is refused beside the name before Git runs.
A repository that already holds a workspace, with `roadmap.json` or a `repositories` or `initiatives` folder at the root of its default branch, is connected instead, and nothing is written to it.
A repository that holds other files is refused beside the address with **That repository already holds files, so Prism cannot keep a workspace in it. Give the address of an empty repository.**, and Prism keeps no clone of it.
When the repository cannot be cloned, the dialog shows Git's reason, as it does when you connect.
When the push fails, the dialog shows Git's reason and Prism keeps no clone.

Once Prism answers, the dialog goes on into the workspace's settings window.
After **Create** it opens on **Repositories**, where you add the workspace's code next, with **<name> created** in its footer; after connecting it opens on **Project**, so you can check that everything came across, with **Added <name>.**, or **<name> already holds this store, so the address joined it.** when the address joined a workspace this machine already keeps.
**Open <name>** opens the workspace's page, and closing the window leaves the page you are on as it was; the switcher lists the workspace either way.

## Keep a workspace in sync

While a page of a workspace whose store is a Git remote is open, the app fetches the store's upstream when the first page opens and then every 60 seconds, merges it into the store's clone on this machine, and pushes the clone's own record changes.
When no page of the workspace is open, the app fetches nothing, and reading the page starts no fetch of its own.
After a fetch fails, the next one waits twice as long as the wait before it, up to 15 minutes, until a fetch succeeds, so a store that cannot be reached costs at most one Git process every 15 minutes.
A checkout whose configuration turns Store sync off is never synced by the app.
The sync item in the status bar shows when the workspace last synced, such as **Synced 2 min ago**.
When the store cannot be reached, it shows **Store unreachable** with the time of the last fetch that succeeded, and its tooltip and details name the store and Git's reason, without any user name, password, or token.
The page keeps showing the copy it last synced meanwhile, and its details list when the next fetch is due.

## Remove a workspace

Choose **Remove** for the open workspace in the switcher.
Removing never changes the store itself.
Prism deletes the store's clone on this machine only when no checkout here names the store and the clone holds no commit, changed file, or saved conflict copy that is not pushed; otherwise it keeps the clone and says which checkout names the store or that the clone holds changes that are not pushed.
A folder store is your own folder, which Prism never deletes.
A removed workspace that still has registered checkouts stays in the switcher, no longer marked as added.
