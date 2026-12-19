// Generated from src/server/workflow/record-kinds.mts by scripts/native-build/compile.mjs.
import path from "node:path";
import { locationArtifact } from "./artifact-paths.mjs";
import { storeFileKind } from "./record-store.mjs";
import { parseStoreJson } from "./store-json.mjs";
const STORE_RECORD_KINDS = Object.freeze([
  "store-format",
  "housekeeping",
  "roadmap",
  "project-settings",
  "repository",
  "initiative",
  "state",
  "work-item",
  "claim",
  "asker",
  "continuation",
  "resolution",
  "setting",
  "review",
  "change-map",
  "design-view",
  "frozen-tests",
  "test-command",
  "run",
  "approval-asker",
  "approval-continuation",
  "approval-resolution",
  "test-commands",
  "computer",
  "format-migration",
  "format-finding",
  "migration",
  "artifact-migration",
  "artifact",
  "artifact-status",
  "artifact-accepted",
  "artifact-comment",
  "artifact-note",
  "artifact-identity"
]);
function storeRecordKind(relative) {
  return storeFileKind(relative);
}
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const pretty = (value) => `${JSON.stringify(value, null, 2)}
`;
const line = (value) => `${JSON.stringify(value)}
`;
const text = (bytes) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
function jsonObject(label, check = () => null) {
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
const schemaVersion = (expected) => (value) => value.schemaVersion === expected ? null : `schemaVersion must be ${expected}.`;
const asBytes = { read: (_relative, bytes) => Buffer.from(bytes), write: (value) => value };
const asText = { read: (_relative, bytes) => text(bytes), write: (value) => value };
const segments = (relative) => relative.split("/");
const withoutJson = (name) => name.slice(0, -".json".length);
const continuationTarget = (relative) => {
  const names = segments(relative);
  return names[0] === "initiatives" ? `gate:${names[1]}/${withoutJson(names[3])}` : `approval:${withoutJson(names[1])}`;
};
const asker = async () => {
  const { readAskerBytes, askerContents } = await import("./gate-askers.mjs");
  return { read: (_relative, bytes) => readAskerBytes(bytes), write: askerContents };
};
const continuation = async () => {
  const { readContinuationBytes, continuationContents } = await import("./gate-continuations.mjs");
  return { read: (relative, bytes) => readContinuationBytes(continuationTarget(relative), bytes), write: continuationContents };
};
const resolution = async () => {
  const { readResolutionBytes, resolutionContents } = await import("./gate-resolutions.mjs");
  return { read: (_relative, bytes) => readResolutionBytes(bytes), write: resolutionContents };
};
const CODECS = Object.freeze({
  "store-format": async () => {
    const { parseStoreFormat, storeFormatText } = await import("./store-format.mjs");
    return {
      read: (_relative, bytes) => {
        const found = parseStoreFormat(bytes);
        if (found.format === null) throw new Error("The store format record must be { schemaVersion: 1, format } with a whole format of at least 1.");
        return found;
      },
      write: (found) => storeFormatText(found.format, found.release)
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
    return { read: (relative, bytes) => {
      const names = segments(relative);
      return readComponentRecordBytes(`${names[1]}/${withoutJson(names[2])}`, bytes);
    }, write: recordContents };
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
async function roundTripRecord(relative, bytes) {
  const kind = storeRecordKind(relative);
  if (kind === null) throw new Error(`${relative} is no path of a record kind.`);
  const codec = await CODECS[kind]();
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  let value;
  try {
    value = codec.read(relative, input);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
  const written = codec.write(value, relative);
  return Buffer.isBuffer(written) ? written : Buffer.from(written, "utf8");
}
export {
  STORE_RECORD_KINDS,
  roundTripRecord,
  storeRecordKind
};
