import { createHash } from "node:crypto";
import { readStoreFormat } from "./store-format.mjs";

/*
 * The older Prism writers of a record store: the authors of the store's commits that a sync of a release before own-write records made.
 * Such a release starts every store commit's message with "prism: " and adds no trailer, while every commit of a sync of this release carries Prism-Writes: own,
 * so a commit that starts so and carries no such trailer is an older release's; a commit made by hand starts otherwise and is nobody's here.
 */

/** The most commits a listing examines, the newest by committer time. */
export const WRITERS_SCAN_MAX = 10000;

const FIELD = "\x1f";
const FORMAT = ["%H", "%ct", "%an", "%ae", "%s", "%(trailers:key=Prism-Writes,valueonly,separator=%x2c)"].join("%x1f");

type Writer = { author: { name: string; email: string }; lastWrote: string; commit: string; commits: number };

async function revisionOf(base: string, runGit: any, name: string) {
  const found = await runGit(base, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
  return found.ok && found.text ? found.text : null;
}

/**
 * The older writers of the store at base: { storeFormat, raised, writers, scanned, complete, revision }, as GET ./api/store/writers answers.
 * writers are grouped by author name and email from the commits reachable from the branch's tip and the fetched upstream's tip, newest last write first;
 * revision is a digest of storeFormat and writers, so a confirmation of the raise names the very list the person saw.
 */
export async function listStoreWriters(base: string) {
  const { runGit, runGitLines } = await import("./record-store-sync.mjs");
  const { storeFormat } = await readStoreFormat(base);
  const tips = [await revisionOf(base, runGit, "HEAD"), await revisionOf(base, runGit, "@{upstream}")].filter((tip, at, all): tip is string => tip !== null && all.indexOf(tip) === at);
  const groups = new Map<string, Writer & { at: number }>();
  let scanned = 0;
  let complete = true;
  if (tips.length) {
    const listed = await runGitLines(base, ["log", "--no-color", "--date-order", `--max-count=${WRITERS_SCAN_MAX + 1}`, `--format=${FORMAT}`, ...tips, "--"], {
      take: (line: string) => {
        if (!line) return true;
        if (scanned >= WRITERS_SCAN_MAX) { complete = false; return false; }
        scanned += 1;
        const [commit, time, name = "", email = "", subject = "", trailers = ""] = line.split(FIELD);
        if (!subject.startsWith("prism: ")) return true;
        if (trailers.split(",").some((value) => value.trim() === "own")) return true;
        const at = Number(time) * 1000;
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
  const writers = [...groups.values()]
    .sort((left, right) => right.at - left.at || (left.author.name < right.author.name ? -1 : left.author.name > right.author.name ? 1 : 0))
    .map(({ author, lastWrote, commit, commits }) => ({ author, lastWrote, commit, commits }));
  const revision = createHash("sha256").update(JSON.stringify({ storeFormat, writers })).digest("hex");
  return { storeFormat, raised: typeof storeFormat === "number" && storeFormat >= 2, writers, scanned, complete, revision };
}
