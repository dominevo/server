/**
 * The saved stays (D1250) over the REAL records engine. The history is a stand-in that answers
 * like the real one: change-only points, the value held into the window, a cut to the newest.
 * Every coordinate and address is invented.
 */
import type { CapCaller, GeocoderReverseResult, Place } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { personalDeviceStayRecordKinds } from '../stays/stay-record-kinds.js'
import {
  STAY_ADDRESS_GIVE_UP_MS,
  STAY_FIRST_RUN_MS,
  STAY_RUN_DELAY_MS,
  StayRecorder,
} from '../stays/stay-recorder.js'
import { StayService } from '../stays/stay-service.js'
import { StayStore } from '../stays/stay-store.js'
import { type CoordinateRead, STAY_LATITUDE_KEY } from '../stays/stay-trail.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const T0 = 1_800_000_000_000
const PHONE = 7
const OTHER = 8
const owner: CapCaller = { userId: 'alice', isAdmin: false }

interface Fix {
  readonly at: number
  readonly lat: number
  readonly lon: number
}
const A = { lat: 10, lon: 20 }
const B = { lat: 10.1, lon: 20.1 }
const C = { lat: 10.2, lon: 20.2 }
const ROAD = { lat: 10.05, lon: 20.05 }
const HOME: Place = { id: 'home', name: 'Home', latitude: 10, longitude: 20, radiusM: 150 }

async function world() {
  const records = await makeRecordsAccessForOwner('provider-personal-devices')
  await records.declare(personalDeviceStayRecordKinds)
  const store = new StayStore(records)
  const trails = new Map<number, Fix[]>()
  const state = {
    now: T0,
    history: 'ok' as 'ok' | 'down',
    maxPoints: 5000,
    language: 'en',
    owner: 'alice',
    ownerSince: null as number | null,
    places: [HOME] as Place[] | null,
    reverse: (lat: number, locale: string): GeocoderReverseResult => ({
      state: 'found',
      address: { displayName: `${locale} street ${lat.toFixed(1)}` },
    }),
  }
  const lookups: string[] = []
  const lines: { level: string; message: string; extras: unknown }[] = []
  const log =
    (level: string) =>
    (message: string, extras?: unknown): void => {
      lines.push({ level, message, extras })
    }
  const logger = {
    debug: log('debug'),
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    child: vi.fn(),
    withTags: vi.fn(),
  }
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = []
  const ports = {
    logger,
    now: () => state.now,
    readCoordinate: async (
      deviceId: number,
      key: string,
      from: number,
      to: number,
    ): Promise<CoordinateRead> => {
      if (state.history === 'down') throw new Error('history down')
      const all = (trails.get(deviceId) ?? []).map((fix) => ({
        atMs: fix.at,
        value: key === STAY_LATITUDE_KEY ? fix.lat : fix.lon,
      }))
      const inside = all.filter((p) => p.atMs >= from && p.atMs <= to)
      const held = all.filter((p) => p.atMs < from).at(-1)
      return {
        held: held?.value ?? null,
        heldAtMs: held?.atMs ?? null,
        points: inside.slice(-state.maxPoints),
        truncated: inside.length > state.maxPoints,
      }
    },
    places: async () => {
      if (state.places === null) throw new Error('places down')
      return state.places
    },
    reverse: async (_id: number, lat: number, _lon: number, locale: string) => {
      lookups.push(`${locale}:${lat.toFixed(1)}`)
      return state.reverse(lat, locale)
    },
  }
  const newRecorder = () =>
    new StayRecorder({
      ...ports,
      store,
      language: async () => state.language,
      devices: () => [...trails.keys()],
      schedule: (ms, run) => {
        const timer = { ms, run, cancelled: false }
        timers.push(timer)
        return () => {
          timer.cancelled = true
        }
      },
    })
  const recorder = newRecorder()
  const service = new StayService({
    ...ports,
    saved: store,
    ownerOf: async (id) => (id === PHONE || id === OTHER ? state.owner : null),
    ownerSinceOf: async () => state.ownerSince,
  })
  const rows = (deviceId = PHONE) => store.overlapping(deviceId, 0, state.now + DAY)
  const list = (sinceMs: number, untilMs = state.now, locale = 'en', caller = owner) =>
    service.listStays({ deviceId: PHONE, sinceMs, untilMs, locale, caller })
  return {
    records,
    store,
    trails,
    state,
    lookups,
    lines,
    timers,
    recorder,
    newRecorder,
    service,
    rows,
    list,
  }
}

