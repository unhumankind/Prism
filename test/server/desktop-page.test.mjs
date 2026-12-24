import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { readDiscovery, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, runningLaunch, writeToken } from "./fixtures/desktop-entry.mjs";

// The app's desktop routes: what the page reads of the desktop app, its start-at-login choice, which the shell applies, and the page's
// confirmed quit. Only a server that the desktop app started serves them, and a change needs the page's write session.
// Clauses are those of the local-alpha contract.

async function writeHeaders(entry) {
  entry.send({ type: "open", place: null });
  const { url } = await entry.next("open");
  return { "X-Prism-Write": await writeToken(url), "Content-Type": "application/json", Origin: new URL(entry.ready.url).origin };
}

test("§19 a server that no desktop app started has no desktop route", async (context) => {
  const discovery = await startApp(await stateFolder(context));
  const answer = await fetch(`http://127.0.0.1:${discovery.port}/session/${discovery.viewerToken}/api/desktop`);
  assert.equal(answer.status, 404);
});

test("§19 the desktop route answers the shell's start-at-login choice, the release, and each running session", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const read = async () => (await fetch(new URL("api/desktop", entry.ready.url))).json();
  assert.deepEqual(await read(), { openAtLogin: null, version: entry.ready.release, running: [] });
  entry.send({ type: "desktop", openAtLogin: true });
  entry.send({ type: "sessions" });
  await entry.next("sessions");
  const checkout = path.join(folder.parent, "checkout");
  const id = await runningLaunch(folder, { checkout });
  const answer = await read();
  assert.equal(answer.openAtLogin, true);
  assert.equal(answer.running.length, 1);
  const [running] = answer.running;
  assert.deepEqual({ id: running.id, title: running.title, project: running.project, host: running.host }, { id, title: "export-retries", project: checkout, host: "Claude Code" });
  assert.ok(!Number.isNaN(Date.parse(running.startedAt)), "the session names when it started");
});

test("§20 a page with a write session changes start at login through the shell, and one without is refused", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "desktop", openAtLogin: false });
  const target = new URL("api/desktop", entry.ready.url);
  const refused = await fetch(target, { method: "PUT", headers: { "Content-Type": "application/json", Origin: target.origin }, body: JSON.stringify({ openAtLogin: true }) });
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).code, "write_forbidden");
  const headers = await writeHeaders(entry);
  const malformed = await fetch(target, { method: "PUT", headers, body: JSON.stringify({ openAtLogin: "yes" }) });
  assert.equal(malformed.status, 400);
  assert.equal(entry.messages.some((message) => message.type === "set"), false, "no refused or malformed change reached the shell");
  const changed = await fetch(target, { method: "PUT", headers, body: JSON.stringify({ openAtLogin: true }) });
  assert.equal(changed.status, 202);
  assert.deepEqual(await entry.next("set"), { type: "set", openAtLogin: true });
  assert.equal((await (await fetch(target)).json()).openAtLogin, false, "the page shows the choice the shell applied, which the shell sends back");
  entry.send({ type: "desktop", openAtLogin: true });
  entry.send({ type: "sessions" });
  await entry.next("sessions");
  assert.equal((await (await fetch(target)).json()).openAtLogin, true);
});

test("§21 a page's confirmed quit closes the server, and the entry sends stopped with the reason quit", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const target = new URL("api/desktop/quit", entry.ready.url);
  const refused = await fetch(target, { method: "POST", headers: { "Content-Type": "application/json", Origin: target.origin }, body: "{}" });
  assert.equal(refused.status, 403);
  assert.ok(await readDiscovery(folder.directory), "a refused quit leaves the server running");
  await runningLaunch(folder, { checkout: path.join(folder.parent, "checkout") });
  const quit = await fetch(target, { method: "POST", headers: await writeHeaders(entry), body: "{}" });
  assert.equal(quit.status, 202);
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "quit" });
  assert.deepEqual(await entry.exited, { code: 0, signal: null });
});
