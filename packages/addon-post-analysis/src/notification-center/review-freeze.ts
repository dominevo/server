/**
 * Freezing a review set at send time (planning#1499): the clean frame a notification was built
 * from, the boxes the camera had at that instant and the camera's zones, kept once per
 * `recordId|deviceId|subjectTrackId` so every recipient and every retry answers on the same picture.
 *
 * Runs only AFTER the confirm gate, so a suppressed row writes nothing. Every way it can decline
 * is a named log line tagged with the camera (D391), and the push goes without a review reference.
 *
 * A zone count (planning#1650) is asked about even when there is no frame: the number is known
 * without one, so the set is frozen with the question alone and the reason. A frame of the moment
 * before the change is no frame of the count: a departure is pictured on who left (D691).
 */
import type { IScopedLogger } from '@dominevo/types'
import { readJpegSize } from '../pipeline-analytics/retrain/jpeg-dimensions.js'
import { isLinkedStillId } from './linked-stills.js'
import { mediaAnchor } from './media-anchor.js'
import type { NcTrackAtInstant } from './notification-image.js'
import { occupancyBoxesAt, occupancyDrawnBoxes } from './occupancy-debug.js'
import type { NcOutboxEntry, NcOutboxOccupancySubject } from './outbox.js'
import { parcelReviewAt } from './review-parcel.js'
import type { ReviewNoFrame } from './review-count.js'
import {
  buildFramelessSet,
  buildReviewSet,
  REVIEW_SET_BOX_TOLERANCE_MS,
  type ReviewCountInput,
  type ReviewSetRow,
  type ReviewZoneInput,
} from './review-set.js'
import type { EnsuredReviewSet } from './review-set-store.js'
import { isStillShelfId } from './still-shelf.js'
import type { NcSubjectTrailPoint } from './trigger-zone-still.js'

/** The clean stored frame a flagged row's picture was rendered from. */
export interface NcReviewSource {
  readonly bytes: Uint8Array
  readonly timestamp: number
  /** True when the stored kind already carries a burnt-in box: not a frame to put boxes on. */
  readonly annotated: boolean
}

/** What the freeze asks of the store. */
export interface NcReviewSetPort {
  ensure(row: ReviewSetRow, bytes: Buffer | null): Promise<EnsuredReviewSet>
}

export interface ReviewFreezeDeps {
  readonly logger: IScopedLogger
  readonly reviewSets?: NcReviewSetPort
  readonly getTracksAt?: (
    deviceId: number,
    timestamp: number,
    toleranceMs: number,
  ) => Promise<readonly NcTrackAtInstant[]>
  readonly getZones?: (deviceId: number) => Promise<readonly ReviewZoneInput[]>
  /** The subject's trail, normalised to the frame, oldest first. */
  readonly getSubjectTrail?: (
    deviceId: number,
    trackId: string,
  ) => Promise<readonly NcSubjectTrailPoint[]>
  readonly now: () => number
}

export interface ReviewFreezeInput {
  readonly entry: NcOutboxEntry
  readonly source: NcReviewSource | undefined
  /** The camera the frame is of (the primary image camera), `null` for a composite. */
  readonly cameraDeviceId: number | null
}

/** What a set is keyed by when the change it counts has no track and no photograph. */
const COUNT_ONLY_SUBJECT = 'occupancy-count'

/** The frame to freeze, or why there is none. */
type FrameToFreeze =
  | {
      readonly ok: true
      readonly bytes: Buffer
      readonly at: number
      readonly width: number
      readonly height: number
      readonly cameraDeviceId: number
    }
  | { readonly ok: false; readonly reason: ReviewNoFrame }

function frameToFreeze({ source, cameraDeviceId }: ReviewFreezeInput): FrameToFreeze {
  if (cameraDeviceId === null) return { ok: false, reason: 'composite-picture' }
  if (source === undefined) return { ok: false, reason: 'no-source-frame' }
  if (source.annotated) return { ok: false, reason: 'source-not-clean' }
  const bytes = Buffer.from(source.bytes)
  const size = readJpegSize(bytes)
  if (size === null) return { ok: false, reason: 'frame-unreadable' }
  const { width, height } = size
  return { ok: true, bytes, at: source.timestamp, width, height, cameraDeviceId }
}

