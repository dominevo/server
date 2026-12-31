#!/usr/bin/env bash
# Split nx test into a heavy serial lane and a light parallel lane.
#
# Heavy suites (system, pipeline, admin-ui, …) carry fake-timer / watcher
# timing tests that fail by lottery when overlapped with other large vitest
# runs — measured on ci-runner (parallel=1 forever) and again on
# agent-b (38132637960 SIGTERM grace; 38133811367 preroll settle).
# Light addons are small enough to share --parallel safely.
#
# Shards: CI runs one matrix job per shard (heavy package(s) alone, light addons
# in four weight-assigned groups). A shard job is the serial schedule below —
# the same projects and the same nx commands as before. `npm run verify:push`
# on a developer machine (no `CI` env) does not walk the shards: it runs the
# heavy and light lanes together (`scripts/ci/run-test-lanes.mjs`). The shard
# table lives HERE only.
#
# Usage:
#   scripts/ci/test-affected.sh [--shard <name>] --files "$CHANGED"
#   scripts/ci/test-affected.sh [--shard <name>] --files-from <file>   (comma or newline list)
#   scripts/ci/test-affected.sh [--shard <name>] --all
#   scripts/ci/test-affected.sh --list-shards
#   scripts/ci/test-affected.sh --shard-table     (JSON: heavy shard -> projects and vitest slice)
set -euo pipefail

LIGHT_PARALLEL="${LIGHT_PARALLEL:-2}"
MODE=""
FILES=""
FILES_FROM=""
SHARD="all"
PROJECTS_ONLY=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --files)
      MODE=files
      FILES="${2:-}"
      shift 2
      ;;
    --files-from)
      MODE=files
      FILES_FROM="${2:-}"
      shift 2
      ;;
    --shard)
      SHARD="${2:-}"
      shift 2
      ;;
    --list-shards)
      # Both answers are printed from the one table below, by the node block.
      MODE=list
      shift
      ;;
    --shard-table)
      MODE=table
      shift
      ;;
    --projects-only)
      # Print the nx projects this shard tests (comma list) and exit: CI builds
      # only those and their dependencies instead of every affected project.
      PROJECTS_ONLY=1
      shift
      ;;
    --all)
      MODE=all
      shift
      ;;
    *)
      echo "usage: $0 [--shard <name>] --files <comma-separated> | --files-from <file> | --all" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$MODE" ]]; then
  echo "usage: $0 [--shard <name>] --files <comma-separated> | --files-from <file> | --all" >&2
  exit 2
fi

# A list read from a file never travels through argv or the environment (each
# is capped near 128 KiB on Linux): node reads the file itself.
if [[ -n "$FILES_FROM" ]]; then
  [[ -s "$FILES_FROM" ]] && FILES="from-file"
fi

if [[ "$MODE" == files && -z "$FILES" ]]; then
  [[ -n "$PROJECTS_ONLY" ]] && exit 0
  echo "test-affected: empty --files — nothing to test"
  exit 0
fi

