#!/usr/bin/env node
// The detached supervisor of one run of a launched session: node launch-supervisor.mjs <launch folder> <cause> <token>.
// It starts the run's host in the checkout, or a format migration run's host in the launch's own working folder outside it, with its own environment, which the starter prepared, holds the host's standard input,
// gives the host its prompt there and closes it once the host's work is over, reads the host's output, renews the heartbeat in the
// launch record, and records the run's end with the host's exit code and signal.
// It watches its launch folder for a stop request that names its run, and then sends the host the interrupt of the host's own Stop
// button, closes the host's input once the host answered it, and only when the host still runs after the grace period ends the host
// process itself through the handle of the child process it started. It starts, watches, and signals only the host process, never
// a process that the host started.
// It names its launch folder on its command line, so any process on this machine can find it.
// Each permission request of the host waits in the launch folder. A refusal that a review server of this machine writes there is
// answered to the host; an approval only asks this process to show the request's native dialog, and the host is allowed only the
// request whose dialog the person confirmed. When the run ends or is stopped, every request still waiting is refused and removed.
// After a run that exited 0, it resumes the session once when the person answered here, during the run, a gate that is still pending,
// and otherwise records a no-result gate for a run that ended normally without a result. Once its host started, it resolves the
// launch's unanswered no-result gate, since the session runs again.
// The run of a format migration run's session reports its end to that run: when the run was still open, each artifact without a proposal fails, and the run is finished with the rest.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeAtomically } from "../workflow/artifact-store.mjs";
import { ANSWERED_GATE_PATTERN, launchCoordinator, launchView, readLaunchRecord, readStopRequest, stopGraceMs, tokenVoided, withRunStartLock, writeLaunchRecord, HEARTBEAT_MS } from "./launch-records.mjs";
import { isAcpHost } from "./acp-agents.mjs";
import { askerResumeOf, hostArguments, hostConversation, hostEnvironment, migrationServerDefinition, MIGRATION_SERVER, redactSessionId, resolveHost, validHostSessionId } from "./launch-hosts.mjs";
import { approvalText, confirmApproval } from "./launch-confirmation.mjs";
import { permissionBroker, shownForm } from "./permission-requests.mjs";
import { nameProcess } from "../process-title.mjs";

// The tail of a host's standard error that a run keeps in run-<n>.stderr of its launch folder, with the host session id redacted.
const STDERR_KEEP = 64 * 1024;
const STDERR_LINE_MAX = 300;
// The raw tail held while the host runs: the kept size and as much again, so the id is redacted before the kept text is cut.
const STDERR_HELD = 2 * STDERR_KEEP;
// A stack frame: a line whose first word after spaces is `at`.
const STACK_FRAME = /^\s*at(\s|$)/;
const OUTPUT_DRAIN_MS = 2000;
// After a stop's forced end, the output is drained for at most this long past the stop's deadline, so the end is recorded in time.
const STOP_DRAIN_MS = 500;
const STOP_POLL_MS = 100;
// After the grace period, the forced end and the recording of the run's end finish within this long, inside the grace period
// and 5 seconds that a stop answers within.
const STOP_FINISH_MS = 2000;

// Forcibly ends the host process alone, through the handle of the child process that this supervisor started, on every platform:
// on POSIX SIGKILL reaches the host while Node has not reaped it, and on Windows the process that the handle holds is terminated,
// so neither a process that the host started nor one that reused an ended host's id is ever hit. Once Node has seen the host
// exit, the handle sends nothing; no process is ever ended by a looked-up process id.
function forceEndHost(child: any) {
  try { child.kill("SIGKILL"); } catch {}
}

/**
 * The text of run-<n>.stderr: the held raw tail with every named session id redacted, whatever its characters, then cut to its last
 * STDERR_KEEP bytes. A held tail that lost its start may begin inside an id, which no redaction matches, so the length of the longest
 * id, and the replacement characters of a split character, are dropped from its start after the redaction.
 */
export function keptStderr(held: Buffer, trimmed: boolean, ids: unknown[]) {
  const named = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  let text = named.reduce((value, id) => redactSessionId(value, id), held.toString("utf8"));
  if (trimmed) text = text.slice(Math.max(0, ...named.map((id) => id.length)) + 3);
  const bytes = Buffer.from(text, "utf8");
  return bytes.length > STDERR_KEEP ? bytes.subarray(bytes.length - STDERR_KEEP).toString("utf8") : text;
}

