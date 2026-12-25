import path from "node:path";

// A session's plugin release against the personal server's: which is newer, how the person aligns them, and the sentence that tells a
// session of another release that the server answers its calls and runs its hooks while its skills are of its own release.

export type Starter = "plugin" | "desktop" | string;

const RELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// A plugin folder that the sentence quotes after node: an absolute path of reasonable length that no control character or quote can break.
const QUOTABLE = /^[^\u0000-\u001f\u007f"]{1,4096}$/;

/** -1, 0, or 1 when both releases have the form major.minor.patch, and null when they are unordered. */
export function compareReleases(a: string, b: string): -1 | 0 | 1 | null {
  const left = RELEASE.exec(a), right = RELEASE.exec(b);
  if (!left || !right) return null;
  for (let index = 1; index <= 3; index += 1) {
    const difference = BigInt(left[index]) - BigInt(right[index]);
    if (difference !== 0n) return difference < 0n ? -1 : 1;
  }
  return 0;
}

/** A hello's plugin folder as the sentence may quote it, or null for one that is not an absolute path it can quote whole. */
export function quotablePluginRoot(value: string | null) {
  return value !== null && QUOTABLE.test(value) && path.isAbsolute(value) ? value : null;
}

/** How the person aligns a session of release `plugin` with a server of release `server` that `startedBy` started. */
export function alignmentSentence({ plugin, server, startedBy, pluginRoot }: { plugin: string; server: string; startedBy: Starter; pluginRoot: string | null }) {
  if (compareReleases(plugin, server) === -1) {
    return `To align them, update the Prism plugin of this harness to release ${server} and start a new session: in Claude Code run /plugin marketplace update prism and then /plugin update prism@prism, in Codex run codex plugin marketplace upgrade prism, and in Antigravity update Prism from Settings -> Harnesses or run agy plugin install <path>.`;
  }
  if (startedBy === "desktop") return `To align them, update the Prism desktop app, which started your personal Prism server, to release ${plugin}.`;
  const root = quotablePluginRoot(pluginRoot);
  const command = root === null ? `the restart-server command of dist/server/cli.mjs in the Prism plugin of release ${plugin}` : `node "${path.join(root, "dist", "server", "cli.mjs")}" restart-server`;
  return `To align them, run ${command}, which restarts your personal Prism server at release ${plugin} once its calls in progress end, and update the Prism plugin of your other harnesses to release ${plugin}.`;
}

type Releases = { plugin: string; server: string; startedBy: Starter; pluginRoot: string | null };

/** The sentence that a session of another release gets once, in its first tool result and at its start. */
export function releaseNotice(releases: Releases) {
  return `This session's Prism plugin is release ${releases.plugin}, and your personal Prism server runs release ${releases.server}, which answers this session's tool calls and runs its hooks, while the skills this session loaded are of release ${releases.plugin}. ${alignmentSentence(releases)}`;
}

/** The refusal of a call from a session of another release for a tool that the server's release does not list. */
export function toolUnavailable(id: unknown, tool: string, releases: Releases) {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: -32603,
      message: `This session's Prism plugin is release ${releases.plugin}, and your personal Prism server runs release ${releases.server}, which has no tool ${tool}. ${alignmentSentence(releases)}`,
      data: { code: "tool_unavailable", tool, pluginRelease: releases.plugin, serverRelease: releases.server }
    }
  };
}

/** A tool result with the notice as its last text item and, when its structured content is an object, as the last of its notes. */
export function withNotice(result: any, notice: string) {
  const content = [...(Array.isArray(result?.content) ? result.content : []), { type: "text", text: notice }];
  const structured = result?.structuredContent;
  if (!structured || typeof structured !== "object" || Array.isArray(structured)) return { ...result, content };
  return { ...result, content, structuredContent: { ...structured, notes: [...(Array.isArray(structured.notes) ? structured.notes : []), notice] } };
}

// A session served apart moves between calls to a newer release that its harness installs, while the skills and hooks it loaded stay of
// the release its plugin is. Each sentence below reaches the session once, as the notice above does.

