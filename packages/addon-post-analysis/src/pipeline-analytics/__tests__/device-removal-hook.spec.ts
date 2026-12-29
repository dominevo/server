/**
 * pipeline-analytics removes a deleted device's data through the paths the
 * operator already has, audited as `orphaned-device` (D865), and lists what it
 * holds for the admin clean-up.
 */
import type { IScopedLogger, TrackCascadeCounts } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { createAnalyticsRemovalHook } from '../device-removal-hook.js'

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

const NO_TRACKS: TrackCascadeCounts = {
  tracks: 0,
  events: 0,
  media: 0,
  faces: 0,
  plates: 0,
  embeddings: 0,
}

function hook(overrides: Partial<Parameters<typeof createAnalyticsRemovalHook>[0]> = {}) {
  const deleteDeviceEvents = vi.fn(async () => ({ motion: 2, object: 5, audio: 1 }))
  const wipeAllAnalytics = vi.fn(async () => ({ ...NO_TRACKS, tracks: 4, media: 9 }))
  const evictSensorEvents = vi.fn(async () => 3)
  const log = logger()
  const provider = createAnalyticsRemovalHook({
    logger: log,
    deleteDeviceEvents,
    wipeAllAnalytics,
    evictSensorEvents,
    eventCountsByDevice: async () => new Map([[4483, 8]]),
    trackDeviceIds: async () => [4483, 12],
    removeNotificationRows: async () => ({ 'nc-liveness': 1, 'nc-device-alerts': 2 }),
    removeDiscardedTracks: async () => 0,
    discardedTrackCounts: async () => new Map(),
    removeParkedRegistryEvents: async () => 0,
    parkedRegistryEventCounts: async () => new Map(),
    listNotificationData: async () => [{ store: 'occupancy', deviceId: 4483, count: 3 }],
    describeNotificationUse: async () => [],
    repointNotificationUse: async () => [],
    ...overrides,
  })
  return { provider, deleteDeviceEvents, wipeAllAnalytics, evictSensorEvents, log }
}

