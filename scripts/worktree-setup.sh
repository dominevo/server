#!/usr/bin/env bash
# Create an agent worktree the one way, or audit the worktree directory.
#
#   scripts/worktree-setup.sh <name> <branch>
#       git worktree add <main>/.claude/worktrees/<name> -b <branch> origin/main
#       (fetched first), local user.email / user.name copied from the main
#       clone, and node_modules linked to the main clone's (workspace packages to the worktree's own).
#
#   scripts/worktree-setup.sh --prune
#       `git worktree prune`, then LISTS — never deletes — directories under
#       .claude/worktrees that are not registered worktrees, and registered
#       worktrees that carry a real (installed) node_modules.
#
#   scripts/worktree-setup.sh --link [<dir>] [--quiet]
#       Idempotent self-heal for ANY worktree (also one made by the agent
#       harness, not by this script): links the root node_modules and every
#       packages/*/node_modules and server/*/node_modules of the main clone
#       that is missing in <dir> (default: the current worktree root). Never
#       replaces a real installed dir or an existing link; a no-op in the main
#       clone. `npm run ship`, verify:stage / verify:push, test:related,
#       test:pkg and typecheck:pkg call it first. --quiet prints only when
#       something was linked.
#
# Never `npm install` in a worktree. Six of thirteen worktrees once held a full
# install each (gigabytes, and every install a CPU-bound minute on a machine
# that was already swapping). The symlinked node_modules IS the main clone's
# directory: an install there rewrites main's dependencies under every other
# agent. The root node_modules is a real dir of links into main's; the
# workspace packages (`@dominevo/*`, read from package.json `workspaces`) link
# to the WORKTREE's own dirs, so a branch that changes a framework package is
# typechecked and tested against its own build (run the package build there).
set -euo pipefail

usage() {
  echo "usage: $0 <name> <branch> | --prune | --link [<dir>] [--quiet]" >&2
  exit 2
}

# The main clone: the parent of the common git dir, whichever worktree we run from.
COMMON_DIR=$(git rev-parse --path-format=absolute --git-common-dir)
MAIN=$(dirname "$COMMON_DIR")
WT_ROOT="$MAIN/.claude/worktrees"

