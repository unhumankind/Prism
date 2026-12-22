// The person's login environment, as a terminal would give it: the desktop app may be opened from a menu, a dock, or at login, where
// the environment lacks what the person's shell profile adds, such as the folders on PATH that hold their harnesses. This module reads
// it by running their login shell once and imports nothing that reads the environment, so the desktop entry can use it before any
// server module loads.

import { spawn } from "node:child_process";

/** How long the login shell may take before the entry keeps its own environment. */
export const LOGIN_SHELL_TIMEOUT_MS = 10_000;

const START = "__PRISM_LOGIN_ENVIRONMENT_START__";
const END = "__PRISM_LOGIN_ENVIRONMENT_END__";

/** The login environment and where it came from: the login shell's, or this process's own when the shell could not give one. */
export type LoginEnvironment = { source: "login-shell" | "inherited"; environment: NodeJS.ProcessEnv };

/** The shell that SHELL names, else the platform's default login shell. */
function loginShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  const named = env.SHELL;
  if (typeof named === "string" && named.trim()) return named;
  return platform === "darwin" ? "/bin/zsh" : "/bin/sh";
}

/**
 * The command that the login shell runs: this process's Node.js prints the environment as JSON between markers, so whatever the
 * shell's profile prints around it is ignored and a value with a line break survives. The shell's own NODE_OPTIONS is left out of that
 * Node.js only, since a preload that the profile names must not run here; the server never passes it on either way. The command uses
 * only single-quoted words, which sh, bash, zsh, and fish read alike.
 */
function printCommand(node: string) {
  const script = `process.stdout.write("${START}"+JSON.stringify(process.env)+"${END}")`;
  if (node.includes("'")) return null;
  return `/usr/bin/env -u NODE_OPTIONS '${node}' -e '${script}'`;
}

/** The environment between the markers of the shell's output, or null when it printed none. */
export function parseLoginOutput(output: string): NodeJS.ProcessEnv | null {
  const start = output.lastIndexOf(START);
  if (start < 0) return null;
  const end = output.indexOf(END, start + START.length);
  if (end < 0) return null;
  try {
    const parsed: unknown = JSON.parse(output.slice(start + START.length, end));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === "string") as [string, string][];
    return entries.length ? Object.fromEntries(entries) : null;
  } catch {
    return null;
  }
}

/** Runs the login shell as `<shell> -l -i -c <command>` with no input, and answers its output, or null when it fails or runs too long. */
function runLoginShell(shell: string, command: string, env: NodeJS.ProcessEnv, timeoutMs: number) {
  return new Promise<string | null>((resolve) => {
    let output = "";
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ReturnType<typeof spawn>;
    try {
      // Its own process group without a terminal, so an interactive shell neither waits on nor takes over a terminal, and a shell that
      // runs too long ends with everything its profile started.
      child = spawn(shell, ["-l", "-i", "-c", command], { env, stdio: ["ignore", "pipe", "ignore"], detached: true, windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch {}
      finish(null);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => { output += chunk; });
    child.once("error", () => finish(null));
    child.once("close", (code) => finish(code === 0 ? output : null));
  });
}

/**
 * The environment for the desktop entry: on macOS and Linux the login shell's, read from `<shell> -l -i -c <command>`, with the source
 * login-shell; this process's own, with the source inherited, when that shell exits non-zero, prints no environment, or has not finished
 * within the timeout, and always on Windows.
 */
export async function readLoginEnvironment({ env = process.env, platform = process.platform, node = process.execPath, timeoutMs = LOGIN_SHELL_TIMEOUT_MS }: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; node?: string; timeoutMs?: number } = {}): Promise<LoginEnvironment> {
  const inherited: LoginEnvironment = { source: "inherited", environment: env };
  if (platform === "win32") return inherited;
  const command = printCommand(node);
  if (!command) return inherited;
  const output = await runLoginShell(loginShell(env, platform), command, env, timeoutMs);
  const environment = output === null ? null : parseLoginOutput(output);
  return environment ? { source: "login-shell", environment } : inherited;
}
