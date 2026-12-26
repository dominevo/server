/**
 * The `steps` block of a notification (planning#1609): things that happened one after the other,
 * each with its time in front, and how the hub draws and says them. It turns pages as a list does.
 *
 * No line joins the dots: a box that stretches makes every row of a page share the height equally,
 * and the phone then cuts the texts of the taller ones.
 */
import { z } from 'zod'
import type {
  BlockWithin,
  ClosedBlock,
  DrawnBlock,
  NotificationBlockKind,
  SaidSection,
} from './notification-block.js'
import {
  markOf,
  NOTIFICATION_LIST_MAX_ROWS,
  NOTIFICATION_LIST_MAX_TEXT,
  NOTIFICATION_LIST_MAX_VALUE,
  NotificationListToneSchema,
  NotificationWordsSchema,
} from './notification-block-list.js'
import {
  type BlockPages,
  closingFields,
  cutText,
  keepUrgentRows,
  PAGE_POINTS,
  pagedNode,
  storedBytes,
  tallestPage,
} from './notification-block-pages.js'
import type { NotificationContentField, NotificationContentNode } from './notification-content.js'
import {
  DRAWN_WIDTH,
  type DrawnWidth,
  drawnTextLines,
  drawnTextWidth,
  NOTIFICATION_TEXT_LINES_MAX,
} from './notification-text-lines.js'

/** What is drawn of the time in front of a step. */
export const NOTIFICATION_STEP_MAX_TIME = 12

export const NotificationStepSchema = z.strictObject({
  /** In front of the step, as it is read: "06:42". */
  time: NotificationWordsSchema.optional(),
  text: NotificationWordsSchema,
  /** A second line, under the text. */
  detail: NotificationWordsSchema.optional(),
  /** At the end of the step: how long it took, how many there were. */
  value: NotificationWordsSchema.optional(),
  /** The dot of the step. Neither `tone` nor `color` = no dot of its own; `color` wins. */
  tone: NotificationListToneSchema.optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
})
export type NotificationStep = z.infer<typeof NotificationStepSchema>

export const NotificationStepsBlockSchema = z.strictObject({
  kind: z.literal('steps'),
  title: NotificationWordsSchema.optional(),
  steps: z.array(NotificationStepSchema).min(1).max(NOTIFICATION_LIST_MAX_ROWS),
  /** How many steps the sender left out of `steps`: the last page closes with them. */
  more: z.number().int().nonnegative().optional(),
})
export type NotificationStepsBlock = z.infer<typeof NotificationStepsBlockSchema>

const POINTS = { line: 1, text: 17, small: 15, between: 2 } as const
const GAP = 8
const DOT_WIDTH = 8
/** A character of the room a time reserves, at its size: digits are this wide at most. */
const TIME_LETTER = 0.65 * 12

const text = (v: string): NotificationContentField => ({ t: 'text', v })
const YES: NotificationContentField = { t: 'flag', v: true }

interface StepTraits {
  readonly dotted: boolean
  readonly detailed: 'all' | 'some' | 'none'
  readonly valued: boolean
  /** The characters every time gets, so the texts start in one column; 0 = no step has a time. */
  readonly time: number
  readonly tall: boolean
}

const isDotted = ({ tone, color }: NotificationStep): boolean =>
  tone !== undefined || color !== undefined

function traitsOf(steps: readonly NotificationStep[]): StepTraits {
  const detailed = steps.filter(({ detail }) => detail !== undefined).length
  const traits = {
    dotted: steps.some(isDotted),
    detailed: detailed === 0 ? 'none' : detailed === steps.length ? 'all' : 'some',
    valued: steps.some(({ value }) => value !== undefined),
    time: Math.min(
      NOTIFICATION_STEP_MAX_TIME,
      steps.reduce((most, { time }) => Math.max(most, time?.length ?? 0), 0),
    ),
  } as const
  return {
    ...traits,
    tall: steps.some((step) => layOf(step, traits, 'large').some((n) => n > 1)),
  }
}

/** The lines of a step's text, second line and value at one width. */
function layOf(
  step: NotificationStep,
  { dotted, time }: Pick<StepTraits, 'dotted' | 'time'>,
  width: DrawnWidth,
): readonly [text: number, detail: number, value: number] {
  const line =
    DRAWN_WIDTH[width] -
    (dotted ? DOT_WIDTH + GAP : 0) -
    (time === 0 ? 0 : time * TIME_LETTER + GAP) -
    GAP
  const value = drawnTextWidth(step.value ?? '', 's')
  const beside = line - Math.min(value, line / 2)
  return [
    drawnTextLines(step.text, 'm', beside),
    step.detail === undefined ? 0 : drawnTextLines(step.detail, 's', beside),
    step.value === undefined ? 0 : drawnTextLines(step.value, 's', line / 2),
  ]
}

