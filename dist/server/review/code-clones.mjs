// Generated from src/server/review/code-clones.mts by scripts/native-build/compile.mjs.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ComponentError, readComponents } from "../workflow/components.mjs";
import { ReadFailed, byteCache } from "./byte-cache.mjs";
import { byCodePoint, createBranchReader, tipsKeyOf } from "./code-branches.mjs";
import { runGit, runGitLines } from "../workflow/record-store-sync.mjs";
import { remoteLabel, storeIdentity, withoutCredentials } from "../workflow/remote-url.mjs";
import { portableRepositoryName } from "../workflow/repository-names.mjs";
import { ConfigError, parseConfigFile, YAML_CONFIG_FILE } from "../workflow/workflow-config.mjs";
import { binaryPath, secretPath, SOURCE_SIZE_LIMIT } from "./review-server.mjs";
import { readRegistrations as readStoreRegistrations } from "./workspaces.mjs";
import { gitReason } from "./workspace-sync.mjs";
import { closeGitReaders } from "../git.mjs";
import { log } from "../log.mjs";
const CODE = "code";
const LIST = "\0list";
const BRANCHES = "refs/heads/";
const FETCH_WAIT_MS = 3e3;
const BRANCHES_SHOWN = 5;
const CLONE_SLOTS = 4;
const CLONE_RETRY_MS = 60 * 1e3;
const CLONE_RETRY_MAX_MS = 60 * 60 * 1e3;
const CLONE_NAME = /^[0-9a-f]{16}\.git$/;
const sha16 = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);
const DEFAULT_PORTS = { "http:": "80", "https:": "443", "ssh:": "22", "git:": "9418" };
const SHARED_SSH_USER = "git";
function sshUser(remote) {
  if (/^ssh:\/\//i.test(remote)) {
    try {
      const { username } = new URL(remote);
      try {
        return decodeURIComponent(username);
      } catch {
        return username;
      }
    } catch {
      return "";
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote)) return "";
  return /^([^@/\\\s]+)@/.exec(remote)?.[1] ?? "";
}
function withSharedUser(remote) {
  if (/^ssh:\/\//i.test(remote)) return sshUser(remote) ? null : remote.replace(/^ssh:\/\//i, (scheme) => `${scheme}${SHARED_SSH_USER}@`);
  return remote.includes("://") || sshUser(remote) ? null : `${SHARED_SSH_USER}@${remote}`;
}
async function cloneKey(remote) {
  const identity = await storeIdentity(remote);
  if (!identity || identity.startsWith("file:")) return null;
  let port = "";
  if (/^(?:https?|ssh|git):\/\//i.test(remote)) {
    try {
      const parsed = new URL(remote);
      port = parsed.port === DEFAULT_PORTS[parsed.protocol] ? "" : parsed.port;
    } catch {
    }
  }
  const user = sshUser(remote);
  return `${identity}${port ? `\0port ${port}` : ""}${user && user !== SHARED_SSH_USER ? `\0user ${user}` : ""}`;
}
const byText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const exists = (target) => stat(target).then(() => true, () => false);
const withoutUrls = (text) => text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, "the repository's remote").replace(/\b[^\s@'"/]+@[A-Za-z0-9.-]+:[^\s'"]+/g, "the repository's remote");
const SSH_REFUSAL = /^(?:.*: )?((?:Permission denied|Too many authentication failures|Host key verification failed)\b.*)$/im;
const sshRefusal = (result) => SSH_REFUSAL.exec(String(result.stderr ?? "").replaceAll("\r", ""))?.[1].trim() ?? null;
function fullReason(result) {
  const reason = withoutCredentials(gitReason(result.stderr || `git exited with code ${result.code}`));
  const refusal = sshRefusal(result);
  return refusal && !reason.includes(refusal) ? `${reason} SSH said: ${refusal}` : reason;
}
const reasonOf = (result) => withoutUrls(fullReason(result));
function codeFolder(value) {
  const trimmed = String(value ?? "").replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return "";
  if (/[\\\0]/.test(trimmed)) return null;
  return trimmed.split("/").some((segment) => segment === "" || segment === "." || segment === "..") ? null : trimmed;
}
async function readRegistrations(folder) {
  const read = await readStoreRegistrations(folder);
  if (!read) return null;
  for (const name of [...read.remotes.keys()]) if (!portableRepositoryName(name)) read.remotes.delete(name);
  for (const name of [...read.unreadable]) if (!portableRepositoryName(name)) read.unreadable.delete(name);
  return read;
}
const NO_PROMPT_ENV = { GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", GCM_INTERACTIVE: "never" };
const NO_PROMPT_CONFIG = ["-c", "core.askPass=", "-c", "credential.interactive=false"];
const TRANSPORTS = ["https", "http", "ssh", "git", "file"];
const DEFAULT_POLICY = { https: "always", http: "always", ssh: "always", git: "always", file: "user" };
const fromUser = () => {
  const value = process.env.GIT_PROTOCOL_FROM_USER;
  if (value === void 0) return true;
  if (/^(?:true|yes|on)$/i.test(value)) return true;
  if (value === "" || /^(?:false|no|off)$/i.test(value)) return false;
  const number = /^[ \t\n\v\f\r]*([+-]?)(0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)([kKmMgG]?)$/.exec(value);
  if (!number) return false;
  const factor = { "": 1n, k: 1024n, m: 1024n ** 2n, g: 1024n ** 3n }[number[3].toLowerCase()];
  const digits = number[2];
  const magnitude = /^0[xX]/.test(digits) ? BigInt(digits) : digits.length > 1 && digits[0] === "0" ? BigInt(`0o${digits.slice(1)}`) : BigInt(digits);
  if (magnitude * factor > 2147483647n) return false;
  return magnitude !== 0n;
};
async function allowedTransports(folder) {
  const own = process.env.GIT_ALLOW_PROTOCOL;
  if (own !== void 0) return TRANSPORTS.filter((name) => own.split(":").includes(name)).join(":");
  const listed = await tracked(folder, runGit(folder, ["config", "-z", "--get-regexp", "^protocol\\."]));
  if (!listed.ok && listed.code !== 1) return null;
  const found = {};
  for (const entry of listed.ok ? listed.stdout.toString("utf8").split("\0").filter(Boolean) : []) {
    const at = entry.indexOf("\n");
    if (at > 0) found[entry.slice(0, at)] = entry.slice(at + 1);
    else if (at < 0) found[entry] = "";
  }
  return TRANSPORTS.filter((name) => {
    const policy = (found[`protocol.${name}.allow`] ?? found["protocol.allow"] ?? DEFAULT_POLICY[name]).toLowerCase();
    return policy === "always" || policy === "user" && fromUser();
  }).join(":");
}
let latestTransports = null;
async function readTransports(folder) {
  const read = allowedTransports(folder);
  latestTransports = read;
  const transports = await read;
  if (transports === null && latestTransports === read) latestTransports = null;
  return transports ?? "";
}
const transportsFor = (folder) => latestTransports ? latestTransports.then((transports) => transports ?? "") : readTransports(folder);
const envOf = async (folder, extra = {}, transports) => ({ ...NO_PROMPT_ENV, GIT_ALLOW_PROTOCOL: transports ?? await transportsFor(folder), ...extra });
const USER = "[A-Za-z0-9._~+-]+";
const HTTP_PASSWORD = "[A-Za-z0-9._~+=-]+";
const HOST = "[A-Za-z0-9][A-Za-z0-9.-]*";
const PATH = "[A-Za-z0-9._~+/-]+";
const URL_FORM = new RegExp(`^(?:https?://(?:${USER}(?::${HTTP_PASSWORD})?@)?|ssh://(?:${USER}(?::${USER})?@)?|git://)${HOST}(?::[0-9]+)?/(${PATH})$`);
const SCP_FORM = new RegExp(`^(?:${USER}@)?[A-Za-z0-9][A-Za-z0-9.-]+:(${PATH})$`);
const networkRemote = (remote) => {
  if (typeof remote !== "string") return false;
  const path2 = URL_FORM.exec(remote)?.[1] ?? (remote.includes("://") ? void 0 : SCP_FORM.exec(remote)?.[1]);
  return path2 !== void 0 && !path2.split("/").some((segment) => segment === "." || segment === "..");
};
const working = /* @__PURE__ */ new Map();
function tracked(folder, command) {
  working.set(command, folder);
  const end = () => {
    working.delete(command);
  };
  command.then(end, end);
  return command;
}
const git = (folder, args, { connects = false, input, transports } = {}) => tracked(folder, envOf(folder, {}, transports).then((env) => runGit(folder, [...NO_PROMPT_CONFIG, ...args], { env, connects, ...input !== void 0 ? { input } : {} })));
const branchGit = (folder) => (args, { line, maxRecord, input } = {}) => line ? tracked(folder, envOf(folder).then((env) => runGitLines(folder, [...NO_PROMPT_CONFIG, ...args], { env, take: line, ...maxRecord ? { maxRecord } : {}, ...input !== void 0 ? { input } : {} }))) : git(folder, args, { input });
async function branchesOf(folder) {
  const listed = await git(folder, ["for-each-ref", "--format=%(refname)%00%(objectname)", BRANCHES]);
  if (!listed.ok) return [];
  return listed.text.split("\n").filter(Boolean).map((line) => {
    const [ref, commit] = line.split("\0");
    return { name: ref.slice(BRANCHES.length), commit };
  }).sort((left, right) => byCodePoint(left.name, right.name));
}
async function treeEntries(folder, commit, below, { recursive = false } = {}) {
  const listed = await git(folder, ["ls-tree", "-z", ...recursive ? ["-r"] : [], commit, ...below ? ["--", `${below}/`] : []]);
  if (!listed.ok) return [];
  return listed.stdout.toString("utf8").split("\0").filter(Boolean).flatMap((line) => {
    const tab = line.indexOf("	");
    const [, type, object] = line.slice(0, tab).split(" ");
    if (type !== "blob" && type !== "tree") return [];
    return [{ path: line.slice(tab + 1), type: type === "tree" ? "folder" : "file", blob: type === "blob" ? object : null }];
  });
}
async function blobAt(folder, commit, file) {
  const listed = await git(folder, ["ls-tree", "-z", commit, "--", file]);
  if (!listed.ok) return null;
  const line = listed.stdout.toString("utf8").split("\0").find((item) => item.slice(item.indexOf("	") + 1) === file);
  if (!line) return null;
  const [, type, object] = line.slice(0, line.indexOf("	")).split(" ");
  return type === "blob" ? object : null;
}
async function blobBytes(folder, blob) {
  const size = await git(folder, ["cat-file", "-s", blob], { connects: true });
  if (!size.ok || Number(size.text) > SOURCE_SIZE_LIMIT) return null;
  const read = await git(folder, ["cat-file", "blob", blob], { connects: true });
  return read.ok ? read.stdout : null;
}
const literalGit = (folder, args, { connects = false } = {}) => tracked(folder, envOf(folder, { GIT_LITERAL_PATHSPECS: "1" }).then((env) => runGit(folder, [...NO_PROMPT_CONFIG, ...args], { env, connects })));
const isObject = (value) => typeof value === "string" && /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(value);
const LISTINGS_BYTES = 16 * 1024 * 1024;
const DECLARATIONS_BYTES = 4 * 1024 * 1024;
const SMALL_BYTES = 1024 * 1024;
const jsonBytes = (value) => 2 * (JSON.stringify(value)?.length ?? 4) + 64;
const listingBytes = (listed) => listed.reduce((sum, entry) => sum + 2 * entry.name.length + 220, 64);
function cloneContents(folder, repository, { run = literalGit } = {}) {
  const failed = (what) => new ReadFailed(`Prism could not read ${what} from its clone of ${repository} now, for example because its remote is unreachable for an object that the clone has not fetched yet, so it keeps no answer and reads again at the next request.`);
  const listings = byteCache(LISTINGS_BYTES, listingBytes);
  const declarations = byteCache(DECLARATIONS_BYTES, jsonBytes);
  const atCommits = byteCache(DECLARATIONS_BYTES, jsonBytes);
  const blobs = byteCache(SMALL_BYTES, jsonBytes);
  const shown = byteCache(SMALL_BYTES, jsonBytes);
  const merges = byteCache(SMALL_BYTES, jsonBytes);
  async function entries(commit, below) {
    if (!isObject(commit)) return [];
    return listings.read(`${commit}\0${below}`, async () => {
      const listed = await run(folder, ["ls-tree", "-z", commit, ...below ? ["--", `${below}/`] : []]);
      if (!listed.ok) throw failed("a folder's entries");
      const prefix = below ? `${below}/` : "";
      return listed.stdout.toString("utf8").split("\0").filter(Boolean).flatMap((line) => {
        const tab = line.indexOf("	");
        const [, type, object] = line.slice(0, tab).split(" ");
        const file = line.slice(tab + 1);
        if (type !== "blob" && type !== "tree" || !file.startsWith(prefix) || file.slice(prefix.length).includes("/")) return [];
        return [{ name: file.slice(prefix.length), type: type === "tree" ? "folder" : "file", blob: type === "blob" ? object : null }];
      });
    });
  }
  async function blobOf(commit, file) {
    if (!commit || !isObject(commit)) return null;
    return blobs.read(`${commit}\0${file}`, async () => {
      const listed = await run(folder, ["ls-tree", "-z", commit, "--", file]);
      if (!listed.ok) throw failed("a file's object");
      const line = listed.stdout.toString("utf8").split("\0").find((item) => item.slice(item.indexOf("	") + 1) === file);
      if (!line) return null;
      const [, type, object] = line.slice(0, line.indexOf("	")).split(" ");
      return type === "blob" && isObject(object) ? object : null;
    });
  }
  async function read(blob) {
    if (!isObject(blob)) return null;
    const size = await run(folder, ["cat-file", "-s", blob], { connects: true });
    if (!size.ok) throw failed("a file's content");
    if (Number(size.text) > SOURCE_SIZE_LIMIT) return { withheld: "too_large" };
    const bytes = await run(folder, ["cat-file", "blob", blob], { connects: true });
    if (!bytes.ok) throw failed("a file's content");
    if (bytes.stdout.length > SOURCE_SIZE_LIMIT) return { withheld: "too_large" };
    if (bytes.stdout.includes(0)) return { withheld: "binary" };
    const text = bytes.stdout.toString("utf8");
    return { text, lines: text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0) };
  }
  async function shownOf(blob) {
    return shown.read(blob, () => read(blob).then((text) => text === null ? null : "withheld" in text ? { withheld: text.withheld } : { lines: text.lines }));
  }
  async function diff(before, after, { whole = false, lines = 0 } = {}) {
    if (!isObject(before) || !isObject(after)) return null;
    const listed = await run(folder, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--diff-algorithm=myers", `--unified=${whole ? lines : 0}`, before, after], { connects: true });
    if (!listed.ok) throw failed("a file's difference");
    const hunks = [];
    for (const line of listed.stdout.toString("utf8").split("\n")) {
      const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (head) hunks.push({ before: [Number(head[1]), head[2] === void 0 ? 1 : Number(head[2])], after: [Number(head[3]), head[4] === void 0 ? 1 : Number(head[4])], lines: [] });
      else if (whole && hunks.length && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" "))) hunks.at(-1).lines.push(line);
    }
    return hunks;
  }
  async function conflicts(base, first, second) {
    return merges.read(`${base ?? ""}\0${first ?? ""}\0${second ?? ""}`, async () => {
      if (base && first && second) {
        const merged = await run(folder, ["merge-file", "-p", "-q", "--object-id", first, base, second], { connects: true });
        if (merged.ok) return false;
        if (merged.code > 0 && merged.code < 128) return true;
      }
      const texts = await Promise.all([first, base, second].map(async (blob) => blob === null ? "" : (await read(blob))?.text ?? null));
      if (texts.some((text) => typeof text !== "string")) return null;
      const temporary = await mkdtemp(path.join(os.tmpdir(), "prism-merge-"));
      try {
        const files = ["first", "base", "second"].map((name) => path.join(temporary, name));
        await Promise.all(files.map((file, index) => writeFile(file, texts[index], { mode: 384 })));
        const merged = await run(temporary, ["merge-file", "-p", "-q", ...files]);
        if (merged.ok) return false;
        if (merged.code > 0 && merged.code < 128) return true;
        throw failed("a merge check");
      } finally {
        await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    });
  }
  async function components(commit) {
    return atCommits.read(commit, () => declaredAt(commit));
  }
  async function declaredAt(commit) {
    const yaml = await blobOf(commit, YAML_CONFIG_FILE);
    const file = yaml ? YAML_CONFIG_FILE : ".prism/workflow.md";
    const blob = yaml ?? await blobOf(commit, file);
    if (!blob) return { declared: [], file: false };
    return declarations.read(blob, async () => {
      const text = await read(blob);
      if (!text || !("text" in text)) return null;
      try {
        return { declared: readComponents(parseConfigFile(file, text.text)).declared.map((component) => ({ name: component.name, folder: component.folder })), file: true };
      } catch (error) {
        if (error instanceof ComponentError || error instanceof ConfigError) return null;
        throw error;
      }
    });
  }
  return { repository, entries, blobOf, read, shownOf, diff, conflicts, components };
}
async function createCodeClones({ directory, onTipsMoved = () => {
} }) {
  const codeDirectory = path.join(directory, CODE);
  let entries = [];
  const queues = /* @__PURE__ */ new Map();
  const serial = (key, action) => {
    const run = (queues.get(key) ?? Promise.resolve()).then(action);
    queues.set(key, run.catch(() => {
    }));
    return run;
  };
  let inTurns = 0;
  const turnsWaiting = [];
  async function inTurn(action) {
    if (inTurns < CLONE_SLOTS) inTurns += 1;
    else await new Promise((resolve) => turnsWaiting.push(resolve));
    try {
      return await action();
    } finally {
      const next = turnsWaiting.shift();
      if (next) next();
      else inTurns -= 1;
    }
  }
  const failedClones = /* @__PURE__ */ new WeakMap();
  const cloneDue = (entry) => {
    const failed = failedClones.get(entry);
    return !failed || Date.now() - failed.at >= Math.min(CLONE_RETRY_MS * 2 ** (failed.count - 1), CLONE_RETRY_MAX_MS);
  };
  const heldCommits = /* @__PURE__ */ new Map();
  async function commitsOf(folder) {
    const tips = (await keptBranches(folder)).map((branch) => branch.commit).join(" ");
    const cached = heldCommits.get(folder);
    if (cached?.tips === tips) return cached.commits;
    const listed = await git(folder, ["rev-list", "--branches"]);
    const commits = listed.ok ? new Set(listed.text.split("\n").filter(Boolean)) : /* @__PURE__ */ new Set();
    heldCommits.set(folder, { tips, commits });
    return commits;
  }
  const isCommit = (value) => typeof value === "string" && /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(value);
  const entryOf = (workspace, repository) => entries.find((entry) => entry.workspace === workspace && entry.repository === repository) ?? null;
  const noRemote = (repository) => `The store's registration of ${repository} lists no network remote, so Prism keeps no clone of its code.`;
  const unreadable = (repository) => `Prism cannot read the store's registration of ${repository} in repositories/${repository}.json, so it keeps no clone of its code.`;
  const folderOf = (entry) => path.join(codeDirectory, entry.clone);
  const defaultFiles = /* @__PURE__ */ new Map();
  const answeredReaders = /* @__PURE__ */ new WeakSet();
  const branchReaders = /* @__PURE__ */ new Map();
  const askedOwners = /* @__PURE__ */ new Map();
  const fileReads = /* @__PURE__ */ new Map();
  const attempts = /* @__PURE__ */ new WeakMap();
  const demanded = /* @__PURE__ */ new WeakMap();
  const fetching = /* @__PURE__ */ new Map();
  const refreshing = /* @__PURE__ */ new Set();
  let closed = false;
  const keptRefs = /* @__PURE__ */ new Map();
  const readRefs = async (folder) => ({ head: await git(folder, ["symbolic-ref", "--quiet", "HEAD"]), branches: await branchesOf(folder) });
  function refsOf(folder) {
    let kept = keptRefs.get(folder);
    if (!kept && fetching.has(path.basename(folder))) return readRefs(folder);
    if (!kept) {
      const read = readRefs(folder);
      kept = read;
      keptRefs.set(folder, read);
      read.then((refs) => {
        if (!refs.head.ok && keptRefs.get(folder) === read) keptRefs.delete(folder);
      }, () => {
        if (keptRefs.get(folder) === read) keptRefs.delete(folder);
      });
    }
    return kept;
  }
  const headOf = async (folder) => (await refsOf(folder)).head;
  const keptBranches = async (folder) => (await refsOf(folder)).branches.map((branch) => ({ ...branch }));
  async function cloneInto(entry) {
    await mkdir(codeDirectory, { recursive: true, mode: 448 });
    const temporary = path.join(codeDirectory, `.${entry.clone}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      const transports = await readTransports(codeDirectory);
      const cloneFrom = (remote) => git(codeDirectory, ["-c", "transfer.fsckObjects=true", "-c", "clone.defaultRemoteName=origin", "clone", "--bare", "--quiet", "--filter=blob:none", "--no-local", "--no-tags", "--", remote, temporary], { transports });
      let cloned = await cloneFrom(entry.remote);
      const shared = withSharedUser(entry.remote);
      if (!cloned.ok && shared && /permission denied|authentication/i.test(cloned.stderr ?? "")) {
        await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        cloned = await cloneFrom(shared);
      }
      if (!cloned.ok) return { ok: false, message: reasonOf(cloned), reason: fullReason(cloned) };
      for (const setting of [["remote.origin.fetch", `+${BRANCHES}*:${BRANCHES}*`], ["remote.origin.tagOpt", "--no-tags"], ["gc.auto", "0"]]) {
        const set = await git(temporary, ["config", ...setting]);
        if (!set.ok) return { ok: false, message: reasonOf(set) };
      }
      await rename(temporary, folderOf(entry));
      return { ok: true };
    } finally {
      await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
  async function fetchInto(entry) {
    const folder = folderOf(entry);
    const transports = await readTransports(folder);
    const fetched = await git(folder, ["-c", "transfer.fsckObjects=true", "fetch", "--quiet", "--prune", "--no-tags", "origin"], { transports });
    if (!fetched.ok) return { ok: false, message: reasonOf(fetched), reason: fullReason(fetched) };
    const head = await git(folder, ["ls-remote", "--symref", "origin", "HEAD"], { transports });
    const named = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(head.ok ? head.text : "")?.[1];
    if (named) {
      const current = await git(folder, ["symbolic-ref", "--quiet", "HEAD"]);
      if (!current.ok || current.text.trim() !== named) await git(folder, ["symbolic-ref", "HEAD", named]);
    }
    return { ok: true };
  }
  async function tipsOf(folder) {
    if (!await exists(folder)) return "";
    const head = await git(folder, ["symbolic-ref", "--quiet", "HEAD"]);
    return tipsKeyOf(head.ok ? head.text.trim() : "", await branchesOf(folder));
  }
  const loggedFailures = /* @__PURE__ */ new WeakMap();
  function logOutcome(entry, command, outcome, ms) {
    if (outcome.ok) {
      loggedFailures.delete(entry);
      return;
    }
    const reason = outcome.reason ?? outcome.message ?? "";
    if (loggedFailures.get(entry) === `${command} ${reason}`) return;
    loggedFailures.set(entry, `${command} ${reason}`);
    log.warn("code_fetch_failed", { repository: entry.repository, command, remote: remoteLabel(entry.remote), reason, ms });
  }
  function refresh(entry) {
    if (closed || !entry.clone) return Promise.resolve(false);
    attempts.set(entry, Date.now());
    const clone = entry.clone;
    fetching.set(clone, (fetching.get(clone) ?? 0) + 1);
    let moved = false;
    let after = "";
    const run = serial(entry.clone, async () => {
      const cloned = await exists(folderOf(entry));
      const before = await tipsOf(folderOf(entry));
      let startedAt = 0;
      const outcome = await inTurn(async () => {
        startedAt = Date.now();
        return closed || !entries.includes(entry) ? null : cloned ? await fetchInto(entry) : await cloneInto(entry);
      });
      if (!outcome) return false;
      if (!cloned) {
        if (outcome.ok) failedClones.delete(entry);
        else failedClones.set(entry, { count: (failedClones.get(entry)?.count ?? 0) + 1, at: Date.now() });
      }
      after = await tipsOf(folderOf(entry));
      moved = after !== before;
      if (!entries.includes(entry)) return moved;
      logOutcome(entry, cloned ? "fetch" : "clone", outcome, Date.now() - startedAt);
      if (outcome.ok) Object.assign(entry, { state: "on", message: null, reason: null, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() });
      else Object.assign(entry, { state: "unreachable", reason: outcome.reason ?? null, message: cloned ? `Prism could not fetch the code of ${entry.repository}, so it shows what it fetched last: ${outcome.message}` : `Prism could not clone the code of ${entry.repository} and tries again at a later fetch: ${outcome.message}` });
      return moved;
    }).finally(() => {
      attempts.set(entry, Date.now());
      keptRefs.delete(folderOf(entry));
      if (fetching.get(clone) === 1) fetching.delete(clone);
      else fetching.set(clone, fetching.get(clone) - 1);
      if (!moved) return;
      const folder = folderOf(entry);
      const reader = branchReaders.get(folder);
      const owned = askedOwners.get(folder);
      if (!closed && after && !fetching.has(clone) && reader && owned) reader.answer(after, owned);
      for (const workspace of new Set(entries.filter((item) => item.clone === clone).map((item) => item.workspace))) {
        try {
          onTipsMoved(workspace);
        } catch {
        }
      }
    });
    refreshing.add(run);
    const end = () => {
      refreshing.delete(run);
    };
    run.then(end, end);
    return run;
  }
  const removals = /* @__PURE__ */ new Set();
  function forget(entry) {
    entries = entries.filter((item) => item !== entry);
    if (entry.clone) removeUnnamed(entry.clone);
  }
  function removeUnnamed(clone) {
    if (entries.some((item) => item.clone === clone)) return;
    const folder = path.join(codeDirectory, clone);
    const removal = serial(clone, async () => {
      if (entries.some((item) => item.clone === clone)) return;
      closeGitReaders(folder);
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      for (const key of defaultFiles.keys()) if (key.startsWith(`${folder}\0`)) defaultFiles.delete(key);
      heldCommits.delete(folder);
      keptRefs.delete(folder);
      branchReaders.delete(folder);
      askedOwners.delete(folder);
      fileReads.delete(folder);
    }).catch(() => {
    });
    removals.add(removal);
    removal.finally(() => removals.delete(removal));
  }
  async function stateOf(entry) {
    if (!entry || entry.state === "preparing") return { state: "preparing" };
    if (entry.unreadable) return { state: "unreachable", message: entry.message };
    if (!entry.clone) return { state: "unreachable", message: entry.message, branches: [], fetchedAt: null };
    const branches = await exists(folderOf(entry)) ? await keptBranches(folderOf(entry)) : [];
    if (entry.state === "unreachable") return { state: "unreachable", message: entry.message, branches, fetchedAt: entry.fetchedAt };
    return { state: "on", branches, fetchedAt: entry.fetchedAt };
  }
  async function cloneOf(workspace, repository) {
    const entry = entryOf(workspace, repository);
    return entry?.clone && await exists(folderOf(entry)) ? folderOf(entry) : null;
  }
  async function entryFor(workspace, repository, remotes) {
    for (const remote of remotes) {
      if (!networkRemote(remote)) continue;
      const key = await cloneKey(remote).catch(() => null);
      if (!key) continue;
      const clone = `${sha16(key)}.git`;
      const state = await exists(path.join(codeDirectory, clone)) ? "on" : "preparing";
      return { workspace, repository, remote, clone, state, message: null, fetchedAt: null };
    }
    return { workspace, repository, remote: null, clone: null, state: "unreachable", message: noRemote(repository), fetchedAt: null };
  }
  return {
    /**
     * Start no fetch from now on, and answer once every fetch and clone under way and every Git command in the code folder has ended,
     * so no Git process of the closed app still holds a file or folder that its caller removes next, which Windows refuses.
     */
    async close() {
      closed = true;
      await Promise.allSettled([...refreshing, ...removals]);
      const mine = () => [...working].filter(([, folder]) => folder === codeDirectory || folder.startsWith(`${codeDirectory}${path.sep}`)).map(([command]) => command);
      for (let left = mine(); left.length; left = mine()) await Promise.allSettled(left);
    },
    /**
     * Follow a workspace's registrations, a Map of repository name to its registered remotes, each without removedAt: an entry for each,
     * whose clone starts now in the background, from the first remote that is no local folder, so no caller waits on a remote;
     * and the entry and clone of a repository that left them, or whose first network remote changed, go, unless another listed workspace's entry still names that clone,
     * the clone's folder going once a clone or fetch of it under way ends, which sync does not wait for.
     * keep names the repositories whose registration could not be read now, whose entries stay as they are, and one without an entry gets one without a clone,
     * unreachable with the message that Prism cannot read its registration.
     */
    async sync(workspace, registrations, { keep = /* @__PURE__ */ new Set() } = {}) {
      const added = await serial(LIST, async () => {
        const fresh = [];
        for (const entry of entries.filter((item) => item.workspace === workspace)) {
          if (!registrations.has(entry.repository) && !keep.has(entry.repository) && !entry.adding) forget(entry);
        }
        for (const repository of keep) {
          if (registrations.has(repository) || entryOf(workspace, repository)) continue;
          entries.push({ workspace, repository, remote: null, clone: null, state: "unreachable", message: unreadable(repository), fetchedAt: null, unreadable: true });
        }
        for (const [repository, remotes] of registrations) {
          const found = entryOf(workspace, repository);
          const wanted = await entryFor(workspace, repository, remotes);
          if (found && !found.unreadable && found.clone === wanted.clone) {
            if (found.clone) found.remote = wanted.remote;
            continue;
          }
          if (found) forget(found);
          entries.push(wanted);
          fresh.push(wanted);
        }
        return fresh;
      });
      for (const entry of added) void refresh(entry).catch(() => {
      });
    },
    /**
     * Clone or fetch a repository's clone now and answer its code state, from the entry that sync gave it or, given remote, from that remote, as a registration that lists it first;
     * refused with registration_unreadable when its registration cannot be read and it had no entry before, and with no_remote when the repository has no network remote to clone. Turning code content off has no counterpart: Prism keeps every registered repository's clone.
     */
    async enable(workspace, repository, remote = null) {
      const entry = remote === null ? entryOf(workspace, repository) : await serial(LIST, async () => {
        const found = entryOf(workspace, repository);
        const wanted = await entryFor(workspace, repository, [remote]);
        if (found && found.clone === wanted.clone) return found;
        if (found) forget(found);
        entries.push(wanted);
        return wanted;
      });
      if (entry?.unreadable) throw Object.assign(new Error(entry.message), { status: 409, code: "registration_unreadable" });
      if (!entry?.clone) throw Object.assign(new Error(`The repository ${repository} registers no network remote, so Prism cannot keep a clone of its code.`), { status: 409, code: "no_remote" });
      await refresh(entry);
      return stateOf(entry);
    },
    /**
     * Clone a repository that is being added to a workspace now, from remote, before its registration exists: { ok, reason, settle }.
     * The entry is kept while the add runs, whatever registrations a workspace fetch gives meanwhile, and settle ends that, after which the registrations decide again;
     * a clone that fails leaves no entry and no folder, and answers Git's reason without credentials.
     */
    async add(workspace, repository, remote) {
      const entry = await serial(LIST, async () => {
        const found = entryOf(workspace, repository);
        const wanted = await entryFor(workspace, repository, [remote]);
        if (found && found.clone === wanted.clone) return Object.assign(found, { adding: true });
        if (found) forget(found);
        entries.push(Object.assign(wanted, { adding: true }));
        return wanted;
      });
      const settle = () => serial(LIST, async () => {
        delete entry.adding;
      });
      if (!entry.clone) {
        await settle();
        throw Object.assign(new Error(`The address of ${repository} is no network remote, so Prism cannot keep a clone of its code.`), { status: 409, code: "no_remote" });
      }
      await refresh(entry);
      if (entry.state === "on") return { ok: true, reason: null, settle };
      const reason = entry.reason ?? entry.message;
      await serial(LIST, async () => {
        delete entry.adding;
        if (entries.includes(entry)) forget(entry);
      });
      return { ok: false, reason, settle: async () => {
      } };
    },
    /** Drop every entry of a workspace that leaves the list, deleting each clone that no other listed workspace's entry names once a clone or fetch of it under way ends. */
    async dropWorkspace(workspace) {
      await serial(LIST, async () => {
        for (const entry of entries.filter((item) => item.workspace === workspace)) forget(entry);
      });
    },
    /**
     * Delete each clone folder under code/ that no entry names, such as the clone of a registration that left while the app was stopped, once a clone or fetch of it under way ends,
     * and nothing else under code/; its caller calls it only once every listed workspace has followed its registrations.
     */
    async sweep() {
      await serial(LIST, async () => {
        const names = await readdir(codeDirectory).catch(() => []);
        for (const name of names) if (CLONE_NAME.test(name)) removeUnnamed(name);
      });
    },
    /** The code state of a repository of a workspace. */
    state: (workspace, repository) => stateOf(entryOf(workspace, repository)),
    /**
     * Fetch every clone of a workspace that no fetch or clone holds now, each on its own, so a clone that waits on its remote holds no other fetch and no fetch piles up behind it,
     * leaving out a first clone that failed until its wait to try again has passed,
     * answering once they ended whether any changed a clone's branch tips or default branch; each fetch's end also tells the workspace through onTipsMoved.
     */
    async fetchAll(workspace) {
      const changed = await Promise.all(entries.filter((item) => item.workspace === workspace && item.clone && !fetching.has(item.clone) && cloneDue(item)).map((entry) => refresh(entry)));
      return changed.some(Boolean);
    },
    /** The entries of a folder on every branch: { path, type, branches } sorted by path, branches { branch, blob } sorted by branch; null without a clone. */
    async tree(workspace, repository, folder) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const byPath = /* @__PURE__ */ new Map();
      for (const branch of await keptBranches(base)) {
        for (const entry of await treeEntries(base, branch.commit, folder)) {
          const key = `${entry.type}\0${entry.path}`;
          if (!byPath.has(key)) byPath.set(key, { path: entry.path, type: entry.type, branches: [] });
          byPath.get(key).branches.push({ branch: branch.name, blob: entry.blob });
        }
      }
      return [...byPath.values()].sort((left, right) => byText(left.path, right.path) || byText(left.type, right.type));
    },
    /**
     * A file read from the clone at a branch or a commit that a branch holds: { repository, branch, commit, path, blob, bytes, content }, fetching its contents only now;
     * { repository, branch, commit, path, blob, withheld } with withheld binary or too_large for a file it holds but does not show,
     * and null for no clone, an unknown branch or commit, a path the commit does not hold as a file, or a secret.
     */
    async file(workspace, repository, { branch = null, commit = null, path: file }) {
      const base = await cloneOf(workspace, repository);
      if (!base || typeof file !== "string" || codeFolder(file) === null || codeFolder(file) === "" || secretPath(file)) return null;
      const branches = await keptBranches(base);
      let at = null;
      if (branch !== null) at = branches.find((item) => item.name === branch)?.commit ?? null;
      else if (isCommit(commit) && (await commitsOf(base)).has(commit)) at = commit;
      if (at === null) return null;
      const blob = await blobAt(base, at, codeFolder(file));
      if (!blob) return null;
      const held = { repository, branch: branch ?? null, commit: at, path: codeFolder(file), blob };
      if (binaryPath(file)) return { ...held, withheld: "binary" };
      const size = await git(base, ["cat-file", "-s", blob], { connects: true });
      if (!size.ok) return null;
      if (Number(size.text) > SOURCE_SIZE_LIMIT) return { ...held, withheld: "too_large" };
      const bytes = await blobBytes(base, blob);
      if (bytes === null) return null;
      if (bytes.includes(0)) return { ...held, withheld: "binary" };
      return { ...held, bytes: bytes.length, content: bytes.toString("utf8") };
    },
    /**
     * The branch model of the repository's clone, as readBranches answers it for the names of the branches that a slice owns: { defaultBranch, branches },
     * { state: "preparing" } while Prism still clones the repository or reads the branches of the clone's current tips and default branch in the background, or null without a clone.
     * When no fetch of the clone ran within freshMs, as on a workspace that no page has open, it starts one and waits for it up to FETCH_WAIT_MS from its start,
     * so an answer follows a push that the remote holds, a slow remote holds a request no longer than that, and an answer for the tips that the clone holds is never withheld;
     * a fetch already under way, such as the one an open page's fetch timer started, is not followed by another, and its end tells the workspace when it moved the tips;
     * while any fetch runs on, it answers only an answer already read and starts no read, since the fetch may be moving the tips one branch at a time.
     * With waitMs, a read that this call leaves preparing is awaited until waitMs from the call's start, so a small repository answers at once rather than on a later request,
     * and the fetch's wait counts toward it, so a request is held no longer than the longer of the two waits rather than their sum, which could outlast the page's own deadline.
     */
    async branches(workspace, repository, owned = [], { freshMs = null, waitMs = 0 } = {}) {
      const began = Date.now();
      const entry = entryOf(workspace, repository);
      if (!entry?.clone) return null;
      if (entry.state === "preparing") return { state: "preparing" };
      const folder = folderOf(entry);
      const fetchIfDue = () => {
        if (freshMs === null || demanded.has(entry) || fetching.has(entry.clone) || !cloneDue(entry) || branchReaders.get(folder)?.reading || Date.now() - (attempts.get(entry) ?? 0) <= freshMs) return;
        const started = Date.now();
        const done = refresh(entry).then(() => {
        }, () => {
        }).finally(() => demanded.delete(entry));
        demanded.set(entry, { done, started });
      };
      fetchIfDue();
      const asked = demanded.get(entry);
      if (asked) {
        let timer;
        const waited = new Promise((resolve) => {
          timer = setTimeout(resolve, Math.max(0, asked.started + FETCH_WAIT_MS - Date.now()));
        });
        await Promise.race([asked.done, waited]);
        clearTimeout(timer);
      }
      if (!await exists(folder)) return null;
      const { head, branches } = fetching.has(entry.clone) ? await readRefs(folder) : await refsOf(folder);
      const tipsKey = tipsKeyOf(head.ok ? head.text.trim() : "", branches);
      if (!branchReaders.has(folder)) branchReaders.set(folder, createBranchReader(branchGit(folder)));
      const reader = branchReaders.get(folder);
      const names = [...owned];
      askedOwners.set(folder, names);
      owned = names;
      if (fetching.has(entry.clone) && answeredReaders.has(reader)) return reader.ready(tipsKey, owned) ?? { state: "preparing" };
      let model = reader.answer(tipsKey, owned);
      const left = began + waitMs - Date.now();
      if (model === void 0 && left > 0) {
        let timer;
        const waited = new Promise((resolve) => {
          timer = setTimeout(resolve, left);
        });
        await Promise.race([reader.idle(), waited]);
        clearTimeout(timer);
        model = reader.ready(tipsKey, owned);
      }
      if (model !== void 0) {
        answeredReaders.add(reader);
        fetchIfDue();
      }
      return model ?? { state: "preparing" };
    },
    /** The file reads of the repository's clone that the Code place's files, versions, and differences need, or null without a clone. */
    async contents(workspace, repository) {
      const folder = await cloneOf(workspace, repository);
      if (!folder) return null;
      if (!fileReads.has(folder)) fileReads.set(folder, cloneContents(folder, repository));
      return fileReads.get(folder);
    },
    /** Whether a branch of the repository's clone holds a commit: true or false, or null without a clone. */
    async reachable(workspace, repository, commit) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      return isCommit(commit) && (await commitsOf(base)).has(commit);
    },
    /**
     * Where a commit is in the clone: { defaultBranch, onDefault, branches, branchCount } with defaultBranch the branch the remote's HEAD names or null,
     * onDefault whether that branch holds the commit, and branches the first BRANCHES_SHOWN other branches by name that hold it, of branchCount in all;
     * or null without a clone or for a commit that no branch holds.
     */
    async branchesHolding(workspace, repository, commit) {
      const base = await cloneOf(workspace, repository);
      if (!base || !isCommit(commit) || !(await commitsOf(base)).has(commit)) return null;
      const head = await headOf(base);
      const defaultBranch = head.ok && head.text.trim().startsWith(BRANCHES) ? head.text.trim().slice(BRANCHES.length) : null;
      const listed = await git(base, ["for-each-ref", "--format=%(refname)", "--contains", commit, BRANCHES]);
      if (!listed.ok) return null;
      const holding = listed.text.split("\n").filter(Boolean).map((ref) => ref.slice(BRANCHES.length)).sort(byCodePoint);
      const others = holding.filter((name) => name !== defaultBranch);
      return { defaultBranch, onDefault: defaultBranch !== null && holding.includes(defaultBranch), branches: others.slice(0, BRANCHES_SHOWN), branchCount: others.length };
    },
    /**
     * The blob of each path at a commit that a branch of the clone holds, read from trees alone: a Map of path to blob, null where the commit holds no file there,
     * or null without a clone or for a commit that no branch holds.
     */
    async blobs(workspace, repository, commit, paths) {
      const base = await cloneOf(workspace, repository);
      if (!base || !isCommit(commit) || !(await commitsOf(base)).has(commit)) return null;
      const files = new Map((await treeEntries(base, commit, "", { recursive: true })).filter((entry) => entry.type === "file").map((entry) => [entry.path, entry.blob]));
      return new Map(paths.map((file) => [file, files.get(file) ?? null]));
    },
    /** A file read from the clone at the remote's default branch, as file reads one, or null where file answers null. */
    async defaultFile(workspace, repository, file) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const head = await headOf(base);
      if (!head.ok || !head.text.startsWith(BRANCHES)) return null;
      return this.file(workspace, repository, { branch: head.text.slice(BRANCHES.length), path: file });
    },
    /** The files of the remote's default branch that a link may open, as a Set of paths without secrets, or null without a clone or a default branch. */
    async defaultFiles(workspace, repository) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const head = await headOf(base);
      if (!head.ok || !head.text.startsWith(BRANCHES)) return null;
      const commit = (await keptBranches(base)).find((item) => item.name === head.text.slice(BRANCHES.length))?.commit;
      if (!commit) return null;
      const key = `${base}\0${commit}`;
      if (!defaultFiles.has(key)) {
        for (const known of defaultFiles.keys()) if (known.startsWith(`${base}\0`)) defaultFiles.delete(known);
        defaultFiles.set(key, treeEntries(base, commit, "", { recursive: true }).then((listed) => new Set(listed.filter((entry) => entry.type === "file" && !secretPath(entry.path)).map((entry) => entry.path))));
      }
      return defaultFiles.get(key);
    },
    /**
     * The clone of a repository as a settings save works in it, or null without a clone: { folder, fetch, exclusive, git }.
     * fetch brings the clone up to date now, as a workspace fetch does, and answers { ok, reason } with Git's reason without credentials when it failed;
     * exclusive runs an action while no clone, fetch, or removal of the same clone runs, and forgets the refs read before it, since the action may move them;
     * git runs one Git command in the clone, or in cwd, a worktree of it, with the clone's environment, never a password prompt, and only the transports the person allows.
     */
    async settingsClone(workspace, repository) {
      const entry = entryOf(workspace, repository);
      if (!entry?.clone || !await exists(folderOf(entry))) return null;
      const folder = folderOf(entry);
      return {
        folder,
        fetch: async () => {
          await refresh(entry);
          return entry.state === "on" ? { ok: true, reason: null } : { ok: false, reason: entry.reason ?? entry.message };
        },
        exclusive: (action) => serial(entry.clone, action).finally(() => {
          keptRefs.delete(folder);
          heldCommits.delete(folder);
        }),
        git: (args, { cwd = null, connects = false, input } = {}) => git(folder, [...cwd ? ["-C", cwd] : [], ...args], { connects, ...input !== void 0 ? { input } : {} })
      };
    },
    /** The components each branch's configuration declares, its .prism/workflow.yaml when the commit holds one, else its .prism/workflow.md: { components, problems }, or null without a clone. */
    async components(workspace, repository) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const found = /* @__PURE__ */ new Map();
      const problems = [];
      for (const branch of await keptBranches(base)) {
        const yaml = await blobAt(base, branch.commit, YAML_CONFIG_FILE);
        const file = yaml ? YAML_CONFIG_FILE : ".prism/workflow.md";
        const blob = yaml ?? await blobAt(base, branch.commit, file);
        if (!blob) continue;
        const bytes = await blobBytes(base, blob);
        if (bytes === null) {
          problems.push({ branch: branch.name, message: `The branch's ${file} cannot be read or is over 512 KiB.` });
          continue;
        }
        let declaration;
        try {
          declaration = readComponents(parseConfigFile(file, bytes.toString("utf8")));
        } catch (error) {
          if (!(error instanceof ComponentError) && !(error instanceof ConfigError)) throw error;
          problems.push({ branch: branch.name, message: error.message });
          continue;
        }
        for (const component of declaration.declared) {
          const identity = `${repository}/${component.name}`;
          const key = `${identity}\0${component.folder}`;
          if (!found.has(key)) found.set(key, { identity, folder: component.folder, branches: [] });
          found.get(key).branches.push(branch.name);
        }
      }
      return { components: [...found.values()].sort((left, right) => byText(left.identity, right.identity) || byText(left.folder, right.folder)), problems };
    }
  };
}
export {
  cloneContents,
  codeFolder,
  createCodeClones,
  readRegistrations
};
