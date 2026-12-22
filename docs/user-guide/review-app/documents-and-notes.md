---
title: Documents, diagrams, and notes
description: "Render PlantUML diagrams, inspect document changes since acceptance, and write block-level notes and mentions."
---

# Documents, diagrams, and notes

## Documents, diagrams, and previews

Prism stores diagrams as PlantUML `.puml` source files, and the browser renders them without creating image files.
A graph or diagram larger than its card pans when you drag it with a mouse or pen, and with a finger on a touch screen, while a click on a link or a graph's item still opens it; its text is not selected by the drag, and Show source and Copy give the diagram's text.
Markdown links open the linked file or heading in the review.
A link to a missing file or a target outside the project is marked as missing, and an external link opens in a new browser tab.
A store artifact's links resolve by its place in the store; see [Every scope in one view](workspaces-and-code.md#every-scope-in-one-view).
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

## Side panel and maximize

A file's preview also has a **Show in side panel** icon button beside it, and Alt+click on a link does the same: the whole file opens in a panel beside the current page, at the linked heading or lines.
The panel draws a PlantUML file, and the diagrams a document links, as its page does, fitted to the panel's width, with the same zoom and source controls.
The side panel holds one file at a time, so opening another replaces it, and a link inside the panel opens its target in the panel.
Open as tab opens the file in a tab that stays open, Esc or the close button closes the panel, and dragging its left edge sets its width.
Graph, diagram, and document cards can be maximized with their Maximize button, and Esc restores them.
A maximized document keeps its Restore button in view while it scrolls, in its contents header when it has contents.

## Review a file in the record store

In a project whose configuration names a record store, a requirement, ADR, plan file, glossary, or roadmap view opens with a Review card above its content.
The card names the file's scope, `workspace`, the repository, or `<repository>/<component>`, and says whether a person accepted the file and whether it changed since.
A file is accepted when a person approves it, when the design of the slices whose folder holds it is accepted, when its initiative ships, or when it moves in from the checkout with a status that a person already moved on, such as `Approved`.
A line above the file's text names the version the page compares it with, the version you last decided on: the accepted version, otherwise the version last answered at an approval or at a question on the file, otherwise none.
It says when and by whom that version was decided, such as `Compared with the accepted version · accepted 2 Dec, 22:22 by Ada Reviewer` or `Compared with the version answered at a gate · Changes requested Today 08:40 by Ada Reviewer`, and quotes the note of a request for changes.
A file with no such version says `No earlier version to compare with` and shows no changes, a file that matches that version says `No changes since` followed by the same words, and a file whose version the record store no longer holds says so and shows no changes.
Otherwise the line holds one button, **Show changes**, which names how many blocks changed, and **Hide changes** while they show.
It marks the changes on the rendered text: an added block has a green bar, a removed block comes back where it stood with a red bar and struck text, and a changed block has an amber bar with the words it gained marked green and the words it lost struck in red.
A marked block takes no fill of its own beside the notes, so a note's highlight on it shows as it does on any other block.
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

## Notes on a document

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
Prism finds that session by the id that the note's author or the mention names, so a reply never reaches another session of the same harness that ran later in the same checkout.
A session that waits on a question in Prism reads what you sent in its wait, and a session that is open reads it with its next Prism call, or with your next prompt there in Claude Code, and nothing starts.
When the session is not running, your reply or note continues it in the same press, with no confirmation outside the browser, as an answer to a question does.
It goes to the first of these targets that applies: a wake of the session when it is an idle cloud session, a resume of the session on this computer under its own id, and a new orchestration session of the note's work item on this computer or on another of your computers that can start one.
A new session target names the work item it orchestrates.
Before you send, the reply box shows one **Goes to** line for each session the reply reaches, the note's agent and each session its text mentions, as a picker when there are several targets or as plain text when there is one, preset to where it goes, and the line beside **Reply** or **Add note** says what the chosen target does, such as `Resumes the session with your reply.`.
A reply to a person's note, or a note that mentions no session, shows no **Goes to**, and the line beside the button says how to mention.
Once sent, each reply or note that went to a session shows one status line for each session under its text: `Goes with your answer to “<question>”` with **Send now** for a held reply, what continued it and when, such as `Resumed Claude Code on vm`, `Nothing continued it:` with the reason, or the reason it waits, such as a teammate's `Only recorded: …`, with **Continue** when this computer can continue it.
A reply sent to a new session waits until the first session that claims the work item that new session orchestrates reads it, and a reply sent to another of your computers waits for that computer and starts nothing here.
That computer starts nothing by itself when a sync brings the reply: it waits there, as a teammate's reply does, until you press **Continue** on it in that computer's review browser.
A press of **Continue** that wakes, resumes, or starts a session claims the reply first, so it continues it once, and a later press there or on another of your computers is refused with the computer that continued it.
When a session that Prism started or resumed for the reply ends before it reads the reply, the reply waits on you again and **Continue** is offered once more.
A store's files cannot prove which person sent a reply, so until replies are signed Prism never continues a reply from the store without your press on the computer that carries it.
A reply that no target can carry is stored, says why nothing continued it, and keeps the note open.

