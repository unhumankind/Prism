---
title: Settings and harness plugins
description: "Understand writable vs. read-only tabs, change initiative and workspace settings, and align harness plugins."
---

# Settings and harness plugins

## Which tabs can make changes

Every change that the review page makes is an action: answering a question, changing an initiative setting, writing or changing a note on a file in the record store, rebuilding an index, or launching, stopping, or resuming a launched session.
The page sends each action with the version of the record it showed you, so when an agent or another tab changed that record in the meantime, Prism refuses your action and changes nothing.
Apart from a rebuild, which starts Prism's own indexer, the launched-session actions of [Launched sessions](launched-sessions.md) on [the Agents page](launched-sessions.md#the-agents-page), the agent installs of [Install, update, or remove an agent](acp-agents.md#install-update-or-remove-an-agent), which run `npm` or `uv` in Prism's own folder, and the settings actions of [Project and repository settings](../reference/review-app-api.md#project-and-repository-settings-api), which write, commit, and push only a checkout's Prism configuration file, an action changes only Prism's records, and it never runs a command, changes a project file, or writes to Git.
Answering the approval of a requirement or ADR also needs a tab that can make changes, and Prism records nothing when the file changed since the approval was asked.
When more than one pending approval holds the same id, as a copied status record or a scope move that stopped halfway can leave, Prism lists each one, names every file and scope that holds the id, and refuses an answer to any of them, so the agent asks again for the file it means.
A note needs a tab that can make changes and a Git `user.name` in the checkout, and Prism stores nothing when the file changed since the page showed it; the page then shows the current file and keeps your note unsent.
A reply, an edit, or marking a note addressed or open again is likewise refused when the note changed since the page showed it.
While the record store cannot be used, such as when it is unavailable or the checkout's repository name is refused, Prism refuses an approval answer or a note with the same reason that reading the file gives, and records nothing.

Only a tab that Prism opened for you can make changes.
When Prism opens the browser, for a presentation, a session start, or `prism review`, the address it opens carries a one-time grant after `#write=`, which the tab exchanges for a write session as it loads and then removes from its address.
The grant works once and only within two minutes, and the write session stays with that one browser tab, also across reloads and when you switch it to another checkout of the same review app.
A review URL that an agent prints, or that a tool returns, carries no grant, so a tab opened from it, a second tab on the same address, or a bookmark can only read.
A change must also come from the review page itself: the review app refuses a request that is not sent as JSON, that names another host as its origin, or that the browser marks as sent from another site, such as a page on another port of this computer, with `origin_refused`, and one without the tab's write session with `write_forbidden`, before any record changes.
A read-only tab shows a banner at the top of the page that says `This tab can only read.`, then why, and its controls are disabled.
Below the reason the banner has a button, **Open a tab that can make changes**, which makes the review app open a new tab with a fresh one-time grant in your browser at the page this tab shows, as `prism review` does.
After it opens, the banner says `Prism opened a new tab that can make changes, so you can close this one. If no tab appeared, your browser may be asking whether to continue.` and offers **Open another tab**.
Some browsers, such as Safari, first ask whether to visit a plain `http://` address, so a tab can load more than two minutes after Prism opened it, or without its grant; the button is the way out of either.
When no browser opener takes the address, the banner turns to a warning that says `Prism could not open your browser, so run prism review in this project to get a tab that can make changes.` and offers **Try again**.
The review app opens at most one such tab every five seconds, and the grant goes only to the browser it opens, never back to the page that asked.
A review app that cannot open tabs in your browser shows no button, and the banner ends with `To make changes, run prism review in this project, or ask the agent to present the review.` instead.
You can dismiss the banner, and it shows again when the reason changes or the page loads again.
The reason is one of these:

| Reason the tab shows | What happened |
|---|---|
| `It was opened from a review link, and only a tab that Prism opens itself can make changes.` | The tab was opened from a review URL, a bookmark, history, or a copied address, which carry no grant. |
| `The link that Prism opened it with was already used, or was more than two minutes old when the page first loaded.` | The tab loaded the address Prism opened, but the review app refused the grant in it, and the [Prism log](../reference/personal-server.md#logs) says why. |
| `The review app did not answer when it took the link that Prism opened it with, so try again in a moment.` | The tab could not reach the review app, or the review app did not answer in time, while the tab exchanged its grant. |
| `Its write session ended, because the review app restarted.` | The review app refused the tab's write session, so the tab dropped it. |

To get a tab that can make changes, press the banner's button, run `prism review` in the project, or ask the agent to present the review, which opens the system browser, while no tab that can make changes is open.
Prism opens the browser with `open` on macOS, through the Windows URL handler on Windows, and with `xdg-open` on Linux.
Under WSL it tries the Windows URL handler first, through the `rundll32.exe` that Windows puts on the WSL path, so the review opens in your Windows browser, and then `wslview` and `xdg-open`.
When no opener takes the address, the agent's result and `prism review` say that Prism could not open a browser and that the URL opens a tab that can only read, so answer gates in a tab that `prism review` opens on this or any machine that shares the records, and the [Prism log](../reference/personal-server.md#logs) names each opener that failed with its reason as a `browser_open_failed` warning.
The review app keeps the write sessions it issued when a newer session replaces it on the same port, and accepts none after it exits and starts again, so after such a restart open the review again the same way.
Only a tab that can make changes counts as an open review tab, so a read-only tab never stops Prism from opening a tab that can.
A session of an earlier Prism release that presents through a newer review app opens only tabs that can read, so for that session any open review tab still counts and it opens no further tab.

## How changes are recorded

Prism records each action with when it happened and who made it.
The author is the `user.name` and `user.email` that Git reports in the checkout whose page you used, with that checkout's `repository/branch` label and this machine's host name.
That author is what the checkout's Git configuration claims, so Prism shows it as information and never as proof of who made the change.
Answers and setting changes go into the initiative's history, which every checkout of a workspace shares, and which keeps the newest 200 entries.
An index rebuild goes into the checkout's own index history, `index-history/<checkout>.json` in Prism's state directory, which stays on this machine.

## Initiative settings

An initiative has these settings, each with its default and the moment an agent acts on a change:

| Setting | Values | Default | Takes effect |
|---|---|---|---|
| Host | Each host Prism supports: Claude Code, Codex, and each [ACP agent](acp-agents.md) this computer offers | None stored, shown as the first host found on this computer | For launches started after the change; a running or resumed session keeps the host it started on. |
| Autonomy | `conservative`, `broad`, `full` | `conservative` | Decides which later gates wait for you; a gate already open keeps waiting for you. |
| Commit | `off`, `on` | `on` with `full` autonomy, otherwise `off` | For agents started after the change. |
| Push | `off`, `on` | `off` | For agents started after the change. |
| Continuation | `auto`, `stepwise` | `auto` | When the slice in progress finishes. |
| Review | `marked`, `recommended`, `all` | `marked` | Sets the review mark of slices whose design is not yet accepted; a slice whose design is already accepted keeps its review. |
| Models | For each host, a provider and the model and effort of the coordinator, design and implementation, code review, security review, and design gate summary agents | The host's own default for each | The coordinator's for launches started after the change, and each agent's for agents started after it. |

Choosing a host that is not found on this computer is refused with its reason, such as `Claude Code was not found: no claude executable on PATH.`
An ACP agent is stored as `acp-<id>`, and a checkout on a computer that does not offer that agent shows it as not found.
A change to Models names one host and keeps the choices of every other host.
It takes only a provider, model, or effort that the host reports, its default, or a model name you typed, which Prism cannot check; a value the host does not offer is refused with a reason such as `Claude Code on this computer does not offer the model claude-opus-3.`
While the host cannot report its options, Models takes only the host's defaults and typed model names.
An initiative's earlier Models value keeps its meaning: `host defaults` reads as the host's default for every choice, and named delivery, review, security review, and examples models read as typed models of the design and implementation, code review, security review, and design gate summary agents of every host.
A named model that is no model name, such as `Claude Opus 4.1`, is kept as an earlier model name, and that agent runs with the host's default model instead, because Prism never passes the name to a host.
A Models change that still holds it is refused with a reason such as `Prism kept the earlier model name Claude Opus 4.1, which Claude Code cannot take as a model.`, and choosing another model, the host's default, or a model name you type replaces it.

Turning autonomy to `full`, commit on, or push on asks you to confirm first, because it lets agents act further without you.

Under **Autonomy**, in the initiative's **Settings** and in the run configuration, a line says who set it and a muted note how far that is proven, such as `Set by an agent on vm; no person's answer stands behind it.` and `Not proven: this rests on the word of the agent on vm.`
The line reads `Set by <name> in the review app on <machine>.` when a person set it in a review app, `Set by the person's words that an agent on <machine> quoted: “<quote>”` when an agent recorded your words from the conversation, and `Nobody set it; Conservative is the default.` while the initiative keeps the default.

Every setting can change at any time, including after work on the initiative started.
Once an initiative ships, its state is history, so every action on the initiative, its slices, and its questions shows as unavailable with the reason `The initiative shipped on <date>, so its state is history.`, and Prism refuses one sent anyway and changes nothing.
Index actions are not part of an initiative, so shipping one leaves them available.

**Settings** at the top of the initiative page opens the **Settings of <initiative>** dialog, and on every slice page of the initiative an **Initiative settings** card opens from **Details and settings** at the end of the page bar, below the slice's details.
An initiative whose record cannot be read and that the roadmap does not list has no settings, so its page offers none.
On a slice page the card names the initiative above its title, because the settings belong to the whole initiative and a change there applies to every slice.
Each setting shows its options as a button group, the sentence on when a change takes effect, and for an on or off setting what the picked option does.
**Host** is one choice of every host Prism supports, as found on this computer: Claude Code, Codex, and each [ACP agent](acp-agents.md), each with a line under its label.
The line says what choosing the host does, or why it cannot run: a host this computer lacks shows its reason, such as `Codex was not found: no codex executable on PATH.`, and cannot be chosen, and an ACP agent whose models were read shows its sign-in or failed reason, such as `<label> needs you to sign in before it can run:` and its sign-in methods.
**Models** follows the host that the choice shows, and switching the host shows the choices kept for that host, so switching back shows the first host's choices as they were.
It shows a **Provider** picker when the host reports providers, as Codex does, and then one picker for the **Coordinator** and one for each kind of agent: **Design and implementation**, **Code review**, **Security review**, and **Design gate summary**.
Each picker shows the chosen model and effort, such as **Fable 5.2 · High effort**, or **Host default** and **Host default effort** for the host's own choice.
While the review app asks the host for its options, each picker reads **Reading <host>’s models…**; a host that does not answer shows its reason, such as `Claude Code did not report its run options: it gave no answer within 20 seconds.`, and its pickers still offer the host's default and a model name you type.
A model picker opens a list you can filter, with **Host default**, the models the host reports with their descriptions, and **Other model…** last, and below the list the effort levels of the chosen model, which change when you choose another model.
A host or provider that reports no models says so, such as `Codex reported no models.`, and offers only the host's default and **Other model…**.
The **Models** section, and each model picker below its effort levels, names the program its list came from, with the version that program reported and its path, such as `Listed by Claude Code 2.1.330 at /opt/homebrew/bin/claude.`, so a list of only older models points at an older installation that comes first on the review app's `PATH`.
A host that reports no version says so, such as `Listed by Codex at /usr/local/bin/codex, which did not report its version.`, and a host that did not answer reads `Prism asked Claude Code at /opt/homebrew/bin/claude.`
**Other model…** shows a **Model name** field: Enter takes a name of letters, digits, and `. _ - : / @ [ ] +` that starts with a letter or digit, and the picker then says `Prism cannot check a model you typed; Claude Code receives it as written.`
A choice the host does not offer, such as a saved model this computer's host no longer lists or an effort the newly chosen model does not take, shows as **Not offered** with its reason until you choose a value the host offers.
A saved choice the review app cannot check, because the host did not report its options or Codex could not list its models, shows as **Not checked** with the host's own reason, such as `Not checked: Claude Code did not report its run options: Not logged in.`, and **Apply** refuses it with that reason, so you can retry once the host answers instead of replacing a choice it may still offer.
An earlier model name that Prism kept shows as not offered in the same way, and **Apply** sends it back as it was, so the change is refused until you choose another model for that agent.
In the dialog, the options you pick wait for **Apply**, which counts them, such as **Apply 2 changes**, and applies them one by one; it stops at a change that is refused or that you do not confirm, and closes once all of them applied.
**Cancel**, Esc, or **Close** closes the dialog and drops the changes you have not applied.
On a slice page's card, picking an option applies it at once.
A change that needs your confirmation opens a dialog that says what it lets agents do, with **Confirm** and **Cancel**; Esc or **Cancel** leaves the setting as it was.
Every control works with Tab, Enter, and Space.
When an agent or another tab changed the setting after the page showed it, the page refuses your change, shows the current value, and says `Someone changed this since you opened it; it now shows the current value.`
The card checks for changes when the records change and at once when any tab applies an action, so it shows a value an agent set without a reload, and otherwise every 30 seconds, or every few seconds while the tab has lost its connection to the review app.
In a tab that can only read, the card's controls are disabled under the read-only banner.
A question's answer shows the situation the agent described, what each option does, and the option the agent recommends with its reason, when the agent gave them.

Each component that `components` declares has its own index target, named `<repository>/<component>`, after the root component of the checkout.
Rebuilding a component's index prepares only that component, also one that has no index yet, retries it when its last build failed, and reuses its index without a build while it is up to date.
A rebuild is refused while that component's index is already being built, and a rebuild of another component waits for the running build without stopping it.
In a repository without components, the root component's rebuild prepares the checkout's one index.

## Workspace settings

Each workspace in the workspace switcher ends with a gear named **Settings of <workspace>**, which shows without hovering.
Choosing the gear, or ArrowRight on the workspace and then Enter, opens the **Workspace settings** window of that workspace over the page you are on, without opening its page, and choosing the workspace's name still opens its page.
The window reads and saves the settings at that workspace's own address, so configuring another workspace leaves the open page as it was.

The window lists **Project** and **Repositories**, and under the heading **Repositories** one item per repository that the workspace's store registers.
**Project** holds what everyone in the workspace shares: **Workspace name**, **Workspace address** with **Copy**, the store's address to paste into Add workspace on another computer, and then, under **Product**, **Issues**, **Commits**, and **Rules for agents**, each project-wide setting with a sentence on what it is for.
**Issue tracker** is a choice of GitHub Issues, GitLab Issues, Jira, Linear, or Other beside its **Project address**, **Issue labels** and **Commit scopes** are lists where Enter adds a value and each value's button removes it, and **Run statistics** is On or Off.
**Repositories** lists each repository with its address, default branch, and number of components, or its state while Prism is still cloning it or cannot reach it, and **Settings** opens that repository's section.

**Add repository** opens the small **Add a repository** dialog, which needs only the **Repository address**, the HTTPS or SSH address you would clone it from.
**Name in this workspace** follows the address's last part without `.git`, such as `billing-worker` for `git@github.com:acme/billing-worker.git`, until you type a name of your own.
**Add** clones the repository into Prism's own folder with this computer's Git credentials, so you must be able to clone it, and only then registers it in the workspace's record store; it needs no working copy of yours.
A refused add marks the field it is about with the reason and keeps the dialog open: an address that is not HTTPS or SSH, or that holds a password, token, query, or fragment, a name that is not lowercase letters, digits, hyphens, and underscores of at most 64 characters, or that another repository of the workspace already has, an address already in the workspace, or a repository that Git could not clone, with Git's reason.
An added repository shows in the list and under the heading **Repositories** at once, and when it has no Prism configuration yet, its settings file counts as one unsaved change, which **Save** commits and pushes to its default branch as `.prism/workflow.yaml`, naming the repository and the workspace's store.

**Remove** on a repository's row first asks **Remove <repository> from this workspace?**, with **Cancel** focused.
While a work item that is not shipped yet has a slice in the repository, the removal is refused, and the section names those work items, such as `api holds slices of exports, which is not shipped yet, so it stays in this workspace.`
Otherwise **Remove** ends the repository's registration at once: the registration stays in the store with the time it was removed, every record that names the repository stays, and Prism deletes its own clone of the repository's code.
A repository's section says that its settings are committed to its default branch, and shows its **Components**, the **Languages** Prism found in its files, and **How to check a change**.
A repository whose settings use the older Markdown format shows them disabled under **These settings use an older format** with **Update format**, which Save then carries out by committing the converted file.

**Add component** under **Components**, and **Edit** on each component's row, open the small **Edit component** dialog of that repository, with the component's **Name** and its **Folder**; the dialog edits no dependencies, since Prism works them out itself, and a component's row shows only its name and folder.
Below **Folder**, an edited component's dialog shows the dependencies Prism works out for it as a read-only **Depends on** list, read from Prism's clone at the repository's default branch, as [Components and dependents](../workflow/components-and-dependents.md) describes how Prism derives them.
Each dependency names the component it depends on, with one line for each place Prism found it: `Manifest: <file> — <name>` for a package manifest, `Code: <file> — <import>` for an import, and `Runtime: <file> — <evidence>` for a recorded runtime call.
The dialog reads imports only from code indexes of that commit that this computer already has, and never starts one, so it says `Code references not read:` with the reason for a component whose imports it did not read.
A component without dependencies says **Prism found no dependencies.**, and a component you are adding says **Prism works out its dependencies once it is saved.**
**Done** checks the repository's components with your edit; a value that breaks a rule, such as a folder that another component already names, is marked with the reason beside its field, and Done stays off until the values pass.
An edited component's dialog also offers **Remove component**.
A passing edit, or a removal, closes the dialog, shows in the component rows at once, and counts as one unsaved change of that repository's components, which Save commits with its other settings, while **Cancel** and Escape close the dialog without changing anything.

Every change waits for **Save**, and the footer counts the unsaved changes, adding `running agents keep the settings they started with` while agent sessions of the workspace run.
Leaving a field checks every change, and a value that breaks a rule is marked with the reason beside it and holds Save back until it passes.
Save stores the project settings in the record store and commits and pushes each changed repository's settings to its default branch with this computer's Git credentials, through the clone that Prism keeps, without asking again, since each repository's section says so.
The window stays open, and its footer says what was saved and what was not, such as `Project settings saved · api not saved yet`, or `All changes saved`.

- When a repository's settings changed since the window opened, its section says so, keeps your values, and shows `Saved now:` and the current value beside each setting that changed; Save then replaces it with yours.
- When the default branch does not accept the change, such as a protected branch, your change is kept, **Show Git's message** shows why, and **Push to a new branch** pushes it to `prism/settings-<repository>` instead.
  The section then offers **Open pull request**, which opens the link the Git server answered with in a new tab, and the change takes effect on the default branch once the pull request is merged.
- When Git cannot finish the push, such as an unreachable remote, the section shows Git's reason and keeps your values.

**Cancel**, **Close**, and Escape close a window without changes at once; with changes they first ask **Discard <n> unsaved changes?**, naming the settings that would go back to their saved values, and **Keep editing**, which has the focus, returns to the window with every change kept.
A tab that [can only read](#which-tabs-can-make-changes) shows every value with its controls disabled, **Add repository** and every **Remove** among them, and the read-only notice.
On a phone the window fills the screen and shows its sections first, and a chosen section shows alone with **All sections** to go back.

See [Project and repository settings API](../reference/review-app-api.md#project-and-repository-settings-api) for the underlying HTTP endpoints and Git commit rules.

## Harnesses in Settings

**Harnesses**, under **This computer** in [Settings](navigation-and-layout.md#theme-density-and-settings), lists every harness the server reports (Claude Code, Codex, and Antigravity), read again each time you open the section, each with its name, its folder, and a mark: **Release** and its plugin's release in green when its plugin has the server's release and in amber when it has another, **Not installed**, **Not found** when its program is not on the server's `PATH`, or **Cannot read** in amber.
A row also says which release its plugin has against the app's, that the plugin is turned off in that harness, that Prism installed it, or why the harness cannot be read, where each applies.
**Install release** and the server's release sets up a harness without the plugin, and **Align to release** and that release one with another release; **Set up every harness**, below the rows, shows while two or more harnesses offer a change and sets them all up with one confirmation.
While the confirmation outside the browser waits, each harness it covers says **Waiting for your confirmation outside the browser…** and every button of the section is disabled.
Then each harness shows its outcome, a check before the sentence that says it now has the plugin, or the failed command in red, and the rows show the harnesses as they are after the change; a refusal, such as a cancelled confirmation, shows in red above the rows, which stay as they were.
A tab that [can only read](#which-tabs-can-make-changes) shows the read-only notice in place of the rows and buttons, and suggests nothing.

While a harness has a plugin of another release that Prism can align, and you have not hidden the suggestion for this release, the Settings button suggests the change, read as the page loads and after each change.
After the server first starts at a newer release it reads **Update Prism plugins** and the section says **Prism advises updating the plugin of Claude Code.**; otherwise it reads **Align Prism plugins** and the section says **Prism advises aligning the plugin of Claude Code.**, naming every such harness.
Its tooltip lists each such harness with its release, such as **Claude Code has release 0.32.0.**
**Not now** hides the suggestion until the server runs another release, and leaves each harness's own button in place.
After an update, the page that loads also shows **Prism updated to release** and the new release at the bottom of the window with **Update plugins**, which opens Harnesses; each browser shows it once for each release, and a browser that keeps no site storage shows it once for as long as the page stays open.

See [Harness plugin management API](../reference/review-app-api.md#harness-plugin-management-api) for the endpoints, catalog setup, and harness CLI commands used when aligning plugins.
