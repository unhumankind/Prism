---
title: Attention
description: "Answer recorded questions and approvals on Attention, choose continuation targets, and manage format migration prompts."
---

# Attention

## Answering questions and approvals

Attention lists the questions that an agent recorded for you, with the artifacts to inspect, including read-only source files.
The newest question comes first, and so does the newest answer that still waits for the agent.
Answer a question on Attention, on this or any machine that shares the records.
The agent records an answer you give in the conversation only where no review app is reachable, as [Answering in the conversation](../workflow/autonomy-and-questions.md#answering-in-the-conversation) explains, and never for the approval of a requirement or ADR, the correctness review that confirms a ship, or a work item's question, which count only when you answer them on Attention, or for an approval on the file's own page.
Each decision and action request explains itself so you can answer without having followed the run: below the question it shows what happened, what was tried, and an example, and a decision lists what each option leads to and which option the agent recommends and why.
Prism refuses to record a decision or action request without that explanation, or a decision without a consequence for each option and a recommendation, so a question always reaches you with them.
Questions recorded by an earlier Prism version show only their question.
A design or correctness review needs Approve or Request changes, and Request changes also needs a note that says what should change.
Approving the correctness review of a finished initiative lets the agent ship it, which in a project with a record store also accepts the Proposed ADRs that its slice designs link, as [Correctness review and accepting ADRs](../workflow/shipping-and-history.md#correctness-review-and-accepting-adrs) describes.
The approval of a requirement or ADR takes the same answers, and its card names the file, its scope, its recorded status, and the whole status that approving records, wrapped onto further lines when it is long.
When the agent names the initiative the approval serves, and the slice when there is one, the card's **Asked for** row links to them, and shows an id that the roadmap does not list yet, as requirements that start a new initiative do before their roadmap entry exists, as text marked not on the roadmap yet.
When the file has open notes, the card says how many are still open beside its answer controls, with a link to read them in the file; open notes do not block approving.
Approving writes that status into the file's `Status:` line, and for `Approved` the day you answer into its `Approved:` line, as [Statuses change only at gates](../shared-records/store-artifacts.md#statuses-change-only-at-gates) describes.
A decision takes one of its options, a note in your own words, or both.
To answer in your own words after choosing an option, choose that option again, or press **Clear choice** beside **Your answer**.
An action request needs only Mark as done, with an optional note.
The answer ends in a **Deliver** group: a **Goes to** line that says where your answer goes, and then, together at the group's right end, **Withdraw** where the question can be withdrawn and the button that sends your answer.
The button that sends your answer stays disabled until the answer is complete, and the card shows no hint beside it.
**Goes to** is a picker whose button shows the chosen target, such as `Claude Code · cloud` or `New session · studio`, and opens a menu headed **Your answer goes to**, with the targets in two groups, **The session that asked** and **A new orchestration session**.
Under each target the menu says what it does, such as `Cloud session · wakes it now`, or for another of your computers `Online · seen <time> ago` or `Offline since <time>`, and a target that is unavailable is greyed out and cannot be chosen.
Where the answer offers no target, the **Goes to** line is plain text: the note for a teammate's question, `<harness> on <machine>` for a session that waits or is open, and `The launched session that asked` for a session that Prism launched.
When no target is available, the picker is disabled and shows `Only recorded`.

Only a tab that Prism opened can answer; see [Which tabs can make changes](settings-and-harnesses.md#which-tabs-can-make-changes).
See [Answering in the browser and tool timeouts](../reference/upgrading.md#answering-in-the-browser-and-tool-timeouts) for the tool timeout that the Claude Code wait needs.

## Notifications and delivery to agents

While a question waits, the tab title starts with the number of waiting questions and the tab icon shows a dot, so a background tab shows it too.
Choose "Notify me about new questions" under Settings › Appearance › Notifications to also get a desktop notification when a question arrives while the page is in the background.
On a server that the Prism desktop app started, that row offers no button, because the desktop app notifies you when a question waits while no Prism window is in front.
The browser keeps that permission per review app address, and a restarted review app uses a new address, so it can ask again.
In Claude Code a waiting agent resumes on its own shortly after your answer.
When you resume a session with open questions, Prism lists the ones that session asked for the agent with your first message, and the agent waits on them again, so later browser answers still resume it on its own.
In Codex the agent ends its turn, and Prism's Stop hook keeps the turn open for up to 55 minutes and continues it with your answer.
Codex runs that hook only after you trust Prism's current hook definition through `/hooks`.
Elsewhere, or after the 55 minutes, the agent receives the answer with your next message, even a short one such as "go".
An answer to a question that an agent asked reaches only the session whose agent or sub-agents asked it, so another session working in the same project, on the same initiative or another, never receives it.
An answer to the approval of a requirement or ADR reaches, once and in the same ways, only an agent working in the checkout that asked for the approval, however long you take to answer.
Agents in other checkouts or on other machines are not told, but any agent that reads that file also reads your latest answer and its note, so requested changes are not lost when nothing waits.

## Who asked a question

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

## Withdrawing and continuing unanswered work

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

None of the three asks you outside the browser: the write session of the review page that Prism opened for you, which [Which tabs can make changes](settings-and-harnesses.md#which-tabs-can-make-changes) describes, is the only guard, while **Launch** and **Resume** of a launched session still ask.

## Choosing where an answer goes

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

## Taken answers, earlier questions, and teammate answers

The card of an answered question then says, in place of the latest wake, how the work continued: `Continued <time>: <what continued it> on <computer>`, `<computer> is continuing the work.`, the line it waits on, `Nothing continues the work: <reason>`, or `The work did not continue: <reason>` with the last line Claude Code printed or why the start was refused.
A question you answer stays at the same place in the Attention inbox with a loading spinner until a session takes the answer, unless its continuation fails, which keeps it in **Needs your answer** with **Try again**.

Once a session takes your answer, Prism closes the question, removes it from the Open Attention inbox, and moves it to **Answered & closed** in the sidebar with which session took it: a wait that returns the answer, the session's next message, which carries the answer, or a read of the answer by the session that a continuation woke, resumed, or started.
Its row under **Answered in the last 7 days** reads `<your answer> · taken by <harness> on <computer>` with the time it was taken, and its card adds a **Taken by** group after **Asked by** with that session, when it took the answer, its checkout, and how the answer reached it, such as `Its wait returned the answer.`
An agent that tries to close such a question again changes nothing, and a session that later waits on it gets your answer at once.
An answer older than 7 days that no session is known to have taken moves to **Not taken** inside **Answered & closed**, with a warning on its card, unless its continuation failed, which keeps it in **Needs your answer**, and you can **Withdraw** a question of an initiative there while no session waits on it and its asking session is not open.
Withdrawing it closes the question and keeps your answer, starts no session, and a session that later waits on it learns that you withdrew it.
Closed questions older than 7 days live in the collapsed **Earlier closed** disclosure inside **Answered & closed**, and unanswered questions left behind on shipped initiatives live in the collapsed **Shipped** disclosure there.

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
**Continue** is unavailable before an answer, while a session waits on the question or the asking session is open, since that session reads your answer itself, for a session that Prism launched, which resumes from its launched session, with `The person whose session asked continues the work.` for a teammate's question, with `A session already took this answer.` once a session took the answer, once the work continued, while another computer continues it, and when no target is available, each with why.

A teammate's answer starts nothing by itself on any computer.
When a teammate answers your question, the answer waits under **Needs your answer** until you continue it with one press of **Continue**; a teammate's answer to a teammate's question stays in place until a session takes it.
Which computer continued an answer, how, and how far it got is a shared record beside the question that names the answer's history entry and holds no session id, launch, choice, or note, and each continuation that starts, sends, or fails is in the initiative's history as `gate.continue`.
An answered requirement or ADR approval whose asking session Prism recorded, or whose answer continued its work, stays in place until taken or for 7 days, or under **Needs your answer** while its continuation failed, until a newer approval of the same file is asked.

## Grouping Attention, team addressing, and format findings

The main Attention inbox shows only open items that need attention, while active workers and slice claims live on **Agents**.
Use the **Group by** control at the top of the list to switch between **Actionability** (default: **Needs your answer**, **Problems & blockers**, and **Ready & FYI**), **Work** (by initiative, plus **Workspace**), **Kind** (**Permissions**, **Approvals**, **Decisions & reviews**, **Action needed**, **Blockers & failures**, **Review findings**, and **Problems & formats**), **Person** (**For you**, **Anyone**, and one group per teammate), and **Newest first** (flat chronological list).
Prism remembers your grouping choice in your preferences.
Each initiative and slice page also opens the same inbox filtered to that work item in its **Inbox** tab, the first tab in the strip, with an accent count badge when questions or permissions wait on you or **Anyone**.
A parent slice's **Inbox** tab includes items from its descendant slices and adds a **Slice** grouping option, and emerging, envisioned, closed, or invalid initiative pages offer **Inbox** beside **Overview**.
An **Open** / **Answered & closed** switch inside the tab shows resolved history for that work item alongside its open items.

Each question records who started the asking session from Git config (`user.name` and `user.email`) alongside the session metadata, without modifying older gate records inside `state.json`.
An agent may also pass an optional `addressedTo` value (`anyone`, a person's name, or `Name <email>`) when asking a question or approval; when omitted, operational and slice questions default to the session starter, while requirement and ADR approvals default to **Anyone**.
On a question card you can reassign **For** to **Anyone**, yourself, or another teammate seen in the workspace.
When more than one person is present in the workspace, a **Mine** / **Everyone** switch appears beside **Group by**, and the rail badge, tab title, and desktop notifications count only questions addressed to you or **Anyone**.

In a window as narrow as a phone, Attention opens on its list, and picking an item shows its card in place of the list, with **All items** to go back.
A slice that is not done is a failed verification while its latest verification run failed, with the reason in words, such as `The tests failed, 2 tests failed`, until a later run passes or the slice is done.
Choosing a kind or an initiative in the sidebar opens Attention filtered to it, at an address such as `attention:failed` or `attention:work/<initiative>`, which shows only those items, says above them the filter and its count, such as `Failed verifications · 1 of 14 items`, and offers **Show everything**.
Each filtered item opens where it is handled: a question opens Attention with that question picked so you can answer it, and a failed verification opens its slice.
Questions are the recorded questions that wait for an answer and the notes left for you; problems are unreadable or invalid records, a missing or invalid roadmap, initiatives with a record that the roadmap does not list, the roadmap's open questions, and workflow settings warnings.

Format findings are the requirement files, ADRs, glossaries, and feature files that break their Prism format, one item per kind of file, as `check_artifacts` reports them, in the checkout and in every record store scope the checkout sees.
The page `attention:formats`, which an agent can also open with `present_review`, shows each kind with its count, its files that keep an earlier Prism format under **Earlier Prism format** apart from the others under **No Prism format**, each file's path and the scope that holds it, and each broken rule with its message and line.
A file whose format migration failed offers **Run again**, which runs that migration again after you confirm it, and one whose migration asks you offers **Answer**, which opens the file's own page.
Every file that breaks its format counts, and nothing hides one; a changed file shows its new findings the next time the page loads, and a file that comes to keep its format leaves the count.

## Answered & closed and Activity log

Under **Resolved & activity** in the sidebar, **Answered & closed** (`attention:answered`) opens a split-pane view containing **Answered in the last 7 days** (taken answers and questions closed or withdrawn in the last 7 days, newest first, with no spinner), **Not taken** (answers older than 7 days that no session took), and collapsed disclosures for **Earlier closed** and **Shipped**.
The card of an answered or closed question shows, under the answer, **How it ended**: who ended it, on what evidence, and, as a muted note, how far that is proven.
Who ended it reads `<name> answered in the review app on <machine>.`, `<name> withdrew this question in the review app on <machine> without an answer.`, `An agent on <machine> recorded the person's answer from the conversation.`, `<Value> autonomy settled this without asking.`, or `An agent on <machine> closed this without an answer.`, naming the machine that recorded it, also when that machine is another one that shares the records.
The evidence is whether the review app's history keeps the answer, the quoted words, as `Quote: “Keep it, the two scripts still need it.”`, who set the autonomy that settled it, or the agent's reason.
The note reads `Not proven: this rests on the word of the review app on <machine>.` or `Not proven: this rests on the word of the agent on <machine>.`, because Prism has no sign-in yet that proves who answered.
A question that an agent closed with your answer quoted from the conversation shows the option it recorded, beside the reason.

**Activity log** (`attention:activity`) shows the 20 newest actions applied from the review app, newest first: setting changes and answers of every initiative in the project's records, answers to the approvals of the requirements and ADRs this checkout sees, each with the file and its scope, comments left on the files this checkout sees before notes existed, each with the file, its scope, the line, and the start of the comment, notes written, replied to, edited, addressed, or reopened from the review app on the files this checkout sees, each with the file, its scope, and the start of its text, and index rebuilds of this checkout.
Each change shows the value before and after it, the author's Git name, or email when no name is set, and the checkout label and host the change came from.
A change applied in any tab joins the top of the list at once, also a setting change or answer from another checkout whose records live in the same record store, and an approval answered or a note action in another checkout of that store when this checkout sees the file, while another checkout's index rebuild never appears.
A note action is read from the note's own files, so it stays in the Activity log after the page reloads, and every checkout that sees the file lists it, on another machine once the record store has synced; it names the host the person wrote from where another change names its checkout.
An answered approval stays in the Activity log after it leaves the Open inbox.
A change that a record store sync brings from another machine appears the next time the Activity log loads.

## Format migration runs on Attention

A [format migration run](../reference/format-migrations.md) lists on Attention one item for each group of linked migrations, the files that one migration reads and writes together, and never one for the run as a whole.
A group that holds a point waiting for your answer is a question, also while Prism already applies another group of the run, and counts only its open points.
A group whose migrations failed, in a failed or partly applied run, is a failed item with its reason until a later run of its files follows it, and a group that applied or holds no open point lists no item.
A run that waits for a host is a problem with the reason.
Each item is titled `Format migration · <first file>`, with `and <n> more` when its group reads or writes more than one file.
Its card lists every file of the group, each source and each target, with how the group uses it, such as `rewritten in place` or `source, its text moves into ledger.md`, and its open points, as a row that opens that file's page.
An asking group's card offers **Open the file**, where you answer each point as [Review a file in the record store](documents-and-notes.md#review-a-file-in-the-record-store) describes.
A failed group's card shows the reason, says that nothing of the group was applied and whether the run's other files applied, and offers **Run again**, which starts a new run of the run's files that still break their format after you confirm it.
The review app has no page for a run, and nothing links to one.
A file in a record store that a run migrated says on its page `Prism migrated this file into its format`, with the date, and its **Made from** row names the files it was made from.
