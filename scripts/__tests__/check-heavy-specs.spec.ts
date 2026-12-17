import { describe, expect, it } from 'vitest'
import { jobBlock, judge, type HeavyFacts } from '../check-heavy-specs.ts'

const NIGHTLY = `jobs:
  tests:
    runs-on: ubuntu-latest
  nightly-extras:
    if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'
    steps:
      - run: npm run test:cluster
      - run: npm run test:heavy
  promote:
    runs-on: ubuntu-latest
`

const GOOD: HeavyFacts = {
  projectConfigs: new Map([['packages/a', "exclude: ['**/*.heavy.spec.*']"]]),
  packageScripts: { 'test:heavy': 'tsx scripts/run-heavy-specs.ts' },
  checksYaml: 'run: npm run test:heavy',
  ciYaml: NIGHTLY,
  heavyCount: 1,
}

describe('check-heavy-specs judge', () => {
  it('accepts a wired convention', () => {
    expect(judge(GOOD)).toEqual([])
  })

  it('refuses a config that does not exclude heavy specs', () => {
    const problems = judge({ ...GOOD, projectConfigs: new Map([['packages/a', 'exclude: []']]) })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('packages/a')
  })

  it('refuses a checks workflow that stopped running test:heavy', () => {
    expect(judge({ ...GOOD, checksYaml: 'run: npm test' })).toHaveLength(1)
  })

  it('refuses a missing test:heavy script', () => {
    expect(judge({ ...GOOD, packageScripts: {} })).toHaveLength(1)
  })

  it('refuses a ci.yml whose nightly job stopped running the heavy specs', () => {
    const problems = judge({ ...GOOD, ciYaml: NIGHTLY.replace('npm run test:heavy', 'npm test') })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('test:heavy')
  })

  it('refuses a nightly job that is not gated on the nightly and manual events', () => {
    const problems = judge({
      ...GOOD,
      ciYaml: NIGHTLY.replace("github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'", "github.event_name == 'push'"),
    })
    expect(problems).toHaveLength(1)
  })

  it('refuses a ci.yml with no nightly job at all', () => {
    expect(judge({ ...GOOD, ciYaml: 'jobs:\n  tests:\n    runs-on: x\n' })).toHaveLength(1)
  })

  it('reads only the body of the named job', () => {
    expect(jobBlock(NIGHTLY, 'nightly-extras')).not.toContain('promote')
    expect(jobBlock(NIGHTLY, 'nightly-extras')).toContain('test:heavy')
  })
})
