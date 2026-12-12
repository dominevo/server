/**
 * The fresh single read the rule tester takes of a `deviceReading` gate.
 */
import type { NcDeviceReadingCondition } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeviceReadingCache } from '../device-reading-cache.js'

const NOW = 1_800_000_000_000
const GATE: NcDeviceReadingCondition = {
  deviceId: 9,
  cap: 'weather',
  fieldPath: 'rain',
  operator: 'gt',
  value: 0,
}

function cache(read?: (id: number) => Promise<Record<string, unknown> | null>) {
  return new NcDeviceReadingCache({
    logger: makeSilentLogger(),
    now: () => NOW,
    ...(read !== undefined ? { readSlices: read } : {}),
  })
}

describe('NcDeviceReadingCache.readFresh', () => {
  it('judges the gate on a FRESH read, not on the cache', async () => {
    const c = cache(async () => ({ weather: { rain: 3, lastFetchedAt: NOW } }))
    expect(await c.readFresh(GATE)).toBe(true)
    // …and hands the read to the cache so the engine agrees with it.
    expect(c.gateOf(GATE)).toBe(true)
  })

  it('a gate that reads false is false', async () => {
    const c = cache(async () => ({ weather: { rain: 0, lastFetchedAt: NOW } }))
    expect(await c.readFresh(GATE)).toBe(false)
  })

  it('a stale slice is unknown (null), never false', async () => {
    const c = cache(async () => ({ weather: { rain: 0, lastFetchedAt: NOW - 3_600_000 } }))
    expect(await c.readFresh(GATE)).toBeNull()
  })

  it('a failed, thrown or unwired read is unknown (null), never false (D393)', async () => {
    expect(await cache(async () => null).readFresh(GATE)).toBeNull()
    expect(
      await cache(async () => {
        throw new Error('boom')
      }).readFresh(GATE),
    ).toBeNull()
    expect(await cache().readFresh(GATE)).toBeNull()
  })
})