prune() {
  git -C "$MAIN" worktree prune
  local registered dir found=0
  registered=$(git -C "$MAIN" worktree list --porcelain | sed -n 's/^worktree //p')
  if [[ -d "$WT_ROOT" ]]; then
    for dir in "$WT_ROOT"/*/; do
      [[ -d "$dir" ]] || continue
      dir="${dir%/}"
      if ! grep -qxF "$dir" <<<"$registered"; then
        if [[ -f "$dir/.git" ]] && ! grep -qF "$COMMON_DIR" "$dir/.git"; then
          echo "foreign (a worktree of another repository, e.g. the viewer): $dir"
        else
          echo "stray (not a registered worktree, not deleted): $dir"
        fi
        found=1
      fi
    done
  fi
  while IFS= read -r dir; do
    [[ -n "$dir" && "$dir" != "$MAIN" ]] || continue
    # the root node_modules is a real dir of links; "installed" = it holds a real entry
    if [[ -d "$dir/node_modules" && ! -L "$dir/node_modules" ]] \
      && [[ -n "$(find "$dir/node_modules" -mindepth 1 -maxdepth 1 ! -type l -print -quit)" ]]; then
      echo "installed node_modules (not a link to main, not deleted): $dir/node_modules"
      found=1
    fi
  done <<<"$registered"
  if [[ $found -eq 0 ]]; then echo "worktree-setup: nothing stray under $WT_ROOT"; fi
}

# Workspace packages as "name<TAB>relative dir", read from the root package.json
# `workspaces` (globs "dir/*" or plain dirs) of the main clone.
workspace_map() {
  node -e '
const fs = require("fs"), path = require("path");
const root = process.argv[1];
let ws;
try { ws = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).workspaces; } catch { ws = []; }
const globs = Array.isArray(ws) ? ws : (ws && ws.packages) || [];
for (const g of globs) {
  const dirs = g.endsWith("/*")
    ? (fs.existsSync(path.join(root, g.slice(0, -2))) ? fs.readdirSync(path.join(root, g.slice(0, -2))).map((d) => g.slice(0, -2) + "/" + d) : [])
    : [g];
  for (const d of dirs) {
    try {
      const n = JSON.parse(fs.readFileSync(path.join(root, d, "package.json"), "utf8")).name;
      if (n) console.log(n + "\t" + d);
    } catch {}
  }
}' "$MAIN"
}

# Dirs of <root> whose workspace package is ready to resolve: it has no build
# step, or its build output exists (dist/, the server's mirrored system/dist
# that `typecheck-prep` writes, or its package.json main/module/types target).
built_workspaces() {
  node -e '
const fs = require("fs"), path = require("path");
const root = process.argv[1];
for (const line of process.argv[2].split("\n")) {
  const d = line.split("\t")[1];
  if (!d) continue;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, d, "package.json"), "utf8"));
    const ok = !(pkg.scripts && pkg.scripts.build)
      || fs.existsSync(path.join(root, d, "dist"))
      || fs.existsSync(path.join(root, d, "system", "dist"))
      || [pkg.main, pkg.module, pkg.types].some((t) => typeof t === "string" && fs.existsSync(path.join(root, d, t)));
    if (ok) console.log(d);
  } catch {}
}' "$1" "$WS_MAP"
}

WS_MAP=""
BUILT_MAP=""
FALLBACKS=""
TARGET=""
DEST_ROOT=""
CHANGED=0
CHANGE_LOG=""
CHANGED_FILES=""

# Files this worktree differs from origin/main in (committed, staged, edited,
# new): the packages whose own copy must win over main's.
changed_files() {
  local dest="$1"
  {
    git -C "$dest" diff --name-only origin/main 2>/dev/null || true
    git -C "$dest" ls-files --others --exclude-standard 2>/dev/null || true
  } | sort -u
}

ws_dir() { awk -F'\t' -v n="$1" '$1 == n { print $2; exit }' <<<"$WS_MAP"; }
ws_has_scope() { cut -f1 <<<"$WS_MAP" | grep -qF -- "$1/"; }

# The package dir a workspace link points at: the worktree's own when it is
# built OR this branch changed it (main's copy would be the stale one: types
# checked against main's declarations went falsely red, planning#1143), else
# main's (an unbuilt, unchanged package would resolve to nothing).
ws_target() {
  local wsdir="$1"
  if grep -qxF -- "$wsdir" <<<"$BUILT_MAP" || grep -qF -- "$wsdir/" <<<"$CHANGED_FILES"; then
    TARGET="$DEST_ROOT/$wsdir"
  else
    case "$FALLBACKS" in *" $wsdir "*) ;; *) FALLBACKS="$FALLBACKS $wsdir " ;; esac
    TARGET="$MAIN/$wsdir"
  fi
}

# Make <dest> a symlink to <target>; a wrong link is replaced, a real dir stays.
want_link() {
  local target="$1" dest="$2"
  if [[ -L "$dest" ]]; then
    [[ "$(readlink "$dest")" == "$target" ]] && return 0
    rm "$dest"
    CHANGE_LOG="$CHANGE_LOG
  relinked ${dest#"$DEST_ROOT"/} -> $target"
  elif [[ -e "$dest" ]]; then
    return 0
  fi
  ln -s "$target" "$dest"
  CHANGED=$((CHANGED + 1))
}

# Mirror main's <src> dir entry by entry into a REAL <dest> dir: workspace
# packages point at the worktree's own dir, a scope holding workspace packages
# is mirrored the same way, everything else points at main's entry.
mirror_dir() {
  local src="$1" dest="$2" prefix="$3" e name full wsdir
  if [[ -L "$dest" ]]; then
    rm "$dest"
    CHANGE_LOG="$CHANGE_LOG
  converted ${dest#"$DEST_ROOT"/}: single symlink -> real dir"
    CHANGED=$((CHANGED + 1))
  fi
  mkdir -p "$dest"
  for e in "$src"/* "$src"/.[!.]*; do
    [[ -e "$e" || -L "$e" ]] || continue
    name="${e##*/}"
    full="$prefix$name"
    wsdir=$(ws_dir "$full")
    if [[ -n "$wsdir" && -d "$DEST_ROOT/$wsdir" ]]; then
      ws_target "$wsdir"
      want_link "$TARGET" "$dest/$name"
    elif [[ "$name" == @* && -z "$prefix" && -d "$e" ]] && ws_has_scope "$name"; then
      mirror_dir "$e" "$dest/$name" "$name/"
      ensure_workspaces "$name/" "$dest/$name"
    else
      want_link "$e" "$dest/$name"
    fi
  done
}

