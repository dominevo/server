/**
 * `check-types-state-chunk-shared` — fixtures stand in for `packages/types/dist`:
 * the two entries and the chunk(s) the state accessors live in.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stateChunkProblems } from '../check-types-state-chunk-shared.js'

const dirs: string[] = []

function dist(files: Readonly<Record<string, string>>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'types-state-'))
  dirs.push(dir)
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body)
  return dir
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const STATE =
  'function isInstanceOn() {}\nfunction getDebugInterest() {}\nfunction getLogChannelRegistry() {}\n'

describe('types state chunk sharing', () => {
  it('passes when one chunk holds every state module and both entries load it', () => {
    const dir = dist({
      'index.mjs': 'import "./state.mjs"',
      'addon.mjs': 'import "./state.mjs"',
      'state.mjs': STATE,
    })
    expect(stateChunkProblems(dir)).toEqual([])
  })

  it('fails when an entry carries its own copy of a state module', () => {
    const dir = dist({
      'index.mjs': `import "./state.mjs"\n${STATE}`,
      'addon.mjs': 'import "./state.mjs"',
      'state.mjs': STATE,
    })
    const problems = stateChunkProblems(dir)
    expect(problems.map((p) => p.marker).sort()).toEqual([
      'debug interest',
      'instance switches',
      'log channel registry',
    ])
    expect(problems[0]?.detail).toContain('2 built files')
  })

  it('fails when /addon does not load the chunk the root loads', () => {
    const dir = dist({
      'index.mjs': 'import "./state.mjs"',
      'addon.mjs': '',
      'state.mjs': STATE,
    })
    expect(stateChunkProblems(dir).every((p) => p.detail.includes('not loaded by addon.mjs'))).toBe(
      true,
    )
  })
})
