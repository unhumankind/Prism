import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProjectRecord, StoredValue } from "./project-settings-store.mjs";
import { emptyHooksFolder, gitMessage, IDENTITY_MISSING, validRefName } from "./settings-git.mjs";
import { CONFIG_FILES, plannedSave } from "./settings-writes.mjs";

// A save of one repository's code-bound settings through the clone that Prism keeps of it, never through a checkout of the person's:
// fetch the clone, check that the configuration at the default branch tip is still the one the window read, build the commit in the index of a temporary worktree
// detached at that tip without checking out a file, storing each configuration file's bytes as they are with no attribute, filter, or line-ending conversion,
// commit only the configuration with Git's own identity and every hook off, give the store the project-wide values that a conversion moves out of the file,
// push the commit to the default branch, or to a new branch when the person asks, and remove the worktree whatever happened.
// Git runs only through the clone's own runner, with arguments built here and every path after "--", and every reason Git gives loses its credentials.

/** The clone of one repository as code-clones' settingsClone gives it. */
export interface SettingsClone {
  folder: string;
  fetch(): Promise<{ ok: boolean; reason: string | null }>;
  exclusive<T>(action: () => Promise<T>): Promise<T>;
  git(args: string[], options?: { cwd?: string | null; connects?: boolean; input?: string }): Promise<{ ok: boolean; code: number; stdout: Buffer; text: string; stderr: string }>;
}

/** One repository's outcome, with the fields that its outcome does not set null. */
export interface RepositoryOutcome {
  name: string;
  outcome: "saved" | "pushed_branch" | "config_changed" | "push_refused" | "push_failed" | "git_identity_missing";
  commit: string | null;
  branch: string | null;
  link: string | null;
  reason: string | null;
  current: unknown;
}

const BRANCHES = "refs/heads/";
// A push the remote refused because the default branch moved while it ran is tried again from the fetch at most this many more times.
const MOVED_RETRIES = 2;
const MOVED = /fetch first|non-fast-forward|cannot lock ref|incorrect old value/;
const NEW_BRANCH_MAX = 99;
const revisionOf = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const outcome = (name: string, kind: RepositoryOutcome["outcome"], fields: Partial<RepositoryOutcome> = {}): RepositoryOutcome => ({ name, outcome: kind, commit: null, branch: null, link: null, reason: null, current: null, ...fields });

/** The default branch of a clone, the branch its HEAD names after the latest fetch, and that branch's tip: { branch, tip }, or null when Git names none. */
export async function defaultTip(clone: Pick<SettingsClone, "git">) {
  const head = await clone.git(["symbolic-ref", "--quiet", "HEAD"]);
  if (!head.ok || !head.text.startsWith(BRANCHES)) return null;
  const branch = head.text.slice(BRANCHES.length);
  if (!validRefName(branch)) return null;
  const tip = await clone.git(["rev-parse", "--verify", "--quiet", `${BRANCHES}${branch}^{commit}`]);
  return tip.ok && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(tip.text) ? { branch, tip: tip.text } : null;
}

/**
 * The configuration files at a commit of the clone, read from its trees and fetching only those files' contents: { yaml, markdown, revision, unsafe },
 * each file's bytes or null, the revision of .prism/workflow.yaml, else of .prism/workflow.md, else none, and unsafe when .prism or either file is a link or no regular file there.
 */
export async function configurationAt(clone: Pick<SettingsClone, "git">, commit: string) {
  const listed = await clone.git(["ls-tree", "-z", commit, "--", ".prism", ...Object.values(CONFIG_FILES)]);
  if (!listed.ok) throw new Error(gitMessage(listed.stderr) || "Git could not read the configuration from Prism's clone.");
  const entries: Map<string, { mode: string; type: string; object: string }> = new Map(listed.stdout.toString("utf8").split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("\t");
    const [mode, type, object] = line.slice(0, tab).split(" ");
    return [line.slice(tab + 1), { mode, type, object }];
  }));
  const folder = entries.get(".prism");
  let unsafe = Boolean(folder && folder.type !== "tree");
  const read = async (file: string) => {
    const entry = entries.get(file);
    if (!entry) return null;
    if (entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) { unsafe = true; return null; }
    const shown = await clone.git(["cat-file", "blob", entry.object], { connects: true });
    if (!shown.ok) throw new Error(gitMessage(shown.stderr) || `Git could not read ${file} from Prism's clone.`);
    return shown.stdout;
  };
  const yaml = await read(CONFIG_FILES.yaml);
  const markdown = await read(CONFIG_FILES.markdown);
  const bytes = yaml ?? markdown;
  const modes = Object.fromEntries(Object.values(CONFIG_FILES).flatMap((file) => (entries.has(file) ? [[file, entries.get(file)!.mode]] : [])));
  return { yaml, markdown, revision: bytes ? revisionOf(bytes) : "none", unsafe, modes };
}

