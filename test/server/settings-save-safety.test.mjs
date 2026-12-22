import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { git, isolateGit, sha16 } from "./fixtures/workspace-view.mjs";
import { API_CONFIG, settingsWorkspace } from "./fixtures/workspace-settings.mjs";

// A settings save changes only what the person changed: a Markdown section edit keeps every other byte, the configuration's bytes reach the commit
// with no attribute of the repository selecting a filter or a line-ending conversion, and a conversion whose project-wide values the store refuses pushes nothing.

await isolateGit();
const { plannedSave } = await import("../../dist/server/workflow/settings-writes.mjs");
const { saveRepositorySettings } = await import("../../dist/server/workflow/settings-clone.mjs");

const edited = async (markdown, settings) => (await plannedSave({ name: "web", address: null, yaml: null, markdown: Buffer.from(markdown), record: null, settings, convert: false })).files[0].content;

test("a Markdown section edit keeps the blank lines of every other section", async () => {
  const before = "# Workflow config\n\n## Product\n- Name: x\n\n\n\n## Verification\n- Run the tests.\n\n## Notes\n\n\n\n## Paths\n- ADRs: docs/adr/\n";
  assert.equal(await edited(before, { verification: "Run it twice." }), before.replace("- Run the tests.", "Run it twice."));
});

test("a Markdown section edit keeps a CRLF file's line endings", async () => {
  const before = "# Workflow config\r\n\r\n## Verification\r\n- Run the tests.\r\n\r\n## Paths\r\n- ADRs: docs/adr/\r\n";
  assert.equal(await edited(before, { verification: "Run it\ntwice." }), before.replace("- Run the tests.", "Run it\r\ntwice."));
  const components = await edited(before, { components: [{ name: "server", folder: "packages/server", testCommand: null }] });
  assert.equal(components, `${before}\r\n## Components\r\n- server: packages/server\r\n`);
});

test("a save stores the configuration's bytes with no filter, line-ending conversion, or Git LFS, and leaves no lfs folder in the clone", async (context) => {
  const marker = path.join(await mkdtemp(path.join(os.tmpdir(), "prism-settings-safety-")), "filter.log");
  context.after(() => rm(path.dirname(marker), { recursive: true, force: true }));
  const attributes = ".prism/workflow.yaml filter=lfs diff=lfs merge=lfs eol=crlf ident\n.prism/* filter=probe\n";
  const { where, save, repository, remoteFile } = await settingsWorkspace(context, { repositories: [
    { name: "api", files: { ".prism/workflow.yaml": API_CONFIG, ".gitattributes": attributes, "a.ts": "x\n" } }
  ] });
  const seen = await repository("api");
  // The person's own Git configuration names the filters and line-ending conversion that the repository's attributes select.
  git(os.tmpdir(), "config", "--global", "filter.probe.smudge", `sh -c 'echo smudge >> ${marker}; cat'`);
  git(os.tmpdir(), "config", "--global", "filter.probe.clean", `sh -c 'echo clean >> ${marker}; cat'`);
  git(os.tmpdir(), "config", "--global", "filter.lfs.clean", `sh -c 'echo lfs-clean >> ${marker}; echo pointer'`);
  git(os.tmpdir(), "config", "--global", "filter.lfs.smudge", `sh -c 'echo lfs-smudge >> ${marker}; cat'`);
  git(os.tmpdir(), "config", "--global", "filter.lfs.required", "true");
  git(os.tmpdir(), "config", "--global", "core.autocrlf", "true");
  context.after(() => {
    for (const key of ["filter.probe.smudge", "filter.probe.clean", "filter.lfs.clean", "filter.lfs.smudge", "filter.lfs.required", "core.autocrlf"]) git(os.tmpdir(), "config", "--global", "--unset", key);
  });
  const answer = await save({ repositories: [{ name: "api", revision: seen.revision, settings: { verification: "Changed.\n" } }] });
  assert.equal(answer.status, 200, answer.body);
  assert.equal(answer.json.save.repositories[0].outcome, "saved", answer.body);
  assert.equal(existsSync(marker) ? await readFile(marker, "utf8") : "", "", "no filter command ran");
  const pushed = remoteFile("api");
  assert.match(pushed, /^schemaVersion: 1/);
  assert.match(pushed, /verification: "Changed.\\n"/);
  assert.doesNotMatch(pushed, /\r|pointer|\$Id/);
  const clone = path.join(where.app, "code", `${sha16("github.com/acme/api")}.git`);
  assert.equal((await readdir(clone)).includes("lfs"), false, "the clone keeps no lfs folder");
});

