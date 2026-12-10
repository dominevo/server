#!/usr/bin/env node
/**
 * ship - land the current branch on main through the staging CI (D1108).
 *
 *   1. refuses a dirty tree; fetches; rebases on origin/main;
 *   2. `npm run verify:stage` (fail-fast gates, no test lanes), gated on its
 *      final `verify:stage GREEN` line;
 *   3. pushes HEAD to `staging/<branch>` (a re-ship replaces that branch);
 *   4. watches the CI run of that sha: promoted (main fast-forwarded), red
 *      (names the failing jobs) or main moved (rebase and ship again).
 *
 * Auth: the existing git credential path. The env form
 * GIT_CONFIG_COUNT / GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n (an extraheader) is
 * inherited by every git child as is; nothing here ever prints it.
 *
 * Usage: npm run ship [-- --no-watch]
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** `staging/<branch>`, or `staging/<short sha>` from main / a detached HEAD. */
export function stagingBranchName(currentBranch, sha) {
  const branch = (currentBranch ?? "").trim();
  if (branch.startsWith("staging/")) return branch;
  if (branch === "" || branch === "HEAD" || branch === "main")
    return `staging/${sha.slice(0, 10)}`;
  const safe = branch
    .replace(/[^A-Za-z0-9._/-]+/g, "-")
    .replace(/\/{2,}/g, "/")
    .replace(/^[-/]+|[-/.]+$/g, "");
  return safe === "" ? `staging/${sha.slice(0, 10)}` : `staging/${safe}`;
}

/**
 * True only when the LAST verdict line is GREEN. Build warnings and the test
 * slot write to stderr after the verdict, so the verdict is not the last line.
 */
export function isStageGreen(output) {
  const verdicts = output
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^verify:stage (GREEN|RED)\b/.test(l));
  const last = verdicts[verdicts.length - 1] ?? "";
  return /^verify:stage GREEN\b/.test(last);
}

/**
 * Reads a finished CI run (`gh run view --json jobs`) into an outcome.
 * `promote` success = promoted; `promote` failure = main moved (or workflow
 * files, named in the job log); any other failed job = red.
 */
export function classifyRun(jobs) {
  const failed = jobs
    .filter((j) => j.conclusion === "failure" || j.conclusion === "timed_out")
    .map((j) => j.name);
  const promote = jobs.find((j) => j.name === "promote");
  if (promote?.conclusion === "success")
    return { kind: "promoted", failed: [] };
  const testsFailed = failed.filter((n) => n !== "promote");
  if (testsFailed.length > 0) return { kind: "red", failed: testsFailed };
  // A failed promote is usually "main moved", but can also be a refused
  // workflow-file change or a failed branch delete: name it, read the log.
  if (promote?.conclusion === "failure")
    return { kind: "promote-failed", failed: [] };
  return { kind: "unknown", failed };
}

/**
 * Runs of ci.yml on a `staging/*` branch that have not completed. The viewer
 * pin pushes to main by itself: while one of these is in flight it would move
 * main under a green run and the promote would have to absorb or refuse it.
 */
export function activeStagingRuns(rows) {
  return rows.filter(
    (r) => r.status !== "completed" && /^staging\//.test(r.headBranch ?? ""),
  );
}

/**
 * Polls `list()` (rows of `gh run list --json status,headBranch,databaseId`)
 * until no staging run is active. Resolves true when idle, false on timeout.
 */
export async function waitForIdleStaging({
  list,
  sleep,
  timeoutMs,
  pollMs,
  log = () => {},
}) {
  let waited = 0;
  for (;;) {
    const active = activeStagingRuns(list());
    if (active.length === 0) return true;
    if (waited >= timeoutMs) return false;
    log(
      `staging CI still running: ${active.map((r) => r.headBranch).join(", ")}`,
    );
    await sleep(pollMs);
    waited += pollMs;
  }
}

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", ...opts });
}

