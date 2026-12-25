---
title: Native indexing and components
description: "Understand incremental builds, structure-first answers, per-component indexing, review browser build tracking, and runtime limits."
---

# Native indexing and components

## Incremental builds, saved embeddings, and stalls

An index build has no limit on its total duration, so a large repository finishes as long as its build keeps making progress.
A build makes progress when it reaches a new phase, moves its count, file, or item forward, or embeds more fragments.
A build that makes no progress for the stall period is stopped, and its index or component fails with the code `stalled`, which names the phase it stalled in:

```json
{"code": "stalled", "message": "The index build made no progress for 10 minutes during embedding.", "phase": "embedding", "recovery": "Repeat the call to resume the build from its saved work."}
```

The stall period is 10 minutes.
Set `PRISM_INDEX_STALL_MINUTES` to a whole number of minutes from 1 through 1440 to change it; Prism ignores any other value.
A search keeps its 30 minute limit and fails with `resource_limit` when it reaches it.

A build saves the embeddings it makes as it makes them, in a private embedding store beside the index.
A stall is not a native limit, so the next call that needs the index prepares it again.
That build, and any later build of the same index or component in any session that shares the storage, reuses every saved embedding of unchanged fragment text and embeds only the rest.
A build that failed or ended with its process keeps its saved embeddings the same way.

Each index, or each component's index, also keeps a private mirror of the files its builds read, beside the index in the same storage.
A rebuild copies into the mirror only the files that changed since the previous build, removes the files that no longer exist, and its `snapshot-copy` phase counts only the copied files.
The code structure is then updated for the changed and removed files only, and the units and fragments of the other files are reused, so a rebuild after a small edit parses and fragments only what changed.
A rebuild returns the same index that a build from scratch of the same files returns.
When the mirror or the kept structure cannot be trusted, for example after it was removed or written by another version, the next build copies and parses every file again.
When a file in the mirror was edited, the build that reads it fails once with `stale_snapshot` and drops the mirror's manifest, and the build after it empties the mirror, then copies and parses every file again.
The mirror takes about as much disk space as the indexed source, and the kept structure takes less than the index, because it holds no embeddings.

## Answer from structure while embeddings fill

A build publishes the structure of its files, their units, references, coverage, and fragments, before it embeds any fragment.
Structure is a small share of a build, so it is ready within seconds or minutes while embedding a large repository can take much longer.
The structure stays published in the storage that every session on the machine shares, and the complete index of the same files replaces it when the build finishes.
A structure never replaces a complete index of the same files.

While a structure is published, the six structural reports and the review browser's units answer from it without waiting for embeddings.
A report that answers from a structure has `status: "ready"` and that structure's revision as `indexRevision`, and its groups, modules, and coverage are the same as the complete index's.
A later call with the same files still finishes the build, so embeddings keep filling in the background.
A build that fails after it published its structure, for example at a native limit while embedding, leaves that structure stored, and these reports keep answering from it with the failure among their diagnostics.

`get_repository_intelligence_status` and `discover_repository_intelligence` give `stage`, which is `none` before any index exists, `structure` while only the structure is published, and `complete` once the complete index is stored.
A build that embeds after it published its structure stays `preparing`.

`search_repository_concepts` waits its usual bound for the complete index, and when only the structure is ready, it searches the structure's fragment text lexically.
Each of its results has a `cosineSimilarity` of `null`, and `capabilities.semanticSearch` and `capabilities.hybridSearch` are `false` unless another answering index is complete.
The result names the indexes that answered without embeddings in an `embeddings_pending` diagnostic:

```json
{"code": "embeddings_pending", "message": "Lexical results answered without embeddings for the index; repeat the search after the build finishes for a hybrid ranking."}
```

A search receipt from a lexical answer does not prove a semantic search.
`plan_repository_context` keeps returning `preparing` until the complete index is ready, because a context plan needs semantic evidence.

## Per-component indexing

A repository that declares components under `components` in `.prism/workflow.yaml` (or `## Components` in `.prism/workflow.md`) has one native index per component.
Each declared component's index holds only the files in its folder, and the root component's index holds every other file, including documents outside every declared folder.
The native limits of 20,000 files, 64 MiB of source, a 512 MiB index file, and the stall period apply to each component's index on its own.
A repository without components keeps one index of the whole repository, so an index that it prepared earlier is reused.

