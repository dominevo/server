import type { CapCaller, GeocoderReverseResult, IScopedLogger, Place } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  type CoordinateRead,
  STAY_LATITUDE_KEY,
  STAY_LONGITUDE_KEY,
  StayService,
  type StayPorts,
} from '../stays/stay-service.js'

const HOUR = 3_600_000
const NOW = 1_800_000_000_000
const owner: CapCaller = { userId: 'alice', isAdmin: false }
const stranger: CapCaller = { userId: 'bob', isAdmin: false }
const admin: CapCaller = { userId: 'root', isAdmin: true }

/** One degree of latitude is about 111 km. */
const HOME = { lat: 45.0, lon: 9.0 }
const OFFICE = { lat: 45.05, lon: 9.0 }

function logger(): IScopedLogger & { readonly warn: ReturnType<typeof vi.fn> } {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
    withTags: vi.fn(),
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- IScopedLogger test double
  return log as unknown as IScopedLogger & { readonly warn: ReturnType<typeof vi.fn> }
}

interface Trail {
  readonly at: number
  readonly lat: number
  readonly lon: number
}

const HOME_PLACE: Place = {
  id: 'home',
  name: 'Home',
  latitude: HOME.lat,
  longitude: HOME.lon,
  radiusM: 150,
}

function harness(
  trail: readonly Trail[],
  options: {
    held?: { lat: number; lon: number }
    reverse?: (lat: number) => GeocoderReverseResult
    places?: readonly Place[]
  } = {},
): { service: StayService; log: ReturnType<typeof logger>; reverseCalls: number[] } {
  const log = logger()
  const reverseCalls: number[] = []
  const read = (key: string): CoordinateRead => ({
    held:
      options.held === undefined
        ? null
        : key === STAY_LATITUDE_KEY
          ? options.held.lat
          : options.held.lon,
    points: trail.map((t) => ({ atMs: t.at, value: key === STAY_LATITUDE_KEY ? t.lat : t.lon })),
    truncated: false,
  })
  const ports: StayPorts = {
    logger: log,
    now: () => NOW,
    ownerOf: async (deviceId) => (deviceId === 7 ? 'alice' : null),
    readCoordinate: async (_deviceId, key) =>
      key === STAY_LATITUDE_KEY || key === STAY_LONGITUDE_KEY ? read(key) : read(key),
    places: async () => options.places ?? [HOME_PLACE],
    reverse: async (_deviceId, lat) => {
      reverseCalls.push(lat)
      return (
        options.reverse?.(lat) ?? {
          state: 'found',
          address: { displayName: `Street at ${lat.toFixed(2)}` },
        }
      )
    },
  }
  return { service: new StayService(ports), log, reverseCalls }
}

const DAY_TRAIL: Trail[] = [
  { at: NOW - 10 * HOUR, lat: HOME.lat, lon: HOME.lon },
  { at: NOW - 6 * HOUR, lat: OFFICE.lat, lon: OFFICE.lon },
]

describe('StayService.listStays', () => {
  it('returns stays with their address and the places they fall in', async () => {
    const { service, reverseCalls } = harness(DAY_TRAIL)
    const stays = await service.listStays({
      deviceId: 7,
      sinceMs: NOW - 12 * HOUR,
      untilMs: NOW,
      locale: 'en',
      caller: owner,
    })
    expect(stays.map((s) => [s.startMs, s.endMs, s.placeIds])).toEqual([
      [NOW - 10 * HOUR, NOW - 6 * HOUR, ['home']],
      [NOW - 6 * HOUR, null, []],
    ])
    expect(stays[0]).toMatchObject({
      addressState: 'found',
      address: { displayName: 'Street at 45.00' },
    })
    expect(reverseCalls).toHaveLength(2)
  })

  it('a lookup that did not answer is addressState failed, with no address', async () => {
    const { service, log } = harness(DAY_TRAIL, { reverse: () => ({ state: 'failed' }) })
    const stays = await service.listStays({
      deviceId: 7,
      sinceMs: NOW - 12 * HOUR,
      untilMs: NOW,
      locale: 'en',
      caller: owner,
    })
    for (const stay of stays) {
      expect(stay.addressState).toBe('failed')
      expect(stay).not.toHaveProperty('address')
    }
    expect(log.warn).toHaveBeenCalledWith(
      'personal device stay address lookup failed',
      expect.objectContaining({ tags: { deviceId: 7 } }),
    )
  })

  it('an answered none and an off geocoder stay distinct from failed', async () => {
    const none = harness(DAY_TRAIL, { reverse: () => ({ state: 'none' }) })
    const off = harness(DAY_TRAIL, { reverse: () => ({ state: 'off' }) })
    const input = { deviceId: 7, sinceMs: NOW - 12 * HOUR, untilMs: NOW, locale: 'en' } as const
    expect((await none.service.listStays({ ...input, caller: owner }))[0]?.addressState).toBe(
      'none',
    )
    expect((await off.service.listStays({ ...input, caller: owner }))[0]?.addressState).toBe('off')
  })

  it('flags a stay that began before the window', async () => {
    const { service } = harness([{ at: NOW - 3 * HOUR, lat: OFFICE.lat, lon: OFFICE.lon }], {
      held: HOME,
    })
    const stays = await service.listStays({
      deviceId: 7,
      sinceMs: NOW - 6 * HOUR,
      untilMs: NOW,
      locale: 'en',
      caller: owner,
    })
    expect(stays[0]).toMatchObject({
      startMs: NOW - 6 * HOUR,
      endMs: NOW - 3 * HOUR,
      startsBeforeWindow: true,
    })
  })

  it('refuses another user, and lets the owner and an admin in', async () => {
    const { service } = harness(DAY_TRAIL)
    const input = { deviceId: 7, sinceMs: NOW - 12 * HOUR, untilMs: NOW, locale: 'en' } as const
    await expect(service.listStays({ ...input, caller: stranger })).rejects.toThrow()
    await expect(service.listStays({ ...input, caller: admin })).resolves.toHaveLength(2)
    await expect(service.listStays({ ...input, deviceId: 8, caller: owner })).rejects.toThrow()
  })
})

describe('StayService.getMovement', () => {
  it('at-stay while the current fix is inside the last stay', async () => {
    const { service } = harness(DAY_TRAIL)
    const movement = await service.getMovement({ deviceId: 7, caller: owner })
    expect(movement.state).toBe('at-stay')
  })

  it('moving from the last stay it left, with when it left', async () => {
    const trail: Trail[] = [
      ...DAY_TRAIL,
      { at: NOW - 3 * 60_000, lat: OFFICE.lat + 0.01, lon: OFFICE.lon },
    ]
    const { service } = harness(trail)
    const movement = await service.getMovement({ deviceId: 7, caller: owner })
    expect(movement).toMatchObject({ state: 'moving', sinceMs: NOW - 3 * 60_000 })
    if (movement.state === 'moving') {
      expect(movement.fromStay).toMatchObject({ startMs: NOW - 6 * HOUR, addressState: 'found' })
    }
  })

  it('unknown when the history holds no fix', async () => {
    const { service } = harness([])
    expect(await service.getMovement({ deviceId: 7, caller: owner })).toEqual({ state: 'unknown' })
  })
})
