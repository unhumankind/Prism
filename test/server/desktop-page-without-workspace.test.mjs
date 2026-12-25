import assert from "node:assert/strict";
import test from "node:test";
import { stateFolder } from "./fixtures/personal-server.mjs";
import { readyEntry } from "./fixtures/desktop-entry.mjs";
import { launch, openPage, skip } from "./fixtures/kit-browser.mjs";

// When Prism lists no workspace, its start page offers to add one, which only a page that can make changes does, so a read-only page of it offers the permission.
test("a read-only page without a workspace offers the write permission and gets it when the person asks", { skip, timeout: 120000 }, async (context) => {
  const entry = await readyEntry(context, await stateFolder(context));
  const page = await openPage(await launch(context), entry.ready.url);
  await page.locator("#read-only").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(() => sessionStorage.getItem("prism-write-session")), null, "the address alone gives no permission");

  await page.locator("#read-only-open").click();
  const { url } = await entry.next("show");
  assert.equal(url.split("#")[0], entry.ready.url);
  // Hands the open window the URL as the shell does: the page takes the event, or loads the URL when it leaves it.
  await page.evaluate((url) => {
    if (document.dispatchEvent(new CustomEvent("prism-desktop-open", { cancelable: true, detail: { url } }))) location.href = url;
  }, url);
  await page.waitForFunction(() => sessionStorage.getItem("prism-write-session") !== null);
  await page.locator("#read-only").waitFor({ state: "hidden" });
});
