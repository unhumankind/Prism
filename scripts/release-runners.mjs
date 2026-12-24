// GitHub cancels a job that no hosted runner picked up, which looks like a person's cancellation except for this annotation.
const noRunner = /not acquired by Runner/i;
const repository = context => ({ owner: context.repo.owner, repo: context.repo.repo });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// "macOS 15 arm64" and "macOS 26 arm64" are one platform, checked on two versions of its system.
const platformOf = name => name.replace(/macOS \d+ /, "macOS ");

// A job that ran and did not pass is a failure, whatever its sibling on another version did.
// A job that got no runner is made up for by a sibling that passed, and otherwise its platform is still waiting.
export function judgeJobs(jobs) {
  const passed = new Set(jobs.filter(job => job.conclusion === "success").map(job => platformOf(job.name)));
  const stranded = jobs.filter(job => job.stranded);
  return {
    failed: jobs.filter(job => !job.stranded && !["success", "skipped"].includes(job.conclusion)).map(job => job.name),
    stranded: stranded.map(job => job.name),
    waiting: stranded.filter(job => !passed.has(platformOf(job.name))).map(job => job.name)
  };
}

// The jobs of one attempt of a run, each marked when it got no runner.
export async function attemptJobs(github, context, runId, attempt) {
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRunAttempt, {
    ...repository(context), run_id: runId, attempt_number: attempt, per_page: 100
  });
  return Promise.all(jobs.map(async job => {
    let stranded = false;
    if (job.conclusion === "cancelled" && !job.runner_id) {
      const annotations = await github.paginate(github.rest.checks.listAnnotations, { ...repository(context), check_run_id: job.id, per_page: 100 });
      stranded = annotations.some(annotation => noRunner.test(annotation.message ?? ""));
    }
    return { name: job.name, status: job.status, conclusion: job.conclusion, stranded };
  }));
}

// Whether the package check of one phase passed on every platform. `result` is the matrix's own result, which is enough when every job passed.
export async function verifyVerdict(github, context, { phase, result, runId, attempt, sleep = wait }) {
  if (result === "success") return { passed: true, failed: [], stranded: [], waiting: [] };
  let jobs;
  // The jobs have ended, but the API can report one as running for a moment longer.
  for (let read = 1; ; read++) {
    jobs = (await attemptJobs(github, context, runId, attempt)).filter(job => job.name.includes(`Verify (${phase}, `));
    if (jobs.length && jobs.every(job => job.status === "completed") || read === 6) break;
    await sleep(10_000);
  }
  const { failed, stranded, waiting } = judgeJobs(jobs);
  if (!failed.length && !stranded.length) failed.push(`The ${phase} checks ended as ${result}, and no job explains it.`);
  return { passed: !failed.length && !waiting.length, failed, stranded, waiting };
}

// Runs a run's cancelled jobs again for as long as the lack of a runner is all that holds it back, and returns why it stopped.
// It waits for each attempt here, because GitHub does not document that an attempt started with GITHUB_TOKEN sends workflow_run when it ends.
export async function retryStrandedRun(github, context, { runId, maxAttempts = 10, sleep = wait, log = () => {} }) {
  const read = async () => (await github.rest.actions.getWorkflowRun({ ...repository(context), run_id: runId })).data;
  let run = await read();
  for (;;) {
    while (run.status !== "completed") {
      await sleep(60_000);
      run = await read();
    }
    if (run.conclusion === "success") return "The run passed.";
    const { failed, waiting } = judgeJobs(await attemptJobs(github, context, runId, run.run_attempt));
    if (failed.length) return `Not retried, because these jobs failed or were cancelled: ${failed.join("; ")}.`;
    if (!waiting.length) return "Not retried, because no platform is waiting for a runner.";
    if (run.run_attempt >= maxAttempts) return `Not retried, because attempt ${run.run_attempt} is the last. Still waiting for a runner: ${waiting.join("; ")}.`;
    // A re-run of an older run would queue behind the newer one, in the place of any run already waiting there.
    const { data: { workflow_runs: [newest] } } = await github.rest.actions.listWorkflowRuns({
      ...repository(context), workflow_id: run.workflow_id, branch: run.head_branch, per_page: 1
    });
    if (newest && newest.id !== run.id) return `Not retried, because run ${newest.id} is newer.`;
    log(`Attempt ${run.run_attempt} got no runner for ${waiting.join("; ")}. Running it again.`);
    const ended = run.run_attempt;
    await github.rest.actions.reRunWorkflowFailedJobs({ ...repository(context), run_id: runId });
    for (let reads = 0; run.run_attempt === ended; reads++) {
      if (reads === 10) throw new Error(`Attempt ${ended + 1} did not start.`);
      await sleep(30_000);
      run = await read();
    }
  }
}
