import type { HikvisionClipRow } from './clip-catalog.js'

/** Where a stream begins that does not begin with its clip. */
export interface ClipStreamStart {
  /** Ms from the start of the clip. */
  readonly offsetMs: number
  /** For the `PLAY`: the camera's own clock, as in its playback address. */
  readonly range: string
}

const SECOND_MS = 1_000

/** `20260922T152752Z` */
const stampOf = (ms: number): string =>
  new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')

/**
 * The camera counts in whole seconds, so the one before the position. A position outside the recording
 * answers 500 and ends the session, so the last one is a second before the end.
 *
 * @returns `null` for the start of the clip, which needs no clock.
 */
export function clipStreamStart(
  { startMs, endMs }: Pick<HikvisionClipRow, 'startMs' | 'endMs'>,
  askedMs: number,
): ClipStreamStart | null {
  const asked = Math.min(startMs + askedMs, endMs - SECOND_MS)
  const at = Math.floor(asked / SECOND_MS) * SECOND_MS
  if (at <= startMs) return null
  return { offsetMs: at - startMs, range: `clock=${stampOf(at)}-` }
}
