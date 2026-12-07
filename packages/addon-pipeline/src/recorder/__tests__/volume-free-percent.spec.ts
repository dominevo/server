/**
 * The relocate engine's REAL free-space read (not the injected `freePercentOf`
 * the engine specs replace it with): it measures a class subtree that does not
 * exist yet at its floor, never above the floor, and says why when it cannot.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { volumeFreePercent } from '../relocate-engine.js'

describe('volumeFreePercent (real filesystem)', () => {
  let base: string

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'vfp-'))
  })
  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  it('a subtree that does not exist yet is measured at the floor that does', async () => {
    const failures: unknown[] = []
    const free = await volumeFreePercent(path.join(base, 'recordings'), base, (e) =>
      failures.push(e),
    )
    expect(free).not.toBeNull()
    expect(free).toBeGreaterThan(0)
    expect(failures).toEqual([])
  })

  it('a missing FLOOR is unknown and reports the failure — it never falls back to a parent disk', async () => {
    const failures: unknown[] = []
    const floor = path.join(base, 'not-mounted')
    const free = await volumeFreePercent(path.join(floor, 'recordings'), floor, (e) =>
      failures.push(e),
    )
    expect(free).toBeNull()
    expect(failures).toHaveLength(1)
  })

  it('without a floor the subtree is measured as it is (no climb)', async () => {
    const free = await volumeFreePercent(path.join(base, 'recordings'))
    expect(free).toBeNull()
  })
})
