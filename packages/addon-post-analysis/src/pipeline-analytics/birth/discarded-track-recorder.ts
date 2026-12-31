/**
 * Writes a discarded track (planning#1377) OFF the frame path.
 *
 * `BirthVerdict` hands over what only the frame path can see — the track record
 * as it stood before `dropActive`, the judged pixels before the evidence slot is
 * freed — and returns at once. The decision (was a notification sent? is it a
 * near miss? does it collapse onto an earlier record?) is made here, later, off
 * the event path (D49): a failed read changes nothing but the log.
 *
 * Offers are processed one at a time, so two repeats of one subject cannot both
 * decide "keep" against a store neither has written to yet. The queue is
 * bounded; an offer past the bound is dropped and said so (D391).
 */
import type { DiscardedTrack, IScopedLogger, Track } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { deriveKeyFrameSmall } from '../pipeline/key-frame-capture.js'
import type { DiscardedTrackStore } from '../store/discarded-track-store.js'
import { DISCARDED_TRACK_OWNER_KIND, type MediaStore } from '../store/media-store.js'
import {
  cellOf,
  DISCARD_COLLAPSE_WINDOW_MS,
  type DiscardBox,
  reduceDiscard,
} from './discard-reduction.js'

/** The slice of the store the recorder decides and writes through. */
export type DiscardedTrackSink = Pick<DiscardedTrackStore, 'recentFor' | 'get' | 'put' | 'trim'>

/** The slice of the media store the recorder writes through. */
export type DiscardedMediaSink = Pick<MediaStore, 'put' | 'deleteForOwner'>

/** Offers waiting beyond this are dropped, never queued without bound. */
export const DISCARD_QUEUE_BOUND = 64

/** What the frame path captured at the retraction. */
export interface DiscardOffer {
  readonly deviceId: number
  /** The active record, read before `dropActive`. */
  readonly track: Track
  readonly box: DiscardBox
  readonly frameWidth: number
  readonly frameHeight: number
  readonly reason: string
  readonly bestScore?: number
  readonly appliedMinConfidence?: number
  readonly detectorModelId?: string
  /** How much the bar faced sat above the configured one. */
  readonly barRaisedBy?: number
  /** The box inside the kept picture, normalised to it. */
  readonly pictureBox?: DiscardBox
  readonly decidedAtMs: number
  /** The pixels the gate judged. Absent when none survived. */
  readonly keyFrame: Buffer | null
}

export interface DiscardedTrackRecorderDeps {
  readonly store: () => DiscardedTrackSink | null
  readonly mediaStore: () => DiscardedMediaSink | null
  /** Whether an immediate rule fired for the track. Fails to `true` upstream. */
  readonly wasNotified: (deviceId: number, trackId: string) => Promise<boolean>
  readonly logger: IScopedLogger
}

/** The fields of one verdict: they describe the kept picture, so they move with it. */
function verdictOf(
  offer: DiscardOffer,
): Pick<
  DiscardedTrack['discard'],
  'reason' | 'bestScore' | 'appliedMinConfidence' | 'barRaisedBy' | 'pictureBox'
> {
  return {
    reason: offer.reason,
    ...(offer.bestScore !== undefined ? { bestScore: offer.bestScore } : {}),
    ...(offer.appliedMinConfidence !== undefined
      ? { appliedMinConfidence: offer.appliedMinConfidence }
      : {}),
    // 0 when not raised: absent means a record stored before the raise was recorded.
    ...(offer.appliedMinConfidence !== undefined ? { barRaisedBy: offer.barRaisedBy ?? 0 } : {}),
    ...(offer.pictureBox !== undefined && offer.keyFrame !== null
      ? { pictureBox: offer.pictureBox }
      : {}),
  }
}

export class DiscardedTrackRecorder {
  private tail: Promise<void> = Promise.resolve()
  private pending = 0

  constructor(private readonly deps: DiscardedTrackRecorderDeps) {}

  /** Fire and forget. Never throws, never blocks. */
  offer(offer: DiscardOffer): void {
    if (this.pending >= DISCARD_QUEUE_BOUND) {
      this.deps.logger.warn('discarded track not kept — the recorder queue is full', {
        tags: { deviceId: offer.deviceId },
        meta: { trackId: offer.track.trackId, reason: offer.reason, bound: DISCARD_QUEUE_BOUND },
      })
      return
    }
    this.pending += 1
    this.tail = this.tail
      .then(() => this.process(offer))
      .catch((err: unknown) => {
        this.deps.logger.warn('discarded track not kept — the write failed', {
          tags: { deviceId: offer.deviceId },
          meta: { trackId: offer.track.trackId, reason: offer.reason, error: errMsg(err) },
        })
      })
      .finally(() => {
        this.pending -= 1
      })
  }

  /** Resolves when everything offered so far has been processed. */
  idle(): Promise<void> {
    return this.tail
  }

