#!/usr/bin/env bash
# Promote a tested staging sha to main (D1108). Used by the `promote` job of
# ci.yml and exercised by scripts/__tests__/ship-staging.spec.ts.
#
# Usage: promote-staging.sh <sha> <staging-branch>
# Env:   PROMOTE_REMOTE (default origin), PROMOTE_DRY_RUN=1 (decide, do not push)
#
# - main must be an ancestor of <sha>: the push is a fast-forward of the exact
#   sha that was tested. Never a force, never a rebase.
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
  echo "promote: main moved ($MAIN is not an ancestor of $SHA): rebase on origin/main and push again" >&2
  echo "::error::main moved: rebase on origin/main and push again"
  exit 1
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
