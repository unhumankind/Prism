import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { addComment, aheadOfClock, appliedComment, appliedComments, commentFolderOf, listComments, movedComment, storedAuthor, storedTime } from "./artifact-comments.mjs";
import { artifactIndex, markArtifactIndexStale } from "./artifact-index.mjs";
import { answerNotesOn, answerQuestionGate, applyNoteOperations, historyText, lastAnsweredQuestion, listNotes, noteChangeId, questionGatesOf, noteOf, notesMentioning, personNoteChanges, personNotesSince, MENTION_ID_MAX, MENTION_TOKENS_MAX, MENTIONS_MAX, movedNoteFile, movedNotePath, noteFilesOf, storedChange, type DeliveryRoute } from "./artifact-notes.mjs";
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

// Agents read and write a workspace's descriptive artifacts in its record store through these tools, addressed by the project-relative path the checkout's configured paths give them.
const PAGE_LINES = 2000;
const PAGE_BYTES = 64 * 1024;
const LIST_MAX = 2000;
const CONTENT_MAX = 1024 * 1024;
// A file someone placed in the store by hand can exceed what a write accepts, so reads take a larger file, up to this bound.
// A larger file is still listed, checked by version, and removed: its version is hashed in chunks, so it never blocks the other artifacts.
const READ_MAX = 16 * 1024 * 1024;
const HASH_CHUNK = 1024 * 1024;
const SCOPE_KINDS = new Set(["workspace", "repository", "component"]);

export class ArtifactError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ArtifactError";
    this.code = code;
    Object.assign(this, details);
  }
}

const fail = (code: string, message: string, details?: Record<string, unknown>) => new ArtifactError(code, message, details);
export const artifactVersion = (bytes: any) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

const text = { type: "string", minLength: 1, maxLength: 4096 };
const anyText = { type: "string" };
const version = { oneOf: [{ type: "string", minLength: 1, maxLength: 200 }, { type: "null" }] };
// The rationale, consequences, and mechanism that design writes into a Draft ADR it decides.
const decisionText = { type: "string", minLength: 1, maxLength: 20000 };
const scopeFields = { scope: { type: "string", maxLength: 64 }, component: { type: "string", maxLength: 200 } };
// The initiative and slice that an approval gate serves are named by their ids, which roadmap entries, initiative records, and slices take from the same form.
const workItemId = { type: "string", minLength: 1, maxLength: 200 };
const object = (properties: any, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, properties, required });

export const GET_ARTIFACT_SCHEMA = object({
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

export const UPDATE_ARTIFACT_SCHEMA = object({
  projectRoot: text,
  operations: { type: "array", minItems: 1, maxItems: 50, items: { oneOf: [
    object({ op: { const: "write" }, path: text, content: anyText, expectedVersion: version, ...scopeFields }, ["op", "path", "content", "expectedVersion"]),
    object({ op: { const: "edit" }, path: text, expectedVersion: version, edits: { type: "array", minItems: 1, maxItems: 200, items: object({ oldText: anyText, newText: anyText }) }, ...scopeFields }, ["op", "path", "expectedVersion", "edits"]),
    object({ op: { const: "remove" }, path: text, expectedVersion: version, ...scopeFields }, ["op", "path", "expectedVersion"]),
    object({ op: { const: "move_scope" }, path: text, expectedVersion: version, ...scopeFields }, ["op", "path", "expectedVersion", "scope"]),
    object({ op: { const: "decide" }, path: text, expectedVersion: { type: "string", minLength: 1, maxLength: 200 }, option: { type: "string", minLength: 1, maxLength: 500 }, rationale: decisionText, consequences: decisionText, mechanism: decisionText, ...scopeFields }, ["op", "path", "expectedVersion", "option", "rationale", "consequences", "mechanism"]),
    object({ op: { const: "ask_approval" }, path: text, status: { type: "string", minLength: 1, maxLength: 200 }, shipped: { type: "string", minLength: 1, maxLength: 200 }, question: text, context: { type: "string", maxLength: 8000 }, initiative: workItemId, slice: workItemId, addressedTo: { type: "string", minLength: 1, maxLength: 200 }, ...scopeFields }, ["op", "path", "context"])
  ] } }
}, ["projectRoot", "operations"]);

// A note's mentions name roadmap entries or sessions, at most as many as their tokens fit in a text's characters; an operation's fields are checked again by the notes module, which names the refusal of each.
const mentions = { type: "array", maxItems: MENTIONS_MAX, items: object({ kind: { enum: ["item", "session"] }, id: { type: "string", minLength: 1, maxLength: MENTION_ID_MAX } }) };
const noteText = { type: "string", maxLength: 8000 };
const noteId = { type: "string", minLength: 1, maxLength: 200 };
export const UPDATE_NOTES_SCHEMA = object({
  projectRoot: text,
  path: text,
  ...scopeFields,
  initiative: workItemId,
  operations: { type: "array", minItems: 1, maxItems: 20, items: { oneOf: [
    object({ op: { const: "write" }, version: { type: "string", minLength: 1, maxLength: 200 }, line: { type: "integer", minimum: 1, maximum: 9007199254740991 }, text: noteText, words: noteText, occurrence: { type: "integer", minimum: 1, maximum: 9007199254740991 }, mentions }, ["op", "version", "line", "text"]),
    object({
      op: { const: "ask" }, version: { type: "string", minLength: 1, maxLength: 200 }, line: { type: "integer", minimum: 1, maximum: 9007199254740991 }, words: noteText, occurrence: { type: "integer", minimum: 1, maximum: 9007199254740991 },
      question: noteText, context: { type: "string", maxLength: 8000 },
      options: { type: "array", minItems: 1, maxItems: 8, items: object({ id: { type: "string", minLength: 1, maxLength: 40 }, label: { type: "string", minLength: 1, maxLength: 200 }, consequence: { type: "string", minLength: 1, maxLength: 300 } }) },
      recommended: object({ option: { type: "string", minLength: 1, maxLength: 40 }, reason: { type: "string", minLength: 1, maxLength: 500 } }, ["reason"]),
      addressedTo: { type: "string", minLength: 1, maxLength: 200 }
    }, ["op", "version", "line", "question", "context", "recommended"]),
    object({ op: { const: "reply" }, note: noteId, text: noteText, mentions }, ["op", "note", "text"]),
    object({ op: { const: "edit" }, note: noteId, reply: noteId, text: noteText, mentions }, ["op", "note", "text"]),
    object({ op: { const: "set_state" }, note: noteId, state: { enum: ["open", "addressed"] } }, ["op", "note", "state"])
  ] } }
}, ["projectRoot", "path", "operations"]);
// The call's own fields are checked here, and each operation by the notes module, so that a malformed operation is refused with invalid_input.
const UPDATE_NOTES_CALL = object({ ...UPDATE_NOTES_SCHEMA.properties, operations: { type: "array", items: {} } }, ["projectRoot", "path", "operations"]);

const SCOPE_TEXT = "scope is \"workspace\", \"repository\" for this checkout's repository, or \"component\" with component naming a component that ## Components in .prism/workflow.md declares";

export const ARTIFACT_TOOLS = Object.freeze([
  {
    name: "get_artifact",
    description: `In a project whose .prism/workflow.md names a record store, read a descriptive artifact the store holds: a requirement, an ADR, a plan file such as slice.md, the glossary, or the roadmap view. Address it by the project-relative path that the configured Requirements, ADRs, Plans, Glossary, and Roadmap paths give it; feature files, the user guide, tests, and code stay in the checkout and are refused with not_an_artifact. Every name below a configured folder, and the configured Glossary and Roadmap file names, must begin with an ASCII letter or digit, hold only ASCII letters, digits, ".", "_", and "-", not end in "." or ".lock", and be no Windows device name such as con, aux, nul, com1, or lpt1 before its first "."; any other is refused with artifact_name_invalid, data.invalidName holding the first such name, and listings leave such files out. A file read returns path, scope, kind, version (sha256 of its bytes, which update_artifact takes as expectedVersion), bytes, totalLines, offset, content, and nextOffset: content is whole lines from offset (1-based) up to limit lines (default 2000) and 64 KiB, at least one line, so read again from nextOffset until it is null. A requirement or ADR also returns status, its recorded status, which only a person's answer at a gate changes, and statusMismatch with written, recorded, and a message when its Status: line says otherwise; every file returns acceptedVersion and changedSinceAccepted against the bytes a person last accepted, acceptedFrom { migration, at } when a format migration run recorded that version as it migrated a decided artifact, approval once one is recorded, latestAnswer with the gate, status, choice (approve or request-changes), note, answeredAt, by, entry (the id of the review app's history entry that applied it), and notes when people wrote any (what people wrote on the file while the gate waited, oldest first as { note, reply, text, author, at, held, given }, held true for a reply that waited for this answer and given true when that reply already reached the session with the answer, so it is not to be acted on again) of the person's latest answer at an approval gate, so requested changes reach an agent that no longer waits, with resolution, how that gate ended in the form get_coordination_state gives its gates' resolutions, recorded beside the gate in the store or, for an answer given before Prism recorded resolutions, read from the status record with recorded false, and accepted true reads those accepted bytes. Every file read also returns comments, the people's comments on the file from the review browser, oldest first and including those a store sync brought from other machines, each with id, version (the version it was made on), line, text, author (name and host), at, and entry (the id of the review app's history entry that applied it), at most 20 in one read, with totalComments, the number of all of them, and nextCommentOffset, the 1-based position of the first one left out, or null; read the rest with commentOffset (1-based, default 1) set to nextCommentOffset until it is null. The comments move with the file to another scope and are removed with it. Every file read also returns blocks, in index order each whole block of the version it returns that overlaps its returned lines, also one that starts before or ends after them, numbered as in the whole version, with text and shown null for a block whose text holds more than 64 KiB, and notes, the notes people and agents wrote at those blocks or at words within one, at most 20 from noteOffset (1-based, default 1), with totalNotes and nextNoteOffset, as update_notes describes them; read and reply to a document's notes before you change it. Every read also returns location, the artifact's place below artifacts/ in the store. A read of a Markdown file also returns links, each relative link on the returned lines with its line and href, resolved as the review browser resolves it: { location, scope, path } of the store artifact it names, scope being its scope label, so read it by that location rather than by a path worked out from where the artifact sits; { file, repository } of a file outside the store, with exists, whether this checkout holds it, when this checkout is of that repository; or location null with reason not_found, or ambiguous with candidates, the locations of every artifact it could name. A read of a plan file that its folder's slice.md declares in its ## Views section also returns view: { kind, question, clauses, contract, note }, where clauses are the contract clause numbers the view cites, contract is the path of the nearest slice.md with a Contract in its folder or a folder above it inside the Plans folder, and note says that where the view and the contract differ, the contract decides; any other file has no view. Without path, or with a folder, it lists the artifacts of every scope the store holds below it: the workspace scope, each repository's scope, and each component scope, also those of other repositories, each with path, location, scope, kind, version, bytes, and status for a requirement or ADR, sorted by path and then scope label, at most 2000 with truncated true when more exist, and indexedAt, the time of the index the listing answers from, which Prism refreshes at the first read after an artifact write or a store sync that changed files, made by any Prism process on this machine; a file added, changed, or removed by hand in the store's folder shows after the next store sync that changes it or a restart. An entry's path is where this checkout's configured folder of its kind puts it, or null when this checkout configures no path for its kind, and entries without a path list last; read one of those by location. label names one scope by the label listings report, such as workspace, a repository's name, or <repository>/<component>, and with path reads that scope's artifact; an unknown label is refused with scope_unknown and data.scopes listing the labels the store holds, and label with scope or component is refused with scope_invalid. location, a listing entry's location, reads the artifact there in place of path, and with path, label, scope, or component is refused with scope_invalid. A path that more than one scope holds is refused with artifact_ambiguous, data.scopes listing every holding scope's label, until label picks one; scope and component still name only this checkout's own scopes: ${SCOPE_TEXT}. Refusals: artifact_not_found, artifact_not_text, scope_invalid, component_unknown, store_not_configured when the project has no store, and the store's own refusal, such as store_unavailable or a repository name refusal, when it cannot be used. Reads never change a checkout file. In the session of a format migration run, whose Prism server serves only that run, get_artifact reads only an artifact of the run's set or a file of the set's type under that type's configured path, by its extension and name rules, reads such a checkout file, also without a store, as { path, scope: null, content, version }, and refuses every other path, every dot-file, and everything in a dot-folder, such as .env, .prism, or .git/config, with migration_scope.`,
    inputSchema: GET_ARTIFACT_SCHEMA,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_artifact",
    description: `In a project whose .prism/workflow.md names a record store, change descriptive artifacts in the store, addressed by project-relative path as get_artifact reads them, never by editing files in the checkout. operations holds at most 50 of write (path, content, expectedVersion), edit (path, expectedVersion, edits of oldText and newText, each replacing text that occurs exactly once in the text earlier edits left, else edit_not_applied with data.edit its index), remove (path, expectedVersion), move_scope (path, expectedVersion, and the scope to move it to), and ask_approval (path, optional status, default Approved, optional question, context, the situation for a person who has not followed the work, and optional initiative and slice, the ids of the work item the approval serves, which its Attention card links once the roadmap lists the initiative or its record holds the slice, so requirements that start an initiative name the id its roadmap entry will take; a slice needs an initiative or shipped, an initiative that differs from shipped is refused with validation_failed, and an acceptance after a ship serves the shipped initiative), which records a pending approval gate on a requirement or ADR at its current version and returns its id as gate, for the person to answer on Attention in the review browser and for wait_for_user_gate with artifact; with shipped, the id of an initiative the roadmap records as shipped, it asks to accept a Proposed ADR that the initiative's ship left Proposed, status Accepted by default and no other, and the person's approval records the acceptance with that initiative and the slice, repository, and verified commit of each slice its ship recorded, under acceptance with afterShip true, while the shipped decision stays as it is; it is refused with validation_failed when the initiative has not shipped, when the file is no Proposed ADR, or when no slice.md of the initiative links the ADR and the ADR links none of the initiative's requirement files; it is refused with not_a_status_artifact for any other file, status_by_ship for Accepted on an ADR without shipped, which a ship accepts, and nothing_to_approve when the status is already recorded and the bytes are the accepted ones; an ADR whose recorded status is Draft is asked only for Declined, and any other status is refused with draft_transition. ask_approval of a requirement file that an emerging work item cites is refused with shaping_unasked and data.items, the ids of those items, while one of them has no answered question round, so ask a round with update_work_item and ask again once the person answered it; the entry of an ask_approval of a requirement file or ADR carries citedBy, each work item that cites the file as { id, title } in roadmap order, and the gate's context ends with a paragraph naming them, or saying that no work item cites the file. The entry of a write, edit, or ask_approval of a requirement file carries warnings, [{ rule: requirements.implementation-text, section, line, text, message }] for each section whose Requirement: statement holds a code span or a file path and so may describe implementation, or [] when there is none; a warning refuses nothing and is no format finding, and an approval gate's context then ends with a paragraph naming each warned section as §<n>. A new ADR written with Status: Draft is recorded Draft. decide (path, expectedVersion, option, rationale, consequences, mechanism) is how design decides a Draft ADR: it rewrites it as Proposed, with ## Decision holding the body of the option whose ### heading is option without its Costs:, Rules out:, and Preferred by: lines, ## Rationale holding rationale, ## Alternatives every other option under its ### heading with its body, ## Consequences the chosen option's Costs: and Rules out: lines and then consequences, and ## Mechanism holding mechanism, in place of ## Options, keeps the other sections, ends the Decision Log with a dated line naming the choice, and records status Proposed; several decide operations in one update decide several Draft ADRs at once. decide is refused with not_draft for an ADR whose recorded status is not Draft, option_unknown and data.options for an option no ### heading names, and artifact_nonconforming with data.findings for a Draft ADR that breaks its format. Leave Status: and Approved: lines to gates: a write whose Status: line differs from the recorded status is kept and its entry carries statusMismatch. expectedVersion is the version last read, or null to create; any other mismatch is refused with version_conflict and data.version holding the current version or null. write, edit, and remove take an optional scope to pick one when two scopes hold the path; ${SCOPE_TEXT}. A new artifact takes the given scope, else the scope that holds its nearest folder, else the workspace scope, and creating a path that another seen scope holds is refused with artifact_exists. A write that creates an artifact, and a move_scope, whose path differs only in letter case from an artifact path a seen scope holds, or from another write of the update, is refused with artifact_name_conflict and data.path holding that path, so change only the letter case by a remove and then a write in a later update. Such a write or move_scope whose location in the store, the path below artifacts/ in the scope it would take, holds more than ${ARTIFACT_LOCATION_BYTES_MAX} bytes, or a name of more than ${STORE_NAME_BYTES_MAX}, is refused with artifact_path_too_long and data.location, so choose a shorter path or a scope with a shorter folder. Such a write or move_scope in a component scope whose component name is a Windows device name, such as aux, nul, or com1, is refused with component_name_invalid and data.component, so rename the component under ## Components in .prism/workflow.md or choose another scope. move_scope of a path that several scopes hold moves the one copy whose version is expectedVersion. Content is UTF-8 text of at most 1 MiB, else artifact_too_large. Prism checks every operation before it changes any file, so a refused update changes nothing. A write or edit of a requirement file, ADR, or glossary is checked against its current format as check_artifacts checks it, with the recorded statuses and glossary sources as the whole update leaves them, and content that breaks the format is refused with artifact_nonconforming and data.artifacts [{ path, scope, type, findings }], whose message names each artifact in its scope and its rule ids; a required value written as unknown passes only while the recorded status is Draft for a requirement, which a new requirement always is, or Proposed for an ADR, so an approval answer that would make a file with an unknown value Approved is refused the same way and its gate stays pending. remove, move_scope, plan files, and the roadmap view are not checked, and a break the check does not see is reported with report_format_finding. The result lists, for each operation, the artifact's path, scope, and new version, or removed true. A written or edited Markdown artifact's entry also carries unresolvedLinks when any of its relative links names no artifact and no file, or names an artifact that several scopes hold, each as get_artifact lists it under links; the write still stands, so fix each such link in a further update. An artifact's comments from the review browser belong to it: move_scope moves them with it, remove removes them, and a write that creates an artifact removes the comments that a removed or moved artifact left at its path, and such an entry carries removedComments, the number of comments removed, when there were any, so read a file's comments with get_artifact before you remove it. A name that breaks the artifact name form that get_artifact describes is refused with artifact_name_invalid and data.invalidName, so choose another name. An agent changes only the artifacts of its own checkout's scopes, the workspace, its repository, and its components: a new artifact never takes another repository's scope, and a write with a version, edit, remove, move_scope, or ask_approval of a path that only other repositories' scopes hold is refused with scope_not_writable, data.scope naming the first such scope's label, so change it from a checkout of that repository. Paths outside the artifact paths are refused with not_an_artifact and stay in the checkout; without a store it refuses with store_not_configured.`,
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

// The store's own refusals and an invalid component declaration reach the agent as artifact refusals with the same code and message.
async function refusing(action: any) {
  try { return await action(); }
  catch (error) {
    if (error?.name === "RecordStoreError" || error instanceof ComponentError) throw fail(error.code, error.message, Object.fromEntries(["proposed", "store", "key", "folder", "component"].filter((key) => error[key] !== undefined).map((key) => [key, error[key]])));
    throw error;
  }
}

// A malformed name inside a configured folder is still the store's to refuse: the agent picks another name rather than writing the file elsewhere.
const nameInvalid = (given: any, name: string) => fail("artifact_name_invalid", `${JSON.stringify(given)} has the name ${JSON.stringify(name)}, which the record store does not accept: ${ARTIFACT_NAME_FORM}. Choose a name of that form for the artifact.`, { invalidName: name });

/** Refuse an artifact address with a name that breaks the artifact name form. */
function checkName(given: any, address: any) {
  const name = malformedArtifactName(address);
  if (name !== null) throw nameInvalid(given, name);
}

// A path that has the form of a store location, or a link followed from where a stored artifact sits in the store, is pointed at location and at the links a read returns, never at the checkout, which holds no such file.
const notAnArtifact = (given: any) => {
  const asLocation = typeof given === "string" && locationArtifact(normalizeArtifactPath(given) ?? "") !== null;
  const where = asLocation
    ? ` It has the form of a place in the record store: read it with location ${JSON.stringify(normalizeArtifactPath(given))} instead of path.`
    : " If it came from a link in a stored artifact, follow that link by the location that the artifact's read lists for it under links, since a link is written relative to the checkout, not to the artifact's place in the store; otherwise read and edit this file in the checkout with your own file tools.";
  return fail("not_an_artifact", `${JSON.stringify(given)} is not a descriptive artifact path: only files under the Requirements, ADRs, and Plans folders and the Glossary and Roadmap files configured in .prism/workflow.md live in the record store, while feature files, the user guide, tests, code, and every other file stay in the checkout.${where}`);
};

// The checkout's configuration decides whether the tools apply at all, so a project without a store is refused before any path or store check.
async function configuration(projectRoot: string) {
  const config = await readWorkflowConfig(projectRoot);
  if ((config.workspace?.store ?? null) === null) throw fail("store_not_configured", "This project's .prism/workflow.md names no record store under ## Workspace, so its descriptive artifacts stay in the checkout: read and edit them there with your own file tools.");
  checkArtifactFolders(config);
  return { config, kinds: artifactKinds(config) };
}

/** A scope input as { kind, component } checked against the configuration, or null when no scope is given. */
function scopeInput(config: any, input: any, required = false) {
  if (input.scope === undefined) {
    if (input.component !== undefined) throw fail("scope_invalid", "component names a component scope, so it needs scope \"component\".");
    if (required) throw fail("scope_invalid", `The operation needs a scope: ${SCOPE_TEXT}.`);
    return null;
  }
  if (!SCOPE_KINDS.has(input.scope)) throw fail("scope_invalid", `${JSON.stringify(input.scope)} is no scope: ${SCOPE_TEXT}.`);
  if (input.scope !== "component") {
    if (input.component !== undefined) throw fail("scope_invalid", `component applies only with scope "component", not with scope ${JSON.stringify(input.scope)}.`);
    return { kind: input.scope };
  }
  const declared = readComponents(config).declared.map((component) => component.name);
  if (typeof input.component !== "string" || !declared.includes(input.component)) {
    throw fail("component_unknown", `${input.component === undefined ? "Scope \"component\" names no component" : `${JSON.stringify(input.component)} is no component`} of this repository: ## Components in .prism/workflow.md declares ${declared.length ? declared.join(", ") : "none"}.`, { components: declared });
  }
  return { kind: "component", component: input.component };
}

const scopeOf = (seen: any, input: any) => input.kind === "workspace" ? WORKSPACE_SCOPE : input.kind === "repository" ? repositoryScope(seen.repository) : componentScope(seen.repository, input.component);

function checkKindScope(kind: any, input: any) {
  if (input && !kindInScope(kind, { kind: input.kind })) throw fail("scope_invalid", "The roadmap view lives only in the workspace scope.");
}

const notRegular = () => fail("invalid_path", "An artifact in the record store must be a regular file, and this location holds a special file such as a pipe or device, which Prism does not open.");

/**
 * Whether every name of a location below the artifacts folder equals the name of an entry of its folder exactly.
 * A case-insensitive file system, the default on macOS and Windows, opens a stored Plan.md for plan.md, so only a location whose names all match counts as found.
 */
// With memo, a Map that one read of many artifacts shares, each folder's names are read once for that read.
async function exactLocation(base: string, target: string, memo: Map<string, Promise<Set<string>>> | null = null) {
  let folder = base;
  for (const name of path.relative(base, target).split(path.sep)) {
    let names: any;
    try {
      if (memo === null) names = await readdir(folder);
      else {
        if (!memo.has(folder)) memo.set(folder, readdir(folder).then((listed) => new Set(listed)));
        names = await memo.get(folder);
      }
    } catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return false; throw error; }
    if (!names.includes?.(name) && !names.has?.(name)) return false;
    folder = path.join(folder, name);
  }
  return true;
}

/**
 * What a store location holds, found without opening it or following a symbolic link: "missing", "folder", "file",
 * or "under_file" when a folder above it is a file; a link or special file is refused with invalid_path.
 * With base, the artifacts folder, a location that some name matches only in letter case is "missing".
 */
async function locationKind(target: string, base: string | null = null, memo: any = null) {
  let info;
  try { info = await lstat(target); }
  catch (error) {
    if (error.code === "ENOENT") return "missing";
    if (error.code === "ENOTDIR") return "under_file";
    throw error;
  }
  if (base !== null && !(await exactLocation(base, target, memo))) return "missing";
  if (info.isSymbolicLink()) throw fail("invalid_path", "An artifact in the record store is a symbolic link, which Prism does not follow.");
  if (info.isDirectory()) return "folder";
  if (!info.isFile()) throw notRegular();
  return "file";
}

// Windows answers ENOENT where POSIX answers ENOTDIR for a location below a file, so there the nearest entry above a missing location, up to base, tells the two apart.
// memo, a Map that one layout check shares, keeps what each folder it looked at holds.
async function fileAbove(base: string, target: string, memo: any) {
  if (process.platform !== "win32") return false;
  for (let folder = path.dirname(target); folder.startsWith(`${base}${path.sep}`); folder = path.dirname(folder)) {
    if (!memo.has(folder)) memo.set(folder, lstat(folder).then((info) => info.isFile() ? "file" : "other", (error) => { if (["ENOENT", "ENOTDIR"].includes(error.code)) return "missing"; throw error; }));
    const kind = await memo.get(folder);
    if (kind !== "missing") return kind === "file";
  }
  return false;
}

/**
 * A stored file as { bytes, size, version }, or null when no file is there; bytes is null for a file above the bound a read takes.
 * The location is checked before it is opened, and opened without blocking, so a pipe never holds a read or the store's lock.
 * With base, the artifacts folder, a location that some name matches only in letter case holds no file; a listing's locations come from folder entries and need no base.
 */
// With max, a file above it is hashed in chunks and never read whole, as one above the bound of every read is.
async function readStored(target: string, base: string | null = null, memo: any = null, max = READ_MAX) {
  if ((await locationKind(target, base, memo)) !== "file") return null;
  // A file of a known store is read through its read layer, which answers a file it already read while the file is the one it read.
  const kept = storeFileOf(target);
  if (kept) {
    try {
      const file = await kept.layer.file(kept.relative, Math.min(max, READ_MAX), { hash: true });
      // A read that hashes a file too large to read always answers a version.
      return file === null ? null : { bytes: file.bytes, size: file.size, version: file.version as string };
    } catch (error) {
      if (!(error instanceof StoreReadError)) throw error;
      throw /is not a regular file/.test(error.message) ? notRegular() : fail(error.code, error.message);
    }
  }
  let handle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)); }
  catch (error) {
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
    for (let read; (read = (await handle.read(chunk, 0, HASH_CHUNK, null)).bytesRead) > 0;) { hash.update(chunk.subarray(0, read)); size += read; }
    return { bytes: null, size, version: `sha256:${hash.digest("hex")}` };
  } finally { await handle.close(); }
}

const stored = (bytes: any) => ({ bytes, size: bytes.length, version: artifactVersion(bytes) });

// The bytes of a stored file that a read, an edit, or a move needs, refused for a file above the bound a read takes.
function contentOf(file: string, record: any) {
  if (record.bytes === null) throw fail("artifact_too_large", `${file} in the record store is ${record.size} bytes, above the ${READ_MAX} bytes that Prism reads, so it cannot be read, edited, or moved; it can be removed with its version from a listing, or replaced by a write.`);
  return record.bytes;
}

async function isFolder(target: string, base: string) {
  try { if (!(await lstat(target)).isDirectory()) return false; }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return false; throw error; }
  return exactLocation(base, target);
}

