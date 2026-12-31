import type { IScopedLogger } from '@dominevo/types'
import type { MediaMatchSource } from '@dominevo/types'
import type { AuditWriter } from './audit-ledger.js'
import { chosenIdOf, withoutMatch } from './chosen-items.js'
import { foldTitle, sortKey } from './naming.js'
import type { MatchCache, MatchEntry } from './match-cache.js'
import { type PinnedIds } from './pins.js'
import {
  ProviderAuthError,
  type IdentifyKind,
  type ImageProvider,
  type LookupIds,
  type LookupKey,
  type MetadataProvider,
  type ProviderEpisode,
  type ProviderMatch,
} from './metadata.js'
import type { NewItem } from './new-item.js'
import {
  localEpisode,
  localMovie,
  localSeries,
  type LocalFields,
  type LocalReader,
  NO_LOCAL,
  seriesDirOf,
} from './sidecars.js'
import { DEFAULT_METADATA_ORDER, type MetadataStep } from './settings.js'
import { TMDB_ID } from './tmdb.js'

/** The default order when settings name none (D1125): files next to the media, the arr app, then online. */
export const DEFAULT_STEPS: readonly MetadataStep[] = DEFAULT_METADATA_ORDER

/** After this many failed calls in one scan a provider is left alone until the next scan. */
const PROVIDER_FAILURE_LIMIT = 3

export interface EnrichDeps {
  readonly reader: LocalReader
  readonly providers: readonly MetadataProvider[]
  /** Providers of pictures only, asked for the ids earlier steps settled. */
  readonly images?: readonly ImageProvider[]
  readonly cache: MatchCache
  readonly logger: IScopedLogger
  /** Ids pinned onto items from outside (a Plex import, an admin's identify), by item id. */
  readonly pins?: ReadonlyMap<string, PinnedIds>
  /** The audit record: an identify that asked a provider (a cache miss) lands here, once per answer. */
  readonly audit?: AuditWriter
  /** Called after each item: the scan saves the matches found so far, so a crash keeps them. */
  readonly checkpoint?: () => Promise<void>
  /** Told of a series or movie left without a TMDB id by a provider that did not answer. Must not throw. */
  readonly onUnnamed?: (item: NewItem) => void
  /** The language of the base text a translating provider answers; part of its cache keys. */
  readonly language?: string
  /** The titles people chose, TMDB id by series or movie id. Each wins over every other source. */
  readonly chosen?: ReadonlyMap<string, number>
  /** Told of an item TMDB did not answer for. Must not throw. */
  readonly onMissed?: (item: NewItem) => void
}

type Fields = LocalFields

function fill(into: Fields, from: Fields): Fields {
  return {
    title: into.title ?? from.title,
    year: into.year ?? from.year,
    overview: into.overview ?? from.overview,
    translations: into.translations ?? from.translations,
    details: into.details ?? from.details,
    tvdbId: into.tvdbId ?? from.tvdbId,
    tmdbId: into.tmdbId ?? from.tmdbId,
    imdbId: into.imdbId ?? from.imdbId,
    poster: into.poster ?? from.poster,
    fanart: into.fanart ?? from.fanart,
    seasonPosters: mergeSeasonPosters(into.seasonPosters, from.seasonPosters),
    season: into.season ?? from.season,
    episode: into.episode ?? from.episode,
  }
}

/** Per season, the earlier step's poster stays; a later step only fills the seasons still without one. */
function mergeSeasonPosters(
  into: Fields['seasonPosters'],
  from: Fields['seasonPosters'],
): Fields['seasonPosters'] {
  if (from === null) return into
  if (into === null) return from
  return { ...from, ...into }
}

function isArr(item: NewItem): boolean {
  return item.sourceId.startsWith('arr-')
}

/** What the arr app said about the item; a made-up title is no answer. */
function arrLayer(item: NewItem): Fields {
  if (!isArr(item)) return NO_LOCAL
  return {
    ...NO_LOCAL,
    title: item.titlePlaceholder ? null : item.title,
    year: item.year,
    overview: item.overview,
    tvdbId: item.tvdbId,
    tmdbId: item.tmdbId,
    imdbId: item.imdbId,
    poster: item.posterSource,
    fanart: item.fanartSource,
  }
}

