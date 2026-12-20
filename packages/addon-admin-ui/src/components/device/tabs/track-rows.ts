import type { DiscardedTrack, ListDiscardedTracksInput, Track } from '@dominevo/types'

/** One row of the historical list: a real track, or a discarded one drawn by the same row. */
export type HistoricalRowModel =
  | { readonly kind: 'track'; readonly track: Track }
  | { readonly kind: 'discarded'; readonly track: DiscardedTrack }

export const HISTORICAL_LIMIT = 20

/**
 * What the list asks for as discards. Filter off still asks for the discards that notified, so a
 * detection that reached the operator always appears; filter on asks for every kept discard.
 */
export function discardedQuery(
  showUnconfirmed: boolean,
): Omit<ListDiscardedTracksInput, 'deviceId'> {
  return { limit: HISTORICAL_LIMIT, notifiedOnly: !showUnconfirmed }
}

/**
 * Tracks and discards in one list, newest first (`lastSeen`, then `trackId`, the order the
 * server pages in), cut to `limit`. A track id never appears twice: a discarded track is never
 * promoted, but should both stores hold an id the real track wins.
 */
export function mergeHistoricalRows(
  tracks: readonly Track[],
  discards: readonly DiscardedTrack[],
  limit: number = HISTORICAL_LIMIT,
): readonly HistoricalRowModel[] {
  const real = new Set(tracks.map((t) => t.trackId))
  const rows: HistoricalRowModel[] = [
    ...tracks.map((track): HistoricalRowModel => ({ kind: 'track', track })),
    ...discards
      .filter((track) => !real.has(track.trackId))
      .map((track): HistoricalRowModel => ({ kind: 'discarded', track })),
  ]
  rows.sort(
    (a, b) =>
      b.track.lastSeen - a.track.lastSeen ||
      (a.track.trackId < b.track.trackId ? 1 : a.track.trackId > b.track.trackId ? -1 : 0),
  )
  return rows.slice(0, limit)
}
