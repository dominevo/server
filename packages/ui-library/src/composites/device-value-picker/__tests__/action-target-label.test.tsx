// @vitest-environment jsdom
/**
 * How an action target is named: "all lights in Casa › Piano terra" for an
 * area domain target; a legacy room target keeps its old wording; an area
 * list that has not answered shows "…" and never claims the area is unknown
 * (D315).
 */
import { type ActionTarget, type Area, DeviceType } from '@dominevo/types'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const areasRead = vi.fn<() => { data: readonly Area[] | undefined }>()

vi.mock('../../../generated/system-hooks', () => ({
  useDeviceManagerListAreas: () => areasRead(),
}))
vi.mock('../../device-name/device-fleet', () => ({ useDeviceNameIndex: () => null }))
vi.mock('../../device-name/use-device-label', () => ({ useDeviceLabelsByIds: () => [] }))

const { areaPathLabel, useActionTargetLabel } = await import('../action-target-label')

const AREAS: readonly Area[] = [
  { id: 'casa', name: 'Casa', parentId: null },
  { id: 'terra', name: 'Piano terra', parentId: 'casa' },
  { id: 'cucina', name: 'Cucina', parentId: 'terra' },
]

function label(target: ActionTarget): string {
  return renderHook(() => useActionTargetLabel(target)).result.current
}

beforeEach(() => {
  areasRead.mockReset()
  areasRead.mockReturnValue({ data: AREAS })
})

describe('areaPathLabel', () => {
  it('joins the chain root-first', () => {
    expect(areaPathLabel(AREAS, 'cucina')).toBe('Casa › Piano terra › Cucina')
  })

  it('is null for an id the list does not hold', () => {
    expect(areaPathLabel(AREAS, 'ghost')).toBeNull()
  })
})

describe('useActionTargetLabel — domain targets', () => {
  it('names an area target "all X in <area path>"', () => {
    const text = label({ kind: 'domain', deviceType: DeviceType.Light, areaId: 'terra' })
    expect(text).toMatch(/^all .+ in Casa › Piano terra$/)
  })

  it('shows an ellipsis while the area list is unanswered, never the id', () => {
    areasRead.mockReturnValue({ data: undefined })
    const text = label({ kind: 'domain', deviceType: DeviceType.Light, areaId: 'terra' })
    expect(text).toMatch(/ in …$/)
    expect(text).not.toContain('terra')
  })

  it('names the id when the list answered without it', () => {
    const text = label({ kind: 'domain', areaId: 'ghost' })
    expect(text).toBe('all devices in ghost')
  })

  it('keeps the legacy room wording for a roomId target', () => {
    const text = label({ kind: 'domain', deviceType: DeviceType.Light, roomId: 'Sala' })
    expect(text).toMatch(/^all .+ in Sala$/)
  })
})
