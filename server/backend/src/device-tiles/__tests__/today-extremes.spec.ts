/**
 * Today's minimum and maximum (planning#1617) over a scripted history.
 *
 * Disarm: answer 0 or the current value for an empty day and the "too few" spec fails; use the UTC
 * day and the midnight specs fail; drop the kept answers, the shared read or the queue and the
 * "asked once" / "few at once" specs fail.
 */
import type {
  CapCaller,
  DeviceHistoryQueryPoint,
  DeviceHistoryQueryResult,
  IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  createTodayExtremes,
  type DayHistoryPort,
  TODAY_KEPT_MS,
  TODAY_PARALLEL,
  TODAY_RETRY_MS,
} from '../today-extremes.js'

const ROME = 'Europe/Rome'
/** 26 December, 00:30 in Rome: still the 25th in UTC. */
const HALF_PAST_MIDNIGHT = Date.UTC(2026, 11, 25, 23, 30)
const BOB: CapCaller = { userId: 'bob', isAdmin: false }
const NOON = Date.UTC(2026, 11, 26, 11, 0)
type Asked = Parameters<DayHistoryPort['query']>[0]

const point = (min: number, max: number, samples = 1): DeviceHistoryQueryPoint => ({
  t: NOON,
  samples,
  mean: null,
  twMean: null,
  min,
  max,
  last: max,
  delta: null,
  state: null,
  states: null,
})
const answer = (
  points: readonly DeviceHistoryQueryPoint[],
  truncated = false,
): DeviceHistoryQueryResult => ({
  resolution: 'raw',
  truncated,
  series: points.length === 0 ? [] : [{ scope: '', before: null, points, derivedFrom: null }],
})
/** A day entered with `value` in force: it was recorded yesterday, and only changes are stored. */
const heldInto = (
  value: number | null,
  points: readonly DeviceHistoryQueryPoint[],
): DeviceHistoryQueryResult => ({
  resolution: 'raw',
  truncated: false,
  series: [
    {
      scope: '',
      before: { t: Date.UTC(2026, 11, 25, 20, 0), value, state: null },
      points,
      derivedFrom: null,
    },
  ],
})

interface Limits {
  readonly readMs: number
  readonly answerMs: number
}

function setup(
  reply: (asked: Asked) => Promise<DeviceHistoryQueryResult>,
  { readMs, answerMs }: Limits = { readMs: 20, answerMs: 5_000 },
) {
  const state = { now: NOON }
  const asked: Asked[] = []
  const warned: unknown[] = []
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: (_message, extra) => void warned.push(extra?.tags),
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  const reader = createTodayExtremes({
    history: () => ({
      query: (input) => {
        asked.push(input)
        return reply(input)
      },
    }),
    timeZone: () => ROME,
    logger,
    now: () => state.now,
    readMs,
    answerMs,
  })
  const read = (current = 20, deviceId = 7, cap = 'temperature-sensor', path = 'temperature') =>
    reader.read(BOB, deviceId, cap, path, current)
  return { read, state, asked, warned }
}

