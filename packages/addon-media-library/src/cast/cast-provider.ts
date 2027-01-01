import { type AddonApi, type IMediaCastProvider, MediaPlayerStatusSchema } from '@dominevo/types'
import { streamsOf } from '../rows.js'
import type { LibraryStore } from '../library-store.js'
import { mintPlaybackLinksFor, type PlaybackLinkSigner } from '../playback-link.js'
import type {
  CastCaller,
  CastProgressSink,
  CastReceivers,
  CastSessions,
  CastSource,
} from './cast-sessions.js'

const MEDIA_PLAYER_CAP = 'media-player'

const ReceiverStatusSchema = MediaPlayerStatusSchema.pick({
  state: true,
  position: true,
  duration: true,
  contentId: true,
  idleReason: true,
  lastChangedAt: true,
})

/** The receivers through `ctx.api`: the device list, the cap's own slice and its methods. */
export function createCastReceivers(api: AddonApi): CastReceivers {
  return {
    listPlayers: async () => {
      const devices = await api.deviceManager.listAll.query({ projection: 'slim' })
      return devices.map((device) => ({
        deviceId: device.id,
        name: device.name,
        features: device.features,
      }))
    },
    acceptedFormats: (deviceId) => api.mediaPlayer.getAcceptedFormats.query({ deviceId }),
    status: async (deviceId) => {
      const slice = await api.deviceState.getCapSlice.query({ deviceId, capName: MEDIA_PLAYER_CAP })
      if (slice === null) return null
      const parsed = ReceiverStatusSchema.safeParse(slice)
      return parsed.success ? parsed.data : null
    },
    playMedia: async (input) => {
      await api.mediaPlayer.playMedia.mutate({
        deviceId: input.deviceId,
        mediaId: input.mediaId,
        mediaType: input.mediaType,
        startPositionMs: input.startPositionMs,
        contentType: input.contentType,
        title: input.title,
        subtitles: [...input.subtitles],
        activeSubtitleIndex: input.activeSubtitleIndex,
        ...(input.audioTrackIndex === undefined ? {} : { audioTrackIndex: input.audioTrackIndex }),
      })
    },
    play: async (deviceId) => {
      await api.mediaPlayer.play.mutate({ deviceId })
    },
    pause: async (deviceId) => {
      await api.mediaPlayer.pause.mutate({ deviceId })
    },
    seek: async (deviceId, positionMs) => {
      await api.mediaPlayer.seek.mutate({ deviceId, position: positionMs })
    },
    stop: async (deviceId) => {
      await api.mediaPlayer.stop.mutate({ deviceId })
    },
  }
}

/** An item as a user may play it: minted through the same path as `getPlaybackLinks`. */
export function createCastSource(
  store: Pick<LibraryStore, 'playbackLinkSource' | 'playableFile' | 'getItem'>,
  signer: PlaybackLinkSigner,
): CastSource {
  return {
    open: async (userId, itemId) => {
      const minted = await mintPlaybackLinksFor({ store, signer }, userId, itemId)
      if (minted === null) return null
      const catalogued = await store.playableFile(userId, itemId)
      const row = catalogued?.row
      const item = await store.getItem(userId, itemId)
      return {
        title: item?.title ?? itemId,
        durationMs: minted.durationMs,
        links: minted.links,
        probe:
          row === undefined || !row.probeOk
            ? null
            : {
                container: row.container,
                durationMs: row.durationMs,
                streams: streamsOf(row),
                chapters: row.chapters ?? [],
              },
      }
    },
  }
}

/** Progress goes through the store, for the user who STARTED the session. */
export function createCastProgressSink(store: Pick<LibraryStore, 'setProgress'>): CastProgressSink {
  return {
    write: async (userId, input) => {
      await store.setProgress(userId, input)
    },
  }
}

function callerOf(caller: CastCaller): CastCaller {
  return { userId: caller.userId, isAdmin: caller.isAdmin }
}

/** The `media-cast` capability over the session manager. */
export function createMediaCastProvider(sessions: CastSessions): IMediaCastProvider {
  return {
    listTargets: ({ caller }) => sessions.listTargets(callerOf(caller)),
    start: ({ caller, ...input }) => sessions.start(callerOf(caller), input),
    get: ({ caller, sessionId }) => sessions.get(callerOf(caller), { sessionId }),
    list: ({ caller }) => sessions.list(callerOf(caller)),
    control: ({ caller, ...input }) => sessions.control(callerOf(caller), input),
    stop: ({ caller, sessionId }) => sessions.stop(callerOf(caller), { sessionId }),
  }
}
