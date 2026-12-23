import { describe, it, expect } from 'vitest'
import { BaseDeviceProvider } from '../base-device-provider.js'
import type { CreateDeviceSpec, SavedDevice } from '../device-management.js'
import type { ConfigUISchema } from '../../interfaces/config-ui.js'
import type { IDevice } from '../device.js'
import type { DeviceConstructor } from '../device-context.js'
import { DeviceType } from '../device-type.js'
import { DeviceStateUnreadError } from '../restore-retryable-error.js'

/**
 * After the bounded rounds a device whose failure CAN change (an unread stored
 * state, a parent not back yet) is still tried again, slowly (planning#1508).
 * A refusal that cannot change is never retried slowly.
 */

class FakeDevice {
  constructor(readonly stableId: string) {}
}

class TestProvider extends BaseDeviceProvider {
  protected override readonly restoreRetryDelaysMs: readonly number[] = [1, 1]
  protected override readonly restoreSlowRetryIntervalMs: number = 15
  protected readonly addonId = 'provider-test'
  protected readonly providerName = 'test'
  protected readonly deviceClasses = {
    [DeviceType.Camera]: FakeDevice as unknown as DeviceConstructor<IDevice>,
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
  statusError(): Promise<string | null | undefined> {
    return this.getStatus().then((s) => s.error)
  }
  shutdown(): Promise<void> {
    return this.onShutdown()
  }
}

type Failure = 'unread' | 'refused' | 'none'

function harness(options: { failure: Failure; persisted?: boolean }) {
  let failure = options.failure
  let persisted = options.persisted ?? true
  const created: string[] = []
  const attempts: number[] = []
  const infos: string[] = []
  const provider = new TestProvider({})
  Reflect.set(provider, '_ctx', {
    logger: {
      debug: () => {},
      info: (message: string) => infos.push(message),
      warn: () => {},
      error: () => {},
    },
    kernel: {
      devices: {
        create: async (stableId: string): Promise<IDevice> => {
          attempts.push(Date.now())
          if (failure === 'unread') throw new DeviceStateUnreadError(1, 'timed out')
          if (failure === 'refused') throw new Error('config schema refused')
          created.push(stableId)
          return new FakeDevice(stableId) as unknown as IDevice
        },
        decommission: async (): Promise<void> => {},
        getAll: async (): Promise<IDevice[]> =>
          created.map((stableId) => ({ id: 1, stableId }) as unknown as IDevice),
      },
    },
    api: {
      deviceManager: {
        loadMeta: { query: async (): Promise<object | null> => (persisted ? {} : null) },
      },
    },
  })
  return {
    provider,
    created,
    attempts,
    infos,
    heal: () => {
      failure = 'none'
    },
    unpersist: () => {
      persisted = false
    },
  }
}

const row: SavedDevice = {
  id: 1,
  stableId: 'cam-1',
  type: DeviceType.Camera,
  name: 'cam 1',
  location: null,
  disabled: false,
  parentDeviceId: null,
  config: { host: '192.0.2.10' },
}

const tick = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('BaseDeviceProvider — a slow retry after the bounded rounds', () => {
  it('a device whose stored state was unread is restored later, clears its failed state and says so once', async () => {
    const h = harness({ failure: 'unread' })
    await h.provider.restoreDevices([row])
    await h.provider.settled()
    expect(await h.provider.statusError()).toContain('permanently failed')

    h.heal()
    await tick(80)

    expect(h.created).toEqual(['cam-1'])
    expect(await h.provider.statusError()).toBeFalsy()
    expect(h.infos.filter((m) => m.includes('slow retry'))).toHaveLength(1)
    await h.provider.shutdown()
  })

  it('a refusal that cannot change is never retried slowly', async () => {
    const h = harness({ failure: 'refused' })
    await h.provider.restoreDevices([row])
    await h.provider.settled()
    const afterBound = h.attempts.length
    await tick(80)

    expect(h.attempts.length).toBe(afterBound)
    expect(await h.provider.statusError()).toContain('permanently failed')
  })

  it('a row that is no longer persisted is dropped, not retried', async () => {
    const h = harness({ failure: 'unread' })
    await h.provider.restoreDevices([row])
    await h.provider.settled()
    h.unpersist()
    await tick(40)
    const afterDrop = h.attempts.length
    await tick(80)

    expect(h.attempts.length).toBe(afterDrop)
  })

  it('shutdown stops the slow retry', async () => {
    const h = harness({ failure: 'unread' })
    await h.provider.restoreDevices([row])
    await h.provider.settled()
    await h.provider.shutdown()
    const afterShutdown = h.attempts.length
    await tick(80)

    expect(h.attempts.length).toBe(afterShutdown)
  })
})
