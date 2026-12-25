import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, opendir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomically } from "./artifact-store.mjs";
import { aheadOfClock, commentFolderOf, FUTURE_SLACK_MS, storedTime } from "./artifact-comments.mjs";
import { ARTIFACT_NOTES, ARTIFACTS, artifactLocation, NOTE_ID, scopeFolder, storePathFits } from "./artifact-paths.mjs";
import { ARTIFACT_NOTE_FILE, FILES_PER_NOTE_MAX, NOTES_PER_ARTIFACT_MAX, resolveStatusFile, STORE_TREE_FILES_MAX } from "./record-store.mjs";
import { runGit, scheduleRecordSync } from "./record-store-sync.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { BLOCK_KINDS, blockAtLine, documentBlocks, placeNote, wordStart } from "../review/public/views/document-blocks.js";
import type { Block, BlockKind, Placement, WrittenBlock, Words } from "../review/public/views/document-blocks.js";
import { storeFileOf, storeReads } from "./store-reads.mjs";
import { parseAddressedTo } from "./gate-askers.mjs";

// Notes on a store artifact: each change to a note is one file of its own below artifact-notes/<the artifact's location>/<note id>/,
// so changes that two machines make never change the same file and a store sync brings each one as it is.
// A note's first file records the block it was written at, with its words, on the version it was written on, and a later file never rewrites it:
// a reply, an edit of a text, and a change of state each add a file, and a reader builds the note from its files in name order, which is their time order.
// A store sync brings files that no Prism checked, so a reader takes a file only in the exact form that Prism writes.

/** The most characters a note's or reply's text holds, and the most characters of words that a note is about. */
export const NOTE_TEXT_MAX = 4000;
export const NOTE_WORDS_MAX = 1000;
/** The most characters that the mentions of a note, reply, or edit take written one after another as their tokens @item:<id> and @session:<id>, duplicates included: what a text could hold. */
export const MENTION_TOKENS_MAX = NOTE_TEXT_MAX;
/** The most mentions that bound allows, since the shortest token, @item: and a one-character id, takes 7 characters. */
export const MENTIONS_MAX = Math.floor(MENTION_TOKENS_MAX / "@item:x".length);
/** The most characters of a mention's id. */
export const MENTION_ID_MAX = 200;
/** The most notes one read returns. */
export const NOTE_PAGE = 20;
/** The most bytes of a block's text that a read returns; a larger block comes with text and shown null, so a read's blocks and notes grow with its page and never with the file. */
export const BLOCK_TEXT_MAX = 64 * 1024;
// A note file holds its block's text twice, as written and as shown, and a block may be a whole diagram, so its bound is well above the largest artifact a write takes.
const NOTE_FILE_MAX = 4 * 1024 * 1024;
const VERSION_FORM = /^sha256:[0-9a-f]{64}$/;
const REPLY_ID = /^r-[0-9a-f]{16}$/;
const NEW_NOTE_ID = /^n-[0-9a-f]{16}$/;
const CARRIED_PREFIX = "c-";
const KINDS = new Set(["note", "reply", "edit", "state", "answer", "delivery", "route"]);
const GATE_ID = /^gate-[0-9a-f]{16}$/;
const OPTION_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The bounds of a question gate's parts, as a decision gate of an initiative takes them. */
const QUESTION_CONTEXT_MAX = 8000;
const OPTION_LABEL_MAX = 200;
const CONSEQUENCE_MAX = 300;
const RECOMMENDATION_MAX = 500;
const OPTIONS_MAX = 8;
const ANSWER_NOTE_MAX = 4000;
const STATES = new Set(["open", "addressed"]);
/** The states of a delivery to a session, and of a mention of a work item. */
export const SESSION_DELIVERY_STATES = ["pending", "delivered", "not-reached"];
export const ITEM_DELIVERY_STATES = ["kept", "reached"];
const DELIVERY_REASON_MAX = 1000;
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
// A Goes to value that a route names: the kind of continuation and the computer that carries it, as the review app lists it.
const GOES_TO = /^(now|wake|resume|new-session)@(machine-[0-9a-f]{16})$/;
/** A Goes to value read into its kind and machine id, or null for none or one of another form. */
export function goesToParts(value: any): { kind: string; machineId: string } | null {
  const match = typeof value === "string" ? GOES_TO.exec(value) : null;
  return match ? { kind: match[1], machineId: match[2] } : null;
}
// A Goes to value that holds a reply for the answer of a gate that the session asked about the note's document: with-answer@ and the gate's target.
const WITH_ANSWER = /^with-answer@((?:note-gate|approval|gate):[^\s\u0000-\u001f\u007f]{1,4000})$/;
/** The gate target that a with-answer Goes to value names, or null for a value of another form. */
export function withAnswerGate(value: any): string | null {
  const match = typeof value === "string" ? WITH_ANSWER.exec(value) : null;
  return match ? match[1] : null;
}
// The computer and Claude account that sent a reply on its way, as a route names them.
const storedSender = (by: any) => hasKeys(by, ["account", "machine"]) && nullableText(by.account, 200) && hasKeys(by.machine, ["id", "host"])
  && typeof by.machine.id === "string" && MACHINE_ID.test(by.machine.id) && textOf(by.machine.host, 0, 255);
const TYPES = new Set(["comment", "question"]);

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const hasKeys = (value: any, keys: string[]) => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const textOf = (value: any, min: number, max: number) => typeof value === "string" && value.length >= min && value.length <= max;
const nullableText = (value: any, max: number) => value === null || textOf(value, 1, max);
const noteText = (value: any) => textOf(value, 1, NOTE_TEXT_MAX) && value.trim() !== "";

export class NoteError extends Error {
  declare code: string;
  [detail: string]: unknown;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    // The tools report a note refusal as they report an artifact refusal, with its details beside its code.
    this.name = "ArtifactError";
    this.code = code;
    Object.assign(this, details);
  }
}
const fail = (code: string, message: string, details?: Record<string, unknown>) => new NoteError(code, message, details);

/** The store-relative folder of an artifact's notes: artifact-notes/<the artifact's location>. */
export const notesFolder = (scope: any, address: any) => path.posix.join(ARTIFACT_NOTES, artifactLocation(scope, address));

// A change file's name: its time with ":" and "." as "-", then "-", a random suffix, and ".json", so names never collide and name order is time order.
const nameTime = (at: string) => at.replace(/[:.]/g, "-");
const changeName = (at: string) => `${nameTime(at)}-${randomBytes(4).toString("hex")}.json`;
// The times this process writes only grow, so the changes of one call keep their order in their folder.
let lastAt = 0;
function nextTime() {
  lastAt = Math.max(Date.now(), lastAt + 1);
  return new Date(lastAt).toISOString();
}

/** Whether an author is of the form Prism writes: a person { type, name, host } or an agent { type, name, harness, model, workItem, session, startedBy, machine }. */
function storedAuthor(author: any) {
  if (author?.type === "person") return hasKeys(author, ["type", "name", "host"]) && textOf(author.name, 1, 200) && textOf(author.host, 0, 255);
  if (author?.type !== "agent" || !hasKeys(author, ["type", "name", "harness", "model", "workItem", "session", "startedBy", "machine"])) return false;
  return textOf(author.name, 1, 200) && nullableText(author.harness, 200) && nullableText(author.model, 200) && nullableText(author.workItem, 200)
    && textOf(author.session, 1, 200) && nullableText(author.startedBy, 200) && textOf(author.machine, 0, 255);
}

/** Whether two authors are the same one: a person by Git user name and host, an agent by its session. */
export const sameAuthor = (left: any, right: any) => left?.type === right?.type && (left.type === "person" ? left.name === right.name && left.host === right.host : left.session === right.session);

const storedMention = (mention: any) => hasKeys(mention, ["kind", "id"]) && (mention.kind === "item" || mention.kind === "session") && textOf(mention.id, 1, MENTION_ID_MAX);
/** Whether mentions of the form Prism writes take at most MENTION_TOKENS_MAX characters as their tokens, counted without building them. */
const mentionsFit = (mentions: any[]) => {
  if (mentions.length > MENTIONS_MAX) return false;
  let length = 0;
  for (const mention of mentions) length += 2 + mention.kind.length + mention.id.length;
  return length <= MENTION_TOKENS_MAX;
};
const storedMentions = (mentions: any) => Array.isArray(mentions) && mentions.length <= MENTIONS_MAX && mentions.every(storedMention) && mentionsFit(mentions)
  && new Set(mentions.map((mention: any) => `${mention.kind}:${mention.id}`)).size === mentions.length;
const storedBlock = (block: any) => hasKeys(block, ["index", "kind", "text", "shown"]) && Number.isSafeInteger(block.index) && block.index >= 0
  && BLOCK_KINDS.includes(block.kind) && typeof block.text === "string" && typeof block.shown === "string";
/** Whether a note's words are of the form Prism writes on its block: null, or { text, start } that the block's shown text holds at start. */
const storedWords = (words: any, block: any) => words === null
  || (hasKeys(words, ["text", "start"]) && block.kind !== "file" && textOf(words.text, 1, NOTE_WORDS_MAX) && words.text.trim() !== ""
    && Number.isSafeInteger(words.start) && words.start >= 0 && block.shown.slice(words.start, words.start + words.text.length) === words.text);

// A question's options are those of a decision gate: one to eight { id, label, consequence } with distinct lowercase slug ids, or null for a free answer.
const storedOptions = (options: any) => options === null || (Array.isArray(options) && options.length >= 1 && options.length <= OPTIONS_MAX
  && options.every((option: any) => hasKeys(option, ["id", "label", "consequence"]) && OPTION_ID.test(option.id) && textOf(option.label, 1, OPTION_LABEL_MAX) && option.label.trim() !== ""
    && textOf(option.consequence, 1, CONSEQUENCE_MAX) && option.consequence.trim() !== "")
  && new Set(options.map((option: any) => option.id)).size === options.length);
// A recommendation names one of the options with why, or only why for a free answer.
const storedRecommended = (recommended: any, options: any) => hasKeys(recommended, ["option", "reason"]) && textOf(recommended.reason, 1, RECOMMENDATION_MAX) && recommended.reason.trim() !== ""
  && (recommended.option === null ? options === null : options !== null && options.some((option: any) => option.id === recommended.option));
/** Whether a question's gate is of the form Prism writes: { id, kind: "decision", question, context, options, recommended, initiative }. */
const storedGate = (gate: any, text: string) => hasKeys(gate, ["id", "kind", "question", "context", "options", "recommended", "initiative"]) && GATE_ID.test(gate.id) && gate.kind === "decision"
  && gate.question === text && textOf(gate.context, 1, QUESTION_CONTEXT_MAX) && gate.context.trim() !== "" && storedOptions(gate.options)
  && storedRecommended(gate.recommended, gate.options) && nullableText(gate.initiative, 200);
const NOTE_KEYS = ["kind", "location", "version", "block", "words", "type", "text", "author", "mentions", "at"];

