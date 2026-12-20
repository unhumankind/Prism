import path from "node:path";
import { locationArtifact } from "./artifact-paths.mjs";
import { storeFileKind } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";

// Every file that a record store shares is a record of one kind, and each kind is read and written by the module that owns it.
// The kinds are named here so that a check of saved record samples, and a run of two Prism versions on one store, name records by kind.
// record-store.mts decides a path's kind in storeFileKind, which its isStoreFile reads, so no file is shared without a kind.
// Each codec loads its owning module only when a round trip needs it, as record-merge.mts does, so this module adds no import cycle.

/** Every kind of record that a store shares, in a fixed order. */
export const STORE_RECORD_KINDS: readonly string[] = Object.freeze([
  "store-format", "housekeeping", "roadmap", "project-settings", "repository",
  "initiative", "state", "work-item", "claim", "asker", "continuation", "resolution", "setting",
  "review", "change-map", "design-view", "frozen-tests", "test-command", "run",
  "approval-asker", "approval-continuation", "approval-resolution", "test-commands", "computer",
  "format-migration", "format-finding", "migration", "artifact-migration",
  "artifact", "artifact-status", "artifact-accepted", "artifact-comment", "artifact-note", "artifact-identity"
]);

/** The record kind of a store-relative path, or null exactly for a path that the store does not share. */
export function storeRecordKind(relative: string): string | null {
  return storeFileKind(relative);
}

type Codec = { read: (relative: string, bytes: Buffer) => unknown; write: (value: any, relative: string) => string | Buffer };

const isRecord = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);
const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const text = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

// A record that its owning module reads as any JSON object, of the given schemaVersion where one is named, and writes as indented JSON.
function jsonObject(label: string, check: (value: Record<string, any>) => string | null = () => null): Codec {
  return {
    read: (_relative, bytes) => {
      const value = parseStoreJson(bytes);
      if (!isRecord(value)) throw new Error(`The ${label} must be a JSON object.`);
      const problem = check(value);
      if (problem) throw new Error(problem);
      return value;
    },
    write: pretty
  };
}

const schemaVersion = (expected: number) => (value: Record<string, any>) => (value.schemaVersion === expected ? null : `schemaVersion must be ${expected}.`);

// Bytes that no reader of Prism parses, which every writer keeps as they are.
const asBytes: Codec = { read: (_relative, bytes) => Buffer.from(bytes), write: (value: Buffer) => value };
const asText: Codec = { read: (_relative, bytes) => text(bytes), write: (value: string) => value };

const segments = (relative: string) => relative.split("/");
const withoutJson = (name: string) => name.slice(0, -".json".length);
// The gate target that a continuation record names: gate:<initiative>/<gate> for an initiative's gate, approval:<gate> for an approval gate.
const continuationTarget = (relative: string) => {
  const names = segments(relative);
  return names[0] === "initiatives" ? `gate:${names[1]}/${withoutJson(names[3])}` : `approval:${withoutJson(names[1])}`;
};

const asker = async (): Promise<Codec> => {
  const { readAskerBytes, askerContents } = await import("./gate-askers.mjs");
  return { read: (_relative, bytes) => readAskerBytes(bytes), write: askerContents };
};
const continuation = async (): Promise<Codec> => {
  const { readContinuationBytes, continuationContents } = await import("./gate-continuations.mjs");
  return { read: (relative, bytes) => readContinuationBytes(continuationTarget(relative), bytes), write: continuationContents };
};
const resolution = async (): Promise<Codec> => {
  const { readResolutionBytes, resolutionContents } = await import("./gate-resolutions.mjs");
  return { read: (_relative, bytes) => readResolutionBytes(bytes), write: resolutionContents };
};

