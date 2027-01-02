/**
 * Whether a press on the page under the tiles was a tap. A browser sends a click to what the press
 * and its release have in common: a corner stretched with a mouse and let go ends as a click on the
 * page, which nobody tapped. A press that travelled is no tap. Pure.
 */
export interface PressPoint {
  readonly x: number
  readonly y: number
}

/** How far a finger or a mouse wanders within one tap. */
const TAP_SLOP = 8

/** The place of a press, where the event tells it. */
export function pressPointOf(event: {
  readonly pageX?: number
  readonly pageY?: number
}): PressPoint | null {
  const { pageX, pageY } = event
  return pageX === undefined || pageY === undefined ? null : { x: pageX, y: pageY }
}

/** A `null` end is a place nobody told: the press is then taken as a tap. */
export const isCanvasTap = (down: PressPoint | null, up: PressPoint | null): boolean =>
  down === null || up === null || Math.hypot(up.x - down.x, up.y - down.y) <= TAP_SLOP
