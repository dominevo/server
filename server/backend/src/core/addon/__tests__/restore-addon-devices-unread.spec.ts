import type { IDominevoAddon, SavedDevice } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { AddonRegistryService } from '../addon-registry.service.js'

/**
 * The in-process boot restore (planning#1508) shares the runner's reader: one config read that
 * never answers hands the addon that row marked and empty, a row of a type this build does not
 * know is left out with a line naming it, and an addon older than the marker never gets a marked row.
 */

const restore = Reflect.get(AddonRegistryService.prototype, 'restoreAddonDevices')

interface Rig {
  readonly delivered: SavedDevice[][]
  readonly warns: Array<{ message: string; deviceId: unknown }>
  run(acceptsUnread: boolean): Promise<void>
}

function rig(): Rig {
  const delivered: SavedDevice[][] = []
  const warns: Array<{ message: string; deviceId: unknown }> = []
  const rows = [
    { id: 1, stableId: 'a', type: 'camera', name: 'a', parentDeviceId: null },
    { id: 2, stableId: 'b', type: 'camera', name: 'b', parentDeviceId: null },
    { id: 3, stableId: 'c', type: 'not-a-device-type', name: 'c', parentDeviceId: null },
  ]
  const api = {
    deviceManager: {
      listPersistedByAddon: { query: async (): Promise<unknown> => rows },
      loadConfig: {
        query: async (input: { deviceId: number }): Promise<unknown> => {
          if (input.deviceId === 2) throw new Error('UDS request timed out')
          return { host: 'h' }
        },
      },
    },
  }
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: (message: string, extras?: { tags?: Record<string, unknown> }): void => {
      warns.push({ message, deviceId: extras?.tags?.['deviceId'] })
    },
    error: vi.fn(),
  }
  const self = { getBrokerApi: () => api, logger }
  return {
    delivered,
    warns,
    run: async (acceptsUnread) => {
      const addon: IDominevoAddon = Object.assign(Object.create(null), {
        ...(acceptsUnread ? { acceptsUnreadConfigRows: true as const } : {}),
        restoreDevices: async (saved: readonly SavedDevice[]): Promise<void> => {
          delivered.push([...saved])
        },
      })
      vi.useFakeTimers()
      const done: unknown = Reflect.apply(restore, self, ['provider-x', addon])
      await vi.advanceTimersByTimeAsync(10_000)
      await done
      vi.useRealTimers()
    },
  }
}

describe('AddonRegistryService.restoreAddonDevices — the in-process restore', () => {
  it('hands the unread row marked with {}, and leaves an unknown type out with a named line', async () => {
    const r = rig()
    await r.run(true)
    expect(r.delivered).toHaveLength(1)
    expect(r.delivered[0]?.map((row) => [row.id, row.configUnread === true, row.config])).toEqual([
      [1, false, { host: 'h' }],
      [2, true, {}],
    ])
    expect(r.warns.some((w) => w.deviceId === 3)).toBe(true)
  })

  it('an addon older than the marker never gets the unread row', async () => {
    const r = rig()
    await r.run(false)
    expect(r.delivered[0]?.map((row) => row.id)).toEqual([1])
  })
})
