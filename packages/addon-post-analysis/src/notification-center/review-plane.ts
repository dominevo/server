/**
 * `GET review/<dlv>`, `GET review/<dlv>/frame` and `POST review/<dlv>` — the correction bar of a
 * push (planning#1499). The phone opens the frozen frame of its notification with its device
 * credential, sees every box the detector had on it with the answers each offers, and answers.
 *
 * The delivery index says whose the delivery is and which set it carries; the set (frame, boxes,
 * zones) lives apart from the track and the delivery, so a track deleted seconds after the push
 * does not take the bar with it. No track id leaves the hub: a box is `b1`, `b2`, local to the set.
 *
 * Every route runs the same checks, in this order: `no-caller` 401; a reference that is not one,
 * an extra segment, a stranger, a camera id <= 0, or a delivery that carries no set: 404 `unknown`
 * (the real reason is logged); `expired` 404 (the delivery or the set is gone); `unavailable` 503
 * (a read failed, or the review is not loaded on this node); `camera-gone` 409 (a removed camera has
 * no ownership to judge); `no-access` 403 (the person may no longer see the camera);
 * `camera-disabled` 409. Only then is the frame's `?w=` read: 400 `invalid-width` (`review-frame.ts`).
 *
 * A zone count is asked about beside the boxes (planning#1650, `review-count.ts`): `count` on the GET,
 * on the POST and on its reply. The two are answered independently, and a set that asks about a count
 * may have no frame: `frame` is then `null`, and its route 404 `no-frame`.
 */
import type { IncomingMessage } from 'node:http'
import { type DataPlaneHandler, type IScopedLogger, isDeliveryRef } from '@dominevo/types'
import { z } from 'zod'
import type { NcDeliveryIndex } from './delivery-index.js'
import { answerJson, callerOfRequest, segmentsOf } from './plane-http.js'
import {
  answeredView,
  answersOfBox,
  type NcReviewAnswerBy,
  type NcReviewAnsweredView,
  type NcReviewAnswerFacts,
  type NcReviewAnswerResult,
} from './review-answers.js'
import { countRefused, type NcCountAnswerResult } from './review-count-answer.js'
import { type CountReply, CountReplySchema, countWire, noFrameWire } from './review-count.js'
import { reviewFrameWidthOf, sendReviewFrame } from './review-frame.js'
import { labelsOfBox } from './review-labels.js'
import type { ReviewSetRow } from './review-set.js'
import type { NcTextCatalog } from './text-catalog.js'

export const REVIEW_PREFIX = 'review'

/** A POST body past this is refused unread (413). */
export const REVIEW_POST_MAX_BYTES = 16 * 1024
const REVIEW_POST_MAX_ANSWERS = 64
const REVIEW_ID_MAX = 64

/** The path a push names the bar by: `review/<dlv>`. */
export function reviewPathOf(deliveryRef: string): string {
  return `${REVIEW_PREFIX}/${deliveryRef}`
}

/**
 * The field a push names the review of `row` by, never both. An app from before `reviewCount` reads
 * `review` alone and cannot draw a set with no frame or no box, so it is not told of one. With no box
 * and no count there is nothing to ask, and the push names no review at all.
 */
export function reviewFieldOf(
  row: Pick<ReviewSetRow, 'noFrame' | 'boxes' | 'count'>,
  deliveryRef: string,
): { readonly review?: string; readonly reviewCount?: string } {
  const path = reviewPathOf(deliveryRef)
  if (row.noFrame === undefined && row.boxes.length > 0) return { review: path }
  return row.count === undefined ? {} : { reviewCount: path }
}

/** What the bar reads and writes. Absent on a node without review sets: the plane answers 503. */
export interface NcReviewPlanePorts {
  readonly get: (setId: string) => Promise<ReviewSetRow | null>
  readonly readFrame: (row: ReviewSetRow) => Promise<Buffer>
  readonly answer: (
    setId: string,
    boxId: string,
    answerId: string,
    by: NcReviewAnswerBy,
    facts?: NcReviewAnswerFacts,
  ) => Promise<NcReviewAnswerResult>
  readonly answerCount: (
    setId: string,
    reply: CountReply,
    userId: string,
  ) => Promise<NcCountAnswerResult>
  readonly texts: NcTextCatalog
}

