/**
 * The NODE side of an LL-HLS relay (planning#1359 P4): the node that holds a camera's source
 * remuxes it LOCALLY (copy, parts cut, counted in THIS node's ffmpeg budget) and offers the units to
 * the hub as a node stream, so a viewer of an agent-owned camera moves compressed fMP4 parts across
 * the mesh and never frames (D9, D18, D1172).
 *
 * `offer()` admits and opens the local remux FIRST: a refusal (sleeping battery camera, no source, a
 * source that would need an encode, the ffmpeg budget) is the reply, named, and an offer exists only
 * for a remux that is running. The reference is released when the session ends, or when the hub
 * never opens the offer.
 *
 * Unlike the JPEG relay nothing here is dropped: an fMP4 stream with a hole is a corrupt segment. A
 * link that does not drain within {@link HLS_RELAY_DRAIN_DEADLINE_MS}, and a subscription the plane
 * closed as a slow consumer, END the session (named in the log); the hub's ring is ended with it and
 * its viewers are answered `producer-failed`, never left waiting.
 */
import {
  type AddonNodeStreams,
  errMsg,
  HLS_RELAY_PURPOSE,
  type HlsRelayOfferInput,
  type HlsRelayOfferReply,
  type IScopedLogger,
  type NodeStreamRefusalCode,
  type NodeStreamSession,
} from '@dominevo/types'

import { JpegLiveRefusedError } from '../jpeg-live/jpeg-live-errors.js'
import type { JpegAdmission } from '../stream-broker/egress-transcode-manager.js'
import { LiveHlsTranscodeRequiredError } from './egress-live-hls-source.js'
import type { LiveHlsAdmitInput } from './live-hls-plane.js'
import type { LiveHlsSource, LiveHlsSourcePort } from './live-hls-producers.js'
import { encodeHlsRelayUnit } from './live-hls-relay-wire.js'

/** The offer lapses (and its remux is released) if the hub has not opened it by then. */
export const HLS_RELAY_OFFER_TTL_MS = 15_000
/** A link that has not taken a record this long after it filled is cut. */
export const HLS_RELAY_DRAIN_DEADLINE_MS = 10_000
/** Parts a pump may fall behind by before the plane closes it (a long GC pause, not a stall). */
const SUBSCRIBER_QUEUE_CAPACITY = 128

export interface HlsRelayOffererDeps {
  readonly logger: IScopedLogger
  readonly nodeStreams: AddonNodeStreams | undefined
  /** This node's own admission (disabled device, sleeping battery camera + intent). */
  readonly admit: (input: LiveHlsAdmitInput) => Promise<JpegAdmission>
  /** The LOCAL remux (the egress source), never a relayed one. */
  readonly source: LiveHlsSourcePort
  readonly drainDeadlineMs?: number
  readonly offerTtlMs?: number
}

export interface HlsRelayOfferer {
  offer(input: HlsRelayOfferInput): Promise<HlsRelayOfferReply>
}

function refusalReasonOf(code: NodeStreamRefusalCode): 'capacity' | 'source-unavailable' {
  return code === 'offer-exhausted' ||
    code === 'node-sessions-exhausted' ||
    code === 'sessions-exhausted'
    ? 'capacity'
    : 'source-unavailable'
}

