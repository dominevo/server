import type { IDominevoAddon, LogExtras } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runWorkerDeviceRestoreWithRetry } from '../../moleculer/worker-device-restore.js'

/**
 * The forked runner's boot restore (planning#1508): one config read that never
 * answers must not drop the whole provider's restore.
 */

interface Received {
  readonly id: number
  readonly config: Record<string, unknown>
  readonly configUnread?: true
}

function harness(acceptsUnread: boolean) {
  const received: Received[][] = []
  const addon: IDominevoAddon & { restoreDevices(saved: readonly Received[]): Promise<void> } =
    Object.assign(Object.create(null), {
      ...(acceptsUnread ? { acceptsUnreadConfigRows: true as const } : {}),
      restoreDevices: async (saved: readonly Received[]): Promise<void> => {
        received.push([...saved])
      },
    })
  const api = {
    deviceManager: {
      listPersistedByAddon: {
        query: async (): Promise<unknown> => [
          { id: 1, stableId: 'a', type: 'camera', name: 'a', parentDeviceId: null },
          { id: 2, stableId: 'b', type: 'camera', name: 'b', parentDeviceId: null },
        ],
      },
      loadConfig: {
        query: async (input: { deviceId: number }): Promise<unknown> => {
          if (input.deviceId === 2) throw new Error('UDS request timed out')
          return { host: 'h' }
        },
      },
    },
  }
  const context = {
    api,
    eventBus: Object.create(null),
    kernel: { readinessRegistry: { awaitReady: async (): Promise<void> => {} } },
  }
  return { addon, received, context }
}

describe('runWorkerDeviceRestoreWithRetry — the log line of a dropped row', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reaches even a loose runner logger with the deviceId tag', async () => {
    const { addon, context } = harness(false)
    const lines: Array<{ message: string; extras: LogExtras | undefined }> = []
    const logger = {
      info: (): void => {},
      warn: (message: string, extras?: LogExtras): void => {
        lines.push({ message, extras })
      },
    }
    vi.useFakeTimers()
    const done = runWorkerDeviceRestoreWithRetry(
      addon,
      { ...context, logger },
      'provider-old',
      'hub',
    )
    await vi.advanceTimersByTimeAsync(10_000)
    await done
    const dropped = lines.find((line) => line.message.includes('predates the unread marker'))
    expect(dropped?.extras?.tags?.['deviceId']).toBe(2)
  })
})

describe('runWorkerDeviceRestoreWithRetry — a config read that never answers', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('still restores the other rows, and hands the unread one marked, with {}', async () => {
    const { addon, received, context } = harness(true)
    vi.useFakeTimers()
    const done = runWorkerDeviceRestoreWithRetry(addon, context, 'provider-x', 'hub')
    await vi.advanceTimersByTimeAsync(10_000)
    await done
    expect(received).toEqual([
      [
        {
          id: 1,
          stableId: 'a',
          type: 'camera',
          name: 'a',
          parentDeviceId: null,
          config: { host: 'h' },
        },
        {
          id: 2,
          stableId: 'b',
          type: 'camera',
          name: 'b',
          parentDeviceId: null,
          config: {},
          configUnread: true,
        },
      ],
    ])
  })

  it('an addon built before the marker never receives the row it could take for an empty config', async () => {
    const { addon, received, context } = harness(false)
    vi.useFakeTimers()
    const done = runWorkerDeviceRestoreWithRetry(addon, context, 'provider-old', 'hub')
    await vi.advanceTimersByTimeAsync(10_000)
    await done
    expect(received.map((batch) => batch.map((row) => row.id))).toEqual([[1]])
  })
})