const FORMS: Record<string, { keys: string[]; check: (value: any) => boolean }> = {
  note: {
    keys: NOTE_KEYS,
    check: (value) => textOf(value.location, 1, 4096) && VERSION_FORM.test(value.version) && storedBlock(value.block) && storedWords(value.words, value.block)
      && TYPES.has(value.type) && noteText(value.text) && storedAuthor(value.author) && storedMentions(value.mentions)
  },
  // A question note's first file holds its gate beside what every note's holds, so the gate lives and moves with the note.
  question: {
    keys: [...NOTE_KEYS, "gate"],
    check: (value) => value.type === "question" && FORMS.note.check(value) && storedGate(value.gate, value.text)
  },
  // A person's answer to a question's gate, or its withdrawal without an answer, which choice null and withdrawn true record.
  answer: {
    keys: ["kind", "gate", "choice", "note", "withdrawn", "by", "at"],
    check: (value) => GATE_ID.test(value.gate) && value.by?.type === "person" && storedAuthor(value.by) && typeof value.withdrawn === "boolean"
      && (value.choice === null || (typeof value.choice === "string" && OPTION_ID.test(value.choice))) && nullableText(value.note, ANSWER_NOTE_MAX)
      && (value.withdrawn ? value.choice === null && value.note === null : value.choice !== null || value.note !== null)
  },
  reply: { keys: ["kind", "reply", "text", "author", "mentions", "at"], check: (value) => REPLY_ID.test(value.reply) && noteText(value.text) && storedAuthor(value.author) && storedMentions(value.mentions) },
  edit: { keys: ["kind", "reply", "text", "mentions", "author", "at"], check: (value) => (value.reply === null || REPLY_ID.test(value.reply)) && noteText(value.text) && storedAuthor(value.author) && storedMentions(value.mentions) },
  state: { keys: ["kind", "state", "by", "at"], check: (value) => STATES.has(value.state) && storedAuthor(value.by) },
  // Where a note or one of its replies stands with a session it was sent to, or with a work item it mentions: each change of that state is a file of its own,
  // written by the review app that stored it or by the session's own Prism server that showed it, so every machine that shares the store shows it.
  delivery: {
    keys: ["kind", "reply", "to", "state", "reason", "at"],
    check: (value) => (value.reply === null || REPLY_ID.test(value.reply)) && storedMention(value.to)
      && (value.to.kind === "session" ? SESSION_DELIVERY_STATES : ITEM_DELIVERY_STATES).includes(value.state) && nullableText(value.reason, DELIVERY_REASON_MAX)
  },
  // Where a person's note or reply to a session was sent: the session by its holder id, the Goes to value or null, and the computer and account that sent it,
  // never the session's harness id or anything of the text; a release that does not know the kind leaves the file out.
  route: {
    keys: ["kind", "reply", "to", "goesTo", "by", "at"],
    check: (value) => (value.reply === null || REPLY_ID.test(value.reply)) && storedMention(value.to) && value.to.kind === "session"
      && (value.goesTo === null || goesToParts(value.goesTo) !== null || withAnswerGate(value.goesTo) !== null) && storedSender(value.by)
  }
};

/**
 * The change that a note file's name and bytes hold, or null for a file that is not in the exact form Prism writes:
 * a name of the change form whose time part is the change's at, one line of JSON with exactly its kind's keys, and every value of the form and size that Prism writes.
 */
export function storedChange(name: string, bytes: any) {
  if (!bytes || bytes.length > NOTE_FILE_MAX || !ARTIFACT_NOTE_FILE.test(name)) return null;
  let value;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.replace(/\n$/, "").includes("\n")) return null;
    value = parseStoreJson(text);
  } catch { return null; }
  if (!isRecord(value) || typeof value.kind !== "string" || !KINDS.has(value.kind)) return null;
  // A comment's first file holds no gate, and a question's holds one.
  const form = FORMS[value.kind === "note" && value.type === "question" ? "question" : value.kind];
  if (!hasKeys(value, form.keys) || !form.check(value)) return null;
  if (!storedTime(value.at) || !name.startsWith(`${nameTime(value.at)}-`)) return null;
  return value;
}

/** The bytes of a regular note file of at most NOTE_FILE_MAX bytes, or null: opened without following a link and without blocking. */
async function readNoteFile(target: string) {
  // A file of a known store is read through its read layer, which answers a file it already read while the file is the one it read.
  const kept = storeFileOf(target);
  if (kept) {
    const file = await kept.layer.file(kept.relative, NOTE_FILE_MAX).catch(() => null);
    return file?.bytes ?? null;
  }
  if (!constants.O_NOFOLLOW && !(await lstat(target).catch(() => null))?.isFile()) return null;
  let handle;
  try { handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0)); }
  catch { return null; }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > NOTE_FILE_MAX) return null;
    const buffer = Buffer.alloc(info.size + 1);
    let filled = 0;
    for (let read; filled < buffer.length && (read = (await handle.read(buffer, filled, buffer.length - filled, filled)).bytesRead) > 0;) filled += read;
    return filled > info.size ? null : buffer.subarray(0, filled);
  } catch { return null; }
  finally { await handle.close().catch(() => {}); }
}

type Entry = { name: string; folder: boolean; file: boolean };
const byName = (left: Entry, right: Entry) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0;

// The entries of a folder in name order, or [] for a missing folder, read one batch at a time and no further than a store tree's files, which no folder a sync brings holds more of.
async function folderEntries(target: string) {
  const entries: Entry[] = [];
  let folder;
  try { folder = await opendir(target, { bufferSize: 128 }); }
  catch (error) { if (["ENOENT", "ENOTDIR"].includes(error.code)) return entries; throw error; }
  try {
    for await (const entry of folder) {
      entries.push({ name: entry.name, folder: entry.isDirectory(), file: entry.isFile() });
      if (entries.length > STORE_TREE_FILES_MAX) break;
    }
  } finally { await folder.close().catch(() => {}); }
  return entries.sort(byName);
}

// A store sync bounds no note folder's entries, so every reader keeps the same ones whatever order the file system lists them in:
// of an artifact's notes the first NOTE_FOLDERS_KEPT folders by name, and of a note's change files the first FILES_PER_NOTE_MAX by name, which are its oldest.
// An artifact holds at most NOTES_PER_ARTIFACT_MAX notes and as many carried-over comments.
const NOTE_FOLDERS_KEPT = 2 * NOTES_PER_ARTIFACT_MAX;
const keptFolders = (entries: Entry[]) => entries.filter((entry) => entry.folder && NOTE_ID.test(entry.name)).slice(0, NOTE_FOLDERS_KEPT);
const keptFiles = (entries: Entry[]) => entries.filter((entry) => entry.file && ARTIFACT_NOTE_FILE.test(entry.name)).slice(0, FILES_PER_NOTE_MAX);

// The folder of an artifact's notes, or null when a link at artifact-notes/ or a folder below it would lead a read elsewhere.
const resolvedFolder = (seen: any, scope: any, address: any) => resolveStatusFile(seen, notesFolder(scope, address)).catch(() => null);

/**
 * Every note folder of an artifact with its change files in name order, as [{ id, target, files: [{ name, target, change }] }], change null for a file that holds none,
 * and a note's first change holding its written block as { index, kind, hash, bytes } without its text, which keptChange explains.
 */
async function noteFolders(seen: any, scope: any, address: any) {
  const target = await resolvedFolder(seen, scope, address);
  if (!target) return [];
  const folders = [];
  for (const entry of keptFolders(await folderEntries(target))) {
    const folder = path.join(target, entry.name);
    const files = [];
    for (const file of keptFiles(await folderEntries(folder))) {
      const at = path.join(folder, file.name);
      files.push({ name: file.name, target: at, change: await keptChange(at, file.name) });
    }
    folders.push({ id: entry.name, target: folder, files });
  }
  return folders;
}

/**
 * What an artifact's note folder holds, for an update that moves or removes the artifact, or creates one at its location, while the caller holds the store's artifact lock:
 * every regular file below a note folder, as { relative, target, bytes }, with relative its path below the artifact's notes folder; a folder behind a link holds nothing Prism reads or removes.
 * Every such file is listed, so a removal leaves none behind, and only the files that a read keeps carry their bytes, so a move carries what readers show and memory stays within a read's bound.
 */
export async function noteFilesOf(seen: any, scope: any, address: any) {
  const target = await resolvedFolder(seen, scope, address);
  if (!target) return [];
  const found = [];
  let listed = 0;
  const entries = await folderEntries(target);
  const kept = new Set(keptFolders(entries).map((entry) => entry.name));
  for (const entry of entries) {
    if (!entry.folder) continue;
    const files = await folderEntries(path.join(target, entry.name));
    const keptHere = kept.has(entry.name) ? new Set(keptFiles(files).map((file) => file.name)) : new Set();
    for (const file of files) {
      if (!file.file) continue;
      if ((listed += 1) > STORE_TREE_FILES_MAX) return found;
      const at = path.join(target, entry.name, file.name);
      found.push({ relative: `${entry.name}/${file.name}`, target: at, bytes: keptHere.has(file.name) ? await readNoteFile(at) : null });
    }
  }
  return found;
}

/** The store path that a note change takes in the notes folder of another location. */
export const movedNotePath = (scope: any, address: any, relative: string) => `${notesFolder(scope, address)}/${relative}`;

/** The file that a note change takes in the notes folder of another location, with its bytes as they are. */
export const movedNoteFile = (seen: any, scope: any, address: any, relative: string) => resolveStatusFile(seen, movedNotePath(scope, address, relative));

// A small cache that forgets its least recently used entries past a count and a size in all.
class Recent<T> {
  private entries = new Map<string, { value: T; size: number }>();
  private size = 0;
  constructor(private count: number, private bytes: number) {}
  get(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key: string, value: T, size = 0) {
    const held = this.entries.get(key);
    if (held) { this.size -= held.size; this.entries.delete(key); }
    this.entries.set(key, { value, size });
    this.size += size;
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.count && this.size <= this.bytes) break;
      this.entries.delete(oldest);
      this.size -= entry.size;
    }
  }
}

// A change file never changes once written, since its name holds its time and a random suffix, so what a read takes from it is kept by its path and size:
// a later read stats each kept file and reads and parses only the files it has not seen, whatever the note files hold in all.
// A note's first change is kept without its block's text, which only a page's notes and a placement on text changed since need, so a kept change holds a reply's or note's own text and no block.
const changes = new Recent<any>(200000, 256 * 1024 * 1024);
const textHash = (text: string) => createHash("sha256").update(text).digest("hex");
type WrittenRef = { index: number; kind: BlockKind; hash: string; bytes: number };

// A change as a read keeps it: a note's block as { index, kind, hash, bytes }, any other change as it is.
function keptForm(change: any) {
  if (change?.kind !== "note") return change;
  const { block, ...rest } = change;
  return { ...rest, block: { index: block.index, kind: block.kind, hash: textHash(block.text), bytes: Buffer.byteLength(block.text) } satisfies WrittenRef };
}

/** The change a regular note file holds as a read keeps it, or null: parsed once per path and size, with the file's lstat when the caller took it. */
async function keptChange(target: string, name: string, stat: any = null) {
  return (await keptChangeRead(target, name, stat)).change;
}

/** keptChange's change, with whether it is settled at the file's stamp: taken from its whole bytes, read now or before, or from a size no read takes, rather than from a failed or interrupted read that a later call may repeat. */
async function keptChangeRead(target: string, name: string, stat: any = null) {
  const info = stat ?? await lstat(target).catch(() => null);
  if (!info?.isFile()) return { change: null, read: false };
  // A file over the limit is never read at its size, so it holds no change until its stamp changes.
  if (Number(info.size) > NOTE_FILE_MAX) return { change: null, read: true };
  const key = `${target}\0${info.size}`;
  const known = changes.get(key);
  if (known !== undefined) return { change: known, read: true };
  const bytes = await readNoteFile(target);
  const change = bytes ? keptForm(storedChange(name, bytes)) : null;
  // A file that changed size while it was read is a file being replaced, which a later read takes as it then is.
  const read = bytes?.length === Number(info.size);
  if (read) changes.set(key, change, change?.kind === "note" ? 1024 + Buffer.byteLength(change.text) + 64 * change.mentions.length + Buffer.byteLength(JSON.stringify(change.mentions)) : Number(info.size));
  return { change, read };
}

