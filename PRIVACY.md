# Privacy

Prism is open-source software that runs on your computer, or in the cloud session where you run your coding agent.
Its maintainer, Michael Rumyantsev of unhumankind, runs no server for it, collects no telemetry or analytics, and receives none of your data.
This page says what Prism reads, stores, sends, and downloads.

## What Prism reads

- The files and Git history of the projects you use it in.
- What your coding agent gives its plugins, such as the session id and the details of tool calls, and bounded parts of session transcripts, to tell sessions apart and count tokens.
- Your Git user name, your computer's host name, and the id of the Claude account that Claude Code is signed in to.

## What Prism stores on your computer

- Records of your work: requirements, decisions, plans, reviews, your answers and comments, verification results, and runs.
- Which session holds which piece of work, with your Git user name, your computer's host name, and a link to the session when it has one.
- The end of each test run's output, so the result can be checked later.
- A code index, search evidence, and other working data, which include copies of your source files.
- Clones of the record store and of the repositories you add to a workspace.
- Run statistics: hashed ids, file ranges, and counts, with no prompts, source text, commands, or model responses.
- A log file with errors and process events.

This data is in the `.prism` folder of your project, in the plugin data folder that your coding agent gives Prism, in your system's temporary folder, and in Prism's own folders.
The main one is `~/Library/Application Support/Prism` on macOS, `%LOCALAPPDATA%\Prism` on Windows, and `~/.local/state/prism` on Linux.

Run statistics are on by default, and [project setup](https://github.com/unhumankind/Prism/blob/main/docs/user-guide/getting-started/project-setup.md#run-statistics-collection) says how to turn them off.

## What leaves your computer

- **Your record store.**
  When you name a Git repository as the record store, Prism pushes your records to it and pulls others' records from it.
  This includes user names, host names, the Claude account id, and the recorded test output.
  Anyone who can read that repository can read them.
- **Your repositories.**
  Prism fetches from your project's remote, and clones and fetches the repositories you add to a workspace.
- **Your AI provider.**
  Prism's work is done by your own coding agent, such as Claude Code, Codex, Antigravity, or an ACP agent.
  What the agent reads, including Prism's records, goes to its provider under that provider's terms.
- **Sessions that Prism starts.**
  The app starts an agent session when you launch one, and can resume or start one when you answer a question there.
  When a requirement, decision, or glossary file needs converting to Prism's format, Prism starts a read-only session for it without asking, on your own Claude Code or Codex account.

## What Prism downloads

- **Code intelligence.**
  Prism downloads a runtime and a search model, over 100 MB together, from [its GitHub releases](https://github.com/unhumankind/Prism/releases), or the model from Hugging Face when that fails.
  This starts by itself when you open a project.
  To stop it from starting on its own, add `- Background indexing: off` under `## Repository intelligence` in `.prism/workflow.md`; a code search or the rebuild button still downloads it.
- **ACP agents.**
  The app reads the public registry at `cdn.agentclientprotocol.com`.
  When you install an agent from it, Prism downloads that agent from the address the registry gives, through npm, PyPI, or a direct download.
- **Plugin updates.**
  When you set up or align the plugin from the app's settings, Prism clones its own repository from GitHub.

GitHub, Hugging Face, and the other download hosts see your IP address, as with any download.

The review app listens only on your own computer (`127.0.0.1`).

## Delete your data

Delete the folders named above, the `.prism` folder of your project, and your record store repository.

## Contact

Write to <hello@unhumankind.com>.
Report a security problem as [SECURITY.md](https://github.com/unhumankind/Prism/blob/main/SECURITY.md) describes.
