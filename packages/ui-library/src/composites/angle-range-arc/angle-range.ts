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

/** How many whole steps fit between min and max. */
const stepCount = (bounds: AngleBounds): number =>
  Math.max(0, Math.floor((bounds.max - bounds.min) / stepOf(bounds) + EPSILON))

/** The last grid point inside the bounds: below max when the step does not divide the range. */
const gridMax = (bounds: AngleBounds): number => bounds.min + stepCount(bounds) * stepOf(bounds)

/** A value on the step grid anchored at `min`, inside the bounds. */
export function snapAngle(value: number, bounds: AngleBounds): number {
  const step = stepOf(bounds)
  const index = clamp(Math.round((value - bounds.min) / step), 0, stepCount(bounds))
  return bounds.min + index * step
}

/** A range the device would accept: inside the bounds and at least minSpan wide. */
export function isValidRange(range: AngleRange, bounds: AngleBounds): boolean {
  return (
    range.from >= bounds.min - EPSILON &&
    range.to <= bounds.max + EPSILON &&
    range.to - range.from >= spanFloor(bounds) - EPSILON
  )
}

const parityOf = (n: number): number => ((n % 2) + 2) % 2

/**
 * Moves one handle toward `target`. Asymmetric: the other end stays.
 * Symmetric: both ends follow around the centre, snapped to the grid (an
 * off-grid centre moves to the nearest half step, the nearest centre on which
 * both ends can sit on the grid). Every exit returns a valid range or the
 * range it was given, unchanged: a move that cannot be valid is refused, never
 * clamped into an invalid one.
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
  const keep = (next: AngleRange): AngleRange => (isValidRange(next, bounds) ? next : range)
  if (symmetric) {
    const steps = stepCount(bounds)
    const halfSteps = clamp(
      Math.round(((range.from + range.to) / 2 - bounds.min) / (step / 2)),
      0,
      2 * steps,
    )
    const centre = bounds.min + (halfSteps * step) / 2
    const parity = parityOf(halfSteps)
    const smallest = Math.ceil(floor / step - EPSILON)
    const lowest = smallest + parityOf(smallest - halfSteps)
    const largest = Math.min(halfSteps, 2 * steps - halfSteps)
    const highest = largest - parityOf(largest - halfSteps)
    if (lowest > highest) return range
    const wanted = (2 * Math.abs(target - centre)) / step
    const n = clamp(Math.round((wanted - parity) / 2) * 2 + parity, lowest, highest)
    return keep({
      from: bounds.min + ((halfSteps - n) / 2) * step,
      to: bounds.min + ((halfSteps + n) / 2) * step,
    })
  }
  if (handle === 'from') {
    const limit = bounds.min + Math.floor((range.to - floor - bounds.min) / step + EPSILON) * step
    return keep({ from: Math.min(snapAngle(target, bounds), limit), to: range.to })
  }
  const limit = bounds.min + Math.ceil((range.from + floor - bounds.min) / step - EPSILON) * step
  return keep({ from: range.from, to: Math.max(snapAngle(target, bounds), limit) })
}

/** True when both ends sit equally around zero. */
export function isSymmetric(range: AngleRange): boolean {
  return range.from === -range.to
}

/** The quick-set spans the bounds and step allow. */
export function presetSpans(bounds: AngleBounds): readonly number[] {
  const width = gridMax(bounds) - bounds.min
  const step = stepOf(bounds)
  return PRESET_CANDIDATES.filter(
    (s) => s >= spanFloor(bounds) && s <= width + EPSILON && s % step === 0,
  )
}

/** A range of `span` degrees on the current centre, shifted to fit the bounds; the range itself when none fits. */
export function applyPreset(range: AngleRange, span: number, bounds: AngleBounds): AngleRange {
  const highest = gridMax(bounds) - span
  if (highest < bounds.min - EPSILON) return range
  const centre = (range.from + range.to) / 2
  const from = clamp(snapAngle(centre - span / 2, bounds), bounds.min, highest)
  const next = { from, to: from + span }
  return isValidRange(next, bounds) ? next : range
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
