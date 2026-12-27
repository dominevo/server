/**
 * The review set of one notification (planning#1499): the frame the person was shown, the boxes
 * on it at that instant and the zones, FROZEN when the notification is sent.
 *
 * It belongs to the DELIVERY, not to the track: a short-lived track is deleted within seconds, and
 * the app opens the notification minutes later. One set per (record, camera, subject track), shared
 * by every row of that record (several people, group members, retries, several rules), so the frame
 * is stored once and the answer to a box is one fact.
 *
 * Pure: this file builds the row, the store (`review-set-store.ts`) keeps it.
 */
import { createHash } from 'node:crypto'
import { PackageLlmVerdictSchema, PackageSeenSchema } from '@dominevo/types'
import { z } from 'zod'
import type { NcTrackAtInstant } from './notification-image.js'
import {
  type ReviewCount,
  ReviewCountSchema,
  type ReviewNoFrame,
  ReviewNoFrameSchema,
} from './review-count.js'
import { type SubjectPathAt, subjectPathAt, subjectPathFrom } from './subject-path-at.js'
import type { NcSubjectTrailPoint } from './trigger-zone-still.js'

/** The media location the frames live under: a tenant of the `artifacts` class, like the retrain frames. */
export const REVIEW_MEDIA_LOCATION = 'reviewSets'

/** How long a set lives after its last registration. */
export const REVIEW_SET_TTL_MS = 24 * 3600_000
/** The most sets held at once; the oldest go first. */
export const REVIEW_SET_MAX = 500
/** The most boxes one set keeps. A scene holds a handful; this bounds a busy street. */
export const REVIEW_SET_MAX_BOXES = 32
/** The instant tolerance a box is read with, ms. */
export const REVIEW_SET_BOX_TOLERANCE_MS = 750
/** The most points the subject's path keeps; a longer one is thinned, its two ends kept. */
export const REVIEW_SET_MAX_PATH_POINTS = 64

export const NormBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
})

export const ReviewAnsweredSchema = z.object({
  answerId: z.string().min(1),
  at: z.number(),
  /** The box was called imprecise beside the answer. */
  boxOff: z.boolean().optional(),
  /** The answer was sent without touching the box. */
  untouched: z.boolean().optional(),
})
export type ReviewAnswered = z.infer<typeof ReviewAnsweredSchema>

/** What the hub judged a parcel with (planning#1650): how it was seen, and the model check. */
export const ReviewJudgedSchema = z.object({
  seen: PackageSeenSchema.optional(),
  check: PackageLlmVerdictSchema.optional(),
})
export type ReviewJudged = z.infer<typeof ReviewJudgedSchema>

export const ReviewSetBoxSchema = z.object({
  /** Opaque and local to the set: the only id that leaves the hub. */
  localId: z.string().min(1),
  /** Hub-only: never serialised to an app. */
  trackId: z.string().min(1),
  className: z.string().min(1),
  label: z.string().nullable(),
  score: z.number().nullable(),
  bbox: NormBoxSchema,
  /** A parcel's box only. Hub-only, like `trackId`: kept beside the answer. */
  judged: ReviewJudgedSchema.optional(),
  answered: ReviewAnsweredSchema.nullable(),
})
export type ReviewSetBox = z.infer<typeof ReviewSetBoxSchema>

export const ReviewSetZoneSchema = z.object({
  id: z.string(),
  name: z.string(),
  points: z.array(z.tuple([z.number(), z.number()])),
})
export type ReviewSetZone = z.infer<typeof ReviewSetZoneSchema>

export const ReviewSetRowSchema = z.object({
  id: z.string().min(1),
  recordId: z.string().min(1),
  deviceId: z.number().int().positive(),
  subjectTrackId: z.string().min(1),
  /** The instant the frame shows, epoch ms; without a frame, the instant of the event. */
  at: z.number(),
  /** `null` = no frame, and `noFrame` says why. */
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  /** Only on a set that asks about a count: that question stands without a picture. */
  noFrame: ReviewNoFrameSchema.optional(),
  zones: z.array(ReviewSetZoneSchema),
  boxes: z.array(ReviewSetBoxSchema),
  /** The box of the notified subject; `null` when it had no box at that instant. */
  subjectBoxId: z.string().nullable(),
  /** Where the subject went until `at`, oldest first, normalised; absent when there is no path. */
  path: z.array(z.tuple([z.number(), z.number()])).optional(),
  /** Where it went from `at` until the set was frozen: first the last point of `path`, or the centre
   *  of the subject's box when there is no `path`. Absent when it went nowhere. */
  pathAfter: z.array(z.tuple([z.number(), z.number()])).optional(),
  /** The count this notification is about (planning#1650). Absent = it counts nothing. */
  count: ReviewCountSchema.optional(),
  createdAt: z.number(),
  expiresAt: z.number(),
  /** False from the first write until the frame is stored: a reader treats a not-ready set as absent. */
  ready: z.boolean(),
})
export type ReviewSetRow = z.infer<typeof ReviewSetRowSchema>