/** What the plane asks the hub. */
export interface NcReviewHubPorts {
  /** The camera as it is NOW. */
  readonly camera: (deviceId: number) => Promise<'ok' | 'camera-gone' | 'camera-disabled'>
  /** May this person still be told about the camera? Throws when the read failed. */
  readonly mayAccess: (deviceId: number, userId: string) => Promise<boolean>
}

export interface NcReviewPlaneDeps {
  readonly index: NcDeliveryIndex
  readonly review: () => NcReviewPlanePorts | null
  readonly hub: NcReviewHubPorts
  readonly logger: IScopedLogger
  /** How long a reader of the frame may take nothing before it is cut. */
  readonly frameStallMs?: number
}

const PostBodySchema = z
  .object({
    answers: z
      .array(
        z.object({
          boxId: z.string().min(1).max(REVIEW_ID_MAX),
          answerId: z.string().min(1).max(REVIEW_ID_MAX),
          boxOff: z.boolean().optional(),
          untouched: z.boolean().optional(),
        }),
      )
      .max(REVIEW_POST_MAX_ANSWERS)
      .default([]),
    count: CountReplySchema.optional(),
  })
  .refine(({ answers, count }) => answers.length > 0 || count !== undefined)

/** The review bar names an exhausted budget `budget-full`; every other reason is its own name. */
function wireReason(reason: string): string {
  return reason === 'budget' ? 'budget-full' : reason
}

class BodyTooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
    size += piece.length
    if (size > REVIEW_POST_MAX_BYTES) throw new BodyTooLarge()
    chunks.push(piece)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** What an app reads of an answer. `untouched` stays on the hub: it is about the person, not the box. */
function answeredWire(view: NcReviewAnsweredView): Record<string, unknown> {
  return {
    answerId: view.answerId,
    at: view.at,
    text: view.text,
    ...(view.boxOff === true ? { boxOff: true } : {}),
  }
}

function viewOf(
  row: ReviewSetRow,
  ref: string,
  userId: string,
  texts: NcTextCatalog,
): Record<string, unknown> {
  return {
    v: 1,
    deviceId: row.deviceId,
    at: row.at,
    ...(row.noFrame === undefined
      ? { frame: { path: `${reviewPathOf(ref)}/frame`, width: row.width, height: row.height } }
      : { frame: null, noFrame: noFrameWire(row.noFrame) }),
    subjectBoxId: row.subjectBoxId,
    boxes: row.boxes.map((box) => ({
      id: box.localId,
      class: box.className,
      label: box.label,
      score: box.score,
      bbox: box.bbox,
      answers: answersOfBox(box, texts).map((a) => ({ id: a.id, text: a.text, more: a.more })),
      labels: labelsOfBox(box, texts),
      answered: box.answered === null ? null : answeredWire(answeredView(box, box.answered, texts)),
    })),
    zones: row.zones.map((z) => ({ id: z.id, name: z.name, points: z.points })),
    ...(row.path === undefined ? {} : { path: row.path }),
    ...(row.pathAfter === undefined ? {} : { pathAfter: row.pathAfter }),
    ...(row.count === undefined ? {} : { count: countWire(row.count, userId, texts) }),
  }
}

function resultOf(boxId: string, result: NcReviewAnswerResult): Record<string, unknown> {
  if (result.status === 'refused') {
    return { boxId, status: 'refused', reason: wireReason(result.reason), text: result.text }
  }
  return {
    boxId,
    status: result.status,
    text: result.text,
    ...(result.answered === undefined ? {} : { answered: answeredWire(result.answered) }),
  }
}