// A leading byte order mark is part of the stored text, so pages join to the file's text and an edit keeps it.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function decode(bytes: any, file: string) {
  try { return decoder.decode(bytes); }
  catch { throw fail("artifact_not_text", `${file} in the record store is not UTF-8 text, so the artifact tools cannot read or edit it.`); }
}

// Whole lines with their endings; a last line without an ending is a line too.
const linesOf = (content: any) => content.match(/[^\n]*\n|[^\n]+$/g) ?? [];

function page(content: any, offset: number, limit: number) {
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

const scopesFor = (seen: any, kind: any, given: any) => given ? [scopeOf(seen, given)] : seen.scopes.filter((scope: any) => kindInScope(kind, scope));
const sortEntries = (entries: any) => entries.sort((left: any, right: any) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.scope.label < right.scope.label ? -1 : left.scope.label > right.scope.label ? 1 : 0);
const below = (folder: string, file: string) => folder === "" || file === folder || file.startsWith(`${folder}/`);

// Every artifact file under one kind folder of one scope, as rests below the kind folder, skipping links, special files, and every name that breaks the artifact name form, such as the store's lock and temporary files.
async function walk(directory: string, prefix: string, found: any) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return; throw error; }
  for (const entry of entries) {
    if (!wellFormedName(entry.name)) continue;
    const rest = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await walk(path.join(directory, entry.name), rest, found);
    else if (entry.isFile()) found.push(rest);
  }
}

// The artifacts that the given scope, or every seen scope, holds below a folder, as { path, scope, kind, target }, sorted by path and then scope label, without reading them.
async function holdings(seen: any, folder: string, given: any) {
  const found = [];
  for (const scope of seen.scopes.filter((candidate: any) => !given || candidate.label === scopeOf(seen, given).label)) {
    for (const entry of seen.kinds.kinds) {
      if (!kindInScope(entry.kind, scope)) continue;
      if (!entry.folder) {
        if (!below(folder, entry.path) || malformedArtifactName({ path: entry.path, rest: null }) !== null) continue;
        const target = await resolveArtifactFile(seen, artifactLocation(scope, { kind: entry.kind, rest: null }));
        if ((await locationKind(target, seen.base).catch(() => null)) === "file") found.push({ path: entry.path, scope, kind: entry.kind, target });
        continue;
      }
      // Only a kind folder that the listed folder holds, or that holds it, can hold artifacts below it.
      let start;
      if (below(folder, entry.path)) start = "";
      else if (below(entry.path, folder)) start = entry.path === "" ? folder : folder.slice(entry.path.length + 1);
      else continue;
      const rests: any[] = [];
      const folderTarget = await resolveArtifactFile(seen, artifactLocation(scope, { kind: entry.kind, rest: start }));
      // Below the folder the walk takes names from folder entries, so only the folder it starts in needs its names matched exactly.
      if (await exactLocation(seen.base, folderTarget)) await walk(folderTarget, start, rests);
      for (const rest of rests) {
        const file = artifactPathOf(seen.kinds, entry.kind, rest);
        // A stored file whose path another configured kind or an excluded folder claims is not this checkout's artifact.
        const address: any = artifactAddress(seen.kinds, file!);
        if (address?.kind !== entry.kind || address.rest !== rest || !below(folder, file!)) continue;
        found.push({ path: file, scope, kind: entry.kind, target: await resolveArtifactFile(seen, artifactLocation(scope, address)) });
      }
    }
  }
  return sortEntries(found);
}

/**
 * The project-relative path of a store artifact in a checkout: the configured folder of its kind followed by its rest, or the configured Glossary or Roadmap path,
 * or null when the checkout configures no path for its kind or the path leads to another kind or an excluded folder there.
 */
function checkoutPath(kinds: any, { kind, rest }: { kind: any; rest: any }) {
  const file = artifactPathOf(kinds, kind, rest);
  if (file === null) return null;
  const address: any = artifactAddress(kinds, file);
  return address?.kind === kind && address.rest === rest ? file : null;
}

// Paths first, entries without a path last by location, and then scope labels.
const byListing = (left: any, right: any) => {
  if (left.path !== right.path) {
    if (left.path === null) return 1;
    if (right.path === null) return -1;
    return left.path < right.path ? -1 : 1;
  }
  if (left.location !== right.location && left.path === null) return left.location < right.location ? -1 : 1;
  return left.scope.label < right.scope.label ? -1 : left.scope.label > right.scope.label ? 1 : 0;
};

// The artifacts of the given scopes below a project-relative folder, from the store's artifact index, each with its path in this checkout and its location in the store.
async function listing(seen: any, folder: string, scopes: any) {
  const index = await artifactIndex(seen, seen.all);
  const labels = new Set(scopes.map((scope: any) => scope.label));
  const found = [];
  for (const entry of index.entries) {
    if (!labels.has(entry.scope.label)) continue;
    const file = checkoutPath(seen.kinds, entry);
    if (folder !== "" && (file === null || !below(folder, file))) continue;
    found.push({ path: file, location: entry.location, scope: entry.scope, entry });
  }
  found.sort(byListing);
  const artifacts = found.slice(0, LIST_MAX).map(({ path: file, location, scope, entry }) => ({
    path: file, location, scope, kind: entry.kind, version: entry.version, bytes: entry.bytes, ...(hasStatus(entry.kind) ? { status: entry.status } : {})
  }));
  return { artifacts, truncated: found.length > LIST_MAX, indexedAt: index.indexedAt };
}

/** The folder whose entries a store file's names are matched against: artifacts/, or the status, accepted, comments, or identity folder beside it that holds the file. */
function baseFor(seen: any, target: string) {
  for (const folder of [ARTIFACT_STATUS, ARTIFACT_ACCEPTED, ARTIFACT_COMMENTS, ARTIFACT_NOTES, ARTIFACT_IDENTITY]) {
    const base = path.join(seen.store.base, folder);
    if (target.startsWith(`${base}${path.sep}`)) return base;
  }
  return seen.base;
}

// A written file's path is checked again just before the write, below the folder it belongs to, looking at every folder above it again;
// with writes, the checks that one update's writes share, a folder above it that an earlier write's check found to be a real folder is not looked at again, and a missing folder is never taken from an earlier look.
const writeChecks = (): any => ({ folders: new Set(), missing: { has: () => false, add: () => {} }, reals: new Map() });
// Each path checked for a write is reported first, also when the check refuses it, so later reads check the folders on it again.
const resolveAgain = (seen: any, target: string, writes = null) => {
  storePathsChanged([target]);
  const fresh = { ...seen, folderChecks: writes };
  return baseFor(seen, target) === seen.base
    ? resolveArtifactFile(fresh, path.relative(seen.base, target).split(path.sep).join("/"), { fresh: writes === null })
    : resolveStatusFile(fresh, path.relative(seen.store.base, target).split(path.sep).join("/"), { fresh: writes === null });
};

/**
 * The status record of an artifact in a scope, or the record of an artifact that no gate changed yet when none is stored.
 * A location that holds no regular file, such as a link someone placed there, holds no record, so a read never follows it and never fails on it.
 */
// A read of many artifacts passes one resolver from manyReads, so each shared folder is checked and listed once for all of them.
const manyReads = (seen: any) => Object.assign(statusFileResolver(seen), { names: new Map() });
async function statusRecordOf(seen: any, scope: any, address: any, resolve: ((relative: string) => Promise<string>) & { names?: Map<string, unknown> } = (relative: string) => resolveStatusFile(seen, relative)) {
  const held = await resolve(statusRecordLocation(scope, address)).then((target) => readStored(target, baseFor(seen, target), resolve.names ?? null)).catch(() => null);
  return parseRecord(address.kind, held?.bytes ?? null);
}

/**
 * The status record of a requirement or ADR that a read shows, after a record that a move made before moves kept an accepted version takes the moved bytes as one, once:
 * the bytes the file held when it came to its location, which carry the recorded status, or the record as it was when they cannot be found or the store is busy, for a later read to try again.
 */
async function withMovedAcceptance(seen: any, scope: any, address: any, name: string, status: any, current: any) {
  if (!movedWithoutAcceptance(address.kind, status)) return status;
  try {
    const bytes = await movedBytes(seen, scope, address, current);
    if (bytes === null || writtenStatusOf(artifactText(bytes) ?? "") !== status.status) return status;
    const item = { operation: { op: "accept_moved", path: name, bytes, atScope: scope, event: { event: "moved", at: new Date().toISOString() } }, file: name, address, given: null };
    await withArtifactStoreLock(seen, () => applyOperations(seen, [item]), { timeoutMs: MOVED_ACCEPTANCE_LOCK_MS });
    return await statusRecordOf(seen, scope, address);
  } catch { return status; }
}
// A read waits this long at most for the store's artifact lock to record a moved file's accepted version, so a long update elsewhere never holds a read up.
const MOVED_ACCEPTANCE_LOCK_MS = 2000;

/**
 * The bytes an artifact held when it came to its location: in a store that Prism syncs, those of the latest commit that added its file, since an edit after the move may have changed them,
 * or null before a sync committed it; in a store Prism runs no Git in, the current bytes, the only ones the store holds.
 */
async function movedBytes(seen: any, scope: any, address: any, current: any) {
  if (!seen.store.sync) return current;
  const file = `${ARTIFACTS}/${artifactLocation(scope, address)}`;
  const added = await runGit(seen.store.base, ["--literal-pathspecs", "log", "-1", "--no-renames", "--diff-filter=A", "--format=%H", "--", file]);
  if (!added.ok || !/^[0-9a-f]{40,64}$/.test(added.text)) return null;
  const blob = await runGit(seen.store.base, ["cat-file", "blob", `${added.text}:./${file}`]);
  return blob.ok ? blob.stdout : null;
}

// The bytes a person last accepted, which a read with accepted true returns.
async function acceptedBytes(seen: any, file: string, version: any) {
  if (version === null) throw fail("artifact_not_accepted", `No person has accepted a version of ${file} yet: it is accepted at an approval, at the design acceptance of the slice whose folder holds it, or when its initiative ships.`);
  const held = await resolveStatusFile(seen, acceptedLocation(version)).then((target) => readStored(target, baseFor(seen, target))).catch(() => null);
  if (held?.version !== version) throw fail("artifact_not_accepted", `The accepted version ${version} of ${file} is not in the record store, so its bytes cannot be read; read the current version without accepted.`);
  return contentOf(file, held);
}

// The scopes among candidates whose store holds the artifact, with its file and its stored record.
async function holders(seen: any, address: any, scopes: any, read = (target: string) => readStored(target, seen.base)) {
  const held = [];
  for (const scope of scopes) {
    const target = await resolveArtifactFile(seen, artifactLocation(scope, address));
    const record = await read(target);
    if (record !== null) held.push({ scope, target, record });
  }
  return held;
}

const readAmbiguous = (file: string, held: any) => {
  const labels = held.map((entry: any) => entry.scope.label).sort();
  return fail("artifact_ambiguous", `${file} is held by more than one scope of the record store (${labels.join(", ")}): pass label, one of these scope labels as listings report them, to read one.`, { scopes: labels });
};
const ambiguous = (file: string, held: any) => fail("artifact_ambiguous", `${file} is held by more than one scope this checkout sees (${held.map((entry: any) => entry.scope.label).join(", ")}): pass ${SCOPE_TEXT}, to pick one.`, { scopes: held.map((entry: any) => entry.scope.label) });
const notFound = (file: string) => fail("artifact_not_found", `No scope this checkout sees holds the artifact ${file} in the record store.`);
const scopeLabels = (seen: any) => seen.all.map((scope: any) => scope.label);
const notWritable = (file: string, scope: any) => fail("scope_not_writable", `${file} is held only by scope ${scope.label} of the repository ${scope.repository}, and an agent changes only the artifacts of its own checkout's scopes, the workspace, its repository, and its components; nothing changed. Change it from a checkout of ${scope.repository}.`, { scope: scope.label });

/** Read one store artifact by path, by scope label and path, or by location, or list the artifacts of every scope below a folder. */
export async function getArtifact(input: any) {
  return refusing(async () => {
    assertInput(GET_ARTIFACT_SCHEMA, input);
    const { config, kinds } = await configuration(input.projectRoot);
    if (input.location !== undefined) {
      if (["path", "label", "scope", "component"].some((key) => input[key] !== undefined)) throw fail("scope_invalid", "location names an artifact by its place in the record store on its own, so it takes no path, label, scope, or component.");
      return readByLocation(await seenScopes(input.projectRoot), input);
    }
    if (input.label !== undefined && (input.scope !== undefined || input.component !== undefined)) throw fail("scope_invalid", "label names a scope on its own, so it takes no scope or component.");
    const file = normalizeArtifactPath(input.path ?? "");
    if (file === null) throw notAnArtifact(input.path);
    const address = file === "" ? null : artifactAddress(kinds, file);
    if (!address && !holdsArtifactPaths(kinds, file)) throw notAnArtifact(input.path);
    if (address) checkName(input.path, address);
    const given = scopeInput(config, input);
    if (address) checkKindScope(address.kind, given);
    const seen = await seenScopes(input.projectRoot);
    let scopes = seen.all;
    if (input.label !== undefined) {
      const labeled = seen.all.find((scope) => scope.label === input.label);
      if (!labeled) throw fail("scope_unknown", `${JSON.stringify(input.label)} is no scope label of the record store, which holds ${scopeLabels(seen).join(", ")}.`, { scopes: scopeLabels(seen) });
      if (address) checkKindScope(address.kind, labeled);
      scopes = [labeled];
    } else if (given) scopes = [scopeOf(seen, given)];
    if (!address || address.rest === "") return listing(seen, file, scopes);
    const candidates = scopes.filter((scope) => kindInScope(address.kind, scope));
    const held = await holders(seen, address, candidates);
    if (held.length > 1) throw readAmbiguous(file, held);
    if (held.length === 0) {
      for (const scope of candidates) {
        if (await isFolder(await resolveArtifactFile(seen, artifactLocation(scope, address)), seen.base)) return listing(seen, file, scopes);
      }
      throw notFound(file);
    }
    const [{ scope, record }] = held;
    return readResult(seen, input, { file, name: file, scope, address, record });
  });
}

// A read of the artifact at a location below artifacts/, whatever the checkout configures, with its path in this checkout or null.
async function readByLocation(seen: any, input: any) {
  const location = input.location;
  const found = locationArtifact(location);
  if (!found) throw fail("not_an_artifact", `${JSON.stringify(location)} is no artifact location in the record store: a location is the path below artifacts/ of a listing entry, such as requirements/a.md or repositories/<repository>/plans/<folder>/slice.md.`);
  const invalid = location.split("/").find((name: string) => !wellFormedName(name));
  if (invalid !== undefined) throw nameInvalid(location, invalid);
  const scope = seen.all.find((candidate: any) => candidate.label === found.scope.label);
  if (!scope) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
  const record = await readStored(await resolveArtifactFile(seen, location), seen.base);
  if (record === null) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
  const address = { kind: found.kind, rest: found.rest };
  const file = checkoutPath(seen.kinds, address);
  return readResult(seen, input, { file: file!, name: file ?? location, scope, address: { ...address, path: file ?? location }, record });
}

/**
 * The relative links of a stored Markdown artifact's text as a reader follows them, each with line and href and, by what it names:
 * { location, scope, path } of the store artifact, scope being its scope label and path its path in this checkout or null; { file, repository } of a code file outside the store, with exists, whether this checkout holds it, when this checkout is of repository;
 * or { location: null, reason }, reason ambiguous with candidates, the locations of every scope's artifact it could name, or not_found for a link that names nothing.
 */
export async function artifactLinks(seen: any, scope: any, location: string, content: string) {
  // Content without a link needs no listing of the store, so its read looks at no folder of the store for one.
  if (!markdownLinks(content).length) return [];
  const index = await artifactIndex(seen, seen.all);
  const held = new Map<string, any>(index.entries.map((entry: any) => [entry.location, entry]));
  const repository = scope.repository ?? seen.repository ?? null;
  // A code file is looked up in this checkout only when the artifact's scope is this checkout's repository, the one whose files it can see.
  const local = repository !== null && repository === seen.repository && typeof seen.root === "string";
  const found = async (file: string) => (await lstat(path.join(seen.root, ...file.split("/"))).catch(() => null)) !== null;
  return Promise.all(resolveLinks({ content, location, kinds: seen.kinds, has: (candidate: string) => held.has(candidate), scopes: seen.all, repository, files: true }).map(async (link: any) => {
    if (link.resolved === true && link.target.startsWith("store:")) {
      const entry = held.get(link.target.slice("store:".length));
      return { line: link.line, href: link.href, location: entry.location, scope: entry.scope.label, path: checkoutPath(seen.kinds, entry) };
    }
    // A file under an artifact kind's folder that no scope holds is followed into this checkout only when it is there.
    if (link.file !== undefined && link.resolved === false) return local && await found(link.file) ? { line: link.line, href: link.href, file: link.file, repository, exists: true } : { line: link.line, href: link.href, location: null, reason: "not_found" };
    if (link.file !== undefined) return { line: link.line, href: link.href, file: link.file, repository, ...(local ? { exists: await found(link.file) } : {}) };
    if (link.reason === "ambiguous") return { line: link.line, href: link.href, location: null, reason: "ambiguous", candidates: link.candidates };
    return { line: link.line, href: link.href, location: null, reason: "not_found" };
  }));
}

// Each written Markdown artifact's entry carries unresolvedLinks, its links that name no artifact or several, as artifactLinks lists them, so a writer hears of a link that readers cannot follow; the write itself stands.
async function noteDanglingLinks(seen: any, kinds: any, entries: any[]) {
  for (const entry of entries) {
    if (entry?.removed || typeof entry?.path !== "string" || !entry.path.toLowerCase().endsWith(".md") || !entry.scope) continue;
    const address = artifactAddress(kinds, entry.path);
    if (!address) continue;
    const location = artifactLocation(entry.scope, address);
    const record = await readStored(await resolveArtifactFile(seen, location), seen.base);
    if (record === null) continue;
    const dangling = (await artifactLinks(seen, entry.scope, location, decode(contentOf(entry.path, record), entry.path))).filter((link: any) => link.location === null);
    if (dangling.length) entry.unresolvedLinks = dangling;
  }
}

