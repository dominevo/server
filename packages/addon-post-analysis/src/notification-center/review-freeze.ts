/**
 * Freezing a review set at send time (planning#1499): the clean frame a notification was built
 * from, the boxes the camera had at that instant and the camera's zones, kept once per
 * `recordId|deviceId|subjectTrackId` so every recipient and every retry answers on the same picture.
 *
 * Runs only AFTER the confirm gate, so a suppressed row writes nothing. Every way it can decline
 * is a named log line tagged with the camera (D391), and the push goes without a review reference.
 */
import type { IScopedLogger } from '@dominevo/types'
import { readJpegSize } from '../pipeline-analytics/retrain/jpeg-dimensions.js'
import { isLinkedStillId } from './linked-stills.js'
import type { NcTrackAtInstant } from './notification-image.js'
import { occupancyBoxesAt, occupancyDrawnBoxes } from './occupancy-debug.js'
import type { NcOutboxEntry } from './outbox.js'
import { parcelReviewAt } from './review-parcel.js'
import {
  buildReviewSet,
  REVIEW_SET_BOX_TOLERANCE_MS,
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
  ensure(row: ReviewSetRow, bytes: Buffer): Promise<EnsuredReviewSet>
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

/** The set id, or null when none was frozen (the reason is logged). */
export async function freezeReviewSet(
  deps: ReviewFreezeDeps,
  input: ReviewFreezeInput,
): Promise<string | null> {
  const { entry, source, cameraDeviceId } = input
  const subjectTrackId = entry.payload.subject.trackId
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
  if (deps.reviewSets === undefined) return skip('no-store')
  const { packagePhase, packageDebug } = entry.payload.subject
  // A pick-up's picture is of who took the parcel, and its spot is empty whether the pick-up is
  // right or wrong: no answer about a box would say which (planning#1650).
  if (packagePhase === 'picked-up') return skip('parcel-picked-up')
  // An occupancy change knows the boxes it counted even when its picture belongs to no track: a
  // parked object has none, and an emptied zone is photographed (planning#1627).
  const { occupancy } = entry.payload.subject
  const counted = occupancy?.debug
  if (
    subjectTrackId === undefined ||
    isLinkedStillId(subjectTrackId) ||
    (isStillShelfId(subjectTrackId) && counted === undefined)
  ) {
    return skip('no-subject-track')
  }
  if (cameraDeviceId === null) return skip('composite-picture')
  if (source === undefined) return skip('no-source-frame')
  if (source.annotated) return skip('source-not-clean')
  const bytes = Buffer.from(source.bytes)
  const size = readJpegSize(bytes)
  if (size === null) return skip('frame-unreadable')
  let tracks: readonly NcTrackAtInstant[] | null = null
  if (deps.getTracksAt !== undefined) {
    try {
      tracks = await deps.getTracksAt(cameraDeviceId, source.timestamp, REVIEW_SET_BOX_TOLERANCE_MS)
    } catch (err) {
      deps.logger.warn('review set tracks read failed', {
        tags: { deviceId: cameraDeviceId },
        meta: { error: String(err) },
      })
    }
  }
  const tracksUnreadable = tracks === null
  if (packagePhase === 'delivered') {
    const parcel = parcelReviewAt(
      entry.payload.subject,
      subjectTrackId,
      source.timestamp,
      tracks ?? [],
    )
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
    at: source.timestamp,
    width: size.width,
    height: size.height,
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
    const ensured = await deps.reviewSets.ensure(built.row, bytes)
    return ensured.row.id
  } catch (err) {
    return skip('write-failed', { error: String(err) })
  }
}
