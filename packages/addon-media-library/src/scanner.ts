import type { IScopedLogger, MediaScanStatus } from '@dominevo/types'
import {
  type ArrFetch,
  type ArrMovie,
  type ArrSeries,
  fetchArrMovies,
  fetchArrSeries,
} from './arr-client.js'
import type { AuditWriter } from './audit-ledger.js'
import { chosenIdOf, withoutMatch } from './chosen-items.js'
import { ageChoices, type ChoiceDeps, saidBy, settleChoices } from './chosen-source.js'
import { type DbData, type LibraryDb, queryAll } from './db.js'
import { MatchGate } from './match-gate.js'
import { writeItems } from './match-write.js'
import { type HeldParts, heldBefore, heldPartsOf } from './held-parts.js'
import type { FolderWalker } from './folder-walker.js'
import { DEFAULT_STEPS, enrichItems } from './enrich.js'
import { FOLDER, folderItemsPinned } from './folder-items.js'
import { applyFolderPins, loadFolderPins } from './folder-pins.js'
import { type VideoRootFiles, videoItems } from './video-items.js'
import { MatchCache } from './match-cache.js'
import { unfinishedCopies } from './files/move-records.js'
import { loadOrigins } from './files/origins.js'
import { loadPins, type PinnedIds } from './pins.js'
import type { ImageProvider, MetadataProvider } from './metadata.js'
import { itemId, mapPath } from './naming.js'
import { type NewItem, newItem as row } from './new-item.js'
import { createLocalReader, type LocalReader } from './sidecars.js'
import type { FileProber } from './probe.js'
import {
  FILES,
  hasTracksAlike,
  lacksTrackTitles,
  FileRowSchema,
  ITEMS,
  ItemRowSchema,
  WATCHLIST,
  type FileRow,
  type ItemRow,
} from './rows.js'
import type { ScanFolders, ScanReading, ScanSource } from './library-problems.js'
import type { ArrSourceSettings, ResolvedSources } from './settings.js'

export interface FileStat {
  readonly size: number
  readonly mtimeMs: number
}

/** What the "ready to watch" work needs of an item whose file just appeared. */
export type AppearedFile = Pick<
  ItemRow,
  'id' | 'kind' | 'parentId' | 'title' | 'year' | 'seasonNumber' | 'episodeNumber' | 'tmdbId'
> & {
  /** The library had a file of this film, or of this season and episode, before the scan. */
  readonly heldBefore: boolean
}

export interface ScanDeps {
  readonly db: LibraryDb
  readonly logger: IScopedLogger
  readonly arrFetch: ArrFetch
  readonly walk: FolderWalker
  /** `null` when the file cannot be stat'ed. */
  readonly stat: (path: string) => Promise<FileStat | null>
  readonly probe: FileProber
  /** Files probed again per scan for their track titles; the default is the scanner's own. */
  readonly titleReprobesPerScan?: number
  readonly now: () => number
  /** Told, once the items are stored, which ids this scan INSERTED (no row before): the new ones, whatever date the source gives them. */
  readonly onInserted?: (ids: readonly string[]) => void
  /** The files `onFilesAppeared` will be told, before their items are stored. Must not throw. */
  readonly onFilesExpected?: (files: readonly AppearedFile[]) => Promise<void>
  /**
   * Told, once the files are stored, which episodes and movies GAINED a readable file in this scan: the
   * item had no row, or a row without a file, and its source, or its folder root, already held items before (the first scan
   * of one is a catalogue import, not news), and no file the library already stored (same size and
   * mtime, its old path gone) moved to this path. A folder source derives an item id from the path, so a
   * renamed file or folder, or a moved root, is a new id: the stored file rows tell it from a new file.
   * A rescan of known files and a boot scan never appear here. A copy that does not keep the mtime
   * (a plain `cp` to a new path) cannot be told from a new file and appears; `mv`, `cp -p`, `rsync -t` keep it.
   */
  readonly onFilesAppeared?: (files: readonly AppearedFile[]) => void
  /** Told, once the scan finished normally, what it changed: the finish row of the audit record carries it. */
  readonly onCounts?: (counts: ScanCounts) => void
  /** Told, once the scan finished normally, what it could not read. */
  readonly onRead?: (reading: ScanReading) => void
  /** The audit record: probe failures, prunes and identify outcomes land here. None by default. */
  readonly audit?: AuditWriter
  /** Reads sidecar files; the real disk by default. */
  readonly reader?: LocalReader
  /** The online metadata providers, by id; none by default. */
  readonly providers?: readonly MetadataProvider[]
  /** Builds the TMDB provider for the installation's own token; called only when a token is set. */
  readonly createTmdb?: (token: string, language: string) => MetadataProvider
  /** The server's default language (a locale such as `it`), read once per scan; English when absent. */
  readonly language?: () => Promise<string>
  /** The other keyed providers, built from the installation's own keys; each is called only when its key is set. */
  readonly createTvdb?: (apiKey: string) => MetadataProvider
  readonly createOmdb?: (apiKey: string) => MetadataProvider
  readonly createFanart?: (apiKey: string) => ImageProvider
  /** Keyless; called only when the AniList switch put its step in the order. */
  readonly createAnilist?: () => MetadataProvider
  /** Shared with whoever changes an item's match, so a scan never writes over a later choice. */
  readonly matchGate?: MatchGate
}