/** What an import or an admin pinned: ids only. Asked after local files and the arr app, before any online guess. */
function pinLayer(pins: ReadonlyMap<string, PinnedIds> | undefined, item: NewItem): Fields {
  const pin = pins?.get(item.id)
  return pin === undefined
    ? NO_LOCAL
    : {
        ...NO_LOCAL,
        tvdbId: pin.tvdbId,
        tmdbId: pin.tmdbId,
        imdbId: pin.imdbId,
      }
}

/** What the file name and folder said: the last step, always on. */
function fileLayer(item: NewItem): Fields {
  return {
    ...NO_LOCAL,
    title: item.title,
    year: isArr(item) ? null : item.year,
  }
}

const DEFAULT_LOOKUP_BY: readonly LookupKey[] = ['tvdbId', 'imdbId']

/** What one provider match says about a series or movie, per field. */
function fieldsOfMatch(match: ProviderMatch): Fields {
  return {
    ...NO_LOCAL,
    title: match.title,
    year: match.year,
    overview: match.overview,
    translations: match.translations ?? null,
    details: match.details ?? null,
    tvdbId: match.tvdbId,
    tmdbId: match.tmdbId,
    imdbId: match.imdbId,
    poster: match.poster,
    fanart: match.fanart,
    seasonPosters: match.seasonPosters ?? null,
  }
}

/** Only the ids a provider understands are handed to it. */
function usable(provider: MetadataProvider, ids: LookupIds): LookupIds {
  const keys = provider.lookupBy ?? DEFAULT_LOOKUP_BY
  return {
    tvdbId: keys.includes('tvdbId') ? ids.tvdbId : null,
    imdbId: keys.includes('imdbId') ? ids.imdbId : null,
    tmdbId: keys.includes('tmdbId') ? ids.tmdbId : null,
  }
}

/** The pinned id a provider resolves natively: a pin holding it is final, a pin of other ids is not. */
const OWN_ID_KEY: Readonly<Record<string, LookupKey | undefined>> = {
  tmdb: 'tmdbId',
  tvdb: 'tvdbId',
  omdb: 'imdbId',
}

function hasId(ids: LookupIds): boolean {
  return ids.tvdbId !== null || ids.imdbId !== null || ids.tmdbId !== null
}

class Enricher {
  private readonly failures = new Map<string, number>()
  private readonly seriesMatch = new Map<string, ProviderMatch | null>()
  private readonly matches = new Map<string, Promise<ProviderMatch | null>>()
  /** The items a provider was to be asked about and gave no answer for, not even an old one. */
  private readonly unanswered = new Set<string>()
  /** The items TMDB itself gave no answer for. */
  private readonly missed = new Set<string>()

  constructor(
    private readonly steps: readonly MetadataStep[],
    private readonly deps: EnrichDeps,
  ) {}

  /** Too many failures this scan: it is asked nothing more, and what it said before still stands. */
  private paused(id: string): boolean {
    return (this.failures.get(id) ?? 0) >= PROVIDER_FAILURE_LIMIT
  }

  private noteUnanswered(provider: MetadataProvider, itemId: string): void {
    this.unanswered.add(itemId)
    if (provider.id === TMDB_ID) this.missed.add(itemId)
  }

  private provider(id: string): MetadataProvider | null {
    return this.deps.providers.find((entry) => entry.id === id) ?? null
  }

  /**
   * The cache namespace of a provider. A translating one answers its base text in the server's
   * language, so that language is part of the key: changing it asks again instead of serving the old
   * language for the cache lifetime.
   */
  private keyOf(provider: MetadataProvider): string {
    return provider.translates === true && this.deps.language !== undefined
      ? `${provider.id}@${this.deps.language}`
      : provider.id
  }

  private imageProvider(id: string): ImageProvider | null {
    return this.deps.images?.find((entry) => entry.id === id) ?? null
  }