A search of the current files with `filters.paths` prepares and reads only the components that hold a file at or under those paths.
A search without paths prepares and reads every component that holds a file.
Prism builds one index at a time: the declared components in declaration order, then the root component, which usually holds the largest tree of documents and would otherwise hold back every package queued behind it.
The components that a later call needs move ahead of components that only an earlier call waits for.
When a call needs a component that has no index at all and is not being built, and the running build is of a component that the call does not need, Prism pauses that build at once and starts the call's components, once that build has sent its request to the native runtime.
Before that, while it checks the runtime assets, waits for its storage lock, or copies its files, the running build is not paused, and the call's components start directly after it.
A call that needs the component of the running build never pauses it, and while that build embeds after it published its structure, the component answers from that structure.
A paused build records no failure, is reported `waiting`, runs again directly after the call's components, and resumes from the embeddings it saved, so it loses at most the batch it was embedding.
A component that only has an out-of-date index keeps answering from it and waits its turn without pausing the running build.
A component whose index for its current files is already stored, as after a restart, only loads it, which runs at once beside the running build instead of waiting in the queue.
A component is prepared again only when its own files change, and its new index reuses the embeddings of its unchanged fragments.
A component that another session is preparing is reported `preparing`, and this server tries it again every few seconds while it prepares the other components.
A component that waits carries `waitingFor` in its entry of `components`, in a status and in a result, and no other entry carries it.
While it waits in this server's queue, `waitingFor` is `{ "component": <identity>, "preparationId": <id>, "reason": "queue" }`, naming the build that runs in this server, or a stored index that loads while no build runs.
While another session holds its storage lock, `waitingFor` is `{ "component": <its own identity>, "preparationId": <id or null>, "reason": "lock" }`, with the preparation id of that session's live progress record, or `null` when it has none.
A repository without components carries `waitingFor` at the top of `get_repository_intelligence_status` while its one build waits, naming its root component's identity `<repository>/<repository>`.
A component whose storage lock names a running process but has gone unrenewed for more than 30 seconds, as when a killed session's process id was reused, fails with `lock_timeout`, and its diagnostic names the lock file to delete when no session is preparing that component.
Each component's index is reused across sessions and after the repository's name changes.

Each result lists the components it read in `components`, in component order, with each one's identity `<repository>/<component>`, `folder`, `status`, `indexRevision`, and `failure`.
A component that answered from its published structure is `included` and its entry also carries `"embeddings": "pending"`, which no other entry carries.
A search names such components in its `embeddings_pending` diagnostic, directly after any `components_missing` diagnostic, with their identities in its message and in `components`.
A component's `status` is `included` when its up-to-date index answered, `waiting` while it is queued, `preparing` while it is built, and `failed` when its preparation failed.
The result's `status` is `ready` when every component it read is included, `partial` when only some are, `preparing` when none is included yet, and `degraded` when every one failed.
A result that leaves out a component starts its diagnostics with `components_missing`, whose `components` lists the components it left out and whose message says why for each one.
A `partial` result is not evidence that the missing components hold no matching code, so wait with `get_repository_intelligence_status` and repeat the search.
The result's `snapshot` covers only the components it read, so an edit in another component leaves it unchanged.

Each search result names the identity of its component in `component`.
When one component is included, its results keep that index's order and `fusedRank`.
When several components are included, each one answers the query with the search's filters and `limit`, and Prism ranks the answers together with reciprocal rank fusion of vector and lexical evidence.
A result's vector rank is its place among every merged result with a `cosineSimilarity`, from highest to lowest, because similarity compares across indexes.
A result's lexical rank comes from its place among its own component's results with a `lexicalScore`, so each component's best lexical match ranks ahead of every component's second, and results at the same place rank by their score's share of their component's highest score.
Each rank `r` adds `1 / (60 + r)` for vector evidence and `w / (60 + r)` for lexical evidence, where `w` is 0.5 for a query that looks like an identifier, such as `retryRequest`, `retry_request`, or a quoted name, and 0.25 otherwise, as inside one index.
Results whose file, name, qualified name, or selector equals the trimmed query come first, then the rest by that fused score, with ties in component order and then in each index's order.
A result with neither score, such as a container returned for its grouped members, stays directly after the result that it follows in its component's index.
Such a result counts toward `limit` like any other, so it is left out when the result it follows is the last one kept.
The merged list keeps the first `limit` results and numbers `fusedRank` from 1.
Each result keeps the `fusedScore` and `lexicalScore` that its component's index computed, and those scores depend on that index's own files, so compare them only between results of one component.
When every component that the search read failed, the search returns lexical matches over those components' files, each with its `component` and a `cosineSimilarity` of `null`, and the result's `status` is `degraded`.
The search's receipt records the result's `components`, `snapshot`, and `indexRevision`.

