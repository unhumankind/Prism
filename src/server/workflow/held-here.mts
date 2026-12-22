import { readFile } from "node:fs/promises";
import path from "node:path";
import { prepareDirectory, reviewAppDirectory } from "../review/review-app-discovery.mjs";
import { withFileLock, writeAtomically } from "./artifact-store.mjs";
import { parseStoreJson } from "./store-json.mjs";

// Which held replies this computer's person sent is kept in this computer's private review app folder, never read from the store's route, which any computer that shares the store can write,
// so a withdrawal pressed here continues only replies held here. The newest are kept last, at most HELD_HERE_KEPT.
const HELD_HERE_FILE = "held-replies.json";
const HELD_HERE_KEPT = 2000;
const heldHereFile = (env: NodeJS.ProcessEnv) => path.join(reviewAppDirectory(env), HELD_HERE_FILE);

async function readHeldHere(file: string): Promise<string[]> {
  try {
    const value = parseStoreJson(await readFile(file, "utf8"));
    return Array.isArray(value?.held) ? value.held.filter((item: any) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Records that this computer's person held the deliveries that these note-delivery targets name. */
export async function rememberHeldHere(targets: string[], env: NodeJS.ProcessEnv = process.env) {
  if (!targets.length) return;
  const file = heldHereFile(env);
  await prepareDirectory(path.dirname(file));
  await withFileLock(file, async () => {
    const kept = (await readHeldHere(file)).filter((item) => !targets.includes(item));
    await writeAtomically(file, `${JSON.stringify({ held: [...kept, ...targets].slice(-HELD_HERE_KEPT) })}\n`, { mode: 0o600 });
  });
}

/** Whether this computer's person held the delivery that a note-delivery target names. */
export async function heldHere(target: string, env: NodeJS.ProcessEnv = process.env) {
  return (await readHeldHere(heldHereFile(env))).includes(target);
}
