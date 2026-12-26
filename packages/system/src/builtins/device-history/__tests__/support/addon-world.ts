/**
 * The REAL device-history addon over a real `history.db`, with the devices the hub holds and their
 * owners. For what the provider answers to a person, an administrator, or an addon (no caller).
 */
import {
  createRecordsAccess,
  type AddonContext,
  type CapCaller,
  DeviceType,
  type DeviceHistoryQueryResult,
  type DeviceHistorySeriesInfo,
  deviceHistoryCapability,
} from '@dominevo/types'
import { makeRecordsWorld } from '../../../sqlite-storage/__tests__/support/records-world.js'
import { DeviceHistoryAddon } from '../../device-history.addon.js'
import { openRealDoor, silentLogger } from './real-door.js'

export interface HeldDevice {
  readonly id: number
  readonly type?: DeviceType
  readonly ownerUserId?: string | null
  readonly ownerSince?: number
  readonly parentDeviceId?: number | null
}

export interface Sample {
  readonly at: number
  readonly slice: Readonly<Record<string, unknown>>
}

export interface AddonWorld {
  readonly record: (deviceId: number, capName: string, samples: readonly Sample[]) => Promise<void>
  readonly list: (
    input: Readonly<Record<string, unknown>>,
    caller?: CapCaller,
  ) => Promise<readonly DeviceHistorySeriesInfo[]>
  readonly query: (
    input: Readonly<Record<string, unknown>>,
    caller?: CapCaller,
  ) => Promise<DeviceHistoryQueryResult>
  /** An administrator's read of many series; the answer is validated and dropped. */
  readonly queryMany: (input: Readonly<Record<string, unknown>>) => Promise<void>
  /** The context of each line the addon logged that a read was cut. */
  readonly logged: () => readonly unknown[]
  /** A member of the running addon's store, for a spec that counts what a call reads. */
  readonly store: () => object
  readonly close: () => Promise<void>
}

export async function openAddonWorld(devices: readonly HeldDevice[]): Promise<AddonWorld> {
  const rd = await openRealDoor()
  const world = makeRecordsWorld()
  await world.provider.init()
  const held = devices.map((d) => ({
    id: d.id,
    type: d.type ?? DeviceType.Sensor,
    ownerUserId: d.ownerUserId ?? null,
    ownerSince: d.ownerSince,
    parentDeviceId: d.parentDeviceId ?? null,
  }))
  const logged: unknown[] = []
  const logger = {
    ...silentLogger(),
    info: (message: string, context?: unknown): void => {
      if (message.includes('cut')) logged.push(context)
    },
  }
  const ctx = {
    records: createRecordsAccess({
      owner: 'device-history',
      transport: world.transportFor('device-history'),
      secrets: null,
    }),
    id: 'device-history',
    logger,
    kernel: { localNodeId: 'hub/device-history' },
    eventBus: { emit: () => undefined, subscribe: () => () => undefined },
    settings: { readAddonStore: async () => ({}) },
    addDisposer: () => undefined,
    api: {
      settingsStore: rd.door,
      deviceManager: {
        listAll: { query: async () => held },
        getDevice: {
          query: async (input: { deviceId: number }) =>
            held.find((d) => d.id === input.deviceId) ?? null,
        },
        listDeletedSince: { query: async () => ({ deleted: [], cursor: 0 }) },
      },
      deviceState: {
        getAllSnapshots: { query: async () => ({}) },
        getCapSlice: { query: async () => null },
      },
    },
  }
  const addon = new DeviceHistoryAddon()
  // Documented test-only type boundary: only what the boot of device-history reaches for.
  const init = await addon.initialize(ctx as unknown as AddonContext)
  await addon.onHubReachable()
  const providers = init !== undefined && 'providers' in init ? (init.providers ?? []) : []
  const provider = providers.find((p) => p.capability.name === 'device-history')?.provider
  const call = (method: string, input: unknown): Promise<unknown> =>
    Reflect.apply(Reflect.get(provider ?? {}, method), provider, [input])
  const stamped = (caller?: CapCaller) => (caller === undefined ? {} : { caller })
  const runtime = (): object => Object(Reflect.get(addon, 'runtime'))
  return {
    record: async (deviceId, capName, samples) => {
      await call('recordCapSamples', { deviceId, capName, samples })
      await Reflect.apply(Reflect.get(runtime(), 'flushNow'), runtime(), [])
    },
    list: async (input, caller) =>
      deviceHistoryCapability.methods.listSeries.output.parse(
        await call('listSeries', { ...input, ...stamped(caller) }),
      ),
    query: async (input, caller) =>
      deviceHistoryCapability.methods.query.output.parse(
        await call('query', { resolution: 'raw', maxPoints: 100, ...input, ...stamped(caller) }),
      ),
    queryMany: async (input) => {
      deviceHistoryCapability.methods.queryMany.output.parse(
        await call('queryMany', { resolution: 'raw', maxPoints: 100, ...input }),
      )
    },
    logged: () => logged,
    store: () => Object(Reflect.get(runtime(), 'store')),
    close: async () => {
      await addon.shutdown()
      await rd.close()
    },
  }
}
