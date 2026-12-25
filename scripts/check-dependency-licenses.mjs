import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// Evaluates an SPDX expression: OR needs one acceptable side, AND needs both, and parentheses group.
export function satisfies(expression, accepts) {
  const tokens = String(expression).replace(/[()]/g, " $& ").trim().split(/\s+/);
  let position = 0;
  const primary = () => {
    if (tokens[position] === "(") { position++; const value = or(); position++; return value; }
    let id = tokens[position++];
    if (tokens[position] === "WITH") position += 2;
    return accepts(id);
  };
  const and = () => { let value = primary(); while (tokens[position] === "AND") { position++; value = primary() && value; } return value; };
  const or = () => { let value = and(); while (tokens[position] === "OR") { position++; value = and() || value; } return value; };
  return or();
}

const matches = (patterns, id) => patterns.some(pattern => pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern);

// A package that is not dev-only reaches users and must carry an allowed license; a dev-only package must not carry a forbidden one.
export function violations(lockfile, policy) {
  const found = [];
  for (const [location, entry] of Object.entries(lockfile.packages ?? {})) {
    if (!location) continue;
    const name = entry.name ?? location.replace(/^.*node_modules\//, "");
    const license = typeof entry.license === "string" && entry.license.trim() ? entry.license.trim() : "UNKNOWN";
    if (Object.hasOwn(policy.approved, name)) continue;
    const ships = !entry.dev;
    const acceptable = ships
      ? satisfies(license, id => matches(policy.allowed, id))
      : satisfies(license, id => !matches(policy.notAllowed, id));
    if (!acceptable) found.push({ name, version: entry.version, license, ships });
  }
  return found;
}

// The crates of a Cargo lockfile that have a source; one without a source is the workspace's own.
export function lockedCrates(lockfile) {
  const crates = [];
  let entry = null;
  for (const line of lockfile.split(/\r?\n/)) {
    if (line.startsWith("[")) {
      entry = line.trim() === "[[package]]" ? {} : null;
      if (entry) crates.push(entry);
      continue;
    }
    const field = entry && /^(name|version|source) = "(.*)"$/.exec(line);
    if (field) entry[field[1]] = field[2];
  }
  return crates.filter(crate => crate.source);
}

// Every crate ships inside the desktop app; a crate that the table does not record has the license null.
export function crateViolations(lockfile, crates, policy) {
  const allowed = [...policy.allowed, ...Object.keys(policy.approvedLicenses ?? {})];
  const found = [];
  for (const { name, version } of lockedCrates(lockfile)) {
    const key = `${name}@${version}`;
    const license = Object.hasOwn(crates, key) ? crates[key] : null;
    if (license !== null && (Object.hasOwn(policy.approved, name) || satisfies(license, id => matches(allowed, id)))) continue;
    found.push({ name, version, license, ships: true });
  }
  return found;
}

// The license table entries of one `cargo metadata` result; crates published before SPDX expressions separate a choice with a slash.
export function recordedCrates(metadata) {
  return metadata.packages.filter(crate => crate.source).map(({ name, version, license }) =>
    [`${name}@${version}`, license?.trim() ? license.trim().replace(/\s*\/\s*/g, " OR ") : "UNKNOWN"]);
}

function cargoMetadata(folder) {
  return new Promise((resolve, reject) => execFile("cargo", ["metadata", "--locked", "--format-version", "1"], { cwd: folder, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(new Error(`cargo metadata failed in ${folder}: ${stderr.trim() || error.message}`));
    else resolve(JSON.parse(stdout));
  }));
}

async function recordCargo(root, policy) {
  const entries = [];
  for (const file of policy.cargoLockfiles) entries.push(...recordedCrates(await cargoMetadata(path.dirname(path.join(root, file)))));
  const crates = Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  await writeFile(path.join(root, "scripts/cargo-licenses.json"), `${JSON.stringify({ schemaVersion: 1, crates }, null, 2)}\n`);
  console.log(`Recorded the licenses of ${Object.keys(crates).length} crates in scripts/cargo-licenses.json.`);
}

async function check(root, policy) {
  const { crates } = JSON.parse(await readFile(path.join(root, "scripts/cargo-licenses.json"), "utf8"));
  const found = [];
  for (const file of policy.lockfiles) {
    const lockfile = JSON.parse(await readFile(path.join(root, file), "utf8"));
    found.push(...violations(lockfile, policy).map(entry => ({ file, ...entry })));
  }
  for (const file of policy.cargoLockfiles) {
    const lockfile = await readFile(path.join(root, file), "utf8");
    found.push(...crateViolations(lockfile, crates, policy).map(entry => ({ file, ...entry })));
  }
  for (const { file, name, version, license, ships } of found) {
    console.error(license === null
      ? `${file}: ${name}@${version} has no recorded license; run node scripts/check-dependency-licenses.mjs --record-cargo`
      : `${file}: ${name}@${version} is licensed ${license}, which is not allowed for a ${ships ? "shipped" : "development-only"} dependency.`);
  }
  if (found.length) {
    console.error("See Dependencies in CONTRIBUTING.md; an approved exception goes in scripts/dependency-licenses.json.");
    process.exitCode = 1;
    return;
  }
  console.log(`Dependency licenses follow the policy in ${policy.lockfiles.length} lockfiles and ${policy.cargoLockfiles.length} Cargo lockfile(s).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { root: { type: "string" }, "record-cargo": { type: "boolean" } } });
    const root = path.resolve(values.root ?? fileURLToPath(new URL("..", import.meta.url)));
    const policy = JSON.parse(await readFile(path.join(root, "scripts/dependency-licenses.json"), "utf8"));
    await (values["record-cargo"] ? recordCargo : check)(root, policy);
  } catch (error) {
    console.error(`check:licenses: ${error.message}`);
    process.exitCode = 1;
  }
}
