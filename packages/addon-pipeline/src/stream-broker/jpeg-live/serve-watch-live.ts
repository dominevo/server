/**
 * Brings the watch live-image plane up: the session store, the gated `live` data plane and the
 * per-camera viewer tally the manager rolls up.
 *
 * The plane is `viewer` access with `deviceExtension: true` and `deviceGate: 'live-media'`: the
 * hub runs the WebRTC live-view check for the camera in the path on EVERY request, so a revoked
 * session, grant or device binding ends the watch at its next poll. Kept out of `addon.ts` so
 * the wiring is a function a spec can drive with a fake data plane; a failure here is one logged
 * line and no plane, never a stream-broker that does not start.
 */
import type { SessionConsumerSource } from '../device-consumers.js'
import { watchSessionConsumers } from './watch-live-consumers.js'
import { spawn } from 'node:child_process'
import type { AddonDataPlane, IScopedLogger } from '@dominevo/types'
import {
  errMsg,
  WATCH_LIVE_AUDIO_PLANE_PREFIX,
  WATCH_LIVE_AUDIO_SEGMENT_MS,
  WATCH_LIVE_AUDIO_WINDOW_SEGMENTS,
  WATCH_LIVE_PLANE_PREFIX,
} from '@dominevo/types'
import type { ViewerCounts } from '../live-viewers.js'
import { sessionViewerCounts } from '../live-viewers.js'
import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import {
  type AudioChild,
  type AudioChildSpawn,
  createWatchAudioEncoders,
  type WatchAudioEncoders,
  type WatchAudioSourcePort,
} from '../watch-audio/watch-audio-encoder.js'
import {
  createWatchAudioPlane,
  type WatchAudioAvailability,
  type WatchAudioPlane,
} from '../watch-audio/watch-audio-plane.js'
import { createWatchLiveHandler } from './watch-live-handler.js'
import { createWatchLiveSessions, type WatchLiveSessions } from './watch-live-sessions.js'

/** What the plane needs from the broker manager. */
export interface WatchLiveManagerPort {
  /** The picture, produced here or relayed from the node that holds the camera's source. */
  acquireWatchFrames(request: JpegFrameRequest): Promise<JpegFrameHandle>
  releaseWatchFrames(pipelineKey: string): Promise<unknown>
  setSessionViewerCounts(plane: string, counts: (() => ViewerCounts) | null): void
  setSessionConsumerSource(plane: string, source: SessionConsumerSource | null): void
  /** Whether the camera's audio can be served from THIS node. */
  watchAudioAvailability(deviceId: number): Promise<WatchAudioAvailability>
  /** The camera's decoded audio, for the shared encoder. */
  readonly watchAudioSource: WatchAudioSourcePort
  /** The node's pinned ffmpeg binary, or `null`. */
  watchAudioFfmpegPath(): string | null
}

/** How long the encoder outlives its last listener. */
export const WATCH_AUDIO_LINGER_MS = 10_000

export interface ServeWatchLiveInput {
  readonly logger: IScopedLogger
  readonly dataPlane: Pick<AddonDataPlane, 'serve'> | undefined
  /** The bare addon id: the plane is reachable at `/addon/<id>/live`. */
  readonly addonId: string
  readonly manager: WatchLiveManagerPort
  /** The talk plane's own intercom read; the live answer's `talk` flag comes from it. */
  readonly talkSupported: (deviceId: number) => Promise<boolean>
  /** Spawns the AAC encoder (a spec injects a fake). */
  readonly spawnAudio?: AudioChildSpawn
  readonly audioLingerMs?: number
}

export async function serveWatchLive(
  input: ServeWatchLiveInput,
): Promise<WatchLiveSessions | null> {
  const { logger, dataPlane, manager } = input
  if (dataPlane === undefined) {
    logger.warn('watch live: this host has no data plane — the live plane is not served')
    return null
  }
  let audio: WatchAudioPlane | null = null
  const sessions = createWatchLiveSessions({
    logger: logger.child('watch-live'),
    onClosed: (session) => audio?.revoke(session.sid),
    acquire: (request) => manager.acquireWatchFrames(request),
    release: (pipelineKey) => manager.releaseWatchFrames(pipelineKey),
  })
  const encoders: WatchAudioEncoders = createWatchAudioEncoders({
    logger: logger.child('watch-audio'),
    source: manager.watchAudioSource,
    spawn: input.spawnAudio ?? spawnAudioChild,
    ffmpegPath: () => manager.watchAudioFfmpegPath(),
    segmentMs: WATCH_LIVE_AUDIO_SEGMENT_MS,
    windowSegments: WATCH_LIVE_AUDIO_WINDOW_SEGMENTS,
    lingerMs: input.audioLingerMs ?? WATCH_AUDIO_LINGER_MS,
  })
  const plane = createWatchAudioPlane({
    logger: logger.child('watch-audio'),
    addonId: input.addonId,
    encoders,
    sessionAlive: (sid, deviceId) => sessions.alive(sid, deviceId),
    availability: (deviceId) => manager.watchAudioAvailability(deviceId),
  })
  audio = plane
  try {
    await dataPlane.serve({
      prefix: WATCH_LIVE_PLANE_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'live-media',
      handler: createWatchLiveHandler({
        logger: logger.child('watch-live'),
        sessions,
        audio: plane,
        talkSupported: input.talkSupported,
      }),
    })
    // The audio is fetched by a player that cannot send the Bearer header: the token in the
    // path is the credential, minted only by a session the gated `live` plane opened and alive
    // only while gated requests keep that session alive.
    await dataPlane.serve({
      prefix: WATCH_LIVE_AUDIO_PLANE_PREFIX,
      access: 'public',
      handler: plane.handler,
    })
    manager.setSessionViewerCounts('watch', () => sessionViewerCounts(sessions.deviceIds()))
    manager.setSessionConsumerSource('watch', (deviceId) =>
      watchSessionConsumers(sessions.ofDevice(deviceId)),
    )
    logger.info('watch live: plane served', {
      meta: { prefix: `/addon/${input.addonId}/${WATCH_LIVE_PLANE_PREFIX}` },
    })
    return {
      ...sessions,
      dispose: async () => {
        manager.setSessionConsumerSource('watch', null)
        await sessions.dispose()
        plane.dispose()
        await encoders.dispose()
      },
    }
  } catch (err) {
    logger.warn('watch live: plane failed to serve', { meta: { error: errMsg(err) } })
    manager.setSessionViewerCounts('watch', null)
    manager.setSessionConsumerSource('watch', null)
    await sessions.dispose()
    plane.dispose()
    await encoders.dispose()
    return null
  }
}

function spawnAudioChild(command: string, args: readonly string[]): AudioChild {
  return spawn(command, [...args], { stdio: ['pipe', 'pipe', 'pipe'] })
}