// The page of one stored artifact that a read returns, with its status, accepted version, and comments.
async function readResult(seen: any, input: any, { file, name, scope, address, record }: { file: string; name: string; scope: any; address: any; record: any }) {
  const current = contentOf(name, record);
  const status = await withMovedAcceptance(seen, scope, address, name, await statusRecordOf(seen, scope, address), current);
  const bytes = input.accepted ? await acceptedBytes(seen, name, status.acceptedVersion) : current;
  const content = decode(bytes, name);
  const offset = input.offset ?? 1;
  const read = page(content, offset, input.limit ?? PAGE_LINES);
  const mismatch = input.accepted ? null : statusMismatch(address.kind, name, content, status);
  // A view that its folder's Views section declares tells its reader which clauses it explains and that the contract decides.
  const view = address.kind === "plans" && file ? await declaredView(input.projectRoot, file, { plans: (await readWorkflowConfig(input.projectRoot)).paths?.plans ?? null }).catch(() => null) : null;
  const fields: any = statusFields(address.kind, status, record.version);
  // The latest answer carries how its gate ended, recorded beside the gate or read from the status record.
  if (fields.latestAnswer) fields.latestAnswer = { ...fields.latestAnswer, resolution: await approvalResolution(seen.root, latestAnsweredGate(status), status) };
  const location = artifactLocation(scope, address);
  // The links of the page's lines come resolved, so a reader follows each by the location it names rather than working out a path from where the artifact sits.
  const last = read.nextOffset === null ? read.totalLines : read.nextOffset - 1;
  const links = name.toLowerCase().endsWith(".md") ? (await artifactLinks(seen, scope, location, content)).filter((link) => link.line >= offset && link.line <= last) : null;
  // The latest approval answer carries what people wrote on the artifact while its gate waited, and the replies held for it, when they wrote any.
  if (fields.latestAnswer) {
    const answered = latestAnsweredGate(status);
    const artifact = { name, content: decode(current, name), version: record.version };
    const notes = await answerNotesOn(seen, scope, address, artifact, { since: answered?.askedAt ?? null, until: fields.latestAnswer.answeredAt, target: `approval:${fields.latestAnswer.gate}` }).catch(() => []);
    if (notes.length) fields.latestAnswer = { ...fields.latestAnswer, notes };
  }
  return {
    path: file, location, scope, kind: address.kind, version: artifactVersion(bytes), bytes: bytes.length, totalLines: read.totalLines, offset, content: read.content, nextOffset: read.nextOffset,
    ...fields, ...(mismatch ? { statusMismatch: mismatch } : {}), ...(input.accepted ? { accepted: true } : {}),
    ...(view ? { view } : {}), ...(links ? { links } : {}),
    ...(await listComments(seen, scope, address, input.commentOffset ?? 1)),
    // The notes show where they stand on the version this read returns, beside the blocks of that version that its returned lines overlap.
    ...(await listNotes(seen, scope, address, { name, content, version: artifactVersion(bytes) }, input.noteOffset ?? 1, { first: offset, last }))
  };
}

// Operations on a status, which only a requirement or an ADR has; answer_approval and accept_version are Prism's own, never an agent's.
const STATUS_OPERATIONS = new Set(["ask_approval", "answer_approval", "withdraw_approval", "decide"]);

