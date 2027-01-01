/** The `media-youtube` provider: the cap's methods over the service. The person is the caller, always. */
import type { IMediaYoutubeProvider } from '@dominevo/types'
import type { YoutubeAccounts } from './accounts.js'
import type { YoutubeSaves } from './save.js'
import type { YoutubeService } from './service.js'

export interface YoutubeProviderDeps {
  readonly service: YoutubeService
  readonly accounts: YoutubeAccounts
  readonly saves: YoutubeSaves
}

export function createMediaYoutubeProvider({
  service,
  accounts,
  saves,
}: YoutubeProviderDeps): IMediaYoutubeProvider {
  return {
    getOverview: ({ caller }) => service.overview(caller),
    search: ({ caller, query, madeForKidsOnly, pageToken }) =>
      service.search(caller, {
        query,
        ...(madeForKidsOnly === undefined ? {} : { madeForKidsOnly }),
        ...(pageToken === undefined ? {} : { pageToken }),
      }),
    openLink: ({ caller, url }) => service.openLink(caller, url),
    getChannel: ({ caller, channelId, tab, pageToken }) =>
      service.channel(caller, {
        channelId,
        ...(tab === undefined ? {} : { tab }),
        ...(pageToken === undefined ? {} : { pageToken }),
      }),
    getVideo: ({ caller, videoId }) => service.video(caller, videoId),
    follow: ({ caller, channelId }) => service.follow(caller, channelId),
    unfollow: ({ caller, channelId }) => service.unfollow(caller, channelId),
    listFollowed: ({ caller }) => service.listFollowed(caller),
    getFeed: ({ caller }) => service.feed(caller),
    startSignIn: async ({ caller }) =>
      (await service.barredFromAccount(caller))
        ? { mode: 'refused', reason: 'age-limit' }
        : accounts.start(caller.userId),
    getSignIn: async ({ caller, attemptId }) =>
      (await service.barredFromAccount(caller))
        ? { state: 'age-limit', accountName: null }
        : accounts.poll(caller.userId, attemptId),
    disconnectAccount: ({ caller }) => accounts.disconnect(caller.userId),
    listSubscriptions: ({ caller }) => service.listSubscriptions(caller),
    saveToLibrary: async ({ caller, videoId, album, quality, subtitles, proof }) => {
      const asker = {
        userId: caller.userId,
        isAdmin: caller.isAdmin,
        ...(proof === undefined ? {} : { proof }),
      }
      // The title the hub already holds names the file; nothing is read from Google for a save.
      const title = await service.keptTitle(videoId)
      return saves.save(asker, {
        videoId,
        album,
        ...(title === null ? {} : { title }),
        ...(quality === undefined ? {} : { quality }),
        ...(subtitles === undefined ? {} : { subtitles }),
      })
    },
    getSave: ({ caller, requestId, proof }) =>
      saves.status(
        {
          userId: caller.userId,
          isAdmin: caller.isAdmin,
          ...(proof === undefined ? {} : { proof }),
        },
        requestId,
      ),
    getSetup: () => service.setup(),
    checkKey: () => service.checkKey(),
  }
}