function must(cmd, args, what) {
  const r = sh(cmd, args, { stdio: ["ignore", "pipe", "inherit"] });
  if (r.status !== 0) {
    console.error(`ship: ${what} failed`);
    process.exit(1);
  }
  return (r.stdout ?? "").trim();
}

function runVerifyStage() {
  const r = sh("npm", ["run", "verify:stage"], {
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  process.stdout.write(out);
  return r.status === 0 && isStageGreen(out);
}

function findRun(sha, branch) {
  for (let i = 0; i < 30; i++) {
    const r = sh("gh", [
      "run",
      "list",
      "--workflow",
      "ci.yml",
      "--branch",
      branch,
      "--commit",
      sha,
      "--json",
      "databaseId",
      "--limit",
      "1",
    ]);
    if (r.status === 0) {
      const rows = JSON.parse(r.stdout || "[]");
      if (rows.length > 0) return rows[0].databaseId;
    }
    sh("sleep", ["10"]);
  }
  return null;
}

function main() {
  const noWatch = process.argv.includes("--no-watch");
  // A harness-made worktree has no per-package node_modules: self-heal the links.
  sh("bash", ["scripts/worktree-setup.sh", "--link"], { stdio: "inherit" });
  if (must("git", ["status", "--porcelain"], "git status") !== "") {
    console.error("ship: the working tree is dirty; commit or discard first");
    process.exit(1);
  }
  must("git", ["fetch", "origin", "main", "--quiet"], "git fetch");
  // A branch that already contains origin/main is not rebased: a batch of
  // merged branches (a train) would otherwise be linearised commit by commit,
  // replaying every conflict its merges already resolved (D1148).
  const onMain =
    sh("git", ["merge-base", "--is-ancestor", "origin/main", "HEAD"]).status === 0;
  const rebase = onMain
    ? { status: 0 }
    : sh("git", ["rebase", "origin/main"], { stdio: "inherit" });
  if (rebase.status !== 0) {
    sh("git", ["rebase", "--abort"]);
    console.error(
      "ship: rebase on origin/main conflicts; resolve it by hand, then ship again",
    );
    process.exit(1);
  }
  if (!runVerifyStage()) {
    console.error("ship: verify:stage is not GREEN; nothing was pushed");
    process.exit(1);
  }
  const sha = must("git", ["rev-parse", "HEAD"], "rev-parse");
  const branch = stagingBranchName(
    must("git", ["rev-parse", "--abbrev-ref", "HEAD"], "branch"),
    sha,
  );
  // A re-ship of the same change replaces its staging branch; it is the author's own.
  const push = sh(
    "git",
    ["push", "--force", "origin", `${sha}:refs/heads/${branch}`],
    {
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  if (push.status !== 0) {
    console.error(`ship: push to ${branch} failed`);
    process.exit(1);
  }
  console.log(`ship: pushed ${sha.slice(0, 10)} to ${branch}`);
  if (noWatch) return;
  const runId = findRun(sha, branch);
  if (runId === null) {
    console.error(
      "ship: no CI run appeared for that sha; check `gh run list --workflow ci.yml`",
    );
    process.exit(1);
  }
  sh("gh", ["run", "watch", String(runId)], { stdio: "inherit" });
  const view = sh("gh", ["run", "view", String(runId), "--json", "jobs"]);
  const outcome = classifyRun(JSON.parse(view.stdout || '{"jobs":[]}').jobs);
  if (outcome.kind === "promoted") {
    console.log(`ship: PROMOTED - main is now ${sha.slice(0, 10)}`);
  } else if (outcome.kind === "red") {
    console.error(
      `ship: RED - failing jobs: ${outcome.failed.join(", ")} (run ${runId})`,
    );
    process.exit(1);
  } else if (outcome.kind === "promote-failed") {
    console.error(
      `ship: tests green but promote failed (run ${runId}): usually main moved - rebase on origin/main and ship again; a workflow-file change must be pushed by hand; read the promote log for the reason`,
    );
    process.exit(1);
  } else {
    console.error(`ship: run ${runId} ended without a verdict (cancelled?)`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
