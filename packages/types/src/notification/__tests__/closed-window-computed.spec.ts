/**
 * The computed search for the last closed window answers what walking back minute by minute did
 * (D1291). The walk lives only here, as the oracle.
 */
import { describe, expect, it } from 'vitest'
import type { NcSchedule } from '../../capabilities/notification-rules.cap.js'
import {
  findLastClosedWindow,
  type ClosedWindow,
  type FindClosedWindowInput,
} from '../closed-window.js'
import { isScheduleActive } from '../schedule.js'

const MIN = 60_000
const HOUR = 60 * MIN
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]

/** Whether each minute is active, remembered: the oracle asks for the same ones again and again. */
function minutesOf(schedule: NcSchedule): (atMs: number) => boolean {
  const known = new Map<number, boolean>()
  return (atMs) => {
    const held = known.get(atMs) ?? isScheduleActive(schedule, atMs)
    known.set(atMs, held)
    return held
  }
}

function walkedBack(
  { nowMs, lookbackMs }: FindClosedWindowInput,
  active: (atMs: number) => boolean,
): ClosedWindow | null {
  const floor = nowMs - lookbackMs
  let endMs: number | null = null
  for (let t = Math.floor(nowMs / MIN) * MIN; t - MIN >= floor; t -= MIN) {
    if (!active(t) && active(t - MIN)) {
      endMs = t
      break
    }
  }
  if (endMs === null) return null
  for (let t = endMs - MIN; t - MIN >= floor; t -= MIN) {
    if (!active(t - MIN)) return { startMs: t, endMs }
  }
  return null
}

type Windows = NcSchedule['windows']

const SCHEDULES: Readonly<Record<string, Omit<NcSchedule, 'timezone'>>> = {
  'a send time every day': { windows: [{ days: EVERY_DAY, startMinute: 1139, endMinute: 1140 }] },
  'a send time in the hour that changes': {
    windows: [{ days: EVERY_DAY, startMinute: 149, endMinute: 150 }],
  },
  'send times around midnight': {
    windows: [
      { days: EVERY_DAY, startMinute: 1439, endMinute: 0 },
      { days: EVERY_DAY, startMinute: 0, endMinute: 1 },
      { days: EVERY_DAY, startMinute: 29, endMinute: 30 },
    ],
  },
  'a night on some days': { windows: [{ days: [0, 3, 6], startMinute: 1320, endMinute: 150 }] },
  'a whole Sunday': { windows: [{ days: [0], startMinute: 0, endMinute: 1440 }] },
  'an evening to the end of the day': {
    windows: [{ days: [0, 1, 6], startMinute: 1200, endMinute: 1440 }],
  },
  'windows that overlap and touch': {
    windows: [
      { days: EVERY_DAY, startMinute: 60, endMinute: 170 },
      { days: EVERY_DAY, startMinute: 120, endMinute: 200 },
      { days: [0, 6], startMinute: 200, endMinute: 240 },
    ],
  },
  'outside a night': {
    windows: [{ days: EVERY_DAY, startMinute: 1380, endMinute: 135 }],
    invert: true,
  },
  'every day but a listed one': {
    windows: [{ days: [0], startMinute: 0, endMinute: 1440 }],
    invert: true,
  },
  'an empty window, inverted': {
    windows: [{ days: EVERY_DAY, startMinute: 600, endMinute: 600 }],
    invert: true,
  },
}

