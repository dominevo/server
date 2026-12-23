/**
 * The arithmetic of a fan's oscillation axes (planning#1407), in ONE place: the hero model, the
 * detail, the tile mirror, the widget design and the run of a control all read what this module
 * computes. No client does angle maths; a control names an intent (a span, a step up) and the hub
 * resolves it from the state as it is NOW.
 *
 * The grid starts at the axis `min` and moves by `step`. A value the device did not report is
 * `null`, never `0` (D393): an axis with no usable limits offers no span and no stepper, only its
 * switch.
 */
import type { FanOscillationAxis } from '../../capabilities/fan-control.cap.js'

/** The spans a chip offers, in degrees. */
export const OSCILLATION_SPAN_PRESETS: readonly number[] = [60, 90, 120, 180]

/** What one stepper press moves to; `null` = the press has nowhere to go (the button is disabled). */
export interface AngleStep {
  /** The angle now. */
  readonly value: number
  readonly minus: number | null
  readonly plus: number | null
}

/** One span chip, resolved against the sweep the axis has now. */
export interface ResolvedSpan {
  readonly span: number
  readonly sweepFrom: number
  readonly sweepTo: number
  readonly selected: boolean
}

export interface OscillationControls {
  readonly spanOptions: readonly number[]
  readonly spans: readonly ResolvedSpan[]
  readonly from: AngleStep | null
  readonly to: AngleStep | null
  readonly fixed: AngleStep | null
}

const EPS = 1e-9

const round = (n: number): number => Math.round(n * 1e6) / 1e6

interface Grid {
  readonly min: number
  readonly step: number
  /** Steps from `min` to the last grid point inside the limits. */
  readonly steps: number
  readonly max: number
}

/** The grid of an axis, or `null` when the limits do not say one (unknown is never a default). */
function gridOf(axis: FanOscillationAxis): Grid | null {
  const { min, max, step } = axis
  if (min === null || max === null || step === null) return null
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step)) return null
  if (step <= 0 || min >= max) return null
  const steps = Math.floor((max - min) / step + EPS)
  if (steps < 1) return null
  return { min, step, steps, max: round(min + steps * step) }
}

const at = (g: Grid, i: number): number => round(g.min + i * g.step)

/** The grid index at or below `value`. */
const floorIndex = (g: Grid, value: number): number => Math.floor((value - g.min) / g.step + EPS)

/** The grid index at or above `value`. */
const ceilIndex = (g: Grid, value: number): number => Math.ceil((value - g.min) / g.step - EPS)

/** The spans that fit the limits alone (and the device's narrowest sweep): state-free. */
function spanOptionsOn(g: Grid, minSpan: number | null): number[] {
  return OSCILLATION_SPAN_PRESETS.filter((span) => {
    const n = span / g.step
    if (Math.abs(n - Math.round(n)) > EPS * Math.max(1, n)) return false
    if (Math.round(n) > g.steps) return false
    return minSpan === null || span >= minSpan - EPS
  })
}

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n))

/**
 * The span chip around the centre of the current sweep: the sweep keeps its centre, snapped to the
 * grid (a tie goes up), and slides inside the limits when it would stick out; it is never shrunk.
 */
function resolveSpan(g: Grid, span: number, from: number, to: number): ResolvedSpan {
  const n = Math.round(span / g.step)
  const centre = (from + to) / 2
  const wanted = Math.round((centre - span / 2 - g.min) / g.step)
  const i = clamp(wanted, 0, g.steps - n)
  const sweepFrom = at(g, i)
  return {
    span,
    sweepFrom,
    sweepTo: round(sweepFrom + span),
    selected: Math.abs(to - from - span) < g.step / 2,
  }
}

/**
 * Where a stepper goes: the next grid point in the pressed direction (an off-grid value first lands
 * on the grid), held inside `[lo, hi]`. A target that would not move in the pressed direction, or a
 * range that is empty, is `null`.
 */
function stepWithin(g: Grid, value: number, lo: number, hi: number, dir: -1 | 1): number | null {
  if (hi < lo - EPS) return null
  const raw = dir === 1 ? at(g, floorIndex(g, value) + 1) : at(g, ceilIndex(g, value) - 1)
  const target = round(clamp(raw, lo, hi))
  return dir === 1 ? (target > value + EPS ? target : null) : target < value - EPS ? target : null
}

function stepOf(g: Grid, value: number, low: number, high: number): AngleStep {
  const lo = Math.max(g.min, low)
  const hi = Math.min(g.max, high)
  return {
    value,
    minus: stepWithin(g, value, lo, hi, -1),
    plus: stepWithin(g, value, lo, hi, 1),
  }
}

/**
 * Everything an axis offers beyond its switch, from the readings alone.
 *
 * - `spans`, `from`, `to`: when the axis may sweep (`oscillating !== false`) and the sweep is known.
 * - `fixed`: when the axis may hold still (`oscillating !== true`) and its angle is known.
 * - `spanOptions`: always, from the limits alone, so a design that carries no state can draw the chips.
 */
export function oscillationControlsOf(axis: FanOscillationAxis): OscillationControls {
  const g = gridOf(axis)
  if (g === null) return { spanOptions: [], spans: [], from: null, to: null, fixed: null }
  const spanOptions = spanOptionsOn(g, axis.minSpan)
  const { sweepFrom, sweepTo, angle } = axis
  const sweeps =
    axis.oscillating !== false &&
    sweepFrom !== null &&
    sweepTo !== null &&
    Number.isFinite(sweepFrom) &&
    Number.isFinite(sweepTo) &&
    sweepFrom <= sweepTo
  const floor = Math.max(axis.minSpan ?? 0, g.step)
  const holds = axis.oscillating !== true && angle !== null && Number.isFinite(angle)
  return {
    spanOptions,
    spans:
      sweeps && sweepFrom !== null && sweepTo !== null
        ? spanOptions.map((span) => resolveSpan(g, span, sweepFrom, sweepTo))
        : [],
    from:
      sweeps && sweepFrom !== null && sweepTo !== null
        ? stepOf(g, sweepFrom, g.min, at(g, floorIndex(g, sweepTo - floor)))
        : null,
    to:
      sweeps && sweepFrom !== null && sweepTo !== null
        ? stepOf(g, sweepTo, at(g, ceilIndex(g, sweepFrom + floor)), g.max)
        : null,
    fixed: holds && angle !== null ? stepOf(g, angle, g.min, g.max) : null,
  }
}
