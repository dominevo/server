/**
 * Deterministic power histories of a television on a plug (planning#1366). The
 * plug reports about every 5 s while the TV is on; a held value stands until the
 * next point, so a quiet stretch is a sparse run of points.
 */
import { DeviceType } from '../../../device/device-type.js'
import type { ProposalSeries, ProposalStepPoint } from '../../propose-threshold.js'

const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 0, 5, 0, 0, 0)
const REPORT_MS = 5 * SEC

function rng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

interface Tv {
  readonly points: ProposalStepPoint[]
  readonly rand: () => number
}

function tv(seed: number): Tv {
  return { points: [], rand: rng(seed) }
}

function between(b: Tv, lo: number, hi: number): number {
  return lo + b.rand() * (hi - lo)
}

/** Every `stepMs` over [from, to): `value(t)`. */
function sample(
  b: Tv,
  from: number,
  to: number,
  stepMs: number,
  value: (t: number) => number,
): void {
  for (let t = from; t < to; t += stepMs) b.points.push({ t, value: value(t) })
}

function finish(b: Tv, days: number): ProposalSeries {
  return {
    tier: 'raw',
    deviceType: DeviceType.MediaPlayer,
    from: T0,
    to: T0 + days * DAY,
    truncated: false,
    before: null,
    points: [...b.points].sort((x, y) => x.t - y.t),
  }
}

export interface TvSessionPlan {
  readonly start: number
  readonly durationMs: number
}

/** Two evening sessions a day. */
function sessions(days: number): TvSessionPlan[] {
  const out: TvSessionPlan[] = []
  for (let d = 0; d < days; d += 1) {
    const day = T0 + d * DAY
    out.push({ start: day + 12 * HOUR, durationMs: 90 * MIN })
    out.push({ start: day + 20 * HOUR + 30 * MIN, durationMs: 2 * HOUR + 10 * MIN })
  }
  return out
}

/**
 * 48 h. ON: the first sample 41-52 W, then 144-240 W every 5 s. OFF: a standby
 * plateau of 37-38 W for 30-60 s, then 0 W (one point a minute). One 5 s dip to
 * 0-9 W while on.
 */
export function tvSalone(): ProposalSeries {
  const days = 2
  const b = tv(1366)
  let cursor = T0
  sessions(days).forEach((s, i) => {
    sample(b, cursor, s.start, MIN, () => 0)
    b.points.push({ t: s.start, value: between(b, 41, 52) })
    const end = s.start + s.durationMs
    const dipAt = s.start + 40 * MIN
    sample(b, s.start + REPORT_MS, end, REPORT_MS, (t) =>
      i === 1 && t === dipAt ? between(b, 0, 9) : between(b, 144, 240),
    )
    const plateau = Math.round(between(b, 30, 60) / 5) * 5 * SEC
    sample(b, end, end + plateau, REPORT_MS, () => between(b, 37, 38))
    cursor = end + plateau
  })
  sample(b, cursor, T0 + days * DAY, MIN, () => 0)
  return finish(b, days)
}

/**
 * 48 h. No standby plateau: an off tail of 5-10 s, then 0 W. The first sample
 * after on is 11-25 W, then 49-50 W; an evening flicker of 34-40 W stands in
 * the middle of a session; one 17 s dip while on. A night band of 12-14 W
 * (01:00-04:40) is the device off, in standby.
 */
export function tvCamera(): ProposalSeries {
  const days = 2
  const b = tv(1367)
  let cursor = T0
  for (let d = 0; d < days; d += 1) {
    const day = T0 + d * DAY
    sample(b, cursor, day + HOUR, MIN, () => 0)
    sample(b, day + HOUR, day + 4 * HOUR + 40 * MIN, 30 * SEC, () => between(b, 12, 14))
    cursor = day + 4 * HOUR + 40 * MIN
    const start = day + 19 * HOUR
    const end = start + 3 * HOUR
    sample(b, cursor, start, MIN, () => 0)
    b.points.push({ t: start, value: between(b, 11, 25) })
    const flickerFrom = start + 50 * MIN
    const flickerTo = flickerFrom + 6 * MIN
    const dipAt = start + 2 * HOUR
    const level = (t: number): number =>
      t >= flickerFrom && t < flickerTo ? between(b, 34, 40) : between(b, 49, 50)
    if (d === 1) {
      // 17 s below the threshold: the report before is on, then three off-level reports, then on again.
      sample(b, start + REPORT_MS, dipAt, REPORT_MS, level)
      b.points.push({ t: dipAt, value: between(b, 0, 2) }, { t: dipAt + 6 * SEC, value: 0 })
      b.points.push({ t: dipAt + 12 * SEC, value: between(b, 0, 2) })
      sample(b, dipAt + 17 * SEC, end, REPORT_MS, level)
    } else {
      sample(b, start + REPORT_MS, end, REPORT_MS, level)
    }
    const tail = Math.round(between(b, 5, 10) / 5) * 5 * SEC
    sample(b, end, end + tail, REPORT_MS, () => between(b, 3, 6))
    cursor = end + tail
  }
  sample(b, cursor, T0 + days * DAY, MIN, () => 0)
  return finish(b, days)
}
