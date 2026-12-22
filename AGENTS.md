# prism

prism is an agent workflow plugin distributed through its own marketplace.
Its workflow behavior comes from Markdown prompts that an agent reads at session time.
It also includes a local MCP review server that renders PlantUML source in the human's browser.
The consequence is that wording *is* behavior, and an edit that reads like a harmless rephrase can change what the plugin does.

## Read this first

**Before changing anything in this repository, read `CONTRIBUTING.md`.**
It covers the repository layout, the local development loop, validation, skill-authoring conventions, versioning, and how to cut a release.
This applies to subagents as well: if you are dispatched to work on a file here, read CONTRIBUTING.md before your first edit rather than inferring conventions from surrounding text.

## Non-negotiables

- **One sentence per line in every Markdown file, and never split a sentence across lines.**
  Code blocks, YAML frontmatter, and tables are exempt and stay as they are.
  This keeps diffs sentence-scoped, which is what makes review of a prose codebase tractable.
- **Only the manifests and the listing icon live in `.claude-plugin/`.**
  `skills/`, `hooks/`, any future `agents/`, and the MCP definitions `.claude-mcp.json` and `.codex-mcp.json` sit at the repository root.
  Do not add a root `.mcp.json`: Claude Code also reads that file as project config in this repository, where `${CLAUDE_PLUGIN_ROOT}` has no value.
  Moving a component directory inside `.claude-plugin/` silently breaks the plugin, and validation does not reliably catch it.
- **Run `claude plugin validate . --strict` before committing.**
  It parses both manifests and the frontmatter of every skill.
  CI runs the same command.
- **`version` lives in both native plugin manifests because both hosts require it.**
  Release-please owns both values and updates them together.
  CI rejects version drift between the manifests.
  Do not put a version in either marketplace entry.
- **Any commit touching `skills/` is `feat:` or `fix:`, never `docs:`.**
  Releases are computed from commit prefixes, and a skill is a prompt, so editing its wording changes what the plugin does.
  A behavior change committed as `docs:` produces no version bump and silently never reaches users.
- **A pull request names each issue it fully resolves with `Closes #N` in its description.**
  Use `Refs #N` for a partial fix, and see "Linking issues" in `CONTRIBUTING.md`.

## Requirements, ADRs, and plans

Prism's own requirements, ADRs, plans, and roadmap view live in the record store that `.prism/workflow.md` names, not in this checkout.
Read and change them with `get_artifact` and `update_artifact` by their path in the project, and never recreate them under `docs/`.
`docs/plans/review-app-places/kept-tests.json` is a frozen test and stays, and the UI mockups that tests read live in `scripts/review-demo/mockups/`.

## Editing skills

Before editing a file under `skills/`, read [the Skill Definition Markdown standard](docs/skill-language.md) and [its validation behavior](docs/skill-language-validation.md).
After editing a file under `skills/`, run `npm run validate:sdm` and resolve every reported warning before validation or review.

A skill's frontmatter `description` is its trigger, not a summary: it decides whether an agent loads the skill at all.
Preserve both halves of it, what the skill does and when to use it, when editing.

Skill files cross-reference each other.
A sibling reference such as `write-adr` resolves under the plugin namespace as `prism:write-adr`.
An external name resolves to a built-in or project-local skill.
The `workflow` skill documents which names fall on which side.
Keep that distinction intact.
When a workflow concept, role, status, artifact, or gate is added, renamed, or changes meaning, update the **Common terms** section in `skills/workflow/SKILL.md` in the same change and check its definitions against all active skills.
For any skill, prefer a concrete example or maintained reference over repeated prose when it can express the rule.
Keep each skill lean and use only the minimum prose that preserves meaning.
Link each supporting reference from `SKILL.md` with a Markdown link.
Resolve a supporting reference path relative to the directory that contains its `SKILL.md`.
Use a cross-skill link such as `[review-format.md](../review/references/review-format.md)` when the reference lives under another skill.

## Verifying bulk edits

When a change touches many files mechanically, verify content preservation rather than trusting line counts.
Snapshot the files first, then diff token-by-token with whitespace normalized.
A reformatting pass that drops a paragraph reports plausible line counts and looks clean in a summary.
