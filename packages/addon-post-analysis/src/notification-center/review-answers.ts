/**
 * The answer to one box of a review set (planning#1499): the one function
 * behind the review bar.
 *
 * Under the SET's lock, in this order, so a refusal claims nothing:
 *   1. the row is re-read; a box already answered is `already`, with what was answered;
 *   2. the track is marked for retraining; `trained` / `budget` refuse and leave the box free;
 *   3. the frozen frame lands as a retrain still carrying this box as a proposal;
 *   4. the ledger row, then `answered` on the set.
 */
import {
  DETECTION_MACRO_CLASSES,
  type IScopedLogger,
  type RetrainVerdictSubject,
} from '@dominevo/types'
import { toRetrainClassTiers } from '../pipeline-analytics/retrain/retrain-pipeline-boxes.js'
import type { NcMarkForRetrainOutcome, NcVerdictFrameOutcome } from './center-deps.js'
import type { NcDetectionVerdictRecord, NcVerdictValue } from './detection-verdict-ledger.js'
import { classLabel, labelsOfBox, WRONG_AS } from './review-labels.js'
import type { ReviewAnswered, ReviewSetBox, ReviewSetRow } from './review-set.js'
import type { NcReviewSetStore } from './review-set-store.js'
import type { NcTextCatalog } from './text-catalog.js'

/** Who answered: the owner of the delivery, and the rule that notified (the ledger names both). */
export interface NcReviewAnswerBy {
  readonly userId: string
  readonly ruleId: string
  readonly ruleName: string
}

export interface NcReviewAnswerDeps {
  readonly sets: Pick<NcReviewSetStore, 'get' | 'readFrame' | 'setAnswered' | 'withSet'>
  readonly markTrackForRetrain: (input: {
    readonly deviceId: number
    readonly trackId: string
  }) => Promise<NcMarkForRetrainOutcome>
  readonly addVerdictFrameFromBytes: (input: {
    readonly deviceId: number
    readonly epochMs: number
    readonly bytes: Buffer
    readonly subject: RetrainVerdictSubject
  }) => Promise<NcVerdictFrameOutcome>
  readonly verdicts: { record(row: NcDetectionVerdictRecord): Promise<void> }
  readonly resolveTrackAlias?: (trackId: string) => Promise<string | null>
  readonly texts: NcTextCatalog
  readonly logger: IScopedLogger
  readonly now: () => number
}

/** One thing the person may say about a box. */
export interface NcReviewAnswerChoice {
  readonly id: string
  readonly text: string
  /** Behind a "more" fold in the bar. */
  readonly more: boolean
}

/** What an answer may say beside its id (planning#1499). An older app says neither. */
export interface NcReviewAnswerFacts {
  /** The box is imprecise. Never with `wrong`: there is no object to put a box around. */
  readonly boxOff?: boolean | undefined
  /** The person touched nothing on this box. Only with `correct`, never with `boxOff`. */
  readonly untouched?: boolean | undefined
}

export type NcReviewRefusal =
  | 'expired'
  | 'unknownBox'
  | 'unknownAnswer'
  | 'trained'
  | 'budget'
  | 'frame'
  | 'unavailable'

export interface NcReviewAnsweredView extends ReviewAnswered {
  readonly text: string
}

export type NcReviewAnswerResult =
  | { readonly status: 'saved'; readonly text: string; readonly answered: NcReviewAnsweredView }
  | { readonly status: 'already'; readonly text: string; readonly answered?: NcReviewAnsweredView }
  | { readonly status: 'refused'; readonly reason: NcReviewRefusal; readonly text: string }

/** The classes offered first as "it was really…". Short on purpose. */
const FIRST_CLASS_CHOICES: readonly string[] = ['person', 'vehicle', 'animal']

/** The classes a box can be corrected to: the short list first, then the rest of the macros. */
function correctionClasses(className: string): readonly string[] {
  const own = toRetrainClassTiers(className, undefined).macroClass
  const ordered = [...FIRST_CLASS_CHOICES, ...DETECTION_MACRO_CLASSES]
  return [...new Set(ordered)].filter((c) => c !== own && c !== className.toLowerCase())
}

