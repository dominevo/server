/**
 * The pure half of "when would these values switch": replay a sensor's recorded
 * readings through the SAME rule the daylight authority applies and report the
 * median time of day of the first night-to-day and day-to-night switch.
 *
 * The rule is not re-implemented: `advanceSensorPhase` from `@dominevo/types`
 * is the function `DaylightPhaseService.evaluate`
 * (packages/system/src/builtins/core-blocks/daylight/daylight-phase-service.ts)
 * calls for every reading — night below `darkBelow`, day from
 * `darkBelow + hysteresis`, the previous phase in between, and a change held
 * back until the phase lasted `minDwellMin`. The first reading has no history,
 * so it sets the starting phase and is not a switch (as after a restart of the
 * authority). A recorded sample stands for a reading the service would have
 * seen; the service also judges on a 5-minute re-check, which a replay over
 * recorded points approximates by the sample spacing.
 *
 * Days and times are read in the zone given (the site's), else the viewer's own.
 * Nothing here reads the clock.
 */
import {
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
      /** Median minute of the local day of the first night-to-day switch. */
      readonly dayAtMinute: number
      /** Median minute of the local day of the first day-to-night switch. */
      readonly nightAtMinute: number
      /** Days that had both switches (the sample the medians come from). */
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
  for (const sample of sorted) {
    const next = advanceSensorPhase(phase, settings, sample.value, sample.t)
    if (phase !== null && next.phase !== phase.phase) {
      switches.push({ at: sample.t, to: next.phase })
    }
    phase = next
  }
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

/** The median first switches over the local days that have both; says why when there is no number. */
export function estimateSwitchTimes(
  samples: readonly HistorySample[],
  rule: SwitchRule,
  /** Zone the days and times are read in; omitted = the viewer's own zone. */
  zone?: ClockZone,
): SwitchEstimate {
  if (samples.length === 0) return { kind: 'no-history' }
  const firstDay = new Map<string, number>()
  const firstNight = new Map<string, number>()
  for (const sw of replaySwitches(samples, rule)) {
    const target = sw.to === 'day' ? firstDay : firstNight
    const { day, minute } = wallClock(sw.at, zone)
    if (!target.has(day)) target.set(day, minute)
  }
  const both = [...firstDay.keys()].filter((key) => firstNight.has(key))
  if (both.length === 0) {
    const days = new Set(samples.map((s) => wallClock(s.t, zone).day)).size
    return { kind: 'no-complete-day', samples: samples.length, days }
  }
  return {
    kind: 'ok',
    dayAtMinute: median(both.map((key) => firstDay.get(key) ?? 0)),
    nightAtMinute: median(both.map((key) => firstNight.get(key) ?? 0)),
    days: both.length,
  }
}
