/**
 * Whose past a position history is (planning#1317, D1250): after a change of owner the new owner
 * and their grantees read it from the change on, through the REAL addon and a real `history.db`.
 * An administrator and an addon (a call with no caller) read all of it. Coordinates are invented.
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

const PHONE = 7
const HOUR = 3_600_000
const HOUSEHOLD = 3
const LATITUDE = 'cap:location.latitude'
const PRESENCE = 'cap:presence.state'
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const admin: CapCaller = { userId: 'root', isAdmin: true }

let rd: RealDoor | null = null
let addon: DeviceHistoryAddon | null = null
afterEach(async () => {
  await addon?.shutdown()
  addon = null
  await rd?.close()
  rd = null
})

interface Row {
  readonly id: number
  readonly type: DeviceType
  readonly ownerUserId: string | null
  readonly ownerSince: number | undefined
  readonly parentDeviceId: number | null
}

/** `rows` replaces the phone alone (owned by bob since `ownerSince`) as what the hub holds. */
async function boot(ownerSince: number | undefined, rows?: readonly Row[]) {
  rd = await openRealDoor()
  const world = makeRecordsWorld()
  await world.provider.init()
  const phone: Row = {
    id: PHONE,
    type: DeviceType.PersonalDevice,
    ownerUserId: 'bob',
    ownerSince,
    parentDeviceId: null,
  }
  const held = rows ?? [phone]
  const state = {
    getDevice: async (deviceId: number): Promise<Row | null> =>
      held.find((row) => row.id === deviceId) ?? null,
  }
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
        getDevice: { query: (input: { deviceId: number }) => state.getDevice(input.deviceId) },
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
  const query = async (over: Record<string, unknown>) =>
    deviceHistoryCapability.methods.query.output.parse(
      await call('query', {
        deviceId: PHONE,
        key: LATITUDE,
        resolution: 'raw',
        maxPoints: 100,
        ...over,
      }),
    )
  const list = async (caller?: CapCaller) =>
    deviceHistoryCapability.methods.listSeries.output.parse(
      await call('listSeries', { deviceId: PHONE, ...(caller === undefined ? {} : { caller }) }),
    )
  const record = async (
    samples: readonly { at: number; slice: Record<string, unknown> }[],
    capName = 'location',
  ) => {
    await call('recordCapSamples', { deviceId: PHONE, capName, samples })
    const runtime: unknown = Reflect.get(addon ?? {}, 'runtime')
    await Reflect.apply(Reflect.get(Object(runtime), 'flushNow'), runtime, [])
  }
  return { state, query, list, record }
}

describe('the position history after a change of owner', () => {
  it('starts at the change for a non-administrator, the held value included', async () => {
    const now = Date.now()
    const w = await boot(now - 2 * HOUR)
    await w.record([
      { at: now - 5 * HOUR, slice: { latitude: 10, longitude: 20 } },
      { at: now - 3 * HOUR, slice: { latitude: 11, longitude: 21 } },
      { at: now - HOUR, slice: { latitude: 12, longitude: 22 } },
    ])
    const day = { from: now - 24 * HOUR, to: now }
    const mine = await w.query({ ...day, caller: bob })
    expect(mine.series.flatMap((s) => s.points.map((p) => p.last))).toEqual([12])
    expect(mine.series[0]?.before).toBeNull()
    const late = await w.query({ from: now - 1.5 * HOUR, to: now, caller: bob })
    expect(late.series[0]?.before).toBeNull()
    for (const caller of [admin, undefined]) {
      const all = await w.query({ ...day, ...(caller === undefined ? {} : { caller }) })
      expect(all.series.flatMap((s) => s.points.map((p) => p.last))).toEqual([10, 11, 12])
    }
    const spanOf = async (caller?: CapCaller) =>
      (await w.list(caller)).find((s) => s.key === LATITUDE)?.firstTs
    expect(await spanOf(bob)).toBe(now - 2 * HOUR)
    expect(await spanOf(admin)).toBe(now - 5 * HOUR)
  })

  it('names no position series to a new owner when all of it is older', async () => {
    const now = Date.now()
    const w = await boot(now - HOUR)
    await w.record([{ at: now - 3 * HOUR, slice: { latitude: 10, longitude: 20 } }])
    expect((await w.list(bob)).map((s) => s.key)).toEqual([])
    expect((await w.list(admin)).map((s) => s.key)).toContain(LATITUDE)
  })

  it('is whole for the first owner, and refuses rather than guesses when the owner is not readable', async () => {
    const now = Date.now()
    const w = await boot(undefined)
    await w.record([{ at: now - 3 * HOUR, slice: { latitude: 10, longitude: 20 } }])
    const window = { from: now - 24 * HOUR, to: now, caller: bob }
    expect((await w.query(window)).series[0]?.points).toHaveLength(1)
    w.state.getDevice = async () => {
      throw new Error('down')
    }
    await expect(w.query(window)).rejects.toThrow('down')
  })

  it('cuts the presence series too: its states are the names of places', async () => {
    const now = Date.now()
    const w = await boot(now - 2 * HOUR)
    await w.record(
      [
        { at: now - 5 * HOUR, slice: { state: 'Old house' } },
        { at: now - HOUR, slice: { state: 'New house' } },
      ],
      'presence',
    )
    const day = { key: PRESENCE, from: now - 24 * HOUR, to: now }
    const mine = await w.query({ ...day, caller: bob })
    expect(mine.series.flatMap((s) => s.points.map((p) => p.state))).toEqual(['New house'])
    expect(JSON.stringify(mine)).not.toContain('Old house')
    const held = await w.query({ ...day, from: now - 1.5 * HOUR, caller: bob })
    expect(held.series[0]?.before).toBeNull()
    const all = await w.query({ ...day, caller: admin })
    expect(all.series.flatMap((s) => s.points.map((p) => p.state))).toEqual([
      'Old house',
      'New house',
    ])
    const spanOf = async (caller: CapCaller) =>
      (await w.list(caller)).find((s) => s.key === PRESENCE)?.firstTs
    expect(await spanOf(bob)).toBe(now - 2 * HOUR)
    expect(await spanOf(admin)).toBe(now - 5 * HOUR)
  })

  it('counts the date of the ancestor that carries the ownership', async () => {
    const now = Date.now()
    const child = { id: PHONE, type: DeviceType.PersonalDevice, ownerUserId: null }
    const parent = { id: HOUSEHOLD, type: DeviceType.Container, parentDeviceId: null }
    const w = await boot(undefined, [
      { ...child, ownerSince: undefined, parentDeviceId: HOUSEHOLD },
      { ...parent, ownerUserId: 'bob', ownerSince: now - 2 * HOUR },
    ])
    await w.record([
      { at: now - 3 * HOUR, slice: { latitude: 11, longitude: 21 } },
      { at: now - HOUR, slice: { latitude: 12, longitude: 22 } },
    ])
    const mine = await w.query({ from: now - 24 * HOUR, to: now, caller: bob })
    expect(mine.series.flatMap((s) => s.points.map((p) => p.last))).toEqual([12])
  })
})
