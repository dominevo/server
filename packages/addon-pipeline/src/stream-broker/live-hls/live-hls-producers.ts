/**
 * The LL-HLS producers (planning#1359): ONE remux per camera x profile, started by the first
 * session that asks, shared by every later one, stopped `idleStopMs` after the last session left.
 *
 * ## What is a producer
 *
 * A part-cut fMP4 plane (`Fmp4FragmentPlane`, fed by the egress `fragments` transport) read by a
 * pump into a {@link LiveHlsRing}. The ffmpeg child, the copy decision, the software retry, the
 * liveness removal and the per-node ffmpeg budget are the egress manager's; this file owns only
 * the sharing and the idle stop, the same shape as `watch-audio-encoder.ts`.
 *
 * ## A producer that dies
 *
 * When the plane ends on its own (the child exited) the ring is ended with the reason, waiters are
 * released, and the entry is removed: the next `acquire` starts a fresh remux instead of sharing a
 * corpse. Leases already held keep a ring that answers `ended`, which the plane maps to a refusal.
 */
import type { CamProfile, IScopedLogger, LiveHlsIntent } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import type { Fmp4FragmentPlane } from '@dominevo/types/node'

import { LiveHlsRing, type LiveHlsRingOptions } from './live-hls-ring.js'
import { type HlsInitFacts, readInitFacts, readPartFacts } from './part-facts.js'

/** The media a producer reads: a part-cut fragment plane and the way to give it back. */
export interface LiveHlsSource {
  readonly plane: Fmp4FragmentPlane
  stop(): Promise<void>
  /**
   * Why the media stopped, when the source knows more than the plane's `ended` (a relay names the
   * node and the link's end reason). `null` while it runs; absent for a local remux.
   */
  readonly endReason?: () => string | null
}

/** Where the producers get their media. The real one is the egress manager (`egress-live-hls-source.ts`). */
export interface LiveHlsSourcePort {
  /**
   * Rejects when the camera cannot be remuxed by COPY or has no such stream: the caller refuses.
   * `intent` is the first session's: a node that holds the camera wakes a sleeper only for `play`.
   */
  open(deviceId: number, profile: CamProfile, intent: LiveHlsIntent): Promise<LiveHlsSource>
}

export interface LiveHlsProducersDeps {
  readonly logger: IScopedLogger
  readonly source: LiveHlsSourcePort
  readonly ring: LiveHlsRingOptions
  /** Handed to every ring's playlist; the muxer's own part cadence. */
  readonly partTargetMs: number
  /** How long a producer outlives its last session. */
  readonly idleStopMs: number
}

/** What a session holds. */
export interface LiveHlsLease {
  readonly deviceId: number
  readonly profile: CamProfile
  readonly ring: LiveHlsRing
  readonly partTargetMs: number
  /** Idempotent. The last release arms the idle stop. */
  release(): void
}

export interface LiveHlsProducers {
  acquire(deviceId: number, profile: CamProfile, intent: LiveHlsIntent): Promise<LiveHlsLease>
  /** Producers running or idling. */
  size(): number
  dispose(): Promise<void>
}

/** A pump that falls this far behind is closed by the plane; sized for a long GC pause. */
const SUBSCRIBER_QUEUE_CAPACITY = 128

/** An unreadable fragment is logged at most once per this interval, with the count since. */
export const UNREADABLE_FRAGMENT_LOG_INTERVAL_MS = 10_000

interface Entry {
  readonly key: string
  readonly deviceId: number
  readonly profile: CamProfile
  readonly ring: LiveHlsRing
  readonly source: LiveHlsSource
  refs: number
  idleTimer: ReturnType<typeof setTimeout> | null
  stopping: boolean
}