While the session has a question about the note's document waiting on you, an approval of that document, or a decision whose documents include it, your reply or mention to that session goes with your answer to it by default: its first target reads `Goes with your answer to “<question>”; nothing starts now.`, and the reply waits, starts nothing, and reaches the session in no wait, result, or prompt before you answer.
Your answer then carries, in the order they were written, every reply held for it to that session and every note and reply that people wrote on the documents of that question since the session asked it, and the answer's one continuation, or the wait that holds the question, is the only thing that reaches the session; each held reply reads delivered with the answer to its question once that session reads the answer.
When the session reaches Prism another way first after you answer, such as with its next prompt or another Prism call, that first result carries each held reply once, labelled with the question and your answer, and a later read of the answer shows it only as already given.
The session reads the held replies as your messages to it, and the other notes as context that their named authors wrote on the document.
A reply held for another session never travels with the answer: once the question is answered, it reaches its own session as a plain delivery in that session's next Prism result, wait, or prompt.
**Send now** on a held reply sends it at once on a target without the question, as its **Goes to** lists them, and the question keeps waiting.
When you withdraw the question in the review browser, each reply you held for it on this computer is sent once, at once, on the target it would have had without the question.
When the question closes any other way, for example because the session resolved it or a store sync closed it, nothing starts: each held reply reaches its session as a plain delivery in that session's next Prism result, wait, or prompt, and **Send now** still sends it at once.
Reading a note in the review browser never starts or continues a session.
A mention of a work item reaches each running session that works on that item, once each, and wakes or starts nothing; with no such session it is kept for the agents that start on it.
**Sent to** shows each mention with how far it got: delivered, with how and when, waiting for the session, with why, or not reached, with the reason, and the note stays open either way.
A reply or mention that a teammate wrote on another machine, which a record store sync brings, starts nothing on this computer and reads `Only recorded: the person whose session it is continues the work.`; the session reads it once its person continues it from their own computer with **Continue**, which, while the session waits on a gate or is open, sends it to that session there and starts nothing.
A session that a teammate runs, such as a cloud session that another Claude account started, is only recorded in the same way when you reply to it.
Each reply or note that goes to a session leaves a small record in the note's folder of the session it was aimed at, where it went, and which computer sent it, and holds nothing of its text.

