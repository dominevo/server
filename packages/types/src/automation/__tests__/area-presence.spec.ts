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
const snapshot = (...zones: ReturnType<typeof zone>[]) => ({ ts: 5, zones })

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
const occupied = (at: number): AreaReading => ({ kind: 'occupied', ts: at })
const empty = (at: number): AreaReading => ({ kind: 'empty', ts: at })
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
    r.says.set(1, () => ({ kind: 'occupied', ts: 42 }))
    r.areas.watch(LAMP, [GATE], 2 * MIN)
    await r.advance(AREA_UNREAD_LIMIT_MS - MIN)
    expect(r.ended).toEqual([])
    await r.advance(2 * MIN)
    expect(r.ended.map((e) => e.why)).toEqual(['unknown'])
  })

  it('an "empty" from before what started it says nothing about it', async () => {
    const r = rig()
    r.says.set(1, () => ({ kind: 'empty', ts: 1_000_000 - 10 * MIN }))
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
})
