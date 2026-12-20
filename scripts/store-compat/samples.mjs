// Saved record samples, packed one file per record kind: test/store-samples/<folder>/<kind>.json holds
// { "kind": "<kind>", "samples": [{ "path": "<store path>", "content": "<text>" }] }, with "base64" in place of "content" for bytes that are not UTF-8 text,
// so every tracked sample path stays short however deep the store path it stands for.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A sample folder that breaks the packed form; its message starts with "<folder>/<file>: ". */
export class SampleFolderError extends Error {}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Whether bytes are UTF-8 text that encodes back to the same bytes. */
const isText = (bytes) => Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes);

function badPath(relative) {
  if (typeof relative !== "string" || relative === "") return "a sample has no path";
  if (relative.startsWith("/") || /^[A-Za-z]:/.test(relative)) return `the sample path ${relative} is absolute`;
  if (relative.includes("\\")) return `the sample path ${relative} holds a backslash`;
  for (const segment of relative.split("/")) {
    if (segment === "") return `the sample path ${relative} holds an empty segment`;
    if (segment === "." || segment === "..") return `the sample path ${relative} holds ${segment}`;
  }
  return null;
}

/** The parsed packed files of one sample folder, by file name in name order: each { file, kind, samples: [{ path, bytes }] }. */
export function readPackedFiles(samples, folder) {
  const base = path.join(samples, folder);
  const entries = readdirSync(base, { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const fail = (file, reason) => { throw new SampleFolderError(`${folder}/${file}: ${reason}`); };
  const packed = [];
  const seen = new Map();
  for (const entry of entries) {
    const file = entry.name;
    if (entry.isDirectory()) fail(file, "is a folder; a sample folder holds only packed <kind>.json files");
    if (!file.endsWith(".json")) fail(file, "is not a packed <kind>.json file");
    let value;
    try { value = JSON.parse(readFileSync(path.join(base, file), "utf8")); }
    catch { fail(file, "is not JSON"); }
    if (!isObject(value) || typeof value.kind !== "string" || !value.kind || !Array.isArray(value.samples)) fail(file, "is not an object with a kind and a samples list");
    if (!value.samples.length) fail(file, "holds no sample");
    const read = [];
    for (const sample of value.samples) {
      if (!isObject(sample)) fail(file, "a sample is not an object");
      const reason = badPath(sample.path);
      if (reason) fail(file, reason);
      let bytes;
      if (typeof sample.content === "string") bytes = Buffer.from(sample.content, "utf8");
      else if (typeof sample.base64 === "string") bytes = Buffer.from(sample.base64, "base64");
      else fail(file, `the sample ${sample.path} has neither content nor base64`);
      if (seen.has(sample.path)) fail(file, `the sample ${sample.path} is also in ${folder}/${seen.get(sample.path)}`);
      seen.set(sample.path, file);
      read.push({ path: sample.path, bytes });
    }
    packed.push({ file, kind: value.kind, samples: read });
  }
  return packed;
}

/** The samples of one sample folder, sorted by store path: each { path, bytes }. */
export function readSampleFolder(samples, folder) {
  return readPackedFiles(samples, folder).flatMap((packed) => packed.samples).sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

/** The text of a packed file holding the given samples, JSON indented by two spaces with a final newline. */
export function packedText(kind, samples) {
  const entries = samples.map(({ path: relative, bytes }) => (isText(bytes) ? { path: relative, content: bytes.toString("utf8") } : { path: relative, base64: bytes.toString("base64") }));
  return `${JSON.stringify({ kind, samples: entries }, null, 2)}\n`;
}

/** Write a packed file of a sample folder, or remove it when it is left with no sample. */
export function writePackedFile(samples, folder, file, kind, entries) {
  const target = path.join(samples, folder, file);
  if (entries.length) writeFileSync(target, packedText(kind, entries));
  else if (existsSync(target)) rmSync(target);
}