In a note's popover, write in **Reply** and select **Reply** to answer it, select **Mark addressed** when it is dealt with, or **Reopen** an addressed note.
The author of a note can **Edit** it, and an edited note or reply shows **Edited**, which shows its earlier texts when you select it.
An addressed note shows as one collapsed line until you select **Open the whole thread**.
An agent's question about a block shows as a note titled **Question on** its section, read as a conversation: the question, the line `Recommended: <option>, because <reason>`, and its options as one row of chips, of which none is chosen until you choose one with a click or the arrow keys, and the chosen one says what it changes.
The question's context stays on its card on Attention, and the question waits there too, with the text of its block, until you answer it in either place.
A waiting question takes no **Reply** and no **Mark addressed**: its one box is **Answer**, where you can add words or answer in words alone, and **Answer** records the chosen option and your words as the question's answer and marks the question addressed; with neither it says `Pick an option or write an answer first.` and records nothing.
Above **Answer**, one **Goes to** line says where the answer goes, as a picker when there are several targets or as plain text when there is one, and the line beside **Answer** says what the chosen target does, such as `Resumes the session that asked with your answer.`; while the asking session waits for the answer, no **Goes to** shows and the answer goes to that wait.
An answered question collapses to `Answered: <option>`, or **Answered** for an answer in words alone, and opened, its thread starts with the answer: who answered and when, the chosen option, and the words.
On Attention, **Open in side panel** on a question's document opens it in the side panel with the question's block at the top, just below the panel's toolbar, and the question's note under it, expanded and focused, and the toolbar's count at that note; pressing it again brings you back to the note.
A question whose text is gone opens at its note under Notes whose text is gone, and a question whose note the document no longer holds, or an approval's file, opens at the document's top.
Answering it continues the asking session's work in the same press, where its **Goes to** choice names, as any question's answer does, except that a question that names no initiative lists no new orchestration session.
A note whose block changed since it was written says **Text changed since** and shows the text it was written on, with its words struck through when the block no longer holds them.
Notes whose block is gone from the file show after the document, under **Notes whose text is gone**, each marked **Text gone** with the text it was written on.
A diagram or a structured view, such as an API view, takes notes on the whole view only, and they show after it; selecting text inside it opens no note.

On a window 720 pixels wide or narrower, such as a phone, each block's notes follow it in the document instead of opening in popovers, with their words still highlighted and quoted.
A thread with more than three replies shows its three newest, and a button shows the earlier ones.
Tap a block to show its **Note on this block** button.
Selected words stay marked in their block while you write their note, until **Cancel** or **Add note**.
A selection that spans more than one block takes no note, and a message after the block where it starts says so until you press elsewhere in the document or select again.

A store document opened in the side panel, such as a requirement, ADR, glossary, plan file, or design view, shows and takes its notes there in the layout a phone shows, at every window width, beside the page's own notes.
The toolbar at the top of the panel counts its open notes, steps through them with Previous open note and Next open note, scrolling only the panel, and counts the addressed notes; it stays in view while the document scrolls.
In the panel you write, reply to, edit, address, and reopen notes, mention work items and sessions, and answer a question, as on the document's page, and Escape in a note's box keeps the panel open and your text.
A checkout or code file, a frozen test, or a review finding in the panel takes no notes.
When the panel and the selected tab show the same document, a note you write, reply to, edit, address, or reopen in one shows in the other at once.
A note that an agent, another window, or a store sync changes shows in the open panel at the page's next check, and the panel keeps its scroll position, your unsent text, and the notes you expanded.

A requirement, ADR, glossary, or plan file in the side panel also names, at the end of that toolbar, the version its page compares it with, in the page's words, such as `Compared with the accepted version`.
When and by whom that version was decided, and the note of a request for changes, show as the words' tooltip.
While the file differs from that version, the toolbar's end also holds the page's button, **Show 3 changes** or **Hide changes**, which marks the changes on the panel's document as the page marks them, with the notes still at their blocks.
The panel leaves out the page's **Source lines** choice and its color legend, and on a narrow panel the words and the button wrap under the notes' navigator.
A file that waits for your approval opens in the panel with its changes shown, and any other file with them hidden.
The panel keeps its own choice for each file while the page stays loaded, when you show other files in the panel and come back, apart from the choice on the file's page.
While an approval waits on the file, a **Waits for your approval** banner above the document says you answer it on the document's page, and **Open page to answer** opens that page with the approval's answer controls and closes the panel.
The banner appears and goes away, and the words and button follow, as an approval is asked or answered, without reopening the file, while questions in the panel stay answerable there.

Notes that a record store sync brings from other machines appear the next time the page checks the file, and notes from this machine's tabs appear at once.
The page checks again when [the records change](index.md#how-the-page-stays-current), and otherwise 5 seconds after its last check ended, never while one still runs.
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
