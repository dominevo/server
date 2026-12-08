import { describe, expect, it, vi } from 'vitest'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import { buildPersonalDeviceRemovalHook } from '../removal-hook.js'

const quiet = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

const noPush = { revokeForRemoval: async () => 0 }

const REMOVED = { deviceId: 31, deletedAt: 1, providerAddonId: 'provider-personal-devices' }

function handle(deviceId: number): PersonalDeviceHandle {
  return {
    deviceId,
    snapshot: vi.fn(),
    refreshInfo: vi.fn(),
    rebind: vi.fn(),
    applyReport: vi.fn(),
  }
}

describe('personal device removal hook', () => {
  it('drops the live handle of a removed device, and is idempotent', async () => {
    personalDeviceRegistry.addDevice(handle(31))
    const hook = buildPersonalDeviceRemovalHook(quiet, noPush)
    const first = await hook.onDeviceRemoved(REMOVED)
    expect(first.counts['live-handles']).toBe(1)
    expect(personalDeviceRegistry.device(31)).toBeNull()
    const again = await hook.onDeviceRemoved(REMOVED)
    expect(again.counts['live-handles']).toBe(0)
  })

  it('has no data to list for the cleanup', async () => {
    expect(await buildPersonalDeviceRemovalHook(quiet, noPush).listDeviceData()).toEqual([])
  })
})
