// Generated from src/server/channel-github.mts by scripts/native-build/compile.mjs.
const PREVIEW_REPOSITORY = "unhumankind/Prism";
const STATUS_CONTEXT = "Preview";
const REQUEST_TIMEOUT_MS = 30 * 1e3;
class ChannelRefusal extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}
class GitHubAnswer extends Error {
  constructor(status) {
    super(`GitHub answered ${status}`);
    this.status = status;
  }
}
function githubBase(env) {
  return (env.PRISM_GITHUB_API || "https://api.github.com").replace(/\/+$/, "");
}
async function getJson(env, route) {
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "prism-channel", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${githubBase(env)}/repos/${PREVIEW_REPOSITORY}/${route}`, { method: "GET", headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {
    });
    throw new GitHubAnswer(response.status);
  }
  return response.json();
}
const unreadable = (pullRequest, reason) => new ChannelRefusal(`Prism could not read the preview of #${pullRequest} from GitHub: ${reason}`);
function reasonOf(error) {
  if (error instanceof GitHubAnswer) return error.message;
  const cause = error?.cause;
  return String(cause?.code ?? cause?.message ?? error?.message ?? error);
}
async function readPreview(pullRequest, env = process.env) {
  let head;
  try {
    const pull = await getJson(env, `pulls/${pullRequest}`);
    head = pull?.head?.sha;
  } catch (error) {
    if (error instanceof GitHubAnswer && error.status === 404) throw new ChannelRefusal(`there is no pull request #${pullRequest} in ${PREVIEW_REPOSITORY}`);
    throw unreadable(pullRequest, reasonOf(error));
  }
  if (typeof head !== "string" || !/^[0-9a-f]{40}$/.test(head)) throw unreadable(pullRequest, "the pull request names no head commit");
  let statuses;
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
  let commit;
  try {
    commit = (await getJson(env, `commits/${short}`))?.sha;
  } catch (error) {
    throw unreadable(pullRequest, `the commit ${short}: ${reasonOf(error)}`);
  }
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit) || !commit.startsWith(short)) throw unreadable(pullRequest, `GitHub names no full commit for ${short}`);
  const branch = `preview/pr-${pullRequest}`;
  let tip;
  try {
    tip = (await getJson(env, `branches/${encodeURIComponent(branch)}`))?.commit?.sha;
  } catch (error) {
    if (error instanceof GitHubAnswer && error.status === 404) throw unreadable(pullRequest, `there is no branch ${branch}`);
    throw unreadable(pullRequest, `the branch ${branch}: ${reasonOf(error)}`);
  }
  if (tip !== commit) throw unreadable(pullRequest, `the tip of ${branch} is ${typeof tip === "string" && tip ? tip.slice(0, 12) : "unnamed"}, not ${short}`);
  return { pullRequest, version, commit };
}
export {
  ChannelRefusal,
  PREVIEW_REPOSITORY,
  readPreview
};
