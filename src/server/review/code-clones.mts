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

// Code content: a bare blobless clone of each code repository that a listed workspace's store registers, which Prism keeps in the app folder's code/ without anyone asking,
// holding every branch of the remote as its own branch, so the app shows the files and component declarations of every pushed branch.
// A clone holds commits and trees only, and fetches a file's contents when someone opens the file; a registration that leaves the store deletes its clone.

const CODE = "code";
// The key that every change to the list of clones runs under, one change at a time.
const LIST = "\0list";
const BRANCHES = "refs/heads/";
// How long a branches request waits for a fetch that a request started because none ran within the fetch interval, from the fetch's start.
const FETCH_WAIT_MS = 3000;
// How many branches other than the default one an answer about where a commit is names, so a commit that many branches are built on stays a short answer.
const BRANCHES_SHOWN = 5;
// How many clones and fetches of one app's code folder run their Git commands at once, the others waiting in turn, so however many repositories a store registers,
// the app runs a few Git processes against their remotes, and a remote that hangs holds a turn no longer than the Git command timeout.
const CLONE_SLOTS = 4;
// How long a workspace fetch waits before it tries again a first clone that failed, doubling after each failure up to the longest wait, so a remote that keeps failing is not cloned at every fetch.
const CLONE_RETRY_MS = 60 * 1000;
const CLONE_RETRY_MAX_MS = 60 * 60 * 1000;
// The folder name of a clone below code/, from the SHA-256 of its remote's identity.
const CLONE_NAME = /^[0-9a-f]{16}\.git$/;

const sha16 = (value: any) => createHash("sha256").update(value).digest("hex").slice(0, 16);
// The ports that Git reaches a network remote on when its URL names none, so a URL that spells its scheme's default port shares a clone with one that leaves it out.
const DEFAULT_PORTS: Record<string, string> = { "http:": "80", "https:": "443", "ssh:": "22", "git:": "9418" };

// The user that forges such as GitHub, GitLab, and Bitbucket serve every repository to over SSH, telling accounts apart by key, so a remote that names it reaches the repository that its HTTPS spelling names.
// A remote that names no user shares that clone too, since Prism records SSH remotes without their user.
const SHARED_SSH_USER = "git";

// The user that an SSH remote, an ssh:// URL or the scp form [user@]host:path, signs in as, or "" for any other remote or an SSH remote that names none.
function sshUser(remote: string) {
  if (/^ssh:\/\//i.test(remote)) {
    try {
      const { username } = new URL(remote);
      // The URL parser percent-encodes a user that the scp form spells as it is, so the decoded user gives both spellings one key.
      try { return decodeURIComponent(username); } catch { return username; }
    } catch { return ""; }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote)) return "";
  return /^([^@/\\\s]+)@/.exec(remote)?.[1] ?? "";
}