A component whose preparation fails keeps its earlier indexes, and every other component's index stays in use.
Its `failure` gives a `code` and a `message`, and a component that reached a native limit has the code `resource_limit` and a message that names the limit.
The same server does not prepare that component again until its files change, while any other failure is retried by the next call that needs the component.

In a repository with components, `get_repository_intelligence_status` and `discover_repository_intelligence` list each component that holds a file in `components`.
Each entry gives the component's `status`, `preparationId`, `stage`, `snapshot`, `indexRevision`, `builtAt`, `progress`, `coverage`, `failure`, and `diagnosticCount`, where `status` is `unprepared`, `waiting`, `preparing`, `ready`, `indexed`, or `degraded`, and `stage` is `none`, `structure`, or `complete`.
The top-level `status` is `preparing` while a component waits or prepares, else `degraded` when a component's latest preparation in this server failed, else `indexed` when a component has an index, else `unprepared`.
The top-level `progress` is the running preparation's progress with its `component`, and each diagnostic names its `component`.
An invalid `components` declaration refuses the native index and status tools before any preparation, with the declaration's error code.
A search, a structural report, or a context plan builds the components it reads, and background preparation and the review browser's automatic rebuild only refresh components that already have an index or a failed build, as [Watch an index build in the review browser](#watch-an-index-build-in-the-review-browser) describes.

## Reporting and planning across component indexes

In a repository with components, the six structural reports select and prepare components as a search does.
A report without paths reads every component that holds a file.
`report_cohesion_clusters` and `report_complex_units` with `filters.paths` read only the components that hold a file at or under those paths.
`find_shared_dependencies`, `find_shared_literals`, `find_same_name_units`, and `report_module_interfaces` with `filters.paths` read every component that holds a file, because a group's members and a module's importers can sit in any component.
They report only the groups or modules that have a member inside the paths, with their members and importers in every component they read.
Such a report prepares the components that hold the paths as a search does, and every other component with structure only, which builds that component's structure without starting its embeddings.
The component is then `ready` with a structure-only index, and a later search that needs its embeddings builds it in full.
A component outside the paths that is not yet included is named by the `components_missing` diagnostic and leaves the result `partial`, so repeat the report once it is ready.
A report runs over its included components as over one index that held all of their units, references, and files, so its ordering, `limit`, `offset`, totals, and `coverage` apply to that union.
A group keeps only members in the components that the report reads, and `report_module_interfaces` counts only importers in those components.
Each report result has the `components`, `status`, `components_missing` diagnostic, `snapshot`, and `indexRevision` that a search result has, and a `preparing` result has a `preparationId` of `null`.
A component's index does not resolve references into other components, so a report that includes such a component can report incomplete structure.
A search or report with `snapshotId` splits the retained baseline's files into components by the current declaration and prepares one index per component from the baseline's content.
It selects, prepares, and reads the baseline's components as a call on the current files does, and its result has the same `components`, `status`, and `components_missing` diagnostic.
A component whose baseline files are the same as its current files, or as another baseline's, reuses that component's index without building it.
A baseline's component counts as incompletely scanned only when the baseline's capture could have missed any file, or when that component's own files, tracked files that `.gitignore` matches included, exceed a native limit or include a file the scan left out other than a binary file, as a scan of the current files decides, so a reused index reports the same completeness for both.
An incomplete baseline captured by an earlier Prism version does not record its tracked ignored files, so each of its components counts as incompletely scanned.

