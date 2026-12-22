---
title: Providers and concept search
description: "Choose repository intelligence providers, search for reusable concepts, handle incomplete structure, and prepare external indexes."
---

# Providers and concept search

Prism can plan repository context and compare that plan with the capacity of a target implementation session.

## Choose a repository provider

Use `list_repository_intelligence_providers` to inspect the registered native, CodeGraph, and CodeNib providers for one project.
Discovery is read-only and never creates or updates an external index.
The native provider reports semantic search, hybrid ranking, and the symbol graph when its runtime supports the platform, because search prepares the index on first use.
`native.status` gives the preparation state, and `native.diagnostics` holds the first 20 of `native.totalDiagnostics` diagnostics.

| Provider | Role | Numeric `FIT` |
|---|---|---|
| Native | Bundled local semantic, lexical, code, and document analysis with verified source | Yes, when all required evidence is complete |
| CodeGraph | Adds lexical and typed structural evidence from an existing index | No |
| CodeNib | Adds hybrid semantic, lexical, and graph evidence | Yes, when all required evidence is complete |

Use `provider: auto` with `plan_repository_context` for normal operation.
Automatic selection prepares bundled native analysis without invoking external indexers.
The first analysis downloads pinned runtime and model assets, then inference runs locally.
Both come from Prism's GitHub release, so a restricted network, such as a cloud session, needs to allow only `github.com`.
When a release does not mirror the model, Prism downloads it from `huggingface.co`.
Downloads use the `HTTPS_PROXY` and `NO_PROXY` environment variables when the MCP server runs on Node 22.21 or later.
The default manifest contains published archives for all five supported platforms.
Prism verifies each downloaded archive against its pinned size and hash.
Subsequent analysis works offline when those verified assets remain cached.
Prism uses external evidence only after the adapter binds it to the same normalized source snapshot identity as native.
For CodeNib, this binding requires the same canonical project root, verified CodeNib source access, the same concrete commit, and a fresh complete native snapshot after CodeNib verifies its manifest.
CodeNib and native can use different private fingerprint schemes, so Prism does not compare those raw fingerprints.
Use `provider: native` to avoid every external executable.
Use `provider: codegraph` or `provider: codenib` when that exact contributor is required.
An unavailable explicit provider fails visibly instead of selecting another external provider.

```json
{
  "projectRoot": "/absolute/project",
  "provider": "auto",
  "task": "Add request validation.",
  "hints": {
    "files": ["src/service.mjs"],
    "symbols": ["handleRequest"],
    "concepts": ["validation policy"],
    "expectedModifiedFiles": ["src/service.mjs"]
  }
}
```

The native provider searches Git-tracked and nonignored text files when Git is available.
It uses a bounded filesystem scan outside Git repositories.
It records symbolic-link values within the native scan limits for freshness checks without following targets or exposing links as searchable source.
An enumerated path that is neither a regular file nor a symbolic link, such as a Git submodule path, makes the native scan incomplete.
An unsafe, aliased, or colliding Git path also makes the native scan incomplete.
Prism verifies the whole native snapshot before it returns a plan, so a change to an unselected source file also rejects the plan.
Native plans can support numeric `FIT` when semantic retrieval, applicable structure, source freshness, hints, and source ranges are complete.

CodeGraph requires an executable version greater than or equal to `1.6.0` and less than `1.7.0`.
CodeGraph also requires a complete current `.codegraph` index for the exact project root.
Prism uses CodeGraph lexical and symbol-graph evidence but does not claim that CodeGraph provides embedding-based semantic search.
Therefore, CodeGraph improves discovery but cannot support a numeric `FIT` result under the current policy.
Explicit CodeGraph selection never runs initialization, synchronization, or indexing commands against the external index.
Bundled native analysis runs the SDK against a private snapshot mirror and leaves the project's `.codegraph` and CodeNib indexes unchanged.
Prism caps CodeGraph context nodes, edges, entry points, and explicit symbol matches.
Evidence that reaches a cap without an affirmative completeness signal cannot support a numeric estimate.

CodeNib `0.2.3` remains optional and supplies hybrid and graph evidence when its required views and verified source are available.
Prism rejects a different CodeNib executable identity or version.
Native still supplies the final source rendered for token accounting.
Prism rejects unsafe external source paths and applies its own limits when CodeNib returns more search or hint-resolution results than requested.
Prism rejects POSIX absolute paths, Windows drive paths, Windows drive-relative paths, UNC paths, traversal paths, and paths outside the canonical project root.
CodeNib graph evidence cannot support a numeric estimate when seed or node limits bound it, when CodeNib reports a graph note or error, or when a graph source range remains incomplete.
Any caller concept that no contributor resolves prevents a numeric estimate.
When provider reads expand into overlapping ranges, Prism merges the ranges and counts the final merged rendering once.

## Search for reusable concepts

Before changing targets, call `capture_repository_snapshot` or reuse the caller's original baseline.
For before-change reuse searches, pass the returned `snapshotId` from the first `search_repository_concepts` request:

