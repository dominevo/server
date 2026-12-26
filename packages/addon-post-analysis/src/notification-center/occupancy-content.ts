/**
 * What the notification of an occupancy change says and draws (planning#1627).
 *
 * Plain facts in, words and blocks out: it knows no rule, no store and no target. What nobody could
 * measure is left out, never written as 0 (D393).
 */
import type { NotificationBlock, NotificationFigure, NotificationStepsBlock } from '@dominevo/types'
import { elapsedFigure, elapsedText } from './elapsed-text.js'
import { dayText, hourText } from './hour-text.js'
import type { NcTextCatalog } from './text-catalog.js'
import { ncClassNoun } from './text-compose.js'

const SEPARATOR = ' \u00B7 '
const DAY_MS = 24 * 60 * 60_000
/** A reason up to this long is quoted in the tile of the verdict; a longer one has a row. */
const QUOTED_REASON_MAX = 24

export interface OccupancyVerdict {
  readonly agreed: boolean
  /** What was counted on the picture. Absent = not said. */
  readonly seen?: number
  /** Why, in the model's words. */
  readonly reason?: string
}

export interface OccupancyFactsChange {
  readonly atMs: number
  readonly occupied: boolean
  readonly count: number
}

export interface OccupancyFacts {
  readonly count: number
  /** The count the rule waits for. */
  readonly capacity: number
  readonly occupied: boolean
  /** Absent when the change is not known to have followed another count. */
  readonly previousCount?: number
  /** What is counted. Absent = every object. */
  readonly className?: string
  /** When it changed. */
  readonly atMs: number
  /** When the state that ended had begun. Absent = nobody saw it begin. */
  readonly previousSinceMs?: number
  /** The changes seen, newest first, this one with them. Absent = none kept. */
  readonly recentChanges?: readonly OccupancyFactsChange[]
  /** The zone the times are told in. Absent = the host's. */
  readonly timezone?: string
}

/** What the words beside the drawing say already. */
export interface OccupancySaid {
  readonly count?: boolean
  readonly verdict?: boolean
}

const capitalised = (word: string): string => word.charAt(0).toLocaleUpperCase() + word.slice(1)

const nounOf = (
  texts: NcTextCatalog,
  { className, count }: Pick<OccupancyFacts, 'className' | 'count'>,
): string =>
  className === undefined
    ? texts.text({ key: 'occupancy.objects', count })
    : ncClassNoun(texts, className, count)

const stateWord = (texts: NcTextCatalog, occupied: boolean): string =>
  texts.text({ key: occupied ? 'occupancy.state.occupied' : 'occupancy.state.free' })

/** Whether a text names the place already, however it is capitalised. */
export const saysPlace = (text: string, place: string, locale: string): boolean =>
  text.toLocaleLowerCase(locale).includes(place.toLocaleLowerCase(locale))

/** `place` in front of the words: for a notification that says nowhere else where it is. */
const placed = (place: string, words: string): string =>
  place === '' ? words : `${place}${SEPARATOR}${words}`

/** How long the state that ended had lasted, or `undefined` when that is not known. */
function heldMs({ atMs, previousSinceMs }: OccupancyFacts): number | undefined {
  if (previousSinceMs === undefined || previousSinceMs >= atMs) return undefined
  return atMs - previousSinceMs
}

/** "Parking occupied": what the default title says, or the state alone with no place to name. */
export function occupancyHeadline(texts: NcTextCatalog, place: string, occupied: boolean): string {
  const state = stateWord(texts, occupied)
  return place === '' ? state : texts.text({ key: 'occupancy.headline', vars: { place, state } })
}

/**
 * "2 vehicles of 3, 1 before", then how long it had been free or occupied. `place` leads it: for a
 * title that does not say where.
 */
export function occupancyText(texts: NcTextCatalog, facts: OccupancyFacts, place = ''): string {
  const { previousCount, occupied } = facts
  const counted = texts.text({
    key: previousCount === undefined ? 'occupancy.counted' : 'occupancy.countedBefore',
    vars: {
      counted: `${facts.count} ${nounOf(texts, facts)}`,
      capacity: String(facts.capacity),
      ...(previousCount === undefined ? {} : { previous: String(previousCount) }),
    },
  })
  const held = heldMs(facts)
  const state =
    held === undefined
      ? texts.text({ key: 'occupancy.now', vars: { state: stateWord(texts, occupied) } })
      : texts.text({
          key: occupied ? 'occupancy.wasFree' : 'occupancy.wasOccupied',
          vars: { elapsed: elapsedText(held) },
        })
  return `${placed(place, counted)}\n${state}`
}