export function createReviewHandler(deps: NcReviewPlaneDeps): DataPlaneHandler {
  return async (req, res) => {
    try {
      const method = req.method
      const [ref, extra, more] = segmentsOf(req.url)
      const wantsFrame = extra === 'frame'
      if (method !== 'GET' && !(method === 'POST' && extra === undefined)) {
        return answerJson(res, 405, { reason: 'method-not-allowed' })
      }
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const refuse = (
        status: number,
        reason: string,
        cameraDeviceId?: number,
        detail?: Record<string, unknown>,
      ): void => {
        deps.logger.info('review refused', {
          ...(cameraDeviceId === undefined ? {} : { tags: { deviceId: cameraDeviceId } }),
          meta: { reason, ref: ref ?? null, userId: caller.userId, ...detail },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        const told = reason === 'not-owner' || reason === 'no-review-set' ? 'unknown' : reason
        answerJson(res, told === 'unknown' ? 404 : status, { reason: told })
      }
      if (
        ref === undefined ||
        more !== undefined ||
        (extra !== undefined && !wantsFrame) ||
        !isDeliveryRef(ref)
      ) {
        return refuse(404, 'unknown')
      }
      const found = deps.index.lookup(ref, caller.userId)
      if (!found.ok) return refuse(404, found.reason, found.cameraDeviceId)
      const cameraId = found.record.cameraDeviceId
      if (cameraId === undefined || cameraId <= 0) return refuse(404, 'unknown')
      const setId = found.record.reviewSetId
      if (setId === undefined) return refuse(404, 'no-review-set', cameraId)
      const review = deps.review()
      if (review === null) return refuse(503, 'unavailable', cameraId, { why: 'not-loaded' })
      // A failed read is unavailable, never "gone" or "no access" (D315): the phone may retry.
      let camera: Awaited<ReturnType<NcReviewHubPorts['camera']>>
      let row: ReviewSetRow | null
      try {
        camera = await deps.hub.camera(cameraId)
        // A removed camera has no ownership to judge, so it stays 409 whatever access would say.
        if (camera === 'camera-gone') return refuse(409, camera, cameraId)
        if (!(await deps.hub.mayAccess(cameraId, caller.userId)))
          return refuse(403, 'no-access', cameraId)
        if (camera !== 'ok') return refuse(409, camera, cameraId)
        row = await review.get(setId)
      } catch (err: unknown) {
        return refuse(503, 'unavailable', cameraId, {
          error: err instanceof Error ? err.message : String(err),
        })
      }
      if (row === null) return refuse(404, 'expired', cameraId)
      if (wantsFrame) {
        if (row.noFrame !== undefined) {
          return refuse(404, 'no-frame', cameraId, { why: row.noFrame })
        }
        const width = reviewFrameWidthOf(req.url)
        if (width.kind === 'invalid') return refuse(400, 'invalid-width', cameraId)
        const asked = width.kind === 'width' ? width.px : undefined
        return await sendFrame(deps, review, row, res, caller.userId, cameraId, asked, refuse)
      }
      if (method === 'POST') {
        return await answerAll(deps, review, row, req, res, caller.userId, cameraId)
      }
      deps.logger.info('review opened', {
        tags: { deviceId: cameraId },
        meta: {
          userId: caller.userId,
          boxes: row.boxes.length,
          ...(row.count === undefined ? {} : { counted: row.count.counted }),
        },
      })
      answerJson(res, 200, viewOf(row, ref, caller.userId, review.texts))
    } catch (err: unknown) {
      deps.logger.warn('review plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}

type Refuse = (
  status: number,
  reason: string,
  cameraDeviceId?: number,
  detail?: Record<string, unknown>,
) => void

async function sendFrame(
  deps: NcReviewPlaneDeps,
  review: NcReviewPlanePorts,
  row: ReviewSetRow,
  res: Parameters<DataPlaneHandler>[1],
  userId: string,
  cameraId: number,
  width: number | undefined,
  refuse: Refuse,
): Promise<void> {
  let stored: Buffer
  try {
    stored = await review.readFrame(row)
  } catch (err: unknown) {
    deps.logger.warn('review frame unreadable', {
      tags: { deviceId: cameraId },
      meta: { setId: row.id, error: err instanceof Error ? err.message : String(err) },
    })
    // The set lives (its row said so): a frame that cannot be read is a failure, never `expired`.
    return refuse(503, 'unavailable', cameraId, { why: 'frame-unreadable' })
  }
  await sendReviewFrame(res, {
    row,
    stored,
    width,
    userId,
    cameraId,
    logger: deps.logger,
    ...(deps.frameStallMs === undefined ? {} : { stallMs: deps.frameStallMs }),
  })
}

async function answerAll(
  deps: NcReviewPlaneDeps,
  review: NcReviewPlanePorts,
  row: ReviewSetRow,
  req: IncomingMessage,
  res: Parameters<DataPlaneHandler>[1],
  userId: string,
  cameraId: number,
): Promise<void> {
  const tags = { deviceId: cameraId }
  let text: string
  try {
    text = await readBody(req)
  } catch (err: unknown) {
    if (err instanceof BodyTooLarge) {
      deps.logger.info('review answers refused', { tags, meta: { reason: 'too-large', userId } })
      return answerJson(res, 413, { reason: 'too-large' })
    }
    throw err
  }
  let parsed: z.infer<typeof PostBodySchema>
  try {
    parsed = PostBodySchema.parse(JSON.parse(text))
  } catch {
    deps.logger.info('review answers refused', { tags, meta: { reason: 'malformed', userId } })
    return answerJson(res, 400, { reason: 'malformed' })
  }
  const by: NcReviewAnswerBy = { userId, ruleId: REVIEW_RULE_ID, ruleName: REVIEW_RULE_NAME }
  const results: Record<string, unknown>[] = []
  const first = new Map<string, NcReviewAnswerResult>()
  for (const entry of parsed.answers) {
    const earlier = first.get(entry.boxId)
    if (earlier !== undefined) {
      // The first answer of a box stands: a repeat in the same request is `already`.
      results.push({
        boxId: entry.boxId,
        status: 'already',
        text: earlier.text,
        ...(earlier.status !== 'refused' && earlier.answered !== undefined
          ? { answered: answeredWire(earlier.answered) }
          : {}),
      })
      continue
    }
    try {
      const result = await review.answer(row.id, entry.boxId, entry.answerId, by, {
        boxOff: entry.boxOff,
        untouched: entry.untouched,
      })
      first.set(entry.boxId, result)
      results.push(resultOf(entry.boxId, result))
    } catch (err: unknown) {
      deps.logger.warn('review answer failed', {
        tags,
        meta: {
          setId: row.id,
          boxId: entry.boxId,
          error: err instanceof Error ? err.message : String(err),
        },
      })
      const text = review.texts.text({ key: 'review.refused.unavailable' })
      first.set(entry.boxId, { status: 'refused', reason: 'unavailable', text })
      results.push({ boxId: entry.boxId, status: 'refused', reason: 'unavailable', text })
    }
  }
  const count =
    parsed.count === undefined
      ? undefined
      : await answerTheCount(deps, review, row, parsed.count, userId, cameraId)
  deps.logger.info('review answered', {
    tags,
    meta: {
      userId,
      results: results.map((r) => r['status']),
      ...(count === undefined
        ? {}
        : { count: count.status === 'refused' ? count.reason : count.status }),
    },
  })
  answerJson(res, 200, { results, ...(count === undefined ? {} : { count }) })
}

/** The count's own answer: a failure here takes nothing from the boxes answered beside it. */
async function answerTheCount(
  deps: NcReviewPlaneDeps,
  review: NcReviewPlanePorts,
  row: ReviewSetRow,
  reply: CountReply,
  userId: string,
  cameraId: number,
): Promise<NcCountAnswerResult> {
  try {
    return await review.answerCount(row.id, reply, userId)
  } catch (err: unknown) {
    deps.logger.warn('count answer failed', {
      tags: { deviceId: cameraId },
      meta: { setId: row.id, error: err instanceof Error ? err.message : String(err) },
    })
    return countRefused(review.texts, 'unavailable')
  }
}

/** The review bar has no rule of its own: the verdict ledger names this one. */
const REVIEW_RULE_ID = 'review-bar'
const REVIEW_RULE_NAME = 'Review bar'
