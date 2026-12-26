/**
 * What the notification of a finished window says and draws (planning#1627).
 *
 * Plain facts in, words and blocks out: it knows no rule, no store and no target, so it can move
 * with the report to another provider. A number nobody could measure is left out or said to be
 * missing, never written as 0 (D393).
 */
import type { NotificationBlock, NotificationFigure, NotificationStep } from '@dominevo/types'
import { NOTIFICATION_FIGURES_MAX } from '@dominevo/types'
import { elapsedText } from '../elapsed-text.js'
import { hourText } from '../hour-text.js'
import type { NcTextCatalog } from '../text-catalog.js'
import { ncClassNoun, ncSentenceCaseBody } from '../text-compose.js'
import { type DetectionCounts, detectionSummary } from './detection-counts.js'
import {
  byClassRank,
  type DetectionMoment,
  lastPersonMoment,
  mainMoments,
} from './detection-moments.js'
import type { ClosedWindow } from './window-bounds.js'

/** A window recorded for less than this says so: its quiet, or its counts, may be the recorder's. */
export const MOSTLY_RECORDED_PERCENT = 90

/** What joins two clauses of a line: punctuation, so no catalog key. */
const SEPARATOR = ' \u00B7 '

export interface TimelapseFacts {
  readonly window: ClosedWindow
  /** The zone the window is told in. Absent = the host's. */
  readonly timezone?: string
  readonly coveragePercent: number
  /** Null when what the window held could not be read whole. */
  readonly counts: DetectionCounts | null
  /** Nothing was detected and nobody knows that detection was on: not a quiet window. */
  readonly unwatched?: boolean
  readonly moments: readonly DetectionMoment[]
  /** The counts of the same hours of the day before. Absent = not known. */
  readonly previous?: DetectionCounts
}

const hoursOf = ({ window, timezone }: TimelapseFacts) => ({
  from: hourText(window.startMs, timezone),
  to: hourText(window.endMs, timezone),
})

const isPartial = ({ coveragePercent }: TimelapseFacts): boolean =>
  coveragePercent < MOSTLY_RECORDED_PERCENT

const inOrder = (counts: DetectionCounts): DetectionCounts => ({
  ...counts,
  classes: counts.classes.toSorted(byClassRank),
})

/** What the window held, in one clause. */
function heldText(
  texts: NcTextCatalog,
  facts: TimelapseFacts,
  vars: Readonly<Record<string, string>>,
): string {
  if (facts.counts === null) return texts.text({ key: 'timelapse.body.unread' })
  if (facts.counts.total > 0) {
    return texts.text({
      key: 'timelapse.body.detections',
      vars: { ...vars, detectionSummary: detectionSummary(texts, inOrder(facts.counts)) },
    })
  }
  if (facts.unwatched === true) return ''
  return isPartial(facts)
    ? texts.text({
        key: 'timelapse.body.quietPartial',
        vars: { coverage: String(facts.coveragePercent) },
      })
    : texts.text({ key: 'timelapse.body.quiet' })
}

/** The body when nobody wrote one. `vars` are what an edited text of the catalog may name. */
export function timelapseText(
  texts: NcTextCatalog,
  facts: TimelapseFacts,
  vars: Readonly<Record<string, string>> = {},
): string {
  const hours = texts.text({ key: 'timelapse.body.window', vars: { ...vars, ...hoursOf(facts) } })
  const first = [hours, heldText(texts, facts, vars)].filter((part) => part !== '').join(SEPARATOR)
  const lastPerson = lastPersonMoment(facts.moments)
  const last =
    facts.counts === null || lastPerson === undefined
      ? ''
      : texts.text({
          key: 'timelapse.body.lastPerson',
          vars: { time: hourText(lastPerson.startMs, facts.timezone) },
        })
  return [first, last].filter((line) => line !== '').join('\n')
}

/** The catalog texts of {@link timelapseText}: one the operator worded may say more than is drawn. */
export const TIMELAPSE_BODY_KEYS = [
  'timelapse.body.window',
  'timelapse.body.detections',
  'timelapse.body.lastPerson',
] as const

function figuresOf(
  texts: NcTextCatalog,
  counts: DetectionCounts,
  previous: DetectionCounts | undefined,
): NotificationFigure[] {
  const present = inOrder(counts).classes.filter((name) => (counts.byClass[name] ?? 0) > 0)
  const figure = (
    value: number,
    label: string,
    before: number | undefined,
  ): NotificationFigure => ({
    value: String(value),
    label,
    ...(before === undefined
      ? {}
      : {
          detail: texts.text({
            key: 'timelapse.figures.previous',
            vars: { count: String(before) },
          }),
        }),
  })
  const sum = (own: DetectionCounts, names: readonly string[]): number =>
    names.reduce((total, name) => total + (own.byClass[name] ?? 0), 0)
  const fits = present.length <= NOTIFICATION_FIGURES_MAX
  const alone = fits ? present : present.slice(0, NOTIFICATION_FIGURES_MAX - 1)
  const rest = present.slice(alone.length)
  return [
    ...alone.map((name) => {
      const count = counts.byClass[name] ?? 0
      return figure(
        count,
        ncClassNoun(texts, name, count),
        previous === undefined ? undefined : (previous.byClass[name] ?? 0),
      )
    }),
    ...(rest.length === 0
      ? []
      : [
          figure(
            sum(counts, rest),
            texts.text({ key: 'timelapse.figures.other' }),
            previous === undefined ? undefined : sum(previous, rest),
          ),
        ]),
  ]
}

function stepOf(
  texts: NcTextCatalog,
  { startMs, endMs, classes }: DetectionMoment,
  timezone: string | undefined,
): NotificationStep {
  const named = classes.map(({ className, count }) => {
    const noun = ncClassNoun(texts, className, count)
    return count > 1 ? `${count} ${noun}` : noun
  })
  const lasted = Math.round((endMs - startMs) / 1000)
  return {
    time: hourText(startMs, timezone),
    text: ncSentenceCaseBody(named.join(', ')),
    // One frame says when, not for how long.
    ...(lasted > 0 ? { value: elapsedText(endMs - startMs) } : {}),
  }
}

/**
 * What the opened notification draws, or `undefined` for a window with nothing to draw. `counted`:
 * the body beside it says the counts already.
 */
export function timelapseBlocks(
  texts: NcTextCatalog,
  facts: TimelapseFacts,
  { counted = false }: { readonly counted?: boolean } = {},
): NotificationBlock[] | undefined {
  const { counts, moments, timezone } = facts
  if (counts === null || counts.total === 0) return undefined
  const main = mainMoments(moments)
  const more = moments.length - main.length
  const title = texts.text({
    key: isPartial(facts) ? 'timelapse.figures.titlePartial' : 'timelapse.figures.title',
    vars: { ...hoursOf(facts), coverage: String(facts.coveragePercent) },
  })
  const blocks: NotificationBlock[] = [
    ...(counted
      ? []
      : [{ kind: 'figures' as const, title, figures: figuresOf(texts, counts, facts.previous) }]),
    ...(main.length === 0
      ? []
      : [
          {
            kind: 'steps' as const,
            title: texts.text({ key: 'timelapse.moments' }),
            steps: main.map((moment) => stepOf(texts, moment, timezone)),
            ...(more > 0 ? { more } : {}),
          },
        ]),
  ]
  return blocks.length === 0 ? undefined : blocks
}
