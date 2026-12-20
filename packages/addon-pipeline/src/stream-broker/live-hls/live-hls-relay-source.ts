/**
 * The HUB side of an LL-HLS relay (planning#1359 P4): the planes live on the hub, a camera's source
 * on another node, so the remux runs THERE and its fMP4 units are read here from a node stream.
 *
 * ## Mirror, not forward
 *
 * The relayed units are published into a local {@link Fmp4FragmentPlane}; the producer pump that
 * reads a local remux's plane reads this one unchanged and fills the SAME ring. The hub therefore
 * answers every viewer request from its own RAM: blocking reload parks on the local ring (honest —
 * the wait ends when the part is IN the ring, not when a round trip returns), and N viewers cost one
 * relay, not N. Forwarding each request would put a mesh round trip inside every part fetch and
 * every blocking reload and would multiply the link by the viewers.
 *
 * One relay per `(device, profile)`: it is the producer's source, so the producers' sharing and
 * idle stop apply as they do to a local remux. Nothing here retries on a timer: a relay that ends
 * (the link dropped, the node went offline, the remux ended) ends its plane with the reason, the
 * producer tears its ring down, and every viewer is answered `producer-failed` with that reason.
 */
import {
  type AddonNodeStreams,
  type CamProfile,
  errMsg,
  type HlsRelayOfferInput,
  type HlsRelayOfferReply,
  type IScopedLogger,
  type LiveHlsIntent,
} from '@dominevo/types'
import { Fmp4FragmentPlane } from '@dominevo/types/node'

import { JpegLiveRefusedError } from '../jpeg-live/jpeg-live-errors.js'
import type { LiveHlsSource, LiveHlsSourcePort } from './live-hls-producers.js'
import { HlsRelayUnitDecoder } from './live-hls-relay-wire.js'

export interface LiveHlsRelaySourceDeps {
  readonly logger: IScopedLogger
  readonly nodeStreams: () => AddonNodeStreams | undefined
  /** Ask the node that holds the source for a relay offer (a pinned `offerHlsRelay`). */
  readonly offerRelay: (nodeId: string, input: HlsRelayOfferInput) => Promise<HlsRelayOfferReply>
}

/** A source that knows the node it is fed from. */
export interface LiveHlsRelaySource {
  open(
    nodeId: string,
    deviceId: number,
    profile: CamProfile,
    intent: LiveHlsIntent,
  ): Promise<LiveHlsSource>
}

export function createLiveHlsRelaySource(deps: LiveHlsRelaySourceDeps): LiveHlsRelaySource {
  return {
    async open(nodeId, deviceId, profile, intent) {
      const nodeStreams = deps.nodeStreams()
      if (nodeStreams === undefined) {
        throw new JpegLiveRefusedError(
          deviceId,
          'source-unavailable',
          'this process has no node streams',
        )
      }
      const reply = await deps.offerRelay(nodeId, {
        deviceId,
        profile,
        liveIntent: intent === 'play',
      })
      if (reply.status === 'refused') {
        deps.logger.info('hls relay: the node refused', {
          tags: { deviceId },
          meta: { nodeId, reason: reply.reason, detail: reply.detail },
        })
        throw new JpegLiveRefusedError(deviceId, reply.reason, reply.detail)
      }
      const opened = await nodeStreams.open(reply.offer)
      if (opened.kind === 'refused') {
        deps.logger.warn('hls relay: the hub could not open the offer', {
          tags: { deviceId },
          meta: { nodeId, code: opened.code, detail: opened.detail },
        })
        throw new JpegLiveRefusedError(
          deviceId,
          opened.code === 'node-sessions-exhausted' || opened.code === 'sessions-exhausted'
            ? 'capacity'
            : 'source-unavailable',
          `node stream refused (${opened.code})`,
        )
      }
      const { session } = opened
      const plane = new Fmp4FragmentPlane()
      const decoder = new HlsRelayUnitDecoder()
      let units = 0
      let endReason: string | null = null
      const endWith = (reason: string): void => {
        if (endReason !== null) return
        endReason = reason
        plane.end(reason)
      }
      session.stream.on('error', (err: Error) => {
        deps.logger.warn('hls relay: the link failed', {
          tags: { deviceId },
          meta: { nodeId, error: err.message },
        })
        session.end('error')
      })
      let corrupt = false
      session.stream.on('data', (chunk: Buffer) => {
        // A corrupt record ends the relay once; chunks still in flight are ignored.
        if (corrupt) return
        try {
          for (const unit of decoder.push(chunk)) {
            plane.publish(unit)
            units += 1
          }
        } catch (err) {
          corrupt = true
          deps.logger.warn('hls relay: a corrupt record ended the relay', {
            tags: { deviceId },
            meta: { nodeId, error: errMsg(err) },
          })
          endWith(`corrupt relay record (${errMsg(err)})`)
          session.end('error')
        }
      })
      void session.ended.then((end) => {
        deps.logger.info('hls relay: relay ended', {
          tags: { deviceId },
          meta: { nodeId, profile, reason: end.reason, units, bytesIn: end.bytesIn },
        })
        endWith(`the relay from ${nodeId} ended (${end.reason})`)
      })
      deps.logger.info('hls relay: relay opened', {
        tags: { deviceId },
        meta: { nodeId, profile },
      })
      return {
        plane,
        endReason: () => endReason,
        stop: async () => {
          endWith('closed locally')
          session.end('closed-local')
        },
      }
    },
  }
}

/**
 * The source the producers use: a camera whose source lives on another node is relayed from there,
 * every other camera is remuxed locally. The owner is asked per open, never cached, so a camera that
 * moved is followed by the next producer start.
 */
export function createRoutedLiveHlsSource(deps: {
  readonly local: LiveHlsSourcePort
  readonly relay: LiveHlsRelaySource
  readonly remoteOwner: () => Promise<string | null>
}): LiveHlsSourcePort {
  return {
    async open(deviceId, profile, intent) {
      const owner = await deps.remoteOwner()
      if (owner === null) return deps.local.open(deviceId, profile, intent)
      return deps.relay.open(owner, deviceId, profile, intent)
    },
  }
}
