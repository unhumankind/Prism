import assert from "node:assert/strict";
import test from "node:test";
import { hostEnv, stateFolder } from "./fixtures/personal-server.mjs";
import { runFrom } from "./fixtures/plugin-release.mjs";
import { POSIX, harnessMachine, readmeInstall } from "./fixtures/harness-tools.mjs";
import { cachedPlugin, contextLines, promptInput, published, readCheck, releaseSource, writeCheck } from "./fixtures/release-source.mjs";
import { pause, settled } from "./fixtures/wait.mjs";

// A harness that the background install leaves as it is, because it has a preview or a later release, is recorded as left unchanged for
// the newer release, so later turns within the lookup's hour neither start the install again nor tell a failure of an earlier try.

const skip = POSIX ? false : "the stub harnesses are POSIX scripts";
const START = "1.0.0";
const NEXT = "1.1.0";
const installed = (record) => record?.installs?.["claude-code"] ?? null;
const releaseLines = (lines) => lines.filter((line) => /^Prism (release|could not install)/.test(line));

// A stable plugin of START in Claude Code's cache, whose harness reports `state`, with a release host that answers NEXT, in a cloud session.
async function machineWith(context, state) {
  const machine = await harnessMachine(context, { harnesses: ["claude"], claudeFolder: "claude-config" });
  await machine.setState("claude", state);
  const root = await cachedPlugin(context, machine.folders["claude-code"], START);
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  const env = hostEnv(folder, { ...machine.env, ...source.env, PRISM_REVIEW_APP: "off", CLAUDE_CODE_REMOTE: "true" });
  const turn = (session = "left-alone") => runFrom(root, { hook: "keep-release-current", input: promptInput(session, folder.parent), env, cwd: folder.parent });
  const lists = () => machine.commands().filter((line) => line.startsWith("claude plugin list")).length;
  return { machine, folder, turn, lists };
}

for (const [name, release] of [["a preview", "1.1.0-pr.3.1"], ["a later release", "1.2.0"]]) {
  test(`a harness that has ${name} is recorded as unchanged and its program runs once within the lookup`, { skip }, async (context) => {
    const { machine, folder, turn, lists } = await machineWith(context, readmeInstall(release));
    assert.equal((await turn()).code, 0);
    const record = await settled(() => readCheck(folder.directory), (value) => installed(value) !== null);
    assert.deepEqual({ ...installed(record), at: typeof installed(record)?.at }, { release: NEXT, outcome: "unchanged", failure: null, at: "string" });
    assert.equal(await settled(lists, 1), 1);
    for (let index = 0; index < 2; index += 1) {
      const hook = await turn();
      assert.equal(hook.code, 0, hook.stderr);
      assert.deepEqual(releaseLines(contextLines(hook.stdout)), []);
    }
    await pause(1500, "nothing can be awaited for an install that must not start again");
    assert.equal(lists(), 1, "later turns within the lookup start no install");
    assert.equal(machine.state("claude").plugin.release, release);
    assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
  });
}

test("a failed install is no longer told once the harness has a preview", { skip }, async (context) => {
  const preview = "1.1.0-pr.3.1";
  const { folder, turn } = await machineWith(context, readmeInstall(preview));
  await writeCheck(folder.directory, { checkedAt: "2000-01-01T00:00:00.000Z", latest: NEXT, failure: null, installs: { "claude-code": { release: NEXT, outcome: "failed", failure: "the marketplace cannot be added", at: "2000-01-01T00:00:00.000Z" } } });
  assert.equal((await turn("before")).code, 0);
  await settled(() => readCheck(folder.directory), (value) => installed(value)?.outcome === "unchanged");
  const hook = await turn("after");
  assert.equal(hook.code, 0, hook.stderr);
  assert.deepEqual(releaseLines(contextLines(hook.stdout)), [], "a session after the run hears no failure");
});
