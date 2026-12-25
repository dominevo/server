/**
 * The addon with everything around it faked and its own lifecycle real: the network watch, the
 * bridges, the queue and the exposure records. What `Accessory.publish` does is up to the spec.
 */
import type { NetworkInterfaceInfo } from 'node:os'
import { Accessory, Service, uuid } from '@homebridge/hap-nodejs'
import { EventCategory, type DurableState, type LocalInterface } from '@dominevo/types'
import type { z } from 'zod'
import { vi } from 'vitest'
import type { BridgeInstance } from '../bridge-instance.js'
import type { ExposedConfigEntry, HapBridgeExportsBody } from '../hap-export-records.js'
import { ExportHapAddon, type LastPublishedShapesSchema } from '../hap-export.addon.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { accessoryUuidFor } from '../mappers/kind.js'
import type { DeviceMapper } from '../mappers/types.js'
import { boundaryFake } from './boundary-fake.js'
import { RecordingLogger } from './hap-pairing-fixture.js'

export const MAIN = '192.0.2.10'
export const SECOND = '198.51.100.10'

export const ipv4 = (address: string): NetworkInterfaceInfo => ({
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

export const LAMP: ExposedConfigEntry = {
  deviceId: '7',
  displayName: 'Lamp',
  mapperKind: 'generic',
  addedAt: 0,
}
export const CAMERA: ExposedConfigEntry = {
  deviceId: '8',
  displayName: 'Camera',
  mapperKind: 'camera',
  addedAt: 0,
}
export const GATE = { actionId: 'internal:gate', displayName: 'Open gate', addedAt: 0 }

export const exposureOf = (
  devices: readonly ExposedConfigEntry[],
  actions: HapBridgeExportsBody['actions'] = [],
): HapBridgeExportsBody => ({ name: 'HomeKit exposure', devices, actions })

export class TestAddon extends ExportHapAddon {
  interfaceName = ''
  internal: string | null | Error = `https://${MAIN}:4443`
  host: Record<string, NetworkInterfaceInfo[]> = { eth0: [ipv4(MAIN)], eth1: [ipv4(SECOND)] }
  bridgeIds: readonly string[] = ['hap-b2', HAP_DEFAULT_INSTANCE_ID]
  /** What every bridge exposes, until it writes its own record. */
  exposure = exposureOf([LAMP])
  readonly stored = new Map<string, HapBridgeExportsBody>()
  readonly disabled = new Set<string>()
  /** The device names of the bridges, by device id (D1049). */
  readonly names = new Map<number, Record<string, unknown>>()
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
        deviceManager: {
          getDevice: {
            query: async (input: { deviceId: number }) => this.deviceOf(input.deviceId),
          },
        },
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
      fetchDevice: async () => ({ binding: { entries: [{ capName: 'snapshot' }] } }),
      settings: {
        listDeviceStoreIds: async () => [...this.names.keys()],
        readDeviceStoreBatch: async () => this.names,
        readDeviceStore: async (deviceId: number) => this.names.get(deviceId) ?? {},
        writeDeviceStore: async (deviceId: number, patch: Record<string, unknown>) => {
          this.names.set(deviceId, { ...this.names.get(deviceId), ...patch })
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

  /** What device-manager answers; the shape a reconcile reads comes from here. */
  deviceOf: (deviceId: number) => object | null = () => null

  protected override readonly exportSyncState: ExportHapAddon['exportSyncState'] = {
    get: async () => ({}),
    set: async () => {},
    update: async () => {},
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
    const rows = this.bridgeIds.map((id) => ({ ...row(id), enabled: !this.disabled.has(id) }))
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
      delete: async (id: string) => {
        this.stored.delete(id)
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
    accessory.addService(Service.Switch, entry.displayName)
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
    return this.attachMapper(this.running(id), entry)
  }

  /** Keep the queue of the bridges busy; the returned call frees it. */
  occupyQueue(): () => void {
    let free = () => {}
    void this.enqueue(
      () =>
        new Promise<void>((resolve) => {
          free = resolve
        }),
    )
    return () => free()
  }

  /** A record edited in the integration form, as the instances report it. */
  changeBridge(id: string, change: 'enabled' | 'deleted'): Promise<void> {
    return this.enqueue(() => this.applyChange(id, change))
  }

  /** The Television of a device asks for a new accessory: the reconcile path, outside the queue. */
  rebuild(id: string, deviceId: string): void {
    this.requestForcedRebuild(this.running(id), deviceId, 'test')
  }

  devicesOf(id: string): readonly ExposedConfigEntry[] {
    return this.running(id).exposure.devices
  }

  runtimeOf(id: string): BridgeInstance {
    return this.running(id)
  }

  /** {@link restartBridge} where production runs it: in the queue. */
  restartBridgeQueued(id: string): Promise<void> {
    return this.enqueue(() => this.startInstance(id))
  }

  private running(id: string): BridgeInstance {
    const inst = this.bridges.get(id)
    if (inst === undefined) throw new Error(`no bridge ${id}`)
    return inst
  }

  /** The HAP accessory id of everything on a bridge, by accessory uuid. */
  accessoryIds(id: string): Record<string, number | null> {
    const riding = this.bridges.get(id)?.bridgeHost.accessory?.bridgedAccessories ?? []
    return Object.fromEntries(riding.map((a) => [a.UUID, a.aid]))
  }

  provider() {
    return this.buildExportProvider()
  }

  status() {
    return this.provider().getStatus({})
  }
}

/** What HAP was asked to publish, as `name@network`, with names whose publish is refused. */
export interface PublishRecorder {
  readonly refused: Set<string>
  readonly seen: () => readonly string[]
}

/** Stand in for `Accessory.publish` / `unpublish`. Undone by `vi.restoreAllMocks()`. */
export function recordPublishes(): PublishRecorder {
  const refused = new Set<string>()
  const published: string[] = []
  vi.spyOn(Accessory.prototype, 'publish').mockImplementation(async function (
    this: Accessory,
    info,
  ) {
    if (refused.has(this.displayName)) throw new Error(`${this.displayName} refused`)
    published.push(`${this.displayName}@${info.bind ?? 'every'}`)
  })
  vi.spyOn(Accessory.prototype, 'unpublish').mockImplementation(async () => {})
  return { refused, seen: () => published }
}
