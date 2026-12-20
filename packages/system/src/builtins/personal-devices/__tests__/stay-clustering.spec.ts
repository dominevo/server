import { describe, expect, it } from 'vitest'
import {
  clusterStays,
  fixesFromSeries,
  STAY_MIN_HOLD_MS,
  type StayWindow,
  type TrailFix,
} from '../stays/stay-clustering.js'

const MIN = 60_000
const HOUR = 60 * MIN
const T0 = 1_800_000_000_000
const HOME = { lat: 45.0, lon: 9.0 }
/** One degree of latitude is about 111 km: 0.001 is about 111 m. */
const DEG_PER_100M = 0.0009

function fix(atMs: number, lat: number, lon: number, accuracyM: number | null = null): TrailFix {
  return { atMs, lat, lon, accuracyM }
}

function window(sinceMs: number, untilMs: number, nowMs: number = untilMs): StayWindow {
  return { sinceMs, untilMs, nowMs }
}

describe('clusterStays', () => {
  it('a walk is not a stay: the centre keeps moving out of reach', () => {
    const walk: TrailFix[] = []
    for (let i = 0; i <= 40; i++) walk.push(fix(T0 + i * 15_000, HOME.lat + i * 0.0002, HOME.lon))
    expect(clusterStays(walk, null, window(T0, T0 + 11 * MIN))).toEqual([])
  })

  it('a drive is not a stay', () => {
    const drive: TrailFix[] = []
    for (let i = 0; i <= 120; i++) drive.push(fix(T0 + i * 5_000, HOME.lat + i * 0.0002, HOME.lon))
    expect(clusterStays(drive, null, window(T0, T0 + 11 * MIN))).toEqual([])
  })

  it('a single fix held overnight is one stay that ends at the next fix', () => {
    const night = [
      fix(T0, HOME.lat, HOME.lon),
      fix(T0 + 9 * HOUR, HOME.lat + 10 * DEG_PER_100M, HOME.lon),
    ]
    const stays = clusterStays(
      night,
      null,
      window(T0 - HOUR, T0 + 9 * HOUR + 2 * MIN, T0 + 20 * HOUR),
    )
    expect(stays).toHaveLength(1)
    expect(stays[0]).toMatchObject({
      startMs: T0,
      endMs: T0 + 9 * HOUR,
      fixCount: 1,
      startsBeforeWindow: false,
    })
  })

  it('a gap in fixes does not end a stay when the next fix is still inside it', () => {
    const sparse = [
      fix(T0, HOME.lat, HOME.lon),
      fix(T0 + 3 * HOUR, HOME.lat + 0.4 * DEG_PER_100M, HOME.lon),
      fix(T0 + 3 * HOUR + MIN, HOME.lat + 10 * DEG_PER_100M, HOME.lon),
    ]
    const stays = clusterStays(sparse, null, window(T0, T0 + 3 * HOUR + 3 * MIN, T0 + 5 * HOUR))
    expect(stays).toHaveLength(1)
    expect(stays[0]).toMatchObject({ startMs: T0, endMs: T0 + 3 * HOUR + MIN, fixCount: 2 })
  })

  it('holds under five minutes is not a stay, five minutes is', () => {
    const away = fix(0, HOME.lat + 10 * DEG_PER_100M, HOME.lon)
    const short = [fix(T0, HOME.lat, HOME.lon), { ...away, atMs: T0 + STAY_MIN_HOLD_MS - 1 }]
    const exact = [fix(T0, HOME.lat, HOME.lon), { ...away, atMs: T0 + STAY_MIN_HOLD_MS }]
    const range = window(T0, T0 + STAY_MIN_HOLD_MS + MIN, T0 + 2 * HOUR)
    expect(clusterStays(short, null, range)).toEqual([])
    expect(clusterStays(exact, null, range)).toHaveLength(1)
  })

  it('a stay that began before the window is clipped to it and flagged', () => {
    const since = T0
    const held = fix(T0 - 5 * HOUR, HOME.lat, HOME.lon)
    const leaves = fix(T0 + 2 * HOUR, HOME.lat + 10 * DEG_PER_100M, HOME.lon)
    const stays = clusterStays(
      [leaves],
      held,
      window(since, since + 2 * HOUR + 2 * MIN, since + 9 * HOUR),
    )
    expect(stays).toHaveLength(1)
    expect(stays[0]).toMatchObject({
      startMs: since,
      endMs: T0 + 2 * HOUR,
      startsBeforeWindow: true,
    })
  })

  it('the last stay is ongoing when the window reaches now, clipped to the window otherwise', () => {
    const arrive = [fix(T0, HOME.lat, HOME.lon)]
    const now = clusterStays(arrive, null, window(T0 - HOUR, T0 + 2 * HOUR, T0 + 2 * HOUR))
    expect(now[0]?.endMs).toBeNull()
    expect(now[0]?.endsAfterWindow).toBe(false)
    const past = clusterStays(arrive, null, window(T0 - HOUR, T0 + 2 * HOUR, T0 + 9 * HOUR))
    expect(past[0]?.endMs).toBe(T0 + 2 * HOUR)
    expect(past[0]?.endsAfterWindow).toBe(true)
  })

  it('a poor fix accuracy widens the radius, and a good one does not narrow it', () => {
    const far = HOME.lat + 1.5 * DEG_PER_100M // about 150 m
    const loose = [fix(T0, HOME.lat, HOME.lon), fix(T0 + HOUR, far, HOME.lon, 200)]
    const tight = [fix(T0, HOME.lat, HOME.lon), fix(T0 + HOUR, far, HOME.lon, 5)]
    const range = window(T0, T0 + HOUR + 2 * MIN, T0 + 3 * HOUR)
    const joined = clusterStays(loose, null, range)
    expect(joined).toHaveLength(1)
    expect(joined[0]?.fixCount).toBe(2)
    expect(clusterStays(tight, null, range)).toEqual([
      expect.objectContaining({ startMs: T0, fixCount: 1 }),
    ])
  })

  it('one stray fix between two visits of one place does not split the stay', () => {
    const trail = [
      fix(T0, HOME.lat, HOME.lon),
      fix(T0 + HOUR, HOME.lat + 5 * DEG_PER_100M, HOME.lon),
      fix(T0 + HOUR + 30_000, HOME.lat, HOME.lon),
    ]
    const stays = clusterStays(trail, null, window(T0, T0 + 2 * HOUR, T0 + 3 * HOUR))
    expect(stays).toHaveLength(1)
    expect(stays[0]).toMatchObject({ startMs: T0, fixCount: 2 })
  })

  it('two places an hour apart are two stays', () => {
    const trail = [
      fix(T0, HOME.lat, HOME.lon),
      fix(T0 + HOUR, HOME.lat + 50 * DEG_PER_100M, HOME.lon),
    ]
    const stays = clusterStays(trail, null, window(T0, T0 + 3 * HOUR, T0 + 3 * HOUR))
    expect(stays.map((stay) => [stay.startMs, stay.endMs])).toEqual([
      [T0, T0 + HOUR],
      [T0 + HOUR, null],
    ])
  })

  it('no fix and no held fix is no stay', () => {
    expect(clusterStays([], null, window(T0, T0 + HOUR))).toEqual([])
  })
})

describe('fixesFromSeries', () => {
  it('step-holds each coordinate to the union of their change times', () => {
    const fixes = fixesFromSeries(
      [
        { atMs: 10, value: 1 },
        { atMs: 30, value: 2 },
      ],
      [{ atMs: 20, value: 5 }],
      null,
      null,
    )
    expect(fixes.map((f) => [f.atMs, f.lat, f.lon])).toEqual([
      [20, 1, 5],
      [30, 2, 5],
    ])
  })

  it('starts from the value held into the window', () => {
    const fixes = fixesFromSeries([{ atMs: 10, value: 3 }], [], 1, 7)
    expect(fixes).toEqual([{ atMs: 10, lat: 3, lon: 7, accuracyM: null }])
  })
})
