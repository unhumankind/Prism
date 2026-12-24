---
name: ci-workflows
description: Explain Prism's GitHub Actions workflow layout, job naming conventions, cross-file couplings, and verification checks. Use before creating, renaming, splitting, or editing any workflow under .github/workflows/ or any script or test that reads workflow or job names.
---

# CI workflows

Prism's automation lives in `.github/workflows/` and couples workflow names, filenames, and job IDs to release automation, failure reporting scripts, and tests.
Follow these conventions and check every coupled file whenever you change a workflow.

## Workflow map

| File | Workflow name | Trigger | Purpose |
|---|---|---|---|
| `.github/workflows/validate.yml` | `CI` | `pull_request`, push to `main`, daily cron, `workflow_call` | Build `dist/`, run test shards, timing tests, static checks, and host smoke tests |
| `.github/workflows/native-runtime.yml` | `Native runtime` | Native/runtime path changes on PR, `workflow_dispatch`, `workflow_call` | Build and test native semantic runtime bundles across five platforms |
| `.github/workflows/release.yml` | `Release` | Push to `main`, `workflow_dispatch` | Run release readiness checks and publish packages and release assets |
| `.github/workflows/preview.yml` | `Preview` | `pull_request` labeled `preview`, synchronize, reopened, closed | Build a same-repository pull request's preview package onto `preview/pr-<number>`, verify it installs in both hosts, report the `Preview` commit status, and delete the branch and `preview-pr-<number>-*` prereleases when the pull request closes |
| `.github/workflows/verify-package.yml` | `Verify release package` | `workflow_call` | Verify draft package installation and public release assets across five platforms, with macOS arm64 on two macOS versions |
| `.github/workflows/retry-release.yml` | `Retry stranded release` | `workflow_run` on `Release` for `main` | Run a `Release` run's cancelled jobs again when they got no hosted runner and nothing failed |
| `.github/workflows/contribution.yml` | `Contribution rules` | `pull_request_target` | Enforce DCO sign-off, ownership declaration, proposal link, and authorization |
| `.github/workflows/report-main-failure.yml` | `Report main failures` | `workflow_run` on `CI` for `main` | Comment on the open `ci-main-failure` issue when `CI` fails on push or schedule |
| `.github/workflows/flake-log.yml` | `Flaky test log` | Every 6 hours, `workflow_dispatch` | Rewrite `ci-flaky-tests` and file bugs for tests that failed then passed on the same commit |
| `.github/workflows/antigravity-canary.yml` | `Antigravity canary` | Daily cron, `workflow_dispatch` | Run optional live Antigravity host smoke check |
| `.github/workflows/store-read-performance.yml` | `Store read performance` | Daily cron, `workflow_dispatch` | Measure personal server store read budgets against threshold budgets |

## Main CI pipeline (`validate.yml`)

| Job ID | Display name | Role |
|---|---|---|
| `shard-durations` | `Load shard durations` | Downloads the latest `main` `CI` run durations artifact to balance shards |
| `test-selection` | `Select tests` | Computes skipped test categories for pull requests via `scripts/test-selection.mjs` |
| `build-dist` | `Build dist` | Compiles `dist/` once and uploads the `built-dist` artifact |
| `test-shards` | `Tests (Linux\|Windows, <shard>/<total>)` | Runs four Linux shards on Node 24 and eight Windows shards on Node 22 |
| `timing-tests` | `Timing tests (Linux\|Windows)` | Runs `TIMING_FILES` alone so concurrent shard work does not skew latency bounds |
| `static-checks` | `Static checks` | Builds `dist/` locally and checks manifests, SDM, licenses, test waits, store access, and scripts |
| `host-smoke` | `Host smoke (Linux\|Windows)` | Installs Claude Code and Codex, smoke-tests Codex packaging on Linux, and runs `node scripts/host-smoke.mjs claude codex` |
| `codex-latest-smoke` | `Codex latest smoke` | Tests a Codex model turn against `@openai/codex@latest` only on nightly and release runs |
| `store-compat` | `Store compatibility` | Runs `scripts/store-compat.mjs` `check-samples` and `cross-release` against the release `.claude-plugin/marketplace.json` pins, on every run with no condition |
| `ci-gate` | `CI gate` | Aggregates `build-dist`, `test-selection`, `static-checks`, `host-smoke`, `test-shards`, `timing-tests`, and `store-compat` for pull requests |

## Naming conventions

