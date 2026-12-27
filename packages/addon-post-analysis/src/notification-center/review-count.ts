/**
 * The question a zone count is sent with (planning#1650): "counted 2 vehicles, is it right?".
 *
 * It lives on the review set, beside the boxes and apart from them: the count is one fact of the
 * notification, answered once per person, and neither answer waits for the other. An answer is only
 * REPORTED: nothing here reaches the zone, the rule or a detector.
 *
 * Pure: what is asked, what may be answered, and the words of both.
 */
import { type RetrainCountActual, RetrainCountActualSchema } from '@dominevo/types'
import { z } from 'zod'
import type { NcTextCatalog } from './text-catalog.js'
import { ncClassNoun } from './text-compose.js'

/** The last choice stands for itself and everything above. */
const MOST_CHOICE = 6

/** Why a set that asks about a count has no frame. */
export const ReviewNoFrameSchema = z.enum([
  /** The notification had no clean stored frame at all. */
  'no-source-frame',
  /** The only frame has a box burnt in: not one to train on. */
  'source-not-clean',
  'frame-unreadable',
  /** The picture is made of several cameras. */
  'composite-picture',
  /** There was one and it could not be stored. */
  'frame-not-stored',
  /** The picture is of the moment before the change: it shows another number than the one counted. */
  'before-the-count',
])
export type ReviewNoFrame = z.infer<typeof ReviewNoFrameSchema>

/** The reason as an app reads it: a picture of another moment is, to it, no picture of this one. */
export function noFrameWire(reason: ReviewNoFrame): Exclude<ReviewNoFrame, 'before-the-count'> {
  return reason === 'before-the-count' ? 'no-source-frame' : reason
}

/** What a person says of a count. */
export const CountReplySchema = z.discriminatedUnion('right', [
  z.strictObject({ right: z.literal(true) }),
  z.strictObject({ right: z.literal(false), actual: RetrainCountActualSchema }),
])
export type CountReply = z.infer<typeof CountReplySchema>

export const CountAnswerSchema = z.object({
  /** Hub-only: one person is never told what another answered. */
  userId: z.string().min(1),
  right: z.boolean(),
  actual: RetrainCountActualSchema.optional(),
  at: z.number(),
  /** The picture went to the Library with it. */
  photoKept: z.boolean(),
})
export type CountAnswer = z.infer<typeof CountAnswerSchema>

export const ReviewCountSchema = z.object({
  counted: z.number().int().min(0),
  /** Absent = every object. */
  className: z.string().min(1).optional(),
  zoneId: z.string().optional(),
  /** As the notification names it. Absent = the whole frame. */
  zoneName: z.string().optional(),
  /** The boxes of the set that were counted. Absent = which they were is not known. */
  boxIds: z.array(z.string()).optional(),
  answers: z.array(CountAnswerSchema),
})
export type ReviewCount = z.infer<typeof ReviewCountSchema>

/** The choice a number falls in. */
export function choiceOfCount(count: number): RetrainCountActual {
  return RetrainCountActualSchema.options[Math.min(count, MOST_CHOICE)] ?? '6+'
}

/** Whether a new reply says what was answered already. */
export function sameReply(answer: CountAnswer, reply: CountReply): boolean {
  return answer.right === reply.right && answer.actual === (reply.right ? undefined : reply.actual)
}

export interface CountAnsweredView {
  readonly right: boolean
  readonly actual?: RetrainCountActual
  readonly at: number
  readonly text: string
  /** What comes of it. */
  readonly note: string
}

function nounOfCount(count: ReviewCount, texts: NcTextCatalog): string {
  return count.className === undefined
    ? texts.text({ key: 'occupancy.objects', count: count.counted })
    : ncClassNoun(texts, count.className, count.counted)
}

function answerText(count: ReviewCount, answer: CountAnswer, texts: NcTextCatalog): string {
  if (answer.right || answer.actual === undefined) {
    return texts.text({
      key: 'review.count.confirmed',
      vars: { counted: `${count.counted} ${nounOfCount(count, texts)}` },
    })
  }
  if (answer.actual === '6+') return texts.text({ key: 'review.count.reportedMost' })
  return texts.text({
    key: 'review.count.reported',
    count: Number(answer.actual),
    vars: { actual: answer.actual },
  })
}

/** An answer in words. They say the picture was kept exactly when it was. */
export function countAnsweredView(
  count: ReviewCount,
  answer: CountAnswer,
  texts: NcTextCatalog,
): CountAnsweredView {
  const note = answer.right
    ? answer.photoKept
      ? 'photoKept'
      : 'saved'
    : answer.photoKept
      ? 'toLibrary'
      : 'zoneUnchanged'
  return {
    right: answer.right,
    ...(answer.actual === undefined ? {} : { actual: answer.actual }),
    at: answer.at,
    text: answerText(count, answer, texts),
    note: texts.text({ key: `review.count.note.${note}` }),
  }
}

/** The question as an app reads it: this person's answer, and nobody else's. */
export function countWire(
  count: ReviewCount,
  userId: string,
  texts: NcTextCatalog,
): Record<string, unknown> {
  const noun = nounOfCount(count, texts)
  const own = choiceOfCount(count.counted)
  const answer = count.answers.find((a) => a.userId === userId)
  const zoneName = count.zoneName ?? count.zoneId
  return {
    counted: count.counted,
    class: count.className ?? null,
    zone: zoneName === undefined ? null : { id: count.zoneId ?? null, name: zoneName },
    noun,
    question: texts.text({
      key: 'review.count.question',
      vars: { counted: `${count.counted} ${noun}` },
    }),
    ...(count.boxIds === undefined ? {} : { boxIds: count.boxIds }),
    choices: RetrainCountActualSchema.options.map((id) => ({
      id,
      text: id,
      ...(id === own ? { counted: true } : {}),
    })),
    answered: answer === undefined ? null : countAnsweredView(count, answer, texts),
  }
}