// A bare remote holding .prism/workflow.md, a bare clone of it, and the clone as saveRepositorySettings takes it.
async function markdownClone(context, markdown) {
  const parent = await mkdtemp(path.join(os.tmpdir(), "prism-settings-safety-"));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const work = path.join(parent, "work");
  const remote = path.join(parent, "remote.git");
  const folder = path.join(parent, "clone.git");
  git(parent, "init", "--quiet", "--initial-branch=main", work);
  await writeFile(path.join(work, "README.md"), "x\n");
  spawnSync("mkdir", ["-p", path.join(work, ".prism")]);
  await writeFile(path.join(work, ".prism", "workflow.md"), markdown);
  git(work, "add", "--all");
  git(work, "commit", "--quiet", "-m", "start");
  git(parent, "clone", "--quiet", "--bare", work, remote);
  git(parent, "clone", "--quiet", "--bare", remote, folder);
  git(folder, "config", "remote.origin.fetch", "+refs/heads/*:refs/heads/*");
  const run = (args, { cwd = null, input } = {}) => {
    const done = spawnSync("git", [...(cwd ? ["-C", cwd] : []), ...args], { cwd: folder, input, maxBuffer: 1 << 26 });
    const stdout = done.stdout ?? Buffer.alloc(0);
    return { ok: done.status === 0, code: done.status, stdout, text: stdout.toString("utf8").trim(), stderr: String(done.stderr ?? "") };
  };
  const clone = {
    folder,
    fetch: async () => { const done = run(["fetch", "--quiet", "origin"]); return { ok: done.ok, reason: done.ok ? null : done.stderr }; },
    exclusive: (action) => action(),
    git: async (args, options) => run(args, options)
  };
  return { parent, remote, clone };
}

test("a conversion whose project-wide values the store refuses pushes nothing and says why", async (context) => {
  const markdown = "# Workflow config\n\n## Product\n- Name: Exports\n\n## Workspace\n- Store: https://github.com/acme/state.git\n- Repository: web\n\n## Verification\n- Run it.\n";
  const { parent, remote, clone } = await markdownClone(context, markdown);
  const before = git(remote, "rev-parse", "refs/heads/main");
  const { createHash } = await import("node:crypto");
  const revision = `sha256:${createHash("sha256").update(markdown).digest("hex")}`;
  const offered = [];
  const result = await saveRepositorySettings({
    clone,
    change: { name: "web", revision, settings: {}, convert: true, push: "default" },
    address: "https://github.com/acme/state.git",
    record: null,
    current: async () => null,
    writeStore: async (changes) => { offered.push(...changes); throw new Error("The store refused the write."); },
    directory: parent
  });
  assert.ok(offered.some((item) => item.key === "project.product.name" && item.value === "Exports"), JSON.stringify(offered));
  assert.equal(result.outcome, "push_failed");
  assert.match(result.reason, /store/);
  assert.match(result.reason, /The store refused the write\./);
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), before, "the default branch keeps the Markdown file and its values");
});

test("a conversion pushes only after the store took its project-wide values", async (context) => {
  const markdown = "# Workflow config\n\n## Product\n- Name: Exports\n\n## Workspace\n- Store: https://github.com/acme/state.git\n- Repository: web\n\n## Verification\n- Run it.\n";
  const { parent, remote, clone } = await markdownClone(context, markdown);
  const before = git(remote, "rev-parse", "refs/heads/main");
  const { createHash } = await import("node:crypto");
  const revision = `sha256:${createHash("sha256").update(markdown).digest("hex")}`;
  const heads = [];
  const result = await saveRepositorySettings({
    clone,
    change: { name: "web", revision, settings: {}, convert: true, push: "default" },
    address: "https://github.com/acme/state.git",
    record: null,
    current: async () => null,
    writeStore: async () => { heads.push(git(remote, "rev-parse", "refs/heads/main")); },
    directory: parent
  });
  assert.equal(result.outcome, "saved", JSON.stringify(result));
  assert.deepEqual(heads, [before], "the store write ran once, before the push");
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), result.commit);
  assert.match(git(remote, "ls-tree", "--name-only", "-r", "refs/heads/main"), /\.prism\/workflow\.yaml/);
});
