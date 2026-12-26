import { rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { PACKAGE_FILE, facts } from "./server-home.mjs";

// A release package whose server runs as `source` in a server home, and only there, so the start in the copy itself is Prism's own.

/** Makes the plugin at `root` a release package of `release` whose server entry, once it runs from a server home, is the module `source`. */
export async function changedInHome(root, release, source) {
  const server = path.join(root, "dist", "server");
  await writeFile(path.join(root, PACKAGE_FILE), `${JSON.stringify(facts(release), null, 2)}\n`);
  await rename(path.join(server, "review-app.mjs"), path.join(server, "review-app-whole.mjs"));
  await writeFile(path.join(server, "review-app-changed.mjs"), source);
  await writeFile(path.join(server, "review-app.mjs"), `await import(import.meta.url.includes("/server-home/") ? "./review-app-changed.mjs" : "./review-app-whole.mjs");\n`);
}

/** A server that names its process id in `pidFile`, takes the app lock, ignores the request to stop, and never answers. */
export const hungServer = (pidFile) => `import { writeFile } from "node:fs/promises";
import { withFileLock } from "./workflow/artifact-store.mjs";
import { lockBase, reviewAppDirectory } from "./review/review-app-discovery.mjs";
process.on("SIGTERM", () => {});
await withFileLock(lockBase(reviewAppDirectory()), async () => {
  await writeFile(${JSON.stringify(pidFile)}, String(process.pid));
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}, undefined, { renew: true, abandonWhenUnrenewed: true, heartbeatMs: 5000, staleMs: 30000, timeoutMs: 1000 });
`;