/** What one scan changed, beside the status the operator reads. */
export interface ScanCounts {
  /** Items with no row before this scan. */
  readonly added: number
  /** Items that already had a row and were written again. */
  readonly updated: number
  /** Items removed because their source no longer lists them. */
  readonly pruned: number
  /** Source reads, metadata steps and probes that failed. */
  readonly failed: number
}

/** The online providers this scan may ask: the fixed ones, plus each keyed one whose key is set. */
export function onlineProviders(
  deps: Pick<
    ScanDeps,
    'providers' | 'createTmdb' | 'createTvdb' | 'createOmdb' | 'createFanart' | 'createAnilist'
  >,
  sources: ResolvedSources,
  language = 'en',
): {
  readonly providers: readonly MetadataProvider[]
  readonly images: readonly ImageProvider[]
} {
  const keyed = (
    make: ((key: string) => MetadataProvider) | undefined,
    key: string | undefined,
  ): MetadataProvider[] => (make !== undefined && (key ?? '') !== '' ? [make(key ?? '')] : [])
  const fanartKey = sources.fanartApiKey ?? ''
  return {
    providers: [
      ...(deps.providers ?? []),
      ...(deps.createTmdb !== undefined && (sources.tmdbToken ?? '') !== ''
        ? [deps.createTmdb(sources.tmdbToken ?? '', language)]
        : []),
      ...keyed(deps.createTvdb, sources.tvdbApiKey),
      ...keyed(deps.createOmdb, sources.omdbApiKey),
      ...(deps.createAnilist !== undefined && (sources.metadataSteps ?? []).includes('anilist')
        ? [deps.createAnilist()]
        : []),
    ],
    images:
      deps.createFanart !== undefined && fanartKey !== '' ? [deps.createFanart(fanartKey)] : [],
  }
}

/** The matches found are written every this many, and at the end of each source. */
export const MATCH_FLUSH_EVERY = 20

/**
 * How many files probed before track titles were read one scan probes again: a library catches up
 * over its scans, never all at once.
 */
const TITLE_REPROBES_PER_SCAN = 200

/** A failed probe is retried after this long, or at once when the file changes. */
export const PROBE_RETRY_MS = 6 * 60 * 60 * 1000

export const ARR_SERIES = 'arr-series'
export const ARR_MOVIES = 'arr-movies'

interface SourceHarvest {
  readonly sourceId: string
  /** False when the read failed or came back suspiciously empty: nothing of this source may be pruned. */
  readonly trusted: boolean
  readonly items: readonly NewItem[]
}

export type ScanOutcome = MediaScanStatus