/** The last non-blank line of a host's standard error that is no stack frame, or null. */
export function lastReasonLine(text: string) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !STACK_FRAME.test(line)).at(-1) ?? null;
}

// The time of a stop request, never later than now.
function requestTime(request: any) {
  const at = Date.parse(request?.requestedAt ?? "");
  return Number.isFinite(at) ? Math.min(at, Date.now()) : Date.now();
}

// The initiative's title as the checkout's roadmap names it, in its shown form, or its id.
async function initiativeTitle(checkout: string, initiative: string) {
  const { readRoadmap } = await import("../workflow/roadmap.mjs");
  const roadmap: any = await readRoadmap(checkout).catch(() => null);
  const title = roadmap?.loaded?.record?.initiatives?.find((item: any) => item?.id === initiative)?.title;
  return typeof title === "string" && title ? shownForm(title) : initiative;
}

export async function superviseRun({ folder, cause, token, env = process.env }: { folder: string; cause: any; token: string; env?: NodeJS.ProcessEnv }) {
  let queue = Promise.resolve();
  const update = (change: any) => {
    queue = queue.then(async () => {
      const record = await readLaunchRecord(folder);
      if (!record) return;
      change(record);
      await writeLaunchRecord(folder, record);
    }).catch(() => {});
    return queue;
  };
  const failStart = (message: any) => update((record: any) => {
    record.startFailure = { token, message, at: new Date().toISOString() };
    if (record.starting?.token === token) delete record.starting;
  });

  const record = await readLaunchRecord(folder);
  if (!record) return;
  // A resumed asker of a gate continues its own session from its first run, under the id it kept; that first run says its gate has an answer.
  const asker = askerResumeOf(record.askerResume);
  const resume = record.runs.length > 0 || asker !== null;
  // A start on an ACP agent is marked before the agent's current version is read, so that no sweep or update of any process removes a
  // version folder while this run has not yet recorded the version it starts on; the run's record replaces the mark.
  if (isAcpHost(record.host)) {
    await update((current: any) => { current.starting = { token, supervisorPid: process.pid, at: new Date().toISOString() }; });
  }
  const resolved = await resolveHost(record.host, env);
  if (!resolved?.available) {
    await failStart(resolved?.reason ?? `Unknown host ${record.host}.`);
    return;
  }
  if (resume && !validHostSessionId(record.hostSessionId)) {
    await failStart("The session never reported its host session id, so it cannot be resumed.");
    return;
  }
  // Every run, the first and each resume, passes the choice that the launch recorded, never the settings of the moment.
  const coordinator = launchCoordinator(record);
  if (!coordinator) {
    await failStart("The session's recorded model choice is not one Prism can pass to a host.");
    return;
  }
  // An ACP agent runs with the arguments and environment of its declaration or install record.
  const acp: any = (resolved as any).acp ?? null;
  // The version folder of a registry agent that this run starts on, which an update or sweep never removes while the run runs.
  const agentVersion: string | null = acp?.install ? path.basename(acp.install.folder) : null;
  // A format migration run's session works only in the launch's own folder, never in the checkout.
  const workFolder = typeof record.migrationRun === "string" ? record.workdir : record.checkout;
  if (typeof workFolder !== "string" || !workFolder) {
    await failStart("The format migration run's launch has no working folder of its own, so its session cannot start.");
    return;
  }
  // A format migration run's session has one MCP server, Prism's own scoped to the run, which Claude Code reads from the launch's own folder.
  const migration = typeof record.migrationRun === "string";
  const migrationServer = migration ? migrationServerDefinition({ run: record.migrationRun, project: record.checkout, launch: record.id, env }) : null;
  let mcpConfig: string | null = null;
  if (migration) {
    mcpConfig = path.join(folder, "mcp-config.json");
    await writeFile(mcpConfig, `${JSON.stringify({ mcpServers: { [MIGRATION_SERVER]: migrationServer } }, null, 2)}\n`, { mode: 0o600 });
  }
  let args: string[];
  try {
    args = hostArguments({ host: record.host, hostSessionId: record.hostSessionId, resume, coordinator, access: record.access ?? "full", readRoots: record.readRoots ?? [],
      // A format migration run's Claude Code session is denied every read of the checkout, whatever the person's own settings allow.
      deniedRoots: migration ? [record.checkout] : [], mcpConfig, acp });
  } catch (error) {
    await failStart(error.message);
    return;
  }
  const number = record.runs.length + 1;
  const graceMs = stopGraceMs(env);
  let stderr = Buffer.alloc(0);
  let stderrTrimmed = false;
  // What the run's conversation found once the host ended: whether the host ended normally by its own facts, and its last message.
  let ending: { normal: boolean; lastMessage: string | null } | null = null;

  // Every listener is attached as soon as the host process exists, so no early output or exit is missed.
  const watch = (child: any) => {
    // The host's input is written only through the conversation, which closes it once the host's work is over.
    child.stdin.on("error", () => {});
    // This process shows each approval's native dialog itself, from the request it keeps in memory, and allows only a confirmed one.
    const permissions = permissionBroker({
      folder,
      launch: record.id,
      run: token,
      host: record.host,
      hostLabel: resolved.label,
      confirm: async ({ action, reason }) => confirmApproval({ text: approvalText({ initiative: record.initiative === null ? null : await initiativeTitle(record.checkout, record.initiative), artifact: asker?.artifact ?? null, host: resolved.label, action, reason }), env })
    });
    const conversation = hostConversation(record.host, {
      permissions,
      acp: acp ? { label: resolved.label, autoMode: acp.autoMode ?? null, env, launch: record.id } : record.host === "antigravity" ? { label: resolved.label, autoMode: null, env, launch: record.id } : null,
      initiative: record.initiative,
      migrationRun: record.migrationRun ?? null,
      access: record.access ?? "full",
      readRoots: record.readRoots ?? [],
      migrationServer,
      checkout: workFolder,
      hostSessionId: record.hostSessionId,
      resume,
      coordinator,
      // Only the first run starts from the answered gate; a resume continues the conversation that already acted on it.
      asker,
      askerAnswered: record.runs.length === 0,
      answeredGate: !resume && typeof record.answeredGate === "string" && ANSWERED_GATE_PATTERN.test(record.answeredGate) ? record.answeredGate : null,
      send: (message) => child.stdin.write(`${JSON.stringify(message)}\n`),
      closeInput: () => child.stdin.end(),
      onSessionId: (id) => update((current: any) => { if (!current.hostSessionId) current.hostSessionId = id; }),
      // The run's model is recorded as soon as the host names it, so a running launch already shows it.
      onModel: (model) => update((current: any) => {
        const run = current.runs.find((entry: any) => entry.token === token);
        if (run) run.model = model;
      })
    });
    let started = false;
    let heartbeat: any = null;
    let spoke = false;
    let exited = false;
    let stopping: any = null;
    let stopDeadline: any = null;
    let stopPoll: any = null;
    let markExited: any;
    const hostEnded = new Promise<void>((done) => { markExited = done; });
    let markSpawned: any;
    const spawned = new Promise<void>((done) => { markSpawned = done; });
    const ended = new Promise<void>((resolve) => {
      child.on("error", (error: any) => {
        if (started) return;
        failStart(`${resolved.label} could not be started: ${error.message}`).then(() => { markSpawned(false); resolve(); });
      });
      child.once("spawn", () => {
        started = true;
        conversation.start();
        const at = new Date().toISOString();
        update((current: any) => {
          delete current.startFailure;
          if (current.starting?.token === token) delete current.starting;
          current.runs.push({ number, cause, token, supervisorPid: process.pid, hostPid: child.pid, ...(acp ? { agentVersion } : {}), startedAt: at, heartbeatAt: at, outputAt: null, model: null, endedAt: null, exit: null, refusals: [], refusalCount: 0, hostError: null, stderr: null, stopGraceMs: graceMs, stopRequestedAt: null });
        }).then(() => markSpawned(true));
        heartbeat = setInterval(() => update((current: any) => {
          const run = current.runs.find((entry: any) => entry.token === token);
          if (run && !run.endedAt) run.heartbeatAt = new Date().toISOString();
        }), HEARTBEAT_MS);
        // A stop request counts only for this run's token; the stop is recorded before the host is asked to end.
        let checking = false;
        stopPoll = setInterval(async () => {
          void permissions.poll();
          if (checking || stopping || exited) return;
          checking = true;
          try {
            const request = await readStopRequest(folder);
            if (request?.token !== token || stopping || exited) return;
            // The grace period and the stop's deadline count from the request, not from this poll.
            const requested = requestTime(request);
            stopDeadline = requested + graceMs + STOP_FINISH_MS;
            const requestedAt = new Date().toISOString();
            stopping = update((current: any) => {
              const run = current.runs.find((entry: any) => entry.token === token);
              if (run && !run.endedAt && !run.stopRequestedAt) run.stopRequestedAt = requestedAt;
            }).then(async () => {
              // The host's own interrupt; the conversation closes the input once the host answers it, so the host exits by itself.
              if (!exited) conversation.interrupt();
              let timer;
              await Promise.race([hostEnded, new Promise<void>((done) => { timer = setTimeout(done, Math.max(0, requested + graceMs - Date.now())); })]);
              clearTimeout(timer);
              // The end goes through the held child process handle, which no longer reaches anything once the host has exited.
              if (!exited) forceEndHost(child);
            }).catch(() => {});
          } finally {
            checking = false;
          }
        }, STOP_POLL_MS);
      });
      child.stdout.on("data", (chunk: any) => {
        conversation.push(chunk);
        if (spoke) return;
        spoke = true;
        const at = new Date().toISOString();
        update((current: any) => {
          const run = current.runs.find((entry: any) => entry.token === token);
          if (run && !run.outputAt) run.outputAt = at;
        });
      });
      child.stderr.on("data", (chunk: any) => {
        stderr = Buffer.concat([stderr, chunk]);
        if (stderr.length > STDERR_HELD) {
          stderr = stderr.subarray(stderr.length - STDERR_HELD);
          stderrTrimmed = true;
        }
      });
      const drained = new Promise<void>((done) => {
        let open = 2;
        const one = () => { open -= 1; if (open === 0) done(); };
        child.stdout.once("close", one);
        child.stderr.once("close", one);
      });
      child.once("exit", async (code: any, signal: any) => {
        exited = true;
        markExited();
        clearInterval(stopPoll);
        if (!started) return;
        const endedAt = new Date().toISOString();
        if (stopping) await stopping;
        const drainMs = stopDeadline === null ? OUTPUT_DRAIN_MS : Math.min(OUTPUT_DRAIN_MS, Math.max(0, stopDeadline + STOP_DRAIN_MS - Date.now()));
        let drainTimer;
        await Promise.race([drained, new Promise<void>((done) => { drainTimer = setTimeout(done, drainMs); })]);
        clearTimeout(drainTimer);
        // A stop request for this run that the poll had not read yet when the host ended still makes the end a stopped one,
        // while a request written after the host ended on its own, during the drain, leaves the end as the host's.
        const read = stopping ? null : await readStopRequest(folder);
        const request = read?.token === token && requestTime(read) <= Date.parse(endedAt) ? read : null;
        conversation.end();
        await permissions.close();
        clearInterval(heartbeat);
        const { facts } = conversation;
        // The id is replaced before the text is cut, so no cut leaves part of it behind.
        const kept = keptStderr(stderr, stderrTrimmed, [record.hostSessionId, facts.hostSessionId, facts.agentSessionId]);
        await writeAtomically(path.join(folder, `run-${number}.stderr`), kept, { mode: 0o600 }).catch(() => {});
        const acpMetrics = Boolean(acp) || record.host === "antigravity";
        // An ACP agent's run ends normally only when its prompt answered end_turn.
        ending = { normal: acpMetrics ? facts.settled && facts.stopReason === "end_turn" : true, lastMessage: facts.lastMessage };
        // The check is marked before the end, so the run never shows as finished before Prism checked its result.
        const { markResultCheck } = await import("./launched-sessions.mjs");
        await markResultCheck({ id: record.id, token, env }).catch(() => {});
        await update((current: any) => {
          if (!current.hostSessionId && facts.hostSessionId) current.hostSessionId = facts.hostSessionId;
          const run = current.runs.find((entry: any) => entry.token === token);
          if (!run) return;
          const last = lastReasonLine(redactSessionId(kept, current.hostSessionId));
          Object.assign(run, { endedAt, model: facts.model, exit: { code: code ?? null, signal: signal ?? null }, refusals: facts.refusals, refusalCount: facts.refusalCount, hostError: facts.hostError, failure: facts.failure, stderr: last?.slice(0, STDERR_LINE_MAX) ?? null, ...(acpMetrics ? { usage: facts.usage, settled: facts.settled, ownToolAllows: facts.ownToolAllows } : {}) });
          if (!run.stopRequestedAt && request) run.stopRequestedAt = new Date(requestTime(request)).toISOString();
        });
        resolve();
      });
    });
    return { spawned, ended };
  };

  // The host starts only under the run-start lock and only while the starter has not voided this token,
  // and the run is recorded before the lock is released, so a starter that gives up either sees the run or stops this start.
  const started: any = await withRunStartLock(folder, async () => {
    const current = await readLaunchRecord(folder);
    if (!current || tokenVoided(current, token)) return null;
    if (acp?.install && !existsSync(acp.install.folder)) {
      await failStart(`${resolved.label} could not be started: its version ${agentVersion} is no longer installed.`);
      return null;
    }
    let child;
    try {
      child = (spawn as any)(resolved.command, [...resolved.prefix, ...args], { cwd: workFolder, env: acp ? hostEnvironment(env, record.id, null, null, acp) : env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      await failStart(`${resolved.label} could not be started: ${error.message}`);
      return null;
    }
    const watched = watch(child);
    await watched.spawned;
    // Wrapped, so the lock is released once the run is recorded rather than when the host ends.
    return { ended: watched.ended };
  });
  if (!started) await update((current: any) => { if (current.starting?.token === token) delete current.starting; });
  // A new run of the launch, for any cause, closes the launch's unanswered no-result gate once its host started.
  if (started) {
    const { withdrawRunQuestions } = await import("./launched-sessions.mjs");
    await withdrawRunQuestions({ id: record.id, env }).catch(() => {});
    await started.ended;
  }
  await queue;
  // Once this run ended, the earlier versions of its registry agent that no other session runs on are removed, whichever process updated it.
  if (started && agentVersion !== null) {
    const { sweepUnusedVersions } = await import("./agent-installs.mjs");
    await sweepUnusedVersions(env, [acp.id]);
  }
  if (started && typeof record.migrationRun === "string") {
    await reportRunEnd(folder, token).catch(() => {});
    return;
  }
  // A run that exited 0 with an answer given here while it ran, whose gate is still pending, is resumed once for that answer;
  // only then does Prism check whether a run that ended normally ended with a result, and record its no-result gate when it did not.
  if (started) {
    const { resumeForAnswers, settleRunResult } = await import("./launched-sessions.mjs");
    const resumed = await resumeForAnswers({ id: record.id, token, env }).catch(() => false);
    const ended = ending as { normal: boolean; lastMessage: string | null } | null;
    await settleRunResult({ id: record.id, token, normal: ended?.normal === true, resumed, lastMessage: ended?.lastMessage ?? null, env }).catch(() => {});
  }
}

// The end of a format migration run's session, as its launch view states it, reaches the run as a finish: in a run that is still open, only the artifacts without a proposal fail with it.
async function reportRunEnd(folder: any, token: any) {
  const record = await readLaunchRecord(folder);
  const run = record?.runs.find((entry: any) => entry.token === token);
  if (!run?.endedAt || record.runs.at(-1) !== run) return;
  const view = launchView(record);
  const exit = run.exit?.signal ? `signal ${run.exit.signal}` : `exit code ${run.exit?.code ?? "unknown"}`;
  // The same reason as launchEndReason gives, read here from the run this supervisor ran.
  const reason = view.reason ?? (view.state === "stopped" ? `${view.hostLabel} was stopped.` : `${view.hostLabel} ended with ${exit}.`);
  const { sessionEnded } = await import("../workflow/migration-runs.mjs");
  await sessionEnded(record.checkout, record.migrationRun, { launch: record.id, reason, endedAt: run.endedAt });
}

const [folder, cause, token] = process.argv.slice(2);
if (folder && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The title names the launch the supervisor runs, by the name of its folder, since the title takes the place of the command line that named it.
  nameProcess("run", path.basename(folder));
  // Errors are caught so a failing write never leaves an unhandled rejection behind; the launch view then shows the lost supervision.
  superviseRun({ folder, cause: ["launch", "person", "gate"].includes(cause) ? cause : "person", token: token ?? "" }).catch(() => {}).finally(() => process.exit(0));
}