/** 30 minutes at A, a drive, an hour at B, then C until now: a batch six hours old. */
const oldBatch = (): Fix[] => [
  { at: T0 - 6 * HOUR, ...A },
  { at: T0 - 5.5 * HOUR, ...ROAD },
  { at: T0 - 5.5 * HOUR + MINUTE, ...B },
  { at: T0 - 4 * HOUR, ...C },
]
const spans = (stays: readonly { startMs: number; endMs?: number | null }[]) =>
  stays.map((s) => [s.startMs, s.endMs])
const rowSpans = (rows: Awaited<ReturnType<StayStore['overlapping']>>) =>
  rows.map((r) => [r.startMs, r.body.endMs])

describe('the stay recorder', () => {
  it('saves each closed stay of a batch hours old at its own times, with its address and places', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const rows = await w.rows()
    expect(rowSpans(rows)).toEqual([
      [T0 - 6 * HOUR, T0 - 5.5 * HOUR],
      [T0 - 5.5 * HOUR + MINUTE, T0 - 4 * HOUR],
    ])
    expect(rows[0]?.body).toMatchObject({
      placeIds: ['home'],
      addressState: 'found',
      addressWork: 'done',
      address: { displayName: 'en street 10.0' },
      addressLanguage: 'en',
    })
  })

  it('the same batch twice adds nothing and asks for no address again', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const before = await w.rows()
    const asked = w.lookups.length
    w.state.now += MINUTE
    await w.recorder.run(PHONE)
    expect(await w.rows()).toEqual(before)
    expect(w.lookups).toHaveLength(asked)
  })

  it('two stays a later fix joins become one row, and the address stays', async () => {
    const w = await world()
    const start = T0 - 2 * HOUR
    const trail = [
      { at: start, ...A },
      { at: start + 30 * MINUTE, ...ROAD },
    ]
    w.state.now = start + 31 * MINUTE
    w.trails.set(PHONE, trail)
    await w.recorder.run(PHONE)
    expect(rowSpans(await w.rows())).toEqual([[start, start + 30 * MINUTE]])
    // Back at A two minutes later, still there: the stay goes on and is shown once, open.
    trail.push({ at: start + 32 * MINUTE, ...A })
    w.state.now = start + 60 * MINUTE
    await w.recorder.run(PHONE)
    expect(spans((await w.list(start - HOUR)).stays)).toEqual([[start, null]])
    // It leaves for good: one row, with the real end.
    trail.push({ at: start + 90 * MINUTE, ...B })
    w.state.now = T0
    await w.recorder.run(PHONE)
    const rows = await w.rows()
    expect(rowSpans(rows)).toEqual([[start, start + 90 * MINUTE]])
    expect(rows[0]?.body.addressState).toBe('found')
    expect(w.lookups).toEqual(['en:10.0'])
  })

  it('a geocoder that fails leaves the row waiting, and the hourly pass fills it', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    const answers = w.state.reverse
    w.state.reverse = () => ({ state: 'failed' })
    await w.recorder.run(PHONE)
    expect((await w.rows()).map((r) => [r.body.addressState, r.body.address])).toEqual([
      ['failed', undefined],
      ['failed', undefined],
    ])
    w.state.reverse = answers
    await w.recorder.pass()
    expect((await w.rows()).map((r) => r.body.addressState)).toEqual(['found', 'found'])
  })

  it('stops asking after seven days and says so once', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.state.reverse = () => ({ state: 'failed' })
    await w.recorder.run(PHONE)
    w.state.now += STAY_ADDRESS_GIVE_UP_MS + MINUTE
    const asked = w.lookups.length
    await w.recorder.pass()
    await w.recorder.pass()
    expect(w.lookups).toHaveLength(asked)
    expect(w.lines.filter((l) => l.message.includes('left without an address'))).toHaveLength(1)
    expect(await w.rows()).toHaveLength(2)
  })

  it.each([
    'down',
    'cut',
  ] as const)('a history that is %s replaces nothing, says so, and the next pass saves the stays', async (how) => {
    const w = await world()
    const trail = oldBatch()
    w.trails.set(PHONE, trail)
    await w.recorder.run(PHONE)
    const before = await w.rows()
    trail.push({ at: T0 + HOUR, ...ROAD }, { at: T0 + HOUR + MINUTE, ...A })
    w.state.now = T0 + 2 * HOUR
    if (how === 'down') w.state.history = 'down'
    else w.state.maxPoints = 0
    await w.recorder.run(PHONE)
    expect(await w.rows()).toEqual(before)
    expect(w.lines.some((l) => l.level === 'warn' && l.message.includes('not saved'))).toBe(true)
    w.state.history = 'ok'
    w.state.maxPoints = 5000
    await w.recorder.pass()
    expect(await w.rows()).toHaveLength(3)
  })

  it('a trail cut only because it is long is read in pieces', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.state.maxPoints = 2
    await w.recorder.run(PHONE)
    expect(await w.rows()).toHaveLength(2)
  })

  it('a saved stay whose start the history no longer has stands as it is', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const before = await w.rows()
    w.trails.set(PHONE, [
      { at: T0 - 4 * HOUR, ...C },
      { at: T0 - HOUR, ...ROAD },
    ])
    await w.recorder.run(PHONE)
    const rows = await w.rows()
    expect(rows.slice(0, 2)).toEqual(before)
    expect(rowSpans(rows.slice(2))).toEqual([[T0 - 4 * HOUR, T0 - HOUR]])
  })

  it('waits for the history to write the trail, and a report meanwhile asks for one more run', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.recorder.trailRecorded(PHONE)
    w.recorder.trailRecorded(PHONE)
    // The history writes its buffer every ten seconds.
    expect(STAY_RUN_DELAY_MS).toBeGreaterThan(10_000)
    expect(w.timers.map((t) => t.ms)).toEqual([STAY_RUN_DELAY_MS])
    expect(await w.rows()).toEqual([])
    w.timers[0]?.run()
    await vi.waitFor(() => expect(w.timers).toHaveLength(2))
    expect(await w.rows()).toHaveLength(2)
    w.timers[1]?.run()
    await vi.waitFor(() => expect(w.lookups).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(w.timers).toHaveLength(2)
  })

  it('a removed device loses its rows, and a run still waiting writes none', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.trails.set(OTHER, oldBatch())
    await w.recorder.run(PHONE)
    await w.recorder.run(OTHER)
    w.recorder.trailRecorded(PHONE)
    expect(await w.recorder.removeDevice(PHONE)).toBe(2)
    expect(w.timers[0]?.cancelled).toBe(true)
    await w.recorder.run(PHONE)
    expect(await w.rows(PHONE)).toEqual([])
    expect(await w.rows(OTHER)).toHaveLength(2)
  })

  it('the rows of a duplicate record move to the survivor, once, with their address', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const own = await w.rows(PHONE)
    expect(await w.recorder.moveTo(PHONE, OTHER, true, null)).toBe('repointed')
    expect(await w.rows(PHONE)).toEqual(own)
    expect(await w.recorder.moveTo(PHONE, OTHER, false, null)).toBe('repointed')
    expect(await w.rows(PHONE)).toEqual([])
    expect((await w.rows(OTHER)).map((r) => [r.startMs, r.body])).toEqual(
      own.map((r) => [r.startMs, { ...r.body, origin: 'moved', movedTo: OTHER }]),
    )
    expect(await w.recorder.moveTo(PHONE, OTHER, false, null)).toBe('none')
  })

  it.each([
    'failed',
    'off',
  ] as const)('a run asks only the stays never asked: one that is %s waits for the hourly pass', async (state) => {
    const w = await world()
    w.trails.set(PHONE, [
      { at: T0 - 6 * HOUR, ...A },
      { at: T0 - 5 * HOUR, ...ROAD },
    ])
    w.state.reverse = () => ({ state })
    await w.recorder.run(PHONE)
    expect(w.lookups).toEqual(['en:10.0'])
    for (let i = 0; i < 5; i += 1) await w.recorder.run(PHONE)
    expect(w.lookups).toHaveLength(1)
    await w.recorder.pass()
    expect(w.lookups).toHaveLength(2)
  })

  /** Five closed stays of ten minutes, each at its own place. */
  const fiveStays = (): Fix[] =>
    Array.from({ length: 6 }, (_, i) => ({ at: T0 - (60 - i * 10) * MINUTE, lat: 30 + i, lon: 5 }))

  it('three failures in a row pause the lookups; the rest are asked by the next pass', async () => {
    const w = await world()
    w.trails.set(PHONE, fiveStays())
    w.state.reverse = () => ({ state: 'failed' })
    await w.recorder.run(PHONE)
    expect(w.lookups).toEqual(['en:30.0', 'en:31.0', 'en:32.0'])
    w.lookups.length = 0
    await w.recorder.pass()
    expect(w.lookups).toEqual(['en:33.0', 'en:34.0', 'en:30.0'])
  })

  it('a geocoder that is off is asked once, not once per stay', async () => {
    const w = await world()
    w.trails.set(PHONE, fiveStays())
    w.state.reverse = () => ({ state: 'off' })
    await w.recorder.run(PHONE)
    expect(await w.rows()).toHaveLength(5)
    expect(w.lookups).toEqual(['en:30.0'])
  })

  it('the first pass takes every device, the later ones only those that may have missed a trail', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.trails.set(OTHER, oldBatch())
    await w.recorder.pass()
    expect(await w.rows(PHONE)).toHaveLength(2)
    expect(await w.rows(OTHER)).toHaveLength(2)
    w.state.now = T0 + 2 * HOUR
    for (const id of [PHONE, OTHER]) w.trails.get(id)?.push({ at: T0 + HOUR, ...ROAD })
    await w.recorder.pass()
    expect(await w.rows(PHONE)).toHaveLength(2)
    // The report of one: its timer never fired, and the pass computes it all the same.
    w.recorder.trailRecorded(PHONE)
    await w.recorder.pass()
    expect(await w.rows(PHONE)).toHaveLength(3)
    expect(await w.rows(OTHER)).toHaveLength(2)
  })

  it.each([
    'down',
    'cut',
  ] as const)('a run over a history that is %s is computed again by a pass that is not the first', async (how) => {
    const w = await world()
    await w.recorder.pass()
    w.trails.set(PHONE, oldBatch())
    if (how === 'down') w.state.history = 'down'
    else w.state.maxPoints = 0
    await w.recorder.run(PHONE)
    w.state.history = 'ok'
    w.state.maxPoints = 5000
    expect(await w.rows()).toEqual([])
    await w.recorder.pass()
    expect(await w.rows()).toHaveLength(2)
  })

  it('an address that arrives for a row rewritten meanwhile is not written on it', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch().slice(0, 2))
    w.state.now = T0 - 5 * HOUR
    await w.recorder.run(PHONE)
    const [row] = await w.rows()
    if (row === undefined) throw new Error('no row')
    await w.store.rewrite(PHONE, [], [{ startMs: row.startMs, body: { ...row.body, ...B } }])
    await expect(w.store.setAddress(row, { addressState: 'none' })).rejects.toThrow()
    expect((await w.rows())[0]?.body).toMatchObject({ ...B, addressState: 'found' })
  })

  it('a saved stay is kept 365 days from its start', () => {
    expect(personalDeviceStayRecordKinds.stays.declaration.retention).toEqual({
      ttlMs: 365 * DAY,
      from: 'at',
    })
  })

  it('logs no coordinate and no address', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    await w.list(T0 - DAY)
    const text = JSON.stringify(w.lines)
    expect(w.lines.length).toBeGreaterThan(0)
    expect(text).not.toMatch(/street|10\.1|20\.1/)
    for (const line of w.lines) expect(line.extras).toMatchObject({ tags: { deviceId: PHONE } })
  })
})