# Workspace packages of <prefix> that main's node_modules lacks still resolve.
ensure_workspaces() {
  local prefix="$1" dest="$2" name wsdir rest
  while IFS=$'\t' read -r name wsdir; do
    [[ -n "$name" && "$name" == "$prefix"* ]] || continue
    rest="${name#"$prefix"}"
    [[ "$rest" != */* ]] || continue
    [[ -d "$DEST_ROOT/$wsdir" ]] || continue
    ws_target "$wsdir"
    want_link "$TARGET" "$dest/$rest"
  done <<<"$WS_MAP"
}

# Re-point the workspace-package symlinks of an existing node_modules dir at
# the worktree's own packages; every other entry stays as it is.
retarget_workspace_links() {
  local dir="$1" e name scope wsdir
  for e in "$dir"/@*/*; do
    [[ -L "$e" ]] || continue
    scope="${e%/*}"
    scope="${scope##*/}"
    name="$scope/${e##*/}"
    wsdir=$(ws_dir "$name")
    [[ -n "$wsdir" && -d "$DEST_ROOT/$wsdir" ]] || continue
    ws_target "$wsdir"
    want_link "$TARGET" "$e"
  done
}

# Does main's <nm> hold a workspace package (directly or inside a scope)?
holds_workspace() {
  local nm="$1" e name sub
  for e in "$nm"/*; do
    [[ -e "$e" ]] || continue
    name="${e##*/}"
    [[ -n "$(ws_dir "$name")" ]] && return 0
    if [[ "$name" == @* && -d "$e" ]]; then
      for sub in "$e"/*; do
        [[ -e "$sub" || -L "$sub" ]] || continue
        [[ -n "$(ws_dir "$name/${sub##*/}")" ]] && return 0
      done
    fi
  done
  return 1
}

# Link the main clone's dependencies into <dest>; sets CHANGED / CHANGE_LOG.
# The root node_modules is a REAL dir whose entries point at main's, except
# the workspace packages (@dominevo/types, sdk, ui-library, …), which point at
# the worktree's OWN packages: a branch that changes a framework package then
# typechecks and tests against its own types, not main's. npm workspaces also
# install per-package node_modules (a dependency whose version differs from the
# root's, e.g. nunjucks under packages/system); those are linked whole, or
# mirrored when they nest a workspace package. A real installed dir stays.
link_node_modules() {
  local dest="$1" nm rel
  CHANGED=0
  CHANGE_LOG=""
  FALLBACKS=""
  if [[ "$dest" == "$MAIN" || ! -d "$MAIN/node_modules" ]]; then
    return 0
  fi
  DEST_ROOT="$dest"
  WS_MAP=$(workspace_map)
  BUILT_MAP=$(built_workspaces "$dest")
  CHANGED_FILES=$(changed_files "$dest")
  mirror_dir "$MAIN/node_modules" "$dest/node_modules" ""
  ensure_workspaces "" "$dest/node_modules"
  for nm in "$MAIN"/packages/*/node_modules "$MAIN"/server/*/node_modules; do
    [[ -d "$nm" ]] || continue
    rel="${nm#"$MAIN"/}"
    [[ -d "$dest/$(dirname "$rel")" ]] || continue
    if holds_workspace "$nm"; then
      if [[ -d "$dest/$rel" && ! -L "$dest/$rel" ]]; then
        # a real dir (installed, or mirrored by an older run): never replaced,
        # but its workspace links still point at the worktree
        retarget_workspace_links "$dest/$rel"
        continue
      fi
      mirror_dir "$nm" "$dest/$rel" ""
    else
      want_link "$nm" "$dest/$rel"
    fi
  done
}

