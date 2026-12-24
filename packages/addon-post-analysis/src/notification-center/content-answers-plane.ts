/**
 * `content/<dlv>/answers` (planning#1504): what a person answered in a notification that asks.
 * `POST` saves one to ten answers, `GET` reads back what stands for this person, so a phone that
 * opens the notification again shows it.
 *
 * The checks, in this order: `no-caller` 401; a reference that is not one, a stranger, a delivery
 * with no content, a content with no answer block or a delivery no addon raised: 404 `unknown`
 * (the real reason is logged); `expired` 404; `unavailable` 503; `rate-limited` 429 with
 * `retry-after`, before the body is read and for `GET` on a budget of its own; `too-large` 413;
 * `malformed` 400.
 *
 * A phone DROPS its queued answers on a 404 and keeps them on 503, 429 and a network error. So a
 * 404 is answered only from a read that ANSWERED: a store that is not loaded, an index not read
 * yet after a restart and any read that threw are all 503, never `unknown` (D315).
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type IScopedLogger,
  isDeliveryRef,
  NOTIFICATION_ANSWERS_MAX_BODY_BYTES,
  NOTIFICATION_ANSWERS_VERSION,
  type NotificationAnswer,
  type NotificationAnswerResult,
  type NotificationAnswersRequestRefusal,
  NotificationAnswersRequestSchema,
} from '@dominevo/types'
import {
  type AnswerLedgerRow,
  type AnswerLedgerStep,
  type AskSteps,
  askStepsOf,
  decideAnswers,
  type NcAnswerRateLimiter,
} from './content-answers.js'
import type { AnswerLedgerChange } from './content-answers-store.js'
import type { ContentSetRow, ContentSetState } from './content-set.js'
import { REVIEW_SET_TTL_MS } from './review-set.js'
import type { NcDeliveryIndex } from './delivery-index.js'
import type { NcOutboxRaise } from './raise/raise-row.js'
import { answerJson, callerOfRequest } from './plane-http.js'

export const CONTENT_ANSWERS_SEGMENT = 'answers'

/** Who a raised delivery belongs to: the addon and its occurrence. */
export interface NcAnswersRaise {
  readonly addonId: string
  readonly occurrenceKey: string
  readonly sourceListed?: boolean
  readonly raisedAt?: number
}

/** The owner of the answers of one raised row. */
export function answersRaiseOf(raise: NcOutboxRaise, raisedAt?: number): NcAnswersRaise {
  return {
    addonId: raise.addonId,
    occurrenceKey: raise.occurrenceKey,
    ...(raise.sourceListed !== undefined ? { sourceListed: raise.sourceListed } : {}),
    ...(raisedAt !== undefined ? { raisedAt } : {}),
  }
}

/** What the route reads and writes. Absent on a node that keeps no answers: it answers 503. */
export interface NcContentAnswersPorts {
  /** What the store holds for a content id, with why it holds nothing usable. Throws on a failed read. */
  readonly contentState: (contentId: string) => Promise<ContentSetState>
  readonly readContent: (row: ContentSetRow) => Promise<Buffer>
  /** The raise a delivery came from; `null` for a row no addon raised. Throws on a failed read. */
  readonly raiseOf: (deliveryId: string) => Promise<NcAnswersRaise | null>
  /** Throws on a failed read. */
  readonly read: (owner: Omit<AnswerLedgerRow, 'steps'>) => Promise<AnswerLedgerRow | null>
  /** Throws on a failed read or write. */
  readonly change: <T>(
    owner: Omit<AnswerLedgerRow, 'steps'>,
    decide: (held: readonly AnswerLedgerStep[]) => AnswerLedgerChange<T>,
  ) => Promise<T>
  /** Answers were saved: their hand-over may start. */
  readonly saved?: () => void
}

export interface NcContentAnswersDeps {
  readonly index: NcDeliveryIndex
  /**
   * Whether the deliveries of before a restart have been read into the index, reading them again
   * when they have not. Absent: the index's own word.
   */
  readonly indexRead?: () => Promise<boolean>
  readonly answers: () => NcContentAnswersPorts | null
  readonly rate: NcAnswerRateLimiter
  /** The budget of `GET`: its own, so reading the state never spends the posts. Absent: unbounded. */
  readonly readRate?: NcAnswerRateLimiter
  readonly logger: IScopedLogger
  readonly now?: () => number
}

type BodyRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'too-large' }

/** The request body, refused as soon as it passes the bound: the rest is not read. */
function readBody(req: IncomingMessage, maxBytes: number): Promise<BodyRead> {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume()
    return Promise.resolve({ ok: false, reason: 'too-large' })
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      if (over) return
      size += chunk.length
      if (size > maxBytes) {
        over = true
        chunks.length = 0
        resolve({ ok: false, reason: 'too-large' })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!over) resolve({ ok: true, text: Buffer.concat(chunks).toString('utf8') })
    })
    req.on('error', reject)
  })
}

function parseAnswers(text: string): readonly NotificationAnswer[] | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  const parsed = NotificationAnswersRequestSchema.safeParse(raw)
  return parsed.success ? parsed.data.answers : null
}

const STATUS: Record<NotificationAnswersRequestRefusal, number> = {
  'no-caller': 401,
  unknown: 404,
  expired: 404,
  unavailable: 503,
  'too-large': 413,
  malformed: 400,
  'rate-limited': 429,
}

