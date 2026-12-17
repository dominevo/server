/**
 * The NODE side of a JPEG relay (planning#1282 P3c): the node that holds a camera's source cuts
 * the picture locally and offers it to the hub as a node stream, so a watch of an agent-owned
 * camera moves small frames across the mesh and never the video.
 *
 * `offer()` acquires the local JPEG child FIRST: a refusal (sleeping battery camera, no source,
 * the ffmpeg budget) is the reply, named, and an offer exists only for a picture that is running.
 * The reference taken for the offer is released when the session ends — or, if the hub never
 * opens the offer, when it lapses. Frames are the latest only: a frame the link has not drained
 * is dropped, never queued behind the slow reader (D447).
 */
import {
  type AddonNodeStreams,
  errMsg,
  JPEG_RELAY_PURPOSE,
  type IScopedLogger,
  type JpegRelayOfferInput,
  type JpegRelayOfferReply,
  type NodeStreamRefusalCode,
  type NodeStreamSession,
} from '@dominevo/types'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import { JpegLiveRefusedError } from './jpeg-live-errors.js'
import { encodeJpegRelayFrame } from './jpeg-relay-wire.js'

/** The offer lapses (and its reference is released) if the hub has not opened it by then. */
export const JPEG_RELAY_OFFER_TTL_MS = 15_000
const WAIT_MS = 8_000

export interface JpegRelayOffererDeps {
  readonly logger: IScopedLogger
  readonly nodeStreams: AddonNodeStreams | undefined
  readonly acquire: (request: JpegFrameRequest) => Promise<JpegFrameHandle>
  readonly release: (pipelineKey: string) => Promise<unknown>
}

export interface JpegRelayOfferer {
  offer(input: JpegRelayOfferInput): Promise<JpegRelayOfferReply>
}

function refusalReasonOf(code: NodeStreamRefusalCode): 'capacity' | 'source-unavailable' {
  return code === 'offer-exhausted' ||
    code === 'node-sessions-exhausted' ||
    code === 'sessions-exhausted'
    ? 'capacity'
    : 'source-unavailable'
}

export function createJpegRelayOfferer(deps: JpegRelayOffererDeps): JpegRelayOfferer {
  const releaseQuietly = async (deviceId: number, lease: JpegFrameHandle): Promise<void> => {
    try {
      await deps.release(lease.pipelineKey)
    } catch (err) {
      deps.logger.warn('jpeg relay: releasing a lease failed', {
        tags: { deviceId },
        meta: { pipelineKey: lease.pipelineKey, error: errMsg(err) },
      })
    }
  }

  const pump = async (
    deviceId: number,
    lease: JpegFrameHandle,
    session: NodeStreamSession,
  ): Promise<void> => {
    const gone = new AbortController()
    void session.ended.then(() => gone.abort())
    // A link that errors mid-write must end the relay here, not crash the process.
    session.stream.on('error', (err: Error) => {
      deps.logger.warn('jpeg relay: the link failed', {
        tags: { deviceId },
        meta: { error: err.message },
      })
      session.end('error')
    })
    let after = 0
    let sent = 0
    let skipped = 0
    try {
      while (!gone.signal.aborted) {
        const result = await lease.plane.waitForNext(after, WAIT_MS, gone.signal)
        if (result.kind === 'aborted') break
        if (result.kind === 'ended') {
          deps.logger.info('jpeg relay: the local producer ended', {
            tags: { deviceId },
            meta: { reason: result.reason },
          })
          session.end('error')
          break
        }
        if (result.kind === 'timeout') continue
        after = result.frame.seq
        // The previous record has not left the socket: this picture is already stale by the time
        // it would, and the next one is coming. Never queue behind a slow link.
        if (session.stream.writableLength > 0 || session.stream.writableNeedDrain) {
          skipped += 1
          continue
        }
        session.stream.write(encodeJpegRelayFrame(result.frame.data))
        sent += 1
      }
    } catch (err) {
      deps.logger.warn('jpeg relay: the pump failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      session.end('error')
    } finally {
      deps.logger.info('jpeg relay: session over', {
        tags: { deviceId },
        meta: { pipelineKey: lease.pipelineKey, sent, skipped },
      })
      await releaseQuietly(deviceId, lease)
    }
  }

  return {
    async offer(input) {
      const { deviceId } = input
      if (deps.nodeStreams === undefined) {
        deps.logger.warn('jpeg relay: refused — this process has no node streams', {
          tags: { deviceId },
        })
        return { status: 'refused', reason: 'source-unavailable', detail: 'no node streams' }
      }
      let lease: JpegFrameHandle
      try {
        lease = await deps.acquire(input)
      } catch (err) {
        if (err instanceof JpegLiveRefusedError) {
          return { status: 'refused', reason: err.reason, detail: err.message }
        }
        deps.logger.error('jpeg relay: acquiring the picture failed', {
          tags: { deviceId },
          meta: { error: errMsg(err) },
        })
        return { status: 'refused', reason: 'producer-failed', detail: errMsg(err) }
      }
      let opened = false
      let lapse: ReturnType<typeof setTimeout> | undefined
      const result = deps.nodeStreams.offer({
        purpose: JPEG_RELAY_PURPOSE,
        label: 'jpeg-relay',
        ttlMs: JPEG_RELAY_OFFER_TTL_MS,
        handler: (session) => {
          opened = true
          clearTimeout(lapse)
          return pump(deviceId, lease, session)
        },
      })
      if (result.kind === 'refused') {
        await releaseQuietly(deviceId, lease)
        deps.logger.warn('jpeg relay: the offer was refused', {
          tags: { deviceId },
          meta: { code: result.code, detail: result.detail },
        })
        return { status: 'refused', reason: refusalReasonOf(result.code), detail: result.detail }
      }
      lapse = setTimeout(() => {
        if (opened) return
        deps.logger.info('jpeg relay: the offer was never opened', {
          tags: { deviceId },
          meta: { pipelineKey: lease.pipelineKey },
        })
        void releaseQuietly(deviceId, lease)
      }, JPEG_RELAY_OFFER_TTL_MS + 1_000)
      lapse.unref?.()
      return { status: 'offer', offer: result.offer }
    },
  }
}
