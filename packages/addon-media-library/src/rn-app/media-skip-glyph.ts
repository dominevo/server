/**
 * media-skip-glyph — the "10" written inside the back / forward arrows: how large the arrow and
 * the digits are in each form of the player, and how far the digits stay from the arrowhead and
 * from the circle. Pure, so the sizes are checked instead of eyeballed.
 */
export interface SkipGlyph {
  /** The arrow's box, px. */
  readonly icon: number
  /** The digits' font size, px. */
  readonly digits: number
  /** How far below the centre the digits sit, px: away from the arrowhead, which is at the top. */
  readonly drop: number
}

export const SKIP_GLYPH = {
  /** The middle of a phone, upright or in landscape. */
  centre: { icon: 34, digits: 10, drop: 2 },
  /** The bottom row of a computer, and the TV remote's round buttons. */
  row: { icon: 28, digits: 9, drop: 1.5 },
} as const satisfies Readonly<Record<string, SkipGlyph>>

/** The arrow is drawn on a 24-unit grid: a circle of radius 9 round the centre, a 2-unit stroke. */
const GRID = 24
const STROKE = 2
const CIRCLE_RADIUS = 9
/** The arrowhead fills the top corner up to 8 units in, plus half the stroke. */
const ARROWHEAD_REACH = 8 + STROKE / 2
/** Two bold digits are about this wide, and as tall as their capitals, in ems. */
const DIGITS_WIDTH_EM = 1.16
const DIGITS_HEIGHT_EM = 0.72

export interface SkipDigitsClearance {
  /** px between the digits and the arrowhead; negative when they touch. */
  readonly arrowhead: number
  /** px between the digits' far corner and the inside of the circle; negative when they touch. */
  readonly circle: number
}

export function skipDigitsClearance(glyph: SkipGlyph): SkipDigitsClearance {
  const unit = glyph.icon / GRID
  const centre = glyph.icon / 2
  const halfWidth = (glyph.digits * DIGITS_WIDTH_EM) / 2
  const halfHeight = (glyph.digits * DIGITS_HEIGHT_EM) / 2
  const reach = ARROWHEAD_REACH * unit
  // the arrowhead is a corner box: the digits clear it once they are past it on either axis
  const sideways = centre - halfWidth - reach
  const downwards = centre + glyph.drop - halfHeight - reach
  const inside = (CIRCLE_RADIUS - STROKE / 2) * unit
  const farCorner = Math.hypot(halfWidth, glyph.drop + halfHeight)
  return { arrowhead: Math.max(sideways, downwards), circle: inside - farCorner }
}
