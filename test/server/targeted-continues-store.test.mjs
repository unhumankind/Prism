import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { browserRequest, checkout, eventually, isolateGit, ok, remoteFile, reviewBrowser, server, syncedWorkspace } from "./fixtures/workspace-artifacts.mjs";
import { controlledPath } from "./fixtures/launched-sessions.mjs";
import { ACCOUNT, CLAUDE_CLIENT, CLAUDE_SESSION, CLOUD_SESSION, IN_CLOUD, claudeConfig } from "./fixtures/answer-continues.mjs";
import { goesTo, goesToField, machineOf, otherComputer } from "./fixtures/answer-targets.mjs";
import { pause } from "./fixtures/wait.mjs";

// Requirements: docs/requirements/late-gate-answers.md §36, §40, §41, §43.
// Contract: docs/plans/answer-continues-work/remote-answer-continues/slice.md clauses 5, 6, 15, 16, 19.
// Across a record store that two computers share, a computer's record that it can run sessions reaches the person's phone, the
// phone sends its answer there, and that computer claims the answer through the store's remote and wakes the cloud session once.

const posixOnly = process.platform === "win32" ? "the stub claude is a POSIX script" : false;
const INITIATIVE = "reports";
const environment = await isolateGit();
test.after(() => import("node:fs/promises").then(({ rm }) => rm(environment, { recursive: true, force: true })));

// A claude that lists no open agents and logs each wake it is asked to send.
async function stubClaude(folder) {
  const bin = path.join(folder, "stub-bin");
  await mkdir(bin, { recursive: true });
  const log = path.join(folder, "wakes.jsonl");
  await writeFile(path.join(bin, "claude"), `#!${process.execPath}\nconst argv = process.argv.slice(2);\nif (argv[0] === "agents") { process.stdout.write("[]\\n"); process.exit(0); }\nif (argv.includes("--version")) { process.stdout.write("2.1.330\\n"); process.exit(0); }\nrequire("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(argv) + "\\n");\n`);
  chmodSync(path.join(bin, "claude"), 0o755);
  return { bin, wakes: () => existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [] };
}

async function shared(t) {
  const machines = await syncedWorkspace(t);
  const apiA = await checkout(machines.a, "api");
  const apiB = await checkout({ ...machines.b, parent: path.join(machines.parent, "b"), storeSetting: "../../store-b" }, "api");
  const stub = await stubClaude(machines.parent);
  const saved = { PATH: process.env.PATH, PRISM_REVIEW_APP_DIR: process.env.PRISM_REVIEW_APP_DIR, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  process.env.PATH = controlledPath(stub.bin, process.env.PATH);
  process.env.PRISM_REVIEW_APP_DIR = machines.a.app;
  // This computer's Claude Code is signed in to the account that started the asking cloud session.
  process.env.CLAUDE_CONFIG_DIR = await claudeConfig(machines.parent, ACCOUNT);
  for (const name of ["CLAUDE_CODE_REMOTE", "CLAUDE_CODE_REMOTE_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_ACCOUNT_UUID"]) delete process.env[name];
  t.after(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  const asker = await server(t, machines.a, apiA, { client: CLAUDE_CLIENT, env: { PATH: process.env.PATH, CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION, CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: CLOUD_SESSION, CLAUDE_CODE_ACCOUNT_UUID: ACCOUNT } });
  const asked = ok(await asker.call("update_coordination_state", { initiative: INITIATIVE, expectedRevision: null, changes: { gateOperations: [
    { op: "ask", kind: "decision", question: "Keep the old export layout?", context: "Two scripts read it.", artifacts: [], options: [{ id: "keep", label: "Keep", consequence: "Both layouts." }, { id: "drop", label: "Drop", consequence: "New layout only." }], recommended: { option: "keep", reason: "Both scripts read it." } }
  ] } }));
  const id = asked.openedGates[0].id;
  const review = await reviewBrowser(t, apiA);
  const { syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
  const syncA = () => syncRecordStoreNow(machines.storeA);
  const syncB = () => syncRecordStoreNow(machines.storeB);
  const here = machineOf(machines.a.app);
  // This computer's review app said that it can run sessions, and the record reached the store's remote and the other computer.
  await eventually(async () => { await syncA(); return Boolean(here && remoteFile(machines.remote, `computers/${here}.json`)); }, 60000, "this computer's record reaching the store's remote");
  await syncB();
  const phone = await otherComputer(t, { env: { ...IN_CLOUD, CLAUDE_CODE_ACCOUNT_UUID: ACCOUNT, PRISM_REVIEW_APP_DIR: machines.b.app } });
  return { machines, apiB, stub, id, review, here, phone, syncA, syncB };
}

const record = (machines, id) => {
  const text = remoteFile(machines.remote, `initiatives/${INITIATIVE}/continuations/${id}.json`);
  return text ? JSON.parse(text) : null;
};

test("clauses 5, 6, 15, 16: the computer that the phone's answer goes to wakes the cloud session once, through the store", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { machines, apiB, stub, id, review, here, phone, syncA, syncB } = await shared(t);
  const gate = `gate:${INITIATIVE}/${id}`;
  assert.equal(goesToField(await phone.action(apiB, gate, "gate.answer")).preset, goesTo("wake", here), "the phone learned from the store that this computer can wake the session");
  const answered = await phone.answer(apiB, gate, { choice: "drop" });
  assert.equal(answered.continuation.state, "pending");
  await syncB();
  await syncA();
  await eventually(async () => { await browserRequest(review, "/api/entity?ref=attention"); return stub.wakes().length === 1; }, 60000, "this computer wakes the cloud session");
  assert.deepEqual(stub.wakes()[0].slice(-2), ["--cloud", CLOUD_SESSION]);
  await eventually(() => record(machines, id)?.state === "delivered", 60000, "the delivered continuation reaching the store's remote");
  await syncB();
  await browserRequest(review, "/api/entity?ref=attention");
  await pause(800, "a continued answer must not be continued again, which no event signals");
  assert.equal(stub.wakes().length, 1, "exactly one wake was sent");
});

test("clauses 16, 19: a claim of another computer that reached the store's remote first keeps this computer from continuing", { skip: posixOnly, timeout: 120000 }, async (t) => {
  const { machines, apiB, stub, id, review, phone, syncA, syncB } = await shared(t);
  await phone.answer(apiB, `gate:${INITIATIVE}/${id}`, { choice: "drop" });
  const file = path.join(machines.storeB, "initiatives", INITIATIVE, "continuations", `${id}.json`);
  const pending = JSON.parse(readFileSync(file, "utf8"));
  await writeFile(file, `${JSON.stringify({ ...pending, state: "claimed", at: new Date().toISOString(), machine: { id: "machine-fedcba9876543210", host: "studio" }, nonce: "fedcba9876543210fedcba9876543210" }, null, 2)}\n`);
  await (await import("../../dist/server/workflow/record-store-sync.mjs")).takeHandChanges(machines.storeB, [file]);
  await syncB();
  await syncA();
  await browserRequest(review, "/api/entity?ref=attention");
  await pause(1500, "a claimed answer must start nothing here, which no event signals");
  assert.deepEqual(stub.wakes(), []);
  assert.equal(record(machines, id).machine.id, "machine-fedcba9876543210");
});
