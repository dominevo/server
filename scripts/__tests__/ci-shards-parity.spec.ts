import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

// Every case waits on real git and bash processes: on a loaded machine the wait, not the
// result, passes the default 10 s.
vi.setConfig({ testTimeout: 60_000 })

/**
 * The test shards live in two places: the matrix of ci.yml (what runs) and
 * the SHARDS table of test-affected.sh (what each shard tests). A shard in
 * one and not the other is either a job that exits "unknown shard" or a
 * slice of tests nobody runs.
 */
function matrixShards(): string[] {
  const yml = readFileSync('.github/workflows/ci.yml', 'utf8')
  const block = yml.match(/matrix:\n\s+shard:\n((?:\s+- [\w-]+\n)+)/)
  if (block === null) throw new Error('ci.yml has no tests matrix')
  return [...block[1].matchAll(/- ([\w-]+)/g)].map((m) => m[1])
}

function scriptShards(): string[] {
  return execFileSync('bash', ['scripts/ci/test-affected.sh', '--list-shards'], {
    encoding: 'utf8',
  })
    .trim()
    .split(/\s+/)
}

interface ShardEntry {
  readonly projects: readonly string[]
  readonly slice: string | null
}

/** What each heavy shard tests: its projects and the vitest slice ("i/n") it hands them. */
function shardTable(): Record<string, ShardEntry> {
  const parsed: unknown = JSON.parse(
    execFileSync('bash', ['scripts/ci/test-affected.sh', '--shard-table'], { encoding: 'utf8' }),
  )
  if (typeof parsed !== 'object' || parsed === null)
    throw new Error('--shard-table is not an object')
  const table: Record<string, ShardEntry> = {}
  for (const [shard, entry] of Object.entries(parsed)) {
    const projects: unknown = entry?.projects
    const slice: unknown = entry?.slice
    if (!Array.isArray(projects) || !projects.every((p) => typeof p === 'string')) {
      throw new Error(`--shard-table: ${shard} has no project list`)
    }
    if (slice !== null && typeof slice !== 'string') {
      throw new Error(`--shard-table: ${shard} has a slice that is not "i/n"`)
    }
    table[shard] = { projects, slice }
  }
  return table
}

describe('CI test shards', () => {
  it('ui-library runs as two slices, in two jobs', () => {
    const table = shardTable()
    expect(table['ui-library']).toBeUndefined()
    expect(table['ui-library-1']).toEqual({ projects: ['@dominevo/ui-library'], slice: '1/2' })
    expect(table['ui-library-2']).toEqual({ projects: ['@dominevo/ui-library'], slice: '2/2' })
  })

  it('every spec file of a heavy project runs exactly once: whole in one job, or as slices 1/n to n/n', () => {
    const slicesOf = new Map<string, string[]>()
    for (const { projects, slice } of Object.values(shardTable())) {
      for (const project of projects) {
        slicesOf.set(project, [...(slicesOf.get(project) ?? []), slice ?? 'whole'])
      }
    }
    expect(slicesOf.size).toBeGreaterThan(0)
    for (const [project, slices] of slicesOf) {
      const n = slices.length
      const complete =
        n === 1 ? ['whole'] : Array.from({ length: n }, (_unused, i) => `${i + 1}/${n}`)
      expect([...slices].sort(), project).toEqual(complete)
    }
  })

  it('the shard names come from the table, never from a second list', () => {
    const light = scriptShards().filter((s) => s.startsWith('light-'))
    expect(scriptShards()).toEqual([...Object.keys(shardTable()), ...light])
  })

  it('ci.yml runs exactly the shards test-affected.sh knows (plus typecheck and guards)', () => {
    expect([...scriptShards(), 'typecheck', 'guards'].sort()).toEqual(matrixShards().sort())
  })

  it('the light lane is spread over four shards, so no one job carries the slow addons', () => {
    expect(scriptShards().filter((s) => s.startsWith('light-'))).toEqual([
      'light-a',
      'light-b',
      'light-c',
      'light-d',
    ])
  })

  it('a run is at most 20 jobs: the hosted concurrency cap, so no job waits for a slot', () => {
    expect(matrixShards().length).toBeLessThanOrEqual(20)
  })

  it('the guards run in the guards job, the only one that builds every dist; typecheck reads declarations only', () => {
    const yml = readFileSync('.github/workflows/ci.yml', 'utf8')
    expect(yml).toMatch(
      /- name: Runner and addon barrel guards \(D28\)\n\s+if: matrix\.shard == 'guards'/,
    )
    expect(yml).toMatch(/- name: Addon dist footprint \(D28\)\n\s+if: matrix\.shard == 'guards'/)
    expect(yml).toMatch(/node scripts\/ci\/typecheck-prep\.mjs/)
  })

  it('the light addons are placed by weight, the same in every job, and each group gets some', () => {
    const groups = new Set(
      scriptShards()
        .filter((s) => s.startsWith('light-'))
        .map((shard) =>
          execFileSync(
            'bash',
            [
              'scripts/ci/test-affected.sh',
              '--shard',
              shard,
              '--files',
              'package.json',
              '--projects-only',
            ],
            { encoding: 'utf8' },
          ).trim(),
        ),
    )
    expect(groups.size).toBe(4)
  })

  it('the Nx cache is saved by one job, not by all of them', () => {
    const yml = readFileSync('.github/workflows/ci.yml', 'utf8')
    expect(yml).toMatch(/uses: actions\/cache\/restore@v4[\s\S]{0,200}\.nx\/cache/)
    expect(yml).toMatch(/uses: actions\/cache\/save@v4[\s\S]{0,200}\.nx\/cache/)
    const combined = yml
      .split('\n      - name:')
      .filter((step) => /uses: actions\/cache@v4/.test(step) && step.includes('.nx/cache'))
    expect(combined).toEqual([])
  })
})