// The whole block that a note's first file holds, read again when a read returns it or places the note on text changed since; small blocks are kept a while.
const writtenBlocks = new Recent<WrittenBlock>(512, 32 * 1024 * 1024);
async function writtenBlockAt(target: string, name: string, hash: string): Promise<WrittenBlock | null> {
  const key = `${target}\0${hash}`;
  const known = writtenBlocks.get(key);
  if (known) return known;
  const bytes = await readNoteFile(target);
  const change = bytes ? storedChange(name, bytes) : null;
  if (change?.kind !== "note" || textHash(change.block.text) !== hash) return null;
  const block = { index: change.block.index, kind: change.block.kind, text: change.block.text, shown: change.block.shown };
  if (Buffer.byteLength(block.text) <= BLOCK_TEXT_MAX) writtenBlocks.set(key, block, 2 * Buffer.byteLength(block.text) + Buffer.byteLength(block.shown));
  return block;
}

// The hash of each block's text of one version, and its blocks by that hash, made once per blocks array.
const hashLookups = new WeakMap<Block[], { hashes: string[]; byHash: Map<string, Block> }>();
function blockHashes(blocks: Block[]) {
  let found = hashLookups.get(blocks);
  if (found) return found;
  found = { hashes: [], byHash: new Map() };
  for (const block of blocks) {
    const hash = textHash(block.text);
    found.hashes[block.index] = hash;
    if (!found.byHash.has(hash)) found.byHash.set(hash, block);
  }
  hashLookups.set(blocks, found);
  return found;
}

// Where a note shows on a version, kept by its first file and that version, since neither changes.
// A block of the version with the written text's hash places the note as its text would, so a placement reads the written block again only when no block of the version holds its text.
const placements = new Recent<Placement>(100000, Infinity);
const GONE: Placement = { status: "gone", index: null, line: null, words: null };
async function notePlacement(model: any, blocks: Block[], artifact: Artifact): Promise<Placement> {
  const ref = model.block as WrittenRef;
  const key = `${model.firstTarget}\0${ref.hash}\0${isMarkdown(artifact.name)}\0${artifact.version}`;
  const known = placements.get(key);
  if (known) return known;
  const { hashes, byHash } = blockHashes(blocks);
  const sameVersion = model.version === artifact.version;
  let written: WrittenBlock | null;
  if (ref.kind === "file") {
    // A note on a file block is placed by whether the file's text is the written one, never by its words.
    const file = blocks.length === 1 && blocks[0].kind === "file" ? blocks[0] : null;
    written = { index: ref.index, kind: "file", text: file && hashes[0] === ref.hash ? file.text : `${file?.text ?? ""}\0`, shown: "" };
  } else {
    const match = byHash.get(ref.hash);
    written = match ? { index: ref.index, kind: ref.kind, text: match.text, shown: match.shown } : await writtenBlockAt(model.firstTarget, model.firstFile, ref.hash);
  }
  if (!written) return GONE;
  const placement = placeNote({ block: written, words: model.words, sameVersion }, blocks);
  placements.set(key, placement);
  return placement;
}

/** A block as a read returns it: its text and shown null when its text holds more than BLOCK_TEXT_MAX bytes. */
const boundedBlock = (block: WrittenBlock) => Buffer.byteLength(block.text) > BLOCK_TEXT_MAX ? { index: block.index, kind: block.kind, text: null, shown: null } : block;

// The block a note was written on as a read returns it: a carried-over comment's from the version that the history holds, a note's from its first file when it holds at most BLOCK_TEXT_MAX bytes.
// With whole, as the review app reads it, the block comes whole whatever its size.
async function returnedBlock(model: any, whole = false) {
  if (model.carriedOver) return model.block === null ? null : whole ? model.block : boundedBlock(model.block);
  const ref = model.block as WrittenRef;
  const unread = { index: ref.index, kind: ref.kind, text: null, shown: null };
  if (ref.bytes > BLOCK_TEXT_MAX && !whole) return unread;
  const block = await writtenBlockAt(model.firstTarget, model.firstFile, ref.hash);
  return block ? { index: block.index, kind: block.kind, text: block.text, shown: block.shown } : unread;
}

// A version is the hash of its bytes, so its text and its blocks never change: both are kept by version, the blocks also by whether the file is Markdown, which decides how it splits.
const versionTexts = new Recent<string>(256, 64 * 1024 * 1024);
const versionBlocks = new Recent<Block[]>(256, 64 * 1024 * 1024);
const isMarkdown = (name: string) => name.toLowerCase().endsWith(".md");

/** The blocks of one version of an artifact, split once and kept: every read of that version, and every carried-over comment on it, shares them, so a caller never changes them. */
function blocksOf(name: string, version: string, content: string) {
  const key = `${isMarkdown(name)}\0${version}`;
  let blocks = versionBlocks.get(key);
  if (!blocks) { blocks = documentBlocks(name, content); versionBlocks.set(key, blocks, Buffer.byteLength(content) * 2); }
  return blocks;
}

// What the record store's history holds of an artifact as of the store's HEAD: each version by its blob, from its newest HISTORY_REVISIONS_MAX revisions.
// A version the history does not hold stays a miss until the HEAD moves, so a read with many comments on lost versions asks Git for the HEAD and nothing else.
const histories = new Recent<{ head: string; blobs: Map<string, { id: string; size: number }> }>(256, Infinity);
const HISTORY_REVISIONS_MAX = 500;
// The most bytes of blobs that one listing of an artifact's history hashes, and that one Git command hands over, so a listing runs a few Git commands whatever the history holds.
const HISTORY_BYTES_MAX = 128 * 1024 * 1024;
const BATCH_BYTES_MAX = 48 * 1024 * 1024;
const VERSION_BYTES_MAX = 16 * 1024 * 1024;
// A blob's id names its bytes, so the version it holds is kept by that id across HEAD moves, and a listing rebuilt after one reads and hashes only blobs it has not hashed before.
const blobVersions = new Recent<string>(100000, Infinity);
const versionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

