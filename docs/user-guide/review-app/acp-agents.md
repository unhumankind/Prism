---
title: ACP coding agents
description: "Declare local ACP coding agents, browse the public registry, and safely install, update, or remove agents."
---

# ACP coding agents

## How Prism discovers ACP agents

Besides Claude Code, Codex, and Antigravity, Prism lists as a host each Agent Client Protocol (ACP) agent that you declare on this computer, and each one installed in the review app folder's `agents/` folder, whose `current.json` names the version in use.
Every host list reads the declarations and installs again on each request, so an agent you declare, install, or remove appears or disappears without restarting the review app.
The **Host** setting lists Claude Code, Codex, Antigravity, then the installed agents in the order they were installed, then the declared ones in file order, each as `acp-<id>` with its label.
Prism's own runs do not run on Antigravity or ACP agents yet, so **Prism's own runs** lists each of them as unavailable.
**Launch** starts a [launched session](launched-sessions.md) on Antigravity or an ACP agent as on Claude Code or Codex, and [Launched session invocations](../reference/review-app-api.md#launched-session-invocations) says how it runs there.

To show an ACP agent's models and efforts, the review app starts the agent's own command in the checkout, opens one session with Prism's tools, reads the options the agent reports, and closes the session without sending it any prompt.
Antigravity is probed through `agy acp` without injecting another MCP server when its installed `prism` plugin is ready.
The **Coordinator** picker lists the agent's models in the agent's order and the efforts of the chosen model lowest first, each after **Host default**, and leaves out every other option the agent reports, such as its mode.
The pickers of ACP agents offer only **Host default** and say `<label> chooses the models of its own child agents.`, because the protocol gives Prism no way to choose them.
For Antigravity child agents, the pickers offer the three subagent model tiers `Flash Lite`, `Flash`, and `Pro` after **Host default**, while **Effort** stays at **Host default** because Antigravity selects subagent effort itself.
An agent that speaks another protocol version shows `<label> speaks ACP version <n>, and Prism speaks version 1.`
An agent whose session does not start Prism's tools shows `<label> did not start Prism's tools, so it cannot run Prism's workflow: it ignores the tool servers that Prism names when it opens a session, or starts them later than Prism waits.`
An agent that needs you to sign in shows `<label> needs you to sign in before it can run:` and the names of the sign-in methods it names, each with its description only when the description says more than the name, followed by `Prism checks that it starts Prism's tools once you have signed in.`, since an agent opens no session before then; Prism never signs in for you, so sign in with the agent's own command in a terminal, and the pickers read the agent again the next time they open.
While the initiative's Antigravity or ACP host shows one of these reasons, **Launch** is unavailable with that reason and asks you nothing.
In the **Launch** and **Settings** dialogs the reason shows once, under the host in the **Host** choice, and **Launch** stays unavailable while the chosen host cannot run; the dialog's banners show only reasons that the **Host** choice does not, such as a model the host does not offer.

## Declare agents in acp-agents.json

Declare agents in `acp-agents.json`, which Prism only reads and never writes:

| Platform | File |
|---|---|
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
|---|---|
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
The ids `claude-acp`, `codex-acp`, and `antigravity-acp` are no hosts either, because Prism runs Claude Code, Codex, and Antigravity through its own integrations.
A missing file declares no agent, and a file that cannot be read or parsed declares none.
An agent whose command is not found shows its reason, such as `Gemini CLI was not found: no gemini executable on PATH.`

`GET api/coding-agents` lists every installed and declared agent with its origin, its installed version, and whether it can be launched, with the reason when it cannot, such as the rule its entry breaks, and an unreadable declaration file is listed once with its reason.

## Agents from the public registry

`GET api/coding-agents` also lists the agents of the public ACP registry at `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`, or of the index that `PRISM_ACP_REGISTRY_URL` names.
That URL must use `https`, or `http` to `127.0.0.1` or `localhost`, and any other URL is not read.
Prism keeps a read of the index for 10 minutes, so an agent that the registry adds or updates can take that long to show.

Prism lists only the registry agents that this computer can run: those with a build for this operating system and processor, such as `linux-x86_64`, `linux-x86_64-musl` on a musl Linux, `darwin-aarch64`, or `windows-x86_64`, and those with an `npx` or `uvx` package, which every computer takes.
The registry's `claude-acp`, `codex-acp`, and `antigravity-acp` are never listed, because Prism runs Claude Code, Codex, and Antigravity through its own integrations.
Each agent shows its name, version, authors, license, source (its repository, else its website, else its download), and description, and whether it is installed, with an update when the registry lists another version of the installed one.

Prism installs only what it can check and lock, so an agent cannot be installed, and says why, when:

- its build for this computer lists no SHA-256 checksum, so its download cannot be checked;
- its build is neither a `.zip`, `.tar.gz`, `.tgz`, `.tar.bz2`, or `.tbz2` archive nor the program itself, such as a `.dmg` or `.tar.xz` download;
- its `npx` package does not name an exact version, such as `@google/gemini-cli@0.70.0`;
- its `uvx` package does not pin one with `==`, such as `fast-agent-acp==0.10.1`;
- `npm`, for an `npx` package, or `uv`, for a `uvx` package, is not on `PATH`.

While the registry cannot be read, the list says why, keeps every installed and declared agent with the details its install recorded, and offers no install or update until the registry answers again.

## Coding agents in Settings

**Coding agents** in [Settings](navigation-and-layout.md#theme-density-and-settings) lists every agent of `GET api/coding-agents`, read again each time you open the section: the installed agents, then the registry's other agents for this computer, then the declared ones.
Each row shows the agent's name and version, its authors, license, and source, which opens in a new tab, and its description.
An installed agent is marked **Installed**, a declared one **Declared**, and an available update shows as **Update <version>**.
A registry agent that is not installed offers **Install**, or in its place the reason it cannot be installed, such as a build without a SHA-256 checksum.
An installed agent offers **Update** while the registry lists another version, and **Remove**, which asks you in the page first.
A declared agent offers neither, because Prism does not install it; change it in `acp-agents.json`.
An installed or declared agent that cannot run says why under its description, such as `Broken agent was not found: no executable file at /nowhere/broken-agent.`
**Install** and **Update** wait for the confirmation outside the browser that [Install, update, or remove an agent](#install-update-or-remove-an-agent) describes, and the row says so meanwhile; a refused or declined one shows its message in the row.
Below the list the section says when the registry was read, and while the registry cannot be read a warning names its reason, such as `it answered HTTP 503`, and the list keeps only the installed and declared agents.
In a tab that can only read, the section's buttons are disabled under the read-only banner.

## Install, update, or remove an agent

The actions `agents.install`, `agents.update`, and `agents.remove` on the target `agent:<id>` install, update, and remove a registry agent on this computer.
Install and update read the registry again when you apply them, so they install the version the registry lists at that moment, not the one a page showed earlier.
Before anything is downloaded, Prism asks you every time in a dialog of your operating system, outside the browser.
The dialog names the agent, its authors, its exact version, its license, its source, and the download or package, and says that it runs with your permissions on this computer.
Its default answer cancels, and a cancelled dialog installs nothing and refuses the action with `confirmation_declined`.

Prism runs no install, build, or lifecycle script of an agent or its dependencies, and runs no code of a download before you confirm:

| Kind | Before the dialog | After the dialog |
|---|---|---|
| Build for this computer | Nothing | Downloads the build, checks its SHA-256 against the registry's, and only then unpacks it with Prism's own code, or places it as the program when the download is the program itself, refusing any entry with an absolute path, a `..` part, or a link that leads outside the version folder, read as written or followed through the archive's other links, whether or not its target exists |
| `npx` package | Resolves a lockfile with `npm install --package-lock-only --ignore-scripts` | Installs from that lockfile with `npm ci --ignore-scripts` and checks that the installed version is the registry's |
| `uvx` package | Resolves hashed requirements with `uv pip compile --generate-hashes --no-build` | Creates a virtual environment and installs them with `uv pip sync --no-build --require-hashes`, so a requirement that needs a build fails, and checks that the requirements pin the registry's package and version and that the environment holds a program named after the package |

A download whose checksum or package version differs from the registry's installs nothing, leaves no file of it behind, and is refused with `install_mismatch`, naming the expected and the found value.
An agent that needs its install scripts to work fails when it starts, with its own error.
Every `uv` run has `UV_PYTHON_DOWNLOADS=never`, so `uv` uses only a Python already on the computer, and a computer without one refuses the install with `uv`'s own reason.

Each install lives in the review app folder's `agents/<id>/<version>/` beside its `install.json`, which records the registry entry, the command, arguments, and environment, and the install time.
`agents/<id>/current.json` names the version that new sessions run.
Each install lays out its downloads, the `npm` and `uv` caches, and the new version in a folder of its own under `agents/.staging/`, which it removes when it ends, and moves the version into `agents/<id>/<version>/` only once every check passed, so nothing outside `agents/` changes, neither your own `npm` or `uv` configuration nor any sign-in.

An update makes the new version current only once it installed and its command, arguments, and environment keep the rules of a [declaration](#declare-agents-in-acp-agentsjson), and otherwise it is refused with `install_failed` and the rule it breaks, so a failed update keeps the earlier version in use.
Each launched session runs on the version that was current when its run started, and a later run of it, such as a resume, runs on the version current then.
The earlier version's folder is removed once no launched session runs on that version: when the last such session's run ends, or at the next start or periodic check of any review app on this computer, even if the review app that ran the update has ended.
While it is still kept for such a session, an update back to that version is refused with `agent_running`, so the running session keeps its files; stop the session and update again.
A removal deletes every folder of the agent, reads nothing from the registry, and is refused with `agent_running` while a launched session runs on it; afterwards the agent is no host.
One install, update, or removal runs at a time on a computer, and another one meanwhile is refused with `install_running`.
