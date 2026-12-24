import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { lockedCrates, recordedCrates } from "./check-dependency-licenses.mjs";

const SCRIPT = fileURLToPath(new URL("./check-dependency-licenses.mjs", import.meta.url));

test("a Cargo lockfile with Windows line ends and other tables gives only its crates with a source", () => {
  const lock = ["version = 4", "", "[[package]]", 'name = "own"', 'version = "0.1.0"', "", "[[package]]", 'name = "serde"', 'version = "1.0.0"', 'source = "registry+x"', "", "[[patch.unused]]", 'name = "other"', 'version = "2.0.0"', 'source = "registry+x"', ""].join("\r\n");
  assert.deepEqual(lockedCrates(lock), [{ name: "serde", version: "1.0.0", source: "registry+x" }]);
});

test("recorded crates turn a slash into OR and a missing license into UNKNOWN", () => {
  const packages = [
    { name: "own", version: "0.1.0", source: null, license: "Apache-2.0" },
    { name: "old", version: "1.0.0", source: "registry+x", license: "MIT/Apache-2.0" },
    { name: "bare", version: "1.0.0", source: "registry+x", license: null },
  ];
  assert.deepEqual(recordedCrates({ packages }), [["old@1.0.0", "MIT OR Apache-2.0"], ["bare@1.0.0", "UNKNOWN"]]);
});

test("--record-cargo writes the crates of every listed workspace with sorted keys", { skip: process.platform === "win32" && "the stand-in cargo is a shell script" }, async (context) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "prism-record-cargo-"));
  context.after(() => rm(folder, { recursive: true, force: true }));
  for (const name of ["scripts", "bin", "one", "two"]) await mkdir(path.join(folder, name));
  await writeFile(path.join(folder, "scripts/dependency-licenses.json"), JSON.stringify({ cargoLockfiles: ["one/Cargo.lock", "two/Cargo.lock"] }));
  const crate = name => ({ name, version: "1.0.0", source: "registry+x", license: "MIT" });
  await writeFile(path.join(folder, "one/metadata.json"), JSON.stringify({ packages: [crate("zeta"), crate("beta")] }));
  await writeFile(path.join(folder, "two/metadata.json"), JSON.stringify({ packages: [crate("alpha"), crate("beta")] }));
  await writeFile(path.join(folder, "bin/cargo"), '#!/bin/sh\n[ "$*" = "metadata --locked --format-version 1" ] && exec cat metadata.json\n');
  await chmod(path.join(folder, "bin/cargo"), 0o755);
  const env = { ...process.env, PATH: `${path.join(folder, "bin")}${path.delimiter}${process.env.PATH}` };
  await new Promise((resolve, reject) => execFile(process.execPath, [SCRIPT, "--root", folder, "--record-cargo"], { env }, (error, stdout, stderr) => error ? reject(new Error(stderr)) : resolve()));
  assert.equal(await readFile(path.join(folder, "scripts/cargo-licenses.json"), "utf8"), `${JSON.stringify({ schemaVersion: 1, crates: { "alpha@1.0.0": "MIT", "beta@1.0.0": "MIT", "zeta@1.0.0": "MIT" } }, null, 2)}\n`);
});
