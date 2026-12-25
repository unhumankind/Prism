// The server's desktop entry: the desktop app's shell runs it on the native runtime's Node.js with no arguments, and the two talk over
// its standard input and output, one JSON object per line. It reads the person's login environment, so harnesses that a terminal finds
// are found however the app was opened, its first line says where that environment came from, and only then does it load the server's
// modules, which take their variables from the environment as they load.

import { serverEnvironment } from "./environment-allowlist.mjs";
import { readLoginEnvironment } from "./login-environment.mjs";

const login = await readLoginEnvironment();
process.stdout.write(`${JSON.stringify({ type: "environment", source: login.source })}\n`);

// The server, and every run, hook, and harness command it starts, takes its environment from Prism's one allowlist, so no credential
// or unlisted variable of the login or the shell's environment reaches it. The app folder, which the shell may name, stays as the
// starter's own.
const environment = serverEnvironment(login.environment);
if (process.env.PRISM_REVIEW_APP_DIR) environment.PRISM_REVIEW_APP_DIR = process.env.PRISM_REVIEW_APP_DIR;
for (const name of Object.keys(process.env)) if (!Object.hasOwn(environment, name)) delete process.env[name];
Object.assign(process.env, environment);

const { runDesktopEntry } = await import("./desktop/desktop-entry-server.mjs");
await runDesktopEntry();
