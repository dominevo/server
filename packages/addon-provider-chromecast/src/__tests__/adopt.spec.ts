import {
  DeviceType,
  makeInMemoryRecords,
  type DeviceConstructor,
  type IDevice,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { describe, expect, it } from 'vitest'
import { ChromecastProviderAddon } from '../addon.js'
import { classifyCastHits } from '../discovery.js'

/**
 * A test double standing in for the kernel's registered device. The kernel's `create` is the
 * boundary of this addon: what it is handed is the claim, so the double only carries what
 * `toSummary` reads (the same boundary the other provider specs draw).
 */
class RegisteredDevice {
  readonly id = 41
  readonly type = DeviceType.MediaPlayer
  readonly name = 'Living room TV'
  readonly parentDeviceId = null
  readonly online = false
  readonly features = []
  readonly config = { entries: () => [] }
  constructor(readonly stableId: string) {}
}

interface Created {
  readonly stableId: string
  readonly Class: DeviceConstructor<IDevice>
  readonly config: Record<string, unknown>
}

async function startedProvider() {
  const live: RegisteredDevice[] = []
  const created: Created[] = []
  const base = fakeAddonContext({ id: 'provider-chromecast' })
  const world = makeInMemoryRecords('provider-chromecast')
  const ctx = {
    ...base,
    records: world.records,
    kernel: {
      localNodeId: 'hub',
      devices: {
        ...base.kernel.devices,
        getAll: async (): Promise<readonly IDevice[]> => live.map((d) => asDevice<IDevice>(d)),
        create: async <T extends IDevice>(
          stableId: string,
          Class: DeviceConstructor<T>,
          config: Record<string, unknown>,
        ): Promise<T> => {
          created.push({ stableId, Class, config })
          const device = new RegisteredDevice(stableId)
          live.push(device)
          return asDevice<T>(device)
        },
      },
    },
  }
  const addon = new ChromecastProviderAddon()
  await addon.initialize(ctx)
  return { addon, created }
}

/** Test-double boundary: the double carries the members the provider reads. */
function asDevice<T extends IDevice>(device: RegisteredDevice): T {
  return device as unknown as T
}

const living = {
  id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9',
  fn: 'Living room TV',
  md: 'Chromecast with Google TV',
}

describe('adopting a discovered cast receiver', () => {
  it('creates one media-player device, and a second adopt of the same castId returns it', async () => {
    const { addon, created } = await startedProvider()
    const [candidate] = classifyCastHits([
      {
        modeIndex: 0,
        host: '192.0.2.10',
        port: 8009,
        mdns: {
          instance: 'Chromecast-a._googlecast._tcp.local',
          host: 'a.local',
          port: 8009,
          txt: living,
        },
      },
    ])
    if (candidate === undefined) throw new Error('the receiver was not classified')

    const first = await addon.adoptDiscoveredDevice({ candidate })
    expect(created).toHaveLength(1)
    expect(created[0]?.stableId).toBe(`cast:${living.id}`)
    expect(created[0]?.config).toEqual({
      castId: living.id,
      host: '192.0.2.10',
      port: 8009,
      model: 'Chromecast with Google TV',
    })
    expect(first.type).toBe(DeviceType.MediaPlayer)

    const second = await addon.adoptDiscoveredDevice({ candidate })
    expect(created).toHaveLength(1)
    expect(second.id).toBe(first.id)
  })

  it('says it finds TVs', async () => {
    const { addon } = await startedProvider()
    expect((await addon.getStatus()).findsOnNetwork).toEqual(['video-player'])
  })

  it('serves the discovery surface: one mDNS mode and the classified hits', async () => {
    const { addon } = await startedProvider()
    expect(await addon.supportsDiscovery()).toBe(true)
    expect(await addon.getDiscoveryModes()).toEqual([
      { kind: 'mdns', serviceType: '_googlecast._tcp' },
    ])
  })
})