// What can be checked without the store: each operation's artifact, its scope input, and the size of the content it writes.
function checkOperation(config: any, kinds: any, operation: any) {
  const file = normalizeArtifactPath(operation.path)!;
  const address = file === null || file === "" ? null : artifactAddress(kinds, file);
  if (!address) throw notAnArtifact(operation.path);
  checkName(operation.path, address);
  if (address.rest === "") throw fail("invalid_path", `${file} is the configured folder itself; name a file inside it.`);
  if (STATUS_OPERATIONS.has(operation.op) && !hasStatus(address.kind)) throw notAStatusArtifact(file);
  if (operation.op === "ask_approval") {
    checkWorkItem(file, operation);
    if (operation.addressedTo !== undefined) {
      try {
        parseAddressedTo(operation.addressedTo);
      } catch (caught: any) {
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

// The work item an approval gate serves is an initiative id, with a slice of it, or the shipped initiative an acceptance names; an id may name a roadmap entry that the approved requirements are about to start.
function checkWorkItem(file: string, operation: any) {
  for (const field of ["initiative", "slice"]) {
    if (operation[field] !== undefined && !SLUG_PATTERN.test(operation[field])) throw fail("validation_failed", `The ${field} of the approval of ${file} is an id of letters, digits, hyphens, and underscores, not ${JSON.stringify(operation[field])}; nothing changed.`);
  }
  if (operation.initiative !== undefined && operation.shipped !== undefined && operation.initiative !== operation.shipped) {
    throw fail("validation_failed", `The approval of ${file} names the initiative ${operation.initiative} and the shipped initiative ${operation.shipped}; an acceptance after a ship serves the shipped initiative, so leave out initiative or name the same one; nothing changed.`);
  }
  if (operation.slice !== undefined && operation.initiative === undefined && operation.shipped === undefined) {
    throw fail("validation_failed", `The approval of ${file} names the slice ${operation.slice} but no initiative; name the initiative that holds it; nothing changed.`);
  }
}

function tooLarge(file: string, size: number) {
  if (size > CONTENT_MAX) throw fail("artifact_too_large", `The content of ${file} is ${size} bytes, above the 1 MiB that an artifact may hold.`);
}

function checkVersion(file: string, expected: any, record: any) {
  const current = record?.version ?? null;
  if (expected === current) return;
  throw fail("version_conflict", current === null
    ? `${file} does not exist in that scope of the record store, so it can only be created, with expectedVersion null.`
    : `${file} changed since it was read${expected === null ? ", or already exists" : ""}: its current version is ${current}. Read it again and redo the change.`, { version: current });
}

function applyEdits(file: string, content: any, edits: any) {
  let result = content;
  edits.forEach((edit: any, index: number) => {
    const at = edit.oldText === "" ? -1 : result.indexOf(edit.oldText);
    if (at < 0 || result.indexOf(edit.oldText, at + 1) >= 0) {
      throw fail("edit_not_applied", `Edit ${index} of ${file} was not applied: its oldText ${at < 0 ? "does not occur" : "occurs more than once"} in the text as the earlier edits left it, so nothing changed. Include enough surrounding text to make it unique.`, { edit: index });
    }
    result = `${result.slice(0, at)}${edit.newText}${result.slice(at + edit.oldText.length)}`;
  });
  return result;
}

// A written location's names follow the name form, which admits only ASCII letters, so ASCII folding finds the entries that match them in another letter case.
const folded = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * The first entry on the way from the artifacts folder to a location whose name matches the location's name there only in letter case, as a location below artifacts/, or null.
 * A case-insensitive file system, the default on macOS and Windows, writes into that entry, so the file would land under another path; a name that matches exactly, or a missing one, is safe.
 */
async function letterCaseVariant(base: string, target: string, entries: any) {
  let folder = base;
  for (const name of path.relative(base, target).split(path.sep)) {
    if (!entries.has(folder)) entries.set(folder, await readdir(folder).catch((error) => { if (["ENOENT", "ENOTDIR"].includes(error.code)) return []; throw error; }));
    const names = entries.get(folder);
    if (!names.includes(name)) {
      const variant = names.find((other: any) => folded(other) === folded(name));
      return variant === undefined ? null : path.relative(base, path.join(folder, variant)).split(path.sep).join("/");
    }
    folder = path.join(folder, name);
  }
  return null;
}

// Every location an update writes must be able to hold a file, checked before any file changes: it is no folder, lies below no file the store holds, lies below no other file the update writes, and passes through no entry in another letter case.
async function checkLayout(seen: any, writes: any, state: any, names: Map<string, string>) {
  const entries = new Map(), above = new Map();
  for (const [target] of writes) {
    const file = names.get(target);
    const base = baseFor(seen, target);
    for (let folder = path.dirname(target); folder !== base && folder.startsWith(`${base}${path.sep}`); folder = path.dirname(folder)) {
      if (state.get(folder)) throw fail("invalid_path", `${file} lies below ${names.get(folder)}, which this update writes as a file, so the two cannot both exist; nothing changed.`);
    }
    // Store entries that hold an artifact a seen scope lists were refused with artifact_name_conflict already; this catches the rest, such as a folder that holds only a lock, a temporary file, or Finder's .DS_Store.
    const variant = await letterCaseVariant(base, target, entries);
    if (variant !== null) {
      const location = path.relative(base, target).split(path.sep).join("/");
      throw fail("invalid_path", `${file} would be written at ${location} in the record store, where ${variant} already exists with a name that differs only in letter case, so a file system that ignores letter case, as macOS and Windows do by default, would write it into ${variant} under another path; nothing changed. Choose another name; a person can remove ${variant} from the store's artifacts folder if nothing in it is needed.`, { location: variant });
    }
    const kind = await locationKind(target, base);
    if (kind === "folder") throw fail("invalid_path", `${file} is a folder of artifacts in the record store, so no file can be written in its place; nothing changed.`);
    if (kind === "under_file" || (kind === "missing" && await fileAbove(base, target, above))) throw fail("invalid_path", `${file} lies below a file that the record store holds, so it cannot be written; nothing changed.`);
  }
}

/**
 * The copy a move_scope moves: the one seen scope that holds the path, or, when several do, the one copy whose version is expectedVersion,
 * since move_scope's scope names where the artifact goes rather than which copy it comes from.
 */
function moveSource({ file, operation }: { file: string; operation: any }, held: any) {
  if (held.length <= 1) return held[0] ?? null;
  const matching = held.filter((entry: any) => entry.record.version === operation.expectedVersion);
  if (matching.length === 1) return matching[0];
  const labels = held.map((entry: any) => entry.scope.label);
  throw fail("artifact_ambiguous", `${file} is held by more than one scope this checkout sees (${labels.join(", ")}), and ${matching.length ? "more than one copy has" : "no copy has"} the version given as expectedVersion, so move_scope cannot tell which copy to move; nothing changed. Read each copy with get_artifact and its scope, remove the copy you do not keep with remove and that scope, and then move the other.`, { scopes: labels });
}

// A created or moved location stays within the limits that let every machine share each file Prism keeps for it; a longer one that the store already holds stays usable by its path.
function checkLocationLength(scope: any, address: any) {
  const location = artifactLocation(scope, address);
  const excess = locationExcess(location);
  if (excess === null) return;
  throw fail("artifact_path_too_long", `${location}, the location of ${address.path} in scope ${scope.label} of the record store, ${excess}, so some machine could not write it or its comments; nothing changed. Choose a shorter path, or a scope with a shorter folder.`, locationLimits(location));
}

// No created or moved artifact makes a component folder that Git for Windows refuses to check out; the artifacts of such a folder already stored stay usable by their paths.
function checkComponentName(file: string, scope: any) {
  if (scope.kind !== "component" || !windowsDeviceName(scope.component)) return;
  throw fail("component_name_invalid", `${file} would live in scope ${scope.label}, whose component name ${scope.component} is a Windows device name (con, prn, aux, nul, com0 to com9, or lpt0 to lpt9), so its folder in the record store would stop the store on every Windows machine; nothing changed. Rename the component under ## Components in .prism/workflow.md to a name that is no device name, or choose another scope.`, { component: scope.component });
}

/**
 * Refuse a created or moved path that collides in letter case with an artifact path of its kind that a seen scope held before the update,
 * or with the path of another write of the update, since a case-insensitive file system makes the two one file.
 */
function checkLetterCase(item: any, held: any, checked: any) {
  const { file, address } = item;
  const other = collidingPath(letterCaseIndex(held, (entry: any) => entry), address.kind, file)
    ?? collidingPath(letterCaseIndex(checked, (candidate: any) => candidate.operation.op === "write" ? { kind: candidate.address.kind, path: candidate.file } : null), address.kind, file);
  if (other === undefined) return;
  throw fail("artifact_name_conflict", `${file} differs only in letter case from ${other}, which ${held.some((entry: any) => entry.path === other) ? "the record store holds" : "this update also writes"}, and the two would be one file on a file system that ignores letter case, as macOS and Windows do by default; nothing changed. Choose another name, or change the letter case of an artifact by removing it in one update and writing it in the next.`, { path: other });
}

// Two paths collide in letter case exactly when some leading part of both, the same number of names long, is equal with letter case ignored and differs without, so an index of every leading part finds a collision with one lookup per name.
// The index of one list of paths is built once, so an update or a move that writes thousands of files never compares each with every other.
const letterCaseIndexes = new WeakMap();
function letterCaseIndex(list: any, pathOf: any) {
  if (letterCaseIndexes.has(list)) return letterCaseIndexes.get(list);
  const index = new Map();
  for (const entry of list) {
    const named = pathOf(entry);
    if (!named) continue;
    const names = named.path.split("/");
    for (let depth = 1; depth <= names.length; depth += 1) {
      const key = `${named.kind}\0${names.slice(0, depth).map(letterCaseKey).join("/")}`;
      const exact = names.slice(0, depth).join("/");
      if (!index.has(key)) index.set(key, new Map());
      if (!index.get(key).has(exact)) index.get(key).set(exact, named.path);
    }
  }
  letterCaseIndexes.set(list, index);
  return index;
}

/** A path of an index that collides in letter case with a path of a kind, as collideInLetterCase decides, or undefined. */
export function collidingPath(index: Map<string, [string, string][]>, kind: any, file: string) {
  const names = file.split("/");
  for (let depth = 1; depth <= names.length; depth += 1) {
    const exact = names.slice(0, depth).join("/");
    for (const [prefix, other] of index.get(`${kind}\0${names.slice(0, depth).map(letterCaseKey).join("/")}`) ?? []) if (prefix !== exact) return other;
  }
  return undefined;
}

/** An index of { kind, path } entries for collidingPath. */
export const pathIndex = (entries: any) => letterCaseIndex(entries, (entry: any) => entry);

/** Apply checked artifact operations to the store as one update: every operation is checked against the store before any file changes. */
export async function updateArtifact(input: any) {
  return refusing(async () => {
    assertInput(UPDATE_ARTIFACT_SCHEMA, input);
    const { config, kinds } = await configuration(input.projectRoot);
    const checked = input.operations.map((operation: any) => checkOperation(config, kinds, operation));
    const seen = await seenScopes(input.projectRoot);
    for (const item of checked) if (item.operation.op === "ask_approval" && item.operation.shipped !== undefined) item.shipped = await shippedRealization(input.projectRoot, seen, kinds, item.operation.shipped);
    for (const item of checked) if (item.operation.op === "ask_approval") item.citing = await approvalCitations(input.projectRoot, item);
    // The tool call notes what its update wrote, so a move that the call finishes still removes a moved file whose artifact the update changed.
    const result = await withArtifactStoreLock(seen, async () => ({ artifacts: (await applyOperations(seen, checked, { noteWrites: true })).artifacts }));
    await noteDanglingLinks(seen, kinds, result?.artifacts ?? []);
    // Each approval gate asked records its asker beside the gate, outside its status record.
    const asked = (result?.artifacts ?? []).map((entry: any) => entry?.gate).filter((gate: any) => typeof gate === "string");
    if (asked.length) {
      // The operations apply in order and each ask_approval adds one asked gate, so the nth asked gate serves the nth ask's initiative.
      const asks = checked.filter((item: any) => item.operation.op === "ask_approval");
      const { recordGateAskers } = await import("./gate-askers.mjs");
      await recordGateAskers(input.projectRoot, asked.map((gate: string, index: number) => {
        const op = asks[index]?.operation;
        return {
          gate,
          named: typeof op?.initiative === "string" ? op.initiative : null,
          ...(op?.addressedTo !== undefined ? { addressedTo: parseAddressedTo(op.addressedTo) } : {})
        };
      }));
    }
    return result;
  });
}

/**
 * The work items that cite a requirement file or ADR whose approval is asked, { id, title } in roadmap order, refusing with shaping_unasked
 * the approval of a requirement file that an emerging item cites while one of those items has no answered round, so no requirement is approved before the person was asked about the item.
 */
async function approvalCitations(projectRoot: string, item: any) {
  const { citingItems } = await import("./work-items.mjs");
  const citing = await citingItems(projectRoot, item.file, item.address.kind === "adrs" ? "adrs" : "requirements");
  const unasked = item.address.kind === "adrs" ? [] : citing.filter((cited: any) => cited.stage === "emerging" && !cited.answered);
  if (unasked.length) {
    const named = unasked.map((cited: any) => `${cited.id} (${cited.title})`).join(", ");
    throw fail("shaping_unasked", `${item.file} is cited by the emerging work ${unasked.length === 1 ? "item" : "items"} ${named}, whose shaping has no answered question round, so its approval is not asked yet: ask a round with update_work_item ask_round, and ask the approval once the person has answered it; nothing changed.`, { items: unasked.map((cited: any) => cited.id) });
  }
  return citing.map((cited: any) => ({ id: cited.id, title: cited.title }));
}

// The paragraphs an approval gate's context ends with: the work items that cite the file, and each section whose requirement may describe implementation.
function approvalContext(context: any, citing: any[] | undefined, warnings: any[]) {
  const paragraphs = [typeof context === "string" ? context.trim() : ""];
  if (citing !== undefined) {
    paragraphs.push(citing.length
      ? `Work items that cite this file: ${citing.map((cited: any) => `${cited.title} (${cited.id})`).join(", ")}.`
      : "No work item cites this file.");
  }
  if (warnings.length) {
    paragraphs.push(`The requirements of ${warnings.map((warning: any) => `§${warning.section}`).join(", ")} hold a code span or a file path, so they may describe implementation rather than the behavior a person observes.`);
  }
  return paragraphs.filter((paragraph) => paragraph !== "").join("\n\n");
}

/**
 * What an approval that accepts an ADR after the named initiative shipped needs: { initiative, verifiedBy, requirements, linked },
 * verifiedBy the slice, repository, and verified commit of each slice that the ship recorded, requirements the initiative's requirement files, and linked the paths that its slice.md files link;
 * an initiative that has not shipped refuses with validation_failed.
 */
async function shippedRealization(projectRoot: string, seen: any, kinds: any, initiative: string) {
  const { readRoadmap } = await import("./roadmap.mjs");
  const { loaded } = await readRoadmap(projectRoot);
  const entry = (loaded.valid && Array.isArray(loaded.record?.initiatives) ? loaded.record.initiatives : []).find((item: any) => item.id === initiative);
  if (entry?.decision?.kind !== "shipped") throw fail("validation_failed", `The roadmap has no shipped initiative ${initiative}; an ADR that an initiative still to ship relies on is accepted by that ship, once a slice.md links it.`);
  const slices = isRecordValue(entry.decision.slices) ? entry.decision.slices : {};
  const verifiedBy = Object.keys(slices).sort().map((slice) => ({ slice, repository: typeof slices[slice]?.repository === "string" ? slices[slice].repository : null, commit: typeof slices[slice]?.verified === "string" ? slices[slice].verified : null }));
  const requirements = new Set((Array.isArray(entry.requirements) ? entry.requirements : []).filter((item: any) => typeof item === "string").map((item: any) => item.replace(/#.*$/, "")));
  const linked = new Set();
  const { initiativePlan } = await import("./ship-standing.mjs");
  const { plan } = await initiativePlan(projectRoot, initiative).catch(() => ({ plan: null }));
  if (plan) {
    for (const { entry: slice, held } of await readPlanSlices(await planSeen(seen, plan), plan)) {
      const text = held.bytes ? artifactText(held.bytes) : null;
      for (const file of (text === null ? null : linkedPaths(text, slice.path)) ?? []) linked.add(file);
    }
  }
  return { initiative, verifiedBy, requirements, linked };
}

// Whether a shipped initiative realized an ADR: a slice.md of its plan links the ADR, or the ADR links one of its requirement files.
function realizes(shipped: any, file: string, bytes: any) {
  if (shipped.linked.has(file)) return true;
  const text = bytes ? artifactText(bytes) : null;
  return ((text === null ? null : linkedPaths(text, file)) ?? []).some((target) => shipped.requirements.has(target));
}

// A requirement file's entry carries the warnings of its statements that may describe implementation, which never refuse an operation.
const requirementWarnings = (kind: any, bytes: any) => kind === "requirements" ? { warnings: bytes ? implementationText(bytes) : [] } : {};

const isRecordValue = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Apply checked operations while the store's artifact lock is held: every operation is checked against the store before any file changes.
 * Every change to a store artifact, an agent's update and Prism's own plan files and views alike, goes through here.
 */
async function applyOperations(seenStore: any, checked: any, options: { held?: any; noteWrites?: boolean; formatCheck?: any } = {}) {
  // Every path the update meant to change is reported, also when it was refused, so later reads check the folders on it again.
  const changing = new Set<string>();
  try { return await applyChecked(seenStore, checked, options, changing); }
  finally {
    storePathsChanged([...changing]);
    storePathsWritten([...changing]);
  }
}

async function applyChecked(seenStore: any, checked: any, { held = null, noteWrites = false, formatCheck = { unknownAside: false, appliedMigration: null } }: { held?: any; noteWrites?: boolean; formatCheck?: any }, changing: Set<string>) {
  // The update's reads take each folder above the files they read from the store's folder table, and the writes check every folder again before anything changes;
  // nothing changes the store before the writes, so each folder's names are listed once too.
  const seen = { ...seenStore, folderChecks: storeFolderChecks(seenStore.store.base) };
  const listed: any = new Map();
  // Each file's bytes as the earlier operations of this update leave them, so later operations see their effect.
  const original = new Map();
  const state = new Map();
  // The artifact path each written location belongs to, for refusals that name it.
  const names = new Map();
  const read = async (target: string) => {
    if (!state.has(target)) {
      const record = await readStored(target, baseFor(seen, target), listed);
      original.set(target, record);
      state.set(target, record);
    }
    return state.get(target);
  };
  // The artifact paths every seen scope held before the update, found once when a write creates an artifact or a move_scope runs.
  let before;
  // The move of a checkout's files, which holds the lock across its updates, passes the listing it took once.
  const heldBefore = async () => before ??= held ?? await holdings(seen, "", null);
  const one = async ({ file, address }: { file: string; address: any }, scopes: any) => {
    const held = await holders(seen, address, scopes, read);
    if (held.length > 1) throw ambiguous(file, held);
    return held[0] ?? null;
  };
  // The approval gates the update ends, each with the resolution fields its ending records once the update's writes are done.
  const ended: any[] = [];
  const agentClosing = (gate: any, reason: string, at: any) => ({ gate, outcome: "closed", resolver: "agent", evidence: { reason }, recordedBy: null, at: typeof at === "string" ? at : undefined });
  // Each artifact's status record changes with it in the same update, under the same lock, so a sync commits both or neither.
  const statusOf = async (scope: any, address: any) => {
    const target = await resolveStatusFile(seen, statusRecordLocation(scope, address));
    const held = await read(target);
    return { target, exists: held !== null, record: parseRecord(address.kind, held === null ? null : contentOf(target, held)) };
  };
  const setStatus = (target: string, file: string, record: any) => {
    state.set(target, record === null ? null : stored(Buffer.from(serializeRecord(record), "utf8")));
    names.set(target, file);
  };
  // The accepted bytes are kept once under their hash, so an approval and a design acceptance of the same bytes share one file.
  const keepAccepted = async (file: string, bytes: any) => {
    const target = await resolveStatusFile(seen, acceptedLocation(artifactVersion(bytes)));
    if ((await read(target)) === null) { state.set(target, stored(bytes)); names.set(target, file); }
  };
  // A moved file whose written status a person had moved on from the new one, such as an Approved requirement, was accepted in those bytes, so the move keeps them as its accepted version.
  // A new ADR whose Status: line says Draft is recorded Draft, so newText is the text a write creates the artifact with.
  const createdRecord = async (kind: any, written: any, file: string, bytes: any, newText: string | null = null) => {
    const record = newRecord(kind, written, newText === null ? null : writtenStatusOf(newText));
    if (!acceptedWhenMoved(kind, written)) return record;
    await keepAccepted(file, bytes);
    return withAcceptedVersion(record, artifactVersion(bytes), { event: "moved", at: new Date().toISOString() });
  };
  // Each artifact's comments move and go with it in the same update, so a sync commits the artifact and its comments together.
  // A comment folder's entries as the earlier operations of this update leave them, by folder: each holds { name, target, comment }, with comment null for an entry that is no comment.
  const folders = new Map();
  const commentsAt = async (scope: any, address: any) => {
    const folder = await commentFolderOf(seen, scope, address);
    const key = folder.target ?? `\0${folder.location}`;
    if (!folders.has(key)) {
      folders.set(key, folder.entries);
      for (const entry of folder.entries) if (!original.has(entry.target)) { original.set(entry.target, { version: "held" }); state.set(entry.target, original.get(entry.target)); }
    }
    return { key, entries: folders.get(key) };
  };
  // Remove everything a location's comment folder holds and return the comments among it, for a move to carry or a result to count.
  const takeComments = async (scope: any, address: any, file: string) => {
    const { key, entries } = await commentsAt(scope, address);
    folders.set(key, []);
    for (const entry of entries) { state.set(entry.target, null); names.set(entry.target, file); }
    return entries.filter((entry: any) => entry.comment);
  };
  const putComments = async (scope: any, address: any, file: string, comments: any) => {
    const { entries } = await commentsAt(scope, address);
    for (const comment of comments) {
      const moved = await movedComment(seen, scope, address, comment);
      if (!original.has(moved.target)) original.set(moved.target, null);
      state.set(moved.target, stored(moved.bytes));
      names.set(moved.target, file);
      entries.push({ name: comment.name, target: moved.target, comment: parseStoreJson(moved.bytes.toString("utf8")) });
    }
  };
  // Each artifact's notes move and go with it in the same update too, each change file with its bytes as they are, since a note records the location it was written at.
  // A note whose first change was written on one of the kept versions stays where it is.
  const takeNotes = async (scope: any, address: any, file: string, keep: string[] = []) => {
    const files = await noteFilesOf(seen, scope, address);
    const kept = keptNotes(files, keep);
    for (const entry of files) {
      if (kept.has(entry.relative.split("/")[0])) continue;
      if (!original.has(entry.target)) original.set(entry.target, { version: "held" });
      state.set(entry.target, null);
      names.set(entry.target, file);
    }
    return files.filter((entry: any) => entry.bytes !== null);
  };
  // A note file's path is longer than its artifact's location by its notes folder, note id, and change name, so a move whose new location fits an artifact but not its notes is refused.
  const putNotes = async (scope: any, address: any, file: string, files: any[]) => {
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
  // Each artifact's identity changes with it in the same update: a create writes a new one, a move carries it, a removal removes it, and every other write keeps it.
  // An identity file is a short line, so a larger file someone placed there is replaced or removed unread.
  // An entry at the identity path that is no file, such as a folder a sync brought, or one that stands in place of a folder above it, is no artifact's identity:
  // the update removes it before it writes, so it neither fails nor half applies over it.
  const strays = new Map();
  const identityAt = async (scope: any, address: any) => {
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
  const setIdentity = async (scope: any, address: any, file: string, id: string | null) => {
    const { target } = await identityAt(scope, address);
    state.set(target, id === null ? null : stored(Buffer.from(identityContent(id), "utf8")));
    names.set(target, file);
  };
  // The identity an artifact has, by the rule that keeps every identity of the store's tree its own: the one its identity file holds, else the one its location gives.
  const identityHeld = async (scope: any, address: any) => {
    const location = artifactLocation(scope, address);
    return (await storeIdentities(seen)).get(location) ?? locationIdentity(location);
  };
  const counted = (entry: any, removed: any) => removed.length ? Object.assign(entry, { removedComments: removed.length }) : entry;
  // A change to an artifact that no own scope holds, while another repository's scope holds it, is that repository's to make.
  const own = new Set(seen.scopes.map((scope: any) => scope.label));
  const refuseOthers = async ({ file, address }: { file: string; address: any }) => {
    const others = (seen.all ?? []).filter((scope: any) => !own.has(scope.label) && kindInScope(address.kind, scope));
    const [held] = await holders(seen, address, others, read);
    if (held) throw notWritable(file, held.scope);
  };
  // A requirement's or ADR's entry reports a written status that differs from the recorded one once every operation has run.
  const mismatches = [];
  // Each requirement, ADR, and glossary that a write, edit, approval answer, or ship changes is checked against its format as the whole update leaves it.
  const formatted: any[] = [];
  const noteFormatted = (file: any, scope: any, address: any) => { if (FORMAT_KINDS.has(address.kind)) formatted.push({ file, scope, address }); };
  const artifacts = [];
  for (const item of checked) {
    const { operation, file, address, given } = item;
    if (operation.op === "write") {
      const all = scopesFor(seen, address.kind, null);
      let scope: any, target, current;
      if (given) {
        scope = scopeOf(seen, given);
        target = await resolveArtifactFile(seen, artifactLocation(scope, address));
        current = await read(target);
        if (current === null && operation.expectedVersion === null) {
          const other = (await holders(seen, address, all.filter((candidate: any) => candidate.label !== scope.label), read))[0];
          if (other) throw fail("artifact_exists", `${file} already exists in scope ${other.scope.label}, which this checkout sees, so it cannot also be created in scope ${scope.label}. Read and change that artifact, or move it with move_scope.`, { scope: other.scope });
        }
      } else {
        const held = await one(item, all);
        scope = held?.scope ?? (operation.expectedVersion === null ? await creationScope(seen, address, all, state) : WORKSPACE_SCOPE);
        target = held?.target ?? await resolveArtifactFile(seen, artifactLocation(scope, address));
        current = held?.record ?? null;
      }
      if (current === null && operation.expectedVersion !== null && !(await holders(seen, address, all, read)).length) await refuseOthers(item);
      // A create always runs the letter-case check, whatever the location's lookup found, since a case-insensitive file system finds a stored variant there.
      if (operation.expectedVersion === null) checkLetterCase(item, await heldBefore(), checked);
      checkVersion(file, operation.expectedVersion, current);
      if (current === null) {
        checkComponentName(file, scope);
        checkLocationLength(scope, address);
        // A created artifact starts a record of its own: a new requirement is Draft and a new ADR Proposed, a moved one has its written status, and a record a removed file left behind goes.
        const status = await statusOf(scope, address);
        if (hasStatus(address.kind)) setStatus(status.target, file, await createdRecord(address.kind, operation.writtenStatus ?? null, file, operation.bytes ?? Buffer.from(operation.content, "utf8"), operation.bytes === undefined ? operation.content : null));
        else if (status.exists) setStatus(status.target, file, null);
        // A created artifact is a new one, whatever an earlier artifact at its location was, so a sync never merges a change made on that earlier one into it.
        await setIdentity(scope, address, file, newIdentity());
      }
      // A created artifact never shows a comment made on an earlier artifact at its path, such as one a sync brought after another machine removed that artifact.
      const removed = current === null ? await takeComments(scope, address, file) : [];
      // A format migration's apply that creates its target keeps the notes people wrote on the proposed versions it names, and those alone.
      if (current === null) await takeNotes(scope, address, file, operation.keepNotes ?? []);
      // A moved checkout file keeps its exact bytes, which need not be text.
      const next = operation.bytes ?? Buffer.from(operation.content, "utf8");
      state.set(target, stored(next));
      names.set(target, file);
      artifacts.push(counted({ path: file, scope, version: artifactVersion(next), ...requirementWarnings(address.kind, next) }, removed));
      if (hasStatus(address.kind)) mismatches.push({ entry: artifacts.at(-1), file, scope, address, text: operation.content });
      // A format migration run keeps a decided artifact decided: its migrated bytes become the accepted version, attributed to the run.
      if (operation.acceptedFrom && hasStatus(address.kind)) {
        const status = await statusOf(scope, address);
        if (["Approved", "Accepted"].includes(status.record.status)) {
          await keepAccepted(file, next);
          setStatus(status.target, file, withAcceptedVersion(status.record, artifactVersion(next), { event: "migrated", migration: operation.acceptedFrom.migration, at: operation.acceptedFrom.at }));
        }
      }
      // The move of a checkout's files keeps their bytes as they are, so only a write that brings content of its own is checked.
      if (operation.bytes === undefined) noteFormatted(file, scope, address);
      continue;
    }
    // A ship names the scope of each ADR it accepts, which may be another repository's, so the ADR is found there alone.
    const source = operation.op === "move_scope" ? await moveSource(item, await holders(seen, address, scopesFor(seen, address.kind, null), read))
      : ["accept_at_ship", "accept_moved", "retire", "unretire"].includes(operation.op) ? await one(item, [operation.atScope])
      : await one(item, scopesFor(seen, address.kind, given));
    if (!source) {
      await refuseOthers(item);
      if (operation.expectedVersion !== null && operation.expectedVersion !== undefined) checkVersion(file, operation.expectedVersion, null);
      throw notFound(file);
    }
    if (operation.expectedVersion !== undefined) checkVersion(file, operation.expectedVersion, source.record);
    if (operation.op === "edit") {
      const text = applyEdits(file, decode(contentOf(file, source.record), file), operation.edits);
      const next = Buffer.from(text, "utf8");
      tooLarge(file, next.length);
      state.set(source.target, stored(next));
      names.set(source.target, file);
      artifacts.push({ path: file, scope: source.scope, version: artifactVersion(next), ...requirementWarnings(address.kind, next) });
      if (hasStatus(address.kind)) mismatches.push({ entry: artifacts.at(-1), file, scope: source.scope, address, text });
      noteFormatted(file, source.scope, address);
    } else if (operation.op === "remove") {
      state.set(source.target, null);
      const status = await statusOf(source.scope, address);
      if (status.exists) setStatus(status.target, file, null);
      await setIdentity(source.scope, address, file, null);
      // A removed artifact has no page that could show its comments, so they go with it, and the result counts them for the agent.
      artifacts.push(counted({ path: file, scope: source.scope, removed: true }, await takeComments(source.scope, address, file)));
      await takeNotes(source.scope, address, file);
    } else if (operation.op === "ask_approval") {
      const status = await statusOf(source.scope, address);
      if (item.shipped && !realizes(item.shipped, file, contentOf(file, source.record))) {
        throw fail("validation_failed", `${file} cites none of the requirement files of the shipped initiative ${item.shipped.initiative}, and no slice.md of its plan links it, so nothing shows that the initiative realized it; nothing changed.`);
      }
      const warned = requirementWarnings(address.kind, contentOf(file, source.record));
      const context = approvalContext(operation.context, item.citing, warned.warnings ?? []);
      const asked = askApproval(address.kind, file, status.record, { status: operation.status, question: operation.question, context, version: source.record.version, initiative: operation.initiative, slice: operation.slice, ...(item.shipped ? { shipped: item.shipped } : {}) });
      setStatus(status.target, file, asked.record);
      // Each pending gate the new question replaced ends as an agent's closing that names the newer gate.
      for (const earlier of status.record.pending) ended.push(agentClosing(earlier, supersededReason(asked.gate.id), asked.gate.askedAt));
      artifacts.push({ path: file, scope: source.scope, version: source.record.version, gate: asked.gate.id, ...(item.citing !== undefined ? { citedBy: item.citing } : {}), ...warned });
    } else if (operation.op === "decide") {
      // Design decides a Draft ADR from its options: Prism writes the chosen option as the decision and keeps every other one as an alternative.
      const status = await statusOf(source.scope, address);
      if (status.record.status !== DRAFT_STATUS) throw fail("not_draft", `${file} is ${status.record.status}, not Draft, so it has no options to decide; nothing changed.`, { status: status.record.status });
      const current = decode(contentOf(file, source.record), file);
      const checked = inspectArtifact("adr", current, { context: { status: status.record.status } });
      if (!checked.conforms) {
        const artifacts = [{ path: file, scope: source.scope, type: "adr", findings: checked.findings }];
        throw fail("artifact_nonconforming", `${file} in scope ${scopeText(source.scope)} breaks ${[...new Set(checked.findings.map((item: any) => item.rule))].join(", ")}: ${checked.findings.map((item: any) => item.message).join(" ")} Fix the Draft ADR before deciding it; nothing changed.`, { artifacts, findings: checked.findings });
      }
      const at = new Date().toISOString();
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
      // The version the person answered is kept by its hash, as an accepted version is, so the file's page compares a later version with it in a store without history.
      await keepAccepted(file, contentOf(file, source.record));
      let record = answered.record;
      let version = source.record.version;
      if (answered.text !== null) {
        const next = Buffer.from(answered.text, "utf8");
        tooLarge(file, next.length);
        state.set(source.target, stored(next));
        names.set(source.target, file);
        version = artifactVersion(next);
        await keepAccepted(file, next);
        record = withAcceptedVersion(record, version, { event: "accepted", gate: answered.gate.id, at: answered.gate.answer.answeredAt });
      }
      setStatus(status.target, file, record);
      ended.push({ gate: answered.gate, ...reviewAppResolution({ kind: "approval", answer: { choice: answered.gate.answer.choice, note: answered.gate.answer.note }, entry: operation.answer.entry }) });
      artifacts.push({ path: file, scope: source.scope, version, gate: answered.gate });
      if (answered.text !== null) noteFormatted(file, source.scope, address);
    } else if (operation.op === "withdraw_approval") {
      // A withdrawal closes the gate alone: the artifact's bytes, its recorded status, and its accepted version stay as they were.
      const status = await statusOf(source.scope, address);
      const withdrawn = withdrawApproval(status.record, operation.withdrawal);
      setStatus(status.target, file, withdrawn.record);
      ended.push({ gate: withdrawn.gate, ...reviewAppResolution({ kind: "approval", entry: operation.withdrawal.entry }) });
      artifacts.push({ path: file, scope: source.scope, version: source.record.version, gate: withdrawn.gate });
    } else if (operation.op === "accept_at_ship") {
      const status = await statusOf(source.scope, address);
      const accepted = acceptAtShip(status.record, decode(contentOf(file, source.record), file), { ...operation.ship, versionOf: (text: string) => artifactVersion(Buffer.from(text, "utf8")) });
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
      // A person's kill of a work item retires the artifact: its Status: line and its recorded status change together, and the entry keeps what it was so a failed kill can put it back.
      const status = await statusOf(source.scope, address);
      const before = contentOf(file, source.record);
      const next = Buffer.from(rewriteStatusLines(decode(before, file), operation.status, operation.at.slice(0, 10)), "utf8");
      tooLarge(file, next.length);
      state.set(source.target, stored(next));
      names.set(source.target, file);
      setStatus(status.target, file, retiredRecord(status.record, { status: operation.status, item: operation.item, gate: operation.gate, at: operation.at }));
      artifacts.push({ path: file, scope: source.scope, version: artifactVersion(next), status: operation.status, previous: { bytes: before, record: status.record, exists: status.exists } });
    } else if (operation.op === "unretire") {
      // A failed kill puts back an artifact it retired, while the artifact is still as the kill left it.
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
      // Another process may have accepted a version since the read, so only a record that still has none takes the moved bytes.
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
        if ((await read(target)) !== null) throw fail("artifact_exists", `${file} already exists in scope ${scope.label}, so it cannot move there from scope ${source.scope.label}.`, { scope });
        state.set(target, stored(contentOf(file, source.record)));
        names.set(target, file);
        state.set(source.target, null);
        // The status record moves with the artifact, so its recorded status, gates, and accepted version stay its own.
        const from = await statusOf(source.scope, address);
        const to = await statusOf(scope, address);
        if (from.exists) { setStatus(to.target, file, from.record); setStatus(from.target, file, null); }
        else if (to.exists) setStatus(to.target, file, null);
        // The comments move with it too, each with its own file name and its location rewritten, and whatever the new location's folder held before goes, as a create removes it.
        removed = await takeComments(scope, address, file);
        await putComments(scope, address, file, await takeComments(source.scope, address, file));
        await takeNotes(scope, address, file);
        await putNotes(scope, address, file, await takeNotes(source.scope, address, file));
        // The identity moves with it and leaves nothing at the old location, so a sync places a change that another machine made there on the moved artifact.
        const id = await identityHeld(source.scope, address);
        await setIdentity(source.scope, address, file, null);
        await setIdentity(scope, address, file, id);
        // A write or edit earlier in this update is checked where the update leaves the file, so a move after it is no way around the format check.
        for (const entry of formatted) if (entry.file === file && entry.scope.label === source.scope.label) entry.scope = scope;
      }
      artifacts.push(counted({ path: file, scope, version: source.record.version }, removed));
    }
  }
  await checkFormats(seen, formatted, { read, statusOf, formatCheck });
  for (const { entry, scope, address, file, text } of mismatches) {
    if (state.get(await resolveArtifactFile(seen, artifactLocation(scope, address)))?.version !== entry.version) continue;
    const mismatch = statusMismatch(address.kind, file, text, (await statusOf(scope, address)).record);
    if (mismatch) entry.statusMismatch = mismatch;
  }
  // New bytes are written before removals, so a move interrupted midway leaves the artifact in both scopes rather than in neither.
  const changed = [...state].filter(([target, record]) => (record?.version ?? null) !== (original.get(target)?.version ?? null));
  const clearing = [...strays].filter(([target]) => names.has(target));
  for (const [target] of changed) changing.add(target);
  for (const [, stray] of clearing) changing.add(stray);
  await checkLayout(seen, changed.filter(([target, record]) => record !== null && !strays.has(target)), state, names);
  // From here the update changes files, so no folder check of the earlier ones stands for a later look,
  // and every path it changes is checked again first, so a link placed in the store refuses the update before any file changes.
  seen.folderChecks = null;
  // A stray entry where an identity file of this update belongs goes first, as no file of any artifact, after its path is checked again.
  for (const [, stray] of clearing) await resolveAgain(seen, stray);
  for (const [, stray] of clearing) {
    if ((await lstat(stray).catch(() => null))?.isSymbolicLink()) throw fail("invalid_path", "An artifact location in the record store passes through a symbolic link, which Prism does not follow.");
    await removeOwnFiles(stray, { recursive: true, force: true });
    await pruneArtifactFolders(baseFor(seen, stray), stray);
  }
  const writes = writeChecks();
  for (const [target] of changed) await resolveAgain(seen, target, writes);
  // The writes create folders and remove none, so a folder that one write's check found real stands for the later writes; a missing folder is never taken from an earlier look.
  for (const [target, record] of changed.filter(([, record]) => record !== null)) {
    await mkdir(path.dirname(target), { recursive: true });
    await resolveAgain(seen, target, writes);
    await writeAtomically(target, record.bytes);
    if (noteWrites) noteToolCallWrite(target, record.version);
  }
  for (const [target] of changed.filter(([, record]) => record === null)) {
    await removeOwnFiles(target, { force: true });
    await pruneArtifactFolders(baseFor(seen, target), target);
  }
  // A change syncs as a record write does, so it is committed and pushed without a further call; the sync stages artifacts only once this update releases the artifact lock.
  if (changed.length || clearing.length) {
    await markArtifactIndexStale(seen.store.base);
    if (seen.store.sync) scheduleRecordSync(seen.store.base);
  }
  // The approval gates this update ended record their resolutions once their status records are written, an agent's closing as this machine's.
  if (ended.length) {
    const recordedBy = ended.some((item) => item.recordedBy === null) ? await agentRecorder(seen.root) : null;
    await recordApprovalResolutions(seen.root, ended.map((item) => (item.recordedBy === null ? { ...item, recordedBy } : item)));
  }
  return { artifacts, files: changed.map(([target]) => path.relative(seen.store.base, target).split(path.sep).join("/")) };
}

const FORMAT_TYPES: Readonly<Record<string, string>> = Object.freeze({ requirements: "requirements", adrs: "adr", glossary: "glossary" });
const scopeText = (scope: any) => `${scope.label}`;

/**
 * Refuse an update whose writes leave a requirement, ADR, or glossary that breaks its current format, before anything changes:
 * each is checked as check_artifacts would check it, with the recorded status the update leaves and glossary sources read as the update leaves them.
 * A format migration's apply checks its content with unknown values aside and its own migration as applied, as its proposal was checked.
 */
async function checkFormats(seen: any, formatted: any[], { read, statusOf, formatCheck }: { read: any; statusOf: any; formatCheck: any }) {
  if (!formatted.length) return;
  const { checkArtifactContent, storeSourceLookup } = await import("./artifact-check.mjs");
  let applied: Set<string> | null = null;
  let everyScope: Promise<any[]> | null = null;
  const recordedStatus = async (scope: any, address: any) => hasStatus(address.kind) ? (await statusOf(scope, address)).record?.status ?? null : null;
  // The copies of a glossary source in every scope of the store, as this update leaves them.
  const copiesOf = async (file: string) => {
    const address = normalizeArtifactPath(file) === file ? artifactAddress(seen.kinds, file) : null;
    if (!address || !hasStatus(address.kind) || address.rest === "" || malformedArtifactName(address) !== null) return [];
    everyScope ??= storeScopes(seen);
    const found: any[] = [];
    for (const { scope, record } of await holders(seen, address, (await everyScope).filter((scope: any) => kindInScope(address.kind, scope)), read)) {
      found.push({ scope, bytes: record.bytes, status: await recordedStatus(scope, address) });
    }
    return found;
  };
  const refused: any[] = [];
  const seenKeys = new Set();
  for (const { file, scope, address } of formatted) {
    const key = `${scope.label}\0${file}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const record = await read(await resolveArtifactFile(seen, artifactLocation(scope, address)));
    if (record === null || record.bytes === null) continue;
    const type = FORMAT_TYPES[address.kind];
    if (type === "glossary" && applied === null) {
      const { appliedMigrationIds } = await import("./format-migrations.mjs");
      applied = (await appliedMigrationIds(seen.root)) as Set<string>;
    }
    const result = await checkArtifactContent({
      path: file, type, bytes: record.bytes, status: await recordedStatus(scope, address),
      lookup: type === "glossary" ? storeSourceLookup(scope, copiesOf) : null,
      appliedMigration: (id: string) => formatCheck.appliedMigration?.(id) === true || applied?.has(id) === true,
      unknownAside: formatCheck.unknownAside === true
    });
    if (!result.conforms) refused.push({ path: file, scope, type, findings: result.findings });
  }
  if (!refused.length) return;
  const lines = refused.map((artifact: any) => `${artifact.path} in scope ${scopeText(artifact.scope)} breaks ${[...new Set(artifact.findings.map((finding: any) => finding.rule))].join(", ")}: ${artifact.findings.map((finding: any) => finding.message).join(" ")}`);
  throw fail("artifact_nonconforming", `The update would leave ${refused.length === 1 ? "an artifact that breaks its format" : "artifacts that break their formats"}, so nothing changed: ${lines.join(" ")} Write content that follows the format reference, or report a break the check does not see with report_format_finding.`, { artifacts: refused });
}

/**
 * What a store holds at the identity path of a location: { record, stray }, with record the identity file as a stored record, { bytes: null, version: "held" } for a file too large to be one, or null,
 * and stray the path of an entry that stands in the way of an identity file there, a folder or other entry at the path, or a file or other entry in place of a folder above it, or null.
 * No link is followed: a link at or above the path is refused, as at every other store path.
 */
async function identityEntry(seen: any, location: any) {
  const names = location.split("/");
  let current = seen.store.base;
  const checked = seen.folderChecks?.folders ?? null;
  for (const [index, name] of [ARTIFACT_IDENTITY, ...names].entries()) {
    current = path.join(current, name);
    if (index < names.length && checked?.has(current)) continue;
    const info = await lstat(current).catch((error) => { if (["ENOENT", "ENOTDIR"].includes(error.code)) return null; throw error; });
    if (info === null) break;
    if (info.isSymbolicLink()) throw fail("invalid_path", "An artifact location in the record store passes through a symbolic link, which Prism does not follow.");
    if (index < names.length) {
      if (info.isDirectory()) { checked?.add(current); continue; }
      return { record: null, stray: current };
    }
    if (!info.isFile()) return { record: null, stray: current };
  }
  const target = await resolveStatusFile(seen, `${ARTIFACT_IDENTITY}/${location}`);
  const info = await lstat(target).catch(() => null);
  if (!info?.isFile()) return { record: null, stray: null };
  const bytes = info.size <= IDENTITY_FILE_MAX ? await readFile(target).catch(() => null) : null;
  return { record: bytes === null ? { bytes: null, version: "held" } : stored(bytes), stray: null };
}

/**
 * The identity of every artifact the store holds, as Map(location, id), read from the store's whole tree as a sync reads it:
 * each location below artifacts/ that holds a regular file takes the id its identity file holds, else the one its location gives, and no two locations keep one id.
 * Links are never followed, and a file too large to be an identity is never read.
 */
async function storeIdentities(seen: any) {
  const locations: any[] = [];
  const visit = async (relative: string) => {
    let entries;
    try { entries = await readdir(relative === "" ? seen.base : path.join(seen.base, ...relative.split("/")), { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile() && child.split("/").every(wellFormedName)) locations.push(child);
    }
  };
  await visit("");
  const written = new Map();
  for (const location of locations) {
    const target = path.join(seen.store.base, ARTIFACT_IDENTITY, ...location.split("/"));
    const info = await lstat(target).catch(() => null);
    const id = info?.isFile() && info.size <= IDENTITY_FILE_MAX ? identityOf(await readFile(target).catch(() => null)) : null;
    if (id !== null) written.set(location, id);
  }
  return uniqueIdentities(locations, written);
}

// A new artifact without a scope takes the scope that holds its nearest folder below the kind folder, when exactly one seen scope holds that folder, else the workspace scope.
async function creationScope(seen: any, address: any, scopes: any, state: any) {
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

// Prism's own plan files, views, and review pages reach the store through the functions below, which take the same checks and lock as the artifact tools.

/** A project-relative path of a project with a store, checked as an artifact address; a malformed name is refused with artifact_name_invalid. */
async function ownArtifact(projectRoot: string, file: string) {
  const { config, kinds } = await configuration(projectRoot);
  const normalized = normalizeArtifactPath(file);
  const address = normalized === null || normalized === "" ? null : artifactAddress(kinds, normalized);
  if (!address || address.rest === "") throw notAnArtifact(file);
  checkName(file, address);
  return { config, kinds, file: normalized!, address };
}

// Every view that Prism generates from a record carries this notice, as generatedNotice in projection.mjs writes it.
const GENERATED_VIEW = Buffer.from("This file is a generated view of ");
const generatedView = (record: any) => record?.bytes != null && record.bytes.includes(GENERATED_VIEW);

// Whether a store folder holds an artifact that is no generated view, such as a slice.md, looking no further than the first one.
async function authoredFolder(target: string) {
  let entries;
  try { entries = await readdir(target, { withFileTypes: true }); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return false; throw error; }
  for (const entry of entries) {
    if (!wellFormedName(entry.name)) continue;
    const child = path.join(target, entry.name);
    if (entry.isDirectory() && await authoredFolder(child)) return true;
    if (entry.isFile() && !generatedView(await readStored(child).catch(() => null))) return true;
  }
  return false;
}

/**
 * The scope that a file Prism writes itself belongs in: the scope that holds its nearest folder below the kind folder, when exactly one seen scope holds that folder
 * with an artifact that is no generated view, else the workspace scope; a folder that holds only Prism's views, such as initiative.md, decides nothing.
 */
async function ownScope(seen: any, address: any, scopes: any) {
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

// The scope input of an update_artifact operation that names a scope.
const scopeFieldsOf = (scope: any) => scope.kind === "component" ? { scope: "component", component: scope.component } : { scope: scope.kind };

/**
 * The stored artifact at a project-relative path as { path, scope, bytes, version, modifiedAt }, or null when no seen scope holds it.
 * Two seen scopes that hold the path are refused with artifact_ambiguous, as a read without scope is.
 */
export async function readStoreArtifact(projectRoot: string, file: string) {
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

/**
 * What the review browser shows of a stored artifact at a project-relative path, or null when no seen scope holds it:
 * { path, scope, bytes, version, modifiedAt, accepted, changed, comments, totalComments, nextCommentOffset }, where accepted is { version, content } of the bytes a person last accepted,
 * with content null when the store lacks those bytes, or null when none was accepted, changed whether the bytes differ from them,
 * and comments one page of the artifact's comments, oldest first, from the 1-based commentOffset, with their total and the offset of the next page, as get_artifact returns them.
 * Two seen scopes that hold the path are refused with artifact_ambiguous, as a read without scope is.
 */
export async function reviewStoreArtifact(projectRoot: string, file: string, { commentOffset = 1, noteOffset = 1 } = {}) {
  return refusing(async () => {
    const { file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    const held = await holders(seen, address, scopesFor(seen, address.kind, null));
    if (held.length > 1) throw ambiguous(normalized, held);
    // While a format migration run asks, the page of a file it writes shows the proposed file, also before the file exists.
    const proposal = await proposedFile(projectRoot, normalized, held.length ? { scope: held[0].scope } : {});
    if (proposal) return reviewedProposal(projectRoot, seen, address, normalized, held[0] ?? null, proposal, { commentOffset, noteOffset });
    if (!held.length) return null;
    const [{ scope, target, record }] = held;
    const modifiedAt = (await lstat(target).catch(() => null))?.mtimeMs ?? null;
    const status = await withMovedAcceptance(seen, scope, address, normalized, await statusRecordOf(seen, scope, address), contentOf(normalized, record));
    const { acceptedVersion } = status;
    const acceptedText = acceptedVersion === null ? null : await acceptedBytes(seen, normalized, acceptedVersion).then((bytes) => artifactText(bytes), () => null);
    return {
      path: normalized, scope, bytes: contentOf(normalized, record), version: record.version, modifiedAt,
      accepted: acceptedVersion === null ? null : { version: acceptedVersion, content: acceptedText },
      changed: acceptedVersion !== record.version,
      // The format migration run that recorded the accepted version, so the page says that Prism migrated the file.
      acceptedFrom: statusFields(address.kind, status, record.version).acceptedFrom ?? null,
      baseline: await changeBaseline(seen, scope, address, normalized, status, record, acceptedText),
      approvals: pendingApprovals(status, record),
      ...(await migrationLinks(projectRoot, seen, normalized, scope)),
      ...(await listComments(seen, scope, address, commentOffset)),
      ...(await reviewedNotes(seen, scope, address, normalized, record, noteOffset))
    };
  });
}

/**
 * What a store artifact's page shows of the format migrations that wrote it or moved its text out: sources, the files it was made from as migrationSources lists them,
 * each with its location below artifacts/, or null for a checkout file, and sourceOf, the leftovers and removal question of a migration whose source it is, as sourceQuestions answers, or null.
 */
async function migrationLinks(projectRoot: string, seen: any, name: string, scope: any) {
  const located = (entry: any) => {
    const address = entry.scope ? artifactAddress(seen.kinds, entry.path) : null;
    return { ...entry, location: address ? artifactLocation(entry.scope, address) : null };
  };
  const [sources, sourceOf] = await Promise.all([
    migrationSources(projectRoot, name, { scope }).catch(() => []),
    sourceQuestions(projectRoot, name, { scope }).catch(() => null)
  ]);
  return { sources: sources.map(located), sourceOf: sourceOf ? { ...sourceOf, targets: sourceOf.targets.map(located) } : null };
}

/**
 * What the review browser shows of a file that an asking format migration run proposes, as reviewStoreArtifact answers for a stored one:
 * the proposed text with its version, blocks, and notes in place of the stored ones, compared with the source as the migration read it,
 * and proposed { run, migration, version, proposedAt, source, points, open }; the stored artifact, when the target holds one, keeps its acceptance and comments.
 */
async function reviewedProposal(projectRoot: string, seen: any, address: any, name: string, stored: any, proposal: any, { commentOffset, noteOffset }: { commentOffset: number; noteOffset: number }) {
  const scope = stored?.scope ?? seen.all.find((candidate: any) => candidate.label === proposal.target.scope?.label) ?? scopesFor(seen, address.kind, null)[0];
  const bytes = Buffer.from(proposal.content, "utf8");
  const record = { version: proposal.version };
  let acceptance: any = { accepted: null, changed: true, acceptedFrom: null };
  let modifiedAt = null;
  if (stored) {
    modifiedAt = (await lstat(stored.target).catch(() => null))?.mtimeMs ?? null;
    const status = await withMovedAcceptance(seen, scope, address, name, await statusRecordOf(seen, scope, address), contentOf(name, stored.record));
    const { acceptedVersion } = status;
    const acceptedText = acceptedVersion === null ? null : await acceptedBytes(seen, name, acceptedVersion).then((kept) => artifactText(kept), () => null);
    acceptance = {
      accepted: acceptedVersion === null ? null : { version: acceptedVersion, content: acceptedText },
      changed: acceptedVersion !== proposal.version,
      acceptedFrom: statusFields(address.kind, status, stored.record.version).acceptedFrom ?? null
    };
  }
  // The proposed file compares with its source as the migration read it, which the run keeps; a run that kept no source text compares with nothing it can show.
  const held = typeof proposal.sourceText === "string";
  const baseline = { kind: "source", version: held ? proposal.sourceVersion : null, content: held ? proposal.sourceText : null, at: proposal.proposedAt, by: null, gate: null, held, source: proposal.source };
  const { content: _content, sourceText: _sourceText, sourceVersion: _sourceVersion, target: _target, ...proposed } = proposal;
  return {
    path: name, scope, bytes, version: proposal.version, modifiedAt, ...acceptance, baseline, approvals: [], proposed,
    ...(await migrationLinks(projectRoot, seen, name, scope)),
    ...(stored ? await listComments(seen, scope, address, commentOffset) : { comments: [], totalComments: 0, nextCommentOffset: null }),
    ...(await listNotes(seen, scope, address, { name, content: proposal.content, version: record.version }, noteOffset, { first: 1, last: Infinity }, { whole: true }))
  };
}

const NO_BASELINE = Object.freeze({ kind: "none", version: null, content: null, at: null, by: null, gate: null, held: false });

/**
 * The version a reader last decided on, which the review app compares an artifact with: { kind, version, content, at, by, gate, held }.
 * kind is accepted while the artifact has an accepted version, otherwise answered while a person answered an approval gate or a question note's gate of it on some version,
 * the one answered last by answer time, with its choice and note, otherwise none, whose other fields are null.
 * content is the version's text, held whether the record store still holds it: the accepted or answered bytes kept by their hash, the store's history, or the current bytes when they are that version.
 */
async function changeBaseline(seen: any, scope: any, address: any, name: string, status: any, record: any, acceptedText: string | null) {
  const current = Buffer.from(contentOf(name, record)).toString("utf8");
  const textOf = async (version: string) => {
    if (version === record.version) return current;
    const kept = await acceptedBytes(seen, name, version).then((bytes) => artifactText(bytes), () => null);
    return kept ?? await historyText(seen, scope, address, version).catch(() => null);
  };
  if (status.acceptedVersion !== null) {
    const content = acceptedText ?? await textOf(status.acceptedVersion);
    const { at, by } = acceptanceOf(status)!;
    return { kind: "accepted", version: status.acceptedVersion, content, at, by, gate: null, held: content !== null };
  }
  const approval = lastAnsweredApproval(status);
  const question = await lastAnsweredQuestion(seen, scope, address).catch(() => null);
  const answered = approval && question ? (question.at > approval.at ? { ...question, choice: "answered" } : approval) : approval ?? (question ? { ...question, choice: "answered" } : null);
  if (!answered) return { ...NO_BASELINE };
  const content = await textOf(answered.version);
  return { kind: "answered", version: answered.version, content, at: answered.at, by: answered.by, gate: answered.gate, held: content !== null, choice: answered.choice, note: answered.note };
}

/** The pending approval gates of an artifact as its page offers them: { id, status, question, context, askedAt, version, changed }, changed whether the artifact changed since the gate asked. */
function pendingApprovals(status: any, record: any) {
  return status.pending.map((gate: any) => ({ id: gate.id, status: gate.status, question: gate.question, context: gate.context ?? null, askedAt: gate.askedAt ?? null, version: gate.version, changed: gate.version !== record.version }));
}

/**
 * The notes and blocks that the review app shows of the version it reads whole: a page of notes from noteOffset as get_artifact returns them, and every block of the version,
 * each block and each note's written block with its text and shown whatever its size, so the page shows the text a changed or gone note was written on.
 */
async function reviewedNotes(seen: any, scope: any, address: any, name: string, record: any, noteOffset: number) {
  const content = Buffer.from(contentOf(name, record)).toString("utf8");
  return listNotes(seen, scope, address, { name, content, version: record.version }, noteOffset, { first: 1, last: Infinity }, { whole: true });
}

// The scope that a scope label names among the scopes a checkout sees, or null.
const labeledScope = (seen: any, label: string) => seen.scopes.find((scope: any) => scope.label === label) ?? null;

/**
 * Every scope's artifacts in the store of a checkout, or of a folder that stands for a store without one, from the store's artifact index:
 * { indexedAt, held, scopes, entries }, where held says whether the store holds an artifacts/ folder, scopes lists every scope the store holds by label,
 * and entries lists { location, scope, kind, rest, path } by location, path being the checkout's path of the artifact or null when its configuration gives the kind none,
 * with status, the recorded status, for a requirement or ADR; repository names the checkout's own repository, or null for a store read without a checkout.
 */
export async function workspaceArtifacts(projectRoot: string) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    const index = await artifactIndex(seen, seen.all);
    const held = (await lstat(seen.base).catch(() => null))?.isDirectory() === true;
    const entries = index.entries.map((entry) => ({ location: entry.location, scope: entry.scope, kind: entry.kind, rest: entry.rest, path: checkoutPath(seen.kinds, entry), ...(hasStatus(entry.kind) ? { status: entry.status } : {}) }))
      .sort((left, right) => left.location < right.location ? -1 : left.location > right.location ? 1 : 0);
    return { indexedAt: index.indexedAt, held, scopes: seen.all, entries, repository: seen.repository ?? null };
  });
}

// The artifact at a location below artifacts/ of a scope the store holds, as { scope, address, target, record }, or null when the location names no stored artifact.
async function atLocation(seen: any, location: any) {
  const placed = await placeAt(seen, location);
  return placed?.record ? { ...placed, record: placed.record } : null;
}

// The scope, address, and file of a location below artifacts/ of a seen scope, with record null when the store holds no artifact there, or null for a malformed location or an unseen scope.
async function placeAt(seen: any, location: any) {
  const found = typeof location === "string" ? locationArtifact(location) : null;
  if (!found || location.split("/").some((name: string) => !wellFormedName(name))) return null;
  const scope = seen.all.find((candidate: any) => candidate.label === found.scope.label);
  if (!scope) return null;
  const address = { kind: found.kind, rest: found.rest };
  const target = await resolveArtifactFile(seen, location);
  return { scope, address, target, record: await readStored(target, seen.base) };
}

/**
 * The proposed file that the page of an artifact in a scope shows while a format migration run asks, as proposedFile answers, or null:
 * a held artifact shows the proposal of a migration that writes it in its scope, and a file the store does not hold yet the one that reviewStoreArtifact places in that scope.
 */
async function proposalIn(projectRoot: string, seen: any, scope: any, address: any, held: boolean) {
  const file = checkoutPath(seen.kinds, address);
  if (file === null) return null;
  const proposal = await proposedFile(projectRoot, file, held ? { scope } : {}).catch(() => null);
  if (!proposal || held) return proposal;
  const placed = seen.all.find((candidate: any) => candidate.label === proposal.target.scope?.label) ?? scopesFor(seen, address.kind, null)[0];
  return placed?.label === scope.label ? proposal : null;
}

/**
 * What the review browser shows of the stored artifact at a location below artifacts/ of any scope the store holds, or null when none is there:
 * { location, path, scope, kind, bytes, version, modifiedAt, accepted, changed, comments, totalComments, nextCommentOffset } as reviewStoreArtifact gives it,
 * with path the checkout's path of the artifact or null.
 */
export async function reviewStoreArtifactAt(projectRoot: string, location: any, { commentOffset = 1, noteOffset = 1 } = {}) {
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
      location, path: file, scope, kind: address.kind, bytes: contentOf(file ?? location, record), version: record.version, modifiedAt,
      accepted: acceptedVersion === null ? null : { version: acceptedVersion, content: acceptedText },
      changed: acceptedVersion !== record.version,
      acceptedFrom: statusFields(address.kind, status, record.version).acceptedFrom ?? null,
      baseline: await changeBaseline(seen, scope, address, file ?? location, status, record, acceptedText),
      approvals: pendingApprovals(status, record),
      ...(await listComments(seen, scope, address, commentOffset)),
      ...(await reviewedNotes(seen, scope, address, file ?? location, record, noteOffset))
    };
  });
}

/** The bytes and scope of the stored artifact at a location below artifacts/ of any scope the store holds, as { location, scope, bytes }, or null when none is there. */
export async function readStoreArtifactAt(projectRoot: string, location: any) {
  return refusing(async () => {
    const held = await atLocation(await seenScopes(projectRoot), location);
    return held ? { location, scope: held.scope, bytes: contentOf(location, held.record) } : null;
  });
}

// The location below artifacts/ that a scope label and a location below that scope's folder name, or null when no scope the store holds has the label.
const belowScope = (seen: any, label: string, rest: any) => {
  const scope = seen.all.find((candidate: any) => candidate.label === label);
  if (!scope) return null;
  const folder = scopeFolder(scope);
  return folder === "" ? rest : `${folder}/${rest}`;
};

/**
 * The store artifact that a scope label and a project-relative path name, as the review app's comment target names it: { path, scope, kind, version },
 * or null when the project names no store, the path is no artifact path, or the labeled scope is not seen or holds no file there.
 * An unavailable store or a refused repository name is refused with the store's own refusal, as a read is.
 */
export async function storeArtifactTarget(projectRoot: string, label: string, file: string) {
  return refusing(async () => {
    // A workspace's page names an artifact of any scope the store holds by its location below that scope's folder, such as requirements/billing.md.
    if (typeof file === "string" && normalizeArtifactPath(file) === file) {
      const seen = await seenScopes(projectRoot).catch((error) => { if (error?.code === "store_not_configured") return null; throw error; });
      const location = seen && belowScope(seen, label, file);
      const placed = location && await placeAt(seen, location);
      // The location names its own scope, so a target names it only under that scope's label, and an artifact has one comment target.
      // While a format migration run proposes the file, its version is the proposed one, which a note on its page is written on.
      if (placed && placed.scope.label === label) {
        const proposal = await proposalIn(projectRoot, seen, placed.scope, placed.address, placed.record !== null);
        if (placed.record || proposal) return { path: checkoutPath(seen.kinds, placed.address), location, scope: placed.scope, kind: placed.address.kind, version: proposal?.version ?? placed.record!.version };
      }
    }
    let checked;
    try { checked = await ownArtifact(projectRoot, file); }
    catch (error) { if (["store_not_configured", "not_an_artifact", "artifact_name_invalid"].includes(error?.code)) return null; throw error; }
    if (checked.file !== file) return null;
    const seen = await seenScopes(projectRoot);
    const scope = labeledScope(seen, label);
    if (!scope || !kindInScope(checked.address.kind, scope)) return null;
    const [held] = await holders(seen, checked.address, [scope]);
    const proposal = await proposalIn(projectRoot, seen, scope, checked.address, Boolean(held));
    return held || proposal ? { path: checked.file, location: artifactLocation(scope, checked.address), scope, kind: checked.address.kind, version: proposal?.version ?? held.record.version } : null;
  });
}

/**
 * Store a person's comment on the artifact that a scope label and a project-relative path name, under the store's artifact lock: { path, label, version, line, text, author, entry },
 * where version is the version the comment was made on and entry the review app's history entry that applies it.
 * It is refused with artifact_not_found when no seen scope with that label holds the artifact, and with version_conflict and data.version when its bytes are another version now.
 * Returns the comment as a reader gets it.
 */
export async function commentOnArtifact(projectRoot: string, { path: file, location = null, label, version: expected, line, text, author, entry }: { path: any; location?: any; label: string; version: any; line: string; text: string; author: any; entry: any }) {
  return refusing(async () => {
    // An artifact named by its location below artifacts/ takes comments in whichever scope the store holds it, as a person may comment on any scope's artifact.
    if (location !== null) {
      const seen = await seenScopes(projectRoot);
      return withArtifactStoreLock(seen, async () => {
        const held = await atLocation(seen, location);
        if (!held || held.scope.label !== label) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
        if (held.record.version !== expected) throw fail("version_conflict", `${location} changed since the page read it.`, { version: held.record.version });
        return addComment(seen, held.scope, held.address, { version: expected, line, text, author, entry });
      });
    }
    const { file: normalized, address } = await ownArtifact(projectRoot, file);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const scope = labeledScope(seen, label);
      const [held] = scope ? await holders(seen, address, [scope]) : [];
      if (!held) throw notFound(normalized);
      if (held.record.version !== expected) throw fail("version_conflict", `${normalized} changed since the page read it.`, { version: held.record.version });
      return addComment(seen, scope, address, { version: expected, line, text, author, entry });
    });
  });
}

/**
 * The note that the review app's note target names, note:<scope label>:<location below the scope's folder>#<note id>, as { path, location, scope, kind, version, note, revision },
 * with note as get_artifact returns it and revision the name of its newest change file; null when no scope with that label holds the artifact or the artifact holds no such note.
 */
export async function storeNoteTarget(projectRoot: string, label: string, below: string, id: string) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot).catch((error) => { if (error?.code === "store_not_configured") return null; throw error; });
    const location = seen && belowScope(seen, label, below);
    const held = location && await placeAt(seen, location);
    if (!held || held.scope.label !== label) return null;
    // While a format migration run proposes the file, its notes are read on the proposed version, as applyPersonNote changes them, also before the file exists.
    const proposal = await proposalIn(projectRoot, seen, held.scope, held.address, held.record !== null);
    if (!held.record && !proposal) return null;
    const name = checkoutPath(seen.kinds, held.address) ?? location;
    const artifact = proposal ? { name, content: proposal.content, version: proposal.version } : { name, content: Buffer.from(contentOf(name, held.record!)).toString("utf8"), version: held.record!.version };
    const found = await noteOf(seen, held.scope, held.address, artifact, id);
    return found ? { path: checkoutPath(seen.kinds, held.address), location, scope: held.scope, kind: held.address.kind, version: artifact.version, ...found } : null;
  });
}

/**
 * Apply one person's note change from the review app to the artifact at a location below artifacts/ under the store's artifact lock, as update_notes applies an agent's, as author:
 * a place operation against version, refused with version_conflict and data.version when the artifact is another version now,
 * or a reply, edit, or set_state against revision, the newest change file of its note that the page read, refused with note_changed and data.revision when the note changed since.
 * routes says where the change goes for each session it reaches, stored with the change under the same lock.
 * Returns { results, notes } as update_notes does.
 */
export async function applyPersonNote(projectRoot: string, { location, label, version = null, revision = null, operation, author, itemExists, routes }: { location: string; label: string; version?: string | null; revision?: string | null; operation: any; author: any; itemExists: (id: string) => Promise<boolean>; routes: Map<string, DeliveryRoute> }) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const held = await placeAt(seen, location);
      // While a format migration run proposes the file, a note is written on the proposed text and its version, which the page shows, also before the file exists,
      // so it is a note of the migrated artifact from the start and places by its block's text once the migration applies.
      const proposal = held && held.scope.label === label ? await proposalIn(projectRoot, seen, held.scope, held.address, held.record !== null) : null;
      if (!held || held.scope.label !== label || (!held.record && !proposal)) throw fail("artifact_not_found", `No scope of the record store holds the artifact at ${location}.`);
      const name = checkoutPath(seen.kinds, held.address) ?? location;
      const artifact = proposal ? { name, content: proposal.content, version: proposal.version } : { name, content: decode(contentOf(name, held.record!), name), version: held.record!.version };
      if (version !== null && artifact.version !== version) throw fail("version_conflict", `${name} changed since the page read it.`, { version: artifact.version });
      if (operation.note !== undefined) {
        const current = await noteOf(seen, held.scope, held.address, artifact, operation.note);
        if (!current) throw fail("note_unknown", `${name} holds no note ${JSON.stringify(operation.note)}.`);
        if (current.revision !== revision) throw fail("note_changed", `The note ${operation.note} changed since the page read it.`, { revision: current.revision });
      }
      const { results, notes, changes, sent } = await applyNoteOperations(seen, held.scope, held.address, artifact, [operation], { author, itemExists, places: true, routes });
      const [change] = changes!;
      const file = checkoutPath(seen.kinds, held.address);
      // The sessions that the change was sent to, for the review app that applied it to continue.
      return { results, notes, applied: noteChangeEntry({ note: change.note, name: change.name, change: change.value }, { path: file, scope: held.scope, location }), deliveries: { location, path: file, sent: sent ?? [] } };
    });
  });
}

const NOTE_CHANGE_ACTIONS: Record<string, (change: any) => string> = {
  note: () => "note.write", reply: () => "note.reply", edit: () => "note.edit", state: (change) => change.state === "addressed" ? "note.address" : "note.reopen",
  answer: (change) => change.withdrawn ? "gate.withdraw" : "gate.answer"
};
// What each change kind changed, as the review app's note action records it as after.
const NOTE_CHANGE_AFTER: Record<string, (change: any) => any> = {
  note: (change) => ({ version: change.version, block: change.block.index, words: change.words, text: change.text, mentions: change.mentions }),
  reply: (change) => ({ text: change.text, mentions: change.mentions }),
  edit: (change) => ({ reply: change.reply, text: change.text, mentions: change.mentions }),
  state: (change) => ({ state: change.state }),
  answer: (change) => change.withdrawn ? "withdrawn" : { choice: change.choice, note: change.note }
};

/**
 * The review app's history entry of one person's change to a note, derived from the change's file alone, so the page that applied it, a reload, another checkout, and another machine after a store sync list the same entry:
 * its id from the note and the file's name, its action from the change's kind, its target the artifact for a new note and the note for any other change, and by the person the file names, whose host stands where a checkout would.
 * The artifact is { path, scope, location }, path being the checkout's path or null; the entry names it as { path, scope }.
 */
function noteChangeEntry({ note, name, change }: { note: string; name: string; change: any }, { path: file, scope, location }: { path: string | null; scope: any; location: string }) {
  const folder = scopeFolder(scope);
  const below = folder === "" ? location : location.slice(folder.length + 1);
  const author = change.kind === "state" || change.kind === "answer" ? change.by : change.author;
  return {
    id: noteChangeId(note, name),
    action: NOTE_CHANGE_ACTIONS[change.kind](change),
    target: change.kind === "note" ? `artifact:${scope.label}:${file ?? below}` : change.kind === "answer" ? `note-gate:${scope.label}:${below}#${change.gate}` : `note:${scope.label}:${below}#${note}`,
    before: null,
    after: NOTE_CHANGE_AFTER[change.kind](change),
    at: change.at,
    by: { name: author.name, email: null, checkout: null, host: author.host },
    via: "review-app",
    initiative: null,
    artifact: { path: file, scope }
  };
}

/**
 * Apply update_notes operations to the artifact a project-relative path names, under the store's artifact lock, as author: { results, notes }.
 * itemExists tells whether the roadmap holds an entry that a mention names.
 */
export async function updateNotes(input: any, { author, itemExists }: { author: any; itemExists: (id: string) => Promise<boolean> }) {
  return refusing(async () => {
    assertInput(UPDATE_NOTES_CALL, input);
    const { config, file, address } = await ownArtifact(input.projectRoot, input.path);
    const given = scopeInput(config, input);
    checkKindScope(address.kind, given);
    const seen = await seenScopes(input.projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const candidates = (given ? [scopeOf(seen, given)] : seen.all).filter((scope: any) => kindInScope(address.kind, scope));
      const held = await holders(seen, address, candidates);
      if (held.length > 1) throw ambiguous(file, held);
      let scope, artifact;
      if (held.length) {
        const [{ scope: holder, record }] = held;
        scope = holder;
        artifact = { name: file, content: decode(contentOf(file, record), file), version: record.version };
      } else {
        // A file the store does not hold yet takes notes on its proposed version while a format migration run proposes it, as the review app writes them on its page.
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
      // The session that wrote is recorded as the asker of its notes, so the review app that a person's reply to it reaches can tell how to continue it.
      if (author?.type === "agent") {
        const { recordNoteSession } = await import("./note-deliveries.mjs");
        await recordNoteSession(input.projectRoot, author.session, { workItem: typeof author.workItem === "string" ? author.workItem : null });
      }
      // Each question's gate records the calling session as its asker, as every gate does, under the note-gate target that its answer and continuations name.
      const asked = applied.results.filter((result: any) => typeof result.gate === "string");
      if (asked.length) {
        const askOps = input.operations.filter((op: any) => op?.op === "ask");
        const { recordGateAskers } = await import("./gate-askers.mjs");
        const location = artifactLocation(scope, address);
        await recordGateAskers(input.projectRoot, asked.map((result: any, index: number) => {
          const raw = askOps[index]?.addressedTo;
          return {
            gate: result.gate,
            named: initiative,
            target: noteGateTarget(scope, location, result.gate),
            ...(raw !== undefined ? { addressedTo: parseAddressedTo(raw) } : {})
          };
        }));
      }
      return applied;
    });
  });
}

/** The review app's target of a question gate: note-gate:<scope label>:<location below the scope's folder>#<gate id>. */
export function noteGateTarget(scope: any, location: string, gate: string) {
  const folder = scopeFolder(scope);
  return `note-gate:${scope.label}:${folder === "" ? location : location.slice(folder.length + 1)}#${gate}`;
}

// A question gate's block as a card shows it: the block's text a reader sees, or null for a block too large to return.
const questionBlock = (block: any) => block ? { index: block.index, kind: block.kind, text: block.shown ?? null } : null;

/**
 * Every question gate on the store artifacts the checkout sees, as { ...gate, note, version, block, words, state, revision, target, artifact: { path, location, scope, kind, title } },
 * with gate as a note read returns it, block { index, kind, text } the block it was asked at as a reader sees it, and target its note-gate target.
 * pending lists the gates without an answer; answered lists those answered at most 7 days ago, newest answer first, for their continuations,
 * or with older those answered more than 7 days ago, which Attention lists apart when no session took their answers.
 */
export async function questionGates(projectRoot: string, { answered = false, older = false, now = Date.now() }: { answered?: boolean; older?: boolean; now?: number } = {}) {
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
      const stored = await readStored(entry.target).catch(() => null);
      for (const item of found) {
        const kept = answered
          ? item.gate.status === "answered" && (now - (Date.parse(item.gate.answer.answeredAt) || 0) <= ANSWERED_APPROVAL_KEPT_MS) !== older
          : item.gate.status === "pending";
        if (!kept) continue;
        gates.push({
          ...item.gate, note: item.note, version: item.version, block: questionBlock(item.block), words: item.words, state: item.state, revision: item.revision,
          target: noteGateTarget(entry.scope, location, item.gate.id),
          artifact: { path: entry.path, location, scope: entry.scope, kind: entry.kind, title: documentTitle(stored) }
        });
      }
    }
    if (answered) gates.sort((left: any, right: any) => (Date.parse(right.answer.answeredAt) || 0) - (Date.parse(left.answer.answeredAt) || 0));
    return gates;
  });
}

/**
 * The question gate that a note-gate target names, note-gate:<scope label>:<location below the scope's folder>#<gate id>, as
 * { path, location, scope, kind, version, askedVersion, gate, note, block, words, state, revision }, with version the artifact's current version, askedVersion the one the question was asked on, gate as a note read returns it, and revision the name of its note's newest change file;
 * null when no scope with that label holds the artifact or no question of it holds the gate.
 */
export async function storeQuestionTarget(projectRoot: string, label: string, below: string, id: string) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot).catch((error) => { if (error?.code === "store_not_configured") return null; throw error; });
    const location = seen && belowScope(seen, label, below);
    const held = location && await atLocation(seen, location);
    if (!held || held.scope.label !== label) return null;
    const found = (await questionGatesOf(seen, held.scope, held.address)).find((item: any) => item.gate.id === id);
    if (!found) return null;
    const { version: askedVersion, ...rest } = found;
    return { path: checkoutPath(seen.kinds, held.address), location, scope: held.scope, kind: held.address.kind, version: held.record.version, askedVersion, ...rest, block: questionBlock(found.block) };
  });
}

/**
 * Record a person's answer to the question gate that a note-gate target names, or its withdrawal, under the store's artifact lock, as answerQuestionGate records it, by { name, host }:
 * the answer marks the question's note addressed by that person. revision is the newest change file of the question's note that the page read.
 * Returns { note, gate, applied }, with applied the review app's history entry that the answer's file gives every reader.
 */
export async function answerStoreQuestion(projectRoot: string, { label, below, id, choice = null, note = null, withdrawn = false, by, revision = null }: { label: string; below: string; id: string; choice?: string | null; note?: string | null; withdrawn?: boolean; by: any; revision?: string | null }) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const location = belowScope(seen, label, below);
      const held = location && await atLocation(seen, location);
      if (!held || held.scope.label !== label) throw fail("unknown_gate", `No scope of the record store holds the artifact at ${below}.`);
      const answered = await answerQuestionGate(seen, held.scope, held.address, id, { choice, note, withdrawn, by, revision });
      const [change] = answered.changes;
      return { note: answered.note, gate: answered.gate, applied: noteChangeEntry({ note: change.note, name: change.name, change: change.value }, { path: checkoutPath(seen.kinds, held.address), scope: held.scope, location }) };
    });
  });
}

