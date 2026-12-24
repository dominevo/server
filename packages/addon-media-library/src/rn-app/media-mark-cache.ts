/**
 * media-mark-cache — what a mark on a whole series (or album) does to what this app remembers.
 * The hub gave every part the mark, and answers with the row of ONE of them. What was remembered
 * of the others is from before: their positions are forgotten, also under an open page, and their
 * rows in the lists take the mark, so no page offers the old place while the re-read runs or fails.
 * The mark is what was ASKED: the row in the answer may be a newer one the hub kept instead. A row
 * of ours that is newer than the mark is kept too, by the hub's own rule.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { MediaContinueEntry } from '@dominevo/types'
import type { MediaItemSummary, MediaProgress } from './media-model.js'

/** What the hub was asked: `itemId` is the series or album. */
export interface ParentMark {
  readonly itemId: string
  readonly watched: boolean
  readonly updatedAt: number
}

/** The hub keeps a row at least as new as the mark. */
const outlives = (progress: MediaProgress | null, mark: ParentMark): boolean =>
  progress !== null && progress.updatedAt >= mark.updatedAt

/** A row as the mark left it on the hub: at its end, or at its beginning. */
function markedRow(row: MediaItemSummary, mark: ParentMark): MediaItemSummary {
  if (outlives(row.progress, mark)) return row
  const durationMs = row.durationMs ?? row.progress?.durationMs ?? 0
  return {
    ...row,
    progress: {
      itemId: row.id,
      positionMs: mark.watched ? durationMs : 0,
      durationMs,
      updatedAt: mark.updatedAt,
      watched: mark.watched,
    },
  }
}

/**
 * `root` is the media namespace of the cache, `answeredId` the part whose row the hub answered with;
 * the caller caches that row, and re-reads what is on screen afterwards.
 */
export function applyParentMark(
  client: QueryClient,
  root: QueryKey,
  mark: ParentMark,
  answeredId: string,
): void {
  // Reset, not removed: an open page is told at once that the position is not known.
  for (const query of client.getQueryCache().findAll({ queryKey: [...root, 'progress'] }))
    if (query.queryKey[root.length + 1] !== answeredId) query.reset()
  for (const list of ['episodes', 'album-videos'])
    client.setQueriesData<readonly MediaItemSummary[]>(
      { queryKey: [...root, list, mark.itemId] },
      (rows) => rows?.map((row) => markedRow(row, mark)),
    )
  // Watched whole or not begun: either way there is nothing of it to continue, but what was left since.
  client.setQueriesData<readonly MediaContinueEntry[]>(
    { queryKey: [...root, 'continue'] },
    (entries) =>
      entries?.filter(
        ({ item, progress, upNext }) =>
          (item.seriesId !== mark.itemId && item.albumId !== mark.itemId) ||
          (!upNext && outlives(progress, mark)),
      ),
  )
}
