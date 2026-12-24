/**
 * The answer block of a notification's content (planning#1504): a short run of questions the
 * person answers inside the expanded push, each by picking one of a few choices. It travels whole
 * in the one `content/<dlv>` answer, beside `tree` and `data`, frozen like them; the phone marks
 * right or wrong itself and posts each answer to `content/<dlv>/answers`.
 *
 * The block is a KIND of question, never an app: every word in it (prompt, subject, choices, the
 * end titles) is written and localised by the addon that raised the notification. The hub and the
 * phone add none and compose no sentence.
 *
 * An answer decides nothing but the person's own review. It must never unlock, confirm or
 * authorise anything: the right choice is on the phone before the person taps.
 */
import { z } from 'zod'

/** The most steps one block holds. */
export const NOTIFICATION_ASK_MAX_STEPS = 10
export const NOTIFICATION_ASK_MIN_CHOICES = 2
export const NOTIFICATION_ASK_MAX_CHOICES = 4
/** The first content renderer that draws an answer block. */
export const NOTIFICATION_ASK_SINCE = 2

const ASK_ID_PATTERN = /^[A-Za-z0-9._:|-]+$/

/**
 * A word the person reads: at least one character once trimmed. A blank word is refused when the
 * notification is raised, never drawn as an empty row or an empty button.
 */
const askWord = (max: number): z.ZodString =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value.trim().length > 0, { message: 'blank' })

export const NotificationAskStepIdSchema = z.string().min(1).max(64).regex(ASK_ID_PATTERN)
export const NotificationAskChoiceIdSchema = z.string().min(1).max(16).regex(ASK_ID_PATTERN)

export const NotificationAskChoiceSchema = z.strictObject({
  id: NotificationAskChoiceIdSchema,
  text: askWord(60),
})
export type NotificationAskChoice = z.infer<typeof NotificationAskChoiceSchema>

export const NotificationAskStepSchema = z.strictObject({
  /** Unique in the block. */
  id: NotificationAskStepIdSchema,
  /** The question, e.g. what the subject means. */
  prompt: askWord(80),
  /** What is asked about: a word, or a sentence with a gap. */
  subject: askWord(200),
  /** Where the person is in the run, written by the addon. */
  progress: askWord(24).optional(),
  choices: z
    .array(NotificationAskChoiceSchema)
    .min(NOTIFICATION_ASK_MIN_CHOICES)
    .max(NOTIFICATION_ASK_MAX_CHOICES),
  /** The id of the right choice. Absent: a choice with no right or wrong. */
  correct: NotificationAskChoiceIdSchema.optional(),
  /** Shown after the answer. */
  reveal: askWord(200).optional(),
})
export type NotificationAskStep = z.infer<typeof NotificationAskStepSchema>

export const NotificationAskSchema = z.strictObject({
  kind: z.literal('pick-one'),
  steps: z.array(NotificationAskStepSchema).min(1).max(NOTIFICATION_ASK_MAX_STEPS),
  labels: z.strictObject({
    next: askWord(24),
    finish: askWord(24),
  }),
  end: z.strictObject({
    /**
     * The end title, indexed by how many steps were answered right: one entry more than the steps
     * that carry `correct` (so a single entry when none does).
     */
    titles: z
      .array(askWord(80))
      .min(1)
      .max(NOTIFICATION_ASK_MAX_STEPS + 1),
    /** The label of the button that opens the notification's own target. It adds no authority. */
    open: askWord(40).optional(),
  }),
})
export type NotificationAsk = z.infer<typeof NotificationAskSchema>

/** Where an answer block is wrong: a path inside it, never one of its values. */
export interface NotificationAskFault {
  readonly detail: string
}

const pathOf = (issue: z.core.$ZodIssue | undefined): string =>
  issue === undefined ? '' : issue.path.map(String).join('.')

export type NotificationAskVerdict =
  | { readonly ok: true; readonly ask: NotificationAsk }
  | ({ readonly ok: false } & NotificationAskFault)

/**
 * Judge a raw answer block that is already bounded (the content judge bounds the whole draft
 * first). Every fault is one refusal word of the content, `bad-ask`, with the path as detail.
 */