const isStepWhole = (step: NotificationStep, traits: StepTraits): boolean =>
  layOf(step, traits, 'large').every((lines) => lines <= NOTIFICATION_TEXT_LINES_MAX) &&
  Math.max(step.text.length, step.detail?.length ?? 0) <= NOTIFICATION_LIST_MAX_TEXT &&
  (step.value?.length ?? 0) <= NOTIFICATION_LIST_MAX_VALUE &&
  (step.time?.length ?? 0) <= NOTIFICATION_STEP_MAX_TIME

const mostLines = (lines: number): number => Math.min(lines, NOTIFICATION_TEXT_LINES_MAX)

function stepPoints(step: NotificationStep, traits: StepTraits): number {
  const [own, detail, value] = layOf(step, traits, 'usual')
  const second = detail === 0 ? 0 : POINTS.between + mostLines(detail) * POINTS.small
  return Math.max(mostLines(own) * POINTS.text + second, mostLines(value) * POINTS.small)
}

const MARK_NODE: NotificationContentNode = {
  kind: 'column',
  fillBind: '$.dot',
  shape: 'circle',
  pad: 's',
  children: [],
}

function stepNode(traits: StepTraits): NotificationContentNode {
  const lines = traits.tall ? { lines: NOTIFICATION_TEXT_LINES_MAX } : {}
  const own: NotificationContentNode = {
    kind: 'text',
    bind: '$.text',
    size: 'm',
    ...lines,
  }
  const detail: NotificationContentNode = {
    kind: 'text',
    bind: '$.detail',
    size: 's',
    ink: 'muted',
    ...lines,
  }
  return {
    kind: 'row',
    space: 'm',
    align: 'center',
    children: [
      ...(traits.time === 0
        ? []
        : [
            {
              kind: 'text' as const,
              bind: '$.time',
              size: 's' as const,
              ink: 'muted' as const,
              width: traits.time,
            },
          ]),
      ...(traits.dotted ? [MARK_NODE] : []),
      traits.detailed === 'none'
        ? { ...own, grow: true }
        : {
            kind: 'column',
            space: 'xs',
            grow: true,
            children: [
              own,
              traits.detailed === 'all'
                ? detail
                : { kind: 'column', showIf: '$.double', children: [detail] },
            ],
          },
      ...(traits.valued
        ? [
            {
              kind: 'text' as const,
              bind: '$.value',
              size: 's' as const,
              ink: 'muted' as const,
              ...lines,
            },
          ]
        : []),
    ],
  }
}

const HEADING_NODE: NotificationContentNode = {
  kind: 'column',
  showIf: '$.headed',
  children: [
    {
      kind: 'text',
      bind: '$.title',
      size: 's',
      ink: 'muted',
      lines: NOTIFICATION_TEXT_LINES_MAX,
    },
  ],
}
const LINE_NODE: NotificationContentNode = {
  kind: 'column',
  showIf: '$.lined',
  children: [{ kind: 'divider' }],
}

/** One step placed on its page, with what it draws above itself. */
interface PlacedStep {
  readonly step: NotificationStep
  readonly headed: boolean
  readonly lined: boolean
  readonly left: number
}

function placed(
  { title, steps, more = 0 }: NotificationStepsBlock,
  { perPage, keep, compact }: BlockPages,
): readonly PlacedStep[] {
  const drawn = Math.min(steps.length, keep)
  return steps.slice(0, drawn).map((step, at) => {
    const opensPage = at % perPage === 0
    const headed = title !== undefined && opensPage
    return {
      step,
      headed,
      lined: !compact && (headed || !opensPage),
      left: at === drawn - 1 ? steps.length - drawn + more : 0,
    }
  })
}

