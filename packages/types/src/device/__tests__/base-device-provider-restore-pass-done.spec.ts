import { describe, it, expect } from 'vitest'
import { BaseDeviceProvider } from '../base-device-provider.js'
import type { CreateDeviceSpec, SavedDevice } from '../device-management.js'
import type { ConfigUISchema } from '../../interfaces/config-ui.js'
import type { IDevice } from '../device.js'
import type { DeviceConstructor } from '../device-context.js'
import { DeviceType } from '../device-type.js'
import { DeviceStateUnreadError } from '../restore-retryable-error.js'

/**
 * `onRestorePassDone` runs after EVERY restore pass that may have built a
 * device: the boot pass, a held-back row restored late, a bounded or slow
 * retry that finally built one (planning#1508). A provider that wires its
 * devices there never misses one that came late. And a child whose parent
 * failed for good is final too — one ERROR, no ten-minute retry forever.
 */

class FakeDevice {
  constructor(readonly stableId: string) {}
}

class TestProvider extends BaseDeviceProvider {
  protected override readonly restoreRetryDelaysMs: readonly number[] = [1, 1]
  protected override readonly restoreSlowRetryIntervalMs: number = 15
  protected readonly addonId = 'provider-test'
  protected readonly providerName = 'test'
  /** How many devices were live each time the hook ran. */
  readonly hookSaw: number[] = []
  hookThrows = false
  liveCount: () => number = () => 0
  protected readonly deviceClasses = {
    [DeviceType.Camera]: FakeDevice as unknown as DeviceConstructor<IDevice>,
  }
  protected override async onRestorePassDone(): Promise<void> {
    this.hookSaw.push(this.liveCount())
    if (this.hookThrows) throw new Error('wiring blew up')
  }
  protected async onGetCreationSchema(): Promise<ConfigUISchema | null> {
    return null
  }
  protected async onCreateDevice(): Promise<CreateDeviceSpec> {
    throw new Error('not used')
  }
  held(): readonly SavedDevice[] {
    return this.heldBackRows()
  }
  settled(): Promise<void> {
    return this.restoreRetryCompletion ?? Promise.resolve()
  }
  shutdown(): Promise<void> {
    return this.onShutdown()
  }
}

interface Plan {
  /** stableId → 'unread' (retryable) | 'refused' (cannot change) while set. */
  readonly failing: Record<string, 'unread' | 'refused'>
  /** deviceId → config reads that fail before one answers. */
  readonly configFailures?: Record<number, number>
}

function harness(plan: Plan) {
  const failing = { ...plan.failing }
  const created: string[] = []
  const errors: string[] = []
  let getAllCalls = 0
  const reads = new Map<number, number>()
  const provider = new TestProvider({})
  provider.liveCount = () => created.length
  Reflect.set(provider, '_ctx', {
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (m: string) => errors.push(m),
    },
    kernel: {
      devices: {
        create: async (stableId: string): Promise<IDevice> => {
          const mode = failing[stableId]
          if (mode === 'unread') throw new DeviceStateUnreadError(1, 'timed out')
          if (mode === 'refused') throw new Error('config schema refused')
          created.push(stableId)
          return new FakeDevice(stableId) as unknown as IDevice
        },
        decommission: async (): Promise<void> => {},
        getAll: async (): Promise<IDevice[]> => {
          getAllCalls += 1
          return created.map(
            (stableId) => ({ id: Number(stableId.slice(4)), stableId }) as unknown as IDevice,
          )
        },
      },
    },
    api: {
      deviceManager: {
        loadMeta: { query: async (): Promise<object | null> => ({}) },
        loadConfig: {
          query: async (input: { deviceId: number }): Promise<Record<string, unknown>> => {
            const n = (reads.get(input.deviceId) ?? 0) + 1
            reads.set(input.deviceId, n)
            if (n <= (plan.configFailures?.[input.deviceId] ?? 0)) throw new Error('timed out')
            return { host: '192.0.2.10' }
          },
        },
      },
    },
  })
  return {
    provider,
    created,
    errors,
    getAllCalls: () => getAllCalls,
    heal: (stableId: string) => {
      delete failing[stableId]
    },
  }
}

const row = (id: number, parentDeviceId: number | null = null, unread = false): SavedDevice => ({
  id,
  stableId: `cam-${id}`,
  type: DeviceType.Camera,
  name: `cam ${id}`,
  location: null,
  disabled: false,
  parentDeviceId,
  config: unread ? {} : { host: '192.0.2.10' },
  ...(unread ? { configUnread: true as const } : {}),
})

const tick = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('BaseDeviceProvider.onRestorePassDone', () => {
  it('runs after the boot pass, with the devices already built', async () => {
    const h = harness({ failing: {} })
    await h.provider.restoreDevices([row(1), row(2)])
    expect(h.provider.hookSaw).toEqual([2])
  })

  it('runs again when a held-back row is restored late, and sees it', async () => {
    const h = harness({ failing: {}, configFailures: { 2: 2 } })
    await h.provider.restoreDevices([row(1), row(2, null, true)])
    expect(h.provider.hookSaw).toEqual([1])
    await h.provider.settled()
    expect(h.created).toEqual(['cam-1', 'cam-2'])
    expect(h.provider.hookSaw.at(-1)).toBe(2)
  })

  it('names a held-back row while it waits, and forgets it once built', async () => {
    const h = harness({ failing: {}, configFailures: { 2: 2 } })
    await h.provider.restoreDevices([row(1), row(2, null, true)])
    expect(h.provider.held().map((r) => r.id)).toEqual([2])
    await h.provider.settled()
    expect(h.provider.held()).toEqual([])
  })

  it('runs again when the slow retry finally builds a device', async () => {
    const h = harness({ failing: { 'cam-1': 'unread' } })
    await h.provider.restoreDevices([row(1)])
    await h.provider.settled()
    const before = h.provider.hookSaw.length
    h.heal('cam-1')
    await tick(80)
    expect(h.created).toEqual(['cam-1'])
    expect(h.provider.hookSaw.length).toBeGreaterThan(before)
    expect(h.provider.hookSaw.at(-1)).toBe(1)
    await h.provider.shutdown()
  })

  it('a hook that throws is logged and never fails the restore', async () => {
    const h = harness({ failing: {} })
    h.provider.hookThrows = true
    await expect(h.provider.restoreDevices([row(1)])).resolves.toBeUndefined()
    expect(h.created).toEqual(['cam-1'])
    expect(h.errors.some((m) => m.includes('Post-restore step failed'))).toBe(true)
  })
})

describe('BaseDeviceProvider — a child of a parent that failed for good', () => {
  it('ends with one ERROR naming the parent and is not retried again', async () => {
    const h = harness({ failing: { 'cam-1': 'refused' } })
    await h.provider.restoreDevices([row(1), row(2, 1)])
    await h.provider.settled()
    await tick(60)
    const ended = h.errors.filter((m) => m.includes('parent device failed for good'))
    expect(ended).toHaveLength(1)
    const calls = h.getAllCalls()
    await tick(80)
    expect(h.getAllCalls()).toBe(calls)
    expect(h.created).toEqual([])
    await h.provider.shutdown()
  })

  it('keeps waiting while the parent itself can still come back', async () => {
    const h = harness({ failing: { 'cam-1': 'unread' } })
    await h.provider.restoreDevices([row(1), row(2, 1)])
    await h.provider.settled()
    h.heal('cam-1')
    await tick(120)
    expect(h.created).toEqual(['cam-1', 'cam-2'])
    expect(h.errors.filter((m) => m.includes('parent device failed for good'))).toHaveLength(0)
    await h.provider.shutdown()
  })
})
