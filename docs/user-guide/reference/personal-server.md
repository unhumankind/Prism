---
title: Personal server, logs, and security
description: "Shared personal server lifecycle, environment isolation, running apart, release moves, graceful drain, CLI commands, logs, and security."
---

# Personal server, logs, and security

## Shared personal server lifecycle

The review app is also your personal Prism server, and its discovery file `review-app.json` names who started it as `startedBy`: `desktop` when it was started with `PRISM_STARTED_BY=desktop`, as the desktop app starts it, and `plugin` otherwise.
The app starts with the MCP server, the first CLI tool call, or the first hook of the first Prism session, outlives that session, and exits after 30 minutes with no session and no open viewer.
A session never replaces a running app because its Prism release differs, so sessions of two installed releases share the app that runs, and the app answers each of their calls with its own release.
A session whose plugin release differs from the app's is told so once, as the last note of its first tool result and as the last line of the context that the session-start hook adds, with both releases and how to align them.
When the plugin is older, it says to update the plugin of that harness and start a new session.
When the plugin is newer, or either release is not of the form `<major>.<minor>.<patch>`, it gives the `prism restart-server` command of that plugin's folder, or, for an app that the desktop app started, says to update the desktop app.
A tool call from such a session for a tool that the app's release does not have fails with the code `tool_unavailable`, runs nothing, and says the same.
A session replaces an app only when the app speaks an older protocol, the number `protocol` in its discovery file, and the desktop app did not start it; the new app takes the same port, and open review pages reload into the new version.
It runs the tool calls and hooks of each Prism session that connects to it in a process of that session's own, with that session's project folder and settings, so two sessions never share a claim, a gate wait, or a note.

## Server home

Your personal Prism server runs from one installation on your machine, the server home, whichever harness starts it.
The server home is the folder `server-home` in Prism's [application folder](../shared-records/setup-and-sync.md#application-folder), and it holds each installed release in `releases/<release>` and the file `home.json`, readable only by you, which names the release that runs as `current` and the one before it as `previous`.
When the plugin of a published release starts the server, Prism first copies that plugin into the server home if its release is newer than every release there, then starts the server of `current` from its folder, so an older plugin starts the newer release that is already installed.
Before a release starts, Prism checks that its folder and every file in it are yours, reached through no link, writable by no other user, and unchanged since Prism installed them; a folder that fails this is installed again when the plugin that starts the server is of the same release.
The server runs on the Node.js of the harness that starts it.

When Prism cannot create, write, or trust the server home, or the release there does not start, the server runs from the plugin that starts it, and the first tool result of each session says once `Prism runs your personal Prism server from <plugin folder> instead of its server home <server home>, because <reason>.`.
The next start tries the server home again, so correct what the reason names and restart the server.
A `home.json` that is missing or damaged is no such reason, and Prism fills the server home again.
You may delete the `server-home` folder while no Prism runs, and the next start fills it again without touching a record, a setting, or a store clone.
Prism never deletes that folder itself, also not after you removed the last plugin.

A checkout, a development marketplace's copy, and a plugin of a release from before the server home are never installed there, whatever their release number, and neither is a preview.
Such a copy runs its own server when it starts one, except that a checkout or development copy starts the release in the server home when that release has a newer number.
Run `prism restart-server` from a checkout to run its own code whatever the server home holds.

## Environment variable isolation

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

