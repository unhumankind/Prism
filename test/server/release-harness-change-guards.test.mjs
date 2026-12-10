import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { POSIX, RELEASE, harnessMachine, pageRequest, readmeInstall, writeHeaders, writeSession } from "./fixtures/harness-tools.mjs";
import { nextRelease, published, releaseSource } from "./fixtures/release-source.mjs";

// A page's harness change, an alignment or an update, never runs beside a lookup or a background install.

const skip = POSIX ? false : "the stub harnesses and dialogs are POSIX scripts";
const NEXT = nextRelease(RELEASE);

async function served(context, machine) {
  const source = await releaseSource(context, published(NEXT));
  const folder = await stateFolder(context);
  const env = { ...machine.env, ...source.env };
  const discovery = await startApp(folder, env);
  const headers = await writeHeaders(discovery, await writeSession(discovery));
  const post = (route, body) => pageRequest(discovery, route, { method: "POST", headers, body });
  return { folder, discovery, post };
}

test("an alignment while a lookup or background install holds the release lock is refused before it asks or changes anything", { skip }, async (context) => {
  const machine = await harnessMachine(context, { harnesses: ["claude"] });
  await machine.setState("claude", readmeInstall(NEXT));
  const { folder, post } = await served(context, machine);
  const lock = path.join(folder.directory, "release-update.lock");
  await writeFile(lock, JSON.stringify({ pid: process.pid, token: "held-by-the-test" }), { mode: 0o600 });
  const refused = await post("api/harnesses/align", { harnesses: ["claude-code"], release: RELEASE });
  assert.deepEqual([refused.status, refused.body?.code], [409, "harness_change_running"], refused.raw);
  assert.deepEqual(machine.dialogs(), []);
  assert.equal(machine.commands().filter((line) => !line.includes(" list")).length, 0);
  await rm(lock);
  const aligned = await post("api/harnesses/align", { harnesses: ["claude-code"], release: RELEASE });
  assert.equal(aligned.status, 200, aligned.raw);
  assert.equal(machine.state("claude").plugin.release, RELEASE);
  assert.equal(existsSync(lock), false, "the alignment gives the lock back");
});
