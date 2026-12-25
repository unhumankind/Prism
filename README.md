<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/banner-dark.png">
  <img alt="Prism by unhumankind: the Prism mark beside the name" src="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/banner-light.png" width="100%">
</picture>
</p>

# Prism

**Requirements and decisions, linked to the code that implements them.**

Prism has coding agents build from requirements you approved and decisions you recorded, and links each piece of shipped work to both.
It works with Claude Code, Codex, Antigravity, and agents that speak the Agent Client Protocol (ACP).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/work-item-dark.png">
  <img alt="A work item in the app: its rationale, the work it needs and unblocks, the requirement sections it implements, and its slices with the agents on them" src="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/work-item-light.png" width="100%">
</picture>

## Why

Coding agents can turn a request into working code in minutes.
What they leave behind is the code: the request, the options they weighed, and the reason they chose one stay in a chat log that nobody reads again.
A few months later, nobody on the team can say why the code is the way it is, and the next agent cannot either.

Prism keeps that part.

## What you get

- **Requirements first:** agents start from requirements you approved, not from a chat prompt.
  An idea becomes requirements and work items, and you read and approve the requirements before any design starts.
- **Decisions on record:** architecture choices are kept as decision records, with the options that were considered and the reason one was picked.
  Open choices wait for you, and the agent records your answer.
- **Linked to the code:** each piece of work links the requirements and decisions it implements, and the app shows them on its page.
  When a work item ships, Prism records the commit that carried each piece, squash merges included.
- **One app for all of it:** a local app shows the roadmap, each work item's requirements, decisions and progress, the agents running now, and the questions waiting for you on one Attention page.
- **Central storage for the team:** requirements, decisions, and answers are kept in one central place that every machine, checkout, and teammate shares.
  The storage is a dedicated Git repository, separate from your code.
- **Several repositories, one workspace:** one storage serves every repository of a product, such as a frontend, a backend, and their shared services.
  Requirements and decisions that cover more than one repository are kept once, and the app shows the work of all of them together.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/attention-dark.png">
  <img alt="Attention: an approval waits on a changed requirement, and the side panel shows the document with its changes since the accepted version and the agent's note on them" src="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/attention-light.png" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/agents-dark.png">
  <img alt="The Agents page: sessions launched from the app on Claude Code, Codex, and Gemini CLI, and agents started elsewhere on Claude Code, Codex, and OpenCode" src="https://raw.githubusercontent.com/unhumankind/Prism/design/logo-lab/readme/agents-light.png" width="100%">
</picture>

## How it works

1. **Shape:** describe an idea.
   Prism turns it into requirements and work items, asking you about anything unclear.
2. **Approve:** you approve the requirements and decide any open architecture choice in the app.
3. **Design:** an agent designs the work in small pieces, each citing the requirements and decisions it serves.
4. **Build:** fresh agents implement each piece.
   Launch them from the app on Claude Code, Codex, Antigravity, or an ACP agent, and work on several work items at once.
5. **Ship:** Prism checks each piece before it counts as done, and shipping records which commit carried it.

Prism asks you only where a decision is yours.
How much it decides on its own is a setting per work item.

## Get started

Install Prism into Claude Code, Codex, or Antigravity.
It runs on macOS and Linux (x64 and arm64) and Windows (x64).

**Claude Code**

```text
/plugin marketplace add unhumankind/Prism
/plugin install prism@prism
```

**Codex** 0.147.0 or later

```bash
codex plugin marketplace add unhumankind/Prism
codex plugin add prism@prism
```

In Codex, trust the Prism hooks through `/hooks`, then start a new task.

**Antigravity**

```bash
git clone --branch package --depth 1 https://github.com/unhumankind/Prism.git prism
agy plugin install ./prism
```

You can delete the `./prism` folder afterwards, or set up Antigravity from the review browser under **Settings** and **Harnesses**.

Then, in your project:

1. Run `/prism:setup` once.
   It asks a few questions about the project and records the answers.
2. Start a work item:

   ```text
   /prism:orchestrate Let users download signed PDF reports from the billing page
   ```

3. Answer questions and approve requirements in the app.

In Antigravity, ask the agent to run `prism:setup` or `prism:orchestrate`, or launch a local session from the review browser.

### Open the app

The app opens in your browser by itself whenever something waits for you.
To open it yourself, type `/prism:open` in Claude Code, or type `$` in Codex and pick Prism's open skill; any other agent opens it when you ask.

### Run work from the app

You don't need a terminal session to keep work going.
On a work item's page, **Launch** starts the agent you choose, Claude Code, Codex, Antigravity, or an ACP agent you install from the app's settings, and it runs the work item the same way it would in a terminal.
You watch, stop, and resume each run on the app's Agents page, and its questions wait for you on Attention.

You can also build Prism as a [desktop app](docs/user-guide/desktop-app.md) on your own machine, a local alpha that needs no harness.

The [install guide](docs/user-guide/getting-started/install.md) covers updates, pinning a release, and turning Prism on for a whole team.

## Your data

Prism runs on your computer, sends no telemetry, and its maintainer receives none of your data.

- It stores your requirements, decisions, answers, run results, the end of test output, and a code index on your computer.
- With a shared record store, it pushes those records, with your Git user name, host name, and Claude account id, to the Git repository you name.
- Your coding agent sends what it reads to its own AI provider, and Prism can start agent sessions, including one that converts a file's format without asking.
- It downloads its code intelligence runtime, over 100 MB, from GitHub when you open a project, and ACP agents when you install them.

The [privacy policy](https://github.com/unhumankind/Prism/blob/main/PRIVACY.md) has the details.

## When Prism fits

Prism is built for features that span many files in a large codebase or several repositories, where the **why** matters months later.
It runs more agent sessions than a single chat does, so it costs more and takes longer.
For a change that fits in one session, plain Claude Code, Codex, or Antigravity is faster and cheaper.

## Learn more

- [User guide](docs/user-guide/index.md): full guide index and [getting started](docs/user-guide/getting-started/index.md).
- [Workflow](docs/user-guide/workflow/index.md): stages, shaping, verification, components, shipping, defects, refactoring, and autonomy.
- [Review app](docs/user-guide/review-app/index.md): Attention, launched sessions, ACP agents, workspaces, and settings.
- [Desktop app](docs/user-guide/desktop-app.md): build and run the local alpha of Prism in a window of its own.
- [Shared records](docs/user-guide/shared-records/index.md): one record store for every checkout, machine, and teammate.
- [Code intelligence](docs/user-guide/code-intelligence/index.md): providers, indexing, structural analysis, session fit, and run statistics.
- [Reference](docs/user-guide/reference/index.md): format migrations, Git sync internals, personal server behavior, APIs, environment variables, and upgrading.
- [CHANGELOG.md](CHANGELOG.md) lists every release.

## Contribute

Propose a feature in an issue before writing code for it, and sign off every commit.
[CONTRIBUTING.md](CONTRIBUTING.md) has the rules, [GOVERNANCE.md](GOVERNANCE.md) says who decides, and the [code of conduct](CODE_OF_CONDUCT.md) applies everywhere in the project.
Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes.

## License

[Apache License 2.0](LICENSE); see [NOTICE](NOTICE).
Releases up to and including 0.21.0 were published under the MIT License, and those releases remain available under it.
Prism bundles the MIT build of PlantUML, described in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