// An SSH remote that names no user, spelled with the shared git user, or null for any other remote.
// A checkout's registration drops the user of its origin, so git@github.com:acme/lib.git is registered as github.com:acme/lib.git, for which SSH signs in with this computer's own login name, which a forge refuses.
function withSharedUser(remote: string) {
  if (/^ssh:\/\//i.test(remote)) return sshUser(remote) ? null : remote.replace(/^ssh:\/\//i, (scheme) => `${scheme}${SHARED_SSH_USER}@`);
  return remote.includes("://") || sshUser(remote) ? null : `${SHARED_SSH_USER}@${remote}`;
}

/**
 * The key of a remote's code clone: its store identity, with the port when a network URL names one other than its scheme's default,
 * since two ports of one host can serve two repositories, and with the user of an SSH remote other than the shared git user,
 * since a host can serve each SSH account the repositories in its own home folder, while a store identity leaves both out; null when the remote names no network store.
 */
async function cloneKey(remote: any) {
  const identity = await storeIdentity(remote);
  if (!identity || identity.startsWith("file:")) return null;
  let port = "";
  if (/^(?:https?|ssh|git):\/\//i.test(remote)) {
    try {
      const parsed = new URL(remote);
      port = parsed.port === DEFAULT_PORTS[parsed.protocol] ? "" : parsed.port;
    } catch { /* storeIdentity already parsed it, so this never fails. */ }
  }
  const user = sshUser(remote);
  return `${identity}${port ? `\0port ${port}` : ""}${user && user !== SHARED_SSH_USER ? `\0user ${user}` : ""}`;
}

const byText = (left: any, right: any) => (left < right ? -1 : left > right ? 1 : 0);
const exists = (target: string) => stat(target).then(() => true, () => false);

// Git's reason without any URL in it, so no answer of a code route names a Git host.
const withoutUrls = (text: string) => text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/gi, "the repository's remote").replace(/\b[^\s@'"/]+@[A-Za-z0-9.-]+:[^\s'"]+/g, "the repository's remote");
// SSH says why it refused a sign-in on a line of its own, before Git's fatal: line, which then says only that it could not read from the remote.
const SSH_REFUSAL = /^(?:.*: )?((?:Permission denied|Too many authentication failures|Host key verification failed)\b.*)$/im;
const sshRefusal = (result: any) => SSH_REFUSAL.exec(String(result.stderr ?? "").replaceAll("\r", ""))?.[1].trim() ?? null;
// Git's own reason, with SSH's when SSH refused, naming the remote without any credential, as a settings save, an add, and the log give it.
function fullReason(result: any) {
  const reason = withoutCredentials(gitReason(result.stderr || `git exited with code ${result.code}`));
  const refusal = sshRefusal(result);
  return refusal && !reason.includes(refusal) ? `${reason} SSH said: ${refusal}` : reason;
}
const reasonOf = (result: any) => withoutUrls(fullReason(result));

// A folder below the repository's root as a code route names it, or null when it climbs out or is no plain relative path; "" is the root.
export function codeFolder(value: any) {
  const trimmed = String(value ?? "").replace(/^\/+|\/+$/g, "");
  if (trimmed === "") return "";
  if (/[\\\0]/.test(trimmed)) return null;
  return trimmed.split("/").some((segment) => segment === "" || segment === "." || segment === "..") ? null : trimmed;
}

/**
 * The registrations of a store folder that its clones follow, as workspaces' readRegistrations reads them, keeping only portable names:
 * remotes by name, and unreadable, the names whose registration could not be read now; null while the folder's repositories/ cannot be read.
 */
export async function readRegistrations(folder: string) {
  const read = await readStoreRegistrations(folder);
  if (!read) return null;
  for (const name of [...read.remotes.keys()]) if (!portableRepositoryName(name)) read.remotes.delete(name);
  for (const name of [...read.unreadable]) if (!portableRepositoryName(name)) read.unreadable.delete(name);
  return read;
}

// A code clone's remote comes from the store's registration, which any teammate can change, and it is fetched in the background,
// so no Git command of a code clone ever asks for a password: an empty GIT_ASKPASS ends Git's search for a prompt program before core.askPass and SSH_ASKPASS,
// with terminal prompts already off, SSH never asks, and Git Credential Manager runs without its dialogs; a credential helper that answers without asking still works.
// Git passes the -c settings and the environment on to the fetch that a blobless clone starts when a file is opened.
const NO_PROMPT_ENV = { GIT_ASKPASS: "", SSH_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", GCM_INTERACTIVE: "never" };
const NO_PROMPT_CONFIG = ["-c", "core.askPass=", "-c", "credential.interactive=false"];

// Git starts only the transports a network remote uses, and file for a person's own insteadOf that points a remote at a local mirror,
// so no remote a teammate registers, and no redirect, ever starts a remote helper such as git-remote-ext, git-remote-fd, or git-remote-ftp on this computer.
// Of those, a code clone uses only each one that the person's own policy allows, since GIT_ALLOW_PROTOCOL overrides every protocol.<name>.allow and protocol.allow:
// their own GIT_ALLOW_PROTOCOL when it is set, else protocol.<name>.allow, else protocol.allow, else Git's default, always for the network transports and user for file.
const TRANSPORTS = ["https", "http", "ssh", "git", "file"];
const DEFAULT_POLICY: Record<string, string> = { https: "always", http: "always", ssh: "always", git: "always", file: "user" };
// GIT_PROTOCOL_FROM_USER as Git reads a boolean, under which a user policy allows a transport: unset allows it, true, yes, and on in any letter case
// and a nonzero integer as strtoimax reads it with base 0 and an optional k, m, or g factor, such as 2, 0x1, 010, or 1k, allow it,
// and false, no, off, an empty value, zero, and any value that Git refuses as a boolean, such as abc, 1.0, or 2147483648, do not.
const fromUser = () => {
  const value = process.env.GIT_PROTOCOL_FROM_USER;
  if (value === undefined) return true;
  if (/^(?:true|yes|on)$/i.test(value)) return true;
  if (value === "" || /^(?:false|no|off)$/i.test(value)) return false;
  const number = /^[ \t\n\v\f\r]*([+-]?)(0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)([kKmMgG]?)$/.exec(value);
  if (!number) return false;
  const factor = { "": 1n, k: 1024n, m: 1024n ** 2n, g: 1024n ** 3n }[number[3].toLowerCase() as "" | "k" | "m" | "g"];
  const digits = number[2];
  const magnitude = /^0[xX]/.test(digits) ? BigInt(digits) : digits.length > 1 && digits[0] === "0" ? BigInt(`0o${digits.slice(1)}`) : BigInt(digits);
  // Git refuses a value outside an int, before or after its factor, as no boolean.
  if (magnitude * factor > 2147483647n) return false;
  return magnitude !== 0n;
};

/**
 * The GIT_ALLOW_PROTOCOL value of a code clone's Git commands: those of the https, http, ssh, git, and file transports that the person's own Git environment and configuration,
 * as Git reads them in folder, allow, read with one Git command that does not block the app, or null when the configuration cannot be read there, under which no transport is allowed.
 */
async function allowedTransports(folder: string): Promise<string | null> {
  const own = process.env.GIT_ALLOW_PROTOCOL;
  if (own !== undefined) return TRANSPORTS.filter((name) => own.split(":").includes(name)).join(":");
  const listed = await tracked(folder, runGit(folder, ["config", "-z", "--get-regexp", "^protocol\\."]));
  // git config answers 1 when no protocol setting is set.
  if (!listed.ok && listed.code !== 1) return null;
  const found: Record<string, string> = {};
  // Each entry is the key, a newline, and the value, and the last value of a key is the one Git uses.
  for (const entry of listed.ok ? listed.stdout.toString("utf8").split("\0").filter(Boolean) : []) {
    const at = entry.indexOf("\n");
    // A key without a value is no policy Git accepts, so it refuses the transport.
    if (at > 0) found[entry.slice(0, at)] = entry.slice(at + 1);
    else if (at < 0) found[entry] = "";
  }
  return TRANSPORTS.filter((name) => {
    // Git reads always, user, and never in any letter case and refuses the transport for any other value.
    const policy = (found[`protocol.${name}.allow`] ?? found["protocol.allow"] ?? DEFAULT_POLICY[name]).toLowerCase();
    return policy === "always" || (policy === "user" && fromUser());
  }).join(":");
}

// The transports that the latest clone or fetch read from the person's policy, which every other Git command of a code clone uses until the next clone or fetch reads it again;
// before any clone or fetch has read it, the first command reads it once for all, and a reading that failed allows no transport for its command and is not kept.
let latestTransports: Promise<string | null> | null = null;
// Read the person's policy now, at the start of a clone or fetch, so a policy they just made stricter holds for it.
async function readTransports(folder: string) {
  const read = allowedTransports(folder);
  latestTransports = read;
  const transports = await read;
  if (transports === null && latestTransports === read) latestTransports = null;
  return transports ?? "";
}
const transportsFor = (folder: string) => (latestTransports ? latestTransports.then((transports) => transports ?? "") : readTransports(folder));
const envOf = async (folder: string, extra: Record<string, string> = {}, transports?: string) => ({ ...NO_PROMPT_ENV, GIT_ALLOW_PROTOCOL: transports ?? await transportsFor(folder), ...extra });

// Git reads any value with <scheme>:// as a URL of that transport and starts git-remote-<scheme> for a scheme it does not know, and splits an scp form at its first ':',
// so a network remote of a code clone is only one of two forms, each of whose parts holds only characters that Git, ssh, curl, and the URL parser that names the clone read alike,
// and no other remote ever shares, starts, or takes over a clone:
// a URL <scheme>://[<user>[:<password>]@]<host>[:<port>]/<path> whose scheme is https, http, ssh, or git in lower case, as Git reads only those spellings as its own transports,
// with no user in a git URL, whose whole authority Git looks up as its host,
// or the scp form [<user>@]<host>:<path>, which holds no '://' and whose host is two or more characters, so Git splits it at its only ':'.
// A user or password is letters, digits, '.', '_', '~', '+', and '-', and the password of an https or http URL may also hold '=', as the checksum of a Bitbucket Cloud token does,
// since Git and curl send it to the host as spelled and the URL parser reads it back from its escape, while the host and path stay the same for all three; a host is letters, digits, dots, and hyphens starting with a letter or digit, a port is digits,
// and a path is those of a user and '/', none of whose segments is '.' or '..', which Git sends to the host as spelled while the URL parser removes them;
// so no '%', bracket, second '@', control character, whitespace, or character outside ASCII appears in a network remote.
const USER = "[A-Za-z0-9._~+-]+";
const HTTP_PASSWORD = "[A-Za-z0-9._~+=-]+";
const HOST = "[A-Za-z0-9][A-Za-z0-9.-]*";
const PATH = "[A-Za-z0-9._~+/-]+";
const URL_FORM = new RegExp(`^(?:https?://(?:${USER}(?::${HTTP_PASSWORD})?@)?|ssh://(?:${USER}(?::${USER})?@)?|git://)${HOST}(?::[0-9]+)?/(${PATH})$`);
const SCP_FORM = new RegExp(`^(?:${USER}@)?[A-Za-z0-9][A-Za-z0-9.-]+:(${PATH})$`);
const networkRemote = (remote: unknown): remote is string => {
  if (typeof remote !== "string") return false;
  const path = URL_FORM.exec(remote)?.[1] ?? (remote.includes("://") ? undefined : SCP_FORM.exec(remote)?.[1]);
  return path !== undefined && !path.split("/").some((segment) => segment === "." || segment === "..");
};

// Every Git command of a clone that has not ended yet, with the folder it runs in, so an app that closes waits for those in its own code folder,
// since Windows refuses to remove or rename a folder or a file that a running Git process holds.
const working = new Map<Promise<unknown>, string>();
function tracked<T>(folder: string, command: Promise<T>) {
  working.set(command, folder);
  const end = () => { working.delete(command); };
  command.then(end, end);
  return command;
}

// One Git command in a clone, with the sanitized store environment and timeout, and never a password prompt.
// A command that reads a blob may fetch it from the remote, so it says it connects, and its SSH command is the person's own in batch mode as a fetch's is.
// A clone or fetch passes the transports it read at its start, and every other command uses the latest reading.
const git = (folder: string, args: string[], { connects = false, input, transports }: any = {}) =>
  tracked(folder, envOf(folder, {}, transports).then((env) => runGit(folder, [...NO_PROMPT_CONFIG, ...args], { env, connects, ...(input !== undefined ? { input } : {}) })));
// A Git runner for a clone's branch reader, which streams a command's lines to line when the reader asks, so a listing it stops early is read no further,
// and writes input, when given, to Git's standard input.
const branchGit = (folder: string) => (args: string[], { line, maxRecord, input }: { line?: (line: string) => boolean; maxRecord?: number; input?: string } = {}) =>
  line ? tracked(folder, envOf(folder).then((env) => runGitLines(folder, [...NO_PROMPT_CONFIG, ...args], { env, take: line, ...(maxRecord ? { maxRecord } : {}), ...(input !== undefined ? { input } : {}) }))) : git(folder, args, { input });

// The branches of a clone, { name, commit } in code-point order of their names, as the branch reader sorts them.
async function branchesOf(folder: string) {
  const listed = await git(folder, ["for-each-ref", "--format=%(refname)%00%(objectname)", BRANCHES]);
  if (!listed.ok) return [];
  return listed.text.split("\n").filter(Boolean).map((line) => {
    const [ref, commit] = line.split("\0");
    return { name: ref.slice(BRANCHES.length), commit };
  }).sort((left, right) => byCodePoint(left.name, right.name));
}

// The entries of a tree-ish below a folder, read from trees alone: { path, type, blob } for each blob or tree directly in it.
async function treeEntries(folder: string, commit: string, below: any, { recursive = false }: any = {}) {
  const listed = await git(folder, ["ls-tree", "-z", ...(recursive ? ["-r"] : []), commit, ...(below ? ["--", `${below}/`] : [])]);
  if (!listed.ok) return [];
  return listed.stdout.toString("utf8").split("\0").filter(Boolean).flatMap((line) => {
    const tab = line.indexOf("\t");
    const [, type, object] = line.slice(0, tab).split(" ");
    if (type !== "blob" && type !== "tree") return [];
    return [{ path: line.slice(tab + 1), type: type === "tree" ? "folder" : "file", blob: type === "blob" ? object : null }];
  });
}

// The blob of a path at a commit, read from trees alone, or null when the commit holds no file there.
async function blobAt(folder: string, commit: string, file: any) {
  const listed = await git(folder, ["ls-tree", "-z", commit, "--", file]);
  if (!listed.ok) return null;
  const line = listed.stdout.toString("utf8").split("\0").find((item) => item.slice(item.indexOf("\t") + 1) === file);
  if (!line) return null;
  const [, type, object] = line.slice(0, line.indexOf("\t")).split(" ");
  return type === "blob" ? object : null;
}

// A blob's bytes, which a blobless clone fetches from its remote now, or null when it is over the size limit or cannot be read.
async function blobBytes(folder: string, blob: any) {
  const size = await git(folder, ["cat-file", "-s", blob], { connects: true });
  if (!size.ok || Number(size.text) > SOURCE_SIZE_LIMIT) return null;
  const read = await git(folder, ["cat-file", "blob", blob], { connects: true });
  return read.ok ? read.stdout : null;
}

// The Git commands of a clone's file reads, whose paths Git takes literally, so no pathspec magic in a requested path widens what a read names.
const literalGit = (folder: string, args: string[], { connects = false }: { connects?: boolean } = {}) =>
  tracked(folder, envOf(folder, { GIT_LITERAL_PATHSPECS: "1" }).then((env) => runGit(folder, [...NO_PROMPT_CONFIG, ...args], { env, connects })));
const isObject = (value: any) => typeof value === "string" && /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(value);
// The bytes of tree listings that the file reads of one clone keep, by commit and folder, which never change for a commit:
// a listing is about 220 bytes of memory for each entry, so a folder of 200000 entries, about 44 MB, is read but never kept, and the kept listings never exceed this bound however many commits a file is read at.
const LISTINGS_BYTES = 16 * 1024 * 1024;
// The bytes of components declarations, by blob and by commit, and of small answers, the blob of one path at one commit, whether a blob is shown, and a merge check,
// that the file reads of one clone keep; each small answer is a few hundred bytes at most, so each cache holds a few thousand of them.
const DECLARATIONS_BYTES = 4 * 1024 * 1024;
const SMALL_BYTES = 1024 * 1024;
// The estimated bytes of memory that a kept value holds.
const jsonBytes = (value: any) => 2 * (JSON.stringify(value)?.length ?? 4) + 64;
const listingBytes = (listed: { name: string }[]) => listed.reduce((sum, entry) => sum + 2 * entry.name.length + 220, 64);

/**
 * The file reads of one clone that the Code place's files, versions, and differences need, given commits and blobs that the clone's branch model names
 * and paths that codeFolder accepts: tree listings and blobs at a commit read from trees alone, and a blob's bytes, a difference, or a merge check fetched only for the opened path.
 * What it keeps is bounded by bytes, as LISTINGS_BYTES, DECLARATIONS_BYTES, and SMALL_BYTES state, and no text or difference is kept.
 * A Git read that fails, such as a lazy fetch of a blob while the remote is unreachable, throws ReadFailed rather than answering as if the clone held nothing there,
 * and no cache keeps it, so a later read runs Git again; run is the Git runner, which a test may replace.
 * Nothing is written outside a temporary folder that a merge check of a removed or absent side uses and deletes.
 */
export function cloneContents(folder: string, repository: string, { run = literalGit }: { run?: typeof literalGit } = {}) {
  const failed = (what: string) => new ReadFailed(`Prism could not read ${what} from its clone of ${repository} now, for example because its remote is unreachable for an object that the clone has not fetched yet, so it keeps no answer and reads again at the next request.`);
  const listings = byteCache<{ name: string; type: string; blob: string | null }[]>(LISTINGS_BYTES, listingBytes);
  const declarations = byteCache<any>(DECLARATIONS_BYTES, jsonBytes);
  const atCommits = byteCache<any>(DECLARATIONS_BYTES, jsonBytes);
  const blobs = byteCache<string | null>(SMALL_BYTES, jsonBytes);
  const shown = byteCache<any>(SMALL_BYTES, jsonBytes);
  const merges = byteCache<boolean | null>(SMALL_BYTES, jsonBytes);
  // The files and folders directly in a folder of a commit, "" for the root, as { name, type, blob }.
  async function entries(commit: string, below: string) {
    if (!isObject(commit)) return [];
    return listings.read(`${commit}\0${below}`, async () => {
      const listed = await run(folder, ["ls-tree", "-z", commit, ...(below ? ["--", `${below}/`] : [])]);
      if (!listed.ok) throw failed("a folder's entries");
      const prefix = below ? `${below}/` : "";
      return listed.stdout.toString("utf8").split("\0").filter(Boolean).flatMap((line) => {
        const tab = line.indexOf("\t");
        const [, type, object] = line.slice(0, tab).split(" ");
        const file = line.slice(tab + 1);
        if ((type !== "blob" && type !== "tree") || !file.startsWith(prefix) || file.slice(prefix.length).includes("/")) return [];
        return [{ name: file.slice(prefix.length), type: type === "tree" ? "folder" : "file", blob: type === "blob" ? object : null }];
      });
    });
  }
  // The blob of a file at a commit, or null where the commit holds no file there, read as that one path, so no read lists the folder that holds it.
  async function blobOf(commit: string | null, file: string) {
    if (!commit || !isObject(commit)) return null;
    return blobs.read(`${commit}\0${file}`, async () => {
      const listed = await run(folder, ["ls-tree", "-z", commit, "--", file]);
      if (!listed.ok) throw failed("a file's object");
      const line = listed.stdout.toString("utf8").split("\0").find((item) => item.slice(item.indexOf("\t") + 1) === file);
      if (!line) return null;
      const [, type, object] = line.slice(0, line.indexOf("\t")).split(" ");
      return type === "blob" && isObject(object) ? object : null;
    });
  }
  // A blob's text: { text, lines } for a shown file, { withheld: "binary" | "too_large" } for one the review app does not show, or null for a value that names no object.
  async function read(blob: string) {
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
  // Whether the review app shows a blob, kept by blob: { lines } for a shown file, { withheld } for one it does not show, or null for a value that names no object.
  async function shownOf(blob: string) {
    return shown.read(blob, () => read(blob).then((text) => (text === null ? null : "withheld" in text ? { withheld: text.withheld } : { lines: text.lines as number })));
  }
  // Git's difference of two blobs that the caller found shown as hunks { before: [from, count], after: [from, count], lines }, or null for a value that names no object:
  // when whole, with lines context lines, enough to cover every unchanged line, and each hunk's lines "+", "-", or " " and its text;
  // otherwise without context and with each hunk's lines empty. Nothing is kept.
  async function diff(before: string, after: string, { whole = false, lines = 0 }: { whole?: boolean; lines?: number } = {}): Promise<any[] | null> {
    if (!isObject(before) || !isObject(after)) return null;
    const listed = await run(folder, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--diff-algorithm=myers", `--unified=${whole ? lines : 0}`, before, after], { connects: true });
    if (!listed.ok) throw failed("a file's difference");
    const hunks: any[] = [];
    for (const line of listed.stdout.toString("utf8").split("\n")) {
      const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (head) hunks.push({ before: [Number(head[1]), head[2] === undefined ? 1 : Number(head[2])], after: [Number(head[3]), head[4] === undefined ? 1 : Number(head[4])], lines: [] });
      else if (whole && hunks.length && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" "))) hunks.at(-1).lines.push(line);
    }
    return hunks;
  }
  // Whether Git's three-way merge of a file conflicts, from the blobs of the merge base and of two sides, a null blob being a file absent there:
  // true or false, or null when a side is not shown. Blobs are merged in Git's object store,
  // and a merge with an absent side, or by a Git without merge-file --object-id, writes the three texts to a temporary folder that it deletes.
  async function conflicts(base: string | null, first: string | null, second: string | null) {
    return merges.read(`${base ?? ""}\0${first ?? ""}\0${second ?? ""}`, async () => {
      if (base && first && second) {
        const merged = await run(folder, ["merge-file", "-p", "-q", "--object-id", first, base, second], { connects: true });
        if (merged.ok) return false;
        if (merged.code > 0 && merged.code < 128) return true;
      }
      const texts = await Promise.all([first, base, second].map(async (blob) => (blob === null ? "" : (await read(blob))?.text ?? null)));
      if (texts.some((text) => typeof text !== "string")) return null;
      const temporary = await mkdtemp(path.join(os.tmpdir(), "prism-merge-"));
      try {
        const files = ["first", "base", "second"].map((name) => path.join(temporary, name));
        await Promise.all(files.map((file, index) => writeFile(file, texts[index] as string, { mode: 0o600 })));
        const merged = await run(temporary, ["merge-file", "-p", "-q", ...files]);
        if (merged.ok) return false;
        if (merged.code > 0 && merged.code < 128) return true;
        throw failed("a merge check");
      } finally {
        await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    });
  }
  // The components that a commit's configuration declares, its YAML file before .prism/workflow.md, as { declared: [{ name, folder }], file } with file false when the commit holds neither,
  // or null when it cannot be read or declares them wrongly.
  async function components(commit: string): Promise<{ declared: { name: string; folder: string }[]; file: boolean } | null> {
    return atCommits.read(commit, () => declaredAt(commit));
  }
  async function declaredAt(commit: string) {
    const yaml = await blobOf(commit, YAML_CONFIG_FILE);
    const file = yaml ? YAML_CONFIG_FILE : ".prism/workflow.md";
    const blob = yaml ?? await blobOf(commit, file);
    if (!blob) return { declared: [], file: false };
    return declarations.read(blob, async () => {
      const text = await read(blob);
      if (!text || !("text" in text)) return null;
      try { return { declared: readComponents(parseConfigFile(file, text.text as string)).declared.map((component: any) => ({ name: component.name, folder: component.folder })), file: true }; }
      catch (error) {
        if (error instanceof ComponentError || error instanceof ConfigError) return null;
        throw error;
      }
    });
  }
  return { repository, entries, blobOf, read, shownOf, diff, conflicts, components };
}

/**
 * The code content of one app folder: a clone of each repository that a listed workspace's store registers, and what the clones answer.
 * sync gives a workspace's registrations, and every change and fetch of one clone runs one at a time, on its own, so a clone that waits on its remote holds no other clone's change,
 * no change to the list of clones, and no answer about another repository; the clones and fetches of all clones take turns, CLONE_SLOTS at once, each turn bounded by the Git command timeout.
 * Prism keeps no saved choice: the list of clones is the registrations that sync last gave, and a restarted app finds its clones again in code/,
 * where sweep deletes each clone that no entry names once every listed workspace has followed its registrations.
 * Whenever any fetch or clone, whether a workspace's fetch or one that a Code request started, changes a clone's branch tips or default branch,
 * onTipsMoved is called once for each workspace with an entry for that clone, after the fetch has ended.
 */
export async function createCodeClones({ directory, onTipsMoved = () => {} }: { directory: string; onTipsMoved?: (workspace: any) => void }) {
  const codeDirectory = path.join(directory, CODE);
  // Each entry is { workspace, repository, remote, clone, state, message, fetchedAt }, with clone the folder name below code/, or null for a registration that lists no network remote or cannot be read,
  // and state preparing until its first clone ends, on after a clone or fetch that succeeded, and unreachable with message after one that failed, without a network remote,
  // or, marked unreadable, for a registration that could not be read when the repository had no entry.
  let entries: any[] = [];

  const queues = new Map();
  const serial = (key: any, action: any) => {
    const run = (queues.get(key) ?? Promise.resolve()).then(action);
    queues.set(key, run.catch(() => {}));
    return run;
  };
  // The turns of the clones' and fetches' Git commands against their remotes, at most CLONE_SLOTS at once, handed on in the order they were asked for.
  let inTurns = 0;
  const turnsWaiting: (() => void)[] = [];
  async function inTurn<T>(action: () => Promise<T>): Promise<T> {
    if (inTurns < CLONE_SLOTS) inTurns += 1;
    else await new Promise<void>((resolve) => turnsWaiting.push(resolve));
    try { return await action(); }
    finally {
      const next = turnsWaiting.shift();
      if (next) next();
      else inTurns -= 1;
    }
  }
  // How many first clones of each entry failed in a row and when the latest ended, so a workspace fetch tries it again only after a wait that doubles with each failure.
  const failedClones = new WeakMap<any, { count: number; at: number }>();
  const cloneDue = (entry: any) => {
    const failed = failedClones.get(entry);
    return !failed || Date.now() - failed.at >= Math.min(CLONE_RETRY_MS * 2 ** (failed.count - 1), CLONE_RETRY_MAX_MS);
  };
  // The commits that the branches of a clone hold, by clone folder and branch tips, so a page that asks about many commits lists the history once.
  const heldCommits = new Map();
  async function commitsOf(folder: string) {
    const tips = (await keptBranches(folder)).map((branch) => branch.commit).join(" ");
    const cached = heldCommits.get(folder);
    if (cached?.tips === tips) return cached.commits;
    // rev-list reads only commits the clone holds, so no question about a commit that no branch holds reaches the remote.
    const listed = await git(folder, ["rev-list", "--branches"]);
    const commits = listed.ok ? new Set(listed.text.split("\n").filter(Boolean)) : new Set();
    heldCommits.set(folder, { tips, commits });
    return commits;
  }
  const isCommit = (value: any) => typeof value === "string" && /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(value);
  const entryOf = (workspace: any, repository: string) => entries.find((entry) => entry.workspace === workspace && entry.repository === repository) ?? null;
  const noRemote = (repository: string) => `The store's registration of ${repository} lists no network remote, so Prism keeps no clone of its code.`;
  const unreadable = (repository: string) => `Prism cannot read the store's registration of ${repository} in repositories/${repository}.json, so it keeps no clone of its code.`;
  const folderOf = (entry: any) => path.join(codeDirectory, entry.clone);
  // Reads of the default branch's files, by clone folder and commit, so a link check lists a commit's tree once.
  const defaultFiles = new Map();
  // The branch readers that have given an answer, which a running fetch then answers from rather than starting a read.
  const answeredReaders = new WeakSet<object>();
  // The branch reader of each clone, by clone folder, which reads one set of tips at a time in the background and keeps its answer.
  const branchReaders = new Map<string, ReturnType<typeof createBranchReader>>();
  // The owners that the latest branches request of each clone named, by clone folder, so a fetch that moves the tips can start their read.
  const askedOwners = new Map<string, string[]>();
  // The file reads of each clone, by clone folder, with the tree listings and declarations they keep.
  const fileReads = new Map<string, ReturnType<typeof cloneContents>>();
  // When each entry's latest fetch started or ended, and the fetch that a Code request started because none ran within the fetch interval, kept apart from the entries.
  const attempts = new WeakMap<any, number>();
  const demanded = new WeakMap<any, { done: Promise<void>; started: number }>();
  // How many fetches or clones of each clone folder are under way, whichever entry or request started them.
  const fetching = new Map<string, number>();
  // The fetches and clones under way, which close waits for, and whether the app closed, after which no fetch starts.
  const refreshing = new Set<Promise<boolean>>();
  let closed = false;
  // The HEAD and branch tips of each clone folder as read since its latest fetch, clone, or removal ended, the only changes to a clone's refs, which all go through refresh and forget.
  // Every open Code page asks for its place and for each open folder at once, and each request reads the refs of every repository,
  // so between two fetches the requests share one read instead of each starting two Git processes per repository.
  // While a fetch runs, the refs read before it stand, since the fetch may be moving the tips one branch at a time and keeps every commit they name; a read without them asks Git and is not kept.
  const keptRefs = new Map<string, Promise<{ head: any; branches: { name: string; commit: string }[] }>>();
  const readRefs = async (folder: string) => ({ head: await git(folder, ["symbolic-ref", "--quiet", "HEAD"]), branches: await branchesOf(folder) });
  function refsOf(folder: string) {
    let kept = keptRefs.get(folder);
    if (!kept && fetching.has(path.basename(folder))) return readRefs(folder);
    if (!kept) {
      const read = readRefs(folder);
      kept = read;
      keptRefs.set(folder, read);
      // A read that failed, as for a clone being replaced, is not kept, so the next request asks Git again.
      read.then((refs) => { if (!refs.head.ok && keptRefs.get(folder) === read) keptRefs.delete(folder); }, () => { if (keptRefs.get(folder) === read) keptRefs.delete(folder); });
    }
    return kept;
  }
  // Copies, so no caller changes the kept branches of another.
  const headOf = async (folder: string) => (await refsOf(folder)).head;
  const keptBranches = async (folder: string) => (await refsOf(folder)).branches.map((branch) => ({ ...branch }));

  // Clone the remote into a temporary sibling that is renamed into place, so code/ never holds a partial clone, and a failed clone leaves no folder.
  async function cloneInto(entry: any) {
    await mkdir(codeDirectory, { recursive: true, mode: 0o700 });
    const temporary = path.join(codeDirectory, `.${entry.clone}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      const transports = await readTransports(codeDirectory);
      const cloneFrom = (remote: string) => git(codeDirectory, ["-c", "transfer.fsckObjects=true", "-c", "clone.defaultRemoteName=origin", "clone", "--bare", "--quiet", "--filter=blob:none", "--no-local", "--no-tags", "--", remote, temporary], { transports });
      let cloned = await cloneFrom(entry.remote);
      // The remote is tried as it is registered first, so a User of the person's SSH configuration for the host decides, and with the shared git user only when that sign-in is refused.
      // The clone keeps the remote that worked as its origin, so every later fetch, file read, and push uses it.
      const shared = withSharedUser(entry.remote);
      if (!cloned.ok && shared && /permission denied|authentication/i.test(cloned.stderr ?? "")) {
        await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        cloned = await cloneFrom(shared);
      }
      // An add shows Git's own reason, naming the remote without any credential, as a settings save does.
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

  // Fetch every branch of the remote, removing branches that left it, and point HEAD at the branch that the remote's HEAD names now.
  async function fetchInto(entry: any) {
    const folder = folderOf(entry);
    const transports = await readTransports(folder);
    const fetched = await git(folder, ["-c", "transfer.fsckObjects=true", "fetch", "--quiet", "--prune", "--no-tags", "origin"], { transports });
    // A settings save shows Git's own reason, naming the remote without any credential, where the Code place names no remote at all.
    if (!fetched.ok) return { ok: false, message: reasonOf(fetched), reason: fullReason(fetched) };
    const head = await git(folder, ["ls-remote", "--symref", "origin", "HEAD"], { transports });
    const named = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(head.ok ? head.text : "")?.[1];
    // HEAD is written only when the remote's HEAD moved, so a fetch never rewrites the file that a concurrent read of the clone opens, which Windows can refuse.
    if (named) {
      const current = await git(folder, ["symbolic-ref", "--quiet", "HEAD"]);
      if (!current.ok || current.text.trim() !== named) await git(folder, ["symbolic-ref", "HEAD", named]);
    }
    return { ok: true };
  }

  // The key of a clone's branch tips and default branch, "" while it has no clone.
  async function tipsOf(folder: string) {
    if (!(await exists(folder))) return "";
    const head = await git(folder, ["symbolic-ref", "--quiet", "HEAD"]);
    return tipsKeyOf(head.ok ? head.text.trim() : "", await branchesOf(folder));
  }

  // Log a clone or fetch that failed, once until its reason changes or one succeeds, since a remote that stays out of reach fails at every fetch.
  const loggedFailures = new WeakMap<any, string>();
  function logOutcome(entry: any, command: "clone" | "fetch", outcome: { ok: boolean; message?: string; reason?: string }, ms: number) {
    if (outcome.ok) { loggedFailures.delete(entry); return; }
    const reason = outcome.reason ?? outcome.message ?? "";
    if (loggedFailures.get(entry) === `${command} ${reason}`) return;
    loggedFailures.set(entry, `${command} ${reason}`);
    log.warn("code_fetch_failed", { repository: entry.repository, command, remote: remoteLabel(entry.remote), reason, ms });
  }

  // Bring one repository's clone up to date, cloning it when it is not there yet, and record whether its remote could be reached,
  // answering whether the fetch changed the clone's branch tips or default branch.
  function refresh(entry: any): Promise<boolean> {
    if (closed || !entry.clone) return Promise.resolve(false);
    attempts.set(entry, Date.now());
    const clone = entry.clone;
    fetching.set(clone, (fetching.get(clone) ?? 0) + 1);
    let moved = false;
    let after = "";
    const run = serial(entry.clone, async () => {
      const cloned = await exists(folderOf(entry));
      const before = await tipsOf(folderOf(entry));
      // A clone or fetch waits for its turn, and one whose turn comes after the app closed or its entry left runs no Git command against the remote.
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
      // A fetch that fails may still have moved some tips, so the tips are compared whatever its outcome.
      after = await tipsOf(folderOf(entry));
      moved = after !== before;
      if (!entries.includes(entry)) return moved;
      logOutcome(entry, cloned ? "fetch" : "clone", outcome, Date.now() - startedAt);
      if (outcome.ok) Object.assign(entry, { state: "on", message: null, reason: null, fetchedAt: new Date().toISOString() });
      else Object.assign(entry, { state: "unreachable", reason: (outcome as any).reason ?? null, message: cloned
        ? `Prism could not fetch the code of ${entry.repository}, so it shows what it fetched last: ${outcome.message}`
        : `Prism could not clone the code of ${entry.repository} and tries again at a later fetch: ${outcome.message}` });
      return moved;
    }).finally(() => {
      attempts.set(entry, Date.now());
      keptRefs.delete(folderOf(entry));
      if (fetching.get(clone) === 1) fetching.delete(clone);
      else fetching.set(clone, fetching.get(clone)! - 1);
      // The workspaces hear of moved tips once the fetch has ended, so a page that asks again reads the new tips rather than an answer held while the fetch ran.
      if (!moved) return;
      // No read starts while a fetch runs, and on a slow machine or remote the next fetch can start as soon as this one ends,
      // so the read of the new tips starts now, for the owners last asked, rather than waiting for a request that arrives between two fetches.
      const folder = folderOf(entry);
      const reader = branchReaders.get(folder);
      const owned = askedOwners.get(folder);
      if (!closed && after && !fetching.has(clone) && reader && owned) reader.answer(after, owned);
      for (const workspace of new Set(entries.filter((item) => item.clone === clone).map((item) => item.workspace))) {
        try { onTipsMoved(workspace); } catch { /* A listener's failure never fails the fetch. */ }
      }
    });
    refreshing.add(run);
    const end = () => { refreshing.delete(run); };
    run.then(end, end);
    return run;
  }

  // The deletions of clones that wait for a clone or fetch of the same clone to end, which close waits for.
  const removals = new Set<Promise<void>>();

  // Drop a repository's entry at once, and delete its clone once no other entry, of this workspace or another listed one, uses the same remote.
  function forget(entry: any) {
    entries = entries.filter((item) => item !== entry);
    if (entry.clone) removeUnnamed(entry.clone);
  }

  // Delete a clone folder that no entry names, after the clone or fetch of it under way ends, without anyone waiting on that end,
  // so a clone that waits on its remote holds no change to the list of clones; an entry that names the clone again before then keeps it.
  function removeUnnamed(clone: string) {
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
    }).catch(() => {});
    removals.add(removal);
    removal.finally(() => removals.delete(removal));
  }

  // A repository's code state: preparing until its first clone ends, which a registration that sync has not given yet is too,
  // on with its branches, or unreachable with Git's reason or the no-remote message and the branches of the clone it fetched last, none when it never cloned,
  // or with the message that Prism cannot read its registration alone.
  async function stateOf(entry: any) {
    if (!entry || entry.state === "preparing") return { state: "preparing" };
    // A registration that cannot be read names no clone, so its state is only why.
    if (entry.unreadable) return { state: "unreachable", message: entry.message };
    if (!entry.clone) return { state: "unreachable", message: entry.message, branches: [], fetchedAt: null };
    const branches = await exists(folderOf(entry)) ? await keptBranches(folderOf(entry)) : [];
    if (entry.state === "unreachable") return { state: "unreachable", message: entry.message, branches, fetchedAt: entry.fetchedAt };
    return { state: "on", branches, fetchedAt: entry.fetchedAt };
  }

  // The folder of a repository's clone while the clone exists, else null.
  async function cloneOf(workspace: any, repository: string) {
    const entry = entryOf(workspace, repository);
    return entry?.clone && await exists(folderOf(entry)) ? folderOf(entry) : null;
  }

  // The entry of one registration: its first network remote's clone, or none without one.
  async function entryFor(workspace: any, repository: string, remotes: string[]) {
    for (const remote of remotes) {
      if (!networkRemote(remote)) continue;
      const key = await cloneKey(remote).catch((): null => null);
      if (!key) continue;
      const clone = `${sha16(key)}.git`;
      // A clone that a run before a restart left in code/ has ended its first clone, so it answers from that clone until its next fetch ends.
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
    async sync(workspace: any, registrations: Map<string, string[]>, { keep = new Set<string>() }: { keep?: Set<string> } = {}) {
      const added = await serial(LIST, async () => {
        const fresh: any[] = [];
        for (const entry of entries.filter((item) => item.workspace === workspace)) {
          // A repository being added keeps its entry and clone until its registration is written or the add ends.
          if (!registrations.has(entry.repository) && !keep.has(entry.repository) && !entry.adding) forget(entry);
        }
        // A registration that cannot be read and has no entry, as after a restart or on a machine that never cloned it, is unreachable with why, never preparing.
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
      for (const entry of added) void refresh(entry).catch(() => {});
    },

    /**
     * Clone or fetch a repository's clone now and answer its code state, from the entry that sync gave it or, given remote, from that remote, as a registration that lists it first;
     * refused with registration_unreadable when its registration cannot be read and it had no entry before, and with no_remote when the repository has no network remote to clone. Turning code content off has no counterpart: Prism keeps every registered repository's clone.
     */
    async enable(workspace: any, repository: string, remote: string | null = null) {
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
    async add(workspace: any, repository: string, remote: string) {
      const entry = await serial(LIST, async () => {
        const found = entryOf(workspace, repository);
        const wanted = await entryFor(workspace, repository, [remote]);
        if (found && found.clone === wanted.clone) return Object.assign(found, { adding: true });
        if (found) forget(found);
        entries.push(Object.assign(wanted, { adding: true }));
        return wanted;
      });
      const settle = () => serial(LIST, async () => { delete entry.adding; });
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
      return { ok: false, reason, settle: async () => {} };
    },

    /** Drop every entry of a workspace that leaves the list, deleting each clone that no other listed workspace's entry names once a clone or fetch of it under way ends. */
    async dropWorkspace(workspace: any) {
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
        const names = await readdir(codeDirectory).catch((): string[] => []);
        for (const name of names) if (CLONE_NAME.test(name)) removeUnnamed(name);
      });
    },

    /** The code state of a repository of a workspace. */
    state: (workspace: any, repository: string) => stateOf(entryOf(workspace, repository)),

    /**
     * Fetch every clone of a workspace that no fetch or clone holds now, each on its own, so a clone that waits on its remote holds no other fetch and no fetch piles up behind it,
     * leaving out a first clone that failed until its wait to try again has passed,
     * answering once they ended whether any changed a clone's branch tips or default branch; each fetch's end also tells the workspace through onTipsMoved.
     */
    async fetchAll(workspace: any) {
      const changed = await Promise.all(entries.filter((item) => item.workspace === workspace && item.clone && !fetching.has(item.clone) && cloneDue(item)).map((entry) => refresh(entry)));
      return changed.some(Boolean);
    },

    /** The entries of a folder on every branch: { path, type, branches } sorted by path, branches { branch, blob } sorted by branch; null without a clone. */
    async tree(workspace: any, repository: string, folder: string) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const byPath = new Map();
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
    async file(workspace: any, repository: string, { branch = null, commit = null, path: file }: { branch?: string | null; commit?: string | null; path: any }) {
      const base = await cloneOf(workspace, repository);
      if (!base || typeof file !== "string" || codeFolder(file) === null || codeFolder(file) === "" || secretPath(file)) return null;
      const branches = await keptBranches(base);
      let at = null;
      if (branch !== null) at = branches.find((item) => item.name === branch)?.commit ?? null;
      // Only a commit on a branch of the clone is read, so no read asks the remote for a commit that no branch holds.
      else if (isCommit(commit) && (await commitsOf(base)).has(commit)) at = commit;
      if (at === null) return null;
      const blob = await blobAt(base, at, codeFolder(file));
      if (!blob) return null;
      // A binary or large file is held but not shown, which the answer says apart from a file the commit does not hold.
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
    async branches(workspace: any, repository: string, owned: Iterable<string> = [], { freshMs = null, waitMs = 0 }: { freshMs?: number | null; waitMs?: number } = {}) {
      const began = Date.now();
      const entry = entryOf(workspace, repository);
      if (!entry?.clone) return null;
      if (entry.state === "preparing") return { state: "preparing" };
      const folder = folderOf(entry);
      // A fetch waits while a read runs, since new tips would supersede it, and freshness counts from the end of the latest fetch, so a slow fetch is not followed by another at once.
      const fetchIfDue = () => {
        if (freshMs === null || demanded.has(entry) || fetching.has(entry.clone) || !cloneDue(entry) || branchReaders.get(folder)?.reading || Date.now() - (attempts.get(entry) ?? 0) <= freshMs) return;
        const started = Date.now();
        const done = refresh(entry).then(() => {}, () => {}).finally(() => demanded.delete(entry));
        demanded.set(entry, { done, started });
      };
      fetchIfDue();
      const asked = demanded.get(entry);
      if (asked) {
        let timer: NodeJS.Timeout | undefined;
        const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, asked.started + FETCH_WAIT_MS - Date.now())); });
        await Promise.race([asked.done, waited]);
        clearTimeout(timer);
      }
      if (!(await exists(folder))) return null;
      // While a fetch runs, the answer is for the tips Git holds now rather than those read before it.
      const { head, branches } = fetching.has(entry.clone) ? await readRefs(folder) : await refsOf(folder);
      const tipsKey = tipsKeyOf(head.ok ? head.text.trim() : "", branches);
      if (!branchReaders.has(folder)) branchReaders.set(folder, createBranchReader(branchGit(folder)));
      const reader = branchReaders.get(folder)!;
      const names = [...owned];
      askedOwners.set(folder, names);
      owned = names;
      // A running fetch may be moving the tips one branch at a time, so while it runs only an answer already read goes out, and no read starts for tips it may still move,
      // unless the reader has given no answer yet, as for a clone whose branches nobody asked for before this fetch, which reads the tips Git holds now rather than answering preparing until the fetch ends.
      if (fetching.has(entry.clone) && answeredReaders.has(reader)) return reader.ready(tipsKey, owned) ?? { state: "preparing" };
      let model = reader.answer(tipsKey, owned);
      const left = began + waitMs - Date.now();
      if (model === undefined && left > 0) {
        let timer: NodeJS.Timeout | undefined;
        const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, left); });
        await Promise.race([reader.idle(), waited]);
        clearTimeout(timer);
        model = reader.ready(tipsKey, owned);
      }
      // A read that ended while this request waited held back a fetch that may be due now, which starts while the ready answer goes out.
      if (model !== undefined) {
        answeredReaders.add(reader);
        fetchIfDue();
      }
      return model ?? { state: "preparing" };
    },

    /** The file reads of the repository's clone that the Code place's files, versions, and differences need, or null without a clone. */
    async contents(workspace: any, repository: string) {
      const folder = await cloneOf(workspace, repository);
      if (!folder) return null;
      if (!fileReads.has(folder)) fileReads.set(folder, cloneContents(folder, repository));
      return fileReads.get(folder)!;
    },

    /** Whether a branch of the repository's clone holds a commit: true or false, or null without a clone. */
    async reachable(workspace: any, repository: string, commit: string) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      return isCommit(commit) && (await commitsOf(base)).has(commit);
    },

    /**
     * Where a commit is in the clone: { defaultBranch, onDefault, branches, branchCount } with defaultBranch the branch the remote's HEAD names or null,
     * onDefault whether that branch holds the commit, and branches the first BRANCHES_SHOWN other branches by name that hold it, of branchCount in all;
     * or null without a clone or for a commit that no branch holds.
     */
    async branchesHolding(workspace: any, repository: string, commit: string) {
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
    async blobs(workspace: any, repository: string, commit: string, paths: string[]) {
      const base = await cloneOf(workspace, repository);
      if (!base || !isCommit(commit) || !(await commitsOf(base)).has(commit)) return null;
      const files = new Map((await treeEntries(base, commit, "", { recursive: true })).filter((entry) => entry.type === "file").map((entry) => [entry.path, entry.blob]));
      return new Map(paths.map((file: string) => [file, files.get(file) ?? null]));
    },

    /** A file read from the clone at the remote's default branch, as file reads one, or null where file answers null. */
    async defaultFile(workspace: any, repository: string, file: string) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const head = await headOf(base);
      if (!head.ok || !head.text.startsWith(BRANCHES)) return null;
      return this.file(workspace, repository, { branch: head.text.slice(BRANCHES.length), path: file });
    },

    /** The files of the remote's default branch that a link may open, as a Set of paths without secrets, or null without a clone or a default branch. */
    async defaultFiles(workspace: any, repository: string) {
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
    async settingsClone(workspace: any, repository: string) {
      const entry = entryOf(workspace, repository);
      if (!entry?.clone || !(await exists(folderOf(entry)))) return null;
      const folder = folderOf(entry);
      return {
        folder,
        fetch: async () => {
          await refresh(entry);
          return entry.state === "on" ? { ok: true, reason: null } : { ok: false, reason: entry.reason ?? entry.message };
        },
        exclusive: <T,>(action: () => Promise<T>): Promise<T> => serial(entry.clone, action).finally(() => {
          keptRefs.delete(folder);
          heldCommits.delete(folder);
        }),
        git: (args: string[], { cwd = null, connects = false, input }: { cwd?: string | null; connects?: boolean; input?: string } = {}) =>
          git(folder, [...(cwd ? ["-C", cwd] : []), ...args], { connects, ...(input !== undefined ? { input } : {}) })
      };
    },

    /** The components each branch's configuration declares, its .prism/workflow.yaml when the commit holds one, else its .prism/workflow.md: { components, problems }, or null without a clone. */
    async components(workspace: any, repository: string) {
      const base = await cloneOf(workspace, repository);
      if (!base) return null;
      const found = new Map();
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
        try { declaration = readComponents(parseConfigFile(file, bytes.toString("utf8"))); }
        catch (error) {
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
