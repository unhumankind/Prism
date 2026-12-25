// Browser page opener for archived-launches acceptance tests.
import { launch, openPage, reviewUrl, waitForView } from "./kit-browser.mjs";
import { startActionReview } from "./review-actions.mjs";

/**
 * Opens review pages of the archive project in one browser: a plain review URL only reads, and `write` opens the page through its own
 * review server over the same checkout, whose first browser open carries a fresh write grant, since a server refuses a second open within
 * its lease. `requests` lists the archive and unarchive requests each page sent.
 */
export async function pageOpener(t, s) {
  const browser = await launch(t);
  return async (ref = "agents", { write = false, viewport = { width: 1440, height: 900 } } = {}) => {
    let url = reviewUrl(s.base, ref);
    if (write) {
      const tab = await startActionReview(t, s.root);
      await tab.review.open([]);
      const granted = new URL(tab.opened.at(-1));
      url = `${granted.origin}${granted.pathname.replace(/\/$/, "")}/review?artifact=${encodeURIComponent(ref)}${granted.hash}`;
    }
    const page = await openPage(browser, url, { viewport });
    page.requests = [];
    page.on("request", (request) => {
      if (/\/api\/agents\/(un)?archive$/.test(new URL(request.url()).pathname)) page.requests.push({ path: new URL(request.url()).pathname.replace(/^.*\/api\//, "api/"), body: request.postData() });
    });
    await waitForView(page);
    return page;
  };
}
