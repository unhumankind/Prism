---
title: Components and dependents
description: "Declare repository components, review automatic workspace proposals, and run dependent component tests."
---

# Components and dependents

## Declare components

A repository can declare its packages as components in `.prism/workflow.yaml` or `.prism/workflow.md`, so that each planned slice stays inside one of them:

```markdown
## Components
- billing: packages/billing
- shared: packages/shared/
- Shared paths: package-lock.json, config/shared/
```

Each top-level item names a component and its folder, relative to the project root, with forward slashes and without `.` or `..` segments; a trailing `/` is ignored, and the folder need not exist yet.
A name has 1 to 64 lowercase letters, digits, hyphens, or underscores, and starts and ends with a letter or digit.
A `Test command` item that an earlier setup wrote is optional, labels match without case and without a parenthesized note, and lines that are not list items are ignored.
A component declares no dependencies, because Prism works them out itself.
Prism ignores a `Depends on` item, or a `dependsOn` key in `.prism/workflow.yaml`, whatever it holds, and never refuses the configuration for it.
The first answer of `get_roadmap`, `get_project_settings`, `update_project_settings`, `verify_slice`, and an `update_initiative` that reads the components, after the Prism server starts or after those entries change, holds `notices` with `{ code: "dependencies_ignored", file, components, message }`, where `components` lists each component's identity and its ignored entries as `{ component, dependsOn }`.
The next save of the components, through `update_project_settings` or the review browser, removes those entries from the file.
[Verification](verification-and-review.md) runs a slice's component's discovered test command in the folder it was recorded for.

## Root, nested, and shared paths

Every file outside the declared folders belongs to the root component, which is named after the repository and whose configured command is the `Test command` under `## Stack`, when one is stated.
A repository that declares no components is its root component alone.
A component's folder may lie inside another component's folder, and a file belongs to the innermost component whose folder holds it, so with components at `apps/app` and `apps/app/packages/ui`, `apps/app/packages/ui/button.mjs` is the inner component's file and `apps/app/main.mjs` the outer one's.
A folder holds only the files inside it, so `packages/billing-extra/a.mjs` lies outside `packages/billing`.
Any slice may change a file under a `Shared paths` entry, which is a file or a folder with everything inside it.

## Component identity and design checks

Every component is identified across the workspace as `<repository>/<component>`.
The repository's name is its `Repository` name under `## Workspace`, with or without a `Store` line, and `root` when it gives none, so the components above are `api/billing` and `api/shared` in a repository named `api`, and its root component is `api/api`.

Design names each planned slice's component when it proposes the slice plan, and Prism records it on the slice as `<repository>/<component>`.
In a repository without components, a slice that names none records the root component.
Prism refuses the design with `component_unknown`, listing the repository's components, when a slice names no component in a repository that declares some, or names one that is not this repository's.
It refuses the design with `component_boundary`, listing each crossing path, when a slice's planned changes or frozen tests belong to another component and lie under no shared path.
Paths under `.prism`, the plans folder, and the roadmap belong to no component and are never checked.

Accepting a design, and verifying a slice that records a component, refuse an invalid declaration, and report its first problem in this order:

| Refusal | Problem |
|---|---|
| `component_invalid` | An invalid name, folder, or shared path, a name declared twice or equal to the root component's name, an unknown nested label, a nested item before any component, or an invalid `Repository` name; `entry` quotes the line |
| `component_overlap` | Two components with the same folder after a trailing `/` is dropped; `components` lists both as `{ name, folder }` in declaration order |

