// Generated from src/server/workflow/computers.mts by scripts/native-build/compile.mjs.
import { claudeAccountId, inCloudSession, thisClaudeAccount } from "../session/claude-account.mjs";
import { hostAvailability } from "../session/launch-hosts.mjs";
import { thisMachine } from "./gate-continuations.mjs";
import { listComputerRecords, writeRecord } from "./record-store.mjs";
import { validUntil } from "./view-validity.mjs";
import { parseStoreJson } from "./store-json.mjs";
const SCHEMA_VERSION = 1;
const MACHINE_ID = /^machine-[0-9a-f]{16}$/;
const HOST_MAX = 255;
const COMPUTER_RENEW_MS = 2 * 60 * 1e3;
const COMPUTER_ONLINE_MS = 10 * 60 * 1e3;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
async function writeComputer(projectRoot, env = process.env) {
  if (inCloudSession(env)) return null;
  const hosts = await hostAvailability({ env, acp: false });
  const found = (host) => hosts.some((item) => item.host === host && item.available);
  const claude = found("claude-code");
  const codex = found("codex");
  const antigravity = found("antigravity");
  if (!claude && !codex && !antigravity) return null;
  const [machine, account] = await Promise.all([thisMachine(env), thisClaudeAccount(env)]);
  const record = { schemaVersion: SCHEMA_VERSION, machine: { id: machine.id, host: machine.host }, account, can: { wake: claude && account !== null, newSession: claude || codex || antigravity }, seenAt: (/* @__PURE__ */ new Date()).toISOString() };
  await writeRecord(projectRoot, { kind: "computer", id: machine.id }, computerContents(record));
  return record;
}
function readComputerBytes(id, bytes) {
  const record = validComputer(parseStoreJson(bytes), id);
  if (record === null) throw new Error(`The computer record is not one of schemaVersion ${SCHEMA_VERSION} that names the machine ${id}.`);
  return record;
}
const computerContents = (record) => `${JSON.stringify(record, null, 2)}
`;
function validComputer(value, id) {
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
async function readComputers(projectRoot) {
  validUntil(Date.now() + COMPUTER_RENEW_MS);
  const records = await listComputerRecords(projectRoot).catch(() => []);
  const computers = /* @__PURE__ */ new Map();
  for (const { id, bytes } of records) {
    let value;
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
const computerOnline = (record, now = Date.now()) => now - Date.parse(record.seenAt) <= COMPUTER_ONLINE_MS;
function personsComputers(computers, { machineId, account, now = Date.now() }) {
  if (account === null) return [];
  return [...computers.values()].filter((record) => record.account === account && record.machine.id !== machineId).sort((left, right) => Date.parse(right.seenAt) - Date.parse(left.seenAt)).map((record) => ({ ...record, online: computerOnline(record, now) }));
}
function keepComputerRecord(projectRoot, env = () => process.env) {
  let stopped = false;
  const beat = () => {
    if (stopped) return;
    writeComputer(projectRoot(), env()).catch(() => {
    });
  };
  beat();
  const timer = setInterval(beat, COMPUTER_RENEW_MS);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
export {
  COMPUTER_ONLINE_MS,
  COMPUTER_RENEW_MS,
  computerContents,
  computerOnline,
  keepComputerRecord,
  personsComputers,
  readComputerBytes,
  readComputers,
  writeComputer
};