describe('reading the saved stays', () => {
  it('gives the saved stays with their address, without the geocoder, plus the open one', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    w.lookups.length = 0
    const { stays } = await w.list(T0 - DAY)
    expect(spans(stays)).toEqual([
      [T0 - 6 * HOUR, T0 - 5.5 * HOUR],
      [T0 - 5.5 * HOUR + MINUTE, T0 - 4 * HOUR],
      [T0 - 4 * HOUR, null],
    ])
    expect(stays[0]?.address?.displayName).toBe('en street 10.0')
    expect(w.lookups).toEqual(['en:10.2'])
  })

  it('answers the same as the trail alone, for any window', async () => {
    const saved = await world()
    const plain = await world()
    const trail = [{ at: T0 - 12 * DAY, ...C }, { at: T0 - 9 * DAY, ...A }, ...oldBatch()]
    saved.trails.set(PHONE, trail)
    plain.trails.set(PHONE, trail)
    await saved.recorder.run(PHONE)
    expect((await saved.rows()).length).toBeGreaterThan(0)
    for (const [since, until] of [
      [T0 - 20 * DAY, T0],
      [T0 - 8 * DAY, T0],
      [T0 - 5 * HOUR, T0],
      [T0 - 20 * DAY, T0 - 8 * DAY],
      [T0 - 20 * DAY, T0 - 5 * HOUR],
      [T0 - 5.8 * HOUR, T0 - 5.6 * HOUR],
      [T0 - 3 * HOUR, T0 - HOUR],
    ] as const) {
      const strip = (r: Awaited<ReturnType<typeof saved.list>>) =>
        r.stays.map(({ startMs, endMs, lat, placeIds, startsBeforeWindow, endsAfterWindow }) => ({
          startMs,
          endMs,
          lat,
          placeIds,
          startsBeforeWindow,
          endsAfterWindow,
        }))
      expect(strip(await saved.list(since, until)), `${since - T0}..${until - T0}`).toEqual(
        strip(await plain.list(since, until)),
      )
    }
  })

  it('asks for another language, and serves the saved address when nobody answers', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const italian = await w.list(T0 - DAY, T0, 'it')
    expect(italian.stays[0]?.address?.displayName).toBe('it street 10.0')
    w.state.reverse = () => ({ state: 'failed' })
    const fallback = await w.list(T0 - DAY, T0, 'it')
    expect(fallback.stays[0]).toMatchObject({
      addressState: 'found',
      address: { displayName: 'en street 10.0' },
    })
    expect(fallback.stays[2]).toMatchObject({ addressState: 'failed' })
  })

  it('getMovement reads the stay it left from the saved rows', async () => {
    const w = await world()
    w.trails.set(PHONE, [
      { at: T0 - 6 * HOUR, ...A },
      { at: T0 - 2 * MINUTE, ...ROAD },
    ])
    await w.recorder.run(PHONE)
    w.lookups.length = 0
    const movement = await w.service.getMovement({ deviceId: PHONE, locale: 'en', caller: owner })
    expect(movement).toMatchObject({
      state: 'moving',
      sinceMs: T0 - 2 * MINUTE,
      fromStay: { startMs: T0 - 6 * HOUR, address: { displayName: 'en street 10.0' } },
    })
    expect(w.lookups).toEqual([])
  })

  it('refuses someone who does not own the phone, saved stays or not', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const bob: CapCaller = { userId: 'bob', isAdmin: false }
    await expect(w.list(T0 - DAY, T0, 'en', bob)).rejects.toThrow()
    await expect(
      w.list(T0 - DAY, T0, 'en', { userId: 'root', isAdmin: true }),
    ).resolves.toMatchObject({ truncated: false })
  })
})

