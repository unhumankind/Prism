import { ACTIVE_OPERATIONS_SCHEMA } from "./workflow/active-operations.mjs";
import { CONSERVATION_TOOLS } from "./conservation/conservation-tools.mjs";
import { REPOSITORY_CONTEXT_INPUT_LIMITS } from "./repository-intelligence/repository-intelligence.mjs";
import { PERSONAL_SETTINGS } from "./workflow/personal-settings.mjs";
import { INITIATIVE_TOOLS } from "./workflow/initiative.mjs";
import { ROADMAP_TOOLS } from "./workflow/roadmap.mjs";
import { ARTIFACT_TOOLS } from "./workflow/store-artifacts.mjs";
import { WORK_ITEM_TOOLS } from "./workflow/work-items.mjs";
import { VERIFY_SLICE_SCHEMA } from "./workflow/verification.mjs";
import { UPDATE_DESIGN_VIEW_SCHEMA } from "./workflow/design-view.mjs";
import { TEST_COMMAND_TOOLS } from "./workflow/test-commands.mjs";
import { MAX_CHECK_PATHS } from "./workflow/artifact-check.mjs";
import { ARTIFACT_TYPES } from "./workflow/artifact-formats.mjs";
import { DEFAULT_WAIT_MINUTES, MAX_WAIT_GATES, MAX_WAIT_MINUTES } from "./workflow/gate-wait.mjs";
import { ACP_HOST_PATTERN } from "./session/acp-agents.mjs";
import { GET_SKILL_TOOL } from "./workflow/skill-files.mjs";
import { HOSTS } from "./session/launch-hosts.mjs";
import { EFFORT_PATTERN, MODEL_PATTERN, PROVIDER_PATTERN, RUN_KINDS } from "./session/run-options.mjs";
import { NATIVE_INTELLIGENCE_TOOLS } from "./repository-intelligence/semantic-native-provider.mjs";

// The tools that a Prism MCP server of this release lists, which its relay lists to the host and a server of this release answers.
// The settings.models entry of one host: a provider and one run choice per kind, each part left out for the host default.
// A host is Claude Code, Codex, or an ACP agent by its acp-<id> name, which the host list of the machine that runs it resolves.
const RUN_HOST_NAMES = HOSTS.map(({ host }) => host);
const RUN_HOST_SCHEMA = { anyOf: [{ enum: RUN_HOST_NAMES }, { pattern: ACP_HOST_PATTERN.source }] };
const RUN_CHOICE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    model: { type: "string", pattern: MODEL_PATTERN.source },
    effort: { type: "string", pattern: EFFORT_PATTERN.source },
    typed: { type: "boolean", const: true, description: "Only beside a model name the person typed, which the host does not list." }
  }
};
// An agent's choice may instead keep, alone, an earlier name that breaks the model rule, which is never passed to a host.
const AGENT_CHOICE_SCHEMA = {
  ...RUN_CHOICE_SCHEMA,
  properties: {
    ...RUN_CHOICE_SCHEMA.properties,
    earlier: { type: "string", minLength: 1, maxLength: 200, description: "An earlier model name that no host can take, kept alone until the person replaces it; it reads as the host default." }
  }
};
const RUN_HOST_ENTRY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    provider: { type: "string", pattern: PROVIDER_PATTERN.source },
    ...Object.fromEntries(RUN_KINDS.map(({ kind, purpose }) => [kind, purpose === "agents" ? AGENT_CHOICE_SCHEMA : RUN_CHOICE_SCHEMA]))
  }
};

const capacityOverridesInputSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    contextWindowTokens: { type: "integer", minimum: 1, maximum: 9007199254740991 },
    compactionThresholdTokens: { type: "integer", minimum: 1, maximum: 9007199254740991 }
  }
};

const completeCapacityOverridesInputSchema = {
  ...capacityOverridesInputSchema,
  required: ["contextWindowTokens", "compactionThresholdTokens"]
};

const sessionCorrelationKeyInputSchema = {
  type: "string",
  pattern: "^[a-f0-9]{64}$",
  description: "The SHA-256 session correlation key emitted as developer context by the enabled Prism session hook."
};

const explicitSessionInputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["harness", "harnessVersion", "provider", "model"],
  properties: {
    harness: { type: "string", minLength: 1 },
    harnessVersion: { type: "string", minLength: 1 },
    provider: { type: "string", minLength: 1 },
    model: { type: "string", minLength: 1 },
    capacityOverrides: capacityOverridesInputSchema
  }
};

const activeSessionInputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["mode", "correlationKey", "dataDirectory"],
  properties: {
    mode: { const: "active" },
    correlationKey: sessionCorrelationKeyInputSchema,
    dataDirectory: { type: "string", minLength: 1, description: "The absolute Prism plugin data directory emitted by the enabled session hook." },
    capacityOverrides: completeCapacityOverridesInputSchema,
    compactionScope: { const: "total", description: "Explicitly attest that the supplied capacity threshold counts total session tokens." }
  }
};

const sessionInputSchema = { oneOf: [explicitSessionInputSchema, activeSessionInputSchema] };