# Resolve project lists (heavy vs light) in node — portable, no bash-4 maps.
# The heredoc is NOT inside $( ): macOS bash 3.2 mis-parses a backtick in a
# heredoc nested in a command substitution ("unexpected EOF").
PROJECT_LISTS="$(mktemp)"
trap 'rm -f "$PROJECT_LISTS"' EXIT
MODE="$MODE" FILES="$FILES" FILES_FROM="$FILES_FROM" SHARD="$SHARD" node > "$PROJECT_LISTS" <<'NODE'
const { execFileSync } = require('node:child_process')
// Heavy packages carry the bulk of the time and run serial inside their shard.
// Measured on the 2026-10-31 nightly (4 vCPU, 2 workers): admin-ui 572 s,
// server 422, pipeline 385, post-analysis 360, system 270, ui-library 222,
// orchestrator + types 206 — most of it module import / jsdom setup per file,
// not test bodies, so it divides cleanly across files. A big package is
// therefore SPLIT with vitest's own `--shard=i/n` (files, deterministic) into n
// jobs, which is what brings a framework-wide push (everything affected) under
// the budget: wall clock = job setup + the slowest slice. Every other
// project is light and lands in one of four groups (LIGHT_WEIGHTS) —
// stable whatever the affected set is, so a project can never fall between
// shards. `vitest` is the shard `v` ("i/n") handed to the package's own test
// script after `--`; an unsplit shard has none. Vitest orders a project's spec
// files by a hash of their path and cuts that list into n consecutive ranges,
// so slices 1/n to n/n of one n hold every file exactly once; the parity spec
// refuses a project whose slices are not that complete set.
const SHARDS = {
  'system-1': { p: ['@dominevo/server-framework'], v: '1/3' },
  'system-2': { p: ['@dominevo/server-framework'], v: '2/3' },
  'system-3': { p: ['@dominevo/server-framework'], v: '3/3' },
  'pipeline-1': { p: ['@dominevo/addon-pipeline'], v: '1/2' },
  'pipeline-2': { p: ['@dominevo/addon-pipeline'], v: '2/2' },
  'admin-ui-1': { p: ['@dominevo/addon-admin-ui'], v: '1/4' },
  'admin-ui-2': { p: ['@dominevo/addon-admin-ui'], v: '2/4' },
  'admin-ui-3': { p: ['@dominevo/addon-admin-ui'], v: '3/4' },
  'admin-ui-4': { p: ['@dominevo/addon-admin-ui'], v: '4/4' },
  // Two jobs again: one job was 948 s of tests for 644 files on 2026-12-30
  // (52828861260), the slowest of the run by three minutes.
  'ui-library-1': { p: ['@dominevo/ui-library'], v: '1/2' },
  'ui-library-2': { p: ['@dominevo/ui-library'], v: '2/2' },
  'server-1': { p: ['@dominevo/server'], v: '1/2' },
  'server-2': { p: ['@dominevo/server'], v: '2/2' },
  // post-analysis (166 s of tests in a job of its own) rides here: its slot
  // went to the second half of ui-library.
  core: { p: ['@dominevo/types', '@dominevo/addon-pipeline-orchestrator', '@dominevo/addon-post-analysis'] },
}
const HEAVY_SHARDS = Object.keys(SHARDS)
const LIGHT_SHARDS = ['light-a', 'light-b', 'light-c', 'light-d']
// A run is capped at 20 jobs (hosted concurrency), so the slice counts above are
// the ones that balance the measured work over 18 test jobs: wall time of each
// heavy package / slices, from the vitest `Duration` of two full-scope runs on
// 2026-12-17 (50054039243, 50059211346): admin-ui 1624 s (4 slices), server-framework 1082
// (3), server 722 (2), pipeline 706 (2), types + orchestrator 320 (1). The light
// weights were measured again on 2026-12-30 (52745765483), and the light
// addons now fill four groups. The light addons are placed by that weight table, longest
// first onto the least loaded group (LPT) — the same answer in every shard job,
// because it is computed from the whole table, never from the affected set. A
// project the table does not know still lands by hash of its NAME, so it can
// never fall between shards. Refresh the weights when a run shows a group more
// than ~15% over the others (seconds of vitest Duration, parallel=2 lane).
const LIGHT_WEIGHTS = {
  '@dominevo/addon-media-library': 361,
  '@dominevo/addon-provider-homeassistant': 177,
  '@dominevo/addon-provider-reolink': 172,
  '@dominevo/addon-ai': 119,
  '@dominevo/addon-provider-homematic': 115,
  'dominevo': 115,
  '@dominevo/addon-provider-bosch': 114,
  '@dominevo/addon-matter-broker': 106,
  '@dominevo/addon-model-studio': 106,
  '@dominevo/addon-export-alexa': 88,
  '@dominevo/addon-provider-velux': 82,
  '@dominevo/addon-import-alexa': 80,
  '@dominevo/addon-core-apps': 79,
  '@dominevo/addon-training': 79,
  '@dominevo/addon-net-tools': 78,
  '@dominevo/addon-export-hap': 73,
  '@dominevo/addon-provider-hikvision': 66,
  '@dominevo/addon-provider-esphome': 54,
  '@dominevo/addon-media-transcode': 53,
  '@dominevo/addon-provider-unraid': 52,
  '@dominevo/addon-provider-dreame': 49,
  '@dominevo/addon-provider-enpal': 49,
  '@dominevo/addon-provider-unifi': 45,
  '@dominevo/addon-notifiers': 44,
  '@dominevo/addon-provider-vesync': 43,
  '@dominevo/addon-provider-gree': 38,
  '@dominevo/addon-provider-ecowitt': 37,
  '@dominevo/addon-benchmark': 31,
  '@dominevo/addon-provider-zigbee-z2m': 31,
  '@dominevo/addon-export-google': 30,
  '@dominevo/addon-provider-petkit': 29,
  '@dominevo/addon-provider-rademacher': 29,
  '@dominevo/addon-provider-amcrest': 28,
  '@dominevo/addon-provider-kia': 28,
  '@dominevo/addon-osd-manager': 27,
  '@dominevo/addon-provider-dreo': 27,
  '@dominevo/addon-provider-wyze': 27,
  '@dominevo/addon-provider-mqtt-ha': 26,
  '@dominevo/develop': 25,
  '@dominevo/addon-google-services': 24,
  'sdk': 19,
  '@dominevo/addon-cloudflare': 18,
  '@dominevo/addon-provider-tuya': 18,
  '@dominevo/addon-agent-ui': 17,
  '@dominevo/addon-provider-chromecast': 17,
  '@dominevo/addon-provider-rtsp': 17,
  '@dominevo/addon-waste-collections': 17,
  '@dominevo/addon-provider-onvif': 16,
  '@dominevo/addon-auth': 14,
  '@dominevo/addon-provider-dlna': 14,
  '@dominevo/addon-export-onvif': 13,
  '@dominevo/addon-smtp-nodemailer': 13,
  '@dominevo/addon-tailscale': 12,
  '@dominevo/mcp-develop': 12,
  '@dominevo/addon-mqtt-broker': 10,
  '@dominevo/addon-decoder-nodeav': 9,
  '@dominevo/desktop': 9,
  '@dominevo/node-root': 9,
  '@dominevo/addon-pirate-weather': 8,
  '@dominevo/addon-static-turn': 8,
  '@dominevo/addon-remote-storage': 1,
}
const LIGHT_PINS = {}
{
  const load = LIGHT_SHARDS.map(() => 0)
  for (const [name, weight] of Object.entries(LIGHT_WEIGHTS).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    const i = load.indexOf(Math.min(...load))
    load[i] += weight
    LIGHT_PINS[name] = i
  }
}
const heavy = new Set(Object.values(SHARDS).flatMap((s) => s.p))
const hash = (name) => {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h
}
const shardsOf = (p) => (heavy.has(p) ? HEAVY_SHARDS.filter((s) => SHARDS[s].p.includes(p)) : [LIGHT_SHARDS[p in LIGHT_PINS ? LIGHT_PINS[p] : hash(p) % LIGHT_SHARDS.length]])
const wanted = process.env.SHARD
if (wanted !== 'all' && !HEAVY_SHARDS.includes(wanted) && !LIGHT_SHARDS.includes(wanted)) {
  console.error(`test-affected: unknown shard "${wanted}"`)
  process.exit(2)
}
const mode = process.env.MODE
if (mode === 'list') {
  console.log([...HEAVY_SHARDS, ...LIGHT_SHARDS].join(' '))
  process.exit(0)
}
if (mode === 'table') {
  console.log(JSON.stringify(Object.fromEntries(HEAVY_SHARDS.map((s) => [s, { projects: SHARDS[s].p, slice: SHARDS[s].v ?? null }]))))
  process.exit(0)
}
const files = process.env.FILES_FROM
  ? require('node:fs').readFileSync(process.env.FILES_FROM, 'utf8').split(/[\n,]/).filter(Boolean).join(',')
  : process.env.FILES || ''
