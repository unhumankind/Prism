---
title: Launched sessions and the Agents page
description: "Launch initiatives from the review app, confirm permission requests, monitor the Agents page, and stop, archive, or resume runs."
---

# Launched sessions and the Agents page

A launched session is a headless Claude Code, Codex, Antigravity, or [ACP agent](acp-agents.md) session that runs Prism's orchestrate skill for one initiative on this computer, started from the review page.
It works on the initiative as an agent you started in a terminal would, and you watch, stop, and resume it from the page.
At the start of each launch and each resume, Prism tells the run that no person reads its messages.
The run then asks you only through a gate that the review page shows, or it decides by itself where its autonomy lets it.
Claude Code gets this note as an appended system prompt, Codex as the instructions of its thread, and Antigravity and ACP agents as the last text block of their prompt.
Prism also launches a session of its own for each [format migration run](../reference/format-migrations.md), without asking and without the dialog, which runs Prism's `migrate-artifact` skill for that run alone, gets no such note, and asks you only on the pages of the files it proposes.

See [Launched session invocations](../reference/review-app-api.md#launched-session-invocations) and [Probing host models and efforts](../reference/review-app-api.md#probing-host-models-and-efforts) for the exact CLI flags, environment variables, stderr retention, and model discovery commands.

## Launch an initiative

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

## Confirmation outside the browser

Before anything starts, Prism asks you in a dialog of the operating system, outside the browser, so a script that drives the page cannot launch on its own.
The dialog says `Start a <host> session on this computer that runs Prism's orchestrate skill for the initiative <initiative> in <checkout>? Further launches in the next 30 minutes will start without asking.`, offers **Launch** and **Cancel**, and Cancel is its default answer.
When you choose **Launch**, the session starts and the launch window opens: for the next 30 minutes, further launches and resumes on this computer start without asking, and the window's end stops no running session.
When you choose **Cancel**, or nobody answers within 2 minutes, nothing starts and nothing is recorded, and for 30 seconds after that a new launch is refused with `You declined a launch moments ago; wait a little before launching again.`.
While one dialog is open, another launch is refused with `Another launch is waiting for your confirmation.`.

| System | The dialog |
|---|---|
| Linux, FreeBSD, OpenBSD | `zenity`, or `kdialog` without it, on the display that `DISPLAY` or `WAYLAND_DISPLAY` names for the review app |
| macOS | `osascript` |
| Windows | `powershell.exe` |

A computer that cannot show the dialog refuses every launch with `This computer cannot show a confirmation outside the browser:` and what is missing, such as `no graphical display (DISPLAY or WAYLAND_DISPLAY) is set for the review app` or `neither zenity nor kdialog is installed`.

## Permission requests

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

## The Agents page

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
|---|---|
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
The details hold the session's reason, the command that continues it in a terminal while no run runs and the host reported its session id, `claude --resume <session id>`, `codex resume --sandbox workspace-write <thread id>`, or `codex resume --sandbox read-only <thread id>` for a format migration run, so the session keeps its launch's sandbox in your terminal, `agy --conversation <conversation id>` for Antigravity, or an ACP agent's declared `resumeCommand` with `{session}` replaced, with the folder to run it in and **Copy**, which copies the command, and the session's own actions, such as **Resume**.
The page reads the list again every 5 seconds and after each action you apply there, and moves a claim to **Claims that expired** once its lease passes.
In a tab that cannot make changes the page says so, **Stop**, **Archive**, **Unarchive**, and **Archive all ended** stay unavailable with the tip `This tab can only read.`, and the details offer no action, while **Answer** still opens the question.
With no agent and no launched session it says `No agent works on this workspace, and nothing was launched on this computer.`.

A launched session's state is one of these:

| State | Meaning |
|---|---|
| Running | The host is working. |
| Waiting for you | A question or a permission request of the session waits for your answer. |
| Blocked | The host refused an action that the session needed, with a reason such as `Claude Code refused Bash: <the host's reason>`. |
| Ended without a result | The last run ended normally, but it left no question, no pause, and no ship, so Prism asks you what it must do next. |
| Finished | The last run ended by itself with a result: an open question of the initiative, a pause that the run recorded, or a ship of the initiative. |
| Failed | The host reported an error, its process ended with an exit code other than 0 or by a signal, or Prism stopped supervising it, each with its reason. |
| Stopped | You stopped the last run. |

A session whose supervisor ended without recording the run's end shows `Prism stopped supervising this session; its host process may still run.`.

## Runs that end without a result

When a run on any host ends normally without a result, Prism adds one question to the initiative on Attention.
The question is `The launched <host> run of <initiative> ended without a result. What should it do next?`, such as `The launched Gemini CLI run of reports ended without a result. What should it do next?`.
Its context shows the run's last message, or says `The run left no message.`.
Prism replaces the host session id in the last message with `<host session id>` and keeps at most 6000 characters of it.
When the same session ends without a result again, the new question replaces the earlier unanswered one.
A launched Claude Code or Antigravity run gets one reminder before its turn ends without a result.
The reminder tells the run that no person reads its reply, and that it must ask through a gate, record a pause, or continue the work.
The run gets no reminder while a background task of the run runs, or directly after an earlier reminder, so the second stop always ends the turn.
Codex and ACP agent runs get no reminder.
This question never makes the session wait for you.

On this computer, Attention lists the question under **Needs you** as one card, on every host: Claude Code, Codex, Antigravity, and any ACP agent by its label.
The list row shows the question as its title, and `Run ended without a result · <initiative> · <host>` under it, such as `Run ended without a result · Export reports · Gemini CLI`.
The card shows the chip `Run ended without a result` and the same place line `<initiative> · <host>` that a [permission request](#permission-requests) card shows.
The card lists **Initiative**, **Host**, **Launched**, and **Ended**, and shows the run's last message under **Last message**, or `The run left no message.`.
Write your answer under **Your answer**, then press **Answer and resume**.
**Archive session** archives the session, closes its question, and starts no run.
The review app shows no transcript of the run, only its last message.
On another computer the question shows as any other assistance question, with **Mark as done**.
When Prism cannot record the question, the session still shows as ended without a result, with the reason `Prism could not record a question for this run: <message>`.

When you answer this question on this computer, Prism resumes the session as for any question that the session asked.
A resumed Claude Code or Codex session receives your answer as its next prompt, and a resumed Antigravity or ACP session gets its launch prompt again, whose orchestrate step reads your answer first.
An answer from another computer starts nothing here, and the session stays ended without a result until you resume it.
When you archive the session, Prism closes its unanswered question and starts no run, and unarchiving the session does not open the question again.
When the session runs again, whether you resume it here or continue a Claude Code, Codex, or Antigravity session in a terminal, Prism closes its unanswered question with the reason `The launched session runs again.`.
An answered question stays open for the run to act on.
An ACP session that you continue in a terminal runs no Prism hook, so its question stays until you answer it or archive the session.

## Archive a session

Archive a session that ended so that it stops asking for you: an archived failed session leaves **Needs you**, the agents menu, and the mark on the top bar's **Agents** button.
**Archive** on a finished, failed, stopped, blocked, or ended without a result session's row archives it, and the row leaves its group and every count at once while the toast says `Archived. The Archived filter keeps it.`.
When the session ran again before you pressed it, the row stays and the toast says why, such as `Only a finished, failed, stopped, or blocked session can be archived.`.
**Archive all ended** beside **Show** archives every finished, failed, stopped, blocked, and ended without a result session at once, without asking, and the toast counts them, such as `Archived 3 sessions. The Archived filter keeps them.`.
It shows while the Show choice includes **Needs you** or **Launched from Prism** and one of the sessions it shows can be archived.

**Show** **Archived** lists the archived sessions, each with its state, **Open**, which unfolds its terminal command, **Copy**, and **Resume** as for any launched session, and **Unarchive**, which brings it back to its group with the toast `Unarchived.`.
An archived session that runs or waits for you again leaves the archive by itself, and shows in its group and counts again by the next refresh.
An archived session is removed 14 days after its last run ended, as any other launched session is, and until then keeps its record and its terminal command.
Archiving is kept on this computer only, beside the session's record, so it changes nothing in the project, its records, or its history, and a teammate's page is not affected.

## Stop, resume, or continue a session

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