// The blobs that git cat-file --batch printed, by id.
function batchBlobs(stdout: Buffer) {
  const blobs = new Map<string, Buffer>();
  for (let at = 0; at < stdout.length;) {
    const end = stdout.indexOf(10, at);
    if (end === -1) break;
    const header = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(stdout.subarray(at, end).toString("latin1"));
    if (!header) { at = end + 1; continue; }
    const size = Number(header[2]);
    blobs.set(header[1], stdout.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return blobs;
}

// The bytes of blobs by id, in as few Git commands as their sizes allow.
async function readBlobs(base: string, blobs: { id: string; size: number }[]) {
  const found = new Map<string, Buffer>();
  for (let first = 0; first < blobs.length;) {
    let last = first, bytes = 0;
    while (last < blobs.length && (last === first || bytes + blobs[last].size <= BATCH_BYTES_MAX)) bytes += blobs[last++].size;
    const listed = await runGit(base, ["cat-file", "--batch"], { input: blobs.slice(first, last).map((blob) => `${blob.id}\n`).join("") }).catch(() => null);
    if (listed?.ok) for (const [id, value] of batchBlobs(listed.stdout)) found.set(id, value);
    first = last;
  }
  return found;
}

const textOfBytes = (bytes: Buffer) => { try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; } };

/**
 * The text of each of an artifact's earlier versions that a read needs, by version, from the record store's history, null for one the history does not hold or that is no UTF-8 text:
 * a version once found is kept, and a listing of the history is kept until the store's HEAD moves, so a read runs a bounded number of Git commands however many comments and revisions there are.
 */
async function versionTextsOf(seen: any, location: string, wanted: Set<string>) {
  const texts = new Map<string, string | null>();
  const missing = [];
  for (const version of wanted) {
    const known = versionTexts.get(version);
    if (known !== undefined) texts.set(version, known); else missing.push(version);
  }
  if (!missing.length) return texts;
  const base = seen.store.base;
  const file = `${ARTIFACTS}/${location}`;
  const resolved = await runGit(base, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => null);
  const head = resolved?.ok ? resolved.text : "";
  const key = `${base}\0${location}`;
  let history = histories.get(key);
  let fetched = new Map<string, Buffer>();
  if (!history || history.head !== head) {
    history = { head, blobs: new Map() };
    const listed = head ? await runGit(base, ["log", "--format=%H", `-n${HISTORY_REVISIONS_MAX}`, "--", file]).catch(() => null) : null;
    const revisions = listed?.ok ? listed.text.split("\n").filter(Boolean) : [];
    const checked = revisions.length ? await runGit(base, ["cat-file", "--batch-check"], { input: revisions.map((revision) => `${revision}:${file}\n`).join("") }).catch(() => null) : null;
    const blobs = new Map<string, number>();
    for (const line of checked?.ok ? checked.text.split("\n") : []) {
      const found = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(line);
      if (found && Number(found[2]) <= VERSION_BYTES_MAX) blobs.set(found[1], Number(found[2]));
    }
    let bytes = 0;
    const unknown = [];
    for (const [id, size] of blobs) {
      const known = blobVersions.get(id);
      if (known !== undefined) history.blobs.set(known, { id, size }); else unknown.push({ id, size });
    }
    const read = unknown.filter((blob) => (bytes += blob.size) <= HISTORY_BYTES_MAX);
    fetched = read.length ? await readBlobs(base, read) : new Map();
    for (const [id, value] of fetched) {
      const version = versionOf(value);
      blobVersions.set(id, version);
      history.blobs.set(version, { id, size: value.length });
    }
    histories.set(key, history);
  }
  const needed = missing.map((version) => history!.blobs.get(version)).filter((blob) => blob !== undefined && !fetched.has(blob.id));
  if (needed.length) for (const [id, value] of await readBlobs(base, needed as { id: string; size: number }[])) fetched.set(id, value);
  for (const version of missing) {
    const blob = history.blobs.get(version);
    const value = blob === undefined ? undefined : fetched.get(blob.id);
    const text = value === undefined || versionOf(value) !== version ? null : textOfBytes(value);
    if (text !== null) versionTexts.set(version, text, Buffer.byteLength(text));
    texts.set(version, text);
  }
  return texts;
}

// The 1-based number of lines of a version as get_artifact numbers them.
const lineCount = (content: string) => { const lines = content.split("\n"); return lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length; };

/** The block a comment from before notes was written at: the block holding its line on its version, or the nearest block before a line that holds none, or null past the version's end. */
function commentBlock(blocks: Block[], content: string, line: number): WrittenBlock | null {
  if (line > lineCount(content)) return null;
  const block = blockAtLine(blocks, line) ?? blocks.filter((candidate) => candidate.endLine < line).at(-1) ?? blocks.find((candidate) => candidate.startLine > line) ?? null;
  return block ? { index: block.index, kind: block.kind, text: block.text, shown: block.shown } : null;
}

type Artifact = { name: string; content: string; version: string };

/**
 * The notes of an artifact as a read shows them on one of its versions, oldest first by their first file's time and then id, each with the facts that refusals and limits need:
 * { blocks, notes: [{ note, author, files }] }, where note is the note as get_artifact returns it and files the number of change files in its folder.
 */
async function readModel(seen: any, scope: any, address: any, artifact: Artifact) {
  const blocks = blocksOf(artifact.name, artifact.version, artifact.content);
  const location = artifactLocation(scope, address);
  const folders = new Map((await noteFolders(seen, scope, address)).map((folder) => [folder.id, folder]));
  const models = [];
  const base = (id: string, start: any, extra: any) => ({ id, ...start, files: folders.get(id)?.files ?? [], ...extra });
  for (const folder of folders.values()) {
    if (!NEW_NOTE_ID.test(folder.id)) continue;
    const first = folder.files.find((file) => file.change?.kind === "note");
    if (!first) continue;
    const value = first.change;
    models.push(base(folder.id, { type: value.type, author: value.author, at: value.at, version: value.version, block: value.block, words: value.words, text: value.text, mentions: value.mentions, gate: value.gate ?? null, carriedOver: null, firstFile: first.name, firstTarget: first.target }, {}));
  }
  // A comment that people left before notes existed is an open note at the block holding its line on its version, which the record store's history gives by the version's hash.
  const comments = (await commentFolderOf(seen, scope, address)).entries.filter((entry: any) => entry.comment);
  const earlier = await versionTextsOf(seen, location, new Set(comments.map(({ comment }: any) => comment.version).filter((version: string) => version !== artifact.version)));
  for (const { name, comment } of comments) {
    const id = name.slice(0, -".json".length);
    const content = comment.version === artifact.version ? artifact.content : earlier.get(comment.version) ?? null;
    const block = content === null ? null : commentBlock(blocksOf(artifact.name, comment.version, content), content, comment.line);
    models.push(base(`${CARRIED_PREFIX}${id}`, {
      type: "comment", author: { type: "person", name: comment.author.name, host: comment.author.host }, at: comment.at, version: comment.version, block, words: null, text: comment.text,
      mentions: [], gate: null, carriedOver: { comment: id, line: comment.line }, firstFile: null
    }, {}));
  }
  const notes = [];
  for (const model of models) {
    const placement = model.carriedOver ? placeNote({ block: model.block, words: null, sameVersion: model.version === artifact.version }, blocks) : await notePlacement(model, blocks, artifact);
    notes.push(buildNote(model, placement));
  }
  notes.sort((left, right) => left.note.at < right.note.at ? -1 : left.note.at > right.note.at ? 1 : left.note.id < right.note.id ? -1 : left.note.id > right.note.id ? 1 : 0);
  return { blocks, notes, location };
}

const FINAL_DELIVERY = new Set(["delivered", "reached"]);
/** The key of one delivery: the reply it belongs to, or the note itself, and its session or work item. */
export const deliveryKey = (reply: string | null, to: { kind: string; id: string }) => `${reply ?? ""}\0${to.kind}:${to.id}`;

/**
 * The deliveries that a note's delivery changes, in name order, record, by the reply they belong to or null for the note itself, each a session's { session, state, reason, at } or a work item's { item, state, at },
 * in the order each was first sent: a delivery that reached its session stays delivered, and a mention that reached a session stays reached, whatever a later file says,
 * so a review app that recorded a session not reached after the session had read the note never undoes that; otherwise the latest file decides.
 */
export function deliveriesOf(changes: any[]) {
  const found = new Map<string, any>();
  // The latest route of each delivery, which says where it was sent.
  const routes = new Map<string, any>();
  for (const change of changes) if (change?.kind === "route") routes.set(deliveryKey(change.reply, change.to), change);
  for (const change of changes) {
    if (change?.kind !== "delivery") continue;
    const key = deliveryKey(change.reply, change.to);
    if (FINAL_DELIVERY.has(found.get(key)?.state)) continue;
    found.set(key, { reply: change.reply, to: change.to, state: change.state, reason: change.reason, at: change.at });
  }
  const byReply = new Map<string | null, any[]>();
  for (const value of found.values()) {
    const entry = value.to.kind === "session" ? { session: value.to.id, state: value.state, reason: value.reason, at: value.at, goesTo: routeGoesTo(routes.get(deliveryKey(value.reply, value.to))) } : { item: value.to.id, state: value.state, at: value.at };
    byReply.set(value.reply, [...(byReply.get(value.reply) ?? []), entry]);
  }
  return byReply;
}

// Where a route sent its delivery, { kind, machine }, with the machine's id until a read names its host, or { kind: "with-answer", gate, question } for one held
// for a gate's answer, with the question until a read names it; null for a route that names no target.
function routeGoesTo(route: any) {
  const gate = route ? withAnswerGate(route.goesTo) : null;
  if (gate) return { kind: "with-answer", gate, question: null };
  const parts = route ? goesToParts(route.goesTo) : null;
  if (!parts) return null;
  return { kind: parts.kind, machine: parts.machineId === route.by.machine.id ? route.by.machine.host : parts.machineId };
}

/** A note's or reply's deliveries with each work item it mentions that no session read yet, which is kept for the agents that start on it, from the time it was written. */
const withKeptItems = (deliveries: any[], mentions: any[], at: string) => [
  ...deliveries,
  ...mentions.filter((mention) => mention.kind === "item" && !deliveries.some((entry) => entry.item === mention.id)).map((mention) => ({ item: mention.id, state: "kept", at }))
];

// A note from its first record and its change files in name order: replies, edits of the note's and each reply's text by their own author, and every change of state.
// Its block is filled in by returnedNote for the notes that a read returns.
function buildNote(model: any, placement: Placement) {
  let text = model.text, mentions = model.mentions, textAt = model.at;
  const earlierTexts: any[] = [];
  const stateHistory: any[] = [];
  const replies = new Map<string, any>();
  let answer: any = null;
  for (const file of model.files) {
    const change = file.change;
    if (!change || file.name === model.firstFile || change.kind === "note") continue;
    // A question's gate takes the first answer or withdrawal of its own id, and a later one changes nothing, also when two machines wrote both before either synced.
    if (change.kind === "answer") {
      if (model.gate && change.gate === model.gate.id && answer === null) answer = change;
      continue;
    }
    if (change.kind === "reply" && !replies.has(change.reply)) {
      replies.set(change.reply, { id: change.reply, author: change.author, at: change.at, text: change.text, edited: false, earlierTexts: [], mentions: change.mentions, deliveries: [], textAt: change.at });
    } else if (change.kind === "edit" && change.reply === null && sameAuthor(change.author, model.author)) {
      earlierTexts.push({ text, at: textAt });
      text = change.text; mentions = change.mentions; textAt = change.at;
    } else if (change.kind === "edit" && change.reply !== null && replies.has(change.reply) && sameAuthor(change.author, replies.get(change.reply).author)) {
      const reply = replies.get(change.reply);
      reply.earlierTexts.push({ text: reply.text, at: reply.textAt });
      Object.assign(reply, { text: change.text, mentions: change.mentions, edited: true, textAt: change.at });
    } else if (change.kind === "state") {
      stateHistory.push({ state: change.state, by: change.by, at: change.at });
    }
  }
  // A delivery of a reply that the note does not hold is left out, as a reply's edit is.
  const deliveries = deliveriesOf(model.files.map((file: any) => file.change));
  for (const [id, reply] of replies) reply.deliveries = withKeptItems(deliveries.get(id) ?? [], reply.mentions, reply.at);
  const note = {
    id: model.id, type: model.type, state: stateHistory.at(-1)?.state ?? "open", author: model.author, at: model.at, version: model.version, block: null as any, words: model.words, placement,
    text, edited: earlierTexts.length > 0, earlierTexts, mentions, deliveries: withKeptItems(deliveries.get(null) ?? [], mentions, model.at), stateHistory,
    replies: [...replies.values()].map(({ textAt, ...reply }) => { void textAt; return reply; }), gate: model.gate ? questionGate(model.gate, model.at, answer) : null, carriedOver: model.carriedOver
  };
  return { note, model, author: model.author, files: model.files.length, replies: new Map([...replies].map(([id, reply]) => [id, reply.author])) };
}

/**
 * A question's gate as a read returns it: { id, kind, question, context, options, recommended, initiative, askedAt, status, answer, withdrawn },
 * status pending, answered, or withdrawn, answer { choice, note, answeredAt, by } once answered, and withdrawn { at, by } once withdrawn without an answer.
 */
function questionGate(gate: any, askedAt: string, answer: any) {
  const answered = answer && !answer.withdrawn ? { choice: answer.choice, note: answer.note, answeredAt: answer.at, by: answer.by } : null;
  const withdrawn = answer?.withdrawn ? { at: answer.at, by: { name: answer.by.name, host: answer.by.host } } : null;
  return { ...gate, askedAt, status: answered ? "answered" : withdrawn ? "withdrawn" : "pending", answer: answered, withdrawn };
}

/** A note as a read returns it, with the block it was written on bounded as blocks are, or whole for the review app. */
// The host of a computer that a delivery was sent to, from its record in the store's computers/ folder, or null when the store holds none that reads.
async function computerHost(seen: any, id: string): Promise<string | null> {
  if (!MACHINE_ID.test(id) || typeof seen?.store?.base !== "string") return null;
  try {
    const file = await storeReads(seen.store.base).file(`computers/${id}.json`, 64 * 1024);
    if (!file?.bytes) return null;
    const value = parseStoreJson(file.bytes.toString("utf8"));
    return isRecord(value) && isRecord(value.machine) && value.machine.id === id && textOf(value.machine.host, 1, 255) ? value.machine.host : null;
  } catch {
    return null;
  }
}

// The question of a gate that a held delivery waits for, read once per read, or null when it cannot be read.
async function heldQuestion(seen: any, gate: string): Promise<string | null> {
  if (typeof seen?.root !== "string") return null;
  try {
    const { heldGate } = await import("./store-artifacts.mjs");
    return (await heldGate(seen.root, gate))?.question ?? null;
  } catch {
    return null;
  }
}

// The deliveries of a note and its replies with each Goes to naming its computer by host, and a held one its gate's question, as a read returns them.
async function namedDeliveries(seen: any, note: any) {
  const hosts = new Map<string, string>();
  const questions = new Map<string, string | null>();
  const name = async (deliveries: any[]) => {
    const named = [];
    for (const delivery of deliveries) {
      if (delivery.goesTo?.kind === "with-answer") {
        if (!questions.has(delivery.goesTo.gate)) questions.set(delivery.goesTo.gate, await heldQuestion(seen, delivery.goesTo.gate));
        named.push({ ...delivery, goesTo: { ...delivery.goesTo, question: questions.get(delivery.goesTo.gate) } });
        continue;
      }
      const machine = delivery.goesTo?.machine;
      if (typeof machine !== "string" || !MACHINE_ID.test(machine)) { named.push(delivery); continue; }
      if (!hosts.has(machine)) hosts.set(machine, await computerHost(seen, machine) ?? "another computer");
      named.push({ ...delivery, goesTo: { ...delivery.goesTo, machine: hosts.get(machine) } });
    }
    return named;
  };
  const replies = [];
  for (const reply of note.replies) replies.push({ ...reply, deliveries: await name(reply.deliveries) });
  return { deliveries: await name(note.deliveries), replies };
}

const returnedNote = async (entry: { note: any; model: any }, whole = false, seen: any = null) => ({ ...entry.note, ...(await namedDeliveries(seen, entry.note)), block: await returnedBlock(entry.model, whole) });

/**
 * What people wrote in an artifact's notes while a gate waited, as the gate's answer carries it: { notes, settle }, with notes oldest first as { note, reply, text, author, at, held, given }, given true for a held reply that already reached that session with the answer.
 * A read by a session, reader its holder id, carries each reply held for the answer of the gate that target names to that session, whatever its time, with held true,
 * and settle lists those still pending, which the answer delivers; a reply held for another session is that session's and is left out, and reaches it as a plain delivery.
 * The rest are the notes and replies by people written after since and no later than until, either bound null for none, with held false.
 * A read with no reader, such as the review app's, marks held each reply held for the gate's answer and settles nothing.
 * A comment carried over from before notes is left out, as personNotesSince leaves it.
 */
function notesWritten(entries: { note: any }[], { since, until, target, reader = null }: { since: string | null; until: string | null; target: string; reader?: string | null }) {
  const inWindow = (at: string) => (since === null || at > since) && (until === null || at <= until);
  const heldFor = (deliveries: any[]) => deliveries.filter((delivery) => delivery.session && delivery.goesTo?.kind === "with-answer" && delivery.goesTo.gate === target);
  const found: any[] = [];
  const settle: { note: string; reply: string | null; session: string; item: any }[] = [];
  const consider = (note: string, reply: string | null, written: any) => {
    if (written.author?.type !== "person") return;
    const held = heldFor(written.deliveries ?? []);
    const item = { note, reply, text: written.text, author: written.author, at: written.at };
    if (reader === null) {
      if (inWindow(written.at)) found.push({ ...item, held: held.length > 0 });
      return;
    }
    const mine = held.find((delivery) => delivery.session === reader);
    if (mine) {
      // One that reached the session already, with this answer or as it went with it, is marked given, so a later read never gives it again as new.
      const pending = mine.state === "pending";
      const entry = { ...item, held: true, ...(pending ? {} : { given: true }) };
      found.push(entry);
      if (pending) settle.push({ note, reply, session: reader, item: entry });
    } else if (!held.length && inWindow(written.at)) found.push({ ...item, held: false });
  };
  for (const { note } of entries) {
    if (note.carriedOver === null) consider(note.id, null, note);
    for (const reply of note.replies) consider(note.id, reply.id, reply);
  }
  return { notes: found.sort((left, right) => left.at < right.at ? -1 : left.at > right.at ? 1 : 0), settle };
}

/** The key under which an answer's held reply that a caller settles itself names its delivery, which JSON never writes. */
export const HELD_SETTLE = Symbol("prism.heldSettle");

// The notes of a gate's answer that one read carries, with each held reply that the answer delivers to its reader recorded delivered with it, in the notes of the artifact at location.
// A held reply that another read of the session gave meanwhile is marked given, so the session gets it as new only once.
// With settle false, each such reply instead names its delivery under HELD_SETTLE, for a caller that records only the ones it shows, with settleHeldNotes.
async function answerNotesRead(seen: any, location: string, written: ReturnType<typeof notesWritten>, settle = true) {
  if (!written.settle.length || typeof seen?.root !== "string") return written.notes;
  if (!settle) {
    for (const { item, ...delivery } of written.settle) item[HELD_SETTLE] = { root: seen.root, location, delivery };
    return written.notes;
  }
  const { deliverWithAnswer } = await import("./note-deliveries.mjs");
  const deliveries = written.settle.map(({ item: _item, ...delivery }) => delivery);
  const given = await deliverWithAnswer(seen.root, location, deliveries).catch(() => deliveries);
  written.settle.forEach(({ item }, index) => { if (!given.includes(deliveries[index])) item.given = true; });
  return written.notes;
}

/**
 * Records delivered with their answer the held replies among notes that a read with settle false returned and its caller is about to show,
 * and returns the notes among them that another read of the session gave meanwhile, which the caller leaves out so the session gets each only once.
 */
export async function settleHeldNotes(notes: any[], options: { directory?: string } = {}) {
  const { deliverWithAnswer } = await import("./note-deliveries.mjs");
  const byPlace = new Map<string, { root: string; location: string; deliveries: any[]; notes: any[] }>();
  for (const note of notes) {
    const named = note?.[HELD_SETTLE];
    if (!named) continue;
    const key = `${named.root}\0${named.location}`;
    if (!byPlace.has(key)) byPlace.set(key, { root: named.root, location: named.location, deliveries: [], notes: [] });
    byPlace.get(key)!.deliveries.push(named.delivery);
    byPlace.get(key)!.notes.push(note);
  }
  const taken = new Set<any>();
  for (const { root, location, deliveries, notes: own } of byPlace.values()) {
    const given = await deliverWithAnswer(root, location, deliveries, options).catch(() => deliveries);
    deliveries.forEach((delivery, index) => { if (!given.includes(delivery)) taken.add(own[index]); });
  }
  return taken;
}

const currentAnswerReader = async () => (await import("./note-deliveries.mjs")).answerReader();

/** What people wrote in an artifact's notes while a gate waited, as notesWritten gives it to this call's answer reader. */
export async function answerNotesOn(seen: any, scope: any, address: any, artifact: Artifact, window: { since: string | null; until: string | null; target: string }, { settle = true }: { settle?: boolean } = {}) {
  const written = notesWritten((await readModel(seen, scope, address, artifact)).notes, { ...window, reader: await currentAnswerReader() });
  return answerNotesRead(seen, artifactLocation(scope, address), written, settle);
}

// The note-gate target of a question on an artifact, as the review app names it.
const questionTarget = (scope: any, address: any, gate: string) => {
  const location = artifactLocation(scope, address);
  const folder = scopeFolder(scope);
  return `note-gate:${scope.label}:${folder === "" ? location : location.slice(folder.length + 1)}#${gate}`;
};

// A returned question note whose gate was answered carries in its answer's notes what people wrote on the artifact while it waited, when they wrote any.
async function withAnswerNotes(seen: any, returned: any, entries: { note: any }[], scope: any, address: any) {
  const gate = returned.gate;
  if (!gate?.answer) return returned;
  const written = notesWritten(entries, { since: gate.askedAt ?? null, until: gate.answer.answeredAt ?? null, target: questionTarget(scope, address, gate.id), reader: await currentAnswerReader() });
  const notes = await answerNotesRead(seen, artifactLocation(scope, address), written);
  return notes.length ? { ...returned, gate: { ...gate, answer: { ...gate.answer, notes } } } : returned;
}


/**
 * One page of the notes on an artifact as get_artifact returns them, with the blocks of the version it returns:
 * { notes, totalNotes, nextNoteOffset, blocks }, with at most NOTE_PAGE notes from the 1-based offset, oldest first,
 * and in index order each whole block that overlaps the read's lines from first to last, numbered as in the whole version, its text and shown null when its text holds more than BLOCK_TEXT_MAX bytes.
 */
export async function listNotes(seen: any, scope: any, address: any, artifact: Artifact, offset = 1, lines: { first: number; last: number }, { whole = false }: { whole?: boolean } = {}) {
  const { blocks, notes } = await readModel(seen, scope, address, artifact);
  const start = Math.min(offset, notes.length + 1) - 1;
  const page = notes.slice(start, start + NOTE_PAGE);
  const next = start + page.length;
  // The review app reads the whole version and shows every block and the block each note was written on whatever its size, so whole returns them unbounded.
  const shown = blocks.filter((block) => block.endLine >= lines.first && block.startLine <= lines.last)
    .map((block) => Buffer.byteLength(block.text) > BLOCK_TEXT_MAX && !whole ? { ...block, text: null, shown: null } : block);
  const returned = [];
  for (const entry of page) returned.push(await withAnswerNotes(seen, await returnedNote(entry, whole, seen), notes, scope, address));
  return { notes: returned, totalNotes: notes.length, nextNoteOffset: next < notes.length ? next + 1 : null, blocks: shown };
}

/**
 * One note of an artifact as the review app's note target reads it: { note, revision }, with note as get_artifact returns it and revision the name of its newest change file,
 * or the note's id while its folder holds none, as a carried-over comment's may; null when the artifact holds no note of that id.
 */
export async function noteOf(seen: any, scope: any, address: any, artifact: Artifact, id: string) {
  const { notes } = await readModel(seen, scope, address, artifact);
  const entry = notes.find((item) => item.note.id === id);
  if (!entry) return null;
  return { note: await withAnswerNotes(seen, await returnedNote(entry, false, seen), notes, scope, address), revision: entry.model.files.at(-1)?.name ?? id };
}

/** The id of the review app's history entry that one change file of a note stands for, the same on every machine that holds the file: from the note's id and the file's name, which never change. */
export const noteChangeId = (note: string, name: string) => createHash("sha256").update(`${note}/${name}`).digest("hex").slice(0, 32);

// One call of personNoteChanges reads at most this many change files per change it lists that this process has not read yet, and checks the stamps of at most this many more that it read before,
// so change files by agents or holding no change under newer names than every person's change cost a bounded amount of work per call, and each later call goes on past what the earlier ones learned.
const READS_PER_LISTED = 4;
const STAMPS_PER_LISTED = 50;
// What a change file held is taken for this long after its stamp was last checked, since each change a call lists is read again from the file before it is listed.
const LEARNED_TRUSTED_MS = 60000;
// A change within this long before a listing or a read may share its stamp with a later one on a file system whose clock is coarse, so such a listing or file is never taken by its stamp.
const RACY_MS = 1000;
// The note folder listings kept: never fewer than the folders that the last call took, so its next call finds each one again.
const NOTE_LISTINGS_KEPT = 1024;
let noteListingsKept = NOTE_LISTINGS_KEPT;
const noteListings = new Map<string, { stamp: string; racy: boolean; entries: Entry[]; files: Map<string, { stamp: string; racy: boolean; checked: number; person: boolean; at: string | null }> }>();
const stampOf = (info: any) => `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
const racyAt = (info: any, now: number) => now - Number(info.mtimeMs) < RACY_MS || now - Number(info.ctimeMs) < RACY_MS;
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));

// The listing this process keeps of one folder, taken again once the folder's stamp changed, with what it learned of each file still named; null for a missing folder or a link in its place.
async function keptListing(target: string, now: number) {
  const info = await lstat(target, { bigint: true }).catch(() => null);
  if (!info?.isDirectory()) { noteListings.delete(target); return { listing: null, taken: false }; }
  const stamp = stampOf(info);
  const kept = noteListings.get(target);
  let listing = kept;
  const taken = !(kept && kept.stamp === stamp && !kept.racy);
  if (taken) {
    const entries = await folderEntries(target);
    const files = new Map();
    // What the process learned of each file still named stays, checked by the file's stamp when a call next needs it, since an entry replaced under its name changed the folder.
    if (kept) for (const entry of entries) if (kept.files.has(entry.name)) files.set(entry.name, { ...kept.files.get(entry.name)!, checked: -Infinity });
    listing = { stamp, racy: racyAt(info, now), entries, files };
  }
  noteListings.delete(target);
  noteListings.set(target, listing!);
  while (noteListings.size > noteListingsKept) noteListings.delete(noteListings.keys().next().value!);
  return { listing: listing!, taken };
}

/**
 * The changes that people made from the review app to the notes of artifacts, given as [{ scope, address, ... }], newest first by file name, which is time order:
 * each as { artifact, note, name, change }, with artifact the given entry and change as a read keeps it, its first change's block as { index, kind, hash, bytes }.
 * A change by an agent, one dated more than a few minutes after the clock, and a file that holds no change are left out.
 * latest, when given, stops at that many, and since each file's time is its name's, only the newest names are read: each folder's listing is kept by its stamp and what each file held by the file's,
 * and one call reads at most READS_PER_LISTED files that it does not know per change it lists and checks at most STAMPS_PER_LISTED stamps of files it knows,
 * so an honest store costs about latest file reads; once the reads end, the call lists the newest known changes after those it has, and the next call goes on past what this one learned.
 * It yields to the event loop after each artifact whose folders it lists again, so no call holds the event loop long.
 */
export async function personNoteChanges<T extends { scope: any; address: any }>(seen: any, artifacts: T[], { latest = Infinity, now = Date.now() }: { latest?: number; now?: number } = {}) {
  const bounded = Number.isFinite(latest);
  let reads = bounded ? Math.max(1, latest) * READS_PER_LISTED : Infinity;
  let stamps = bounded ? Math.max(1, latest) * STAMPS_PER_LISTED : Infinity;
  const candidates: { artifact: T; note: string; name: string; target: string; listing: any }[] = [];
  let folders = 0;
  // A name dated past the clock's slack sorts after every name that may be listed, so it is never read.
  const ahead = `${nameTime(new Date(now + FUTURE_SLACK_MS).toISOString())}~`;
  for (const artifact of artifacts) {
    const target = await resolvedFolder(seen, artifact.scope, artifact.address);
    if (!target) continue;
    const { listing: notes, taken } = await keptListing(target, now);
    if (!notes) continue;
    let walked = taken;
    for (const entry of keptFolders(notes.entries)) {
      const folder = path.join(target, entry.name);
      const { listing, taken: again } = await keptListing(folder, now);
      folders += 1;
      if (!listing) continue;
      walked ||= again;
      for (const file of keptFiles(listing.entries)) if (file.name < ahead) candidates.push({ artifact, note: entry.name, name: file.name, target: path.join(folder, file.name), listing });
    }
    if (walked) await yieldTurn();
  }
  noteListingsKept = Math.max(NOTE_LISTINGS_KEPT, artifacts.length + folders + 64);
  candidates.sort((left, right) => left.name < right.name ? 1 : left.name > right.name ? -1 : 0);
  const found = [];
  for (const candidate of candidates) {
    if (found.length >= latest) break;
    let known = candidate.listing.files.get(candidate.name);
    // A known file is taken as it was for a while after its stamp was last checked, then checked again by its stamp within the call's budget, and taken as it was once that budget ends.
    if (known && (known.racy || now - known.checked >= LEARNED_TRUSTED_MS) && stamps > 0) {
      stamps -= 1;
      const info = await lstat(candidate.target, { bigint: true }).catch(() => null);
      if (!info?.isFile()) { candidate.listing.files.delete(candidate.name); continue; }
      if (stampOf(info) === known.stamp && !known.racy) known.checked = now;
      else { candidate.listing.files.delete(candidate.name); known = undefined; }
    }
    if (!known) {
      // A name this process does not know waits for a later call once this call's reads end, while the known changes after it are still listed.
      if (reads <= 0) continue;
      reads -= 1;
      const info = await lstat(candidate.target, { bigint: true }).catch(() => null);
      if (!info?.isFile()) continue;
      const { change, read } = await keptChangeRead(candidate.target, candidate.name, info);
      const author = change?.kind === "state" || change?.kind === "answer" ? change.by : change?.author;
      known = { stamp: stampOf(info), racy: racyAt(info, now), checked: now, person: author?.type === "person", at: change?.at ?? null };
      // A file that could not be opened or read whole is not recorded, so a later call reads it again; one read whole, or over the limit, is recorded until its stamp changes.
      if (read) candidate.listing.files.set(candidate.name, known);
    }
    if (!known.person || aheadOfClock(known.at, now)) continue;
    // A listed change is taken from the file as it is now, which the kept change gives without a read while the file's size is unchanged.
    const change = await keptChange(candidate.target, candidate.name);
    const author = change?.kind === "state" || change?.kind === "answer" ? change.by : change?.author;
    if (author?.type !== "person" || aheadOfClock(change.at, now)) { candidate.listing.files.delete(candidate.name); continue; }
    found.push({ artifact: candidate.artifact, note: candidate.note, name: candidate.name, change });
  }
  return found;
}

const mentionsItem = (mentions: any, item: string) => Array.isArray(mentions) && mentions.some((mention: any) => mention?.kind === "item" && mention.id === item);

/**
 * Every open note of an artifact whose mentions name a work item, as get_artifact returns it on the version that read gives, oldest first, or [] when the artifact or its notes hold none.
 * Only a note or edit file can name a mention, so an artifact none of whose kept change files names the item is passed over without reading the artifact or placing its notes.
 */
export async function notesMentioning(seen: any, scope: any, address: any, read: () => Promise<Artifact | null>, item: string) {
  const folders = await noteFolders(seen, scope, address);
  if (!folders.some((folder) => folder.files.some((file) => mentionsItem(file.change?.mentions, item)))) return [];
  const artifact = await read();
  if (!artifact) return [];
  const { notes } = await readModel(seen, scope, address, artifact);
  const found = [];
  for (const entry of notes) if (entry.note.state === "open" && mentionsItem(entry.note.mentions, item)) found.push(await returnedNote(entry, false, seen));
  return found;
}

/**
 * What people wrote in the notes of an artifact after a time, or ever when since is null: each note and reply by a person, as
 * { id, line, text, author, at, note, reply }, with line the start line of the note's placement on the artifact's version or null, note the note's id, and reply the reply's id or null.
 * A comment carried over from before notes is left out, since the artifact's comments already hold it, while a person's reply to one is kept.
 */
export async function personNotesSince(seen: any, scope: any, address: any, artifact: Artifact, since: string | null) {
  const { notes } = await readModel(seen, scope, address, artifact);
  const after = (at: string) => since === null || at > since;
  const found = [];
  for (const { note } of notes) {
    const line = note.placement.line ?? null;
    if (note.carriedOver === null && note.author?.type === "person" && after(note.at)) found.push({ id: note.id, line, text: note.text, author: note.author, at: note.at, note: note.id, reply: null });
    for (const reply of note.replies) {
      if (reply.author?.type === "person" && after(reply.at)) found.push({ id: reply.id, line, text: reply.text, author: reply.author, at: reply.at, note: note.id, reply: reply.id });
    }
  }
  return found;
}

const OPERATIONS: Record<string, { required: string[]; optional: string[] }> = {
  write: { required: ["version", "line", "text"], optional: ["words", "occurrence", "mentions"] },
  ask: { required: ["version", "line", "question", "context", "recommended"], optional: ["words", "occurrence", "options", "addressedTo"] },
  reply: { required: ["note", "text"], optional: ["mentions"] },
  edit: { required: ["note", "text"], optional: ["reply", "mentions"] },
  set_state: { required: ["note", "state"], optional: [] }
};

// A person's note from the review app names its block by index and its words by where they start in that block's shown text, as the page selected them;
// only the review app's actions write it, so update_notes never takes it.
const PLACE = { required: ["version", "block", "text"], optional: ["words", "mentions"] };

const invalid = (index: number, why: string) => fail("invalid_input", `Operation ${index + 1} of update_notes ${why}; nothing was stored.`);

// The shape of each operation, checked before any of them is looked at against the artifact.
function checkShape(operations: any, places: boolean) {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 20) throw fail("invalid_input", "update_notes takes operations, 1 to 20 of write, ask, reply, edit, and set_state; nothing was stored.");
  operations.forEach((operation: any, index: number) => {
    if (!isRecord(operation) || typeof operation.op !== "string") throw invalid(index, "is no object with an op");
    const form = places && operation.op === "place" ? PLACE : Object.hasOwn(OPERATIONS, operation.op) ? OPERATIONS[operation.op] : undefined;
    if (!form) throw invalid(index, `has op ${JSON.stringify(operation.op)}, which is none of write, ask, reply, edit, and set_state, and no operation removes a note, reply, or earlier text`);
    for (const key of Object.keys(operation)) if (key !== "op" && !form.required.includes(key) && !form.optional.includes(key)) throw invalid(index, `has the field ${key}, which ${operation.op} does not take`);
    for (const key of form.required) if (!Object.hasOwn(operation, key)) throw invalid(index, `needs ${key}`);
    if (Object.hasOwn(operation, "version") && typeof operation.version !== "string") throw invalid(index, "needs version, the version that the last get_artifact returned");
    if (Object.hasOwn(operation, "line") && (!Number.isSafeInteger(operation.line) || operation.line < 1)) throw invalid(index, "needs line, a 1-based line number");
    if (Object.hasOwn(operation, "occurrence") && (!Number.isSafeInteger(operation.occurrence) || operation.occurrence < 1)) throw invalid(index, "needs occurrence, a whole number from 1");
    if (operation.op === "place") {
      if (!Number.isSafeInteger(operation.block) || operation.block < 0) throw invalid(index, "needs block, a block's 0-based index");
      const words = operation.words ?? null;
      if (words !== null && !(hasKeys(words, ["text", "start"]) && typeof words.text === "string" && Number.isSafeInteger(words.start) && words.start >= 0)) throw invalid(index, "needs words as { text, start } or null");
    }
    for (const key of operation.op === "place" ? ["text"] : ["text", "words", "note", "reply", "question", "context"]) if (Object.hasOwn(operation, key) && typeof operation[key] !== "string") throw invalid(index, `needs ${key} as text`);
    if (operation.op === "ask") checkQuestion(operation, index);
    if (Object.hasOwn(operation, "state") && !STATES.has(operation.state)) throw invalid(index, "needs state open or addressed");
    if (Object.hasOwn(operation, "mentions") && (!Array.isArray(operation.mentions) || !operation.mentions.every((mention: any) => hasKeys(mention, ["kind", "id"]) && (mention.kind === "item" || mention.kind === "session") && textOf(mention.id, 1, MENTION_ID_MAX)))) {
      throw invalid(index, 'needs mentions as a list of { kind: "item" | "session", id }');
    }
    if (Object.hasOwn(operation, "mentions") && !mentionsFit(operation.mentions)) {
      throw fail("text_invalid", `The mentions of operation ${index + 1}, written one after another as their tokens @item:<id> and @session:<id> with duplicates, take more than the ${MENTION_TOKENS_MAX} characters a text holds, at most ${MENTIONS_MAX} mentions; nothing was stored.`);
    }
  });
}

// A question's options and recommendation take the form a decision gate's ask takes in update_coordination_state.
function checkQuestion(operation: any, index: number) {
  const options = operation.options ?? null;
  if (options !== null && !(Array.isArray(options) && options.length >= 1 && options.length <= OPTIONS_MAX && options.every((option: any) => isRecord(option) && Object.keys(option).every((key) => ["id", "label", "consequence"].includes(key))
    && typeof option.id === "string" && OPTION_ID.test(option.id) && typeof option.label === "string" && option.label.trim() !== "" && option.label.length <= OPTION_LABEL_MAX)
    && new Set(options.map((option: any) => option.id)).size === options.length)) {
    throw invalid(index, `needs options as 1 to ${OPTIONS_MAX} { id, label, consequence } with distinct lowercase slug ids and labels of at most ${OPTION_LABEL_MAX} characters`);
  }
  const missing = (options ?? []).filter((option: any) => typeof option.consequence !== "string" || option.consequence.trim() === "" || option.consequence.length > CONSEQUENCE_MAX).map((option: any) => option.id);
  if (missing.length) throw invalid(index, `needs a consequence of at most ${CONSEQUENCE_MAX} characters for each option, one sentence on what happens if the person picks it; missing for ${missing.join(", ")}`);
  if (operation.question.trim() === "" || operation.question.length > NOTE_TEXT_MAX) throw fail("text_invalid", `A question holds 1 to ${NOTE_TEXT_MAX} characters and not only whitespace; nothing was stored.`);
  if (operation.context.trim() === "" || operation.context.length > QUESTION_CONTEXT_MAX) {
    throw invalid(index, `needs context, at most ${QUESTION_CONTEXT_MAX} characters that say in plain language what the choice changes, so a person who has not followed the work can answer from the question alone`);
  }
  const recommended = operation.recommended;
  if (!isRecord(recommended) || Object.keys(recommended).some((key) => key !== "option" && key !== "reason") || typeof recommended.reason !== "string" || recommended.reason.trim() === "" || recommended.reason.length > RECOMMENDATION_MAX) {
    throw invalid(index, `needs recommended as { option, reason } with a reason of at most ${RECOMMENDATION_MAX} characters`);
  }
  if (options !== null && !options.some((option: any) => option.id === recommended.option)) throw invalid(index, "needs recommended.option naming one of the question's options");
  if (options === null && recommended.option !== undefined) throw invalid(index, "has recommended.option, but a question without options takes only recommended.reason");
  if (Object.hasOwn(operation, "addressedTo")) {
    try {
      parseAddressedTo(operation.addressedTo);
    } catch (caught: any) {
      throw invalid(index, `has invalid addressedTo: ${caught.message}`);
    }
  }
}

function checkText(text: string) {
  if (!noteText(text)) throw fail("text_invalid", `A note's or reply's text holds 1 to ${NOTE_TEXT_MAX} characters and not only whitespace; nothing was stored.`);
}

// Mentions as a note keeps them: each once, in the order given; an agent mentions work items only, each one the roadmap holds.
async function checkMentions(mentions: any[] | undefined, author: any, itemExists: (id: string) => Promise<boolean>) {
  const kept = [];
  const seenKeys = new Set();
  for (const mention of mentions ?? []) {
    if (author.type === "agent" && mention.kind === "session") throw fail("agent_mention_session", "An agent may mention work items only, never a session, so the note was not stored; mention the work item instead.");
    if (mention.kind === "item" && !(await itemExists(mention.id))) throw fail("mention_unknown", `The roadmap holds no entry ${JSON.stringify(mention.id)}, so the note was not stored; mention a roadmap entry by its id.`);
    const key = `${mention.kind}:${mention.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    kept.push({ kind: mention.kind, id: mention.id });
  }
  return kept;
}

