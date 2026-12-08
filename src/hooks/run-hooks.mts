import path from "node:path";
import { fileURLToPath } from "node:url";
import { runHookGroup } from "../server/hook-relay.mjs";

// The hooks of one host event, named as arguments in the order hooks.json lists them, run as one command: a host starts every hook of an event
// at once, and on a slow Windows machine six Node processes that each load their hook's modules took over four seconds together, against about
// one second for the slowest hook alone. Each hook's modules load only when it runs here, so the relay to the personal server loads none of them.
const HOOKS = new Set([
  "deliver-gate-answers",
  "keep-orchestrator-role",
  "keep-release-current",
  "offer-prism",
  "record-session-facts",
  "record-session-trace",
  "withdraw-launch-questions"
]);

const modulePath = fileURLToPath(import.meta.url);
if (process.argv[1] && modulePath === path.resolve(process.argv[1])) {
  const hooks = process.argv.slice(2).filter((hook) => HOOKS.has(hook));
  await runHookGroup(hooks, async (hook, input) => (await import(`./${hook}.mjs`)).hookText(input));
}
