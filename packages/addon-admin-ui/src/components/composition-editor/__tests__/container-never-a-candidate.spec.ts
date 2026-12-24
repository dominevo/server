/**
 * A container is never offered as a pick, even though the hub reports
 * `hasFunctionCap: true` for it: every device carries status, probe and ops
 * capabilities (planning#1526, D356). Its children are offered.
 */
import { DeviceType } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { CandidateDevice } from '../../device/customize/assignments/assignment-candidates'
import { capLinkCandidates } from '../../device/customize/table/use-cap-link-row'
import { deviceCandidates } from '../command-sources'

function device(id: number, type: string, parentDeviceId: number | null): CandidateDevice {
  return {
    id,
    name: `device ${id}`,
    addonId: 'provider-test',
    stableId: `s${id}`,
    type,
    location: null,
    isCamera: false,
    integration: null,
    parentDeviceId,
    hasFunctionCap: true,
    probed: true,
  }
}

const fleet = [device(1, DeviceType.Container, null), device(2, DeviceType.Switch, 1)]

describe('a container with status and probe capabilities', () => {
  it('is not a source candidate; its child is', () => {
    expect(deviceCandidates(fleet).map((c) => c.deviceId)).toEqual([2])
  })

  it('is not a capability-link candidate, even when the index lists the cap for it', () => {
    const capIndex = new Map([
      [1, ['switch']],
      [2, ['switch']],
    ])
    expect(capLinkCandidates(fleet, capIndex, 'switch', 99).map((c) => c.deviceId)).toEqual([2])
  })
})
