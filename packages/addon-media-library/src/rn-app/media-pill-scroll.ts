/** media-pill-scroll — where a sideways row has to stand for one of its pills to be seen whole. Pure. */
import { SPACING } from './media-tokens.js'

export interface PillPlace {
  readonly x: number
  readonly width: number
}

/** The offset that brings `pill` into a row `width` wide standing at `offset`; `null` when it is in view. */
export function pillScroll(pill: PillPlace, offset: number, width: number): number | null {
  if (pill.x < offset) return Math.max(0, pill.x - SPACING.md)
  const end = pill.x + pill.width
  return end > offset + width ? end - width + SPACING.md : null
}
