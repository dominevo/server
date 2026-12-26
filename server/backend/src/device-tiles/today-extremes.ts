/**
 * The minimum and maximum a device value had today, for `deviceTiles.readValues` (planning#1617).
 *
 * The answer comes from `device-history`, which already keeps the readings: nothing is recorded or
 * kept here but the last answers. WHO may read is not decided here: `readValues` asks only for a
 * field it has just answered to this caller, so a grant on the history itself is never needed.
 *
 * "Today" is the day of the hub's time zone, from its midnight to now, and the answer names both.
 * Fewer than two readings since midnight, a day the history cannot cover whole, and a history that
 * does not answer are all `null`: never 0, and never the current value twice.
 *
 * Widgets refresh often and ask for the same values, so an answer serves everybody for
 * {@link TODAY_KEPT_MS}, askers at the same moment share one read, and few reads run at once.
 */
import {
  type CapCaller,
  type DeviceHistoryQueryResult,
  type IScopedLogger,
  locationCapability,
  openStatistic,
  presenceCapability,
  type ReadValueToday,
} from '@dominevo/types'
import { errorText } from '../camera-controls/linked-set.js'
import { TtlCache } from '../core/streaming/ttl-cache.js'

/** How long an answer is served before the history is asked again. */
export const TODAY_KEPT_MS = 5 * 60_000
/** How long a history that failed is left alone for that value. */
export const TODAY_RETRY_MS = 30_000
/** Nobody waits longer than this for the day: the value itself is already known. */
export const TODAY_TIMEOUT_MS = 3_000
/** Reads of the history running at the same time. */
export const TODAY_PARALLEL = 4
const KEPT_ANSWERS = 1_000
/** A local day is at most 25 hours: that many five-minute buckets, and one for each open edge. */
const DAY_POINTS = 302
const ENOUGH_READINGS = 2
/**
 * Where a device was: a coordinate has no range, and it is the one history whose answer depends on
 * who asks, so an answer shared by everybody must never be about it.
 */
const NO_RANGE_CAPS: readonly string[] = [locationCapability.name, presenceCapability.name]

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
  readonly timeoutMs?: number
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
  // Cut to its newest points it is not the whole day.
  if (result.truncated) return null
  const points = result.series.flatMap((s) => s.points)
  if (points.reduce((sum, p) => sum + p.samples, 0) < ENOUGH_READINGS) return null
  return {
    min: points.reduce((low, p) => Math.min(low, p.min), Number.POSITIVE_INFINITY),
    max: points.reduce((high, p) => Math.max(high, p.max), Number.NEGATIVE_INFINITY),
  }
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the history did not answer in time')), ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

export function createTodayExtremes(deps: TodayExtremesDeps): TodayExtremesReader {
  const now = deps.now ?? Date.now
  const kept = new TtlCache<Kept>({ ttlMs: TODAY_KEPT_MS, maxEntries: KEPT_ANSWERS, now })
  const failed = new TtlCache<true>({ ttlMs: TODAY_RETRY_MS, maxEntries: KEPT_ANSWERS, now })
  const running = new Map<string, Promise<ReadValueToday | null>>()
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
  ): Promise<ReadValueToday | null> {
    const at = now()
    const timeZone = deps.timeZone()
    try {
      const range = openStatistic({ kind: 'calendar', period: 'today' }, at, timeZone)
      if (range === null) throw new Error(`the day could not be told in ${timeZone}`)
      let over = false
      // The turn counts in the wait: a history that hangs costs one timeout, not one per value.
      const result = await within(
        inTurn(async () => {
          if (over) throw new Error('nobody waits for it any more')
          const history = deps.history()
          if (history === null) throw new Error('device-history is not there')
          return history.query({
            deviceId,
            key: series,
            scope: '',
            ...range,
            resolution: 'auto',
            maxPoints: DAY_POINTS,
            caller,
          })
        }),
        deps.timeoutMs ?? TODAY_TIMEOUT_MS,
      ).finally(() => {
        over = true
      })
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
    const started = running.get(key)
    if (started !== undefined) return started
    const work = ask(key, caller, deviceId, series).finally(() => running.delete(key))
    running.set(key, work)
    return work
  }

  return {
    async read(caller, deviceId, cap, path, current) {
      if (NO_RANGE_CAPS.includes(cap)) return null
      const day = await dayOf(caller, deviceId, `cap:${cap}.${path}`)
      // The value shown beside them is newer than the answer kept: it is never outside its own day.
      return day === null
        ? null
        : { ...day, min: Math.min(day.min, current), max: Math.max(day.max, current) }
    },
  }
}
