import assert from "node:assert/strict";
import test from "node:test";
import { INITIATIVE, ask, askerFixture, askerServer, result, withdraw } from "./fixtures/gate-resolutions.mjs";

// Requirements: docs/requirements/gate-resolution.md §9 (contract clause 19).
// wait_for_user_gate gives each withdrawn gate it returns its resolution and a Resolved by: line, also where the host cannot wait in the background.

const posixOnly = process.platform === "win32" ? "the stub hosts are POSIX scripts" : false;

test("clause 19: a host that cannot wait still gets a withdrawn gate's resolution and its Resolved by: line", { skip: posixOnly }, async (t) => {
  const s = await askerFixture(t);
  const server = await askerServer(t, s, { client: { name: "other-client", version: "1.0.0" } });
  const review = await s.page();
  const id = await ask(server);
  assert.equal((await withdraw(review, id)).status, 200);
  const waited = await server.call("wait_for_user_gate", { initiative: INITIATIVE, gateId: id, maxWaitMinutes: 1 });
  const value = result(waited);
  assert.equal(value.status, "withdrawn");
  const item = value.withdrawn.find((entry) => entry.id === id);
  assert.equal(item?.resolution?.resolver, "review-app", JSON.stringify(item));
  const text = waited.result.content.map((entry) => entry.text ?? "").join("\n");
  assert.ok(text.includes("Resolved by: "), text);
});
