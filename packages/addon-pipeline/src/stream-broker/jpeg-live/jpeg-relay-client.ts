/**
 * The HUB side of a JPEG relay (planning#1282 P3c): the watch plane lives on the hub, the camera's
 * source on another node, so the picture is cut THERE and read here from a node stream.
 *
 * One relay per `(node, device, slot, width, fps)`, however many sessions watch it: it is
 * reference counted like the local child, and the plane a session reads is a mirror — a
 * `JpegFramePlane` this class publishes the newest relayed picture into. A relay that ends
 * (the link dropped, the node went offline, the producer ended) ends its plane, and the session
 * that polls it replaces the lease; nothing here retries on a timer.
 */
import {
  type AddonNodeStreams,
  errMsg,
  type IScopedLogger,
  type JpegRelayOfferInput,
  type JpegRelayOfferReply,
  type NodeStreamSession,
} from '@dominevo/types'

import type {
  JpegFrameHandle,
  JpegFrameRequest,
} from '../stream-broker/egress-transcode-manager.js'
import { jpegFrameSharingKey } from '../stream-broker/egress-transcode-manager.js'
import { JpegFramePlane } from './jpeg-frame-plane.js'
import { JpegLiveRefusedError } from './jpeg-live-errors.js'
import { JpegRelayFrameDecoder } from './jpeg-relay-wire.js'

export const JPEG_RELAY_KEY_PREFIX = 'relay:'

export interface JpegRelayClientDeps {
  readonly logger: IScopedLogger
  readonly nodeStreams: AddonNodeStreams | undefined
  /** Ask the node that holds the source for a relay offer (a pinned `offerJpegRelay`). */
  readonly offerRelay: (nodeId: string, input: JpegRelayOfferInput) => Promise<JpegRelayOfferReply>
}

export interface JpegRelayClient {
  acquire(nodeId: string, request: JpegFrameRequest): Promise<JpegFrameHandle>
  /** `true` when `pipelineKey` was a relay key (and has been released); `false` leaves it to the caller. */
  release(pipelineKey: string): Promise<boolean>
  size(): number
  dispose(): Promise<void>
}

interface RelayEntry {
  /** The sharing key (node + picture), one live entry at a time. */
  readonly key: string
  /** The release handle: unique per entry, so a lease on a dead relay never closes its replacement. */
  readonly leaseKey: string
  readonly deviceId: number
  readonly plane: JpegFramePlane
  refs: number
  session: NodeStreamSession | null
}

export function createJpegRelayClient(deps: JpegRelayClientDeps): JpegRelayClient {
  /** The live entry per sharing key. */
  const entries = new Map<string, RelayEntry>()
  /** Every entry that still has holders, by release handle. */
  const byLease = new Map<string, RelayEntry>()
  let generation = 0
  const starting = new Map<string, Promise<RelayEntry>>()

  const start = async (
    key: string,
    nodeId: string,
    request: JpegFrameRequest,
  ): Promise<RelayEntry> => {
    const { deviceId } = request
    if (deps.nodeStreams === undefined) {
      throw new JpegLiveRefusedError(
        deviceId,
        'source-unavailable',
        'this process has no node streams',
      )
    }
    const reply = await deps.offerRelay(nodeId, {
      deviceId,
      slot: request.slot,
      width: request.width,
      fps: request.fps,
      liveIntent: request.liveIntent,
    })
    if (reply.status === 'refused') {
      throw new JpegLiveRefusedError(deviceId, reply.reason, reply.detail)
    }
    const opened = await deps.nodeStreams.open(reply.offer)
    if (opened.kind === 'refused') {
      deps.logger.warn('jpeg relay: the hub could not open the offer', {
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
    const plane = new JpegFramePlane()
    generation += 1
    const entry: RelayEntry = {
      key,
      leaseKey: `${key}#${String(generation)}`,
      deviceId,
      plane,
      refs: 0,
      session: opened.session,
    }
    const decoder = new JpegRelayFrameDecoder()
    let frames = 0
    opened.session.stream.on('error', (err: Error) => {
      deps.logger.warn('jpeg relay: the link failed', {
        tags: { deviceId },
        meta: { nodeId, error: err.message },
      })
      opened.session.end('error')
    })
    opened.session.stream.on('data', (chunk: Buffer) => {
      try {
        for (const frame of decoder.push(chunk)) {
          plane.publish(frame)
          frames += 1
        }
      } catch (err) {
        deps.logger.warn('jpeg relay: a corrupt record ended the relay', {
          tags: { deviceId },
          meta: { nodeId, error: errMsg(err) },
        })
        opened.session.end('error')
      }
    })
    void opened.session.ended.then((end) => {
      deps.logger.info('jpeg relay: relay ended', {
        tags: { deviceId },
        meta: { nodeId, key, reason: end.reason, frames, bytesIn: end.bytesIn },
      })
      plane.end(`the relay from ${nodeId} ended (${end.reason})`)
      if (entries.get(key) === entry) entries.delete(key)
    })
    entries.set(key, entry)
    deps.logger.info('jpeg relay: relay opened', {
      tags: { deviceId },
      meta: { nodeId, key },
    })
    return entry
  }

  return {
    async acquire(nodeId, request) {
      const key = `${JPEG_RELAY_KEY_PREFIX}${nodeId}:${jpegFrameSharingKey(request)}`
      let entry = entries.get(key)
      if (entry === undefined || entry.plane.ended !== null) {
        let pending = starting.get(key)
        if (pending === undefined) {
          pending = start(key, nodeId, request).finally(() => starting.delete(key))
          starting.set(key, pending)
        }
        entry = await pending
      }
      entry.refs += 1
      byLease.set(entry.leaseKey, entry)
      return { pipelineKey: entry.leaseKey, plane: entry.plane }
    },

    async release(pipelineKey) {
      if (!pipelineKey.startsWith(JPEG_RELAY_KEY_PREFIX)) return false
      const entry = byLease.get(pipelineKey)
      if (entry === undefined) return true
      entry.refs -= 1
      if (entry.refs <= 0) {
        byLease.delete(pipelineKey)
        if (entries.get(entry.key) === entry) entries.delete(entry.key)
        entry.session?.end('closed-local')
      }
      return true
    },

    size: () => entries.size,

    async dispose() {
      for (const entry of [...byLease.values()]) entry.session?.end('closed-local')
      entries.clear()
      byLease.clear()
    },
  }
}
