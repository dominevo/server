/**
 * media-headphones — whether headphones that come back may start the video again, pure. Only a pause
 * the disconnection itself made is remembered, for a while, and anything the person does with
 * playback in between forgets it. The clock is injected.
 */
export const HEADPHONES_RESUME_WINDOW_MS = 10 * 60_000

export interface HeadphonesMemory {
  /** The disconnection just paused the video. */
  readonly pausedByDisconnect: () => void
  /** Headphones came back: `true` once, when the video is to start again. */
  readonly takeResume: () => boolean
  readonly forget: () => void
}

export function createHeadphonesMemory(now: () => number): HeadphonesMemory {
  let pausedAt: number | null = null
  return {
    pausedByDisconnect: () => {
      pausedAt = now()
    },
    takeResume: () => {
      const at = pausedAt
      pausedAt = null
      return at !== null && now() - at < HEADPHONES_RESUME_WINDOW_MS
    },
    forget: () => {
      pausedAt = null
    },
  }
}
