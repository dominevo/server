/**
 * media-mark-cache — what a mark on a whole series (or album) does to what this app remembers.
 * The hub gave every part the mark, and answers with the row of ONE of them. What was remembered
 * of the others is from before: their positions are forgotten, also under an open page, and their
 * rows in the lists take the mark, so no page offers the old place while the re-read runs or fails.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { MediaContinueEntry } from '@dominevo/types'
import type { MediaItemSummary, MediaProgress } from './media-model.js'

/** A row as the mark left it on the hub: at its end, or at its beginning. */
function markedRow(row: MediaItemSummary, mark: MediaProgress): MediaItemSummary {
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

/** `root` is the media namespace of the cache; the caller re-reads what is on screen afterwards. */
export function applyParentMark(
  client: QueryClient,
  root: QueryKey,
  parentId: string,
  mark: MediaProgress,
): void {
  // Reset, not removed: an open page is told at once that the position is not known.
  for (const query of client.getQueryCache().findAll({ queryKey: [...root, 'progress'] }))
    if (query.queryKey[root.length + 1] !== mark.itemId) query.reset()
  for (const list of ['episodes', 'album-videos'])
    client.setQueriesData<readonly MediaItemSummary[]>(
      { queryKey: [...root, list, parentId] },
      (rows) => rows?.map((row) => markedRow(row, mark)),
    )
  // Watched whole or not begun: either way there is nothing of it to continue.
  client.setQueriesData<readonly MediaContinueEntry[]>(
    { queryKey: [...root, 'continue'] },
    (entries) =>
      entries?.filter(({ item }) => item.seriesId !== parentId && item.albumId !== parentId),
  )
}
