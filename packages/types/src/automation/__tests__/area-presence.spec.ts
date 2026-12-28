import { describe, expect, it } from 'vitest'
import {
  AREA_POLL_MS,
  AREA_UNREAD_LIMIT_MS,
  type AreaEnd,
  AreaPresence,
  type AreaReading,
  areaReadingOf,
  type WatchedArea,
} from '../area-presence.js'

const LAMP = 7
const MIN = 60_000
const GATE: WatchedArea = { deviceId: 1, zones: ['gate'], classes: ['person'] }
const YARD: WatchedArea = { deviceId: 2, zones: ['yard'], classes: ['person'] }

const zone = (zoneId: string, byClass: Record<string, number>) => ({
  zoneId,
  zoneName: zoneId,
  trackIds: [],
  totalObjects: Object.values(byClass).reduce((a, b) => a + b, 0),
  byClass,
  standing: 0,
  standingByClass: {},
})
const snapshot = (...zones: ReturnType<typeof zone>[]) => ({
  ts: 5,
  zones,
  frame: { totalObjects: 0, byClass: {}, standingObjects: 0, transientObjects: 0 },
})

describe('areaReadingOf', () => {
  it('counts only the wanted classes in the wanted areas, a kind of vehicle as a vehicle', () => {
    expect(areaReadingOf(GATE, snapshot(zone('gate', { person: 1 }))).kind).toBe('occupied')
    expect(areaReadingOf(GATE, snapshot(zone('gate', { car: 1, person: 0 }))).kind).toBe('empty')
    expect(areaReadingOf(GATE, snapshot(zone('gate', {}), zone('road', { person: 2 }))).kind).toBe(
      'empty',
    )
    const cars = { ...GATE, classes: ['vehicle'] }
    expect(areaReadingOf(cars, snapshot(zone('gate', { car: 1 }))).kind).toBe('occupied')
  })

  it('no snapshot, and a camera that has none of the areas any more, are unknown', () => {
    expect(areaReadingOf(GATE, null)).toEqual({ kind: 'unknown' })
    expect(areaReadingOf(GATE, undefined)).toEqual({ kind: 'unknown' })
    expect(areaReadingOf(GATE, snapshot(zone('road', {})))).toEqual({ kind: 'unknown' })
    const two = { ...GATE, zones: ['gate', 'gone'] }
    expect(areaReadingOf(two, snapshot(zone('gate', {}))).kind).toBe('empty')
  })
})

describe('a count that may have been rebuilt from the parked objects alone', () => {
  const parked = (lastConfirmedAt: number) => ({
    id: 'p',
    className: 'car',
    bbox: { x: 0, y: 0, w: 1, h: 1 },
    frameWidth: 10,
    frameHeight: 10,
    firstSeenAt: 0,
    becameStationaryAt: 0,
    lastConfirmedAt,
  })
  const of = (transientObjects: number, ...objects: ReturnType<typeof parked>[]) => {
    const { zones, frame } = snapshot(zone('gate', {}))
    return areaReadingOf(GATE, {
      ts: 5,
      zones,
      frame: { ...frame, totalObjects: 1 + transientObjects, standingObjects: 1, transientObjects },
      ...(objects.length === 0 ? {} : { stationaryObjects: objects }),
    })
  }

  it('is one that holds parked objects only, and is as old as the last look at them', () => {
    expect(of(0, parked(3), parked(5))).toEqual({ kind: 'empty', ts: 5, mayBeRebuilt: true })
    // a frame was read after them, or something moves, or nothing is parked: a frame made it
    expect(of(0, parked(3))).toEqual({ kind: 'empty', ts: 5, mayBeRebuilt: false })
    expect(of(1, parked(5))).toEqual({ kind: 'empty', ts: 5, mayBeRebuilt: false })
    expect(of(0)).toEqual({ kind: 'empty', ts: 5, mayBeRebuilt: false })
  })
})

/** One held lamp, a clock, and what each camera says now; `null`: the read fails. */
function rig() {
  let now = 1_000_000
  let next: { readonly at: number; readonly fn: () => void } | undefined
  const says = new Map<number, (at: number) => AreaReading | null>()
  const ended: { readonly at: number; readonly why: AreaEnd }[] = []
  const held = new Set([LAMP])
  const start = now
  const areas = new AreaPresence<number>({
    timers: {
      now: () => now,
      set: (fn, ms) => {
        next = { at: now + ms, fn }
        return 1
      },
      clear: () => {
        next = undefined
      },
    },
    read: async ({ deviceId }) => {
      const reading = says.get(deviceId)?.(now) ?? null
      if (reading === null) throw new Error('unreachable')
      return reading
    },
    held: (deviceId) => held.has(deviceId),
    end: (_deviceId, why) => void ended.push({ at: now - start, why }),
  })
  const advance = async (ms: number): Promise<void> => {
    const end = now + ms
    while (next !== undefined && next.at <= end) {
      const due = next
      next = undefined
      now = due.at
      due.fn()
      for (let i = 0; i < 20; i += 1) await Promise.resolve()
    }
    now = end
  }
  return { areas, says, ended, held, advance, idle: () => next === undefined }
}
const occupied = (at: number): AreaReading => ({ kind: 'occupied', ts: at, mayBeRebuilt: false })
const empty = (at: number): AreaReading => ({ kind: 'empty', ts: at, mayBeRebuilt: false })
const unknown = (): AreaReading => ({ kind: 'unknown' })

