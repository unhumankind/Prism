// What GitHub says about the preview of a pull request, read for `channel pr <N>` before the switch changes anything.
// The Preview workflow sets the status `Preview` on the pull request's head: pending while it builds, success with
// `<version> on preview/pr-<N> at <12 hex>` once the package is committed, and failure otherwise. Only GET requests are made.

export const PREVIEW_REPOSITORY = "unhumankind/Prism";
const STATUS_CONTEXT = "Preview";
const REQUEST_TIMEOUT_MS = 30 * 1000;

/** A switch that stops before it changes anything, with the message to print and the exit code. */
export class ChannelRefusal extends Error {
  constructor(message: string, readonly code = 1) {
    super(message);
  }
}

/** The ready preview of a pull request: its version, `<x.y.z>-pr.<N>.<build>`, and the full commit of its package. */
export interface ReadyPreview { pullRequest: number; version: string; commit: string }

class GitHubAnswer extends Error {
  constructor(readonly status: number) {
    super(`GitHub answered ${status}`);
  }
}

function githubBase(env: NodeJS.ProcessEnv) {
  return (env.PRISM_GITHUB_API || "https://api.github.com").replace(/\/+$/, "");
}

async function getJson(env: NodeJS.ProcessEnv, route: string) {
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "prism-channel", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${githubBase(env)}/repos/${PREVIEW_REPOSITORY}/${route}`, { method: "GET", headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new GitHubAnswer(response.status);
  }
  return response.json() as Promise<any>;
}

const unreadable = (pullRequest: number, reason: string) => new ChannelRefusal(`Prism could not read the preview of #${pullRequest} from GitHub: ${reason}`);

function reasonOf(error: any) {
  if (error instanceof GitHubAnswer) return error.message;
  const cause = error?.cause;
  return String(cause?.code ?? cause?.message ?? error?.message ?? error);
}

/** Reads the pull request's head, that commit's newest Preview status, and the full commit it names, which must be the tip of preview/pr-<N>, or throws a ChannelRefusal. */
export async function readPreview(pullRequest: number, env: NodeJS.ProcessEnv = process.env): Promise<ReadyPreview> {
  let head: string;
  try {
    const pull = await getJson(env, `pulls/${pullRequest}`);
    head = pull?.head?.sha;
  } catch (error) {
    if (error instanceof GitHubAnswer && error.status === 404) throw new ChannelRefusal(`there is no pull request #${pullRequest} in ${PREVIEW_REPOSITORY}`);
    throw unreadable(pullRequest, reasonOf(error));
  }
  if (typeof head !== "string" || !/^[0-9a-f]{40}$/.test(head)) throw unreadable(pullRequest, "the pull request names no head commit");
  let statuses: any[];
  try {
    const combined = await getJson(env, `commits/${head}/status`);
    statuses = Array.isArray(combined?.statuses) ? combined.statuses : [];
  } catch (error) {
    throw unreadable(pullRequest, reasonOf(error));
  }
  const status = statuses.find((entry) => entry?.context === STATUS_CONTEXT);
  if (!status) throw new ChannelRefusal(`the preview of #${pullRequest} was never requested`);
  if (status.state === "pending") throw new ChannelRefusal(`the preview of #${pullRequest} is still building`);
  if (status.state === "failure" || status.state === "error") throw new ChannelRefusal(`the preview of #${pullRequest} failed to build: ${String(status.description ?? "")}`);
  const description = String(status.description ?? "");
  const match = /^(\d+\.\d+\.\d+-pr\.(\d+)\.[1-9]\d*) on preview\/pr-(\d+) at ([0-9a-f]{12})$/.exec(description);
  if (status.state !== "success" || !match || Number(match[2]) !== pullRequest || Number(match[3]) !== pullRequest) {
    throw unreadable(pullRequest, `the Preview status reads "${description}"`);
  }
  const [, version, , , short] = match;
  let commit: unknown;
  try {
    commit = (await getJson(env, `commits/${short}`))?.sha;
  } catch (error) {
    throw unreadable(pullRequest, `the commit ${short}: ${reasonOf(error)}`);
  }
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit) || !commit.startsWith(short)) throw unreadable(pullRequest, `GitHub names no full commit for ${short}`);
  const branch = `preview/pr-${pullRequest}`;
  let tip: unknown;
  try {
    tip = (await getJson(env, `branches/${encodeURIComponent(branch)}`))?.commit?.sha;
  } catch (error) {
    if (error instanceof GitHubAnswer && error.status === 404) throw unreadable(pullRequest, `there is no branch ${branch}`);
    throw unreadable(pullRequest, `the branch ${branch}: ${reasonOf(error)}`);
  }
  if (tip !== commit) throw unreadable(pullRequest, `the tip of ${branch} is ${typeof tip === "string" && tip ? tip.slice(0, 12) : "unnamed"}, not ${short}`);
  return { pullRequest, version, commit };
}
