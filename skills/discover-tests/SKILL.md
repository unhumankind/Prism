---
name: discover-tests
description: "Discover the command that runs all of one component's tests from its package manifests, build files, task runners, and CI workflows, probe what those tests need, and record it with its sources and reason for the person to confirm. Use when design or orchestration needs a component's test command because it has none, it was rejected, its needs were missing, or its manifests changed; never in the session that implements the slice."
argument-hint: '[initiative/slice component]'
sdm: "0.3"
---

# Discover a test command

Prism proves a slice done by running its component's [test command record](../workflow/SKILL.md#common-terms), so the command must run every test of the component, and the agent that implements the slice never chooses it.
The caller passes the initiative, the slice or scope the command serves, the component's identity, and, after a rejection, the person's note.

## 1. Read the sources

1. Read the project's settings with `get_project_settings`, the project instructions, and the component's current record through `get_test_commands`, with its folder, its earlier command, sources, and reason, and its `changedManifests`.
2. Read each [source](#sources) in the component's folder, then in the project root.
3. When the person rejected an earlier command, read their note and treat what it asks for as a requirement of the new command.

### Sources

| Source | Examples |
| --- | --- |
| Package manifests and their test scripts | Node, Deno, Python, Rust, Go, Ruby, PHP, Elixir, Dart, Swift, or .NET project files |
| Build files | Gradle, Maven, sbt, CMake, or Bazel files |
| Task runners | a Makefile, justfile, Taskfile, Rakefile, tox, or nox file |
| Test runner configurations | Jest, Vitest, Playwright, Karma, or pytest files |
| CI workflows and the steps that run tests | GitHub Actions, GitLab CI, or CircleCI files |
| Project guidance | the contributing guide and project instructions |

## 2. Choose the command

1. Choose the command that CI or the project's own instructions run for this component's tests, as run from the component's folder, and otherwise the test script or task of its manifests or task runner.
2. When the component has unit, integration, end-to-end, or browser suites under separate commands, choose one command that runs all of them, such as a task that chains them or the commands joined with `&&`.
3. When the component's folder holds no tests and no runner names any, record `noTests`.

- Don't
  - Choose a command that leaves out tests, such as one that names single files, filters by name or tag, skips a suite, or exits zero whatever the tests report.
  - Write a command into a project file or change the project to make a command exist.

## 3. Probe the needs

1. List each service, container, secret, and tool that the chosen tests need, from their configuration, CI services, setup steps, and environment variable names, such as a database, a container runtime, an API key, or a browser.
2. Probe each need on this machine with the smallest read-only check, such as finding the tool on the path, asking the container runtime whether it answers, connecting to the service's port, or checking whether the variable is set without printing it.
3. Run the command when it finishes quickly, or its runner's list-only option when it has one, and confirm that it finds the component's tests; a failing test does not make the command wrong.

## 4. Record it

1. Call `record_test_command` with the initiative, the slice or scope as `slice`, the component, either `command` or `noTests: true`, every file you read the command from as `sources`, your `reason` in one or two plain sentences that name what the command runs and why it runs all of the component's tests, and each need as `needs` with `available` from its probe.
2. When Prism refuses with `test_source_missing`, drop or correct the listed paths and record again.
3. When Prism refuses with `test_command_implementer`, `test_command_fixed`, `slice_claimed`, or another code, return `BLOCKED` with its message.

When a need is missing, record the command with that need unavailable, so Prism names it to the person, and never record a smaller command that leaves out the tests that need it.

## 5. Return the status

Return only these fields, one line each:

```text
result: DONE | BLOCKED
component: <identity>
state: <state from record_test_command>
summary: <the command or no tests, the gate id, and each missing need as <kind> <name>>
```
