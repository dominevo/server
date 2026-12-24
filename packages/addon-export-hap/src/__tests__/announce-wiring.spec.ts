/**
 * The network of D1243 reaches HAP: what `Accessory.publish` is given at each of its three call
 * sites, what a held start publishes (nothing) and still answers, what a failed publish leaves to
 * be tried again, what the status says, and that a move keeps every identity.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import { Accessory, type PublishInfo, uuid } from '@homebridge/hap-nodejs'
import { EventCategory, type DurableState, type LocalInterface } from '@dominevo/types'
import type { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NETWORK_HELD_RECHECK_MS,
  NETWORK_SETTLED_RECHECK_MS,
  NETWORK_UNSETTLED_RECHECK_MS,
} from '../announce-network.js'
import { BridgeHost } from '../bridge-host.js'
import type { BridgeInstance } from '../bridge-instance.js'
import type { ExposedConfigEntry, HapBridgeExportsBody } from '../hap-export-records.js'
import { ExportHapAddon, type LastPublishedShapesSchema } from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { accessoryUuidFor } from '../mappers/kind.js'
import type { DeviceMapper } from '../mappers/types.js'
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

type LastPublishedShapes = z.infer<typeof LastPublishedShapesSchema>

const LAMP: ExposedConfigEntry = {
  deviceId: '7',
  displayName: 'Lamp',
  mapperKind: 'generic',
  addedAt: 0,
}
const CAMERA: ExposedConfigEntry = {
  deviceId: '8',
  displayName: 'Camera',
  mapperKind: 'camera',
  addedAt: 0,
}
const GATE = { actionId: 'internal:gate', displayName: 'Open gate', addedAt: 0 }

const exposureOf = (
  devices: readonly ExposedConfigEntry[],
  actions: HapBridgeExportsBody['actions'] = [],
): HapBridgeExportsBody => ({ name: 'HomeKit exposure', devices, actions })

class TestAddon extends ExportHapAddon {
  interfaceName = ''
  internal: string | null | Error = `https://${MAIN}:4443`
  host: Record<string, NetworkInterfaceInfo[]> = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }
  bridgeIds: readonly string[] = ['hap-b2', HAP_DEFAULT_INSTANCE_ID]
  /** What every bridge exposes, until it writes its own record. */
  exposure = exposureOf([LAMP])
  readonly stored = new Map<string, HapBridgeExportsBody>()
  /** Bridge ids whose record cannot be read. */
  readonly unreadable = new Set<string>()
  readonly built: DeviceMapper[] = []
  /** While set, a build waits for it. */
  buildGate: Promise<void> | null = null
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
        actions: { list: { query: async () => [{ id: GATE.actionId, name: GATE.displayName }] } },
        deviceManager: { getDevice: { query: async () => null } },
        localNetwork: {
          getAddresses: {
            query: async () => {
              if (this.internal instanceof Error) throw this.internal
              return { roles: { internal: { resolved: this.internal } } }
            },
          },
          list: { query: async () => ({ interfaces: this.listed() }) },
        },
      },
      settings: { readDeviceStore: async () => ({}), writeDeviceStore: async () => {} },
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

  private listed(): readonly Pick<LocalInterface, 'name' | 'address' | 'internal' | 'kind'>[] {
    return Object.entries(this.host).flatMap(([name, infos]) =>
      infos.map(({ address, internal }) => ({
        name,
        address,
        internal,
        kind: name.startsWith('eth') ? ('lan' as const) : ('other' as const),
      })),
    )
  }

  protected override hostInterfaces() {
    return this.host
  }

  protected override requireInstances() {
    const rows = this.bridgeIds.map(row)
    return boundaryFake<ReturnType<ExportHapAddon['requireInstances']>>({
      listResolved: async () => rows,
      readResolved: async (id: string) => {
        if (this.unreadable.has(id)) throw new Error('record store is busy')
        return rows.find((r) => r.id === id) ?? null
      },
    })
  }

  protected override exposureHandle() {
    return boundaryFake<ReturnType<ExportHapAddon['exposureHandle']>>({
      get: async (id: string) => ({ data: this.stored.get(id) ?? this.exposure }),
      put: async ({ id, data }: { id: string; data: HapBridgeExportsBody }) => {
        this.stored.set(id, data)
      },
    })
  }

  protected override async fetchDeviceSummary() {
    return { name: 'Camera', type: 'camera' }
  }

  protected override readonly lastPublishedShapes: DurableState<LastPublishedShapes> = {
    get: async () => ({}),
    set: async () => {},
    update: async () => {},
  }

  protected override async buildMapper(
    inst: BridgeInstance,
    entry: ExposedConfigEntry,
  ): Promise<DeviceMapper> {
    if (this.buildGate !== null) await this.buildGate
    const accessory = new Accessory(
      entry.displayName,
      accessoryUuidFor(entry.mapperKind, Number(entry.deviceId), inst.id),
    )
    const mapper: DeviceMapper = {
      accessory,
      accessories: [accessory],
      builtFrom: { caps: [], role: null },
      dispose: vi.fn(async () => {}),
    }
    this.built.push(mapper)
    return mapper
  }

  start(): Promise<void> {
    return this.startAnnouncing()
  }

  restartBridge(id: string): Promise<void> {
    return this.startInstance(id)
  }

  stopBridge(id: string): Promise<void> {
    return this.stopInstance(id)
  }

  attach(id: string, entry: ExposedConfigEntry): Promise<unknown> {
    const inst = this.bridges.get(id)
    if (inst === undefined) throw new Error(`no bridge ${id}`)
    return this.attachMapper(inst, entry)
  }

  provider() {
    return this.buildExportProvider()
  }

  status() {
    return this.provider().getStatus({})
  }
}

