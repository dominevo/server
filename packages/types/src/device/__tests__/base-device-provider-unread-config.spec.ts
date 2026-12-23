import { describe, it, expect } from 'vitest'
import { BaseDeviceProvider } from '../base-device-provider.js'
import type { DeviceClassRow } from '../base-device-provider.js'
import type { CreateDeviceSpec, SavedDevice } from '../device-management.js'
import type { PermanentRestoreFailure } from '../device-restore-retry.js'
import type { ConfigUISchema } from '../../interfaces/config-ui.js'
import type { IDevice } from '../device.js'
import type { DeviceConstructor } from '../device-context.js'
import { DeviceType } from '../device-type.js'

/**
 * A persisted row whose config read FAILED reaches the provider marked
 * `configUnread` with `config: {}` (planning#1508). The provider re-reads it
 * before anything looks at `config`: a still-unread row is retried under the
 * bounded restore retry — never quarantined as "no configuration", never
 * healed, never classified from `{}`.
 */

class FakeDevice {
  constructor(readonly stableId: string) {}
}

interface Seen {
  readonly classRows: Array<{ id: string; config: Record<string, unknown> | undefined }>
  readonly healed: Array<{ id: number; config: Record<string, unknown> }>
}

class TestProvider extends BaseDeviceProvider {
  protected override readonly restoreRetryDelaysMs: readonly number[] = [1, 1, 1]
  protected readonly addonId = 'provider-test'
  protected readonly providerName = 'test'
  readonly seen: Seen = { classRows: [], healed: [] }
  protected readonly deviceClasses = {
    [DeviceType.Camera]: FakeDevice as unknown as DeviceConstructor<IDevice>,
  }
  protected override deviceClassForRow(
    row: DeviceClassRow,
  ): DeviceConstructor<IDevice> | undefined {
    this.seen.classRows.push({ id: row.stableId, config: row.config })
    return super.deviceClassForRow(row)
  }
  protected override async healSavedConfig(saved: SavedDevice): Promise<void> {
    this.seen.healed.push({ id: saved.id, config: saved.config })
  }
  protected async onGetCreationSchema(): Promise<ConfigUISchema | null> {
    return null
  }
  protected async onCreateDevice(): Promise<CreateDeviceSpec> {
    throw new Error('not used')
  }
  settled(): Promise<void> {
    return this.restoreRetryCompletion ?? Promise.resolve()
  }
  failures(): readonly PermanentRestoreFailure[] {
    return this.permanentRestoreFailures
  }
}

/** deviceId → how many reads fail before the config answers ('always' = never). */
type ReadPlan = Readonly<Record<number, number | 'always'>>

function harness(plan: ReadPlan) {
  const created: string[] = []
  const reads = new Map<number, number>()
  const quarantineErrors: string[] = []
  const provider = new TestProvider({})
  Reflect.set(provider, '_ctx', {
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (message: string) => quarantineErrors.push(message),
    },
    kernel: {
      devices: {
        create: async (stableId: string): Promise<IDevice> => {
          created.push(stableId)
          return new FakeDevice(stableId) as unknown as IDevice
        },
        getAll: async (): Promise<IDevice[]> =>
          created.map((stableId, i) => ({ id: i + 1, stableId }) as unknown as IDevice),
      },
    },
    api: {
      deviceManager: {
        loadMeta: { query: async (): Promise<object | null> => ({}) },
        loadConfig: {
          query: async (input: { deviceId: number }): Promise<Record<string, unknown> | null> => {
            const n = (reads.get(input.deviceId) ?? 0) + 1
            reads.set(input.deviceId, n)
            const left = plan[input.deviceId]
            if (left === 'always' || (typeof left === 'number' && n <= left)) {
              throw new Error('UDS request timed out after 60000ms')
            }
            return { host: '192.0.2.10', marker: `cfg-${input.deviceId}` }
          },
        },
      },
    },
  })
  return { provider, created, reads, quarantineErrors }
}

function unreadRow(id: number, parentDeviceId: number | null = null): SavedDevice {
  return {
    id,
    stableId: `cam-${id}`,
    type: DeviceType.Camera,
    name: `cam ${id}`,
    location: null,
    disabled: false,
    parentDeviceId,
    config: {},
    configUnread: true,
  }
}

function readRow(id: number, parentDeviceId: number | null = null): SavedDevice {
  return {
    id,
    stableId: `cam-${id}`,
    type: DeviceType.Camera,
    name: `cam ${id}`,
    location: null,
    disabled: false,
    parentDeviceId,
    config: { host: '192.0.2.99' },
  }
}

describe('BaseDeviceProvider — a row whose config read failed', () => {
  it('is re-read, and the provider sees the real config, never the empty placeholder', async () => {
    const h = harness({})
    await h.provider.restoreDevices([unreadRow(1)])
    await h.provider.settled()

    expect(h.created).toEqual(['cam-1'])
    expect(h.provider.seen.healed).toEqual([
      { id: 1, config: { host: '192.0.2.10', marker: 'cfg-1' } },
    ])
    expect(h.provider.seen.classRows.every((r) => r.config?.['marker'] === 'cfg-1')).toBe(true)
    expect(h.quarantineErrors).toEqual([])
  })

  it('still unread: is retried, not quarantined as config-less, and builds once the read answers', async () => {
    const h = harness({ 1: 3 })
    await h.provider.restoreDevices([unreadRow(1)])
    await h.provider.settled()

    expect(h.quarantineErrors).toEqual([])
    expect(h.created).toEqual(['cam-1'])
    expect(h.provider.failures()).toEqual([])
    expect(h.provider.seen.healed.every((r) => r.config['marker'] === 'cfg-1')).toBe(true)
  })

  it('never answering: ends as a permanent failure naming the device, with nothing built or healed', async () => {
    const h = harness({ 1: 'always' })
    await h.provider.restoreDevices([unreadRow(1)])
    await h.provider.settled()

    expect(h.created).toEqual([])
    expect(h.provider.seen.healed).toEqual([])
    expect(h.provider.failures().map((f) => f.deviceId)).toEqual([1])
    expect(h.quarantineErrors.every((m) => !m.includes('NO configuration'))).toBe(true)
  })

  it('costs only its own row: a sibling that was read restores at once', async () => {
    const h = harness({ 1: 'always' })
    await h.provider.restoreDevices([unreadRow(1), readRow(2)])
    await h.provider.settled()

    expect(h.created).toContain('cam-2')
    expect(h.provider.seen.healed.find((r) => r.id === 2)?.config).toEqual({ host: '192.0.2.99' })
  })

  it('a child of a late parent follows it', async () => {
    const h = harness({ 1: 2 })
    await h.provider.restoreDevices([unreadRow(1), readRow(2, 1)])
    await h.provider.settled()

    expect(h.created.toSorted()).toEqual(['cam-1', 'cam-2'])
  })

  it('advertises that it understands the marker', () => {
    expect(new TestProvider({}).acceptsUnreadConfigRows).toBe(true)
  })
})
