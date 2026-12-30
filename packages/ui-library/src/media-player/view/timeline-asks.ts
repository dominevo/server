/** What the hub takes as a position, a speed, or the name of a gesture. */
import { MEDIA_MAX_RATE, MEDIA_MIN_RATE } from '@dominevo/types/media-protocol'

/** The commands that name a position and are answered. */
export type AskedPosition = 'seek' | 'scrubCommit'

const LAST_MS = 8_640_000_000_000_000
const GESTURE_MAX_CHARS = 128

/** `null`: it is none. */
export const positionOf = (atMs: number): number | null =>
  Number.isFinite(atMs) && atMs >= 0 && atMs <= LAST_MS ? Math.round(atMs) : null

export const isServedSpeed = (rate: number): boolean =>
  rate >= MEDIA_MIN_RATE && rate <= MEDIA_MAX_RATE

export const gestureOf = (id: string | undefined): string | undefined =>
  id === undefined || id === '' ? undefined : id.slice(0, GESTURE_MAX_CHARS)

const ERROR_MAX_MS = 10

/**
 * The position of the picture on the screen. Its moment was rounded on the wire, more so at a higher
 * speed, and the hub goes to the last picture before a position: a little less would be the one before.
 */
export const returnTo = (shownMs: number, rate: number): number =>
  shownMs + Math.min(ERROR_MAX_MS, Math.ceil(rate / 2) + 1)
