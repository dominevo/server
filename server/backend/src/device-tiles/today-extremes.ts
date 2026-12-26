/**
 * The minimum and maximum a device value had today, for `deviceTiles.readValues` (planning#1617).
 *
 * The answer comes from `device-history`, which already keeps the readings: nothing is recorded or
 * kept here but the last answers. WHO may read is not decided here: `readValues` asks only for a
 * field it has just answered to this caller, so a grant on the history itself is never needed.
 *
 * No history role is asked either: the router of `device-history` is not on this path, its provider
 * is. A person who may not open the history of a device still gets the two numbers of a value they
 * can read.
 *
 * "Today" is the day of the hub's time zone, from its midnight, and the answer names both. The
 * history stores changes, so the value in force at midnight counts: with it, one change is a range
 * and no change is a day that stood still (`min` = `max`). Without it, one reading is not a day.
 * That, a day the history cannot cover whole, and a history that does not answer are all `null`,
 * never 0.
 *
 * The value read now is always inside the answer. A peak that came and went since the answer was
 * kept is not yet, nor, for a value that changes so often that the five-minute rows answer, one of
 * the last ten minutes or so.
 *
 * Widgets refresh often and ask for the same values, so an answer serves everybody for
 * {@link TODAY_KEPT_MS}, askers at the same moment share one read, and few reads run at once.
 */
import {
  type CapCaller,
  type DeviceHistoryQueryResult,
  type IScopedLogger,
  isPositionCap,
  openStatistic,
  type ReadValueToday,
} from '@dominevo/types'
import { errorText } from '../camera-controls/linked-set.js'
import { TtlCache } from '../core/streaming/ttl-cache.js'

/** How long an answer is served before the history is asked again. */
export const TODAY_KEPT_MS = 5 * 60_000
/** How long a history that failed is left alone for that value. */
export const TODAY_RETRY_MS = 30_000
/** One read of the history, from when it starts: after this it counts as failed. */
export const TODAY_READ_MS = 2_000
/** Nobody waits longer than this for the day, turns included: the value itself is already known. */
export const TODAY_ANSWER_MS = 4_000
/** Reads of the history waited for at the same time; one given up no longer holds a turn. */
export const TODAY_PARALLEL = 4
const KEPT_ANSWERS = 1_000
/** A local day is at most 25 hours: that many five-minute buckets, and one for each open edge. */
const DAY_POINTS = 302
const ENOUGH_READINGS = 2

/** What the reader needs of `device-history`: structural, so the provider satisfies it as it is. */
export interface DayHistoryPort {
  query(input: {
    readonly deviceId: number
    readonly key: string
    readonly scope: string
    readonly from: number
    readonly to: number
    readonly resolution: 'auto'
    readonly maxPoints: number
    readonly caller: CapCaller
  }): Promise<DeviceHistoryQueryResult>
}

export interface TodayExtremesDeps {
  /** Resolved per call; `null` = not there. */
  readonly history: () => DayHistoryPort | null
  readonly timeZone: () => string
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly readMs?: number
  readonly answerMs?: number
}

export interface TodayExtremesReader {
  /** The day of one value, `current` included; `null` = there is none to tell. */
  read(
    caller: CapCaller,
    deviceId: number,
    cap: string,
    path: string,
    current: number,
  ): Promise<ReadValueToday | null>
}

/** A kept answer: `null` when the history answered that there is not enough. */
interface Kept {
  readonly day: ReadValueToday | null
}

function dateIn(timeZone: string, at: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return parts.format(at)
}

function extremesOf(result: DeviceHistoryQueryResult): Pick<ReadValueToday, 'min' | 'max'> | null {
  const points = result.series.flatMap((s) => s.points)
  // The value in force at midnight: with it the day is known whole, without it two readings are.
  const held = result.series.flatMap((s) => s.before?.value ?? [])
  const samples = points.reduce((sum, p) => sum + p.samples, 0)
  if (held.length === 0 && samples < ENOUGH_READINGS) return null
  return {
    min: Math.min(...held, ...points.map((p) => p.min)),
    max: Math.max(...held, ...points.map((p) => p.max)),
  }
}

/** What `work` answers, or what `late` does once `ms` have passed. */
function within<T>(work: Promise<T>, ms: number, late: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        resolve(late())
      } catch (err) {
        reject(err)
      }
    }, ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** One read on its way, and how many still wait for it. */
