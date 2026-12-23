import { DeviceType, readErrorI18n, type SavedDevice } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  findPendingGateway,
  gatewayRestoringError,
  mergeRestorePass,
} from '../ecowitt-restore-rows.js'

/**
 * The provider remembers the rows of every restore pass; a row held back for an unread config
 * arrives later as a pass of its own and must not erase the rows before it (planning#1508).
 */

const row = (id: number, stableId: string, config: Record<string, unknown> = {}): SavedDevice => ({
  id,
  stableId,
  type: DeviceType.Sensor,
  name: stableId,
  location: null,
  disabled: false,
  parentDeviceId: null,
  config,
})

describe('mergeRestorePass', () => {
  it('keeps the rows of an earlier pass when a later pass brings another row', () => {
    const boot = [row(1, 'a'), row(2, 'b')]
    const late = [row(3, 'c')]
    expect(mergeRestorePass(boot, late).map((r) => r.id)).toEqual([1, 2, 3])
  })

  it('replaces a row seen again by its newer copy, once', () => {
    const boot = [row(1, 'a', { v: 1 }), row(2, 'b')]
    const late = [row(2, 'b', { v: 2 })]
    const merged = mergeRestorePass(boot, late)
    expect(merged.map((r) => r.id)).toEqual([1, 2])
    expect(merged.find((r) => r.id === 2)?.config).toEqual({ v: 2 })
  })
})

describe('findPendingGateway', () => {
  it('names the Gateway row that is held back, so adopt does not create a second one', () => {
    const held = [row(7, 'ecowitt:192-0-2-7:gateway')]
    expect(findPendingGateway('ecowitt:192-0-2-7:gateway', held)).toEqual({
      id: 7,
      stableId: 'ecowitt:192-0-2-7:gateway',
    })
  })

  it('is null when no held-back row carries the stable id', () => {
    expect(findPendingGateway('ecowitt:192-0-2-7:gateway', [row(8, 'other')])).toBeNull()
    expect(findPendingGateway('ecowitt:192-0-2-7:gateway', [])).toBeNull()
  })
})

describe('gatewayRestoringError', () => {
  it('is a typed refusal, and once the row has ended the lookup finds nothing to refuse', () => {
    expect(readErrorI18n(gatewayRestoringError())?.code).toBe('ecowitt.gateway-restoring')
    const held = [row(7, 'ecowitt:192-0-2-7:gateway')]
    expect(findPendingGateway('ecowitt:192-0-2-7:gateway', held)).not.toBeNull()
    expect(findPendingGateway('ecowitt:192-0-2-7:gateway', [])).toBeNull()
  })
})