`plan_repository_context` prepares every component that holds a file and returns `preparing` while none of them is included.
Its semantic candidates come from the merged search of every included component, and its graph expands within the included components.
While a component is not included, `diagnostics.provider` holds the `components_missing` diagnostic that names it, `diagnostics.estimateEligible` is `false`, and every `tokenEstimate` value is `null`.
Its `expectedSnapshot` accepts the `snapshot` of an unscoped search or the plan's own `sourceFingerprint`.

## Watch an index build in the review browser

The review browser's status bar shows the open project's native index at its right end.
While a build runs, the chip names the current step out of five and its percentage, and clicking it lists every step.
The steps are checking or downloading the runtime and model, copying source files, parsing code, embedding new fragments, and saving the index.
A step shows a percentage only when the build reports counts for it, so unpacking the runtime, planning fragments, and saving show motion without a number.
Embedding counts only fragments that need a new embedding, so a rebuild after a small edit has a small total.
The project switcher marks other projects whose build runs or failed.

The Prism MCP server starts a build in the background once it knows the project, at startup when the host names the project or else at the first Prism tool call, and a later search joins that build instead of starting another.
An agent's search also starts or retries a build.
While a page of the project is open, the review browser rebuilds an index that is out of date once the files stayed unchanged for a minute, at most once every five minutes, so slice pages show current line ranges.
The index panel's Rebuild index button, or in a repository with components a component's Rebuild button, starts a build at once.
To keep a project from building at startup or from the open page, add `- Background indexing: off` under `## Repository intelligence` in `.prism/workflow.md`; searches and the button still build the index.
In a repository with components, background preparation at startup rebuilds, in the build order above, only the components that already have an index and whose files changed, so a component that no tool has read yet is never built in the background.
The review browser's automatic rebuild prepares each component that has an index or a recorded failed build and whose files changed or whose latest build failed, and no other component.
Unlike the buttons, the automatic rebuild leaves a component whose latest build reached a native limit until its files change, because the same files would reach the same limit again.
A component's Rebuild button in the index panel prepares only that component, also when it has no index yet, when its files changed, or when its latest build failed, including one that reached a native limit, and reuses its index while it is up to date.
An invalid `components` declaration builds nothing in the background or from the page, and the chip shows the declaration's refusal as a failed build.
`Not indexed` means no build has run yet, and `Indexing stopped` means the session that ran the build ended before it finished.
`Index rebuild pending` means files changed during the build, and the next build uses the current files.

In a repository with components, the chip combines every component's index.
It shows a running build while any component builds in any session, and names that component in the chip and its panel.
Otherwise it shows `Indexing failed` or `Indexing stopped` when some component's latest build ended so after its latest index, preferring a failure, and `Indexed` when some component has an index.
The panel lists each component that has an index or a recorded build with its state, names the component of each failure's diagnostics, and describes the most recently built component index.

`Index out of date` is a hint from Git, not a comparison of file contents.
It compares the commit and the changed files' sizes and modification times with those recorded when the index was built or last reused.
A commit that leaves indexed files unchanged looks out of date until the next build, and an edit that keeps a file's size and modification time looks current.
A folder outside Git, an index of a retained baseline, and an index built by a Prism version without the chip show no hint.
The Git state covers the whole repository, so in a repository with components an edit in one component marks every component's index out of date, and the rebuild then reuses each unchanged component's index without building it.

## Native runtime limits and cache

Runtime archives include Node 24, so users do not need npm, Python, compilers, CodeNib, or a CodeGraph executable.
Assets, models, and indexes use the host plugin data directory when available, or the user's private Prism cache.
They are never stored in the target repository.
Each source change produces a new index that reuses unchanged embeddings.
Prism keeps the current index and the three most recently used earlier indexes, and removes older ones.
One helper runs per MCP server with two inference threads and exits after five idle minutes.
A full index, with a vector for each fragment, is read, checked, and written in a thread of its own beside the build helper, so a large build does not stop the review app or the MCP server from answering.
Native source limits remain 20,000 files, 64 MiB total, and 2 MiB per file.
Known omissions outside a managed change's scope limit coverage without blocking its affected-source gate.
Missing affected source and unknown omissions block that gate.
The SDK's stricter limits and omissions are reported independently of its completion flag.
The supported platforms are macOS and Linux on x64 and arm64, plus Windows x64.
