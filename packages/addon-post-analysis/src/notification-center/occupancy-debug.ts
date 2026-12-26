/**
 * What a target with `debugTools` is told about an occupancy change (planning#1627): the boxes that
 * were counted, the one that changed, and the facts of the count and of the model's check.
 *
 * Plain facts in, boxes and rows out. What was not kept is said as not known, never made up (D393).
 */
import type { NotificationBlock } from '@dominevo/types'
import type { NcTrackAtInstant } from './notification-image.js'
import type { NcOutboxOccupancySubject } from './outbox.js'
import type { NcTextCatalog } from './text-catalog.js'
import { ncClassNoun } from './text-compose.js'

/** A value up to this long stands at the end of its row; a longer one goes under the name. */
const SHORT_VALUE_MAX = 18

export interface OccupancyBoxes {
  /** The objects counted that have a box at the picture's instant. */
  readonly counted: readonly NcTrackAtInstant[]
  /** Who came or left. Empty = not known. */
  readonly changed: readonly NcTrackAtInstant[]
}

type DebugSubject = Pick<
  NcOutboxOccupancySubject,
  'count' | 'previousCount' | 'className' | 'debug'
>

/**
 * The boxes of an occupancy change at the instant of its picture; `undefined` for a change that
 * kept no members. A parked object has no track: its box and class are the ones it was counted with.
 */
export function occupancyBoxesAt(
  { count, previousCount, className, debug }: DebugSubject,
  tracks: readonly NcTrackAtInstant[],
): OccupancyBoxes | undefined {
  if (debug === undefined) return undefined
  const byId = new Map(tracks.map((track) => [track.trackId, track]))
  const boxesOf = (members: NonNullable<typeof debug.changed>): readonly NcTrackAtInstant[] =>
    members
      .flatMap(({ trackId, className: own, bbox }) => {
        const track = byId.get(trackId)
        if (track !== undefined) return [track]
        return own === undefined || bbox === undefined ? [] : [{ trackId, className: own, bbox }]
      })
      .filter((box) => className === undefined || box.className === className)
  const changed = boxesOf(debug.changed ?? [])
  // More candidates than the count moved by: which of them changed it is not known.
  const moved = previousCount === undefined ? 0 : Math.abs(count - previousCount)
  return { counted: boxesOf(debug.members), changed: changed.length > moved ? [] : changed }
}

/** Every box the debug tools draw, each once: the changed one first. */
export function occupancyDrawnBoxes({ counted, changed }: OccupancyBoxes): NcTrackAtInstant[] {
  return [...new Map([...changed, ...counted].map((box) => [box.trackId, box])).values()]
}

/** One check a model made of the notification. */
export interface OccupancyCheck {
  readonly question?: string
  readonly model?: string
  /** Absent = it gave no answer, and `reason` says why. */
  readonly agreed?: boolean
  readonly seen?: number
  readonly reason?: string
}

export interface OccupancyDebugFacts {
  readonly occupancy: NcOutboxOccupancySubject
  /** Absent = the picture has no instant to read the boxes at, or they could not be read. */
  readonly boxes?: OccupancyBoxes
  /** The models that looked: the check of the count, the filter before the sending. */
  readonly checks: readonly OccupancyCheck[]
}

export interface OccupancyDebugRow {
  readonly name: string
  readonly value: string
}

function namesOf(texts: NcTextCatalog, boxes: readonly NcTrackAtInstant[]): string {
  return boxes
    .map(({ className, confidence }) => {
      const noun = ncClassNoun(texts, className, 1)
      return confidence === undefined ? noun : `${noun} ${Math.round(confidence * 100)}%`
    })
    .join(', ')
}

function thresholdText({ capacity, debug }: NcOutboxOccupancySubject): string {
  if (debug?.op === '<=') return `≤ ${capacity}`
  return debug?.op === 'became-free' ? `< ${capacity}` : `≥ ${capacity}`
}