export function seriesItems(series: readonly ArrSeries[], source: ArrSourceSettings): NewItem[] {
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
          titlePlaceholder: episode.title === '',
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

/**
 * When the library first saw a NEW item. A source's own date (an adoption keeps the age the arr
 * already knew) applies to a title the library did not hold; an episode that appears under a series
 * the library already holds is an addition of THIS scan, whatever date its series carries.
 */
function addedAtOf(
  item: NewItem,
  addedHint: number | null,
  existing: ReadonlyMap<string, ItemRow>,
  startedAt: number,
): number {
  if (item.kind === 'episode' && item.parentId !== null && existing.has(item.parentId))
    return startedAt
  return addedHint ?? startedAt
}

/**
 * Give every top-level row its `recentAt`: the later of its own `addedAt`, its newest episode's in this
 * scan, and the one it already had — a rescan whose episode list came back short never moves a row back.
 */
function stampRecentAt(writes: DbData[], existing: ReadonlyMap<string, ItemRow>): void {
  const newestEpisode = new Map<string, number>()
  for (const write of writes) {
    const parentId = write['parentId']
    const addedAt = write['addedAt']
    const child = write['kind'] === 'episode' || write['kind'] === 'video'
    if (!child || typeof parentId !== 'string' || typeof addedAt !== 'number') continue
    newestEpisode.set(parentId, Math.max(newestEpisode.get(parentId) ?? 0, addedAt))
  }
  writes.forEach((write, index) => {
    const id = write['id']
    const addedAt = write['addedAt']
    if (write['topLevel'] !== true || typeof id !== 'string' || typeof addedAt !== 'number') return
    writes[index] = {
      ...write,
      recentAt: Math.max(addedAt, newestEpisode.get(id) ?? 0, existing.get(id)?.recentAt ?? 0),
    }
  })
}

/** The origin of a folder item whose root is not configured any more. */
const NO_ROOT = 'folder:none'

/** True when `path` is `root` or lies below it, on a directory boundary (`/a/yt` is not under `/a/y`). */
function isUnder(roots: readonly string[], path: string): boolean {
  return roots.some((root) => {
    const base = root.endsWith('/') ? root : `${root}/`
    return path === root || path.startsWith(base)
  })
}

export function movieItems(movies: readonly ArrMovie[], source: ArrSourceSettings): NewItem[] {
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

interface UnreadFolder {
  readonly root: string
  readonly dir: string
}

/** `distrusted`: an empty answer from a source the library holds items of. */
type HarvestEnd = 'read' | 'distrusted' | 'failed'

/** One scan: gather the catalogue, reconcile it, probe what changed, prune what vanished. */
export async function scanLibrary(deps: ScanDeps, sources: ResolvedSources): Promise<ScanOutcome> {
  const { db, logger } = deps
  const startedAt = deps.now()
  const outcome = { items: 0, files: 0, probed: 0, reused: 0, skipped: 0 }
  let pruned = 0
  let probeFailures = 0
  const errors: string[] = []
  const inserted: string[] = []
  /** Items whose file is new to the library (no row, or a row without one), by id, until the file is seen readable. */
  const newlyFiled = new Map<string, NewItem>()

  // Both taken before anything is read: a choice made from here on is newer than what this scan knows.
  const gate = deps.matchGate ?? new MatchGate()
  const mark = gate.ticket()
  const choices: ChoiceDeps = { db, gate, logger, now: deps.now }

  const existingItems = new Map<string, ItemRow>()
  for (const raw of await queryAll(db, ITEMS, 'id')) {
    const parsed = ItemRowSchema.safeParse(raw)
    if (parsed.success) existingItems.set(parsed.data.id, parsed.data)
  }

  const harvests: SourceHarvest[] = []
  const reader = deps.reader ?? createLocalReader()
  const countOf = (sourceId: string): number =>
    [...existingItems.values()].filter((item) => item.sourceId === sourceId).length

  const harvest = async (sourceId: string, read: () => Promise<NewItem[]>): Promise<HarvestEnd> => {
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
      return suspicious ? 'distrusted' : 'read'
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${sourceId}: ${message}`)
      logger.error('source read failed: its items are kept as they are', {
        meta: { sourceId, error: message },
      })
      harvests.push({ sourceId, trusted: false, items: [] })
      return 'failed'
    }
  }

  const unread = new Set<ScanSource>()
  if (sources.series !== null) {
    const source = sources.series
    const end = await harvest(ARR_SERIES, async () =>
      seriesItems(await fetchArrSeries(source, deps.arrFetch), source),
    )
    if (end !== 'read') unread.add('series')
  }
  if (sources.movies !== null) {
    const source = sources.movies
    const end = await harvest(ARR_MOVIES, async () =>
      movieItems(await fetchArrMovies(source, deps.arrFetch), source),
    )
    if (end !== 'read') unread.add('movies')
  }

  const claimed = new Set(
    harvests.flatMap((entry) =>
      entry.items.flatMap((item) => (item.filePath === null ? [] : [item.filePath])),
    ),
  )
  // A path named in both lists is a videos folder: it is walked once, as one.
  const videoList = sources.videoRoots ?? []
  const videoRoots = new Set(videoList)
  const mediaRoots = sources.folderRoots.filter((root) => {
    if (!videoRoots.has(root)) return true
    logger.warn('folder listed as both media and videos: it is walked as videos', {
      meta: { root },
    })
    return false
  })
  const overlapping = videoList.filter((root) =>
    videoList.some((other) => other !== root && isUnder([other], root)),
  )
  if (overlapping.length > 0) {
    logger.warn(
      'video folders overlap: each file belongs to the first folder listed that holds it',
      {
        meta: { nested: overlapping.length },
      },
    )
  }
  const walkRoots = [
    ...mediaRoots.map((root) => ({ root, videos: false })),
    ...videoList.map((root) => ({ root, videos: true })),
  ]
  const folderItemPins = new Map<string, PinnedIds>()
  const manualFolderPins = new Set<string>()
  let folders: ScanFolders = { kind: 'read' }
  if (walkRoots.length > 0) {
    const folderPins = await loadFolderPins(db, (message) =>
      logger.warn(`dropped a folder pin: ${message}`),
    )
    const isThere = async (path: string): Promise<boolean> => (await deps.stat(path)) !== null
    const invalid = (message: string): void =>
      logger.warn(`dropped an unreadable moved file: ${message}`)
    const origins = await loadOrigins(db, deps.stat, invalid)
    // A second copy a move has not settled yet is not a new title.
    const copies = await unfinishedCopies(db, isThere, invalid)
    const failed: UnreadFolder[] = []
    let walking = ''
    const end = await harvest(FOLDER, async () => {
      const found: NewItem[] = []
      let allComplete = true
      const videoFiles: VideoRootFiles[] = []
      for (const { root, videos } of walkRoots) {
        walking = root
        const walked = await deps.walk(root)
        if (!walked.complete) {
          allComplete = false
          failed.push({ root, dir: walked.unreadable[0]?.dir ?? root })
          for (const dir of walked.unreadable) {
            logger.warn('folder not readable: nothing of this source is pruned', {
              meta: { root, dir: dir.dir, reason: dir.reason },
            })
          }
        }
        const unclaimed = walked.files
          .map((file) => file.path)
          .filter((path) => !claimed.has(path) && !origins.replaced.has(path) && !copies.has(path))
        // A videos folder nested in a media folder belongs to videos only: never both items for one file.
        const paths = videos ? unclaimed : unclaimed.filter((path) => !isUnder(videoList, path))
        if (paths.length < unclaimed.length) {
          logger.warn('files under a videos folder are left out of the media folder walk', {
            meta: { root, left: unclaimed.length - paths.length },
          })
        }
        if (videos) videoFiles.push({ root, paths })
        else {
          const pinned = await folderItemsPinned(
            root,
            paths,
            reader,
            folderPins,
            (name, candidates) =>
              logger.warn('folder pin not applied: several pins share this folder name', {
                tags: { folder: name },
                meta: { root, candidates, reason: 'ambiguous-name' },
              }),
            origins,
          )
          found.push(...pinned.items)
          for (const [id, ids] of pinned.pins) folderItemPins.set(id, ids)
          for (const id of pinned.manual) manualFolderPins.add(id)
        }
      }
      if (videoFiles.length > 0) {
        const knownAlbums = [...existingItems.values()].flatMap((item) =>
          item.kind === 'album' && item.sourceId === FOLDER
            ? [{ id: item.id, title: item.title, addedAt: item.addedAt }]
            : [],
        )
        const built = await videoItems(
          videoFiles,
          reader,
          async (path) => {
            const stat = await deps.stat(path)
            return stat === null ? null : Math.round(stat.mtimeMs)
          },
          knownAlbums,
        )
        found.push(...built.items)
        if (built.merged > 0) {
          logger.info('albums merged across folders of the same name', {
            meta: { merged: built.merged },
          })
        }
      }
      if (!allComplete) throw new Error('a folder root could not be read')
      return dedupe(found)
    })
    if (end === 'failed') {
      folders = { kind: 'unread', ...(failed[0] ?? { root: walking, dir: walking }) }
    }
  }

  // Metadata: per field, first answer wins (local files, the arr app, online, the file name).
  const cache = await MatchCache.load(db, deps.now)
  const pins = await loadPins(db, (message) => logger.warn(`dropped an unreadable pin: ${message}`))
  // An admin's identify (a manual folder pin) wins over an item pin (Plex); an item pin wins over an arr folder pin.
  applyFolderPins(pins, folderItemPins, manualFolderPins)
  const saveMatches = async (atLeast: number): Promise<void> => {
    if (cache.pending === 0 || cache.pending < atLeast) return
    try {
      await cache.flush(db)
    } catch (error) {
      logger.warn('metadata matches could not be saved: they are asked for again next scan', {
        meta: {
          error: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }
  const language = (await deps.language?.()) ?? 'en'
  const said = saidBy(harvests.flatMap((entry) => entry.items))
  const { chosen, blanked } = await gate.exclusive(() => settleChoices(choices, said))
  for (const blank of blanked) existingItems.set(blank.id, blank)
  const unnamed: string[] = []
  /** Chosen items TMDB did not answer for: what is stored for them stays. */
  const missed = new Set<string>()
  for (const [index, entry] of harvests.entries()) {
    try {
      const online = onlineProviders(deps, sources, language)
      const items = await enrichItems(entry.items, sources.metadataSteps ?? DEFAULT_STEPS, {
        reader,
        providers: online.providers,
        language,
        images: online.images,
        cache,
        logger,
        pins,
        audit: deps.audit,
        checkpoint: () => saveMatches(MATCH_FLUSH_EVERY),
        onUnnamed: ({ id }) => unnamed.push(id),
        chosen,
        onMissed: (item) => {
          if (chosenIdOf(chosen, item) !== undefined) missed.add(item.id)
        },
      })
      harvests[index] = { ...entry, items }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${entry.sourceId} metadata: ${message}`)
      harvests[index] = { ...entry, items: withoutMatch(entry.items, chosen) }
      unread.add('metadata')
      logger.error('metadata step failed: the items keep what their source said', {
        meta: { sourceId: entry.sourceId, error: message },
      })
    }
    await saveMatches(1)
  }

  if (missed.size > 0) {
    unread.add('metadata')
    logger.warn('chosen titles not read: the next scan asks again', {
      meta: { items: missed.size },
    })
  }

  if (unnamed.length > 0) {
    unread.add('metadata')
    logger.warn('titles without an id: a metadata provider did not answer for them', {
      meta: { items: unnamed.length },
    })
  }

  // Items: keep the first time the library saw one, stamp the scan that saw it now.
  const writes: DbData[] = []
  const seenIds = new Set<string>()
  // Where a file comes from: its source, or for the folder source its root, the innermost configured one.
  const originOf = ({ sourceId, filePath }: Pick<ItemRow, 'sourceId' | 'filePath'>): string => {
    if (sourceId !== FOLDER || filePath === null) return sourceId
    const root = walkRoots
      .map((entry) => entry.root)
      .filter((candidate) => isUnder([candidate], filePath))
      .toSorted((a, b) => b.length - a.length)[0]
    return root === undefined ? NO_ROOT : `${FOLDER}:${root}`
  }
  const originsWithItems = new Set([...existingItems.values()].map(originOf))
  const firstScanLogged = new Set<string>()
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
      if (previous === undefined) inserted.push(item.id)
      // The one gate of "a file became present": the item is an episode or a movie, it has a file now and
      // had none before (no row, or a row with filePath null). A known file never passes, whatever else
      // changed on the row; a source, or a folder root, with no row at all is being imported for the first time, so its
      // files are the existing library, not news (no flood on first connect or an empty library).
      if (
        (deps.onFilesAppeared !== undefined || deps.onFilesExpected !== undefined) &&
        item.filePath !== null &&
        (item.kind === 'episode' || item.kind === 'movie') &&
        (previous === undefined || previous.filePath === null)
      ) {
        const origin = originOf(item)
        if (originsWithItems.has(origin)) newlyFiled.set(item.id, item)
        else if (!firstScanLogged.has(origin)) {
          firstScanLogged.add(origin)
          logger.info(
            'new files not announced: the first scan of a source imports an existing library',
            {
              meta: { origin, reason: 'first-scan' },
            },
          )
        }
      }
      const { addedHint, titlePlaceholder: _placeholder, ...fields } = item
      writes.push({
        ...fields,
        // A source that failed to answer this scan is not "no details": the last stored ones stay.
        details: fields.details ?? previous?.details ?? null,
        seasonPosters: fields.seasonPosters ?? previous?.seasonPosters ?? null,
        addedAt: previous?.addedAt ?? addedAtOf(item, addedHint, existingItems, startedAt),
        recentAt: null,
        seenAt: startedAt,
        matchSource: fields.matchSource ?? null,
        matchRev: previous?.matchRev ?? null,
        sourceSays: said.get(item.id) ?? null,
      })
    }
  }
  const knownFiles = new Map<string, FileRow>()
  for (const raw of await queryAll(db, FILES, 'path')) {
    const parsed = FileRowSchema.safeParse(raw)
    if (parsed.success) knownFiles.set(parsed.data.path, parsed.data)
  }
  const identityOf = (file: FileStat): string => `${file.size}:${file.mtimeMs}`
  const storedByIdentity = new Map<string, string[]>()
  for (const row of knownFiles.values()) {
    const key = identityOf({ size: row.sizeBytes, mtimeMs: row.mtimeMs })
    storedByIdentity.set(key, [...(storedByIdentity.get(key) ?? []), row.path])
  }
  const filePaths = new Map<string, string>()
  for (const entry of harvests) {
    for (const item of entry.items)
      if (item.filePath !== null) filePaths.set(item.filePath, item.id)
  }
  outcome.files = filePaths.size

  // Which new files are news, decided BEFORE the items are stored: a file is new only until then, so
  // whoever tells people about it writes it down first and a stop of the hub during the probes loses
  // nothing.
  const appeared: AppearedFile[] = []
  const harvestedById = new Map(harvests.flatMap(({ items }) => items.map((i) => [i.id, i])))
  let held: HeldParts | null = null
  // The rows of a source or folder that was disconnected are never pruned: they hold nothing. A source
  // that only failed this time is in `harvests` too.
  const connected = new Set(harvests.map(({ sourceId }) => sourceId))
  for (const [path, id] of filePaths) {
    const fresh = newlyFiled.get(id)
    const stat = fresh === undefined ? null : await deps.stat(path)
    if (fresh === undefined || stat === null) continue
    // The same bytes the library already stored under a path that is no longer catalogued: the file
    // moved (renamed file or folder, moved root), it did not arrive.
    const movedFrom = (storedByIdentity.get(identityOf(stat)) ?? []).find(
      (old) => old !== path && !filePaths.has(old),
    )
    if (movedFrom === undefined) {
      held ??= heldPartsOf(
        existingItems.values(),
        (row) => connected.has(row.sourceId) && originOf(row) !== NO_ROOT,
      )
      const series = harvestedById.get(fresh.parentId ?? '')
      appeared.push({ ...fresh, heldBefore: heldBefore(held, fresh, series) })
    } else
      logger.info('new file not announced: it is a file the library already knew, moved', {
        tags: { itemId: id },
        meta: { path, movedFrom, reason: 'moved-file' },
      })
  }
  if (appeared.length > 0) await deps.onFilesExpected?.(appeared)

  stampRecentAt(writes, existingItems)
  await writeItems(choices, said, mark, missed, writes)
  deps.onInserted?.(inserted)

  // Files: ONE probe per changed file, keyed by path + size + mtime.
  const fileWrites: DbData[] = []
  let chaptersReprobed = 0
  // Rows without track titles: first those with tracks only a title tells apart, then the one asked
  // longest ago. One asked lately has no precedence: a file that keeps failing goes to the back.
  const first = (row: FileRow): boolean =>
    hasTracksAlike(row) && deps.now() - row.probedAt >= PROBE_RETRY_MS
  const untitled = [...filePaths.keys()]
    .flatMap((path) => {
      const row = knownFiles.get(path)
      return row?.probeOk === true && row.chapters != null && lacksTrackTitles(row) ? [row] : []
    })
    .sort((a, b) => Number(first(b)) - Number(first(a)) || a.probedAt - b.probedAt)
  const titleTurn = new Set(
    untitled.slice(0, deps.titleReprobesPerScan ?? TITLE_REPROBES_PER_SCAN).map((row) => row.path),
  )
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
    // A row probed before chapters were read has none stored: it is probed again once.
    const chaptersKnown = known?.chapters != null
    const chaptersOnly = unchanged && known.probeOk && !chaptersKnown
    const titlesOnly = unchanged && titleTurn.has(path)
    if (
      unchanged &&
      !titlesOnly &&
      ((known.probeOk && chaptersKnown) ||
        (!known.probeOk && deps.now() - known.probedAt < PROBE_RETRY_MS))
    ) {
      outcome.reused += 1
      continue
    }
    if (chaptersOnly) chaptersReprobed += 1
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
        chapters: [...result.chapters],
        probeError: null,
      })
      outcome.probed += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (titlesOnly) {
        // The row is good except for its titles: keep it, and move it to the back of the queue.
        logger.warn('track titles probe failed: the earlier probe result is kept', {
          tags: { itemId: id },
          meta: { path, reason: 'titles-probe-failed', error: message },
        })
        fileWrites.push({ ...known, probedAt: deps.now() })
        outcome.skipped += 1
        continue
      }
      if (chaptersOnly) {
        // The row is good except for its chapters: keep it, and ask again on the next scan.
        logger.warn('chapters probe failed: the earlier probe result is kept', {
          tags: { itemId: id },
          meta: { path, reason: 'chapters-probe-failed', error: message },
        })
        outcome.skipped += 1
        continue
      }
      void deps.audit?.record({
        action: 'probe-failed',
        subject: { kind: 'item', id },
        outcome: 'failed',
        reason: message,
        detail: { path },
      })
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
        chapters: [],
        probeError: message,
      })
      outcome.skipped += 1
      probeFailures += 1
    }
  }
  if (fileWrites.length > 0) await db.upsertMany(FILES, ['path'], fileWrites)
  if (appeared.length > 0) deps.onFilesAppeared?.(appeared)
  if (chaptersReprobed > 0)
    logger.info('files probed again only to read their chapters', {
      meta: { count: chaptersReprobed },
    })

  if (titleTurn.size > 0)
    logger.info('files probed again to read their track titles', {
      meta: { count: titleTurn.size, left: untitled.length - titleTurn.size },
    })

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
    await db.deleteWhere(WATCHLIST, {
      whereIn: { itemId: stale.map((item) => item.id) },
    })
    pruned += stale.length
    void deps.audit?.record({
      action: 'prune',
      subject: { kind: 'source', id: entry.sourceId },
      outcome: 'ok',
      detail: { removed: stale.length },
    })
    logger.info('items no longer in their source were removed', {
      meta: { sourceId: entry.sourceId, removed: stale.length },
    })
  }

  await ageChoices(choices)

  outcome.items = seenIds.size
  deps.onRead?.({ folders, unread: [...unread] })
  deps.onCounts?.({
    added: inserted.length,
    updated: writes.length - inserted.length,
    pruned,
    failed: errors.length + probeFailures,
  })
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
