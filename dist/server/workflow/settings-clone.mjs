// Generated from src/server/workflow/settings-clone.mts by scripts/native-build/compile.mjs.
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { emptyHooksFolder, gitMessage, IDENTITY_MISSING, validRefName } from "./settings-git.mjs";
import { CONFIG_FILES, plannedSave } from "./settings-writes.mjs";
const BRANCHES = "refs/heads/";
const MOVED_RETRIES = 2;
const MOVED = /fetch first|non-fast-forward|cannot lock ref|incorrect old value/;
const NEW_BRANCH_MAX = 99;
const revisionOf = (bytes) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const outcome = (name, kind, fields = {}) => ({ name, outcome: kind, commit: null, branch: null, link: null, reason: null, current: null, ...fields });
async function defaultTip(clone) {
  const head = await clone.git(["symbolic-ref", "--quiet", "HEAD"]);
  if (!head.ok || !head.text.startsWith(BRANCHES)) return null;
  const branch = head.text.slice(BRANCHES.length);
  if (!validRefName(branch)) return null;
  const tip = await clone.git(["rev-parse", "--verify", "--quiet", `${BRANCHES}${branch}^{commit}`]);
  return tip.ok && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(tip.text) ? { branch, tip: tip.text } : null;
}
async function configurationAt(clone, commit) {
  const listed = await clone.git(["ls-tree", "-z", commit, "--", ".prism", ...Object.values(CONFIG_FILES)]);
  if (!listed.ok) throw new Error(gitMessage(listed.stderr) || "Git could not read the configuration from Prism's clone.");
  const entries = new Map(listed.stdout.toString("utf8").split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("	");
    const [mode, type, object] = line.slice(0, tab).split(" ");
    return [line.slice(tab + 1), { mode, type, object }];
  }));
  const folder = entries.get(".prism");
  let unsafe = Boolean(folder && folder.type !== "tree");
  const read = async (file) => {
    const entry = entries.get(file);
    if (!entry) return null;
    if (entry.type !== "blob" || entry.mode !== "100644" && entry.mode !== "100755") {
      unsafe = true;
      return null;
    }
    const shown = await clone.git(["cat-file", "blob", entry.object], { connects: true });
    if (!shown.ok) throw new Error(gitMessage(shown.stderr) || `Git could not read ${file} from Prism's clone.`);
    return shown.stdout;
  };
  const yaml = await read(CONFIG_FILES.yaml);
  const markdown = await read(CONFIG_FILES.markdown);
  const bytes = yaml ?? markdown;
  const modes = Object.fromEntries(Object.values(CONFIG_FILES).flatMap((file) => entries.has(file) ? [[file, entries.get(file).mode]] : []));
  return { yaml, markdown, revision: bytes ? revisionOf(bytes) : "none", unsafe, modes };
}
function pullRequestLink(stderr) {
  for (const line of stderr.split(/\r?\n/)) {
    if (!/^remote:/.test(line)) continue;
    const found = /https?:\/\/[^\s'"<>]+/i.exec(line)?.[0];
    if (!found) continue;
    try {
      const url = new URL(found);
      url.username = "";
      url.password = "";
      return url.toString();
    } catch {
    }
  }
  return null;
}
const pushReason = (pushed) => gitMessage([pushed.stderr, ...pushed.stdout.toString("utf8").split("\n").filter((line) => line.startsWith("!"))].filter(Boolean).join("\n"));
async function saveRepositorySettings({ clone, change, address, record, current, writeStore, directory }) {
  const hooks = ["-c", `core.hooksPath=${await emptyHooksFolder(directory)}`, "-c", "core.fsmonitor=false"];
  for (let attempt = 0; ; attempt += 1) {
    const fetched = await clone.fetch();
    if (!fetched.ok) return outcome(change.name, "push_failed", { reason: gitMessage(fetched.reason ?? "Prism could not fetch its clone of the repository.") });
    const tried = await clone.exclusive(() => attemptSave({ clone, change, address, record, hooks, writeStore }));
    if (tried.kind === "config_changed") return outcome(change.name, "config_changed", { current: await current() });
    if (tried.kind === "moved" && attempt < MOVED_RETRIES) continue;
    if (tried.kind === "moved") return outcome(change.name, "push_refused", { reason: tried.reason, branch: tried.branch });
    if (tried.kind === "done") await clone.fetch();
    return tried.result;
  }
}
async function attemptSave({ clone, change, address, record, hooks, writeStore }) {
  const failed = (reason) => ({ kind: "ended", result: outcome(change.name, "push_failed", { reason: gitMessage(reason) }) });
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
  if (!planned) return { kind: "ended", result: outcome(change.name, "saved", { commit: tip.tip }) };
  const parent = await mkdtemp(path.join(os.tmpdir(), "prism-settings-"));
  const worktree = path.join(parent, "worktree");
  let added = false;
  try {
    const add = await clone.git([...hooks, "worktree", "add", "--quiet", "--detach", "--no-checkout", "--", worktree, tip.tip]);
    if (!add.ok) return failed(add.stderr || "Git could not add a worktree of Prism's clone.");
    added = true;
    const read = await clone.git([...hooks, "read-tree", tip.tip], { cwd: worktree });
    if (!read.ok) return failed(read.stderr || "Git could not read the default branch's tree.");
    for (const file of planned.files) {
      if (!Object.values(CONFIG_FILES).includes(file.path)) return failed(`Prism writes only its configuration files, not ${file.path}.`);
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
    if (planned.store.length) {
      try {
        await writeStore(planned.store);
      } catch (error) {
        return failed(`Prism pushed nothing, because the store did not take the project-wide values that the conversion moves out of .prism/workflow.md: ${error?.message ?? error}`);
      }
    }
    for (const branch of branches) {
      const absent = change.push === "new-branch" ? [`--force-with-lease=${BRANCHES}${branch}:`] : [];
      const pushed = await clone.git([...hooks, "push", "--porcelain", "--no-verify", "--no-signed", "--no-follow-tags", "--recurse-submodules=no", ...absent, "--", "origin", `${commit}:${BRANCHES}${branch}`], { connects: true });
      if (pushed.ok) {
        const result = change.push === "new-branch" ? outcome(change.name, "pushed_branch", { commit, branch, link: pullRequestLink(pushed.stderr) }) : outcome(change.name, "saved", { commit });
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
export {
  configurationAt,
  defaultTip,
  saveRepositorySettings
};