describe('pipeline-analytics device-removal-hook', () => {
  it('deletes events (reason orphaned-device), the track cascade and sensor events, with counts', async () => {
    const h = hook()

    const out = await h.provider.onDeviceRemoved({
      deviceId: 4483,
      deletedAt: 1,
      providerAddonId: 'provider-dreame',
    })

    expect(h.deleteDeviceEvents).toHaveBeenCalledWith({
      deviceId: 4483,
      reason: 'orphaned-device',
    })
    expect(h.wipeAllAnalytics).toHaveBeenCalledWith({ deviceId: 4483 })
    expect(h.evictSensorEvents).toHaveBeenCalledWith(4483, Number.MAX_SAFE_INTEGER)
    expect(out.counts).toMatchObject({
      events: 8,
      tracks: 4,
      media: 9,
      'sensor-events': 3,
      'nc-liveness': 1,
    })
    expect(h.log.info).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 4483 } }),
    )
  })

  it('is idempotent and quiet when there is nothing left', async () => {
    const h = hook({
      deleteDeviceEvents: async () => ({ motion: 0, object: 0, audio: 0 }),
      wipeAllAnalytics: async () => NO_TRACKS,
      evictSensorEvents: async () => 0,
      removeNotificationRows: async () => ({ 'nc-liveness': 0 }),
    })

    const out = await h.provider.onDeviceRemoved({
      deviceId: 4483,
      deletedAt: 1,
      providerAddonId: 'x',
    })

    expect(Object.values(out.counts).every((n) => n === 0)).toBe(true)
    expect(h.log.info).not.toHaveBeenCalled()
  })

  it('a failing store propagates, so the caller retries instead of believing it is clean', async () => {
    const h = hook({
      wipeAllAnalytics: async () => {
        throw new Error('sqlite busy')
      },
    })

    await expect(
      h.provider.onDeviceRemoved({ deviceId: 4483, deletedAt: 1, providerAddonId: 'x' }),
    ).rejects.toThrow('sqlite busy')
  })

  it('lists the devices it holds data for, per store', async () => {
    const h = hook()

    expect(await h.provider.listDeviceData()).toEqual([
      { store: 'events', deviceId: 4483, count: 8 },
      { store: 'tracks', deviceId: 4483, count: 1 },
      { store: 'tracks', deviceId: 12, count: 1 },
      { store: 'notification-occupancy', deviceId: 4483, count: 3 },
    ])
  })

  describe('describeDeviceUse', () => {
    const REFERENCE = {
      kind: 'notification-rule',
      owner: 'pipeline-analytics',
      refId: 'rule-1',
      label: 'Front door',
      effect: 'rewritten',
    } as const

    it('reports the notification centre references of the device', async () => {
      const h = hook({ describeNotificationUse: async () => [REFERENCE] })
      expect(await h.provider.describeDeviceUse?.({ deviceId: 4483 })).toEqual({
        read: 'ok',
        error: null,
        references: [REFERENCE],
      })
    })

    it('a centre that cannot answer is failed with its error, never an empty ok', async () => {
      const h = hook({
        describeNotificationUse: async () => {
          throw new Error('notification rules are not loaded on this node')
        },
      })
      expect(await h.provider.describeDeviceUse?.({ deviceId: 4483 })).toEqual({
        read: 'failed',
        error: 'notification rules are not loaded on this node',
        references: [],
      })
    })
  })

  describe('repointDeviceReferences', () => {
    const MOVED = {
      kind: 'notification-rule',
      owner: 'notification-center',
      refId: 'r1',
      label: 'rule r1',
      outcome: 'repointed',
      detail: 'moved onto the target',
    } as const

    it('reports what the centre re-pointed', async () => {
      const calls: unknown[][] = []
      const h = hook({
        repointNotificationUse: async (...args) => {
          calls.push(args)
          return [MOVED]
        },
      })
      expect(
        await h.provider.repointDeviceReferences?.({
          fromDeviceId: 4483,
          toDeviceId: 12,
          dryRun: true,
        }),
      ).toEqual({ read: 'ok', error: null, references: [MOVED] })
      expect(calls.map((args) => args.slice(0, 3))).toEqual([[4483, 12, true]])
    })

    it('hands the centre the selection and says it honoured it', async () => {
      const accepted: boolean[] = []
      const h = hook({
        repointNotificationUse: async (_from, _to, _dryRun, selects) => {
          for (const refId of ['r1', 'r2']) {
            accepted.push(selects({ owner: MOVED.owner, kind: MOVED.kind, refId }))
          }
          return [MOVED]
        },
      })
      const out = await h.provider.repointDeviceReferences?.({
        fromDeviceId: 4483,
        toDeviceId: 12,
        dryRun: true,
        only: { refs: [{ owner: MOVED.owner, kind: MOVED.kind, refId: 'r1' }], recordedFor: 3 },
      })
      expect(accepted).toEqual([true, false])
      expect(out?.selected).toBe(true)
    })

    it('a centre that cannot answer is failed, never an empty ok', async () => {
      const h = hook({
        repointNotificationUse: async () => {
          throw new Error('notification rules not loaded on this node')
        },
      })
      const out = await h.provider.repointDeviceReferences?.({
        fromDeviceId: 4483,
        toDeviceId: 12,
        dryRun: false,
      })
      expect(out?.read).toBe('failed')
      expect(out?.references).toEqual([])
    })
  })

  it('removes the parked-registry events of the device and lists them as device data (D1210)', async () => {
    const removeParkedRegistryEvents = vi.fn(async () => 6)
    const h = hook({
      removeParkedRegistryEvents,
      parkedRegistryEventCounts: async () =>
        new Map([
          [4483, 6],
          [12, 0],
        ]),
    })

    const out = await h.provider.onDeviceRemoved({
      deviceId: 4483,
      deletedAt: 1,
      providerAddonId: 'provider-dreame',
    })
    const listed = await h.provider.listDeviceData()

    expect(removeParkedRegistryEvents).toHaveBeenCalledWith(4483)
    expect(out.counts['parked-registry-events']).toBe(6)
    expect(listed).toContainEqual({ store: 'parked-registry-events', deviceId: 4483, count: 6 })
    expect(listed.some((e) => e.store === 'parked-registry-events' && e.deviceId === 12)).toBe(
      false,
    )
  })
})
