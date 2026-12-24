/**
 * A choice button of a raised notification, tapped (planning#1504): `POST action/<dlv>/c.<id>`,
 * the route of the rule buttons, with a code that names a choice of the row.
 *
 * Nothing was minted for it. The delivery index says whose delivery it is, the outbox row says
 * which choices it offered, and the answers ledger keeps the first one this person tapped. All
 * three are durable, so a tap after a hub restart is answered like any other.
 *
 * The answers, in this order: an index not read yet after a restart 503 `unavailable`; a
 * delivery a cap dropped before its day was over 503 (the hub no longer knows what it offered);
 * `not-owner` (answered `unknown`), `unknown`, `expired` 404 as for a rule button; more than the
 * answers route allows a person in a minute 429 `rate-limited` with `retry-after`; a row or a
 * ledger that could not be read or written, and a row that is gone while its delivery is still
 * known, 503 `unavailable`; a delivery its recipient deleted 404 `unknown`, as on the answers
 * route; a row no addon raised or a choice it did not offer 404
 * `unknown-action`; the first choice 200 `saved`; the same choice again
 * (a double tap, the person's other phone) 200 `already`; another choice 409 `already-used` with
 * the one that stands. The app shows every answer but 200 as a failure and does not retry.
 *
 * The addon is told through the hand-over of the answers ledger, so a tap while it restarts is
 * kept and delivered later. No line logged here carries a label.
 */
import type { ServerResponse } from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import {
  type AnswerLedgerHeld,
  type AnswerLedgerOwner,
  type AnswerLedgerRowChange,
  type DecidedChoice,
  decideChoice,
  type NcAnswerRateLimiter,
} from './content-answers.js'
import { answersRaiseOf, type NcAnswersRaise } from './content-answers-plane.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import { answerJson } from './plane-http.js'
import type { NcOutboxRowState } from './outbox.js'
import { type NcOutboxRaise, raiseOf } from './raise/raise-row.js'

/** The raise a tapped delivery came from: whose answers it feeds, and the choice ids it offered. */
export interface NcChoiceRaise extends NcAnswersRaise {
  readonly choiceIds: readonly string[]
}

function choiceRaiseOf(raise: NcOutboxRaise, raisedAt?: number): NcChoiceRaise {
  return {
    ...answersRaiseOf(raise, raisedAt),
    choiceIds: (raise.choices ?? []).map((choice) => choice.id),
  }
}

function answersOwnerOf(raise: NcChoiceRaise): NcAnswersRaise {
  return {
    addonId: raise.addonId,
    occurrenceKey: raise.occurrenceKey,
    ...(raise.raisedAt !== undefined ? { raisedAt: raise.raisedAt } : {}),
  }
}

/**
 * What the outbox holds for a delivery: a row an addon raised, a row of another kind, the mark
 * its recipient left by deleting it, or no row. A delivery lives a day and its row longer, so
 * `gone` is a fact the hub lost, never "no such action"; `deleted` is one it holds.
 */
export type NcChoiceRowRead =
  | { readonly row: 'raised'; readonly raise: NcChoiceRaise }
  | { readonly row: 'not-raised' }
  | { readonly row: 'deleted' }
  | { readonly row: 'gone' }

/** What a tap is judged against, from what the outbox holds under the delivery's id. */
export function choiceRowOf(read: NcOutboxRowState): NcChoiceRowRead {
  if (read.state === 'missing') return { row: 'gone' }
  if (read.state === 'deleted') return { row: 'deleted' }
  const raise = raiseOf(read.entry)
  return raise === undefined
    ? { row: 'not-raised' }
    : { row: 'raised', raise: choiceRaiseOf(raise, read.entry.createdAt) }
}

/** What the route reads and writes. Absent on a node that keeps no answers: it answers 503. */
export interface NcRaiseChoicePorts {
  /** The row a delivery came from. Throws on a failed read. */
  readonly raiseOf: (deliveryId: string) => Promise<NcChoiceRowRead>
  /** Throws on a failed read or write. */
  readonly changeRow: <T>(
    owner: AnswerLedgerOwner,
    decide: (held: AnswerLedgerHeld) => AnswerLedgerRowChange<T>,
  ) => Promise<T>
  /** A choice was saved: its hand-over may start. */
  readonly saved?: () => void
}

