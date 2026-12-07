import { z } from 'zod'
import type { ItemRow } from './rows.js'
import { ARR_MOVIES, ARR_SERIES } from './scanner.js'
import type { ResolvedSources } from './settings.js'

/** The arr sources are ON when their URL and key are set; the import runs only once both are off. */
export const ARR_SOURCE_IDS: readonly string[] = [ARR_SERIES, ARR_MOVIES]

export function isArrRow(row: ItemRow): boolean {
  return ARR_SOURCE_IDS.includes(row.sourceId)
}

/** Which arr sources are still ON in the settings (empty means the import may run). */
export function arrSourcesOn(sources: Pick<ResolvedSources, 'series' | 'movies'>): string[] {
  const on: string[] = []
  if (sources.series !== null) on.push('Sonarr')
  if (sources.movies !== null) on.push('Radarr')
  return on
}

/** The first rows of a list a report names; the rest is a count. */
export const ARR_LISTED = 20

export const StoreCountsSchema = z.object({
  /** Rows that had no counterpart on the target and were (or would be) re-keyed onto it. */
  moved: z.number().int(),
  /** Rows the target already had, combined with the arr one (newer wins, union). */
  merged: z.number().int(),
  /** Rows the target already had and kept as they were; the arr one is dropped. */
  collisions: z.number().int(),
})
export type StoreCounts = z.infer<typeof StoreCountsSchema>

export const ArrReportEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  why: z.string(),
})
export type ArrReportEntry = z.infer<typeof ArrReportEntrySchema>

export const ArrImportReportSchema = z.object({
  mode: z.enum(['preview', 'run']),
  startedAt: z.number().int(),
  finishedAt: z.number().int(),
  linked: z.object({
    movies: z.number().int(),
    episodes: z.number().int(),
    series: z.number().int(),
  }),
  /** Series whose episodes landed under 2+ folder series: reported, never linked. */
  split: z.object({
    count: z.number().int(),
    listed: z.array(ArrReportEntrySchema),
  }),
  /** Arr rows left as they were (no file, file under no folder root, or held back with their series). */
  unmatched: z.object({
    count: z.number().int(),
    listed: z.array(ArrReportEntrySchema),
  }),
  /** Arr episodes that had no file, removed with their linked series. */
  /** Arr episodes without a file: kept (re-parented under the folder series) when they carry any state, else deleted. */
  emptyEpisodesKept: z.number().int(),
  emptyEpisodesDeleted: z.number().int(),
  stores: z.object({
    progress: StoreCountsSchema,
    watchlist: StoreCountsSchema,
    blocks: StoreCountsSchema,
    pins: StoreCountsSchema,
    markers: StoreCountsSchema,
  }),
  /** Directories renamed onto the target id; `null` for a preview, which touches no disk. */
  dirsRenamed: z.object({
    trickplay: z.number().int().nullable(),
    onlineSubtitles: z.number().int().nullable(),
  }),
  /** Directories left in place because the target already had one, or the rename failed; `null` for a preview. */
  dirsSkipped: z.object({
    trickplay: z.number().int().nullable(),
    onlineSubtitles: z.number().int().nullable(),
  }),
  /** How many pairs a run finished, of `total`; `null` for a preview. `error` names where a run stopped. */
  progress: z.object({
    total: z.number().int(),
    done: z.number().int().nullable(),
    stoppedAt: z.string().nullable(),
    error: z.string().nullable(),
  }),
})
export type ArrImportReport = z.infer<typeof ArrImportReportSchema>

export interface ArrPair {
  readonly arr: ItemRow
  readonly target: ItemRow
  /** A series pair only: its arr episodes that never had a file; they leave with the series. */
  readonly emptyEpisodes: readonly ItemRow[]
}

export interface ArrSkip {
  readonly row: ItemRow
  readonly why: string
}

export interface ArrPlan {
  /** Movies, then episodes, then series: a series row is last so its episodes already moved. */
  readonly pairs: readonly ArrPair[]
  readonly split: readonly ArrSkip[]
  readonly unmatched: readonly ArrSkip[]
}

export interface PlanInput {
  readonly arrRows: readonly ItemRow[]
  /** Folder-source rows by `filePath`, for the paths the arr rows hold. */
  readonly folderByPath: ReadonlyMap<string, ItemRow>
  /** Folder-source rows by id, for the parents the matched episodes point to. */
  readonly folderById: ReadonlyMap<string, ItemRow>
}

function folderTarget(
  arr: ItemRow,
  folderByPath: ReadonlyMap<string, ItemRow>,
): ItemRow | undefined {
  if (arr.filePath === null) return undefined
  const found = folderByPath.get(arr.filePath)
  return found !== undefined && found.kind === arr.kind ? found : undefined
}