function countedText(texts: NcTextCatalog, facts: OccupancyDebugFacts): string {
  const { occupancy, boxes } = facts
  if (boxes === undefined) return texts.text({ key: 'occupancy.debug.unknown' })
  const unboxed = occupancy.count - boxes.counted.length
  return [
    ...(boxes.counted.length === 0 ? [] : [namesOf(texts, boxes.counted)]),
    ...(unboxed > 0
      ? [
          texts.text({
            key: 'occupancy.debug.unboxed',
            count: unboxed,
            vars: { count: String(unboxed) },
          }),
        ]
      : []),
    ...(occupancy.count === 0 ? [texts.text({ key: 'occupancy.debug.none' })] : []),
  ].join(', ')
}

function checkRows(
  texts: NcTextCatalog,
  { question, model, agreed, seen, reason }: OccupancyCheck,
): OccupancyDebugRow[] {
  const verdict =
    agreed === undefined
      ? texts.text({ key: 'occupancy.debug.noAnswer' })
      : texts.text({ key: agreed ? 'occupancy.figures.yes' : 'occupancy.figures.no' })
  const answer =
    seen === undefined
      ? verdict
      : `${verdict}, ${texts.text({ key: 'occupancy.figures.seen', vars: { count: String(seen) } })}`
  const row = (key: string, value: string | undefined): OccupancyDebugRow[] =>
    value === undefined || value.trim() === ''
      ? []
      : [{ name: texts.text({ key: `occupancy.debug.${key}` }), value: value.trim() }]
  return [
    ...row('question', question),
    ...row('answer', answer),
    ...row('reason', reason),
    ...row('checkModel', model),
  ]
}

/** The rows, in the order they are read. */
export function occupancyDebugRows(
  texts: NcTextCatalog,
  facts: OccupancyDebugFacts,
): OccupancyDebugRow[] {
  const { occupancy, boxes, checks } = facts
  const { debug, zone, count, previousCount } = occupancy
  if (debug === undefined) return []
  const unknown = texts.text({ key: 'occupancy.debug.unknown' })
  const row = (key: string, value: string): OccupancyDebugRow => ({
    name: texts.text({ key: `occupancy.debug.${key}` }),
    value,
  })
  const models = new Set(
    [...(boxes?.counted ?? []), ...(boxes?.changed ?? [])].flatMap(({ modelId }) => modelId ?? []),
  )
  return [
    row('zone', zone ?? debug.zoneId ?? texts.text({ key: 'occupancy.debug.frame' })),
    row('count', previousCount === undefined ? String(count) : `${previousCount} → ${count}`),
    row('threshold', thresholdText(occupancy)),
    row('wait', `${debug.confirmSeconds} s`),
    row('counted', countedText(texts, facts)),
    row(
      'changed',
      boxes === undefined || boxes.changed.length === 0 ? unknown : namesOf(texts, boxes.changed),
    ),
    row('model', models.size === 0 ? unknown : [...models].join(', ')),
    ...checks.flatMap((check) => checkRows(texts, check)),
  ]
}

/** The rows under the drawing, for the app. */
export function occupancyDebugBlock(
  texts: NcTextCatalog,
  rows: readonly OccupancyDebugRow[],
): NotificationBlock {
  return {
    kind: 'list',
    sections: [
      {
        title: texts.text({ key: 'occupancy.debug.title' }),
        rows: rows.map(({ name, value }) =>
          value.length <= SHORT_VALUE_MAX ? { title: name, value } : { title: name, detail: value },
        ),
      },
    ],
  }
}

/** The rows as text, for a notifier that draws no content. */
export function occupancyDebugText(
  texts: NcTextCatalog,
  rows: readonly OccupancyDebugRow[],
): string {
  return [
    texts.text({ key: 'occupancy.debug.title' }),
    ...rows.map(({ name, value }) => `${name}: ${value}`),
  ].join('\n')
}