/** Where a delivery to a session goes: its Goes to value or null, the computer and account that send it, and why the delivery only waits, or null. */
export interface DeliveryRoute { goesTo: string | null; by: { account: string | null; machine: { id: string; host: string } }; reason: string | null }

/**
 * Apply update_notes operations to an artifact while the caller holds the store's artifact lock: every operation is checked against the artifact as the earlier ones leave it before any file is written,
 * so a refused call stores nothing. author is the caller's author record, and itemExists tells whether the roadmap holds an entry.
 * routes holds, by holder id, where the review app decided that a delivery to a session goes, stored ahead of that delivery, so no read finds the delivery without it.
 * Returns { results, notes }: for each operation { note, reply? } with the ids it touched, and each touched note as get_artifact returns it.
 */
export async function applyNoteOperations(seen: any, scope: any, address: any, artifact: Artifact, operations: any[], { author, itemExists, places = false, initiative = null, routes = new Map() }: { author: any; itemExists: (id: string) => Promise<boolean>; places?: boolean; initiative?: string | null; routes?: Map<string, DeliveryRoute> }) {
  checkShape(operations, places);
  const model = await readModel(seen, scope, address, artifact);
  const byId = new Map(model.notes.map((entry) => [entry.note.id, { ...entry, open: entry.note.state === "open", index: entry.note.placement.status === "gone" ? null : entry.note.placement.index }]));
  let total = model.notes.length;
  const writes: { id: string; at: string; value: any }[] = [];
  const results = [];
  const known = (id: string) => {
    const note = byId.get(id);
    if (!note) throw fail("note_unknown", `This artifact holds no note ${JSON.stringify(id)}; read its notes with get_artifact; nothing was stored.`);
    if (note.files >= FILES_PER_NOTE_MAX) throw fail("note_limit", `The note ${id} already holds the ${FILES_PER_NOTE_MAX} changes that a note may hold, so nothing was stored.`);
    return note;
  };
  const add = (id: string, value: any) => {
    const at = nextTime();
    writes.push({ id, at, value: { ...value, at } });
    const note = byId.get(id);
    if (note) note.files += 1;
  };
  // The deliveries to sessions that the call creates, for the review app that applied a person's change to continue: [{ note, reply, session }].
  const sent: { note: string; reply: string | null; session: string }[] = [];
  // A note or reply is sent to each session and work item it mentions, and a person's reply to the session of the agent that wrote the note; nothing else is sent anywhere.
  const sendsOf = (mentions: any[], noteAuthor: any) => {
    const targets = mentions.map((mention) => ({ kind: mention.kind, id: mention.id }));
    if (noteAuthor?.type === "agent" && author.type === "person" && !targets.some((target) => target.kind === "session" && target.id === noteAuthor.session)) targets.push({ kind: "session", id: noteAuthor.session });
    return targets;
  };
  // The sessions that each note or reply was already sent to, so an edit that mentions a session sends it only to a session that has no delivery of that text yet.
  const sentKey = (id: string, reply: string | null, session: string) => `${id}\0${reply ?? ""}\0${session}`;
  const sentTo = new Set<string>();
  for (const entry of model.notes) {
    for (const delivery of entry.note.deliveries ?? []) if (delivery.session !== undefined) sentTo.add(sentKey(entry.note.id, null, delivery.session));
    for (const reply of entry.note.replies ?? []) for (const delivery of reply.deliveries ?? []) if (delivery.session !== undefined) sentTo.add(sentKey(entry.note.id, reply.id, delivery.session));
  }
  // A delivery to a session starts pending in a file of its own, after its route's when the call names one; a mention of a work item reads as kept from the mention itself until a session reads it.
  const send = (id: string, reply: string | null, targets: any[]) => {
    for (const to of targets) {
      if (to.kind !== "session") continue;
      sentTo.add(sentKey(id, reply, to.id));
      const route = routes.get(to.id);
      if (route) add(id, { kind: "route", reply, to, goesTo: route.goesTo, by: route.by });
      add(id, { kind: "delivery", reply, to, state: "pending", reason: route?.reason ?? null });
      sent.push({ note: id, reply, session: to.id });
    }
  };
  // The files that sending a text to these sessions stores.
  const sendFiles = (targets: { id: string }[]) => targets.reduce((count, target) => count + (routes.has(target.id) ? 2 : 1), 0);
  const fits = (note: any, count: number) => {
    if (note.files + count > FILES_PER_NOTE_MAX) throw fail("note_limit", `The note ${note.note.id} would hold more than the ${FILES_PER_NOTE_MAX} changes that a note may hold, so nothing was stored.`);
  };
  for (const operation of operations) {
    if (operation.op === "write" || operation.op === "ask" || operation.op === "place") {
      if (operation.version !== artifact.version) throw fail("stale_version", `${artifact.name} is at another version now; read it again with get_artifact and write the note on its current version; nothing was stored.`, { version: artifact.version });
      const placed = operation.op === "place";
      const block = placed ? model.blocks.find((candidate) => candidate.index === operation.block) : blockAtLine(model.blocks, operation.line);
      if (!block) {
        throw fail("block_not_found", placed
          ? `${artifact.name} has no block ${operation.block} on this version; choose a block that the page shows; nothing was stored.`
          : `Line ${operation.line} of ${artifact.name} ${operation.line > lineCount(artifact.content) ? "lies past its end" : "holds no block"}; name a line of the block the note is about; nothing was stored.`);
      }
      const asking = operation.op === "ask";
      const text = asking ? operation.question : operation.text;
      checkText(text);
      let words: Words | null = null;
      if (placed && (operation.words ?? null) !== null) {
        // The page selected the words, so they stand where it says or the note is refused, never moved to another occurrence.
        const { text, start } = operation.words;
        if (!textOf(text, 1, NOTE_WORDS_MAX) || text.trim() === "") throw fail("text_invalid", `A note's words hold 1 to ${NOTE_WORDS_MAX} characters and not only whitespace; nothing was stored.`);
        if (block.kind === "file" || block.shown.slice(start, start + text.length) !== text) {
          throw fail("words_not_found", block.kind === "file"
            ? `A note on ${artifact.name} is about the whole file, so it takes no words; write it without words; nothing was stored.`
            : `Block ${block.index} does not show ${JSON.stringify(text)} at ${start}; select the words again as the block's shown text gives them; nothing was stored.`);
        }
        words = { text, start };
      } else if (!placed && operation.words !== undefined) {
        if (!textOf(operation.words, 1, NOTE_WORDS_MAX) || operation.words.trim() === "") throw fail("text_invalid", `A note's words hold 1 to ${NOTE_WORDS_MAX} characters and not only whitespace; nothing was stored.`);
        const occurrence = operation.occurrence ?? 1;
        const found = block.kind === "file" ? { start: null, found: 0 } : wordStart(block.shown, operation.words, occurrence);
        if (found.start === null) {
          throw fail("words_not_found", block.kind === "file"
            ? `A note on ${artifact.name} is about the whole file, so it takes no words; write it without words; nothing was stored.`
            : `The block at line ${operation.line} shows ${JSON.stringify(operation.words)} ${found.found === 0 ? "nowhere" : `only ${found.found} time${found.found === 1 ? "" : "s"}`}; quote the words as the block's shown text in get_artifact's blocks gives them, without Markdown marks; nothing was stored.`);
        }
        words = { text: operation.words, start: found.start };
      }
      const mentions = asking ? [] : await checkMentions(operation.mentions, author, itemExists);
      const open = [...byId.values()].find((note) => note.open && note.author.type === "agent" && sameAuthor(note.author, author) && note.index === block.index);
      if (open) throw fail("note_open_on_block", `This session already has the open note ${open.note.id} on this block; reply to it with reply instead of adding another note, or mark it addressed first; nothing was stored.`, { note: open.note.id });
      if (total >= NOTES_PER_ARTIFACT_MAX) throw fail("note_limit", `${artifact.name} already holds the ${NOTES_PER_ARTIFACT_MAX} notes that an artifact may hold, so nothing was stored.`);
      const id = `n-${randomBytes(8).toString("hex")}`;
      const written = { index: block.index, kind: block.kind, text: block.text, shown: block.shown };
      // A question is a note whose first file holds its decision gate, so the gate lives, moves, and is removed with the artifact's notes.
      const options = asking ? (operation.options ?? null)?.map((option: any) => ({ id: option.id, label: option.label, consequence: option.consequence })) ?? null : null;
      const gate = asking ? { id: `gate-${randomBytes(8).toString("hex")}`, kind: "decision", question: text, context: operation.context, options, recommended: { option: operation.recommended.option ?? null, reason: operation.recommended.reason }, initiative } : null;
      add(id, { kind: "note", location: model.location, version: artifact.version, block: written, words, type: asking ? "question" : "comment", text, author, mentions, ...(gate ? { gate } : {}) });
      byId.set(id, { note: { id } as any, model: null, author, files: 1, replies: new Map(), open: true, index: block.index });
      send(id, null, sendsOf(mentions, null));
      total += 1;
      results.push(gate ? { note: id, gate: gate.id } : { note: id });
    } else if (operation.op === "reply") {
      const note = known(operation.note);
      checkText(operation.text);
      const mentions = await checkMentions(operation.mentions, author, itemExists);
      const reply = `r-${randomBytes(8).toString("hex")}`;
      const targets = sendsOf(mentions, note.author).filter((target) => target.kind === "session");
      fits(note, 1 + sendFiles(targets));
      add(operation.note, { kind: "reply", reply, text: operation.text, author, mentions });
      send(operation.note, reply, targets);
      note.replies.set(reply, author);
      results.push({ note: operation.note, reply });
    } else if (operation.op === "edit") {
      const note = known(operation.note);
      const reply = operation.reply ?? null;
      if (reply !== null && !note.replies.has(reply)) throw fail("note_unknown", `The note ${operation.note} holds no reply ${JSON.stringify(reply)}; nothing was stored.`);
      if (!sameAuthor(reply === null ? note.author : note.replies.get(reply), author)) throw fail("not_author", `Only the author of ${reply ?? operation.note} may edit its text; reply to it instead; nothing was stored.`);
      checkText(operation.text);
      const mentions = await checkMentions(operation.mentions, author, itemExists);
      // A session that the edit mentions and that the text was never sent to is sent the edited text, as a new mention is.
      const targets = mentions.filter((mention) => mention.kind === "session" && !sentTo.has(sentKey(operation.note, reply, mention.id))).map((mention) => ({ kind: "session", id: mention.id }));
      fits(note, 1 + sendFiles(targets));
      add(operation.note, { kind: "edit", reply, text: operation.text, mentions, author });
      send(operation.note, reply, targets);
      results.push({ note: operation.note, ...(reply === null ? {} : { reply }) });
    } else {
      const note = known(operation.note);
      add(operation.note, { kind: "state", state: operation.state, by: author });
      note.open = operation.state === "open";
      results.push({ note: operation.note });
    }
  }
  // Every file is checked in the form a reader takes and at a path a store shares before the first is written.
  const files = [];
  for (const { id, at, value } of writes) {
    const name = changeName(at);
    const bytes = Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
    if (!storedChange(name, bytes)) throw fail("text_invalid", "The note change is not of the form that every reader takes, so nothing was stored.");
    const relative = `${notesFolder(scope, address)}/${id}/${name}`;
    if (!storePathFits(relative)) throw fail("artifact_path_too_long", `${artifact.name} lies at a location too long for its notes' files to fit a store path, so nothing was stored.`);
    files.push({ target: await resolveStatusFile(seen, relative), bytes });
  }
  for (const { target, bytes } of files) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeAtomically(target, bytes);
  }
  if (files.length && seen.store.sync) scheduleRecordSync(seen.store.base);
  const touched = new Set(results.map((result) => result.note));
  const after = await readModel(seen, scope, address, artifact);
  const notes = [];
  for (const entry of after.notes) if (touched.has(entry.note.id)) notes.push(await returnedNote(entry, false, seen));
  // The review app names each change it applied by its file, so its history entry is the one every reader derives from that file.
  if (places) return { results, notes, sent, changes: files.map(({ target }, index) => ({ note: writes[index].id, name: path.basename(target), at: writes[index].at, value: writes[index].value })) };
  return { results, notes };
}

