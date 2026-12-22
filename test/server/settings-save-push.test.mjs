import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { git, isolateGit, sha16 } from "./fixtures/workspace-view.mjs";
import { API_CONFIG, WEB_MARKDOWN, settingsWorkspace, teammatePush } from "./fixtures/workspace-settings.mjs";

// Requirements: docs/requirements/project-settings.md §21, §22, §23; docs/requirements/review-app-actions.md §19.
// Contract: docs/plans/workspace-management/project-settings-screen/slice.md clauses 23 to 27 and 29; each test names the clauses it checks at the start of its title.
// A save commits each repository's settings in a temporary worktree of Prism's own clone and pushes them to the default branch, or to a new branch when the person asks.

await isolateGit();

const revision = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const cloneOf = (where, name) => path.join(where.app, "code", `${sha16(`github.com/acme/${name}`)}.git`);
const outcomeOf = (answer, name) => {
  assert.equal(answer.status, 200, answer.body);
  return answer.json.save.repositories.find((entry) => entry.name === name);
};

test("clause 23: a configuration that changed on the default branch since the read is not written and answers its current entry", async (context) => {
  const { where, remotes, save, repository, remoteFile } = await settingsWorkspace(context);
  const seen = await repository("api");
  const theirs = API_CONFIG.replace("Run the exporter against the fixtures.", "Run the exporter twice.");
  await teammatePush(where, remotes.api, { ".prism/workflow.yaml": theirs });
  const head = git(remotes.api, "rev-parse", "main");
  const entry = outcomeOf(await save({ repositories: [{ name: "api", revision: seen.revision, settings: { verification: "Mine.\n" } }] }), "api");
  assert.equal(entry.outcome, "config_changed");
  assert.equal(entry.current.revision, revision(theirs), "the entry is read after the fetch");
  assert.match(entry.current.settings.find((setting) => setting.key === "verification").value, /Run the exporter twice\./);
  assert.deepEqual([entry.commit, entry.branch, entry.link, entry.reason], [null, null, null, null]);
  assert.equal(git(remotes.api, "rev-parse", "main"), head, "nothing is pushed");
  assert.equal(remoteFile("api"), theirs.trim());
});