```json
{
  "projectRoot": "/absolute/project",
  "snapshotId": "<retained snapshot ID>",
  "query": "retry temporary network failures within a total deadline",
  "filters": {"domains": ["code", "configuration"]},
  "limit": 10
}
```

Domains are `code`, `instruction`, `documentation`, and `configuration`.
Optional path and kind filters restrict the candidate set.
Preparation still scans the eligible snapshot before applying these result filters.
Search defaults to ten results and permits at most fifty.
Each result is one source unit, for example a function, a class, a Markdown section, a paragraph, or a configuration key.
Each result identifies its path, selector, source range, source hash, and bounded excerpt.
The excerpt always comes from the source text.
Each result also gives its `ancestry`, the names of its containing classes or sections from the outermost one.
A class, a section, or a configuration object is an `outline` result that lists its members, and each member is also a separate result.
A unit longer than the model limit is split into `part` results, and its `parts` field gives their number.
The `tokens` field gives the size of the complete unit, so a large value can show a refactoring candidate.
When two or more results share a container, the search also returns that container with `groupedMembers`, directly after the one of those results that their index ranks first.
Lockfiles, generated output, vendored code, and minified files are not search candidates.
Cosine similarity, lexical score, fused rank, model identity, and index revision have distinct meanings.
Similarity does not establish conceptual equivalence or approve an addition.

## Language coverage and incomplete structure

Native code structure covers JavaScript, TypeScript, Python, Go, Rust, Java, C#, C, and C++ through the pinned SDK.
Markdown sections and rules, JSON keys, and YAML keys have source locations and typed containment or reference relationships.
Unsupported constructs, missing dependencies, malformed files, unresolved links, and denied configuration reads are disclosed as incomplete structure.
Relevant incomplete structure prevents a numeric fit estimate.
A call into a library, the platform, or another component no longer makes a code file uncovered, while the diagnostics still list every reference that did not resolve.
A code file stays uncovered when it did not parse, when another diagnostic names it, or when a reference it could not resolve could point inside the indexed source.
Such a reference is a relative import, one whose module name starts with `.` or `/`, or any other reference whose name after its last `.`, `::`, or `#` matches a unit of a code file in the same index.

## Snapshots, status, and errors

If preparation exceeds ten seconds, search and planning return `preparing` with a stable preparation ID.
Call `get_repository_intelligence_status` with `projectRoot` and optional `waitMs` up to 30000, then repeat the original request.
Concurrent requests share preparation.
A `preparing` response is unfinished discovery, not an empty search result.
Keep the original `snapshotId` through retries and edits so new code cannot appear as preexisting reuse evidence.
Use `discover_repository_intelligence` for native runtime, model, index, and coverage status without starting downloads or preparation.

For live-source searches and context planning, pass a returned `snapshot` as `expectedSnapshot` to bind the source fingerprint.
This fingerprint differs from a retained evidence `snapshotId`.
On `stale_snapshot` during live-source discovery, repeat the search against current source and reassess the candidates.
Before-change discovery keeps its retained baseline instead of replacing it with current source.
On `corrupt_asset`, replace the affected private cache from the pinned release and retry.
On `unsupported_runtime` or `preparation_failed`, inspect the status diagnostic and retry after correcting the platform or download problem.
Degraded analysis supplies lexical results and explicitly withholds semantic fit eligibility.

## Prepare an external provider

Prepare external indexes outside Prism because provider discovery never changes them.

For CodeNib, install the supported release and prepare the project:

```bash
python -m pip install "codenib[graph,mcp]==0.2.3"
codenib codegraph init /absolute/project
```

For CodeGraph, install a compatible `1.6.x` release and create or synchronize the project `.codegraph` index with CodeGraph.
Set `PRISM_CODEGRAPH_COMMAND` when the CodeGraph executable is not on `PATH`.
Set `CodeNib command` in `.prism/workflow.md` (or `repositoryIntelligence.codenibCommand` in `.prism/workflow.yaml`) when the CodeNib executable is not on the Prism MCP process `PATH`.
Set the project field to an absolute executable path without arguments, or use `n/a` to defer to the environment or default `PATH` lookup.
`PRISM_CODENIB_COMMAND` overrides the project field and may name a command on the Prism MCP process `PATH`.
The project field overrides the default `codenib` lookup when the environment variable is absent.
Prism reads this setting only from the workflow configuration under the requested project root and rejects a config file that resolves outside that root.

```markdown
## Repository intelligence
- CodeNib command: /absolute/path/to/codenib
```

Use `list_repository_intelligence_providers` to verify availability before planning.
For `not-installed`, fix the executable or command setting.
For `invalid-config`, set `CodeNib command` to an absolute executable path or `n/a`.
For `not-indexed`, `stale-index`, or `incomplete-index`, update the provider-owned index outside Prism.
For a snapshot mismatch, finish repository or index changes and retry planning.
