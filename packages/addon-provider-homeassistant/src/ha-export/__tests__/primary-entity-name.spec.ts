/**
 * A device's PRIMARY entity is announced with `name: null`, so Home Assistant
 * names it after the device (`cover.tapparella`, not `cover.tapparella_cover`).
 * Exactly one native platform component makes it primary; secondaries keep
 * their labels. `unique_id` never changes.
 *
 * Disarm: drop the primary-name step in `buildDerivedPlan` — the cover spec fails.
 */
import { describe, expect, it } from 'vitest'
import { LEGACY_SUPPORT } from '../component-support.js'
import { buildDerivedPlan } from '../entity-catalog.js'
import type { CatalogDevice, HaPlatform } from '../types.js'

const NATIVE = { platforms: new Set<HaPlatform>([...LEGACY_SUPPORT, 'cover', 'lock']) }

function device(boundCaps: readonly string[], features: readonly string[] = []): CatalogDevice {
  return {
    id: 5384,
    name: 'Tapparella',
    type: 'cover',
    features,
    boundCaps,
    zones: [],
    switches: [],
    slices: boundCaps,
  }
}

describe('the primary entity takes the device name', () => {
  it('a shutter announces its cover with a null name, Online keeps its label', () => {
    const plan = buildDerivedPlan(device(['cover'], ['cover-positionable']), NATIVE)
    const cover = plan.cmps['cover-cover']
    expect(cover?.name).toBeNull()
    expect(cover?.unique_id).toBe('5384_cover')
    const online = Object.values(plan.cmps).find((c) => c.name === 'Online')
    expect(online).toBeDefined()
  })

  it('two native platform components: neither is primary', () => {
    const plan = buildDerivedPlan(device(['cover', 'lock-control']), NATIVE)
    const natives = Object.values(plan.cmps).filter(
      (c) => c.platform === 'cover' || c.platform === 'lock',
    )
    expect(natives).toHaveLength(2)
    for (const c of natives) expect(typeof c.name).toBe('string')
  })

  it('a device with no native platform has no null name', () => {
    const plan = buildDerivedPlan(device(['cover']), { platforms: LEGACY_SUPPORT })
    for (const c of Object.values(plan.cmps)) expect(c.name).not.toBeNull()
  })
})
