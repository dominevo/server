import { basename, dirname } from 'node:path'
import type { IScopedLogger, MediaScanStatus } from '@dominevo/types'
import {
  type ArrFetch,
  type ArrMovie,
  type ArrSeries,
  fetchArrMovies,
  fetchArrSeries,
} from './arr-client.js'
import type { DbData, LibraryDb } from './db.js'
import type { FolderWalker } from './folder-walker.js'
import { foldTitle, guessFromFilename, hashKey, itemId, mapPath, sortKey } from './naming.js'
import type { FileProber } from './probe.js'
import { FILES, FileRowSchema, ITEMS, ItemRowSchema, type FileRow, type ItemRow } from './rows.js'
import type { ArrSourceSettings, ResolvedSources } from './settings.js'

export interface FileStat {
  readonly size: number
  readonly mtimeMs: number
}

export interface ScanDeps {
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly arrFetch: ArrFetch
  readonly walk: FolderWalker
  /** `null` when the file cannot be stat'ed. */
  readonly stat: (path: string) => Promise<FileStat | null>
  readonly probe: FileProber
  readonly now: () => number
}

/** A failed probe is retried after this long, or at once when the file changes. */
export const PROBE_RETRY_MS = 6 * 60 * 60 * 1000

const ARR_SERIES = 'arr-series'
const ARR_MOVIES = 'arr-movies'
const FOLDER = 'folder'

type NewItem = Omit<ItemRow, 'addedAt' | 'seenAt'> & {
  readonly addedHint: number | null
}

interface SourceHarvest {
  readonly sourceId: string
  /** False when the read failed or came back suspiciously empty: nothing of this source may be pruned. */
  readonly trusted: boolean
  readonly items: readonly NewItem[]
}

export type ScanOutcome = MediaScanStatus

function row(
  base: Partial<NewItem> & Pick<NewItem, 'id' | 'kind' | 'title' | 'sourceId' | 'topLevel'>,
): NewItem {
  return {
    parentId: null,
    sortTitle: sortKey(base.title),
    titleFold: foldTitle(base.title),
    year: null,
    seasonNumber: null,
    episodeNumber: null,
    overview: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    posterSource: null,
    fanartSource: null,
    filePath: null,
    addedHint: null,
    ...base,
  }
}

function seriesItems(series: readonly ArrSeries[], source: ArrSourceSettings): NewItem[] {
  const out: NewItem[] = []
  for (const show of series) {
    const seriesKey = itemId(ARR_SERIES, 's', show.id)
    out.push(
      row({
        id: seriesKey,
        kind: 'series',
        title: show.title,
        sourceId: ARR_SERIES,
        topLevel: true,
        year: show.year,
        overview: show.overview,
        tvdbId: show.tvdbId,
        tmdbId: show.tmdbId,
        imdbId: show.imdbId,
        posterSource: show.poster,
        fanartSource: show.fanart,
        addedHint: show.addedAt,
      }),
    )
    for (const episode of show.episodes) {
      out.push(
        row({
          id: itemId(ARR_SERIES, 'e', episode.id),
          kind: 'episode',
          title: episode.title === '' ? `Episode ${episode.episodeNumber}` : episode.title,
          sourceId: ARR_SERIES,
          topLevel: false,
          parentId: seriesKey,
          posterSource: episode.still,
          seasonNumber: episode.seasonNumber,
          episodeNumber: episode.episodeNumber,
          filePath:
            episode.path === null ? null : mapPath(episode.path, source.pathFrom, source.pathTo),
          addedHint: show.addedAt,
        }),
      )
    }
  }
  return out
}

function movieItems(movies: readonly ArrMovie[], source: ArrSourceSettings): NewItem[] {
  return movies.map((movie) =>
    row({
      id: itemId(ARR_MOVIES, 'm', movie.id),
      kind: 'movie',
      title: movie.title,
      sourceId: ARR_MOVIES,
      topLevel: true,
      year: movie.year,
      overview: movie.overview,
      tmdbId: movie.tmdbId,
      imdbId: movie.imdbId,
      posterSource: movie.poster,
      fanartSource: movie.fanart,
      filePath: movie.path === null ? null : mapPath(movie.path, source.pathFrom, source.pathTo),
      addedHint: movie.addedAt,
    }),
  )
}

