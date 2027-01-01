import type { CapCaller, IMediaLibraryProvider } from '@dominevo/types'
import { createAgeLimitAdmin } from './age-limit-admin.js'
import { type AuditEvent, type AuditWriter, NO_AUDIT } from './audit-ledger.js'
import type { MediaOffline } from './offline/index.js'
import type { MediaFiles } from './files/provider.js'
import { LibraryBrowser } from './library-browser.js'
import type { LibraryStore } from './library-store.js'
import type { StreamingSearch } from './streaming.js'
import type { ScanController } from './scan-controller.js'
import type { SubtitleService } from './online-subtitles.js'
import type { MediaStreams } from './stream-session.js'
import type { CollectionService } from './collection-service.js'
import type { FollowService, SeesTitle } from './follow-service.js'
import type { DominevoUserRef } from './plex-users.js'
import { mintPlaybackLinksFor, type PlaybackLinkSigner } from './playback-link.js'

/** The input of a `systemCaller` method: the system's own call carries no person. */
type SystemCallable<M extends 'searchElsewhere' | 'searchSubtitles' | 'fetchSubtitle'> = Omit<
  Parameters<IMediaLibraryProvider[M]>[0],
  'caller'
> & { readonly caller?: CapCaller }

interface AuditedAction {
  readonly action: string
  readonly actor?: string
  readonly subject?: AuditEvent['subject']
  readonly detail?: AuditEvent['detail']
}

/**
 * Runs an action and writes one row for either outcome; a failure is recorded, then rethrown.
 * `skipReason` names an answer that accepted the request and did nothing: that is `skipped`
 * with its reason, never `ok`.
 */
