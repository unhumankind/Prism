import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { setupSyncPaths } from "./fixtures/sync-paths.mjs";

const { exists, git, isAncestor, pushCrafted, stores, syncRecordStore, takeHandChanges, writtenThrough } = await setupSyncPaths();

// Paths a crafted tree can hold, and where a sync that followed each would have written.
const CRAFTED = [
  { label: "a .. part under artifacts/", names: ["artifacts", "..", "..", "escape.txt"], target: (store) => path.join(path.dirname(store), "escape.txt") },
  { label: "a .. part under initiatives/", names: ["initiatives", "..", "..", "escape.json"], target: (store) => path.join(path.dirname(store), "escape.json") },
  { label: "the store's own Git folder", names: [".git", "hooks", "post-commit"], target: (store) => path.join(store, ".git", "hooks", "post-commit") },
  { label: "Git's folder in another letter case with a trailing dot", names: [".GIT.", "hooks", "post-commit"], target: (store) => path.join(store, ".GIT.", "hooks", "post-commit") },
  { label: "a . part", names: ["artifacts", ".", "plans", "dot.md"], target: (store) => path.join(store, "artifacts", "plans", "dot.md") },
  { label: "a backslash", names: ["artifacts", "plans\\..\\..\\..\\escape.md"], target: (store) => path.join(store, "artifacts", "plans\\..\\..\\..\\escape.md") },
  { label: "a drive form", names: ["artifacts", "C:escape.md"], target: (store) => path.join(store, "artifacts", "C:escape.md") },
  { label: "the sync folder", names: [".prism-sync", "planted"], target: (store) => path.join(store, ".prism-sync", "planted") },
  { label: "the sync folder in another letter case", names: [".Prism-Sync", "conflicts", "planted.md"], target: (store) => path.join(store, ".Prism-Sync", "conflicts", "planted.md") },
  { label: "the sync folder with a trailing dot", names: [".prism-sync.", "status.json"], target: (store) => path.join(store, ".prism-sync.", "status.json") },
  { label: "the sync folder with a trailing space", names: [".PRISM-SYNC ", "planted"], target: (store) => path.join(store, ".PRISM-SYNC ", "planted") },
  // HFS+ ignores a zero-width non-joiner in a name, and Windows gives a long name a short 8.3 one, so each of these is the sync folder on some machine.
  { label: "the sync folder with an invisible character that HFS+ ignores", names: [".prism\u200c-sync", "conflicts", "planted.md"], target: (store) => path.join(store, ".prism\u200c-sync", "conflicts", "planted.md") },
  { label: "the sync folder's 8.3 short name", names: ["PRISM-~1", "status.json"], target: (store) => path.join(store, "PRISM-~1", "status.json") },
  { label: "a symbolic link", names: ["artifacts", "plans", "link.md"], contents: "../../../escape.md", mode: "120000", target: (store) => path.join(store, "artifacts", "plans", "link.md") },
  { label: "a submodule link", names: ["artifacts", "plans", "sub"], mode: "160000", target: (store) => path.join(store, "artifacts", "plans", "sub") },
  // An entry where Prism keeps a folder, or below a file it keeps, would clash with Prism's own files on every machine.
  { label: "a file where Prism keeps a slice's folders", names: ["initiatives", "reports", "slices"], target: (store) => path.join(store, "initiatives", "reports", "slices") },
  { label: "a file below the roadmap record's path", names: ["roadmap.json", "x"], target: (store) => path.join(store, "roadmap.json", "x") },
  // Git for Windows refuses each of these in its index, even for an entry no sync writes to disk, so a Windows machine could never take or build a tree that holds one.
  { label: "a Windows device name", names: ["notes", "aux.md"], target: (store) => path.join(store, "notes", "aux.md") },
  { label: "a Windows device name with spaces before its extension", names: ["repositories", "con .json"], target: (store) => path.join(store, "repositories", "con .json") },
  { label: "a Windows device name as a folder", names: ["notes", "LPT1", "x.md"], target: (store) => path.join(store, "notes", "LPT1", "x.md") },
  { label: "a name ending in a dot", names: ["artifacts", "plans", "end."], target: (store) => path.join(store, "artifacts", "plans", "end.") },
  { label: "a name ending in a space", names: ["notes", "trailing "], target: (store) => path.join(store, "notes", "trailing ") },
  { label: "a character Windows refuses", names: ["notes", "what?.md"], target: (store) => path.join(store, "notes", "what?.md") },
  { label: "a control character", names: ["notes", "bell\u0007.md"], target: (store) => path.join(store, "notes", "bell\u0007.md") },
  // A name of a file Prism shares is written through a temporary file about 30 bytes longer, so one over 200 bytes is too long for some machine to write.
  { label: "an artifact name too long for some machine to write", names: ["artifacts", "plans", `${"n".repeat(230)}.md`], target: (store) => path.join(store, "artifacts", "plans", `${"n".repeat(230)}.md`) }
];

for (const { label, names, target, contents, mode } of CRAFTED) {
  for (const diverged of [false, true]) {
    test(`a sync refuses an upstream path with ${label}${diverged ? " after a local change" : ""}, and writes and removes nothing`, async (context) => {
      const { storeA, storeB } = await stores(context);
      if (diverged) { await writeFile(path.join(storeB, "artifacts", "plans", "local.md"), "# Local\n"); await takeHandChanges(storeB, ["artifacts/plans/local.md"]); }
      const crafted = pushCrafted(storeA, names, contents, mode);
      // Store b already holds the crafted objects, as after any fetch without checks, so the sync's own path check is what refuses them.
      git(storeB, ["fetch", "-q", "origin"]);
      const status = await syncRecordStore(storeB);
      assert.equal(status.state, "merge_failed", JSON.stringify(status));
      assert.match(status.message, /which no store may hold/);
      assert.ok(status.message.includes(JSON.stringify(names.join("/"))), "the refusal names the path");
      assert.equal(await writtenThrough(target(storeB), contents), false, "nothing is written through the crafted path");
      assert.equal(isAncestor(storeB, crafted), false, "the branch stays where it was");
      assert.equal(git(storeB, ["status", "--porcelain", "--", ".", ":(exclude).prism-sync"]), "", "the store's files match its branch");
      assert.equal(await exists(path.join(storeB, "artifacts", "plans", "slice.md")), true);
      if (diverged) assert.equal(await exists(path.join(storeB, "artifacts", "plans", "local.md")), true, "the local change stays");
    });
  }
}
