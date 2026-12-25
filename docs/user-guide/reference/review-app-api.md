---
title: Review app API and launch invocations
description: "HTTP APIs for project settings and harness alignment, exact headless host invocations, and model option probing."
---

# Review app API and launch invocations

## Project and repository settings API

The review app reads and changes the [project's settings](../getting-started/configuration.md#yaml-configuration) through its actions, so a change from the page passes the same checks as every other action.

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
|---|---|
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

## Harness plugin management API

Your personal Prism server knows three harnesses, the coding tools that the Prism plugin installs into: Claude Code, run as `claude`, Codex, run as `codex`, and Antigravity, run as `agy`, each found on the server's `PATH` as a launch finds its host.
It sets up only each harness's default folder in your home, `~/.claude`, `~/.codex`, and `~/.gemini/config`, because the server keeps no `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, or `ANTIGRAVITY_CONFIG_DIR` of the session that started it; a session that runs Claude Code, Codex, or Antigravity with another folder keeps its own plugin until you update that folder yourself.
The **Harnesses** section of Settings shows these harnesses and offers their changes, as [Harnesses in Settings](../review-app/settings-and-harnesses.md#harnesses-in-settings) describes.

`GET api/harnesses`, from a tab with a write session, lists each harness with its folder, the release and on or off state of its Prism plugin, and the change the server offers, as the exact commands it would run.
It runs only `claude plugin list --json`, `codex plugin list --json --marketplace prism`, `codex plugin marketplace list --json`, and `agy plugin list --json`, and changes nothing.
A harness whose program is not found is `unavailable`, one whose list fails, prints no such JSON, or takes longer than 15 seconds is `unreadable`, with the reason, and otherwise it is `not-installed`, `aligned` when its plugin has the server's release (and is enabled in Antigravity), or `other-release`.
A server whose release is not of the form `<major>.<minor>.<patch>`, such as a development build, offers no change, because no published plugin has that release.

`POST api/harnesses/align` with `{ "harnesses": ["claude-code", "codex", "antigravity"], "release": "<server release>" }` installs or aligns the plugin of the server's own release in the named harnesses, also moving a newer plugin down to the server's release.
It refuses a release other than the server's with `release_changed`, an unknown harness with `unknown_harness`, a harness that needs no change with `harness_unchanged`, and a second change while one runs with `harness_change_running`.
Then it asks you in a dialog outside the browser, as an agent install does, that names the release, each harness with its folder, and every command it will run, with **Cancel** as its default and **Set up** to go ahead.
A cancelled or unanswered dialog, or a computer that cannot show one, changes nothing.
After you confirm, Prism writes a catalog of the release in its own state folder, in `harness-catalog/claude-code`, `harness-catalog/codex`, and `harness-catalog/antigravity/prism` (copied offline from the server's own plugin directory when installing the server's release, or shallow-cloned at tag `prism--v<release>` when moving between releases), and points each harness at it:

| Harness | Commands, in order |
|---|---|
| Claude Code | `claude plugin marketplace add <catalog> --json`, `claude plugin marketplace update prism --json`, then `claude plugin update prism@prism --scope user --json`, or `claude plugin install prism@prism --scope user --json` when the plugin is not installed |
| Codex | `codex plugin marketplace remove prism` only when a `prism` marketplace of another source is added, then `codex plugin marketplace add <catalog> --json` and `codex plugin add prism@prism --json` |
| Antigravity | `agy plugin install <catalog>/prism`, then `agy plugin enable prism` when an existing plugin is disabled |

Each command runs without a shell, with no input, for at most 5 minutes, and only after the one before it succeeded, in the server's environment without host session variables or any variable whose name says it holds a credential.
Prism never removes Claude Code's `prism` marketplace, because that removal uninstalls the plugin and deletes its data folder, and it writes nothing in a harness's own folder, uninstalls nothing, and trusts no Codex hook.
The answer gives each harness's outcome, `aligned` once the harness reports the server's release, or `failed` with the command that failed and the harness's own last error line, and a failed harness does not stop the next one.
Start a new session of the harness to use the plugin, and in Codex trust Prism's hooks again through `/hooks` first.
Afterwards each changed harness takes its Prism plugin from Prism's catalog, so `/plugin marketplace update prism` in Claude Code brings it to the release that Prism last set up, and only another change here, or adding the GitHub marketplace again, moves it to another release.
In Codex, `codex plugin marketplace upgrade prism` then fails with `marketplace prism is not configured as a Git marketplace`, so align Codex here instead.

The server keeps `harness-setup.json` in its state folder, private to you, with the release it last started at, the release it was updated from when it first started at a newer one, the release whose offer you dismissed, and each harness it aligned with its folder, release, and time.
`GET api/harnesses` answers `updatedFrom` from it, and `offer` true while some harness has a plugin of another release and you have not dismissed the offer for the server's release.
`POST api/harnesses/dismiss` with `{ "release": "<server release>" }` dismisses that offer until the server starts at a newer release, and changes no harness.

## Launched session invocations

Claude Code runs as `claude -p --verbose --session-id <session id> --input-format stream-json --output-format stream-json --permission-mode auto --permission-prompts host --permission-prompt-tool stdio` with the prompt `/prism:orchestrate <initiative>`.
Codex runs as `codex app-server` with the approval policy `on-request`, the automatic approval reviewer, and the `workspace-write` sandbox, and the prompt `$prism:orchestrate <initiative>`.
An ACP agent runs as the command, arguments, and environment of its declaration or install record, and Prism declares no file system or terminal capability to it.
Prism opens one session in the checkout whose only MCP server is Prism's own, run by the review app's Node with `NODE_USE_ENV_PROXY=1`, `PRISM_LAUNCH`, and the review app folder, and it sets the agent's automatic mode, the declaration's `autoMode` or else the agent's `auto` mode, then the coordinator's model and effort, before the prompt.
Prism never sets a mode that bypasses or accepts all permissions, such as `bypassPermissions` or `agent-full-access`, even when a declaration names it, and an agent without an automatic mode keeps its own.
A value the agent does not offer fails the run before its prompt with `<label> does not offer <value> for <option>.`.
Prism waits up to 60 seconds for its tools to start in the agent's session, and an agent that does not start them ends with that reason and receives no prompt.
Prism's skills are not installed in an ACP agent, so the prompt carries the text of the orchestrate skill, as an attached resource where the agent takes one, and the instruction to run it for the initiative and to read every other skill file it names with Prism's `get_skill` tool.
Prism answers no other request of the agent's, and a permission request it asks waits on Attention as described in [Permission requests](../review-app/launched-sessions.md#permission-requests).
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

## Probing host models and efforts

The review app offers only the models, providers, and effort levels that a host on this computer reports, so it asks the host itself, and only for a tab that can make changes.
Claude Code is asked as `claude -p --verbose --no-session-persistence --settings {"disableAllHooks":true} --strict-mcp-config --mcp-config {"mcpServers":{}} --input-format stream-json --output-format stream-json` with one `initialize` request and no prompt.
Codex is asked through `codex app-server` for its providers and its visible models, without opening a thread.
Either way, the host runs in the checkout's folder without the variables of an agent session, starts no model turn, so it spends no usage, keeps no session in its history, and runs none of your hooks or MCP servers.
The review app closes the host's input once it has the answer, and ends a host that still runs 5 seconds later.
A host that gives no answer within 20 seconds is ended and reported as `<host> did not report its run options: it gave no answer within 20 seconds.`; set `PRISM_RUN_OPTIONS_TIMEOUT_MS` for the review app to wait from 200 to 60000 milliseconds instead.
A host that sends more than 4 MiB, or lists more than 1000 models or 100 providers, is reported as failed with that reason, and the review app shows at most 100 characters of each name, 300 of each description, and 16 effort levels for a model.
A host's answer is kept for 10 minutes per checkout, and per provider for Codex, while an answer that failed is asked for again next time.
The review app leaves out every option that it does not know or that changes how the host grants permissions, so those stay at the host's own values.