// The question notes of an artifact read from their folders alone, without the artifact's text: each as { folder, first, model } with model as readModel builds it.
async function questionModels(seen: any, scope: any, address: any) {
  const found = [];
  for (const folder of await noteFolders(seen, scope, address)) {
    if (!NEW_NOTE_ID.test(folder.id)) continue;
    const first = folder.files.find((file) => file.change?.kind === "note");
    if (!first || first.change.type !== "question" || !first.change.gate) continue;
    const value = first.change;
    found.push({
      folder, first,
      model: { id: folder.id, type: value.type, author: value.author, at: value.at, version: value.version, block: value.block, words: value.words, text: value.text, mentions: value.mentions, gate: value.gate, carriedOver: null, firstFile: first.name, firstTarget: first.target, files: folder.files }
    });
  }
  return found;
}

/**
 * Every question gate of an artifact's notes, read from the notes' own files, oldest first: { note, gate, version, block, words, author, state, revision },
 * with gate as a note read returns it, version the artifact's version it was asked on, block the block it was asked at { index, kind, text, shown },
 * text and shown null when its text holds more than BLOCK_TEXT_MAX bytes unless whole, state the note's state, and revision the name of the note's newest change file.
 */
export async function questionGatesOf(seen: any, scope: any, address: any, { whole = false }: { whole?: boolean } = {}) {
  const gates = [];
  for (const { model } of await questionModels(seen, scope, address)) {
    const { note } = buildNote(model, GONE);
    gates.push({ note: model.id, gate: note.gate, version: model.version, block: await returnedBlock(model, whole), words: model.words, author: model.author, state: note.state, revision: model.files.at(-1)?.name ?? model.id });
  }
  return gates.sort((left, right) => left.gate.askedAt < right.gate.askedAt ? -1 : left.gate.askedAt > right.gate.askedAt ? 1 : left.note < right.note ? -1 : left.note > right.note ? 1 : 0);
}

