// A repository of the workspace window whose components depend on each other through a package manifest and a recorded runtime call,
// and whose configuration still lists a hand-written dependency, for the acceptance tests of component-dependencies.md §6, §10, and §11.

export const DEPENDENT_API = [
  "schemaVersion: 1",
  "repository: api",
  "store: https://example.invalid/store.git",
  "components:",
  "  server:",
  "    folder: packages/server",
  "    dependsOn: [signing]",
  "  signing:",
  "    folder: packages/signing",
  "  docs:",
  "    folder: handbook",
  "runtimeDependencies:",
  "  - component: server",
  "    dependsOn: signing",
  "    file: packages/server/main.ts",
  "    evidence: \"/sign\"",
  ""
].join("\n");
export const API_FILES = {
  ".prism/workflow.yaml": DEPENDENT_API,
  "packages/server/package.json": `${JSON.stringify({ name: "@api/server", dependencies: { "@api/signing": "*" } })}\n`,
  "packages/server/main.ts": "export const main = () => fetch(\"/sign\");\n",
  "packages/signing/package.json": `${JSON.stringify({ name: "@api/signing" })}\n`,
  "packages/signing/sign.ts": "export const sign = 1;\n",
  "handbook/guide.md": "# Guide\n"
};