const CODECS: Readonly<Record<string, () => Promise<Codec>>> = Object.freeze({
  "store-format": async () => {
    const { parseStoreFormat, storeFormatText } = await import("./store-format.mjs");
    return {
      read: (_relative, bytes) => {
        const found = parseStoreFormat(bytes);
        if (found.format === null) throw new Error("The store format record must be { schemaVersion: 1, format } with a whole format of at least 1.");
        return found;
      },
      write: (found: { format: number; release: string | null }) => storeFormatText(found.format, found.release)
    };
  },
  housekeeping: async () => asText,
  roadmap: async () => {
    const { readRoadmapBytes, serializeRoadmap } = await import("./roadmap.mjs");
    return { read: (_relative, bytes) => readRoadmapBytes(bytes), write: serializeRoadmap };
  },
  "project-settings": async () => {
    const { parseProjectRecord, projectRecordContents } = await import("./project-settings-store.mjs");
    return { read: (_relative, bytes) => parseProjectRecord(bytes), write: projectRecordContents };
  },
  repository: async () => jsonObject("repository registration", (value) => schemaVersion(1)(value) ?? (typeof value.name === "string" ? null : "name must be a string.")),
  initiative: async () => {
    const { readInitiativeRecordBytes, initiativeRecordContents } = await import("./initiative.mjs");
    return { read: (relative, bytes) => readInitiativeRecordBytes(segments(relative)[1], bytes), write: initiativeRecordContents };
  },
  state: async () => {
    const { readCoordinationStateBytes, coordinationStateContents } = await import("./state.mjs");
    return { read: (_relative, bytes) => readCoordinationStateBytes(bytes), write: coordinationStateContents };
  },
  "work-item": async () => {
    const { parseShapingRecord, shapingRecordContents } = await import("./work-items.mjs");
    return { read: (relative, bytes) => parseShapingRecord(segments(relative)[1], bytes).record, write: shapingRecordContents };
  },
  claim: async () => {
    const { parseClaim, serializeClaim } = await import("./slice-claims.mjs");
    return {
      read: (relative, bytes) => {
        const parsed = parseClaim(withoutJson(segments(relative)[3]), bytes);
        if (!parsed.claim) throw new Error(parsed.problem);
        return parsed.claim;
      },
      write: serializeClaim
    };
  },
  asker,
  continuation,
  resolution,
  setting: async () => {
    const { readAutonomyBytes, autonomyContents } = await import("./setting-resolutions.mjs");
    return { read: (_relative, bytes) => readAutonomyBytes(bytes), write: autonomyContents };
  },
  review: async () => {
    const { readReviewBytes, reviewContents } = await import("../review/review-ledger.mjs");
    return { read: (_relative, bytes) => readReviewBytes(bytes), write: reviewContents };
  },
  "change-map": async () => jsonObject("change map"),
  "design-view": async () => jsonObject("design view", schemaVersion(1)),
  "frozen-tests": async () => jsonObject("frozen tests record", (value) => schemaVersion(1)(value) ?? (Array.isArray(value.tests) ? null : "tests must be an array.")),
  "test-command": async () => {
    const { readSliceTestCommandBytes, sliceContents } = await import("./test-commands.mjs");
    return { read: (_relative, bytes) => readSliceTestCommandBytes(bytes), write: sliceContents };
  },
  run: async () => jsonObject("run entry"),
  "approval-asker": asker,
  "approval-continuation": continuation,
  "approval-resolution": resolution,
  "test-commands": async () => {
    const { readComponentRecordBytes, recordContents } = await import("./test-commands.mjs");
    return { read: (relative, bytes) => { const names = segments(relative); return readComponentRecordBytes(`${names[1]}/${withoutJson(names[2])}`, bytes); }, write: recordContents };
  },
  computer: async () => {
    const { readComputerBytes, computerContents } = await import("./computers.mjs");
    return { read: (relative, bytes) => readComputerBytes(withoutJson(segments(relative)[1]), bytes), write: computerContents };
  },
  "format-migration": async () => jsonObject("format migration record"),
  "format-finding": async () => jsonObject("format finding"),
  migration: async () => jsonObject("migration record"),
  "artifact-migration": async () => jsonObject("artifact migration ledger"),
  artifact: async () => asBytes,
  "artifact-status": async () => {
    const { parseRecord, serializeRecord } = await import("./artifact-status.mjs");
    return {
      read: (relative, bytes) => {
        // A status record that does not parse reads as a new one, so the round trip names it unreadable rather than compare a new record with it.
        if (!isRecord(parseStoreJson(bytes))) throw new Error("The status record must be a JSON object.");
        const location = segments(relative).slice(1, -1).join("/");
        const artifact = locationArtifact(location);
        if (!artifact) throw new Error(`${location} is no artifact location.`);
        return parseRecord(artifact.kind, bytes);
      },
      write: serializeRecord
    };
  },
  "artifact-accepted": async () => asBytes,
  "artifact-comment": async () => {
    const { storedComment } = await import("./artifact-comments.mjs");
    return {
      read: (relative, bytes) => {
        const value = storedComment(path.posix.basename(relative), bytes, segments(relative).slice(1, -1).join("/"));
        if (!value) throw new Error("The comment file is not in the exact form that addComment writes.");
        return value;
      },
      write: line
    };
  },
  "artifact-note": async () => {
    const { storedChange } = await import("./artifact-notes.mjs");
    return {
      read: (relative, bytes) => {
        const value = storedChange(path.posix.basename(relative), bytes);
        if (!value) throw new Error("The note file is not in the exact form that Prism writes.");
        return value;
      },
      write: line
    };
  },
  "artifact-identity": async () => asText
});

/**
 * Read a record's bytes with its kind's own reader and write the value back with its kind's own writer, resolving to the written bytes.
 * Rejects with an Error that says why for a path of no record kind and for bytes that the kind's reader does not take.
 */
export async function roundTripRecord(relative: string, bytes: Buffer | Uint8Array | string): Promise<Buffer> {
  const kind = storeRecordKind(relative);
  if (kind === null) throw new Error(`${relative} is no path of a record kind.`);
  const codec = await CODECS[kind]();
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes as any);
  let value;
  try { value = codec.read(relative, input); }
  catch (error) { throw new Error(error instanceof Error ? error.message : String(error)); }
  const written = codec.write(value, relative);
  return Buffer.isBuffer(written) ? written : Buffer.from(written, "utf8");
}
