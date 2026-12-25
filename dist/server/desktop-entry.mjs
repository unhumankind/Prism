// Generated from src/server/desktop-entry.mts by scripts/native-build/compile.mjs.
import { serverEnvironment } from "./environment-allowlist.mjs";
import { readLoginEnvironment } from "./login-environment.mjs";
const login = await readLoginEnvironment();
process.stdout.write(`${JSON.stringify({ type: "environment", source: login.source })}
`);
const environment = serverEnvironment(login.environment);
if (process.env.PRISM_REVIEW_APP_DIR) environment.PRISM_REVIEW_APP_DIR = process.env.PRISM_REVIEW_APP_DIR;
for (const name of Object.keys(process.env)) if (!Object.hasOwn(environment, name)) delete process.env[name];
Object.assign(process.env, environment);
const { runDesktopEntry } = await import("./desktop/desktop-entry-server.mjs");
await runDesktopEntry();