describe('two records of one phone become one', () => {
  it('a stay both hold stays the one of the survivor', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.trails.set(OTHER, oldBatch())
    await w.recorder.run(OTHER)
    const kept = await w.rows(OTHER)
    w.state.language = 'it'
    await w.recorder.run(PHONE)
    expect(await w.recorder.moveTo(PHONE, OTHER, false, null)).toBe('merged')
    expect(await w.rows(OTHER)).toEqual(kept)
    expect(await w.rows(PHONE)).toEqual([])
  })

  it('a stay both hold is shown once, also before the survivor has saved its own', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    await w.recorder.moveTo(PHONE, OTHER, false, null)
    w.trails.set(OTHER, oldBatch())
    const { stays } = await w.service.listStays({
      deviceId: OTHER,
      sinceMs: T0 - DAY,
      untilMs: T0,
      locale: 'en',
      caller: owner,
    })
    expect(stays.map((stay) => stay.startMs)).toEqual([
      T0 - 6 * HOUR,
      T0 - 5.5 * HOUR + MINUTE,
      T0 - 4 * HOUR,
    ])
  })

  it('a moved stay with a clipped start is never computed again from the trail of the survivor', async () => {
    const w = await world()
    // The duplicate was at A since before the first run could see, and left two days ago.
    w.trails.set(PHONE, [
      { at: T0 - 20 * DAY, ...A },
      { at: T0 - 2 * DAY, ...ROAD },
    ])
    await w.recorder.run(PHONE)
    const [moved] = await w.rows(PHONE)
    expect(moved?.body.startClipped).toBe(true)
    // The survivor has its own older position, and closes a stay of its own.
    w.trails.set(OTHER, [
      { at: T0 - 30 * DAY, ...C },
      { at: T0 - DAY, ...B },
      { at: T0 - HOUR, ...ROAD },
    ])
    await w.recorder.moveTo(PHONE, OTHER, false, null)
    w.state.now += MINUTE
    await w.recorder.run(OTHER)
    const spansNow = rowSpans(await w.rows(OTHER))
    expect(spansNow).toContainEqual([T0 - STAY_FIRST_RUN_MS, T0 - 2 * DAY])
    expect(spansNow).toContainEqual([T0 - DAY, T0 - HOUR])
  })

  it('an open stay of the survivor that began before the last moved row keeps its start', async () => {
    const w = await world()
    w.trails.set(PHONE, [
      { at: T0 - 3 * HOUR, ...B },
      { at: T0 - 2 * HOUR, ...ROAD },
    ])
    const own = [{ at: T0 - 5 * HOUR, ...A }]
    w.trails.set(OTHER, own)
    await w.recorder.run(PHONE)
    await w.recorder.moveTo(PHONE, OTHER, false, null)
    const list = async () =>
      spans(
        (
          await w.service.listStays({
            deviceId: OTHER,
            sinceMs: T0 - DAY,
            untilMs: w.state.now,
            locale: 'en',
            caller: owner,
          })
        ).stays,
      )
    expect(await list()).toEqual([
      [T0 - 5 * HOUR, null],
      [T0 - 3 * HOUR, T0 - 2 * HOUR],
    ])
    expect(
      await w.service.getMovement({ deviceId: OTHER, locale: 'en', caller: owner }),
    ).toMatchObject({ state: 'at-stay', stay: { startMs: T0 - 5 * HOUR } })
    own.push({ at: T0 + HOUR, ...ROAD })
    w.state.now = T0 + 2 * HOUR
    await w.recorder.run(OTHER)
    expect(rowSpans(await w.rows(OTHER))).toContainEqual([T0 - 5 * HOUR, T0 + HOUR])
    // A window that opens inside both shows both.
    expect(
      spans(
        (
          await w.service.listStays({
            deviceId: OTHER,
            sinceMs: T0 - 2.5 * HOUR,
            untilMs: T0,
            locale: 'en',
            caller: owner,
          })
        ).stays,
      ),
    ).toHaveLength(2)
  })

  it('closed stays not saved yet are saved before the move, and the duplicate stays empty after it', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    w.recorder.trailRecorded(PHONE)
    expect(await w.recorder.moveTo(PHONE, OTHER, true, null)).toBe('none')
    expect(await w.rows(PHONE)).toEqual([])
    expect(await w.recorder.moveTo(PHONE, OTHER, false, null)).toBe('repointed')
    expect(await w.rows(OTHER)).toHaveLength(2)
    // The merge asks again before it removes the duplicate: a run in between must add nothing.
    expect(w.timers[0]?.cancelled).toBe(true)
    await w.recorder.pass()
    expect(await w.recorder.moveTo(PHONE, OTHER, true, null)).toBe('none')
    // A duplicate that was kept and reports again is computed again.
    w.recorder.trailRecorded(PHONE)
    await w.recorder.run(PHONE)
    expect(await w.rows(PHONE)).toHaveLength(2)
  })

  it.each([
    'down',
    'cut',
  ] as const)('a history that is %s stops the move, and nothing is lost', async (how) => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    if (how === 'down') w.state.history = 'down'
    else w.state.maxPoints = 0
    await expect(w.recorder.moveTo(PHONE, OTHER, false, null)).rejects.toThrow()
    expect(await w.rows(OTHER)).toEqual([])
    w.state.history = 'ok'
    w.state.maxPoints = 5000
    expect(await w.recorder.moveTo(PHONE, OTHER, false, null)).toBe('repointed')
    expect(await w.rows(OTHER)).toHaveLength(2)
  })
})

