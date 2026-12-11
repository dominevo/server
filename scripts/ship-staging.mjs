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
 * The shipper takes a machine-wide queue lock (`~/.dominevo/ship-queue`, see
 * scripts/lib/ship-queue.mjs) before the rebase and keeps it until the promote
 * is final (with --no-watch, until the push: the promote is then unknown), so parallel sessions on this Mac rebase onto each other's promoted
 * main instead of losing to "main moved". When the rebase conflicts ONLY in
 * generated files or CHANGELOG [Unreleased] blocks, it resolves them (upstream's
 * generated files, a union of changelog bullets), continues, regenerates and
 * commits (scripts/lib/rebase-generated.mjs); any other conflict stops, naming
 * the files.
 *
 * Usage: npm run ship [-- --no-watch] [--no-queue]
 *   --no-queue  skip the queue lock. For emergencies only: it is what makes
 *               two sessions on one machine race and lose to "main moved".
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { classifyConflicts, mergeChangelogConflict } from "./lib/rebase-generated.mjs";
import { createShipQueue, defaultQueueDir } from "./lib/ship-queue.mjs";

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

const REGEN_COMMIT_MESSAGE = "chore: regenerate codegen and reference after rebase";

/**
 * `git rebase <base>`, resolving the conflicts a person has no say in. Returns
 * `{ ok: true, resolved }` (resolved: a generated/changelog conflict was
 * settled, so a regeneration is due) or `{ ok: false, manual }` after
 * aborting the rebase, with the files that need a human.
 */
export function rebaseResolvingGenerated(cwd, base = "origin/main", run = sh) {
  const git = (...args) =>
    run("git", args, { cwd, env: { ...process.env, GIT_EDITOR: "true" } });
  const inProgress = () =>
    existsSync(path.resolve(cwd, git("rev-parse", "--git-path", "rebase-merge").stdout.trim())) ||
    existsSync(path.resolve(cwd, git("rev-parse", "--git-path", "rebase-apply").stdout.trim()));
  const unmerged = () =>
    git("diff", "--name-only", "--diff-filter=U").stdout.split("\n").filter(Boolean);
  const abort = (manual) => {
    git("rebase", "--abort");
    return { ok: false, manual };
  };
  let resolved = false;
  run("git", ["-c", "merge.conflictStyle=diff3", "rebase", base], { cwd, env: { ...process.env, GIT_EDITOR: "true" } });
  for (let step = 0; step < 500 && inProgress(); step++) {
    const files = unmerged();
    if (files.length > 0) {
      const kinds = classifyConflicts(files);
      const manual = [...kinds.manual];
      for (const file of kinds.generated) {
        // `ours` is the side being rebased onto: upstream's copy, regenerated afterwards.
        if (git("checkout", "--ours", "--", file).status === 0) git("add", "--", file);
        else git("rm", "--quiet", "--", file);
      }
      for (const file of kinds.changelog) {
        const abs = path.join(cwd, file);
        const merged = existsSync(abs) ? mergeChangelogConflict(readFileSync(abs, "utf8")) : null;
        if (merged === null) manual.push(file);
        else {
          writeFileSync(abs, merged);
          git("add", "--", file);
        }
      }
      if (manual.length > 0) return abort(manual);
      resolved = true;
    }
    const next = git("rebase", "--continue");
    if (next.status !== 0 && unmerged().length === 0 && inProgress()) {
      // the replayed commit became empty once its generated files were upstream's
      if (git("rebase", "--skip").status !== 0) return abort([]);
    }
  }
  if (inProgress()) return abort([]);
  return { ok: true, resolved };
}

/** codegen + docs:generate, then one commit with whatever they changed. */
export function regenerateAfterRebase(cwd, run = sh) {
  for (const script of ["codegen", "docs:generate"]) {
    const r = run("npm", ["run", script], { cwd, stdio: "inherit" });
    if (r.status !== 0) return { ok: false, failed: script };
  }
  const changed = run("git", ["status", "--porcelain", "--untracked-files=no"], { cwd })
    .stdout.split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3));
  if (changed.length === 0) return { ok: true, committed: false };
  run("git", ["add", "--", ...changed], { cwd });
  const commit = run("git", ["commit", "--quiet", "-m", REGEN_COMMIT_MESSAGE], { cwd, stdio: "inherit" });
  return commit.status === 0 ? { ok: true, committed: true } : { ok: false, failed: "commit" };
}

/** The queue lock for this shipper, released on every way out of the process. */
async function takeQueue(branch) {
  const queue = createShipQueue({ dir: defaultQueueDir(), branch, log: (l) => console.log(l) });
  const release = () => queue.release();
  process.on("exit", release);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      release();
      process.exit(130);
    });
  }
  await queue.acquire({ sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
  console.log("ship: queue lock taken (held until the promote is final; with --no-watch, until the push)");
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

async function main() {
  const noWatch = process.argv.includes("--no-watch");
  const noQueue = process.argv.includes("--no-queue");
  // A harness-made worktree has no per-package node_modules: self-heal the links.
  sh("bash", ["scripts/worktree-setup.sh", "--link"], { stdio: "inherit" });
  if (must("git", ["status", "--porcelain"], "git status") !== "") {
    console.error("ship: the working tree is dirty; commit or discard first");
    process.exit(1);
  }
  if (noQueue) console.log("ship: --no-queue, racing other shippers (emergencies only)");
  else
    await takeQueue(
      must("git", ["rev-parse", "--abbrev-ref", "HEAD"], "branch"),
    );
  must("git", ["fetch", "origin", "main", "--quiet"], "git fetch");
  // A branch that already contains origin/main is not rebased: a batch of
  // merged branches (a train) would otherwise be linearised commit by commit,
  // replaying every conflict its merges already resolved (D1148).
  const onMain =
    sh("git", ["merge-base", "--is-ancestor", "origin/main", "HEAD"]).status === 0;
  if (!onMain) {
    const rebase = rebaseResolvingGenerated(process.cwd());
    if (!rebase.ok) {
      console.error(
        rebase.manual.length > 0
          ? `ship: rebase on origin/main conflicts in files that need a person:\n${rebase.manual.map((f) => `  ${f}`).join("\n")}\nresolve them by hand (git rebase origin/main), then ship again`
          : "ship: rebase on origin/main failed; resolve it by hand, then ship again",
      );
      process.exit(1);
    }
    if (rebase.resolved) {
      console.log("ship: generated/changelog conflicts resolved; regenerating");
      const regen = regenerateAfterRebase(process.cwd());
      if (!regen.ok) {
        console.error(`ship: regeneration after the rebase failed at ${regen.failed}; nothing was pushed`);
        process.exit(1);
      }
    }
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
