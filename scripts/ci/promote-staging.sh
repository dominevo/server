#!/usr/bin/env bash
# Promote a tested staging sha to main (D1108). Used by the `promote` job of
# ci.yml and exercised by scripts/__tests__/ship-staging.spec.ts.
#
# Usage: promote-staging.sh <sha> <staging-branch>
# Env:   PROMOTE_REMOTE (default origin), PROMOTE_DRY_RUN=1 (decide, do not push)
#
# - main must be an ancestor of <sha>: the push is a fast-forward of the exact
#   sha that was tested. Never a force.
# - exception (D1147): when main moved ONLY by bot commits (author
#   actions@github.com, subject `chore: viewer vX.Y.Z (...)` or
#   `chore: publish packages ... [skip ci]`) that touch no path the tested
#   commits touch, the tested commits are replayed on main and that result is
#   fast-forwarded without a retest. Anything else refuses as before.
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

git fetch "$REMOTE" main --quiet
MAIN=$(git rev-parse "$REMOTE/main")

if [ "$MAIN" = "$SHA" ]; then
  echo "promote: main is already at $SHA"
elif ! git merge-base --is-ancestor "$MAIN" "$SHA"; then
  refuse_moved() {
    echo "promote: main moved ($MAIN is not an ancestor of $SHA): $1: rebase on origin/main and push again" >&2
    echo "::error::main moved: rebase on origin/main and push again"
    exit 1
  }
  BASE=$(git merge-base "$MAIN" "$SHA") || refuse_moved "no common history"
  BOT_AUTHOR="actions@github.com"
  BOT_SUBJECT='^chore: (viewer v[0-9]+\.[0-9]+\.[0-9]+ \(.*\)|publish packages .*\[skip ci\])$'
  ABSORBED=""
  for c in $(git rev-list "$BASE..$MAIN"); do
    author=$(git log -1 --format=%ae "$c")
    subject=$(git log -1 --format=%s "$c")
    if [ "$author" != "$BOT_AUTHOR" ] || ! printf '%s\n' "$subject" | grep -Eq "$BOT_SUBJECT"; then
      refuse_moved "$c ($subject) on main is not a bot commit"
    fi
    ABSORBED="$ABSORBED$c $subject"$'\n'
  done
  OVERLAP=$(comm -12 <(git diff --name-only "$BASE" "$MAIN" | sort) <(git diff --name-only "$BASE" "$SHA" | sort))
  if [ -n "$OVERLAP" ]; then
    refuse_moved "the bot commits and the tested commits both touch: $(echo "$OVERLAP" | tr '\n' ' ')"
  fi
  TMP=$(mktemp -d)
  trap 'git worktree remove --force "$TMP" >/dev/null 2>&1 || true' EXIT
  git worktree add --detach --quiet "$TMP" "$SHA"
  if ! git -C "$TMP" -c user.name="promote" -c user.email="$BOT_AUTHOR" rebase --quiet --onto "$MAIN" "$BASE" >/dev/null 2>&1; then
    git -C "$TMP" rebase --abort >/dev/null 2>&1 || true
    refuse_moved "replaying the tested commits on main conflicts"
  fi
  NEW=$(git -C "$TMP" rev-parse HEAD)
  echo "promote: main moved only by bot commits, absorbed without a retest (disjoint paths):"
  printf '%s' "$ABSORBED" | sed 's/^/promote:   /'
  echo "promote: tested $SHA replayed on main as $NEW"
  SHA="$NEW"
fi

if [ "$MAIN" != "$SHA" ] && [ -n "$(git diff --name-only "$MAIN" "$SHA" -- .github/workflows)" ]; then
  echo "promote: this change touches .github/workflows, which the workflow token cannot push: push it to main by hand" >&2
  echo "::error::workflow files changed: GITHUB_TOKEN cannot promote this; push it by hand"
  exit 1
fi

if [ "${PROMOTE_DRY_RUN:-}" = "1" ]; then
  echo "promote: dry run, would push $SHA to main and delete $BRANCH"
  exit 0
fi

if [ "$MAIN" != "$SHA" ]; then
  git push "$REMOTE" "$SHA:refs/heads/main"
fi
git push "$REMOTE" --delete "$BRANCH"
echo "promote: main is now $SHA, $BRANCH deleted"
