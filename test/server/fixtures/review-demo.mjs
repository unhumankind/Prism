// Non-browser review demo and server helpers shared across HTTP/API tests and browser tests.
import "./no-host-path.mjs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copySeededProject } from "../../../scripts/review-demo/seed-cache.mjs";
import { defer, removeLast } from "./teardown.mjs";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

async function temporary(context, prefix) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  // A Git command that the review server started for a page may still be ending in the folder, which Windows reports as busy for a moment.
  removeLast(context, directory);
  return directory;
}

// The review app folder holds the stored preferences, so every test gets its own before any server starts.
export async function useAppDirectory(context) {
  const directory = await temporary(context, "prism-kit-app-");
  const previous = process.env.PRISM_REVIEW_APP_DIR;
  process.env.PRISM_REVIEW_APP_DIR = directory;
  defer(context, () => {
    if (previous === undefined) delete process.env.PRISM_REVIEW_APP_DIR;
    else process.env.PRISM_REVIEW_APP_DIR = previous;
  });
  return directory;
}

// The conservation store reads its location when its module loads, so private data is set before the review server's import.
async function reviewServer() {
  if (!process.env.PLUGIN_DATA) process.env.PLUGIN_DATA = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-kit-data-")));
  delete process.env.CLAUDE_PLUGIN_DATA;
  return import("../../../dist/server/review/review-server.mjs");
}

/** A demo project built by the review demo seed, with initiatives, slices, documents, records, and gates. */
export async function demoProject(context, seed = "seed.mjs") {
  const parent = await temporary(context, "prism-kit-demo-");
  return copySeededProject(seed, parent, { appDir: process.env.PRISM_REVIEW_APP_DIR ?? null });
}

/** Edits a JSON file of a project in place. */
export async function editJson(root, relative, edit) {
  const file = path.join(root, relative);
  const value = JSON.parse(await readFile(file, "utf8"));
  const changed = edit(value) ?? value;
  await writeFile(file, `${JSON.stringify(changed, null, 2)}\n`);
}

export async function writeText(root, relative, text) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

/** Starts a review server for a project and returns its base URL without a trailing slash; the server closes after the test. */
export async function serveProject(context, projectRoot, { openBrowser = async () => false } = {}) {
  const { startReviewServer } = await reviewServer();
  const review = await startReviewServer({ projectRoot, openBrowser });
  let closed = false;
  const close = async () => {
    if (!closed) {
      closed = true;
      await review.close();
    }
  };
  defer(context, close);
  return { base: review.baseUrl.replace(/\/$/, ""), close };
}

/**
 * Starts a review server for a project and returns the URL of `ref` as Prism opens it, with the one-time write grant in its fragment,
 * so the first page that loads it can make changes; a plain review URL only reads.
 */
export async function writableReviewUrl(context, projectRoot, ref) {
  const { startReviewServer } = await reviewServer();
  const opened = [];
  const review = await startReviewServer({ projectRoot, openBrowser: async (url) => { opened.push(url); return true; } });
  defer(context, () => review.close());
  await review.open([ref]);
  return opened.at(-1);
}

export function reviewUrl(base, ref) {
  return `${base}/review?artifact=${encodeURIComponent(ref)}`;
}

const HARNESSES = { "Claude Code": "claude-code", Codex: "codex", Antigravity: "antigravity" };
/**
 * Writes a claim record for a slice of a project, as a Prism server writes one: live for `minutesLeft`, or lapsed `minutesLeft` minutes ago when it is negative.
 * A host of Claude Code or Codex is written as the harness identifier this release records, and any other host as the host an earlier release wrote from its client's name.
 * Write it before the project's review server starts, since the server caches what it read.
 */
export async function writeClaim(projectRoot, initiative, slug, { label = "Claude on build-2", host = null, model = null, session = null, holder = null, activity = "implementation", minutesLeft = 41, minutesClaimed = 20 } = {}) {
  const now = Date.now();
  const at = (minutes) => new Date(now + minutes * 60000).toISOString();
  const claim = { schemaVersion: 1, slug, holder: holder ?? `session-${slug.replace(/[^a-z0-9]/g, "").padEnd(16, "0").slice(0, 16)}`, label, ...(host ? (Object.hasOwn(HARNESSES, host) ? { harness: HARNESSES[host] } : { host }) : {}), ...(model ? { model } : {}), ...(session ? { session } : {}), activity, claimedAt: at(-minutesClaimed), renewedAt: at(minutesLeft - 30), expiresAt: at(minutesLeft), nonce: "0123456789abcdef01234567" };
  const folder = path.join(projectRoot, ".prism", "initiatives", initiative, "claims");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${slug}.json`), `${JSON.stringify(claim, null, 2)}\n`);
  return claim;
}