/**
 * The question gates of the store artifact at a project-relative path as a gate wait reads them, each as { id, kind, question, options, status, target, answer?, withdrawn? }:
 * pending ones without an answer, answered ones with it, and withdrawn ones with withdrawn { at, by }; [] when no seen scope holds the path or it is no artifact path.
 */
export async function artifactQuestionGates(projectRoot: string, file: string, scope: any, component: any) {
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
      // Each gate names its note-gate target, under which its asker record and the record of who took its answer live.
      const location = artifactLocation(entry.scope, address);
      for (const { gate } of await questionGatesOf(seen, entry.scope, address)) {
        const { answer, withdrawn, ...rest } = gate;
        gates.push({ ...rest, target: noteGateTarget(entry.scope, location, gate.id), ...(answer ? { answer } : {}), ...(withdrawn ? { withdrawn: { at: withdrawn.at, by: { name: withdrawn.by.name } } } : {}), [GATE_TARGET]: noteGateTarget(entry.scope, location, gate.id) });
      }
    }
    return gates;
  });
}

/** The key under which a question gate that a wait reads carries its note-gate target, which JSON never writes. */
export const GATE_TARGET = Symbol("prism.gateTarget");

// ---- Gates that replies are held for ----

/**
 * The gate that a held reply waits for, by the target that its Goes to names: note-gate:<scope>:<location>#<gate>, approval:<gate>, or gate:<initiative>/<gate>,
 * as { target, question, askedAt, status, answeredAt, documents, asker }, with status pending, answered, or closed for a gate withdrawn, resolved, replaced, or gone,
 * documents the locations below artifacts/ of the store artifacts it names, and asker the holder id of the session that asked it, or null when no record names one.
 * A read that fails throws, so a caller never takes a gate it could not read for a closed one.
 */
