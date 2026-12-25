import assert from "node:assert/strict";
import test from "node:test";
import { skip } from "./fixtures/kit-browser.mjs";
import { LAYOUT_CHECK_MS, layoutCheckPart } from "./fixtures/layout-check.mjs";

// Requirements: docs/requirements/review-app-ui-kit.md §11.
// Contract: docs/plans/review-app-ui-kit/slice.md clause 62.
// The second half of the pages and overlays of the layout check, whose first half and catalog review-kit-everywhere-browser.test.mjs checks.

test("clause 62: the layout check passes the other half of the pages and overlays at a phone and a laptop width in the light theme", { skip, timeout: LAYOUT_CHECK_MS }, async (context) => {
  for (const { viewport, signal, code, stdout } of await layoutCheckPart(context, 2)) {
    assert.equal(signal, null, `the layout check at the ${viewport} width finished in time`);
    assert.equal(code, 0, `the layout check at the ${viewport} width reports:\n${stdout}`);
    assert.match(stdout, /^[1-9]\d* page checks, 0 catalog checks, 0 distinct findings/m, `the layout check checked pages at the ${viewport} width and found nothing`);
  }
});
