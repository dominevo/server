/**
 * The pure half of "when would these values switch": replay a sensor's recorded
 * readings through the SAME rule the daylight authority applies and report the
 * median time of day of each full local day's morning (night-to-day) and evening
 * (the last day-to-night after it) switch.
 *
 * The rule is not re-implemented: `advanceSensorPhase` from `@dominevo/types`
 * is the function `DaylightPhaseService.evaluate`
 * (packages/system/src/builtins/core-blocks/daylight/daylight-phase-service.ts)
 * calls for every reading — night below `darkBelow`, day from
 * `darkBelow + hysteresis`, the previous phase in between, and a change held
 * back until the opposite condition held for `minDwellMin` in a row. The first reading has no history,
 * so it sets the starting phase and is not a switch (as after a restart of the
 * authority). A recorded sample stands for a reading the service would have
 * seen, and holds until the next one; the service also judges on a 5-minute
 * re-check (`PHASE_RECHECK_MS`), which the replay repeats between samples so a
 * dwell elapses on a quiet sensor as it does live.
 *
 * Days and times are read in the zone given (the site's), else the viewer's own.
 * Nothing here reads the clock.
 */
import {
  PHASE_RECHECK_MS,
  type DaylightPhaseReading,
  type DaylightSensorSettings,
  advanceSensorPhase,
} from '@dominevo/types'

/** One recorded reading. */
export interface HistorySample {
  readonly t: number
  readonly value: number
}

/** The thresholds the rule reads: the draft's, not necessarily the saved ones. */
export type SwitchRule = Pick<DaylightSensorSettings, 'darkBelow' | 'hysteresis' | 'minDwellMin'>

export interface PhaseSwitch {
  /** Epoch ms the phase changed (the instant of the reading that changed it). */
  readonly at: number
  readonly to: 'day' | 'night'
}

export type SwitchEstimate =
  | {
      readonly kind: 'ok'
      /** Median minute of the local day of the morning night-to-day switch (the day's first). */
      readonly dayAtMinute: number
      /** Median minute of the local day of the evening day-to-night switch (the day's last after its morning). */
      readonly nightAtMinute: number
      /** Full local days that had both switches (the sample the medians come from). */
      readonly days: number
    }
  /** The sensor has no recorded readings at all. */
  | { readonly kind: 'no-history' }
  /** It has readings, but no local day in them holds both a day and a night switch under this rule. */
  | {
      readonly kind: 'no-complete-day'
      readonly samples: number
      readonly days: number
    }

/** Every phase change the rule makes over the samples, in time order. */
export function replaySwitches(
  samples: readonly HistorySample[],
  rule: SwitchRule,
): readonly PhaseSwitch[] {
  const settings: DaylightSensorSettings = {
    source: 'sensor',
    deviceId: 0,
    cap: 'replay',
    fieldPath: 'replay',
    ...rule,
  }
  const sorted = [...samples].sort((a, b) => a.t - b.t)
  const switches: PhaseSwitch[] = []
  let phase: DaylightPhaseReading | null = null
  const feed = (value: number, at: number): void => {
    const next = advanceSensorPhase(phase, settings, value, at)
    if (phase !== null && next.phase !== phase.phase) switches.push({ at, to: next.phase })
    phase = next
  }
  sorted.forEach((sample, index) => {
    feed(sample.value, sample.t)
    // A recorded series keeps only CHANGES: the value stands until the next point, and the
    // service re-judges it every PHASE_RECHECK_MS. Without these re-checks a dusk would be seen
    // only when the sensor next reported, hours later.
    const until = sorted[index + 1]?.t ?? sample.t
    for (let at = sample.t + PHASE_RECHECK_MS; at < until; at += PHASE_RECHECK_MS) {
      feed(sample.value, at)
    }
  })
  return switches
}

/** The zone the days and times are read in. `locale` only picks the parser, digits stay latin. */
export interface ClockZone {
  readonly timeZone: string
  readonly locale: string
}

/** Calendar day and minute of day of an instant in a zone (the viewer's own when none is given). */
function wallClock(at: number, zone: ClockZone | undefined): { day: string; minute: number } {
  if (zone === undefined) {
    const d = new Date(at)
    const pad = (n: number): string => String(n).padStart(2, '0')
    return {
      day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      minute: d.getHours() * 60 + d.getMinutes(),
    }
  }
  const parts = new Intl.DateTimeFormat(`${zone.locale}-u-nu-latn`, {
    timeZone: zone.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '0'
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const upper = sorted[mid] ?? 0
  if (sorted.length % 2 === 1) return upper
  return Math.round(((sorted[mid - 1] ?? upper) + upper) / 2)
}

/**
 * How close to midnight the first or last reading must be for its local day to count as inside
 * the window: a day cut off by the start or the end of the history says nothing about its
 * dusk or its dawn.
 */
const EDGE_SLACK_MIN = 90

/** The local days the samples cover from one edge to the other; an end day only when it reaches its own edge. */
function fullDays(samples: readonly HistorySample[], zone: ClockZone | undefined): Set<string> {
  const times = samples.map((sample) => sample.t)
  const first = wallClock(Math.min(...times), zone)
  const last = wallClock(Math.max(...times), zone)
  const days = new Set(samples.map((sample) => wallClock(sample.t, zone).day))
  if (first.minute > EDGE_SLACK_MIN) days.delete(first.day)
  if (last.minute < 1440 - EDGE_SLACK_MIN) days.delete(last.day)
  return days
}

/** The median switches over the full local days that have both; says why when there is no number. */
export function estimateSwitchTimes(
  samples: readonly HistorySample[],
  rule: SwitchRule,
  /** Zone the days and times are read in; omitted = the viewer's own zone. */
  zone?: ClockZone,
): SwitchEstimate {
  if (samples.length === 0) return { kind: 'no-history' }
  const eligible = fullDays(samples, zone)
  const morning = new Map<string, number>()
  const evening = new Map<string, number>()
  for (const sw of replaySwitches(samples, rule)) {
    const { day, minute } = wallClock(sw.at, zone)
    if (!eligible.has(day)) continue
    if (sw.to === 'day') {
      if (!morning.has(day)) morning.set(day, minute)
    } else if (morning.has(day)) {
      // The evening is the LAST dusk of the day after its first dawn: a dip at noon is not it.
      evening.set(day, minute)
    }
  }
  const both = [...morning.keys()].filter((key) => evening.has(key))
  if (both.length === 0) {
    const days = new Set(samples.map((s) => wallClock(s.t, zone).day)).size
    return { kind: 'no-complete-day', samples: samples.length, days }
  }
  return {
    kind: 'ok',
    dayAtMinute: median(both.map((key) => morning.get(key) ?? 0)),
    nightAtMinute: median(both.map((key) => evening.get(key) ?? 0)),
    days: both.length,
  }
}
