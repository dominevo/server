/**
 * A fresh dispatcher knows no target limit until the catalog is read. `loadTargetLimits` reads it
 * once, so the first drain applies `maxConcurrent` (planning#986).
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDispatcher } from '../dispatcher.js'

describe('NcDispatcher.loadTargetLimits', () => {
  it('a cold dispatcher answers the limit of a target after loading, and reads the catalog once', async () => {
    let reads = 0
    const dispatcher = new NcDispatcher({
      logger: makeSilentLogger(),
      listTargets: async () => {
        reads += 1
        return [
          { id: 'phone', addonId: 'x', name: 'p', kind: 'k', enabled: true, maxConcurrent: 1 },
        ]
      },
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Cam',
      now: () => 1_800_000_000_000,
    })
    expect(dispatcher.deliveryConcurrencyLimit('phone')).toBeNull()
    await dispatcher.loadTargetLimits()
    expect(dispatcher.deliveryConcurrencyLimit('phone')).toBe(1)
    await dispatcher.loadTargetLimits()
    expect(reads).toBe(1)
  })
})

describe('NcDispatcher.isSentOnceTarget', () => {
  it('only a target of the group kind is sent once', async () => {
    const dispatcher = new NcDispatcher({
      logger: makeSilentLogger(),
      listTargets: async () => [
        { id: 'family', addonId: 'x', name: 'f', kind: 'group', enabled: true },
        { id: 'phone', addonId: 'x', name: 'p', kind: 'pushover', enabled: true },
      ],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Cam',
      now: () => 1_800_000_000_000,
    })
    expect(dispatcher.isSentOnceTarget('family')).toBe(false)
    await dispatcher.loadTargetLimits()
    expect(dispatcher.isSentOnceTarget('family')).toBe(true)
    expect(dispatcher.isSentOnceTarget('phone')).toBe(false)
  })
})
