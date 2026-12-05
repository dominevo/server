import { type IScopedLogger, type LocationStatus, type Place, locationFix } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeFakeRecords } from '../../__tests__/fake-records.js'
import { orchestratorRecordKinds } from '../../record-kinds.js'
import { MembershipStore } from '../membership-store.js'
import { type PlaceEventPayload, PlacesEngine, locationUpdateOf } from '../places-engine.js'

const METERS_PER_DEGREE_LAT = 111_195

interface LogLine {
  readonly level: string
  readonly message: string
  readonly tags: Record<string, unknown>
}

function capturingLogger(lines: LogLine[]): IScopedLogger {
  const at =
    (level: string) =>
    (message: string, opts?: { tags?: Record<string, unknown> }): void => {
      lines.push({ level, message, tags: opts?.tags ?? {} })
    }
  const logger: IScopedLogger = {
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    debug: at('debug'),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const HOME: Place = { id: 'home', name: 'Home', latitude: 45, longitude: 9, radiusM: 150 }

function status(northM: number, fixAtMs: number, accuracy: number | null = 5): LocationStatus {
  return locationFix({
    latitude: 45 + northM / METERS_PER_DEGREE_LAT,
    longitude: 9,
    accuracy,
    fixAt: fixAtMs,
    now: fixAtMs,
  })
}

interface Emitted {
  readonly kind: string
  readonly payload: PlaceEventPayload
}

async function makeWorld(opts: { places?: Place[]; personal?: boolean } = {}) {
  const fake = makeFakeRecords()
  await fake.records.declare(orchestratorRecordKinds)
  const places: Place[] = opts.places ?? [HOME]
  const emitted: Emitted[] = []
  const presence: { deviceId: number; state: string }[] = []
  const lines: LogLine[] = []
  const build = () =>
    new PlacesEngine({
      listPlaces: async () => [...places],
      store: new MembershipStore(fake.records),
      emit: (kind, payload) => emitted.push({ kind, payload }),
      writePresence: async (deviceId, state) => {
        presence.push({ deviceId, state })
      },
      isPersonalDevice: async () => opts.personal ?? true,
      logger: capturingLogger(lines),
    })
  return { fake, places, emitted, presence, lines, build }
}

describe('PlacesEngine', () => {
  it('boot re-derivation emits nothing', async () => {
    const w = await makeWorld()
    const first = w.build()
    // A fresh engine, nothing known: the first fix inside only SEEDS.
    await first.onLocation(7, status(10, 1000))
    expect(w.emitted).toEqual([])
    expect((await first.getMembership(7)).placeIds).toEqual(['home'])

    // The hub restarts: the persisted membership says inside, the first fix says inside.
    const restarted = w.build()
    await restarted.onLocation(7, status(20, 2000))
    expect(w.emitted).toEqual([])
    expect((await restarted.getMembership(7)).placeIds).toEqual(['home'])

    // ... and a persisted `inside` against a first fix far away re-derives silently too.
    const again = w.build()
    await again.onLocation(7, status(5000, 3000))
    expect(w.emitted).toEqual([])
    expect((await again.getMembership(7)).placeIds).toEqual([])
    expect((await again.getMembership(7)).presence).toBe('not_home')
  })

  it('emits entered and left on real crossings after the seed', async () => {
    const w = await makeWorld()
    const engine = w.build()
    await engine.onLocation(7, status(5000, 1000))
    await engine.onLocation(7, status(10, 2000))
    await engine.onLocation(7, status(5000, 3000))
    expect(w.emitted).toEqual([
      {
        kind: 'place-entered',
        payload: { deviceId: 7, placeId: 'home', placeName: 'Home', fixAt: 2000 },
      },
      {
        kind: 'place-left',
        payload: { deviceId: 7, placeId: 'home', placeName: 'Home', fixAt: 3000 },
      },
    ])
    expect(w.presence.map((p) => p.state)).toEqual(['not_home', 'Home', 'not_home'])
  })

  it('place deleted while inside', async () => {
    const w = await makeWorld()
    const engine = w.build()
    await engine.start()
    await engine.onLocation(7, status(5000, 1000))
    await engine.onLocation(7, status(10, 2000))
    await engine.onLocation(8, status(5000, 1000))
    await engine.onLocation(8, status(10, 2000))
    w.emitted.length = 0
    w.presence.length = 0

    w.places.length = 0
    await engine.onPlacesChanged()

    expect(w.emitted.map((e) => [e.kind, e.payload.deviceId, e.payload.placeName])).toEqual([
      ['place-left', 7, 'Home'],
      ['place-left', 8, 'Home'],
    ])
    expect(w.presence.map((p) => p.state)).toEqual(['not_home', 'not_home'])
    expect((await engine.getMembership(7)).placeIds).toEqual([])
    expect((await engine.getMembership(7)).presence).toBe('not_home')
  })

  it('a stale or undecidable fix emits nothing and is logged with the device tag', async () => {
    const w = await makeWorld()
    const engine = w.build()
    await engine.onLocation(7, status(5000, 5000))
    await engine.onLocation(7, status(10, 1000)) // older than the decided fix
    await engine.onLocation(7, locationFix({ now: 6000 })) // no coordinates
    expect(w.emitted).toEqual([])
    const skipped = w.lines.filter((l) => l.message.includes('ignored'))
    expect(skipped.length).toBeGreaterThanOrEqual(2)
    for (const line of w.lines) expect(line.tags['deviceId']).toBe(7)
  })

  it('writes presence only for a personal device, events for every device', async () => {
    const w = await makeWorld({ personal: false })
    const engine = w.build()
    await engine.onLocation(9, status(5000, 1000))
    await engine.onLocation(9, status(10, 2000))
    expect(w.presence).toEqual([])
    expect(w.emitted.map((e) => e.kind)).toEqual(['place-entered'])
  })

  it('an unknown device has no membership', async () => {
    const w = await makeWorld()
    expect(await w.build().getMembership(404)).toEqual({
      placeIds: [],
      lastFixAt: null,
      presence: null,
    })
  })
})

describe('locationUpdateOf', () => {
  const lines: LogLine[] = []
  const logger = capturingLogger(lines)
  it('reads a location slice and ignores other caps', () => {
    const slice = status(10, 1000)
    expect(locationUpdateOf({ deviceId: 3, capName: 'location', slice }, logger)).toEqual({
      deviceId: 3,
      status: slice,
    })
    expect(locationUpdateOf({ deviceId: 3, capName: 'battery', slice }, logger)).toBeNull()
  })
  it('logs a location slice that does not parse', () => {
    lines.length = 0
    expect(
      locationUpdateOf({ deviceId: 3, capName: 'location', slice: { latitude: 'x' } }, logger),
    ).toBeNull()
    expect(lines[0]?.tags['deviceId']).toBe(3)
  })
})