/** One scan: gather the catalogue, reconcile it, probe what changed, prune what vanished. */
export async function scanLibrary(deps: ScanDeps, sources: ResolvedSources): Promise<ScanOutcome> {
  const { db, logger } = deps
  const startedAt = deps.now()
  const outcome = { items: 0, files: 0, probed: 0, reused: 0, skipped: 0 }
  const errors: string[] = []

  const existingItems = new Map<string, ItemRow>()
  for (const raw of await db.query(ITEMS)) {
    const parsed = ItemRowSchema.safeParse(raw)
    if (parsed.success) existingItems.set(parsed.data.id, parsed.data)
  }

  const harvests: SourceHarvest[] = []
  const countOf = (sourceId: string): number =>
    [...existingItems.values()].filter((item) => item.sourceId === sourceId).length

  const harvest = async (sourceId: string, read: () => Promise<NewItem[]>): Promise<void> => {
    try {
      const items = await read()
      const before = countOf(sourceId)
      const suspicious = items.length === 0 && before > 0
      if (suspicious) {
        logger.warn(
          'source answered empty while the library holds items: nothing of it is pruned',
          {
            meta: { sourceId, held: before },
          },
        )
      }
      harvests.push({ sourceId, trusted: !suspicious, items })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${sourceId}: ${message}`)
      logger.error('source read failed: its items are kept as they are', {
        meta: { sourceId, error: message },
      })
      harvests.push({ sourceId, trusted: false, items: [] })
    }
  }

  if (sources.series !== null) {
    const source = sources.series
    await harvest(ARR_SERIES, async () =>
      seriesItems(await fetchArrSeries(source, deps.arrFetch), source),
    )
  }
  if (sources.movies !== null) {
    const source = sources.movies
    await harvest(ARR_MOVIES, async () =>
      movieItems(await fetchArrMovies(source, deps.arrFetch), source),
    )
  }

  const claimed = new Set(
    harvests.flatMap((entry) =>
      entry.items.flatMap((item) => (item.filePath === null ? [] : [item.filePath])),
    ),
  )
  if (sources.folderRoots.length > 0) {
    await harvest(FOLDER, async () => {
      const found: NewItem[] = []
      let allComplete = true
      for (const root of sources.folderRoots) {
        const walked = await deps.walk(root)
        if (!walked.complete) {
          allComplete = false
          for (const dir of walked.unreadable) {
            logger.warn('folder not readable: nothing of this source is pruned', {
              meta: { root, dir: dir.dir, reason: dir.reason },
            })
          }
        }
        for (const file of walked.files) {
          if (claimed.has(file.path)) continue
          found.push(...folderItems(file.path))
        }
      }
      if (!allComplete) throw new Error('a folder root could not be read')
      return dedupe(found)
    })
  }

  // Items: keep the first time the library saw one, stamp the scan that saw it now.
  const writes: DbData[] = []
  const seenIds = new Set<string>()
  for (const entry of harvests) {
    for (const item of entry.items) {
      if (seenIds.has(item.id)) {
        logger.warn('duplicate item id in one scan: the later one is skipped', {
          tags: { itemId: item.id },
        })
        outcome.skipped += 1
        continue
      }
      seenIds.add(item.id)
      const previous = existingItems.get(item.id)
      const { addedHint, ...fields } = item
      writes.push({
        ...fields,
        addedAt: previous?.addedAt ?? addedHint ?? startedAt,
        seenAt: startedAt,
      })
    }
  }
  if (writes.length > 0) await db.upsertMany(ITEMS, ['id'], writes)

  // Files: ONE probe per changed file, keyed by path + size + mtime.
  const knownFiles = new Map<string, FileRow>()
  for (const raw of await db.query(FILES)) {
    const parsed = FileRowSchema.safeParse(raw)
    if (parsed.success) knownFiles.set(parsed.data.path, parsed.data)
  }
  const filePaths = new Map<string, string>()
  for (const entry of harvests) {
    for (const item of entry.items)
      if (item.filePath !== null) filePaths.set(item.filePath, item.id)
  }
  outcome.files = filePaths.size
  const fileWrites: DbData[] = []
  for (const [path, id] of filePaths) {
    const stat = await deps.stat(path)
    if (stat === null) {
      logger.warn('file skipped: not readable on this hub', {
        tags: { itemId: id },
        meta: { path, reason: 'missing' },
      })
      outcome.skipped += 1
      continue
    }
    const known = knownFiles.get(path)
    const unchanged =
      known !== undefined && known.sizeBytes === stat.size && known.mtimeMs === stat.mtimeMs
    if (unchanged && (known.probeOk || deps.now() - known.probedAt < PROBE_RETRY_MS)) {
      outcome.reused += 1
      continue
    }
    try {
      const result = await deps.probe(path)
      fileWrites.push({
        path,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        probedAt: deps.now(),
        probeOk: true,
        container: result.container,
        durationMs: result.durationMs,
        streams: [...result.streams],
        probeError: null,
      })
      outcome.probed += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.warn('probe failed: the file stays catalogued, unprobed', {
        tags: { itemId: id },
        meta: { path, reason: 'probe-failed', error: message },
      })
      fileWrites.push({
        path,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        probedAt: deps.now(),
        probeOk: false,
        container: null,
        durationMs: null,
        streams: [],
        probeError: message,
      })
      outcome.skipped += 1
    }
  }
  if (fileWrites.length > 0) await db.upsertMany(FILES, ['path'], fileWrites)

  // Prune: only a source that answered, and only what this scan did not see.
  for (const entry of harvests) {
    if (!entry.trusted) continue
    const stale = [...existingItems.values()].filter(
      (item) => item.sourceId === entry.sourceId && !seenIds.has(item.id),
    )
    if (stale.length === 0) continue
    await db.deleteWhere(ITEMS, {
      whereIn: { id: stale.map((item) => item.id) },
    })
    logger.info('items no longer in their source were removed', {
      meta: { sourceId: entry.sourceId, removed: stale.length },
    })
  }

  outcome.items = seenIds.size
  logger.info('scan finished', { meta: { ...outcome, errors: errors.length } })
  return {
    running: false,
    lastFinishedAt: deps.now(),
    lastError: errors.length === 0 ? null : errors.join('; '),
    ...outcome,
  }
}

function dedupe(items: readonly NewItem[]): NewItem[] {
  const seen = new Map<string, NewItem>()
  for (const item of items) if (!seen.has(item.id)) seen.set(item.id, item)
  return [...seen.values()]
}

/** What a file nobody catalogued becomes: a movie, or an episode under a show named from the file. */
function folderItems(path: string): NewItem[] {
  const guess = guessFromFilename(basename(path), basename(dirname(path)))
  const fileKey = hashKey(path)
  if (guess.kind === 'movie') {
    return [
      row({
        id: itemId(FOLDER, 'm', fileKey),
        kind: 'movie',
        title: guess.title,
        sourceId: FOLDER,
        topLevel: true,
        year: guess.year,
        filePath: path,
      }),
    ]
  }
  const seriesKey = itemId(FOLDER, 's', hashKey(foldTitle(guess.title)))
  return [
    row({
      id: seriesKey,
      kind: 'series',
      title: guess.title,
      sourceId: FOLDER,
      topLevel: true,
    }),
    row({
      id: itemId(FOLDER, 'e', fileKey),
      kind: 'episode',
      title: `${guess.title} S${guess.seasonNumber ?? 0}E${guess.episodeNumber ?? 0}`,
      sourceId: FOLDER,
      topLevel: false,
      parentId: seriesKey,
      seasonNumber: guess.seasonNumber,
      episodeNumber: guess.episodeNumber,
      filePath: path,
    }),
  ]
}