const nxJson = (args) => JSON.parse(execFileSync('npx', ['nx', 'show', 'projects', ...args, '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
let all
if (mode === 'files') {
  // Affected is monotone per file (project graph + dependent cascade), so the
  // affected set of a list is the UNION of the affected sets of its slices:
  // slicing under the argv limit is exact. A stale base used to push the
  // list past it and fall back to testing every project.
  const SLICE = 60000
  const slices = []
  let cur = ''
  for (const f of files.split(',').filter(Boolean)) {
    if (cur && cur.length + f.length + 1 > SLICE) {
      slices.push(cur)
      cur = ''
    }
    cur = cur ? `${cur},${f}` : f
  }
  if (cur) slices.push(cur)
  const set = new Set()
  for (const sl of slices) for (const p of nxJson(['--affected', `--files=${sl}`])) set.add(p)
  all = [...set]
} else {
  all = nxJson([])
}
all = all.filter((p) => wanted === 'all' || shardsOf(p).includes(wanted))
const H = []
const L = []
for (const p of all) (heavy.has(p) ? H : L).push(p)
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
console.log(`HEAVY_CSV=${sh(H.join(','))}`)
console.log(`LIGHT_CSV=${sh(L.join(','))}`)
console.log(`VITEST_SHARD=${sh(SHARDS[wanted]?.v ?? '')}`)
NODE
if [[ "$MODE" == list || "$MODE" == table ]]; then
  cat "$PROJECT_LISTS"
  exit 0
fi
eval "$(cat "$PROJECT_LISTS")"

if [[ -n "$PROJECTS_ONLY" ]]; then
  printf '%s\n' "${HEAVY_CSV}${HEAVY_CSV:+${LIGHT_CSV:+,}}${LIGHT_CSV}"
  exit 0
fi

# CI keeps the serial heavy lane (timing specs failed when heavy suites overlapped
# on the shared runner). A machine without CI runs both lanes together; the
# worker budget is scripts/ci/lane-budget.mjs. VERIFY_LOCAL=0 forces this branch.
if node scripts/ci/lane-budget.mjs --enabled; then
  node scripts/ci/run-test-lanes.mjs --heavy "${HEAVY_CSV}" --light "${LIGHT_CSV}" --shard "${VITEST_SHARD}"
else
  if [[ -n "${HEAVY_CSV}" ]]; then
    echo "test-affected: heavy (parallel=1): ${HEAVY_CSV}"
    # A split shard hands vitest its slice after `--`; `all` (verify:push) runs whole.
    npx nx run-many -t test --projects="${HEAVY_CSV}" --parallel=1 --output-style stream \
      ${VITEST_SHARD:+-- "--shard=${VITEST_SHARD}"}
  else
    echo "test-affected: heavy lane empty"
  fi

  if [[ -n "${LIGHT_CSV}" ]]; then
    echo "test-affected: light (parallel=${LIGHT_PARALLEL}): ${LIGHT_CSV}"
    npx nx run-many -t test --projects="${LIGHT_CSV}" --parallel="${LIGHT_PARALLEL}" --output-style stream
  else
    echo "test-affected: light lane empty"
  fi
fi