Reading an initiative never reads the declaration, so an invalid one stops only design acceptance, the verification of slices that record a component, [dependents' runs](#dependents-runs), and shipping.

`get_roadmap` returns the repository's components without refusing an invalid declaration.
Its `components` holds the repository's name in `repository`, and in `declared` the root component and then each declared component in declaration order, each as `{ component, folder, testCommand }` with identities, where the root component's folder is `""` and a missing test command is `null`.
For an invalid declaration, `declared` is empty and `problem` holds the refusal's `code` and `message`.

## Automatic component proposals

When `.prism/workflow.yaml` or `.prism/workflow.md` lists no components, `get_roadmap` proposes a `## Components` block from the workspace manifests at the project root, in `components.proposal`.
Prism never writes the proposal to any file; `setup` shows it to you and adds it only when you approve it, and design reports it as an open question.
The proposal reads these workspace patterns:

| Manifest | Patterns |
|---|---|
| `package.json` | `workspaces`, as a list or as the `packages` of an object |
| `pnpm-workspace.yaml` | `packages` |
| `Cargo.toml` | `members` and `exclude` of `[workspace]` |
| `go.work` | each `use` directive |

In a pattern, `*` matches within one folder name and `**` matches any number of folders, and a pattern that starts with `!` or is listed in `exclude` removes the folders it matches.
Every matched folder that holds a `package.json`, `Cargo.toml`, `go.mod`, or `Package.swift` becomes one proposed component, except a folder inside `node_modules` or inside a folder whose name starts with `.`.
A component is named after its `package.json` `name` after the last `/`, else its Cargo `[package]` `name`, else the last segment of its Go module, else its folder's last segment.
The name is lowercased, each run of other characters than letters, digits, `_`, and `-` becomes `-`, and it is trimmed of leading and trailing `-` and `_` and cut to 64 characters.
A name that ends up empty, equal to the root component's name, or already taken by an earlier folder uses the folder's last segment the same way, and then `-2`, `-3`, and so on.
A component whose `package.json` has a `test` script tests with `<manager> run test`, where the manager is `bun` when the root holds `bun.lock` or `bun.lockb`, `pnpm` for `pnpm-lock.yaml` or `pnpm-workspace.yaml`, `yarn` for `yarn.lock`, and `npm` otherwise.
The shared paths are the root lockfiles of the workspace tools whose manifests gave patterns: the package manager's own lockfile for `package.json` or `pnpm-workspace.yaml`, `Cargo.lock` for Cargo, and `go.work.sum` for Go.

The proposal holds `markdown`, the block ready to commit, its `components` in folder order as `{ name, folder, testCommand }` without dependencies, `sharedPaths`, and `skipped`, each manifest Prism could not read as `{ path, reason }`.
A member folder with a manifest Prism could not read is still proposed under its folder name, without a test command.
When the proposed block would be refused, for example because two members share a folder, `problem` holds the refusal's `code` and `message`, and you change the block before you commit it.

## Dependents' runs

Each slice runs only its own component's tests, so once every leaf of a contract scope is done, the orchestrator runs the scope's dependents' run with `verify_slice` and `dependents` `true`, naming the scope.
A scope is the slice whose design accepted the slice plan, or a leaf that is a scope of its own, such as a root that design gave no slice plan or a part of a split.
Prism refuses a slice that is not a scope with `validation_failed`, and a scope with a leaf that is not done with `scope_unfinished`, listing the leaves it waits for in `waiting`.

The dependents are every component of this repository that depends, directly or through other components, on a component that one of the scope's leaves records, a component of the scope included when it depends on another one of them.
A scope inside one component runs them too, while a leaf without a component, a leaf whose component the declaration no longer holds, and a change under a shared path add none.

## How Prism derives dependencies

Prism works out the dependencies afresh each time a dependents' run starts, from the content of the commit at `HEAD`, never from the work tree, from hand-written `Depends on` items, or from earlier runs, so the same commit gives the same dependencies on every machine and checkout.
Commit your changes before the run, because an uncommitted manifest, import, or runtime dependency is not read.
A commit without a configuration declares no components, so its root component owns every file and nothing depends on anything, even when the checkout holds an uncommitted configuration.
The commit's configuration says which component owns each file, and its manifests say which component uses which:

- A component depends on another when a `package.json` it owns lists, in `dependencies`, `devDependencies`, `peerDependencies`, or `optionalDependencies`, the `name` of a `package.json` the other owns.
- A component depends on another when a `Cargo.toml` it owns has an entry in `[dependencies]`, `[dev-dependencies]`, `[build-dependencies]`, or the same tables under a `[target.*]` table, whose `path` leads to the folder of a `Cargo.toml` the other owns, or whose key, or `package` value when given, is the `[package] name` of a `Cargo.toml` the other owns.
- A component depends on another when a `go.mod` it owns requires the `module` path of a `go.mod` the other owns.

Prism reads the manifests outside `node_modules` and folders whose names start with a dot, and a manifest it cannot read gives no dependency and is listed under `skipped` as `{ path, reason }` while the run goes on.
A manifest larger than 1 MiB, or a `Cargo.toml` whose arrays and inline tables nest deeper than 64 levels, is one Prism cannot read.

Prism also reads code references, the imports of each component's JavaScript, TypeScript, Go, Rust, and Python files at that commit:

- In a JavaScript or TypeScript file, an import starting `./` or `../` leads to that path from the importing file's folder, and one that leaves the repository leads nowhere.
- In a JavaScript or TypeScript file, an import equal to a `package.json` `name`, or starting with that name and `/`, leads to the component that owns that `package.json`.
- In a Go file, an import equal to a `go.mod` `module` path, or starting with it and `/`, leads into that `go.mod`'s folder joined with the rest of the import, the longest module path winning.
- In a Rust file, a path whose first `::` segment is the `[package] name` of a `Cargo.toml`, with `-` read as `_`, leads to the component that owns that `Cargo.toml`.
- In a Python file, an import of leading dots climbs from the importing file's folder, one folder for each dot after the first, with the dotted rest as folders, and any other import leads to its longest dotted prefix that names a `.py` file, or a folder holding `__init__.py`, under the repository root, a folder holding `pyproject.toml`, `setup.py`, or `setup.cfg`, or that folder's `src` folder.

A component depends on another when an import of a file it owns leads into the other, with the evidence `{ kind: "code", file, detail }` naming the importing file and the import as written.
An import that leads into the importing file's own component, or nowhere, such as a library or the platform, gives no dependency, and so do the files of other languages.
To read them, the run prepares each component's structure index from that component's files at the tested commit, starting any build that is missing, one component at a time in declaration order and the root component last.
While it waits for them, `verify_slice` answers `running`, and calling it again with the same arguments keeps waiting.
The run waits at most 10 minutes for all of them; set `PRISM_DEPENDENTS_GRAPH_WAIT_MINUTES` to a number of minutes from 1 through 1440 to change that, and Prism ignores any other value.
A build that is not ready within the wait leaves every build queued behind it not ready too.
Another machine prepares its own indexes the same way from the same commit.
A component whose index failed, was not ready within the wait, or could not be started is listed in `unreadCode` as `{ component, reason }`, with the reason `Its code graph was not ready within <n> minutes.` or the failure's message, and the result's `message` names it and says that the dependencies its imports would give are left out.
The run goes on with every other dependency, and nothing stands in for the unread component's imports, so a component that reaches the scope only through them is not a dependent of that run, and a run left with none is `no_dependents` with the same `unreadCode` and message.

A component can also call another at run time in a way that no manifest or import shows, such as an HTTP request or a queued message.
An agent records such a call as a runtime dependency in the `runtimeDependencies` setting of `.prism/workflow.yaml`, through `update_project_settings`:

```yaml
runtimeDependencies:
  - component: orders
    dependsOn: payments
    file: services/orders/client.ts
    evidence: /payments/charge
```

`component` is the component that calls and `dependsOn` the one it calls, each bare or as `<repository>/<component>`, `file` is a project-relative file that `component` owns, and `evidence` is one line of at most 200 characters that the file holds, such as the called route or topic.
`update_project_settings` refuses an entry that breaks any of these with `setting_invalid`, key `runtimeDependencies`, and rule `runtime_dependency`, and an entry naming the same component twice too.
A runtime dependency counts while `file` holds `evidence` as text at the tested commit, with the evidence `{ kind: "runtime", file, detail }`, `detail` being the evidence.
Any other recorded entry is left out of the run and listed under `droppedRuntime`, in the order the setting lists them, as `{ component, dependsOn, file, evidence, reason }` with the entry's values as written, where `reason` is `component_unknown` when the commit's configuration declares no such component, `file_missing` when the commit holds no such file, and `evidence_missing` when the file no longer holds the evidence.
The setting keeps a dropped entry, so update or remove it once the call has moved or gone.

## Running dependent tests and shipping

The members of a dependency cycle depend on each other, and nothing refuses a cycle.
Dependents run after the components they depend on, the members of a dependency cycle together in declaration order, and ties in declaration order.
Which components run is the commit's to say, while each one's test command is read in your checkout, as below.
When nothing depends on the scope, the result is `no_dependents` with an empty `components`, and the run is still recorded on the scope as passed, with `run` naming its record.
A dependency on another repository's component never runs there: Prism reads no other repository's configuration, and the result does not mention it.

Each dependent runs the command of its component's latest confirmed or decided test command record entry whose manifest files have not changed since, in that entry's folder, and a component without entries runs its configured `Test command` in its folder, or the `Test command` under `## Stack` in the project root when it declares none.
Each distinct command and folder runs once.
The commands run in dependency order, each in the place of the first dependent that uses it.
While a dependent has no command, one that waits for your confirmation, one you rejected, one whose needs are missing, or one whose manifest files changed, Prism asks nothing and runs nothing, and the result is `test_command_needed` with `scope` and `components`, one `{ component, state, gate, changedManifests, missing }` per such dependent.
An agent other than the implementer then discovers each one's command and records it with `record_test_command`, naming the done scope as `slice`, and once you confirm it or autonomy decides it the next dependents' run runs it.
A dependent whose component is recorded as having no tests runs nothing, is listed with status `no_tests`, and blocks nothing, neither the run nor `ship`.
Before anything is asked, Prism refuses as for a slice's [verification](verification-and-review.md), naming the first dependent in that order whose folder is missing or leads outside the project.

Each command of a result and of the run record carries `testCommand` `{ command, folder, component, chosenBy, gate, from }` as a slice's verification does, naming the first component that uses it, and `sandbox` `{ state, harness, source, kept }` for the calling harness.
Where the harness runs its agent without a sandbox, or the Prism server runs inside that sandbox, the commands run without a question.
Otherwise one approval question lists every command and folder that you have not allowed yet, with the components each one tests and why Prism asks, and the result is `approval_needed` with `commands`, each `{ command, folder, components, testCommand, sandbox }`, where `sandbox.kept` is `null` and `sandbox.reason` is `sandboxed` or `unknown`.
Prism asks a new question instead of reusing one that still asks about a command or folder this run does not need.
You answer it in a review app, or in the conversation where no review app is reachable, as a slice's ask, and allowing it allows each listed command in its folder on the machine that asked, so later runs there ask only about new commands or folders.
Each command in the result names the resolution that allowed it in `allowedBy`, or `null` for a declined command.
Declining it marks the components of every listed command `declined` for this run, while the commands you allowed earlier still run, and the next run asks again.
An answer with only a note returns `approval_unclear` and runs nothing.
The dependents' runs of one work tree run one at a time, and a call while a scope's run is still going returns that run instead of asking again.
A repeated call with the gate of a finished run that declined commands returns that run too, and its result says to call `verify_slice` with `dependents` and without `approvalGate`, which asks again.
A call with the gate of a finished run whose commands were all allowed runs the dependents again, and any call with another gate or none forgets the declined run, so a later call with its gate asks or runs instead of returning it.

The run is recorded on the scope, and its result has `status` `passed` when every dependent passed and `failed` otherwise, with `components` in run order as `{ name, folder, command, status }`, `blocked` naming each dependent that failed or was declined, and `run`, the record of the run.
Every finished result, `no_dependents` included, and its record also name the tested commit as `commit` and list `dependencies`, `skipped`, `unreadCode`, and `droppedRuntime`.
`dependencies` lists every dependency Prism found in the repository as `{ component, dependsOn, evidence, omitted }`, where `evidence` gives the proof as `{ kind, file, detail }`, such as `{ kind: "manifest", file: "apps/web/package.json", detail: "@shop/billing" }`, at most 5 items of each kind, and `omitted` counts the items left out.
`droppedRuntime` lists the recorded runtime dependencies that the run left out, as described above.
An allowed command that ran carries `sandbox.kept` `approved`, one that needed no question `none` or `inherited`, and a declined one `null` with its reason.
A run whose commands change project files fails with reason `tracked_files_changed` and blocks every dependent that has tests.
`get_initiative` returns `dependents` keyed by scope with the latest run's `status`, `passed` or `blocked`, `run`, `finishedAt`, and `blocked`.

In a repository that declares at least one component, every finished scope whose leaves record a component needs a dependents' run before `ship`, also one that nothing depends on.
`update_roadmap` refuses to `ship` the initiative with `dependents_blocked` while such a scope has no recorded dependents' run, or its latest run did not pass.
Its `scopes` lists each such scope as `{ scope, blocked, reason }`, where `reason` is `not_run` with an empty `blocked` when no run is recorded, and `failed` with `blocked` naming the dependents that the run failed or declined.
When that latest run started before a leaf of the scope last passed `verify_slice`, as after a fix slice changed the scope, `reason` is `stale`, `blocked` names that run's dependents, and `run` names the stale run's record path, so run the dependents again.
`ship` reads only the recorded runs and works out no dependencies itself, so a dependency committed after a passing run does not block it.
A later passing run lets it ship, and an initiative of a repository that declares no components ships without a dependents' run.
A leaf that is not done still refuses `ship` with `gate_blocked` first, and an invalid declaration refuses it with its own code.
`get_roadmap` reports such an initiative with `readyToShip` `false` and a `diagnostics` entry, `dependents_blocked` with the same `scopes`, or the code and message of the invalid declaration, so the review browser shows an initiative as ready to ship only once no slice, declaration, or dependent stops it.
