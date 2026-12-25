import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ADR, CONFORMING, GLOSSARY, PATHS, REQUIREMENT } from "./fixtures/artifact-formats.mjs";
import { STORE_PATHS } from "./fixtures/artifact-formats-store.mjs";
import { readRun, runFor, runStore, serve, stubHosts } from "./fixtures/format-migration-runs.mjs";
import { checkout, isolateGit, workspace } from "./fixtures/workspace-artifacts.mjs";

// Format migration runs of a store artifact that two checkouts of a workspace configure at different paths:
// the workspace glossary lives once in the store, so both checkouts find one run of it, and each reads, proposes, and applies that run with its own path.

const UNANCHORED = GLOSSARY.replace('<a id="attempt-timeout"></a>\n', "");
const glossaryAt = (file) => STORE_PATHS.map((line) => line.startsWith("- Glossary:") ? `- Glossary: ${file}` : line);
const decided = (status) => `${JSON.stringify({ status, acceptedVersion: null, approval: null, pending: [], closed: [], history: [] })}\n`;

async function storeFile(place, file, text) {
  await mkdir(path.dirname(path.join(place.store, file)), { recursive: true });
  await writeFile(path.join(place.store, file), text);
}

/** The run records in a store, as full paths. */
async function runRecords(store) {
  const found = [];
  const walk = async (folder) => {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (/^run-[0-9a-f]{16}\.json$/.test(entry.name)) found.push(file);
    }
  };
  await walk(store);
  return found;
}

/** A workspace store whose glossary breaks its format, with the checkouts api and web that configure the glossary at the given paths, each with its own Prism server. */
async function twoCheckouts(context, { api: apiGlossary, web: webGlossary }) {
  await isolateGit();
  const hosts = await stubHosts(context);
  const place = await workspace(context);
  const api = await checkout(place, "api", { paths: glossaryAt(apiGlossary) });
  const web = await checkout(place, "web", { paths: glossaryAt(webGlossary) });
  // The glossary's sources are decided workspace artifacts too, which both checkouts read.
  await storeFile(place, "artifacts/requirements/retries.md", REQUIREMENT);
  await storeFile(place, "artifact-status/requirements/retries.md/status.json", decided("Approved"));
  await storeFile(place, "artifacts/adrs/retries/total-retry-deadline.md", ADR);
  await storeFile(place, "artifact-status/adrs/retries/total-retry-deadline.md/status.json", decided("Accepted"));
  await storeFile(place, "artifacts/glossary.md", UNANCHORED);
  return { place, api: await serve(context, api, hosts), web: await serve(context, web, hosts) };
}

test("a store glossary that two checkouts configure at different paths has one run, which each checkout reads with its own path", async (context) => {
  const arc = "docs/arc42/12-glossary.md";
  const { place, api, web } = await twoCheckouts(context, { api: arc, web: PATHS.glossary });
  const run = await runFor(api, arc);
  assert.equal(await runFor(web, PATHS.glossary), run, "the other checkout finds the same run");
  assert.equal(await runFor(api, arc), run, "no second run starts after the other checkout's check");
  assert.equal((await runRecords(place.store)).length, 1, "the store holds one run of its glossary");
  assert.deepEqual((await readRun(web, run)).set.artifacts.map((artifact) => artifact.path), [PATHS.glossary], "the other checkout reads the run with its own path");
  assert.deepEqual((await readRun(api, run)).set.artifacts.map((artifact) => artifact.path), [arc]);
});

test("a proposal that one checkout makes with its own path applies from the other checkout with that checkout's path", async (context) => {
  // The other path lies in the same folder, so the glossary's relative source links name the same files from both checkouts.
  const terms = "docs/terms.md";
  const { place, api, web } = await twoCheckouts(context, { api: terms, web: PATHS.glossary });
  const run = await runFor(api, terms);
  assert.equal(await runFor(web, PATHS.glossary), run);
  const proposed = await web("propose_migration", { run, type: "glossary", source: PATHS.glossary, target: PATHS.glossary, content: GLOSSARY, summary: "Adds the anchor of the attempt timeout.", leftovers: [] });
  assert.equal(proposed.refused, false, proposed.text);
  const seen = await readRun(api, run);
  assert.deepEqual(seen.migrations.map((migration) => [migration.source.path, migration.target.path]), [[terms, terms]], "the checkout that started the run reads the proposal with its own path");
  const finished = await api("finish_migration_run", { run });
  assert.equal(finished.refused, false, finished.text);
  const after = await readRun(api, run);
  assert.equal(after.status, "applied", JSON.stringify(after.failure ?? after.set.artifacts.map((artifact) => artifact.outcome)));
  assert.equal(await readFile(path.join(place.store, "artifacts", "glossary.md"), "utf8"), GLOSSARY, "the store glossary holds the migrated text");
});

test("a proposal recorded before runs named store locations still applies", async (context) => {
  const unanchored = REQUIREMENT.replace('<a id="2"></a>\n', "");
  const { place, call } = await runStore(context, { ...CONFORMING, [PATHS.requirements]: unanchored });
  const run = await runFor(call, PATHS.requirements);
  const proposed = await call("propose_migration", { run, type: "requirements", source: PATHS.requirements, target: PATHS.requirements, content: REQUIREMENT, summary: "Adds the anchor of section 2.", leftovers: [] });
  assert.equal(proposed.refused, false, proposed.text);
  // An earlier Prism recorded each artifact by its path alone and digested the proposal with that path.
  const [file] = await runRecords(place.store);
  const unlocated = (value) => Array.isArray(value) ? value.map(unlocated) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "location").map(([key, item]) => [key, unlocated(item)])) : value;
  const record = unlocated(JSON.parse(await readFile(file, "utf8")));
  for (const migration of record.migrations) {
    const points = migration.points.map(({ id, settled, asked, ...detail }) => detail);
    const digested = JSON.stringify([migration.type, migration.source, migration.target, migration.separateSource, migration.content, migration.conflicts, migration.leftovers, points, migration.versions]);
    migration.digest = `sha256:${createHash("sha256").update(digested).digest("hex")}`;
  }
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`);
  const finished = await call("finish_migration_run", { run });
  assert.equal(finished.refused, false, finished.text);
  const after = await readRun(call, run);
  assert.equal(after.status, "applied", JSON.stringify(after.failure ?? after.set.artifacts.map((artifact) => artifact.outcome)));
});