/** The question of an artifact's notes answered last by answer time, as { gate, version, at, by, choice, note }, with version the artifact's version it was asked on, or null when none was answered. */
export async function lastAnsweredQuestion(seen: any, scope: any, address: any) {
  let last: any = null;
  for (const { model } of await questionModels(seen, scope, address)) {
    const answer = buildNote(model, GONE).note.gate?.answer ?? null;
    if (!answer || typeof answer.answeredAt !== "string" || (last && last.at >= answer.answeredAt)) continue;
    last = { gate: model.gate.id, version: model.version, at: answer.answeredAt, by: answer.by ? { name: answer.by.name, host: answer.by.host ?? null } : null, choice: answer.choice ?? null, note: answer.note ?? null };
  }
  return last;
}

/** The text of one version of an artifact from the record store's history, or null when the history does not hold it or it is no UTF-8 text. */
export async function historyText(seen: any, scope: any, address: any, version: string) {
  return (await versionTextsOf(seen, artifactLocation(scope, address), new Set([version]))).get(version) ?? null;
}

/**
 * Record a person's answer to a question gate of an artifact's notes, or its withdrawal, while the caller holds the store's artifact lock:
 * an answer adds an answer file and a state file that marks the question's note addressed by the person who answered, and a withdrawal adds only an answer file with withdrawn true.
 * revision, when given, is the name of the note's newest change file that the page read, refused with note_changed and data.revision when the note changed since.
 * Refused with unknown_gate when no question of the artifact holds the gate, gate_answered when it already has an answer or was withdrawn, and invalid_answer for a choice the gate does not offer.
 * Returns { note, gate, changes: [{ note, name, at, value }] } with gate as a read returns it after the change.
 */
