/**
 * `POST action/<deliveryId>/<code>` — a phone runs one of its push's rule buttons with its
 * device credential (planning#1285 S3). The push carries `{t:'RULE', c:<code>}` instead of a
 * signed link; the code is the grant id the hub minted for the button, and the delivery index
 * says which codes belong to which delivery and which person. A grant carries no owner of its
 * own, so the ownership is the delivery's: another person's delivery, or a code the delivery
 * never carried, runs nothing.
 *
 * Refusals: `no-caller` 401, `not-owner` answered 404 `unknown`, `unknown` | `expired` | `unknown-action` 404,
 * `already-used` 409, `expired` 410 (the grant's own window), `refused` 409 with the reason the
 * action gave, `failed` 500. As with the signed link the grant is spent BEFORE it runs.
 */
import { type DataPlaneHandler, type IScopedLogger } from '@dominevo/types'
import {
  NcActionRefusedError,
  type NcActionGrant,
  type NcActionTokenRegistry,
} from './action-token.js'
import { answerJson, callerOfRequest, segmentsOf } from './delivery-media-plane.js'
import type { NcDeliveryIndex } from './delivery-index.js'

export const RULE_ACTION_PREFIX = 'action'

export function createRuleActionHandler(deps: {
  readonly index: NcDeliveryIndex
  readonly registry: NcActionTokenRegistry
  readonly run: (grant: NcActionGrant) => Promise<void>
  readonly logger: IScopedLogger
}): DataPlaneHandler {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') return answerJson(res, 405, { reason: 'method-not-allowed' })
      const [deliveryId, code] = segmentsOf(req.url)
      if (deliveryId === undefined || code === undefined) {
        return answerJson(res, 404, { reason: 'unknown-action' })
      }
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      const tags = caller.deviceId === undefined ? undefined : { deviceId: caller.deviceId }
      const refuse = (status: number, reason: string, extra?: Record<string, unknown>): void => {
        deps.logger.info('rule action refused', {
          ...(tags === undefined ? {} : { tags }),
          meta: { reason, deliveryId, userId: caller.userId, ...extra },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        answerJson(res, reason === 'not-owner' ? 404 : status, {
          reason: reason === 'not-owner' ? 'unknown' : reason,
        })
      }
      const found = deps.index.lookup(deliveryId, caller.userId)
      if (!found.ok) return refuse(404, found.reason)
      if (!(found.record.actionCodes ?? []).includes(code)) return refuse(404, 'unknown-action')
      const claim = deps.registry.claim(code)
      if (!claim.ok) {
        const status =
          claim.reason === 'already-used' ? 409 : claim.reason === 'expired' ? 410 : 404
        return refuse(status, claim.reason)
      }
      const grant = claim.grant
      try {
        await deps.run(grant)
        deps.logger.info('rule action ran from an app notification', {
          tags: { deviceId: grant.deviceId },
          meta: { kind: grant.kind, deliveryId, userId: caller.userId },
        })
        answerJson(res, 200, { ok: true })
      } catch (err: unknown) {
        if (err instanceof NcActionRefusedError) {
          deps.logger.info('rule action refused after the grant was spent', {
            tags: { deviceId: grant.deviceId },
            meta: { kind: grant.kind, deliveryId, reason: err.message },
          })
          return answerJson(res, 409, { reason: 'refused', detail: err.message })
        }
        deps.logger.warn('rule action failed after the grant was spent', {
          tags: { deviceId: grant.deviceId },
          meta: { kind: grant.kind, deliveryId, error: String(err) },
        })
        answerJson(res, 500, { reason: 'failed' })
      }
    } catch (err: unknown) {
      deps.logger.warn('rule action plane failed', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      if (!res.headersSent) answerJson(res, 500, { reason: 'failed' })
    }
  }
}
