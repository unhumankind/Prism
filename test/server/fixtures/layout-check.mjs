import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT } from "./review-demo.mjs";
import { removeLast } from "./teardown.mjs";

// The layout check of every page takes minutes, so two test files each check half of the pages, and the shards balance them like any other files.
// A half drives one browser and one page at a time, as other browser test files do, because the runner's test concurrency counts files:
// a file that checks several pages at once slows the browser tests that run beside it past their own bounds.
// The dark theme changes only colors, which the tokens test holds, so the light theme's layout is the dark theme's too, and the contrast tests check the dark colors.
export const LAYOUT_CHECK_PARTS = 2;
const VIEWPORTS = ["phone", "laptop"];
const VIEWPORT_MS = process.platform === "win32" ? 445000 : 295000;
/** How long the test of one part may take. */
export const LAYOUT_CHECK_MS = VIEWPORTS.length * VIEWPORT_MS + 10000;

const run = promisify(execFile);

// The status bar shows the index item, which the check opens as the index panel, only on a platform with a published native runtime.
// The check's review servers read a manifest that publishes one for this platform whose bundle nothing can download, so the item shows
// "Not indexed" as on a supported machine without an index, and no build or download starts.
async function publishedManifest(context) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-layout-manifest-"));
  removeLast(context, folder);
  const manifest = JSON.parse(await readFile(path.join(ROOT, "test/server/fixtures/native-manifest-unavailable.json"), "utf8"));
  manifest.bundles[`${process.platform}-${process.arch}`] = { url: "https://127.0.0.1:9/prism-native-unavailable.tar.gz", bytes: 1, sha256: "0".repeat(64), unpackedBytes: 1 };
  const file = path.join(folder, "native-manifest.json");
  await writeFile(file, JSON.stringify(manifest));
  return file;
}

/** Runs one part of the layout check in the light theme, a viewport after the other, and answers `{ viewport, signal, code, stdout }` for each. */
export async function layoutCheckPart(context, part) {
  const env = { ...process.env, PRISM_NATIVE_ASSET_MANIFEST: await publishedManifest(context) };
  const results = [];
  for (const viewport of VIEWPORTS) {
    const args = [path.join(ROOT, "scripts/review-demo/layout-check.mjs"), "--viewports", viewport, "--themes", "light", "--part", `${part}/${LAYOUT_CHECK_PARTS}`];
    const result = await run(process.execPath, args, { env, maxBuffer: 16 * 1024 * 1024, timeout: VIEWPORT_MS }).catch((error) => error);
    results.push({ viewport, signal: result.signal ?? null, code: result.code ?? 0, stdout: result.stdout });
  }
  return results;
}