## Connecting sessions and running apart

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
A preview plugin, one whose root holds `channel.json`, uses that apart folder with `-preview` appended to its last name, such as `<PRISM_APART_DIR>-preview` or `prism-apart-<user id>-preview`, as it does for its [application folder](../shared-records/setup-and-sync.md#application-folder), and it never clones a store there.
Its first tool result says that it runs apart and why, and no later result repeats it.
A hook run apart uses the same apart folder, and only the session-start hook that records the session's facts says so, as its own line in the context it adds at the start, and with the `chmod 700` command when the app folder is yours but readable by others.
When the apart folder is not private to you either, every tool call of the session fails with the code `state_folder_untrusted` and a message that names both folders.
An app folder that an earlier Prism release created readable by others, but that is yours and that nobody else can write, makes sessions run apart until you make it private, for example with `chmod 700` and the folder's path, and the first tool result of such a session gives that command with the folder's path.
An app folder that is a link, belongs to another user, or that others can write may hold entries that are not yours, so do not make it private in place: move it aside, and Prism creates a new private folder there the next time it starts the app, as the first tool result of such a session says.

## Automatic release moves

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

A personal Prism server that runs outside the [server home](#server-home), from the folder of the plugin that started it, moves itself to a newer Prism release that its harness installs, between two tool calls, when a Prism plugin started it, while one that the desktop app started never moves.
A server that runs from the server home changes its release when it starts again, such as through `prism restart-server` of the newer plugin.
It looks for one when a tool call or a hook of any session arrives while it runs no hook and no call other than `wait_for_user_gate` calls.
It finds the harness and checks the newer release's folder as a session apart does, except that in Claude Code only the release that `plugins/installed_plugins.json` names for the user counts, because the server serves no one project.
When it finds one whose folder passes the check, it refuses that call or hook before anything of it runs, so the plugin's MCP server or hook command sends it once more to the next server, and it stops as described below, naming the newer release's folder as the plugin whose server a session starts in the gap.
A refused hook goes to the next server only within its own time budget of 3 seconds, or 10 seconds for a session-start hook, and otherwise ends without output and says on stderr that the server is stopping, as a hook the server lacks does.
This matters in Codex, which removes the folder of the release it replaces: a server of that release can then run no hook of its own, so the first hook of the upgraded session moves it.
By default each `wait_for_user_gate` call in progress then ends with the code `server_restarted`, so repeat it.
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

## Graceful shutdown and drain

When the app stops through `prism restart-server`, a shutdown request, `SIGINT` or `SIGTERM`, or the loss of its lock, its connected sessions go on, and the agent never has to restart them.
A stopping app takes no new session, tool call, or hook, and keeps its connections until the calls and hooks in progress have ended.
A `wait_for_user_gate` call in progress ends at once with the code `server_restarted` and says that the restart ended it before it applied anything, so repeat it.
Every other call, `verify_slice` included, gets up to your drain time to end with its own result, and a call still running after that fails with the code `server_connection_lost`, because Prism cannot tell whether it finished.
A hook in progress also gets up to your drain time, and one still running after it ends as if its connection broke.
Your drain time is 2 minutes unless `drainSeconds` under `server` in `personal-settings.json` in the app's state folder names a whole number of seconds from 5 to 3600, as in `"server": { "drainSeconds": 300 }`, and any other value counts as 2 minutes.
No tool or Settings control changes it, so edit the file by hand, and the app reads it each time it starts to stop.
A call that the stopping app refused, that reached an ended session, or whose connection was refused before it was sent never ran, so the plugin's MCP server sends it once more to the next app, which it waits up to your drain time and 15 seconds more for while an app is stopping, and starts when none runs.
A session that sits idle through a restart connects to the next app by itself within about 5 seconds, so its project stays listed, but it starts no app until its next call.
An app that crashes or is killed ends no call this way, and each call it was running fails with the code `server_connection_lost`.

## Restart your personal server

Run `node "<plugin folder>/dist/server/cli.mjs" restart-server` to restart your personal Prism server with the Prism plugin in that folder, for example after you updated a plugin that the server does not move to by itself, or while a gate wait holds its move, since a session's newer plugin alone never replaces a running app of the same protocol.
Claude Code keeps each installed release in `~/.claude/plugins/cache/prism/prism/<release>`, or under the folder that `CLAUDE_CONFIG_DIR` names, and in a Prism checkout the plugin folder is the checkout itself, where `node dist/server/cli.mjs restart-server` runs the same command.
A personal Prism server of release 0.41.0 or earlier names the command as `<plugin folder>/bin/prism`, which a plugin of a later release no longer has, so run `dist/server/cli.mjs` of that plugin folder in its place.
It stops the running app as described above, waits up to your drain time and 15 seconds more for it to exit, starts the next app, waits up to 45 seconds for it to answer, and prints `Restarted your personal Prism server at release <new>; it ran release <old>.`.
The plugin of a published release first installs itself in the [server home](#server-home) when it is the newest, and the release that then runs is the newest one there, which can be newer than that plugin.
A checkout or another development copy starts its own server.
When no app runs, it starts one and prints `Started your personal Prism server at release <release>.`.
It changes nothing else, and an app that the desktop app started it leaves running, says to update the desktop app instead, and exits with code 1, as it does with `prism restart-server:` and the reason for any other failure.
For 10 seconds after the stop, any session of the old release that must start an app starts the app of the plugin that ran `prism restart-server`, so a session that calls in the gap cannot start the old release again.
That plugin's folder and every folder and file of its `dist` tree, such as `dist/server/review-app.mjs`, must be yours, reached through no link, and writable by no other user, which allows a group that only you belong to, as a umask of `002` gives on systems with a private group per user.
Otherwise the stopping app refuses the restart, keeps running, and `prism restart-server` prints which path broke the rule and how.

## Opening at session start and CLI commands

A new session opens the review browser on its project when no review tab of any project that can make changes is open.
Codex does not name the project when a session starts, so a Codex session opens the review browser at its first Prism tool call.
Starting several sessions at once opens at most one window.
While the [desktop app](../desktop-app.md) runs the server, a new session opens the app's window when none is open, and leaves an open window at its page.
Cloud, CI, print-mode, and display-less sessions open nothing.
Set your [personal setting](../getting-started/configuration.md#personal-settings) `reviewBrowserOnStart` to `off` to turn this off for every project, or set `PRISM_REVIEW_BROWSER_ON_START=off` to turn it off for every process that has the variable, whatever your settings say.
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

Every Prism workflow tool also runs through the `prism` CLI (`<plugin folder>/dist/server/bin/prism`, added to `PATH` by Claude Code's session-start hook), sharing the same personal server and tool handlers as MCP.
Run `prism tools [filter]` to list tools by workflow domain, `prism help <tool> [--field <path>] [--op <name>] [--schema] [--pretty]` to inspect parameters or narrow large schemas to a single field or operation variant, `prism <tool> [--flags] [--json '<object>'] [--input <file|->]` to call a tool directly, and `prism batch [--stop-on-error]` to execute a JSON array of calls in sequence.
When an earlier personal server release without `/control/cli/call` is still running, CLI calls fall back to `/control/sessions` automatically so upgrades complete without breaking in-flight sessions.

## Logs

Every Prism process writes to one log file, `logs/prism.log` in the state directory above, so the review app, each session's MCP server, and their index builds leave one record.
Each line is a JSON object with the time, level, event, process name and id, and the event's own fields.
The log records each process start and stop, index builds with their phases, durations, and failures, review app requests that fail or take more than two seconds, apart from a page's event stream, which stays open while the page does, MCP tool calls that fail, and uncaught errors.
A tool call that Prism refuses with a reason you can act on, such as an invalid argument, is information named `request_refused` with that reason's code, if it has one, not a warning.
Each record store sync that commits, merges, or pushes records is information named `store_synced`, a sync that fails is a warning named `store_sync_failed` with its reason, once until the reason changes, and a sync with nothing to share leaves no line.
Each clone or fetch of a repository's code that fails is a warning named `code_fetch_failed` with the repository, its remote without credentials, whether it was a `clone` or a `fetch`, its reason, and how long it took, once until the reason changes or one succeeds.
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
