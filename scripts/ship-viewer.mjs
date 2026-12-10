#!/usr/bin/env node
/**
 * ship-viewer — checks that the viewer's channels agree, and says how a
 * release is made now.
 *
 * Releasing is NOT done from here any more. One entry, CI end to end:
 *
 *   1. in `viewer/`:  `npm run release:ota:patch` (or `release:native:*`) —
 *      gates, version bump, tag `ota-<v>` / `beta-<v>`;
 *   2. the viewer CI ships it (EAS update / native beta) and sends
 *      `repository_dispatch` `viewer-released` (tag, version, sha);
 *   3. `.github/workflows/viewer-pin.yml` moves the `viewer/` pin, builds the
 *      web bundle into the orchestrator's `assets/viewer`, writes the
 *      changelog line, pushes to main and dispatches Publish Packages with
 *      `scope=forced` for `@dominevo/addon-pipeline-orchestrator`;
 *   4. the hub's auto-updater or `addons.updatePackage` applies it.
 *
 * What stays here is the read-only question the chain cannot answer by itself:
 * do the viewer app, the bundle this repository carries and what the hub
 * serves agree? On 2026-09-09 an OTA shipped while the hub kept serving the
 * previous bundle for hours and nothing said so.
 *
 * Usage:
 *   node scripts/ship-viewer.mjs --wait-staging  # run BEFORE the release: waits (max 45 min) for staging/* CI runs, exits 1 on timeout
 *   node scripts/ship-viewer.mjs --check   # verify app, bundle and hub agree
 *   node scripts/ship-viewer.mjs           # print the release flow
 */
import { execFileSync, execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { waitForIdleStaging } from "./ship-staging.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VIEWER = path.join(ROOT, "viewer");
const BUNDLE_DIR = path.join(
  ROOT,
  "packages/addon-pipeline-orchestrator/assets/viewer",
);
const BUNDLE_MARKER = path.join(BUNDLE_DIR, ".viewer-version");
// Not a secret: $DOMINEVO_HUB / $DOMINEVO_HUB_URL, else the gitignored scratchpad/.hub-url.
const HUB_FILE = path.join(ROOT, "scratchpad/.hub-url");
const HUB =
  process.env.DOMINEVO_HUB ||
  process.env.DOMINEVO_HUB_URL ||
  (fs.existsSync(HUB_FILE)
    ? fs.readFileSync(HUB_FILE, "utf8").trim()
    : "https://<hub-host>:4443");

const CHECK_ONLY = process.argv.includes("--check");
const WAIT_STAGING = process.argv.includes("--wait-staging");
const STAGING_WAIT_MS = 45 * 60 * 1000;
const STAGING_POLL_MS = 30 * 1000;

/** Rows of the ci.yml runs that are not completed (the query ship-staging uses). */
function listOpenCiRuns() {
  const out = execFileSync(
    "gh",
    [
      "run",
      "list",
      "--workflow",
      "ci.yml",
      "--limit",
      "50",
      "--json",
      "status,headBranch,databaseId",
    ],
    { cwd: ROOT, encoding: "utf-8" },
  );
  return JSON.parse(out || "[]");
}

function capture(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: "utf-8" }).trim();
}

function viewerVersion() {
  return JSON.parse(fs.readFileSync(path.join(VIEWER, "package.json"), "utf-8"))
    .version;
}

/**
 * Does the hub serve the bundle this repository carries?
 *
 * NOT by reading `.viewer-version` over HTTP: the SPA answers any unknown path
 * with `index.html`, so that request returns the shell and looks like a
 * version string that failed to parse. The honest question is whether the
 * ENTRY POINT the hub serves is byte-identical to the one in the bundle — the
 * export stamps a fresh asset hash into it on every build, so two identical
 * `index.html` mean the same bundle.
 */
function hubServesLocalBundle() {
  const localIndex = path.join(BUNDLE_DIR, "index.html");
  if (!fs.existsSync(localIndex)) return false;
  try {
    const served = execSync(`curl -sk --max-time 10 ${HUB}/viewer/dominevo/`, {
      encoding: "utf-8",
      maxBuffer: 16 * 1024 * 1024,
    });
    return served.trim() === fs.readFileSync(localIndex, "utf-8").trim();
  } catch {
    return false;
  }
}

function report() {
  const app = viewerVersion();
  const head = capture("git", ["rev-parse", "HEAD"], VIEWER);
  const bundle = fs.existsSync(BUNDLE_MARKER)
    ? fs.readFileSync(BUNDLE_MARKER, "utf-8").trim()
    : "(missing)";
  const hub = hubServesLocalBundle()
    ? "matches the local bundle"
    : "does NOT match";
  process.stdout.write(
    `\n  app        ${app} @ ${head.slice(0, 8)}\n  bundle     ${bundle}\n  hub serve  ${hub}\n\n`,
  );
  return { app, head, bundle };
}

if (WAIT_STAGING) {
  // The viewer pin pushes to main: let a staging run finish first, bounded.
  const idle = await waitForIdleStaging({
    list: listOpenCiRuns,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    timeoutMs: STAGING_WAIT_MS,
    pollMs: STAGING_POLL_MS,
    log: (m) => process.stdout.write(`  ${m}\n`),
  });
  if (!idle) {
    process.stderr.write(
      "\x1b[31m  ✘ a staging/* CI run is still active after 45 min: not releasing\x1b[0m\n",
    );
    process.exit(1);
  }
  process.stdout.write("\x1b[32m  ✔ no staging CI run in flight\x1b[0m\n");
  process.exit(0);
}

if (!CHECK_ONLY) {
  process.stdout.write(
    "Releasing the viewer is one entry now, CI end to end:\n\n" +
      "  0. node scripts/ship-viewer.mjs --wait-staging   (no staging CI run in flight)\n" +
      "  1. in viewer/:  npm run release:ota:patch   (or release:native:patch)\n" +
      "  2. the viewer CI ships it and sends repository_dispatch `viewer-released`\n" +
      "  3. viewer-pin.yml pins the submodule, builds the bundle, pushes, and dispatches\n" +
      "     Publish Packages (scope=forced, orchestrator only)\n" +
      "  4. the hub auto-updater, or addons.updatePackage, applies it\n\n" +
      "Verify the channels agree with: node scripts/ship-viewer.mjs --check\n",
  );
  process.exit(0);
}

const s = report();
// The stamp carries an abbreviated sha whose length depends on the clone that
// built it (7 in CI, often 8 locally), so it is compared as a prefix of HEAD.
const [bundleVersion, bundleSha = ""] = s.bundle.split("+");
const bundleMatches =
  bundleVersion === s.app &&
  bundleSha.length >= 7 &&
  s.head.startsWith(bundleSha);
const problems = [];
if (!bundleMatches)
  problems.push(
    `the local bundle is ${s.bundle}, expected ${s.app}+${s.head.slice(0, 8)}`,
  );
if (!hubServesLocalBundle())
  problems.push("the hub does not serve the local bundle");
if (problems.length > 0) {
  for (const p of problems) process.stderr.write(`\x1b[31m  ✘ ${p}\x1b[0m\n`);
  process.exit(1);
}
process.stdout.write("\x1b[32m  ✔ app, bundle and hub agree\x1b[0m\n");
