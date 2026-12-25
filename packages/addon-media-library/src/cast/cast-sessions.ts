import { randomUUID } from 'node:crypto'
import {
  addressWithoutSecrets,
  type CastEndReason,
  type CastSession,
  type CastStartResult,
  type CastTarget,
  DeviceFeature,
  type HubAddressBook,
  type IScopedLogger,
  MEDIA_PLAYER_NOT_CONNECTED_MESSAGE,
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerAcceptedFormats,
  type MediaPlayerIdleReason,
  type MediaPlayerState,
  type MediaPlayerSubtitleTrack,
  type mediaCastCapability,
} from '@dominevo/types'
import type { z } from 'zod'
import type { BuiltPlaybackLinks } from '../playback-link.js'
import type { ProbeResult } from '../probe.js'
import { decideCastDelivery } from './cast-delivery.js'
import { resolveCastOrigin } from './cast-origin.js'

/** The follower reads the receiver this often, per session. */
export const CAST_FOLLOW_INTERVAL_MS = 2_000
/** Progress is written at most this often while a session runs. */
export const CAST_PROGRESS_INTERVAL_MS = 10_000
/** A receiver that is `off` or unreadable this long is gone. */
export const CAST_RECEIVER_GONE_MS = 60_000
/** The receiver must show the session's own link within this long of the load, else it failed. */
export const CAST_LOAD_GRACE_MS = 30_000
/** From this fraction of the duration, an idle receiver means the item was finished. */
const FINISHED_FRACTION = 0.9
/** A receiver this close before the requested start took it: a seek lands on a key frame. */
export const CAST_START_TOLERANCE_MS = 15_000
/** Ended sessions `get` still answers, so a client polling a session learns why it ended. */
const RECENT_ENDED_LIMIT = 20

export type CastStartInput = z.infer<typeof mediaCastCapability.methods.start.input>
export type CastControlInput = z.infer<typeof mediaCastCapability.methods.control.input>
export type CastStopResult = z.infer<typeof mediaCastCapability.methods.stop.output>

/** Who asks: the session's user, as the cap hands it over. */
export interface CastCaller {
  readonly userId: string
  readonly isAdmin: boolean
}

/** What the follower reads of the receiver's `media-player` slice. */
export interface CastReceiverStatus {
  readonly state: MediaPlayerState
  readonly position: number | null
  readonly duration: number | null
  /** The URL the receiver says it is playing; `null` when it does not say. */
  readonly contentId: string | null
  /** Why an idle receiver went idle, as it says; `null` while it is not idle or does not say. */
  readonly idleReason: MediaPlayerIdleReason | null
  /** `MEDIA_PLAYER_NOT_READ_AT` while the receiver was not read yet. */
  readonly lastChangedAt: number
}

export interface CastPlayer {
  readonly deviceId: number
  readonly name: string
  readonly features: readonly string[]
}

export interface CastPlayMediaInput {
  readonly deviceId: number
  readonly mediaId: string
  readonly mediaType: string
  readonly startPositionMs: number
  readonly contentType: string
  readonly title: string
  readonly subtitles: readonly MediaPlayerSubtitleTrack[]
  readonly activeSubtitleIndex: number | null
  readonly audioTrackIndex?: number
}

/** The receivers, reached through `ctx.api` in production and a table in a spec. */
export interface CastReceivers {
  readonly listPlayers: () => Promise<readonly CastPlayer[]>
  readonly acceptedFormats: (deviceId: number) => Promise<MediaPlayerAcceptedFormats>
  readonly status: (deviceId: number) => Promise<CastReceiverStatus | null>
  readonly playMedia: (input: CastPlayMediaInput) => Promise<void>
  readonly play: (deviceId: number) => Promise<void>
  readonly pause: (deviceId: number) => Promise<void>
  readonly seek: (deviceId: number, positionMs: number) => Promise<void>
  readonly stop: (deviceId: number) => Promise<void>
}

/** One item as a user may play it: the signed links, the probe and the title. */
export interface CastSourceItem {
  readonly title: string
  readonly durationMs: number | null
  readonly probe: ProbeResult | null
  readonly links: BuiltPlaybackLinks
}

export interface CastSource {
  /** `null` when the item is unknown, blocked for that user or has no file. */
  readonly open: (userId: string, itemId: string) => Promise<CastSourceItem | null>
}

export interface CastProgressWrite {
  readonly itemId: string
  readonly positionMs: number
  readonly durationMs: number
  readonly updatedAt: number
}

export interface CastProgressSink {
  readonly write: (userId: string, input: CastProgressWrite) => Promise<void>
}