describe('AreaPresence', () => {
  it('waits while somebody is there, then the asked time from when it is empty', async () => {
    const r = rig()
    r.says.set(1, occupied)
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(60 * MIN)
    expect(r.ended).toEqual([])
    r.says.set(1, empty)
    await r.advance(2 * MIN)
    expect(r.ended).toEqual([])
    await r.advance(AREA_POLL_MS)
    expect(r.ended.map((e) => e.why)).toEqual(['empty'])
    // nothing is read once nothing is held
    expect(r.idle()).toBe(true)
  })

  it('somebody who comes back starts the wait again', async () => {
    const r = rig()
    r.says.set(1, empty)
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(1.5 * MIN)
    r.says.set(1, occupied)
    await r.advance(AREA_POLL_MS)
    r.says.set(1, empty)
    await r.advance(1.5 * MIN)
    expect(r.ended).toEqual([])
    await r.advance(MIN)
    expect(r.ended).toHaveLength(1)
  })

  it('unknown is not empty: the wait stands still, and ends at the bound', async () => {
    for (const lost of [unknown, () => null]) {
      const r = rig()
      r.says.set(1, empty)
      r.areas.watch(LAMP, [GATE], 2 * MIN)
      await r.advance(MIN)
      r.says.set(1, lost)
      await r.advance(AREA_UNREAD_LIMIT_MS - MIN)
      expect(r.ended).toEqual([])
      await r.advance(MIN)
      expect(r.ended.map((e) => e.why)).toEqual(['unknown'])
    }
  })

  it('a wait longer than the bound is waited in full', async () => {
    const r = rig()
    r.says.set(1, unknown)
    r.areas.watch(LAMP, [GATE], 45 * MIN)
    await r.advance(44 * MIN)
    expect(r.ended).toEqual([])
    await r.advance(2 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['unknown'])
  })

  it('a camera that stopped looking does not keep it on for ever', async () => {
    const r = rig()
    r.says.set(1, () => ({ kind: 'occupied', ts: 42, mayBeRebuilt: false }))
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(AREA_UNREAD_LIMIT_MS - MIN)
    expect(r.ended).toEqual([])
    await r.advance(2 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['unknown'])
  })

  it('an "empty" from before what started it says nothing about it', async () => {
    const r = rig()
    r.says.set(1, () => ({ kind: 'empty', ts: 1_000_000 - 10 * MIN, mayBeRebuilt: false }))
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(10 * MIN)
    expect(r.ended).toEqual([])
  })

  it('two cameras: it is empty only when both areas are', async () => {
    const r = rig()
    r.says.set(1, empty)
    r.says.set(2, occupied)
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    r.areas.watch(LAMP, [YARD], 2 * MIN)
    await r.advance(10 * MIN)
    expect(r.ended).toEqual([])
    r.says.set(2, empty)
    await r.advance(3 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['empty'])
  })

  it('a new trigger starts the wait again; a hold that ended is forgotten', async () => {
    const r = rig()
    r.says.set(1, empty)
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(1.5 * MIN)
    r.areas.watch(LAMP, [], 2 * MIN)
    await r.advance(1.5 * MIN)
    expect(r.ended).toEqual([])
    r.held.clear()
    await r.advance(5 * MIN)
    expect(r.ended).toEqual([])
    expect(r.areas.watching(LAMP)).toBe(false)
    expect(r.idle()).toBe(true)
  })

  it('the provider restarts while somebody is there: its first zero is not an empty area', async () => {
    const r = rig()
    r.says.set(1, occupied)
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(5 * MIN)
    r.says.set(1, () => null)
    await r.advance(AREA_POLL_MS * 2)
    // built from the parked car, newer than what was seen, and never written again
    const rebuiltAt = 1_000_000 + 5 * MIN + 1
    r.says.set(1, () => ({ kind: 'empty', ts: rebuiltAt, mayBeRebuilt: true }))
    await r.advance(10 * MIN)
    expect(r.ended).toEqual([])
    // frames are read again: the same parked car, confirmed by each of them
    r.says.set(1, (at) => ({ kind: 'empty', ts: at, mayBeRebuilt: true }))
    await r.advance(3 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['empty'])
  })

  it('a zero that may be rebuilt from the start is unknown, and ends at the bound', async () => {
    const r = rig()
    r.says.set(1, () => ({ kind: 'empty', ts: 1_000_000, mayBeRebuilt: true }))
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(AREA_UNREAD_LIMIT_MS - MIN)
    expect(r.ended).toEqual([])
    await r.advance(2 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['unknown'])
  })

  it('a camera that stops looking after the area was empty still ends the wait on time', async () => {
    const r = rig()
    r.says.set(1, occupied)
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(MIN)
    r.says.set(1, () => ({ kind: 'empty', ts: 1_000_000 + MIN + 1, mayBeRebuilt: true }))
    await r.advance(3 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['empty'])
  })
})
