import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { git, registration, repository, storeFolder } from "./fixtures/repository-checkouts.mjs";
import { pause } from "./fixtures/wait.mjs";

const environment = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-repository-review-env-")));
await writeFile(path.join(environment, "gitconfig"), "");
Object.assign(process.env, {
  HOME: environment, GIT_CONFIG_GLOBAL: path.join(environment, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Prism Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "Prism Test", GIT_COMMITTER_EMAIL: "test@example.invalid"
});
test.after(() => rm(environment, { recursive: true, force: true }));

const { describeRecordStore, forgetMigrations, listInitiatives, recordStoreOf, recordsUnavailable } = await import("../../dist/server/workflow/record-store.mjs");
const { remoteIdentity } = await import("../../dist/server/workflow/repository-names.mjs");
const { listArtifacts } = await import("../../dist/server/review/review-server.mjs");

test("the review browser shows a refused checkout as an unavailable store and lists no checkout copy of its artifacts", async (context) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-repository-review-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const store = await storeFolder(parent);
  const api = await repository(parent, "api", { remote: "https://github.com/acme/api.git", repository: "api" });
  assert.equal((await recordStoreOf(api)).repository, "api");
  assert.equal((await registration(store, "api")).root, git(api, "rev-list", "--max-parents=0", "HEAD"));

  const other = await repository(parent, "other", { remote: "https://github.com/beta/api.git", repository: "api" });
  await mkdir(path.join(other, "docs", "plans", "reports"), { recursive: true });
  await writeFile(path.join(other, "docs", "plans", "reports", "slice.md"), "# Reports\n");
  const refusal = await listInitiatives(other).then(() => null, (error) => error);
  assert.equal(refusal?.code, "repository_name_taken");
  assert.equal(refusal.proposed, "api-2");
  assert.ok(recordsUnavailable(refusal));
  const described = await describeRecordStore(other);
  assert.equal(described.location, null);
  assert.match(described.unavailable, /repository name api/);
  assert.equal((await listArtifacts(other)).includes("docs/plans/reports/slice.md"), false, "a refused checkout shows no checkout copy of an artifact");
});

test("an unnamed checkout is refused on every record access with the same proposed name", async (context) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-repository-review-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  await storeFolder(parent);
  const unnamed = await repository(parent, "Web App", { remote: "git@github.com:acme/Web_App.git" });
  forgetMigrations();
  for (const access of [() => recordStoreOf(unnamed), () => recordStoreOf(unnamed), () => listInitiatives(unnamed)]) {
    const refusal = await access().then(() => null, (error) => error);
    assert.equal(refusal?.code, "repository_name_missing");
    assert.equal(refusal.proposed, "web_app", "the remote's last segment, lowercased");
  }
});

test("remote identity ignores scheme, user, host case, port, and surrounding slashes but keeps path case", () => {
  for (const spelling of ["github.com:acme/api.git", "https://GitHub.com/acme/api", "ssh://github.com:22/acme/api.git/", "git://github.com/acme/api.git"]) assert.equal(remoteIdentity(spelling), "github.com/acme/api", spelling);
  assert.equal(remoteIdentity("https://github.com/Acme/API.git"), "github.com/Acme/API");
  assert.equal(remoteIdentity(null), null);
});

test("a checkout whose Git configuration cannot be read is refused and registers nothing, and registers its remote once it can be read", async (context) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-repository-review-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const store = await storeFolder(parent);
  const api = await repository(parent, "api", { remote: "https://github.com/acme/api.git", repository: "api" });
  const root = git(api, "rev-list", "--max-parents=0", "HEAD");
  const config = path.join(api, ".git", "config");
  const kept = await readFile(config);
  // Every Git command of the checkout fails while its configuration is broken.
  await writeFile(config, "[broken\n");
  const refusal = await recordStoreOf(api).then(() => null, (error) => error);
  assert.equal(refusal?.code, "store_unavailable", String(refusal?.message));
  assert.ok(recordsUnavailable(refusal));
  assert.equal(await registration(store, "api").catch(() => null), null, "a failed read is never registered as a repository without a remote");
  await writeFile(config, kept);
  assert.equal((await recordStoreOf(api)).repository, "api", "the next operation asks Git again");
  const registered = await registration(store, "api");
  assert.deepEqual([registered.remotes, registered.root], [["https://github.com/acme/api.git"], root]);
});

test("a Git configuration that cannot be read for a moment still registers the checkout with its remote", async (context) => {
  const parent = await realpath(await mkdtemp(path.join(os.tmpdir(), "prism-repository-review-")));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const store = await storeFolder(parent);
  const api = await repository(parent, "api", { remote: "https://github.com/acme/api.git", repository: "api" });
  const config = path.join(api, ".git", "config");
  const kept = await readFile(config);
  await writeFile(config, "[broken\n");
  const located = recordStoreOf(api);
  await pause(150, "the first read has to meet the broken configuration, and no event says when Git has read it");
  await writeFile(config, kept);
  assert.equal((await located).repository, "api");
  assert.deepEqual((await registration(store, "api")).remotes, ["https://github.com/acme/api.git"]);
});
