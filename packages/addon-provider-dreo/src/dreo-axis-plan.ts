import type { FanOscillationAxisField } from '@dominevo/types'
import type { DreoAxisGeometry } from './dreo-bridge.js'

/**
 * The granularity of an axis angle, in degrees: the library's own app-style nudge
 * (`_ANGLE_NUDGE_STEP` in `pydreoaircirculator.py`). The library itself takes whole degrees and
 * states no finer rule, so a value is snapped to this step before it is sent; every model range
 * it lists (-75..75, -60..60, -30..90, 0..90) is a multiple of it.
 */
export const DREO_ANGLE_STEP = 5

/** One field the caller asked to set, as given. */
export interface AxisRequest {
  readonly angle?: number
  readonly sweepFrom?: number
  readonly sweepTo?: number
}

/** One library write, in the order it must run. */
export type AxisWrite =
  | { readonly kind: 'angle'; readonly degrees: number }
  | { readonly kind: 'sweep'; readonly end: 'from' | 'to'; readonly degrees: number }

/** A requested value that was changed on the way (snapped, clamped or widened). */
export interface AxisAdjustment {
  readonly field: FanOscillationAxisField
  readonly requested: number
  readonly sent: number
}

export type AxisPlan =
  | {
      readonly ok: true
      readonly writes: readonly AxisWrite[]
      readonly fields: readonly FanOscillationAxisField[]
      readonly adjustments: readonly AxisAdjustment[]
    }
  | { readonly ok: false; readonly field: FanOscillationAxisField; readonly detail: string }

function clamp(value: number, min: number | null, max: number | null): number {
  const floored = min === null ? value : Math.max(value, min)
  return max === null ? floored : Math.min(floored, max)
}

function snap(value: number, geometry: DreoAxisGeometry): number {
  return clamp(Math.round(value / DREO_ANGLE_STEP) * DREO_ANGLE_STEP, geometry.min, geometry.max)
}

interface Sweep {
  readonly from: number
  readonly to: number
}

/** The sweep to send: both ends snapped, never narrower than `minSpan`; the requested end gives way. */
function resolveSweep(geometry: DreoAxisGeometry, current: Sweep, request: AxisRequest): Sweep {
  const span = geometry.minSpan ?? 0
  const wantedFrom = request.sweepFrom === undefined ? null : snap(request.sweepFrom, geometry)
  const wantedTo = request.sweepTo === undefined ? null : snap(request.sweepTo, geometry)
  if (wantedFrom !== null && wantedTo === null) {
    return { from: Math.min(wantedFrom, current.to - span), to: current.to }
  }
  if (wantedTo !== null && wantedFrom === null) {
    return { from: current.from, to: Math.max(wantedTo, current.from + span) }
  }
  const from = wantedFrom ?? current.from
  const to = wantedTo ?? current.to
  if (to - from >= span) return { from, to }
  const widenedTo = clamp(from + span, geometry.min, geometry.max)
  return { from: Math.min(from, widenedTo - span), to: widenedTo }
}

/**
 * Turn an angle / sweep request into the writes a model accepts: values snapped to the step and
 * kept inside the model's own limits, a sweep never narrower than the model's minimum span, and
 * the sweep ends written in the order the library validates them (it refuses an intermediate
 * sweep that is too narrow, so the end the sweep moves toward goes first).
 */
export function planAxisWrites(geometry: DreoAxisGeometry | null, request: AxisRequest): AxisPlan {
  const writes: AxisWrite[] = []
  const fields: FanOscillationAxisField[] = []
  const adjustments: AxisAdjustment[] = []
  const note = (field: FanOscillationAxisField, requested: number | undefined, sent: number) => {
    if (requested !== undefined && requested !== sent) adjustments.push({ field, requested, sent })
  }

  if (request.angle !== undefined) {
    if (geometry === null || geometry.angle === null) {
      return {
        ok: false,
        field: 'angle',
        detail: 'this fan does not report a fixed angle on this axis',
      }
    }
    const degrees = snap(request.angle, geometry)
    note('angle', request.angle, degrees)
    if (degrees !== geometry.angle) writes.push({ kind: 'angle', degrees })
    fields.push('angle')
  }

  if (request.sweepFrom !== undefined || request.sweepTo !== undefined) {
    const named: FanOscillationAxisField = request.sweepFrom === undefined ? 'sweepTo' : 'sweepFrom'
    if (geometry === null || geometry.sweepFrom === null || geometry.sweepTo === null) {
      return {
        ok: false,
        field: named,
        detail: 'this fan does not report a sweep range on this axis',
      }
    }
    const sweep = resolveSweep(
      geometry,
      { from: geometry.sweepFrom, to: geometry.sweepTo },
      request,
    )
    note('sweepFrom', request.sweepFrom, sweep.from)
    note('sweepTo', request.sweepTo, sweep.to)
    const fromChanged = sweep.from !== geometry.sweepFrom
    const toChanged = sweep.to !== geometry.sweepTo
    const from: AxisWrite = { kind: 'sweep', end: 'from', degrees: sweep.from }
    const to: AxisWrite = { kind: 'sweep', end: 'to', degrees: sweep.to }
    // Moving up widens through the upper end first, moving down through the lower end first.
    const ordered = sweep.from > geometry.sweepFrom ? [to, from] : [from, to]
    for (const write of ordered) {
      if (write.kind === 'sweep' && (write.end === 'from' ? fromChanged : toChanged)) {
        writes.push(write)
      }
    }
    if (request.sweepFrom !== undefined) fields.push('sweepFrom')
    if (request.sweepTo !== undefined) fields.push('sweepTo')
  }

  return { ok: true, writes, fields, adjustments }
}
