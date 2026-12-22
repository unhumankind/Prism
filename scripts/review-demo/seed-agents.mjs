// Agents at work for the review demo's Agents page: claims, ended launches, an ACP install record, and a no-result assistance gate.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createLaunchFolder, prepareLaunchesDirectory, storeLocation, writeArchiveMark, writeGateRecord, writeLaunchRecord, writeResultMarks } from "../../dist/server/session/launch-records.mjs";
import { noResultContext, noResultQuestion } from "../../dist/server/session/run-result.mjs";
import { readCoordinationState, updateCoordinationState } from "../../dist/server/workflow/state.mjs";

/**
 * Writes claims, ended launches, a sample ACP install, and a no-result gate into `projectRoot` and `agentsFolder`.
 * Called by seed.mjs --agents and by layout-check.mjs when reusing a cached seed.mjs template.
 */
export async function seedDemoAgents({ projectRoot, agentsFolder, waitedGate = null }) {
  const write = async (relative, content) => {
    const target = path.join(projectRoot, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  };
  let resolvedWaitedGate = waitedGate;
  if (resolvedWaitedGate === null) {
    const reports = await readCoordinationState({ projectRoot, initiative: "activity-reports" });
    resolvedWaitedGate = reports?.state?.pending?.[0]?.id ?? null;
  }

  const env = { ...process.env, PRISM_REVIEW_APP_DIR: agentsFolder };
  const now = Date.now();
  const at = (minutes) => new Date(now + minutes * 60000).toISOString();
  const holderOf = (session) => `session-${createHash("sha256").update(session).digest("hex").slice(0, 16)}`;
  const claim = (initiative, slug, { label, harness = null, client = null, model = null, activity = "implementation", minutesLeft, holder = null }) => write(`.prism/initiatives/${initiative}/claims/${slug}.json`, `${JSON.stringify({
    schemaVersion: 1, slug, holder: holder ?? `session-${createHash("sha256").update(`${initiative}/${slug}`).digest("hex").slice(0, 16)}`, label, ...(harness ? { harness } : {}), ...(client ? { client } : {}), ...(model ? { model } : {}),
    activity, claimedAt: at(minutesLeft - 60), renewedAt: at(minutesLeft - 30), expiresAt: at(minutesLeft), nonce: "0123456789abcdef01234567"
  }, null, 2)}\n`);
  await claim("activity-reports", "download", { label: "Dana on studio-mac", harness: "codex", client: "codex-mcp-client", model: "gpt-5.5", activity: "design", minutesLeft: 22 });
  await claim("retry-hardening", "timeout-retries", { label: "Claude on cloud-vm-1", harness: "claude-code", client: "Claude Code", model: "claude-opus-5-5", minutesLeft: 30 });
  await claim("retry-hardening", "retry-metrics", { label: "Claude on cloud-vm-2", client: "claude-code", minutesLeft: 17 });
  await claim("retry-hardening", "retry-dashboard", { label: "Claude on cloud-vm-3", client: "cli", minutesLeft: 9 });
  await claim("retry-hardening", "connection-retries", { label: "Michael on work-mac", harness: "claude-code", client: "Claude Code", model: "claude-opus-5", activity: "design", minutesLeft: -120 });

  await prepareLaunchesDirectory(env);
  const store = await storeLocation(projectRoot);
  const ended = ({ minutesAgo, ran, model, exit = { code: 0, signal: null }, ...rest }) => ({
    number: 1, cause: "launch", token: createHash("sha256").update(`${minutesAgo}/${model}`).digest("hex").slice(0, 32), supervisorPid: 0, hostPid: 0,
    startedAt: at(-minutesAgo - ran), heartbeatAt: at(-minutesAgo), outputAt: at(-minutesAgo), model, endedAt: at(-minutesAgo), exit,
    refusals: [], refusalCount: 0, hostError: null, stderr: null, stopGraceMs: 10000, stopRequestedAt: null, ...rest
  });
  const launch = async (number, initiative, host, hostSessionId, run, gates = null, archivedAt = null, results = null) => {
    const id = `launch-${createHash("sha256").update(`demo-${number}`).digest("hex").slice(0, 16)}`;
    const folder = await createLaunchFolder(env, id);
    await writeLaunchRecord(folder, { id, initiative, host, checkout: projectRoot, store, createdAt: run.startedAt, hostSessionId, runs: [run] });
    if (gates) await writeGateRecord(folder, gates);
    if (results) await writeResultMarks(folder, results);
    if (archivedAt) await writeArchiveMark(folder, { archivedAt, runs: 1 });
  };
  await launch(1, "search-indexing", "codex", "019a2f4e-5b1c-7d20-9e8f-3a4b5c6d7e8f", ended({ minutesAgo: 4, ran: 0.15, model: "gpt-5.5-codex", exit: { code: 1, signal: null }, hostError: "the model is not offered for this account." }));
  const waiting = "6b1f0c3e-2d4a-4e5b-8c7d-9e0f1a2b3c4d";
  await launch(2, "activity-reports", "claude-code", waiting, ended({ minutesAgo: 2, ran: 41, model: "claude-fable-5-2" }), resolvedWaitedGate ? { marks: [{ gate: resolvedWaitedGate, at: at(-2) }], answers: [] } : null);
  await claim("activity-reports", "authorize", { label: "Claude on this computer", harness: "claude-code", client: "Claude Code", model: "claude-fable-5-2", activity: "design", minutesLeft: 26, holder: holderOf(waiting) });
  await launch(3, "retry-hardening", "claude-code", "a7c9e1f3-5b7d-4f9a-8c2e-4d6f8a0b2c4e", ended({ minutesAgo: 6, ran: 12, model: "claude-opus-5-5", refusals: [{ tool: "Bash", reason: "Denied by auto mode." }], refusalCount: 1 }));
  await launch(4, "activity-reports", "claude-code", "c2e4a6b8-0d1f-4a3c-9e5b-7d9f1b3d5f70", ended({ minutesAgo: 35, ran: 26, model: "claude-opus-5-5" }));
  await launch(5, "retry-hardening", "claude-code", "d3f5b7c9-1e2a-4b4d-8f6c-8e0a2c4e6a81", ended({ minutesAgo: 52, ran: 7.7, model: "claude-sonnet-5-5", exit: { code: null, signal: "SIGTERM" }, stopRequestedAt: at(-52) }));
  await launch(6, "activity-reports", "claude-code", "e4a6c8d0-2f3b-4c5e-9a7d-9f1b3d5f7b92", ended({ minutesAgo: 60 * 49, ran: 54, model: "claude-fable-5-2" }), null, at(-60 * 48));

  // The ACP agent's install record, as a registry install writes it, so the session names the agent by its label.
  const version = path.join(agentsFolder, "agents", "gemini", "0.9.0");
  await mkdir(version, { recursive: true });
  await writeFile(path.join(version, "install.json"), JSON.stringify({ id: "gemini", name: "Gemini CLI", version: "0.9.0", authors: ["Demo Authors"], license: "Apache-2.0", source: "https://example.invalid/gemini", distribution: "binary", command: path.join(version, "missing-agent"), args: ["--acp"], env: {}, installedAt: at(-60 * 24) }));
  await writeFile(path.join(agentsFolder, "agents", "gemini", "current.json"), JSON.stringify({ version: "0.9.0" }));
  // The no-result gate is recorded as the launch's supervisor records it, with the run's last message.
  const current = await readCoordinationState({ projectRoot, initiative: "retry-hardening" });
  const message = "Should I raise the attempt timeout to 5 seconds, or keep 2 seconds and add a fourth attempt?";
  const asked = await updateCoordinationState({ projectRoot, initiative: "retry-hardening", expectedRevision: current.exists ? current.revision : null, changes: {
    gateOperations: [{ op: "ask", kind: "assistance", question: noResultQuestion("Gemini CLI", "retry-hardening"), context: noResultContext(message), artifacts: [] }]
  } });
  const gate = asked.openedGates?.[0]?.id;
  const run = { ...ended({ minutesAgo: 4, ran: 39, model: "gemini-3-pro" }), token: createHash("sha256").update("demo-no-result").digest("hex").slice(0, 16), settled: true };
  await launch(7, "retry-hardening", "acp-gemini", "sess-7f3a9c1e", run, { marks: [{ gate, at: at(-4) }], answers: [] }, null, { pauses: [], checks: [], noResult: [{ run: run.token, gate, failure: null, at: at(-4) }] });
}
