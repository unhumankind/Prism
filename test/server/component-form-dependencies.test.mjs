import assert from "node:assert/strict";
import test from "node:test";
import { isolateGit } from "./fixtures/workspace-view.mjs";
import { settingsWorkspace } from "./fixtures/workspace-settings.mjs";
import { API_FILES } from "./fixtures/dependent-api.mjs";

// Requirements: docs/requirements/component-dependencies.md §6, §10, §11.
// Contract: docs/plans/derived-component-dependencies/slice.md clauses 28 and 31; each test names the clauses it checks at the start of its title.
// The workspace window reads a repository's derived dependencies from Prism's clone at its default branch tip, and a save of components removes hand-written ones.

await isolateGit();

const REPOSITORIES = [{ name: "api", files: API_FILES }];

test("clause 28: the window's dependencies route answers each component's derived dependencies with their evidence, and names the code it could not read", async (context) => {
  const { prism, id } = await settingsWorkspace(context, { repositories: REPOSITORIES });
  const answer = await prism.get(`/w/${id}/api/component-dependencies?repository=api`);
  assert.equal(answer.status, 200, answer.body);
  const body = answer.json;
  assert.equal(body.repository, "api");
  assert.match(body.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(body.components.map((item) => item.component), ["api/api", "api/server", "api/signing", "api/docs"]);
  const server = body.components.find((item) => item.component === "api/server");
  assert.deepEqual(server.dependencies.map((item) => [item.dependsOn, item.evidence.map((evidence) => [evidence.kind, evidence.file, evidence.detail])]), [
    ["api/signing", [["manifest", "packages/server/package.json", "@api/signing"], ["runtime", "packages/server/main.ts", "/sign"]]]
  ]);
  assert.deepEqual(body.components.find((item) => item.component === "api/signing").dependencies, []);
  // No index of the repository's code is ready on this machine, so every component's code references are named as unread.
  assert.deepEqual(body.unreadCode.map((item) => item.component), ["api/api", "api/server", "api/signing", "api/docs"]);
  for (const item of body.unreadCode) assert.equal(typeof item.reason, "string");
  const unknown = await prism.get(`/w/${id}/api/component-dependencies?repository=nowhere`);
  assert.equal(unknown.status, 404, unknown.body);
});

test("clause 31: a save that changes a repository's components writes them without dependencies and removes every hand-written one", async (context) => {
  const { settings, save, remoteFile } = await settingsWorkspace(context, { repositories: REPOSITORIES });
  const api = (await settings()).repositories.find((entry) => entry.name === "api");
  const components = api.settings.find((setting) => setting.key === "components").value;
  for (const component of components) assert.equal(Object.hasOwn(component, "dependsOn"), false, JSON.stringify(component));
  const edited = [...components, { name: "db", folder: "db", testCommand: null }];
  const saved = await save({ repositories: [{ name: "api", revision: api.revision, settings: { components: edited } }] });
  assert.equal(saved.status, 200, saved.body);
  const text = remoteFile("api");
  const componentsSection = /^components:\n(?:[ \t]+.*\n?)*/m.exec(text)?.[0] ?? "";
  assert.match(componentsSection, /server:/, "the components section is read");
  assert.doesNotMatch(componentsSection, /dependsOn/);
  assert.match(text, /db:\n\s+folder: db/);
  assert.match(text, /runtimeDependencies:/, "recorded runtime dependencies are not the window's to remove");
});
