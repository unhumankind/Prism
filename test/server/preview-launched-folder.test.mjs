import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pluginCopy } from "./fixtures/plugin-release.mjs";
import { isolatedEnv } from "./fixtures/isolated-env.mjs";
import { removeLast } from "./fixtures/teardown.mjs";

// A process that a preview server launches may load the stable plugin of another harness, so it takes the stable app folder,
// from which a preview plugin derives its -preview folder again and a stable plugin keeps the stable one (preview-channel §4).

const CHANNEL = { schemaVersion: 1, channel: "preview", release: "0.49.0", pullRequest: 745, build: 1, version: "0.49.0-pr.745.1" };
const CHECKOUT = fileURLToPath(new URL("../../", import.meta.url));

// Prints what the plugin at the given root hands a launched process, and the app folder that plugin reads from that environment.
const PROBE = `
const [plugin, app] = process.argv.slice(1);
const load = (file) => import(new URL(file, plugin).href);
const { contextEnvironment } = await load("dist/server/review/personal-sessions.mjs");
const { migrationServerDefinition } = await load("dist/server/session/launch-hosts.mjs");
const { reviewAppDirectory } = await load("dist/server/review/review-app-discovery.mjs");
const context = { environment: {}, projectDir: null, pluginData: null, arguments: [] };
const handed = contextEnvironment(context, reviewAppDirectory(process.env)).PRISM_REVIEW_APP_DIR;
const migration = migrationServerDefinition({ run: "r", project: "p", launch: "l", env: process.env }).env.PRISM_REVIEW_APP_DIR;
process.stdout.write(JSON.stringify({ own: reviewAppDirectory(process.env), handed, migration, derived: reviewAppDirectory({ ...process.env, PRISM_REVIEW_APP_DIR: handed }) }));
`;

const probe = (plugin, env, app) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", PROBE, pathToFileURL(`${plugin}${path.sep}`).href, app], { env, encoding: "utf8" }));

test("§4: a preview server hands the processes it launches the stable app folder, so a stable plugin there never reaches the preview server", async (t) => {
  const plugin = await pluginCopy(t, CHANNEL.version);
  await writeFile(path.join(plugin, "channel.json"), `${JSON.stringify(CHANNEL, null, 2)}\n`);
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-preview-launch-")));
  removeLast(t, parent);
  const app = path.join(parent, "app");
  for (const named of [app, `${app}-preview`]) {
    const env = isolatedEnv({ PRISM_REVIEW_APP_DIR: named, PRISM_APART_DIR: path.join(parent, "apart") });
    const preview = probe(plugin, env, app);
    assert.equal(preview.own, `${app}-preview`, "the preview server runs in the preview folder");
    assert.equal(preview.handed, app, "a launched context takes the stable folder");
    assert.equal(preview.migration, app, "a launched run's Prism server takes the stable folder");
    assert.equal(preview.derived, `${app}-preview`, "a preview plugin derives its preview folder again from what it was handed");
    const stable = probe(CHECKOUT, { ...env, PRISM_REVIEW_APP_DIR: preview.handed }, app);
    assert.equal(stable.own, app, "a stable plugin started with what the preview handed keeps the stable folder");
    assert.equal(stable.handed, app, "a stable server hands its own folder as before");
  }
});