function drawSteps(block: NotificationStepsBlock, head: string, pages: BlockPages): DrawnBlock {
  const traits = traitsOf(block.steps.slice(0, pages.keep))
  const rows = placed(block, pages)
  const title = block.title ?? ''
  const titleLines = (width: DrawnWidth): number => drawnTextLines(title, 's', DRAWN_WIDTH[width])
  const pointsOf = ({ step, headed, lined, left }: PlacedStep): number =>
    [
      ...(headed ? [mostLines(titleLines('usual')) * POINTS.small] : []),
      ...(lined ? [POINTS.line] : []),
      ...(left > 0 ? [PAGE_POINTS.closing] : []),
    ].reduce<number>((sum, part) => sum + part + PAGE_POINTS.gap, stepPoints(step, traits))
  return {
    node: pagedNode({
      of: `${head}.steps`,
      limit: pages.perPage,
      divided: false,
      item: [
        ...(block.title === undefined ? [] : [HEADING_NODE]),
        ...(rows.some(({ lined }) => lined) ? [LINE_NODE] : []),
        stepNode(traits),
      ],
      closed: rows.some(({ left }) => left > 0),
    }),
    records: {},
    collections: {
      [`${head}.steps`]: rows.map(({ step, headed, lined, left }) => ({
        ...(headed
          ? {
              headed: YES,
              title: text(cutText(title, NOTIFICATION_LIST_MAX_TEXT)),
            }
          : {}),
        ...(lined ? { lined: YES } : {}),
        ...(traits.time > 0
          ? { time: text(cutText(step.time ?? '', NOTIFICATION_STEP_MAX_TIME)) }
          : {}),
        ...(traits.dotted ? { dot: dotOf(step) } : {}),
        text: text(cutText(step.text, NOTIFICATION_LIST_MAX_TEXT)),
        ...(step.detail === undefined
          ? {}
          : {
              double: YES,
              detail: text(cutText(step.detail, NOTIFICATION_LIST_MAX_TEXT)),
            }),
        ...(traits.valued
          ? {
              value: text(cutText(step.value ?? '', NOTIFICATION_LIST_MAX_VALUE)),
            }
          : {}),
        ...closingFields(left, pages.more),
      })),
    },
    points: tallestPage(rows.map(pointsOf), pages.perPage),
    paged: rows.length > pages.perPage,
    whole:
      rows.length === block.steps.length &&
      rows.every(({ step }) => isStepWhole(step, traits)) &&
      title.length <= NOTIFICATION_LIST_MAX_TEXT &&
      titleLines('large') <= NOTIFICATION_TEXT_LINES_MAX,
  }
}

const dotOf = ({ tone, color }: NotificationStep): NotificationContentField =>
  color === undefined ? { t: 'ink', v: tone ?? 'subtle' } : { t: 'color', v: color }

const urgencyOf = ({ tone }: NotificationStep): 'danger' | 'warning' | undefined =>
  tone === 'danger' || tone === 'warning' ? tone : undefined

function saySteps({ title, steps, more }: NotificationStepsBlock): readonly SaidSection[] {
  return [
    {
      ...(title === undefined ? {} : { heading: title }),
      ...(more === undefined || more === 0 ? {} : { left: more }),
      rows: steps.map((step) => {
        const mark = markOf(step)
        const urgency = urgencyOf(step)
        return {
          title: step.time === undefined ? step.text : `${step.time} ${step.text}`,
          ...(step.detail === undefined ? {} : { detail: step.detail }),
          ...(step.value === undefined ? {} : { value: step.value }),
          ...(mark === undefined ? {} : { mark }),
          ...(urgency === undefined ? {} : { urgency }),
        }
      }),
    },
  ]
}

function stepsWithin(
  block: NotificationStepsBlock,
  max: number,
): BlockWithin<NotificationStepsBlock> {
  const head = storedBytes({ ...block, steps: [] })
  const { kept, used, urgent } = keepUrgentRows(
    block.steps.map((step) => ({
      row: step,
      section: block,
      head,
      bytes: storedBytes(step),
      urgency: urgencyOf(step),
    })),
    max,
  )
  const steps = block.steps.filter((step) => kept.has(step))
  return {
    ...(steps.length === 0 ? {} : { block: { ...block, steps } }),
    // With no step left the block goes, and what its sender had left out goes with it.
    left: block.steps.length - steps.length + (steps.length === 0 ? (block.more ?? 0) : 0),
    used,
    urgent,
  }
}

function closeSteps(
  { title, steps, more = 0 }: NotificationStepsBlock,
  leads: boolean,
): ClosedBlock {
  return {
    total: steps.length + more,
    rows: steps.map((step) => {
      const urgency = urgencyOf(step)
      return {
        title: step.text,
        ...(step.time === undefined ? {} : { before: step.time }),
        ...(step.value === undefined ? {} : { after: step.value }),
        ...(leads || title === undefined ? {} : { section: title }),
        ...(urgency === undefined ? {} : { urgency }),
      }
    }),
  }
}

export const notificationStepsBlockKind: NotificationBlockKind<NotificationStepsBlock> = {
  rows: ({ steps }) => steps.length,
  draw: drawSteps,
  say: saySteps,
  within: stepsWithin,
  close: closeSteps,
}