interface Published {
  readonly name: string
  readonly info: PublishInfo
}

const published: PublishInfo[] = []
const publishes: Published[] = []
/** Names (without the suffix HAP adds) whose publish rejects now. */
const refused = new Set<string>()
const addons: TestAddon[] = []
const addonWith = (
  over: Partial<
    Pick<TestAddon, 'interfaceName' | 'internal' | 'host' | 'bridgeIds' | 'exposure'>
  > = {},
) => {
  const addon = Object.assign(new TestAddon(), over)
  addons.push(addon)
  return addon
}
/** One bridge, so a list of publishes reads as one. */
const ONE = [HAP_DEFAULT_INSTANCE_ID]
const seen = () => publishes.map((p) => `${p.name}@${p.info.bind ?? 'every'}`)
const moveTo = async (addon: TestAddon, address: string) => {
  addon.internal = `https://${address}:4443`
  addon.networkChanged?.()
  await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
}

beforeEach(() => {
  vi.useFakeTimers()
  published.length = 0
  publishes.length = 0
  refused.clear()
  vi.spyOn(Accessory.prototype, 'publish').mockImplementation(async function (
    this: Accessory,
    info,
  ) {
    if (refused.has(this.displayName)) throw new Error(`${this.displayName} refused`)
    published.push(info)
    publishes.push({ name: this.displayName, info })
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

  it('reaches a camera, which is published on its own', async () => {
    await addonWith({ bridgeIds: ONE, exposure: exposureOf([CAMERA]) }).start()
    expect(seen()).toEqual(['Camera@eth0'])
  })

  it('reaches an action the bridge has no room for, and follows a move', async () => {
    vi.spyOn(BridgeHost.prototype, 'add').mockResolvedValue(false)
    const addon = addonWith({ bridgeIds: ONE, exposure: exposureOf([], [GATE]) })
    await addon.start()
    expect(seen()).toEqual(['Open gate@eth0'])

    await moveTo(addon, SECOND)
    expect(seen()).toEqual(['Open gate@eth0', 'Open gate@eth1'])
    expect(Accessory.prototype.unpublish).toHaveBeenCalledTimes(1)
  })

  it('is every network when none is certain, and the status says so without an error', async () => {
    const addon = addonWith({ bridgeIds: ONE, host: { eth0: [ipv4(MAIN)], br0: [ipv4(SECOND)] } })
    await addon.start()
    expect(seen()).toEqual([`Bridge ${HAP_DEFAULT_INSTANCE_ID}@every`])

    const status = await addon.status()
    expect(status.linkState).toBe('unlinked')
    expect(status.error).toBeUndefined()
    expect(status.setup?.note).toMatch(/every network.*"br0".*Network interface/s)
    expect(status.setup?.note).toContain('The QR pairs the bridge')
  })

  it.each([
    '',
    '::',
  ])('gives no hint when that is what was asked for (%j)', async (interfaceName) => {
    const addon = addonWith({ interfaceName })
    await addon.start()
    expect((await addon.status()).setup?.note).not.toContain('every network')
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
      exposedDeviceCount: 1,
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

  it('still lists what is exposed, and keeps the Export section, with the reason', async () => {
    const addon = addonWith({
      internal: new Error('no provider registered'),
      exposure: exposureOf([CAMERA], [GATE]),
    })
    await addon.start()
    const provider = addon.provider()

    expect(await provider.listExposedDevices({ instanceId: HAP_DEFAULT_INSTANCE_ID })).toEqual([
      { deviceId: '8', exposedAs: 'Camera' },
    ])
    expect(await provider.listExposedEntities?.({ instanceId: HAP_DEFAULT_INSTANCE_ID })).toEqual([
      { entity: { kind: 'device', deviceId: '8' }, exposedAs: 'Camera' },
      { entity: { kind: 'action', actionId: GATE.actionId }, exposedAs: 'Open gate' },
    ])
    await expect(provider.listExposedDevices({ instanceId: 'unknown' })).rejects.toThrow(/unknown/)

    const panel = await provider.getDeviceSettingsContribution?.({ deviceId: 8 })
    expect(panel?.sections.map((s) => s.fields)).toEqual(
      addon.bridgeIds.map((id) => [
        expect.objectContaining({
          type: 'info',
          key: `__hap-status:${id}`,
          content: expect.stringContaining('no provider registered'),
        }),
      ]),
    )
    await expect(
      provider.exposeDevice({ instanceId: HAP_DEFAULT_INSTANCE_ID, deviceId: '8' }),
    ).rejects.toThrow(/no provider registered/)
  })
})

describe('a publish that fails', () => {
  it('is tried again for that accessory only, and is in the status until it works', async () => {
    const addon = addonWith({ bridgeIds: ONE, exposure: exposureOf([LAMP, CAMERA], [GATE]) })
    refused.add('Camera')
    await addon.start()
    const bridge = `Bridge ${HAP_DEFAULT_INSTANCE_ID}@eth0`
    expect(seen()).toEqual([bridge])
    expect(await addon.status()).toMatchObject({
      linkState: 'error',
      error: expect.stringContaining('1 devices and 0 actions'),
    })
    expect(addon.built.at(-1)?.dispose).toHaveBeenCalled()

    refused.clear()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(seen()).toEqual([bridge, 'Camera@eth0'])
    expect((await addon.status()).error).toBeUndefined()

    await vi.advanceTimersByTimeAsync(3 * NETWORK_SETTLED_RECHECK_MS)
    expect(publishes).toHaveLength(2)
  })

  it('is tried again for an exported action', async () => {
    vi.spyOn(BridgeHost.prototype, 'add').mockResolvedValue(false)
    const addon = addonWith({ bridgeIds: ONE, exposure: exposureOf([], [GATE]) })
    refused.add('Open gate')
    await addon.start()
    expect((await addon.status()).error).toContain('0 devices and 1 actions')
    refused.clear()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(seen()).toEqual(['Open gate@eth0'])
  })

  it('is tried again for the bridge itself', async () => {
    const addon = addonWith({ bridgeIds: ONE, exposure: exposureOf([LAMP], [GATE]) })
    const name = `Bridge ${HAP_DEFAULT_INSTANCE_ID}`
    refused.add(name)
    await addon.start()
    expect(publishes).toEqual([])
    refused.clear()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(seen()).toEqual([`${name}@eth0`])
    expect((await addon.status()).exposedDeviceCount).toBe(1)
    expect((await addon.status()).error).toBeUndefined()
  })

  it('brings back a bridge that a move stopped and could not start', async () => {
    const addon = addonWith()
    await addon.start()
    addon.unreadable.add('hap-b2')
    await moveTo(addon, SECOND)
    const main = `Bridge ${HAP_DEFAULT_INSTANCE_ID}@eth1`
    expect(seen().slice(2)).toEqual([main])
    expect((await addon.status()).error).toContain('Bridge hap-b2 (record store is busy)')

    addon.unreadable.clear()
    await vi.advanceTimersByTimeAsync(NETWORK_UNSETTLED_RECHECK_MS)
    expect(seen().slice(2)).toEqual([main, 'Bridge hap-b2@eth1'])
    expect((await addon.status()).error).toBeUndefined()
  })
})

describe('a write that meets a move', () => {
  it('is finished before the move, which then carries its device along', async () => {
    const addon = addonWith({ bridgeIds: ONE })
    await addon.start()
    let open = () => {}
    addon.buildGate = new Promise((resolve) => {
      open = resolve
    })
    const exposing = addon
      .provider()
      .exposeDevice({ instanceId: HAP_DEFAULT_INSTANCE_ID, deviceId: '8' })
    await moveTo(addon, SECOND)
    open()
    await exposing
    await vi.advanceTimersByTimeAsync(0)

    const bridge = `Bridge ${HAP_DEFAULT_INSTANCE_ID}`
    expect(seen()).toEqual([`${bridge}@eth0`, 'Camera@eth0', `${bridge}@eth1`, 'Camera@eth1'])
    expect((await addon.status()).exposedDeviceCount).toBe(2)
  })

  it('a build that outlives its bridge publishes nothing', async () => {
    const addon = addonWith({ bridgeIds: ONE })
    await addon.start()
    let open = () => {}
    addon.buildGate = new Promise((resolve) => {
      open = resolve
    })
    const attaching = addon.attach(HAP_DEFAULT_INSTANCE_ID, CAMERA)
    const outcome = expect(attaching).rejects.toThrow(/was stopped while device 8/)
    await addon.stopBridge(HAP_DEFAULT_INSTANCE_ID)
    open()
    await outcome
    expect(publishes).toHaveLength(1)
    expect(addon.built.at(-1)?.dispose).toHaveBeenCalled()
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