/** Answer `content/<ref>/answers`. The caller has matched the path and nothing else. */
export async function handleContentAnswers(
  deps: NcContentAnswersDeps,
  req: IncomingMessage,
  res: ServerResponse,
  ref: string,
): Promise<void> {
  const now = deps.now ?? Date.now
  const caller = callerOfRequest(req)
  const refuse = (
    reason: NotificationAnswersRequestRefusal,
    why: string,
    detail?: Record<string, unknown>,
  ): void => {
    deps.logger.info('answers refused', {
      meta: { reason, why, ref, userId: caller?.userId ?? null, method: req.method, ...detail },
    })
    answerJson(res, STATUS[reason], { reason })
  }
  const failed = (why: string, err: unknown): void => {
    deps.logger.warn('answers not served: a read or a write failed, the phone keeps its answers', {
      meta: { why, ref, error: err instanceof Error ? err.message : String(err) },
    })
    answerJson(res, STATUS.unavailable, { reason: 'unavailable' })
  }
  try {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return answerJson(res, 405, { reason: 'method-not-allowed' })
    }
    if (caller === null) return refuse('no-caller', 'no-caller')
    if (!isDeliveryRef(ref)) return refuse('unknown', 'not-a-reference')
    let found = deps.index.lookup(ref, caller.userId)
    if (!found.ok && found.reason === 'unknown') {
      // An index that has not read its stored half yet does not know what it does not know.
      const read = await (deps.indexRead ?? (async () => deps.index.isRead()))()
      if (!read) return refuse('unavailable', 'index-not-read')
      found = deps.index.lookup(ref, caller.userId)
    }
    if (!found.ok) {
      // Dropped by the cap before its day was over: the hub no longer knows what it carried.
      if (found.lost === true) return refuse('unavailable', 'delivery-trimmed')
      return refuse(found.reason === 'expired' ? 'expired' : 'unknown', found.reason)
    }
    const { deliveryId, contentId } = found.record
    if (contentId === undefined) return refuse('unknown', 'no-content')
    const ports = deps.answers()
    if (ports === null) return refuse('unavailable', 'not-loaded')
    let steps: AskSteps | null
    let raise: NcAnswersRaise | null
    try {
      const content = await ports.contentState(contentId)
      if (content.state === 'expired') return refuse('expired', 'content-expired')
      // A row the hub cannot use, or one it lost inside the content's day, is not a fact.
      if (content.state === 'unreadable') return refuse('unavailable', `content-${content.why}`)
      if (content.state === 'absent') {
        return found.ageMs < REVIEW_SET_TTL_MS
          ? refuse('unavailable', 'content-lost')
          : refuse('expired', 'content-gone')
      }
      steps = askStepsOf(await ports.readContent(content.row))
      if (steps === null) return refuse('unknown', 'no-ask')
      raise = await ports.raiseOf(deliveryId)
    } catch (err: unknown) {
      return failed('content-or-row-unreadable', err)
    }
    if (raise === null) return refuse('unknown', 'not-raised')
    const owner = { ...raise, userId: caller.userId }
    // Before the body is read: a caller over its budget costs no parse. Each method its own.
    const rate = (req.method === 'GET' ? deps.readRate : deps.rate)?.take(caller.userId)
    if (rate !== undefined && !rate.ok) {
      res.setHeader('retry-after', String(rate.retryAfterSec))
      if (req.method === 'POST') req.resume()
      return refuse('rate-limited', 'over-rate', { retryAfterSec: rate.retryAfterSec })
    }
    if (req.method === 'GET') {
      let held: AnswerLedgerRow | null
      try {
        held = await ports.read(owner)
      } catch (err: unknown) {
        return failed('ledger-unreadable', err)
      }
      return answerJson(res, 200, {
        v: NOTIFICATION_ANSWERS_VERSION,
        answers: (held?.steps ?? []).map(({ step, choice, at }) => ({ step, choice, at })),
      })
    }
    const body = await readBody(req, NOTIFICATION_ANSWERS_MAX_BODY_BYTES)
    if (!body.ok) return refuse('too-large', 'body-over-bound')
    const answers = parseAnswers(body.text)
    if (answers === null) return refuse('malformed', 'body-not-answers')
    const at = now()
    const registeredAt = at - found.ageMs
    const asked = steps
    let results: readonly NotificationAnswerResult[]
    try {
      results = await ports.change(owner, (held) => {
        const decided = decideAnswers({ held, steps: asked, answers, registeredAt, now: at })
        return {
          steps: decided.added.length === 0 ? held : [...held, ...decided.added],
          value: decided.results,
        }
      })
    } catch (err: unknown) {
      return failed('ledger-unwritable', err)
    }
    const count = (status: NotificationAnswerResult['status']): number =>
      results.filter((result) => result.status === status).length
    // The steps and choices are the addon's words about a person: counts only.
    deps.logger.info('answers saved', {
      meta: {
        userId: caller.userId,
        addonId: raise.addonId,
        occurrenceKey: raise.occurrenceKey,
        saved: count('saved'),
        already: count('already'),
        refused: count('refused'),
      },
    })
    if (count('saved') > 0) ports.saved?.()
    answerJson(res, 200, { results })
  } catch (err: unknown) {
    if (!res.headersSent) failed('unexpected', err)
  }
}
