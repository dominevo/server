/**
 * `GET content/<dlv>` — the area of a push its addon described (planning#1502). The phone opens
 * the content frozen when its notification was made, with its device credential, and draws it.
 *
 * The delivery index says whose the delivery is and which content it carries; the answer is the
 * stored JSON, byte for byte: `{ v, minRenderer, tree, data }`. A delivery needs no camera to carry
 * a content. The checks, in this order: `no-caller` 401; a reference that is not one, an extra
 * segment, a stranger or a delivery that carries no content: 404 `unknown` (the real reason is
 * logged); `expired` 404 (the delivery or the content is gone); `unavailable` 503 (a read failed, or
 * the store is not loaded on this node); `no-access` 403 (the delivery is about a camera the person
 * may no longer see).
 *
 * `content/<dlv>/answers` is answered by `content-answers-plane.ts`.
 */
import { type DataPlaneHandler, type IScopedLogger, isDeliveryRef } from '@dominevo/types'
import {
  CONTENT_ANSWERS_SEGMENT,
  handleContentAnswers,
  type NcContentAnswersDeps,
} from './content-answers-plane.js'
import type { ContentSetRow } from './content-set.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import { answerJson, callerOfRequest, segmentsOf } from './plane-http.js'

export const CONTENT_PREFIX = 'content'

/** The path a push names its content by: `content/<dlv>`. */
export function contentPathOf(deliveryRef: string): string {
  return `${CONTENT_PREFIX}/${deliveryRef}`
}

/** What the plane reads. Absent on a node that keeps no content: the plane answers 503. */
export interface NcContentPlanePorts {
  readonly get: (contentId: string) => Promise<ContentSetRow | null>
  readonly read: (row: ContentSetRow) => Promise<Buffer>
}

export interface NcContentPlaneDeps {
  readonly index: NcDeliveryIndex
  readonly content: () => NcContentPlanePorts | null
  /** May this person still be told about the camera? Throws when the read failed. */
  readonly mayAccess: (deviceId: number, userId: string) => Promise<boolean>
  readonly logger: IScopedLogger
  /**
   * `content/<dlv>/answers` (planning#1504). Absent on a node that takes no answers: the path
   * is then an extra segment like any other.
   */
  readonly answers?: Omit<NcContentAnswersDeps, 'index' | 'logger'>
}

export function createContentHandler(deps: NcContentPlaneDeps): DataPlaneHandler {
  return async (req, res) => {
    try {
      const [ref, extra, more] = segmentsOf(req.url)
      if (
        deps.answers !== undefined &&
        ref !== undefined &&
        extra === CONTENT_ANSWERS_SEGMENT &&
        more === undefined
      ) {
        return await handleContentAnswers(
          { ...deps.answers, index: deps.index, logger: deps.logger },
          req,
          res,
          ref,
        )
      }
      if (req.method !== 'GET') return answerJson(res, 405, { reason: 'method-not-allowed' })
      // A delivery about no device has no camera to judge access by. The caller is still a live
      // person: the hub's credential verifier reads the directory on every request and
      // authenticates nobody for a disabled or deleted account (`credential-verifier.ts`), so such
      // a request never reaches this handler with a caller.
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const refuse = (
        status: number,
        reason: string,
        deviceId?: number,
        detail?: Record<string, unknown>,
      ): void => {
        deps.logger.info('content refused', {
          ...(deviceId === undefined ? {} : { tags: { deviceId } }),
          meta: { reason, ref: ref ?? null, userId: caller.userId, ...detail },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        const told = reason === 'not-owner' || reason === 'no-content' ? 'unknown' : reason
        answerJson(res, told === 'unknown' ? 404 : status, { reason: told })
      }
      if (ref === undefined || extra !== undefined || !isDeliveryRef(ref)) {
        return refuse(404, 'unknown')
      }
      const found = deps.index.lookup(ref, caller.userId)
      if (!found.ok) return refuse(404, found.reason, found.cameraDeviceId)
      const deviceId = found.record.cameraDeviceId
      const contentId = found.record.contentId
      if (contentId === undefined) return refuse(404, 'no-content', deviceId)
      const content = deps.content()
      if (content === null) return refuse(503, 'unavailable', deviceId, { why: 'not-loaded' })
      // A failed read is unavailable, never "gone" or "no access" (D315): the phone may retry.
      let row: ContentSetRow | null
      try {
        if (
          deviceId !== undefined &&
          deviceId > 0 &&
          !(await deps.mayAccess(deviceId, caller.userId))
        ) {
          return refuse(403, 'no-access', deviceId)
        }
        row = await content.get(contentId)
      } catch (err: unknown) {
        return refuse(503, 'unavailable', deviceId, {
          error: err instanceof Error ? err.message : String(err),
        })
      }
      if (row === null) return refuse(404, 'expired', deviceId)
      let bytes: Buffer
      try {
        bytes = await content.read(row)
      } catch (err: unknown) {
        deps.logger.warn('content unreadable', {
          ...(deviceId === undefined ? {} : { tags: { deviceId } }),
          meta: { contentId, error: err instanceof Error ? err.message : String(err) },
        })
        // The row says the content lives: bytes that cannot be read are a failure, never `expired`.
        return refuse(503, 'unavailable', deviceId, { why: 'content-unreadable' })
      }
      deps.logger.info('content opened', {
        ...(deviceId === undefined ? {} : { tags: { deviceId } }),
        meta: { userId: caller.userId, bytes: bytes.length },
      })
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-length': String(bytes.length),
        'cache-control': 'private, no-store',
      })
      res.end(bytes)
    } catch (err: unknown) {
      deps.logger.warn('content plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
