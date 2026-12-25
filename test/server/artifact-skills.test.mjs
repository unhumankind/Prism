import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Skills write to the artifact formats, add glossary terms when their decisions are made, report what the check missed, and carry out the format migration runs that Prism launches.

const skill = (name) => readFile(new URL(`../../skills/${name}/SKILL.md`, import.meta.url), "utf8");
const exists = (name) => readFile(new URL(`../../skills/${name}/SKILL.md`, import.meta.url), "utf8").then(() => true, () => false);

test("clauses 42, 61: the migrate-artifact skill carries out a format migration run that Prism started, through the run's tools, and commits nothing", async () => {
  assert.equal(await exists("migrate-artifact"), true, "skills/migrate-artifact/SKILL.md exists");
  assert.equal(await exists("migrate"), false, "no skill is named migrate, which setup's migration of a Prism setup would share");
  const migrate = await skill("migrate-artifact");
  assert.match(migrate, /^name: migrate-artifact$/m);
  assert.match(migrate, /^description: ".*Use only when a prompt names such a run.*"$/m, "the trigger says when to use it");
  for (const tool of ["`get_migration_run`", "`get_artifact`", "`propose_migration`", "`finish_migration_run`", "`fail_migration_run`"]) assert.ok(migrate.includes(tool), tool);
  for (const removed of ["`wait_for_user_gate`", "`apply_migration`"]) assert.equal(migrate.includes(removed), false, removed);
  assert.match(migrate, /\(\.\.\/workflow\/SKILL\.md#common-terms\)/, "it links the common terms for store artifacts");
  assert.match(migrate, /`unknown`/);
  assert.match(migrate, /Git history/i);
  assert.match(migrate, /leftover/i);
  assert.match(migrate, /each artifact of the set/i);
  assert.doesNotMatch(migrate, /\bcommit\b/i, "Prism records an applied run itself");
  for (const reference of ["../write-requirements/references/requirement-format.md", "../write-adr/references/adr-format.md", "../write-feature/references/feature-format.md", "../workflow/references/glossary-format.md"]) assert.ok(migrate.includes(`(${reference})`), reference);
  assert.doesNotMatch(migrate, /\.prism\/|initiative\.json|record store|\bconcept/i, "the skill names tools, never how Prism stores state");
});

test("clause 43: the authoring skills link their format reference in place of an inline template, and setup creates a glossary in its format", async () => {
  const links = { "write-requirements": "references/requirement-format.md", "write-adr": "references/adr-format.md", "write-feature": "references/feature-format.md", workflow: "references/glossary-format.md" };
  for (const [name, link] of Object.entries(links)) assert.ok((await skill(name)).includes(`(${link})`), `${name} links ${link}`);
  assert.doesNotMatch(await skill("write-requirements"), /^Pattern: <Ubiquitous/m, "the requirement template moved into the format reference");
  assert.doesNotMatch(await skill("write-adr"), /^## Decision Log\n\n<Dated/m, "the ADR template moved into the format reference");
  const setup = await skill("setup");
  assert.ok(setup.includes("(../workflow/references/glossary-format.md)"), "setup links the glossary format");
});

test("clause 44: approving requirements adds their new terms to the glossary in the same change, and ideation waits for the approval", async () => {
  const requirements = await skill("write-requirements");
  assert.match(requirements, /glossary/i);
  assert.match(requirements, /same change/i);
  assert.match(requirements, /source/i);
  assert.match(requirements, /`wait_for_user_gate`[^\n]*approv[^\n]*glossary|glossary[^\n]*approv[^\n]*`wait_for_user_gate`/i, "with a store, the terms follow the approving answer that wait_for_user_gate returns");
  const ideate = await skill("ideate");
  assert.doesNotMatch(ideate, /If a necessary new product term appears, update the glossary\./);
});

test("clause 45: accepting a Proposed ADR adds its new terms to the glossary, at the slice without a store and after the ship with one", async () => {
  const orchestrate = await skill("orchestrate");
  assert.match(orchestrate, /accept the slice's Proposed ADRs[^\n]*glossary/i);
  assert.match(orchestrate, /`acceptedAdrs`[^\n]*glossary/i, "with a store, the ship's acceptedAdrs name the ADRs whose terms are added");
});

test("clause 46: a skill that finds nonconformance the check did not report reports it through report_format_finding and to the person, and leaves the artifact unchanged", async () => {
  const workflow = await skill("workflow");
  const rule = workflow.split("\n").find((line) => line.includes("`report_format_finding`") && line.includes("`check_artifacts`")) ?? "";
  assert.match(rule, /tell the person/i);
  assert.match(rule, /unchanged/i);
  assert.doesNotMatch(workflow, /offer[^\n]*migration/i, "no skill offers a format migration");
});

test("clauses 47, 61: the common terms define the artifact format words without the word concept, and a format migration is not the move into the store", async () => {
  const workflow = await skill("workflow");
  const extended = await readFile(new URL("../../skills/workflow/references/common-terms.md", import.meta.url), "utf8");
  const terms = `${workflow.split("## Common terms")[1] ?? ""}\n${extended}`;
  for (const term of ["Artifact format", "Format finding", "Format migration", "Leftover list"]) assert.match(terms, new RegExp(`^\\| ${term} \\|`, "m"), term);
  assert.doesNotMatch(terms, /^\| Legacy mark \|/m, "legacy marks are withdrawn");
  assert.doesNotMatch(terms, /^\| Migration \|/m, "the bare word stays free of the move of a checkout's artifacts into the store");
  const added = terms.split("\n").filter((line) => /^\| (Artifact format|Format finding|Format migration|Leftover list) \|/.test(line)).join("\n");
  assert.doesNotMatch(added, /concept/i);
  assert.match(added.split("\n").find((line) => line.startsWith("| Format migration |")) ?? "", /move/i, "the term says how it differs from the move into the store");
});
