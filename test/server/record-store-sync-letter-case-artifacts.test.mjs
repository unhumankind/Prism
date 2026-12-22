import test from "node:test";
import { runCaseInsensitiveSuites } from "./fixtures/case-insensitive-suites.mjs";

// Artifact sync suites run again with letter case ignored on POSIX hosts; NTFS ignores letter case itself.
const NATIVE = process.platform === "win32" && "Windows file systems ignore letter case themselves, and the store sync suites run on them directly";
test("the artifact store sync suites pass on a file system that ignores letter case", { timeout: 900000, skip: NATIVE }, async (context) => {
  await runCaseInsensitiveSuites(context, [
    "artifact-sync-layout.test.mjs",
    "artifact-sync-line-endings.test.mjs",
    "artifact-sync-moves.test.mjs",
    "workspace-artifacts-sync.test.mjs"
  ]);
});