/**
 * Pair every arr row with the folder row ALREADY in the database that holds the same file. Nothing is
 * derived: a movie and an episode link by `filePath`; a series links through the folder parent of its
 * episodes, and only when every episode that has a file linked and they all share one parent.
 */
export function planArrImport(input: PlanInput): ArrPlan {
  const { arrRows, folderByPath, folderById } = input
  const pairs: ArrPair[] = []
  const pairsOfEpisodes: ArrPair[] = []
  const seriesPairs: ArrPair[] = []
  const split: ArrSkip[] = []
  const unmatched: ArrSkip[] = []

  for (const arr of arrRows) {
    if (arr.kind !== 'movie') continue
    const target = folderTarget(arr, folderByPath)
    if (target === undefined) {
      unmatched.push({
        row: arr,
        why: arr.filePath === null ? 'no file' : 'file is under no folder root',
      })
    } else pairs.push({ arr, target, emptyEpisodes: [] })
  }

  const episodesOf = new Map<string, ItemRow[]>()
  for (const arr of arrRows) {
    if (arr.kind !== 'episode' || arr.parentId === null) continue
    const list = episodesOf.get(arr.parentId)
    if (list === undefined) episodesOf.set(arr.parentId, [arr])
    else list.push(arr)
  }

  for (const series of arrRows) {
    if (series.kind !== 'series') continue
    const episodes = episodesOf.get(series.id) ?? []
    const withFile = episodes.filter((episode) => episode.filePath !== null)
    const linked = withFile.flatMap((arr) => {
      const target = folderTarget(arr, folderByPath)
      return target === undefined ? [] : [{ arr, target }]
    })
    const holdBack = (why: string): void => {
      unmatched.push({ row: series, why })
      for (const episode of episodes) unmatched.push({ row: episode, why: `held back: ${why}` })
    }
    if (linked.length === 0) {
      holdBack(
        withFile.length === 0 ? 'no episode has a file' : 'no episode file is under a folder root',
      )
      continue
    }
    const parents = new Set(linked.map((entry) => entry.target.parentId))
    if (parents.size > 1) {
      split.push({
        row: series,
        why: `its episodes land under ${parents.size} folder series`,
      })
      for (const episode of episodes)
        unmatched.push({ row: episode, why: 'held back: split series' })
      continue
    }
    const [parentId] = parents
    const folderSeries =
      parentId === null || parentId === undefined ? undefined : folderById.get(parentId)
    if (folderSeries === undefined || folderSeries.kind !== 'series') {
      holdBack('the folder series of its episodes was not found')
      continue
    }
    if (linked.length < withFile.length) {
      holdBack(`${withFile.length - linked.length} episode file(s) are under no folder root`)
      continue
    }
    for (const entry of linked) pairsOfEpisodes.push({ ...entry, emptyEpisodes: [] })
    seriesPairs.push({
      arr: series,
      target: folderSeries,
      emptyEpisodes: episodes.filter((e) => e.filePath === null),
    })
  }

  // An episode whose series row is already gone (a run stopped after the series pair) links by file alone.
  const seriesIds = new Set(arrRows.filter((row) => row.kind === 'series').map((row) => row.id))
  for (const arr of arrRows) {
    if (arr.kind !== 'episode') continue
    if (arr.parentId !== null && seriesIds.has(arr.parentId)) continue
    const target = folderTarget(arr, folderByPath)
    if (target === undefined) {
      unmatched.push({
        row: arr,
        why: arr.filePath === null ? 'no file' : 'file is under no folder root',
      })
    } else pairsOfEpisodes.push({ arr, target, emptyEpisodes: [] })
  }

  // A series pair runs BEFORE its episodes: a stop after it still leaves every episode linkable by file.
  return {
    pairs: [...pairs, ...seriesPairs, ...pairsOfEpisodes],
    split,
    unmatched,
  }
}

/** The target row after the merge: the older `addedAt`, the later `recentAt`, so nothing looks new. */
export function mergedItemRow(arr: ItemRow, target: ItemRow): ItemRow {
  const recent = [arr.recentAt, target.recentAt].filter(
    (value): value is number => typeof value === 'number',
  )
  return {
    ...target,
    addedAt: Math.min(arr.addedAt, target.addedAt),
    recentAt: recent.length === 0 ? target.recentAt : Math.max(...recent),
  }
}

export const EMPTY_COUNTS: StoreCounts = { moved: 0, merged: 0, collisions: 0 }

export function addCounts(a: StoreCounts, b: StoreCounts): StoreCounts {
  return {
    moved: a.moved + b.moved,
    merged: a.merged + b.merged,
    collisions: a.collisions + b.collisions,
  }
}