export const tools = [
  ...ROADMAP_TOOLS,
  ...WORK_ITEM_TOOLS,
  ...INITIATIVE_TOOLS,
  ...ARTIFACT_TOOLS,
  ...TEST_COMMAND_TOOLS,
  GET_SKILL_TOOL,
  {
    name: "verify_slice",
    description: "Run the project's test command from .prism/workflow.md for a slice with an accepted design, after checking that its frozen acceptance tests are unchanged, and record the run as the slice's completion evidence. A slice that records a component runs that component's Test command in the component's folder, or the repository's Test command under ## Stack in the project root when the component declares none; the root component and a slice without a component run the repository's command in the project root. Before asking for approval it refuses an invalid ## Components declaration, a recorded component the repository no longer declares with component_unknown, a missing command with test_command_missing, a working folder that does not exist with component_folder_missing, and a component folder that leads outside the project through a symbolic link with component_folder_outside. Before the command runs, a slice with a component compares the project with its content when the slice started, kept under this checkout's local ref refs/prism/<initiative>/<slice>/<checkout>/start, where <checkout> is the first 16 hexadecimal digits of the SHA-256 of the project root's real path: a change outside the component and every shared path, by the declaration recorded when the slice started, fails the run with reason component_boundary, listing the crossing paths, and the command does not run. A slice with component changes, which its start wrote into the checkout's .prism/workflow.yaml, fails with reason component_change_uncommitted, listing the undeclared componentChanges, without asking for approval or running its command, while the configuration at HEAD does not declare each change: commit that change with the slice's code and verify again. Another slice's frozen test at its frozen content, and a path that another slice's latest passing run changed after this slice started and that still holds the content it tested, do not count, while this slice's own changes do. A slice without start content runs with boundary unchecked, and a run whose start content Git can no longer read, or was recorded while the ## Components declaration was invalid or lacked the slice's component, fails with reason start_content_missing without running the command: ask the user to fix the ## Components declaration first when the message says so, then set the slice back to not-started and start it again. A slice whose design was accepted since slices record their test command runs the command of the entry its own record names, or the configured command its record holds, in that folder, whatever a Test command line says later, and every result, run entry, and brief carries testCommand { command, folder, component, chosenBy (person, autonomy, or configuration), gate, from }, where from names { initiative, slice } of the earliest other slice that recorded the same entry, else null. Before anything runs, such a slice whose record holds no command while its component has no usable entry, whose entry is rejected or needs-missing, one of whose manifest files changed, or whose own record is missing, damaged, or holds a command or folder other than its entry's, returns { status: \"test_command_needed\", slice, component, state, stale, changedManifests, missing, gate, run, message } and records a failed run entry with reason test_command_needed; the implementer then returns BLOCKED, and once an agent other than the implementer records a usable command for the slice, the next verification runs it. A slice whose record says its component has no tests, with unchanged manifests, is refused with test_command_none and never passes. An agent that calls verify_slice without dependents for a slice can never record that slice's command with record_test_command, and a call whose implementer mark cannot be written runs nothing and is refused with implementer_mark_failed. Results name the command, the folder it runs in with links followed and project-relative, and the slice's component, and the first answer since the server started, or since those entries changed, adds notices [{ code: \"dependencies_ignored\", file, components: [{ component, dependsOn }], message }] naming a component's Depends on line or dependsOn key, which Prism ignores and the next save of the components removes, and later answers omit it. A passing run completes a slice whose design marks no review and returns the initiative revision that write produced. The result is brief: the verdict, failing test names, the run record, and the path of the full output log. Every result and run entry carries sandbox { state, harness, source, kept }: state is none, sandboxed, or unknown for the calling harness, read from PRISM_HARNESS_SANDBOX in the server's environment (none, sandboxed, or inherited), from SANDBOX_RUNTIME or CODEX_SANDBOX in the server's own environment (source inherited), from a policy the harness sent through codex/sandbox-state/update (source harness), from Claude Code's sandbox.enabled setting (source settings), and is otherwise unknown; under the personal server these are read from the calling session's environment, and since its commands run apart from the harness, inherited and those markers count as sandboxed and ask. Prism runs no sandbox of its own: every command runs directly as a child of the server, with its environment and rights. Where the harness runs without a sandbox the command runs without any question (kept none), and where the server runs inside the harness's sandbox it runs as it is (kept inherited). Where the harness is otherwise sandboxed, whatever its limits, or its sandbox is unknown, the first run of a command text in a working folder on this machine asks the person to allow running it outside the harness's sandbox, as a sandbox-exit gate, and returns approval_needed with a gate id and sandbox.kept null with a reason of sandboxed or unknown: the person answers it in a review app on this or any machine that shares the records, so wait for that gate with wait_for_user_gate, then call again with approvalGate; an allowed command runs outside the harness's sandbox (kept approved). Where Prism reads no reachable review app for this session, as for a quoted gate answer, approval_needed carries chatApproval: true: ask the person in the conversation whether Prism may run the exact command in the folder it names, or each listed command for a dependents' run, then call again with approvalGate and chatApproval { quote } holding their answer word for word, which Prism records as a quoted-answer resolution of this machine's own ask and runs the command. A chatApproval elsewhere is refused with resolution_not_accepted, one without approvalGate or naming no open ask that this machine's verification made and keeps with validation_failed, another command, folder, or scope with approval_mismatch, and a gate the person already answered in a review app with gate_answered; a gate that no longer shows the question Prism asked is closed without counting the quote, and the result is approval_needed with a new gate. An allow counts only on the machine whose verification asked, and without a record store outside the project only from that machine's review page; an approval that an earlier release kept still counts. An answer with a note and no choice returns approval_unclear and runs nothing. A run's result and its run entry name in allowedBy the gate resolution that allowed its command, and a dependents' run names one for each command, or null where no ask applied. A host that cannot keep a long call open gets status running; calling again with the same arguments keeps waiting for the same run. An implementer that finds the contract wrong calls it with contractDefects instead: nothing runs, the defects are kept as a run entry and on the slice, and the slice is blocked until design revises the contract. With dependents true, slice names a finished fit scope (a slice whose design accepted a slice plan, or a leaf that is a scope of its own) and the call runs its dependents' run instead: the test command of every component of this repository that depends, directly or through others, on a component of the scope's leaves, each distinct command and folder once in dependency order, never a component of another repository. Prism derives the dependencies afresh at the start of each run from the commit at HEAD, never from the work tree, the configuration's hand-written dependencies, or earlier runs: a component depends on another when a package.json it owns lists another's package name in dependencies, devDependencies, peerDependencies, or optionalDependencies, when a Cargo.toml it owns has a dependency whose path leads to another's Cargo.toml folder or whose name matches another's crate, when a go.mod it owns requires another's module, or when the commit's runtimeDependencies records a call of it to another whose file holds its evidence at that commit, any other recorded entry being listed under droppedRuntime with reason evidence_missing, file_missing, or component_unknown; the members of a dependency cycle depend on each other and run together in declaration order. Each dependent runs the command of its component's latest confirmed or decided test command entry whose manifest files are unchanged, in that entry's folder, or for a component without entries its configured command as above. It refuses a slice that is not a fit scope, and contractDefects, with validation_failed, and a scope with a leaf that is not done with scope_unfinished, listing waiting; it applies the folder refusals above to each dependent, and returns no_dependents, naming its record as run, when nothing depends on the scope, recording that run on the scope as passed. While a dependent has no command, a pending, rejected, or needs-missing one, or a stale one, it runs and asks nothing and returns { status: \"test_command_needed\", scope, components }, one { component, state, gate, changedManifests, missing } per such dependent: an agent other than the implementer records each one's command with record_test_command naming the done scope as slice, then the dependents' run is called again. A dependent recorded as having no tests runs nothing, is listed with status no_tests, and blocks nothing. Each item of commands carries testCommand and sandbox as a slice's run does. Where the harness's sandbox is kept (kept none or inherited) nothing is asked; otherwise one approval gate lists every command and folder not yet allowed, with the components each tests and the sandbox reason: allowing it allows each listed pair, an allow counting only as for a slice's approval, and declining it marks their components declined while the allowed pairs still run. The run is recorded on the scope, and its result lists each dependent with its status, the blocked dependents, and each command's log; every finished result and its record name the tested commit as commit, every derived dependency as dependencies ({ component, dependsOn, evidence: [{ kind, file, detail }], omitted }), each manifest Prism could not read as skipped ({ path, reason }), unreadCode, and droppedRuntime; a run whose commands change project files fails with reason tracked_files_changed and blocks every dependent. In a repository that declares components, update_roadmap ship refuses with dependents_blocked while a finished scope whose leaves record a component has no dependents' run, while its latest run failed, or while that run started before a leaf of the scope last passed verification; ship reads only the recorded runs.",
    inputSchema: VERIFY_SLICE_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  },
  {
    name: "update_design_view",
    description: "Replace a designed slice's design view, which the review browser shows at the design gate: one example per acceptance test, each a single line under the number of the slice.md Contract clause it checks, restating only what the test asserts. Prism checks that each cited test name occurs in its test file and each clause number exists, lists clauses without examples as gaps, and marks the view stale when the contract or a test file changes. It also checks the declared views of the folders that accept_design checks, by the same rules, and returns views ({ path, kind, elements, relations }) and viewProblems, each problem that accept_design would refuse.",
    inputSchema: UPDATE_DESIGN_VIEW_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "get_personal_settings",
    description: "Read the person's own settings, which Prism keeps on this machine for every project and host: interactionStyle (structured or plain-text), reviewBrowser (auto, internal, or external), reviewBrowserOnStart (on or off), and sessionOffer (ask or off). Each value is the person's own when they have one, else the value the project named by projectRoot records under ## Interaction in its .prism/workflow.md, else the default. A read with projectRoot adopts each value that project records for a setting the person has no value for as the person's own, once, and lists those names in adopted; a read without projectRoot adopts nothing and uses no project's value. It answers settings, sources (chosen, adopted, repository, or default for each setting), adopted, and problem, which is null or a settings_unreadable or settings_unsupported problem when the person's settings cannot be read, while the repository's values and the defaults apply.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the project whose recorded values apply and are adopted. Omit it to read only the person's values and the defaults." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_personal_settings",
    description: "Change the person's own settings on this machine, which apply to every project and host and reach no one else. settings names one or more settings with their new values, and every other setting keeps its value. It refuses a name that is not a setting, a value the setting does not offer, or an empty object with invalid_setting and data.setting naming the first refused name, or null for an empty object, and changes nothing while the person's settings cannot be read, with settings_unreadable or settings_unsupported. It answers as get_personal_settings does without projectRoot.",
    inputSchema: {
      type: "object",
      properties: {
        settings: {
          type: "object",
          description: "The settings to change and their new values.",
          properties: Object.fromEntries(PERSONAL_SETTINGS.map((setting) => [setting.name, { type: "string", enum: [...setting.values] }]))
        }
      },
      required: ["settings"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "get_project_settings",
    description: "Read the project's settings, the ones its repository's configuration keeps and the project-wide ones, whichever file gives them: .prism/workflow.yaml when the checkout holds it, else .prism/workflow.md, else the defaults. It answers format (yaml, markdown, or none), file (the project-relative file read, or null), branch (the checkout's current branch, or null), revision { repository, store } (the sha256 revision of the file read and of the store's project-wide record, each null when there is none), settings, every setting in a fixed order as { key, label, description, value, kept, source }, where description is one or two sentences on what the setting is for, value is the effective value, project.tracker.kind is github, gitlab, jira, linear, other, or null and is read from a legacy project.tracker.system text by its first word while no kind is held, project.tracker.address is the tracker project's https address or null, and project.tracker.labels and project.commits.scopes are lists of strings or null, runtimeDependencies, listed right after sharedPaths, is the list of { component, dependsOn, file, evidence } that agents recorded in .prism/workflow.yaml, empty by default, kept is repository or store (where a change of it is written), and source is file, store, or default, notes and unknownKeys (a YAML file's notes entries and its top-level keys that Prism does not read as settings), diagnostics [{ code, message }], and conversion, the preview of converting a Markdown configuration to YAML, or null. components lists { name, folder, testCommand } and a component's folder may lie inside another's; the first answer since the server started, or since those entries changed, adds notices [{ code: \"dependencies_ignored\", file, components: [{ component, dependsOn }], message }] naming a component's Depends on line or dependsOn key, which Prism ignores and the next save of the components removes, and later answers omit it. With invalid components, components and sharedPaths are null and diagnostics holds the component refusal. A configuration file that breaks its format is refused with config_invalid, or config_unsupported for another schemaVersion, with data.file, data.line, and data.column of the first problem. It names no absolute path of this machine and changes nothing.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the project checkout whose settings to read." }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_project_settings",
    description: "Change the project's settings, all or none, and answer as get_project_settings does after the change plus written { repository, store }, two booleans. expectedRevision is the revision { repository, store } that get_project_settings last answered. operations is one or more { op: \"set\", key, value }, or exactly one { op: \"convert\" } that converts a Markdown configuration: it writes .prism/workflow.yaml with every code-bound setting .prism/workflow.md gives a value, writes each project-wide value to the record store when the store holds none for it and keeps the store's value when it holds another, or writes them under project in the file without a store, copies the ## Interaction values into interaction and adopts them as the person's own, keeps every line it cannot map verbatim in notes by section, the repository's line of a value the store keeps under <Section> (this repository's value before conversion), and removes .prism/workflow.md, leaving both changes uncommitted; get_project_settings' conversion previews it. A set writes a setting kept repository into the checkout's .prism/workflow.yaml, changing only the bytes of that value and leaving the file uncommitted, and creates the file with schemaVersion 1 when the checkout has no configuration; it writes a setting kept store into the workspace's record store, which every repository and machine of the workspace shares. value is a string, null to clear the setting so its default applies, a list of strings for sharedPaths, project.tracker.labels, and project.commits.scopes, where a list setting also takes a string that it splits at commas and line breaks, n/a or free-form reading as null and the empty list as null, for runtimeDependencies a list of { component, dependsOn, file, evidence }, each a call of component to dependsOn at run time that no manifest or import shows, such as an HTTP request or a queued message, where file is a project-relative file that component owns and evidence is text that file holds, such as the called route, so a dependents' run counts it while the tested commit's file holds that text and lists it under droppedRuntime otherwise, the configuration keeping it, or for components a list of { name, folder, testCommand }, ignoring any dependsOn of an item and writing every component without dependencies, which removes those the file held; the first answer since the server started, or since those entries changed, adds notices [{ code: \"dependencies_ignored\", file, components: [{ component, dependsOn }], message }] naming a component's Depends on line or dependsOn key, which Prism ignores and the next save of the components removes, and later answers omit it. project.tracker.kind is github, gitlab, jira, linear, other, or null, and project.tracker.address must be an https URL without user name, password, query, or fragment that fits the kind: github /<owner>/<repository> with an optional /issues, gitlab a path of two or more segments with an optional /-/issues, jira /browse/<KEY>, /projects/<KEY>, or /jira/software/projects/<KEY>, linear on linear.app /<workspace>/team/<KEY> or /<workspace>/project/<slug>, other any such URL. Refusals change nothing: settings_changed with data.revision, the current revision, when the settings changed since they were read; setting_unknown with data.key; setting_invalid with data.key and data.rule (type, enum, single_line, path_absolute, path_outside_project, repository_name, store_credentials, list_item for a list item that is empty, over 100 characters, not one line, padded with spaces, or listed twice, tracker_address for an address that does not fit the kind or has no kind, runtime_dependency for a runtime dependency whose component or dependsOn names no component of this repository, bare or as <repository>/<component>, whose two components are the same, whose file is not a project-relative path that component owns, or whose evidence is empty, longer than 200 characters, or more than one line, or a component rule); conversion_required for a set on a Markdown configuration; conversion_not_needed for a convert of a configuration that is not Markdown; a component refusal such as component_overlap for a convert of a Markdown configuration whose ## Components is invalid; and config_edit_unsupported with data.key and data.line for a value written in flow style, behind an anchor or alias, or with a tag. It names no absolute path of this machine.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the project checkout whose settings to change." },
        expectedRevision: {
          type: "object",
          description: "The revision that get_project_settings last answered.",
          properties: { repository: { type: ["string", "null"] }, store: { type: ["string", "null"] } },
          required: ["repository", "store"],
          additionalProperties: false
        },
        operations: {
          type: "array",
          minItems: 1,
          items: {
            oneOf: [
              { type: "object", properties: { op: { const: "set" }, key: { type: "string", description: "A setting key that get_project_settings lists." }, value: {} }, required: ["op", "key", "value"], additionalProperties: false },
              { type: "object", description: "Convert the Markdown configuration to .prism/workflow.yaml, the record store, and the person's own settings; it stands alone in its update.", properties: { op: { const: "convert" } }, required: ["op"], additionalProperties: false }
            ]
          }
        }
      },
      required: ["expectedRevision", "operations"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  ...CONSERVATION_TOOLS,
  ...NATIVE_INTELLIGENCE_TOOLS,
  {
    name: "get_review_url",
    description: "Start or update the local Prism review server and return a human review URL only. Use artifacts to open every listed artifact as a tab marked as presented by the agent, in the tab strip that every window of the review session shares, and to focus the first one; the human's open tabs stay open, and an empty array focuses Attention. This tool does not open a browser or return rendered image data.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        artifact: { type: "string", description: "One project-relative artifact path, opened as one agent tab. Use artifacts to present several artifacts at once." },
        artifacts: { type: "array", items: { type: "string" }, description: "Project-relative artifact paths, each opened as its own agent tab that stays open until the human closes it. An empty array focuses Attention." }
      },
      required: ["projectRoot"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "present_review",
    description: "Open or update one local Prism review page in the system browser for the human. Use artifacts to open every listed artifact as a tab marked as presented by the agent, in the tab strip that every window of the review session shares, and to focus the first one; the human's open tabs stay open. Use group to gather the presented tabs into a named tab group, such as the piece of work they belong to; presenting under the same name again adds to that group. Repeated calls update connected viewer pages without opening another tab. Omit artifact and artifacts to open Attention, which lists recorded user gates, roadmap, and library entry points. The tool returns no rendered image data.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        artifact: { type: "string", description: "One project-relative artifact path, opened as one agent tab. Use artifacts to present several artifacts at once." },
        artifacts: { type: "array", items: { type: "string" }, description: "Project-relative artifact paths, each opened as its own agent tab that stays open until the human closes it. An empty array opens Attention." },
        group: { type: "string", minLength: 1, maxLength: 60, description: "A short name for the tab group the presented tabs join, such as the initiative or task they belong to. A new name makes a new group; a tab already in another group moves into this one. Omit it to leave the tabs ungrouped." }
      },
      required: ["projectRoot"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "list_reviewable_artifacts",
    description: "List reviewable Prism source artifacts. This tool reads file names only and returns no image data.",
    inputSchema: {
      type: "object",
      properties: { projectRoot: { type: "string", description: "The absolute path to the active project root." } },
      required: ["projectRoot"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "check_artifacts",
    description: "Check the project's requirement files, ADRs, glossary, and feature files against Prism's artifact formats. Without paths it checks every .md file other than README.md up to four folders below the configured Requirements and ADRs paths, every .feature file up to four folders below the Feature files path, and the configured Glossary file. In a project whose .prism/workflow.md names a record store, requirements, ADRs, and glossaries are store artifacts, read from every scope this checkout sees (the workspace, its repository, and that repository's components), each listed once per scope that holds it, while feature files are read from the checkout. It returns each format's type, version, and reference file, and for each artifact its path, its scope (the scope object get_artifact returns, or null for a checkout file), whether it conforms, each finding with its rule id, line, and message, each value written as unknown, and the newest earlier format version it conforms to; a requirement file's entry also carries warnings, [{ rule: requirements.implementation-text, section, line, text, message }] for each section whose Requirement: statement holds a code span or a file path and so may describe implementation, which never counts as a finding. A required value written as unknown is listed under unknowns in every artifact, and is also a finding with the rule <type>.unknown unless the artifact is a requirement file whose status is Draft or an ADR whose status is Proposed, read as the recorded status in a project with a store; each finding that report_format_finding recorded for the artifact's current version is listed too, with the rule <type>.reported. update_artifact refuses a write that would leave a requirement file, ADR, or glossary breaking its format. A glossary source counts by the requirement's or ADR's recorded status and resolves in the glossary's own scope, else in the nearest scope above it. Each paths entry is a project-relative path or { path, scope, component }, with scope \"workspace\", \"repository\", or \"component\" and component as get_artifact takes them. Refusals: artifact_type_unknown for a path under none of the configured paths, artifact_missing for a path that no checkout file or seen scope holds, artifact_ambiguous with scopes when two seen scopes hold a path until its scope is named, scope_invalid for a scope on a feature file or in a project without a store, component_unknown for an undeclared component, and the store's own refusal, such as store_unavailable, when the store cannot be used; it never falls back to checkout copies. This tool reads files and changes nothing.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        paths: { type: "array", maxItems: MAX_CHECK_PATHS, items: { oneOf: [
          { type: "string", minLength: 1, maxLength: 1024 },
          { type: "object", additionalProperties: false, properties: { path: { type: "string", minLength: 1, maxLength: 1024 }, scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } }, required: ["path"] }
        ] }, description: "Artifacts to check, each a project-relative path or { path, scope, component } naming a store artifact's scope; omit to check every configured artifact." },
        type: { type: "string", enum: [...ARTIFACT_TYPES], description: "Check only artifacts of this format type." }
      },
      required: ["projectRoot"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "report_format_finding",
    description: "Record a break of an artifact's format that check_artifacts does not see, for an agent that found one in a requirement file, ADR, glossary, or feature file: Prism records it as a finding with the rule <type>.reported against the artifact's current version, and check_artifacts then lists it among that artifact's findings, so the artifact does not conform, until its content changes. It never changes the artifact. Pass artifact, a project-relative path or { path, scope, component } as check_artifacts takes a paths entry; message, plain text of 1 to 500 characters without a line break, which the review app shows as text; and optionally line, a positive whole number. A second report of the same artifact version, line, and message returns the first finding. Findings live under format-findings/ in the record store, whose sync shares them, or under .prism/format-findings/ without a store. Refusals: artifact_type_unknown, artifact_missing, artifact_ambiguous, scope_invalid, and component_unknown as check_artifacts refuses a path, invalid_input for any other malformed input, and the store's own refusal, such as store_unavailable. It returns finding { path, scope, type, rule, line, message, version, reportedAt }.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        artifact: { oneOf: [
          { type: "string", minLength: 1, maxLength: 1024 },
          { type: "object", additionalProperties: false, properties: { path: { type: "string", minLength: 1, maxLength: 1024 }, scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } }, required: ["path"] }
        ], description: "The artifact whose format breaks: a project-relative path or { path, scope, component }." },
        message: { type: "string", description: "Plain text of 1 to 500 characters, without a line break, on what breaks the format." },
        line: { type: "integer", description: "The line the break is on, a positive whole number, when one line holds it." }
      },
      required: ["projectRoot", "artifact", "message"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "get_migration_run",
    description: "Read a format migration run, which Prism starts by itself for each set of nonconforming requirement files, ADRs, or glossaries of one type in one scope: its id, set { type, scope, formatVersion, artifacts: [{ path, scope, version, findings, history }] } with each artifact's current findings and history, the commits that changed it in the repository that holds it, the checkout for a checkout file and the record store for a store artifact, as [{ date, subject }], newest first and at most 100, or [] outside Git; format { type, version, reference: { path, content } }, the set type's current format with the plugin-relative path and exact text of its reference in this Prism, which the run's session reads instead of any file; settings { paths: { requirements, adrs, glossary, features }, store }, the configured paths and whether a record store is configured; cause (format-update or findings), status (starting, running, waiting-for-host, asking, continuing, applied, failed, or partly-applied, where applied, failed, and partly-applied end the run), startedAt, endedAt, migrations as propose_migration returned them, each with group, the id of the first migration by proposedAt of the smallest set of the run's proposals that shares a source or target with it, continuingAt, null until the person answered the last asked point of its group and then the time its group started to continue, and outcome, null until it applied or failed, then { status: applied, at } or { status: failed, reason, at }, each set artifact with outcome, null or { status, migration, reason, at }, where migration is null for an artifact that failed without a proposal, question (null, or { points, askedAt } with each asked point, its migration, artifact, kind, detail, and recommendation), answers (null, or the person's answer to each answered point by id { choice, value, by, at, accepted }, where accepted is true for an answer that took Prism's recommendation; the person answers each point on its own and can change an answer until its group continues), answerHistory ([], or each replaced answer { point, choice, value, by, at, accepted, replacedAt }, oldest first), result (null, or one entry per applied migration in the order they applied { migration, at, source, target, diff, summary, settled, answered }, which grows while the run is open or asking), and failure (null, or for a failed or partly applied run { reason, at }, the one reason of its failed artifacts, or each failed artifact's name and reason). A run is never a roadmap entry, initiative, slice, claim, or gate; Prism launches its session itself, and launch { id, host } names it once it started. An unknown run is refused with migration_run_unknown. This tool changes nothing and starts no session.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        run: { type: "string", minLength: 1, maxLength: 100, description: "The format migration run's id, run-<16 hex digits>." }
      },
      required: ["projectRoot", "run"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "propose_migration",
    description: "Propose a format migration inside a format migration run: the conversion of one artifact of the run's set into its Prism artifact format. This is not the move of a checkout's files into a record store. Pass run; type; source, an artifact of the run's set, and target, each a project-relative path or { path, scope, component } with scope and component as get_artifact takes them, where target lies under the type's configured path and equals source for a format migration in place; content, the whole migrated artifact; summary, plain text of 1 to 2000 characters on what changes and why; leftovers, [{ statement, home }] for each source statement that the content does not keep, verbatim from the source with a proposed home of 1 to 500 characters; conflicts, [{ entry, content }] for each entry of an existing target (a requirement section by number, a glossary term by id, a feature Rule by title) whose source version differs, holding the source's version as one conforming entry while the content keeps the target's; and the points' settlement. A proposal's points are each leftover { statement }, each source entry whose identity the target holds with other text { entry }, and Prism's derived points: one unknown { line, field, allowsUnknown } per unknown value of the content, where allowsUnknown is true only when the target will be a Draft requirement file or a Proposed ADR, one conflict { entry } per conflict, and one remove-source for a separate source. List settled [{ point, reason }] for a leftover or entry point that loses nothing, and asked [{ point, recommendation }] for each point the person decides, which must include every derived point; each text holds 1 to 500 characters, and a point is named as a migration_unsettled refusal lists it. A source entry settled or answered as meaning the same as the target's keeps the target's entry and accounts for its statements. In a project whose .prism/workflow.md names a record store, a requirements, adr, or glossary target is a store artifact and a source under a store artifact path is one too; feature files and every target without a store are checkout files. Mark a value that neither the source nor its Git history gives as unknown, and write a glossary source that the format migration itself stands for as migration. A proposal of a source replaces the run's earlier proposal of it and keeps its continuingAt and each point's id and answer. Refusals: migration_run_unknown; migration_run_closed for a run that is not starting, running, or continuing; migration_asking with { run, migration } once the run asked, for a source, target, or separate source that a migration of a group with an open point writes, removes, or takes text from, naming that migration, since only a group whose last point the person answered continues; invalid_input for a source that is no artifact of the run's set; migration_applied with { id, run } for a source whose format migration already applied in the run; migration_failed with { run, path } for a source that failed in the run; migration_applied or migration_failed in the same way for a separate target that is an artifact of the run's set and already applied or failed in the run; migration_pending for a target that another open run's proposal holds, that another source's proposal in this run writes, or that another proposal in this run migrates away and removes, and for a separate source that another proposal in this run writes into; migration_unaccounted with statements [{ text, line }] for source statements placed nowhere; migration_invented with statements for content that neither the source nor the target states, where the format's structure, defaults, unknown, links, and dates from the source's Git history are no statements; migration_misplaced with statements [{ text, line, from, to }] for a statement moved to a section that does not correspond to its own; artifact_nonconforming for content that breaks its format other than through unknown values; migration_changes_decision with changed [{ field, before, after }] when the content changes an Approved or Accepted file's status, dates, or identities, or a store target's recorded status; migration_conflict naming the entries for a changed target entry or a wrong conflict; migration_unsettled with points [{ kind, ...detail }] for each point neither settled nor asked, after every other check; and the store's own refusals, such as store_unavailable. It returns migration { id, run, type, source, target, separateSource, summary, diff, targetDiff, leftovers, unknowns, conflicts, points: [{ id, kind, ...detail, settled, asked }], status: proposed, proposedAt }; once every artifact of the set has a proposal or failed, call finish_migration_run only while the run that fail_migration_run or the last proposal returned is still starting, running, or continuing, and otherwise report the status that fail_migration_run returned, since fail_migration_run with artifacts may already have finished the run. Proposing starts no session.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        run: { type: "string", minLength: 1, maxLength: 100, description: "The format migration run's id, run-<16 hex digits>." },
        type: { type: "string", enum: [...ARTIFACT_TYPES], description: "The format type of the migrated artifact." },
        source: { ...{ oneOf: [{ type: "string", minLength: 1, maxLength: 1024 }, { type: "object", additionalProperties: false, properties: { path: { type: "string", minLength: 1, maxLength: 1024 }, scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } }, required: ["path"] }] }, description: "The artifact of the run's set to migrate: a project-relative path or { path, scope, component }." },
        target: { ...{ oneOf: [{ type: "string", minLength: 1, maxLength: 1024 }, { type: "object", additionalProperties: false, properties: { path: { type: "string", minLength: 1, maxLength: 1024 }, scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } }, required: ["path"] }] }, description: "The artifact the format migration writes, under the type's configured path; equal to source for a format migration in place." },
        content: { type: "string", description: "The whole migrated artifact, at most 1 MiB." },
        summary: { type: "string", minLength: 1, maxLength: 2000, description: "Plain text on what changes and why." },
        leftovers: { type: "array", items: { type: "object", additionalProperties: false, properties: { statement: { type: "string", minLength: 1 }, home: { type: "string", minLength: 1, maxLength: 500 } }, required: ["statement", "home"] }, description: "Each source statement the content does not keep, verbatim, with its proposed home." },
        conflicts: { type: "array", items: { type: "object", additionalProperties: false, properties: { entry: { type: "string", minLength: 1, maxLength: 200 }, content: { type: "string" } }, required: ["entry", "content"] }, description: "The source's differing version of each existing target entry." },
        settled: { type: "array", items: { type: "object", additionalProperties: false, properties: { point: { type: "object", properties: { kind: { type: "string", enum: ["leftover", "entry", "unknown", "conflict", "remove-source"] }, statement: { type: "string" }, entry: { type: "string" }, line: { type: "integer" }, field: { type: "string" }, allowsUnknown: { type: "boolean" } }, required: ["kind"] }, reason: { type: "string", minLength: 1, maxLength: 500 } }, required: ["point", "reason"] }, description: "Each leftover or entry point that loses nothing, with why." },
        asked: { type: "array", items: { type: "object", additionalProperties: false, properties: { point: { type: "object", properties: { kind: { type: "string", enum: ["leftover", "entry", "unknown", "conflict", "remove-source"] }, statement: { type: "string" }, entry: { type: "string" }, line: { type: "integer" }, field: { type: "string" }, allowsUnknown: { type: "boolean" } }, required: ["kind"] }, recommendation: { type: "string", minLength: 1, maxLength: 500 } }, required: ["point", "recommendation"] }, description: "Each point the person decides, with your recommendation; every unknown, conflict, and remove-source point." }
      },
      required: ["projectRoot", "run", "type", "source", "target", "content", "summary", "leftovers"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "finish_migration_run",
    description: "Finish a format migration run once every artifact of its set has a proposal or failed. A run's migrations fall into groups, each the smallest set of its proposals that write, remove, or take text from a shared artifact, and Prism applies each ready group on its own, every change of the group or no change of it, without a person: a group is ready when it asks nothing, or when it continues after the person answered its last asked point. Each group's store targets are written and each store source the person chose to remove is removed in one checked store update, with the version check, artifact lock, identity, status record, comments, and the write check of update_artifact, and each checkout target is written once it passes the same write check, strictly, so unknown stays only in a Draft requirement file or a Proposed ADR. An Approved or Accepted store artifact keeps its status, and its migrated bytes become its accepted version, attributed to the run. Each applied group that wrote store artifacts commits exactly its files in the store as one commit, prism: format migration <run id>, when it applies, and checkout files stay uncommitted in the working tree; an applied group stays applied whatever happens to the run later. A source or target that changed since its proposal, or a target that the write check refuses, fails only its group with that reason. When groups still lack answers and the run asked no question yet, it applies the ready groups, then records one question holding only those groups' asked points and waits for the person, with status asking. The person answers each point on its own, and a group continues once its last asked point is answered, when Prism records continuingAt on each of its migrations and the run becomes continuing. A continuing group applies once each of its migrations that holds an answered leftover was proposed again after its continuingAt, and until then keeps no outcome while the run stays continuing; a continuing group that holds an asked point without an answer, such as one its new proposal found, fails with The run asked again after the person answered. Each group with an open point stays asked and never fails for it, the question stays as it was asked, and the run returns to asking once no group without an outcome continues. Once every set artifact has an outcome the run ends: applied when every one applied, failed when none did, and partly-applied otherwise. Refusals: migration_run_unknown, migration_run_closed for a run that is not starting, running, or continuing, migration_run_incomplete listing the set's artifacts that have neither a proposal nor an outcome, and the store's own refusals. It starts, continues, or resumes no session, since Prism continues the run itself once the person answers a group's last point. It returns { run } as get_migration_run does.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        run: { type: "string", minLength: 1, maxLength: 100, description: "The format migration run's id, run-<16 hex digits>." }
      },
      required: ["projectRoot", "run"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "fail_migration_run",
    description: "Fail what a format migration run cannot migrate, with reason, plain text of 1 to 500 characters on why. With artifacts, 1 to 200 artifacts of the run's set, each a project-relative path or { path, scope, component } as propose_migration takes a source, Prism fails every group whose proposals write, remove, or take text from a named artifact, as its source, target, or separate source, and each named artifact without a proposal of its own, with the reason; once every other artifact of the set has a proposal or an outcome, it then finishes the run as finish_migration_run does, and otherwise the run stays open for the other proposals. Without artifacts, every migration and set artifact without an outcome fails with the reason, and the ones that applied stay applied. The run ends applied, failed, or partly-applied once every set artifact has an outcome. Refusals: migration_run_unknown; migration_run_closed for a run that ended; invalid_input, changing nothing, for an entry that names no artifact of the run's set or one that already has an outcome. It starts no session. It returns { run } as get_migration_run does.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        run: { type: "string", minLength: 1, maxLength: 100, description: "The format migration run's id, run-<16 hex digits>." },
        reason: { type: "string", minLength: 1, maxLength: 500, description: "Why the run, or the named artifacts, fail." },
        artifacts: { type: "array", minItems: 1, maxItems: 200, items: { oneOf: [{ type: "string", minLength: 1, maxLength: 1024 }, { type: "object", additionalProperties: false, properties: { path: { type: "string", minLength: 1, maxLength: 1024 }, scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } }, required: ["path"] }] }, description: "The artifacts of the run's set that cannot be migrated, each a project-relative path or { path, scope, component }; without it, everything that has not applied fails." }
      },
      required: ["projectRoot", "run", "reason"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "list_repository_intelligence_providers",
    description: "List registered repository intelligence providers and their current availability for a project. This tool does not create, synchronize, or update provider indexes. In a repository that declares components, native.components lists each component's native index status.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." }
      },
      required: ["projectRoot"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "plan_repository_context",
    description: "Plan bounded repository source context. Auto prepares bundled native semantic analysis, downloading pinned assets and writing private caches as needed. Returns preparing after ten seconds or source ranges with token estimates. Explicit external providers remain available. In a repository that declares components, it reads every component that holds a file, returns preparing while none is ready, and while one is not ready, the components_missing diagnostic names it and every token estimate is null. This tool does not decide session fit.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        provider: { type: "string", enum: ["auto", "native", "codegraph", "codenib"], default: "auto", description: "Auto selects native analysis. Select codegraph or codenib explicitly to use an external contributor." },
        task: { type: "string", minLength: 1, maxLength: REPOSITORY_CONTEXT_INPUT_LIMITS.taskCharacters, description: "The implementation or design outcome to investigate." },
        hints: {
          type: "object",
          additionalProperties: false,
          properties: {
            files: { type: "array", maxItems: REPOSITORY_CONTEXT_INPUT_LIMITS.hintsPerKind, items: { type: "string", minLength: 1, maxLength: REPOSITORY_CONTEXT_INPUT_LIMITS.hintCharacters } },
            symbols: { type: "array", maxItems: REPOSITORY_CONTEXT_INPUT_LIMITS.hintsPerKind, items: { type: "string", minLength: 1, maxLength: REPOSITORY_CONTEXT_INPUT_LIMITS.hintCharacters } },
            concepts: { type: "array", maxItems: REPOSITORY_CONTEXT_INPUT_LIMITS.hintsPerKind, items: { type: "string", minLength: 1, maxLength: REPOSITORY_CONTEXT_INPUT_LIMITS.hintCharacters } },
            expectedModifiedFiles: { type: "array", maxItems: REPOSITORY_CONTEXT_INPUT_LIMITS.hintsPerKind, items: { type: "string", minLength: 1, maxLength: REPOSITORY_CONTEXT_INPUT_LIMITS.hintCharacters } }
          }
        },
        budget: { type: "string", enum: ["fast", "balanced", "thorough"], default: "balanced" },
        searchHits: { type: "integer", minimum: 1, maximum: 100, default: 12 },
        graphNodes: { type: "integer", minimum: 1, maximum: 100, default: 24 },
        expectedSnapshot: { type: "string", pattern: "^[a-f0-9]{64}$" },
        correlationKey: sessionCorrelationKeyInputSchema,
        dataDirectory: { type: "string", description: "The absolute Prism plugin data directory for optional decision recording." }
      },
      required: ["projectRoot", "task"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "resolve_session_capacity",
    description: "Resolve exact capacity for an explicit session or for the same active host session identified by the hook-emitted correlation key and plugin data directory. Active resolution fails closed when hook facts are unavailable, stale, mismatched, or do not attest an exact total-session threshold; Claude Code active capacity is a conservative estimate marked capacityBasis ESTIMATED.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root. Active mode requires this value when the host does not provide it." },
        session: sessionInputSchema
      },
      required: ["session"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "evaluate_repository_fit",
    description: "Resolve supported target-session capacity and compare a repository context estimate with its adjustable read budget. Returns FIT, SPLIT, UNCERTAIN, or UNSUPPORTED with capacity provenance.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root. Active mode requires this value when the host does not provide it." },
        session: sessionInputSchema,
        costs: {
          type: "object",
          additionalProperties: false,
          required: ["baseSessionContextTokens", "featureDesignContextTokens"],
          properties: {
            baseSessionContextTokens: { type: "integer", minimum: 0, maximum: 9007199254740991 },
            featureDesignContextTokens: { type: "integer", minimum: 0, maximum: 9007199254740991 },
            implementationReserveTokens: { type: "integer", minimum: 0, maximum: 9007199254740991 }
          }
        },
        tokenEstimate: {
          type: "object",
          additionalProperties: false,
          required: ["lower", "expected", "upper"],
          properties: {
            lower: { oneOf: [{ type: "integer", minimum: 0, maximum: 9007199254740991 }, { type: "null" }] },
            expected: { oneOf: [{ type: "integer", minimum: 0, maximum: 9007199254740991 }, { type: "null" }] },
            upper: { oneOf: [{ type: "integer", minimum: 0, maximum: 9007199254740991 }, { type: "null" }] }
          }
        }
      },
      required: ["session", "costs", "tokenEstimate"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "summarize_session_consumption",
    description: "Summarize content-free repository context observations before the first successful edit in the same active host session identified by the hook-emitted correlation key and plugin data directory, and report run measures (wall time, active time, input, cache-write, cache-read, and output tokens, and tool calls) for the root session and each subagent, attributed by review wave, design run, or slice and by role at each Prism call, with the cost no call attributes reported as unattributed. Finished runs are recorded first, the session's recorded runs are totaled from their run records, and the session's runs not yet recorded are reported as in progress. Missing or incomplete instrumentation stays explicit.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        correlationKey: sessionCorrelationKeyInputSchema,
        dataDirectory: { type: "string", minLength: 1, description: "The absolute Prism plugin data directory emitted by the enabled session hook." }
      },
      required: ["projectRoot", "correlationKey", "dataDirectory"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "set_workflow_recording",
    description: "Enable or disable local decision recording for one project. Recording is disabled by default.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string" },
        dataDirectory: { type: "string" },
        enabled: { type: "boolean" }
      },
      required: ["projectRoot", "dataDirectory", "enabled"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "read_workflow_decisions",
    description: "Read local ordered decision records and explicit coverage gaps for one project.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string" },
        dataDirectory: { type: "string" },
        correlationKey: sessionCorrelationKeyInputSchema,
        initiative: { type: "string", description: "The initiative whose coordination state and recovery notes to assess." },
        recoveryPaths: { type: "array", items: { type: "string" } }
      },
      required: ["projectRoot", "dataDirectory"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "record_workflow_decision",
    description: "Record a structured design or review checkpoint without prompts or source text.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string" },
        dataDirectory: { type: "string" },
        correlationKey: sessionCorrelationKeyInputSchema,
        decision: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "outcome"],
          properties: {
            kind: { type: "string", enum: ["design_fit", "review"] },
            outcome: { type: "string", enum: ["FIT", "SPLIT", "BLOCKED", "CLEAN", "FINDINGS"] },
            reasonCodes: { type: "array", items: { type: "string" } },
            evidencePaths: { type: "array", items: { type: "string" } },
            counts: { type: "object", additionalProperties: false, properties: { elements: { type: "integer" }, links: { type: "integer" }, notes: { type: "integer" } } },
            readability: { type: "string", enum: ["readable", "difficult", "unreadable", "not_assessed"] },
            splitAssessment: { type: "string", enum: ["split", "keep", "undecided"] },
            findingIds: { type: "array", items: { type: "string" } },
            reviewPhase: { type: "string", enum: ["design_audit", "implementation_review", "security_review"] },
            dispositions: { type: "array", items: { type: "string" } },
            agentLabel: { type: "string" }
          }
        }
      },
      required: ["projectRoot", "dataDirectory", "decision"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "checkpoint_pause",
    description: "Write the active slice recovery note and update coordination state under one revision lock.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string" },
        initiative: { type: "string" },
        expectedRevision: { oneOf: [{ type: "string" }, { type: "null" }] },
        activeSlice: { type: "string" },
        recoveryContent: { type: "string", maxLength: 65536 },
        changes: {
          type: "object", additionalProperties: false,
          properties: {
            active: { type: "array", items: { type: "object" } },
            pending: { type: "array", items: { oneOf: [{ type: "string" }, { type: "object" }] } },
            next: { type: "array", items: { type: "string" } },
            evidence: { type: "array", items: { type: "string" } }
          }
        },
        dataDirectory: { type: "string" },
        correlationKey: sessionCorrelationKeyInputSchema
      },
      required: ["projectRoot", "initiative", "expectedRevision", "activeSlice", "recoveryContent", "changes"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "get_coordination_state",
    description: "Read an initiative's coordination state record with its revision. Reads never create the record. An answered gate's answer carries notes when people wrote any: what people wrote on the documents its artifacts name while it waited, oldest first as { note, reply, text, author, at, held, given }, held true for a reply to the asking session that waited for this answer and given true when that reply already reached the session with the answer, so it is not to be acted on again. state.closed lists the recently closed gates, each with closedAt and its reason, where a gate the person withdrew in the review browser has the reason The person withdrew this question without an answer., and may keep an answer that no session took before the withdrawal, so never act on it as answered. Its settings.host names the supported host that launches run on, and settings.models keeps, per host, a provider and the coordinator's, designImplementation's, codeReview's, securityReview's, and gateSummary's { model, effort, typed }, each part left out for the host default; an earlier models value reads migrated, host defaults as {} and named models as typed choices of every host, except that a name breaking the model rule is kept alone as { earlier } on that agent kind, which reads as the host default and is never passed to a host. childAgents: { host, kinds } names the calling client's host, or null for a client of no supported host, and for each agent kind, designImplementation, codeReview, securityReview, and gateSummary, the { model, effort } to start that kind of child agent with on that host, null leaving the host default. A shipped initiative, also one without a record, adds shippedHistory: { initiative, shippedAt, message, documents, changedAfterShip, laterFixes }, where documents lists the slice documents its ship decision recorded, changedAfterShip each one changed, removed, or added since, ignoring the history mark, and laterFixes each roadmap entry whose corrects names the initiative ({ initiative, title, state, slices }, in roadmap order). Beside state, resolutions keys by gate id how each answered pending gate and each closed gate ended, { gate, askedAt, target, kind, outcome (answered, or closed without an answer), choice, note, resolver (review-app, quoted-answer, policy, or agent), evidence, strength (recorder-word, or signed-in with identity), identity, recordedBy { machine, harness, checkout }, at, recorded, words { resolver, evidence, strength } }, where askedAt names the asking of the gate that the resolution ends, the gate's id with the askedAt its ask set, and is null for a record an earlier build wrote without one, a gate reads only its own asking's record, or such an earlier record where it states the gate's own ending, and recorded is false for a gate without such a record, which reads derived from its gate and history; gateKinds keys each pending gate by id with { kind, accepts, lowestStrength }, the resolvers its kind accepts; and settingResolutions.autonomy says who set the initiative's autonomy: the autonomy entry in force, which with the person's mark is the newest review app entry of the stored value naming the mark's history entry, and without one the latest entry when it holds the stored value, otherwise a reading derived from the state with id null and recorded false, or null for the default. A read of these never writes a record, a shipped initiative's included. The first read of an initiative that shipped before its documents were recorded records them, writes the history mark into each, and lists them under marked; a document in the checkout is to be committed apart from the task's changes, while one in the record store is shared by its sync and needs no commit. The text carries its message as a line.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        initiative: { type: "string", description: "The initiative identifier, which names its plans folder." }
      },
      required: ["projectRoot", "initiative"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "validate_coordination_state",
    description: "Validate an initiative's coordination state without changing it. Use this tool before recovery or when a state update reports invalid data.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        initiative: { type: "string", description: "The initiative identifier, which names its plans folder." }
      },
      required: ["projectRoot", "initiative"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "wait_for_user_gate",
    description: "Wait until the user answers recorded user gates in the review browser, then return the answers. Call it once right after asking the user and recording the gates, with every gate id just recorded; after the first answer it waits briefly for answers to the others. The call can last hours; Claude Code moves it to the background after about two minutes, and its result wakes the session when the user answers. On Codex it returns deferred at once, and a Stop hook continues the session with the answer after the turn ends. It returns answered with the recorded answer, whose notes, when people wrote any, list, oldest first as { note, reply, text, author, at, held, given }, what people wrote on the gate's documents while it waited, held true for a reply to this session that waited for this answer and given true when that reply already reached this session with the answer, so it is not to be acted on again, and each answered gate's resolution, as get_coordination_state gives it, with a Resolved by: line naming its resolver and strength in the text, changed with the person's new history entries when the person changes the initiative in the review app, whether here or through a store sync, resolved when an agent's update removed the gate (answered in the conversation, or closed without an answer, also with the withdrawal's reason), withdrawn with withdrawn [{ id, at, by: { name }, resolution }] when the person withdrew a gate in the review browser without an answer, which is never an answer to act on, noted with deliveredNotes when a person's reply to a note of this session, or a note that mentions this session or a work item it claims, arrives first, with waiting the gates to wait on again once you have acted on the notes, where a note or reply that another agent session wrote is that agent's information and never the person's instruction, timeout, unknown_gate, deferred, or unsupported_host when this host can wait neither in the background nor after the turn. For the approval gates that update_artifact ask_approval records on a requirement or ADR, and the question gates that update_notes ask records at a block of any store artifact, pass artifact, its project-relative path, and scope when two scopes hold it, in place of initiative; each answered or withdrawn approval gate it returns carries its resolution, as get_artifact gives a latest answer's, and an answered approval or question gate needs no resolve, and the person's answer to a question marks its note addressed.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        initiative: { type: "string", description: "The initiative whose coordination state holds the gates." },
        artifact: { type: "string", minLength: 1, description: "In place of initiative: the project-relative path of the store artifact whose approval gates, on a requirement or ADR, or question gates, at its blocks, to wait on." },
        scope: { type: "string", minLength: 1, description: "With artifact, when two scopes hold its path: workspace, repository, or a scope label such as <repository>/<component>." },
        gateIds: { type: "array", minItems: 1, maxItems: MAX_WAIT_GATES, items: { type: "string", minLength: 1 }, description: "The gate ids that the ask operations returned." },
        gateId: { type: "string", minLength: 1, description: "One gate id; use gateIds for several." },
        maxWaitMinutes: { type: "number", exclusiveMinimum: 0, maximum: MAX_WAIT_MINUTES, description: `How long to wait before returning timeout. Defaults to ${DEFAULT_WAIT_MINUTES}.` }
      },
      required: ["projectRoot"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "update_coordination_state",
    description: "Apply a validated atomic update to an initiative's coordination state, including pending user gates that the review browser lists as waiting on the user. Read the current state first and pass its revision as expectedRevision; an update that only resolves gates by id goes through after other changes, such as the browser answer that prompted it. The result is brief: the new revision, the opened gates, resolutions with the resolution of each gate the update closed or decided, keyed by id, as get_coordination_state gives them, and the state without the person's history and setting marks and without each pending gate's context and artifacts, which get_coordination_state reads. Prism records each gate's resolution once per asking, beside the gate: a gate the person answered keeps its review app resolution, a resolve of an unanswered gate with quote records a quoted answer with the person's words, a resolve without quote records an agent closing with its reason, and either is refused with invalid_changes naming gate where the gate's own asking already holds another resolver's resolution, which a store sync may have brought before the answer, and a decide records a policy resolution that names the autonomy entry in force, or null where settingResolutions.autonomy reads none. Each change of the stored autonomy appends an entry naming who set it to the initiative's autonomy record: settings.autonomy alone records this agent as its setter, and with settingQuote, the person's own words, records a quoted answer, which settingQuote is refused for with quote_refused while reviewApp is reachable or unknown; a value Prism keeps as the person's records no entry. An autonomy change whose entry Prism cannot write, because the autonomy record cannot be written or holds a version this release cannot read, such as a newer release's that a store sync brought, is refused with setting_not_recorded, and the state, autonomy included, stays as it was. A gate operation or settings change that carries resolver, strength, identity, answer, or via is refused with resolution_refused, since only the review app's page records a person's answer there and only a sign-in a proven resolution, and one whose resolver the gate's kind does not accept is refused with resolution_not_accepted, naming gate, kind, resolver, and accepts; a correctness gate accepts no quote. Prism reads whether this session can reach a review app as reviewApp { reachable (reachable, unreachable, or unknown), source }, from the first source that answers: PRISM_REVIEW_APP_REACHABLE set to yes or no in the server's environment, which any harness or ACP agent can set in its MCP server configuration (source environment); a Claude Code cloud session, unreachable (source claude-code-cloud); a session that this machine's review app launched, reachable (source launched); and otherwise unknown (source none). A quote while reviewApp is reachable or unknown is refused with quote_refused and reviewApp, a quote on a gate the person already answered with gate_answered, and a choice on an unanswered gate without quote with quote_required; none of them changes any record. A pending list that changes the askedAt or kind of a pending gate is refused with invalid_changes naming gate and field, and one that gives a new gate the id of a gate that already ended, one closed, named in the history, or with a resolution record of any asking, is refused with invalid_changes naming gate, and an update whose resolutions cannot be recorded fails with resolution_not_recorded; neither changes the state or any record.",
    inputSchema: {
      type: "object",
      properties: {
        projectRoot: { type: "string", description: "The absolute path to the active project root." },
        initiative: { type: "string", description: "The initiative identifier, which names its plans folder." },
        expectedRevision: { oneOf: [{ type: "string" }, { type: "null" }], description: "The revision returned by get_coordination_state, or null when creating a missing state file." },
        changes: {
          type: "object",
          description: "Managed fields to replace in one atomic update. Settings merge with existing settings, while arrays replace their current values.",
          minProperties: 1,
          additionalProperties: false,
          properties: {
            settings: {
              type: "object",
              additionalProperties: false,
              properties: {
                host: { type: "string", ...RUN_HOST_SCHEMA },
                autonomy: { type: "string", enum: ["conservative", "broad", "full"] },
                commit: { type: "string", enum: ["on", "off"] },
                push: { type: "string", enum: ["on", "off"] },
                continuation: { type: "string", enum: ["auto", "stepwise"] },
                review: { type: "string", enum: ["marked", "recommended", "all"] },
                models: {
                  oneOf: [
                    { type: "string", enum: ["defaults", "host defaults"], description: "The earlier form, stored as no choice." },
                    {
                      type: "object",
                      description: "The choices kept for each host; a part left out is the host's default, and an earlier { delivery, review, securityReview, examples } value is stored as typed choices of every host, with a name breaking the model rule kept as { earlier }.",
                      propertyNames: RUN_HOST_SCHEMA,
                      additionalProperties: RUN_HOST_ENTRY_SCHEMA
                    }
                  ]
                }
              }
            },
            settingQuote: { type: "string", minLength: 1, maxLength: 800, description: "With settings.autonomy: the person's own words from the conversation that set it, which Prism takes only where this session cannot reach a review app and records as a quoted answer in the autonomy entry; without it, an agent's change of autonomy records the agent as its setter." },
            activeOperations: ACTIVE_OPERATIONS_SCHEMA,
            active: {
              type: "array",
              items: {
                type: "object",
                required: ["slice", "activity", "workers", "workspace"],
                additionalProperties: false,
                properties: {
                  slice: { type: "string", minLength: 1 },
                  activity: { type: "string", minLength: 1 },
                  workers: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
                  workspace: { type: "string", minLength: 1 },
                  reviewLanes: { type: "array" },
                  findingsPath: { type: "string", minLength: 1 }
                }
              }
            },
            gateOperations: {
              type: "array",
              description: "Record a user gate with ask before asking the user, and remove it with resolve after acting on the user's answer. The person answers in the review app, which records the answer on the gate in state.pending, on this or any machine that shares the records. Only where this session cannot reach a review app does resolve take the person's answer from the conversation as quote, their own words, with the chosen option's id as choice for a decision gate; a choice on an unanswered gate without quote is refused with quote_required. Without quote, resolve of an unanswered gate needs a reason why the question no longer applies and records an agent's closing without an answer. Asking a correctness gate supersedes each earlier correctness gate of the initiative that the person already answered: it closes with a reason naming the new gate, which the review browser shows with the closed question, while an unanswered one stays pending. Under full autonomy, decide records a choice the run made by itself about an undoable step: it is checked as an ask of a decision gate, with choice the id of one option and reason why the run chose it, and adds one closed decision gate with that choice and reason while it opens no gate; under any other autonomy it is refused with autonomy_not_full, so ask the person instead. Under broad or full autonomy, decide with kind visual-review, slice, and choice approve records a design gate that autonomy accepted, kept as a closed visual-review gate without a choice; under conservative autonomy it is refused with policy_not_in_force, and decide of any other kind with policy_not_covering. Every decide records a policy resolution that names the autonomy entry in force. The result lists the ids of opened gates, and of superseded gates under supersededGates.",
              items: {
                oneOf: [
                  {
                    type: "object",
                    required: ["op", "kind", "question", "artifacts"],
                    additionalProperties: false,
                    properties: {
                      op: { const: "ask" },
                      kind: { type: "string", enum: ["visual-review", "correctness", "decision", "assistance"] },
                      slice: { type: "string", minLength: 1 },
                      question: { type: "string", minLength: 1, maxLength: 4000, description: "The question itself, one or two plain sentences." },
                      context: { type: "string", minLength: 1, maxLength: 8000, description: "Markdown the person reads before answering: what happened, what was tried, what the choice changes, and a concrete example. Required for decision and assistance gates, so a person who has not followed the run can decide from the gate alone." },
                      artifacts: { type: "array", maxItems: 50, items: { type: "string", minLength: 1 } },
                      options: {
                        type: "array",
                        minItems: 1,
                        maxItems: 8,
                        description: "Choices the user can pick in the review browser; decision gates only, each with the consequence of picking it.",
                        items: { type: "object", required: ["id", "label", "consequence"], additionalProperties: false, properties: { id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,39}$" }, label: { type: "string", minLength: 1, maxLength: 200 }, consequence: { type: "string", minLength: 1, maxLength: 300, description: "One sentence on what happens if the person picks this option." } } }
                      },
                      recommended: {
                        type: "object",
                        required: ["reason"],
                        additionalProperties: false,
                        description: "Required for decision gates: the answer you recommend, as one of the options when the gate has options, and why.",
                        properties: { option: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,39}$" }, reason: { type: "string", minLength: 1, maxLength: 500 } }
                      },
                      addressedTo: { type: "string", minLength: 1, maxLength: 200, description: "Who this question is addressed to: a person's name (or 'Name <email>'), or 'anyone' for anyone on the team. Defaults to the person who started this session (or 'anyone' for requirement/ADR approvals)." }
                    }
                  },
                  {
                    type: "object",
                    required: ["op", "question", "choice", "reason"],
                    additionalProperties: false,
                    description: "A gate the run settled by itself under the autonomy that covers it, recorded as a policy resolution that names the autonomy entry in force: a decision under full autonomy, kept as a closed decision gate with its choice, or a design gate under broad or full autonomy, kept as a closed visual-review gate without a choice. A decision under any other autonomy is refused with autonomy_not_full, a design gate under conservative autonomy with policy_not_in_force naming autonomy, and any other kind with policy_not_covering naming kind.",
                    properties: {
                      op: { const: "decide" },
                      kind: { type: "string", enum: ["decision", "visual-review"], description: "decision by default, which needs context, options, recommended, and choice the id of one option; visual-review for a design gate that autonomy accepts, which needs slice and choice approve." },
                      slice: { type: "string", minLength: 1, description: "The slice the decision concerns; required for a visual-review decision, the slice whose design it accepts." },
                      question: { type: "string", minLength: 1, maxLength: 4000, description: "The question the run decided, one or two plain sentences." },
                      context: { type: "string", minLength: 1, maxLength: 8000, description: "Markdown on what happened, what the choice changes, and how to undo it." },
                      artifacts: { type: "array", maxItems: 50, items: { type: "string", minLength: 1 } },
                      options: {
                        type: "array",
                        minItems: 1,
                        maxItems: 8,
                        items: { type: "object", required: ["id", "label", "consequence"], additionalProperties: false, properties: { id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,39}$" }, label: { type: "string", minLength: 1, maxLength: 200 }, consequence: { type: "string", minLength: 1, maxLength: 300 } } }
                      },
                      recommended: {
                        type: "object",
                        required: ["reason"],
                        additionalProperties: false,
                        properties: { option: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,39}$" }, reason: { type: "string", minLength: 1, maxLength: 500 } }
                      },
                      choice: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,39}$", description: "The id of the option the run chose, or approve for a visual-review decision." },
                      reason: { type: "string", minLength: 1, maxLength: 1000, description: "Why the run chose it, which the review browser shows with a closed decision; a closed visual-review gate reads that broad or full autonomy accepted the design without asking." }
                    }
                  },
                  {
                    type: "object",
                    required: ["op", "id"],
                    additionalProperties: false,
                    properties: { op: { const: "resolve" }, id: { type: "string", minLength: 1 }, quote: { type: "string", minLength: 1, maxLength: 800, description: "The person's own words from the conversation that answer the gate, which Prism takes only where this session cannot reach a review app and only for a decision, assistance, or visual-review gate; it closes the gate with a reason that quotes them and records a quoted answer. Give no reason with it." }, choice: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,39}$", description: "For a decision gate: the id of the option the person chose, which the closed gate keeps as choice. An unanswered gate takes it only with quote, and a gate the person answered in the review app accepts only the option of that answer." }, reason: { type: "string", minLength: 1, maxLength: 1000, description: "For an unanswered gate without quote: why the question no longer applies, which records an agent's closing without an answer. The review app shows it with the closed question." } }
                  }
                ]
              }
            },
            pending: { type: "array", items: { oneOf: [{ type: "string", minLength: 1 }, { type: "object" }] } },
            next: { type: "array", items: { type: "string", minLength: 1 } },
            evidence: { type: "array", items: { type: "string", minLength: 1 } }
          }
        }
      },
      required: ["projectRoot", "initiative", "expectedRevision", "changes"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
];