export async function answerQuestionGate(seen: any, scope: any, address: any, id: string, { choice = null, note = null, withdrawn = false, by, revision = null }: { choice?: string | null; note?: string | null; withdrawn?: boolean; by: any; revision?: string | null }) {
  const held = (await questionModels(seen, scope, address)).find(({ model }) => model.gate.id === id);
  if (!held) throw fail("unknown_gate", `No question on this artifact holds the gate ${id}; nothing was recorded.`);
  const { model } = held;
  const current = buildNote(model, GONE).note;
  const newest = model.files.at(-1)?.name ?? model.id;
  if (revision !== null && revision !== newest) throw fail("note_changed", `The question ${model.id} changed since the page read it; nothing was recorded.`, { revision: newest });
  if (current.gate.status !== "pending") throw fail("gate_answered", `The question gate ${id} ${current.gate.status === "answered" ? "already has an answer" : "was withdrawn"}; nothing was recorded.`);
  if (!withdrawn) {
    const options = model.gate.options;
    if (choice !== null && !(options ?? []).some((option: any) => option.id === choice)) throw fail("invalid_answer", `The question gate ${id} offers no option ${JSON.stringify(choice)}; nothing was recorded.`);
    if (choice === null && note === null) throw fail("invalid_answer", `An answer to the question gate ${id} picks an option or gives a note; nothing was recorded.`);
  }
  if (model.files.length + (withdrawn ? 1 : 2) > FILES_PER_NOTE_MAX) throw fail("note_limit", `The note ${model.id} already holds the changes that a note may hold, so nothing was recorded.`);
  const person = { type: "person", name: by.name, host: by.host };
  const writes = [];
  const answeredAt = nextTime();
  writes.push({ at: answeredAt, value: { kind: "answer", gate: id, choice: withdrawn ? null : choice, note: withdrawn ? null : note, withdrawn, by: person, at: answeredAt } });
  if (!withdrawn) {
    const at = nextTime();
    writes.push({ at, value: { kind: "state", state: "addressed", by: person, at } });
  }
  const files = [];
  for (const { at, value } of writes) {
    const name = changeName(at);
    const bytes = Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
    if (!storedChange(name, bytes)) throw fail("invalid_answer", "The answer is not of the form that every reader takes, so nothing was recorded.");
    const relative = `${notesFolder(scope, address)}/${model.id}/${name}`;
    if (!storePathFits(relative)) throw fail("artifact_path_too_long", "The question lies at a location too long for its answer's file to fit a store path, so nothing was recorded.");
    files.push({ target: await resolveStatusFile(seen, relative), bytes, name, at, value });
  }
  // The answer file is written last, so a reader that does not hold the lock never sees an answered question whose note is still open.
  for (const { target, bytes } of files.slice().reverse()) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeAtomically(target, bytes);
  }
  if (seen.store.sync) scheduleRecordSync(seen.store.base);
  const after = (await questionModels(seen, scope, address)).find((entry) => entry.model.gate.id === id);
  return { note: model.id, gate: after ? buildNote(after.model, GONE).note.gate : current.gate, changes: files.map(({ target, at, value }) => ({ note: model.id, name: path.basename(target), at, value })) };
}

/** The entries of a folder in name order, as { name, folder, file }, without following links, or [] for a missing folder. */
export const noteFolderEntries = (target: string) => folderEntries(target);

/** The change files of one note folder that a read keeps, in name order, as { name, target, change }, change null for a file that holds none. */
export async function noteFolderChanges(folder: string) {
  const found = [];
  for (const file of keptFiles(await folderEntries(folder))) {
    const target = path.join(folder, file.name);
    found.push({ name: file.name, target, change: await keptChange(target, file.name) });
  }
  return found;
}

/**
 * Add delivery changes to a note's folder below the record store's artifact-notes/, each a value without its time, which the write gives it:
 * every file is checked in the form a reader takes before the first is written, and a note that holds FILES_PER_NOTE_MAX files takes none.
 * The caller holds the store's artifact lock, so no move of the artifact runs meanwhile; returns the values written with their times.
 */
export async function addDeliveryChanges(store: { base: string; sync: boolean }, folder: string, values: any[]) {
  const held = keptFiles(await folderEntries(folder)).length;
  if (!values.length || held + values.length > FILES_PER_NOTE_MAX) return [];
  const files = [];
  for (const value of values) {
    const at = nextTime();
    const change = { ...value, at };
    const name = changeName(at);
    const bytes = Buffer.from(`${JSON.stringify(change)}\n`, "utf8");
    if ((change.kind !== "delivery" && change.kind !== "route") || !storedChange(name, bytes)) throw fail("invalid_input", "The delivery is not of the form that every reader takes, so nothing was recorded.");
    files.push({ target: path.join(folder, name), bytes, change });
  }
  for (const { target, bytes } of files) await writeAtomically(target, bytes);
  if (store.sync) scheduleRecordSync(store.base);
  return files.map((file) => file.change);
}
