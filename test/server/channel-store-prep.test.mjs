import "./fixtures/no-host-path.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { exists, fakeServer, project } from "./fixtures/personal-server.mjs";
import { channel, fakeGitHub, machineSegment, output, PULL_REQUEST, readJson, stableInstalled, switchMachine, VERSION } from "./fixtures/channel-switch.mjs";

// Frozen acceptance tests of the channel-switch slice of pull-request-previews/preview-channel: how `channel pr <N>`, run from the
// stable plugin, prepares each store's preview clone with a restore tag and a preview branch before it changes any harness.
// Every remote is a local bare repository, and every clone lives in the test's temporary state folders.

const POSIX = process.platform !== "win32";
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Prism Test", "-c", "user.email=test@example.invalid", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
const BRANCH = (number = PULL_REQUEST) => `prism-preview/${machineSegment()}/pr-${number}`;
const TAG = (number = PULL_REQUEST) => new RegExp(`^refs/tags/prism-restore/${machineSegment().replace(/[.]/g, "\\.")}/pr-${number}/\\d{8}T\\d{6}Z$`);
const refs = (remote) => git(remote, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean).map((line) => { const [name, id] = line.split(" "); return { name, id }; });

/** A machine whose stable Prism keeps a synced clone of a project's store, as the stable server leaves it, with a record on the remote. */
async function storeMachine(context, { harnesses } = {}) {
  const github = await fakeGitHub(context);
  const machine = await switchMachine(context, { github, harnesses });
  await stableInstalled(machine, { codex: harnesses ? harnesses.includes("codex") : true, claude: harnesses ? harnesses.includes("claude") : true });
  const { root, clone } = await project(context, { store: true });
  const remote = path.join(path.dirname(root), "store.git");
  const seed = path.join(path.dirname(root), "seed");
  await mkdir(path.join(seed, "artifacts", "plans", "kept"), { recursive: true });
  await writeFile(path.join(seed, "artifacts", "plans", "kept", "slice.md"), "# Kept\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "a record");
  git(seed, "push", "-q", "origin", "main");
  const stores = path.join(machine.folder.directory, "stores");
  await mkdir(stores, { recursive: true, mode: 0o700 });
  await chmod(machine.folder.directory, 0o700);
  git(stores, "clone", "-q", remote, clone);
  const stable = path.join(stores, clone);
  return { machine, github, remote, clone, stable, previewClone: path.join(machine.preview, "stores", clone), main: git(remote, "rev-parse", "refs/heads/main") };
}

test("§13 §22: a switch tags a restore point, starts a preview branch at the store's tip, and clones it into the preview folder", async (t) => {
  const { machine, remote, stable, previewClone, main } = await storeMachine(t);
  const stableHead = git(stable, "rev-parse", "HEAD");
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 0, output(result));
  const after = refs(remote);
  const tags = after.filter((ref) => TAG().test(ref.name));
  assert.equal(tags.length, 1, "one restore tag was pushed");
  assert.equal(tags[0].id, main, "the restore tag names the store's tip");
  assert.deepEqual(after.find((ref) => ref.name === `refs/heads/${BRANCH()}`)?.id, main, "the preview branch starts at the store's tip");
  assert.equal(git(remote, "rev-parse", "refs/heads/main"), main, "the stable branch did not move");
  assert.deepEqual(after.map((ref) => ref.name).sort(), ["refs/heads/main", `refs/heads/${BRANCH()}`, tags[0].name].sort(), "no other ref was pushed");
  assert.equal(git(previewClone, "symbolic-ref", "--short", "HEAD"), BRANCH(), "the preview clone is on its preview branch");
  assert.equal(git(previewClone, "rev-parse", "--abbrev-ref", "@{upstream}"), `origin/${BRANCH()}`, "the preview clone tracks its preview branch");
  assert.equal(await readFile(path.join(previewClone, "artifacts", "plans", "kept", "slice.md"), "utf8"), "# Kept\n", "the preview clone holds the store's files");
  assert.equal(git(stable, "rev-parse", "HEAD"), stableHead, "the stable clone is unchanged");
  assert.equal(git(stable, "symbolic-ref", "--short", "HEAD"), "main");
  assert.equal(git(stable, "status", "--porcelain"), "");
});

test("§13: a store's tip is read from the remote at the switch, not from the stable clone", async (t) => {
  const { machine, remote, stable } = await storeMachine(t);
  const seed = path.join(path.dirname(remote), "seed");
  await writeFile(path.join(seed, "late.md"), "late\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "another machine's record");
  git(seed, "push", "-q", "origin", "main");
  const latest = git(remote, "rev-parse", "refs/heads/main");
  assert.notEqual(git(stable, "rev-parse", "HEAD"), latest, "the stable clone has not synced the latest record");
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  assert.equal(git(remote, "rev-parse", `refs/heads/${BRANCH()}`), latest);
});

test("§13: a second switch to the same pull request keeps its preview clone and adds no restore point", async (t) => {
  const { machine, remote, previewClone } = await storeMachine(t);
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  await writeFile(path.join(previewClone, "preview-local.md"), "kept\n");
  const before = refs(remote);
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 0, output(result));
  assert.deepEqual(refs(remote), before, "no ref was pushed");
  assert.equal(await readFile(path.join(previewClone, "preview-local.md"), "utf8"), "kept\n", "the preview clone was kept as it is");
});