test("clauses 24, 25: a change commits only the configuration, keeps the file's comments, and names the changed keys", async (context) => {
  const { remotes, save, repository, remoteFile } = await settingsWorkspace(context);
  const seen = await repository("api");
  const components = [...seen.settings.find((setting) => setting.key === "components").value, { name: "db", folder: "db", testCommand: null }];
  const entry = outcomeOf(await save({ repositories: [{ name: "api", revision: seen.revision, settings: { components, verification: "Run the exporter against the fixtures.\nOpen one export.\n" } }] }), "api");
  assert.equal(entry.outcome, "saved", JSON.stringify(entry));
  assert.equal(entry.commit, git(remotes.api, "rev-parse", "main"), "the default branch took the commit");
  assert.equal(git(remotes.api, "log", "-1", "--format=%s", "main"), "Change Prism settings: verification, components", "the keys in the settings' order");
  assert.equal(git(remotes.api, "show", "--name-only", "--format=", "main"), ".prism/workflow.yaml", "only the configuration file is committed");
  assert.equal(git(remotes.api, "log", "-1", "--format=%an <%ae>|%cn <%ce>", "main"), "Prism Test <test@example.invalid>|Prism Test <test@example.invalid>");
  const file = remoteFile("api");
  assert.match(file, /^schemaVersion: 1 {3}# keep this comment$/m, "the comment is kept");
  assert.match(file, /Open one export\./);
  assert.match(file, /db:\n\s+folder: db/);
  const after = await repository("api");
  assert.equal(after.revision, revision(`${file}\n`), "the read follows the pushed configuration");
});

test("clauses 24, 25: a Markdown configuration converts, and a repository without one gets a new file that names the workspace", async (context) => {
  const { store, remotes, save, repository, remoteFile } = await settingsWorkspace(context, { repositories: [
    { name: "web", files: { ".prism/workflow.md": WEB_MARKDOWN, "src/page.js": "export const page = 1;\n" } },
    { name: "docs", files: { "index.md": "# Docs\n" } }
  ] });
  const web = await repository("web");
  const docs = await repository("docs");
  assert.deepEqual([docs.format, docs.revision], ["none", "none"]);
  const answer = await save({ repositories: [{ name: "web", revision: web.revision, settings: {}, convert: true }, { name: "docs", revision: docs.revision, settings: { verification: "Build the site.\n" } }] });
  assert.equal(outcomeOf(answer, "web").outcome, "saved");
  assert.equal(outcomeOf(answer, "docs").outcome, "saved");
  assert.equal(git(remotes.web, "log", "-1", "--format=%s", "main"), "Convert Prism settings to YAML");
  assert.equal(remoteFile("web", ".prism/workflow.md"), null, "the Markdown file is removed");
  assert.match(remoteFile("web"), /^repository: web$/m);
  assert.match(remoteFile("web"), /Open the export page and download one file\./);
  assert.equal(git(remotes.docs, "log", "-1", "--format=%s", "main"), "Add Prism settings");
  const created = remoteFile("docs");
  assert.ok(created.startsWith(`schemaVersion: 1\nrepository: docs\nstore: ${store.url}\n`), created);
  assert.match(created, /Build the site\./);
  assert.equal((await repository("web")).format, "yaml");
  assert.equal((await repository("docs")).format, "yaml");
});

test("clause 26: a default branch that moves during the push is retried, and a third move is refused", async (context) => {
  const { remotes, save, repository, moveOnPush } = await settingsWorkspace(context);
  await moveOnPush("api", 1);
  const once = outcomeOf(await save({ repositories: [{ name: "api", revision: (await repository("api")).revision, settings: { verification: "First.\n" } }] }), "api");
  assert.equal(once.outcome, "saved", JSON.stringify(once));
  assert.deepEqual(git(remotes.api, "log", "-2", "--format=%an", "main").split("\n"), ["Prism Test", "Teammate"], "the save landed on the teammate's commit");
  await moveOnPush("api", 3);
  const thrice = outcomeOf(await save({ repositories: [{ name: "api", revision: (await repository("api")).revision, settings: { verification: "Second.\n" } }] }), "api");
  assert.equal(thrice.outcome, "push_refused", JSON.stringify(thrice));
  assert.equal(thrice.branch, "main");
  assert.match(thrice.reason, /cannot lock ref|failed to update ref|incorrect old value/);
  assert.deepEqual(git(remotes.api, "log", "-3", "--format=%an", "main").split("\n"), ["Teammate", "Teammate", "Teammate"], "three attempts, none landed");
});

test("clauses 26, 27: a protected default branch refuses with Git's message, and the same change then goes to a new branch with the pull request link", async (context) => {
  const { remotes, save, repository, protect, remoteFile } = await settingsWorkspace(context);
  await protect("api");
  const seen = await repository("api");
  const change = { name: "api", revision: seen.revision, settings: { verification: "Checked by a reviewer.\n" } };
  const head = git(remotes.api, "rev-parse", "main");
  const refused = outcomeOf(await save({ repositories: [change] }), "api");
  assert.equal(refused.outcome, "push_refused");
  assert.equal(refused.branch, "main");
  assert.match(refused.reason, /GH006: Protected branch update failed for refs\/heads\/main/);
  assert.equal(git(remotes.api, "rev-parse", "main"), head);
  const pushed = outcomeOf(await save({ repositories: [{ ...change, push: "new-branch" }] }), "api");
  assert.equal(pushed.outcome, "pushed_branch", JSON.stringify(pushed));
  assert.equal(pushed.branch, "prism/settings-api");
  assert.equal(pushed.link, "https://github.com/acme/api/pull/new/prism/settings-api");
  assert.equal(pushed.commit, git(remotes.api, "rev-parse", "prism/settings-api"));
  assert.equal(git(remotes.api, "rev-parse", "prism/settings-api^"), head, "the branch starts at the default branch tip");
  assert.match(remoteFile("api", ".prism/workflow.yaml", "prism/settings-api"), /Checked by a reviewer\./);
  assert.equal(git(remotes.api, "rev-parse", "main"), head, "the default branch is unchanged");
  const again = outcomeOf(await save({ repositories: [{ ...change, settings: { verification: "Checked twice.\n" }, push: "new-branch" }] }), "api");
  assert.equal(again.branch, "prism/settings-api-2", "a branch the remote holds is not reused");
});

test("clause 26: an unreachable remote fails with a reason that carries no credential", async (context) => {
  const { where, save, repository } = await settingsWorkspace(context);
  const seen = await repository("api");
  const clone = cloneOf(where, "api");
  git(clone, "remote", "set-url", "origin", "https://user:s3cret-token@nowhere.invalid/acme/api.git?token=abc#frag");
  const failed = outcomeOf(await save({ repositories: [{ name: "api", revision: seen.revision, settings: { verification: "Never lands.\n" } }] }), "api");
  assert.ok(["push_failed", "push_refused"].includes(failed.outcome), JSON.stringify(failed));
  for (const secret of ["s3cret-token", "user:", "token=abc", "#frag"]) assert.equal(failed.reason.includes(secret), false, `the reason drops ${secret}: ${failed.reason}`);
});

test("clauses 22, 29: one repository's refusal stops no other, and a save leaves no worktree, branch, or ref of its own and fetches no other file", async (context) => {
  const { where, remotes, save, repository, protect } = await settingsWorkspace(context);
  await protect("api");
  const api = await repository("api");
  const web = await repository("web");
  const answer = await save({ repositories: [{ name: "api", revision: api.revision, settings: { verification: "Refused.\n" } }, { name: "web", revision: web.revision, settings: { verification: "Accepted.\n" } }] });
  assert.equal(outcomeOf(answer, "api").outcome, "push_refused");
  assert.equal(outcomeOf(answer, "web").outcome, "saved");
  assert.match(git(remotes.web, "show", "main:.prism/workflow.md"), /Accepted\./);
  for (const name of ["api", "web"]) {
    const clone = cloneOf(where, name);
    assert.equal(git(clone, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 1, `${name} keeps only its own entry`);
    assert.deepEqual(await readdir(path.join(clone, "worktrees")).catch(() => []), [], `${name} keeps no worktree folder`);
    const refs = git(clone, "for-each-ref", "--format=%(refname)").split("\n").filter(Boolean);
    assert.deepEqual(refs.filter((ref) => !ref.startsWith("refs/remotes/origin/") && !ref.startsWith("refs/heads/")), [], `${name} has no ref of a save's own: ${refs.join(", ")}`);
  }
  const blob = git(remotes.api, "rev-parse", "main:packages/server/main.ts");
  const missing = git(cloneOf(where, "api"), "rev-list", "--objects", "--missing=print", "--all").split("\n").filter((line) => line.startsWith("?")).map((line) => line.slice(1));
  assert.ok(missing.includes(blob), "a source file's contents stay unfetched");
});