link() {
  local dir="" quiet=0 arg
  for arg in "$@"; do
    if [[ "$arg" == --quiet ]]; then quiet=1; else dir="$arg"; fi
  done
  [[ -n "$dir" ]] || dir=$(git rev-parse --show-toplevel)
  dir=$(cd "$dir" && pwd -P)
  if [[ "$dir" == "$MAIN" ]]; then
    [[ $quiet -eq 1 ]] || echo "worktree-setup: main clone, nothing to link"
    return 0
  fi
  link_node_modules "$dir"
  if [[ $quiet -eq 0 || $CHANGED -gt 0 ]]; then
    echo "worktree-setup: $CHANGED node_modules link(s) changed in $dir (workspace packages -> this worktree, the rest -> $MAIN)${CHANGE_LOG:+$CHANGE_LOG}"
    [[ -z "$FALLBACKS" ]] || echo "  unbuilt here, linked to main's copy (build then --link to flip):$FALLBACKS"
  fi
}

create() {
  local name="$1" branch="$2" dest email username
  if ! [[ "$name" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "worktree-setup: name '$name' must be one path segment ([A-Za-z0-9._-])" >&2
    exit 2
  fi
  dest="$WT_ROOT/$name"
  if [[ -e "$dest" ]]; then
    echo "worktree-setup: $dest already exists — pick another name, or run --prune to see what it is" >&2
    exit 1
  fi
  if git -C "$MAIN" show-ref --verify --quiet "refs/heads/$branch"; then
    echo "worktree-setup: branch '$branch' already exists — pick a new branch name" >&2
    exit 1
  fi
  if [[ ! -d "$MAIN/node_modules" ]]; then
    echo "worktree-setup: $MAIN/node_modules is missing — the main clone must be installed first" >&2
    exit 1
  fi

  git -C "$MAIN" fetch origin main --quiet
  mkdir -p "$WT_ROOT"
  git -C "$MAIN" worktree add --quiet -b "$branch" "$dest" origin/main

  # The author identity of the main clone (this repository is committed with a
  # personal address, never a work one).
  email=$(git -C "$MAIN" config user.email || true)
  username=$(git -C "$MAIN" config user.name || true)
  if [[ -n "$email" ]]; then git -C "$dest" config --local user.email "$email"; fi
  if [[ -n "$username" ]]; then git -C "$dest" config --local user.name "$username"; fi

  link_node_modules "$dest"

  echo "worktree-setup: $dest on $branch (from origin/main)"
  echo "  author:       ${username:-<unset>} <${email:-unset}>"
  echo "  node_modules: -> $MAIN/node_modules (workspace packages -> this worktree; $CHANGED links; never npm install here)"
  echo "  tests:        npm run test:related -- <files>   typecheck: npm run typecheck:pkg -- <dir>"
}

case "${1:-}" in
  --prune)
    [[ $# -eq 1 ]] || usage
    prune
    ;;
  --link)
    shift
    link "$@"
    ;;
  --install | --npm-install)
    echo "worktree-setup: refused — never npm install in a worktree; node_modules is the main clone's" >&2
    exit 2
    ;;
  -* | '')
    usage
    ;;
  *)
    [[ $# -eq 2 ]] || usage
    create "$1" "$2"
    ;;
esac