  /**
   * The pictures an image-only provider holds for the ids settled so far. Only poster and fanart are
   * taken, and `fill` keeps whatever an earlier step already gave. Cached like a match (an answer of
   * "nothing" too), so a rescan does not ask again.
   */
  private async imageLayer(provider: ImageProvider, item: NewItem, acc: Fields): Promise<Fields> {
    const kind = item.kind === 'movie' ? 'movie' : 'series'
    const keys = provider.lookupBy
    const ids: LookupIds = {
      tvdbId: keys.includes('tvdbId') ? acc.tvdbId : null,
      imdbId: keys.includes('imdbId') ? acc.imdbId : null,
      tmdbId: keys.includes('tmdbId') ? acc.tmdbId : null,
    }
    if (!hasId(ids)) return NO_LOCAL
    const key = `${provider.id}:images:${kind}:${ids.tvdbId ?? ''}:${ids.imdbId ?? ''}:${ids.tmdbId ?? ''}`
    const known = this.deps.cache.getMatch(key)
    if (known !== null) {
      return known.found
        ? {
            ...NO_LOCAL,
            poster: known.match.poster,
            fanart: known.match.fanart,
          }
        : NO_LOCAL
    }
    if (this.paused(provider.id)) return NO_LOCAL
    try {
      const found = await provider.images(kind, ids)
      this.deps.cache.putMatch(
        key,
        found === null
          ? { found: false }
          : {
              found: true,
              match: {
                providerId: provider.id,
                remoteId: key,
                title: '',
                year: null,
                overview: null,
                tvdbId: null,
                tmdbId: null,
                imdbId: null,
                poster: found.poster,
                fanart: found.fanart,
              },
            },
      )
      return found === null ? NO_LOCAL : { ...NO_LOCAL, poster: found.poster, fanart: found.fanart }
    } catch (error) {
      this.failed(provider.id, item.id, error)
      return NO_LOCAL
    }
  }

  /**
   * One row per identify that ASKED a provider (a cache miss): series and movies only, and a
   * rescan answered from the cache stays silent. An answer of "nothing" is `skipped`, not absent.
   */
  private noteIdentify(
    item: NewItem,
    providerId: string,
    mode: 'pinned-id' | 'title',
    match: ProviderMatch | null,
  ): void {
    if (item.kind !== 'series' && item.kind !== 'movie') return
    void this.deps.audit?.record({
      action: 'identify',
      subject: { kind: item.kind, id: item.id, label: item.title },
      outcome: match === null ? 'skipped' : 'ok',
      ...(match === null ? { reason: 'no-match' } : {}),
      detail: {
        provider: providerId,
        mode,
        ...(match?.tmdbId != null ? { tmdbId: match.tmdbId } : {}),
        ...(match?.tvdbId != null ? { tvdbId: match.tvdbId } : {}),
      },
    })
  }

  private noteIdentifyFailed(
    item: NewItem,
    providerId: string,
    mode: 'pinned-id' | 'title',
    error: unknown,
  ): void {
    if (item.kind !== 'series' && item.kind !== 'movie') return
    void this.deps.audit?.record({
      action: 'identify',
      subject: { kind: item.kind, id: item.id, label: item.title },
      outcome: 'failed',
      reason: error instanceof Error ? error.message : String(error),
      detail: { provider: providerId, mode },
    })
  }

  private failed(id: string, itemId: string, error: unknown): void {
    if (error instanceof ProviderAuthError) {
      // The credential is refused: say so once, and leave the provider alone for the rest of the scan.
      if (!this.paused(id)) {
        this.failures.set(id, PROVIDER_FAILURE_LIMIT)
        this.deps.logger.warn(error.message, {
          meta: { provider: id, pausedForThisScan: true },
        })
      }
      return
    }
    const count = (this.failures.get(id) ?? 0) + 1
    this.failures.set(id, count)
    this.deps.logger.warn('metadata provider failed: the field is left to the next step', {
      tags: { itemId },
      meta: {
        provider: id,
        error: error instanceof Error ? error.message : String(error),
        ...(count >= PROVIDER_FAILURE_LIMIT ? { pausedForThisScan: true } : {}),
      },
    })
  }

