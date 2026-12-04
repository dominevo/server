/**
 * media-series — the pure choices of a series page: which season opens first
 * and what the main button plays.
 */
import type { MediaContinueEntry, MediaItemSummary, MediaSeason } from './media-model.js'

/**
 * The season the page opens on: the one holding the episode in progress, else
 * the first with something left to watch, else the first. `null` with no seasons.
 */
export function initialSeason(
  seasons: readonly MediaSeason[],
  resuming: Pick<MediaItemSummary, 'seasonNumber'> | null,
): number | null {
  if (seasons.length === 0) return null
  const ordered = [...seasons].sort((a, b) => a.seasonNumber - b.seasonNumber)
  if (resuming?.seasonNumber !== null && resuming?.seasonNumber !== undefined) {
    const held = ordered.find((s) => s.seasonNumber === resuming.seasonNumber)
    if (held !== undefined) return held.seasonNumber
  }
  const open = ordered.find((s) => s.watchedCount < s.episodeCount)
  return (open ?? ordered[0]!).seasonNumber
}

/** The caller's episode in progress for one series, when the continue row has one. */
export function resumingEpisode(
  entries: readonly MediaContinueEntry[],
  seriesId: string,
): MediaContinueEntry | null {
  return entries.find((e) => e.item.kind === 'episode' && e.item.seriesId === seriesId) ?? null
}

/** The `?season=` of the series route: a whole number from 0, else `null`. */
export function parseSeasonParam(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d+$/.test(raw)) return null
  return Number.parseInt(raw, 10)
}

/**
 * The season a series page opens on: the requested one when the series has it
 * (a Continue card of one of its episodes), else the usual choice.
 */
export function openingSeason(
  seasons: readonly MediaSeason[],
  requested: number | null,
  resuming: Pick<MediaItemSummary, 'seasonNumber'> | null,
): number | null {
  if (requested !== null && seasons.some((s) => s.seasonNumber === requested)) return requested
  return initialSeason(seasons, resuming)
}

/** Where the series button takes the person: a season and, once its episodes are known, the episode. */
export interface ContinueTarget {
  readonly season: number
  /** `null` while the season's episodes are not loaded yet. */
  readonly episodeId: string | null
}

/**
 * The target of the scroll button: the episode in progress first, else the
 * first episode not yet watched, in the first season that still has one.
 * `null` when everything is watched (the button is hidden).
 */
export function continueTarget(
  seasons: readonly MediaSeason[],
  resuming: Pick<MediaItemSummary, 'id' | 'seasonNumber'> | null,
  episodesOf: (
    season: number,
  ) => readonly Pick<MediaItemSummary, 'id' | 'playable' | 'progress'>[] | undefined,
): ContinueTarget | null {
  if (resuming !== null && resuming.seasonNumber !== null)
    return { season: resuming.seasonNumber, episodeId: resuming.id }
  const open = [...seasons]
    .sort((a, b) => a.seasonNumber - b.seasonNumber)
    .find((s) => s.watchedCount < s.episodeCount)
  if (open === undefined) return null
  const first = episodesOf(open.seasonNumber)?.find(
    (e) => e.playable && e.progress?.watched !== true,
  )
  return { season: open.seasonNumber, episodeId: first?.id ?? null }
}

/** The overview is long enough to be cut at three lines on a phone. */
export const OVERVIEW_MORE_CHARS = 130

export function overviewNeedsMore(overview: string | null | undefined): boolean {
  return overview !== null && overview !== undefined && overview.length > OVERVIEW_MORE_CHARS
}

/**
 * The scroll offset for one row, or `null` when it is not the row waited for.
 * The screen calls it from every row's layout, so a season switch scrolls once
 * the target row exists instead of trying before the rows are mounted.
 */
export function scrollOffsetFor(
  waitingFor: string | null,
  rowId: string,
  listTop: number,
  rowTop: number,
  margin: number,
): number | null {
  if (waitingFor === null || waitingFor !== rowId) return null
  return Math.max(0, listTop + rowTop - margin)
}