/** What a set is keyed by: every row of one record about one subject on one camera shares it. */
export function reviewSetKey(recordId: string, deviceId: number, subjectTrackId: string): string {
  return `${recordId}|${deviceId}|${subjectTrackId}`
}

/** The set id: derived from the key, so a second creation finds the first. */
export function reviewSetIdOf(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 32)
}

/** Where a set's frame lives, relative to the review-set storage location. */
export function reviewSetBlobPath(deviceId: number, setId: string): string {
  return `review-sets/${deviceId}/${setId}.jpg`
}

/** A zone as the zone catalogue answers it: normalised polygon points. */
export interface ReviewZoneInput {
  readonly id: string
  readonly name: string
  readonly polygon: readonly { readonly x: number; readonly y: number }[]
}

export interface BuildReviewSetInput {
  readonly recordId: string
  readonly deviceId: number
  readonly subjectTrackId: string
  /** The track whose box is the subject's, when it is not `subjectTrackId`; `null` = no box is. */
  readonly subjectBoxOf?: string | null
  /** What the subject was judged with, kept on its box. */
  readonly subjectJudged?: ReviewJudged
  readonly at: number
  readonly width: number
  readonly height: number
  /** Every track at the instant; `null` = the read FAILED (not the same as no tracks). */
  readonly tracks: readonly NcTrackAtInstant[] | null
  /** The read FAILED though `tracks` has a box: the subject's own, known without it. */
  readonly tracksUnreadable?: boolean
  /** `null` = the zone read failed. */
  readonly zones: readonly ReviewZoneInput[] | null
  /** The notified subject's trail, normalised, oldest first; `null` = the read failed. */
  readonly trail: readonly NcSubjectTrailPoint[] | null
  /** When the set is frozen, at the sending: `pathAfter` ends here. */
  readonly now: number
  readonly count?: ReviewCountInput
}

/** The count a set asks about, with the tracks that were counted; those absent = not known. */
export type ReviewCountInput = Omit<ReviewCount, 'boxIds' | 'answers'> & {
  readonly countedTrackIds?: readonly string[]
}

function countOf(input: ReviewCountInput, boxes: readonly ReviewSetBox[]): ReviewCount {
  const { countedTrackIds, ...asked } = input
  return {
    ...asked,
    ...(countedTrackIds === undefined
      ? {}
      : {
          boxIds: boxes
            .filter((box) => countedTrackIds.includes(box.trackId))
            .map((box) => box.localId),
        }),
    answers: [],
  }
}

/**
 * A set with no picture (planning#1650): it asks about the count, and says why there is none. Which
 * objects were counted is known only when none was.
 */
export function buildFramelessSet(input: {
  readonly recordId: string
  readonly deviceId: number
  readonly subjectTrackId: string
  readonly at: number
  readonly noFrame: ReviewNoFrame
  readonly count: Omit<ReviewCountInput, 'countedTrackIds'>
  readonly now: number
}): ReviewSetRow {
  const { count, now, ...facts } = input
  return {
    id: reviewSetIdOf(reviewSetKey(input.recordId, input.deviceId, input.subjectTrackId)),
    ...facts,
    width: null,
    height: null,
    zones: [],
    boxes: [],
    subjectBoxId: null,
    count: { ...count, ...(count.counted === 0 ? { boxIds: [] } : {}), answers: [] },
    createdAt: now,
    expiresAt: now + REVIEW_SET_TTL_MS,
    ready: false,
  }
}

/** Why a set has no `path`, with the numbers that tell the causes apart: a log line the caller owes. */
export interface ReviewPathAbsence {
  readonly reason:
    | 'trail-unreadable'
    /** The read answered no position at all: the track is gone, or the frame size is not known. */
    | 'no-positions'
    | 'no-position-before'
    /** Every position before the picture was a whole-frame placeholder. */
    | 'not-localised'
    | 'did-not-move'
  /** The picture's instant minus the subject's first position; `null` with no position. */
  readonly pictureAfterTrackStartMs: number | null
  readonly positionsBefore: number
  readonly nodes: number
}

/** What the build left out and why: each entry is a log line the caller owes. */
export type ReviewSetNote =
  | 'tracks-unreadable'
  | 'zones-unreadable'
  | 'trail-unreadable'
  | 'subject-without-box'
  | 'boxes-capped'

