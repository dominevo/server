#!/usr/bin/env bash
# The change set a push / pull request is graded on, written to a file.
#
# Usage: scripts/ci/changed-files.sh <out-file>
# Env:   GITHUB_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY, EVENT_BEFORE (CI)
#
# The base is the last commit main was VERIFIED at, not the previous push.
# `github.event.before` is the previous push's head, and under cancel-in-progress
# most previous runs never finish (20 of the last 30 were cancelled, 2026-09-20):
# their commits' packages were diffed past by the next push and tested by nobody
# until the nightly — which had not been green either. Ask the Actions API for
# the newest successful run on main (any event: a green nightly counts) and diff
# from there; the previous push is the fallback only while no green run exists
# yet, and HEAD~1 only when even that is unknown.
#
# package-lock.json is excluded: nx treats ANY lockfile change as globally
# affecting and cannot be tuned off via namedInputs, which would turn "test
# affected" back into "test everything" on a routine bump. An explicit file list
# keeps the same affected algorithm with a precise input.
#
# One line per path. An empty file means nothing to test. Runs BEFORE install
# (git + curl + node only), so every later step can read the same file.
set -euo pipefail

OUT="${1:?usage: changed-files.sh <out-file>}"

# CI checks out at depth 1 (a full-history fetch cost 42-56 s in every job).
# This script is the only reader of history, and it asks for just as much as the
# base it diffs against: `history_until '<test>' <refs>…` deepens the shallow
# clone (the refs and HEAD) in growing steps until the test holds, and unshallows
# only when the steps ran out. A full clone passes the test at once and fetches
# nothing.
history_until() {
  local test="$1"
  shift
  if eval "$test"; then return 0; fi
  [ "$(git rev-parse --is-shallow-repository)" = true ] || return 1
  local step=40 n=0
  while [ "$n" -lt 5 ]; do
    git fetch --no-tags --quiet --deepen="$step" origin "$@" "$HEAD_SHA" 2>/dev/null || break
    if eval "$test"; then return 0; fi
    n=$((n + 1))
    step=$((step * 4))
  done
  git fetch --no-tags --quiet --unshallow origin "$@" "$HEAD_SHA" 2>/dev/null || true
  eval "$test"
}
HEAD_SHA=$(git rev-parse HEAD)

# A staging branch (D1108) is graded against what main already has: the
# merge-base with origin/main is the affected base, the same files the local
# `verify:stage` and `ship` compare against.
if [[ "${GITHUB_REF_NAME:-}" == staging/* ]]; then
  # origin/main exists only as a remote ref a depth-1 checkout did not fetch.
  git fetch --no-tags --quiet --depth=1 origin '+refs/heads/main:refs/remotes/origin/main'
  history_until 'git merge-base origin/main HEAD >/dev/null 2>&1' '+refs/heads/main:refs/remotes/origin/main' || true
  BASE=$(git merge-base origin/main HEAD)
  echo "affected base: $BASE (staging branch, merge-base with origin/main)"
  git diff --name-only "$BASE" HEAD -- . ':(exclude)package-lock.json' > "$OUT"
  echo "changed files (excl. lockfile): $(grep -c . "$OUT" || true)"
  exit 0
fi

LAST_GREEN=""
if [ -n "${GITHUB_TOKEN:-}" ] && [ -n "${GITHUB_API_URL:-}" ]; then
  LAST_GREEN=$(curl -sf -H "Authorization: Bearer $GITHUB_TOKEN" \
    "$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s).workflow_runs?.[0];process.stdout.write(r?r.head_sha:"")})' \
    2>/dev/null || true)
fi
BASE="$LAST_GREEN"
if [ -n "$BASE" ]; then
  git cat-file -e "$BASE" 2>/dev/null || git fetch --no-tags --quiet --depth=1 origin "$BASE" 2>/dev/null || true
  history_until "git merge-base --is-ancestor '$BASE' HEAD" "$BASE" || true
fi
if [ -z "$BASE" ] || ! git cat-file -e "$BASE" 2>/dev/null || ! git merge-base --is-ancestor "$BASE" HEAD; then
  echo "no verified ancestor of HEAD on main yet — diffing from the previous push"
  BASE="${EVENT_BEFORE:-}"
fi
if [ -n "$BASE" ] && [ "$BASE" != "0000000000000000000000000000000000000000" ] \
   && ! git cat-file -e "$BASE" 2>/dev/null; then
  git fetch --no-tags --quiet --depth=1 origin "$BASE" 2>/dev/null || true
fi
if [ -z "$BASE" ] || [ "$BASE" = "0000000000000000000000000000000000000000" ] \
   || ! git cat-file -e "$BASE" 2>/dev/null; then
  history_until 'git rev-parse --verify -q HEAD~1 >/dev/null' || true
  BASE=$(git rev-parse HEAD~1)
fi
echo "affected base: $BASE (last green: ${LAST_GREEN:-none})"
git diff --name-only "$BASE" HEAD -- . ':(exclude)package-lock.json' > "$OUT"
echo "changed files (excl. lockfile): $(grep -c . "$OUT" || true)"
