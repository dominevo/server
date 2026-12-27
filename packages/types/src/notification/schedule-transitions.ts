/**
 * The instants at which a notification schedule opens or closes, COMPUTED (D647, D1291).
 *
 * The only instants that can be one are generated: each window's start and end minute, on each
 * calendar day of the range, in the schedule's timezone. Each is then VERIFIED with
 * `isScheduleActive` (one side of it active, the other not), so that function stays the authority on
 * what a window means (midnight crossing, `invert`, overlapping windows, the timezone). The cost is
 * windows x days, where a walk through every minute blocked for 25 ms per rule.
 *
 * Pure: the range is always supplied by the caller.
 */
import type { NcSchedule } from '../capabilities/notification-rules.cap.js'
import { zoneOffsetMs } from '../time/time-spec.js'
import { addDays, zonedDayOf, zonedInstant } from '../time/zoned-clock.js'
import { isScheduleActive, scheduleZone } from './schedule.js'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

/** Is the schedule active at an instant. */
export type ScheduleProbe = (schedule: NcSchedule, atMs: number) => boolean

export interface ScheduleTransitionsInput {
  readonly schedule: NcSchedule
  /** Exclusive. */
  readonly fromMs: number
  /** Inclusive. */
  readonly toMs: number
  readonly kind: 'open' | 'close'
  /**
   * What a clock change does to a time of the day. `once`: it is one instant of its day, and none
   * when the clock skips it. `every`: every instant at which the schedule really changes, so a
   * repeated hour counts twice and the change itself may open or close a window.
   */
  readonly passes: 'once' | 'every'
  readonly probe?: ScheduleProbe
}

interface ZoneOffsets {
  readonly offsets: readonly number[]
  /** The first instant of each new offset. */
  readonly changes: readonly number[]
}

/** Every offset the zone has in the range, and when it changes. */
export function zoneOffsetsIn(zone: string, fromMs: number, toMs: number): ZoneOffsets {
  let atMs = fromMs
  let offset = zoneOffsetMs(atMs, zone)
  const offsets = new Set([offset])
  const changes: number[] = []
  while (atMs < toMs) {
    const nextMs = Math.min(atMs + DAY_MS, toMs)
    const next = zoneOffsetMs(nextMs, zone)
    if (next !== offset) {
      let low = Math.floor(atMs / MINUTE_MS)
      let high = Math.ceil(nextMs / MINUTE_MS)
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2)
        if (zoneOffsetMs(middle * MINUTE_MS, zone) === offset) low = middle
        else high = middle
      }
      changes.push(high * MINUTE_MS)
      offsets.add(next)
    }
    atMs = nextMs
    offset = next
  }
  return { offsets: [...offsets], changes }
}

/** Every verified transition of `kind` in the range, ascending. */
export function scheduleTransitions(input: ScheduleTransitionsInput): readonly number[] {
  const { schedule, fromMs, toMs, kind, passes, probe = isScheduleActive } = input
  if (toMs <= fromMs) return []
  // The day before is included, for a window that crosses midnight.
  const first = zonedDayOf(fromMs - DAY_MS, schedule.timezone)
  const days = Math.ceil((toMs - fromMs) / DAY_MS) + 2
  const minutes = new Set(schedule.windows.flatMap((w) => [w.startMinute, w.endMinute]))
  const every =
    passes === 'every' ? zoneOffsetsIn(scheduleZone(schedule.timezone), fromMs, toMs) : null
  const candidates = new Set<number>(every?.changes)
  for (let offset = 0; offset <= days; offset += 1) {
    const day = addDays(first, offset)
    for (const minute of minutes) {
      if (every === null) {
        candidates.add(zonedInstant(day, minute, schedule.timezone))
        continue
      }
      const wall = Date.UTC(day.year, day.month - 1, day.day, 0, minute)
      for (const zoneOffset of every.offsets) candidates.add(wall - zoneOffset)
    }
  }
  const found = [...candidates].filter((at) => {
    if (at <= fromMs || at > toMs) return false
    const before = probe(schedule, at - MINUTE_MS)
    const after = probe(schedule, at)
    return kind === 'close' ? before && !after : !before && after
  })
  return found.toSorted((a, b) => a - b)
}
