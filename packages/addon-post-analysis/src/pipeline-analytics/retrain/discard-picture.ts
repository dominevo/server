/**
 * "It was real" puts the discarded track's picture in the retraining set, and
 * taking that back takes it out (planning#1377).
 *
 * The copy goes through the same frame store a hand selection uses, one per
 * track. It is marked as held by the label: a hand selection, a box, a
 * completeness mark or a collection claims it, and then clearing the label
 * leaves it where it is.
 */
import type { DiscardedTrack, DiscardRetrainPicture, IScopedLogger } from '@dominevo/types'
import { errMsg } from '@dominevo/types'
import { DISCARDED_TRACK_OWNER_KIND, type MediaStore } from '../store/media-store.js'
import type { RetrainAnnotationStore } from './retrain-annotation-store.js'
import type { RetrainFrame, RetrainFrameStore } from './retrain-frame-store.js'
import type { RetrainMembershipPort, RetrainService } from './retrain-service.js'

export interface DiscardPicturePort {
  add(
    track: DiscardedTrack,
  ): Promise<Extract<DiscardRetrainPicture, 'added' | 'already-there' | 'unavailable'>>
  withdraw(
    deviceId: number,
    trackId: string,
  ): Promise<Extract<DiscardRetrainPicture, 'removed' | 'kept-by-hand' | 'none'>>
  /** The record is going: what its label put in the set stays there for good. */
  release(deviceId: number, trackId: string): Promise<void>
}

export interface DiscardPictureDeps {
  readonly frames: Pick<
    RetrainFrameStore,
    'listByTrack' | 'copyFrame' | 'mergeVerdictSubject' | 'claimByHand'
  >
  readonly annotations: Pick<RetrainAnnotationStore, 'listByFrames'>
  readonly memberships?: Pick<RetrainMembershipPort, 'collectionsOf'>
  readonly retrain: Pick<RetrainService, 'removeFrame'>
  readonly media: Pick<MediaStore, 'listInfoByOwner'>
  readonly logger: IScopedLogger
  readonly now: () => number
}

export class DiscardPicture implements DiscardPicturePort {
  constructor(private readonly deps: DiscardPictureDeps) {}

  private async framesOf(deviceId: number, trackId: string): Promise<readonly RetrainFrame[]> {
    const frames = await this.deps.frames.listByTrack(trackId)
    return frames.filter((f) => f.deviceId === deviceId)
  }

  async add(track: DiscardedTrack): Promise<'added' | 'already-there' | 'unavailable'> {
    const { deviceId, trackId } = track
    const held = await this.framesOf(deviceId, trackId)
    if (held.length > 0) {
      // A copy whose box never landed (the write after it failed) is completed here.
      for (const frame of held) {
        if (frame.cropPicture === true && frame.verdictSubjects === undefined) {
          await this.propose(frame.frameId, track)
        }
      }
      return 'already-there'
    }
    const media = await this.deps.media.listInfoByOwner(
      DISCARDED_TRACK_OWNER_KIND,
      trackId,
      deviceId,
    )
    const picture = media.find((m) => m.kind === 'keyFrame')
    if (picture === undefined) {
      this.deps.logger.info('discarded track has no picture for the retraining set', {
        tags: { deviceId },
        meta: { trackId },
      })
      return 'unavailable'
    }
    const copy = await this.deps.frames.copyFrame({
      deviceId,
      trackId,
      sourceMediaId: picture.mediaId,
      // The stored picture is the crop the gate judged, whatever the row is called.
      sourceKind: 'confirmationCrop',
      capturedAt: track.discard.decidedAt,
      fromDiscardLabel: true,
    })
    if (copy.kind !== 'copied') return 'unavailable'
    await this.propose(copy.frame.frameId, track)
    return 'added'
  }

  /** The box as a proposal on the frame, never a label of its own: the operator accepts it. */
  private async propose(frameId: string, track: DiscardedTrack): Promise<void> {
    const box = track.discard.pictureBox
    if (box === undefined) return
    const merged = await this.deps.frames.mergeVerdictSubject(frameId, {
      trackId: track.trackId,
      className: track.className,
      bbox: box,
      verdict: 'correct',
      untouched: true,
      at: this.deps.now(),
    })
    if (merged === null) throw new Error(`retrain frame ${frameId} vanished before its box landed`)
  }

  async release(deviceId: number, trackId: string): Promise<void> {
    for (const frame of await this.framesOf(deviceId, trackId)) {
      if (frame.heldByLabel === true) await this.deps.frames.claimByHand(frame.frameId)
    }
  }

  async withdraw(deviceId: number, trackId: string): Promise<'removed' | 'kept-by-hand' | 'none'> {
    const frames = await this.framesOf(deviceId, trackId)
    if (frames.length === 0) return 'none'
    const ids = frames.map((f) => f.frameId)
    const annotated = new Set(
      (await this.deps.annotations.listByFrames(ids)).map((a) => a.mediaKey),
    )
    const collected = await this.deps.memberships?.collectionsOf(ids)
    let removed = 0
    for (const frame of frames) {
      const byHand =
        frame.heldByLabel !== true ||
        frame.complete ||
        annotated.has(frame.frameId) ||
        (collected?.get(frame.frameId)?.length ?? 0) > 0
      if (byHand) continue
      await this.deps.retrain.removeFrame(frame)
      removed += 1
    }
    return removed > 0 ? 'removed' : 'kept-by-hand'
  }
}

/** Releases the holds of records that left. A failure is logged and stops no removal. */
export async function releaseDiscardPictures(
  picture: DiscardPicturePort | null,
  tracks: readonly DiscardedTrack[],
  logger: IScopedLogger,
): Promise<void> {
  for (const { deviceId, trackId } of tracks) {
    try {
      if (picture === null) throw new Error('the retraining set is not open')
      await picture.release(deviceId, trackId)
    } catch (err) {
      logger.warn('discarded record removed, its retraining picture still reads as held', {
        tags: { deviceId },
        meta: { trackId, error: errMsg(err) },
      })
    }
  }
}