  /**
   * Whether a match was cached before this provider's answers carried what they carry today: it is
   * asked again, so a rollout does not wait out the cache lifetime. Until that ask is answered the
   * match is still the best answer there is.
   */
  private predatesAnswers(provider: MetadataProvider, key: string, known: MatchEntry): boolean {
    if (!known.found) return false
    const { match } = known
    return (
      (provider.translates === true && match.translations === undefined) ||
      (provider.providesDetails === true && match.details === undefined) ||
      (provider.providesSeasonPosters === true &&
        key.includes(':series:') &&
        match.seasonPosters === undefined) ||
      (provider.providesTrailers === true &&
        key.includes(':movie:') &&
        match.details?.trailer === undefined)
    )
  }

  /**
   * The match under `key`: the cached one, else what `ask` answers, once per scan. An ask that fails,
   * or that a paused provider is spared, gives the match already known, and the cache keeps it as it
   * was: the next scan asks again.
   */
  private async matchOf(
    provider: MetadataProvider,
    item: NewItem,
    key: string,
    mode: 'pinned-id' | 'title',
    ask: () => Promise<ProviderMatch | null>,
  ): Promise<ProviderMatch | null> {
    const entry = this.deps.cache.getMatch(key)
    const known = entry !== null && entry.found ? entry.match : null
    if (entry !== null && !this.predatesAnswers(provider, key, entry)) return known
    const pending = this.matches.get(key)
    if (pending !== undefined) return pending
    if (this.paused(provider.id)) {
      if (known === null) this.noteUnanswered(provider, item.id)
      return known
    }
    const run = (async (): Promise<ProviderMatch | null> => {
      try {
        const match = await ask()
        this.deps.cache.putMatch(key, match === null ? { found: false } : { found: true, match })
        this.noteIdentify(item, provider.id, mode, match)
        return match
      } catch (error) {
        this.failed(provider.id, item.id, error)
        this.noteIdentifyFailed(item, provider.id, mode, error)
        if (known === null) this.noteUnanswered(provider, item.id)
        return known
      }
    })()
    this.matches.set(key, run)
    return run
  }

  /** A pinned id is asked for directly: an answer of "nothing" is final, never turned into a title guess. */
  private async lookup(
    provider: MetadataProvider,
    ask: NonNullable<MetadataProvider['lookup']>,
    item: NewItem,
    kind: IdentifyKind,
    pin: LookupIds,
  ): Promise<ProviderMatch | null> {
    const key = `${this.keyOf(provider)}:lookup:${kind}:${pin.tvdbId ?? ''}:${pin.imdbId ?? ''}:${pin.tmdbId ?? ''}`
    return this.matchOf(provider, item, key, 'pinned-id', () => ask(kind, pin))
  }

  /**
   * Which ids a pinned item is looked up by. What the arr app or a sidecar file said (`held`) wins per
   * id: when it gave one, the pin's ids are not asked at all, so the metadata never comes from another
   * show than the id the item keeps.
   */
  private lookupAsk(
    provider: MetadataProvider,
    item: NewItem,
    held: LookupIds,
  ): { readonly ids: LookupIds; readonly fromPin: boolean } | null {
    // A provider that names its lookup ids (`lookupBy`) is also asked for ids the arr app or a sidecar gave.
    const pin =
      this.deps.pins?.get(item.id) ??
      (provider.lookupBy === undefined ? undefined : { tvdbId: null, tmdbId: null, imdbId: null })
    if (provider.lookup === undefined || pin === undefined) return null
    const fromHeld = usable(provider, held)
    const fromPin = usable(provider, pin)
    if (!hasId(fromPin) && !hasId(fromHeld)) return null
    if (hasId(fromHeld)) return { ids: fromHeld, fromPin: false }
    return { ids: fromPin, fromPin: true }
  }

