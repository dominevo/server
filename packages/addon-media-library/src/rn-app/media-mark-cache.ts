/**
 * media-mark-cache — what a mark on a whole series (or album) does to what this app remembers.
 * The hub gave every part the mark, and answers with the row of ONE of them. What was remembered
 * of the others is from before: their positions are forgotten, also under an open page, and their
 * rows in the lists take the mark, so no page offers the old place while the re-read runs or fails.
 * The mark is what was ASKED: the row in the answer may be a newer one the hub kept instead. A row
 * of ours that is newer than the mark is kept too, by the hub's own rule.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { MediaContinueEntry, MediaSeason } from '@dominevo/types'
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

/** The namespaces whose answers carry no summary row to stamp, or are written elsewhere. */
const NOT_STAMPED: readonly string[] = ['progress', 'seasons', 'continue']

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * The cached answer with the row of `progress.itemId` given that progress. Reads a row, a list of
 * rows, a page and pages of them; anything untouched comes back as the SAME reference, so only the
 * one row that changed is drawn again.
 */
export function stampProgress(data: unknown, progress: MediaProgress): unknown {
  if (Array.isArray(data)) {
    let changed = false
    const next = data.map((row: unknown) => {
      const stamped = stampProgress(row, progress)
      if (stamped !== row) changed = true
      return stamped
    })
    return changed ? next : data
  }
  if (!isRecord(data)) return data
  if (typeof data.id === 'string' && typeof data.kind === 'string')
    return data.id === progress.itemId ? { ...data, progress } : data
  let out: Record<string, unknown> | null = null
  for (const key of ['items', 'item', 'pages'] as const) {
    if (!(key in data)) continue
    const stamped = stampProgress(data[key], progress)
    if (stamped !== data[key]) out = { ...(out ?? data), [key]: stamped }
  }
  return out ?? data
}

/** The episode's row as the lists held it before the mark, if any list did. */
function cachedEpisode(
  client: QueryClient,
  root: QueryKey,
  itemId: string,
): MediaItemSummary | null {
  for (const [, rows] of client.getQueriesData<readonly MediaItemSummary[]>({
    queryKey: [...root, 'episodes'],
  })) {
    const row = rows?.find((r) => r.id === itemId)
    if (row !== undefined) return row
  }
  return null
}

/**
 * What the hub's answer to the mark of ONE item changes in what is cached, without reading
 * anything again: its rows, its season's watched count and its Continue watching tile. What cannot
 * be derived (the next episode up) is the caller's to re-read in the background.
 */
export function applyItemMark(client: QueryClient, root: QueryKey, progress: MediaProgress): void {
  const row = cachedEpisode(client, root, progress.itemId)
  if (row !== null && row.seriesId !== null) {
    const delta = Number(progress.watched) - Number(row.progress?.watched === true)
    if (delta !== 0)
      client.setQueryData<readonly MediaSeason[]>([...root, 'seasons', row.seriesId], (seasons) =>
        seasons?.map((season) =>
          season.seasonNumber === row.seasonNumber
            ? { ...season, watchedCount: season.watchedCount + delta }
            : season,
        ),
      )
  }
  client.setQueriesData(
    {
      queryKey: root,
      predicate: (query) => !NOT_STAMPED.includes(String(query.queryKey[root.length])),
    },
    (data: unknown) => (data === undefined ? data : stampProgress(data, progress)),
  )
  // Watched whole or not begun: either way there is nothing of it to continue.
  client.setQueriesData<readonly MediaContinueEntry[]>(
    { queryKey: [...root, 'continue'] },
    (entries) => entries?.filter(({ item }) => item.id !== progress.itemId),
  )
}

/** A mark of a whole series leaves every one of its seasons watched, or none of it. */
export function applyParentCounts(client: QueryClient, root: QueryKey, mark: ParentMark): void {
  client.setQueryData<readonly MediaSeason[]>([...root, 'seasons', mark.itemId], (seasons) =>
    seasons?.map((season) => ({ ...season, watchedCount: mark.watched ? season.episodeCount : 0 })),
  )
}
