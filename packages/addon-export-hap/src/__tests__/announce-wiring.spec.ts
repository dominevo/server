/**
 * The network of D1243 reaches HAP: what `Accessory.publish` is given, what a held start publishes
 * (nothing), what the status says, and that a move keeps every identity.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import { Accessory, type PublishInfo, uuid } from '@homebridge/hap-nodejs'
import { EventCategory } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NETWORK_HELD_RECHECK_MS,
  NETWORK_SETTLED_RECHECK_MS,
  NETWORK_UNSETTLED_RECHECK_MS,
} from '../announce-network.js'
import type { BridgeInstance } from '../bridge-instance.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { boundaryFake } from './boundary-fake.js'
import { RecordingLogger } from './hap-pairing-fixture.js'

const MAIN = '192.0.2.10'
const SECOND = '198.51.100.10'

const ipv4 = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
})

const row = (id: string) => ({
  id,
  enabled: true,
  secrets: 'resolved',
  body: {
    name: `Bridge ${id}`,
    username: 'AA:BB:CC:DD:EE:FF',
    uuid: uuid.generate(`bridge-${id}`),
    pincode: '031-45-154',
  },
})

class TestAddon extends ExportHapAddon {
  interfaceName = ''
  internal: string | null | Error = `https://${MAIN}:4443`
  host: Record<string, NetworkInterfaceInfo[]> = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }
  readonly logger = new RecordingLogger()
  readonly disposers: (() => Promise<void> | void)[] = []
  networkChanged: (() => void) | null = null

  override get config() {
    return { ...super.config, interfaceName: this.interfaceName }
  }

  override get ctx() {
    return boundaryFake<ExportHapAddon['ctx']>({
      logger: this.logger,
      api: {
        localNetwork: {
          getAddresses: {
            query: async () => {
              if (this.internal instanceof Error) throw this.internal
              return { roles: { internal: { resolved: this.internal } } }
            },
          },
        },
      },
      eventBus: {
        subscribe: (filter: { category: EventCategory }, handler: () => void) => {
          if (filter.category === EventCategory.LocalNetworkChanged) this.networkChanged = handler
          return () => {
            this.networkChanged = null
          }
        },
      },
      addDisposer: (dispose: () => Promise<void> | void) => this.disposers.push(dispose),
    })
  }

  protected override hostInterfaces() {
    return this.host
  }

  protected override requireInstances() {
    const rows = [row('hap-b2'), row(HAP_DEFAULT_INSTANCE_ID)]
    return boundaryFake<ReturnType<ExportHapAddon['requireInstances']>>({
      listResolved: async () => rows,
      readResolved: async (id: string) => rows.find((r) => r.id === id) ?? null,
    })
  }

  protected override exposureHandle() {
    return boundaryFake<ReturnType<ExportHapAddon['exposureHandle']>>({
      get: async () => ({
        data: {
          name: 'HomeKit exposure',
          devices: [{ deviceId: '7', displayName: 'Lamp', mapperKind: 'generic' }],
          actions: [],
        },
      }),
    })
  }

  /** One bridged accessory per bridge: the bridge publishes with its first one. */
  protected override async reattachOnBoot(inst: BridgeInstance): Promise<void> {
    await inst.bridgeHost.add(new Accessory('Lamp', uuid.generate(`lamp-${inst.id}`)))
  }

  start(): Promise<void> {
    return this.startAnnouncing()
  }

  restartBridge(id: string): Promise<void> {
    return this.startInstance(id)
  }

  status() {
    return this.buildExportProvider().getStatus({})
  }
}

const published: PublishInfo[] = []
const addons: TestAddon[] = []
const addonWith = (over: Partial<Pick<TestAddon, 'interfaceName' | 'internal'>> = {}) => {
  const addon = Object.assign(new TestAddon(), over)
  addons.push(addon)
  return addon
}

beforeEach(() => {
  vi.useFakeTimers()
  published.length = 0
  vi.spyOn(Accessory.prototype, 'publish').mockImplementation(async (info) => {
    published.push(info)
  })
  vi.spyOn(Accessory.prototype, 'unpublish').mockImplementation(async () => {})
})
afterEach(async () => {
  for (const addon of addons.splice(0)) for (const dispose of addon.disposers) await dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the network handed to HAP', () => {
  it('is the interface of the internal address when the setting is blank', async () => {
    await addonWith().start()
    expect(published.map((p) => p.bind)).toEqual(['eth0', 'eth0'])
  })

  it('is the interface the operator typed, spaces aside', async () => {
    await addonWith({ interfaceName: ' eth1 ' }).start()
    expect(published.map((p) => p.bind)).toEqual(['eth1', 'eth1'])
  })
})

describe('while the network is not known', () => {
  it('publishes nothing, not even a bridge restarted meanwhile, and the status says why', async () => {
    const addon = addonWith({ internal: new Error('no provider registered') })
    await addon.start()
    await addon.restartBridge(HAP_DEFAULT_INSTANCE_ID)

    expect(published).toEqual([])
    expect(await addon.status()).toMatchObject({
      linkState: 'error',
      exposedDeviceCount: 0,
      error: expect.stringContaining('no provider registered'),
    })

    addon.internal = `https://${MAIN}:4443`
    await vi.advanceTimersByTimeAsync(NETWORK_HELD_RECHECK_MS)
    expect(published.map((p) => p.bind)).toEqual(['eth0', 'eth0'])
    expect((await addon.status()).error).toBeUndefined()
  })

  it('names a chosen interface this hub does not have', async () => {
    const addon = addonWith({ interfaceName: 'eth7' })
    await addon.start()
    expect(published).toEqual([])
    expect((await addon.status()).error).toContain('"eth7"')
  })
})

describe('a network change', () => {
  it('republishes nothing while the internal address stays on its interface', async () => {
    const addon = addonWith()
    await addon.start()
    addon.host = { ...addon.host, eth2: [ipv4('203.0.113.10')] }
    addon.networkChanged?.()
    await vi.advanceTimersByTimeAsync(2 * NETWORK_UNSETTLED_RECHECK_MS)
    expect(published).toHaveLength(2)
    expect(Accessory.prototype.unpublish).not.toHaveBeenCalled()
  })

  it('moves every bridge to the new interface under the identity it had', async () => {
    const addon = addonWith()
    await addon.start()
    addon.internal = `https://${SECOND}:4443`
    addon.networkChanged?.()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)

    expect(published.map((p) => p.bind)).toEqual(['eth0', 'eth0', 'eth1', 'eth1'])
    const identities = published.map((p) => `${p.username} ${p.pincode}`)
    expect(identities.slice(2)).toEqual(identities.slice(0, 2))
    expect(identities[0]).not.toBe(identities[1])
    expect(Accessory.prototype.unpublish).toHaveBeenCalledTimes(2)
  })

  it('is no longer followed once the addon goes down', async () => {
    const addon = addonWith()
    await addon.start()
    for (const dispose of addon.disposers) await dispose()
    expect(addon.networkChanged).toBeNull()
    addon.internal = `https://${SECOND}:4443`
    await vi.advanceTimersByTimeAsync(3 * NETWORK_SETTLED_RECHECK_MS)
    expect(published).toHaveLength(2)
  })
})
