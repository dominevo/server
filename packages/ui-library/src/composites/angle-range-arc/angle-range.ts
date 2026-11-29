/** The bounds an angle range lives in, as the device reports them (degrees). */
export interface AngleBounds {
  readonly min: number
  readonly max: number
  readonly step: number
  /** The narrowest span the device accepts; null when it states none. */
  readonly minSpan: number | null
}

export interface AngleRange {
  readonly from: number
  readonly to: number
}

export type AngleHandle = 'from' | 'to'

/** The quick-set spans, before the bounds filter them. */
const PRESET_CANDIDATES: readonly number[] = [30, 60, 90, 120]

/** The widest arc drawn, in degrees: a wider range is scaled down into it. */
const MAX_DRAWN_SPAN = 180

const EPSILON = 1e-9

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const stepOf = (bounds: AngleBounds): number => (bounds.step > 0 ? bounds.step : 1)
const spanFloor = (bounds: AngleBounds): number => bounds.minSpan ?? 0

/** A value on the step grid anchored at `min`, inside the bounds. */
export function snapAngle(value: number, bounds: AngleBounds): number {
  const step = stepOf(bounds)
  const snapped = bounds.min + Math.round((value - bounds.min) / step) * step
  return clamp(snapped, bounds.min, bounds.max)
}

/** The smallest multiple of the step that is at least `v`. */
const ceilStep = (v: number, step: number): number => Math.ceil(v / step - EPSILON) * step
const floorStep = (v: number, step: number): number => Math.floor(v / step + EPSILON) * step

/**
 * Moves one handle to `target`. Asymmetric: the other end stays. Symmetric:
 * the centre stays and both ends follow. A span below minSpan is refused by
 * stopping the handle where the span would reach it.
 */
export function moveHandle(
  range: AngleRange,
  handle: AngleHandle,
  target: number,
  bounds: AngleBounds,
  symmetric: boolean,
): AngleRange {
  const step = stepOf(bounds)
  const floor = spanFloor(bounds)
  if (symmetric) {
    const centre = (range.from + range.to) / 2
    const room = floorStep(Math.min(centre - bounds.min, bounds.max - centre), step)
    const half = clamp(
      Math.round(Math.abs(target - centre) / step) * step,
      ceilStep(floor / 2, step),
      room,
    )
    return { from: centre - half, to: centre + half }
  }
  if (handle === 'from') {
    const limit = range.to - ceilStep(floor, step)
    return { from: Math.min(snapAngle(target, bounds), limit), to: range.to }
  }
  const limit = range.from + ceilStep(floor, step)
  return { from: range.from, to: Math.max(snapAngle(target, bounds), limit) }
}

/** True when both ends sit equally around zero. */
export function isSymmetric(range: AngleRange): boolean {
  return range.from === -range.to
}

/** The quick-set spans the bounds and step allow. */
export function presetSpans(bounds: AngleBounds): readonly number[] {
  const width = bounds.max - bounds.min
  const step = stepOf(bounds)
  return PRESET_CANDIDATES.filter((s) => s >= spanFloor(bounds) && s <= width && s % step === 0)
}

/** A range of `span` degrees on the current centre, shifted to fit the bounds. */
export function applyPreset(range: AngleRange, span: number, bounds: AngleBounds): AngleRange {
  const centre = (range.from + range.to) / 2
  const from = clamp(snapAngle(centre - span / 2, bounds), bounds.min, bounds.max - span)
  return { from, to: from + span }
}

/** The drawn scale: one degree of value is this many degrees of arc. */
const scaleOf = (bounds: AngleBounds): number => {
  const width = bounds.max - bounds.min
  return width > MAX_DRAWN_SPAN ? MAX_DRAWN_SPAN / width : 1
}

const midOf = (bounds: AngleBounds): number => (bounds.min + bounds.max) / 2

/** A value as degrees of arc from the middle of the bounds (0 = straight ahead). */
export function valueToAngle(value: number, bounds: AngleBounds): number {
  return (value - midOf(bounds)) * scaleOf(bounds)
}

export function angleToValue(angle: number, bounds: AngleBounds): number {
  return angle / scaleOf(bounds) + midOf(bounds)
}
