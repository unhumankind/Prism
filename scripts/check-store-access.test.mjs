import assert from "node:assert/strict";
import test from "node:test";
import { fsCalls, locatesStore } from "./check-store-access.mjs";

test("counts calls of imported node:fs functions by their imported name", () => {
  const source = [
    "import { readFile as read, lstat } from \"node:fs/promises\";",
    "import * as fs from \"node:fs\";",
    "await read(file);",
    "await lstat(file); fs.existsSync(file); fs.promises.open(file);",
    "other.lstat(file);",
    ""
  ].join("\n");
  assert.deepEqual(fsCalls(source), [
    { line: 3, name: "readFile" },
    { line: 4, name: "lstat" },
    { line: 4, name: "existsSync" },
    { line: 4, name: "open" }
  ]);
});

test("leaves out calls in comments, strings, templates, and regular expressions, and keeps those in template expressions", () => {
  const source = [
    "import { readFile } from \"node:fs/promises\";",
    "// readFile(a)",
    "/* readFile(b) */ const text = \"readFile(c)\";",
    "const pattern = /[\"'`]readFile\\(/;",
    "const template = `readFile(d) ${await readFile(e)} readFile(f)`;",
    ""
  ].join("\n");
  assert.deepEqual(fsCalls(source), [{ line: 5, name: "readFile" }]);
});

test("a module locates the store by importing a locator, or by being a store module", () => {
  assert.equal(locatesStore("import { recordStoreOf as of } from \"./record-store.mjs\";", "src/server/x.mts"), true);
  assert.equal(locatesStore("import type { statusFileResolver } from \"./status.mjs\";", "src/server/x.mts"), false);
  assert.equal(locatesStore("", "src/server/workflow/store-artifacts.mts"), true);
  assert.equal(locatesStore("import { readFile } from \"node:fs/promises\";", "src/server/x.mts"), false);
});