export async function heldGate(projectRoot: string, target: string) {
  const closed = { target, question: null as string | null, askedAt: null as string | null, status: "closed", answeredAt: null as string | null, answer: null as string | null, documents: [] as string[], asker: null as string | null };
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
    const asker = (await readGateAsker(projectRoot, { gate: approval[1] })).holder;
    return { target, question: found.gate.question, askedAt: found.gate.askedAt, status: found.gate.answer ? "answered" : "pending", answeredAt: found.gate.answer?.answeredAt ?? null, answer: answerLabel(found.gate), documents: address ? [artifactLocation(found.artifact.scope, address)] : [], asker };
  }
  const initiativeGate = /^gate:([^/]+)\/(.+)$/.exec(target);
  if (!initiativeGate) return closed;
  const { readCoordinationState } = await import("./state.mjs");
  const read = await readCoordinationState({ projectRoot, initiative: initiativeGate[1] });
  const gate = (read.state?.pending ?? []).find((item: any) => item?.id === initiativeGate[2]);
  if (!gate) return closed;
  const documents = [];
  for (const file of Array.isArray(gate.artifacts) ? gate.artifacts : []) {
    const placed = await storeArtifactLocation(projectRoot, file).catch(() => null);
    if (placed) documents.push(placed.location);
  }
  const asker = (await readGateAsker(projectRoot, { initiative: initiativeGate[1], gate: gate.id })).holder;
  return { target, question: gate.question, askedAt: gate.askedAt, status: gate.answer ? "answered" : "pending", answeredAt: gate.answer?.answeredAt ?? null, answer: answerLabel(gate), documents, asker };
}

// A gate's answer as one line: the chosen option's label, or the free answer, and the person's note; null for a gate without an answer.
function answerLabel(gate: any): string | null {
  const answer = gate?.answer;
  if (!answer) return null;
  const choice = answer.choice === null || answer.choice === undefined ? null : (Array.isArray(gate.options) ? gate.options.find((option: any) => option?.id === answer.choice)?.label : null) ?? String(answer.choice);
  const note = typeof answer.note === "string" && answer.note ? answer.note : null;
  return [choice, note].filter(Boolean).join(" — ") || null;
}

/**
 * The newest gate without an answer that the session with a holder id asked and that names the store artifact at a location, path being its checkout path or null:
 * a question on it, an approval of it, or an initiative's gate whose artifacts include it, as { target, question, askedAt }; null when it asked none.
 */
export async function pendingGateAsked(projectRoot: string, holder: string, { location, path: file }: { location: string; path: string | null }) {
  return refusing(async () => {
    const seen = await seenScopes(projectRoot);
    const held = await atLocation(seen, location);
    if (!held) return null;
    const found: { target: string; question: string; askedAt: string }[] = [];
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

/**
 * What people wrote on a gate's documents while it waited, as its answer carries it: every note and reply by a person on each document after askedAt and no later than answeredAt,
 * oldest first, as { note, reply, text, author, at, held, given }, held true for one held for this gate's answer. documents are checkout paths or { location }; one that no seen scope holds is left out.
 * A store that cannot be read gives none, since the answer itself still reaches the session.
 */
export async function answerNotes(projectRoot: string, { target, askedAt, answeredAt, documents, settle = true }: { target: string; askedAt: string | null; answeredAt: string | null; documents: (string | { location: string })[]; settle?: boolean }) {
  try {
    if (!documents.length || (((await readWorkflowConfig(projectRoot)).workspace?.store ?? null) === null)) return [];
    const seen = await seenScopes(projectRoot);
    const found: any[] = [];
    const locations = new Set<string>();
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

/**
 * Change one store artifact for Prism itself under the store's artifact lock: decide gets the artifact's current text, or null when no seen scope holds it,
 * and returns the text to write, null to remove the artifact, or undefined to leave it.
 * The change is made of update_artifact operations with the version just read, so it takes every check an agent's update takes.
 * A new artifact takes the scope of ownScope, and with follow, which a generated view takes, an existing one moves there too, so a view follows its plans folder's scope.
 * Returns { written, scope, version }, with written false when nothing changed.
 */
export async function writeStoreArtifact(projectRoot: string, file: string, decide: any, { follow = false } = {}) {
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
      if (next === undefined || (next === null && current === null)) return unchanged;
      const preferred = next !== null && (current === null || follow) ? await ownScope(seen, address, scopes) : current?.scope ?? null;
      const check = (operation: any) => checkOperation(config, kinds, operation);
      // A scope that ## Components no longer declares cannot be named, so the file stays where it is, or takes the scope update_artifact gives it.
      const inScope = (operation: any, scope: any) => { try { return check({ ...operation, ...scopeFieldsOf(scope) }); } catch (error) { if (error?.code === "component_unknown") return null; throw error; } };
      const version = current?.record.version ?? null;
      let checked;
      if (next === null) checked = [check({ op: "remove", path: normalized, expectedVersion: version })];
      else if (current === null) checked = [inScope({ op: "write", path: normalized, content: next, expectedVersion: null }, preferred) ?? check({ op: "write", path: normalized, content: next, expectedVersion: null })];
      else {
        // A view that follows its plans folder to another scope moves there as move_scope moves a file, so its status record and comments go with it, and then takes its new text.
        const moved = preferred.label !== current.scope.label && inScope({ op: "move_scope", path: normalized, expectedVersion: version }, preferred);
        if (moved) checked = [moved, check({ op: "write", path: normalized, content: next, expectedVersion: version, ...scopeFieldsOf(preferred) })];
        else if (Buffer.from(next, "utf8").equals(current.record.bytes)) return unchanged;
        else checked = [check({ op: "write", path: normalized, content: next, expectedVersion: version })];
      }
      const entry = (await applyOperations(seen, checked)).artifacts.at(-1);
      return { written: true, scope: entry.scope, version: entry.version ?? null };
    });
  });
}

// The move of a checkout's existing artifacts runs inside the first access of the checkout, so it works on the scopes it was given, while holding the store's artifact lock itself.

/** The artifacts that the seen scopes hold, as { path, scope, kind, target } sorted by path and then scope label, without reading them. */
export const seenArtifacts = (seen: any) => holdings(seen, "", null);

/** The stored file of an artifact address in one scope, as { target, location, record }, with record { bytes, size, version } or null when the scope holds no file there. */
export async function storedArtifactIn(seen: any, scope: any, address: any) {
  const location = artifactLocation(scope, address);
  const target = await resolveArtifactFile(seen, location);
  return { target, location, record: await readStored(target, seen.base) };
}

// The kinds whose artifacts have a format that check_artifacts reads from the store; feature files stay in the checkout.
const FORMAT_KINDS = new Set(["requirements", "adrs", "glossary"]);

// Every scope the store holds, the workspace and each repository with its component scopes, so a lookup that must not depend on the checkout sees them all.
async function storeScopes(seen: any) {
  let names: string[] = [];
  try { names = (await readdir(path.join(seen.base, "repositories"), { withFileTypes: true })).filter((entry: any) => entry.isDirectory() && wellFormedName(entry.name)).map((entry: any) => entry.name).sort(); }
  catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  const scopes: any[] = [WORKSPACE_SCOPE];
  for (const name of names) scopes.push(...await repositoryScopes(seen, name));
  return scopes;
}

// The seen scopes' holdings at the given project-relative paths only, so a caller that cites a few artifacts reads only those.
async function namedHoldings(seen: any, kinds: any, paths: string[]) {
  const found: any[] = [];
  for (const file of new Set(paths)) {
    const address = normalizeArtifactPath(file) === file ? artifactAddress(kinds, file) : null;
    if (!address || address.rest === "" || malformedArtifactName(address) !== null) continue;
    for (const { scope, target } of await holders(seen, address, seen.scopes.filter((scope: any) => kindInScope(address.kind, scope)), async (target: any): Promise<any> => (await locationKind(target, seen.base).catch(() => null)) === "file" ? {} : null)) {
      found.push({ path: file, scope, kind: address.kind, target });
    }
  }
  return found;
}

/**
 * The requirements, ADRs, and glossaries that every scope the checkout sees holds, or with paths only those at the given project-relative paths, read under the store's own checks and refusals, after the move of the checkout's files:
 * { repository, artifacts, copiesOf }, where artifacts lists { path, scope, kind, bytes, size, version, status } sorted by path and then scope label,
 * with bytes null for a file above the bound a read takes and status the recorded status of a requirement or ADR, else null,
 * and copiesOf(path) lists the copies that any scope of the store holds at a project-relative requirement or ADR path, as { scope, bytes, status }, whichever checkout asks.
 */
export async function seenArtifactTexts(projectRoot: string, { paths = null }: { paths?: string[] | null } = {}) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const resolve = manyReads(seen);
    const statusOf = async (scope: any, file: string, kind: any) => hasStatus(kind) ? (await statusRecordOf(seen, scope, artifactAddress(kinds, file), resolve)).status : null;
    const artifacts: any[] = [];
    for (const entry of paths === null ? await holdings(seen, "", null) : await namedHoldings(seen, kinds, paths)) {
      if (!FORMAT_KINDS.has(entry.kind)) continue;
      const record = await readStored(entry.target);
      if (record === null) continue;
      artifacts.push({ path: entry.path, scope: entry.scope, kind: entry.kind, bytes: record.bytes, size: record.size, version: record.version, status: await statusOf(entry.scope, entry.path, entry.kind) });
    }
    let everyScope: Promise<any[]> | null = null;
    const copies = new Map();
    const copiesOf = (file: string) => {
      if (!copies.has(file)) copies.set(file, (async () => {
        const address = normalizeArtifactPath(file) === file ? artifactAddress(kinds, file) : null;
        if (!address || !hasStatus(address.kind) || address.rest === "" || malformedArtifactName(address) !== null) return [];
        everyScope ??= storeScopes(seen);
        const held = await holders(seen, address, (await everyScope).filter((scope: any) => kindInScope(address.kind, scope)));
        const found: any[] = [];
        for (const { scope, record } of held) found.push({ scope, bytes: record.bytes, status: await statusOf(scope, file, address.kind) });
        return found;
      })());
      return copies.get(file);
    };
    return { repository: seen.repository, artifacts, copiesOf: (file: string) => refusing(() => copiesOf(file)) };
  });
}


