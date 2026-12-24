import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { RELEASE, control, fakeServer, readDiscovery, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry, runningLaunch, startEntry, writeToken } from "./fixtures/desktop-entry.mjs";

// The server's desktop entry, as the desktop shell runs it: it starts the personal server with the desktop starter mark, answers the
// shell's messages, and stops only by closing that server. Clauses are those of the local-alpha contract.

const health = async (folder) => {
  const discovery = await readDiscovery(folder.directory);
  return (await control(discovery, "/control/health")).body;
};

test("§6 the entry says where its environment came from, then ready with the server's URL and release, and the server names the desktop app as its starter", async (context) => {
  const folder = await stateFolder(context);
  const entry = startEntry(context, folder);
  const environment = await entry.next("environment");
  assert.ok(["login-shell", "inherited"].includes(environment.source), JSON.stringify(environment));
  assert.equal(entry.messages[0].type, "environment", "the environment message is the entry's first line");
  const ready = await entry.next("ready");
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+\/session\/[A-Za-z0-9_-]+\/$/);
  assert.equal(ready.release, RELEASE);
  const discovery = await readDiscovery(folder.directory);
  assert.equal(new URL(ready.url).port, String(discovery.port));
  const answer = await health(folder);
  assert.equal(answer.startedBy, "desktop");
  assert.equal(answer.pluginVersion, RELEASE);
  assert.notEqual(answer.pid, process.pid);
  assert.equal(answer.pid, entry.child.pid, "the entry's own process runs the server");
});

test("§7 the entry asks a running personal server to close with a hand-off and starts once it has closed", async (context) => {
  const folder = await stateFolder(context);
  const before = await startApp(folder);
  const entry = await readyEntry(context, folder);
  const after = await health(folder);
  assert.equal(after.startedBy, "desktop");
  assert.notEqual(after.pid, before.pid);
  assert.equal(new URL(entry.ready.url).port, String(before.port), "the hand-off keeps the port, so open tabs reconnect");
});

test("§7 a running server that does not close stops the entry with its reason, and the entry ends no process", async (context) => {
  const folder = await stateFolder(context);
  const fake = await fakeServer(context, folder, { answer: (request) => (request.route === "/control/shutdown" ? { status: 200, body: {} } : null) });
  const entry = startEntry(context, folder, { PRISM_DESKTOP_REPLACE_WAIT_MS: "500" });
  const stopped = await entry.next("stopped");
  assert.equal(stopped.reason, "another Prism server did not close");
  assert.equal((await entry.exited).code, 1);
  assert.ok(fake.requests.some((request) => request.route === "/control/shutdown" && request.body?.handoff === true), "the entry asked the server to close with a hand-off");
  assert.equal(entry.messages.some((message) => message.type === "ready"), false);
});

test("§8 sessions lists every launched session of this machine that runs, with its initiative and checkout", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "sessions" });
  assert.deepEqual(await entry.next("sessions"), { type: "sessions", running: [] });
  const checkout = path.join(folder.parent, "checkout");
  const id = await runningLaunch(folder, { checkout });
  entry.send({ type: "sessions" });
  assert.deepEqual(await entry.next("sessions"), { type: "sessions", running: [{ id, title: "export-retries", project: checkout }] });
});

test("§9 open answers the server's URL at a place with a fresh one-time write grant, and ready's URL for a place outside it", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "open", place: "?artifact=attention" });
  const first = await entry.next("open");
  const url = new URL(first.url);
  assert.equal(`${url.origin}${url.pathname}${url.search}`, `${entry.ready.url}?artifact=attention`);
  assert.ok(await writeToken(first.url), "the grant opens a write session");
  entry.send({ type: "open", place: null });
  const second = await entry.next("open");
  assert.equal(second.url.split("#")[0], entry.ready.url);
  assert.notEqual(new URL(second.url).hash, url.hash, "each open carries its own grant");
  entry.send({ type: "open", place: "../../control/health" });
  assert.equal((await entry.next("open")).url.split("#")[0], entry.ready.url);
  entry.send({ type: "open", place: "http://example.com/" });
  assert.equal((await entry.next("open")).url.split("#")[0], entry.ready.url);
});

test("§10 quit with no running session stops the server as stop does, with the reason quit", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "quit" });
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "quit" });
  assert.equal((await entry.exited).code, 0);
  assert.equal(await readDiscovery(folder.directory), null, "the server removed its discovery file as it closed");
});

test("§10 quit while a session runs asks for confirmation at the quit place and changes nothing", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const checkout = path.join(folder.parent, "checkout");
  const id = await runningLaunch(folder, { checkout });
  entry.send({ type: "quit" });
  const confirm = await entry.next("confirm");
  assert.deepEqual(confirm.running, [{ id, title: "export-retries", project: checkout }]);
  assert.equal(confirm.url.split("#")[0], `${entry.ready.url}?desktop=quit`);
  assert.ok(await writeToken(confirm.url));
  assert.equal((await health(folder)).startedBy, "desktop", "the server still runs");
  assert.equal(entry.messages.some((message) => message.type === "stopped"), false);
});

test("§11 stop closes the server, then the entry sends stopped and exits 0", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send({ type: "stop" });
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "stop" });
  assert.deepEqual(await entry.exited, { code: 0, signal: null });
  assert.equal(await readDiscovery(folder.directory), null);
});

test("§11 the end of the entry's input stops the server as stop does, with the reason input closed", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.child.stdin.end();
  assert.deepEqual(await entry.next("stopped"), { type: "stopped", reason: "input closed" });
  assert.deepEqual(await entry.exited, { code: 0, signal: null });
});

test("§12 a browser open that the server makes for a session is sent to the shell as show and opens no browser", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  const discovery = await readDiscovery(folder.directory);
  const answer = await control(discovery, "/control/present", { method: "POST", body: { open: true, acceptsGrant: false } });
  assert.equal(answer.status, 200, answer.raw);
  assert.equal(answer.body.open, true, "the server counts the window as opened");
  const shown = await entry.next("show");
  assert.equal(shown.url.split("#")[0], entry.ready.url);
  assert.ok(await writeToken(shown.url), "the shown URL carries its own write grant");
});

test("§13 a line that is not a JSON object, or a message of an unknown type, is answered by an error and changes nothing", async (context) => {
  const folder = await stateFolder(context);
  const entry = await readyEntry(context, folder);
  entry.send("not json");
  assert.deepEqual(await entry.next("error"), { type: "error", message: "not a JSON object" });
  entry.send({ type: "teleport" });
  assert.deepEqual(await entry.next("error"), { type: "error", message: "unknown message type teleport" });
  entry.send([1, 2]);
  assert.deepEqual(await entry.next("error"), { type: "error", message: "not a JSON object" });
  assert.equal((await health(folder)).startedBy, "desktop");
  entry.send({ type: "sessions" });
  assert.deepEqual(await entry.next("sessions"), { type: "sessions", running: [] });
  assert.equal(entry.messages.some((message) => message.type === "stopped"), false);
});