  private async identify(
    provider: MetadataProvider,
    item: NewItem,
    title: string,
    year: number | null,
    held: LookupIds,
  ): Promise<ProviderMatch | null> {
    const kind = item.kind === 'movie' ? 'movie' : 'series'
    const chosen = chosenIdOf(this.deps.chosen, item)
    if (chosen !== undefined) {
      // Asked by id or not at all: a title search would answer whatever the file name suggests.
      const ids = usable(provider, { ...held, tmdbId: chosen })
      if (provider.lookup === undefined || !hasId(ids)) return null
      return this.lookup(provider, provider.lookup.bind(provider), item, kind, ids)
    }
    const ask = this.lookupAsk(provider, item, held)
    if (provider.lookup !== undefined && ask !== null) {
      const found = await this.lookup(provider, provider.lookup.bind(provider), item, kind, ask.ids)
      // A pin holding THIS provider's own id is final; a pin of foreign ids it cannot resolve, and an id the
      // arr or a sidecar gave, fall back to the title search.
      if (found !== null) return found
      if (ask.fromPin) {
        const own = OWN_ID_KEY[provider.id]
        if (own === undefined || ask.ids[own] !== null) return found
        this.deps.logger.info('a pin of foreign ids found nothing: asking by title instead', {
          meta: { provider: provider.id, item: item.id, title, ids: ask.ids },
        })
      }
    }
    const key = `${this.keyOf(provider)}:id2:${kind}:${foldTitle(title)}:${year ?? 0}`
    return this.matchOf(provider, item, key, 'title', () => provider.identify(kind, title, year))
  }

  private async episodesOf(
    provider: MetadataProvider,
    item: NewItem,
    match: ProviderMatch,
  ): Promise<readonly ProviderEpisode[]> {
    const key = `${this.keyOf(provider)}:eps:${match.remoteId}`
    const known = this.deps.cache.getEpisodes(key)
    // A list cached before episodes carried their details is asked again, once.
    const predatesDetails =
      provider.providesDetails === true &&
      known !== null &&
      known.episodes.some((entry) => entry.details === undefined)
    if (known !== null && !predatesDetails) return known.episodes
    if (this.paused(provider.id)) {
      if (known === null) this.noteUnanswered(provider, item.id)
      return known?.episodes ?? []
    }
    try {
      const episodes = await provider.episodes(match)
      this.deps.cache.putEpisodes(key, { episodes: [...episodes] })
      return episodes
    } catch (error) {
      this.failed(provider.id, item.id, error)
      if (known === null) this.noteUnanswered(provider, item.id)
      // A list cached before details were kept is still the better answer than none.
      return known?.episodes ?? []
    }
  }

  private async onlineLayer(
    provider: MetadataProvider,
    item: NewItem,
    acc: Fields,
    resolved: ReadonlyMap<string, NewItem>,
    held: LookupIds,
  ): Promise<Fields> {
    if (item.kind !== 'episode') {
      const match = await this.identify(
        provider,
        item,
        acc.title ?? item.title,
        acc.year ?? item.year,
        held,
      )
      this.seriesMatch.set(`${provider.id}:${item.id}`, match)
      return match === null ? NO_LOCAL : fieldsOfMatch(match)
    }
    const parent = item.parentId === null ? undefined : resolved.get(item.parentId)
    if (parent === undefined || item.seasonNumber === null || item.episodeNumber === null) {
      return NO_LOCAL
    }
    const known = this.seriesMatch.get(`${provider.id}:${parent.id}`)
    const match =
      known !== undefined
        ? known
        : await this.identify(provider, parent, parent.title, parent.year, {
            tvdbId: parent.tvdbId,
            imdbId: parent.imdbId,
            tmdbId: parent.tmdbId,
          })
    if (match === null) return NO_LOCAL
    const found = (await this.episodesOf(provider, item, match)).find(
      (entry) => entry.season === item.seasonNumber && entry.episode === item.episodeNumber,
    )
    if (found === undefined) return NO_LOCAL
    return {
      ...NO_LOCAL,
      title: found.title,
      overview: found.overview,
      poster: found.still,
      details: found.details ?? null,
    }
  }

