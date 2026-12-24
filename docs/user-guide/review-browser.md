# Review browser

The review browser shows a project's Prism artifacts and renders their diagrams locally.
Agents open it for design and correctness reviews, and you can answer recorded questions in it.

## Open the browser

Prism opens the browser when a design waits for your approval or a question waits for your answer.
Repeated viewer requests update that session instead of opening another browser tab.
Ask the agent to open the viewer at any time during an active session.

Start a review from a Prism checkout when no agent session is active:

```bash
node dist/server/cli.mjs review
node dist/server/cli.mjs review docs/requirements/reports.md
```

The browser opens on Attention, or on the artifact you name, and later visits restore the tabs you left open.

Your [personal setting](workflow.md#personal-settings) `reviewBrowser` chooses the browser, and its default `auto` uses the internal browser in desktop sessions and the system browser in CLI sessions.
Set it to `internal` or `external` to override this choice.
The agent opens the internal browser on a review URL that carries no grant, so that tab can only read, as [Which tabs can make changes](#which-tabs-can-make-changes) explains.
Answer the agent in the conversation instead, or ask it to present the review, which opens the system browser, or run `prism review` in the project.
When the selected browser is unavailable, Prism presents the URL and source artifacts.

### How the page stays current

The review app keeps each page it has built until a file that the page reads changes, so an open tab that nothing changes costs almost nothing.
It watches the record store, the checkout's `.prism` folder, and the artifact paths in `.prism/workflow.md`, and a change that an agent, a store sync, or an edit by hand makes there shows in an open tab within about a second.
On Windows, where a watched folder could not be deleted or renamed, and on a file system that reports no changes made elsewhere, such as a network drive on macOS or Linux or a Windows folder opened from WSL, the review app compares the folders' times at each read instead, so a file that is added, removed, or replaced shows at once, and an edit made in place shows within 5 seconds.
Anywhere else it also checks every 30 seconds for a change that a watcher missed.
The store's details, which the store button in the status bar opens, say under **Outside changes** whether such changes show at once, and list each folder that Prism checks instead of watching, with the reason.
A tab connected to the review app reads the checkout's other files and the store's sync status every 5 seconds, and every 1.5 seconds while its connection is down.

## Layout

The browser follows the operating system's light or dark setting and changes with it while the page is open.
It shows compact density by default.
The review app keeps the theme and density for you, so every project and every later session shows the same choice.
The **Settings** button, the gear at the start of the status bar, or Ctrl+, (Cmd+, on a Mac) opens Settings, and the same key closes it.
Settings lists its sections down its left side in groups: **You** (Appearance, Layout, Personal), **This computer** (Prism's own runs, Coding agents, Harnesses), and **Prism** (About Prism).
A workspace's own settings open from its gear in the workspace switcher, as [Workspace settings](#workspace-settings) describes, and the record store's details open from the store button in the status bar.
It keeps one size whichever section shows, and a section longer than the dialog scrolls inside it.
When a section suggests a change, the Settings button shows it after the gear in the accent color, such as **Update Prism plugins**, or a shorter form such as **Update plugins** in a window 720 pixels wide or narrower, and its tooltip lists what the suggestion is about.
With two or more suggestions it reads **2 suggested changes**, or **2 suggestions** in a narrow window, shows the count on the gear, and its tooltip lists each suggestion in the order of the sections.
The button, and Ctrl+, too, then opens Settings at the first section with a suggestion, also on a phone, where each such section ends its menu item with a dot and shows the suggestion at its top with **Not now**, which hides it.
On a phone Settings fills the window and opens on its list of sections; choosing one shows that section, and **All settings** returns to the list.
**Appearance** offers the themes System, Light, and Dark and the densities Compact and Comfortable.
A choice applies at once, and System follows the operating system again.
In a workspace whose store registers a repository, **Appearance** also offers **Quiet branches after**, a whole number of days from 1 to 365, 30 by default, after which the [Code place](#the-code-place) hides a branch with no newer commit; Enter or leaving the field saves it among your preferences, and a number outside that range is marked and not saved.
**Layout** shows or hides the sidebar on windows wider than 1100 pixels and returns the sidebar to its default width.
**Personal** shows your [personal settings](workflow.md#personal-settings), which stay on this machine and apply to every project and every host you run Prism in: **Questions** (Question tool or Numbered options), **Review browser** (Auto, Internal, or External), **Open at session start** (On or Off), and **Offer Prism** (Ask or Off).
Each row shows the value Prism uses and where it comes from: **Your choice**, **Adopted from a repository's configuration**, **From this repository's configuration**, or **Default**.
A choice saves at once on this machine, reaches no one else, and the row then says **Your choice**; agents see it the next time they read your settings.
Settings reads your settings again each time it opens, so it shows a change an agent made meanwhile.
Changing a personal setting needs a tab that [can make changes](#which-tabs-can-make-changes): a tab that can only read shows each value with its choices disabled, under the read-only banner at the top of the page.
When Prism cannot read `personal-settings.json` in its application folder, the section warns that it uses the repository's values and its defaults, and it refuses every change until you fix or remove the file, so nothing in it is overwritten.
**Prism's own runs** chooses, once for this computer, the host and model of the runs that Prism starts on its own, such as a run that moves records to a new format.
Its **Host** select offers **Any available host** and every host Prism supports, a host this computer lacks shown as unavailable with its reason, and its **Model** picker offers the models, efforts, and provider that the chosen host reports, as the models of an initiative's **Settings** do, or a model name typed as written.
**Any available host**, like no stored choice, starts each run with Codex and its GPT-6 Luna model where Codex lists it, and otherwise on the first host Prism finds on this computer with a small model, Claude Code's `haiku` or Codex's first listed model whose name ends in `-luna` or `-mini`, so its **Model** picker takes no choice.
**Apply** stores the choice in `prism-runs.json` in the review app folder, readable only by you, and only a tab that Prism opened can apply it; a run already started keeps its own host and model.
When the chosen host is no longer found, or the stored choice cannot be read, a run starts on the first host Prism finds with its default model and says why, and with no host found it does not start.
**Coding agents** lists the [ACP agents](#acp-agents) that Prism can launch or install, as [Coding agents in Settings](#coding-agents-in-settings) describes.
**Harnesses** shows the Prism plugin of each coding tool and sets it up at the server's release, as [The Prism plugin of each harness](#the-prism-plugin-of-each-harness) describes.
**About Prism** names the version of Prism that runs the review app and whether a Prism plugin or the Prism desktop app started your personal Prism server.
While a session whose Prism plugin is of another release is connected, it also lists them under **Sessions on another release**, each with its harness client and version, or **Unknown client**, its project folder, or **No project**, its plugin release, and the sentence that says how to align the two releases.
For a plugin newer than the server, that sentence gives the `prism restart-server` command to run in a terminal, with the full path of that plugin's `dist/server/cli.mjs`.
With every session on the server's release, the list and its heading are absent, and About Prism reads the list again each time you open it.
**Open the catalog** opens the review app's component catalog in a new tab, which shows every control of the interface with its options, states, and keys.
The catalog's own toolbar changes its theme, density, and width for that tab only, and stores nothing.

The top bar holds the Prism mark, the workspace switcher, the search button that opens the Jump palette, and the **Agents** button.
The status bar at the bottom starts with **Settings**, then shows where the project's records live, naming a shared store, with their sync state, whose color the store icon takes, and ends with the repository index.
A store that only a newer Prism may write reads `Read-only · needs Prism <release>` there instead of its sync state, as [When a newer Prism changed the store](shared-records.md#when-a-newer-prism-changed-the-store) describes.
Times in words, such as when a question was asked, how long ago the records synced, or how long a claim has left, count on while the page is open, and hovering one shows the exact date and time.
The rail at the left edge switches between the places Attention, Work, Roadmap, Knowledge, Code, and History, and the sidebar beside it shows only the current place, under its title, whose tooltip says what the place holds.
**Code** shows on the rail only in a workspace whose store registers at least one repository, and a checkout's own page has no Code place.
**Attention** shows what waits on you, and the rail's Attention button carries the number of recorded questions that wait for an answer.
Its sidebar lists **Everything**, then under **By kind** **Questions**, **Review findings**, **Failed verifications**, **Blocked work**, **Ready to ship**, **Problems**, and **Format findings**, each with its count, also at 0, then under **By work** the three initiatives with the most items and a row such as `2 more` that shows the rest below it, and under **Answered** **Answered in the last 7 days**.
**Work** lists each initiative that has an initiative record and is neither shipped nor superseded, with its slices, under the groups **In progress**, **Blocked**, **Designed, not started**, and **Not on the roadmap**, each with its count, and leaves out an empty group.
An initiative is **Blocked** when one of its slices is blocked and none is in progress or claimed, and it keeps the roadmap's order inside its group; initiatives that are not on the roadmap go by title.
**Roadmap** starts with **Whole roadmap**, which opens the Roadmap page, and lists **Now**, **Next**, **Later**, and **Parked** under **Lanes**, each with its count of open initiatives; choosing it on the rail also opens the Roadmap page.
A lane opens the board with that lane's heading scrolled into view, also again while the board is open, and its address, such as `review?artifact=roadmap&lane=parked`, does the same in a new window.
**Knowledge** starts with a search field, such as `Search 11 records`, that counts the requirements files, decisions, glossary terms, and diagrams.
Below it, **Start from** holds **Touched by my work** and **Changed this week**, and **Browse by kind** holds **Requirements**, **Decisions**, **Glossary**, and **Diagrams**, each with its count.
**Touched by my work** lists the records behind the slice in the selected tab, or else the slice you selected last since the page loaded, and its count is the number of those records.
Its page groups them under **The contract cites**, read from the slice's design: the requirements sections the slice is assigned, the decisions, requirements files, and diagrams its `slice.md` links to, and the glossary terms its contract clauses name as whole words.
**This work changes** lists the requirements files, decisions, glossary, and diagrams that a line of the slice's `Changes` names, and those that differ between the content the slice started from and the content its latest passing verification tested.
Each record shows its kind, its status from its `Status:` line, and why it is listed, such as `Section 1`, `Clauses 1, 2`, `Linked from the design`, `Planned by the design`, or `Changed by the verified result`.
Without a slice the page says so and lists every slice in progress, so you can open one.
The page and its count follow edits to the slice's design and new passing verifications while they are shown, without a reload.
**Changed this week** lists the requirements files, decisions, glossary, and diagrams changed in the last 7 days, read from the repository's Git history: files Git reports modified, added, or untracked come first as `Not committed`, then those a commit changed, newest first, with the commit's time and author, a renamed file counting as changed.
A merge commit counts the files it changed against its first parent, so a branch merged this week counts at the merge's time and author even when its own commits are older.
When the project is not a Git repository, has no commit yet, or Git cannot be run, the page says `Change history is unavailable:` with the reason, lists the records it could not date, and the sidebar shows no count for **Changed this week**.
**Diagrams** lists every PlantUML file of the plans and decisions folders by the name after `@startuml`, or by its file name, with what it draws, such as `Sequence`, `Class`, or `Code view`, and what it belongs to as a link: the initiative and slice whose folder holds it, the initiative, or the decision beside it.
**Requirements**, **Decisions**, **Glossary**, and **Diagrams** each show one table with a filter and a **Group by** choice above it, and the review app keeps each page's grouping among your preferences.
In a workspace whose store holds more than one scope, each of these pages also groups by **Scope**, which it does until you choose another grouping, and a row names its scope in a chip only while the page groups some other way.
**Requirements** lists each requirements file with how many requirements it holds, its status, the date it was approved or created, and one link for each slice that builds it with the requirements that slice builds, such as `req 1, 2`, and groups by **Status**, **Area**, the subfolder that holds the file, **Initiative**, or **None**.
**Decisions** lists each decision with what it supersedes or what superseded it, read from its `Supersedes:` line, its status, its date, and what it applies to: the requirements files its `Requirements` section links and the initiatives whose slice designs link it, and groups by **Area**, **Status**, **Initiative**, or **None**.
**Diagrams** groups by **Belongs to**, **Kind**, or **None**.
**Glossary** lists each term with its meaning, one glossary per scope in a workspace, and a term that another scope's glossary also defines shows that scope in a chip with `also defines it`; it groups by **Scope** or **None**.
The filter keeps the rows whose title, status, or links hold every word you type, and Escape clears it.
On **Requirements** and **Decisions**, the line under the page's title also says how many of the listed files break their format, such as `3 of 9 break their format`.
A requirements file, ADR, or glossary that breaks its Prism format, as `check_artifacts` reports it, carries a `Breaks its format` badge on each row that names it: in the Knowledge lists and search, in **Touched by my work** and **Changed this week**, among a slice's requirements, in the Jump palette, and on the format findings page.
Hovering the badge names the rules the file breaks, such as `requirements.header, requirements.sections`.
The file's own page shows **This file breaks its format** above the document, with each broken rule, its message, and its line.
A file that keeps its format shows neither.
Typing two or more characters in the search replaces the groups with the matching requirements, decisions, glossary terms, and diagrams, grouped by kind and at most 20 of each, titles that hold the text first.
A record matches when every word you type occurs in its title or its text, ignoring case, and a glossary term opens the Glossary.
Clearing the field or pressing Esc in it brings the groups back.
**History** lists the shipped and superseded initiatives and the killed, merged, and split work items, newest decision first, each with the decision's date, such as `9 Nov`, or `14 Jun 2025` in another year, and a muted `Superseded`, `Killed`, `Merged`, or `Split` mark on all but shipped ones.
Hover or focus a row to see when it shipped, when it was superseded and by which initiative, why it was killed, which item it merged into, or which items it split into.
It says `Nothing has shipped yet.` while there is none.
Choosing any other place leaves the open page as it is, and the place stays while you change tabs, follow links, use the palette, or go back.
The browser remembers the current place, so a reload or a new window shows it again, and an address with `place=work`, or another place's name, chooses that place.
An address that opens a store artifact and names no place opens Knowledge, whose sidebar holds the scope filter, and every Code address, a code file's among them, opens the Code place.
The page bar's trail starts with the place of the open page, and choosing that crumb makes the place current without leaving the page.
An initiative's row shows its state as a round glyph and its shipped leaf slices out of all, such as `0/4`.
Expanded, it lists at most five of its unfinished slices, each with a triangle in the color of its phase, its holder, and `Blocked` when it is blocked: the slice you have open first, then those in progress or claimed, then blocked ones, then the rest.
A last row, such as `3 more unfinished` with `2 done`, or `All slices` when every unfinished slice is listed, opens the initiative's page with all its slices.
Hover or focus a row to see its full title with its status, its phase, and its claim; the Roadmap lists every initiative, including shipped and envisioned ones.
An initiative expands when you expand it, when its page or one of its slices' pages is open, or when one of its slices is in progress or claimed, and you can collapse it.
Type in **Filter work** to keep only the initiatives and slices whose titles hold the text, ignoring case, each matching slice under its initiative; clear the field, or press Escape in it, to see every group again.
Below the groups, a note says that shipped work moves to History and that emerging and unplanned items stay on the Roadmap.
Every row is a link, so a middle-click or a Shift click opens the page in a new browser tab or window, and the browser's context menu can copy its address; a crumb of the page bar works the same way.
The sidebar's head names the place, and hovering its title says what the place holds.
Above 1100 pixels, press `[` or use the button at the end of the sidebar's head to hide the sidebar and keep the rail, and press `[` again to show it; the review app keeps the choice for every project and later session.
While the sidebar is hidden, choosing a place on the rail opens its sidebar over the page without moving the page, and choosing a page in it, Escape, or a click outside it hides it again; the button in its head, now **Keep the sidebar open**, shows the sidebar again for good.
Drag the sidebar's edge to make it from 200 to 480 pixels wide, or focus the edge and use the arrow keys; a double click on the edge returns it to its default width, and the review app keeps the width for you.
At a window width of 1100 pixels or less the rail and the sidebar are hidden, and the Navigation button at the left of the top bar opens a drawer that holds the rail and the current place's sidebar; choosing a place in it switches the sidebar, and choosing a page opens it and closes the drawer.
The bell at the right of the top bar then keeps the Attention count and opens the Attention page.
If you widen the window past that width while the drawer is open, the drawer closes and the rail and the sidebar return; if you narrow it while the sidebar has the focus, the focus moves to the Navigation button.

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

The **Agents** button shows up to three avatars of the agents at work and how many work, such as `4 working`, counting the launched sessions that run or wait for you and the live claims that no launched session holds.
While launched sessions failed, ended without a result, or wait for you, it adds a red badge such as `1 failed`, a blue badge such as `1 ended without a result`, and an amber badge such as `1 waits`, in that order, and a screen reader also hears how many claims expired.
In a window 1100 pixels wide or less the blue badge says `1 no result`, the button shows two avatars, and while a badge shows the count drops the word `working`, so the top bar keeps its width.
A screen reader still hears every word.
In a window 600 pixels wide or less the button shows two avatars and one small count of the launched sessions that need you on its corner, sessions that ended without a result included, red while one failed and amber otherwise, and no words.
Opening it shows the **Agents** menu.
Its **Needs you** group, left out while nothing needs you, lists each launched session that failed, ended without a result, or waits for you, in that order, with its initiative, its harness, its model, what it works on, its state, and how long it ran.
A waiting session offers **Answer**, which opens Attention with the question it waits on selected and its answer form shown, and a failed one offers **Open**, which opens [the Agents page](#the-agents-page) with its details shown.
A session that ended without a result offers **Answer**, which opens its card on Attention.
Below that, **Launched from Prism** counts the launched sessions that are not archived, **Started outside Prism** the live claims, and **Expired claims** the claims that expired less than a day ago, also at 0, and each opens the Agents page showing only those; **Open Agents** opens the whole page.
The menu lists no claim, so every claim shows on the Agents page.
Wherever the browser shows a claim, on a slice, an initiative, the roadmap, the sidebar, or the Agents page, it names the harness the agent runs in and the model of the session's main agent as `<harness> · <model>`, such as `Codex · gpt-5.5`, when the claim records them, and `Agent` and no model otherwise.
When a claim records a session that you can open from a link, such as a Claude Code on the web session, an inline claim, a claim's strip, and its row on the Agents page end with a **Session** link that opens that session in a new tab.
Only the person whose session it is can open it, so a teammate may see a link that does not open for them.
An avatar claim shows no link, and a claim whose host has no session to open, such as a local Claude Code or Codex session, shows none either.
The sidebar shows a claimed slice's holder at the end of its row.
Claims are read-only in the browser.

A banner appears when the review server stops responding, and it clears when the connection returns.
When the server stays silent for about 15 seconds, the banner says that the review app stopped and the page is no longer live, and actions that need the server say so instead of failing silently.
A restarted app uses a new link, so ask the agent to open the review browser to get one, or run `node dist/server/cli.mjs review` from a Prism checkout.
Opening an old link after a restart, or the app's port without a link, shows a page that says the link no longer works; it cannot list your projects, because the link is what keeps other users of the computer from reading them.
The app's own address opens the workspace an agent session used most recently, and a link to a workspace or checkout the app no longer lists opens that workspace too, with a notice to choose another from the workspace switcher; with no workspace yet, it opens the page that offers to add one.
The page keeps checking and recovers on its own when the same app or its upgraded successor answers.
A check that gets no answer within 8 seconds counts as no answer, so a server that is too busy to answer shows the banner instead of a page that silently stops changing.

You can keep as many review tabs open as you like, of one project or of several, in one browser.
A browser opens at most six connections to the review app for all its tabs together, so the tabs share one live connection: one tab holds it, passes what it hears to the others, and hands it to another tab when you close it.
A tab in the background checks nothing until you show it again, and then it catches up at once.

## Attention

Attention lists the questions that an agent recorded for you, with the artifacts to inspect, including read-only source files.
The newest question comes first, and so does the newest answer that still waits for the agent.
Answer a question on Attention or in the conversation, except the approval of a requirement or ADR and the correctness review that confirms a ship, which count only when you answer them on Attention, or for an approval on the file's own page.
Each decision and action request explains itself so you can answer without having followed the run: below the question it shows what happened, what was tried, and an example, and a decision lists what each option leads to and which option the agent recommends and why.
Prism refuses to record a decision or action request without that explanation, or a decision without a consequence for each option and a recommendation, so a question always reaches you with them.
Questions recorded by an earlier Prism version show only their question.
A design or correctness review needs Approve or Request changes, and Request changes also needs a note that says what should change.
Approving the correctness review of a finished initiative lets the agent ship it, which in a project with a record store also accepts the Proposed ADRs that its slice designs link, as [Ship an initiative](workflow.md#ship-an-initiative) describes.
The approval of a requirement or ADR takes the same answers, and its card names the file, its scope, its recorded status, and the whole status that approving records, wrapped onto further lines when it is long.
When the agent names the initiative the approval serves, and the slice when there is one, the card's **Asked for** row links to them, and shows an id that the roadmap does not list yet, as requirements that start a new initiative do before their roadmap entry exists, as text marked not on the roadmap yet.
When the file has open notes, the card says how many are still open beside its answer controls, with a link to read them in the file; open notes do not block approving.
Approving writes that status into the file's `Status:` line, and for `Approved` the day you answer into its `Approved:` line, as [Statuses change only at gates](shared-records.md#statuses-change-only-at-gates) describes.
A decision takes one of its options, a note in your own words, or both.
To answer in your own words after choosing an option, choose that option again, or press **Clear choice** beside **Your answer**.
An action request needs only Mark as done, with an optional note.
The answer ends in a **Deliver** group: a **Goes to** line that says where your answer goes, and then, together at the group's right end, **Withdraw** where the question can be withdrawn and the button that sends your answer.
The button that sends your answer stays disabled until the answer is complete, and the card shows no hint beside it.
**Goes to** is a picker whose button shows the chosen target, such as `Claude Code · cloud` or `New session · studio`, and opens a menu headed **Your answer goes to**, with the targets in two groups, **The session that asked** and **A new orchestration session**.
Under each target the menu says what it does, such as `Cloud session · wakes it now`, or for another of your computers `Online · seen <time> ago` or `Offline since <time>`, and a target that is unavailable is greyed out and cannot be chosen.
Where the answer offers no target, the **Goes to** line is plain text: the note for a teammate's question, `<harness> on <machine>` for a session that waits or is open, and `The launched session that asked` for a session that Prism launched.
When no target is available, the picker is disabled and shows `Only recorded`.
While a question waits, the tab title starts with the number of waiting questions and the tab icon shows a dot, so a background tab shows it too.
Choose "Notify me about new questions" under Settings › Appearance › Notifications to also get a desktop notification when a question arrives while the page is in the background.
The browser keeps that permission per review app address, and a restarted review app uses a new address, so it can ask again.
In Claude Code a waiting agent resumes on its own shortly after your answer.
When you resume a session with open questions, Prism lists the ones that session asked for the agent with your first message, and the agent waits on them again, so later browser answers still resume it on its own.
In Codex the agent ends its turn, and Prism's Stop hook keeps the turn open for up to 55 minutes and continues it with your answer.
Codex runs that hook only after you trust Prism's current hook definition through `/hooks`.
Elsewhere, or after the 55 minutes, the agent receives the answer with your next message, even a short one such as "go".
An answer to a question that an agent asked reaches only the session whose agent or sub-agents asked it, so another session working in the same project, on the same initiative or another, never receives it.
An answer to the approval of a requirement or ADR reaches, once and in the same ways, only an agent working in the checkout that asked for the approval, however long you take to answer.
Agents in other checkouts or on other machines are not told, but any agent that reads that file also reads your latest answer and its note, so requested changes are not lost when nothing waits.

### Who asked a question

Under its question each card names the session that asked it, as `Asked by <harness> on <machine> · <repository>/<branch>`, such as `Asked by Claude Code on studio · shop/main`, with ` · cloud session` added for a Claude Code on the web session.
A question asked before Prism recorded who asks, or whose record is missing or damaged, reads `Asked by an unknown session`.
The name of a known asker is a button that opens a popover headed with that name, which lists the asking session's details:

| Term | Value |
|---|---|
| Harness | The harness, such as `Claude Code`. |
| Computer | The machine it ran on. |
| Checkout | Its repository and branch, with ` · cloud session` added for a Claude Code on the web session. |
| Asked | When it asked, in words that keep themselves current, such as `14 min ago`. |

For a Claude Code on the web session the popover ends with an **Open session** link, which opens that session at `claude.ai/code` in a new tab.
The link opens only for the Claude account that started the session, and the shared records hold only the session's id, never its address.
Escape or a click outside closes the popover, and Escape returns focus to the name.
Beside the name an icon names the state of the asking session, and its tooltip says why when Prism cannot tell:

| Icon | Meaning |
|---|---|
| Waits for your answer | A wait of an agent, on any machine that shares the records, holds the question, so your answer reaches it on its own. |
| Open, not waiting | The session is open on this computer but no wait holds the question. |
| Not running | The session is not open on this computer. |
| Prism can't see this session | The session is a cloud session, ran on another machine, ran in a harness that Prism cannot ask, or its harness did not answer. |
| Owner not verified | The session is a cloud session whose question an older Prism asked, so Prism does not know which Claude account started it; the tooltip says that your answer tries to wake it from this computer, that Claude Code refuses if another account owns it and the card then says so, and that you can always open it from the link. |

Prism tells whether a Claude Code session is open from `claude agents --json`, run in the checkout that asked, a Codex session from its thread lock under `CODEX_HOME`, or `~/.codex` without it, and a session that Prism launched from its launch.
Only the machine that asked can tell, because the session's id stays in that machine's review app folder and never reaches the shared records.
A wait holds its questions for 15 minutes and renews the hold every 5 minutes, so a wait that stopped without ending, such as one whose computer crashed, stops counting as waiting within 15 minutes.
For a session that is open but not waiting, the card says `Prism cannot reach this session, because no wait holds the question. Send any message in that <harness> session, and it reads the answer.`
A question that no session will read, because its asking session is not running or Prism cannot tell, has **Withdraw** in its **Deliver** group, a borderless button just before the button that sends your answer, which says what it does in its tooltip.
Withdraw closes the question without an answer and removes it from Attention, records who withdrew it and when, and starts no session.
It is unavailable while a session waits on the question, while the asking session is open, and once the question has an answer.
Withdrawing a requirement's or ADR's approval leaves the file's recorded status and accepted version as they were.
A session that later waits on a withdrawn question learns at once that you withdrew it, and does not act on it as answered.
When no wait holds a question, its asking session is not open, and Prism did not launch that session, your answer also continues its work, in the same press, where its **Goes to** choice names.
A continuation is one of three ways, each on one named computer:

1. **Wake the cloud session that asked** posts one turn into the Claude Code on the web session that asked, from your own computer, through `claude -p <pointer> --cloud <session>` run in this checkout.
   The turn is only a pointer, `Prism: question <id> of the initiative <initiative> has an answer in the review app. Read it from Prism's records before you continue.`, so neither your answer nor anything else of the question reaches Claude Code, and the cloud session reads the answer from Prism's records.
   It applies only to a question that a cloud session asked, only when this review app does not itself run in a Claude Code cloud session, since a wake must be sent from your own computer, and only when `claude` is on `PATH`.
   It also applies only when this computer's Claude Code is signed in to the Claude account that started the cloud session: the cloud session's Prism records that account with the question, and Prism compares it with `oauthAccount.accountUuid` in `.claude.json` of the folder that `CLAUDE_CONFIG_DIR` names, or of your home folder.
   A question whose record names no account, such as one that an earlier release asked, is woken from any of your computers whose Claude Code is signed in to an account, and Claude Code itself refuses the wake when another account started that session, so the card then stays in **Needs you** with Claude Code's reason and **Try again**.
   A computer signed in to an account other than the one that the record names, or whose Claude Code names no account, such as one signed in with an API key, never wakes it.
   Prism waits for the wake for at most 120 seconds.
2. **Resume the session that asked** continues the asking Claude Code or Codex session itself, under its own session id and headless in its own checkout, with a message that your answer is in Prism's records.
   It applies only on the computer where that session ran, while that session is not running and Prism can tell so, and while no launched session of the question's initiative runs there.
   The resumed session then shows under the agents as a launched session, which **Stop** and **Resume** act on as on any other.
3. **New orchestration session** launches the question's initiative as **Launch** does, with the initiative's host and models and its one-session rule, and its start names the answered question, so the new session acts on your answer first.
   It applies only to a question of an initiative that the roadmap lists and that has neither shipped nor been superseded.

None of the three asks you outside the browser: the write session of the review page that Prism opened for you, which [Which tabs can make changes](#which-tabs-can-make-changes) describes, is the only guard, while **Launch** and **Resume** of a launched session still ask.

**Goes to** lists where the answer can go, in this order, and is preset to the first one that is available, so an answer sent without picking goes there:

1. For a cloud session that asked, its wake, sent from this computer when a wake applies here, else from the first of your other computers that is online and can send it, also for a question whose record names no account, as `Cloud session · <computer> wakes it`.
   A review app that runs in a cloud session cannot send a wake, and with none of your computers online that can, the wake is unavailable with `A wake must be sent from your own computer, and none of yours that can send it is online.`.
2. For a Claude Code or Codex session that asked, its resume on the computer where it ran, which is unavailable while that computer is offline, and with `Prism does not know which computer this session ran on.` for a question that an earlier release asked on another computer.
   A session of another harness cannot be resumed by its id.
3. A new orchestration session on this computer.
4. A new orchestration session on each of your other computers that can start one, unavailable while that computer is offline.

Your other computers are those whose review app says, in the project's shared records, that they can run sessions.
Each review app that runs on a computer with Claude Code or Codex on `PATH`, and not in a Claude Code cloud session, writes that record when it starts and again every 2 minutes while it runs, at `computers/<machine id>.json` in the record store, or under `.prism/` without one.
The record names the computer's machine id and host name, its Claude account, whether it can wake a cloud session, which needs Claude Code signed in to an account, and whether it can start a new session, and when it last said so; it holds no path, session id, or launch.
Only records of the Claude account that this computer is signed in to count as your computers, and a computer that has not said so for 10 minutes is offline.
A target that is unavailable shows why, and an answer sent to one is refused with `Goes to: <reason>` before anything is recorded.
A target you picked that becomes unavailable before you send, such as a computer that goes offline, is dropped at once, also while the **Goes to** menu is open, and **Goes to** returns to its preset, which is where the answer then goes unless you pick again.
With no target available, the answer is recorded and nothing continues the work.

An answer whose target names this computer continues the work here with that way alone, and when that way no longer applies, its continuation fails with why.
An answer whose target names another of your computers is only recorded with its target, starts nothing here, and its card says `Waiting for <computer> to wake the cloud session that asked.`, `Waiting for <computer> to resume the session that asked.`, or `Waiting for <computer> to start a new orchestration session.`.

Whose question it is is told by the Claude account, never by a Git name or email.
In a Claude Code cloud session the account is the session's own, and elsewhere it is the account that this computer's Claude Code is signed in to.
The session that asks records its computer's machine id and its Claude account with the question.
A question counts as yours when it was asked on this computer, by a session of the account this computer is signed in to, or by a session whose account is unknown.
A teammate's question offers no **Goes to**: your answer is only recorded, the card says `Only recorded: the person whose session asked continues the work.`, and nothing starts or wakes.

The card of an answered question then says, in place of the latest wake, how the work continued: `Continued <time>: <what continued it> on <computer>`, `<computer> is continuing the work.`, the line it waits on, `Nothing continues the work: <reason>`, or `The work did not continue: <reason>` with the last line Claude Code printed or why the start was refused.
A question whose work did not continue stays under **Needs you** with **Try again**, and every other answered question moves to **Answered**, also one whose answer waits for another of your computers.

The computer that an answer's target names continues it the next time its review app looks at the records: each time it lists Attention, and after each sync of the record store.
When the target's way does not apply there, the continuation fails with why and nothing else starts, whichever computer sent the answer.
Otherwise it continues the answer with the target's way alone, but only when one of your computers sent it, by its machine id or by the Claude account it is signed in to, and an answer that another account's computer sent there starts nothing.
Before it starts anything or records a failure, it records its claim on the answer, and with store sync on it syncs first and continues only when its claim is still the one the store holds, so two computers never continue the same answer.
When the store's remote cannot be reached, it puts the record back and tries again at its next look, and a claim of another computer, made within the last 10 minutes, keeps it from continuing.
An answer recorded without a target, as by an agent or by an earlier release, is never continued by itself.

**Continue** lists **Goes to** too, preset to the answer's target while that target is available, else to the first target that is.
It is labeled **Try again** after a failure, **Send** while the answer waits for another computer, and **Continue** otherwise.
The card of an answered question shows it in the same **Deliver** group, with the **Goes to** picker and that button at the group's right end, so the card of an answer that waits for another computer shows that wait, the picker preset to its target, and **Send**.
A target on this computer continues the work here, after the same claim, and a target on another computer only records the answer for that computer, with this computer as the one that sent it, so you can switch an answer that waits from one computer to another, and only the computer it now names continues it.
**Continue** is unavailable before an answer, while a session waits on the question or the asking session is open, since that session reads your answer itself, for a session that Prism launched, which resumes from its launched session, with `The person whose session asked continues the work.` for a teammate's question, once the work continued, while another computer continues it, and when no target is available, each with why.

A teammate's answer starts nothing by itself on any computer.
When a teammate answers your question, the answer waits under **Needs you** until you continue it with one press of **Continue**; a teammate's answer to a teammate's question lists under **Answered**.
Which computer continued an answer, how, and how far it got is a shared record beside the question that names the answer's history entry and holds no session id, launch, choice, or note, and each continuation that starts, sends, or fails is in the initiative's history as `gate.continue`.
An answered requirement or ADR approval whose asking session Prism recorded, or whose answer continued its work, stays under Answered, or under **Needs you** while its continuation failed, with its answer, so you can continue its work, until a newer approval of the same file is asked or for 7 days.
Under **Needs you**, after the permission requests, the questions, each group of a format migration run that asks you, and each group of a failed or partly applied format migration run list together, newest first by when each was asked or failed, and the problems and notes without a time follow them.
Attention also lists blocked slices, open findings, failed verifications, and active work.
In a window as narrow as a phone, Attention opens on its list, and picking an item shows its card in place of the list, with **All items** to go back.
A slice that is not done is a failed verification while its latest verification run failed, with the reason in words, such as `The tests failed, 2 tests failed`, until a later run passes or the slice is done.
Choosing a kind or an initiative in the sidebar opens Attention filtered to it, at an address such as `attention:failed` or `attention:work/<initiative>`, which shows only those items, says above them the filter and its count, such as `Failed verifications · 1 of 14 items`, and offers **Show everything**.
Each filtered item opens where it is handled: a question opens Attention with that question picked so you can answer it, and a failed verification opens its slice.
Questions are the recorded questions that wait for an answer and the notes left for you; problems are unreadable or invalid records, a missing or invalid roadmap, initiatives with a record that the roadmap does not list, the roadmap's open questions, and workflow settings warnings.
Format findings are the requirement files, ADRs, glossaries, and feature files that break their Prism format, one item per kind of file, as `check_artifacts` reports them, in the checkout and in every record store scope the checkout sees.
The page `attention:formats`, which an agent can also open with `present_review`, shows each kind with its count, its files that keep an earlier Prism format under **Earlier Prism format** apart from the others under **No Prism format**, each file's path and the scope that holds it, and each broken rule with its message and line.
A file whose format migration failed offers **Run again**, which runs that migration again after you confirm it, and one whose migration asks you offers **Answer**, which opens the file's own page.
Every file that breaks its format counts, and nothing hides one; a changed file shows its new findings the next time the page loads, and a file that comes to keep its format leaves the count.
**Answered in the last 7 days** lists the questions answered or closed in the last 7 days, newest first, each with its initiative and slice and your answer or the reason the agent closed it.
Under Earlier questions it shows the 20 most recently closed questions with your answer, or with the reason the agent gave when it closed a question you had not answered in the browser.
Under Recent changes it shows the 20 newest actions applied from the review app, newest first: setting changes and answers of every initiative in the project's records, answers to the approvals of the requirements and ADRs this checkout sees, each with the file and its scope, comments left on the files this checkout sees before notes existed, each with the file, its scope, the line, and the start of the comment, notes written, replied to, edited, addressed, or reopened from the review app on the files this checkout sees, each with the file, its scope, and the start of its text, and index rebuilds of this checkout.
Each change shows the value before and after it, the author's Git name, or email when no name is set, and the checkout label and host the change came from.
A change applied in any tab joins the top of the list at once, also a setting change or answer from another checkout whose records live in the same record store, and an approval answered or a note action in another checkout of that store when this checkout sees the file, while another checkout's index rebuild never appears.
A note action is read from the note's own files, so it stays under Recent changes after the page reloads, and every checkout that sees the file lists it, on another machine once the record store has synced; it names the host the person wrote from where another change names its checkout.
An answered approval stays under Recent changes after it leaves Needs you.
A change that a record store sync brings from another machine appears the next time Attention loads.

Only a tab that Prism opened can answer; see [Which tabs can make changes](#which-tabs-can-make-changes).
See [Upgrading to managed records](upgrading-to-managed-records.md#answering-in-the-browser) for the tool timeout that the Claude Code wait needs.

### Format migration runs

A [format migration run](workflow.md#format-migrations) lists on Attention one item for each group of linked migrations, the files that one migration reads and writes together, and never one for the run as a whole.
A group that holds a point waiting for your answer is a question, also while Prism already applies another group of the run, and counts only its open points.
A group whose migrations failed, in a failed or partly applied run, is a failed item with its reason until a later run of its files follows it, and a group that applied or holds no open point lists no item.
A run that waits for a host is a problem with the reason.
Each item is titled `Format migration · <first file>`, with `and <n> more` when its group reads or writes more than one file.
Its card lists every file of the group, each source and each target, with how the group uses it, such as `rewritten in place` or `source, its text moves into ledger.md`, and its open points, as a row that opens that file's page.
An asking group's card offers **Open the file**, where you answer each point as [Review a file in the record store](#review-a-file-in-the-record-store) describes.
A failed group's card shows the reason, says that nothing of the group was applied and whether the run's other files applied, and offers **Run again**, which starts a new run of the run's files that still break their format after you confirm it.
The review app has no page for a run, and nothing links to one.
A file in a record store that a run migrated says on its page `Prism migrated this file into its format`, with the date, and its **Made from** row names the files it was made from.

## Changes you make in the page

Every change that the review page makes is an action: answering a question, changing an initiative setting, writing or changing a note on a file in the record store, rebuilding an index, or launching, stopping, or resuming a launched session.
The page sends each action with the version of the record it showed you, so when an agent or another tab changed that record in the meantime, Prism refuses your action and changes nothing.
Apart from a rebuild, which starts Prism's own indexer, the launched-session actions of [Launched sessions](#launched-sessions) on [the Agents page](#the-agents-page), the agent installs of [Install, update, or remove an agent](#install-update-or-remove-an-agent), which run `npm` or `uv` in Prism's own folder, and the settings actions of [Project and repository settings](#project-and-repository-settings), which write, commit, and push only a checkout's Prism configuration file, an action changes only Prism's records, and it never runs a command, changes a project file, or writes to Git.
Answering the approval of a requirement or ADR also needs a tab that can make changes, and Prism records nothing when the file changed since the approval was asked.
When more than one pending approval holds the same id, as a copied status record or a scope move that stopped halfway can leave, Prism lists each one, names every file and scope that holds the id, and refuses an answer to any of them, so the agent asks again for the file it means.
A note needs a tab that can make changes and a Git `user.name` in the checkout, and Prism stores nothing when the file changed since the page showed it; the page then shows the current file and keeps your note unsent.
A reply, an edit, or marking a note addressed or open again is likewise refused when the note changed since the page showed it.
While the record store cannot be used, such as when it is unavailable or the checkout's repository name is refused, Prism refuses an approval answer or a note with the same reason that reading the file gives, and records nothing.

### Which tabs can make changes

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
| `The link that Prism opened it with was already used, or was more than two minutes old when the page first loaded.` | The tab loaded the address Prism opened, but the review app refused the grant in it, and the [Prism log](#logs) says why. |
| `The review app did not answer when it took the link that Prism opened it with, so try again in a moment.` | The tab could not reach the review app, or the review app did not answer in time, while the tab exchanged its grant. |
| `Its write session ended, because the review app restarted.` | The review app refused the tab's write session, so the tab dropped it. |

To get a tab that can make changes, press the banner's button, run `prism review` in the project, or ask the agent to present the review, which opens the system browser, while no tab that can make changes is open.
Prism opens the browser with `open` on macOS, through the Windows URL handler on Windows, and with `xdg-open` on Linux.
Under WSL it tries the Windows URL handler first, through the `rundll32.exe` that Windows puts on the WSL path, so the review opens in your Windows browser, and then `wslview` and `xdg-open`.
When no opener takes the address, the agent's result and `prism review` say that Prism could not open a browser and that the URL opens a tab that can only read, so answer gates in the conversation, and the [Prism log](#logs) names each opener that failed with its reason as a `browser_open_failed` warning.
The review app keeps the write sessions it issued when a newer session replaces it on the same port, and accepts none after it exits and starts again, so after such a restart open the review again the same way.
Only a tab that can make changes counts as an open review tab, so a read-only tab never stops Prism from opening a tab that can.
A session of an earlier Prism release that presents through a newer review app opens only tabs that can read, so for that session any open review tab still counts and it opens no further tab.

Prism records each action with when it happened and who made it.
The author is the `user.name` and `user.email` that Git reports in the checkout whose page you used, with that checkout's `repository/branch` label and this machine's host name.
That author is what the checkout's Git configuration claims, so Prism shows it as information and never as proof of who made the change.
Answers and setting changes go into the initiative's history, which every checkout of a workspace shares, and which keeps the newest 200 entries.
An index rebuild goes into the checkout's own index history, `index-history/<checkout>.json` in Prism's state directory, which stays on this machine.

An initiative has these settings, each with its default and the moment an agent acts on a change:

| Setting | Values | Default | Takes effect |
| --- | --- | --- | --- |
| Host | Each host Prism supports: Claude Code, Codex, and each [ACP agent](#acp-agents) this computer offers | None stored, shown as the first host found on this computer | For launches started after the change; a running or resumed session keeps the host it started on. |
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

Every setting can change at any time, including after work on the initiative started.
Once an initiative ships, its state is history, so every action on the initiative, its slices, and its questions shows as unavailable with the reason `The initiative shipped on <date>, so its state is history.`, and Prism refuses one sent anyway and changes nothing.
Index actions are not part of an initiative, so shipping one leaves them available.

### Initiative settings

**Settings** at the top of the initiative page opens the **Settings of <initiative>** dialog, and on every slice page of the initiative an **Initiative settings** card opens from **Details and settings** at the end of the page bar, below the slice's details.
An initiative whose record cannot be read and that the roadmap does not list has no settings, so its page offers none.
On a slice page the card names the initiative above its title, because the settings belong to the whole initiative and a change there applies to every slice.
Each setting shows its options as a button group, the sentence on when a change takes effect, and for an on or off setting what the picked option does.
**Host** is one choice of every host Prism supports, as found on this computer: Claude Code, Codex, and each [ACP agent](#acp-agents), each with a line under its label.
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

Each component that `## Components` declares has its own index target, named `<repository>/<component>`, after the root component of the checkout.
Rebuilding a component's index prepares only that component, also one that has no index yet, retries it when its last build failed, and reuses its index without a build while it is up to date.
A rebuild is refused while that component's index is already being built, and a rebuild of another component waits for the running build without stopping it.
In a repository without components, the root component's rebuild prepares the checkout's one index.

### Workspace settings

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

**Add component** under **Components**, and **Edit** on each component's row, open the small **Edit component** dialog of that repository, with the component's **Name**, its **Folder**, and **Uses**, a list of the components whose code it calls, in this repository or another of the workspace, such as `web/ui`.
**Done** checks the repository's components with your edit; a value that breaks a rule, such as a folder that overlaps another component's, is marked with the reason beside its field, and Done stays off until the values pass.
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

### Project and repository settings

The review app reads and changes the [project's settings](workflow.md#yaml-configuration) through its actions, so a change from the page passes the same checks as every other action.

In the review app, `GET <base>/api/project-settings` of a listed workspace answers without a write session, and never names a folder of this computer:

- `workspace`: the workspace's name, the record store's address it is listed by without credentials, and the name's revision, `none` while the store keeps no name.
- `project`: the store's project-wide settings, each with its label and description, and the revision of the store's record, `none` while it holds none.
- `repositories`: each repository the store registers, in name order, read from the configuration at the default branch tip of the clone that Prism keeps of it, never from a checkout.
- `sessions`: how many agent sessions of the workspace run, and the notice they give.

Each repository gives its address without credentials, its default branch, its code state and message, its configuration's format (`yaml`, `markdown`, or `none`) and revision, its `verification` and `components` settings, the languages of its files, and a Markdown configuration's conversion preview.
The languages come from the clone's file names alone, most files first, at most five, so Prism fetches no file's contents for them.
A repository whose clone is not ready or cannot be reached lists only its state and message.

The target `settings:project` offers **Change a project-wide setting** (`settings.set`), which writes the setting into the record store and reaches everyone who shares the store.
A workspace without a record store keeps its project-wide settings in each repository's configuration, so the action is unavailable there and says why.

The target `settings:workspace` of a listed workspace offers `settings.check` and `settings.save`, which both take one field, `changes`: a JSON text of at most 200,000 characters of the form `{ workspaceName, project, repositories }`, each part optional.

- `workspaceName` is `{ revision, value }`.
- `project` is `{ revision, settings }`, mapping project-wide keys to values.
- `repositories` lists `{ name, revision, settings, convert, push }`, where `settings` maps `verification` and `components` to values, `convert` is true to convert a Markdown configuration to YAML, and `push` is `default` or `new-branch`.

A change of another form is refused with `invalid_request`.
Both actions check every value first, and a value that breaks a rule refuses the whole request with `setting_invalid`, naming the repository, or null for a project-wide setting or the name, the key, the rule, and a message.
`settings.check` then answers `problems: []` and writes nothing.

`settings.save` writes the workspace name and the project-wide settings to the record store, each against its own revision, so a part that changed since the page read it is answered `stale_revision` alone while the other is saved.
When the request holds a repository, the save first asks you to confirm with `Prism commits and pushes the settings of <repositories> to <default branches> with this computer's Git credentials.`
Each repository is then saved on its own, so one repository's refusal never stops another's:

1. Prism fetches its clone, and when the configuration at the default branch tip changed since the page read it, it writes nothing and answers `config_changed` with the repository's current entry.
2. Otherwise it builds the commit in a temporary worktree of the clone without checking out any file, so no other file's contents are fetched, and no checkout of yours changes.
3. A YAML file keeps every byte but the changed values, a Markdown file keeps every byte outside the bodies of the sections that change, including its line endings, or, with `convert`, becomes `.prism/workflow.yaml`, and a repository without a configuration gets a new `.prism/workflow.yaml` that names the repository and the workspace's store.
   Prism stores the file's bytes as they are, so no `.gitattributes` filter, such as Git LFS, line-ending conversion, or encoding applies to them.
4. Prism commits only the configuration with Git's own identity and every hook off, as `Change Prism settings: <keys>`, `Convert Prism settings to YAML`, or `Add Prism settings`.
   A conversion gives the record store the project-wide values it moves out of the Markdown file before it pushes, and when the store refuses them Prism pushes nothing and answers `push_failed` with the store's reason, so no value is lost.
5. It pushes the commit to the default branch, or with `push` `new-branch` to `prism/settings-<repository>`, then `-2`, `-3`, and so on when the remote already holds that branch.
6. It removes the worktree whatever happened, leaving no folder, branch, or ref of its own in the clone.

Each repository's outcome is one of these:

| Outcome | What happened |
| --- | --- |
| `saved` | The default branch took the commit, which `commit` names. |
| `pushed_branch` | The new branch in `branch` took the commit, and `link` is the pull request link the remote answered with, or null. |
| `config_changed` | The configuration changed on the default branch since the page read it, and `current` holds its entry now. |
| `push_refused` | The remote refused the push, such as a protected default branch, with Git's message in `reason`; save again with `push` `new-branch` to put the change on its own branch. |
| `push_failed` | Git failed for another cause, such as an unreachable remote, with its message in `reason`. |
| `git_identity_missing` | Git resolves no identity, so Prism commits nothing; set `user.name` and `user.email` and save again. |

A push refused because the default branch moved meanwhile is tried again from the fetch at most twice.
Every `reason` is Git's own message with every user name, password, token, query, and fragment of a URL taken out.
A save that changed anything answers `takesEffect` with `Running sessions keep the settings they started with. Sessions started after this change use it.`, and while an agent session of the workspace runs, the read and `settings.set` say the same.

Prism runs no command for a save but Git, with every argument built by Prism itself without a shell and every file path after `--`, an empty hooks folder of its own, and no terminal or SSH prompt, so no setting's value becomes part of a command line.
A `.prism` folder or configuration file that is a symbolic link, or not a regular folder or file, is never written.

The target `settings:workspace` also offers `repository.add`, with the fields `address` and `name`, and `repository.remove`, with the field `name`, and each asks you to confirm first:

- `repository.add` asks `Prism clones <address> with this computer's Git credentials and adds it to this workspace as <name>.`
  Before any Git command it refuses, writing nothing, an address that is not an `https` or SSH Git address, or that holds a user name other than an SSH login, a password, a token, a query, or a fragment, with 400 `address_invalid`; a name that breaks the repository name rule with 400 `name_invalid`; a name that a repository of the workspace already has with 409 `repository_exists`; and an address already registered with 409 `repository_registered`, naming that repository.
  Each refusal names its `field`, `address` or `name`, and no credential.
  It then clones the repository into the review app folder's `code/`, and a clone that fails is refused with 409 `clone_failed` and Git's `reason`, leaving no clone and no registration.
  Only after the clone succeeds does it write `repositories/<name>.json` to the store, `{ schemaVersion: 1, name, remotes: [address], root, registeredAt }`, with `root` the root commit of the clone's default branch, and answer `repository`, the repository's entry as `GET <base>/api/project-settings` lists it, whose `format` is `none` when the default branch holds no Prism configuration.
  The new registration is confirmed with the store's remote as a checkout's new registration is: when the store's remote cannot be reached, the add is refused with 409 `store_unreachable` and `reason`, and when another computer registered the same name meanwhile, with 409 `repository_exists`; either way the registration is withdrawn and Prism deletes the clone.
- `repository.remove` asks `Prism removes <name> from this workspace. Its records stay, and Prism deletes its own copy of <name>'s code.`
  It first brings the store up to date, and refuses with 409 `store_unreachable` and `reason` when the store's remote cannot be reached, since a teammate's work in the repository may be there alone.
  It refuses a name that no current registration holds with 404 `repository_unknown`, and a repository in which a slice of an initiative that the roadmap does not record as shipped names its component, as `<name>/<component>`, with 409 `repository_in_use` and `initiatives`, those initiatives in name order; an initiative whose record Prism cannot read counts as one, and the check runs again just before the registration is written.
  Otherwise it adds `removedAt` to the registration, keeping every other field and every record that names the repository, and Prism deletes its clone.

A store whose sync is off is never synced by either action, as no other record change syncs it: its own records decide, so neither action is refused because its remote cannot be reached, and nothing is committed or pushed.

On a session server, `GET api/project-settings` answers the record store's address, the store's project-wide settings with their revision, and every checkout of the workspace's store that this computer records, each with its id, repository, folder, branch, default branch, and settings.
The session server offers no `settings:workspace` target, since a repository's settings are saved only through the clone that the review app keeps.

## ACP agents

Besides Claude Code and Codex, Prism lists as a host each Agent Client Protocol (ACP) agent that you declare on this computer, and each one installed in the review app folder's `agents/` folder, whose `current.json` names the version in use.
Every host list reads the declarations and installs again on each request, so an agent you declare, install, or remove appears or disappears without restarting the review app.
The **Host** setting lists Claude Code, then Codex, then the installed agents in the order they were installed, then the declared ones in file order, each as `acp-<id>` with its label.
Prism's own runs do not run on ACP agents, so **Prism's own runs** lists each of them as unavailable.
**Launch** starts a [launched session](#launched-sessions) on an ACP agent as on Claude Code or Codex, and [What runs](#what-runs) says how it runs there.

To show an ACP agent's models and efforts, the review app starts the agent's own command in the checkout, opens one session with Prism's tools, reads the options the agent reports, and closes the session without sending it any prompt.
The **Coordinator** picker lists the agent's models in the agent's order and the efforts of the chosen model lowest first, each after **Host default**, and leaves out every other option the agent reports, such as its mode.
The pickers of the other agents offer only **Host default** and say `<label> chooses the models of its own child agents.`, because the protocol gives Prism no way to choose them.
An agent that speaks another protocol version shows `<label> speaks ACP version <n>, and Prism speaks version 1.`
An agent whose session does not start Prism's tools shows `<label> did not start Prism's tools, so it cannot run Prism's workflow: it ignores the tool servers that Prism names when it opens a session, or starts them later than Prism waits.`
An agent that needs you to sign in shows `<label> needs you to sign in before it can run:` and the names of the sign-in methods it names, each with its description only when the description says more than the name, followed by `Prism checks that it starts Prism's tools once you have signed in.`, since an agent opens no session before then; Prism never signs in for you, so sign in with the agent's own command in a terminal, and the pickers read the agent again the next time they open.
While the initiative's ACP host shows one of these reasons, **Launch** is unavailable with that reason and asks you nothing.
In the **Launch** and **Settings** dialogs the reason shows once, under the host in the **Host** choice, and **Launch** stays unavailable while the chosen host cannot run; the dialog's banners show only reasons that the **Host** choice does not, such as a model the host does not offer.

Declare agents in `acp-agents.json`, which Prism only reads and never writes:

| Platform | File |
| --- | --- |
| Any | The file that `PRISM_ACP_AGENTS` names, when it is set |
| Windows | `%APPDATA%\Prism\acp-agents.json` |
| macOS | `~/Library/Application Support/Prism/acp-agents.json` |
| Linux and others | `$XDG_CONFIG_HOME/prism/acp-agents.json`, or `~/.config/prism/acp-agents.json` without that variable |

```json
{
  "agents": [
    { "id": "gemini", "label": "Gemini CLI", "command": "gemini" }
  ]
}
```

Each entry takes these fields:

| Field | Rule |
| --- | --- |
| `id` | 1 to 40 lowercase letters, digits, and `-`, starting with a letter or digit; the host is `acp-<id>`. |
| `label` | 1 to 60 characters without control characters. |
| `command` | An absolute path, or a bare name of 1 to 100 letters, digits, `.`, `_`, and `-` that `PATH` resolves. |
| `args` | Optional: at most 32 strings of at most 2000 characters. |
| `env` | Optional: at most 32 names of the form `[A-Za-z_][A-Za-z0-9_]*`, each with a string of at most 2000 characters. |
| `autoMode` | Optional: the agent's mode value, of at most 100 characters, that runs without asking for each step. |
| `resumeCommand` | Optional: at most 500 characters holding `{session}`, the terminal command that continues a session. |

Prism takes an agent's command, arguments, and environment only from this file or an install record, and the review page cannot name any of them.
An entry that breaks a rule or takes the `id` of an installed agent is no host.
An entry that repeats an earlier entry's `id` is left out, and the earlier entry counts for that `id`.
The ids `claude-acp` and `codex-acp` are no hosts either, because Prism runs Claude Code and Codex through its own integrations.
A missing file declares no agent, and a file that cannot be read or parsed declares none.
An agent whose command is not found shows its reason, such as `Gemini CLI was not found: no gemini executable on PATH.`

`GET api/coding-agents` lists every installed and declared agent with its origin, its installed version, and whether it can be launched, with the reason when it cannot, such as the rule its entry breaks, and an unreadable declaration file is listed once with its reason.

### Agents from the registry

`GET api/coding-agents` also lists the agents of the public ACP registry at `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`, or of the index that `PRISM_ACP_REGISTRY_URL` names.
That URL must use `https`, or `http` to `127.0.0.1` or `localhost`, and any other URL is not read.
Prism keeps a read of the index for 10 minutes, so an agent that the registry adds or updates can take that long to show.

Prism lists only the registry agents that this computer can run: those with a build for this operating system and processor, such as `linux-x86_64`, `linux-x86_64-musl` on a musl Linux, `darwin-aarch64`, or `windows-x86_64`, and those with an `npx` or `uvx` package, which every computer takes.
The registry's `claude-acp` and `codex-acp` are never listed, because Prism runs Claude Code and Codex through its own integrations.
Each agent shows its name, version, authors, license, source (its repository, else its website, else its download), and description, and whether it is installed, with an update when the registry lists another version of the installed one.

Prism installs only what it can check and lock, so an agent cannot be installed, and says why, when:

- its build for this computer lists no SHA-256 checksum, so its download cannot be checked;
- its build is neither a `.zip`, `.tar.gz`, `.tgz`, `.tar.bz2`, or `.tbz2` archive nor the program itself, such as a `.dmg` or `.tar.xz` download;
- its `npx` package does not name an exact version, such as `@google/gemini-cli@0.70.0`;
- its `uvx` package does not pin one with `==`, such as `fast-agent-acp==0.10.1`;
- `npm`, for an `npx` package, or `uv`, for a `uvx` package, is not on `PATH`.

While the registry cannot be read, the list says why, keeps every installed and declared agent with the details its install recorded, and offers no install or update until the registry answers again.

### Coding agents in Settings

**Coding agents** in [Settings](#layout) lists every agent of `GET api/coding-agents`, read again each time you open the section: the installed agents, then the registry's other agents for this computer, then the declared ones.
Each row shows the agent's name and version, its authors, license, and source, which opens in a new tab, and its description.
An installed agent is marked **Installed**, a declared one **Declared**, and an available update shows as **Update <version>**.
A registry agent that is not installed offers **Install**, or in its place the reason it cannot be installed, such as a build without a SHA-256 checksum.
An installed agent offers **Update** while the registry lists another version, and **Remove**, which asks you in the page first.
A declared agent offers neither, because Prism does not install it; change it in `acp-agents.json`.
An installed or declared agent that cannot run says why under its description, such as `Broken agent was not found: no executable file at /nowhere/broken-agent.`
**Install** and **Update** wait for the confirmation outside the browser that [Install, update, or remove an agent](#install-update-or-remove-an-agent) describes, and the row says so meanwhile; a refused or declined one shows its message in the row.
Below the list the section says when the registry was read, and while the registry cannot be read a warning names its reason, such as `it answered HTTP 503`, and the list keeps only the installed and declared agents.
In a tab that can only read, the section's buttons are disabled under the read-only banner.

### Install, update, or remove an agent

The actions `agents.install`, `agents.update`, and `agents.remove` on the target `agent:<id>` install, update, and remove a registry agent on this computer.
Install and update read the registry again when you apply them, so they install the version the registry lists at that moment, not the one a page showed earlier.
Before anything is downloaded, Prism asks you every time in a dialog of your operating system, outside the browser.
The dialog names the agent, its authors, its exact version, its license, its source, and the download or package, and says that it runs with your permissions on this computer.
Its default answer cancels, and a cancelled dialog installs nothing and refuses the action with `confirmation_declined`.

Prism runs no install, build, or lifecycle script of an agent or its dependencies, and runs no code of a download before you confirm:

| Kind | Before the dialog | After the dialog |
| --- | --- | --- |
| Build for this computer | Nothing | Downloads the build, checks its SHA-256 against the registry's, and only then unpacks it with Prism's own code, or places it as the program when the download is the program itself, refusing any entry with an absolute path, a `..` part, or a link that leads outside the version folder, read as written or followed through the archive's other links, whether or not its target exists |
| `npx` package | Resolves a lockfile with `npm install --package-lock-only --ignore-scripts` | Installs from that lockfile with `npm ci --ignore-scripts` and checks that the installed version is the registry's |
| `uvx` package | Resolves hashed requirements with `uv pip compile --generate-hashes --no-build` | Creates a virtual environment and installs them with `uv pip sync --no-build --require-hashes`, so a requirement that needs a build fails, and checks that the requirements pin the registry's package and version and that the environment holds a program named after the package |

A download whose checksum or package version differs from the registry's installs nothing, leaves no file of it behind, and is refused with `install_mismatch`, naming the expected and the found value.
An agent that needs its install scripts to work fails when it starts, with its own error.
Every `uv` run has `UV_PYTHON_DOWNLOADS=never`, so `uv` uses only a Python already on the computer, and a computer without one refuses the install with `uv`'s own reason.

Each install lives in the review app folder's `agents/<id>/<version>/` beside its `install.json`, which records the registry entry, the command, arguments, and environment, and the install time.
`agents/<id>/current.json` names the version that new sessions run.
Each install lays out its downloads, the `npm` and `uv` caches, and the new version in a folder of its own under `agents/.staging/`, which it removes when it ends, and moves the version into `agents/<id>/<version>/` only once every check passed, so nothing outside `agents/` changes, neither your own `npm` or `uv` configuration nor any sign-in.

An update makes the new version current only once it installed and its command, arguments, and environment keep the rules of a [declaration](#acp-agents), and otherwise it is refused with `install_failed` and the rule it breaks, so a failed update keeps the earlier version in use.
Each launched session runs on the version that was current when its run started, and a later run of it, such as a resume, runs on the version current then.
The earlier version's folder is removed once no launched session runs on that version: when the last such session's run ends, or at the next start or periodic check of any review app on this computer, even if the review app that ran the update has ended.
While it is still kept for such a session, an update back to that version is refused with `agent_running`, so the running session keeps its files; stop the session and update again.
A removal deletes every folder of the agent, reads nothing from the registry, and is refused with `agent_running` while a launched session runs on it; afterwards the agent is no host.
One install, update, or removal runs at a time on a computer, and another one meanwhile is refused with `install_running`.

## Launched sessions

A launched session is a headless Claude Code, Codex, or [ACP agent](#acp-agents) session that runs Prism's orchestrate skill for one initiative on this computer, started from the review page.
It works on the initiative as an agent you started in a terminal would, and you watch, stop, and resume it from the page.
At the start of each launch and each resume, Prism tells the run that no person reads its messages.
The run then asks you only through a gate that the review page shows, or it decides by itself where its autonomy lets it.
Claude Code gets this note as an appended system prompt, Codex as the instructions of its thread, and an ACP agent as the last text block of its prompt.
Prism also launches a session of its own for each [format migration run](workflow.md#format-migrations), without asking and without the dialog, which runs Prism's `migrate-artifact` skill for that run alone, gets no such note, and asks you only on the pages of the files it proposes.

### Launch an initiative

**Launch** at the top of the initiative page opens the run configuration, a dialog named **Launch <initiative>**; a slice page offers no launch, and neither does a shipped initiative, whose **Settings** still open to show how its slices ran but change nothing.
It shows the latest run when there is one, then **Host**, **How the run works** with **Autonomy**, **Commit**, **Push**, **Continuation**, and **Review**, and **Models** with the coordinator and each kind of agent, each set to the initiative's current value as **Settings** shows it.
Each option says what it does when you point at it, and the chosen option's effect shows under its group.
Opening the dialog starts nothing.
Changing **Host** shows the choices kept for that host and renames the launch button, such as **Launch with Codex**, and each host shows under its label why it cannot run, as in **Settings**, and a host this computer lacks cannot be chosen.
**Cancel**, Escape, and the close button discard the dialog's changes and launch nothing.
**Launch with <host>** saves every changed choice as the initiative's settings, asking you in the page first for a risky one such as **Push** on, and then starts the session, so the initiative's history records the settings before the launch.
While a choice is not offered, the button is disabled and the dialog names the field and its reason, such as `Code review: Claude Code on this computer does not offer the model claude-opus-3.`, until you choose a value the host offers.
A refused or declined launch, such as `You declined the launch.`, shows its message in the dialog and keeps it open, with the settings already saved.
With no host stored, the launch runs the first host found on this computer.
The launch is unavailable, and the dialog still shows the settings with its launch button disabled, with `No host that Prism supports was found on this computer. Prism supports Claude Code and Codex.` while neither `claude` nor `codex` is on the review app's `PATH`, with a reason such as `Codex was not found: no codex executable on PATH.` while the initiative's host is missing, and with `A launched session of <initiative> is running on this machine.` while a launched session of the initiative runs on this computer.
It is also unavailable with `This initiative's saved settings cannot be read, so Prism cannot tell which host, models, and efforts to launch with.` while the initiative's coordination state cannot be read, so nothing starts with another host or other choices than the ones you saved.
Before it asks you anything, the launch checks the provider and every model and effort that **Models** keeps for the host against what the host on this computer reports, and refuses the first one the host does not offer with its field and reason, such as `Coordinator: Claude Code on this computer does not offer the model claude-opus-3.` or `Design and implementation: Prism kept the earlier model name Claude Opus 4.1, which Claude Code cannot take as a model.`; a launch whose choices are all host defaults asks the host nothing.
When the host cannot report its options, the launch is refused with the field that needed them and the host's reason, such as `Coordinator: Claude Code did not report its run options: it gave no answer within 20 seconds.`, so you can retry once the host answers instead of replacing a choice it may still offer.
The session runs with the coordinator's model and effort: Claude Code receives them as `--model <model>` and `--effort <effort>`, and Codex starts its thread with the model and provider and its turn with the effort, and each is left out for the host's default.
A model name you typed reaches the host only as that model, and the session's prompt stays `/prism:orchestrate <initiative>`.
A resume runs with the provider, model, and effort that the session was launched with, not with the settings at the time of the resume.
Checkouts whose records live in the same place, such as two checkouts of one shared store, count as one initiative here, so only one launched session of an initiative runs on this computer at a time.
Like every action, a launch needs a tab that can make changes.

The initiative page also shows how the initiative's latest launched session on this computer stands.
While that session failed, is blocked, waits for you, or runs, the page head shows `Last run failed`, `Last run blocked`, `Waiting for you`, or `Running` beside **Launch**, and pressing it opens the run configuration; in a tab that cannot make changes the state stands beside **Open in Agents**, which opens the Agents page.
At the top of the run configuration, **Latest run** names the session's host and state, with its reason, such as `Claude Code reported an error:` and the host's own message or `Codex ended with exit code 1.`, and **Open in Agents** opens the Agents page.
The page reads this every few seconds, so a session that fails moments after it starts shows there without a reload.

Before anything starts, Prism asks you in a dialog of the operating system, outside the browser, so a script that drives the page cannot launch on its own.
The dialog says `Start a <host> session on this computer that runs Prism's orchestrate skill for the initiative <initiative> in <checkout>? Further launches in the next 30 minutes will start without asking.`, offers **Launch** and **Cancel**, and Cancel is its default answer.
When you choose **Launch**, the session starts and the launch window opens: for the next 30 minutes, further launches and resumes on this computer start without asking, and the window's end stops no running session.
When you choose **Cancel**, or nobody answers within 2 minutes, nothing starts and nothing is recorded, and for 30 seconds after that a new launch is refused with `You declined a launch moments ago; wait a little before launching again.`.
While one dialog is open, another launch is refused with `Another launch is waiting for your confirmation.`.

| System | The dialog |
| --- | --- |
| Linux, FreeBSD, OpenBSD | `zenity`, or `kdialog` without it, on the display that `DISPLAY` or `WAYLAND_DISPLAY` names for the review app |
| macOS | `osascript` |
| Windows | `powershell.exe` |

A computer that cannot show the dialog refuses every launch with `This computer cannot show a confirmation outside the browser:` and what is missing, such as `no graphical display (DISPLAY or WAYLAND_DISPLAY) is set for the review app` or `neither zenity nor kdialog is installed`.

### What runs

Claude Code runs as `claude -p --verbose --session-id <session id> --input-format stream-json --output-format stream-json --permission-mode auto --permission-prompts host --permission-prompt-tool stdio` with the prompt `/prism:orchestrate <initiative>`.
Codex runs as `codex app-server` with the approval policy `on-request`, the automatic approval reviewer, and the `workspace-write` sandbox, and the prompt `$prism:orchestrate <initiative>`.
An ACP agent runs as the command, arguments, and environment of its declaration or install record, and Prism declares no file system or terminal capability to it.
Prism opens one session in the checkout whose only MCP server is Prism's own, run by the review app's Node with `NODE_USE_ENV_PROXY=1`, `PRISM_LAUNCH`, and the review app folder, and it sets the agent's automatic mode, the declaration's `autoMode` or else the agent's `auto` mode, then the coordinator's model and effort, before the prompt.
Prism never sets a mode that bypasses or accepts all permissions, such as `bypassPermissions` or `agent-full-access`, even when a declaration names it, and an agent without an automatic mode keeps its own.
A value the agent does not offer fails the run before its prompt with `<label> does not offer <value> for <option>.`.
Prism waits up to 60 seconds for its tools to start in the agent's session, and an agent that does not start them ends with that reason and receives no prompt.
Prism's skills are not installed in an ACP agent, so the prompt carries the text of the orchestrate skill, as an attached resource where the agent takes one, and the instruction to run it for the initiative and to read every other skill file it names with Prism's `get_skill` tool.
Prism answers no other request of the agent's, and a permission request it asks waits on Attention as described in [Permission requests](#permission-requests).
A run on an ACP agent fails with `<label> stopped: <reason>.` when the agent stops for a refusal, its token limit, or its turn limit.
A format migration run's session reads only.
It runs in an empty folder of its own, `launch-work/<launch id>` in the review app folder, outside the checkout, and that folder is removed with its launch.
Claude Code runs with `--tools ""`, so it has no built-in tool and reads no file, `--mcp-config` naming only Prism's own server, `prism-run`, scoped to the run, with `--strict-mcp-config`, so no MCP server of your own configuration or of another plugin loads, `--settings` with `disableClaudeAiConnectors` and `ENABLE_CLAUDEAI_MCP_SERVERS=false`, so no claude.ai connector loads, an `--allowedTools` list of that server's five tools alone, a `--disallowedTools` list that denies `Read` of the checkout and everything below it, which wins over any allow rule or added folder in your own Claude Code settings, naming a Windows checkout as Claude Code matches it, such as `//c/Users/me/api`, no `--add-dir`, and `--permission-mode dontAsk` in place of the automatic permission mode, so no shell command runs, and the prompt is `/prism:migrate-artifact <run id>`.
Codex runs with the approval policy `never` and the permission profile `prism-read-only`, which the thread's configuration defines and which reads only in its folder, Prism's own folder, Codex's plugin cache, the folder of each link on the way from the Codex that Prism started to its real program, that program's own folder, and the platform's minimal ones, writes nowhere, and has no network; the same configuration's `mcp_servers` names only Prism's scoped server, with `default_tools_approval_mode` set to `approve`, because under `never` Codex refuses a call to any tool it would ask about, such as `finish_migration_run`, and the prompt is `$prism:migrate-artifact <run id>`.
Whether Codex replaces your own `mcp_servers` with that configuration or adds it to them is not confirmed, and an MCP server that Codex loads runs outside its sandbox, so keep MCP servers that read your files out of the Codex configuration of a computer that runs Prism's own runs on Codex.
The session's environment holds `PRISM_MIGRATION_RUN` with the run's id and `PRISM_MIGRATION_PROJECT` with the checkout's real path, and a Prism server started with them lists and takes only `get_migration_run`, `get_artifact`, `propose_migration`, `finish_migration_run`, and `fail_migration_run`, each for that run and that project only, so a call may leave `projectRoot` out.
There `get_migration_run` also gives the configured paths, whether a record store is configured, each source's Git history, and `format`, the set type's current format with the path and exact text of its reference in the Prism that serves the run, which the session takes in place of reading the reference file, and `get_artifact` reads the run's artifacts and the files of their type under its configured path, by that type's extension and name rules, in the checkout too and without a store, and refuses every other path, every dot-file, and everything in a dot-folder, such as `.env`, `.prism`, or `.git/config`, and every other call with `migration_scope`.
An initiative's session runs in the checkout's folder; each runs with the review app's environment, without the variables of an agent session that the review app may have inherited, and with `PRISM_LAUNCH` set to the launch's id.
In an initiative's session, the host's own permission handling and the project's own host settings apply first: Claude Code decides what it can in its auto mode and Codex under its automatic reviewer, and each asks Prism only the rest, so how often a session asks depends on your host settings.
Prism answers no question of the host itself, and an action that the host's automatic handling refuses ends as a refusal that the session shows.
A session keeps running when the review app exits, idles out, restarts, or is replaced by a newer release, because a supervisor process of its own starts and watches the host.
Each launched session keeps its record in `launches/<launch id>/` in the review app folder, readable only by you, and Prism removes it 14 days after the session's last run ended.
The host's session id stays in that record on this computer: no shared record, history entry, or log holds it, and only this computer's page shows it, in the command that continues the session in a terminal.
Each run keeps the last 64 KiB of its host's standard error, with the host's session id replaced, in `run-<n>.stderr` of the launch's folder, and a run that failed without an error answer gives as its reason the last line of that text that is not a stack frame.
A run on an ACP agent also keeps the usage the agent reported: the tokens of its answer, the context used and its size, and the cost, each shown as not reported when the agent gave none.
Each run also keeps the model its host reports as soon as the host names it, from Claude Code's first `init` event or from the result of Codex's thread start or resume, and a launched session names the model of its latest run; a run whose host names no model, or a value longer than 128 characters or holding a control character, keeps none.

### Permission requests

Each permission request that a launched session's host still asks, Claude Code's prompt to use a tool, a Codex approval of a command, a file change, or more permissions, or an ACP agent's request to run a tool, keeps the session waiting and waits for you on this computer's Attention.
An ACP agent's request to call one of Prism's own tools, which the agent names as `prism/<tool>`, `prism__<tool>`, `prism.<tool>`, `prism:<tool>`, or `mcp__prism__<tool>` for a tool that Prism's server listed to it in the run, is the exception: Prism allows it once without asking you, because those calls are what the run was launched to make, and counts it in the run's record.
It lists with the initiative, the host, the action that the host named, the host's reason, and when it was asked, oldest first, and it counts toward the waiting questions that the page's title and desktop notification show.
The action holds everything that an allow of the request covers, as compact JSON after a short name:
- A Claude Code request shows the tool and the input it would run with, such as `Write {"file_path":".claude/settings.local.json","content":"{}"}`, because that input is what an approval allows.
- A Codex command shows the command, such as `touch /etc/hosts`, followed by the folder, environment, kind, and network host it runs with whenever Codex sets them, such as `curl https://example.com {"cwd":"/","networkApprovalContext":{"host":"example.com","protocol":"https"}}`; the amendments Codex proposes are left out, because Prism never applies one.
- A Codex file change shows `File change` and the paths, kinds, and diffs of every file it writes, as Codex last described the change before it asked, plus the folder it asks to write under for the rest of the session when it asks for one, such as `File change {"changes":[{"path":"src/new.txt","kind":{"type":"add"},"diff":"hello\\n"}]}`.
- A Codex permissions request shows `Permissions` and the permissions it asks for.
- An ACP agent's request shows its tool call's title followed by the tool call's raw input, such as `Write file {"file_path":"notes.txt","content":"hello"}`, with the title, kind, and raw input taken from the agent's earlier updates of the same tool call when the request leaves them out; an agent that sends no raw input shows only the title, or `a tool of kind <kind>` without one, because that is all it says the tool call does.
The action and the reason show on one line with every character the host sent visible: a backslash shows as `\\`, a line feed as `\n`, a carriage return as `\r`, a tab as `\t`, and any other control, format, or line or paragraph separator character as `\u{<code>}`, such as `\u{202E}`, so no host text can hide part of itself or add a line.
An action or reason longer than 1,000 characters shows as its first 1,000 characters followed by `…`, and such a request can only be refused: **Allow** answers `approval_too_long` before any dialog, because a confirmation could not show what you would allow.
The session shows **Waiting for you** with the reason `Asks you to allow: <action>.`.
On Attention each request lists under **Needs you**, before the questions, with a lock, the action as its title, `Permission · <initiative> · <host>` under it, and how long ago it was asked.
Its card is headed `<host> asks you to allow: <action>`, lists **Initiative**, **Host**, **Action**, and **Reason**, and offers **Allow** and **Refuse** with the hint `You confirm outside the browser.`.
When Prism refuses your answer, such as an **Allow** answered with `approval_too_long`, `approval_unavailable`, or a declined confirmation, the card shows why in plain words and the request stays on Attention until you refuse it or it ends.
A request lives only in the session's folder on this computer, so it never reaches a shared record or another machine, and only the review app of the computer whose session asked it can answer it.

**Allow** asks you again outside the browser every time, in a dialog of the operating system that names the initiative and the host, then shows the whole action and the whole reason each on its own line, and whose default button refuses; an open launch window does not skip it.
The process that runs the session and answers its host shows that dialog itself, and it allows only the request whose own dialog you confirmed, so no file or message that another program of this computer writes, the session's host included, can approve anything.
Only once you choose **Allow** there does Prism answer the host, and it answers with the host's allow for this one request alone: Claude Code runs the tool with the input it asked for, Codex accepts the command or file change and nothing more, and an ACP agent gets its allow-once option.
When you choose **Refuse** in that dialog, or nobody answers within 2 minutes, the request keeps waiting and the action is refused with `confirmation_declined` or `confirmation_timeout`.
A request whose host offers no allow that covers only this one request, such as an ACP agent that offers only an always-allow option, cannot be allowed and is refused with `approval_unavailable`.
Some requests can only be refused, and **Allow** answers `approval_unavailable` before any dialog, with the request still waiting until you refuse it or it ends:
- A Codex permissions request, because the narrowest grant Codex takes lasts for the rest of its turn: `Codex asks for these permissions for the rest of its turn, so Prism can only refuse it.`
- A Codex file change that asks to write under a folder for the rest of the session: `Codex asks to allow writes under <folder> for the rest of the session, so Prism can only refuse it.`
- A Codex file change whose files Codex did not describe before it asked, or described as no change, whose action shows as `A file change that Codex did not describe`: `Codex did not say which files this change writes, so Prism can only refuse it.`
- A Codex command request without a command, whose action shows as `A command that Codex did not name` followed by the folder, environment, kind, and network host Codex sets: `Codex did not say which command this runs, so Prism can only refuse it.`
- A Claude Code request without a tool name, whose action shows as `A tool that Claude Code did not name` followed by its input: `Claude Code did not say which tool this runs, so Prism can only refuse it.`
- An ACP agent's request whose tool call has neither a title nor a raw input, whose action shows as `A tool of kind <kind> that <label> did not describe`: `<label> did not say what this tool call does, so Prism can only refuse it.`

**Refuse** needs no dialog: Claude Code is told `The person refused this on Attention.`, Codex declines, or for a permissions request is granted no permission, and an ACP agent gets its reject-once option, or a cancelled answer when it offers none.
When the session's run ends, or you stop it, while a request waits, Prism refuses the request to the host if it still runs and removes it from Attention.
When Codex changes the patch of a file change while its request waits, what an allow would cover has changed, so Prism declines that request and removes it from Attention, and a dialog for it that is open then allows nothing.
When the host reports that it settled a waiting request by itself, as Codex does with `serverRequest/resolved`, an ACP agent with `$/cancel_request`, and Claude Code with `control_cancel_request`, Prism removes the request from Attention without answering it, the session no longer shows **Waiting for you** for it, and a dialog for it that is open then or that you confirm later allows nothing.
An answer to a request that no longer waits in the session is refused with `unknown_request`.
Each answer is recorded in the initiative's history as `launch.permission` with the decision and the action.

### How the review app reads a host's models

The review app offers only the models, providers, and effort levels that a host on this computer reports, so it asks the host itself, and only for a tab that can make changes.
Claude Code is asked as `claude -p --verbose --no-session-persistence --settings {"disableAllHooks":true} --strict-mcp-config --mcp-config {"mcpServers":{}} --input-format stream-json --output-format stream-json` with one `initialize` request and no prompt.
Codex is asked through `codex app-server` for its providers and its visible models, without opening a thread.
Either way, the host runs in the checkout's folder without the variables of an agent session, starts no model turn, so it spends no usage, keeps no session in its history, and runs none of your hooks or MCP servers.
The review app closes the host's input once it has the answer, and ends a host that still runs 5 seconds later.
A host that gives no answer within 20 seconds is ended and reported as `<host> did not report its run options: it gave no answer within 20 seconds.`; set `PRISM_RUN_OPTIONS_TIMEOUT_MS` for the review app to wait from 200 to 60000 milliseconds instead.
A host that sends more than 4 MiB, or lists more than 1000 models or 100 providers, is reported as failed with that reason, and the review app shows at most 100 characters of each name, 300 of each description, and 16 effort levels for a model.
A host's answer is kept for 10 minutes per checkout, and per provider for Codex, while an answer that failed is asked for again next time.
The review app leaves out every option that it does not know or that changes how the host grants permissions, so those stay at the host's own values.

### The Agents page

The Agents page lists every agent working on this workspace and every session launched on this computer, one row each.
Open **Agents** from the top bar's **Agents** menu or the Jump palette, or at the address `review?artifact=agents`; the old address `review?artifact=launches` opens it too.
Its lead reads `Every agent working on this workspace, and every session launched on this computer.`.
It lists every launched session on this computer whose checkout shares this checkout's records, and every live or expired claim on the workspace's slices that no launched session here holds.
A launched session holds the claims its own agent takes, so its slice shows in its row rather than in a row of its own.

**Show** narrows the table: **All**, **Needs you**, **Launched from Prism**, **Started outside Prism**, **Expired**, and **Archived**, each with its count.
**All** shows neither an archived session nor a claim whose lease passed a day ago or more, and counts only what it shows; a claim leaves it once its expiry is a day old.
**Launched from Prism** shows the **Needs you** and **Launched from Prism** groups, every launched session that is not archived, **Expired** shows every expired claim however long ago it expired, and **Archived** shows only the archived sessions.
The addresses `agents:needs-you`, `agents:this-computer`, `agents:other`, `agents:expired`, and `agents:archived` open the page with that choice made.

The table's columns are **Agent**, **Host · model**, **Working on**, **State**, and **Time**, and a last column holds a row's actions.
Its groups come in this order, each with the count of what the Show choice shows of it, and a group without agents is left out:

| Group | What it lists |
| --- | --- |
| Needs you | Launched sessions that failed, then those that ended without a result, then those that wait for your answer, the latest launched first. |
| Launched from Prism | Every other launched session that is not archived, the latest launched first. |
| Started outside Prism | Agents that hold a live claim, the claim that lapses first first. |
| Claims that expired | Claims whose lease passed, the latest to lapse first. |
| Archived | Archived launched sessions, the latest launched first, shown only under **Archived**. |

**Agent** names the agent by the name its client gave itself, such as `Claude Code` or `codex-mcp-client`, exactly as the client wrote it, and otherwise by its claim's label, such as `Dana on studio-mac`, or `Launched session` for a launched session that holds no claim; it opens nothing.
Under a claim's own name the row shows the claim's label, and under a launched session's name it says when the session started, how its last run ended, and how many runs it had when more than one.
**Host · model** names the harness and the model as `<harness> · <model>`, such as `Codex · gpt-5.5`, the harness alone without a model, and `Agent` when nothing names them.
The harness reads by the label of Prism's list of hosts, so a launched session and a claim of one harness read the same, and a name a client gave itself is never shown as the harness.
**Working on** starts with a link to the work item: the initiative's title, which opens the initiative page, or for a format migration run's session `Format migration` with the type's label, such as `Format migration · Requirements`, as text without a link, since a run has no page.
Under it the row says `Ended <time> ago: <reason>` for a failed session, and otherwise the activity and a link to the slice that opens it, such as `design · Retention policy`, or the session's reason.
**Time** is how long a launched session has run, which counts every second while it runs, `<n> min left` for a live claim, and `expired <time> ago` for an expired one.
A session that waits offers **Answer**, which opens Attention with the question it waits on selected and its answer form shown; a running session offers **Stop**; any other session offers **Open**, which unfolds its details under its row.
A finished, failed, stopped, or blocked session that is not archived also offers **Archive** beside **Open**, and an archived one offers **Unarchive** there.
A session that ended without a result offers **Answer**, which opens its card on Attention, and **Archive**, while its question is open, and otherwise **Open** and **Archive**.
A claim offers no action.

The details of a session on an ACP agent start with the usage the agent reported for its last run: **Tokens** with the total and the cached tokens, such as `182,400 (12,000 cached)`, **Context** as the used and whole context, such as `61,200 of 200,000`, and **Cost** with its currency, such as `0.42 USD`, each `Not reported by <agent>` when the agent gave none.
The details hold the session's reason, the command that continues it in a terminal while no run runs and the host reported its session id, `claude --resume <session id>`, `codex resume --sandbox workspace-write <thread id>`, or `codex resume --sandbox read-only <thread id>` for a format migration run, so the session keeps its launch's sandbox in your terminal, or an ACP agent's declared `resumeCommand` with `{session}` replaced, with the folder to run it in and **Copy**, which copies the command, and the session's own actions, such as **Resume**.
The page reads the list again every 5 seconds and after each action you apply there, and moves a claim to **Claims that expired** once its lease passes.
In a tab that cannot make changes the page says so, **Stop**, **Archive**, **Unarchive**, and **Archive all ended** stay unavailable with the tip `This tab can only read.`, and the details offer no action, while **Answer** still opens the question.
With no agent and no launched session it says `No agent works on this workspace, and nothing was launched on this computer.`.

A launched session's state is one of these:

| State | Meaning |
| --- | --- |
| Running | The host is working. |
| Waiting for you | A question or a permission request of the session waits for your answer. |
| Blocked | The host refused an action that the session needed, with a reason such as `Claude Code refused Bash: <the host's reason>`. |
| Ended without a result | The last run ended normally, but it left no question, no pause, and no ship, so Prism asks you what it must do next. |
| Finished | The last run ended by itself with a result: an open question of the initiative, a pause that the run recorded, or a ship of the initiative. |
| Failed | The host reported an error, its process ended with an exit code other than 0 or by a signal, or Prism stopped supervising it, each with its reason. |
| Stopped | You stopped the last run. |

A session whose supervisor ended without recording the run's end shows `Prism stopped supervising this session; its host process may still run.`.

When a run on any host ends normally without a result, Prism adds one question to the initiative on Attention.
The question is `The launched <host> run of <initiative> ended without a result. What should it do next?`, such as `The launched Gemini CLI run of reports ended without a result. What should it do next?`.
Its context shows the run's last message, or says `The run left no message.`.
Prism replaces the host session id in the last message with `<host session id>` and keeps at most 6000 characters of it.
When the same session ends without a result again, the new question replaces the earlier unanswered one.
A launched Claude Code run gets one reminder before its turn ends without a result.
The reminder tells the run that no person reads its reply, and that it must ask through a gate, record a pause, or continue the work.
The run gets no reminder while a background task of the run runs, or directly after an earlier reminder, so the second stop always ends the turn.
Codex and ACP agent runs get no reminder.
This question never makes the session wait for you.

On this computer, Attention lists the question under **Needs you** as one card, on every host: Claude Code, Codex, and any ACP agent by its label.
The list row shows the question as its title, and `Run ended without a result · <initiative> · <host>` under it, such as `Run ended without a result · Export reports · Gemini CLI`.
The card shows the chip `Run ended without a result` and the same place line `<initiative> · <host>` that a [permission request](#permission-requests) card shows.
The card lists **Initiative**, **Host**, **Launched**, and **Ended**, and shows the run's last message under **Last message**, or `The run left no message.`.
Write your answer under **Your answer**, then press **Answer and resume**.
**Archive session** archives the session, closes its question, and starts no run.
The review app shows no transcript of the run, only its last message.
On another computer the question shows as any other assistance question, with **Mark as done**.
When Prism cannot record the question, the session still shows as ended without a result, with the reason `Prism could not record a question for this run: <message>`.

When you answer this question on this computer, Prism resumes the session as for any question that the session asked.
A resumed Claude Code or Codex session receives your answer as its next prompt, and a resumed ACP session gets its launch prompt again, whose orchestrate step reads your answer first.
An answer from another computer starts nothing here, and the session stays ended without a result until you resume it.
When you archive the session, Prism closes its unanswered question and starts no run, and unarchiving the session does not open the question again.
When the session runs again, whether you resume it here or continue a Claude Code or Codex session in a terminal, Prism closes its unanswered question with the reason `The launched session runs again.`.
An answered question stays open for the run to act on.
An ACP session that you continue in a terminal runs no Prism hook, so its question stays until you answer it or archive the session.

### Archive a session

Archive a session that ended so that it stops asking for you: an archived failed session leaves **Needs you**, the agents menu, and the mark on the top bar's **Agents** button.
**Archive** on a finished, failed, stopped, blocked, or ended without a result session's row archives it, and the row leaves its group and every count at once while the toast says `Archived. The Archived filter keeps it.`.
When the session ran again before you pressed it, the row stays and the toast says why, such as `Only a finished, failed, stopped, or blocked session can be archived.`.
**Archive all ended** beside **Show** archives every finished, failed, stopped, blocked, and ended without a result session at once, without asking, and the toast counts them, such as `Archived 3 sessions. The Archived filter keeps them.`.
It shows while the Show choice includes **Needs you** or **Launched from Prism** and one of the sessions it shows can be archived.

**Show** **Archived** lists the archived sessions, each with its state, **Open**, which unfolds its terminal command, **Copy**, and **Resume** as for any launched session, and **Unarchive**, which brings it back to its group with the toast `Unarchived.`.
An archived session that runs or waits for you again leaves the archive by itself, and shows in its group and counts again by the next refresh.
An archived session is removed 14 days after its last run ended, as any other launched session is, and until then keeps its record and its terminal command.
Archiving is kept on this computer only, beside the session's record, so it changes nothing in the project, its records, or its history, and a teammate's page is not affected.

### Stop, resume, or continue a session

**Stop** interrupts the host's turn as the host's own Stop button does, after which the host ends its turn and exits by itself.
An ACP agent receives `session/cancel` while its prompt runs, and Prism closes its input once the prompt answers, or at once before the prompt.
When the host still runs 10 seconds after you stopped it, Prism ends the host process; `PRISM_LAUNCH_STOP_GRACE_MS` sets another wait in milliseconds.
A stop ends only the host process, so a process that the host or its agent started and detached may keep running, as after the host's own Stop button.
**Stop** stays available while a run runs, also after the initiative shipped.

**Resume** starts the same host session again headless, with the dialog unless the launch window is open.
An ACP agent reopens its session with `session/resume`, or with `session/load` when it cannot resume, and Prism sets the recorded mode, model, and effort again and sends the prompt again; an agent that can do neither fails with `<label> cannot resume a session.`.
It is unavailable while the session runs, after the initiative shipped, while another launched session of the initiative runs, while the host's executable is not on `PATH`, and when the host never reported its session id.
To continue a session in a terminal instead, run its command in its folder once no run runs.

When you answer, on this computer, a question that a launched session asked, Prism resumes that session without asking, unless it still runs.
A session that still runs receives the answer itself, and when that run then ends by itself with the question still open, Prism resumes it once; a run you stopped is never resumed for an answer.
An answer that a teammate gives on another computer reaches the records but starts nothing here: the session then says `An answer given on another machine waits; resume this session here to continue.`, and **Resume** continues it.

Each launch, resume, and stop goes into the initiative's history, except a stop after the initiative shipped, which only the session's own record keeps.
Only the review page launches, stops, or resumes a session: no agent tool and no Prism command does.

## Roadmap, initiatives, and slices

The roadmap shows initiatives as a board, a list, or a dependency graph, chosen under **View** in the toolbar above them.
Beside it, **Group by** groups the board and the list by **Band** or by **Status**, and "Show shipped and superseded" adds the archived initiatives.
The review app keeps the chosen view, the grouping, the archive toggle, and the collapsed lanes, so every later roadmap opens the way you left it; a lane link always shows the board grouped by band.
The board stacks one full-width lane per band in priority order, or per status in the order work moves through them, with an empty group on one line.
A card shows its priority rank within its band, or its band when grouped by status, its state, and one bar segment per slice in the slice's status color with the count of done slices.
At its end, a **needs** icon and an **unblocks** icon count the initiatives it depends on and those that depend on it; hovering or focusing one marks those initiatives on the board, dims the others, and names them in its tooltip, and pressing it keeps them marked.
The list shows the same groups with each initiative's dependencies as links under its title.
Click a lane's arrow to collapse it.
Next to the counts at the top, a link names how many open roadmap questions there are and opens Attention showing only them, where they are answered; the Roadmap page itself lists none.
A superseded initiative's page says below its title when it was superseded and by which initiative, linked, and the decision's reason.

Every roadmap entry is a work item, and an entry that is still being shaped, because it cites no Approved requirement file or a person has not yet confirmed it ready, shows the state **Emerging**.
Its card carries a chip that counts the readiness conditions it has yet to meet, and the chip's tooltip names each of them.
A killed, merged, or split item leaves every lane and every status group, so only History lists it.
An item's page shows its shaping above the facts fold: **Readiness** with each unmet condition, or that a person confirmed it ready, **Cited requirements and decisions** with each file's status and the other items that cite it, **Questions** with each round's questions, whether readiness needs them, and your answers, and its **Inputs**, **Findings** with their sources, and **Research gaps**.
A killed item's page says below its title when it was killed and your reason, and a merged or split item's page names, linked, the item it merged into or the items it split into.

An initiative page names its lane and its rank there above its title, such as `Initiative · Now · #1`, and under the title its state and intent.
Its run totals, **Launch**, and **Settings** sit at the end of its head.
A bar shows one segment per leaf slice in its status's color, done first and not started last, with a count such as `0 of 4 done · 2 in progress · 1 blocked`.
Below it a fold, open until you close it, shows the rationale, the initiatives it needs and unblocks by title, its requirements with one chip per file that lists their numbers, and its records.
An initiative page shows its slices as a board, a list, or a graph, and keeps the view you choose as a preference.
The board has one column per slice status, and the card of an active slice also shows its activity, workers, and review lanes.
A slice whose design waits for your answer at its design gate shows as in design review until the agent accepts the design, even though its record still says not started.
The list shows the slice tree, and the graph orders leaf slices by execution order.
A slice that records a [component](workflow.md#components) carries a small label with its `<repository>/<component>` identity in the slice tree, on its board card, and on its slice page, and a slice without one, such as a split scope or a slice accepted before components existed, has no label.
Beside the view choice, a line lists the unstarted leaves that can be designed next, leaving out those in design review, and those that can start once their prerequisites finish.
A slice page shows the slice's design views, its design from `slice.md`, the verification run, the review ledger, its [verified files](#a-slices-files-after-verification), and every file in the slice folder.
It is the page to read at a design gate.
Under its title a tag line names the slice's phase with its gate or status, such as `Design · design gate open`, beside its requirements, and ends with who holds the slice, the activity, and the time left, with the exact times on hover or focus.
The tabs are Design, Views, Verification, Review, and Files.
The Views tab counts the views, the Review tab the open findings, and the Files tab the slice folder's files.
The Verification tab shows the latest verification run, and each frozen test, each failing test, and the run's log open in the side panel.
A frozen test shows the content the design froze: the work tree's file, the copy Prism keeps for a slice that has not started, or, with a note, the changed file when no frozen copy is left.
A failing test opens its frozen test at the line that names it when exactly one frozen test names it, and otherwise stays plain text, so it never opens a test that only shares its name.
Open the log opens the run's output at its end: the whole log, or its last 2 MB when it is larger, on the machine that ran the command, and elsewhere the last 4,000 characters that the run record keeps, with a note naming the machine and where the full log is.
The Review tab holds the slice's review ledger, which the review record's own page shows too.
Its summary line names the current wave and whether it is open or accepted, counts the unresolved findings, those that block shipping until verified, the deferred ones, and open conflicts, and shows each reviewer with the result of their lane.
The wave's run totals end the line, and choosing them shows the full table.
Below, filters show the findings of one reviewer, of the severities you keep pressed, or raised in one wave.
The findings are grouped by status in the order work moves, `OPEN`, `IN PROGRESS`, `REOPENED`, `FIXED`, `VERIFIED`, and `DEFERRED`, each most severe first with its severity's bars, and a line names the statuses that have no findings.
Choosing a finding shows it beside the list, or under it in a narrow window, with where it was raised, its contract clause, its evidence, what closes it, the implementer's evidence, and its history; the ledger opens on the most severe unresolved finding.
A deferred finding is one you accepted with a follow-up at the review loop decision, and its row and details name its decision gate, its follow-up, and the wave that deferred it.
Folds below hold the waves, with their reviewers, what each compared, its findings, its run totals, and a button that filters the list to the findings it raised, then the assessments that a review from an earlier version recorded, any conflicts, the operation history, and the record's details.
On Attention, the review loop decision shows its summary with the findings of each wave as a table.
**Details and settings** at the end of the page bar shows the slice's outcome, slug, parent, children, dependencies, and active work, and the initiative's settings.

The Views tab shows each view that the `## Views` section of the slice's `slice.md` declares, in the declared order, as one card named by the question the view answers.
The line above the question names the view's kind and file, such as `Sequence view · flow.puml`.
The line under it reads `This view explains §1 and §2 of the contract in <contract>; where the view and the contract differ, the contract decides.`
Each `§n` opens the Design tab at that clause and highlights it, or opens the contract's page at that clause when this page does not list it, and the contract opens the design that holds the contract.
A diagram or wireframe view is drawn, with the zoom, source, and Maximize controls of a diagram card, and an API view shows its JSON source, which scrolls after about sixteen lines and has a Copy button.
Open shows the view on its own page.
A scope whose design planned slices shows its own views first, then each planned slice that declares views under the slice's title, with Open slice beside it, and one line names the planned slices that declare no views.
A diagram sits on a sheet that follows the light or dark theme.

The design is `slice.md` itself, with Prism's checks placed in it.
Each contract clause shows how many frozen tests check it, and opening that count shows one plain-language example per test, each linked to its test file.
A clause that no test checks is flagged, and the count of such clauses sits at the top.
A slice of a split scope has no Contract of its own, so its page lists the scope's clauses that its Changes serve, with the same test counts.
A small model writes the examples from the contract and the tests alone, so read the linked test when an example decides your answer.
Prism checks that each example cites a real clause and a test name that occurs in its file, and marks the examples as stale when the contract or a test file changed after they were written.

Each line of the design's Changes section becomes a card.
A colored badge after the file name says whether the file is added, changed, or removed.
For a changed or removed file, the card names each function or type involved with the lines it spans in the project's code index.
Hover one to see those lines, or click it to open the file with them marked.
Line numbers come from the latest published index, so they can drift if the file changed after that build, and they are missing until the first build finishes.
In a repository with [components](workflow.md#components), they come from each component's latest index, so a file of a component that has no index yet has no line numbers.
Below the file, the card gives the reason for the change, then the contract clauses it serves and the tests cited for those clauses.
A change that names no clause supports the slice as a whole.
After a passing verification run, each card marks its file "as planned" when the run recorded the file as changed or removed since the slice started, or "planned but untouched" when it did not, and a removed file says so.
The run records whole files, so the card says that a file changed, not which functions changed.
A run that recorded too many files to list them all, or that ran before the current design was accepted, gives no comparison.
Files the result changed that the Changes section does not name are listed under "Changed without a plan", except the frozen tests.
An unplanned or untouched file is not an error, but it is the first place to look.

An evidence link, such as a search receipt or the snapshot of a review wave from an earlier version, opens the evidence drawer at the right of the page, which leaves the page usable and stays open while you open records from it; Esc or **Close** closes it.

Each review wave card, slice page, and initiative page shows run totals from the recorded runs: runs, wall time, elapsed and summed active time, token categories, and tool calls.
On an initiative page the head sums them up, such as `3 h 55 min active · ≈ 19.9M tokens`, and opens the whole table.
Every measure carries a visible coverage mark, such as `exact`, `approximate`, `partial`, or `unavailable`.
An unavailable measure shows `—`, never `0`, and a scope without recorded runs says "No run recorded yet."
A split parent's slice page shows its own totals and its totals with descendants.
Active time excludes idle gaps over the stated threshold, and new runs appear without reloading the page.

JSON records such as a review ledger have a Structured and a Raw view.
An initiative's record and its coordination state are Prism's own working state, so the app neither lists nor shows them, and a tab still open on one says so.

### Shipped history

A shipped initiative records finished work, so its page and each of its slice pages show the label `Shipped history: <initiative> shipped on <date>; this page records finished work.` above their content.
Each slice document of a shipped initiative, its `slice.md`, shows the same label above the document.
When that document changed after the initiative shipped, ignoring the history mark that Prism writes into it, the label adds `This document changed after the initiative shipped.`
A link preview of such a document carries the same label.
An open question of a shipped initiative moves out of Needs you on Attention into a Shipped history group, marked `Cannot be answered` with the reason `The initiative shipped on <date>, so its state is history.`, and it does not count among the questions that wait on you or in the Attention badge.
For an initiative that shipped before Prism recorded its slice documents, the first page that reaches it records their content then and marks each one as history, so commit those marked files apart from other changes.
Take current intent from Approved requirements, Accepted ADRs, the glossary, and feature files, and treat a shipped initiative's pages only as a record of what was built.

## Documents and diagrams

Prism stores diagrams as PlantUML `.puml` source files, and the browser renders them without creating image files.
A graph or diagram larger than its card pans when you drag it with a mouse or pen, and with a finger on a touch screen, while a click on a link or a graph's item still opens it; its text is not selected by the drag, and Show source and Copy give the diagram's text.
Markdown links open the linked file or heading in the review.
A link to a missing file or a target outside the project is marked as missing, and an external link opens in a new browser tab.
A store artifact's links resolve by its place in the store; see [Every scope in one view](#every-scope-in-one-view).
A document with three or more headings gets a contents list that marks the current section.
In a wide window the contents stay beside the text while it scrolls, and a list longer than the window scrolls on its own and keeps the current section in view.
In a window 1100 pixels wide or narrower the contents sit above the text and fold open from their header.
Consecutive lines of text render as one paragraph, as in CommonMark, so a document written one sentence per line reads as ordinary paragraphs.
Each heading with text under it has a fold toggle beside it, and a link or contents entry that leads into a folded section opens it.
Code in source files, Markdown code blocks, previews, and diagram source is highlighted by language.

Hover over or focus any internal link to preview its target.
An open preview stays while the pointer crosses other links on its way to the preview, and switches to another link only when the pointer rests on it.
An initiative preview shows its state, band, intent, and progress, and a slice preview shows its status and outcome.
A link to a document section previews that whole section, up to the next heading of its level, and a link to a document without a section previews the whole document.
A link to a source file previews its first 400 lines, and a link to lines of one previews those lines.
A preview is as wide as a readable column and never wider than the window, sits beside its link without covering it, and scrolls when its content is taller than the room there, fading at its end while more lies below.
The preview follows its link when the page scrolls, and closes once the link leaves the window.
A link to a PlantUML file previews the diagram drawn small enough to fit.
A declared design view opened on its own page, or in the side panel, takes its question as its title with its kind above it, and the same line with its clause links under the title.
A preview has an **Open as tab** icon button in its top end corner, which opens its target as a kept tab, as Ctrl-click or Cmd-click on the link does.
A file's preview also has a **Show in side panel** icon button beside it, and Alt+click on a link does the same: the whole file opens in a panel beside the current page, at the linked heading or lines.
The panel draws a PlantUML file, and the diagrams a document links, as its page does, fitted to the panel's width, with the same zoom and source controls.
The side panel holds one file at a time, so opening another replaces it, and a link inside the panel opens its target in the panel.
Open as tab opens the file in a tab that stays open, Esc or the close button closes the panel, and dragging its left edge sets its width.
Graph, diagram, and document cards can be maximized with their Maximize button, and Esc restores them.
A maximized document keeps its Restore button in view while it scrolls, in its contents header when it has contents.

### Review a file in the record store

In a project whose `.prism/workflow.md` names a record store, a requirement, ADR, plan file, glossary, or roadmap view opens with a Review card above its content.
The card names the file's scope, `workspace`, the repository, or `<repository>/<component>`, and says whether a person accepted the file and whether it changed since.
A file is accepted when a person approves it, when the design of the slices whose folder holds it is accepted, when its initiative ships, or when it moves in from the checkout with a status that a person already moved on, such as `Approved`.
A line above the file's text names the version the page compares it with, the version you last decided on: the accepted version, otherwise the version last answered at an approval or at a question on the file, otherwise none.
It says when and by whom that version was decided, such as `Compared with the accepted version · accepted 2 Dec, 22:22 by Ada Reviewer` or `Compared with the version answered at a gate · Changes requested Today 08:40 by Ada Reviewer`, and quotes the note of a request for changes.
A file with no such version says `No earlier version to compare with` and shows no changes, a file that matches that version says `No changes since` followed by the same words, and a file whose version the record store no longer holds says so and shows no changes.
Otherwise the line holds one button, **Show changes**, which names how many blocks changed, and **Hide changes** while they show.
It marks the changes on the rendered text: an added block has a green bar and fill, a removed block comes back where it stood with a red bar and struck text, and a changed block has an amber bar with the words it gained marked green and the words it lost struck in red.
An item of a list is a block of its own, so an added or removed bullet is marked inside its list.
The marks sit on the same document as the notes, so notes stay at their blocks and you can write a note while the changes show, except on a removed block, which takes no note.
While the changes show, **Source lines** shows the lines that changed instead, with the line numbers of both versions, and **Rendered** goes back to the rendered text.
A file that waits for your approval opens with its changes shown, and any other file opens with them hidden.
The changes stay shown or hidden, in the way you chose, while the page is open, notes arrive, and the file changes.

While an approval waits on the file, a **Waiting for your approval** panel above the Review card shows its question and context, how many notes on the file are still open, and the answer controls that Attention shows: **Approve** or **Request changes**, an optional note, and **Send answer**.
The answer is recorded exactly as an answer on Attention is, and open notes never take it away.

While a format migration run waits for your answers, the page of each file it writes shows the file as the migration proposes it, also a file that does not exist yet, instead of the stored text.
A **Proposed** chip in the page head and a banner that says `Proposed by a format migration, not applied yet` mark it, and the banner says how many of the file's points wait for your answer.
The line above the text says `Compared with <source path> as the migration read it` with when the migration proposed the file, and its changes against that source stay hidden until you press **Show changes**.
Each point about a missing value, an entry the source and the file both hold, or a definition they disagree on shows under its block as a question by Prism, with Prism's recommendation and an answer that already holds it.
Change the answer if you disagree and press **Send answer**, which records that one point with your name and the time.
An answered point shows the answer with who gave it and when, and **Change answer** lets you change it until the file's last point is answered.
When Prism refuses an answer, the question shows why.
A point that Prism settled without asking shows at its block as an addressed note by Prism, collapsed, whose text is Prism's reason.
Prism's questions take no reply, so to say more about a block, write a note of your own on it.
A note you write on a proposed file is a note of that file, so it stays on the file once the migration applies, at the block that best matches the one you wrote it on, and is marked as written on text that changed since when your answers changed that block.
You and agents can reply to it, edit it, and mark it addressed or reopen it while the run asks, also when the file does not exist yet.
If the run ends before it creates the file, because it fails or because you change its source while it asks, your notes show again when the run that follows it proposes the file and stay on the file that run creates, and a different file that someone else later creates at that path does not show them.
**Accept Prism's recommendations** on the banner records Prism's recommendation as your answer to each point of the file that has none yet, in one step.
Once the file's last point is answered, Prism applies it with the files linked to it, and the page shows the stored file again.

A **Made from** row in the page head names the files a format migration made the file from, while it is proposed and after it applied, each as a link to that file's page.
The file itself is named `this file before the migration` when the migration rewrote it in place, and a source that the migration removed is named as removed, without a link.
The page of a source whose text moves into other files names them in a **Text moves to** row.
While the migration asks whether to remove that source, a **Prism asks about this file** panel below the page head asks `Remove the source document?` with Prism's recommendation and **Send answer**.
After the source's text, **Text with no place in the new files** lists each statement of the source that the new files leave out, as written.
Each one shows Prism's question `Where does this text belong?` with its recommended home and an answer that already holds it, or the home Prism settled with its reason, or your answer with who gave it and when.

To find a line's number, open **Lines of the current version** on the Review card, which lists every line of the file as it is now with its number, also when the file matches its accepted version and for lines that the changes leave out.
The list is closed when the page opens, and it stays open or closed as you left it while notes arrive and the file changes, with the line you scrolled to still in view.

#### Notes on the document

People and agents leave notes on the file's blocks, or on words within one block, and the page shows them on the document itself without moving any of its text.
A block is one of the file's top-level parts as the page renders them: each heading, paragraph, list item, table, fenced code block, and block quote, and a file that is not Markdown, such as a diagram, is one block.
The words of each open note are highlighted, a note on a whole block highlights that block, and a block with notes shows a marker past the end of its text that counts them.
A note whose words are no longer in its block highlights the whole block in the warning color, and an addressed note highlights nothing.
Comments that people left on the file before notes existed show as open notes on the block that held their line.

Select a highlight to open its notes, or a marker to open every open note of its block, in popovers beside the text, or below the words when the window leaves too little room beside the document.
A popover is titled with the section the block sits in, shows each note's author, time, text, and replies, and closes with **Close**, Escape, or a press outside it.
A long thread scrolls inside its popover, with the reply box kept at its foot.
Hover over an agent's name to see its harness, model, work item, who started it, its host, and a link to its session on the Agents page.
The header counts the file's open notes, and its Previous open note and Next open note buttons step through them in document order, opening each note in turn; beside them it counts the addressed notes.

To write a note on words, select them within one block, and a **New note** popover opens; type the note, then select **Add note**.
Nothing is stored until you select **Add note**, and Escape, a press outside the popover, or clearing the selection closes it.
A selection that spans more than one block takes no note, and the popover says so.
To write a note on a whole block, hover over it, or move focus into it, and select **Note on this block** in the margin beside it, or after a heading's text.
A note holds at most 4000 characters.
Type `@` in a note or reply to mention a work item or an agent session: choose the kind, keep typing to narrow the list, move with Up and Down, and press Enter to choose; the mention shows in the note as a chip, and the note lists under **Sent to** whether each mention reached its target.
The agent sessions you can mention are the sessions the Agents page lists, also those that wrote no note, each with its work, who runs it where, and whether it runs; a tab that can only read lists none.
Your reply to a note that an agent wrote is sent to that agent's session, and a note or reply that mentions a session is sent to that session; a note that replies to no agent and mentions nothing is sent nowhere.
A session that waits on a question in Prism, or that runs, reads what you sent with its next Prism call, or with your next prompt there in Claude Code.
When the session is not running, the page continues it once you confirm outside the browser, unlike an answer to a question, which continues its work in the same press: it wakes an idle cloud session, or resumes the session on this computer under its own id, and it never starts a new session for a note.
A mention of a work item reaches each running session that works on that item, once each, and wakes or starts nothing; with no such session it is kept for the agents that start on it.
**Sent to** shows each mention with how far it got: delivered, with how and when, waiting for the session, with why, or not reached, with the reason, and the note stays open either way.
A reply or mention that a teammate wrote on another machine, which a record store sync brings, starts nothing on this computer.

In a note's popover, write in **Reply** and select **Reply** to answer it, select **Mark addressed** when it is dealt with, or **Reopen** an addressed note.
The author of a note can **Edit** it, and an edited note or reply shows **Edited**, which shows its earlier texts when you select it.
An addressed note shows as one collapsed line until you select **Open the whole thread**.
An agent's question about a block shows as a note titled **Question on** its section, with what the choice changes, the agent's recommendation, and the question's answer controls; **Send answer** records your answer, which marks the question addressed, and the question also waits on Attention with the text of its block until you answer it in either place.
Answering it continues the asking session's work in the same press, where its **Goes to** choice names, as any question's answer does, except that a question that names no initiative lists no new orchestration session.
A note whose block changed since it was written says **Text changed since** and shows the text it was written on, with its words struck through when the block no longer holds them.
Notes whose block is gone from the file show after the document, under **Notes whose text is gone**, each marked **Text gone** with the text it was written on.
A diagram or a structured view, such as an API view, takes notes on the whole view only, and they show after it; selecting text inside it opens no note.

On a window 720 pixels wide or narrower, such as a phone, each block's notes follow it in the document instead of opening in popovers, with their words still highlighted and quoted.
A thread with more than three replies shows its three newest, and a button shows the earlier ones.
Tap a block to show its **Note on this block** button.

Notes that a record store sync brings from other machines appear the next time the page checks the file, and notes from this machine's tabs appear at once.
The page checks again when [the records change](#how-the-page-stays-current), and otherwise 5 seconds after its last check ended, never while one still runs.
A note you are still typing stays in its box while the page redraws, also when the file moves to another scope, and **Add note** then sends it to the file in its new scope.
Prism refuses a note with `words_not_found` when the block no longer shows the selected words, and stores nothing on any refusal.
A file takes at most 1000 notes and a note at most 1000 changes, past which Prism refuses with `note_limit`.
The note goes to the record store as files of its own, with your Git name and this machine's host name, so it reaches every checkout that sees the file and every machine that syncs the store, and the file itself does not change.
On a workspace's page you can write notes on the files of every scope, also another repository's, and the note names its author by the Git name of the store's clone on this machine.
Agents read the notes and every block with the file through `get_artifact`, in pages of at most 20 notes with the total and where the next page starts.
A file's comments and notes belong to it: when an agent moves the file to another scope they move with it, and when an agent removes the file they are removed with it, so a new file at the same path starts without them.
A comment made on one machine while another machine moves the file follows the file once the two machines' stores have synced.
A comment made on one machine while another machine removes the file leaves the store when they sync, whichever machine synced first, also when that machine then writes or moves another file to the same path, which keeps the path.
The comment is saved in the sync folder of the machine whose sync met the two changes and is named with its line and text to the agent in that machine's next Prism result, so nothing you wrote is lost and it never shows on the later file.
The notes that name saved files hold at most 32 KiB in one result; when a sync saves more, the note counts the files it leaves out and names the store's `.prism-sync` folder, which holds every saved copy.
The card and Recent changes on Attention take only comments, notes, and approvals in the form Prism writes them, so a damaged file that a sync brings shows nowhere, and Recent changes lists an entry dated more than five minutes ahead of this machine's clock only once that time comes.

## Find artifacts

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
See [Watch an index build in the review browser](repository-intelligence.md#watch-an-index-build-in-the-review-browser) for what each state means.

## Workspaces

All Prism sessions of one user share one review app on one local port, and the app shows workspaces.
A workspace is one record store with every checkout and repository on this machine that shares it, and a project that keeps its records itself is a workspace of one.
Every spelling of one store, such as its HTTPS and SSH URLs, names one workspace.
Each workspace has its own page at `w/<id>/` below the app's address, whichever checkout opened it.
The switcher in the top bar lists workspaces only, named by the workspace name kept in the store, else after the store's last path segment, or, for a project without a store, after its folder; see [Name the workspace](shared-records.md#name-the-workspace).
Under each workspace's name it lists its repositories and how many of their checkouts this machine has, and its tooltip names the store and each checkout's folder, as information rather than places to open.
Each entry marks a workspace that an agent session is using now and counts its open questions, and the switcher keeps the entries in name order, so they never move while you look.
The switcher's counts of open questions follow a question that an agent recorded or answered within about 15 seconds, and one answered in the browser within about 5 seconds.
The switcher's button shows the workspace's name first, as `workspace · repository/branch`, naming the checkout whose source files and index the page shows: the checkout that presented a review last.
An older link to a checkout's page, which has `p/<id>/` in its address, opens the same page of the checkout's workspace, and an artifact it names by the checkout's path opens by its place in the store.
Open tabs name each store artifact by its place in the store, so a tab opened from one checkout stays the same artifact from every other checkout of the workspace.
The app's own address opens the workspace an agent session used most recently, else the workspace used most recently.
With no workspace yet, it shows a page that offers to add one, and opens the first workspace as soon as you add it or a Prism session or `prism review` in a project adds it.
When an agent presents a review for another project while a tab that can make changes is open, that tab shows a notice with a link instead of a second tab opening.

### Every scope in one view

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

### The Code place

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

### Code content

Prism keeps a copy of the code of every repository that a workspace's store registers, on this machine, also when this machine has no checkout of it, and nobody turns it on or off.
It starts cloning a repository as soon as the workspace is listed, or at the workspace's next fetch after the store registers the repository, and each repository clones on its own, so one whose remote answers slowly holds no other.
Prism runs at most four clones and fetches of code at once, and the others wait their turn, so a store that registers many repositories never starts many Git processes at once.
Prism clones the first network remote that the store's registration of the repository lists, with this machine's credential helpers and SSH keys and without asking for a password on a terminal, into `code/` of its state directory, one clone per remote.
A network remote is a URL `<scheme>://[<user>[:<password>]@]<host>[:<port>]/<path>` whose scheme is `https`, `http`, `ssh`, or `git` in lower case, such as `https://github.com/acme/lib.git` or `ssh://git@github.com/acme/lib.git`, or the scp form `[<user>@]<host>:<path>` such as `git@github.com:acme/lib.git`.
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

### A slice's files after verification

The **Files** tab of a slice page lists, under **Verified files**, every file that the slice's latest passing verification run recorded: each file whose content differs from the slice's start content, and its frozen tests.
Each run records only a fingerprint of each file, its Git blob hash, and never its content.
Once Prism has cloned the repository, the page reads each file at the verified commit when a branch of the repository holds that commit.
After a squash merge or force push removes the verified commit, the page reads the files at the commit of the default branch that Prism recorded when the initiative shipped.
Each file is marked **same as verified** when its content at that commit is the content the run tested, and **changed after verification** when it differs, as for a file the run tested with an uncommitted change.
**On branches** names the branches that hold that commit, up to five besides the default branch.
When the default branch does not hold it, as for a feature branch not merged yet or a ship commit that a force push took off the default branch, the card says **not on the default branch yet**, unless the commit recorded at ship is on the default branch, as after a squash merge that kept the feature branch.
When neither commit is in the repository's code clone, or Prism is still cloning the repository or could never clone it, each file is **not available** and the card says why; a slice without a passing run has no verified files yet.

Work on a slice that exists only on the machine that holds it, unpushed or uncommitted, shows only as its presence under **Work in progress**, such as `in progress in feature-x on vm, not pushed`, named from the slice's latest verification run and its live claim, and never as its content.
The review app shows no content of a commit that no branch of a code clone holds.

### Connect to or create a workspace

Choose **Add workspace…** in the switcher, or **Add a workspace** on the page without one, and answer **What do you want to do?**: **Connect to an existing workspace** when your team already uses Prism or you set it up on another computer, or **Create a new workspace** for a project that does not use Prism yet.
Only a tab that can make changes adds or removes a workspace; see [Which tabs can make changes](#which-tabs-can-make-changes).

To connect, give the **Workspace address**, which **Workspace settings** › **Project** shows with **Copy** on a computer that has the workspace: an HTTPS or SSH URL, a `host:path` address such as `git@github.com:acme/store.git`, or the absolute path of a folder.
Prism clones only the store, into `stores/` of its state directory, with the machine's Git configuration and credential helpers, and never asks for a password on a terminal.
A store that this machine already keeps, because a checkout here names it, is added without cloning.
An address that carries credentials is refused before Git runs: a user name, password, or token in an HTTP or HTTPS URL, any user name in a `git://` URL, a password in SSH user information, or a query or fragment, which can carry a token.
An SSH login name such as the `git` of `git@github.com:acme/store.git` is no credential and is accepted, because SSH signs in with the machine's keys.
Credentials come from the machine's Git configuration, such as a credential helper or SSH keys.
When the clone fails, the dialog shows Git's reason without any user name, password, or token, and Prism keeps no folder and no workspace.
Prism also refuses, and leaves as it is, a folder at the clone's place in `stores/` that is no clone of that store.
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
When the push fails, the dialog shows Git's reason and Prism keeps no clone.

Once Prism answers, the dialog goes on into the workspace's settings window.
After **Create** it opens on **Repositories**, where you add the workspace's code next, with **<name> created** in its footer; after connecting it opens on **Project**, so you can check that everything came across, with **Added <name>.**, or **<name> already holds this store, so the address joined it.** when the address joined a workspace this machine already keeps.
**Open <name>** opens the workspace's page, and closing the window leaves the page you are on as it was; the switcher lists the workspace either way.

### Keep a workspace in sync

While a page of a workspace whose store is a Git remote is open, the app fetches the store's upstream when the first page opens and then every 60 seconds, merges it into the store's clone on this machine, and pushes the clone's own record changes.
When no page of the workspace is open, the app fetches nothing, and reading the page starts no fetch of its own.
After a fetch fails, the next one waits twice as long as the wait before it, up to 15 minutes, until a fetch succeeds, so a store that cannot be reached costs at most one Git process every 15 minutes.
A checkout whose `.prism/workflow.md` turns Store sync off is never synced by the app.
The sync item in the status bar shows when the workspace last synced, such as **Synced 2 min ago**.
When the store cannot be reached, it shows **Store unreachable** with the time of the last fetch that succeeded, and its tooltip and details name the store and Git's reason, without any user name, password, or token.
The page keeps showing the copy it last synced meanwhile, and its details list when the next fetch is due.

### Remove a workspace

Choose **Remove** for the open workspace in the switcher.
Removing never changes the store itself.
Prism deletes the store's clone on this machine only when no checkout here names the store and the clone holds no commit, changed file, or saved conflict copy that is not pushed; otherwise it keeps the clone and says which checkout names the store or that the clone holds changes that are not pushed.
A folder store is your own folder, which Prism never deletes.
A removed workspace that still has registered checkouts stays in the switcher, no longer marked as added.

The app starts with the MCP server or the first hook of the first Prism session, outlives that session, and exits after 30 minutes with no session and no open viewer.
A session never replaces a running app because its Prism release differs, so sessions of two installed releases share the app that runs, and the app answers each of their calls with its own release.
A session whose plugin release differs from the app's is told so once, as the last note of its first tool result and as the last line of the context that the session-start hook adds, with both releases and how to align them.
When the plugin is older and comes from the plugin folder of a harness that Settings > Harnesses lists, it says to align the plugin of that harness to the app's release in Settings > Harnesses and start a new session, which works even after Settings pinned the harness to an earlier release.
For a plugin folder anywhere else, it says to update the plugin of that harness to the app's release with that harness's own plugin commands and start a new session.
When the plugin is newer, or either release is not of the form `<major>.<minor>.<patch>`, it gives the `prism restart-server` command of that plugin's folder, or, for an app that the desktop app started, says to update the desktop app.
A tool call from such a session for a tool that the app's release does not have fails with the code `tool_unavailable`, runs nothing, and says the same.
A session replaces an app only when the app speaks an older protocol, the number `protocol` in its discovery file, and the desktop app did not start it; the new app takes the same port, and open review pages reload into the new version.
The review app is also your personal Prism server, and its discovery file `review-app.json` names who started it as `startedBy`: `desktop` when it was started with `PRISM_STARTED_BY=desktop`, as the desktop app starts it, and `plugin` otherwise.
It runs the tool calls and hooks of each Prism session that connects to it in a process of that session's own, with that session's project folder and settings, so two sessions never share a claim, a gate wait, or a note.
The review app keeps only these variables of the session that started it: your machine's variables, such as `PATH`, `HOME`, the locale, the temporary folders, the display, the SSH agent, the proxy, and trusted certificates, the `PRISM_*` settings, the plugin's data folder, and Git's settings for its own store syncs, such as `GIT_CONFIG_*`, `GIT_SSH_COMMAND`, and `GIT_ASKPASS`.
So no credential of yours reaches it under any name, such as an agent's API key, `DATABASE_URL`, or `MYSQL_PWD`, and neither do `NODE_OPTIONS`, host session variables, or agent settings such as `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `CLAUDE_CODE_USE_BEDROCK`, and `CLAUDE_CODE_USE_VERTEX`.
The one exception is a proxy URL, such as `HTTPS_PROXY`, which is your machine's network setting and passes as it is, also when it holds a user and password.
A session that the review app launches gets the review app's variables without Git's settings.
So a session that the review app launches signs in through the agent's own stored sign-in, such as `claude login` or `codex login`, or an `env` or `apiKeyHelper` entry in Claude Code's `settings.json`, never through a variable of your shell.
A format migration run that a connected session's check starts is launched by the review app, never by that session's own process, with that session's own `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `CLAUDE_CODE_USE_BEDROCK`, and `CLAUDE_CODE_USE_VERTEX`, and without one of them the agent's default, such as `~/.claude` or `~/.codex`.
A connected session sends its own `CLAUDE_CONFIG_DIR`, so the review app reads that session's Claude Code settings, such as its `autoCompactWindow`, from the session's own folder.
Each connected session's process gets only your machine's variables, such as `PATH`, `HOME`, the locale, the proxy, and the SSH agent, and the Prism and agent variables that its own session sends, never another session's, and never a credential.
A test command that a verification runs gets the whole environment of the session that asked for the run, credentials included, as it would in that session's own shell, so a variable such as `JAVA_HOME`, `VIRTUAL_ENV`, or `PLAYWRIGHT_BROWSERS_PATH` reaches the tests.
The session sends that environment to its own process alone, which keeps it in memory for that session's commands; no other session, no record, and no log ever holds it.
Its own environment holds none of the review app's Git settings, such as `GIT_CONFIG_*`, `GIT_SSH_COMMAND`, or `GIT_ASKPASS`, because they can carry a credential or an SSH key.
The record store clones are the review app's, so Git commands on a store clone in a session's process use the review app's Git settings, and its push and fetch work as the review app's own do.
No other command of the session gets them: a project's own Git, a verification's test command, a hook's command, and a launched session read Git's settings only from your Git configuration files.
A connected session counts as a session for the 30 minutes, keeps its project marked as in use while it is open, and ends when it has not renewed its connection for 3 minutes.

The plugin's MCP server connects its session to the app and starts the app when none runs, so the first tool call of a session can wait up to 5 seconds for it, and up to 30 seconds while a start of the app is still under way, as on a busy Windows machine at a session's start.
It lists the tools of the plugin's own release, and it passes each answer and refusal of the app to the agent as the app wrote it.
When the connection breaks during a call, or the app ends the session while a call runs, the call fails with the code `server_connection_lost` and says that Prism cannot tell whether the call finished, so read the records before you repeat it; the next call connects again and starts the app when none runs.
When that next call cannot connect again within 5 seconds, it fails with the same code and a message that gives the reason and says that the call was not applied.
Each of the plugin's hook commands also sends its input to the app, which runs that hook of its own release with the session's project folder and settings, and the command writes and exits as the app's hook did.
A hook command starts the app when none runs and waits for it at most 3 seconds, so that the hook still answers within its host's time limit, and otherwise runs that hook apart, as described below, deciding again at each run.
A session-start hook waits up to 10 seconds while a start of the app is still under way, and the plugin gives its session-start hooks a time limit of 15 seconds to fit that wait.
On Windows, the session's MCP server and hooks that find no app share one start of it, and wait for that start rather than starting another for as long as the process that started it or the app it started still runs, for at most 30 seconds.
A hook that the app does not have ends without output, with the app's message on its error output, and lets the session go on.
A session runs apart from the app when the app's state folder is not private to you or cannot be read, when the app neither answers nor starts within 5 seconds, or within 30 seconds while a start of it is under way, or when the app that runs speaks an older protocol and the desktop app started it.
A session apart runs Prism in a process of its own, which the plugin's MCP server starts, with its own review server and its own store clones in the folder that `PRISM_APART_DIR` names, or else in `prism-apart-<user id>` in the system's temporary folder, `prism-apart` there on Windows, and never in the app's clones, so its records reach the app only through the record store's sync.
Its first tool result says that it runs apart and why, and no later result repeats it.
A hook run apart uses the same apart folder, and only the session-start hook that records the session's facts says so, as its own line in the context it adds at the start, and with the `chmod 700` command when the app folder is yours but readable by others.
When the apart folder is not private to you either, every tool call of the session fails with the code `state_folder_untrusted` and a message that names both folders.
An app folder that an earlier Prism release created readable by others, but that is yours and that nobody else can write, makes sessions run apart until you make it private, for example with `chmod 700` and the folder's path, and the first tool result of such a session gives that command with the folder's path.
An app folder that is a link, belongs to another user, or that others can write may hold entries that are not yours, so do not make it private in place: move it aside, and Prism creates a new private folder there the next time it starts the app, as the first tool result of such a session says.

A session apart moves to a newer Prism release that its harness installs while it runs, between two tool calls, so an update reaches its tool calls without a new session.
The plugin's MCP server looks for one when a tool call arrives while no call of the session runs, and a call that arrives while another runs goes to the release that answers now.
A call that the host cancelled still counts as running until the release that runs it answers it or exits, and since Prism answers no cancelled call, a session that cancelled a call moves no more until its Prism process ends.
It finds the harness from the plugin's own folder: a plugin in `<harness folder>/plugins/cache/<marketplace>/<plugin>/<release>` belongs to that harness, and a plugin anywhere else, such as a checkout or a `--plugin-dir` folder, never moves.
In Claude Code the newer release is the one that `plugins/installed_plugins.json` in the harness folder names for the session's project, or else for the user, and in Codex it is any other release folder beside the plugin's own.
It must be of the form `<major>.<minor>.<patch>`, newer than the release that answers, and named by its own `.claude-plugin/plugin.json`; any other install counts for nothing, and the session hears nothing of it.
Before it runs that release, Prism checks its folder as `prism restart-server` checks the plugin it starts, but more widely: the folder and every folder and file in it must be yours, reached through no link, and writable by no other user, which allows a group that only you belong to, and it must hold `dist/server/review-app.mjs` and `dist/server/mcp.mjs`.
Every folder from the harness's `plugins/cache` folder down to the release must be yours and writable by no other user too, and Prism checks again right before it starts the release.
To move, Prism holds the call, lets the old release's process end, for at most 10 seconds, starts the newer release's process, which gets the session's own handshake, and sends it the call, so two processes never serve one session at once.
The call's result then ends with a note that names both releases and says that the skills and hooks the session loaded at its start stay of the old release, with the folder where the newer skill text is, such as `<newer folder>/skills/<skill>/SKILL.md`.
After a move, the newer release lists its own tools when the agent's host asks for them again, which the host is told to do.
Once the host has done so, a call for a tool that the newer release lacks fails with the code `tool_unavailable` and says to start a new session to use its tools.
Before that, such a call reaches the newer release, which answers it with its own `Unknown tool` error and no code.
A newer release whose folder fails the check is not run, and the next result says so once, with the reason, such as that other users can write to the folder.
A newer release that exits before it answers, or does not answer within 30 seconds, is not tried again in that session: the old release answers again, and the next result says why the move failed.
When the old release cannot start again either, for example because Codex removed its folder when it installed the newer one, each tool call of the session fails with the code `release_unavailable` and says to start a new session.
When the session's Prism process exits during a call, the call fails with the code `server_connection_lost`, and the next call starts the same release again.
A hook of a session apart runs the release that the host started it from, which after a move is still the old one, and on Codex that hook fails once Codex removed the old folder, while the session's tool calls go on.
A session that the personal server answers never moves this way.

Your personal Prism server moves itself to a newer Prism release that its harness installs, between two tool calls, when a Prism plugin started it, while one that the desktop app started never moves.
It looks for one when a tool call or a hook of any session arrives while it runs no hook, no call other than `wait_for_user_gate` calls, and no alignment or update of a harness from Settings.
It finds the harness and checks the newer release's folder as a session apart does, except that in Claude Code only the release that `plugins/installed_plugins.json` names for the user counts, because the server serves no one project.
When it finds one whose folder passes the check, it refuses that call or hook before anything of it runs, so the plugin's MCP server or hook command sends it once more to the next server, and it stops as described below, naming the newer release's folder as the plugin whose server a session starts in the gap.
A refused hook goes to the next server only within its own time budget of 3 seconds, or 10 seconds for a session-start hook, and otherwise ends without output and says on stderr that the server is stopping, as a hook the server lacks does.
This matters in Codex, which removes the folder of the release it replaces: a server of that release can then run no hook of its own, so the first hook of the upgraded session moves it.
By default each `wait_for_user_gate` call in progress then ends at once with a result, not an error, whose status is `server_moved`, with the gate ids it waited on and the releases the server moved `from` and `to`.
Its text says that the move ended the wait, that the gates and any answers to them are kept, and to call `wait_for_user_gate` again with the same gate ids, which the newer server answers as it would have.
With `"server": { "move": "when-idle" }` in `personal-settings.json` in the app's state folder, a gate wait in progress holds the move until it ends instead.
`end-waits` is the default, and a missing key, any other value, and a file that cannot be read count as `end-waits`, while the server reads the setting each time it looks for a newer release.
No tool or Settings control changes it, so edit the file by hand.
Every session's process ends before the old server releases its lock, so two servers never write a store clone at once.
The old server records the move in `release-move.json` in its state folder, readable only by you, then starts the newer release's server and waits up to 30 seconds for it to answer.
The move counts as made only once a server of the newer release answers, and a server that it started and that still runs without an answer after 30 seconds is stopped.
Each session of another plugin release that connects to the newer server within a minute of its start gets a note as the last of its first tool result, after the note of the releases, that names the release the server moved from and the one it moved to, says that the skills the session loaded at its start stay of its plugin's release, and gives the folder where the newer skill text is, such as `<newer folder>/skills/<skill>/SKILL.md`.
When the newer server exits before it answers, or does not answer within 30 seconds, the old server records why and starts its own release again, which never moves to that release in its process, and each session that connects to it within a minute of its start hears why, once, in its first tool result.
A failed move holds only a server older than the newer release that starts within 90 seconds of the move, so a later start, such as after the server stopped for being idle, tries that release again, and a server of that release or a newer one says nothing of the failed move.
A newer release whose folder fails the check is not run, and each session hears so once, with the reason, such as that other users can write to the folder, in its next tool result, until a later look no longer finds that release.
With `when-idle`, a gate wait that nobody answers keeps the server on its release, and `prism restart-server` from the newer plugin still moves it.

When the app stops through `prism restart-server`, a shutdown request, `SIGINT` or `SIGTERM`, or the loss of its lock, its connected sessions go on, and the agent never has to restart them.
A stopping app takes no new session, tool call, or hook, and keeps its connections until the calls and hooks in progress have ended.
A `wait_for_user_gate` call in progress ends at once with the code `server_restarted` and says that the restart ended it before it applied anything, so repeat it, while a stop that moves the server to a newer release ends it with the `server_moved` result instead.
Every other call, `verify_slice` included, gets up to your drain time to end with its own result, and a call still running after that fails with the code `server_connection_lost`, because Prism cannot tell whether it finished.
A hook in progress also gets up to your drain time, and one still running after it ends as if its connection broke.
Your drain time is 2 minutes unless `drainSeconds` under `server` in `personal-settings.json` in the app's state folder names a whole number of seconds from 5 to 3600, as in `"server": { "drainSeconds": 300 }`, and any other value counts as 2 minutes.
No tool or Settings control changes it, so edit the file by hand, and the app reads it each time it starts to stop.
A call that the stopping app refused, that reached an ended session, or whose connection was refused before it was sent never ran, so the plugin's MCP server sends it once more to the next app, which it waits up to your drain time and 15 seconds more for while an app is stopping, and starts when none runs.
A session that sits idle through a restart connects to the next app by itself within about 5 seconds, so its project stays listed, but it starts no app until its next call.
An app that crashes or is killed ends no call this way, and each call it was running fails with the code `server_connection_lost`.

Run `node "<plugin folder>/dist/server/cli.mjs" restart-server` to restart your personal Prism server at the release of the Prism plugin in that folder, for example after you updated a plugin that the server does not move to by itself, such as a checkout or a `--plugin-dir` folder, or while a gate wait holds its move, since a session's newer plugin alone never replaces a running app of the same protocol.
Claude Code keeps each installed release in `~/.claude/plugins/cache/prism/prism/<release>`, or under the folder that `CLAUDE_CONFIG_DIR` names, and in a Prism checkout the plugin folder is the checkout itself, where `node dist/server/cli.mjs restart-server` runs the same command.
A personal Prism server of release 0.41.0 or earlier names the command as `<plugin folder>/bin/prism`, which a plugin of a later release no longer has, so run `dist/server/cli.mjs` of that plugin folder in its place.
It stops the running app as described above, waits up to your drain time and 15 seconds more for it to exit, starts the app of its own release, and prints `Restarted your personal Prism server at release <new>; it ran release <old>.`.
When no app runs, it starts one and prints `Started your personal Prism server at release <release>.`.
It changes nothing else, and an app that the desktop app started it leaves running, says to update the desktop app instead, and exits with code 1, as it does with `prism restart-server:` and the reason for any other failure.
For 10 seconds after the stop, any session of the old release that must start an app starts the app of the plugin that ran `prism restart-server`, so a session that calls in the gap cannot start the old release again.
That plugin's folder and every folder and file of its `dist` tree, such as `dist/server/review-app.mjs`, must be yours, reached through no link, and writable by no other user, which allows a group that only you belong to, as a umask of `002` gives on systems with a private group per user.
Otherwise the stopping app refuses the restart, keeps running, and `prism restart-server` prints which path broke the rule and how.

A new session opens the review browser on its project when no review tab of any project that can make changes is open.
Codex does not name the project when a session starts, so a Codex session opens the review browser at its first Prism tool call.
Starting several sessions at once opens at most one window.
Cloud, CI, print-mode, and display-less sessions open nothing.
Set your [personal setting](workflow.md#personal-settings) `reviewBrowserOnStart` to `off` to turn this off for every project, or set `PRISM_REVIEW_BROWSER_ON_START=off` to turn it off for every process that has the variable, whatever your settings say.
A `reviewBrowser` of `internal` also turns it off, because only the agent can open the internal browser, and a tab there can only read.
It keeps its state in `~/Library/Application Support/Prism` on macOS, `%LOCALAPPDATA%\Prism` on Windows, and `$XDG_STATE_HOME/prism` or `~/.local/state/prism` elsewhere.
`PRISM_REVIEW_APP=off`, a setting for developing Prism, makes every session and every hook command run Prism in its own process with its own review server and the state folder it is given, start no app, and say nothing about it.
A plugin session waits for the app at most 5 seconds from its start or from its first tool call, whichever is later, and then runs apart from it for the rest of the session, as described above, even when the app answers later.
It never starts a second app beside one that runs but is slow to answer, for example on a busy machine.
When `prism review` serves a review itself, its page shows a banner with the reason, its links say that they belong to that review, and it adds a line with the time, project, and reason to `fallbacks.log` in that state directory and to its error output.

`prism review` opens the project's workspace in the shared review app and returns.
`prism review --workspaces` opens the app's own address, from any folder, with a tab that can make changes when no such tab is open.
It opens the system browser only when no review tab that can make changes is open, and such a tab shows the project or a notice with a link to it instead.
When the shared app cannot start or `PRISM_REVIEW_APP=off` is set, `prism review` serves the review itself until you stop it with `Ctrl-C`.

## The Prism plugin of each harness

Your personal Prism server knows two harnesses, the coding tools that the Prism plugin installs into: Claude Code, run as `claude`, and Codex, run as `codex`, each found on the server's `PATH` as a launch finds its host.
It sets up only each harness's default folder in your home, `~/.claude` and `~/.codex`, because the server keeps no `CLAUDE_CONFIG_DIR` or `CODEX_HOME` of the session that started it; a session that runs Claude Code or Codex with another folder keeps its own plugin until you update that folder yourself.
The **Harnesses** section of Settings shows these harnesses and offers their changes, as [Harnesses in Settings](#harnesses-in-settings) describes.

`GET api/harnesses`, from a tab with a write session, lists each harness with its folder, the release and on or off state of its Prism plugin, and the change the server offers, as the exact commands it would run.
It runs only `claude plugin list --json`, `codex plugin list --json --marketplace prism`, and `codex plugin marketplace list --json`, and changes nothing.
A harness whose program is not found is `unavailable`, one whose list fails, prints no such JSON, or takes longer than 15 seconds is `unreadable`, with the reason, and otherwise it is `not-installed`, `aligned` when its plugin has the server's release, or `other-release`.
A server whose release is not of the form `<major>.<minor>.<patch>`, such as a development build, offers no change, because no published plugin has that release.

`POST api/harnesses/align` with `{ "harnesses": ["claude-code", "codex"], "release": "<server release>" }` installs or aligns the plugin of the server's own release in the named harnesses, also moving a newer plugin down to the server's release.
It refuses a release other than the server's with `release_changed`, an unknown harness with `unknown_harness`, a harness that needs no change with `harness_unchanged`, and a second change while one runs, or a change while a lookup or a [background install](#install-newer-releases-in-the-background) runs on this computer, with `harness_change_running`.
Then it asks you in a dialog outside the browser, as an agent install does, that names the release, each harness with its folder, and every command it will run, with **Cancel** as its default and **Set up** to go ahead.
A cancelled or unanswered dialog, or a computer that cannot show one, changes nothing.
After you confirm, Prism writes a catalog of the release in its own state folder, in `harness-catalog/claude-code` and `harness-catalog/codex`, pinned to the tag `prism--v<release>`, and points each harness's `prism` marketplace at it:

| Harness | Commands, in order |
|---|---|
| Claude Code | `claude plugin marketplace add <catalog> --json`, `claude plugin marketplace update prism --json`, then `claude plugin update prism@prism --scope user --json`, or `claude plugin install prism@prism --scope user --json` when the plugin is not installed |
| Codex | `codex plugin marketplace remove prism` only when a `prism` marketplace of another source is added, then `codex plugin marketplace add <catalog> --json` and `codex plugin add prism@prism --json` |

Each command runs without a shell, with no input, for at most 5 minutes, and only after the one before it succeeded, in the server's environment without host session variables or any variable whose name says it holds a credential.
Prism never removes Claude Code's `prism` marketplace, because that removal uninstalls the plugin and deletes its data folder, and it writes nothing in a harness's own folder, uninstalls nothing, and trusts no Codex hook.
The answer gives each harness's outcome, `aligned` once the harness reports the server's release, or `failed` with the command that failed and the harness's own last error line, and a failed harness does not stop the next one.
Start a new session of the harness to use the plugin, and in Codex trust Prism's hooks again through `/hooks` first.
Afterwards each changed harness takes its Prism plugin from Prism's catalog, so `/plugin marketplace update prism` in Claude Code brings it to the release that Prism last set up, and only another change here, or adding the GitHub marketplace again, moves it to another release.
In Codex, `codex plugin marketplace upgrade prism` then fails with `marketplace prism is not configured as a Git marketplace`, so align Codex here instead.

The server keeps `harness-setup.json` in its state folder, private to you, with the release it last started at, the release it was updated from when it first started at a newer one, the release whose offer you dismissed, and each harness it aligned with its folder, release, and time.
`GET api/harnesses` answers `updatedFrom` from it, and `offer` true while some harness has a plugin of another release and you have not dismissed the offer for the server's release.
`POST api/harnesses/dismiss` with `{ "release": "<server release>" }` dismisses that offer until the server starts at a newer release, and changes no harness.

### Harnesses in Settings

**Harnesses**, under **This computer** in [Settings](#layout), lists every harness the server reports, read again each time you open the section, each with its name, its folder, and a mark: **Release** and its plugin's release in green when its plugin has the server's release and in amber when it has another, **Not installed**, **Not found** when its program is not on the server's `PATH`, or **Cannot read** in amber.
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

### Look up the newest release

Prism looks up the newest stable release of its plugin when a session's turn starts and when the review app reads it, at most once an hour, unless your [personal setting](workflow.md#personal-settings) `releaseUpdates` is `off`.
It asks one address, `https://api.github.com/repos/RumyantsevMichael/Prism/releases/latest`, without a credential, and waits at most 10 seconds for the answer.
It counts only a published release that is neither a draft nor a prerelease and whose tag is `v<major>.<minor>.<patch>`, and a counted release later than the one Prism runs is the newer release.
At a turn's start, Prism's prompt hook only checks whether a lookup is due, or whether an automatic install still waits, as [Install newer releases in the background](#install-newer-releases-in-the-background) describes, and then starts `node <plugin folder>/dist/server/cli.mjs release-update` in the background, so the turn never waits for the release host or an install and the hook itself never contacts the host or runs a harness's program.
The `prism release-update` command looks up when one is due, and does nothing while another lookup or install runs on this computer, while the last lookup is less than an hour old and no install waits, or while `releaseUpdates` is `off`.

Each lookup rewrites `release-check.json` in Prism's state folder, private to you, with the time it ran, the release it counted or `null`, and why it failed or `null`, such as `Prism could not look up the newest release: the release host answered with status 500.`, and a failed lookup counts as a lookup for the hour.
A record that is missing, unreadable, or dated later than now makes the next turn or read look up again.

`GET api/release-updates`, from a tab with a write session, looks up first when a lookup is due, waiting at most 10 seconds, and answers the server's `release`, your `setting` and its `settingSource`, the last lookup's `checkedAt` and `failure`, and the `newer` release, which is `null` while `releaseUpdates` is `off`.
It also answers `update`, whether this server offers to update your harnesses to the newer release, as [Update every harness](#update-every-harness) describes.

### Install newer releases in the background

While `releaseUpdates` is `automatic`, the `release-update` command that a turn starts installs the newer release into the harness whose plugin cache holds the plugin of that session, without asking you.
It takes the same steps as aligning that harness in Settings > Harnesses: it writes the harness's catalog, pinned to the release's tag `prism--v<release>`, in the `harness-catalog` folder of Prism's state folder, and then runs the harness's change commands, so a harness that an earlier alignment pinned to another release moves too.
It changes no other harness, and a session of another harness installs into its own harness at its own turn.
It installs right after each lookup, and between lookups only into a harness that has no install of that release recorded, so a failed install is tried again only after the next lookup, at most once an hour.
It installs nothing while the session's plugin is a preview, or while the harness has a preview or a later release installed.
The installed release reaches your personal Prism server and a session apart as their move to a newer release that the harness installs, and a new session loads its skills and hooks.

Each install records its outcome for the harness under `installs` in `release-check.json`, as the release, `installed` or `failed`, the failed command's reason or `null`, and the time.
A harness that it leaves as it is, because it has a preview or a later release or its program is no longer found, is recorded as `unchanged` for the release, so no turn starts the install again before the next lookup and no failure of an earlier try is told.

The prompt hook tells each session once, from the last lookup's record, about a newer release it does not install:

- Under `tell-me`: `Prism release <N> is available, and this session runs release <I>. Update every harness from Settings in Prism's review app, or set your personal setting releaseUpdates to automatic.`
- Under `automatic`, for a plugin outside the plugin cache of a harness Prism knows, such as a checkout or a `--plugin-dir` folder, or a harness whose program Prism cannot find: `Prism release <N> is available, and this session runs release <I>, but Prism cannot install it into this harness, because <reason>. Install release <N> of the Prism plugin with this harness's own plugin commands, then start a new session.`
- Under `automatic`, after a failed install: `Prism could not install release <N> into <harness>: <reason>.`

A preview plugin hears none of these.

While the desktop app runs your personal Prism server, which runs the release bundled with the app, automatic updates install nothing into any harness and the prompt hook tells no session any of these sentences, under every setting.
The lookup still runs when one is due, so Settings > Harnesses of that server names the newer release with the steps that update the desktop app, as [Update every harness](#update-every-harness) describes.
Prism counts the desktop app as running your server while `review-app.json` in Prism's state folder names a server that the desktop app started and that is still running, its lock renewed within the last 30 seconds and its process alive, and once it no longer does, the next turn installs as before.
Prism keeps which sentences each session heard in `release-told.json` in its state folder, private to you, for 30 days.

### Update every harness

An update goes to the newer release, and otherwise, on a server that a Prism plugin started, to the server's own release while the last update to it left failed a harness that `retry` lists, so that harness can be retried after the server moved.
Your personal Prism server offers it when a Prism plugin started it, it runs a release of the form `<major>.<minor>.<patch>`, it does not run in a cloud session, and there is such a release.
`GET api/release-updates` answers `update` as `{ "offered", "reason", "release", "retry", "steps" }`: `release` is the update's release or `null`, and while offered `reason` is `null` and `retry` lists, in the order Settings shows the harnesses, each harness that the update to that release left failed with its `id`, `name`, and recorded `failure`.
`retry` leaves out a failed harness whose installed plugin is now a preview or a release later than the update's, so with no other failed harness a server that moved to the release offers no update.
Otherwise `offered` is `false`, `retry` is empty, and `reason` is the first that applies:

- A server that runs a preview: `This Prism runs a preview, which only the channel switch changes.`, and its `newer` is always `null`.
- No release to update to: a `reason` of `null`.
- A server that the desktop app started: `The Prism desktop app started your personal Prism server, so update the desktop app to release <N> with these steps; it then offers to align your plugins.`
- A server in a cloud session: `This Prism runs in a cloud session, where Prism updates its harness on its own or not at all.`

For a server that the desktop app started and a newer release, `steps` lists the desktop app guide's steps that replace the app with a build of that release, for your computer, and it is empty otherwise:

1. `In your checkout of Prism, run git fetch --tags and git checkout v<N>.`, so the build is exactly that release.
2. `Build the desktop app there with npm ci --prefix scripts/native-build --ignore-scripts, npm ci --prefix src/native-runtime --ignore-scripts, npm ci --prefix desktop --ignore-scripts, npm run build:native, and npm run build:desktop.`
3. `Let your launched sessions end, then choose Quit Prism in the menu bar item.` on macOS, and `in the tray item.` elsewhere.
4. On macOS `Open dist/desktop/Prism-<N>-darwin-<arch>.dmg and drag Prism to Applications over the old app.`, on Windows `Run dist\desktop\Prism-<N>-win32-x64.exe.`, and elsewhere `Install the new build with sudo apt-get install --reinstall ./dist/desktop/Prism-<N>-linux-<arch>.deb.`, where `<arch>` is `arm64` on an ARM processor and `x64` otherwise.
5. `Open Prism from Applications.` on macOS, `Open Prism from the Start menu.` on Windows, and `Open Prism from your applications menu, or run prism-desktop.` elsewhere.

`POST api/release-updates/update` with `{ "release": "<the update's release>" }`, from a tab with a write session, updates every harness that has the Prism plugin installed, and with `"harnesses": ["<id>"]` only the harnesses it names, which is how a failed harness is retried.
When the update's release is the server's own, it updates by default the harnesses that `retry` lists, and only those.
It refuses an update that is not offered with `update_not_offered` and the reason, a release other than the update's with `release_changed`, an unknown harness with `unknown_harness`, a harness that `retry` does not list while the update's release is the server's own with `harness_not_failed` and `Prism retries only the harnesses that the update to release <R> left failed.`, and a change while another harness change, lookup, or background install runs with `harness_change_running`, each before anything changes.
Then it asks you once in a dialog outside the browser, with **Cancel** as its default and **Update** to go ahead, that starts `Update the Prism plugin to release <N> in these harnesses?` and names each harness it changes with its folder, every command it will run, and what you still have to do afterwards, and each harness on a preview that it leaves as it is.
A cancelled or unanswered dialog, or a computer that cannot show one, answers `409` with the dialog's code and changes nothing, and when no harness needs a change Prism asks nothing.
After you confirm, Prism changes each harness in order with the same catalog and commands as an alignment in Settings > Harnesses, pinned to the release's tag `prism--v<release>`, and a harness that fails does not stop the next one or undo the others.
The answer lists one result per harness in the order Settings shows them, with the release the harness reports afterwards:

- `updated`, with `<harness> now has the Prism plugin of release <N>.` and the steps left to you: in Claude Code, `Start a new Claude Code session to load the newer skills.`, and in Codex, `Trust Prism's hooks again through /hooks in Codex.` and `Start a new Codex session to load the newer skills.`
- `failed`, with the failed command and the harness's own last error line, or, for a harness that fails before any command runs, such as one whose program can no longer run, the reason Prism cannot change it, and no steps; send the same request naming that harness to retry it, or after the server moved to the release, the request with no harnesses.
- `unchanged`, for a harness on a preview: `<harness> has the Prism preview <P>, which Prism leaves unchanged.`
- `unchanged`, for a harness that already has the release: `<harness> already has the Prism plugin of release <N>, which Prism leaves unchanged.`, and for one that has a later release, which the dialog does not name either: `<harness> has the Prism plugin of release <L>, later than release <N>, which Prism leaves unchanged.`

It also answers `listing`, the answer of `GET api/release-updates` after the update.
Before its first change, an update writes `release-update.json` in Prism's state folder, private to you, with the release the server ran, the release it updated to, the store format of the release it ran, the harnesses that updated, the harnesses whose latest change toward the release failed with each one's reason, and the time, and it records each harness's outcome as soon as that harness's change ends.
A retry or another update to the same release keeps the release the first update left and its store format, adds each harness that updated and takes it off the failed ones, and adds each that failed, while an update to another release starts a new record.
Once the harness that started your personal Prism server has the newer release, the server moves to it between two tool calls after the update ends, as it moves to any newer release that its harness installs.

## Logs

Every Prism process writes to one log file, `logs/prism.log` in the state directory above, so the review app, each session's MCP server, and their index builds leave one record.
Each line is a JSON object with the time, level, event, process name and id, and the event's own fields.
The log records each process start and stop, index builds with their phases, durations, and failures, review app requests that fail or take more than two seconds, apart from a page's event stream, which stays open while the page does, MCP tool calls that fail, and uncaught errors.
A tool call that Prism refuses with a reason you can act on, such as an invalid argument, is information named `request_refused` with that reason's code, if it has one, not a warning.
Each record store sync that commits, merges, or pushes records is information named `store_synced`, a sync that fails is a warning named `store_sync_failed` with its reason, once until the reason changes, and a sync with nothing to share leaves no line.
It also records each time a process stops answering for more than a second, with what it was doing at the time, such as the index phase of the component being built.
Each browser opener that cannot start or exits with an error is a warning named `browser_open_failed` with the opener's command and reason.
Each grant that a tab exchanges for a write session is a record named `write_grant_taken` with `ageMs`, the time since the grant was made, so a tab that never sent its grant leaves neither this record nor a refusal.
Each tab that the read-only banner's button opens is a record named `write_tab_opened` with the asking tab's read-only reason and whether a browser opener took the address.
Each grant that the review app refuses is a warning named `write_grant_refused` with its reason: `used` or `expired` with the time since the grant was made, `unknown` for a grant this review app did not issue or no longer remembers, such as after a restart, or `malformed`.
Past 5 MiB the file moves to `prism.log.1`, replacing the older one.
Set `PRISM_LOG_LEVEL` to `debug`, `info` (the default), `warn`, `error`, or `off`, and set `PRISM_LOG_DIR` to write the log to another folder.
An MCP server also writes its warnings and errors to its error output, which the agent host keeps with its own logs.
The log holds project paths, component names, and tool names, but no file contents, search queries, or tool arguments.

## Security

The server binds to `127.0.0.1`, selects an available port, and uses an unguessable session URL.
The shared app reuses the port it last bound when that port is free, so the browser keeps the site's notification permission and stored settings after a restart, while the session URL of every cold restart is new.
It serves plain HTTP, which browsers treat as a secure context on `127.0.0.1`, so no certificate trust step is needed.
It refuses requests whose host is not `127.0.0.1` or `localhost`.
It renders entirely in the browser and does not send project sources to a remote renderer.
