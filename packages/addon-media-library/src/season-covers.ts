/**
 * The picture of a season, picked by an administrator from what the hub itself lists. The app names
 * one by id: no address it sends is ever fetched.
 */
import { readdir } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type {
  CapCaller,
  IMediaLibraryProvider,
  MediaSeasonCover,
  MediaSeasonCovers,
} from '@dominevo/types'
import type { AuditWriter } from './audit-ledger.js'
import type { LibraryDb } from './db.js'
import { VIDEO_EXTENSIONS } from './folder-walker.js'
import { coverImageKey } from './item-details.js'
import { AUTOMATIC_COVER, imagePathOf, type LibraryStore } from './library-store.js'
import type { ImageProvider, ProviderPoster } from './metadata.js'
import { hashKey } from './naming.js'
import { isHttp } from './provider-text.js'
import { type ItemRow, SEASON_COVERS } from './rows.js'
import { localCover } from './sidecars.js'
import { type TmdbClient, tmdbSeasonPosters } from './tmdb.js'

export type SeasonCoverErrorCode =
  | 'unknown-item'
  | 'not-a-series'
  | 'unknown-cover'
  | 'source-unavailable'

export class SeasonCoverError extends Error {
  constructor(
    readonly code: SeasonCoverErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'SeasonCoverError'
  }
}

export interface SeasonCoverDeps {
  readonly db: LibraryDb
  readonly store: LibraryStore
  /** `null` while no token is configured. */
  readonly tmdbClient: () => Promise<TmdbClient | null>
  /** `null` while no key is configured. */
  readonly fanart: () => Promise<ImageProvider | null>
  readonly audit: AuditWriter
  readonly now: () => number
}

interface Offer {
  readonly id: string
  readonly kind: MediaSeasonCover['kind']
  readonly source: string
  readonly language: string | null
  readonly textless: boolean
}

interface Listing {
  readonly offers: readonly Offer[]
  readonly unread: boolean
}

/** Seasons whose listed pictures are remembered, so a preview and a pick can be answered. */
const REMEMBERED = 64
const MAX_REMOTE = 40
const MAX_FILES = 12
const PICTURE = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const NOT_A_POSTER = /(fanart|banner|logo|landscape|clearart|disc|backdrop)/i
const SEASON_NAMED = /^season(-specials|\d{2})/i

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const offer = (
  kind: Offer['kind'],
  source: string,
  language: string | null = null,
  textless = false,
): Offer => ({ id: hashKey(source), kind, source, language, textless })

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT'

export class SeasonCoverService {
  private readonly listed = new Map<string, ReadonlyMap<string, string>>()

  constructor(private readonly deps: SeasonCoverDeps) {}

  /** The source of a picture listed earlier; the image plane asks it. */
  sourceOf(itemId: string, season: number, coverId: string): string | undefined {
    return this.listed.get(`${itemId}:${season}`)?.get(coverId)
  }

  async list(seriesId: string, season: number, userId: string): Promise<MediaSeasonCovers> {
    const series = await this.series(seriesId, userId)
    const { offers, unread } = await this.offersOf(series, season)
    const chosen = (await this.deps.store.chosenCovers(series)).get(season)
    const chosenId = chosen === undefined ? null : hashKey(chosen.source)
    const automatic = series.seasonPosters?.[String(season)] ?? series.posterSource
    const revision = series.matchRev
    return {
      automaticUrl:
        automatic === null
          ? null
          : imagePathOf(series.id, coverImageKey(season, AUTOMATIC_COVER), revision),
      chosenId,
      covers: offers
        // The one already shown as automatic is not offered twice, unless it was chosen by hand.
        .filter((entry) => entry.source !== automatic || entry.id === chosenId)
        .map((entry) => ({
          id: entry.id,
          kind: entry.kind,
          language: entry.language,
          textless: entry.textless,
          previewUrl: imagePathOf(series.id, coverImageKey(season, entry.id)),
        })),
      unread,
    }
  }

  async set(
    input: {
      readonly seriesId: string
      readonly seasonNumber: number
      readonly coverId: string | null
    },
    caller: CapCaller,
  ): Promise<{ chosenId: string | null }> {
    const { seriesId, seasonNumber, coverId } = input
    const series = await this.series(seriesId, caller.userId)
    if (coverId === null) {
      await this.deps.db.deleteWhere(SEASON_COVERS, {
        where: { itemId: seriesId, season: seasonNumber },
      })
    } else {
      const source =
        this.sourceOf(seriesId, seasonNumber, coverId) ??
        (await this.listedNow(series, seasonNumber, coverId))
      await this.deps.db.upsertMany(
        SEASON_COVERS,
        ['itemId', 'season'],
        [
          {
            itemId: seriesId,
            season: seasonNumber,
            tmdbId: series.tmdbId,
            source,
            chosenBy: caller.userId,
            chosenAt: this.deps.now(),
          },
        ],
      )
    }
    await this.deps.audit.record({
      action: 'set-season-cover',
      actorUserId: caller.userId,
      subject: { kind: 'series', id: seriesId, label: series.title },
      outcome: 'ok',
      detail: { season: seasonNumber, cover: coverId ?? 'automatic' },
    })
    return { chosenId: coverId }
  }

