/** chat-follow — whether the view follows the growing answer: it does until the person scrolls up. */
export interface ScrollSpot {
  readonly offset: number
  readonly viewport: number
  readonly content: number
}

export interface Follow {
  readonly following: boolean
  readonly offset: number
}

export const FOLLOWING: Follow = { following: true, offset: 0 }

/** Closer to the end than this is "at the end": about two lines of text. */
const NEAR_END = 48

/** After `by` more came in above what is read: the same text stays under the eyes, and the following is as it was. */
export function shiftFollow(follow: Follow, by: number): Follow {
  return { following: follow.following, offset: Math.max(0, follow.offset + by) }
}

/**
 * After a scroll event. Moving up stops the following even within the last lines, or the next piece would pull the text
 * away from who has just begun to scroll; coming back to the end starts it again. An event with the same offset (the
 * text grew under a still view) changes nothing.
 */
export function nextFollow(follow: Follow, { offset, viewport, content }: ScrollSpot): Follow {
  // A bounce past the end is not a scroll up.
  const end = Math.max(0, content - viewport)
  const at = Math.min(Math.max(0, offset), end)
  if (at < follow.offset) return { following: at >= end, offset: at }
  if (end - at <= NEAR_END) return { following: true, offset: at }
  return { following: follow.following, offset: at }
}