/** The sentence of a move of a session apart from its plugin's release `plugin` to `release` in `folder`. */
export const movedNotice = ({ plugin, release, folder }: { plugin: string; release: string; folder: string }) =>
  `Prism moved this session from release ${plugin} to release ${release}, which answers its tool calls from now on, while the skills and hooks this session loaded at its start stay of release ${plugin}. Before you follow a skill of this session, read its newer text in ${path.join(folder, "skills", "<skill>", "SKILL.md")}, and if a tool that the newer text names is not among this session's tools, start a new session to use it.`;

/** The sentence of a newer installed release whose folder Prism does not run code from, while release `answering` answers. */
export const notRunNotice = ({ release, folder, reason, answering }: { release: string; folder: string; reason: string; answering: string }) =>
  `Prism found release ${release} of its plugin installed in ${folder} but does not run it, because ${reason}, so release ${answering} still answers this session's tool calls.`;

/** The sentence of a move that failed because the newer release did not start, while release `answering` answers. */
export const notMovedNotice = ({ release, reason, answering }: { release: string; reason: string; answering: string }) =>
  `Prism could not move this session to release ${release}, because ${reason}, so release ${answering} still answers this session's tool calls.`;

/** The refusal of every call once neither the newer release nor the one that answered before it starts. */
export function releaseUnavailable(id: unknown, { plugin, release, reason, answering, folder }: { plugin: string; release: string; reason: string; answering: string; folder: string }) {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: -32603,
      message: `Prism cannot answer this session's tool calls: it could not move this session to release ${release}, because ${reason}, and release ${answering} no longer starts from ${folder}. Start a new session.`,
      data: { code: "release_unavailable", pluginRelease: plugin, release }
    }
  };
}

/** The refusal of a call, after a move, for a tool that the release that answers does not list. */
export function movedToolUnavailable(id: unknown, tool: string, { plugin, server }: { plugin: string; server: string }) {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: -32603,
      message: `This session's Prism plugin is release ${plugin}, and release ${server} of Prism, which answers this session's tool calls, has no tool ${tool}. Start a new session to use the tools of release ${server}.`,
      data: { code: "tool_unavailable", tool, pluginRelease: plugin, serverRelease: server }
    }
  };
}

// A personal server that a plugin started moves itself between calls to a newer release that its harness installs, and each session
// context that it opens soon after, or that it serves once it found a release it does not run, is told once, as the notice above is.

/** The sentence of a personal server that moved from release `from` to release `to` in `folder`, to a session of release `plugin`. */
export const serverMovedNotice = ({ from, to, plugin, folder }: { from: string; to: string; plugin: string; folder: string }) =>
  `Prism moved your personal Prism server from release ${from} to release ${to}, which answers this session's tool calls and runs its hooks from now on, while the skills this session loaded at its start stay of release ${plugin}. Before you follow a skill of this session, read its newer text in ${path.join(folder, "skills", "<skill>", "SKILL.md")}, and if a tool that the newer text names is not among this session's tools, start a new session to use it.`;

/** The sentence of a personal server of release `answering` whose move to release `release` failed. */
export const serverNotMovedNotice = ({ release, reason, answering }: { release: string; reason: string; answering: string }) =>
  `Prism could not move your personal Prism server to release ${release}, because ${reason}, so it stays on release ${answering}.`;

/** The sentence of a newer installed release whose folder the personal server of release `answering` does not run code from. */
export const serverNotRunNotice = ({ release, folder, reason, answering }: { release: string; folder: string; reason: string; answering: string }) =>
  `Prism found release ${release} of its plugin installed in ${folder} but does not run it, because ${reason}, so your personal Prism server stays on release ${answering}.`;

/** The sentence of a personal server that runs from the plugin folder `root` that started it, because its server home cannot be used. */
export const outsideServerHomeNotice = ({ root, home, reason }: { root: string; home: string; reason: string }) =>
  `Prism runs your personal Prism server from ${root} instead of its server home ${home}, because ${reason}.`;