export interface CastSessionsDeps {
  readonly source: CastSource
  readonly receivers: CastReceivers
  readonly hubAddresses: () => Promise<HubAddressBook>
  readonly progress: CastProgressSink
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly newId?: () => string
}

export interface CastSessions {
  readonly listTargets: (caller: CastCaller) => Promise<CastTarget[]>
  readonly start: (caller: CastCaller, input: CastStartInput) => Promise<CastStartResult>
  readonly get: (caller: CastCaller, input: { sessionId: string }) => Promise<CastSession | null>
  readonly list: (caller: CastCaller) => Promise<CastSession[]>
  readonly control: (caller: CastCaller, input: CastControlInput) => Promise<{ ok: boolean }>
  readonly stop: (caller: CastCaller, input: { sessionId: string }) => Promise<CastStopResult>
  /** Clears every timer; the sessions are not written or stopped (a shutdown ends them silently). */
  readonly dispose: () => void
}

interface LiveSession {
  session: CastSession
  readonly link: string
  readonly expiresAt: number
  readonly timer: ReturnType<typeof setInterval>
  inFlight: boolean
  ended: boolean
  /** True once the receiver was seen showing this item, so an idle before that is "still loading". */
  wasPlaying: boolean
  /** True once the receiver reported this session's own link as its contentId. */
  seenOwn: boolean
  /** The length of the file as the library knows it; a receiver may report another while it loads. */
  readonly fileDurationMs: number | null
  /** Where the person asked to be: the start, or a later seek while the start was not taken yet. */
  requestedMs: number
  /**
   * True once the receiver was seen at `requestedMs`. Until then its position is not the person's: a
   * receiver that refused the start plays from the beginning, and saving that would lose their place.
   */
  reachedRequested: boolean
  heldTold: boolean
  lastWriteAt: number
  unreadableSince: number | null
}

const HOLDING_STATES: ReadonlySet<MediaPlayerState> = new Set(['playing', 'paused', 'buffering'])

function sessionState(
  state: MediaPlayerState,
  previous: CastSession['state'],
): CastSession['state'] {
  if (state === 'playing' || state === 'paused' || state === 'buffering') return state
  return previous === 'ended' ? 'ended' : 'loading'
}

/**
 * Whether the receiver says it plays `link`. A driver publishes the address without its signed query,
 * so the file is compared and not the person the link was made for; that is kept by the session.
 */
function playsLink(status: CastReceiverStatus, link: string): boolean {
  return (
    status.contentId !== null &&
    addressWithoutSecrets(status.contentId) === addressWithoutSecrets(link)
  )
}

/** Another item (a foreign contentId) or another app (`on` with no contentId) holds the receiver. */
function isForeign(status: CastReceiverStatus, link: string): boolean {
  if (status.contentId !== null) return !playsLink(status, link)
  return status.state === 'on'
}

