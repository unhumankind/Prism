---
title: Shared records
description: "Share requirements, decisions, roadmap state, and slice progress across checkouts, worktrees, machines, and cloud sessions."
---

# Shared records

Prism keeps its machine records (roadmap, work items' shaping records, initiatives, slice state, reviews, design views, frozen tests, and runs) under each checkout's `.prism` folder by default.
Each linked worktree and each clone then holds its own copy, so work started in one checkout is invisible to the others.
A record store moves those records into one folder that every checkout shares, and store sync shares that folder between machines through Git.
Name the store by its Git remote to share records between machines, or by a folder path to share them between checkouts on one machine.

## What moves and what stays

A record store holds Prism's machine records and the project's requirements, ADRs, plans, glossary, and roadmap view.
`.prism/workflow.yaml`, `.prism/workflow.md`, feature files, step definitions, tests, executable contracts, user documentation, and code stay in the project and travel with its branches as before.
Tools, tool results, review browser links, and stored references keep naming records by their `.prism/...` address and those files by their path in the project, such as `docs/requirements/billing.md`, although the file lives in the store.
[Artifacts, scopes, and notes in the store](store-artifacts.md) says how agents and people read, change, approve, and ship them.
Each verified slice records where its code lives, the repository, branch, and commit of its latest passing run, and the review browser shows it on the slice page and beside each slice on the initiative page.
On GitHub, GitLab, and Bitbucket the branch, commit, and repository link to their web pages.
The review browser's project menu lists every checkout that shares one record store under that store as one workspace, named after the store, whichever repository each checkout belongs to, and lists projects in name order.
Choosing the workspace there opens its records, which every checkout shares.

## Cloud sessions

A cloud session clones a remote store into its own application folder on its first record access, like any other machine.
The session needs read and push access to the store repository, so add the store repository to the project's repositories, or otherwise let the session reach it with push access.
A cloud session that attached the store repository with push access could push to the store's `main` branch in a test on 2 November 2026, so sync works there without changes.
A session that may push only its own `claude/...` branch reports `push_rejected` and keeps its records in its own clone until a person merges them.
A path store such as `Store: ../prism-store` still works in a cloud session, because the session clones each of its repositories next to each other under `/home/user/`.
A session that starts in `/home/user/`, above those checkouts, passes the checkout it works in as `projectRoot`: Prism serves the folder where the session started and every folder below it, and refuses any other.

## In this section

- [Artifacts, scopes, and notes in the store](store-artifacts.md): manage workspace, repository, and component scopes, read and write artifacts across scopes, leave block-level notes, and move existing checkout files into the store.
- [Set up and sync a record store](setup-and-sync.md): set up a remote store or path store, name the workspace and repositories, and read sync status.
- [Claims, conflicts, and compatibility](collaboration-and-conflicts.md): coordinate slice claims, resolve record and artifact merge conflicts, and handle newer store formats.

See [Git sync and code clones reference](../reference/git-sync-internals.md) for raw-bytes sync rules, Git config isolation, file size limits, object checks, and automatic code clones.

## Architecture decisions

In Prism's own record store, `docs/ADRs/workflow-records/external-record-store.md` and `docs/ADRs/workflow-records/record-store-git-sync.md` define the rules, `docs/ADRs/workflow-records/record-store-architecture.puml` shows how checkouts, the store, and the remote fit together, and `docs/ADRs/workflow-records/slice-claims.md` defines who may work on a slice.
