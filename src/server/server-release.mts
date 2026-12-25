import { STORE_FORMAT } from "./workflow/store-format.mjs";

// What a release states about itself in server-release.json at its package's root, so another release can judge it without running its
// code. The package build writes the file from this module; a checkout has none, which is what makes it a development copy.

export const PACKAGE_FILE = "server-release.json";
const STABLE_RELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** The lowest Node.js major version that this release's server runs on. */
const MINIMUM_NODE = 22;
/** The version of the messages between the desktop app and the server that this release speaks. */
const DESKTOP_PROTOCOL = 1;
/** The lowest desktop protocol that this release's server needs of an app. */
const MINIMUM_DESKTOP_PROTOCOL = 1;

/** Whether a value is a release of the form major.minor.patch, which is also safe as a folder's name. */
export const isStableRelease = (value: unknown): value is string => typeof value === "string" && STABLE_RELEASE.test(value);

/** The facts that the package of this code states as `release`. */
export const releaseFacts = (release: string) => ({
  schemaVersion: 1,
  release,
  storeFormat: STORE_FORMAT,
  minimumNode: MINIMUM_NODE,
  desktopProtocol: DESKTOP_PROTOCOL,
  minimumDesktopProtocol: MINIMUM_DESKTOP_PROTOCOL
});
