#!/usr/bin/env node
/**
 * publish:preflight - the changelog gate the Publish Packages workflow runs
 * ("Gate - changed packages have a changelog entry"), run locally against
 * origin/main BEFORE the dispatch (planning#1143). The workflow builds
 * origin/main, never this tree, so the gate runs in a throwaway detached
 * checkout of it: the same script (`scripts/check-changelog-unreleased.ts`,
 * never a copy), the same per-package base (the commit that last published each package, `scripts/ci/publish-base.mjs`); it also lists the packages with unpublished changes.
 *
 * Usage: npm run publish:preflight [-- --only <dir>,<dir>]
 *   extra arguments go to the gate (`--only` narrows it to the packages the
 *   dispatch will ship). Exit 0 = the changelog gate will pass.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { changedSincePublish, unpublishedPackages } from "./ci/publish-base.mjs";

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", ...opts });

/** The gate invocation; replaceable so the spec does not need a whole workspace. */
export const GATE = ["npx", "tsx", "scripts/check-changelog-unreleased.ts"];

/** One line per published package with changes since its own last publish. */
export function unpublishedLines(root) {
  const result = changedSincePublish({ root });
  return unpublishedPackages(result).map(
    (p) => `${p.dir} (${p.files.length} file(s) since ${p.base === null ? "never published" : p.base.slice(0, 10)})`,
  );
}

/**
 * @param {{ cwd: string, forward?: string[], gate?: string[], log?: (l: string) => void, list?: ((root: string) => string[]) | null }} options
 * @returns {number} exit code
 */
export function publishPreflight({ cwd, forward = [], gate = GATE, log = console.log, list = unpublishedLines }) {
  const git = (...args) => run("git", args, { cwd });
  if (git("fetch", "--quiet", "--tags", "origin", "main").status !== 0) {
    log("publish:preflight: could not fetch origin; grading against the local copy of origin/main");
  }
  const sha = git("rev-parse", "origin/main").stdout.trim();
  if (sha === "") {
    log("publish:preflight: no origin/main here");
    return 2;
  }
  const unpushed = git("log", "--oneline", "origin/main..HEAD").stdout.trim();
  if (unpushed !== "")
    log(`publish:preflight: NOTE these local commits are not on origin/main, so the publish will not see them:\n${unpushed}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "publish-preflight-"));
  const dir = path.join(tmp, "origin-main");
  try {
    const add = git("worktree", "add", "--detach", "--quiet", dir, sha);
    if (add.status !== 0) {
      log(`publish:preflight: could not check out origin/main: ${add.stderr}`);
      return 2;
    }
    // dependencies come from this checkout; nothing is installed or built
    const modules = path.join(cwd, "node_modules");
    if (fs.existsSync(modules)) fs.symlinkSync(modules, path.join(dir, "node_modules"));
    log(`publish:preflight: changelog gate against origin/main ${sha.slice(0, 10)}`);
    if (list) {
      const pending = list(dir);
      log(`publish:preflight: ${pending.length} package(s) with unpublished changes (per-package base, planning#1328):`);
      for (const line of pending) log(`  ${line}`);
    }
    const r = run(gate[0], [...gate.slice(1), ...forward], { cwd: dir, stdio: "inherit" });
    log(
      r.status === 0
        ? "publish:preflight: OK - the workflow's changelog gate will pass for what is on origin/main"
        : "publish:preflight: RED - fix the lines above (npm run changelog:add), push, run it again, then dispatch",
    );
    return r.status ?? 1;
  } finally {
    git("worktree", "remove", "--force", dir);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exit(publishPreflight({ cwd: process.cwd(), forward: process.argv.slice(2) }));
