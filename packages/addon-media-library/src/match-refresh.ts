/**
 * Reads ONE film or series (with its episodes) again, the way a scan would, and stores its match.
 * Nothing else is read for it and nothing is pruned.
 */
import { fetchArrMovies, fetchArrSeries } from './arr-client.js'
import { loadChosen, chosenIds } from './chosen-store.js'
import { withMatchOf } from './chosen-items.js'
import { sourceSaysOf } from './chosen-source.js'
import { type DbData, parseRows, queryAllIn } from './db.js'
import { DEFAULT_STEPS, enrichItems } from './enrich.js'
import { FOLDER, folderItemsPinned } from './folder-items.js'
import { applyFolderPins, loadFolderPins } from './folder-pins.js'
import { MatchCache } from './match-cache.js'
import type { MatchGate } from './match-gate.js'
import { itemId } from './naming.js'
import { type NewItem, newItem } from './new-item.js'
import { loadPins, type PinnedIds } from './pins.js'
import { ITEMS, ItemRowSchema, type ItemRow, type SourceSays } from './rows.js'
import { ARR_MOVIES, ARR_SERIES, movieItems, onlineProviders, seriesItems } from './scanner.js'
import type { ScanDeps } from './scanner.js'
import type { ResolvedSources } from './settings.js'
import { createLocalReader } from './sidecars.js'

export interface RefreshDeps {
  readonly scan: ScanDeps
  readonly gate: MatchGate
  readonly sources: () => Promise<ResolvedSources>
}

export interface RefreshTarget {
  /** The film or series as stored now, and its episodes. */
  readonly item: ItemRow
  readonly episodes: readonly ItemRow[]
  /** The title a person chose; `null`: the automatic match. */
  readonly tmdbId: number | null
  /** Taken when the choice was asked: a later choice makes this answer old. */
  readonly ticket: number
}

interface Harvest {
  readonly items: readonly NewItem[]
  readonly folderPins: ReadonlyMap<string, PinnedIds>
  readonly manual: ReadonlySet<string>
}

const NO_PINS = { folderPins: new Map<string, PinnedIds>(), manual: new Set<string>() }

/** A stored row as a source would report it: enough for a chosen item, whose sources are not believed. */
function asNewItem(row: ItemRow): NewItem {
  const { addedAt: _added, recentAt: _recent, seenAt: _seen, ...fields } = row
  return newItem({ ...fields, addedHint: null, titlePlaceholder: true })
}

/** What the item's own source says of it now; `null` when it no longer lists it. */
async function harvest(
  { scan }: RefreshDeps,
  sources: ResolvedSources,
  item: ItemRow,
  episodes: readonly ItemRow[],
): Promise<Harvest | null> {
  const ids = new Set([item.id, ...episodes.map((episode) => episode.id)])
  const own = (items: readonly NewItem[]): readonly NewItem[] | null => {
    const found = items.filter(
      (entry) => entry.id === item.id || (entry.parentId === item.id && ids.has(entry.id)),
    )
    return found.some((entry) => entry.id === item.id) ? found : null
  }
  if (item.sourceId === ARR_MOVIES && sources.movies !== null) {
    const movies = await fetchArrMovies(sources.movies, scan.arrFetch)
    const found = own(movieItems(movies, sources.movies))
    return found === null ? null : { items: found, ...NO_PINS }
  }
  if (item.sourceId === ARR_SERIES && sources.series !== null) {
    const series = await fetchArrSeries(
      sources.series,
      scan.arrFetch,
      (id) => itemId(ARR_SERIES, 's', id) === item.id,
    )
    const found = own(seriesItems(series, sources.series))
    return found === null ? null : { items: found, ...NO_PINS }
  }
  if (item.sourceId !== FOLDER) return null
  const paths = [item, ...episodes].flatMap((row) => (row.filePath === null ? [] : [row.filePath]))
  const folderPins = await loadFolderPins(scan.db, (message) =>
    scan.logger.warn(`dropped a folder pin: ${message}`),
  )
  const reader = scan.reader ?? createLocalReader()
  const items: NewItem[] = []
  const pins = new Map<string, PinnedIds>()
  const manual = new Set<string>()
  for (const root of sources.folderRoots) {
    const under = paths.filter((path) => path.startsWith(`${root.replace(/\/+$/, '')}/`))
    if (under.length === 0) continue
    const walked = await folderItemsPinned(root, under, reader, folderPins)
    items.push(...walked.items.filter((entry) => !items.some((held) => held.id === entry.id)))
    for (const [id, found] of walked.pins) pins.set(id, found)
    for (const id of walked.manual) manual.add(id)
  }
  const found = own(items)
  return found === null ? null : { items: found, folderPins: pins, manual }
}

