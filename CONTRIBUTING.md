# Contributing to prism

prism is a Claude Code, Codex, and Antigravity plugin whose workflow behavior is almost entirely prompts.
It also includes a Node.js MCP review server and a vendored browser renderer.
A change to Markdown changes agent behavior at task time.

## Contributing from outside

Prism has one maintainer, who decides what lands, as [GOVERNANCE.md](GOVERNANCE.md) describes.
Everyone in the project follows the [code of conduct](CODE_OF_CONDUCT.md), and vulnerabilities are reported privately, as [SECURITY.md](SECURITY.md) describes.
The rest of this file is the maintainer's manual for working in the repository, and outside contributors follow it too.

### Propose before you build

A feature or a change in behavior starts as a [proposal issue](https://github.com/unhumankind/Prism/issues/new?template=proposal.yml).
Do not open a pull request for it until the maintainer has accepted the proposal by adding the `accepted` label.
An accepted proposal is designed through Prism's own workflow, and the pull request then implements that design.
A feature pull request without an accepted proposal is closed.
Bug fixes, documentation fixes, and typo fixes can come straight in as pull requests, and a [bug report](https://github.com/unhumankind/Prism/issues/new?template=bug.yml) first is welcome.

### Sign off every commit

Every commit in an outside pull request carries a `Signed-off-by` line with the commit author's name and email, which `git commit -s` adds.
The sign-off certifies the [Developer Certificate of Origin](https://developercertificate.org/): you wrote the change or have the right to submit it under Prism's license.
Prism is licensed under Apache 2.0, and a contribution is licensed under the same terms, as section 5 of the license states.

### Say who owns the contribution

An employer or client often owns code that its employees or contractors write, sometimes even in their own time, and a sign-off cannot license code that someone else owns.
So every pull request answers the ownership question in its description.
When an employer or client may own the change, or you are not sure, a non-trivial change needs their signed [authorization](docs/contributing/employer-authorization.md) before it can merge.
A change is trivial when it is not a feature and adds at most 20 lines, not counting tests and generated files.
Every feature counts as non-trivial at any size, and the proposal form asks the ownership question too, so authorization can be settled before you write code.
The maintainer adds the `employer-authorized` label once the signed letter arrives.

### Contributions written with AI tools

You may write a contribution with an AI coding agent, and Prism itself is built that way.
You are still its author: read and understand every line, be ready to explain it in review, and make sure it reproduces no code under another license.
Your sign-off covers the whole change, whoever or whatever typed it.

### What the check enforces

The `Contribution rules` check runs on every pull request from outside and fails until each commit is signed off, exactly one ownership box is checked, a feature links an accepted proposal, and a change that needs authorization carries the `employer-authorized` label.
The maintainer's own pull requests and bot pull requests are exempt, because the maintainer already holds the rights in their own work.

## Repository layout

```
.claude-plugin/
  plugin.json        # Claude plugin manifest
  marketplace.json   # Claude marketplace
.codex-plugin/
  plugin.json        # Codex plugin manifest
.antigravity-plugin/
  plugin.json        # Antigravity plugin manifest
.agents/plugins/
  marketplace.json   # Codex marketplace
.agents/skills/      # skills for developing Prism itself, linked from .claude/skills/
skills/
  <name>/SKILL.md    # one directory per skill; the directory name is the skill name
src/                 # editable server, native helper, and hook sources
  server/            # the mcp, cli, review-app, and plugin-root modules, and one directory per domain
    workflow/        # coordination state, artifact storage, decision history
    review/          # review server, review ledger, browser assets in public/
    conservation/    # evidence store, review tools, and evidence schemas
    repository-intelligence/  # providers, native semantic runtime, unit types
    session/         # host adapters, session facts, capacity, and tracing
  native-runtime/    # native helper packaged into runtime archives
  hooks/             # session hook entry points
desktop/             # the desktop app's Cargo workspace
  core/              # the shell's policy and behavior, a crate with no window and no process
  app/               # the Tauri app, glue around core that draws the window, tray item, and notifications
  licenses/          # license texts of crates whose packages carry none
  package.json       # the pinned Tauri CLI
dist/                # generated runtime and browser assets, same layout as src/; built, not committed
test/                # server and native helper tests
docs/                # user guide, feature files, and the Skill Definition Markdown standard
vendor/plantuml/     # pinned MIT PlantUML browser runtime
.claude-mcp.json     # Claude MCP server definition (scoped to wait_for_user_gate and verify_slice)
.codex-mcp.json      # native Codex MCP server definition (full tool set)
mcp_config.json      # Antigravity MCP server definition (scoped to wait_for_user_gate and verify_slice)
hooks.json           # Antigravity protojson hooks configuration
```

Only the Claude manifests live in `.claude-plugin/`.
Only the Codex manifest lives in `.codex-plugin/`.
Only the Antigravity manifest lives in `.antigravity-plugin/`.
Shared components such as `skills/`, `hooks/`, and assets stay at the repository root.
Putting a shared component inside any manifest directory breaks one or more packages.
Do not name the Claude MCP definition `.mcp.json`.
Claude Code also reads a root `.mcp.json` as project config when a session runs in this repository.
That project server has no `${CLAUDE_PLUGIN_ROOT}` value, so it fails to start.
Do not add a root `bin/` folder.
Claude Code puts every file in it on the Bash tool's `PATH`, and claude.ai and Cowork refuse a plugin that has one, so every command the plugin runs is a file under `dist/` that its caller runs by path.
Keep every tracked path at 100 characters or fewer; `npm run check:path-lengths` enforces it in the `static-checks` job.
Codex installs the plugin on Windows by cloning `main` before it moves to the pinned tag, and Windows refuses a full path over 260 characters, which a deep repository path plus Codex's staging folder passes.

### Requirements, ADRs, and plans

Prism's own requirements, ADRs, plans, and roadmap view live in the record store that `.prism/workflow.md` names, not in this repository.
Agents read and change them with the `get_artifact` and `update_artifact` tools, by their path in the project such as `docs/ADRs/orchestration/components.md`, and the review browser shows them.
Do not add files under `docs/requirements/`, `docs/ADRs/`, or `docs/plans/` by hand: the next Prism tool call moves them into the store.
Two kinds of files stay in the repository because tests read them:
- `docs/plans/review-app-places/kept-tests.json` is a frozen test of an accepted design, and frozen tests stay in the checkout.
- The approved UI mockups that the comparison scripts and their tests read live in `scripts/review-demo/mockups/`, and the store keeps the copy each design gate approved.

## Local development

The plugin runs from `dist/`, which is generated and not committed, so build it after cloning and after every change under `src/`:

```bash
npm ci --prefix scripts/native-build --ignore-scripts
npm ci --prefix src/native-runtime --ignore-scripts
npm run build:native
```

A checkout and every copy of it are development copies, because only a release package holds `server-release.json`, so they never enter the person's server home, `server-home` in Prism's application folder, whatever version the manifests name.
A server that a development copy starts runs that copy's own code, unless the server home holds a release with a newer number, which then runs instead.
Run `node dist/server/cli.mjs restart-server` in the checkout to move your personal server to the checkout's code in either case, or set `PRISM_REVIEW_APP_DIR` to a folder of its own to leave your personal server alone.

Load the working tree into Claude Code:

```bash
claude --plugin-dir path/to/prism
```

Skills resolve under the plugin namespace, so `/prism:design` runs the local copy.
A `--plugin-dir` plugin shadows an installed one of the same name for that session, so you can test against a version you already have installed.

After editing a skill, run `/reload-plugins` to pick it up without restarting.

Load the native Codex package through a development marketplace that serves a copy of the working tree:

```bash
codex plugin marketplace add "$(node scripts/dev-marketplace.mjs)"
codex plugin add prism@prism
```

The repository's own marketplace files describe what users install, so they are not the way to load a working tree.
The script copies the working tree without `.git`, `node_modules`, or built runtime archives into a temporary directory and prints its path.
It copies rather than links, because Claude Code does not run the hooks of a plugin whose directory is a link.
After package changes, run it again, then run `codex plugin add prism@prism` again and restart Codex.
Codex `0.147.0` or later is required.

Load the working tree into Antigravity from a built checkout:

```bash
agy plugin validate . --json
agy plugin install path/to/prism
```

Run `agy plugin install` again after changing `dist/`, `skills/`, `mcp_config.json`, or `hooks.json` so Antigravity picks up the updated copy.

### The desktop app

The desktop app is a Tauri shell in `desktop/` that runs the built server on the native runtime's Node.js, and [its user guide](docs/user-guide/desktop-app.md) lists what each platform needs to build it.
Besides the packages above, install the pinned Tauri CLI, then build the download of the machine you are on into `dist/desktop/`, a `.dmg` on macOS, an installer on Windows, and the `.deb` alone on Linux:

```bash
npm ci --prefix desktop --ignore-scripts
npm run build:desktop                       # or: npm run build:desktop -- --out <dir>
```

`scripts/build-desktop.mjs` checks the toolchain and that `dist/` is fresh, stages the release package's entries, Node.js, and the license texts under `desktop/app/resources/`, runs Tauri, and lists what it wrote in `downloads.json`.
The app carries a release package, with `server-release.json`, only when the checkout is exactly the tag `v<version>` with no change, and a development copy otherwise.
The app's version is the one in the plugin manifests, so nothing under `desktop/` carries a version of its own.
The scheme of the app's links stands only in the constant `LINK_SCHEME` in `desktop/core/src/links.rs`, from which the build registers it, so a new name changes that line and the user guide's links.
Keep every decision in `desktop/core`, where `cargo test` reaches it without a window system, and keep `desktop/app` to turning platform events into its events and its effects into Tauri calls.
Start a test build with its own `HOME`, because the app asks the Prism server of your sessions to close and takes its place.
A server with a harness on its `PATH` can also start a real session by itself, such as a format migration of a project it lists, so keep harnesses out of that `PATH`.

## Validation

```bash
claude plugin validate . --strict
npm run validate:sdm
```

The Claude validator checks the manifests and parses every skill frontmatter block.
`--strict` promotes unrecognized-field warnings to errors, which catches typos in field names.
The SDM validator checks the supported version and selected structural conventions.
CI also installs the native Codex package from an isolated development marketplace.
Run both checks before opening a pull request.

CI then calls a Prism record tool through real Claude Code and Codex CLIs, with a remote record store, and needs no model or API key:

```bash
node scripts/host-smoke.mjs            # every check; pass claude, codex, codex-turn, or antigravity
```

Codex calls the tool through its app server MCP tool, and Claude Code runs one print-mode turn against a scripted local Messages API that verifies its two-tool MCP exposure (`wait_for_user_gate` and `verify_slice`) and runs `prism get_roadmap` through Bash.
The `codex-turn` check runs one `codex exec` turn of a code-mode model against a scripted local Responses API, after trusting Prism's hooks with the hashes that the app server's `hooks/list` reports.
It proves that the hooks run, that the first Prism call in a session resolves capacity, and that a Prism call naming an initiative is linked to that initiative's run cost.
It runs on the latest Codex, which CI installs beside the oldest supported one and passes as `CODEX_BIN`, so a Codex release that breaks Prism fails CI.
The optional `antigravity` smoke check validates `.antigravity-plugin/plugin.json`, installs the plugin into an isolated `ANTIGRAVITY_CONFIG_DIR`, confirms `agy plugin list --json`, and verifies `agy acp` `initialize` using `AGY_BIN` when available.
A host that runs past three minutes, or that exits while a process it started still holds the host's output open, fails its check with the host's output, the processes still running, and the personal server's log.
Codex names Prism's tools `mcp__prism_review__<tool>`, with an underscore, in hook inputs and in a code-mode script.
Codex gives a plugin's MCP server only a few basic environment variables and no plugin data directory, so forward any other variable the server reads through `env_vars` in `.codex-mcp.json`.

Run the review-server tests after a server or UI change:

```bash
npm test
```

Run `npm run test:unit` to run only the fast in-memory server unit tests without starting servers, browsers, or temporary repositories.
Both `npm test` and `npm run test:unit` run `scripts/check-dist-fresh.mjs` first so stale `dist/` output fails fast before tests start, and setting `PRISM_SKIP_DIST_CHECK=1` bypasses that check when needed.

The review app's browser tests run the real review page in Chromium through an installed Playwright, local or global, and skip with an install hint when there is none.
CI installs `playwright@1.63.0` and Chromium and sets `PRISM_REQUIRE_BROWSER=1`, under which a missing browser fails the run instead of skipping the browser tests.
Set the same variable locally to make sure the browser tests ran:

```bash
npm install -g playwright@1.63.0
npx playwright install chromium
PRISM_REQUIRE_BROWSER=1 npm test
```

Agents follow the [`ci-workflows`](.agents/skills/ci-workflows/SKILL.md) skill before renaming or changing workflows under `.github/workflows/`, and people follow the same conventions.
CI splits the server tests into four shards on Linux and eight on Windows, each on its own runner, so the browser and Git tests do not hold one runner for half an hour or more.
A Windows shard runs two test files at a time with `--test-concurrency=2`, because three browser test files at once on one Windows runner fail with `net::ERR_NO_BUFFER_SPACE`.
That limit counts files, so a test file never checks pages in several browsers at once; split a long check into files instead, as the layout check is.
`scripts/test-shard.mjs` balances the shards by recorded file durations, from `test/server/durations.win32.json` on Windows and `test/server/durations.json` elsewhere, and the `ci-gate` check (`CI gate`) passes only when every required shard, timing, desktop, static-check, and smoke job passed.
CI keeps those durations current without a commit: each shard records the duration of each of its files, and the `shard-durations` job of the next run puts the durations that `main`'s latest `CI` run recorded in place of the committed ones, so a new or slower test file does not land on one shard by chance.
Every shard of a run reads that one collected table, so they all compute the same split, and without a recorded run they balance by the committed tables alone.
The Linux shards run on the newest Node 24 and the Windows shards on Node 22, so both Node versions that users run are tested.
A push to `main`, the nightly `CI` run, and a release run test everything, but a pull request leaves out tests that `main` still covers within a day, so its run stays short.
On Windows a pull request runs no browser test file, which is any test file that reaches `test/server/fixtures/kit-browser.mjs` through its imports, because Linux checks the same pages on every pull request.
On Linux it skips browser files as well as the whole-app sweep checks when every changed path matches `NON_BROWSER_SAFE_PATHS` in `scripts/test-selection.mjs`, covering only non-runtime documentation, skills, legal notices, and issue or pull request templates.
Otherwise on Linux it runs the files that check the whole review app at once, the layout check and the mockup comparisons named in `UI_SWEEP_FILES` in `scripts/test-shard.mjs`, only when it changes a path in `UI_PATHS` in `scripts/test-selection.mjs`, such as the review app's code, the demo and mockups, or the test fixtures.
Add a new whole-app check to `UI_SWEEP_FILES`, and a path that such a check reads to `UI_PATHS`.
A test file that the pull request adds or edits runs on both systems whatever is left out, so a new or changed browser test meets Windows before it merges.
The model-turn smoke test on the latest Codex runs only in the nightly and release runs, since its failures come from Codex releases rather than from a pull request.
A browser failure on Windows in a file the pull request did not touch, or a failed whole-app check, therefore can show first on `main` or in the nightly run, which `Report main failures` records like any failure on `main`.
Leave out the same files locally with `--skip browser`, `--skip ui-sweep`, or both, and keep some of them with `--keep`, as in `node scripts/test-shard.mjs --shard 2/8 --skip browser,ui-sweep --keep my-page-browser.test.mjs --list`.
When `CI` or `Mac checks` fails on `main`, after a push or in the nightly run, the `Report main failures` workflow comments on the open issue labelled `ci-main-failure` with each failed test and its error, and opens that issue when none is open.
Close that issue once main is stable again.
A test that fails and then passes on a re-run of the same commit leaves no failed check behind, so the `Flaky test log` workflow records it.
Every six hours it rewrites the open issue labelled `ci-flaky-tests` with each test that failed in a `CI` attempt during the last seven days on a commit that later passed `CI`, and it opens a `bug` labelled `ci-flaky-test` for a test that flaked at least twice.
Run it by hand with `node scripts/flake-log.mjs --days 7 --dry-run`, which prints the issue body instead of writing it.
A test file that the durations do not list counts as a median file, so a new file needs no update to run.
Run one shard locally the way CI does, or list its files:

```bash
PRISM_REQUIRE_BROWSER=1 node scripts/test-shard.mjs --shard 2/4 -- --test-timeout=1200000
node scripts/test-shard.mjs --shard 2/4 --list
```

A test file that asserts a wall-clock bound of the app, such as a file opening within 500 milliseconds, runs in no shard.
CI's `Timing tests` jobs run those files one at a time on Linux and Windows, with no other test beside them, because a busy runner would count its other work toward the bound.
Name such a file in `TIMING_FILES` in `scripts/test-shard.mjs`, and run them locally the way CI does:

```bash
PRISM_REQUIRE_BROWSER=1 node scripts/test-shard.mjs --timing -- --test-timeout=1200000
```

A test file that needs the desktop app's toolchain runs in no shard either.
CI's `Desktop tests (Linux)` job, `desktop-tests` in `validate.yml`, builds `dist/`, installs Playwright's WebKit, the Rust toolchain, the Tauri CLI, and the GTK and WebKitGTK development packages, and runs only those files, and `ci-gate` waits for it.
One of them opens every place of the review app in WebKit, the web view that the desktop window uses on macOS and Linux, and another builds the `.deb` and checks the server inside.
Name such a file in `DESKTOP_FILES` in `scripts/test-shard.mjs`, in the same change as the code it tests.
The job sets `PRISM_REQUIRE_DESKTOP=1`, under which a missing browser or toolchain fails the run instead of skipping its tests.
Run the desktop files locally the way CI does; on macOS and Windows leave out `--with-deps`:

```bash
npm install -g playwright@1.63.0
npx playwright install --with-deps webkit
npm ci --prefix desktop --ignore-scripts
PRISM_REQUIRE_DESKTOP=1 node scripts/test-shard.mjs --desktop -- --test-timeout=2400000
node scripts/test-shard.mjs --desktop --list
```

While you change the desktop shell's crate, `cargo test --manifest-path desktop/Cargo.toml` runs its own tests, which need only the Rust toolchain.

### Checks on a real Mac

Most of CI runs on Linux and Windows, because GitHub is often short of Apple silicon Macs and cancels a job that gets none within about 15 minutes.
`Mac checks` (`mac-checks.yml`) tests the native runtime on a Mac, builds the desktop app there, opens it from its `.dmg`, reads the review app's first page in its window, and asks it to quit.
It runs on an Intel Mac for a pull request that changes the desktop app or the native runtime, and on an Apple silicon Mac every night on `main`.
Its `desktop-mac-screenshot` artifact shows that window.
A release adds one Apple silicon and one Intel job, which [Cutting a release](#cutting-a-release) describes.
No check clicks the app's menu bar item or its notifications, or logs out of the Mac, so try those by hand when you change them.

The committed tables are the fallback, so refresh them now and then: record the durations with a full run on that system and commit the rewritten file.
The run writes the table of the system it runs on: run the first command on Linux, and the second on Windows, with the concurrency that CI uses there.

```bash
PRISM_REQUIRE_BROWSER=1 node scripts/test-shard.mjs --record
PRISM_REQUIRE_BROWSER=1 node scripts/test-shard.mjs --record -- --test-concurrency=2
```

### Waiting in tests

A test waits for the event or state it checks, never for a fixed time, because a CI runner, a Windows one above all, can be several times slower than a developer machine and uneven from one run to the next.
`test/server/fixtures/wait.mjs` holds the helpers:

- `settled(read, expected)` reads until the value is the expected one, or a predicate accepts it, and returns the last reading after a generous ceiling, so the test's own assertion reports a real failure.
- `repainted(page)` waits for the page's fonts, its finite animations, and two drawn frames, after the test mounts or changes markup.
- `pause(ms, reason)` is the only fixed pause, for a check that something does not happen or a time the test itself is about, and its reason says why nothing can be awaited.

Prefer an event the code already gives, such as a locator's `waitFor`, a response, or a pushed event, and add one to the code where that is cheap.
`npm run check:test-waits` fails on `waitForTimeout` and on a fixed sleep directly followed by an assertion, and the `static-checks` job runs it.
It also counts every other sleep in `test/`, such as a file's own `delay` helper or a Promise around `setTimeout`, against `scripts/test-waits-known.json`.
A file may not gain a sleep over its known number.
When a change removes one, `npm run check:test-waits -- --update` lowers the number, and the check fails until it does, so the list only shrinks.

### Cleaning up after tests

A test that starts a server, a browser, or a child process stops it before the folders it works in are removed, because Windows refuses to remove a folder that a running process works in or holds open.
`test/server/fixtures/teardown.mjs` holds the helpers:

- `defer(context, step)` runs a cleanup step after the test, the last one given first, like a stack.
- `removeLast(context, folder)` removes a folder that the test made only after every deferred step has run, and retries a file that Windows holds a moment longer.

Give every temporary folder to `removeLast` rather than to `defer` or an after hook, so its removal never depends on the order in which the test made the folder and started the processes.

### Starting Git

Server code starts Git only through `execGit`, `execGitAsync`, or `spawnGit` in `src/server/git.mts`, and a test fails on any other start of Git.
The module answers a command that only reads objects, such as `cat-file blob`, `cat-file -s`, `rev-parse --verify`, or a `cat-file --batch` listing, from one `cat-file` process that stays open for the repository.
So a read for each record or file costs one message to that process instead of one new process.
A new process takes several milliseconds, and on Windows far longer.
Every other command starts its own process, so prefer one batched command, such as `diff-tree --stdin`, over one command for each item.
Windows refuses to remove or rename a folder that a running process holds, so there a reader answers only the reads made in one turn of the event loop and exits before it returns their answers.

### Reading and writing the store

Server code reads and writes the files of a record store's clone only through the store read layer, `storeReads(base)` in `src/server/workflow/store-reads.mts`.
The layer keeps, in memory only, a revision of each store, the bytes and versions of the files it read, the folder checks on their paths, and values derived from them.
Every Prism process on the machine shares the clone, so the revision also moves when another process writes there or syncs it: each `write`, `remove`, and `changed` replaces a write token outside the store, and the layer compares a stamp of that token and of the store's HEAD at most once per read scope, by `lstat` alone, before it answers.
`current()` answers the revision after that check, and a HEAD that another process moved drops the entries of the paths Git lists as changed since the HEAD the layer last saw, or every entry when Git cannot list them.
The layer reads the commit that HEAD names from the branch's loose ref file, through the same bounded read that it uses for Git's `HEAD` file: a regular file of at most 4096 bytes, opened without following a link or blocking, and taken only when it holds one object id of 40 or 64 lowercase hexadecimal characters.
It asks Git for HEAD only when the branch's ref is packed or kept in a reftable, when that file is anything else, or when HEAD is detached.
`file(relative, max)` answers a file it already read without opening it again, while a look at the file itself, which never follows a link, finds the file it read, and gives each caller a copy of the bytes.
`write(relative, bytes)` and `remove(relative)` change a file and move the store to a new revision, and `changed(relatives)` does the same for a change made another way.
An atomic write through `writeAtomically` to a file of a known store, and each sync that moves the store's HEAD, tell the layer the paths that changed, and a sync whose changes Git cannot list drops everything the layer kept of that store.
Preparing a clone for syncing at a process's first record access, by its line-ending migration and its adoption, moves no HEAD, so it tells the layer only the paths it rewrote or removed, and the layer keeps every other entry and the HEAD it last saw.
`derived(key, compute)` keeps one value per key per revision, so a scan or parse over many store files, such as a note or link scan, runs once until the next write or sync.
Put every input of a derived value that does not come from the store, such as the checkout's configured paths, into its key.
`shared(key, compute)` gives identical computations in flight one result, and the review server shares identical GET requests through it.
A hand edit of a file in the clone shows after the next sync that changes the file, or after the server restarts.
Git's own data under `.git/` and the sync's state under `.prism-sync/` stay outside the layer, and so does the Git work of `src/server/workflow/record-store-sync.mts`.
`npm run check:store-access` keeps code from reading the store around the layer, and the `static-checks` job runs it.
It scans the `.mts` files under `src/server`, leaving out `store-reads.mts` and `record-store-sync.mts`.
In `record-store.mts`, in `store-artifacts.mts`, and in each module that imports `recordStoreOf`, `seenScopes`, `storeSyncBase`, `resolveRecordFile`, `resolveArtifactFile`, `resolveStatusFile`, `resolveLedgerFile`, or `statusFileResolver`, it counts each call of a function imported from `node:fs` or `node:fs/promises`, leaving out comments and string literals.
`scripts/store-access-known.json` maps each module that still makes such calls to its known count.
A module that is not in the list fails with one `<path>:<line>: <function>` line per call, and a module above its count fails with `<path>: <n> store file calls, <known> known`.
A module below its count fails too, until `npm run check:store-access -- --update` lowers the count, and `--update` never raises one, so the list only shrinks.
`--root <dir>` checks another source tree against its own `scripts/store-access-known.json`.

### Store read performance

`npm run check:store-read-performance` measures the personal server's store read budgets, and `npm test` never runs it, because it takes minutes.
It generates a synced store of 5,000 files, 2,000 of them run records, on one clone of a local remote, and runs the personal server in a child process on a second clone, counting the store files the server opens.
While a review page polls as an open tab does, the first clone changes a slice document and records a run each sync interval, and both clones sync.
It measures these budgets:

| Budget | Limit | What it measures |
| --- | --- | --- |
| `idle-cpu-percent` | 5 | The server's CPU use, in percent of one core, over the whole idle window. |
| `warm-page-ms` | 1000 | An item page while no sync has changed records since the last page. |
| `synced-page-ms` | 3000 | The first item page after a sync that changed records. |
| `warm-action-ms` | 1000 | An approval answer while no sync has changed records since the last page. |
| `synced-action-ms` | 3000 | The first approval answer after a sync that changed records. |
| `sync-file-reads` | 0 | The store files that the page right after a sync opens beyond those the sync changed, the most of any run. |

Each time is the median of its runs.
The check prints one `<name> measured <value> budget <limit> ok` or `... over` line per budget, then `over budget: <names>` and exits 1 when a value is above its budget, and exits 2 when it cannot measure.
When `GITHUB_STEP_SUMMARY` names a file, it appends a table of the budgets and one of every run's measurements.

Run it by hand with smaller sizes and shorter windows while you work, and with a budget file of your own to try a limit:

```bash
npm run check:store-read-performance -- --files 500 --run-records 200 --idle-seconds 20 --sync-seconds 5 --runs 3
npm run check:store-read-performance -- --budgets '{"warm-page-ms": 500}'
npm run check:store-read-performance -- --print-defaults
```

`--budgets` takes a JSON object, or a file that holds one, and overrides the default budgets by name.
The `Store read performance` workflow, `.github/workflows/store-read-performance.yml`, runs the check daily and when a maintainer starts it from the Actions tab, and no push or pull request runs it.
A failed scheduled run opens the one open issue labelled `store-read-performance`, or comments on it, naming each passed budget with its measured value and linking the run.

### Review app design values

Every design value of the review app, such as a color, size, radius, shadow, blur, layer, font, or motion duration, lives in `src/server/review/public/kit/tokens.css`.
Every other stylesheet, element, and script of the review app reads these `--prism-*` custom properties and declares no raw value of its own.
A theme is one rule under `[data-theme="<name>"]` that gives a value to every semantic token, the `--prism-color-*` and `--prism-shadow-*` properties and `--prism-gradient-canvas`.
The shipped `light` and `dark` themes declare the same set of names, and light is also the `:root` default.
Compact sizes sit on `:root`, and `[data-density="comfortable"]` raises them.
To change a shade, change it in both themes when both need it, and keep the contrast pairs that `test/server/review-kit-tokens.test.mjs` checks.
The fonts, Geist and Geist Mono under the SIL Open Font License, ship in `kit/fonts/` and load from the review app, never from another host.
The review app stores the user's theme and density in `review-preferences.json` in the review app folder, so the choice survives a restart on another port.

The kit's elements live in `src/server/review/public/kit/elements/`, one `prism-<name>.ts` per element, and `kit/kit.ts` lists them in `KIT_ELEMENTS` and defines them.
An element that renders in shadow DOM names its stylesheets in a static `styles` list, such as `prism-button.css` beside it, and the kit fetches each one once and adopts it in every shadow root.
An element that renders in light DOM is styled in `kit/kit.css`.
The review page loads `kit/tokens.css`, `kit/kit.css`, and then one stylesheet per area under `styles/`: `shell.css` for the shell and its panels, `actions.css` for action lists such as Initiative settings, `workflow-views.css` for the workflow screens, and `record-views.css` for records, documents, and diagrams.
A screen's own rules go in its area stylesheet, read only tokens, and lay out kit elements rather than restyle them.
Each element class also carries a static `tag` and a static `catalog` of its purpose, options, states, and keys.
The component catalog at `<review URL>/kit/catalog` shows one entry per element from that `catalog`, with a live specimen per state from `SPECIMENS` in `kit/catalog.ts`, plus long text and an unbroken name.
To add an element, add its file, list it in `KIT_ELEMENTS`, and add its specimens to `SPECIMENS`.
The **About Prism** section of the review page's **Settings**, which the gear at the start of the status bar opens, links to the catalog.

The kit guard names each raw design value and each control styled or written around the kit:

```bash
node scripts/review-kit/kit-guard.mjs
```

It checks every stylesheet, script, and page under `src/server/review/public/` and prints `<file>:<line>: <rule> <value>` for each finding.
The `raw-value` rule names a color, size, layer, or time literal outside `kit/tokens.css` and `kit/plantuml-defaults.ts`.
The `control-style` rule names a stylesheet selector outside `kit/` that styles a native control, a control role, a `prism-` element, or a class named like a control.
The `native-control` rule names a native control, a control role, or a `title` attribute written in a script or page outside `kit/`, also when a script sets the role or the title from code.
Every screen is on the kit, so the guard finds nothing, and `test/server/review-kit-everywhere.test.mjs` fails on any new finding.

Run a local human review from the repository root:

```bash
node dist/server/cli.mjs review
```

To try the entity-first review browser, run `node scripts/review-demo/seed.mjs` and start the review command it prints.
That command starts the review app with a `PATH` from `scripts/hostless-path.mjs`, which holds no real Claude Code or Codex, because Prism launches a headless session by itself for each format migration run, and the demo holds a nonconforming file.
The review demo scripts and the test command use the same `PATH`.
The seed builds a temporary project whose roadmap, initiative records, verification run, review ledger, coordination state, recorded user gates, and evidence come from the real MCP tools.
The project is a Git repository, so the browser also lists its source files.
The browser opens on Attention, which lists the recorded user gates, and the rail's Work place groups the initiatives being worked on by state, lists a few unfinished slices of each, and expands an initiative whose page or slice is open or that has a slice in progress or claimed.
Answering a gate on Attention records the answer in the initiative's coordination state, and the `deliver-gate-answers` prompt hook passes each answered gate to the agent once, with the next user message, after which Prism closes the gate as taken by that session.
The same hook runs when a session resumes and lists every open gate, so the resumed agent waits on its unanswered gates again.
In Claude Code the `wait_for_user_gate` tool also returns the answer: Claude Code moves the call to the background after about two minutes (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`), its result wakes the idle session, and progress notifications every minute keep the stdio idle window (`CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`) from cancelling it.
In Codex, which does not move tool calls to the background, a call that carries the Codex session id in its `_meta` records a wait request in the review app folder and returns `deferred`, and the `wait-for-gate-answers` Stop hook of that session takes the request and waits up to 55 minutes, then blocks the stop with the answers so the turn continues.
Each agent of a Codex session keeps its own request, so a sub-agent's wait never replaces the orchestrator's, and the same hook on `SubagentStop` continues a sub-agent's turn with the answers to its own wait.
While a session has a user gate or an approval gate that it asked and nobody answered, the `keep-questions-in-gates` hook refuses that session's host question tool, `AskUserQuestion` in Claude Code and `request_user_input` in Codex, and names the open gates, because an answer in the conversation does not answer the gate and an answer in the review app does not end the host question.
The review page's write session is the credential for recording an answer: only a tab that Prism opened, with a one-time grant in its URL fragment, takes one, so a tab opened from a review URL that an agent printed can read but not answer.
The demo's `prism review` command opens such a tab, and the session URL alone grants read access only.
One shipped initiative record is written directly, because its completion gate needs accepted reviews that the offline demo cannot produce.

`node scripts/review-demo/seed-stress.mjs` builds an edge-case project with unbroken long names, long text, many records, a deep slice tree, and unreadable records.
After a UI change, run the kit guard, open the component catalog for each element you touched, and check the browser layout:

```bash
node scripts/review-demo/layout-check.mjs
```

The check opens every page of the demo, edge-case, and an empty project at phone, tablet, laptop, and wide window sizes, plus the menus, palette, and maximized views.
It fails on content that escapes its container, a page that scrolls the whole window, a control cut off by its container, and browser errors.
It also checks the component catalog of the empty project at each viewport and theme, and prints each catalog problem as `catalog <entry>: <problem> at <viewport> (<width>px), <theme>`.
`--catalog <url>` checks only the catalog at that URL.
`--viewports`, `--themes`, and `--screenshots <directory>` widen the run or keep screenshots for a visual pass.
Playwright is not a repository dependency, so the check uses an installed copy.
Run it with `--themes light,dark` before you finish a UI change.

CI runs the layout check and the places comparison in the light theme only, and compares only the places' colors in the dark theme, at 1440 pixels.
The dark theme changes only colors and shadows, which `test/server/review-kit-tokens.test.mjs` holds, so its layout is the light theme's, and the contrast tests check its colors.
The person or agent who changes a screen still checks it in both themes, as the [verify-ui skill](.claude/skills/verify-ui/SKILL.md) describes.

A change to a screen that the UI kit mockup shows is done only when the rendered screen matches the mockup, so compare them side by side:

```bash
node scripts/review-demo/mockup-compare.mjs --out /tmp/mockup-compare
```

It puts the demo app into the state of each mockup scene (Attention with a gate and Settings open, a slice with its diagram beside it, the command palette, the navigation drawer, and, beside the approved pictures of their mockups, the closed phone top bar from `scripts/review-demo/mockups/agent-activity/`, from the archive pictures in `scripts/review-demo/mockups/agent-session-archive/`, the roadmap with the agents menu open and the Agents page showing Archived with one session's details open, and, from the agent-facts pictures in `scripts/review-demo/mockups/agent-facts/`, the Agents page that names each agent by its own name and links its work item) and writes one picture per scene, width, theme, and density, the mockup on the left and the app on the right, with an `index.html` that shows them in pairs.
Its harness setup scenes, from `settings-harnesses` to `update-toast`, put the demo app beside the approved pictures in `scripts/review-demo/mockups/harness-setup/` of the Harnesses section, the Settings button advising a change, Settings opened by that advice, and the update toast, and answer the page's harness routes in the browser, so no harness program runs and no harness changes.
Its desktop app scenes, `desktop-settings`, `desktop-notify`, and `desktop-quit`, put the demo app beside the approved pictures in `scripts/review-demo/mockups/desktop-app/` of the Desktop app section of Settings, the Notifications row, and the quit dialog, and answer the routes of a server that the desktop app started in the browser, so no desktop app runs and nothing quits.
`--scenes`, `--widths`, `--themes`, and `--densities` narrow the run.
Read every pair: the layout check finds broken layouts, but only this comparison shows a screen that works and still looks nothing like the design.
Differences that come from the demo's data, or from mockup content that is deliberately out of scope, are expected; name them in the pull request.

The places mockup in `scripts/review-demo/mockups/review-app-places/mockup.html` has its own comparison, which measures each scene instead of only picturing it:

```bash
node scripts/review-demo/places-compare.mjs --out /tmp/places-compare
```

It renders each scene of the mockup and the demo app put into the same state, at the same window width and theme, in the compact density: Work on a slice, Attention, Attention filtered to review findings, Knowledge's Touched by my work, History on a superseded initiative, the Roadmap, the collapsed sidebar at 1440, 820, and 390 pixels, and the open drawer at 820 and 390 pixels.
For each scene, width, and theme it writes `<scene>-<width>-<theme>.png` with the mockup on the left, the app on the right, and the differences below them, `<scene>-<width>-<theme>.json` with both outlines and their differences, a `report.json` of every pair, and an `index.html` that shows each pair with its differences.
An outline reads the rail, the place head, the sidebar's groups with their fixed rows and the parts of their first row, the top bar's buttons, the trail's first crumb, the geometry of the rail, the heads, the sidebar, and the main island, and the colors of the rail, the sidebar, the current rail button, and the selected row.
A geometry value that differs by more than 2 pixels is a difference, and so is any other value that differs, except that the app may leave out a sidebar group that the mockup marks `data-optional`.
`--scenes`, `--widths`, `--themes`, and `--parts` narrow the run to comma-separated values, `--mockup <file>` reads another mockup, and `--app-mockup <file>` renders that mockup in place of the app, so the comparison can check itself.
It exits 0 when no pair differs, 1 when one does, after printing each difference, and 2 with a message for a missing `--out`, an unknown scene, part, width, or theme, an unreadable mockup, or no Playwright.
A slice that changes a screen that a scene shows is done only when its frozen tests run this comparison for its scenes and parts at 390, 820, and 1440 pixels, it passes, and the implementer has run it in both themes, looked at every pair it wrote, and names in the pull request each difference that the outline does not measure.

The Code place mockups in `scripts/review-demo/mockups/code-place/` have their own comparison, since the places demo registers no repository and so shows no Code place:

```bash
node scripts/review-demo/code-compare.mjs --out /tmp/code-compare
```

It builds its own Code demo workspace with `codePlaceWorkspace` from `test/server/fixtures/code-place.mjs`, the workspace that the Code place's frozen tests share: a record store that registers `api`, `infra`, `mobile`, and `web`, which Prism clones, and slices verified on pushed branches of `api`.
Building it takes about ten seconds, and it is removed when the comparison ends.
The claims of its verified slices last 30 minutes, which the comparison stays well within.
For each scene in `scenes.json`, `all` and `work-picked` at 1440 pixels in light and dark and `tree`, `file`, and `drawer` at 390 pixels in light, it injects the kit markup of `content.mjs` into that workspace's review app, with the short host name of this machine as the claim label, and puts the app's own Code page into the same state at the same window width and theme.
It writes `<scene>-<width>-<theme>.png` with the mockup on the left, the app on the right, and the differences below them, `<scene>-<width>-<theme>.json` with both outlines and their differences, a `report.json` of every pair, and an `index.html` that shows each pair beside its approved picture.
An outline reads the sidebar's headings and counts, its rows in order with their glyphs, labels, flags, avatars, and counts, the quiet note, the Files control and its choice, the scope line, the files tree's rows with depth, icon, label, flags, badges, and marks, the file head's name and component badges, the version chips with their labels, counts, and pressed state, the conflict notes, each code row's op, numbers, mark, and whether it is in conflict, the strip's marks in order without the box of the part in view, the back button, and the boxes of the sidebar, the tree pane, and the file pane.
A box that differs by more than 2 pixels is a difference, and so is any other value that differs.
`--scenes`, `--widths`, and `--themes` narrow the run to comma-separated values, and `--mockups <folder>` reads the scenes, pictures, and markup from another folder.
It exits 0 when no pair differs, 1 when one does, after printing each difference as `<scene> <width> <theme>: <difference>`, and 2 with a message for a missing `--out`, an unknown scene, width, or theme, unreadable mockups, or no Playwright.

With both manifests present the CLI validates the marketplace one.
To validate `plugin.json` in isolation, copy the plugin into a scratch directory without `marketplace.json` and validate that.

## Native semantic runtime

Server, hook, and native runtime modules use strict TypeScript in `.mts` files, which the build compiles to `.mjs` files of the same name under `dist/`.
Review app browser modules use strict TypeScript in `.ts` files, which the build compiles to `.js` files of the same name, with no syntax lowered.
Every module under `src/` is TypeScript, apart from installed packages and the stubs that stand in for them, and `test/server/typescript-sources.test.mjs` fails on a new JavaScript source.
The build checks that every TypeScript module type-checks before it writes anything, with the settings in `tsconfig.native.json`.
Tests and scripts import the built module under `dist/`, never a source under `src/`, because a TypeScript source has no runnable file there, and the same test fails on an import from `src/`.
Shared source unit, index, and worker message types live in `src/server/repository-intelligence/repository-unit-types.mts`.
Edit runtime sources under `src/`, then regenerate the complete runtime tree under `dist/`.
The build compiles TypeScript and copies the remaining JavaScript, browser assets, and runtime registries.
`dist/` is ignored, so commit only the sources.
CI builds `dist/` once in the `build-dist` job to share with downstream test and smoke jobs (and in the `static-checks` job), and each release package ships the generated JavaScript, so users do not need a TypeScript compiler.
CI shards also cache Playwright Chromium and install Playwright only when `scripts/test-shard.mjs --has-browser` reports that the shard will run browser tests.

```bash
npm ci --prefix src/native-runtime --ignore-scripts
npm ci --prefix scripts/native-build --ignore-scripts
npm run build:native
npm run check:native
node dist/native-runtime/patch-codegraph.mjs src/native-runtime/node_modules/@colbymchenry/codegraph-$(node -p "process.platform + '-' + process.arch")/lib/dist
npm run stage:native
node --liftoff-only --test test/native-runtime/*.test.mjs
node scripts/build-native-runtime.mjs
node scripts/native-build/smoke.mjs dist/native
node scripts/native-build/mcp-smoke.mjs dist/native
```

The freshness check, `npm run check:native`, verifies the complete output file set, contents, and executable permissions.
It rejects missing, changed, and obsolete output without changing files.
The runtime archive builder runs it, so an archive never packs stale output.
The dependency staging command copies installed helper dependencies into ignored `dist/native-runtime/node_modules`.
Run staging after installing or patching helper dependencies.
The build preserves staged dependencies and the ignored `dist/native` archive directory.
Tests and plugin launchers run the generated output.
The archive builder verifies generated files and copies pinned source dependencies without running installation scripts.
ONNX Runtime stays pinned to `1.22.0` because the `1.30.0` package omits the Intel macOS binding.
`sharp` is replaced by the stub in `src/native-runtime/stubs/sharp`, because Hugging Face Transformers requires it at load time but Prism never processes images, and the real package ships an LGPL image library.
`src/native-runtime/.npmrc` sets `install-links=true`, so npm copies the stub into `node_modules` instead of linking it, and the runtime archive contains a real directory.
The smoke tests run the packaged Node helper without external executables.
The MCP smoke test also checks native estimates, offline reuse, responsive discovery, and source changes.
Packing compiles nothing for a machine, so CI packs both macOS archives on Linux, from the packages that `npm ci --os=darwin --cpu=arm64` (or `x64`) installs, with `node scripts/build-native-runtime.mjs --platform darwin-arm64` (or `darwin-x64`).
The release workflow packs all five target platforms for the release pull request, tests the Linux and Windows ones, and publishes nothing then.
After the merge it rebuilds the bundles from the release tag and uploads them, with the pinned model files, as assets of that release.
Each release's package carries a manifest that names those assets, and its `modelMirror` points the runtime at the model files before it falls back to Hugging Face.
No separate runtime release, publication branch, or manual manifest copy is involved.
On `main`, `vendor/native-runtime/manifest.json` names the assets of the latest release, so development uses the latest released runtime.
An empty bundle manifest leaves semantic preparation unavailable and preserves lexical results.
Use a host-owned `PRISM_NATIVE_ASSET_MANIFEST` path for local archive tests.
Project files cannot select that manifest.

Before a release becomes stable, CI runs the package's default manifest on all five platforms, two of them Macs, against the public assets.
Those checks include semantic discovery, retained receipts, and managed-addition readiness without a manifest override.
Run `node scripts/native-build/mcp-smoke.mjs --default` to verify the manifest on `main` locally.

## Dependencies

Prism is licensed under Apache 2.0, and its code must stay combinable with closed-source code.
Agents follow the [`add-dependency`](.agents/skills/add-dependency/SKILL.md) skill before adding or upgrading any dependency, and people follow the same procedure.

A dependency ships when it reaches users: a runtime dependency of `src/` or `dist/`, anything under `vendor/`, anything in a native runtime archive, a model, a font, or copied code.
A development-only dependency, used only by tests, build scripts, linters, or CI, may carry any license that lets the project use it, except the ones marked not allowed.

| License | Shipped dependency |
|---|---|
| MIT, BSD-2-Clause, BSD-3-Clause, ISC, Apache-2.0, 0BSD, Unlicense, CC0-1.0, Zlib, BlueOak-1.0.0, Python-2.0 | Allowed |
| OFL-1.1 for fonts, CC-BY-4.0 for data and models | Allowed |
| LGPL-2.1, LGPL-3.0, MPL-2.0, EPL-2.0 | Only with the maintainer's approval, kept as a separate unmodified library that users can replace, never bundled or inlined |
| GPL, AGPL, SSPL, EUPL, CC-BY-SA, CC-BY-NC | Not allowed |
| BSL, Elastic License, Commons Clause, other source-available or non-commercial licenses | Not allowed |
| No license, unknown, or custom terms | Not allowed until the maintainer approves it |

A package with a choice of licenses, such as `(MIT OR GPL-3.0)`, is used under the allowed one.
`npm run check:licenses` enforces this table on every package in the npm lockfiles and every crate in the Cargo lockfiles, and CI runs it.
It treats every package that is not development-only as shipped, including optional platform packages.
[`scripts/dependency-licenses.json`](scripts/dependency-licenses.json) holds the exact lists the check uses, so change it together with this table.
Its `lockfiles` lists the npm lockfiles, and its `cargoLockfiles` lists the Cargo lockfiles, whose crates all count as shipped apart from the workspace's own.
A Cargo lockfile names no licenses, so the check takes each crate's license from [`scripts/cargo-licenses.json`](scripts/cargo-licenses.json) and fails on a crate that the file does not name.
After a change to a Cargo lockfile, record the licenses again, which needs `cargo`, and commit the file with the lockfile:

```bash
node scripts/check-dependency-licenses.mjs --record-cargo
```

An exception the maintainer approves goes under `approved` in `scripts/dependency-licenses.json`, keyed by package or crate name with the reason as its value.
A license the maintainer approves for every crate goes under `approvedLicenses`, keyed by its SPDX identifier.
Every shipped dependency keeps its license text and copyright notice in `THIRD_PARTY_NOTICES.md`, under `vendor/`, or in the license files the native runtime build or the desktop build collects.
The desktop build takes each crate's text from the crate, and fails on a crate that carries none until `desktop/licenses/` holds the text from its repository, unless the crate offers Apache-2.0.

### Approved exceptions

The maintainer approved these exceptions for the desktop app on 2026-12-09:

- The crates `cssparser`, `cssparser-macros`, `dtoa-short`, `selectors`, and `option-ext`, under MPL-2.0, which Tauri compiles into the app unmodified.
- The license `Unicode-3.0`, a permissive data license, for any crate.
- The GTK and WebKitGTK libraries, under LGPL, as separate, unmodified shared libraries that users can replace.
  The maintainer approved this one for an AppImage, and no download uses it while Linux ships the `.deb` alone.

## Writing skills

- **Read the SDM documents first.** Before editing a skill, read [the Skill Definition Markdown standard](docs/skill-language.md) and [its validation behavior](docs/skill-language-validation.md).
- **Run SDM validation after each skill edit.** Run `npm run validate:sdm` and resolve every reported warning.
- **Frontmatter `description` is the trigger.** It is what Claude matches against when deciding whether to load the skill, so it should say both what the skill does and when to use it.
  Prefer concrete trigger phrases over abstract summary.
- **Add `disable-model-invocation: true`** for skills that should only ever run when the user explicitly asks, rather than being auto-selected mid-task.
- **Add `agents/openai.yaml`** for the equivalent Codex invocation policy.
  Set `policy.allow_implicit_invocation: false` for explicit-only skills.
- **Use `argument-hint`** for skills that take a target, and quote the value in YAML when it starts with `[`.
- **Sibling references use portable names.**
  Say "run `write-adr`" and let each host use its supported invocation mechanism.
- **Do not name host tools in shared prompt behavior.**
  Describe the required capability and its fallback.
- **Every workflow skill reads `.prism/workflow.md` first.**
  All configured paths resolve from the project root.

## Benchmarking a change

The benchmark that compares plugin versions by the code their agents produce lives in the private `prism-research` repository, with the evidence behind Prism's design.
It stays out of this repository because every plugin install clones this repository onto the user's machine.
Hidden acceptance tests score each run, and a paired bootstrap over tasks decides whether a delta is real.
The harness loads a Prism checkout from `PRISM_REPO`, or from a sibling folder named `Prism` or `prism`.

Before you trust or publish a result:

1. Run `python3 bench/harness/bench.py selfcheck` in the research repository.
2. Compare arms with the same pinned model and at least 3 repetitions.
3. Quote the confidence interval, never the point delta alone.

The benchmark spends real API money on real runs.
Use `--mock` to test the pipeline itself for free.

## Versioning

Semantic versioning.
Because skills are prompts rather than code, the levels map to workflow behavior:

- **MAJOR** - a skill is removed or renamed, or its contract with the user changes in a way that breaks existing project setups: config keys, artifact paths, or the format of files a prior version wrote.
- **MINOR** - a new skill, a new capability inside an existing skill, or a new optional config key.
- **PATCH** - wording, clarity, and correctness fixes that leave the workflow's shape and artifacts unchanged.

While the version is below `1.0.0`, those levels are shifted down one: a breaking change bumps the minor, not the major.
This is release-please's `bump-minor-pre-major` setting, and it keeps the plugin in `0.x` while the workflow's shape is still moving.
Reaching `1.0.0` should be a deliberate decision that the skill set and its artifacts are stable, not the automatic consequence of the first breaking change.

`version` lives in both native plugin manifests because both hosts require it.
Release-please owns both values and updates them together.
CI rejects version drift between the manifests.
Do not put a version in either marketplace entry.

Users only receive an update when that string changes, so a shipped fix needs a version bump to reach anyone.

## Commit messages

Releases are generated from commit messages, so the prefix on a commit decides whether that change ever reaches users.
Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `refactor:`, `style:`, `chore:`.
Mark a breaking change with `!` after the type, as in `feat!:`, or a `BREAKING CHANGE:` footer.

**Any commit that changes a file under `skills/` is `feat:` or `fix:`, never `docs:`.**
A skill is a prompt, so editing its wording changes what the plugin does.
`docs:` is reserved for `README.md` and `CONTRIBUTING.md`, the files that describe the plugin without being part of it.
Getting this wrong is silent: a behavior change committed as `docs:` produces no version bump, so it never reaches anyone who installed the plugin.

## Linking issues

Write `Closes #N` in the pull request description for each issue the pull request fully resolves, one per line, so GitHub closes the issue when the pull request merges into `main`.
Write `Refs #N` for an issue the pull request only partly addresses, and say what remains.
GitHub closes issues only for pull requests that merge into the default branch, so a pull request stacked on another branch closes nothing when it merges into that branch.
Carry its `Closes` lines into the pull request that reaches `main`.

## Merging pull requests

Squash-merge every pull request into `main`, and never merge it with a merge commit.
GitHub copies the pull request title into the body of a merge commit, so release-please reads both the merge commit and the branch commit with the same subject and lists the change twice in `CHANGELOG.md`.
The squash commit's subject is the pull request title, so write that title as a Conventional Commit.
Release-please also reads each Conventional Commit line in the squash commit's body as its own entry, so keep only the lines that name separate changes worth listing.

## Previewing a pull request

Label a pull request of this repository `preview` to get a package of its head that installs beside the stable plugin.
The `Preview` workflow builds the package with the release's own script, names it `<latest release>-pr.<number>.<build>`, and commits it to the branch `preview/pr-<number>`, which every push to the pull request moves.
Its catalog is named `prism-preview`, so the plugin installs as `prism@prism-preview`, and its `channel.json` names the channel, pull request, and build.
A pull request that changes the native runtime also gets its bundles on a prerelease tagged `preview-pr-<number>-<build>`; any other preview uses the bundles of the latest release.
The workflow installs the preview from GitHub in Claude Code and Codex, then sets the `Preview` commit status on the head to its version and commit.
Closing the pull request deletes the branch and its prereleases.
Pull requests from forks get no preview, because their token cannot write to this repository.
Switch to a preview with `node <stable Prism>/dist/server/cli.mjs channel pr <number>` and back with `channel stable`, which keep a preview's server and store clones apart from the stable plugin's, rather than installing `prism@prism-preview` by hand.

## Cutting a release

Releases are automated with [release-please](https://github.com/googleapis/release-please).
On each push to `main`, it opens or updates a release pull request.
The pull request updates both native manifest versions and writes the `CHANGELOG.md` section.
Release-please computes the next version from commits since the last release.
It rebuilds the pull request on every push, so the pull request always contains `main`'s tip.

`CHANGELOG.md` is generated from commit messages, so do not edit it by hand.
Anything you want to appear there belongs in a commit subject.

The `Release readiness` status checks the pull request and publishes nothing.
It refuses a version that is already tagged and a branch that does not contain `main`'s tip.
It packs the runtime of all five platforms, tests it on Linux and Windows, and runs package validation.
It builds the release package and installs it in Claude Code and Codex through a catalog pinned to it, served from a local repository in place of GitHub.
Wait for `Release readiness` to pass before you merge the release pull request.
Release-please computes the version from commit prefixes, so the proposed version needs a review.
Check that the proposed bump matches the actual behavior change before merging.

Users install a package, not this repository.
A package holds only what runs: both manifests, the marketplace files, the MCP definitions, `skills/`, `hooks/`, `dist/`, `vendor/`, `assets/`, the README, the license and notices, and the changelog.
Its root also holds `server-release.json`, which the package build writes from `src/server/server-release.mts` for the tag `v<version>` alone, and which says that the copy is a published release, the store format it writes, and the Node.js and desktop app it needs.
Raise a number in that module in the same change that needs it, because an installed release reads the file of a newer one before it runs that release's code.
Each package is one commit on the `package` line, whose history holds only packages, and its tag is `prism--v<version>`.
Both catalog entries on `main` pin the package tag and its commit, so a push to `main` changes nothing that users install.

After the merge, the release workflow publishes in this order, and each step runs only when the steps before it passed:

1. Release-please tags the merge commit `v<version>` and creates a draft GitHub Release.
2. CI validates the tagged commit, rebuilds the runtime bundles of all five platforms from it, and uploads them and the model files to the draft.
3. CI builds the package with a runtime manifest that names those assets, commits it to the `package` line, and tags it.
4. On Linux and Windows, CI installs the package from GitHub in Claude Code and Codex through a catalog pinned to it and calls a Prism tool through each host.
5. CI makes the Release a prerelease, which makes its assets public without making it the latest Release, and runs the package's default runtime from them on all five platforms.
   The two Macs, one with Apple silicon and one with Intel, also install the package in both hosts and test the runtime here, so a fault that only a Mac shows appears at this step.
6. CI makes the Release stable and latest.
7. CI commits `chore: install <version>` to `main`, which pins both catalog entries to the package and sets `main`'s runtime manifest to the release's.

The Release becomes stable before the pin commit, because that commit starts release-please, which does not count a prerelease as a release.
Release runs queue rather than overlap, so a push during a release is planned only after the release is stable.
Users receive the version only at step 7: Claude Code because the version string changes, and Codex at its next `codex plugin marketplace upgrade`, because the catalog changes.

If a step fails because of a flaky runner, rerun the failed jobs.
A rerun uses the workflow and scripts of the tagged commit, so it cannot pick up a fix.
To ship a fix, recover the version instead:

1. Delete the draft or prerelease and its `v<version>` tag, and delete the `prism--v<version>` tag if step 3 created it.
2. Revert the release commit on `main`.
3. Merge the fix, and release-please opens the release pull request again for the same version.

Nobody has the version until step 7, so recovery affects no user.
A failed attempt can leave an untagged commit on the `package` line, which is harmless.

To override the computed version, add a `Release-As: 1.0.0` footer to a commit on `main`.

### Release workflow setup

The release workflow authenticates with a `RELEASE_PLEASE_TOKEN` repository secret, a fine-grained personal access token scoped to this repository with **Contents** and **Pull requests** set to read/write.
It lets the release pull request trigger normal pull request workflows, and it pushes the package line, the package tag, and the pin commit.
A push with the token also starts the release workflow, so release-please runs after the pin commit and finds nothing to release.

If that secret is missing, the workflow falls back to `GITHUB_TOKEN`.
That fallback only works when **Allow GitHub Actions to create and approve pull requests** is enabled under Settings, Actions, General, Workflow permissions.
With neither in place the job fails with `GitHub Actions is not permitted to create or approve pull requests`.
A pin commit pushed with `GITHUB_TOKEN` starts no workflow, so the release pull request for later commits appears at the next push.
The release workflow also invokes package validation directly, so token fallback does not bypass those checks.
The workflow uses its scoped `GITHUB_TOKEN` to report the `Release readiness` status and to change the Release.