- Use lowercase kebab-case for job IDs (`test-shards`, `static-checks`, `host-smoke`, `ci-gate`).
- Give every job an explicit Sentence-case `name:` so Actions logs and checks never expose raw YAML keys.
- Use a single gate job (`ci-gate`) rather than multiple gate jobs or an OS-named gate like `windows`, because matrix jobs already group Linux and Windows runs together.
- Render human-readable OS labels (`Linux`, `Windows`, `macOS arm64`) in matrix `name:` fields instead of raw runner tags like `windows-2025`, and keep `Windows` and `macOS` intact so [`scripts/flake-log.mjs`](../../../scripts/flake-log.mjs) classifies systems accurately.
- Never put `${{ matrix.* }}` expressions inside `name:` on a job with a top-level `if:` condition like `codex-latest-smoke`, because GitHub displays unresolved `${{ ... }}` syntax when a pull request skips the job.
- Quote `name:` strings containing `: ` in multi-stage workflows such as `"Readiness: CI"` and `"Release: publish"` in [`.github/workflows/release.yml`](../../../.github/workflows/release.yml) so YAML does not parse them as mappings.

## Cross-file couplings

- `.github/workflows/validate.yml` keeps its filename even though its workflow `name:` is `CI`, because both `shard-durations` inside `validate.yml` and [`scripts/flake-log.mjs`](../../../scripts/flake-log.mjs) query `actions/workflows/validate.yml/runs`.
- Renaming the `CI` workflow `name:` requires updating `workflows: [CI]` in [`.github/workflows/report-main-failure.yml`](../../../.github/workflows/report-main-failure.yml), comments in `.github/workflows/flake-log.yml`, and prose in [`scripts/report-ci-failure.mjs`](../../../scripts/report-ci-failure.mjs), [`scripts/flake-log.mjs`](../../../scripts/flake-log.mjs), and [`CONTRIBUTING.md`](../../../CONTRIBUTING.md).
- Renaming `ci-gate`, `test-shards`, or `ci-gate`'s `needs:` requires updating [`test/server/review-ci-browser.test.mjs`](../../../test/server/review-ci-browser.test.mjs), while keeping the two `"clause 83: ..."` test titles unchanged because [`docs/plans/review-app-places/kept-tests.json`](../../../docs/plans/review-app-places/kept-tests.json) freezes them.
- Renaming the `Release` workflow requires updating `workflows: [Release]` in [`.github/workflows/retry-release.yml`](../../../.github/workflows/retry-release.yml).
- [`scripts/release-runners.mjs`](../../../scripts/release-runners.mjs) reads the names `verify-package.yml` gives its matrix jobs: `Verify (<phase>, ` selects a phase's jobs, and names that differ only in the number after `macOS` count as one platform.
- A job after `release-verify-draft` in `release.yml` needs its own `if:` that reads the verdict's `passed` output or the result of the job before it, because the default condition skips it when a macOS version got no runner.
- Updating contributor skills under `.agents/skills/` stays out of released plugin packages because [`scripts/release-package.mjs`](../../../scripts/release-package.mjs) packages `.agents/plugins` rather than `.agents`.
- Renaming `store-compat` or its `Store compatibility` name, or changing how it finds the pinned release or the `store-format` label, requires updating the frozen [`test/server/store-compat-ci.test.mjs`](../../../test/server/store-compat-ci.test.mjs) through a contract change.
- The `store-compat` job asks for `pull-requests: read`, so each `release.yml` job that calls `validate.yml` grants it too, because a reusable workflow's jobs may ask only for what the caller grants.
- The `Preview` commit status and the `preview/pr-<number>` branch are what the channel switch reads, and `scripts/host-smoke.mjs` installs `prism@<catalog name>`, so the preview's `prism-preview` catalog name in `scripts/release-package.mjs` and those names change together.
- Renaming `static-checks` or moving `npm run check:store-access` requires updating [`test/server/store-access-check.test.mjs`](../../../test/server/store-access-check.test.mjs).
- Renaming `Store read performance` or its scheduled-failure reporting step requires updating [`test/server/store-read-performance-check.test.mjs`](../../../test/server/store-read-performance-check.test.mjs).

## Verification

Run these checks after editing workflows, reporting scripts, or contributor skill packaging:

```bash
ruby -e 'require "yaml"; Dir[".github/workflows/*.yml"].each { |f| YAML.load_file(f) }'
PRISM_REQUIRE_BROWSER=1 node --test test/server/review-ci-browser.test.mjs test/server/review-places-kept-tests.test.mjs test/server/store-access-check.test.mjs test/server/store-read-performance-check.test.mjs
node --test scripts/*.test.mjs
claude plugin validate . --strict
```
