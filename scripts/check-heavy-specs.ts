#!/usr/bin/env tsx
/**
 * Heavy-spec guard — a `*.heavy.spec.*` file is out of every automatic lane and
 * IN the on-demand Checks workflow, never in neither.
 *
 * ## The failure this catches
 *
 * Specs that only time out under machine load kept turning `verify:push` and CI
 * red, so they were renamed `*.heavy.spec.*` and moved to Checks
 * (`npm run test:heavy`). Two ways that convention silently rots:
 *   1. the config that owns a heavy spec stops excluding `*.heavy.spec.*` — the
 *      spec is back in the per-push lane and the flake returns;
 *   2. `checks.yml` stops running `test:heavy` — the spec runs nowhere, and a
 *      test nobody runs reads as verification.
 *
 * ## What it checks
 *
 *   - every heavy spec's owning `vitest.config.*` (nearest ancestor) names
 *     `*.heavy.spec.*` in an exclusion;
 *   - `package.json` defines `test:heavy`, and `.github/workflows/checks.yml`
 *     runs it;
 *   - the NIGHTLY job of `.github/workflows/ci.yml` (the one gated on
 *     `schedule` / `workflow_dispatch`) runs `test:heavy` and `test:cluster` too:
 *     a spec left out of the per-push lane is still run every night, so the
 *     per-push set plus the nightly set is every spec (planning#319, D1197).
 *
 * Usage: npx tsx scripts/check-heavy-specs.ts
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { findHeavySpecs, owningProject } from './run-heavy-specs.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const EXCLUSION = '**/*.heavy.spec.*'
const NIGHTLY_JOB = 'nightly-extras'
const CONFIG_FILE = /^vitest\.config\.[cm]?[jt]s$/

export interface HeavyFacts {
  readonly projectConfigs: ReadonlyMap<string, string>
  readonly packageScripts: Readonly<Record<string, string>>
  readonly checksYaml: string
  readonly ciYaml: string
  readonly heavyCount: number
}

/** The body of one top-level job of a workflow file, or '' when it is absent. */
export function jobBlock(yaml: string, job: string): string {
  const start = yaml.search(new RegExp(`^  ${job}:\\s*$`, 'm'))
  if (start < 0) return ''
  const rest = yaml.slice(start + 1)
  const next = rest.search(/^  [\w-]+:\s*$/m)
  return next < 0 ? rest : rest.slice(0, next)
}

export function judge(facts: HeavyFacts): readonly string[] {
  const problems: string[] = []
  for (const [project, config] of facts.projectConfigs) {
    if (!config.includes(EXCLUSION)) {
      problems.push(
        `${project}: owns heavy specs but its vitest config does not exclude ${EXCLUSION}`,
      )
    }
  }
  if (facts.heavyCount > 0 && facts.packageScripts['test:heavy'] === undefined) {
    problems.push('package.json has no `test:heavy` script')
  }
  if (facts.heavyCount > 0 && !/npm run test:heavy\b/.test(facts.checksYaml)) {
    problems.push('.github/workflows/checks.yml does not run `npm run test:heavy`')
  }
  if (facts.heavyCount > 0) {
    const nightly = jobBlock(facts.ciYaml, NIGHTLY_JOB)
    if (nightly === '') {
      problems.push(`.github/workflows/ci.yml has no \`${NIGHTLY_JOB}\` job`)
    } else {
      if (!/github\.event_name == 'schedule'/.test(nightly) || !/workflow_dispatch/.test(nightly)) {
        problems.push(`ci.yml \`${NIGHTLY_JOB}\` is not gated on schedule + workflow_dispatch`)
      }
      for (const lane of ['test:heavy', 'test:cluster']) {
        if (!new RegExp(`run: npm run ${lane}\\b`).test(nightly)) {
          problems.push(`ci.yml \`${NIGHTLY_JOB}\` does not run \`npm run ${lane}\``)
        }
      }
    }
  }
  return problems
}

function configOf(project: string): string {
  const file = fs.readdirSync(project).find((f) => CONFIG_FILE.test(f))
  return file === undefined ? '' : fs.readFileSync(path.join(project, file), 'utf8')
}

function main(): number {
  const specs = findHeavySpecs()
  const projectConfigs = new Map<string, string>()
  for (const spec of specs) {
    const project = owningProject(spec)
    projectConfigs.set(path.relative(ROOT, project) || '.', configOf(project))
  }
  const pkg: { scripts?: Record<string, string> } = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
  )
  const problems = judge({
    projectConfigs,
    packageScripts: pkg.scripts ?? {},
    checksYaml: fs.readFileSync(path.join(ROOT, '.github/workflows/checks.yml'), 'utf8'),
    ciYaml: fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8'),
    heavyCount: specs.length,
  })
  if (problems.length > 0) {
    console.error(`check-heavy-specs: ${problems.length} problem(s)`)
    for (const p of problems) console.error(`  - ${p}`)
    return 1
  }
  console.log(
    `check-heavy-specs: OK — ${specs.length} heavy spec(s) in ${projectConfigs.size} project(s)`,
  )
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main())
