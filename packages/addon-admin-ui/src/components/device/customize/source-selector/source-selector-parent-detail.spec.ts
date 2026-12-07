import { describe, expect, it } from 'vitest'
import type { DeviceNameFields } from '@dominevo/ui-library'
import type { SourceCandidateDevice } from './source-selector-model'
import { sourceRowLabel } from './source-selector-parent-detail'

function candidate(
  id: number,
  overrides: Partial<SourceCandidateDevice> = {},
): SourceCandidateDevice {
  return {
    id,
    name: `Device ${id}`,
    type: 'sensor',
    location: 'Room',
    parentDeviceId: null,
    addonId: 'provider-homeassistant',
    stableId: `dev-${id}`,
    caps: ['motion'],
    ...overrides,
  }
}

function named(
  id: number,
  name: string,
  type: string,
  parentDeviceId: number | null,
  role?: string,
): DeviceNameFields {
  return {
    id,
    name,
    type,
    stableId: `dev-${id}`,
    parentDeviceId,
    ...(role !== undefined ? { role } : {}),
  }
}

describe('sourceRowLabel', () => {
  it('names the only motion child as its container', () => {
    const parent = named(399, 'Porch motion sensor', 'container', null)
    const motion = named(301, 'Motion', 'sensor', 399, 'motion-sensor')
    expect(sourceRowLabel(motion, [parent, motion])).toBe('Porch motion sensor')
    expect(sourceRowLabel(parent, [parent, motion])).toBe('Porch motion sensor')
  })
})