  /** Lists again (the hub restarted since the sheet was opened) and finds the one asked for. */
  private async listedNow(series: ItemRow, season: number, coverId: string): Promise<string> {
    const { unread } = await this.offersOf(series, season)
    const source = this.sourceOf(series.id, season, coverId)
    if (source !== undefined) return source
    if (unread) throw new SeasonCoverError('source-unavailable', 'a source did not answer')
    throw new SeasonCoverError('unknown-cover', `season ${season} offers no ${coverId}`)
  }

  private async series(seriesId: string, userId: string): Promise<ItemRow> {
    const [row] = await this.deps.store.queryItems({ where: { id: seriesId }, limit: 1 })
    if (row === undefined || (await this.deps.store.visible(userId, [row])).length === 0) {
      throw new SeasonCoverError('unknown-item', `no item ${seriesId}`)
    }
    if (row.kind !== 'series') {
      throw new SeasonCoverError('not-a-series', `${seriesId} is ${row.kind}`)
    }
    return row
  }

  private async offersOf(series: ItemRow, season: number): Promise<Listing> {
    let unread = false
    const read = async <T>(source: string, ask: () => Promise<readonly T[]>): Promise<T[]> => {
      try {
        return [...(await ask())]
      } catch (error) {
        // A source that holds no such season has answered: there is nothing there.
        if (isHttp(error, 404)) return []
        unread = true
        this.deps.store.logger.warn('season covers: a source did not answer', {
          tags: { itemId: series.id },
          meta: { source, season, error: messageOf(error) },
        })
        return []
      }
    }
    const remote = [
      ...(await read('tmdb', async (): Promise<readonly ProviderPoster[]> => {
        const client = await this.deps.tmdbClient()
        return client === null || series.tmdbId === null
          ? []
          : tmdbSeasonPosters(client, series.tmdbId, season)
      })),
      ...(await read('fanart', async (): Promise<readonly ProviderPoster[]> => {
        const fanart = await this.deps.fanart()
        return fanart?.seasonPosters === undefined || series.tvdbId === null
          ? []
          : fanart.seasonPosters(series.tvdbId, season)
      })),
    ]
      .slice(0, MAX_REMOTE)
      .map((poster) => offer('season', poster.url, poster.language, poster.textless))
    const files = await read('folder', () => this.filesOf(series.id, season))
    const offers = [
      ...remote,
      ...(series.posterSource === null ? [] : [offer('series', series.posterSource)]),
      ...files.map((path) => offer('file', localCover(path))),
    ]
    const unique = [...new Map(offers.map((entry) => [entry.id, entry])).values()]
    const key = `${series.id}:${season}`
    this.listed.delete(key)
    this.listed.set(key, new Map(unique.map((entry) => [entry.id, entry.source])))
    for (const oldest of this.listed.keys()) {
      if (this.listed.size <= REMEMBERED) break
      this.listed.delete(oldest)
    }
    return { offers: unique, unread }
  }

  /** The picture files beside the season's episodes; an episode's own still is not one. */
  private async filesOf(seriesId: string, season: number): Promise<string[]> {
    const episodes = await this.deps.store.queryAllItems({ where: { parentId: seriesId } })
    const dirsOf = (rows: readonly ItemRow[]): Set<string> =>
      new Set(rows.flatMap((row) => (row.filePath === null ? [] : [dirname(row.filePath)])))
    const dirs = dirsOf(episodes.filter((row) => row.seasonNumber === season))
    // A folder that holds other seasons too: only a file named for a season is this one's.
    const shared = dirsOf(episodes.filter((row) => row.seasonNumber !== season))
    const found: string[] = []
    for (const dir of dirs) {
      const names = await readdir(dir).catch((error: unknown) => {
        if (isMissing(error)) return []
        throw error
      })
      const videos = names.flatMap((name) => {
        const extension = extname(name)
        return VIDEO_EXTENSIONS.has(extension.toLowerCase())
          ? [name.slice(0, -extension.length).toLowerCase()]
          : []
      })
      const seasonName = season === 0 ? /^season(-specials|00)/i : null
      for (const name of names.toSorted((a, b) => a.localeCompare(b))) {
        const lower = name.toLowerCase()
        if (!PICTURE.has(extname(lower)) || NOT_A_POSTER.test(lower)) continue
        if (videos.some((video) => lower.startsWith(video))) continue
        const own =
          lower.startsWith(`season${String(season).padStart(2, '0')}`) ||
          (seasonName?.test(lower) ?? false)
        if (shared.has(dir) ? !own : SEASON_NAMED.test(lower) && !own) continue
        found.push(join(dir, name))
      }
    }
    return found.slice(0, MAX_FILES)
  }
}

/** The two methods of the capability, for the person of the session. */
export function createSeasonCoverProvider(
  service: SeasonCoverService,
): Pick<IMediaLibraryProvider, 'listSeasonCovers' | 'setSeasonCover'> {
  return {
    listSeasonCovers: ({ seriesId, seasonNumber, caller }) =>
      service.list(seriesId, seasonNumber, caller.userId),
    setSeasonCover: ({ caller, ...input }) => service.set(input, caller),
  }
}
