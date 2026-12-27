/**
 * The answer to the count a notification was sent with (planning#1650).
 *
 * Under the SET's lock, in the order a box is answered, so a refusal claims nothing: the frame
 * lands for the Library, then the ledger row, then the answer on the set. A retry after a crash in
 * between lands the same report again, never a second one. No track is marked for retraining: which
 * object was missed or counted twice is what the boxes are for. A camera that may hold no more
 * training frames costs the report its picture, never the report.
 */
import { createHash } from 'node:crypto'
import type { IScopedLogger, RetrainCountVerdict } from '@dominevo/types'
import type { NcVerdictFrameInput, NcVerdictFrameOutcome } from './center-deps.js'
import {
  type CountAnswer,
  type CountAnsweredView,
  type CountReply,
  choiceOfCount,
  countAnsweredView,
  type ReviewCount,
  sameReply,
} from './review-count.js'
import type { NcCountNoPhoto, NcCountVerdictLedger } from './review-count-ledger.js'
import type { ReviewSetRow } from './review-set.js'
import type { NcReviewSetStore } from './review-set-store.js'
import type { NcTextCatalog } from './text-catalog.js'

export interface NcCountAnswerDeps {
  readonly sets: Pick<NcReviewSetStore, 'get' | 'readFrame' | 'setCountAnswer' | 'withSet'>
  readonly addVerdictFrameFromBytes: (input: NcVerdictFrameInput) => Promise<NcVerdictFrameOutcome>
  readonly countVerdicts: Pick<NcCountVerdictLedger, 'record'>
  readonly texts: NcTextCatalog
  readonly logger: IScopedLogger
  readonly now: () => number
}

export type NcCountRefusal = 'expired' | 'no-count' | 'counted-number' | 'frame' | 'unavailable'

export type NcCountAnswerResult =
  | {
      /** `saved` also for the same answer sent again; `already` = another one stands. */
      readonly status: 'saved' | 'already'
      readonly text: string
      readonly answered: CountAnsweredView
    }
  | { readonly status: 'refused'; readonly reason: NcCountRefusal; readonly text: string }

const REFUSED_TEXT: Readonly<Record<NcCountRefusal, string>> = {
  expired: 'review.refused.expired',
  'no-count': 'review.refused.noCount',
  'counted-number': 'review.refused.countedNumber',
  frame: 'review.refused.frame',
  unavailable: 'review.refused.unavailable',
}

export function countRefused(texts: NcTextCatalog, reason: NcCountRefusal): NcCountAnswerResult {
  return { status: 'refused', reason, text: texts.text({ key: REFUSED_TEXT[reason] }) }
}

export function answerCount(
  deps: NcCountAnswerDeps,
  setId: string,
  reply: CountReply,
  userId: string,
): Promise<NcCountAnswerResult> {
  return deps.sets.withSet(setId, () => answerLocked(deps, setId, reply, userId))
}

async function answerLocked(
  deps: NcCountAnswerDeps,
  setId: string,
  reply: CountReply,
  userId: string,
): Promise<NcCountAnswerResult> {
  const row = await deps.sets.get(setId)
  if (row === null) return countRefused(deps.texts, 'expired')
  const { count } = row
  if (count === undefined) return countRefused(deps.texts, 'no-count')
  const given = count.answers.find((a) => a.userId === userId)
  if (given !== undefined) return answeredAgain(deps, count, given, reply)
  if (!reply.right && reply.actual === choiceOfCount(count.counted)) {
    return countRefused(deps.texts, 'counted-number')
  }
  const at = deps.now()
  const verdict = verdictOf(row, count, { userId, ...reply, at })
  const noPhoto = row.noFrame ?? (await landFrame(deps, row, verdict))
  if (noPhoto === 'failed') return countRefused(deps.texts, 'frame')
  const answer: CountAnswer = { userId, ...reply, at, photoKept: noPhoto === null }
  await deps.countVerdicts.record({
    ...(noPhoto === null ? verdict : withoutBoxes(verdict)),
    deviceId: row.deviceId,
    recordId: row.recordId,
    userId,
    frame: noPhoto === null ? { at: row.at } : { missing: noPhoto },
  })
  if ((await deps.sets.setCountAnswer(setId, answer)) === null) {
    deps.logger.warn('count answer recorded but its set vanished before it was marked', {
      tags: { deviceId: row.deviceId },
      meta: { setId },
    })
  }
  deps.logger.info('count answer recorded', {
    tags: { deviceId: row.deviceId },
    meta: {
      setId,
      eventId: row.recordId,
      right: answer.right,
      counted: count.counted,
      ...(answer.actual === undefined ? {} : { actual: answer.actual }),
      ...(noPhoto === null ? {} : { noFrame: noPhoto }),
    },
  })
  const view = countAnsweredView(count, answer, deps.texts)
  return { status: 'saved', text: view.text, answered: view }
}

function answeredAgain(
  deps: NcCountAnswerDeps,
  count: ReviewCount,
  given: CountAnswer,
  reply: CountReply,
): NcCountAnswerResult {
  const view = countAnsweredView(count, given, deps.texts)
  if (sameReply(given, reply)) return { status: 'saved', text: view.text, answered: view }
  return {
    status: 'already',
    text: deps.texts.text({ key: 'review.already', vars: { answer: view.text } }),
    answered: view,
  }
}

function verdictOf(
  row: ReviewSetRow,
  count: ReviewCount,
  answer: Omit<CountAnswer, 'photoKept'>,
): RetrainCountVerdict {
  const { boxIds } = count
  return {
    reportId: createHash('sha256').update(`${row.id}|${answer.userId}`).digest('hex').slice(0, 32),
    right: answer.right,
    counted: count.counted,
    ...(answer.actual === undefined ? {} : { actual: answer.actual }),
    ...(count.className === undefined ? {} : { className: count.className }),
    ...(count.zoneId === undefined ? {} : { zoneId: count.zoneId }),
    ...(count.zoneName === undefined ? {} : { zoneName: count.zoneName }),
    ...(boxIds === undefined
      ? {}
      : {
          boxes: row.boxes
            .filter((box) => boxIds.includes(box.localId))
            .map((box) => ({
              className: box.className,
              ...(box.label === null ? {} : { label: box.label }),
              ...(box.score === null ? {} : { score: box.score }),
              bbox: box.bbox,
            })),
        }),
    at: answer.at,
  }
}

/** Without a frame there is nothing the boxes could be read on. */
function withoutBoxes({ boxes: _boxes, ...verdict }: RetrainCountVerdict): RetrainCountVerdict {
  return verdict
}

/** `null` = the frame is kept. */
async function landFrame(
  deps: NcCountAnswerDeps,
  row: ReviewSetRow,
  countVerdict: RetrainCountVerdict,
): Promise<'failed' | Extract<NcCountNoPhoto, 'budget-full'> | null> {
  const dropped = (reason: string, detail?: string): 'failed' => {
    deps.logger.warn('count answer not taken: its frame could not be kept', {
      tags: { deviceId: row.deviceId },
      meta: { setId: row.id, reason, ...(detail === undefined ? {} : { detail }) },
    })
    return 'failed'
  }
  let bytes: Buffer
  try {
    bytes = await deps.sets.readFrame(row)
  } catch (err: unknown) {
    return dropped('unreadable', err instanceof Error ? err.message : String(err))
  }
  const outcome = await deps.addVerdictFrameFromBytes({
    deviceId: row.deviceId,
    epochMs: row.at,
    bytes,
    countVerdict,
  })
  if (outcome.ok) return null
  return outcome.reason === 'budget' ? 'budget-full' : dropped(outcome.reason, outcome.detail)
}
