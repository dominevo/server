/** Area selectors (planning#961): a grant on an area covers its descendants, resolved WHEN asked. */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device/device-type.js'
import type { Area } from '../../entities/entities.js'
import type { DeviceSelector, TokenScope, UserScope } from '../auth-records.js'
import { DeviceSelectorSchema } from '../auth-records.js'
import type { DeviceMetaLike } from '../device-selector.js'
import {
  deviceSelectorMatches,
  resolveViewableDeviceIds,
  summarizeEffectiveScope,
} from '../device-selector.js'

function area(id: string, parentId: string | null): Area {
  return { id, name: id, parentId }
}
const AREAS: readonly Area[] = [
  area('casa', null),
  area('piano-terra', 'casa'),
  area('cucina', 'piano-terra'),
  area('garage', null),
]
function device(id: number, areaId: string | null): DeviceMetaLike {
  return { id, type: DeviceType.Light, location: null, areaId, parentDeviceId: null }
}
const FLEET: readonly DeviceMetaLike[] = [
  device(1, 'cucina'),
  device(2, 'garage'),
  device(3, 'casa'),
  device(4, null),
]
const CASA: DeviceSelector = { kind: 'areas', areas: ['casa'] }

describe('the areas selector', () => {
  it('admits a device in a grandchild area, refuses a sibling root and an unassigned one', () => {
    expect(deviceSelectorMatches(CASA, device(1, 'cucina'), AREAS)).toBe(true)
    expect(deviceSelectorMatches(CASA, device(3, 'casa'), AREAS)).toBe(true)
    expect(deviceSelectorMatches(CASA, device(2, 'garage'), AREAS)).toBe(false)
    expect(deviceSelectorMatches(CASA, device(4, null), AREAS)).toBe(false)
  })

  it('an area id that resolves to no area selects nothing', () => {
    const gone: DeviceSelector = { kind: 'areas', areas: ['demolished'] }
    expect(deviceSelectorMatches(gone, device(1, 'cucina'), AREAS)).toBe(false)
  })

  it('a stored legacy `locations` selector still parses and selects nothing', () => {
    const legacy = DeviceSelectorSchema.parse({ kind: 'locations', locations: ['Garden'] })
    const garden: DeviceMetaLike = { ...device(1, 'cucina'), location: 'Garden' }
    expect(deviceSelectorMatches(legacy, garden, AREAS)).toBe(false)
  })

  it('a grant on a parent area covers a device put in a grandchild LATER, no re-save', () => {
    const scopes: TokenScope[] = [
      { type: 'device', selector: CASA, access: ['view'], includeLinked: false },
    ]
    const before = resolveViewableDeviceIds(scopes, [device(9, null)], 'view', AREAS)
    expect(before.has(9)).toBe(false)
    const after = resolveViewableDeviceIds(scopes, [device(9, 'cucina')], 'view', AREAS)
    expect(after.has(9)).toBe(true)
    const wholeFleet = resolveViewableDeviceIds(scopes, FLEET, 'view', AREAS)
    expect([...wholeFleet].sort()).toEqual([1, 3])
  })

  it('the effective-scope summary counts descendants', () => {
    const scopes: UserScope[] = [
      { type: 'device', selector: CASA, access: ['view'], includeLinked: false },
    ]
    const summary = summarizeEffectiveScope(scopes, FLEET, false, new Set(), AREAS)
    expect(summary.viewableDeviceCount).toBe(2)
  })
})
