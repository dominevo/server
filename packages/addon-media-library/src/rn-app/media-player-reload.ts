/**
 * media-player-reload — when a change of the subtitle choice reloads the file, and where the picture
 * resumes. A reload is asked for only when the source the player gets really changes; the position it
 * asked for is spent by the next load, never kept for a later one.
 */

/** The subtitle part of the player's source. */
export interface SubtitleChoice {
  readonly externalId: string | null
  readonly delayMs: number
}

/** Two choices with the same key give the player the same source. The delay only exists for an external track. */
function sourceKey(choice: SubtitleChoice): string {
  return choice.externalId === null ? '' : `${choice.externalId}@${choice.delayMs}`
}

/** The position to come back to after the change, or `null` when the source stays and nothing reloads. */
export function reloadPositionFor(
  current: SubtitleChoice,
  next: SubtitleChoice,
  positionMs: number,
): number | null {
  return sourceKey(current) === sourceKey(next) ? null : positionMs
}

export interface LoadSeek {
  /** Where to seek, or `null` for none. */
  readonly seekMs: number | null
  /** The pending reload position is spent. */
  readonly consumeReload: boolean
  /** The first load of this item happened. */
  readonly markLoaded: boolean
}

/** What a finished load does: come back after a reload, else resume once per item. */
export function resolveLoadSeek(
  reloadAt: number | null,
  alreadyLoaded: boolean,
  resumeMs: number,
): LoadSeek {
  if (reloadAt !== null) return { seekMs: reloadAt, consumeReload: true, markLoaded: false }
  if (alreadyLoaded) return { seekMs: null, consumeReload: false, markLoaded: false }
  return { seekMs: resumeMs > 0 ? resumeMs : null, consumeReload: false, markLoaded: true }
}