describe('saved stays that do not answer', () => {
  it.each([
    'first',
    'last',
    'overlapping',
  ] as const)('%s fails: the trail alone answers', async (method) => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    const whole = spans((await w.list(T0 - DAY)).stays)
    vi.spyOn(w.store, method).mockRejectedValue(new Error('rows down'))
    expect(spans((await w.list(T0 - DAY)).stays)).toEqual(whole)
    expect(w.lines.some((l) => l.message.includes('the saved stays did not answer'))).toBe(true)
  })

  it('a history that fails is not taken for saved stays that failed', async () => {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    w.state.history = 'down'
    await expect(w.list(T0 - DAY)).rejects.toThrow('history down')
    expect(w.lines.some((l) => l.message.includes('the saved stays did not answer'))).toBe(false)
  })
})

describe('a phone that changed owner', () => {
  const bob: CapCaller = { userId: 'bob', isAdmin: false }
  const admin: CapCaller = { userId: 'root', isAdmin: true }
  const movement = (w: Awaited<ReturnType<typeof world>>, caller: CapCaller) =>
    w.service.getMovement({ deviceId: PHONE, locale: 'en', caller })

  /** Alice's day, saved, then the phone is Bob's from `ownerSince`. */
  async function handedOver() {
    const w = await world()
    w.trails.set(PHONE, oldBatch())
    await w.recorder.run(PHONE)
    w.state.owner = 'bob'
    w.state.ownerSince = T0 - HOUR
    return w
  }

  it('shows the new owner nothing from before, the place it was held at included', async () => {
    const w = await handedOver()
    expect(await w.list(T0 - DAY, T0, 'en', bob)).toEqual({ stays: [], truncated: false })
    // A window that opens after the change: the held position is still the old owner's.
    expect((await w.list(T0 - HOUR / 2, T0, 'en', bob)).stays).toEqual([])
    expect(await movement(w, bob)).toEqual({ state: 'unknown' })
  })

  it('shows the new owner their own stays, saved and open', async () => {
    const w = await handedOver()
    w.state.now = T0 + 3 * HOUR
    w.trails.get(PHONE)?.push({ at: T0, ...A }, { at: T0 + HOUR, ...B })
    await w.recorder.run(PHONE)
    expect(spans((await w.list(T0 - DAY, w.state.now, 'en', bob)).stays)).toEqual([
      [T0, T0 + HOUR],
      [T0 + HOUR, null],
    ])
    expect(await movement(w, bob)).toMatchObject({ state: 'at-stay' })
  })

  it('an administrator keeps reading everything, and nothing is deleted', async () => {
    const w = await handedOver()
    expect(spans((await w.list(T0 - DAY, T0, 'en', admin)).stays)).toEqual([
      [T0 - 6 * HOUR, T0 - 5.5 * HOUR],
      [T0 - 5.5 * HOUR + MINUTE, T0 - 4 * HOUR],
      [T0 - 4 * HOUR, null],
    ])
    expect(await movement(w, admin)).toMatchObject({ state: 'at-stay' })
  })

  it("a merge keeps the former owner's stays of the duplicate from the owner", async () => {
    const w = await world()
    w.trails.set(OTHER, oldBatch())
    w.state.owner = 'bob'
    await w.recorder.moveTo(OTHER, PHONE, false, T0 - 5 * HOUR)
    expect(await w.rows()).toHaveLength(2)
    expect((await w.list(T0 - DAY, T0, 'en', bob)).stays).toEqual([])
    expect((await w.list(T0 - DAY, T0, 'en', admin)).stays).toHaveLength(2)
  })
})

