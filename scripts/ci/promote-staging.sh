#!/usr/bin/env bash
# Promote a tested staging sha to main (D1108). Used by the `promote` job of
# ci.yml and exercised by scripts/__tests__/ship-staging.spec.ts.
#
# Usage: promote-staging.sh <sha> <staging-branch>
# Env:   PROMOTE_REMOTE (default origin), PROMOTE_DRY_RUN=1 (decide, do not push),
#        PROMOTE_AFFECTED_CMD (prints the affected projects of a file list; tests)
#
# - main must be an ancestor of <sha>: the push is a fast-forward of the exact
#   sha that was tested. Never a force.
# - exception (D1148): when main moved ONLY by bot commits (author
#   actions@github.com, subject `chore: viewer vX.Y.Z (...)` or
#   `chore: publish packages ... [skip ci]`) that touch no path the tested
#   commits touch, the tested commits are replayed on main and that result is
#   fast-forwarded without a retest. Anything else refuses as before.
# - exception (D1166, "smart promote"): when main moved by anything else, the
#   tested commits are rebased onto main and pushed (fast-forward, never a
#   force) only if the nx-affected project sets of the two sides are DISJOINT,
#   neither side touches a root/global input (promote-decision.mjs) and the
#   rebase is clean. The push loses a race -> the whole decision is made again,
#   at most 3 times. Every refusal names its reason.
# - the sha may not touch .github/workflows/**: GITHUB_TOKEN cannot push those.
# - on success the staging branch is deleted.
set -euo pipefail

SHA="${1:?usage: promote-staging.sh <sha> <staging-branch>}"
BRANCH="${2:?usage: promote-staging.sh <sha> <staging-branch>}"
REMOTE="${PROMOTE_REMOTE:-origin}"

