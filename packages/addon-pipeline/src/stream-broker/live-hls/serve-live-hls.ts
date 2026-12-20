/**
 * Brings the LL-HLS planes up (planning#1359 P3): the producers (one copy-remux per camera x
 * profile), the session store, the gated `live-hls` plane and the public `live-hls-media` plane.
 *
 * The session plane is `viewer` access with `deviceExtension: true` and `deviceGate: 'live-media'`:
 * the hub runs the WebRTC live-view check for the camera in the path on EVERY request. The media
 * plane is `public`: its credential is the token the session minted. Kept out of `addon.ts` so
 * the wiring is a function a spec can drive with a fake data plane; a failure here is one logged
 * line and no plane, never a stream-broker that does not start.
 *
 * Every remux is an egress-manager child (`createEgressLiveHlsSource`), so it counts against the
 * node's live ffmpeg budget and is released through the same refcount as every other consumer.
 */
import {
  type AddonDataPlane,
  type AddonNodeStreams,
  errMsg,
  type HlsRelayOfferInput,
  type HlsRelayOfferReply,
  type IScopedLogger,
  LIVE_HLS_MEDIA_PLANE_PREFIX,
  LIVE_HLS_PART_TARGET_MS,
  LIVE_HLS_PLANE_PREFIX,
} from '@dominevo/types'
import type { JpegAdmission } from '../stream-broker/egress-transcode-manager.js'
import { createEgressLiveHlsSource, type LiveHlsEgressPort } from './egress-live-hls-source.js'
import { createLiveHlsPlanes, type LiveHlsAdmitInput } from './live-hls-plane.js'
import { createLiveHlsProducers } from './live-hls-producers.js'
import { createLiveHlsRelaySource, createRoutedLiveHlsSource } from './live-hls-relay-source.js'
import { createLiveHlsSessions } from './live-hls-sessions.js'

/** The producer outlives its last session by this long, so a reconnect joins the running remux. */
export const LIVE_HLS_IDLE_STOP_MS = 10_000
/** Per camera x profile: three complete segments plus the open one, and the byte ceiling (design). */
export const LIVE_HLS_RING_MAX_SEGMENTS = 3
export const LIVE_HLS_RING_MAX_BYTES = 24 * 1024 * 1024
export const LIVE_HLS_RING_MAX_OPEN_SEGMENT_BYTES = 12 * 1024 * 1024

/** What the planes need from the broker manager. */
export interface LiveHlsManagerPort {
  /** The egress manager's fragment surface: every remux is one of its children. */
  liveHlsEgress(): LiveHlsEgressPort
  /** May a remux start for this camera now? (disabled, remote, sleeping battery camera + intent) */
  admitLiveHls(input: LiveHlsAdmitInput): Promise<JpegAdmission>
  /** The node that must remux this camera when it is not this one (cluster ingest owner), else `null`. */
  remoteLiveHlsOwner(): Promise<string | null>
  /** Ask a node for a relay offer of its remux (a pinned `offerHlsRelay`). */
  offerHlsRelayAt(nodeId: string, input: HlsRelayOfferInput): Promise<HlsRelayOfferReply>
  /** `ctx.nodeStreams` of this process (D1172), read when a relay opens. */
  liveHlsNodeStreams(): AddonNodeStreams | undefined
}

export interface ServeLiveHlsInput {
  readonly logger: IScopedLogger
  readonly dataPlane: Pick<AddonDataPlane, 'serve'> | undefined
  /** The bare addon id: the planes are reachable at `/addon/<id>/live-hls[-media]`. */
  readonly addonId: string
  readonly manager: LiveHlsManagerPort
  readonly idleStopMs?: number
}

export interface LiveHlsServed {
  dispose(): Promise<void>
}

export async function serveLiveHls(input: ServeLiveHlsInput): Promise<LiveHlsServed | null> {
  const { logger, dataPlane, manager } = input
  if (dataPlane === undefined) {
    logger.warn('live hls: this host has no data plane — the planes are not served')
    return null
  }
  const producers = createLiveHlsProducers({
    logger: logger.child('live-hls'),
    // A camera on another node is relayed from its remux there (D1172); every other one is remuxed here.
    source: createRoutedLiveHlsSource({
      local: createEgressLiveHlsSource({
        logger: logger.child('live-hls'),
        egress: manager.liveHlsEgress(),
        partTargetMs: LIVE_HLS_PART_TARGET_MS,
      }),
      relay: createLiveHlsRelaySource({
        logger: logger.child('live-hls'),
        nodeStreams: () => manager.liveHlsNodeStreams(),
        offerRelay: (nodeId, offer) => manager.offerHlsRelayAt(nodeId, offer),
      }),
      remoteOwner: () => manager.remoteLiveHlsOwner(),
    }),
    ring: {
      maxSegments: LIVE_HLS_RING_MAX_SEGMENTS,
      maxBytes: LIVE_HLS_RING_MAX_BYTES,
      maxOpenSegmentBytes: LIVE_HLS_RING_MAX_OPEN_SEGMENT_BYTES,
    },
    partTargetMs: LIVE_HLS_PART_TARGET_MS,
    idleStopMs: input.idleStopMs ?? LIVE_HLS_IDLE_STOP_MS,
  })
  const sessions = createLiveHlsSessions({ logger: logger.child('live-hls'), producers })
  const planes = createLiveHlsPlanes({
    logger: logger.child('live-hls'),
    addonId: input.addonId,
    sessions,
    admit: (admit) => manager.admitLiveHls(admit),
  })
  const dispose = async (): Promise<void> => {
    await sessions.dispose()
    await producers.dispose()
  }
  try {
    await dataPlane.serve({
      prefix: LIVE_HLS_PLANE_PREFIX,
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'live-media',
      handler: planes.session,
    })
    // AVPlayer cannot send the Bearer header: the token in the path is the credential, minted
    // only by a session the gated plane opened and alive only while PATCHes keep it alive.
    await dataPlane.serve({
      prefix: LIVE_HLS_MEDIA_PLANE_PREFIX,
      access: 'public',
      handler: planes.media,
    })
    logger.info('live hls: planes served', {
      meta: {
        session: `/addon/${input.addonId}/${LIVE_HLS_PLANE_PREFIX}`,
        media: `/addon/${input.addonId}/${LIVE_HLS_MEDIA_PLANE_PREFIX}`,
      },
    })
    return { dispose }
  } catch (err) {
    logger.warn('live hls: planes failed to serve', { meta: { error: errMsg(err) } })
    await dispose()
    return null
  }
}