  private async process(offer: DiscardOffer): Promise<void> {
    const store = this.deps.store()
    if (store === null) return
    const { deviceId, track } = offer
    const log = this.deps.logger
    // A failed read changes nothing (D49): the record is judged and stored as
    // not notified, under the normal near-miss, collapse and cap rules. Keeping
    // it as notified would exempt it from all three during an outage.
    const notified = await this.deps.wasNotified(deviceId, track.trackId).catch((err: unknown) => {
      log.warn('discarded track: the notification read failed, judged as not notified', {
        tags: { deviceId },
        meta: { trackId: track.trackId, reason: offer.reason, error: errMsg(err) },
      })
      return false
    })
    const cell = cellOf(offer.box, offer.frameWidth, offer.frameHeight)
    const recent = await store.recentFor(deviceId, offer.decidedAtMs - DISCARD_COLLAPSE_WINDOW_MS)
    const decision = reduceDiscard(
      {
        reason: offer.reason,
        ...(offer.bestScore !== undefined ? { bestScore: offer.bestScore } : {}),
        ...(offer.appliedMinConfidence !== undefined
          ? { appliedMinConfidence: offer.appliedMinConfidence }
          : {}),
        notified,
        className: track.className,
        cell,
      },
      recent,
      offer.decidedAtMs,
    )
    const meta = {
      trackId: track.trackId,
      className: track.className,
      reason: offer.reason,
      bestScore: offer.bestScore ?? null,
      appliedMinConfidence: offer.appliedMinConfidence ?? null,
      notified,
      cell,
    }
    if (decision.action === 'skip') {
      log.info('discarded track not kept', {
        tags: { deviceId },
        meta: { ...meta, why: decision.why },
      })
      return
    }
    if (decision.action === 'collapse') {
      const existing = await store.get(deviceId, decision.into)
      if (existing === null) {
        // The row left between the read and now: keep this one on its own.
        await this.keep(store, offer, notified, cell)
        return
      }
      // A label was given on the picture and score it has: a later repeat changes neither.
      // Nor does a repeat with no picture: score, reason, picture and box belong together.
      const replace =
        decision.replaceKeyFrame && existing.discard.label === undefined && offer.keyFrame !== null
      const { barRaisedBy: _raised, pictureBox: _box, ...held } = existing.discard
      const next: DiscardedTrack = {
        ...existing,
        lastSeen: Math.max(existing.lastSeen, track.lastSeen),
        discard: {
          ...(replace ? held : existing.discard),
          collapsedCount: existing.discard.collapsedCount + 1,
          ...(replace ? { ...verdictOf(offer), decidedAt: offer.decidedAtMs } : {}),
        },
      }
      await store.put(next)
      if (replace) {
        await this.writeMedia(offer, decision.into)
      }
      log.info('discarded track collapsed into an earlier record', {
        tags: { deviceId },
        meta: {
          ...meta,
          into: decision.into,
          collapsedCount: next.discard.collapsedCount,
          keyFrameReplaced: replace,
        },
      })
      return
    }
    await this.keep(store, offer, notified, cell)
  }

  private async keep(
    store: DiscardedTrackSink,
    offer: DiscardOffer,
    notified: boolean,
    cell: string,
  ): Promise<void> {
    const { deviceId, track } = offer
    const record: DiscardedTrack = {
      ...track,
      active: false,
      discard: {
        ...verdictOf(offer),
        decidedAt: offer.decidedAtMs,
        ...(offer.detectorModelId !== undefined ? { detectorModelId: offer.detectorModelId } : {}),
        notified,
        collapsedCount: 1,
        cell,
      },
    }
    await store.put(record)
    const media = await this.writeMedia(offer, track.trackId)
    this.deps.logger.info('discarded track kept', {
      tags: { deviceId },
      meta: {
        trackId: track.trackId,
        className: track.className,
        reason: offer.reason,
        bestScore: offer.bestScore ?? null,
        notified,
        cell,
        keyFrame: media.keyFrame,
        keyFrameSmall: media.keyFrameSmall,
      },
    })
    const removed = await store.trim(deviceId)
    if (removed.length > 0) {
      await this.deps.mediaStore()?.deleteForOwner(DISCARDED_TRACK_OWNER_KIND, removed)
      this.deps.logger.info('discarded tracks over the per-camera cap removed', {
        tags: { deviceId },
        meta: { removed: removed.length },
      })
    }
  }

  /**
   * The keyFrame and its small companion, owned by the discarded record. A
   * failure is named, per kind, and drops nothing else (D400).
   */
  private async writeMedia(
    offer: DiscardOffer,
    ownerId: string,
  ): Promise<{ keyFrame: boolean; keyFrameSmall: boolean }> {
    const mediaStore = this.deps.mediaStore()
    const out = { keyFrame: false, keyFrameSmall: false }
    if (mediaStore === null || offer.keyFrame === null) {
      this.deps.logger.info('discarded track has no key frame', {
        tags: { deviceId: offer.deviceId },
        meta: {
          trackId: ownerId,
          cause: offer.keyFrame === null ? 'no-judged-pixels' : 'no-media-store',
        },
      })
      return out
    }
    const base = {
      deviceId: offer.deviceId,
      ownerKind: DISCARDED_TRACK_OWNER_KIND,
      ownerId,
      timestamp: offer.decidedAtMs,
    } as const
    try {
      await mediaStore.put({ ...base, kind: 'keyFrame', data: offer.keyFrame })
      out.keyFrame = true
    } catch (err) {
      this.deps.logger.warn('discarded track keyFrame not stored', {
        tags: { deviceId: offer.deviceId },
        meta: { trackId: ownerId, error: errMsg(err) },
      })
      return out
    }
    try {
      const small = await deriveKeyFrameSmall(offer.keyFrame)
      await mediaStore.put({ ...base, kind: 'keyFrameSmall', data: small })
      out.keyFrameSmall = true
    } catch (err) {
      this.deps.logger.warn('discarded track keyFrameSmall not stored', {
        tags: { deviceId: offer.deviceId },
        meta: { trackId: ownerId, error: errMsg(err) },
      })
    }
    return out
  }
}