/** What the item's own source names it now; `null` when the source cannot say. */
export async function sourceSaysNow(
  deps: RefreshDeps,
  item: ItemRow,
  episodes: readonly ItemRow[],
): Promise<SourceSays | null> {
  try {
    const read = await harvest(deps, await deps.sources(), item, episodes)
    const found = read?.items.find((entry) => entry.id === item.id)
    return found === undefined ? null : sourceSaysOf(found)
  } catch (error) {
    deps.scan.logger.warn('source not asked: the next scan says what the choice was about', {
      tags: { itemId: item.id },
      meta: { error: error instanceof Error ? error.message : String(error) },
    })
    return null
  }
}

/** `true` when the match asked for was read whole and stored. */
export async function refreshMatch(deps: RefreshDeps, target: RefreshTarget): Promise<boolean> {
  const { scan, gate } = deps
  const { db, logger } = scan
  const { item, episodes, tmdbId, ticket } = target
  const sources = await deps.sources()
  const read: Harvest | null =
    tmdbId === null
      ? await harvest(deps, sources, item, episodes)
      : { items: [item, ...episodes].map(asNewItem), ...NO_PINS }
  if (read === null) {
    logger.warn('match not read: its source no longer lists the item', {
      tags: { itemId: item.id },
    })
    return false
  }
  const pins = await loadPins(db, (message) => logger.warn(`dropped an unreadable pin: ${message}`))
  applyFolderPins(pins, new Map(read.folderPins), new Set(read.manual))
  const chosen = await loadChosen(db, (message) =>
    logger.warn(`dropped an unreadable choice: ${message}`),
  )
  const cache = await MatchCache.load(db, scan.now)
  const language = (await scan.language?.()) ?? 'en'
  const online = onlineProviders(scan, sources, language)
  const missed = new Set<string>()
  const enriched = await enrichItems(read.items, sources.metadataSteps ?? DEFAULT_STEPS, {
    reader: scan.reader ?? createLocalReader(),
    providers: online.providers,
    images: online.images,
    language,
    cache,
    logger,
    pins,
    audit: scan.audit,
    chosen: chosenIds(chosen),
    onMissed: ({ id }) => missed.add(id),
  })
  await cache.flush(db)
  return gate.exclusive(async () => {
    if (gate.choiceAfter(item.id, ticket)) {
      logger.info('match read for an earlier choice is dropped', {
        tags: { itemId: item.id },
        meta: { reason: 'superseded' },
      })
      return false
    }
    // A chosen title that was not read stays blank; the automatic match keeps what its source says.
    const found = enriched.filter((entry) => tmdbId === null || !missed.has(entry.id))
    const stored = new Map(
      parseRows(
        ItemRowSchema,
        await queryAllIn(
          db,
          ITEMS,
          'id',
          'id',
          found.map((entry) => entry.id),
        ),
        (message) => logger.warn(`dropped an unreadable ${ITEMS} row: ${message}`),
      ).map((row) => [row.id, row]),
    )
    const rows: DbData[] = found.flatMap((entry) => {
      const held = stored.get(entry.id)
      return held === undefined ? [] : [{ ...withMatchOf(held, entry) }]
    })
    if (rows.length > 0) {
      await db.upsertMany(ITEMS, ['id'], rows)
      gate.noteWritten(rows.map((row) => String(row['id'])))
    }
    return missed.size === 0
  })
}
