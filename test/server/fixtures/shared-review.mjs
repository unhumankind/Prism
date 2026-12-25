import { defer } from "./teardown.mjs";

// A command that presents a review starts the shared review app and gives it 5 seconds, after which it serves the review from its own server,
// which has another address and keeps the test process running. A loaded Windows runner can take longer than that to start the app,
// so a test that is about the shared app, and not about that deadline, gives the app this long.
export const APP_START_MS = 30000;

/**
 * What startStandaloneReview answers for `options`, with the shared app given APP_START_MS to start and any server that the command holds closed after the test,
 * so a command that could not reach the app fails its own test instead of holding the test process until the whole file times out.
 */
export async function presentReview(context, { app = {}, ...options }) {
  // Prism's modules read their data folder when they load, so this one is imported only once a test runs.
  const { startStandaloneReview } = await import("../../../dist/server/review/review-server-pool.mjs");
  const result = await startStandaloneReview({ ...options, app: { startTimeoutMs: APP_START_MS, ...app } });
  defer(context, () => result.held?.close());
  return result;
}
