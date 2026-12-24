import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { DIST, hostEnv } from "./personal-server.mjs";
import { defer } from "./teardown.mjs";
import { WAIT_MS } from "./wait.mjs";

// Drives the server's desktop entry as the desktop shell does: Node.js runs dist/server/desktop-entry.mjs with no arguments, and the two
// talk over its standard input and output, one JSON object per line. The fixture never ends the entry by a signal: its teardown sends
// stop and ends the entry's input, which the entry answers by closing its server, as the shell does.

export const ENTRY = path.join(DIST, "server", "desktop-entry.mjs");

/** Starts the entry in a state folder from stateFolder, with any extra environment; answers the entry's driver. */
export function startEntry(context, folder, extra = {}) {
  const child = spawn(process.execPath, [ENTRY], { cwd: folder.parent, env: hostEnv(folder, extra), stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const messages = [];
  const waiters = [];
  const lines = [];
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    lines.push(line);
    let message;
    try { message = JSON.parse(line); } catch { message = { type: "<not json>", line }; }
    messages.push(message);
    for (const waiter of [...waiters]) waiter();
  });
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  exited.then(() => { for (const waiter of [...waiters]) waiter(); });
  let read = 0;
  /** The next message, from where the last call to next stopped, that matches type and accept, or a failed assertion after the wait ceiling. */
  const next = (type, accept = () => true, { timeout = WAIT_MS * 4 } = {}) => new Promise((resolve, reject) => {
    const check = () => {
      for (let index = read; index < messages.length; index++) {
        if (messages[index].type === type && accept(messages[index])) {
          read = index + 1;
          waiters.splice(waiters.indexOf(check), 1);
          clearTimeout(timer);
          resolve(messages[index]);
          return;
        }
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        waiters.splice(waiters.indexOf(check), 1);
        clearTimeout(timer);
        reject(new Error(`The entry exited before it sent ${type}; it sent ${JSON.stringify(messages)} and wrote ${stderr}`));
      }
    };
    const timer = setTimeout(() => {
      waiters.splice(waiters.indexOf(check), 1);
      reject(new Error(`The entry sent no ${type}; it sent ${JSON.stringify(messages)} and wrote ${stderr}`));
    }, timeout);
    waiters.push(check);
    check();
  });
  const send = (message) => child.stdin.write(`${typeof message === "string" ? message : JSON.stringify(message)}\n`);
  defer(context, async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    // The entry may already be closing, as after a quit on the page, and then its input is a broken pipe; before teardown that still fails.
    child.stdin.on("error", (error) => { if (error.code !== "EPIPE") throw error; });
    try { send({ type: "stop" }); } catch {}
    child.stdin.end();
    await exited;
  });
  return { child, messages, lines, next, send, exited, stderr: () => stderr };
}

/** Starts the entry and waits for its ready message; answers the driver with that message. */
export async function readyEntry(context, folder, extra = {}) {
  const entry = startEntry(context, folder, extra);
  const ready = await entry.next("ready");
  return { ...entry, ready };
}

/** The write session token for a URL that carries a one-time grant in its fragment, exchanged as the review page exchanges it. */
export async function writeToken(url) {
  const opened = new URL(url);
  const grant = new URLSearchParams(opened.hash.slice(1)).get("write");
  assert.ok(grant, `the URL ${url} carries a write grant`);
  const root = opened.href.replace(/\/session\/([^/]+)\/.*$/, "/session/$1/");
  const answer = await fetch(new URL("api/write-session", root), { method: "POST", headers: { "Content-Type": "application/json", Origin: opened.origin }, body: JSON.stringify({ grant }) });
  assert.equal(answer.status, 200, await answer.clone().text());
  return (await answer.json()).token;
}

/**
 * Writes a launched session of this machine whose last run is running, as its supervisor records one: its supervisor is this test's
 * own process and its heartbeat is fresh. Answers the launch id.
 */
export async function runningLaunch(folder, { id = "launch-00000000000000a1", initiative = "export-retries", checkout } = {}) {
  const launch = path.join(folder.directory, "launches", id);
  await mkdir(launch, { recursive: true, mode: 0o700 });
  const now = new Date().toISOString();
  const run = { number: 1, cause: "launch", token: "0123456789abcdef0123456789abcdef", supervisorPid: process.pid, hostPid: process.pid, startedAt: now, heartbeatAt: now, outputAt: now, model: null, endedAt: null, exit: null, refusals: [], refusalCount: 0, hostError: null, stderr: null, stopGraceMs: 10000, stopRequestedAt: null };
  await writeFile(path.join(launch, "launch.json"), `${JSON.stringify({ id, initiative, host: "claude-code", checkout, store: `checkout:${checkout}`, createdAt: now, hostSessionId: "5b1d7e2a-6c3f-4a8e-9d21-7f0c3b9e4a16", runs: [run] }, null, 2)}\n`, { mode: 0o600 });
  return id;
}
