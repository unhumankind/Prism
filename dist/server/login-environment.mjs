// Generated from src/server/login-environment.mts by scripts/native-build/compile.mjs.
import { spawn } from "node:child_process";
const LOGIN_SHELL_TIMEOUT_MS = 1e4;
const START = "__PRISM_LOGIN_ENVIRONMENT_START__";
const END = "__PRISM_LOGIN_ENVIRONMENT_END__";
function loginShell(env, platform) {
  const named = env.SHELL;
  if (typeof named === "string" && named.trim()) return named;
  return platform === "darwin" ? "/bin/zsh" : "/bin/sh";
}
function printCommand(node) {
  const script = `process.stdout.write("${START}"+JSON.stringify(process.env)+"${END}")`;
  if (node.includes("'")) return null;
  return `/usr/bin/env -u NODE_OPTIONS '${node}' -e '${script}'`;
}
function parseLoginOutput(output) {
  const start = output.lastIndexOf(START);
  if (start < 0) return null;
  const end = output.indexOf(END, start + START.length);
  if (end < 0) return null;
  try {
    const parsed = JSON.parse(output.slice(start + START.length, end));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed).filter(([, value]) => typeof value === "string");
    return entries.length ? Object.fromEntries(entries) : null;
  } catch {
    return null;
  }
}
const AFTER_EXIT_MS = 1e3;
function runLoginShell(shell, command, env, timeoutMs) {
  return new Promise((resolve) => {
    let output = "";
    let done = false;
    let exited = false;
    let child;
    let grace;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(grace);
      child.stdout?.destroy();
      resolve(value);
    };
    try {
      child = spawn(shell, ["-l", "-i", "-c", command], { env, stdio: ["ignore", "pipe", "ignore"], detached: true, windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      if (!exited) try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
      }
      finish(null);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
      if (exited && output.includes(END)) finish(output);
    });
    child.stdout?.once("close", () => {
      if (exited) finish(output);
    });
    child.once("error", () => finish(null));
    child.once("exit", (code) => {
      exited = true;
      if (code !== 0) return finish(null);
      if (output.includes(END)) return finish(output);
      grace = setTimeout(() => finish(output), AFTER_EXIT_MS);
    });
  });
}
async function readLoginEnvironment({ env = process.env, platform = process.platform, node = process.execPath, timeoutMs = LOGIN_SHELL_TIMEOUT_MS } = {}) {
  const inherited = { source: "inherited", environment: env };
  if (platform === "win32") return inherited;
  const command = printCommand(node);
  if (!command) return inherited;
  const output = await runLoginShell(loginShell(env, platform), command, env, timeoutMs);
  const environment = output === null ? null : parseLoginOutput(output);
  return environment ? { source: "login-shell", environment } : inherited;
}
export {
  LOGIN_SHELL_TIMEOUT_MS,
  parseLoginOutput,
  readLoginEnvironment
};
