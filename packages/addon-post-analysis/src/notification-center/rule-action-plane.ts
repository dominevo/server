/**
 * `POST action/<dlv>/<code>` — a phone runs one of its push's rule buttons with its
 * device credential (planning#1285 S3). The push carries `{t:'RULE', c:<code>}` instead of a
 * signed link; the code is the grant id the hub minted for the button, and the delivery index
 * says which codes belong to which delivery and which person. A grant carries no owner of its
 * own, so the ownership is the delivery's: another person's delivery, or a code the delivery
 * never carried, runs nothing.
 *
 * Refusals: `no-caller` 401, `not-owner` answered 404 `unknown`, `unknown` | `expired` | `unknown-action` 404,
 * `already-used` 409, `expired` 410 (the grant's own window), `refused` 409 with the reason the
 * action gave (and `why`, one word, for the reasons the app words itself), `failed` 500. As with the signed link the grant is spent BEFORE it runs.
 *
 * A code that names a choice of a raised notification (`c.<id>`, planning#1504) is no grant: it
 * is answered by `raise-choice-plane.ts`, from the row and the answers ledger.
 */
import { type DataPlaneHandler, type IScopedLogger, isDeliveryRef } from '@dominevo/types'
import {
  NcActionRefusedError,
  type NcActionGrant,
  type NcActionTokenRegistry,
} from './action-token.js'
import { answerJson, callerOfRequest, segmentsOf } from './plane-http.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import { choiceIdOfCode } from './raise/raise-choices.js'
import { handleRaiseChoice, type NcRaiseChoiceDeps } from './raise-choice-plane.js'

export const RULE_ACTION_PREFIX = 'action'

export function createRuleActionHandler(deps: {
  readonly index: NcDeliveryIndex
  readonly registry: NcActionTokenRegistry
  readonly run: (grant: NcActionGrant) => Promise<void>
  readonly logger: IScopedLogger
  /** Answers the choice codes of raised notifications; absent, such a code is an unknown action. */
  readonly choices?: NcRaiseChoiceDeps
}): DataPlaneHandler {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') return answerJson(res, 405, { reason: 'method-not-allowed' })
      const [ref, code] = segmentsOf(req.url)
      const caller = callerOfRequest(req)
      if (caller === null) return answerJson(res, 401, { reason: 'no-caller' })
      if (ref === undefined || code === undefined || !isDeliveryRef(ref)) {
        // The old forms (a camera or an internal delivery id in the path) end here, by name.
        deps.logger.info('rule action refused', {
          meta: {
            reason: 'unknown-action',
            shape: 'not-a-reference',
            userId: caller.userId,
            ...(caller.deviceId === undefined ? {} : { credentialDeviceId: caller.deviceId }),
          },
        })
        return answerJson(res, 404, { reason: 'unknown-action' })
      }
      const refuse = (status: number, reason: string, cameraDeviceId?: number): void => {
        deps.logger.info('rule action refused', {
          ...(cameraDeviceId === undefined ? {} : { tags: { deviceId: cameraDeviceId } }),
          meta: {
            reason,
            ref,
            userId: caller.userId,
            ...(caller.deviceId === undefined ? {} : { credentialDeviceId: caller.deviceId }),
          },
        })
        // A stranger is told what an unknown id is told: the distinct reason stays in the log.
        answerJson(res, reason === 'not-owner' ? 404 : status, {
          reason: reason === 'not-owner' ? 'unknown' : reason,
        })
      }
      const choiceId = choiceIdOfCode(code)
      if (choiceId !== null && deps.choices !== undefined) {
        return await handleRaiseChoice(deps.choices, {
          index: deps.index,
          logger: deps.logger,
          res,
          ref,
          choiceId,
          caller,
          refuse,
        })
      }
      const found = deps.index.lookup(ref, caller.userId)
      if (!found.ok) return refuse(404, found.reason, found.cameraDeviceId)
      const { deliveryId, cameraDeviceId } = found.record
      if (!(found.record.actionCodes ?? []).includes(code)) {
        return refuse(404, 'unknown-action', cameraDeviceId)
      }
      const claim = deps.registry.claim(code)
      if (!claim.ok) {
        const status =
          claim.reason === 'already-used' ? 409 : claim.reason === 'expired' ? 410 : 404
        return refuse(status, claim.reason, cameraDeviceId)
      }
      // The credential proved who pressed: a silence through a group is that person's own.
      const grant =
        claim.grant.kind === 'snooze' ? { ...claim.grant, presser: caller.userId } : claim.grant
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
          // `reason` stays `refused`: an app that does not read `why` still says it was refused.
          return answerJson(res, 409, {
            reason: 'refused',
            ...(err.why === undefined ? {} : { why: err.why }),
            detail: err.message,
          })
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