/**
 * Whether a frame shows the scene that was counted. A departure is dated by the last sight of who
 * left, so only a frame from the moment it was concluded surely shows them gone; an arrival is in
 * the picture from the moment it was seen.
 */
function showsTheCount(
  subject: NcOutboxEntry['payload']['subject'],
  { occupied, count, previousCount }: NcOutboxOccupancySubject,
  frameAt: number,
): boolean {
  if (!occupied || (previousCount !== undefined && count < previousCount)) {
    return frameAt >= subject.timestamp
  }
  return frameAt >= mediaAnchor(subject).atMs - REVIEW_SET_BOX_TOLERANCE_MS
}

/** The question about a count, as the notification says it. */
function countAsked({
  count,
  className,
  zone,
  debug,
}: NcOutboxOccupancySubject): Omit<ReviewCountInput, 'countedTrackIds'> {
  return {
    counted: count,
    ...(className === undefined ? {} : { className }),
    ...(debug?.zoneId === undefined ? {} : { zoneId: debug.zoneId }),
    ...(zone === undefined ? {} : { zoneName: zone }),
  }
}

/**
 * The set as it is KEPT, which may be the one an earlier notification of the same change froze, or
 * null when there is none (the reason is logged).
 */
export async function freezeReviewSet(
  deps: ReviewFreezeDeps,
  input: ReviewFreezeInput,
): Promise<ReviewSetRow | null> {
  const { entry } = input
  const { occupancy } = entry.payload.subject
  const subjectTrackId =
    entry.payload.subject.trackId ?? (occupancy === undefined ? undefined : COUNT_ONLY_SUBJECT)
  const skip = (reason: string, extra: Record<string, unknown> = {}): null => {
    deps.logger.info('review set not frozen', {
      tags: { deviceId: entry.deviceId },
      meta: {
        reason,
        ruleId: entry.ruleId,
        targetId: entry.targetId,
        eventId: entry.recordId,
        ...extra,
      },
    })
    return null
  }
  const { reviewSets } = deps
  if (reviewSets === undefined) return skip('no-store')
  const { packagePhase, packageDebug } = entry.payload.subject
  // A pick-up's picture is of who took the parcel, and its spot is empty whether the pick-up is
  // right or wrong: no answer about a box would say which (planning#1650).
  if (packagePhase === 'picked-up') return skip('parcel-picked-up')
  // An occupancy change knows the boxes it counted even when its picture belongs to no track: a
  // parked object has none, and an emptied zone is photographed (planning#1627).
  const counted = occupancy?.debug
  if (
    subjectTrackId === undefined ||
    (occupancy === undefined && (isLinkedStillId(subjectTrackId) || isStillShelfId(subjectTrackId)))
  ) {
    return skip('no-subject-track')
  }
  const freezeCountAlone = async (
    asked: NcOutboxOccupancySubject,
    noFrame: ReviewNoFrame,
  ): Promise<ReviewSetRow | null> => {
    deps.logger.info('count asked about without a frame', {
      tags: { deviceId: entry.deviceId },
      meta: { reason: noFrame, ruleId: entry.ruleId, eventId: entry.recordId },
    })
    const row = buildFramelessSet({
      recordId: entry.recordId,
      deviceId: input.cameraDeviceId ?? entry.deviceId,
      subjectTrackId,
      at: entry.payload.subject.timestamp,
      noFrame,
      count: countAsked(asked),
      now: deps.now(),
    })
    try {
      return (await reviewSets.ensure(row, null)).row
    } catch (err) {
      return skip('write-failed', { error: String(err) })
    }
  }
  const frame = frameToFreeze(input)
  if (!frame.ok) {
    return occupancy === undefined ? skip(frame.reason) : freezeCountAlone(occupancy, frame.reason)
  }
  if (occupancy !== undefined && !showsTheCount(entry.payload.subject, occupancy, frame.at)) {
    return freezeCountAlone(occupancy, 'before-the-count')
  }
  const { cameraDeviceId } = frame
  let tracks: readonly NcTrackAtInstant[] | null = null
  if (deps.getTracksAt !== undefined) {
    try {
      tracks = await deps.getTracksAt(cameraDeviceId, frame.at, REVIEW_SET_BOX_TOLERANCE_MS)
    } catch (err) {
      deps.logger.warn('review set tracks read failed', {
        tags: { deviceId: cameraDeviceId },
        meta: { error: String(err) },
      })
    }
  }
  const tracksUnreadable = tracks === null
  if (packagePhase === 'delivered') {
    const parcel = parcelReviewAt(entry.payload.subject, subjectTrackId, frame.at, tracks ?? [])
    if (!parcel.ok) {
      return skip(parcel.reason, parcel.offsetMs === undefined ? {} : { offsetMs: parcel.offsetMs })
    }
    tracks = parcel.tracks
  }
  let zones: readonly ReviewZoneInput[] | null = null
  if (deps.getZones !== undefined) {
    try {
      zones = await deps.getZones(cameraDeviceId)
    } catch (err) {
      deps.logger.warn('review set zones read failed', {
        tags: { deviceId: cameraDeviceId },
        meta: { error: String(err) },
      })
    }
  }
  const boxes = occupancy === undefined ? undefined : occupancyBoxesAt(occupancy, tracks ?? [])
  const changedId = boxes === undefined ? subjectTrackId : boxes.changed[0]?.trackId
  let trail: readonly NcSubjectTrailPoint[] | null = []
  if (deps.getSubjectTrail !== undefined && changedId !== undefined) {
    try {
      trail = await deps.getSubjectTrail(cameraDeviceId, changedId)
    } catch (err) {
      trail = null
      deps.logger.warn('review set trail read failed', {
        tags: { deviceId: cameraDeviceId },
        meta: { error: String(err) },
      })
    }
  }
  const built = buildReviewSet({
    recordId: entry.recordId,
    deviceId: cameraDeviceId,
    subjectTrackId,
    at: frame.at,
    width: frame.width,
    height: frame.height,
    tracks: boxes === undefined ? tracks : occupancyDrawnBoxes(boxes),
    ...(boxes === undefined ? {} : { subjectBoxOf: changedId ?? null }),
    ...(packagePhase === 'delivered'
      ? { subjectJudged: packageDebug ?? {}, tracksUnreadable }
      : {}),
    zones:
      counted?.zoneId === undefined
        ? zones
        : (zones?.filter(({ id }) => id === counted.zoneId) ?? null),
    trail,
    now: deps.now(),
    ...(occupancy === undefined
      ? {}
      : {
          count: {
            ...countAsked(occupancy),
            ...(boxes === undefined || (tracksUnreadable && occupancy.count > 0)
              ? {}
              : { countedTrackIds: boxes.counted.map(({ trackId }) => trackId) }),
          },
        }),
  })
  if (built.notes.length > 0) {
    deps.logger.info('review set built with gaps', {
      tags: { deviceId: cameraDeviceId },
      meta: { notes: built.notes, setId: built.row.id, eventId: entry.recordId },
    })
  }
  if (built.pathAbsence !== null) {
    deps.logger.info('review set without a path', {
      tags: { deviceId: cameraDeviceId },
      meta: { ...built.pathAbsence, setId: built.row.id, eventId: entry.recordId },
    })
  }
  try {
    return (await reviewSets.ensure(built.row, frame.bytes)).row
  } catch (err) {
    if (occupancy === undefined) return skip('write-failed', { error: String(err) })
    deps.logger.warn('review frame not stored', {
      tags: { deviceId: cameraDeviceId },
      meta: { setId: built.row.id, eventId: entry.recordId, error: String(err) },
    })
    return freezeCountAlone(occupancy, 'frame-not-stored')
  }
}
