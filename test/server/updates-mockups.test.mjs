import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { skip } from "./fixtures/kit-browser.mjs";
import { removeLast } from "./fixtures/teardown.mjs";

// The person sees every state of the Updates page as a picture from the running app before it is built. Whether a picture shows its state
// well is the person's judgment at the gate; these tests hold the set complete and repeatable. Contract:
// docs/plans/server-home/slice.md clause 37.

const FOLDER = fileURLToPath(new URL("../../scripts/review-demo/mockups/updates/", import.meta.url));
const STATES = ["up-to-date", "available", "updating", "update-failed", "after-update", "plugin-attention", "ask-to-align", "desktop-too-old"];
const FORMS = [[1440, "light"], [1440, "dark"], [390, "light"]];
const NAMES = STATES.flatMap((state) => FORMS.map(([width, theme]) => ({ name: `updates-${state}-${width}-${theme}.png`, width })));
const pictures = async (folder) => (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".png")).sort();

/** Asserts that a folder holds every picture, each a PNG of its window's width at scale 1 or 2. */
async function complete(folder) {
  assert.deepEqual(await pictures(folder), NAMES.map(({ name }) => name).sort());
  const digests = new Map();
  for (const { name, width } of NAMES) {
    const bytes = await readFile(path.join(folder, name));
    assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", name);
    assert.ok([width, 2 * width].includes(bytes.readUInt32BE(16)), `${name} is ${bytes.readUInt32BE(16)} pixels wide`);
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(digests.get(digest), undefined, `${name} and ${digests.get(digest)} are the same picture`);
    digests.set(digest, name);
  }
}

test("§37 each state of the Updates page has its pictures, wide in both themes and narrow", () => complete(FOLDER));

test("§37 the pictures are drawn from the running app by one command", { skip, timeout: 300000 }, async (context) => {
  const out = await mkdtemp(path.join(os.tmpdir(), "prism-updates-mockups-"));
  removeLast(context, out);
  await promisify(execFile)(process.execPath, [path.join(FOLDER, "mock.mjs"), out]);
  await complete(out);
});