describe('a merge cut short by a restart', () => {
  it('does not save the last days of the duplicate twice, a clipped start included', async () => {
    const w = await world()
    // At A since long before the first run looks back: the start of the first row is clipped.
    w.trails.set(OTHER, [
      { at: T0 - 30 * DAY, ...A },
      { at: T0 - 5 * HOUR, ...B },
      { at: T0 - 3 * HOUR, ...C },
    ])
    await w.recorder.moveTo(OTHER, PHONE, false, null)
    const once = await w.rows()
    expect(once).toHaveLength(2)
    // The hub restarts before the duplicate is removed: a new recorder knows of no move.
    w.state.now = T0 + HOUR
    const restarted = w.newRecorder()
    await restarted.pass()
    expect((await w.rows(OTHER)).length).toBeGreaterThan(0)
    await restarted.moveTo(OTHER, PHONE, false, null)
    expect(await w.rows(OTHER)).toEqual([])
    expect(rowSpans(await w.rows())).toEqual(rowSpans(once))
  })

  it('a moved stay the duplicate prolonged meanwhile becomes one longer row', async () => {
    const w = await world()
    const body = (endMs: number) => ({
      endMs,
      ...A,
      fixCount: 1,
      startClipped: false,
      origin: 'own' as const,
      placeIds: [],
      addressState: 'none' as const,
      addressWork: 'done' as const,
      attempts: 1,
      savedAt: T0,
    })
    await w.store.rewrite(OTHER, [], [{ startMs: T0 - 5 * HOUR, body: body(T0 - 4 * HOUR) }])
    await w.store.moveTo(OTHER, PHONE, false, null)
    await w.store.rewrite(OTHER, [], [{ startMs: T0 - 4.5 * HOUR, body: body(T0 - 3 * HOUR) }])
    await w.store.moveTo(OTHER, PHONE, false, null)
    expect(rowSpans(await w.rows())).toEqual([[T0 - 5 * HOUR, T0 - 3 * HOUR]])
  })
})

describe('the moved rows are read by device', () => {
  it('asks only the rows of its own device', async () => {
    const w = await world()
    w.trails.set(OTHER, oldBatch())
    await w.recorder.moveTo(OTHER, PHONE, false, null)
    const seen: unknown[] = []
    const store = new StayStore({
      transact: (ops) => w.records.transact(ops),
      kind: (kind) => {
        const real = w.records.kind(kind)
        return new Proxy(real, {
          get: (target, key) => {
            const value: unknown = Reflect.get(target, key)
            if (key === 'query')
              return (query: Parameters<typeof real.query>[0]) => {
                seen.push(query.where)
                return real.query(query)
              }
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      },
    })
    expect(await store.overlapping(PHONE, T0 - 5 * HOUR, T0)).toHaveLength(1)
    expect(seen.filter((where) => where !== undefined)).toEqual([
      { movedTo: PHONE, endMs: { gt: T0 - 5 * HOUR } },
    ])
  })
})
