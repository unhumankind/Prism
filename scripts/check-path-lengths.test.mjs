import assert from "node:assert/strict";
import test from "node:test";
import { MAX_PATH_LENGTH, tooLong } from "./check-path-lengths.mjs";

test("the limit stays at 100 characters, which leaves room for Codex's Windows staging folder under 260", () => {
  assert.equal(MAX_PATH_LENGTH, 100);
});

test("a path over the limit is named with its length, and one at the limit passes", () => {
  const at = "a/".repeat(49) + "bc";
  const over = at + "d";
  assert.equal(at.length, 100);
  assert.deepEqual(tooLong([at, over, "README.md"]), [{ file: over, length: 101 }]);
});