export interface BuiltReviewSet {
  readonly row: ReviewSetRow
  readonly notes: readonly ReviewSetNote[]
  /** `null` when the set has a path. */
  readonly pathAbsence: ReviewPathAbsence | null
}

type Point = [number, number]

function pathAbsenceOf(input: BuildReviewSetInput, path: SubjectPathAt): ReviewPathAbsence | null {
  if (path.points.length > 0) return null
  const trail = input.trail ?? []
  const first = trail[0]
  const positionsBefore = trail.filter((p) => p.timestamp <= input.at).length
  const reason = ((): ReviewPathAbsence['reason'] => {
    if (input.trail === null) return 'trail-unreadable'
    if (first === undefined) return 'no-positions'
    if (positionsBefore === 0) return 'no-position-before'
    return path.unlocalized === positionsBefore ? 'not-localised' : 'did-not-move'
  })()
  return {
    reason,
    pictureAfterTrackStartMs: first === undefined ? null : input.at - first.timestamp,
    positionsBefore,
    nodes: path.nodes,
  }
}

/** Four decimals: a tenth of a pixel on a 1000 px picture, and a short answer. */
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000
}

/**
 * The row for one notification. An unreadable tracks read gives NO boxes and says so; it is never
 * dressed as "nothing was there" (D315). The subject's box leads and is named by `subjectBoxId`.
 */
export function buildReviewSet(input: BuildReviewSetInput): BuiltReviewSet {
  const notes: ReviewSetNote[] = []
  const tracks = input.tracks ?? []
  if (input.tracks === null || input.tracksUnreadable === true) notes.push('tracks-unreadable')
  if (input.zones === null) notes.push('zones-unreadable')
  const subjectBoxOf = input.subjectBoxOf === undefined ? input.subjectTrackId : input.subjectBoxOf
  const subject = tracks.find((t) => t.trackId === subjectBoxOf)
  const ordered = subject === undefined ? tracks : [subject, ...tracks.filter((t) => t !== subject)]
  if (input.tracks !== null && subject === undefined) notes.push('subject-without-box')
  const kept = ordered.slice(0, REVIEW_SET_MAX_BOXES)
  if (kept.length < ordered.length) notes.push('boxes-capped')
  const boxes: ReviewSetBox[] = kept.map((t, i) => ({
    localId: `b${i + 1}`,
    trackId: t.trackId,
    className: t.className,
    label: t.label ?? null,
    score: t.confidence ?? null,
    bbox: { x: t.bbox.x, y: t.bbox.y, w: t.bbox.w, h: t.bbox.h },
    ...(t === subject && input.subjectJudged !== undefined ? { judged: input.subjectJudged } : {}),
    answered: null,
  }))
  if (input.trail === null) notes.push('trail-unreadable')
  const subjectBox = subject?.bbox ?? null
  const trail = input.trail ?? []
  const maxPoints = REVIEW_SET_MAX_PATH_POINTS
  const before = subjectPathAt({ trail, at: input.at, subjectBox, maxPoints })
  const path = before.points.map((p): Point => [round4(p.x), round4(p.y)])
  const pathAfter = subjectPathFrom({
    trail,
    at: input.at,
    until: input.now,
    start: before.points.at(-1) ?? null,
    subjectBox,
    maxPoints,
  }).map((p): Point => [round4(p.x), round4(p.y)])
  const id = reviewSetIdOf(reviewSetKey(input.recordId, input.deviceId, input.subjectTrackId))
  return {
    notes,
    pathAbsence: pathAbsenceOf(input, before),
    row: {
      id,
      recordId: input.recordId,
      deviceId: input.deviceId,
      subjectTrackId: input.subjectTrackId,
      at: input.at,
      width: input.width,
      height: input.height,
      zones: (input.zones ?? []).map((z) => ({
        id: z.id,
        name: z.name,
        points: z.polygon.map((p): [number, number] => [p.x, p.y]),
      })),
      boxes,
      subjectBoxId: subject === undefined ? null : 'b1',
      ...(path.length > 0 ? { path } : {}),
      // Points that round onto one another are a subject that stayed: nothing to draw.
      ...(pathAfter.some(([x, y]) => x !== pathAfter[0]?.[0] || y !== pathAfter[0]?.[1])
        ? { pathAfter }
        : {}),
      ...(input.count === undefined ? {} : { count: countOf(input.count, boxes) }),
      createdAt: input.now,
      expiresAt: input.now + REVIEW_SET_TTL_MS,
      ready: false,
    },
  }
}