export function createLiveHlsProducers(deps: LiveHlsProducersDeps): LiveHlsProducers {
  const entries = new Map<string, Entry>()
  const opening = new Map<string, Promise<Entry>>()

  const keyOf = (deviceId: number, profile: CamProfile): string => `${deviceId}:${profile}`

  const teardown = async (entry: Entry, why: string): Promise<void> => {
    if (entry.stopping) return
    entry.stopping = true
    if (entry.idleTimer !== null) clearTimeout(entry.idleTimer)
    entry.idleTimer = null
    if (entries.get(entry.key) === entry) entries.delete(entry.key)
    entry.ring.end(why)
    entry.ring.dispose()
    try {
      await entry.source.stop()
    } catch (err) {
      deps.logger.warn('live hls: releasing the remux failed', {
        tags: { deviceId: entry.deviceId },
        meta: { profile: entry.profile, error: errMsg(err) },
      })
    }
    deps.logger.info('live hls: producer stopped', {
      tags: { deviceId: entry.deviceId },
      meta: { profile: entry.profile, why },
    })
  }

  const pump = async (entry: Entry): Promise<void> => {
    const subscription = entry.source.plane.subscribe({
      tag: `live-hls/${entry.deviceId}/${entry.profile}`,
      queueCapacity: SUBSCRIBER_QUEUE_CAPACITY,
    })
    let init: HlsInitFacts | null = null
    let droppedSinceLog = 0
    let lastDropLogAt: number | null = null
    let leadingReported = false
    const reportDropped = (): void => {
      if (droppedSinceLog === 0) return
      deps.logger.warn('live hls: fragments carry no readable video duration — dropped', {
        tags: { deviceId: entry.deviceId },
        meta: { profile: entry.profile, dropped: droppedSinceLog },
      })
      droppedSinceLog = 0
      lastDropLogAt = Date.now()
    }
    // D391: parts the ring refused because no sync part had opened a segment yet are work thrown
    // away; say so once per producer start, however the start ends.
    const reportLeading = (): void => {
      if (leadingReported || entry.ring.leadingDropped === 0) return
      leadingReported = true
      deps.logger.info('live hls: parts dropped before first independent part', {
        tags: { deviceId: entry.deviceId },
        meta: { profile: entry.profile, dropped: entry.ring.leadingDropped },
      })
    }
    try {
      for await (const packet of subscription.packets()) {
        if (entry.stopping) return
        if (packet.kind === 'init') {
          init = readInitFacts(packet.data)
          if (init === null) {
            deps.logger.error('live hls: the init segment has no video track — stopping', {
              tags: { deviceId: entry.deviceId },
              meta: { profile: entry.profile, bytes: packet.data.length },
            })
            void teardown(entry, 'init-without-video')
            return
          }
          entry.ring.setInit(packet.data)
          continue
        }
        const facts = init === null ? null : readPartFacts(packet.data, init)
        if (facts === null) {
          droppedSinceLog += 1
          if (
            lastDropLogAt === null ||
            Date.now() - lastDropLogAt >= UNREADABLE_FRAGMENT_LOG_INTERVAL_MS
          ) {
            reportDropped()
          }
          continue
        }
        const placed = entry.ring.addPart(packet.data, facts)
        if (placed !== null) {
          reportLeading()
        } else if (entry.ring.ended !== null && !entry.stopping) {
          deps.logger.warn('live hls: the ring refused a part and ended — stopping the producer', {
            tags: { deviceId: entry.deviceId },
            meta: {
              profile: entry.profile,
              reason: entry.ring.ended,
              bytes: packet.data.length,
            },
          })
          void teardown(entry, entry.ring.ended)
          return
        }
      }
    } finally {
      reportDropped()
      reportLeading()
      subscription.release()
    }
    if (!entry.stopping) {
      // A relayed source names why its link ended; the viewer is told that, not a bare 'ended'.
      const sourceReason = entry.source.endReason?.() ?? null
      deps.logger.warn('live hls: the remux ended on its own', {
        tags: { deviceId: entry.deviceId },
        meta: {
          profile: entry.profile,
          reason: subscription.closedReason ?? 'ended',
          ...(sourceReason === null ? {} : { sourceReason }),
        },
      })
      void teardown(entry, sourceReason === null ? 'remux-ended' : `remux-ended: ${sourceReason}`)
    }
  }

  const open = async (
    deviceId: number,
    profile: CamProfile,
    intent: LiveHlsIntent,
  ): Promise<Entry> => {
    const key = keyOf(deviceId, profile)
    let source: LiveHlsSource
    try {
      source = await deps.source.open(deviceId, profile, intent)
    } catch (err) {
      deps.logger.warn('live hls: the remux could not start', {
        tags: { deviceId },
        meta: { profile, error: errMsg(err) },
      })
      throw err
    }
    const entry: Entry = {
      key,
      deviceId,
      profile,
      ring: new LiveHlsRing(deps.ring),
      source,
      refs: 0,
      idleTimer: null,
      stopping: false,
    }
    entries.set(key, entry)
    deps.logger.info('live hls: producer started', {
      tags: { deviceId },
      meta: { profile },
    })
    void pump(entry).catch((err: unknown) => {
      deps.logger.error('live hls: the pump failed', {
        tags: { deviceId },
        meta: { profile, error: errMsg(err) },
      })
      void teardown(entry, 'pump-failed')
    })
    return entry
  }

  const lease = (entry: Entry): LiveHlsLease => {
    entry.refs += 1
    if (entry.idleTimer !== null) clearTimeout(entry.idleTimer)
    entry.idleTimer = null
    let released = false
    return {
      deviceId: entry.deviceId,
      profile: entry.profile,
      ring: entry.ring,
      partTargetMs: deps.partTargetMs,
      release: () => {
        if (released) return
        released = true
        entry.refs -= 1
        if (entry.refs > 0 || entry.stopping) return
        entry.idleTimer = setTimeout(() => {
          entry.idleTimer = null
          if (entry.refs === 0) void teardown(entry, 'idle')
        }, deps.idleStopMs)
        entry.idleTimer.unref?.()
      },
    }
  }

  return {
    async acquire(deviceId, profile, intent) {
      const key = keyOf(deviceId, profile)
      const existing = entries.get(key)
      if (existing !== undefined && !existing.stopping) return lease(existing)
      let starting = opening.get(key)
      if (starting === undefined) {
        starting = open(deviceId, profile, intent).finally(() => opening.delete(key))
        opening.set(key, starting)
      }
      return lease(await starting)
    },
    size: () => entries.size,
    async dispose() {
      await Promise.all([...entries.values()].map((entry) => teardown(entry, 'shutdown')))
    },
  }
}
