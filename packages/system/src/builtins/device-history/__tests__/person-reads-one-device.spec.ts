/**
 * The provider half of "a person reads the devices they were granted" (planning#1422). The hub's
 * check reads the top-level `deviceId` and lets unknown keys through, so what the provider reads
 * must be that id alone: a `subject` a client adds, or a series key recorded for another device,
 * answers nothing of that device. Through the REAL addon and a real `history.db`.
 */
import {
  createRecordsAccess,
  type AddonContext,
  type CapCaller,
  DeviceType,
  deviceHistoryCapability,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DeviceHistoryAddon } from '../device-history.addon.js'
import { openRealDoor, type RealDoor, silentLogger } from './support/real-door.js'

const MINE = 7
const OTHER = 8
const HOUR = 3_600_000
const KEY = 'cap:temperature-sensor.temperature'
const caller: CapCaller = { userId: 'bob', isAdmin: false }

let rd: RealDoor | null = null
let addon: DeviceHistoryAddon | null = null
afterEach(async () => {
  await addon?.shutdown()
  addon = null
  await rd?.close()
  rd = null
})

async function boot() {
  rd = await openRealDoor()
  const world = makeRecordsWorld()
  await world.provider.init()
  const held = [MINE, OTHER].map((id) => ({
    id,
    type: DeviceType.Sensor,
    ownerUserId: null,
    parentDeviceId: null,
  }))
  const ctx = {
    records: createRecordsAccess({
      owner: 'device-history',
      transport: world.transportFor('device-history'),
      secrets: null,
    }),
    id: 'device-history',
    logger: silentLogger(),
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
  addon = new DeviceHistoryAddon()
  // Documented test-only type boundary: only what the boot of device-history reaches for.
  const init = await addon.initialize(ctx as unknown as AddonContext)
  await addon.onHubReachable()
  const providers = init !== undefined && 'providers' in init ? (init.providers ?? []) : []
  const provider = providers.find((p) => p.capability.name === 'device-history')?.provider
  const call = (method: string, input: unknown): Promise<unknown> =>
    Reflect.apply(Reflect.get(provider ?? {}, method), provider, [input])
  const now = Date.now()
  await call('recordCapSamples', {
    deviceId: OTHER,
    capName: 'temperature-sensor',
    samples: [
      { at: now - 2 * HOUR, slice: { temperature: 20 } },
      { at: now - HOUR, slice: { temperature: 25 } },
    ],
  })
  const runtime: unknown = Reflect.get(addon, 'runtime')
  await Reflect.apply(Reflect.get(Object(runtime), 'flushNow'), runtime, [])
  const window = { key: KEY, from: now - 24 * HOUR, to: now, resolution: 'raw', maxPoints: 100 }
  const values = async (input: Record<string, unknown>) =>
    deviceHistoryCapability.methods.query.output
      .parse(await call('query', { ...window, caller, ...input }))
      .series.flatMap((s) => s.points.map((p) => p.last))
  const keys = async (input: Record<string, unknown>) =>
    deviceHistoryCapability.methods.listSeries.output
      .parse(await call('listSeries', { caller, ...input }))
      .map((s) => s.key)
  return { values, keys }
}

describe('device-history: one call reads one device', () => {
  it('a subject or a list beside the device id reaches no other device', async () => {
    const w = await boot()
    // Control: the other device does have the series.
    expect(await w.values({ deviceId: OTHER })).toEqual([20, 25])
    expect(await w.keys({ deviceId: OTHER })).toContain(KEY)

    const beside = { subject: { kind: 'device', deviceId: OTHER }, deviceIds: [OTHER] }
    expect(await w.values({ deviceId: MINE, ...beside })).toEqual([])
    expect(await w.keys({ deviceId: MINE, ...beside })).toEqual([])
  })

  it('a series key recorded for another device answers nothing', async () => {
    const w = await boot()
    for (const key of [KEY, `${OTHER}:${KEY}`, `device:${OTHER}/${KEY}`]) {
      expect(await w.values({ deviceId: MINE, key }), key).toEqual([])
    }
  })
})
