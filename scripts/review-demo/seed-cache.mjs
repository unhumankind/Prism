// Shared template cache for review demo seeds, so test files in the same shard reuse one seeded copy on disk instead of running seed.mjs per process.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./project.mjs";

const templates = new Map();
const LOCK_STALE_MS = 5 * 60 * 1000;
const LOCK_WAIT_MS = 180 * 1000;

function runSeed(seed, template, env) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [path.join(ROOT, "scripts/review-demo", seed), path.join(template, "project")], { env }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

/** Copies `from` to `to` and rewrites every `[before, after]` path pair in its text files, in plain and JSON-escaped spelling. */
export async function copyNamed(from, to, names) {
  await cp(from, to, { recursive: true });
  const files = (await readdir(to, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && !entry.parentPath.split(path.sep).includes(".git"));
  for (const entry of files) {
    const file = path.join(entry.parentPath, entry.name);
    const text = await readFile(file, "utf8");
    let changed = text;
    for (const [before, after] of names) changed = changed.split(before).join(after).split(JSON.stringify(before).slice(1, -1)).join(JSON.stringify(after).slice(1, -1));
    if (changed !== text) await writeFile(file, changed);
  }
}

async function readReady(readyFile, entryDir) {
  try {
    const recordedRoot = (await readFile(readyFile, "utf8")).trim();
    if (recordedRoot) return { template: entryDir, recordedRoot };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return null;
}

function isProcessDead(pidText) {
  if (!/^\d+$/.test(pidText)) return false;
  const pid = Number(pidText);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

async function seedUncached(seed) {
  const parent = mkdtempSync(path.join(os.tmpdir(), "prism-kit-template-"));
  process.once("exit", () => rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const template = realpathSync(parent);
  mkdirSync(path.join(template, "app"));
  const env = { ...process.env, PLUGIN_DATA: path.join(template, "data"), PRISM_REVIEW_APP_DIR: path.join(template, "app") };
  await runSeed(seed, template, env);
  return { template, recordedRoot: template };
}

async function seedCached(seed, cacheDir) {
  const resolvedCache = path.resolve(cacheDir);
  const key = seed.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const entry = path.join(resolvedCache, key);
  const ready = path.join(entry, ".ready");
  const lock = path.join(resolvedCache, `${key}.lock`);

  const initial = await readReady(ready, entry);
  if (initial) return initial;

  await mkdir(resolvedCache, { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    let acquired = false;
    try {
      const handle = await open(lock, "wx");
      try {
        await handle.writeFile(`${process.pid}\n`);
      } finally {
        await handle.close();
      }
      acquired = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }

    if (!acquired) {
      const existing = await readReady(ready, entry);
      if (existing) return existing;
      try {
        const info = await stat(lock);
        const pidText = (await readFile(lock, "utf8")).trim();
        if (isProcessDead(pidText) || Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await rm(lock, { force: true });
          continue;
        }
      } catch (error) {
        if (error.code === "ENOENT") continue;
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for cached review demo seed ${seed}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }

    try {
      const existing = await readReady(ready, entry);
      if (existing) return existing;
      const tmp = path.join(resolvedCache, `${key}.tmp-${process.pid}-${Date.now()}`);
      await mkdir(tmp, { recursive: true });
      const recordedRoot = realpathSync(tmp);
      try {
        await mkdir(path.join(recordedRoot, "app"), { recursive: true });
        const env = { ...process.env, PLUGIN_DATA: path.join(recordedRoot, "data"), PRISM_REVIEW_APP_DIR: path.join(recordedRoot, "app") };
        await runSeed(seed, recordedRoot, env);
        await writeFile(path.join(recordedRoot, ".ready"), `${recordedRoot}\n`);
        try {
          await rename(recordedRoot, entry);
        } catch (error) {
          if (error.code !== "EEXIST" && error.code !== "ENOTEMPTY" && error.code !== "EPERM") throw error;
          const raced = await readReady(ready, entry);
          if (raced) {
            await rm(recordedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
            return raced;
          }
          await rm(entry, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          await rename(recordedRoot, entry);
        }
        return { template: entry, recordedRoot };
      } catch (error) {
        await rm(recordedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        throw error;
      }
    } finally {
      await rm(lock, { force: true });
    }
  }
}

/** Seeds `seed` once (per process, or per `cacheDir` across processes when set) and returns `{ template, recordedRoot }`. */
export function seedTemplate(seed, { cacheDir = process.env.PRISM_TEST_SEED_CACHE } = {}) {
  const normalized = cacheDir ? path.resolve(cacheDir) : "";
  const cacheKey = `${normalized}\0${seed}`;
  if (!templates.has(cacheKey)) {
    const promise = (normalized ? seedCached(seed, normalized) : seedUncached(seed)).catch((error) => {
      templates.delete(cacheKey);
      throw error;
    });
    templates.set(cacheKey, promise);
  }
  return templates.get(cacheKey);
}

/** Copies a seeded demo template into `destinationParent` and rewrites embedded paths; returns the copied project directory. */
export async function copySeededProject(seed, destinationParent, { appDir = null, cacheDir = process.env.PRISM_TEST_SEED_CACHE } = {}) {
  const { template, recordedRoot } = await seedTemplate(seed, { cacheDir });
  const names = [[recordedRoot, destinationParent], ...(appDir ? [[path.join(recordedRoot, "app"), appDir]] : [])].sort((left, right) => right[0].length - left[0].length);
  for (const folder of ["project", "project-data", "data"]) {
    if (existsSync(path.join(template, folder))) await copyNamed(path.join(template, folder), path.join(destinationParent, folder), names);
  }
  if (appDir && existsSync(path.join(template, "app"))) await copyNamed(path.join(template, "app"), appDir, names);
  return path.join(destinationParent, "project");
}