function countFigure(texts: NcTextCatalog, facts: OccupancyFacts): NotificationFigure {
  const { count, capacity, previousCount } = facts
  return {
    value: texts.text({
      key: 'occupancy.figures.count',
      vars: { count: String(count), capacity: String(capacity) },
    }),
    label: nounOf(texts, facts),
    ...(previousCount === undefined
      ? {}
      : {
          detail: texts.text({
            key: 'occupancy.figures.previous',
            vars: { count: String(previousCount) },
          }),
        }),
  }
}

function heldFigures(texts: NcTextCatalog, facts: OccupancyFacts): NotificationFigure[] {
  const held = heldMs(facts)
  if (held === undefined || facts.previousSinceMs === undefined) return []
  return [
    {
      value: elapsedFigure(held),
      label: texts.text({
        key: facts.occupied ? 'occupancy.figures.wasFree' : 'occupancy.figures.wasOccupied',
      }),
      // An hour alone would name the wrong day.
      ...(held >= DAY_MS
        ? {}
        : {
            detail: texts.text({
              key: 'occupancy.figures.since',
              vars: { time: hourText(facts.previousSinceMs, facts.timezone) },
            }),
          }),
    },
  ]
}

function verdictFigure(
  texts: NcTextCatalog,
  { agreed, seen }: OccupancyVerdict,
  quoted: string | undefined,
): NotificationFigure {
  const detail =
    quoted !== undefined
      ? `\u201C${quoted}\u201D`
      : seen === undefined
        ? undefined
        : texts.text({ key: 'occupancy.figures.seen', vars: { count: String(seen) } })
  return {
    value: texts.text({ key: agreed ? 'occupancy.figures.yes' : 'occupancy.figures.no' }),
    label: texts.text({ key: 'occupancy.figures.verdict' }),
    ...(detail === undefined ? {} : { detail }),
    tone: agreed ? 'success' : 'danger',
  }
}

/** The changes one under the other. None when only the present one is known: the figures tell it. */
function changesBlock(
  texts: NcTextCatalog,
  facts: OccupancyFacts,
  place: string,
): NotificationStepsBlock[] {
  const { recentChanges = [], className, atMs, timezone } = facts
  if (recentChanges.length < 2) return []
  const today = dayText(texts.language, atMs, timezone)
  return [
    {
      kind: 'steps',
      title: placed(place, texts.text({ key: 'occupancy.changes' })),
      steps: recentChanges.map((change) => {
        const day = dayText(texts.language, change.atMs, timezone)
        return {
          time: hourText(change.atMs, timezone),
          text: capitalised(stateWord(texts, change.occupied)),
          // The day under the state, not beside the hour: that column would take half a watch.
          ...(day === today ? {} : { detail: day }),
          value: `${change.count} ${nounOf(texts, { className, count: change.count })}`,
        }
      }),
    },
  ]
}

/**
 * What the opened notification draws, or `undefined` when the words beside it say it all. `place`
 * leads the first title: for words that do not say where.
 */
export function occupancyBlocks(
  texts: NcTextCatalog,
  facts: OccupancyFacts,
  verdict?: OccupancyVerdict,
  said: OccupancySaid = {},
  place = '',
): NotificationBlock[] | undefined {
  const shown = said.verdict === true ? undefined : verdict
  const reason = shown?.reason?.trim().replace(/\.$/, '') ?? ''
  // A refusal says what was seen instead, so its reason never takes that place.
  const quotes = shown?.agreed === true && reason !== '' && reason.length <= QUOTED_REASON_MAX
  const figures = [
    ...(said.count === true ? [] : [countFigure(texts, facts)]),
    ...heldFigures(texts, facts),
    ...(shown === undefined ? [] : [verdictFigure(texts, shown, quotes ? reason : undefined)]),
  ]
  const changes = changesBlock(texts, facts, figures.length === 0 ? place : '')
  if (figures.length === 0) return changes.length === 0 ? undefined : changes
  return [
    {
      kind: 'figures',
      title: placed(
        place,
        texts.text({
          key: 'occupancy.figures.title',
          vars: { time: hourText(facts.atMs, facts.timezone) },
        }),
      ),
      figures,
    },
    ...(reason === '' || quotes
      ? []
      : [
          {
            kind: 'list' as const,
            sections: [
              {
                title: texts.text({ key: 'occupancy.verdict' }),
                rows: [{ title: reason, remark: true as const }],
              },
            ],
          },
        ]),
    ...changes,
  ]
}
