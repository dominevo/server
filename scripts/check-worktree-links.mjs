#!/usr/bin/env node
/**
 * In a git worktree, every `@dominevo/*` workspace link (the root node_modules
 * AND each packages/* / server/* one) must resolve to the worktree's own
 * package once that package is built or changed on this branch. A link into
 * the main clone typechecks and tests the branch against main's stale copy:
 * `DeviceRegistry` vs `IDeviceRegistry`, "separate declarations of a private
 * property", verify:stage red for nothing (planning#1143).
 *
 * `scripts/worktree-setup.sh --link` makes the links; this is the fail-fast
 * check verify:stage / verify:push run right after it. A no-op in the main clone.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

function workspaceDirs(root) {
  let globs = [];
  try {
    const ws = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).workspaces;
    globs = Array.isArray(ws) ? ws : (ws?.packages ?? []);
  } catch {}
  const out = new Map();
  for (const g of globs) {
    const dirs = g.endsWith("/*")
      ? fs.existsSync(path.join(root, g.slice(0, -2)))
        ? fs.readdirSync(path.join(root, g.slice(0, -2))).map((d) => `${g.slice(0, -2)}/${d}`)
        : []
      : [g];
    for (const dir of dirs) {
      try {
        const name = JSON.parse(fs.readFileSync(path.join(root, dir, "package.json"), "utf8")).name;
        if (name) out.set(name, dir);
      } catch {}
    }
  }
  return out;
}

/** Same predicate as worktree-setup.sh: built (or nothing to build) or changed on this branch. */
function isOwn(root, dir, changed) {
  if (changed.some((f) => f.startsWith(`${dir}/`))) return true;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, dir, "package.json"), "utf8"));
    if (!pkg.scripts?.build) return true;
    return (
      fs.existsSync(path.join(root, dir, "dist")) ||
      [pkg.main, pkg.module, pkg.types].some(
        (t) => typeof t === "string" && fs.existsSync(path.join(root, dir, t)),
      )
    );
  } catch {
    return false;
  }
}

/**
 * `@dominevo/*` links under `root` that point outside it although the
 * worktree has its own built or changed copy. `changed` = files differing from origin/main.
 */
export function foreignWorkspaceLinks(root, changed = []) {
  const real = fs.realpathSync(root);
  const ws = workspaceDirs(root);
  const modulesDirs = [path.join(root, "node_modules")];
  for (const top of ["packages", "server"]) {
    if (!fs.existsSync(path.join(root, top))) continue;
    for (const d of fs.readdirSync(path.join(root, top)))
      modulesDirs.push(path.join(root, top, d, "node_modules"));
  }
  const bad = [];
  for (const nm of modulesDirs) {
    if (!fs.existsSync(nm) || fs.lstatSync(nm).isSymbolicLink()) {
      // a whole-dir link to main's node_modules holds main's links too
      if (nm !== path.join(root, "node_modules") && fs.existsSync(nm) && fs.lstatSync(nm).isSymbolicLink()) {
        const target = fs.realpathSync(nm);
        for (const scope of fs.existsSync(target) ? fs.readdirSync(target).filter((n) => n.startsWith("@")) : [])
          for (const entry of fs.readdirSync(path.join(target, scope))) {
            const dir = ws.get(`${scope}/${entry}`);
            if (dir !== undefined && isOwn(root, dir, changed) && fs.existsSync(path.join(root, dir)))
              bad.push({ link: path.join(nm, scope, entry), target: path.join(target, scope, entry), want: path.join(root, dir) });
          }
      }
      continue;
    }
    for (const scope of fs.readdirSync(nm).filter((n) => n.startsWith("@"))) {
      for (const entry of fs.readdirSync(path.join(nm, scope))) {
        const link = path.join(nm, scope, entry);
        if (!fs.lstatSync(link).isSymbolicLink()) continue;
        const dir = ws.get(`${scope}/${entry}`);
        if (dir === undefined || !isOwn(root, dir, changed) || !fs.existsSync(path.join(root, dir)))
          continue;
        let target;
        try {
          target = fs.realpathSync(link);
        } catch {
          target = path.resolve(path.dirname(link), fs.readlinkSync(link));
        }
        if (target !== path.join(real, dir)) bad.push({ link, target, want: path.join(root, dir) });
      }
    }
  }
  return bad;
}

function main() {
  const top = git(process.cwd(), "rev-parse", "--show-toplevel").trim();
  const mainRoot = path.dirname(
    git(top, "rev-parse", "--path-format=absolute", "--git-common-dir").trim(),
  );
  if (fs.realpathSync(top) === fs.realpathSync(mainRoot)) return 0;
  let changed = [];
  try {
    changed = [
      ...git(top, "diff", "--name-only", "origin/main").split("\n"),
      ...git(top, "ls-files", "--others", "--exclude-standard").split("\n"),
    ].filter(Boolean);
  } catch {}
  const bad = foreignWorkspaceLinks(top, changed);
  if (bad.length === 0) return 0;
  console.error(
    `worktree links: ${bad.length} @dominevo/* link(s) in this worktree point outside it, so this branch would be checked against another copy:`,
  );
  for (const b of bad.slice(0, 12))
    console.error(`  ${path.relative(top, b.link)} -> ${b.target}\n    should be ${b.want}`);
  console.error("fix: bash scripts/worktree-setup.sh --link   (then build the package if it is unbuilt)");
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
