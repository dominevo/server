/**
 * media-seek-gesture — the pure part of the seek bar's touch: where a finger lands, how far it drags and
 * what a release or a cancelled gesture means. Only a release commits a seek; a terminated gesture never does.
 */
import { scrubPositionMs } from './media-trickplay.js'

/** The finger's place on the bar: where it landed and where it is now (both in bar pixels). */
export interface ScrubState {
  readonly startX: number
  readonly x: number
}

/** The touch landed at `locationX` inside the bar. */
export function scrubBegin(locationX: number): ScrubState {
  return { startX: locationX, x: locationX }
}

/** The finger moved `dx` away from where it landed. */
export function scrubMove(state: ScrubState | null, dx: number): ScrubState | null {
  return state === null ? null : { startX: state.startX, x: state.startX + dx }
}

/**
 * The gesture ended. A release (`commit`) yields the position to seek to; a terminated gesture, a gesture
 * that never began or a file of unknown length yields `null`: no seek.
 */
export function scrubEnd(
  state: ScrubState | null,
  commit: boolean,
  width: number,
  durationMs: number,
): number | null {
  if (!commit || state === null || durationMs <= 0) return null
  return scrubPositionMs(state.x, width, durationMs)
}
