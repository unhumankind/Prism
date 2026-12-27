// Generated from src/server/workflow/store-writers.mts by scripts/native-build/compile.mjs.
import { createHash } from "node:crypto";
import { readStoreFormat } from "./store-format.mjs";
const WRITERS_SCAN_MAX = 1e4;
const FIELD = "";
const FORMAT = ["%H", "%ct", "%an", "%ae", "%s", "%(trailers:key=Prism-Writes,valueonly,separator=%x2c)"].join("%x1f");
async function revisionOf(base, runGit, name) {
  const found = await runGit(base, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
  return found.ok && found.text ? found.text : null;
}
async function listStoreWriters(base) {
  const { runGit, runGitLines } = await import("./record-store-sync.mjs");
  const { storeFormat } = await readStoreFormat(base);
  const tips = [await revisionOf(base, runGit, "HEAD"), await revisionOf(base, runGit, "@{upstream}")].filter((tip, at, all) => tip !== null && all.indexOf(tip) === at);
  const groups = /* @__PURE__ */ new Map();
  let scanned = 0;
  let complete = true;
  if (tips.length) {
    const listed = await runGitLines(base, ["log", "--no-color", "--date-order", `--max-count=${WRITERS_SCAN_MAX + 1}`, `--format=${FORMAT}`, ...tips, "--"], {
      take: (line) => {
        if (!line) return true;
        if (scanned >= WRITERS_SCAN_MAX) {
          complete = false;
          return false;
        }
        scanned += 1;
        const [commit, time, name = "", email = "", subject = "", trailers = ""] = line.split(FIELD);
        if (!subject.startsWith("prism: ")) return true;
        if (trailers.split(",").some((value) => value.trim() === "own")) return true;
        const at = Number(time) * 1e3;
        const key = JSON.stringify([name, email]);
        const known = groups.get(key);
        if (!known) groups.set(key, { author: { name, email }, lastWrote: new Date(at).toISOString(), commit, commits: 1, at });
        else {
          known.commits += 1;
          if (at > known.at) Object.assign(known, { lastWrote: new Date(at).toISOString(), commit, at });
        }
        return true;
      }
    });
    if (!listed.ok) throw Object.assign(new Error(`Git could not list the store's history: ${listed.stderr || "it failed"}.`), { code: "git_failed" });
  }
  const writers = [...groups.values()].sort((left, right) => right.at - left.at || (left.author.name < right.author.name ? -1 : left.author.name > right.author.name ? 1 : 0)).map(({ author, lastWrote, commit, commits }) => ({ author, lastWrote, commit, commits }));
  const revision = createHash("sha256").update(JSON.stringify({ storeFormat, writers })).digest("hex");
  return { storeFormat, raised: typeof storeFormat === "number" && storeFormat >= 2, writers, scanned, complete, revision };
}
export {
  WRITERS_SCAN_MAX,
  listStoreWriters
};