describe("today's minimum and maximum", () => {
  it('answers the extremes of the day, and names the day and its zone', async () => {
    const { read, asked } = setup(async () => answer([point(18, 19), point(17.5, 22)]))
    expect(await read()).toEqual({ min: 17.5, max: 22, date: '2026-12-26', timeZone: ROME })
    expect(asked[0]).toMatchObject({
      deviceId: 7,
      key: 'cap:temperature-sensor.temperature',
      from: Date.UTC(2026, 11, 25, 23, 0),
      to: NOON,
      caller: BOB,
    })
  })

  it('the day is the one of the hub, not of UTC, and midnight starts a new one', async () => {
    const { read, state, asked } = setup(async () => answer([point(1, 2, 2)]))
    state.now = HALF_PAST_MIDNIGHT - 60 * 60_000
    expect((await read())?.date).toBe('2026-12-25')
    state.now = HALF_PAST_MIDNIGHT
    expect((await read())?.date).toBe('2026-12-26')
    // Yesterday's answer was younger than its bound, and was not served.
    expect(asked.map((a) => a.from)).toEqual([
      Date.UTC(2026, 11, 24, 23, 0),
      Date.UTC(2026, 11, 25, 23, 0),
    ])
  })

  it('the value of now is inside its own day, whatever the age of the answer', async () => {
    const { read } = setup(async () => answer([point(18, 22, 3)]))
    expect(await read(25)).toMatchObject({ min: 18, max: 25 })
    expect(await read(-3)).toMatchObject({ min: -3, max: 22 })
  })

  it('nothing recorded, one reading, or half a day is null, never 0', async () => {
    expect(await setup(async () => answer([])).read()).toBeNull()
    expect(await setup(async () => answer([point(20, 20)])).read()).toBeNull()
  })

  it('a day cut to its newest points is null, and the log says so for the device', async () => {
    const { read, warned } = setup(async () => answer([point(18, 22, 9)], true))
    expect(await read()).toBeNull()
    expect(warned).toEqual([{ deviceId: 7 }])
  })

  it('the value held across midnight is part of the day: only changes are stored', async () => {
    const day = async (result: DeviceHistoryQueryResult, current: number) =>
      setup(async () => result).read(current)
    // 25 until 08:00, then 20 and 19.
    expect(await day(heldInto(25, [point(20, 20), point(19, 19)]), 19)).toMatchObject({
      min: 19,
      max: 25,
    })
    // One change makes two values; no change at all is a day that stood still.
    expect(await day(heldInto(25, [point(20, 20)]), 20)).toMatchObject({ min: 20, max: 25 })
    expect(await day(heldInto(25, []), 25)).toMatchObject({ min: 25, max: 25 })
    // A held value nobody knows covers nothing.
    expect(await day(heldInto(null, [point(20, 20)]), 20)).toBeNull()
  })

  it('a place has no range, and the history is not asked where a device was', async () => {
    const { read, asked } = setup(async () => answer([point(44, 45, 9)]))
    expect(await read(44, 7, 'location', 'latitude')).toBeNull()
    expect(asked).toEqual([])
  })

  it('everybody who asks for the same value is served by one read, until it is old', async () => {
    const { read, state, asked } = setup(async () => answer([point(18, 22, 9)]))
    await Promise.all([read(), read(), read()])
    state.now += TODAY_KEPT_MS - 1
    await read()
    expect(asked).toHaveLength(1)
    state.now += 1
    await read()
    expect(asked).toHaveLength(2)
  })

  it('a history that fails or hangs is null, logged for the device, and left alone for a while', async () => {
    for (const reply of [
      async () => Promise.reject(new Error('starting')),
      () => new Promise<never>(() => undefined),
    ]) {
      const { read, state, asked, warned } = setup(reply)
      expect(await read()).toBeNull()
      expect(await read()).toBeNull()
      expect(asked).toHaveLength(1)
      expect(warned).toEqual([{ deviceId: 7 }])
      state.now += TODAY_RETRY_MS
      await read()
      expect(asked).toHaveLength(2)
    }
  })

  it('reads that hang give their turn back: the values behind them are still answered', async () => {
    const { read, asked } = setup((input) =>
      input.deviceId <= TODAY_PARALLEL
        ? new Promise<never>(() => undefined)
        : Promise.resolve(answer([point(18, 22, 9)])),
    )
    const all = await Promise.all(
      Array.from({ length: TODAY_PARALLEL + 3 }, (_, i) => read(20, i + 1)),
    )
    expect(all.map((day) => day?.max ?? null)).toEqual([null, null, null, null, 22, 22, 22])
    expect(asked).toHaveLength(TODAY_PARALLEL + 3)
  })

  it('a value whose turn did not come in time is no failure: no warning, and the next ask reads it', async () => {
    const release: (() => void)[] = []
    const { read, asked, warned } = setup(
      () => new Promise((resolve) => release.push(() => resolve(answer([point(18, 22, 9)])))),
      { readMs: 60_000, answerMs: 20 },
    )
    const ask = () =>
      Promise.all(Array.from({ length: TODAY_PARALLEL + 1 }, (_, i) => read(20, i + 1)))
    expect((await ask()).every((day) => day === null)).toBe(true)
    for (const answerNow of release.splice(0)) answerNow()
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The four that ran were kept for the next ask; the fifth, wanted by nobody, was not read.
    expect(asked.map((a) => a.deviceId)).toEqual([1, 2, 3, 4])
    const again = ask()
    await new Promise((resolve) => setTimeout(resolve, 0))
    for (const answerNow of release.splice(0)) answerNow()
    expect((await again).map((day) => day?.max)).toEqual([22, 22, 22, 22, 22])
    expect(asked.map((a) => a.deviceId)).toEqual([1, 2, 3, 4, 5])
    expect(warned).toEqual([])
  })

  it('few reads run at once, and all of them end', async () => {
    let running = 0
    let most = 0
    const { read, asked } = setup(async () => {
      running += 1
      most = Math.max(most, running)
      await Promise.resolve()
      running -= 1
      return answer([point(18, 22, 9)])
    })
    const all = await Promise.all(Array.from({ length: 32 }, (_, i) => read(20, i + 1)))
    expect(all.every((day) => day?.max === 22)).toBe(true)
    expect(asked).toHaveLength(32)
    expect(most).toBe(TODAY_PARALLEL)
  })
})