/** The middle of the spans looked at: clock changes both ways, a month end and a year end. */
const SPANS: readonly (readonly [string, string, number])[] = [
  ['Europe/Berlin', 'forward', Date.UTC(2026, 2, 29, 1)],
  ['Europe/Berlin', 'back', Date.UTC(2026, 9, 25, 1)],
  ['America/New_York', 'forward', Date.UTC(2026, 2, 8, 7)],
  ['America/New_York', 'back', Date.UTC(2026, 10, 1, 6)],
  // Half an hour of change.
  ['Australia/Lord_Howe', 'forward', Date.UTC(2026, 9, 3, 15, 30)],
  ['Australia/Lord_Howe', 'back', Date.UTC(2026, 3, 4, 15)],
  // The change is at midnight: a day with no 00:00, and an evening that comes twice.
  ['America/Santiago', 'forward', Date.UTC(2026, 8, 6, 4)],
  ['America/Santiago', 'back', Date.UTC(2026, 3, 5, 3)],
  ['UTC', 'the end of the year', Date.UTC(2027, 0, 1)],
  ['Asia/Kathmandu', 'the end of the year', Date.UTC(2026, 11, 31, 18, 15)],
  ['Pacific/Kiritimati', 'the end of February', Date.UTC(2028, 1, 29, 10)],
]

/** A small generator with a fixed seed: the same schedules at every run. */
function randomFrom(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state * 48_271) % 2_147_483_647
    return state % below
  }
}

function randomWindows(random: (below: number) => number): Windows {
  return Array.from({ length: 1 + random(3) }, () => ({
    days: EVERY_DAY.filter((day) => random(3) > 0 || day === 2),
    startMinute: random(1440),
    endMinute: random(1441),
  }))
}

function expectSame(schedule: NcSchedule, middleMs: number, stepMs: number): void {
  const active = minutesOf(schedule)
  for (const lookbackMs of [3 * HOUR, 36 * HOUR]) {
    for (let nowMs = middleMs - 30 * HOUR; nowMs <= middleMs + 40 * HOUR; nowMs += stepMs) {
      const input = { schedule, nowMs, lookbackMs }
      const computed = findLastClosedWindow(input)
      const walked = walkedBack(input, active)
      if (computed?.endMs !== walked?.endMs || computed?.startMs !== walked?.startMs) {
        expect({ at: new Date(nowMs).toISOString(), lookbackMs, schedule, computed }).toEqual({
          at: new Date(nowMs).toISOString(),
          lookbackMs,
          schedule,
          computed: walked,
        })
      }
    }
  }
}

describe('the computed search and the walk through every minute agree', () => {
  it.each(SPANS)('in %s, %s', (timezone, _what, middleMs) => {
    // Not a whole number of minutes, so the seconds of the clock are looked at too.
    for (const schedule of Object.values(SCHEDULES)) {
      expectSame({ ...schedule, timezone }, middleMs, 47 * MIN + 13_000)
    }
  })

  it.each(SPANS)('for schedules drawn at random in %s, %s', (timezone, _what, middleMs) => {
    const random = randomFrom(middleMs % 1_000_003)
    for (let i = 0; i < 6; i += 1) {
      const schedule = { windows: randomWindows(random), timezone, invert: random(4) === 0 }
      expectSame(schedule, middleMs, 47 * MIN + 1_000)
    }
  })

  it('on the exact minute of a close, and one before', () => {
    const schedule: NcSchedule = {
      windows: [{ days: EVERY_DAY, startMinute: 419, endMinute: 420 }],
      timezone: 'UTC',
    }
    const end = Date.UTC(2026, 5, 1, 7)
    const active = minutesOf(schedule)
    for (const nowMs of [end - 1, end, end + 1, end + HOUR, end + HOUR + 1, end + HOUR + MIN]) {
      const input = { schedule, nowMs, lookbackMs: HOUR + MIN }
      expect(findLastClosedWindow(input)).toEqual(walkedBack(input, active))
    }
  })
})

it('asks about a few instants a day, not about every minute', () => {
  const schedule: NcSchedule = {
    windows: [{ days: [5], startMinute: 1139, endMinute: 1140 }],
    timezone: 'Europe/Berlin',
  }
  let reads = 0
  // `isScheduleActive` reads the windows once per instant.
  const counted = new Proxy(schedule, {
    get: (target, key, receiver) => {
      if (key === 'windows') reads += 1
      return Reflect.get(target, key, receiver)
    },
  })
  findLastClosedWindow({
    schedule: counted,
    nowMs: Date.UTC(2026, 5, 17, 12),
    lookbackMs: 36 * HOUR,
  })
  expect(reads).toBeLessThan(60)
})
