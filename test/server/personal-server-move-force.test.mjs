import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { control, hello, project, readDiscovery, stateFolder } from "./fixtures/personal-server.mjs";
import { gone, startAppFrom } from "./fixtures/plugin-release.mjs";
import { harnessHome } from "./fixtures/installed-releases.mjs";
import { changedInHome } from "./fixtures/hung-release.mjs";
import { settled } from "./fixtures/wait.mjs";

// A newer server that holds the lock, ignores the polite stop, and never answers is ended by force, and the stopping process still
// records why and starts the server of its own release.

const START = "0.0.1";
const NEWER = "0.0.2";
const STOPPING = "This Prism server is stopping.";
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; } };

// A server of the newer release that ignores SIGTERM, takes the app lock, marks the move arrived as a server that took the lock could, and
// then exits with `exitCode`, or with null runs on without ever answering; it writes its process id to `pidFile`.
const lockTaker = ({ exitCode, pidFile }) => `import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { withFileLock } from "./workflow/artifact-store.mjs";
import { lockBase, reviewAppDirectory } from "./review/review-app-discovery.mjs";
process.on("SIGTERM", () => {});
const directory = reviewAppDirectory();
await writeFile(${JSON.stringify(pidFile)}, String(process.pid));
await withFileLock(lockBase(directory), async () => {
  const file = path.join(directory, "release-move.json");
  const record = JSON.parse(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...record, arrived: true }));
  ${exitCode === null ? "setInterval(() => {}, 1000);\n  await new Promise(() => {});" : `process.exit(${exitCode});`}
}, undefined, { renew: true, abandonWhenUnrenewed: true, heartbeatMs: 5000, staleMs: 30000, timeoutMs: 1000 });
`;

async function served(context) {
  const folder = await stateFolder(context);
  const { root } = await project(context);
  const home = await harnessHome(context, "claude-code");
  const own = await home.install(START);
  const discovery = await startAppFrom(own, folder, home.env);
  return { folder, root, home, own, discovery };
}
const open = async (discovery, root) => {
  const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: root, projectDir: root }, { release: START }) });
  assert.equal(answer.status, 200, answer.raw);
  return answer.body.session;
};
const call = (discovery, session, id, root) => control(discovery, `/control/sessions/${session}/messages`, { method: "POST", body: { message: { jsonrpc: "2.0", id, method: "tools/call", params: { name: "list_reviewable_artifacts", arguments: { projectRoot: root } } } } });
const nextServer = (folder, pid, options) => settled(() => readDiscovery(folder.directory), (value) => value !== null && value.pid !== pid && value.handoff !== true && alive(value.pid), options);
const moveRecord = async (folder) => JSON.parse(await readFile(path.join(folder.directory, "release-move.json"), "utf8"));

// Starts a move to the installed newer release from a session's idle call, and answers the server that answers next.
async function moved(discovery, folder, root) {
  const session = await open(discovery, root);
  const refused = await call(discovery, session, 1, root);
  assert.deepEqual([refused.status, refused.body], [503, { message: STOPPING }]);
  return nextServer(folder, discovery.pid, { timeout: 60000 });
}

for (const inHome of [false, true]) test(`§3 a newer server ${inHome ? "of a release package that, only in the server home, hangs and" : "that"} ignores the polite stop is ended by force, and the release of the stop starts again`, async (context) => {
  const { folder, root, home, discovery } = await served(context);
  const newer = await home.install(NEWER);
  const pidFile = path.join(folder.parent, "taker.pid");
  const hung = lockTaker({ exitCode: null, pidFile });
  if (inHome) await changedInHome(newer, NEWER, hung);
  else await writeFile(path.join(newer, "dist", "server", "review-app.mjs"), hung);
  const next = await moved(discovery, folder, root);
  await gone(Number(await readFile(pidFile, "utf8")));
  assert.equal(next?.pluginVersion, START, "the stopping process starts its own release after it ended the newer server by force");
  const record = await moveRecord(folder);
  assert.deepEqual({ arrived: record.arrived, reason: record.reason }, { arrived: false, reason: "it did not answer within 30 seconds" });
});
