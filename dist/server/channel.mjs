// Generated from src/server/channel.mts by scripts/native-build/compile.mjs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { PLUGIN_ROOT } from "./plugin-root.mjs";
const CHANNEL_FILE = "channel.json";
const PREVIEW_SUFFIX = "-preview";
function channelOf(text) {
  if (text === null) return { channel: "stable" };
  let value = null;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const pullRequest = value?.channel === "preview" && Number.isSafeInteger(value.pullRequest) && value.pullRequest > 0 ? value.pullRequest : null;
  return { channel: "preview", pullRequest };
}
function readChannel(root) {
  let text;
  try {
    text = readFileSync(path.join(root, CHANNEL_FILE), "utf8");
  } catch (error) {
    text = error?.code === "ENOENT" || error?.code === "ENOTDIR" ? null : "";
  }
  return channelOf(text);
}
let current = null;
function pluginChannel() {
  current ??= readChannel(PLUGIN_ROOT);
  return current;
}
const inPreview = () => pluginChannel().channel === "preview";
function previewFolder(folder) {
  const resolved = path.resolve(folder);
  return path.basename(resolved).endsWith(PREVIEW_SUFFIX) ? resolved : `${resolved}${PREVIEW_SUFFIX}`;
}
function stableFolder(folder) {
  if (!inPreview()) return folder;
  const resolved = path.resolve(folder);
  return path.basename(resolved).endsWith(PREVIEW_SUFFIX) ? resolved.slice(0, -PREVIEW_SUFFIX.length) : resolved;
}
const channelFolder = (folder) => inPreview() ? previewFolder(folder) : folder;
const previewBranchPattern = (pullRequest) => new RegExp(`^prism-preview/[A-Za-z0-9._-]+/pr-${pullRequest}$`);
const previewBranchForm = (pullRequest) => `prism-preview/<machine>/pr-${pullRequest ?? "<N>"}`;
const unreadableChannelReason = () => `This Prism is a preview whose ${CHANNEL_FILE} at ${path.join(PLUGIN_ROOT, CHANNEL_FILE)} cannot be read as a preview of a pull request, so it uses no record store. Switch to a preview again from the stable Prism, or back to stable Prism.`;
const channelCommand = (pullRequest) => `node <stable Prism>/dist/server/cli.mjs channel pr ${pullRequest}`;
export {
  CHANNEL_FILE,
  channelCommand,
  channelFolder,
  channelOf,
  inPreview,
  pluginChannel,
  previewBranchForm,
  previewBranchPattern,
  previewFolder,
  readChannel,
  stableFolder,
  unreadableChannelReason
};
