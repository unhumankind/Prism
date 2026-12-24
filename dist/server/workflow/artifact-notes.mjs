// Generated from src/server/workflow/artifact-notes.mts by scripts/native-build/compile.mjs.
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, opendir } from "node:fs/promises";
import path from "node:path";
import { writeAtomically } from "./artifact-store.mjs";
import { aheadOfClock, commentFolderOf, FUTURE_SLACK_MS, storedTime } from "./artifact-comments.mjs";
import { ARTIFACT_NOTES, ARTIFACTS, artifactLocation, NOTE_ID, scopeFolder, storePathFits } from "./artifact-paths.mjs";
import { ARTIFACT_NOTE_FILE, FILES_PER_NOTE_MAX, NOTES_PER_ARTIFACT_MAX, resolveStatusFile, STORE_TREE_FILES_MAX } from "./record-store.mjs";
import { runGit, scheduleRecordSync } from "./record-store-sync.mjs";
import { parseStoreJson } from "./store-json.mjs";
import { BLOCK_KINDS, blockAtLine, documentBlocks, placeNote, wordStart } from "../review/public/views/document-blocks.js";
import { storeFileOf, storeReads } from "./store-reads.mjs";
import { parseAddressedTo } from "./gate-askers.mjs";
const NOTE_TEXT_MAX = 4e3;
const NOTE_WORDS_MAX = 1e3;
const MENTION_TOKENS_MAX = NOTE_TEXT_MAX;
const MENTIONS_MAX = Math.floor(MENTION_TOKENS_MAX / "@item:x".length);
const MENTION_ID_MAX = 200;
const NOTE_PAGE = 20;
const BLOCK_TEXT_MAX = 64 * 1024;
const NOTE_FILE_MAX = 4 * 1024 * 1024;
const VERSION_FORM = /^sha256:[0-9a-f]{64}$/;
const REPLY_ID = /^r-[0-9a-f]{16}$/;
const NEW_NOTE_ID = /^n-[0-9a-f]{16}$/;
const CARRIED_PREFIX = "c-";
const KINDS = /* @__PURE__ */ new Set(["note", "reply", "edit", "state", "answer", "delivery", "route"]);
const GATE_ID = /^gate-[0-9a-f]{16}$/;
const OPTION_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const QUESTION_CONTEXT_MAX = 8e3;
const OPTION_LABEL_MAX = 200;
const CONSEQUENCE_MAX = 300;
const RECOMMENDATION_MAX = 500;
const OPTIONS_MAX = 8;
const ANSWER_NOTE_MAX = 4e3;
const STATES = /* @__PURE__ */ new Set(["open", "addressed"]);
const SESSION_DELIVERY_STATES = ["pending", "delivered", "not-reached"];
const ITEM_DELIVERY_STATES = ["kept", "reached"];
const DELIVERY_REASON_MAX = 1e3;
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const GOES_TO = /^(now|wake|resume|new-session)@(machine-[0-9a-f]{16})$/;
function goesToParts(value) {
  const match = typeof value === "string" ? GOES_TO.exec(value) : null;
  return match ? { kind: match[1], machineId: match[2] } : null;
}
const WITH_ANSWER = /^with-answer@((?:note-gate|approval|gate):[^\s\u0000-\u001f\u007f]{1,4000})$/;
function withAnswerGate(value) {
  const match = typeof value === "string" ? WITH_ANSWER.exec(value) : null;
  return match ? match[1] : null;
}
const storedSender = (by) => hasKeys(by, ["account", "machine"]) && nullableText(by.account, 200) && hasKeys(by.machine, ["id", "host"]) && typeof by.machine.id === "string" && MACHINE_ID.test(by.machine.id) && textOf(by.machine.host, 0, 255);
const TYPES = /* @__PURE__ */ new Set(["comment", "question"]);
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const hasKeys = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const textOf = (value, min, max) => typeof value === "string" && value.length >= min && value.length <= max;
const nullableText = (value, max) => value === null || textOf(value, 1, max);
const noteText = (value) => textOf(value, 1, NOTE_TEXT_MAX) && value.trim() !== "";
class NoteError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ArtifactError";
    this.code = code;
    Object.assign(this, details);
  }
}
const fail = (code, message, details) => new NoteError(code, message, details);
const notesFolder = (scope, address) => path.posix.join(ARTIFACT_NOTES, artifactLocation(scope, address));
const nameTime = (at) => at.replace(/[:.]/g, "-");
const changeName = (at) => `${nameTime(at)}-${randomBytes(4).toString("hex")}.json`;
let lastAt = 0;
function nextTime() {
  lastAt = Math.max(Date.now(), lastAt + 1);
  return new Date(lastAt).toISOString();
}
function storedAuthor(author) {
  if (author?.type === "person") return hasKeys(author, ["type", "name", "host"]) && textOf(author.name, 1, 200) && textOf(author.host, 0, 255);
  if (author?.type !== "agent" || !hasKeys(author, ["type", "name", "harness", "model", "workItem", "session", "startedBy", "machine"])) return false;
  return textOf(author.name, 1, 200) && nullableText(author.harness, 200) && nullableText(author.model, 200) && nullableText(author.workItem, 200) && textOf(author.session, 1, 200) && nullableText(author.startedBy, 200) && textOf(author.machine, 0, 255);
}
const sameAuthor = (left, right) => left?.type === right?.type && (left.type === "person" ? left.name === right.name && left.host === right.host : left.session === right.session);
const storedMention = (mention) => hasKeys(mention, ["kind", "id"]) && (mention.kind === "item" || mention.kind === "session") && textOf(mention.id, 1, MENTION_ID_MAX);
const mentionsFit = (mentions) => {
  if (mentions.length > MENTIONS_MAX) return false;
  let length = 0;
  for (const mention of mentions) length += 2 + mention.kind.length + mention.id.length;
  return length <= MENTION_TOKENS_MAX;
};
const storedMentions = (mentions) => Array.isArray(mentions) && mentions.length <= MENTIONS_MAX && mentions.every(storedMention) && mentionsFit(mentions) && new Set(mentions.map((mention) => `${mention.kind}:${mention.id}`)).size === mentions.length;
const storedBlock = (block) => hasKeys(block, ["index", "kind", "text", "shown"]) && Number.isSafeInteger(block.index) && block.index >= 0 && BLOCK_KINDS.includes(block.kind) && typeof block.text === "string" && typeof block.shown === "string";
const storedWords = (words, block) => words === null || hasKeys(words, ["text", "start"]) && block.kind !== "file" && textOf(words.text, 1, NOTE_WORDS_MAX) && words.text.trim() !== "" && Number.isSafeInteger(words.start) && words.start >= 0 && block.shown.slice(words.start, words.start + words.text.length) === words.text;
const storedOptions = (options) => options === null || Array.isArray(options) && options.length >= 1 && options.length <= OPTIONS_MAX && options.every((option) => hasKeys(option, ["id", "label", "consequence"]) && OPTION_ID.test(option.id) && textOf(option.label, 1, OPTION_LABEL_MAX) && option.label.trim() !== "" && textOf(option.consequence, 1, CONSEQUENCE_MAX) && option.consequence.trim() !== "") && new Set(options.map((option) => option.id)).size === options.length;
const storedRecommended = (recommended, options) => hasKeys(recommended, ["option", "reason"]) && textOf(recommended.reason, 1, RECOMMENDATION_MAX) && recommended.reason.trim() !== "" && (recommended.option === null ? options === null : options !== null && options.some((option) => option.id === recommended.option));
const storedGate = (gate, text) => hasKeys(gate, ["id", "kind", "question", "context", "options", "recommended", "initiative"]) && GATE_ID.test(gate.id) && gate.kind === "decision" && gate.question === text && textOf(gate.context, 1, QUESTION_CONTEXT_MAX) && gate.context.trim() !== "" && storedOptions(gate.options) && storedRecommended(gate.recommended, gate.options) && nullableText(gate.initiative, 200);
const NOTE_KEYS = ["kind", "location", "version", "block", "words", "type", "text", "author", "mentions", "at"];
const FORMS = {
  note: {
    keys: NOTE_KEYS,
    check: (value) => textOf(value.location, 1, 4096) && VERSION_FORM.test(value.version) && storedBlock(value.block) && storedWords(value.words, value.block) && TYPES.has(value.type) && noteText(value.text) && storedAuthor(value.author) && storedMentions(value.mentions)
  },
  // A question note's first file holds its gate beside what every note's holds, so the gate lives and moves with the note.
  question: {
    keys: [...NOTE_KEYS, "gate"],
    check: (value) => value.type === "question" && FORMS.note.check(value) && storedGate(value.gate, value.text)
  },
  // A person's answer to a question's gate, or its withdrawal without an answer, which choice null and withdrawn true record.
  answer: {
    keys: ["kind", "gate", "choice", "note", "withdrawn", "by", "at"],
    check: (value) => GATE_ID.test(value.gate) && value.by?.type === "person" && storedAuthor(value.by) && typeof value.withdrawn === "boolean" && (value.choice === null || typeof value.choice === "string" && OPTION_ID.test(value.choice)) && nullableText(value.note, ANSWER_NOTE_MAX) && (value.withdrawn ? value.choice === null && value.note === null : value.choice !== null || value.note !== null)
  },
  reply: { keys: ["kind", "reply", "text", "author", "mentions", "at"], check: (value) => REPLY_ID.test(value.reply) && noteText(value.text) && storedAuthor(value.author) && storedMentions(value.mentions) },
  edit: { keys: ["kind", "reply", "text", "mentions", "author", "at"], check: (value) => (value.reply === null || REPLY_ID.test(value.reply)) && noteText(value.text) && storedAuthor(value.author) && storedMentions(value.mentions) },
  state: { keys: ["kind", "state", "by", "at"], check: (value) => STATES.has(value.state) && storedAuthor(value.by) },
  // Where a note or one of its replies stands with a session it was sent to, or with a work item it mentions: each change of that state is a file of its own,
  // written by the review app that stored it or by the session's own Prism server that showed it, so every machine that shares the store shows it.
  delivery: {
    keys: ["kind", "reply", "to", "state", "reason", "at"],
    check: (value) => (value.reply === null || REPLY_ID.test(value.reply)) && storedMention(value.to) && (value.to.kind === "session" ? SESSION_DELIVERY_STATES : ITEM_DELIVERY_STATES).includes(value.state) && nullableText(value.reason, DELIVERY_REASON_MAX)
  },
  // Where a person's note or reply to a session was sent: the session by its holder id, the Goes to value or null, and the computer and account that sent it,
  // never the session's harness id or anything of the text; a release that does not know the kind leaves the file out.
  route: {
    keys: ["kind", "reply", "to", "goesTo", "by", "at"],
    check: (value) => (value.reply === null || REPLY_ID.test(value.reply)) && storedMention(value.to) && value.to.kind === "session" && (value.goesTo === null || goesToParts(value.goesTo) !== null || withAnswerGate(value.goesTo) !== null) && storedSender(value.by)
  }
};
function storedChange(name, bytes) {
  if (!bytes || bytes.length > NOTE_FILE_MAX || !ARTIFACT_NOTE_FILE.test(name)) return null;
  let value;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.replace(/\n$/, "").includes("\n")) return null;
    value = parseStoreJson(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.kind !== "string" || !KINDS.has(value.kind)) return null;
  const form = FORMS[value.kind === "note" && value.type === "question" ? "question" : value.kind];
  if (!hasKeys(value, form.keys) || !form.check(value)) return null;
  if (!storedTime(value.at) || !name.startsWith(`${nameTime(value.at)}-`)) return null;
  return value;
}
async function readNoteFile(target) {
  const kept = storeFileOf(target);
  if (kept) {
    const file = await kept.layer.file(kept.relative, NOTE_FILE_MAX).catch(() => null);
    return file?.bytes ?? null;
  }
  if (!constants.O_NOFOLLOW && !(await lstat(target).catch(() => null))?.isFile()) return null;
  let handle;
  try {
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  } catch {
    return null;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > NOTE_FILE_MAX) return null;
    const buffer = Buffer.alloc(info.size + 1);
    let filled = 0;
    for (let read; filled < buffer.length && (read = (await handle.read(buffer, filled, buffer.length - filled, filled)).bytesRead) > 0; ) filled += read;
    return filled > info.size ? null : buffer.subarray(0, filled);
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {
    });
  }
}
const byName = (left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
async function folderEntries(target) {
  const entries = [];
  let folder;
  try {
    folder = await opendir(target, { bufferSize: 128 });
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return entries;
    throw error;
  }
  try {
    for await (const entry of folder) {
      entries.push({ name: entry.name, folder: entry.isDirectory(), file: entry.isFile() });
      if (entries.length > STORE_TREE_FILES_MAX) break;
    }
  } finally {
    await folder.close().catch(() => {
    });
  }
  return entries.sort(byName);
}
const NOTE_FOLDERS_KEPT = 2 * NOTES_PER_ARTIFACT_MAX;
const keptFolders = (entries) => entries.filter((entry) => entry.folder && NOTE_ID.test(entry.name)).slice(0, NOTE_FOLDERS_KEPT);
const keptFiles = (entries) => entries.filter((entry) => entry.file && ARTIFACT_NOTE_FILE.test(entry.name)).slice(0, FILES_PER_NOTE_MAX);
const resolvedFolder = (seen, scope, address) => resolveStatusFile(seen, notesFolder(scope, address)).catch(() => null);
async function noteFolders(seen, scope, address) {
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
async function noteFilesOf(seen, scope, address) {
  const target = await resolvedFolder(seen, scope, address);
  if (!target) return [];
  const found = [];
  let listed = 0;
  const entries = await folderEntries(target);
  const kept = new Set(keptFolders(entries).map((entry) => entry.name));
  for (const entry of entries) {
    if (!entry.folder) continue;
    const files = await folderEntries(path.join(target, entry.name));
    const keptHere = kept.has(entry.name) ? new Set(keptFiles(files).map((file) => file.name)) : /* @__PURE__ */ new Set();
    for (const file of files) {
      if (!file.file) continue;
      if ((listed += 1) > STORE_TREE_FILES_MAX) return found;
      const at = path.join(target, entry.name, file.name);
      found.push({ relative: `${entry.name}/${file.name}`, target: at, bytes: keptHere.has(file.name) ? await readNoteFile(at) : null });
    }
  }
  return found;
}
const movedNotePath = (scope, address, relative) => `${notesFolder(scope, address)}/${relative}`;
const movedNoteFile = (seen, scope, address, relative) => resolveStatusFile(seen, movedNotePath(scope, address, relative));
class Recent {
  constructor(count, bytes) {
    this.count = count;
    this.bytes = bytes;
  }
  entries = /* @__PURE__ */ new Map();
  size = 0;
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return void 0;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  set(key, value, size = 0) {
    const held = this.entries.get(key);
    if (held) {
      this.size -= held.size;
      this.entries.delete(key);
    }
    this.entries.set(key, { value, size });
    this.size += size;
    for (const [oldest, entry] of this.entries) {
      if (this.entries.size <= this.count && this.size <= this.bytes) break;
      this.entries.delete(oldest);
      this.size -= entry.size;
    }
  }
}
const changes = new Recent(2e5, 256 * 1024 * 1024);
const textHash = (text) => createHash("sha256").update(text).digest("hex");
function keptForm(change) {
  if (change?.kind !== "note") return change;
  const { block, ...rest } = change;
  return { ...rest, block: { index: block.index, kind: block.kind, hash: textHash(block.text), bytes: Buffer.byteLength(block.text) } };
}
async function keptChange(target, name, stat = null) {
  return (await keptChangeRead(target, name, stat)).change;
}
async function keptChangeRead(target, name, stat = null) {
  const info = stat ?? await lstat(target).catch(() => null);
  if (!info?.isFile()) return { change: null, read: false };
  if (Number(info.size) > NOTE_FILE_MAX) return { change: null, read: true };
  const key = `${target}\0${info.size}`;
  const known = changes.get(key);
  if (known !== void 0) return { change: known, read: true };
  const bytes = await readNoteFile(target);
  const change = bytes ? keptForm(storedChange(name, bytes)) : null;
  const read = bytes?.length === Number(info.size);
  if (read) changes.set(key, change, change?.kind === "note" ? 1024 + Buffer.byteLength(change.text) + 64 * change.mentions.length + Buffer.byteLength(JSON.stringify(change.mentions)) : Number(info.size));
  return { change, read };
}
const writtenBlocks = new Recent(512, 32 * 1024 * 1024);
async function writtenBlockAt(target, name, hash) {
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
const hashLookups = /* @__PURE__ */ new WeakMap();
function blockHashes(blocks) {
  let found = hashLookups.get(blocks);
  if (found) return found;
  found = { hashes: [], byHash: /* @__PURE__ */ new Map() };
  for (const block of blocks) {
    const hash = textHash(block.text);
    found.hashes[block.index] = hash;
    if (!found.byHash.has(hash)) found.byHash.set(hash, block);
  }
  hashLookups.set(blocks, found);
  return found;
}
const placements = new Recent(1e5, Infinity);
const GONE = { status: "gone", index: null, line: null, words: null };
async function notePlacement(model, blocks, artifact) {
  const ref = model.block;
  const key = `${model.firstTarget}\0${ref.hash}\0${isMarkdown(artifact.name)}\0${artifact.version}`;
  const known = placements.get(key);
  if (known) return known;
  const { hashes, byHash } = blockHashes(blocks);
  const sameVersion = model.version === artifact.version;
  let written;
  if (ref.kind === "file") {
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
const boundedBlock = (block) => Buffer.byteLength(block.text) > BLOCK_TEXT_MAX ? { index: block.index, kind: block.kind, text: null, shown: null } : block;
async function returnedBlock(model, whole = false) {
  if (model.carriedOver) return model.block === null ? null : whole ? model.block : boundedBlock(model.block);
  const ref = model.block;
  const unread = { index: ref.index, kind: ref.kind, text: null, shown: null };
  if (ref.bytes > BLOCK_TEXT_MAX && !whole) return unread;
  const block = await writtenBlockAt(model.firstTarget, model.firstFile, ref.hash);
  return block ? { index: block.index, kind: block.kind, text: block.text, shown: block.shown } : unread;
}
const versionTexts = new Recent(256, 64 * 1024 * 1024);
const versionBlocks = new Recent(256, 64 * 1024 * 1024);
const isMarkdown = (name) => name.toLowerCase().endsWith(".md");
function blocksOf(name, version, content) {
  const key = `${isMarkdown(name)}\0${version}`;
  let blocks = versionBlocks.get(key);
  if (!blocks) {
    blocks = documentBlocks(name, content);
    versionBlocks.set(key, blocks, Buffer.byteLength(content) * 2);
  }
  return blocks;
}
const histories = new Recent(256, Infinity);
const HISTORY_REVISIONS_MAX = 500;
const HISTORY_BYTES_MAX = 128 * 1024 * 1024;
const BATCH_BYTES_MAX = 48 * 1024 * 1024;
const VERSION_BYTES_MAX = 16 * 1024 * 1024;
const blobVersions = new Recent(1e5, Infinity);
const versionOf = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
function batchBlobs(stdout) {
  const blobs = /* @__PURE__ */ new Map();
  for (let at = 0; at < stdout.length; ) {
    const end = stdout.indexOf(10, at);
    if (end === -1) break;
    const header = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(stdout.subarray(at, end).toString("latin1"));
    if (!header) {
      at = end + 1;
      continue;
    }
    const size = Number(header[2]);
    blobs.set(header[1], stdout.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return blobs;
}
async function readBlobs(base, blobs) {
  const found = /* @__PURE__ */ new Map();
  for (let first = 0; first < blobs.length; ) {
    let last = first, bytes = 0;
    while (last < blobs.length && (last === first || bytes + blobs[last].size <= BATCH_BYTES_MAX)) bytes += blobs[last++].size;
    const listed = await runGit(base, ["cat-file", "--batch"], { input: blobs.slice(first, last).map((blob) => `${blob.id}
`).join("") }).catch(() => null);
    if (listed?.ok) for (const [id, value] of batchBlobs(listed.stdout)) found.set(id, value);
    first = last;
  }
  return found;
}
const textOfBytes = (bytes) => {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
};
async function versionTextsOf(seen, location, wanted) {
  const texts = /* @__PURE__ */ new Map();
  const missing = [];
  for (const version of wanted) {
    const known = versionTexts.get(version);
    if (known !== void 0) texts.set(version, known);
    else missing.push(version);
  }
  if (!missing.length) return texts;
  const base = seen.store.base;
  const file = `${ARTIFACTS}/${location}`;
  const resolved = await runGit(base, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => null);
  const head = resolved?.ok ? resolved.text : "";
  const key = `${base}\0${location}`;
  let history = histories.get(key);
  let fetched = /* @__PURE__ */ new Map();
  if (!history || history.head !== head) {
    history = { head, blobs: /* @__PURE__ */ new Map() };
    const listed = head ? await runGit(base, ["log", "--format=%H", `-n${HISTORY_REVISIONS_MAX}`, "--", file]).catch(() => null) : null;
    const revisions = listed?.ok ? listed.text.split("\n").filter(Boolean) : [];
    const checked = revisions.length ? await runGit(base, ["cat-file", "--batch-check"], { input: revisions.map((revision) => `${revision}:${file}
`).join("") }).catch(() => null) : null;
    const blobs = /* @__PURE__ */ new Map();
    for (const line of checked?.ok ? checked.text.split("\n") : []) {
      const found = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(line);
      if (found && Number(found[2]) <= VERSION_BYTES_MAX) blobs.set(found[1], Number(found[2]));
    }
    let bytes = 0;
    const unknown = [];
    for (const [id, size] of blobs) {
      const known = blobVersions.get(id);
      if (known !== void 0) history.blobs.set(known, { id, size });
      else unknown.push({ id, size });
    }
    const read = unknown.filter((blob) => (bytes += blob.size) <= HISTORY_BYTES_MAX);
    fetched = read.length ? await readBlobs(base, read) : /* @__PURE__ */ new Map();
    for (const [id, value] of fetched) {
      const version = versionOf(value);
      blobVersions.set(id, version);
      history.blobs.set(version, { id, size: value.length });
    }
    histories.set(key, history);
  }
  const needed = missing.map((version) => history.blobs.get(version)).filter((blob) => blob !== void 0 && !fetched.has(blob.id));
  if (needed.length) for (const [id, value] of await readBlobs(base, needed)) fetched.set(id, value);
  for (const version of missing) {
    const blob = history.blobs.get(version);
    const value = blob === void 0 ? void 0 : fetched.get(blob.id);
    const text = value === void 0 || versionOf(value) !== version ? null : textOfBytes(value);
    if (text !== null) versionTexts.set(version, text, Buffer.byteLength(text));
    texts.set(version, text);
  }
  return texts;
}
const lineCount = (content) => {
  const lines = content.split("\n");
  return lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
};
function commentBlock(blocks, content, line) {
  if (line > lineCount(content)) return null;
  const block = blockAtLine(blocks, line) ?? blocks.filter((candidate) => candidate.endLine < line).at(-1) ?? blocks.find((candidate) => candidate.startLine > line) ?? null;
  return block ? { index: block.index, kind: block.kind, text: block.text, shown: block.shown } : null;
}
async function readModel(seen, scope, address, artifact) {
  const blocks = blocksOf(artifact.name, artifact.version, artifact.content);
  const location = artifactLocation(scope, address);
  const folders = new Map((await noteFolders(seen, scope, address)).map((folder) => [folder.id, folder]));
  const models = [];
  const base = (id, start, extra) => ({ id, ...start, files: folders.get(id)?.files ?? [], ...extra });
  for (const folder of folders.values()) {
    if (!NEW_NOTE_ID.test(folder.id)) continue;
    const first = folder.files.find((file) => file.change?.kind === "note");
    if (!first) continue;
    const value = first.change;
    models.push(base(folder.id, { type: value.type, author: value.author, at: value.at, version: value.version, block: value.block, words: value.words, text: value.text, mentions: value.mentions, gate: value.gate ?? null, carriedOver: null, firstFile: first.name, firstTarget: first.target }, {}));
  }
  const comments = (await commentFolderOf(seen, scope, address)).entries.filter((entry) => entry.comment);
  const earlier = await versionTextsOf(seen, location, new Set(comments.map(({ comment }) => comment.version).filter((version) => version !== artifact.version)));
  for (const { name, comment } of comments) {
    const id = name.slice(0, -".json".length);
    const content = comment.version === artifact.version ? artifact.content : earlier.get(comment.version) ?? null;
    const block = content === null ? null : commentBlock(blocksOf(artifact.name, comment.version, content), content, comment.line);
    models.push(base(`${CARRIED_PREFIX}${id}`, {
      type: "comment",
      author: { type: "person", name: comment.author.name, host: comment.author.host },
      at: comment.at,
      version: comment.version,
      block,
      words: null,
      text: comment.text,
      mentions: [],
      gate: null,
      carriedOver: { comment: id, line: comment.line },
      firstFile: null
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
const FINAL_DELIVERY = /* @__PURE__ */ new Set(["delivered", "reached"]);
const deliveryKey = (reply, to) => `${reply ?? ""}\0${to.kind}:${to.id}`;
function deliveriesOf(changes2) {
  const found = /* @__PURE__ */ new Map();
  const routes = /* @__PURE__ */ new Map();
  for (const change of changes2) if (change?.kind === "route") routes.set(deliveryKey(change.reply, change.to), change);
  for (const change of changes2) {
    if (change?.kind !== "delivery") continue;
    const key = deliveryKey(change.reply, change.to);
    if (FINAL_DELIVERY.has(found.get(key)?.state)) continue;
    found.set(key, { reply: change.reply, to: change.to, state: change.state, reason: change.reason, at: change.at });
  }
  const byReply = /* @__PURE__ */ new Map();
  for (const value of found.values()) {
    const entry = value.to.kind === "session" ? { session: value.to.id, state: value.state, reason: value.reason, at: value.at, goesTo: routeGoesTo(routes.get(deliveryKey(value.reply, value.to))) } : { item: value.to.id, state: value.state, at: value.at };
    byReply.set(value.reply, [...byReply.get(value.reply) ?? [], entry]);
  }
  return byReply;
}
function routeGoesTo(route) {
  const gate = route ? withAnswerGate(route.goesTo) : null;
  if (gate) return { kind: "with-answer", gate, question: null };
  const parts = route ? goesToParts(route.goesTo) : null;
  if (!parts) return null;
  return { kind: parts.kind, machine: parts.machineId === route.by.machine.id ? route.by.machine.host : parts.machineId };
}
const withKeptItems = (deliveries, mentions, at) => [
  ...deliveries,
  ...mentions.filter((mention) => mention.kind === "item" && !deliveries.some((entry) => entry.item === mention.id)).map((mention) => ({ item: mention.id, state: "kept", at }))
];
function buildNote(model, placement) {
  let text = model.text, mentions = model.mentions, textAt = model.at;
  const earlierTexts = [];
  const stateHistory = [];
  const replies = /* @__PURE__ */ new Map();
  let answer = null;
  for (const file of model.files) {
    const change = file.change;
    if (!change || file.name === model.firstFile || change.kind === "note") continue;
    if (change.kind === "answer") {
      if (model.gate && change.gate === model.gate.id && answer === null) answer = change;
      continue;
    }
    if (change.kind === "reply" && !replies.has(change.reply)) {
      replies.set(change.reply, { id: change.reply, author: change.author, at: change.at, text: change.text, edited: false, earlierTexts: [], mentions: change.mentions, deliveries: [], textAt: change.at });
    } else if (change.kind === "edit" && change.reply === null && sameAuthor(change.author, model.author)) {
      earlierTexts.push({ text, at: textAt });
      text = change.text;
      mentions = change.mentions;
      textAt = change.at;
    } else if (change.kind === "edit" && change.reply !== null && replies.has(change.reply) && sameAuthor(change.author, replies.get(change.reply).author)) {
      const reply = replies.get(change.reply);
      reply.earlierTexts.push({ text: reply.text, at: reply.textAt });
      Object.assign(reply, { text: change.text, mentions: change.mentions, edited: true, textAt: change.at });
    } else if (change.kind === "state") {
      stateHistory.push({ state: change.state, by: change.by, at: change.at });
    }
  }
  const deliveries = deliveriesOf(model.files.map((file) => file.change));
  for (const [id, reply] of replies) reply.deliveries = withKeptItems(deliveries.get(id) ?? [], reply.mentions, reply.at);
  const note = {
    id: model.id,
    type: model.type,
    state: stateHistory.at(-1)?.state ?? "open",
    author: model.author,
    at: model.at,
    version: model.version,
    block: null,
    words: model.words,
    placement,
    text,
    edited: earlierTexts.length > 0,
    earlierTexts,
    mentions,
    deliveries: withKeptItems(deliveries.get(null) ?? [], mentions, model.at),
    stateHistory,
    replies: [...replies.values()].map(({ textAt: textAt2, ...reply }) => {
      void textAt2;
      return reply;
    }),
    gate: model.gate ? questionGate(model.gate, model.at, answer) : null,
    carriedOver: model.carriedOver
  };
  return { note, model, author: model.author, files: model.files.length, replies: new Map([...replies].map(([id, reply]) => [id, reply.author])) };
}
function questionGate(gate, askedAt, answer) {
  const answered = answer && !answer.withdrawn ? { choice: answer.choice, note: answer.note, answeredAt: answer.at, by: answer.by } : null;
  const withdrawn = answer?.withdrawn ? { at: answer.at, by: { name: answer.by.name, host: answer.by.host } } : null;
  return { ...gate, askedAt, status: answered ? "answered" : withdrawn ? "withdrawn" : "pending", answer: answered, withdrawn };
}
async function computerHost(seen, id) {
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
async function heldQuestion(seen, gate) {
  if (typeof seen?.root !== "string") return null;
  try {
    const { heldGate } = await import("./store-artifacts.mjs");
    return (await heldGate(seen.root, gate))?.question ?? null;
  } catch {
    return null;
  }
}
async function namedDeliveries(seen, note) {
  const hosts = /* @__PURE__ */ new Map();
  const questions = /* @__PURE__ */ new Map();
  const name = async (deliveries) => {
    const named = [];
    for (const delivery of deliveries) {
      if (delivery.goesTo?.kind === "with-answer") {
        if (!questions.has(delivery.goesTo.gate)) questions.set(delivery.goesTo.gate, await heldQuestion(seen, delivery.goesTo.gate));
        named.push({ ...delivery, goesTo: { ...delivery.goesTo, question: questions.get(delivery.goesTo.gate) } });
        continue;
      }
      const machine = delivery.goesTo?.machine;
      if (typeof machine !== "string" || !MACHINE_ID.test(machine)) {
        named.push(delivery);
        continue;
      }
      if (!hosts.has(machine)) hosts.set(machine, await computerHost(seen, machine) ?? "another computer");
      named.push({ ...delivery, goesTo: { ...delivery.goesTo, machine: hosts.get(machine) } });
    }
    return named;
  };
  const replies = [];
  for (const reply of note.replies) replies.push({ ...reply, deliveries: await name(reply.deliveries) });
  return { deliveries: await name(note.deliveries), replies };
}
const returnedNote = async (entry, whole = false, seen = null) => ({ ...entry.note, ...await namedDeliveries(seen, entry.note), block: await returnedBlock(entry.model, whole) });
function notesWritten(entries, { since, until, target, reader = null }) {
  const inWindow = (at) => (since === null || at > since) && (until === null || at <= until);
  const heldFor = (deliveries) => deliveries.filter((delivery) => delivery.session && delivery.goesTo?.kind === "with-answer" && delivery.goesTo.gate === target);
  const found = [];
  const settle = [];
  const consider = (note, reply, written) => {
    if (written.author?.type !== "person") return;
    const held = heldFor(written.deliveries ?? []);
    const item = { note, reply, text: written.text, author: written.author, at: written.at };
    if (reader === null) {
      if (inWindow(written.at)) found.push({ ...item, held: held.length > 0 });
      return;
    }
    const mine = held.find((delivery) => delivery.session === reader);
    if (mine) {
      const pending = mine.state === "pending";
      const entry = { ...item, held: true, ...pending ? {} : { given: true } };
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
const HELD_SETTLE = Symbol("prism.heldSettle");
async function answerNotesRead(seen, location, written, settle = true) {
  if (!written.settle.length || typeof seen?.root !== "string") return written.notes;
  if (!settle) {
    for (const { item, ...delivery } of written.settle) item[HELD_SETTLE] = { root: seen.root, location, delivery };
    return written.notes;
  }
  const { deliverWithAnswer } = await import("./note-deliveries.mjs");
  const deliveries = written.settle.map(({ item: _item, ...delivery }) => delivery);
  const given = await deliverWithAnswer(seen.root, location, deliveries).catch(() => deliveries);
  written.settle.forEach(({ item }, index) => {
    if (!given.includes(deliveries[index])) item.given = true;
  });
  return written.notes;
}
async function settleHeldNotes(notes, options = {}) {
  const { deliverWithAnswer } = await import("./note-deliveries.mjs");
  const byPlace = /* @__PURE__ */ new Map();
  for (const note of notes) {
    const named = note?.[HELD_SETTLE];
    if (!named) continue;
    const key = `${named.root}\0${named.location}`;
    if (!byPlace.has(key)) byPlace.set(key, { root: named.root, location: named.location, deliveries: [], notes: [] });
    byPlace.get(key).deliveries.push(named.delivery);
    byPlace.get(key).notes.push(note);
  }
  const taken = /* @__PURE__ */ new Set();
  for (const { root, location, deliveries, notes: own } of byPlace.values()) {
    const given = await deliverWithAnswer(root, location, deliveries, options).catch(() => deliveries);
    deliveries.forEach((delivery, index) => {
      if (!given.includes(delivery)) taken.add(own[index]);
    });
  }
  return taken;
}
const currentAnswerReader = async () => (await import("./note-deliveries.mjs")).answerReader();
async function answerNotesOn(seen, scope, address, artifact, window, { settle = true } = {}) {
  const written = notesWritten((await readModel(seen, scope, address, artifact)).notes, { ...window, reader: await currentAnswerReader() });
  return answerNotesRead(seen, artifactLocation(scope, address), written, settle);
}
const questionTarget = (scope, address, gate) => {
  const location = artifactLocation(scope, address);
  const folder = scopeFolder(scope);
  return `note-gate:${scope.label}:${folder === "" ? location : location.slice(folder.length + 1)}#${gate}`;
};
async function withAnswerNotes(seen, returned, entries, scope, address) {
  const gate = returned.gate;
  if (!gate?.answer) return returned;
  const written = notesWritten(entries, { since: gate.askedAt ?? null, until: gate.answer.answeredAt ?? null, target: questionTarget(scope, address, gate.id), reader: await currentAnswerReader() });
  const notes = await answerNotesRead(seen, artifactLocation(scope, address), written);
  return notes.length ? { ...returned, gate: { ...gate, answer: { ...gate.answer, notes } } } : returned;
}
async function listNotes(seen, scope, address, artifact, offset = 1, lines, { whole = false } = {}) {
  const { blocks, notes } = await readModel(seen, scope, address, artifact);
  const start = Math.min(offset, notes.length + 1) - 1;
  const page = notes.slice(start, start + NOTE_PAGE);
  const next = start + page.length;
  const shown = blocks.filter((block) => block.endLine >= lines.first && block.startLine <= lines.last).map((block) => Buffer.byteLength(block.text) > BLOCK_TEXT_MAX && !whole ? { ...block, text: null, shown: null } : block);
  const returned = [];
  for (const entry of page) returned.push(await withAnswerNotes(seen, await returnedNote(entry, whole, seen), notes, scope, address));
  return { notes: returned, totalNotes: notes.length, nextNoteOffset: next < notes.length ? next + 1 : null, blocks: shown };
}
async function noteOf(seen, scope, address, artifact, id) {
  const { notes } = await readModel(seen, scope, address, artifact);
  const entry = notes.find((item) => item.note.id === id);
  if (!entry) return null;
  return { note: await withAnswerNotes(seen, await returnedNote(entry, false, seen), notes, scope, address), revision: entry.model.files.at(-1)?.name ?? id };
}
const noteChangeId = (note, name) => createHash("sha256").update(`${note}/${name}`).digest("hex").slice(0, 32);
const READS_PER_LISTED = 4;
const STAMPS_PER_LISTED = 50;
const LEARNED_TRUSTED_MS = 6e4;
const RACY_MS = 1e3;
const NOTE_LISTINGS_KEPT = 1024;
let noteListingsKept = NOTE_LISTINGS_KEPT;
const noteListings = /* @__PURE__ */ new Map();
const stampOf = (info) => `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
const racyAt = (info, now) => now - Number(info.mtimeMs) < RACY_MS || now - Number(info.ctimeMs) < RACY_MS;
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));
async function keptListing(target, now) {
  const info = await lstat(target, { bigint: true }).catch(() => null);
  if (!info?.isDirectory()) {
    noteListings.delete(target);
    return { listing: null, taken: false };
  }
  const stamp = stampOf(info);
  const kept = noteListings.get(target);
  let listing = kept;
  const taken = !(kept && kept.stamp === stamp && !kept.racy);
  if (taken) {
    const entries = await folderEntries(target);
    const files = /* @__PURE__ */ new Map();
    if (kept) {
      for (const entry of entries) if (kept.files.has(entry.name)) files.set(entry.name, { ...kept.files.get(entry.name), checked: -Infinity });
    }
    listing = { stamp, racy: racyAt(info, now), entries, files };
  }
  noteListings.delete(target);
  noteListings.set(target, listing);
  while (noteListings.size > noteListingsKept) noteListings.delete(noteListings.keys().next().value);
  return { listing, taken };
}
async function personNoteChanges(seen, artifacts, { latest = Infinity, now = Date.now() } = {}) {
  const bounded = Number.isFinite(latest);
  let reads = bounded ? Math.max(1, latest) * READS_PER_LISTED : Infinity;
  let stamps = bounded ? Math.max(1, latest) * STAMPS_PER_LISTED : Infinity;
  const candidates = [];
  let folders = 0;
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
    if (known && (known.racy || now - known.checked >= LEARNED_TRUSTED_MS) && stamps > 0) {
      stamps -= 1;
      const info = await lstat(candidate.target, { bigint: true }).catch(() => null);
      if (!info?.isFile()) {
        candidate.listing.files.delete(candidate.name);
        continue;
      }
      if (stampOf(info) === known.stamp && !known.racy) known.checked = now;
      else {
        candidate.listing.files.delete(candidate.name);
        known = void 0;
      }
    }
    if (!known) {
      if (reads <= 0) continue;
      reads -= 1;
      const info = await lstat(candidate.target, { bigint: true }).catch(() => null);
      if (!info?.isFile()) continue;
      const { change: change2, read } = await keptChangeRead(candidate.target, candidate.name, info);
      const author2 = change2?.kind === "state" || change2?.kind === "answer" ? change2.by : change2?.author;
      known = { stamp: stampOf(info), racy: racyAt(info, now), checked: now, person: author2?.type === "person", at: change2?.at ?? null };
      if (read) candidate.listing.files.set(candidate.name, known);
    }
    if (!known.person || aheadOfClock(known.at, now)) continue;
    const change = await keptChange(candidate.target, candidate.name);
    const author = change?.kind === "state" || change?.kind === "answer" ? change.by : change?.author;
    if (author?.type !== "person" || aheadOfClock(change.at, now)) {
      candidate.listing.files.delete(candidate.name);
      continue;
    }
    found.push({ artifact: candidate.artifact, note: candidate.note, name: candidate.name, change });
  }
  return found;
}
const mentionsItem = (mentions, item) => Array.isArray(mentions) && mentions.some((mention) => mention?.kind === "item" && mention.id === item);
async function notesMentioning(seen, scope, address, read, item) {
  const folders = await noteFolders(seen, scope, address);
  if (!folders.some((folder) => folder.files.some((file) => mentionsItem(file.change?.mentions, item)))) return [];
  const artifact = await read();
  if (!artifact) return [];
  const { notes } = await readModel(seen, scope, address, artifact);
  const found = [];
  for (const entry of notes) if (entry.note.state === "open" && mentionsItem(entry.note.mentions, item)) found.push(await returnedNote(entry, false, seen));
  return found;
}
async function personNotesSince(seen, scope, address, artifact, since) {
  const { notes } = await readModel(seen, scope, address, artifact);
  const after = (at) => since === null || at > since;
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
const OPERATIONS = {
  write: { required: ["version", "line", "text"], optional: ["words", "occurrence", "mentions"] },
  ask: { required: ["version", "line", "question", "context", "recommended"], optional: ["words", "occurrence", "options", "addressedTo"] },
  reply: { required: ["note", "text"], optional: ["mentions"] },
  edit: { required: ["note", "text"], optional: ["reply", "mentions"] },
  set_state: { required: ["note", "state"], optional: [] }
};
const PLACE = { required: ["version", "block", "text"], optional: ["words", "mentions"] };
const invalid = (index, why) => fail("invalid_input", `Operation ${index + 1} of update_notes ${why}; nothing was stored.`);
function checkShape(operations, places) {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 20) throw fail("invalid_input", "update_notes takes operations, 1 to 20 of write, ask, reply, edit, and set_state; nothing was stored.");
  operations.forEach((operation, index) => {
    if (!isRecord(operation) || typeof operation.op !== "string") throw invalid(index, "is no object with an op");
    const form = places && operation.op === "place" ? PLACE : Object.hasOwn(OPERATIONS, operation.op) ? OPERATIONS[operation.op] : void 0;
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
    if (Object.hasOwn(operation, "mentions") && (!Array.isArray(operation.mentions) || !operation.mentions.every((mention) => hasKeys(mention, ["kind", "id"]) && (mention.kind === "item" || mention.kind === "session") && textOf(mention.id, 1, MENTION_ID_MAX)))) {
      throw invalid(index, 'needs mentions as a list of { kind: "item" | "session", id }');
    }
    if (Object.hasOwn(operation, "mentions") && !mentionsFit(operation.mentions)) {
      throw fail("text_invalid", `The mentions of operation ${index + 1}, written one after another as their tokens @item:<id> and @session:<id> with duplicates, take more than the ${MENTION_TOKENS_MAX} characters a text holds, at most ${MENTIONS_MAX} mentions; nothing was stored.`);
    }
  });
}
function checkQuestion(operation, index) {
  const options = operation.options ?? null;
  if (options !== null && !(Array.isArray(options) && options.length >= 1 && options.length <= OPTIONS_MAX && options.every((option) => isRecord(option) && Object.keys(option).every((key) => ["id", "label", "consequence"].includes(key)) && typeof option.id === "string" && OPTION_ID.test(option.id) && typeof option.label === "string" && option.label.trim() !== "" && option.label.length <= OPTION_LABEL_MAX) && new Set(options.map((option) => option.id)).size === options.length)) {
    throw invalid(index, `needs options as 1 to ${OPTIONS_MAX} { id, label, consequence } with distinct lowercase slug ids and labels of at most ${OPTION_LABEL_MAX} characters`);
  }
  const missing = (options ?? []).filter((option) => typeof option.consequence !== "string" || option.consequence.trim() === "" || option.consequence.length > CONSEQUENCE_MAX).map((option) => option.id);
  if (missing.length) throw invalid(index, `needs a consequence of at most ${CONSEQUENCE_MAX} characters for each option, one sentence on what happens if the person picks it; missing for ${missing.join(", ")}`);
  if (operation.question.trim() === "" || operation.question.length > NOTE_TEXT_MAX) throw fail("text_invalid", `A question holds 1 to ${NOTE_TEXT_MAX} characters and not only whitespace; nothing was stored.`);
  if (operation.context.trim() === "" || operation.context.length > QUESTION_CONTEXT_MAX) {
    throw invalid(index, `needs context, at most ${QUESTION_CONTEXT_MAX} characters that say in plain language what the choice changes, so a person who has not followed the work can answer from the question alone`);
  }
  const recommended = operation.recommended;
  if (!isRecord(recommended) || Object.keys(recommended).some((key) => key !== "option" && key !== "reason") || typeof recommended.reason !== "string" || recommended.reason.trim() === "" || recommended.reason.length > RECOMMENDATION_MAX) {
    throw invalid(index, `needs recommended as { option, reason } with a reason of at most ${RECOMMENDATION_MAX} characters`);
  }
  if (options !== null && !options.some((option) => option.id === recommended.option)) throw invalid(index, "needs recommended.option naming one of the question's options");
  if (options === null && recommended.option !== void 0) throw invalid(index, "has recommended.option, but a question without options takes only recommended.reason");
  if (Object.hasOwn(operation, "addressedTo")) {
    try {
      parseAddressedTo(operation.addressedTo);
    } catch (caught) {
      throw invalid(index, `has invalid addressedTo: ${caught.message}`);
    }
  }
}
function checkText(text) {
  if (!noteText(text)) throw fail("text_invalid", `A note's or reply's text holds 1 to ${NOTE_TEXT_MAX} characters and not only whitespace; nothing was stored.`);
}
async function checkMentions(mentions, author, itemExists) {
  const kept = [];
  const seenKeys = /* @__PURE__ */ new Set();
  for (const mention of mentions ?? []) {
    if (author.type === "agent" && mention.kind === "session") throw fail("agent_mention_session", "An agent may mention work items only, never a session, so the note was not stored; mention the work item instead.");
    if (mention.kind === "item" && !await itemExists(mention.id)) throw fail("mention_unknown", `The roadmap holds no entry ${JSON.stringify(mention.id)}, so the note was not stored; mention a roadmap entry by its id.`);
    const key = `${mention.kind}:${mention.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    kept.push({ kind: mention.kind, id: mention.id });
  }
  return kept;
}
async function applyNoteOperations(seen, scope, address, artifact, operations, { author, itemExists, places = false, initiative = null, routes = /* @__PURE__ */ new Map() }) {
  checkShape(operations, places);
  const model = await readModel(seen, scope, address, artifact);
  const byId = new Map(model.notes.map((entry) => [entry.note.id, { ...entry, open: entry.note.state === "open", index: entry.note.placement.status === "gone" ? null : entry.note.placement.index }]));
  let total = model.notes.length;
  const writes = [];
  const results = [];
  const known = (id) => {
    const note = byId.get(id);
    if (!note) throw fail("note_unknown", `This artifact holds no note ${JSON.stringify(id)}; read its notes with get_artifact; nothing was stored.`);
    if (note.files >= FILES_PER_NOTE_MAX) throw fail("note_limit", `The note ${id} already holds the ${FILES_PER_NOTE_MAX} changes that a note may hold, so nothing was stored.`);
    return note;
  };
  const add = (id, value) => {
    const at = nextTime();
    writes.push({ id, at, value: { ...value, at } });
    const note = byId.get(id);
    if (note) note.files += 1;
  };
  const sent = [];
  const sendsOf = (mentions, noteAuthor) => {
    const targets = mentions.map((mention) => ({ kind: mention.kind, id: mention.id }));
    if (noteAuthor?.type === "agent" && author.type === "person" && !targets.some((target) => target.kind === "session" && target.id === noteAuthor.session)) targets.push({ kind: "session", id: noteAuthor.session });
    return targets;
  };
  const sentKey = (id, reply, session) => `${id}\0${reply ?? ""}\0${session}`;
  const sentTo = /* @__PURE__ */ new Set();
  for (const entry of model.notes) {
    for (const delivery of entry.note.deliveries ?? []) if (delivery.session !== void 0) sentTo.add(sentKey(entry.note.id, null, delivery.session));
    for (const reply of entry.note.replies ?? []) for (const delivery of reply.deliveries ?? []) if (delivery.session !== void 0) sentTo.add(sentKey(entry.note.id, reply.id, delivery.session));
  }
  const send = (id, reply, targets) => {
    for (const to of targets) {
      if (to.kind !== "session") continue;
      sentTo.add(sentKey(id, reply, to.id));
      const route = routes.get(to.id);
      if (route) add(id, { kind: "route", reply, to, goesTo: route.goesTo, by: route.by });
      add(id, { kind: "delivery", reply, to, state: "pending", reason: route?.reason ?? null });
      sent.push({ note: id, reply, session: to.id });
    }
  };
  const sendFiles = (targets) => targets.reduce((count, target) => count + (routes.has(target.id) ? 2 : 1), 0);
  const fits = (note, count) => {
    if (note.files + count > FILES_PER_NOTE_MAX) throw fail("note_limit", `The note ${note.note.id} would hold more than the ${FILES_PER_NOTE_MAX} changes that a note may hold, so nothing was stored.`);
  };
  for (const operation of operations) {
    if (operation.op === "write" || operation.op === "ask" || operation.op === "place") {
      if (operation.version !== artifact.version) throw fail("stale_version", `${artifact.name} is at another version now; read it again with get_artifact and write the note on its current version; nothing was stored.`, { version: artifact.version });
      const placed = operation.op === "place";
      const block = placed ? model.blocks.find((candidate) => candidate.index === operation.block) : blockAtLine(model.blocks, operation.line);
      if (!block) {
        throw fail("block_not_found", placed ? `${artifact.name} has no block ${operation.block} on this version; choose a block that the page shows; nothing was stored.` : `Line ${operation.line} of ${artifact.name} ${operation.line > lineCount(artifact.content) ? "lies past its end" : "holds no block"}; name a line of the block the note is about; nothing was stored.`);
      }
      const asking = operation.op === "ask";
      const text = asking ? operation.question : operation.text;
      checkText(text);
      let words = null;
      if (placed && (operation.words ?? null) !== null) {
        const { text: text2, start } = operation.words;
        if (!textOf(text2, 1, NOTE_WORDS_MAX) || text2.trim() === "") throw fail("text_invalid", `A note's words hold 1 to ${NOTE_WORDS_MAX} characters and not only whitespace; nothing was stored.`);
        if (block.kind === "file" || block.shown.slice(start, start + text2.length) !== text2) {
          throw fail("words_not_found", block.kind === "file" ? `A note on ${artifact.name} is about the whole file, so it takes no words; write it without words; nothing was stored.` : `Block ${block.index} does not show ${JSON.stringify(text2)} at ${start}; select the words again as the block's shown text gives them; nothing was stored.`);
        }
        words = { text: text2, start };
      } else if (!placed && operation.words !== void 0) {
        if (!textOf(operation.words, 1, NOTE_WORDS_MAX) || operation.words.trim() === "") throw fail("text_invalid", `A note's words hold 1 to ${NOTE_WORDS_MAX} characters and not only whitespace; nothing was stored.`);
        const occurrence = operation.occurrence ?? 1;
        const found = block.kind === "file" ? { start: null, found: 0 } : wordStart(block.shown, operation.words, occurrence);
        if (found.start === null) {
          throw fail("words_not_found", block.kind === "file" ? `A note on ${artifact.name} is about the whole file, so it takes no words; write it without words; nothing was stored.` : `The block at line ${operation.line} shows ${JSON.stringify(operation.words)} ${found.found === 0 ? "nowhere" : `only ${found.found} time${found.found === 1 ? "" : "s"}`}; quote the words as the block's shown text in get_artifact's blocks gives them, without Markdown marks; nothing was stored.`);
        }
        words = { text: operation.words, start: found.start };
      }
      const mentions = asking ? [] : await checkMentions(operation.mentions, author, itemExists);
      const open2 = [...byId.values()].find((note) => note.open && note.author.type === "agent" && sameAuthor(note.author, author) && note.index === block.index);
      if (open2) throw fail("note_open_on_block", `This session already has the open note ${open2.note.id} on this block; reply to it with reply instead of adding another note, or mark it addressed first; nothing was stored.`, { note: open2.note.id });
      if (total >= NOTES_PER_ARTIFACT_MAX) throw fail("note_limit", `${artifact.name} already holds the ${NOTES_PER_ARTIFACT_MAX} notes that an artifact may hold, so nothing was stored.`);
      const id = `n-${randomBytes(8).toString("hex")}`;
      const written = { index: block.index, kind: block.kind, text: block.text, shown: block.shown };
      const options = asking ? (operation.options ?? null)?.map((option) => ({ id: option.id, label: option.label, consequence: option.consequence })) ?? null : null;
      const gate = asking ? { id: `gate-${randomBytes(8).toString("hex")}`, kind: "decision", question: text, context: operation.context, options, recommended: { option: operation.recommended.option ?? null, reason: operation.recommended.reason }, initiative } : null;
      add(id, { kind: "note", location: model.location, version: artifact.version, block: written, words, type: asking ? "question" : "comment", text, author, mentions, ...gate ? { gate } : {} });
      byId.set(id, { note: { id }, model: null, author, files: 1, replies: /* @__PURE__ */ new Map(), open: true, index: block.index });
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
      const targets = mentions.filter((mention) => mention.kind === "session" && !sentTo.has(sentKey(operation.note, reply, mention.id))).map((mention) => ({ kind: "session", id: mention.id }));
      fits(note, 1 + sendFiles(targets));
      add(operation.note, { kind: "edit", reply, text: operation.text, mentions, author });
      send(operation.note, reply, targets);
      results.push({ note: operation.note, ...reply === null ? {} : { reply } });
    } else {
      const note = known(operation.note);
      add(operation.note, { kind: "state", state: operation.state, by: author });
      note.open = operation.state === "open";
      results.push({ note: operation.note });
    }
  }
  const files = [];
  for (const { id, at, value } of writes) {
    const name = changeName(at);
    const bytes = Buffer.from(`${JSON.stringify(value)}
`, "utf8");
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
  if (places) return { results, notes, sent, changes: files.map(({ target }, index) => ({ note: writes[index].id, name: path.basename(target), at: writes[index].at, value: writes[index].value })) };
  return { results, notes };
}
async function questionModels(seen, scope, address) {
  const found = [];
  for (const folder of await noteFolders(seen, scope, address)) {
    if (!NEW_NOTE_ID.test(folder.id)) continue;
    const first = folder.files.find((file) => file.change?.kind === "note");
    if (!first || first.change.type !== "question" || !first.change.gate) continue;
    const value = first.change;
    found.push({
      folder,
      first,
      model: { id: folder.id, type: value.type, author: value.author, at: value.at, version: value.version, block: value.block, words: value.words, text: value.text, mentions: value.mentions, gate: value.gate, carriedOver: null, firstFile: first.name, firstTarget: first.target, files: folder.files }
    });
  }
  return found;
}
async function questionGatesOf(seen, scope, address, { whole = false } = {}) {
  const gates = [];
  for (const { model } of await questionModels(seen, scope, address)) {
    const { note } = buildNote(model, GONE);
    gates.push({ note: model.id, gate: note.gate, version: model.version, block: await returnedBlock(model, whole), words: model.words, author: model.author, state: note.state, revision: model.files.at(-1)?.name ?? model.id });
  }
  return gates.sort((left, right) => left.gate.askedAt < right.gate.askedAt ? -1 : left.gate.askedAt > right.gate.askedAt ? 1 : left.note < right.note ? -1 : left.note > right.note ? 1 : 0);
}
async function lastAnsweredQuestion(seen, scope, address) {
  let last = null;
  for (const { model } of await questionModels(seen, scope, address)) {
    const answer = buildNote(model, GONE).note.gate?.answer ?? null;
    if (!answer || typeof answer.answeredAt !== "string" || last && last.at >= answer.answeredAt) continue;
    last = { gate: model.gate.id, version: model.version, at: answer.answeredAt, by: answer.by ? { name: answer.by.name, host: answer.by.host ?? null } : null, choice: answer.choice ?? null, note: answer.note ?? null };
  }
  return last;
}
async function historyText(seen, scope, address, version) {
  return (await versionTextsOf(seen, artifactLocation(scope, address), /* @__PURE__ */ new Set([version]))).get(version) ?? null;
}
async function answerQuestionGate(seen, scope, address, id, { choice = null, note = null, withdrawn = false, by, revision = null }) {
  const held = (await questionModels(seen, scope, address)).find(({ model: model2 }) => model2.gate.id === id);
  if (!held) throw fail("unknown_gate", `No question on this artifact holds the gate ${id}; nothing was recorded.`);
  const { model } = held;
  const current = buildNote(model, GONE).note;
  const newest = model.files.at(-1)?.name ?? model.id;
  if (revision !== null && revision !== newest) throw fail("note_changed", `The question ${model.id} changed since the page read it; nothing was recorded.`, { revision: newest });
  if (current.gate.status !== "pending") throw fail("gate_answered", `The question gate ${id} ${current.gate.status === "answered" ? "already has an answer" : "was withdrawn"}; nothing was recorded.`);
  if (!withdrawn) {
    const options = model.gate.options;
    if (choice !== null && !(options ?? []).some((option) => option.id === choice)) throw fail("invalid_answer", `The question gate ${id} offers no option ${JSON.stringify(choice)}; nothing was recorded.`);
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
    const bytes = Buffer.from(`${JSON.stringify(value)}
`, "utf8");
    if (!storedChange(name, bytes)) throw fail("invalid_answer", "The answer is not of the form that every reader takes, so nothing was recorded.");
    const relative = `${notesFolder(scope, address)}/${model.id}/${name}`;
    if (!storePathFits(relative)) throw fail("artifact_path_too_long", "The question lies at a location too long for its answer's file to fit a store path, so nothing was recorded.");
    files.push({ target: await resolveStatusFile(seen, relative), bytes, name, at, value });
  }
  for (const { target, bytes } of files.slice().reverse()) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeAtomically(target, bytes);
  }
  if (seen.store.sync) scheduleRecordSync(seen.store.base);
  const after = (await questionModels(seen, scope, address)).find((entry) => entry.model.gate.id === id);
  return { note: model.id, gate: after ? buildNote(after.model, GONE).note.gate : current.gate, changes: files.map(({ target, at, value }) => ({ note: model.id, name: path.basename(target), at, value })) };
}
const noteFolderEntries = (target) => folderEntries(target);
async function noteFolderChanges(folder) {
  const found = [];
  for (const file of keptFiles(await folderEntries(folder))) {
    const target = path.join(folder, file.name);
    found.push({ name: file.name, target, change: await keptChange(target, file.name) });
  }
  return found;
}
async function addDeliveryChanges(store, folder, values) {
  const held = keptFiles(await folderEntries(folder)).length;
  if (!values.length || held + values.length > FILES_PER_NOTE_MAX) return [];
  const files = [];
  for (const value of values) {
    const at = nextTime();
    const change = { ...value, at };
    const name = changeName(at);
    const bytes = Buffer.from(`${JSON.stringify(change)}
`, "utf8");
    if (change.kind !== "delivery" && change.kind !== "route" || !storedChange(name, bytes)) throw fail("invalid_input", "The delivery is not of the form that every reader takes, so nothing was recorded.");
    files.push({ target: path.join(folder, name), bytes, change });
  }
  for (const { target, bytes } of files) await writeAtomically(target, bytes);
  if (store.sync) scheduleRecordSync(store.base);
  return files.map((file) => file.change);
}
export {
  BLOCK_TEXT_MAX,
  HELD_SETTLE,
  ITEM_DELIVERY_STATES,
  MENTIONS_MAX,
  MENTION_ID_MAX,
  MENTION_TOKENS_MAX,
  NOTE_PAGE,
  NOTE_TEXT_MAX,
  NOTE_WORDS_MAX,
  NoteError,
  SESSION_DELIVERY_STATES,
  addDeliveryChanges,
  answerNotesOn,
  answerQuestionGate,
  applyNoteOperations,
  deliveriesOf,
  deliveryKey,
  goesToParts,
  historyText,
  lastAnsweredQuestion,
  listNotes,
  movedNoteFile,
  movedNotePath,
  noteChangeId,
  noteFilesOf,
  noteFolderChanges,
  noteFolderEntries,
  noteOf,
  notesFolder,
  notesMentioning,
  personNoteChanges,
  personNotesSince,
  questionGatesOf,
  sameAuthor,
  settleHeldNotes,
  storedChange,
  withAnswerGate
};
