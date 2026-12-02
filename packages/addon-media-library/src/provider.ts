import type { IMediaLibraryProvider } from '@dominevo/types'
import type { LibraryStore } from './library-store.js'
import type { ScanController } from './scan-controller.js'

/** The `media-library` capability over the store. A caller reads and writes only their own progress. */
export function createMediaLibraryProvider(
  store: LibraryStore,
  scans: ScanController,
): IMediaLibraryProvider {
  return {
    listSeries: ({ limit, offset, caller }) => store.listSeries(caller.userId, limit, offset),
    listMovies: ({ limit, offset, caller }) => store.listMovies(caller.userId, limit, offset),
    listSeasons: ({ seriesId, caller }) => store.listSeasons(caller.userId, seriesId),
    listEpisodes: ({ seriesId, seasonNumber, caller }) =>
      store.listEpisodes(caller.userId, seriesId, seasonNumber),
    getItem: ({ itemId, caller }) => store.getItem(caller.userId, itemId),
    search: ({ query, limit, caller }) => store.search(caller.userId, query, limit),
    listRecentlyAdded: ({ limit, caller }) => store.listRecentlyAdded(caller.userId, limit),
    getProgress: ({ itemId, caller }) => store.getProgress(caller.userId, itemId),
    setProgress: ({ caller, ...input }) => store.setProgress(caller.userId, input),
    markWatched: ({ caller, ...input }) => store.markWatched(caller.userId, input),
    listContinue: ({ limit, caller }) => store.listContinue(caller.userId, limit),
    rescan: async () => ({ started: scans.start('manual') }),
    getScanStatus: async () => scans.status(),
  }
}