export function createHlsRelayOfferer(deps: HlsRelayOffererDeps): HlsRelayOfferer {
  const drainDeadlineMs = deps.drainDeadlineMs ?? HLS_RELAY_DRAIN_DEADLINE_MS
  const offerTtlMs = deps.offerTtlMs ?? HLS_RELAY_OFFER_TTL_MS

  const stopQuietly = async (deviceId: number, source: LiveHlsSource): Promise<void> => {
    try {
      await source.stop()
    } catch (err) {
      deps.logger.warn('hls relay: releasing the remux failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
    }
  }

  /** `true` when the record was taken; `false` when the link went or did not drain in time. */
  const writeWithDrain = async (
    session: NodeStreamSession,
    record: Buffer,
    gone: AbortSignal,
  ): Promise<'written' | 'gone' | 'stalled'> => {
    if (gone.aborted) return 'gone'
    if (session.stream.write(record)) return 'written'
    return new Promise((resolve) => {
      const settle = (outcome: 'written' | 'gone' | 'stalled'): void => {
        clearTimeout(timer)
        session.stream.off('drain', onDrain)
        gone.removeEventListener('abort', onGone)
        resolve(outcome)
      }
      const onDrain = (): void => settle('written')
      const onGone = (): void => settle('gone')
      const timer = setTimeout(() => settle('stalled'), drainDeadlineMs)
      session.stream.once('drain', onDrain)
      gone.addEventListener('abort', onGone, { once: true })
    })
  }

  const pump = async (
    deviceId: number,
    input: HlsRelayOfferInput,
    source: LiveHlsSource,
    session: NodeStreamSession,
  ): Promise<void> => {
    const gone = new AbortController()
    void session.ended.then(() => gone.abort())
    session.stream.on('error', (err: Error) => {
      deps.logger.warn('hls relay: the link failed', {
        tags: { deviceId },
        meta: { error: err.message },
      })
      session.end('error')
    })
    const subscription = source.plane.subscribe({
      tag: `hls-relay/${String(deviceId)}/${input.profile}`,
      queueCapacity: SUBSCRIBER_QUEUE_CAPACITY,
    })
    gone.signal.addEventListener('abort', () => subscription.release(), { once: true })
    let sent = 0
    let bytes = 0
    let over = 'the session ended'
    let stalled = false
    try {
      for await (const packet of subscription.packets()) {
        const outcome = await writeWithDrain(
          session,
          encodeHlsRelayUnit(packet.kind, packet.data),
          gone.signal,
        )
        if (outcome === 'gone') break
        if (outcome === 'stalled') {
          stalled = true
          over = `the link did not drain in ${String(drainDeadlineMs)} ms`
          deps.logger.warn('hls relay: the link does not drain — ending the relay', {
            tags: { deviceId },
            meta: { profile: input.profile, sent },
          })
          session.end('error')
          break
        }
        sent += 1
        bytes += packet.data.length
      }
      if (!gone.signal.aborted && !stalled) {
        over = `the local remux ended (${subscription.closedReason ?? 'ended'})`
        deps.logger.warn('hls relay: the local remux ended — ending the relay', {
          tags: { deviceId },
          meta: { profile: input.profile, reason: subscription.closedReason, sent },
        })
        session.end('error')
      }
    } catch (err) {
      over = `the pump failed (${errMsg(err)})`
      deps.logger.warn('hls relay: the pump failed', {
        tags: { deviceId },
        meta: { error: errMsg(err) },
      })
      session.end('error')
    } finally {
      subscription.release()
      deps.logger.info('hls relay: session over', {
        tags: { deviceId },
        meta: { profile: input.profile, sent, bytes, over },
      })
      await stopQuietly(deviceId, source)
    }
  }

  return {
    async offer(input) {
      const { deviceId } = input
      if (deps.nodeStreams === undefined) {
        deps.logger.warn('hls relay: refused — this process has no node streams', {
          tags: { deviceId },
        })
        return { status: 'refused', reason: 'source-unavailable', detail: 'no node streams' }
      }
      const intent = input.liveIntent ? 'play' : 'glance'
      const admission = await deps.admit({ deviceId, profile: input.profile, intent })
      if (!admission.admit) {
        deps.logger.info("hls relay: refused by this node's admission", {
          tags: { deviceId },
          meta: { reason: admission.reason, detail: admission.detail },
        })
        return { status: 'refused', reason: admission.reason, detail: admission.detail }
      }
      let source: LiveHlsSource
      try {
        source = await deps.source.open(deviceId, input.profile, intent)
      } catch (err) {
        if (err instanceof JpegLiveRefusedError) {
          deps.logger.info('hls relay: refused — the remux cannot start', {
            tags: { deviceId },
            meta: { reason: err.reason, detail: err.message },
          })
          return { status: 'refused', reason: err.reason, detail: err.message }
        }
        if (err instanceof LiveHlsTranscodeRequiredError) {
          deps.logger.info('hls relay: refused — the source cannot be copied', {
            tags: { deviceId },
          })
          return { status: 'refused', reason: 'source-unavailable', detail: err.message }
        }
        deps.logger.error('hls relay: starting the remux failed', {
          tags: { deviceId },
          meta: { error: errMsg(err) },
        })
        return { status: 'refused', reason: 'producer-failed', detail: errMsg(err) }
      }
      let opened = false
      let lapse: ReturnType<typeof setTimeout> | undefined
      const result = deps.nodeStreams.offer({
        purpose: HLS_RELAY_PURPOSE,
        label: 'hls-relay',
        ttlMs: offerTtlMs,
        handler: (session) => {
          opened = true
          clearTimeout(lapse)
          return pump(deviceId, input, source, session)
        },
      })
      if (result.kind === 'refused') {
        await stopQuietly(deviceId, source)
        deps.logger.warn('hls relay: the offer was refused', {
          tags: { deviceId },
          meta: { code: result.code, detail: result.detail },
        })
        return { status: 'refused', reason: refusalReasonOf(result.code), detail: result.detail }
      }
      lapse = setTimeout(() => {
        if (opened) return
        deps.logger.info('hls relay: the offer was never opened', {
          tags: { deviceId },
          meta: { profile: input.profile },
        })
        void stopQuietly(deviceId, source)
      }, offerTtlMs + 1_000)
      lapse.unref?.()
      return { status: 'offer', offer: result.offer }
    },
  }
}
