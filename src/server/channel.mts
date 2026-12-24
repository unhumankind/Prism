import { readFileSync } from "node:fs";
import path from "node:path";
import { PLUGIN_ROOT } from "./plugin-root.mjs";

// The channel a plugin runs in, read once from channel.json at its root, which the Preview workflow writes into a preview package.
// A plugin without channel.json is a stable release; a preview runs apart from it, in its own app folder, and never clones or syncs the person's stable store branch.

export const CHANNEL_FILE = "channel.json";
const PREVIEW_SUFFIX = "-preview";

/** The stable channel, a preview of one pull request, or a preview whose channel.json cannot be read, which has no pull request. */
export type Channel = { channel: "stable" } | { channel: "preview"; pullRequest: number | null };

/** The channel that the channel.json text of a plugin's root gives, or the stable channel for null, when the plugin has no channel.json. */
export function channelOf(text: string | null): Channel {
  if (text === null) return { channel: "stable" };
  let value: any = null;
  try { value = JSON.parse(text); } catch { value = null; }
  const pullRequest = value?.channel === "preview" && Number.isSafeInteger(value.pullRequest) && value.pullRequest > 0 ? value.pullRequest : null;
  return { channel: "preview", pullRequest };
}

/** The channel of the plugin at root: stable without channel.json, else a preview, with no pull request when channel.json cannot be read as one. */
export function readChannel(root: string): Channel {
  let text: string | null;
  try { text = readFileSync(path.join(root, CHANNEL_FILE), "utf8"); }
  catch (error: any) { text = error?.code === "ENOENT" || error?.code === "ENOTDIR" ? null : ""; }
  return channelOf(text);
}

let current: Channel | null = null;

/** The channel of this running plugin, read once. */
export function pluginChannel(): Channel {
  current ??= readChannel(PLUGIN_ROOT);
  return current;
}

/** Whether this running plugin is a preview. */
export const inPreview = () => pluginChannel().channel === "preview";

/** A folder with -preview appended to its last name, unless that name already ends in -preview. */
export function previewFolder(folder: string) {
  const resolved = path.resolve(folder);
  return path.basename(resolved).endsWith(PREVIEW_SUFFIX) ? resolved : `${resolved}${PREVIEW_SUFFIX}`;
}

/**
 * The stable folder from which this channel's folder is derived: in a preview, the folder without the -preview that ends its last name, else the folder itself.
 * A process that this plugin launches, which may load the plugin of either channel, takes this folder, so a preview plugin appends -preview again and a stable plugin keeps the stable folder.
 */
export function stableFolder(folder: string) {
  // The stable channel hands its folder on exactly as it was given.
  if (!inPreview()) return folder;
  const resolved = path.resolve(folder);
  return path.basename(resolved).endsWith(PREVIEW_SUFFIX) ? resolved.slice(0, -PREVIEW_SUFFIX.length) : resolved;
}

/** The folder this channel uses in place of a stable folder: the folder itself in the stable channel, else its preview folder. */
export const channelFolder = (folder: string) => (inPreview() ? previewFolder(folder) : folder);

/** The pattern of the store branch that a preview of pull request number syncs: prism-preview/<machine>/pr-<number>. */
export const previewBranchPattern = (pullRequest: number) => new RegExp(`^prism-preview/[A-Za-z0-9._-]+/pr-${pullRequest}$`);

/** The form of that branch, as messages name it. */
export const previewBranchForm = (pullRequest: number | null) => `prism-preview/<machine>/pr-${pullRequest ?? "<N>"}`;

/** The refusal reason of every store access of a preview whose channel.json cannot be read. */
export const unreadableChannelReason = () => `This Prism is a preview whose ${CHANNEL_FILE} at ${path.join(PLUGIN_ROOT, CHANNEL_FILE)} cannot be read as a preview of a pull request, so it uses no record store. Switch to a preview again from the stable Prism, or back to stable Prism.`;

/** The command that prepares a store's clone for the preview of a pull request, run from the stable Prism. */
export const channelCommand = (pullRequest: number) => `node <stable Prism>/dist/server/cli.mjs channel pr ${pullRequest}`;
