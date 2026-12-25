import { describe, expect, it, vi } from 'vitest'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import { buildPersonalDeviceRemovalHook } from '../removal-hook.js'
import { WalkieSessions } from '../walkie/walkie-sessions.js'

const quiet = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

const noPairings = { cancelForPhone: () => 0 }
const noWalkie = { revoke: () => 0, forget: () => undefined }
const noStays = { removeDevice: async () => 0 }
const noPush = { revokeForRemoval: async () => 0 }

const REMOVED = { deviceId: 31, deletedAt: 1, providerAddonId: 'provider-personal-devices' }

function handle(deviceId: number): PersonalDeviceHandle {
  return {
    deviceId,
    snapshot: vi.fn(),
    refreshInfo: vi.fn(),
    rebind: vi.fn(),
    pairWith: vi.fn(),
    repointPairedWith: vi.fn(),
    dropFormerOwnerPosition: vi.fn(async () => false),
    applyReport: vi.fn(),
  }
}

describe('personal device removal hook', () => {
  it('drops the live handle of a removed device, and is idempotent', async () => {
    personalDeviceRegistry.addDevice(handle(31))
    const hook = buildPersonalDeviceRemovalHook(quiet, noPush, noPairings, noWalkie, noStays)
    const first = await hook.onDeviceRemoved(REMOVED)
    expect(first.counts['live-handles']).toBe(1)
    expect(personalDeviceRegistry.device(31)).toBeNull()
    const again = await hook.onDeviceRemoved(REMOVED)
    expect(again.counts['live-handles']).toBe(0)
  })

  it('a removed phone takes its unredeemed watch grants with it, and a watch removal revokes its credential', async () => {
    const cancelled: number[] = []
    const revoked: number[] = []
    const hook = buildPersonalDeviceRemovalHook(
      quiet,
      { revokeForRemoval: async (id) => (revoked.push(id), 0) },
      { cancelForPhone: (id) => (cancelled.push(id), 2) },
      noWalkie,
      noStays,
    )
    const out = await hook.onDeviceRemoved(REMOVED)
    expect(cancelled).toEqual([31])
    expect(revoked).toEqual([31])
    expect(out.counts['watch-pairings']).toBe(2)
  })

  it('deletes the saved stays of a removed device, after its credential', async () => {
    const order: string[] = []
    const hook = buildPersonalDeviceRemovalHook(
      quiet,
      { revokeForRemoval: async () => (order.push('push'), 0) },
      noPairings,
      noWalkie,
      { removeDevice: async (id) => (order.push(`stays:${id}`), 3) },
    )
    const out = await hook.onDeviceRemoved(REMOVED)
    expect(order).toEqual(['push', 'stays:31'])
    expect(out.counts['saved-stays']).toBe(3)
  })

  it('deletes the saved stays also when the revoke fails, and still throws to be retried', async () => {
    const removed: number[] = []
    const hook = buildPersonalDeviceRemovalHook(
      quiet,
      {
        revokeForRemoval: async () => {
          throw new Error('relay down')
        },
      },
      noPairings,
      noWalkie,
      { removeDevice: async (id) => (removed.push(id), 1) },
    )
    await expect(hook.onDeviceRemoved(REMOVED)).rejects.toThrow('relay down')
    expect(removed).toEqual([31])
  })

  it('has no data to list for the cleanup', async () => {
    expect(
      await buildPersonalDeviceRemovalHook(
        quiet,
        noPush,
        noPairings,
        noWalkie,
        noStays,
      ).listDeviceData(),
    ).toEqual([])
  })

  it('ends the walkie sessions of a removed device `revoked` BEFORE its credential is revoked, and forgets its dnd', async () => {
    const order: string[] = []
    const sessions = new WalkieSessions({ now: () => 1, newId: () => 's1', logger: quiet })
    sessions.open({
      sender: { deviceId: 31, name: 'Phone' },
      target: { kind: 'device', deviceId: 9 },
      receivers: [9],
    })
    const forgotten: number[] = []
    const hook = buildPersonalDeviceRemovalHook(
      quiet,
      {
        revokeForRemoval: async () => (order.push(`push:${sessions.endReason('s1')}`), 0),
      },
      noPairings,
      { revoke: (id) => sessions.revoke(id), forget: (id) => void forgotten.push(id) },
      noStays,
    )
    const out = await hook.onDeviceRemoved(REMOVED)
    expect(order).toEqual(['push:revoked'])
    expect(out.counts['walkie-sessions']).toBe(1)
    expect(forgotten).toEqual([31])
  })
})
