import http from "node:http";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pluginCopy } from "./plugin-release.mjs";
import { defer } from "./teardown.mjs";

// A stand-in for the release host: a local HTTP server that answers each request with the latest release it is given, as GitHub's
// releases/latest answers, and counts the requests, so a test sees whether and how often Prism looked up a release without the network.
// Prism takes it as its release source through PRISM_RELEASE_SOURCE, which it honors only for a loopback address.

/** The release one minor step after `release`, such as 0.44.0 after 0.43.2. */
export const nextRelease = (release) => {
  const [major, minor] = release.split(".").map(Number);
  return `${major}.${minor + 1}.0`;
};

/** A latest-release answer as the release host gives it. */
export const published = (release, { draft = false, prerelease = false } = {}) => ({ tag_name: `v${release}`, name: `v${release}`, draft, prerelease, published_at: "2026-12-08T08:19:33Z", assets: [] });

/**
 * Starts the stand-in: { url, env, requests(), set(answer), hold(), free() }. `answer` is { status, body } or a release body; hold() makes
 * the next requests wait until free(), so a test can see that nothing waits for the lookup.
 */
export async function releaseSource(context, answer = { status: 404, body: { message: "Not Found" } }) {
  let current = "status" in answer ? answer : { status: 200, body: answer };
  let count = 0;
  let held = null;
  const server = http.createServer(async (request, response) => {
    count += 1;
    if (held) await held.promise;
    response.writeHead(current.status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(current.body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  defer(context, () => new Promise((resolve) => { held?.resolve(); server.closeAllConnections?.(); server.close(() => resolve()); }));
  const url = `http://127.0.0.1:${server.address().port}/repos/RumyantsevMichael/Prism/releases/latest`;
  return {
    url,
    env: { PRISM_RELEASE_SOURCE: url },
    requests: () => count,
    set: (value) => { current = "status" in value ? value : { status: 200, body: value }; },
    hold: () => { let resolve; const promise = new Promise((done) => { resolve = done; }); held = { promise, resolve }; },
    free: () => { held?.resolve(); held = null; }
  };
}

/**
 * Puts a copy of the built plugin of `release` into a harness's plugin cache, as the harness installs it, under the harness folder
 * `folder`, and for Claude Code names it in the install record for the user scope. Returns the plugin's folder.
 */
export async function cachedPlugin(context, folder, release, { harness = "claude-code", hooks = {} } = {}) {
  const cache = path.join(folder, "plugins", "cache", "prism", "prism");
  await mkdir(cache, { recursive: true, mode: 0o755 });
  const copy = await pluginCopy(context, release, { hooks });
  const root = path.join(cache, release);
  await rm(root, { recursive: true, force: true });
  await rename(copy, root);
  if (harness === "codex") {
    await writeFile(path.join(folder, "config.toml"), '[plugins."prism@prism"]\nenabled = true\n').catch(() => {});
    return root;
  }
  const record = path.join(folder, "plugins", "installed_plugins.json");
  const value = await readFile(record, "utf8").then(JSON.parse, () => ({ version: 2, plugins: {} }));
  const at = new Date().toISOString();
  value.plugins["prism@prism"] = [{ scope: "user", installPath: root, version: release, installedAt: at, lastUpdated: at }];
  await writeFile(record, `${JSON.stringify(value, null, 2)}\n`);
  return root;
}

/** The record of the last lookup in Prism's application folder, or null. */
export const readCheck = (directory) => readFile(path.join(directory, "release-check.json"), "utf8").then(JSON.parse, () => null);

/** Writes the record of the last lookup, private as Prism writes it, into an application folder that may not exist yet. */
export async function writeCheck(directory, value) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(directory, "release-check.json"), `${JSON.stringify({ schemaVersion: 1, ...value })}\n`, { mode: 0o600 });
}

/** The record of the last update in Prism's application folder, or null. */
export const readUpdate = (directory) => readFile(path.join(directory, "release-update.json"), "utf8").then(JSON.parse, () => null);

/** Writes the record of the last update, private as Prism writes it, into an application folder that may not exist yet. */
export async function writeUpdate(directory, value) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(directory, "release-update.json"), `${JSON.stringify({ schemaVersion: 1, ...value })}\n`, { mode: 0o600 });
}

/** A UserPromptSubmit hook input of a session. */
export const promptInput = (session, cwd) => ({ hook_event_name: "UserPromptSubmit", session_id: session, prompt: "Continue.", cwd });

/** The context lines a hook's stdout adds, or [] when it adds none. */
export function contextLines(stdout) {
  const lines = [];
  for (const line of stdout.split("\n").filter(Boolean)) {
    let value;
    try { value = JSON.parse(line); } catch { continue; }
    const text = value?.hookSpecificOutput?.additionalContext;
    if (typeof text === "string") lines.push(...text.split("\n").filter(Boolean));
  }
  return lines;
}
