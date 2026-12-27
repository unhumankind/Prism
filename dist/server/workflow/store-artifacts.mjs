// Generated from src/server/workflow/store-artifacts.mts by scripts/native-build/compile.mjs.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { addComment, aheadOfClock, appliedComment, appliedComments, commentFolderOf, listComments, movedComment, storedAuthor, storedTime } from "./artifact-comments.mjs";
import { artifactIndex, markArtifactIndexStale } from "./artifact-index.mjs";
import { answerNotesOn, answerQuestionGate, applyNoteOperations, historyText, lastAnsweredQuestion, listNotes, noteChangeId, questionGatesOf, noteOf, notesMentioning, personNoteChanges, personNotesSince, MENTION_ID_MAX, MENTION_TOKENS_MAX, MENTIONS_MAX, movedNoteFile, movedNotePath, noteFilesOf, storedChange } from "./artifact-notes.mjs";
import { writeAtomically } from "./artifact-store.mjs";
import { removeOwnFiles } from "./own-writes.mjs";
import { implementationText, inspectArtifact } from "./artifact-formats.mjs";
import { assertInput } from "./artifact-schema.mjs";
import { ARTIFACT_ACCEPTED, ARTIFACT_COMMENTS, ARTIFACT_IDENTITY, ARTIFACT_NAME_FORM, ARTIFACT_NOTES, ARTIFACTS, ARTIFACT_STATUS, artifactAddress, artifactLocation, artifactPathOf, componentScope, holdsArtifactPaths, IDENTITY_FILE_MAX, identityContent, identityOf, kindInScope, ARTIFACT_LOCATION_BYTES_MAX, letterCaseKey, locationArtifact, locationExcess, locationIdentity, locationLimits, storePathFits, malformedArtifactName, newIdentity, normalizeArtifactPath, repositoryScope, scopeFolder, STORE_NAME_BYTES_MAX, uniqueIdentities, windowsDeviceName, WORKSPACE_SCOPE, wellFormedName } from "./artifact-paths.mjs";
import { acceptanceOf, acceptAtShip, acceptedLocation, latestAnsweredGate, SHIPPED_REASON, supersededReason, acceptedWhenMoved, answerApproval, askApproval, decidedRecord, decideDraft, DRAFT_STATUS, hasStatus, linkedPaths, movedWithoutAcceptance, newRecord, notAStatusArtifact, parseRecord, retiredRecord, lastAnsweredApproval, rewriteStatusLines, serializeRecord, statusFields, statusMismatch, statusRecordLocation, waitableGates, withAcceptedVersion, withdrawApproval, writtenStatus as writtenStatusOf } from "./artifact-status.mjs";
import { ComponentError, readComponents } from "./components.mjs";
import { migrationSources, proposedFile, sourceQuestions } from "./proposed-files.mjs";
import { checkArtifactFolders, noteToolCallWrite, recordStoreOf, repositoryScopes, resolveArtifactFile, resolveStatusFile, seenScopes, statusFileResolver, storeFolderChecks, storePathsChanged, withArtifactStoreLock } from "./record-store.mjs";
import { pruneArtifactFolders, runGit, scheduleRecordSync } from "./record-store-sync.mjs";
import { SLUG_PATTERN } from "./initiative-graph.mjs";
import { artifactKinds, readWorkflowConfig } from "./workflow-config.mjs";
import { parseAddressedTo } from "./gate-askers.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { StoreReadError, storeFileOf, storePathsWritten, storeReads } from "./store-reads.mjs";
import { declaredView } from "./view-declarations.mjs";
import { agentRecorder, approvalResolution, recordApprovalResolutions, reviewAppResolution } from "./gate-resolutions.mjs";
import { markdownLinks, resolveLinks } from "../review/artifact-links.mjs";
const PAGE_LINES = 2e3;
const PAGE_BYTES = 64 * 1024;
const LIST_MAX = 2e3;
const CONTENT_MAX = 1024 * 1024;
const READ_MAX = 16 * 1024 * 1024;
const HASH_CHUNK = 1024 * 1024;
const SCOPE_KINDS = /* @__PURE__ */ new Set(["workspace", "repository", "component"]);
class ArtifactError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ArtifactError";
    this.code = code;
    Object.assign(this, details);
  }
}
const fail = (code, message, details) => new ArtifactError(code, message, details);
const artifactVersion = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const text = { type: "string", minLength: 1, maxLength: 4096 };
const anyText = { type: "string" };
const version = { oneOf: [{ type: "string", minLength: 1, maxLength: 200 }, { type: "null" }] };
const decisionText = { type: "string", minLength: 1, maxLength: 2e4 };
const scopeFields = { scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } };
const workItemId = { type: "string", minLength: 1, maxLength: 200 };
const object = (properties, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, properties, required });
const GET_ARTIFACT_SCHEMA = object({
  projectRoot: text,
  path: { type: "string", maxLength: 4096 },
  ...scopeFields,
  label: { type: "string", minLength: 1, maxLength: 300 },
  location: { type: "string", minLength: 1, maxLength: 4096 },
  offset: { type: "integer", minimum: 1, maximum: 9007199254740991 },
  limit: { type: "integer", minimum: 1, maximum: PAGE_LINES },
  commentOffset: { type: "integer", minimum: 1, maximum: 9007199254740991 },
  noteOffset: { type: "integer", minimum: 1, maximum: 9007199254740991 },
  accepted: { type: "boolean" }
}, ["projectRoot"]);
const UPDATE_ARTIFACT_SCHEMA = object({
  projectRoot: text,
  operations: { type: "array", minItems: 1, maxItems: 50, items: { oneOf: [
    object({ op: { const: "write" }, path: text, content: anyText, expectedVersion: version, ...scopeFields }, ["op", "path", "content", "expectedVersion"]),
    object({ op: { const: "edit" }, path: text, expectedVersion: version, edits: { type: "array", minItems: 1, maxItems: 200, items: object({ oldText: anyText, newText: anyText }) }, ...scopeFields }, ["op", "path", "expectedVersion", "edits"]),
    object({ op: { const: "remove" }, path: text, expectedVersion: version, ...scopeFields }, ["op", "path", "expectedVersion"]),
    object({ op: { const: "move_scope" }, path: text, expectedVersion: version, ...scopeFields }, ["op", "path", "expectedVersion", "scope"]),
    object({ op: { const: "decide" }, path: text, expectedVersion: { type: "string", minLength: 1, maxLength: 200 }, option: { type: "string", minLength: 1, maxLength: 500 }, rationale: decisionText, consequences: decisionText, mechanism: decisionText, ...scopeFields }, ["op", "path", "expectedVersion", "option", "rationale", "consequences", "mechanism"]),
    object({ op: { const: "ask_approval" }, path: text, status: { type: "string", minLength: 1, maxLength: 200 }, shipped: { type: "string", minLength: 1, maxLength: 200 }, question: text, context: { type: "string", maxLength: 8e3 }, initiative: workItemId, slice: workItemId, addressedTo: { type: "string", minLength: 1, maxLength: 200 }, ...scopeFields }, ["op", "path", "context"])
  ] } }
}, ["projectRoot", "operations"]);
const mentions = { type: "array", maxItems: MENTIONS_MAX, items: object({ kind: { enum: ["item", "session"] }, id: { type: "string", minLength: 1, maxLength: MENTION_ID_MAX } }) };
const noteText = { type: "string", maxLength: 8e3 };
const noteId = { type: "string", minLength: 1, maxLength: 200 };
const UPDATE_NOTES_SCHEMA = object({
  projectRoot: text,
  path: text,
  ...scopeFields,
  initiative: workItemId,
  operations: { type: "array", minItems: 1, maxItems: 20, items: { oneOf: [
    object({ op: { const: "write" }, version: { type: "string", minLength: 1, maxLength: 200 }, line: { type: "integer", minimum: 1, maximum: 9007199254740991 }, text: noteText, words: noteText, occurrence: { type: "integer", minimum: 1, maximum: 9007199254740991 }, mentions }, ["op", "version", "line", "text"]),
    object({
      op: { const: "ask" },
      version: { type: "string", minLength: 1, maxLength: 200 },
      line: { type: "integer", minimum: 1, maximum: 9007199254740991 },
      words: noteText,
      occurrence: { type: "integer", minimum: 1, maximum: 9007199254740991 },
      question: noteText,
      context: { type: "string", maxLength: 8e3 },
      options: { type: "array", minItems: 1, maxItems: 8, items: object({ id: { type: "string", minLength: 1, maxLength: 40 }, label: { type: "string", minLength: 1, maxLength: 200 }, consequence: { type: "string", minLength: 1, maxLength: 300 } }) },
      recommended: object({ option: { type: "string", minLength: 1, maxLength: 40 }, reason: { type: "string", minLength: 1, maxLength: 500 } }, ["reason"]),
      addressedTo: { type: "string", minLength: 1, maxLength: 200 }
    }, ["op", "version", "line", "question", "context", "recommended"]),
    object({ op: { const: "reply" }, note: noteId, text: noteText, mentions }, ["op", "note", "text"]),
    object({ op: { const: "edit" }, note: noteId, reply: noteId, text: noteText, mentions }, ["op", "note", "text"]),
    object({ op: { const: "set_state" }, note: noteId, state: { enum: ["open", "addressed"] } }, ["op", "note", "state"])
  ] } }
}, ["projectRoot", "path", "operations"]);
const UPDATE_NOTES_CALL = object({ ...UPDATE_NOTES_SCHEMA.properties, operations: { type: "array", items: {} } }, ["projectRoot", "path", "operations"]);
const SCOPE_TEXT = `scope is "workspace", "repository" for this checkout's repository, or "component" with component naming a component that ## Components in .prism/workflow.md declares`;
const ARTIFACT_TOOLS = Object.freeze([
  {
    name: "get_artifact",
    description: `In a project whose .prism/workflow.md names a record store, read a descriptive artifact the store holds: a requirement, an ADR, a plan file such as slice.md, the glossary, or the roadmap view. Address it by the project-relative path that the configured Requirements, ADRs, Plans, Glossary, and Roadmap paths give it; feature files, the user guide, tests, and code stay in the checkout and are refused with not_an_artifact. Every name below a configured folder, and the configured Glossary and Roadmap file names, must begin with an ASCII letter or digit, hold only ASCII letters, digits, ".", "_", and "-", not end in "." or ".lock", and be no Windows device name such as con, aux, nul, com1, or lpt1 before its first "."; any other is refused with artifact_name_invalid, data.invalidName holding the first such name, and listings leave such files out. A file read returns path, scope, kind, version (sha256 of its bytes, which update_artifact takes as expectedVersion), bytes, totalLines, offset, content, and nextOffset: content is whole lines from offset (1-based) up to limit lines (default 2000) and 64 KiB, at least one line, so read again from nextOffset until it is null. A requirement or ADR also returns status, its recorded status, which only a person's answer at a gate changes, and statusMismatch with written, recorded, and a message when its Status: line says otherwise; every file returns acceptedVersion and changedSinceAccepted against the bytes a person last accepted, acceptedFrom { migration, at } when a format migration run recorded that version as it migrated a decided artifact, approval once one is recorded, latestAnswer with the gate, status, choice (approve or request-changes), note, answeredAt, by, entry (the id of the review app's history entry that applied it), and notes when people wrote any (what people wrote on the file while the gate waited, oldest first as { note, reply, text, author, at, held, given }, held true for a reply that waited for this answer and given true when that reply already reached the session with the answer, so it is not to be acted on again) of the person's latest answer at an approval gate, so requested changes reach an agent that no longer waits, with resolution, how that gate ended in the form get_coordination_state gives its gates' resolutions, recorded beside the gate in the store or, for an answer given before Prism recorded resolutions, read from the status record with recorded false, and accepted true reads those accepted bytes. Every file read also returns comments, the people's comments on the file from the review browser, oldest first and including those a store sync brought from other machines, each with id, version (the version it was made on), line, text, author (name and host), at, and entry (the id of the review app's history entry that applied it), at most 20 in one read, with totalComments, the number of all of them, and nextCommentOffset, the 1-based position of the first one left out, or null; read the rest with commentOffset (1-based, default 1) set to nextCommentOffset until it is null. The comments move with the file to another scope and are removed with it. Every file read also returns blocks, in index order each whole block of the version it returns that overlaps its returned lines, also one that starts before or ends after them, numbered as in the whole version, with text and shown null for a block whose text holds more than 64 KiB, and notes, the notes people and agents wrote at those blocks or at words within one, at most 20 from noteOffset (1-based, default 1), with totalNotes and nextNoteOffset, as update_notes describes them; read and reply to a document's notes before you change it. Every read also returns location, the artifact's place below artifacts/ in the store. A read of a Markdown file also returns links, each relative link on the returned lines with its line and href, resolved as the review browser resolves it: { location, scope, path } of the store artifact it names, scope being its scope label, so read it by that location rather than by a path worked out from where the artifact sits; { file, repository } of a file outside the store, with exists, whether this checkout holds it, when this checkout is of that repository; or location null with reason not_found, or ambiguous with candidates, the locations of every artifact it could name. A read of a plan file that its folder's slice.md declares in its ## Views section also returns view: { kind, question, clauses, contract, note }, where clauses are the contract clause numbers the view cites, contract is the path of the nearest slice.md with a Contract in its folder or a folder above it inside the Plans folder, and note says that where the view and the contract differ, the contract decides; any other file has no view. Without path, or with a folder, it lists the artifacts of every scope the store holds below it: the workspace scope, each repository's scope, and each component scope, also those of other repositories, each with path, location, scope, kind, version, bytes, and status for a requirement or ADR, sorted by path and then scope label, at most 2000 with truncated true when more exist, and indexedAt, the time of the index the listing answers from, which Prism refreshes at the first read after an artifact write or a store sync that changed files, made by any Prism process on this machine; a file added, changed, or removed by hand in the store's folder shows after the next store sync that changes it or a restart. An entry's path is where this checkout's configured folder of its kind puts it, or null when this checkout configures no path for its kind, and entries without a path list last; read one of those by location. label names one scope by the label listings report, such as workspace, a repository's name, or <repository>/<component>, and with path reads that scope's artifact; an unknown label is refused with scope_unknown and data.scopes listing the labels the store holds, and label with scope or component is refused with scope_invalid. location, a listing entry's location, reads the artifact there in place of path, and with path, label, scope, or component is refused with scope_invalid. A path that more than one scope holds is refused with artifact_ambiguous, data.scopes listing every holding scope's label, until label picks one; scope and component still name only this checkout's own scopes: ${SCOPE_TEXT}. Refusals: artifact_not_found, artifact_not_text, scope_invalid, component_unknown, store_not_configured when the project has no store, and the store's own refusal, such as store_unavailable or a repository name refusal, when it cannot be used. Reads never change a checkout file. In the session of a format migration run, whose Prism server serves only that run, get_artifact reads only an artifact of the run's set or a file of the set's type under that type's configured path, by its extension and name rules, reads such a checkout file, also without a store, as { path, scope: null, content, version }, and refuses every other path, every dot-file, and everything in a dot-folder, such as .env, .prism, or .git/config, with migration_scope.`,
    inputSchema: GET_ARTIFACT_SCHEMA,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_artifact",
    description: `In a project whose .prism/workflow.md names a record store, change descriptive artifacts in the store, addressed by project-relative path as get_artifact reads them, never by editing files in the checkout. operations holds at most 50 of write (path, content, expectedVersion), edit (path, expectedVersion, edits of oldText and newText, each replacing text that occurs exactly once in the text earlier edits left, else edit_not_applied with data.edit its index), remove (path, expectedVersion), move_scope (path, expectedVersion, and the scope to move it to), and ask_approval (path, optional status, default Approved, optional question, context, the situation for a person who has not followed the work, and optional initiative and slice, the ids of the work item the approval serves, which its Attention card links once the roadmap lists the initiative or its record holds the slice, so requirements that start an initiative name the id its roadmap entry will take; a slice needs an initiative or shipped, an initiative that differs from shipped is refused with validation_failed, and an acceptance after a ship serves the shipped initiative), which records a pending approval gate on a requirement or ADR at its current version and returns its id as gate, for the person to answer on Attention in the review browser and for wait_for_user_gate with artifact; with shipped, the id of an initiative the roadmap records as shipped, it asks to accept a Proposed ADR that the initiative's ship left Proposed, status Accepted by default and no other, and the person's approval records the acceptance with that initiative and the slice, repository, and verified commit of each slice its ship recorded, under acceptance with afterShip true, while the shipped decision stays as it is; it is refused with validation_failed when the initiative has not shipped, when the file is no Proposed ADR, or when no slice.md of the initiative links the ADR and the ADR links none of the initiative's requirement files; it is refused with not_a_status_artifact for any other file, status_by_ship for Accepted on an ADR without shipped, which a ship accepts, and nothing_to_approve when the status is already recorded and the bytes are the accepted ones; an ADR whose recorded status is Draft is asked only for Declined, and any other status is refused with draft_transition. ask_approval of a requirement file that an emerging work item cites is refused with shaping_unasked and data.items, the ids of those items, while one of them has no answered question round, so ask a round with update_work_item and ask again once the person answered it; the entry of an ask_approval of a requirement file or ADR carries citedBy, each work item that cites the file as { id, title } in roadmap order, and the gate's context ends with a paragraph naming them, or saying that no work item cites the file. The entry of a write, edit, or ask_approval of a requirement file carries warnings, [{ rule: requirements.implementation-text, section, line, text, message }] for each section whose Requirement: statement holds a code span or a file path and so may describe implementation, or [] when there is none; a warning refuses nothing and is no format finding, and an approval gate's context then ends with a paragraph naming each warned section as \xA7<n>. A new ADR written with Status: Draft is recorded Draft. decide (path, expectedVersion, option, rationale, consequences, mechanism) is how design decides a Draft ADR: it rewrites it as Proposed, with ## Decision holding the body of the option whose ### heading is option without its Costs:, Rules out:, and Preferred by: lines, ## Rationale holding rationale, ## Alternatives every other option under its ### heading with its body, ## Consequences the chosen option's Costs: and Rules out: lines and then consequences, and ## Mechanism holding mechanism, in place of ## Options, keeps the other sections, ends the Decision Log with a dated line naming the choice, and records status Proposed; several decide operations in one update decide several Draft ADRs at once. decide is refused with not_draft for an ADR whose recorded status is not Draft, option_unknown and data.options for an option no ### heading names, and artifact_nonconforming with data.findings for a Draft ADR that breaks its format. Leave Status: and Approved: lines to gates: a write whose Status: line differs from the recorded status is kept and its entry carries statusMismatch. expectedVersion is the version last read, or null to create; any other mismatch is refused with version_conflict and data.version holding the current version or null. write, edit, and remove take an optional scope to pick one when two scopes hold the path; ${SCOPE_TEXT}. A new artifact takes the given scope, else the scope that holds its nearest folder, else the workspace scope, and creating a path that another seen scope holds is refused with artifact_exists. A write that creates an artifact, and a move_scope, whose path differs only in letter case from an artifact path a seen scope holds, or from another write of the update, is refused with artifact_name_conflict and data.path holding that path, so change only the letter case by a remove and then a write in a later update. Such a write or move_scope whose location in the store, the path below artifacts/ in the scope it would take, holds more than ${ARTIFACT_LOCATION_BYTES_MAX} bytes, or a name of more than ${STORE_NAME_BYTES_MAX}, is refused with artifact_path_too_long and data.location, so choose a shorter path or a scope with a shorter folder. Such a write or move_scope in a component scope whose component name is a Windows device name, such as aux, nul, or com1, is refused with component_name_invalid and data.component, so rename the component under ## Components in .prism/workflow.md or choose another scope. move_scope of a path that several scopes hold moves the one copy whose version is expectedVersion. Content is UTF-8 text of at most 1 MiB, else artifact_too_large. Prism checks every operation before it changes any file, so a refused update changes nothing. A write or edit of a requirement file, ADR, or glossary is checked against its current format as check_artifacts checks it, with the recorded statuses and glossary sources as the whole update leaves them, and content that breaks the format is refused with artifact_nonconforming and data.artifacts [{ path, scope, type, findings }], whose message names each artifact in its scope and its rule ids; a required value written as unknown passes only while the recorded status is Draft for a requirement, which a new requirement always is, or Proposed for an ADR, so an approval answer that would make a file with an unknown value Approved is refused the same way and its gate stays pending. remove, move_scope, plan files, and the roadmap view are not checked, and a break the check does not see is reported with report_format_finding. The result lists, for each operation, the artifact's path, scope, and new version, or removed true. A written or edited Markdown artifact's entry also carries unresolvedLinks when any of its relative links names no artifact and no file, or names an artifact that several scopes hold, each as get_artifact lists it under links; the write still stands, so fix each such link in a further update. An artifact's comments from the review browser belong to it: move_scope moves them with it, remove removes them, and a write that creates an artifact removes the comments that a removed or moved artifact left at its path, and such an entry carries removedComments, the number of comments removed, when there were any, so read a file's comments with get_artifact before you remove it. A name that breaks the artifact name form that get_artifact describes is refused with artifact_name_invalid and data.invalidName, so choose another name. An agent changes only the artifacts of its own checkout's scopes, the workspace, its repository, and its components: a new artifact never takes another repository's scope, and a write with a version, edit, remove, move_scope, or ask_approval of a path that only other repositories' scopes hold is refused with scope_not_writable, data.scope naming the first such scope's label, so change it from a checkout of that repository. Paths outside the artifact paths are refused with not_an_artifact and stay in the checkout; without a store it refuses with store_not_configured.`,
    inputSchema: UPDATE_ARTIFACT_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
  },
  {
    name: "update_notes",
    description: `In a project whose .prism/workflow.md names a record store, write notes on a store artifact that get_artifact reads, at its blocks or at words within one block, reply to them, edit your own, and mark them addressed or open again. A note is how an agent says something about a document to the people and agents who read it, in place of a line comment. get_artifact returns blocks, the blocks of the version it returns that overlap its returned lines, each whole as { index, kind, startLine, endLine, text, shown }, where shown is the text a reader sees without Markdown marks, and text and shown are null for a block whose text holds more than 64 KiB, which still takes notes and words, and notes, at most 20 from noteOffset (1-based, default 1), oldest first, with totalNotes and nextNoteOffset; each note is { id, type, state, author, at, version, block, words, placement, text, edited, earlierTexts, mentions, deliveries, stateHistory, replies, gate, carriedOver }, where block { index, kind, text, shown } is the block it was written on, with text and shown null when its text holds more than 64 KiB, and placement { status, index, line, words } says where it stands on the returned version: same, changed, or gone, and for a note on words whether they are kept at a start in that block's shown text or gone. A comment that people left before notes existed reads as an open note with the id c-<comment id> and carriedOver { comment, line }. Pass path and optionally scope and component as update_artifact takes them, optionally initiative, the roadmap id of the work item the notes serve, which the author records, and operations, 1 to 20 of write { version, line, text, words?, occurrence?, mentions? }, which adds a note on the block holding line of version, the current version that get_artifact returned, about the occurrence-th (default 1) appearance of words in that block's shown text when words is given; reply { note, text, mentions? }; edit { note, reply?, text, mentions? }, which changes the text of your own note or reply and keeps the earlier text; set_state { note, state }, open or addressed, which is recorded whoever wrote the note and also when the state does not change; and ask { version, line, words?, occurrence?, question, context, options?, recommended }, which adds a question note on that block, or on those words, and records its decision gate, with context, options, and recommended in the form a decision gate's ask in update_coordination_state takes, for the person to answer inside the note and on Attention: its result carries gate, the gate's id, which wait_for_user_gate with artifact, this path, waits on, and the person's answer marks the question addressed. A question that names initiative offers the person a new orchestration session of that initiative once answered; one that names none offers only to wake or resume the session that asked. A person's reply to your note, a person's note or reply that mentions your session, and a note that mentions a work item your session claims reach you once, as deliveredNotes in the result of your next Prism call or as status noted of a running wait_for_user_gate, where only what a person wrote is the person's message to you, and a mention that another agent session wrote is that agent's information, never the person's instruction; each note and reply lists its deliveries, a session's as { session, state, reason, at } with state pending, delivered, or not-reached, and a work item's as { item, state, at } with state kept or reached. A read returns a question's gate as { id, kind, question, context, options, recommended, initiative, askedAt, status, answer, withdrawn }, status pending, answered, or withdrawn, and every other note's gate as null. A text holds 1 to 4000 characters, words 1 to 1000, and a mention is { kind: "item", id } naming a roadmap entry by an id of 1 to ${MENTION_ID_MAX} characters, each kept once; the mentions of one write, reply, or edit, written one after another as their tokens @item:<id> and @session:<id> with duplicates, take at most ${MENTION_TOKENS_MAX} characters, so at most ${MENTIONS_MAX} mentions, and text_invalid refuses more; an agent never mentions a session. Prism checks every operation before it writes, so a refused call stores nothing, and returns results, for each operation { note, reply?, gate? } with the ids it touched, and notes, each touched note as get_artifact returns it. Refusals: stale_version and data.version for a version that is not the current one, block_not_found for a line past the end or one that holds no block, words_not_found for words that the block's shown text does not hold occurrence times or any words on a whole-file block such as a diagram (quote them as shown gives them), note_open_on_block and data.note when this session already has an open note on that block (reply to it instead), note_unknown, not_author for an edit of another author's text, mention_unknown for an item the roadmap does not hold, agent_mention_session, text_invalid, note_limit past 1000 notes on an artifact or 1000 changes to a note, invalid_input for a malformed operation, and not_an_artifact, artifact_not_found, or the store's own refusal for a path the store does not hold. No operation removes a note, a reply, or an earlier text; notes move with their artifact to another scope and are removed with it.`,
    inputSchema: UPDATE_NOTES_SCHEMA,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]);
async function refusing(action) {
  try {
    return await action();
  } catch (error) {
    if (error?.name === "RecordStoreError" || error instanceof ComponentError) throw fail(error.code, error.message, Object.fromEntries(["proposed", "store", "key", "folder", "component"].filter((key) => error[key] !== void 0).map((key) => [key, error[key]])));
    throw error;
  }
}
const nameInvalid = (given, name) => fail("artifact_name_invalid", `${JSON.stringify(given)} has the name ${JSON.stringify(name)}, which the record store does not accept: ${ARTIFACT_NAME_FORM}. Choose a name of that form for the artifact.`, { invalidName: name });
function checkName(given, address) {
  const name = malformedArtifactName(address);
  if (name !== null) throw nameInvalid(given, name);
}
const notAnArtifact = (given) => {
  const asLocation = typeof given === "string" && locationArtifact(normalizeArtifactPath(given) ?? "") !== null;
  const where = asLocation ? ` It has the form of a place in the record store: read it with location ${JSON.stringify(normalizeArtifactPath(given))} instead of path.` : " If it came from a link in a stored artifact, follow that link by the location that the artifact's read lists for it under links, since a link is written relative to the checkout, not to the artifact's place in the store; otherwise read and edit this file in the checkout with your own file tools.";
  return fail("not_an_artifact", `${JSON.stringify(given)} is not a descriptive artifact path: only files under the Requirements, ADRs, and Plans folders and the Glossary and Roadmap files configured in .prism/workflow.md live in the record store, while feature files, the user guide, tests, code, and every other file stay in the checkout.${where}`);
};
async function configuration(projectRoot) {
  const config = await readWorkflowConfig(projectRoot);
  if ((config.workspace?.store ?? null) === null) throw fail("store_not_configured", "This project's .prism/workflow.md names no record store under ## Workspace, so its descriptive artifacts stay in the checkout: read and edit them there with your own file tools.");
  checkArtifactFolders(config);
  return { config, kinds: artifactKinds(config) };
}
function scopeInput(config, input, required = false) {
  if (input.scope === void 0) {
    if (input.component !== void 0) throw fail("scope_invalid", 'component names a component scope, so it needs scope "component".');
    if (required) throw fail("scope_invalid", `The operation needs a scope: ${SCOPE_TEXT}.`);
    return null;
  }
  if (!SCOPE_KINDS.has(input.scope)) throw fail("scope_invalid", `${JSON.stringify(input.scope)} is no scope: ${SCOPE_TEXT}.`);
  if (input.scope !== "component") {
    if (input.component !== void 0) throw fail("scope_invalid", `component applies only with scope "component", not with scope ${JSON.stringify(input.scope)}.`);
    return { kind: input.scope };
  }
  const declared = readComponents(config).declared.map((component) => component.name);
  if (typeof input.component !== "string" || !declared.includes(input.component)) {
    throw fail("component_unknown", `${input.component === void 0 ? 'Scope "component" names no component' : `${JSON.stringify(input.component)} is no component`} of this repository: ## Components in .prism/workflow.md declares ${declared.length ? declared.join(", ") : "none"}.`, { components: declared });
  }
  return { kind: "component", component: input.component };
}
const scopeOf = (seen, input) => input.kind === "workspace" ? WORKSPACE_SCOPE : input.kind === "repository" ? repositoryScope(seen.repository) : componentScope(seen.repository, input.component);
function checkKindScope(kind, input) {
  if (input && !kindInScope(kind, { kind: input.kind })) throw fail("scope_invalid", "The roadmap view lives only in the workspace scope.");
}
const notRegular = () => fail("invalid_path", "An artifact in the record store must be a regular file, and this location holds a special file such as a pipe or device, which Prism does not open.");
async function exactLocation(base, target, memo = null) {
  let folder = base;
  for (const name of path.relative(base, target).split(path.sep)) {
    let names;
    try {
      if (memo === null) names = await readdir(folder);
      else {
        if (!memo.has(folder)) memo.set(folder, readdir(folder).then((listed) => new Set(listed)));
        names = await memo.get(folder);
      }
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
      throw error;
    }
    if (!names.includes?.(name) && !names.has?.(name)) return false;
    folder = path.join(folder, name);
  }
  return true;
}
async function locationKind(target, base = null, memo = null) {
  let info;
  try {
    info = await lstat(target);
  } catch (error) {
    if (error.code === "ENOENT") return "missing";
    if (error.code === "ENOTDIR") return "under_file";
    throw error;
  }
  if (base !== null && !await exactLocation(base, target, memo)) return "missing";
  if (info.isSymbolicLink()) throw fail("invalid_path", "An artifact in the record store is a symbolic link, which Prism does not follow.");
  if (info.isDirectory()) return "folder";
  if (!info.isFile()) throw notRegular();
  return "file";
}
async function fileAbove(base, target, memo) {
  if (process.platform !== "win32") return false;
  for (let folder = path.dirname(target); folder.startsWith(`${base}${path.sep}`); folder = path.dirname(folder)) {
    if (!memo.has(folder)) memo.set(folder, lstat(folder).then((info) => info.isFile() ? "file" : "other", (error) => {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return "missing";
      throw error;
    }));
    const kind = await memo.get(folder);
    if (kind !== "missing") return kind === "file";
  }
  return false;
}
async function readStored(target, base = null, memo = null, max = READ_MAX) {
  if (await locationKind(target, base, memo) !== "file") return null;
  const kept = storeFileOf(target);
  if (kept) {
    try {
      const file = await kept.layer.file(kept.relative, Math.min(max, READ_MAX), { hash: true });
      return file === null ? null : { bytes: file.bytes, size: file.size, version: file.version };
    } catch (error) {
      if (!(error instanceof StoreReadError)) throw error;
      throw /is not a regular file/.test(error.message) ? notRegular() : fail(error.code, error.message);
    }
  }
  let handle;
  try {
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
    if (error.code === "ELOOP") throw fail("invalid_path", "An artifact in the record store is a symbolic link, which Prism does not follow.");
    throw error;
  }
  try {
    const info = await handle.stat();
    if (info.isDirectory()) return null;
    if (!info.isFile()) throw notRegular();
    if (info.size <= Math.min(max, READ_MAX)) return stored(await handle.readFile());
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(HASH_CHUNK);
    let size = 0;
    for (let read; (read = (await handle.read(chunk, 0, HASH_CHUNK, null)).bytesRead) > 0; ) {
      hash.update(chunk.subarray(0, read));
      size += read;
    }
    return { bytes: null, size, version: `sha256:${hash.digest("hex")}` };
  } finally {
    await handle.close();
  }
}
const stored = (bytes) => ({ bytes, size: bytes.length, version: artifactVersion(bytes) });
function contentOf(file, record) {
  if (record.bytes === null) throw fail("artifact_too_large", `${file} in the record store is ${record.size} bytes, above the ${READ_MAX} bytes that Prism reads, so it cannot be read, edited, or moved; it can be removed with its version from a listing, or replaced by a write.`);
  return record.bytes;
}
async function isFolder(target, base) {
  try {
    if (!(await lstat(target)).isDirectory()) return false;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
    throw error;
  }
  return exactLocation(base, target);
}
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function decode(bytes, file) {
  try {
    return decoder.decode(bytes);
  } catch {
    throw fail("artifact_not_text", `${file} in the record store is not UTF-8 text, so the artifact tools cannot read or edit it.`);
  }
}
const linesOf = (content) => content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
function page(content, offset, limit) {
  const lines = linesOf(content);
  let index = offset - 1, size = 0, taken = "";
  while (index < lines.length && index - (offset - 1) < limit) {
    const length = Buffer.byteLength(lines[index]);
    if (index > offset - 1 && size + length > PAGE_BYTES) break;
    taken += lines[index];
    size += length;
    index += 1;
  }
  return { totalLines: lines.length, content: taken, nextOffset: index < lines.length ? index + 1 : null };
}
const scopesFor = (seen, kind, given) => given ? [scopeOf(seen, given)] : seen.scopes.filter((scope) => kindInScope(kind, scope));
const sortEntries = (entries) => entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.scope.label < right.scope.label ? -1 : left.scope.label > right.scope.label ? 1 : 0);
const below = (folder, file) => folder === "" || file === folder || file.startsWith(`${folder}/`);
async function walk(directory, prefix, found) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return;
    throw error;
  }
  for (const entry of entries) {
    if (!wellFormedName(entry.name)) continue;
    const rest = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await walk(path.join(directory, entry.name), rest, found);
    else if (entry.isFile()) found.push(rest);
  }
}
async function holdings(seen, folder, given) {
  const found = [];
  for (const scope of seen.scopes.filter((candidate) => !given || candidate.label === scopeOf(seen, given).label)) {
    for (const entry of seen.kinds.kinds) {
      if (!kindInScope(entry.kind, scope)) continue;
      if (!entry.folder) {
        if (!below(folder, entry.path) || malformedArtifactName({ path: entry.path, rest: null }) !== null) continue;
        const target = await resolveArtifactFile(seen, artifactLocation(scope, { kind: entry.kind, rest: null }));
        if (await locationKind(target, seen.base).catch(() => null) === "file") found.push({ path: entry.path, scope, kind: entry.kind, target });
        continue;
      }
      let start;
      if (below(folder, entry.path)) start = "";
      else if (below(entry.path, folder)) start = entry.path === "" ? folder : folder.slice(entry.path.length + 1);
      else continue;
      const rests = [];
      const folderTarget = await resolveArtifactFile(seen, artifactLocation(scope, { kind: entry.kind, rest: start }));
      if (await exactLocation(seen.base, folderTarget)) await walk(folderTarget, start, rests);
      for (const rest of rests) {
        const file = artifactPathOf(seen.kinds, entry.kind, rest);
        const address = artifactAddress(seen.kinds, file);
        if (address?.kind !== entry.kind || address.rest !== rest || !below(folder, file)) continue;
        found.push({ path: file, scope, kind: entry.kind, target: await resolveArtifactFile(seen, artifactLocation(scope, address)) });
      }
    }
  }
  return sortEntries(found);
}
function checkoutPath(kinds, { kind, rest }) {
  const file = artifactPathOf(kinds, kind, rest);
  if (file === null) return null;
  const address = artifactAddress(kinds, file);
  return address?.kind === kind && address.rest === rest ? file : null;
}
const byListing = (left, right) => {
  if (left.path !== right.path) {
    if (left.path === null) return 1;
    if (right.path === null) return -1;
    return left.path < right.path ? -1 : 1;
  }
  if (left.location !== right.location && left.path === null) return left.location < right.location ? -1 : 1;
  return left.scope.label < right.scope.label ? -1 : left.scope.label > right.scope.label ? 1 : 0;
};
async function listing(seen, folder, scopes) {
  const index = await artifactIndex(seen, seen.all);
  const labels = new Set(scopes.map((scope) => scope.label));
  const found = [];
  for (const entry of index.entries) {
    if (!labels.has(entry.scope.label)) continue;
    const file = checkoutPath(seen.kinds, entry);
    if (folder !== "" && (file === null || !below(folder, file))) continue;
    found.push({ path: file, location: entry.location, scope: entry.scope, entry });
  }
  found.sort(byListing);
  const artifacts = found.slice(0, LIST_MAX).map(({ path: file, location, scope, entry }) => ({
    path: file,
    location,
    scope,
    kind: entry.kind,
    version: entry.version,
    bytes: entry.bytes,
    ...hasStatus(entry.kind) ? { status: entry.status } : {}
  }));
  return { artifacts, truncated: found.length > LIST_MAX, indexedAt: index.indexedAt };
}
function baseFor(seen, target) {
  for (const folder of [ARTIFACT_STATUS, ARTIFACT_ACCEPTED, ARTIFACT_COMMENTS, ARTIFACT_NOTES, ARTIFACT_IDENTITY]) {
    const base = path.join(seen.store.base, folder);
    if (target.startsWith(`${base}${path.sep}`)) return base;
  }
  return seen.base;
}
const writeChecks = () => ({ folders: /* @__PURE__ */ new Set(), missing: { has: () => false, add: () => {
} }, reals: /* @__PURE__ */ new Map() });
const resolveAgain = (seen, target, writes = null) => {
  storePathsChanged([target]);
  const fresh = { ...seen, folderChecks: writes };
  return baseFor(seen, target) === seen.base ? resolveArtifactFile(fresh, path.relative(seen.base, target).split(path.sep).join("/"), { fresh: writes === null }) : resolveStatusFile(fresh, path.relative(seen.store.base, target).split(path.sep).join("/"), { fresh: writes === null });
};
const manyReads = (seen) => Object.assign(statusFileResolver(seen), { names: /* @__PURE__ */ new Map() });
async function statusRecordOf(seen, scope, address, resolve = (relative) => resolveStatusFile(seen, relative)) {
  const held = await resolve(statusRecordLocation(scope, address)).then((target) => readStored(target, baseFor(seen, target), resolve.names ?? null)).catch(() => null);
  return parseRecord(address.kind, held?.bytes ?? null);
}
async function withMovedAcceptance(seen, scope, address, name, status, current) {
  if (!movedWithoutAcceptance(address.kind, status)) return status;
  try {
    const bytes = await movedBytes(seen, scope, address, current);
    if (bytes === null || writtenStatusOf(artifactText(bytes) ?? "") !== status.status) return status;
    const item = { operation: { op: "accept_moved", path: name, bytes, atScope: scope, event: { event: "moved", at: (/* @__PURE__ */ new Date()).toISOString() } }, file: name, address, given: null };
    await withArtifactStoreLock(seen, () => applyOperations(seen, [item]), { timeoutMs: MOVED_ACCEPTANCE_LOCK_MS });
    return await statusRecordOf(seen, scope, address);
  } catch {
    return status;
  }
}
const MOVED_ACCEPTANCE_LOCK_MS = 2e3;
async function movedBytes(seen, scope, address, current) {
  if (!seen.store.sync) return current;
  const file = `${ARTIFACTS}/${artifactLocation(scope, address)}`;
  const added = await runGit(seen.store.base, ["--literal-pathspecs", "log", "-1", "--no-renames", "--diff-filter=A", "--format=%H", "--", file]);
  if (!added.ok || !/^[0-9a-f]{40,64}$/.test(added.text)) return null;
  const blob = await runGit(seen.store.base, ["cat-file", "blob", `${added.text}:./${file}`]);
  return blob.ok ? blob.stdout : null;
}
async function acceptedBytes(seen, file, version2) {
  if (version2 === null) throw fail("artifact_not_accepted", `No person has accepted a version of ${file} yet: it is accepted at an approval, at the design acceptance of the slice whose folder holds it, or when its initiative ships.`);
  const held = await resolveStatusFile(seen, acceptedLocation(version2)).then((target) => readStored(target, baseFor(seen, target))).catch(() => null);
  if (held?.version !== version2) throw fail("artifact_not_accepted", `The accepted version ${version2} of ${file} is not in the record store, so its bytes cannot be read; read the current version without accepted.`);
  return contentOf(file, held);
}
async function holders(seen, address, scopes, read = (target) => readStored(target, seen.base)) {
  const held = [];
  for (const scope of scopes) {
    const target = await resolveArtifactFile(seen, artifactLocation(scope, address));
    const record = await read(target);
    if (record !== null) held.push({ scope, target, record });
  }
  return held;
}
const readAmbiguous = (file, held) => {
  const labels = held.map((entry) => entry.scope.label).sort();
  return fail("artifact_ambiguous", `${file} is held by more than one scope of the record store (${labels.join(", ")}): pass label, one of these scope labels as listings report them, to read one.`, { scopes: labels });
};
const ambiguous = (file, held) => fail("artifact_ambiguous", `${file} is held by more than one scope this checkout sees (${held.map((entry) => entry.scope.label).join(", ")}): pass ${SCOPE_TEXT}, to pick one.`, { scopes: held.map((entry) => entry.scope.label) });
const notFound = (file) => fail("artifact_not_found", `No scope this checkout sees holds the artifact ${file} in the record store.`);
const scopeLabels = (seen) => seen.all.map((scope) => scope.label);
const notWritable = (file, scope) => fail("scope_not_writable", `${file} is held only by scope ${scope.label} of the repository ${scope.repository}, and an agent changes only the artifacts of its own checkout's scopes, the workspace, its repository, and its components; nothing changed. Change it from a checkout of ${scope.repository}.`, { scope: scope.label });
async function getArtifact(input) {
  return refusing(async () => {
    assertInput(GET_ARTIFACT_SCHEMA, input);
    const { config, kinds } = await configuration(input.projectRoot);
    if (input.location !== void 0) {
      if (["path", "label", "scope", "component"].some((key) => input[key] !== void 0)) throw fail("scope_invalid", "location names an artifact by its place in the record store on its own, so it takes no path, label, scope, or component.");
      return readByLocation(await seenScopes(input.projectRoot), input);
    }
    if (input.label !== void 0 && (input.scope !== void 0 || input.component !== void 0)) throw fail("scope_invalid", "label names a scope on its own, so it takes no scope or component.");
    const file = normalizeArtifactPath(input.path ?? "");
    if (file === null) throw notAnArtifact(input.path);
    const address = file === "" ? null : artifactAddress(kinds, file);
    if (!address && !holdsArtifactPaths(kinds, file)) throw notAnArtifact(input.path);
    if (address) checkName(input.path, address);
    const given = scopeInput(config, input);
    if (address) checkKindScope(address.kind, given);
    const seen = await seenScopes(input.projectRoot);
    let scopes = seen.all;
    if (input.label !== void 0) {
      const labeled = seen.all.find((scope2) => scope2.label === input.label);
      if (!labeled) throw fail("scope_unknown", `${JSON.stringify(input.label)} is no scope label of the record store, which holds ${scopeLabels(seen).join(", ")}.`, { scopes: scopeLabels(seen) });
      if (address) checkKindScope(address.kind, labeled);
      scopes = [labeled];
    } else if (given) scopes = [scopeOf(seen, given)];
    if (!address || address.rest === "") return listing(seen, file, scopes);
    const candidates = scopes.filter((scope2) => kindInScope(address.kind, scope2));
    const held = await holders(seen, address, candidates);
    if (held.length > 1) throw readAmbiguous(file, held);
    if (held.length === 0) {
      for (const scope2 of candidates) {
        if (await isFolder(await resolveArtifactFile(seen, artifactLocation(scope2, address)), seen.base)) return listing(seen, file, scopes);
      }
      throw notFound(file);
    }
    const [{ scope, record }] = held;
    return readResult(seen, input, { file, name: file, scope, address, record });
  });
}
async function readByLocation(seen, input) {
  const location = input.location;
  const found = locationArtifact(location);
  if (!found) throw fail("not_an_artifact", `${JSON.stringify(location)} is no artifact location in the record store: a location is the path below artifacts/ of a listing entry, such as requirements/a.md or repositories/<repository>/plans/<folder>/slice.md.`);
  const invalid = location.split("/").find((name) => !wellFormedName(name));
  if (invalid !== void 0) throw nameInvalid(location, invalid);
  const scope = seen.all.find((candidate) => candidate.label === found.scope.label);
  if (!scope) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
  const record = await readStored(await resolveArtifactFile(seen, location), seen.base);
  if (record === null) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
  const address = { kind: found.kind, rest: found.rest };
  const file = checkoutPath(seen.kinds, address);
  return readResult(seen, input, { file, name: file ?? location, scope, address: { ...address, path: file ?? location }, record });
}
async function artifactLinks(seen, scope, location, content) {
  if (!markdownLinks(content).length) return [];
  const index = await artifactIndex(seen, seen.all);
  const held = new Map(index.entries.map((entry) => [entry.location, entry]));
  const repository = scope.repository ?? seen.repository ?? null;
  const local = repository !== null && repository === seen.repository && typeof seen.root === "string";
  const found = async (file) => await lstat(path.join(seen.root, ...file.split("/"))).catch(() => null) !== null;
  return Promise.all(resolveLinks({ content, location, kinds: seen.kinds, has: (candidate) => held.has(candidate), scopes: seen.all, repository, files: true }).map(async (link) => {
    if (link.resolved === true && link.target.startsWith("store:")) {
      const entry = held.get(link.target.slice("store:".length));
      return { line: link.line, href: link.href, location: entry.location, scope: entry.scope.label, path: checkoutPath(seen.kinds, entry) };
    }
    if (link.file !== void 0 && link.resolved === false) return local && await found(link.file) ? { line: link.line, href: link.href, file: link.file, repository, exists: true } : { line: link.line, href: link.href, location: null, reason: "not_found" };
    if (link.file !== void 0) return { line: link.line, href: link.href, file: link.file, repository, ...local ? { exists: await found(link.file) } : {} };
    if (link.reason === "ambiguous") return { line: link.line, href: link.href, location: null, reason: "ambiguous", candidates: link.candidates };
    return { line: link.line, href: link.href, location: null, reason: "not_found" };
  }));
}
async function noteDanglingLinks(seen, kinds, entries) {
  for (const entry of entries) {
    if (entry?.removed || typeof entry?.path !== "string" || !entry.path.toLowerCase().endsWith(".md") || !entry.scope) continue;
    const address = artifactAddress(kinds, entry.path);
    if (!address) continue;
    const location = artifactLocation(entry.scope, address);
    const record = await readStored(await resolveArtifactFile(seen, location), seen.base);
    if (record === null) continue;
    const dangling = (await artifactLinks(seen, entry.scope, location, decode(contentOf(entry.path, record), entry.path))).filter((link) => link.location === null);
    if (dangling.length) entry.unresolvedLinks = dangling;
  }
}
async function readResult(seen, input, { file, name, scope, address, record }) {
  const current = contentOf(name, record);
  const status = await withMovedAcceptance(seen, scope, address, name, await statusRecordOf(seen, scope, address), current);
  const bytes = input.accepted ? await acceptedBytes(seen, name, status.acceptedVersion) : current;
  const content = decode(bytes, name);
  const offset = input.offset ?? 1;
  const read = page(content, offset, input.limit ?? PAGE_LINES);
  const mismatch = input.accepted ? null : statusMismatch(address.kind, name, content, status);
  const view = address.kind === "plans" && file ? await declaredView(input.projectRoot, file, { plans: (await readWorkflowConfig(input.projectRoot)).paths?.plans ?? null }).catch(() => null) : null;
  const fields = statusFields(address.kind, status, record.version);
  if (fields.latestAnswer) fields.latestAnswer = { ...fields.latestAnswer, resolution: await approvalResolution(seen.root, latestAnsweredGate(status), status) };
  const location = artifactLocation(scope, address);
  const last = read.nextOffset === null ? read.totalLines : read.nextOffset - 1;
  const links = name.toLowerCase().endsWith(".md") ? (await artifactLinks(seen, scope, location, content)).filter((link) => link.line >= offset && link.line <= last) : null;
  if (fields.latestAnswer) {
    const answered = latestAnsweredGate(status);
    const artifact = { name, content: decode(current, name), version: record.version };
    const notes = await answerNotesOn(seen, scope, address, artifact, { since: answered?.askedAt ?? null, until: fields.latestAnswer.answeredAt, target: `approval:${fields.latestAnswer.gate}` }).catch(() => []);
    if (notes.length) fields.latestAnswer = { ...fields.latestAnswer, notes };
  }
  return {
    path: file,
    location,
    scope,
    kind: address.kind,
    version: artifactVersion(bytes),
    bytes: bytes.length,
    totalLines: read.totalLines,
    offset,
    content: read.content,
    nextOffset: read.nextOffset,
    ...fields,
    ...mismatch ? { statusMismatch: mismatch } : {},
    ...input.accepted ? { accepted: true } : {},
    ...view ? { view } : {},
    ...links ? { links } : {},
    ...await listComments(seen, scope, address, input.commentOffset ?? 1),
    // The notes show where they stand on the version this read returns, beside the blocks of that version that its returned lines overlap.
    ...await listNotes(seen, scope, address, { name, content, version: artifactVersion(bytes) }, input.noteOffset ?? 1, { first: offset, last })
  };
}
const STATUS_OPERATIONS = /* @__PURE__ */ new Set(["ask_approval", "answer_approval", "withdraw_approval", "decide"]);
function checkOperation(config, kinds, operation) {
  const file = normalizeArtifactPath(operation.path);
  const address = file === null || file === "" ? null : artifactAddress(kinds, file);
  if (!address) throw notAnArtifact(operation.path);
  checkName(operation.path, address);
  if (address.rest === "") throw fail("invalid_path", `${file} is the configured folder itself; name a file inside it.`);
  if (STATUS_OPERATIONS.has(operation.op) && !hasStatus(address.kind)) throw notAStatusArtifact(file);
  if (operation.op === "ask_approval") {
    checkWorkItem(file, operation);
    if (operation.addressedTo !== void 0) {
      try {
        parseAddressedTo(operation.addressedTo);
      } catch (caught) {
        throw fail("validation_failed", `The addressedTo of the approval of ${file} is invalid: ${caught.message}`);
      }
    }
  }
  if (operation.op === "decide" && address.kind !== "adrs") throw fail("not_draft", `${file} is no ADR, and decide decides only a Draft ADR; nothing changed.`);
  if (operation.op === "decide") {
    for (const field of ["option", "rationale", "consequences", "mechanism"]) if (!operation[field].trim()) throw fail("validation_failed", `The ${field} of the decision of ${file} is blank; write it out; nothing changed.`);
  }
  const given = scopeInput(config, operation, operation.op === "move_scope");
  checkKindScope(address.kind, given);
  if (operation.op === "write") tooLarge(file, Buffer.byteLength(operation.content));
  return { operation, file, address, given };
}
function checkWorkItem(file, operation) {
  for (const field of ["initiative", "slice"]) {
    if (operation[field] !== void 0 && !SLUG_PATTERN.test(operation[field])) throw fail("validation_failed", `The ${field} of the approval of ${file} is an id of letters, digits, hyphens, and underscores, not ${JSON.stringify(operation[field])}; nothing changed.`);
  }
  if (operation.initiative !== void 0 && operation.shipped !== void 0 && operation.initiative !== operation.shipped) {
    throw fail("validation_failed", `The approval of ${file} names the initiative ${operation.initiative} and the shipped initiative ${operation.shipped}; an acceptance after a ship serves the shipped initiative, so leave out initiative or name the same one; nothing changed.`);
  }
  if (operation.slice !== void 0 && operation.initiative === void 0 && operation.shipped === void 0) {
    throw fail("validation_failed", `The approval of ${file} names the slice ${operation.slice} but no initiative; name the initiative that holds it; nothing changed.`);
  }
}
function tooLarge(file, size) {
  if (size > CONTENT_MAX) throw fail("artifact_too_large", `The content of ${file} is ${size} bytes, above the 1 MiB that an artifact may hold.`);
}
function checkVersion(file, expected, record) {
  const current = record?.version ?? null;
  if (expected === current) return;
  throw fail("version_conflict", current === null ? `${file} does not exist in that scope of the record store, so it can only be created, with expectedVersion null.` : `${file} changed since it was read${expected === null ? ", or already exists" : ""}: its current version is ${current}. Read it again and redo the change.`, { version: current });
}
function applyEdits(file, content, edits) {
  let result = content;
  edits.forEach((edit, index) => {
    const at = edit.oldText === "" ? -1 : result.indexOf(edit.oldText);
    if (at < 0 || result.indexOf(edit.oldText, at + 1) >= 0) {
      throw fail("edit_not_applied", `Edit ${index} of ${file} was not applied: its oldText ${at < 0 ? "does not occur" : "occurs more than once"} in the text as the earlier edits left it, so nothing changed. Include enough surrounding text to make it unique.`, { edit: index });
    }
    result = `${result.slice(0, at)}${edit.newText}${result.slice(at + edit.oldText.length)}`;
  });
  return result;
}
const folded = (name) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
async function letterCaseVariant(base, target, entries) {
  let folder = base;
  for (const name of path.relative(base, target).split(path.sep)) {
    if (!entries.has(folder)) entries.set(folder, await readdir(folder).catch((error) => {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return [];
      throw error;
    }));
    const names = entries.get(folder);
    if (!names.includes(name)) {
      const variant = names.find((other) => folded(other) === folded(name));
      return variant === void 0 ? null : path.relative(base, path.join(folder, variant)).split(path.sep).join("/");
    }
    folder = path.join(folder, name);
  }
  return null;
}
async function checkLayout(seen, writes, state, names) {
  const entries = /* @__PURE__ */ new Map(), above = /* @__PURE__ */ new Map();
  for (const [target] of writes) {
    const file = names.get(target);
    const base = baseFor(seen, target);
    for (let folder = path.dirname(target); folder !== base && folder.startsWith(`${base}${path.sep}`); folder = path.dirname(folder)) {
      if (state.get(folder)) throw fail("invalid_path", `${file} lies below ${names.get(folder)}, which this update writes as a file, so the two cannot both exist; nothing changed.`);
    }
    const variant = await letterCaseVariant(base, target, entries);
    if (variant !== null) {
      const location = path.relative(base, target).split(path.sep).join("/");
      throw fail("invalid_path", `${file} would be written at ${location} in the record store, where ${variant} already exists with a name that differs only in letter case, so a file system that ignores letter case, as macOS and Windows do by default, would write it into ${variant} under another path; nothing changed. Choose another name; a person can remove ${variant} from the store's artifacts folder if nothing in it is needed.`, { location: variant });
    }
    const kind = await locationKind(target, base);
    if (kind === "folder") throw fail("invalid_path", `${file} is a folder of artifacts in the record store, so no file can be written in its place; nothing changed.`);
    if (kind === "under_file" || kind === "missing" && await fileAbove(base, target, above)) throw fail("invalid_path", `${file} lies below a file that the record store holds, so it cannot be written; nothing changed.`);
  }
}
function moveSource({ file, operation }, held) {
  if (held.length <= 1) return held[0] ?? null;
  const matching = held.filter((entry) => entry.record.version === operation.expectedVersion);
  if (matching.length === 1) return matching[0];
  const labels = held.map((entry) => entry.scope.label);
  throw fail("artifact_ambiguous", `${file} is held by more than one scope this checkout sees (${labels.join(", ")}), and ${matching.length ? "more than one copy has" : "no copy has"} the version given as expectedVersion, so move_scope cannot tell which copy to move; nothing changed. Read each copy with get_artifact and its scope, remove the copy you do not keep with remove and that scope, and then move the other.`, { scopes: labels });
}
function checkLocationLength(scope, address) {
  const location = artifactLocation(scope, address);
  const excess = locationExcess(location);
  if (excess === null) return;
  throw fail("artifact_path_too_long", `${location}, the location of ${address.path} in scope ${scope.label} of the record store, ${excess}, so some machine could not write it or its comments; nothing changed. Choose a shorter path, or a scope with a shorter folder.`, locationLimits(location));
}
function checkComponentName(file, scope) {
  if (scope.kind !== "component" || !windowsDeviceName(scope.component)) return;
  throw fail("component_name_invalid", `${file} would live in scope ${scope.label}, whose component name ${scope.component} is a Windows device name (con, prn, aux, nul, com0 to com9, or lpt0 to lpt9), so its folder in the record store would stop the store on every Windows machine; nothing changed. Rename the component under ## Components in .prism/workflow.md to a name that is no device name, or choose another scope.`, { component: scope.component });
}
function checkLetterCase(item, held, checked) {
  const { file, address } = item;
  const other = collidingPath(letterCaseIndex(held, (entry) => entry), address.kind, file) ?? collidingPath(letterCaseIndex(checked, (candidate) => candidate.operation.op === "write" ? { kind: candidate.address.kind, path: candidate.file } : null), address.kind, file);
  if (other === void 0) return;
  throw fail("artifact_name_conflict", `${file} differs only in letter case from ${other}, which ${held.some((entry) => entry.path === other) ? "the record store holds" : "this update also writes"}, and the two would be one file on a file system that ignores letter case, as macOS and Windows do by default; nothing changed. Choose another name, or change the letter case of an artifact by removing it in one update and writing it in the next.`, { path: other });
}
const letterCaseIndexes = /* @__PURE__ */ new WeakMap();
function letterCaseIndex(list, pathOf) {
  if (letterCaseIndexes.has(list)) return letterCaseIndexes.get(list);
  const index = /* @__PURE__ */ new Map();
  for (const entry of list) {
    const named = pathOf(entry);
    if (!named) continue;
    const names = named.path.split("/");
    for (let depth = 1; depth <= names.length; depth += 1) {
      const key = `${named.kind}\0${names.slice(0, depth).map(letterCaseKey).join("/")}`;
      const exact = names.slice(0, depth).join("/");
      if (!index.has(key)) index.set(key, /* @__PURE__ */ new Map());
      if (!index.get(key).has(exact)) index.get(key).set(exact, named.path);
    }
  }
  letterCaseIndexes.set(list, index);
  return index;
}
function collidingPath(index, kind, file) {
  const names = file.split("/");
  for (let depth = 1; depth <= names.length; depth += 1) {
    const exact = names.slice(0, depth).join("/");
    for (const [prefix, other] of index.get(`${kind}\0${names.slice(0, depth).map(letterCaseKey).join("/")}`) ?? []) if (prefix !== exact) return other;
  }
  return void 0;
}
const pathIndex = (entries) => letterCaseIndex(entries, (entry) => entry);
async function updateArtifact(input) {
  return refusing(async () => {
    assertInput(UPDATE_ARTIFACT_SCHEMA, input);
    const { config, kinds } = await configuration(input.projectRoot);
    const checked = input.operations.map((operation) => checkOperation(config, kinds, operation));
    const seen = await seenScopes(input.projectRoot);
    for (const item of checked) if (item.operation.op === "ask_approval" && item.operation.shipped !== void 0) item.shipped = await shippedRealization(input.projectRoot, seen, kinds, item.operation.shipped);
    for (const item of checked) if (item.operation.op === "ask_approval") item.citing = await approvalCitations(input.projectRoot, item);
    const result = await withArtifactStoreLock(seen, async () => ({ artifacts: (await applyOperations(seen, checked, { noteWrites: true })).artifacts }));
    await noteDanglingLinks(seen, kinds, result?.artifacts ?? []);
    const asked = (result?.artifacts ?? []).map((entry) => entry?.gate).filter((gate) => typeof gate === "string");
    if (asked.length) {
      const asks = checked.filter((item) => item.operation.op === "ask_approval");
      const { recordGateAskers } = await import("./gate-askers.mjs");
      await recordGateAskers(input.projectRoot, asked.map((gate, index) => {
        const op = asks[index]?.operation;
        return {
          gate,
          named: typeof op?.initiative === "string" ? op.initiative : null,
          ...op?.addressedTo !== void 0 ? { addressedTo: parseAddressedTo(op.addressedTo) } : {}
        };
      }));
    }
    return result;
  });
}
async function approvalCitations(projectRoot, item) {
  const { citingItems } = await import("./work-items.mjs");
  const citing = await citingItems(projectRoot, item.file, item.address.kind === "adrs" ? "adrs" : "requirements");
  const unasked = item.address.kind === "adrs" ? [] : citing.filter((cited) => cited.stage === "emerging" && !cited.answered);
  if (unasked.length) {
    const named = unasked.map((cited) => `${cited.id} (${cited.title})`).join(", ");
    throw fail("shaping_unasked", `${item.file} is cited by the emerging work ${unasked.length === 1 ? "item" : "items"} ${named}, whose shaping has no answered question round, so its approval is not asked yet: ask a round with update_work_item ask_round, and ask the approval once the person has answered it; nothing changed.`, { items: unasked.map((cited) => cited.id) });
  }
  return citing.map((cited) => ({ id: cited.id, title: cited.title }));
}
function approvalContext(context, citing, warnings) {
  const paragraphs = [typeof context === "string" ? context.trim() : ""];
  if (citing !== void 0) {
    paragraphs.push(citing.length ? `Work items that cite this file: ${citing.map((cited) => `${cited.title} (${cited.id})`).join(", ")}.` : "No work item cites this file.");
  }
  if (warnings.length) {
    paragraphs.push(`The requirements of ${warnings.map((warning) => `\xA7${warning.section}`).join(", ")} hold a code span or a file path, so they may describe implementation rather than the behavior a person observes.`);
  }
  return paragraphs.filter((paragraph) => paragraph !== "").join("\n\n");
}
async function shippedRealization(projectRoot, seen, kinds, initiative) {
  const { readRoadmap } = await import("./roadmap.mjs");
  const { loaded } = await readRoadmap(projectRoot);
  const entry = (loaded.valid && Array.isArray(loaded.record?.initiatives) ? loaded.record.initiatives : []).find((item) => item.id === initiative);
  if (entry?.decision?.kind !== "shipped") throw fail("validation_failed", `The roadmap has no shipped initiative ${initiative}; an ADR that an initiative still to ship relies on is accepted by that ship, once a slice.md links it.`);
  const slices = isRecordValue(entry.decision.slices) ? entry.decision.slices : {};
  const verifiedBy = Object.keys(slices).sort().map((slice) => ({ slice, repository: typeof slices[slice]?.repository === "string" ? slices[slice].repository : null, commit: typeof slices[slice]?.verified === "string" ? slices[slice].verified : null }));
  const requirements = new Set((Array.isArray(entry.requirements) ? entry.requirements : []).filter((item) => typeof item === "string").map((item) => item.replace(/#.*$/, "")));
  const linked = /* @__PURE__ */ new Set();
  const { initiativePlan } = await import("./ship-standing.mjs");
  const { plan } = await initiativePlan(projectRoot, initiative).catch(() => ({ plan: null }));
  if (plan) {
    for (const { entry: slice, held } of await readPlanSlices(await planSeen(seen, plan), plan)) {
      const text2 = held.bytes ? artifactText(held.bytes) : null;
      for (const file of (text2 === null ? null : linkedPaths(text2, slice.path)) ?? []) linked.add(file);
    }
  }
  return { initiative, verifiedBy, requirements, linked };
}
function realizes(shipped, file, bytes) {
  if (shipped.linked.has(file)) return true;
  const text2 = bytes ? artifactText(bytes) : null;
  return ((text2 === null ? null : linkedPaths(text2, file)) ?? []).some((target) => shipped.requirements.has(target));
}
const requirementWarnings = (kind, bytes) => kind === "requirements" ? { warnings: bytes ? implementationText(bytes) : [] } : {};
const isRecordValue = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
async function applyOperations(seenStore, checked, options = {}) {
  const changing = /* @__PURE__ */ new Set();
  try {
    return await applyChecked(seenStore, checked, options, changing);
  } finally {
    storePathsChanged([...changing]);
    storePathsWritten([...changing]);
  }
}
async function applyChecked(seenStore, checked, { held = null, noteWrites = false, formatCheck = { unknownAside: false, appliedMigration: null } }, changing) {
  const seen = { ...seenStore, folderChecks: storeFolderChecks(seenStore.store.base) };
  const listed = /* @__PURE__ */ new Map();
  const original = /* @__PURE__ */ new Map();
  const state = /* @__PURE__ */ new Map();
  const names = /* @__PURE__ */ new Map();
  const read = async (target) => {
    if (!state.has(target)) {
      const record = await readStored(target, baseFor(seen, target), listed);
      original.set(target, record);
      state.set(target, record);
    }
    return state.get(target);
  };
  let before;
  const heldBefore = async () => before ??= held ?? await holdings(seen, "", null);
  const one = async ({ file, address }, scopes) => {
    const held2 = await holders(seen, address, scopes, read);
    if (held2.length > 1) throw ambiguous(file, held2);
    return held2[0] ?? null;
  };
  const ended = [];
  const agentClosing = (gate, reason, at) => ({ gate, outcome: "closed", resolver: "agent", evidence: { reason }, recordedBy: null, at: typeof at === "string" ? at : void 0 });
  const statusOf = async (scope, address) => {
    const target = await resolveStatusFile(seen, statusRecordLocation(scope, address));
    const held2 = await read(target);
    return { target, exists: held2 !== null, record: parseRecord(address.kind, held2 === null ? null : contentOf(target, held2)) };
  };
  const setStatus = (target, file, record) => {
    state.set(target, record === null ? null : stored(Buffer.from(serializeRecord(record), "utf8")));
    names.set(target, file);
  };
  const keepAccepted = async (file, bytes) => {
    const target = await resolveStatusFile(seen, acceptedLocation(artifactVersion(bytes)));
    if (await read(target) === null) {
      state.set(target, stored(bytes));
      names.set(target, file);
    }
  };
  const createdRecord = async (kind, written, file, bytes, newText = null) => {
    const record = newRecord(kind, written, newText === null ? null : writtenStatusOf(newText));
    if (!acceptedWhenMoved(kind, written)) return record;
    await keepAccepted(file, bytes);
    return withAcceptedVersion(record, artifactVersion(bytes), { event: "moved", at: (/* @__PURE__ */ new Date()).toISOString() });
  };
  const folders = /* @__PURE__ */ new Map();
  const commentsAt = async (scope, address) => {
    const folder = await commentFolderOf(seen, scope, address);
    const key = folder.target ?? `\0${folder.location}`;
    if (!folders.has(key)) {
      folders.set(key, folder.entries);
      for (const entry of folder.entries) if (!original.has(entry.target)) {
        original.set(entry.target, { version: "held" });
        state.set(entry.target, original.get(entry.target));
      }
    }
    return { key, entries: folders.get(key) };
  };
  const takeComments = async (scope, address, file) => {
    const { key, entries } = await commentsAt(scope, address);
    folders.set(key, []);
    for (const entry of entries) {
      state.set(entry.target, null);
      names.set(entry.target, file);
    }
    return entries.filter((entry) => entry.comment);
  };
  const putComments = async (scope, address, file, comments) => {
    const { entries } = await commentsAt(scope, address);
    for (const comment of comments) {
      const moved = await movedComment(seen, scope, address, comment);
      if (!original.has(moved.target)) original.set(moved.target, null);
      state.set(moved.target, stored(moved.bytes));
      names.set(moved.target, file);
      entries.push({ name: comment.name, target: moved.target, comment: parseStoreJson(moved.bytes.toString("utf8")) });
    }
  };
  const takeNotes = async (scope, address, file, keep = []) => {
    const files = await noteFilesOf(seen, scope, address);
    const kept = keptNotes(files, keep);
    for (const entry of files) {
      if (kept.has(entry.relative.split("/")[0])) continue;
      if (!original.has(entry.target)) original.set(entry.target, { version: "held" });
      state.set(entry.target, null);
      names.set(entry.target, file);
    }
    return files.filter((entry) => entry.bytes !== null);
  };
  const putNotes = async (scope, address, file, files) => {
    for (const entry of files) {
      if (!storePathFits(movedNotePath(scope, address, entry.relative))) {
        const location = artifactLocation(scope, address);
        throw fail("artifact_path_too_long", `${location}, the location of ${file} in scope ${scope.label} of the record store, is too long for its notes' files to fit a store path, so some machine could not write them; nothing changed. Choose a shorter path, or a scope with a shorter folder.`, locationLimits(location));
      }
      const target = await movedNoteFile(seen, scope, address, entry.relative);
      if (!original.has(target)) original.set(target, null);
      state.set(target, stored(entry.bytes));
      names.set(target, file);
    }
  };
  const strays = /* @__PURE__ */ new Map();
  const identityAt = async (scope, address) => {
    const location = artifactLocation(scope, address);
    const target = path.join(seen.store.base, ARTIFACT_IDENTITY, ...location.split("/"));
    if (!state.has(target)) {
      const { record, stray } = await identityEntry(seen, location);
      original.set(target, record);
      state.set(target, record);
      if (stray) strays.set(target, stray);
    }
    return { target, location, record: state.get(target) };
  };
  const setIdentity = async (scope, address, file, id) => {
    const { target } = await identityAt(scope, address);
    state.set(target, id === null ? null : stored(Buffer.from(identityContent(id), "utf8")));
    names.set(target, file);
  };
  const identityHeld = async (scope, address) => {
    const location = artifactLocation(scope, address);
    return (await storeIdentities(seen)).get(location) ?? locationIdentity(location);
  };
  const counted = (entry, removed) => removed.length ? Object.assign(entry, { removedComments: removed.length }) : entry;
  const own = new Set(seen.scopes.map((scope) => scope.label));
  const refuseOthers = async ({ file, address }) => {
    const others = (seen.all ?? []).filter((scope) => !own.has(scope.label) && kindInScope(address.kind, scope));
    const [held2] = await holders(seen, address, others, read);
    if (held2) throw notWritable(file, held2.scope);
  };
  const mismatches = [];
  const formatted = [];
  const noteFormatted = (file, scope, address) => {
    if (FORMAT_KINDS.has(address.kind)) formatted.push({ file, scope, address });
  };
  const artifacts = [];
  for (const item of checked) {
    const { operation, file, address, given } = item;
    if (operation.op === "write") {
      const all = scopesFor(seen, address.kind, null);
      let scope, target, current;
      if (given) {
        scope = scopeOf(seen, given);
        target = await resolveArtifactFile(seen, artifactLocation(scope, address));
        current = await read(target);
        if (current === null && operation.expectedVersion === null) {
          const other = (await holders(seen, address, all.filter((candidate) => candidate.label !== scope.label), read))[0];
          if (other) throw fail("artifact_exists", `${file} already exists in scope ${other.scope.label}, which this checkout sees, so it cannot also be created in scope ${scope.label}. Read and change that artifact, or move it with move_scope.`, { scope: other.scope });
        }
      } else {
        const held2 = await one(item, all);
        scope = held2?.scope ?? (operation.expectedVersion === null ? await creationScope(seen, address, all, state) : WORKSPACE_SCOPE);
        target = held2?.target ?? await resolveArtifactFile(seen, artifactLocation(scope, address));
        current = held2?.record ?? null;
      }
      if (current === null && operation.expectedVersion !== null && !(await holders(seen, address, all, read)).length) await refuseOthers(item);
      if (operation.expectedVersion === null) checkLetterCase(item, await heldBefore(), checked);
      checkVersion(file, operation.expectedVersion, current);
      if (current === null) {
        checkComponentName(file, scope);
        checkLocationLength(scope, address);
        const status = await statusOf(scope, address);
        if (hasStatus(address.kind)) setStatus(status.target, file, await createdRecord(address.kind, operation.writtenStatus ?? null, file, operation.bytes ?? Buffer.from(operation.content, "utf8"), operation.bytes === void 0 ? operation.content : null));
        else if (status.exists) setStatus(status.target, file, null);
        await setIdentity(scope, address, file, newIdentity());
      }
      const removed = current === null ? await takeComments(scope, address, file) : [];
      if (current === null) await takeNotes(scope, address, file, operation.keepNotes ?? []);
      const next = operation.bytes ?? Buffer.from(operation.content, "utf8");
      state.set(target, stored(next));
      names.set(target, file);
      artifacts.push(counted({ path: file, scope, version: artifactVersion(next), ...requirementWarnings(address.kind, next) }, removed));
      if (hasStatus(address.kind)) mismatches.push({ entry: artifacts.at(-1), file, scope, address, text: operation.content });
      if (operation.acceptedFrom && hasStatus(address.kind)) {
        const status = await statusOf(scope, address);
        if (["Approved", "Accepted"].includes(status.record.status)) {
          await keepAccepted(file, next);
          setStatus(status.target, file, withAcceptedVersion(status.record, artifactVersion(next), { event: "migrated", migration: operation.acceptedFrom.migration, at: operation.acceptedFrom.at }));
        }
      }
      if (operation.bytes === void 0) noteFormatted(file, scope, address);
      continue;
    }
    const source = operation.op === "move_scope" ? await moveSource(item, await holders(seen, address, scopesFor(seen, address.kind, null), read)) : ["accept_at_ship", "accept_moved", "retire", "unretire"].includes(operation.op) ? await one(item, [operation.atScope]) : await one(item, scopesFor(seen, address.kind, given));
    if (!source) {
      await refuseOthers(item);
      if (operation.expectedVersion !== null && operation.expectedVersion !== void 0) checkVersion(file, operation.expectedVersion, null);
      throw notFound(file);
    }
    if (operation.expectedVersion !== void 0) checkVersion(file, operation.expectedVersion, source.record);
    if (operation.op === "edit") {
      const text2 = applyEdits(file, decode(contentOf(file, source.record), file), operation.edits);
      const next = Buffer.from(text2, "utf8");
      tooLarge(file, next.length);
      state.set(source.target, stored(next));
      names.set(source.target, file);
      artifacts.push({ path: file, scope: source.scope, version: artifactVersion(next), ...requirementWarnings(address.kind, next) });
      if (hasStatus(address.kind)) mismatches.push({ entry: artifacts.at(-1), file, scope: source.scope, address, text: text2 });
      noteFormatted(file, source.scope, address);
    } else if (operation.op === "remove") {
      state.set(source.target, null);
      const status = await statusOf(source.scope, address);
      if (status.exists) setStatus(status.target, file, null);
      await setIdentity(source.scope, address, file, null);
      artifacts.push(counted({ path: file, scope: source.scope, removed: true }, await takeComments(source.scope, address, file)));
      await takeNotes(source.scope, address, file);
    } else if (operation.op === "ask_approval") {
      const status = await statusOf(source.scope, address);
      if (item.shipped && !realizes(item.shipped, file, contentOf(file, source.record))) {
        throw fail("validation_failed", `${file} cites none of the requirement files of the shipped initiative ${item.shipped.initiative}, and no slice.md of its plan links it, so nothing shows that the initiative realized it; nothing changed.`);
      }
      const warned = requirementWarnings(address.kind, contentOf(file, source.record));
      const context = approvalContext(operation.context, item.citing, warned.warnings ?? []);
      const asked = askApproval(address.kind, file, status.record, { status: operation.status, question: operation.question, context, version: source.record.version, initiative: operation.initiative, slice: operation.slice, ...item.shipped ? { shipped: item.shipped } : {} });
      setStatus(status.target, file, asked.record);
      for (const earlier of status.record.pending) ended.push(agentClosing(earlier, supersededReason(asked.gate.id), asked.gate.askedAt));
      artifacts.push({ path: file, scope: source.scope, version: source.record.version, gate: asked.gate.id, ...item.citing !== void 0 ? { citedBy: item.citing } : {}, ...warned });
    } else if (operation.op === "decide") {
      const status = await statusOf(source.scope, address);
      if (status.record.status !== DRAFT_STATUS) throw fail("not_draft", `${file} is ${status.record.status}, not Draft, so it has no options to decide; nothing changed.`, { status: status.record.status });
      const current = decode(contentOf(file, source.record), file);
      const checked2 = inspectArtifact("adr", current, { context: { status: status.record.status } });
      if (!checked2.conforms) {
        const artifacts2 = [{ path: file, scope: source.scope, type: "adr", findings: checked2.findings }];
        throw fail("artifact_nonconforming", `${file} in scope ${scopeText(source.scope)} breaks ${[...new Set(checked2.findings.map((item2) => item2.rule))].join(", ")}: ${checked2.findings.map((item2) => item2.message).join(" ")} Fix the Draft ADR before deciding it; nothing changed.`, { artifacts: artifacts2, findings: checked2.findings });
      }
      const at = (/* @__PURE__ */ new Date()).toISOString();
      const next = Buffer.from(decideDraft(file, current, { option: operation.option, rationale: operation.rationale, consequences: operation.consequences, mechanism: operation.mechanism, date: at.slice(0, 10) }), "utf8");
      tooLarge(file, next.length);
      state.set(source.target, stored(next));
      names.set(source.target, file);
      setStatus(status.target, file, decidedRecord(status.record, { option: operation.option.trim(), at }));
      artifacts.push({ path: file, scope: source.scope, version: artifactVersion(next), status: "Proposed" });
      mismatches.push({ entry: artifacts.at(-1), file, scope: source.scope, address, text: next.toString("utf8") });
      noteFormatted(file, source.scope, address);
    } else if (operation.op === "answer_approval") {
      const status = await statusOf(source.scope, address);
      const answered = answerApproval(address.kind, file, status.record, { ...operation.answer, version: source.record.version, text: decode(contentOf(file, source.record), file) });
      await keepAccepted(file, contentOf(file, source.record));
      let record = answered.record;
      let version2 = source.record.version;
      if (answered.text !== null) {
        const next = Buffer.from(answered.text, "utf8");
        tooLarge(file, next.length);
        state.set(source.target, stored(next));
        names.set(source.target, file);
        version2 = artifactVersion(next);
        await keepAccepted(file, next);
        record = withAcceptedVersion(record, version2, { event: "accepted", gate: answered.gate.id, at: answered.gate.answer.answeredAt });
      }
      setStatus(status.target, file, record);
      ended.push({ gate: answered.gate, ...reviewAppResolution({ kind: "approval", answer: { choice: answered.gate.answer.choice, note: answered.gate.answer.note }, entry: operation.answer.entry }) });
      artifacts.push({ path: file, scope: source.scope, version: version2, gate: answered.gate });
      if (answered.text !== null) noteFormatted(file, source.scope, address);
    } else if (operation.op === "withdraw_approval") {
      const status = await statusOf(source.scope, address);
      const withdrawn = withdrawApproval(status.record, operation.withdrawal);
      setStatus(status.target, file, withdrawn.record);
      ended.push({ gate: withdrawn.gate, ...reviewAppResolution({ kind: "approval", entry: operation.withdrawal.entry }) });
      artifacts.push({ path: file, scope: source.scope, version: source.record.version, gate: withdrawn.gate });
    } else if (operation.op === "accept_at_ship") {
      const status = await statusOf(source.scope, address);
      const accepted = acceptAtShip(status.record, decode(contentOf(file, source.record), file), { ...operation.ship, versionOf: (text2) => artifactVersion(Buffer.from(text2, "utf8")) });
      const next = Buffer.from(accepted.text, "utf8");
      tooLarge(file, next.length);
      state.set(source.target, stored(next));
      names.set(source.target, file);
      await keepAccepted(file, next);
      setStatus(status.target, file, accepted.record);
      for (const gate of status.record.pending) ended.push(agentClosing(gate, SHIPPED_REASON, operation.ship.at));
      artifacts.push({ path: file, scope: source.scope, version: accepted.record.acceptedVersion });
      noteFormatted(file, source.scope, address);
    } else if (operation.op === "retire") {
      const status = await statusOf(source.scope, address);
      const before2 = contentOf(file, source.record);
      const next = Buffer.from(rewriteStatusLines(decode(before2, file), operation.status, operation.at.slice(0, 10)), "utf8");
      tooLarge(file, next.length);
      state.set(source.target, stored(next));
      names.set(source.target, file);
      setStatus(status.target, file, retiredRecord(status.record, { status: operation.status, item: operation.item, gate: operation.gate, at: operation.at }));
      artifacts.push({ path: file, scope: source.scope, version: artifactVersion(next), status: operation.status, previous: { bytes: before2, record: status.record, exists: status.exists } });
    } else if (operation.op === "unretire") {
      const status = await statusOf(source.scope, address);
      if (source.record.version === operation.version) {
        state.set(source.target, stored(operation.previous.bytes));
        names.set(source.target, file);
        setStatus(status.target, file, operation.previous.exists ? operation.previous.record : null);
      }
      artifacts.push({ path: file, scope: source.scope, version: state.get(source.target)?.version ?? source.record.version });
    } else if (operation.op === "accept_version") {
      const status = await statusOf(source.scope, address);
      if (status.record.acceptedVersion !== source.record.version) {
        await keepAccepted(file, contentOf(file, source.record));
        setStatus(status.target, file, withAcceptedVersion(status.record, source.record.version, operation.event));
      }
      artifacts.push({ path: file, scope: source.scope, version: source.record.version, acceptedVersion: source.record.version });
    } else if (operation.op === "accept_moved") {
      const status = await statusOf(source.scope, address);
      if (movedWithoutAcceptance(address.kind, status.record)) {
        await keepAccepted(file, operation.bytes);
        setStatus(status.target, file, withAcceptedVersion(status.record, artifactVersion(operation.bytes), operation.event));
      }
      artifacts.push({ path: file, scope: source.scope, version: source.record.version });
    } else {
      const scope = scopeOf(seen, given);
      let removed = [];
      checkComponentName(file, scope);
      checkLetterCase(item, await heldBefore(), checked);
      checkLocationLength(scope, address);
      if (scope.label !== source.scope.label) {
        const target = await resolveArtifactFile(seen, artifactLocation(scope, address));
        if (await read(target) !== null) throw fail("artifact_exists", `${file} already exists in scope ${scope.label}, so it cannot move there from scope ${source.scope.label}.`, { scope });
        state.set(target, stored(contentOf(file, source.record)));
        names.set(target, file);
        state.set(source.target, null);
        const from = await statusOf(source.scope, address);
        const to = await statusOf(scope, address);
        if (from.exists) {
          setStatus(to.target, file, from.record);
          setStatus(from.target, file, null);
        } else if (to.exists) setStatus(to.target, file, null);
        removed = await takeComments(scope, address, file);
        await putComments(scope, address, file, await takeComments(source.scope, address, file));
        await takeNotes(scope, address, file);
        await putNotes(scope, address, file, await takeNotes(source.scope, address, file));
        const id = await identityHeld(source.scope, address);
        await setIdentity(source.scope, address, file, null);
        await setIdentity(scope, address, file, id);
        for (const entry of formatted) if (entry.file === file && entry.scope.label === source.scope.label) entry.scope = scope;
      }
      artifacts.push(counted({ path: file, scope, version: source.record.version }, removed));
    }
  }
  await checkFormats(seen, formatted, { read, statusOf, formatCheck });
  for (const { entry, scope, address, file, text: text2 } of mismatches) {
    if (state.get(await resolveArtifactFile(seen, artifactLocation(scope, address)))?.version !== entry.version) continue;
    const mismatch = statusMismatch(address.kind, file, text2, (await statusOf(scope, address)).record);
    if (mismatch) entry.statusMismatch = mismatch;
  }
  const changed = [...state].filter(([target, record]) => (record?.version ?? null) !== (original.get(target)?.version ?? null));
  const clearing = [...strays].filter(([target]) => names.has(target));
  for (const [target] of changed) changing.add(target);
  for (const [, stray] of clearing) changing.add(stray);
  await checkLayout(seen, changed.filter(([target, record]) => record !== null && !strays.has(target)), state, names);
  seen.folderChecks = null;
  for (const [, stray] of clearing) await resolveAgain(seen, stray);
  for (const [, stray] of clearing) {
    if ((await lstat(stray).catch(() => null))?.isSymbolicLink()) throw fail("invalid_path", "An artifact location in the record store passes through a symbolic link, which Prism does not follow.");
    await removeOwnFiles(stray, { recursive: true, force: true });
    await pruneArtifactFolders(baseFor(seen, stray), stray);
  }
  const writes = writeChecks();
  for (const [target] of changed) await resolveAgain(seen, target, writes);
  for (const [target, record] of changed.filter(([, record2]) => record2 !== null)) {
    await mkdir(path.dirname(target), { recursive: true });
    await resolveAgain(seen, target, writes);
    await writeAtomically(target, record.bytes);
    if (noteWrites) noteToolCallWrite(target, record.version);
  }
  for (const [target] of changed.filter(([, record]) => record === null)) {
    await removeOwnFiles(target, { force: true });
    await pruneArtifactFolders(baseFor(seen, target), target);
  }
  if (changed.length || clearing.length) {
    await markArtifactIndexStale(seen.store.base);
    if (seen.store.sync) scheduleRecordSync(seen.store.base);
  }
  if (ended.length) {
    const recordedBy = ended.some((item) => item.recordedBy === null) ? await agentRecorder(seen.root) : null;
    await recordApprovalResolutions(seen.root, ended.map((item) => item.recordedBy === null ? { ...item, recordedBy } : item));
  }
  return { artifacts, files: changed.map(([target]) => path.relative(seen.store.base, target).split(path.sep).join("/")) };
}
const FORMAT_TYPES = Object.freeze({ requirements: "requirements", adrs: "adr", glossary: "glossary" });
const scopeText = (scope) => `${scope.label}`;
async function checkFormats(seen, formatted, { read, statusOf, formatCheck }) {
  if (!formatted.length) return;
  const { checkArtifactContent, storeSourceLookup } = await import("./artifact-check.mjs");
  let applied = null;
  let everyScope = null;
  const recordedStatus = async (scope, address) => hasStatus(address.kind) ? (await statusOf(scope, address)).record?.status ?? null : null;
  const copiesOf = async (file) => {
    const address = normalizeArtifactPath(file) === file ? artifactAddress(seen.kinds, file) : null;
    if (!address || !hasStatus(address.kind) || address.rest === "" || malformedArtifactName(address) !== null) return [];
    everyScope ??= storeScopes(seen);
    const found = [];
    for (const { scope, record } of await holders(seen, address, (await everyScope).filter((scope2) => kindInScope(address.kind, scope2)), read)) {
      found.push({ scope, bytes: record.bytes, status: await recordedStatus(scope, address) });
    }
    return found;
  };
  const refused = [];
  const seenKeys = /* @__PURE__ */ new Set();
  for (const { file, scope, address } of formatted) {
    const key = `${scope.label}\0${file}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const record = await read(await resolveArtifactFile(seen, artifactLocation(scope, address)));
    if (record === null || record.bytes === null) continue;
    const type = FORMAT_TYPES[address.kind];
    if (type === "glossary" && applied === null) {
      const { appliedMigrationIds } = await import("./format-migrations.mjs");
      applied = await appliedMigrationIds(seen.root);
    }
    const result = await checkArtifactContent({
      path: file,
      type,
      bytes: record.bytes,
      status: await recordedStatus(scope, address),
      lookup: type === "glossary" ? storeSourceLookup(scope, copiesOf) : null,
      appliedMigration: (id) => formatCheck.appliedMigration?.(id) === true || applied?.has(id) === true,
      unknownAside: formatCheck.unknownAside === true
    });
    if (!result.conforms) refused.push({ path: file, scope, type, findings: result.findings });
  }
  if (!refused.length) return;
  const lines = refused.map((artifact) => `${artifact.path} in scope ${scopeText(artifact.scope)} breaks ${[...new Set(artifact.findings.map((finding) => finding.rule))].join(", ")}: ${artifact.findings.map((finding) => finding.message).join(" ")}`);
  throw fail("artifact_nonconforming", `The update would leave ${refused.length === 1 ? "an artifact that breaks its format" : "artifacts that break their formats"}, so nothing changed: ${lines.join(" ")} Write content that follows the format reference, or report a break the check does not see with report_format_finding.`, { artifacts: refused });
}
async function identityEntry(seen, location) {
  const names = location.split("/");
  let current = seen.store.base;
  const checked = seen.folderChecks?.folders ?? null;
  for (const [index, name] of [ARTIFACT_IDENTITY, ...names].entries()) {
    current = path.join(current, name);
    if (index < names.length && checked?.has(current)) continue;
    const info2 = await lstat(current).catch((error) => {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
      throw error;
    });
    if (info2 === null) break;
    if (info2.isSymbolicLink()) throw fail("invalid_path", "An artifact location in the record store passes through a symbolic link, which Prism does not follow.");
    if (index < names.length) {
      if (info2.isDirectory()) {
        checked?.add(current);
        continue;
      }
      return { record: null, stray: current };
    }
    if (!info2.isFile()) return { record: null, stray: current };
  }
  const target = await resolveStatusFile(seen, `${ARTIFACT_IDENTITY}/${location}`);
  const info = await lstat(target).catch(() => null);
  if (!info?.isFile()) return { record: null, stray: null };
  const bytes = info.size <= IDENTITY_FILE_MAX ? await readFile(target).catch(() => null) : null;
  return { record: bytes === null ? { bytes: null, version: "held" } : stored(bytes), stray: null };
}
async function storeIdentities(seen) {
  const locations = [];
  const visit = async (relative) => {
    let entries;
    try {
      entries = await readdir(relative === "" ? seen.base : path.join(seen.base, ...relative.split("/")), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile() && child.split("/").every(wellFormedName)) locations.push(child);
    }
  };
  await visit("");
  const written = /* @__PURE__ */ new Map();
  for (const location of locations) {
    const target = path.join(seen.store.base, ARTIFACT_IDENTITY, ...location.split("/"));
    const info = await lstat(target).catch(() => null);
    const id = info?.isFile() && info.size <= IDENTITY_FILE_MAX ? identityOf(await readFile(target).catch(() => null)) : null;
    if (id !== null) written.set(location, id);
  }
  return uniqueIdentities(locations, written);
}
async function creationScope(seen, address, scopes, state) {
  if (address.rest === null) return WORKSPACE_SCOPE;
  const parts = address.rest.split("/").slice(0, -1);
  for (let depth = parts.length; depth > 0; depth -= 1) {
    const folder = { ...address, rest: parts.slice(0, depth).join("/") };
    const holding = [];
    for (const scope of scopes) {
      const target = await resolveArtifactFile(seen, artifactLocation(scope, folder));
      const written = [...state].some(([file, bytes]) => bytes !== null && file.startsWith(`${target}${path.sep}`));
      if (written || await isFolder(target, seen.base)) holding.push(scope);
    }
    if (holding.length === 1) return holding[0];
    if (holding.length > 1) break;
  }
  return WORKSPACE_SCOPE;
}
async function ownArtifact(projectRoot, file) {
  const { config, kinds } = await configuration(projectRoot);
  const normalized = normalizeArtifactPath(file);
  const address = normalized === null || normalized === "" ? null : artifactAddress(kinds, normalized);
  if (!address || address.rest === "") throw notAnArtifact(file);
  checkName(file, address);
  return { config, kinds, file: normalized, address };
}
const GENERATED_VIEW = Buffer.from("This file is a generated view of ");
const generatedView = (record) => record?.bytes != null && record.bytes.includes(GENERATED_VIEW);
async function authoredFolder(target) {
  let entries;
  try {
    entries = await readdir(target, { withFileTypes: true });
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
    throw error;
  }
  for (const entry of entries) {
    if (!wellFormedName(entry.name)) continue;
    const child = path.join(target, entry.name);
    if (entry.isDirectory() && await authoredFolder(child)) return true;
    if (entry.isFile() && !generatedView(await readStored(child).catch(() => null))) return true;
  }
  return false;
}
async function ownScope(seen, address, scopes) {
  if (address.rest === null) return WORKSPACE_SCOPE;
  const parts = address.rest.split("/").slice(0, -1);
  for (let depth = parts.length; depth > 0; depth -= 1) {
    const folder = { ...address, rest: parts.slice(0, depth).join("/") };
    const holding = [];
    for (const scope of scopes) {
      const target = await resolveArtifactFile(seen, artifactLocation(scope, folder));
      if (await isFolder(target, seen.base) && await authoredFolder(target)) holding.push(scope);
    }
    if (holding.length === 1) return holding[0];
    if (holding.length > 1) break;
  }
  return WORKSPACE_SCOPE;
}
const scopeFieldsOf = (scope) => scope.kind === "component" ? { scope: "component", component: scope.component } : { scope: scope.kind };
async function readStoreArtifact(projectRoot, file) {
  return refusing(async () => {
    const { file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    const held = await holders(seen, address, scopesFor(seen, address.kind, null));
    if (held.length > 1) throw ambiguous(normalized, held);
    if (!held.length) return null;
    const [{ scope, target, record }] = held;
    const modifiedAt = (await lstat(target).catch(() => null))?.mtimeMs ?? null;
    return { path: normalized, scope, bytes: contentOf(normalized, record), version: record.version, modifiedAt };
  });
}
async function reviewStoreArtifact(projectRoot, file, { commentOffset = 1, noteOffset = 1 } = {}) {
  return refusing(async () => {
    const { file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    const held = await holders(seen, address, scopesFor(seen, address.kind, null));
    if (held.length > 1) throw ambiguous(normalized, held);
    const proposal = await proposedFile(projectRoot, normalized, held.length ? { scope: held[0].scope } : {});
    if (proposal) return reviewedProposal(projectRoot, seen, address, normalized, held[0] ?? null, proposal, { commentOffset, noteOffset });
    if (!held.length) return null;
    const [{ scope, target, record }] = held;
    const modifiedAt = (await lstat(target).catch(() => null))?.mtimeMs ?? null;
    const status = await withMovedAcceptance(seen, scope, address, normalized, await statusRecordOf(seen, scope, address), contentOf(normalized, record));
    const { acceptedVersion } = status;
    const acceptedText = acceptedVersion === null ? null : await acceptedBytes(seen, normalized, acceptedVersion).then((bytes) => artifactText(bytes), () => null);
    return {
      path: normalized,
      scope,
      bytes: contentOf(normalized, record),
      version: record.version,
      modifiedAt,
      accepted: acceptedVersion === null ? null : { version: acceptedVersion, content: acceptedText },
      changed: acceptedVersion !== record.version,
      // The format migration run that recorded the accepted version, so the page says that Prism migrated the file.
      acceptedFrom: statusFields(address.kind, status, record.version).acceptedFrom ?? null,
      baseline: await changeBaseline(seen, scope, address, normalized, status, record, acceptedText),
      approvals: pendingApprovals(status, record),
      ...await migrationLinks(projectRoot, seen, normalized, scope),
      ...await listComments(seen, scope, address, commentOffset),
      ...await reviewedNotes(seen, scope, address, normalized, record, noteOffset)
    };
  });
}
async function migrationLinks(projectRoot, seen, name, scope) {
  const located = (entry) => {
    const address = entry.scope ? artifactAddress(seen.kinds, entry.path) : null;
    return { ...entry, location: address ? artifactLocation(entry.scope, address) : null };
  };
  const [sources, sourceOf] = await Promise.all([
    migrationSources(projectRoot, name, { scope }).catch(() => []),
    sourceQuestions(projectRoot, name, { scope }).catch(() => null)
  ]);
  return { sources: sources.map(located), sourceOf: sourceOf ? { ...sourceOf, targets: sourceOf.targets.map(located) } : null };
}
async function reviewedProposal(projectRoot, seen, address, name, stored2, proposal, { commentOffset, noteOffset }) {
  const scope = stored2?.scope ?? seen.all.find((candidate) => candidate.label === proposal.target.scope?.label) ?? scopesFor(seen, address.kind, null)[0];
  const bytes = Buffer.from(proposal.content, "utf8");
  const record = { version: proposal.version };
  let acceptance = { accepted: null, changed: true, acceptedFrom: null };
  let modifiedAt = null;
  if (stored2) {
    modifiedAt = (await lstat(stored2.target).catch(() => null))?.mtimeMs ?? null;
    const status = await withMovedAcceptance(seen, scope, address, name, await statusRecordOf(seen, scope, address), contentOf(name, stored2.record));
    const { acceptedVersion } = status;
    const acceptedText = acceptedVersion === null ? null : await acceptedBytes(seen, name, acceptedVersion).then((kept) => artifactText(kept), () => null);
    acceptance = {
      accepted: acceptedVersion === null ? null : { version: acceptedVersion, content: acceptedText },
      changed: acceptedVersion !== proposal.version,
      acceptedFrom: statusFields(address.kind, status, stored2.record.version).acceptedFrom ?? null
    };
  }
  const held = typeof proposal.sourceText === "string";
  const baseline = { kind: "source", version: held ? proposal.sourceVersion : null, content: held ? proposal.sourceText : null, at: proposal.proposedAt, by: null, gate: null, held, source: proposal.source };
  const { content: _content, sourceText: _sourceText, sourceVersion: _sourceVersion, target: _target, ...proposed } = proposal;
  return {
    path: name,
    scope,
    bytes,
    version: proposal.version,
    modifiedAt,
    ...acceptance,
    baseline,
    approvals: [],
    proposed,
    ...await migrationLinks(projectRoot, seen, name, scope),
    ...stored2 ? await listComments(seen, scope, address, commentOffset) : { comments: [], totalComments: 0, nextCommentOffset: null },
    ...await listNotes(seen, scope, address, { name, content: proposal.content, version: record.version }, noteOffset, { first: 1, last: Infinity }, { whole: true })
  };
}
const NO_BASELINE = Object.freeze({ kind: "none", version: null, content: null, at: null, by: null, gate: null, held: false });
async function changeBaseline(seen, scope, address, name, status, record, acceptedText) {
  const current = Buffer.from(contentOf(name, record)).toString("utf8");
  const textOf = async (version2) => {
    if (version2 === record.version) return current;
    const kept = await acceptedBytes(seen, name, version2).then((bytes) => artifactText(bytes), () => null);
    return kept ?? await historyText(seen, scope, address, version2).catch(() => null);
  };
  if (status.acceptedVersion !== null) {
    const content2 = acceptedText ?? await textOf(status.acceptedVersion);
    const { at, by } = acceptanceOf(status);
    return { kind: "accepted", version: status.acceptedVersion, content: content2, at, by, gate: null, held: content2 !== null };
  }
  const approval = lastAnsweredApproval(status);
  const question = await lastAnsweredQuestion(seen, scope, address).catch(() => null);
  const answered = approval && question ? question.at > approval.at ? { ...question, choice: "answered" } : approval : approval ?? (question ? { ...question, choice: "answered" } : null);
  if (!answered) return { ...NO_BASELINE };
  const content = await textOf(answered.version);
  return { kind: "answered", version: answered.version, content, at: answered.at, by: answered.by, gate: answered.gate, held: content !== null, choice: answered.choice, note: answered.note };
}
function pendingApprovals(status, record) {
  return status.pending.map((gate) => ({ id: gate.id, status: gate.status, question: gate.question, context: gate.context ?? null, askedAt: gate.askedAt ?? null, version: gate.version, changed: gate.version !== record.version }));
}
async function reviewedNotes(seen, scope, address, name, record, noteOffset) {
  const content = Buffer.from(contentOf(name, record)).toString("utf8");
  return listNotes(seen, scope, address, { name, content, version: record.version }, noteOffset, { first: 1, last: Infinity }, { whole: true });
}
const labeledScope = (seen, label) => seen.scopes.find((scope) => scope.label === label) ?? null;
async function workspaceArtifacts(projectRoot) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    const index = await artifactIndex(seen, seen.all);
    const held = (await lstat(seen.base).catch(() => null))?.isDirectory() === true;
    const entries = index.entries.map((entry) => ({ location: entry.location, scope: entry.scope, kind: entry.kind, rest: entry.rest, path: checkoutPath(seen.kinds, entry), ...hasStatus(entry.kind) ? { status: entry.status } : {} })).sort((left, right) => left.location < right.location ? -1 : left.location > right.location ? 1 : 0);
    return { indexedAt: index.indexedAt, held, scopes: seen.all, entries, repository: seen.repository ?? null };
  });
}
async function atLocation(seen, location) {
  const placed = await placeAt(seen, location);
  return placed?.record ? { ...placed, record: placed.record } : null;
}
async function placeAt(seen, location) {
  const found = typeof location === "string" ? locationArtifact(location) : null;
  if (!found || location.split("/").some((name) => !wellFormedName(name))) return null;
  const scope = seen.all.find((candidate) => candidate.label === found.scope.label);
  if (!scope) return null;
  const address = { kind: found.kind, rest: found.rest };
  const target = await resolveArtifactFile(seen, location);
  return { scope, address, target, record: await readStored(target, seen.base) };
}
async function proposalIn(projectRoot, seen, scope, address, held) {
  const file = checkoutPath(seen.kinds, address);
  if (file === null) return null;
  const proposal = await proposedFile(projectRoot, file, held ? { scope } : {}).catch(() => null);
  if (!proposal || held) return proposal;
  const placed = seen.all.find((candidate) => candidate.label === proposal.target.scope?.label) ?? scopesFor(seen, address.kind, null)[0];
  return placed?.label === scope.label ? proposal : null;
}
async function reviewStoreArtifactAt(projectRoot, location, { commentOffset = 1, noteOffset = 1 } = {}) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    const held = await atLocation(seen, location);
    if (!held) return null;
    const { scope, address, target, record } = held;
    const file = checkoutPath(seen.kinds, address);
    const modifiedAt = (await lstat(target).catch(() => null))?.mtimeMs ?? null;
    const status = await withMovedAcceptance(seen, scope, address, file ?? location, await statusRecordOf(seen, scope, address), contentOf(file ?? location, record));
    const { acceptedVersion } = status;
    const acceptedText = acceptedVersion === null ? null : await acceptedBytes(seen, file ?? location, acceptedVersion).then((bytes) => artifactText(bytes), () => null);
    return {
      location,
      path: file,
      scope,
      kind: address.kind,
      bytes: contentOf(file ?? location, record),
      version: record.version,
      modifiedAt,
      accepted: acceptedVersion === null ? null : { version: acceptedVersion, content: acceptedText },
      changed: acceptedVersion !== record.version,
      acceptedFrom: statusFields(address.kind, status, record.version).acceptedFrom ?? null,
      baseline: await changeBaseline(seen, scope, address, file ?? location, status, record, acceptedText),
      approvals: pendingApprovals(status, record),
      ...await listComments(seen, scope, address, commentOffset),
      ...await reviewedNotes(seen, scope, address, file ?? location, record, noteOffset)
    };
  });
}
async function readStoreArtifactAt(projectRoot, location) {
  return refusing(async () => {
    const held = await atLocation(await seenScopes(projectRoot), location);
    return held ? { location, scope: held.scope, bytes: contentOf(location, held.record) } : null;
  });
}
const belowScope = (seen, label, rest) => {
  const scope = seen.all.find((candidate) => candidate.label === label);
  if (!scope) return null;
  const folder = scopeFolder(scope);
  return folder === "" ? rest : `${folder}/${rest}`;
};
async function storeArtifactTarget(projectRoot, label, file) {
  return refusing(async () => {
    if (typeof file === "string" && normalizeArtifactPath(file) === file) {
      const seen2 = await seenScopes(projectRoot).catch((error) => {
        if (error?.code === "store_not_configured") return null;
        throw error;
      });
      const location = seen2 && belowScope(seen2, label, file);
      const placed = location && await placeAt(seen2, location);
      if (placed && placed.scope.label === label) {
        const proposal2 = await proposalIn(projectRoot, seen2, placed.scope, placed.address, placed.record !== null);
        if (placed.record || proposal2) return { path: checkoutPath(seen2.kinds, placed.address), location, scope: placed.scope, kind: placed.address.kind, version: proposal2?.version ?? placed.record.version };
      }
    }
    let checked;
    try {
      checked = await ownArtifact(projectRoot, file);
    } catch (error) {
      if (["store_not_configured", "not_an_artifact", "artifact_name_invalid"].includes(error?.code)) return null;
      throw error;
    }
    if (checked.file !== file) return null;
    const seen = await seenScopes(projectRoot);
    const scope = labeledScope(seen, label);
    if (!scope || !kindInScope(checked.address.kind, scope)) return null;
    const [held] = await holders(seen, checked.address, [scope]);
    const proposal = await proposalIn(projectRoot, seen, scope, checked.address, Boolean(held));
    return held || proposal ? { path: checked.file, location: artifactLocation(scope, checked.address), scope, kind: checked.address.kind, version: proposal?.version ?? held.record.version } : null;
  });
}
async function commentOnArtifact(projectRoot, { path: file, location = null, label, version: expected, line, text: text2, author, entry }) {
  return refusing(async () => {
    if (location !== null) {
      const seen2 = await seenScopes(projectRoot);
      return withArtifactStoreLock(seen2, async () => {
        const held = await atLocation(seen2, location);
        if (!held || held.scope.label !== label) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
        if (held.record.version !== expected) throw fail("version_conflict", `${location} changed since the page read it.`, { version: held.record.version });
        return addComment(seen2, held.scope, held.address, { version: expected, line, text: text2, author, entry });
      });
    }
    const { file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const scope = labeledScope(seen, label);
      const [held] = scope ? await holders(seen, address, [scope]) : [];
      if (!held) throw notFound(normalized);
      if (held.record.version !== expected) throw fail("version_conflict", `${normalized} changed since the page read it.`, { version: held.record.version });
      return addComment(seen, scope, address, { version: expected, line, text: text2, author, entry });
    });
  });
}
async function storeNoteTarget(projectRoot, label, below2, id) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot).catch((error) => {
      if (error?.code === "store_not_configured") return null;
      throw error;
    });
    const location = seen && belowScope(seen, label, below2);
    const held = location && await placeAt(seen, location);
    if (!held || held.scope.label !== label) return null;
    const proposal = await proposalIn(projectRoot, seen, held.scope, held.address, held.record !== null);
    if (!held.record && !proposal) return null;
    const name = checkoutPath(seen.kinds, held.address) ?? location;
    const artifact = proposal ? { name, content: proposal.content, version: proposal.version } : { name, content: Buffer.from(contentOf(name, held.record)).toString("utf8"), version: held.record.version };
    const found = await noteOf(seen, held.scope, held.address, artifact, id);
    return found ? { path: checkoutPath(seen.kinds, held.address), location, scope: held.scope, kind: held.address.kind, version: artifact.version, ...found } : null;
  });
}
async function applyPersonNote(projectRoot, { location, label, version: version2 = null, revision = null, operation, author, itemExists, routes }) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const held = await placeAt(seen, location);
      const proposal = held && held.scope.label === label ? await proposalIn(projectRoot, seen, held.scope, held.address, held.record !== null) : null;
      if (!held || held.scope.label !== label || !held.record && !proposal) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
      const name = checkoutPath(seen.kinds, held.address) ?? location;
      const artifact = proposal ? { name, content: proposal.content, version: proposal.version } : { name, content: decode(contentOf(name, held.record), name), version: held.record.version };
      if (version2 !== null && artifact.version !== version2) throw fail("version_conflict", `${name} changed since the page read it.`, { version: artifact.version });
      if (operation.note !== void 0) {
        const current = await noteOf(seen, held.scope, held.address, artifact, operation.note);
        if (!current) throw fail("note_unknown", `${name} holds no note ${JSON.stringify(operation.note)}.`);
        if (current.revision !== revision) throw fail("note_changed", `The note ${operation.note} changed since the page read it.`, { revision: current.revision });
      }
      const { results, notes, changes, sent } = await applyNoteOperations(seen, held.scope, held.address, artifact, [operation], { author, itemExists, places: true, routes });
      const [change] = changes;
      const file = checkoutPath(seen.kinds, held.address);
      return { results, notes, applied: noteChangeEntry({ note: change.note, name: change.name, change: change.value }, { path: file, scope: held.scope, location }), deliveries: { location, path: file, sent: sent ?? [] } };
    });
  });
}
const NOTE_CHANGE_ACTIONS = {
  note: () => "note.write",
  reply: () => "note.reply",
  edit: () => "note.edit",
  state: (change) => change.state === "addressed" ? "note.address" : "note.reopen",
  answer: (change) => change.withdrawn ? "gate.withdraw" : "gate.answer"
};
const NOTE_CHANGE_AFTER = {
  note: (change) => ({ version: change.version, block: change.block.index, words: change.words, text: change.text, mentions: change.mentions }),
  reply: (change) => ({ text: change.text, mentions: change.mentions }),
  edit: (change) => ({ reply: change.reply, text: change.text, mentions: change.mentions }),
  state: (change) => ({ state: change.state }),
  answer: (change) => change.withdrawn ? "withdrawn" : { choice: change.choice, note: change.note }
};
function noteChangeEntry({ note, name, change }, { path: file, scope, location }) {
  const folder = scopeFolder(scope);
  const below2 = folder === "" ? location : location.slice(folder.length + 1);
  const author = change.kind === "state" || change.kind === "answer" ? change.by : change.author;
  return {
    id: noteChangeId(note, name),
    action: NOTE_CHANGE_ACTIONS[change.kind](change),
    target: change.kind === "note" ? `artifact:${scope.label}:${file ?? below2}` : change.kind === "answer" ? `note-gate:${scope.label}:${below2}#${change.gate}` : `note:${scope.label}:${below2}#${note}`,
    before: null,
    after: NOTE_CHANGE_AFTER[change.kind](change),
    at: change.at,
    by: { name: author.name, email: null, checkout: null, host: author.host },
    via: "review-app",
    initiative: null,
    artifact: { path: file, scope }
  };
}
async function updateNotes(input, { author, itemExists }) {
  return refusing(async () => {
    assertInput(UPDATE_NOTES_CALL, input);
    const { config, file, address } = await ownArtifact(input.projectRoot, input.path);
    const given = scopeInput(config, input);
    checkKindScope(address.kind, given);
    const seen = await seenScopes(input.projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const candidates = (given ? [scopeOf(seen, given)] : seen.all).filter((scope2) => kindInScope(address.kind, scope2));
      const held = await holders(seen, address, candidates);
      if (held.length > 1) throw ambiguous(file, held);
      let scope, artifact;
      if (held.length) {
        const [{ scope: holder, record }] = held;
        scope = holder;
        artifact = { name: file, content: decode(contentOf(file, record), file), version: record.version };
      } else {
        const proposed = [];
        for (const candidate of candidates) {
          const proposal = await proposalIn(input.projectRoot, seen, candidate, address, false);
          if (proposal) proposed.push({ scope: candidate, proposal });
        }
        if (proposed.length !== 1) throw notFound(file);
        scope = proposed[0].scope;
        artifact = { name: file, content: proposed[0].proposal.content, version: proposed[0].proposal.version };
      }
      const initiative = typeof input.initiative === "string" ? input.initiative : null;
      const applied = await applyNoteOperations(seen, scope, address, artifact, input.operations, { author, itemExists, initiative });
      if (author?.type === "agent") {
        const { recordNoteSession } = await import("./note-deliveries.mjs");
        await recordNoteSession(input.projectRoot, author.session, { workItem: typeof author.workItem === "string" ? author.workItem : null });
      }
      const asked = applied.results.filter((result) => typeof result.gate === "string");
      if (asked.length) {
        const askOps = input.operations.filter((op) => op?.op === "ask");
        const { recordGateAskers } = await import("./gate-askers.mjs");
        const location = artifactLocation(scope, address);
        await recordGateAskers(input.projectRoot, asked.map((result, index) => {
          const raw = askOps[index]?.addressedTo;
          return {
            gate: result.gate,
            named: initiative,
            target: noteGateTarget(scope, location, result.gate),
            ...raw !== void 0 ? { addressedTo: parseAddressedTo(raw) } : {}
          };
        }));
      }
      return applied;
    });
  });
}
function noteGateTarget(scope, location, gate) {
  const folder = scopeFolder(scope);
  return `note-gate:${scope.label}:${folder === "" ? location : location.slice(folder.length + 1)}#${gate}`;
}
const questionBlock = (block) => block ? { index: block.index, kind: block.kind, text: block.shown ?? null } : null;
async function questionGates(projectRoot, { answered = false, older = false, now = Date.now() } = {}) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const gates = [];
    for (const entry of await holdings(seen, "", null)) {
      const address = artifactAddress(seen.kinds, entry.path);
      if (!address) continue;
      const found = await questionGatesOf(seen, entry.scope, address);
      if (!found.length) continue;
      const location = artifactLocation(entry.scope, address);
      const stored2 = await readStored(entry.target).catch(() => null);
      for (const item of found) {
        const kept = answered ? item.gate.status === "answered" && now - (Date.parse(item.gate.answer.answeredAt) || 0) <= ANSWERED_APPROVAL_KEPT_MS !== older : item.gate.status === "pending";
        if (!kept) continue;
        gates.push({
          ...item.gate,
          note: item.note,
          version: item.version,
          block: questionBlock(item.block),
          words: item.words,
          state: item.state,
          revision: item.revision,
          target: noteGateTarget(entry.scope, location, item.gate.id),
          artifact: { path: entry.path, location, scope: entry.scope, kind: entry.kind, title: documentTitle(stored2) }
        });
      }
    }
    if (answered) gates.sort((left, right) => (Date.parse(right.answer.answeredAt) || 0) - (Date.parse(left.answer.answeredAt) || 0));
    return gates;
  });
}
async function storeQuestionTarget(projectRoot, label, below2, id) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot).catch((error) => {
      if (error?.code === "store_not_configured") return null;
      throw error;
    });
    const location = seen && belowScope(seen, label, below2);
    const held = location && await atLocation(seen, location);
    if (!held || held.scope.label !== label) return null;
    const found = (await questionGatesOf(seen, held.scope, held.address)).find((item) => item.gate.id === id);
    if (!found) return null;
    const { version: askedVersion, ...rest } = found;
    return { path: checkoutPath(seen.kinds, held.address), location, scope: held.scope, kind: held.address.kind, version: held.record.version, askedVersion, ...rest, block: questionBlock(found.block) };
  });
}
async function answerStoreQuestion(projectRoot, { label, below: below2, id, choice = null, note = null, withdrawn = false, by, revision = null }) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const location = belowScope(seen, label, below2);
      const held = location && await atLocation(seen, location);
      if (!held || held.scope.label !== label) throw fail("unknown_gate", `No scope of the record store holds the artifact at ${below2}.`);
      const answered = await answerQuestionGate(seen, held.scope, held.address, id, { choice, note, withdrawn, by, revision });
      const [change] = answered.changes;
      return { note: answered.note, gate: answered.gate, applied: noteChangeEntry({ note: change.note, name: change.name, change: change.value }, { path: checkoutPath(seen.kinds, held.address), scope: held.scope, location }) };
    });
  });
}
async function artifactQuestionGates(projectRoot, file, scope, component) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const normalized = normalizeArtifactPath(file);
    const address = normalized ? artifactAddress(kinds, normalized) : null;
    if (!address || address.rest === "") return [];
    const seen = await seenScopes(projectRoot);
    const given = scopeInput(config, namedScope(seen, scope, component));
    const held = await holders(seen, address, scopesFor(seen, address.kind, given));
    const gates = [];
    for (const entry of held) {
      const location = artifactLocation(entry.scope, address);
      for (const { gate } of await questionGatesOf(seen, entry.scope, address)) {
        const { answer, withdrawn, ...rest } = gate;
        gates.push({ ...rest, target: noteGateTarget(entry.scope, location, gate.id), ...answer ? { answer } : {}, ...withdrawn ? { withdrawn: { at: withdrawn.at, by: { name: withdrawn.by.name } } } : {}, [GATE_TARGET]: noteGateTarget(entry.scope, location, gate.id) });
      }
    }
    return gates;
  });
}
const GATE_TARGET = Symbol("prism.gateTarget");
async function heldGate(projectRoot, target) {
  const closed = { target, question: null, askedAt: null, status: "closed", answeredAt: null, answer: null, documents: [], asker: null };
  const question = /^note-gate:([^:]+):(.+)#(gate-[0-9a-f]{16})$/.exec(target);
  if (question) {
    const found = await storeQuestionTarget(projectRoot, question[1], question[2], question[3]);
    if (!found) return closed;
    const status = found.gate.status === "pending" || found.gate.status === "answered" ? found.gate.status : "closed";
    return { target, question: found.gate.question, askedAt: found.gate.askedAt, status, answeredAt: found.gate.answer?.answeredAt ?? null, answer: answerLabel(found.gate), documents: [found.location], asker: found.author?.type === "agent" ? found.author.session : null };
  }
  const { readGateAsker } = await import("./gate-askers.mjs");
  const approval = /^approval:(approval-[0-9a-f]{8,32})$/.exec(target);
  if (approval) {
    const [found] = await approvalGatesWithIds(projectRoot, [approval[1]]);
    if (!found) return closed;
    const seen = await seenScopes(projectRoot);
    const address = artifactAddress(seen.kinds, found.artifact.path);
    const asker2 = (await readGateAsker(projectRoot, { gate: approval[1] })).holder;
    return { target, question: found.gate.question, askedAt: found.gate.askedAt, status: found.gate.answer ? "answered" : "pending", answeredAt: found.gate.answer?.answeredAt ?? null, answer: answerLabel(found.gate), documents: address ? [artifactLocation(found.artifact.scope, address)] : [], asker: asker2 };
  }
  const initiativeGate = /^gate:([^/]+)\/(.+)$/.exec(target);
  if (!initiativeGate) return closed;
  const { readCoordinationState } = await import("./state.mjs");
  const read = await readCoordinationState({ projectRoot, initiative: initiativeGate[1] });
  const gate = (read.state?.pending ?? []).find((item) => item?.id === initiativeGate[2]);
  if (!gate) return closed;
  const documents = [];
  for (const file of Array.isArray(gate.artifacts) ? gate.artifacts : []) {
    const placed = await storeArtifactLocation(projectRoot, file).catch(() => null);
    if (placed) documents.push(placed.location);
  }
  const asker = (await readGateAsker(projectRoot, { initiative: initiativeGate[1], gate: gate.id })).holder;
  return { target, question: gate.question, askedAt: gate.askedAt, status: gate.answer ? "answered" : "pending", answeredAt: gate.answer?.answeredAt ?? null, answer: answerLabel(gate), documents, asker };
}
function answerLabel(gate) {
  const answer = gate?.answer;
  if (!answer) return null;
  const choice = answer.choice === null || answer.choice === void 0 ? null : (Array.isArray(gate.options) ? gate.options.find((option) => option?.id === answer.choice)?.label : null) ?? String(answer.choice);
  const note = typeof answer.note === "string" && answer.note ? answer.note : null;
  return [choice, note].filter(Boolean).join(" \u2014 ") || null;
}
async function pendingGateAsked(projectRoot, holder, { location, path: file }) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    const held = await atLocation(seen, location);
    if (!held) return null;
    const found = [];
    for (const item of await questionGatesOf(seen, held.scope, held.address)) {
      if (item.gate.status === "pending" && item.author?.type === "agent" && item.author.session === holder) found.push({ target: noteGateTarget(held.scope, location, item.gate.id), question: item.gate.question, askedAt: item.gate.askedAt });
    }
    const { readGateAsker } = await import("./gate-askers.mjs");
    if (hasStatus(held.address.kind)) {
      for (const gate of (await statusRecordOf(seen, held.scope, held.address)).pending) {
        if ((await readGateAsker(projectRoot, { gate: gate.id })).holder === holder) found.push({ target: `approval:${gate.id}`, question: gate.question, askedAt: gate.askedAt });
      }
    }
    if (file !== null) {
      const { listInitiatives } = await import("./record-store.mjs");
      const { readCoordinationState } = await import("./state.mjs");
      for (const initiative of await listInitiatives(projectRoot).catch(() => [])) {
        const read = await readCoordinationState({ projectRoot, initiative }).catch(() => null);
        for (const gate of read?.state?.pending ?? []) {
          if (!gate || gate.answer || !Array.isArray(gate.artifacts) || !gate.artifacts.includes(file)) continue;
          if ((await readGateAsker(projectRoot, { initiative, gate: gate.id })).holder === holder) found.push({ target: `gate:${initiative}/${gate.id}`, question: gate.question, askedAt: gate.askedAt });
        }
      }
    }
    return found.sort((left, right) => left.askedAt < right.askedAt ? 1 : left.askedAt > right.askedAt ? -1 : 0)[0] ?? null;
  });
}
async function answerNotes(projectRoot, { target, askedAt, answeredAt, documents, settle = true }) {
  try {
    if (!documents.length || ((await readWorkflowConfig(projectRoot)).workspace?.store ?? null) === null) return [];
    const seen = await seenScopes(projectRoot);
    const found = [];
    const locations = /* @__PURE__ */ new Set();
    for (const document of documents) {
      const location = typeof document === "string" ? (await storeArtifactLocation(projectRoot, document).catch(() => null))?.location : document.location;
      if (typeof location !== "string" || locations.has(location)) continue;
      locations.add(location);
      const held = await atLocation(seen, location);
      if (!held) continue;
      const artifact = await currentArtifact(seen, held.scope, held.address, location);
      if (artifact) found.push(...await answerNotesOn(seen, held.scope, held.address, artifact, { since: askedAt, until: answeredAt, target }, { settle }));
    }
    return found.sort((left, right) => left.at < right.at ? -1 : left.at > right.at ? 1 : 0);
  } catch {
    return [];
  }
}
async function writeStoreArtifact(projectRoot, file, decide, { follow = false } = {}) {
  return refusing(async () => {
    const { config, kinds, file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const scopes = scopesFor(seen, address.kind, null);
      const held = await holders(seen, address, scopes);
      if (held.length > 1) throw ambiguous(normalized, held);
      const current = held[0] ?? null;
      const unchanged = { written: false, scope: current?.scope ?? null, version: current?.record.version ?? null };
      const next = await decide(current === null ? null : decode(contentOf(normalized, current.record), normalized));
      if (next === void 0 || next === null && current === null) return unchanged;
      const preferred = next !== null && (current === null || follow) ? await ownScope(seen, address, scopes) : current?.scope ?? null;
      const check = (operation) => checkOperation(config, kinds, operation);
      const inScope = (operation, scope) => {
        try {
          return check({ ...operation, ...scopeFieldsOf(scope) });
        } catch (error) {
          if (error?.code === "component_unknown") return null;
          throw error;
        }
      };
      const version2 = current?.record.version ?? null;
      let checked;
      if (next === null) checked = [check({ op: "remove", path: normalized, expectedVersion: version2 })];
      else if (current === null) checked = [inScope({ op: "write", path: normalized, content: next, expectedVersion: null }, preferred) ?? check({ op: "write", path: normalized, content: next, expectedVersion: null })];
      else {
        const moved = preferred.label !== current.scope.label && inScope({ op: "move_scope", path: normalized, expectedVersion: version2 }, preferred);
        if (moved) checked = [moved, check({ op: "write", path: normalized, content: next, expectedVersion: version2, ...scopeFieldsOf(preferred) })];
        else if (Buffer.from(next, "utf8").equals(current.record.bytes)) return unchanged;
        else checked = [check({ op: "write", path: normalized, content: next, expectedVersion: version2 })];
      }
      const entry = (await applyOperations(seen, checked)).artifacts.at(-1);
      return { written: true, scope: entry.scope, version: entry.version ?? null };
    });
  });
}
const seenArtifacts = (seen) => holdings(seen, "", null);
async function storedArtifactIn(seen, scope, address) {
  const location = artifactLocation(scope, address);
  const target = await resolveArtifactFile(seen, location);
  return { target, location, record: await readStored(target, seen.base) };
}
const FORMAT_KINDS = /* @__PURE__ */ new Set(["requirements", "adrs", "glossary"]);
async function storeScopes(seen) {
  let names = [];
  try {
    names = (await readdir(path.join(seen.base, "repositories"), { withFileTypes: true })).filter((entry) => entry.isDirectory() && wellFormedName(entry.name)).map((entry) => entry.name).sort();
  } catch (error) {
    if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
  }
  const scopes = [WORKSPACE_SCOPE];
  for (const name of names) scopes.push(...await repositoryScopes(seen, name));
  return scopes;
}
async function namedHoldings(seen, kinds, paths) {
  const found = [];
  for (const file of new Set(paths)) {
    const address = normalizeArtifactPath(file) === file ? artifactAddress(kinds, file) : null;
    if (!address || address.rest === "" || malformedArtifactName(address) !== null) continue;
    for (const { scope, target } of await holders(seen, address, seen.scopes.filter((scope2) => kindInScope(address.kind, scope2)), async (target2) => await locationKind(target2, seen.base).catch(() => null) === "file" ? {} : null)) {
      found.push({ path: file, scope, kind: address.kind, target });
    }
  }
  return found;
}
async function seenArtifactTexts(projectRoot, { paths = null } = {}) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const resolve = manyReads(seen);
    const statusOf = async (scope, file, kind) => hasStatus(kind) ? (await statusRecordOf(seen, scope, artifactAddress(kinds, file), resolve)).status : null;
    const artifacts = [];
    for (const entry of paths === null ? await holdings(seen, "", null) : await namedHoldings(seen, kinds, paths)) {
      if (!FORMAT_KINDS.has(entry.kind)) continue;
      const record = await readStored(entry.target);
      if (record === null) continue;
      artifacts.push({ path: entry.path, scope: entry.scope, kind: entry.kind, bytes: record.bytes, size: record.size, version: record.version, status: await statusOf(entry.scope, entry.path, entry.kind) });
    }
    let everyScope = null;
    const copies = /* @__PURE__ */ new Map();
    const copiesOf = (file) => {
      if (!copies.has(file)) copies.set(file, (async () => {
        const address = normalizeArtifactPath(file) === file ? artifactAddress(kinds, file) : null;
        if (!address || !hasStatus(address.kind) || address.rest === "" || malformedArtifactName(address) !== null) return [];
        everyScope ??= storeScopes(seen);
        const held = await holders(seen, address, (await everyScope).filter((scope) => kindInScope(address.kind, scope)));
        const found = [];
        for (const { scope, record } of held) found.push({ scope, bytes: record.bytes, status: await statusOf(scope, file, address.kind) });
        return found;
      })());
      return copies.get(file);
    };
    return { repository: seen.repository, artifacts, copiesOf: (file) => refusing(() => copiesOf(file)) };
  });
}
const ARTIFACT_CONTENT_MAX = CONTENT_MAX;
function artifactText(bytes) {
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}
async function createMovedArtifacts(seen, writes, { held = null } = {}) {
  const items = writes.map(({ file, address, scope, bytes, text: text2, writtenStatus }) => ({
    operation: { op: "write", path: file, content: text2, bytes, expectedVersion: null, writtenStatus, ...scopeFieldsOf(scope) },
    file,
    address,
    given: scope.kind === "component" ? { kind: "component", component: scope.component } : { kind: scope.kind }
  }));
  return items.length ? (await applyOperations(seen, items, { held })).artifacts : [];
}
async function recordMovedStatus(seen, scope, address, written, bytes) {
  if (!hasStatus(address.kind)) return false;
  const target = await resolveStatusFile(seen, statusRecordLocation(scope, address));
  if (await locationKind(target, baseFor(seen, target)) !== "missing") return false;
  let record = newRecord(address.kind, written ?? null);
  if (acceptedWhenMoved(address.kind, written)) {
    const version2 = artifactVersion(bytes);
    const kept = await resolveStatusFile(seen, acceptedLocation(version2));
    if (await locationKind(kept, baseFor(seen, kept)) === "missing") {
      await resolveAgain(seen, kept);
      await mkdir(path.dirname(kept), { recursive: true });
      await resolveAgain(seen, kept);
      await writeAtomically(kept, bytes);
    }
    record = withAcceptedVersion(record, version2, { event: "moved", at: (/* @__PURE__ */ new Date()).toISOString() });
  }
  await resolveAgain(seen, target);
  await mkdir(path.dirname(target), { recursive: true });
  await resolveAgain(seen, target);
  await writeAtomically(target, serializeRecord(record));
  await markArtifactIndexStale(seen.store.base);
  if (seen.store.sync) scheduleRecordSync(seen.store.base);
  return true;
}
async function writeMovedView(seen, file, address, scope, content, expectedVersion) {
  const item = { operation: { op: "write", path: file, content, expectedVersion, ...scopeFieldsOf(scope) }, file, address, given: { kind: scope.kind } };
  return (await applyOperations(seen, [item])).artifacts[0];
}
async function artifactAtLocation(projectRoot, storeBase, location) {
  const found = locationArtifact(location);
  if (!found) return null;
  const named = { path: null, scope: found.scope };
  try {
    const { kinds } = await configuration(projectRoot);
    if ((await recordStoreOf(projectRoot)).base !== storeBase) return named;
    const file = artifactPathOf(kinds, found.kind, found.rest);
    const address = file === null ? null : artifactAddress(kinds, file);
    return address?.kind === found.kind && address.rest === found.rest ? { ...named, path: file } : named;
  } catch {
    return named;
  }
}
async function storeArtifactPaths(projectRoot, folder = "") {
  return refusing(async () => {
    await configuration(projectRoot);
    const normalized = normalizeArtifactPath(folder);
    if (normalized === null) throw notAnArtifact(folder);
    const seen = await seenScopes(projectRoot);
    return (await holdings(seen, normalized, null)).map(({ path: found, scope, kind }) => ({ path: found, scope, kind }));
  });
}
async function storeArtifactLocation(projectRoot, file) {
  return refusing(async () => {
    const { file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    const scopes = scopesFor(seen, address.kind, null);
    const held = await holders(seen, address, scopes);
    if (held.length > 1) throw ambiguous(normalized, held);
    const scope = held[0]?.scope ?? await ownScope(seen, address, scopes);
    return { scope, location: artifactLocation(scope, address) };
  });
}
function namedScope(seen, scope, component) {
  if (scope === void 0 || scope === null) return {};
  if (typeof scope === "object") return namedScope(seen, scope.kind, scope.component);
  if (scope === "component" || SCOPE_KINDS.has(scope) && component === void 0) return { scope, ...component === void 0 ? {} : { component } };
  if (scope === seen.repository) return { scope: "repository" };
  if (typeof scope === "string" && scope.startsWith(`${seen.repository}/`)) return { scope: "component", component: scope.slice(seen.repository.length + 1) };
  throw fail("scope_invalid", `${JSON.stringify(scope)} is no scope this checkout sees: ${SCOPE_TEXT}.`);
}
async function answerArtifactApproval(projectRoot, { path: file, scope, component, id, choice, note = null, by, entry = null }) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const item = checkOperation(config, kinds, { op: "answer_approval", path: file, ...namedScope(seen, scope, component), answer: { id, choice, note, by, entry } });
    return withArtifactStoreLock(seen, async () => {
      const holding = (await seenPendingGates(seen)).filter((gate) => gate.id === id);
      if (holding.length > 1) throw fail("approval_ambiguous", ambiguousApprovalMessage(id, holding), { holders: holding.map((gate) => gate.artifact) });
      return (await applyOperations(seen, [item])).artifacts[0];
    });
  });
}
async function withdrawArtifactApproval(projectRoot, { path: file, scope, component, id, by, entry = null }) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const item = checkOperation(config, kinds, { op: "withdraw_approval", path: file, ...namedScope(seen, scope, component), withdrawal: { id, by, entry } });
    return withArtifactStoreLock(seen, async () => {
      const holding = (await seenPendingGates(seen)).filter((gate) => gate.id === id);
      if (holding.length > 1) throw fail("approval_ambiguous", ambiguousApprovalMessage(id, holding), { holders: holding.map((gate) => gate.artifact) });
      return (await applyOperations(seen, [item])).artifacts[0];
    });
  });
}
function ambiguousApprovalMessage(id, gates) {
  const named = gates.map((gate) => `${gate.artifact.path} (${gate.artifact.scope?.label ?? "workspace"})`);
  return `More than one pending approval holds the id ${id}, so an answer to it cannot tell which file it approves: ${named.join(", ")}. Nothing was recorded; the agent asks again for the file it means.`;
}
async function statusHoldings(seen) {
  const found = [];
  for (const entry of seen.kinds.kinds.filter((candidate) => hasStatus(candidate.kind))) found.push(...(await holdings(seen, entry.path, null)).filter((held) => held.kind === entry.kind));
  return sortEntries(found);
}
async function pendingApprovalGates(projectRoot) {
  return refusing(async () => {
    await configuration(projectRoot);
    return seenPendingGates(await seenScopes(projectRoot));
  });
}
const ANSWERED_APPROVAL_KEPT_MS = 7 * 24 * 60 * 60 * 1e3;
async function answeredApprovalGates(projectRoot, now = Date.now(), { older = false } = {}) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const gates = [];
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
      const asked = (gate) => Date.parse(gate?.askedAt ?? "") || 0;
      const latest = Math.max(0, ...[...record.pending, ...record.closed].map(asked));
      const current = record.closed.filter((gate) => gate.answer && asked(gate) === latest && now - (Date.parse(gate.answer.answeredAt ?? "") || 0) <= ANSWERED_APPROVAL_KEPT_MS !== older);
      if (!current.length) continue;
      const stored2 = await readStored(entry.target).catch(() => null);
      for (const gate of current) gates.push({ ...gate, artifact: { path: entry.path, scope: entry.scope, kind: entry.kind, title: documentTitle(stored2) }, recorded: record.status, current: stored2?.version ?? null, changed: stored2?.version !== gate.version, resolution: await approvalResolution(seen.root, gate, record).catch(() => null) });
    }
    return gates.sort((left, right) => (Date.parse(right.answer.answeredAt) || 0) - (Date.parse(left.answer.answeredAt) || 0));
  });
}
function documentTitle(record) {
  if (!record?.bytes) return null;
  const match = /^# +(.+?)\s*$/m.exec(record.bytes.subarray(0, 8192).toString("utf8"));
  return match ? match[1].slice(0, 300) : null;
}
async function seenPendingGates(seen) {
  const gates = [];
  const resolve = manyReads(seen);
  for (const entry of await statusHoldings(seen)) {
    const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
    if (!record.pending.length) continue;
    const current = await readStored(entry.target).catch(() => null);
    for (const gate of record.pending) gates.push({ ...gate, artifact: { path: entry.path, scope: entry.scope, kind: entry.kind, title: documentTitle(current) }, recorded: record.status, current: current?.version ?? null, changed: current?.version !== gate.version });
  }
  return gates;
}
const ANSWER_EVENTS = { approved: "approve", changes_requested: "request-changes" };
const ENTRY_KEYS = ["id", "action", "target", "before", "after", "at", "by", "via"];
const isPlainRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => isPlainRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const appliedEntry = (item) => {
  if (!isPlainRecord(item) || !Object.hasOwn(ANSWER_EVENTS, item.event) || typeof item.gate !== "string" || item.gate === "" || !storedTime(item.at)) return null;
  if (!isPlainRecord(item.by) || typeof item.by.name !== "string" || typeof item.by.host !== "string") return null;
  const entry = item.entry;
  if (!exactKeys(entry, ENTRY_KEYS) || typeof entry.id !== "string" || !/^[0-9a-f]{32}$/.test(entry.id)) return null;
  if (entry.action !== "gate.answer" || entry.target !== `approval:${item.gate}` || entry.before !== null || entry.via !== "review-app") return null;
  if (!exactKeys(entry.after, ["choice", "note"]) || entry.after.choice !== ANSWER_EVENTS[item.event]) return null;
  if (entry.after.note !== null && !(typeof entry.after.note === "string" && entry.after.note.length <= 4e3)) return null;
  if (!storedTime(entry.at) || entry.at !== item.at || !storedAuthor(entry.by) || entry.by.name !== item.by.name) return null;
  return entry;
};
async function appliedArtifactActions(projectRoot, { latest = Infinity } = {}) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const listed = /* @__PURE__ */ new Map();
    const now = Date.now();
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
      for (const item of record.history) {
        const applied = appliedEntry(item);
        if (applied && !aheadOfClock(applied.at, now) && !listed.has(applied.id)) listed.set(applied.id, { ...applied, initiative: null, artifact: { path: entry.path, scope: entry.scope } });
      }
    }
    const artifacts = (await holdings(seen, "", null)).map(({ path: file, scope }) => ({ path: file, scope }));
    for (const comment of await appliedComments(seen, now, { latest, artifacts, resolve })) if (!listed.has(comment.id)) listed.set(comment.id, comment);
    const noted = artifacts.flatMap((artifact) => {
      const address = artifactAddress(seen.kinds, artifact.path);
      return address === null ? [] : [{ ...artifact, address, location: artifactLocation(artifact.scope, address) }];
    });
    for (const found of await personNoteChanges(seen, noted, { latest, now })) {
      const entry = noteChangeEntry(found, found.artifact);
      if (!listed.has(entry.id)) listed.set(entry.id, entry);
    }
    return [...listed.values()];
  });
}
async function artifactStoreLocation(projectRoot, { path: file, scope }) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const address = artifactAddress(kinds, file);
    return address ? artifactLocation(scope, address) : null;
  });
}
async function appliedArtifactAction(projectRoot, { location, id, action, comment = null }) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const named = locationArtifact(location);
    if (!named) return null;
    const file = artifactPathOf(seen.kinds, named.kind, named.rest);
    const address = file === null ? null : artifactAddress(seen.kinds, file);
    if (!address || address.kind !== named.kind || address.rest !== named.rest || malformedArtifactName(address) !== null) return null;
    const scope = seen.scopes.find((candidate) => kindInScope(address.kind, candidate) && artifactLocation(candidate, address) === location);
    if (!scope) return null;
    const target = await resolveArtifactFile(seen, location).catch(() => null);
    if (!target || await locationKind(target, seen.base).catch(() => null) !== "file") return null;
    const now = Date.now();
    const artifact = { path: file, scope };
    if (action === "gate.answer") {
      if (!hasStatus(address.kind)) return null;
      const record = await statusRecordOf(seen, scope, address);
      const applied = record.history.map(appliedEntry).find((entry) => entry?.id === id) ?? null;
      return applied && !aheadOfClock(applied.at, now) ? { ...applied, initiative: null, artifact } : null;
    }
    if (action === "artifact.comment" && typeof comment === "string") return appliedComment(seen, artifact, address, { comment, id }, now);
    return null;
  });
}
async function approvalGatesWithIds(projectRoot, ids) {
  return refusing(async () => {
    await configuration(projectRoot);
    const wanted = new Set(ids);
    const seen = await seenScopes(projectRoot);
    const gates = [];
    if (!wanted.size) return gates;
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
      for (const gate of waitableGates(record)) if (wanted.has(gate.id) && !gate.withdrawn) gates.push({ artifact: { path: entry.path, scope: entry.scope }, gate: { ...gate, artifact: entry.path } });
    }
    return gates;
  });
}
async function storeArtifactStatuses(projectRoot, folder = "") {
  return refusing(async () => {
    await configuration(projectRoot);
    const normalized = normalizeArtifactPath(folder);
    if (normalized === null) throw notAnArtifact(folder);
    const seen = await seenScopes(projectRoot);
    const statuses = [];
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      if (below(normalized, entry.path)) statuses.push({ path: entry.path, scope: entry.scope, status: (await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve)).status });
    }
    return statuses;
  });
}
async function storeArtifactComments(projectRoot, file, label) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const normalized = normalizeArtifactPath(file);
    const address = normalized ? artifactAddress(kinds, normalized) : null;
    if (!address || address.rest === "") return [];
    const seen = await seenScopes(projectRoot);
    const scope = labeledScope(seen, label);
    if (!scope) return [];
    const comments = [];
    for (let offset = 1; offset !== null; ) {
      const read = await listComments(seen, scope, address, offset);
      comments.push(...read.comments);
      offset = read.nextCommentOffset;
    }
    return comments;
  });
}
async function storeArtifactPersonNotes(projectRoot, file, label, since) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const normalized = normalizeArtifactPath(file);
    const address = normalized ? artifactAddress(kinds, normalized) : null;
    if (!address || address.rest === "") return [];
    const seen = await seenScopes(projectRoot);
    const scope = labeledScope(seen, label);
    if (!scope) return [];
    const artifact = await currentArtifact(seen, scope, address, normalized);
    return artifact ? personNotesSince(seen, scope, address, artifact, since) : [];
  });
}
async function storeNotesMentioning(projectRoot, item) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["storeNotesMentioning", item], () => notesMentioningIn(seen, item));
  });
}
async function notesMentioningIn(seen, item) {
  {
    const found = [];
    for (const entry of await holdings(seen, "", null)) {
      const address = artifactAddress(seen.kinds, entry.path);
      const notes = await notesMentioning(seen, entry.scope, address, () => currentArtifact(seen, entry.scope, address, entry.path), item);
      for (const note of notes) found.push({ artifact: { path: entry.path, scope: entry.scope }, note });
    }
    return found.sort((left, right) => left.note.at < right.note.at ? -1 : left.note.at > right.note.at ? 1 : left.note.id < right.note.id ? -1 : left.note.id > right.note.id ? 1 : 0);
  }
}
async function currentArtifact(seen, scope, address, name) {
  const { record } = await storedArtifactIn(seen, scope, address);
  if (!record || record.bytes === null) return null;
  try {
    return { name, content: decoder.decode(record.bytes), version: record.version };
  } catch {
    return null;
  }
}
async function artifactApprovalGates(projectRoot, file, scope, component, { since = false } = {}) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const { address, given } = checkOperation(config, kinds, { op: "answer_approval", path: file, ...namedScope(seen, scope, component) });
    const held = await holders(seen, address, scopesFor(seen, address.kind, given));
    if (since) {
      const gates = [];
      for (const entry of held) gates.push(...waitableGates(await statusRecordOf(seen, entry.scope, address)));
      return gates;
    }
    if (held.length > 1) throw ambiguous(file, held);
    if (!held.length) throw notFound(file);
    return waitableGates(await statusRecordOf(seen, held[0].scope, address));
  });
}
async function artifactApprovalResolutions(projectRoot, file, scope, ids) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const { address, given } = checkOperation(config, kinds, { op: "answer_approval", path: file, ...namedScope(seen, scope, void 0) });
    const wanted = new Set(ids);
    const resolutions = {};
    for (const entry of await holders(seen, address, scopesFor(seen, address.kind, given))) {
      const record = await statusRecordOf(seen, entry.scope, address);
      for (const gate of [...record.pending, ...record.closed]) {
        if (!wanted.has(gate.id) || resolutions[gate.id]) continue;
        const resolution = await approvalResolution(seen.root, gate, record);
        if (resolution) resolutions[gate.id] = resolution;
      }
    }
    return resolutions;
  });
}
async function planSeen(seen, plan) {
  const scopes = [WORKSPACE_SCOPE];
  for (const repository of [...new Set(plan.repositories)].sort()) scopes.push(...await repositoryScopes(seen, repository));
  return { ...seen, scopes };
}
function planSliceOf(plan, file) {
  let found = null;
  for (const slice of plan.slices) if (below(slice.folder, file) && (found === null || slice.folder.length > found.folder.length)) found = slice;
  return found;
}
async function planSliceFiles(wide, plan) {
  return (await holdings(wide, plan.folder, null)).filter((entry) => entry.kind === "plans" && path.posix.basename(entry.path) === "slice.md").map((entry) => ({ ...entry, slice: planSliceOf(plan, entry.path) })).filter((entry) => entry.slice !== null);
}
async function readPlanSlices(wide, plan) {
  const read = [];
  for (const entry of await planSliceFiles(wide, plan)) {
    const held = await readStored(entry.target, null, null, CONTENT_MAX);
    if (held !== null) read.push({ entry, held });
  }
  return read;
}
const sliceVersions = (read) => read.map(({ entry, held }) => ({ scope: entry.scope.label, path: entry.path, version: held.version }));
const planRepositories = (plan) => plan.slices.map((slice) => ({ folder: slice.folder, repositories: [...slice.repositories].sort() })).sort((left, right) => left.folder < right.folder ? -1 : left.folder > right.folder ? 1 : 0);
async function planLinkedAdrs(seen, wide, kinds, read, { strict, resolve }) {
  const adrFolder = kinds.kinds.find((entry) => entry.kind === "adrs")?.path ?? null;
  if (adrFolder === null) return { linked: [], ambiguous: [] };
  const adrs = /* @__PURE__ */ new Map();
  for (const entry of await holdings(wide, adrFolder, null)) {
    if (entry.kind !== "adrs") continue;
    if (!adrs.has(entry.path)) adrs.set(entry.path, []);
    adrs.get(entry.path).push(entry);
  }
  const linked = /* @__PURE__ */ new Map();
  const ambiguous2 = /* @__PURE__ */ new Map();
  for (const { entry, held } of read) {
    if (held.bytes === null) {
      if (!strict) continue;
      throw fail("artifact_too_large", `${entry.path} in scope ${entry.scope.label} is ${held.size} bytes, above the ${CONTENT_MAX} bytes that an artifact may hold, so Prism cannot read the ADRs it links and the initiative does not ship; shorten it with update_artifact.`, { path: entry.path, scope: entry.scope });
    }
    const text2 = artifactText(held.bytes);
    if (text2 === null) continue;
    const files = linkedPaths(text2, entry.path);
    if (files === null) {
      if (!strict) continue;
      throw fail("artifact_too_large", `${entry.path} in scope ${entry.scope.label} nests its Markdown deeper, or repeats unclosed link syntax more often, than Prism reads, so Prism cannot read the ADRs it links and the initiative does not ship; simplify it with update_artifact.`, { path: entry.path, scope: entry.scope });
    }
    const allowed = (scope) => scope.kind === "workspace" || entry.slice.repositories.includes(scope.repository);
    for (const file of files) {
      const candidates = (adrs.get(file) ?? []).filter((candidate) => allowed(candidate.scope));
      const holder = candidates.find((candidate) => candidate.scope.label === entry.scope.label) ?? (candidates.length === 1 ? candidates[0] : null);
      if (holder === null) {
        if (candidates.length > 1) {
          const scopes = candidates.map((candidate) => candidate.scope.label).sort();
          ambiguous2.set(`${file}\0${scopes.join("\0")}`, { path: file, scopes });
        }
        continue;
      }
      const key = `${holder.scope.label}\0${file}`;
      if (!linked.has(key)) linked.set(key, { path: file, scope: holder.scope, target: holder.target });
    }
  }
  const named = [];
  for (const adr of linked.values()) {
    const address = artifactAddress(kinds, adr.path);
    named.push({ ...adr, address, record: await statusRecordOf(seen, adr.scope, address, resolve) });
  }
  const order = (left, right) => left < right ? -1 : left > right ? 1 : 0;
  return { linked: sortEntries(named), ambiguous: [...ambiguous2.values()].sort((left, right) => order(left.path, right.path) || order(left.scopes.join("\0"), right.scopes.join("\0"))) };
}
async function proposedVersions(linked) {
  const versions = [];
  for (const adr of linked) {
    if (adr.record.status !== "Proposed") continue;
    const held = await readStored(adr.target, null, null, CONTENT_MAX);
    if (held !== null) versions.push({ scope: adr.scope.label, path: adr.path, version: held.version });
  }
  return versions;
}
async function unlinkedAdrs(projectRoot, plan, requirements) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const folderOf = (kind) => kinds.kinds.find((entry) => entry.kind === kind)?.path ?? null;
    const adrFolder = folderOf("adrs");
    const cited = new Set(requirements.filter((item) => typeof item === "string").map((item) => item.replace(/#.*$/, "")));
    if (plan === null || adrFolder === null || !cited.size) return [];
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["unlinkedAdrs", plan, requirements], () => unlinkedAdrsIn(seen, plan, kinds, cited, adrFolder, folderOf));
  });
}
async function unlinkedAdrsIn(seen, plan, kinds, cited, adrFolder, folderOf) {
  {
    const wide = await planSeen(seen, plan);
    const resolve = manyReads(seen);
    const { linked } = await planLinkedAdrs(seen, wide, kinds, await readPlanSlices(wide, plan), { strict: false, resolve });
    const own = new Set(linked.map((adr) => `${adr.scope.label}\0${adr.path}`));
    const elsewhere = /* @__PURE__ */ new Set();
    const plansFolder = folderOf("plans");
    if (plansFolder !== null) {
      for (const entry of await holdings(wide, plansFolder, null)) {
        if (entry.kind !== "plans" || path.posix.basename(entry.path) !== "slice.md" || below(plan.folder, entry.path)) continue;
        const held = await readStored(entry.target, null, null, CONTENT_MAX);
        const text2 = held?.bytes ? artifactText(held.bytes) : null;
        for (const file of (text2 === null ? null : linkedPaths(text2, entry.path)) ?? []) elsewhere.add(file);
      }
    }
    const allowed = (scope) => scope.kind === "workspace" || plan.repositories.includes(scope.repository);
    const found = [];
    for (const entry of await holdings(wide, adrFolder, null)) {
      if (entry.kind !== "adrs" || !allowed(entry.scope) || own.has(`${entry.scope.label}\0${entry.path}`) || elsewhere.has(entry.path)) continue;
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(kinds, entry.path), resolve);
      if (record.status !== "Proposed") continue;
      const held = await readStored(entry.target, null, null, CONTENT_MAX);
      const text2 = held?.bytes ? artifactText(held.bytes) : null;
      const names = [...new Set((text2 === null ? null : linkedPaths(text2, entry.path)) ?? [])].filter((file) => cited.has(file)).sort();
      if (names.length) found.push({ path: entry.path, scope: entry.scope.label, requirements: names });
    }
    return found.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.scope < right.scope ? -1 : left.scope > right.scope ? 1 : 0);
  }
}
async function retireArtifacts(projectRoot, items, { item, gate, at }) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    if (!items.length) return [];
    return withArtifactStoreLock(seen, async () => {
      const checked = items.map((entry) => ({ operation: { op: "retire", path: entry.path, atScope: entry.scope, status: entry.status, item, gate, at }, file: entry.path, address: artifactAddress(kinds, entry.path), given: null }));
      return (await applyOperations(seen, checked)).artifacts;
    });
  });
}
async function restoreRetiredArtifacts(projectRoot, retired) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    if (!retired.length) return [];
    return withArtifactStoreLock(seen, async () => {
      const checked = retired.map((entry) => ({ operation: { op: "unretire", path: entry.path, atScope: entry.scope, version: entry.version, previous: entry.previous }, file: entry.path, address: artifactAddress(kinds, entry.path), given: null }));
      return (await applyOperations(seen, checked)).artifacts;
    });
  });
}
async function storeLinkingArtifacts(projectRoot) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["storeLinkingArtifacts"], () => linkingArtifactsIn(seen));
  });
}
async function linkingArtifactsIn(seen) {
  {
    const found = [];
    for (const entry of await holdings(seen, "", null)) {
      if (!["requirements", "adrs", "plans"].includes(entry.kind) || entry.kind === "plans" && path.posix.basename(entry.path) !== "slice.md") continue;
      const held = await readStored(entry.target, null, null, CONTENT_MAX).catch(() => null);
      const text2 = held?.bytes ? artifactText(held.bytes) : null;
      if (text2 === null) continue;
      found.push({ path: entry.path, scope: entry.scope, kind: entry.kind, links: linkedPaths(text2, entry.path) ?? [] });
    }
    return found;
  }
}
async function derivedOf(seen, args, compute) {
  const key = JSON.stringify([...args, seen.root, seen.repository, seen.kinds, seen.all.map((scope) => scope.label)]);
  return structuredClone(await storeReads(seen.store.base).derived(key, compute));
}
async function linkedAdrProblems(projectRoot, plan) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["linkedAdrProblems", plan], async () => {
      const wide = await planSeen(seen, plan);
      const { ambiguous: ambiguous2 } = await planLinkedAdrs(seen, wide, kinds, await readPlanSlices(wide, plan), { strict: true, resolve: manyReads(seen) });
      return { ambiguous: ambiguous2 };
    });
  });
}
async function initiativeArtifactStanding(projectRoot, plan) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const wide = await planSeen(seen, plan);
    const read = await readPlanSlices(wide, plan);
    const { linked } = await planLinkedAdrs(seen, wide, kinds, read, { strict: false, resolve: manyReads(seen) });
    return { slices: sliceVersions(read), repositories: planRepositories(plan), adrs: await proposedVersions(linked) };
  });
}
function versionChanges(before, now) {
  const key = (entry) => `${entry.scope}\0${entry.path}`;
  const was = new Map(before.map((entry) => [key(entry), entry]));
  const is = new Map(now.map((entry) => [key(entry), entry]));
  const changes = [];
  for (const [at, entry] of is) {
    if (!was.has(at)) changes.push({ path: entry.path, scope: entry.scope, change: "added" });
    else if (was.get(at).version !== entry.version) changes.push({ path: entry.path, scope: entry.scope, change: "changed" });
  }
  for (const [at, entry] of was) if (!is.has(at)) changes.push({ path: entry.path, scope: entry.scope, change: "removed" });
  return changes.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.scope < right.scope ? -1 : left.scope > right.scope ? 1 : 0);
}
function repositoryChanges(before, now) {
  const was = new Map(before.map((entry) => [entry.folder, entry.repositories]));
  const is = new Map(now.map((entry) => [entry.folder, entry.repositories]));
  const changes = [];
  for (const folder of /* @__PURE__ */ new Set([...was.keys(), ...is.keys()])) {
    const then = was.get(folder) ?? [];
    const current = is.get(folder) ?? [];
    if (!was.has(folder) || !is.has(folder) || then.join("\0") !== current.join("\0")) changes.push({ folder, repositories: current, before: then });
  }
  return changes.sort((left, right) => left.folder < right.folder ? -1 : left.folder > right.folder ? 1 : 0);
}
async function acceptLinkedAdrs(projectRoot, ships) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const resolve = manyReads(seen);
      const chosen = /* @__PURE__ */ new Map();
      const pending = [];
      const ambiguous2 = /* @__PURE__ */ new Map();
      for (const { plan, standing, ship } of ships) {
        const wide = await planSeen(seen, plan);
        const read = await readPlanSlices(wide, plan);
        const changed = [...versionChanges(standing.slices, sliceVersions(read)), ...repositoryChanges(standing.repositories, planRepositories(plan))];
        if (changed.length) return { refused: "ship_unconfirmed", gate: ship.gate, changed };
        const { linked, ambiguous: unclear } = await planLinkedAdrs(seen, wide, kinds, read, { strict: true, resolve });
        const sameShip = (record) => record.acceptance?.initiative === ship.initiative && record.acceptance?.gate === ship.gate;
        const done = new Set(linked.filter((adr) => adr.record.status !== "Proposed" && sameShip(adr.record)).map((adr) => `${adr.scope.label}\0${adr.path}`));
        const adrChanges = versionChanges(standing.adrs.filter((adr) => !done.has(`${adr.scope}\0${adr.path}`)), await proposedVersions(linked)).map((item) => ({ kind: "adrs", ...item }));
        if (adrChanges.length) return { refused: "ship_unconfirmed", gate: ship.gate, changed: adrChanges };
        for (const item of unclear) ambiguous2.set(`${item.path}\0${item.scopes.join("\0")}`, item);
        for (const adr of linked) {
          const key = `${adr.scope.label}\0${adr.path}`;
          if (chosen.has(key) || pending.some((item) => item.key === key)) continue;
          if (adr.record.status === "Proposed") {
            if (adr.record.pending.length) pending.push({ key, path: adr.path, scope: adr.scope, gates: adr.record.pending.map((gate) => gate.id) });
            else chosen.set(key, { path: adr.path, scope: adr.scope, address: adr.address, ship, verifiedBy: ship.verifiedBy, accept: true });
          } else if (sameShip(adr.record)) {
            chosen.set(key, { path: adr.path, scope: adr.scope, verifiedBy: Array.isArray(adr.record.acceptance.verifiedBy) ? adr.record.acceptance.verifiedBy : ship.verifiedBy, accept: false });
          }
        }
      }
      if (ambiguous2.size) return { refused: "adr_ambiguous", adrs: [...ambiguous2.values()].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0) };
      if (pending.length) return { refused: "adr_pending", adrs: sortEntries(pending.map(({ key, ...rest }) => rest)) };
      const accepted = sortEntries([...chosen.values()]);
      const items = accepted.filter((adr) => adr.accept).map((adr) => ({ operation: { op: "accept_at_ship", path: adr.path, atScope: adr.scope, ship: adr.ship }, file: adr.path, address: adr.address, given: null }));
      if (items.length) await applyOperations(seen, items);
      return { accepted: accepted.map((adr) => ({ path: adr.path, scope: adr.scope, verifiedBy: adr.verifiedBy })) };
    });
  });
}
async function acceptArtifactVersions(projectRoot, folders, { exclude = [], event }) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const items = [];
      for (const folder of folders) {
        for (const entry of await holdings(seen, folder, null)) {
          if (exclude.some((other) => below(other, entry.path)) || generatedView(await readStored(entry.target).catch(() => null))) continue;
          try {
            items.push(checkOperation(config, kinds, { op: "accept_version", path: entry.path, ...scopeFieldsOf(entry.scope), event }));
          } catch (error) {
            if (error?.code !== "component_unknown") throw error;
          }
        }
      }
      return items.length ? (await applyOperations(seen, items)).artifacts : [];
    });
  });
}
async function storeArtifactFile(projectRoot, file, input = {}) {
  return refusing(async () => {
    const { config, address } = await ownArtifact(projectRoot, file);
    const given = scopeInput(config, input);
    const seen = await seenScopes(projectRoot);
    const held = await holders(seen, address, scopesFor(seen, address.kind, given));
    return held.length === 1 ? held[0].target : null;
  });
}
async function storeArtifactCopy(projectRoot, file, input = {}) {
  return refusing(async () => {
    const { config, file: normalized, address } = await ownArtifact(projectRoot, file);
    const given = scopeInput(config, input);
    checkKindScope(address.kind, given);
    const seen = await seenScopes(projectRoot);
    const scopes = scopesFor(seen, address.kind, given);
    const held = await holders(seen, address, scopes);
    if (held.length > 1) throw ambiguous(normalized, held);
    if (!held.length) return { path: normalized, kind: address.kind, scope: given ? scopeOf(seen, given) : await ownScope(seen, address, scopes), held: null };
    const [{ scope, record }] = held;
    const status = hasStatus(address.kind) ? (await statusRecordOf(seen, scope, address)).status : null;
    return { path: normalized, kind: address.kind, scope, held: { bytes: contentOf(normalized, record), version: record.version, status } };
  });
}
async function applyStoreRun(projectRoot, { writes, removes = [], appliedMigration, acceptedFrom }) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const operations = [
      ...writes.map((target) => ({ op: "write", path: target.path, content: target.content, expectedVersion: target.expectedVersion, ...scopeFieldsOf(target.scope), ...target.expectedVersion === null && target.status ? { writtenStatus: target.status } : {}, acceptedFrom, ...target.keepNotes?.length ? { keepNotes: target.keepNotes } : {} })),
      ...removes.map((source) => ({ op: "remove", path: source.path, expectedVersion: source.expectedVersion, ...scopeFieldsOf(source.scope) }))
    ];
    const checked = operations.map((operation) => {
      const { writtenStatus, acceptedFrom: from, keepNotes, ...plain } = operation;
      return { ...checkOperation(config, kinds, plain), operation };
    });
    return withArtifactStoreLock(seen, () => applyOperations(seen, checked, { noteWrites: true, formatCheck: { unknownAside: false, appliedMigration } }));
  });
}
function keptNotes(files, versions) {
  const kept = /* @__PURE__ */ new Set();
  if (!versions.length) return kept;
  const first = /* @__PURE__ */ new Map();
  for (const entry of files) {
    const [note, name] = entry.relative.split("/");
    if (!first.has(note) || name < first.get(note).name) first.set(note, { name, bytes: entry.bytes });
  }
  for (const [note, { name, bytes }] of first) {
    const change = storedChange(name, bytes);
    if (change?.kind === "note" && versions.includes(change.version)) kept.add(note);
  }
  return kept;
}
async function storeSyncBase(projectRoot) {
  if (((await readWorkflowConfig(projectRoot)).workspace?.store ?? null) === null) return null;
  const seen = await seenScopes(projectRoot);
  return { base: seen.store.base, sync: Boolean(seen.store.sync) };
}
export {
  ANSWERED_APPROVAL_KEPT_MS,
  ARTIFACT_CONTENT_MAX,
  ARTIFACT_TOOLS,
  ArtifactError,
  GATE_TARGET,
  GET_ARTIFACT_SCHEMA,
  UPDATE_ARTIFACT_SCHEMA,
  UPDATE_NOTES_SCHEMA,
  acceptArtifactVersions,
  acceptLinkedAdrs,
  ambiguousApprovalMessage,
  answerArtifactApproval,
  answerNotes,
  answerStoreQuestion,
  answeredApprovalGates,
  appliedArtifactAction,
  appliedArtifactActions,
  applyPersonNote,
  applyStoreRun,
  approvalGatesWithIds,
  artifactApprovalGates,
  artifactApprovalResolutions,
  artifactAtLocation,
  artifactLinks,
  artifactQuestionGates,
  artifactStoreLocation,
  artifactText,
  artifactVersion,
  collidingPath,
  commentOnArtifact,
  createMovedArtifacts,
  getArtifact,
  heldGate,
  initiativeArtifactStanding,
  linkedAdrProblems,
  noteGateTarget,
  pathIndex,
  pendingApprovalGates,
  pendingGateAsked,
  questionGates,
  readStoreArtifact,
  readStoreArtifactAt,
  recordMovedStatus,
  restoreRetiredArtifacts,
  retireArtifacts,
  reviewStoreArtifact,
  reviewStoreArtifactAt,
  seenArtifactTexts,
  seenArtifacts,
  storeArtifactComments,
  storeArtifactCopy,
  storeArtifactFile,
  storeArtifactLocation,
  storeArtifactPaths,
  storeArtifactPersonNotes,
  storeArtifactStatuses,
  storeArtifactTarget,
  storeLinkingArtifacts,
  storeNoteTarget,
  storeNotesMentioning,
  storeQuestionTarget,
  storeSyncBase,
  storedArtifactIn,
  unlinkedAdrs,
  updateArtifact,
  updateNotes,
  versionChanges,
  withdrawArtifactApproval,
  workspaceArtifacts,
  writeMovedView,
  writeStoreArtifact
};