export function judgeNotificationAsk(raw: unknown): NotificationAskVerdict {
  const parsed = NotificationAskSchema.safeParse(raw)
  if (!parsed.success) {
    const path = pathOf(parsed.error.issues[0])
    return { ok: false, detail: path === '' ? 'ask' : `ask.${path}` }
  }
  const ask = parsed.data
  const seenSteps = new Set<string>()
  for (const [i, step] of ask.steps.entries()) {
    if (seenSteps.has(step.id)) return { ok: false, detail: `ask.steps.${i}.id` }
    seenSteps.add(step.id)
    const choiceIds = new Set<string>()
    for (const [c, choice] of step.choices.entries()) {
      if (choiceIds.has(choice.id)) return { ok: false, detail: `ask.steps.${i}.choices.${c}.id` }
      choiceIds.add(choice.id)
    }
    if (step.correct !== undefined && !choiceIds.has(step.correct)) {
      return { ok: false, detail: `ask.steps.${i}.correct` }
    }
  }
  const scored = ask.steps.filter((step) => step.correct !== undefined).length
  if (ask.end.titles.length !== scored + 1) return { ok: false, detail: 'ask.end.titles' }
  return { ok: true, ask }
}

// ── The answers of a block, as they cross `content/<dlv>/answers` ─────────────

/** The version of the `GET content/<dlv>/answers` state. */
export const NOTIFICATION_ANSWERS_VERSION = 1
/** The most answers one POST carries. */
export const NOTIFICATION_ANSWERS_MAX_PER_REQUEST = NOTIFICATION_ASK_MAX_STEPS
/** The whole POST body, in bytes. */
export const NOTIFICATION_ANSWERS_MAX_BODY_BYTES = 4 * 1024

/**
 * One answer as the phone sends it. The ids are bounded here only in length: an id the block does
 * not have is a per-answer refusal (`unknown-step`, `unknown-choice`), never a malformed request.
 */
export const NotificationAnswerSchema = z.strictObject({
  step: z.string().min(1).max(64),
  choice: z.string().min(1).max(16),
  /** The phone's tap time, epoch ms. The hub clamps it to between the send and now. */
  at: z.number().int().nonnegative(),
})
export type NotificationAnswer = z.infer<typeof NotificationAnswerSchema>

export const NotificationAnswersRequestSchema = z.strictObject({
  answers: z.array(NotificationAnswerSchema).min(1).max(NOTIFICATION_ANSWERS_MAX_PER_REQUEST),
})
export type NotificationAnswersRequest = z.infer<typeof NotificationAnswersRequestSchema>

export const NOTIFICATION_ANSWER_REFUSALS = ['unknown-step', 'unknown-choice'] as const
export const NotificationAnswerRefusalSchema = z.enum(NOTIFICATION_ANSWER_REFUSALS)
export type NotificationAnswerRefusal = z.infer<typeof NotificationAnswerRefusalSchema>

/**
 * What became of one answer. `saved` and `already` both carry the choice that STANDS for the step:
 * on `already` it may differ from the one sent (another device answered first), and the phone
 * shows the standing one.
 */
export const NotificationAnswerResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ step: z.string(), status: z.literal('saved'), choice: z.string() }),
  z.strictObject({ step: z.string(), status: z.literal('already'), choice: z.string() }),
  z.strictObject({
    step: z.string(),
    status: z.literal('refused'),
    reason: NotificationAnswerRefusalSchema,
  }),
])
export type NotificationAnswerResult = z.infer<typeof NotificationAnswerResultSchema>

export const NotificationAnswersResponseSchema = z.strictObject({
  results: z.array(NotificationAnswerResultSchema),
})
export type NotificationAnswersResponse = z.infer<typeof NotificationAnswersResponseSchema>

/** The answer of `GET content/<dlv>/answers`: what stands for this person, on any device. */
export const NotificationAnswersStateSchema = z.strictObject({
  v: z.literal(NOTIFICATION_ANSWERS_VERSION),
  answers: z.array(NotificationAnswerSchema),
})
export type NotificationAnswersState = z.infer<typeof NotificationAnswersStateSchema>

/**
 * Why a whole request is refused. The phone DROPS what it queued on `unknown` and `expired` (both
 * 404) and KEEPS it on `unavailable` (503), `rate-limited` (429) and a network error: a temporary
 * failure is never answered 404.
 */
export const NOTIFICATION_ANSWERS_REQUEST_REFUSALS = [
  'no-caller',
  'unknown',
  'expired',
  'unavailable',
  'malformed',
  'too-large',
  'rate-limited',
] as const
export const NotificationAnswersRequestRefusalSchema = z.enum(NOTIFICATION_ANSWERS_REQUEST_REFUSALS)
export type NotificationAnswersRequestRefusal = z.infer<
  typeof NotificationAnswersRequestRefusalSchema
>
