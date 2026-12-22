// The server's desktop entry: the desktop app's shell runs it on the native runtime's Node.js with no arguments, and the two talk over
// its standard input and output, one JSON object per line. Its first line says where its environment came from, and only then does it
// load the server's modules, which take their variables from the environment as they load.

import { serverEnvironment } from "./environment-allowlist.mjs";

process.stdout.write(`${JSON.stringify({ type: "environment", source: "inherited" })}\n`);

// The server, and every run, hook, and harness command it starts, takes its environment from Prism's one allowlist, so no credential
// or unlisted variable of the shell's environment reaches it. The app folder, which the shell may name, stays as the starter's own.
const environment = serverEnvironment(process.env);
if (process.env.PRISM_REVIEW_APP_DIR) environment.PRISM_REVIEW_APP_DIR = process.env.PRISM_REVIEW_APP_DIR;
for (const name of Object.keys(process.env)) if (!Object.hasOwn(environment, name)) delete process.env[name];
Object.assign(process.env, environment);

const { runDesktopEntry } = await import("./desktop/desktop-entry-server.mjs");
await runDesktopEntry();