/** The most bytes an artifact's content may hold when it is written. */
export const ARTIFACT_CONTENT_MAX = CONTENT_MAX;

/** The text of bytes that are UTF-8 text as a read decides it, or null when get_artifact would refuse them with artifact_not_text. */
export function artifactText(bytes: any) {
  try { return decoder.decode(bytes); }
  catch { return null; }
}

/**
 * Create artifacts in the store for the move of a checkout's files, while the caller holds the store's artifact lock: each of writes,
 * { file, address, scope, bytes, text, writtenStatus }, is created with its exact bytes in its scope, and a requirement or ADR records its written status.
 * held is the listing the move took of every seen scope, which stays valid while the move holds the lock, so no write lists the store again.
 * The writes take every check that an update's write takes, and a refused one refuses them all; returns the result's artifacts.
 */
export async function createMovedArtifacts(seen: any, writes: any, { held = null } = {}) {
  const items = writes.map(({ file, address, scope, bytes, text, writtenStatus }: { file: string; address: any; scope: any; bytes: any; text: string; writtenStatus: any }) => ({
    operation: { op: "write", path: file, content: text, bytes, expectedVersion: null, writtenStatus, ...scopeFieldsOf(scope) },
    file, address, given: scope.kind === "component" ? { kind: "component", component: scope.component } : { kind: scope.kind }
  }));
  return items.length ? (await applyOperations(seen, items, { held })).artifacts : [];
}

/**
 * Record the written status of a moved requirement or ADR whose store location already holds its bytes but no status record, as a move interrupted between the two leaves it,
 * while the caller holds the store's artifact lock; returns whether it wrote the record.
 */
export async function recordMovedStatus(seen: any, scope: any, address: any, written: any, bytes: any) {
  if (!hasStatus(address.kind)) return false;
  const target = await resolveStatusFile(seen, statusRecordLocation(scope, address));
  if ((await locationKind(target, baseFor(seen, target))) !== "missing") return false;
  let record = newRecord(address.kind, written ?? null);
  // A status that counts as accepted keeps the moved bytes as the accepted version, as the move that created the artifact keeps them.
  if (acceptedWhenMoved(address.kind, written)) {
    const version = artifactVersion(bytes);
    const kept = await resolveStatusFile(seen, acceptedLocation(version));
    if ((await locationKind(kept, baseFor(seen, kept))) === "missing") {
      await resolveAgain(seen, kept);
      await mkdir(path.dirname(kept), { recursive: true });
      await resolveAgain(seen, kept);
      await writeAtomically(kept, bytes);
    }
    record = withAcceptedVersion(record, version, { event: "moved", at: new Date().toISOString() });
  }
  await resolveAgain(seen, target);
  await mkdir(path.dirname(target), { recursive: true });
  await resolveAgain(seen, target);
  await writeAtomically(target, serializeRecord(record));
  await markArtifactIndexStale(seen.store.base);
  if (seen.store.sync) scheduleRecordSync(seen.store.base);
  return true;
}

/** Write a view that Prism generates into one scope for the move of a checkout's files, while the caller holds the store's artifact lock, replacing the version that was read. */
export async function writeMovedView(seen: any, file: string, address: any, scope: any, content: any, expectedVersion: any) {
  const item = { operation: { op: "write", path: file, content, expectedVersion, ...scopeFieldsOf(scope) }, file, address, given: { kind: scope.kind } };
  return (await applyOperations(seen, [item])).artifacts[0];
}

/**
 * The artifact at a location below artifacts/ in the record store at storeBase, as the checkout at projectRoot names it: { path, scope },
 * with path null when the checkout's store is another one or its configuration gives the location's kind no path.
 * It reads only the configuration, so a sync's saved copy is named even while the store refuses other access.
 */
export async function artifactAtLocation(projectRoot: string, storeBase: any, location: any) {
  const found = locationArtifact(location);
  if (!found) return null;
  const named = { path: null, scope: found.scope };
  try {
    const { kinds } = await configuration(projectRoot);
    if ((await recordStoreOf(projectRoot)).base !== storeBase) return named;
    const file = artifactPathOf(kinds, found.kind, found.rest!);
    const address = file === null ? null : artifactAddress(kinds, file);
    return address?.kind === found.kind && address.rest === found.rest ? { ...named, path: file } : named;
  } catch {
    return named;
  }
}

/** The artifacts that the seen scopes hold below a project-relative folder, "" for all, as { path, scope, kind } sorted by path and then scope label, without reading them. */
export async function storeArtifactPaths(projectRoot: string, folder = "") {
  return refusing(async () => {
    await configuration(projectRoot);
    const normalized = normalizeArtifactPath(folder);
    if (normalized === null) throw notAnArtifact(folder);
    const seen = await seenScopes(projectRoot);
    return (await holdings(seen, normalized, null)).map(({ path: found, scope, kind }: { path: any; scope: any; kind: any }) => ({ path: found, scope, kind }));
  });
}

/**
 * The location below artifacts/ that a project-relative artifact path has in the scope that holds it, or would take when Prism writes it, as writeStoreArtifact decides.
 */
export async function storeArtifactLocation(projectRoot: string, file: string) {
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

// Status changes at gates: the review browser answers approval gates, a gate wait reads them, and design acceptance keeps accepted versions, each through the checked update above.

/**
 * The scope input that a scope name from the review browser or a gate wait gives: "workspace", "repository", "component" with component, or a scope label as Attention lists it;
 * undefined leaves the scope to the path.
 */
function namedScope(seen: any, scope: any, component: any) {
  if (scope === undefined || scope === null) return {};
  if (typeof scope === "object") return namedScope(seen, scope.kind, scope.component);
  if (scope === "component" || (SCOPE_KINDS.has(scope) && component === undefined)) return { scope, ...(component === undefined ? {} : { component }) };
  if (scope === seen.repository) return { scope: "repository" };
  if (typeof scope === "string" && scope.startsWith(`${seen.repository}/`)) return { scope: "component", component: scope.slice(seen.repository.length + 1) };
  throw fail("scope_invalid", `${JSON.stringify(scope)} is no scope this checkout sees: ${SCOPE_TEXT}.`);
}

/**
 * Apply a person's answer to an approval gate of a requirement or ADR, refused with artifact_changed when the artifact changed since the gate was asked.
 * Approving rewrites its Status: and Approved: lines and records the status, the accepted version, and the approval with by, who answered,
 * and the status record keeps entry, the review app's history entry of the action that applied the answer.
 * Returns the artifact's entry: { path, scope, version, gate } with the answered gate.
 */
export async function answerArtifactApproval(projectRoot: string, { path: file, scope, component, id, choice, note = null, by, entry = null }: { path: any; scope: any; component?: any; id: string; choice: any; note?: any; by: any; entry?: any }) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const item = checkOperation(config, kinds, { op: "answer_approval", path: file, ...namedScope(seen, scope, component), answer: { id, choice, note, by, entry } });
    return withArtifactStoreLock(seen, async () => {
      // The id is checked again under the lock, so a status record that came to share it after the caller read the gates is never answered in its place.
      const holding = (await seenPendingGates(seen)).filter((gate) => gate.id === id);
      if (holding.length > 1) throw fail("approval_ambiguous", ambiguousApprovalMessage(id, holding), { holders: holding.map((gate) => gate.artifact) });
      return (await applyOperations(seen, [item])).artifacts[0];
    });
  });
}

/**
 * Withdraw a person's pending approval gate of a requirement or ADR without an answer: it closes as withdrawn with who withdrew it, by { name, host },
 * and the artifact, its recorded status, and its accepted version stay as they were; entry is the review app's history entry of the gate.withdraw action.
 * Returns the artifact's entry: { path, scope, version, gate } with the closed gate.
 */
export async function withdrawArtifactApproval(projectRoot: string, { path: file, scope, component, id, by, entry = null }: { path: any; scope: any; component?: any; id: string; by: any; entry?: any }) {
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

/**
 * The refusal message of an approval id that more than one pending gate holds, naming each artifact's path and scope label,
 * since an answer to it cannot tell which file the person approves.
 */
export function ambiguousApprovalMessage(id: string, gates: any) {
  const named = gates.map((gate: any) => `${gate.artifact.path} (${gate.artifact.scope?.label ?? "workspace"})`);
  return `More than one pending approval holds the id ${id}, so an answer to it cannot tell which file it approves: ${named.join(", ")}. Nothing was recorded; the agent asks again for the file it means.`;
}

// The requirements and ADRs that the seen scopes hold, as holdings lists them.
async function statusHoldings(seen: any) {
  const found = [];
  for (const entry of seen.kinds.kinds.filter((candidate: any) => hasStatus(candidate.kind))) found.push(...(await holdings(seen, entry.path, null)).filter((held: any) => held.kind === entry.kind));
  return sortEntries(found);
}

/**
 * Every pending approval gate of the requirements and ADRs that the checkout sees, as { id, status, version, question, context, askedAt, artifact: { path, scope, kind, title }, recorded, current, changed },
 * where recorded is the artifact's recorded status, current the version of its bytes now, and changed whether they changed since the gate was asked, so that an answer is refused with artifact_changed.
 */
export async function pendingApprovalGates(projectRoot: string) {
  return refusing(async () => {
    await configuration(projectRoot);
    return seenPendingGates(await seenScopes(projectRoot));
  });
}

// An answered approval gate stays a target and an Attention item for its continuation this long after its answer.
export const ANSWERED_APPROVAL_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Every answered approval gate of the requirements and ADRs that the checkout sees whose answer is at most 7 days old and after which
 * no newer approval of the same artifact was asked, newest answer first, in the shape pendingApprovalGates gives with the gate's answer;
 * with older, those whose answer is more than 7 days old instead.
 */
export async function answeredApprovalGates(projectRoot: string, now = Date.now(), { older = false }: { older?: boolean } = {}) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const gates = [];
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
      const asked = (gate: any) => Date.parse(gate?.askedAt ?? "") || 0;
      const latest = Math.max(0, ...[...record.pending, ...record.closed].map(asked));
      const current = record.closed.filter((gate: any) => gate.answer && asked(gate) === latest && (now - (Date.parse(gate.answer.answeredAt ?? "") || 0) <= ANSWERED_APPROVAL_KEPT_MS) !== older);
      if (!current.length) continue;
      const stored = await readStored(entry.target).catch(() => null);
      for (const gate of current) gates.push({ ...gate, artifact: { path: entry.path, scope: entry.scope, kind: entry.kind, title: documentTitle(stored) }, recorded: record.status, current: stored?.version ?? null, changed: stored?.version !== gate.version, resolution: await approvalResolution(seen.root, gate, record).catch(() => null) });
    }
    return gates.sort((left: any, right: any) => (Date.parse(right.answer.answeredAt) || 0) - (Date.parse(left.answer.answeredAt) || 0));
  });
}

// A requirement's or ADR's title, its first level-one heading, so an approval card names the file by what it is about; null without one.
function documentTitle(record: any) {
  if (!record?.bytes) return null;
  const match = /^# +(.+?)\s*$/m.exec(record.bytes.subarray(0, 8192).toString("utf8"));
  return match ? match[1].slice(0, 300) : null;
}

async function seenPendingGates(seen: any) {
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

// A status record's history item keeps the review app's history entry of the answer that applied it; a store sync brings records that no Prism checked,
// so an entry is taken only in the exact form answerApproval writes it, with its time, gate, choice, and author agreeing with the item that keeps it.
const ANSWER_EVENTS: Record<string, string> = { approved: "approve", changes_requested: "request-changes" };
const ENTRY_KEYS = ["id", "action", "target", "before", "after", "at", "by", "via"];
const isPlainRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: any, keys: any) => isPlainRecord(value) && Object.keys(value).length === keys.length && keys.every((key: any) => Object.hasOwn(value, key));
const appliedEntry = (item: any) => {
  if (!isPlainRecord(item) || !Object.hasOwn(ANSWER_EVENTS, item.event) || typeof item.gate !== "string" || item.gate === "" || !storedTime(item.at)) return null;
  if (!isPlainRecord(item.by) || typeof item.by.name !== "string" || typeof item.by.host !== "string") return null;
  const entry = item.entry;
  if (!exactKeys(entry, ENTRY_KEYS) || typeof entry.id !== "string" || !/^[0-9a-f]{32}$/.test(entry.id)) return null;
  if (entry.action !== "gate.answer" || entry.target !== `approval:${item.gate}` || entry.before !== null || entry.via !== "review-app") return null;
  if (!exactKeys(entry.after, ["choice", "note"]) || entry.after.choice !== ANSWER_EVENTS[item.event]) return null;
  if (entry.after.note !== null && !(typeof entry.after.note === "string" && entry.after.note.length <= 4000)) return null;
  if (!storedTime(entry.at) || entry.at !== item.at || !storedAuthor(entry.by) || entry.by.name !== item.by.name) return null;
  return entry;
};

/**
 * The review app's applied actions on the store artifacts the checkout sees: those that the status records of its requirements and ADRs keep, such as an approval's gate.answer,
 * the comments, each read from its own file, and the people's note actions, each read from its note's change file, each as its history entry with initiative null and artifact { path, scope }, since such an action belongs to no initiative;
 * an entry is listed only in the form Prism writes and once its time is no more than a few minutes ahead of the clock, and an entry that two records keep is listed once.
 * latest, when given, reads of each artifact's comments only the newest that many by time and then entry id, which are all a list of the newest that many entries can show.
 * Every caller passes latest, since without it every comment of every artifact is read; one applied action is found with appliedArtifactAction instead.
 */
export async function appliedArtifactActions(projectRoot: string, { latest = Infinity } = {}) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const listed = new Map();
    // An entry dated more than a few minutes after this machine's clock waits, so no file stays at the top of the list by a time to come.
    const now = Date.now();
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
      for (const item of record.history) {
        const applied = appliedEntry(item);
        if (applied && !aheadOfClock(applied.at, now) && !listed.has(applied.id)) listed.set(applied.id, { ...applied, initiative: null, artifact: { path: entry.path, scope: entry.scope } });
      }
    }
    // Only the comment folders of the artifacts that the checkout sees are read, so a folder at a location that holds no artifact costs nothing.
    const artifacts = (await holdings(seen, "", null)).map(({ path: file, scope }: { path: any; scope: any }) => ({ path: file, scope }));
    for (const comment of await appliedComments(seen, now, { latest, artifacts, resolve })) if (!listed.has(comment.id)) listed.set(comment.id, comment);
    // A note action is read from the note's own change files, which hold who made it, when, and what.
    const noted: { path: string | null; scope: any; address: any; location: string }[] = artifacts.flatMap((artifact: any) => {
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

/** The store location of an artifact that a checkout names by its project-relative path and scope, as { path, scope }, or null when the path is no artifact path there. */
export async function artifactStoreLocation(projectRoot: string, { path: file, scope }: { path: any; scope: any }) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const address = artifactAddress(kinds, file);
    return address ? artifactLocation(scope, address) : null;
  });
}

/**
 * The applied action on a store artifact, given by the artifact's store location and the entry's id and action, as this checkout's Recent changes lists it, naming the artifact by this checkout's path and scope,
 * or null when the checkout does not see the artifact, meaning that no scope it sees holds the file at that location, or does not list that entry.
 * A gate.answer is read from that one artifact's status record, and an artifact.comment from the one comment file that comment, the stored comment's id, names,
 * so delivering an action to another checkout costs about one entry, never a listing of every artifact's actions.
 */
export async function appliedArtifactAction(projectRoot: string, { location, id, action, comment = null }: { location: any; id: string; action: any; comment?: any }) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const named = locationArtifact(location);
    if (!named) return null;
    const file = artifactPathOf(seen.kinds, named.kind, named.rest!);
    const address = file === null ? null : artifactAddress(seen.kinds, file);
    // The checkout names the artifact by its own path only when that path leads back to the same kind and location, as a listing of its holdings finds it.
    if (!address || address.kind !== named.kind || address.rest !== named.rest || malformedArtifactName(address) !== null) return null;
    const scope = seen.scopes.find((candidate) => kindInScope(address.kind, candidate) && artifactLocation(candidate, address) === location);
    if (!scope) return null;
    const target = await resolveArtifactFile(seen, location).catch(() => null);
    if (!target || (await locationKind(target, seen.base).catch(() => null)) !== "file") return null;
    const now = Date.now();
    const artifact = { path: file, scope };
    if (action === "gate.answer") {
      if (!hasStatus(address.kind)) return null;
      const record = await statusRecordOf(seen, scope, address);
      const applied = record.history.map(appliedEntry).find((entry: any) => entry?.id === id) ?? null;
      return applied && !aheadOfClock(applied.at, now) ? { ...applied, initiative: null, artifact } : null;
    }
    if (action === "artifact.comment" && typeof comment === "string") return appliedComment(seen, artifact, address, { comment, id }, now);
    return null;
  });
}

/**
 * The approval gates named by ids among the requirements and ADRs that the checkout sees, as { artifact: { path, scope }, gate },
 * with gate as a gate wait reads it: pending without an answer, or answered with it. A gate that a later question replaced, or whose artifact is gone, is not listed.
 */
export async function approvalGatesWithIds(projectRoot: string, ids: any) {
  return refusing(async () => {
    await configuration(projectRoot);
    const wanted = new Set(ids);
    const seen = await seenScopes(projectRoot);
    const gates: any[] = [];
    if (!wanted.size) return gates;
    const resolve = manyReads(seen);
    for (const entry of await statusHoldings(seen)) {
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(seen.kinds, entry.path), resolve);
      for (const gate of waitableGates(record)) if (wanted.has(gate.id) && !gate.withdrawn) gates.push({ artifact: { path: entry.path, scope: entry.scope }, gate: { ...gate, artifact: entry.path } });
    }
    return gates;
  });
}

/** The recorded statuses of the requirements and ADRs that the seen scopes hold below a project-relative folder, as { path, scope, status }. */
export async function storeArtifactStatuses(projectRoot: string, folder = "") {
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

/**
 * Every comment that people left on the store artifact at a project-relative path in the seen scope with a label, oldest first, as get_artifact pages them,
 * or [] when no seen scope has the label or the path names no artifact.
 */
export async function storeArtifactComments(projectRoot: string, file: string, label: string) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const normalized = normalizeArtifactPath(file);
    const address = normalized ? artifactAddress(kinds, normalized) : null;
    if (!address || address.rest === "") return [];
    const seen = await seenScopes(projectRoot);
    const scope = labeledScope(seen, label);
    if (!scope) return [];
    const comments = [];
    for (let offset: number | null = 1; offset !== null;) {
      const read: any = await listComments(seen, scope, address, offset);
      comments.push(...read.comments);
      offset = read.nextCommentOffset;
    }
    return comments;
  });
}

/**
 * Every note and reply that people wrote on the store artifact at a project-relative path in the seen scope with a label after a time, or ever when since is null,
 * as personNotesSince returns them on the artifact's current version, or [] when no seen scope has the label, the path names no artifact, or the artifact is no text Prism reads.
 */
export async function storeArtifactPersonNotes(projectRoot: string, file: string, label: string, since: string | null) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const normalized = normalizeArtifactPath(file);
    const address = normalized ? artifactAddress(kinds, normalized) : null;
    if (!address || address.rest === "") return [];
    const seen = await seenScopes(projectRoot);
    const scope = labeledScope(seen, label);
    if (!scope) return [];
    const artifact = await currentArtifact(seen, scope, address, normalized!);
    return artifact ? personNotesSince(seen, scope, address, artifact, since) : [];
  });
}

/**
 * Every open note on a store artifact of the seen scopes whose mentions name a work item, as { artifact: { path, scope }, note } with the note as get_artifact returns it, oldest first.
 */
export async function storeNotesMentioning(projectRoot: string, item: string) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["storeNotesMentioning", item], () => notesMentioningIn(seen, item));
  });
}