export async function audited<T>(
  audit: AuditWriter,
  meta: AuditedAction,
  run: () => Promise<T>,
  skipReason?: (result: T) => string | undefined,
): Promise<T> {
  const base = {
    action: meta.action,
    ...(meta.actor === undefined ? {} : { actorUserId: meta.actor }),
    ...(meta.subject === undefined ? {} : { subject: meta.subject }),
    ...(meta.detail === undefined ? {} : { detail: meta.detail }),
  }
  // The writer's contract is "never throws"; a writer that breaks it must not change the answer
  // of the action it records, nor leave an unhandled rejection behind.
  const write = (event: AuditEvent): void => {
    try {
      void Promise.resolve(audit.record(event)).catch(() => {})
    } catch {
      // swallowed: see above
    }
  }
  let result: T
  try {
    result = await run()
  } catch (error) {
    write({
      ...base,
      outcome: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
  const skipped = skipReason?.(result)
  write(
    skipped === undefined
      ? { ...base, outcome: 'ok' }
      : { ...base, outcome: 'skipped', reason: skipped },
  )
  return result
}

/** The library without the streams (`stream-session.ts`), matching, files and offline copies. */
export type CatalogueProvider = Omit<
  IMediaLibraryProvider,
  | keyof MediaStreams
  | keyof MediaFiles
  | keyof MediaOffline['provider']
  | 'getMatch'
  | 'listMatchCandidates'
  | 'setMatch'
  | 'listSeasonCovers'
  | 'setSeasonCover'
>

/** The `media-library` capability over the store. A caller reads and writes only their own progress. */
export function createMediaLibraryProvider(
  store: LibraryStore,
  scans: ScanController,
  streaming: StreamingSearch,
  subtitles: SubtitleService,
  follows: FollowService,
  collections: CollectionService,
  signer: PlaybackLinkSigner,
  listUsers: () => Promise<readonly DominevoUserRef[]>,
  audit: AuditWriter = NO_AUDIT,
  browser: LibraryBrowser = new LibraryBrowser(store),
): CatalogueProvider {
  const ageLimits = createAgeLimitAdmin(store, browser, listUsers)
  // The follow list is the household's, the rule about who sees what is the store's. The addon that
  // looks for files asks without a session: it is served the whole list.
  const seenBy = async (caller: CapCaller | undefined): Promise<SeesTitle | undefined> =>
    caller === undefined ? undefined : store.titleRuleFor(caller.userId)
  return {
    listSeries: ({ limit, offset, language, caller }) =>
      store.listSeries(caller.userId, limit, offset, language),
    listMovies: ({ limit, offset, language, caller }) =>
      store.listMovies(caller.userId, limit, offset, language),
    listSeasons: ({ seriesId, caller }) => store.listSeasons(caller.userId, seriesId),
    listVideos: ({ limit, offset, language, caller }) =>
      store.listVideos(caller.userId, limit, offset, language),
    listAlbumVideos: ({ albumId, language, caller }) =>
      store.listAlbumVideos(caller.userId, albumId, language),
    listEpisodes: ({ seriesId, seasonNumber, language, caller }) =>
      store.listEpisodes(caller.userId, seriesId, seasonNumber, language),
    // The catalog is the household's; whether the series exists for this person is the browser's answer.
    listAbsentEpisodes: async ({ seriesId, seasonNumber, caller }) =>
      (await browser.sees(caller.userId, seriesId))
        ? follows.absentEpisodes(seriesId, seasonNumber)
        : null,
    getItem: ({ itemId, language, caller }) => store.getItem(caller.userId, itemId, language),
    getPlaybackLinks: async ({ itemId, caller }) =>
      (await mintPlaybackLinksFor({ store, signer }, caller.userId, itemId))?.links ?? null,
    search: ({ query, limit, language, caller }) =>
      store.search(caller.userId, query, limit, language),
    // The person a list is read for is the session's, never a field of the request; the request's
    // own fields are named one by one, so nothing else it carried reaches the list.
    browse: ({ section, language, limit, cursor, sort, filters, shelf, playable, caller }) =>
      browser.browse(caller.userId, {
        section,
        language,
        limit,
        cursor,
        shelf,
        playable,
        sort: sort === undefined ? undefined : { by: sort.by, direction: sort.direction },
        filters:
          filters === undefined
            ? undefined
            : {
                states: filters.states,
                genres: filters.genres,
                decades: filters.decades,
                ages: filters.ages,
                personId: filters.personId,
              },
      }),
    searchLibrary: ({ query, limit, language, caller }) =>
      browser.search(caller.userId, query, limit, language),
    // Nothing the library does not hold has a rating here, so a person with a limit is offered none of
    // it. The system's own call names no person.
    searchElsewhere: async ({
      query,
      limit,
      language,
      caller,
    }: SystemCallable<'searchElsewhere'>) => {
      if (caller !== undefined && (await store.ruleFor(caller.userId)).maxAge !== null) {
        store.logger.debug('titles outside the library not searched: the person has an age limit', {
          meta: { reason: 'age-limit', userId: caller.userId },
        })
        return []
      }
      return streaming.search(query, limit, language)
    },
    listRecentlyAdded: ({ limit, language, caller }) =>
      store.listRecentlyAdded(caller.userId, limit, language),
    listWatchlist: ({ limit, offset, language, caller }) =>
      browser.listWatchlist(caller.userId, { limit, offset, language }),
    setWatchlisted: ({ itemId, on, caller }) =>
      audited(
        audit,
        {
          action: on ? 'watchlist-add' : 'watchlist-remove',
          actor: caller.userId,
          subject: { kind: 'item', id: itemId },
        },
        () => store.setWatchlisted(caller.userId, itemId, on),
      ),
    getItemDetails: ({ itemId, language, caller }) =>
      store.getItemDetails(caller.userId, itemId, language),
    getProgress: ({ itemId, caller }) => store.getProgress(caller.userId, itemId),
    setProgress: ({ caller, ...input }) => store.setProgress(caller.userId, input),
    markWatched: ({ caller, ...input }) =>
      audited(
        audit,
        {
          action: 'mark-watched',
          actor: caller.userId,
          subject: { kind: 'item', id: input.itemId },
        },
        () => store.markWatched(caller.userId, input),
      ),
    listContinue: ({ limit, language, caller }) =>
      store.listContinue(caller.userId, limit, language),
    dismissContinue: ({ itemId, caller }) => store.dismissContinue(caller.userId, itemId),
    getPlaybackPrefs: ({ caller }) => store.getPlaybackPrefs(caller.userId),
    setPlaybackPrefs: ({ values, onlyUnset, caller }) =>
      store.setPlaybackPrefs(caller.userId, values, onlyUnset ?? false),
    getSeriesLanguage: ({ seriesId, caller }) => store.getSeriesLanguage(caller.userId, seriesId),
    setSeriesLanguage: ({ seriesId, caller, ...patch }) =>
      store.setSeriesLanguage(caller.userId, seriesId, patch),
    searchSubtitles: ({ itemId, language, caller }: SystemCallable<'searchSubtitles'>) =>
      audited(
        audit,
        {
          action: 'subtitle-search',
          subject: { kind: 'item', id: itemId },
          detail: language === undefined ? {} : { language },
        },
        () => subtitles.search(caller?.userId ?? null, itemId, language),
      ),
    fetchSubtitle: ({ itemId, fileId, language, caller }: SystemCallable<'fetchSubtitle'>) =>
      audited(
        audit,
        {
          action: 'subtitle-fetch',
          subject: { kind: 'item', id: itemId },
          detail: language === undefined ? {} : { language },
        },
        () => subtitles.fetch(caller?.userId ?? null, itemId, fileId, language),
      ),
    subtitleQuota: () => subtitles.quota(),
    getAgeLimit: async ({ caller }) => store.ageLimits.of(caller.userId),
    listAgeLimits: () => ageLimits.list(),
    setAgeLimit: ({ userId, maxAge, showUnrated, caller }) =>
      audited(
        audit,
        {
          action: 'age-limit',
          actor: caller.userId,
          subject: { kind: 'user', id: userId },
          detail: {
            ...(maxAge === undefined ? {} : { maxAge: maxAge ?? 'none' }),
            ...(showUnrated === undefined ? {} : { showUnrated }),
          },
        },
        () => ageLimits.set(userId, { maxAge, showUnrated }),
      ),
    rescan: () =>
      audited(
        audit,
        { action: 'rescan' },
        async () => ({ started: scans.start('manual') }),
        (result) => (result.started ? undefined : 'scan-already-running'),
      ),
    follow: ({ kind, ...input }) =>
      audited<Awaited<ReturnType<IMediaLibraryProvider['follow']>>>(
        audit,
        {
          action: 'follow',
          subject: { kind: kind ?? 'series', id: String(input.tmdbId ?? input.tvdbId ?? '') },
        },
        () =>
          kind === 'movie' && input.tmdbId !== undefined
            ? follows.followMovie({ tmdbId: input.tmdbId })
            : follows.follow(input),
      ),
    lookupSeries: (input) => follows.lookupSeries(input),
    unfollow: ({ id }) =>
      audited(audit, { action: 'unfollow', subject: { kind: 'follow', id } }, () =>
        follows.unfollow(id),
      ),
    listFollowed: async ({ caller }) => follows.listFollowed(await seenBy(caller)),
    wanted: async ({ caller, ...input }) => follows.wanted(input, await seenBy(caller)),
    followEpisodes: async ({ followId, caller }) =>
      follows.followEpisodes(followId, await seenBy(caller)),
    calendar: async ({ caller, ...input }) => follows.calendar(input, await seenBy(caller)),
    destination: ({ followId, season }) => follows.destination(followId, season),
    movieDestination: ({ tmdbId }) => follows.movieDestination(tmdbId),
    lookupMovies: async ({ caller, ...input }) => follows.lookupMovies(input, await seenBy(caller)),
    searchSeries: async ({ caller, ...input }) => follows.searchSeries(input, await seenBy(caller)),
    // One hidden from the person who asks belongs to nothing, like an item that is not there.
    getMovieCollection: async ({ itemId, caller }) => {
      const movie = await store.movieRow(caller.userId, itemId)
      return movie === undefined ? { kind: 'none' } : collections.ofMovie(movie.tmdbId, caller)
    },
    getCollection: ({ collectionId, caller }) => collections.get(collectionId, caller),
    listCollections: ({ caller }) => collections.list(caller),
    searchCollections: ({ term, caller }) => collections.search(term, caller),
    followCollection: ({ collectionId, caller }) =>
      audited(
        audit,
        {
          action: 'follow',
          actor: caller.userId,
          subject: { kind: 'collection', id: String(collectionId) },
        },
        () => collections.follow(collectionId, caller),
      ),
    unfollowCollection: ({ collectionId }) =>
      audited(
        audit,
        { action: 'unfollow', subject: { kind: 'collection', id: String(collectionId) } },
        () => collections.unfollow(collectionId),
      ),
    refreshCollection: ({ collectionId, caller }) => collections.refresh(collectionId, caller),
    rescanPath: ({ path }) =>
      audited(audit, { action: 'rescan-path', detail: { path } }, () => follows.rescanPath(path)),
    getScanStatus: async () => scans.status(),
  }
}

/** The provider, with every sign that someone is playing also told to the analysis gate. */
export function withPlaybackSignal<
  P extends Pick<IMediaLibraryProvider, 'setProgress' | 'openStream' | 'renewStream'>,
>(provider: P, onPlayback: () => void): P {
  return {
    ...provider,
    setProgress: (input) => {
      onPlayback()
      return provider.setProgress(input)
    },
    openStream: (input) => {
      onPlayback()
      return provider.openStream(input)
    },
    renewStream: (input) => {
      onPlayback()
      return provider.renewStream(input)
    },
  }
}