interface Pending {
  readonly work: Promise<ReadValueToday | null>
  readonly waiters: Waiters
}
interface Waiters {
  count: number
}

export function createTodayExtremes(deps: TodayExtremesDeps): TodayExtremesReader {
  const now = deps.now ?? Date.now
  const kept = new TtlCache<Kept>({ ttlMs: TODAY_KEPT_MS, maxEntries: KEPT_ANSWERS, now })
  const failed = new TtlCache<true>({ ttlMs: TODAY_RETRY_MS, maxEntries: KEPT_ANSWERS, now })
  const running = new Map<string, Pending>()
  const waiting: (() => void)[] = []
  let busy = 0

  async function inTurn<T>(work: () => Promise<T>): Promise<T> {
    if (busy >= TODAY_PARALLEL) await new Promise<void>((go) => waiting.push(go))
    else busy += 1
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next === undefined) busy -= 1
      else next()
    }
  }

  async function ask(
    key: string,
    caller: CapCaller,
    deviceId: number,
    series: string,
    waiters: Waiters,
  ): Promise<ReadValueToday | null> {
    const at = now()
    const timeZone = deps.timeZone()
    try {
      const range = openStatistic({ kind: 'calendar', period: 'today' }, at, timeZone)
      if (range === null) throw new Error(`the day could not be told in ${timeZone}`)
      const result = await inTurn(async () => {
        // Its turn came after everybody had left: not read, and not a failure of the history.
        if (waiters.count === 0) return null
        const history = deps.history()
        if (history === null) throw new Error('device-history is not there')
        const read = history.query({
          deviceId,
          key: series,
          scope: '',
          ...range,
          resolution: 'auto',
          maxPoints: DAY_POINTS,
          caller,
        })
        return within(read, deps.readMs ?? TODAY_READ_MS, () => {
          throw new Error('the history did not answer in time')
        })
      })
      if (result === null) return null
      if (result.truncated) {
        // Cut to its newest points it is not the whole day.
        deps.logger.warn(
          'readValues: today has more points than one answer holds, so no minimum and maximum',
          {
            tags: { deviceId },
            meta: { series, resolution: result.resolution },
          },
        )
        kept.set(key, { day: null })
        return null
      }
      const extremes = extremesOf(result)
      const day = extremes === null ? null : { ...extremes, date: dateIn(timeZone, at), timeZone }
      kept.set(key, { day })
      return day
    } catch (err) {
      failed.set(key, true)
      deps.logger.warn("readValues: today's minimum and maximum could not be read", {
        tags: { deviceId },
        meta: { series, error: errorText(err) },
      })
      return null
    }
  }

  async function dayOf(
    caller: CapCaller,
    deviceId: number,
    series: string,
  ): Promise<ReadValueToday | null> {
    // The date is part of the key: yesterday's answer never serves after midnight.
    const key = JSON.stringify([deviceId, series, dateIn(deps.timeZone(), now())])
    const known = kept.get(key)
    if (known !== undefined) return known.day
    if (failed.get(key) !== undefined) return null
    const { work, waiters } = pendingOf(key, caller, deviceId, series)
    waiters.count += 1
    try {
      return await within(work, deps.answerMs ?? TODAY_ANSWER_MS, () => {
        deps.logger.debug(
          "readValues: answered without today's minimum and maximum, not read yet",
          {
            tags: { deviceId },
            meta: { series },
          },
        )
        return null
      })
    } finally {
      waiters.count -= 1
    }
  }

  /** The read of `key` on its way, or a new one. */
  function pendingOf(key: string, caller: CapCaller, deviceId: number, series: string): Pending {
    const started = running.get(key)
    if (started !== undefined) return started
    const waiters: Waiters = { count: 0 }
    // Started in the next tick, once who asks for it is counted.
    const work = Promise.resolve()
      .then(() => ask(key, caller, deviceId, series, waiters))
      .finally(() => running.delete(key))
    const pending: Pending = { work, waiters }
    running.set(key, pending)
    return pending
  }

  return {
    async read(caller, deviceId, cap, path, current) {
      // A coordinate has no range, and where a device was is the one history whose answer depends on
      // who asks: an answer shared by everybody must never be about it.
      if (isPositionCap(cap)) return null
      const day = await dayOf(caller, deviceId, `cap:${cap}.${path}`)
      // The value shown beside them is newer than the answer kept: it is never outside its own day.
      return day === null
        ? null
        : { ...day, min: Math.min(day.min, current), max: Math.max(day.max, current) }
    },
  }
}