async function notesMentioningIn(seen: any, item: string) {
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

// The current version of a stored artifact as notes read it, or null when the scope holds no file there or one that a read refuses as too large or not text.
async function currentArtifact(seen: any, scope: any, address: any, name: string) {
  const { record } = await storedArtifactIn(seen, scope, address);
  if (!record || record.bytes === null) return null;
  try { return { name, content: decoder.decode(record.bytes), version: record.version }; }
  catch { return null; }
}

/**
 * The approval gates of one requirement or ADR as a gate wait reads them: pending ones without an answer, answered ones with it, each with options and kind approval.
 * The artifact is found by its path, and by scope when two seen scopes hold it.
 * A wait that already read the gates passes since true: an artifact that is gone from the seen scopes then has no gates, so the wait ends as resolved,
 * and one that another scope came to hold too has the gates of every copy, since a gate id names one gate.
 */
export async function artifactApprovalGates(projectRoot: string, file: string, scope: any, component: any, { since = false } = {}) {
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

/**
 * How the named approval gates of one requirement or ADR ended, keyed by gate id, as get_artifact gives a latest answer's resolution;
 * every copy of the artifact that the seen scopes hold is read, as a wait that already read the gates reads them, and an open gate has none.
 */
export async function artifactApprovalResolutions(projectRoot: string, file: string, scope: any, ids: string[]) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const { address, given } = checkOperation(config, kinds, { op: "answer_approval", path: file, ...namedScope(seen, scope, undefined) });
    const wanted = new Set(ids);
    const resolutions: Record<string, any> = {};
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

// The plan of an initiative, as a ship and its correctness gate read it: { folder, slices: [{ folder, repositories }], repositories },
// with each slice's plan folder and the repositories of its leaves, and every repository of the initiative.

// The seen store widened to the workspace scope and the scopes of every repository of an initiative, so what a ship reads never depends on which checkout ships.
async function planSeen(seen: any, plan: any) {
  const scopes = [WORKSPACE_SCOPE];
  for (const repository of [...new Set<string>(plan.repositories)].sort()) scopes.push(...await repositoryScopes(seen, repository));
  return { ...seen, scopes };
}

// The slice whose plan folder holds a file: the one with the longest folder that holds it, which is the root slice for the initiative's own folder.
function planSliceOf(plan: any, file: string) {
  let found = null;
  for (const slice of plan.slices) if (below(slice.folder, file) && (found === null || slice.folder.length > found.folder.length)) found = slice;
  return found;
}

// Every slice.md below an initiative's plan folder in the scopes of its plan, as { path, scope, target, slice }, sorted by path and then scope label.
async function planSliceFiles(wide: any, plan: any) {
  return (await holdings(wide, plan.folder, null))
    .filter((entry: any) => entry.kind === "plans" && path.posix.basename(entry.path) === "slice.md")
    .map((entry: any) => ({ ...entry, slice: planSliceOf(plan, entry.path) }))
    .filter((entry: any) => entry.slice !== null);
}

// Each slice.md of a plan that the store holds, read within the bound of an artifact's content, as { entry, held }.
async function readPlanSlices(wide: any, plan: any) {
  const read = [];
  for (const entry of await planSliceFiles(wide, plan)) {
    const held = await readStored(entry.target, null, null, CONTENT_MAX);
    if (held !== null) read.push({ entry, held });
  }
  return read;
}

const sliceVersions = (read: any) => read.map(({ entry, held }: { entry: any; held: any }) => ({ scope: entry.scope.label, path: entry.path, version: held.version }));

// The repositories that the links of each slice of a plan resolve in, as [{ folder, repositories }] sorted by folder.
const planRepositories = (plan: any) => plan.slices.map((slice: any) => ({ folder: slice.folder, repositories: [...slice.repositories].sort() }))
  .sort((left: any, right: any) => left.folder < right.folder ? -1 : left.folder > right.folder ? 1 : 0);

/**
 * The ADRs that the Markdown links of a plan's slice.md files name: { linked, ambiguous }.
 * A link in a slice's slice.md names an ADR of the workspace scope or of a repository of that slice or one of its components: the one in the scope of the slice.md when that scope holds one, else the one such scope that holds it.
 * linked lists { path, scope, target, address, record } once for each ADR so named, sorted by path and then scope label;
 * ambiguous lists { path, scopes } for each link that could name ADRs at its path in two or more such scopes, none of them the scope of its slice.md, with the scope labels sorted.
 * strict, as a ship reads, refuses a slice.md whose links Prism cannot read with artifact_too_large; otherwise, as a gate's ask reads, such a file names nothing.
 */
async function planLinkedAdrs(seen: any, wide: any, kinds: any, read: any, { strict, resolve }: { strict: any; resolve: any }) {
  const adrFolder = kinds.kinds.find((entry: any) => entry.kind === "adrs")?.path ?? null;
  if (adrFolder === null) return { linked: [], ambiguous: [] };
  // Every ADR of the plan's scopes, found once, so a slice.md that links many paths costs one lookup for each rather than a read of the store.
  const adrs = new Map();
  for (const entry of await holdings(wide, adrFolder, null)) {
    if (entry.kind !== "adrs") continue;
    if (!adrs.has(entry.path)) adrs.set(entry.path, []);
    adrs.get(entry.path).push(entry);
  }
  const linked = new Map();
  const ambiguous = new Map();
  for (const { entry, held } of read) {
    if (held.bytes === null) {
      if (!strict) continue;
      throw fail("artifact_too_large", `${entry.path} in scope ${entry.scope.label} is ${held.size} bytes, above the ${CONTENT_MAX} bytes that an artifact may hold, so Prism cannot read the ADRs it links and the initiative does not ship; shorten it with update_artifact.`, { path: entry.path, scope: entry.scope });
    }
    const text = artifactText(held.bytes);
    if (text === null) continue;
    const files = linkedPaths(text, entry.path);
    if (files === null) {
      if (!strict) continue;
      throw fail("artifact_too_large", `${entry.path} in scope ${entry.scope.label} nests its Markdown deeper, or repeats unclosed link syntax more often, than Prism reads, so Prism cannot read the ADRs it links and the initiative does not ship; simplify it with update_artifact.`, { path: entry.path, scope: entry.scope });
    }
    const allowed = (scope: any) => scope.kind === "workspace" || entry.slice.repositories.includes(scope.repository);
    for (const file of files) {
      const candidates = (adrs.get(file) ?? []).filter((candidate: any) => allowed(candidate.scope));
      const holder = candidates.find((candidate: any) => candidate.scope.label === entry.scope.label) ?? (candidates.length === 1 ? candidates[0] : null);
      if (holder === null) {
        if (candidates.length > 1) {
          const scopes = candidates.map((candidate: any) => candidate.scope.label).sort();
          ambiguous.set(`${file}\0${scopes.join("\0")}`, { path: file, scopes });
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
  const order = (left: any, right: any) => left < right ? -1 : left > right ? 1 : 0;
  return { linked: sortEntries(named), ambiguous: [...ambiguous.values()].sort((left, right) => order(left.path, right.path) || order(left.scopes.join("\0"), right.scopes.join("\0"))) };
}

// The ADRs that a ship would accept, as [{ scope, path, version }]: each linked ADR whose recorded status is Proposed, with the version of its bytes as they read now.
async function proposedVersions(linked: any) {
  const versions = [];
  for (const adr of linked) {
    if (adr.record.status !== "Proposed") continue;
    const held = await readStored(adr.target, null, null, CONTENT_MAX);
    if (held !== null) versions.push({ scope: adr.scope.label, path: adr.path, version: held.version });
  }
  return versions;
}

/**
 * The Proposed ADRs that cite an initiative's requirements but that no slice.md links, so its ship would leave them Proposed: [{ path, scope, requirements }], sorted by path and then scope label.
 * requirements are the initiative's requirement references, such as docs/requirements/reports.md#1, and an ADR cites one when a Markdown link in it names that requirement file.
 * The ADRs are those of the workspace scope and of the scopes of every repository of the plan; an ADR that a slice.md of the plan links, or that a slice.md of any other plan links, as the ADR of another initiative, is not listed.
 */
export async function unlinkedAdrs(projectRoot: string, plan: any, requirements: any) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const folderOf = (kind: any) => kinds.kinds.find((entry) => entry.kind === kind)?.path ?? null;
    const adrFolder = folderOf("adrs");
    const cited = new Set(requirements.filter((item: any) => typeof item === "string").map((item: any) => item.replace(/#.*$/, "")));
    if (plan === null || adrFolder === null || !cited.size) return [];
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["unlinkedAdrs", plan, requirements], () => unlinkedAdrsIn(seen, plan, kinds, cited, adrFolder, folderOf));
  });
}

async function unlinkedAdrsIn(seen: any, plan: any, kinds: any, cited: Set<any>, adrFolder: string, folderOf: (kind: any) => string | null) {
  {
    const wide = await planSeen(seen, plan);
    const resolve = manyReads(seen);
    const { linked } = await planLinkedAdrs(seen, wide, kinds, await readPlanSlices(wide, plan), { strict: false, resolve });
    const own = new Set(linked.map((adr: any) => `${adr.scope.label}\0${adr.path}`));
    // A link from another plan's slice.md marks the ADR as that initiative's, whichever scope it resolves in.
    const elsewhere = new Set();
    const plansFolder = folderOf("plans");
    if (plansFolder !== null) {
      for (const entry of await holdings(wide, plansFolder, null)) {
        if (entry.kind !== "plans" || path.posix.basename(entry.path) !== "slice.md" || below(plan.folder, entry.path)) continue;
        const held = await readStored(entry.target, null, null, CONTENT_MAX);
        const text = held?.bytes ? artifactText(held.bytes) : null;
        for (const file of (text === null ? null : linkedPaths(text, entry.path)) ?? []) elsewhere.add(file);
      }
    }
    const allowed = (scope: any) => scope.kind === "workspace" || plan.repositories.includes(scope.repository);
    const found = [];
    for (const entry of await holdings(wide, adrFolder, null)) {
      if (entry.kind !== "adrs" || !allowed(entry.scope) || own.has(`${entry.scope.label}\0${entry.path}`) || elsewhere.has(entry.path)) continue;
      const record = await statusRecordOf(seen, entry.scope, artifactAddress(kinds, entry.path), resolve);
      if (record.status !== "Proposed") continue;
      const held = await readStored(entry.target, null, null, CONTENT_MAX);
      const text = held?.bytes ? artifactText(held.bytes) : null;
      const names = [...new Set((text === null ? null : linkedPaths(text, entry.path)) ?? [])].filter((file) => cited.has(file)).sort();
      if (names.length) found.push({ path: entry.path, scope: entry.scope.label, requirements: names });
    }
    return found.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.scope < right.scope ? -1 : left.scope > right.scope ? 1 : 0);
  }
}

/**
 * Retire the requirement files and ADRs that a person's kill of a work item withdraws or declines, all or none under the store's artifact lock:
 * each { path, scope, status }, with scope the scope object that holds it and status Withdrawn or Declined, has its Status: line and its recorded status set.
 * Returns the retired entries { path, scope, version, status, previous }, which restoreRetiredArtifacts takes to put them back.
 */
export async function retireArtifacts(projectRoot: string, items: { path: string; scope: any; status: string }[], { item, gate, at }: { item: string; gate: string; at: string }) {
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

/** Put back the artifacts that retireArtifacts retired, each one only while it still holds the version the retirement wrote. */
export async function restoreRetiredArtifacts(projectRoot: string, retired: any[]) {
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

/**
 * The requirement files, ADRs, and plan slice.md files that every seen scope holds, with the project-relative paths their Markdown links name, for the uses of an artifact:
 * [{ path, scope, kind, links }], with kind requirements, adrs, or plans; a file Prism cannot read as text names nothing.
 */
export async function storeLinkingArtifacts(projectRoot: string) {
  return refusing(async () => {
    await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return derivedOf(seen, ["storeLinkingArtifacts"], () => linkingArtifactsIn(seen));
  });
}

async function linkingArtifactsIn(seen: any) {
  {
    const found = [];
    for (const entry of await holdings(seen, "", null)) {
      if (!["requirements", "adrs", "plans"].includes(entry.kind) || (entry.kind === "plans" && path.posix.basename(entry.path) !== "slice.md")) continue;
      const held = await readStored(entry.target, null, null, CONTENT_MAX).catch(() => null);
      const text = held?.bytes ? artifactText(held.bytes) : null;
      if (text === null) continue;
      found.push({ path: entry.path, scope: entry.scope, kind: entry.kind, links: (linkedPaths(text, entry.path) ?? []) as string[] });
    }
    return found;
  }
}

/**
 * A value computed from a seen store's files once per store revision, for the checkout's configured kinds and seen scopes and the given arguments:
 * the store read layer keeps it until the server writes in the store or a sync changes its files, and each caller gets its own copy.
 */
async function derivedOf<T>(seen: any, args: unknown[], compute: () => Promise<T>): Promise<T> {
  const key = JSON.stringify([...args, seen.root, seen.repository, seen.kinds, seen.all.map((scope: any) => scope.label)]);
  return structuredClone(await storeReads(seen.store.base).derived(key, compute));
}

/**
 * What keeps a ship of an initiative from reading the ADRs that its slice.md files link, read as the ship reads them and changing nothing, so readyToShip refuses what the ship refuses:
 * { ambiguous } lists { path, scopes } for each link that could name ADRs in two or more scopes, none of them its slice.md's, sorted by path,
 * and a slice.md above an artifact's bound, or whose syntax the link reader stops on, refuses with artifact_too_large as the ship does.
 */
export async function linkedAdrProblems(projectRoot: string, plan: any) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    // The link scan of a plan is derived once per store revision, so a page that shows each roadmap item scans each plan once.
    return derivedOf(seen, ["linkedAdrProblems", plan], async () => {
      const wide = await planSeen(seen, plan);
      const { ambiguous } = await planLinkedAdrs(seen, wide, kinds, await readPlanSlices(wide, plan), { strict: true, resolve: manyReads(seen) });
      return { ambiguous };
    });
  });
}

/**
 * What a ship of an initiative would read in the store now, as a correctness gate records it: { slices, repositories, adrs }.
 * slices lists the slice.md files as { scope, path, version }, repositories the repositories that each slice's links resolve in as { folder, repositories },
 * and adrs every ADR that the ship would accept as { scope, path, version }, each list sorted, so a ship compares them with what it accepts.
 * A link that could name ADRs in two scopes, and a slice.md whose links Prism cannot read, name nothing here; the ship refuses them.
 */
export async function initiativeArtifactStanding(projectRoot: string, plan: any) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const wide = await planSeen(seen, plan);
    const read = await readPlanSlices(wide, plan);
    const { linked } = await planLinkedAdrs(seen, wide, kinds, read, { strict: false, resolve: manyReads(seen) });
    return { slices: sliceVersions(read), repositories: planRepositories(plan), adrs: await proposedVersions(linked) };
  });
}

/** What changed between two lists of file versions: each path and scope label whose file changed, appeared, or went, as { path, scope, change } sorted by path and then scope label. */
export function versionChanges(before: any, now: any) {
  const key = (entry: any) => `${entry.scope}\0${entry.path}`;
  const was = new Map<string, any>(before.map((entry: any) => [key(entry), entry]));
  const is = new Map<string, any>(now.map((entry: any) => [key(entry), entry]));
  const changes: any[] = [];
  for (const [at, entry] of is) {
    if (!was.has(at)) changes.push({ path: entry.path, scope: entry.scope, change: "added" });
    else if (was.get(at).version !== entry.version) changes.push({ path: entry.path, scope: entry.scope, change: "changed" });
  }
  for (const [at, entry] of was) if (!is.has(at)) changes.push({ path: entry.path, scope: entry.scope, change: "removed" });
  return changes.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : left.scope < right.scope ? -1 : left.scope > right.scope ? 1 : 0);
}

// Each slice folder whose links resolve in other repositories than before, as { folder, repositories, before }, sorted by folder.
function repositoryChanges(before: any, now: any) {
  const was = new Map<string, string[]>(before.map((entry: any) => [entry.folder, entry.repositories]));
  const is = new Map<string, string[]>(now.map((entry: any) => [entry.folder, entry.repositories]));
  const changes: any[] = [];
  for (const folder of new Set([...was.keys(), ...is.keys()])) {
    const then = was.get(folder) ?? [];
    const current = is.get(folder) ?? [];
    if (!was.has(folder) || !is.has(folder) || then.join("\0") !== current.join("\0")) changes.push({ folder, repositories: current, before: then });
  }
  return changes.sort((left, right) => left.folder < right.folder ? -1 : left.folder > right.folder ? 1 : 0);
}

/**
 * At the ship of initiatives, accept each ADR whose recorded status is Proposed and that a Markdown link in a slice.md of an initiative's plan names, all under one hold of the store's artifact lock:
 * ships lists { plan, standing, ship }, with plan as above, standing what the ship's correctness gate recorded, { slices, repositories, adrs } as initiativeArtifactStanding gives it, and ship { gate, initiative, at, verifiedBy }.
 * Before anything changes, a ship whose slice.md files, the repositories their links resolve in, or the ADRs it would accept read otherwise than its gate recorded refuses every ship with { refused: "ship_unconfirmed", gate, changed },
 * naming each slice.md as { path, scope, change }, each slice folder as { folder, repositories, before }, and each ADR as { kind: "adrs", path, scope, change };
 * a link that could name ADRs in two scopes, none of them its slice.md's, refuses with { refused: "adr_ambiguous", adrs } as [{ path, scopes }],
 * and a linked Proposed ADR with an open approval with { refused: "adr_pending", adrs } as [{ path, scope, gates }]; a slice.md above an artifact's bound, or whose syntax the link reader stops on, refuses with artifact_too_large.
 * Each accepted ADR has its Status: line rewritten to Accepted and records the status, the accepted version, and acceptance with ship in one update; a cited ADR with another recorded status stays as it is,
 * except that one this initiative's ship already accepted with the same gate, as a ship that stopped before its roadmap write did, is listed again with that acceptance's verifiedBy.
 * Returns { accepted }, the ADRs as { path, scope, verifiedBy } sorted by path and then scope label.
 */
export async function acceptLinkedAdrs(projectRoot: string, ships: any) {
  return refusing(async () => {
    const { kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const resolve = manyReads(seen);
      const chosen = new Map();
      const pending: any[] = [];
      const ambiguous = new Map();
      for (const { plan, standing, ship } of ships) {
        const wide = await planSeen(seen, plan);
        const read = await readPlanSlices(wide, plan);
        const changed = [...versionChanges(standing.slices, sliceVersions(read)), ...repositoryChanges(standing.repositories, planRepositories(plan))];
        if (changed.length) return { refused: "ship_unconfirmed", gate: ship.gate, changed };
        const { linked, ambiguous: unclear } = await planLinkedAdrs(seen, wide, kinds, read, { strict: true, resolve });
        const sameShip = (record: any) => record.acceptance?.initiative === ship.initiative && record.acceptance?.gate === ship.gate;
        // An ADR that this ship already accepted, as one that stopped before its roadmap write did, was compared when it was accepted.
        const done = new Set(linked.filter((adr: any) => adr.record.status !== "Proposed" && sameShip(adr.record)).map((adr: any) => `${adr.scope.label}\0${adr.path}`));
        const adrChanges = versionChanges(standing.adrs.filter((adr: any) => !done.has(`${adr.scope}\0${adr.path}`)), await proposedVersions(linked)).map((item) => ({ kind: "adrs", ...item }));
        if (adrChanges.length) return { refused: "ship_unconfirmed", gate: ship.gate, changed: adrChanges };
        for (const item of unclear) ambiguous.set(`${item.path}\0${item.scopes.join("\0")}`, item);
        for (const adr of linked) {
          const key = `${adr.scope.label}\0${adr.path}`;
          if (chosen.has(key) || pending.some((item) => item.key === key)) continue;
          if (adr.record.status === "Proposed") {
            if (adr.record.pending.length) pending.push({ key, path: adr.path, scope: adr.scope, gates: adr.record.pending.map((gate: any) => gate.id) });
            else chosen.set(key, { path: adr.path, scope: adr.scope, address: adr.address, ship, verifiedBy: ship.verifiedBy, accept: true });
          } else if (sameShip(adr.record)) {
            chosen.set(key, { path: adr.path, scope: adr.scope, verifiedBy: Array.isArray(adr.record.acceptance.verifiedBy) ? adr.record.acceptance.verifiedBy : ship.verifiedBy, accept: false });
          }
        }
      }
      if (ambiguous.size) return { refused: "adr_ambiguous", adrs: [...ambiguous.values()].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0) };
      if (pending.length) return { refused: "adr_pending", adrs: sortEntries(pending.map(({ key, ...rest }) => rest)) };
      const accepted = sortEntries([...chosen.values()]);
      const items = accepted.filter((adr: any) => adr.accept).map((adr: any) => ({ operation: { op: "accept_at_ship", path: adr.path, atScope: adr.scope, ship: adr.ship }, file: adr.path, address: adr.address, given: null }));
      if (items.length) await applyOperations(seen, items);
      return { accepted: accepted.map((adr: any) => ({ path: adr.path, scope: adr.scope, verifiedBy: adr.verifiedBy })) };
    });
  });
}

/**
 * Keep the current bytes of every store artifact below the given project-relative folders, except below the excluded ones and except Prism's generated views,
 * as each one's accepted version, recording event with it; returns the touched artifacts' entries.
 */
export async function acceptArtifactVersions(projectRoot: string, folders: any, { exclude = [], event }: { exclude?: any; event: any }) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    return withArtifactStoreLock(seen, async () => {
      const items = [];
      for (const folder of folders) {
        for (const entry of await holdings(seen, folder, null)) {
          if (exclude.some((other: any) => below(other, entry.path)) || generatedView(await readStored(entry.target).catch(() => null))) continue;
          try { items.push(checkOperation(config, kinds, { op: "accept_version", path: entry.path, ...scopeFieldsOf(entry.scope), event })); }
          catch (error) { if (error?.code !== "component_unknown") throw error; }
        }
      }
      return items.length ? (await applyOperations(seen, items)).artifacts : [];
    });
  });
}

// Format migrations read and write store artifacts through the functions below, under the same checks, lock, and records as the artifact tools.

/**
 * The store artifact at a project-relative path, in the given scope input ({ scope, component } as get_artifact takes them) or in the one seen scope that holds it:
 * { path, kind, scope, held }, where held is { bytes, version, status } with status the recorded status of a requirement or ADR, else null, or null when no seen scope holds it,
 * and scope is then the given scope, else the scope that Prism would create it in.
 * Two seen scopes that hold the path are refused with artifact_ambiguous, listing their labels.
 */
/** The file in the record store that holds a store artifact, for its Git history, or null when no scope this checkout sees holds it. */
export async function storeArtifactFile(projectRoot: any, file: any, input = {}) {
  return refusing(async () => {
    const { config, address } = await ownArtifact(projectRoot, file);
    const given = scopeInput(config, input);
    const seen = await seenScopes(projectRoot);
    const held = await holders(seen, address, scopesFor(seen, address.kind, given));
    return held.length === 1 ? held[0].target : null;
  });
}

export async function storeArtifactCopy(projectRoot: any, file: any, input = {}) {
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

/**
 * Apply a format migration run's store changes in one checked update under the store's artifact lock: write each target, { path, scope, content, expectedVersion, status },
 * where a new requirement or ADR is recorded with status, and remove each store source, { path, scope, expectedVersion }.
 * The update keeps identities, comments, status records, and sync as update_artifact does, and a version that changed is refused with version_conflict.
 * Each target is checked against its current format as any write is, strictly, with appliedMigration(id) true for the run's own migrations, which apply together;
 * an Approved or Accepted target keeps its status and records its migrated bytes as its accepted version, attributed to the run as acceptedFrom { migration, at }.
 * Returns { artifacts, files }: the update's entries, [{ path, scope, version } | { path, scope, removed, removedComments? }], and the store-relative files it changed.
 */
export async function applyStoreRun(projectRoot: any, { writes, removes = [], appliedMigration, acceptedFrom }: any) {
  return refusing(async () => {
    const { config, kinds } = await configuration(projectRoot);
    const seen = await seenScopes(projectRoot);
    const operations = [
      ...writes.map((target: any) => ({ op: "write", path: target.path, content: target.content, expectedVersion: target.expectedVersion, ...scopeFieldsOf(target.scope), ...(target.expectedVersion === null && target.status ? { writtenStatus: target.status } : {}), acceptedFrom, ...(target.keepNotes?.length ? { keepNotes: target.keepNotes } : {}) })),
      ...removes.map((source: any) => ({ op: "remove", path: source.path, expectedVersion: source.expectedVersion, ...scopeFieldsOf(source.scope) }))
    ];
    const checked = operations.map((operation) => {
      const { writtenStatus, acceptedFrom: from, keepNotes, ...plain } = operation;
      return { ...checkOperation(config, kinds, plain), operation };
    });
    return withArtifactStoreLock(seen, () => applyOperations(seen, checked, { noteWrites: true, formatCheck: { unknownAside: false, appliedMigration } }));
  });
}

// The ids of the notes among a notes folder's files whose first change is a note written on one of the given versions.
function keptNotes(files: any[], versions: string[]) {
  const kept = new Set<string>();
  if (!versions.length) return kept;
  const first = new Map<string, any>();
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

/** The store's base folder, where a sync of its records runs, and whether it syncs, in a project with a record store; null without one. */
export async function storeSyncBase(projectRoot: any) {
  if (((await readWorkflowConfig(projectRoot)).workspace?.store ?? null) === null) return null;
  const seen = await seenScopes(projectRoot);
  return { base: seen.store.base, sync: Boolean(seen.store.sync) };
}
