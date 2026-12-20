import { claudeAccountId, inCloudSession, thisClaudeAccount } from "../session/claude-account.mjs";
import { hostAvailability } from "../session/launch-hosts.mjs";
import { thisMachine } from "./gate-continuations.mjs";
import { listComputerRecords, writeRecord } from "./record-store.mjs";
import { validUntil } from "./view-validity.mjs";
import { parseStoreJson } from "./store-json.mjs";

// The computers of the person that can run sessions: each review app that runs on a computer with Claude Code or Codex says so in a
// shared record of its own, named by its machine id, which only that computer writes, so an answer can go to a computer that is not
// the one it was given on. The record holds no path, session id, or launch id.

const SCHEMA_VERSION = 1;
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const HOST_MAX = 255;
/** How often a running review app says again that its computer can run sessions. */
export const COMPUTER_RENEW_MS = 2 * 60 * 1000;
/** How long after it last said so a computer counts as online. */
export const COMPUTER_ONLINE_MS = 10 * 60 * 1000;

export interface ComputerRecord {
  schemaVersion: 1;
  machine: { id: string; host: string };
  account: string | null;
  can: { wake: boolean; newSession: boolean };
  seenAt: string;
}

const isRecord = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Writes this computer's record, which says what it can run, and returns it, or returns null and writes nothing for a review app that
 * runs in a Claude Code cloud session or that finds neither Claude Code nor Codex on its PATH.
 */
export async function writeComputer(projectRoot: string, env: NodeJS.ProcessEnv = process.env): Promise<ComputerRecord | null> {
  if (inCloudSession(env)) return null;
  const hosts = await hostAvailability({ env, acp: false });
  const found = (host: string) => hosts.some((item: any) => item.host === host && item.available);
  const claude = found("claude-code");
  const codex = found("codex");
  const antigravity = found("antigravity");
  if (!claude && !codex && !antigravity) return null;
  const [machine, account] = await Promise.all([thisMachine(env), thisClaudeAccount(env)]);
  const record: ComputerRecord = { schemaVersion: SCHEMA_VERSION, machine: { id: machine.id, host: machine.host }, account, can: { wake: claude && account !== null, newSession: claude || codex || antigravity }, seenAt: new Date().toISOString() };
  await writeRecord(projectRoot, { kind: "computer", id: machine.id }, computerContents(record));
  return record;
}

/** The computer record of the machine id that bytes hold, as a reader keeps it; throws an Error for one that a reader leaves out. */
export function readComputerBytes(id: string, bytes: Buffer | string) {
  const record = validComputer(parseStoreJson(bytes), id);
  if (record === null) throw new Error(`The computer record is not one of schemaVersion ${SCHEMA_VERSION} that names the machine ${id}.`);
  return record;
}

/** The bytes that a computer record is written as. */
export const computerContents = (record: ComputerRecord) => `${JSON.stringify(record, null, 2)}\n`;

function validComputer(value: any, id: string): ComputerRecord | null {
  if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION || !isRecord(value.machine) || value.machine.id !== id || !MACHINE_ID.test(id)) return null;
  if (typeof value.machine.host !== "string" || !value.machine.host.trim() || !isRecord(value.can) || typeof value.seenAt !== "string" || Number.isNaN(Date.parse(value.seenAt))) return null;
  return {
    schemaVersion: SCHEMA_VERSION,
    machine: { id, host: value.machine.host.trim().slice(0, HOST_MAX) },
    account: claudeAccountId(value.account),
    can: { wake: value.can.wake === true, newSession: value.can.newSession === true },
    seenAt: value.seenAt
  };
}

/** Every computer record that reads, by machine id; a damaged record, or one that names another machine id than its file, is left out. */
export async function readComputers(projectRoot: string): Promise<Map<string, ComputerRecord>> {
  // A computer's record changes no view's version, since each review app renews its own every COMPUTER_RENEW_MS, so a view that reads them holds that long.
  validUntil(Date.now() + COMPUTER_RENEW_MS);
  const records = await listComputerRecords(projectRoot).catch((): { id: string; bytes: Buffer }[] => []);
  const computers = new Map<string, ComputerRecord>();
  for (const { id, bytes } of records) {
    let value: any;
    try {
      value = parseStoreJson(bytes.toString("utf8"));
    } catch {
      continue;
    }
    const record = validComputer(value, id);
    if (record) computers.set(id, record);
  }
  return computers;
}

/** Whether a computer counts as online: it said it can run sessions within the last 10 minutes by this computer's clock. */
export const computerOnline = (record: ComputerRecord, now = Date.now()) => now - Date.parse(record.seenAt) <= COMPUTER_ONLINE_MS;

/**
 * The person's other computers: the records of this computer's Claude account whose machine id is not this computer's, latest seen
 * first, each with whether it is online. A computer that names no account is no one's, and an account that is not named has none.
 */
export function personsComputers(computers: Map<string, ComputerRecord>, { machineId, account, now = Date.now() }: { machineId: string | null; account: string | null; now?: number }) {
  if (account === null) return [];
  return [...computers.values()]
    .filter((record) => record.account === account && record.machine.id !== machineId)
    .sort((left, right) => Date.parse(right.seenAt) - Date.parse(left.seenAt))
    .map((record) => ({ ...record, online: computerOnline(record, now) }));
}

/**
 * Says that this computer can run sessions when the review app starts and again every 2 minutes while it runs, and returns stop.
 * A record that cannot be written is tried again at the next renewal.
 */
export function keepComputerRecord(projectRoot: () => string, env: () => NodeJS.ProcessEnv = () => process.env) {
  let stopped = false;
  const beat = () => {
    if (stopped) return;
    writeComputer(projectRoot(), env()).catch(() => {});
  };
  beat();
  const timer = setInterval(beat, COMPUTER_RENEW_MS);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