/** The place asked for, inside the film: one past the end could never be reached. */
function requestedPlace(entry: LiveSession): number {
  const durationMs = entry.fileDurationMs ?? entry.session.durationMs
  return durationMs === null ? entry.requestedMs : Math.min(entry.requestedMs, durationMs)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createCastSessions(deps: CastSessionsDeps): CastSessions {
  const { receivers, logger } = deps
  const newId = deps.newId ?? randomUUID
  const live = new Map<string, LiveSession>()
  const recent: CastSession[] = []
  const starting = new Set<number>()
  let disposed = false

  const visible = (caller: CastCaller, session: CastSession): boolean =>
    caller.isAdmin || session.userId === caller.userId

  const liveOnDevice = (deviceId: number): LiveSession | undefined =>
    [...live.values()].find((entry) => entry.session.deviceId === deviceId)

  const readStatus = async (deviceId: number): Promise<CastReceiverStatus | null> => {
    try {
      return await receivers.status(deviceId)
    } catch (error) {
      logger.debug('media-cast receiver status unreadable', {
        tags: { deviceId },
        meta: { error: errorText(error) },
      })
      return null
    }
  }

  /** The receiver says where it is: a position at or past the requested one is the person's own. */
  const notePosition = (entry: LiveSession, positionMs: number | null): void => {
    if (entry.reachedRequested || positionMs === null) return
    if (positionMs < requestedPlace(entry) - CAST_START_TOLERANCE_MS) return
    entry.reachedRequested = true
    if (entry.heldTold)
      logger.info('media-cast progress resumed: the receiver reached the requested position', {
        tags: { deviceId: entry.session.deviceId },
        meta: { itemId: entry.session.itemId, positionMs, requestedMs: requestedPlace(entry) },
      })
  }

  const noteHeld = (entry: LiveSession, why: 'tick' | 'end'): void => {
    if (entry.heldTold) return
    entry.heldTold = true
    logger.info('media-cast progress held: the receiver is not at the requested position', {
      tags: { deviceId: entry.session.deviceId },
      meta: {
        itemId: entry.session.itemId,
        positionMs: entry.session.positionMs,
        requestedMs: requestedPlace(entry),
        why,
      },
    })
  }

  const writeProgress = async (
    entry: LiveSession,
    why: 'tick' | 'end' | 'finished',
  ): Promise<void> => {
    const { session } = entry
    const deviceId = session.deviceId
    // Watched to its end is watched, wherever it began.
    if (!entry.reachedRequested && why !== 'finished') {
      noteHeld(entry, why)
      return
    }
    if (session.positionMs === null) {
      logger.debug('media-cast progress not written: the receiver reported no position', {
        tags: { deviceId },
        meta: { itemId: session.itemId, why },
      })
      return
    }
    const durationMs = session.durationMs
    if (durationMs === null) {
      logger.warn('media-cast progress not written: the duration is unknown', {
        tags: { deviceId },
        meta: { itemId: session.itemId, why },
      })
      return
    }
    try {
      await deps.progress.write(session.userId, {
        itemId: session.itemId,
        positionMs: session.positionMs,
        durationMs,
        updatedAt: deps.now(),
      })
      entry.lastWriteAt = deps.now()
      logger.info('media-cast progress written', {
        tags: { deviceId },
        meta: { itemId: session.itemId, positionMs: session.positionMs, why },
      })
    } catch (error) {
      logger.error('media-cast progress write failed', {
        tags: { deviceId },
        meta: { itemId: session.itemId, error: errorText(error) },
      })
    }
  }

  /** Ends a session once: the timer goes first, so nothing runs for it after this line. */
  const end = async (
    entry: LiveSession,
    reason: CastEndReason,
    options: { readonly write: boolean },
  ): Promise<void> => {
    if (entry.ended) return
    entry.ended = true
    clearInterval(entry.timer)
    live.delete(entry.session.sessionId)
    // Whoever continues from the ended session continues at the person's place, not the receiver's.
    const atRequested = !entry.reachedRequested && reason !== 'finished'
    if (atRequested) noteHeld(entry, 'end')
    entry.session = {
      ...entry.session,
      state: 'ended',
      endedReason: reason,
      positionMs: atRequested ? requestedPlace(entry) : entry.session.positionMs,
    }
    recent.unshift(entry.session)
    recent.length = Math.min(recent.length, RECENT_ENDED_LIMIT)
    logger.info('media-cast session ended', {
      tags: { deviceId: entry.session.deviceId },
      meta: { reason, itemId: entry.session.itemId, sessionId: entry.session.sessionId },
    })
    if (options.write) await writeProgress(entry, reason === 'finished' ? 'finished' : 'end')
  }

  const step = async (entry: LiveSession): Promise<void> => {
    const { session } = entry
    const deviceId = session.deviceId
    if (deps.now() >= entry.expiresAt) {
      await end(entry, 'link-expired', { write: true })
      return
    }
    const status = await readStatus(deviceId)
    if (entry.ended) return
    const now = deps.now()
    if (status !== null && playsLink(status, entry.link)) entry.seenOwn = true
    if (!entry.seenOwn && now - session.startedAt >= CAST_LOAD_GRACE_MS) {
      await end(entry, 'load-failed', { write: false })
      return
    }
    if (status === null || status.state === 'off') {
      entry.unreadableSince ??= now
      if (now - entry.unreadableSince >= CAST_RECEIVER_GONE_MS)
        await end(entry, 'receiver-gone', { write: true })
      return
    }
    entry.unreadableSince = null
    // Until the receiver shows OUR link, whatever it reports predates the load: it judges nothing.
    if (!entry.seenOwn) return
    if (isForeign(status, entry.link)) {
      await end(entry, 'taken-over', { write: false })
      return
    }
    entry.session = {
      ...session,
      state: sessionState(status.state, session.state),
      positionMs: status.position ?? session.positionMs,
      durationMs: status.duration ?? session.durationMs,
    }
    notePosition(entry, status.position)
    if (HOLDING_STATES.has(status.state)) entry.wasPlaying = true
    if (status.state === 'idle' && entry.wasPlaying) {
      const position = entry.session.positionMs
      const duration = entry.session.durationMs
      // The receiver says so (it ended the item with our link already seen), or the position got close.
      const finished =
        status.idleReason === 'finished' ||
        (position !== null &&
          duration !== null &&
          duration > 0 &&
          position >= duration * FINISHED_FRACTION)
      // A receiver that ended the item speaks once, at the end: the last position it gave is stale.
      if (status.idleReason === 'finished' && duration !== null)
        entry.session = { ...entry.session, positionMs: duration }
      await end(entry, finished ? 'finished' : 'stopped', { write: true })
      return
    }
    if (now - entry.lastWriteAt >= CAST_PROGRESS_INTERVAL_MS) await writeProgress(entry, 'tick')
  }

  const tick = async (entry: LiveSession): Promise<void> => {
    if (entry.ended) return
    if (entry.inFlight) {
      logger.debug('media-cast tick skipped, previous read still running', {
        tags: { deviceId: entry.session.deviceId },
      })
      return
    }
    entry.inFlight = true
    try {
      await step(entry)
    } catch (error) {
      logger.error('media-cast follower failed', {
        tags: { deviceId: entry.session.deviceId },
        meta: { error: errorText(error) },
      })
    } finally {
      entry.inFlight = false
    }
  }

  const refuse = (
    caller: CastCaller,
    input: CastStartInput,
    reason: Extract<CastStartResult, { ok: false }>['reason'],
  ): CastStartResult => {
    logger.info('media-cast start refused', {
      tags: { deviceId: input.deviceId },
      meta: { reason, itemId: input.itemId, userId: caller.userId },
    })
    return { ok: false, reason }
  }

  const holdsForeign = async (deviceId: number, link: string): Promise<boolean> => {
    const status = await readStatus(deviceId)
    return (
      status !== null &&
      (status.state === 'on' || HOLDING_STATES.has(status.state)) &&
      isForeign(status, link)
    )
  }

  const start = async (caller: CastCaller, input: CastStartInput): Promise<CastStartResult> => {
    const { deviceId } = input
    if (disposed) return refuse(caller, input, 'not-found')
    const item = await deps.source.open(caller.userId, input.itemId)
    if (item === null) return refuse(caller, input, 'not-found')
    const player = (await receivers.listPlayers()).find(
      (p) =>
        p.deviceId === deviceId && p.features.includes(DeviceFeature.MediaPlayerAcceptedFormats),
    )
    if (player === undefined) return refuse(caller, input, 'not-found')
    let accepted: MediaPlayerAcceptedFormats
    try {
      accepted = await receivers.acceptedFormats(deviceId)
    } catch (error) {
      logger.warn('media-cast accepted formats unreadable', {
        tags: { deviceId },
        meta: { error: errorText(error) },
      })
      return refuse(caller, input, 'not-found')
    }
    const delivery = decideCastDelivery(item.probe, accepted, input.audioTrackIndex)
    if (delivery.kind === 'refused') return refuse(caller, input, delivery.reason)
    const origin = resolveCastOrigin(await deps.hubAddresses())
    if (!origin.ok) return refuse(caller, input, origin.reason)

    const link = `${origin.origin}${item.links.video}`
    if (starting.has(deviceId)) return refuse(caller, input, 'busy')
    starting.add(deviceId)
    try {
      const previous = liveOnDevice(deviceId)
      if (
        input.takeOver !== true &&
        (previous !== undefined || (await holdsForeign(deviceId, link)))
      )
        return refuse(caller, input, 'busy')

      const subtitleUrl =
        input.subtitleId === undefined ? undefined : item.links.subtitles[input.subtitleId]
      if (input.subtitleId !== undefined && subtitleUrl === undefined)
        logger.warn('media-cast subtitle not offered: unknown sidecar, playing without', {
          tags: { deviceId },
          meta: { itemId: input.itemId, subtitleId: input.subtitleId },
        })
      const subtitles: MediaPlayerSubtitleTrack[] =
        subtitleUrl === undefined || !accepted.subtitleFormats.includes('webvtt')
          ? []
          : [
              {
                url: `${origin.origin}${subtitleUrl}`,
                language: null,
                label: input.subtitleId ?? '',
                format: 'webvtt',
              },
            ]
      try {
        await receivers.playMedia({
          deviceId,
          mediaId: link,
          mediaType: 'video',
          startPositionMs: input.positionMs,
          contentType: delivery.contentType,
          title: item.title,
          subtitles,
          activeSubtitleIndex: subtitles.length === 0 ? null : 0,
          // Only a track somebody asked for (and the delivery check found to be the played one).
          ...(input.audioTrackIndex === undefined
            ? {}
            : { audioTrackIndex: input.audioTrackIndex }),
        })
      } catch (error) {
        if (!errorText(error).includes(MEDIA_PLAYER_NOT_CONNECTED_MESSAGE)) throw error
        return refuse(caller, input, 'receiver-unavailable')
      }
      // The victim's position is known (the last own-link status): the take-over keeps it.
      if (previous !== undefined) await end(previous, 'taken-over', { write: true })

      const startedAt = deps.now()
      const sessionId = newId()
      const session: CastSession = {
        sessionId,
        itemId: input.itemId,
        deviceId,
        userId: caller.userId,
        state: 'loading',
        positionMs: null,
        durationMs: item.durationMs,
        startedAt,
        endedReason: null,
      }
      const entry: LiveSession = {
        session,
        link,
        expiresAt: item.links.expiresAt,
        timer: setInterval(() => {
          void tick(entry)
        }, CAST_FOLLOW_INTERVAL_MS),
        inFlight: false,
        ended: false,
        wasPlaying: false,
        seenOwn: false,
        fileDurationMs: item.durationMs,
        requestedMs: input.positionMs,
        reachedRequested: input.positionMs === 0,
        heldTold: false,
        lastWriteAt: startedAt,
        unreadableSince: null,
      }
      entry.timer.unref()
      live.set(sessionId, entry)
      logger.info('media-cast session started', {
        tags: { deviceId },
        meta: { itemId: input.itemId, sessionId, userId: caller.userId },
      })
      return { ok: true, session }
    } finally {
      starting.delete(deviceId)
    }
  }

  const owned = (caller: CastCaller, sessionId: string): LiveSession | undefined => {
    const entry = live.get(sessionId)
    return entry !== undefined && visible(caller, entry.session) ? entry : undefined
  }

  return {
    listTargets: async (caller) => {
      const players = (await receivers.listPlayers()).filter((p) =>
        p.features.includes(DeviceFeature.MediaPlayerAcceptedFormats),
      )
      return Promise.all(
        players.map(async (player): Promise<CastTarget> => {
          const status = await readStatus(player.deviceId)
          const holder = liveOnDevice(player.deviceId)
          const awaitingFirstReading = status?.lastChangedAt === MEDIA_PLAYER_NOT_READ_AT
          return {
            deviceId: player.deviceId,
            name: player.name,
            state: awaitingFirstReading ? 'unknown' : (status?.state ?? 'unknown'),
            awaitingFirstReading,
            busy: holder !== undefined,
            sessionId:
              holder !== undefined && visible(caller, holder.session)
                ? holder.session.sessionId
                : null,
          }
        }),
      )
    },
    start,
    get: async (caller, { sessionId }) => {
      const found = live.get(sessionId)?.session ?? recent.find((s) => s.sessionId === sessionId)
      return found !== undefined && visible(caller, found) ? found : null
    },
    list: async (caller) =>
      [...live.values()].map((entry) => entry.session).filter((s) => visible(caller, s)),
    control: async (caller, input) => {
      const entry = owned(caller, input.sessionId)
      if (entry === undefined) return { ok: false }
      const { deviceId } = entry.session
      try {
        if (input.action === 'seek') {
          if (input.positionMs === undefined) {
            logger.debug('media-cast seek ignored: no position given', { tags: { deviceId } })
            return { ok: false }
          }
          await receivers.seek(deviceId, input.positionMs)
          if (!entry.reachedRequested) entry.requestedMs = input.positionMs
        } else if (input.action === 'play') await receivers.play(deviceId)
        else await receivers.pause(deviceId)
        return { ok: true }
      } catch (error) {
        logger.error('media-cast control failed', {
          tags: { deviceId },
          meta: { action: input.action, error: errorText(error) },
        })
        return { ok: false }
      }
    },
    stop: async (caller, { sessionId }) => {
      const entry = owned(caller, sessionId)
      if (entry === undefined) return { ok: false, reason: 'not-found' }
      const { deviceId } = entry.session
      const fresh = await readStatus(deviceId)
      if (entry.ended) return { ok: false, reason: 'not-found' }
      if (fresh !== null && playsLink(fresh, entry.link) && fresh.position !== null) {
        entry.session = {
          ...entry.session,
          positionMs: fresh.position,
          durationMs: fresh.duration ?? entry.session.durationMs,
        }
        notePosition(entry, fresh.position)
      }
      const positionMs = entry.reachedRequested ? entry.session.positionMs : requestedPlace(entry)
      try {
        await receivers.stop(deviceId)
      } catch (error) {
        logger.error('media-cast receiver stop failed', {
          tags: { deviceId },
          meta: { error: errorText(error) },
        })
      }
      await end(entry, 'stopped', { write: true })
      return { ok: true, positionMs }
    },
    dispose: () => {
      disposed = true
      for (const entry of live.values()) {
        entry.ended = true
        clearInterval(entry.timer)
      }
      live.clear()
    },
  }
}
