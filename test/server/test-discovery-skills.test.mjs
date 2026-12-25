import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Requirements: docs/requirements/test-discovery.md §1, §3, §4, §6, §7, §12, §13, §14.
// Contract: docs/plans/slice-test-selection/slice.md clauses 35-39.

const read = (relative) => readFile(new URL(`../../${relative}`, import.meta.url), "utf8");
const skill = (name) => read(`skills/${name}/SKILL.md`);
const section = (source, heading) => {
  const start = source.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `section ${heading}`);
  const next = source.indexOf("\n## ", start + 3);
  return source.slice(start, next === -1 ? undefined : next);
};
const term = (terms, name) => terms.match(new RegExp(`^\\| ${name} \\| (.+) \\|$`, "m"))?.[1] ?? "";

test("clause 36: discover-tests reads the component's build files and records the command with its sources, reason, and needs", async () => {
  const source = await skill("discover-tests");
  const front = source.split("---")[1];
  assert.match(front, /^name: discover-tests$/m);
  assert.match(front, /^description: ".+[Uu]se .+"$/m, "the description says what it does and when to use it");
  for (const kind of [/manifest/i, /build file/i, /task runner/i, /CI/]) assert.match(source, kind);
  assert.ok(source.includes("`record_test_command`"));
  assert.ok(source.includes("`sources`") && source.includes("`reason`") && source.includes("`needs`"));
  assert.ok(source.includes("`noTests`"));
  assert.match(source, /never .*leaves? (?:out|tests out)|leaves out no test|not .*skip/i, "it never records a command that leaves tests out");
  assert.match(source, /component's folder|folder of the component/i);
});

test("clause 35: design discovers each planned slice's command in its own session before it proposes", async () => {
  const design = await skill("design");
  assert.ok(design.includes("`discover-tests`"));
  assert.ok(design.includes("`get_test_commands`"));
  for (const state of ["`none`", "`rejected`", "`needs-missing`"]) assert.ok(design.includes(state), state);
  assert.match(design, /stale/);
  assert.match(design, /note/i, "a rejection's note goes to the new discovery");
  assert.ok(design.includes("`testCommands`"), "design reads the proposal's list of slices that still need a command");
  assert.doesNotMatch(design, /put the test runner and the real `Test command` line/, "no slice writes the Test command line any more");
});

test("clause 37: orchestration settles commands with agents other than the implementer", async () => {
  const orchestrate = await skill("orchestrate");
  const run = section(orchestrate, "4. Run each slice");
  assert.ok(run.includes("`test_command_unsettled`"));
  assert.ok(run.includes("`test_command_needed`"));
  assert.ok(run.includes("`discover-tests`"));
  assert.match(run, /never the implement(?:er|ation)/i);
  assert.match(run, /dependents/);
});

test("clause 38: an implementer reports a needed command and never records one", async () => {
  const implement = await skill("implement");
  const verify = section(implement, "3. Verify");
  assert.ok(verify.includes("`test_command_needed`"));
  assert.ok(verify.includes("`test_command_none`"));
  assert.match(verify, /`BLOCKED`/);
  assert.match(implement, /never call `record_test_command`|Don't[\s\S]*`record_test_command`/);
});

test("clause 39: setup asks no test command, and the terms and the user guide describe discovered commands", async () => {
  const setup = await skill("setup");
  assert.doesNotMatch(section(setup, "2. Interview the person"), /test command/i);
  const terms = `${section(await skill("workflow"), "Common terms")}\n${await read("skills/workflow/references/common-terms.md")}`;
  assert.match(term(terms, "Test command record"), /`record_test_command`/);
  assert.match(term(terms, "Test command record"), /confirm/i);
  assert.match(term(terms, "Verification run"), /recorded test command|test command record/i);
  assert.doesNotMatch(term(terms, "Verification run"), /user-approved/);
  assert.match(term(terms, "Approval gate"), /sandbox/i);
  assert.match(term(terms, "Harness sandbox"), /`none`.*`sandboxed`.*`unknown`/);
  const guide = await read("docs/user-guide/workflow/verification-and-review.md");
  assert.match(guide, /discover/i);
  assert.match(guide, /sandbox/i);
});