test("§13: a switch to another pull request replaces the preview clone and leaves the earlier preview branch on the remote", async (t) => {
  const { machine, remote, previewClone } = await storeMachine(t);
  await machine.setPlans({});
  assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
  await writeFile(path.join(previewClone, "earlier-preview.md"), "earlier\n");
  const earlier = git(remote, "rev-parse", `refs/heads/${BRANCH()}`);
  const other = PULL_REQUEST + 1;
  const github = await fakeGitHub(t, { pulls: { [other]: "c".repeat(40) }, statuses: { ["c".repeat(40)]: [{ context: "Preview", state: "success", description: `${VERSION().replace(`pr.${PULL_REQUEST}`, `pr.${other}`)} on preview/pr-${other} at ${"d".repeat(12)}` }] }, commits: { ["d".repeat(12)]: "d".repeat(40) }, branches: { [`preview/pr-${other}`]: "d".repeat(40) } });
  await machine.setPlans({ versions: { ["d".repeat(40)]: VERSION().replace(`pr.${PULL_REQUEST}`, `pr.${other}`) } });
  const result = await channel(machine, ["pr", String(other)], { env: { PRISM_GITHUB_API: github.url } });
  assert.equal(result.code, 0, output(result));
  assert.equal(git(previewClone, "symbolic-ref", "--short", "HEAD"), BRANCH(other));
  assert.equal(await exists(path.join(previewClone, "earlier-preview.md")), false, "the earlier preview's files are gone from the clone");
  assert.equal(git(remote, "rev-parse", `refs/heads/${BRANCH()}`), earlier, "the earlier preview branch stays on the remote");
  assert.equal(refs(remote).filter((ref) => TAG(other).test(ref.name)).length, 1, "the new pull request has its restore point");
});

test("§14: a store whose restore tag or preview branch cannot be pushed stops the switch before any harness changes", { skip: !POSIX && "the refusing hook is a shell script" }, async (t) => {
  for (const refused of ["refs/tags/prism-restore/", "refs/heads/prism-preview/"]) {
    await t.test(refused, async (t) => {
      const { machine, remote, previewClone } = await storeMachine(t);
      const hook = path.join(remote, "hooks", "pre-receive");
      await writeFile(hook, `#!/bin/sh\nwhile read old new ref; do case "$ref" in ${refused}*) echo "refusing $ref" >&2; exit 1;; esac; done\nexit 0\n`);
      await chmod(hook, 0o755);
      const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
      assert.equal(result.code, 1, output(result));
      assert.match(output(result), /refusing/, "Git's reason is named");
      assert.match(output(result), /store\.git/, "the store is named");
      assert.deepEqual(machine.changes(), [], "no harness changed");
      assert.equal(await exists(path.join(machine.folder.directory, "prism-preview")), false, "no catalog was written");
      assert.equal(await exists(path.join(machine.folder.directory, "preview-switch.json")), false);
      assert.equal(await exists(previewClone), false, "no preview clone is left that could sync the stable branch");
      assert.equal(machine.state("claude").plugins["prism@prism"].enabled, true);
    });
  }
});

test("§13: a machine whose stable Prism keeps no store clone switches without making preview clones", async (t) => {
  const github = await fakeGitHub(t);
  const machine = await switchMachine(t, { github });
  await stableInstalled(machine);
  const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
  assert.equal(result.code, 0, output(result));
  assert.equal(await exists(path.join(machine.preview, "stores")), false);
});

test("§19: a running preview server of another build is asked to shut down before the stores are prepared, and one of this build is left", async (t) => {
  await t.test("another build", async (t) => {
    const { machine } = await storeMachine(t);
    let shutdownAt = null;
    const server = await fakeServer(t, { directory: machine.preview }, { pluginVersion: VERSION(1), answer: (entry) => { if (entry.route === "/control/shutdown") shutdownAt = Date.now(); return null; } });
    const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
    assert.equal(result.code, 0, output(result));
    assert.equal(server.posted("/control/shutdown").length, 1, "the preview server was asked to shut down");
    assert.ok(server.stopped(), "it stopped");
    const firstChange = machine.log().find((entry) => !/^plugin (list|marketplace list)/.test(entry.argv.filter((arg) => arg !== "--json").join(" ")));
    assert.ok(firstChange, "harnesses changed");
    assert.ok(shutdownAt !== null && shutdownAt < firstChange.at, "the shutdown came before any harness change");
    assert.equal(await exists(path.join(machine.preview, "review-app.json")), false, "no preview server was started by the switch");
  });
  await t.test("this build", async (t) => {
    const { machine } = await storeMachine(t);
    const server = await fakeServer(t, { directory: machine.preview }, { pluginVersion: VERSION(2) });
    const result = await channel(machine, ["pr", String(PULL_REQUEST)]);
    assert.equal(result.code, 0, output(result));
    assert.equal(server.posted("/control/shutdown").length, 0, "a server of the target build keeps running");
  });
  await t.test("channel stable", async (t) => {
    const { machine } = await storeMachine(t);
    assert.equal((await channel(machine, ["pr", String(PULL_REQUEST)])).code, 0);
    const server = await fakeServer(t, { directory: machine.preview }, { pluginVersion: VERSION(2) });
    const result = await channel(machine, ["stable"]);
    assert.equal(result.code, 0, output(result));
    assert.equal(server.posted("/control/shutdown").length, 1, "channel stable stops the preview server");
    assert.equal(await readJson(path.join(machine.folder.directory, "preview-switch.json")), null);
  });
});