  /**
   * After the chain: a provider that found nothing on its turn is asked again by id when a later one
   * supplied an id it understands (TMDB runs before TVDB, so it never saw the tvdb or imdb id TVDB gave).
   * Only while TMDB's own id is still unknown, and never for a pinned item (a pin's answer is final).
   */
  private async askAgainByIds(item: NewItem, acc: Fields): Promise<Fields> {
    if (item.kind === 'episode' || acc.tmdbId !== null || this.deps.pins?.has(item.id) === true) {
      // A chosen item holds its TMDB id from the start, so it never gets here.
      return NO_LOCAL
    }
    const gained: LookupIds = {
      tvdbId: acc.tvdbId,
      imdbId: acc.imdbId,
      tmdbId: null,
    }
    if (!hasId(gained)) return NO_LOCAL
    let out = NO_LOCAL
    for (const step of this.steps) {
      const provider = this.provider(step)
      if (provider === null || provider.lookup === undefined || !this.canAsk(provider, item))
        continue
      if (this.seriesMatch.get(`${provider.id}:${item.id}`) !== null) continue
      const ids = usable(provider, gained)
      if (!hasId(ids)) continue
      const kind = item.kind === 'movie' ? 'movie' : 'series'
      const found = await this.lookup(provider, provider.lookup.bind(provider), item, kind, ids)
      if (found === null) continue
      this.seriesMatch.set(`${provider.id}:${item.id}`, found)
      this.deps.logger.info(
        'a provider that missed by title found the item by the ids a later one gave',
        {
          meta: { provider: provider.id, item: item.id },
        },
      )
      out = fill(out, fieldsOfMatch(found))
    }
    return out
  }

  private canAsk(provider: MetadataProvider, item: NewItem): boolean {
    return provider.kinds.includes(item.kind === 'movie' ? 'movie' : 'series')
  }

  private needsOnline(provider: MetadataProvider, item: NewItem, acc: Fields): boolean {
    if (item.kind === 'episode') {
      return (
        acc.overview === null ||
        acc.poster === null ||
        (provider.providesDetails === true && acc.details === null) ||
        (item.titlePlaceholder && acc.title === null)
      )
    }
    // A provider that translates is asked even when the text is already there: the other languages
    // are what an item the arr app described cannot have. (Episodes stay in one language.)
    return (
      acc.overview === null ||
      acc.poster === null ||
      (provider.translates === true && acc.translations === null) ||
      (provider.providesDetails === true && acc.details === null)
    )
  }

  private async localLayer(
    item: NewItem,
    firstEpisodeFile: ReadonlyMap<string, string>,
  ): Promise<Fields> {
    const { reader } = this.deps
    if (item.kind === 'series') {
      const file = firstEpisodeFile.get(item.id)
      return file === undefined ? NO_LOCAL : localSeries(reader, seriesDirOf(file))
    }
    if (item.filePath === null) return NO_LOCAL
    return item.kind === 'movie'
      ? localMovie(reader, item.filePath)
      : localEpisode(reader, item.filePath)
  }

