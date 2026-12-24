---
title: Navigation and layout
description: "Customize appearance and layout, navigate rail places, manage tabs, and monitor agents from the top bar."
---

# Navigation and layout

## Theme, density, and Settings

The browser follows the operating system's light or dark setting and changes with it while the page is open.
It shows compact density by default.
The review app keeps the theme and density for you, so every project and every later session shows the same choice.
The **Settings** button, the gear at the start of the status bar, or Ctrl+, (Cmd+, on a Mac) opens Settings, and the same key closes it.
Settings lists its sections down its left side in groups: **You** (Appearance, Layout, Personal), **This computer** (Prism's own runs, Coding agents, Harnesses, and, when the Prism desktop app started the server, Desktop app), and **Prism** (About Prism).
A workspace's own settings open from its gear in the workspace switcher, as [Workspace settings](settings-and-harnesses.md#workspace-settings) describes, and the record store's details open from the store button in the status bar.
It keeps one size whichever section shows, and a section longer than the dialog scrolls inside it.

When a section suggests a change, the Settings button shows it after the gear in the accent color, such as **Update Prism plugins**, or a shorter form such as **Update plugins** in a window 720 pixels wide or narrower, and its tooltip lists what the suggestion is about.
With two or more suggestions it reads **2 suggested changes**, or **2 suggestions** in a narrow window, shows the count on the gear, and its tooltip lists each suggestion in the order of the sections.
The button, and Ctrl+, too, then opens Settings at the first section with a suggestion, also on a phone, where each such section ends its menu item with a dot and shows the suggestion at its top with **Not now**, which hides it.
On a phone Settings fills the window and opens on its list of sections; choosing one shows that section, and **All settings** returns to the list.

- **Appearance** offers the themes System, Light, and Dark and the densities Compact and Comfortable.
  A choice applies at once, and System follows the operating system again.
  In a workspace whose store registers a repository, **Appearance** also offers **Quiet branches after**, a whole number of days from 1 to 365, 30 by default, after which the [Code place](workspaces-and-code.md#the-code-place) hides a branch with no newer commit; Enter or leaving the field saves it among your preferences, and a number outside that range is marked and not saved.
- **Layout** shows or hides the sidebar on windows wider than 1100 pixels and returns the sidebar to its default width.
- **Personal** shows your [personal settings](../getting-started/configuration.md#personal-settings), which stay on this machine and apply to every project and every host you run Prism in: **Questions** (Question tool or Numbered options), **Review browser** (Auto, Internal, or External), **Open at session start** (On or Off), and **Offer Prism** (Ask or Off).
  Each row shows the value Prism uses and where it comes from: **Your choice**, **Adopted from a repository's configuration**, **From this repository's configuration**, or **Default**.
  A choice saves at once on this machine, reaches no one else, and the row then says **Your choice**; agents see it the next time they read your settings.
  Settings reads your settings again each time it opens, so it shows a change an agent made meanwhile.
  Changing a personal setting needs a tab that [can make changes](settings-and-harnesses.md#which-tabs-can-make-changes): a tab that can only read shows each value with its choices disabled, under the read-only banner at the top of the page.
  When Prism cannot read `personal-settings.json` in its application folder, the section warns that it uses the repository's values and its defaults, and it refuses every change until you fix or remove the file, so nothing in it is overwritten.
- **Prism's own runs** chooses, once for this computer, the host and model of the runs that Prism starts on its own, such as a run that moves records to a new format.
  Its **Host** select offers **Any available host** and every host Prism supports, a host this computer lacks shown as unavailable with its reason, and its **Model** picker offers the models, efforts, and provider that the chosen host reports, as the models of an initiative's **Settings** do, or a model name typed as written.
  **Any available host**, like no stored choice, starts each run with Codex and its GPT-6 Luna model where Codex lists it, and otherwise on the first host Prism finds on this computer with a small model, Claude Code's `haiku` or Codex's first listed model whose name ends in `-luna` or `-mini`, so its **Model** picker takes no choice.
  **Apply** stores the choice in `prism-runs.json` in the review app folder, readable only by you, and only a tab that Prism opened can apply it; a run already started keeps its own host and model.
  When the chosen host is no longer found, or the stored choice cannot be read, a run starts on the first host Prism finds with its default model and says why, and with no host found it does not start.
- **Coding agents** lists the [ACP agents](acp-agents.md) that Prism can launch or install, as [Coding agents in Settings](acp-agents.md#coding-agents-in-settings) describes.
- **Harnesses** shows the Prism plugin of each coding tool and sets it up at the server's release, as [Harnesses in Settings](settings-and-harnesses.md#harnesses-in-settings) describes.
- **Desktop app**, which only a server that the Prism desktop app started shows, turns **Start at login** on or off, names the app's version, and offers **Quit Prism…**.
  Changing Start at login needs a tab that [can make changes](settings-and-harnesses.md#which-tabs-can-make-changes), and the choice then shows what the desktop app applied.
  **Quit Prism…** asks first: the dialog lists each running launched session with its title, host, how long it has run, and project, or says that no session runs, and nothing stops until you choose **Quit Prism**; **Keep running** closes it.
  Quitting stops Prism's server after its store syncs finish and ends no session's own process, but the sessions lose the server that they use for their gates and records.
- **About Prism** names the version of Prism that runs the review app and whether a Prism plugin or the Prism desktop app started your personal Prism server.
  While a session whose Prism plugin is of another release is connected, it also lists them under **Sessions on another release**, each with its harness client and version, or **Unknown client**, its project folder, or **No project**, its plugin release, and the sentence that says how to align the two releases.
  For a plugin newer than the server, that sentence gives the `prism restart-server` command to run in a terminal, with the full path of that plugin's `dist/server/cli.mjs`.
  With every session on the server's release, the list and its heading are absent, and About Prism reads the list again each time you open it.
  **Open the catalog** opens the review app's component catalog in a new tab, which shows every control of the interface with its options, states, and keys.
  The catalog's own toolbar changes its theme, density, and width for that tab only, and stores nothing.

## Top bar and status bar

The top bar holds the Prism mark, the workspace switcher, the search button that opens the Jump palette, and the **Agents** button.
The status bar at the bottom starts with **Settings**, then shows where the project's records live, naming a shared store, with their sync state, whose color the store icon takes, and ends with the repository index.
A store that only a newer Prism may write reads `Read-only · needs Prism <release>` there instead of its sync state, as [When a newer Prism changed the store](../shared-records/collaboration-and-conflicts.md#when-a-newer-prism-changed-the-store) describes.
Times in words, such as when a question was asked, how long ago the records synced, or how long a claim has left, count on while the page is open, and hovering one shows the exact date and time.

## Places in the left rail

The rail at the left edge switches between the places Attention, Work, Roadmap, Knowledge, Code, and History, and the sidebar beside it shows only the current place, under its title, whose tooltip says what the place holds.
**Code** shows on the rail only in a workspace whose store registers at least one repository, and a checkout's own page has no Code place.

- **Attention** shows what waits on you, and the rail's Attention button carries the number of recorded questions that wait for an answer.
  Its sidebar lists **Everything**, then under **By kind** **Questions**, **Review findings**, **Failed verifications**, **Blocked work**, **Ready to ship**, **Problems**, and **Format findings**, each with its count, also at 0, then under **By work** the three initiatives with the most items and a row such as `2 more` that shows the rest below it, and under **Answered** **Answered in the last 7 days**.
- **Work** lists each initiative that has an initiative record and is neither shipped nor superseded, with its slices, under the groups **In progress**, **Blocked**, **Designed, not started**, and **Not on the roadmap**, each with its count, and leaves out an empty group.
  An initiative is **Blocked** when one of its slices is blocked and none is in progress or claimed, and it keeps the roadmap's order inside its group; initiatives that are not on the roadmap go by title.
  An initiative's row shows its state as a round glyph and its shipped leaf slices out of all, such as `0/4`.
  Expanded, it lists at most five of its unfinished slices, each with a triangle in the color of its phase, its holder, and `Blocked` when it is blocked: the slice you have open first, then those in progress or claimed, then blocked ones, then the rest.
  A last row, such as `3 more unfinished` with `2 done`, or `All slices` when every unfinished slice is listed, opens the initiative's page with all its slices.
  Hover or focus a row to see its full title with its status, its phase, and its claim; the Roadmap lists every initiative, including shipped and envisioned ones.
  An initiative expands when you expand it, when its page or one of its slices' pages is open, or when one of its slices is in progress or claimed, and you can collapse it.
  Type in **Filter work** to keep only the initiatives and slices whose titles hold the text, ignoring case, each matching slice under its initiative; clear the field, or press Escape in it, to see every group again.
  Below the groups, a note says that shipped work moves to History and that emerging and unplanned items stay on the Roadmap.
- **Roadmap** starts with **Whole roadmap**, which opens the Roadmap page, and lists **Now**, **Next**, **Later**, and **Parked** under **Lanes**, each with its count of open initiatives; choosing it on the rail also opens the Roadmap page.
  A lane opens the board with that lane's heading scrolled into view, also again while the board is open, and its address, such as `review?artifact=roadmap&lane=parked`, does the same in a new window.
- **Knowledge** starts with a search field, such as `Search 11 records`, that counts the requirements files, decisions, glossary terms, and diagrams.
  Below it, **Start from** holds **Touched by my work** and **Changed this week**, and **Browse by kind** holds **Requirements**, **Decisions**, **Glossary**, and **Diagrams**, each with its count.
  - **Touched by my work** lists the records behind the slice in the selected tab, or else the slice you selected last since the page loaded, and its count is the number of those records.
    Its page groups them under **The contract cites**, read from the slice's design: the requirements sections the slice is assigned, the decisions, requirements files, and diagrams its `slice.md` links to, and the glossary terms its contract clauses name as whole words.
    **This work changes** lists the requirements files, decisions, glossary, and diagrams that a line of the slice's `Changes` names, and those that differ between the content the slice started from and the content its latest passing verification tested.
    Each record shows its kind, its status from its `Status:` line, and why it is listed, such as `Section 1`, `Clauses 1, 2`, `Linked from the design`, `Planned by the design`, or `Changed by the verified result`.
    Without a slice the page says so and lists every slice in progress, so you can open one.
    The page and its count follow edits to the slice's design and new passing verifications while they are shown, without a reload.
  - **Changed this week** lists the requirements files, decisions, glossary, and diagrams changed in the last 7 days, read from the repository's Git history: files Git reports modified, added, or untracked come first as `Not committed`, then those a commit changed, newest first, with the commit's time and author, a renamed file counting as changed.
    A merge commit counts the files it changed against its first parent, so a branch merged this week counts at the merge's time and author even when its own commits are older.
    When the project is not a Git repository, has no commit yet, or Git cannot be run, the page says `Change history is unavailable:` with the reason, lists the records it could not date, and the sidebar shows no count for **Changed this week**.
  - **Diagrams** lists every PlantUML file of the plans and decisions folders by the name after `@startuml`, or by its file name, with what it draws, such as `Sequence`, `Class`, or `Code view`, and what it belongs to as a link: the initiative and slice whose folder holds it, the initiative, or the decision beside it.
  - **Requirements**, **Decisions**, **Glossary**, and **Diagrams** each show one table with a filter and a **Group by** choice above it, and the review app keeps each page's grouping among your preferences.
    In a workspace whose store holds more than one scope, each of these pages also groups by **Scope**, which it does until you choose another grouping, and a row names its scope in a chip only while the page groups some other way.
    **Requirements** lists each requirements file with how many requirements it holds, its status, the date it was approved or created, and one link for each slice that builds it with the requirements that slice builds, such as `req 1, 2`, and groups by **Status**, **Area**, the subfolder that holds the file, **Initiative**, or **None**.
    **Decisions** lists each decision with what it supersedes or what superseded it, read from its `Supersedes:` line, its status, its date, and what it applies to: the requirements files its `Requirements` section links and the initiatives whose slice designs link it, and groups by **Area**, **Status**, **Initiative**, or **None**.
    **Diagrams** groups by **Belongs to**, **Kind**, or **None**.
    **Glossary** lists each term with its meaning, one glossary per scope in a workspace, and a term that another scope's glossary also defines shows that scope in a chip with `also defines it`; it groups by **Scope** or **None**.
    The filter keeps the rows whose title, status, or links hold every word you type, and Escape clears it.
  - On **Requirements** and **Decisions**, the line under the page's title also says how many of the listed files break their format, such as `3 of 9 break their format`.
    A requirements file, ADR, or glossary that breaks its Prism format, as `check_artifacts` reports it, carries a `Breaks its format` badge on each row that names it: in the Knowledge lists and search, in **Touched by my work** and **Changed this week**, among a slice's requirements, in the Jump palette, and on the format findings page.
    Hovering the badge names the rules the file breaks, such as `requirements.header, requirements.sections`.
    The file's own page shows **This file breaks its format** above the document, with each broken rule, its message, and its line.
    A file that keeps its format shows neither.
  - Typing two or more characters in the search replaces the groups with the matching requirements, decisions, glossary terms, and diagrams, grouped by kind and at most 20 of each, titles that hold the text first.
    A record matches when every word you type occurs in its title or its text, ignoring case, and a glossary term opens the Glossary.
    Clearing the field or pressing Esc in it brings the groups back.
- **History** lists the shipped and superseded initiatives and the killed, merged, and split work items, newest decision first, each with the decision's date, such as `9 Nov`, or `14 Jun 2025` in another year, and a muted `Superseded`, `Killed`, `Merged`, or `Split` mark on all but shipped ones.
  Hover or focus a row to see when it shipped, when it was superseded and by which initiative, why it was killed, which item it merged into, or which items it split into.
  It says `Nothing has shipped yet.` while there is none.

Choosing any other place leaves the open page as it is, and the place stays while you change tabs, follow links, use the palette, or go back.
The browser remembers the current place, so a reload or a new window shows it again, and an address with `place=work`, or another place's name, chooses that place.
An address that opens a store artifact and names no place opens Knowledge, whose sidebar holds the scope filter, and every Code address, a code file's among them, opens the Code place.
The page bar's trail starts with the place of the open page, and choosing that crumb makes the place current without leaving the page.
Every row is a link, so a middle-click or a Shift click opens the page in a new browser tab or window, and the browser's context menu can copy its address; a crumb of the page bar works the same way.

## Sidebar controls and responsive drawer

The sidebar's head names the place, and hovering its title says what the place holds.
Above 1100 pixels, press `[` or use the button at the end of the sidebar's head to hide the sidebar and keep the rail, and press `[` again to show it; the review app keeps the choice for every project and later session.
While the sidebar is hidden, choosing a place on the rail opens its sidebar over the page without moving the page, and choosing a page in it, Escape, or a click outside it hides it again; the button in its head, now **Keep the sidebar open**, shows the sidebar again for good.
Drag the sidebar's edge to make it from 200 to 480 pixels wide, or focus the edge and use the arrow keys; a double click on the edge returns it to its default width, and the review app keeps the width for you.
At a window width of 1100 pixels or less the rail and the sidebar are hidden, and the Navigation button at the left of the top bar opens a drawer that holds the rail and the current place's sidebar; choosing a place in it switches the sidebar, and choosing a page opens it and closes the drawer.
The bell at the right of the top bar then keeps the Attention count and opens the Attention page.
If you widen the window past that width while the drawer is open, the drawer closes and the rail and the sidebar return; if you narrow it while the sidebar has the focus, the focus moves to the Navigation button.

## Tabs and the page bar

The top of the main area holds a tab for each open page.
A link opens in the preview tab, whose title is italic, and the next link replaces it.
Ctrl-click or Cmd-click a link, double-click or middle-click a link in a page, press Ctrl+Enter or Cmd+Enter in the Jump palette, or choose Open as tab in a link's preview or in the side panel to open a tab that stays open.
Double-click the preview tab, or press Ctrl+Enter or Cmd+Enter while it has the focus, to keep it open.
A new tab opens right after the selected tab.
Close a tab with its close button or a middle click, and when you close the last tab the page says that nothing is open.
Tabs that an agent presents carry the agent mark before their title and stay open until you close them, and a presentation of several artifacts opens a tab for each of them and shows the first.
An agent can present tabs as a named group, whose head shows the agent before the group's name: the avatar of the claim that agent held when it presented the group, whose hover text names the holder, the harness and model, the activity, and the time left, or else an agent avatar named by its harness and model.
Tabs, buttons, menus, and other controls do not select their text when you click, double-click, or drag on them, while documents, code, figures, messages, and fields stay selectable, except a graph or diagram, which you drag to pan.
The open tabs belong to the session, so every browser window of the session shows the same tabs, and a reload or a later visit restores them.
When tabs do not fit, the strip scrolls sideways and keeps the selected tab in view, and a long title ends with an ellipsis whose full text shows on hover or focus.
With the focus on a tab, the arrow keys, Home, and End move between tabs, Enter opens one, and Tab reaches that tab's close button.

The page bar below the tabs holds Back and Forward and the trail of the page's place, initiative, and slice by title.
Back and Forward, Alt+Left and Alt+Right, and the browser's own buttons move through the pages you visited in that browser tab, and the address names the selected tab.
A page that an agent presents opens as the next page.
Prism's records and documents appear by title and kind, such as Design, Diagram, or Review ledger, and only repository files are named by their path.
A tab whose file was moved or deleted, or whose initiative or slice no longer exists, is dimmed and struck through, and its page says so and offers Close tab.
The tab and its page return to normal on their own when the target comes back, for example after a checkout.
When Prism moves a record from its legacy location into `.prism/`, a tab on that record follows it to the new path.

## The Agents menu and claims

The **Agents** button shows up to three avatars of the agents at work and how many work, such as `4 working`, counting the launched sessions that run or wait for you and the live claims that no launched session holds.
While launched sessions failed, ended without a result, or wait for you, it adds a red badge such as `1 failed`, a blue badge such as `1 ended without a result`, and an amber badge such as `1 waits`, in that order, and a screen reader also hears how many claims expired.
In a window 1100 pixels wide or less the blue badge says `1 no result`, the button shows two avatars, and while a badge shows the count drops the word `working`, so the top bar keeps its width.
A screen reader still hears every word.
In a window 600 pixels wide or less the button shows two avatars and one small count of the launched sessions that need you on its corner, sessions that ended without a result included, red while one failed and amber otherwise, and no words.
Opening it shows the **Agents** menu.
Its **Needs you** group, left out while nothing needs you, lists each launched session that failed, ended without a result, or waits for you, in that order, with its initiative, its harness, its model, what it works on, its state, and how long it ran.
A waiting session offers **Answer**, which opens Attention with the question it waits on selected and its answer form shown, and a failed one offers **Open**, which opens [the Agents page](launched-sessions.md#the-agents-page) with its details shown.
A session that ended without a result offers **Answer**, which opens its card on Attention.
Below that, **Launched from Prism** counts the launched sessions that are not archived, **Started outside Prism** the live claims, and **Expired claims** the claims that expired less than a day ago, also at 0, and each opens the Agents page showing only those; **Open Agents** opens the whole page.
The menu lists no claim, so every claim shows on the Agents page.

Wherever the browser shows a claim, on a slice, an initiative, the roadmap, the sidebar, or the Agents page, it names the harness the agent runs in and the model of the session's main agent as `<harness> · <model>`, such as `Codex · gpt-5.5`, when the claim records them, and `Agent` and no model otherwise.
When a claim records a session that you can open from a link, such as a Claude Code on the web session, an inline claim, a claim's strip, and its row on the Agents page end with a **Session** link that opens that session in a new tab.
Only the person whose session it is can open it, so a teammate may see a link that does not open for them.
An avatar claim shows no link, and a claim whose host has no session to open, such as a local Claude Code or Codex session, shows none either.
The sidebar shows a claimed slice's holder at the end of its row.
Claims are read-only in the browser.

## Connection status and multiple tabs

A banner appears when the review server stops responding, and it clears when the connection returns.
When the server stays silent for about 15 seconds, the banner says that the review app stopped and the page is no longer live, and actions that need the server say so instead of failing silently.
A restarted app uses a new link, so run `/prism:open` or ask the agent to open Prism to get one.
Opening an old link after a restart, or the app's port without a link, shows a page that says the link no longer works; it cannot list your projects, because the link is what keeps other users of the computer from reading them.
The app's own address opens the workspace an agent session used most recently, and a link to a workspace or checkout the app no longer lists opens that workspace too, with a notice to choose another from the workspace switcher; with no workspace yet, it opens the page that offers to add one.
The page keeps checking and recovers on its own when the same app or its upgraded successor answers.
A check that gets no answer within 8 seconds counts as no answer, so a server that is too busy to answer shows the banner instead of a page that silently stops changing.

You can keep as many review tabs open as you like, of one project or of several, in one browser.
A browser opens at most six connections to the review app for all its tabs together, so the tabs share one live connection: one tab holds it, passes what it hears to the others, and hands it to another tab when you close it.
A tab in the background checks nothing until you show it again, and then it catches up at once.