/** What the action route needs to answer a choice code; without it such a code is an unknown action. */
export interface NcRaiseChoiceDeps {
  readonly choices: () => NcRaiseChoicePorts | null
  /** The one limiter of the answers route: a person's taps and answers share a minute. */
  readonly rate: NcAnswerRateLimiter
  /**
   * Whether the deliveries of before a restart have been read into the index, reading them again
   * when they have not. Absent: the index's own word.
   */
  readonly indexRead?: () => Promise<boolean>
  readonly now?: () => number
}

/** The verified caller of the request. */
export interface NcChoiceCaller {
  readonly userId: string
  readonly deviceId?: number
}

/** How the action route refuses: its own log line and answer, so a choice is refused like a button. */
export type NcActionRefuse = (status: number, reason: string, cameraDeviceId?: number) => void

export interface NcRaiseChoiceCall {
  readonly index: NcDeliveryIndex
  readonly logger: IScopedLogger
  readonly res: ServerResponse
  readonly ref: string
  readonly choiceId: string
  readonly caller: NcChoiceCaller
  readonly refuse: NcActionRefuse
}

/** Answer one tapped choice. The caller has checked the method, the caller and the reference. */
export async function handleRaiseChoice(
  deps: NcRaiseChoiceDeps,
  call: NcRaiseChoiceCall,
): Promise<void> {
  const { index, logger, res, ref, choiceId, caller, refuse } = call
  const unavailable = (why: string, err?: unknown): void => {
    logger.warn('raised choice not served: the tap is not kept', {
      meta: {
        why,
        ref,
        userId: caller.userId,
        ...(err === undefined ? {} : { error: err instanceof Error ? err.message : String(err) }),
      },
    })
    answerJson(res, 503, { reason: 'unavailable' })
  }
  let found = index.lookup(ref, caller.userId)
  if (!found.ok && found.reason === 'unknown') {
    // An index that has not read its stored half yet does not know what it does not know.
    const read = await (deps.indexRead ?? (async () => index.isRead()))()
    if (!read) return unavailable('index-not-read')
    found = index.lookup(ref, caller.userId)
  }
  if (!found.ok) {
    // Dropped by the cap before its day was over: the hub no longer knows what it offered.
    if (found.lost === true) return unavailable('delivery-trimmed')
    return refuse(404, found.reason, found.cameraDeviceId)
  }
  const { deliveryId, cameraDeviceId } = found.record
  const rate = deps.rate.take(caller.userId)
  if (!rate.ok) {
    res.setHeader('retry-after', String(rate.retryAfterSec))
    return refuse(429, 'rate-limited', cameraDeviceId)
  }
  const ports = deps.choices()
  if (ports === null) return unavailable('not-loaded')
  let read: NcChoiceRowRead
  try {
    read = await ports.raiseOf(deliveryId)
  } catch (err: unknown) {
    return unavailable('row-unreadable', err)
  }
  if (read.row === 'gone') return unavailable('row-gone')
  if (read.row === 'deleted') return refuse(404, 'unknown', cameraDeviceId)
  if (read.row === 'not-raised' || !read.raise.choiceIds.includes(choiceId)) {
    return refuse(404, 'unknown-action', cameraDeviceId)
  }
  const raise = read.raise
  const owner: AnswerLedgerOwner = { ...answersOwnerOf(raise), userId: caller.userId }
  const at = (deps.now ?? Date.now)()
  let decided: DecidedChoice
  try {
    decided = await ports.changeRow(owner, (held) => {
      const verdict = decideChoice(held.choice, choiceId, at)
      return {
        steps: held.steps,
        ...(verdict.status === 'saved'
          ? { choice: verdict.choice }
          : held.choice !== undefined
            ? { choice: held.choice }
            : {}),
        value: verdict,
      }
    })
  } catch (err: unknown) {
    return unavailable('ledger-unwritable', err)
  }
  logger.info('raised choice answered', {
    meta: {
      addonId: raise.addonId,
      occurrenceKey: raise.occurrenceKey,
      userId: caller.userId,
      choiceId,
      status: decided.status,
      ...(caller.deviceId === undefined ? {} : { credentialDeviceId: caller.deviceId }),
    },
  })
  if (decided.status === 'taken') {
    return answerJson(res, 409, { reason: 'already-used', choice: decided.standing })
  }
  if (decided.status === 'saved') ports.saved?.()
  answerJson(res, 200, { ok: true, status: decided.status })
}