case "$BRANCH" in
  staging/*) ;;
  *) echo "promote: '$BRANCH' is not a staging/* branch" >&2; exit 2 ;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Prints the comma list of nx-affected projects for the paths in the file $1.
# The default is the one test-affected.sh uses to pick its shards; a test
# replaces it (nx does not exist in a temp repo).
AFFECTED_CMD="${PROMOTE_AFFECTED_CMD:-bash $SCRIPT_DIR/test-affected.sh --shard all --projects-only --files-from}"
SMART_ATTEMPTS=3
TMP=""
cleanup() { [ -n "$TMP" ] && git worktree remove --force "$TMP" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# A fresh worktree has no installed dependencies: link the checkout's own.
link_deps() {
  local d
  for d in node_modules e2e/node_modules packages/*/node_modules server/*/node_modules packages/nx-plugin/dist; do
    if [ -e "$d" ] && [ ! -e "$1/$d" ]; then mkdir -p "$(dirname "$1/$d")"; ln -s "$PWD/$d" "$1/$d"; fi
  done
}

# Replay the commits BASE..SHA on top of $1 in a scratch worktree. Sets NEW (and TMP, the
# worktree, so no command substitution here); returns 1 on a conflict.
replay_on() {
  cleanup
  TMP=$(mktemp -d)
  git worktree add --detach --quiet "$TMP" "$SHA"
  if ! git -C "$TMP" -c user.name="promote" -c user.email="$BOT_AUTHOR" rebase --quiet --onto "$1" "$BASE" >/dev/null 2>&1; then
    git -C "$TMP" rebase --abort >/dev/null 2>&1 || true
    return 1
  fi
  NEW=$(git -C "$TMP" rev-parse HEAD)
}

BOT_AUTHOR="actions@github.com"
BOT_SUBJECT='^chore: (viewer v[0-9]+\.[0-9]+\.[0-9]+ \(.*\)|publish packages .*\[skip ci\])$'
REASON=""
NEW=""
BASE=""
SMART_PUSHED=""

# D1148: main moved only by bot commits on paths the tested commits never touch.
try_bot() {
  local ABSORBED="" c author subject overlap
  for c in $(git rev-list "$BASE..$MAIN"); do
    author=$(git log -1 --format=%ae "$c")
    subject=$(git log -1 --format=%s "$c")
    if [ "$author" != "$BOT_AUTHOR" ] || ! printf '%s\n' "$subject" | grep -Eq "$BOT_SUBJECT"; then
      REASON="$c ($subject) on main is not a bot commit"
      return 1
    fi
    ABSORBED="$ABSORBED$c $subject"$'\n'
  done
  overlap=$(comm -12 <(git diff --no-renames --name-only "$BASE" "$MAIN" | sort) <(git diff --no-renames --name-only "$BASE" "$SHA" | sort))
  if [ -n "$overlap" ]; then
    REASON="the bot commits and the tested commits both touch: $(echo "$overlap" | tr '\n' ' ')"
    return 1
  fi
  if ! replay_on "$MAIN"; then
    REASON="replaying the tested commits on main conflicts"
    return 1
  fi
  echo "promote: main moved only by bot commits, absorbed without a retest (disjoint paths):"
  printf '%s' "$ABSORBED" | sed 's/^/promote:   /'
  echo "promote: tested $SHA replayed on main as $NEW"
  return 0
}

# D1166: main moved by other commits. Rebase and push only when the affected
# project sets are disjoint, neither side touches a global input, and the
# rebase is clean (decision: promote-decision.mjs). Retries the WHOLE decision
# when main moves again before the push; a push is never a force.
try_smart() {
  local attempt out files_main files_staged pm ps
  files_main=$(mktemp) files_staged=$(mktemp)
  for attempt in $(seq 1 "$SMART_ATTEMPTS"); do
    git fetch "$REMOTE" main --quiet
    MAIN=$(git rev-parse "$REMOTE/main")
    BASE=$(git merge-base "$MAIN" "$SHA") || { REASON="no common history"; return 1; }
    git diff --no-renames --name-only "$BASE" "$MAIN" > "$files_main"
    git diff --no-renames --name-only "$BASE" "$SHA" > "$files_staged"
    # Rebase first: the sets are computed on the COMBINED tree, so an edge that
    # only one side has (main makes Q import P while staged changes P) is seen.
    if ! replay_on "$MAIN"; then
      REASON="rebasing the tested commits onto main conflicts"
      return 1
    fi
    link_deps "$TMP"
    if ! pm=$(cd "$TMP" && $AFFECTED_CMD "$files_main") || ! ps=$(cd "$TMP" && $AFFECTED_CMD "$files_staged"); then
      REASON="could not compute the affected project sets"
      return 1
    fi
    pm=$(printf '%s' "$pm" | tail -n 1)
    ps=$(printf '%s' "$ps" | tail -n 1)
    if out=$(node "$SCRIPT_DIR/promote-decision.mjs" --main-files "$files_main" --staged-files "$files_staged" \
      --main-projects "$pm" --staged-projects "$ps"); then
      :
    else
      REASON=$(printf '%s\n' "$out" | head -n 1 | sed 's/^REFUSE: //')
      return 1
    fi
    if [ "${PROMOTE_DRY_RUN:-}" = "1" ]; then
      echo "promote: dry run, smart promote would push $NEW (tested $SHA rebased on $MAIN) and delete $BRANCH"
      printf 'promote: %s\n' "$out"
      exit 0
    fi
    if git push "$REMOTE" "$NEW:refs/heads/main" >/dev/null 2>&1; then
      echo "promote: SMART PROMOTE (D1166): main moved since the tested base, the combination was NOT tested"
      echo "promote: allowed because:"
      printf '%s\n' "$out" | sed 's/^/promote:   /'
      echo "promote: tested $SHA rebased onto $MAIN as $NEW (attempt $attempt of $SMART_ATTEMPTS)"
      SHA="$NEW"
      SMART_PUSHED=1
      return 0
    fi
    echo "promote: main moved again while pushing (attempt $attempt of $SMART_ATTEMPTS), deciding again"
  done
  REASON="main kept moving: $SMART_ATTEMPTS push attempts lost the race"
  return 1
}

git fetch "$REMOTE" main --quiet
MAIN=$(git rev-parse "$REMOTE/main")

if [ "$MAIN" = "$SHA" ]; then
  echo "promote: main is already at $SHA"
elif ! git merge-base --is-ancestor "$MAIN" "$SHA"; then
  refuse_moved() {
    echo "promote: main moved ($MAIN is not an ancestor of $SHA): $1: rebase on origin/main and push again" >&2
    echo "::error::main moved: rebase on origin/main and push again ($1)"
    exit 1
  }
  BASE=$(git merge-base "$MAIN" "$SHA") || refuse_moved "no common history"
  if try_bot; then
    SHA="$NEW"
  else
    BOT_REASON="$REASON"
    if try_smart; then
      :
    else
      refuse_moved "bot-only absorb refused ($BOT_REASON); smart promote refused ($REASON)"
    fi
  fi
fi

if [ "$MAIN" != "$SHA" ] && [ -n "$(git diff --no-renames --name-only "$MAIN" "$SHA" -- .github/workflows)" ]; then
  echo "promote: this change touches .github/workflows, which the workflow token cannot push: push it to main by hand" >&2
  echo "::error::workflow files changed: GITHUB_TOKEN cannot promote this; push it by hand"
  exit 1
fi

if [ "${PROMOTE_DRY_RUN:-}" = "1" ]; then
  echo "promote: dry run, would push $SHA to main and delete $BRANCH"
  exit 0
fi

if [ "$MAIN" != "$SHA" ] && [ -z "$SMART_PUSHED" ]; then
  git push "$REMOTE" "$SHA:refs/heads/main"
fi
git push "$REMOTE" --delete "$BRANCH"
echo "promote: main is now $SHA, $BRANCH deleted"