// The first http or https URL in a remote: line of a push's answer, with its user name and password removed, or null when the answer gives none.
function pullRequestLink(stderr: string) {
  for (const line of stderr.split(/\r?\n/)) {
    if (!/^remote:/.test(line)) continue;
    const found = /https?:\/\/[^\s'"<>]+/i.exec(line)?.[0];
    if (!found) continue;
    try {
      const url = new URL(found);
      url.username = "";
      url.password = "";
      return url.toString();
    } catch { /* Not a URL that a browser opens; the next line may hold one. */ }
  }
  return null;
}

// Git's whole answer to a push, its error output and the porcelain lines of each refused ref, without credentials.
const pushReason = (pushed: { stdout: Buffer; stderr: string }) => gitMessage([pushed.stderr, ...pushed.stdout.toString("utf8").split("\n").filter((line) => line.startsWith("!"))].filter(Boolean).join("\n"));

/**
 * Save one repository's code-bound settings through its clone and answer its outcome:
 * change is { name, revision, settings, convert, push }; address the workspace store's address, which a new configuration names; record the store's project-wide record;
 * current reads the repository's settings entry after a fetch, for config_changed; writeStore gives the store the project-wide values that a conversion moves out of the file,
 * before the converted file is pushed, so that a store that refuses them leaves the file and its values where they were; and directory is the application folder, which holds the empty hooks folder every command runs with.
 */
export async function saveRepositorySettings({ clone, change, address, record, current, writeStore, directory }: {
  clone: SettingsClone; change: { name: string; revision: string; settings: Record<string, unknown>; convert: boolean; push: "default" | "new-branch" };
  address: string | null; record: ProjectRecord | null; current: () => Promise<unknown>; writeStore: (changes: { key: string; value: StoredValue }[]) => Promise<void>; directory: string;
}): Promise<RepositoryOutcome> {
  const hooks = ["-c", `core.hooksPath=${await emptyHooksFolder(directory)}`, "-c", "core.fsmonitor=false"];
  for (let attempt = 0; ; attempt += 1) {
    const fetched = await clone.fetch();
    if (!fetched.ok) return outcome(change.name, "push_failed", { reason: gitMessage(fetched.reason ?? "Prism could not fetch its clone of the repository.") });
    const tried = await clone.exclusive(() => attemptSave({ clone, change, address, record, hooks, writeStore }));
    if (tried.kind === "config_changed") return outcome(change.name, "config_changed", { current: await current() });
    if (tried.kind === "moved" && attempt < MOVED_RETRIES) continue;
    if (tried.kind === "moved") return outcome(change.name, "push_refused", { reason: tried.reason, branch: tried.branch });
    // The clone follows the push, so the next read answers the configuration the default branch now holds.
    if (tried.kind === "done") await clone.fetch();
    return tried.result;
  }
}

type Attempt =
  | { kind: "config_changed" }
  | { kind: "moved"; reason: string; branch: string }
  | { kind: "done"; result: RepositoryOutcome }
  | { kind: "ended"; result: RepositoryOutcome };

// One attempt from the default branch tip that the latest fetch gave, while no fetch of the clone runs.
async function attemptSave({ clone, change, address, record, hooks, writeStore }: { clone: SettingsClone; change: any; address: string | null; record: ProjectRecord | null; hooks: string[]; writeStore: (changes: { key: string; value: StoredValue }[]) => Promise<void> }): Promise<Attempt> {
  const failed = (reason: string): Attempt => ({ kind: "ended", result: outcome(change.name, "push_failed", { reason: gitMessage(reason) }) });
  const tip = await defaultTip(clone);
  if (!tip) return failed("Prism's clone of the repository names no default branch, so Prism has no branch to commit the settings on.");
  const files = await configurationAt(clone, tip.tip);
  if (files.revision !== change.revision) return { kind: "config_changed" };
  if (files.unsafe) return failed("The repository's .prism or its configuration file is a symbolic link or not a regular folder or file, so Prism writes no settings there; change them by hand.");
  let planned;
  try {
    planned = await plannedSave({ name: change.name, address, yaml: files.yaml, markdown: files.markdown, record, settings: change.settings, convert: change.convert });
  } catch (error) {
    if (typeof error?.code !== "string") throw error;
    return failed(error.message);
  }
  // A change that leaves the configuration as it is commits nothing, and the default branch already holds it.
  if (!planned) return { kind: "ended", result: outcome(change.name, "saved", { commit: tip.tip }) };
  const parent = await mkdtemp(path.join(os.tmpdir(), "prism-settings-"));
  const worktree = path.join(parent, "worktree");
  let added = false;
  try {
    const add = await clone.git([...hooks, "worktree", "add", "--quiet", "--detach", "--no-checkout", "--", worktree, tip.tip]);
    if (!add.ok) return failed(add.stderr || "Git could not add a worktree of Prism's clone.");
    added = true;
    // The index takes the tip's tree without checking out a file, so no file's contents are fetched and no attribute of the repository or the person selects a filter, a line-ending conversion, or an encoding.
    const read = await clone.git([...hooks, "read-tree", tip.tip], { cwd: worktree });
    if (!read.ok) return failed(read.stderr || "Git could not read the default branch's tree.");
    // Each file's bytes become a blob as they are, without filters, and take the file's place in the index with its mode, or leave it for a file the save removes.
    for (const file of planned.files) {
      if (!(Object.values(CONFIG_FILES) as string[]).includes(file.path)) return failed(`Prism writes only its configuration files, not ${file.path}.`);
      if (file.content === null) {
        const removed = await clone.git([...hooks, "update-index", "--force-remove", "--", file.path], { cwd: worktree });
        if (!removed.ok) return failed(removed.stderr || `Git could not remove ${file.path}.`);
        continue;
      }
      const blob = await clone.git([...hooks, "hash-object", "-w", "--no-filters", "--stdin"], { cwd: worktree, input: file.content });
      if (!blob.ok || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(blob.text)) return failed(blob.stderr || `Git could not store ${file.path}.`);
      const mode = files.modes[file.path] === "100755" ? "100755" : "100644";
      const staged = await clone.git([...hooks, "update-index", "--add", "--cacheinfo", `${mode},${blob.text},${file.path}`], { cwd: worktree });
      if (!staged.ok) return failed(staged.stderr || `Git could not stage ${file.path}.`);
    }
    for (const variable of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
      if (!(await clone.git(["var", variable], { cwd: worktree })).ok) return { kind: "ended", result: outcome(change.name, "git_identity_missing", { reason: IDENTITY_MISSING }) };
    }
    // The tree's other files are blobs that Prism's clone has not fetched, and --missing-ok writes the tree without fetching them.
    const tree = await clone.git([...hooks, "write-tree", "--missing-ok"], { cwd: worktree });
    if (!tree.ok) return failed(tree.stderr || "Git could not write the settings' tree.");
    const committed = await clone.git([...hooks, "commit-tree", tree.text, "-p", tip.tip, "-F", "-"], { cwd: worktree, input: planned.message });
    if (!committed.ok || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(committed.text)) return failed(committed.stderr || "Git did not commit the settings.");
    const commit = committed.text;
    let branches = [tip.branch];
    const taken = `The remote already holds every branch from prism/settings-${change.name} to prism/settings-${change.name}-${NEW_BRANCH_MAX}, so Prism has no new branch to push to.`;
    if (change.push === "new-branch") {
      const base = `prism/settings-${change.name}`;
      const held = await clone.git(["for-each-ref", "--format=%(refname)", `${BRANCHES}${base}`, `${BRANCHES}${base}-*`]);
      const names = new Set(held.ok ? held.text.split("\n").filter(Boolean).map((ref) => ref.slice(BRANCHES.length)) : []);
      branches = [base, ...Array.from({ length: NEW_BRANCH_MAX - 1 }, (_, index) => `${base}-${index + 2}`)].filter((name) => !names.has(name) && validRefName(name));
      if (!branches.length) return failed(taken);
    }
    // The store takes the values that a conversion moves out of the file before the file leaves, so a store that refuses them leaves both where they were.
    if (planned.store.length) {
      try {
        await writeStore(planned.store);
      } catch (error) {
        return failed(`Prism pushed nothing, because the store did not take the project-wide values that the conversion moves out of .prism/workflow.md: ${error?.message ?? error}`);
      }
    }
    // The push sends this one commit to one branch and nothing else, unsigned, whatever the person's configuration says.
    for (const branch of branches) {
      // The fetch cannot show a branch made after it, so a push to a new branch also requires the remote to hold none of that name, and else takes the next name.
      const absent = change.push === "new-branch" ? [`--force-with-lease=${BRANCHES}${branch}:`] : [];
      const pushed = await clone.git([...hooks, "push", "--porcelain", "--no-verify", "--no-signed", "--no-follow-tags", "--recurse-submodules=no", ...absent, "--", "origin", `${commit}:${BRANCHES}${branch}`], { connects: true });
      if (pushed.ok) {
        const result = change.push === "new-branch"
          ? outcome(change.name, "pushed_branch", { commit, branch, link: pullRequestLink(pushed.stderr) })
          : outcome(change.name, "saved", { commit });
        return { kind: "done", result };
      }
      const reason = pushReason(pushed) || "Git did not push the settings.";
      const refusals = pushed.stdout.toString("utf8").split("\n").filter((line) => line.startsWith("!"));
      if (change.push === "new-branch" && refusals.some((line) => line.includes("[rejected] (stale info)"))) continue;
      const refused = refusals.some((line) => /\[(remote )?rejected\]/.test(line));
      if (refused && MOVED.test(reason)) return { kind: "moved", reason, branch };
      if (refused) return { kind: "ended", result: outcome(change.name, "push_refused", { reason, branch }) };
      return failed(reason);
    }
    return failed(taken);
  } finally {
    if (added) await clone.git([...hooks, "worktree", "remove", "--force", "--", worktree]);
    await rm(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    await clone.git(["worktree", "prune"]);
  }
}
