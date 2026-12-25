/** chat-follow — whether the view follows the growing answer: it does until the person scrolls up. */
export interface ScrollSpot {
  readonly offset: number
  readonly viewport: number
  readonly content: number
}

export interface Follow {
  readonly following: boolean
  readonly offset: number
  readonly content: number
}

export const FOLLOWING: Follow = { following: true, offset: 0, content: 0 }

/** Closer to the end than this is "at the end": about two lines of text. */
const NEAR_END = 48

/**
 * After a scroll event. Moving up stops the following even within the last lines, or the next piece would pull the text
 * away from who has just begun to scroll; coming back to the end starts it again. An event with the same offset (the
 * text grew under a still view) changes nothing. Nor does a move as long as the text that came in above: the place was
 * kept, by the system or by `use-follow`, and nobody went to the end.
 */
export function nextFollow(follow: Follow, { offset, viewport, content }: ScrollSpot): Follow {
  // A bounce past the end is not a scroll up.
  const end = Math.max(0, content - viewport)
  const at = Math.min(Math.max(0, offset), end)
  const moved = at - follow.offset
  const kept = moved > 0 && Math.abs(moved - (content - follow.content)) < 1
  if (moved < 0) return { following: at >= end, offset: at, content }
  if (!kept && end - at <= NEAR_END) return { following: true, offset: at, content }
  return { following: follow.following, offset: at, content }
}
