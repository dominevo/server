import type { IMediaLibraryProvider } from '@dominevo/types'
import { type AuditEvent, type AuditWriter, NO_AUDIT } from './audit-ledger.js'
import type { LibraryStore } from './library-store.js'
import type { StreamingSearch } from './streaming.js'
import type { ScanController } from './scan-controller.js'
import type { SubtitleService } from './online-subtitles.js'
import type { FollowService } from './follow-service.js'
import { HUB_PLANE_BASE } from './library-store.js'
import { buildPlaybackLinks } from './playback-link.js'

/** How the provider mints a playback link: the signing secret (or `null`, deferred) and the clock. */
export interface PlaybackLinkSigner {
  readonly secret: () => Promise<string | null>
  readonly now: () => number
}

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

/** The `media-library` capability over the store. A caller reads and writes only their own progress. */
export function createMediaLibraryProvider(
  store: LibraryStore,
  scans: ScanController,
  streaming: StreamingSearch,
  subtitles: SubtitleService,
  follows: FollowService,
  signer: PlaybackLinkSigner,
  audit: AuditWriter = NO_AUDIT,
): IMediaLibraryProvider {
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
    getItem: ({ itemId, language, caller }) => store.getItem(caller.userId, itemId, language),
    getPlaybackLinks: async ({ itemId, caller }) => {
      const source = await store.playbackLinkSource(caller.userId, itemId)
      if (source === null) return null
      const secret = await signer.secret()
      if (secret === null)
        throw new Error('playback links are unavailable: the signing secret is not ready')
      return buildPlaybackLinks({
        planeBase: HUB_PLANE_BASE,
        itemId,
        sidecarIds: source.sidecarIds,
        durationMs: source.durationMs,
        secret,
        nowMs: signer.now(),
      })
    },
    search: ({ query, limit, language, caller }) =>
      store.search(caller.userId, query, limit, language),
    searchElsewhere: ({ query, limit, language }) => streaming.search(query, limit, language),
    listRecentlyAdded: ({ limit, language, caller }) =>
      store.listRecentlyAdded(caller.userId, limit, language),
    listWatchlist: ({ limit, offset, language, caller }) =>
      store.listWatchlist(caller.userId, limit, offset, language),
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
    searchSubtitles: ({ itemId, language }) =>
      audited(
        audit,
        {
          action: 'subtitle-search',
          subject: { kind: 'item', id: itemId },
          detail: language === undefined ? {} : { language },
        },
        () => subtitles.search(itemId, language),
      ),
    fetchSubtitle: ({ itemId, fileId, language }) =>
      audited(
        audit,
        {
          action: 'subtitle-fetch',
          subject: { kind: 'item', id: itemId },
          detail: language === undefined ? {} : { language },
        },
        () => subtitles.fetch(itemId, fileId, language),
      ),
    subtitleQuota: () => subtitles.quota(),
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
    listFollowed: () => follows.listFollowed(),
    wanted: (input) => follows.wanted(input),
    followEpisodes: ({ followId }) => follows.followEpisodes(followId),
    calendar: (input) => follows.calendar(input),
    destination: ({ followId, season }) => follows.destination(followId, season),
    movieDestination: ({ tmdbId }) => follows.movieDestination(tmdbId),
    lookupMovies: (input) => follows.lookupMovies(input),
    searchSeries: (input) => follows.searchSeries(input),
    rescanPath: ({ path }) =>
      audited(audit, { action: 'rescan-path', detail: { path } }, () => follows.rescanPath(path)),
    getScanStatus: async () => scans.status(),
  }
}

/** The provider, with every progress write also telling the analysis gate that someone is playing. */
export function withPlaybackSignal<P extends Pick<IMediaLibraryProvider, 'setProgress'>>(
  provider: P,
  onPlayback: () => void,
): P {
  return {
    ...provider,
    setProgress: (input) => {
      onPlayback()
      return provider.setProgress(input)
    },
  }
}
