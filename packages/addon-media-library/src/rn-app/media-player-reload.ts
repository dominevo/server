/**
 * media-player-reload — when a change of the subtitle choice reloads the file, and where the picture
 * resumes. A reload is asked for only when the source the player gets really changes; the position it
 * asked for is spent by the next load, never kept for a later one. A failure keeps where the picture
 * was, so Retry does not start the film over.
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

/**
 * The position to come back to after the change, or `null` when the source stays and nothing reloads.
 * `positionMs` is `null` before the first load: the new source then starts by the first load's own rule,
 * never at a zero nobody asked for.
 */
export function reloadPositionFor(
  current: SubtitleChoice,
  next: SubtitleChoice,
  positionMs: number | null,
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
  return {
    seekMs: resumeMs > 0 ? resumeMs : null,
    consumeReload: false,
    markLoaded: true,
  }
}

export interface SourceStart {
  /** Where a reload was asked to come back to. */
  readonly reloadAt: number | null
  /** Where the picture is, once this title was loaded. */
  readonly reachedMs: number | null
  /** The file's length as the hub knows it. */
  readonly durationMs: number | null
  readonly resumeAt: (durationMs: number) => number | null
}

/**
 * The start a source carries. Without the file's length a first start is left to the load, which knows
 * it: a start past the end of the file would end the picture at once, and count as watched.
 */
export function sourceStartMs({ reloadAt, reachedMs, durationMs, resumeAt }: SourceStart): number {
  if (reloadAt !== null) return reloadAt
  if (reachedMs !== null) return reachedMs
  return durationMs === null ? 0 : (resumeAt(durationMs) ?? 0)
}

/** A start this close to the asked one needs no seek. */
const START_TOLERANCE_MS = 1_000

/**
 * Whether the loaded picture must still be moved to `wantedMs`: the source already carried its start,
 * unless the file's real length changed the answer.
 */
export function needsSeek(wantedMs: number, givenMs: number): boolean {
  return Math.abs(wantedMs - givenMs) > START_TOLERANCE_MS
}

/**
 * Where Retry comes back to after a load or the picture failed: the position a reload was on its
 * way to, else the last one the picture reached - or was asked to start at, when it loaded and never
 * moved from there. `null` when nothing loaded: the first load then resumes by its own rule.
 */
export function failedLoadPosition(
  reloadAt: number | null,
  positionMs: number | null,
): number | null {
  return reloadAt ?? positionMs
}