/** The answers a box offers, in the order the bar shows them. */
export function answersOfBox(
  box: Pick<ReviewSetBox, 'className'>,
  texts: NcTextCatalog,
): readonly NcReviewAnswerChoice[] {
  const classes = correctionClasses(box.className)
  return [
    { id: 'correct', text: texts.text({ key: 'review.answer.correct' }), more: false },
    { id: 'wrong', text: texts.text({ key: 'review.answer.wrong' }), more: false },
    ...classes.map((c, i) => ({
      id: `${WRONG_AS}${c}`,
      text: texts.text({ key: 'review.answer.is', vars: { class: classLabel(texts, c) } }),
      more: i >= 2,
    })),
    { id: 'box-off', text: texts.text({ key: 'review.answer.boxOff' }), more: true },
  ]
}

interface ParsedAnswer {
  readonly verdict: NcVerdictValue
  readonly suggestedClass?: string
  readonly boxOff?: true
  readonly untouched?: true
}

function parseAnswer(answerId: string): ParsedAnswer | null {
  if (answerId === 'correct') return { verdict: 'correct' }
  if (answerId === 'wrong') return { verdict: 'wrong' }
  if (answerId === 'box-off') return { verdict: 'box-off' }
  if (answerId.startsWith(WRONG_AS) && answerId.length > WRONG_AS.length) {
    return { verdict: 'wrong', suggestedClass: answerId.slice(WRONG_AS.length) }
  }
  return null
}

/** The answer with its facts, or `null` when the box cannot be answered so. */
function parseWithFacts(
  box: ReviewSetBox,
  answerId: string,
  facts: NcReviewAnswerFacts,
  texts: NcTextCatalog,
): ParsedAnswer | null {
  const parsed = parseAnswer(answerId)
  if (parsed === null) return null
  if (![...answersOfBox(box, texts), ...labelsOfBox(box, texts)].some((a) => a.id === answerId)) {
    return null
  }
  // `box-off` says it by itself: the fact beside it adds nothing.
  const boxOff = facts.boxOff === true && answerId !== 'box-off'
  const untouched = facts.untouched === true
  if (boxOff && answerId === 'wrong') return null
  if (untouched && (boxOff || answerId !== 'correct')) return null
  return {
    ...parsed,
    // The right label with a wrong box is the verdict `box-off` already had.
    ...(boxOff && parsed.verdict === 'correct' ? { verdict: 'box-off' as const } : {}),
    ...(boxOff ? { boxOff } : {}),
    ...(untouched ? { untouched } : {}),
  }
}

function refused(texts: NcTextCatalog, reason: NcReviewRefusal): NcReviewAnswerResult {
  return { status: 'refused', reason, text: texts.text({ key: `review.refused.${reason}` }) }
}

/** What an answered box says it was answered with, in words. */
export function answeredView(
  box: Pick<ReviewSetBox, 'className' | 'label'>,
  answered: ReviewAnswered,
  texts: NcTextCatalog,
): NcReviewAnsweredView {
  const answer = answerWords(box, answered.answerId, texts)
  const text =
    answered.boxOff === true
      ? texts.text({ key: 'review.answer.withBoxOff', vars: { answer } })
      : answer
  return { ...answered, text }
}

/** The words of an answer: its own, else those of the label it came from. An app draws them as sent. */
function answerWords(
  box: Pick<ReviewSetBox, 'className' | 'label'>,
  answerId: string,
  texts: NcTextCatalog,
): string {
  const answer = answersOfBox(box, texts).find((a) => a.id === answerId)
  if (answer !== undefined) return answer.text
  const label = labelsOfBox(box, texts).find((l) => l.id === answerId)
  if (label === undefined) return answerId
  return label.class === 'animal'
    ? texts.text({ key: 'review.answer.isAnotherAnimal' })
    : texts.text({ key: 'review.answer.is', vars: { class: label.text } })
}

export async function answerBox(
  deps: NcReviewAnswerDeps,
  setId: string,
  boxId: string,
  answerId: string,
  by: NcReviewAnswerBy,
  facts: NcReviewAnswerFacts = {},
): Promise<NcReviewAnswerResult> {
  return deps.sets.withSet(setId, () => answerLocked(deps, setId, boxId, answerId, by, facts))
}

