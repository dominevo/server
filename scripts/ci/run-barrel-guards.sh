#!/usr/bin/env bash
# The source and dist guards of CI's `guards` lane, mostly D28 barrels: the ONE list, called by
# .github/workflows/ci.yml and by scripts/ci/verify-push.sh so the two cannot
# diverge (planning#379: a value import from the @dominevo/types barrel in
# packages/system passed verify:push and went red in CI).
#
#   source  no bare '@dominevo/types' VALUE import reachable from the
#           addon-runner / addon-utils, and the generated device-local-state
#           cap-name table imports no schema (D1074); the app icons shipped with
#           @dominevo/develop equal the apps' own (D1299); no sensor publishes a
#           placeholder 0 as a reading (pure source scans, ~1 s)
#   dist    the BUILT addon-runner and addon-utils carry no schema barrel
#           (reads packages/system/dist: build it first, ~2 s), and the built
#           types root and /addon share one copy of each process-wide state module
#   all     both (CI)
#
# Usage: scripts/ci/run-barrel-guards.sh [source|dist|all]
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
MODE="${1:-all}"
RC=0
if [[ "$MODE" == "source" || "$MODE" == "all" ]]; then
  echo "guards: runner and addon sources are barrel-free (D28)"
  npx tsx scripts/check-runner-barrel-free.ts || RC=1
  echo "guards: the generated device-local-state table is schema-free (D1074)"
  npx tsx scripts/check-device-local-state-schema-free.ts || RC=1
  echo "guards: the shipped app icons are the ones the apps serve (D1299)"
  npx tsx scripts/check-family-icon-copies.ts || RC=1
  echo "guards: a sensor that has read nothing says null, not 0 (planning#1803)"
  npx tsx scripts/check-no-placeholder-reading.ts || RC=1
fi
if [[ "$MODE" == "dist" || "$MODE" == "all" ]]; then
  echo "guards: runner dist is barrel-free (D28)"
  npx tsx scripts/check-runner-dist-barrel-free.ts || RC=1
  echo "guards: root and /addon share one copy of the state a core block redirects (planning#1413)"
  npx tsx scripts/check-types-state-chunk-shared.ts || RC=1
fi
exit $RC