  async resolve(
    item: NewItem,
    resolved: ReadonlyMap<string, NewItem>,
    firstEpisodeFile: ReadonlyMap<string, string>,
  ): Promise<NewItem> {
    const chosen = chosenIdOf(this.deps.chosen, item)
    let acc: Fields =
      chosen === undefined || item.kind === 'episode' ? NO_LOCAL : { ...NO_LOCAL, tmdbId: chosen }
    let source: MediaMatchSource | null = chosen === undefined ? null : 'chosen'
    /** Adds a layer, and remembers the first one that gave an id: that is where the match comes from. */
    const add = (layer: Fields, from: MediaMatchSource): void => {
      acc = fill(acc, layer)
      if (source === null && hasId(acc)) source = from
    }
    let pinned = false
    let held: LookupIds = { tvdbId: null, imdbId: null, tmdbId: null }
    const applyPin = (): void => {
      if (pinned || chosen !== undefined) return
      pinned = true
      held = { tvdbId: acc.tvdbId, imdbId: acc.imdbId, tmdbId: acc.tmdbId }
      add(pinLayer(this.deps.pins, item), 'folder')
    }
    for (const step of chosen === undefined ? this.steps : chosenSteps(this.steps)) {
      if (step === 'local') add(await this.localLayer(item, firstEpisodeFile), 'sidecar')
      else if (step === 'arr') add(arrLayer(item), 'library-manager')
      else {
        applyPin()
        // A chosen item's ids all descend from the chosen one, so each provider is handed the latest.
        if (chosen !== undefined) held = { tvdbId: acc.tvdbId, imdbId: acc.imdbId, tmdbId: chosen }
        const images = this.imageProvider(step)
        const provider = this.provider(step)
        if (
          images !== null &&
          item.kind !== 'episode' &&
          images.kinds.includes(item.kind === 'movie' ? 'movie' : 'series') &&
          (acc.poster === null || acc.fanart === null)
        ) {
          add(await this.imageLayer(images, item, acc), 'title')
        } else if (
          provider !== null &&
          this.canAsk(provider, item) &&
          this.needsOnline(provider, item, acc)
        ) {
          add(await this.onlineLayer(provider, item, acc, resolved, held), 'title')
        }
      }
    }
    applyPin()
    add(await this.askAgainByIds(item, acc), 'title')
    // No TMDB to ask (its token or its step was taken away): what was read for the choice stays.
    if (chosen !== undefined && this.provider(TMDB_ID) === null) this.missed.add(item.id)
    acc = fill(acc, fileLayer(item))
    const title = acc.title ?? item.title
    if (item.kind !== 'episode' && acc.tmdbId === null && this.unanswered.has(item.id)) {
      this.deps.onUnnamed?.(item)
    }
    if (this.missed.has(item.id) || (item.parentId !== null && this.missed.has(item.parentId)))
      this.deps.onMissed?.(item)
    return {
      ...item,
      title,
      sortTitle: sortKey(title),
      titleFold: foldTitle(title),
      year: acc.year,
      overview: acc.overview,
      translations: acc.translations,
      details: acc.details,
      tvdbId: acc.tvdbId,
      tmdbId: acc.tmdbId,
      imdbId: acc.imdbId,
      posterSource: acc.poster,
      fanartSource: acc.fanart,
      seasonPosters: item.kind === 'series' ? acc.seasonPosters : null,
      seasonNumber: item.seasonNumber ?? acc.season,
      episodeNumber: item.episodeNumber ?? acc.episode,
      matchSource:
        item.kind === 'series' || item.kind === 'movie'
          ? acc.tmdbId === null
            ? 'none'
            : (source ?? 'title')
          : null,
    }
  }
}

/** The order for a chosen item: TMDB, which owns the id, then the other online providers; no source of its own. */
function chosenSteps(steps: readonly MetadataStep[]): readonly MetadataStep[] {
  return ['tmdb', ...steps.filter((step) => step !== 'local' && step !== 'arr' && step !== 'tmdb')]
}

/**
 * Resolve every item's metadata per field, first answer wins, in the order of `steps`
 * (default: sidecar files, the arr app, online providers) and the file name last (D1125).
 * Series and movies go first so an episode finds its show already identified.
 */
export async function enrichItems(
  items: readonly NewItem[],
  steps: readonly MetadataStep[],
  deps: EnrichDeps,
): Promise<NewItem[]> {
  const own = withoutMatch(items, deps.chosen)
  const firstEpisodeFile = new Map<string, string>()
  for (const item of own) {
    if (item.kind === 'episode' && item.parentId !== null && item.filePath !== null) {
      if (!firstEpisodeFile.has(item.parentId)) firstEpisodeFile.set(item.parentId, item.filePath)
    }
  }
  const enricher = new Enricher(steps, deps)
  const resolved = new Map<string, NewItem>()
  // An album and a video are described by their own folder and files: no sidecar step, no arr, no online lookup.
  const unlooked = own.filter((item) => item.kind === 'album' || item.kind === 'video')
  if (unlooked.length > 0) {
    deps.logger.info('albums and videos skip online metadata lookups', {
      meta: { items: unlooked.length },
    })
  }
  const ordered = [
    ...own.filter((item) => item.kind === 'series' || item.kind === 'movie'),
    ...own.filter((item) => item.kind === 'episode'),
  ]
  for (const item of ordered) {
    resolved.set(item.id, await enricher.resolve(item, resolved, firstEpisodeFile))
    await deps.checkpoint?.()
  }
  return own.map((item) => resolved.get(item.id) ?? item)
}