async function answerLocked(
  deps: NcReviewAnswerDeps,
  setId: string,
  boxId: string,
  answerId: string,
  by: NcReviewAnswerBy,
  facts: NcReviewAnswerFacts,
): Promise<NcReviewAnswerResult> {
  const row = await deps.sets.get(setId)
  if (row === null) return refused(deps.texts, 'expired')
  const box = row.boxes.find((b) => b.localId === boxId)
  if (box === undefined) return refused(deps.texts, 'unknownBox')
  if (box.answered !== null) {
    const view = answeredView(box, box.answered, deps.texts)
    return {
      status: 'already',
      text: deps.texts.text({ key: 'review.already', vars: { answer: view.text } }),
      answered: view,
    }
  }
  const parsed = parseWithFacts(box, answerId, facts, deps.texts)
  if (parsed === null) return refused(deps.texts, 'unknownAnswer')
  const tags = { deviceId: row.deviceId }
  const trackId = await survivorOf(deps, row, box.trackId)
  // The mark goes BEFORE the frame on purpose: it is the step that can refuse (`trained`,
  // `budget`), and a frame landed for a track the retrain flow then refused would sit in the
  // collection with no operator intent behind it. A frame that fails after a good mark leaves a
  // mark on a track that stages anyway; a retry marks it again (a no-op on a staging track) and
  // lands the frame under the same (device, instant, track) key, which merges, never duplicates.
  const marked = await deps.markTrackForRetrain({ deviceId: row.deviceId, trackId })
  if (!marked.ok && marked.reason !== 'unknown-track') {
    deps.logger.info('review answer changed nothing — the retrain flow refused the mark', {
      tags,
      meta: { setId, boxId, reason: marked.reason },
    })
    return refused(deps.texts, marked.reason)
  }
  const landed = await landFrame(deps, row, box, trackId, parsed)
  if (!landed) return refused(deps.texts, 'frame')
  await deps.verdicts.record({
    trackId,
    deviceId: row.deviceId,
    ...parsed,
    userId: by.userId,
    ruleId: by.ruleId,
    ruleName: by.ruleName,
    at: deps.now(),
    ...(box.judged === undefined
      ? {}
      : {
          judged: {
            ...box.judged,
            className: box.className,
            label: box.label,
            score: box.score,
            bbox: box.bbox,
          },
        }),
  })
  const answered: ReviewAnswered = {
    answerId,
    at: deps.now(),
    ...(parsed.boxOff !== undefined ? { boxOff: parsed.boxOff } : {}),
    ...(parsed.untouched !== undefined ? { untouched: parsed.untouched } : {}),
  }
  const next = await deps.sets.setAnswered(setId, boxId, answered)
  if (next === null) {
    deps.logger.warn('review answer recorded but its set vanished before the box was marked', {
      tags,
      meta: { setId, boxId },
    })
  }
  const view = answeredView(box, answered, deps.texts)
  return { status: 'saved', text: view.text, answered: view }
}

async function landFrame(
  deps: NcReviewAnswerDeps,
  row: ReviewSetRow,
  box: ReviewSetBox,
  trackId: string,
  parsed: ParsedAnswer,
): Promise<boolean> {
  const tags = { deviceId: row.deviceId }
  let bytes: Buffer
  try {
    bytes = await deps.sets.readFrame(row)
  } catch (err: unknown) {
    deps.logger.warn('review answer dropped — the frozen frame could not be read', {
      tags,
      meta: { setId: row.id, error: err instanceof Error ? err.message : String(err) },
    })
    return false
  }
  const outcome = await deps.addVerdictFrameFromBytes({
    deviceId: row.deviceId,
    epochMs: row.at,
    bytes,
    subject: {
      trackId,
      className: box.className,
      ...(box.label !== null ? { label: box.label } : {}),
      bbox: box.bbox,
      ...parsed,
      at: deps.now(),
    },
  })
  if (outcome.ok) return true
  deps.logger.warn('review answer dropped — the frame did not land', {
    tags,
    meta: {
      setId: row.id,
      reason: outcome.reason,
      ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
    },
  })
  return false
}

async function survivorOf(
  deps: NcReviewAnswerDeps,
  row: ReviewSetRow,
  trackId: string,
): Promise<string> {
  if (deps.resolveTrackAlias === undefined) return trackId
  try {
    return (await deps.resolveTrackAlias(trackId)) ?? trackId
  } catch (err: unknown) {
    deps.logger.warn('review answer — the fusion lookup failed, using the id as frozen', {
      tags: { deviceId: row.deviceId },
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return trackId
  }
}
